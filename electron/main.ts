import { app, BrowserWindow, WebContentsView, ipcMain, safeStorage, session } from 'electron';
import path from 'node:path';
import { LocalDatabase, type TabInfo } from './database.js';

const here = __dirname;
const TOOLBAR_HEIGHT = 40;
const sharedSessionPartition = 'persist:bagini';
const tabs = new Map<string, { info: TabInfo; view: WebContentsView }>();
let database: LocalDatabase;
let mainWindow: BrowserWindow | null = null;
let browserSession: Electron.Session | null = null;
let activeTabId: string | null = null;
let panelHeight = TOOLBAR_HEIGHT;
let nextTabId = 0;
let quitting = false;
let clearingForWindowClose = false;

app.setName('Bagin');
const appDataPath = process.platform === 'linux'
  ? path.join(app.getPath('home'), '.local', 'share', 'app.bagini.browser')
  : path.join(app.getPath('appData'), 'app.bagini.browser');
app.setPath('userData', appDataPath);
app.commandLine.appendSwitch('disable-background-networking');
app.commandLine.appendSwitch('disable-component-update');
app.commandLine.appendSwitch('disable-domain-reliability');
app.commandLine.appendSwitch('disable-sync');
app.commandLine.appendSwitch('disable-default-apps');
app.commandLine.appendSwitch('no-pings');

function isWebUrl(value: string): URL | null {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' || url.protocol === 'http:' ? url : null;
  } catch {
    return null;
  }
}

function resolveInput(input: string): string {
  const value = input.trim();
  if (!value || value === 'bagini://newtab') {
    const template = database.searchEngines().find((engine) => engine.id === database.settings().searchEngine)?.template;
    const base = (template ?? 'https://duckduckgo.com/?q={query}').split('{query}')[0];
    return new URL(base).toString();
  }
  if (value.includes(' ') || !value.includes('.')) return database.searchUrl(value);
  const url = isWebUrl(value.startsWith('http://') || value.startsWith('https://') ? value : `https://${value}`);
  if (!url) throw new Error('Yalnızca HTTP ve HTTPS adresleri desteklenir.');
  return url.toString();
}

function emit(channel: string, payload: unknown) {
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send(`bagini:event:${channel}`, payload);
}

function getBrowserSession(): Electron.Session {
  if (!browserSession) throw new Error('Tarayıcı oturumu henüz başlatılmadı.');
  return browserSession;
}

function tabSnapshot() {
  return { tabs: [...tabs.values()].map(({ info }) => info), activeId: activeTabId };
}

function emitTabs() { emit('tabs-changed', tabSnapshot()); }

function layoutTabs() {
  if (!mainWindow || mainWindow.isDestroyed() || !activeTabId) return;
  const active = tabs.get(activeTabId);
  if (!active) return;
  const { width, height } = mainWindow.getContentBounds();
  active.view.setBounds({ x: 0, y: panelHeight, width: Math.max(1, width), height: Math.max(1, height - panelHeight) });
}

function activateTab(id: string) {
  const next = tabs.get(id);
  if (!next || !mainWindow) throw new Error('Sekme bulunamadı.');
  const previous = activeTabId ? tabs.get(activeTabId) : undefined;
  if (previous && previous !== next) mainWindow.contentView.removeChildView(previous.view);
  if (previous !== next) mainWindow.contentView.addChildView(next.view);
  activeTabId = id;
  layoutTabs();
  emitTabs();
}

function authPopupAllowed(value: string, openerHost: string): boolean {
  if (value === 'about:blank') return true;
  const url = isWebUrl(value);
  if (!url || url.protocol !== 'https:') return false;
  const host = url.hostname.toLowerCase().replace(/\.$/, '');
  if (host === 'accounts.google.com') return true;
  return url.pathname.startsWith('/__/auth/handler') &&
    (host === openerHost || host === 'firebaseapp.com' || host.endsWith('.firebaseapp.com') || host === 'web.app' || host.endsWith('.web.app'));
}

