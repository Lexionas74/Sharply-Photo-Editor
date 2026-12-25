use tauri::{Manager, RunEvent, WindowEvent};

mod details;
mod develop;
mod exports;
mod jpeg;
mod library;
mod photo;
mod render;
mod resize;
mod updates;

use library::Library;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
  // Every photo takes up a few hundred megabytes for a moment. Linux would keep
  // most of that for Sharply once it's done, unless large pieces are kept apart.
  #[cfg(all(target_os = "linux", target_env = "gnu"))]
  unsafe {
    libc::mallopt(libc::M_MMAP_THRESHOLD, 1 << 20);
  }

  // Work on photos leaves one processor core to the window and other apps.
  let cores = std::thread::available_parallelism().map_or(1, |cores| cores.get());
  let _ = rayon::ThreadPoolBuilder::new().num_threads(cores.saturating_sub(1).max(1)).build_global();

  tauri::Builder::default()
    .plugin(tauri_plugin_updater::Builder::new().build())
    .plugin(tauri_plugin_dialog::init())
    .plugin(library::init())
    .manage(updates::Updates::default())
    .manage(exports::Watermark::default())
    .register_asynchronous_uri_scheme_protocol("thumbnail", |context, request, responder| {
      let library = context.app_handle().state::<Library>().inner().clone();
      tauri::async_runtime::spawn_blocking(move || responder.respond(library::thumbnail_reply(&library, &request)));
    })
    .on_window_event(|window, event| {
      if let WindowEvent::DragDrop(event) = event {
        library::on_drag(window, event);
      }
    })
    .invoke_handler(tauri::generate_handler![
      library::open_library,
      library::choose_photos,
      library::import_photo,
      library::develop_photo,
      library::open_photo,
      library::open_thumbnail,
      library::remove_photos,
      exports::export_folder,
      exports::choose_export_folder,
      exports::show_export_folder,
      exports::export_photo,
      exports::set_watermark,
      exports::choose_logo,
      exports::logo,
      updates::check_for_update,
      updates::install_update,
      updates::cancel_update,
      updates::restart_to_update,
      updates::open_download_page
    ])
    .setup(|app| {
      if cfg!(debug_assertions) {
        app.handle().plugin(
          tauri_plugin_log::Builder::default()
            .level(log::LevelFilter::Info)
            .build(),
        )?;
      }
      Ok(())
    })
    .build(tauri::generate_context!())
    .expect("error while running tauri application")
    .run(|app, event| {
      if matches!(event, RunEvent::Exit) {
        if let Err(error) = app.state::<Library>().save() {
          log::error!("the library could not be saved: {error}");
        }
      }
      updates::on_run_event(app, event);
    });
}
