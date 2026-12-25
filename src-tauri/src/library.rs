//! The photos in the library: where they are, and small copies of them. The
//! photos themselves stay where they are and are never changed.
//!
//! The page only names photos by their keys. It can't ask for any file that the
//! user didn't choose in the system's own window or drop on Sharply.

use std::{
  collections::{HashMap, HashSet},
  fs::{self, File, TryLockError}, io,
  path::{Path, PathBuf},
  sync::{Arc, Condvar, Mutex},
  thread,
  time::{Duration, SystemTime, UNIX_EPOCH},
};

use serde::{Deserialize, Serialize};
use tauri::{
  ipc::Response,
  plugin::{self, TauriPlugin},
  AppHandle, DragDropEvent, Emitter, Manager, State, WebviewWindow, Wry,
};
use tauri_plugin_dialog::DialogExt;

use crate::{
  develop::Size,
  jpeg,
  photo::{self, is_shown_as_it_is, kind_of},
  resize::fit_within,
};

const THUMBNAIL_EDGE: u32 = 640;
const MOST_PREVIEWS: u64 = 1 << 30;

#[derive(Clone, Debug, Deserialize, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Photo {
  pub key: String,
  pub path: String,
  /// Photos imported together have the same batch, and a place in it.
  batch: u32,
  place: u32,
  pub kind: String,
  /// The size of the picture that gets edited.
  width: u32,
  height: u32,
  /// The size of an exported file without a crop.
  full_width: u32,
  full_height: u32,
  camera_make: String,
  camera_model: String,
  /// The camera profile it was developed with: its name, and what was asked for.
  profile: String,
  developed_as: String,
  turn: u32,
  /// What the small copies are called.
  id: String,
}

#[derive(Clone, Default, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", default)]
struct Saved {
  photos: Vec<Photo>,
  import_folder: Option<String>,
  export_folder: Option<String>,
}

struct Shared {
  data: PathBuf,
  previews: PathBuf,
  saved: Mutex<Saved>,
  /// Photos the user chose that are not in the library yet, by key.
  found: Mutex<HashMap<String, PathBuf>>,
  /// Whether something has changed since the last save.
  changed: (Mutex<bool>, Condvar),
  writing: Mutex<()>,
  making_thumbnail: Mutex<()>,
  damaged: bool,
  /// Held for as long as Sharply runs. There's none if another one has it.
  only_one: Option<File>,
}

#[derive(Clone)]
pub struct Library(Arc<Shared>);

