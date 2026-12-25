export const MANUAL_RELEASES_URL = 'https://github.com/azizgiorgis/bagini/releases/latest';
export const CLEAR_DATA_ON_CLOSE_TIMEOUT_MS = 3000;
export const UPDATE_FORCE_QUIT_TIMEOUT_MS = 4000;

export const UPDATE_WINDOW_COMMANDS = Object.freeze([
  'check_updates',
  'download_update',
  'install_update',
  'set_auto_install_on_quit',
  'open_manual_download',
  'copy_manual_install_command',
]);

export const LINUX_TERMINAL_CANDIDATES = Object.freeze([
  'gnome-terminal',
  'x-terminal-emulator',
  'xfce4-terminal',
  'konsole',
  'mate-terminal',
  'xterm',
]);

const SYSTEMD_GUI_ENV_KEYS = Object.freeze([
  'DISPLAY',
  'WAYLAND_DISPLAY',
  'XAUTHORITY',
  'XDG_RUNTIME_DIR',
  'DBUS_SESSION_BUS_ADDRESS',
]);

export function buildManualDebInstallCommand(file) {
  if (typeof file !== 'string' || !file.startsWith('/') || /[\u0000\r\n]/.test(file)) {
    return '';
  }
  return `sudo dpkg -i '${file.replace(/'/g, "'\\''")}'`;
}

export function parseNoNewPrivsFromProcStatus(procStatusText) {
  if (typeof procStatusText !== 'string') return false;
  const match = procStatusText.match(/^NoNewPrivs:\s*(\d+)/m);
  return match?.[1] === '1';
}

function combinedInstallErrorText(error) {
  if (!error || typeof error !== 'object') return '';
  return [
    sanitizeOutputSummary(error.stderr, 2000),
    sanitizeOutputSummary(error.stdout, 2000),
    sanitizeOutputSummary(error.message, 2000),
  ].filter(Boolean).join('\n');
}

export function isPkexecSetuidBlockedError(error) {
  if (!error || typeof error !== 'object') return false;
  if (String(error.code) !== '127') return false;
  return /pkexec must be setuid root|no new privileges/i.test(combinedInstallErrorText(error));
}

export function shouldFallbackToLinuxTerminal(error, options = {}) {
  if (options?.pkexecMissing) return true;
  if (!error || typeof error !== 'object') return false;
  const code = 'code' in error && error.code != null ? String(error.code) : '';
  if (code === '126') return false;
  if (isPkexecSetuidBlockedError(error)) return true;
  if (code === '127') {
    if (options?.noNewPrivs === true) return true;
    return /Not authorized|No authentication agent|pkexec must be setuid root|no new privileges/i.test(combinedInstallErrorText(error));
  }
  return false;
}

export function buildSystemdRunPkexecCommand({ systemdRunPath, pkexecPath, toolPath, toolArgs }) {
  return {
    command: systemdRunPath,
    args: [
      '--user',
      '--quiet',
      '--wait',
      '--pipe',
      pkexecPath,
      '--disable-internal-agent',
      toolPath,
      ...(Array.isArray(toolArgs) ? toolArgs : []),
    ],
  };
}

