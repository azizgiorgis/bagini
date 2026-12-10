use serde::Serialize;
use std::sync::Mutex;
use tauri::{
    webview::{NewWindowResponse, PageLoadEvent, WebviewBuilder},
    Emitter, Manager, PhysicalPosition, PhysicalSize, Runtime, WebviewUrl,
};
use url::Url;

use crate::commands::BrowserState;

const TOOLBAR_HEIGHT: u32 = 40;

// Plain user-activated target=_blank links become browser tabs. Script-driven
// popups (including OAuth) remain related webviews so window.opener/postMessage
// and shared webview storage keep working.
const LINK_TARGET_SCRIPT: &str = r#"(() => {
  if (window.__baginiLinkRoutingInstalled) return;
  window.__baginiLinkRoutingInstalled = true;
  document.addEventListener('click', (event) => {
    if (!(event instanceof MouseEvent) || event.defaultPrevented || event.button !== 0 ||
        event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    const anchor = event.target instanceof Element ? event.target.closest('a[target]') : null;
    if (!(anchor instanceof HTMLAnchorElement) || !['_blank', '_new'].includes(anchor.target.toLowerCase())) return;
    if (anchor.hasAttribute('download')) return;
    let destination;
    try { destination = new URL(anchor.href, location.href); } catch { return; }
    if (destination.protocol !== 'http:' && destination.protocol !== 'https:') return;
    event.preventDefault();
    location.href = `bagini-new-tab://open?url=${encodeURIComponent(destination.href)}`;
  }, true);
})();"#;

// SPA history changes do not trigger a native page-load event. This runs only
// in the main frame and reports route changes via a cancelled private scheme.
const SPA_URL_SCRIPT: &str = r#"(() => {
  if (window.top !== window || window.__baginiUrlSyncInstalled) return;
  window.__baginiUrlSyncInstalled = true;
  let lastUrl = location.href;
  const report = () => {
    const nextUrl = location.href;
    if (nextUrl === lastUrl) return;
    lastUrl = nextUrl;
    location.href = `bagini-url-change://update?url=${encodeURIComponent(nextUrl)}`;
  };
  for (const method of ['pushState', 'replaceState']) {
    const original = history[method].bind(history);
    history[method] = (...args) => {
      const result = original(...args);
      report();
      return result;
    };
  }
  addEventListener('popstate', report);
  addEventListener('hashchange', report);
})();"#;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TabInfo {
    pub id: String,
    pub title: String,
    pub url: String,
}

pub struct TabState {
    tabs: Mutex<Vec<TabInfo>>,
    active_id: Mutex<Option<String>>,
    next_id: Mutex<u64>,
    panel_height: Mutex<u32>,
}

impl Default for TabState {
    fn default() -> Self {
        Self {
            tabs: Mutex::new(Vec::new()),
            active_id: Mutex::new(None),
            next_id: Mutex::new(0),
            panel_height: Mutex::new(TOOLBAR_HEIGHT),
        }
    }
}

impl TabState {
    fn allocate(&self) -> Result<String, String> {
        let mut next = self
            .next_id
            .lock()
            .map_err(|_| "Sekme durumu kullanılamıyor".to_string())?;
        *next += 1;
        Ok(format!("page-{}", *next))
    }

    pub fn list(&self) -> Result<(Vec<TabInfo>, Option<String>), String> {
        let tabs = self
            .tabs
            .lock()
            .map_err(|_| "Sekme durumu kullanılamıyor".to_string())?
            .clone();
        let active = self
            .active_id
            .lock()
            .map_err(|_| "Sekme durumu kullanılamıyor".to_string())?
            .clone();
        Ok((tabs, active))
    }

