use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use std::{fs, path::Path};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Bookmark {
    pub id: i64,
    pub title: String,
    pub url: String,
    pub folder: Option<String>,
    pub created_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AppSettings {
    pub search_engine: String,
    pub history_enabled: bool,
    pub clear_data_on_close: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HistoryVisit {
    pub id: i64,
    pub title: String,
    pub url: String,
    pub visited_at: String,
}

pub struct Database {
    connection: Connection,
}

impl Database {
    pub fn open(path: &Path) -> Result<Self, String> {
        if let Some(parent) = path.parent() {
            fs::create_dir_all(parent).map_err(|e| format!("Veri dizini oluşturulamadı: {e}"))?;
        }
        let connection = Connection::open(path).map_err(db_error)?;
        connection
            .pragma_update(None, "journal_mode", "WAL")
            .map_err(db_error)?;
        connection
            .pragma_update(None, "foreign_keys", "ON")
            .map_err(db_error)?;
        connection
            .pragma_update(None, "secure_delete", "ON")
            .map_err(db_error)?;
        connection
            .execute_batch(
                "CREATE TABLE IF NOT EXISTS bookmarks (
                id INTEGER PRIMARY KEY,
                title TEXT NOT NULL,
                url TEXT NOT NULL UNIQUE,
                folder TEXT,
                created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
            );
            CREATE INDEX IF NOT EXISTS bookmarks_title_idx ON bookmarks(title);
            CREATE TABLE IF NOT EXISTS settings (
                key TEXT PRIMARY KEY,
                value TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS history (
                id INTEGER PRIMARY KEY,
                title TEXT NOT NULL,
                url TEXT NOT NULL,
                visited_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
            );
            CREATE INDEX IF NOT EXISTS history_visited_at_idx ON history(visited_at DESC);",
            )
            .map_err(db_error)?;
        let db = Self { connection };
        db.set_default("search_engine", "duckduckgo")?;
        db.set_default("history_enabled", "false")?;
        db.set_default("clear_data_on_close", "true")?;
        Ok(db)
    }

    fn set_default(&self, key: &str, value: &str) -> Result<(), String> {
        self.connection
            .execute(
                "INSERT OR IGNORE INTO settings(key, value) VALUES (?1, ?2)",
                params![key, value],
            )
            .map_err(db_error)?;
        Ok(())
    }

    pub fn settings(&self) -> Result<AppSettings, String> {
        Ok(AppSettings {
            search_engine: self
                .get_setting("search_engine")?
                .unwrap_or_else(|| "duckduckgo".into()),
            history_enabled: self
                .get_setting("history_enabled")?
                .unwrap_or_else(|| "false".into())
                == "true",
            clear_data_on_close: self
                .get_setting("clear_data_on_close")?
                .unwrap_or_else(|| "true".into())
                == "true",
        })
    }

    fn get_setting(&self, key: &str) -> Result<Option<String>, String> {
        self.connection
            .query_row("SELECT value FROM settings WHERE key=?1", [key], |row| {
                row.get(0)
            })
            .optional()
            .map_err(db_error)
    }

    pub fn set_setting(&self, key: &str, value: &str) -> Result<(), String> {
        self.connection
            .execute(
                "INSERT INTO settings(key, value) VALUES (?1, ?2)
             ON CONFLICT(key) DO UPDATE SET value=excluded.value",
                params![key, value],
            )
            .map_err(db_error)?;
        Ok(())
    }

    pub fn add_bookmark(
        &self,
        title: &str,
        url: &str,
        folder: Option<&str>,
    ) -> Result<i64, String> {
        self.connection
            .execute(
                "INSERT INTO bookmarks(title, url, folder) VALUES (?1, ?2, ?3)
             ON CONFLICT(url) DO UPDATE SET title=excluded.title, folder=excluded.folder",
                params![title, url, folder],
            )
            .map_err(db_error)?;
        self.connection
            .query_row("SELECT id FROM bookmarks WHERE url=?1", [url], |row| {
                row.get(0)
            })
            .map_err(db_error)
    }

    pub fn remove_bookmark(&self, id: i64) -> Result<(), String> {
        self.connection
            .execute("DELETE FROM bookmarks WHERE id=?1", [id])
            .map_err(db_error)?;
        Ok(())
    }

    pub fn list_bookmarks(&self, search: Option<&str>) -> Result<Vec<Bookmark>, String> {
        let pattern = search.map(|s| format!("%{s}%"));
        let mut statement = self
            .connection
            .prepare(
                "SELECT id, title, url, folder, created_at FROM bookmarks
             WHERE (?1 IS NULL OR title LIKE ?1 OR url LIKE ?1 OR folder LIKE ?1)
             ORDER BY COALESCE(folder,''), title COLLATE NOCASE",
            )
            .map_err(db_error)?;
        let rows = statement
            .query_map([pattern], |row| {
                Ok(Bookmark {
                    id: row.get(0)?,
                    title: row.get(1)?,
                    url: row.get(2)?,
                    folder: row.get(3)?,
                    created_at: row.get(4)?,
                })
            })
            .map_err(db_error)?;
        rows.collect::<Result<Vec<_>, _>>().map_err(db_error)
    }

    pub fn record_visit(&self, title: &str, url: &str) -> Result<(), String> {
        if self.settings()?.history_enabled {
            self.connection
                .execute(
                    "INSERT INTO history(title, url) VALUES (?1, ?2)",
                    params![title, url],
                )
                .map_err(db_error)?;
        }
        Ok(())
    }

    pub fn clear_history(&self) -> Result<(), String> {
        self.connection
            .execute("DELETE FROM history", [])
            .map_err(db_error)?;
        Ok(())
    }

    pub fn list_history(&self, limit: u32) -> Result<Vec<HistoryVisit>, String> {
        if !self.settings()?.history_enabled {
            return Ok(Vec::new());
        }
        let mut statement = self
            .connection
            .prepare(
                "SELECT id, title, url, visited_at FROM history ORDER BY visited_at DESC LIMIT ?1",
            )
            .map_err(db_error)?;
        let rows = statement
            .query_map([limit.min(10_000)], |row| {
                Ok(HistoryVisit {
                    id: row.get(0)?,
                    title: row.get(1)?,
                    url: row.get(2)?,
                    visited_at: row.get(3)?,
                })
            })
            .map_err(db_error)?;
        rows.collect::<Result<Vec<_>, _>>().map_err(db_error)
    }

    pub fn clear_all_local_data(&self) -> Result<(), String> {
        self.connection
            .execute_batch(
                "DELETE FROM bookmarks;
                 DELETE FROM history;
                 DELETE FROM settings;
                 PRAGMA wal_checkpoint(TRUNCATE);
                 VACUUM;",
            )
            .map_err(db_error)?;
        self.set_default("search_engine", "duckduckgo")?;
        self.set_default("history_enabled", "false")?;
        self.set_default("clear_data_on_close", "true")?;
        Ok(())
    }
}

fn db_error(error: rusqlite::Error) -> String {
    format!("Yerel veritabanı hatası: {error}")
}