export function buildLinuxTerminalInstallCommand({
  terminalName,
  terminalPath,
  file,
  noNewPrivs = false,
  systemdRunPath = null,
  env = {},
}) {
  if (typeof terminalPath !== 'string' || !terminalPath.startsWith('/') || /[\u0000\r\n]/.test(terminalPath)) {
    return null;
  }
  if (typeof file !== 'string' || !file.startsWith('/') || /[\u0000\r\n]/.test(file)) {
    return null;
  }
  if (noNewPrivs && !systemdRunPath && terminalName !== 'gnome-terminal') {
    return null;
  }

  const waitsForExit = terminalName === 'gnome-terminal';
  const script = waitsForExit
    ? [
      'printf \'Bagin guncellemesi kuruluyor: %s\\n\\n\' "$1"',
      'if sudo dpkg -i "$1"; then',
      '  printf \'\\nKurulum tamamlandi.\\n\'',
      '  exit 0',
      'fi',
      'status=$?',
      'printf \'\\nKurulum basarisiz oldu (kod: %s). Kapatmak icin Enter tusuna basin... \' "$status"',
      'read -r _',
      'exit "$status"',
    ].join('\n')
    : [
      'printf \'Bagin guncellemesi kuruluyor: %s\\n\\n\' "$1"',
      'if sudo dpkg -i "$1"; then',
      '  printf \'\\nKurulum tamamlandi. Bagin\'\\\'\'i yeniden baslatabilirsiniz. Kapatmak icin Enter tusuna basin... \'',
      '  read -r _',
      '  exit 0',
      'fi',
      'status=$?',
      'printf \'\\nKurulum basarisiz oldu (kod: %s). Kapatmak icin Enter tusuna basin... \' "$status"',
      'read -r _',
      'exit "$status"',
    ].join('\n');

  let termArgs;
  if (terminalName === 'gnome-terminal') {
    termArgs = ['--wait', '--', '/bin/sh', '-c', script, 'bagin-update', file];
  } else if (terminalName === 'xfce4-terminal' || terminalName === 'mate-terminal') {
    termArgs = ['-x', '/bin/sh', '-c', script, 'bagin-update', file];
  } else if (terminalName === 'konsole' || terminalName === 'x-terminal-emulator' || terminalName === 'xterm') {
    termArgs = ['-e', '/bin/sh', '-c', script, 'bagin-update', file];
  } else {
    return null;
  }

  if (noNewPrivs && systemdRunPath) {
    const setenvArgs = [];
    for (const key of SYSTEMD_GUI_ENV_KEYS) {
      const value = env && typeof env === 'object' ? env[key] : undefined;
      if (typeof value === 'string' && value.length > 0 && !/[\u0000\r\n]/.test(value)) {
        setenvArgs.push(`--setenv=${key}=${value}`);
      }
    }
    return {
      command: systemdRunPath,
      args: [
        '--user',
        '--quiet',
        '--collect',
        ...(waitsForExit ? ['--wait'] : []),
        ...setenvArgs,
        '--',
        terminalPath,
        ...termArgs,
      ],
      waitsForExit,
      viaSystemdRun: true,
    };
  }

  return {
    command: terminalPath,
    args: termArgs,
    waitsForExit,
    viaSystemdRun: false,
  };
}

export function shouldPreventMainWindowCloseForClear({
  quitting,
  quittingForUpdate,
  clearingForWindowClose,
  clearDataOnClose,
  openWindowCount,
}) {
  return Boolean(clearDataOnClose) && !quitting && !quittingForUpdate && !clearingForWindowClose && openWindowCount <= 1;
}

export function shouldDelayBeforeQuitForClear({ quittingForUpdate, clearDataOnClose }) {
  return Boolean(clearDataOnClose) && !quittingForUpdate;
}

export function shouldBypassBeforeUnload({ quitting, quittingForUpdate }) {
  return Boolean(quitting || quittingForUpdate);
}

export function createInstallUpdateGuard() {
  let active = false;
  return {
    isActive: () => active,
    tryAcquire: () => {
      if (active) return false;
      active = true;
      return true;
    },
    release: () => {
      active = false;
    },
  };
}

function sanitizeOutputSummary(raw, maxLength = 260) {
  if (raw == null) return '';
  const text = Buffer.isBuffer(raw) ? raw.toString('utf8') : String(raw);
  const lines = text
    .split(/\r?\n+/)
    .map((line) => line.replace(/[\u0000-\u001f\u007f]+/g, ' ').trim())
    .filter(Boolean);
  if (!lines.length) return '';
  const joined = lines.slice(-3).join(' | ');
  return joined.length > maxLength ? `${joined.slice(0, maxLength - 1)}…` : joined;
}

export function shouldRetryWithAptFix(error) {
  if (!error || typeof error !== 'object') return false;
  if (error.killed || error.signal) return false;
  const code = 'code' in error ? String(error.code) : '';
  if (code === '126' || code === '127') return false;
  const combined = `${sanitizeOutputSummary(error.stderr, 2000)}\n${sanitizeOutputSummary(error.stdout, 2000)}`;
  return /dependency problems|unmet dependencies|bağımlılık sorunları/i.test(combined);
}

