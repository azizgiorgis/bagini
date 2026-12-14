export type StorageFailureReason = 'linux-keyring-unavailable' | 'windows-encryption-unavailable' | 'macos-keychain-unavailable' | 'platform-encryption-unavailable';

export type StorageAvailability = {
  available: boolean;
  reason?: StorageFailureReason;
};

export function checkStorageAvailability(platform: string, backend: string, encryptionAvailable: boolean): StorageAvailability {
  if (platform === 'linux') {
    if (!encryptionAvailable || backend === 'basic_text' || backend === 'unknown') {
      return { available: false, reason: 'linux-keyring-unavailable' };
    }
    return { available: true };
  }

  if (encryptionAvailable) return { available: true };
  if (platform === 'win32') return { available: false, reason: 'windows-encryption-unavailable' };
  if (platform === 'darwin') return { available: false, reason: 'macos-keychain-unavailable' };
  return { available: false, reason: 'platform-encryption-unavailable' };
}

export function storageUnavailableMessage(availability: StorageAvailability): string {
  switch (availability.reason) {
    case 'linux-keyring-unavailable':
      return 'Linux’ta güvenli parola kasası için Secret Service anahtarlığı kullanılamıyor. GNOME Keyring veya KWallet’in çalıştığını ve masaüstü oturumunuzun açık olduğunu kontrol edip Bagin’i yeniden başlatın.';
    case 'windows-encryption-unavailable':
      return 'Windows kullanıcı hesabının DPAPI şifrelemesi kullanılamıyor. Windows hesabınızda oturum açıp sistemi yeniden başlatın; sorun sürerse parola kasası bu oturumda kullanılamaz.';
    case 'macos-keychain-unavailable':
      return 'macOS Anahtar Zinciri şifrelemesi kullanılamıyor. Kullanıcı oturumunuzun açık ve Anahtar Zinciri’nin kilidinin açık olduğunu kontrol edip Bagin’i yeniden başlatın.';
    default:
      return 'Bu işletim sisteminde güvenli parola şifrelemesi kullanılamıyor. Sistem hesabınızın güvenli depolama hizmetini kontrol edip Bagin’i yeniden başlatın.';
  }
}