#[derive(Serialize)]
pub struct Opened {
  photos: Vec<Photo>,
  damaged: bool,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Found {
  photos: Vec<FoundPhoto>,
  /// How many are in the library already, and how many of those had moved.
  known: usize,
  moved: usize,
}

#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
struct FoundPhoto {
  key: String,
  file_name: String,
}

// A photo is known by its name, size and modified time, wherever it is. That
// brings its edits back when it has moved. The time is in thousandths, but only
// ever a whole second, which is all that the browser engine on Ubuntu gave when
// these keys were still made there.
fn key_of(path: &Path, details: &fs::Metadata) -> String {
  let modified = details.modified().unwrap_or(UNIX_EPOCH);
  let seconds = match modified.duration_since(UNIX_EPOCH) {
    Ok(after) => after.as_secs() as i64,
    Err(before) => -(before.duration().as_secs_f64().ceil() as i64),
  };
  format!("{}|{}|{}", path.file_name().unwrap_or_default().to_string_lossy(), details.len(), seconds * 1000)
}

// FNV-1a. The names of files have to stay the same in every version of Sharply,
// which the hashes that come with Rust don't promise.
fn id_of(key: &str) -> String {
  let hash = key.bytes().fold(0xcbf2_9ce4_8422_2325_u64, |hash, byte| (hash ^ u64::from(byte)).wrapping_mul(0x0100_0000_01b3));
  format!("{hash:016x}")
}

fn read_file(path: &str) -> Result<Vec<u8>, String> {
  fs::read(path).map_err(|error| match error.kind() {
    io::ErrorKind::NotFound => format!("It isn't at {path} any more. Connect the card or drive that it's on, or import the photo again from its new place."),
    _ => format!("{path} can't be read ({error}). Is the card or drive that it's on still connected?"),
  })
}

// Goes through folders, but not into hidden ones, and not in circles.
fn photos_in(path: PathBuf, photos: &mut Vec<PathBuf>) {
  if !path.is_dir() {
    if kind_of(&path).is_some() {
      photos.push(path);
    }
    return;
  }
  let Ok(entries) = fs::read_dir(&path) else { return };
  let mut inside: Vec<PathBuf> = entries
    .flatten()
    .filter(|entry| !entry.file_name().to_string_lossy().starts_with('.'))
    .filter(|entry| entry.file_type().is_ok_and(|kind| kind.is_dir() || kind_of(&entry.path()).is_some()))
    .map(|entry| entry.path())
    .collect();
  inside.sort();
  for path in inside {
    photos_in(path, photos);
  }
}

// Replaces the file in one go, so that there is always a whole one.
pub fn write_whole(path: &Path, contents: &[u8]) -> io::Result<()> {
  let folder = path.parent().ok_or(io::ErrorKind::NotFound)?;
  fs::create_dir_all(folder)?;
  let mut file = tempfile::NamedTempFile::new_in(folder)?;
  io::Write::write_all(&mut file, contents)?;
  file.as_file().sync_all()?;
  file.persist(path)?;
  Ok(())
}

// Two of them would each save the library as they know it, over the other's. One
// that has just been updated starts before the one it replaces is gone.
fn only_one(data: &Path) -> Option<File> {
  let file = fs::create_dir_all(data).and_then(|()| File::create(data.join("library.lock")));
  let file = file.inspect_err(|error| log::error!("the library can't be locked: {error}")).ok()?;
  for _ in 0..20 {
    match file.try_lock() {
      Err(TryLockError::WouldBlock) => thread::sleep(Duration::from_millis(100)),
      // Some drives can't lock files, which is no reason not to start.
      _ => return Some(file),
    }
  }
  None
}

impl Library {
  pub fn open(data: PathBuf, previews: PathBuf) -> Self {
    let only_one = only_one(&data);
    let file = data.join("library.json");
    let (saved, damaged) = match fs::read(&file).map(|contents| serde_json::from_slice::<Saved>(&contents)) {
      Ok(Ok(saved)) => (saved, false),
      Ok(Err(error)) => {
        log::error!("the library can't be read: {error}");
        // Kept, because the next save would replace it.
        let now = SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |time| time.as_secs());
        let _ = fs::rename(&file, data.join(format!("library-damaged-{now}.json")));
        (Saved::default(), true)
      }
      Err(_) => (Saved::default(), false),
    };
    Self(Arc::new(Shared {
      data,
      previews,
      saved: Mutex::new(saved),
      found: Mutex::default(),
      changed: Default::default(),
      writing: Mutex::default(),
      making_thumbnail: Mutex::default(),
      damaged,
      only_one,
    }))
  }

  /// Saves shortly after every change, for as long as Sharply runs.
  pub fn keep_saved(&self, on_problem: impl Fn(String) + Send + 'static) {
    let library = self.clone();
    thread::spawn(move || loop {
      let (changed, signal) = &library.0.changed;
      drop(signal.wait_while(changed.lock().unwrap(), |changed| !*changed).unwrap());
      // An import changes something several times a second.
      thread::sleep(Duration::from_secs(1));
      if let Err(error) = library.save() {
        on_problem(error);
        thread::sleep(Duration::from_secs(10));
      }
    });
  }

  /// Saves if anything has changed.
  pub fn save(&self) -> Result<(), String> {
    let _writing = self.0.writing.lock().unwrap();
    if !std::mem::take(&mut *self.0.changed.0.lock().unwrap()) {
      return Ok(());
    }
    let result = serde_json::to_vec(&*self.0.saved.lock().unwrap()).map_err(io::Error::from).and_then(|contents| write_whole(&self.0.data.join("library.json"), &contents));
    result.map_err(|error| {
      *self.0.changed.0.lock().unwrap() = true;
      error.to_string()
    })
  }

  fn change<Result>(&self, change: impl FnOnce(&mut Saved) -> Result) -> Result {
    let result = change(&mut self.0.saved.lock().unwrap());
    *self.0.changed.0.lock().unwrap() = true;
    self.0.changed.1.notify_all();
    result
  }

