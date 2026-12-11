import { useCallback, useEffect, useMemo, useRef, useState, type ChangeEvent, type FormEvent, type MouseEvent as ReactMouseEvent } from 'react';
import { invoke, listen, type UnlistenFn } from './lib/desktop';
import logo from './assets/bagin-logo.png';
import { Icon } from './components/Icon';

type Tab = { id: string; title: string; url: string; favicon?: string };
type Settings = {
  searchEngine: string;
  historyEnabled: boolean;
  clearDataOnClose: boolean;
  adBlockEnabled: boolean;
  language: 'tr' | 'en';
};
type Bookmark = { id: number; title: string; url: string; folder: string | null; createdAt: string };
type SearchEngine = { id: string; name: string; template: string; builtIn: boolean };
type PasswordEntry = { id: number; name: string; url: string; username: string };
type DownloadEntry = { id: number; url: string; path: string; fileName: string; status: string; startedAt: string; finishedAt: string | null };
type TabSnapshot = { tabs: Tab[]; activeId: string | null };
type Popover = 'bookmarks' | 'settings' | 'screenshots' | null;
type ScreenshotMode = 'tab' | 'window' | 'area' | 'screen';

const defaults: Settings = {
  searchEngine: 'duckduckgo',
  historyEnabled: false,
  clearDataOnClose: true,
  adBlockEnabled: true,
  language: 'tr',
};

