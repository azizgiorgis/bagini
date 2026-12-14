import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { parsePublicSuffixList } from './password-domain.js';
import { migrateVaultSchema } from './vault-migration.js';
import { PasswordVault, type VaultStoredEntry, type VaultRepository, type SecretStorage } from './vault.js';
import { checkStorageAvailability } from './storage-policy.js';

class MemoryStorage implements SecretStorage {
  isAvailable() { return true; }
  async encrypt(value: string) { return new TextEncoder().encode(`test:${value}`); }
  async decrypt(value: Uint8Array) { return new TextDecoder().decode(value).slice(5); }
}

class MemoryRepository implements VaultRepository {
  entries: VaultStoredEntry[] = [];
  vaultSchemaReady() { return true; }
  vaultEntries() { return this.entries.map((entry) => ({ ...entry })); }
  insertVaultEntry(value: Omit<VaultStoredEntry, 'id'>) { const id = this.entries.length + 1; this.entries.push({ ...value, id }); return id; }
  updateVaultEntry(id: number, value: Omit<VaultStoredEntry, 'id'>) { this.entries = this.entries.map((entry) => entry.id === id ? { ...value, id } : entry); }
  deletePassword(id: number) { this.entries = this.entries.filter((entry) => entry.id !== id); }
  markVaultEntryUsed(id: number, at: string) { const entry = this.entries.find((item) => item.id === id); if (entry) entry.lastUsedAt = at; }
  setVaultEntryNeverSuggest(id: number, value: boolean) { const entry = this.entries.find((item) => item.id === id); if (entry) entry.neverSuggest = value; }
}

const psl = parsePublicSuffixList('com\nuk\nco.uk\ntr\ncom.tr');

test('safe storage platform policy reads Linux backend only and uses platform encryption availability elsewhere', () => {
  const cases = [
    { platform: 'linux', backend: 'gnome_libsecret', encryptionAvailable: true, expected: true },
    { platform: 'linux', backend: 'basic_text', encryptionAvailable: true, expected: false },
    { platform: 'linux', backend: 'unknown', encryptionAvailable: true, expected: false },
    { platform: 'win32', backend: 'not_used', encryptionAvailable: true, expected: true },
    { platform: 'win32', backend: 'not_used', encryptionAvailable: false, expected: false },
    { platform: 'darwin', backend: 'not_used', encryptionAvailable: true, expected: true },
  ];
  for (const item of cases) {
    assert.equal(
      checkStorageAvailability(item.platform, item.backend, item.encryptionAvailable).available,
      item.expected,
      `${item.platform}/${item.backend}/encryptionAvailable=${item.encryptionAvailable}`,
    );
  }
});

test('vault normalizes HTTPS origin and masks list data without returning a password', async () => {
  const repo = new MemoryRepository();
  const vault = new PasswordVault(repo, new MemoryStorage(), psl, () => new Date('2026-01-02T03:04:05Z'));
  await vault.upsert({ name: 'Mail', origin: 'https://mail.example.com/login?next=1', username: 'sample.user@example.com', password: 'synthetic-password', note: 'test note' });
  const listed = await vault.list();
  assert.equal(listed.length === 1, true);
  assert.equal(listed[0].origin === 'https://mail.example.com', true);
  assert.equal(listed[0].username !== 'sample.user@example.com', true);
  assert.equal(!('password' in listed[0]), true);
  assert.equal(!('encryptedPassword' in listed[0]), true);
  assert.equal(repo.entries[0].username === '', true);
  assert.equal(repo.entries[0].note === '' && repo.entries[0].encryptedNote !== null, true);
});

