use serde::Serialize;
use std::{sync::Mutex, thread, time::Duration};
use tauri::{
    webview::{DownloadEvent, NewWindowResponse, PageLoadEvent, WebviewBuilder},
    Emitter, Manager, PhysicalPosition, PhysicalSize, Runtime, WebviewUrl, WebviewWindowBuilder,
};
use url::Url;

use crate::commands::BrowserState;

const TOOLBAR_HEIGHT: u32 = 40;

// An explicit desktop Safari-compatible UA avoids WebKitGTK's Google-login
// user-agent quirk without presenting the engine as Chromium.
#[cfg(target_os = "linux")]
const WEBKITGTK_DESKTOP_USER_AGENT: &str =
    "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15";

// Only top-level user-activated target=_blank links become browser tabs.
// Iframe links (including challenge/ad frames) must never replace the page URL.
const LINK_TARGET_SCRIPT: &str = r#"(() => {
  if (window.top !== window || window.__baginiLinkRoutingInstalled) return;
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
    location.href = `bagini-new-tab://open?token=__BAGINI_NONCE__&url=${encodeURIComponent(destination.href)}`;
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
    location.href = `bagini-url-change://update?token=__BAGINI_NONCE__&url=${encodeURIComponent(nextUrl)}`;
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

fn is_address_bar_url(url: &Url) -> bool {
    if !matches!(url.scheme(), "http" | "https") {
        return false;
    }

    let host = url
        .host_str()
        .unwrap_or_default()
        .trim_end_matches('.')
        .to_ascii_lowercase();
    if host == "challenges.cloudflare.com" || url.path().starts_with("/cdn-cgi/challenge-platform")
    {
        return false;
    }

    const AD_AND_TRACKER_HOSTS: &[&str] = &[
        "doubleclick.net",
        "googlesyndication.com",
        "googleadservices.com",
        "adservice.google.com",
        "adnxs.com",
        "taboola.com",
        "outbrain.com",
        "adform.net",
        "criteo.com",
        "scorecardresearch.com",
        "quantserve.com",
    ];
    !AD_AND_TRACKER_HOSTS
        .iter()
        .any(|domain| host == *domain || host.ends_with(&format!(".{domain}")))
}

