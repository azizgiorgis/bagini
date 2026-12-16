module.exports = async function setPlatformElectronFuses(context) {
  const fuses = context.packager.config.electronFuses;
  if (!fuses) throw new Error('electronFuses configuration is missing.');

  // Electron's embedded ASAR integrity support is available on Windows/macOS,
  // but not Linux. The remaining fuses are shared across all packaged targets.
  fuses.enableEmbeddedAsarIntegrityValidation = ['win32', 'darwin'].includes(context.electronPlatformName);
};
