import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { downloadNotification, formatBytes } from '../electron/download-notification.ts';
import {
  acknowledgeDownloadBadge,
  applyDownloadEvent,
  createDownloadBadgeState,
  deriveDownloadBadgeLight,
  syncDownloadsSnapshot,
  unreadDownloadBadgeCount,
} from '../src/downloadBadgeState.ts';

test('download notification formats progress, size and speed', () => {
  const item = downloadNotification({ id: 1, fileName: 'file.zip', status: 'downloading', receivedBytes: 5 * 1024 * 1024, totalBytes: 10 * 1024 * 1024, speedBytesPerSecond: 2 * 1024 * 1024 });
  assert.equal(item.percent, 50);
  assert.equal(item.sizeLabel, '5 MB / 10 MB');
  assert.equal(item.speedLabel, '2 MB/sn');
});

test('notification maps terminal and error states and safely handles unknown size', () => {
  assert.equal(downloadNotification({ id: 2, fileName: 'x', status: 'failed', receivedBytes: 0, totalBytes: 0, speedBytesPerSecond: 0 }).statusLabel, 'İndirilemedi');
  assert.equal(downloadNotification({ id: 3, fileName: 'x', status: 'interrupted', receivedBytes: 20, totalBytes: 0, speedBytesPerSecond: 0 }).sizeLabel, '20 B');
  assert.match(downloadNotification({ id: 3, fileName: 'x', status: 'interrupted', receivedBytes: 20, totalBytes: 0, speedBytesPerSecond: 0 }).detailLabel, /kayıt yerini/);
  assert.equal(downloadNotification({ id: 4, fileName: 'x', status: 'cancelled', receivedBytes: 0, totalBytes: 10, speedBytesPerSecond: 0 }).statusLabel, 'İptal edildi');
  assert.equal(downloadNotification({ id: 5, fileName: 'x', status: 'completed', receivedBytes: 10, totalBytes: 10, speedBytesPerSecond: 0 }).percent, 100);
  assert.equal(formatBytes(1024), '1 KB');
});

test('download badge stays solid orange while active and green after success until acknowledged', () => {
  let state = createDownloadBadgeState();
  assert.equal(deriveDownloadBadgeLight(state), 'off');
  assert.equal(unreadDownloadBadgeCount(state), 0);

  state = applyDownloadEvent(state, { id: 10, status: 'downloading', started: true });
  assert.equal(deriveDownloadBadgeLight(state), 'active');
  assert.equal(unreadDownloadBadgeCount(state), 1);

  state = applyDownloadEvent(state, { id: 10, status: 'completed' });
  assert.equal(deriveDownloadBadgeLight(state), 'success');
  assert.equal(unreadDownloadBadgeCount(state), 1);

  // Remains lit across repeated snapshot syncs until the user opens the Downloads panel.
  state = syncDownloadsSnapshot(state, [{ id: 10, status: 'completed' }]);
  assert.equal(deriveDownloadBadgeLight(state), 'success');

  state = acknowledgeDownloadBadge(state);
  assert.equal(deriveDownloadBadgeLight(state), 'off');
  assert.equal(unreadDownloadBadgeCount(state), 0);
});

test('download badge shows warning on failed, cancelled, or interrupted outcomes until acknowledged', () => {
  for (const terminalStatus of ['failed', 'cancelled', 'interrupted'] as const) {
    let state = createDownloadBadgeState();
    state = applyDownloadEvent(state, { id: 20, status: 'downloading', started: true });
    assert.equal(deriveDownloadBadgeLight(state), 'active');
    state = applyDownloadEvent(state, { id: 20, status: terminalStatus });
    assert.equal(deriveDownloadBadgeLight(state), 'warning', terminalStatus);
    state = acknowledgeDownloadBadge(state);
    assert.equal(deriveDownloadBadgeLight(state), 'off', terminalStatus);
  }
});

