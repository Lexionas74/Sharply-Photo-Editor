//! Reads any photo that Sharply can open: upright, and in the colours of sRGB.

use std::{
  io::Cursor,
  panic::{catch_unwind, AssertUnwindSafe},
  path::Path,
};

use image::{DynamicImage, ImageDecoder, ImageReader, RgbImage};
use moxcms::{ColorProfile, DataColorSpace, Layout, TransformOptions};
use rayon::prelude::*;

use crate::{
  details,
  develop::{develop, Details, Developed, Size, PREVIEW_EDGE},
  resize::fit_within,
};

const RAW: &[&str] = &["cr1", "cr2", "cr3", "crw", "nef", "nrw", "arw", "srf", "sr2", "dng"];
const PICTURES: &[(&str, &str)] =
  &[("jpg", "JPG"), ("jpeg", "JPG"), ("png", "PNG"), ("tif", "TIFF"), ("tiff", "TIFF"), ("webp", "WEBP"), ("bmp", "BMP"), ("gif", "GIF")];

/// What kind of photo a file is by its name, or nothing if it isn't one.
pub fn kind_of(path: &Path) -> Option<&'static str> {
  let extension = path.extension()?.to_str()?.to_ascii_lowercase();
  if RAW.contains(&extension.as_str()) {
    return Some("RAW");
  }
  PICTURES.iter().find(|(other, _)| *other == extension).map(|(_, kind)| *kind)
}

/// For the file window. Its filters tell capitals apart, and cameras use them.
pub fn extensions() -> Vec<String> {
  RAW.iter().copied().chain(PICTURES.iter().map(|(extension, _)| *extension)).flat_map(|extension| [extension.to_string(), extension.to_ascii_uppercase()]).collect()
}

/// These the window can show without any help. The others need developing first.
pub fn is_shown_as_it_is(kind: &str) -> bool {
  !matches!(kind, "RAW" | "TIFF")
}

pub fn read(file: Vec<u8>, kind: &str, profile: &str, size: Size) -> Result<Developed, String> {
  // A damaged file can trip up the code that reads it. That has to end up as a
  // message, not as an import that never finishes.
  catch_unwind(AssertUnwindSafe(|| if kind == "RAW" { develop(file, Some(profile), size) } else { read_picture(&file, size) }))
    .unwrap_or_else(|_| Err("The file is damaged".to_string()))
}

fn read_picture(file: &[u8], size: Size) -> Result<Developed, String> {
  let explain = |error: image::ImageError| format!("The file can't be opened: {error}");
  let mut decoder = ImageReader::new(Cursor::new(file)).with_guessed_format().map_err(|error| error.to_string())?.into_decoder().map_err(explain)?;
  let profile = decoder.icc_profile().ok().flatten();
  let recorded = decoder.exif_metadata().ok().flatten().and_then(|exif| details::read(&exif)).unwrap_or_default();
  let orientation = decoder.orientation().map_err(explain)?;
  let mut picture = DynamicImage::from_decoder(decoder).map_err(explain)?;
  picture.apply_orientation(orientation);

  let mut image = on_black(picture);
  let full = image.dimensions();
  if size == Size::Preview {
    image = fit_within(image, PREVIEW_EDGE as u32)?;
  }
  if let Some(profile) = profile {
    to_srgb(&mut image, &profile);
  }
  let details = Details { camera_make: recorded.make, camera_model: recorded.model, profile: String::new(), turn: 0, full };
  Ok(Developed { image, details, exif: recorded.exif })
}

// What's behind the see-through parts of a picture.
fn on_black(picture: DynamicImage) -> RgbImage {
  if !picture.color().has_alpha() {
    return picture.into_rgb8();
  }
  let picture = picture.into_rgba8();
  let mut image = RgbImage::new(picture.width(), picture.height());
  for (to, from) in image.pixels_mut().zip(picture.pixels()) {
    let [red, green, blue, alpha] = from.0.map(u32::from);
    to.0 = [red, green, blue].map(|value| ((value * alpha + 127) / 255) as u8);
  }
  image
}

