use image::{codecs::png::PngEncoder, imageops::{rotate180, rotate270, rotate90, FilterType}, DynamicImage, ImageEncoder, ImageFormat, RgbImage};
use rawler::{
  decoders::RawDecodeParams,
  formats::tiff::{reader::TiffReader, GenericTiffReader},
  imgop::{
    sensor::{bayer::ppg::PPGDemosaic, Demosaic},
    Point, Rect,
  },
  pixarray::PixF32,
  rawimage::{RawImageData, RawPhotometricInterpretation},
  rawsource::RawSource,
  tags::ExifTag,
  RawImage,
};
use rayon::prelude::*;
use serde::Serialize;
use tauri::ipc::{InvokeBody, Request, Response};

mod updates;

const PREVIEW_EDGE: usize = 2400;

#[derive(Clone, Copy, PartialEq)]
enum Size {
  // Quick to make and to edit; what the app shows.
  Preview,
  // Every pixel the camera recorded; what Export saves.
  Full,
}

struct Developed {
  image: RgbImage,
  camera_make: String,
  camera_model: String,
  profile: String,
  // Degrees clockwise that the photo was turned to be upright.
  turn: u32,
}

// Tauri's IPC serializes command return values as JSON, and serde has no
// native binary type — a `Vec<u8>` field serializes as a JSON array of
// numbers, one array element per byte. For a multi-megabyte PNG preview that
// is a very large, slow payload. Base64-encoding it into a single string is
// dramatically smaller to transmit and parse; the frontend decodes it with
// `atob`.
const BASE64_ALPHABET: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

fn base64_encode(bytes: &[u8]) -> String {
  let mut out = String::with_capacity((bytes.len() + 2) / 3 * 4);
  for chunk in bytes.chunks(3) {
    let b0 = chunk[0];
    let b1 = *chunk.get(1).unwrap_or(&0);
    let b2 = *chunk.get(2).unwrap_or(&0);
    let n = ((b0 as u32) << 16) | ((b1 as u32) << 8) | (b2 as u32);
    out.push(BASE64_ALPHABET[((n >> 18) & 0x3F) as usize] as char);
    out.push(BASE64_ALPHABET[((n >> 12) & 0x3F) as usize] as char);
    out.push(if chunk.len() > 1 { BASE64_ALPHABET[((n >> 6) & 0x3F) as usize] as char } else { '=' });
    out.push(if chunk.len() > 2 { BASE64_ALPHABET[(n & 0x3F) as usize] as char } else { '=' });
  }
  out
}

#[derive(Serialize)]
struct RawDecodeResult {
  png: String,
  camera_make: String,
  camera_model: String,
  profile: String,
  turn: u32,
}

#[derive(Clone, Copy)]
struct CameraProfile {
  name: &'static str,
  // The embedded camera matrix and as-shot white balance remain the primary
  // source of colour calibration; these are the per-camera "look" applied on
  // top, similar to Lightroom's Camera Color profiles (which are noticeably
  // punchier than a flat linear render).
  rgb_balance: [f32; 3],
  saturation: f32,
  // Multiplies the steepness of the base tone curve (see `tone_curve`) —
  // this is not a flat linear contrast stretch.
  contrast: f32,
}

