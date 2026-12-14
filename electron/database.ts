import { DatabaseSync } from 'node:sqlite';
import path from 'node:path';
import fs from 'node:fs';
import { randomUUID } from 'node:crypto';

export type Settings = {
  searchEngine: string;
  clearDataOnClose: boolean;
  adBlockEnabled: boolean;
  checkUpdatesOnStartup: boolean;
  passwordSuggestionsEnabled: boolean;
  restoreLastTabs: boolean;
  setupComplete: boolean;
  language: 'tr' | 'en';
};
export type SearchEngine = { id: string; name: string; template: string; builtIn: boolean };
export type Bookmark = { id: number; title: string; url: string; folder: string | null; folderId: number | null; sortOrder: number; createdAt: string };
export type BookmarkFolder = { id: number; name: string; parentId: number | null; sortOrder: number; count: number };
export type TabInfo = { id: string; title: string; url: string; favicon?: string; security?: 'secure' | 'insecure' | 'certificate-bypass' };
export type DownloadEntry = { id: number; url: string; path: string; fileName: string; status: string; startedAt: string; finishedAt: string | null; receivedBytes: number; totalBytes: number };
export type VaultDatabaseEntry = {
  id: number; name: string; url: string; origin: string | null; username: string;
  encryptedUsername: Uint8Array | null; encryptedPassword: Uint8Array; note: string; encryptedNote: Uint8Array | null;
  createdAt: string; updatedAt: string; lastUsedAt: string | null; neverSuggest: boolean;
};
export type HistoryEntry = { id: number; title: string; url: string; visitedAt: string };
export type LauncherShortcut = { id: number; title: string; url: string };
export type SavedTab = { url: string; position: number; active: boolean };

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
  private passwordColumns = new Set<string>();

  constructor(directory: string) {
    fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
    if (process.platform === 'linux') fs.chmodSync(directory, 0o700);
    // Keep the previous profile file untouched until a validated migration exists.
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
      CREATE TABLE IF NOT EXISTS passwords (id INTEGER PRIMARY KEY, name TEXT NOT NULL, url TEXT NOT NULL, username TEXT NOT NULL DEFAULT '', encrypted_secret BLOB NOT NULL, encrypted_username BLOB, origin TEXT, note TEXT NOT NULL DEFAULT '', encrypted_note BLOB, created_at TEXT NOT NULL DEFAULT '', updated_at TEXT NOT NULL DEFAULT '', last_used_at TEXT, never_suggest INTEGER NOT NULL DEFAULT 0);
      CREATE TABLE IF NOT EXISTS launcher_shortcuts (id INTEGER PRIMARY KEY, title TEXT NOT NULL, url TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS saved_tabs (position INTEGER PRIMARY KEY, url TEXT NOT NULL, active INTEGER NOT NULL DEFAULT 0);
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
    this.passwordColumns = new Set((this.db.prepare('PRAGMA table_info(passwords)').all() as { name: string }[]).map((column) => column.name));
    if (!downloadColumns.has('received_bytes')) this.db.exec('ALTER TABLE downloads ADD COLUMN received_bytes INTEGER NOT NULL DEFAULT 0');
    if (!downloadColumns.has('total_bytes')) this.db.exec('ALTER TABLE downloads ADD COLUMN total_bytes INTEGER NOT NULL DEFAULT 0');
    const hadPreviousSettings = Number((this.db.prepare('SELECT COUNT(*) AS count FROM settings').get() as { count: number }).count) > 0;
    const setDefault = this.db.prepare('INSERT OR IGNORE INTO settings(key,value) VALUES (?,?)');
    setDefault.run('search_engine', 'duckduckgo');
    // History is the normal mode. The pause-recording mode is transient and
    // intentionally never persisted between launches.
    this.db.prepare("DELETE FROM settings WHERE key='history_enabled'").run();
    setDefault.run('clear_data_on_close', 'true');
    setDefault.run('ad_block_enabled', 'true');
    setDefault.run('language', 'tr');
    setDefault.run('check_updates_on_startup', 'false');
    setDefault.run('password_suggestions_enabled', 'true');
    setDefault.run('restore_last_tabs', 'false');
    setDefault.run('setup_complete', String(hadPreviousSettings));
    const addEngine = this.db.prepare('INSERT OR IGNORE INTO search_engines(id,name,template,built_in) VALUES (?,?,?,1)');
    for (const engine of defaultEngines) addEngine.run(engine.id, engine.name, engine.template);
    const shortcutsSeeded = (this.db.prepare("SELECT value FROM settings WHERE key='launcher_shortcuts_seeded'").get() as { value?: string } | undefined)?.value === 'true';
    if (!shortcutsSeeded) {
      const addShortcut = this.db.prepare('INSERT INTO launcher_shortcuts(title,url) VALUES (?,?)');
      for (const shortcut of defaultShortcuts) addShortcut.run(shortcut.title, shortcut.url);
      setDefault.run('launcher_shortcuts_seeded', 'true');
    }
    this.db.exec("UPDATE downloads SET status='failed', finished_at=CURRENT_TIMESTAMP WHERE status='downloading'");
  }

  settings(): Settings {
    const rows = this.db.prepare('SELECT key,value FROM settings').all() as { key: string; value: string }[];
    const values = new Map(rows.map((row) => [row.key, row.value]));
    const language = values.get('language') === 'en' ? 'en' : 'tr';
    return {
      searchEngine: values.get('search_engine') ?? 'duckduckgo',
      clearDataOnClose: values.get('clear_data_on_close') !== 'false',
      adBlockEnabled: values.get('ad_block_enabled') !== 'false',
      checkUpdatesOnStartup: values.get('check_updates_on_startup') === 'true',
      passwordSuggestionsEnabled: values.get('password_suggestions_enabled') !== 'false',
      restoreLastTabs: values.get('restore_last_tabs') === 'true',
      setupComplete: values.get('setup_complete') === 'true',
      language,
    };
  }

  updateSettings(values: Partial<Settings>): Settings {
    const known = new Set(['searchEngine', 'clearDataOnClose', 'adBlockEnabled', 'checkUpdatesOnStartup', 'passwordSuggestionsEnabled', 'restoreLastTabs', 'setupComplete', 'language']);
    if (Object.keys(values).some((key) => !known.has(key))) throw new Error('Bilinmeyen ayar alanı.');
    if (values.searchEngine !== undefined && (typeof values.searchEngine !== 'string' || !this.searchEngines().some((engine) => engine.id === values.searchEngine))) throw new Error('Arama motoru seçimi geçersiz.');
    for (const key of ['clearDataOnClose', 'adBlockEnabled', 'checkUpdatesOnStartup', 'passwordSuggestionsEnabled', 'restoreLastTabs', 'setupComplete'] as const) {
      if (values[key] !== undefined && typeof values[key] !== 'boolean') throw new Error(`${key} ayarı boolean olmalı.`);
    }
    if (values.language !== undefined && values.language !== 'tr' && values.language !== 'en') throw new Error('Dil seçimi geçersiz.');
    const set = this.db.prepare('INSERT INTO settings(key,value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value');
    if (values.searchEngine) set.run('search_engine', values.searchEngine);
    if (values.clearDataOnClose !== undefined) set.run('clear_data_on_close', String(values.clearDataOnClose));
    if (values.adBlockEnabled !== undefined) set.run('ad_block_enabled', String(values.adBlockEnabled));
    if (values.checkUpdatesOnStartup !== undefined) set.run('check_updates_on_startup', String(values.checkUpdatesOnStartup));
    if (values.passwordSuggestionsEnabled !== undefined) set.run('password_suggestions_enabled', String(values.passwordSuggestionsEnabled));
    if (values.restoreLastTabs !== undefined) set.run('restore_last_tabs', String(values.restoreLastTabs));
    if (values.setupComplete !== undefined) set.run('setup_complete', String(values.setupComplete));
    if (values.language) set.run('language', values.language);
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
    if (this.settings().searchEngine === id) this.updateSettings({ searchEngine: 'duckduckgo' });
    this.db.prepare('DELETE FROM search_engines WHERE id=? AND built_in=0').run(id);
  }

  searchUrl(input: string): string {
    const template = this.searchEngines().find((engine) => engine.id === this.settings().searchEngine)?.template ?? defaultEngines[0].template;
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
    return this.db.prepare('SELECT id,title,url FROM launcher_shortcuts ORDER BY id LIMIT 10').all() as LauncherShortcut[];
  }

  addLauncherShortcut(title: string, address: string): LauncherShortcut[] {
    const cleanedTitle = title.trim();
    if (!cleanedTitle || cleanedTitle.length > 60 || address.length > 2048) throw new Error('Kısayol başlığı veya adresi geçersiz.');
    const parsed = isSafeWebAddress(address);
    if (!parsed) throw new Error('Kısayol yalnızca HTTP veya HTTPS adresi olabilir.');
    if (this.launcherShortcuts().length >= 10) throw new Error('En fazla 10 kısayol eklenebilir.');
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

  addressSuggestions(search: string): { title: string; url: string; source: 'bookmark' | 'history' }[] {
    const query = `%${search.trim()}%`;
    const bookmarks = this.db.prepare(`SELECT title,url FROM bookmarks WHERE title LIKE ? OR url LIKE ? ORDER BY title COLLATE NOCASE LIMIT 8`).all(query, query) as { title: string; url: string }[];
    const history = this.db.prepare(`SELECT title,url FROM history WHERE title LIKE ? OR url LIKE ? ORDER BY id DESC LIMIT 8`).all(query, query) as { title: string; url: string }[];
    const unique = new Map<string, { title: string; url: string; source: 'bookmark' | 'history' }>();
    for (const row of bookmarks) unique.set(row.url, { ...row, source: 'bookmark' });
    for (const row of history) if (!unique.has(row.url)) unique.set(row.url, { ...row, source: 'history' });
    return [...unique.values()].slice(0, 10);
  }

  addBookmark(title: string, url: string, folder: number | string | null = null) {
    if (title.length > 500 || url.length > 8192 || (typeof folder === 'string' && folder.length > 500)) throw new Error('Yer imi alanı izin verilen uzunluğu aşıyor.');
    const parsed = new URL(url);
    if (!['https:', 'http:'].includes(parsed.protocol)) throw new Error('Yer imi yalnızca HTTP veya HTTPS adresi olabilir.');
    const folderId = this.resolveBookmarkFolder(folder);
    const next = Number((this.db.prepare('SELECT COALESCE(MAX(sort_order),-1)+1 AS next FROM bookmarks WHERE folder_id IS ?').get(folderId) as { next: number }).next);
    this.db.prepare(`INSERT INTO bookmarks(title,url,folder,folder_id,sort_order) VALUES (?,?,?,?,?)
      ON CONFLICT(url) DO UPDATE SET title=excluded.title,folder=excluded.folder,folder_id=excluded.folder_id,sort_order=excluded.sort_order`)
      .run(title, parsed.toString(), this.bookmarkFolderPath(folderId), folderId, next);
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
    const parsed = new URL(url);
    if (!['https:', 'http:'].includes(parsed.protocol) || parsed.username || parsed.password) throw new Error('Yer imi yalnızca kullanıcı bilgisi içermeyen HTTP veya HTTPS adresi olabilir.');
    const folderId = this.resolveBookmarkFolder(folder);
    const result = this.db.prepare('UPDATE bookmarks SET title=?,url=?,folder=?,folder_id=? WHERE id=?').run(title.trim(), parsed.toString(), this.bookmarkFolderPath(folderId), folderId, id);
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
  deletePassword(id: number) { this.db.prepare('DELETE FROM passwords WHERE id=?').run(id); }
  downloads(): DownloadEntry[] { return this.db.prepare('SELECT id,url,path,file_name AS fileName,status,started_at AS startedAt,finished_at AS finishedAt,received_bytes AS receivedBytes,total_bytes AS totalBytes FROM downloads ORDER BY id DESC').all() as DownloadEntry[]; }

  history(search = ''): HistoryEntry[] {
    const query = `%${search}%`;
    return this.db.prepare(`
      SELECT id,title,url,visited_at AS visitedAt FROM history
      WHERE title LIKE ? OR url LIKE ? ORDER BY id DESC LIMIT 1000
    `).all(query, query) as HistoryEntry[];
  }

  removeHistoryEntry(id: number) { this.db.prepare('DELETE FROM history WHERE id=?').run(id); }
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
  finishDownload(target: string, success: boolean) {
    this.db.prepare("UPDATE downloads SET status=?,finished_at=CURRENT_TIMESTAMP WHERE path=?").run(success ? 'completed' : 'failed', target);
  }

  vaultSchemaReady(): boolean {
    const required = ['encrypted_username', 'origin', 'note', 'encrypted_note', 'created_at', 'updated_at', 'last_used_at', 'never_suggest'];
    return required.every((column) => this.passwordColumns.has(column));
  }
  vaultEntries(): VaultDatabaseEntry[] {
    const has = (column: string, fallback: string) => this.passwordColumns.has(column) ? column : fallback;
    return this.db.prepare(`SELECT id,name,url,${has('origin', 'NULL')} AS origin,username,${has('encrypted_username', 'NULL')} AS encryptedUsername,encrypted_secret AS encryptedPassword,${has('note', "''")} AS note,${has('encrypted_note', 'NULL')} AS encryptedNote,${has('created_at', "''")} AS createdAt,${has('updated_at', "''")} AS updatedAt,${has('last_used_at', 'NULL')} AS lastUsedAt,${has('never_suggest', '0')} AS neverSuggest FROM passwords ORDER BY id DESC`).all().map((row) => {
      const entry = row as Record<string, unknown>;
      return { id: Number(entry.id), name: String(entry.name), url: String(entry.url), origin: typeof entry.origin === 'string' ? entry.origin : null, username: String(entry.username ?? ''), encryptedUsername: entry.encryptedUsername ? new Uint8Array(entry.encryptedUsername as Uint8Array) : null, encryptedPassword: new Uint8Array(entry.encryptedPassword as Uint8Array), note: String(entry.note ?? ''), encryptedNote: entry.encryptedNote ? new Uint8Array(entry.encryptedNote as Uint8Array) : null, createdAt: String(entry.createdAt ?? ''), updatedAt: String(entry.updatedAt ?? ''), lastUsedAt: typeof entry.lastUsedAt === 'string' ? entry.lastUsedAt : null, neverSuggest: Number(entry.neverSuggest) === 1 };
    }) as VaultDatabaseEntry[];
  }
  insertVaultEntry(value: Omit<VaultDatabaseEntry, 'id'>): number {
    if (!this.vaultSchemaReady()) throw new Error('Parola kasası için npm run vault:migrate komutunu çalıştırın.');
    const result = this.db.prepare('INSERT INTO passwords(name,url,username,encrypted_secret,encrypted_username,origin,note,encrypted_note,created_at,updated_at,last_used_at,never_suggest) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)').run(value.name, value.url, '', value.encryptedPassword, value.encryptedUsername, value.origin, value.note, value.encryptedNote, value.createdAt, value.updatedAt, value.lastUsedAt, value.neverSuggest ? 1 : 0);
    return Number(result.lastInsertRowid);
  }
  updateVaultEntry(id: number, value: Omit<VaultDatabaseEntry, 'id'>): void {
    if (!this.vaultSchemaReady()) throw new Error('Parola kasası için npm run vault:migrate komutunu çalıştırın.');
    this.db.prepare('UPDATE passwords SET name=?,url=?,username=?,encrypted_secret=?,encrypted_username=?,origin=?,note=?,encrypted_note=?,created_at=?,updated_at=?,last_used_at=?,never_suggest=? WHERE id=?').run(value.name, value.url, '', value.encryptedPassword, value.encryptedUsername, value.origin, value.note, value.encryptedNote, value.createdAt, value.updatedAt, value.lastUsedAt, value.neverSuggest ? 1 : 0, id);
  }
  markVaultEntryUsed(id: number, at: string): void { if (this.vaultSchemaReady()) this.db.prepare('UPDATE passwords SET last_used_at=? WHERE id=?').run(at, id); }
  setVaultEntryNeverSuggest(id: number, value: boolean): void {
    if (!this.vaultSchemaReady()) throw new Error('Parola kasası için npm run vault:migrate komutunu çalıştırın.');
    this.db.prepare('UPDATE passwords SET never_suggest=? WHERE id=?').run(value ? 1 : 0, id);
  }
  clearAll() {
    this.db.exec('DELETE FROM bookmarks; DELETE FROM bookmark_folders; DELETE FROM history; DELETE FROM downloads; DELETE FROM passwords; DELETE FROM saved_tabs; DELETE FROM launcher_shortcuts; DELETE FROM search_engines WHERE built_in=0; DELETE FROM settings;');
    const set = this.db.prepare('INSERT INTO settings(key,value) VALUES (?,?)');
    set.run('search_engine', 'duckduckgo'); set.run('clear_data_on_close', 'true'); set.run('ad_block_enabled', 'true'); set.run('language', 'tr'); set.run('check_updates_on_startup', 'false'); set.run('password_suggestions_enabled', 'true'); set.run('restore_last_tabs', 'false'); set.run('setup_complete', 'true'); set.run('launcher_shortcuts_seeded', 'true');
    for (const engine of defaultEngines) this.db.prepare('INSERT OR IGNORE INTO search_engines(id,name,template,built_in) VALUES (?,?,?,1)').run(engine.id, engine.name, engine.template);
    const addShortcut = this.db.prepare('INSERT INTO launcher_shortcuts(title,url) VALUES (?,?)');
    for (const shortcut of defaultShortcuts) addShortcut.run(shortcut.title, shortcut.url);
    this.db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
  }

  clearFinishedDownloads() { this.db.prepare("DELETE FROM downloads WHERE status != 'downloading'").run(); }
  recordVisit(title: string, url: string, record = true): number | null {
    if (!record) return null;
    const result = this.db.prepare('INSERT INTO history(title,url) VALUES (?,?)').run(title, url);
    return Number(result.lastInsertRowid);
  }
  updateVisitTitle(id: number | null, title: string) {
    if (id === null) return;
    this.db.prepare('UPDATE history SET title=? WHERE id=?').run(title, id);
  }
  close() { this.db.close(); }
}

function isSafeWebAddress(value: string): URL | null {
  try {
    const url = new URL(/^https?:\/\//i.test(value) ? value : `https://${value}`);
    return ['http:', 'https:'].includes(url.protocol) && !url.username && !url.password ? url : null;
  } catch { return null; }
}