// Without this, a photo saved in a wide colour space looks dull.
fn to_srgb(image: &mut RgbImage, profile: &[u8]) {
  let Ok(from) = ColorProfile::new_from_slice(profile) else { return };
  if from.color_space != DataColorSpace::Rgb {
    return;
  }
  let Ok(transform) = from.create_transform_8bit(Layout::Rgb, &ColorProfile::new_srgb(), Layout::Rgb, TransformOptions::default()) else { return };

  // Most photos are in sRGB already, under one name or another.
  let samples: Vec<u8> = (0..125).flat_map(|index| [index / 25, index / 5 % 5, index % 5]).map(|level: u8| level.saturating_mul(64)).collect();
  let mut converted = vec![0; samples.len()];
  if transform.transform(&samples, &mut converted).is_err() || samples.iter().zip(&converted).all(|(a, b)| a.abs_diff(*b) <= 1) {
    return;
  }

  let row = image.width() as usize * 3;
  image.par_chunks_mut(row * 16).for_each(|rows| {
    let from = rows.to_vec();
    let _ = transform.transform(&from, rows);
  });
}

#[cfg(test)]
mod tests {
  use super::{kind_of, read, Size};
  use image::{codecs::png::PngEncoder, DynamicImage, ImageEncoder, ImageFormat, Rgb, RgbImage, Rgba, RgbaImage};
  use moxcms::ColorProfile;
  use std::{io::Cursor, path::Path};

  fn saved(picture: &DynamicImage, format: ImageFormat) -> Vec<u8> {
    let mut file = Cursor::new(Vec::new());
    picture.write_to(&mut file, format).unwrap();
    file.into_inner()
  }

  #[test]
  fn photos_are_known_by_their_names() {
    let kind = |name| kind_of(Path::new(name));
    assert_eq!(kind("/card/IMG_1.CR3"), Some("RAW"));
    assert_eq!(kind("été.jpeg"), Some("JPG"));
    assert_eq!(kind("scan.TIF"), Some("TIFF"));
    assert_eq!(kind("IMG_1.CR3.xmp"), None);
    assert_eq!(kind("jpg"), None);
  }

  #[test]
  fn every_kind_of_picture_opens() {
    let photo = DynamicImage::from(RgbImage::from_fn(60, 40, |x, _| if x < 30 { Rgb([200, 40, 10]) } else { Rgb([10, 90, 250]) }));
    for (format, kind) in [(ImageFormat::Jpeg, "JPG"), (ImageFormat::Png, "PNG"), (ImageFormat::Tiff, "TIFF"), (ImageFormat::WebP, "WEBP"), (ImageFormat::Bmp, "BMP"), (ImageFormat::Gif, "GIF")] {
      let opened = read(saved(&photo, format), kind, "auto", Size::Full).unwrap_or_else(|error| panic!("{kind}: {error}"));
      assert_eq!((opened.image.dimensions(), opened.details.full), ((60, 40), (60, 40)));
      for (x, colour) in [(10, [200_u8, 40, 10]), (50, [10, 90, 250])] {
        let pixel = opened.image.get_pixel(x, 20).0;
        assert!(pixel.iter().zip(colour).all(|(a, b)| a.abs_diff(b) <= 4), "{kind}: {pixel:?} should be {colour:?}");
      }
    }
  }

  #[test]
  fn a_damaged_file_is_explained() {
    let mut file = saved(&DynamicImage::from(RgbImage::new(60, 40)), ImageFormat::Png);
    file.truncate(40);
    assert!(read(file, "PNG", "auto", Size::Full).is_err());
    for file in [&b""[..], b"not a photo", include_bytes!("../../RAW IMAGES/canon/1.CR3").split_at(300_000).0] {
      assert!(read(file.to_vec(), "RAW", "auto", Size::Preview).is_err());
      assert!(read(file.to_vec(), "JPG", "auto", Size::Preview).is_err());
    }
  }

  #[test]
  fn see_through_parts_are_black() {
    let logo = DynamicImage::from(RgbaImage::from_pixel(4, 4, Rgba([200, 100, 50, 128])));
    let opened = read(saved(&logo, ImageFormat::Png), "PNG", "auto", Size::Full).unwrap();
    assert_eq!(opened.image.get_pixel(0, 0), &Rgb([100, 50, 25]));
  }

  #[test]
  fn colours_from_a_wide_space_are_converted() {
    let with_profile = |profile: ColorProfile| {
      let mut file = Vec::new();
      let mut encoder = PngEncoder::new(&mut file);
      encoder.set_icc_profile(profile.encode().unwrap()).unwrap();
      encoder.write_image(&[180, 60, 60], 1, 1, image::ExtendedColorType::Rgb8).unwrap();
      read(file, "PNG", "auto", Size::Full).unwrap().image.get_pixel(0, 0).0
    };
    assert_eq!(with_profile(ColorProfile::new_srgb()), [180, 60, 60]);
    // The same numbers mean a stronger red in Display P3.
    let [red, green, blue] = with_profile(ColorProfile::new_display_p3());
    assert!(red > 190 && green < 60 && blue < 60, "{red} {green} {blue}");
  }
}
