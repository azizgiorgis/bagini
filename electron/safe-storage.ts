import { safeStorage } from 'electron';
import type { LoginSecretStorage } from './login-vault.js';

export class ElectronSecretStorage implements LoginSecretStorage {
  isAvailable(): boolean {
    try {
      if (!safeStorage.isEncryptionAvailable()) return false;
      if (process.platform !== 'linux') return true;
      const backend = safeStorage.getSelectedStorageBackend();
      return backend !== 'basic_text' && backend !== 'unknown';
    } catch { return false; }
  }
  unavailableMessage(): string {
    if (process.platform === 'linux') return 'Linux anahtarlık servisi kullanılamıyor. GNOME Keyring veya KWallet hizmetini başlatıp Bagin’i yeniden açın.';
    if (process.platform === 'win32') return 'Windows güvenli şifreleme servisi kullanılamıyor. Windows kullanıcı hesabınızın koruma hizmetlerini kontrol edip Bagin’i yeniden açın.';
    return 'İşletim sisteminin güvenli şifreleme servisi kullanılamıyor.';
  }
  async encrypt(value: string): Promise<Uint8Array> {
    if (!this.isAvailable()) throw new Error(this.unavailableMessage());
    return new Uint8Array(await safeStorage.encryptStringAsync(value));
  }
  async decrypt(value: Uint8Array): Promise<string> {
    if (!this.isAvailable()) throw new Error(this.unavailableMessage());
    return (await safeStorage.decryptStringAsync(Buffer.from(value))).result;
  }
}
