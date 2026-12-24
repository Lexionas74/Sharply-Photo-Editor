//! Offers new versions of Sharply. Nothing is downloaded or installed unless
//! the page asks for it, and the page only asks when the user clicks Update.

use std::{fs, io, process::Command, process::Stdio, sync::Mutex, time::Duration};

use serde::Serialize;
use tauri::{
  ipc::Channel,
  utils::{config::BundleType, platform::bundle_type},
  AppHandle, Manager, RunEvent, State, WindowEvent,
};
use tauri_plugin_updater::{Error as UpdaterError, Update, UpdaterExt};

const RELEASES: &str = "https://github.com/Lexionas74/Sharply-Photo-Editor/releases";

#[derive(Default)]
pub struct Updates(Mutex<Progress>);

#[derive(Default)]
struct Progress {
  offered: Option<Update>,
  // Windows can't replace a running app, so the package waits here until Sharply closes.
  waiting: Option<(Update, Vec<u8>)>,
  reopen: bool,
  installing: bool,
  closed_while_installing: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Offer {
  version: String,
  notes: String,
  can_install: bool,
}

#[derive(Serialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub enum Outcome {
  Installed,
  WhenClosed,
  Cancelled,
}

#[derive(Serialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub enum Failure {
  Download,
  Untrusted,
  Install,
}

impl From<UpdaterError> for Failure {
  fn from(error: UpdaterError) -> Self {
    log::error!("update refused: {error}");
    match error {
      UpdaterError::Minisign(_)
      | UpdaterError::Base64(_)
      | UpdaterError::SignatureUtf8(_)
      | UpdaterError::SignedVersionMismatch { .. }
      | UpdaterError::MissingSignedVersion => Failure::Untrusted,
      _ => Failure::Download,
    }
  }
}

impl From<io::Error> for Failure {
  fn from(error: io::Error) -> Self {
    log::error!("could not install the update: {error}");
    Failure::Install
  }
}

// Only copies that came from our own packages can be replaced by one. Anything
// else (built from source, say) is pointed at the download page instead.
fn can_install() -> bool {
  matches!(bundle_type(), Some(BundleType::Deb | BundleType::Nsis))
}

fn release_page(version: &str) -> String {
  format!("{RELEASES}/tag/v{version}")
}

// pkexec exits with 126 when the user dismisses the password prompt.
fn outcome(exit_code: Option<i32>) -> Result<Outcome, Failure> {
  match exit_code {
    Some(0) => Ok(Outcome::Installed),
    Some(126) => Ok(Outcome::Cancelled),
    code => {
      log::error!("could not install the update: exit code {code:?}");
      Err(Failure::Install)
    }
  }
}

// The updater plugin can install a .deb too, but it answers a dismissed
// password prompt by asking again in two other ways. Here, no means no.
fn install_deb(package: &[u8]) -> Result<Outcome, Failure> {
  let folder = tempfile::tempdir()?;
  let file = folder.path().join("sharply.deb");
  fs::write(&file, package)?;
  let status = Command::new("pkexec")
    .args(["apt-get", "install", "--yes", "--no-remove", "-o", "DPkg::Lock::Timeout=60"])
    .arg(&file)
    .stdin(Stdio::null())
    .status()?;
  outcome(status.code())
}

#[tauri::command]
pub async fn check_for_update(app: AppHandle, updates: State<'_, Updates>) -> Result<Option<Offer>, Failure> {
  let updater = app.updater_builder().timeout(Duration::from_secs(15)).build()?;
  let update = updater.check().await?;
  let offer = update.as_ref().map(|update| Offer {
    version: update.version.clone(),
    notes: update.body.clone().unwrap_or_default(),
    can_install: can_install(),
  });
  updates.0.lock().unwrap().offered = update;
  Ok(offer)
}

