import { safeStorage } from 'electron';
import type { SecretStorage } from './vault.js';
import { checkStorageAvailability, storageUnavailableMessage } from './storage-policy.js';

export class ElectronSecretStorage implements SecretStorage {
  availability() {
    try {
      const encryptionAvailable = safeStorage.isEncryptionAvailable();
      const backend = process.platform === 'linux' ? safeStorage.getSelectedStorageBackend() : 'not_used';
      return checkStorageAvailability(process.platform, backend, encryptionAvailable);
    } catch {
      return checkStorageAvailability(process.platform, 'unknown', false);
    }
  }
  isAvailable(): boolean {
    return this.availability().available;
  }
  unavailableMessage(): string {
    return storageUnavailableMessage(this.availability());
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
