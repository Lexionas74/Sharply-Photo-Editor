//! Draws the finished photo for an export. The maths are those of
//! src/imageAdjustments.ts, and the tests hold the two together: change one,
//! change both. Everything works on strips of rows, on all processor cores that
//! Sharply uses, and never needs more memory than two copies of the photo.

use image::RgbImage;
use rayon::prelude::*;
use serde::Deserialize;

#[derive(Clone, Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Adjustments {
  exposure: f32,
  contrast: f32,
  highlights: f32,
  shadows: f32,
  whites: f32,
  blacks: f32,
  temperature: f32,
  tint: f32,
  texture: f32,
  clarity: f32,
  dehaze: f32,
  vibrance: f32,
  saturation: f32,
  sharpening: f32,
  noise_reduction: f32,
  vignette: f32,
}

/// The part of the photo that is in the picture, from src/photoFrame.ts.
/// `corner` is what's in the picture's top left corner, and `across` and `down`
/// lead from there along its edges, all as fractions of the photo.
#[derive(Clone, Debug, Deserialize)]
pub struct Frame {
  width: u32,
  height: u32,
  corner: [f64; 2],
  across: [f64; 2],
  down: [f64; 2],
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Look {
  pub adjustments: Adjustments,
  pub frame: Frame,
  /// The width of the photo that the edits were made on.
  pub edited_width: f64,
}

pub fn render(photo: RgbImage, look: &Look) -> RgbImage {
  let detail_scale = f64::from(photo.width()) / look.edited_width;
  adjust(framed(photo, &look.frame), &look.adjustments, detail_scale)
}

fn framed(photo: RgbImage, frame: &Frame) -> RgbImage {
  let size = [f64::from(photo.width()), f64::from(photo.height())];
  let (width, height) = (frame.width.max(1), frame.height.max(1));
  // The steps through the photo, in its pixels, for one pixel of the picture.
  let across: [f64; 2] = std::array::from_fn(|axis| frame.across[axis] * size[axis] / f64::from(width));
  let down: [f64; 2] = std::array::from_fn(|axis| frame.down[axis] * size[axis] / f64::from(height));
  let start: [f64; 2] = std::array::from_fn(|axis| frame.corner[axis] * size[axis] + (across[axis] + down[axis]) / 2.0 - 0.5);

  let is_whole = |value: f64| (value - value.round()).abs() < 1e-3;
  let is_step = |value: f64, steps: u32| (value - value.round()).abs() * f64::from(steps) < 1e-2;
  let is_straight = start.iter().all(|value| is_whole(*value)) && across.iter().all(|value| is_step(*value, width)) && down.iter().all(|value| is_step(*value, height));
  if is_straight && across[0] > 0.0 && photo.dimensions() == (width, height) {
    return photo;
  }

  let mut picture = RgbImage::new(width, height);
  let (photo_width, photo_height) = (photo.width() as usize, photo.height() as usize);
  let pixels = photo.as_raw();
  let row_bytes = width as usize * 3;
  picture.par_chunks_mut(row_bytes).enumerate().for_each(|(y, row)| {
    let from: [f64; 2] = std::array::from_fn(|axis| start[axis] + down[axis] * y as f64);
    if is_straight {
      // Turned by quarters at most, so every pixel is copied as it is.
      let [x0, y0] = from.map(|value| value.round() as i64);
      let [step_x, step_y] = across.map(|value| value.round() as i64);
      for (x, pixel) in row.chunks_exact_mut(3).enumerate() {
        let x_from = (x0 + step_x * x as i64).clamp(0, photo_width as i64 - 1) as usize;
        let y_from = (y0 + step_y * x as i64).clamp(0, photo_height as i64 - 1) as usize;
        let at = (y_from * photo_width + x_from) * 3;
        pixel.copy_from_slice(&pixels[at..at + 3]);
      }
      return;
    }
    for (x, pixel) in row.chunks_exact_mut(3).enumerate() {
      let at_x = from[0] + across[0] * x as f64;
      let at_y = from[1] + across[1] * x as f64;
      pixel.copy_from_slice(&between(pixels, photo_width, photo_height, at_x, at_y));
    }
  });
  picture
}

// The colour between pixels, from the 16 around it. Going straight from one
// pixel to the next instead would soften the photo.
fn between(pixels: &[u8], width: usize, height: usize, x: f64, y: f64) -> [u8; 3] {
  let weights = |t: f32| {
    let (t2, t3) = (t * t, t * t * t);
    [(-t3 + 2.0 * t2 - t) / 2.0, (3.0 * t3 - 5.0 * t2 + 2.0) / 2.0, (-3.0 * t3 + 4.0 * t2 + t) / 2.0, (t3 - t2) / 2.0]
  };
  let (left, top) = (x.floor(), y.floor());
  let (across, down) = (weights((x - left) as f32), weights((y - top) as f32));
  let column = |step: usize| (left as i64 - 1 + step as i64).clamp(0, width as i64 - 1) as usize * 3;
  let columns = [column(0), column(1), column(2), column(3)];

  let mut sum = [0.0_f32; 3];
  for (step, weight) in down.into_iter().enumerate() {
    let row = (top as i64 - 1 + step as i64).clamp(0, height as i64 - 1) as usize * width * 3;
    for (channel, sum) in sum.iter_mut().enumerate() {
      let mut value = 0.0;
      for (column, weight) in columns.iter().zip(across) {
        value += f32::from(pixels[row + column + channel]) * weight;
      }
      *sum += value * weight;
    }
  }
  sum.map(to_byte)
}

// The way a browser stores a colour: 0.5 goes to the nearest even number.
#[inline]
fn to_byte(value: f32) -> u8 {
  value.clamp(0.0, 255.0).round_ties_even() as u8
}

#[inline]
fn luma([r, g, b]: [f32; 3]) -> f32 {
  0.2126 * r + 0.7152 * g + 0.0722 * b
}

fn adjust(mut photo: RgbImage, adjustments: &Adjustments, detail_scale: f64) -> RgbImage {
  let Adjustments { texture, clarity, dehaze, sharpening, noise_reduction, vignette, .. } = *adjustments;
  let short_side = f64::from(photo.width().min(photo.height()));
  // Fine detail is measured in preview pixels, see imageAdjustments.ts.
  let detail_radius = |radius: f64| js_round(((radius * 2.0 + 1.0) * detail_scale - 1.0) / 2.0);
  let sharpen = |photo: &RgbImage, radius: f64, amount: f32| {
    blurred_with(photo, radius, |pixel| [luma(pixel)], move |pixel, luma, [blurred]| {
      let delta = (luma[0] - blurred) * amount;
      pixel.map(|value| to_byte(value + delta))
    })
  };

  tone_and_colour(&mut photo, adjustments);
  if texture != 0.0 {
    photo = sharpen(&photo, detail_radius(2.0), texture / 100.0 * 0.5);
  }
  if clarity != 0.0 {
    photo = sharpen(&photo, js_round(short_side * 0.012).max(4.0), clarity / 100.0 * 0.45);
  }
  if dehaze != 0.0 {
    let amount = dehaze / 100.0 * 0.6;
    let crush = (dehaze / 100.0).max(0.0) * 0.05;
    let boost = 1.0 + (dehaze / 100.0).max(0.0) * 0.15;
    photo = blurred_with(&photo, js_round(short_side * 0.04).max(8.0), |pixel| [luma(pixel)], move |pixel, measured, [blurred]| {
      let delta = (measured[0] - blurred) * amount;
      let cleared = pixel.map(|value| ((f32::from(to_byte(value + delta)) / 255.0 - crush) / (1.0 - crush)).clamp(0.0, 1.0));
      let grey = luma(cleared);
      cleared.map(|value| to_byte((grey + (value - grey) * boost) * 255.0))
    });
  }
  if sharpening > 0.0 {
    photo = sharpen(&photo, detail_radius(1.0), sharpening / 100.0 * 0.8);
  }
  if noise_reduction > 0.0 {
    let mix = noise_reduction / 100.0 * 0.6;
    let radius = detail_radius(1.0 + js_round(f64::from(noise_reduction) / 100.0 * 3.0));
    photo = blurred_with(&photo, radius, |pixel| pixel, move |pixel, _, blurred| {
      std::array::from_fn(|channel| to_byte(pixel[channel] * (1.0 - mix) + blurred[channel] * mix))
    });
  }
  if vignette > 0.0 {
    darken_edges(&mut photo, vignette / 100.0 * 0.7);
  }
  photo
}

// Half goes up, also below zero.
fn js_round(value: f64) -> f64 {
  (value + 0.5).floor()
}

fn smoothstep(from: f32, to: f32, value: f32) -> f32 {
  let t = ((value - from) / (to - from)).clamp(0.0, 1.0);
  t * t * (3.0 - 2.0 * t)
}

fn tone_and_colour(photo: &mut RgbImage, adjustments: &Adjustments) {
  let Adjustments { exposure, contrast, highlights, shadows, whites, blacks, temperature, tint, vibrance, saturation, .. } = *adjustments;
  if [exposure, contrast, highlights, shadows, whites, blacks, temperature, tint, vibrance, saturation].iter().all(|value| *value == 0.0) {
    return;
  }

  let light = 2.0_f64.powf(f64::from(exposure) / 100.0 * 2.0);
  let exposed = |balance: f64| -> [f32; 256] {
    std::array::from_fn(|value| {
      let value = (value as f64 / 255.0 * balance).clamp(0.0, 1.0);
      let linear = if value <= 0.04045 { value / 12.92 } else { ((value + 0.055) / 1.055).powf(2.4) } * light;
      (if linear <= 0.003_130_8 { linear * 12.92 } else { 1.055 * linear.powf(1.0 / 2.4) - 0.055 }) as f32
    })
  };
  let (temperature, tint) = (f64::from(temperature) / 100.0, f64::from(tint) / 100.0);
  let [reds, greens, blues] = [1.0 + temperature * 0.3, 1.0 - tint * 0.25, 1.0 - temperature * 0.3].map(exposed);

  const STEPS: usize = 4096;
  let steepness = f64::from(contrast) / 100.0 * 3.4;
  let sigmoid = |value: f64| 1.0 / (1.0 + (-steepness * (value - 0.5)).exp());
  let (low, high) = (sigmoid(0.0), sigmoid(1.0));
  let curve: Vec<f32> = (0..STEPS + 2)
    .map(|step| step as f64 / STEPS as f64)
    .map(|value| (if (high - low).abs() < 1e-5 { value } else { (sigmoid(value) - low) / (high - low) }).clamp(0.0, 1.0) as f32)
    .collect();
  let curved = |value: f32| {
    let at = value * STEPS as f32;
    let step = at as usize;
    curve[step] + (curve[step + 1] - curve[step]) * (at - step as f32)
  };

  let black_point = -(blacks / 100.0) * 0.15;
  let range = (1.0 - whites / 100.0 * 0.15 - black_point).max(0.05);
  let (highlights, shadows) = (highlights / 100.0 * 0.5, shadows / 100.0 * 0.5);
  let vibrance = vibrance / 100.0 * 0.8;
  let saturation = 1.0 + saturation / 100.0 * 0.8;

  let row = photo.width() as usize * 3;
  photo.par_chunks_mut(row * 16).for_each(|rows| {
    for pixel in rows.chunks_exact_mut(3) {
      let mut colour = [reds[pixel[0] as usize], greens[pixel[1] as usize], blues[pixel[2] as usize]];
      let brightness = luma(colour);
      let shift = highlights * smoothstep(0.45, 1.0, brightness) + shadows * (1.0 - smoothstep(0.0, 0.55, brightness));
      colour = colour.map(|value| curved(((value + shift - black_point) / range).clamp(0.0, 1.0)));

      let grey = luma(colour);
      let chroma = colour[0].max(colour[1]).max(colour[2]) - colour[0].min(colour[1]).min(colour[2]);
      let vivid = 1.0 + vibrance * (1.0 - chroma);
      colour = colour.map(|value| grey + (value - grey) * vivid);
      let grey = luma(colour);
      for (byte, value) in pixel.iter_mut().zip(colour) {
        *byte = to_byte((grey + (value - grey) * saturation).clamp(0.0, 1.0) * 255.0);
      }
    }
  });
}

// Draws every pixel from itself and from the average of what's around it, out to
// `radius` pixels each way. `measure` says what to average.
fn blurred_with<const N: usize>(
  photo: &RgbImage,
  radius: f64,
  measure: impl Fn([f32; 3]) -> [f32; N] + Sync,
  mix: impl Fn([f32; 3], [f32; N], [f32; N]) -> [u8; 3] + Sync,
) -> RgbImage {
  let (width, height) = (photo.width() as usize, photo.height() as usize);
  let radius = (radius as usize).max(1);
  let window = (radius * 2 + 1) as f32;
  let pixels = photo.as_raw();
  let measured = |y: usize| pixels[y * width * 3..(y + 1) * width * 3].chunks_exact(3).map(|pixel| measure([pixel[0], pixel[1], pixel[2]].map(f32::from)));

  // The average along a row, by adding what comes in and taking off what leaves.
  let blur_row = |y: usize, values: &mut Vec<[f32; N]>, output: &mut [[f32; N]]| {
    values.clear();
    values.extend(measured(y));
    let at = |x: usize| values[x.min(width - 1)];
    let mut sum: [f32; N] = std::array::from_fn(|n| values[0][n] * (radius + 1) as f32 + (1..=radius).map(|x| at(x)[n]).sum::<f32>());
    for (x, output) in output.iter_mut().enumerate() {
      *output = sum.map(|sum| sum / window);
      let (enters, leaves) = (at(x + radius + 1), values[x.saturating_sub(radius)]);
      for n in 0..N {
        sum[n] += enters[n] - leaves[n];
      }
    }
  };

  let mut picture = RgbImage::new(photo.width(), photo.height());
  // Strips no shorter than this keep the rows that two of them need few.
  let strip = (radius * 2).max(64);
  picture.par_chunks_mut(width * 3 * strip).enumerate().for_each(|(index, output)| {
    let first = index * strip;
    let rows = output.len() / (width * 3);
    let mut values = Vec::with_capacity(width);
    let mut blurred = vec![[0.0_f32; N]; width * (rows + radius * 2)];
    for (row, output) in blurred.chunks_exact_mut(width).enumerate() {
      blur_row((first + row).saturating_sub(radius).min(height - 1), &mut values, output);
    }

    let mut sums = vec![[0.0_f32; N]; width];
    let add = |rows: &[[f32; N]], sign: f32, sums: &mut Vec<[f32; N]>| {
      for (sum, value) in sums.iter_mut().zip(rows) {
        for n in 0..N {
          sum[n] += value[n] * sign;
        }
      }
    };
    let row_of = |row: usize| &blurred[row * width..(row + 1) * width];
    for row in 0..radius * 2 {
      add(row_of(row), 1.0, &mut sums);
    }
    for (row, output) in output.chunks_exact_mut(width * 3).enumerate() {
      add(row_of(row + radius * 2), 1.0, &mut sums);
      let from = &pixels[(first + row) * width * 3..];
      for ((output, from), sum) in output.chunks_exact_mut(3).zip(from.chunks_exact(3)).zip(&sums) {
        let pixel = [from[0], from[1], from[2]].map(f32::from);
        output.copy_from_slice(&mix(pixel, measure(pixel), sum.map(|sum| sum / window)));
      }
      add(row_of(row), -1.0, &mut sums);
    }
  });
  picture
}

fn darken_edges(photo: &mut RgbImage, strength: f32) {
  let row = photo.width() as usize * 3;
  let centre = [photo.width() as f32 / 2.0, photo.height() as f32 / 2.0];
  let furthest = (centre[0] * centre[0] + centre[1] * centre[1]).sqrt();
  photo.par_chunks_mut(row).enumerate().for_each(|(y, row)| {
    let dy = y as f32 - centre[1];
    for (x, pixel) in row.chunks_exact_mut(3).enumerate() {
      let dx = x as f32 - centre[0];
      let factor = 1.0 - smoothstep(0.4, 1.1, (dx * dx + dy * dy).sqrt() / furthest) * strength;
      for value in pixel {
        *value = to_byte(f32::from(*value) * factor);
      }
    }
  });
}

#[cfg(test)]
mod tests {
  use super::{adjust, framed, render, Adjustments, Frame, Look};
  use image::{Rgb, RgbImage};
  use serde::Deserialize;