  pub fn photo(&self, key: &str) -> Result<Photo, String> {
    let saved = self.0.saved.lock().unwrap();
    saved.photos.iter().find(|photo| photo.key == key).cloned().ok_or_else(|| "The photo isn't in the library any more".to_string())
  }

  pub fn read(&self, photo: &Photo) -> Result<Vec<u8>, String> {
    read_file(&photo.path)
  }

  pub fn export_folder(&self) -> Option<PathBuf> {
    self.0.saved.lock().unwrap().export_folder.clone().map(PathBuf::from)
  }

  pub fn set_export_folder(&self, folder: &Path) {
    let folder = folder.to_str().map(str::to_string);
    self.change(|saved| saved.export_folder = folder);
  }

  pub fn data(&self) -> &Path {
    &self.0.data
  }

  // Sorts out what the user chose or dropped.
  fn find(&self, chosen: Vec<PathBuf>) -> Found {
    let mut paths = Vec::new();
    for path in chosen {
      photos_in(path, &mut paths);
    }
    let photos = paths.into_iter().filter_map(|path| Some((key_of(&path, &fs::metadata(&path).ok()?), path)));

    let known: HashMap<String, String> = self.0.saved.lock().unwrap().photos.iter().map(|photo| (photo.key.clone(), photo.path.clone())).collect();
    let mut found = Found::default();
    let mut moved = HashMap::new();
    let mut waiting = self.0.found.lock().unwrap();
    let mut seen = HashSet::new();
    for (key, path) in photos {
      if !seen.insert(key.clone()) {
        continue;
      }
      match known.get(&key) {
        None => {
          found.photos.push(FoundPhoto { key: key.clone(), file_name: path.file_name().unwrap_or_default().to_string_lossy().into_owned() });
          waiting.insert(key, path);
        }
        Some(known_path) => {
          found.known += 1;
          if let Some(path) = path.to_str().filter(|path| path != known_path && !Path::new(known_path).exists()) {
            moved.insert(key, path.to_string());
          }
        }
      }
    }
    drop(waiting);

    found.moved = moved.len();
    if !moved.is_empty() {
      self.change(|saved| {
        for photo in &mut saved.photos {
          if let Some(path) = moved.remove(&photo.key) {
            photo.path = path;
          }
        }
      });
    }
    found
  }

  fn thumbnail_file(&self, id: &str) -> PathBuf {
    self.0.data.join("thumbnails").join(format!("{id}.jpg"))
  }

  fn preview_file(&self, id: &str, profile: &str) -> PathBuf {
    self.0.previews.join(format!("{id}-{profile}.jpg"))
  }

  fn import(&self, key: &str, batch: u32, place: u32, profile: &str) -> Result<Photo, String> {
    let path = self.0.found.lock().unwrap().get(key).cloned().ok_or("The photo has to be chosen again")?;
    let path = path.to_str().ok_or("The name of the file or of a folder it's in has characters that Sharply can't read")?.to_string();
    let kind = kind_of(Path::new(&path)).unwrap_or("RAW").to_string();
    let empty = Photo {
      key: key.to_string(),
      path,
      batch,
      place,
      kind,
      width: 0,
      height: 0,
      full_width: 0,
      full_height: 0,
      camera_make: String::new(),
      camera_model: String::new(),
      profile: String::new(),
      developed_as: String::new(),
      turn: 0,
      id: id_of(key),
    };
    let photo = self.develop(empty, profile)?;
    self.change(|saved| {
      saved.photos.retain(|other| other.key != photo.key);
      let at = saved.photos.partition_point(|other| (other.batch, other.place) <= (batch, place));
      saved.photos.insert(at, photo.clone());
    });
    self.0.found.lock().unwrap().remove(key);
    Ok(photo)
  }

