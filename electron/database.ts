import { DatabaseSync } from 'node:sqlite';
import path from 'node:path';
import fs from 'node:fs';
import { randomUUID } from 'node:crypto';

export type Settings = {
  searchEngine: string;
  historyEnabled: boolean;
  clearDataOnClose: boolean;
  adBlockEnabled: boolean;
  checkUpdatesOnStartup: boolean;
  setupComplete: boolean;
  language: 'tr' | 'en';
};
export type SearchEngine = { id: string; name: string; template: string; builtIn: boolean };
export type Bookmark = { id: number; title: string; url: string; folder: string | null; createdAt: string };
export type TabInfo = { id: string; title: string; url: string; favicon?: string };
export type DownloadEntry = { id: number; url: string; path: string; fileName: string; status: string; startedAt: string; finishedAt: string | null };
export type PasswordEntry = { id: number; name: string; url: string; username: string };
export type HistoryEntry = { id: number; title: string; url: string; visitedAt: string };

const defaultEngines: SearchEngine[] = [
  { id: 'duckduckgo', name: 'DuckDuckGo', template: 'https://duckduckgo.com/?q={query}', builtIn: true },
  { id: 'startpage', name: 'Startpage', template: 'https://www.startpage.com/sp/search?query={query}', builtIn: true },
  { id: 'brave', name: 'Brave Search', template: 'https://search.brave.com/search?q={query}', builtIn: true },
  { id: 'google', name: 'Google', template: 'https://www.google.com/search?q={query}', builtIn: true },
  { id: 'yandex', name: 'Yandex', template: 'https://yandex.com/search/?text={query}', builtIn: true },
];

export class LocalDatabase {
  private readonly db: DatabaseSync;

  constructor(directory: string) {
    fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
    if (process.platform === 'linux') fs.chmodSync(directory, 0o700);
    // Keep the Tauri database intact until the explicit SQLite/keyring migration is implemented.
    const databasePath = path.join(directory, 'bagini-electron.sqlite3');
    this.db = new DatabaseSync(databasePath);
    if (process.platform === 'linux') fs.chmodSync(databasePath, 0o600);
    this.db.exec(`
      PRAGMA journal_mode=WAL;
      PRAGMA foreign_keys=ON;
      PRAGMA secure_delete=ON;
      CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS search_engines (id TEXT PRIMARY KEY, name TEXT NOT NULL, template TEXT NOT NULL, built_in INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS bookmarks (id INTEGER PRIMARY KEY, title TEXT NOT NULL, url TEXT NOT NULL UNIQUE, folder TEXT, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);
      CREATE TABLE IF NOT EXISTS bookmark_folders (id INTEGER PRIMARY KEY, name TEXT NOT NULL UNIQUE, parent_id INTEGER REFERENCES bookmark_folders(id) ON DELETE CASCADE);
      CREATE TABLE IF NOT EXISTS history (id INTEGER PRIMARY KEY, title TEXT NOT NULL, url TEXT NOT NULL, visited_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);
      CREATE INDEX IF NOT EXISTS history_visited_at_idx ON history(visited_at DESC);
      CREATE TABLE IF NOT EXISTS downloads (id INTEGER PRIMARY KEY, url TEXT NOT NULL, path TEXT NOT NULL, file_name TEXT NOT NULL, status TEXT NOT NULL, started_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, finished_at TEXT);
      CREATE TABLE IF NOT EXISTS passwords (id INTEGER PRIMARY KEY, name TEXT NOT NULL, url TEXT NOT NULL, username TEXT NOT NULL, encrypted_secret BLOB NOT NULL);
    `);
    const hadPreviousSettings = Number((this.db.prepare('SELECT COUNT(*) AS count FROM settings').get() as { count: number }).count) > 0;
    const setDefault = this.db.prepare('INSERT OR IGNORE INTO settings(key,value) VALUES (?,?)');
    setDefault.run('search_engine', 'duckduckgo');
    setDefault.run('history_enabled', 'false');
    setDefault.run('clear_data_on_close', 'true');
    setDefault.run('ad_block_enabled', 'true');
    setDefault.run('language', 'tr');
    setDefault.run('check_updates_on_startup', 'false');
    setDefault.run('setup_complete', String(hadPreviousSettings));
    const addEngine = this.db.prepare('INSERT OR IGNORE INTO search_engines(id,name,template,built_in) VALUES (?,?,?,1)');
    for (const engine of defaultEngines) addEngine.run(engine.id, engine.name, engine.template);
    this.db.exec("UPDATE downloads SET status='failed', finished_at=CURRENT_TIMESTAMP WHERE status='downloading'");
  }

