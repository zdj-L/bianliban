mod capture;
mod collapse_cover;
mod commands;
mod db;
mod images;
mod names;
mod paths;
mod tray;

use std::collections::HashSet;
use std::sync::Mutex;
use std::sync::atomic::{AtomicBool, Ordering};

use tauri::{Manager, RunEvent, WindowEvent};

pub struct AppState {
    pub db: Mutex<db::Db>,
    pub image_dir: std::path::PathBuf,
    pub capture_monitors: Mutex<Vec<capture::CaptureMonitor>>,
    pub pin_pending: Mutex<HashSet<String>>,
}

static EXITING: AtomicBool = AtomicBool::new(false);

pub fn request_exit(app: &tauri::AppHandle) {
    EXITING.store(true, Ordering::SeqCst);
    app.exit(0);
}

fn io_err(message: String) -> std::io::Error {
    std::io::Error::other(message)
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let app = tauri::Builder::default()
        .plugin(tauri_plugin_clipboard_manager::init())
        .setup(|app| {
            let prepared = paths::prepare_data_dir().map_err(io_err)?;
            let image_dir = prepared.dir.join("images");
            std::fs::create_dir_all(&image_dir)?;
            let database =
                db::Db::open(&prepared.dir.join("cards.db")).map_err(io_err)?;
            app.manage(AppState {
                db: Mutex::new(database),
                image_dir,
                capture_monitors: Mutex::new(Vec::new()),
                pin_pending: Mutex::new(HashSet::new()),
            });
            if let Some(main) = app.get_webview_window("main") {
                commands::apply_main_tool_window(&main);
            }
            tray::install(app.handle()).map_err(io_err)?;
            commands::schedule_overlay_precreate(app.handle().clone());
            commands::precreate_collapse_cover();
            Ok(())
        })
        .on_window_event(|window, event| {
            if let WindowEvent::CloseRequested { api, .. } = event {
                if window.label() == "main" && !EXITING.load(Ordering::SeqCst) {
                    api.prevent_close();
                    if let Some(main) = window.app_handle().get_webview_window("main") {
                        commands::hide_main_window(&main);
                    } else {
                        let _ = window.hide();
                    }
                }
            }
        })
        .invoke_handler(tauri::generate_handler![
            commands::get_state,
            commands::next_name,
            commands::create_text_card,
            commands::update_text_card,
            commands::rename_card,
            commands::delete_card,
            commands::move_card_to_top,
            commands::import_image_paths,
            commands::paste_image,
            commands::clipboard_text,
            commands::card_image,
            commands::copy_card,
            commands::save_window,
            commands::set_outer_geometry,
            commands::show_collapse_cover,
            commands::hide_collapse_cover,
            commands::set_hit_region,
            commands::begin_capture,
            commands::capture_monitor,
            commands::capture_region,
            commands::grab_region,
            commands::save_captured_png,
            commands::end_capture,
            commands::pin_card,
            commands::quit_app,
        ])
        .build(tauri::generate_context!())
        .expect("便利板启动失败");

    app.run(|_app, event| {
        if let RunEvent::ExitRequested { api, .. } = event {
            if !EXITING.load(Ordering::SeqCst) {
                api.prevent_exit();
            }
        }
    });
}