  // Makes the small copies, and notes what the photo turned out to be.
  fn develop(&self, photo: Photo, profile: &str) -> Result<Photo, String> {
    let profile = clean_profile(profile)?;
    let developed = photo::read(read_file(&photo.path)?, &photo.kind, profile, Size::Preview)?;
    let (width, height) = developed.image.dimensions();
    let (full_width, full_height) = developed.details.full;
    let is_as_it_is = is_shown_as_it_is(&photo.kind);
    if !is_as_it_is {
      self.keep_preview(&photo.id, profile, &jpeg::encode(&developed.image, 95, None, None)?);
    }
    // One that can't be stored now is made when it's needed.
    let thumbnail = jpeg::encode(&fit_within(developed.image, THUMBNAIL_EDGE)?, 85, None, None)?;
    if let Err(error) = write_whole(&self.thumbnail_file(&photo.id), &thumbnail) {
      log::error!("a thumbnail could not be saved: {error}");
    }
    Ok(Photo {
      width: if is_as_it_is { full_width } else { width },
      height: if is_as_it_is { full_height } else { height },
      full_width,
      full_height,
      camera_make: developed.details.camera_make,
      camera_model: developed.details.camera_model,
      profile: developed.details.profile,
      developed_as: profile.to_string(),
      turn: developed.details.turn,
      ..photo
    })
  }

  fn develop_again(&self, key: &str, profile: &str) -> Result<Photo, String> {
    let developed = self.develop(self.photo(key)?, profile)?;
    self.change(|saved| {
      let photo = saved.photos.iter_mut().find(|photo| photo.key == key)?;
      // It can have been found in another place in the meantime.
      *photo = Photo { path: photo.path.clone(), ..developed };
      Some(photo.clone())
    })
    .ok_or_else(|| "The photo isn't in the library any more".to_string())
  }

  // The picture to edit.
  fn picture(&self, key: &str, profile: &str) -> Result<Vec<u8>, String> {
    let photo = self.photo(key)?;
    if is_shown_as_it_is(&photo.kind) {
      return read_file(&photo.path);
    }
    let profile = clean_profile(profile)?;
    let file = self.preview_file(&photo.id, profile);
    if let Ok(preview) = fs::read(&file) {
      // The ones that go unused longest are the first to be let go.
      let _ = fs::File::options().append(true).open(&file).and_then(|file| file.set_modified(SystemTime::now()));
      return Ok(preview);
    }
    let developed = photo::read(read_file(&photo.path)?, &photo.kind, profile, Size::Preview)?;
    let preview = jpeg::encode(&developed.image, 95, None, None)?;
    self.keep_preview(&photo.id, profile, &preview);
    Ok(preview)
  }

  fn keep_preview(&self, id: &str, profile: &str, preview: &[u8]) {
    if let Err(error) = write_whole(&self.preview_file(id, profile), preview) {
      log::error!("a preview could not be saved: {error}");
    }
    trim(&self.0.previews, MOST_PREVIEWS);
  }

  fn thumbnail(&self, id: &str) -> Option<Vec<u8>> {
    // Only names that Sharply gives. Anything else could lead out of the folder.
    if id.len() != 16 || !id.bytes().all(|byte| byte.is_ascii_hexdigit()) {
      return None;
    }
    let file = self.thumbnail_file(id);
    if let Ok(thumbnail) = fs::read(&file) {
      return Some(thumbnail);
    }
    // It's gone, so another is made. One at a time: a whole screen may be missing.
    let _making = self.0.making_thumbnail.lock().unwrap();
    if !file.exists() {
      let photo = self.0.saved.lock().unwrap().photos.iter().find(|photo| photo.id == id).cloned()?;
      let profile = photo.developed_as.clone();
      self.develop(photo, &profile).ok()?;
    }
    fs::read(file).ok()
  }

  fn remove(&self, keys: &[String]) {
    let keys: HashSet<&String> = keys.iter().collect();
    let removed: HashSet<String> = self.change(|saved| {
      let (removed, left) = std::mem::take(&mut saved.photos).into_iter().partition(|photo| keys.contains(&photo.key));
      saved.photos = left;
      let removed: Vec<Photo> = removed;
      removed.into_iter().map(|photo| photo.id).collect()
    });
    for id in &removed {
      let _ = fs::remove_file(self.thumbnail_file(id));
    }
    for entry in fs::read_dir(&self.0.previews).into_iter().flatten().flatten() {
      if entry.file_name().to_string_lossy().split_once('-').is_some_and(|(id, _)| removed.contains(id)) {
        let _ = fs::remove_file(entry.path());
      }
    }
  }
}

// It ends up in the name of a file.
fn clean_profile(profile: &str) -> Result<&str, String> {
  if !profile.is_empty() && profile.bytes().all(|byte| byte.is_ascii_lowercase()) { Ok(profile) } else { Err("There is no such camera profile".to_string()) }
}

