import { filterSettings, menuActionKeepsOpen, menuPageActions, normalizeSettingsSearch, safeSettingsCategory, settingsCategoryForKey } from './settings-menu.js';

const MENU_ICON_PATHS = {
  plus: '<path d="M12 5v14M5 12h14"/>',
  windowPlus: '<rect x="3" y="4" width="15" height="14" rx="2"/><path d="M8 21h11a2 2 0 0 0 2-2V9M10.5 7v6M7.5 10h6"/>',
  zoom: '<circle cx="10.5" cy="10.5" r="6.5"/><path d="m16 16 5 5M10.5 7.5v6M7.5 10.5h6"/>',
  fullscreen: '<path d="M8 3H5a2 2 0 0 0-2 2v3M16 3h3a2 2 0 0 1 2 2v3M21 16v3a2 2 0 0 1-2 2h-3M3 16v3a2 2 0 0 0 2 2h3"/>',
  bookmark: '<path d="M6 4.75A1.75 1.75 0 0 1 7.75 3h8.5A1.75 1.75 0 0 1 18 4.75V21l-6-4-6 4V4.75Z"/>',
  history: '<path d="M3 12a9 9 0 1 0 2.64-6.36L3 8"/><path d="M3 3v5h5M12 7v5l3 2"/>',
  download: '<path d="M12 3v12m-5-5 5 5 5-5M5 21h14"/>',
  key: '<circle cx="8" cy="15" r="5"/><path d="m11.5 11.5 8-8L22 6l-2 2 2 2-3 3-2-2-3 3"/>',
  trash: '<path d="M3 6h18M8 6V4h8v2m3 0-1 14H6L5 6m5 5v5m4-5v5"/>',
  print: '<path d="M6 9V3h12v6M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2M6 14h12v7H6z"/>',
  save: '<path d="M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l5 5v11a2 2 0 0 1-2 2Z"/><path d="M17 21v-8H7v8M7 3v5h8"/>',
  translate: '<path d="M4 5h10M9 3v2m4 0c-.5 4-3.5 7-7 9m1-5c1 2 3 3.5 5 4.5M14 20l3.5-9 3.5 9m-5.7-3h4.4"/>',
  camera: '<path d="M14 4h-4L8.5 6H5a2 2 0 0 0-2 2v10a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-3.5L14 4Z"/><circle cx="12" cy="13" r="3.5"/>',
  search: '<circle cx="11" cy="11" r="7"/><path d="m20 20-4-4"/>',
  settings: '<path d="m9.2 4.2.5-2.1h4.6l.5 2.1.7.3 1.9-1.2 3.3 3.3-1.2 1.9.3.7 2.1.5v4.6l-2.1.5-.3.7 1.2 1.9-3.3 3.3-1.9-1.2-.7.3-.5 2.1H9.7l-.5-2.1-.7-.3-1.9 1.2-3.3-3.3 1.2-1.9-.3-.7-2.1-.5V9.7l2.1-.5.3-.7-1.2-1.9 3.3-3.3 1.9 1.2Z"/><circle cx="12" cy="12" r="3"/>',
  info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v5m0-8h.01"/>',
};

function menuIcon(name) {
  return `<svg class="menu-svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${MENU_ICON_PATHS[name]}</svg>`;
}

