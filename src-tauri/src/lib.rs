mod commands;
mod db;
mod tabs;

use commands::{init_database, BrowserState};
use std::sync::atomic::Ordering;
use tauri::{Manager, WindowEvent};

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .setup(|app| {
            let db_path = app.path().app_data_dir()?.join("bagini.sqlite3");
            let db = init_database(&db_path).map_err(std::io::Error::other)?;
            app.manage(BrowserState::new(db));
            Ok(())
        })
        .on_window_event(|window, event| {
            let app = window.app_handle();
            if window.label() == "main" {
                if matches!(event, WindowEvent::Moved(_) | WindowEvent::Resized(_)) {
                    if let Some(state) = app.try_state::<BrowserState>() {
                        state.tabs.sync_pages(app);
                    }
                }
                if let WindowEvent::CloseRequested { api, .. } = event {
                    api.prevent_close();
                    let Some(state) = app.try_state::<BrowserState>() else {
                        return;
                    };
                    if state.closing.swap(true, Ordering::SeqCst) {
                        return;
                    }
                    let app = app.clone();
                    let window = window.clone();
                    tauri::async_runtime::spawn(async move {
                        let Some(state) = app.try_state::<BrowserState>() else {
                            let _ = window.destroy();
                            return;
                        };
                        let should_clear = state
                            .db
                            .lock()
                            .map(|db| db.settings().map(|s| s.clear_data_on_close).unwrap_or(true))
                            .unwrap_or(true);
                        let _ = state.tabs.close_all(&app, should_clear);
                        if should_clear {
                            if let Ok(db) = state.db.lock() {
                                let _ = db.clear_history();
                            }
                        }
                        let _ = window.destroy();
                    });
                }
            }
        })
        .invoke_handler(tauri::generate_handler![
            commands::list_tabs,
            commands::create_tab,
            commands::close_tab,
            commands::activate_tab,
            commands::navigate_tab,
            commands::go_back,
            commands::go_forward,
            commands::reload_tab,
            commands::set_panel_height,
            commands::get_settings,
            commands::update_settings,
            commands::list_search_engines,
            commands::add_search_engine,
            commands::remove_search_engine,
            commands::list_bookmarks,
            commands::import_bookmarks,
            commands::import_passwords,
            commands::list_passwords,
            commands::get_password,
            commands::add_bookmark,
            commands::remove_bookmark,
            commands::list_downloads,
            commands::clear_finished_downloads,
            commands::list_history,
            commands::clear_all_data,
            commands::close_session
        ])
        .run(tauri::generate_context!())
        .expect("Bagini uygulaması başlatılamadı");
}