function createTab(input: string): TabInfo {
  if (!mainWindow) throw new Error('Ana pencere hazır değil.');
  const url = resolveInput(input);
  const id = `page-${++nextTabId}`;
  const view = new WebContentsView({
    webPreferences: {
      session: getBrowserSession(),
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
      webSecurity: true,
      allowRunningInsecureContent: false,
      webviewTag: false,
    },
  });
  const info: TabInfo = { id, title: new URL(url).hostname, url };
  tabs.set(id, { info, view });
  const contents = view.webContents;

  contents.setWindowOpenHandler((details) => {
    const currentHost = new URL(tabs.get(id)?.info.url ?? url).hostname;
    if (authPopupAllowed(details.url, currentHost)) {
      return {
        action: 'allow',
        overrideBrowserWindowOptions: {
          width: 520,
          height: 700,
          title: 'Kimlik doğrulama',
          parent: mainWindow ?? undefined,
          webPreferences: {
            session: getBrowserSession(),
            nodeIntegration: false,
            contextIsolation: true,
            sandbox: true,
            webSecurity: true,
          },
        },
      };
    }
    // User-activated foreground/background tabs become browser tabs; unsolicited
    // popup windows and non-web schemes are denied.
    const target = isWebUrl(details.url);
    if (target && ['foreground-tab', 'background-tab'].includes(details.disposition)) {
      const previouslyActive = activeTabId;
      const newTab = createTab(target.toString());
      if (details.disposition === 'background-tab' && previouslyActive) activateTab(previouslyActive);
      else activateTab(newTab.id);
    }
    return { action: 'deny' };
  });

  contents.on('did-create-window', (popup) => {
    // setWindowOpenHandler(action: 'allow') creates a real child window with
    // Chromium's opener relationship. Keep it alive until Firebase's own
    // handler posts its result and closes it; closing on did-navigate races
    // the handler's page load and breaks signInWithPopup.
    popup.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    popup.webContents.on('will-navigate', (event, target) => {
      const destination = isWebUrl(target);
      if (!destination || destination.protocol !== 'https:') {
        event.preventDefault();
        return;
      }
      const host = destination.hostname.toLowerCase();
      const openerHost = new URL(url).hostname.toLowerCase();
      const allowed = host === 'accounts.google.com' || host === 'google.com' || host.endsWith('.google.com') ||
        host === openerHost || host === 'firebaseapp.com' || host.endsWith('.firebaseapp.com') ||
        host === 'web.app' || host.endsWith('.web.app');
      if (!allowed) event.preventDefault();
    });
  });
  contents.on('will-navigate', (event, target) => {
    if (!isWebUrl(target)) event.preventDefault();
  });
  contents.on('did-navigate', (_event, target) => updateTabLocation(id, target));
  contents.on('did-navigate-in-page', (_event, target) => updateTabLocation(id, target));
  contents.on('page-title-updated', (_event, title) => {
    const tab = tabs.get(id);
    if (!tab) return;
    tab.info.title = title.slice(0, 160) || new URL(tab.info.url).hostname;
    emitTabs();
  });
  contents.on('did-fail-load', (_event, code, description, failedUrl, isMainFrame) => {
    if (isMainFrame && code !== -3) emit('browser-error', { tabId: id, code, description, url: failedUrl });
  });
  contents.on('destroyed', () => { if (tabs.has(id)) tabs.delete(id); });

  const previous = activeTabId ? tabs.get(activeTabId) : undefined;
  if (previous) mainWindow.contentView.removeChildView(previous.view);
  mainWindow.contentView.addChildView(view);
  activeTabId = id;
  layoutTabs();
  void contents.loadURL(url).catch((error) => emit('browser-error', { tabId: id, message: String(error) }));
  database.recordVisit(info.title, url);
  emitTabs();
  return info;
}

function updateTabLocation(id: string, value: string) {
  const url = isWebUrl(value);
  const tab = tabs.get(id);
  if (!url || !tab) return;
  tab.info.url = url.toString();
  database.recordVisit(tab.info.title, tab.info.url);
  emitTabs();
}

function closeTab(id: string) {
  const item = tabs.get(id);
  if (!item) return null;
  const wasActive = activeTabId === id;
  tabs.delete(id);
  if (wasActive && mainWindow && !mainWindow.isDestroyed()) mainWindow.contentView.removeChildView(item.view);
  item.view.webContents.close();
  if (wasActive) {
    activeTabId = null;
    const next = [...tabs.keys()].at(-1) ?? null;
    if (next) activateTab(next);
  }
  emitTabs();
  return activeTabId;
}

function validateSender(event: Electron.IpcMainInvokeEvent) {
  if (!mainWindow || event.sender !== mainWindow.webContents) throw new Error('Bu işlem yalnızca yerel uygulama arayüzünden çağrılabilir.');
}