fn is_allowed_auth_popup(url: &Url, opener_host: Option<&str>) -> bool {
    if url.as_str() == "about:blank" {
        // Firebase's popup resolver commonly opens a blank window first and
        // navigates it to authDomain immediately afterwards.
        return true;
    }
    if url.scheme() != "https" {
        return false;
    }

    let host = url
        .host_str()
        .unwrap_or_default()
        .trim_end_matches('.')
        .to_ascii_lowercase();
    let path = url.path();
    let google_auth = host == "accounts.google.com"
        || (host.ends_with(".google.com")
            && (path.starts_with("/o/oauth2/") || path.starts_with("/signin/")));
    let firebase_handler = path.starts_with("/__/auth/handler")
        && (opener_host.is_some_and(|opener| host == opener)
            || host == "firebaseapp.com"
            || host.ends_with(".firebaseapp.com")
            || host == "web.app"
            || host.ends_with(".web.app"));
    google_auth || firebase_handler
}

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
        // `on_navigation` has no main-frame flag in the stable Tauri API.
        // A random per-webview token prevents an iframe from forging our private schemes.
        let navigation_nonce = uuid::Uuid::new_v4().to_string();
        let link_target_script = LINK_TARGET_SCRIPT.replace("__BAGINI_NONCE__", &navigation_nonce);
        let spa_url_script = SPA_URL_SCRIPT.replace("__BAGINI_NONCE__", &navigation_nonce);
        let native_window = app
            .get_window("main")
            .ok_or_else(|| "Ana pencere bulunamadı".to_string())?;
        let (position, size) = self.page_bounds(app)?;
        let navigation_app = app.clone();
        let navigation_tab_id = id.clone();
        let title_app = app.clone();
        let popup_app = app.clone();
        let popup_tab_id = id.clone();
        let webview_builder = WebviewBuilder::new(&id, WebviewUrl::External(url.clone()));
        #[cfg(target_os = "linux")]
        let webview_builder = webview_builder.user_agent(WEBKITGTK_DESKTOP_USER_AGENT);
        let webview = native_window
            .add_child(
                webview_builder
                    .initialization_script(link_target_script)
                    .initialization_script(spa_url_script)
                    .on_navigation(move |next| {
                        if next.scheme() == "bagini-url-change" {
                            let query = next.query_pairs().collect::<Vec<_>>();
                            let valid_token = query
                                .iter()
                                .any(|(key, value)| key == "token" && value == &navigation_nonce);
                            if let Some(target) = query
                                .iter()
                                .find_map(|(key, value)| (key == "url").then(|| value.to_string()))
                                .filter(|_| valid_token)
                            {
                                if Url::parse(&target).is_ok_and(|url| is_address_bar_url(&url)) {
                                    if let Some(state) = navigation_app.try_state::<BrowserState>()
                                    {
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
                            let query = next.query_pairs().collect::<Vec<_>>();
                            let valid_token = query
                                .iter()
                                .any(|(key, value)| key == "token" && value == &navigation_nonce);
                            if let Some(target) = query
                                .iter()
                                .find_map(|(key, value)| (key == "url").then(|| value.to_string()))
                                .filter(|_| valid_token)
                            {
                                if Url::parse(&target)
                                    .is_ok_and(|url| matches!(url.scheme(), "http" | "https"))
                                {
                                    let _ =
                                        navigation_app.emit_to("main", "open-link-new-tab", target);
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
                    .on_download(|webview, event| {
                        let app = webview.app_handle();
                        let Some(state) = app.try_state::<BrowserState>() else {
                            return true;
                        };
                        match event {
                            DownloadEvent::Requested { url, destination } => {
                                if let Some(parent) = destination.parent() {
                                    let _ = std::fs::create_dir_all(parent);
                                }
                                if let Ok(db) = state.db.lock() {
                                    let _ = db.add_download(url.as_str(), destination);
                                    if let Ok(downloads) = db.downloads() {
                                        let _ = app.emit_to("main", "downloads-changed", downloads);
                                    }
                                }
                            }
                            DownloadEvent::Finished { url, path, success } => {
                                if let Ok(db) = state.db.lock() {
                                    let _ =
                                        db.finish_download(url.as_str(), path.as_deref(), success);
                                    if let Ok(downloads) = db.downloads() {
                                        let _ = app.emit_to("main", "downloads-changed", downloads);
                                    }
                                }
                            }
                            _ => {}
                        }
                        true
                    })
                    .on_new_window(move |url, features| {
                        let opener_host = popup_app.try_state::<BrowserState>().and_then(|state| {
                            state
                                .tabs
                                .list()
                                .ok()?
                                .0
                                .into_iter()
                                .find(|tab| tab.id == popup_tab_id)
                                .and_then(|tab| Url::parse(&tab.url).ok())
                                .and_then(|url| url.host_str().map(str::to_owned))
                        });
                        if !is_allowed_auth_popup(&url, opener_host.as_deref()) {
                            return NewWindowResponse::Deny;
                        }

                        // Keep OAuth popups visible to the app while using
                        // Tauri's opener features to preserve the related
                        // WebKit view, opener and shared cookie context.
                        let popup_label = format!("auth-popup-{}", uuid::Uuid::new_v4());
                        let callback_host = opener_host.clone();
                        let close_label = popup_label.clone();
                        let popup_app_for_callback = popup_app.clone();
                        match WebviewWindowBuilder::new(
                            &popup_app,
                            &popup_label,
                            WebviewUrl::External(url),
                        )
                        .title("Kimlik doğrulama")
                        .inner_size(520.0, 700.0)
                        .window_features(features)
                        .on_page_load(move |_window, payload| {
                            if payload.event() != PageLoadEvent::Finished
                                || !is_firebase_auth_callback(
                                    payload.url(),
                                    callback_host.as_deref(),
                                )
                            {
                                return;
                            }

                            // Firebase's handler posts the result to its opener
                            // during page load. Give that callback a moment to
                            // run, then clean up a popup that stayed open.
                            let app = popup_app_for_callback.clone();
                            let label = close_label.clone();
                            thread::spawn(move || {
                                thread::sleep(Duration::from_millis(1200));
                                let app_for_close = app.clone();
                                let _ = app.run_on_main_thread(move || {
                                    if let Some(popup) = app_for_close.get_webview_window(&label) {
                                        let _ = popup.close();
                                    }
                                });
                            });
                        })
                        .build()
                        {
                            Ok(window) => NewWindowResponse::Create { window },
                            Err(error) => {
                                eprintln!("OAuth popup oluşturulamadı: {error}");
                                NewWindowResponse::Deny
                            }
                        }
                    }),
                position,
                size,
            )
            .map_err(|e| format!("Sekme webview'i oluşturulamadı: {e}"))?;
        #[cfg(target_os = "linux")]
        webview
            .with_webview(|platform_webview| {
                use webkit2gtk::{SettingsExt, WebViewExt};

                let view = platform_webview.inner();
                if let Some(settings) = view.settings() {
                    settings.set_enable_smooth_scrolling(true);
                }
            })
            .map_err(|error| format!("WebView ayarları uygulanamadı: {error}"))?;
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
        if !is_address_bar_url(&parsed) {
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
        let current_url_is_page = Url::parse(&tab.url).is_ok_and(|url| is_address_bar_url(&url));
        if !title.is_empty() && current_url_is_page {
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

fn is_firebase_auth_callback(url: &Url, opener_host: Option<&str>) -> bool {
    if url.scheme() != "https" || !url.path().starts_with("/__/auth/handler") {
        return false;
    }

    let host = url
        .host_str()
        .unwrap_or_default()
        .trim_end_matches('.')
        .to_ascii_lowercase();
    opener_host.is_some_and(|opener| host == opener)
        || host == "firebaseapp.com"
        || host.ends_with(".firebaseapp.com")
        || host == "web.app"
        || host.ends_with(".web.app")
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