export async function renderMenu({ call, tr, esc, shell, close, platform }) {
  const snapshot = await call('list_tabs');
  const tab = snapshot.tabs.find((item) => item.id === snapshot.activeId);
  const state = menuPageActions(tab);
  const zoom = await call('get_page_zoom');
  const row = (id, icon, label, shortcut = '', disabled = false) => `<button class="menuitem" role="menuitem" data-menu-action="${id}" tabindex="-1" ${disabled ? 'aria-disabled="true" disabled' : ''}><span class="menu-icon">${menuIcon(icon)}</span><span class="menu-label">${label}</span>${shortcut ? `<kbd>${shortcut}</kbd>` : ''}</button>`;
  const group = (rows) => `<section class="menu-group">${rows}</section>`;
  const zoomRow = `<div class="menu-zoom-row" role="group" aria-label="${tr('Sayfa yakınlaştırma','Page zoom')}"><span class="menu-icon">${menuIcon('zoom')}</span><span class="menu-label">${tr('Yakınlaştır','Zoom')}</span><button class="menu-zoom-button" data-menu-action="zoom-out" aria-label="${tr('Uzaklaştır','Zoom out')}" ${state.zoomEnabled ? '' : 'disabled aria-disabled="true"'}>−</button><button class="menu-zoom-value" data-menu-action="zoom-reset" ${state.zoomEnabled ? '' : 'disabled aria-disabled="true"'}>${zoom}%</button><button class="menu-zoom-button" data-menu-action="zoom-in" aria-label="${tr('Yakınlaştır','Zoom in')}" ${state.zoomEnabled ? '' : 'disabled aria-disabled="true"'}>+</button><button class="menu-fullscreen" data-menu-action="fullscreen" title="${tr('Tam ekran','Full screen')}" aria-label="${tr('Tam ekran','Full screen')}">${menuIcon('fullscreen')}</button></div>`;
  const content = `<div class="app-menu" role="menu" aria-label="${tr('Tarayıcı menüsü','Browser menu')}" tabindex="0">
    ${group(row('new-tab','plus',tr('Yeni sekme','New tab'),platform==='darwin'?'⌘T':'Ctrl+T')+row('new-window','windowPlus',tr('Yeni pencere','New window'),platform==='darwin'?'⌘N':'Ctrl+N'))}
    ${group(zoomRow)}
    ${group(row('bookmarks','bookmark',tr('Yer imleri','Bookmarks'),platform==='darwin'?'⌘⇧O':'Ctrl+Shift+O')+row('history','history',tr('Geçmiş','History'),platform==='darwin'?'⌘Y':'Ctrl+H')+row('downloads','download',tr('İndirilenler','Downloads'),platform==='darwin'?'⌘J':'Ctrl+J')+row('passwords','key',tr('Parolalar','Passwords')))}
    ${group(row('clear-data','trash',tr('Göz atma verilerini sil','Clear browsing data'),platform==='darwin'?'⌘⇧⌫':'Ctrl+Shift+Del')+row('save-page','save',tr('Sayfayı farklı kaydet','Save page as'),platform==='darwin'?'⌘S':'Ctrl+S',!state.pageActionsEnabled)+row('print','print',tr('Yazdır','Print'),platform==='darwin'?'⌘P':'Ctrl+P',!state.pageActionsEnabled)+row('translate','translate',tr('Çevir','Translate'),'',!state.pageActionsEnabled || !['available','failed'].includes(tab?.translationStatus))+row('screenshot','camera',tr('Ekran görüntüsü','Screenshot'))+row('find','search',tr('Sayfada bul','Find'),platform==='darwin'?'⌘F':'Ctrl+F',!state.pageActionsEnabled))}
    ${group(row('settings','settings',tr('Ayarlar','Settings'))+row('about','info',tr('Hakkında','About')))}
  </div><p class="menu-error" role="status" aria-live="polite"></p>`;
  shell(tr('Menü','Menu'),tr('Bagin Tarayıcı menüsü','Bagin Browser menu'),content,'',false,false);
  const menu = document.querySelector('.app-menu');
  const items = [...menu.querySelectorAll('.menuitem:not(:disabled)')];
  let index = -1;
  const focusItem = (next) => { index = (next + items.length) % items.length; items[index]?.scrollIntoView({ block: 'nearest' }); items[index]?.focus(); };
  menu.addEventListener('keydown', (event) => {
    if (event.key === 'ArrowDown') { event.preventDefault(); focusItem(index + 1); }
    else if (event.key === 'ArrowUp') { event.preventDefault(); focusItem(index - 1); }
    else if (event.key === 'Home') { event.preventDefault(); focusItem(0); }
    else if (event.key === 'End') { event.preventDefault(); focusItem(items.length - 1); }
    else if (event.key === 'Escape') { event.preventDefault(); close(); }
  });
  menu.addEventListener('focusin', (event) => { const found = items.indexOf(event.target); if (found >= 0) index = found; });
  const run = async (action) => {
    try {
      if (action === 'new-tab') await call('create_tab', { input: 'bagini://newtab' });
      else if (action === 'new-window') await call('open_new_window');
      else if (action === 'bookmarks') await call('open_internal_page', { page: 'bookmarks' });
      else if (action === 'history') await call('open_internal_page', { page: 'history' });
      else if (action === 'downloads') await call('open_internal_page', { page: 'downloads' });
      else if (action === 'passwords') await call('open_internal_page', { page: 'passwords' });
      else if (action === 'clear-data') { if (await call('clear_all_data')) close(); }
      else if (action === 'save-page') await call('save_page');
      else if (action === 'print') await call('print_tab');
      else if (action === 'translate') await call('start_page_translation');
      else if (action === 'screenshot') await call('open_panel', { mode: 'screenshots', anchor: { left: 0, bottom: 0, width: 0 } });
      else if (action === 'find') await call('open_find_bar');
      else if (action === 'settings') await call('open_internal_page', { page: 'settings' });
      else if (action === 'about') await call('open_internal_page', { page: 'about' });
      else if (action === 'zoom-in') { const value = await call('adjust_page_zoom', { direction: 1 }); document.querySelector('.menu-zoom-value').textContent = `${value}%`; }
      else if (action === 'zoom-out') { const value = await call('adjust_page_zoom', { direction: -1 }); document.querySelector('.menu-zoom-value').textContent = `${value}%`; }
      else if (action === 'zoom-reset') { const value = await call('reset_page_zoom'); document.querySelector('.menu-zoom-value').textContent = `${value}%`; }
      else if (action === 'fullscreen') await call('window:toggle-fullscreen');
      if (!menuActionKeepsOpen(action)) close();
    } catch (error) {
      const message = document.querySelector('.menu-error');
      if (message) { message.textContent = String(error); message.scrollIntoView({ block: 'nearest' }); }
    }
  };
  menu.querySelectorAll('[data-menu-action]').forEach((button) => button.addEventListener('click', () => run(button.dataset.menuAction)));
  menu.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && event.target.matches('[data-menu-action]')) { event.preventDefault(); event.target.click(); }
  });
  focusItem(0);
}