test('duplicate exact origin and username updates one record and preserves creation/use metadata', async () => {
  const repo = new MemoryRepository();
  let clock = 0;
  const vault = new PasswordVault(repo, new MemoryStorage(), psl, () => new Date(clock++ === 0 ? '2025-01-02T03:04:05Z' : '2026-01-02T03:04:05Z'));
  await vault.upsert({ name: 'Example', origin: 'https://example.com', username: 'user-a', password: 'old-secret' });
  repo.entries[0].lastUsedAt = '2025-12-01T00:00:00.000Z';
  const outcome = await vault.upsert({ name: 'Example updated', origin: 'https://example.com/path', username: 'user-a', password: 'new-secret' });
  assert.equal(outcome.outcome === 'updated', true);
  assert.equal(repo.entries.length === 1, true);
  assert.equal(repo.entries[0].createdAt !== repo.entries[0].updatedAt, true);
  assert.equal(repo.entries[0].lastUsedAt === '2025-12-01T00:00:00.000Z', true);
});

test('matching prefers exact origins, supports PSL-related subdomains, and excludes opted-out entries', async () => {
  const repo = new MemoryRepository();
  const vault = new PasswordVault(repo, new MemoryStorage(), psl);
  await vault.import([
    { name: 'Root', origin: 'https://example.com', username: 'root-user', password: 'secret-a' },
    { name: 'Exact', origin: 'https://login.example.com', username: 'exact-user', password: 'secret-b' },
    { name: 'Different suffix', origin: 'https://example.co.uk', username: 'other-user', password: 'secret-c' },
  ]);
  const exact = await vault.matches('https://login.example.com');
  assert.equal(exact.length === 1 && exact[0].exact, true);
  const related = await vault.matches('https://shop.example.com');
  assert.equal(related.some((entry) => entry.origin === 'https://example.com'), true);
  assert.equal(related.some((entry) => entry.origin === 'https://example.co.uk'), false);
  repo.setVaultEntryNeverSuggest(1, true);
  assert.equal((await vault.matches('https://shop.example.com')).some((entry) => entry.id === 1), false);
  await assert.rejects(() => vault.matches('http://example.com'));
});

test('migration adds metadata, encrypts legacy usernames, preserves row count, is idempotent, and rolls back on error', async () => {
  const db = new DatabaseSync(':memory:');
  db.exec("CREATE TABLE passwords(id INTEGER PRIMARY KEY,name TEXT NOT NULL,url TEXT NOT NULL,username TEXT NOT NULL,encrypted_secret BLOB NOT NULL); INSERT INTO passwords VALUES(1,'One','https://example.com/login','legacy-user',X'01'); INSERT INTO passwords VALUES(2,'Two','http://insecure.example','legacy-user-2',X'02');");
  const encrypted = await migrateVaultSchema(db, async (value) => new TextEncoder().encode(`encrypted:${value}`));
  assert.equal(encrypted.before === 2 && encrypted.after === 2, true);
  assert.equal(encrypted.legacyUsernamesEncrypted === 2, true);
  assert.equal(encrypted.invalidOriginsDisabled === 1, true);
  assert.equal(Number((db.prepare("SELECT COUNT(*) AS count FROM passwords WHERE username != ''").get() as { count: number }).count) === 0, true);
  assert.equal(Number((db.prepare("SELECT COUNT(*) AS count FROM passwords WHERE never_suggest=1").get() as { count: number }).count) === 1, true);
  assert.equal((await migrateVaultSchema(db, async (value) => new TextEncoder().encode(value))).after === 2, true);
  db.close();

  const rollback = new DatabaseSync(':memory:');
  rollback.exec("CREATE TABLE passwords(id INTEGER PRIMARY KEY,name TEXT NOT NULL,url TEXT NOT NULL,username TEXT NOT NULL,encrypted_secret BLOB NOT NULL); INSERT INTO passwords VALUES(1,'One','https://example.com','legacy-user',X'01');");
  await assert.rejects(() => migrateVaultSchema(rollback, async () => { throw new Error('synthetic storage failure'); }));
  assert.equal((rollback.prepare('PRAGMA table_info(passwords)').all() as { name: string }[]).some((column) => column.name === 'origin'), false);
  assert.equal(Number((rollback.prepare('SELECT COUNT(*) AS count FROM passwords').get() as { count: number }).count) === 1, true);
  rollback.close();
});