// One tuned "look" per major camera brand, approximating (not scientifically
// reproducing) each manufacturer's out-of-camera JPEG color science — the
// same reference point Lightroom's own "Camera Matching" profiles target.
// `rgb_balance` is a deliberately subtle (≤2%) per-channel nudge on top of
// the as-shot white balance the camera already recorded; it's a stylistic
// tilt, not a colorimetric correction, so it stays small to avoid casts.
const BRAND_PROFILES: &[(&[&str], CameraProfile)] = &[
  (
    &["canon"],
    // Known for warm, punchy skin tones and saturated reds.
    CameraProfile { name: "Canon Camera Color", rgb_balance: [1.015, 1.0, 0.985], saturation: 1.12, contrast: 1.12 },
  ),
  (
    &["nikon"],
    // Neutral and accurate, with a bit more inherent contrast than warmth.
    CameraProfile { name: "Nikon Camera Color", rgb_balance: [1.0, 1.0, 1.0], saturation: 1.06, contrast: 1.10 },
  ),
  (
    &["sony"],
    // Clean and slightly cool/neutral rendering.
    CameraProfile { name: "Sony Camera Color", rgb_balance: [0.995, 1.0, 1.01], saturation: 1.07, contrast: 1.06 },
  ),
  (
    &["fujifilm", "fuji"],
    // Fujifilm's film-simulation heritage: rich, high-saturation color.
    CameraProfile { name: "Fujifilm Camera Color", rgb_balance: [1.005, 1.0, 0.995], saturation: 1.14, contrast: 1.10 },
  ),
  (
    &["panasonic", "lumix"],
    // Comparatively neutral and restrained out of camera.
    CameraProfile { name: "Panasonic Camera Color", rgb_balance: [0.995, 1.0, 1.005], saturation: 1.03, contrast: 1.04 },
  ),
  (
    &["olympus", "om digital", "om system"],
    // Micro Four Thirds' vivid, punchy default rendering.
    CameraProfile { name: "Olympus Camera Color", rgb_balance: [1.0, 1.0, 1.0], saturation: 1.13, contrast: 1.11 },
  ),
  (
    &["pentax", "ricoh"],
    // Warm, distinctive, slightly film-like "Pentax color".
    CameraProfile { name: "Pentax Camera Color", rgb_balance: [1.01, 1.0, 0.99], saturation: 1.08, contrast: 1.05 },
  ),
  (
    &["leica"],
    // Leica's look is famously understated rather than punchy.
    CameraProfile { name: "Leica Camera Color", rgb_balance: [1.0, 1.0, 1.0], saturation: 1.02, contrast: 1.0 },
  ),
];

const FALLBACK_PROFILE: CameraProfile =
  CameraProfile { name: "Camera Embedded", rgb_balance: [1.0, 1.0, 1.0], saturation: 1.02, contrast: 1.0 };

fn camera_profile(requested: Option<&str>, camera_make: &str) -> CameraProfile {
  let requested = requested.unwrap_or("auto").to_ascii_lowercase();
  let make = if requested == "auto" { camera_make.to_ascii_lowercase() } else { requested };
  BRAND_PROFILES
    .iter()
    .find(|(keywords, _)| keywords.iter().any(|keyword| make.contains(keyword)))
    .map(|(_, profile)| *profile)
    .unwrap_or(FALLBACK_PROFILE)
}

fn linear_to_gamma(value: f32) -> f32 {
  let value = value.max(0.0);
  if value <= 0.003_130_8 { value * 12.92 } else { 1.055 * value.powf(1.0 / 2.4) - 0.055 }
}

fn to_u8(value: f32) -> u8 {
  (value.clamp(0.0, 1.0) * 255.0).round() as u8
}

fn tone_curve_params(steepness: f32) -> (f32, f32, f32) {
  let k = 3.4 * steepness.max(0.05);
  let sigmoid = |v: f32| 1.0 / (1.0 + (-k * (v - 0.5)).exp());
  (k, sigmoid(0.0), sigmoid(1.0))
}

#[inline]
fn tone_curve(value: f32, k: f32, lo: f32, hi: f32) -> f32 {
  // A gentle, symmetric S-curve applied in gamma-encoded (perceptual) space.
  // This is what actually gives Lightroom's default render its contrast and
  // deep blacks. The previous approach applied `(value - 0.5) * contrast` in
  // *linear light*, where a correctly exposed midtone sits closer to 0.15-0.3,
  // nowhere near the 0.5 pivot — so the contrast term was nearly inert and
  // the image looked flat regardless of the `contrast` value. Working in
  // gamma space keeps the curve's midpoint where midtones actually live.
  //
  // `k`, `lo` and `hi` only depend on the camera profile's steepness, not on
  // the pixel — they're computed once per image by `tone_curve_params`
  // rather than recomputed (with two extra `exp()` calls) for every pixel.
  if (hi - lo).abs() < 1e-5 {
    return value.clamp(0.0, 1.0);
  }
  // Clamping the input to a little past [0, 1] rather than hard-clipping
  // beforehand gives a soft shoulder into the highlights instead of a harsh
  // cutoff, similar to the highlight rolloff a raw converter's tone curve
  // provides.
  let sigmoid = |v: f32| 1.0 / (1.0 + (-k * (v - 0.5)).exp());
  ((sigmoid(value.clamp(-0.2, 1.2)) - lo) / (hi - lo)).clamp(0.0, 1.0)
}