  #[derive(Deserialize)]
  #[serde(rename_all = "camelCase")]
  struct Case {
    name: String,
    adjustments: Adjustments,
    detail_scale: f64,
  }

  #[derive(Deserialize)]
  struct Cases {
    width: u32,
    height: u32,
    cases: Vec<Case>,
  }

  // Made with src/imageAdjustments.ts by src/nativeRenderer.test.ts: a photo,
  // then what it looks like in each case.
  #[test]
  fn photos_look_the_same_as_in_the_window() {
    let Cases { width, height, cases } = serde_json::from_slice(include_bytes!("../fixtures/adjustments.json")).unwrap();
    let mut pictures = include_bytes!("../fixtures/adjustments.rgb").chunks_exact((width * height * 3) as usize);
    let photo = RgbImage::from_raw(width, height, pictures.next().unwrap().to_vec()).unwrap();
    assert!(cases.len() > 10 && pictures.len() == cases.len());
    for (Case { name, adjustments, detail_scale }, expected) in cases.iter().zip(pictures) {
      let actual = adjust(photo.clone(), adjustments, *detail_scale);
      let differences = || actual.iter().zip(expected).map(|(a, b)| a.abs_diff(*b));
      assert!(differences().max().unwrap() <= 1, "{name}: off by up to {:?}", differences().max());
      let off = differences().filter(|difference| *difference > 0).count();
      assert!(off * 100 < expected.len(), "{name}: {off} of {} values are off", expected.len());
      assert!(name == "nothing" || photo.as_raw() != expected, "{name} should change the photo");
    }
  }

