import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ChangeEvent, type CSSProperties, type FormEvent, type MouseEvent as ReactMouseEvent, type ReactNode } from 'react';
import { bookmarkInvoke, invoke, listen, type UnlistenFn } from './lib/desktop';
import { OTHER_BOOKMARKS_LABEL, accentColor, bookmarkBarItems, bookmarkBarMode, bookmarkBarPageKind, bookmarkBarVisible, estimateBarItemWidth, layoutBookmarkBar, type BarItem, type BookmarkBarMode } from './lib/bookmark-bar';
import blackLogo from './assets/bagin-logo-black.png';
import whiteLogo from './assets/bagin-logo-white.png';
import colorLogo from './assets/bagin-logo.png';
import { Icon } from './components/Icon';
import { AddressSuggestionGate } from './lib/address-suggestion-gate';
import { SEARCH_SUGGESTION_DEBOUNCE_MS, SuggestionQuerySequence, applyLocalSuggestions, applyRemoteSuggestions, closesSuggestionList, inlineCompletion, moveSuggestionSelection, suggestionInputText, type AddressSuggestion } from './lib/address-suggestions';
import { DEFAULT_CHECK_UPDATES_ON_STARTUP, DEFAULT_CLEAR_DATA_ON_CLOSE, DEFAULT_SEARCH_ENGINE } from '../shared/default-settings';
import {
  acknowledgeDownloadBadge,
  applyDownloadEvent,
  createDownloadBadgeState,
  deriveDownloadBadgeLight,
  syncDownloadsSnapshot,
  unreadDownloadBadgeCount,
  type DownloadBadgeState,
} from './downloadBadgeState';

type Tab = { id: string; title: string; url: string; favicon?: string; security?: 'secure' | 'insecure' | 'certificate-bypass' | 'tls-error' | 'network-error'; zoom?: number; loading?: boolean; canGoBack?: boolean; canGoForward?: boolean; bookmarkable?: boolean; bookmarked?: boolean; errorPage?: boolean; refreshSequence?: number; permissionPending?: boolean; permissionBlocked?: boolean; blockedPopups?: number; blockedPopupTargets?: string[]; translationStatus?: 'available' | 'downloading' | 'translating' | 'translated' | 'failed'; translationProgress?: number };
type SitePermissionPrompt = { id: string; origin: string; permissions: string[]; allowOnce: boolean };
type DisplaySourcePrompt = { id: string; origin: string; audioRequested: boolean; sources: { index: number; name: string }[] };
type Settings = {
  searchEngine: string;
  recordingPaused: boolean;
  clearDataOnClose: boolean;
  adBlockEnabled: boolean;
  checkUpdatesOnStartup: boolean;
  restoreLastTabs: boolean;
  setupComplete: boolean;
  language: 'tr' | 'en';
  theme: 'dark' | 'light' | 'system';
  bookmarkBarMode: BookmarkBarMode;
  accentColor: string;
  pageTranslationEnabled: boolean;
  translationTargetLanguage: 'tr' | 'en';
  translationNeverSites: string[];
  webauthnEnabled?: boolean;
};
type Bookmark = { id: number; title: string; url: string; folder: string | null; folderId: number | null; sortOrder: number; createdAt: string };
type BookmarkFolder = { id: number; name: string; parentId: number | null; sortOrder: number; count: number };
type BookmarkEditor = { id: number | null; title: string; url: string; folderId: number | null };
type BookmarkFolderEditor = { mode: 'create'; parentId: number | null; value: string } | { mode: 'rename'; folderId: number; value: string };
type SearchEngine = { id: string; name: string; template: string; builtIn: boolean };
type DownloadEntry = { id: number; url: string; path?: string; fileName: string; status: string; startedAt: string; finishedAt: string | null; receivedBytes: number; totalBytes: number; speedBytesPerSecond?: number };
type TabSnapshot = { tabs: Tab[]; activeId: string | null; canReopenClosedTab?: boolean };
type Popover = 'bookmarks' | null;

function ThemeLogo({ className = '', alt = '' }: { className?: string; alt?: string }) {
  return <span className={`theme-logo ${className}`} role={alt ? 'img' : undefined} aria-label={alt || undefined} aria-hidden={alt ? undefined : true}>
    <img className="theme-logo-light" src={blackLogo} alt="" />
    <img className="theme-logo-dark" src={whiteLogo} alt="" />
  </span>;
}

const defaults: Settings = {
  searchEngine: DEFAULT_SEARCH_ENGINE,
  recordingPaused: false,
  clearDataOnClose: DEFAULT_CLEAR_DATA_ON_CLOSE,
  adBlockEnabled: true,
  checkUpdatesOnStartup: DEFAULT_CHECK_UPDATES_ON_STARTUP,
  restoreLastTabs: false,
  setupComplete: false,
  language: 'tr',
  theme: 'system',
  bookmarkBarMode: 'always',
  accentColor: '#4849f5',
  pageTranslationEnabled: true,
  translationTargetLanguage: 'tr',
  translationNeverSites: [],
  webauthnEnabled: false,
};

const translations = {
  tr: {
    tabs: 'Sekmeler', newTab: 'Yeni sekme', closeTab: 'Sekmeyi kapat', back: 'Geri', forward: 'İleri', reload: 'Yenile', copyAddress: 'Adres bağlantısını kopyala', copiedAddress: 'Adres panoya kopyalandı.', credentialSaved: 'Giriş bilgisi parola kasasına kaydedildi.',
    minimizeWindow: 'Küçült', maximizeWindow: 'Büyüt', closeWindow: 'Pencereyi kapat',
    historyView: 'Geçmiş', clearHistory: 'Geçmişi temizle', searchHistory: 'Geçmişte ara', noHistory: 'Kayıtlı gezinme yok.', deleteHistory: 'Geçmiş kaydını sil', newWindow: 'Yeni pencere', printPage: 'Sayfayı yazdır',
    about: 'Hakkında', donate: 'Destek Ol', privacyPromise: 'Bagin, tarama verilerini cihazında tutar. Telemetri veya bulut eşitlemesi kullanmaz. Sayfa çevirisi cihazda çalışır; sayfa metni dışarı gönderilmez. Çeviri modelleri uygulamaya gömülüdür.',
    adBlock: 'Reklamları Gizle', adBlockOn: 'Reklam engelleme açıldı.', adBlockOff: 'Reklam engelleme kapatıldı.', reopenClosedTab: 'Kapatılan sekmeyi yeniden aç', adBlockHint: 'Bilinen reklam ve takip alan adlarını engeller', screenshot: 'Ekran Görüntüsü Al', screenshotTab: 'Geçerli Sekme', screenshotWindow: 'Pencere', screenshotArea: 'Seçili Alan', screenshotScreen: 'Tam Sayfa (kaydırma dahil)', savePng: 'Dosyaya Kaydet (PNG)', copyClipboard: 'Panoya Kopyala', closePreview: 'Kapat', savedScreenshot: 'Ekran görüntüsü kaydedildi.', copiedScreenshot: 'Ekran görüntüsü panoya kopyalandı.',
    address: 'Adres veya ara', bookmark: 'Yer imi ekle', bookmarkAddTip: 'Bu sayfayı yer imlerine ekle (Ctrl+D)', bookmarkEditTip: 'Yer imini düzenle', bookmarks: 'Yer imleri', settings: 'Gizlilik ve ayarlar', downloads: 'İndirilenler',
    bookmarkCount: 'kayıt', localOnly: 'Bu cihazda saklanır', save: 'Kaydet', importHtml: 'HTML içe aktar', searchBookmarks: 'Yer imlerinde ara', emptyBookmarks: 'Henüz yer imi yok.',
    privacy: 'Gizlilik', settingsLocal: 'Ayarlar bu cihazda saklanır', clearClose: 'Kapanışta verileri temizle', clearCloseHint: 'Çerezler, önbellek ve oturum verileri', pauseRecording: 'Geçmiş ve yeni kayıtları durdur', pauseRecordingHint: 'Açık site oturumları etkilenmez. Bu mod açılışta kapalıdır.', pausedNotice: 'Geçmiş ve parola kaydı duraklatıldı.', searchEngine: 'Arama motoru', searchEngineHint: 'Arama terimleri seçilen sağlayıcıya gönderilir', language: 'Arayüz dili', theme: 'Tema', darkTheme: 'Koyu', lightTheme: 'Açık', systemTheme: 'Sistem',
    clearLocal: 'Yerel verileri ve yer imlerini sil', clearAll: 'Tüm Verileri Temizle', customEngine: 'Arama motoru ekle', engineName: 'Ad', engineTemplate: 'HTTPS adresi ({query})', add: 'Ekle', remove: 'Sil',
    downloadTitle: 'İndirilenler', clearFinished: 'Tamamlananları temizle', downloading: 'İndiriliyor', completed: 'Tamamlandı', failed: 'Başarısız', noDownloads: 'Henüz indirme yok.',
    welcome: 'Bir adres yazın veya arayın.', focusAddress: 'Adres çubuğuna git', saved: 'Yer imi kaydedildi', importedBookmarks: 'yer imi içe aktarıldı', downloadEmpty: 'İndirilenler temizlendi', startupMode: 'Başlangıçta açılacak sayfa', startWithLauncher: 'Başlatıcı sayfası ile başla', restoreLastTabs: 'Son sekmeler ile başla', restoreLastTabsHint: 'Açık sekmeler ve sıraları kapanışta bu cihazda saklanır', defaultBrowserReady: 'Bagin varsayılan tarayıcınız', makeDefaultBrowser: 'Varsayılan tarayıcı yap',
    bookmarkPageTitle: 'Yer imleri', allBookmarks: 'Tüm yer imleri', newFolder: 'Yeni klasör', uncategorized: 'Sınıflandırılmamış', open: 'Aç', folder: 'Klasör', removeBookmark: 'Yer imini sil', backToPage: 'Sayfaya dön', noSuggestions: 'Eşleşme bulunamadı', fromBookmark: 'Yer imi', fromHistory: 'Geçmiş', sslInfo: 'Bağlantı güvenliği', secureConnection: 'Güvenli bağlantı', certificateSubject: 'Sertifika sahibi', certificateIssuer: 'Veren kuruluş', certificateValid: 'Geçerlilik', certificateFingerprint: 'SHA-256 parmak izi', certificateNames: 'Alan adları', certificateProtocol: 'Bağlantı protokolü', certificateCipher: 'Şifreleme', certificateTrusted: 'Sertifika geçerli ve güvenilir', certificateUntrusted: 'Sertifika doğrulaması başarısız', clipboardCut: 'Kes', clipboardCopy: 'Kopyala', clipboardPaste: 'Yapıştır', selectAll: 'Tümünü seç',
    bookmarksBar: 'Yer imleri çubuğu', barShow: 'Yer imleri çubuğunu göster', barHint: 'Yer imlerini hızlı erişim için buraya ekleyin.', barAlways: 'Her zaman göster', barNewTabOnly: 'Yalnızca yeni sekmede göster', barNever: 'Hiçbir zaman gösterme', barMore: 'Diğerleri', openInNewTab: 'Yeni sekmede aç', openInNewWindow: 'Yeni pencerede aç',
    bookmarkWebsite: 'Ad / Web sitesi', bookmarkAddress: 'Adres', addBookmark: 'Yeni yer imi ekle', exportHtml: 'HTML dışa aktar', addSubfolder: 'Alt klasör ekle', renameFolder: 'Adını değiştir', deleteFolder: 'Klasörü sil', editBookmark: 'Düzenle', moveToFolder: 'Klasöre taşı', bookmarkFolderDeleteHint: 'İçindeki yer imleri ve alt klasörler üst klasöre taşınır.', saveChanges: 'Değişiklikleri kaydet', cancel: 'İptal', folderName: 'Klasör adı', selectFolder: 'Klasör seç', noBookmarksInFolder: 'Bu klasörde yer imi yok.', noSearchResults: 'Eşleşen yer imi bulunamadı.',
    securityWarningTitle: 'Bağlantınız güvenli değil', securityWarningBody: 'Sunucu bağlantıyı kesmiş veya güvenli bağlantı doğrulanamamış olabilir. Bu sayfaya devam ederseniz verileriniz şifrelenmeden gönderilebilir.', securityWarningReason: 'Bağlantı sorunu', certificateWarningTitle: 'Bağlantınız güvenli değil', certificateWarningBody: 'Bu sitenin güvenlik sertifikası doğrulanamadı. Devam ederseniz gönderdiğiniz bilgiler veya oturumunuz başkaları tarafından görülebilir.', retryConnection: 'Yeniden dene', insecureHttpFallback: 'Güvenli olmayan HTTP ile devam et', goBackSafe: 'Geri dön', continueUnsafe: 'Yine de devam et', insecureLabel: 'Güvenli değil', httpRiskBody: 'Bu sayfa HTTPS kullanmıyor. Gönderdiğiniz bilgiler şifrelenmeden iletilebilir ve aynı ağdaki kişilerce görülebilir.', certificateRiskBody: 'Bu site için sertifika doğrulamasını bu sekmede geçtiniz. Bağlantı şifreli olsa da karşı tarafın kimliği doğrulanmış değildir.', closeRiskInfo: 'Kapat',
    setupTitle: 'Bagin’i kişiselleştirin', setupIntro: 'Tercihleriniz yalnızca bu cihazda saklanır. İstediğiniz zaman ayarlardan değiştirebilirsiniz.', defaultBrowserChoice: 'Bagin’ı varsayılan tarayıcı yap', defaultBrowserHint: 'İşletim sisteminin varsayılan uygulama ekranı açılır; son onayı siz verirsiniz.', checkUpdatesChoice: 'Başlangıçta güncellemeleri denetle', checkUpdatesHint: 'Varsayılan olarak açıktır. Güncelleme indirme veya kurulum için onayınız gerekir.', startUsing: 'Bagin’ı kullanmaya başla',
  },
  en: {
    tabs: 'Tabs', newTab: 'New tab', closeTab: 'Close tab', back: 'Back', forward: 'Forward', reload: 'Reload', copyAddress: 'Copy page address', copiedAddress: 'Address copied to clipboard.', credentialSaved: 'Sign-in saved in the password vault.',
    minimizeWindow: 'Minimize', maximizeWindow: 'Maximize', closeWindow: 'Close window',
    historyView: 'History', clearHistory: 'Clear history', searchHistory: 'Search history', noHistory: 'No history entries.', deleteHistory: 'Delete history entry', newWindow: 'New window', printPage: 'Print page',
    about: 'About', donate: 'Donate', privacyPromise: 'Bagin keeps browsing data on your device. It does not use telemetry or cloud sync. Page translation runs on this device; page text is not sent elsewhere. Translation models are bundled with the app.',
    adBlock: 'Hide ads', adBlockOn: 'Ad blocking turned on.', adBlockOff: 'Ad blocking turned off.', reopenClosedTab: 'Reopen closed tab', adBlockHint: 'Blocks known advertising and tracking domains', screenshot: 'Take screenshot', screenshotTab: 'Current tab', screenshotWindow: 'Window', screenshotArea: 'Selected area', screenshotScreen: 'Full page (including scroll)', savePng: 'Save as PNG', copyClipboard: 'Copy to clipboard', closePreview: 'Close', savedScreenshot: 'Screenshot saved.', copiedScreenshot: 'Screenshot copied to clipboard.',
    address: 'Search or enter address', bookmark: 'Bookmark this page', bookmarkAddTip: 'Bookmark this page (Ctrl+D)', bookmarkEditTip: 'Edit bookmark', bookmarks: 'Bookmarks', settings: 'Privacy and settings', downloads: 'Downloads',
    bookmarkCount: 'items', localOnly: 'Stored on this device', save: 'Save', importHtml: 'Import HTML', searchBookmarks: 'Search bookmarks', emptyBookmarks: 'No bookmarks yet.',
    privacy: 'Privacy', settingsLocal: 'Settings are stored on this device', clearClose: 'Clear data on close', clearCloseHint: 'Cookies, cache and session data', pauseRecording: 'Pause history and new saves', pauseRecordingHint: 'Open site sessions stay active. This mode turns off when Bagin closes.', pausedNotice: 'History and password saving are paused.', searchEngine: 'Search engine', searchEngineHint: 'Search terms go to the selected provider', language: 'Interface language', theme: 'Theme', darkTheme: 'Dark', lightTheme: 'Light', systemTheme: 'System',
    clearLocal: 'Clear local data and bookmarks', clearAll: 'Clear all data', customEngine: 'Add search engine', engineName: 'Name', engineTemplate: 'HTTPS URL ({query})', add: 'Add', remove: 'Remove',
    downloadTitle: 'Downloads', clearFinished: 'Clear completed', downloading: 'Downloading', completed: 'Completed', failed: 'Failed', noDownloads: 'No downloads yet.',
    welcome: 'Enter an address or search.', focusAddress: 'Go to address bar', saved: 'Bookmark saved', importedBookmarks: 'bookmarks imported', downloadEmpty: 'Downloads cleared', startupMode: 'Page to open at startup', startWithLauncher: 'Start with launcher page', restoreLastTabs: 'Start with previous tabs', restoreLastTabsHint: 'Open tabs and their order are saved on this device when you close Bagin', defaultBrowserReady: 'Bagin is your default browser', makeDefaultBrowser: 'Make default browser',
    bookmarkPageTitle: 'Bookmarks', allBookmarks: 'All bookmarks', newFolder: 'New folder', uncategorized: 'Unfiled', open: 'Open', folder: 'Folder', removeBookmark: 'Remove bookmark', backToPage: 'Return to page', noSuggestions: 'No matches found', fromBookmark: 'Bookmark', fromHistory: 'History', sslInfo: 'Connection security', secureConnection: 'Secure connection', certificateSubject: 'Certificate subject', certificateIssuer: 'Issued by', certificateValid: 'Validity', certificateFingerprint: 'SHA-256 fingerprint', certificateNames: 'Names', certificateProtocol: 'Connection protocol', certificateCipher: 'Encryption', certificateTrusted: 'Certificate is valid and trusted', certificateUntrusted: 'Certificate validation failed', clipboardCut: 'Cut', clipboardCopy: 'Copy', clipboardPaste: 'Paste', selectAll: 'Select all',
    bookmarksBar: 'Bookmarks bar', barShow: 'Show bookmarks bar', barHint: 'Add bookmarks here for quick access.', barAlways: 'Always show', barNewTabOnly: 'Show only on New Tab', barNever: 'Never show', barMore: 'More', openInNewTab: 'Open in new tab', openInNewWindow: 'Open in new window',
    bookmarkWebsite: 'Name / Website', bookmarkAddress: 'Address', addBookmark: 'Add bookmark', exportHtml: 'Export HTML', addSubfolder: 'Add subfolder', renameFolder: 'Rename', deleteFolder: 'Delete folder', editBookmark: 'Edit', moveToFolder: 'Move to folder', bookmarkFolderDeleteHint: 'Bookmarks and subfolders inside it will move to its parent folder.', saveChanges: 'Save changes', cancel: 'Cancel', folderName: 'Folder name', selectFolder: 'Choose folder', noBookmarksInFolder: 'No bookmarks in this folder.', noSearchResults: 'No matching bookmarks.',
    securityWarningTitle: 'Your connection is not secure', securityWarningBody: 'The server may have closed the connection or the secure connection could not be verified. Continuing may send your data without encryption.', securityWarningReason: 'Connection problem', certificateWarningTitle: 'Your connection is not secure', certificateWarningBody: 'This site’s security certificate could not be verified. If you continue, information you send or your session may be visible to others.', retryConnection: 'Try again', insecureHttpFallback: 'Continue over HTTP (not secure)', goBackSafe: 'Go back', continueUnsafe: 'Continue anyway', insecureLabel: 'Not secure', httpRiskBody: 'This page does not use HTTPS. Information you send may be transmitted without encryption and could be seen by people on the same network.', certificateRiskBody: 'You bypassed certificate verification for this site in this tab. The connection may be encrypted, but the site identity is not verified.', closeRiskInfo: 'Close',
    setupTitle: 'Set up Bagin', setupIntro: 'Your choices stay on this device. You can change them later in Settings.', defaultBrowserChoice: 'Make Bagin the default browser', defaultBrowserHint: 'Your operating system settings will open so you can confirm the default app.', checkUpdatesChoice: 'Check for updates on startup', checkUpdatesHint: 'Enabled by default. Bagin asks before downloading or installing an update.', startUsing: 'Start using Bagin',
  },
} as const;

