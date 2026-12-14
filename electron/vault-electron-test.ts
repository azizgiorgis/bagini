import { app, safeStorage } from 'electron';
import { DatabaseSync } from 'node:sqlite';
import { chmodSync, copyFileSync, existsSync, mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { migrateVaultSchema } from './vault-migration.js';
import { checkStorageAvailability, storageUnavailableMessage } from './storage-policy.js';

app.whenReady().then(async () => {
  let temporaryDirectory: string | null = null;
  let db: DatabaseSync | null = null;
  try {
    const encryptionAvailable = safeStorage.isEncryptionAvailable();
    const backend = process.platform === 'linux' ? safeStorage.getSelectedStorageBackend() : 'not_used';
    const storageAvailability = checkStorageAvailability(process.platform, backend, encryptionAvailable);
    if (!storageAvailability.available) throw new Error(storageUnavailableMessage(storageAvailability));
    const probe = await safeStorage.encryptStringAsync('synthetic-vault-test-value');
    const decoded = (await safeStorage.decryptStringAsync(probe)).result;
    if (decoded !== 'synthetic-vault-test-value') throw new Error('safeStorage roundtrip başarısız.');

    const source = path.join(app.getPath('home'), 'bagin-yedek', 'bagini-electron.sqlite3');
    if (!existsSync(source)) throw new Error('~/bagin-yedek veritabanı yedeği bulunamadı.');
    temporaryDirectory = mkdtempSync(path.join(os.tmpdir(), 'bagin-vault-electron-'));
    chmodSync(temporaryDirectory, 0o700);
    const copied = path.join(temporaryDirectory, 'bagini-electron.sqlite3');
    for (const suffix of ['', '-wal', '-shm']) if (existsSync(`${source}${suffix}`)) { copyFileSync(`${source}${suffix}`, `${copied}${suffix}`); chmodSync(`${copied}${suffix}`, 0o600); }
    db = new DatabaseSync(copied);
    const before = Number((db.prepare('SELECT COUNT(*) AS count FROM passwords').get() as { count: number }).count);
    const result = await migrateVaultSchema(db, async (value) => new Uint8Array(await safeStorage.encryptStringAsync(value)));
    const integrity = (db.prepare('PRAGMA integrity_check').get() as { integrity_check: string }).integrity_check;
    const after = Number((db.prepare('SELECT COUNT(*) AS count FROM passwords').get() as { count: number }).count);
    if (integrity !== 'ok' || before !== after || result.after !== before) throw new Error('Kopya migration doğrulaması başarısız.');
    console.log(`Electron safeStorage testi başarılı; backend=${backend}; encryptionAvailable=true; kopya_kayıt=${after}; bütünlük=ok`);
  } catch (error) {
    console.error(`Electron parola testi başarısız: ${error instanceof Error ? error.message : 'bilinmeyen hata'}`);
    app.exit(1);
    return;
  } finally {
    try { db?.close(); } catch { /* already closed */ }
    if (temporaryDirectory) rmSync(temporaryDirectory, { recursive: true, force: true });
  }
  app.quit();
});
