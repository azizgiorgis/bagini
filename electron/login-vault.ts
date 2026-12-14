import type { LocalDatabase, LoginCredentialRow } from './database.js';
export interface LoginSecretStorage { isAvailable(): boolean; encrypt(value: string): Promise<Uint8Array>; decrypt(value: Uint8Array): Promise<string> }

export type LoginInput = { origin: string; username: string; password: string };
export type LoginListItem = { id: number; origin: string; username: string; lastUsedAt: string | null };

function exactHttpsOrigin(value: string): string {
  const parsed = new URL(value);
  if (parsed.protocol !== 'https:' || parsed.username || parsed.password || parsed.origin !== value || parsed.origin === 'null') throw new Error('Yalnızca tam HTTPS site adresleri desteklenir.');
  return parsed.origin;
}

export class LoginVault {
  constructor(private readonly db: LocalDatabase, private readonly storage: LoginSecretStorage) {}
  private async username(row: LoginCredentialRow) { return this.storage.decrypt(row.usernameCipher); }
  async list(query = ''): Promise<LoginListItem[]> {
    const needle = query.trim().toLocaleLowerCase();
    const result: LoginListItem[] = [];
    for (const row of this.db.loginCredentials()) {
      const username = await this.username(row);
      const host = new URL(row.origin).hostname;
      if (needle && !host.toLocaleLowerCase().includes(needle) && !username.toLocaleLowerCase().includes(needle)) continue;
      result.push({ id: row.id, origin: row.origin, username: username ? `${username.slice(0, 1)}•••` : '', lastUsedAt: row.lastUsedAt });
    }
    return result;
  }
  async findForOrigin(originValue: string): Promise<{ row: LoginCredentialRow; username: string; password: string } | null> {
    const origin = exactHttpsOrigin(originValue);
    const rows = this.db.loginCredentials().filter((row) => row.origin === origin);
    for (const row of rows) {
      const username = await this.storage.decrypt(row.usernameCipher);
      const password = await this.storage.decrypt(row.passwordCipher);
      if (username && password) return { row, username, password };
    }
    return null;
  }
  async save(input: LoginInput): Promise<'saved' | 'updated' | 'same'> {
    const origin = exactHttpsOrigin(input.origin);
    const username = input.username.trim();
    const password = input.password;
    if (!username || !password || username.length > 1024 || password.length > 4096) throw new Error('Giriş bilgisi geçersiz.');
    const rows = this.db.loginCredentials().filter((row) => row.origin === origin);
    const lowered = username.toLocaleLowerCase();
    for (const row of rows) {
      const oldUsername = await this.storage.decrypt(row.usernameCipher);
      if (oldUsername.toLocaleLowerCase() !== lowered) continue;
      const oldPassword = await this.storage.decrypt(row.passwordCipher);
      if (oldPassword === password) {
        this.db.markLoginCredentialUsed(row.id, new Date().toISOString());
        return 'same';
      }
      this.db.updateLoginCredential(row.id, await this.storage.encrypt(username), await this.storage.encrypt(password), new Date().toISOString());
      return 'updated';
    }
    this.db.addLoginCredential(origin, await this.storage.encrypt(username), await this.storage.encrypt(password), new Date().toISOString());
    return 'saved';
  }
  delete(id: number) { if (!Number.isSafeInteger(id) || id <= 0) throw new Error('Kayıt kimliği geçersiz.'); this.db.deleteLoginCredential(id); }
  async import(items: LoginInput[]) {
    let added = 0, updated = 0, skipped = 0;
    for (const item of items.slice(0, 2000)) {
      try { const state = await this.save(item); if (state === 'saved') added++; else if (state === 'updated') updated++; }
      catch { skipped++; }
    }
    return { added, updated, skipped: skipped + Math.max(0, items.length - 2000) };
  }
}
