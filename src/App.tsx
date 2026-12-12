import { useCallback, useEffect, useMemo, useRef, useState, type ChangeEvent, type FormEvent, type MouseEvent as ReactMouseEvent } from 'react';
import { copyTextToClipboard, invoke, listen, type UnlistenFn } from './lib/desktop';
import logo from './assets/bagin-logo.png';
import { Icon } from './components/Icon';

type Tab = { id: string; title: string; url: string; favicon?: string };
type Settings = {
  searchEngine: string;
  recordingPaused: boolean;
  clearDataOnClose: boolean;
  adBlockEnabled: boolean;
  checkUpdatesOnStartup: boolean;
  restoreLastTabs: boolean;
  setupComplete: boolean;
  language: 'tr' | 'en';
};
type Bookmark = { id: number; title: string; url: string; folder: string | null; createdAt: string };
type BookmarkFolder = { id: number; name: string; parentId: number | null };
type AddressSuggestion = { title: string; url: string; source: 'bookmark' | 'history' };
type SearchEngine = { id: string; name: string; template: string; builtIn: boolean };
type PasswordEntry = { id: number; name: string; url: string; username: string };
type DownloadEntry = { id: number; url: string; path: string; fileName: string; status: string; startedAt: string; finishedAt: string | null };
type TabSnapshot = { tabs: Tab[]; activeId: string | null };
type Popover = 'bookmarks' | 'settings' | 'screenshots' | null;
type ScreenshotMode = 'tab' | 'window' | 'area' | 'screen';

const defaults: Settings = {
  searchEngine: 'duckduckgo',
  recordingPaused: false,
  clearDataOnClose: true,
  adBlockEnabled: true,
  checkUpdatesOnStartup: false,
  restoreLastTabs: false,
  setupComplete: false,
  language: 'tr',
};

const translations = {
  tr: {
    tabs: 'Sekmeler', newTab: 'Yeni sekme', closeTab: 'Sekmeyi kapat', back: 'Geri', forward: 'İleri', reload: 'Yenile', copyAddress: 'Adres bağlantısını kopyala', copiedAddress: 'Adres panoya kopyalandı.', credentialSaved: 'Giriş bilgisi parola kasasına kaydedildi.',
    minimizeWindow: 'Küçült', maximizeWindow: 'Büyüt', closeWindow: 'Pencereyi kapat',
    historyView: 'Geçmiş', clearHistory: 'Geçmişi temizle', searchHistory: 'Geçmişte ara', noHistory: 'Kayıtlı gezinme yok.', deleteHistory: 'Geçmiş kaydını sil', newWindow: 'Yeni pencere', printPage: 'Sayfayı yazdır',
    about: 'Hakkında', donate: 'Destek Ol', privacyPromise: 'Bagin, tarama verilerini cihazında tutar. Telemetri veya bulut eşitlemesi kullanmaz.',
    adBlock: 'Reklamları Gizle', adBlockHint: 'Bilinen reklam ve takip alan adlarını engeller', screenshot: 'Ekran Görüntüsü Al', screenshotTab: 'Geçerli Sekme', screenshotWindow: 'Pencere', screenshotArea: 'Seçili Alan', screenshotScreen: 'Tam Sayfa (kaydırma dahil)', savePng: 'Dosyaya Kaydet (PNG)', copyClipboard: 'Panoya Kopyala', closePreview: 'Kapat', savedScreenshot: 'Ekran görüntüsü kaydedildi.', copiedScreenshot: 'Ekran görüntüsü panoya kopyalandı.',
    address: 'Adres veya ara', bookmark: 'Yer imi ekle', bookmarks: 'Yer imleri', settings: 'Gizlilik ve ayarlar', downloads: 'İndirilenler',
    bookmarkCount: 'kayıt', localOnly: 'Bu cihazda saklanır', save: 'Kaydet', importHtml: 'HTML içe aktar', searchBookmarks: 'Yer imlerinde ara', emptyBookmarks: 'Henüz yer imi yok.',
    privacy: 'Gizlilik', settingsLocal: 'Ayarlar bu cihazda saklanır', clearClose: 'Kapanışta verileri temizle', clearCloseHint: 'Çerezler, önbellek ve oturum verileri', pauseRecording: 'Geçmiş ve yeni kayıtları durdur', pauseRecordingHint: 'Açık site oturumları etkilenmez. Bu mod açılışta kapalıdır.', pausedNotice: 'Geçmiş ve parola kaydı duraklatıldı.', searchEngine: 'Arama motoru', searchEngineHint: 'Arama terimleri seçilen sağlayıcıya gönderilir', language: 'Arayüz dili',
    clearLocal: 'Yerel verileri ve yer imlerini sil', clearAll: 'Tüm Verileri Temizle', customEngine: 'Arama motoru ekle', engineName: 'Ad', engineTemplate: 'HTTPS adresi ({query})', add: 'Ekle', remove: 'Sil',
    importPasswords: 'Parola CSV içe aktar', savedPasswords: 'Kayıtlı parolalar', noPasswords: 'Henüz parola aktarılmadı.', reveal: 'Göster', hide: 'Gizle', fillPassword: 'Etkin sayfada doldur', passwordFilled: 'Parola etkin sayfaya dolduruldu.', passwordNotFilled: 'Etkin sayfada uygun parola alanı bulunamadı.', passwordLocal: 'Parolalar işletim sistemi kasasında saklanır.',
    downloadTitle: 'İndirilenler', clearFinished: 'Tamamlananları temizle', downloading: 'İndiriliyor', completed: 'Tamamlandı', failed: 'Başarısız', noDownloads: 'Henüz indirme yok.',
    welcome: 'Bir adres yazın veya arayın.', focusAddress: 'Adres çubuğuna git', saved: 'Yer imi kaydedildi', importedBookmarks: 'yer imi içe aktarıldı', importedPasswords: 'parola güvenli kasaya aktarıldı', downloadEmpty: 'İndirilenler temizlendi', startupMode: 'Başlangıçta açılacak sayfa', startWithLauncher: 'Başlatıcı sayfası ile başla', restoreLastTabs: 'Son sekmeler ile başla', restoreLastTabsHint: 'Açık sekmeler ve sıraları kapanışta bu cihazda saklanır', defaultBrowserReady: 'Bagin varsayılan tarayıcınız', makeDefaultBrowser: 'Varsayılan tarayıcı yap',
    bookmarkPageTitle: 'Yer imleri', allBookmarks: 'Tüm yer imleri', newFolder: 'Yeni klasör', uncategorized: 'Sınıflandırılmamış', open: 'Aç', folder: 'Klasör', removeBookmark: 'Yer imini sil', backToPage: 'Sayfaya dön', noSuggestions: 'Eşleşme bulunamadı', fromBookmark: 'Yer imi', fromHistory: 'Geçmiş', sslInfo: 'Bağlantı güvenliği', secureConnection: 'Güvenli bağlantı', certificateSubject: 'Sertifika sahibi', certificateIssuer: 'Veren kuruluş', certificateValid: 'Geçerlilik', certificateFingerprint: 'SHA-256 parmak izi', certificateNames: 'Alan adları', certificateProtocol: 'Bağlantı protokolü', certificateCipher: 'Şifreleme', certificateTrusted: 'Sertifika geçerli ve güvenilir', certificateUntrusted: 'Sertifika doğrulaması başarısız', clipboardCut: 'Kes', clipboardCopy: 'Kopyala', clipboardPaste: 'Yapıştır', selectAll: 'Tümünü seç',
    setupTitle: 'Bagin’i kişiselleştirin', setupIntro: 'Tercihleriniz yalnızca bu cihazda saklanır. İstediğiniz zaman ayarlardan değiştirebilirsiniz.', defaultBrowserChoice: 'Bagin’ı varsayılan tarayıcı yap', defaultBrowserHint: 'İşletim sisteminin varsayılan uygulama ekranı açılır; son onayı siz verirsiniz.', checkUpdatesChoice: 'Başlangıçta güncellemeleri denetle', checkUpdatesHint: 'Güncelleme denetimi yalnızca bu seçenek açıksa yapılır.', startUsing: 'Bagin’ı kullanmaya başla',
  },
  en: {
    tabs: 'Tabs', newTab: 'New tab', closeTab: 'Close tab', back: 'Back', forward: 'Forward', reload: 'Reload', copyAddress: 'Copy page address', copiedAddress: 'Address copied to clipboard.', credentialSaved: 'Sign-in saved in the password vault.',
    minimizeWindow: 'Minimize', maximizeWindow: 'Maximize', closeWindow: 'Close window',
    historyView: 'History', clearHistory: 'Clear history', searchHistory: 'Search history', noHistory: 'No history entries.', deleteHistory: 'Delete history entry', newWindow: 'New window', printPage: 'Print page',
    about: 'About', donate: 'Donate', privacyPromise: 'Bagin keeps browsing data on your device. It does not use telemetry or cloud sync.',
    adBlock: 'Hide ads', adBlockHint: 'Blocks known advertising and tracking domains', screenshot: 'Take screenshot', screenshotTab: 'Current tab', screenshotWindow: 'Window', screenshotArea: 'Selected area', screenshotScreen: 'Full page (including scroll)', savePng: 'Save as PNG', copyClipboard: 'Copy to clipboard', closePreview: 'Close', savedScreenshot: 'Screenshot saved.', copiedScreenshot: 'Screenshot copied to clipboard.',
    address: 'Search or enter address', bookmark: 'Bookmark this page', bookmarks: 'Bookmarks', settings: 'Privacy and settings', downloads: 'Downloads',
    bookmarkCount: 'items', localOnly: 'Stored on this device', save: 'Save', importHtml: 'Import HTML', searchBookmarks: 'Search bookmarks', emptyBookmarks: 'No bookmarks yet.',
    privacy: 'Privacy', settingsLocal: 'Settings are stored on this device', clearClose: 'Clear data on close', clearCloseHint: 'Cookies, cache and session data', pauseRecording: 'Pause history and new saves', pauseRecordingHint: 'Open site sessions stay active. This mode turns off when Bagin closes.', pausedNotice: 'History and password saving are paused.', searchEngine: 'Search engine', searchEngineHint: 'Search terms go to the selected provider', language: 'Interface language',
    clearLocal: 'Clear local data and bookmarks', clearAll: 'Clear all data', customEngine: 'Add search engine', engineName: 'Name', engineTemplate: 'HTTPS URL ({query})', add: 'Add', remove: 'Remove',
    importPasswords: 'Import password CSV', savedPasswords: 'Saved passwords', noPasswords: 'No passwords imported yet.', reveal: 'Show', hide: 'Hide', fillPassword: 'Fill active page', passwordFilled: 'Password filled into the active page.', passwordNotFilled: 'No suitable password field found on the active page.', passwordLocal: 'Passwords are stored in the operating system keychain.',
    downloadTitle: 'Downloads', clearFinished: 'Clear completed', downloading: 'Downloading', completed: 'Completed', failed: 'Failed', noDownloads: 'No downloads yet.',
    welcome: 'Enter an address or search.', focusAddress: 'Go to address bar', saved: 'Bookmark saved', importedBookmarks: 'bookmarks imported', importedPasswords: 'passwords imported into secure storage', downloadEmpty: 'Downloads cleared', startupMode: 'Page to open at startup', startWithLauncher: 'Start with launcher page', restoreLastTabs: 'Start with previous tabs', restoreLastTabsHint: 'Open tabs and their order are saved on this device when you close Bagin', defaultBrowserReady: 'Bagin is your default browser', makeDefaultBrowser: 'Make default browser',
    bookmarkPageTitle: 'Bookmarks', allBookmarks: 'All bookmarks', newFolder: 'New folder', uncategorized: 'Unfiled', open: 'Open', folder: 'Folder', removeBookmark: 'Remove bookmark', backToPage: 'Return to page', noSuggestions: 'No matches found', fromBookmark: 'Bookmark', fromHistory: 'History', sslInfo: 'Connection security', secureConnection: 'Secure connection', certificateSubject: 'Certificate subject', certificateIssuer: 'Issued by', certificateValid: 'Validity', certificateFingerprint: 'SHA-256 fingerprint', certificateNames: 'Names', certificateProtocol: 'Connection protocol', certificateCipher: 'Encryption', certificateTrusted: 'Certificate is valid and trusted', certificateUntrusted: 'Certificate validation failed', clipboardCut: 'Cut', clipboardCopy: 'Copy', clipboardPaste: 'Paste', selectAll: 'Select all',
    setupTitle: 'Set up Bagin', setupIntro: 'Your choices stay on this device. You can change them later in Settings.', defaultBrowserChoice: 'Make Bagin the default browser', defaultBrowserHint: 'Your operating system settings will open so you can confirm the default app.', checkUpdatesChoice: 'Check for updates on startup', checkUpdatesHint: 'Updates are checked only when this option is enabled.', startUsing: 'Start using Bagin',
  },
} as const;