// Lets go of the oldest files until what is left fits.
fn trim(folder: &Path, most: u64) {
  let mut files: Vec<(SystemTime, u64, PathBuf)> = fs::read_dir(folder)
    .into_iter()
    .flatten()
    .flatten()
    .filter_map(|entry| {
      let details = entry.metadata().ok()?;
      Some((details.modified().ok()?, details.len(), entry.path()))
    })
    .collect();
  let mut total: u64 = files.iter().map(|(_, size, _)| size).sum();
  if total <= most {
    return;
  }
  files.sort();
  for (_, size, path) in files {
    if total <= most {
      break;
    }
    if fs::remove_file(path).is_ok() {
      total -= size;
    }
  }
}

/// Opens the library. As a plugin, because those start before the window does,
/// and the page asks for its photos right away.
pub fn init() -> TauriPlugin<Wry> {
  plugin::Builder::new("library")
    .setup(|app, _| {
      let library = Library::open(app.path().app_data_dir()?, app.path().app_cache_dir()?.join("previews"));
      let window = app.clone();
      library.keep_saved(move |problem| drop(window.emit("library-not-saved", problem)));
      app.manage(library);
      Ok(())
    })
    .build()
}

/// Runs slow work where it holds up nothing else.
pub async fn aside<Result: Send + 'static>(work: impl FnOnce() -> std::result::Result<Result, String> + Send + 'static) -> std::result::Result<Result, String> {
  tauri::async_runtime::spawn_blocking(work).await.unwrap_or_else(|_| Err("Something went wrong inside Sharply".to_string()))
}

/// There is nothing to open if another Sharply has the library open.
#[tauri::command]
pub fn open_library(library: State<'_, Library>) -> Option<Opened> {
  library.0.only_one.is_some().then(|| Opened { photos: library.0.saved.lock().unwrap().photos.clone(), damaged: library.0.damaged })
}

/// Asks for photos. Nothing is found if the user changed their mind.
#[tauri::command]
pub async fn choose_photos(app: AppHandle, window: WebviewWindow, library: State<'_, Library>) -> Result<Found, String> {
  let library = library.inner().clone();
  aside(move || {
    let extensions = photo::extensions();
    let extensions: Vec<&str> = extensions.iter().map(String::as_str).collect();
    let mut dialog = app.dialog().file().set_parent(&window).set_title("Import photos").add_filter("Photos", &extensions);
    let last = library.0.saved.lock().unwrap().import_folder.clone().map(PathBuf::from).filter(|folder| folder.is_dir());
    if let Some(folder) = last.or_else(|| app.path().picture_dir().ok()) {
      dialog = dialog.set_directory(folder);
    }
    let chosen: Vec<PathBuf> = dialog.blocking_pick_files().unwrap_or_default().into_iter().filter_map(|file| file.into_path().ok()).collect();
    if let Some(folder) = chosen.first().and_then(|path| path.parent()?.to_str()).map(str::to_string) {
      library.change(|saved| saved.import_folder = Some(folder));
    }
    Ok(library.find(chosen))
  })
  .await
}

/// Tells the page about photos and folders that are dragged over the window.
pub fn on_drag(window: &tauri::Window, event: &DragDropEvent) {
  match event {
    DragDropEvent::Enter { .. } => drop(window.emit("photos-over", true)),
    DragDropEvent::Leave => drop(window.emit("photos-over", false)),
    DragDropEvent::Drop { paths, .. } => {
      let _ = window.emit("photos-over", false);
      let (window, paths) = (window.clone(), paths.clone());
      // Going through folders can take a while.
      thread::spawn(move || {
        let found = window.state::<Library>().find(paths);
        let _ = window.emit("photos-dropped", found);
      });
    }
    _ => {}
  }
}

#[tauri::command]
pub async fn import_photo(library: State<'_, Library>, key: String, batch: u32, place: u32, profile: String) -> Result<Photo, String> {
  let library = library.inner().clone();
  aside(move || library.import(&key, batch, place, &profile)).await
}

#[tauri::command]
pub async fn develop_photo(library: State<'_, Library>, key: String, profile: String) -> Result<Photo, String> {
  let library = library.inner().clone();
  aside(move || library.develop_again(&key, &profile)).await
}

