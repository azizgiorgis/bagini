import { app, safeStorage } from 'electron';
import { DatabaseSync } from 'node:sqlite';
import { chmodSync, copyFileSync, existsSync, mkdirSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { migrateVaultSchema, restoreVaultSnapshot } from './vault-migration.js';
import { checkStorageAvailability, storageUnavailableMessage } from './storage-policy.js';

app.setName('Bagin');
const userData = process.platform === 'linux'
  ? path.join(app.getPath('home'), '.local', 'share', 'app.bagini.browser')
  : path.join(app.getPath('appData'), 'app.bagini.browser');
app.setPath('userData', userData);
const profileDb = path.join(userData, 'bagini-electron.sqlite3');
const backupRoot = path.join(app.getPath('home'), 'bagin-yedek');
const backupDb = path.join(backupRoot, 'bagini-electron.sqlite3');
const hasInstanceLock = app.requestSingleInstanceLock();

function countPasswords(db: DatabaseSync): number {
  return Number((db.prepare('SELECT COUNT(*) AS count FROM passwords').get() as { count: number }).count);
}

function integrity(db: DatabaseSync): void {
  const result = db.prepare('PRAGMA integrity_check').get() as { integrity_check: string };
  if (result.integrity_check !== 'ok') throw new Error('SQLite bütünlük kontrolü başarısız.');
}

async function run() {
  if (!hasInstanceLock) throw new Error('Bagin açık görünüyor. Migration için uygulamayı kapatıp yeniden deneyin.');
  if (!existsSync(profileDb)) throw new Error('Yerel Bagin veritabanı bulunamadı.');
  if (!existsSync(backupDb)) throw new Error('~/bagin-yedek içindeki veritabanı yedeği bulunamadı.');
  for (const suffix of ['', '-wal', '-shm']) {
    const file = `${backupDb}${suffix}`;
    if (existsSync(file) && (statSync(file).mode & 0o077) !== 0) throw new Error('Yedek veritabanı dosyalarının izinleri 0600 olmalı.');
  }
  const oldBackup = new DatabaseSync(backupDb, { readOnly: true });
  try { integrity(oldBackup); } finally { oldBackup.close(); }

  if (process.argv.includes('--rollback')) {
    const snapshots = readdirSync(backupRoot).filter((name) => name.startsWith('vault-migration-')).sort();
    const snapshot = snapshots.at(-1);
    if (!snapshot) throw new Error('Geri alınabilir migration kopyası bulunamadı.');
    restoreVaultSnapshot(profileDb, path.join(backupRoot, snapshot, 'bagini-electron.sqlite3'));
    console.log(`Vault migration geri alındı. Kaynak kopya: ${snapshot}`);
    app.quit();
    return;
  }

  const encryptionAvailable = safeStorage.isEncryptionAvailable();
  const backend = process.platform === 'linux' ? safeStorage.getSelectedStorageBackend() : 'not_used';
  const storageAvailability = checkStorageAvailability(process.platform, backend, encryptionAvailable);
  if (!storageAvailability.available) throw new Error(`${storageUnavailableMessage(storageAvailability)} Migration uygulanmadı.`);
  const db = new DatabaseSync(profileDb);
  db.exec('PRAGMA busy_timeout=5000');
  const before = countPasswords(db);
  integrity(db);
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const snapshotDir = path.join(backupRoot, `vault-migration-${stamp}`);
  mkdirSync(snapshotDir, { recursive: true, mode: 0o700 });
  chmodSync(snapshotDir, 0o700);
  const snapshotPath = path.join(snapshotDir, 'bagini-electron.sqlite3');
  try {
    db.exec(`VACUUM INTO '${snapshotPath.replace(/'/g, "''")}'`);
    chmodSync(snapshotPath, 0o600);
    const result = await migrateVaultSchema(db, async (value) => new Uint8Array(await safeStorage.encryptStringAsync(value)));
    integrity(db);
    if (result.before !== result.after) throw new Error('Kayıt sayısı değişti.');
    db.close();
    console.log(`Migration tamamlandı. kayıt=${result.after} şifreli_kullanıcı_adı=${result.legacyUsernamesEncrypted} öneri_dışı_geçersiz_origin=${result.invalidOriginsDisabled} geri_alma=${snapshotDir}`);
  } catch (error) {
    try { db.close(); } catch { /* close after SQLite error */ }
    try { restoreVaultSnapshot(profileDb, snapshotPath); } catch { /* preserve original error */ }
    throw error;
  }
  app.quit();
}

if (!hasInstanceLock) {
  app.quit();
} else {
  app.whenReady().then(run).catch((error: unknown) => {
    console.error(`Vault migration başarısız: ${error instanceof Error ? error.message : 'bilinmeyen hata'}`);
    app.exit(1);
  });
}