// The largest JPEG the camera stored in the file. `preview_image` alone is not
// enough: for Sony it returns a 1616 px picture when a full-size one is there.
fn largest_embedded_jpeg(source: &RawSource) -> Option<DynamicImage> {
  let tiff = GenericTiffReader::new_with_buffer(source.buf(), 0, 0, None).ok()?;
  let mut jpegs: Vec<(u64, u64)> = tiff
    .find_ifds_with_tag(ExifTag::JPEGInterchangeFormatLength)
    .into_iter()
    .filter_map(|ifd| {
      let offset = ifd.get_entry(ExifTag::JPEGInterchangeFormat)?.force_u64(0);
      Some((ifd.get_entry(ExifTag::JPEGInterchangeFormatLength)?.force_u64(0), offset))
    })
    .collect();
  jpegs.sort_unstable();
  jpegs.into_iter().rev().find_map(|(length, offset)| {
    image::load_from_memory_with_format(source.subview(offset, length).ok()?, ImageFormat::Jpeg).ok()
  })
}

fn develop_embedded_preview(source: &RawSource, requested_profile: Option<&str>, size: Size, decode_error: impl std::fmt::Display) -> Result<Developed, String> {
  let decoder = rawler::get_decoder(source).map_err(|error| format!("RAW decode failed: {decode_error}; preview lookup failed: {error}"))?;
  let metadata = decoder.raw_metadata(source, &RawDecodeParams::default()).ok();
  let embedded = match largest_embedded_jpeg(source) {
    Some(embedded) => embedded,
    None => decoder
      .preview_image(source, &RawDecodeParams::default())
      .map_err(|error| format!("RAW decode failed: {decode_error}; embedded preview failed: {error}"))?
      .ok_or_else(|| format!("RAW decode failed: {decode_error}; this file has no embedded preview"))?,
  };
  let scale = PREVIEW_EDGE as f32 / embedded.width().max(embedded.height()) as f32;
  let embedded = if size == Size::Preview && scale < 1.0 {
    embedded.resize((embedded.width() as f32 * scale).round() as u32, (embedded.height() as f32 * scale).round() as u32, FilterType::Triangle)
  } else { embedded };
  let camera_make = metadata.as_ref().map(|data| data.make.as_str()).unwrap_or("Camera");
  let camera_model = metadata.as_ref().map(|data| data.model.as_str()).unwrap_or("Embedded preview");
  Ok(Developed {
    image: embedded.into_rgb8(),
    camera_make: camera_make.to_string(),
    camera_model: camera_model.to_string(),
    profile: format!("{} (embedded preview)", camera_profile(requested_profile, camera_make).name),
    turn: 0,
  })
}

fn develop(bytes: &[u8], requested_profile: Option<&str>, size: Size) -> Result<Developed, String> {
  let source = RawSource::new_from_slice(bytes);
  let mut developed = develop_as_recorded(&source, requested_profile, size)?;
  developed.turn = turn_to_upright(&source);
  developed.image = match developed.turn {
    90 => rotate90(&developed.image),
    180 => rotate180(&developed.image),
    270 => rotate270(&developed.image),
    _ => developed.image,
  };
  Ok(developed)
}

// Cameras record every photo in the sensor's own direction, and note separately
// how the camera was held. rawler reads that note but leaves it out of the
// decoded image (`RawImage::orientation` is nearly always "normal"). The other
// EXIF values are mirrored photos, which cameras don't take.
fn turn_to_upright(source: &RawSource) -> u32 {
  let metadata = rawler::get_decoder(source).and_then(|decoder| decoder.raw_metadata(source, &RawDecodeParams::default()));
  match metadata.ok().and_then(|metadata| metadata.exif.orientation) {
    Some(3) => 180,
    Some(6) => 90,
    Some(8) => 270,
    _ => 0,
  }
}