  fn photo(width: u32, height: u32) -> RgbImage {
    RgbImage::from_fn(width, height, |x, y| Rgb([(x * 7 % 256) as u8, (y * 11 % 256) as u8, ((x + y) % 256) as u8]))
  }

  #[test]
  fn strips_leave_no_marks() {
    // One strip for the first, several for the others, and the same result.
    let photo = photo(90, 500);
    let adjustments = Adjustments { clarity: 80.0, dehaze: 60.0, noise_reduction: 50.0, ..Default::default() };
    let whole = adjust(photo.clone(), &adjustments, 1.0);
    // The rows in the middle don't know how tall the photo is.
    let taller = RgbImage::from_fn(90, 700, |x, y| *photo.get_pixel(x, y.min(499)));
    let part = adjust(taller, &adjustments, 1.0);
    let worst = (0..440).flat_map(|y| (0..90).map(move |x| (x, y))).flat_map(|(x, y)| (0..3).map(move |channel| (x, y, channel)));
    assert!(worst.map(|(x, y, channel)| whole.get_pixel(x, y)[channel].abs_diff(part.get_pixel(x, y)[channel])).max().unwrap() <= 1);
  }

  #[test]
  fn turns_and_crops_copy_pixels_as_they_are() {
    let photo = photo(60, 40);
    let frame = |width, height, corner, across, down| framed(photo.clone(), &Frame { width, height, corner, across, down });
    assert!(frame(60, 40, [0.0, 0.0], [1.0, 0.0], [0.0, 1.0]) == photo);
    assert!(frame(40, 60, [0.0, 1.0], [0.0, -1.0], [1.0, 0.0]) == image::imageops::rotate90(&photo));
    assert!(frame(60, 40, [1.0, 1.0], [-1.0, 0.0], [0.0, -1.0]) == image::imageops::rotate180(&photo));
    assert!(frame(40, 60, [1.0, 0.0], [0.0, 1.0], [-1.0, 0.0]) == image::imageops::rotate270(&photo));
    let cropped = frame(20, 10, [7.0 / 60.0, 3.0 / 40.0], [20.0 / 60.0, 0.0], [0.0, 10.0 / 40.0]);
    assert!(cropped == image::imageops::crop_imm(&photo, 7, 3, 20, 10).to_image());
  }

