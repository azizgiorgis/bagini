import { DatabaseSync } from 'node:sqlite';
import path from 'node:path';
import fs from 'node:fs';
import { randomUUID } from 'node:crypto';
import { DEFAULT_CHECK_UPDATES_ON_STARTUP, DEFAULT_CLEAR_DATA_ON_CLOSE, DEFAULT_SEARCH_ENGINE } from '../shared/default-settings.js';

const DEFAULT_MANUAL_LOCATION_ACCURACY = 100;
const MAX_MANUAL_LOCATION_LABEL_LENGTH = 80;
const isValidLatitude = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value) && value >= -90 && value <= 90;
const isValidLongitude = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value) && value >= -180 && value <= 180;
const isValidAccuracy = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value) && value >= 1 && value <= 100_000;

export type Settings = {
  searchEngine: string;
  clearDataOnClose: boolean;
  adBlockEnabled: boolean;
  checkUpdatesOnStartup: boolean;
  restoreLastTabs: boolean;
  setupComplete: boolean;
  language: 'tr' | 'en';
  theme: 'dark' | 'light' | 'system';
  bookmarkBarMode: 'always' | 'newtab' | 'never';
  accentColor: string;
  pageTranslationEnabled: boolean;
  translationTargetLanguage: 'tr' | 'en';
  translationNeverSites: string[];
  manualLocationEnabled: boolean;
  manualLocationLatitude: number | null;
  manualLocationLongitude: number | null;
  manualLocationAccuracy: number;
  manualLocationLabel: string;
  webauthnEnabled: boolean;
};
export type SearchEngine = { id: string; name: string; template: string; builtIn: boolean };
export type Bookmark = { id: number; title: string; url: string; folder: string | null; folderId: number | null; sortOrder: number; createdAt: string };
export type BookmarkFolder = { id: number; name: string; parentId: number | null; sortOrder: number; count: number };
export type TabInfo = { id: string; title: string; url: string; favicon?: string; security?: 'secure' | 'insecure' | 'certificate-bypass' | 'tls-error' | 'network-error'; translationStatus?: 'available' | 'downloading' | 'translating' | 'translated' | 'failed'; translationProgress?: number };
export type DownloadEntry = { id: number; url: string; path: string; fileName: string; status: string; startedAt: string; finishedAt: string | null; receivedBytes: number; totalBytes: number };
export type LoginCredentialRow = { id: number; origin: string; usernameCipher: Uint8Array; passwordCipher: Uint8Array; createdAt: string; updatedAt: string; lastUsedAt: string | null };
export type HistoryEntry = { id: number; title: string; url: string; visitedAt: string };
export type LauncherShortcut = { id: number; title: string; url: string };
export type SavedTab = { url: string; position: number; active: boolean };
export type SitePermissionName = 'notifications' | 'geolocation' | 'camera' | 'microphone' | 'clipboard-read' | 'clipboard-sanitized-write' | 'fullscreen' | 'pointerLock' | 'midi' | 'idle-detection' | 'window-management' | 'display-capture' | 'popups';
export type SitePermissionSetting = 'ask' | 'allow' | 'block';
export type SitePermissionRow = { origin: string; permission: SitePermissionName; setting: SitePermissionSetting; updatedAt: string };

function canonicalBookmarkUrl(value: string): string {
  const parsed = new URL(value);
  if (!['http:', 'https:', 'file:'].includes(parsed.protocol) || parsed.username || parsed.password) {
    throw new Error('Yer imi yalnızca kullanıcı bilgisi içermeyen HTTP, HTTPS veya yerel dosya adresi olabilir.');
  }
  return parsed.toString();
}

const defaultEngines: SearchEngine[] = [
  { id: 'duckduckgo', name: 'DuckDuckGo', template: 'https://duckduckgo.com/?q={query}', builtIn: true },
  { id: 'startpage', name: 'Startpage', template: 'https://www.startpage.com/sp/search?query={query}', builtIn: true },
  { id: 'brave', name: 'Brave Search', template: 'https://search.brave.com/search?q={query}', builtIn: true },
  { id: 'google', name: 'Google', template: 'https://www.google.com/search?q={query}', builtIn: true },
  { id: 'yandex', name: 'Yandex', template: 'https://yandex.com/search/?text={query}', builtIn: true },
];

const defaultShortcuts: Omit<LauncherShortcut, 'id'>[] = [
  { title: 'Facebook', url: 'https://www.facebook.com' },
  { title: 'X', url: 'https://x.com' },
  { title: 'ChatGPT', url: 'https://chatgpt.com' },
  { title: 'Gemini', url: 'https://gemini.google.com' },
  { title: 'Amazon', url: 'https://www.amazon.com.tr' },
  { title: 'Trendyol', url: 'https://www.trendyol.com' },
  { title: 'Ekşi Sözlük', url: 'https://eksisozluk.com' },
  { title: 'AI Rehber', url: 'https://airehber.com.tr' },
];

export class LocalDatabase {
  private readonly db: DatabaseSync;
  private cachedSettings: Settings | null = null;