/// The picture to edit, as a file. Tauri hands bytes to the page as they are
/// only when they are the whole reply. Inside a larger value they would be
/// written out as text, which is far too slow for this much data.
#[tauri::command]
pub async fn open_photo(library: State<'_, Library>, key: String, profile: String) -> Result<Response, String> {
  let library = library.inner().clone();
  aside(move || library.picture(&key, &profile).map(Response::new)).await
}

#[tauri::command]
pub async fn open_thumbnail(library: State<'_, Library>, id: String) -> Result<Response, String> {
  let library = library.inner().clone();
  aside(move || library.thumbnail(&id).map(Response::new).ok_or_else(|| "There is no small copy of this photo".to_string())).await
}

#[tauri::command]
pub async fn remove_photos(library: State<'_, Library>, keys: Vec<String>) -> Result<(), String> {
  let library = library.inner().clone();
  aside(move || {
    library.remove(&keys);
    Ok(())
  })
  .await
}

/// Answers `thumbnail://localhost/<id>`, which is how lists show photos.
pub fn thumbnail_reply(library: &Library, request: &tauri::http::Request<Vec<u8>>) -> tauri::http::Response<Vec<u8>> {
  let reply = tauri::http::Response::builder();
  match library.thumbnail(request.uri().path().trim_start_matches('/')) {
    // The address changes whenever the picture does.
    Some(thumbnail) => reply.header("Content-Type", "image/jpeg").header("Cache-Control", "max-age=31536000, immutable").body(thumbnail),
    None => reply.status(404).body(Vec::new()),
  }
  .expect("the reply should be valid")
}

#[cfg(test)]
mod tests {
  use super::{id_of, key_of, trim, Found, Library};
  use image::{ImageFormat, Rgb, RgbImage};
  use std::{
    fs::{self, File},
    path::{Path, PathBuf},
    time::{Duration, UNIX_EPOCH},
  };
  use tempfile::TempDir;

  struct Home(TempDir);

  impl Home {
    fn new() -> Self {
      Self(tempfile::tempdir().unwrap())
    }
    fn library(&self) -> Library {
      Library::open(self.0.path().join("data"), self.0.path().join("previews"))
    }
    fn path(&self, name: &str) -> PathBuf {
      self.0.path().join(name)
    }
    // A picture taken a given number of seconds after 2020 began.
    fn photo(&self, name: &str, seconds: u64) -> PathBuf {
      let path = self.path(name);
      fs::create_dir_all(path.parent().unwrap()).unwrap();
      RgbImage::from_pixel(900, 600, Rgb([seconds as u8, 80, 160])).save_with_format(&path, ImageFormat::Jpeg).unwrap();
      File::options().write(true).open(&path).unwrap().set_modified(UNIX_EPOCH + Duration::from_millis(1_577_836_800_000 + seconds * 1000 + 700)).unwrap();
      path
    }
  }

  fn import(library: &Library, chosen: &[&Path], batch: u32) -> Found {
    let found = library.find(chosen.iter().map(|path| path.to_path_buf()).collect());
    for (place, photo) in found.photos.iter().enumerate() {
      library.import(&photo.key, batch, place as u32, "auto").unwrap();
    }
    found
  }

  fn names(library: &Library) -> Vec<String> {
    library.0.saved.lock().unwrap().photos.iter().map(|photo| Path::new(&photo.path).file_name().unwrap().to_string_lossy().into_owned()).collect()
  }

  #[test]
  fn a_key_is_the_one_that_earlier_versions_made() {
    let home = Home::new();
    let path = home.photo("DSC é.jpg", 5);
    let details = fs::metadata(&path).unwrap();
    assert_eq!(key_of(&path, &details), format!("DSC é.jpg|{}|1577836805000", details.len()));
  }

  #[test]
  fn names_of_small_copies_never_change() {
    assert_eq!(id_of(""), "cbf29ce484222325");
    assert_eq!(id_of("a"), "af63dc4c8601ec8c");
  }

