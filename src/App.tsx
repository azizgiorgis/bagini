import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent, type MouseEvent as ReactMouseEvent } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { listen, type UnlistenFn } from '@tauri-apps/api/event';
import logo from './assets/bagini-logo.png';
import { Icon } from './components/Icon';

type Tab = { id: string; title: string; url: string };
type Settings = {
  searchEngine: 'duckduckgo' | 'startpage' | 'brave';
  historyEnabled: boolean;
  clearDataOnClose: boolean;
};
type Bookmark = { id: number; title: string; url: string; folder: string | null; createdAt: string };
type TabSnapshot = { tabs: Tab[]; activeId: string | null };
type Popover = 'bookmarks' | 'settings' | null;

const defaults: Settings = {
  searchEngine: 'duckduckgo',
  historyEnabled: false,
  clearDataOnClose: true,
};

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
  const [bookmarkSearch, setBookmarkSearch] = useState('');
  const [popover, setPopover] = useState<Popover>(null);
  const [notice, setNotice] = useState('');
  const inputRef = useRef<HTMLInputElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);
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

  useEffect(() => {
    let disposed = false;
    let unlisten: UnlistenFn | undefined;
    let unlistenNewTab: UnlistenFn | undefined;
    void Promise.all([
      invoke<TabSnapshot>('list_tabs'),
      invoke<Settings>('get_settings'),
      listen<TabSnapshot>('tabs-changed', (event) => applySnapshot(event.payload)),
      listen<string>('open-link-new-tab', (event) => {
        void invoke<Tab>('create_tab', { input: event.payload })
          .then(() => refreshTabs())
          .catch((error) => setNotice(String(error)));
      }),
    ]).then(([snapshot, loadedSettings, stop, stopNewTab]) => {
      if (disposed) {
        stop();
        stopNewTab();
        return;
      }
      unlisten = stop;
      unlistenNewTab = stopNewTab;
      applySnapshot(snapshot);
      setSettings(loadedSettings);
    }).catch((error) => setNotice(String(error)));
    return () => {
      disposed = true;
      unlisten?.();
      unlistenNewTab?.();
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
    const height = popover === 'bookmarks' ? bookmarkPanelHeight : popover === 'settings' ? 350 : 40;
    void invoke('set_panel_height', { height }).catch((error) => setNotice(String(error)));
  }, [popover, bookmarks.length]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'l') {
        event.preventDefault();
        inputRef.current?.focus();
        inputRef.current?.select();
      }
      if (event.key === 'Escape') setPopover(null);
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
  }, [popover]);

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
    await invoke<Tab>('create_tab', { input: 'https://duckduckgo.com' });
    await refreshTabs();
    inputRef.current?.focus();
  });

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
  };

  const addBookmark = () => {
    if (!activeTab) return;
    void run(async () => {
      await invoke('add_bookmark', { title: displayTitle(activeTab), input: activeTab.url, folder: null });
      await refreshBookmarks(bookmarkSearch);
      setNotice('Yer imi kaydedildi');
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
          : { clearDataOnClose: value };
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
    setSettings(await invoke<Settings>('get_settings'));
    setPopover(null);
    setNotice('Yerel veriler temizlendi');
  });

  return (
    <main className="app-shell">
      <header className="topbar" aria-label="Tarayıcı araç çubuğu">
        <div className="brand" data-no-drag title="Bagini">
          <img className="brand-mark" src={logo} alt="Bagini" />
        </div>

        <nav className="tabs" aria-label="Sekmeler" data-no-drag>
          {tabs.map((tab) => (
            <div
              className={`tab ${tab.id === activeId ? 'tab-active' : ''}`}
              key={tab.id}
            >
              <button className="tab-select" type="button" title={tab.url} onClick={() => activateTab(tab.id)}>
                <span className="tab-title">{displayTitle(tab)}</span>
              </button>
              <button className="tab-close" type="button" aria-label="Sekmeyi kapat" title="Sekmeyi kapat" onClick={(event) => closeTab(event, tab.id)}>
                <Icon name="close" />
              </button>
            </div>
          ))}
          <button className="icon-button new-tab" data-no-drag type="button" title="Yeni sekme" aria-label="Yeni sekme" onClick={createTab}>
            <Icon name="plus" />
          </button>
        </nav>

        <div className="navigation" data-no-drag>
          <button className="icon-button" type="button" title="Geri" aria-label="Geri" disabled={!activeId} onClick={() => navigateAction('go_back')}><Icon name="back" /></button>
          <button className="icon-button" type="button" title="İleri" aria-label="İleri" disabled={!activeId} onClick={() => navigateAction('go_forward')}><Icon name="forward" /></button>
          <button className="icon-button" type="button" title="Yenile" aria-label="Yenile" disabled={!activeId} onClick={() => navigateAction('reload_tab')}><Icon name="reload" /></button>
        </div>

        <form className="address-form" data-no-drag onSubmit={navigate}>
          <Icon name={activeTab?.url.startsWith('https:') ? 'lock' : 'search'} className="address-state" />
          <input
            ref={inputRef}
            aria-label="URL veya arama"
            autoComplete="off"
            autoCapitalize="off"
            spellCheck={false}
            value={url}
            onChange={(event) => setUrl(event.target.value)}
            onFocus={(event) => event.currentTarget.select()}
            placeholder="Adres veya ara"
          />
          {url && <button className="address-clear" type="button" aria-label="Adresi temizle" onClick={() => { setUrl(''); inputRef.current?.focus(); }}>×</button>}
        </form>

        <div className="right-actions" data-no-drag>
          <button className="icon-button" type="button" title="Geçerli sayfayı yer imlerine ekle" aria-label="Yer imi ekle" disabled={!activeTab} onClick={addBookmark}>
            <Icon name="star" />
          </button>
          <button className={`icon-button menu-toggle ${popover === 'bookmarks' ? 'button-selected' : ''}`} type="button" title="Yer imlerini göster" aria-label="Yer imleri" aria-expanded={popover === 'bookmarks'} onClick={() => openPopover('bookmarks')}>
            <Icon name="chevron" />
          </button>
          <button className={`icon-button ${popover === 'settings' ? 'button-selected' : ''}`} type="button" title="Gizlilik ve ayarlar" aria-label="Gizlilik ve ayarlar" aria-expanded={popover === 'settings'} onClick={() => openPopover('settings')}>
            <Icon name="shield" />
          </button>
        </div>

        {popover && (
          <div className={`popover ${popover === 'bookmarks' ? 'bookmarks-popover' : 'settings-popover'}`} ref={popoverRef} data-no-drag>
            {popover === 'bookmarks' ? (
              <section aria-label="Yer imleri">
                <div className="popover-heading">
                  <div><strong>Yer imleri</strong><span>{bookmarks.length ? `${bookmarks.length} kayıt` : 'Bu cihazda saklanır'}</span></div>
                  <button className="subtle-button" type="button" onClick={addBookmark} disabled={!activeTab} title="Geçerli sayfayı kaydet"><Icon name="star" /> Kaydet</button>
                </div>
                <label className="popover-search">
                  <Icon name="search" />
                  <input value={bookmarkSearch} onChange={(event) => { setBookmarkSearch(event.target.value); void refreshBookmarks(event.target.value).catch((error) => setNotice(String(error))); }} placeholder="Yer imlerinde ara" />
                </label>
                <div className="bookmark-list">
                  {bookmarks.length ? bookmarks.map((bookmark) => (
                    <div className="bookmark-row" key={bookmark.id}>
                      <button className="bookmark-open" type="button" onClick={() => { setUrl(bookmark.url); if (activeId) void run(() => invoke('navigate_tab', { id: activeId, input: bookmark.url }).then(() => undefined)); else void run(() => invoke('create_tab', { input: bookmark.url }).then(() => refreshTabs())); setPopover(null); }}>
                        <span className="bookmark-title">{bookmark.title}</span><span className="bookmark-url">{bookmark.url}</span>
                      </button>
                      <button className="icon-button remove-bookmark" type="button" title="Yer imini sil" aria-label="Yer imini sil" onClick={() => removeBookmark(bookmark.id)}><Icon name="trash" /></button>
                    </div>
                  )) : <p className="empty-state">Henüz yer imi yok.</p>}
                </div>
              </section>
            ) : (
              <section aria-label="Gizlilik ayarları">
                <div className="popover-heading"><div><strong>Gizlilik</strong><span>Ayarlar bu cihazda saklanır</span></div><Icon name="shield" className="heading-icon" /></div>
                <label className="setting-row">
                  <span><strong>Kapanışta verileri temizle</strong><small>Çerezler, önbellek ve oturum verileri</small></span>
                  <input type="checkbox" checked={settings.clearDataOnClose} onChange={(event) => updateSetting('clearDataOnClose', event.target.checked)} />
                </label>
                <label className="setting-row">
                  <span><strong>Yerel geçmişi kaydet</strong><small>Varsayılan olarak kapalıdır</small></span>
                  <input type="checkbox" checked={settings.historyEnabled} onChange={(event) => updateSetting('historyEnabled', event.target.checked)} />
                </label>
                <label className="engine-row">
                  <span><strong>Arama motoru</strong><small>Arama metinleri seçtiğiniz sağlayıcıya gönderilir</small></span>
                  <select value={settings.searchEngine} onChange={(event) => updateSetting('searchEngine', event.target.value as Settings['searchEngine'])}>
                    <option value="duckduckgo">DuckDuckGo</option>
                    <option value="startpage">Startpage</option>
                    <option value="brave">Brave Search</option>
                  </select>
                </label>
                <div className="popover-footer">
                  <span>Yerel verileri ve yer imlerini sil</span>
                  <button className="danger-button" type="button" onClick={clearAll}><Icon name="trash" /> Tüm Verileri Temizle</button>
                </div>
              </section>
            )}
          </div>
        )}
      </header>
      {!tabs.length && (
        <section className="welcome" aria-label="Bagini başlangıç ekranı">
          <img className="welcome-mark" src={logo} alt="" />
          <h1>Bagini</h1>
          <p>Bir adres yazın veya arayın.</p>
          <button type="button" onClick={() => { inputRef.current?.focus(); inputRef.current?.select(); }}>
            Adres çubuğuna git <kbd>Ctrl L</kbd>
          </button>
        </section>
      )}
      {notice && <div className="notice" role="status">{notice}</div>}
    </main>
  );
}

export default App;
