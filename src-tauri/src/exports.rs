//! Saves several photos to one folder. The user picks the folder in the
//! system's own window, and the page only ever sends file names: it can't read
//! or write anywhere else.

use std::{
  fs::{self, OpenOptions},
  io::{ErrorKind, Write},
  path::{Path, PathBuf},
  sync::Mutex,
};

use tauri::{ipc::Request, AppHandle, Manager, State, WebviewWindow};
use tauri_plugin_dialog::DialogExt;

#[derive(Default)]
pub struct ExportFolder(Mutex<Option<PathBuf>>);

impl ExportFolder {
  fn get(&self) -> Option<PathBuf> {
    self.0.lock().unwrap().clone()
  }
}

/// Asks for a folder and returns its name, or nothing if the user changed their
/// mind. `async` keeps this off the main thread, which has to show the window.
#[tauri::command(async)]
pub fn choose_export_folder(app: AppHandle, window: WebviewWindow, folder: State<'_, ExportFolder>) -> Result<Option<String>, String> {
  let mut dialog = app.dialog().file().set_parent(&window).set_title("Export photos to");
  // The same one as last time, for as long as the app is open.
  if let Some(start) = folder.get().or_else(|| app.path().picture_dir().ok()) {
    dialog = dialog.set_directory(start);
  }
  let Some(chosen) = dialog.blocking_pick_folder() else { return Ok(None) };
  let chosen = chosen.into_path().map_err(|error| error.to_string())?;
  let name = chosen.file_name().unwrap_or(chosen.as_os_str()).to_string_lossy().into_owned();
  *folder.0.lock().unwrap() = Some(chosen);
  Ok(Some(name))
}

/// Saves one photo to the chosen folder and returns the name it got. The request
/// is the length of the file name, the file name, then the file, for the reason
/// given at `Developed::into_reply`.
#[tauri::command(async)]
pub fn save_export(request: Request<'_>, folder: State<'_, ExportFolder>) -> Result<String, String> {
  let body = crate::photo_bytes(request.body())?;
  let (name, file) = split(&body).ok_or("The photo arrived incomplete")?;
  save(folder.get().as_deref(), name, file)
}

#[tauri::command]
pub fn show_export_folder(folder: State<'_, ExportFolder>) -> Result<(), String> {
  folder.get().map_or(Ok(()), |path| open::that_detached(path).map_err(|error| error.to_string()))
}

fn split(body: &[u8]) -> Option<(&str, &[u8])> {
  let (length, rest) = body.split_first_chunk()?;
  let (name, file) = rest.split_at_checked(u32::from_le_bytes(*length) as usize)?;
  Some((std::str::from_utf8(name).ok()?, file))
}

fn save(folder: Option<&Path>, name: &str, file: &[u8]) -> Result<String, String> {
  let folder = folder.filter(|folder| folder.is_dir()).ok_or("The folder can't be found any more")?;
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
  use super::{save, split};
  use std::fs;

  #[test]
  fn the_name_and_the_file_are_told_apart() {
    assert_eq!(split(&[&5u32.to_le_bytes()[..], "é.jp".as_bytes(), b"photo"].concat()), Some(("é.jp", &b"photo"[..])));
    assert_eq!(split(&[&9u32.to_le_bytes()[..], b"a.jpg"].concat()), None);
    assert_eq!(split(&[1, 0]), None);
  }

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
}
