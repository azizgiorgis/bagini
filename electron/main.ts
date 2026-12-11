import { app, BrowserWindow, ClipboardItem, Menu, WebContentsView, clipboard, desktopCapturer, dialog, ipcMain, nativeImage, safeStorage, screen, session } from 'electron';
import path from 'node:path';
import { readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { LocalDatabase, type HistoryEntry, type TabInfo } from './database.js';

const here = __dirname;
const TOOLBAR_HEIGHT = 80;
const sharedSessionPartition = 'persist:bagini';
const tabs = new Map<string, { info: TabInfo; view: WebContentsView }>();
const historyVisitByTab = new Map<string, number | null>();
const pendingDownloadPaths = new Map<number, string>();
const DONATE_URL = 'https://link.payoneer.com/Token?t=3FE8AF04E7C74BA09E1E66F561B0E849&src=pl';
const PAGES_URL = 'https://azizgiorgis.github.io/bagini/';
const blockedAdDomains = [
  'doubleclick.net', 'googlesyndication.com', 'googleadservices.com', 'adnxs.com', 'taboola.com',
  'outbrain.com', 'criteo.com', 'criteo.net', 'adform.net', 'adsrvr.org', 'scorecardresearch.com',
  'quantserve.com', 'amazon-adsystem.com', 'serving-sys.com', 'smartadserver.com', 'zedo.com',
  'rubiconproject.com', 'openx.net', 'pubmatic.com',
];
const packageInfo = JSON.parse(readFileSync(path.join(__dirname, '../package.json'), 'utf8')) as {
  name?: string;
  productName?: string;
  version?: string;
  author?: string;
};
let database: LocalDatabase;
let mainWindow: BrowserWindow | null = null;
let historyWindow: BrowserWindow | null = null;
let browserSession: Electron.Session | null = null;
let activeTabId: string | null = null;
let panelHeight = TOOLBAR_HEIGHT;
let nextTabId = 0;
let quitting = false;
let clearingForWindowClose = false;
let adBlockEnabled = true;
let capturePreviewVisible = false;
let selectionWindow: BrowserWindow | null = null;
let selectionImage: Electron.NativeImage | null = null;
let selectionImagePath: string | null = null;
let resolveAreaCapture: ((image: string | null) => void) | null = null;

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
  if (historyWindow && !historyWindow.isDestroyed()) historyWindow.webContents.send(`bagini:event:${channel}`, payload);
}

function getBrowserSession(): Electron.Session {
  if (!browserSession) throw new Error('Tarayıcı oturumu henüz başlatılmadı.');
  return browserSession;
}

function installAdBlocker() {
  getBrowserSession().webRequest.onBeforeRequest({ urls: ['http://*/*', 'https://*/*'] }, (details, callback) => {
    if (!adBlockEnabled || details.resourceType === 'mainFrame') {
      callback({});
      return;
    }
    let host = '';
    try { host = new URL(details.url).hostname.toLowerCase().replace(/\.$/, ''); } catch { callback({}); return; }
    const blocked = blockedAdDomains.some((domain) => host === domain || host.endsWith(`.${domain}`));
    callback({ cancel: blocked });
  });
}

async function captureDesktopSource(type: 'window' | 'screen'): Promise<Electron.NativeImage> {
  if (!mainWindow) throw new Error('Ana pencere hazır değil.');
  const display = screen.getDisplayMatching(mainWindow.getBounds());
  const [sourceWidth, sourceHeight] = type === 'window'
    ? mainWindow.getSize()
    : [display.size.width, display.size.height];
  const thumbnailSize = {
    width: Math.max(1, Math.round(sourceWidth * display.scaleFactor)),
    height: Math.max(1, Math.round(sourceHeight * display.scaleFactor)),
  };
  const sources = await desktopCapturer.getSources({ types: [type], thumbnailSize });
  const source = type === 'window'
    ? sources.find((candidate) => candidate.name === mainWindow?.getTitle())
    : sources.find((candidate) => candidate.display_id === String(display.id)) ?? sources[0];
  if (!source || source.thumbnail.isEmpty()) {
    throw new Error('Ekran görüntüsü alınamadı. macOS kullanıyorsanız Bagin için Ekran Kaydı iznini açın.');
  }
  return source.thumbnail;
}

