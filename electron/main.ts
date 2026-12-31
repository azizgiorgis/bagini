import { app, autoUpdater as electronAutoUpdater, BrowserWindow, ClipboardItem, Menu, WebContentsView, clipboard, desktopCapturer, dialog, ipcMain, nativeImage, nativeTheme, net, safeStorage, screen, session, shell } from 'electron';
import { autoUpdater } from 'electron-updater';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { appendFileSync, createReadStream, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import { access, stat } from 'node:fs/promises';
import { connect as tlsConnect } from 'node:tls';
import { execFile, spawn } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { LocalDatabase, type DownloadEntry, type HistoryEntry, type SitePermissionName, type TabInfo } from './database.js';
import { DownloadProgressThrottle } from './download-progress.js';
import { assertDownloadCanBeRemoved, downloadEntryForUi, requireDownloadEntry } from './download-operations.js';
import { acceptLanguageHeaderForLocale, buildNativeLowEntropyClientHints } from './user-agent-metadata.js';
import { applyNativeRequestHeaders, clientIdentityForUrl, firefoxUserAgentForPlatform, isGoogleAuthNativeUrl, metadataForIdentity, requestHeadersForUrl, sanitizeDefaultSessionRequestHeaders, sanitizeNativeUserAgent, shouldResetNativeFrameIdentity, stripGoogleAuthClientHintResponseHeaders, transitionClientIdentity } from './google-user-agent.js';
import { executeGoogleAuthRecoveryAction, isGoogleSigninRejectedUrl, resetGoogleAuthCookiesAndStorage, resolveGoogleAuthRecoveryTargets } from './google-auth-recovery.js';
import { authPopupAllowed, classifyWindowOpenForAuthPopup, nonAuthWindowOpenTarget, normalizeAuthHost, parseAuthPopupFeatures, sanitizeUrlForDiagnostic, type AuthPopupDimensions } from './auth-popup.js';
import { ClosedTabStack, sanitizeNavigationStack, type ClosedTabSnapshot } from './closed-tabs.js';
import { BROWSING_COOKIE_STORAGES, cookieMatchesSiteForRemoval, cookieRemovalUrl, isExternalWebTabUrl, normalizeBrowsingDataSelection, type BrowsingDataSelection } from './browsing-data.js';
import { ElectronSecretStorage } from './safe-storage.js';
import { LoginVault } from './login-vault.js';
import { defaultSitePermission, isSecurePermissionOrigin, normalizePermissionOrigin, PROMPT_QUERY_PERMISSIONS, resolveSitePermission, SITE_PERMISSION_NAMES } from './site-permissions.js';
import { activeTabAfterClose, relatedTabOptions } from './tab-lifecycle.js';
import { applyWebAuthnPermissionsPolicy, shouldApplyGoogleAuthWebAuthnPolicy } from './webauthn-policy.js';
import { brandDisplayName, canExportPageUrl, exportBlockedNotice, formatSystemPrintError, normalizePrintPdfOptions, PRINT_DIALOG_WINDOW_BOUNDS, saveTypeForPath, suggestedExportFilename } from './page-export.js';
import { addressSuggestionsViewBounds, contentTopOffset, findBarViewBounds, tabViewBounds } from './tab-bounds.js';
import { barMenuSize, panelAnchorPosition, panelResizeBounds, siteAlertViewBounds } from './panel-bounds.js';
import { canOfferSelectedTextTranslation, debugTranslationLog, detectPageLanguage, detectSelectedTextLanguage, prepareSelectedText, prepareTranslationModels, setTranslationDebugLogPath, translateText, translationPairForLanguages, TRANSLATION_STALL_TIMEOUT_MS, unloadTranslationModel, type TranslationPair } from './page-translation.js';
import { buildNavigationErrorCopy, classifyNavigationError } from './navigation-error.js';
import { localFileUrlsFromArgs } from './open-file-args.js';
import { externalSchemeFromUrl, webUrlsFromArgs } from './external-url-args.js';
import { navigationAvailability } from './navigation-state.js';
import { parseSettingsPageUrl, safeSettingsCategory } from './settings-menu.js';
import { internalPageAction } from './internal-page-action.js';
import { SETTINGS_PAGE_COMMANDS } from './settings-capabilities.js';
import {
  CLEAR_DATA_ON_CLOSE_TIMEOUT_MS,
  LINUX_TERMINAL_CANDIDATES,
  MANUAL_RELEASES_URL,
  UPDATE_FORCE_QUIT_TIMEOUT_MS,
  UPDATE_WINDOW_COMMANDS,
  buildLinuxTerminalInstallCommand,
  buildManualDebInstallCommand,
  buildSystemdRunPkexecCommand,
  canSenderInvokeCommand,
  isPkexecSetuidBlockedError,
  parseNoNewPrivsFromProcStatus,
  resolveDevUpdateFeedUrl,
  resolveLinuxInstallMode,
  shouldBypassBeforeUnload,
  shouldDelayBeforeQuitForClear,
  shouldFallbackToLinuxTerminal,
  shouldPreventMainWindowCloseForClear,
  createInstallUpdateGuard,
  formatLinuxInstallErrorMessage,
  shouldRetryWithAptFix,
  summarizeLinuxInstallError,
} from './updater-helpers.js';
import { liveTabWebContents, mapLiveTabs } from './tab-snapshot.js';
import { resolveManualLocationForOrigin } from './geolocation-fallback.js';
import {
  buildCaptureSessionScripts,
  buildReadDocumentMetricsScript,
  clampCaptureRect,
  planCaptureSlices,
  stitchBitmapSlices,
  type CapturedBitmapSlice,
  type CaptureRect,
  type DocumentMetrics,
} from './screenshot-stitcher.js';

const here = __dirname;
function chromePlatformToken(platform: NodeJS.Platform, arch: string): string {
  if (platform === 'win32') return arch === 'ia32' ? 'Windows NT 10.0; Win32; x86' : 'Windows NT 10.0; Win64; x64';
  if (platform === 'darwin') return 'Macintosh; Intel Mac OS X 10_15_7';
  if (platform === 'linux') return `X11; Linux ${arch === 'arm64' ? 'aarch64' : arch === 'arm' ? 'armv7l' : arch === 'ia32' ? 'i686' : 'x86_64'}`;
  return 'X11; Linux x86_64';
}
const chromeCompatibleUserAgent = `Mozilla/5.0 (${chromePlatformToken(process.platform, process.arch)}) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${process.versions.chrome} Safari/537.36`;
const cleanNativeUserAgent = sanitizeNativeUserAgent(app.userAgentFallback) || chromeCompatibleUserAgent;
const googleAuthFirefoxUserAgent = firefoxUserAgentForPlatform(process.platform, process.arch);
const execFileAsync = promisify(execFile);
const trustedUiFiles = new Set([
  path.resolve(here, '../dist/index.html'),
  ...['history.html', 'panel.html', 'capture-area.html', 'auxiliary.html', 'suggestions.html', 'about.html', 'support.html', 'certificate.html', 'newtab.html', 'login-save.html', 'find.html', 'site-alert.html', 'site-alert.js', 'site-alert.css', 'update-window.html', 'print.html', 'network-error.html', 'network-error.js', 'network-error.css', 'network-error-theme.js']
    .map((file) => path.resolve(here, `../electron/${file}`)),
]);
const networkErrorPagePath = path.resolve(here, '../electron/network-error.html');
let TOOLBAR_HEIGHT = 90;
const PAGE_ZOOM_LEVELS = [0.25, 0.3, 0.4, 0.5, 0.6, 0.67, 0.75, 0.8, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2, 2.5, 3];
const sharedSessionPartition = 'persist:bagini';
type BrowserTab = { info: TabInfo; view: WebContentsView; openerTabId?: string; isLoading: boolean; refreshSequence: number; localFile?: boolean; deferredUrl?: string };
let tabs = new Map<string, BrowserTab>();
type CertificateWarning = { tabId: string; url: string; error: string; errorCode: string; errorKind: 'offline' | 'dns' | 'tls' | 'other'; httpFallbackAllowed: boolean; host: string; fingerprint: string; previousUrl: string | null; kind: 'certificate' | 'connection' };
type CertificateApproval = { fingerprint: string };
let certificateWarnings = new Map<string, CertificateWarning>();
let certificateApprovals = new Map<string, Map<string, CertificateApproval>>();
let blockedCertificateTabs = new Set<string>();
let lastCommittedUrls = new Map<string, string>();
let networkErrorPageTabs = new Set<string>();
let offlineRetryTabs = new Map<string, { url: string; generation: number }>();
let mainNavigationGeneration = new Map<string, number>();
type GoogleAuthRecoveryState = { tabId: string; host: string; retryUrl: string; externalUrl: string; trustedOpenerOrigin: string | null };
let googleAuthRecoveryByTab = new Map<string, GoogleAuthRecoveryState>();
let lastGoogleAuthUrlByTab = new Map<string, string>();
type AuxiliaryBrowser = { window: BrowserWindow; view: WebContentsView; url: string; title: string };
let auxiliaryBrowsers = new Map<number, AuxiliaryBrowser>();
let zoomByOrigin = new Map<string, number>();
let historyVisitByTab = new Map<string, number | null>();
let recordingPaused = false;
let tabsBeforeRecordingPause: { url: string; active: boolean }[] | null = null;
const pendingDownloadPaths = new Map<number, string>();
const activeDownloadItems = new Map<number, Electron.DownloadItem>();
const DONATE_URL = 'https://link.payoneer.com/Token?t=3FE8AF04E7C74BA09E1E66F561B0E849&src=pl';
const SPONSORS_URL = 'https://github.com/sponsors/azizgiorgis';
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
const clientHintOverrides = new WeakMap<Electron.WebContents, 'bagin'>();
const clientIdentityFrameWatchers = new WeakSet<Electron.WebContents>();
const closedTabStack = new ClosedTabStack();
let database: LocalDatabase;
const secretStorage = new ElectronSecretStorage();
let vault: LoginVault;
let passwordStorageWarningShown = false;
let loginPromptWindow: BrowserWindow | null = null;
const pendingLoginCandidates = new Map<string, { origin: string; username: string; password: string; source: Electron.WebContents }>();
let mainWindow: BrowserWindow | null = null;
let historyWindow: BrowserWindow | null = null;
let panelView: WebContentsView | null = null;
let barPanelGuide: { left: number; top: number; right: number; bottom: number; place: 'below' | 'above' } | null = null;
const settingsCategoryByTab = new Map<string, string | null>();
let findBarView: WebContentsView | null = null;
let findBarTabId: string | null = null;
let siteAlertView: WebContentsView | null = null;
let siteAlertViewReady = false;
let siteAlertAnchor: { left: number; bottom: number; width: number } | null = null;
let siteAlertContentHeight = 0;
let siteAlertDismissedPopupsByTab = new Set<string>();
type PendingExternalSchemePrompt = { id: string; url: string; label: string; tabId: string | null; resolve: (allowed: boolean) => void };
let pendingExternalSchemePrompt: PendingExternalSchemePrompt | null = null;
let addressSuggestionsView: WebContentsView | null = null;
let addressSuggestionsViewReady = false;
let addressSuggestionsOpen = false;
let certificateWindow: BrowserWindow | null = null;
const devUpdateFeedUrl = resolveDevUpdateFeedUrl(app.isPackaged, process.env.BAGIN_UPDATE_FEED_URL);
let updateWindow: BrowserWindow | null = null;
let verifiedManualDebInstallCommand: string | null = null;

function readProcessNoNewPrivs(): boolean {
  if (process.platform !== 'linux') return false;
  try {
    return parseNoNewPrivsFromProcStatus(readFileSync('/proc/self/status', 'utf8'));
  } catch {
    return false;
  }
}

function spawnDetachedTerminal(command: string, args: string[]): Promise<void> {
  return new Promise((resolve, reject) => {
    let settled = false;
    const child = spawn(command, args, { detached: true, stdio: 'ignore' });
    child.once('error', (error) => {
      if (settled) return;
      settled = true;
      reject(error);
    });
    child.once('spawn', () => {
      if (settled) return;
      settled = true;
      child.unref();
      resolve();
    });
  });
}
let printWindow: BrowserWindow | null = null;
type AddressSuggestion = { title: string; url: string; source: 'bookmark' | 'history' | 'direct' | 'search' | 'search-suggestion'; visitCount?: number; lastVisitAt?: number };
const MAX_ADDRESS_SUGGESTION_ROWS = 8;
let activeSearchSuggestionRequest: { id: number; controller: AbortController } | null = null;
let visibleAddressSuggestions: AddressSuggestion[] = [];
let addressSuggestionAnchor: { left: number; bottom: number; width: number } | null = null;
let addressSuggestionGeneration = 0;
let addressSuggestionContentHeight = 0;
let latestClientSuggestionGeneration = 0;
let selectedAddressSuggestion = -1;
let panelDialogOpen = false;
let browserSession: Electron.Session | null = null;
let activeTabId: string | null = null;
let permissionPromptOpen = false;
type PendingPermissionRequest = { tabId: string; asked: SitePermissionName[]; callback: (allowed: boolean) => void };
type PendingPermissionPrompt = { id: string; origin: string; permissions: Set<SitePermissionName>; requests: PendingPermissionRequest[] };
let pendingPermissionPrompts = new Map<string, PendingPermissionPrompt>();
let permissionPromptCounts = new Map<string, number>();
type PendingDisplaySourceSelection = { tabId: string; sources: Electron.DesktopCapturerSource[]; callback: (streams: Electron.Streams | null) => void };
let pendingDisplaySourceSelections = new Map<string, PendingDisplaySourceSelection>();
let recentUserGestureAt = new Map<string, number>();
let blockedPopupTargets = new Map<string, string[]>();
let htmlFullscreenTabId: string | null = null;
let panelHeight = TOOLBAR_HEIGHT;
let nextTabId = 0;
let quitting = false;
let quittingForUpdate = false;
const installUpdateGuard = createInstallUpdateGuard();
let updateForceQuitTimer: NodeJS.Timeout | null = null;

function clearUpdateForceQuitSafetyTimer() {
  if (updateForceQuitTimer) {
    clearTimeout(updateForceQuitTimer);
    updateForceQuitTimer = null;
  }
}

function armUpdateForceQuitSafetyTimer(delayMs = UPDATE_FORCE_QUIT_TIMEOUT_MS) {
  clearUpdateForceQuitSafetyTimer();
  updateForceQuitTimer = setTimeout(() => {
    updateForceQuitTimer = null;
    for (const win of BrowserWindow.getAllWindows()) {
      try {
        if (!win.isDestroyed()) win.destroy();
      } catch { /* best-effort teardown */ }
    }
    try { database?.close(); } catch { /* ignore close error during forced exit */ }
    app.exit(0);
  }, delayMs);
}

function activeSessionsForClearing(): Electron.Session[] {
  const unique = new Set<Electron.Session>();
  if (browserSession) unique.add(browserSession);
  if (session.defaultSession) unique.add(session.defaultSession);
  return [...unique];
}

async function clearSessionCookiesAndStorage(targetSession: Electron.Session): Promise<void> {
  await targetSession.clearStorageData({ storages: [...BROWSING_COOKIE_STORAGES] }).catch(() => undefined);
  await targetSession.clearAuthCache().catch(() => undefined);
  await targetSession.cookies.flushStore().catch(() => undefined);
  targetSession.flushStorageData();
}

async function clearSessionCaches(targetSession: Electron.Session): Promise<void> {
  await targetSession.clearCache().catch(() => undefined);
  await targetSession.clearCodeCaches({}).catch(() => undefined);
  await targetSession.clearHostResolverCache().catch(() => undefined);
}

function reloadExternalWebTabsAcrossWindows(): number {
  saveActiveWindowContext();
  let reloaded = 0;
  for (const context of browserWindowContexts.values()) {
    for (const tab of context.state.tabs.values()) {
      if (tab.deferredUrl || !isExternalWebTabUrl(tab.info.url) || context.state.networkErrorPageTabs.has(tab.info.id)) continue;
      const contents = liveTabWebContents(tab);
      if (!contents) continue;
      contents.reloadIgnoringCache();
      reloaded += 1;
    }
    for (const aux of context.state.auxiliaryBrowsers.values()) {
      if (!isExternalWebTabUrl(aux.url) || aux.view.webContents.isDestroyed()) continue;
      aux.view.webContents.reloadIgnoringCache();
      reloaded += 1;
    }
  }
  return reloaded;
}

async function clearSelectedBrowsingData(selection: BrowsingDataSelection) {
  const sessions = activeSessionsForClearing();
  if (selection.cookies) {
    for (const targetSession of sessions) await clearSessionCookiesAndStorage(targetSession);
  }
  if (selection.cache) {
    for (const targetSession of sessions) await clearSessionCaches(targetSession);
  }
  if (selection.history) {
    database.clearHistory();
    closedTabStack.clear();
    emit('history-changed', null);
  }
  const reloadedWebTabs = selection.cookies ? reloadExternalWebTabsAcrossWindows() : 0;
  return { cleared: selection, reloadedWebTabs };
}

async function clearSessionDataWithTimeout(
  activeSession: Electron.Session,
  timeoutMs = CLEAR_DATA_ON_CLOSE_TIMEOUT_MS,
): Promise<void> {
  let timer: NodeJS.Timeout | null = null;
  try {
    const sessions = [...new Set([activeSession, session.defaultSession])];
    await Promise.race([
      Promise.all(sessions.map(async (target) => {
        await clearSessionCookiesAndStorage(target);
        await clearSessionCaches(target);
      })).catch(() => undefined),
      new Promise<void>((resolve) => {
        timer = setTimeout(resolve, timeoutMs);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

function closePrintWindow() {
  if (printWindow && !printWindow.isDestroyed()) {
    try { printWindow.close(); } catch { /* best-effort close */ }
  }
  printWindow = null;
}

function closeGlobalAuxiliaryWindows() {
  closeUpdateWindow();
  closePrintWindow();
  if (loginPromptWindow && !loginPromptWindow.isDestroyed()) {
    try { loginPromptWindow.close(); } catch { /* best-effort close */ }
  }
  loginPromptWindow = null;
  for (const tabId of [...selectedTranslationViews.keys()]) {
    closeSelectedTranslation(tabId);
  }
}

function liveViewWebContents(view: WebContentsView | null | undefined): Electron.WebContents | null {
  const contents = view?.webContents;
  return contents && !contents.isDestroyed() ? contents : null;
}

function closeContextOwnedWindows(context: BrowserWindowContext) {
  if (activeWindowContext === context) saveActiveWindowContext();
  const state = context.state;
  cleanupSelectionForContext(context, { kind: 'resolve', value: null });
  for (const owned of [state.historyWindow, state.certificateWindow]) {
    if (owned && !owned.isDestroyed()) {
      try { owned.close(); } catch { /* best-effort close */ }
    }
  }
  for (const ownedView of [state.panelView, state.findBarView, state.siteAlertView, state.addressSuggestionsView]) {
    if (ownedView) {
      try {
        if (!context.window.isDestroyed()) context.window.contentView.removeChildView(ownedView);
        liveViewWebContents(ownedView)?.close();
      } catch { /* best-effort close */ }
    }
  }
  state.panelView = null;
  state.findBarView = null;
  state.findBarTabId = null;
  state.siteAlertView = null;
  state.siteAlertViewReady = false;
  state.siteAlertContentHeight = 0;
  state.siteAlertDismissedPopupsByTab.clear();
  if (state.pendingExternalSchemePrompt) {
    state.pendingExternalSchemePrompt.resolve(false);
    state.pendingExternalSchemePrompt = null;
  }
  state.addressSuggestionsView = null;
  state.addressSuggestionsViewReady = false;
  state.addressSuggestionsOpen = false;
  for (const tabId of [...state.tabs.keys()]) {
    closeSelectedTranslation(tabId);
  }
  for (const browser of [...state.auxiliaryBrowsers.values()]) {
    if (!browser.window.isDestroyed()) {
      try { browser.window.close(); } catch { /* best-effort close */ }
    }
  }
}
type PageTranslationJob = { requestId: string; tabId: string; tab: BrowserTab; contents: Electron.WebContents; modelDir: string | null; pair: TranslationPair; cancelled: boolean; modelAbort: AbortController; chain: Promise<void>; done: number; total: number; initialComplete: boolean; stallTimer?: ReturnType<typeof setTimeout> };
const pageTranslationJobs = new Map<string, PageTranslationJob>();
const translationPairsByTab = new Map<string, TranslationPair>();
const selectedTranslationViews = new Map<string, { view: WebContentsView; owner: BrowserWindow; abort: AbortController }>();

function closeSelectedTranslation(tabId: string) {
  const active = selectedTranslationViews.get(tabId);
  if (!active) return;
  selectedTranslationViews.delete(tabId);
  active.abort.abort();
  if (!active.owner.isDestroyed()) active.owner.contentView.removeChildView(active.view);
  liveViewWebContents(active.view)?.close();
}

function closeUpdateWindow() {
  if (updateWindow && !updateWindow.isDestroyed()) {
    updateWindow.close();
    updateWindow = null;
  }
}

let lastUpdateWindowState: { state: string; data: Record<string, unknown> } | null = null;

function sendUpdateWindowState(state: string, data: Record<string, unknown> = {}) {
  lastUpdateWindowState = { state, data };
  emit('update-status', { state, ...data });
  if (updateWindow && !updateWindow.isDestroyed()) {
    updateWindow.webContents.send('bagini:update-state', state, data);
  }
}

function openUpdateWindow() {
  if (updateWindow && !updateWindow.isDestroyed()) {
    updateWindow.show();
    updateWindow.focus();
    return;
  }
  const windowWidth = 440;
  const windowHeight = 480;
  const { x, y, width, height } = screen.getPrimaryDisplay().workArea;
  updateWindow = new BrowserWindow({
    width: windowWidth,
    height: windowHeight,
    x: Math.round(x + (width - windowWidth) / 2),
    y: Math.round(y + (height - windowHeight) / 2),
    resizable: false,
    show: false,
    frame: false,
    backgroundColor: '#191b20',
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
      webSecurity: true,
      preload: path.join(here, 'update-window-preload.cjs'),
    },
  });
  updateWindow.on('closed', () => { updateWindow = null; });
  updateWindow.webContents.once('did-finish-load', () => {
    if (lastUpdateWindowState && updateWindow && !updateWindow.isDestroyed()) {
      updateWindow.webContents.send('bagini:update-state', lastUpdateWindowState.state, lastUpdateWindowState.data);
    }
  });
  try {
    updateWindow.loadFile(path.join(here, '../electron/update-window.html'));
  } catch (error) {
    const errorCode = (error as NodeJS.ErrnoException)?.code ?? (error instanceof Error ? error.name : 'Error');
    writeCrashDiagnostic('Update', 'update-window-load-failed', errorCode);
    closeUpdateWindow();
    return;
  }
  updateWindow.show();
  updateWindow.focus();
}

function clearPageTranslation(tabId: string, sendRestore = false) {
  const job = pageTranslationJobs.get(tabId);
  if (job) {
    if (job.stallTimer) clearTimeout(job.stallTimer);
    job.cancelled = true;
    job.modelAbort.abort();
  }
  pageTranslationJobs.delete(tabId);
  const tab = job?.tab ?? tabs.get(tabId);
  if (sendRestore && tab && !tab.view.webContents.isDestroyed()) tab.view.webContents.send('bagini:translation:restore');
  if (tab) { delete tab.info.translationStatus; delete tab.info.translationProgress; }
}

function resetTranslationStallTimer(job: PageTranslationJob) {
  if (job.stallTimer) clearTimeout(job.stallTimer);
  const envMs = Number(process.env.BAGIN_TRANSLATION_STALL_MS);
  const timeoutMs = Number.isFinite(envMs) && envMs > 0 ? envMs : TRANSLATION_STALL_TIMEOUT_MS;
  job.stallTimer = setTimeout(() => {
    if (job.cancelled || pageTranslationJobs.get(job.tabId) !== job) return;
    debugTranslationLog('stall-timeout', `tabId=${job.tabId} done=${job.done} total=${job.total} timeoutMs=${timeoutMs}`);
    job.cancelled = true;
    job.modelAbort.abort();
    pageTranslationJobs.delete(job.tabId);
    if (!job.contents.isDestroyed()) job.contents.send('bagini:translation:cancel');
    job.tab.info.translationStatus = 'failed';
    job.tab.info.translationProgress = undefined;
    emitTabs();
    emit('browser-error', { tabId: job.tabId, message: 'Çeviri başlatılamadı' });
  }, timeoutMs);
}

function canOfferTranslation(tab: BrowserTab) {
  const url = isWebUrl(tab.info.url);
  return Boolean(database?.settings().pageTranslationEnabled && url && !database.settings().translationNeverSites.includes(url.hostname.toLowerCase()));
}

function allBrowserTabs() {
  const unique = new Map<Electron.WebContents, BrowserTab>();
  for (const tab of tabs.values()) {
    const contents = liveTabWebContents(tab);
    if (contents) unique.set(contents, tab);
  }
  for (const context of browserWindowContexts.values()) {
    for (const tab of context.state.tabs.values()) {
      const contents = liveTabWebContents(tab);
      if (contents) unique.set(contents, tab);
    }
  }
  return [...unique.values()];
}

function detectTranslationOfferForTab(tab: BrowserTab) {
  const contents = liveTabWebContents(tab);
  if (tab.deferredUrl || !canOfferTranslation(tab) || !contents) { translationPairsByTab.delete(tab.info.id); delete tab.info.translationStatus; return; }
  const tabId = tab.info.id;
  void contents.executeJavaScript(`(() => ({ lang: document.documentElement.lang || '', text: (document.body?.innerText || '').slice(0, 6000) }))()`, true)
    .then((result: { lang?: unknown; text?: unknown }) => {
      if (tab.view.webContents !== contents || contents.isDestroyed() || !canOfferTranslation(tab)) return;
      const source = detectPageLanguage(String(result?.lang ?? ''), String(result?.text ?? ''));
      const pair = source ? translationPairForLanguages(source, database.settings().translationTargetLanguage) : null;
      if (pair) { translationPairsByTab.set(tabId, pair); tab.info.translationStatus = 'available'; }
      else { translationPairsByTab.delete(tabId); delete tab.info.translationStatus; }
      emitTabsForTab(tab);
    }).catch(() => undefined);
}
let clearingForWindowClose = false;
let adBlockEnabled = true;
let thirdPartyCookiesBlockedEnabled = false;
let capturePreviewVisible = false;
let rendererContentOverlayVisible = false;
let selectionView: WebContentsView | null = null;
let selectionImage: Electron.NativeImage | null = null;
let selectionImagePath: string | null = null;
let selectionTempDirectory: string | null = null;
let selectionTargetTabId: string | null = null;
let selectionCleanup: (() => void) | null = null;
let resolveAreaCapture: ((image: string | null) => void) | null = null;
let rejectAreaCapture: ((error: Error) => void) | null = null;
const loginE2eMode = process.env.BAGIN_LOGIN_E2E === '1';
const loginE2eUserDataPath = process.env.BAGIN_LOGIN_TEST_DATA;
const loginE2eUrl = process.env.BAGIN_LOGIN_TEST_URL;
const loginE2eSkipZoom = process.env.BAGIN_LOGIN_E2E_SKIP_ZOOM === '1';
const securityE2eMode = process.env.BAGIN_SECURITY_E2E === '1';
const securityE2eUserDataPath = process.env.BAGIN_SECURITY_TEST_DATA;
const securityE2eUrl = process.env.BAGIN_SECURITY_TEST_URL;
const securityE2eCrossOriginUrl = process.env.BAGIN_SECURITY_TEST_CROSS_ORIGIN_URL;
const uiZoomE2eMode = process.env.BAGIN_UI_ZOOM_E2E === '1';
const uiZoomE2ePhase = process.env.BAGIN_UI_ZOOM_PHASE;
const uiZoomE2eUserDataPath = process.env.BAGIN_UI_ZOOM_TEST_DATA;
let loginE2eSubmitted = false;
let loginE2eFormSubmitted = false;
let loginE2eFinished = false;

type WindowScopedState = {
  mainWindow: BrowserWindow | null; tabs: Map<string, BrowserTab>; activeTabId: string | null;
  auxiliaryBrowsers: Map<number, AuxiliaryBrowser>;
  zoomByOrigin: Map<string, number>;
  historyWindow: BrowserWindow | null; panelView: WebContentsView | null; findBarView: WebContentsView | null; findBarTabId: string | null;
  siteAlertView: WebContentsView | null; siteAlertViewReady: boolean; siteAlertAnchor: { left: number; bottom: number; width: number } | null; siteAlertContentHeight: number;
  siteAlertDismissedPopupsByTab: Set<string>; pendingExternalSchemePrompt: PendingExternalSchemePrompt | null;
  addressSuggestionsView: WebContentsView | null; addressSuggestionsViewReady: boolean; addressSuggestionsOpen: boolean; certificateWindow: BrowserWindow | null;
  visibleAddressSuggestions: AddressSuggestion[]; addressSuggestionAnchor: { left: number; bottom: number; width: number } | null;
  addressSuggestionGeneration: number; addressSuggestionContentHeight: number; latestClientSuggestionGeneration: number; selectedAddressSuggestion: number;
  certificateWarnings: Map<string, CertificateWarning>; certificateApprovals: Map<string, Map<string, CertificateApproval>>;
  blockedCertificateTabs: Set<string>; lastCommittedUrls: Map<string, string>; networkErrorPageTabs: Set<string>;
  offlineRetryTabs: Map<string, { url: string; generation: number }>; mainNavigationGeneration: Map<string, number>;
  googleAuthRecoveryByTab: Map<string, GoogleAuthRecoveryState>; lastGoogleAuthUrlByTab: Map<string, string>;
  historyVisitByTab: Map<string, number | null>;
  tabsBeforeRecordingPause: { url: string; active: boolean }[] | null;
  pendingPermissionPrompts: Map<string, PendingPermissionPrompt>; permissionPromptCounts: Map<string, number>;
  pendingDisplaySourceSelections: Map<string, PendingDisplaySourceSelection>; recentUserGestureAt: Map<string, number>;
  blockedPopupTargets: Map<string, string[]>; htmlFullscreenTabId: string | null; panelHeight: number;
  permissionPromptOpen: boolean; panelDialogOpen: boolean; capturePreviewVisible: boolean; rendererContentOverlayVisible: boolean;
  selectionView: WebContentsView | null; selectionImage: Electron.NativeImage | null; selectionImagePath: string | null;
  selectionTempDirectory: string | null; selectionTargetTabId: string | null; selectionCleanup: (() => void) | null;
  resolveAreaCapture: ((image: string | null) => void) | null; rejectAreaCapture: ((error: Error) => void) | null; clearingForWindowClose: boolean;
};
type BrowserWindowContext = { window: BrowserWindow; state: WindowScopedState };
const browserWindowContexts = new Map<number, BrowserWindowContext>();
let activeWindowContext: BrowserWindowContext | null = null;
type DownloadPanelUpdate = { entry: DownloadEntry; speedBytesPerSecond: number; started: boolean };
const pendingDownloadPanelUpdates = new Map<BrowserWindowContext, Map<number, DownloadPanelUpdate>>();
const downloadPanelUpdateTimers = new Map<BrowserWindowContext, NodeJS.Timeout>();

function notificationPanelFor(context: BrowserWindowContext): WebContentsView | null {
  const panel = context.state.panelView;
  const contents = liveViewWebContents(panel);
  return panel && contents && contents.getURL().includes('mode=downloads&notification=true') ? panel : null;
}

function clearDownloadPanelUpdates(context: BrowserWindowContext) {
  const timer = downloadPanelUpdateTimers.get(context);
  if (timer) clearTimeout(timer);
  downloadPanelUpdateTimers.delete(context);
  pendingDownloadPanelUpdates.delete(context);
}

function sendDownloadPanelUpdate(context: BrowserWindowContext, update: DownloadPanelUpdate) {
  const panel = notificationPanelFor(context);
  if (panel) panel.webContents.send('bagini:event:download-changed', { ...downloadEntryForUi(update.entry), speedBytesPerSecond: update.speedBytesPerSecond, started: update.started });
}

function scheduleDownloadPanelUpdate(context: BrowserWindowContext, delay: number) {
  if (downloadPanelUpdateTimers.has(context)) return;
  const timer = setTimeout(() => {
    downloadPanelUpdateTimers.delete(context);
    const pending = pendingDownloadPanelUpdates.get(context);
    if (!pending?.size) { pendingDownloadPanelUpdates.delete(context); return; }
    if (!notificationPanelFor(context)) { clearDownloadPanelUpdates(context); return; }
    const first = pending.entries().next().value as [number, DownloadPanelUpdate] | undefined;
    if (first) { pending.delete(first[0]); sendDownloadPanelUpdate(context, first[1]); }
    if (pending.size) scheduleDownloadPanelUpdate(context, 250);
    else pendingDownloadPanelUpdates.delete(context);
  }, delay);
  downloadPanelUpdateTimers.set(context, timer);
}

function publishDownloadPanelUpdate(context: BrowserWindowContext, update: DownloadPanelUpdate, immediate: boolean) {
  if (!notificationPanelFor(context)) return;
  if (immediate) {
    pendingDownloadPanelUpdates.get(context)?.delete(update.entry.id);
    sendDownloadPanelUpdate(context, update);
    return;
  }
  let pending = pendingDownloadPanelUpdates.get(context);
  if (!pending) { pending = new Map(); pendingDownloadPanelUpdates.set(context, pending); }
  pending.set(update.entry.id, update);
  scheduleDownloadPanelUpdate(context, 0);
}

function readWindowScopedState(): WindowScopedState {
  return {
    mainWindow, tabs, activeTabId, auxiliaryBrowsers, zoomByOrigin, historyWindow, panelView, findBarView, findBarTabId,
    siteAlertView, siteAlertViewReady, siteAlertAnchor, siteAlertContentHeight, siteAlertDismissedPopupsByTab, pendingExternalSchemePrompt,
    addressSuggestionsView,
    addressSuggestionsViewReady, addressSuggestionsOpen, certificateWindow, visibleAddressSuggestions, addressSuggestionAnchor, addressSuggestionGeneration,
    addressSuggestionContentHeight, latestClientSuggestionGeneration, selectedAddressSuggestion, certificateWarnings,
    certificateApprovals, blockedCertificateTabs, lastCommittedUrls, networkErrorPageTabs, offlineRetryTabs,
    mainNavigationGeneration, googleAuthRecoveryByTab, lastGoogleAuthUrlByTab, historyVisitByTab, tabsBeforeRecordingPause,
    pendingPermissionPrompts, permissionPromptCounts, pendingDisplaySourceSelections, recentUserGestureAt,
    blockedPopupTargets, htmlFullscreenTabId, panelHeight, permissionPromptOpen, panelDialogOpen,
    capturePreviewVisible, rendererContentOverlayVisible, selectionView, selectionImage, selectionImagePath,
    selectionTempDirectory, selectionTargetTabId, selectionCleanup, resolveAreaCapture, rejectAreaCapture, clearingForWindowClose,
  };
}

function applyWindowScopedState(state: WindowScopedState) {
  ({ mainWindow, tabs, activeTabId, auxiliaryBrowsers, zoomByOrigin, historyWindow, panelView, findBarView, findBarTabId,
    siteAlertView, siteAlertViewReady, siteAlertAnchor, siteAlertContentHeight, siteAlertDismissedPopupsByTab, pendingExternalSchemePrompt,
    addressSuggestionsView,
    addressSuggestionsViewReady, addressSuggestionsOpen, certificateWindow, visibleAddressSuggestions, addressSuggestionAnchor, addressSuggestionGeneration,
    addressSuggestionContentHeight, latestClientSuggestionGeneration, selectedAddressSuggestion, certificateWarnings,
    certificateApprovals, blockedCertificateTabs, lastCommittedUrls, networkErrorPageTabs, offlineRetryTabs,
    mainNavigationGeneration, googleAuthRecoveryByTab, lastGoogleAuthUrlByTab, historyVisitByTab, tabsBeforeRecordingPause,
    pendingPermissionPrompts, permissionPromptCounts, pendingDisplaySourceSelections, recentUserGestureAt,
    blockedPopupTargets, htmlFullscreenTabId, panelHeight, permissionPromptOpen, panelDialogOpen,
    capturePreviewVisible, rendererContentOverlayVisible, selectionView, selectionImage, selectionImagePath,
    selectionTempDirectory, selectionTargetTabId, selectionCleanup, resolveAreaCapture, rejectAreaCapture, clearingForWindowClose } = state);
}

function resetWindowScopedState() {
  mainWindow = null; tabs = new Map(); activeTabId = null; auxiliaryBrowsers = new Map(); zoomByOrigin = new Map(); historyWindow = null; panelView = null;
  findBarView = null; findBarTabId = null; siteAlertView = null; siteAlertViewReady = false; siteAlertAnchor = null; siteAlertContentHeight = 0;
  siteAlertDismissedPopupsByTab = new Set(); pendingExternalSchemePrompt = null;
  addressSuggestionsView = null; addressSuggestionsViewReady = false; addressSuggestionsOpen = false; certificateWindow = null;
  visibleAddressSuggestions = []; addressSuggestionAnchor = null; addressSuggestionGeneration = 0;
  addressSuggestionContentHeight = 0; latestClientSuggestionGeneration = 0; selectedAddressSuggestion = -1;
  certificateWarnings = new Map(); certificateApprovals = new Map(); blockedCertificateTabs = new Set();
  networkErrorPageTabs = new Set(); offlineRetryTabs = new Map(); mainNavigationGeneration = new Map();
  googleAuthRecoveryByTab = new Map(); lastGoogleAuthUrlByTab = new Map();
  lastCommittedUrls = new Map(); historyVisitByTab = new Map(); tabsBeforeRecordingPause = null;
  pendingPermissionPrompts = new Map(); permissionPromptCounts = new Map(); pendingDisplaySourceSelections = new Map();
  recentUserGestureAt = new Map(); blockedPopupTargets = new Map(); htmlFullscreenTabId = null; panelHeight = TOOLBAR_HEIGHT;
  permissionPromptOpen = false; panelDialogOpen = false; capturePreviewVisible = false; rendererContentOverlayVisible = false;
  selectionView = null; selectionImage = null; selectionImagePath = null; selectionTempDirectory = null;
  selectionTargetTabId = null; selectionCleanup = null; resolveAreaCapture = null; rejectAreaCapture = null; clearingForWindowClose = false;
}

function saveActiveWindowContext() {
  if (activeWindowContext) activeWindowContext.state = readWindowScopedState();
}

function activateWindowContext(context: BrowserWindowContext) {
  if (activeWindowContext === context) return;
  saveActiveWindowContext();
  activeWindowContext = context;
  applyWindowScopedState(context.state);
  layoutTabs();
  emitTabs();
}

function contextForSender(sender: Electron.WebContents): BrowserWindowContext | null {
  if (sender.isDestroyed()) return null;
  for (const context of browserWindowContexts.values()) {
    try {
      if (context.window.isDestroyed()) continue;
      if (!context.window.webContents.isDestroyed() && context.window.webContents === sender) return context;
      const stateMainWindow = context.state.mainWindow;
      if (stateMainWindow && !stateMainWindow.isDestroyed() && !stateMainWindow.webContents.isDestroyed() && stateMainWindow.webContents === sender) return context;
      if ([...context.state.tabs.values()].some((tab) => liveTabWebContents(tab) === sender)) return context;
      if ([...context.state.auxiliaryBrowsers.values()].some((browser) => liveTabWebContents(browser) === sender)) return context;
      for (const candidateView of [context.state.panelView, context.state.findBarView, context.state.siteAlertView, context.state.addressSuggestionsView, context.state.selectionView]) {
        if (liveViewWebContents(candidateView) === sender) return context;
      }
      for (const candidate of [context.state.historyWindow, context.state.certificateWindow]) {
        if (candidate && !candidate.isDestroyed() && !candidate.webContents.isDestroyed() && candidate.webContents === sender) return context;
      }
    } catch { /* Ignore stale window state after a renderer/window has been destroyed. */ }
  }
  return null;
}

app.setName('Bagin');
app.userAgentFallback = cleanNativeUserAgent;
const testUserDataPath = loginE2eMode ? loginE2eUserDataPath : securityE2eMode ? securityE2eUserDataPath : uiZoomE2eMode ? uiZoomE2eUserDataPath : undefined;
if (uiZoomE2eMode && !testUserDataPath) throw new Error('UI zoom E2E requires an isolated userData directory.');
const requestedDevProfilePath = !app.isPackaged ? process.env.BAGIN_DEV_PROFILE_DIR?.trim() : undefined;
const appDataRoot = process.platform === 'linux'
  ? path.join(app.getPath('home'), '.local', 'share')
  : app.getPath('appData');
const installedAppDataPath = path.join(appDataRoot, 'app.bagini.browser');
const appDataPath = testUserDataPath
  ? path.resolve(testUserDataPath)
  : app.isPackaged
    ? installedAppDataPath
    : requestedDevProfilePath
      ? path.resolve(requestedDevProfilePath)
      : path.join(appDataRoot, 'app.bagini.browser-dev');
if (appDataPath === installedAppDataPath && (!app.isPackaged || !!testUserDataPath)) {
  throw new Error('Development and tests cannot use the installed Bagin profile.');
}
app.setPath('userData', appDataPath);
app.setPath('sessionData', appDataPath);
setTranslationDebugLogPath(path.join(appDataPath, 'translation-debug.log'));
const diagnosticLogPath = path.join(appDataPath, 'crash-diagnostics.log');
const lastDiagnosticByKind = new Map<string, number>();

function writeCrashDiagnostic(processType: string, reason: string, errorCode?: unknown) {
  const token = (value: unknown) => typeof value === 'string'
    ? value.replace(/[^A-Za-z0-9_.:-]/g, '_').slice(0, 80)
    : undefined;
  const code = typeof errorCode === 'number' && Number.isFinite(errorCode)
    ? errorCode
    : token(errorCode);
  const key = `${processType}:${reason}:${String(code ?? '')}`;
  const now = Date.now();
  if (now - (lastDiagnosticByKind.get(key) ?? 0) < 5000) return;
  lastDiagnosticByKind.set(key, now);
  try {
    mkdirSync(appDataPath, { recursive: true, mode: 0o700 });
    appendFileSync(diagnosticLogPath, `${JSON.stringify({ at: new Date().toISOString(), processType: token(processType), reason: token(reason), errorCode: code })}\n`, { mode: 0o600 });
  } catch {
    // Diagnostics must never change browser startup or crash handling.
  }
}

// Monitor without intercepting Node's fatal exception behavior. Logs exclude
// exception messages, URLs, page contents and user data.
process.on('uncaughtExceptionMonitor', (error) => {
  writeCrashDiagnostic('main', 'uncaught-exception', (error as NodeJS.ErrnoException).code ?? error.name);
});
app.on('child-process-gone', (_event, details) => {
  writeCrashDiagnostic(details.type, details.reason, details.exitCode);
});
app.on('render-process-gone', (_event, _contents, details) => {
  writeCrashDiagnostic('Renderer', details.reason, details.exitCode);
});

// Diagnostic A/B switch: `BAGIN_DISABLE_GPU=1 npm run dev` disables hardware
// acceleration before Electron becomes ready, without changing normal runs.
if (process.env.BAGIN_DISABLE_GPU === '1') app.disableHardwareAcceleration();
app.commandLine.appendSwitch('disable-background-networking');
app.commandLine.appendSwitch('disable-component-update');
app.commandLine.appendSwitch('disable-domain-reliability');
app.commandLine.appendSwitch('disable-sync');
app.commandLine.appendSwitch('disable-default-apps');
app.commandLine.appendSwitch('no-pings');

const pendingExternalUrls: string[] = [];
const pendingLocalFiles: string[] = [];
let pendingNewWindowRequests = 0;
pendingExternalUrls.push(...webUrlsFromArgs(process.argv));
pendingLocalFiles.push(...localFileUrlsFromArgs(process.argv));

function openExternalUrl(value: string) {
  const target = isWebUrl(value);
  if (!target) return;
  if (!database || !mainWindow) { pendingExternalUrls.push(target.toString()); return; }
  createTab(target.toString());
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.show();
  mainWindow.focus();
}

function openLocalFiles(fileUrls: string[]) {
  if (!database || !mainWindow || mainWindow.isDestroyed() || mainWindow.webContents.isDestroyed()) {
    for (const fileUrl of fileUrls) if (!pendingLocalFiles.includes(fileUrl)) pendingLocalFiles.push(fileUrl);
    return;
  }
  for (const fileUrl of fileUrls) {
    const existing = [...tabs.values()].find((tab) => tab.info.url === fileUrl);
    if (existing) activateTab(existing.info.id);
    else createTab(fileUrl, { localFile: true });
  }
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.show();
  mainWindow.focus();
}

function openPendingLocalFiles() {
  if (!pendingLocalFiles.length) return;
  const fileUrls = pendingLocalFiles.splice(0, pendingLocalFiles.length);
  openLocalFiles(fileUrls);
}

function openPendingExternalUrls() {
  while (pendingExternalUrls.length) {
    const target = pendingExternalUrls.shift();
    if (target) openExternalUrl(target);
  }
}

const pendingExternalSchemePrompts = new Set<string>();
async function promptExternalScheme(value: string) {
  if (pendingExternalSchemePrompts.has(value)) return;
  pendingExternalSchemePrompts.add(value);
  try {
    const scheme = externalSchemeFromUrl(value);
    if (!scheme) return;
    const isTurkish = browserLanguage() === 'tr';
    const label = scheme.replace(/:$/, '');
    if (mainWindow && !mainWindow.isDestroyed() && !mainWindow.webContents.isDestroyed()) {
      const allowed = await new Promise<boolean>((resolve) => {
        if (pendingExternalSchemePrompt) {
          pendingExternalSchemePrompt.resolve(false);
          pendingExternalSchemePrompt = null;
        }
        pendingExternalSchemePrompt = { id: randomUUID(), url: value, label, tabId: activeTabId, resolve };
        syncSiteAlertView({ focus: true });
      });
      if (allowed) await shell.openExternal(value);
      return;
    }
    const options: Electron.MessageBoxOptions = {
      type: 'question',
      title: isTurkish ? 'Dış bağlantı' : 'External link',
      message: isTurkish ? `${label} bağlantısı harici bir uygulamada açılsın mı?` : `Open ${label} link in an external app?`,
      detail: value,
      buttons: [isTurkish ? 'Aç' : 'Open', isTurkish ? 'İptal' : 'Cancel'],
      defaultId: 0,
      cancelId: 1,
      noLink: true,
    };
    const answer = await dialog.showMessageBox(options);
    if (answer.response === 0) await shell.openExternal(value);
  } catch {
    // Prompt or hand-off failed; leave the page untouched.
  } finally {
    pendingExternalSchemePrompts.delete(value);
  }
}

const hasSingleInstanceLock = app.requestSingleInstanceLock();
if (!hasSingleInstanceLock) app.quit();
app.on('second-instance', (_event, argv) => {
  const localFiles = localFileUrlsFromArgs(argv);
  if (argv.includes('--new-window')) {
    if (!database || !mainWindow) pendingNewWindowRequests++;
    else openNewBrowserWindow();
    if (localFiles.length) openLocalFiles(localFiles);
    return;
  }
  const targets = webUrlsFromArgs(argv);
  if (localFiles.length) openLocalFiles(localFiles);
  if (targets.length) for (const target of targets) openExternalUrl(target);
  else if (!localFiles.length && mainWindow && !mainWindow.isDestroyed()) {
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.show();
    mainWindow.focus();
  }
});
app.on('open-url', (event, value) => {
  event.preventDefault();
  openExternalUrl(value);
});
app.on('open-file', (event, filePath) => {
  event.preventDefault();
  openLocalFiles(localFileUrlsFromArgs([filePath]));
});

function isWebUrl(value: string): URL | null {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' || url.protocol === 'http:' ? url : null;
  } catch {
    return null;
  }
}

function parseLoginCsv(source: string): { origin: string; username: string; password: string }[] {
  const input = source.replace(/^\uFEFF/, '');
  const delimiter = ((input.split(/\r?\n/, 1)[0].match(/;/g) ?? []).length > (input.split(/\r?\n/, 1)[0].match(/,/g) ?? []).length) ? ';' : ',';
  const rows: string[][] = []; let row: string[] = []; let cell = ''; let quoted = false;
  for (let i = 0; i < input.length; i++) { const ch = input[i]; if (ch === '"' && quoted && input[i + 1] === '"') { cell += '"'; i++; } else if (ch === '"') quoted = !quoted; else if (ch === delimiter && !quoted) { row.push(cell); cell = ''; } else if ((ch === '\n' || ch === '\r') && !quoted) { if (ch === '\r' && input[i + 1] === '\n') i++; row.push(cell); cell = ''; if (row.some(Boolean)) rows.push(row); row = []; } else cell += ch; }
  if (quoted) throw new Error('CSV tırnakları tamamlanmamış.'); row.push(cell); if (row.some(Boolean)) rows.push(row);
  const headers = (rows.shift() ?? []).map((v) => v.trim().toLowerCase().replace(/[ _-]/g, ''));
  const index = (...names: string[]) => headers.findIndex((h) => names.includes(h));
  const urlAt = index('url','website','hostname','origin'), userAt = index('username','login','email','user'), passAt = index('password');
  if (urlAt < 0 || userAt < 0 || passAt < 0) throw new Error('CSV başlıklarında url, username ve password sütunları gerekli.');
  const result: { origin: string; username: string; password: string }[] = [];
  for (const values of rows) { try { const url = new URL(values[urlAt]); if (url.protocol !== 'https:' || !values[userAt]?.trim() || !values[passAt]) continue; result.push({ origin: url.origin, username: values[userAt], password: values[passAt] }); } catch { /* invalid row */ } }
  return result;
}

function isTrustedAppUiUrl(value: string): boolean {
  try {
    const url = new URL(value);
    if (!app.isPackaged && url.origin === 'http://127.0.0.1:1420') return true;
    return url.protocol === 'file:' && trustedUiFiles.has(path.resolve(fileURLToPath(url)));
  } catch { return false; }
}

function isNetworkErrorPageUrl(value: string): boolean {
  try { return new URL(value).protocol === 'file:' && path.resolve(fileURLToPath(new URL(value))) === networkErrorPagePath; }
  catch { return false; }
}

function safeDownloadFileName(value: string): string {
  const leaf = path.basename(String(value).replace(/[\\/]+/g, '/'))
    .replace(/[\0-\x1f<>:"/\\|?*]/g, '_')
    .replace(/[. ]+$/g, '')
    .slice(0, 180);
  if (!leaf || leaf === '.' || leaf === '..') return 'download';
  return /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(leaf) ? `_${leaf}` : leaf;
}

function cleanupLegacyCaptureFiles() {
  const tempDirectory = app.getPath('temp');
  const currentUid = typeof process.getuid === 'function' ? process.getuid() : null;
  for (const name of readdirSync(tempDirectory)) {
    if (!/^bagin-area-\d+\.png$/.test(name)) continue;
    const target = path.join(tempDirectory, name);
    try {
      const info = lstatSync(target);
      if (!info.isFile() || (currentUid !== null && info.uid !== currentUid)) continue;
      unlinkSync(target);
    } catch { /* Ignore stale files that disappeared or are not accessible. */ }
  }
}

function uniqueDownloadPath(directory: string, fileName: string): string {
  const parsed = path.parse(safeDownloadFileName(fileName));
  let candidate = path.resolve(directory, `${parsed.name}${parsed.ext}`);
  let suffix = 1;
  while (existsSync(candidate)) {
    candidate = path.resolve(directory, `${parsed.name} (${suffix++})${parsed.ext}`);
  }
  if (path.dirname(candidate) !== path.resolve(directory)) throw new Error('İndirme yolu geçersiz.');
  return candidate;
}

function resolveInput(input: string): string {
  const value = input.trim();
  if (value.length > 8192) throw new Error('Adres çok uzun.');
  const settingsPage = parseSettingsPageUrl(value);
  if (settingsPage) return settingsPage.url;
  if (value === 'bagini://newtab' || value === 'bagini://downloads' || value === 'bagini://history') return value;
  if (!value) {
    const template = database.searchEngines().find((engine) => engine.id === database.settings().searchEngine)?.template;
    const base = (template ?? 'https://duckduckgo.com/?q={query}').split('{query}')[0];
    return new URL(base).toString();
  }
  if (value.includes(' ')) return database.searchUrl(value);
  const explicitWebUrl = /^https?:\/\//i.test(value);
  if (/^[a-z][a-z\d+.-]*:\/\//i.test(value) && !explicitWebUrl) return database.searchUrl(value);
  const url = isWebUrl(explicitWebUrl ? value : `https://${value}`);
  if (!url || url.username || url.password) return database.searchUrl(value);
  const looksLikeHost = url.hostname === 'localhost' || url.hostname.includes('.') || url.hostname.includes(':');
  return looksLikeHost ? url.toString() : database.searchUrl(value);
}

function addressSuggestions(queryInput: string): AddressSuggestion[] {
  const query = queryInput.trim().slice(0, 256);
  if (!query) return [];
  const local = database.addressSuggestions(query);
  const suggestions: AddressSuggestion[] = [];
  const looksLikeAddress = !/\s/.test(query) && (/^https?:\/\//i.test(query) || /^www\./i.test(query) || /^[\w-]+(?:\.[\w-]+)+(?:[:/]|$)/.test(query));
  if (looksLikeAddress) {
    const target = isWebUrl(resolveInput(query));
    if (target && !target.username && !target.password) suggestions.push({ title: target.hostname, url: target.toString(), source: 'direct' });
  }
  for (const item of local) {
    if (suggestions.some((suggestion) => suggestion.url === item.url)) continue;
    suggestions.push(item);
  }
  suggestions.push({ title: query, url: database.searchUrl(query), source: 'search' });
  return suggestions;
}

function cancelSearchSuggestions(requestId?: number) {
  const active = activeSearchSuggestionRequest;
  if (!active || (requestId !== undefined && active.id !== requestId)) return;
  activeSearchSuggestionRequest = null;
  active.controller.abort();
}

async function searchSuggestions(queryInput: string, requestId = 0): Promise<AddressSuggestion[]> {
  cancelSearchSuggestions();
  const query = queryInput.trim();
  if (!query || query.length > 120 || /[\u0000-\u001f]/.test(query)) return [];
  const engineId = database.settings().searchEngine;
  let endpoint: URL;
  switch (engineId) {
    case 'google':
      endpoint = new URL('https://suggestqueries.google.com/complete/search');
      endpoint.searchParams.set('client', 'firefox');
      endpoint.searchParams.set('hl', browserLanguage());
      endpoint.searchParams.set('q', query);
      break;
    case 'duckduckgo':
      endpoint = new URL('https://duckduckgo.com/ac/');
      endpoint.searchParams.set('q', query);
      endpoint.searchParams.set('type', 'list');
      break;
    case 'startpage':
      endpoint = new URL('https://www.startpage.com/suggestions');
      endpoint.searchParams.set('q', query);
      break;
    case 'brave':
      endpoint = new URL('https://search.brave.com/api/suggest');
      endpoint.searchParams.set('q', query);
      break;
    case 'yandex':
      endpoint = new URL('https://suggest.yandex.com/suggest-ya.cgi');
      endpoint.searchParams.set('part', query);
      endpoint.searchParams.set('v', '4');
      endpoint.searchParams.set('uil', 'en');
      break;
    default:
      // Custom engines do not define a suggestion endpoint. Keep their local
      // matches and direct search action without guessing a third-party API.
      return [];
  }

  const controller = new AbortController();
  const request = { id: requestId, controller };
  activeSearchSuggestionRequest = request;
  const timeout = setTimeout(() => controller.abort(), 1200);
  try {
    const response = await fetch(endpoint, {
      signal: controller.signal,
      redirect: 'error',
      headers: { accept: 'application/json, text/plain;q=0.9, */*;q=0.1' },
    });
    if (!response.ok) return [];
    const body = await response.text();
    if (body.length > 64 * 1024) return [];
    let payload: unknown;
    try { payload = JSON.parse(body); }
    catch {
      const jsonp = body.match(/^\s*[\w.$]+\s*\((.*)\)\s*;?\s*$/s);
      if (!jsonp) return [];
      try { payload = JSON.parse(jsonp[1]); } catch { return []; }
    }

    let values: unknown[] = [];
    if (Array.isArray(payload)) {
      const nested = payload[1];
      if (Array.isArray(nested)) values = nested;
      else if (typeof nested === 'string') values = [nested];
      else values = payload;
    } else if (payload && typeof payload === 'object') {
      const record = payload as Record<string, unknown>;
      values = Array.isArray(record.suggestions) ? record.suggestions : Array.isArray(record.items) ? record.items : [];
    }
    const phrases = values.map((value) => {
      if (typeof value === 'string') return value;
      if (Array.isArray(value) && typeof value[0] === 'string') return value[0];
      if (value && typeof value === 'object') {
        const record = value as Record<string, unknown>;
        for (const key of ['phrase', 'query', 'text', 'value']) if (typeof record[key] === 'string') return record[key] as string;
      }
      return '';
    }).map((value) => value.trim()).filter((value) => value.length > 1 && value.length <= 200);
    return [...new Set(phrases)].slice(0, 5).map((phrase) => ({ title: phrase, url: database.searchUrl(phrase), source: 'search-suggestion' as const }));
  } catch {
    return [];
  } finally {
    clearTimeout(timeout);
    if (activeSearchSuggestionRequest === request) activeSearchSuggestionRequest = null;
  }
}

function emit(channel: string, payload: unknown) {
  if (channel === 'downloads-changed') {
    saveActiveWindowContext();
    for (const context of browserWindowContexts.values()) {
      const state = context.state;
      for (const tab of state.tabs.values()) {
        const contents = liveTabWebContents(tab);
        if (tab.info.url === 'bagini://downloads' && contents) {
          contents.send('bagini:event:downloads-changed', payload);
        }
      }
    }
    return;
  }
  const send = (window: BrowserWindow | null) => {
    if (window && !window.isDestroyed() && !window.webContents.isDestroyed()) {
      window.webContents.send(`bagini:event:${channel}`, payload);
    }
  };
  const sendView = (view: WebContentsView | null) => {
    liveViewWebContents(view)?.send(`bagini:event:${channel}`, payload);
  };
  const broadcast = channel === 'settings-changed' || channel === 'search-engines-changed' || channel === 'update-status' || channel === 'history-changed';
  saveActiveWindowContext();
  const contexts = broadcast ? [...browserWindowContexts.values()] : activeWindowContext ? [activeWindowContext] : [];
  for (const context of contexts) {
    const state = context.state;
    send(state.mainWindow);
    send(state.historyWindow);
    sendView(state.panelView);
    sendView(state.findBarView);
    sendView(state.siteAlertView);
    for (const browser of state.auxiliaryBrowsers.values()) send(browser.window);
    if (channel === 'settings-changed' || channel === 'update-status' || channel === 'history-changed') {
      for (const tab of state.tabs.values()) {
      const shouldSend = channel === 'settings-changed'
        ? tab.info.url === 'bagini://newtab' || parseSettingsPageUrl(tab.info.url) !== null || tab.info.url === 'bagini://downloads' || tab.info.url === 'bagini://history'
        : channel === 'update-status' ? parseSettingsPageUrl(tab.info.url) !== null
          : tab.info.url === 'bagini://history';
      if (shouldSend) {
        liveTabWebContents(tab)?.send(`bagini:event:${channel}`, payload);
      }
      }
    }
  }
}

function emitDownloadChanged(entry: DownloadEntry, speedBytesPerSecond = 0, started = false, updateToolbarState = true) {
  saveActiveWindowContext();
  for (const context of browserWindowContexts.values()) {
    const state = context.state;
    if (updateToolbarState && state.mainWindow && !state.mainWindow.isDestroyed() && !state.mainWindow.webContents.isDestroyed()) {
      state.mainWindow.webContents.send('bagini:event:download-changed', { ...downloadEntryForUi(entry), speedBytesPerSecond, started });
    }
    publishDownloadPanelUpdate(context, { entry, speedBytesPerSecond, started }, updateToolbarState);
    const visibleDownloadsTab = state.activeTabId ? state.tabs.get(state.activeTabId) : undefined;
    const visibleDownloadsContents = visibleDownloadsTab ? liveTabWebContents(visibleDownloadsTab) : null;
    if (visibleDownloadsTab?.info.url === 'bagini://downloads' && visibleDownloadsContents) {
      visibleDownloadsContents.send('bagini:event:download-changed', downloadEntryForUi(entry));
    }
  }
}

function getBrowserSession(): Electron.Session {
  if (!browserSession) throw new Error('Tarayıcı oturumu henüz başlatılmadı.');
  return browserSession;
}

function clientRuntime() {
  return {
    chromeVersion: process.versions.chrome,
    appVersion: packageInfo.version ?? app.getVersion(),
    electronVersion: process.versions.electron,
    platform: process.platform,
    arch: process.arch,
  };
}

function configureClientHints(contents: Electron.WebContents, navigationUrl = contents.getURL(), allowApply = true) {
  if (contents.isDestroyed()) return;
  const identity = clientIdentityForUrl(navigationUrl);
  const current = clientHintOverrides.get(contents);
  transitionClientIdentity(identity, current, (siteIdentity) => {
    const userAgent = chromeCompatibleUserAgent;
    const metadata = metadataForIdentity(clientRuntime(), siteIdentity);
    contents.setUserAgent(userAgent);
    clientHintOverrides.set(contents, siteIdentity);
    try {
      if (!contents.debugger.isAttached()) contents.debugger.attach('1.3');
      void contents.debugger.sendCommand('Emulation.setUserAgentOverride', {
        userAgent,
        platform: metadata.navigatorPlatform,
        userAgentMetadata: metadata.userAgentMetadata,
      }).catch(() => {
        if (clientHintOverrides.get(contents) === siteIdentity && !contents.isDestroyed() && contents.debugger.isAttached()) contents.debugger.detach();
        writeCrashDiagnostic('Browser', 'client-hints-setup-failed');
      });
    } catch {
      writeCrashDiagnostic('Browser', 'client-hints-attach-failed');
      if (!contents.isDestroyed() && contents.debugger.isAttached()) contents.debugger.detach();
    }
  }, () => {
    if (current === 'bagin' || /(?:Bagin(?:i)?|Electron)\//i.test(contents.getUserAgent())) {
      contents.setUserAgent(cleanNativeUserAgent);
      if (current === 'bagin' && contents.debugger.isAttached()) contents.debugger.detach();
    }
    clientHintOverrides.delete(contents);
  }, allowApply);
}

function loadUrlWithClientIdentity(contents: Electron.WebContents, target: string): Promise<void> {
  configureClientHints(contents, target);
  return contents.loadURL(target);
}

function watchNativeFrameIdentityReset(contents: Electron.WebContents) {
  if (contents.isDestroyed() || clientIdentityFrameWatchers.has(contents)) return;
  clientIdentityFrameWatchers.add(contents);
  contents.on('will-frame-navigate', (details) => {
    if (shouldResetNativeFrameIdentity(details)) configureClientHints(contents, details.url, false);
  });
}

const COMPOUND_COOKIE_SUFFIXES = new Set(['co.uk', 'org.uk', 'ac.uk', 'com.au', 'net.au', 'org.au', 'co.jp', 'com.br', 'com.tr', 'org.tr', 'net.tr', 'gov.tr', 'co.nz', 'co.in', 'com.cn']);

function cookieSiteKey(value: string): string | null {
  try {
    const labels = new URL(value).hostname.toLowerCase().replace(/\.$/, '').split('.').filter(Boolean);
    if (labels.length < 2) return labels[0] ?? null;
    const suffix = labels.slice(-2).join('.');
    return labels.slice(-(COMPOUND_COOKIE_SUFFIXES.has(suffix) ? 3 : 2)).join('.');
  } catch { return null; }
}

function installAdBlocker() {
  const webRequest = getBrowserSession().webRequest;
  const nativeLowEntropyClientHints = buildNativeLowEntropyClientHints({ chromeVersion: process.versions.chrome, platform: process.platform });
  const cachedAcceptLanguage = acceptLanguageHeaderForLocale(app.getLocale());
  const baginUserAgentMetadata = metadataForIdentity(clientRuntime(), 'bagin').userAgentMetadata;
  webRequest.onBeforeRequest({ urls: ['http://*/*', 'https://*/*'] }, (details, callback) => {
    const fromLocalFile = details.initiatorOrigin?.startsWith('file:') || details.frame?.url.startsWith('file:');
    if (!adBlockEnabled || details.resourceType === 'mainFrame' || fromLocalFile) {
      callback({});
      return;
    }
    let host = '';
    try { host = new URL(details.url).hostname.toLowerCase().replace(/\.$/, ''); } catch { callback({}); return; }
    const blocked = blockedAdDomains.some((domain) => host === domain || host.endsWith(`.${domain}`));
    callback({ cancel: blocked });
  });
  webRequest.onBeforeSendHeaders({ urls: ['http://*/*', 'https://*/*'] }, (details, callback) => {
    let headers = { ...details.requestHeaders };
    const identity = clientIdentityForUrl(details.url);
    const fromLocalFile = details.initiatorOrigin?.startsWith('file:') || details.frame?.url.startsWith('file:');
    if (identity === 'bagin' && !fromLocalFile) {
      for (const key of Object.keys(headers)) if (key.toLowerCase() === 'accept-language') delete headers[key];
      headers['Accept-Language'] = cachedAcceptLanguage;
      headers = requestHeadersForUrl(details.url, headers, chromeCompatibleUserAgent, baginUserAgentMetadata);
    } else if (identity === 'native' && !fromLocalFile) {
      headers = applyNativeRequestHeaders(
        details.url,
        headers,
        nativeLowEntropyClientHints,
        cachedAcceptLanguage,
        googleAuthFirefoxUserAgent,
        cleanNativeUserAgent,
      );
    }
    if (thirdPartyCookiesBlockedEnabled && details.initiatorOrigin) {
      const initiator = cookieSiteKey(details.initiatorOrigin);
      const destination = cookieSiteKey(details.url);
      if (initiator && destination && initiator !== destination) {
        for (const key of Object.keys(headers)) if (key.toLowerCase() === 'cookie') delete headers[key];
      }
    }
    callback({ requestHeaders: headers });
  });
  webRequest.onHeadersReceived({ urls: ['http://*/*', 'https://*/*'] }, (details, callback) => {
    let responseHeaders = details.responseHeaders;
    let changed = false;
    if (thirdPartyCookiesBlockedEnabled && details.initiatorOrigin) {
      const initiator = cookieSiteKey(details.initiatorOrigin);
      const destination = cookieSiteKey(details.url);
      if (initiator && destination && initiator !== destination) {
        responseHeaders = Object.fromEntries(
          Object.entries(responseHeaders ?? {}).filter(([key]) => key.toLowerCase() !== 'set-cookie' && key.toLowerCase() !== 'set-cookie2'),
        );
        changed = true;
      }
    }
    if ((details.resourceType === 'mainFrame' || details.resourceType === 'subFrame') && isGoogleAuthNativeUrl(details.url)) {
      const strippedHints = stripGoogleAuthClientHintResponseHeaders(responseHeaders);
      if (strippedHints.changed) {
        responseHeaders = strippedHints.responseHeaders;
        changed = true;
      }
      if (shouldApplyGoogleAuthWebAuthnPolicy({
        webauthnEnabled: Boolean(database?.settings().webauthnEnabled),
        isGoogleAuthUrl: true,
        resourceType: details.resourceType,
      })) {
        responseHeaders = applyWebAuthnPermissionsPolicy(responseHeaders);
        changed = true;
      }
    }
    callback(changed ? { responseHeaders } : {});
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

async function withHiddenScrollbars<T>(contents: Electron.WebContents, action: () => Promise<T>): Promise<T> {
  const wasAttached = contents.debugger.isAttached();
  let attachedHere = false;
  let usedCdp = false;
  let cssKey: string | null = null;
  try {
    try {
      if (!wasAttached) {
        contents.debugger.attach('1.3');
        attachedHere = true;
      }
      await contents.debugger.sendCommand('Emulation.setScrollbarsHidden', { hidden: true });
      usedCdp = true;
    } catch {
      if (attachedHere && !contents.isDestroyed() && contents.debugger.isAttached()) {
        try { contents.debugger.detach(); } catch { /* ignore detach failure */ }
        attachedHere = false;
      }
      if (!contents.isDestroyed()) {
        cssKey = await contents.insertCSS(
          'html, body { scrollbar-width: none !important; } ::-webkit-scrollbar { display: none !important; width: 0 !important; height: 0 !important; }',
          { cssOrigin: 'user' },
        ).catch(() => null);
      }
    }
    await new Promise((resolve) => setTimeout(resolve, 32));
    return await action();
  } finally {
    if (usedCdp && !contents.isDestroyed() && contents.debugger.isAttached()) {
      await contents.debugger.sendCommand('Emulation.setScrollbarsHidden', { hidden: false }).catch(() => undefined);
    }
    if (attachedHere && !contents.isDestroyed() && contents.debugger.isAttached()) {
      try { contents.debugger.detach(); } catch { /* ignore detach failure */ }
    }
    if (cssKey && !contents.isDestroyed()) {
      await contents.removeInsertedCSS(cssKey).catch(() => undefined);
    }
  }
}

function extractPhysicalBitmap(image: Electron.NativeImage): { bitmap: Buffer; width: number; height: number } {
  const factors = typeof image.getScaleFactors === 'function' ? image.getScaleFactors() : [1];
  const scaleFactor = Math.max(1, ...factors.filter((value) => Number.isFinite(value) && value > 0));
  const sized = typeof image.getSize === 'function' ? image.getSize(scaleFactor) : image.getSize();
  const bitmap = image.toBitmap({ scaleFactor });
  if (sized.width > 0 && sized.height > 0 && bitmap.length >= sized.width * sized.height * 4) {
    return { bitmap, width: sized.width, height: sized.height };
  }
  const baseSize = image.getSize();
  return { bitmap: image.toBitmap(), width: baseSize.width, height: baseSize.height };
}

async function readDocumentMetrics(contents: Electron.WebContents): Promise<DocumentMetrics> {
  const raw = await contents.executeJavaScript(buildReadDocumentMetricsScript(), true) as Partial<DocumentMetrics> | null;
  if (!raw || typeof raw !== 'object') throw new Error('Sayfa boyutları alınamadı.');
  const viewportWidth = Math.max(1, Math.floor(Number(raw.viewportWidth) || 0));
  const viewportHeight = Math.max(1, Math.floor(Number(raw.viewportHeight) || 0));
  const docWidth = Math.max(viewportWidth, Math.ceil(Number(raw.docWidth) || viewportWidth));
  const docHeight = Math.max(viewportHeight, Math.ceil(Number(raw.docHeight) || viewportHeight));
  const scrollX = Math.max(0, Number(raw.scrollX) || 0);
  const scrollY = Math.max(0, Number(raw.scrollY) || 0);
  const dpr = Number.isFinite(raw.dpr) && Number(raw.dpr) > 0 ? Number(raw.dpr) : 1;
  return { viewportWidth, viewportHeight, docWidth, docHeight, scrollX, scrollY, dpr };
}

async function captureStitchedRegion(contents: Electron.WebContents, requested: CaptureRect | 'full'): Promise<string> {
  if (contents.isDestroyed()) throw new Error('Ekran görüntüsü alınacak sekme kapandı.');
  return withHiddenScrollbars(contents, async () => {
    if (contents.isDestroyed()) throw new Error('Ekran görüntüsü alınacak sekme kapandı.');
    const metrics = await readDocumentMetrics(contents);
    const fullPage = requested === 'full';
    const target = fullPage
      ? { x: 0, y: 0, width: metrics.docWidth, height: metrics.docHeight }
      : clampCaptureRect(requested, metrics.docWidth, metrics.docHeight);
    const slices = planCaptureSlices(target, metrics);
    const scripts = buildCaptureSessionScripts(`bagin-capture-${randomUUID()}`);
    await contents.executeJavaScript(scripts.init, true);
    try {
      const captured: CapturedBitmapSlice[] = [];
      for (let index = 0; index < slices.length; index += 1) {
        if (contents.isDestroyed()) throw new Error('Ekran görüntüsü alınırken sekme kapandı.');
        const slice = slices[index];
        const actual = await contents.executeJavaScript(
          scripts.prepareSlice(slice.scrollX, slice.scrollY, {
            isFirstSlice: index === 0,
            isLastRow: slice.isLastRow,
            fullPage,
          }),
          true,
        ) as { actualScrollX?: number; actualScrollY?: number } | null;
        await new Promise((resolve) => setTimeout(resolve, 32));
        if (contents.isDestroyed()) throw new Error('Ekran görüntüsü alınırken sekme kapandı.');
        const image = await contents.capturePage();
        if (image.isEmpty()) throw new Error('Ekran görüntüsü dilimi alınamadı.');
        const physical = extractPhysicalBitmap(image);
        captured.push({
          docX: slice.docX,
          docY: slice.docY,
          docWidth: slice.docWidth,
          docHeight: slice.docHeight,
          actualScrollX: Number.isFinite(actual?.actualScrollX) ? Number(actual?.actualScrollX) : slice.scrollX,
          actualScrollY: Number.isFinite(actual?.actualScrollY) ? Number(actual?.actualScrollY) : slice.scrollY,
          bitmap: physical.bitmap,
          bitmapWidth: physical.width,
          bitmapHeight: physical.height,
        });
      }
      const stitched = stitchBitmapSlices(target, metrics, captured);
      return nativeImage.createFromBitmap(stitched.bitmap, {
        width: stitched.width,
        height: stitched.height,
        scaleFactor: 1,
      }).toPNG().toString('base64');
    } finally {
      if (!contents.isDestroyed()) {
        await contents.executeJavaScript(scripts.restore, true).catch(() => undefined);
      }
    }
  });
}

function cleanupSelectionForContext(
  context: BrowserWindowContext | null,
  settle: { kind: 'resolve'; value: string | null } | { kind: 'reject'; error: Error } | { kind: 'none' } = { kind: 'resolve', value: null },
) {
  if (!context) return;
  if (activeWindowContext === context) saveActiveWindowContext();
  const state = context.state;
  const detach = state.selectionCleanup;
  state.selectionCleanup = null;
  const opened = state.selectionView;
  state.selectionView = null;
  state.selectionImage = null;
  const imagePath = state.selectionImagePath;
  state.selectionImagePath = null;
  const tempDir = state.selectionTempDirectory;
  state.selectionTempDirectory = null;
  state.selectionTargetTabId = null;
  const pendingResolve = state.resolveAreaCapture;
  const pendingReject = state.rejectAreaCapture;
  state.resolveAreaCapture = null;
  state.rejectAreaCapture = null;
  if (activeWindowContext === context) applyWindowScopedState(state);

  try { detach?.(); } catch { /* best-effort listener cleanup */ }
  if (opened) {
    try {
      if (!context.window.isDestroyed()) context.window.contentView.removeChildView(opened);
      liveViewWebContents(opened)?.close();
    } catch { /* best-effort close */ }
  }
  if (imagePath) {
    try { unlinkSync(imagePath); } catch { /* temporary capture may already be removed */ }
  }
  if (tempDir) {
    try { rmSync(tempDir, { recursive: true, force: true }); } catch { /* best-effort cleanup */ }
  }

  if (settle.kind === 'resolve') pendingResolve?.(settle.value);
  else if (settle.kind === 'reject') pendingReject?.(settle.error);
}

async function captureSelectedArea(): Promise<string | null> {
  saveActiveWindowContext();
  const ownerContext = activeWindowContext;
  const ownerWindow = mainWindow;
  if (!ownerContext || !ownerWindow || ownerWindow.isDestroyed() || selectionView) {
    throw new Error('Alan seçimi şu anda kullanılamıyor.');
  }
  const tab = activeTabId ? tabs.get(activeTabId) : null;
  const contents = tab ? liveTabWebContents(tab) : null;
  if (!tab || !contents) throw new Error('Alan seçimi için açık bir sekme gerekli.');
  const viewBounds = tab.view.getBounds();
  if (!tab.view.getVisible() || viewBounds.width < 1 || viewBounds.height < 1) {
    throw new Error('Ekran görüntüsü alınamadı, sayfa henüz yüklenmedi');
  }
  const metrics = await readDocumentMetrics(contents);
  const overlayBounds = {
    x: viewBounds.x,
    y: viewBounds.y,
    width: Math.max(1, viewBounds.width),
    height: Math.max(1, viewBounds.height),
  };

  return new Promise((resolve, reject) => {
    const state = ownerContext.state;
    state.resolveAreaCapture = resolve;
    state.rejectAreaCapture = reject;
    state.selectionTargetTabId = tab.info.id;
    let openedSelection: WebContentsView;
    try {
      openedSelection = new WebContentsView({
        webPreferences: {
          preload: path.join(here, 'preload.cjs'),
          nodeIntegration: false,
          contextIsolation: true,
          sandbox: true,
          webSecurity: true,
        },
      });
      openedSelection.setBackgroundColor('#00000000');
      openedSelection.setBounds(overlayBounds);
      openedSelection.setVisible(false);
    } catch (error) {
      cleanupSelectionForContext(ownerContext, {
        kind: 'reject',
        error: error instanceof Error ? error : new Error(String(error)),
      });
      return;
    }

    state.selectionView = openedSelection;
    if (activeWindowContext === ownerContext) applyWindowScopedState(state);

    const cancelOverlay = () => cleanupSelectionForContext(ownerContext, { kind: 'resolve', value: null });
    const onClosed = () => cleanupSelectionForContext(ownerContext, { kind: 'resolve', value: null });
    const onOwnerResize = () => cancelOverlay();
    const onOwnerMinimizeOrClose = () => cancelOverlay();
    const onContentsGone = () => cancelOverlay();
    const onContentsNavigate = () => cancelOverlay();
    state.selectionCleanup = () => {
      liveViewWebContents(openedSelection)?.removeListener('destroyed', onClosed);
      if (!ownerWindow.isDestroyed()) {
        ownerWindow.removeListener('resize', onOwnerResize);
        ownerWindow.removeListener('minimize', onOwnerMinimizeOrClose);
        ownerWindow.removeListener('close', onOwnerMinimizeOrClose);
      }
      if (!contents.isDestroyed()) {
        contents.removeListener('destroyed', onContentsGone);
        contents.removeListener('did-navigate', onContentsNavigate);
      }
    };

    openedSelection.webContents.once('destroyed', onClosed);
    ownerWindow.on('resize', onOwnerResize);
    ownerWindow.on('minimize', onOwnerMinimizeOrClose);
    ownerWindow.on('close', onOwnerMinimizeOrClose);
    contents.on('destroyed', onContentsGone);
    contents.on('did-navigate', onContentsNavigate);

    void openedSelection.webContents.loadFile(path.join(here, '../electron/capture-area.html'), {
      query: {
        scrollX: String(metrics.scrollX),
        scrollY: String(metrics.scrollY),
        docWidth: String(metrics.docWidth),
        docHeight: String(metrics.docHeight),
        viewportWidth: String(metrics.viewportWidth),
        viewportHeight: String(metrics.viewportHeight),
        language: browserLanguage(),
      },
    }).then(() => {
      const liveSelection = liveViewWebContents(openedSelection);
      if (ownerWindow.isDestroyed() || !liveSelection || ownerContext.state.selectionView !== openedSelection) {
        throw new Error('Alan seçimi penceresi kapandı.');
      }
      ownerWindow.contentView.addChildView(openedSelection);
      openedSelection.setBounds(overlayBounds);
      openedSelection.setVisible(true);
      liveSelection.focus();
    }).catch((error) => {
      cleanupSelectionForContext(ownerContext, {
        kind: 'reject',
        error: error instanceof Error ? error : new Error(String(error)),
      });
    });
  });
}

async function captureScreenshot(mode: string): Promise<string | null> {
  if (mode === 'area') return captureSelectedArea();
  if (mode === 'tab') {
    const tab = activeTabId ? tabs.get(activeTabId) : null;
    if (!tab) throw new Error('Ekran görüntüsü alınacak etkin sekme yok.');
    const owner = mainWindow;
    if (!owner || owner.isDestroyed() || owner.getContentBounds().width < 1 || owner.getContentBounds().height < 1) {
      throw new Error('Ekran görüntüsü alınamadı, sayfa henüz yüklenmedi');
    }
    const contents = tab.view.webContents;
    const pageBounds = tab.view.getBounds();
    if (!contents.getURL() || !tab.view.getVisible() || pageBounds.width < 1 || pageBounds.height < 1) {
      throw new Error('Ekran görüntüsü alınamadı, sayfa henüz yüklenmedi');
    }
    if (contents.isLoading()) {
      await new Promise<void>((resolve) => {
        const done = () => { clearTimeout(timer); contents.removeListener('did-stop-loading', done); resolve(); };
        const timer = setTimeout(done, 5000);
        contents.once('did-stop-loading', done);
      });
      if (contents.isLoading()) throw new Error('Ekran görüntüsü alınamadı, sayfa henüz yüklenmedi');
    }
    const image = await withHiddenScrollbars(contents, () => contents.capturePage());
    if (image.isEmpty() || isBlankOrWhiteScreenshot(image)) throw new Error('Ekran görüntüsü alınamadı, sayfa henüz yüklenmedi');
    return image.toPNG().toString('base64');
  }
  if (mode === 'screen') {
    const tab = activeTabId ? tabs.get(activeTabId) : null;
    const contents = tab ? liveTabWebContents(tab) : null;
    if (!tab || !contents) throw new Error('Tam sayfa görüntüsü için açık bir sekme gerekli.');
    return captureStitchedRegion(contents, 'full');
  }
  if (mode === 'window') {
    const image = await captureDesktopSource('window');
    return image.toPNG().toString('base64');
  }
  throw new Error('Bilinmeyen ekran görüntüsü türü.');
}

function isBlankOrWhiteScreenshot(image: Electron.NativeImage): boolean {
  const { width, height } = image.getSize();
  const bitmap = image.toBitmap();
  if (width < 1 || height < 1 || bitmap.length < width * height * 4) return true;
  for (let i = 0; i < width * height * 4; i += 4) {
    const blue = bitmap[i]; const green = bitmap[i + 1]; const red = bitmap[i + 2]; const alpha = bitmap[i + 3];
    if (alpha > 8 && (red < 248 || green < 248 || blue < 248)) return false;
  }
  return true;
}

function screenshotBuffer(value: unknown): Buffer {
  if (typeof value !== 'string' || value.length < 16 || value.length > 100_000_000) {
    throw new Error('Ekran görüntüsü verisi geçersiz veya çok büyük.');
  }
  const image = Buffer.from(value, 'base64');
  if (image.length === 0 || nativeImage.createFromBuffer(image).isEmpty()) throw new Error('PNG görüntüsü okunamadı.');
  return image;
}

function tabSnapshot(state: WindowScopedState = readWindowScopedState()) {
  const storedPermissions = database.sitePermissions();
  return {
    tabs: mapLiveTabs(state.tabs.values(), (tab, contents) => {
      const bookmarkUrl = bookmarkableUrl(tab);
      const history = contents.navigationHistory;
      return {
        ...tab.info,
        zoom: Math.round(contents.getZoomFactor() * 100),
        ...navigationAvailability(history ?? { canGoBack: () => false, canGoForward: () => false }),
        bookmarkable: bookmarkUrl !== null,
        bookmarked: bookmarkUrl !== null && database.bookmarkByUrl(bookmarkUrl) !== null,
        errorPage: networkErrorPageTabs.has(tab.info.id) || certificateWarnings.has(tab.info.id),
        loading: tab.isLoading,
        refreshSequence: tab.refreshSequence,
        permissionPending: !!normalizePermissionOrigin(tab.info.url) && state.pendingPermissionPrompts.has(normalizePermissionOrigin(tab.info.url)!),
        permissionBlocked: storedPermissions.some((item) => item.origin === normalizePermissionOrigin(tab.info.url) && item.setting === 'block'),
        blockedPopups: state.blockedPopupTargets.get(tab.info.id)?.length ?? 0,
        blockedPopupTargets: [...(state.blockedPopupTargets.get(tab.info.id) ?? [])],
      };
    }),
    activeId: state.activeTabId,
    canReopenClosedTab: closedTabStack.size > 0,
  };
}

function browserLanguage(): 'tr' | 'en' {
  return database?.settings().language === 'en' ? 'en' : 'tr';
}

function resolvedColorTheme(): 'light' | 'dark' {
  const theme = database?.settings().theme;
  return theme === 'light' || theme === 'dark' ? theme : nativeTheme.shouldUseDarkColors ? 'dark' : 'light';
}

function syncThemeLogo() {
  const logoPath = path.join(here, `../src/assets/bagin-logo-${resolvedColorTheme() === 'light' ? 'black' : 'white'}.png`);
  const logo = nativeImage.createFromPath(logoPath);
  for (const context of browserWindowContexts.values()) {
    if (!context.window.isDestroyed()) context.window.setIcon(logo);
  }
  if (process.platform === 'darwin' && app.dock) app.dock.setIcon(logo);
}

function syncAddressSuggestionsTheme() {
  syncThemeLogo();
  const theme = resolvedColorTheme();
  const bg = theme === 'light' ? '#ffffff' : '#20232a';
  for (const context of browserWindowContexts.values()) {
    const view = context.state.addressSuggestionsView;
    const contents = liveViewWebContents(view);
    if (view && contents) {
      view.setBackgroundColor(bg);
      contents.send('bagini:event:address-suggestions-theme', theme);
    }
  }
}

function emitTabs() { emit('tabs-changed', tabSnapshot()); }

function emitTabsForTab(tab: BrowserTab) {
  saveActiveWindowContext();
  const context = [...browserWindowContexts.values()].find((candidate) => candidate.state.tabs.get(tab.info.id) === tab);
  if (!context) {
    if (tabs.get(tab.info.id) === tab) emitTabs();
    return;
  }
  if (context === activeWindowContext) { emitTabs(); return; }
  const window = context.state.mainWindow;
  if (window && !window.isDestroyed() && !window.webContents.isDestroyed()) {
    window.webContents.send('bagini:event:tabs-changed', tabSnapshot(context.state));
  }
}

function layoutTabs() {
  if (!mainWindow || mainWindow.isDestroyed() || mainWindow.webContents.isDestroyed() || !activeTabId) return;
  const active = tabs.get(activeTabId);
  if (!active || !liveTabWebContents(active)) return;
  const { width, height } = mainWindow.getContentBounds();
  const fullscreen = htmlFullscreenTabId === activeTabId;
  active.view.setBounds(tabViewBounds({ width, height, top: contentTopOffset(TOOLBAR_HEIGHT, panelHeight), fullscreen }));
  active.view.setVisible(!capturePreviewVisible && !rendererContentOverlayVisible);
}

function requestAddressBarFocus(select = true) {
  if (!mainWindow || mainWindow.isDestroyed() || mainWindow.webContents.isDestroyed()) return;
  mainWindow.focus();
  mainWindow.webContents.focus();
  mainWindow.webContents.send('bagini:event:focus-address-bar', { select });
}

function persistOpenTabs() {
  if (!database) return;
  if (!database.settings().restoreLastTabs) {
    database.clearSavedTabs();
    return;
  }
  if (recordingPaused && tabsBeforeRecordingPause) {
    database.saveOpenTabs(tabsBeforeRecordingPause);
    return;
  }
  const visibleTabs = [...tabs.values()].filter((tab) => Boolean(liveTabWebContents(tab)) && (['bagini://newtab', 'bagini://bookmarks', 'bagini://downloads', 'bagini://history'].includes(tab.info.url) || parseSettingsPageUrl(tab.info.url) !== null || Boolean(isWebUrl(tab.info.url))));
  const activeIndex = visibleTabs.findIndex(({ info }) => info.id === activeTabId);
  database.saveOpenTabs(visibleTabs.map(({ info }, index) => ({ url: info.url, active: index === activeIndex })));
}

function appSettings() {
  return { ...database.settings(), recordingPaused };
}

function setRecordingPaused(paused: unknown) {
  if (typeof paused !== 'boolean') throw new Error('Kayıt durdurma seçimi geçersiz.');
  if (paused === recordingPaused) return appSettings();
  if (paused) {
    tabsBeforeRecordingPause = [...tabs.values()]
      .filter(({ info }) => ['bagini://newtab', 'bagini://bookmarks', 'bagini://downloads', 'bagini://history'].includes(info.url) || parseSettingsPageUrl(info.url) !== null || Boolean(isWebUrl(info.url)))
      .map(({ info }) => ({ url: info.url, active: info.id === activeTabId }));
    recordingPaused = true;
  } else {
    recordingPaused = false;
    tabsBeforeRecordingPause = null;
  }
  const settings = appSettings();
  emit('settings-changed', settings);
  return settings;
}

async function offerPasswordSave(event: Electron.IpcMainEvent, candidate: unknown) {
  if (recordingPaused || event.sender.isDestroyed() || !event.senderFrame) return;
  try { if (event.senderFrame.parent !== null) return; } catch { return; }
  const tab = activeTabId ? tabs.get(activeTabId) : null;
  if (!tab || tab.view.webContents !== event.sender || tab.view.webContents.isDestroyed()) return;
  const value = candidate as { username?: unknown; password?: unknown; origin?: unknown } | null;
  if (!value || typeof value.username !== 'string' || typeof value.password !== 'string' || typeof value.origin !== 'string' || !value.username.trim() || !value.password || value.username.length > 1024 || value.password.length > 4096) return;
  let origin: string;
  try { const parsed = new URL(value.origin); if (parsed.protocol !== 'https:' || parsed.origin !== value.origin || parsed.username || parsed.password) return; origin = parsed.origin; } catch { return; }
  if (!secretStorage.isAvailable()) { await showPasswordStorageWarning(); return; }
  const username = value.username.trim();
  try {
    const sameSite = database.loginCredentials().filter((entry) => entry.origin === origin);
    for (const entry of sameSite) {
      const savedUsername = await secretStorage.decrypt(entry.usernameCipher);
      if (savedUsername.toLocaleLowerCase() !== username.toLocaleLowerCase()) continue;
      const savedPassword = await secretStorage.decrypt(entry.passwordCipher);
      if (savedPassword === value.password) { database.markLoginCredentialUsed(entry.id, new Date().toISOString()); return; }
    }
    if (loginPromptWindow && !loginPromptWindow.isDestroyed()) { loginPromptWindow.focus(); return; }
    const token = randomUUID();
    pendingLoginCandidates.set(token, { origin, username, password: value.password, source: event.sender });
    loginPromptWindow = new BrowserWindow({
      width: 430, height: 290, resizable: false, minimizable: false, maximizable: false,
      title: browserLanguage() === 'tr' ? 'Giriş bilgisi kaydedilsin mi?' : 'Save sign-in?',
      parent: mainWindow && !mainWindow.isDestroyed() ? mainWindow : undefined, modal: Boolean(mainWindow && !mainWindow.isDestroyed()),
      autoHideMenuBar: true, backgroundColor: database.settings().theme === 'light' || (database.settings().theme === 'system' && nativeTheme.shouldUseDarkColors === false) ? '#f2f4f7' : '#17191f',
      webPreferences: { preload: path.join(here, 'preload.cjs'), nodeIntegration: false, contextIsolation: true, sandbox: true, webSecurity: true },
    });
    const opened = loginPromptWindow;
    opened.once('closed', () => { if (loginPromptWindow === opened) loginPromptWindow = null; for (const [key, pending] of pendingLoginCandidates) if (pending.source === event.sender) pendingLoginCandidates.delete(key); });
    const loaded = new Promise<void>((resolve) => opened.webContents.once('did-finish-load', () => resolve()));
    const loading = opened.loadFile(path.join(here, '../electron/login-save.html'), { query: { token, host: new URL(origin).hostname, language: browserLanguage(), theme: database.settings().theme } });
    if (loginE2eMode) void loaded.then(() => { console.info('LOGIN_TEST_STAGE save-prompt-loaded'); setTimeout(() => { if (!opened.isDestroyed()) void opened.webContents.executeJavaScript("(() => { const b=document.getElementById('save'); if(!b)return {clicked:false,bridge:false}; const bridge=typeof window.bagini?.invoke==='function'; b.click(); return {clicked:true,bridge}; })()", true).then((result) => console.info(`LOGIN_TEST_STAGE save-button-clicked=${result?.clicked === true} bridge=${result?.bridge === true}`)).catch(() => console.info('LOGIN_TEST_STAGE save-button-click-failed')); }, 50); });
    await loading;
    if (!opened.isDestroyed()) opened.show();
  } catch { /* Credential material is never logged or returned in errors. */ }
}

async function acceptLoginSave(event: Electron.IpcMainInvokeEvent, tokenValue: unknown) {
  if (typeof tokenValue !== 'string' || event.sender !== loginPromptWindow?.webContents) throw new Error('Kaydetme penceresi doğrulanamadı.');
  const pending = pendingLoginCandidates.get(tokenValue);
  if (!pending || pending.source.isDestroyed()) return false;
  pendingLoginCandidates.delete(tokenValue);
  await vault.save(pending);
  if (loginE2eMode) console.info('LOGIN_TEST_STAGE save-confirmed');
  if (!pending.source.isDestroyed()) emit('credential-saved', { host: new URL(pending.origin).hostname });
  if (loginPromptWindow && !loginPromptWindow.isDestroyed()) loginPromptWindow.close();
  if (loginE2eMode && !pending.source.isDestroyed()) setTimeout(() => pending.source.reload(), 150);
  return true;
}

async function showPasswordStorageWarning() {
  if (passwordStorageWarningShown || !mainWindow || mainWindow.isDestroyed()) return;
  passwordStorageWarningShown = true;
  await dialog.showMessageBox(mainWindow, { type: 'warning', title: 'Parola kasası kullanılamıyor', message: secretStorage.unavailableMessage(), buttons: ['Tamam'], noLink: true });
}

function restoreStartupTabs() {
  recordingPaused = false;
  tabsBeforeRecordingPause = null;
  if (!database.settings().restoreLastTabs) {
    database.clearSavedTabs();
    createTab('bagini://newtab', { focusAddressBar: true });
    return;
  }
  const saved = database.savedTabs();
  if (!saved.length) {
    createTab('bagini://newtab', { focusAddressBar: true });
    return;
  }
  const savedActiveIndex = saved.findIndex((item) => item.active);
  const activeIndex = savedActiveIndex >= 0 ? savedActiveIndex : saved.length - 1;
  const restored = saved.map((item, index) => createTab(item.url, {
    focusAddressBar: index === activeIndex && item.url === 'bagini://newtab',
    deferred: index !== activeIndex && Boolean(isWebUrl(item.url)),
  }));
  if (restored[activeIndex] && activeTabId !== restored[activeIndex].id) activateTab(restored[activeIndex].id);
}

function loadDeferredTabIfNeeded(tab: BrowserTab): boolean {
  if (!tab.deferredUrl) return false;
  const contents = liveTabWebContents(tab);
  if (!contents) return false;
  const target = tab.deferredUrl;
  tab.deferredUrl = undefined;
  configureClientHints(contents, target);
  void loadUrlWithClientIdentity(contents, target).catch((error) => emit('browser-error', { tabId: tab.info.id, message: String(error) }));
  return true;
}

function showScreenshotPreview(image: string) {
  // Hide the native WebContentsView before notifying React. Native web contents
  // are composited above renderer DOM and can otherwise cover the preview UI.
  capturePreviewVisible = true;
  layoutTabs();
  emit('screenshot-preview', image);
}

function emitGoogleAuthRecovery() {
  const active = activeTabId ? googleAuthRecoveryByTab.get(activeTabId) ?? null : null;
  emit('google-auth-recovery', active ? { tabId: active.tabId, host: active.host, externalUrl: active.externalUrl } : null);
  syncSiteAlertView();
}

async function resetGoogleAuthSession(targetSession: Electron.Session): Promise<void> {
  await resetGoogleAuthCookiesAndStorage([targetSession, session.defaultSession]);
}

function trackGoogleAuthRecoveryForTab(tabId: string, url: string) {
  if (isGoogleSigninRejectedUrl(url)) {
    const targets = resolveGoogleAuthRecoveryTargets({
      rejectedUrl: url,
      lastPreRejectedUrl: lastGoogleAuthUrlByTab.get(tabId),
    });
    googleAuthRecoveryByTab.set(tabId, {
      tabId,
      host: 'accounts.google.com',
      retryUrl: targets.retryUrl,
      externalUrl: targets.externalUrl,
      trustedOpenerOrigin: targets.trustedOpenerOrigin,
    });
    writeCrashDiagnostic('AuthRecovery', 'google-signin-rejected', 'accounts.google.com');
    if (activeTabId === tabId) emitGoogleAuthRecovery();
    return;
  }
  if (isGoogleAuthNativeUrl(url)) {
    try {
      const parsed = new URL(url);
      if (parsed.protocol === 'https:' && parsed.hostname.toLowerCase() === 'accounts.google.com') {
        lastGoogleAuthUrlByTab.set(tabId, parsed.toString());
      }
    } catch { /* ignore malformed URL */ }
  }
  if (googleAuthRecoveryByTab.delete(tabId) && activeTabId === tabId) emitGoogleAuthRecovery();
}

function activateTab(id: string) {
  const next = tabs.get(id);
  if (!next || !liveTabWebContents(next) || !mainWindow || mainWindow.isDestroyed() || mainWindow.webContents.isDestroyed()) throw new Error('Sekme bulunamadı.');
  closeMenuPanel();
  const previous = activeTabId ? tabs.get(activeTabId) : undefined;
  if (previous && previous.info.id !== id) { closeAddressSuggestions(); closeSelectedTranslation(previous.info.id); }
  if (previous && previous.info.id !== id && findBarTabId === previous.info.id) closeFindBar();
  if (previous && previous.info.id !== id) cancelPermissionPromptForTab(previous.info.id);
  if (previous && previous.info.id !== id) cancelExternalSchemePromptForTab(previous.info.id);
  if (previous && previous !== next && liveTabWebContents(previous)) {
    previous.view.setVisible(false);
    previous.view.webContents.setBackgroundThrottling(true);
    mainWindow.contentView.removeChildView(previous.view);
  }
  if (previous !== next) mainWindow.contentView.addChildView(next.view);
  if (previous && previous.info.id !== id) {
    certificateApprovals.delete(previous.info.id);
  }
  activeTabId = id;
  layoutTabs();
  emitTabs();
  loadDeferredTabIfNeeded(next);
  notifyGeolocationStateChanged();
  emitGoogleAuthRecovery();
  syncSiteAlertView();
  retryOfflineNavigation(id);
}

function retryOfflineNavigation(id: string) {
  const pending = offlineRetryTabs.get(id);
  const tab = tabs.get(id);
  if (!pending || !tab || !liveTabWebContents(tab)) return;
  if (pending.generation !== (mainNavigationGeneration.get(id) ?? 0) || tab.info.url !== pending.url) {
    offlineRetryTabs.delete(id);
    return;
  }
  if (activeTabId !== id || !net.isOnline()) return;
  offlineRetryTabs.delete(id);
  certificateWarnings.delete(id);
  networkErrorPageTabs.delete(id);
  layoutTabs();
  void loadUrlWithClientIdentity(tab.view.webContents, pending.url).catch(() => undefined);
}

function showNavigationErrorPage(tab: BrowserTab, warning: CertificateWarning) {
  const id = tab.info.id;
  networkErrorPageTabs.add(id);
  const language = browserLanguage();
  const copy = buildNavigationErrorCopy({
    code: warning.errorCode,
    kind: warning.errorKind,
    host: warning.host,
    language,
  });
  const query = {
    tabId: id,
    kind: warning.errorKind,
    tone: copy.tone,
    primaryAction: copy.primaryAction,
    code: warning.errorCode,
    host: warning.host,
    url: warning.url.slice(0, 512),
    eyebrow: copy.eyebrow,
    title: copy.title,
    description: copy.description,
    guidance: copy.guidance,
    technical: copy.technical,
    checks: JSON.stringify(copy.checks),
    rawError: warning.error,
    language,
    theme: database.settings().theme,
    httpFallbackAllowed: String(warning.httpFallbackAllowed),
  };
  void tab.view.webContents.loadFile(path.join(here, '../electron/network-error.html'), { query }).catch(() => {
    networkErrorPageTabs.delete(id);
    certificateWarnings.delete(id);
    if (activeTabId === id) layoutTabs();
  });
}

function setActivePageZoom(direction: -1 | 0 | 1): number {
  const active = activeTabId ? tabs.get(activeTabId) : null;
  if (!active || active.view.webContents.isDestroyed()) return 100;
  const contents = active.view.webContents;
  const current = contents.getZoomFactor();
  const next = direction === 0
    ? 1
    : direction > 0
      ? PAGE_ZOOM_LEVELS.find((level) => level > current + 0.005) ?? PAGE_ZOOM_LEVELS.at(-1)!
      : [...PAGE_ZOOM_LEVELS].reverse().find((level) => level < current - 0.005) ?? PAGE_ZOOM_LEVELS[0];
  setTabZoom(active, next);
  emitTabs();
  return Math.round(next * 100);
}

function getActivePageZoom(): number {
  const active = activeTabId ? tabs.get(activeTabId) : null;
  if (!active || active.view.webContents.isDestroyed()) return 100;
  return Math.round(active.view.webContents.getZoomFactor() * 100);
}

function zoomKeyForTab(tab: { info: TabInfo }): string | null {
  try { return new URL(tab.info.url).origin; } catch { return null; }
}

function setTabZoom(tab: { info: TabInfo; view: WebContentsView }, factor: number) {
  const key = zoomKeyForTab(tab);
  if (key) zoomByOrigin.set(key, factor);
  tab.view.webContents.setZoomFactor(factor);
}

function permissionNamesForRequest(permission: string, mediaTypes?: string[], mediaType?: string): SitePermissionName[] {
  if (permission === 'media') {
    const types = mediaTypes?.length ? mediaTypes : mediaType ? [mediaType] : [];
    return types.flatMap((type) => type === 'video' ? ['camera' as const] : type === 'audio' ? ['microphone' as const] : []);
  }
  const names: Record<string, SitePermissionName> = {
    notifications: 'notifications', geolocation: 'geolocation', 'geolocation-approximate': 'geolocation',
    'clipboard-read': 'clipboard-read', 'clipboard-sanitized-write': 'clipboard-sanitized-write',
    fullscreen: 'fullscreen', pointerLock: 'pointerLock', midi: 'midi', midiSysex: 'midi',
    'idle-detection': 'idle-detection', 'window-management': 'window-management', 'display-capture': 'display-capture',
  };
  return names[permission] ? [names[permission]] : [];
}

function permissionOriginForRequest(contents: Electron.WebContents, details: { isMainFrame?: boolean; requestingUrl?: string; securityOrigin?: string }): string | null {
  try {
    const topUrl = details.isMainFrame ? details.requestingUrl : contents.mainFrame.url;
    return normalizePermissionOrigin(topUrl || details.securityOrigin || '');
  } catch {
    return null;
  }
}

function sitePermissionDecision(origin: string, permission: SitePermissionName): 'ask' | 'allow' | 'block' {
  const stored = database.sitePermission(origin, permission) ?? database.sitePermissionDefault(permission);
  return resolveSitePermission(origin, permission, stored);
}

function permissionPromptStatesForOrigin(origin: string): Record<string, 'ask' | 'allow' | 'block'> {
  const states: Record<string, 'ask' | 'allow' | 'block'> = {};
  for (const permission of PROMPT_QUERY_PERMISSIONS) {
    states[permission] = sitePermissionDecision(origin, permission);
  }
  return states;
}

function notifyPermissionStatesChanged(targetOrigin?: string) {
  for (const tab of tabs.values()) {
    const contents = liveTabWebContents(tab);
    if (!contents) continue;
    const origin = normalizePermissionOrigin(tab.info.url);
    if (!origin) continue;
    if (targetOrigin && origin !== targetOrigin) continue;
    contents.send('bagini:permission-states-changed', permissionPromptStatesForOrigin(origin));
  }
}

const lastGeolocationNoticeAt = new Map<string, number>();

function geolocationFallbackStateForOrigin(origin: string | null) {
  const hasApiKey = Boolean(process.env.GOOGLE_API_KEY?.trim());
  const settings = database.settings();
  const permission = origin ? sitePermissionDecision(origin, 'geolocation') : 'block';
  return resolveManualLocationForOrigin({
    origin,
    permission,
    manual: {
      enabled: settings.manualLocationEnabled,
      latitude: settings.manualLocationLatitude,
      longitude: settings.manualLocationLongitude,
      accuracy: settings.manualLocationAccuracy,
      label: settings.manualLocationLabel,
    },
    hasApiKey,
  });
}

function notifyGeolocationStateChanged(targetOrigin?: string) {
  for (const tab of allBrowserTabs()) {
    const contents = liveTabWebContents(tab);
    if (!contents) continue;
    const origin = normalizePermissionOrigin(tab.info.url);
    if (targetOrigin && origin !== targetOrigin) continue;
    contents.send('bagini:geolocation-state-changed', geolocationFallbackStateForOrigin(origin));
  }
}

function notifyWebAuthnStateChanged() {
  const payload = { enabled: Boolean(database?.settings().webauthnEnabled) };
  for (const tab of allBrowserTabs()) {
    const contents = liveTabWebContents(tab);
    if (!contents) continue;
    contents.send('bagini:webauthn-state-changed', payload);
  }
  saveActiveWindowContext();
  for (const context of browserWindowContexts.values()) {
    for (const aux of context.state.auxiliaryBrowsers.values()) {
      if (!aux.view.webContents.isDestroyed()) {
        aux.view.webContents.send('bagini:webauthn-state-changed', payload);
      }
    }
  }
}

function activeSiteOrigin(): string {
  const tab = activeTabId ? tabs.get(activeTabId) : null;
  const origin = tab ? normalizePermissionOrigin(tab.info.url) : null;
  if (!origin) throw new Error('Bu sayfa için site ayarları kullanılamıyor.');
  return origin;
}

async function siteInfoSnapshot() {
  const origin = activeSiteOrigin();
  const tab = activeTabId ? tabs.get(activeTabId)! : null;
  const cookies = browserSession ? await browserSession.cookies.get({ url: origin }) : [];
  const persisted = database.sitePermissions().filter((item) => item.origin === origin);
  return {
    origin,
    connection: tab?.info.security === 'insecure' || new URL(origin).protocol === 'http:' ? 'insecure' : tab?.info.security === 'certificate-bypass' ? 'certificate-bypass' : 'secure',
    permissions: SITE_PERMISSION_NAMES.map((permission) => ({
      permission,
      setting: persisted.find((item) => item.permission === permission)?.setting ?? database.sitePermissionDefault(permission) ?? defaultSitePermission(permission),
      effective: sitePermissionDecision(origin, permission),
    })),
    cookieCount: cookies.length,
  };
}

function permissionsAllowed(origin: string, permissions: SitePermissionName[]): boolean {
  return permissions.length > 0 && permissions.every((permission) => sitePermissionDecision(origin, permission) === 'allow');
}

function permissionPromptPayload(prompt: PendingPermissionPrompt) {
  const oneTimePermissions = new Set<SitePermissionName>(['camera', 'microphone', 'geolocation']);
  return {
    id: prompt.id,
    origin: prompt.origin,
    permissions: [...prompt.permissions],
    allowOnce: [...prompt.permissions].every((permission) => oneTimePermissions.has(permission)),
  };
}

function defaultSiteAlertAnchor(): { left: number; bottom: number; width: number } {
  return { left: 132, bottom: Math.max(82, TOOLBAR_HEIGHT - 4), width: 36 };
}

function estimatedSiteAlertHeight(payload: Record<string, unknown>): number {
  const kind = String(payload.kind ?? '');
  if (kind === 'popup') {
    const count = Array.isArray(payload.targets) ? payload.targets.length : 1;
    return Math.min(340, 132 + Math.max(1, count) * 44);
  }
  if (kind === 'display-source') {
    const count = Array.isArray(payload.sources) ? payload.sources.length : 1;
    return Math.min(340, 128 + Math.max(1, count) * 40);
  }
  return 168;
}

function activeSiteAlertPayload(): Record<string, unknown> | null {
  if (!activeTabId) return null;
  const tab = tabs.get(activeTabId);
  if (!tab || !liveTabWebContents(tab)) return null;
  const settings = database?.settings();
  const base = {
    language: browserLanguage(),
    theme: settings?.theme ?? 'system',
    accentColor: settings?.accentColor ?? '#4849f5',
  };

  for (const [id, selection] of pendingDisplaySourceSelections) {
    if (selection.tabId === activeTabId) {
      return {
        ...base,
        kind: 'display-source',
        id,
        origin: normalizePermissionOrigin(tab.info.url) ?? tab.info.url,
        audioRequested: false,
        sources: selection.sources.map((source, index) => ({ index, name: source.name.slice(0, 120) })),
      };
    }
  }

  const origin = normalizePermissionOrigin(tab.info.url);
  const activePrompt = [...pendingPermissionPrompts.values()].find((candidate) =>
    candidate.requests.some((request) => request.tabId === activeTabId),
  ) ?? (origin ? pendingPermissionPrompts.get(origin) : undefined);
  if (activePrompt) {
    return {
      ...base,
      kind: 'permission',
      ...permissionPromptPayload(activePrompt),
    };
  }

  if (pendingExternalSchemePrompt && (!pendingExternalSchemePrompt.tabId || pendingExternalSchemePrompt.tabId === activeTabId)) {
    return {
      ...base,
      kind: 'external-scheme',
      id: pendingExternalSchemePrompt.id,
      label: pendingExternalSchemePrompt.label,
      url: pendingExternalSchemePrompt.url,
    };
  }

  const blockedTargets = blockedPopupTargets.get(activeTabId) ?? [];
  if (blockedTargets.length > 0 && !siteAlertDismissedPopupsByTab.has(activeTabId)) {
    return {
      ...base,
      kind: 'popup',
      tabId: activeTabId,
      origin: origin ?? tab.info.url,
      targets: [...blockedTargets],
      canAlwaysAllow: Boolean(origin),
    };
  }

  const recovery = googleAuthRecoveryByTab.get(activeTabId);
  if (recovery) {
    return {
      ...base,
      kind: 'google-auth-recovery',
      tabId: recovery.tabId,
      host: recovery.host,
      externalUrl: recovery.externalUrl,
    };
  }

  return null;
}

function hideSiteAlertView() {
  const view = siteAlertView;
  siteAlertContentHeight = 0;
  if (view && liveViewWebContents(view)) {
    view.setVisible(false);
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.contentView.removeChildView(view);
    }
  }
}

function repositionSiteAlertView() {
  const view = siteAlertView;
  if (!mainWindow || mainWindow.isDestroyed() || !view || !liveViewWebContents(view) || siteAlertContentHeight < 1) return;
  if (htmlFullscreenTabId || capturePreviewVisible || rendererContentOverlayVisible || liveViewWebContents(panelView) || addressSuggestionsOpen) {
    hideSiteAlertView();
    return;
  }
  const content = mainWindow.getContentBounds();
  const bounds = siteAlertViewBounds({
    contentWidth: content.width,
    contentHeight: content.height,
    anchor: siteAlertAnchor ?? defaultSiteAlertAnchor(),
    measuredHeight: siteAlertContentHeight,
  });
  if (!bounds) return;
  const children = mainWindow.contentView.children;
  if (children[children.length - 1] !== view) mainWindow.contentView.addChildView(view);
  const current = view.getBounds();
  if (current.x !== bounds.x || current.y !== bounds.y || current.width !== bounds.width || current.height !== bounds.height) {
    view.setBounds({ x: bounds.x, y: bounds.y, width: bounds.width, height: bounds.height });
  }
  if (!view.getVisible()) view.setVisible(true);
}

function syncSiteAlertView(options: { focus?: boolean } = {}) {
  if (!mainWindow || mainWindow.isDestroyed() || mainWindow.webContents.isDestroyed()) return;
  if (htmlFullscreenTabId || capturePreviewVisible || rendererContentOverlayVisible || liveViewWebContents(panelView) || addressSuggestionsOpen) {
    hideSiteAlertView();
    return;
  }
  const payload = activeSiteAlertPayload();
  if (!payload) {
    hideSiteAlertView();
    return;
  }
  const content = mainWindow.getContentBounds();
  const initialHeight = siteAlertContentHeight > 0 ? siteAlertContentHeight : estimatedSiteAlertHeight(payload);
  const previewBounds = siteAlertViewBounds({
    contentWidth: content.width,
    contentHeight: content.height,
    anchor: siteAlertAnchor ?? defaultSiteAlertAnchor(),
    measuredHeight: initialHeight,
  });
  const payloadWithArrow = previewBounds ? { ...payload, arrowLeft: previewBounds.arrowLeft } : payload;
  const existingContents = liveViewWebContents(siteAlertView);
  if (siteAlertView && existingContents) {
    if (siteAlertViewReady && !existingContents.isLoading()) {
      if (previewBounds) {
        siteAlertContentHeight = previewBounds.height;
        repositionSiteAlertView();
      }
      existingContents.send('bagini:event:site-alert-update', payloadWithArrow);
      if (options.focus) existingContents.focus();
    }
    return;
  }
  const ownerWindow = mainWindow;
  const view = new WebContentsView({
    webPreferences: { preload: path.join(here, 'preload.cjs'), nodeIntegration: false, contextIsolation: true, sandbox: true, webSecurity: true },
  });
  view.setBackgroundColor('#00000000');
  if (previewBounds) {
    view.setBounds({ x: previewBounds.x, y: previewBounds.y, width: previewBounds.width, height: previewBounds.height });
  }
  view.setVisible(false);
  siteAlertView = view;
  siteAlertViewReady = false;
  view.webContents.on('destroyed', () => {
    if (siteAlertView === view) {
      siteAlertView = null;
      siteAlertViewReady = false;
      siteAlertContentHeight = 0;
    }
  });
  view.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  view.webContents.on('will-navigate', (event, target) => { if (!isTrustedAppUiUrl(target)) event.preventDefault(); });
  view.webContents.on('will-redirect', (event, target) => { if (!isTrustedAppUiUrl(target)) event.preventDefault(); });
  void view.webContents.loadFile(path.join(here, '../electron/site-alert.html'), {
    query: { language: browserLanguage(), theme: database.settings().theme },
  }).then(() => {
    const liveAlert = liveViewWebContents(view);
    if (ownerWindow.isDestroyed() || !liveAlert) return;
    const ownerContext = browserWindowContexts.get(ownerWindow.id);
    if (!ownerContext) return;
    const isActive = activeWindowContext === ownerContext;
    if (isActive) {
      if (siteAlertView !== view) return;
      siteAlertViewReady = true;
      const latest = activeSiteAlertPayload();
      if (!latest || htmlFullscreenTabId || capturePreviewVisible || rendererContentOverlayVisible || liveViewWebContents(panelView) || addressSuggestionsOpen) {
        hideSiteAlertView();
        return;
      }
      const c = ownerWindow.getContentBounds();
      const b = siteAlertViewBounds({ contentWidth: c.width, contentHeight: c.height, anchor: siteAlertAnchor ?? defaultSiteAlertAnchor(), measuredHeight: estimatedSiteAlertHeight(latest) });
      if (b) {
        siteAlertContentHeight = b.height;
        repositionSiteAlertView();
      }
      liveAlert.send('bagini:event:site-alert-update', b ? { ...latest, arrowLeft: b.arrowLeft } : latest);
      if (options.focus) liveAlert.focus();
    } else if (ownerContext.state.siteAlertView === view) {
      ownerContext.state.siteAlertViewReady = true;
    }
  }).catch(() => {
    liveViewWebContents(view)?.close();
  });
}

function cancelExternalSchemePromptForTab(tabId: string) {
  if (!pendingExternalSchemePrompt || pendingExternalSchemePrompt.tabId !== tabId) return;
  const current = pendingExternalSchemePrompt;
  pendingExternalSchemePrompt = null;
  current.resolve(false);
  syncSiteAlertView();
}

function respondToExternalSchemePrompt(id: unknown, allow: unknown) {
  if (!pendingExternalSchemePrompt || pendingExternalSchemePrompt.id !== id) return;
  const current = pendingExternalSchemePrompt;
  pendingExternalSchemePrompt = null;
  current.resolve(allow === true);
  syncSiteAlertView();
}

function publishPermissionPrompt(prompt: PendingPermissionPrompt | null) {
  if (!mainWindow || mainWindow.isDestroyed() || mainWindow.webContents.isDestroyed()) return;
  permissionPromptOpen = !!prompt;
  layoutTabs();
  mainWindow.webContents.send('bagini:event:site-permission-prompt', prompt ? permissionPromptPayload(prompt) : null);
  emitTabs();
  syncSiteAlertView({ focus: !!prompt });
}

function cancelPermissionPromptForTab(tabId: string) {
  for (const [origin, prompt] of pendingPermissionPrompts) {
    const kept: PendingPermissionRequest[] = [];
    for (const request of prompt.requests) {
      if (request.tabId === tabId) request.callback(false);
      else kept.push(request);
    }
    if (kept.length === prompt.requests.length) continue;
    prompt.requests = kept;
    prompt.permissions = new Set(kept.flatMap((request) => request.asked));
    if (!kept.length) pendingPermissionPrompts.delete(origin);
  }
  for (const [id, selection] of pendingDisplaySourceSelections) {
    if (selection.tabId !== tabId) continue;
    pendingDisplaySourceSelections.delete(id);
    selection.callback(null);
  }
  publishPermissionPrompt(activeTabId ? pendingPermissionPrompts.get(normalizePermissionOrigin(tabs.get(activeTabId)?.info.url ?? '') ?? '') ?? null : null);
  mainWindow?.webContents.send('bagini:event:display-source-prompt', null);
}

async function requestDisplaySourceSelection(contents: Electron.WebContents, origin: string, request: Electron.DisplayMediaRequestHandlerHandlerRequest, callback: (streams: Electron.Streams | null) => void) {
  askForSitePermissions(contents, origin, ['display-capture'], (allowed) => {
    if (!allowed || contents.isDestroyed() || contents !== tabs.get(activeTabId ?? '')?.view.webContents) { callback(null); return; }
    void desktopCapturer.getSources({ types: ['screen', 'window'], thumbnailSize: { width: 0, height: 0 } }).then((sources) => {
      if (!sources.length || contents.isDestroyed() || contents !== tabs.get(activeTabId ?? '')?.view.webContents || !mainWindow || mainWindow.isDestroyed()) { callback(null); return; }
      const id = randomUUID();
      const tabId = activeTabId!;
      pendingDisplaySourceSelections.set(id, { tabId, sources, callback });
      permissionPromptOpen = true;
      layoutTabs();
      mainWindow.webContents.send('bagini:event:display-source-prompt', {
        id, origin, audioRequested: request.audioRequested,
        sources: sources.map((source, index) => ({ index, name: source.name.slice(0, 120) })),
      });
      syncSiteAlertView({ focus: true });
    }).catch(() => callback(null));
  });
}

function respondToDisplaySource(id: unknown, index: unknown) {
  const selection = typeof id === 'string' ? pendingDisplaySourceSelections.get(id) : undefined;
  if (!selection || !Number.isSafeInteger(index) || selection.tabId !== activeTabId) return;
  pendingDisplaySourceSelections.delete(id as string);
  if (Number(index) < 0 || Number(index) >= selection.sources.length) {
    try { selection.callback(null); } catch { /* Chromium may cancel the frame during selection. */ }
    permissionPromptOpen = false;
    layoutTabs();
    mainWindow?.webContents.send('bagini:event:display-source-prompt', null);
    syncSiteAlertView();
    return;
  }
  const source = selection.sources[Number(index)];
  try { selection.callback({ video: source }); } catch { /* Chromium may cancel the frame during selection. */ }
  permissionPromptOpen = false;
  layoutTabs();
  mainWindow?.webContents.send('bagini:event:display-source-prompt', null);
  syncSiteAlertView();
}

function askForSitePermissions(contents: Electron.WebContents, origin: string, permissions: SitePermissionName[], callback: (allowed: boolean) => void) {
  const decisions = permissions.map((permission) => ({ permission, setting: sitePermissionDecision(origin, permission) }));
  if (decisions.some(({ setting }) => setting === 'block')) { callback(false); return; }
  const asked = decisions.filter(({ setting }) => setting === 'ask').map(({ permission }) => permission);
  if (!asked.length) { callback(true); return; }
  const tab = [...tabs.values()].find(({ view }) => view.webContents === contents);
  if (!tab || tab.info.id !== activeTabId || contents.isDestroyed()) { callback(false); return; }
  let prompt = pendingPermissionPrompts.get(origin);
  const newAsked = asked.filter((permission) => !prompt?.permissions.has(permission));
  if (newAsked.some((permission) => (permissionPromptCounts.get(`${origin}\n${permission}`) ?? 0) >= 3)) { callback(false); return; }
  if (!prompt) {
    if (pendingPermissionPrompts.size) {
      for (const existing of pendingPermissionPrompts.values()) for (const request of existing.requests) request.callback(false);
      pendingPermissionPrompts.clear();
    }
    prompt = { id: randomUUID(), origin, permissions: new Set(), requests: [] };
    pendingPermissionPrompts.set(origin, prompt);
  }
  for (const permission of newAsked) {
    const countKey = `${origin}\n${permission}`;
    const count = permissionPromptCounts.get(countKey) ?? 0;
    permissionPromptCounts.set(countKey, count + 1);
    prompt.permissions.add(permission);
  }
  prompt.requests.push({ tabId: tab.info.id, asked, callback });
  publishPermissionPrompt(prompt);
}

function respondToSitePermissionPrompt(id: unknown, choice: unknown) {
  const prompt = [...pendingPermissionPrompts.values()].find((candidate) => candidate.id === id);
  if (!prompt || !['allow', 'block', 'once', 'dismiss'].includes(String(choice))) return;
  const decision = choice as 'allow' | 'block' | 'once' | 'dismiss';
  pendingPermissionPrompts.delete(prompt.origin);
  for (const request of prompt.requests) {
    const onceAllowed = decision === 'once' && request.asked.every((permission) => ['camera', 'microphone', 'geolocation'].includes(permission));
    request.callback(decision === 'allow' || onceAllowed);
  }
  if (decision === 'allow' || decision === 'block') {
    for (const permission of prompt.permissions) database.setSitePermission(prompt.origin, permission, decision);
    setTimeout(() => {
      notifyPermissionStatesChanged(prompt.origin);
      notifyGeolocationStateChanged(prompt.origin);
    }, 20);
  }
  publishPermissionPrompt(null);
  emitTabs();
}

function changePageZoom(contents: Electron.WebContents, direction: -1 | 1) {
  const current = contents.getZoomFactor();
  const next = direction > 0
    ? PAGE_ZOOM_LEVELS.find((level) => level > current + 0.005) ?? PAGE_ZOOM_LEVELS.at(-1)!
    : [...PAGE_ZOOM_LEVELS].reverse().find((level) => level < current - 0.005) ?? PAGE_ZOOM_LEVELS[0];
  const tab = [...tabs.values()].find(({ view }) => view.webContents === contents);
  if (tab) setTabZoom(tab, next);
  else contents.setZoomFactor(next);
  if (activeTabId && tabs.get(activeTabId)?.view.webContents === contents) emitTabs();
}

function insertTabAfter(id: string, sourceTabId?: string) {
  if (!sourceTabId || sourceTabId === id || !tabs.has(sourceTabId)) return;
  const entries = [...tabs.entries()];
  const inserted = entries.find(([tabId]) => tabId === id);
  if (!inserted) return;
  const withoutInserted = entries.filter(([tabId]) => tabId !== id);
  const sourceIndex = withoutInserted.findIndex(([tabId]) => tabId === sourceTabId);
  if (sourceIndex < 0) return;
  withoutInserted.splice(sourceIndex + 1, 0, inserted);
  tabs.clear();
  for (const [tabId, tab] of withoutInserted) tabs.set(tabId, tab);
}

function reorderTab(fromId: string, toId: string) {
  if (fromId === toId || !tabs.has(fromId) || !tabs.has(toId)) return;
  const ordered = [...tabs.entries()];
  const from = ordered.findIndex(([id]) => id === fromId);
  const to = ordered.findIndex(([id]) => id === toId);
  const [moved] = ordered.splice(from, 1);
  ordered.splice(to, 0, moved);
  tabs.clear();
  for (const [id, tab] of ordered) tabs.set(id, tab);
  emitTabs();
}

function closePanelView(target: WebContentsView | null = panelView) {
  if (!target) return;
  let closedActive = false;
  if (panelView === target) {
    panelView = null;
    barPanelGuide = null;
    closedActive = true;
  }
  for (const context of browserWindowContexts.values()) {
    if (context.state.panelView === target) {
      clearDownloadPanelUpdates(context);
      context.state.panelView = null;
      if (!context.window.isDestroyed()) context.window.contentView.removeChildView(target);
      if (context === activeWindowContext) closedActive = true;
    }
  }
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.contentView.removeChildView(target);
  }
  liveViewWebContents(target)?.close();
  if (closedActive) {
    emit('panel-closed', null);
    syncSiteAlertView();
  }
}

function closeMenuPanel() {
  if (!liveViewWebContents(panelView)) return;
  if (panelViewMode(panelView) === 'menu') closePanelView(panelView);
}

function openPanel(mode: 'bookmarks' | 'settings' | 'site-settings' | 'site-info' | 'passwords' | 'screenshots' | 'downloads' | 'bookmark-editor' | 'menu' | 'bar-context' | 'bar-dropdown' | 'bar-overflow', anchor: { left: number; bottom: number; width: number; place?: 'below' | 'above'; align?: 'left' | 'right' }, notification = false, extra?: { width?: number; height?: number; data?: string }) {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  hideSiteAlertView();
  if (liveViewWebContents(panelView)) {
    const existingMode = panelViewMode(panelView);
    closePanelView(panelView);
    if (existingMode === mode) return;
  }
  const content = mainWindow.getContentBounds();
  const workArea = { x: 0, y: 0, width: Math.max(1, content.width), height: Math.max(1, content.height) };
  const isBarMenu = mode.startsWith('bar-');
  const desiredWidth = extra?.width ?? (mode === 'passwords' ? Math.min(400, workArea.width) : mode === 'menu' ? 340 : mode === 'bookmark-editor' ? 360 : mode === 'bookmarks' ? 420 : mode === 'screenshots' ? 300 : mode === 'downloads' ? 380 : 390);
  const desiredHeight = extra?.height ?? (mode === 'passwords' ? Math.min(620, Math.floor(workArea.height * 0.8)) : mode === 'menu' ? 610 : mode === 'bookmark-editor' ? 300 : mode === 'bookmarks' ? 590 : mode === 'site-settings' || mode === 'site-info' ? 620 : mode === 'screenshots' ? 260 : mode === 'downloads' ? 420 : 610);
  const maxAvailableHeight = anchor.place === 'above'
    ? Math.max(120, Math.floor(workArea.height - 16))
    : Math.max(120, Math.floor(workArea.height - Math.round(anchor.bottom) - 12));
  const panelWidth = Math.max(1, Math.min(desiredWidth, Math.max(1, workArea.width - 16)));
  const panelHeight = Math.max(1, Math.min(desiredHeight, maxAvailableHeight, Math.max(1, workArea.height - 16)));
  const { x, y } = panelAnchorPosition({
    mainBounds: { x: 0, y: 0 },
    workArea,
    anchor,
    panelWidth,
    panelHeight,
  });
  const rawGuideTop = anchor.bottom + 4;
  const rawGuideLeft = anchor.left + anchor.width - panelWidth;
  barPanelGuide = isBarMenu
    ? { left: rawGuideLeft, top: rawGuideTop, right: rawGuideLeft + panelWidth, bottom: rawGuideTop + panelHeight, place: anchor.place ?? 'below' }
    : null;
  const ownerWindow = mainWindow;
  const opened = new WebContentsView({
    webPreferences: { preload: path.join(here, 'preload.cjs'), nodeIntegration: false, contextIsolation: true, sandbox: true, webSecurity: true },
  });
  opened.setBackgroundColor(isBarMenu ? '#00000000' : database.settings().theme === 'light' || (database.settings().theme === 'system' && nativeTheme.shouldUseDarkColors === false) ? '#eef1f5' : '#191b20');
  if (!isBarMenu) opened.setBorderRadius(12);
  opened.setVisible(false);
  opened.setBounds({ x, y, width: panelWidth, height: panelHeight });
  panelView = opened;
  let blurTimer: NodeJS.Timeout | null = null;
  opened.webContents.on('destroyed', () => {
    if (blurTimer) clearTimeout(blurTimer);
    blurTimer = null;
    closePanelView(opened);
  });
  opened.webContents.on('blur', () => {
    if (blurTimer) clearTimeout(blurTimer);
    blurTimer = setTimeout(() => {
      blurTimer = null;
      const livePanel = liveViewWebContents(opened);
      if (!panelDialogOpen && panelView === opened && livePanel && !livePanel.isLoading() && !livePanel.isFocused()) {
        closePanelView(opened);
      }
    }, 180);
  });
  opened.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  void opened.webContents.loadFile(path.join(here, '../electron/panel.html'), { query: { mode, notification: notification ? 'true' : 'false', language: browserLanguage(), theme: database.settings().theme, platform: process.platform, data: extra?.data ?? '' } })
    .then(() => {
      const livePanel = liveViewWebContents(opened);
      if (ownerWindow.isDestroyed() || !livePanel || panelView !== opened) return;
      ownerWindow.contentView.addChildView(opened);
      opened.setBounds({ x, y, width: panelWidth, height: panelHeight });
      opened.setVisible(true);
      if (mode !== 'passwords') livePanel.focus();
      emit('panel-opened', { mode });
    })
    .catch(() => closePanelView(opened));
}

function bookmarkableUrl(tab: BrowserTab): string | null {
  if (networkErrorPageTabs.has(tab.info.id) || certificateWarnings.has(tab.info.id)) return null;
  const webUrl = isWebUrl(tab.info.url);
  if (webUrl && !webUrl.username && !webUrl.password) return webUrl.toString();
  if (tab.localFile) {
    try {
      const fileUrl = new URL(tab.info.url);
      if (fileUrl.protocol === 'file:' && !fileUrl.username && !fileUrl.password) return fileUrl.toString();
    } catch { /* malformed local file tab */ }
  }
  return null;
}

function activeBookmarkTarget() {
  const tab = activeTabId ? tabs.get(activeTabId) : undefined;
  const url = tab ? bookmarkableUrl(tab) : null;
  return tab && url ? { tab, url } : null;
}

function openActiveBookmarkEditor(anchor?: { left: number; bottom: number; width: number }) {
  if (!activeBookmarkTarget() || !mainWindow) return;
  const contentWidth = mainWindow.getContentBounds().width;
  openPanel('bookmark-editor', anchor ?? { left: Math.max(0, contentWidth - 44), bottom: TOOLBAR_HEIGHT, width: 32 });
}

function repositionFindBar() {
  if (!findBarView || !liveViewWebContents(findBarView) || !mainWindow || mainWindow.isDestroyed()) return;
  const content = mainWindow.getContentBounds();
  findBarView.setBounds(findBarViewBounds({ contentWidth: content.width, contentHeight: content.height, toolbarHeight: TOOLBAR_HEIGHT }));
}

function closeFindBar(clearSelection = true) {
  const tabId = findBarTabId;
  findBarTabId = null;
  const contents = tabId ? tabs.get(tabId)?.view.webContents : null;
  if (clearSelection && contents && !contents.isDestroyed()) contents.stopFindInPage('clearSelection');
  const opened = findBarView;
  findBarView = null;
  if (opened) {
    if (mainWindow && !mainWindow.isDestroyed()) mainWindow.contentView.removeChildView(opened);
    liveViewWebContents(opened)?.close();
    if (contents && !contents.isDestroyed() && activeTabId === tabId) contents.focus();
  }
}

async function openFindBar() {
  const tabId = activeTabId;
  const contents = tabId ? tabs.get(tabId)?.view.webContents : null;
  if (!tabId || !mainWindow || mainWindow.isDestroyed() || !contents || contents.isDestroyed()) return;
  const existingFind = liveViewWebContents(findBarView);
  if (findBarView && existingFind && findBarTabId === tabId) {
    mainWindow.contentView.addChildView(findBarView);
    repositionFindBar();
    findBarView.setVisible(true);
    existingFind.focus();
    return;
  }
  closeFindBar();
  findBarTabId = tabId;
  const ownerWindow = mainWindow;
  const content = ownerWindow.getContentBounds();
  const bounds = findBarViewBounds({ contentWidth: content.width, contentHeight: content.height, toolbarHeight: TOOLBAR_HEIGHT });
  const opened = new WebContentsView({
    webPreferences: { preload: path.join(here, 'preload.cjs'), nodeIntegration: false, contextIsolation: true, sandbox: true, webSecurity: true },
  });
  opened.setBackgroundColor(resolvedColorTheme() === 'light' ? '#ffffff' : '#20232a');
  opened.setBorderRadius(10);
  opened.setVisible(false);
  opened.setBounds(bounds);
  findBarView = opened;
  opened.webContents.on('destroyed', () => {
    if (findBarView === opened) findBarView = null;
    if (findBarTabId === tabId) findBarTabId = null;
  });
  opened.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  opened.webContents.on('will-navigate', (event, target) => { if (!isTrustedAppUiUrl(target)) event.preventDefault(); });
  void opened.webContents.loadFile(path.join(here, '../electron/find.html'), { query: { language: browserLanguage(), theme: database.settings().theme, tabId } }).then(async () => {
    const liveFind = liveViewWebContents(opened);
    if (ownerWindow.isDestroyed() || !liveFind || contents.isDestroyed() || findBarTabId !== tabId || findBarView !== opened) return;
    ownerWindow.contentView.addChildView(opened);
    repositionFindBar();
    opened.setVisible(true);
    liveFind.focus();
    let selection = '';
    try { selection = await contents.executeJavaScript('String(window.getSelection?.()?.toString() || "").slice(0, 200)'); } catch { /* pages without an accessible selection start empty */ }
    liveViewWebContents(opened)?.send('bagini:event:find-init', { selection });
  }).catch(() => closeFindBar(false));
}

function stepFind(forward: boolean) {
  const liveFind = liveViewWebContents(findBarView);
  if (!liveFind || !findBarTabId) {
    void openFindBar();
    return;
  }
  liveFind.send('bagini:event:find-step', { forward });
}

function runPageFind(tabId: string, text: string, options: { matchCase?: boolean; forward?: boolean; findNext?: boolean }) {
  const tab = tabs.get(tabId);
  if (!tab || tabId !== findBarTabId || tabId !== activeTabId || tab.view.webContents.isDestroyed()) return null;
  if (!text.trim()) { tab.view.webContents.stopFindInPage('clearSelection'); return null; }
  return tab.view.webContents.findInPage(text, { matchCase: !!options.matchCase, forward: options.forward !== false, findNext: !!options.findNext });
}

type PasswordFillResult = { usernameFilled: boolean; passwordFilled: boolean; reason?: string };
function buildSimpleLoginFillScript(credentials: { username: string; password: string }): string {
  const payload = JSON.stringify(JSON.stringify(credentials));
  return `(() => { const values=JSON.parse(${payload}); const visible=e=>{if(e.disabled||e.readOnly||e.type==='hidden')return false;const s=getComputedStyle(e),r=e.getBoundingClientRect();return s.display!=='none'&&s.visibility!=='hidden'&&Number(s.opacity||1)>0&&r.width>0&&r.height>0};const p=[...document.querySelectorAll('input[type=password]')].find(visible);if(!p)return {usernameFilled:false,passwordFilled:false};const scope=p.form||document;const a=[...scope.querySelectorAll('input')],i=a.indexOf(p),u=a.slice(0,i).reverse().find(e=>['text','email','tel','number'].includes(e.type)&&visible(e));const set=(e,v)=>{if(!e)return false;if(e.value)return e.value.length===v.length;try{e.focus();const d=Object.getOwnPropertyDescriptor(Object.getPrototypeOf(e),'value');d?.set?d.set.call(e,v):e.value=v;e.dispatchEvent(new Event('input',{bubbles:true}));e.dispatchEvent(new Event('change',{bubbles:true}));return e.value.length===v.length}catch{return false}};return {usernameFilled:set(u,values.username),passwordFilled:set(p,values.password)}})()`;
}
async function fillCredentials(contents: Electron.WebContents, origin: string, credentials: { username: string; password: string }): Promise<PasswordFillResult> {
  const page = isWebUrl(contents.getURL());
  if (!page || page.protocol !== 'https:' || page.origin !== origin || contents.isDestroyed()) return { usernameFilled: false, passwordFilled: false, reason: 'origin-mismatch' };
  try { const frame = contents.mainFrame; if (frame.isDestroyed() || frame.detached || frame.origin !== origin) return { usernameFilled: false, passwordFilled: false, reason: 'frame-mismatch' }; return await frame.executeJavaScript(buildSimpleLoginFillScript(credentials), true) as PasswordFillResult; }
  catch { return { usernameFilled: false, passwordFilled: false, reason: 'fill-failed' }; }
}
async function autofillSavedLogin(event: Electron.IpcMainEvent) {
  const contents = event.sender;
  if (contents.isDestroyed() || !event.senderFrame || event.senderFrame !== contents.mainFrame) { if(loginE2eMode)console.info('LOGIN_TEST_STAGE fill-rejected=frame'); return; }
  const tab = [...tabs.values()].find(({ view }) => view.webContents === contents);
  if (!tab || activeTabId !== tab.info.id) { if(loginE2eMode)console.info('LOGIN_TEST_STAGE fill-rejected=inactive'); return; }
  const page = isWebUrl(contents.getURL());
  if (!page || page.protocol !== 'https:' || event.senderFrame.origin !== page.origin || !secretStorage.isAvailable()) { if(loginE2eMode)console.info('LOGIN_TEST_STAGE fill-rejected=origin-or-storage'); return; }
  const match = await vault.findForOrigin(page.origin);
  if (!match || contents.isDestroyed() || activeTabId !== tab.info.id || isWebUrl(contents.getURL())?.origin !== page.origin) { if(loginE2eMode)console.info(`LOGIN_TEST_STAGE fill-rejected=${match?'stale':'no-match'}`); return; }
  database.markLoginCredentialUsed(match.row.id, new Date().toISOString());
  const result = await fillCredentials(contents, page.origin, { username: match.username, password: match.password });
  if (loginE2eMode) console.info(`LOGIN_TEST_STAGE fill-result username=${result.usernameFilled} password=${result.passwordFilled} reason=${result.reason ?? 'none'}`);
  if (loginE2eMode && loginE2eFormSubmitted && !loginE2eFinished) {
    const expectedUsername = process.env.BAGIN_LOGIN_TEST_USERNAME ?? '';
    const expectedPassword = process.env.BAGIN_LOGIN_TEST_PASSWORD ?? '';
    const restored = await contents.mainFrame.executeJavaScript(`(() => { const u=document.querySelector('input[name=\"username\"]'),p=document.querySelector('input[name=\"password\"]'); return Boolean(u&&p&&u.value===${JSON.stringify(expectedUsername)}&&p.value===${JSON.stringify(expectedPassword)}); })()`, true).catch(() => false);
    if (restored) {
      loginE2eFinished = true;
      console.info(`LOGIN_TEST_RESULT saved=true usernameFilled=${result.usernameFilled} passwordFilled=${result.passwordFilled} valuesRestored=true`);
      setTimeout(() => app.exit(0), 100);
    }
  }
}

// Opt-in (BAGIN_DEBUG_AUTH=1): logs only the main-frame redirect chain on Google
// auth hosts (sanitized URL without query/fragment, status code, header NAMES).
// Never logs cookies, header values, query strings or page content.
function installGoogleAuthChainDiagnostics(targetSession: Electron.Session) {
  if (process.env.BAGIN_DEBUG_AUTH !== '1') return;
  const filter = { urls: ['https://*/*'] };
  const describe = (url: string) => {
    if (!isGoogleAuthNativeUrl(url)) return null;
    return sanitizeUrlForDiagnostic(url).target;
  };
  targetSession.webRequest.onBeforeRedirect(filter, (details) => {
    if (details.resourceType !== 'mainFrame' && details.resourceType !== 'subFrame') return;
    const from = describe(details.url);
    const to = describe(details.redirectURL);
    if (!from && !to) return;
    console.info(`[AuthChain] redirect type=${details.resourceType} status=${details.statusCode} from=${from ?? 'other-host'} to=${to ?? 'other-host'}`);
  });
  targetSession.webRequest.onSendHeaders(filter, (details) => {
    if (details.resourceType !== 'mainFrame' && details.resourceType !== 'subFrame') return;
    const target = describe(details.url);
    if (!target) return;
    const names = Object.keys(details.requestHeaders).map((key) => key.toLowerCase());
    const has = (name: string) => names.includes(name);
    console.info(`[AuthChain] request type=${details.resourceType} target=${target} sec-ch-ua=${has('sec-ch-ua')} sec-ch-ua-mobile=${has('sec-ch-ua-mobile')} sec-ch-ua-platform=${has('sec-ch-ua-platform')} accept-language=${has('accept-language')}`);
  });
  targetSession.webRequest.onCompleted(filter, (details) => {
    if (details.resourceType !== 'mainFrame') return;
    const target = describe(details.url);
    if (!target) return;
    console.info(`[AuthChain] completed target=${target} status=${details.statusCode}`);
  });
}

function logAuthPopupDiagnostic(
  stage: 'window-open' | 'popup-navigate' | 'popup-redirect',
  reason: string,
  info: {
    targetUrl: string;
    openerHost?: string;
    disposition?: string;
    hasFeatures?: boolean;
    userGesture?: boolean;
    popupsAllowed?: boolean;
  },
) {
  const { target, host } = sanitizeUrlForDiagnostic(info.targetUrl);
  writeCrashDiagnostic('AuthPopup', `${stage}:${reason}`, host);
  const parts = [`[AuthPopup] stage=${stage}`, `reason=${reason}`, `target=${target}`];
  if (info.openerHost) parts.push(`openerHost=${normalizeAuthHost(info.openerHost)}`);
  if (info.disposition !== undefined) parts.push(`disposition=${info.disposition}`);
  if (info.hasFeatures !== undefined) parts.push(`hasFeatures=${info.hasFeatures}`);
  if (info.userGesture !== undefined) parts.push(`userGesture=${info.userGesture}`);
  if (info.popupsAllowed !== undefined) parts.push(`popupsAllowed=${info.popupsAllowed}`);
  console.warn(parts.join(' '));
}

function authPopupBackgroundColor(): string {
  return resolvedColorTheme() === 'light' ? '#f3f5f8' : '#191b20';
}

function authPopupWindowOptionsFromDimensions(dimensions: AuthPopupDimensions, parent?: BrowserWindow): Electron.BrowserWindowConstructorOptions {
  const options: Electron.BrowserWindowConstructorOptions = {
    width: dimensions.width,
    height: dimensions.height,
    minWidth: 500,
    minHeight: 600,
    center: true,
    autoHideMenuBar: true,
    backgroundColor: authPopupBackgroundColor(),
    webPreferences: {
      session: getBrowserSession(),
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
      webSecurity: true,
      allowRunningInsecureContent: false,
    },
  };
  if (parent && !parent.isDestroyed()) options.parent = parent;
  return options;
}

function authPopupWindowOptions(features: string, parent?: BrowserWindow): Electron.BrowserWindowConstructorOptions | null {
  const dimensions = parseAuthPopupFeatures(features);
  return dimensions ? authPopupWindowOptionsFromDimensions(dimensions, parent) : null;
}

function guardAuthPopup(popup: BrowserWindow, opener: Electron.WebContents) {
  const popupContents = popup.webContents;
  if (popup.isDestroyed() || popupContents.isDestroyed()) return;
  let initialOpenerHost = '';
  let initialOpenerUrl: string | null = null;
  let lastPreRejectedUrl: string | null = null;
  let handledRejectedUrl: string | null = null;
  try {
    if (!opener.isDestroyed()) {
      const openerUrl = opener.getURL();
      initialOpenerUrl = openerUrl;
      initialOpenerHost = normalizeAuthHost(new URL(openerUrl).hostname);
    }
  } catch { /* opener may still be navigating */ }
  const recordPreRejected = (target: string) => {
    if (isGoogleSigninRejectedUrl(target)) return;
    try {
      const parsed = new URL(target);
      if (parsed.protocol === 'https:' && parsed.hostname.toLowerCase() === 'accounts.google.com') {
        lastPreRejectedUrl = parsed.toString();
      }
    } catch { /* ignore */ }
  };
  const promptPopupRecovery = (rejectedUrl: string) => {
    if (popup.isDestroyed() || popupContents.isDestroyed() || handledRejectedUrl === rejectedUrl) return;
    handledRejectedUrl = rejectedUrl;
    writeCrashDiagnostic('AuthRecovery', 'popup-google-signin-rejected', 'accounts.google.com');
    let currentOpenerUrl = initialOpenerUrl;
    try { if (!opener.isDestroyed()) currentOpenerUrl = opener.getURL() || currentOpenerUrl; } catch { /* retain initial opener */ }
    const targets = resolveGoogleAuthRecoveryTargets({ rejectedUrl, lastPreRejectedUrl, openerUrl: currentOpenerUrl });
    const tr = browserLanguage() === 'tr';
    void dialog.showMessageBox(popup, {
      type: 'warning',
      title: tr ? 'Google oturum açma reddedildi' : 'Google sign-in rejected',
      message: tr ? 'Google bu penceredeki oturum isteğini reddetti.' : 'Google rejected the sign-in request in this window.',
      detail: tr
        ? 'Google kimlik doğrulama çerezlerini temizleyip yeniden deneyebilir veya oturumu sistem tarayıcınızda açabilirsiniz.'
        : 'You can reset Google authentication cookies and retry, or open the sign-in flow in your system browser.',
      buttons: tr
        ? ['Çerezleri sıfırla ve yeniden dene', 'Sistem tarayıcısında aç', 'Kapat']
        : ['Reset auth cookies & retry', 'Open in system browser', 'Close'],
      defaultId: 0,
      cancelId: 2,
      noLink: true,
    }).then(async ({ response }) => {
      if (response === 0) {
        handledRejectedUrl = null;
        await executeGoogleAuthRecoveryAction({
          action: 'reset-retry',
          target: targets,
          resetSession: () => resetGoogleAuthSession(getBrowserSession()),
          navigateRetry: async (url) => {
            if (!popup.isDestroyed() && !popupContents.isDestroyed()) {
              await loadUrlWithClientIdentity(popupContents, url).catch(() => undefined);
            }
          },
          openExternal: async () => undefined,
        });
      } else if (response === 1) {
        await executeGoogleAuthRecoveryAction({
          action: 'open-external',
          target: targets,
          resetSession: async () => undefined,
          navigateRetry: async () => undefined,
          openExternal: async (url) => { await shell.openExternal(url).catch(() => undefined); },
          closePopup: () => { if (!popup.isDestroyed()) popup.close(); },
        });
      }
    }).catch(() => undefined);
  };
  watchNativeFrameIdentityReset(popupContents);
  popup.setMenu(null);
  if (process.platform !== 'darwin') popup.setMenuBarVisibility(false);
  popup.setBackgroundColor(authPopupBackgroundColor());
  configureClientHints(popupContents, popupContents.getURL());
  const checkAllowed = (target: string): { ok: boolean; reason: 'opener-destroyed' | 'url-not-allowed' | null; host: string } => {
    if (opener.isDestroyed()) return { ok: false, reason: 'opener-destroyed', host: initialOpenerHost || 'invalid.local' };
    let host = initialOpenerHost;
    try {
      const current = normalizeAuthHost(new URL(opener.getURL()).hostname);
      if (current) host = current;
    } catch { /* retain initial host if opener is mid-navigation */ }
    if (!host) host = 'invalid.local';
    return authPopupAllowed(target, host, 'navigate')
      ? { ok: true, reason: null, host }
      : { ok: false, reason: 'url-not-allowed', host };
  };
  const onWillNavigate = (event: Electron.Event, target: string) => {
    configureClientHints(popupContents, target);
    recordPreRejected(target);
    const verdict = checkAllowed(target);
    if (!verdict.ok) {
      logAuthPopupDiagnostic('popup-navigate', verdict.reason ?? 'url-not-allowed', { targetUrl: target, openerHost: verdict.host });
      event.preventDefault();
    }
  };
  const onWillRedirect = (event: Electron.Event, target: string, _inPlace: boolean, isMainFrame: boolean) => {
    if (isMainFrame) {
      configureClientHints(popupContents, target, false);
      recordPreRejected(target);
    }
    if (!isMainFrame) return;
    const verdict = checkAllowed(target);
    if (!verdict.ok) {
      logAuthPopupDiagnostic('popup-redirect', verdict.reason ?? 'url-not-allowed', { targetUrl: target, openerHost: verdict.host });
      event.preventDefault();
    }
  };
  const onDidStartNavigation = (_event: Electron.Event, target: string, _inPlace: boolean, isMainFrame: boolean) => {
    if (isMainFrame) {
      configureClientHints(popupContents, target, false);
      recordPreRejected(target);
    }
  };
  const onDidNavigate = (_event: Electron.Event, target: string) => {
    if (isGoogleSigninRejectedUrl(target)) promptPopupRecovery(target);
    else recordPreRejected(target);
  };
  const onDidNavigateInPage = (_event: Electron.Event, target: string, isMainFrame: boolean) => {
    if (!isMainFrame) return;
    if (isGoogleSigninRejectedUrl(target)) promptPopupRecovery(target);
    else recordPreRejected(target);
  };
  const onWillPreventUnload = (event: Electron.Event) => {
    if (shouldBypassBeforeUnload({ quitting, quittingForUpdate })) event.preventDefault();
  };
  const cleanup = () => {
    if (!popupContents.isDestroyed()) {
      popupContents.removeListener('will-navigate', onWillNavigate);
      popupContents.removeListener('will-redirect', onWillRedirect);
      popupContents.removeListener('did-start-navigation', onDidStartNavigation);
      popupContents.removeListener('did-navigate', onDidNavigate);
      popupContents.removeListener('did-navigate-in-page', onDidNavigateInPage);
      popupContents.removeListener('will-prevent-unload', onWillPreventUnload);
    }
    opener.removeListener('destroyed', cleanup);
  };
  popupContents.on('will-prevent-unload', onWillPreventUnload);
  popupContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  popupContents.on('will-navigate', onWillNavigate);
  popupContents.on('will-redirect', onWillRedirect);
  popupContents.on('did-start-navigation', onDidStartNavigation);
  popupContents.on('did-navigate', onDidNavigate);
  popupContents.on('did-navigate-in-page', onDidNavigateInPage);
  const currentPopupUrl = popupContents.getURL();
  if (isGoogleSigninRejectedUrl(currentPopupUrl)) promptPopupRecovery(currentPopupUrl);
  else recordPreRejected(currentPopupUrl);
  popup.once('closed', cleanup);
  opener.once('destroyed', cleanup);
}

function createAuxiliaryWindow(value: string): BrowserWindow | null {
  const isLauncher = value === 'bagini://newtab';
  const url = isLauncher ? null : isWebUrl(value);
  if (!url && !isLauncher) return null;
  const initialUrl = url?.toString() ?? 'bagini://newtab';
  const initialTitle = url?.hostname ?? 'Yeni sekme';
  const child = new BrowserWindow({
    width: 1100,
    height: 760,
    title: `${initialTitle} — ${brandDisplayName(browserLanguage())}`,
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(here, 'preload.cjs'),
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
      webSecurity: true,
    },
  });
  const view = new WebContentsView({ webPreferences: {
    session: getBrowserSession(), preload: path.join(here, 'preload-login.cjs'), nodeIntegration: false, contextIsolation: true,
    sandbox: true, webSecurity: true, allowRunningInsecureContent: false, webviewTag: false,
  } });
  watchNativeFrameIdentityReset(view.webContents);
  configureClientHints(view.webContents, initialUrl);
  const record: AuxiliaryBrowser = { window: child, view, url: initialUrl, title: initialTitle };
  auxiliaryBrowsers.set(child.id, record);
  child.contentView.addChildView(view);
  const layout = () => {
    if (child.isDestroyed() || view.webContents.isDestroyed()) return;
    const { width, height } = child.getContentBounds();
    view.setBounds({ x: 0, y: 44, width: Math.max(1, width), height: Math.max(1, height - 44) });
  };
  const sendState = () => {
    if (child.isDestroyed() || child.webContents.isDestroyed() || view.webContents.isDestroyed()) return;
    const actualUrl = view.webContents.getURL();
    const actualPath = (() => { try { return path.resolve(fileURLToPath(actualUrl)); } catch { return ''; } })();
    const launcherPath = path.resolve(here, '../electron/newtab.html');
    record.url = isLauncher && actualPath === launcherPath ? 'bagini://newtab' : actualUrl || record.url;
    record.title = view.webContents.getTitle() || initialTitle;
    child.setTitle(`${record.title} — Bagin`);
    child.webContents.send('bagini:event:aux-state', { url: record.url, title: record.title, canGoBack: view.webContents.navigationHistory.canGoBack(), canGoForward: view.webContents.navigationHistory.canGoForward() });
  };
  const onTitleUpdated = (_event: Electron.Event, title: string) => { record.title = title; sendState(); };
  layout();
  child.on('resize', layout);
  child.on('closed', () => {
    child.removeListener('resize', layout);
    if (!view.webContents.isDestroyed()) {
      view.webContents.removeListener('did-navigate', sendState);
      view.webContents.removeListener('did-navigate-in-page', sendState);
      view.webContents.removeListener('page-title-updated', onTitleUpdated);
    }
    auxiliaryBrowsers.delete(child.id);
    if (!view.webContents.isDestroyed()) view.webContents.close();
  });
  child.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  child.webContents.on('will-navigate', (event, target) => { if (!isTrustedAppUiUrl(target)) event.preventDefault(); });
  child.webContents.on('will-redirect', (event, target) => { if (!isTrustedAppUiUrl(target)) event.preventDefault(); });
  view.webContents.setWindowOpenHandler((details) => {
    const target = details.url;
    let openerHost = url?.hostname ?? '';
    try { openerHost = new URL(view.webContents.getURL()).hostname; } catch { /* retain initial host */ }
    const features = details.features ?? '';
    const popupOptions = details.disposition === 'new-window'
      ? authPopupWindowOptions(features, child)
      : null;
    const authTarget = authPopupAllowed(target, openerHost, 'open');
    if (popupOptions && authTarget) return {
      action: 'allow',
      overrideBrowserWindowOptions: { ...popupOptions, title: 'Kimlik doğrulama' },
    };
    if (details.disposition === 'new-window' || authTarget) {
      const reason = details.disposition !== 'new-window'
        ? 'disposition-not-new-window'
        : !popupOptions
          ? 'missing-popup-features'
          : 'url-not-allowed';
      logAuthPopupDiagnostic('window-open', reason, {
        targetUrl: target,
        openerHost,
        disposition: details.disposition,
        hasFeatures: Boolean(features.trim()),
      });
    }
    const destination = isWebUrl(target);
    if (destination && ['foreground-tab', 'background-tab', 'new-window'].includes(details.disposition)) {
      openWebTargetAsTab(destination.toString(), details.disposition);
    }
    return { action: 'deny' };
  });
  view.webContents.on('will-navigate', (_event, target) => configureClientHints(view.webContents, target));
  view.webContents.on('did-start-navigation', (_event, target, _inPlace, isMainFrame) => { if (isMainFrame) configureClientHints(view.webContents, target, false); });
  view.webContents.on('did-create-window', (popup) => guardAuthPopup(popup, view.webContents));
  view.webContents.on('will-navigate', (event, target) => { if (!isWebUrl(target) && !(isLauncher && isTrustedAppUiUrl(target))) event.preventDefault(); });
  view.webContents.on('will-redirect', (event, target, _inPlace, isMainFrame) => {
    if (isMainFrame) configureClientHints(view.webContents, target, false);
    if (isMainFrame && !isWebUrl(target) && !(isLauncher && isTrustedAppUiUrl(target))) event.preventDefault();
  });
  view.webContents.on('did-navigate', sendState);
  view.webContents.on('did-navigate-in-page', sendState);
  view.webContents.on('page-title-updated', onTitleUpdated);
  view.webContents.on('will-prevent-unload', (event) => {
    if (shouldBypassBeforeUnload({ quitting, quittingForUpdate })) event.preventDefault();
  });
  void child.loadFile(path.join(here, '../electron/auxiliary.html')).then(() => {
    if (child.isDestroyed() || view.webContents.isDestroyed()) return;
    if (isLauncher) void view.webContents.loadFile(path.join(here, '../electron/newtab.html'), { query: { language: browserLanguage(), theme: database.settings().theme } });
    else if (url) void view.webContents.loadURL(url.toString());
  }).catch(() => { if (!child.isDestroyed()) child.close(); });
  return child;
}

function openNewBrowserWindow(
  initialUrl = 'bagini://newtab',
  options: {
    restoreHistory?: { entries: { url: string; title: string }[]; index: number };
    extraTabs?: ClosedTabSnapshot[];
    activeIndex?: number;
  } = {},
): BrowserWindow | null {
  const previous = mainWindow && !mainWindow.isDestroyed() ? mainWindow.getBounds() : null;
  const display = previous ? screen.getDisplayMatching(previous) : screen.getPrimaryDisplay();
  const area = display.workArea;
  const width = 1180;
  const height = 780;
  const x = Math.min(Math.max(area.x, (previous?.x ?? area.x) + 32), area.x + Math.max(0, area.width - width));
  const y = Math.min(Math.max(area.y, (previous?.y ?? area.y) + 32), area.y + Math.max(0, area.height - height));
  const window = createMainWindow({ x, y, width, height });
  if (options.extraTabs && options.extraTabs.length > 0) {
    const createdIds: string[] = [];
    for (const snap of options.extraTabs) {
      const restoreHistory = snap.entries.length > 0 && /^https?:\/\//i.test(snap.url)
        ? { entries: snap.entries, index: snap.index }
        : undefined;
      const created = createTab(snap.url, { restoreHistory });
      createdIds.push(created.id);
    }
    const targetId = createdIds[Math.max(0, Math.min(options.activeIndex ?? 0, createdIds.length - 1))];
    if (targetId && tabs.has(targetId)) activateTab(targetId);
  } else {
    createTab(initialUrl, {
      focusAddressBar: initialUrl === 'bagini://newtab',
      restoreHistory: options.restoreHistory,
    });
  }
  if (window && !window.isDestroyed()) {
    if (window.isMinimized()) window.restore();
    window.show();
    window.focus();
  }
  return window;
}

function captureTabForReopen(tab: BrowserTab): ClosedTabSnapshot | null {
  const contents = liveTabWebContents(tab);
  if (!contents) {
    return sanitizeNavigationStack([], 0, tab.info.url, tab.info.title);
  }
  try {
    const history = contents.navigationHistory;
    const entries = history.getAllEntries().map((entry) => ({ url: entry.url, title: entry.title }));
    const activeIndex = history.getActiveIndex();
    return sanitizeNavigationStack(entries, activeIndex, tab.info.url, tab.info.title);
  } catch {
    return sanitizeNavigationStack([], 0, tab.info.url, tab.info.title);
  }
}

function reopenLastClosed(): boolean {
  const entry = closedTabStack.pop();
  if (!entry) return false;
  if (entry.kind === 'tab') {
    const [snap] = entry.tabs;
    const restoreHistory = snap.entries.length > 0 && /^https?:\/\//i.test(snap.url)
      ? { entries: snap.entries, index: snap.index }
      : undefined;
    if (mainWindow && !mainWindow.isDestroyed() && !mainWindow.webContents.isDestroyed()) {
      createTab(snap.url, { restoreHistory });
    } else {
      openNewBrowserWindow(snap.url, { restoreHistory });
    }
    emitTabs();
    return true;
  }
  openNewBrowserWindow(entry.tabs[0].url, {
    extraTabs: entry.tabs,
    activeIndex: entry.activeIndex,
  });
  emitTabs();
  return true;
}

function createSourceTab(url: string, sourceTabId?: string) {
  const source = isWebUrl(url);
  if (!source) return;
  createTab(source.toString(), { viewSource: true, ...relatedTabOptions(sourceTabId) });
}

type InternalPageName = 'settings' | 'about' | 'bookmarks' | 'downloads' | 'history' | 'passwords' | 'support';

function panelViewMode(view: WebContentsView | null) {
  const contents = liveViewWebContents(view);
  if (!contents) return null;
  try { return new URL(contents.getURL()).searchParams.get('mode'); } catch { return null; }
}

function openOrActivateInternalPage(page: InternalPageName, category: string | null = null) {
  if (page === 'passwords') {
    const open = panelViewMode(panelView) === 'passwords';
    if (open && panelView) { closePanelView(panelView); return 'close'; }
    const action = internalPageAction(false, false);
    if (action === 'open') {
      const contentWidth = mainWindow && !mainWindow.isDestroyed() ? mainWindow.getContentBounds().width : 400;
      openPanel('passwords', { left: Math.max(0, contentWidth - 40), bottom: TOOLBAR_HEIGHT, width: 36 });
    }
    return action;
  }
  const internalUrl = page === 'settings'
    ? (category ? `bagini://settings#${category}` : 'bagini://settings')
    : page === 'about' ? 'bagini://about'
      : page === 'bookmarks' ? 'bagini://bookmarks'
        : page === 'downloads' ? 'bagini://downloads'
          : page === 'history' ? 'bagini://history'
            : 'bagini://support';
  const matchesPage = (url: string) => page === 'settings'
    ? parseSettingsPageUrl(url) !== null
    : url === internalUrl;
  const existing = [...tabs.values()].find((tab) => matchesPage(tab.info.url));
  const action = internalPageAction(Boolean(existing), existing?.info.id === activeTabId);
  if (action === 'open') createTab(internalUrl);
  else if (action === 'activate' && existing) activateTab(existing.info.id);
  if (page === 'settings' && existing && category && settingsCategoryByTab.get(existing.info.id) !== category) {
    settingsCategoryByTab.set(existing.info.id, category);
    existing.info.url = `bagini://settings#${category}`;
    database.updateVisitUrl(historyVisitByTab.get(existing.info.id) ?? null, existing.info.url);
    void existing.view.webContents.loadFile(path.join(here, '../electron/panel.html'), { query: { mode: 'settings', fullpage: 'true', tabId: existing.info.id, category, language: browserLanguage(), theme: database.settings().theme, platform: process.platform } }).catch((error) => emit('browser-error', { tabId: existing.info.id, message: String(error) }));
    emitTabs();
  }
  if (page === 'downloads' && existing && action === 'activate' && liveTabWebContents(existing)) existing.view.webContents.send('bagini:event:downloads-refresh', null);
  if (page === 'history' && existing && action === 'activate' && liveTabWebContents(existing)) existing.view.webContents.send('bagini:event:history-changed', null);
  return action;
}

function openSettingsTab() { openOrActivateInternalPage('settings'); }
function openSettingsPage(category: string | null) { openOrActivateInternalPage('settings', category); }
function openBookmarksTab() { openOrActivateInternalPage('bookmarks'); }
function openDownloadsTab() { openOrActivateInternalPage('downloads'); }

function openWebTargetAsTab(target: string, disposition: string, sourceTabId?: string) {
  const destination = isWebUrl(target);
  if (!destination) return;
  if (!mainWindow || mainWindow.isDestroyed() || mainWindow.webContents.isDestroyed()) createMainWindow();
  if (!mainWindow || mainWindow.isDestroyed() || mainWindow.webContents.isDestroyed()) return;
  const previousActive = activeTabId;
  const newTab = createTab(destination.toString(), relatedTabOptions(sourceTabId));
  if (disposition === 'background-tab' && previousActive && tabs.has(previousActive)) {
    activateTab(previousActive);
    return;
  }
  activateTab(newTab.id);
  mainWindow.show();
  mainWindow.focus();
}

const imageExtensions: Record<string, string> = {
  'image/avif': 'avif', 'image/bmp': 'bmp', 'image/gif': 'gif', 'image/jpeg': 'jpg',
  'image/png': 'png', 'image/svg+xml': 'svg', 'image/tiff': 'tiff', 'image/webp': 'webp', 'image/x-icon': 'ico',
};

function sniffImageExtension(bytes: Uint8Array): string | null {
  const ascii = (from: number, length: number) => String.fromCharCode(...bytes.slice(from, from + length));
  if (bytes[0] === 0x89 && ascii(1, 3) === 'PNG') return 'png';
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'jpg';
  if (ascii(0, 4) === 'GIF8') return 'gif';
  if (ascii(0, 4) === 'RIFF' && ascii(8, 4) === 'WEBP') return 'webp';
  if (ascii(0, 2) === 'BM') return 'bmp';
  if (ascii(0, 4) === 'II*\0' || ascii(0, 4) === 'MM\0*') return 'tiff';
  if (bytes[0] === 0 && bytes[1] === 0 && bytes[2] === 1 && bytes[3] === 0) return 'ico';
  if (ascii(4, 4) === 'ftyp' && /^(avif|avis)$/.test(ascii(8, 4))) return 'avif';
  const text = ascii(0, Math.min(bytes.length, 32)).trimStart().toLowerCase();
  if (text.startsWith('<svg') || (text.startsWith('<?xml') && text.includes('<svg'))) return 'svg';
  return null;
}

async function imageExtension(contents: Electron.WebContents, url: URL): Promise<string> {
  for (const method of ['HEAD', 'GET'] as const) {
    try {
      const response = await contents.session.fetch(url.toString(), method === 'GET' ? { method, headers: { Range: 'bytes=0-0' } } : { method });
      const mime = response.headers.get('content-type')?.split(';')[0].trim().toLowerCase() ?? '';
      if (imageExtensions[mime]) {
        await response.body?.cancel().catch(() => undefined);
        return imageExtensions[mime];
      }
      if (method === 'GET') {
        const reader = response.body?.getReader();
        const chunk = await reader?.read();
        await reader?.cancel().catch(() => undefined);
        const detected = chunk?.value ? sniffImageExtension(chunk.value) : null;
        if (detected) return detected;
        break;
      }
      await response.body?.cancel().catch(() => undefined);
    } catch { /* Fall back to the URL suffix when the server rejects metadata requests. */ }
  }
  let pathname = url.pathname;
  try { pathname = decodeURIComponent(pathname); } catch { /* Keep URL's encoded path for a safe extension fallback. */ }
  const suffix = path.extname(pathname).slice(1).toLowerCase();
  return /^[a-z0-9]{2,5}$/.test(suffix) ? suffix : 'img';
}

async function saveImageAs(contents: Electron.WebContents, imageUrl: string) {
  const url = isWebUrl(imageUrl);
  if (!url || contents.isDestroyed()) return;
  let originalName = 'image';
  try { originalName = path.basename(decodeURIComponent(url.pathname)) || originalName; } catch { /* Keep the safe fallback name for malformed escapes. */ }
  const extension = await imageExtension(contents, url);
  const stem = path.parse(originalName).name || 'image';
  const suggestedName = `${stem}.${extension}`;
  const options: Electron.SaveDialogOptions = {
    title: browserLanguage() === 'tr' ? 'Görseli Kaydet' : 'Save Image',
    buttonLabel: browserLanguage() === 'tr' ? 'Kaydet' : 'Save',
    defaultPath: path.join(app.getPath('downloads'), suggestedName),
    filters: [{ name: browserLanguage() === 'tr' ? 'Görsel dosyaları' : 'Image files', extensions: [extension] }],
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

function emitNotice(message: string) {
  if (mainWindow && !mainWindow.isDestroyed() && !mainWindow.webContents.isDestroyed()) {
    mainWindow.webContents.send('bagini:event:browser-notice', { message });
  }
}

function openPrintDialog(tabId?: string): boolean {
  const language = browserLanguage();
  const resolvedId = tabId ?? activeTabId ?? undefined;
  const tab = resolvedId ? tabs.get(resolvedId) : undefined;
  const contents = tab ? liveTabWebContents(tab) : null;
  if (!tab || !contents || !canExportPageUrl(tab.info.url)) {
    emitNotice(exportBlockedNotice('print', language));
    return false;
  }
  closePrintWindow();
  const windowTitle = language === 'tr' ? 'Yazdır — Bagin Tarayıcı' : 'Print — Bagin Browser';
  printWindow = new BrowserWindow({
    width: PRINT_DIALOG_WINDOW_BOUNDS.width,
    height: PRINT_DIALOG_WINDOW_BOUNDS.height,
    minWidth: PRINT_DIALOG_WINDOW_BOUNDS.minWidth,
    minHeight: PRINT_DIALOG_WINDOW_BOUNDS.minHeight,
    useContentSize: PRINT_DIALOG_WINDOW_BOUNDS.useContentSize,
    resizable: true,
    minimizable: false,
    maximizable: false,
    autoHideMenuBar: true,
    parent: mainWindow && !mainWindow.isDestroyed() ? mainWindow : undefined,
    title: windowTitle,
    icon: nativeImage.createFromPath(path.join(here, `../src/assets/bagin-logo-${resolvedColorTheme() === 'light' ? 'black' : 'white'}.png`)),
    backgroundColor: resolvedColorTheme() === 'light' ? '#f3f5f8' : '#17191f',
    webPreferences: {
      preload: path.join(here, 'preload.cjs'),
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
      webSecurity: true,
    },
  });
  const opened = printWindow;
  opened.on('closed', () => {
    if (printWindow === opened) printWindow = null;
  });
  opened.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  opened.webContents.on('will-navigate', (event, target) => { if (!isTrustedAppUiUrl(target)) event.preventDefault(); });
  opened.webContents.on('will-redirect', (event, target) => { if (!isTrustedAppUiUrl(target)) event.preventDefault(); });
  void opened.loadFile(path.join(here, '../electron/print.html'), {
    query: {
      tabId: tab.info.id,
      title: tab.info.title || tab.info.url,
      url: tab.info.url,
      language,
      theme: database.settings().theme,
    },
  }).catch(() => {
    if (!opened.isDestroyed()) opened.close();
  });
  return true;
}

async function saveTabAsPdf(tabId: string, rawOptions: unknown): Promise<{ saved: boolean; cancelled?: boolean; path?: string }> {
  const language = browserLanguage();
  const tab = tabs.get(tabId) ?? (activeTabId ? tabs.get(activeTabId) : undefined);
  const contents = tab ? liveTabWebContents(tab) : null;
  if (!tab || !contents || !canExportPageUrl(tab.info.url)) {
    emitNotice(exportBlockedNotice('print', language));
    throw new Error(exportBlockedNotice('print', language));
  }
  const options = normalizePrintPdfOptions(rawOptions);
  const defaultPath = path.join(app.getPath('downloads'), suggestedExportFilename(tab.info.title, tab.info.url, '.pdf'));
  const dialogParent = printWindow && !printWindow.isDestroyed() ? printWindow : (mainWindow && !mainWindow.isDestroyed() ? mainWindow : undefined);
  const saveDialogOptions: Electron.SaveDialogOptions = {
    title: language === 'tr' ? 'PDF Olarak Kaydet' : 'Save as PDF',
    defaultPath,
    filters: [{ name: 'PDF', extensions: ['pdf'] }],
  };
  const selection = dialogParent
    ? await dialog.showSaveDialog(dialogParent, saveDialogOptions)
    : await dialog.showSaveDialog(saveDialogOptions);
  if (selection.canceled || !selection.filePath) {
    return { saved: false, cancelled: true };
  }
  const targetPath = selection.filePath.toLowerCase().endsWith('.pdf') ? selection.filePath : `${selection.filePath}.pdf`;
  const pdfBuffer = await contents.printToPDF({
    landscape: options.landscape,
    printBackground: options.printBackground,
    pageSize: options.pageSize,
  });
  writeFileSync(targetPath, pdfBuffer);
  emitNotice(language === 'tr' ? 'PDF kaydedildi.' : 'PDF saved.');
  return { saved: true, path: targetPath };
}

async function printTabToSystem(
  tabId: string,
  rawOptions: unknown,
): Promise<{ printed: boolean; cancelled?: boolean; reason?: string; message?: string }> {
  const language = browserLanguage();
  const tab = tabs.get(tabId) ?? (activeTabId ? tabs.get(activeTabId) : undefined);
  const contents = tab ? liveTabWebContents(tab) : null;
  if (!tab || !contents || !canExportPageUrl(tab.info.url)) {
    const message = exportBlockedNotice('print', language);
    emitNotice(message);
    return { printed: false, reason: 'blocked-url', message };
  }
  const options = normalizePrintPdfOptions(rawOptions);
  const dialogWindow = printWindow && !printWindow.isDestroyed() ? printWindow : null;
  if (dialogWindow) {
    try { dialogWindow.hide(); } catch { /* best-effort hide before native dialog */ }
  }
  if (mainWindow && !mainWindow.isDestroyed()) {
    try { mainWindow.focus(); } catch { /* best-effort focus */ }
  }
  try { contents.focus(); } catch { /* best-effort focus */ }
  await new Promise<void>((resolve) => setTimeout(resolve, 30));
  if (contents.isDestroyed()) {
    const formatted = formatSystemPrintError('tab-closed', language);
    emitNotice(formatted.message);
    if (dialogWindow && !dialogWindow.isDestroyed()) {
      dialogWindow.show();
      dialogWindow.focus();
    }
    return { printed: false, cancelled: false, reason: 'tab-closed', message: formatted.message };
  }
  const printResult = await new Promise<{ success: boolean; failureReason: string }>((resolve) => {
    try {
      contents.print(
        {
          silent: false,
          landscape: options.landscape,
          printBackground: options.printBackground,
        },
        (success, failureReason) => {
          resolve({ success, failureReason: failureReason ?? '' });
        },
      );
    } catch (error) {
      resolve({ success: false, failureReason: error instanceof Error ? error.message : String(error) });
    }
  });
  if (printResult.success) {
    closePrintWindow();
    emitNotice(language === 'en' ? 'Sent to printer.' : 'Yazıcıya gönderildi.');
    return { printed: true };
  }
  const formatted = formatSystemPrintError(printResult.failureReason, language);
  emitNotice(formatted.message);
  if (formatted.cancelled) {
    closePrintWindow();
    return { printed: false, cancelled: true, reason: printResult.failureReason, message: formatted.message };
  }
  if (dialogWindow && !dialogWindow.isDestroyed()) {
    dialogWindow.show();
    dialogWindow.focus();
  }
  return { printed: false, cancelled: false, reason: printResult.failureReason, message: formatted.message };
}

async function savePageForTab(tabId?: string): Promise<{ saved: boolean; cancelled?: boolean; reason?: string; path?: string }> {
  const language = browserLanguage();
  const resolvedId = tabId ?? activeTabId ?? undefined;
  const tab = resolvedId ? tabs.get(resolvedId) : undefined;
  const contents = tab ? liveTabWebContents(tab) : null;
  if (!tab || !contents || !canExportPageUrl(tab.info.url)) {
    emitNotice(exportBlockedNotice('save', language));
    return { saved: false, reason: 'internal-page' };
  }
  const defaultPath = path.join(app.getPath('downloads'), suggestedExportFilename(tab.info.title, tab.info.url, '.html'));
  const dialogOptions: Electron.SaveDialogOptions = {
    title: language === 'tr' ? 'Sayfayı Farklı Kaydet' : 'Save Page As',
    defaultPath,
    filters: [
      { name: language === 'tr' ? 'Web Sayfası, Tam (*.html)' : 'Webpage, Complete (*.html)', extensions: ['html', 'htm'] },
      { name: language === 'tr' ? 'Web Sayfası, Tek Dosya (*.mhtml)' : 'Webpage, Single File (*.mhtml)', extensions: ['mhtml', 'mht'] },
      { name: language === 'tr' ? 'Web Sayfası, Yalnızca HTML (*.html)' : 'Webpage, HTML Only (*.html)', extensions: ['html', 'htm'] },
    ],
  };
  const selection = mainWindow && !mainWindow.isDestroyed()
    ? await dialog.showSaveDialog(mainWindow, dialogOptions)
    : await dialog.showSaveDialog(dialogOptions);
  if (selection.canceled || !selection.filePath) {
    return { saved: false, cancelled: true };
  }
  const saveType = saveTypeForPath(selection.filePath);
  await contents.savePage(selection.filePath, saveType);
  emitNotice(language === 'tr' ? 'Sayfa kaydedildi.' : 'Page saved.');
  return { saved: true, path: selection.filePath };
}

function showPageContextMenu(contents: Electron.WebContents, tabId: string, initialUrl: string, params: Electron.ContextMenuParams) {
  if (contents.isDestroyed()) return;
  const language = browserLanguage();
  const labels = language === 'tr'
    ? { openTab: 'Bağlantıyı Yeni Sekmede Aç', openWindow: 'Bağlantıyı Yeni Pencerede Aç', copyLink: 'Bağlantı Adresini Kopyala', openImageTab: 'Görseli Yeni Sekmede Aç', saveImage: 'Görseli Farklı Kaydet…', copyImage: 'Görsel Adresini Kopyala', cut: 'Kes', copy: 'Kopyala', paste: 'Yapıştır', selectAll: 'Tümünü Seç', back: 'Geri', forward: 'İleri', reload: 'Yenile', find: 'Bul…   Ctrl+F', savePage: 'Sayfayı Farklı Kaydet…   Ctrl+S', print: 'Sayfayı Yazdır…   Ctrl+P', source: 'Sayfa Kaynağını Görüntüle', inspect: 'İncele', translateSelection: 'Seçili metni çevir' }
    : { openTab: 'Open Link in New Tab', openWindow: 'Open Link in New Window', copyLink: 'Copy Link Address', openImageTab: 'Open Image in New Tab', saveImage: 'Save Image As…', copyImage: 'Copy Image Address', cut: 'Cut', copy: 'Copy', paste: 'Paste', selectAll: 'Select All', back: 'Back', forward: 'Forward', reload: 'Reload', find: 'Find…   Ctrl+F', savePage: 'Save Page As…   Ctrl+S', print: 'Print Page…   Ctrl+P', source: 'View Page Source', inspect: 'Inspect', translateSelection: 'Translate selected text' };
  const linkUrl = isWebUrl(params.linkURL)?.toString() ?? null;
  const imageUrl = params.mediaType === 'image' ? isWebUrl(params.srcURL)?.toString() ?? null : null;
  const selectedText = canOfferSelectedTextTranslation(params.isEditable, params.formControlType, params.selectionText);
  const items: Electron.MenuItemConstructorOptions[] = [];
  if (linkUrl) {
    items.push(
      { label: labels.openTab, click: () => { if (tabs.has(tabId)) createTab(linkUrl, relatedTabOptions(tabId)); } },
      { label: labels.openWindow, click: () => { openNewBrowserWindow(linkUrl); } },
      { label: labels.copyLink, click: () => clipboard.writeText(linkUrl) },
      { type: 'separator' },
    );
  }
  if (imageUrl) {
    items.push(
      { label: labels.openImageTab, click: () => { if (tabs.has(tabId)) createTab(imageUrl, relatedTabOptions(tabId)); } },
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
      { label: labels.translateSelection, click: () => { void showSelectedTextTranslation(contents, tabId, params); } },
      { type: 'separator' },
      { label: labels.cut, role: 'cut', enabled: false },
      { label: labels.copy, role: 'copy' },
      { label: labels.paste, role: 'paste', enabled: false },
      { label: labels.selectAll, role: 'selectAll' },
      { type: 'separator' },
    );
  }
  const location = tabs.get(tabId)?.info.url ?? initialUrl;
  items.push(
    { label: labels.back, enabled: contents.navigationHistory.canGoBack(), click: () => contents.goBack() },
    { label: labels.forward, enabled: contents.navigationHistory.canGoForward(), click: () => contents.goForward() },
    { label: labels.reload, click: () => contents.reload() },
    { label: labels.find, click: () => { if (activeTabId === tabId) void openFindBar(); } },
    { type: 'separator' },
    { label: labels.savePage, click: () => { void savePageForTab(tabId); } },
    { label: labels.print, click: () => { openPrintDialog(tabId); } },
    { label: labels.source, click: () => createSourceTab(location, tabId) },
    { label: labels.inspect, click: () => { contents.openDevTools({ mode: 'detach' }); contents.inspectElement(params.x, params.y); } },
  );
  const owner = contextForSender(contents)?.window ?? mainWindow;
  Menu.buildFromTemplate(items).popup({ window: owner ?? undefined });
}

async function showSelectedTextTranslation(contents: Electron.WebContents, tabId: string, params: Electron.ContextMenuParams) {
  const selection = prepareSelectedText(params.selectionText);
  if (!selection.text || contents.isDestroyed()) return;
  const context = contextForSender(contents);
  const owner = context?.window;
  if (!owner || owner.isDestroyed() || !context?.state.tabs.has(tabId)) return;
  closeSelectedTranslation(tabId);
  const content = owner.getContentBounds();
  const width = Math.min(360, Math.max(280, content.width - 16));
  const height = Math.min(250, Math.max(190, content.height - 16));
  const controller = new AbortController();
  const panel = new WebContentsView({
    webPreferences: { nodeIntegration: false, contextIsolation: true, sandbox: true, webSecurity: true },
  });
  panel.setBackgroundColor('#17191d');
  panel.setBorderRadius(12);
  panel.setVisible(false);
  const closeOnPageClick = (_event: Electron.Event, input: Electron.Input): void => {
    if (input.type === 'mouseDown' && selectedTranslationViews.get(tabId)?.view === panel) closeSelectedTranslation(tabId);
  };
  const pageInputEmitter = contents as unknown as NodeJS.EventEmitter;
  pageInputEmitter.on('input-event', closeOnPageClick);
  selectedTranslationViews.set(tabId, { view: panel, owner, abort: controller });
  panel.webContents.on('destroyed', () => {
    if (!contents.isDestroyed()) pageInputEmitter.removeListener('input-event', closeOnPageClick);
    controller.abort();
    if (selectedTranslationViews.get(tabId)?.view === panel) {
      selectedTranslationViews.delete(tabId);
      if (!owner.isDestroyed()) owner.contentView.removeChildView(panel);
    }
  });
  panel.webContents.on('blur', () => setTimeout(() => {
    const liveTranslation = liveViewWebContents(panel);
    if (selectedTranslationViews.get(tabId)?.view === panel && liveTranslation && !liveTranslation.isFocused()) closeSelectedTranslation(tabId);
  }, 100));
  let scroll = { x: 0, y: 0 };
  try { scroll = await contents.executeJavaScript('({ x: window.scrollX || 0, y: window.scrollY || 0 })', true); } catch { /* fall back to the context-menu point */ }
  if (owner.isDestroyed() || !liveViewWebContents(panel) || controller.signal.aborted) return;
  const anchor = params.selectionRect;
  const wantedX = Math.round((anchor?.x ?? params.x) - scroll.x);
  const wantedY = Math.round(TOOLBAR_HEIGHT + (anchor?.y ?? params.y) - scroll.y + (anchor?.height ?? 0));
  const x = Math.max(8, Math.min(wantedX, Math.max(8, content.width - width - 8)));
  const y = Math.max(8, Math.min(wantedY, Math.max(8, content.height - height - 8)));
  panel.setBounds({ x, y, width, height });
  try { await panel.webContents.loadFile(path.join(here, '../electron/translation-popover.html')); }
  catch (error) {
    const errorCode = (error as NodeJS.ErrnoException)?.code ?? (error instanceof Error ? error.name : 'Error');
    writeCrashDiagnostic('Translation', 'selected-text-ui-load-failed', errorCode);
    if (!owner.isDestroyed() && !owner.webContents.isDestroyed()) {
      owner.webContents.send('bagini:event:translation-ui-error', {
        message: database.settings().language === 'tr'
          ? 'Seçili metin çeviri kartı açılamadı. Bagin’ı yeniden başlatıp tekrar deneyin.'
          : 'The selected text translation card could not be opened. Restart Bagin and try again.',
      });
    }
    closeSelectedTranslation(tabId);
    return;
  }
  if (owner.isDestroyed() || !liveViewWebContents(panel) || controller.signal.aborted) return;
  owner.contentView.addChildView(panel);
  panel.setBounds({ x, y, width, height });
  panel.setVisible(true);

  const target = database.settings().translationTargetLanguage;
  const source = detectSelectedTextLanguage(selection.text);
  const update = (state: Record<string, unknown>) => {
    const liveTranslation = liveViewWebContents(panel);
    if (!liveTranslation) return;
    const safeJson = JSON.stringify(state).replace(/</g, '\\u003c');
    void liveTranslation.executeJavaScript(`window.setTranslationState(${safeJson})`).catch(() => undefined);
  };
  const base = { source: source ?? '—', target, truncated: selection.truncated };
  if (!source) {
    update({ ...base, text: selection.text, status: 'error', message: target === 'tr' ? 'Kaynak dil algılanamadı.' : 'Could not detect the source language.' });
    return;
  }
  if (source === target) {
    update({ ...base, text: selection.text, status: 'done', message: target === 'tr' ? 'Metin zaten Türkçe.' : 'Text is already in English.' });
    return;
  }
  const pair = translationPairForLanguages(source, target);
  if (!pair) {
    update({ ...base, text: selection.text, status: 'error', message: 'Bu dil çifti desteklenmiyor.' });
    return;
  }
  const progress = (current: number, total: number) => update({ ...base, text: selection.text, status: 'loading', progress: total ? Math.round(current / total * 100) : 0, message: target === 'tr' ? 'Çeviri modeli doğrulanıyor…' : 'Verifying translation model…' });
  progress(0, 1);
  if (selection.truncated) update({ ...base, text: selection.text, status: 'loading', progress: 0, message: target === 'tr' ? 'Metin 2.000 karakterle sınırlandı; çeviri hazırlanıyor…' : 'Text was limited to 2,000 characters; preparing translation…' });
  try {
    const modelDir = await prepareTranslationModels(pair, progress, controller.signal);
    if (controller.signal.aborted) return;
    update({ ...base, text: selection.text, status: 'translating', progress: 100, message: target === 'tr' ? 'Çevriliyor…' : 'Translating…' });
    const translated = await translateText(selection.text, modelDir, pair, controller.signal);
    if (controller.signal.aborted) return;
    update({ ...base, text: translated, status: 'done', message: selection.truncated ? (target === 'tr' ? 'İlk 2.000 karakter çevrildi.' : 'First 2,000 characters translated.') : '' });
  } catch (error) {
    if (controller.signal.aborted) return;
    writeCrashDiagnostic('Translation', 'selected-text-model-error', error instanceof Error ? error.name : 'Error');
    update({ ...base, text: selection.text, status: 'error', message: error instanceof Error ? error.message : 'Çeviri başarısız.' });
  }
}

function isLiveActiveTabView(id: string, view: WebContentsView, contents: Electron.WebContents, owner: BrowserWindow): boolean {
  try {
    if (quitting || !owner || owner !== mainWindow || owner.isDestroyed() || owner.webContents.isDestroyed()) return false;
    const current = tabs.get(id);
    return activeTabId === id && !!current && current.view === view &&
      view.webContents === contents && !contents.isDestroyed() && !view.webContents.isDestroyed();
  } catch {
    // Electron objects may be invalidated between native callbacks. Treat that
    // state as stale and leave the failed request rejected without UI work.
    return false;
  }
}

function handleBrowserShortcut(
  event: { preventDefault: () => void },
  input: { type: string; key: string; control?: boolean; meta?: boolean; shift?: boolean; alt?: boolean; code?: string },
  targetTabId?: string,
  allowNewWindow = true,
) {
  if (input.type !== 'keyDown') return;
  const key = input.key.toLowerCase();
  const modified = Boolean(input.control || input.meta);
  const id = targetTabId ?? activeTabId ?? undefined;
  const tab = id ? tabs.get(id) : undefined;
  const contents = tab?.view.webContents;
  if (modified && input.shift && key === 't') {
    event.preventDefault();
    reopenLastClosed();
  } else if (modified && key === 't') {
    event.preventDefault();
    createTab('bagini://newtab', { focusAddressBar: true });
  } else if (modified && key === 'd') {
    event.preventDefault();
    openActiveBookmarkEditor();
  } else if (modified && key === 'w') {
    event.preventDefault();
    if (id) closeTab(id);
  } else if (modified && key === 'n') {
    if (!allowNewWindow) return;
    event.preventDefault();
    openNewBrowserWindow();
  } else if (input.key === 'F5' || (modified && key === 'r')) {
    event.preventDefault();
    if (id) reloadTab(id);
  } else if (modified && key === ',') {
    event.preventDefault();
    openSettingsTab();
  } else if (modified && key === 'f') {
    event.preventDefault();
    void openFindBar();
  } else if (input.key === 'F3' || (modified && key === 'g')) {
    event.preventDefault();
    stepFind(!input.shift);
  } else if (input.key === 'Escape' && findBarTabId === id) {
    event.preventDefault();
    closeFindBar();
  } else if (modified && key === '0') {
    event.preventDefault();
    if (tab) setTabZoom(tab, 1);
    if (id === activeTabId) emitTabs();
  } else if (modified && (key === '+' || key === '=' || key === 'add')) {
    event.preventDefault();
    if (contents) changePageZoom(contents, 1);
  } else if (modified && (key === '-' || key === '_' || key === 'subtract')) {
    event.preventDefault();
    if (contents) changePageZoom(contents, -1);
  } else if ((modified && key === 'l') || (input.alt && key === 'd')) {
    event.preventDefault();
    requestAddressBarFocus(true);
  } else if (modified && key === 'h') {
    event.preventDefault();
    openOrActivateInternalPage('history');
  } else if (modified && input.shift && key === 'o') {
    event.preventDefault();
    openOrActivateInternalPage('bookmarks');
  } else if (modified && input.shift && (key === 'delete' || key === 'backspace' || input.code === 'Delete')) {
    event.preventDefault();
    void clearAllLocalData();
  } else if (modified && key === 'j') {
    event.preventDefault();
    openOrActivateInternalPage('downloads');
  } else if (modified && !input.shift && key === 's') {
    event.preventDefault();
    void savePageForTab(id);
  } else if (modified && !input.shift && key === 'p') {
    event.preventDefault();
    openPrintDialog(id);
  } else if (input.key === 'F12') {
    event.preventDefault();
    contents?.openDevTools({ mode: 'detach' });
  }
}

async function clearAllLocalData(): Promise<boolean> {
  const isTurkish = browserLanguage() === 'tr';
  const options: Electron.MessageBoxOptions = {
    type: 'warning',
    title: isTurkish ? 'Tüm yerel verileri temizle' : 'Clear all local data',
    message: isTurkish
      ? 'Yer imleri, geçmiş, indirme kayıtları, kayıtlı girişler ve ayarlar silinecek.'
      : 'Bookmarks, history, download records, saved sign-ins, and settings will be deleted.',
    detail: isTurkish
      ? 'Bu işlem geri alınamaz. Uygulama varsayılan ayarlarla yeniden başlar.'
      : 'This cannot be undone. The app will return to its default settings.',
    buttons: [isTurkish ? 'İptal' : 'Cancel', isTurkish ? 'Tüm verileri sil' : 'Clear all data'],
    defaultId: 0,
    cancelId: 0,
    noLink: true,
  };
  const confirmation = mainWindow && !mainWindow.isDestroyed()
    ? await dialog.showMessageBox(mainWindow, options)
    : await dialog.showMessageBox(options);
  if (confirmation.response !== 1) return false;
  database.clearAll();
  closedTabStack.clear();
  adBlockEnabled = database.settings().adBlockEnabled;
  thirdPartyCookiesBlockedEnabled = database.thirdPartyCookiesBlocked();
  notifyGeolocationStateChanged();
  notifyWebAuthnStateChanged();
  for (const targetSession of activeSessionsForClearing()) {
    await clearSessionCookiesAndStorage(targetSession);
    await clearSessionCaches(targetSession);
  }
  reloadExternalWebTabsAcrossWindows();
  emit('downloads-changed', []);
  emit('history-changed', null);
  emit('settings-changed', { ...database.settings(), recordingPaused });
  return true;
}

function createTab(input: string, options: { viewSource?: boolean; focusAddressBar?: boolean; insertAfterTabId?: string; openerTabId?: string; localFile?: boolean; deferred?: boolean; restoreHistory?: { entries: { url: string; title: string }[]; index: number } } = {}): TabInfo {
  if (!mainWindow || mainWindow.isDestroyed() || mainWindow.webContents.isDestroyed()) throw new Error('Ana pencere hazır değil.');
  closeAddressSuggestions();
  let localFileUrl: string | null = null;
  if (options.localFile) {
    try {
      const parsed = new URL(input);
      if (parsed.protocol !== 'file:') throw new Error('Invalid local file URL');
      localFileUrl = parsed.toString();
    } catch { throw new Error('Yerel dosya yolu doğrulanamadı.'); }
  }
  const isSupportPage = input === 'bagini://support';
  const isAboutPage = input === 'bagini://about';
  const isNewTabPage = input === 'bagini://newtab';
  const isBookmarksPage = input === 'bagini://bookmarks';
  const settingsPage = parseSettingsPageUrl(input);
  const isSettingsPage = settingsPage !== null;
  const isDownloadsPage = input === 'bagini://downloads';
  const isHistoryPage = input === 'bagini://history';
  const isInternalPage = isSupportPage || isAboutPage || isNewTabPage || isBookmarksPage || isSettingsPage || isDownloadsPage || isHistoryPage;
  const url = isSettingsPage ? settingsPage.url : isInternalPage ? input : localFileUrl ?? resolveInput(input);
  const loadUrl = options.viewSource ? `view-source:${url}` : url;
  const id = `page-${++nextTabId}`;
  if (isSettingsPage) settingsCategoryByTab.set(id, settingsPage.category);
  const view = new WebContentsView({
    webPreferences: {
      session: getBrowserSession(),
      preload: options.localFile ? undefined : path.join(here, isSettingsPage || isDownloadsPage || isHistoryPage ? 'preload.cjs' : 'preload-login.cjs'),
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
      webSecurity: true,
      allowRunningInsecureContent: false,
      backgroundThrottling: true,
      webviewTag: false,
      disableHtmlFullscreenWindowResize: false,
    },
  });
  const info: TabInfo = {
    id,
    title: options.viewSource ? `Kaynak: ${new URL(url).hostname}` : isSupportPage ? 'Destek Ol' : isAboutPage ? 'Hakkında' : isNewTabPage ? 'Yeni sekme' : isBookmarksPage ? 'Yer imleri' : isSettingsPage ? 'Ayarlar' : isHistoryPage ? (browserLanguage() === 'tr' ? 'Geçmiş' : 'History') : isDownloadsPage ? (browserLanguage() === 'tr' ? 'İndirilenler' : 'Downloads') : options.localFile ? path.basename(fileURLToPath(url)) : new URL(url).hostname,
    url: loadUrl,
    security: isWebUrl(loadUrl)?.protocol === 'http:' ? 'insecure' : isWebUrl(loadUrl)?.protocol === 'https:' ? 'secure' : undefined,
  };
  tabs.set(id, { info, view, openerTabId: options.openerTabId, isLoading: false, refreshSequence: 0, localFile: options.localFile });
  const createdTab = tabs.get(id)!;
  insertTabAfter(id, options.insertAfterTabId);
  const contents = view.webContents;
  contents.setBackgroundThrottling(true);
  const deferLoad = Boolean(options.deferred && !isInternalPage && !options.localFile && !options.restoreHistory);
  if (!options.localFile) {
    watchNativeFrameIdentityReset(contents);
    if (!deferLoad) configureClientHints(contents, loadUrl);
  }
  // The address field lives in the main renderer while page content is a
  // separate WebContentsView. Clicking the page can move focus to this
  // WebContents without blurring the address input's DOM element, so dismiss
  // the native suggestions popup at the content focus boundary as well.
  contents.on('focus', () => {
    if (activeTabId === id) {
      closeAddressSuggestions();
      if (!panelDialogOpen && panelView) closePanelView(panelView);
    }
  });
  // Keep zoom isolated per WebContents so setZoomFactor changes the rendered
  // page, while zoomByOrigin below preserves the browser's same-origin policy.
  contents.setZoomMode('isolated');
  const initialZoom = zoomByOrigin.get(zoomKeyForTab({ info }) ?? '') ?? 1;
  contents.setZoomFactor(initialZoom);
  contents.on('did-start-loading', () => {
    const tab = tabs.get(id);
    if (!tab || tab.isLoading) return;
    tab.isLoading = true;
    emitTabs();
  });
  contents.on('did-stop-loading', () => {
    const tab = tabs.get(id);
    if (!tab || !tab.isLoading) return;
    tab.isLoading = false;
    emitTabs();
  });
  contents.on('did-finish-load', () => {
    detectTranslationOfferForTab(createdTab);
    emitTabsForTab(createdTab);
  });
  {
    contents.on('preload-error', (_event, _preloadPath, error) => {
      writeCrashDiagnostic('Preload', 'preload-error', error instanceof Error ? error.name : 'Error');
    });
  }
  contents.on('will-prevent-unload', (event) => {
    if (shouldBypassBeforeUnload({ quitting, quittingForUpdate })) event.preventDefault();
  });
  contents.on('found-in-page', (_event, result) => {
    const liveFind = liveViewWebContents(findBarView);
    if (findBarTabId !== id || activeTabId !== id || !liveFind) return;
    liveFind.send('bagini:event:find-result', {
      requestId: result.requestId,
      activeMatchOrdinal: result.activeMatchOrdinal,
      matches: result.matches,
      finalUpdate: result.finalUpdate,
    });
  });

  contents.on('did-start-navigation', (_event, navigationUrl, isInPlace, isMainFrame) => {
    if (!isMainFrame) return;
    const navTab = tabs.get(id);
    if (navTab) navTab.deferredUrl = undefined;
    closeSelectedTranslation(id);
    translationPairsByTab.delete(id);
    if (isNetworkErrorPageUrl(navigationUrl)) return;
    if (!isInPlace) {
      mainNavigationGeneration.set(id, (mainNavigationGeneration.get(id) ?? 0) + 1);
      if (certificateWarnings.has(id) || networkErrorPageTabs.has(id)) {
        certificateWarnings.delete(id);
        blockedCertificateTabs.delete(id);
        networkErrorPageTabs.delete(id);
        offlineRetryTabs.delete(id);
      }
      clearPageTranslation(id, true);
      if (activeTabId === id) closeAddressSuggestions();
      if (findBarTabId === id) closeFindBar();
      cancelPermissionPromptForTab(id);
      cancelExternalSchemePromptForTab(id);
      blockedPopupTargets.delete(id);
      siteAlertDismissedPopupsByTab.delete(id);
      if (activeTabId === id) syncSiteAlertView();
    }
  });

  // Do not attach a certificate-error callback to individual WebContents.
  // On Linux/Electron 45.7.0 a rejected subresource certificate (seen on the
  // Pexels Sentry endpoint) reproduces a native SIGSEGV after callback(false),
  // even in a plain BrowserWindow with no other Bagin handlers. Chromium's
  // default verifier still rejects bad subresource certificates; main-frame
  // failures are surfaced by did-fail-load below as a local warning.

  contents.on('enter-html-full-screen', () => {
    if (!mainWindow || mainWindow.isDestroyed()) return;
    htmlFullscreenTabId = id;
    layoutTabs();
  });
  contents.on('leave-html-full-screen', () => {
    if (htmlFullscreenTabId !== id) return;
    htmlFullscreenTabId = null;
    layoutTabs();
  });

  contents.on('context-menu', (_event, params) => showPageContextMenu(contents, id, url, params));
  contents.on('before-input-event', (event, inputEvent) => {
    if ((inputEvent.type === 'keyDown' || inputEvent.type === 'rawKeyDown') && inputEvent.key === 'Escape' && selectedTranslationViews.has(id)) {
      event.preventDefault(); closeSelectedTranslation(id); return;
    }
    if (inputEvent.type === 'keyDown' || inputEvent.type === 'rawKeyDown') recentUserGestureAt.set(id, Date.now());
    handleBrowserShortcut(event, inputEvent, id);
  });
  contents.on('input-event', (event, inputEvent) => {
    if (inputEvent.type === 'mouseDown' || inputEvent.type === 'mouseUp' || inputEvent.type === 'touchStart' || inputEvent.type === 'touchEnd' || inputEvent.type === 'gestureTap') recentUserGestureAt.set(id, Date.now());
    if (inputEvent.type !== 'mouseWheel') return;
    const wheel = inputEvent as Electron.MouseWheelInputEvent;
    const deltaX = wheel.deltaX ?? 0;
    const deltaY = wheel.deltaY ?? 0;
    if (process.platform === 'darwin') return;
    if (!wheel.hasPreciseScrollingDeltas || Math.abs(deltaX) < 90 || Math.abs(deltaX) < Math.abs(deltaY) * 1.35) return;
    const now = Date.now();
    const swipeState = contents as Electron.WebContents & { __baginSwipeAt?: number };
    if (now - (swipeState.__baginSwipeAt ?? 0) < 650) return;
    swipeState.__baginSwipeAt = now;
    event.preventDefault();
    if (deltaX < 0 && contents.navigationHistory.canGoForward()) contents.goForward();
    else if (deltaX > 0 && contents.navigationHistory.canGoBack()) contents.goBack();
  });

  contents.setWindowOpenHandler((details) => {
    // The local support page opens the payment provider only after an explicit
    // button click. Keep the payment destination inside a normal Bagin tab.
    if (tabs.get(id)?.info.url === 'bagini://support' && details.url === 'bagini://donate-now') {
      createTab(DONATE_URL, relatedTabOptions(id));
      return { action: 'deny' };
    }
    if (tabs.get(id)?.info.url === 'bagini://about' && details.url === 'bagini://open-pages') {
      createTab(PAGES_URL, relatedTabOptions(id));
      return { action: 'deny' };
    }
    if (tabs.get(id)?.info.url === 'bagini://about' && details.url === 'bagini://open-support') {
      createTab('bagini://support', relatedTabOptions(id));
      return { action: 'deny' };
    }
    if ((tabs.get(id)?.info.url === 'bagini://support' || tabs.get(id)?.info.url === 'bagini://about') && details.url === SPONSORS_URL) {
      createTab(SPONSORS_URL, relatedTabOptions(id));
      return { action: 'deny' };
    }
    let currentHost = new URL(url).hostname;
    try { currentHost = new URL(contents.getURL()).hostname; } catch { /* retain initial host */ }
    const features = details.features ?? '';
    const gestureAgeMs = recentUserGestureAt.has(id)
      ? Date.now() - (recentUserGestureAt.get(id) ?? 0)
      : Number.POSITIVE_INFINITY;
    const popupOrigin = normalizePermissionOrigin(contents.getURL());
    const popupsAllowed = !!popupOrigin && sitePermissionDecision(popupOrigin, 'popups') === 'allow';
    const classification = classifyWindowOpenForAuthPopup({
      url: details.url,
      openerHost: currentHost,
      disposition: details.disposition,
      features,
      gestureAgeMs,
      popupsAllowed,
    });
    if (classification.decision === 'allow-auth-popup') {
      return {
        action: 'allow',
        overrideBrowserWindowOptions: { ...authPopupWindowOptionsFromDimensions(classification.dimensions, mainWindow ?? undefined), title: 'Kimlik doğrulama' },
      };
    }
    if (classification.diagnosticReason) {
      logAuthPopupDiagnostic('window-open', classification.diagnosticReason, {
        targetUrl: details.url,
        openerHost: currentHost,
        disposition: details.disposition,
        hasFeatures: Boolean(features.trim()),
        userGesture: classification.generalUserGesture,
        popupsAllowed,
      });
    }
    // Regular links with no popup features opened as new-window (e.g. Shift+click)
    // open in a full browser window; un-sized tab dispositions remain tabs.
    const target = isWebUrl(details.url);
    if (target && (classification.generalUserGesture || popupsAllowed)) {
      const openMode = nonAuthWindowOpenTarget(details.disposition, features);
      if (openMode === 'new-window') {
        openNewBrowserWindow(target.toString());
      } else if (openMode === 'tab') {
        openWebTargetAsTab(target.toString(), details.disposition, id);
      }
    } else if (target && !classification.generalUserGesture && !popupsAllowed) {
      const existing = blockedPopupTargets.get(id) ?? [];
      if (!existing.includes(target.toString())) blockedPopupTargets.set(id, [...existing, target.toString()].slice(-20));
      emitTabs();
      if (activeTabId === id) syncSiteAlertView();
    } else if (!target && classification.generalUserGesture && externalSchemeFromUrl(details.url)) {
      void promptExternalScheme(details.url);
    }
    return { action: 'deny' };
  });

  contents.on('did-create-window', (popup) => {
    // setWindowOpenHandler(action: 'allow') creates a real child window with
    // Chromium's opener relationship. Keep it alive until Firebase's own
    // handler posts its result and closes it; closing on did-navigate races
    // the handler's page load and breaks signInWithPopup.
    guardAuthPopup(popup, contents);
  });
  contents.on('will-navigate', (event, target) => {
    if (tabs.get(id)?.localFile) {
      if (target.startsWith('file:')) {
        if (target !== url) event.preventDefault();
        return;
      }
      const destination = isWebUrl(target);
      if (destination) {
        event.preventDefault();
        createTab(destination.toString());
      } else event.preventDefault();
      return;
    }
    configureClientHints(contents, target);
    if (target.startsWith('file://')) {
      try {
        if (path.resolve(fileURLToPath(new URL(target))) === path.resolve(here, '../electron/newtab.html')) return;
      } catch { /* reject malformed file navigation */ }
      event.preventDefault();
      return;
    }
    if (options.viewSource && target.startsWith('view-source:https://')) return;
    if (!isWebUrl(target)) {
      event.preventDefault();
      if (externalSchemeFromUrl(target)) void promptExternalScheme(target);
    }
  });
  contents.on('will-redirect', (event, target, _inPlace, isMainFrame) => {
    if (tabs.get(id)?.localFile && target.startsWith('file:') && target !== url) { event.preventDefault(); return; }
    if (tabs.get(id)?.localFile && isWebUrl(target)) { event.preventDefault(); createTab(target); return; }
    if (isMainFrame) configureClientHints(contents, target, false);
    if (isMainFrame && !isWebUrl(target)) event.preventDefault();
  });
  contents.on('did-start-navigation', (_event, target, isInPlace, isMainFrame) => {
    if (!isMainFrame || isInPlace) return;
    if (activeTabId === id) closeMenuPanel();
    if (isNetworkErrorPageUrl(target)) return;
    if (!tabs.get(id)?.localFile || !target.startsWith('file:')) configureClientHints(contents, target, false);
    const tab = tabs.get(id);
    const currentUrl = tab ? isWebUrl(tab.info.url) : null;
    const nextUrl = isWebUrl(target);
    if (!tab || currentUrl?.origin === nextUrl?.origin) return;
    tab.info.favicon = undefined;
    emitTabs();
  });
  contents.on('did-navigate', (_event, target) => {
    if (isNetworkErrorPageUrl(target)) { emitTabsForTab(createdTab); return; }
    const destination = isWebUrl(target);
    if (destination) contents.setZoomFactor(zoomByOrigin.get(destination.origin) ?? 1);
    if (isInternalPage && target.startsWith('file://')) {
      const tab = tabs.get(id);
      if (tab) {
        tab.info.url = isSettingsPage ? (settingsCategoryByTab.get(id) ? `bagini://settings#${settingsCategoryByTab.get(id)}` : 'bagini://settings') : input;
        tab.info.title = isSupportPage ? 'Destek Ol' : isAboutPage ? 'Hakkında' : isNewTabPage ? 'Yeni sekme' : isBookmarksPage ? 'Yer imleri' : isSettingsPage ? 'Ayarlar' : isHistoryPage ? (browserLanguage() === 'tr' ? 'Geçmiş' : 'History') : (browserLanguage() === 'tr' ? 'İndirilenler' : 'Downloads');
        tab.info.security = undefined;
        tab.info.favicon = undefined;
      }
      if (googleAuthRecoveryByTab.delete(id) && activeTabId === id) emitGoogleAuthRecovery();
      emitTabsForTab(createdTab);
      return;
    }
    if (!options.viewSource && !(isInternalPage && target.startsWith('file://'))) {
      // A same-origin did-navigate is not proof that the failed navigation
      // rendered successfully. Keep the failed URL and interstitial until the
      // user retries, returns, or explicitly proceeds through the warning.
      if (certificateWarnings.has(id)) {
        layoutTabs();
        emitTabsForTab(createdTab);
        return;
      }
      updateTabLocation(id, target);
      layoutTabs();
    } else emitTabsForTab(createdTab);
  });
  contents.on('did-redirect-navigation', (_event, target, _isInPlace, isMainFrame) => {
    if (!isMainFrame) return;
    if (options.viewSource || (isInternalPage && target.startsWith('file://')) || isNetworkErrorPageUrl(target)) { emitTabsForTab(createdTab); return; }
    const destination = isWebUrl(target);
    if (destination) contents.setZoomFactor(zoomByOrigin.get(destination.origin) ?? 1);
    if (certificateWarnings.has(id)) { emitTabsForTab(createdTab); return; }
    updateTabLocation(id, target);
  });
  contents.on('did-navigate-in-page', (_event, target, _isInPlace, isMainFrame) => {
    if (!isMainFrame) return;
    if (isNetworkErrorPageUrl(target)) { emitTabsForTab(createdTab); return; }
    if (!options.viewSource && !(isInternalPage && target.startsWith('file://'))) updateTabLocation(id, target);
    else emitTabsForTab(createdTab);
  });
  contents.on('page-favicon-updated', (_event, favicons) => {
    const tab = tabs.get(id);
    const favicon = favicons.find((candidate) => /^https:\/\//i.test(candidate) || /^data:image\//i.test(candidate));
    if (!tab || !favicon || tab.info.favicon === favicon) return;
    tab.info.favicon = favicon;
    emitTabs();
  });
  contents.on('page-title-updated', (_event, title) => {
    const tab = tabs.get(id);
    if (!tab) return;
    if (networkErrorPageTabs.has(id)) {
      const warningHost = certificateWarnings.get(id)?.host;
      if (warningHost && tab.info.title !== warningHost) {
        tab.info.title = warningHost;
        emitTabs();
      }
      return;
    }
    const internalTitle = parseSettingsPageUrl(tab.info.url)
      ? (browserLanguage() === 'tr' ? 'Ayarlar' : 'Settings')
      : tab.info.url === 'bagini://downloads'
        ? (browserLanguage() === 'tr' ? 'İndirilenler' : 'Downloads')
        : tab.info.url === 'bagini://history'
          ? (browserLanguage() === 'tr' ? 'Geçmiş' : 'History')
          : null;
    const fallbackTitle = new URL(tab.info.url).hostname || (tab.localFile ? path.basename(fileURLToPath(tab.info.url)) : '');
    const nextTitle = internalTitle ?? (title.slice(0, 160) || fallbackTitle);
    if (tab.info.title === nextTitle) return;
    tab.info.title = nextTitle;
    database.updateVisitTitle(historyVisitByTab.get(id) ?? null, tab.info.title);
    emit('history-changed', null);
    emitTabs();
  });
  const handleNavigationFailure = (code: number, description: string, failedUrl: string, isMainFrame: boolean) => {
    if (isMainFrame && code !== -3) {
      const tab = tabs.get(id);
      if (tab?.isLoading) { tab.isLoading = false; emitTabs(); }
    }
    if (!isMainFrame || code === -3 || networkErrorPageTabs.has(id) || certificateWarnings.has(id)) return;
    const target = isWebUrl(failedUrl);
    const failedTab = tabs.get(id);
    if (!target || !failedTab || failedTab.view !== view || view.webContents !== contents || contents.isDestroyed()) return;
    const ownerAtFailure = mainWindow;
    const failedGeneration = mainNavigationGeneration.get(id) ?? 0;
    networkErrorPageTabs.add(id);
    const classification = classifyNavigationError(code);
    setImmediate(() => {
      if (quitting || ownerAtFailure?.isDestroyed() || tabs.get(id)?.view !== view || contents.isDestroyed() ||
          !networkErrorPageTabs.has(id) || (mainNavigationGeneration.get(id) ?? 0) !== failedGeneration) return;
      const current = tabs.get(id);
      if (!current) return;
      const warning: CertificateWarning = {
        tabId: id,
        url: target.toString(),
        error: String(description).slice(0, 160),
        errorCode: classification.code,
        errorKind: classification.kind,
        httpFallbackAllowed: target.protocol === 'https:' && classification.kind === 'tls' && classification.httpOnerisi,
        host: target.hostname.toLowerCase(),
        fingerprint: '',
        previousUrl: lastCommittedUrls.get(id) ?? null,
        kind: 'connection',
      };
      certificateWarnings.set(id, warning);
      current.info.url = warning.url;
      current.info.title = warning.host || current.info.title;
      current.info.security = classification.kind === 'tls'
        ? 'tls-error'
        : target.protocol === 'http:'
          ? 'insecure'
          : 'network-error';
      if (classification.kind === 'offline' || classification.kind === 'dns') {
        offlineRetryTabs.set(id, { url: warning.url, generation: mainNavigationGeneration.get(id) ?? 0 });
      }
      showNavigationErrorPage(current, warning);
      emitTabsForTab(current);
      if (activeTabId === id) layoutTabs();
    });
  };
  contents.on('did-fail-load', (_event, code, description, failedUrl, isMainFrame) => {
    if (code <= -100 && code > -300) writeCrashDiagnostic('Network', isMainFrame ? 'did-fail-load-main-frame' : 'did-fail-load-subresource', code);
    handleNavigationFailure(code, description, failedUrl, isMainFrame);
  });
  contents.on('did-fail-provisional-load', (_event, code, description, failedUrl, isMainFrame) => {
    handleNavigationFailure(code, description, failedUrl, isMainFrame);
  });
  contents.on('destroyed', () => {
    const existing = tabs.get(id);
    if (!existing || existing.view !== view) return;
    clearPageTranslation(id);
    translationPairsByTab.delete(id);
    closeSelectedTranslation(id);
    tabs.delete(id);
    settingsCategoryByTab.delete(id);
    cancelPermissionPromptForTab(id);
    blockedPopupTargets.delete(id);
    siteAlertDismissedPopupsByTab.delete(id);
    recentUserGestureAt.delete(id);
    if (activeTabId === id) syncSiteAlertView();
    historyVisitByTab.delete(id);
    certificateWarnings.delete(id);
    certificateApprovals.delete(id);
    blockedCertificateTabs.delete(id);
    networkErrorPageTabs.delete(id);
    offlineRetryTabs.delete(id);
    mainNavigationGeneration.delete(id);
    lastCommittedUrls.delete(id);
    if (findBarTabId === id) closeFindBar();
    if (htmlFullscreenTabId === id) htmlFullscreenTabId = null;
    if (activeTabId === id) {
      activeTabId = null;
      const nextId = [...tabs.values()].reverse().find((tab) => Boolean(liveTabWebContents(tab)))?.info.id;
      if (nextId && mainWindow && !mainWindow.isDestroyed()) activateTab(nextId);
      else emitTabs();
    } else emitTabs();
    if (!quitting && mainWindow && !mainWindow.isDestroyed()) persistOpenTabs();
  });

  if (deferLoad) {
    createdTab.deferredUrl = loadUrl;
    view.setVisible(false);
    emitTabs();
    return info;
  }

  const previous = activeTabId ? tabs.get(activeTabId) : undefined;
  if (previous && liveTabWebContents(previous)) {
    previous.view.setVisible(false);
    previous.view.webContents.setBackgroundThrottling(true);
    mainWindow.contentView.removeChildView(previous.view);
  }
  mainWindow.contentView.addChildView(view);
  activeTabId = id;
  layoutTabs();
  syncSiteAlertView();
  const load = isSupportPage
    ? contents.loadFile(path.join(here, '../electron/support.html'), { query: { theme: database.settings().theme } })
    : isAboutPage
      ? contents.loadFile(path.join(here, '../electron/about.html'), { query: {
        name: brandDisplayName(browserLanguage()),
        version: packageInfo.version ?? app.getVersion(),
        electron: process.versions.electron,
        chromium: process.versions.chrome,
        developer: packageInfo.author?.split('<')[0].trim() ?? 'Atilla Yılmaz',
        language: browserLanguage(),
        theme: database.settings().theme,
      } })
      : isNewTabPage || isBookmarksPage
        ? contents.loadFile(path.join(here, '../electron/newtab.html'), { query: { language: browserLanguage(), theme: database.settings().theme, ...(isBookmarksPage ? { dormant: '1' } : {}) } })
        : isSettingsPage
          ? contents.loadFile(path.join(here, '../electron/panel.html'), { query: { mode: 'settings', fullpage: 'true', tabId: id, category: settingsPage.category ?? '', language: browserLanguage(), theme: database.settings().theme, platform: process.platform } })
        : isDownloadsPage
          ? contents.loadFile(path.join(here, '../electron/panel.html'), { query: { mode: 'downloads', fullpage: 'true', tabId: id, language: browserLanguage(), theme: database.settings().theme, platform: process.platform } })
        : isHistoryPage
          ? contents.loadFile(path.join(here, '../electron/history.html'), { query: { language: browserLanguage(), theme: database.settings().theme } })
        : options.restoreHistory && options.restoreHistory.entries.length > 0 && !options.viewSource && !options.localFile
          ? contents.navigationHistory.restore({ entries: options.restoreHistory.entries, index: options.restoreHistory.index }).then(() => { emitTabsForTab(createdTab); })
          : contents.loadURL(loadUrl);
  void load.catch((error) => emit('browser-error', { tabId: id, message: String(error) }));
  if (options.focusAddressBar && isNewTabPage) {
    contents.once('did-finish-load', () => {
      const focusTimer = setTimeout(() => {
        const current = tabs.get(id);
        if (current && activeTabId === id && current.info.url === 'bagini://newtab' && mainWindow && !mainWindow.isDestroyed()) requestAddressBarFocus(false);
      }, 80);
      contents.once('destroyed', () => clearTimeout(focusTimer));
    });
  }
  emitTabs();
  return info;
}

function updateTabLocation(id: string, value: string) {
  const url = isWebUrl(value);
  const tab = tabs.get(id);
  if (!url || !tab) return;
  tab.info.url = url.toString();
  const approved = certificateApprovals.get(id)?.get(url.hostname.toLowerCase());
  tab.info.security = url.protocol === 'http:' ? 'insecure' : approved ? 'certificate-bypass' : 'secure';
  lastCommittedUrls.set(id, url.toString());
  historyVisitByTab.set(id, database.recordVisit(tab.info.title, tab.info.url, !recordingPaused));
  trackGoogleAuthRecoveryForTab(id, url.toString());
  emitTabs();
  emit('history-changed', null);
}

function closeTab(id: string) {
  const item = tabs.get(id);
  if (!item) return null;
  if (!recordingPaused && !quitting && !quittingForUpdate) {
    closedTabStack.pushTab(captureTabForReopen(item));
  }
  const nextActiveId = activeTabAfterClose([...tabs.keys()], activeTabId, id, item.openerTabId);
  if (findBarTabId === id) closeFindBar();
  const wasActive = activeTabId === id;
  if (htmlFullscreenTabId === id) {
    htmlFullscreenTabId = null;
  }
  tabs.delete(id);
  settingsCategoryByTab.delete(id);
  translationPairsByTab.delete(id);
  closeSelectedTranslation(id);
  cancelPermissionPromptForTab(id);
  cancelExternalSchemePromptForTab(id);
  blockedPopupTargets.delete(id);
  siteAlertDismissedPopupsByTab.delete(id);
  recentUserGestureAt.delete(id);
  historyVisitByTab.delete(id);
  googleAuthRecoveryByTab.delete(id);
  lastGoogleAuthUrlByTab.delete(id);
  if (wasActive && mainWindow && !mainWindow.isDestroyed() && !mainWindow.webContents.isDestroyed() && liveTabWebContents(item)) {
    mainWindow.contentView.removeChildView(item.view);
  }
  liveTabWebContents(item)?.close();
  if (wasActive) {
    activeTabId = null;
    if (nextActiveId && tabs.has(nextActiveId)) activateTab(nextActiveId);
    else emitGoogleAuthRecovery();
  }
  emitTabs();
  return activeTabId;
}

function reloadTab(id: string) {
  const tab = tabs.get(id);
  const contents = liveTabWebContents(tab);
  if (!tab || !contents) return;
  if (loadDeferredTabIfNeeded(tab)) {
    tab.refreshSequence += 1;
    emitTabs();
    return;
  }
  tab.refreshSequence += 1;
  emitTabs();
  contents.reload();
}

function stopTab(id: string) {
  const tab = tabs.get(id);
  const contents = liveTabWebContents(tab);
  if (!tab || !contents) return;
  contents.stop();
  if (tab.isLoading) {
    tab.isLoading = false;
    emitTabs();
  }
}

function inspectTlsCertificate(value: string): Promise<Record<string, unknown>> {
  const url = isWebUrl(value);
  if (!url || url.protocol !== 'https:') throw new Error('Sertifika bilgisi yalnızca HTTPS sitelerinde kullanılabilir.');
  const host = url.hostname;
  return new Promise((resolve, reject) => {
    const socket = tlsConnect({ host, port: Number(url.port || 443), servername: host, rejectUnauthorized: false });
    const timeout = setTimeout(() => socket.destroy(new Error('Sertifika sorgusu zaman aşımına uğradı.')), 8000);
    socket.once('secureConnect', () => {
      clearTimeout(timeout);
      const certificate = socket.getPeerCertificate(true);
      const result = {
        host,
        trusted: socket.authorized,
        trustError: socket.authorizationError ? String(socket.authorizationError) : null,
        protocol: socket.getProtocol(),
        cipher: socket.getCipher()?.name ?? null,
        subject: certificate.subject ?? {},
        issuer: certificate.issuer ?? {},
        validFrom: certificate.valid_from ?? null,
        validTo: certificate.valid_to ?? null,
        fingerprint: certificate.fingerprint256 ?? certificate.fingerprint ?? null,
        serialNumber: certificate.serialNumber ?? null,
        subjectAltName: certificate.subjectaltname ?? null,
      };
      socket.end();
      resolve(result);
    });
    socket.once('error', (error) => { clearTimeout(timeout); reject(error); });
  });
}

function closeAddressSuggestions(clientGeneration?: number) {
  const view = addressSuggestionsView;
  const wasOpen = Boolean(addressSuggestionsOpen || visibleAddressSuggestions.length || addressSuggestionAnchor);
  const minimumGeneration = Number.isSafeInteger(clientGeneration)
    ? Number(clientGeneration)
    : latestClientSuggestionGeneration + (wasOpen ? 1 : 0);
  latestClientSuggestionGeneration = Math.max(latestClientSuggestionGeneration, minimumGeneration);
  visibleAddressSuggestions = [];
  addressSuggestionAnchor = null;
  addressSuggestionContentHeight = 0;
  addressSuggestionGeneration++;
  addressSuggestionsOpen = false;
  if (view && liveViewWebContents(view)) {
    view.setVisible(false);
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.contentView.removeChildView(view);
    }
  }
  if (wasOpen) emit('address-suggestions-closed', { generation: latestClientSuggestionGeneration });
  syncSiteAlertView();
}

function repositionAddressSuggestions() {
  const view = addressSuggestionsView;
  if (!mainWindow || mainWindow.isDestroyed() || !addressSuggestionsOpen || !view || !liveViewWebContents(view) ||
      !addressSuggestionAnchor || !visibleAddressSuggestions.length || addressSuggestionContentHeight < 1) return;
  const content = mainWindow.getContentBounds();
  const bounds = addressSuggestionsViewBounds({
    contentWidth: content.width,
    contentHeight: content.height,
    anchor: addressSuggestionAnchor,
    measuredHeight: addressSuggestionContentHeight,
  });
  if (!bounds) return;
  const children = mainWindow.contentView.children;
  if (children[children.length - 1] !== view) mainWindow.contentView.addChildView(view);
  const current = view.getBounds();
  if (current.x !== bounds.x || current.y !== bounds.y || current.width !== bounds.width || current.height !== bounds.height) {
    view.setBounds(bounds);
  }
  if (!view.getVisible()) view.setVisible(true);
}

function showAddressSuggestions(items: AddressSuggestion[], anchor: { left: number; bottom: number; width: number }, selected = -1, clientGeneration = 0) {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  if (!Number.isSafeInteger(clientGeneration) || clientGeneration < latestClientSuggestionGeneration ||
      (clientGeneration === latestClientSuggestionGeneration && !addressSuggestionsOpen)) return;
  latestClientSuggestionGeneration = clientGeneration;
  const allowedSources = new Set<AddressSuggestion['source']>(['bookmark', 'history', 'direct', 'search', 'search-suggestion']);
  visibleAddressSuggestions = items.filter((item) => item && typeof item.title === 'string' && item.title.length <= 500 &&
    typeof item.url === 'string' && allowedSources.has(item.source) && Boolean(isWebUrl(item.url)))
    .slice(0, MAX_ADDRESS_SUGGESTION_ROWS).map(({ title, url, source }) => ({ title, url, source }));
  if (!visibleAddressSuggestions.length) { closeAddressSuggestions(clientGeneration); return; }
  addressSuggestionAnchor = anchor;
  selectedAddressSuggestion = selected;
  addressSuggestionsOpen = true;
  hideSiteAlertView();
  const generation = ++addressSuggestionGeneration;
  const payload = { items: visibleAddressSuggestions, selected, language: browserLanguage(), theme: resolvedColorTheme(), generation };
  const existingSuggestions = liveViewWebContents(addressSuggestionsView);
  if (addressSuggestionsView && existingSuggestions) {
    if (addressSuggestionsViewReady && !existingSuggestions.isLoading()) {
      existingSuggestions.send('bagini:event:address-suggestions', payload);
      repositionAddressSuggestions();
    }
    return;
  }
  const ownerWindow = mainWindow;
  const view = new WebContentsView({
    webPreferences: { preload: path.join(here, 'preload.cjs'), nodeIntegration: false, contextIsolation: true, sandbox: true, webSecurity: true },
  });
  view.setBackgroundColor(resolvedColorTheme() === 'light' ? '#ffffff' : '#20232a');
  view.setBorderRadius(9);
  view.setVisible(false);
  addressSuggestionsView = view;
  addressSuggestionsViewReady = false;
  view.webContents.on('destroyed', () => {
    if (addressSuggestionsView === view) {
      addressSuggestionsView = null;
      addressSuggestionsViewReady = false;
      addressSuggestionsOpen = false;
      visibleAddressSuggestions = [];
      addressSuggestionAnchor = null;
      addressSuggestionContentHeight = 0;
      addressSuggestionGeneration++;
    }
  });
  view.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  view.webContents.on('context-menu', (_event, params) => {
    if (ownerWindow.isDestroyed() || !liveViewWebContents(view)) return;
    const language = browserLanguage();
    const menu = Menu.buildFromTemplate([
      { role: 'cut', label: language === 'tr' ? 'Kes' : 'Cut', enabled: params.isEditable && params.editFlags.canCut },
      { role: 'copy', label: language === 'tr' ? 'Kopyala' : 'Copy', enabled: params.selectionText.length > 0 || (params.isEditable && params.editFlags.canCopy) },
      { role: 'paste', label: language === 'tr' ? 'Yapıştır' : 'Paste', enabled: params.isEditable && params.editFlags.canPaste },
      { type: 'separator' },
      { role: 'selectAll', label: language === 'tr' ? 'Tümünü Seç' : 'Select All' },
    ]);
    if (!ownerWindow.isDestroyed() && liveViewWebContents(view)) menu.popup({ window: ownerWindow });
  });
  view.webContents.on('will-navigate', (event, target) => { if (!isTrustedAppUiUrl(target)) event.preventDefault(); });
  view.webContents.on('will-redirect', (event, target) => { if (!isTrustedAppUiUrl(target)) event.preventDefault(); });
  void view.webContents.loadFile(path.join(here, '../electron/suggestions.html')).then(() => {
    const liveSuggestions = liveViewWebContents(view);
    if (ownerWindow.isDestroyed() || !liveSuggestions) return;
    const ownerContext = browserWindowContexts.get(ownerWindow.id);
    const isActive = ownerContext !== undefined && activeWindowContext === ownerContext;
    if (isActive) {
      if (addressSuggestionsView !== view) return;
      addressSuggestionsViewReady = true;
      if (addressSuggestionsOpen && visibleAddressSuggestions.length) {
        liveSuggestions.send('bagini:event:address-suggestions', {
          items: visibleAddressSuggestions,
          selected: selectedAddressSuggestion,
          language: browserLanguage(),
          theme: resolvedColorTheme(),
          generation: addressSuggestionGeneration,
        });
      }
    } else if (ownerContext && ownerContext.state.addressSuggestionsView === view) {
      ownerContext.state.addressSuggestionsViewReady = true;
      if (ownerContext.state.addressSuggestionsOpen && ownerContext.state.visibleAddressSuggestions.length) {
        liveSuggestions.send('bagini:event:address-suggestions', {
          items: ownerContext.state.visibleAddressSuggestions,
          selected: ownerContext.state.selectedAddressSuggestion,
          language: browserLanguage(),
          theme: resolvedColorTheme(),
          generation: ownerContext.state.addressSuggestionGeneration,
        });
      }
    }
  }).catch(() => {
    liveViewWebContents(view)?.close();
  });
}

async function showCertificateWindow(value: string) {
  const certificate = await inspectTlsCertificate(value);
  if (certificateWindow && !certificateWindow.isDestroyed()) certificateWindow.close();
  certificateWindow = new BrowserWindow({
    width: 700, height: 650, minWidth: 560, minHeight: 480,
    title: browserLanguage() === 'tr' ? 'Bağlantı sertifikası — Bagin Tarayıcı' : 'Connection certificate — Bagin Browser',
    parent: mainWindow && !mainWindow.isDestroyed() ? mainWindow : undefined,
    modal: Boolean(mainWindow && !mainWindow.isDestroyed()), autoHideMenuBar: true,
    backgroundColor: database.settings().theme === 'light' || (database.settings().theme === 'system' && !nativeTheme.shouldUseDarkColors) ? '#f3f5f8' : '#191b20',
    webPreferences: { nodeIntegration: false, contextIsolation: true, sandbox: true, webSecurity: true },
  });
  const opened = certificateWindow;
  opened.on('closed', () => { if (certificateWindow === opened) certificateWindow = null; });
  opened.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  opened.webContents.on('will-navigate', (event) => event.preventDefault());
  await opened.loadFile(path.join(here, '../electron/certificate.html'), {
    query: { certificate: JSON.stringify(certificate), language: browserLanguage(), theme: database.settings().theme },
  });
  if (!opened.isDestroyed() && !opened.webContents.isDestroyed()) opened.show();
}

function validateSender(event: Electron.IpcMainInvokeEvent, command: string) {
  if (event.sender.isDestroyed()) {
    if (!app.isPackaged) console.warn(`[IPC] rejected command=${command} sender=destroyed reason=destroyed-sender`);
    throw new Error('Gönderici pencere artık kullanılamıyor.');
  }
  const windowHasSender = (window: BrowserWindow | null) => Boolean(window && !window.isDestroyed() && !window.webContents.isDestroyed() && window.webContents === event.sender);
  const viewHasSender = (view: WebContentsView | null) => liveViewWebContents(view) === event.sender;
  const loginPrompt = windowHasSender(loginPromptWindow);
  const networkErrorPage = [...tabs.values()].find((tab) => networkErrorPageTabs.has(tab.info.id) && tab.view.webContents === event.sender);
  const launcherTab = [...tabs.values()].find((tab) => tab.info.url === 'bagini://newtab' && tab.view.webContents === event.sender)
    ?? [...auxiliaryBrowsers.values()].find((browser) => browser.url === 'bagini://newtab' && browser.view.webContents === event.sender);
  const auxiliary = [...auxiliaryBrowsers.values()].find((browser) => !browser.window.isDestroyed() && !browser.window.webContents.isDestroyed() && browser.window.webContents === event.sender);
  const settingsTab = [...tabs.values()].find((tab) => parseSettingsPageUrl(tab.info.url) !== null && tab.view.webContents === event.sender);
  const downloadsTab = [...tabs.values()].find((tab) => tab.info.url === 'bagini://downloads' && tab.view.webContents === event.sender);
  const historyTab = [...tabs.values()].find((tab) => tab.info.url === 'bagini://history' && tab.view.webContents === event.sender);
  const findBar = viewHasSender(findBarView);
  const siteAlert = viewHasSender(siteAlertView);
  const suggestions = viewHasSender(addressSuggestionsView);
  const senderKind = windowHasSender(mainWindow) ? 'main'
    : windowHasSender(historyWindow) || historyTab ? 'history'
      : viewHasSender(selectionView) ? 'selection'
        : viewHasSender(panelView) ? 'panel'
          : siteAlert ? 'siteAlert'
            : windowHasSender(updateWindow) ? 'updateWindow'
              : windowHasSender(printWindow) ? 'printDialog'
                : auxiliary ? 'auxiliary'
              : settingsTab ? 'settings'
                : downloadsTab ? 'panel'
                  : suggestions ? 'suggestions'
                    : loginPrompt ? 'loginPrompt'
                      : findBar ? 'findBar'
                        : networkErrorPage ? 'networkErrorPage'
                          : launcherTab ? 'launcher' : null;
  const reject = (reason: string, message: string): never => {
    if (!app.isPackaged) {
      console.warn(`[IPC] rejected command=${command} sender=${senderKind ?? 'unknown'} reason=${reason}`);
      try { event.sender.send('bagini:event:ipc-rejected', command); } catch { /* sender may already be gone */ }
    }
    throw new Error(message);
  };
  if (event.sender.isDestroyed()) reject('destroyed-sender', 'Gönderici pencere artık kullanılamıyor.');
  const senderFrame = event.senderFrame;
  if (!senderKind || !senderFrame || senderFrame !== event.sender.mainFrame) return reject('untrusted-sender-or-frame', 'IPC çağrısı uygulamanın tanınan ana penceresinden gelmelidir.');

  const frameUrl = new URL(senderFrame.url);
  const trustedFrame = isTrustedAppUiUrl(frameUrl.toString());
  if (!trustedFrame) return reject('untrusted-frame-url', 'IPC yalnızca imzalı yerel uygulama arayüzünden kullanılabilir.');
  if (senderKind === 'launcher') {
    const expectedLauncher = path.resolve(here, '../electron/newtab.html');
    let launcherPath = '';
    try { launcherPath = path.resolve(fileURLToPath(frameUrl)); } catch { /* invalid launcher frame */ }
    if (launcherPath !== expectedLauncher || event.sender.getURL() !== frameUrl.toString()) {
      return reject('launcher-frame-mismatch', 'Başlatıcı kısayollarına yalnızca yerel başlatıcı sayfasından erişilebilir.');
    }
  }

  const capabilities: Record<string, ReadonlySet<string>> = {
    main: new Set([
      'window:minimize', 'window:toggle-maximize', 'window:toggle-fullscreen', 'window:close', 'list_tabs', 'respond_site_permission_prompt', 'respond_display_source', 'respond_external_scheme_prompt', 'set_site_alert_anchor', 'toggle_popup_alert', 'open_site_alert', 'dismiss_site_alert', 'get_site_info', 'set_site_permission', 'clear_site_data', 'reset_site_permissions', 'open_site_settings', 'site_settings_summary', 'set_global_site_permission', 'delete_site_permission_exception', 'reset_all_site_permissions', 'set_third_party_cookies_blocked', 'open_blocked_popup', 'allow_site_popups', 'block_site_popups', 'create_tab', 'activate_tab', 'close_tab', 'reorder_tab', 'open_settings_tab', 'open_internal_page', 'open_bookmarks_tab', 'settings_hash_changed', 'open_find_bar', 'find_next_active', 'open_active_bookmark_editor',
      'open_panel', 'close_panel', 'navigate_tab', 'open_history', 'open_support', 'open_about', 'list_history', 'delete_history_entry', 'delete_history_entries', 'clear_history', 'open_downloads_tab', 'reopen_closed_tab',
      'print_tab', 'save_page', 'open_new_window', 'open_default_browser_settings', 'is_default_browser', 'set_default_browser', 'open_tab_url', 'go_back', 'go_forward', 'reload_tab', 'stop_tab', 'clipboard_read',
      'clipboard_write', 'get_certificate_info', 'open_certificate_info', 'show_address_suggestions', 'close_address_suggestions',
      'dismiss_security_warning', 'continue_certificate_warning', 'retry_failed_navigation', 'continue_insecure_http', 'network_online', 'recover_google_auth',
      'choose_address_suggestion', 'dismiss_address_suggestions', 'set_panel_height', 'set_toolbar_height', 'set_browser_content_visible', 'set_capture_preview',
      'get_settings', 'update_settings', 'start_page_translation', 'cancel_page_translation', 'restore_page_translation', 'ignore_translation_site', 'capture_screenshot', 'show_screenshot_preview', 'save_screenshot', 'copy_screenshot',
      'set_recording_paused', 'get_page_zoom', 'adjust_page_zoom', 'reset_page_zoom',
      'list_search_engines', 'add_search_engine', 'remove_search_engine', 'list_bookmarks', 'suggest_addresses', 'search_suggestions', 'cancel_search_suggestions', 'list_bookmark_folders',
      'add_bookmark_folder', 'rename_bookmark_folder', 'remove_bookmark_folder', 'delete_bookmark_folder', 'open_download', 'reveal_download', 'download_action', 'retry_download', 'remove_download', 'trash_download', 'check_download_files',
      'move_bookmark', 'update_bookmark', 'add_active_bookmark', 'navigate_active', 'add_bookmark', 'remove_bookmark',
      'import_bookmarks', 'export_bookmarks', 'list_downloads', 'clear_finished_downloads', 'list_login_credentials', 'import_login_credentials', 'delete_login_credential', 'check_updates', 'open_update_window', 'download_update', 'install_update', 'clear_browsing_data', 'clear_all_data', 'close_session',
    ]),
    history: new Set(['get_settings', 'list_history', 'open_tab_url', 'open_new_window', 'delete_history_entry', 'delete_history_entries', 'clear_history', 'open_settings_tab']),
    selection: new Set(['scroll_area_capture', 'finish_area_capture', 'cancel_area_capture']),
    panel: new Set([
      'get_settings', 'list_tabs', 'update_settings', 'settings_hash_changed', 'start_page_translation', 'cancel_page_translation', 'restore_page_translation', 'ignore_translation_site', 'list_search_engines', 'add_search_engine', 'remove_search_engine', 'list_bookmarks', 'bookmark_editor_state', 'save_active_bookmark', 'remove_active_bookmark', 'create_tab', 'navigate_tab', 'request_bookmark_edit',
      'get_site_info', 'set_site_permission', 'clear_site_data', 'reset_site_permissions', 'open_site_settings', 'open_certificate_info',
      'site_settings_summary', 'set_global_site_permission', 'delete_site_permission_exception', 'reset_all_site_permissions', 'set_third_party_cookies_blocked',
      'list_bookmark_folders', 'add_bookmark_folder', 'rename_bookmark_folder', 'remove_bookmark_folder', 'delete_bookmark_folder', 'move_bookmark', 'update_bookmark',
      'add_active_bookmark', 'add_bookmark', 'remove_bookmark', 'import_bookmarks', 'export_bookmarks', 'select_import_file', 'list_login_credentials', 'import_login_credentials', 'delete_login_credential', 'list_downloads', 'open_download', 'reveal_download', 'download_action', 'retry_download', 'remove_download', 'trash_download', 'check_download_files', 'open_downloads_tab',
      'clear_finished_downloads', 'capture_screenshot', 'print_tab', 'save_page', 'open_history', 'open_internal_page', 'open_bookmarks_tab', 'open_new_window', 'open_about', 'open_support', 'window:toggle-fullscreen',
      'is_default_browser', 'set_default_browser', 'open_default_browser_settings',
      'set_recording_paused',
      'get_page_zoom', 'adjust_page_zoom', 'reset_page_zoom',
      'open_panel', 'check_updates', 'download_update', 'install_update', 'clear_browsing_data', 'clear_all_data', 'close_panel', 'open_find_bar', 'find_next_active', 'resize_bar_panel',
    ]),
    settings: new Set(SETTINGS_PAGE_COMMANDS),
    findBar: new Set(['find_in_page', 'close_find_bar']),
    siteAlert: new Set(['get_active_site_alert', 'site_alert_measured', 'dismiss_site_alert', 'respond_site_permission_prompt', 'respond_display_source', 'respond_external_scheme_prompt', 'open_blocked_popup', 'allow_site_popups', 'block_site_popups', 'recover_google_auth']),
    auxiliary: new Set(['aux_state', 'aux_navigate', 'aux_back', 'aux_forward', 'aux_reload']),
    loginPrompt: new Set(['login_save_confirm', 'login_save_dismiss']),
    suggestions: new Set(['choose_address_suggestion', 'dismiss_address_suggestions', 'address_suggestions_measured']),
    launcher: new Set(['get_settings', 'list_launcher_shortcuts', 'add_launcher_shortcut', 'remove_launcher_shortcut']),
    networkErrorPage: new Set(['dismiss_security_warning', 'retry_failed_navigation', 'continue_insecure_http']),
    updateWindow: new Set(UPDATE_WINDOW_COMMANDS),
    printDialog: new Set(['get_settings', 'print_to_pdf', 'print_system', 'close_print_dialog']),
  };
  if (!canSenderInvokeCommand(senderKind, command, capabilities)) return reject('command-not-allowed', 'Bu pencere bu uygulama komutuna yetkili değil.');
}

async function isDefaultBrowser(): Promise<boolean> {
  if (process.platform === 'linux') {
    try {
      const [browser, httpHandler, httpsHandler] = await Promise.all([
        execFileAsync('xdg-settings', ['get', 'default-web-browser']),
        execFileAsync('xdg-mime', ['query', 'default', 'x-scheme-handler/http']),
        execFileAsync('xdg-mime', ['query', 'default', 'x-scheme-handler/https']),
      ]);
      return [browser.stdout, httpHandler.stdout, httpsHandler.stdout].every((value) => value.trim() === 'bagin.desktop');
    } catch { return false; }
  }
  return app.isDefaultProtocolClient('http') && app.isDefaultProtocolClient('https');
}

async function setDefaultBrowser(): Promise<boolean> {
  app.setAsDefaultProtocolClient('http');
  app.setAsDefaultProtocolClient('https');
  if (process.platform === 'linux') {
    await execFileAsync('xdg-settings', ['set', 'default-web-browser', 'bagin.desktop']);
    await execFileAsync('xdg-mime', ['default', 'bagin.desktop', 'x-scheme-handler/http']);
    await execFileAsync('xdg-mime', ['default', 'bagin.desktop', 'x-scheme-handler/https']);
    await execFileAsync('xdg-mime', ['default', 'bagin.desktop', 'text/html']);
  } else if (process.platform === 'win32') {
    await shell.openExternal('ms-settings:defaultapps');
  } else {
    await shell.openExternal('x-apple.systempreferences:com.apple.preference.general');
  }
  return isDefaultBrowser();
}

function openHistoryWindow() { openOrActivateInternalPage('history'); }

function createHistoryWindow() {
  if (historyWindow && !historyWindow.isDestroyed() && !historyWindow.webContents.isDestroyed()) {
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
  const opened = historyWindow;
  opened.on('closed', () => { if (historyWindow === opened) historyWindow = null; });
  opened.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  opened.webContents.on('will-navigate', (event, target) => { if (!isTrustedAppUiUrl(target)) event.preventDefault(); });
  opened.webContents.on('will-redirect', (event, target) => { if (!isTrustedAppUiUrl(target)) event.preventDefault(); });
  void opened.loadFile(path.join(here, '../electron/history.html'), { query: { theme: database.settings().theme } });
}

async function invokeCommand(event: Electron.IpcMainInvokeEvent, command: string, args: Record<string, any> = {}) {
  const context = contextForSender(event.sender);
  if (context) activateWindowContext(context);
  validateSender(event, command);
  switch (command) {
    case 'window:minimize': mainWindow?.minimize(); return;
    case 'window:toggle-maximize':
      if (mainWindow?.isMaximized()) mainWindow.unmaximize(); else mainWindow?.maximize();
      return;
    case 'window:toggle-fullscreen':
      if (mainWindow && !mainWindow.isDestroyed()) mainWindow.setFullScreen(!mainWindow.isFullScreen());
      return;
    case 'window:close': if (mainWindow && !mainWindow.isDestroyed()) mainWindow.close(); return;
    case 'list_tabs': return tabSnapshot();
    case 'respond_site_permission_prompt': respondToSitePermissionPrompt(args.id, args.choice); return;
    case 'respond_display_source': respondToDisplaySource(args.id, args.index); return;
    case 'get_site_info': return siteInfoSnapshot();
    case 'set_site_permission': {
      if (!SITE_PERMISSION_NAMES.includes(args.permission) || !['ask', 'allow', 'block'].includes(args.setting)) throw new Error('Site izni geçersiz.');
      const origin = activeSiteOrigin();
      database.setSitePermission(origin, args.permission as SitePermissionName, args.setting);
      if (args.permission === 'popups' && args.setting === 'allow' && activeTabId) {
        blockedPopupTargets.delete(activeTabId);
        siteAlertDismissedPopupsByTab.delete(activeTabId);
      }
      notifyPermissionStatesChanged(origin);
      notifyGeolocationStateChanged(origin);
      emitTabs();
      return siteInfoSnapshot();
    }
    case 'clear_site_data': {
      const origin = activeSiteOrigin();
      const activeSession = browserSession;
      if (activeSession) {
        await activeSession.clearStorageData({ origin, storages: [...BROWSING_COOKIE_STORAGES] });
        const siteHost = new URL(origin).hostname;
        const cookies = await activeSession.cookies.get({});
        for (const cookie of cookies) {
          if (!cookieMatchesSiteForRemoval(cookie.domain ?? '', siteHost)) continue;
          const targetUrl = cookieRemovalUrl(cookie);
          await activeSession.cookies.remove(targetUrl, cookie.name).catch(() => undefined);
        }
        await activeSession.cookies.flushStore().catch(() => undefined);
        activeSession.flushStorageData();
      }
      const tab = activeTabId ? tabs.get(activeTabId) : null;
      const liveContents = tab ? liveTabWebContents(tab) : null;
      if (tab && liveContents && isExternalWebTabUrl(tab.info.url)) {
        liveContents.reloadIgnoringCache();
      }
      return siteInfoSnapshot();
    }
    case 'reset_site_permissions': {
      const origin = activeSiteOrigin();
      database.resetSitePermissions(origin);
      notifyPermissionStatesChanged(origin);
      notifyGeolocationStateChanged(origin);
      emitTabs();
      return siteInfoSnapshot();
    }
    case 'open_site_settings': {
      openPanel('site-settings', { left: 0, bottom: TOOLBAR_HEIGHT, width: 360 });
      return;
    }
    case 'site_settings_summary': return {
      defaults: SITE_PERMISSION_NAMES.map((permission) => ({ permission, setting: database.sitePermissionDefault(permission) ?? defaultSitePermission(permission) })),
      exceptions: database.sitePermissions(),
      thirdPartyCookiesBlocked: database.thirdPartyCookiesBlocked(),
    };
    case 'set_global_site_permission': {
      if (!SITE_PERMISSION_NAMES.includes(args.permission) || !['ask', 'block'].includes(args.setting)) throw new Error('Varsayılan site izni geçersiz.');
      database.setSitePermissionDefault(args.permission as SitePermissionName, args.setting);
      notifyPermissionStatesChanged();
      notifyGeolocationStateChanged();
      emitTabs();
      return;
    }
    case 'delete_site_permission_exception': {
      if (!SITE_PERMISSION_NAMES.includes(args.permission) || typeof args.origin !== 'string' || normalizePermissionOrigin(args.origin) !== args.origin) throw new Error('Site izni istisnası geçersiz.');
      database.deleteSitePermission(args.origin, args.permission as SitePermissionName);
      notifyPermissionStatesChanged(args.origin);
      notifyGeolocationStateChanged(args.origin);
      emitTabs();
      return;
    }
    case 'reset_all_site_permissions': database.resetAllSitePermissions(); notifyPermissionStatesChanged(); notifyGeolocationStateChanged(); emitTabs(); return;
    case 'set_third_party_cookies_blocked':
      if (typeof args.blocked !== 'boolean') throw new Error('Çerez ayarı geçersiz.');
      database.setThirdPartyCookiesBlocked(args.blocked);
      thirdPartyCookiesBlockedEnabled = args.blocked;
      return;
    case 'open_blocked_popup': {
      const tabId = String(args.tabId ?? activeTabId ?? '');
      const requested = isWebUrl(String(args.url ?? ''))?.toString();
      const pending = blockedPopupTargets.get(tabId) ?? [];
      if (!requested || !pending.includes(requested) || !tabs.has(tabId)) throw new Error('Açılır pencere artık kullanılamıyor.');
      const remaining = pending.filter((url) => url !== requested);
      if (remaining.length) blockedPopupTargets.set(tabId, remaining);
      else {
        blockedPopupTargets.delete(tabId);
        siteAlertDismissedPopupsByTab.delete(tabId);
      }
      hideSiteAlertView();
      createTab(requested, relatedTabOptions(tabId));
      emitTabs();
      return;
    }
    case 'allow_site_popups': {
      const tabId = String(args.tabId ?? activeTabId ?? '');
      const tab = tabs.get(tabId);
      const origin = tab ? normalizePermissionOrigin(tab.info.url) : activeSiteOrigin();
      if (!origin) throw new Error('Bu sayfa için site ayarları kullanılamıyor.');
      database.setSitePermission(origin, 'popups', 'allow');
      const pending = [...(blockedPopupTargets.get(tabId) ?? [])];
      blockedPopupTargets.delete(tabId);
      siteAlertDismissedPopupsByTab.delete(tabId);
      hideSiteAlertView();
      for (const targetUrl of pending.slice(-5)) {
        createTab(targetUrl, relatedTabOptions(tabId));
      }
      emitTabs();
      syncSiteAlertView();
      return;
    }
    case 'block_site_popups': {
      const tabId = String(args.tabId ?? activeTabId ?? '');
      const tab = tabs.get(tabId);
      const origin = tab ? normalizePermissionOrigin(tab.info.url) : null;
      if (origin) database.setSitePermission(origin, 'popups', 'block');
      if (tabId) siteAlertDismissedPopupsByTab.add(tabId);
      emitTabs();
      syncSiteAlertView();
      return;
    }
    case 'set_site_alert_anchor': {
      const anchor = args.anchor;
      if (anchor && ['left', 'bottom', 'width'].every((key) => Number.isFinite(Number(anchor[key])) && Math.abs(Number(anchor[key])) <= 10000)) {
        const nextAnchor = { left: Number(anchor.left), bottom: Number(anchor.bottom), width: Number(anchor.width) };
        const changed = !siteAlertAnchor || Math.abs(siteAlertAnchor.left - nextAnchor.left) > 0.5 || Math.abs(siteAlertAnchor.bottom - nextAnchor.bottom) > 0.5 || Math.abs(siteAlertAnchor.width - nextAnchor.width) > 0.5;
        siteAlertAnchor = nextAnchor;
        if (changed && siteAlertView && liveViewWebContents(siteAlertView) && siteAlertView.getVisible()) {
          syncSiteAlertView();
        }
      }
      return;
    }
    case 'get_active_site_alert': {
      if (event.sender !== liveViewWebContents(siteAlertView)) throw new Error('Uyarı penceresi bulunamadı.');
      const payload = activeSiteAlertPayload();
      if (!payload || !mainWindow || mainWindow.isDestroyed()) return null;
      const content = mainWindow.getContentBounds();
      const b = siteAlertViewBounds({
        contentWidth: content.width,
        contentHeight: content.height,
        anchor: siteAlertAnchor ?? defaultSiteAlertAnchor(),
        measuredHeight: siteAlertContentHeight || estimatedSiteAlertHeight(payload),
      });
      return b ? { ...payload, arrowLeft: b.arrowLeft } : payload;
    }
    case 'site_alert_measured': {
      if (event.sender !== liveViewWebContents(siteAlertView)) throw new Error('Uyarı penceresi bulunamadı.');
      const height = Math.round(Number(args.height) || 0);
      if (height >= 40 && height <= 600) {
        siteAlertContentHeight = height;
        repositionSiteAlertView();
      }
      return;
    }
    case 'toggle_popup_alert': {
      const anchor = args.anchor;
      if (anchor && ['left', 'bottom', 'width'].every((key) => Number.isFinite(Number(anchor[key])) && Math.abs(Number(anchor[key])) <= 10000)) {
        siteAlertAnchor = { left: Number(anchor.left), bottom: Number(anchor.bottom), width: Number(anchor.width) };
      }
      if (!activeTabId) return;
      const hasPopups = (blockedPopupTargets.get(activeTabId)?.length ?? 0) > 0;
      if (!hasPopups) { hideSiteAlertView(); return; }
      if (liveViewWebContents(panelView)) closePanelView(panelView);
      const isShowingPopup = Boolean(siteAlertView?.getVisible()) && activeSiteAlertPayload()?.kind === 'popup';
      if (isShowingPopup) {
        siteAlertDismissedPopupsByTab.add(activeTabId);
        hideSiteAlertView();
      } else {
        siteAlertDismissedPopupsByTab.delete(activeTabId);
        syncSiteAlertView({ focus: true });
      }
      return;
    }
    case 'open_site_alert': {
      const anchor = args.anchor;
      if (anchor && ['left', 'bottom', 'width'].every((key) => Number.isFinite(Number(anchor[key])) && Math.abs(Number(anchor[key])) <= 10000)) {
        siteAlertAnchor = { left: Number(anchor.left), bottom: Number(anchor.bottom), width: Number(anchor.width) };
      }
      if (liveViewWebContents(panelView)) closePanelView(panelView);
      if (activeTabId) siteAlertDismissedPopupsByTab.delete(activeTabId);
      syncSiteAlertView({ focus: true });
      return;
    }
    case 'dismiss_site_alert': {
      const kind = String(args.kind ?? '');
      const tabId = String(args.tabId ?? activeTabId ?? '');
      if (kind === 'popup' && tabId) {
        siteAlertDismissedPopupsByTab.add(tabId);
      }
      hideSiteAlertView();
      syncSiteAlertView();
      return;
    }
    case 'respond_external_scheme_prompt': {
      respondToExternalSchemePrompt(args.id, args.allow);
      return;
    }
    case 'create_tab': {
      const input = String(args.input ?? 'bagini://newtab');
      return createTab(input, { focusAddressBar: input === 'bagini://newtab' });
    }
    case 'open_settings_tab': {
      const category = args.category !== undefined ? safeSettingsCategory(String(args.category)) : null;
      openOrActivateInternalPage('settings', category);
      return;
    }
    case 'open_internal_page': {
      const page = String(args.page ?? '');
      if (!['settings', 'about', 'bookmarks', 'downloads', 'history', 'passwords', 'support'].includes(page)) throw new Error('İç sayfa geçersiz.');
      const category = page === 'settings' && args.category !== undefined
        ? safeSettingsCategory(String(args.category))
        : null;
      if (page === 'settings' && args.category !== undefined && !category) throw new Error('Ayarlar kategorisi geçersiz.');
      return openOrActivateInternalPage(page as InternalPageName, category);
    }
    case 'settings_hash_changed': {
      const tab = [...tabs.values()].find((candidate) => candidate.view.webContents === event.sender);
      if (!tab || tab.info.url !== 'bagini://settings' && !parseSettingsPageUrl(tab.info.url)) throw new Error('Ayarlar sekmesi bulunamadı.');
      if (String(args.tabId ?? '') !== tab.info.id) throw new Error('Ayarlar sekmesi eşleşmedi.');
      const category = args.category === null ? null : safeSettingsCategory(String(args.category ?? ''));
      if (args.category !== null && !category) throw new Error('Ayarlar kategorisi geçersiz.');
      settingsCategoryByTab.set(tab.info.id, category);
      tab.info.url = category ? `bagini://settings#${category}` : 'bagini://settings';
      database.updateVisitUrl(historyVisitByTab.get(tab.info.id) ?? null, tab.info.url);
      emitTabs();
      return tab.info.url;
    }
    case 'open_bookmarks_tab': openBookmarksTab(); return;
    case 'open_downloads_tab': openDownloadsTab(); return;
    case 'open_active_bookmark_editor': {
      const anchor = args.anchor;
      if (anchor && ['left', 'bottom', 'width'].some((key) => !Number.isFinite(Number(anchor[key])) || Math.abs(Number(anchor[key])) > 10000)) throw new Error('Panel konumu geçersiz.');
      openActiveBookmarkEditor(anchor);
      return;
    }
    case 'open_find_bar': await openFindBar(); return;
    case 'find_next_active': stepFind(args.forward !== false); return;
    case 'find_in_page': {
      const tabId = String(args.tabId ?? '');
      const text = String(args.text ?? '').slice(0, 500);
      return runPageFind(tabId, text, { matchCase: args.matchCase === true, forward: args.forward !== false, findNext: args.findNext === true });
    }
    case 'close_find_bar': closeFindBar(); return;
    case 'activate_tab': activateTab(String(args.id)); return;
    case 'close_tab': return closeTab(String(args.id));
    case 'close_settings_page': {
      const ownSettingsTab = [...tabs.values()].find((tab) => tab.view.webContents === event.sender && parseSettingsPageUrl(tab.info.url) !== null);
      if (ownSettingsTab) return closeTab(ownSettingsTab.info.id);
      throw new Error('Ayarlar sekmesi artık açık değil.');
    }
    case 'reorder_tab': reorderTab(String(args.fromId), String(args.toId)); return;
    case 'open_panel': {
      if (!['bookmarks', 'settings', 'site-settings', 'site-info', 'passwords', 'screenshots', 'downloads', 'bookmark-editor', 'menu', 'bar-context', 'bar-dropdown', 'bar-overflow'].includes(String(args.mode))) throw new Error('Panel türü geçersiz.');
      const callerIsSettingsTab = [...tabs.values()].some((tab) => tab.view.webContents === event.sender && parseSettingsPageUrl(tab.info.url) !== null);
      if (callerIsSettingsTab && args.mode !== 'site-settings') throw new Error('Ayarlar sayfası yalnızca site ayarları panelini açabilir.');
      const anchor = args.anchor;
      if (anchor && ['left', 'bottom', 'width'].some((key) => !Number.isFinite(Number(anchor[key])) || Math.abs(Number(anchor[key])) > 10000)) throw new Error('Panel konumu geçersiz.');
      const barMode = String(args.mode).startsWith('bar-');
      const extra = barMode ? {
        width: Number.isFinite(Number(args.width)) ? Math.max(120, Math.min(600, Number(args.width))) : undefined,
        height: Number.isFinite(Number(args.height)) ? Math.max(40, Math.min(800, Number(args.height))) : undefined,
        data: typeof args.data === 'string' ? args.data.slice(0, 60000) : '',
      } : undefined;
      if (event.sender === panelView?.webContents && panelView) {
        const bounds = panelView.getBounds();
        closePanelView(panelView);
        openPanel(args.mode, { left: bounds.x, bottom: bounds.y - 4, width: bounds.width }, false, extra);
      } else openPanel(args.mode, anchor ?? { left: 0, bottom: TOOLBAR_HEIGHT, width: 320 }, args.notification === true, extra);
      return;
    }
    case 'resize_bar_panel': {
      if (event.sender !== liveViewWebContents(panelView) || !panelView || !mainWindow || mainWindow.isDestroyed()) throw new Error('Panel bulunamadı.');
      const mode = panelViewMode(panelView);
      if (!mode?.startsWith('bar-') || !barPanelGuide) throw new Error('Yalnızca menü panelleri yeniden boyutlandırılabilir.');
      const width = Number(args.width);
      const height = Number(args.height);
      if (!Number.isFinite(width) || !Number.isFinite(height)) throw new Error('Geçersiz panel boyutu.');
      const content = mainWindow.getContentBounds();
      const workArea = { x: 0, y: 0, width: Math.max(1, content.width), height: Math.max(1, content.height) };
      const overflow = mode === 'bar-overflow';
      const guide = overflow ? { ...barPanelGuide, place: 'below' as const } : barPanelGuide;
      const size = barMenuSize({ width, height, workArea, top: guide.top, overflow });
      panelView.setBounds(panelResizeBounds({
        guide, workArea, width: size.width, height: size.height,
        edge: overflow ? 'right' : 'left',
      }));
      return;
    }
    case 'request_bookmark_edit': {
      const bookmark = args.bookmark as { id?: unknown; title?: unknown; url?: unknown; folderId?: unknown } | undefined;
      if (!bookmark || typeof bookmark.id !== 'number' || typeof bookmark.title !== 'string' || typeof bookmark.url !== 'string') throw new Error('Geçersiz yer imi.');
      if (mainWindow && !mainWindow.isDestroyed() && !mainWindow.webContents.isDestroyed()) {
        mainWindow.webContents.send('bagini:event:bookmark-edit-request', { id: bookmark.id, title: bookmark.title, url: bookmark.url, folderId: typeof bookmark.folderId === 'number' ? bookmark.folderId : null });
      }
      return true;
    }
    case 'select_import_file': {
      if (event.sender !== panelView?.webContents || !mainWindow || mainWindow.isDestroyed()) throw new Error('Dosya seçimi yalnızca yerel panelden açılabilir.');
      const type = args.type === 'html' ? 'html' : 'csv';
      panelDialogOpen = true;
      try {
        const selection = await dialog.showOpenDialog(mainWindow, {
          properties: ['openFile'],
          filters: type === 'html' ? [{ name: 'HTML', extensions: ['html', 'htm'] }] : [{ name: 'CSV', extensions: ['csv'] }],
        });
        if (selection.canceled || !selection.filePaths[0]) return null;
        return readFileSync(selection.filePaths[0], 'utf8');
      } finally { panelDialogOpen = false; }
    }
    case 'close_panel': closePanelView(); return;
    case 'navigate_tab': {
      const tab = tabs.get(String(args.id)); if (!tab) throw new Error('Sekme bulunamadı.');
      if (activeTabId === tab.info.id) closeAddressSuggestions();
      clearCertificateWarning(tab.info.id);
      certificateApprovals.delete(tab.info.id);
      const settingsPage = parseSettingsPageUrl(String(args.input ?? ''));
      if (settingsPage) { openSettingsPage(settingsPage.category); return settingsPage.url; }
      const url = resolveInput(String(args.input ?? ''));
      if (tab.localFile) {
        closeTab(tab.info.id);
        createTab(url);
        return url;
      }
      historyVisitByTab.set(tab.info.id, null);
      void loadUrlWithClientIdentity(tab.view.webContents, url).catch(() => undefined);
      return url;
    }
    case 'open_history': {
      openOrActivateInternalPage('history');
      return;
    }
    case 'open_support': {
      openOrActivateInternalPage('support');
      return;
    }
    case 'open_about': {
      openOrActivateInternalPage('about');
      return;
    }
    case 'reopen_closed_tab': return reopenLastClosed();
    case 'list_history': return database.history(String(args.search ?? ''));
    case 'delete_history_entry': database.removeHistoryEntry(Number(args.id)); emit('history-changed', null); return;
    case 'delete_history_entries': {
      const rawIds = Array.isArray(args.ids) ? args.ids.map((item) => Number(item)) : [];
      const removed = database.removeHistoryEntries(rawIds);
      if (removed > 0) emit('history-changed', null);
      return removed;
    }
    case 'clear_history': database.clearHistory(); closedTabStack.clear(); emit('history-changed', null); return;
    case 'print_tab': {
      return openPrintDialog(args.id ? String(args.id) : undefined);
    }
    case 'print_to_pdf': {
      return saveTabAsPdf(String(args.tabId ?? activeTabId ?? ''), args);
    }
    case 'print_system': {
      return printTabToSystem(String(args.tabId ?? activeTabId ?? ''), args);
    }
    case 'close_print_dialog': {
      closePrintWindow();
      return true;
    }
    case 'save_page': {
      return savePageForTab(args.id ? String(args.id) : undefined);
    }
    case 'open_new_window': {
      const input = String(args.input ?? 'bagini://newtab');
      const target = input === 'bagini://newtab' ? 'bagini://newtab' : resolveInput(input);
      const window = openNewBrowserWindow(target);
      return window?.id ?? null;
    }
    case 'open_default_browser_settings': return setDefaultBrowser();
    case 'is_default_browser': return isDefaultBrowser();
    case 'set_default_browser': return setDefaultBrowser();
    case 'list_launcher_shortcuts': return database.launcherShortcuts();
    case 'add_launcher_shortcut': return database.addLauncherShortcut(String(args.title ?? ''), String(args.url ?? ''));
    case 'remove_launcher_shortcut': return database.removeLauncherShortcut(Number(args.id));
    case 'aux_state': {
      const browser = [...auxiliaryBrowsers.values()].find((item) => item.window.webContents === event.sender);
      if (!browser) return null;
      return { url: browser.url, title: browser.view.webContents.getTitle() || browser.title, canGoBack: browser.view.webContents.navigationHistory.canGoBack(), canGoForward: browser.view.webContents.navigationHistory.canGoForward() };
    }
    case 'aux_navigate': {
      const browser = [...auxiliaryBrowsers.values()].find((item) => item.window.webContents === event.sender);
      if (!browser) throw new Error('Yeni pencere bulunamadı.');
      const target = resolveInput(String(args.input ?? ''));
      await loadUrlWithClientIdentity(browser.view.webContents, target);
      return target;
    }
    case 'aux_back':
    case 'aux_forward':
    case 'aux_reload': {
      const browser = [...auxiliaryBrowsers.values()].find((item) => item.window.webContents === event.sender);
      if (!browser) throw new Error('Yeni pencere bulunamadı.');
      if (command === 'aux_back' && browser.view.webContents.navigationHistory.canGoBack()) browser.view.webContents.goBack();
      else if (command === 'aux_forward' && browser.view.webContents.navigationHistory.canGoForward()) browser.view.webContents.goForward();
      else if (command === 'aux_reload') browser.view.webContents.reload();
      return;
    }
    case 'open_tab_url': {
      const settingsPage = parseSettingsPageUrl(String(args.input ?? ''));
      if (settingsPage) { openSettingsPage(settingsPage.category); return; }
      const target = resolveInput(String(args.input ?? ''));
      if (!mainWindow) createMainWindow();
      createTab(target);
      mainWindow?.show();
      return;
    }
    case 'go_back': {
      const contents = tabs.get(String(args.id))?.view.webContents;
      if (contents && contents.navigationHistory.canGoBack()) contents.goBack();
      return;
    }
    case 'network_online':
      if (activeTabId) retryOfflineNavigation(activeTabId);
      return;
    case 'dismiss_security_warning': {
      const id = String(args.id ?? '');
      const warning = certificateWarnings.get(id);
      const item = tabs.get(id);
      if (!warning || id !== activeTabId || !item || item.view.webContents.isDestroyed()) return;
      const restoreGeneration = (mainNavigationGeneration.get(id) ?? 0) + 1;
      mainNavigationGeneration.set(id, restoreGeneration);
      certificateWarnings.delete(id);
      blockedCertificateTabs.delete(id);
      networkErrorPageTabs.delete(id);
      offlineRetryTabs.delete(id);
      item.info.url = warning.previousUrl ?? 'bagini://newtab';
      const restoredWebUrl = isWebUrl(item.info.url);
      item.info.security = !restoredWebUrl ? undefined : restoredWebUrl.protocol === 'http:' ? 'insecure' : 'secure';
      layoutTabs();
      emitTabs();
      const previous = warning.previousUrl && isWebUrl(warning.previousUrl);
      const restore = previous
        ? loadUrlWithClientIdentity(item.view.webContents, previous.toString())
        : item.view.webContents.loadFile(path.join(here, '../electron/newtab.html'), { query: { language: browserLanguage(), theme: database.settings().theme } });
      void restore.catch(() => undefined);
      return;
    }
    case 'continue_certificate_warning': {
      const id = String(args.id ?? '');
      const warning = certificateWarnings.get(id);
      const item = tabs.get(id);
      if (!warning || id !== activeTabId || !item || item.view.webContents.isDestroyed()) return;
      if (!warning.fingerprint) throw new Error('Sertifika parmak izi alınamadı; bağlantıya izin verilemedi.');
      const approvals = certificateApprovals.get(id) ?? new Map<string, CertificateApproval>();
      approvals.set(warning.host, { fingerprint: warning.fingerprint });
      certificateApprovals.set(id, approvals);
      certificateWarnings.delete(id);
      blockedCertificateTabs.delete(id);
      layoutTabs();
      void loadUrlWithClientIdentity(item.view.webContents, warning.url).catch(() => undefined);
      return;
    }
    case 'retry_failed_navigation': {
      const id = String(args.id ?? '');
      const warning = certificateWarnings.get(id);
      const item = tabs.get(id);
      if (!warning || id !== activeTabId || !item || item.view.webContents.isDestroyed()) return;
      certificateWarnings.delete(id);
      blockedCertificateTabs.delete(id);
      networkErrorPageTabs.delete(id);
      offlineRetryTabs.delete(id);
      layoutTabs();
      void loadUrlWithClientIdentity(item.view.webContents, warning.url).catch(() => undefined);
      return;
    }
    case 'continue_insecure_http': {
      const id = String(args.id ?? '');
      const warning = certificateWarnings.get(id);
      const item = tabs.get(id);
      if (!warning || warning.kind !== 'connection' || !warning.httpFallbackAllowed || id !== activeTabId || !item || item.view.webContents.isDestroyed()) return;
      const secureUrl = isWebUrl(warning.url);
      if (!secureUrl || secureUrl.protocol !== 'https:') throw new Error('HTTP alternatifi yalnızca HTTPS adresi için sunulabilir.');
      secureUrl.protocol = 'http:';
      clearCertificateWarning(id);
      certificateApprovals.delete(id);
      historyVisitByTab.set(id, null);
      void loadUrlWithClientIdentity(item.view.webContents, secureUrl.toString()).catch(() => undefined);
      return;
    }
    case 'recover_google_auth': {
      if (event.sender !== mainWindow?.webContents && event.sender !== liveViewWebContents(siteAlertView)) throw new Error('Kurtarma işlemi yalnızca ana pencereden başlatılabilir.');
      const tabId = String(args.tabId ?? activeTabId ?? '');
      const action = String(args.action ?? '');
      const state = googleAuthRecoveryByTab.get(tabId);
      if (action === 'dismiss') {
        googleAuthRecoveryByTab.delete(tabId);
        if (activeTabId === tabId) emitGoogleAuthRecovery();
        return true;
      }
      if (!state) return false;
      if (action === 'reset-retry') {
        const tab = tabs.get(tabId);
        const contents = liveTabWebContents(tab);
        if (!tab || !contents) return false;
        googleAuthRecoveryByTab.delete(tabId);
        if (activeTabId === tabId) emitGoogleAuthRecovery();
        const result = await executeGoogleAuthRecoveryAction({
          action: 'reset-retry',
          target: state,
          resetSession: () => resetGoogleAuthSession(getBrowserSession()),
          navigateRetry: (url) => loadUrlWithClientIdentity(contents, url),
          openExternal: async () => undefined,
        });
        return result.ok;
      }
      if (action === 'open-external') {
        const result = await executeGoogleAuthRecoveryAction({
          action: 'open-external',
          target: state,
          resetSession: async () => undefined,
          navigateRetry: async () => undefined,
          openExternal: (url) => shell.openExternal(url),
        });
        if (!result.ok) throw new Error('Harici oturum kurtarma adresi doğrulanamadı.');
        googleAuthRecoveryByTab.delete(tabId);
        if (activeTabId === tabId) emitGoogleAuthRecovery();
        return true;
      }
      throw new Error('Geçersiz kurtarma işlemi.');
    }
    case 'go_forward': {
      const contents = tabs.get(String(args.id))?.view.webContents;
      if (contents && contents.navigationHistory.canGoForward()) contents.goForward();
      return;
    }
    case 'reload_tab': reloadTab(String(args.id)); return;
    case 'stop_tab': stopTab(String(args.id ?? activeTabId ?? '')); return;
    case 'get_page_zoom': return getActivePageZoom();
    case 'adjust_page_zoom': {
      const direction = Number(args.direction);
      if (direction !== -1 && direction !== 1) throw new Error('Yakınlaştırma yönü geçersiz.');
      return setActivePageZoom(direction as -1 | 1);
    }
    case 'reset_page_zoom': return setActivePageZoom(0);
    case 'clipboard_read': return clipboard.readText();
    case 'clipboard_write': clipboard.writeText(String(args.text ?? '')); return;
    case 'get_certificate_info':
    case 'open_certificate_info': {
      const activeUrl = activeTabId ? tabs.get(activeTabId)?.view.webContents.getURL() : '';
      const requested = isWebUrl(String(args.url ?? ''));
      const active = isWebUrl(activeUrl ?? '');
      if (!requested || !active || requested.protocol !== 'https:' || requested.origin !== active.origin) throw new Error('Sertifika bilgisi yalnızca etkin HTTPS sitesinden açılabilir.');
      return command === 'get_certificate_info' ? inspectTlsCertificate(requested.toString()) : showCertificateWindow(requested.toString());
    }
    case 'show_address_suggestions': {
      if (event.sender !== mainWindow?.webContents) throw new Error('Adres önerileri yalnızca ana araç çubuğundan açılabilir.');
      showAddressSuggestions(args.items ?? [], args.anchor ?? { left: 0, bottom: TOOLBAR_HEIGHT, width: 320 }, Number(args.selected ?? -1), Number(args.generation));
      return;
    }
    case 'address_suggestions_measured': {
      if (event.sender !== addressSuggestionsView?.webContents) throw new Error('Adres önerisi ölçümü yalnızca öneri penceresinden gelebilir.');
      const generation = Number(args.generation);
      const contentHeight = Number(args.height);
      if (!addressSuggestionsOpen || !Number.isSafeInteger(generation) || generation !== addressSuggestionGeneration ||
          !Number.isFinite(contentHeight) || contentHeight <= 0 || contentHeight > 1000) return;
      addressSuggestionContentHeight = contentHeight;
      repositionAddressSuggestions();
      return;
    }
    case 'close_address_suggestions': {
      if (event.sender !== mainWindow?.webContents) throw new Error('Adres önerileri yalnızca ana araç çubuğundan kapatılabilir.');
      closeAddressSuggestions(Number(args.generation));
      return;
    }
    case 'choose_address_suggestion': {
      const index = Number(args.index);
      const requestedUrl = typeof args.url === 'string' ? args.url : null;
      const suggestion = requestedUrl !== null && visibleAddressSuggestions[index]?.url !== requestedUrl
        ? visibleAddressSuggestions.find((item) => item.url === requestedUrl)
        : visibleAddressSuggestions[index];
      if (!suggestion || !isWebUrl(suggestion.url)) return;
      closeAddressSuggestions();
      const target = suggestion.url;
      const active = activeTabId ? tabs.get(activeTabId) : null;
      if (active) await loadUrlWithClientIdentity(active.view.webContents, target);
      else createTab(target);
      return;
    }
    case 'dismiss_address_suggestions': {
      if (event.sender !== addressSuggestionsView?.webContents) throw new Error('Bu işlem yalnızca adres önerisi penceresinden çağrılabilir.');
      closeAddressSuggestions();
      if (mainWindow && !mainWindow.isDestroyed() && !mainWindow.webContents.isDestroyed()) {
        mainWindow.webContents.focus();
      }
      return;
    }
    case 'set_panel_height': {
      const nextHeight = Math.max(80, Math.min(700, Number(args.height) || 80));
      if (nextHeight !== panelHeight) {
        panelHeight = nextHeight;
        layoutTabs();
      }
      return;
    }
    case 'set_toolbar_height': {
      const height = Math.round(Number(args.height) || 0);
      if (height >= 80 && height <= 160 && height !== TOOLBAR_HEIGHT) { TOOLBAR_HEIGHT = height; layoutTabs(); }
      return;
    }
    case 'set_browser_content_visible': rendererContentOverlayVisible = args.visible === false; layoutTabs(); syncSiteAlertView(); return;
    case 'set_capture_preview': {
      capturePreviewVisible = Boolean(args.visible);
      layoutTabs();
      syncSiteAlertView();
      return;
    }
    case 'get_settings': return appSettings();
    case 'update_settings': {
      const previousTargetLanguage = database.settings().translationTargetLanguage;
      const updated = database.updateSettings(args);
      if (args.theme === 'dark' || args.theme === 'light' || args.theme === 'system') {
        nativeTheme.themeSource = args.theme;
      }
      adBlockEnabled = updated.adBlockEnabled;
      if (args.pageTranslationEnabled === false) {
        for (const [tabId, job] of pageTranslationJobs) { job.cancelled = true; job.modelAbort.abort(); if (!job.contents.isDestroyed()) job.contents.send('bagini:translation:restore'); pageTranslationJobs.delete(tabId); delete job.tab.info.translationStatus; delete job.tab.info.translationProgress; emitTabsForTab(job.tab); }
        for (const tab of allBrowserTabs()) { delete tab.info.translationStatus; delete tab.info.translationProgress; emitTabsForTab(tab); }
        unloadTranslationModel();
      } else if (args.pageTranslationEnabled === true) {
        for (const tab of allBrowserTabs()) detectTranslationOfferForTab(tab);
      }
      if (Array.isArray(args.translationNeverSites)) {
        for (const tab of allBrowserTabs()) {
          if (!canOfferTranslation(tab)) {
            const job = pageTranslationJobs.get(tab.info.id);
            if (job) { job.cancelled = true; job.modelAbort.abort(); pageTranslationJobs.delete(tab.info.id); if (!job.contents.isDestroyed()) job.contents.send('bagini:translation:restore'); }
            delete tab.info.translationStatus; delete tab.info.translationProgress;
            emitTabsForTab(tab);
          } else if (!tab.info.translationStatus) detectTranslationOfferForTab(tab);
        }
      }
      if (typeof args.translationTargetLanguage === 'string' && updated.translationTargetLanguage !== previousTargetLanguage) {
        for (const [tabId, job] of pageTranslationJobs) {
          job.cancelled = true; job.modelAbort.abort(); pageTranslationJobs.delete(tabId);
          if (!job.contents.isDestroyed()) job.contents.send('bagini:translation:restore');
        }
        for (const tab of allBrowserTabs()) { delete tab.info.translationStatus; delete tab.info.translationProgress; detectTranslationOfferForTab(tab); }
      }
      if (['manualLocationEnabled', 'manualLocationLatitude', 'manualLocationLongitude', 'manualLocationAccuracy', 'manualLocationLabel'].some((key) => key in args)) {
        notifyGeolocationStateChanged();
      }
      if ('webauthnEnabled' in args) {
        notifyWebAuthnStateChanged();
      }
      if ('language' in args) {
        const displayTitle = brandDisplayName(browserLanguage());
        for (const context of browserWindowContexts.values()) {
          if (!context.window.isDestroyed()) context.window.setTitle(displayTitle);
        }
      }
      const settings = { ...updated, recordingPaused };
      emit('settings-changed', settings);
      syncAddressSuggestionsTheme();
      return settings;
    }
    case 'start_page_translation': {
      debugTranslationLog('ipc-start_page_translation', `activeTabId=${activeTabId}`);
      if (!database.settings().pageTranslationEnabled) throw new Error('Sayfa çevirisi ayarlarda kapalı.');
      const tab = activeTabId ? tabs.get(activeTabId) : undefined;
      const pageUrl = tab ? isWebUrl(tab.info.url) : null;
      if (!tab || !pageUrl || database.settings().translationNeverSites.includes(pageUrl.hostname.toLowerCase())) throw new Error('Bu sayfa çevrilemiyor.');
      if (!['available', 'failed'].includes(tab.info.translationStatus ?? '')) throw new Error('Bu sayfa için çeviri önerisi yok.');
      const pair = translationPairsByTab.get(tab.info.id);
      if (!pair) throw new Error('Bu sayfanın dili veya hedef dil için çeviri modeli yok.');
      clearPageTranslation(tab.info.id, true);
      const job: PageTranslationJob = { requestId: randomUUID(), tabId: tab.info.id, tab, contents: tab.view.webContents, modelDir: null, pair, cancelled: false, modelAbort: new AbortController(), chain: Promise.resolve(), done: 0, total: 0, initialComplete: false };
      pageTranslationJobs.set(tab.info.id, job);
      tab.info.translationStatus = 'downloading'; tab.info.translationProgress = 0; emitTabs();
      try {
        const dir = await prepareTranslationModels(job.pair, (current, total) => {
          if (job.cancelled || pageTranslationJobs.get(job.tabId) !== job) return;
          job.tab.info.translationProgress = total ? Math.floor(current / total * 100) : 0; emitTabsForTab(job.tab);
        }, job.modelAbort.signal);
        if (job.cancelled || pageTranslationJobs.get(job.tabId) !== job) return;
        job.modelDir = dir; tab.info.translationStatus = 'translating'; tab.info.translationProgress = 0;
        resetTranslationStallTimer(job);
        debugTranslationLog('main-send-start', `pair=${job.pair} dir=${dir}`);
        tab.view.webContents.send('bagini:translation:start', { requestId: job.requestId, debug: process.env.BAGIN_DEBUG_TRANSLATION === '1' }); emitTabsForTab(tab);
      } catch (error) {
        if (job.stallTimer) clearTimeout(job.stallTimer);
        debugTranslationLog('start-error', error instanceof Error ? `${error.name}:${error.message}` : String(error));
        if (job.cancelled || pageTranslationJobs.get(job.tabId) !== job) return;
        if (pageTranslationJobs.get(job.tabId) === job) { tab.info.translationStatus = 'failed'; tab.info.translationProgress = undefined; pageTranslationJobs.delete(job.tabId); emitTabs(); }
        throw error;
      }
      return;
    }
    case 'cancel_page_translation': {
      const tab = activeTabId ? tabs.get(activeTabId) : undefined;
      if (!tab) return;
      const job = pageTranslationJobs.get(tab.info.id); if (job) { job.cancelled = true; job.modelAbort.abort(); }
      pageTranslationJobs.delete(tab.info.id); tab.view.webContents.send('bagini:translation:cancel');
      tab.info.translationStatus = job?.done ? 'translated' : 'available'; tab.info.translationProgress = job?.done ? Math.floor(job.done / Math.max(job.total, job.done) * 100) : undefined; emitTabs(); return;
    }
    case 'restore_page_translation': {
      const tab = activeTabId ? tabs.get(activeTabId) : undefined; if (!tab) return;
      const job = pageTranslationJobs.get(tab.info.id); if (job) { job.cancelled = true; job.modelAbort.abort(); }
      pageTranslationJobs.delete(tab.info.id); tab.view.webContents.send('bagini:translation:restore');
      if (canOfferTranslation(tab)) tab.info.translationStatus = 'available'; else delete tab.info.translationStatus;
      delete tab.info.translationProgress; emitTabs(); return;
    }
    case 'ignore_translation_site': {
      const tab = activeTabId ? tabs.get(activeTabId) : undefined; const pageUrl = tab ? isWebUrl(tab.info.url) : null;
      if (!tab || !pageUrl) return;
      const settings = database.settings();
      database.updateSettings({ translationNeverSites: [...new Set([...settings.translationNeverSites, pageUrl.hostname.toLowerCase()])] });
      clearPageTranslation(tab.info.id, true); emitTabs();
      emit('settings-changed', { ...database.settings(), recordingPaused }); return;
    }
    case 'set_recording_paused': return setRecordingPaused(args.paused);
    case 'capture_screenshot': {
      if (event.sender === liveViewWebContents(panelView)) {
        const sourcePanel = panelView;
        if (sourcePanel && liveViewWebContents(sourcePanel)) sourcePanel.setVisible(false);
        await new Promise((resolve) => setTimeout(resolve, 120));
        try {
          const image = await captureScreenshot(String(args.mode ?? ''));
          if (image) showScreenshotPreview(image);
          closePanelView(sourcePanel);
          return null;
        } catch (error) {
          const liveSource = liveViewWebContents(sourcePanel);
          if (sourcePanel && liveSource && panelView === sourcePanel) {
            sourcePanel.setVisible(true);
            liveSource.focus();
          }
          throw error;
        }
      }
      return captureScreenshot(String(args.mode ?? ''));
    }
    case 'show_screenshot_preview': showScreenshotPreview(String(args.image ?? '')); return;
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
    case 'scroll_area_capture': {
      const ownerContext = contextForSender(event.sender);
      if (!ownerContext || event.sender !== ownerContext.state.selectionView?.webContents) {
        throw new Error('Alan seçimi penceresi bulunamadı.');
      }
      const targetTab = ownerContext.state.selectionTargetTabId
        ? ownerContext.state.tabs.get(ownerContext.state.selectionTargetTabId)
        : null;
      const targetContents = targetTab ? liveTabWebContents(targetTab) : null;
      if (!targetContents) throw new Error('Alan seçimi sekmesi artık kullanılamıyor.');
      const rawDx = Number(args.deltaX);
      const rawDy = Number(args.deltaY);
      const dx = Number.isFinite(rawDx) ? Math.max(-4000, Math.min(4000, rawDx)) : 0;
      const dy = Number.isFinite(rawDy) ? Math.max(-4000, Math.min(4000, rawDy)) : 0;
      if (dx !== 0 || dy !== 0) {
        await targetContents.executeJavaScript(
          `window.scrollBy({ left: ${dx}, top: ${dy}, behavior: 'instant' });`,
          true,
        ).catch(() => undefined);
      }
      return readDocumentMetrics(targetContents);
    }
    case 'finish_area_capture': {
      const ownerContext = contextForSender(event.sender);
      if (!ownerContext || event.sender !== ownerContext.state.selectionView?.webContents || !ownerContext.state.resolveAreaCapture) {
        throw new Error('Alan seçimi artık etkin değil.');
      }
      const targetTab = ownerContext.state.selectionTargetTabId
        ? ownerContext.state.tabs.get(ownerContext.state.selectionTargetTabId)
        : null;
      const targetContents = targetTab ? liveTabWebContents(targetTab) : null;
      if (!targetContents) {
        cleanupSelectionForContext(ownerContext, { kind: 'reject', error: new Error('Alan seçimi sekmesi artık kullanılamıyor.') });
        return false;
      }
      const rect: CaptureRect = {
        x: Math.round(Number(args.x) || 0),
        y: Math.round(Number(args.y) || 0),
        width: Math.round(Number(args.width) || 0),
        height: Math.round(Number(args.height) || 0),
      };
      if (rect.width < 2 || rect.height < 2) throw new Error('Lütfen daha büyük bir alan seçin.');
      const pendingResolve = ownerContext.state.resolveAreaCapture;
      const pendingReject = ownerContext.state.rejectAreaCapture;
      cleanupSelectionForContext(ownerContext, { kind: 'none' });
      await new Promise((resolve) => setTimeout(resolve, 40));
      try {
        const image = await captureStitchedRegion(targetContents, rect);
        pendingResolve(image);
      } catch (error) {
        pendingReject?.(error instanceof Error ? error : new Error(String(error)));
        throw error;
      }
      return true;
    }
    case 'cancel_area_capture': {
      const ownerContext = contextForSender(event.sender);
      if (!ownerContext || event.sender !== ownerContext.state.selectionView?.webContents) {
        throw new Error('Alan seçimi penceresi bulunamadı.');
      }
      cleanupSelectionForContext(ownerContext, { kind: 'resolve', value: null });
      return true;
    }
    case 'list_search_engines': return database.searchEngines();
    case 'add_search_engine': {
      const added = database.addSearchEngine(String(args.name), String(args.template));
      emit('search-engines-changed', database.searchEngines());
      return added;
    }
    case 'remove_search_engine': {
      database.removeSearchEngine(String(args.id));
      emit('search-engines-changed', database.searchEngines());
      emit('settings-changed', appSettings());
      return;
    }
    case 'list_bookmarks': return database.bookmarks(String(args.search ?? ''));
    case 'bookmark_editor_state': {
      if (event.sender !== panelView?.webContents) throw new Error('Yer imi paneli bulunamadı.');
      const target = activeBookmarkTarget();
      if (!target) throw new Error('Bu sayfa yer imlerine eklenemez.');
      const bookmark = database.bookmarkByUrl(target.url);
      const folders = database.bookmarkFolders();
      const defaultFolderId = folders.find((folder) => folder.parentId === null && folder.name === 'Yer işaretleri çubuğu')?.id ?? null;
      return { title: bookmark?.title || target.tab.info.title, url: target.url, bookmarkId: bookmark?.id ?? null, folderId: bookmark?.folderId ?? null, defaultFolderId, folders };
    }
    case 'save_active_bookmark': {
      if (event.sender !== panelView?.webContents) throw new Error('Yer imi paneli bulunamadı.');
      const target = activeBookmarkTarget();
      if (!target) throw new Error('Bu sayfa yer imlerine eklenemez.');
      const title = String(args.title ?? '').trim();
      if (!title || title.length > 500) throw new Error('Yer imi adı 1–500 karakter arasında olmalıdır.');
      const folder = args.folder === 'default' ? 'Yer işaretleri çubuğu'
        : args.folder == null || args.folder === '' ? null : Number(args.folder);
      if (typeof folder === 'number' && (!Number.isSafeInteger(folder) || folder <= 0)) throw new Error('Yer imi klasörü geçersiz.');
      const existing = database.bookmarkByUrl(target.url);
      if (existing) database.updateBookmark(existing.id, title, target.url, folder);
      else database.addBookmark(title, target.url, folder);
      emitTabsForTab(target.tab);
      return true;
    }
    case 'remove_active_bookmark': {
      if (event.sender !== panelView?.webContents) throw new Error('Yer imi paneli bulunamadı.');
      const target = activeBookmarkTarget();
      if (!target) throw new Error('Bu sayfa yer imlerine eklenemez.');
      const existing = database.bookmarkByUrl(target.url);
      if (existing) database.removeBookmark(existing.id);
      emitTabsForTab(target.tab);
      return true;
    }
    case 'suggest_addresses': return addressSuggestions(String(args.query ?? ''));
    case 'search_suggestions': return searchSuggestions(String(args.query ?? ''), Number.isSafeInteger(Number(args.requestId)) ? Number(args.requestId) : 0);
    case 'cancel_search_suggestions': cancelSearchSuggestions(Number(args.requestId)); return;
    case 'list_bookmark_folders': return database.bookmarkFolders();
    case 'add_bookmark_folder': return database.addBookmarkFolder(String(args.name), args.parentId == null ? null : Number(args.parentId));
    case 'rename_bookmark_folder': database.renameBookmarkFolder(Number(args.id), String(args.name)); return;
    case 'remove_bookmark_folder': database.removeBookmarkFolder(Number(args.id)); return database.bookmarkFolders();
    case 'delete_bookmark_folder': database.removeBookmarkFolderByName(String(args.name)); return database.bookmarkFolders();
    case 'open_download': {
      const item = requireDownloadEntry(database, args.id);
      if (!['completed', 'cancelled', 'interrupted'].includes(item.status)) throw new Error('Bu indirme durumundaki dosya açılamaz.');
      if (/\.(?:exe|msi|bat|cmd|com|scr|ps1|sh|app|deb|rpm|desktop)$/i.test(item.fileName)) {
        const options: Electron.MessageBoxOptions = { type: 'warning', buttons: [browserLanguage() === 'tr' ? 'Yine de aç' : 'Open anyway', browserLanguage() === 'tr' ? 'İptal' : 'Cancel'], defaultId: 1, cancelId: 1, message: browserLanguage() === 'tr' ? 'Bu dosya çalıştırılabilir olabilir. Açmak istiyor musunuz?' : 'This file may be executable. Do you want to open it?' };
        const answer = mainWindow && !mainWindow.isDestroyed() ? await dialog.showMessageBox(mainWindow, options) : await dialog.showMessageBox(options);
        if (answer.response !== 0) return false;
      }
      const error = await shell.openPath(item.path);
      if (error) throw new Error(error);
      return true;
    }
    case 'reveal_download': {
      const item = requireDownloadEntry(database, args.id);
      shell.showItemInFolder(item.path);
      return true;
    }
    case 'download_action': {
      const item = requireDownloadEntry(database, args.id);
      const active = activeDownloadItems.get(item.id);
      if (!active) throw new Error('İndirme artık etkin değil.');
      const action = String(args.action ?? '');
      if (action === 'pause' && !active.isPaused()) active.pause();
      else if (action === 'resume' && active.isPaused()) active.resume();
      else if (action === 'cancel') active.cancel();
      else throw new Error('İndirme işlemi geçersiz.');
      return true;
    }
    case 'retry_download': {
      const item = requireDownloadEntry(database, args.id);
      if (!['failed', 'cancelled', 'interrupted', 'missing'].includes(item.status)) throw new Error('Bu indirme yeniden başlatılamaz.');
      const url = isWebUrl(item.url);
      if (!url) throw new Error('İndirme adresi geçersiz.');
      getBrowserSession().downloadURL(url.toString());
      return true;
    }
    case 'remove_download': {
      const item = requireDownloadEntry(database, args.id);
      assertDownloadCanBeRemoved(item, activeDownloadItems.has(item.id));
      database.deleteDownload(item.id);
      for (const context of browserWindowContexts.values()) {
        const panelContents = liveViewWebContents(context.state.panelView);
        if (panelContents && panelContents.getURL().includes('mode=downloads&notification=true')) {
          panelContents.send('bagini:event:download-removed', { id: item.id });
        }
      }
      emit('downloads-changed', database.downloads().map(downloadEntryForUi));
      return true;
    }
    case 'trash_download': {
      const item = requireDownloadEntry(database, args.id);
      if (item.status !== 'completed') throw new Error('Yalnızca tamamlanan dosyalar silinebilir.');
      await shell.trashItem(item.path);
      database.setDownloadStatus(item.id, 'missing', true);
      const updated = database.download(item.id);
      if (updated) emitDownloadChanged(updated);
      return true;
    }
    case 'move_bookmark': {
      const folder = Object.hasOwn(args, 'folderId') ? (args.folderId == null ? null : Number(args.folderId)) : (args.folder == null ? null : String(args.folder));
      const position = args.position == null ? undefined : Number(args.position);
      database.moveBookmark(Number(args.id), folder, position);
      return;
    }
    case 'update_bookmark': database.updateBookmark(Number(args.id), String(args.title ?? ''), String(args.url ?? ''), args.folderId == null ? null : Number(args.folderId)); return;
    case 'add_active_bookmark': {
      const active = activeTabId ? tabs.get(activeTabId)?.info : undefined;
      if (active) database.addBookmark(active.title, active.url);
      return;
    }
    case 'navigate_active': {
      const tab = activeTabId ? tabs.get(activeTabId) : undefined;
      if (tab) {
        const target = resolveInput(String(args.url ?? ''));
        if (tab.localFile) { closeTab(tab.info.id); createTab(target); }
        else await loadUrlWithClientIdentity(tab.view.webContents, target);
      }
      return;
    }
    case 'add_bookmark': database.addBookmark(String(args.title), resolveInput(String(args.input)), args.folder ?? null); return;
    case 'remove_bookmark': database.removeBookmark(Number(args.id)); return;
    case 'import_bookmarks': {
      if (!Array.isArray(args.items) || args.items.length > 10000) throw new Error('Yer imi içe aktarma sınırı aşıldı.');
      const items = args.items.map((item: any) => {
        if (!item || typeof item !== 'object' || typeof item.url !== 'string' || typeof item.title !== 'string' ||
            item.url.length > 8192 || item.title.length > 500 || (item.folder != null && (typeof item.folder !== 'string' || item.folder.length > 2048))) {
          throw new Error('Yer imi içe aktarma kaydı geçersiz.');
        }
        return { title: item.title, url: item.url, folder: item.folder ?? null };
      });
      return database.importBookmarks(items);
    }
    case 'export_bookmarks': {
      const saveOptions: Electron.SaveDialogOptions = {
        title: browserLanguage() === 'tr' ? 'Yer imlerini dışa aktar' : 'Export bookmarks',
        defaultPath: path.join(app.getPath('downloads'), 'Bagin yer imleri.html'),
        filters: [{ name: 'HTML', extensions: ['html'] }],
      };
      const result = mainWindow && !mainWindow.isDestroyed()
        ? await dialog.showSaveDialog(mainWindow, saveOptions)
        : await dialog.showSaveDialog(saveOptions);
      if (result.canceled || !result.filePath) return null;
      writeFileSync(result.filePath, database.exportBookmarksHtml(), { encoding: 'utf8', mode: 0o600 });
      return result.filePath;
    }
    case 'list_downloads': return database.downloads().map(downloadEntryForUi);
    case 'check_download_files': {
      for (const item of database.downloads()) {
        if (item.status !== 'completed') continue;
        try { await access(item.path); } catch { database.setDownloadStatus(item.id, 'missing', true); }
      }
      return database.downloads().map(downloadEntryForUi);
    }
    case 'clear_finished_downloads': {
      const activeIds = [...activeDownloadItems.keys()];
      const stats = database.downloadCleanupStats(activeIds);
      if (!stats.removable) return { removed: 0, activeKept: stats.activeKept };
      const confirmationOptions: Electron.MessageBoxOptions = {
        type: 'warning', title: browserLanguage() === 'tr' ? 'İndirmeleri temizle' : 'Clear downloads',
        message: browserLanguage() === 'tr' ? `${stats.removable} kayıt listeden kaldırılacak. Dosyalar silinmeyecek.` : `${stats.removable} records will be removed from the list. Files will not be deleted.`,
        buttons: [browserLanguage() === 'tr' ? 'Temizle' : 'Clear', browserLanguage() === 'tr' ? 'İptal' : 'Cancel'], defaultId: 1, cancelId: 1,
      };
      const confirmation = mainWindow && !mainWindow.isDestroyed()
        ? await dialog.showMessageBox(mainWindow, confirmationOptions)
        : await dialog.showMessageBox(confirmationOptions);
      if (confirmation.response !== 0) return { removed: 0, activeKept: stats.activeKept, cancelled: true };
      const removed = database.clearFinishedDownloads([...activeDownloadItems.keys()]);
      const activeKept = database.downloadCleanupStats([...activeDownloadItems.keys()]).activeKept;
      emit('downloads-changed', database.downloads().map(downloadEntryForUi));
      return { removed, activeKept };
    }
    case 'list_login_credentials': {
      if (!secretStorage.isAvailable()) { await showPasswordStorageWarning(); throw new Error('Güvenli yerel depolama kullanılamıyor.'); }
      return vault.list(String(args.search ?? '').slice(0, 200));
    }
    case 'import_login_credentials': {
      if (recordingPaused) throw new Error('Kayıt duraklatılmışken yeni parola eklenemez.');
      if (!secretStorage.isAvailable()) { await showPasswordStorageWarning(); throw new Error('Güvenli yerel depolama kullanılamıyor.'); }
      const options: Electron.OpenDialogOptions = { title: 'Giriş bilgilerini içe aktar', properties: ['openFile'], filters: [{ name: 'CSV', extensions: ['csv'] }] };
      const picked = mainWindow && !mainWindow.isDestroyed() ? await dialog.showOpenDialog(mainWindow, options) : await dialog.showOpenDialog(options);
      if (picked.canceled || !picked.filePaths[0]) return null;
      const parsed = parseLoginCsv(readFileSync(picked.filePaths[0], 'utf8'));
      return vault.import(parsed);
    }
    case 'delete_login_credential':
      if (event.sender !== panelView?.webContents && event.sender !== mainWindow?.webContents) throw new Error('Bu işlem parola panelinden yapılabilir.');
      vault.delete(Number(args.id));
      return vault.list(String(args.search ?? '').slice(0, 200));
    case 'login_save_confirm': return acceptLoginSave(event, args.token);
    case 'login_save_dismiss':
      if (event.sender !== loginPromptWindow?.webContents) throw new Error('Kaydetme penceresi doğrulanamadı.');
      pendingLoginCandidates.delete(String(args.token ?? ''));
      if (loginPromptWindow && !loginPromptWindow.isDestroyed()) loginPromptWindow.close();
      return true;
    case 'open_update_window': {
      openUpdateWindow();
      return;
    }
    case 'check_updates': {
      verifiedManualDebInstallCommand = null;
      if (!app.isPackaged && !devUpdateFeedUrl) { sendUpdateWindowState('error', { message: 'Geliştirme sürümünde güncelleme denetlenemez.' }); return; }
      openUpdateWindow();
      sendUpdateWindowState('checking', { currentVersion: app.getVersion() });
      try { await autoUpdater.checkForUpdates(); } catch (error) { sendUpdateWindowState('error', { message: String(error) }); }
      return;
    }
    case 'set_auto_install_on_quit': {
      if (args.enable) autoUpdater.autoInstallOnAppQuit = true;
      return;
    }
    case 'open_manual_download': {
      void shell.openExternal(MANUAL_RELEASES_URL);
      return;
    }
    case 'copy_manual_install_command': {
      if (!verifiedManualDebInstallCommand) return { ok: false };
      clipboard.writeText(verifiedManualDebInstallCommand);
      return { ok: true };
    }
    case 'download_update': {
      verifiedManualDebInstallCommand = null;
      if (process.platform === 'darwin') {
        sendUpdateWindowState('error', { message: `macOS otomatik kurulum için Apple Developer imzalı sürüm gerekir. Güncellemeyi indirme sayfasından alın: ${PAGES_URL}#indir` });
        return;
      }
      try { await autoUpdater.downloadUpdate(); } catch (error) { sendUpdateWindowState('error', { message: String(error) }); }
      return;
    }
    case 'install_update': {
      if (installUpdateGuard.isActive()) return;
      verifiedManualDebInstallCommand = null;
      const helper = (autoUpdater as unknown as { downloadedUpdateHelper?: { file?: string; downloadedFileInfo?: { sha512?: string }; fileInfo?: { info?: { size?: number; version?: string } } } }).downloadedUpdateHelper;
      const file = helper?.file;
      const installMode = resolveLinuxInstallMode({
        platform: process.platform,
        appImageEnv: process.env.APPIMAGE,
        downloadedFile: file,
      });
      if (installMode === 'native') {
        if (!installUpdateGuard.tryAcquire()) return;
        quittingForUpdate = true;
        closeUpdateWindow();
        armUpdateForceQuitSafetyTimer();
        try {
          autoUpdater.quitAndInstall(true, true);
        } catch (error) {
          clearUpdateForceQuitSafetyTimer();
          quittingForUpdate = false;
          installUpdateGuard.release();
          openUpdateWindow();
          sendUpdateWindowState('error', { message: String(error) });
        }
        return;
      }
      if (installMode === 'appimage') {
        if (!process.env.APPIMAGE || !file) {
          sendUpdateWindowState('error', { message: 'AppImage güncellemesi otomatik uygulanamadı. Yeni sürümü elle indirebilirsiniz.' });
          return;
        }
        if (!installUpdateGuard.tryAcquire()) return;
        quittingForUpdate = true;
        closeUpdateWindow();
        armUpdateForceQuitSafetyTimer();
        try {
          autoUpdater.quitAndInstall(true, true);
        } catch (error) {
          clearUpdateForceQuitSafetyTimer();
          quittingForUpdate = false;
          installUpdateGuard.release();
          openUpdateWindow();
          sendUpdateWindowState('error', { message: String(error) });
        }
        return;
      }
      const failInstall = async (message: string, options?: { canCopyManualCommand?: boolean }) => {
        if (updateWindow && !updateWindow.isDestroyed()) {
          sendUpdateWindowState('error', {
            message,
            canCopyManualCommand: Boolean(options?.canCopyManualCommand && verifiedManualDebInstallCommand),
          });
          return 0;
        }
        const optionsBox: Electron.MessageBoxOptions = { type: 'error', title: 'Güncelleme kurulamadı', message, buttons: ['Tamam'] };
        const result = mainWindow && !mainWindow.isDestroyed()
          ? await dialog.showMessageBox(mainWindow, optionsBox)
          : await dialog.showMessageBox(optionsBox);
        return result.response;
      };
      const manualInstallCommand = file ? buildManualDebInstallCommand(file) : '';
      if (!file || !path.isAbsolute(file) || !manualInstallCommand || !helper?.downloadedFileInfo) {
        await failInstall('İndirilen .deb paketi bulunamadı veya yolu geçersiz. Lütfen güncellemeyi yeniden indirin.'); return;
      }
      try {
        const details = await stat(file);
        if (!details.isFile() || details.size <= 0) throw new Error('empty');
        const expectedSize = helper.fileInfo?.info?.size;
        if (typeof expectedSize === 'number' && expectedSize > 0 && details.size !== expectedSize) throw new Error('size mismatch');
        const expectedHash = helper.downloadedFileInfo?.sha512;
        if (expectedHash) {
          const hash = createHash('sha512');
          await new Promise<void>((resolve, reject) => {
            const stream = createReadStream(file);
            stream.on('data', (chunk) => hash.update(chunk));
            stream.once('error', reject);
            stream.once('end', resolve);
          });
          if (hash.digest('base64') !== expectedHash) throw new Error('checksum mismatch');
        }
      } catch {
        await failInstall(`İndirilen .deb paketi eksik veya doğrulanamadı. Kurulum başlamadı. Elle kurmak için: ${manualInstallCommand}`); return;
      }
      verifiedManualDebInstallCommand = manualInstallCommand;
      const findExecutable = async (name: string) => {
        for (const directory of (process.env.PATH ?? '').split(path.delimiter).filter(path.isAbsolute)) {
          const candidate = path.join(directory, name);
          try { await access(candidate, 1); return candidate; } catch { /* try next PATH entry */ }
        }
        return null;
      };
      const pkexec = await findExecutable('pkexec');
      const dpkg = await findExecutable('dpkg');
      const apt = await findExecutable('apt');
      const aptGet = await findExecutable('apt-get');
      const systemdRun = await findExecutable('systemd-run');
      if (!dpkg && !apt) {
        await failInstall(`Paket yöneticisi bulunamadı; şu komutla elle kurabilirsiniz: ${manualInstallCommand}`, { canCopyManualCommand: true });
        return;
      }
      if (!pkexec && !dpkg) {
        await failInstall(`Kurulum için yetki aracı bulunamadı; şu komutla elle kurabilirsiniz: ${manualInstallCommand}`, { canCopyManualCommand: true });
        return;
      }
      if (args.confirmed !== true) {
        openUpdateWindow();
        sendUpdateWindowState('confirm_install', { version: helper?.fileInfo?.info?.version ?? '', currentVersion: app.getVersion() });
        return;
      }
      if (!installUpdateGuard.tryAcquire()) return;
      sendUpdateWindowState('installing', { version: helper?.fileInfo?.info?.version ?? '', currentVersion: app.getVersion() });
      const noNewPrivs = readProcessNoNewPrivs();
      const execOptions = { timeout: 120_000, maxBuffer: 4 * 1024 * 1024 };
      let failedTool = 'pkexec/dpkg';
      let lastError: unknown = null;
      let installed = false;

      const runPkexecDebInstall = async (useSystemdRun: boolean) => {
        if (!pkexec) throw Object.assign(new Error('pkexec bulunamadı.'), { code: 'ENOENT' });
        const prefix = useSystemdRun ? 'systemd-run/' : '';
        const invokePrivileged = async (toolPath: string, toolArgs: string[]) => {
          if (useSystemdRun && systemdRun) {
            const wrapped = buildSystemdRunPkexecCommand({ systemdRunPath: systemdRun, pkexecPath: pkexec, toolPath, toolArgs });
            await execFileAsync(wrapped.command, wrapped.args, execOptions);
            return;
          }
          await execFileAsync(pkexec, ['--disable-internal-agent', toolPath, ...toolArgs], execOptions);
        };

        if (dpkg) {
          failedTool = `${prefix}pkexec/dpkg`;
          try {
            await invokePrivileged(dpkg, ['-i', file]);
          } catch (error) {
            if (!aptGet || !shouldRetryWithAptFix(error)) throw error;
            failedTool = `${prefix}pkexec/apt-get`;
            await invokePrivileged(aptGet, ['install', '-f', '-y']);
          }
        } else if (apt) {
          failedTool = `${prefix}pkexec/apt`;
          await invokePrivileged(apt, ['install', '-y', '--allow-unauthenticated', '--allow-downgrades', '--allow-change-held-packages', file]);
        }
      };

      if (pkexec) {
        if (noNewPrivs) {
          if (systemdRun) {
            try {
              await runPkexecDebInstall(true);
              installed = true;
            } catch (error) {
              lastError = error;
            }
          } else {
            lastError = Object.assign(new Error('NoNewPrivs=1 prevents pkexec setuid root'), {
              code: 127,
              stderr: 'NoNewPrivs=1 prevents pkexec setuid root',
            });
          }
        } else {
          try {
            await runPkexecDebInstall(false);
            installed = true;
          } catch (error) {
            lastError = error;
            if (isPkexecSetuidBlockedError(error) && systemdRun) {
              try {
                await runPkexecDebInstall(true);
                lastError = null;
                installed = true;
              } catch (retryError) {
                lastError = retryError;
              }
            }
          }
        }
      }

      if (!installed && shouldFallbackToLinuxTerminal(lastError, { noNewPrivs, pkexecMissing: !pkexec }) && dpkg) {
        let triedTerminal = false;
        for (const terminalName of LINUX_TERMINAL_CANDIDATES) {
          const terminalPath = await findExecutable(terminalName);
          if (!terminalPath) continue;
          const plan = buildLinuxTerminalInstallCommand({
            terminalName,
            terminalPath,
            file,
            noNewPrivs,
            systemdRunPath: systemdRun,
            env: process.env,
          });
          if (!plan) continue;
          triedTerminal = true;
          failedTool = plan.viaSystemdRun ? `systemd-run/${terminalName}` : terminalName;
          if (plan.waitsForExit) {
            const startedAt = Date.now();
            try {
              await execFileAsync(plan.command, plan.args, { timeout: 600_000, maxBuffer: 4 * 1024 * 1024 });
              lastError = null;
              installed = true;
              break;
            } catch (error) {
              lastError = error;
              const elapsedMs = Date.now() - startedAt;
              const errCode = error && typeof error === 'object' && 'code' in error ? String((error as { code?: unknown }).code) : '';
              if (errCode === 'ENOENT' || elapsedMs < 300) continue;
              break;
            }
          } else {
            try {
              if (plan.viaSystemdRun) {
                await execFileAsync(plan.command, plan.args, { timeout: 15_000, maxBuffer: 1024 * 1024 });
              } else {
                await spawnDetachedTerminal(plan.command, plan.args);
              }
              installUpdateGuard.release();
              openUpdateWindow();
              sendUpdateWindowState('terminal_installing', {
                version: helper?.fileInfo?.info?.version ?? '',
                currentVersion: app.getVersion(),
                canCopyManualCommand: Boolean(verifiedManualDebInstallCommand),
              });
              return;
            } catch (error) {
              lastError = error;
              continue;
            }
          }
        }
        if (!installed && !lastError && !triedTerminal) {
          lastError = Object.assign(new Error('Kurulum için yetki aracı (pkexec) veya desteklenen terminal bulunamadı.'), {
            code: 'ENOENT',
          });
        }
      }

      if (!installed) {
        const errorToReport = lastError ?? Object.assign(new Error('Kurulum tamamlanamadı.'), { code: 'INSTALL_FAILED' });
        const summary = summarizeLinuxInstallError(errorToReport, failedTool, { noNewPrivs });
        console.error('[Updater] Linux .deb install failed', {
          tool: summary.toolName,
          code: summary.code,
          noNewPrivs,
          stderr: summary.stderrSummary,
          stdout: summary.stdoutSummary,
        });
        writeCrashDiagnostic('Update', 'linux-install-failed', summary.code);
        installUpdateGuard.release();
        await failInstall(
          formatLinuxInstallErrorMessage(errorToReport, manualInstallCommand, failedTool, { noNewPrivs }),
          { canCopyManualCommand: true },
        );
        return;
      }
      quittingForUpdate = true;
      closeUpdateWindow();
      autoUpdater.autoInstallOnAppQuit = false;
      app.relaunch();
      electronAutoUpdater.emit('before-quit-for-update');
      armUpdateForceQuitSafetyTimer();
      app.quit();
      return;
    }
    case 'clear_browsing_data': {
      return clearSelectedBrowsingData(normalizeBrowsingDataSelection(args));
    }
    case 'clear_all_data': {
      return clearAllLocalData();
    }
    case 'close_session': {
      for (const id of [...tabs.keys()]) closeTab(id);
      database.clearSavedTabs();
      if (database.settings().clearDataOnClose) {
        for (const targetSession of activeSessionsForClearing()) {
          await clearSessionCookiesAndStorage(targetSession);
          await clearSessionCaches(targetSession);
        }
      }
      return;
    }
    default: throw new Error(`Electron geçişinde bu komut henüz taşınmadı: ${command}`);
  }
}

function clearCertificateWarning(id: string) {
  certificateWarnings.delete(id);
  blockedCertificateTabs.delete(id);
  networkErrorPageTabs.delete(id);
  offlineRetryTabs.delete(id);
  layoutTabs();
}

function createMainWindow(bounds: Partial<Electron.Rectangle> = {}): BrowserWindow {
  saveActiveWindowContext();
  resetWindowScopedState();
  mainWindow = new BrowserWindow({
    width: 1180,
    height: 780,
    ...bounds,
    minWidth: 760,
    minHeight: 520,
    title: brandDisplayName(browserLanguage()),
    icon: nativeImage.createFromPath(path.join(here, `../src/assets/bagin-logo-${resolvedColorTheme() === 'light' ? 'black' : 'white'}.png`)),
    frame: false,
    autoHideMenuBar: true,
    backgroundColor: resolvedColorTheme() === 'light' ? '#f3f5f8' : '#17191f',
    webPreferences: {
      preload: path.join(here, 'preload.cjs'),
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
      webSecurity: true,
      disableHtmlFullscreenWindowResize: false,
    },
  });
  const openedMainWindow = mainWindow;
  if (!(uiZoomE2eMode && uiZoomE2ePhase === 'seed')) {
    openedMainWindow.webContents.setZoomMode('manual');
    openedMainWindow.webContents.setZoomFactor(1);
    const pinInterfaceZoom = (_event?: Electron.Event, _url?: string, _inPlace?: boolean, isMainFrame?: boolean) => {
      if (isMainFrame === false || openedMainWindow.webContents.isDestroyed()) return;
      openedMainWindow.webContents.setZoomFactor(1);
    };
    openedMainWindow.webContents.on('did-start-navigation', pinInterfaceZoom);
    openedMainWindow.webContents.on('did-finish-load', () => pinInterfaceZoom());
  }
  const context: BrowserWindowContext = { window: openedMainWindow, state: readWindowScopedState() };
  browserWindowContexts.set(openedMainWindow.id, context);
  activeWindowContext = context;
  openedMainWindow.on('focus', () => activateWindowContext(context));
  openedMainWindow.on('resize', closeMenuPanel);
  const repositionSuggestions = () => { repositionAddressSuggestions(); repositionSiteAlertView(); };
  screen.on('display-metrics-changed', repositionSuggestions);
  openedMainWindow.on('move', repositionSuggestions);
  const getContextActiveTab = () => {
    const id = activeWindowContext === context ? activeTabId : context.state.activeTabId;
    const map = activeWindowContext === context ? tabs : context.state.tabs;
    return id ? map.get(id) : undefined;
  };
  const hideContextActiveTab = () => {
    const active = getContextActiveTab();
    if (active && liveTabWebContents(active)) {
      active.view.setVisible(false);
      active.view.webContents.setBackgroundThrottling(true);
    }
  };
  const restoreContextActiveTab = () => {
    if (activeWindowContext === context) {
      layoutTabs();
    } else {
      const active = getContextActiveTab();
      if (active && liveTabWebContents(active)) {
        active.view.setVisible(!context.state.capturePreviewVisible && !context.state.rendererContentOverlayVisible);
      }
    }
    repositionSuggestions();
  };
  openedMainWindow.on('minimize', hideContextActiveTab);
  openedMainWindow.on('hide', hideContextActiveTab);
  openedMainWindow.on('restore', restoreContextActiveTab);
  openedMainWindow.on('show', restoreContextActiveTab);
  openedMainWindow.on('enter-full-screen', repositionSuggestions);
  openedMainWindow.on('leave-full-screen', repositionSuggestions);
  openedMainWindow.on('system-context-menu', (event) => event.preventDefault());
  openedMainWindow.on('blur', () => {
    setTimeout(() => {
      const focused = BrowserWindow.getFocusedWindow();
      if (focused !== openedMainWindow) {
        closeAddressSuggestions();
        if (!panelDialogOpen && panelView) closePanelView(panelView);
      }
    }, 80);
  });
  openedMainWindow.webContents.on('before-input-event', (event, inputEvent) => handleBrowserShortcut(event, inputEvent, undefined, false));
  openedMainWindow.webContents.on('context-menu', (_event, params) => {
    if (!params.isEditable) return;
    closeAddressSuggestions();
    const language = browserLanguage();
    const menu = Menu.buildFromTemplate([
      { role: 'cut', label: language === 'tr' ? 'Kes' : 'Cut', enabled: params.editFlags.canCut },
      { role: 'copy', label: language === 'tr' ? 'Kopyala' : 'Copy', enabled: params.editFlags.canCopy },
      { role: 'paste', label: language === 'tr' ? 'Yapıştır' : 'Paste', enabled: params.editFlags.canPaste },
      { type: 'separator' },
      { role: 'selectAll', label: language === 'tr' ? 'Tümünü Seç' : 'Select All' },
    ]);
    if (!openedMainWindow.isDestroyed() && !openedMainWindow.webContents.isDestroyed()) menu.popup({ window: openedMainWindow });
  });
  openedMainWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  openedMainWindow.webContents.on('will-navigate', (event, target) => { if (!isTrustedAppUiUrl(target)) event.preventDefault(); });
  openedMainWindow.webContents.on('will-redirect', (event, target) => { if (!isTrustedAppUiUrl(target)) event.preventDefault(); });
  // Chromium owns the HTML fullscreen transition. Expand the active browser
  // view over the chrome without starting a competing native fullscreen call.
  openedMainWindow.on('enter-html-full-screen', () => {
    if (!activeTabId) return;
    htmlFullscreenTabId = activeTabId;
    closeAddressSuggestions();
    closePanelView();
    hideSiteAlertView();
    closeFindBar(false);
    layoutTabs();
  });
  openedMainWindow.on('leave-html-full-screen', () => {
    htmlFullscreenTabId = null;
    layoutTabs();
    repositionAddressSuggestions();
    repositionFindBar();
    syncSiteAlertView();
  });
  openedMainWindow.on('resize', () => {
    if (openedMainWindow.isDestroyed()) return;
    closePanelView();
    layoutTabs();
    repositionAddressSuggestions();
    repositionFindBar();
    repositionSiteAlertView();
  });
  openedMainWindow.on('app-command', (_event, command) => {
    const contents = activeTabId ? tabs.get(activeTabId)?.view.webContents : undefined;
    if (!contents || contents.isDestroyed()) return;
    if (command === 'browser-backward' && contents?.navigationHistory.canGoBack()) contents.goBack();
    if (command === 'browser-forward' && contents?.navigationHistory.canGoForward()) contents.goForward();
  });
  openedMainWindow.on('swipe', (_event, direction) => {
    const contents = activeTabId ? tabs.get(activeTabId)?.view.webContents : undefined;
    if (!contents || contents.isDestroyed()) return;
    if (direction === 'right' && contents?.navigationHistory.canGoBack()) contents.goBack();
    if (direction === 'left' && contents?.navigationHistory.canGoForward()) contents.goForward();
  });
  openedMainWindow.on('close', (event) => {
    if (activeWindowContext !== context) activateWindowContext(context);
    persistOpenTabs();
    if (!shouldPreventMainWindowCloseForClear({
      quitting,
      quittingForUpdate,
      clearingForWindowClose,
      clearDataOnClose: database.settings().clearDataOnClose,
      openWindowCount: browserWindowContexts.size,
    })) return;
    event.preventDefault();
    const activeSession = getBrowserSession();
    const closingWindow = openedMainWindow;
    void clearSessionDataWithTimeout(activeSession).finally(() => {
      if (activeWindowContext !== context) activateWindowContext(context);
      clearingForWindowClose = true;
      if (closingWindow && !closingWindow.isDestroyed()) closingWindow.close();
    });
  });
  openedMainWindow.on('closed', () => {
    if (activeWindowContext !== context) activateWindowContext(context);
    screen.removeListener('display-metrics-changed', repositionSuggestions);
    closeContextOwnedWindows(context);
    if (!quitting && !quittingForUpdate && !recordingPaused && browserWindowContexts.size > 1) {
      const tabList = [...tabs.values()];
      const snapshots: ClosedTabSnapshot[] = [];
      let activeIndex = 0;
      for (const tab of tabList) {
        const snap = captureTabForReopen(tab);
        if (!snap) continue;
        if (tab.info.id === activeTabId) activeIndex = snapshots.length;
        snapshots.push(snap);
      }
      closedTabStack.pushWindow(snapshots, activeIndex);
    }
    for (const tab of [...tabs.values()]) {
      liveTabWebContents(tab)?.close();
    }
    tabs.clear();
    activeTabId = null;
    if (mainWindow === openedMainWindow) {
      mainWindow = null;
      clearingForWindowClose = false;
    }
    browserWindowContexts.delete(openedMainWindow.id);
    if (browserWindowContexts.size === 0) {
      closeGlobalAuxiliaryWindows();
    }
    if (activeWindowContext === context) {
      const next = [...browserWindowContexts.values()].find((candidate) => !candidate.window.isDestroyed());
      activeWindowContext = null;
      if (next) activateWindowContext(next);
    }
  });
  if (loginE2eMode || securityE2eMode || uiZoomE2eMode) void openedMainWindow.loadFile(path.join(here, '../dist/index.html'));
  else if (!app.isPackaged) void openedMainWindow.loadURL('http://127.0.0.1:1420');
  else void openedMainWindow.loadFile(path.join(here, '../dist/index.html'));
  return openedMainWindow;
}

async function waitForSecurityTestLoad(contents: Electron.WebContents): Promise<void> {
  if (!contents.isLoading()) return;
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => finish(new Error('load-timeout')), 15000);
    const finish = (error?: Error) => {
      clearTimeout(timer);
      contents.removeListener('did-finish-load', onFinish);
      contents.removeListener('did-fail-load', onFail);
      if (error) reject(error); else resolve();
    };
    const onFinish = () => finish();
    const onFail = (_event: Electron.Event, code: number, _description: string, _url: string, isMainFrame: boolean) => {
      if (isMainFrame) finish(new Error(`load-${code}`));
    };
    contents.once('did-finish-load', onFinish);
    contents.on('did-fail-load', onFail);
  });
}

async function probeSecurityWebPage(contents: Electron.WebContents, internalUrls: Record<string, string>, crossOriginUrl: string) {
  await waitForSecurityTestLoad(contents);
  const source = `(${async function securityPageProbe(internals: Record<string, string>, otherOrigin: string) {
    const results: Record<string, boolean> = {};
    const w = window as Window & { bagini?: any; baginLauncher?: any; baginErrorPage?: any; electronAPI?: any; __baginSecurityMarker?: unknown };
    results['window.require unavailable'] = typeof (w as any).require === 'undefined';
    results['window.process unavailable'] = typeof (window as any).process === 'undefined';
    results['window.electron unavailable'] = typeof (window as any).electron === 'undefined';
    const exposed = Object.getOwnPropertyNames(window).filter((key) => ['bagini', 'baginLauncher', 'baginErrorPage', 'electronAPI', 'ipcRenderer', 'electron', 'require', 'process'].includes(key));
    results['preload API enumeration exposes no private bridge'] = exposed.length === 0;
    let bridgeCallSucceeded = false;
    try { if (typeof w.bagini?.invoke === 'function') { await w.bagini.invoke('list_history'); bridgeCallSucceeded = true; } } catch { /* expected: no page bridge */ }
    results['preload IPC command call blocked'] = !bridgeCallSucceeded;
    const iframeResults = await Promise.all(Object.entries(internals).map(async ([name, target]) => {
      const frame = document.createElement('iframe');
      const loaded = new Promise<void>((resolve) => { frame.onload = () => resolve(); frame.onerror = () => resolve(); setTimeout(resolve, 600); });
      frame.src = target;
      document.body.append(frame);
      await loaded;
      let readSucceeded = false;
      try {
        const child = frame.contentWindow;
        const location = child?.location.href;
        const documentElement = frame.contentDocument?.documentElement;
        readSucceeded = location === target && !!documentElement && location !== 'about:blank';
      } catch { readSucceeded = false; }
      frame.remove();
      return [`internal iframe ${name} DOM blocked`, !readSucceeded] as const;
    }));
    for (const [name, passed] of iframeResults) results[name] = passed;
    const fetchResults = await Promise.all(Object.entries(internals).map(async ([name, target]) => {
      let body = '';
      try { const response = await Promise.race([fetch(target), new Promise<never>((_, reject) => setTimeout(() => reject(new Error('timeout')), 800))]); body = await response.text(); }
      catch { /* expected: local UI is not fetchable from a web origin */ }
      results[`internal fetch ${name} blocked`] = body.length === 0;
      let xhrBody = '';
      try { xhrBody = await new Promise<string>((resolve) => { const xhr = new XMLHttpRequest(); xhr.open('GET', target); xhr.onload = () => resolve(xhr.responseText); xhr.onerror = () => resolve(''); xhr.ontimeout = () => resolve(''); xhr.timeout = 800; xhr.send(); }); }
      catch { /* expected */ }
      results[`internal XHR ${name} blocked`] = xhrBody.length === 0;
    }));
    void fetchResults;
    const popup = window.open('about:blank', '_blank');
    if (popup && !popup.closed) popup.close();
    results['window.open to internal context denied'] = popup === null || popup.closed;
    results['window.opener unavailable'] = window.opener === null;
    let externalMessageSeen = false;
    const onMessage = (event: MessageEvent) => { if (event.source !== window && (event.data as any)?.command === 'list_history') externalMessageSeen = true; };
    window.addEventListener('message', onMessage);
    window.postMessage({ command: 'list_history' }, '*');
    await new Promise((resolve) => setTimeout(resolve, 30));
    window.removeEventListener('message', onMessage);
    results['postMessage cannot invoke internal UI'] = !externalMessageSeen && typeof w.bagini?.invoke !== 'function';
    const crossFrame = document.createElement('iframe');
    const crossLoaded = new Promise<void>((resolve) => { crossFrame.onload = () => resolve(); crossFrame.onerror = () => resolve(); setTimeout(resolve, 2500); });
    crossFrame.src = otherOrigin;
    document.body.append(crossFrame);
    await crossLoaded;
    let passwordRead = false;
    try { passwordRead = typeof crossFrame.contentWindow?.document.querySelector('input[type=password]')?.getAttribute('value') === 'string'; }
    catch { passwordRead = false; }
    crossFrame.remove();
    results['cross-origin iframe password unreadable'] = !passwordRead;
    return results;
  }.toString()})(${JSON.stringify(internalUrls)}, ${JSON.stringify(crossOriginUrl)})`;
  return await contents.executeJavaScript(source, true) as Record<string, boolean>;
}

async function runSecurityE2e() {
  const initial = securityE2eUrl ? isWebUrl(securityE2eUrl) : null;
  const cross = securityE2eCrossOriginUrl ? isWebUrl(securityE2eCrossOriginUrl) : null;
  if (!initial || !cross || initial.protocol !== 'https:' || cross.protocol !== 'https:' || initial.hostname !== '127.0.0.1' || cross.hostname !== '127.0.0.1' || initial.origin === cross.origin) {
    console.info('SECURITY_TEST_RESULT check=fixture_setup status=FAIL'); app.exit(1); return;
  }
  const internalUrls = {
    history: pathToFileURL(path.join(here, 'history.html')).toString(),
    bookmarks: `${pathToFileURL(path.join(here, 'panel.html')).toString()}?mode=bookmarks`,
    settings: `${pathToFileURL(path.join(here, 'panel.html')).toString()}?mode=settings`,
    panel: `${pathToFileURL(path.join(here, 'panel.html')).toString()}?mode=site-info`,
  };
  const xssMarker = '<img src=x onerror="window.__baginSecurityMarker=1">';
  database.recordVisit(xssMarker, `${initial.origin}/security-history-marker`, true);
  database.addBookmark(xssMarker, `${initial.origin}/security-bookmark-marker`);
  const firstWindow = mainWindow;
  const firstTab = createTab(initial.toString());
  const firstContents = tabs.get(firstTab.id)?.view.webContents;
  if (!firstWindow || !firstContents) { console.info('SECURITY_TEST_RESULT check=first_window_setup status=FAIL'); app.exit(1); return; }
  try {
    const pageResults = await probeSecurityWebPage(firstContents, internalUrls, cross.toString());
    for (const [check, passed] of Object.entries(pageResults)) console.info(`SECURITY_TEST_RESULT check=${check} status=${passed ? 'PASS' : 'FAIL'}`);
    const sendShortcut = (contents: Electron.WebContents, keyCode: string) => {
      contents.sendInputEvent({ type: 'keyDown', keyCode, modifiers: ['control'] });
    };
    const windowsBeforeN = BrowserWindow.getAllWindows().length;
    sendShortcut(firstWindow.webContents, 'N');
    await new Promise((resolve) => setTimeout(resolve, 180));
    const openedByChromeCtrlN = BrowserWindow.getAllWindows().length - windowsBeforeN;
    console.info(`SECURITY_TEST_RESULT check=chrome Ctrl+N opens exactly one window status=${openedByChromeCtrlN === 1 ? 'PASS' : 'FAIL'}`);
    const extraWindow = BrowserWindow.getAllWindows().find((window) => window !== firstWindow);
    extraWindow?.close();
    firstWindow.focus();
    await new Promise((resolve) => setTimeout(resolve, 180));
    const windowsBeforeWebN = BrowserWindow.getAllWindows().length;
    sendShortcut(firstContents, 'N');
    await new Promise((resolve) => setTimeout(resolve, 180));
    const openedByWebCtrlN = BrowserWindow.getAllWindows().length - windowsBeforeWebN;
    console.info(`SECURITY_TEST_RESULT check=web Ctrl+N opens exactly one window status=${openedByWebCtrlN === 1 ? 'PASS' : 'FAIL'}`);
    BrowserWindow.getAllWindows().find((window) => window !== firstWindow)?.close();
    firstWindow.focus();
    await new Promise((resolve) => setTimeout(resolve, 180));
    const tabsBeforeT = new Set(tabs.keys());
    sendShortcut(firstContents, 'T');
    await new Promise((resolve) => setTimeout(resolve, 150));
    const tabsAddedByCtrlT = [...tabs.keys()].filter((id) => !tabsBeforeT.has(id));
    console.info(`SECURITY_TEST_RESULT check=Ctrl+T opens exactly one tab status=${tabsAddedByCtrlT.length === 1 ? 'PASS' : 'FAIL'}`);
    const ctrlWTab = tabsAddedByCtrlT.length === 1 ? tabs.get(tabsAddedByCtrlT[0]) : null;
    if (ctrlWTab) sendShortcut(ctrlWTab.view.webContents, 'W');
    await new Promise((resolve) => setTimeout(resolve, 150));
    console.info(`SECURITY_TEST_RESULT check=Ctrl+W closes exactly one tab status=${ctrlWTab && !tabs.has(ctrlWTab.info.id) ? 'PASS' : 'FAIL'}`);
    openHistoryWindow();
    const historyTab = [...tabs.values()].find((tab) => tab.info.url === 'bagini://history');
    const historyContents = historyTab?.view.webContents ?? historyWindow?.webContents;
    if (historyContents) {
      await waitForSecurityTestLoad(historyContents);
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
    const historySafe = historyContents ? await historyContents.executeJavaScript(`(() => !window.__baginSecurityMarker && !document.querySelector('#entries img[onerror*="__baginSecurityMarker"]') && document.querySelector('#entries')?.textContent.includes(${JSON.stringify(xssMarker)}))()`, true) : false;
    console.info(`SECURITY_TEST_RESULT check=history stored-XSS marker escaped status=${historySafe ? 'PASS' : 'FAIL'}`);
    openPanel('bookmarks', { left: 0, bottom: TOOLBAR_HEIGHT, width: 360 });
    const bookmarkContents = panelView?.webContents;
    if (bookmarkContents) await waitForSecurityTestLoad(bookmarkContents);
    await new Promise((resolve) => setTimeout(resolve, 250));
    const bookmarksSafe = bookmarkContents ? await bookmarkContents.executeJavaScript(`(() => !window.__baginSecurityMarker && !document.querySelector('#app img[onerror*="__baginSecurityMarker"]') && document.querySelector('#app')?.textContent.includes(${JSON.stringify(xssMarker)}))()`, true) : false;
    console.info(`SECURITY_TEST_RESULT check=bookmarks stored-XSS marker escaped status=${bookmarksSafe ? 'PASS' : 'FAIL'}`);

    const secondWindow = openNewBrowserWindow();
    const secondTab = createTab(cross.toString());
    const secondContents = tabs.get(secondTab.id)?.view.webContents;
    const twoWindowsOpen = !!secondWindow && !secondWindow.isDestroyed() && !!firstWindow && !firstWindow.isDestroyed();
    console.info(`SECURITY_TEST_RESULT check=two independent browser windows status=${twoWindowsOpen ? 'PASS' : 'FAIL'}`);
    if (!secondContents) { console.info('SECURITY_TEST_RESULT check=second_window_tab status=FAIL'); app.exit(1); return; }
    const secondResults = await probeSecurityWebPage(secondContents, {}, initial.toString());
    const secondBridgeBlocked = secondResults['preload API enumeration exposes no private bridge'] && secondResults['preload IPC command call blocked'] && secondResults['postMessage cannot invoke internal UI'];
    console.info(`SECURITY_TEST_RESULT check=second-window website cannot reach internal IPC status=${secondBridgeBlocked ? 'PASS' : 'FAIL'}`);
    const all = [...Object.values(pageResults), openedByChromeCtrlN === 1, openedByWebCtrlN === 1, tabsAddedByCtrlT.length === 1, Boolean(ctrlWTab && !tabs.has(ctrlWTab.info.id)), historySafe, bookmarksSafe, twoWindowsOpen, secondBridgeBlocked];
    console.info(`SECURITY_TEST_SUMMARY checks=${all.length} failed=${all.filter((value) => !value).length}`);
    app.exit(all.every(Boolean) ? 0 : 1);
  } catch (error) {
    const reason = error instanceof Error && /^[A-Za-z][A-Za-z0-9_$]{0,30}$/.test(error.name) ? error.name : 'Error';
    console.info(`SECURITY_TEST_RESULT check=runner status=FAIL reason=${reason}`);
    app.exit(1);
  }
}

app.whenReady().then(async () => {
  if (loginE2eMode) {
    const profileIsolated = path.resolve(app.getPath('userData')) !== installedAppDataPath &&
      path.resolve(app.getPath('sessionData')) !== installedAppDataPath;
    console.info(`LOGIN_TEST_STAGE profile-isolated=${profileIsolated}`);
    if (!profileIsolated) { app.exit(1); return; }
  }
  if (process.platform === 'win32') {
    app.setUserTasks([{ program: process.execPath, arguments: '--new-window', iconPath: process.execPath, iconIndex: 0, title: 'Yeni pencere', description: 'Yeni Bagin Tarayıcı penceresi aç' }]);
  }
  if (process.platform === 'darwin' && app.dock) {
    app.dock.setMenu(Menu.buildFromTemplate([{ label: 'Yeni pencere', click: () => { openNewBrowserWindow(); } }]));
  }
  cleanupLegacyCaptureFiles();
  database = new LocalDatabase(app.getPath('userData'));
  const savedTheme = database.settings().theme;
  nativeTheme.themeSource = savedTheme === 'dark' || savedTheme === 'light' ? savedTheme : 'system';
  nativeTheme.on('updated', syncAddressSuggestionsTheme);
  thirdPartyCookiesBlockedEnabled = database.thirdPartyCookiesBlocked();
  vault = new LoginVault(database, secretStorage);
  if (process.env.DEBUG_PW === '1') {
    try {
      const backend = process.platform === 'linux' ? safeStorage.getSelectedStorageBackend() : 'not_used';
      console.info(`[DEBUG_PW] backend=${backend} encryptionAvailable=${safeStorage.isEncryptionAvailable()}`);
    }
    catch { console.info('[DEBUG_PW] backend=unknown encryptionAvailable=false'); }
  }
  adBlockEnabled = database.settings().adBlockEnabled;
  ipcMain.handle('bagini:invoke', (event, message: unknown) => {
    if (!message || typeof message !== 'object' || Array.isArray(message)) throw new Error('IPC iletisi geçersiz.');
    const request = message as { command?: unknown; args?: unknown };
    if (typeof request.command !== 'string' || request.command.length > 80) throw new Error('IPC komut adı geçersiz.');
    if (request.args !== undefined && (!request.args || typeof request.args !== 'object' || Array.isArray(request.args))) throw new Error('IPC argümanları geçersiz.');
    const args = (request.args ?? {}) as Record<string, any>;
    if (Object.keys(args).length > 64) throw new Error('IPC argüman sayısı sınırı aşıldı.');
    const response = invokeCommand(event, request.command, args);
    if (loginE2eMode && request.command === 'login_save_confirm') {
      return Promise.resolve(response).then((value) => { console.info(`LOGIN_TEST_STAGE save-command-result=${value === true}`); return value; }, (error) => {
        const name = error instanceof Error && /^[A-Za-z][A-Za-z0-9_$]{0,30}$/.test(error.name) ? error.name : 'Error';
        console.info(`LOGIN_TEST_STAGE save-command-error=${name}`);
        throw error;
      });
    }
    return response;
  });
  const translationJobForEvent = (event: Electron.IpcMainEvent, requestId: unknown) => {
    if (typeof requestId !== 'string' || event.sender.isDestroyed() || !event.senderFrame || event.senderFrame !== event.sender.mainFrame) return null;
    const job = [...pageTranslationJobs.values()].find((candidate) => candidate.requestId === requestId && candidate.contents === event.sender);
    return job && !job.cancelled ? job : null;
  };
  ipcMain.on('bagini:translation:debug', (_event, message: { stage?: unknown; detail?: unknown }) => {
    if (typeof message?.stage === 'string') {
      debugTranslationLog(message.stage, typeof message.detail === 'string' ? message.detail : undefined);
    }
  });
  ipcMain.on('bagini:translation:count', (event, message: { requestId?: unknown; total?: unknown }) => {
    const job = translationJobForEvent(event, message?.requestId);
    if (!job || !Number.isSafeInteger(message.total) || Number(message.total) < 0 || Number(message.total) > 200_000) return;
    job.total = Number(message.total);
    debugTranslationLog('main-recv-count', `total=${job.total}`);
  });
  ipcMain.on('bagini:translation:nodes', (event, message: { requestId?: unknown; nodes?: unknown }) => {
    const job = translationJobForEvent(event, message?.requestId);
    if (!job || !job.modelDir || !Array.isArray(message.nodes) || message.nodes.length > 80) return;
    const nodes = message.nodes.filter((node): node is { id: string; text: string } => Boolean(node && typeof node === 'object' && typeof node.id === 'string' && node.id.length < 80 && typeof node.text === 'string' && node.text.length > 0 && node.text.length <= 20_000));
    if (!nodes.length) return;
    debugTranslationLog('main-recv-nodes', `batch=${nodes.length}`);
    job.chain = job.chain.then(async () => {
      if (job.cancelled || pageTranslationJobs.get(job.tabId) !== job || !job.modelDir || job.contents.isDestroyed()) return;
      const translated = await Promise.all(nodes.map(async (node) => ({ id: node.id, text: await translateText(node.text, job.modelDir!, job.pair, job.modelAbort.signal) })));
      if (job.cancelled || pageTranslationJobs.get(job.tabId) !== job || job.contents.isDestroyed()) return;
      job.done += translated.length;
      resetTranslationStallTimer(job);
      job.contents.send('bagini:translation:apply', { requestId: job.requestId, nodes: translated });
      if (job.tab.info.translationStatus === 'translating') job.tab.info.translationProgress = job.total ? Math.min(99, Math.floor(job.done / job.total * 100)) : 0;
      debugTranslationLog('main-progress', `done=${job.done} total=${job.total} progress=${job.tab.info.translationProgress ?? 0}%`);
      if ([...tabs.values()].includes(job.tab)) emitTabs();
    }).catch((error) => {
      if (job.stallTimer) clearTimeout(job.stallTimer);
      debugTranslationLog('main-chain-error', error instanceof Error ? `${error.name}:${error.message}` : String(error));
      if (pageTranslationJobs.get(job.tabId) !== job) return;
      job.tab.info.translationStatus = 'failed'; job.tab.info.translationProgress = undefined;
      job.contents.send('bagini:translation:cancel'); pageTranslationJobs.delete(job.tabId); emitTabs();
      emit('browser-error', { tabId: job.tabId, message: 'Çeviri başlatılamadı' });
      writeCrashDiagnostic('Translation', 'worker-error', error instanceof Error ? error.name : 'Error');
    });
  });
  ipcMain.on('bagini:translation:complete', (event, requestId: unknown) => {
    const job = translationJobForEvent(event, requestId); if (!job) return;
    job.chain = job.chain.then(() => {
      if (job.stallTimer) clearTimeout(job.stallTimer);
      if (job.cancelled || pageTranslationJobs.get(job.tabId) !== job) return;
      job.initialComplete = true; job.tab.info.translationStatus = 'translated'; job.tab.info.translationProgress = 100;
      debugTranslationLog('main-complete', `done=${job.done} total=${job.total}`);
      emitTabs();
    });
  });
  ipcMain.on('bagini:zoom-wheel', (event, direction: unknown) => {
    if (direction !== 'in' && direction !== 'out') return;
    const tab = [...tabs.values()].find((candidate) => candidate.view.webContents === event.sender);
    if (!tab || tab.info.id !== activeTabId || event.sender.isDestroyed()) return;
    try { if (!event.senderFrame || event.senderFrame.parent !== null) return; } catch { return; }
    changePageZoom(event.sender, direction === 'in' ? 1 : -1);
  });
  ipcMain.on('bagini:permission-prompt-state', (event) => {
    try {
      if (event.sender.isDestroyed() || !event.senderFrame || event.senderFrame !== event.sender.mainFrame || isGoogleAuthNativeUrl(event.senderFrame.url || '')) {
        event.returnValue = null;
        return;
      }
      const owner = [...tabs.values()].find((tab) => liveTabWebContents(tab) === event.sender);
      const origin = owner ? normalizePermissionOrigin(event.senderFrame.url || owner.info.url) : null;
      event.returnValue = origin ? permissionPromptStatesForOrigin(origin) : null;
    } catch {
      event.returnValue = null;
    }
  });
  ipcMain.on('bagini:geolocation-state', (event) => {
    try {
      if (event.sender.isDestroyed() || !event.senderFrame || event.senderFrame !== event.sender.mainFrame) {
        event.returnValue = { active: false, permission: 'block', hasApiKey: Boolean(process.env.GOOGLE_API_KEY?.trim()) };
        return;
      }
      if (isGoogleAuthNativeUrl(event.senderFrame.url || '')) {
        event.returnValue = null;
        return;
      }
      const owner = [...tabs.values()].find((tab) => liveTabWebContents(tab) === event.sender);
      const origin = owner ? normalizePermissionOrigin(event.senderFrame.url || owner.info.url) : null;
      event.returnValue = geolocationFallbackStateForOrigin(origin);
    } catch {
      event.returnValue = { active: false, permission: 'block', hasApiKey: Boolean(process.env.GOOGLE_API_KEY?.trim()) };
    }
  });
  ipcMain.on('bagini:webauthn-state', (event) => {
    try {
      if (event.sender.isDestroyed() || !event.senderFrame) {
        event.returnValue = null;
        return;
      }
      const frameUrl = event.senderFrame.url || '';
      if (!isExternalWebTabUrl(frameUrl) || isGoogleAuthNativeUrl(frameUrl)) {
        event.returnValue = null;
        return;
      }
      const isKnownTab = allBrowserTabs().some((tab) => liveTabWebContents(tab) === event.sender);
      const isKnownAux = [...browserWindowContexts.values()].some((context) =>
        [...context.state.auxiliaryBrowsers.values()].some((aux) => !aux.view.webContents.isDestroyed() && aux.view.webContents === event.sender),
      );
      if (!isKnownTab && !isKnownAux) {
        event.returnValue = null;
        return;
      }
      event.returnValue = { enabled: Boolean(database?.settings().webauthnEnabled) };
    } catch {
      event.returnValue = { enabled: false };
    }
  });
  ipcMain.on('bagini:geolocation-provider-unavailable', (event) => {
    try {
      if (event.sender.isDestroyed() || !event.senderFrame || event.senderFrame !== event.sender.mainFrame) return;
      const owner = activeTabId ? tabs.get(activeTabId) : null;
      if (!owner || liveTabWebContents(owner) !== event.sender) return;
      const origin = normalizePermissionOrigin(event.senderFrame.url || owner.info.url);
      if (!origin || !isSecurePermissionOrigin(origin)) return;
      if (sitePermissionDecision(origin, 'geolocation') !== 'allow') return;
      if (database.settings().manualLocationEnabled || process.env.GOOGLE_API_KEY?.trim()) return;
      const now = Date.now();
      if (now - (lastGeolocationNoticeAt.get(origin) ?? 0) < 15_000) return;
      lastGeolocationNoticeAt.set(origin, now);
      const message = browserLanguage() === 'tr'
        ? 'Ağ konum sağlayıcısı kullanılamıyor (API anahtarı yok). Ayarlar → Gizlilik → Manuel konum bölümünden yerel koordinat belirleyebilirsiniz.'
        : 'Network location provider unavailable (no API key). You can set a local manual location in Settings → Privacy → Manual location.';
      emit('geolocation-notice', { origin, message });
    } catch {
      // Ignore malformed renderer notifications.
    }
  });
  ipcMain.on('bagini:login-candidate', (event, candidate: unknown) => { if (loginE2eMode) console.info('LOGIN_TEST_STAGE candidate-received'); void offerPasswordSave(event, candidate).catch(() => {}); });
  ipcMain.on('bagini:login-form-ready', (event) => { if (loginE2eMode) console.info('LOGIN_TEST_STAGE form-ready'); void autofillSavedLogin(event).catch(() => {}); });
  ipcMain.on('bagini:login-preload-ready', () => { if (loginE2eMode) console.info('LOGIN_TEST_STAGE preload-ready'); });
  ipcMain.on('bagini:login-preload-failed', (event, name) => { if (loginE2eMode) console.info(`LOGIN_TEST_STAGE preload-failed name=${typeof name === 'string' ? name : 'Error'}`); });
  browserSession = session.fromPartition(sharedSessionPartition);
  browserSession.setUserAgent(cleanNativeUserAgent);
  session.defaultSession.setUserAgent(cleanNativeUserAgent);
  session.defaultSession.webRequest.onBeforeSendHeaders({ urls: ['http://*/*', 'https://*/*'] }, (details, callback) => {
    callback({ requestHeaders: sanitizeDefaultSessionRequestHeaders(details.requestHeaders, cleanNativeUserAgent) });
  });
  if (loginE2eMode || securityE2eMode) {
    browserSession.setCertificateVerifyProc((request, callback) => {
      callback(request.hostname === '127.0.0.1' ? 0 : -3);
    });
  }
  // Site permission decisions are scoped to the top-level origin and prompts
  // are rendered only in the trusted browser chrome.
  browserSession.setPermissionRequestHandler((contents, permission, callback, details) => {
    const requestDetails = details as Electron.PermissionRequest & Electron.MediaAccessPermissionRequest;
    const origin = permissionOriginForRequest(contents, requestDetails);
    const permissions = permissionNamesForRequest(permission, requestDetails.mediaTypes);
    const activeContents = activeTabId ? tabs.get(activeTabId)?.view.webContents : null;
    const activePage = contents === activeContents && !contents.isDestroyed() ? isWebUrl(contents.getURL()) : null;
    const allowClipboardWrite = permission === 'clipboard-sanitized-write' && requestDetails.isMainFrame &&
      !!origin && activePage?.protocol === 'https:' && origin === activePage.origin &&
      sitePermissionDecision(origin, 'clipboard-sanitized-write') === 'allow';
    const allowFullscreen = permission === 'fullscreen' && contents === activeContents && !!origin &&
      activePage?.protocol === 'https:' && sitePermissionDecision(origin, 'fullscreen') === 'allow';
    if (permission === 'clipboard-sanitized-write') callback(allowClipboardWrite);
    else if (permission === 'fullscreen') callback(allowFullscreen);
    else if (!origin || !permissions.length) callback(false);
    else if (permission === 'display-capture') callback(isSecurePermissionOrigin(origin) && sitePermissionDecision(origin, 'display-capture') !== 'block');
    else if (permissionsAllowed(origin, permissions)) callback(true);
    else askForSitePermissions(contents, origin, permissions, callback);
  });
  browserSession.setPermissionCheckHandler((contents, permission, requestingOrigin, details) => {
    if (!contents || contents.isDestroyed()) return false;
    const origin = permissionOriginForRequest(contents, {
      isMainFrame: details.isMainFrame,
      requestingUrl: details.requestingUrl ?? requestingOrigin,
      securityOrigin: details.securityOrigin,
    });
    if (!origin) return false;
    const permissions = permissionNamesForRequest(permission, undefined, details.mediaType);
    if (permission === 'display-capture') return isSecurePermissionOrigin(origin) && sitePermissionDecision(origin, 'display-capture') !== 'block';
    if (permission === 'clipboard-sanitized-write') {
      const activeContents = activeTabId ? tabs.get(activeTabId)?.view.webContents : null;
      const activePage = contents === activeContents ? isWebUrl(contents.getURL()) : null;
      return details.isMainFrame && activePage?.protocol === 'https:' && origin === activePage.origin &&
        sitePermissionDecision(origin, 'clipboard-sanitized-write') === 'allow';
    }
    if (permission === 'fullscreen') {
      const activeContents = activeTabId ? tabs.get(activeTabId)?.view.webContents : null;
      const activePage = contents === activeContents ? isWebUrl(contents.getURL()) : null;
      return activePage?.protocol === 'https:' && sitePermissionDecision(origin, 'fullscreen') === 'allow';
    }
    return permissionsAllowed(origin, permissions);
  });
  browserSession.setDisplayMediaRequestHandler((request, callback) => {
    let origin: string | null = null;
    let topFrame: Electron.WebFrameMain | null = null;
    try { topFrame = request.frame?.top ?? null; origin = normalizePermissionOrigin(topFrame?.url ?? request.securityOrigin); } catch { /* stale frame */ }
    const owner = topFrame ? [...tabs.values()].find((tab) => liveTabWebContents(tab)?.mainFrame === topFrame) : undefined;
    if (!origin || !owner || !isSecurePermissionOrigin(origin)) { callback(null); return; }
    requestDisplaySourceSelection(owner.view.webContents, origin, request, callback);
  });
  autoUpdater.autoDownload = false;
  autoUpdater.autoInstallOnAppQuit = false;
  if (devUpdateFeedUrl) {
    const devUpdateConfigPath = path.join(appDataPath, 'dev-app-update.yml');
    writeFileSync(devUpdateConfigPath, `provider: generic\nurl: ${devUpdateFeedUrl}\nupdaterCacheDirName: bagin-updater-dev\n`, 'utf8');
    autoUpdater.forceDevUpdateConfig = true;
    autoUpdater.updateConfigPath = devUpdateConfigPath;
    autoUpdater.setFeedURL({ provider: 'generic', url: devUpdateFeedUrl });
  }
  electronAutoUpdater.on('before-quit-for-update', () => {
    quittingForUpdate = true;
    closeUpdateWindow();
  });
  autoUpdater.on('checking-for-update', () => sendUpdateWindowState('checking'));
  autoUpdater.on('update-available', (info) => sendUpdateWindowState('available', { version: info.version, releaseNotes: info.releaseNotes }));
  autoUpdater.on('update-not-available', () => sendUpdateWindowState('current', { currentVersion: app.getVersion() }));
  autoUpdater.on('download-progress', (progress) => sendUpdateWindowState('downloading', { percent: Math.round(progress.percent), transferred: progress.transferred, total: progress.total, bytesPerSecond: progress.bytesPerSecond }));
  autoUpdater.on('update-downloaded', (info) => sendUpdateWindowState('downloaded', { version: info.version, currentVersion: app.getVersion() }));
  autoUpdater.on('error', (error) => sendUpdateWindowState('error', { message: error.message }));
  installAdBlocker();
  installGoogleAuthChainDiagnostics(getBrowserSession());
  browserSession.on('will-download', (_event, item, contents) => {
    const fileName = safeDownloadFileName(item.getFilename());
    const target = (contents && pendingDownloadPaths.get(contents.id)) || uniqueDownloadPath(app.getPath('downloads'), fileName);
    if (contents) pendingDownloadPaths.delete(contents.id);
    item.setSavePath(target);
    const downloadId = database.insertDownload(item.getURL(), target, fileName);
    activeDownloadItems.set(downloadId, item);
    const throttle = new DownloadProgressThrottle();
    let lastStatus = 'downloading';
    const startedAt = Date.now();
    let lastSpeedSampleAt = startedAt;
    let lastSpeedSampleBytes = item.getReceivedBytes();
    let speedBytesPerSecond = 0;
    throttle.start(startedAt);
    const currentEntry = () => database.download(downloadId);
    const initial = currentEntry();
    if (initial) emitDownloadChanged(initial, 0, true);
    item.on('updated', (_downloadEvent, state) => {
      const now = Date.now();
      const received = item.getReceivedBytes();
      const elapsed = now - lastSpeedSampleAt;
      if (elapsed >= 500) {
        speedBytesPerSecond = Math.max(0, (received - lastSpeedSampleBytes) * 1000 / elapsed);
        lastSpeedSampleAt = now;
        lastSpeedSampleBytes = received;
      }
      const nextStatus = item.isPaused() ? 'paused' : state === 'interrupted' ? 'interrupted' : 'downloading';
      const statusChanged = nextStatus !== lastStatus;
      lastStatus = nextStatus;
      const decision = throttle.update(now, statusChanged);
      if (statusChanged) database.setDownloadStatus(downloadId, nextStatus);
      if (decision.publish && initial) {
        emitDownloadChanged({ ...initial, status: nextStatus, receivedBytes: item.getReceivedBytes(), totalBytes: item.getTotalBytes() }, speedBytesPerSecond, false, statusChanged);
      }
    });
    item.once('done', (_downloadEvent, state) => {
      const status = state === 'completed' ? 'completed' : state === 'cancelled' ? 'cancelled' : state === 'interrupted' ? 'interrupted' : 'failed';
      database.finishDownload(downloadId, status, item.getReceivedBytes(), item.getTotalBytes());
      activeDownloadItems.delete(downloadId);
      const entry = currentEntry();
      if (entry) emitDownloadChanged(entry, 0);
    });
  });
  createMainWindow();
  if (uiZoomE2eMode) {
    const ui = mainWindow?.webContents;
    if (!ui || !['seed', 'verify'].includes(uiZoomE2ePhase ?? '')) {
      console.info('UI_ZOOM_TEST_RESULT setup=FAIL'); app.exit(1); return;
    }
    void (async () => {
      await waitForSecurityTestLoad(ui);
      if (uiZoomE2ePhase === 'seed') {
        ui.setZoomMode('default');
        ui.setZoomLevel(-0.5);
        await new Promise((resolve) => setTimeout(resolve, 300));
        console.info(`UI_ZOOM_TEST_RESULT phase=seed factor=${ui.getZoomFactor().toFixed(4)} level=${ui.getZoomLevel()}`);
        app.exit(Math.abs(ui.getZoomFactor() - Math.pow(1.2, -0.5)) < 0.02 ? 0 : 1);
        return;
      }
      const uiIs100 = Math.abs(ui.getZoomFactor() - 1) < 0.001;
      const tab = createTab('bagini://newtab');
      const page = tabs.get(tab.id)?.view.webContents;
      if (!page) { console.info('UI_ZOOM_TEST_RESULT phase=verify page=FAIL'); app.exit(1); return; }
      await waitForSecurityTestLoad(page);
      const sendShortcut = (keyCode: string) => ui.sendInputEvent({ type: 'keyDown', keyCode, modifiers: ['control'] });
      sendShortcut('+');
      const plusChangedPage = page.getZoomFactor() > 1;
      sendShortcut('-');
      const minusRestoredPage = Math.abs(page.getZoomFactor() - 1) < 0.001;
      sendShortcut('0');
      const zeroKeptPage100 = Math.abs(page.getZoomFactor() - 1) < 0.001;
      await ui.executeJavaScript("window.dispatchEvent(new WheelEvent('wheel',{deltaY:-100,ctrlKey:true,cancelable:true})); true").catch(() => false);
      await new Promise((resolve) => setTimeout(resolve, 150));
      const wheelChangedPage = page.getZoomFactor() > 1;
      const uiStayed100 = Math.abs(ui.getZoomFactor() - 1) < 0.001;
      const pageFactorBeforeUiReload = page.getZoomFactor();
      const uiReloaded = new Promise<void>((resolve) => ui.once('did-finish-load', () => resolve()));
      ui.reload();
      await uiReloaded;
      const uiReloadKeeps100 = Math.abs(ui.getZoomFactor() - 1) < 0.001;
      const pageZoomSurvivesUiReload = Math.abs(page.getZoomFactor() - pageFactorBeforeUiReload) < 0.001;
      const passed = uiIs100 && plusChangedPage && minusRestoredPage && zeroKeptPage100 && wheelChangedPage && uiStayed100 && uiReloadKeeps100 && pageZoomSurvivesUiReload;
      console.info(`UI_ZOOM_TEST_RESULT phase=verify ui100=${uiIs100} ctrlPlus=${plusChangedPage} ctrlMinus=${minusRestoredPage} ctrlZero=${zeroKeptPage100} ctrlWheel=${wheelChangedPage} uiStayed100=${uiStayed100} uiReloadKeeps100=${uiReloadKeeps100} pageZoomSurvivesUiReload=${pageZoomSurvivesUiReload}`);
      app.exit(passed ? 0 : 1);
    })().catch((error) => {
      const reason = error instanceof Error ? error.name : 'Error';
      console.info(`UI_ZOOM_TEST_RESULT phase=${uiZoomE2ePhase} error=${reason}`); app.exit(1);
    });
    return;
  }
  if (securityE2eMode) { await runSecurityE2e(); return; }
  if (!secretStorage.isAvailable()) await showPasswordStorageWarning();
  if (loginE2eMode) {
    const testUsername = process.env.BAGIN_LOGIN_TEST_USERNAME ?? '';
    const testPassword = process.env.BAGIN_LOGIN_TEST_PASSWORD ?? '';
    let testUrl: URL | null = null;
    try { testUrl = loginE2eUrl ? new URL(loginE2eUrl) : null; } catch { /* invalid fixture */ }
    if (!secretStorage.isAvailable() || !testUrl || testUrl.protocol !== 'https:' || testUrl.hostname !== '127.0.0.1' || !testUsername || !testPassword) {
      console.info('LOGIN_TEST_RESULT setup=failed'); app.exit(1); return;
    }
    const testTab = createTab('bagini://newtab', { focusAddressBar: true });
    const testContents = tabs.get(testTab.id)?.view.webContents;
    if (!testContents) { console.info('LOGIN_TEST_RESULT tab=failed'); app.exit(1); return; }
    const fixtureContents = testContents;
    const timeout = setTimeout(() => { if (loginE2eFinished) return; loginE2eFinished = true; console.info('LOGIN_TEST_RESULT timeout=true'); app.exit(1); }, 30_000);
    let loginZoomTestChecked = false;
    let loginZoomTestPassed = false;
    testContents.on('did-fail-load', (_event, code, _description, _validatedURL, isMainFrame) => { if (isMainFrame) console.info(`LOGIN_TEST_STAGE load-failed code=${code}`); });
    testContents.on('preload-error', () => { console.info('LOGIN_TEST_STAGE preload-error'); });
    testContents.on('did-finish-load', () => {
      if (loginE2eMode) console.info(`LOGIN_TEST_STAGE finished kind=${testContents.getURL().startsWith('file:') ? 'file' : 'web'}`);
      if (loginE2eFinished || testContents.isDestroyed()) return;
      if (testContents.getURL().startsWith('file:') && !loginE2eSubmitted) {
        loginE2eSubmitted = true;
        console.info('LOGIN_TEST_STAGE launcher-navigate');
        void testContents.loadURL(testUrl!.toString()).catch(() => { console.info('LOGIN_TEST_RESULT navigation=failed'); app.exit(1); });
        return;
      }
      if (testContents.getURL().includes('/login') && !loginZoomTestChecked && loginE2eSkipZoom) {
        loginZoomTestChecked = true;
        loginZoomTestPassed = true;
        console.info('LOGIN_TEST_STAGE ctrl-wheel-zoom=skipped-packaged-login-isolation');
        submitLoginFixture();
        return;
      }
      if (testContents.getURL().includes('/login') && !loginZoomTestChecked) {
        loginZoomTestChecked = true;
        void verifyZoomBehavior().then(() => {
          loginZoomTestPassed = true;
          console.info('LOGIN_TEST_STAGE zoom-render-shortcuts-tabs-reload=passed');
          testContents.setZoomFactor(1);
          zoomByOrigin.set(new URL(testContents.getURL()).origin, 1);
          submitLoginFixture();
        }).catch((error) => {
          const reason = error instanceof Error && /^[A-Za-z][A-Za-z0-9_$]{0,30}$/.test(error.name) ? error.name : 'Error';
          console.info(`LOGIN_TEST_STAGE zoom-render-shortcuts-tabs-reload=failed reason=${reason}`);
          app.exit(1);
        });
        return;
      }
      if (testContents.getURL().includes('/login') && !loginE2eFormSubmitted && !loginPromptWindow) {
        submitLoginFixture();
      }
    });
    function submitLoginFixture() {
      if (!loginZoomTestPassed || loginE2eFormSubmitted || loginPromptWindow) return;
      loginE2eFormSubmitted = true;
      setTimeout(() => { if (fixtureContents.isDestroyed()) return; void fixtureContents.executeJavaScript(`(() => { const u=document.querySelector('input[name="username"]'),p=document.querySelector('input[name="password"]'),f=document.querySelector('form'); if(!u||!p||!f||u.getBoundingClientRect().width===0||p.getBoundingClientRect().width===0)return false; u.value=${JSON.stringify(testUsername)};u.dispatchEvent(new Event('input',{bubbles:true}));p.value=${JSON.stringify(testPassword)};p.dispatchEvent(new Event('input',{bubbles:true}));f.requestSubmit();return true; })()`, true).then((submitted) => { if (!submitted) { console.info('LOGIN_TEST_RESULT submit=failed'); app.exit(1); } }).catch(() => { console.info('LOGIN_TEST_RESULT submit=failed'); app.exit(1); }); }, 500);
    }
    async function verifyZoomBehavior() {
      const contents = testContents!;
      const origin = new URL(contents.getURL()).origin;
      const wait = (milliseconds: number) => new Promise((resolve) => setTimeout(resolve, milliseconds));
      const pageWidth = async () => await contents.executeJavaScript('window.innerWidth', true) as number;
      const expectFactor = (expected: number) => {
        if (Math.abs(contents.getZoomFactor() - expected) > 0.005) throw new Error('Zoom factor mismatch');
      };
      const expectPageZoomed = async (baseline: number) => {
        const width = await pageWidth();
        if (width >= baseline) throw new Error('Page viewport did not scale');
      };
      const runShortcut = (key: string) => handleBrowserShortcut({ preventDefault() {} }, { type: 'keyDown', key, control: true }, testTab.id);
      const baselineWidth = await pageWidth();
      await contents.executeJavaScript("document.dispatchEvent(new WheelEvent('wheel',{deltaY:-100,ctrlKey:true,bubbles:true,cancelable:true}))", true);
      for (let attempt = 0; attempt < 25 && contents.getZoomFactor() < 1.1; attempt += 1) await wait(20);
      expectFactor(1.1);
      await expectPageZoomed(baselineWidth);

      runShortcut('+'); expectFactor(1.25);
      runShortcut('-'); expectFactor(1.1);
      runShortcut('0'); expectFactor(1);
      if (await pageWidth() !== baselineWidth) throw new Error('Ctrl+0 did not reset page scale');
      await contents.executeJavaScript("document.dispatchEvent(new WheelEvent('wheel',{deltaY:-100,ctrlKey:true,bubbles:true,cancelable:true}))", true);
      for (let attempt = 0; attempt < 25 && contents.getZoomFactor() < 1.1; attempt += 1) await wait(20);
      expectFactor(1.1);

      const secondTab = createTab('bagini://newtab');
      const secondContents = tabs.get(secondTab.id)!.view.webContents;
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('Second tab load timed out')), 5000);
        secondContents.once('did-finish-load', () => { clearTimeout(timer); resolve(); });
      });
      if (getActivePageZoom() !== 100) throw new Error('Zoom leaked to another tab');
      activateTab(testTab.id);
      expectFactor(1.1);
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('Reload timed out')), 5000);
        contents.once('did-finish-load', () => { clearTimeout(timer); resolve(); });
        contents.reload();
      });
      expectFactor(1.1);
      await expectPageZoomed(baselineWidth);
      closeTab(secondTab.id);
      zoomByOrigin.set(origin, 1);
    }
    const guard = setTimeout(() => { if (!loginE2eFinished) { loginE2eFinished = true; clearTimeout(timeout); console.info(`LOGIN_TEST_RESULT submit=not-observed started=${loginE2eSubmitted} finished=${loginE2eFormSubmitted}`); app.exit(1); } }, 8000);
    void guard;
  } else restoreStartupTabs();
  while (pendingNewWindowRequests > 0) {
    pendingNewWindowRequests--;
    openNewBrowserWindow();
  }
  if (database.settings().checkUpdatesOnStartup) setTimeout(() => {
    if (app.isPackaged) void autoUpdater.checkForUpdates().catch((error) => emit('update-status', { state: 'error', message: String(error) }));
  }, 4500);
  if (pendingExternalUrls.length) setTimeout(openPendingExternalUrls, 1200);
  if (pendingLocalFiles.length) setTimeout(openPendingLocalFiles, 1200);
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length !== 0) return;
    createMainWindow();
    if (loginE2eMode) {
      console.info('LOGIN_TEST_RESULT window=unexpected-recreated');
      app.exit(1);
    } else restoreStartupTabs();
  });
});

app.on('before-quit', (event) => {
  if (tabs.size > 0) persistOpenTabs();
  unloadTranslationModel();
  closeGlobalAuxiliaryWindows();
  for (const context of [...browserWindowContexts.values()]) {
    closeContextOwnedWindows(context);
  }
  if (quitting) return;
  quitting = true;
  const shouldClear = shouldDelayBeforeQuitForClear({
    quittingForUpdate,
    clearDataOnClose: database?.settings().clearDataOnClose ?? true,
  });
  if (shouldClear) {
    event.preventDefault();
    void clearSessionDataWithTimeout(getBrowserSession()).finally(() => app.quit());
  }
});

app.on('will-quit', () => {
  clearUpdateForceQuitSafetyTimer();
  database?.close();
});
app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
