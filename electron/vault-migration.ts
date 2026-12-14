import type { DatabaseSync } from 'node:sqlite';
import { copyFileSync, existsSync, rmSync, chmodSync } from 'node:fs';

export type VaultMigrationResult = { before: number; after: number; legacyUsernamesEncrypted: number; invalidOriginsDisabled: number };

export async function migrateVaultSchema(db: DatabaseSync, encrypt: (value: string) => Promise<Uint8Array>): Promise<VaultMigrationResult> {
  const before = Number((db.prepare('SELECT COUNT(*) AS count FROM passwords').get() as { count: number }).count);
  const existing = new Set((db.prepare('PRAGMA table_info(passwords)').all() as { name: string }[]).map((row) => row.name));
  const additions: [string, string][] = [
    ['encrypted_username', 'BLOB'], ['origin', 'TEXT'], ['note', "TEXT NOT NULL DEFAULT ''"], ['encrypted_note', 'BLOB'],
    ['created_at', "TEXT NOT NULL DEFAULT ''"], ['updated_at', "TEXT NOT NULL DEFAULT ''"],
    ['last_used_at', 'TEXT'], ['never_suggest', 'INTEGER NOT NULL DEFAULT 0'],
  ];
  db.exec('BEGIN IMMEDIATE');
  try {
    for (const [name, definition] of additions) if (!existing.has(name)) db.exec(`ALTER TABLE passwords ADD COLUMN ${name} ${definition}`);
    const rows = db.prepare('SELECT id,url,username,note,encrypted_username AS encryptedUsername,encrypted_note AS encryptedNote FROM passwords ORDER BY id').all() as { id: number; url: string; username: string; note: string; encryptedUsername: Uint8Array | null; encryptedNote: Uint8Array | null }[];
    const update = db.prepare("UPDATE passwords SET origin=?,username=?,encrypted_username=COALESCE(encrypted_username,?),note='',encrypted_note=COALESCE(encrypted_note,?),created_at=CASE WHEN created_at='' THEN CURRENT_TIMESTAMP ELSE created_at END,updated_at=CASE WHEN updated_at='' THEN CURRENT_TIMESTAMP ELSE updated_at END,never_suggest=CASE WHEN ? IS NULL THEN 1 ELSE never_suggest END WHERE id=?");
    let legacyUsernamesEncrypted = 0;
    let invalidOriginsDisabled = 0;
    for (const row of rows) {
      let origin: string | null = null;
      try {
        const parsed = new URL(/^https?:\/\//i.test(row.url) ? row.url : `https://${row.url}`);
        if (parsed.protocol === 'https:' && !parsed.username && !parsed.password) origin = parsed.origin;
      } catch { /* Invalid stored URLs remain present but are excluded from suggestions. */ }
      let encryptedUsername: Uint8Array | null = row.encryptedUsername;
      if (!encryptedUsername && row.username) {
        encryptedUsername = await encrypt(row.username);
        legacyUsernamesEncrypted++;
      }
      let encryptedNote: Uint8Array | null = row.encryptedNote;
      if (!encryptedNote && row.note) encryptedNote = await encrypt(row.note);
      if (!origin) invalidOriginsDisabled++;
      update.run(origin, '', encryptedUsername, encryptedNote, origin, row.id);
    }
    const after = Number((db.prepare('SELECT COUNT(*) AS count FROM passwords').get() as { count: number }).count);
    if (after !== before) throw new Error('Migration parola kayıt sayısını değiştirdi.');
    db.exec('COMMIT');
    return { before, after, legacyUsernamesEncrypted, invalidOriginsDisabled };
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

export function restoreVaultSnapshot(target: string, snapshotPath: string): void {
  if (!existsSync(snapshotPath)) throw new Error('Geri alma kopyası bulunamadı.');
  // Caller closes the database before this function is used in the CLI.
  for (const suffix of ['', '-wal', '-shm']) {
    const source = `${snapshotPath}${suffix}`;
    const destination = `${target}${suffix}`;
    if (existsSync(source)) copyFileSync(source, destination);
    else if (existsSync(destination)) rmSync(destination);
  }
  chmodSync(target, 0o600);
}