    pub fn add<R: Runtime>(&self, app: &tauri::AppHandle<R>, url: Url) -> Result<TabInfo, String> {
        let id = self.allocate()?;
        let title = url.host_str().unwrap_or("Yeni sekme").to_string();
        let native_window = app
            .get_window("main")
            .ok_or_else(|| "Ana pencere bulunamadı".to_string())?;
        let (position, size) = self.page_bounds(app)?;
        let navigation_app = app.clone();
        let navigation_tab_id = id.clone();
        let title_app = app.clone();
        let webview = native_window
            .add_child(
                WebviewBuilder::new(&id, WebviewUrl::External(url.clone()))
                    .initialization_script_for_all_frames(LINK_TARGET_SCRIPT)
                    .initialization_script(SPA_URL_SCRIPT)
                    .on_navigation(move |next| {
                        if next.scheme() == "bagini-url-change" {
                            if let Some(target) = next
                                .query_pairs()
                                .find_map(|(key, value)| (key == "url").then(|| value.into_owned()))
                            {
                                if Url::parse(&target)
                                    .is_ok_and(|url| matches!(url.scheme(), "http" | "https"))
                                {
                                    if let Some(state) = navigation_app.try_state::<BrowserState>() {
                                        state.tabs.update_location(
                                            &navigation_app,
                                            &navigation_tab_id,
                                            &target,
                                        );
                                    }
                                }
                            }
                            return false;
                        }
                        if next.scheme() == "bagini-new-tab" {
                            if let Some(target) = next
                                .query_pairs()
                                .find_map(|(key, value)| (key == "url").then(|| value.into_owned()))
                            {
                                if Url::parse(&target)
                                    .is_ok_and(|url| matches!(url.scheme(), "http" | "https"))
                                {
                                    let _ = navigation_app.emit_to("main", "open-link-new-tab", target);
                                }
                            }
                            return false;
                        }
                        if !matches!(next.scheme(), "http" | "https") {
                            return false;
                        }
                        true
                    })
                    .on_page_load(|webview, payload| {
                        if payload.event() == PageLoadEvent::Finished {
                            if let Some(state) = webview.app_handle().try_state::<BrowserState>() {
                                state.tabs.update_location(
                                    &webview.app_handle(),
                                    webview.label(),
                                    payload.url().as_str(),
                                );
                            }
                        }
                    })
                    .on_document_title_changed(move |webview, title| {
                        if let Some(state) = title_app.try_state::<BrowserState>() {
                            state.tabs.update_title(&title_app, webview.label(), title);
                        }
                    })
                    .on_new_window(move |url, _features| {
                        if matches!(url.scheme(), "http" | "https" | "about") {
                            // Delegate to Wry so the native popup keeps the original
                            // window.open opener, message channel and close lifecycle.
                            NewWindowResponse::Allow
                        } else {
                            NewWindowResponse::Deny
                        }
                    }),
                position,
                size,
            )
            .map_err(|e| format!("Sekme webview'i oluşturulamadı: {e}"))?;
        let info = TabInfo {
            id: id.clone(),
            title,
            url: url.to_string(),
        };
        self.tabs
            .lock()
            .map_err(|_| "Sekme durumu kullanılamıyor".to_string())?
            .push(info.clone());
        self.activate(app, &id)?;
        let _ = webview;
        Ok(info)
    }

    pub fn activate<R: Runtime>(&self, app: &tauri::AppHandle<R>, id: &str) -> Result<(), String> {
        let tabs = self
            .tabs
            .lock()
            .map_err(|_| "Sekme durumu kullanılamıyor".to_string())?
            .clone();
        if !tabs.iter().any(|tab| tab.id == id) {
            return Err("Sekme bulunamadı".into());
        }
        for tab in &tabs {
            if let Some(webview) = app.get_webview(&tab.id) {
                if tab.id == id {
                    webview
                        .show()
                        .map_err(|e| format!("Sekme gösterilemedi: {e}"))?;
                    webview
                        .set_focus()
                        .map_err(|e| format!("Sekme odağı alınamadı: {e}"))?;
                } else {
                    let _ = webview.hide();
                }
            }
        }
        *self
            .active_id
            .lock()
            .map_err(|_| "Sekme durumu kullanılamıyor".to_string())? = Some(id.into());
        self.emit_tabs(app);
        Ok(())
    }

