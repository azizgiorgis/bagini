use crate::{
    db::{
        AppSettings, Bookmark, Database, DownloadEntry, HistoryVisit, ImportBookmark,
        ImportPassword, PasswordEntry, SearchEngine,
    },
    tabs::{parse_navigation_input, TabInfo, TabState},
};
use serde::Serialize;
use std::sync::{atomic::AtomicBool, Mutex};
use tauri::{AppHandle, Manager, State, Webview};
use url::Url;

pub struct BrowserState {
    pub db: Mutex<Database>,
    pub tabs: TabState,
    pub closing: AtomicBool,
}

impl BrowserState {
    pub fn new(db: Database) -> Self {
        Self {
            db: Mutex::new(db),
            tabs: TabState::default(),
            closing: AtomicBool::new(false),
        }
    }
    fn database(&self) -> Result<std::sync::MutexGuard<'_, Database>, String> {
        self.db
            .lock()
            .map_err(|_| "Yerel veritabanı kullanılamıyor".to_string())
    }
}

fn require_ui(webview: &Webview) -> Result<(), String> {
    if webview.label() == "main" {
        Ok(())
    } else {
        Err("Bu işlem yalnızca yerel arayüzden çağrılabilir".into())
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TabSnapshot {
    pub tabs: Vec<TabInfo>,
    pub active_id: Option<String>,
}

#[tauri::command]
pub fn list_tabs(webview: Webview, state: State<'_, BrowserState>) -> Result<TabSnapshot, String> {
    require_ui(&webview)?;
    let (tabs, active_id) = state.tabs.list()?;
    Ok(TabSnapshot { tabs, active_id })
}

#[tauri::command]
pub async fn create_tab(
    webview: Webview,
    app: AppHandle,
    state: State<'_, BrowserState>,
    input: String,
) -> Result<TabInfo, String> {
    require_ui(&webview)?;
    let url = resolve_tab_input(&state, &input)?;
    let tab = state.tabs.add(&app, url.clone())?;
    state
        .database()?
        .record_visit(url.host_str().unwrap_or("Sayfa"), url.as_str())?;
    Ok(tab)
}

#[tauri::command]
pub fn close_tab(
    webview: Webview,
    app: AppHandle,
    state: State<'_, BrowserState>,
    id: String,
) -> Result<Option<String>, String> {
    require_ui(&webview)?;
    state.tabs.close(&app, &id)
}

#[tauri::command]
pub fn activate_tab(
    webview: Webview,
    app: AppHandle,
    state: State<'_, BrowserState>,
    id: String,
) -> Result<(), String> {
    require_ui(&webview)?;
    state.tabs.activate(&app, &id)
}

#[tauri::command]
pub fn navigate_tab(
    webview: Webview,
    app: AppHandle,
    state: State<'_, BrowserState>,
    id: String,
    input: String,
) -> Result<String, String> {
    require_ui(&webview)?;
    let url = resolve_tab_input(&state, &input)?;
    state.tabs.navigate(&app, &id, url.clone())?;
    state
        .database()?
        .record_visit(url.host_str().unwrap_or("Sayfa"), url.as_str())?;
    Ok(url.to_string())
}

#[tauri::command]
pub fn go_back(
    webview: Webview,
    app: AppHandle,
    state: State<'_, BrowserState>,
    id: String,
) -> Result<(), String> {
    require_ui(&webview)?;
    require_tab(&app, &state, &id)?
        .eval("window.history.back()")
        .map_err(|e| format!("Geri gidilemedi: {e}"))
}

#[tauri::command]
pub fn go_forward(
    webview: Webview,
    app: AppHandle,
    state: State<'_, BrowserState>,
    id: String,
) -> Result<(), String> {
    require_ui(&webview)?;
    require_tab(&app, &state, &id)?
        .eval("window.history.forward()")
        .map_err(|e| format!("İleri gidilemedi: {e}"))
}

#[tauri::command]
pub fn reload_tab(
    webview: Webview,
    app: AppHandle,
    state: State<'_, BrowserState>,
    id: String,
) -> Result<(), String> {
    require_ui(&webview)?;
    require_tab(&app, &state, &id)?
        .reload()
        .map_err(|e| format!("Sayfa yenilenemedi: {e}"))
}

#[tauri::command]
pub fn set_panel_height(
    webview: Webview,
    app: AppHandle,
    state: State<'_, BrowserState>,
    height: u32,
) -> Result<(), String> {
    require_ui(&webview)?;
    state.tabs.set_panel_height(&app, height)
}

fn require_tab<'a>(
    app: &'a AppHandle,
    state: &BrowserState,
    id: &str,
) -> Result<tauri::Webview, String> {
    if !state.tabs.list()?.0.iter().any(|tab| tab.id == id) {
        return Err("Sekme bulunamadı".into());
    }
    app.get_webview(id)
        .ok_or_else(|| "Sekme webview'i bulunamadı".to_string())
}

#[tauri::command]
pub fn get_settings(
    webview: Webview,
    state: State<'_, BrowserState>,
) -> Result<AppSettings, String> {
    require_ui(&webview)?;
    state.database()?.settings()
}

#[tauri::command]
pub fn update_settings(
    webview: Webview,
    state: State<'_, BrowserState>,
    search_engine: Option<String>,
    history_enabled: Option<bool>,
    clear_data_on_close: Option<bool>,
    language: Option<String>,
) -> Result<AppSettings, String> {
    require_ui(&webview)?;
    let db = state.database()?;
    if let Some(engine) = search_engine {
        if !db.search_engines()?.iter().any(|item| item.id == engine) {
            return Err("Desteklenmeyen arama motoru".into());
        }
        db.set_setting("search_engine", &engine)?;
    }
    if let Some(enabled) = history_enabled {
        db.set_setting("history_enabled", if enabled { "true" } else { "false" })?;
    }
    if let Some(enabled) = clear_data_on_close {
        db.set_setting(
            "clear_data_on_close",
            if enabled { "true" } else { "false" },
        )?;
    }
    if let Some(language) = language {
        if !matches!(language.as_str(), "tr" | "en") {
            return Err("Desteklenmeyen arayüz dili".into());
        }
        db.set_setting("language", &language)?;
    }
    db.settings()
}

#[tauri::command]
pub fn list_search_engines(
    webview: Webview,
    state: State<'_, BrowserState>,
) -> Result<Vec<SearchEngine>, String> {
    require_ui(&webview)?;
    state.database()?.search_engines()
}

#[tauri::command]
pub fn add_search_engine(
    webview: Webview,
    state: State<'_, BrowserState>,
    name: String,
    template: String,
) -> Result<SearchEngine, String> {
    require_ui(&webview)?;
    state.database()?.add_search_engine(&name, &template)
}

#[tauri::command]
pub fn remove_search_engine(
    webview: Webview,
    state: State<'_, BrowserState>,
    id: String,
) -> Result<(), String> {
    require_ui(&webview)?;
    state.database()?.remove_search_engine(&id)
}

#[tauri::command]
pub fn import_bookmarks(
    webview: Webview,
    state: State<'_, BrowserState>,
    items: Vec<ImportBookmark>,
) -> Result<usize, String> {
    require_ui(&webview)?;
    state.database()?.import_bookmarks(&items)
}

#[tauri::command]
pub fn import_passwords(
    webview: Webview,
    state: State<'_, BrowserState>,
    items: Vec<ImportPassword>,
) -> Result<usize, String> {
    require_ui(&webview)?;
    state.database()?.import_passwords(&items)
}

#[tauri::command]
pub fn list_passwords(
    webview: Webview,
    state: State<'_, BrowserState>,
) -> Result<Vec<PasswordEntry>, String> {
    require_ui(&webview)?;
    state.database()?.list_passwords()
}

#[tauri::command]
pub fn get_password(
    webview: Webview,
    state: State<'_, BrowserState>,
    id: i64,
) -> Result<String, String> {
    require_ui(&webview)?;
    state.database()?.password(id)
}

#[tauri::command]
pub fn list_downloads(
    webview: Webview,
    state: State<'_, BrowserState>,
) -> Result<Vec<DownloadEntry>, String> {
    require_ui(&webview)?;
    state.database()?.downloads()
}

#[tauri::command]
pub fn clear_finished_downloads(
    webview: Webview,
    state: State<'_, BrowserState>,
) -> Result<(), String> {
    require_ui(&webview)?;
    state.database()?.clear_finished_downloads()
}

#[tauri::command]
pub fn list_bookmarks(
    webview: Webview,
    state: State<'_, BrowserState>,
    search: Option<String>,
) -> Result<Vec<Bookmark>, String> {
    require_ui(&webview)?;
    state.database()?.list_bookmarks(search.as_deref())
}

#[tauri::command]
pub fn add_bookmark(
    webview: Webview,
    state: State<'_, BrowserState>,
    title: String,
    input: String,
    folder: Option<String>,
) -> Result<i64, String> {
    require_ui(&webview)?;
    let url = parse_navigation_input(&input)?;
    state
        .database()?
        .add_bookmark(&title, url.as_str(), folder.as_deref())
}

#[tauri::command]
pub fn remove_bookmark(
    webview: Webview,
    state: State<'_, BrowserState>,
    id: i64,
) -> Result<(), String> {
    require_ui(&webview)?;
    state.database()?.remove_bookmark(id)
}

#[tauri::command]
pub fn list_history(
    webview: Webview,
    state: State<'_, BrowserState>,
    limit: Option<u32>,
) -> Result<Vec<HistoryVisit>, String> {
    require_ui(&webview)?;
    state.database()?.list_history(limit.unwrap_or(500))
}

#[tauri::command]
pub async fn clear_all_data(
    webview: Webview,
    app: AppHandle,
    state: State<'_, BrowserState>,
) -> Result<(), String> {
    require_ui(&webview)?;
    state.tabs.close_all(&app, true)?;
    state.database()?.clear_all_local_data()
}

#[tauri::command]
pub async fn close_session(
    webview: Webview,
    app: AppHandle,
    state: State<'_, BrowserState>,
) -> Result<(), String> {
    require_ui(&webview)?;
    let settings = state.database()?.settings()?;
    state.tabs.close_all(&app, settings.clear_data_on_close)?;
    if settings.clear_data_on_close {
        state.database()?.clear_history()?;
    }
    Ok(())
}

fn resolve_tab_input(state: &BrowserState, input: &str) -> Result<Url, String> {
    let trimmed = input.trim();
    // A blank/new-tab request uses the locally selected search provider's home page.
    if trimmed.is_empty() || trimmed == "bagini://newtab" {
        let database = state.database()?;
        let settings = database.settings()?;
        let engine = database
            .search_engines()?
            .into_iter()
            .find(|engine| engine.id == settings.search_engine)
            .unwrap_or_else(|| SearchEngine {
                id: "duckduckgo".into(),
                name: "DuckDuckGo".into(),
                template: "https://duckduckgo.com/?q={query}".into(),
                built_in: true,
            });
        let base = engine
            .template
            .split("{query}")
            .next()
            .unwrap_or(&engine.template);
        let mut url = Url::parse(base).map_err(|_| "Arama motoru adresi geçersiz".to_string())?;
        if engine.template.contains("{query}") {
            url.set_query(None);
        }
        return Ok(url);
    }
    resolve_input(state, trimmed)
}

fn resolve_input(state: &BrowserState, input: &str) -> Result<Url, String> {
    let trimmed = input.trim();
    if trimmed.contains(' ') || !trimmed.contains('.') {
        let database = state.database()?;
        let settings = database.settings()?;
        let encoded = url::form_urlencoded::byte_serialize(trimmed.as_bytes()).collect::<String>();
        let template = database
            .search_engines()?
            .into_iter()
            .find(|engine| engine.id == settings.search_engine)
            .map(|engine| engine.template)
            .unwrap_or_else(|| "https://duckduckgo.com/?q={query}".into());
        return Url::parse(&template.replace("{query}", &encoded))
            .map_err(|_| "Arama adresi oluşturulamadı".into());
    }
    parse_navigation_input(trimmed)
}

pub fn init_database(path: &std::path::Path) -> Result<Database, String> {
    Database::open(path)
}