  #[test]
  fn a_tilted_frame_reads_between_the_pixels() {
    // Brightness rises evenly to the right and down, so it is known everywhere.
    let photo = RgbImage::from_fn(200, 100, |x, y| Rgb([(x + y / 2) as u8, x as u8, y as u8]));
    let (sin, cos) = 10.0_f64.to_radians().sin_cos();
    let (width, height) = (80.0, 40.0);
    let across = [width * cos / 200.0, width * sin / 100.0];
    let down = [-height * sin / 200.0, height * cos / 100.0];
    let picture = framed(photo, &Frame { width: 80, height: 40, corner: [0.3, 0.2], across, down });
    for (x, y) in [(0, 0), (79, 0), (0, 39), (79, 39), (40, 20)] {
      let (dx, dy) = (f64::from(x) + 0.5, f64::from(y) + 0.5);
      let expected = [60.0 + dx * cos - dy * sin - 0.5, 20.0 + dx * sin + dy * cos - 0.5];
      let pixel = picture.get_pixel(x, y);
      assert!((f64::from(pixel[1]) - expected[0]).abs() <= 1.0 && (f64::from(pixel[2]) - expected[1]).abs() <= 1.0, "{pixel:?} should be {expected:?}");
    }
  }

  #[test]
  fn tiny_photos_survive_everything() {
    let all = Adjustments { exposure: 20.0, contrast: 40.0, texture: 30.0, clarity: 50.0, dehaze: 50.0, sharpening: 50.0, noise_reduction: 50.0, vignette: 50.0, ..Default::default() };
    for (width, height) in [(1, 1), (3, 1), (1, 90), (5, 4)] {
      let frame = Frame { width, height, corner: [0.0, 0.0], across: [1.0, 0.0], down: [0.0, 1.0] };
      assert_eq!(render(photo(width, height), &Look { adjustments: all.clone(), frame, edited_width: 1.0 }).dimensions(), (width, height));
    }
  }
}
