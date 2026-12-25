//! Exports photos. The user picks the folder in the system's own window, and the
//! page only ever sends names for files: it can't read or write anywhere else.

use std::{
  fs::{self, OpenOptions},
  io::{ErrorKind, Write},
  path::{Path, PathBuf},
  sync::{Arc, Mutex, OnceLock},
};

use image::{ImageFormat, RgbImage, RgbaImage};
use moxcms::ColorProfile;
use rayon::prelude::*;
use serde::{Deserialize, Serialize};
use tauri::{ipc::{InvokeBody, Request, Response}, AppHandle, Manager, State, WebviewWindow};
use tauri_plugin_dialog::DialogExt;

use crate::{
  details::{self, Recorded, Wanted},
  develop::Size,
  jpeg,
  library::{aside, Library},
  photo,
  render::{render, Look},
  resize::{fit_within, resize_transparent},
};

// Large enough to stay sharp on any photo.
const LOGO_EDGE: u32 = 2000;

/// What goes on top of exported photos: the user's text or logo, as a picture.
#[derive(Default)]
pub struct Watermark(Mutex<Option<Arc<RgbaImage>>>);

/// Where the watermark goes, as fractions of the finished picture.
#[derive(Clone, Copy, Debug, Deserialize)]
pub struct Place {
  x: f64,
  y: f64,
  width: f64,
  height: f64,
  opacity: f64,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Order {
  key: String,
  profile: String,
  /// The name for the file.
  name: String,
  look: Look,
  /// The most pixels along the longer side, if not all of them.
  edge: Option<u32>,
  quality: u8,
  watermark: Option<Place>,
  details: Wanted,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Folder {
  name: String,
  path: String,
  /// A drive may have been taken out.
  is_there: bool,
}

impl From<PathBuf> for Folder {
  fn from(path: PathBuf) -> Self {
    Self {
      name: path.file_name().unwrap_or(path.as_os_str()).to_string_lossy().into_owned(),
      is_there: path.is_dir(),
      path: path.to_string_lossy().into_owned(),
    }
  }
}

// The one that was chosen last, even if it is on a drive that isn't connected:
// saving explains that. The first time, it's the one for downloads.
fn folder_of(app: &AppHandle, library: &Library) -> Option<PathBuf> {
  library.export_folder().or_else(|| app.path().download_dir().ok().filter(|folder| folder.is_dir())).or_else(|| app.path().home_dir().ok())
}

#[tauri::command]
pub fn export_folder(app: AppHandle, library: State<'_, Library>) -> Option<Folder> {
  folder_of(&app, &library).map(Folder::from)
}

/// Asks for a folder. There's none if the user changed their mind.
#[tauri::command]
pub async fn choose_export_folder(app: AppHandle, window: WebviewWindow, library: State<'_, Library>) -> Result<Option<Folder>, String> {
  let library = library.inner().clone();
  aside(move || {
    let mut dialog = app.dialog().file().set_parent(&window).set_title("Export photos to");
    if let Some(start) = folder_of(&app, &library).filter(|folder| folder.is_dir()) {
      dialog = dialog.set_directory(start);
    }
    let Some(chosen) = dialog.blocking_pick_folder() else { return Ok(None) };
    let chosen = chosen.into_path().map_err(|error| error.to_string())?;
    library.set_export_folder(&chosen);
    Ok(Some(chosen.into()))
  })
  .await
}

#[tauri::command]
pub fn show_export_folder(app: AppHandle, library: State<'_, Library>) -> Result<(), String> {
  folder_of(&app, &library).map_or(Ok(()), |path| open::that_detached(path).map_err(|error| error.to_string()))
}

/// Exports one photo to the chosen folder and returns the name it got.
#[tauri::command]
pub async fn export_photo(app: AppHandle, library: State<'_, Library>, watermark: State<'_, Watermark>, order: Order) -> Result<String, String> {
  let library = library.inner().clone();
  let watermark = watermark.0.lock().unwrap().clone();
  aside(move || {
    let folder = folder_of(&app, &library);
    // Found out before the work, not after it.
    usable(folder.as_deref())?;
    let photo = library.photo(&order.key)?;
    let file = export(library.read(&photo)?, &photo.kind, &order, watermark.as_deref())?;
    save(folder.as_deref(), &order.name, &file)
  })
  .await
}

fn export(file: Vec<u8>, kind: &str, order: &Order, watermark: Option<&RgbaImage>) -> Result<Vec<u8>, String> {
  let developed = photo::read(file, kind, &order.profile, Size::Full)?;
  let recorded = Recorded { make: developed.details.camera_make, model: developed.details.camera_model, exif: developed.exif };
  let mut picture = render(developed.image, &order.look);
  if let Some(edge) = order.edge {
    picture = fit_within(picture, edge.max(1))?;
  }
  if let (Some(watermark), Some(place)) = (watermark, order.watermark) {
    stamp(&mut picture, watermark, place)?;
  }
  // Programs that manage colour can only guess without one.
  static SRGB: OnceLock<Option<Vec<u8>>> = OnceLock::new();
  let srgb = SRGB.get_or_init(|| ColorProfile::new_srgb().encode().ok());
  jpeg::encode(&picture, order.quality.clamp(1, 100), details::write(&recorded, &order.details)?.as_deref(), srgb.as_deref())
}

fn stamp(picture: &mut RgbImage, watermark: &RgbaImage, place: Place) -> Result<(), String> {
  let (width, height) = (f64::from(picture.width()), f64::from(picture.height()));
  let pixels = |fraction: f64, side: f64| (fraction * side).round().clamp(1.0, side) as u32;
  let mut watermark = resize_transparent(watermark, pixels(place.width, width), pixels(place.height, height))?;
  let opacity = place.opacity.clamp(0.0, 1.0);
  for pixel in watermark.pixels_mut() {
    pixel[3] = (f64::from(pixel[3]) * opacity).round() as u8;
  }

  let (left, top) = ((place.x * width).round() as i64, (place.y * height).round() as i64);
  let row_bytes = picture.width() as usize * 3;
  let first = top.clamp(0, i64::from(picture.height())) as usize;
  let last = (top + i64::from(watermark.height())).clamp(0, i64::from(picture.height())) as usize;
  let pixels: &mut [u8] = picture;
  pixels[first * row_bytes..last * row_bytes].par_chunks_mut(row_bytes).enumerate().for_each(|(index, row)| {
    let y = (first as i64 + index as i64 - top) as u32;
    for (x, mark) in watermark.rows().nth(y as usize).into_iter().flatten().enumerate() {
      let at = left + x as i64;
      if at < 0 || at as usize * 3 >= row.len() {
        continue;
      }
      let alpha = u32::from(mark[3]);
      for (value, colour) in row[at as usize * 3..].iter_mut().zip(&mark.0[..3]) {
        *value = ((u32::from(*value) * (255 - alpha) + u32::from(*colour) * alpha + 127) / 255) as u8;
      }
    }
  });
  Ok(())
}

/// Takes the watermark for the photos that are exported next, as a PNG.
#[tauri::command]
pub fn set_watermark(request: Request<'_>, watermark: State<'_, Watermark>) -> Result<(), String> {
  let picture = match request.body() {
    InvokeBody::Raw(bytes) => image::load_from_memory(bytes),
    // Tauri falls back to JSON where the page can't send bytes.
    InvokeBody::Json(value) => image::load_from_memory(&Vec::<u8>::deserialize(value).map_err(|error| error.to_string())?),
  };
  *watermark.0.lock().unwrap() = Some(Arc::new(picture.map_err(|error| format!("The watermark could not be used: {error}"))?.into_rgba8()));
  Ok(())
}

fn logo_file(library: &Library) -> PathBuf {
  library.data().join("logo.png")
}

/// Asks for a logo and keeps a copy, so that it still works when the file is
/// gone. The answer is whether one was chosen.
#[tauri::command]
pub async fn choose_logo(app: AppHandle, window: WebviewWindow, library: State<'_, Library>) -> Result<bool, String> {
  let library = library.inner().clone();
  aside(move || {
    let extensions = ["png", "PNG", "jpg", "JPG", "jpeg", "JPEG", "webp", "WEBP", "tif", "TIF", "tiff", "TIFF"];
    let Some(chosen) = app.dialog().file().set_parent(&window).set_title("Choose a logo").add_filter("Pictures", &extensions).blocking_pick_file() else { return Ok(false) };
    keep_logo(&chosen.into_path().map_err(|error| error.to_string())?, &logo_file(&library))?;
    Ok(true)
  })
  .await
}

fn keep_logo(chosen: &Path, kept: &Path) -> Result<(), String> {
  let contents = fs::read(chosen).map_err(|error| format!("The logo can't be read: {error}"))?;
  let logo = image::load_from_memory(&contents).map_err(|error| format!("The logo can't be opened: {error}"))?.into_rgba8();
  let (width, height) = logo.dimensions();
  let scale = (f64::from(LOGO_EDGE) / f64::from(width.max(height))).min(1.0);
  let fit = |side: u32| ((f64::from(side) * scale).round() as u32).max(1);
  let logo = if scale < 1.0 { resize_transparent(&logo, fit(width), fit(height))? } else { logo };
  let mut file = std::io::Cursor::new(Vec::new());
  logo.write_to(&mut file, ImageFormat::Png).map_err(|error| error.to_string())?;
  crate::library::write_whole(kept, file.get_ref()).map_err(|error| format!("The logo could not be kept: {error}"))
}

/// The logo as a PNG, or nothing at all if there is none.
#[tauri::command]
pub fn logo(library: State<'_, Library>) -> Response {
  Response::new(fs::read(logo_file(&library)).unwrap_or_default())
}

fn usable(folder: Option<&Path>) -> Result<&Path, String> {
  let folder = folder.ok_or("Choose a folder to export to")?;
  if folder.is_dir() { Ok(folder) } else { Err(format!("The folder {} can't be found any more", folder.display())) }
}

fn save(folder: Option<&Path>, name: &str, file: &[u8]) -> Result<String, String> {
  let folder = usable(folder)?;
  // Without any folders that the name might lead through.
  let name = Path::new(name).file_name().and_then(|name| name.to_str()).ok_or("The photo has no name to save it under")?;
  let (stem, extension) = name.rsplit_once('.').map_or((name, String::new()), |(stem, extension)| (stem, format!(".{extension}")));

  for copy in 1.. {
    let name = if copy == 1 { name.to_string() } else { format!("{stem} ({copy}){extension}") };
    let path = folder.join(&name);
    // `create_new` fails if the file exists, even if it appeared a moment ago.
    match OpenOptions::new().write(true).create_new(true).open(&path) {
      Ok(mut created) => {
        return created.write_all(file).map(|()| name).map_err(|error| {
          // Half a photo is worse than none.
          let _ = fs::remove_file(&path);
          error.to_string()
        });
      }
      Err(error) if error.kind() == ErrorKind::AlreadyExists => {}
      Err(error) => return Err(error.to_string()),
    }
  }
  unreachable!()
}

#[cfg(test)]
mod tests {
  use super::{export, keep_logo, save, stamp, Order, Place};
  use image::{ImageFormat, Rgb, RgbImage, Rgba, RgbaImage};
  use rawler::formats::tiff::Rational;
  use std::{fs, io::Cursor};

  #[test]
  fn a_file_that_exists_is_never_replaced() {
    let folder = tempfile::tempdir().unwrap();
    let save = |file: &[u8]| save(Some(folder.path()), "DSC_1-sharply.jpg", file).unwrap();
    assert_eq!(save(b"first"), "DSC_1-sharply.jpg");
    assert_eq!(save(b"second"), "DSC_1-sharply (2).jpg");
    assert_eq!(save(b"third"), "DSC_1-sharply (3).jpg");
    let read = |name: &str| fs::read(folder.path().join(name)).unwrap();
    assert_eq!(read("DSC_1-sharply.jpg"), b"first");
    assert_eq!(read("DSC_1-sharply (2).jpg"), b"second");
    assert_eq!(read("DSC_1-sharply (3).jpg"), b"third");
  }

  #[test]
  fn nothing_is_saved_outside_the_folder() {
    let parent = tempfile::tempdir().unwrap();
    let folder = parent.path().join("exports");
    fs::create_dir(&folder).unwrap();
    assert_eq!(save(Some(&folder), "../photo.jpg", b"photo").unwrap(), "photo.jpg");
    assert!(folder.join("photo.jpg").exists());
    assert_eq!(fs::read_dir(parent.path()).unwrap().count(), 1);
    for name in ["", "..", "/"] {
      assert!(save(Some(&folder), name, b"photo").is_err(), "{name:?} should be refused");
    }
  }

  #[test]
  fn a_missing_folder_is_explained() {
    let folder = tempfile::tempdir().unwrap();
    let gone = folder.path().join("card");
    assert!(save(Some(&gone), "photo.jpg", b"photo").unwrap_err().contains("folder"));
    assert!(save(None, "photo.jpg", b"photo").unwrap_err().contains("folder"));
  }
  fn order(change: serde_json::Value) -> Order {
    let mut order = serde_json::json!({
      "key": "", "profile": "auto", "name": "photo.jpg", "edge": null, "quality": 92, "watermark": null,
      "look": { "adjustments": {}, "frame": { "width": 6000, "height": 4000, "corner": [0, 0], "across": [1, 0], "down": [0, 1] }, "editedWidth": 2400 },
      "details": { "camera": true, "location": true, "copyright": "" }
    });
    for (name, value) in change.as_object().unwrap() {
      order[name] = value.clone();
    }
    serde_json::from_value(order).unwrap()
  }

  const CANON: &[u8] = include_bytes!("../../RAW IMAGES/canon/1.CR3");

  #[test]
  fn an_exported_raw_photo_keeps_its_details_and_size() {
    let file = export(CANON.to_vec(), "RAW", &order(serde_json::json!({})), None).unwrap();
    let opened = crate::photo::read(file, "JPG", "auto", crate::develop::Size::Full).unwrap();
    assert_eq!(opened.image.dimensions(), (6000, 4000));
    assert_eq!((opened.details.camera_make.as_str(), opened.details.camera_model.as_str()), ("Canon", "EOS R50"));
    let recorded = crate::develop::develop(CANON.to_vec(), None, crate::develop::Size::Preview).unwrap().exif;
    assert!(recorded.exposure_time.is_some() && recorded.date_time_original.is_some());
    assert_eq!((opened.exif.exposure_time, &opened.exif.date_time_original, &opened.exif.lens_model), (recorded.exposure_time, &recorded.date_time_original, &recorded.lens_model));
    assert_eq!((opened.exif.orientation, opened.exif.serial_number), (None, None));
  }

  #[test]
  fn an_export_follows_the_chosen_size_and_crop() {
    let frame = serde_json::json!({ "width": 4000, "height": 4000, "corner": [1.0 / 6.0, 0], "across": [4.0 / 6.0, 0], "down": [0, 1] });
    let look = serde_json::json!({ "adjustments": { "exposure": 20 }, "frame": frame, "editedWidth": 2400 });
    let size = |edge| image::load_from_memory(&export(CANON.to_vec(), "RAW", &order(serde_json::json!({ "look": look, "edge": edge })), None).unwrap()).unwrap().into_rgb8().dimensions();
    assert_eq!(size(Some(1080)), (1080, 1080));
    assert_eq!(size(Some(9000)), (4000, 4000));
  }

  fn jpeg_with(location: bool) -> Vec<u8> {
    let mut recorded = crate::details::Recorded { make: "Sony".into(), model: "A7".into(), ..Default::default() };
    recorded.exif.iso_speed_ratings = Some(400);
    recorded.exif.owner_name = Some("Someone".into());
    recorded.exif.artist = Some("Zoë".into());
    if location {
      recorded.exif.gps = Some(rawler::exif::ExifGPS { gps_latitude_ref: Some("N".into()), gps_latitude: Some([Rational::new(51, 1), Rational::new(30, 1), Rational::new(0, 1)]), ..Default::default() });
    }
    let wanted = crate::details::Wanted { camera: true, location: true, copyright: String::new() };
    let block = crate::details::write(&recorded, &wanted).unwrap();
    crate::jpeg::encode(&RgbImage::new(60, 40), 90, block.as_deref(), None).unwrap()
  }

  #[test]
  fn only_the_details_that_are_wanted_are_in_the_file() {
    let details = |camera: bool, location: bool, copyright: &str| {
      let details = serde_json::json!({ "camera": camera, "location": location, "copyright": copyright });
      let file = export(jpeg_with(true), "JPG", &order(serde_json::json!({ "details": details })), None).unwrap();
      crate::photo::read(file, "JPG", "auto", crate::develop::Size::Full).unwrap()
    };
    let all = details(true, true, "");
    assert_eq!((all.exif.iso_speed_ratings, all.exif.artist.as_deref(), all.details.camera_model.as_str()), (Some(400), Some("Zoë"), "A7"));
    assert_eq!(all.exif.gps.unwrap().gps_latitude.unwrap()[0], Rational::new(51, 1));
    assert_eq!(all.exif.owner_name, None);

    let private = details(true, false, "© Zoë Lee");
    assert!(private.exif.gps.is_none());
    assert_eq!(private.exif.copyright.as_deref(), Some("© Zoë Lee"));

    let bare = details(false, false, "Zoë Lee");
    assert_eq!((bare.exif.iso_speed_ratings, bare.details.camera_model.as_str(), bare.exif.copyright.as_deref()), (None, "", Some("Zoë Lee")));
  }

  #[test]
  fn a_photo_without_details_exports_too() {
    let mut file = Cursor::new(Vec::new());
    RgbImage::from_pixel(60, 40, Rgb([10, 200, 90])).write_to(&mut file, ImageFormat::Png).unwrap();
    for camera in [true, false] {
      let details = serde_json::json!({ "camera": camera, "location": camera, "copyright": "" });
      let exported = export(file.get_ref().clone(), "PNG", &order(serde_json::json!({ "details": details, "quality": 80 })), None).unwrap();
      assert!(image::load_from_memory(&exported).is_ok());
    }
  }

  #[test]
  fn a_watermark_goes_where_it_is_put() {
    let mark = RgbaImage::from_fn(200, 100, |x, _| if x < 100 { Rgba([255, 255, 255, 255]) } else { Rgba([0, 0, 0, 0]) });
    let mut picture = RgbImage::from_pixel(1000, 500, Rgb([100, 100, 100]));
    stamp(&mut picture, &mark, Place { x: 0.5, y: 0.6, width: 0.2, height: 0.2, opacity: 0.5 }).unwrap();
    let at = |x, y| picture.get_pixel(x, y)[0];
    assert!(at(540, 350).abs_diff(178) <= 1, "half see-through: {}", at(540, 350));
    // The clear half of the mark, and all around it.
    assert_eq!([at(680, 350), at(490, 350), at(540, 290), at(540, 410)], [100; 4]);

    // It may stick out without harm.
    for (x, y) in [(0.95, 0.95), (-0.1, -0.1), (2.0, 2.0)] {
      stamp(&mut picture, &mark, Place { x, y, width: 0.2, height: 0.2, opacity: 1.0 }).unwrap();
    }
    assert_eq!(picture.get_pixel(999, 499)[0], 255);
  }

  #[test]
  fn a_logo_is_kept_with_its_see_through_parts() {
    let folder = tempfile::tempdir().unwrap();
    let (chosen, kept) = (folder.path().join("mine.png"), folder.path().join("data/logo.png"));
    let logo = RgbaImage::from_fn(3000, 1500, |x, _| if x < 1500 { Rgba([200, 30, 30, 255]) } else { Rgba([0, 0, 0, 0]) });
    logo.save(&chosen).unwrap();
    keep_logo(&chosen, &kept).unwrap();
    let kept = image::open(&kept).unwrap().into_rgba8();
    assert_eq!(kept.dimensions(), (2000, 1000));
    assert_eq!((kept.get_pixel(200, 500), kept.get_pixel(1800, 500)[3]), (&Rgba([200, 30, 30, 255]), 0));
    fs::write(&chosen, "not a picture").unwrap();
    assert!(keep_logo(&chosen, &folder.path().join("other.png")).is_err());
  }
}
