import assert from 'node:assert/strict';
import test from 'node:test';
import {
  CLEAR_DATA_ON_CLOSE_TIMEOUT_MS,
  MANUAL_RELEASES_URL,
  UPDATE_FORCE_QUIT_TIMEOUT_MS,
  UPDATE_WINDOW_COMMANDS,
  buildUpdateWindowView,
  canSenderInvokeCommand,
  extractReleaseNoteItems,
  formatBytes,
  formatSpeed,
  resolveDevUpdateFeedUrl,
  resolveLinuxInstallMode,
  shouldBypassBeforeUnload,
  shouldDelayBeforeQuitForClear,
  shouldPreventMainWindowCloseForClear,
  createInstallUpdateGuard,
  formatLinuxInstallErrorMessage,
  shouldRetryWithAptFix,
  summarizeLinuxInstallError,
  stripReleaseNotesMarkup,
} from '../electron/updater-helpers.js';

test('update states map to expected Turkish and English titles and actions', () => {
  const checking = buildUpdateWindowView('checking', { currentVersion: '0.1.69' }, true);
  assert.equal(checking.titleText, 'Güncelleme denetleniyor…');
  assert.equal(checking.primaryAction, null);
  assert.equal(checking.secondaryAction, null);

  const available = buildUpdateWindowView('available', {
    version: '0.1.70',
    currentVersion: '0.1.69',
    releaseNotes: '- İlk madde\n- İkinci madde',
  }, true);
  assert.equal(available.titleText, 'Güncelleme bulundu');
  assert.deepEqual(available.primaryAction, { label: 'İndir', command: 'download_update' });
  assert.equal(available.showChangelog, true);
  assert.deepEqual(available.changelogItems, ['İlk madde', 'İkinci madde']);

  const downloaded = buildUpdateWindowView('downloaded', { version: '0.1.70', currentVersion: '0.1.69' }, true);
  assert.equal(downloaded.titleText, 'Bagin 0.1.70 hazır');
  assert.deepEqual(downloaded.primaryAction, { label: 'Şimdi kur ve yeniden başlat', command: 'install_update' });
  assert.deepEqual(downloaded.secondaryAction, {
    label: 'Sonra',
    command: 'set_auto_install_on_quit',
    args: { enable: true },
  });

  const current = buildUpdateWindowView('current', { currentVersion: '0.1.70' }, false);
  assert.equal(current.titleText, 'Bagin is up to date');
  assert.deepEqual(current.primaryAction, { label: 'Close', command: 'close' });

  const error = buildUpdateWindowView('error', { message: 'Bağlantı zaman aşımı' }, true);
  assert.equal(error.titleText, 'Güncelleme hatası');
  assert.equal(error.showError, true);
  assert.equal(error.errorMessage, 'Bağlantı zaman aşımı');
  assert.deepEqual(error.secondaryAction, { label: 'Elle indir', command: 'open_manual_download' });
  assert.equal(MANUAL_RELEASES_URL, 'https://github.com/azizgiorgis/bagini/releases/latest');

  const confirmInstall = buildUpdateWindowView('confirm_install', { version: '0.1.70', currentVersion: '0.1.69' }, true);
  assert.equal(confirmInstall.titleText, 'Kurulum onayı');
  assert.equal(confirmInstall.descriptionText, 'Kurulum için yönetici parolası istenecek');
  assert.deepEqual(confirmInstall.primaryAction, {
    label: 'Kurulumu başlat',
    command: 'install_update',
    args: { confirmed: true },
  });
  assert.deepEqual(confirmInstall.secondaryAction, {
    label: 'Sonra',
    command: 'set_auto_install_on_quit',
    args: { enable: true },
  });

  const installing = buildUpdateWindowView('installing', { version: '0.1.70', currentVersion: '0.1.69' }, true);
  assert.equal(installing.titleText, 'Kuruluyor…');
  assert.equal(installing.descriptionText, 'Kurulum için yönetici parolası istenecek');
  assert.equal(installing.primaryAction, null);
});