  constructor(directory: string) {
    fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
    if (process.platform === 'linux') fs.chmodSync(directory, 0o700);
    // Legacy password rows are intentionally left inert on upgrade. They are
    // never read or deleted automatically, so other users' profile data stays intact.
    const databasePath = path.join(directory, 'bagini-electron.sqlite3');
    this.db = new DatabaseSync(databasePath);
    if (process.platform === 'linux') fs.chmodSync(databasePath, 0o600);
    this.db.exec(`
      PRAGMA journal_mode=WAL;
      PRAGMA foreign_keys=ON;
      PRAGMA secure_delete=ON;
      CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS search_engines (id TEXT PRIMARY KEY, name TEXT NOT NULL, template TEXT NOT NULL, built_in INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS bookmark_folders (id INTEGER PRIMARY KEY, name TEXT NOT NULL, parent_id INTEGER REFERENCES bookmark_folders(id) ON DELETE SET NULL, sort_order INTEGER NOT NULL DEFAULT 0);
      CREATE TABLE IF NOT EXISTS bookmarks (id INTEGER PRIMARY KEY, title TEXT NOT NULL, url TEXT NOT NULL UNIQUE, folder TEXT, folder_id INTEGER REFERENCES bookmark_folders(id) ON DELETE SET NULL, sort_order INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);
      CREATE TABLE IF NOT EXISTS history (id INTEGER PRIMARY KEY, title TEXT NOT NULL, url TEXT NOT NULL, visited_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);
      CREATE INDEX IF NOT EXISTS history_visited_at_idx ON history(visited_at DESC);
      CREATE TABLE IF NOT EXISTS downloads (id INTEGER PRIMARY KEY, url TEXT NOT NULL, path TEXT NOT NULL, file_name TEXT NOT NULL, status TEXT NOT NULL, started_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, finished_at TEXT);
      CREATE TABLE IF NOT EXISTS login_credentials (id INTEGER PRIMARY KEY, origin TEXT NOT NULL, username_cipher BLOB NOT NULL, password_cipher BLOB NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, last_used_at TEXT);
      CREATE INDEX IF NOT EXISTS login_credentials_origin_idx ON login_credentials(origin, last_used_at DESC);
      CREATE TABLE IF NOT EXISTS launcher_shortcuts (id INTEGER PRIMARY KEY, title TEXT NOT NULL, url TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS saved_tabs (position INTEGER PRIMARY KEY, url TEXT NOT NULL, active INTEGER NOT NULL DEFAULT 0);
      CREATE TABLE IF NOT EXISTS site_permissions (
        origin TEXT NOT NULL,
        permission TEXT NOT NULL,
        setting TEXT NOT NULL CHECK(setting IN ('ask','allow','block')),
        updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        PRIMARY KEY(origin, permission)
      );
    `);
    const folderSchema = this.db.prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name='bookmark_folders'").get() as { sql?: string } | undefined;
    if (folderSchema?.sql && /name\s+TEXT\s+NOT\s+NULL\s+UNIQUE/i.test(folderSchema.sql)) {
      this.db.exec(`
        BEGIN IMMEDIATE;
        CREATE TABLE bookmark_folders_v2 (
          id INTEGER PRIMARY KEY,
          name TEXT NOT NULL,
          parent_id INTEGER REFERENCES bookmark_folders_v2(id) ON DELETE SET NULL,
          sort_order INTEGER NOT NULL DEFAULT 0
        );
        INSERT INTO bookmark_folders_v2(id,name,parent_id,sort_order)
          SELECT id,name,parent_id,0 FROM bookmark_folders;
        DROP TABLE bookmark_folders;
        ALTER TABLE bookmark_folders_v2 RENAME TO bookmark_folders;
        COMMIT;
      `);
    }
    const folderColumns = new Set((this.db.prepare('PRAGMA table_info(bookmark_folders)').all() as { name: string }[]).map((column) => column.name));
    const bookmarkColumns = new Set((this.db.prepare('PRAGMA table_info(bookmarks)').all() as { name: string }[]).map((column) => column.name));
    if (!folderColumns.has('sort_order')) this.db.exec('ALTER TABLE bookmark_folders ADD COLUMN sort_order INTEGER NOT NULL DEFAULT 0');
    if (!bookmarkColumns.has('folder_id')) this.db.exec('ALTER TABLE bookmarks ADD COLUMN folder_id INTEGER REFERENCES bookmark_folders(id) ON DELETE SET NULL');
    if (!bookmarkColumns.has('sort_order')) this.db.exec('ALTER TABLE bookmarks ADD COLUMN sort_order INTEGER NOT NULL DEFAULT 0');
    this.db.exec(`
      CREATE UNIQUE INDEX IF NOT EXISTS bookmark_folders_sibling_idx ON bookmark_folders(COALESCE(parent_id,0),name);
      CREATE INDEX IF NOT EXISTS bookmarks_folder_order_idx ON bookmarks(folder_id,sort_order,title);
    `);
    this.migrateLegacyBookmarkFolders();
    const downloadColumns = new Set((this.db.prepare('PRAGMA table_info(downloads)').all() as { name: string }[]).map((column) => column.name));
    if (!downloadColumns.has('received_bytes')) this.db.exec('ALTER TABLE downloads ADD COLUMN received_bytes INTEGER NOT NULL DEFAULT 0');
    if (!downloadColumns.has('total_bytes')) this.db.exec('ALTER TABLE downloads ADD COLUMN total_bytes INTEGER NOT NULL DEFAULT 0');
    const hadPreviousSettings = Number((this.db.prepare('SELECT COUNT(*) AS count FROM settings').get() as { count: number }).count) > 0;
    const setDefault = this.db.prepare('INSERT OR IGNORE INTO settings(key,value) VALUES (?,?)');
    setDefault.run('search_engine', DEFAULT_SEARCH_ENGINE);
    // History is the normal mode. The pause-recording mode is transient and
    // intentionally never persisted between launches.
    this.db.prepare("DELETE FROM settings WHERE key='history_enabled'").run();
    setDefault.run('clear_data_on_close', String(DEFAULT_CLEAR_DATA_ON_CLOSE));
    setDefault.run('ad_block_enabled', 'true');
    setDefault.run('language', 'tr');
    setDefault.run('theme', 'system');
    setDefault.run('page_translation_enabled', 'true');
    setDefault.run('translation_never_sites', '[]');
    setDefault.run('check_updates_on_startup', String(DEFAULT_CHECK_UPDATES_ON_STARTUP));
    setDefault.run('restore_last_tabs', 'false');
    setDefault.run('webauthn_enabled', 'false');
    setDefault.run('setup_complete', String(hadPreviousSettings));
    const addEngine = this.db.prepare('INSERT OR IGNORE INTO search_engines(id,name,template,built_in) VALUES (?,?,?,1)');
    for (const engine of defaultEngines) addEngine.run(engine.id, engine.name, engine.template);
    const shortcutsSeeded = (this.db.prepare("SELECT value FROM settings WHERE key='launcher_shortcuts_seeded'").get() as { value?: string } | undefined)?.value === 'true';
    if (!shortcutsSeeded) {
      const addShortcut = this.db.prepare('INSERT INTO launcher_shortcuts(title,url) VALUES (?,?)');
      for (const shortcut of defaultShortcuts) addShortcut.run(shortcut.title, shortcut.url);
      setDefault.run('launcher_shortcuts_seeded', 'true');
    }
    this.db.exec("UPDATE downloads SET status='interrupted', finished_at=CURRENT_TIMESTAMP WHERE status IN ('downloading','paused')");
  }