    pub fn navigate<R: Runtime>(
        &self,
        app: &tauri::AppHandle<R>,
        id: &str,
        url: Url,
    ) -> Result<(), String> {
        let allowed = self
            .tabs
            .lock()
            .map_err(|_| "Sekme durumu kullanılamıyor".to_string())?
            .iter()
            .any(|tab| tab.id == id);
        if !allowed {
            return Err("Sekme bulunamadı".into());
        }
        let webview = app
            .get_webview(id)
            .ok_or_else(|| "Sekme webview'i bulunamadı".to_string())?;
        webview
            .navigate(url.clone())
            .map_err(|e| format!("Gezinme başlatılamadı: {e}"))?;
        let mut tabs = self
            .tabs
            .lock()
            .map_err(|_| "Sekme durumu kullanılamıyor".to_string())?;
        if let Some(tab) = tabs.iter_mut().find(|tab| tab.id == id) {
            tab.url = url.to_string();
            tab.title = url.host_str().unwrap_or("Sayfa").to_string();
        }
        drop(tabs);
        self.emit_tabs(app);
        Ok(())
    }

    pub fn update_location<R: Runtime>(&self, app: &tauri::AppHandle<R>, id: &str, url: &str) {
        let Ok(parsed) = Url::parse(url) else {
            return;
        };
        if !matches!(parsed.scheme(), "http" | "https") {
            return;
        }
        let Ok(mut tabs) = self.tabs.lock() else {
            return;
        };
        let Some(tab) = tabs.iter_mut().find(|tab| tab.id == id) else {
            return;
        };
        tab.url = parsed.to_string();
        if tab.title.is_empty() {
            tab.title = parsed.host_str().unwrap_or("Sayfa").to_string();
        }
        drop(tabs);
        if self
            .active_id
            .lock()
            .ok()
            .and_then(|active| active.clone())
            .as_deref()
            == Some(id)
        {
            self.emit_tabs(app);
        }
    }

    pub fn update_title<R: Runtime>(&self, app: &tauri::AppHandle<R>, id: &str, title: String) {
        let Ok(mut tabs) = self.tabs.lock() else {
            return;
        };
        let Some(tab) = tabs.iter_mut().find(|tab| tab.id == id) else {
            return;
        };
        let title = title.trim();
        if !title.is_empty() {
            tab.title = title.chars().take(160).collect();
        }
        drop(tabs);
        if self
            .active_id
            .lock()
            .ok()
            .and_then(|active| active.clone())
            .as_deref()
            == Some(id)
        {
            self.emit_tabs(app);
        }
    }

    pub fn close<R: Runtime>(
        &self,
        app: &tauri::AppHandle<R>,
        id: &str,
    ) -> Result<Option<String>, String> {
        let mut tabs = self
            .tabs
            .lock()
            .map_err(|_| "Sekme durumu kullanılamıyor".to_string())?;
        let index = tabs
            .iter()
            .position(|tab| tab.id == id)
            .ok_or_else(|| "Sekme bulunamadı".to_string())?;
        tabs.remove(index);
        let was_active = self
            .active_id
            .lock()
            .map_err(|_| "Sekme durumu kullanılamıyor".to_string())?
            .as_deref()
            == Some(id);
        let next = if was_active {
            tabs.get(index.saturating_sub(1))
                .or_else(|| tabs.first())
                .map(|tab| tab.id.clone())
        } else {
            self.active_id.lock().ok().and_then(|active| active.clone())
        };
        if was_active {
            *self
                .active_id
                .lock()
                .map_err(|_| "Sekme durumu kullanılamıyor".to_string())? = next.clone();
        }
        drop(tabs);
        if let Some(webview) = app.get_webview(id) {
            webview
                .close()
                .map_err(|e| format!("Sekme kapatılamadı: {e}"))?;
        }
        if let Some(active) = &next {
            self.activate(app, active)?;
        } else {
            self.emit_tabs(app);
        }
        Ok(next)
    }