export function summarizeLinuxInstallError(error, toolName = 'pkexec/dpkg', options = {}) {
  const obj = error && typeof error === 'object' ? error : null;
  const code = obj && 'code' in obj && obj.code != null ? String(obj.code) : 'INSTALL_FAILED';
  const stderrSummary = obj ? sanitizeOutputSummary(obj.stderr) : '';
  const stdoutSummary = obj ? sanitizeOutputSummary(obj.stdout) : '';
  const fallbackMessage = obj && 'message' in obj && obj.message != null ? sanitizeOutputSummary(obj.message) : '';
  const hint = isPkexecSetuidBlockedError(error) || (code === '127' && options?.noNewPrivs === true)
    ? 'Kısıtlı yetki ortamı (NoNewPrivs) nedeniyle Polkit/pkexec engellendi (çıkış 127).'
    : code === '126'
      ? 'Yönetici doğrulaması iptal edildi.'
      : code === '127'
        ? 'Polkit yetkilendirme aracı veya yönetici izni alınamadı (pkexec çıkış 127).'
        : '';
  const detail = stderrSummary || stdoutSummary || fallbackMessage;
  return { toolName, code, hint, stderrSummary, stdoutSummary, detail };
}

export function formatLinuxInstallErrorMessage(error, manualInstallCommand, toolName = 'pkexec/dpkg', options = {}) {
  const summary = summarizeLinuxInstallError(error, toolName, options);
  const parts = [`Linux paket kurulumu başarısız oldu (${summary.toolName}, kod: ${summary.code}).`];
  if (summary.hint) parts.push(summary.hint);
  if (summary.detail) parts.push(`Ayrıntı: ${summary.detail}`);
  parts.push(`Bagin kapatılmadı. Elle kurmak için: ${manualInstallCommand}`);
  return parts.join(' ');
}

export function resolveLinuxInstallMode({ platform, appImageEnv, downloadedFile }) {
  if (platform !== 'linux') return 'native';
  if (typeof appImageEnv === 'string' && appImageEnv.trim() !== '') return 'appimage';
  if (typeof downloadedFile === 'string' && downloadedFile.toLowerCase().endsWith('.appimage')) return 'appimage';
  return 'deb';
}

export function resolveDevUpdateFeedUrl(isPackaged, envUrl) {
  if (isPackaged || typeof envUrl !== 'string') return null;
  const trimmed = envUrl.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    return parsed.toString();
  } catch {
    return null;
  }
}

export function canSenderInvokeCommand(senderKind, command, capabilities) {
  if (!senderKind || typeof command !== 'string') return false;
  const allowed = capabilities?.[senderKind];
  return Boolean(allowed && typeof allowed.has === 'function' && allowed.has(command));
}

export function formatBytes(bytes) {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const k = 1024;
  const sizes = ['B', 'KB', 'MB', 'GB'];
  const i = Math.min(Math.floor(Math.log(bytes) / Math.log(k)), sizes.length - 1);
  if (i === 0) return `${Math.round(bytes)} B`;
  return `${(bytes / Math.pow(k, i)).toFixed(1)} ${sizes[i]}`;
}

export function formatSpeed(bytesPerSecond) {
  return `${formatBytes(bytesPerSecond)}/s`;
}