fn develop_as_recorded(source: &RawSource, requested_profile: Option<&str>, size: Size) -> Result<Developed, String> {
  let raw = match rawler::decode(source, &RawDecodeParams::default()) {
    Ok(raw) => raw,
    Err(error) => return develop_embedded_preview(source, requested_profile, size, error),
  };
  if raw.cpp != 1 {
    return develop_embedded_preview(source, requested_profile, size, "this RAW layout is not a Bayer mosaic");
  }
  let profile = camera_profile(requested_profile, &raw.clean_make);
  let image = develop_mosaic(&raw, profile, size)?;
  Ok(Developed { image, camera_make: raw.clean_make, camera_model: raw.clean_model, profile: profile.name.to_string(), turn: 0 })
}

// The part of the sensor readout that is the photo. Many sensors (Canon's, for
// example) also record a masked border used for black level calibration, which
// would otherwise render as a black strip. The camera's own crop comes first, so
// that a full-size export has exactly the size the camera says it has.
fn picture_area(raw: &RawImage) -> Rect {
  [raw.crop_area, raw.active_area]
    .into_iter()
    .flatten()
    .find(|area| !area.is_empty() && area.x() + area.width() <= raw.width && area.y() + area.height() <= raw.height)
    .unwrap_or_else(|| Rect::new(Point::zero(), raw.dim()))
}