  #[test]
  fn the_library_is_there_the_next_time() {
    let home = Home::new();
    let library = home.library();
    let (one, two) = (home.photo("one.jpg", 1), home.photo("two.jpg", 2));
    assert_eq!(import(&library, &[&two], 1).photos.len(), 1);
    import(&library, &[&one], 2);
    library.set_export_folder(&home.path("exports"));
    library.save().unwrap();

    let next = home.library();
    assert_eq!(names(&next), ["two.jpg", "one.jpg"]);
    assert!(!next.0.damaged);
    assert_eq!(next.export_folder(), Some(home.path("exports")));
    let photo = next.0.saved.lock().unwrap().photos[0].clone();
    assert_eq!((photo.width, photo.height, photo.full_width, photo.kind.as_str()), (900, 600, 900, "JPG"));
    assert_eq!(image::load_from_memory(&next.thumbnail(&photo.id).unwrap()).unwrap().width(), 640);
    // Exactly the file, which the page can show by itself.
    assert_eq!(next.picture(&photo.key, "auto").unwrap(), fs::read(two).unwrap());
  }

  #[test]
  fn photos_stay_in_the_order_they_were_chosen_in() {
    let home = Home::new();
    let library = home.library();
    let photos: Vec<PathBuf> = (0..4).map(|index| home.photo(&format!("{index}.jpg"), index)).collect();
    let found = library.find(photos);
    // Two are imported at a time, and a small one is done sooner.
    for place in [1, 0, 3, 2] {
      library.import(&found.photos[place].key, 1, place as u32, "auto").unwrap();
    }
    assert_eq!(names(&library), ["0.jpg", "1.jpg", "2.jpg", "3.jpg"]);
  }

  #[test]
  fn nothing_is_in_the_library_twice() {
    let home = Home::new();
    let library = home.library();
    let path = home.photo("card/one.jpg", 1);
    let copy = home.path("copy/one.jpg");
    fs::create_dir(home.path("copy")).unwrap();
    fs::copy(&path, &copy).unwrap();
    File::options().write(true).open(&copy).unwrap().set_modified(fs::metadata(&path).unwrap().modified().unwrap()).unwrap();

    assert_eq!(library.find(vec![path.clone(), copy.clone(), path.clone()]).photos.len(), 1);
    import(&library, &[&path], 1);
    assert_eq!(library.find(vec![path.clone(), copy.clone()]), Found { photos: vec![], known: 1, moved: 0 });
    let key = library.0.saved.lock().unwrap().photos[0].key.clone();
    assert_eq!(library.photo(&key).unwrap().path, path.to_str().unwrap());

    // Once the first one is gone, the other takes its place.
    fs::remove_file(&path).unwrap();
    let error = library.picture(&key, "auto").unwrap_err();
    assert!(error.contains("card/one.jpg") && error.contains("import the photo again"), "{error}");
    assert_eq!(library.find(vec![copy.clone()]), Found { photos: vec![], known: 1, moved: 1 });
    assert!(library.picture(&key, "auto").is_ok());
  }

  #[test]
  fn a_folder_brings_in_the_photos_inside_it() {
    let home = Home::new();
    for (index, name) in ["shoot/b.jpg", "shoot/a/c.JPG", "shoot/.trash/d.jpg", "shoot/.hidden.jpg"].into_iter().enumerate() {
      home.photo(name, index as u64);
    }
    fs::write(home.path("shoot/notes.txt"), "not a photo").unwrap();
    #[cfg(unix)]
    std::os::unix::fs::symlink(home.path("shoot"), home.path("shoot/a/circle")).unwrap();
    let library = home.library();
    let found = library.find(vec![home.path("shoot"), home.path("shoot/notes.txt"), home.path("nowhere")]);
    assert_eq!(found.photos.iter().map(|photo| photo.file_name.as_str()).collect::<Vec<_>>(), ["c.JPG", "b.jpg"]);
  }

  #[test]
  fn photos_found_during_an_import_do_not_get_in_its_way() {
    let home = Home::new();
    let library = home.library();
    let first = library.find(vec![home.photo("one.jpg", 1)]);
    library.find(vec![home.photo("two.jpg", 2)]);
    assert!(library.import(&first.photos[0].key, 1, 0, "auto").is_ok());
  }

  #[test]
  fn only_one_sharply_opens_the_library() {
    let home = Home::new();
    let library = home.library();
    assert!(library.0.only_one.is_some());
    assert!(home.library().0.only_one.is_none());
    drop(library);
    assert!(home.library().0.only_one.is_some());
  }

