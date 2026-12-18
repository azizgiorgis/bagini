import assert from 'node:assert/strict';
import test from 'node:test';
import { downloadNotification, formatBytes } from '../electron/download-notification.ts';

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
