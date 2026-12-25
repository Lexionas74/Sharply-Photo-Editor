//! Turns RAW files into pictures.

use std::sync::Arc;

use image::{imageops::{rotate180, rotate270, rotate90}, DynamicImage, ImageFormat, RgbImage};
use rawler::{
  decoders::RawDecodeParams,
  exif::Exif,
  formats::tiff::{reader::TiffReader, GenericTiffReader},
  imgop::{
    sensor::{bayer::ppg::PPGDemosaic, Demosaic},
    Dim2, Point, Rect,
  },
  pixarray::PixF32,
  rawimage::{RawImageData, RawPhotometricInterpretation},
  rawsource::RawSource,
  tags::ExifTag,
  RawImage,
};
use rayon::prelude::*;

use crate::resize::fit_within;

pub const PREVIEW_EDGE: usize = 2400;

// A full-size photo is developed this many rows at a time. All of it at once
// takes 12 bytes for every pixel, which is hundreds of megabytes.
const STRIP: usize = 128;
// Working out a pixel's missing colours looks at its neighbours, so each strip
// needs some rows of the ones beside it.
const STRIP_MARGIN: usize = 8;

#[derive(Clone, Copy, PartialEq)]
pub enum Size {
  // Quick to make and to edit; what the app shows.
  Preview,
  // Every pixel the camera recorded; what Export saves.
  Full,
}

pub struct Developed {
  pub image: RgbImage,
  pub details: Details,
  pub exif: Exif,
}

#[derive(Clone, Debug, PartialEq)]
pub struct Details {
  pub camera_make: String,
  pub camera_model: String,
  pub profile: String,
  // Degrees clockwise that the photo was turned to be upright.
  pub turn: u32,
  // The size it has when it's developed at full size, upright.
  pub full: (u32, u32),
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

// Curves are looked up, and drawn straight between two steps. Working one out
// for every colour of every pixel took longer than all other developing.
struct Table {
  low: f32,
  steps_per_unit: f32,
  values: Vec<f32>,
}

impl Table {
  const STEPS: usize = 1 << 16;

  fn new(low: f32, high: f32, curve: impl Fn(f32) -> f32) -> Self {
    let step = (high - low) / Self::STEPS as f32;
    Self { low, steps_per_unit: 1.0 / step, values: (0..Self::STEPS + 2).map(|index| curve(low + index as f32 * step)).collect() }
  }