export async function renderSettings({ call, tr, esc, shell, notice, setTheme, platform, tabId, initialCategory }) {
  const [settingsResult, enginesResult, downloadsResult, zoomResult] = await Promise.allSettled([call('get_settings'), call('list_search_engines'), call('list_downloads'), call('get_page_zoom')]);
  if (settingsResult.status === 'rejected') throw settingsResult.reason;
  const settings = settingsResult.value;
  const engines = enginesResult.status === 'fulfilled' ? enginesResult.value : [];
  const downloads = downloadsResult.status === 'fulfilled' ? downloadsResult.value : [];
  const initialZoom = zoomResult.status === 'fulfilled' ? zoomResult.value : 100;
  const initialSectionErrors = {
    search: enginesResult.status === 'rejected',
    downloads: downloadsResult.status === 'rejected',
    zoom: zoomResult.status === 'rejected',
  };
  const sectionError = (key) => initialSectionErrors[key] ? `<p class="settings-inline-error" role="status">${tr('Bu bölüm yüklenemedi.','This section could not be loaded.')}</p>` : '';
  const pageSettings = { ...settings, recordingPaused: settings.recordingPaused === true };
  const row = (key, title, description, control) => `<div class="settings-row-card" data-category="${settingsCategoryForKey(key)}" data-setting-search="${esc(`${title} ${description}`)}"><div class="settings-row-copy"><strong>${title}</strong>${description ? `<small>${description}</small>` : ''}</div><div class="settings-row-control">${control}</div></div>`;
  const checkbox = (key, title, description) => row(key,title,description,`<input type="checkbox" data-setting="${key}" ${pageSettings[key] ? 'checked' : ''}>`);
  const action = (key,title,description,buttonLabel) => row(key,title,description,`<button class="button" data-settings-action="${key}">${buttonLabel}</button>`);
  const enginesHtml = engines.map((engine) => `<option value="${esc(engine.id)}" ${engine.id===settings.searchEngine?'selected':''}>${esc(engine.name)}</option>`).join('');
  const theme = row('theme',tr('Tema','Theme'),tr('Arayüzün açık, koyu veya sistem temasını kullanmasını seçin.','Choose light, dark, or system appearance.'),`<select id="theme"><option value="system" ${settings.theme==='system'?'selected':''}>${tr('Sistem','System')}</option><option value="light" ${settings.theme==='light'?'selected':''}>${tr('Açık','Light')}</option><option value="dark" ${settings.theme==='dark'?'selected':''}>${tr('Koyu','Dark')}</option></select>`);
  const language = row('language',tr('Arayüz dili','Interface language'),tr('Menü ve iç sayfaların dili.','Language for menus and internal pages.'),`<select id="language"><option value="tr" ${settings.language==='tr'?'selected':''}>Türkçe</option><option value="en" ${settings.language==='en'?'selected':''}>English</option></select>`);
  const zoom = row('pageZoom',tr('Sayfa yakınlaştırma','Page zoom'),tr('Etkin sayfanın görünüm boyutu.','Zoom for the active page.'),`<div class="zoom-control"><button class="button" data-zoom="out" aria-label="${tr('Uzaklaştır','Zoom out')}">−</button><button class="button zoom-value" data-zoom="reset" title="${tr('Varsayılana sıfırla','Reset to default')}">${initialZoom}%</button><button class="button" data-zoom="in" aria-label="${tr('Yakınlaştır','Zoom in')}">+</button></div>`);
  const accentPresets = ['#4849f5','#2563eb','#7c3aed','#059669','#ea580c','#db2777','#0891b2','#64748b'];
  const currentAccent = typeof settings.accentColor === 'string' && /^#[0-9a-fA-F]{6}$/.test(settings.accentColor) ? settings.accentColor : accentPresets[0];
  document.documentElement.style.setProperty('--accent', currentAccent);
  const accent = row('accentColor',tr('Vurgu rengi','Accent color'),tr('Düğmelerde, sekme çizgisinde ve odak halkalarında kullanılır.','Used for buttons, the tab underline, and focus rings.'),`<div class="accent-swatches">${accentPresets.map((color)=>`<button class="accent-swatch${color===currentAccent?' selected':''}" type="button" data-accent="${color}" style="background:${color}" aria-label="${color}" aria-pressed="${color===currentAccent}"></button>`).join('')}</div>`);
  const bookmarksBar = row('bookmarkBarMode',tr('Yer imleri çubuğu','Bookmarks bar'),tr('Adres çubuğunun altında görünen yer imlerini seçin.','Choose when the bookmarks bar under the address bar is shown.'),`<select id="bookmarkBarMode"><option value="always" ${settings.bookmarkBarMode==='always'?'selected':''}>${tr('Her zaman göster','Always show')}</option><option value="newtab" ${settings.bookmarkBarMode==='newtab'?'selected':''}>${tr('Yalnızca yeni sekmede','Show only on New Tab')}</option><option value="never" ${settings.bookmarkBarMode==='never'?'selected':''}>${tr('Hiçbir zaman gösterme','Never show')}</option></select>`);
  const appearanceContent = theme + bookmarksBar + accent + language + zoom + sectionError('zoom');
  const startupContent = `<div class="settings-row-card" data-category="startup" data-setting-search="${esc(tr('Başlangıçta açılacak sayfa Son sekmeler Başlatıcı','Startup page Previous tabs Launcher'))}"><div class="settings-row-copy"><strong>${tr('Başlangıçta açılacak sayfa','Page to open at startup')}</strong><small>${tr('Başlatıcı veya son açık sekmeler.','Launcher or previously open tabs.')}</small></div><div class="settings-row-control startup-choice"><label><input type="radio" name="restoreLastTabs" value="false" ${settings.restoreLastTabs?'':'checked'}>${tr('Başlatıcı','Launcher')}</label><label><input type="radio" name="restoreLastTabs" value="true" ${settings.restoreLastTabs?'checked':''}>${tr('Son sekmeler','Previous tabs')}</label></div></div>`;
  const searchContent = row('searchEngine',tr('Arama motoru','Search engine'),tr('Adres çubuğundan yapılan aramalarda kullanılır.','Used for address bar searches.'),`<select id="engine">${enginesHtml}</select>`) + sectionError('search') + `<div class="settings-row-card settings-engine-add" data-category="search-settings" data-setting-search="${esc(tr('Arama motoru ekle Adres sorgu','Add search engine URL query'))}"><div class="settings-row-copy"><strong>${tr('Arama motoru ekle','Add search engine')}</strong><small>${tr('HTTPS adresinde {query} yer tutucusunu kullanın.','Use the {query} placeholder in an HTTPS URL.')}</small></div><div class="settings-engine-fields"><input type="text" id="engineName" placeholder="${tr('Ad','Name')}"><input type="text" id="engineTemplate" placeholder="https://example.com/search?q={query}" aria-label="${tr('Arama adresi','Search URL')}"><button class="button" id="addEngine">${tr('Ekle','Add')}</button></div></div><div id="customEngineList">${engines.filter((engine)=>!engine.builtIn).map((engine)=>`<div class="settings-row-card" data-category="search-settings" data-setting-search="${esc(`${engine.name} ${engine.template}`)}"><div class="settings-row-copy"><strong>${esc(engine.name)}</strong><small>${esc(engine.template)}</small></div><button class="icon" data-remove-engine="${esc(engine.id)}" title="${tr('Sil','Remove')}">×</button></div>`).join('')}</div>`;
  const manualLocationCard = `<div class="settings-row-card settings-location-card" data-category="privacy" data-setting-search="${esc(tr('Manuel konum enlem boylam doğruluk geolocation Manual location latitude longitude accuracy'))}"><div class="settings-row-copy"><strong>${tr('Manuel konum (isteğe bağlı)','Manual location (optional)')}</strong><small>${tr('Açık kaynak sürümde Google konum anahtarı gömülü değildir. Yalnızca Konum izni "İzin ver" olan güvenli sitelere yerel koordinat verir.','Open-source builds do not embed a Google location key. Shares local coordinates only with secure sites allowed to use Location.')}</small></div><div class="settings-location-controls"><label class="settings-location-toggle"><input id="manualLocationEnabled" type="checkbox" ${settings.manualLocationEnabled?'checked':''}><span>${tr('Manuel konumu kullan','Use manual location')}</span></label><div class="settings-location-fields"><input id="manualLocationLatitude" type="number" step="any" min="-90" max="90" placeholder="${tr('Enlem (-90..90)','Latitude (-90..90)')}" aria-label="${tr('Enlem','Latitude')}" value="${settings.manualLocationLatitude ?? ''}"><input id="manualLocationLongitude" type="number" step="any" min="-180" max="180" placeholder="${tr('Boylam (-180..180)','Longitude (-180..180)')}" aria-label="${tr('Boylam','Longitude')}" value="${settings.manualLocationLongitude ?? ''}"><input id="manualLocationAccuracy" type="number" step="1" min="1" max="100000" placeholder="${tr('Doğruluk (m)','Accuracy (m)')}" aria-label="${tr('Doğruluk (metre)','Accuracy (meters)')}" value="${settings.manualLocationAccuracy ?? 100}"><input id="manualLocationLabel" type="text" maxlength="80" placeholder="${tr('Etiket / şehir (isteğe bağlı)','Label / city (optional)')}" aria-label="${tr('Konum etiketi','Location label')}" value="${esc(settings.manualLocationLabel || '')}"></div><div class="settings-location-actions"><button class="button" id="saveManualLocation" type="button">${tr('Kaydet','Save')}</button><button class="button" id="clearManualLocation" type="button">${tr('Temizle','Clear')}</button><span class="settings-status" id="manualLocationStatus" role="status" aria-live="polite"></span></div></div></div>`;
  const clearBrowsingDataCard = `<div class="settings-row-card settings-clear-data-card" data-category="privacy" data-setting-search="${esc(tr('Göz atma verilerini temizle Çerezler oturumlar Önbellek Geçmiş Clear browsing data cookies cache history','Clear browsing data cookies sessions cache history'))}"><div class="settings-row-copy"><strong>${tr('Göz atma verilerini temizle','Clear browsing data')}</strong><small>${tr('Yer imleri, kayıtlı parolalar ve ayarlarınız korunur. Çerez temizlendiğinde yalnızca açık web sekmeleri yenilenir.','Bookmarks, saved passwords, and settings are kept. Clearing cookies only reloads open web tabs.')}</small></div><div class="settings-clear-data-controls"><div class="settings-clear-data-checks"><label><input id="clearBrowsingCookies" type="checkbox" checked><span>${tr('Çerezler ve site oturumları','Cookies and site sessions')}</span></label><label><input id="clearBrowsingCache" type="checkbox" checked><span>${tr('Önbellek','Cache')}</span></label><label><input id="clearBrowsingHistory" type="checkbox" checked><span>${tr('Gezinme geçmişi','Browsing history')}</span></label></div><div class="settings-clear-data-actions"><button class="button" id="clearBrowsingDataBtn" type="button">${tr('Seçilenleri temizle','Clear selected')}</button><span class="settings-status" id="clearBrowsingStatus" role="status" aria-live="polite"></span></div></div></div>`;
  const webauthnRow = checkbox('webauthnEnabled',tr('Güvenlik anahtarı ve geçiş anahtarı (WebAuthn)','Security keys and passkeys (WebAuthn)'),tr('Kapalıyken siteler Windows Güvenliği veya geçiş anahtarı penceresi açamaz; şifre veya QR kod girişine geçer.','When off, sites cannot open OS security key or passkey prompts and fall back to password or QR sign-in.'));
  const privacyContent = action('siteSettings',tr('Site ayarları','Site settings'),tr('İzinleri, çerezleri ve site istisnalarını yönetin.','Manage permissions, cookies, and site exceptions.'),tr('Aç','Open')) + webauthnRow + manualLocationCard + checkbox('clearDataOnClose',tr('Kapanışta verileri temizle','Clear data on close'),tr('Çerezler, önbellek ve oturum verileri.','Cookies, cache, and session data.')) + row('recordingPaused',tr('Geçmiş ve yeni kayıtları durdur','Pause history and new saves'),settings.recordingPaused?tr('Duraklatıldı','Paused'):tr('Geçmiş kaydı açık.','History recording is on.'),`<input id="recordingPause" type="checkbox" ${settings.recordingPaused?'checked':''}>`) + checkbox('adBlockEnabled',tr('Reklamları gizle','Hide ads'),tr('Yerel filtre listesi kullanılır.','Uses the local filter list.')) + action('history',tr('Geçmiş','History'),tr('Bu cihazda saklanan gezinme geçmişini açın.','Open browsing history stored on this device.'),tr('Geçmişi aç','Open history')) + clearBrowsingDataCard + action('clearAll',tr('Tüm yerel verileri sıfırla','Reset all local data'),tr('Bu cihazdaki yer imleri, parolalar, geçmiş ve ayarların tamamını siler.','Deletes all bookmarks, saved passwords, history, and settings on this device.'),tr('Tümünü sıfırla','Reset all'));
  const passwordsContent = action('passwordManager',tr('Parola kasası','Password manager'),tr('Kayıtlı girişleri cihazınızda yönetin.','Manage saved sign-ins on this device.'),tr('Parolaları aç','Open passwords'));
  const downloadsContent = action('downloads',tr('İndirmeler','Downloads'),tr(`${downloads.length} kayıt bu cihazda tutuluyor.`,`${downloads.length} records are stored on this device.`),tr('İndirmeleri aç','Open downloads')) + sectionError('downloads');
  const neverSites = settings.translationNeverSites?.length ? `<div class="settings-row-card" data-category="translation" data-setting-search="${tr('Bu siteleri çevirme','Sites never translated')}"><div class="settings-row-copy"><strong>${tr('Çevrilmeyecek siteler','Sites never translated')}</strong><small>${settings.translationNeverSites.map(esc).join(', ')}</small></div><div class="settings-never-sites">${settings.translationNeverSites.map(site=>`<button class="icon" data-remove-translation-site="${esc(site)}" title="${tr('Listeden çıkar','Remove from list')}">×</button>`).join('')}</div></div>` : '';
  const translationContent = checkbox('pageTranslationEnabled',tr('Sayfa çevirisini etkinleştir','Enable page translation'),tr('Otomatik çeviri yapmaz; sayfa metni cihazda işlenir.','Does not translate automatically; page text is processed on this device.')) + row('translationTargetLanguage',tr('Çeviri hedef dili','Translation target language'),tr('Sayfa ve seçili metin çevirisinde kullanılır.','Used for page and selected text translation.'),`<select id="translationTargetLanguage"><option value="tr" ${settings.translationTargetLanguage==='tr'?'selected':''}>Türkçe</option><option value="en" ${settings.translationTargetLanguage==='en'?'selected':''}>English</option></select>`) + neverSites;
  const defaultBrowserContent = row('defaultBrowser',tr('Varsayılan tarayıcı','Default browser'),tr('Bagin’in varsayılan tarayıcı olup olmadığını gösterir.','Shows whether Bagin is the default browser.'),`<span id="defaultBrowserStatus">${tr('Durum denetleniyor…','Checking status…')}</span><button class="button" id="defaultBrowserButton">${tr('Varsayılan tarayıcı yap','Make default browser')}</button>`);
  const systemContent = checkbox('checkUpdatesOnStartup',tr('Başlangıçta güncelleme denetle','Check for updates at startup'),tr('Açıksa başlangıçta denetler; indirme ve kurulum için onay ister.','When enabled, checks at startup and asks before downloading or installing.')) + action('checkUpdatesNow',tr('Güncellemeleri denetle','Check for updates'),tr('Yeni sürümü şimdi denetleyin.','Check for a new version now.'),tr('Denetle','Check')) + `<p class="settings-status" id="updateStatus" role="status" aria-live="polite"></p>`;
  const aboutContent = action('about',tr('Bagin Hakkında','About Bagin'),tr('Uygulama sürümü ve açık kaynak bilgileri.','App version and open-source information.'),tr('Hakkında','About')) + action('support',tr('Destek ol','Support'),tr('Bagin destek sayfasını açın.','Open the Bagin support page.'),tr('Destek sayfası','Support page'));
  const groups = [
    { id:'appearance', title:tr('Görünüm','Appearance'), content:appearanceContent },
    { id:'startup', title:tr('Başlangıç ve yeni sekme','Startup and new tab'), content:startupContent },
    { id:'search-settings', title:tr('Arama','Search'), content:searchContent },
    { id:'privacy', title:tr('Gizlilik ve güvenlik','Privacy and security'), content:privacyContent },
    { id:'passwords', title:tr('Parolalar','Passwords'), content:passwordsContent },
    { id:'downloads', title:tr('İndirmeler','Downloads'), content:downloadsContent },
    { id:'translation', title:tr('Diller ve çeviri','Languages and translation'), content:translationContent },
    { id:'default-browser', title:tr('Varsayılan tarayıcı','Default browser'), content:defaultBrowserContent },
    { id:'system-performance', title:tr('Sistem ve performans','System and performance'), content:systemContent },
    { id:'about', title:tr('Bagin Hakkında','About Bagin'), content:aboutContent },
  ];
  const defaultCategory = safeSettingsCategory(initialCategory, groups);
  const sidebar = groups.map(group=>`<a href="#${group.id}" data-category-link="${group.id}">${group.title}</a>`).join('');
  const page = `<div class="settings-page-toolbar"><input class="settings-search" id="settingsSearch" type="search" placeholder="${tr('Ayarlarda ara','Search settings')}" aria-label="${tr('Ayarlarda ara','Search settings')}"></div><div class="settings-page-layout"><nav class="settings-nav" aria-label="${tr('Ayarlar kategorileri','Settings categories')}">${sidebar}</nav><div class="settings-content">${groups.map(group=>`<section class="settings-category-card" id="${group.id}" data-category-card="${group.id}" tabindex="-1"><h2>${group.title}</h2><div class="settings-category-body">${group.content}</div></section>`).join('')}<p id="settingsNoResults" class="empty" hidden>${tr('Eşleşen ayar bulunamadı','No matching settings')}</p></div></div>`;
  shell(tr('Ayarlar','Settings'),tr('Tercihler bu cihazda saklanır','Preferences are stored on this device'),page,'',true);

  const search = document.getElementById('settingsSearch');
  const links = [...document.querySelectorAll('[data-category-link]')];
  const cards = [...document.querySelectorAll('[data-category-card]')];
  let selected = defaultCategory ?? groups[0].id;
  const applyView = () => {
    const needle = normalizeSettingsSearch(search.value).trim();
    let hasAny = false;
    for (const category of groups) {
      const section = cards.find((element)=>element.dataset.categoryCard===category.id);
      const rows = [...section.querySelectorAll('[data-setting-search]')];
      const matches = rows.filter((element)=>!needle || filterSettings([{title:element.dataset.settingSearch}],needle).length>0);
      rows.forEach((element)=>{ element.hidden = Boolean(needle) && !matches.includes(element); });
      const categoryMatches = !needle || matches.length > 0;
      section.hidden = needle ? !categoryMatches : category.id !== selected;
      const link = links.find((element)=>element.dataset.categoryLink===category.id);
      link.hidden = Boolean(needle) && !categoryMatches;
      if (categoryMatches) hasAny = true;
    }
    document.getElementById('settingsNoResults').hidden = !needle || hasAny;
    links.forEach((link)=>link.classList.toggle('active',!needle&&link.dataset.categoryLink===selected));
  };
  const selectCategory = (hash, updateHash = true) => {
    const next = safeSettingsCategory(hash, groups);
    if (!next) return;
    selected = next;
    if (updateHash) {
      const nextUrl = new URL(location.href);
      nextUrl.searchParams.set('category',next);
      history.replaceState(null,'',nextUrl.toString());
      call('settings_hash_changed',{tabId,category:next}).catch((error)=>notice(String(error)));
    }
    applyView();
  };
  links.forEach((link)=>link.addEventListener('click',(event)=>{event.preventDefault();selectCategory(link.hash)}));
  window.addEventListener('hashchange',()=>selectCategory(location.hash,false));
  search.addEventListener('input',applyView);
  applyView();

  document.getElementById('siteSettingsButton')?.addEventListener('click',()=>call('open_panel',{mode:'site-settings',anchor:{left:0,bottom:0,width:0}}));
  document.querySelectorAll('[data-setting]').forEach((element)=>element.addEventListener('change',async()=>{try{await call('update_settings',{[element.dataset.setting]:element.checked})}catch(error){notice(String(error))}}));
  document.getElementById('translationTargetLanguage').addEventListener('change',async(event)=>{try{await call('update_settings',{translationTargetLanguage:event.target.value})}catch(error){notice(String(error))}});
  document.querySelectorAll('[data-remove-translation-site]').forEach((button)=>button.addEventListener('click',async()=>{try{await call('update_settings',{translationNeverSites:settings.translationNeverSites.filter(site=>site!==button.dataset.removeTranslationSite)});location.reload()}catch(error){notice(String(error))}}));
  document.getElementById('recordingPause').addEventListener('change',async(event)=>{try{const updated=await call('set_recording_paused',{paused:event.target.checked});settings.recordingPaused=updated.recordingPaused}catch(error){notice(String(error))}});
  const locToggle = document.getElementById('manualLocationEnabled');
  const locLat = document.getElementById('manualLocationLatitude');
  const locLng = document.getElementById('manualLocationLongitude');
  const locAcc = document.getElementById('manualLocationAccuracy');
  const locLabel = document.getElementById('manualLocationLabel');
  const locStatus = document.getElementById('manualLocationStatus');
  const readManualLocationDraft = () => {
    const latRaw = locLat.value.trim();
    const lngRaw = locLng.value.trim();
    const accRaw = locAcc.value.trim();
    const latitude = latRaw === '' ? null : Number(latRaw);
    const longitude = lngRaw === '' ? null : Number(lngRaw);
    const accuracy = accRaw === '' ? 100 : Number(accRaw);
    if (latitude !== null && (!Number.isFinite(latitude) || latitude < -90 || latitude > 90)) throw new Error(tr('Enlem -90 ile 90 arasında olmalı.','Latitude must be between -90 and 90.'));
    if (longitude !== null && (!Number.isFinite(longitude) || longitude < -180 || longitude > 180)) throw new Error(tr('Boylam -180 ile 180 arasında olmalı.','Longitude must be between -180 and 180.'));
    if (!Number.isFinite(accuracy) || accuracy < 1 || accuracy > 100000) throw new Error(tr('Doğruluk 1 ile 100000 arasında olmalı.','Accuracy must be between 1 and 100000.'));
    if (locToggle.checked && (latitude === null || longitude === null)) throw new Error(tr('Manuel konumu açmak için enlem ve boylam girin.','Enter latitude and longitude to enable manual location.'));
    return { manualLocationEnabled: locToggle.checked, manualLocationLatitude: latitude, manualLocationLongitude: longitude, manualLocationAccuracy: accuracy, manualLocationLabel: locLabel.value.trim().slice(0, 80) };
  };
  locToggle?.addEventListener('change', async () => {
    if (!locToggle.checked) {
      try {
        await call('update_settings', { manualLocationEnabled: false });
        if (locStatus) locStatus.textContent = tr('Manuel konum kapatıldı.','Manual location disabled.');
      } catch (error) { notice(String(error)); }
      return;
    }
    try {
      await call('update_settings', readManualLocationDraft());
      if (locStatus) locStatus.textContent = tr('Manuel konum etkinleştirildi.','Manual location enabled.');
    } catch (error) {
      locToggle.checked = false;
      if (locStatus) locStatus.textContent = error instanceof Error ? error.message : String(error);
    }
  });
  document.getElementById('saveManualLocation')?.addEventListener('click', async () => {
    try {
      await call('update_settings', readManualLocationDraft());
      if (locStatus) locStatus.textContent = tr('Konum ayarları kaydedildi.','Location settings saved.');
    } catch (error) {
      if (locStatus) locStatus.textContent = error instanceof Error ? error.message : String(error);
    }
  });
  document.getElementById('clearManualLocation')?.addEventListener('click', async () => {
    try {
      await call('update_settings', { manualLocationEnabled: false, manualLocationLatitude: null, manualLocationLongitude: null, manualLocationAccuracy: 100, manualLocationLabel: '' });
      locToggle.checked = false; locLat.value = ''; locLng.value = ''; locAcc.value = '100'; locLabel.value = '';
      if (locStatus) locStatus.textContent = tr('Manuel konum temizlendi.','Manual location cleared.');
    } catch (error) { notice(String(error)); }
  });
  document.getElementById('clearBrowsingDataBtn')?.addEventListener('click', async () => {
    const status = document.getElementById('clearBrowsingStatus');
    const cookies = Boolean(document.getElementById('clearBrowsingCookies')?.checked);
    const cache = Boolean(document.getElementById('clearBrowsingCache')?.checked);
    const historyChecked = Boolean(document.getElementById('clearBrowsingHistory')?.checked);
    if (!cookies && !cache && !historyChecked) {
      if (status) status.textContent = tr('Temizlemek için en az bir seçenek işaretleyin.','Select at least one data type to clear.');
      return;
    }
    const btn = document.getElementById('clearBrowsingDataBtn');
    if (btn) btn.disabled = true;
    try {
      const result = await call('clear_browsing_data', { cookies, cache, history: historyChecked });
      const parts = [];
      if (result?.cleared?.cookies) parts.push(tr('çerezler','cookies'));
      if (result?.cleared?.cache) parts.push(tr('önbellek','cache'));
      if (result?.cleared?.history) parts.push(tr('geçmiş','history'));
      const reloaded = Number(result?.reloadedWebTabs) || 0;
      const reloadNote = reloaded > 0 ? tr(` (${reloaded} web sekmesi yenilendi)`, ` (${reloaded} web tabs reloaded)`) : '';
      if (status) status.textContent = tr(`Temizlendi: ${parts.join(', ')}${reloadNote}. Yer imleri ve ayarlar korundu.`, `Cleared: ${parts.join(', ')}${reloadNote}. Bookmarks and settings were kept.`);
    } catch (error) {
      if (status) status.textContent = error instanceof Error ? error.message : String(error);
    } finally {
      if (btn) btn.disabled = false;
    }
  });
  document.querySelectorAll('input[name="restoreLastTabs"]').forEach((element)=>element.addEventListener('change',async()=>{try{await call('update_settings',{restoreLastTabs:element.value==='true'})}catch(error){notice(String(error))}}));
  document.getElementById('engine').addEventListener('change',async(event)=>{try{await call('update_settings',{searchEngine:event.target.value})}catch(error){notice(String(error))}});
  const reopen = async()=>location.reload();
  document.getElementById('addEngine').addEventListener('click',async()=>{const name=document.getElementById('engineName').value.trim();const template=document.getElementById('engineTemplate').value.trim();if(!name||!template.includes('{query}'))return notice(tr('Ad ve {query} içeren adres gerekli.','Name and a URL containing {query} are required.'));try{await call('add_search_engine',{name,template});await reopen()}catch(error){notice(String(error))}});
  document.querySelectorAll('[data-remove-engine]').forEach((button)=>button.addEventListener('click',async()=>{try{await call('remove_search_engine',{id:button.dataset.removeEngine});await reopen()}catch(error){notice(String(error))}}));
  document.getElementById('language').addEventListener('change',async(event)=>{try{await call('update_settings',{language:event.target.value});location.reload()}catch(error){notice(String(error))}});
  document.getElementById('theme').addEventListener('change',async(event)=>{try{const updated=await call('update_settings',{theme:event.target.value});setTheme(updated.theme)}catch(error){notice(String(error))}});
  document.getElementById('bookmarkBarMode').addEventListener('change',async(event)=>{try{await call('update_settings',{bookmarkBarMode:event.target.value})}catch(error){notice(String(error))}});
  document.querySelectorAll('[data-accent]').forEach((button)=>button.addEventListener('click',async()=>{try{await call('update_settings',{accentColor:button.dataset.accent});document.documentElement.style.setProperty('--accent',button.dataset.accent);document.querySelectorAll('[data-accent]').forEach((swatch)=>{const on=swatch.dataset.accent===button.dataset.accent;swatch.classList.toggle('selected',on);swatch.setAttribute('aria-pressed',String(on))})}catch(error){notice(String(error))}}));
  const refreshDefaultBrowser = async()=>{const isDefault=await call('is_default_browser');const status=document.getElementById('defaultBrowserStatus');const button=document.getElementById('defaultBrowserButton');status.textContent=isDefault?tr('Bagin varsayılan tarayıcınız','Bagin is your default browser'):platform==='win32'?tr('Windows varsayılan uygulamalarından Bagin’i seçin.','Choose Bagin in Windows default apps.'):tr('İşletim sistemi tercihi gerekebilir','You may need to confirm in system settings');button.disabled=Boolean(isDefault)};
  refreshDefaultBrowser().catch(()=>{});
  document.getElementById('defaultBrowserButton').addEventListener('click',async()=>{try{await call('set_default_browser');await refreshDefaultBrowser()}catch(error){notice(String(error))}});
  document.querySelectorAll('[data-zoom]').forEach((button)=>button.addEventListener('click',async()=>{try{const mode=button.dataset.zoom;const value=mode==='reset'?await call('reset_page_zoom'):await call('adjust_page_zoom',{direction:mode==='in'?1:-1});document.querySelector('.zoom-value').textContent=`${value}%`}catch(error){notice(String(error))}}));
  document.querySelectorAll('[data-settings-action]').forEach((button)=>button.addEventListener('click',async()=>{const action=button.dataset.settingsAction;try{if(action==='siteSettings')await call('open_panel',{mode:'site-settings',anchor:{left:0,bottom:0,width:0}});else if(action==='history')await call('open_internal_page',{page:'history'});else if(action==='passwordManager')await call('open_internal_page',{page:'passwords'});else if(action==='downloads')await call('open_internal_page',{page:'downloads'});else if(action==='defaultBrowser')await call('set_default_browser');else if(action==='about')await call('open_internal_page',{page:'about'});else if(action==='support')await call('open_internal_page',{page:'support'});else if(action==='checkUpdatesNow')await call('check_updates');else if(action==='clearAll'&&await call('clear_all_data'))location.reload()}catch(error){notice(String(error))}}));
  window.bagini.listen('update-status',(event)=>{const status=document.getElementById('updateStatus');if(status)status.textContent=event.payload.message??event.payload.version??event.payload.state});
}
