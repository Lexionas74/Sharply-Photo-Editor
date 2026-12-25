use image::RgbImage;
use jpeg_encoder::{ColorType, Encoder, SamplingFactor};

/// `details` is the block that details.rs makes. A photo with one also says
/// that its colours are sRGB, for programs that don't take that for granted.
pub fn encode(photo: &RgbImage, quality: u8, details: Option<&[u8]>, colour_profile: Option<&[u8]>) -> Result<Vec<u8>, String> {
  let (Ok(width), Ok(height)) = (photo.width().try_into(), photo.height().try_into()) else {
    return Err("A JPG can't be more than 65,535 pixels wide or high. Choose a smaller size.".to_string());
  };
  let explain = |error: jpeg_encoder::EncodingError| format!("The photo could not be saved as a JPG: {error}");
  let mut file = Vec::new();
  let mut encoder = Encoder::new(&mut file, quality);
  // Below this, files are small because colour is stored at half the size.
  encoder.set_sampling_factor(if quality >= 90 { SamplingFactor::F_1_1 } else { SamplingFactor::F_2_2 });
  if let Some(details) = details {
    encoder.add_exif_metadata(details).map_err(explain)?;
  }
  if let Some(profile) = colour_profile {
    encoder.add_icc_profile(profile).map_err(explain)?;
  }
  encoder.encode(photo.as_raw(), width, height, ColorType::Rgb).map_err(explain)?;
  Ok(file)
}
