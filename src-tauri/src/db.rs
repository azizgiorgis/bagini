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
    pub language: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SearchEngine {
    pub id: String,
    pub name: String,
    pub template: String,
    pub built_in: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ImportBookmark {
    pub title: String,
    pub url: String,
    pub folder: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ImportPassword {
    pub url: String,
    pub username: String,
    pub password: String,
    pub name: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PasswordEntry {
    pub id: i64,
    pub name: String,
    pub url: String,
    pub username: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DownloadEntry {
    pub id: i64,
    pub url: String,
    pub path: String,
    pub file_name: String,
    pub status: String,
    pub started_at: String,
    pub finished_at: Option<String>,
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
            CREATE INDEX IF NOT EXISTS history_visited_at_idx ON history(visited_at DESC);
            CREATE TABLE IF NOT EXISTS search_engines (
                id TEXT PRIMARY KEY,
                name TEXT NOT NULL,
                template TEXT NOT NULL,
                built_in INTEGER NOT NULL DEFAULT 0
            );
            CREATE TABLE IF NOT EXISTS passwords (
                id INTEGER PRIMARY KEY,
                name TEXT NOT NULL,
                url TEXT NOT NULL,
                username TEXT NOT NULL,
                secret_ref TEXT NOT NULL UNIQUE
            );
            CREATE TABLE IF NOT EXISTS downloads (
                id INTEGER PRIMARY KEY,
                url TEXT NOT NULL,
                path TEXT NOT NULL,
                file_name TEXT NOT NULL,
                status TEXT NOT NULL,
                started_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
                finished_at TEXT
            );
            CREATE INDEX IF NOT EXISTS downloads_started_at_idx ON downloads(started_at DESC);",
            )
            .map_err(db_error)?;
        let db = Self { connection };
        db.connection
            .execute("UPDATE downloads SET status='failed', finished_at=strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE status='downloading'", [])
            .map_err(db_error)?;
        db.set_default("search_engine", "duckduckgo")?;
        db.set_default("history_enabled", "false")?;
        db.set_default("clear_data_on_close", "true")?;
        db.set_default("language", "tr")?;
        for engine in built_in_search_engines() {
            db.connection
                .execute(
                    "INSERT OR IGNORE INTO search_engines(id,name,template,built_in) VALUES (?1,?2,?3,1)",
                    params![engine.id, engine.name, engine.template],
                )
                .map_err(db_error)?;
        }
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
            language: self.get_setting("language")?.unwrap_or_else(|| "tr".into()),
        })
    }

    pub fn search_engines(&self) -> Result<Vec<SearchEngine>, String> {
        let mut statement = self.connection
            .prepare("SELECT id,name,template,built_in FROM search_engines ORDER BY built_in DESC,name COLLATE NOCASE")
            .map_err(db_error)?;
        let rows = statement
            .query_map([], |row| {
                Ok(SearchEngine {
                    id: row.get(0)?,
                    name: row.get(1)?,
                    template: row.get(2)?,
                    built_in: row.get::<_, i64>(3)? != 0,
                })
            })
            .map_err(db_error)?
            .collect::<Result<Vec<_>, _>>()
            .map_err(db_error)?;
        Ok(rows)
    }

    pub fn add_search_engine(&self, name: &str, template: &str) -> Result<SearchEngine, String> {
        if name.trim().is_empty() || !template.contains("{query}") {
            return Err("Arama adresi ad içermeli ve {query} yer tutucusunu kullanmalı".into());
        }
        let probe = template.replace("{query}", "bagini");
        let parsed = url::Url::parse(&probe)
            .map_err(|_| "Geçerli bir HTTPS arama adresi girin".to_string())?;
        if parsed.scheme() != "https" || parsed.host_str().is_none() {
            return Err("Özel arama motorları HTTPS kullanmalı".into());
        }
        let id = format!("custom-{}", uuid::Uuid::new_v4());
        self.connection
            .execute(
                "INSERT INTO search_engines(id,name,template,built_in) VALUES (?1,?2,?3,0)",
                params![id, name.trim(), template.trim()],
            )
            .map_err(db_error)?;
        Ok(SearchEngine {
            id,
            name: name.trim().into(),
            template: template.trim().into(),
            built_in: false,
        })
    }

    pub fn remove_search_engine(&self, id: &str) -> Result<(), String> {
        let removed = self
            .connection
            .execute(
                "DELETE FROM search_engines WHERE id=?1 AND built_in=0",
                [id],
            )
            .map_err(db_error)?;
        if removed == 0 {
            return Err("Yerleşik arama motorları silinemez".into());
        }
        if self.get_setting("search_engine")?.as_deref() == Some(id) {
            self.set_setting("search_engine", "duckduckgo")?;
        }
        Ok(())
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

    pub fn import_bookmarks(&self, items: &[ImportBookmark]) -> Result<usize, String> {
        let tx = self.connection.unchecked_transaction().map_err(db_error)?;
        let mut count = 0;
        for item in items {
            let Ok(url) = url::Url::parse(item.url.trim()) else {
                continue;
            };
            if !matches!(url.scheme(), "http" | "https") || item.title.trim().is_empty() {
                continue;
            }
            tx.execute(
                "INSERT INTO bookmarks(title,url,folder) VALUES (?1,?2,?3) ON CONFLICT(url) DO UPDATE SET title=excluded.title,folder=excluded.folder",
                params![item.title.trim(), url.as_str(), item.folder.as_deref()],
            ).map_err(db_error)?;
            count += 1;
        }
        tx.commit().map_err(db_error)?;
        Ok(count)
    }

    pub fn import_passwords(&self, items: &[ImportPassword]) -> Result<usize, String> {
        let mut prepared = Vec::new();
        for item in items {
            let Ok(url) = url::Url::parse(item.url.trim()) else {
                continue;
            };
            if !matches!(url.scheme(), "http" | "https")
                || item.username.is_empty()
                || item.password.is_empty()
            {
                continue;
            }
            let secret_ref = uuid::Uuid::new_v4().to_string();
            let entry = match keyring::Entry::new("app.bagini.browser", &secret_ref) {
                Ok(entry) => entry,
                Err(error) => {
                    Self::delete_keyring_refs(
                        prepared
                            .iter()
                            .map(|row: &(String, String, String, String)| row.0.as_str()),
                    );
                    return Err(format!("Güvenli parola kasası kullanılamıyor: {error}"));
                }
            };
            if let Err(error) = entry.set_password(&item.password) {
                Self::delete_keyring_refs(
                    prepared
                        .iter()
                        .map(|row: &(String, String, String, String)| row.0.as_str()),
                );
                return Err(format!(
                    "Parola işletim sistemi kasasına yazılamadı: {error}"
                ));
            }
            prepared.push((
                secret_ref,
                item.name
                    .as_deref()
                    .unwrap_or(url.host_str().unwrap_or("Giriş"))
                    .to_string(),
                url.to_string(),
                item.username.clone(),
            ));
        }

        let tx = match self.connection.unchecked_transaction() {
            Ok(tx) => tx,
            Err(error) => {
                Self::delete_keyring_refs(prepared.iter().map(|row| row.0.as_str()));
                return Err(db_error(error));
            }
        };
        for (secret_ref, name, url, username) in &prepared {
            if let Err(error) = tx.execute(
                "INSERT INTO passwords(name,url,username,secret_ref) VALUES (?1,?2,?3,?4)",
                params![name, url, username, secret_ref],
            ) {
                drop(tx);
                Self::delete_keyring_refs(prepared.iter().map(|row| row.0.as_str()));
                return Err(db_error(error));
            }
        }
        if let Err(error) = tx.commit() {
            Self::delete_keyring_refs(prepared.iter().map(|row| row.0.as_str()));
            return Err(db_error(error));
        }
        Ok(prepared.len())
    }

    fn delete_keyring_refs<'a>(refs: impl Iterator<Item = &'a str>) {
        for secret_ref in refs {
            if let Ok(entry) = keyring::Entry::new("app.bagini.browser", secret_ref) {
                let _ = entry.delete_credential();
            }
        }
    }

    pub fn list_passwords(&self) -> Result<Vec<PasswordEntry>, String> {
        let mut statement = self
            .connection
            .prepare("SELECT id,name,url,username FROM passwords ORDER BY name COLLATE NOCASE")
            .map_err(db_error)?;
        let rows = statement
            .query_map([], |row| {
                Ok(PasswordEntry {
                    id: row.get(0)?,
                    name: row.get(1)?,
                    url: row.get(2)?,
                    username: row.get(3)?,
                })
            })
            .map_err(db_error)?
            .collect::<Result<Vec<_>, _>>()
            .map_err(db_error)?;
        Ok(rows)
    }

    pub fn password(&self, id: i64) -> Result<String, String> {
        let secret_ref: String = self
            .connection
            .query_row(
                "SELECT secret_ref FROM passwords WHERE id=?1",
                [id],
                |row| row.get(0),
            )
            .map_err(db_error)?;
        keyring::Entry::new("app.bagini.browser", &secret_ref)
            .and_then(|entry| entry.get_password())
            .map_err(|e| format!("Parola işletim sistemi kasasından okunamadı: {e}"))
    }

    pub fn add_download(&self, url: &str, path: &Path) -> Result<(), String> {
        let path_text = path.to_string_lossy();
        let file_name = path
            .file_name()
            .and_then(|s| s.to_str())
            .unwrap_or("İndirilen dosya");
        self.connection
            .execute(
                "INSERT INTO downloads(url,path,file_name,status) VALUES (?1,?2,?3,'downloading')",
                params![url, path_text, file_name],
            )
            .map_err(db_error)?;
        Ok(())
    }

    pub fn finish_download(
        &self,
        url: &str,
        path: Option<&Path>,
        success: bool,
    ) -> Result<(), String> {
        self.connection.execute(
            "UPDATE downloads SET path=COALESCE(?1,path),status=?2,finished_at=strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id=(SELECT id FROM downloads WHERE url=?3 AND status='downloading' ORDER BY id DESC LIMIT 1)",
            params![path.map(|p| p.to_string_lossy().into_owned()), if success {"completed"} else {"failed"}, url],
        ).map_err(db_error)?;
        Ok(())
    }

    pub fn downloads(&self) -> Result<Vec<DownloadEntry>, String> {
        let mut statement = self.connection.prepare("SELECT id,url,path,file_name,status,started_at,finished_at FROM downloads ORDER BY id DESC LIMIT 500").map_err(db_error)?;
        let rows = statement
            .query_map([], |row| {
                Ok(DownloadEntry {
                    id: row.get(0)?,
                    url: row.get(1)?,
                    path: row.get(2)?,
                    file_name: row.get(3)?,
                    status: row.get(4)?,
                    started_at: row.get(5)?,
                    finished_at: row.get(6)?,
                })
            })
            .map_err(db_error)?
            .collect::<Result<Vec<_>, _>>()
            .map_err(db_error)?;
        Ok(rows)
    }

    pub fn clear_finished_downloads(&self) -> Result<(), String> {
        self.connection
            .execute("DELETE FROM downloads WHERE status != 'downloading'", [])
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
        let secret_refs = {
            let mut statement = self
                .connection
                .prepare("SELECT secret_ref FROM passwords")
                .map_err(db_error)?;
            let refs = statement
                .query_map([], |row| row.get::<_, String>(0))
                .map_err(db_error)?
                .collect::<Result<Vec<_>, _>>()
                .map_err(db_error)?;
            refs
        };
        for secret_ref in secret_refs {
            let entry = keyring::Entry::new("app.bagini.browser", &secret_ref)
                .map_err(|e| format!("Parola kasasına erişilemedi: {e}"))?;
            entry
                .delete_credential()
                .map_err(|e| format!("Parola kasasından kayıt silinemedi: {e}"))?;
        }
        self.connection
            .execute_batch(
                "DELETE FROM bookmarks;
                 DELETE FROM history;
                 DELETE FROM downloads;
                 DELETE FROM passwords;
                 DELETE FROM search_engines WHERE built_in=0;
                 DELETE FROM settings;
                 PRAGMA wal_checkpoint(TRUNCATE);
                 VACUUM;",
            )
            .map_err(db_error)?;
        self.set_default("search_engine", "duckduckgo")?;
        self.set_default("history_enabled", "false")?;
        self.set_default("clear_data_on_close", "true")?;
        self.set_default("language", "tr")?;
        Ok(())
    }
}

fn built_in_search_engines() -> Vec<SearchEngine> {
    vec![
        SearchEngine {
            id: "duckduckgo".into(),
            name: "DuckDuckGo".into(),
            template: "https://duckduckgo.com/?q={query}".into(),
            built_in: true,
        },
        SearchEngine {
            id: "startpage".into(),
            name: "Startpage".into(),
            template: "https://www.startpage.com/sp/search?query={query}".into(),
            built_in: true,
        },
        SearchEngine {
            id: "brave".into(),
            name: "Brave Search".into(),
            template: "https://search.brave.com/search?q={query}".into(),
            built_in: true,
        },
        SearchEngine {
            id: "google".into(),
            name: "Google".into(),
            template: "https://www.google.com/search?q={query}".into(),
            built_in: true,
        },
        SearchEngine {
            id: "yandex".into(),
            name: "Yandex".into(),
            template: "https://yandex.com/search/?text={query}".into(),
            built_in: true,
        },
    ]
}

fn db_error(error: rusqlite::Error) -> String {
    format!("Yerel veritabanı hatası: {error}")
}