  settings(): Settings {
    const rows = this.db.prepare('SELECT key,value FROM settings').all() as { key: string; value: string }[];
    const values = new Map(rows.map((row) => [row.key, row.value]));
    const language = values.get('language') === 'en' ? 'en' : 'tr';
    return {
      searchEngine: values.get('search_engine') ?? 'duckduckgo',
      historyEnabled: values.get('history_enabled') === 'true',
      clearDataOnClose: values.get('clear_data_on_close') !== 'false',
      adBlockEnabled: values.get('ad_block_enabled') !== 'false',
      checkUpdatesOnStartup: values.get('check_updates_on_startup') === 'true',
      setupComplete: values.get('setup_complete') === 'true',
      language,
    };
  }

  updateSettings(values: Partial<Settings>): Settings {
    const known = new Set(['searchEngine', 'historyEnabled', 'clearDataOnClose', 'adBlockEnabled', 'checkUpdatesOnStartup', 'setupComplete', 'language']);
    if (Object.keys(values).some((key) => !known.has(key))) throw new Error('Bilinmeyen ayar alanı.');
    if (values.searchEngine !== undefined && (typeof values.searchEngine !== 'string' || !this.searchEngines().some((engine) => engine.id === values.searchEngine))) throw new Error('Arama motoru seçimi geçersiz.');
    for (const key of ['historyEnabled', 'clearDataOnClose', 'adBlockEnabled', 'checkUpdatesOnStartup', 'setupComplete'] as const) {
      if (values[key] !== undefined && typeof values[key] !== 'boolean') throw new Error(`${key} ayarı boolean olmalı.`);
    }
    if (values.language !== undefined && values.language !== 'tr' && values.language !== 'en') throw new Error('Dil seçimi geçersiz.');
    const set = this.db.prepare('INSERT INTO settings(key,value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value');
    if (values.searchEngine) set.run('search_engine', values.searchEngine);
    if (values.historyEnabled !== undefined) set.run('history_enabled', String(values.historyEnabled));
    if (values.clearDataOnClose !== undefined) set.run('clear_data_on_close', String(values.clearDataOnClose));
    if (values.adBlockEnabled !== undefined) set.run('ad_block_enabled', String(values.adBlockEnabled));
    if (values.checkUpdatesOnStartup !== undefined) set.run('check_updates_on_startup', String(values.checkUpdatesOnStartup));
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

  bookmarks(search = ''): Bookmark[] {
    const query = `%${search}%`;
    return this.db.prepare('SELECT id,title,url,folder,created_at AS createdAt FROM bookmarks WHERE title LIKE ? OR url LIKE ? ORDER BY title COLLATE NOCASE').all(query, query) as Bookmark[];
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

  addBookmark(title: string, url: string, folder: string | null = null) {
    if (title.length > 500 || url.length > 8192 || (folder !== null && folder.length > 80)) throw new Error('Yer imi alanı izin verilen uzunluğu aşıyor.');
    const parsed = new URL(url);
    if (!['https:', 'http:'].includes(parsed.protocol)) throw new Error('Yer imi yalnızca HTTP veya HTTPS adresi olabilir.');
    this.db.prepare('INSERT INTO bookmarks(title,url,folder) VALUES (?,?,?) ON CONFLICT(url) DO UPDATE SET title=excluded.title,folder=excluded.folder').run(title, parsed.toString(), folder);
  }

  removeBookmark(id: number) { this.db.prepare('DELETE FROM bookmarks WHERE id=?').run(id); }
  bookmarkFolders(): { id: number; name: string; parentId: number | null }[] {
    const saved = this.db.prepare('SELECT id,name,parent_id AS parentId FROM bookmark_folders UNION SELECT -rowid AS id,folder AS name,NULL AS parentId FROM bookmarks WHERE folder IS NOT NULL').all() as { id: number; name: string; parentId: number | null }[];
    return [...new Map(saved.map((folder) => [folder.name, folder])).values()].sort((a, b) => a.name.localeCompare(b.name));
  }
  addBookmarkFolder(name: string, parentId: number | null = null) {
    const cleaned = name.trim().replace(/[\\/]+/g, ' ').slice(0, 80);
    if (!cleaned) throw new Error('Klasör adı boş olamaz.');
    this.db.prepare('INSERT OR IGNORE INTO bookmark_folders(name,parent_id) VALUES (?,?)').run(cleaned, parentId);
  }
  removeBookmarkFolder(id: number) {
    const folder = this.db.prepare('SELECT name FROM bookmark_folders WHERE id=?').get(id) as { name: string } | undefined;
    if (!folder) return;
    this.db.prepare('UPDATE bookmarks SET folder=NULL WHERE folder=?').run(folder.name);
    this.db.prepare('DELETE FROM bookmark_folders WHERE id=?').run(id);
  }
  removeBookmarkFolderByName(name: string) {
    this.db.prepare('UPDATE bookmarks SET folder=NULL WHERE folder=?').run(name);
    this.db.prepare('DELETE FROM bookmark_folders WHERE name=?').run(name);
  }
  moveBookmark(id: number, folder: string | null) {
    if (!Number.isSafeInteger(id) || id <= 0 || (folder !== null && folder.length > 80)) throw new Error('Yer imi taşıma bilgisi geçersiz.');
    this.db.prepare('UPDATE bookmarks SET folder=? WHERE id=?').run(folder, id);
  }
  deletePassword(id: number) { this.db.prepare('DELETE FROM passwords WHERE id=?').run(id); }
  passwordsForUrl(value: string): PasswordEntry[] {
    let origin: string;
    try { const url = new URL(value); if (url.protocol !== 'https:') return []; origin = url.origin; } catch { return []; }
    const rows = this.db.prepare('SELECT id,name,url,username FROM passwords ORDER BY id DESC').all() as PasswordEntry[];
    return rows.filter((row) => { try { return new URL(row.url).origin === origin; } catch { return false; } });
  }
  downloads(): DownloadEntry[] { return this.db.prepare('SELECT id,url,path,file_name AS fileName,status,started_at AS startedAt,finished_at AS finishedAt FROM downloads ORDER BY id DESC').all() as DownloadEntry[]; }
  passwords(): PasswordEntry[] { return this.db.prepare('SELECT id,name,url,username FROM passwords ORDER BY id DESC').all() as PasswordEntry[]; }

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
    const insert = this.db.prepare('INSERT OR IGNORE INTO bookmarks(title,url,folder) VALUES (?,?,?)');
    this.db.exec('BEGIN IMMEDIATE');
    try {
      for (const row of items) {
        const url = new URL(row.url);
        if (!['https:', 'http:'].includes(url.protocol) || row.title.length > 500 || (row.folder && row.folder.length > 80)) throw new Error('Yer imi içe aktarma satırı geçersiz.');
        insert.run(row.title, url.toString(), row.folder ?? null);
      }
      this.db.exec('COMMIT');
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
    return items.length;
  }

  insertPassword(name: string, url: string, username: string, encrypted: Uint8Array) {
    let origin = url;
    try { const parsed = new URL(/^https?:\/\//i.test(url) ? url : `https://${url}`); if (parsed.protocol !== 'https:') throw new Error(); origin = parsed.origin; } catch { throw new Error(`Parolalar yalnızca HTTPS siteleri için içe aktarılabilir: ${url}`); }
    this.db.prepare('INSERT INTO passwords(name,url,username,encrypted_secret) VALUES (?,?,?,?)').run(name, origin, username, encrypted);
  }
  insertPasswords(items: { name: string; url: string; username: string; encrypted: Uint8Array }[]) {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      for (const item of items) this.insertPassword(item.name, item.url, item.username, item.encrypted);
      this.db.exec('COMMIT');
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }
  insertDownload(url: string, target: string, fileName: string) {
    const result = this.db.prepare("INSERT INTO downloads(url,path,file_name,status) VALUES (?,?,?,'downloading')").run(url, target, fileName);
    return Number(result.lastInsertRowid);
  }
  finishDownload(target: string, success: boolean) {
    this.db.prepare("UPDATE downloads SET status=?,finished_at=CURRENT_TIMESTAMP WHERE path=?").run(success ? 'completed' : 'failed', target);
  }
  clearPasswords() { this.db.prepare('DELETE FROM passwords').run(); }
  passwordSecret(id: number): Uint8Array | undefined {
    const row = this.db.prepare('SELECT encrypted_secret AS secret FROM passwords WHERE id=?').get(id) as { secret: Uint8Array } | undefined;
    return row?.secret;
  }

  clearAll() {
    this.db.exec('DELETE FROM bookmarks; DELETE FROM bookmark_folders; DELETE FROM history; DELETE FROM downloads; DELETE FROM passwords; DELETE FROM search_engines WHERE built_in=0; DELETE FROM settings;');
    const set = this.db.prepare('INSERT INTO settings(key,value) VALUES (?,?)');
    set.run('search_engine', 'duckduckgo'); set.run('history_enabled', 'false'); set.run('clear_data_on_close', 'true'); set.run('ad_block_enabled', 'true'); set.run('language', 'tr'); set.run('check_updates_on_startup', 'false'); set.run('setup_complete', 'true');
    for (const engine of defaultEngines) this.db.prepare('INSERT OR IGNORE INTO search_engines(id,name,template,built_in) VALUES (?,?,?,1)').run(engine.id, engine.name, engine.template);
    this.db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
  }

  clearFinishedDownloads() { this.db.prepare("DELETE FROM downloads WHERE status != 'downloading'").run(); }
  recordVisit(title: string, url: string): number | null {
    if (!this.settings().historyEnabled) return null;
    const result = this.db.prepare('INSERT INTO history(title,url) VALUES (?,?)').run(title, url);
    return Number(result.lastInsertRowid);
  }
  updateVisitTitle(id: number | null, title: string) {
    if (id === null) return;
    this.db.prepare('UPDATE history SET title=? WHERE id=?').run(title, id);
  }
  close() { this.db.close(); }
}