  settings(): Settings {
    if (this.cachedSettings) {
      return { ...this.cachedSettings, translationNeverSites: [...this.cachedSettings.translationNeverSites] };
    }
    const rows = this.db.prepare('SELECT key,value FROM settings').all() as { key: string; value: string }[];
    const values = new Map(rows.map((row) => [row.key, row.value]));
    const language = values.get('language') === 'en' ? 'en' : 'tr';
    const parsed: Settings = {
      searchEngine: values.get('search_engine') ?? DEFAULT_SEARCH_ENGINE,
      clearDataOnClose: (values.get('clear_data_on_close') ?? String(DEFAULT_CLEAR_DATA_ON_CLOSE)) === 'true',
      adBlockEnabled: values.get('ad_block_enabled') !== 'false',
      checkUpdatesOnStartup: (values.get('check_updates_on_startup') ?? String(DEFAULT_CHECK_UPDATES_ON_STARTUP)) === 'true',
      restoreLastTabs: values.get('restore_last_tabs') === 'true',
      setupComplete: values.get('setup_complete') === 'true',
      language,
      theme: values.get('theme') === 'dark' || values.get('theme') === 'light' ? values.get('theme') as 'dark' | 'light' : 'system',
      bookmarkBarMode: values.get('bookmark_bar_mode') === 'never' || values.get('bookmark_bar_mode') === 'newtab' ? values.get('bookmark_bar_mode') as 'newtab' | 'never' : 'always',
      accentColor: typeof values.get('accent_color') === 'string' && /^#[0-9a-fA-F]{6}$/.test(values.get('accent_color')!) ? values.get('accent_color')! : '#4849f5',
      pageTranslationEnabled: values.get('page_translation_enabled') !== 'false',
      translationTargetLanguage: values.get('translation_target_language') === 'en' ? 'en' : 'tr',
      translationNeverSites: (() => { try { const sites = JSON.parse(values.get('translation_never_sites') ?? '[]'); return Array.isArray(sites) ? sites.filter((site): site is string => typeof site === 'string' && /^[a-z0-9.-]{1,253}$/i.test(site)) : []; } catch { return []; } })(),
      manualLocationEnabled: values.get('manual_location_enabled') === 'true',
      manualLocationLatitude: (() => {
        const raw = values.get('manual_location_latitude');
        if (raw === undefined || raw === '') return null;
        const parsed = Number(raw);
        return isValidLatitude(parsed) ? parsed : null;
      })(),
      manualLocationLongitude: (() => {
        const raw = values.get('manual_location_longitude');
        if (raw === undefined || raw === '') return null;
        const parsed = Number(raw);
        return isValidLongitude(parsed) ? parsed : null;
      })(),
      manualLocationAccuracy: (() => {
        const raw = values.get('manual_location_accuracy');
        if (raw === undefined || raw === '') return DEFAULT_MANUAL_LOCATION_ACCURACY;
        const parsed = Number(raw);
        return isValidAccuracy(parsed) ? parsed : DEFAULT_MANUAL_LOCATION_ACCURACY;
      })(),
      manualLocationLabel: (values.get('manual_location_label') ?? '').slice(0, MAX_MANUAL_LOCATION_LABEL_LENGTH),
      webauthnEnabled: values.get('webauthn_enabled') === 'true',
    };
    this.cachedSettings = parsed;
    return { ...parsed, translationNeverSites: [...parsed.translationNeverSites] };
  }

