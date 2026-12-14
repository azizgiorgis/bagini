import { passwordDomainMatch, type PublicSuffixRules } from './password-domain.js';

export type VaultStoredEntry = {
  id: number;
  name: string;
  url: string;
  origin: string | null;
  username: string;
  encryptedUsername: Uint8Array | null;
  encryptedPassword: Uint8Array;
  note: string;
  encryptedNote: Uint8Array | null;
  createdAt: string;
  updatedAt: string;
  lastUsedAt: string | null;
  neverSuggest: boolean;
};

export type VaultListEntry = {
  id: number;
  name: string;
  url: string;
  origin: string;
  username: string;
  neverSuggest: boolean;
};

export type VaultCredentialInput = {
  name: string;
  origin: string;
  username: string;
  password: string;
  note?: string;
};

export type VaultCredential = { username: string; password: string };
export type VaultMatch = VaultListEntry & { exact: boolean };

export interface SecretStorage {
  isAvailable(): boolean | Promise<boolean>;
  encrypt(value: string): Promise<Uint8Array>;
  decrypt(value: Uint8Array): Promise<string>;
}

export interface VaultRepository {
  vaultSchemaReady(): boolean;
  vaultEntries(): VaultStoredEntry[];
  insertVaultEntry(value: Omit<VaultStoredEntry, 'id'>): number;
  updateVaultEntry(id: number, value: Omit<VaultStoredEntry, 'id'>): void;
  deletePassword(id: number): void;
  markVaultEntryUsed(id: number, at: string): void;
  setVaultEntryNeverSuggest(id: number, value: boolean): void;
}

export const VAULT_MIGRATION_REQUIRED = 'Parola kasası için `npm run vault:migrate` komutunu çalıştırın.';

function canonicalHttpsOrigin(value: string): string {
  let parsed: URL;
  try { parsed = new URL(value); } catch { throw new Error('Parola kaydının adresi geçersiz.'); }
  if (parsed.protocol !== 'https:' || parsed.username || parsed.password) throw new Error('Parolalar yalnızca HTTPS adreslerinde kullanılabilir.');
  return parsed.origin;
}

function storedOrigin(entry: VaultStoredEntry): string | null {
  if (entry.origin) {
    try { return canonicalHttpsOrigin(entry.origin); } catch { return null; }
  }
  try { return canonicalHttpsOrigin(entry.url); } catch { return null; }
}

export function maskVaultUsername(value: string): string {
  const username = value.trim();
  if (!username) return 'Kullanıcı adı yok';
  const emailAt = username.indexOf('@');
  if (emailAt > 0 && emailAt < username.length - 1) {
    const local = username.slice(0, emailAt);
    return `${Array.from(local)[0]}•••@•••`;
  }
  if (/^\d+$/.test(username)) return '••••••••';
  const chars = Array.from(username);
  if (chars.length <= 2) return '••••';
  return `${chars[0]}${'•'.repeat(Math.min(chars.length - 2, 8))}${chars.at(-1)}`;
}

export class PasswordVault {
  constructor(
    private readonly repository: VaultRepository,
    private readonly storage: SecretStorage,
    private readonly pslRules: PublicSuffixRules,
    private readonly now: () => Date = () => new Date(),
  ) {}

  private async assertStorageAvailable() {
    if (!await this.storage.isAvailable()) throw new Error('İşletim sistemi güvenli parola deposu kullanılamıyor.');
  }

  private async usernameFor(entry: VaultStoredEntry): Promise<string> {
    if (entry.encryptedUsername) {
      try { return await this.storage.decrypt(entry.encryptedUsername); }
      catch { return ''; }
    }
    return entry.username;
  }

  async list(): Promise<VaultListEntry[]> {
    const result: VaultListEntry[] = [];
    for (const entry of this.repository.vaultEntries()) {
      const origin = storedOrigin(entry);
      if (!origin) continue;
      result.push({
        id: entry.id,
        name: entry.name,
        url: origin,
        origin,
        username: maskVaultUsername(await this.usernameFor(entry)),
        neverSuggest: entry.neverSuggest,
      });
    }
    return result;
  }

  async matches(pageOrigin: string): Promise<VaultMatch[]> {
    const origin = canonicalHttpsOrigin(pageOrigin);
    await this.assertStorageAvailable();
    const eligible = this.repository.vaultEntries().flatMap((entry) => {
      if (entry.neverSuggest) return [];
      const savedOrigin = storedOrigin(entry);
      if (!savedOrigin) return [];
      const match = passwordDomainMatch(origin, savedOrigin, this.pslRules);
      return match === 'none' ? [] : [{ entry, savedOrigin, exact: match === 'exact' }];
    });
    const exact = eligible.filter((item) => item.exact);
    const selected = exact.length ? exact : eligible;
    const result: VaultMatch[] = [];
    for (const item of selected) result.push({
      id: item.entry.id,
      name: item.entry.name,
      url: item.savedOrigin,
      origin: item.savedOrigin,
      username: maskVaultUsername(await this.usernameFor(item.entry)),
      neverSuggest: item.entry.neverSuggest,
      exact: item.exact,
    });
    return result;
  }

