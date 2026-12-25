//! What the camera noted about a photo, for putting it into exported files.

use std::io::Cursor;

use rawler::{
  decoders::RawMetadata,
  exif::Exif,
  formats::tiff::{
    reader::TiffReader,
    writer::{DirectoryWriter, TiffWriter},
    GenericTiffReader, Value,
  },
  tags::ExifTag,
};
use serde::Deserialize;

#[derive(Default)]
pub struct Recorded {
  pub make: String,
  pub model: String,
  pub exif: Exif,
}

/// Which details an exported file gets.
#[derive(Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Wanted {
  pub camera: bool,
  pub location: bool,
  pub copyright: String,
}

/// Reads the block of details in a JPEG, PNG, TIFF or WebP file.
pub fn read(block: &[u8]) -> Option<Recorded> {
  let tiff = GenericTiffReader::new_with_buffer(block, 0, 0, None).ok()?;
  let root = tiff.root_ifd();
  let text = |tag: ExifTag| match &root.get_entry(tag)?.value {
    Value::Ascii(text) => text.strings().first().map(|text| text.trim().to_string()),
    _ => None,
  };
  Some(Recorded { make: text(ExifTag::Make).unwrap_or_default(), model: text(ExifTag::Model).unwrap_or_default(), exif: Exif::new(root).ok()? })
}

/// Writes the block of details for an exported file, or nothing if that would
/// be empty. The photo is upright by then, whatever the camera noted.
pub fn write(recorded: &Recorded, wanted: &Wanted) -> Result<Option<Vec<u8>>, String> {
  let mut exif = if wanted.camera { recorded.exif.clone() } else { Exif::default() };
  exif.orientation = None;
  // Who owns the camera, and its numbers, are nobody else's business.
  exif.owner_name = None;
  exif.serial_number = None;
  exif.lens_serial_number = None;
  exif.user_comment = None;
  exif.color_space = Some(1);
  exif.gps = if wanted.location { recorded.exif.gps.clone() } else { None };
  let copyright = wanted.copyright.trim();
  if !copyright.is_empty() {
    exif.copyright = Some(copyright.to_string());
  } else {
    exif.copyright = recorded.exif.copyright.clone();
    exif.artist = recorded.exif.artist.clone();
  }
  // An empty text or list would be written as a value without a size.
  for text in [&mut exif.copyright, &mut exif.artist, &mut exif.lens_make, &mut exif.lens_model, &mut exif.modify_date] {
    if text.as_ref().is_some_and(|text| text.is_empty()) {
      *text = None;
    }
  }
  if exif.timezone_offset.as_ref().is_some_and(|offsets| offsets.is_empty()) {
    exif.timezone_offset = None;
  }
  if !wanted.camera && exif.gps.is_none() && exif.copyright.is_none() && exif.artist.is_none() {
    return Ok(None);
  }

  let mut block = Cursor::new(Vec::new());
  let write = || -> rawler::formats::tiff::Result<()> {
    let mut tiff = TiffWriter::new(&mut block)?;
    let mut root = DirectoryWriter::new();
    let mut directory = DirectoryWriter::new();
    let metadata = RawMetadata { exif, ..Default::default() };
    metadata.write_exif_tags(&mut tiff, &mut root, &mut directory)?;
    if wanted.camera {
      for (tag, text) in [(ExifTag::Make, &recorded.make), (ExifTag::Model, &recorded.model)] {
        if !text.is_empty() {
          root.add_tag(tag, text.as_str());
        }
      }
    }
    root.add_tag(ExifTag::Software, "Sharply");
    let offset = directory.build(&mut tiff)?;
    root.add_tag(ExifTag::ExifOffset, offset);
    tiff.build(root)
  };
  write().map_err(|error| format!("The camera details could not be saved: {error}"))?;
  Ok(Some(block.into_inner()))
}