fn develop_mosaic(raw: &RawImage, profile: CameraProfile, size: Size) -> Result<RgbImage, String> {
  let pixels = match &raw.data {
    RawImageData::Integer(values) => values,
    RawImageData::Float(_) => return Err("Floating-point RAW previews are not supported yet".to_string()),
  };
  let area = picture_area(raw);
  let cfa = &raw.camera.cfa;
  let white_levels = raw.whitelevel.as_bayer_array();
  let black_levels = raw.blacklevel.as_bayer_array();
  let wb = raw.wb_coeffs;
  let green_wb = if wb[1].is_finite() && wb[1] > 0.0 { wb[1] } else { 1.0 };
  let white_balance = [
    if wb[0].is_finite() && wb[0] > 0.0 { wb[0] / green_wb } else { 1.0 },
    1.0,
    if wb[2].is_finite() && wb[2] > 0.0 { wb[2] / green_wb } else { 1.0 },
  ];
  // One sensor reading, scaled to 0-1 and white balanced. Bayer CFA uses R=0,
  // G=1 and B=2; any other colour is skipped.
  let reading = |x: usize, y: usize| -> Option<(usize, f32)> {
    let plane = cfa.color_at(y, x);
    if plane > 2 { return None; }
    let black = black_levels[plane];
    let white = white_levels[plane].max(black + 1.0);
    let value = pixels[y * raw.width + x] as f32;
    Some((plane, ((value - black) / (white - black)).clamp(0.0, 1.0) * white_balance[plane]))
  };
  let camera_to_xyz = raw.cam_to_xyz_normalized();
  let to_linear_srgb = |camera_rgb: [f32; 3]| -> [f32; 3] {
    // The fourth component expected by four-channel camera matrices is the
    // second green sample, not CFA 3 (which denotes cyan in this decoder).
    // Feeding cyan/zero here was the source of the magenta cast.
    let camera = [camera_rgb[0], camera_rgb[1], camera_rgb[2], camera_rgb[1]];
    let xyz: [f32; 3] = std::array::from_fn(|row| (0..4).map(|column| camera_to_xyz[row][column] * camera[column]).sum());
    // rawler's camera-to-XYZ matrix follows the DNG ColorMatrix convention,
    // whose PCS is CIE XYZ referenced to a D50 white point (same convention
    // ICC profiles use) — not D65. The previous matrix here was the plain
    // XYZ(D65)->sRGB matrix, so every colour was going through an implicit,
    // un-adapted D50->D65 shift with no compensation: a Bradford-adapted
    // D50->sRGB matrix is needed instead, otherwise everything reads muted
    // and slightly off compared to a converter (like Lightroom) that
    // handles the white point correctly.
    let matrix_srgb = [
      3.1338561 * xyz[0] - 1.6168667 * xyz[1] - 0.4906146 * xyz[2],
      -0.9787684 * xyz[0] + 1.9161415 * xyz[1] + 0.0334540 * xyz[2],
      0.0719453 * xyz[0] - 0.2289914 * xyz[1] + 1.4052427 * xyz[2],
    ];
    // Some camera entries provide an incomplete colour matrix.  Do not let
    // that turn a usable RAW into a black preview: retain the as-shot,
    // white-balanced sensor RGB until a valid camera transform is available.
    let matrix_peak = matrix_srgb.iter().copied().fold(0.0_f32, f32::max);
    let matrix_sum = matrix_srgb.iter().copied().filter(|value| value.is_finite() && *value > 0.0).sum::<f32>();
    let srgb = if matrix_peak.is_finite() && matrix_peak > 0.02 && matrix_sum > 0.01 { matrix_srgb } else { camera_rgb };
    std::array::from_fn(|channel| (srgb[channel] * profile.rgb_balance[channel]).max(0.0))
  };

  // Averages the 3x3 readings around evenly spaced points. A single
  // neighbourhood builds all the Bayer planes at once, rather than scanning the
  // mosaic once per colour.
  let sampled = |scale: f32| -> (usize, Vec<[f32; 3]>) {
    let output_width = ((area.width() as f32 * scale).round() as usize).max(1);
    let output_height = ((area.height() as f32 * scale).round() as usize).max(1);
    // Sample at pixel centres.
    let centre = |output: usize, start: usize, length: usize| start + (((output as f32 + 0.5) / scale) - 0.5).round().clamp(0.0, (length - 1) as f32) as usize;
    let linear = (0..output_width * output_height)
      .into_par_iter()
      .map(|index| {
        let x = centre(index % output_width, area.x(), area.width());
        let y = centre(index / output_width, area.y(), area.height());
        let mut sums = [0.0_f32; 3];
        let mut counts = [0_u32; 3];
        for sample_y in y.saturating_sub(1).max(area.y())..(y + 2).min(area.y() + area.height()) {
          for sample_x in x.saturating_sub(1).max(area.x())..(x + 2).min(area.x() + area.width()) {
            if let Some((plane, value)) = reading(sample_x, sample_y) {
              sums[plane] += value;
              counts[plane] += 1;
            }
          }
        }
        to_linear_srgb(std::array::from_fn(|plane| if counts[plane] == 0 { 0.0 } else { sums[plane] / counts[plane] as f32 }))
      })
      .collect();
    (output_width, linear)
  };

  let (preview_width, preview) = sampled((PREVIEW_EDGE as f32 / area.width().max(area.height()) as f32).min(1.0));
  // Both sizes take their brightness from the preview, so an export is exactly
  // as bright as the photo on screen.
  let exposure_gain = exposure_gain(&preview);
  let (width, linear) = match &raw.photometric {
    _ if size == Size::Preview => (preview_width, preview),
    // Averaging would soften a full-size photo, so there each pixel's two
    // missing colours are worked out from the detail around it instead.
    RawPhotometricInterpretation::Cfa(config) if cfa.is_rgb() && (cfa.width, cfa.height) == (2, 2) => {
      let readings = (0..raw.width * raw.height).into_par_iter().map(|index| reading(index % raw.width, index / raw.width).map_or(0.0, |(_, value)| value)).collect();
      let camera = PPGDemosaic::new().demosaic(&PixF32::new_with(readings, raw.width, raw.height), cfa, &config.colors, area);
      let linear = camera.into_inner().into_par_iter().map(|rgb| to_linear_srgb(std::array::from_fn(|plane| rgb[plane].clamp(0.0, white_balance[plane])))).collect();
      (area.width(), linear)
    }
    _ => sampled(1.0),
  };

  let (curve_k, curve_lo, curve_hi) = tone_curve_params(profile.contrast);
  let mut rgb = vec![0_u8; linear.len() * 3];
  rgb.par_chunks_exact_mut(3).zip(&linear).for_each(|(output, pixel)| {
    // Move into gamma-encoded (perceptual) space *before* saturation and
    // contrast, matching how a raw converter's base curve behaves — see
    // `tone_curve` for why this is the fix for the flat/dull look.
    let gamma = pixel.map(|value| linear_to_gamma(value * exposure_gain));
    let luma = 0.2126 * gamma[0] + 0.7152 * gamma[1] + 0.0722 * gamma[2];
    for channel in 0..3 {
      let saturated = luma + (gamma[channel] - luma) * profile.saturation;
      output[channel] = to_u8(tone_curve(saturated, curve_k, curve_lo, curve_hi));
    }
  });
  let height = linear.len() / width;
  RgbImage::from_raw(width as u32, height as u32, rgb).ok_or_else(|| "The developed photo has the wrong size".to_string())
}

