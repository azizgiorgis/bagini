import { safeStorage } from 'electron';
import type { SecretStorage } from './vault.js';

export class ElectronSecretStorage implements SecretStorage {
  isAvailable(): boolean {
    try {
      return safeStorage.isEncryptionAvailable() &&
        !['basic_text', 'unknown'].includes(safeStorage.getSelectedStorageBackend());
    } catch { return false; }
  }
  async encrypt(value: string): Promise<Uint8Array> {
    if (!this.isAvailable()) throw new Error('İşletim sistemi güvenli parola deposu kullanılamıyor.');
    return new Uint8Array(await safeStorage.encryptStringAsync(value));
  }
  async decrypt(value: Uint8Array): Promise<string> {
    if (!this.isAvailable()) throw new Error('İşletim sistemi güvenli parola deposu kullanılamıyor.');
    return (await safeStorage.decryptStringAsync(Buffer.from(value))).result;
  }
}