type TextKey = keyof typeof translations.tr;
const tr = (language: Settings['language'], key: TextKey) => translations[language][key];
const addressDisplay = (value: string) => value.startsWith('bagini://') || value.startsWith('file:') ? '' : value;

function parseBookmarkHtml(content: string) {
  const doc = new DOMParser().parseFromString(content, 'text/html');
  return Array.from(doc.querySelectorAll<HTMLAnchorElement>('a[href]')).map((anchor) => {
    const folders: string[] = [];
    let dl = anchor.closest('dl');
    while (dl) {
      const parentDt = dl.parentElement?.closest('dt');
      const heading = parentDt && Array.from(parentDt.children).find((child) => child.tagName === 'H3');
      if (heading?.textContent?.trim()) folders.unshift(heading.textContent.trim());
      dl = parentDt?.parentElement?.closest('dl') ?? null;
    }
    return { title: anchor.textContent?.trim() || anchor.href, url: anchor.href, folder: folders.join(' / ') || null };
  }).filter((item) => /^https?:/i.test(item.url));
}

function parseCsv(content: string) {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  const source = content.replace(/^\uFEFF/, '');
  for (let i = 0; i < source.length; i++) {
    const char = source[i];
    if (char === '"') {
      if (quoted && source[i + 1] === '"') { cell += '"'; i++; }
      else quoted = !quoted;
    } else if (char === ',' && !quoted) { row.push(cell); cell = ''; }
    else if ((char === '\n' || char === '\r') && !quoted) {
      if (char === '\r' && source[i + 1] === '\n') i++;
      row.push(cell); rows.push(row); row = []; cell = '';
    } else cell += char;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  if (!rows.length) return [];
  const headers = rows.shift()!.map((item) => item.trim().toLowerCase());
  const column = (...names: string[]) => headers.findIndex((header) => names.includes(header));
  const urlIndex = column('url', 'website', 'hostname');
  const usernameIndex = column('username', 'user name', 'login');
  const passwordIndex = column('password');
  const nameIndex = column('name', 'title');
  if (urlIndex < 0 || usernameIndex < 0 || passwordIndex < 0) throw new Error('CSV must contain url, username and password columns.');
  return rows.map((values) => ({
    url: values[urlIndex] || '', username: values[usernameIndex] || '', password: values[passwordIndex] || '',
    name: nameIndex >= 0 ? values[nameIndex] : undefined,
  })).filter((item) => item.url && item.username && item.password);
}

function displayTitle(tab: Tab) {
  if (tab.title?.trim()) return tab.title.trim();
  try {
    return new URL(tab.url).hostname.replace(/^www\./, '') || 'Yeni sekme';
  } catch {
    return tab.title || 'Yeni sekme';
  }
}

function App() {
  const [tabs, setTabs] = useState<Tab[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [url, setUrl] = useState('');
  const [settings, setSettings] = useState<Settings>(defaults);
  const [settingsLoaded, setSettingsLoaded] = useState(false);
  const [defaultBrowserStatus, setDefaultBrowserStatus] = useState(false);
  const [setupLanguage, setSetupLanguage] = useState<Settings['language']>('tr');
  const [setupClearData, setSetupClearData] = useState(true);
  const [setupAdBlock, setSetupAdBlock] = useState(true);
  const [setupUpdates, setSetupUpdates] = useState(false);
  const [setupDefaultBrowser, setSetupDefaultBrowser] = useState(false);
  const [setupSearchEngine, setSetupSearchEngine] = useState('duckduckgo');
  const [bookmarks, setBookmarks] = useState<Bookmark[]>([]);
  const [bookmarkFolders, setBookmarkFolders] = useState<BookmarkFolder[]>([]);
  const [bookmarkPage, setBookmarkPage] = useState(false);
  const [bookmarkPageSearch, setBookmarkPageSearch] = useState('');
  const [selectedBookmarkFolder, setSelectedBookmarkFolder] = useState<string | null>(null);
  const [addressSuggestions, setAddressSuggestions] = useState<AddressSuggestion[]>([]);
  const [addressSuggestionsOpen, setAddressSuggestionsOpen] = useState(false);
  const [selectedSuggestion, setSelectedSuggestion] = useState(-1);
  const [engines, setEngines] = useState<SearchEngine[]>([]);
  const [passwords, setPasswords] = useState<PasswordEntry[]>([]);
  const [downloads, setDownloads] = useState<DownloadEntry[]>([]);
  const [visiblePassword, setVisiblePassword] = useState<{ id: number; value: string } | null>(null);
  const [engineName, setEngineName] = useState('');
  const [engineTemplate, setEngineTemplate] = useState('https://example.com/search?q={query}');
  const [bookmarkSearch, setBookmarkSearch] = useState('');
  const [popover, setPopover] = useState<Popover>(null);
  const [capturePreview, setCapturePreview] = useState<string | null>(null);
  const [downloadsExpanded, setDownloadsExpanded] = useState(false);
  const [notice, setNotice] = useState('');
  const [draggingTab, setDraggingTab] = useState<string | null>(null);
  const closeCapturePreview = useCallback(() => {
    setCapturePreview(null);
    void invoke('set_capture_preview', { visible: false }).catch((error) => setNotice(String(error)));
  }, []);
  const inputRef = useRef<HTMLInputElement>(null);
  const addressAreaRef = useRef<HTMLDivElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);
  const bookmarkImportRef = useRef<HTMLInputElement>(null);
  const passwordImportRef = useRef<HTMLInputElement>(null);
  const activeTab = useMemo(() => tabs.find((tab) => tab.id === activeId) ?? null, [tabs, activeId]);

  const applySnapshot = useCallback((snapshot: TabSnapshot) => {
    setTabs(snapshot.tabs);
    setActiveId(snapshot.activeId);
    const active = snapshot.tabs.find((tab) => tab.id === snapshot.activeId);
    if (active) setUrl(addressDisplay(active.url));
    else if (!snapshot.tabs.length) setUrl('');
  }, []);

  const refreshTabs = useCallback(async () => {
    const snapshot = await invoke<TabSnapshot>('list_tabs');
    applySnapshot(snapshot);
  }, [applySnapshot]);

  const refreshBookmarks = useCallback(async (search = '') => {
    const result = await invoke<Bookmark[]>('list_bookmarks', { search: search || null });
    setBookmarks(result);
  }, []);
  const refreshBookmarkFolders = useCallback(async () => {
    setBookmarkFolders(await invoke<BookmarkFolder[]>('list_bookmark_folders'));
  }, []);

  const refreshEngines = useCallback(async () => {
    const available = await invoke<SearchEngine[]>('list_search_engines');
    setEngines(available);
    return available;
  }, []);
  const refreshPasswords = useCallback(async () => {
    const entries = await invoke<PasswordEntry[]>('list_passwords');
    setPasswords(entries);
    return entries;
  }, []);
  const refreshDownloads = useCallback(async () => {
    const entries = await invoke<DownloadEntry[]>('list_downloads');
    setDownloads(entries);
    return entries;
  }, []);

  useEffect(() => {
    let disposed = false;
    let unlisten: UnlistenFn | undefined;
    let unlistenNewTab: UnlistenFn | undefined;
    let unlistenDownloads: UnlistenFn | undefined;
    let unlistenOpenHistory: UnlistenFn | undefined;
    let unlistenAddressFocus: UnlistenFn | undefined;
    void Promise.all([
      invoke<TabSnapshot>('list_tabs'),
      invoke<Settings>('get_settings'),
      invoke<SearchEngine[]>('list_search_engines'),
      invoke<DownloadEntry[]>('list_downloads'),
      listen<TabSnapshot>('tabs-changed', (event) => applySnapshot(event.payload)),
      listen<string>('open-link-new-tab', (event) => {
        void invoke<Tab>('create_tab', { input: event.payload })
          .then(() => refreshTabs())
          .catch((error) => setNotice(String(error)));
      }),
      listen<DownloadEntry[]>('downloads-changed', (event) => setDownloads(event.payload)),
      listen<null>('open-history', () => { void invoke('open_history'); }),
      listen<{ select: boolean }>('focus-address-bar', (event) => {
        requestAnimationFrame(() => {
          inputRef.current?.focus();
          if (event.payload.select) inputRef.current?.select();
        });
      }),
    ]).then(([snapshot, loadedSettings, loadedEngines, loadedDownloads, stop, stopNewTab, stopDownloads, stopOpenHistory, stopAddressFocus]) => {
      if (disposed) {
        stop();
        stopNewTab();
        stopDownloads();
        stopOpenHistory();
        stopAddressFocus();
        return;
      }
      unlisten = stop;
      unlistenNewTab = stopNewTab;
      unlistenDownloads = stopDownloads;
      unlistenOpenHistory = stopOpenHistory;
      unlistenAddressFocus = stopAddressFocus;
      applySnapshot(snapshot);
      setSettings(loadedSettings);
      setSettingsLoaded(true);
      setSetupSearchEngine(loadedSettings.searchEngine);
      setEngines(loadedEngines);
      setDownloads(loadedDownloads);
    }).catch((error) => setNotice(String(error)));
    return () => {
      disposed = true;
      unlisten?.();
      unlistenNewTab?.();
      unlistenDownloads?.();
      unlistenOpenHistory?.();
      unlistenAddressFocus?.();
    };
  }, [applySnapshot, refreshTabs]);

  useEffect(() => {
    let stop: UnlistenFn | undefined;
    void listen<{ host: string }>('credential-saved', () => {
      setNotice(tr(settings.language, 'credentialSaved'));
    }).then((unlisten) => { stop = unlisten; }).catch(() => undefined);
    return () => stop?.();
  }, [settings.language]);

  useEffect(() => {
    let stops: UnlistenFn[] = [];
    void Promise.all([
      listen<null>('panel-closed', () => setPopover(null)),
      listen<Settings>('settings-changed', (event) => setSettings(event.payload)),
      listen<null>('address-suggestions-closed', () => { setAddressSuggestionsOpen(false); setAddressSuggestions([]); }),
      listen<string>('screenshot-preview', (event) => {
        setCapturePreview(event.payload);
      }),
      listen<{ state: string; version?: string; percent?: number; message?: string }>('update-status', (event) => {
        const u = event.payload;
        if (u.state === 'available') {
          setNotice(`${settings.language === 'tr' ? 'Yeni sürüm bulundu' : 'Update available'} ${u.version}`);
          if (window.confirm(`${settings.language === 'tr' ? `Bagin ${u.version} sürümü bulundu. Şimdi indirilsin mi?` : `Bagin ${u.version} is available. Download now?`}`)) void invoke('download_update');
        } else if (u.state === 'downloaded') {
          if (window.confirm(settings.language === 'tr' ? `Bagin ${u.version} güncellemesi hazır. Yeniden başlatıp kurulsun mu?` : `Bagin ${u.version} is ready. Restart and install?`)) void invoke('install_update');
          else setNotice(settings.language === 'tr' ? 'Güncelleme uygulamayı kapatınca kurulacak.' : 'The update will install when you restart Bagin.');
        } else if (u.state === 'downloading') setNotice(`${settings.language === 'tr' ? 'Güncelleme indiriliyor' : 'Downloading update'} ${u.percent}%`);
        else if (u.state === 'current') setNotice(settings.language === 'tr' ? 'Bagin güncel.' : 'Bagin is up to date.');
        else if (u.state === 'error') setNotice(`${settings.language === 'tr' ? 'Güncelleme denetlenemedi' : 'Update check failed'}: ${u.message}`);
      }),
    ]).then((items) => { stops = items; });
    return () => stops.forEach((stop) => stop());
  }, [settings.language]);

  useEffect(() => {
    const query = url.trim();
    if (!addressSuggestionsOpen || query.length < 2) {
      setAddressSuggestions([]);
      void invoke('close_address_suggestions').catch(() => undefined);
      return;
    }
    const timer = window.setTimeout(() => {
      void invoke<AddressSuggestion[]>('suggest_addresses', { query }).then((items) => setAddressSuggestions(items)).catch(() => setAddressSuggestions([]));
    }, 100);
    return () => window.clearTimeout(timer);
  }, [url, addressSuggestionsOpen]);

  useEffect(() => {
    if (!addressSuggestionsOpen) {
      void invoke('close_address_suggestions').catch(() => undefined);
      return;
    }
    const updateNativeSuggestions = () => {
      const rect = addressAreaRef.current?.getBoundingClientRect();
      if (!rect || addressSuggestions.length === 0) {
        void invoke('close_address_suggestions').catch(() => undefined);
        return;
      }
      void invoke('show_address_suggestions', {
        items: addressSuggestions,
        selected: selectedSuggestion,
        anchor: { left: rect.left, bottom: rect.bottom, width: rect.width },
      }).catch((error) => setNotice(String(error)));
    };
    updateNativeSuggestions();
    window.addEventListener('resize', updateNativeSuggestions);
    window.addEventListener('scroll', updateNativeSuggestions, true);
    return () => {
      window.removeEventListener('resize', updateNativeSuggestions);
      window.removeEventListener('scroll', updateNativeSuggestions, true);
    };
  }, [addressSuggestionsOpen, addressSuggestions, selectedSuggestion]);

  useEffect(() => {
    const firstRun = settingsLoaded && !settings.setupComplete;
    void invoke('set_browser_content_visible', { visible: !bookmarkPage && !firstRun }).catch((error) => setNotice(String(error)));
    if (bookmarkPage) {
      setUrl('bagini://bookmarks');
      void Promise.all([refreshBookmarks(bookmarkPageSearch), refreshBookmarkFolders()]).catch((error) => setNotice(String(error)));
    } else if (activeTab) setUrl(addressDisplay(activeTab.url));
  }, [bookmarkPage, activeId, settingsLoaded, settings.setupComplete]);

  useEffect(() => {
    if (!settingsLoaded || !settings.setupComplete || bookmarkPage || !activeTab?.url.startsWith('bagini://')) return;
    requestAnimationFrame(() => inputRef.current?.focus());
  }, [settingsLoaded, settings.setupComplete, bookmarkPage, activeId, activeTab?.url]);

  useEffect(() => {
    if (popover !== 'settings') return;
    void invoke<boolean>('is_default_browser').then(setDefaultBrowserStatus).catch(() => setDefaultBrowserStatus(false));
  }, [popover]);

  useEffect(() => {
    if (!settingsLoaded) return;
    setSetupLanguage(settings.language);
    setSetupClearData(settings.clearDataOnClose);
    setSetupAdBlock(settings.adBlockEnabled);
    setSetupUpdates(settings.checkUpdatesOnStartup);
  }, [settingsLoaded]);

  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(''), 2600);
    return () => window.clearTimeout(timer);
  }, [notice]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 't') {
        event.preventDefault();
        void invoke<Tab>('create_tab', { input: 'bagini://newtab' }).then(() => refreshTabs()).then(() => requestAnimationFrame(() => inputRef.current?.focus())).catch((error) => setNotice(String(error)));
      }
      if (((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'l') || (event.altKey && event.key.toLowerCase() === 'd')) {
        event.preventDefault();
        inputRef.current?.focus();
        inputRef.current?.select();
      }
      if (event.key === 'Escape') {
        setPopover(null);
        setAddressSuggestionsOpen(false);
        if (capturePreview) closeCapturePreview();
      }
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'h') {
        event.preventDefault();
        void invoke('open_history');
      }
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'p') {
        event.preventDefault();
        if (activeId) void invoke('print_tab', { id: activeId });
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [popover, activeId, capturePreview, closeCapturePreview, refreshTabs]);

  const run = async (work: () => Promise<void>) => {
    try {
      await work();
    } catch (error) {
      setNotice(typeof error === 'string' ? error : String(error));
    }
  };

  const navigate = (event: FormEvent) => {
    event.preventDefault();
    setAddressSuggestionsOpen(false);
    void invoke('close_address_suggestions').catch(() => undefined);
    const input = url.trim();
    if (!input) return;
    void run(async () => {
      setBookmarkPage(false);
      if (activeId) {
        const finalUrl = await invoke<string>('navigate_tab', { id: activeId, input });
        setUrl(finalUrl);
      } else {
        await invoke<Tab>('create_tab', { input });
        await refreshTabs();
      }
      setPopover(null);
    });
  };

  const createTab = () => void run(async () => {
    setBookmarkPage(false);
    await invoke<Tab>('create_tab', { input: 'bagini://newtab' });
    await refreshTabs();
    requestAnimationFrame(() => inputRef.current?.focus());
  });

  const openHistory = () => void run(async () => {
    await invoke('open_history');
    setPopover(null);
  });

  const openAbout = () => void run(async () => {
    await invoke('open_about');
    setPopover(null);
  });

  const openDonate = () => void run(async () => {
    await invoke('open_support');
    setPopover(null);
  });

  const takeScreenshot = (mode: ScreenshotMode) => {
    setPopover(null);
    void run(async () => {
      await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
      const image = await invoke<string | null>('capture_screenshot', { mode });
      if (image) {
        await invoke('set_capture_preview', { visible: true });
        setCapturePreview(image);
      }
    });
  };

  const saveScreenshot = () => {
    if (!capturePreview) return;
    void run(async () => {
      const savedPath = await invoke<string | null>('save_screenshot', { image: capturePreview });
      if (savedPath) {
        setNotice(tr(settings.language, 'savedScreenshot'));
        closeCapturePreview();
      }
    });
  };

  const copyScreenshot = () => {
    if (!capturePreview) return;
    void run(async () => {
      await invoke('copy_screenshot', { image: capturePreview });
      setNotice(tr(settings.language, 'copiedScreenshot'));
      closeCapturePreview();
    });
  };

  const printPage = () => {
    if (activeId) void run(() => invoke('print_tab', { id: activeId }).then(() => undefined));
  };

  const openNewWindow = () => void run(() => invoke('open_new_window').then(() => undefined));

  const activateTab = (id: string) => void run(async () => {
    setBookmarkPage(false);
    await invoke('activate_tab', { id });
    await refreshTabs();
  });

  const closeTab = (event: ReactMouseEvent, id: string) => {
    event.stopPropagation();
    void run(async () => {
      await invoke('close_tab', { id });
      await refreshTabs();
    });
  };

  const navigateAction = (command: 'go_back' | 'go_forward' | 'reload_tab') => {
    if (!activeId) return;
    void run(() => invoke(command, { id: activeId }).then(() => undefined));
  };

  const openPopover = (target: Exclude<Popover, null>, button: HTMLButtonElement) => {
    setPopover((current) => current === target ? null : target);
    if (target === 'bookmarks') void refreshBookmarks(bookmarkSearch).catch((error) => setNotice(String(error)));
    if (target === 'settings') void Promise.all([refreshEngines(), refreshPasswords(), refreshDownloads()]).catch((error) => setNotice(String(error)));
    const rect = button.getBoundingClientRect();
    void invoke('open_panel', { mode: target, anchor: { left: rect.left, bottom: rect.bottom, width: rect.width } }).catch((error) => setNotice(String(error)));
  };

  const openBookmarksPage = () => {
    setPopover(null);
    setBookmarkPageSearch('');
    setSelectedBookmarkFolder(null);
    setBookmarkPage(true);
  };

  const openBookmarkUrl = (target: string) => void run(async () => {
    if (activeId) await invoke('navigate_tab', { id: activeId, input: target });
    else await invoke<Tab>('create_tab', { input: target });
    setBookmarkPage(false);
    setPopover(null);
    await refreshTabs();
  });

  const createBookmarkFolder = () => {
    const name = window.prompt(settings.language === 'tr' ? 'Yeni klasör adı' : 'New folder name');
    if (!name?.trim()) return;
    void run(async () => {
      await invoke('add_bookmark_folder', { name: name.trim(), parentId: null });
      await refreshBookmarkFolders();
    });
  };

  const inspectCertificate = () => void run(async () => {
    if (!activeTab?.url.startsWith('https://')) return;
    await invoke('open_certificate_info', { url: activeTab.url });
  });

  const chooseSuggestion = (item: AddressSuggestion) => {
    setAddressSuggestionsOpen(false);
    setAddressSuggestions([]);
    setSelectedSuggestion(-1);
    void invoke('close_address_suggestions').catch(() => undefined);
    void openBookmarkUrl(item.url);
  };

  const finishFirstRun = () => void run(async () => {
    const next = await invoke<Settings>('update_settings', {
      language: setupLanguage,
      clearDataOnClose: setupClearData,
      adBlockEnabled: setupAdBlock,
      checkUpdatesOnStartup: setupUpdates,
      searchEngine: setupSearchEngine,
      setupComplete: true,
    });
    setSettings(next);
    setSettingsLoaded(true);
    if (setupDefaultBrowser) setDefaultBrowserStatus(await invoke<boolean>('set_default_browser'));
  });

  const filteredPageBookmarks = bookmarks.filter((item) =>
    (selectedBookmarkFolder === null || (selectedBookmarkFolder === '' ? !item.folder : item.folder === selectedBookmarkFolder)) &&
    (!bookmarkPageSearch || `${item.title} ${item.url} ${item.folder ?? ''}`.toLowerCase().includes(bookmarkPageSearch.toLowerCase())));

  const addBookmark = () => {
    if (!activeTab) return;
    void run(async () => {
      await invoke('add_bookmark', { title: displayTitle(activeTab), input: activeTab.url, folder: null });
      await refreshBookmarks(bookmarkSearch);
      setNotice(tr(settings.language, 'saved'));
    });
  };

  const removeBookmark = (id: number) => void run(async () => {
    await invoke('remove_bookmark', { id });
    await refreshBookmarks(bookmarkSearch);
  });

  const updateSetting = <K extends keyof Settings>(key: K, value: Settings[K]) => {
    void run(async () => {
      const payload = key === 'searchEngine'
        ? { searchEngine: value }
        : key === 'clearDataOnClose'
            ? { clearDataOnClose: value }
            : key === 'adBlockEnabled'
              ? { adBlockEnabled: value }
              : key === 'checkUpdatesOnStartup'
                ? { checkUpdatesOnStartup: value }
                : key === 'restoreLastTabs'
                  ? { restoreLastTabs: value }
                  : { language: value };
      const next = await invoke<Settings>('update_settings', payload);
      setSettings(next);
    });
  };

  const makeDefaultBrowser = () => void run(async () => {
    setDefaultBrowserStatus(await invoke<boolean>('set_default_browser'));
  });

  const copyActiveAddress = () => void run(async () => {
    if (!activeTab || !/^https?:\/\//i.test(activeTab.url)) return;
    await copyTextToClipboard(activeTab.url);
    setNotice(tr(settings.language, 'copiedAddress'));
  });

  const toggleRecordingPause = () => void run(async () => {
    const next = await invoke<Settings>('set_recording_paused', { paused: !settings.recordingPaused });
    setSettings(next);
    if (next.recordingPaused) setNotice(tr(next.language, 'pausedNotice'));
  });

  const clearAll = () => void run(async () => {
    await invoke('clear_all_data');
    setTabs([]);
    setActiveId(null);
    setUrl('');
    setBookmarks([]);
    setPasswords([]);
    setDownloads([]);
    setEngines(await invoke<SearchEngine[]>('list_search_engines'));
    setVisiblePassword(null);
    setSettings(await invoke<Settings>('get_settings'));
    setPopover(null);
    setNotice('Yerel veriler temizlendi');
  });

  const importBookmarks = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    void run(async () => {
      const items = parseBookmarkHtml(await file.text());
      const count = await invoke<number>('import_bookmarks', { items });
      await refreshBookmarks(bookmarkPage ? bookmarkPageSearch : bookmarkSearch);
      if (bookmarkPage) await refreshBookmarkFolders();
      setNotice(`${count} ${tr(settings.language, 'importedBookmarks')}`);
    });
  };

  const importPasswords = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    void run(async () => {
      const items = parseCsv(await file.text());
      const count = await invoke<number>('import_passwords', { items });
      await refreshPasswords();
      setVisiblePassword(null);
      setNotice(`${count} ${tr(settings.language, 'importedPasswords')}`);
    });
  };

  const addSearchEngine = () => void run(async () => {
    await invoke<SearchEngine>('add_search_engine', { name: engineName, template: engineTemplate });
    setEngineName('');
    await refreshEngines();
    setNotice(settings.language === 'tr' ? 'Arama motoru eklendi' : 'Search engine added');
  });

  const removeSearchEngine = (id: string) => void run(async () => {
    await invoke('remove_search_engine', { id });
    const [available, nextSettings] = await Promise.all([refreshEngines(), invoke<Settings>('get_settings')]);
    setEngines(available);
    setSettings(nextSettings);
  });

  const revealPassword = (id: number) => void run(async () => {
    if (visiblePassword?.id === id) { setVisiblePassword(null); return; }
    setVisiblePassword({ id, value: await invoke<string>('get_password', { id }) });
  });

  const fillPassword = (id: number) => void run(async () => {
    const filled = await invoke<boolean>('fill_password', { id });
    setNotice(tr(settings.language, filled ? 'passwordFilled' : 'passwordNotFilled'));
  });

  const clearFinishedDownloads = () => void run(async () => {
    await invoke('clear_finished_downloads');
    await refreshDownloads();
    setNotice(tr(settings.language, 'downloadEmpty'));
  });

  return (
    <main className="app-shell">
      <header className="topbar" aria-label={settings.language === 'tr' ? 'Tarayıcı araç çubuğu' : 'Browser toolbar'}>
        <div className="toolbar-row tab-row">
          <nav className="tabs" aria-label={tr(settings.language, 'tabs')}>
            {tabs.map((tab) => (
              <div className={`tab ${tab.id === activeId ? 'tab-active' : ''} ${draggingTab === tab.id ? 'tab-dragging' : ''}`} key={tab.id}
                draggable onDragStart={(event) => { setDraggingTab(tab.id); event.dataTransfer.effectAllowed = 'move'; event.dataTransfer.setData('text/plain', tab.id); }}
                onDragEnd={() => setDraggingTab(null)} onDragOver={(event) => event.preventDefault()}
                onDrop={(event) => { event.preventDefault(); const fromId = event.dataTransfer.getData('text/plain'); setDraggingTab(null); if (fromId && fromId !== tab.id) void invoke('reorder_tab', { fromId, toId: tab.id }); }}>
                <button className="tab-select" type="button" title={`${tab.title}\n${tab.url}`} onClick={() => activateTab(tab.id)}>
                  {tab.favicon ? <img className="tab-favicon" src={tab.favicon} alt="" /> : <span className="tab-favicon-placeholder"><Icon name="globe" /></span>}
                  <span className="tab-title">{bookmarkPage && tab.id === activeId ? tr(settings.language, 'bookmarkPageTitle') : displayTitle(tab)}</span>
                </button>
                <button className="tab-close" type="button" aria-label={tr(settings.language, 'closeTab')} title={tr(settings.language, 'closeTab')} onClick={(event) => closeTab(event, tab.id)}><Icon name="close" /></button>
              </div>
            ))}
            <button className="icon-button new-tab" type="button" title={tr(settings.language, 'newTab')} aria-label={tr(settings.language, 'newTab')} onClick={createTab}><Icon name="plus" /></button>
          </nav>
          <div className="window-controls">
            <button className="window-button" type="button" title={tr(settings.language, 'minimizeWindow')} aria-label={tr(settings.language, 'minimizeWindow')} onClick={() => void invoke('window:minimize')}><Icon name="minus" /></button>
            <button className="window-button" type="button" title={tr(settings.language, 'maximizeWindow')} aria-label={tr(settings.language, 'maximizeWindow')} onClick={() => void invoke('window:toggle-maximize')}><Icon name="maximize" /></button>
            <button className="window-button close-window" type="button" title={tr(settings.language, 'closeWindow')} aria-label={tr(settings.language, 'closeWindow')} onClick={() => void invoke('window:close')}><Icon name="close" /></button>
          </div>
        </div>

        <div className="toolbar-row address-row">
          <div className="navigation">
          <button className="icon-button" type="button" title={tr(settings.language, 'back')} aria-label={tr(settings.language, 'back')} disabled={!activeId} onClick={() => navigateAction('go_back')}><Icon name="back" /></button>
          <button className="icon-button" type="button" title={tr(settings.language, 'forward')} aria-label={tr(settings.language, 'forward')} disabled={!activeId} onClick={() => navigateAction('go_forward')}><Icon name="forward" /></button>
          <button className="icon-button" type="button" title={tr(settings.language, 'reload')} aria-label={tr(settings.language, 'reload')} disabled={!activeId} onClick={() => navigateAction('reload_tab')}><Icon name="reload" /></button>
          </div>

        <div className="address-area" data-no-drag ref={addressAreaRef}>
          <form className="address-form" onSubmit={(event) => { setAddressSuggestionsOpen(false); setSelectedSuggestion(-1); navigate(event); }}>
            {!bookmarkPage && activeTab?.url.startsWith('https:')
              ? <button className="address-security" type="button" title={tr(settings.language, 'sslInfo')} aria-label={tr(settings.language, 'sslInfo')} onClick={inspectCertificate}><Icon name="lock" /></button>
              : <Icon name="search" className="address-state" />}
            <input
              ref={inputRef}
              aria-label={tr(settings.language, 'address')}
              autoComplete="off"
              autoCapitalize="off"
              spellCheck={false}
              value={url}
              onChange={(event) => { setUrl(event.target.value); setAddressSuggestions([]); setAddressSuggestionsOpen(true); setSelectedSuggestion(-1); }}
              onFocus={(event) => { event.currentTarget.select(); setAddressSuggestionsOpen(true); }}
              onBlur={() => window.setTimeout(() => setAddressSuggestionsOpen(false), 320)}
              onKeyDown={(event) => {
                if (event.key === 'Escape') {
                  event.preventDefault();
                  setUrl(addressDisplay(activeTab?.url ?? ''));
                  setAddressSuggestionsOpen(false);
                  setSelectedSuggestion(-1);
                  void invoke('close_address_suggestions').catch(() => undefined);
                  return;
                }
                if (!addressSuggestions.length) return;
                if (event.key === 'ArrowDown') { event.preventDefault(); setSelectedSuggestion((value) => Math.min(value + 1, addressSuggestions.length - 1)); }
                else if (event.key === 'ArrowUp') { event.preventDefault(); setSelectedSuggestion((value) => Math.max(value - 1, 0)); }
                else if (event.key === 'Enter' && selectedSuggestion >= 0) { event.preventDefault(); chooseSuggestion(addressSuggestions[selectedSuggestion]); }
              }}
              placeholder={tr(settings.language, 'address')}
            />
            {url && <button className="address-clear" type="button" aria-label={settings.language === 'tr' ? 'Adresi temizle' : 'Clear address'} onClick={() => { setUrl(''); inputRef.current?.focus(); }}>×</button>}
          </form>
        </div>

        <div className="right-actions">
          <button className={`icon-button ${popover === 'screenshots' ? 'button-selected' : ''}`} type="button" title={tr(settings.language, 'screenshot')} aria-label={tr(settings.language, 'screenshot')} aria-expanded={popover === 'screenshots'} onClick={(event) => openPopover('screenshots', event.currentTarget)}><Icon name="camera" /></button>
          <button className="icon-button" type="button" title={tr(settings.language, 'copyAddress')} aria-label={tr(settings.language, 'copyAddress')} disabled={!activeTab || !/^https?:\/\//i.test(activeTab.url)} onClick={copyActiveAddress}><Icon name="copy" /></button>
          <button className="icon-button donate-button" type="button" title={tr(settings.language, 'donate')} aria-label={tr(settings.language, 'donate')} onClick={openDonate}><Icon name="heart" /></button>
          <button className={`icon-button ${bookmarkPage ? 'button-selected' : ''}`} type="button" title={tr(settings.language, 'bookmarks')} aria-label={tr(settings.language, 'bookmarks')} aria-pressed={bookmarkPage} onClick={openBookmarksPage}>
            <Icon name="bookmark" />
          </button>
          <button className={`icon-button ${popover === 'settings' ? 'button-selected' : ''}`} type="button" title={tr(settings.language, 'settings')} aria-label={tr(settings.language, 'settings')} aria-expanded={popover === 'settings'} onClick={(event) => openPopover('settings', event.currentTarget)}>
            <img className="brand-mark" src={logo} alt="Bagin" />
          </button>
        </div>

        </div>

        {popover && (
          <div className={`popover ${popover === 'bookmarks' ? 'bookmarks-popover' : popover === 'screenshots' ? 'screenshot-popover' : 'settings-popover'}`} ref={popoverRef} data-no-drag>
            {popover === 'bookmarks' ? (
              <section aria-label={tr(settings.language, 'bookmarks')}>
                <div className="popover-heading">
                  <div><strong>{tr(settings.language, 'bookmarks')}</strong><span>{bookmarks.length ? `${bookmarks.length} ${tr(settings.language, 'bookmarkCount')}` : tr(settings.language, 'localOnly')}</span></div>
                  <div className="popover-actions">
                    <input ref={bookmarkImportRef} className="file-input" type="file" accept=".html,.htm,text/html" onChange={importBookmarks} />
                    <button className="subtle-button" type="button" onClick={() => bookmarkImportRef.current?.click()}>{tr(settings.language, 'importHtml')}</button>
                    <button className="subtle-button" type="button" onClick={addBookmark} disabled={!activeTab} title={tr(settings.language, 'save')}><Icon name="star" /> {tr(settings.language, 'save')}</button>
                  </div>
                </div>
                <label className="popover-search">
                  <Icon name="search" />
                  <input value={bookmarkSearch} onChange={(event) => { setBookmarkSearch(event.target.value); void refreshBookmarks(event.target.value).catch((error) => setNotice(String(error))); }} placeholder={tr(settings.language, 'searchBookmarks')} />
                </label>
                <div className="bookmark-list">
                  {bookmarks.length ? bookmarks.map((bookmark) => (
                    <div className="bookmark-row" key={bookmark.id}>
                      <button className="bookmark-open" type="button" onClick={() => { setUrl(bookmark.url); if (activeId) void run(() => invoke('navigate_tab', { id: activeId, input: bookmark.url }).then(() => undefined)); else void run(() => invoke('create_tab', { input: bookmark.url }).then(() => refreshTabs())); setPopover(null); }}>
                        <span className="bookmark-title">{bookmark.title}</span><span className="bookmark-url">{bookmark.url}</span>
                      </button>
                      <button className="icon-button remove-bookmark" type="button" title="Yer imini sil" aria-label="Yer imini sil" onClick={() => removeBookmark(bookmark.id)}><Icon name="trash" /></button>
                    </div>
                  )) : <p className="empty-state">{tr(settings.language, 'emptyBookmarks')}</p>}
                </div>
              </section>
            ) : popover === 'screenshots' ? (
              <section aria-label={tr(settings.language, 'screenshot')}>
                <div className="popover-heading"><div><strong>{tr(settings.language, 'screenshot')}</strong><span>{tr(settings.language, 'localOnly')}</span></div><Icon name="camera" className="heading-icon" /></div>
                <div className="screenshot-options">
                  <button className="subtle-button" type="button" disabled={!activeId} onClick={() => takeScreenshot('tab')}>{tr(settings.language, 'screenshotTab')}</button>
                  <button className="subtle-button" type="button" onClick={() => takeScreenshot('window')}>{tr(settings.language, 'screenshotWindow')}</button>
                  <button className="subtle-button" type="button" onClick={() => takeScreenshot('area')}>{tr(settings.language, 'screenshotArea')}</button>
                  <button className="subtle-button" type="button" onClick={() => takeScreenshot('screen')}>{tr(settings.language, 'screenshotScreen')}</button>
                </div>
              </section>
            ) : (
              <section aria-label={tr(settings.language, 'settings')}>
                <div className="popover-heading"><div><strong>{tr(settings.language, 'privacy')}</strong><span>{tr(settings.language, 'settingsLocal')}</span></div><Icon name="shield" className="heading-icon" /></div>
                <div className="settings-quick-actions">
                  <button className="subtle-button" type="button" onClick={openHistory}><Icon name="history" />{tr(settings.language, 'historyView')}</button>
                  <button className="subtle-button" type="button" onClick={() => setDownloadsExpanded((expanded) => !expanded)} aria-expanded={downloadsExpanded}><Icon name="download" />{tr(settings.language, 'downloads')}</button>
                  <button className="subtle-button" type="button" disabled={!activeId} onClick={() => { printPage(); setPopover(null); }}><Icon name="print" />{tr(settings.language, 'printPage')}</button>
                  <button className="subtle-button" type="button" onClick={() => { openNewWindow(); setPopover(null); }}><Icon name="window" />{tr(settings.language, 'newWindow')}</button>
                </div>
                {downloadsExpanded && <div className="settings-downloads">
                  <div className="popover-heading"><div><strong>{tr(settings.language, 'downloadTitle')}</strong><span>{downloads.length}</span></div><button className="subtle-button" type="button" onClick={clearFinishedDownloads}>{tr(settings.language, 'clearFinished')}</button></div>
                  <div className="download-list">
                    {downloads.length ? downloads.map((item) => <div className="download-row" key={item.id} title={item.path}>
                      <span className="download-file">{item.fileName}</span>
                      <small>{item.status === 'downloading' ? tr(settings.language, 'downloading') : item.status === 'completed' ? tr(settings.language, 'completed') : tr(settings.language, 'failed')}</small>
                    </div>) : <p className="empty-state">{tr(settings.language, 'noDownloads')}</p>}
                  </div>
                </div>}
                <label className="setting-row">
                  <span><strong>{tr(settings.language, 'clearClose')}</strong><small>{tr(settings.language, 'clearCloseHint')}</small></span>
                  <input type="checkbox" checked={settings.clearDataOnClose} onChange={(event) => updateSetting('clearDataOnClose', event.target.checked)} />
                </label>
                <div className="startup-setting">
                  <div className="startup-heading"><strong>{tr(settings.language, 'startupMode')}</strong><small>{tr(settings.language, 'restoreLastTabsHint')}</small></div>
                  <div className="startup-options">
                    <label><input type="radio" name="startup-mode" checked={!settings.restoreLastTabs} onChange={() => updateSetting('restoreLastTabs', false)} /><span>{tr(settings.language, 'startWithLauncher')}</span></label>
                    <label><input type="radio" name="startup-mode" checked={settings.restoreLastTabs} onChange={() => updateSetting('restoreLastTabs', true)} /><span>{tr(settings.language, 'restoreLastTabs')}</span></label>
                  </div>
                </div>
                <label className="setting-row">
                  <span><strong>{tr(settings.language, 'pauseRecording')}</strong><small>{tr(settings.language, 'pauseRecordingHint')}</small></span>
                  <input type="checkbox" checked={settings.recordingPaused} onChange={toggleRecordingPause} />
                </label>
                <label className="setting-row">
                  <span><strong>{tr(settings.language, 'adBlock')}</strong><small>{tr(settings.language, 'adBlockHint')}</small></span>
                  <input type="checkbox" checked={settings.adBlockEnabled} onChange={(event) => updateSetting('adBlockEnabled', event.target.checked)} />
                </label>
                <div className="default-browser-row">
                  <span><strong>{tr(settings.language, 'defaultBrowserChoice')}</strong><small>{tr(settings.language, 'defaultBrowserHint')}</small></span>
                  {defaultBrowserStatus
                    ? <small className="default-browser-status">{tr(settings.language, 'defaultBrowserReady')}</small>
                    : <button className="subtle-button" type="button" onClick={makeDefaultBrowser}>{tr(settings.language, 'makeDefaultBrowser')}</button>}
                </div>
                <label className="engine-row">
                  <span><strong>{tr(settings.language, 'searchEngine')}</strong><small>{tr(settings.language, 'searchEngineHint')}</small></span>
                  <select value={settings.searchEngine} onChange={(event) => updateSetting('searchEngine', event.target.value)}>
                    {engines.map((engine) => <option key={engine.id} value={engine.id}>{engine.name}</option>)}
                  </select>
                </label>
                <label className="engine-row"><span><strong>{tr(settings.language, 'language')}</strong></span>
                  <select value={settings.language} onChange={(event) => updateSetting('language', event.target.value as Settings['language'])}><option value="tr">Türkçe</option><option value="en">English</option></select>
                </label>
                <div className="engine-editor">
                  <strong>{tr(settings.language, 'customEngine')}</strong>
                  <div className="engine-inputs">
                    <input value={engineName} onChange={(event) => setEngineName(event.target.value)} placeholder={tr(settings.language, 'engineName')} />
                    <input value={engineTemplate} onChange={(event) => setEngineTemplate(event.target.value)} aria-label={tr(settings.language, 'engineTemplate')} placeholder={tr(settings.language, 'engineTemplate')} />
                    <button className="subtle-button" type="button" onClick={addSearchEngine} disabled={!engineName.trim()}>{tr(settings.language, 'add')}</button>
                  </div>
                  <div className="custom-engines">{engines.filter((engine) => !engine.builtIn).map((engine) => <span key={engine.id}>{engine.name}<button type="button" aria-label={`${tr(settings.language, 'remove')} ${engine.name}`} onClick={() => removeSearchEngine(engine.id)}>×</button></span>)}</div>
                </div>
                <div className="password-import">
                  <div><strong>{tr(settings.language, 'savedPasswords')} ({passwords.length})</strong><small>{tr(settings.language, 'passwordLocal')}</small></div>
                  <input ref={passwordImportRef} className="file-input" type="file" accept=".csv,text/csv" onChange={importPasswords} />
                  <button className="subtle-button" type="button" onClick={() => passwordImportRef.current?.click()}>{tr(settings.language, 'importPasswords')}</button>
                  <div className="password-list">{passwords.length ? passwords.map((entry) => <div className="password-row" key={entry.id}>
                    <span><strong>{entry.name}</strong><small>{entry.username} · {entry.url}</small></span>
                    <button className="subtle-button" type="button" onClick={() => fillPassword(entry.id)}>{tr(settings.language, 'fillPassword')}</button>
                    <button className="subtle-button" type="button" onClick={() => revealPassword(entry.id)}>{visiblePassword?.id === entry.id ? tr(settings.language, 'hide') : tr(settings.language, 'reveal')}</button>
                    {visiblePassword?.id === entry.id && <input className="revealed-secret" readOnly value={visiblePassword.value} aria-label={entry.name} />}
                  </div>) : <p className="empty-state">{tr(settings.language, 'noPasswords')}</p>}</div>
                </div>
                <div className="about-actions">
                  <button className="subtle-button" type="button" onClick={openAbout}>{tr(settings.language, 'about')}</button>
                </div>
                <div className="popover-footer">
                  <span>{tr(settings.language, 'clearLocal')}</span>
                  <button className="danger-button" type="button" onClick={clearAll}><Icon name="trash" /> {tr(settings.language, 'clearAll')}</button>
                </div>
              </section>
            )}
          </div>
        )}
      </header>
      {settingsLoaded && !settings.setupComplete && <div className="first-run-backdrop">
        <section className="first-run-dialog" role="dialog" aria-modal="true" aria-labelledby="first-run-title">
          <div className="first-run-brand"><img src={logo} alt="Bagin" /><span>Bagin</span></div>
          <h1 id="first-run-title">{tr(setupLanguage, 'setupTitle')}</h1>
          <p className="first-run-intro">{tr(setupLanguage, 'setupIntro')}</p>
          <label className="setup-language"><span>{tr(setupLanguage, 'language')}</span><select value={setupLanguage} onChange={(event) => setSetupLanguage(event.target.value as Settings['language'])}><option value="tr">Türkçe</option><option value="en">English</option></select></label>
          <div className="setup-options">
            <label className="setup-option"><span><strong>{tr(setupLanguage, 'clearClose')}</strong><small>{tr(setupLanguage, 'clearCloseHint')}</small></span><input type="checkbox" checked={setupClearData} onChange={(event) => setSetupClearData(event.target.checked)} /></label>
            <label className="setup-option"><span><strong>{tr(setupLanguage, 'adBlock')}</strong><small>{tr(setupLanguage, 'adBlockHint')}</small></span><input type="checkbox" checked={setupAdBlock} onChange={(event) => setSetupAdBlock(event.target.checked)} /></label>
            <label className="setup-option"><span><strong>{tr(setupLanguage, 'checkUpdatesChoice')}</strong><small>{tr(setupLanguage, 'checkUpdatesHint')}</small></span><input type="checkbox" checked={setupUpdates} onChange={(event) => setSetupUpdates(event.target.checked)} /></label>
            <label className="setup-option setup-default"><span><strong>{tr(setupLanguage, 'defaultBrowserChoice')}</strong><small>{tr(setupLanguage, 'defaultBrowserHint')}</small></span><input type="checkbox" checked={setupDefaultBrowser} onChange={(event) => setSetupDefaultBrowser(event.target.checked)} /></label>
          </div>
          <label className="setup-language"><span>{tr(setupLanguage, 'searchEngine')}</span><select value={setupSearchEngine} onChange={(event) => setSetupSearchEngine(event.target.value)}>{engines.map((engine) => <option value={engine.id} key={engine.id}>{engine.name}</option>)}</select></label>
          <button className="setup-finish" type="button" onClick={finishFirstRun}>{tr(setupLanguage, 'startUsing')}<span>→</span></button>
        </section>
      </div>}
      {bookmarkPage && <section className="bookmarks-page" aria-label={tr(settings.language, 'bookmarkPageTitle')}>
        <header className="bookmarks-page-header">
          <div><span className="bookmarks-eyebrow">BAGIN · {tr(settings.language, 'localOnly')}</span><h1>{tr(settings.language, 'bookmarkPageTitle')}</h1><p>{bookmarks.length} {tr(settings.language, 'bookmarkCount')}</p></div>
          <div className="bookmarks-page-actions">
            <input ref={bookmarkImportRef} className="file-input" type="file" accept=".html,.htm,text/html" onChange={importBookmarks} />
            <button type="button" className="subtle-button" onClick={() => bookmarkImportRef.current?.click()}>{tr(settings.language, 'importHtml')}</button>
            <button type="button" className="subtle-button" onClick={createBookmarkFolder}>{tr(settings.language, 'newFolder')}</button>
            <button type="button" className="primary-button" disabled={!activeTab} onClick={() => void addBookmark()}><Icon name="star" />{tr(settings.language, 'save')}</button>
            <button type="button" className="icon-button bookmarks-return" title={tr(settings.language, 'backToPage')} aria-label={tr(settings.language, 'backToPage')} onClick={() => setBookmarkPage(false)}><Icon name="close" /></button>
          </div>
        </header>
        <div className="bookmarks-page-tools">
          <label className="bookmark-page-search"><Icon name="search" /><input value={bookmarkPageSearch} onChange={(event) => { setBookmarkPageSearch(event.target.value); void refreshBookmarks(event.target.value).catch((error) => setNotice(String(error))); }} placeholder={tr(settings.language, 'searchBookmarks')} /></label>
          <span>{filteredPageBookmarks.length} / {bookmarks.length}</span>
        </div>
        <div className="bookmarks-page-layout">
          <nav className="bookmark-folder-nav" aria-label={tr(settings.language, 'folder')}>
            <button className={!selectedBookmarkFolder ? 'folder-active' : ''} type="button" onClick={() => setSelectedBookmarkFolder(null)}><Icon name="bookmark" />{tr(settings.language, 'allBookmarks')}<span>{bookmarks.length}</span></button>
            {bookmarkFolders.map((folder) => <button className={selectedBookmarkFolder === folder.name ? 'folder-active' : ''} type="button" key={folder.id} onClick={() => setSelectedBookmarkFolder(folder.name)}><Icon name="folder" />{folder.name}<span>{bookmarks.filter((item) => item.folder === folder.name).length}</span></button>)}
            <button className={selectedBookmarkFolder === '' ? 'folder-active' : ''} type="button" onClick={() => setSelectedBookmarkFolder('')}><Icon name="globe" />{tr(settings.language, 'uncategorized')}<span>{bookmarks.filter((item) => !item.folder).length}</span></button>
          </nav>
          <div className="bookmark-page-list">
            {filteredPageBookmarks.length ? filteredPageBookmarks.map((bookmark) => <article className="bookmark-card" key={bookmark.id}>
              <button className="bookmark-card-main" type="button" onClick={() => openBookmarkUrl(bookmark.url)}><span className="bookmark-card-icon"><Icon name="globe" /></span><span className="bookmark-card-copy"><strong>{bookmark.title || bookmark.url}</strong><small>{bookmark.url}</small></span></button>
              <label className="bookmark-folder-select"><Icon name="folder" /><select aria-label={`${tr(settings.language, 'folder')}: ${bookmark.title}`} value={bookmark.folder ?? ''} onChange={(event) => void run(async () => { await invoke('move_bookmark', { id: bookmark.id, folder: event.target.value || null }); await refreshBookmarks(bookmarkPageSearch); await refreshBookmarkFolders(); })}><option value="">{tr(settings.language, 'uncategorized')}</option>{bookmarkFolders.map((folder) => <option value={folder.name} key={folder.id}>{folder.name}</option>)}</select></label>
              <button className="icon-button bookmark-delete" type="button" title={tr(settings.language, 'removeBookmark')} aria-label={`${tr(settings.language, 'removeBookmark')}: ${bookmark.title}`} onClick={() => void run(async () => { await invoke('remove_bookmark', { id: bookmark.id }); await refreshBookmarks(bookmarkPageSearch); })}><Icon name="trash" /></button>
            </article>) : <div className="bookmark-page-empty"><Icon name="bookmark" /><strong>{tr(settings.language, 'emptyBookmarks')}</strong><span>{tr(settings.language, 'localOnly')}</span></div>}
          </div>
        </div>
      </section>}
      {capturePreview && (
        <div className="capture-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) closeCapturePreview(); }}>
          <section className="capture-dialog" role="dialog" aria-modal="true" aria-labelledby="capture-title">
            <div className="capture-dialog-heading"><strong id="capture-title">{tr(settings.language, 'screenshot')}</strong><button className="icon-button" type="button" aria-label={tr(settings.language, 'closePreview')} onClick={closeCapturePreview}><Icon name="close" /></button></div>
            <img className="capture-preview-image" src={`data:image/png;base64,${capturePreview}`} alt={tr(settings.language, 'screenshot')} />
            <div className="capture-actions">
              <button className="subtle-button" type="button" onClick={copyScreenshot}>{tr(settings.language, 'copyClipboard')}</button>
              <button className="capture-save-button" type="button" onClick={saveScreenshot}>{tr(settings.language, 'savePng')}</button>
            </div>
          </section>
        </div>
      )}
      {!tabs.length && (
        <section className="welcome" aria-label="Bagin başlangıç ekranı">
          <img className="welcome-mark" src={logo} alt="" />
          <h1>Bagin</h1>
          <p>{tr(settings.language, 'welcome')}</p>
          <button type="button" onClick={() => { inputRef.current?.focus(); inputRef.current?.select(); }}>
            {tr(settings.language, 'focusAddress')} <kbd>Ctrl L</kbd>
          </button>
        </section>
      )}
      {notice && <div className="notice" role="status">{notice}</div>}
    </main>
  );
}

export default App;