// A percentile-derived exposure is stable across small clipped highlights,
// unlike the previous single-pixel peak normalisation.
fn exposure_gain(linear_rgb: &[[f32; 3]]) -> f32 {
  let mut histogram = [0_u32; 256];
  for pixel in linear_rgb {
    let luminance = (0.2126 * pixel[0] + 0.7152 * pixel[1] + 0.0722 * pixel[2]).clamp(0.0, 2.0);
    histogram[((luminance * 127.5).round() as usize).min(255)] += 1;
  }
  let target = (linear_rgb.len() as f32 * 0.98) as u32;
  let mut cumulative = 0_u32;
  let mut percentile = 1.0_f32;
  for (bin, count) in histogram.iter().enumerate() {
    cumulative += count;
    if cumulative >= target { percentile = (bin as f32 / 127.5).max(0.01); break; }
  }
  (0.88 / percentile).clamp(0.25, 4.0)
}

fn encode_png(image: &RgbImage) -> Result<Vec<u8>, String> {
  let mut png = Vec::new();
  PngEncoder::new(&mut png)
    .write_image(image.as_raw(), image.width(), image.height(), image::ColorType::Rgb8.into())
    .map_err(|error| format!("RAW preview encoding failed: {error}"))?;
  Ok(png)
}

#[tauri::command]
fn decode_raw(bytes: Vec<u8>, profile: Option<String>) -> Result<RawDecodeResult, String> {
  let developed = develop(&bytes, profile.as_deref(), Size::Preview)?;
  let png = base64_encode(&encode_png(&developed.image)?);
  Ok(RawDecodeResult { png, camera_make: developed.camera_make, camera_model: developed.camera_model, profile: developed.profile, turn: developed.turn })
}

// Develops a photo again at full size, for exporting. The file arrives as the
// request body and the PNG goes back as plain bytes, because JSON would be far
// too slow for this much data. `async` keeps the window responsive meanwhile.
#[tauri::command(async)]
fn decode_raw_full_size(request: Request<'_>) -> Result<Response, String> {
  let bytes = match request.body() {
    InvokeBody::Raw(bytes) => bytes.clone(),
    // Tauri falls back to JSON where the webview can't send binary requests.
    InvokeBody::Json(value) => serde_json::from_value(value.clone()).map_err(|error| format!("The photo could not be read: {error}"))?,
  };
  let profile = request.headers().get("profile").and_then(|value| value.to_str().ok());
  Ok(Response::new(encode_png(&develop(&bytes, profile, Size::Full)?.image)?))
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
  tauri::Builder::default()
    .plugin(tauri_plugin_updater::Builder::new().build())
    .manage(updates::Updates::default())
    .invoke_handler(tauri::generate_handler![
      decode_raw,
      decode_raw_full_size,
      updates::check_for_update,
      updates::install_update,
      updates::cancel_update,
      updates::restart_to_update,
      updates::open_download_page
    ])
    .setup(|app| {
      if cfg!(debug_assertions) {
        app.handle().plugin(
          tauri_plugin_log::Builder::default()
            .level(log::LevelFilter::Info)
            .build(),
        )?;
      }
      Ok(())
    })
    .build(tauri::generate_context!())
    .expect("error while running tauri application")
    .run(updates::on_run_event);
}

#[cfg(test)]
mod tests {
  use super::{decode_raw, develop, Size, PREVIEW_EDGE};
  use image::imageops::{resize, rotate180, rotate270, rotate90, FilterType};