test('release notes strip HTML/markdown tags and cap to 5 items', () => {
  const htmlAndMarkdown = [
    '<h3>Yenilikler</h3>',
    '<p>- **Hızlı** açılış ve [bağlantı](https://example.com) düzeltmesi</p>',
    '<p>- `quitAndInstall` sessiz moda *alındı*</p>',
    '<ul><li>Üçüncü &amp; dördüncü iyileştirme</li>',
    '<li>Dördüncü madde</li>',
    '<li>Beşinci madde</li>',
    '<li>Altıncı madde görünmemeli</li></ul>',
  ].join('\n');

  const stripped = stripReleaseNotesMarkup(htmlAndMarkdown);
  assert.equal(stripped.includes('<'), false);
  assert.equal(stripped.includes('**'), false);
  assert.equal(stripped.includes('['), false);

  const items = extractReleaseNoteItems(htmlAndMarkdown, 5);
  assert.equal(items.length, 5);
  assert.equal(items[0], 'Yenilikler');
  assert.equal(items[1], 'Hızlı açılış ve bağlantı düzeltmesi');
  assert.equal(items[2], 'quitAndInstall sessiz moda alındı');
  assert.equal(items[3], 'Üçüncü & dördüncü iyileştirme');
  assert.equal(items[4], 'Dördüncü madde');

  const fromArray = extractReleaseNoteItems([
    { version: '0.1.70', note: '<b>Birinci</b> not.' },
    { version: '0.1.69', note: 'İkinci not.' },
  ]);
  assert.deepEqual(fromArray, ['Birinci not', 'İkinci not']);
  assert.deepEqual(extractReleaseNoteItems(null), []);
});

test('progress formatting formats bytes, speed, and clamped percentage', () => {
  assert.equal(formatBytes(0), '0 B');
  assert.equal(formatBytes(-5), '0 B');
  assert.equal(formatBytes(512), '512 B');
  assert.equal(formatBytes(1536), '1.5 KB');
  assert.equal(formatBytes(5 * 1024 * 1024), '5.0 MB');
  assert.equal(formatSpeed(2 * 1024 * 1024), '2.0 MB/s');

  const downloading = buildUpdateWindowView('downloading', {
    version: '0.1.70',
    percent: 142.4,
    transferred: 10 * 1024 * 1024,
    total: 40 * 1024 * 1024,
    bytesPerSecond: 2.5 * 1024 * 1024,
  }, true);
  assert.equal(downloading.showProgress, true);
  assert.equal(downloading.percent, 100);
  assert.equal(downloading.sizeText, '10.0 MB/40.0 MB');
  assert.equal(downloading.speedText, '2.5 MB/s');
});

test('updateWindow sender can only invoke its narrow updater commands', () => {
  const capabilities = {
    updateWindow: new Set(UPDATE_WINDOW_COMMANDS),
    history: new Set(['get_settings', 'list_history']),
  };

  for (const allowed of UPDATE_WINDOW_COMMANDS) {
    assert.equal(canSenderInvokeCommand('updateWindow', allowed, capabilities), true);
  }

  for (const forbidden of [
    'get_settings',
    'update_settings',
    'clear_all_data',
    'create_tab',
    'open_panel',
    'delete_login_credential',
    'window:close',
  ]) {
    assert.equal(canSenderInvokeCommand('updateWindow', forbidden, capabilities), false);
  }

  assert.equal(canSenderInvokeCommand('history', 'install_update', capabilities), false);
  assert.equal(canSenderInvokeCommand('history', 'set_auto_install_on_quit', capabilities), false);
  assert.equal(canSenderInvokeCommand(null, 'install_update', capabilities), false);
});

test('BAGIN_UPDATE_FEED_URL is ignored when packaged and validated in dev', () => {
  assert.equal(resolveDevUpdateFeedUrl(true, 'http://127.0.0.1:19999'), null);
  assert.equal(resolveDevUpdateFeedUrl(true, 'https://updates.example.com'), null);
  assert.equal(resolveDevUpdateFeedUrl(false, 'http://127.0.0.1:19999'), 'http://127.0.0.1:19999/');
  assert.equal(resolveDevUpdateFeedUrl(false, '  https://127.0.0.1:8443/feed  '), 'https://127.0.0.1:8443/feed');
  assert.equal(resolveDevUpdateFeedUrl(false, 'file:///tmp/feed'), null);
  assert.equal(resolveDevUpdateFeedUrl(false, ''), null);
  assert.equal(resolveDevUpdateFeedUrl(false, undefined), null);
});

test('resolveLinuxInstallMode separates AppImage from deb and never routes AppImage to dpkg', () => {
  assert.equal(resolveLinuxInstallMode({ platform: 'win32', appImageEnv: '/tmp/a.AppImage', downloadedFile: 'x.exe' }), 'native');
  assert.equal(resolveLinuxInstallMode({ platform: 'darwin', downloadedFile: 'x.zip' }), 'native');
  assert.equal(resolveLinuxInstallMode({ platform: 'linux', appImageEnv: '/opt/Bagin.AppImage', downloadedFile: '/tmp/Bagin-linux-x64.AppImage' }), 'appimage');
  assert.equal(resolveLinuxInstallMode({ platform: 'linux', appImageEnv: undefined, downloadedFile: '/tmp/Bagin-linux-x64.AppImage' }), 'appimage');
  assert.equal(resolveLinuxInstallMode({ platform: 'linux', appImageEnv: undefined, downloadedFile: '/tmp/Bagin-linux-x64.deb' }), 'deb');
});