  #[test]
  fn only_photos_that_were_chosen_can_be_imported() {
    let home = Home::new();
    let library = home.library();
    let path = home.photo("one.jpg", 1);
    let key = key_of(&path, &fs::metadata(&path).unwrap());
    assert!(library.import(&key, 1, 0, "auto").is_err());
    assert!(library.picture(&key, "auto").is_err());
    import(&library, &[&path], 1);
    for profile in ["../../x", "", "Auto"] {
      assert!(library.develop_again(&key, profile).is_err(), "{profile:?} should be refused");
    }
    for id in ["../library.json", "", "/etc/passwd"] {
      assert!(library.thumbnail(id).is_none(), "{id:?} should be refused");
    }
  }

  #[test]
  fn a_raw_photo_opens_from_its_preview_when_the_card_is_gone() {
    let home = Home::new();
    let library = home.library();
    let path = home.path("DSC_1683.NEF");
    fs::copy(concat!(env!("CARGO_MANIFEST_DIR"), "/../RAW IMAGES/nikon/DSC_1683.NEF"), &path).unwrap();
    import(&library, &[&path], 1);
    let photo = library.0.saved.lock().unwrap().photos[0].clone();
    assert_eq!((photo.width, photo.height, photo.full_width, photo.full_height), (2400, 1600, 6048, 4032));
    assert_eq!((photo.kind.as_str(), photo.developed_as.as_str()), ("RAW", "auto"));

    let leica = library.develop_again(&photo.key, "leica").unwrap();
    assert!(leica.profile.starts_with("Leica"), "{}", leica.profile);
    fs::remove_file(&path).unwrap();
    for profile in ["auto", "leica"] {
      assert_eq!(image::load_from_memory(&library.picture(&photo.key, profile).unwrap()).unwrap().width(), 2400);
    }
    assert!(library.picture(&photo.key, "sony").is_err());
  }

  #[test]
  fn a_lost_thumbnail_is_made_again() {
    let home = Home::new();
    let library = home.library();
    import(&library, &[&home.photo("one.jpg", 1)], 1);
    let id = library.0.saved.lock().unwrap().photos[0].id.clone();
    let before = library.thumbnail(&id).unwrap();
    fs::remove_dir_all(home.path("data/thumbnails")).unwrap();
    assert_eq!(library.thumbnail(&id).unwrap(), before);
  }

  #[test]
  fn removing_a_photo_leaves_its_file_alone() {
    let home = Home::new();
    let library = home.library();
    let (one, two) = (home.photo("one.jpg", 1), home.photo("two.jpg", 2));
    import(&library, &[&one, &two], 1);
    let photo = library.0.saved.lock().unwrap().photos[0].clone();
    library.remove(&[photo.key.clone()]);
    assert_eq!(names(&library), ["two.jpg"]);
    assert!(one.exists());
    assert!(library.thumbnail(&photo.id).is_none());
    library.save().unwrap();
    assert_eq!(names(&home.library()), ["two.jpg"]);
    // It can come back.
    assert_eq!(import(&library, &[&one], 2).photos.len(), 1);
  }

  #[test]
  fn a_damaged_library_is_kept_and_reported() {
    let home = Home::new();
    fs::create_dir(home.path("data")).unwrap();
    fs::write(home.path("data/library.json"), "{\"photos\": [{").unwrap();
    let library = home.library();
    assert!(library.0.damaged && names(&library).is_empty());
    import(&library, &[&home.photo("one.jpg", 1)], 1);
    library.save().unwrap();
    let kept = fs::read_dir(home.path("data")).unwrap().flatten().find(|entry| entry.file_name().to_string_lossy().starts_with("library-damaged-")).unwrap();
    assert_eq!(fs::read_to_string(kept.path()).unwrap(), "{\"photos\": [{");
    assert!(!home.library().0.damaged);
  }

  #[test]
  fn the_oldest_previews_make_room() {
    let folder = tempfile::tempdir().unwrap();
    for (age, name) in [(3, "c"), (1, "a"), (2, "b")] {
      let path = folder.path().join(name);
      fs::write(&path, [0; 100]).unwrap();
      File::options().write(true).open(&path).unwrap().set_modified(UNIX_EPOCH + Duration::from_secs(age)).unwrap();
    }
    trim(folder.path(), 300);
    assert_eq!(fs::read_dir(folder.path()).unwrap().count(), 3);
    trim(folder.path(), 250);
    assert!(!folder.path().join("a").exists() && folder.path().join("b").exists());
  }
}