test('parallel downloads keep a single light with active > success > warning priority', () => {
  let state = createDownloadBadgeState();
  state = applyDownloadEvent(state, { id: 1, status: 'downloading', started: true });
  state = applyDownloadEvent(state, { id: 2, status: 'downloading', started: true });
  assert.equal(deriveDownloadBadgeLight(state), 'active');
  assert.equal(unreadDownloadBadgeCount(state), 2);

  // First finishes while second is still running -> orange remains active.
  state = applyDownloadEvent(state, { id: 1, status: 'completed' });
  assert.equal(deriveDownloadBadgeLight(state), 'active');

  // Second fails -> at least one succeeded, so light becomes solid green.
  state = applyDownloadEvent(state, { id: 2, status: 'failed' });
  assert.equal(deriveDownloadBadgeLight(state), 'success');
  assert.equal(unreadDownloadBadgeCount(state), 2);

  // Separate parallel run where every download fails/cancels -> warning.
  let warningState = createDownloadBadgeState();
  warningState = applyDownloadEvent(warningState, { id: 3, status: 'downloading', started: true });
  warningState = applyDownloadEvent(warningState, { id: 4, status: 'paused', started: true });
  warningState = applyDownloadEvent(warningState, { id: 3, status: 'cancelled' });
  assert.equal(deriveDownloadBadgeLight(warningState), 'active');
  warningState = applyDownloadEvent(warningState, { id: 4, status: 'failed' });
  assert.equal(deriveDownloadBadgeLight(warningState), 'warning');
});

test('historical snapshots and post-ack ticks never re-light the badge, while new events do', () => {
  // Startup history must never light the icon.
  let state = syncDownloadsSnapshot(createDownloadBadgeState(), [
    { id: 1, status: 'completed' },
    { id: 2, status: 'failed' },
    { id: 3, status: 'cancelled' },
  ]);
  assert.equal(deriveDownloadBadgeLight(state), 'off');

  // Active download acknowledged while running stays off on subsequent progress ticks.
  state = applyDownloadEvent(state, { id: 4, status: 'downloading', started: true });
  assert.equal(deriveDownloadBadgeLight(state), 'active');
  state = acknowledgeDownloadBadge(state);
  assert.equal(deriveDownloadBadgeLight(state), 'off');
  state = applyDownloadEvent(state, { id: 4, status: 'downloading', started: false });
  assert.equal(deriveDownloadBadgeLight(state), 'off');
  state = applyDownloadEvent(state, { id: 4, status: 'paused', started: false });
  assert.equal(deriveDownloadBadgeLight(state), 'off');

  // Trashing an old file ('missing') never re-lights.
  state = applyDownloadEvent(state, { id: 1, status: 'missing' });
  assert.equal(deriveDownloadBadgeLight(state), 'off');

  // A brand-new download starting after ack re-lights orange.
  state = applyDownloadEvent(state, { id: 5, status: 'downloading', started: true });
  assert.equal(deriveDownloadBadgeLight(state), 'active');

  // Completing #4 after ack also re-lights (active takes priority while #5 runs).
  state = applyDownloadEvent(state, { id: 4, status: 'completed' });
  assert.equal(deriveDownloadBadgeLight(state), 'active');
  state = acknowledgeDownloadBadge(state);
  assert.equal(deriveDownloadBadgeLight(state), 'off');

  // Refreshing snapshot with finished entries stays off.
  state = syncDownloadsSnapshot(state, [
    { id: 4, status: 'completed' },
    { id: 5, status: 'downloading' },
  ]);
  assert.equal(deriveDownloadBadgeLight(state), 'off');

  // When #5 finally fails, it re-lights warning.
  state = applyDownloadEvent(state, { id: 5, status: 'failed' });
  assert.equal(deriveDownloadBadgeLight(state), 'warning');
});

test('download badge UI and CSS contain no blinking, pulse, or flash animation', () => {
  const css = readFileSync(new URL('../src/styles.css', import.meta.url), 'utf8');
  const app = readFileSync(new URL('../src/App.tsx', import.meta.url), 'utf8');

  for (const forbidden of ['download-pulse', 'downloads-flash', 'download-live-dot', 'downloadFlash']) {
    assert.equal(css.includes(forbidden), false, `styles.css must not contain ${forbidden}`);
    assert.equal(app.includes(forbidden), false, `App.tsx must not contain ${forbidden}`);
  }
  assert.match(css, /\.download-status-dot\.is-active\s*\{[^}]*background:\s*#f97316/);
  assert.match(css, /\.download-status-dot\.is-success\s*\{[^}]*background:\s*#22c55e/);
  assert.match(css, /\.download-status-dot\.is-warning\s*\{[^}]*background:\s*#ef4444/);
  assert.equal(/@keyframes\s+[^\s{]*download/i.test(css), false);
});