test('quit flow policy skips blocking clears and bypasses beforeunload during update quit', () => {
  assert.equal(CLEAR_DATA_ON_CLOSE_TIMEOUT_MS, 3000);
  assert.equal(UPDATE_FORCE_QUIT_TIMEOUT_MS, 4000);

  assert.equal(shouldPreventMainWindowCloseForClear({
    quitting: false, quittingForUpdate: false, clearingForWindowClose: false, clearDataOnClose: true, openWindowCount: 1,
  }), true);
  assert.equal(shouldPreventMainWindowCloseForClear({
    quitting: true, quittingForUpdate: false, clearingForWindowClose: false, clearDataOnClose: true, openWindowCount: 1,
  }), false);
  assert.equal(shouldPreventMainWindowCloseForClear({
    quitting: false, quittingForUpdate: true, clearingForWindowClose: false, clearDataOnClose: true, openWindowCount: 1,
  }), false);
  assert.equal(shouldPreventMainWindowCloseForClear({
    quitting: false, quittingForUpdate: false, clearingForWindowClose: true, clearDataOnClose: true, openWindowCount: 1,
  }), false);
  assert.equal(shouldPreventMainWindowCloseForClear({
    quitting: false, quittingForUpdate: false, clearingForWindowClose: false, clearDataOnClose: false, openWindowCount: 1,
  }), false);
  assert.equal(shouldPreventMainWindowCloseForClear({
    quitting: false, quittingForUpdate: false, clearingForWindowClose: false, clearDataOnClose: true, openWindowCount: 2,
  }), false);

  assert.equal(shouldDelayBeforeQuitForClear({ quittingForUpdate: true, clearDataOnClose: true }), false);
  assert.equal(shouldDelayBeforeQuitForClear({ quittingForUpdate: false, clearDataOnClose: true }), true);
  assert.equal(shouldDelayBeforeQuitForClear({ quittingForUpdate: false, clearDataOnClose: false }), false);

  assert.equal(shouldBypassBeforeUnload({ quitting: false, quittingForUpdate: false }), false);
  assert.equal(shouldBypassBeforeUnload({ quitting: true, quittingForUpdate: false }), true);
  assert.equal(shouldBypassBeforeUnload({ quitting: false, quittingForUpdate: true }), true);
});

test('installUpdateGuard blocks concurrent installs until released', () => {
  const guard = createInstallUpdateGuard();
  assert.equal(guard.isActive(), false);
  assert.equal(guard.tryAcquire(), true);
  assert.equal(guard.isActive(), true);
  assert.equal(guard.tryAcquire(), false);
  guard.release();
  assert.equal(guard.isActive(), false);
  assert.equal(guard.tryAcquire(), true);
});

test('shouldRetryWithAptFix skips second pkexec on 127/126/locks and allows real dependency failures', () => {
  assert.equal(shouldRetryWithAptFix({ code: 127, stderr: 'Error executing command as another user: Not authorized' }), false);
  assert.equal(shouldRetryWithAptFix({ code: '126', stderr: 'Request dismissed' }), false);
  assert.equal(shouldRetryWithAptFix({ code: 2, stderr: 'dpkg: error: dpkg frontend lock was locked by another process' }), false);
  assert.equal(shouldRetryWithAptFix({ code: 1, killed: true, signal: 'SIGTERM', stderr: 'dependency problems' }), false);
  assert.equal(shouldRetryWithAptFix({ code: 1, stderr: '' }), false);
  assert.equal(shouldRetryWithAptFix({ code: 1, stderr: 'dpkg: dependency problems prevent configuration of bagin:' }), true);
  assert.equal(shouldRetryWithAptFix({ code: 1, stdout: 'Unmet dependencies. Try apt --fix-broken install' }), true);
});

test('Linux install error formatter includes tool, code, Polkit/cancel hint, stderr detail, and manual command', () => {
  const manual = "sudo dpkg -i '/tmp/Bagin-linux-x64.deb'";

  const err127 = { code: 127, stderr: 'pkexec must be setuid root\nNot authorized\n' };
  const sum127 = summarizeLinuxInstallError(err127, 'pkexec/dpkg');
  assert.equal(sum127.code, '127');
  assert.match(sum127.hint, /Polkit/i);
  const msg127 = formatLinuxInstallErrorMessage(err127, manual, 'pkexec/dpkg');
  assert.match(msg127, /pkexec\/dpkg, kod: 127/);
  assert.match(msg127, /Not authorized/);
  assert.ok(msg127.includes(manual));

  const err126 = { code: 126, stdout: 'Dialog dismissed' };
  const msg126 = formatLinuxInstallErrorMessage(err126, manual, 'pkexec/apt-get');
  assert.match(msg126, /pkexec\/apt-get, kod: 126/);
  assert.match(msg126, /iptal edildi/i);
  assert.match(msg126, /Dialog dismissed/);
  assert.ok(msg126.includes(manual));
});