async function captureSelectedArea(): Promise<string | null> {
  if (!mainWindow || selectionWindow) throw new Error('Alan seçimi şu anda kullanılamıyor.');
  const image = await captureDesktopSource('screen');
  const display = screen.getDisplayMatching(mainWindow.getBounds());
  const size = image.getSize();
  const filePath = path.join(app.getPath('temp'), `bagin-area-${Date.now()}.png`);
  writeFileSync(filePath, image.toPNG());
  selectionImage = image;
  selectionImagePath = filePath;

  return new Promise((resolve, reject) => {
    resolveAreaCapture = resolve;
    selectionWindow = new BrowserWindow({
      x: display.bounds.x,
      y: display.bounds.y,
      width: display.bounds.width,
      height: display.bounds.height,
      frame: false,
      transparent: true,
      backgroundColor: '#00000000',
      resizable: false,
      movable: false,
      alwaysOnTop: true,
      skipTaskbar: true,
      hasShadow: false,
      webPreferences: {
        preload: path.join(here, 'preload.cjs'),
        nodeIntegration: false,
        contextIsolation: true,
        sandbox: true,
        webSecurity: true,
      },
    });
    selectionWindow.setAlwaysOnTop(true, 'floating');
    selectionWindow.once('closed', () => {
      selectionWindow = null;
      selectionImage = null;
      if (selectionImagePath) {
        try { unlinkSync(selectionImagePath); } catch { /* temporary capture may already be removed */ }
        selectionImagePath = null;
      }
      const pending = resolveAreaCapture;
      resolveAreaCapture = null;
      pending?.(null);
    });
    void selectionWindow.loadFile(path.join(here, '../electron/capture-area.html'), {
      query: { image: pathToFileURL(filePath).toString(), width: String(size.width), height: String(size.height), language: browserLanguage() },
    }).then(() => selectionWindow?.show()).catch((error) => {
      resolveAreaCapture = null;
      selectionWindow?.close();
      reject(error);
    });
  });
}

async function captureScreenshot(mode: string): Promise<string | null> {
  if (mode === 'area') return captureSelectedArea();
  if (mode === 'tab') {
    const tab = activeTabId ? tabs.get(activeTabId) : null;
    if (!tab) throw new Error('Ekran görüntüsü alınacak etkin sekme yok.');
    const image = await tab.view.webContents.capturePage();
    if (image.isEmpty()) throw new Error('Etkin sekmenin görüntüsü alınamadı.');
    return image.toPNG().toString('base64');
  }
  if (mode === 'window' || mode === 'screen') {
    const image = await captureDesktopSource(mode === 'window' ? 'window' : 'screen');
    return image.toPNG().toString('base64');
  }
  throw new Error('Bilinmeyen ekran görüntüsü türü.');
}

function screenshotBuffer(value: unknown): Buffer {
  if (typeof value !== 'string' || value.length < 16 || value.length > 100_000_000) {
    throw new Error('Ekran görüntüsü verisi geçersiz veya çok büyük.');
  }
  const image = Buffer.from(value, 'base64');
  if (image.length === 0 || nativeImage.createFromBuffer(image).isEmpty()) throw new Error('PNG görüntüsü okunamadı.');
  return image;
}

function tabSnapshot() {
  return { tabs: [...tabs.values()].map(({ info }) => info), activeId: activeTabId };
}

function browserLanguage(): 'tr' | 'en' {
  return database?.settings().language === 'en' ? 'en' : 'tr';
}

function emitTabs() { emit('tabs-changed', tabSnapshot()); }

