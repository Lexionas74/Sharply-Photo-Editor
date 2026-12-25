use fast_image_resize::{
  images::{Image, ImageRef},
  FilterType, PixelType, ResizeAlg, ResizeOptions, Resizer,
};
use image::{RgbImage, RgbaImage};

fn resized(pixels: &[u8], (width, height): (u32, u32), (new_width, new_height): (u32, u32), kind: PixelType) -> Result<Vec<u8>, String> {
  let from = ImageRef::new(width, height, pixels, kind).map_err(|error| error.to_string())?;
  let mut to = Image::new(new_width, new_height, kind);
  let options = ResizeOptions::new().resize_alg(ResizeAlg::Convolution(FilterType::Lanczos3));
  Resizer::new().resize(&from, &mut to, &options).map_err(|error| error.to_string())?;
  Ok(to.into_vec())
}

pub fn resize(photo: &RgbImage, width: u32, height: u32) -> Result<RgbImage, String> {
  let pixels = resized(photo.as_raw(), photo.dimensions(), (width, height), PixelType::U8x3)?;
  RgbImage::from_raw(width, height, pixels).ok_or_else(|| "The photo could not be resized".to_string())
}

pub fn resize_transparent(picture: &RgbaImage, width: u32, height: u32) -> Result<RgbaImage, String> {
  let pixels = resized(picture.as_raw(), picture.dimensions(), (width, height), PixelType::U8x4)?;
  RgbaImage::from_raw(width, height, pixels).ok_or_else(|| "The picture could not be resized".to_string())
}

/// Shrinks a photo so that its longer side is at most `edge`. It never grows.
pub fn fit_within(photo: RgbImage, edge: u32) -> Result<RgbImage, String> {
  let (width, height) = photo.dimensions();
  let longest = width.max(height);
  if longest <= edge {
    return Ok(photo);
  }
  let fit = |side: u32| ((f64::from(side) * f64::from(edge) / f64::from(longest)).round() as u32).max(1);
  resize(&photo, fit(width), fit(height))
}

#[cfg(test)]
mod tests {
  use super::{fit_within, resize_transparent};
  use image::{Rgb, RgbImage, Rgba, RgbaImage};

  #[test]
  fn photos_shrink_to_fit_but_never_grow() {
    let size = |width, height| fit_within(RgbImage::new(width, height), 640).unwrap().dimensions();
    assert_eq!(size(6000, 4000), (640, 427));
    assert_eq!(size(4000, 6000), (427, 640));
    assert_eq!(size(640, 200), (640, 200));
    assert_eq!(size(300, 200), (300, 200));
    assert_eq!(size(9000, 2), (640, 1));
  }

  #[test]
  fn colours_and_places_stay_what_they_were() {
    let photo = RgbImage::from_fn(1200, 800, |x, _| if x < 600 { Rgb([200, 40, 10]) } else { Rgb([10, 90, 250]) });
    let small = fit_within(photo, 120).unwrap();
    assert_eq!((small.get_pixel(20, 40), small.get_pixel(100, 40)), (&Rgb([200, 40, 10]), &Rgb([10, 90, 250])));
  }

  #[test]
  fn see_through_edges_do_not_turn_dark() {
    // Clear pixels are black underneath, which must not be mixed in.
    let logo = RgbaImage::from_fn(400, 400, |x, _| if x < 201 { Rgba([255, 255, 255, 255]) } else { Rgba([0, 0, 0, 0]) });
    let small = resize_transparent(&logo, 40, 40).unwrap();
    assert!(small.pixels().filter(|pixel| pixel[3] > 20).all(|pixel| pixel[0] > 245));
  }
}