    pub fn close_all<R: Runtime>(
        &self,
        app: &tauri::AppHandle<R>,
        clear: bool,
    ) -> Result<(), String> {
        let tabs = self
            .tabs
            .lock()
            .map_err(|_| "Sekme durumu kullanılamıyor".to_string())?
            .clone();
        let mut cleanup_error = None;
        if clear {
            let data_view = tabs
                .first()
                .and_then(|tab| app.get_webview(&tab.id))
                .or_else(|| app.get_webview("main"));
            if let Some(webview) = data_view {
                if let Err(error) = webview.clear_all_browsing_data() {
                    cleanup_error = Some(format!("Web verileri temizlenemedi: {error}"));
                }
            }
        }
        for tab in &tabs {
            if let Some(webview) = app.get_webview(&tab.id) {
                if let Err(error) = webview.close() {
                    cleanup_error.get_or_insert_with(|| format!("Sekme kapatılamadı: {error}"));
                }
            }
        }
        self.tabs
            .lock()
            .map_err(|_| "Sekme durumu kullanılamıyor".to_string())?
            .clear();
        *self
            .active_id
            .lock()
            .map_err(|_| "Sekme durumu kullanılamıyor".to_string())? = None;
        self.emit_tabs(app);
        match cleanup_error {
            Some(error) => Err(error),
            None => Ok(()),
        }
    }

    pub fn sync_pages<R: Runtime>(&self, app: &tauri::AppHandle<R>) {
        let Ok((position, size)) = self.page_bounds(app) else {
            return;
        };
        let Ok((tabs, _)) = self.list() else {
            return;
        };
        for tab in tabs {
            if let Some(webview) = app.get_webview(&tab.id) {
                let _ = webview.set_position(position);
                let _ = webview.set_size(size);
            }
        }
    }

    pub fn set_panel_height<R: Runtime>(
        &self,
        app: &tauri::AppHandle<R>,
        height: u32,
    ) -> Result<(), String> {
        let window = app
            .get_window("main")
            .ok_or_else(|| "Ana pencere bulunamadı".to_string())?;
        let scale = window.scale_factor().map_err(|e| e.to_string())?;
        let max_height =
            (window.inner_size().map_err(|e| e.to_string())?.height as f64 / scale).floor() as u32;
        *self
            .panel_height
            .lock()
            .map_err(|_| "Panel durumu kullanılamıyor".to_string())? =
            height.clamp(TOOLBAR_HEIGHT, max_height.max(TOOLBAR_HEIGHT));
        self.sync_pages(app);
        Ok(())
    }

    fn page_bounds<R: Runtime>(
        &self,
        app: &tauri::AppHandle<R>,
    ) -> Result<(PhysicalPosition<i32>, PhysicalSize<u32>), String> {
        let window = app
            .get_window("main")
            .ok_or_else(|| "Ana pencere bulunamadı".to_string())?;
        let window_size = window.inner_size().map_err(|e| e.to_string())?;
        let scale = window.scale_factor().map_err(|e| e.to_string())?;
        let panel_height = self
            .panel_height
            .lock()
            .map_err(|_| "Panel durumu kullanılamıyor".to_string())?;
        let top = ((*panel_height as f64) * scale).round() as u32;
        let y = top.min(window_size.height.saturating_sub(1));
        Ok((
            PhysicalPosition::new(0, y as i32),
            PhysicalSize::new(
                window_size.width.max(1),
                window_size.height.saturating_sub(y).max(1),
            ),
        ))
    }

    fn emit_tabs<R: Runtime>(&self, app: &tauri::AppHandle<R>) {
        if let Ok((tabs, active_id)) = self.list() {
            let _ = app.emit_to(
                "main",
                "tabs-changed",
                serde_json::json!({ "tabs": tabs, "activeId": active_id }),
            );
        }
    }
}

pub fn parse_navigation_input(input: &str) -> Result<Url, String> {
    let text = input.trim();
    if text.is_empty() {
        return Err("Adres boş olamaz".into());
    }
    let candidate = if text.contains(' ') || !text.contains('.') {
        let query = url::form_urlencoded::byte_serialize(text.as_bytes()).collect::<String>();
        format!("https://duckduckgo.com/?q={query}")
    } else if text.starts_with("http://") || text.starts_with("https://") {
        text.to_string()
    } else {
        format!("https://{text}")
    };
    let url = Url::parse(&candidate)
        .map_err(|_| "Geçerli bir web adresi veya arama metni girin".to_string())?;
    if !matches!(url.scheme(), "http" | "https") {
        return Err("Yalnızca HTTP ve HTTPS adresleri desteklenir".into());
    }
    Ok(url)
}