type TextKey = keyof typeof translations.tr;
const tr = (language: Settings['language'], key: TextKey) => translations[language][key];
const addressDisplay = (value: string) => value.startsWith('bagini://') || value.startsWith('file:') ? '' : value;
const looksLikeAddressInput = (value: string) => !/\s/.test(value) && (/^https?:\/\//i.test(value) || /^www\./i.test(value) || /^[\w-]+(?:\.[\w-]+)+(?:[:/]|$)/.test(value));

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
  const [setupLanguage, setSetupLanguage] = useState<Settings['language']>('tr');
  const [setupTheme, setSetupTheme] = useState<Settings['theme']>('system');
  const [setupClearData, setSetupClearData] = useState(DEFAULT_CLEAR_DATA_ON_CLOSE);
  const [setupAdBlock, setSetupAdBlock] = useState(true);
  const [setupUpdates, setSetupUpdates] = useState(DEFAULT_CHECK_UPDATES_ON_STARTUP);
  const [setupDefaultBrowser, setSetupDefaultBrowser] = useState(false);
  const [setupSearchEngine, setSetupSearchEngine] = useState(DEFAULT_SEARCH_ENGINE);
  const [bookmarks, setBookmarks] = useState<Bookmark[]>([]);
  const [bookmarkFolders, setBookmarkFolders] = useState<BookmarkFolder[]>([]);
  const [bookmarkPage, setBookmarkPage] = useState(false);
  const [bookmarkPageSearch, setBookmarkPageSearch] = useState('');
  const [selectedBookmarkFolder, setSelectedBookmarkFolder] = useState<number | null | 'unfiled'>(null);
  const [expandedBookmarkFolders, setExpandedBookmarkFolders] = useState<Set<number>>(new Set());
  const [bookmarkFolderActionsId, setBookmarkFolderActionsId] = useState<number | null>(null);
  const [bookmarkFolderEditor, setBookmarkFolderEditor] = useState<BookmarkFolderEditor | null>(null);
  const [selectedBookmarkId, setSelectedBookmarkId] = useState<number | null>(null);
  const [bookmarkEditor, setBookmarkEditor] = useState<BookmarkEditor | null>(null);
  const [addressSuggestions, setAddressSuggestions] = useState<AddressSuggestion[]>([]);
  const [addressSuggestionsOpen, setAddressSuggestionsOpen] = useState(false);
  const [selectedSuggestion, setSelectedSuggestion] = useState(-1);
  const [inlineCompletionAllowed, setInlineCompletionAllowed] = useState(false);
  const [addressComposing, setAddressComposing] = useState(false);
  const [engines, setEngines] = useState<SearchEngine[]>([]);
  const [downloads, setDownloads] = useState<DownloadEntry[]>([]);
  const [engineName, setEngineName] = useState('');
  const [engineTemplate, setEngineTemplate] = useState('https://example.com/search?q={query}');
  const [bookmarkSearch, setBookmarkSearch] = useState('');
  const [popover, setPopover] = useState<Popover>(null);
  const [capturePreview, setCapturePreview] = useState<string | null>(null);
  const [downloadsPopoverOpen, setDownloadsPopoverOpen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [downloadBadge, setDownloadBadge] = useState<DownloadBadgeState>(createDownloadBadgeState);
  const [canReopenClosedTab, setCanReopenClosedTab] = useState(false);
  const downloadBadgeLight = deriveDownloadBadgeLight(downloadBadge);
  const downloadUnreadCount = unreadDownloadBadgeCount(downloadBadge);
  const [notice, setNotice] = useState('');
  const [updateBadge, setUpdateBadge] = useState<{ state: 'available' | 'downloading' | 'downloaded'; version?: string; percent?: number } | null>(null);
  const [securityInfoOpen, setSecurityInfoOpen] = useState(false);
  const [sitePermissionPrompt, setSitePermissionPrompt] = useState<SitePermissionPrompt | null>(null);
  const [displaySourcePrompt, setDisplaySourcePrompt] = useState<DisplaySourcePrompt | null>(null);
  const [googleAuthRecovery, setGoogleAuthRecovery] = useState<{ tabId: string; host: string; externalUrl: string } | null>(null);
  const [popupListOpen, setPopupListOpen] = useState(false);
  const [draggingTab, setDraggingTab] = useState<string | null>(null);
  const [refreshAnimationTabId, setRefreshAnimationTabId] = useState<string | null>(null);
  const [tabContextMenu, setTabContextMenu] = useState<{ x: number; y: number } | null>(null);
  const [barBookmarks, setBarBookmarks] = useState<Bookmark[]>([]);
  const [barFolders, setBarFolders] = useState<BookmarkFolder[]>([]);
  const [barMenu, setBarMenu] = useState<{ kind: 'dropdown' | 'overflow'; key: string } | null>(null);
  const [barPanelOpen, setBarPanelOpen] = useState(false);
  const [barCount, setBarCount] = useState<number | null>(null);

  const barItemsRef = useRef<HTMLDivElement>(null);
  const barWidthCache = useRef(new Map<string, number>());
  const topbarRef = useRef<HTMLElement>(null);
  const topBannerRef = useRef<HTMLDivElement>(null);
  const toolbarHeightRef = useRef<number>(90);
  const closeCapturePreview = useCallback(() => {
    setCapturePreview(null);
    void invoke('set_capture_preview', { visible: false }).catch((error) => setNotice(String(error)));
  }, []);
  const inputRef = useRef<HTMLInputElement>(null);
  const addressSuggestionGate = useRef(new AddressSuggestionGate());
  const addressQuerySequence = useRef(new SuggestionQuerySequence());
  const closeSuggestions = useCallback(() => {
    const generation = addressSuggestionGate.current.close();
    setAddressSuggestionsOpen(false);
    setAddressSuggestions([]);
    setSelectedSuggestion(-1);
    setInlineCompletionAllowed(false);
    void invoke('close_address_suggestions', { generation }).catch(() => undefined);
  }, []);
  const addressEditingRef = useRef(false);
  const selectAllOnMouseUpRef = useRef(false);
  const displayedActiveIdRef = useRef<string | null>(null);
  const addressAreaRef = useRef<HTMLDivElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);
  const screenshotButtonRef = useRef<HTMLButtonElement>(null);
  const downloadsButtonRef = useRef<HTMLButtonElement>(null);
  const menuButtonRef = useRef<HTMLButtonElement>(null);
  const bookmarkImportRef = useRef<HTMLInputElement>(null);
  const activeTab = useMemo(() => tabs.find((tab) => tab.id === activeId) ?? null, [tabs, activeId]);
  const selectedSuggestionItem = selectedSuggestion >= 0 ? addressSuggestions[selectedSuggestion] : undefined;
  const previewText = selectedSuggestionItem ? suggestionInputText(selectedSuggestionItem) : null;
  const inlineSuffix = addressSuggestionsOpen && !selectedSuggestionItem
    ? inlineCompletion({ typed: url, suggestions: addressSuggestions, suppressed: !inlineCompletionAllowed, composing: addressComposing })
    : '';
  const addressInputValue = previewText ?? url + inlineSuffix;
  const inlineGhostRef = useRef<HTMLSpanElement>(null);
  const syncInlineGhost = useCallback(() => {
    const ghost = inlineGhostRef.current;
    const input = inputRef.current;
    if (ghost && input) ghost.scrollLeft = input.scrollLeft;
  }, []);
  useLayoutEffect(() => {
    const input = inputRef.current;
    if (!inlineSuffix || !input || document.activeElement !== input) return;
    input.setSelectionRange(url.length, url.length + inlineSuffix.length);
    syncInlineGhost();
  }, [url, inlineSuffix, syncInlineGhost]);
  const seenRefreshSequence = useRef<{ tabId: string; sequence: number } | null>(null);

  useEffect(() => {
    if (!activeTab) {
      seenRefreshSequence.current = null;
      setRefreshAnimationTabId(null);
      return;
    }
    const previous = seenRefreshSequence.current;
    if (previous?.tabId === activeTab.id && (activeTab.refreshSequence ?? 0) > previous.sequence) {
      setRefreshAnimationTabId(activeTab.id);
    } else if (activeTab.loading) {
      setRefreshAnimationTabId(activeTab.id);
    } else if (refreshAnimationTabId !== activeTab.id) {
      setRefreshAnimationTabId(null);
    }
    seenRefreshSequence.current = { tabId: activeTab.id, sequence: activeTab.refreshSequence ?? 0 };
  }, [activeId, activeTab?.id, activeTab?.loading, activeTab?.refreshSequence]);

  useEffect(() => {
    let disposed = false;
    let stops: UnlistenFn[] = [];
    void Promise.all([
      listen<SitePermissionPrompt | null>('site-permission-prompt', ({ payload }) => setSitePermissionPrompt(payload)),
      listen<DisplaySourcePrompt | null>('display-source-prompt', ({ payload }) => setDisplaySourcePrompt(payload)),
      listen<{ tabId: string; host: string; externalUrl: string } | null>('google-auth-recovery', ({ payload }) => setGoogleAuthRecovery(payload)),
    ]).then((listeners) => { if (disposed) listeners.forEach((stop) => stop()); else stops = listeners; }).catch(() => undefined);
    return () => { disposed = true; stops.forEach((stop) => stop()); };
  }, []);

  useEffect(() => {
    if (!sitePermissionPrompt && !displaySourcePrompt) return;
    const dialog = document.querySelector<HTMLElement>('.site-permission-prompt');
    dialog?.querySelector<HTMLElement>('button')?.focus();
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        if (sitePermissionPrompt) void invoke('respond_site_permission_prompt', { id: sitePermissionPrompt.id, choice: 'dismiss' });
        if (displaySourcePrompt) void invoke('respond_display_source', { id: displaySourcePrompt.id, index: -1 });
      } else if (event.key === 'Tab' && dialog) {
        const buttons = [...dialog.querySelectorAll<HTMLElement>('button:not(:disabled)')];
        if (!buttons.length) return;
        const first = buttons[0]; const last = buttons.at(-1)!;
        if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
        else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [sitePermissionPrompt, displaySourcePrompt]);

  const applySnapshot = useCallback((snapshot: TabSnapshot) => {
    setTabs(snapshot.tabs);
    setActiveId(snapshot.activeId);
    if (typeof snapshot.canReopenClosedTab === 'boolean') setCanReopenClosedTab(snapshot.canReopenClosedTab);
  }, []);

  const refreshTabs = useCallback(async () => {
    const snapshot = await invoke<TabSnapshot>('list_tabs');
    applySnapshot(snapshot);
  }, [applySnapshot]);

  const refreshBar = useCallback(async () => {
    try {
      const [items, folders] = await Promise.all([bookmarkInvoke<Bookmark[]>('list', ''), bookmarkInvoke<BookmarkFolder[]>('folders')]);
      setBarBookmarks(items);
      setBarFolders(folders);
    } catch { /* bar stays with last known data */ }
  }, []);

  const refreshBookmarks = useCallback(async (search = '') => {
    const result = await bookmarkInvoke<Bookmark[]>('list', search);
    setBookmarks(result);
    void refreshBar();
  }, [refreshBar]);
  const refreshBookmarkFolders = useCallback(async () => {
    setBookmarkFolders(await bookmarkInvoke<BookmarkFolder[]>('folders'));
  }, []);

  const refreshEngines = useCallback(async () => {
    const available = await invoke<SearchEngine[]>('list_search_engines');
    setEngines(available);
    return available;
  }, []);
  const refreshDownloads = useCallback(async () => {
    const entries = await invoke<DownloadEntry[]>('list_downloads');
    setDownloads(entries);
    setDownloadBadge((current) => syncDownloadsSnapshot(current, entries));
    return entries;
  }, []);

  useEffect(() => {
    let disposed = false;
    let unlisten: UnlistenFn | undefined;
    let unlistenNewTab: UnlistenFn | undefined;
    let unlistenDownloads: UnlistenFn | undefined;
    let unlistenDownloadChanged: UnlistenFn | undefined;
    let unlistenOpenHistory: UnlistenFn | undefined;
    let unlistenAddressFocus: UnlistenFn | undefined;
    let unlistenPanelOpened: UnlistenFn | undefined;
    let unlistenPanelClosed: UnlistenFn | undefined;
    void Promise.all([
      invoke<Settings>('get_settings'),
      invoke<SearchEngine[]>('list_search_engines'),
      invoke<DownloadEntry[]>('list_downloads'),
      listen<TabSnapshot>('tabs-changed', (event) => applySnapshot(event.payload)),
      listen<string>('open-link-new-tab', (event) => {
        void invoke<Tab>('create_tab', { input: event.payload })
          .then(() => refreshTabs())
          .catch((error) => setNotice(String(error)));
      }),
      listen<DownloadEntry[]>('downloads-changed', (event) => {
        setDownloads(event.payload);
        setDownloadBadge((current) => syncDownloadsSnapshot(current, event.payload));
      }),
      listen<DownloadEntry & { started?: boolean }>('download-changed', (event) => {
        setDownloads((current) => [event.payload, ...current.filter((item) => item.id !== event.payload.id)]);
        setDownloadBadge((current) => applyDownloadEvent(current, event.payload));
      }),
      listen<{ mode: string }>('panel-opened', (event) => {
        if (event.payload.mode === 'downloads') {
          setDownloadsPopoverOpen(true);
          setDownloadBadge((current) => acknowledgeDownloadBadge(current));
        }
        setMenuOpen(event.payload.mode === 'menu');
      }),
      listen<null>('panel-closed', () => { setDownloadsPopoverOpen(false); setMenuOpen(false); setBarMenu(null); setBarPanelOpen(false); void refreshBar(); }),
      listen<{ id: number; title: string; url: string; folderId: number | null }>('bookmark-edit-request', (event) => {
        openBookmarkEditor({ id: event.payload.id, title: event.payload.title, url: event.payload.url, folderId: event.payload.folderId });
      }),
      listen<null>('open-history', () => { void invoke('open_history'); }),
      listen<{ select: boolean }>('focus-address-bar', (event) => {
        requestAnimationFrame(() => {
          inputRef.current?.focus();
          if (event.payload.select) inputRef.current?.select();
        });
      }),
    ]).then(async ([loadedSettings, loadedEngines, loadedDownloads, stop, stopNewTab, stopDownloads, stopDownloadChanged, stopOpenHistory, stopAddressFocus, stopPanelOpened, stopPanelClosed]) => {
      if (disposed) {
        stop();
        stopNewTab();
        stopDownloads();
        stopDownloadChanged();
        stopOpenHistory();
        stopAddressFocus();
        stopPanelOpened();
        stopPanelClosed();
        return;
      }
      unlisten = stop;
      unlistenNewTab = stopNewTab;
      unlistenDownloads = stopDownloads;
      unlistenDownloadChanged = stopDownloadChanged;
      unlistenOpenHistory = stopOpenHistory;
      unlistenAddressFocus = stopAddressFocus;
      unlistenPanelOpened = stopPanelOpened;
      unlistenPanelClosed = stopPanelClosed;
      // Read one atomic tab/active-warning snapshot only after subscriptions
      // are ready, so a failure during startup cannot be missed between the
      // initial list request and event listener installation.
      const snapshot = await invoke<TabSnapshot>('list_tabs');
      if (disposed) return;
      applySnapshot(snapshot);
      const startupTab = snapshot.tabs.find((tab) => tab.id === snapshot.activeId);
      if (startupTab?.url === 'bagini://newtab') requestAnimationFrame(() => inputRef.current?.focus());
      setSettings(loadedSettings);
      setSettingsLoaded(true);
      setSetupSearchEngine(loadedSettings.searchEngine);
      setEngines(loadedEngines);
      setDownloads(loadedDownloads);
      setDownloadBadge((current) => syncDownloadsSnapshot(current, loadedDownloads));
    }).catch((error) => setNotice(String(error)));
    return () => {
      disposed = true;
      unlisten?.();
      unlistenNewTab?.();
      unlistenDownloads?.();
      unlistenDownloadChanged?.();
      unlistenOpenHistory?.();
      unlistenAddressFocus?.();
      unlistenPanelOpened?.();
      unlistenPanelClosed?.();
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
    let stop: UnlistenFn | undefined;
    void listen<{ message: string }>('translation-ui-error', (event) => {
      setNotice(event.payload.message);
    }).then((unlisten) => { stop = unlisten; }).catch(() => undefined);
    return () => stop?.();
  }, []);

  useEffect(() => {
    let stop: UnlistenFn | undefined;
    void listen<{ message: string }>('geolocation-notice', (event) => {
      setNotice(event.payload.message);
    }).then((unlisten) => { stop = unlisten; }).catch(() => undefined);
    return () => stop?.();
  }, []);

  useEffect(() => {
    let stop: UnlistenFn | undefined;
    void listen<{ message: string }>('browser-notice', (event) => {
      setNotice(event.payload.message);
    }).then((unlisten) => { stop = unlisten; }).catch(() => undefined);
    return () => stop?.();
  }, []);

  useEffect(() => {
    const handleOnline = () => { void invoke('network_online').catch(() => undefined); };
    window.addEventListener('online', handleOnline);
    return () => window.removeEventListener('online', handleOnline);
  }, []);


  useEffect(() => {
    let stops: UnlistenFn[] = [];
    void Promise.all([
      listen<Settings>('settings-changed', (event) => setSettings(event.payload)),
      listen<{ generation?: number } | null>('address-suggestions-closed', (event) => {
        const closedGeneration = Number(event.payload?.generation);
        if (Number.isSafeInteger(closedGeneration) && closedGeneration < addressSuggestionGate.current.currentGeneration()) return;
        addressSuggestionGate.current.close();
        setAddressSuggestionsOpen(false);
        setAddressSuggestions([]);
        setSelectedSuggestion(-1);
        setInlineCompletionAllowed(false);
      }),
      listen<string>('screenshot-preview', (event) => {
        setCapturePreview(event.payload);
      }),
      listen<{ state: string; version?: string; percent?: number; message?: string }>('update-status', (event) => {
        const u = event.payload;
        if (u.state === 'available') {
          setUpdateBadge({ state: 'available', version: u.version });
        } else if (u.state === 'downloaded') {
          setUpdateBadge({ state: 'downloaded', version: u.version });
        } else if (u.state === 'downloading') {
          const percent = Math.max(0, Math.min(100, Math.round(Number(u.percent) || 0)));
          setUpdateBadge({ state: 'downloading', version: u.version, percent });
        } else if (u.state === 'current') {
          setUpdateBadge(null);
          setNotice(settings.language === 'tr' ? 'Bagin güncel.' : 'Bagin is up to date.');
        } else if (u.state === 'error') {
          setUpdateBadge(null);
          setNotice(`${settings.language === 'tr' ? 'Güncelleme denetlenemedi' : 'Update check failed'}: ${u.message}`);
        }
      }),
    ]).then((items) => { stops = items; });
    return () => stops.forEach((stop) => stop());
  }, [settings.language]);

  useEffect(() => {
    if (!addressSuggestionsOpen) return;
    const query = url.trim();
    if (closesSuggestionList('input', { value: query })) { closeSuggestions(); return; }
    const sequence = addressQuerySequence.current;
    const queryId = sequence.next();
    const generation = addressSuggestionGate.current.currentGeneration();
    const isCurrent = () => sequence.isCurrent(queryId) && addressSuggestionGate.current.accepts(generation);
    void invoke<AddressSuggestion[]>('suggest_addresses', { query }).then((items) => {
      if (isCurrent()) setAddressSuggestions((current) => applyLocalSuggestions(query, items, current));
    }).catch(() => undefined);
    if (looksLikeAddressInput(query)) return;
    const controller = new AbortController();
    let requested = false;
    const timer = window.setTimeout(() => {
      requested = true;
      void invoke<AddressSuggestion[]>('search_suggestions', { query, requestId: queryId }).then((remoteItems) => {
        if (controller.signal.aborted || !isCurrent()) return;
        setAddressSuggestions((current) => applyRemoteSuggestions(current, remoteItems));
      }).catch(() => undefined);
    }, SEARCH_SUGGESTION_DEBOUNCE_MS);
    controller.signal.addEventListener('abort', () => {
      window.clearTimeout(timer);
      if (requested) void invoke('cancel_search_suggestions', { requestId: queryId }).catch(() => undefined);
    });
    return () => controller.abort();
  }, [url, addressSuggestionsOpen, settings.searchEngine, closeSuggestions]);

  useEffect(() => {
    if (!addressSuggestionsOpen) {
      return;
    }
    const updateNativeSuggestions = () => {
      if (!addressSuggestionGate.current.isOpen()) return;
      const rect = addressAreaRef.current?.getBoundingClientRect();
      if (!rect || addressSuggestions.length === 0) return;
      void invoke('show_address_suggestions', {
        items: addressSuggestions,
        generation: addressSuggestionGate.current.currentGeneration(),
        selected: selectedSuggestion,
        anchor: { left: rect.left, bottom: rect.bottom, width: rect.width },
        theme: settings.theme,
      }).catch((error) => setNotice(String(error)));
    };
    updateNativeSuggestions();
    window.addEventListener('resize', updateNativeSuggestions);
    window.addEventListener('scroll', updateNativeSuggestions, true);
    return () => {
      window.removeEventListener('resize', updateNativeSuggestions);
      window.removeEventListener('scroll', updateNativeSuggestions, true);
    };
  }, [addressSuggestionsOpen, addressSuggestions, selectedSuggestion, settings.theme, closeSuggestions]);

  useEffect(() => {
    const root = document.documentElement;
    const media = window.matchMedia('(prefers-color-scheme: light)');
    const apply = () => {
      root.dataset.theme = settings.theme;
      const resolved = settings.theme === 'system' ? (media.matches ? 'light' : 'dark') : settings.theme;
      root.dataset.colorMode = resolved;
      root.style.colorScheme = resolved;
    };
    apply();
    if (settings.theme === 'system') media.addEventListener('change', apply);
    return () => media.removeEventListener('change', apply);
  }, [settings.theme]);

  useEffect(() => {
    const firstRun = settingsLoaded && !settings.setupComplete;
    void invoke('set_browser_content_visible', { visible: !bookmarkPage && !firstRun && !securityInfoOpen && !popupListOpen && !bookmarkEditor }).catch(() => setNotice(tr(settings.language, 'securityWarningTitle')));
    const activeChanged = displayedActiveIdRef.current !== activeId;
    displayedActiveIdRef.current = activeId;
    if (bookmarkPage) {
      setUrl('bagini://bookmarks');
      void Promise.all([refreshBookmarks(bookmarkPageSearch), refreshBookmarkFolders()]).catch((error) => setNotice(String(error)));
    } else if (activeTab && (activeChanged || !addressEditingRef.current)) setUrl(activeTab.url.startsWith('bagini://settings') ? activeTab.url : addressDisplay(activeTab.url));
    else if (!activeTab && !addressEditingRef.current) setUrl('');
  }, [bookmarkPage, activeId, activeTab?.url, settingsLoaded, settings.setupComplete, securityInfoOpen, popupListOpen, bookmarkEditor, settings.language]);

  useEffect(() => {
    setBookmarkPage(activeTab?.url === 'bagini://bookmarks');
  }, [activeId, activeTab?.url]);

  useEffect(() => {
    if (!settingsLoaded) return;
    setSetupLanguage(settings.language);
    setSetupTheme(settings.theme);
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
      if (event.key === 'Escape') {
        setPopover(null);
        closeSuggestions();
        if (capturePreview) closeCapturePreview();
      } else if ((event.ctrlKey || event.metaKey) && event.shiftKey && event.key.toLowerCase() === 't') {
        event.preventDefault();
        void invoke('reopen_closed_tab').catch((error) => setNotice(String(error)));
      } else if ((event.ctrlKey || event.metaKey) && !event.shiftKey && event.key.toLowerCase() === 's') {
        event.preventDefault();
        void invoke('save_page').catch((error) => setNotice(String(error)));
      } else if ((event.ctrlKey || event.metaKey) && !event.shiftKey && event.key.toLowerCase() === 'p') {
        event.preventDefault();
        void invoke('print_tab').catch((error) => setNotice(String(error)));
      } else if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'n') {
        event.preventDefault();
        void invoke('open_new_window').catch((error) => setNotice(String(error)));
      } else if ((event.ctrlKey || event.metaKey) && event.shiftKey && event.key.toLowerCase() === 'b') {
        event.preventDefault();
        const visibleNow = bookmarkBarVisible(bookmarkBarMode(settings.bookmarkBarMode), bookmarkBarPageKind(activeTab?.url));
        void invoke<Settings>('update_settings', { bookmarkBarMode: visibleNow ? 'never' : 'always' })
          .then(setSettings)
          .catch((error) => setNotice(String(error)));
      }
    };
    const onWheel = (event: WheelEvent) => {
      if (!event.ctrlKey && !event.metaKey) return;
      event.preventDefault();
      if (event.deltaY !== 0) void invoke('adjust_page_zoom', { direction: event.deltaY < 0 ? 1 : -1 }).catch((error) => setNotice(String(error)));
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('wheel', onWheel, { passive: false });
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('wheel', onWheel);
    };
  }, [popover, activeId, activeTab?.url, settings.bookmarkBarMode, capturePreview, closeCapturePreview, refreshTabs, closeSuggestions]);

  const run = async (work: () => Promise<void>) => {
    try {
      await work();
    } catch (error) {
      const message = typeof error === 'string' ? error : String(error);
      const isBrowserTransportError = /ERR_(?:CONNECTION|SSL|CERT)|ERR_TUNNEL_CONNECTION_FAILED|Error invoking remote method ['"]bagini:invoke/i.test(message);
      setNotice(isBrowserTransportError ? tr(settings.language, 'securityWarningTitle') : message);
    }
  };

  const navigate = (event: FormEvent, value = url) => {
    event.preventDefault();
    closeSuggestions();
    const input = value.trim();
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
    requestAnimationFrame(() => { inputRef.current?.focus(); inputRef.current?.select(); });
  });

  const openHistory = () => void run(async () => {
    await invoke('open_history');
    setPopover(null);
  });

  const openAbout = () => void run(async () => {
    await invoke('open_about');
    setPopover(null);
  });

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

  useEffect(() => {
    if (!tabContextMenu) return;
    const dismiss = () => setTabContextMenu(null);
    const keydown = (event: KeyboardEvent) => { if (event.key === 'Escape') dismiss(); };
    window.addEventListener('pointerdown', dismiss);
    window.addEventListener('keydown', keydown);
    return () => { window.removeEventListener('pointerdown', dismiss); window.removeEventListener('keydown', keydown); };
  }, [tabContextMenu]);

  const activateTab = (id: string) => void run(async () => {
    closeSuggestions();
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

  const canGoBack = Boolean(activeTab && !bookmarkPage && activeTab.canGoBack);
  const canGoForward = Boolean(activeTab && !bookmarkPage && activeTab.canGoForward);

  const navigateAction = (command: 'go_back' | 'go_forward' | 'reload_tab') => {
    if (!activeId) return;
    if (command === 'go_back' && !canGoBack) return;
    if (command === 'go_forward' && !canGoForward) return;
    void run(() => invoke(command, { id: activeId }).then(() => undefined));
  };

  const startPageTranslation = () => {
    void run(() => invoke('start_page_translation').then(() => undefined));
  };

  const openPopover = (target: Exclude<Popover, null>) => {
    setPopover((current) => current === target ? null : target);
    // WebContentsView sits above the app renderer. Keep renderer popovers limited
    // to the bookmarks page, where the native browser view is hidden.
    void invoke('close_panel').catch(() => undefined);
    if (target === 'bookmarks') void refreshBookmarks(bookmarkSearch).catch((error) => setNotice(String(error)));
  };

  const openScreenshotPanel = () => {
    setPopover(null);
    const rect = screenshotButtonRef.current?.getBoundingClientRect();
    void invoke('open_panel', {
      mode: 'screenshots',
      anchor: rect ? { left: rect.left, bottom: rect.bottom, width: rect.width } : { left: 0, bottom: 80, width: 32 },
    }).catch((error) => setNotice(String(error)));
  };

  const openDownloadsPanel = () => {
    setPopover(null);
    if (downloadsPopoverOpen) {
      setDownloadsPopoverOpen(false);
      void invoke('close_panel').catch((error) => setNotice(String(error)));
      return;
    }
    setDownloadsPopoverOpen(true);
    setDownloadBadge((current) => acknowledgeDownloadBadge(current));
    const rect = downloadsButtonRef.current?.getBoundingClientRect();
    void invoke('open_panel', {
      mode: 'downloads',
      notification: true,
      anchor: rect ? { left: rect.left, bottom: rect.bottom, width: rect.width } : { left: 0, bottom: 90, width: 32 },
    }).catch((error) => { setDownloadsPopoverOpen(false); setNotice(String(error)); });
  };

  const openMoreMenu = () => {
    if (menuOpen) {
      void invoke('close_panel').catch((error) => setNotice(String(error)));
      return;
    }
    const anchor = menuButtonRef.current?.getBoundingClientRect();
    void invoke('open_panel', { mode: 'menu', anchor: anchor ? { left: anchor.left, bottom: anchor.bottom, width: anchor.width } : { left: 0, bottom: 90, width: 36 } })
      .catch((error) => setNotice(String(error)));
  };

  const openBookmarksPage = () => void run(async () => {
    setPopover(null);
    setBookmarkPageSearch('');
    setSelectedBookmarkFolder(null);
    setBookmarkPage(true);
    await invoke('open_bookmarks_tab');
    await refreshTabs();
  });

  const openBookmarkUrl = (target: string) => void run(async () => {
    if (activeId) await invoke('navigate_tab', { id: activeId, input: target });
    else await invoke<Tab>('create_tab', { input: target });
    setBookmarkPage(false);
    setPopover(null);
    await refreshTabs();
  });

  const createBookmarkFolder = (parentId: number | null = typeof selectedBookmarkFolder === 'number' ? selectedBookmarkFolder : null) => {
    setBookmarkFolderEditor({ mode: 'create', parentId, value: '' });
    setBookmarkFolderActionsId(null);
  };

  const renameBookmarkFolder = (folder: BookmarkFolder) => {
    setBookmarkFolderEditor({ mode: 'rename', folderId: folder.id, value: folder.name });
    setBookmarkFolderActionsId(null);
  };

  const saveBookmarkFolderEditor = () => {
    if (!bookmarkFolderEditor?.value.trim()) return;
    const editor = bookmarkFolderEditor;
    void run(async () => {
      if (editor.mode === 'create') {
        const id = await bookmarkInvoke<number | null>('createFolder', editor.value.trim(), editor.parentId);
        await refreshBookmarkFolders();
        if (id !== null) {
          setSelectedBookmarkFolder(id);
          setExpandedBookmarkFolders((current) => {
            const next = new Set(current);
            if (editor.parentId !== null) next.add(editor.parentId);
            next.add(id);
            return next;
          });
        }
      } else {
        await bookmarkInvoke('renameFolder', editor.folderId, editor.value.trim());
        await Promise.all([refreshBookmarkFolders(), refreshBookmarks(bookmarkPageSearch)]);
      }
      setBookmarkFolderEditor(null);
    });
  };

  const deleteBookmarkFolder = (folder: BookmarkFolder) => {
    void run(async () => {
      await bookmarkInvoke('deleteFolder', folder.id);
      if (selectedBookmarkFolder === folder.id) setSelectedBookmarkFolder(folder.parentId ?? null);
      await Promise.all([refreshBookmarkFolders(), refreshBookmarks(bookmarkPageSearch)]);
      setBookmarkFolderActionsId(null);
    });
  };

  const cancelBookmarkFolderEditor = () => setBookmarkFolderEditor(null);
  const folderBreadcrumbs = (() => {
    if (typeof selectedBookmarkFolder !== 'number') return [] as BookmarkFolder[];
    const path: BookmarkFolder[] = [];
    let current = bookmarkFolders.find((folder) => folder.id === selectedBookmarkFolder);
    while (current) {
      path.unshift(current);
      current = current.parentId === null ? undefined : bookmarkFolders.find((folder) => folder.id === current?.parentId);
    }
    return path;
  })();
  const goToParentBookmarkFolder = () => {
    if (typeof selectedBookmarkFolder !== 'number') return;
    const parentId = bookmarkFolders.find((folder) => folder.id === selectedBookmarkFolder)?.parentId;
    setSelectedBookmarkFolder(parentId ?? null);
  };

  const openBookmarkEditor = (bookmark?: Pick<Bookmark, 'id' | 'title' | 'url' | 'folderId'>) => {
    const currentUrl = activeTab && /^https?:\/\//i.test(activeTab.url) ? activeTab.url : '';
    setBookmarkEditor(bookmark
      ? { id: bookmark.id, title: bookmark.title, url: bookmark.url, folderId: bookmark.folderId }
      : { id: null, title: currentUrl ? displayTitle(activeTab!) : '', url: currentUrl, folderId: typeof selectedBookmarkFolder === 'number' ? selectedBookmarkFolder : null });
  };

  const saveBookmarkEditor = () => void run(async () => {
    if (!bookmarkEditor || !bookmarkEditor.title.trim() || !bookmarkEditor.url.trim()) return;
    const targetUrl = /^https?:\/\//i.test(bookmarkEditor.url.trim()) ? bookmarkEditor.url.trim() : `https://${bookmarkEditor.url.trim()}`;
    if (bookmarkEditor.id === null) await bookmarkInvoke('add', bookmarkEditor.title.trim(), targetUrl, bookmarkEditor.folderId);
    else await bookmarkInvoke('update', bookmarkEditor.id, bookmarkEditor.title.trim(), targetUrl, bookmarkEditor.folderId);
    setBookmarkEditor(null);
    await Promise.all([refreshBookmarks(bookmarkPageSearch), refreshBookmarkFolders()]);
  });

  const openBookmarkInNewTab = (target: string) => void run(async () => {
    closeSuggestions();
    await invoke('create_tab', { input: target });
    setBookmarkPage(false);
    setPopover(null);
    await refreshTabs();
  });

  const openSiteInfo = () => {
    const rect = addressAreaRef.current?.querySelector<HTMLElement>('.address-security')?.getBoundingClientRect();
    void invoke('open_panel', {
      mode: 'site-info',
      anchor: rect ? { left: rect.left, bottom: rect.bottom, width: rect.width } : { left: 0, bottom: 80, width: 32 },
    }).catch((error) => setNotice(String(error)));
  };

  const openAddressBookmarkEditor = () => {
    if (!activeTab?.bookmarkable) return;
    const rect = addressAreaRef.current?.querySelector<HTMLElement>('.address-bookmark')?.getBoundingClientRect();
    void invoke('open_active_bookmark_editor', {
      anchor: rect ? { left: rect.left, bottom: rect.bottom, width: rect.width } : { left: 0, bottom: 80, width: 32 },
    }).catch((error) => setNotice(String(error)));
  };

  const acceptAddressText = (value: string) => {
    setUrl(value);
    setSelectedSuggestion(-1);
    setInlineCompletionAllowed(false);
    window.requestAnimationFrame(() => {
      const input = inputRef.current;
      if (input && document.activeElement === input) input.setSelectionRange(input.value.length, input.value.length);
    });
  };

  const chooseSuggestion = (item: AddressSuggestion) => {
    closeSuggestions();
    void openBookmarkUrl(item.url);
  };

  const finishFirstRun = () => void run(async () => {
    const next = await invoke<Settings>('update_settings', {
      language: setupLanguage,
      theme: setupTheme,
      clearDataOnClose: setupClearData,
      adBlockEnabled: setupAdBlock,
      checkUpdatesOnStartup: setupUpdates,
      searchEngine: setupSearchEngine,
      setupComplete: true,
    });
    setSettings(next);
    setSettingsLoaded(true);
    if (setupDefaultBrowser) await invoke<boolean>('set_default_browser');
  });

  const filteredPageBookmarks = bookmarks.filter((item) =>
    (selectedBookmarkFolder === null || (selectedBookmarkFolder === 'unfiled' ? item.folderId === null : item.folderId === selectedBookmarkFolder)) &&
    (!bookmarkPageSearch || `${item.title} ${item.url} ${item.folder ?? ''}`.toLowerCase().includes(bookmarkPageSearch.toLowerCase())));
  const bookmarkFoldersByParent = new Map<number | null, BookmarkFolder[]>();
  for (const folder of bookmarkFolders) bookmarkFoldersByParent.set(folder.parentId, [...(bookmarkFoldersByParent.get(folder.parentId) ?? []), folder]);
  const folderPathLabel = (folderId: number | null) => {
    if (folderId === null) return tr(settings.language, 'uncategorized');
    const names: string[] = [];
    let current = bookmarkFolders.find((folder) => folder.id === folderId);
    while (current) {
      names.unshift(current.name);
      current = current.parentId === null ? undefined : bookmarkFolders.find((folder) => folder.id === current?.parentId);
    }
    return names.join(' / ');
  };
  const directFolders = bookmarkPageSearch.trim() ? [] : selectedBookmarkFolder === null
    ? bookmarkFoldersByParent.get(null) ?? []
    : typeof selectedBookmarkFolder === 'number' ? bookmarkFoldersByParent.get(selectedBookmarkFolder) ?? [] : [];
  const directPageBookmarks = bookmarkPageSearch.trim() || selectedBookmarkFolder === null
    ? filteredPageBookmarks
    : selectedBookmarkFolder === 'unfiled' ? filteredPageBookmarks : filteredPageBookmarks.filter((bookmark) => bookmark.folderId === selectedBookmarkFolder);

  const toggleBookmarkFolder = (id: number) => setExpandedBookmarkFolders((current) => {
    const next = new Set(current);
    if (next.has(id)) next.delete(id); else next.add(id);
    return next;
  });

  const moveBookmarkToFolder = (id: number, folderId: number | null, position?: number) => void run(async () => {
    await bookmarkInvoke('move', id, folderId, position);
    await Promise.all([refreshBookmarks(bookmarkPageSearch), refreshBookmarkFolders()]);
  });

  const exportBookmarksHtml = () => void run(async () => {
    await bookmarkInvoke('exportHtml');
  });

  const bookmarkFavicon = (url: string) => {
    try {
      const origin = new URL(url).origin;
      return tabs.find((tab) => {
        try { return new URL(tab.url).origin === origin && tab.favicon; } catch { return false; }
      })?.favicon;
    } catch { return undefined; }
  };

  const barRootId = barFolders.find((folder) => folder.parentId === null && folder.name === 'Yer işaretleri çubuğu')?.id ?? null;
  const barItems = useMemo(() => bookmarkBarItems(barFolders, barBookmarks), [barFolders, barBookmarks]);
  const barItemKey = (item: BarItem) => item.kind === 'other' ? 'other' : `${item.kind}-${item.id}`;
  const barPageKind = bookmarkBarPageKind(activeTab?.url);
  const barShown = bookmarkBarVisible(bookmarkBarMode(settings.bookmarkBarMode), barPageKind);
  const shownBarItems = barCount === null ? barItems : barItems.slice(0, barCount);
  const barOverflow = barCount === null ? [] : barItems.slice(barCount);

  const prevBarItemsRef = useRef<BarItem[]>([]);
  useLayoutEffect(() => {
    if (prevBarItemsRef.current !== barItems) {
      prevBarItemsRef.current = barItems;
      setBarCount(null);
      barWidthCache.current.clear();
    }
    if (!barShown) { setBarCount(null); return; }
    const itemsEl = barItemsRef.current;
    if (!itemsEl) return;
    const compute = () => {
      const available = itemsEl.clientWidth;
      if (!available) return;
      itemsEl.querySelectorAll<HTMLElement>('[data-bar-key]').forEach((el) => {
        if (el.dataset.barKey) barWidthCache.current.set(el.dataset.barKey, el.offsetWidth);
      });
      const widths = barItems.map((item) => {
        const key = barItemKey(item);
        const cached = barWidthCache.current.get(key);
        if (cached !== undefined) return cached;
        const title = item.kind === 'bookmark' ? item.title : item.kind === 'folder' ? item.name : OTHER_BOOKMARKS_LABEL;
        return estimateBarItemWidth(title, item.kind === 'other' ? 'other' : item.kind);
      });
      const { visible } = layoutBookmarkBar(barItems, widths, available, 36);
      setBarCount(visible.length);
    };
    if (barCount === null) compute();
    const observer = new ResizeObserver(compute);
    observer.observe(itemsEl);
    return () => observer.disconnect();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [barItems, barShown, barCount === null]);

  const syncPanelHeight = useCallback(() => {
    const bannerHeight = Math.round(topBannerRef.current?.getBoundingClientRect().height ?? 0);
    void invoke('set_panel_height', { height: toolbarHeightRef.current + bannerHeight }).catch(() => undefined);
  }, []);

  useEffect(() => {
    const el = topbarRef.current;
    if (!el) return;
    const report = () => {
      const height = Math.round(el.getBoundingClientRect().height);
      toolbarHeightRef.current = height;
      document.documentElement.style.setProperty('--toolbar-height', `${height}px`);
      void invoke('set_toolbar_height', { height }).catch(() => undefined);
      syncPanelHeight();
    };
    report();
    const observer = new ResizeObserver(report);
    observer.observe(el);
    return () => observer.disconnect();
  }, [syncPanelHeight]);

  useEffect(() => {
    const el = topBannerRef.current;
    syncPanelHeight();
    if (!el) return;
    const observer = new ResizeObserver(syncPanelHeight);
    observer.observe(el);
    return () => observer.disconnect();
  }, [sitePermissionPrompt, displaySourcePrompt, googleAuthRecovery, notice, syncPanelHeight]);

  useEffect(() => {
    void refreshBar();
    const onFocus = () => void refreshBar();
    window.addEventListener('focus', onFocus);
    return () => window.removeEventListener('focus', onFocus);
  }, [refreshBar]);

  const openBarUrl = (target: string, event?: { ctrlKey?: boolean; metaKey?: boolean; button?: number }) => {
    setBarMenu(null);
    if (event && (event.ctrlKey || event.metaKey || event.button === 1)) { openBookmarkInNewTab(target); return; }
    openBookmarkUrl(target);
  };

  const barLeafFavicon = (url: string) => bookmarkFavicon(url);

  const barDropdownLeaves = (item: BarItem): { id: number; title: string; url: string }[] =>
    item.kind === 'bookmark' ? [{ id: item.id, title: item.title, url: item.url }]
      : item.kind === 'folder' ? item.leaves
        : item.leaves;

  type BarPanelLeaf = { id: number; title: string; url: string; icon: string | null; showUrl: boolean };
  const barPanelLeaf = (leaf: { id: number; title: string; url: string }, showUrl: boolean): BarPanelLeaf =>
    ({ id: leaf.id, title: leaf.title, url: leaf.url, icon: bookmarkFavicon(leaf.url) ?? null, showUrl });

  const openBarPanel = (mode: 'bar-context' | 'bar-dropdown' | 'bar-overflow', anchor: { left: number; bottom: number; width: number; place?: 'below' | 'above' }, size: { width: number; height: number }, payload: Record<string, unknown>) => {
    setBarPanelOpen(true);
    void invoke('open_panel', { mode, anchor, width: size.width, height: size.height, data: JSON.stringify(payload) })
      .catch((error) => { setBarPanelOpen(false); setNotice(String(error)); });
  };

  const barMenuAnchor = (x: number, y: number, width: number, height: number, below: boolean) => ({
    left: x, width,
    bottom: below ? y : y - height - 8,
    place: below ? 'below' as const : 'above' as const,
  });

  const openBarContextPanel = (clientX: number, clientY: number, item: BarItem | null) => {
    const payloadItem = item?.kind === 'bookmark'
      ? { kind: 'bookmark', id: item.id, title: item.title, url: item.url, folderId: item.folderId }
      : item ? { kind: item.kind } : null;
    const rows = (item?.kind === 'bookmark' ? 5 : 0) + 5;
    const width = 250;
    const height = rows * 33 + 16;
    const below = clientY + height <= window.innerHeight - 8;
    openBarPanel('bar-context', barMenuAnchor(clientX, clientY, width, height, below), { width, height },
      { t: 'context', item: payloadItem, mode: bookmarkBarMode(settings.bookmarkBarMode), visible: barShown });
  };

  const openBarListPanel = (kind: 'dropdown' | 'overflow', key: string, rect: { left: number; right: number; top: number; bottom: number }, leaves: BarPanelLeaf[], title: string | null) => {
    const width = 300;
    const height = (title ? 34 : 0) + Math.max(1, leaves.length) * 36 + 14;
    const below = kind === 'overflow' ? true : rect.bottom + height <= window.innerHeight - 8;
    const x = kind === 'overflow' ? Math.max(8, rect.right - width) : Math.max(8, rect.left);
    const barBottom = document.querySelector('.bookmark-bar-row')?.getBoundingClientRect().bottom ?? rect.bottom;
    openBarPanel(kind === 'overflow' ? 'bar-overflow' : 'bar-dropdown',
      barMenuAnchor(x, below ? barBottom - 2 : rect.top, width, height, below), { width, height },
      { t: kind, title, leaves });
    setBarMenu({ kind, key });
  };

  const closeBarPanel = () => {
    setBarMenu(null);
    setBarPanelOpen(false);
    void invoke('close_panel').catch(() => undefined);
  };

  const renderBarEntry = (item: BarItem) => {
    const key = barItemKey(item);
    const isOpen = barMenu?.kind === 'dropdown' && barMenu.key === key;
    if (item.kind === 'bookmark') {
      const favicon = barLeafFavicon(item.url);
      return <button key={key} className="bookmark-bar-item" type="button" data-bar-key={key} title={item.url}
        draggable
        onDragStart={(event) => { event.dataTransfer.effectAllowed = 'move'; event.dataTransfer.setData('text/plain', String(item.id)); }}
        onDragOver={(event) => { if (event.dataTransfer.types.includes('text/plain')) { event.preventDefault(); event.dataTransfer.dropEffect = 'move'; } }}
        onDrop={(event) => {
          event.preventDefault(); event.stopPropagation();
          const draggedId = Number(event.dataTransfer.getData('text/plain'));
          if (!Number.isSafeInteger(draggedId) || draggedId <= 0 || draggedId === item.id) return;
          const siblings = barBookmarks.filter((entry) => entry.folderId === item.folderId && entry.id !== draggedId)
            .sort((a, b) => a.sortOrder - b.sortOrder || a.title.localeCompare(b.title));
          const position = Math.max(0, siblings.findIndex((entry) => entry.id === item.id));
          moveBookmarkToFolder(draggedId, item.folderId, position < 0 ? undefined : position);
        }}
        onClick={(event) => openBarUrl(item.url, event)}
        onAuxClick={(event) => { if (event.button === 1) { event.preventDefault(); openBarUrl(item.url, { button: 1 }); } }}
        onContextMenu={(event) => { event.preventDefault(); event.stopPropagation(); openBarContextPanel(event.clientX, event.clientY, item); }}>
        {favicon ? <img className="bookmark-bar-favicon" src={favicon} alt="" /> : <Icon name="globe" />}
        <span className="bookmark-bar-title">{item.title || item.url}</span>
      </button>;
    }
    const label = item.kind === 'folder' ? item.name : OTHER_BOOKMARKS_LABEL;
    const count = item.leaves.length;
    return <button key={key} className={`bookmark-bar-item bookmark-bar-folder${isOpen ? ' is-open' : ''}`} type="button" data-bar-key={key}
      aria-haspopup="menu" aria-expanded={isOpen}
      onClick={(event) => {
        if (isOpen) { closeBarPanel(); return; }
        const rect = event.currentTarget.getBoundingClientRect();
        openBarListPanel('dropdown', key, rect, barDropdownLeaves(item).map((leaf) => barPanelLeaf(leaf, false)), null);
      }}
      onContextMenu={(event) => { event.preventDefault(); event.stopPropagation(); openBarContextPanel(event.clientX, event.clientY, item); }}>
      <Icon name="folder" />
      <span className="bookmark-bar-title">{label}</span>
      {count ? <span className="bookmark-bar-count">{count}</span> : null}
      <span className="bookmark-bar-caret" aria-hidden="true">▾</span>
    </button>;
  };

  useEffect(() => {
    if (!barPanelOpen) return;
    setBarPanelOpen(false);
    setBarMenu(null);
    void invoke('close_panel').catch(() => undefined);
  }, [activeId]);

  const renderBookmarkFolder = (folder: BookmarkFolder, depth = 0): ReactNode => {
    const children = bookmarkFoldersByParent.get(folder.id) ?? [];
    const expanded = expandedBookmarkFolders.has(folder.id);
    const selected = selectedBookmarkFolder === folder.id;
    return <div className="bookmark-tree-group" key={folder.id}>
      <div className={`bookmark-tree-row ${selected ? 'tree-selected' : ''}`} style={{ '--tree-depth': depth } as CSSProperties}
        onDragOver={(event) => { if (event.dataTransfer.types.includes('text/plain')) event.preventDefault(); }}
        onDrop={(event) => { event.preventDefault(); const id = Number(event.dataTransfer.getData('text/plain')); if (id > 0) moveBookmarkToFolder(id, folder.id); }}>
        <button className="tree-expander" type="button" aria-label={expanded ? 'Daralt' : 'Genişlet'} aria-expanded={expanded} disabled={!children.length} onClick={() => toggleBookmarkFolder(folder.id)}>{children.length ? expanded ? '▾' : '▸' : ''}</button>
        {bookmarkFolderEditor?.mode === 'rename' && bookmarkFolderEditor.folderId === folder.id
          ? <form className="bookmark-folder-inline-form" onSubmit={(event) => { event.preventDefault(); saveBookmarkFolderEditor(); }}><input autoFocus value={bookmarkFolderEditor.value} onChange={(event) => setBookmarkFolderEditor({ ...bookmarkFolderEditor, value: event.target.value })} onKeyDown={(event) => { if (event.key === 'Escape') { event.preventDefault(); cancelBookmarkFolderEditor(); } }} aria-label={tr(settings.language, 'renameFolder')} /><button type="submit">✓</button><button type="button" onClick={cancelBookmarkFolderEditor}>×</button></form>
          : <button className="bookmark-tree-select" type="button" aria-current={selected ? 'page' : undefined} onClick={() => { setSelectedBookmarkFolder(folder.id); if (children.length) setExpandedBookmarkFolders((current) => new Set(current).add(folder.id)); }} onKeyDown={(event) => { if (event.key === 'F2') { event.preventDefault(); renameBookmarkFolder(folder); } }} onContextMenu={(event) => { event.preventDefault(); setBookmarkFolderActionsId(bookmarkFolderActionsId === folder.id ? null : folder.id); }}>
            <Icon name="folder" /><span>{folder.name}</span><small>{folder.count}</small>
          </button>}
        <button className="bookmark-tree-more" type="button" title={tr(settings.language, 'folder')} aria-label={`${folder.name} ${tr(settings.language, 'folder')}`} onClick={() => setBookmarkFolderActionsId(bookmarkFolderActionsId === folder.id ? null : folder.id)}>···</button>
        {bookmarkFolderActionsId === folder.id && <div className="bookmark-folder-menu">
          <button type="button" onClick={() => createBookmarkFolder(folder.id)}>{tr(settings.language, 'addSubfolder')}</button>
          <button type="button" onClick={() => renameBookmarkFolder(folder)}>{tr(settings.language, 'renameFolder')}</button>
          <button type="button" onClick={() => deleteBookmarkFolder(folder)}>{tr(settings.language, 'deleteFolder')}</button>
        </div>}
      </div>
      {expanded && children.map((child) => renderBookmarkFolder(child, depth + 1))}
    </div>;
  };

  const addBookmark = () => {
    if (!activeTab) return;
    void run(async () => {
      await bookmarkInvoke('add', displayTitle(activeTab), activeTab.url, typeof selectedBookmarkFolder === 'number' ? selectedBookmarkFolder : null);
      await refreshBookmarks(bookmarkSearch);
      setNotice(tr(settings.language, 'saved'));
    });
  };

  const removeBookmark = (id: number) => void run(async () => {
    await bookmarkInvoke('remove', id);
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
                : key === 'pageTranslationEnabled'
                  ? { pageTranslationEnabled: value }
                : key === 'translationTargetLanguage'
                  ? { translationTargetLanguage: value }
                : key === 'restoreLastTabs'
                  ? { restoreLastTabs: value }
                  : key === 'bookmarkBarMode'
                    ? { bookmarkBarMode: value }
                    : key === 'accentColor'
                      ? { accentColor: value }
                      : key === 'theme'
                        ? { theme: value }
                        : { language: value };
      const next = await invoke<Settings>('update_settings', payload);
      setSettings(next);
      if (key === 'adBlockEnabled') {
        setNotice(tr(next.language, next.adBlockEnabled ? 'adBlockOn' : 'adBlockOff'));
      }
    });
  };

  const toggleRecordingPause = () => void run(async () => {
    const next = await invoke<Settings>('set_recording_paused', { paused: !settings.recordingPaused });
    setSettings(next);
    if (next.recordingPaused) setNotice(tr(next.language, 'pausedNotice'));
  });

  const importBookmarks = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    void run(async () => {
      const items = parseBookmarkHtml(await file.text());
      const count = await bookmarkInvoke<number>('importHtml', items);
      await refreshBookmarks(bookmarkPage ? bookmarkPageSearch : bookmarkSearch);
      await refreshBookmarkFolders();
      setNotice(`${count} ${tr(settings.language, 'importedBookmarks')}`);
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

  const clearFinishedDownloads = () => void run(async () => {
    const result = await invoke<{ removed: number; activeKept: number; cancelled?: boolean }>('clear_finished_downloads');
    await refreshDownloads();
    if (!result.cancelled) setNotice(settings.language === 'tr'
      ? `${result.removed} kayıt kaldırıldı${result.activeKept ? ` · ${result.activeKept} aktif indirme korundu` : ''}. Dosyalar silinmedi.`
      : `${result.removed} records removed${result.activeKept ? ` · ${result.activeKept} active downloads kept` : ''}. Files were not deleted.`);
  });

  return (
    <main className="app-shell" style={{ '--accent': accentColor(settings.accentColor) } as CSSProperties}>
      <header className="topbar" ref={topbarRef} aria-label={settings.language === 'tr' ? 'Tarayıcı araç çubuğu' : 'Browser toolbar'}>
        <div className="toolbar-row tab-row">
          <nav className="tabs" aria-label={tr(settings.language, 'tabs')} onContextMenu={(event) => { event.preventDefault(); setTabContextMenu({ x: event.clientX, y: event.clientY }); }}>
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
          {tabContextMenu && <div className="tab-context-menu" role="menu" style={{ left: Math.min(tabContextMenu.x, window.innerWidth - 220), top: Math.min(tabContextMenu.y, window.innerHeight - 130) }} onPointerDown={(event) => event.stopPropagation()}>
            <button type="button" role="menuitem" onClick={() => { setTabContextMenu(null); createTab(); }}>{tr(settings.language, 'newTab')}</button>
            <button type="button" role="menuitem" disabled={!canReopenClosedTab} onClick={() => { setTabContextMenu(null); void invoke('reopen_closed_tab').catch((error) => setNotice(String(error))); }}>{tr(settings.language, 'reopenClosedTab')} <kbd>{navigator.platform.includes('Mac') ? '⌘⇧T' : 'Ctrl+Shift+T'}</kbd></button>
            <button type="button" role="menuitem" onClick={() => { setTabContextMenu(null); openNewWindow(); }}>{tr(settings.language, 'newWindow')} <kbd>{navigator.platform.includes('Mac') ? '⌘N' : 'Ctrl+N'}</kbd></button>
          </div>}
          <div className="window-controls">
            <button className="window-button" type="button" title={tr(settings.language, 'minimizeWindow')} aria-label={tr(settings.language, 'minimizeWindow')} onClick={() => void invoke('window:minimize')}><Icon name="minus" /></button>
            <button className="window-button" type="button" title={tr(settings.language, 'maximizeWindow')} aria-label={tr(settings.language, 'maximizeWindow')} onClick={() => void invoke('window:toggle-maximize')}><Icon name="maximize" /></button>
            <button className="window-button close-window" type="button" title={tr(settings.language, 'closeWindow')} aria-label={tr(settings.language, 'closeWindow')} onClick={() => void invoke('window:close')}><Icon name="close" /></button>
          </div>
        </div>

        <div className="toolbar-row address-row">
          <div className="navigation">
          <button className="icon-button navigation-history-button" type="button" title={tr(settings.language, 'back')} aria-label={tr(settings.language, 'back')} aria-disabled={!canGoBack} disabled={!canGoBack} onClick={() => navigateAction('go_back')}><Icon name="back" /></button>
          <button className="icon-button navigation-history-button" type="button" title={tr(settings.language, 'forward')} aria-label={tr(settings.language, 'forward')} aria-disabled={!canGoForward} disabled={!canGoForward} onClick={() => navigateAction('go_forward')}><Icon name="forward" /></button>
          <button className={`icon-button refresh-button${activeTab && (activeTab.loading || refreshAnimationTabId === activeTab.id) ? ' is-loading' : ''}`} type="button" title={tr(settings.language, 'reload')} aria-label={tr(settings.language, 'reload')} disabled={!activeId} onClick={() => navigateAction('reload_tab')} onAnimationIteration={() => { if (!activeTab?.loading) setRefreshAnimationTabId(null); }}><Icon name="reload" /></button>
          </div>

        <div className="address-area" data-no-drag ref={addressAreaRef}>
          <form className="address-form" onSubmit={(event) => { addressEditingRef.current = false; closeSuggestions(); navigate(event, addressInputValue); }}>
            {!bookmarkPage && activeTab?.security === 'tls-error'
              ? <span className="address-security address-error-tls" role="status" title={settings.language === 'tr' ? 'Güvenli bağlantı kurulamadı' : 'Secure connection failed'} aria-label={tr(settings.language, 'insecureLabel')}><Icon name="warning" /><span>{tr(settings.language, 'insecureLabel')}</span></span>
              : !bookmarkPage && activeTab?.security === 'network-error'
                ? <span className="address-security address-error-network" role="status" title={settings.language === 'tr' ? 'Bağlantı hatası' : 'Connection error'} aria-label={settings.language === 'tr' ? 'Bağlantı hatası' : 'Connection error'}><Icon name="warning" /></span>
                : !bookmarkPage && activeTab?.security === 'insecure' && activeTab.url.startsWith('http://')
                  ? <button className="address-security address-insecure" type="button" title="Bu site güvenli değil. Bağlantı şifrelenmemiş" aria-label="Bu site güvenli değil. Bağlantı şifrelenmemiş" onClick={openSiteInfo}><Icon name="warning" /><span>{tr(settings.language, 'insecureLabel')}</span></button>
                  : !bookmarkPage && activeTab?.security === 'certificate-bypass'
                    ? <button className="address-security" type="button" title={tr(settings.language, 'insecureLabel')} aria-label={tr(settings.language, 'sslInfo')} onClick={openSiteInfo}><Icon name="warning" /></button>
                    : !bookmarkPage && activeTab?.security === 'secure' && activeTab.url.startsWith('https:')
                      ? <button className="address-security" type="button" title={tr(settings.language, 'sslInfo')} aria-label={tr(settings.language, 'sslInfo')} onClick={openSiteInfo}><Icon name="lock" /></button>
                      : <Icon name="search" className="address-state" />}
            {!bookmarkPage && activeTab && (activeTab.permissionPending || activeTab.permissionBlocked) && <button className={`address-security permission-indicator ${activeTab.permissionPending ? 'permission-pending' : ''}`} type="button" title={settings.language === 'tr' ? activeTab.permissionPending ? 'Bekleyen site izni' : 'Engellenen site izni' : activeTab.permissionPending ? 'Pending site permission' : 'Blocked site permission'} aria-label={settings.language === 'tr' ? 'Site bilgisi ve izinler' : 'Site information and permissions'} onClick={openSiteInfo}><Icon name={activeTab.permissionPending ? 'warning' : 'shield'} /></button>}
            {!bookmarkPage && activeTab?.blockedPopups ? <button className="address-security permission-indicator" type="button" title={settings.language === 'tr' ? `${activeTab.blockedPopups} açılır pencere engellendi` : `${activeTab.blockedPopups} pop-ups blocked`} aria-label={settings.language === 'tr' ? 'Engellenen açılır pencereler' : 'Blocked pop-ups'} onClick={() => setPopupListOpen((open) => !open)}><Icon name="warning" /><span>{activeTab.blockedPopups}</span></button> : null}
            <span className="address-input-wrap">
            {inlineSuffix && <span className="address-inline-ghost" aria-hidden="true" ref={inlineGhostRef}><span><span>{url}</span><mark>{inlineSuffix}</mark></span></span>}
            <input
              ref={inputRef}
              aria-label={tr(settings.language, 'address')}
              autoComplete="off"
              autoCapitalize="off"
              spellCheck={false}
              className={inlineSuffix ? 'has-inline-completion' : undefined}
              value={addressInputValue}
              onChange={(event) => {
                const value = event.target.value;
                const inputType = (event.nativeEvent as InputEvent).inputType ?? '';
                const caretAtEnd = event.target.selectionStart === value.length && event.target.selectionEnd === value.length;
                setInlineCompletionAllowed(caretAtEnd && inputType.startsWith('insert') && inputType !== 'insertFromPaste');
                setSelectedSuggestion(-1);
                setUrl(value);
                if (closesSuggestionList('input', { value })) { closeSuggestions(); return; }
                if (!addressSuggestionGate.current.isOpen()) addressSuggestionGate.current.begin();
                setAddressSuggestionsOpen(true);
              }}
              onScroll={syncInlineGhost}
              onCompositionStart={() => setAddressComposing(true)}
              onCompositionEnd={() => setAddressComposing(false)}
              onFocus={(event) => { addressEditingRef.current = true; setInlineCompletionAllowed(false); event.currentTarget.select(); }}
              onMouseDown={() => {
                if (inlineSuffix) acceptAddressText(url + inlineSuffix);
                selectAllOnMouseUpRef.current = document.activeElement !== inputRef.current;
              }}
              onMouseUp={(event) => {
                if (selectAllOnMouseUpRef.current) {
                  selectAllOnMouseUpRef.current = false;
                  if (event.currentTarget.selectionStart === 0 && event.currentTarget.selectionEnd === event.currentTarget.value.length) {
                    event.preventDefault();
                  }
                }
              }}
              onBlur={() => {
                addressEditingRef.current = false;
                selectAllOnMouseUpRef.current = false;
                setAddressComposing(false);
                setInlineCompletionAllowed(false);
                window.setTimeout(() => {
                  if (document.activeElement !== inputRef.current) closeSuggestions();
                }, 120);
              }}
              onKeyDown={(event) => {
                if (event.nativeEvent.isComposing || addressComposing) return;
                if (event.key === 'Escape') {
                  event.preventDefault();
                  if (!closesSuggestionList('escape', { selected: selectedSuggestion })) { event.stopPropagation(); setSelectedSuggestion(-1); return; }
                  setUrl(addressDisplay(activeTab?.url ?? ''));
                  closeSuggestions();
                  return;
                }
                const input = event.currentTarget;
                const caretAtEnd = input.selectionEnd === input.value.length;
                if ((event.key === 'Tab' && !event.shiftKey && !event.ctrlKey && !event.altKey && !event.metaKey) || (event.key === 'ArrowRight' && caretAtEnd && !event.shiftKey)) {
                  const accepted = previewText ?? (inlineSuffix ? url + inlineSuffix : null);
                  if (accepted !== null) { event.preventDefault(); acceptAddressText(accepted); }
                  return;
                }
                if (inlineSuffix && (event.key === 'ArrowLeft' || event.key === 'Home' || event.key === 'End')) { acceptAddressText(url + inlineSuffix); return; }
                if (!addressSuggestionsOpen) {
                  if (event.key === 'ArrowDown' && url.trim()) {
                    event.preventDefault();
                    if (!addressSuggestionGate.current.isOpen()) addressSuggestionGate.current.begin();
                    setAddressSuggestionsOpen(true);
                  }
                  return;
                }
                if (!addressSuggestions.length) return;
                if (event.key === 'ArrowDown') { event.preventDefault(); setSelectedSuggestion((value) => moveSuggestionSelection(value, 1, addressSuggestions.length)); }
                else if (event.key === 'ArrowUp') { event.preventDefault(); setSelectedSuggestion((value) => moveSuggestionSelection(value, -1, addressSuggestions.length)); }
                else if (event.key === 'Enter' && selectedSuggestion >= 0 && addressSuggestions[selectedSuggestion]) { event.preventDefault(); addressEditingRef.current = false; chooseSuggestion(addressSuggestions[selectedSuggestion]); }
              }}
              placeholder={tr(settings.language, 'address')}
            />
            </span>
            {!bookmarkPage && activeTab && (activeTab.zoom ?? 100) !== 100 && <button
              className="address-zoom"
              type="button"
              title={settings.language === 'tr' ? `Yakınlaştırma: ${activeTab.zoom}% (sıfırlamak için tıkla)` : `Zoom: ${activeTab.zoom}% (click to reset)`}
              aria-label={settings.language === 'tr' ? `Yakınlaştırma: ${activeTab.zoom}%, sıfırlamak için tıkla` : `Zoom: ${activeTab.zoom}%, click to reset`}
              onClick={() => void invoke('reset_page_zoom').catch((error) => setNotice(String(error)))}
            ><Icon name="search" /><span>{activeTab.zoom}%</span></button>}
            {!bookmarkPage && activeTab?.translationStatus && <>
              <button className="translation-action" type="button" disabled={activeTab.translationStatus === 'downloading' || activeTab.translationStatus === 'translating'} onClick={() => {
                if (activeTab.translationStatus === 'translated') void run(() => invoke('restore_page_translation').then(() => undefined));
                else startPageTranslation();
              }} title={settings.language === 'tr' ? 'Çeviri cihazda yapılır; sayfa metni gönderilmez. Modeller uygulamaya gömülüdür.' : 'Translation runs on this device; page text is not sent. Models are bundled with the app.'}>
                <span>{activeTab.translationStatus === 'available' ? (settings.language === 'tr' ? 'Çevir' : 'Translate')
                  : activeTab.translationStatus === 'downloading' ? `${settings.language === 'tr' ? 'Model' : 'Model'} ${activeTab.translationProgress ?? 0}%`
                    : activeTab.translationStatus === 'translating' ? `${settings.language === 'tr' ? 'Çevriliyor' : 'Translating'} ${activeTab.translationProgress ?? 0}%`
                      : activeTab.translationStatus === 'translated' ? (settings.language === 'tr' ? 'Orijinale dön' : 'Show original')
                        : (settings.language === 'tr' ? 'Yeniden dene' : 'Retry')}</span>
                {(activeTab.translationStatus === 'downloading' || activeTab.translationStatus === 'translating') && <progress className="translation-progress-bar" max={100} value={activeTab.translationProgress ?? 0} aria-label={settings.language === 'tr' ? 'Çeviri ilerlemesi' : 'Translation progress'} />}
              </button>
              {(activeTab.translationStatus === 'downloading' || activeTab.translationStatus === 'translating') && <button className="translation-stop" type="button" title={settings.language === 'tr' ? 'Çeviriyi iptal et' : 'Cancel translation'} aria-label={settings.language === 'tr' ? 'Çeviriyi iptal et' : 'Cancel translation'} onClick={() => void run(() => invoke('cancel_page_translation').then(() => undefined))}>×</button>}
              {(activeTab.translationStatus === 'available' || activeTab.translationStatus === 'translated' || activeTab.translationStatus === 'failed') && <button className="translation-stop" type="button" title={settings.language === 'tr' ? 'Bu siteyi çevirme' : 'Never translate this site'} aria-label={settings.language === 'tr' ? 'Bu siteyi çevirme' : 'Never translate this site'} onClick={() => void run(() => invoke('ignore_translation_site').then(() => undefined))}>×</button>}
            </>}
            {url && <button className="address-clear" type="button" aria-label={settings.language === 'tr' ? 'Adresi temizle' : 'Clear address'} onClick={() => { setUrl(''); inputRef.current?.focus(); }}>×</button>}
            <button
              className={`icon-button address-bookmark${activeTab?.bookmarked ? ' is-bookmarked' : ''}`}
              type="button"
              title={tr(settings.language, activeTab?.bookmarked ? 'bookmarkEditTip' : 'bookmarkAddTip')}
              aria-label={tr(settings.language, activeTab?.bookmarked ? 'bookmarkEditTip' : 'bookmarkAddTip')}
              aria-pressed={activeTab?.bookmarked === true}
              disabled={!activeTab?.bookmarkable}
              onClick={openAddressBookmarkEditor}
            ><Icon name="star" /></button>
          </form>
        </div>

        {securityInfoOpen && activeTab && (activeTab.security === 'insecure' || activeTab.security === 'certificate-bypass') && <section className="security-info-popover" role="status">
          <strong>{tr(settings.language, 'insecureLabel')}</strong>
          <p>{activeTab.security === 'certificate-bypass' ? tr(settings.language, 'certificateRiskBody') : tr(settings.language, 'httpRiskBody')}</p>
          <button type="button" onClick={() => setSecurityInfoOpen(false)}>{tr(settings.language, 'closeRiskInfo')}</button>
        </section>}

        <div className="right-actions">
          {updateBadge && (
            <button
              className={`update-toolbar-badge is-${updateBadge.state}`}
              type="button"
              title={
                updateBadge.state === 'downloading'
                  ? (settings.language === 'tr' ? `Güncelleme indiriliyor ${updateBadge.percent ?? 0}%` : `Downloading update ${updateBadge.percent ?? 0}%`)
                  : updateBadge.state === 'downloaded'
                    ? (settings.language === 'tr' ? `Güncelleme hazır${updateBadge.version ? ` (${updateBadge.version})` : ''}` : `Update ready${updateBadge.version ? ` (${updateBadge.version})` : ''}`)
                    : (settings.language === 'tr' ? `Yeni sürüm bulundu${updateBadge.version ? ` (${updateBadge.version})` : ''}` : `Update available${updateBadge.version ? ` (${updateBadge.version})` : ''}`)
              }
              aria-label={
                updateBadge.state === 'downloading'
                  ? (settings.language === 'tr' ? `Güncelleme indiriliyor ${updateBadge.percent ?? 0}%` : `Downloading update ${updateBadge.percent ?? 0}%`)
                  : updateBadge.state === 'downloaded'
                    ? (settings.language === 'tr' ? 'Güncelleme hazır, pencereyi aç' : 'Update ready, open window')
                    : (settings.language === 'tr' ? 'Yeni sürüm bulundu, pencereyi aç' : 'Update available, open window')
              }
              onClick={() => void invoke('open_update_window').catch((error) => setNotice(String(error)))}
            >
              <span className="update-badge-dot" aria-hidden="true" />
              <span>
                {updateBadge.state === 'downloading'
                  ? `${updateBadge.percent ?? 0}%`
                  : updateBadge.state === 'downloaded'
                    ? (settings.language === 'tr' ? 'Güncelle' : 'Update')
                    : (settings.language === 'tr' ? 'Yeni sürüm' : 'Update')}
              </span>
            </button>
          )}
          <button ref={screenshotButtonRef} className="icon-button" type="button" title={tr(settings.language, 'screenshot')} aria-label={tr(settings.language, 'screenshot')} aria-haspopup="dialog" onClick={openScreenshotPanel}><Icon name="camera" /></button>
          <button className={`icon-button adblock-button ${settings.adBlockEnabled ? 'is-active' : 'is-inactive'}`} type="button" title={`${tr(settings.language, 'adBlock')}: ${settings.adBlockEnabled ? (settings.language === 'tr' ? 'Açık' : 'On') : (settings.language === 'tr' ? 'Kapalı' : 'Off')}`} aria-label={`${tr(settings.language, 'adBlock')}: ${settings.adBlockEnabled ? (settings.language === 'tr' ? 'Açık' : 'On') : (settings.language === 'tr' ? 'Kapalı' : 'Off')}`} aria-pressed={settings.adBlockEnabled} onClick={() => updateSetting('adBlockEnabled', !settings.adBlockEnabled)}><Icon name={settings.adBlockEnabled ? 'shield-active' : 'shield-off'} /></button>
          <button ref={downloadsButtonRef} className="icon-button downloads-toolbar-button" type="button" title={tr(settings.language, 'downloads')} aria-label={tr(settings.language, 'downloads')} aria-expanded={downloadsPopoverOpen} data-download-badge={downloadBadgeLight} data-download-unread={downloadUnreadCount} onClick={() => openDownloadsPanel()}><Icon name="download" />{downloadBadgeLight !== 'off' && <span className={`download-status-dot is-${downloadBadgeLight}`} aria-hidden="true" />}</button>
          <button className={`icon-button ${bookmarkPage ? 'button-selected' : ''}`} type="button" title={tr(settings.language, 'bookmarks')} aria-label={tr(settings.language, 'bookmarks')} aria-pressed={bookmarkPage} onClick={openBookmarksPage}>
            <Icon name="bookmark" />
          </button>
          <button ref={menuButtonRef} className={`icon-button brand-menu-button${menuOpen ? ' button-selected' : ''}`} type="button" title="Bagin menüsü" aria-label="Bagin menüsü" aria-haspopup="menu" aria-expanded={menuOpen} onClick={openMoreMenu}>
            <img src={colorLogo} alt="" />
          </button>
        </div>

        </div>

        {barShown && <div className="toolbar-row bookmark-bar-row"
          onDragOver={(event) => { if (event.dataTransfer.types.includes('text/plain')) { event.preventDefault(); event.dataTransfer.dropEffect = 'move'; } }}
          onDrop={(event) => { event.preventDefault(); const id = Number(event.dataTransfer.getData('text/plain')); if (id > 0) moveBookmarkToFolder(id, barRootId); }}
          onContextMenu={(event) => { event.preventDefault(); event.stopPropagation(); openBarContextPanel(event.clientX, event.clientY, null); }}>
          <div className="bookmark-bar-items" ref={barItemsRef}>
            {barItems.length === 0
              ? <span className="bookmark-bar-hint">{tr(settings.language, 'barHint')}</span>
              : <>
                {shownBarItems.map(renderBarEntry)}
                {barOverflow.length > 0 && <button className="bookmark-bar-item bookmark-bar-more" type="button" aria-haspopup="menu" aria-expanded={barMenu?.kind === 'overflow'} onClick={(event) => {
                  if (barMenu?.kind === 'overflow') { closeBarPanel(); return; }
                  const rect = event.currentTarget.getBoundingClientRect();
                  const leaves = barOverflow.flatMap((entry) => barDropdownLeaves(entry).map((leaf) => barPanelLeaf(leaf, entry.kind === 'bookmark')));
                  openBarListPanel('overflow', 'overflow', rect, leaves, settings.language === 'tr' ? 'Diğerleri' : 'More');
                }}>»</button>}
              </>}
          </div>
        </div>}

        {popover && (
          <div className="popover bookmarks-popover" ref={popoverRef} data-no-drag>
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
          </div>
        )}
      </header>
      <div className="top-banner-stack" ref={topBannerRef}>
        {sitePermissionPrompt && <section className="site-permission-prompt" role="alertdialog" aria-modal="true" aria-labelledby="permission-prompt-title">
          <div><strong id="permission-prompt-title">{sitePermissionPrompt.origin}</strong><p>{settings.language === 'tr' ? 'şunu yapmak istiyor:' : 'wants to:'} {sitePermissionPrompt.permissions.map((permission) => ({ notifications: settings.language === 'tr' ? 'bildirim göndermek' : 'send notifications', geolocation: settings.language === 'tr' ? 'konumunuzu görmek' : 'access your location', camera: settings.language === 'tr' ? 'kamerayı kullanmak' : 'use the camera', microphone: settings.language === 'tr' ? 'mikrofonu kullanmak' : 'use the microphone', 'clipboard-read': settings.language === 'tr' ? 'panoyu okumak' : 'read the clipboard', midi: 'MIDI', 'display-capture': settings.language === 'tr' ? 'ekranı paylaşmak' : 'share your screen' } as Record<string, string>)[permission] ?? permission).join(', ')}</p></div>
          <div className="site-permission-actions"><button type="button" onClick={() => void invoke('respond_site_permission_prompt', { id: sitePermissionPrompt.id, choice: 'block' })}>{settings.language === 'tr' ? 'Engelle' : 'Block'}</button>{sitePermissionPrompt.allowOnce && <button type="button" onClick={() => void invoke('respond_site_permission_prompt', { id: sitePermissionPrompt.id, choice: 'once' })}>{settings.language === 'tr' ? 'Bu sefer izin ver' : 'Allow this time'}</button>}<button type="button" className="primary-button" onClick={() => void invoke('respond_site_permission_prompt', { id: sitePermissionPrompt.id, choice: 'allow' })}>{settings.language === 'tr' ? 'İzin ver' : 'Allow'}</button><button type="button" aria-label={settings.language === 'tr' ? 'Kapat' : 'Close'} onClick={() => void invoke('respond_site_permission_prompt', { id: sitePermissionPrompt.id, choice: 'dismiss' })}>×</button></div>
        </section>}
        {displaySourcePrompt && <section className="site-permission-prompt display-source-prompt" role="dialog" aria-modal="true" aria-labelledby="display-source-title"><div><strong id="display-source-title">{displaySourcePrompt.origin} — {settings.language === 'tr' ? 'paylaşılacak ekranı seçin' : 'choose a screen to share'}</strong><div className="display-source-list">{displaySourcePrompt.sources.map((source) => <button key={source.index} type="button" onClick={() => void invoke('respond_display_source', { id: displaySourcePrompt.id, index: source.index })}>{source.name}</button>)}</div></div><button type="button" onClick={() => void invoke('respond_display_source', { id: displaySourcePrompt.id, index: -1 })}>{settings.language === 'tr' ? 'İptal' : 'Cancel'}</button></section>}
        {googleAuthRecovery && googleAuthRecovery.tabId === activeId && <section className="site-permission-prompt" role="alertdialog" aria-labelledby="google-auth-recovery-title">
          <div>
            <strong id="google-auth-recovery-title">{settings.language === 'tr' ? 'Google oturum açma reddedildi' : 'Google sign-in rejected'}</strong>
            <p>{settings.language === 'tr' ? 'Google kimlik doğrulama çerezlerini sıfırlayıp yeniden deneyebilir veya oturumu sistem tarayıcınızda açabilirsiniz.' : 'Reset Google auth cookies and retry, or continue in your system browser.'}</p>
          </div>
          <div className="site-permission-actions">
            <button type="button" className="primary-button" onClick={() => void invoke('recover_google_auth', { tabId: googleAuthRecovery.tabId, action: 'reset-retry' }).catch((error) => setNotice(String(error)))}>{settings.language === 'tr' ? 'Çerezleri sıfırla ve yeniden dene' : 'Reset cookies & retry'}</button>
            <button type="button" onClick={() => void invoke('recover_google_auth', { tabId: googleAuthRecovery.tabId, action: 'open-external' }).catch((error) => setNotice(String(error)))}>{settings.language === 'tr' ? 'Sistem tarayıcısında aç' : 'Open in system browser'}</button>
            <button type="button" aria-label={settings.language === 'tr' ? 'Kapat' : 'Close'} onClick={() => void invoke('recover_google_auth', { tabId: googleAuthRecovery.tabId, action: 'dismiss' }).catch(() => setGoogleAuthRecovery(null))}>×</button>
          </div>
        </section>}
        {notice && <div className="notice-strip" role="status"><span>{notice}</span><button type="button" className="notice-strip-close" aria-label={settings.language === 'tr' ? 'Kapat' : 'Close'} onClick={() => setNotice('')}>×</button></div>}
      </div>
      {popupListOpen && activeTab?.blockedPopupTargets?.length ? <aside className="popup-list-panel" role="dialog" aria-modal="true" aria-label={settings.language === 'tr' ? 'Engellenen açılır pencereler' : 'Blocked pop-ups'}><header><strong>{settings.language === 'tr' ? 'Açılır pencere engellendi' : 'Pop-up blocked'}</strong><button type="button" aria-label={settings.language === 'tr' ? 'Kapat' : 'Close'} onClick={() => setPopupListOpen(false)}>×</button></header><p>{settings.language === 'tr' ? 'Açılmayan bağlantılar:' : 'Blocked links:'}</p>{activeTab.blockedPopupTargets.map((target) => <div className="popup-target" key={target}><span title={target}>{target}</span><button type="button" onClick={() => void invoke('open_blocked_popup', { tabId: activeTab.id, url: target }).then(() => { setPopupListOpen(false); return refreshTabs(); }).catch((error) => setNotice(String(error)))}>{settings.language === 'tr' ? 'Bir kez aç' : 'Open once'}</button></div>)}<button type="button" onClick={() => void invoke('allow_site_popups').then(refreshTabs).catch((error) => setNotice(String(error)))}>{settings.language === 'tr' ? 'Bu sitenin açılır pencerelerine her zaman izin ver' : 'Always allow pop-ups from this site'}</button></aside> : null}
      {settingsLoaded && !settings.setupComplete && <div className="first-run-backdrop">
        <section className="first-run-dialog" role="dialog" aria-modal="true" aria-labelledby="first-run-title">
          <div className="first-run-brand"><ThemeLogo alt="Bagin" /><span>Bagin</span></div>
          <h1 id="first-run-title">{tr(setupLanguage, 'setupTitle')}</h1>
          <p className="first-run-intro">{tr(setupLanguage, 'setupIntro')}</p>
          <label className="setup-language"><span>{tr(setupLanguage, 'language')}</span><select value={setupLanguage} onChange={(event) => setSetupLanguage(event.target.value as Settings['language'])}><option value="tr">Türkçe</option><option value="en">English</option></select></label>
          <label className="setup-language"><span>{tr(setupLanguage, 'theme')}</span><select value={setupTheme} onChange={(event) => setSetupTheme(event.target.value as Settings['theme'])}><option value="system">{tr(setupLanguage, 'systemTheme')}</option><option value="light">{tr(setupLanguage, 'lightTheme')}</option><option value="dark">{tr(setupLanguage, 'darkTheme')}</option></select></label>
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
          <div><span className="bookmarks-eyebrow">BAGIN · {tr(settings.language, 'localOnly')}</span><h1>{tr(settings.language, 'bookmarkPageTitle')}</h1><p>{selectedBookmarkFolder === null ? `${bookmarks.length} ${tr(settings.language, 'bookmarkCount')}` : selectedBookmarkFolder === 'unfiled' ? tr(settings.language, 'uncategorized') : folderPathLabel(selectedBookmarkFolder)}</p></div>
          <div className="bookmarks-page-actions">
            <input ref={bookmarkImportRef} className="file-input" type="file" accept=".html,.htm,text/html" onChange={importBookmarks} />
            <button type="button" className="subtle-button" onClick={() => bookmarkImportRef.current?.click()}>{tr(settings.language, 'importHtml')}</button>
            <button type="button" className="subtle-button" onClick={exportBookmarksHtml}>{tr(settings.language, 'exportHtml')}</button>
            <button type="button" className="subtle-button" onClick={() => createBookmarkFolder()}>{tr(settings.language, 'newFolder')}</button>
            <button type="button" className="primary-button" onClick={() => openBookmarkEditor()}><Icon name="plus" />{tr(settings.language, 'addBookmark')}</button>
            <button type="button" className="icon-button bookmarks-return" title={tr(settings.language, 'backToPage')} aria-label={tr(settings.language, 'backToPage')} onClick={() => { if (activeId) void run(() => invoke('close_tab', { id: activeId }).then(() => refreshTabs())); }}><Icon name="close" /></button>
          </div>
        </header>
        <div className="bookmarks-page-tools">
          <label className="bookmark-page-search"><Icon name="search" /><input value={bookmarkPageSearch} onChange={(event) => { setBookmarkPageSearch(event.target.value); void refreshBookmarks(event.target.value).catch((error) => setNotice(String(error))); }} placeholder={tr(settings.language, 'searchBookmarks')} /></label>
          <span>{filteredPageBookmarks.length} / {bookmarks.length}</span>
        </div>
        <div className="bookmarks-page-layout">
          <nav className="bookmark-folder-nav" aria-label={tr(settings.language, 'folder')} role="tree">
            <button className={`bookmark-tree-root ${selectedBookmarkFolder === null ? 'folder-active' : ''}`} type="button" onClick={() => setSelectedBookmarkFolder(null)}><Icon name="bookmark" />{tr(settings.language, 'allBookmarks')}<span>{bookmarks.length}</span></button>
            <div className="bookmark-tree-folders">{(bookmarkFoldersByParent.get(null) ?? []).map((folder) => renderBookmarkFolder(folder))}</div>
            <button className={`bookmark-tree-root ${selectedBookmarkFolder === 'unfiled' ? 'folder-active' : ''}`} type="button" onClick={() => setSelectedBookmarkFolder('unfiled')}><Icon name="globe" />{tr(settings.language, 'uncategorized')}<span>{bookmarks.filter((item) => item.folderId === null).length}</span></button>
          </nav>
          <div className="bookmark-table-wrap" onDragOver={(event) => { if (event.dataTransfer.types.includes('text/plain')) event.preventDefault(); }} onDrop={(event) => { if (selectedBookmarkFolder === 'unfiled') { event.preventDefault(); const id = Number(event.dataTransfer.getData('text/plain')); if (id > 0) moveBookmarkToFolder(id, null); } }}>
            <div className="bookmark-folder-navigation">
              <button type="button" className="subtle-button" disabled={typeof selectedBookmarkFolder !== 'number'} onClick={goToParentBookmarkFolder}>← {tr(settings.language, 'back')}</button>
              <div className="bookmark-breadcrumbs">
                <button type="button" onClick={() => setSelectedBookmarkFolder(null)}>{tr(settings.language, 'allBookmarks')}</button>
                {folderBreadcrumbs.map((folder, index) => <span className="bookmark-breadcrumb-segment" key={folder.id}><span aria-hidden="true">/</span><button type="button" aria-current={index === folderBreadcrumbs.length - 1 ? 'page' : undefined} onClick={() => setSelectedBookmarkFolder(folder.id)}>{folder.name}</button></span>)}
                {selectedBookmarkFolder === 'unfiled' && <><span aria-hidden="true">/</span><span>{tr(settings.language, 'uncategorized')}</span></>}
              </div>
            </div>
            {bookmarkFolderEditor?.mode === 'create' && <form className="bookmark-create-folder-inline" onSubmit={(event) => { event.preventDefault(); saveBookmarkFolderEditor(); }}>
              <Icon name="folder" />
              <input autoFocus value={bookmarkFolderEditor.value} onChange={(event) => setBookmarkFolderEditor({ ...bookmarkFolderEditor, value: event.target.value })} onKeyDown={(event) => { if (event.key === 'Escape') { event.preventDefault(); cancelBookmarkFolderEditor(); } }} placeholder={tr(settings.language, 'folderName')} aria-label={tr(settings.language, 'folderName')} maxLength={255} />
              <button type="submit" disabled={!bookmarkFolderEditor.value.trim()}>{tr(settings.language, 'saveChanges')}</button>
              <button type="button" onClick={cancelBookmarkFolderEditor}>{tr(settings.language, 'cancel')}</button>
            </form>}
            <div className="bookmark-table-head"><span>{tr(settings.language, 'bookmarkWebsite')}</span><span>{tr(settings.language, 'bookmarkAddress')}</span><span aria-hidden="true" /></div>
            <div className="bookmark-page-list" role="grid" aria-label={tr(settings.language, 'bookmarkPageTitle')}>
              {directFolders.map((folder) => <div className="bookmark-table-row bookmark-table-folder" role="row" key={`folder-${folder.id}`} onClick={() => { setSelectedBookmarkFolder(folder.id); if ((bookmarkFoldersByParent.get(folder.id) ?? []).length) setExpandedBookmarkFolders((current) => new Set(current).add(folder.id)); }} onDragOver={(event) => event.preventDefault()} onDrop={(event) => { event.preventDefault(); const id = Number(event.dataTransfer.getData('text/plain')); if (id > 0) moveBookmarkToFolder(id, folder.id); }}>
                {bookmarkFolderEditor?.mode === 'rename' && bookmarkFolderEditor.folderId === folder.id
                  ? <form className="bookmark-folder-inline-form bookmark-folder-table-editor" onClick={(event) => event.stopPropagation()} onSubmit={(event) => { event.preventDefault(); saveBookmarkFolderEditor(); }}><Icon name="folder" /><input autoFocus value={bookmarkFolderEditor.value} onChange={(event) => setBookmarkFolderEditor({ ...bookmarkFolderEditor, value: event.target.value })} onKeyDown={(event) => { if (event.key === 'Escape') { event.preventDefault(); cancelBookmarkFolderEditor(); } }} aria-label={tr(settings.language, 'renameFolder')} /><button type="submit">✓</button><button type="button" onClick={cancelBookmarkFolderEditor}>×</button></form>
                  : <><div className="bookmark-table-name"><span className="bookmark-table-favicon"><Icon name="folder" /></span><span className="bookmark-table-copy"><strong>{folder.name}</strong><small>{tr(settings.language, 'folder')} · {folder.count}</small></span></div>
                    <span className="bookmark-table-url">{folderPathLabel(folder.id)}</span>
                    <div className="bookmark-table-actions"><button className="icon-button" type="button" title={tr(settings.language, 'renameFolder')} onClick={(event) => { event.stopPropagation(); renameBookmarkFolder(folder); }}>Aa</button><button className="icon-button" type="button" title={tr(settings.language, 'deleteFolder')} onClick={(event) => { event.stopPropagation(); deleteBookmarkFolder(folder); }}><Icon name="trash" /></button></div></>}
              </div>)}
              {directPageBookmarks.length ? directPageBookmarks.map((bookmark, index) => {
                const favicon = bookmarkFavicon(bookmark.url);
                return <div className={`bookmark-table-row ${selectedBookmarkId === bookmark.id ? 'bookmark-row-selected' : ''}`} role="row" key={bookmark.id} draggable onClick={() => setSelectedBookmarkId(bookmark.id)} onDoubleClick={() => openBookmarkInNewTab(bookmark.url)} onDragStart={(event) => { event.dataTransfer.effectAllowed = 'move'; event.dataTransfer.setData('text/plain', String(bookmark.id)); }} onDragOver={(event) => event.preventDefault()} onDrop={(event) => { event.preventDefault(); const id = Number(event.dataTransfer.getData('text/plain')); if (id > 0 && id !== bookmark.id) { const siblings = directPageBookmarks.filter((entry) => entry.folderId === bookmark.folderId); moveBookmarkToFolder(id, bookmark.folderId, Math.max(0, siblings.findIndex((entry) => entry.id === bookmark.id))); } }}>
                  <div className="bookmark-table-name"><span className="bookmark-table-favicon">{favicon ? <img src={favicon} alt="" /> : <Icon name="globe" />}</span><span className="bookmark-table-copy"><strong>{bookmark.title || bookmark.url}</strong><small>{folderPathLabel(bookmark.folderId)}</small></span></div>
                  <span className="bookmark-table-url" title={bookmark.url}>{bookmark.url}</span>
                  <div className="bookmark-table-actions"><select aria-label={`${tr(settings.language, 'moveToFolder')}: ${bookmark.title}`} value={bookmark.folderId ?? ''} onClick={(event) => event.stopPropagation()} onChange={(event) => moveBookmarkToFolder(bookmark.id, event.target.value ? Number(event.target.value) : null)}><option value="">{tr(settings.language, 'uncategorized')}</option>{bookmarkFolders.map((folder) => <option key={folder.id} value={folder.id}>{folderPathLabel(folder.id)}</option>)}</select><button className="icon-button" type="button" title={tr(settings.language, 'editBookmark')} onClick={(event) => { event.stopPropagation(); openBookmarkEditor(bookmark); }}>Aa</button><button className="icon-button" type="button" title={tr(settings.language, 'open')} onClick={(event) => { event.stopPropagation(); openBookmarkInNewTab(bookmark.url); }}><Icon name="forward" /></button><button className="icon-button" type="button" title={tr(settings.language, 'removeBookmark')} onClick={(event) => { event.stopPropagation(); void run(async () => { await bookmarkInvoke('remove', bookmark.id); await Promise.all([refreshBookmarks(bookmarkPageSearch), refreshBookmarkFolders()]); }); }}><Icon name="trash" /></button></div>
                </div>;
              }) : directFolders.length === 0 ? <div className="bookmark-page-empty"><Icon name="bookmark" /><strong>{bookmarkPageSearch ? tr(settings.language, 'noSearchResults') : tr(settings.language, 'noBookmarksInFolder')}</strong><span>{tr(settings.language, 'localOnly')}</span></div> : null}
            </div>
          </div>
        </div>
      </section>}
      {bookmarkEditor && <div className="bookmark-editor-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setBookmarkEditor(null); }}>
        <form className="bookmark-editor" role="dialog" aria-modal="true" onSubmit={(event) => { event.preventDefault(); saveBookmarkEditor(); }}>
          <h2>{tr(settings.language, bookmarkEditor.id === null ? 'addBookmark' : 'editBookmark')}</h2>
          <label>{tr(settings.language, 'bookmarkWebsite')}<input autoFocus value={bookmarkEditor.title} onChange={(event) => setBookmarkEditor({ ...bookmarkEditor, title: event.target.value })} maxLength={500} required /></label>
          <label>{tr(settings.language, 'bookmarkAddress')}<input value={bookmarkEditor.url} onChange={(event) => setBookmarkEditor({ ...bookmarkEditor, url: event.target.value })} maxLength={8192} required /></label>
          <label>{tr(settings.language, 'folder')}<select value={bookmarkEditor.folderId ?? ''} onChange={(event) => setBookmarkEditor({ ...bookmarkEditor, folderId: event.target.value ? Number(event.target.value) : null })}><option value="">{tr(settings.language, 'uncategorized')}</option>{bookmarkFolders.map((folder) => <option key={folder.id} value={folder.id}>{folderPathLabel(folder.id)}</option>)}</select></label>
          <div className="bookmark-editor-actions"><button className="subtle-button" type="button" onClick={() => setBookmarkEditor(null)}>{tr(settings.language, 'cancel')}</button><button className="primary-button" type="submit">{tr(settings.language, 'saveChanges')}</button></div>
        </form>
      </div>}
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
          <ThemeLogo className="welcome-mark" />
          <h1>Bagin</h1>
          <p>{tr(settings.language, 'welcome')}</p>
          <button type="button" onClick={() => { inputRef.current?.focus(); inputRef.current?.select(); }}>
            {tr(settings.language, 'focusAddress')} <kbd>Ctrl L</kbd>
          </button>
        </section>
      )}
    </main>
  );
}

export default App;