  async credentialsForFill(id: number, pageOrigin: string, allowRelated = false): Promise<VaultCredential | null> {
    const origin = canonicalHttpsOrigin(pageOrigin);
    if (!Number.isSafeInteger(id) || id <= 0) return null;
    await this.assertStorageAvailable();
    const entry = this.repository.vaultEntries().find((candidate) => candidate.id === id);
    if (!entry || entry.neverSuggest || !entry.encryptedPassword) return null;
    const savedOrigin = storedOrigin(entry);
    if (!savedOrigin) return null;
    const match = passwordDomainMatch(origin, savedOrigin, this.pslRules);
    if (match !== 'exact' && !(allowRelated && match === 'related')) return null;
    const username = await this.usernameFor(entry);
    const password = await this.storage.decrypt(entry.encryptedPassword);
    if (this.repository.vaultSchemaReady()) this.repository.markVaultEntryUsed(id, this.now().toISOString());
    return { username, password };
  }

  async classifySaveCandidate(input: Pick<VaultCredentialInput, 'origin' | 'username' | 'password'>): Promise<'identical' | 'password-changed' | 'missing'> {
    if (!this.repository.vaultSchemaReady()) throw new Error(VAULT_MIGRATION_REQUIRED);
    await this.assertStorageAvailable();
    const origin = canonicalHttpsOrigin(input.origin);
    const username = input.username.trim().toLowerCase();
    let matchingUsername = false;
    for (const entry of this.repository.vaultEntries()) {
      if (storedOrigin(entry) !== origin) continue;
      if ((await this.usernameFor(entry)).trim().toLowerCase() !== username) continue;
      matchingUsername = true;
      if (!entry.encryptedPassword) continue;
      try {
        if (await this.storage.decrypt(entry.encryptedPassword) === input.password) {
          this.repository.markVaultEntryUsed(entry.id, this.now().toISOString());
          return 'identical';
        }
      } catch {
        // If an existing secret cannot be decrypted, offer an explicit update.
      }
    }
    return matchingUsername ? 'password-changed' : 'missing';
  }

  async revealPassword(id: number): Promise<string | null> {
    if (!Number.isSafeInteger(id) || id <= 0) return null;
    await this.assertStorageAvailable();
    const entry = this.repository.vaultEntries().find((candidate) => candidate.id === id);
    if (!entry?.encryptedPassword) return null;
    return this.storage.decrypt(entry.encryptedPassword);
  }

  async upsert(input: VaultCredentialInput): Promise<{ id: number; outcome: 'added' | 'updated' }> {
    if (!this.repository.vaultSchemaReady()) throw new Error(VAULT_MIGRATION_REQUIRED);
    await this.assertStorageAvailable();
    const origin = canonicalHttpsOrigin(input.origin);
    const name = input.name.trim().slice(0, 200) || new URL(origin).hostname;
    const username = input.username.trim();
    const password = input.password;
    const note = (input.note ?? '').slice(0, 4000);
    if (!username || username.length > 1024 || !password || password.length > 4096) throw new Error('Giriş bilgisi geçersiz.');

    let existing: VaultStoredEntry | undefined;
    for (const entry of this.repository.vaultEntries()) {
      if (storedOrigin(entry) !== origin) continue;
      if ((await this.usernameFor(entry)).trim().toLowerCase() === username.toLowerCase()) { existing = entry; break; }
    }
    const now = this.now().toISOString();
    const encryptedUsername = await this.storage.encrypt(username);
    const encryptedPassword = await this.storage.encrypt(password);
    const encryptedNote = note ? await this.storage.encrypt(note) : null;
    const values: Omit<VaultStoredEntry, 'id'> = {
      name, url: origin, origin, username: '', encryptedUsername, encryptedPassword,
      note: '', encryptedNote, createdAt: existing?.createdAt || now, updatedAt: now,
      lastUsedAt: existing?.lastUsedAt ?? null, neverSuggest: existing?.neverSuggest ?? false,
    };
    if (existing) {
      this.repository.updateVaultEntry(existing.id, values);
      return { id: existing.id, outcome: 'updated' };
    }
    return { id: this.repository.insertVaultEntry(values), outcome: 'added' };
  }

  async import(items: VaultCredentialInput[]): Promise<{ added: number; updated: number }> {
    let added = 0;
    let updated = 0;
    for (const item of items) {
      const outcome = await this.upsert(item);
      if (outcome.outcome === 'added') added++;
      else updated++;
    }
    return { added, updated };
  }

  delete(id: number) {
    if (!Number.isSafeInteger(id) || id <= 0) throw new Error('Parola kaydı bulunamadı.');
    this.repository.deletePassword(id);
  }

  setNeverSuggest(id: number, value: boolean) {
    if (!this.repository.vaultSchemaReady()) throw new Error(VAULT_MIGRATION_REQUIRED);
    if (!Number.isSafeInteger(id) || id <= 0 || typeof value !== 'boolean') throw new Error('Parola kaydı geçersiz.');
    this.repository.setVaultEntryNeverSuggest(id, value);
  }
}