const translations = {
  tr: {
    tabs: 'Sekmeler', newTab: 'Yeni sekme', closeTab: 'Sekmeyi kapat', back: 'Geri', forward: 'İleri', reload: 'Yenile',
    minimizeWindow: 'Küçült', maximizeWindow: 'Büyüt', closeWindow: 'Pencereyi kapat',
    historyView: 'Geçmiş', clearHistory: 'Geçmişi temizle', searchHistory: 'Geçmişte ara', noHistory: 'Kayıtlı gezinme yok.', deleteHistory: 'Geçmiş kaydını sil', newWindow: 'Yeni pencere', printPage: 'Sayfayı yazdır',
    about: 'Hakkında', donate: 'Destek Ol', privacyPromise: 'Bagin, tarama verilerini cihazında tutar. Telemetri veya bulut eşitlemesi kullanmaz.',
    adBlock: 'Reklamları Gizle', adBlockHint: 'Bilinen reklam ve takip alan adlarını engeller', screenshot: 'Ekran Görüntüsü Al', screenshotTab: 'Geçerli Sekme', screenshotWindow: 'Pencere', screenshotArea: 'Seçili Alan', screenshotScreen: 'Tam Ekran', savePng: 'Dosyaya Kaydet (PNG)', copyClipboard: 'Panoya Kopyala', closePreview: 'Kapat', savedScreenshot: 'Ekran görüntüsü kaydedildi.', copiedScreenshot: 'Ekran görüntüsü panoya kopyalandı.',
    address: 'Adres veya ara', bookmark: 'Yer imi ekle', bookmarks: 'Yer imleri', settings: 'Gizlilik ve ayarlar', downloads: 'İndirilenler',
    bookmarkCount: 'kayıt', localOnly: 'Bu cihazda saklanır', save: 'Kaydet', importHtml: 'HTML içe aktar', searchBookmarks: 'Yer imlerinde ara', emptyBookmarks: 'Henüz yer imi yok.',
    privacy: 'Gizlilik', settingsLocal: 'Ayarlar bu cihazda saklanır', clearClose: 'Kapanışta verileri temizle', clearCloseHint: 'Çerezler, önbellek ve oturum verileri', history: 'Yerel geçmişi kaydet', historyHint: 'Varsayılan olarak kapalıdır', searchEngine: 'Arama motoru', searchEngineHint: 'Arama terimleri seçilen sağlayıcıya gönderilir', language: 'Arayüz dili',
    clearLocal: 'Yerel verileri ve yer imlerini sil', clearAll: 'Tüm Verileri Temizle', customEngine: 'Arama motoru ekle', engineName: 'Ad', engineTemplate: 'HTTPS adresi ({query})', add: 'Ekle', remove: 'Sil',
    importPasswords: 'Parola CSV içe aktar', savedPasswords: 'Kayıtlı parolalar', noPasswords: 'Henüz parola aktarılmadı.', reveal: 'Göster', hide: 'Gizle', passwordLocal: 'Parolalar işletim sistemi kasasında saklanır.',
    downloadTitle: 'İndirilenler', clearFinished: 'Tamamlananları temizle', downloading: 'İndiriliyor', completed: 'Tamamlandı', failed: 'Başarısız', noDownloads: 'Henüz indirme yok.',
    welcome: 'Bir adres yazın veya arayın.', focusAddress: 'Adres çubuğuna git', saved: 'Yer imi kaydedildi', importedBookmarks: 'yer imi içe aktarıldı', importedPasswords: 'parola güvenli kasaya aktarıldı', downloadEmpty: 'İndirilenler temizlendi',
  },
  en: {
    tabs: 'Tabs', newTab: 'New tab', closeTab: 'Close tab', back: 'Back', forward: 'Forward', reload: 'Reload',
    minimizeWindow: 'Minimize', maximizeWindow: 'Maximize', closeWindow: 'Close window',
    historyView: 'History', clearHistory: 'Clear history', searchHistory: 'Search history', noHistory: 'No history entries.', deleteHistory: 'Delete history entry', newWindow: 'New window', printPage: 'Print page',
    about: 'About', donate: 'Donate', privacyPromise: 'Bagin keeps browsing data on your device. It does not use telemetry or cloud sync.',
    adBlock: 'Hide ads', adBlockHint: 'Blocks known advertising and tracking domains', screenshot: 'Take screenshot', screenshotTab: 'Current tab', screenshotWindow: 'Window', screenshotArea: 'Selected area', screenshotScreen: 'Full screen', savePng: 'Save as PNG', copyClipboard: 'Copy to clipboard', closePreview: 'Close', savedScreenshot: 'Screenshot saved.', copiedScreenshot: 'Screenshot copied to clipboard.',
    address: 'Search or enter address', bookmark: 'Bookmark this page', bookmarks: 'Bookmarks', settings: 'Privacy and settings', downloads: 'Downloads',
    bookmarkCount: 'items', localOnly: 'Stored on this device', save: 'Save', importHtml: 'Import HTML', searchBookmarks: 'Search bookmarks', emptyBookmarks: 'No bookmarks yet.',
    privacy: 'Privacy', settingsLocal: 'Settings are stored on this device', clearClose: 'Clear data on close', clearCloseHint: 'Cookies, cache and session data', history: 'Save local history', historyHint: 'Off by default', searchEngine: 'Search engine', searchEngineHint: 'Search terms go to the selected provider', language: 'Interface language',
    clearLocal: 'Clear local data and bookmarks', clearAll: 'Clear all data', customEngine: 'Add search engine', engineName: 'Name', engineTemplate: 'HTTPS URL ({query})', add: 'Add', remove: 'Remove',
    importPasswords: 'Import password CSV', savedPasswords: 'Saved passwords', noPasswords: 'No passwords imported yet.', reveal: 'Show', hide: 'Hide', passwordLocal: 'Passwords are stored in the operating system keychain.',
    downloadTitle: 'Downloads', clearFinished: 'Clear completed', downloading: 'Downloading', completed: 'Completed', failed: 'Failed', noDownloads: 'No downloads yet.',
    welcome: 'Enter an address or search.', focusAddress: 'Go to address bar', saved: 'Bookmark saved', importedBookmarks: 'bookmarks imported', importedPasswords: 'passwords imported into secure storage', downloadEmpty: 'Downloads cleared',
  },
} as const;

type TextKey = keyof typeof translations.tr;
const tr = (language: Settings['language'], key: TextKey) => translations[language][key];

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
  try {
    return new URL(tab.url).hostname.replace(/^www\./, '') || tab.title;
  } catch {
    return tab.title || 'Yeni sekme';
  }
}