async function invokeCommand(event: Electron.IpcMainInvokeEvent, command: string, args: Record<string, any> = {}) {
  validateSender(event);
  switch (command) {
    case 'window:minimize': mainWindow?.minimize(); return;
    case 'window:toggle-maximize':
      if (mainWindow?.isMaximized()) mainWindow.unmaximize(); else mainWindow?.maximize();
      return;
    case 'window:close': mainWindow?.close(); return;
    case 'list_tabs': return tabSnapshot();
    case 'create_tab': return createTab(String(args.input ?? 'bagini://newtab'));
    case 'activate_tab': activateTab(String(args.id)); return;
    case 'close_tab': return closeTab(String(args.id));
    case 'navigate_tab': {
      const tab = tabs.get(String(args.id)); if (!tab) throw new Error('Sekme bulunamadı.');
      const url = resolveInput(String(args.input ?? ''));
      await tab.view.webContents.loadURL(url); return url;
    }
    case 'go_back': tabs.get(String(args.id))?.view.webContents.goBack(); return;
    case 'go_forward': tabs.get(String(args.id))?.view.webContents.goForward(); return;
    case 'reload_tab': tabs.get(String(args.id))?.view.webContents.reload(); return;
    case 'set_panel_height': panelHeight = Math.max(40, Math.min(700, Number(args.height) || 40)); layoutTabs(); return;
    case 'get_settings': return database.settings();
    case 'update_settings': return database.updateSettings(args);
    case 'list_search_engines': return database.searchEngines();
    case 'add_search_engine': return database.addSearchEngine(String(args.name), String(args.template));
    case 'remove_search_engine': database.removeSearchEngine(String(args.id)); return;
    case 'list_bookmarks': return database.bookmarks(String(args.search ?? ''));
    case 'add_bookmark': database.addBookmark(String(args.title), resolveInput(String(args.input)), args.folder ?? null); return;
    case 'remove_bookmark': database.removeBookmark(Number(args.id)); return;
    case 'import_bookmarks': return database.importBookmarks(args.items ?? []);
    case 'list_downloads': return database.downloads();
    case 'clear_finished_downloads': database.clearFinishedDownloads(); emit('downloads-changed', database.downloads()); return;
    case 'list_passwords': return database.passwords();
    case 'import_passwords': {
      if (process.platform === 'linux' && ['basic_text', 'unknown'].includes(safeStorage.getSelectedStorageBackend())) {
        throw new Error('Linux parola kasası kullanılamıyor; parolalar içe aktarılmadı.');
      }
      if (!await safeStorage.isAsyncEncryptionAvailable()) throw new Error('İşletim sistemi güvenli parola deposu kullanılamıyor.');
      for (const item of args.items ?? []) database.insertPassword(item.name ?? item.url, item.url, item.username, await safeStorage.encryptStringAsync(item.password));
      return (args.items ?? []).length;
    }
    case 'get_password': {
      const secret = database.passwordSecret(Number(args.id));
      if (!secret || !await safeStorage.isAsyncEncryptionAvailable()) throw new Error('Parola açılamadı.');
      return (await safeStorage.decryptStringAsync(Buffer.from(secret))).result;
    }
    case 'clear_all_data': {
      database.clearAll();
      await getBrowserSession().clearStorageData();
      await getBrowserSession().clearCache();
      emit('downloads-changed', []);
      return;
    }
    case 'close_session': {
      for (const id of [...tabs.keys()]) closeTab(id);
      if (database.settings().clearDataOnClose) {
        await getBrowserSession().clearStorageData();
        await getBrowserSession().clearCache();
      }
      return;
    }
    default: throw new Error(`Electron geçişinde bu komut henüz taşınmadı: ${command}`);
  }
}

function createMainWindow() {
  mainWindow = new BrowserWindow({
    width: 1180,
    height: 780,
    minWidth: 760,
    minHeight: 520,
    title: 'Bagin',
    frame: false,
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(here, 'preload.cjs'),
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
      webSecurity: true,
    },
  });
  mainWindow.on('resize', layoutTabs);
  mainWindow.on('close', (event) => {
    if (clearingForWindowClose || !database.settings().clearDataOnClose) return;
    event.preventDefault();
    const activeSession = getBrowserSession();
    void activeSession.clearStorageData().then(() => activeSession.clearCache()).finally(() => {
      clearingForWindowClose = true;
      mainWindow?.close();
    });
  });
  mainWindow.on('closed', () => {
    for (const { view } of tabs.values()) view.webContents.close();
    tabs.clear();
    activeTabId = null;
    mainWindow = null;
    clearingForWindowClose = false;
  });
  if (!app.isPackaged) void mainWindow.loadURL('http://127.0.0.1:1420');
  else void mainWindow.loadFile(path.join(here, '../dist/index.html'));
  if (tabs.size === 0) createTab('bagini://newtab');
}

app.whenReady().then(() => {
  database = new LocalDatabase(app.getPath('userData'));
  ipcMain.handle('bagini:invoke', (event, message: { command: string; args?: Record<string, any> }) =>
    invokeCommand(event, message.command, message.args));
  browserSession = session.fromPartition(sharedSessionPartition);
  browserSession.on('will-download', (_event, item) => {
    const target = item.getSavePath() || path.join(app.getPath('downloads'), item.getFilename());
    item.setSavePath(target);
    database.insertDownload(item.getURL(), target, item.getFilename());
    item.once('done', (_downloadEvent, state) => {
      database.finishDownload(target, state === 'completed');
      emit('downloads-changed', database.downloads());
    });
    emit('downloads-changed', database.downloads());
  });
  createMainWindow();
  app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createMainWindow(); });
});

app.on('before-quit', (event) => {
  if (quitting) return;
  quitting = true;
  const shouldClear = database?.settings().clearDataOnClose ?? true;
  if (shouldClear) {
    event.preventDefault();
    void getBrowserSession().clearStorageData()
      .then(() => getBrowserSession().clearCache())
      .finally(() => app.quit());
  }
});

app.on('will-quit', () => database?.close());
app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