  updateSettings(values: Partial<Settings>): Settings {
    const known = new Set(['searchEngine', 'clearDataOnClose', 'adBlockEnabled', 'checkUpdatesOnStartup', 'restoreLastTabs', 'setupComplete', 'language', 'theme', 'bookmarkBarMode', 'accentColor', 'pageTranslationEnabled', 'translationTargetLanguage', 'translationNeverSites', 'manualLocationEnabled', 'manualLocationLatitude', 'manualLocationLongitude', 'manualLocationAccuracy', 'manualLocationLabel', 'webauthnEnabled']);
    if (Object.keys(values).some((key) => !known.has(key))) throw new Error('Bilinmeyen ayar alanı.');
    if (values.searchEngine !== undefined && (typeof values.searchEngine !== 'string' || !this.searchEngines().some((engine) => engine.id === values.searchEngine))) throw new Error('Arama motoru seçimi geçersiz.');
    for (const key of ['clearDataOnClose', 'adBlockEnabled', 'checkUpdatesOnStartup', 'restoreLastTabs', 'setupComplete', 'pageTranslationEnabled', 'manualLocationEnabled', 'webauthnEnabled'] as const) {
      if (values[key] !== undefined && typeof values[key] !== 'boolean') throw new Error(`${key} ayarı boolean olmalı.`);
    }
    if (values.manualLocationLatitude !== undefined && values.manualLocationLatitude !== null && !isValidLatitude(values.manualLocationLatitude)) {
      throw new Error('Enlem -90 ile 90 arasında olmalı.');
    }
    if (values.manualLocationLongitude !== undefined && values.manualLocationLongitude !== null && !isValidLongitude(values.manualLocationLongitude)) {
      throw new Error('Boylam -180 ile 180 arasında olmalı.');
    }
    if (values.manualLocationAccuracy !== undefined && !isValidAccuracy(values.manualLocationAccuracy)) {
      throw new Error('Konum doğruluğu 1 ile 100000 metre arasında olmalı.');
    }
    if (values.manualLocationLabel !== undefined && (typeof values.manualLocationLabel !== 'string' || values.manualLocationLabel.length > MAX_MANUAL_LOCATION_LABEL_LENGTH)) {
      throw new Error('Konum etiketi geçersiz.');
    }
    if (values.language !== undefined && values.language !== 'tr' && values.language !== 'en') throw new Error('Dil seçimi geçersiz.');
    if (values.translationTargetLanguage !== undefined && values.translationTargetLanguage !== 'tr' && values.translationTargetLanguage !== 'en') throw new Error('Çeviri hedef dili geçersiz.');
    if (values.theme !== undefined && !['dark', 'light', 'system'].includes(values.theme)) throw new Error('Tema seçimi geçersiz.');
    if (values.bookmarkBarMode !== undefined && !['always', 'newtab', 'never'].includes(values.bookmarkBarMode)) throw new Error('Yer imleri çubuğu seçimi geçersiz.');
    if (values.accentColor !== undefined && (typeof values.accentColor !== 'string' || !/^#[0-9a-fA-F]{6}$/.test(values.accentColor))) throw new Error('Vurgu rengi geçersiz.');
    if (values.translationNeverSites !== undefined && (!Array.isArray(values.translationNeverSites) || values.translationNeverSites.length > 500 || values.translationNeverSites.some((site) => typeof site !== 'string' || !/^[a-z0-9.-]{1,253}$/i.test(site)))) throw new Error('Çevrilmeyecek site listesi geçersiz.');
    const set = this.db.prepare('INSERT INTO settings(key,value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value');
    if (values.searchEngine) set.run('search_engine', values.searchEngine);
    if (values.clearDataOnClose !== undefined) set.run('clear_data_on_close', String(values.clearDataOnClose));
    if (values.adBlockEnabled !== undefined) set.run('ad_block_enabled', String(values.adBlockEnabled));
    if (values.checkUpdatesOnStartup !== undefined) set.run('check_updates_on_startup', String(values.checkUpdatesOnStartup));
    if (values.restoreLastTabs !== undefined) set.run('restore_last_tabs', String(values.restoreLastTabs));
    if (values.setupComplete !== undefined) set.run('setup_complete', String(values.setupComplete));
    if (values.language) set.run('language', values.language);
    if (values.theme) set.run('theme', values.theme);
    if (values.bookmarkBarMode) set.run('bookmark_bar_mode', values.bookmarkBarMode);
    if (values.accentColor) set.run('accent_color', values.accentColor.toLowerCase());
    if (values.pageTranslationEnabled !== undefined) set.run('page_translation_enabled', String(values.pageTranslationEnabled));
    if (values.translationTargetLanguage !== undefined) set.run('translation_target_language', values.translationTargetLanguage);
    if (values.translationNeverSites !== undefined) set.run('translation_never_sites', JSON.stringify([...new Set(values.translationNeverSites.map((site) => site.toLowerCase()))]));
    if (values.manualLocationEnabled !== undefined) set.run('manual_location_enabled', String(values.manualLocationEnabled));
    if (values.manualLocationLatitude !== undefined) set.run('manual_location_latitude', values.manualLocationLatitude === null ? '' : String(values.manualLocationLatitude));
    if (values.manualLocationLongitude !== undefined) set.run('manual_location_longitude', values.manualLocationLongitude === null ? '' : String(values.manualLocationLongitude));
    if (values.manualLocationAccuracy !== undefined) set.run('manual_location_accuracy', String(values.manualLocationAccuracy));
    if (values.manualLocationLabel !== undefined) set.run('manual_location_label', values.manualLocationLabel.trim().slice(0, MAX_MANUAL_LOCATION_LABEL_LENGTH));
    if (values.webauthnEnabled !== undefined) set.run('webauthn_enabled', String(values.webauthnEnabled));
    this.cachedSettings = null;
    return this.settings();
  }

  searchEngines(): SearchEngine[] {
    return this.db.prepare('SELECT id,name,template,built_in AS builtIn FROM search_engines ORDER BY built_in DESC,name COLLATE NOCASE').all() as unknown as SearchEngine[];
  }

  addSearchEngine(name: string, template: string): SearchEngine {
    const cleanedName = name.trim();
    if (!cleanedName || cleanedName.length > 60 || template.length > 1024 || !template.includes('{query}') || !template.startsWith('https://')) throw new Error('HTTPS arama şablonu {query} içermeli.');
    const parsed = new URL(template.replace('{query}', 'bagin'));
    if (parsed.protocol !== 'https:' || parsed.username || parsed.password) throw new Error('Güvenli HTTPS arama adresi gerekli.');
    const engine = { id: `custom-${randomUUID()}`, name: cleanedName, template, builtIn: false };
    this.db.prepare('INSERT INTO search_engines(id,name,template,built_in) VALUES (?,?,?,0)').run(engine.id, engine.name, template);
    return engine;
  }

  removeSearchEngine(id: string) {
    if (this.settings().searchEngine === id) this.updateSettings({ searchEngine: DEFAULT_SEARCH_ENGINE });
    this.db.prepare('DELETE FROM search_engines WHERE id=? AND built_in=0').run(id);
  }

  searchUrl(input: string): string {
    const template = this.searchEngines().find((engine) => engine.id === this.settings().searchEngine)?.template ?? defaultEngines.find((engine) => engine.id === DEFAULT_SEARCH_ENGINE)!.template;
    return template.replace('{query}', encodeURIComponent(input));
  }

  savedTabs(): SavedTab[] {
    return this.db.prepare('SELECT url,position,active FROM saved_tabs ORDER BY position').all().map((row) => {
      const item = row as { url: string; position: number; active: number };
      return { url: item.url, position: item.position, active: item.active === 1 };
    });
  }

  saveOpenTabs(items: { url: string; active: boolean }[]) {
    const safe = items.slice(0, 100).filter((item) => item.url === 'bagini://newtab' || Boolean(isSafeWebAddress(item.url)));
    this.db.exec('BEGIN IMMEDIATE');
    try {
      this.db.exec('DELETE FROM saved_tabs');
      const insert = this.db.prepare('INSERT INTO saved_tabs(position,url,active) VALUES (?,?,?)');
      safe.forEach((item, position) => insert.run(position, item.url, Number(item.active)));
      this.db.exec('COMMIT');
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }

  clearSavedTabs() { this.db.exec('DELETE FROM saved_tabs'); }

  launcherShortcuts(): LauncherShortcut[] {
    return this.db.prepare('SELECT id,title,url FROM launcher_shortcuts ORDER BY id LIMIT 12').all() as LauncherShortcut[];
  }

  addLauncherShortcut(title: string, address: string): LauncherShortcut[] {
    const cleanedTitle = title.trim();
    if (!cleanedTitle || cleanedTitle.length > 60 || address.length > 2048) throw new Error('Kısayol başlığı veya adresi geçersiz.');
    const parsed = isSafeWebAddress(address);
    if (!parsed) throw new Error('Kısayol yalnızca HTTP veya HTTPS adresi olabilir.');
    if (this.launcherShortcuts().length >= 12) throw new Error('En fazla 12 kısayol eklenebilir.');
    this.db.prepare('INSERT INTO launcher_shortcuts(title,url) VALUES (?,?)').run(cleanedTitle, parsed.toString());
    return this.launcherShortcuts();
  }

  removeLauncherShortcut(id: number): LauncherShortcut[] {
    if (!Number.isSafeInteger(id) || id <= 0) throw new Error('Kısayol kimliği geçersiz.');
    this.db.prepare('DELETE FROM launcher_shortcuts WHERE id=?').run(id);
    return this.launcherShortcuts();
  }

  private ensureBookmarkFolderPath(value: string, startingParentId: number | null = null): number {
    const names = value.split(/\s+\/\s+/).map((part) => part.trim()).filter(Boolean);
    if (!names.length || names.some((name) => name.length > 80)) throw new Error('Yer imi klasör yolu geçersiz.');
    let parentId = startingParentId;
    for (const name of names) {
      let folder = this.db.prepare('SELECT id FROM bookmark_folders WHERE parent_id IS ? AND name=?').get(parentId, name) as { id: number } | undefined;
      if (!folder) {
        const sortOrder = Number((this.db.prepare('SELECT COALESCE(MAX(sort_order),-1)+1 AS next FROM bookmark_folders WHERE parent_id IS ?').get(parentId) as { next: number }).next);
        this.db.prepare('INSERT INTO bookmark_folders(name,parent_id,sort_order) VALUES (?,?,?)').run(name, parentId, sortOrder);
        folder = this.db.prepare('SELECT id FROM bookmark_folders WHERE parent_id IS ? AND name=?').get(parentId, name) as { id: number };
      }
      parentId = Number(folder.id);
    }
    return parentId!;
  }

  private bookmarkFolderPath(folderId: number | null): string | null {
    if (folderId === null) return null;
    const row = this.db.prepare(`
      WITH RECURSIVE path(id,parent_id,name,depth) AS (
        SELECT id,parent_id,name,0 FROM bookmark_folders WHERE id=?
        UNION ALL SELECT parent.id,parent.parent_id,parent.name,path.depth+1
          FROM bookmark_folders parent JOIN path ON path.parent_id=parent.id
      ) SELECT group_concat(name,' / ') AS value FROM (SELECT name FROM path ORDER BY depth DESC)
    `).get(folderId) as { value: string | null };
    return row.value;
  }

  private resolveBookmarkFolder(folder: number | string | null): number | null {
    if (folder === null || folder === '') return null;
    if (typeof folder === 'number') {
      if (!Number.isSafeInteger(folder) || folder <= 0 || !this.db.prepare('SELECT 1 FROM bookmark_folders WHERE id=?').get(folder)) throw new Error('Yer imi klasörü bulunamadı.');
      return folder;
    }
    return this.ensureBookmarkFolderPath(folder);
  }

  private findBookmarkFolderPath(value: string): number | null {
    const names = value.split(/\s+\/\s+/).map((part) => part.trim()).filter(Boolean);
    if (!names.length) return null;
    let parentId: number | null = null;
    for (const name of names) {
      const folder = this.db.prepare('SELECT id FROM bookmark_folders WHERE parent_id IS ? AND name=?').get(parentId, name) as { id: number } | undefined;
      if (!folder) return null;
      parentId = Number(folder.id);
    }
    return parentId;
  }

  private bookmarkFolderPathCte() {
    return `WITH RECURSIVE folder_paths(id,parent_id,name,path) AS (
      SELECT id,parent_id,name,name FROM bookmark_folders WHERE parent_id IS NULL
      UNION ALL SELECT child.id,child.parent_id,child.name,folder_paths.path || ' / ' || child.name
        FROM bookmark_folders child JOIN folder_paths ON child.parent_id=folder_paths.id
    )`;
  }

  private migrateLegacyBookmarkFolders() {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const existing = this.db.prepare('SELECT id,name,parent_id AS parentId FROM bookmark_folders ORDER BY id').all() as { id: number; name: string; parentId: number | null }[];
      for (const folder of existing) {
        if (folder.parentId === null && /\s+\/\s+/.test(folder.name)) {
          const newId = this.ensureBookmarkFolderPath(folder.name);
          if (newId !== folder.id) {
            this.db.prepare('UPDATE bookmarks SET folder_id=? WHERE folder_id=?').run(newId, folder.id);
            this.db.prepare('UPDATE bookmark_folders SET parent_id=? WHERE parent_id=?').run(newId, folder.id);
            this.db.prepare('DELETE FROM bookmark_folders WHERE id=?').run(folder.id);
          }
        }
      }
      const legacy = this.db.prepare('SELECT id,folder FROM bookmarks WHERE folder IS NOT NULL AND folder_id IS NULL').all() as { id: number; folder: string }[];
      for (const row of legacy) {
        const folderId = this.ensureBookmarkFolderPath(row.folder);
        this.db.prepare('UPDATE bookmarks SET folder_id=? WHERE id=?').run(folderId, row.id);
      }
      this.db.exec('COMMIT');
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }

  bookmarks(search = ''): Bookmark[] {
    const query = `%${search}%`;
    return this.db.prepare(`${this.bookmarkFolderPathCte()}
      SELECT b.id,b.title,b.url,fp.path AS folder,b.folder_id AS folderId,b.sort_order AS sortOrder,b.created_at AS createdAt
      FROM bookmarks b LEFT JOIN folder_paths fp ON fp.id=b.folder_id
      WHERE b.title LIKE ? OR b.url LIKE ? OR COALESCE(fp.path,'') LIKE ?
      ORDER BY COALESCE(b.folder_id,0),b.sort_order,b.title COLLATE NOCASE
    `).all(query, query, query) as Bookmark[];
  }

  bookmarkByUrl(url: string): Bookmark | null {
    let canonical: string;
    try { canonical = canonicalBookmarkUrl(url); } catch { return null; }
    return this.db.prepare(`${this.bookmarkFolderPathCte()}
      SELECT b.id,b.title,b.url,fp.path AS folder,b.folder_id AS folderId,b.sort_order AS sortOrder,b.created_at AS createdAt
      FROM bookmarks b LEFT JOIN folder_paths fp ON fp.id=b.folder_id WHERE b.url=? LIMIT 1
    `).get(canonical) as Bookmark | undefined ?? null;
  }

  addressSuggestions(search: string): { title: string; url: string; source: 'bookmark' | 'history'; visitCount?: number; lastVisitAt?: number }[] {
    const query = `%${search.trim()}%`;
    const bookmarks = this.db.prepare(`SELECT title,url FROM bookmarks WHERE title LIKE ? OR url LIKE ? ORDER BY title COLLATE NOCASE LIMIT 12`).all(query, query) as { title: string; url: string }[];
    const history = this.db.prepare(`
      SELECT h.url,(SELECT latest.title FROM history latest WHERE latest.url=h.url ORDER BY latest.id DESC LIMIT 1) AS title,
        COUNT(*) AS visitCount,MAX(h.visited_at) AS lastVisitedAt
      FROM history h WHERE h.title LIKE ? OR h.url LIKE ? GROUP BY h.url ORDER BY MAX(h.id) DESC LIMIT 20
    `).all(query, query) as { title: string; url: string; visitCount: number; lastVisitedAt: string }[];
    const unique = new Map<string, { title: string; url: string; source: 'bookmark' | 'history'; visitCount?: number; lastVisitAt?: number }>();
    for (const row of bookmarks) unique.set(row.url, { ...row, source: 'bookmark' });
    for (const row of history) {
      const lastVisitAt = Date.parse(`${row.lastVisitedAt.replace(' ', 'T')}Z`);
      const stats = { visitCount: Number(row.visitCount), lastVisitAt: Number.isFinite(lastVisitAt) ? lastVisitAt : undefined };
      const bookmark = unique.get(row.url);
      unique.set(row.url, bookmark ? { ...bookmark, ...stats } : { title: row.title, url: row.url, source: 'history', ...stats });
    }
    return [...unique.values()];
  }

  addBookmark(title: string, url: string, folder: number | string | null = null) {
    if (title.length > 500 || url.length > 8192 || (typeof folder === 'string' && folder.length > 500)) throw new Error('Yer imi alanı izin verilen uzunluğu aşıyor.');
    const canonical = canonicalBookmarkUrl(url);
    const folderId = this.resolveBookmarkFolder(folder);
    const next = Number((this.db.prepare('SELECT COALESCE(MAX(sort_order),-1)+1 AS next FROM bookmarks WHERE folder_id IS ?').get(folderId) as { next: number }).next);
    this.db.prepare(`INSERT INTO bookmarks(title,url,folder,folder_id,sort_order) VALUES (?,?,?,?,?)
      ON CONFLICT(url) DO UPDATE SET title=excluded.title,folder=excluded.folder,folder_id=excluded.folder_id,sort_order=excluded.sort_order`)
      .run(title, canonical, this.bookmarkFolderPath(folderId), folderId, next);
  }

  removeBookmark(id: number) { this.db.prepare('DELETE FROM bookmarks WHERE id=?').run(id); }
  bookmarkFolders(): BookmarkFolder[] {
    return this.db.prepare(`
      WITH RECURSIVE descendants(root_id,descendant_id) AS (
        SELECT id,id FROM bookmark_folders
        UNION ALL SELECT descendants.root_id,child.id FROM descendants JOIN bookmark_folders child ON child.parent_id=descendants.descendant_id
      )
      SELECT folder.id,folder.name,folder.parent_id AS parentId,folder.sort_order AS sortOrder,
        COUNT(bookmark.id) AS count
      FROM bookmark_folders folder
      LEFT JOIN descendants ON descendants.root_id=folder.id
      LEFT JOIN bookmarks bookmark ON bookmark.folder_id=descendants.descendant_id
      GROUP BY folder.id
      ORDER BY COALESCE(folder.parent_id,0),folder.sort_order,folder.name COLLATE NOCASE
    `).all() as BookmarkFolder[];
  }
  addBookmarkFolder(name: string, parentId: number | null = null) {
    const cleaned = name.trim().replace(/[\\/]+/g, ' ').slice(0, 80);
    if (!cleaned) throw new Error('Klasör adı boş olamaz.');
    if (parentId !== null && (!Number.isSafeInteger(parentId) || parentId <= 0 || !this.db.prepare('SELECT 1 FROM bookmark_folders WHERE id=?').get(parentId))) throw new Error('Üst klasör bulunamadı.');
    const next = Number((this.db.prepare('SELECT COALESCE(MAX(sort_order),-1)+1 AS next FROM bookmark_folders WHERE parent_id IS ?').get(parentId) as { next: number }).next);
    this.db.prepare('INSERT INTO bookmark_folders(name,parent_id,sort_order) VALUES (?,?,?) ON CONFLICT DO NOTHING').run(cleaned, parentId, next);
    const folder = this.db.prepare('SELECT id FROM bookmark_folders WHERE parent_id IS ? AND name=?').get(parentId, cleaned) as { id: number } | undefined;
    return folder?.id ?? null;
  }
  renameBookmarkFolder(id: number, name: string) {
    const cleaned = name.trim().replace(/[\\/]+/g, ' ').slice(0, 80);
    if (!Number.isSafeInteger(id) || id <= 0 || !cleaned) throw new Error('Klasör bilgisi geçersiz.');
    if (!this.db.prepare('SELECT 1 FROM bookmark_folders WHERE id=?').get(id)) throw new Error('Klasör bulunamadı.');
    this.db.prepare('UPDATE bookmark_folders SET name=? WHERE id=?').run(cleaned, id);
    this.db.prepare('UPDATE bookmarks SET folder=? WHERE folder_id=?').run(this.bookmarkFolderPath(id), id);
  }
  removeBookmarkFolder(id: number) {
    if (!Number.isSafeInteger(id) || id <= 0) return;
    const folder = this.db.prepare('SELECT id,parent_id AS parentId FROM bookmark_folders WHERE id=?').get(id) as { id: number; parentId: number | null } | undefined;
    if (!folder) return;
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const children = this.db.prepare('SELECT id FROM bookmark_folders WHERE parent_id=? ORDER BY sort_order,name').all(id) as { id: number }[];
      let nextFolder = Number((this.db.prepare('SELECT COALESCE(MAX(sort_order),-1)+1 AS next FROM bookmark_folders WHERE parent_id IS ?').get(folder.parentId) as { next: number }).next);
      for (const child of children) this.db.prepare('UPDATE bookmark_folders SET parent_id=?,sort_order=? WHERE id=?').run(folder.parentId, nextFolder++, child.id);
      const nextBookmark = Number((this.db.prepare('SELECT COALESCE(MAX(sort_order),-1)+1 AS next FROM bookmarks WHERE folder_id IS ?').get(folder.parentId) as { next: number }).next);
      this.db.prepare('UPDATE bookmarks SET folder_id=?,sort_order=? WHERE folder_id=?').run(folder.parentId, nextBookmark, id);
      this.db.prepare('DELETE FROM bookmark_folders WHERE id=?').run(id);
      const all = this.db.prepare('SELECT id,folder_id AS folderId FROM bookmarks').all() as { id: number; folderId: number | null }[];
      for (const row of all) this.db.prepare('UPDATE bookmarks SET folder=? WHERE id=?').run(this.bookmarkFolderPath(row.folderId), row.id);
      this.db.exec('COMMIT');
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }
  removeBookmarkFolderByName(name: string) {
    const folderId = this.findBookmarkFolderPath(name);
    if (folderId !== null) this.removeBookmarkFolder(folderId);
  }
  updateBookmark(id: number, title: string, url: string, folder: number | string | null) {
    if (!Number.isSafeInteger(id) || id <= 0 || title.trim().length > 500 || url.length > 8192) throw new Error('Yer imi bilgisi geçersiz.');
    const canonical = canonicalBookmarkUrl(url);
    const folderId = this.resolveBookmarkFolder(folder);
    const result = this.db.prepare('UPDATE bookmarks SET title=?,url=?,folder=?,folder_id=? WHERE id=?').run(title.trim(), canonical, this.bookmarkFolderPath(folderId), folderId, id);
    if (!result.changes) throw new Error('Yer imi bulunamadı.');
  }
  moveBookmark(id: number, folder: number | string | null, position?: number) {
    if (!Number.isSafeInteger(id) || id <= 0 || (typeof folder === 'string' && folder.length > 500)) throw new Error('Yer imi taşıma bilgisi geçersiz.');
    const folderId = this.resolveBookmarkFolder(folder);
    const rows = this.db.prepare('SELECT id FROM bookmarks WHERE folder_id IS ? AND id<>? ORDER BY sort_order,title COLLATE NOCASE').all(folderId, id) as { id: number }[];
    const index = Number.isSafeInteger(position) ? Math.max(0, Math.min(Number(position), rows.length)) : rows.length;
    rows.splice(index, 0, { id });
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const result = this.db.prepare('UPDATE bookmarks SET folder_id=?,folder=? WHERE id=?').run(folderId, this.bookmarkFolderPath(folderId), id);
      if (!result.changes) throw new Error('Yer imi bulunamadı.');
      const reorder = this.db.prepare('UPDATE bookmarks SET sort_order=? WHERE id=?');
      rows.forEach((row, order) => reorder.run(order, row.id));
      this.db.exec('COMMIT');
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }
  loginCredentials(): LoginCredentialRow[] {
    return this.db.prepare('SELECT id,origin,username_cipher AS usernameCipher,password_cipher AS passwordCipher,created_at AS createdAt,updated_at AS updatedAt,last_used_at AS lastUsedAt FROM login_credentials ORDER BY COALESCE(last_used_at,updated_at) DESC,id DESC').all().map((row) => {
      const value = row as Record<string, unknown>;
      return { id: Number(value.id), origin: String(value.origin), usernameCipher: new Uint8Array(value.usernameCipher as Uint8Array), passwordCipher: new Uint8Array(value.passwordCipher as Uint8Array), createdAt: String(value.createdAt), updatedAt: String(value.updatedAt), lastUsedAt: typeof value.lastUsedAt === 'string' ? value.lastUsedAt : null };
    });
  }
  addLoginCredential(origin: string, usernameCipher: Uint8Array, passwordCipher: Uint8Array, at: string): number {
    const result = this.db.prepare('INSERT INTO login_credentials(origin,username_cipher,password_cipher,created_at,updated_at,last_used_at) VALUES (?,?,?,?,?,NULL)').run(origin, usernameCipher, passwordCipher, at, at);
    return Number(result.lastInsertRowid);
  }
  updateLoginCredential(id: number, usernameCipher: Uint8Array, passwordCipher: Uint8Array, at: string): void { this.db.prepare('UPDATE login_credentials SET username_cipher=?,password_cipher=?,updated_at=? WHERE id=?').run(usernameCipher, passwordCipher, at, id); }
  markLoginCredentialUsed(id: number, at: string): void { this.db.prepare('UPDATE login_credentials SET last_used_at=? WHERE id=?').run(at, id); }
  deleteLoginCredential(id: number): void { this.db.prepare('DELETE FROM login_credentials WHERE id=?').run(id); }
  clearLoginCredentials(): void { this.db.prepare('DELETE FROM login_credentials').run(); }
  downloads(): DownloadEntry[] { return this.db.prepare('SELECT id,url,path,file_name AS fileName,status,started_at AS startedAt,finished_at AS finishedAt,received_bytes AS receivedBytes,total_bytes AS totalBytes FROM downloads ORDER BY id DESC').all() as DownloadEntry[]; }
  download(id: number): DownloadEntry | null {
    return (this.db.prepare('SELECT id,url,path,file_name AS fileName,status,started_at AS startedAt,finished_at AS finishedAt,received_bytes AS receivedBytes,total_bytes AS totalBytes FROM downloads WHERE id=?').get(id) as DownloadEntry | undefined) ?? null;
  }

  history(search = ''): HistoryEntry[] {
    const query = `%${search}%`;
    return this.db.prepare(`
      SELECT id,title,url,visited_at AS visitedAt FROM history
      WHERE title LIKE ? OR url LIKE ? ORDER BY id DESC LIMIT 1000
    `).all(query, query) as HistoryEntry[];
  }

  removeHistoryEntry(id: number) { this.db.prepare('DELETE FROM history WHERE id=?').run(id); }
  removeHistoryEntries(ids: ReadonlyArray<number>): number {
    const valid = [...new Set(ids.filter((id) => Number.isSafeInteger(id) && id > 0))];
    if (!valid.length) return 0;
    const stmt = this.db.prepare('DELETE FROM history WHERE id=?');
    let removed = 0;
    this.db.exec('BEGIN IMMEDIATE');
    try {
      for (const id of valid) {
        const result = stmt.run(id);
        removed += Number(result.changes ?? 0);
      }
      this.db.exec('COMMIT');
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
    return removed;
  }
  clearHistory() { this.db.prepare('DELETE FROM history').run(); }

  importBookmarks(items: { title: string; url: string; folder?: string | null }[]) {
    const insert = this.db.prepare('INSERT OR IGNORE INTO bookmarks(title,url,folder,folder_id,sort_order) VALUES (?,?,?,?,?)');
    this.db.exec('BEGIN IMMEDIATE');
    try {
      for (const row of items) {
        const url = new URL(row.url);
        if (!['https:', 'http:'].includes(url.protocol) || row.title.length > 500 || (row.folder && row.folder.length > 2048)) throw new Error('Yer imi içe aktarma satırı geçersiz.');
        const folderId = row.folder ? this.ensureBookmarkFolderPath(row.folder) : null;
        const next = Number((this.db.prepare('SELECT COALESCE(MAX(sort_order),-1)+1 AS next FROM bookmarks WHERE folder_id IS ?').get(folderId) as { next: number }).next);
        insert.run(row.title, url.toString(), this.bookmarkFolderPath(folderId), folderId, next);
      }
      this.db.exec('COMMIT');
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
    return items.length;
  }

  exportBookmarksHtml(): string {
    const folders = this.bookmarkFolders();
    const bookmarks = this.bookmarks();
    const escape = (value: string) => value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
    const children = new Map<number | null, BookmarkFolder[]>();
    for (const folder of folders) children.set(folder.parentId, [...(children.get(folder.parentId) ?? []), folder]);
    const entries = new Map<number | null, Bookmark[]>();
    for (const bookmark of bookmarks) entries.set(bookmark.folderId, [...(entries.get(bookmark.folderId) ?? []), bookmark]);
    const render = (parentId: number | null): string => {
      const childFolders = (children.get(parentId) ?? []).map((folder) =>
        `<DT><H3>${escape(folder.name)}</H3>\n<DL><p>\n${render(folder.id)}</DL><p>`).join('\n');
      const links = (entries.get(parentId) ?? []).map((bookmark) => `<DT><A HREF="${escape(bookmark.url)}">${escape(bookmark.title)}</A>`).join('\n');
      return [childFolders, links].filter(Boolean).join('\n');
    };
    return `<!DOCTYPE NETSCAPE-Bookmark-file-1>\n<META HTTP-EQUIV="Content-Type" CONTENT="text/html; charset=UTF-8">\n<TITLE>Bookmarks</TITLE>\n<H1>Bookmarks</H1>\n<DL><p>\n${render(null)}\n</DL><p>\n`;
  }

  insertDownload(url: string, target: string, fileName: string) {
    const result = this.db.prepare("INSERT INTO downloads(url,path,file_name,status) VALUES (?,?,?,'downloading')").run(url, target, fileName);
    return Number(result.lastInsertRowid);
  }
  updateDownloadProgress(id: number, received: number, total: number) {
    this.db.prepare('UPDATE downloads SET received_bytes=?,total_bytes=? WHERE id=?').run(Math.max(0, Math.trunc(received)), Math.max(0, Math.trunc(total)), id);
  }
  setDownloadStatus(id: number, status: string, finished = false) {
    this.db.prepare('UPDATE downloads SET status=?,finished_at=? WHERE id=?').run(status, finished ? new Date().toISOString() : null, id);
  }
  finishDownload(id: number, status: string, received: number, total: number) {
    this.db.prepare('UPDATE downloads SET status=?,received_bytes=?,total_bytes=?,finished_at=? WHERE id=?')
      .run(status, Math.max(0, Math.trunc(received)), Math.max(0, Math.trunc(total)), new Date().toISOString(), id);
  }
  deleteDownload(id: number) {
    return this.db.prepare('DELETE FROM downloads WHERE id=?').run(id).changes > 0;
  }

  clearAll() {
    this.db.exec('DELETE FROM bookmarks; DELETE FROM bookmark_folders; DELETE FROM history; DELETE FROM downloads; DELETE FROM login_credentials; DELETE FROM saved_tabs; DELETE FROM launcher_shortcuts; DELETE FROM site_permissions; DELETE FROM search_engines WHERE built_in=0; DELETE FROM settings;');
    const set = this.db.prepare('INSERT INTO settings(key,value) VALUES (?,?)');
    set.run('search_engine', DEFAULT_SEARCH_ENGINE); set.run('clear_data_on_close', String(DEFAULT_CLEAR_DATA_ON_CLOSE)); set.run('ad_block_enabled', 'true'); set.run('language', 'tr'); set.run('theme', 'system'); set.run('check_updates_on_startup', String(DEFAULT_CHECK_UPDATES_ON_STARTUP)); set.run('restore_last_tabs', 'false'); set.run('webauthn_enabled', 'false'); set.run('setup_complete', 'true'); set.run('launcher_shortcuts_seeded', 'true');
    for (const engine of defaultEngines) this.db.prepare('INSERT OR IGNORE INTO search_engines(id,name,template,built_in) VALUES (?,?,?,1)').run(engine.id, engine.name, engine.template);
    const addShortcut = this.db.prepare('INSERT INTO launcher_shortcuts(title,url) VALUES (?,?)');
    for (const shortcut of defaultShortcuts) addShortcut.run(shortcut.title, shortcut.url);
    this.cachedSettings = null;
    this.db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
  }

  downloadCleanupStats(activeIds: number[]) {
    const activeClause = activeIds.length ? ` OR id IN (${activeIds.map(() => '?').join(',')})` : '';
    const active = this.db.prepare(`SELECT COUNT(*) AS count FROM downloads WHERE status IN ('downloading','paused')${activeClause}`).get(...activeIds) as { count: number };
    const removable = this.db.prepare("SELECT COUNT(*) AS count FROM downloads WHERE status NOT IN ('downloading','paused')" + (activeIds.length ? ` AND id NOT IN (${activeIds.map(() => '?').join(',')})` : '')).get(...activeIds) as { count: number };
    return { removable: Number(removable.count), activeKept: Number(active.count) };
  }
  clearFinishedDownloads(activeIds: number[] = []) {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const result = this.db.prepare("DELETE FROM downloads WHERE status NOT IN ('downloading','paused')" + (activeIds.length ? ` AND id NOT IN (${activeIds.map(() => '?').join(',')})` : '')).run(...activeIds);
      this.db.exec('COMMIT');
      return Number(result.changes);
    } catch (error) { this.db.exec('ROLLBACK'); throw error; }
  }
  sitePermission(origin: string, permission: SitePermissionName): SitePermissionSetting | null {
    const row = this.db.prepare('SELECT setting FROM site_permissions WHERE origin=? AND permission=?').get(origin, permission) as { setting: SitePermissionSetting } | undefined;
    return row?.setting ?? null;
  }
  setSitePermission(origin: string, permission: SitePermissionName, setting: SitePermissionSetting): void {
    this.db.prepare(`INSERT INTO site_permissions(origin,permission,setting,updated_at) VALUES(?,?,?,CURRENT_TIMESTAMP)
      ON CONFLICT(origin,permission) DO UPDATE SET setting=excluded.setting,updated_at=excluded.updated_at`).run(origin, permission, setting);
  }
  sitePermissions(): SitePermissionRow[] {
    return this.db.prepare('SELECT origin,permission,setting,updated_at AS updatedAt FROM site_permissions ORDER BY origin,permission').all() as SitePermissionRow[];
  }
  resetSitePermissions(origin: string): void { this.db.prepare('DELETE FROM site_permissions WHERE origin=?').run(origin); }
  resetAllSitePermissions(): void { this.db.prepare('DELETE FROM site_permissions').run(); }
  deleteSitePermission(origin: string, permission: SitePermissionName): void { this.db.prepare('DELETE FROM site_permissions WHERE origin=? AND permission=?').run(origin, permission); }
  sitePermissionDefault(permission: SitePermissionName): SitePermissionSetting | null {
    const row = this.db.prepare('SELECT value FROM settings WHERE key=?').get(`site_permission_default:${permission}`) as { value: string } | undefined;
    return row?.value === 'ask' || row?.value === 'allow' || row?.value === 'block' ? row.value : null;
  }
  setSitePermissionDefault(permission: SitePermissionName, setting: 'ask' | 'block'): void {
    this.db.prepare('INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run(`site_permission_default:${permission}`, setting);
    this.cachedSettings = null;
  }
  thirdPartyCookiesBlocked(): boolean { const row = this.db.prepare("SELECT value FROM settings WHERE key='block_third_party_cookies'").get() as { value: string } | undefined; return row?.value === 'true'; }
  setThirdPartyCookiesBlocked(blocked: boolean): void {
    this.db.prepare('INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run('block_third_party_cookies', String(blocked));
    this.cachedSettings = null;
  }
  recordVisit(title: string, url: string, record = true): number | null {
    if (!record) return null;
    const result = this.db.prepare('INSERT INTO history(title,url) VALUES (?,?)').run(title, url);
    return Number(result.lastInsertRowid);
  }
  updateVisitTitle(id: number | null, title: string) {
    if (id === null) return;
    this.db.prepare('UPDATE history SET title=? WHERE id=?').run(title, id);
  }
  updateVisitUrl(id: number | null, url: string) {
    if (id === null) return;
    this.db.prepare('UPDATE history SET url=? WHERE id=?').run(url, id);
  }
  close() { this.db.close(); }
}

function isSafeWebAddress(value: string): URL | null {
  try {
    const url = new URL(/^https?:\/\//i.test(value) ? value : `https://${value}`);
    return ['http:', 'https:'].includes(url.protocol) && !url.username && !url.password ? url : null;
  } catch { return null; }
}