  // Only needed to verify `base64_encode`'s output in tests; the app never
  // needs to decode base64 on the Rust side (the frontend does that).
  fn base64_decode(input: &str) -> Vec<u8> {
    fn val(c: u8) -> Option<u32> {
      match c {
        b'A'..=b'Z' => Some((c - b'A') as u32),
        b'a'..=b'z' => Some((c - b'a' + 26) as u32),
        b'0'..=b'9' => Some((c - b'0' + 52) as u32),
        b'+' => Some(62),
        b'/' => Some(63),
        _ => None,
      }
    }
    let mut out = Vec::new();
    let bytes: Vec<u8> = input.bytes().filter(|b| *b != b'=').collect();
    for chunk in bytes.chunks(4) {
      let vals: Vec<u32> = chunk.iter().filter_map(|b| val(*b)).collect();
      let mut n = 0u32;
      for v in &vals {
        n = (n << 6) | v;
      }
      n <<= 6 * (4 - chunk.len());
      let out_bytes = [(n >> 16) as u8, (n >> 8) as u8, n as u8];
      out.extend_from_slice(&out_bytes[..chunk.len() - 1]);
    }
    out
  }

  #[test]
  fn base64_round_trips() {
    let samples: &[&[u8]] = &[b"", b"f", b"fo", b"foo", b"foob", b"fooba", b"foobar", b"\x89PNG\r\n\x1a\n"];
    for sample in samples {
      let encoded = super::base64_encode(sample);
      assert_eq!(base64_decode(&encoded), *sample, "roundtrip mismatch for {sample:?}");
    }
    // RFC 4648 section 10 test vector, spelled out explicitly.
    assert_eq!(super::base64_encode(b"foobar"), "Zm9vYmFy");
  }

  #[test]
  fn supplied_camera_fixtures_decode_to_png() {
    let fixtures: &[&[u8]] = &[
      include_bytes!("../../RAW IMAGES/canon/1.CR3"),
      include_bytes!("../../RAW IMAGES/canon/2.CR3"),
      include_bytes!("../../RAW IMAGES/canon/3.CR3"),
      include_bytes!("../../RAW IMAGES/nikon/DSC_1683.NEF"),
      include_bytes!("../../RAW IMAGES/sony/ANT00569.ARW"),
    ];
    for fixture in fixtures {
      let result = decode_raw(fixture.to_vec(), None).expect("Camera fixture should decode");
      let png = base64_decode(&result.png);
      assert!(png.starts_with(b"\x89PNG\r\n\x1a\n"));
      assert!(png.len() > 1024);
      let rendered = image::load_from_memory(&png).expect("preview PNG should be readable").to_rgb8();
      assert!(rendered.pixels().any(|pixel| pixel.0.iter().any(|value| *value > 8)), "preview should not be black");
    }
  }

  fn render_preview(fixture: &[u8]) -> image::RgbImage {
    let result = decode_raw(fixture.to_vec(), None).expect("Camera fixture should decode");
    image::load_from_memory(&base64_decode(&result.png)).expect("preview PNG should be readable").to_rgb8()
  }

  #[test]
  fn canon_preview_excludes_masked_sensor_border() {
    // The masked border renders at a brightness of 1-9 and the edges of these
    // photos at over 100, so this separates the two with plenty of margin.
    const BLACK: u32 = 40;
    let fixtures: &[(&str, &[u8])] = &[
      ("1.CR3", include_bytes!("../../RAW IMAGES/canon/1.CR3")),
      ("2.CR3", include_bytes!("../../RAW IMAGES/canon/2.CR3")),
      ("3.CR3", include_bytes!("../../RAW IMAGES/canon/3.CR3")),
    ];
    for (name, fixture) in fixtures {
      let preview = render_preview(fixture);
      let (width, height) = preview.dimensions();
      let brightness = |x: u32, y: u32| u32::from(*preview.get_pixel(x, y).0.iter().max().unwrap());
      let column = |x: u32| (0..height).map(|y| brightness(x, y)).sum::<u32>() / height;
      let row = |y: u32| (0..width).map(|x| brightness(x, y)).sum::<u32>() / width;
      for inset in 0..4 {
        for (edge, mean) in [
          ("left", column(inset)),
          ("right", column(width - 1 - inset)),
          ("top", row(inset)),
          ("bottom", row(height - 1 - inset)),
        ] {
          assert!(mean > BLACK, "{name}: {edge} edge is black {inset}px in (mean brightness {mean})");
        }
      }
      assert_eq!((width, height), (2400, 1600), "{name}: unexpected framing");
    }
  }