export function stripReleaseNotesMarkup(raw) {
  if (!raw) return '';
  const text = Array.isArray(raw)
    ? raw.map((entry) => (entry && typeof entry.note === 'string' ? entry.note : '')).filter(Boolean).join('\n')
    : String(raw);
  return text
    .replace(/<[^>]*>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/#{1,6}\s+/g, '')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/\*([^*]+)\*/g, '$1')
    .replace(/__([^_]+)__/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/^\s*[-*•]\s+/gm, '')
    .replace(/[ \t]+/g, ' ')
    .trim();
}

export function extractReleaseNoteItems(raw, maxItems = 5) {
  const cleaned = stripReleaseNotesMarkup(raw);
  if (!cleaned) return [];
  const rawParts = cleaned.includes('\n')
    ? cleaned.split(/\r?\n+/)
    : cleaned.split(/\.\s+/);
  return rawParts
    .map((part) => part.replace(/^\s*[-*•]\s+/, '').replace(/\.+$/, '').trim())
    .filter(Boolean)
    .slice(0, maxItems);
}

export function buildUpdateWindowView(state, data = {}, tr = true) {
  const version = typeof data.version === 'string' ? data.version : '';
  const currentVersion = typeof data.currentVersion === 'string' ? data.currentVersion : '';
  const percent = Number.isFinite(data.percent) ? Math.max(0, Math.min(100, Math.round(data.percent))) : 0;

  const view = {
    titleText: version ? `Bagin ${version}` : 'Bagin',
    descriptionText: tr
      ? 'Bagin, Chromium tabanlı yerel ve gizlilik odaklı bir masaüstü tarayıcısıdır. Hesap veya bulut eşitlemesi kullanmaz.'
      : 'Bagin is a local, privacy-focused desktop browser based on Chromium. No account or cloud sync.',
    currentVersionText: `${tr ? 'Şu anki sürüm' : 'Current version'} ${currentVersion}`.trim(),
    targetVersionText: `${tr ? 'Yeni sürüm' : 'New version'} ${version}`.trim(),
    showProgress: false,
    percent: 0,
    sizeText: '',
    speedText: '',
    showChangelog: false,
    changelogItems: [],
    showError: false,
    errorMessage: '',
    primaryAction: null,
    secondaryAction: null,
  };

  if (state === 'checking') {
    view.titleText = tr ? 'Güncelleme denetleniyor…' : 'Checking for updates…';
  } else if (state === 'available') {
    view.titleText = tr ? 'Güncelleme bulundu' : 'Update available';
    view.primaryAction = { label: tr ? 'İndir' : 'Download', command: 'download_update' };
    view.changelogItems = extractReleaseNoteItems(data.releaseNotes, 5);
    view.showChangelog = view.changelogItems.length > 0;
  } else if (state === 'downloading') {
    view.titleText = tr
      ? `Bagin ${version} indiriliyor`.replace(/\s+/g, ' ').trim()
      : `Downloading Bagin ${version}`.replace(/\s+/g, ' ').trim();
    view.showProgress = true;
    view.percent = percent;
    view.sizeText = data.total ? `${formatBytes(data.transferred)}/${formatBytes(data.total)}` : '';
    view.speedText = data.bytesPerSecond ? formatSpeed(data.bytesPerSecond) : '';
  } else if (state === 'downloaded') {
    view.titleText = tr
      ? `Bagin ${version} hazır`.replace(/\s+/g, ' ').trim()
      : `Bagin ${version} is ready`.replace(/\s+/g, ' ').trim();
    view.primaryAction = { label: tr ? 'Şimdi kur ve yeniden başlat' : 'Install and restart now', command: 'install_update' };
    view.secondaryAction = { label: tr ? 'Sonra' : 'Later', command: 'set_auto_install_on_quit', args: { enable: true } };
  } else if (state === 'confirm_install') {
    view.titleText = tr ? 'Kurulum onayı' : 'Confirm installation';
    view.descriptionText = tr
      ? 'Kurulum için yönetici parolası istenecek'
      : 'Administrator password will be requested for installation';
    view.primaryAction = {
      label: tr ? 'Kurulumu başlat' : 'Start installation',
      command: 'install_update',
      args: { confirmed: true },
    };
    view.secondaryAction = { label: tr ? 'Sonra' : 'Later', command: 'set_auto_install_on_quit', args: { enable: true } };
  } else if (state === 'installing') {
    view.titleText = tr ? 'Kuruluyor…' : 'Installing…';
    view.descriptionText = tr
      ? 'Kurulum için yönetici parolası istenecek'
      : 'Administrator password will be requested for installation';
  } else if (state === 'terminal_installing') {
    view.titleText = tr ? 'Kurulum terminalde başlatıldı' : 'Installation started in terminal';
    view.descriptionText = tr
      ? 'Açılan terminal penceresinde yönetici parolanızı girip kurulumu tamamlayın. Kurulum bittiğinde Bagin’i yeniden başlatın.'
      : 'Enter your administrator password in the opened terminal to complete installation, then restart Bagin.';
    view.primaryAction = { label: tr ? 'Kapat' : 'Close', command: 'close' };
    view.secondaryAction = data.canCopyManualCommand === true
      ? { label: tr ? 'Komutu kopyala' : 'Copy command', command: 'copy_manual_install_command' }
      : null;
  } else if (state === 'error') {
    view.titleText = tr ? 'Güncelleme hatası' : 'Update error';
    view.showError = true;
    view.errorMessage = data.message || (tr ? 'Ağ bağlantısı yok veya sunucuya ulaşılamıyor.' : 'No network connection or server unreachable.');
    if (data.canCopyManualCommand === true) {
      view.primaryAction = { label: tr ? 'Komutu kopyala' : 'Copy command', command: 'copy_manual_install_command' };
    }
    view.secondaryAction = { label: tr ? 'Elle indir' : 'Download manually', command: 'open_manual_download' };
  } else if (state === 'current') {
    view.titleText = tr ? 'Bagin güncel' : 'Bagin is up to date';
    view.primaryAction = { label: tr ? 'Kapat' : 'Close', command: 'close' };
  }

  return view;
}