#[tauri::command]
pub async fn install_update(app: AppHandle, updates: State<'_, Updates>, on_progress: Channel<f64>) -> Result<Outcome, Failure> {
  let offered = updates.0.lock().unwrap().offered.clone();
  let Some(update) = offered.filter(|_| can_install()) else {
    return Err(Failure::Install);
  };

  let mut received = 0;
  // Checks the signature too, so an altered package never gets past here.
  let package = update
    .download(
      |chunk, total| {
        received += chunk;
        if let Some(total) = total {
          let _ = on_progress.send(received as f64 / total as f64);
        }
      },
      || {},
    )
    .await?;

  if cfg!(windows) {
    updates.0.lock().unwrap().waiting = Some((update, package));
    return Ok(Outcome::WhenClosed);
  }

  updates.0.lock().unwrap().installing = true;
  let result = tauri::async_runtime::spawn_blocking(move || install_deb(&package))
    .await
    .unwrap_or(Err(Failure::Install));
  let closed = {
    let mut progress = updates.0.lock().unwrap();
    progress.installing = false;
    progress.closed_while_installing
  };
  if closed {
    app.exit(0);
  }
  result
}

#[tauri::command]
pub fn cancel_update(updates: State<Updates>) {
  updates.0.lock().unwrap().waiting = None;
}

#[tauri::command]
pub fn restart_to_update(app: AppHandle, updates: State<Updates>) {
  let mut progress = updates.0.lock().unwrap();
  if progress.waiting.is_some() {
    // The installer opens Sharply again when it's done.
    progress.reopen = true;
    app.exit(0);
  } else {
    drop(progress);
    app.restart();
  }
}

#[tauri::command]
pub fn open_download_page(updates: State<Updates>) -> Result<(), String> {
  let page = match &updates.0.lock().unwrap().offered {
    Some(update) => release_page(&update.version),
    None => RELEASES.to_string(),
  };
  open::that_detached(page).map_err(|error| error.to_string())
}

pub fn on_run_event(app: &AppHandle, event: RunEvent) {
  match event {
    // Closing now would cut the installer off halfway, so hide the window and
    // let install_update exit when it's done.
    RunEvent::WindowEvent { label, event: WindowEvent::CloseRequested { api, .. }, .. } => {
      let updates = app.state::<Updates>();
      let mut progress = updates.0.lock().unwrap();
      if progress.installing {
        progress.closed_while_installing = true;
        api.prevent_close();
        if let Some(window) = app.get_webview_window(&label) {
          let _ = window.hide();
        }
      }
    }
    RunEvent::Exit => {
      let updates = app.state::<Updates>();
      let (waiting, reopen) = {
        let mut progress = updates.0.lock().unwrap();
        (progress.waiting.take(), progress.reopen)
      };
      if let Some((update, package)) = waiting {
        if let Err(error) = update.restart_after_install(reopen).install(package) {
          log::error!("could not install the update: {error}");
        }
      }
    }
    _ => {}
  }
}

#[cfg(test)]
mod tests {
  use super::*;

  #[test]
  fn a_dismissed_password_prompt_is_a_no() {
    assert_eq!(outcome(Some(126)), Ok(Outcome::Cancelled));
  }

  #[test]
  fn only_a_clean_exit_counts_as_installed() {
    assert_eq!(outcome(Some(0)), Ok(Outcome::Installed));
    assert_eq!(outcome(Some(100)), Err(Failure::Install));
    assert_eq!(outcome(Some(127)), Err(Failure::Install));
    assert_eq!(outcome(None), Err(Failure::Install));
  }

  #[test]
  fn a_package_signed_for_another_version_is_untrusted() {
    let error = UpdaterError::SignedVersionMismatch { signed: "0.1.6".into(), announced: "9.0.0".into() };
    assert_eq!(Failure::from(error), Failure::Untrusted);
    assert_eq!(Failure::from(UpdaterError::MissingSignedVersion), Failure::Untrusted);
    assert_eq!(Failure::from(UpdaterError::ReleaseNotFound), Failure::Download);
  }

  #[test]
  fn copies_not_made_by_our_packages_cannot_install() {
    assert!(!can_install());
  }

  #[test]
  fn links_to_the_page_of_the_offered_version() {
    assert_eq!(release_page("0.2.0"), "https://github.com/Lexionas74/Sharply-Photo-Editor/releases/tag/v0.2.0");
  }
}