function layoutTabs() {
  if (!mainWindow || mainWindow.isDestroyed() || !activeTabId) return;
  const active = tabs.get(activeTabId);
  if (!active) return;
  const { width, height } = mainWindow.getContentBounds();
  active.view.setBounds({ x: 0, y: panelHeight, width: Math.max(1, width), height: Math.max(1, height - panelHeight) });
  active.view.setVisible(!capturePreviewVisible);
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

function createAuxiliaryWindow(value: string): BrowserWindow | null {
  const url = isWebUrl(value);
  if (!url) return null;
  const child = new BrowserWindow({
    width: 1100,
    height: 760,
    title: `${url.hostname} — Bagin`,
    autoHideMenuBar: true,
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
  child.webContents.setWindowOpenHandler(({ url: target }) => {
    if (authPopupAllowed(target, url.hostname)) return { action: 'allow' };
    return { action: 'deny' };
  });
  child.webContents.on('will-navigate', (event, target) => {
    if (!isWebUrl(target)) event.preventDefault();
  });
  child.webContents.on('page-title-updated', (_event, title) => child.setTitle(`${title || url.hostname} — Bagin`));
  void child.loadURL(url.toString()).catch(() => child.close());
  return child;
}

function createSourceTab(url: string) {
  const source = isWebUrl(url);
  if (!source) return;
  createTab(source.toString(), { viewSource: true });
}

async function saveImageAs(contents: Electron.WebContents, imageUrl: string) {
  const url = isWebUrl(imageUrl);
  if (!url || contents.isDestroyed()) return;
  let suggestedName = 'image';
  try { suggestedName = path.basename(decodeURIComponent(url.pathname)) || suggestedName; } catch { /* Keep the safe fallback name for malformed escapes. */ }
  const options: Electron.SaveDialogOptions = {
    title: browserLanguage() === 'tr' ? 'Görseli Kaydet' : 'Save Image',
    buttonLabel: browserLanguage() === 'tr' ? 'Kaydet' : 'Save',
    defaultPath: path.join(app.getPath('downloads'), suggestedName),
  };
  const choice = mainWindow && !mainWindow.isDestroyed()
    ? await dialog.showSaveDialog(mainWindow, options)
    : await dialog.showSaveDialog(options);
  if (choice.canceled || !choice.filePath || contents.isDestroyed()) return;
  pendingDownloadPaths.set(contents.id, choice.filePath);
  try {
    contents.downloadURL(url.toString());
  } catch (error) {
    pendingDownloadPaths.delete(contents.id);
    throw error;
  }
}

function showPageContextMenu(contents: Electron.WebContents, tabId: string, initialUrl: string, params: Electron.ContextMenuParams) {
  if (contents.isDestroyed()) return;
  const language = browserLanguage();
  const labels = language === 'tr'
    ? { openTab: 'Bağlantıyı Yeni Sekmede Aç', openWindow: 'Bağlantıyı Yeni Pencerede Aç', copyLink: 'Bağlantı Adresini Kopyala', openImageTab: 'Görseli Yeni Sekmede Aç', saveImage: 'Görseli Farklı Kaydet…', copyImage: 'Görsel Adresini Kopyala', cut: 'Kes', copy: 'Kopyala', paste: 'Yapıştır', selectAll: 'Tümünü Seç', back: 'Geri', forward: 'İleri', reload: 'Yenile', print: 'Sayfayı Yazdır', source: 'Sayfa Kaynağını Görüntüle', inspect: 'İncele' }
    : { openTab: 'Open Link in New Tab', openWindow: 'Open Link in New Window', copyLink: 'Copy Link Address', openImageTab: 'Open Image in New Tab', saveImage: 'Save Image As…', copyImage: 'Copy Image Address', cut: 'Cut', copy: 'Copy', paste: 'Paste', selectAll: 'Select All', back: 'Back', forward: 'Forward', reload: 'Reload', print: 'Print Page', source: 'View Page Source', inspect: 'Inspect' };
  const linkUrl = isWebUrl(params.linkURL)?.toString() ?? null;
  const imageUrl = params.mediaType === 'image' ? isWebUrl(params.srcURL)?.toString() ?? null : null;
  const selectedText = params.selectionText.trim().length > 0;
  const items: Electron.MenuItemConstructorOptions[] = [];
  if (linkUrl) {
    items.push(
      { label: labels.openTab, click: () => { if (tabs.has(tabId)) createTab(linkUrl); } },
      { label: labels.openWindow, click: () => { createAuxiliaryWindow(linkUrl); } },
      { label: labels.copyLink, click: () => clipboard.writeText(linkUrl) },
      { type: 'separator' },
    );
  }
  if (imageUrl) {
    items.push(
      { label: labels.openImageTab, click: () => { if (tabs.has(tabId)) createTab(imageUrl); } },
      { label: labels.saveImage, click: () => { void saveImageAs(contents, imageUrl).catch((error) => console.error('Görsel kaydedilemedi:', error)); } },
      { label: labels.copyImage, click: () => clipboard.writeText(imageUrl) },
      { type: 'separator' },
    );
  }
  if (params.isEditable) {
    items.push(
      { label: labels.cut, role: 'cut' },
      { label: labels.copy, role: 'copy', enabled: selectedText },
      { label: labels.paste, role: 'paste' },
      { label: labels.selectAll, role: 'selectAll' },
      { type: 'separator' },
    );
  } else if (selectedText) {
    items.push(
      { label: labels.cut, role: 'cut', enabled: false },
      { label: labels.copy, role: 'copy' },
      { label: labels.paste, role: 'paste', enabled: false },
      { label: labels.selectAll, role: 'selectAll' },
      { type: 'separator' },
    );
  }
  const location = tabs.get(tabId)?.info.url ?? initialUrl;
  items.push(
    { label: labels.back, enabled: contents.canGoBack(), click: () => contents.goBack() },
    { label: labels.forward, enabled: contents.canGoForward(), click: () => contents.goForward() },
    { label: labels.reload, click: () => contents.reload() },
    { type: 'separator' },
    { label: labels.print, click: () => contents.print() },
    { label: labels.source, click: () => createSourceTab(location) },
    { label: labels.inspect, click: () => { contents.openDevTools({ mode: 'detach' }); contents.inspectElement(params.x, params.y); } },
  );
  Menu.buildFromTemplate(items).popup({ window: mainWindow ?? undefined });
}

function createTab(input: string, options: { viewSource?: boolean } = {}): TabInfo {
  if (!mainWindow) throw new Error('Ana pencere hazır değil.');
  const isSupportPage = input === 'bagini://support';
  const isAboutPage = input === 'bagini://about';
  const isInternalPage = isSupportPage || isAboutPage;
  const url = isInternalPage ? input : resolveInput(input);
  const loadUrl = options.viewSource ? `view-source:${url}` : url;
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
  const info: TabInfo = {
    id,
    title: options.viewSource ? `Kaynak: ${new URL(url).hostname}` : isSupportPage ? 'Destek Ol' : isAboutPage ? 'Hakkında' : new URL(url).hostname,
    url: loadUrl,
  };
  tabs.set(id, { info, view });
  const contents = view.webContents;

  contents.on('context-menu', (_event, params) => showPageContextMenu(contents, id, url, params));
  contents.on('before-input-event', (event, inputEvent) => {
    if ((inputEvent.control || inputEvent.meta) && inputEvent.key.toLowerCase() === 'h') {
      event.preventDefault();
      emit('open-history', null);
    } else if ((inputEvent.control || inputEvent.meta) && inputEvent.key.toLowerCase() === 'p') {
      event.preventDefault();
      contents.print();
    } else if (inputEvent.key === 'F12') {
      event.preventDefault();
      contents.openDevTools({ mode: 'detach' });
    }
  });

  contents.setWindowOpenHandler((details) => {
    // The local support page opens the payment provider only after an explicit
    // button click. Keep the payment destination inside a normal Bagin tab.
    if (tabs.get(id)?.info.url === 'bagini://support' && details.url === 'bagini://donate-now') {
      createTab(DONATE_URL);
      return { action: 'deny' };
    }
    if (tabs.get(id)?.info.url === 'bagini://about' && details.url === 'bagini://open-pages') {
      createTab(PAGES_URL);
      return { action: 'deny' };
    }
    if (tabs.get(id)?.info.url === 'bagini://about' && details.url === 'bagini://open-support') {
      createTab('bagini://support');
      return { action: 'deny' };
    }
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
    if (target && ['foreground-tab', 'background-tab', 'new-window'].includes(details.disposition)) {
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
    if (options.viewSource && target.startsWith('view-source:https://')) return;
    if (!isWebUrl(target)) event.preventDefault();
  });
  contents.on('did-start-navigation', (_event, target, isInPlace, isMainFrame) => {
    if (!isMainFrame || isInPlace) return;
    const tab = tabs.get(id);
    const currentUrl = tab ? isWebUrl(tab.info.url) : null;
    const nextUrl = isWebUrl(target);
    if (!tab || currentUrl?.origin === nextUrl?.origin) return;
    tab.info.favicon = undefined;
    emitTabs();
  });
  contents.on('did-navigate', (_event, target) => {
    if (!options.viewSource) updateTabLocation(id, target);
  });
  contents.on('did-navigate-in-page', (_event, target, _isInPlace, isMainFrame) => {
    if (isMainFrame && !options.viewSource) updateTabLocation(id, target);
  });
  contents.on('page-favicon-updated', (_event, favicons) => {
    const tab = tabs.get(id);
    const favicon = favicons.find((candidate) => /^https:\/\//i.test(candidate) || /^data:image\//i.test(candidate));
    if (!tab || !favicon) return;
    tab.info.favicon = favicon;
    emitTabs();
  });
  contents.on('page-title-updated', (_event, title) => {
    const tab = tabs.get(id);
    if (!tab) return;
    tab.info.title = title.slice(0, 160) || new URL(tab.info.url).hostname;
    database.updateVisitTitle(historyVisitByTab.get(id) ?? null, tab.info.title);
    emit('history-changed', null);
    emitTabs();
  });
  contents.on('did-fail-load', (_event, code, description, failedUrl, isMainFrame) => {
    if (isMainFrame && code !== -3) emit('browser-error', { tabId: id, code, description, url: failedUrl });
  });
  contents.on('destroyed', () => {
    if (tabs.has(id)) tabs.delete(id);
    historyVisitByTab.delete(id);
  });

  const previous = activeTabId ? tabs.get(activeTabId) : undefined;
  if (previous) mainWindow.contentView.removeChildView(previous.view);
  mainWindow.contentView.addChildView(view);
  activeTabId = id;
  layoutTabs();
  const load = isSupportPage
    ? contents.loadFile(path.join(here, '../electron/support.html'))
    : isAboutPage
      ? contents.loadFile(path.join(here, '../electron/about.html'), { query: {
        name: packageInfo.productName ?? 'Bagin',
        version: packageInfo.version ?? app.getVersion(),
        electron: process.versions.electron,
        chromium: process.versions.chrome,
        developer: packageInfo.author ?? 'Bagin contributors',
        language: browserLanguage(),
      } })
      : contents.loadURL(loadUrl);
  void load.catch((error) => emit('browser-error', { tabId: id, message: String(error) }));
  emitTabs();
  return info;
}

function updateTabLocation(id: string, value: string) {
  const url = isWebUrl(value);
  const tab = tabs.get(id);
  if (!url || !tab) return;
  tab.info.url = url.toString();
  historyVisitByTab.set(id, database.recordVisit(tab.info.title, tab.info.url));
  emitTabs();
  emit('history-changed', null);
}

function closeTab(id: string) {
  const item = tabs.get(id);
  if (!item) return null;
  const wasActive = activeTabId === id;
  tabs.delete(id);
  historyVisitByTab.delete(id);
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
  if ((!mainWindow || event.sender !== mainWindow.webContents) &&
      (!historyWindow || event.sender !== historyWindow.webContents) &&
      (!selectionWindow || event.sender !== selectionWindow.webContents)) {
    throw new Error('Bu işlem yalnızca yerel uygulama arayüzünden çağrılabilir.');
  }
}

function openHistoryWindow() {
  if (historyWindow && !historyWindow.isDestroyed()) {
    historyWindow.show();
    historyWindow.focus();
    return;
  }
  historyWindow = new BrowserWindow({
    width: 900,
    height: 680,
    minWidth: 600,
    minHeight: 420,
    title: browserLanguage() === 'tr' ? 'Geçmiş — Bagin' : 'History — Bagin',
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(here, 'preload.cjs'),
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
      webSecurity: true,
    },
  });
  historyWindow.on('closed', () => { historyWindow = null; });
  historyWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  historyWindow.webContents.on('will-navigate', (event, target) => {
    if (!target.startsWith('file://')) event.preventDefault();
  });
  void historyWindow.loadFile(path.join(here, '../electron/history.html'));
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
      historyVisitByTab.set(tab.info.id, null);
      await tab.view.webContents.loadURL(url); return url;
    }
    case 'open_history': {
      openHistoryWindow();
      return;
    }
    case 'open_support': {
      createTab('bagini://support');
      return;
    }
    case 'open_about': {
      createTab('bagini://about');
      return;
    }
    case 'list_history': return database.history(String(args.search ?? ''));
    case 'delete_history_entry': database.removeHistoryEntry(Number(args.id)); emit('history-changed', null); return;
    case 'clear_history': database.clearHistory(); emit('history-changed', null); return;
    case 'print_tab': {
      const tab = tabs.get(String(args.id ?? activeTabId));
      if (!tab) return false;
      tab.view.webContents.print();
      return true;
    }
    case 'open_new_window': return createAuxiliaryWindow(resolveInput(String(args.input ?? 'bagini://newtab')))?.id ?? null;
    case 'open_tab_url': {
      const target = resolveInput(String(args.input ?? ''));
      if (!mainWindow) createMainWindow();
      createTab(target);
      mainWindow?.show();
      return;
    }
    case 'go_back': tabs.get(String(args.id))?.view.webContents.goBack(); return;
    case 'go_forward': tabs.get(String(args.id))?.view.webContents.goForward(); return;
    case 'reload_tab': tabs.get(String(args.id))?.view.webContents.reload(); return;
    case 'set_panel_height': panelHeight = Math.max(80, Math.min(700, Number(args.height) || 80)); layoutTabs(); return;
    case 'set_capture_preview': {
      capturePreviewVisible = Boolean(args.visible);
      layoutTabs();
      return;
    }
    case 'get_settings': return database.settings();
    case 'update_settings': {
      const updated = database.updateSettings(args);
      adBlockEnabled = updated.adBlockEnabled;
      return updated;
    }
    case 'capture_screenshot': return captureScreenshot(String(args.mode ?? ''));
    case 'save_screenshot': {
      const data = screenshotBuffer(args.image);
      const fileName = `Bagin-${new Date().toISOString().replace(/[:.]/g, '-')}.png`;
      const result = await dialog.showSaveDialog({
        title: browserLanguage() === 'tr' ? 'Ekran görüntüsünü kaydet' : 'Save screenshot',
        defaultPath: path.join(app.getPath('pictures'), fileName),
        filters: [{ name: 'PNG', extensions: ['png'] }],
      });
      if (result.canceled || !result.filePath) return null;
      writeFileSync(result.filePath, data);
      return result.filePath;
    }
    case 'copy_screenshot': {
      const image = nativeImage.createFromBuffer(screenshotBuffer(args.image));
      await clipboard.write([new ClipboardItem({ 'image/png': new Blob([new Uint8Array(image.toPNG())], { type: 'image/png' }) })]);
      return true;
    }
    case 'finish_area_capture': {
      if (event.sender !== selectionWindow?.webContents || !selectionImage || !resolveAreaCapture) {
        throw new Error('Alan seçimi artık etkin değil.');
      }
      const size = selectionImage.getSize();
      const x = Math.max(0, Math.min(size.width, Math.round(Number(args.x) || 0)));
      const y = Math.max(0, Math.min(size.height, Math.round(Number(args.y) || 0)));
      const width = Math.max(0, Math.min(size.width - x, Math.round(Number(args.width) || 0)));
      const height = Math.max(0, Math.min(size.height - y, Math.round(Number(args.height) || 0)));
      if (width < 2 || height < 2) throw new Error('Lütfen daha büyük bir alan seçin.');
      const image = selectionImage.crop({ x, y, width, height }).toPNG().toString('base64');
      const resolve = resolveAreaCapture;
      resolveAreaCapture = null;
      resolve(image);
      selectionWindow?.close();
      return true;
    }
    case 'cancel_area_capture': {
      if (event.sender !== selectionWindow?.webContents) throw new Error('Alan seçimi penceresi bulunamadı.');
      const resolve = resolveAreaCapture;
      resolveAreaCapture = null;
      resolve?.(null);
      selectionWindow?.close();
      return true;
    }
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
      adBlockEnabled = database.settings().adBlockEnabled;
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
  adBlockEnabled = database.settings().adBlockEnabled;
  ipcMain.handle('bagini:invoke', (event, message: { command: string; args?: Record<string, any> }) =>
    invokeCommand(event, message.command, message.args));
  browserSession = session.fromPartition(sharedSessionPartition);
  installAdBlocker();
  browserSession.on('will-download', (_event, item, contents) => {
    const target = (contents && pendingDownloadPaths.get(contents.id)) || item.getSavePath() || path.join(app.getPath('downloads'), item.getFilename());
    if (contents) pendingDownloadPaths.delete(contents.id);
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