function App() {
  const [tabs, setTabs] = useState<Tab[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [url, setUrl] = useState('');
  const [settings, setSettings] = useState<Settings>(defaults);
  const [bookmarks, setBookmarks] = useState<Bookmark[]>([]);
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
  const closeCapturePreview = useCallback(() => {
    setCapturePreview(null);
    void invoke('set_capture_preview', { visible: false }).catch((error) => setNotice(String(error)));
  }, []);
  const inputRef = useRef<HTMLInputElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);
  const bookmarkImportRef = useRef<HTMLInputElement>(null);
  const passwordImportRef = useRef<HTMLInputElement>(null);
  const activeTab = useMemo(() => tabs.find((tab) => tab.id === activeId) ?? null, [tabs, activeId]);

  const applySnapshot = useCallback((snapshot: TabSnapshot) => {
    setTabs(snapshot.tabs);
    setActiveId(snapshot.activeId);
    const active = snapshot.tabs.find((tab) => tab.id === snapshot.activeId);
    if (active) setUrl(active.url);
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
    ]).then(([snapshot, loadedSettings, loadedEngines, loadedDownloads, stop, stopNewTab, stopDownloads, stopOpenHistory]) => {
      if (disposed) {
        stop();
        stopNewTab();
        stopDownloads();
        stopOpenHistory();
        return;
      }
      unlisten = stop;
      unlistenNewTab = stopNewTab;
      unlistenDownloads = stopDownloads;
      unlistenOpenHistory = stopOpenHistory;
      applySnapshot(snapshot);
      setSettings(loadedSettings);
      setEngines(loadedEngines);
      setDownloads(loadedDownloads);
    }).catch((error) => setNotice(String(error)));
    return () => {
      disposed = true;
      unlisten?.();
      unlistenNewTab?.();
      unlistenDownloads?.();
      unlistenOpenHistory?.();
    };
  }, [applySnapshot, refreshTabs]);

  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(''), 2600);
    return () => window.clearTimeout(timer);
  }, [notice]);

  useEffect(() => {
    const bookmarkPanelHeight = bookmarks.length === 0
      ? 210
      : Math.min(500, 168 + Math.min(bookmarks.length, 7) * 44);
    const height = popover === 'bookmarks' ? bookmarkPanelHeight + 40 : popover === 'settings' ? 720 : popover === 'screenshots' ? 240 : 80;
    void invoke('set_panel_height', { height }).catch((error) => setNotice(String(error)));
  }, [popover, bookmarks.length]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'l') {
        event.preventDefault();
        inputRef.current?.focus();
        inputRef.current?.select();
      }
      if (event.key === 'Escape') {
        setPopover(null);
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
    const onPointerDown = (event: globalThis.MouseEvent) => {
      if (popover && !popoverRef.current?.contains(event.target as Node)) setPopover(null);
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('mousedown', onPointerDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('mousedown', onPointerDown);
    };
  }, [popover, activeId, capturePreview, closeCapturePreview]);

  const run = async (work: () => Promise<void>) => {
    try {
      await work();
    } catch (error) {
      setNotice(typeof error === 'string' ? error : String(error));
    }
  };

  const navigate = (event: FormEvent) => {
    event.preventDefault();
    const input = url.trim();
    if (!input) return;
    void run(async () => {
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
    await invoke<Tab>('create_tab', { input: 'bagini://newtab' });
    await refreshTabs();
    inputRef.current?.focus();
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

  const openPopover = (target: Exclude<Popover, null>) => {
    setPopover((current) => current === target ? null : target);
    if (target === 'bookmarks') void refreshBookmarks(bookmarkSearch).catch((error) => setNotice(String(error)));
    if (target === 'settings') void Promise.all([refreshEngines(), refreshPasswords(), refreshDownloads()]).catch((error) => setNotice(String(error)));
  };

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
        : key === 'historyEnabled'
          ? { historyEnabled: value }
          : key === 'clearDataOnClose'
            ? { clearDataOnClose: value }
            : key === 'adBlockEnabled'
              ? { adBlockEnabled: value }
              : { language: value };
      const next = await invoke<Settings>('update_settings', payload);
      setSettings(next);
    });
  };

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
      await refreshBookmarks(bookmarkSearch);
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

  const clearFinishedDownloads = () => void run(async () => {
    await invoke('clear_finished_downloads');
    await refreshDownloads();
    setNotice(tr(settings.language, 'downloadEmpty'));
  });

  return (
    <main className="app-shell">
      <header className="topbar" aria-label={settings.language === 'tr' ? 'Tarayıcı araç çubuğu' : 'Browser toolbar'}>
        <div className="toolbar-row tab-row">
          <div className="brand" title="Bagin"><img className="brand-mark" src={logo} alt="Bagin" /></div>
          <nav className="tabs" aria-label={tr(settings.language, 'tabs')}>
            {tabs.map((tab) => (
              <div className={`tab ${tab.id === activeId ? 'tab-active' : ''}`} key={tab.id}>
                <button className="tab-select" type="button" title={`${tab.title}\n${tab.url}`} onClick={() => activateTab(tab.id)}>
                  {tab.favicon ? <img className="tab-favicon" src={tab.favicon} alt="" /> : <span className="tab-favicon-placeholder"><Icon name="globe" /></span>}
                  <span className="tab-title">{displayTitle(tab)}</span>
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

        <form className="address-form" data-no-drag onSubmit={navigate}>
          <Icon name={activeTab?.url.startsWith('https:') ? 'lock' : 'search'} className="address-state" />
          <input
            ref={inputRef}
            aria-label={tr(settings.language, 'address')}
            autoComplete="off"
            autoCapitalize="off"
            spellCheck={false}
            value={url}
            onChange={(event) => setUrl(event.target.value)}
            onFocus={(event) => event.currentTarget.select()}
            placeholder={tr(settings.language, 'address')}
          />
          {url && <button className="address-clear" type="button" aria-label={settings.language === 'tr' ? 'Adresi temizle' : 'Clear address'} onClick={() => { setUrl(''); inputRef.current?.focus(); }}>×</button>}
        </form>

        <div className="right-actions">
          <button className={`icon-button ${popover === 'screenshots' ? 'button-selected' : ''}`} type="button" title={tr(settings.language, 'screenshot')} aria-label={tr(settings.language, 'screenshot')} aria-expanded={popover === 'screenshots'} onClick={() => openPopover('screenshots')}><Icon name="camera" /></button>
          <button className="icon-button donate-button" type="button" title={tr(settings.language, 'donate')} aria-label={tr(settings.language, 'donate')} onClick={openDonate}><Icon name="heart" /></button>
          <button className={`icon-button ${popover === 'bookmarks' ? 'button-selected' : ''}`} type="button" title={tr(settings.language, 'bookmarks')} aria-label={tr(settings.language, 'bookmarks')} aria-expanded={popover === 'bookmarks'} onClick={() => openPopover('bookmarks')}>
            <Icon name="bookmark" />
          </button>
          <button className={`icon-button ${popover === 'settings' ? 'button-selected' : ''}`} type="button" title={tr(settings.language, 'settings')} aria-label={tr(settings.language, 'settings')} aria-expanded={popover === 'settings'} onClick={() => openPopover('settings')}>
            <Icon name="settings" />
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
                <label className="setting-row">
                  <span><strong>{tr(settings.language, 'history')}</strong><small>{tr(settings.language, 'historyHint')}</small></span>
                  <input type="checkbox" checked={settings.historyEnabled} onChange={(event) => updateSetting('historyEnabled', event.target.checked)} />
                </label>
                <label className="setting-row">
                  <span><strong>{tr(settings.language, 'adBlock')}</strong><small>{tr(settings.language, 'adBlockHint')}</small></span>
                  <input type="checkbox" checked={settings.adBlockEnabled} onChange={(event) => updateSetting('adBlockEnabled', event.target.checked)} />
                </label>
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