  #[test]
  fn nikon_and_sony_previews_keep_their_framing() {
    assert_eq!(render_preview(include_bytes!("../../RAW IMAGES/nikon/DSC_1683.NEF")).dimensions(), (2400, 1600));
    // The same framing as the 1616x1080 picture shown before, from the full-size one.
    assert_eq!(render_preview(include_bytes!("../../RAW IMAGES/sony/ANT00569.ARW")).dimensions(), (2400, 1600));
  }

  #[test]
  fn full_size_matches_the_camera_and_the_preview() {
    let fixtures: &[(&str, &[u8], (u32, u32))] = &[
      ("Canon 1", include_bytes!("../../RAW IMAGES/canon/1.CR3"), (6000, 4000)),
      ("Canon 2", include_bytes!("../../RAW IMAGES/canon/2.CR3"), (6000, 4000)),
      ("Canon 3", include_bytes!("../../RAW IMAGES/canon/3.CR3"), (6000, 4000)),
      ("Nikon", include_bytes!("../../RAW IMAGES/nikon/DSC_1683.NEF"), (6048, 4032)),
      ("Sony", include_bytes!("../../RAW IMAGES/sony/ANT00569.ARW"), (4320, 2880)),
    ];
    for (name, fixture, camera_size) in fixtures {
      let preview = develop(fixture, None, Size::Preview).expect("preview should develop").image;
      let full = develop(fixture, None, Size::Full).expect("full size should develop").image;
      assert_eq!(full.dimensions(), *camera_size, "{name}: full size");
      assert_eq!(preview.dimensions(), (PREVIEW_EDGE as u32, 1600), "{name}: preview size");

      // Same picture, same brightness and colour, compared block by block.
      let (small, small_full) = (resize(&preview, 60, 40, FilterType::Triangle), resize(&full, 60, 40, FilterType::Triangle));
      let worst = small.iter().zip(small_full.iter()).map(|(a, b)| a.abs_diff(*b)).max().unwrap();
      assert!(worst <= 6, "{name}: preview and full size differ by {worst}/255");
    }
  }

  // The same photo as the camera would have saved it when held another way:
  // only the orientation at the start of the file is different.
  fn with_orientation(fixture: &[u8], orientation: u8) -> Vec<u8> {
    let entry = b"\x12\x01\x03\x00\x01\x00\x00\x00\x01\x00";
    let position = fixture.windows(entry.len()).position(|bytes| bytes == entry).expect("fixture should record an orientation");
    let mut turned = fixture.to_vec();
    turned[position + 8] = orientation;
    turned
  }

  #[test]
  fn photos_taken_sideways_or_upside_down_open_upright() {
    let canon: &[u8] = include_bytes!("../../RAW IMAGES/canon/1.CR3");
    let nikon: &[u8] = include_bytes!("../../RAW IMAGES/nikon/DSC_1683.NEF");
    let sony: &[u8] = include_bytes!("../../RAW IMAGES/sony/ANT00569.ARW");
    let level = |fixture| develop(fixture, None, Size::Preview).expect("preview should develop");
    let turned = |fixture, orientation| develop(&with_orientation(fixture, orientation), None, Size::Preview).expect("preview should develop");

    assert_eq!(level(canon).turn, 0);
    let clockwise = turned(canon, 6);
    assert_eq!(clockwise.turn, 90);
    assert!(clockwise.image == rotate90(&level(canon).image), "Canon should be turned clockwise");
    let anticlockwise = turned(nikon, 8);
    assert_eq!(anticlockwise.turn, 270);
    assert!(anticlockwise.image == rotate270(&level(nikon).image), "Nikon should be turned anticlockwise");
    let upside_down = turned(sony, 3);
    assert_eq!(upside_down.turn, 180);
    assert!(upside_down.image == rotate180(&level(sony).image), "Sony should be turned the right way up");

    let full = develop(&with_orientation(canon, 6), None, Size::Full).expect("full size should develop").image;
    assert_eq!(full.dimensions(), (4000, 6000));
  }
}