  #[inline]
  fn at(&self, value: f32) -> f32 {
    let position = ((value - self.low) * self.steps_per_unit).clamp(0.0, Self::STEPS as f32);
    let step = position as usize;
    self.values[step] + (self.values[step + 1] - self.values[step]) * (position - step as f32)
  }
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
  let embedded = embedded.into_rgb8();
  let full = embedded.dimensions();
  let embedded = if size == Size::Preview { fit_within(embedded, PREVIEW_EDGE as u32)? } else { embedded };
  let camera_make = metadata.as_ref().map(|data| data.make.as_str()).unwrap_or("Camera");
  let camera_model = metadata.as_ref().map(|data| data.model.as_str()).unwrap_or("Embedded preview");
  Ok(Developed {
    image: embedded,
    details: Details {
      camera_make: camera_make.to_string(),
      camera_model: camera_model.to_string(),
      profile: format!("{} (embedded preview)", camera_profile(requested_profile, camera_make).name),
      turn: 0,
      full,
    },
    exif: Exif::default(),
  })
}

pub fn develop(file: Vec<u8>, requested_profile: Option<&str>, size: Size) -> Result<Developed, String> {
  let source = RawSource::new_from_shared_vec(Arc::new(file));
  let mut developed = develop_as_recorded(&source, requested_profile, size)?;
  if let Some(exif) = rawler::get_decoder(&source).and_then(|decoder| decoder.raw_metadata(&source, &RawDecodeParams::default())).ok().map(|metadata| metadata.exif) {
    developed.exif = exif;
  }
  let (width, height) = developed.details.full;
  developed.details.turn = turn_to_upright(&developed.exif);
  if developed.details.turn % 180 == 90 {
    developed.details.full = (height, width);
  }
  developed.image = match developed.details.turn {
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
fn turn_to_upright(exif: &Exif) -> u32 {
  match exif.orientation {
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
  let area = picture_area(&raw);
  Ok(Developed {
    image,
    details: Details { camera_make: raw.clean_make, camera_model: raw.clean_model, profile: profile.name.to_string(), turn: 0, full: (area.width() as u32, area.height() as u32) },
    exif: Exif::default(),
  })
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
  let (curve_k, curve_lo, curve_hi) = tone_curve_params(profile.contrast);
  const BRIGHTEST: f32 = 4.0;
  let gamma_curve = Table::new(0.0, BRIGHTEST, linear_to_gamma);
  let contrast_curve = Table::new(-0.2, 1.2, |value| tone_curve(value, curve_k, curve_lo, curve_hi));
  let finish = |output: &mut [u8], pixel: [f32; 3]| {
    // Move into gamma-encoded (perceptual) space *before* saturation and
    // contrast, matching how a raw converter's base curve behaves — see
    // `tone_curve` for why this is the fix for the flat/dull look.
    let gamma = pixel.map(|value| value * exposure_gain).map(|value| if value < BRIGHTEST { gamma_curve.at(value) } else { linear_to_gamma(value) });
    let luma = 0.2126 * gamma[0] + 0.7152 * gamma[1] + 0.0722 * gamma[2];
    for channel in 0..3 {
      let saturated = luma + (gamma[channel] - luma) * profile.saturation;
      output[channel] = to_u8(contrast_curve.at(saturated));
    }
  };
  let finish_all = |width: usize, linear: Vec<[f32; 3]>| {
    let mut rgb = vec![0_u8; linear.len() * 3];
    rgb.par_chunks_exact_mut(3).zip(&linear).for_each(|(output, pixel)| finish(output, *pixel));
    (width, rgb)
  };

  let (width, rgb) = match &raw.photometric {
    _ if size == Size::Preview => finish_all(preview_width, preview),
    // Averaging would soften a full-size photo, so there each pixel's two
    // missing colours are worked out from the detail around it instead.
    RawPhotometricInterpretation::Cfa(config) if cfa.is_rgb() && (cfa.width, cfa.height) == (2, 2) && area.height() > STRIP_MARGIN => {
      drop(preview);
      let (width, height) = (area.width(), area.height());
      let mut rgb = vec![0_u8; width * height * 3];
      rgb.par_chunks_mut(width * 3 * STRIP).enumerate().for_each(|(index, output)| {
        let first = index * STRIP;
        let start = first.saturating_sub(STRIP_MARGIN);
        let end = (first + output.len() / (width * 3) + STRIP_MARGIN).min(height);
        let readings = (start..end).flat_map(|y| (0..width).map(move |x| (area.x() + x, area.y() + y))).map(|(x, y)| reading(x, y).map_or(0.0, |(_, value)| value)).collect();
        let strip = Dim2::new(width, end - start);
        let camera = PPGDemosaic::new().demosaic(&PixF32::new_with(readings, strip.w, strip.h), &cfa.shift(area.x(), area.y() + start), &config.colors, Rect::new(Point::zero(), strip));
        for (output, pixel) in output.chunks_exact_mut(3).zip(&camera.pixels()[(first - start) * width..]) {
          finish(output, to_linear_srgb(std::array::from_fn(|plane| pixel[plane].clamp(0.0, white_balance[plane]))));
        }
      });
      (width, rgb)
    }
    _ => { let (width, linear) = sampled(1.0); finish_all(width, linear) }
  };
  let height = rgb.len() / 3 / width;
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

#[cfg(test)]
mod tests {
  use super::{Developed, Size, PREVIEW_EDGE};
  use image::{imageops::{resize, rotate180, rotate270, rotate90, FilterType}, RgbImage};

  fn develop(file: &[u8], profile: Option<&str>, size: Size) -> Result<Developed, String> {
    super::develop(file.to_vec(), profile, size)
  }

  fn render_preview(fixture: &[u8]) -> RgbImage {
    develop(fixture, None, Size::Preview).expect("Camera fixture should decode").image
  }

  #[test]
  fn supplied_camera_fixtures_are_not_black() {
    let fixtures: &[&[u8]] = &[
      include_bytes!("../../RAW IMAGES/canon/1.CR3"),
      include_bytes!("../../RAW IMAGES/canon/2.CR3"),
      include_bytes!("../../RAW IMAGES/canon/3.CR3"),
      include_bytes!("../../RAW IMAGES/nikon/DSC_1683.NEF"),
      include_bytes!("../../RAW IMAGES/sony/ANT00569.ARW"),
    ];
    for fixture in fixtures {
      assert!(render_preview(fixture).pixels().any(|pixel| pixel.0.iter().any(|value| *value > 8)), "preview should not be black");
    }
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
  fn a_chosen_profile_is_used_instead_of_the_cameras_own() {
    let profile = |requested| develop(include_bytes!("../../RAW IMAGES/canon/1.CR3"), requested, Size::Preview).unwrap().details.profile;
    assert_eq!(profile(None), "Canon Camera Color");
    assert_eq!(profile(Some("auto")), "Canon Camera Color");
    assert_eq!(profile(Some("leica")), "Leica Camera Color");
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

    assert_eq!(level(canon).details.turn, 0);
    let clockwise = turned(canon, 6);
    assert_eq!(clockwise.details.turn, 90);
    assert!(clockwise.image == rotate90(&level(canon).image), "Canon should be turned clockwise");
    let anticlockwise = turned(nikon, 8);
    assert_eq!(anticlockwise.details.turn, 270);
    assert!(anticlockwise.image == rotate270(&level(nikon).image), "Nikon should be turned anticlockwise");
    let upside_down = turned(sony, 3);
    assert_eq!(upside_down.details.turn, 180);
    assert!(upside_down.image == rotate180(&level(sony).image), "Sony should be turned the right way up");

    let full = develop(&with_orientation(canon, 6), None, Size::Full).expect("full size should develop").image;
    assert_eq!(full.dimensions(), (4000, 6000));
    assert_eq!(clockwise.details.full, (4000, 6000));
  }
}
