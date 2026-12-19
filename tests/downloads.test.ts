import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { LocalDatabase } from '../electron/database.ts';
import { DownloadProgressThrottle } from '../electron/download-progress.ts';
import { assertDownloadCanBeRemoved, downloadEntryForUi, requireDownloadEntry } from '../electron/download-operations.ts';
import { downloadActionsForStatus } from '../electron/download-notification.ts';

test('download records persist lifecycle states and clear terminal entries', () => {
  const directory = mkdtempSync(path.join(os.tmpdir(), 'bagin-downloads-'));
  const db = new LocalDatabase(directory);
  try {
    const activeId = db.insertDownload('https://example.test/large.bin', path.join(directory, 'large.bin'), 'large.bin');
    const doneId = db.insertDownload('https://example.test/done.bin', path.join(directory, 'done.bin'), 'done.bin');
    const pausedId = db.insertDownload('https://example.test/paused.bin', path.join(directory, 'paused.bin'), 'paused.bin');
    const interruptedId = db.insertDownload('https://example.test/interrupted.bin', path.join(directory, 'interrupted.bin'), 'interrupted.bin');
    const failedId = db.insertDownload('https://example.test/failed.bin', path.join(directory, 'failed.bin'), 'failed.bin');
    assert.equal(db.download(activeId)?.status, 'downloading');
    db.updateDownloadProgress(activeId, 1024, 8192);
    db.finishDownload(doneId, 'completed', 4096, 4096);
    db.setDownloadStatus(pausedId, 'paused');
    db.setDownloadStatus(interruptedId, 'interrupted', true);
    db.setDownloadStatus(failedId, 'failed', true);
    assert.deepEqual(
      [db.download(doneId)?.status, db.download(doneId)?.receivedBytes, db.download(doneId)?.totalBytes],
      ['completed', 4096, 4096],
    );
    db.clearFinishedDownloads();
    assert.equal(db.download(doneId), null);
    assert.equal(db.download(activeId)?.receivedBytes, 1024);
    assert.equal(db.download(pausedId)?.status, 'paused');
    assert.equal(db.download(interruptedId), null);
    assert.equal(db.download(failedId), null);
  } finally {
    db.close();
    rmSync(directory, { recursive: true, force: true });
  }
});

test('file operations require a valid saved download ID and UI entries omit paths', () => {
  const directory = mkdtempSync(path.join(os.tmpdir(), 'bagin-download-id-'));
  const db = new LocalDatabase(directory);
  try {
    const id = db.insertDownload('https://example.test/file.bin', path.join(directory, 'private-path.bin'), 'file.bin');
    const entry = requireDownloadEntry(db, id);
    assert.equal(entry.path, path.join(directory, 'private-path.bin'));
    assert.equal('path' in downloadEntryForUi(entry), false);
    assert.throws(() => requireDownloadEntry(db, -1), /bulunamadı/);
    assert.throws(() => requireDownloadEntry(db, 999999), /bulunamadı/);
    assert.throws(() => requireDownloadEntry(db, '../private-path.bin'), /bulunamadı/);
  } finally {
    db.close();
    rmSync(directory, { recursive: true, force: true });
  }
});

test('removing a download record leaves its file on disk', () => {
  const directory = mkdtempSync(path.join(os.tmpdir(), 'bagin-download-remove-'));
  const db = new LocalDatabase(directory);
  const filePath = path.join(directory, 'kept.bin');
  try {
    writeFileSync(filePath, 'keep');
    const id = db.insertDownload('https://example.test/kept.bin', filePath, 'kept.bin');
    db.deleteDownload(id);
    assert.equal(db.download(id), null);
    assert.equal(existsSync(filePath), true);
  } finally {
    db.close();
    rmSync(directory, { recursive: true, force: true });
  }
});

test('progress publication is limited to four per second while status changes publish immediately', () => {
  const throttle = new DownloadProgressThrottle();
  throttle.start(0);
  let published = 0;
  for (let now = 1; now <= 10_000; now += 10) {
    const decision = throttle.update(now, false);
    if (decision.publish) published++;
  }
  assert.ok(published <= 40, `published=${published}`);
  assert.deepEqual(throttle.update(10_001, true), { publish: true });
});

test('download status controls which row actions are available', () => {
  assert.deepEqual(downloadActionsForStatus('downloading'), ['pause', 'cancel']);
  assert.deepEqual(downloadActionsForStatus('paused'), ['resume', 'cancel']);
  for (const status of ['completed', 'cancelled', 'interrupted']) {
    const actions = downloadActionsForStatus(status);
    for (const action of ['open', 'reveal', 'remove']) assert.ok(actions.includes(action as 'open' | 'reveal' | 'remove'));
  }
  assert.ok(downloadActionsForStatus('completed').includes('trash'));
});

test('active downloads cannot be removed even if their saved status is stale', () => {
  assert.throws(() => assertDownloadCanBeRemoved({ status: 'downloading' }, false), /İndirme sürerken kaldırılamaz/);
  assert.throws(() => assertDownloadCanBeRemoved({ status: 'paused' }, false), /İndirme sürerken kaldırılamaz/);
  assert.throws(() => assertDownloadCanBeRemoved({ status: 'completed' }, true), /İndirme sürerken kaldırılamaz/);
  assert.doesNotThrow(() => assertDownloadCanBeRemoved({ status: 'cancelled' }, false));
});

test('clear downloads removes terminal records transactionally and preserves active and paused records', () => {
  const directory = mkdtempSync(path.join(os.tmpdir(), 'bagin-download-clear-'));
  const db = new LocalDatabase(directory);
  try {
    const ids = [
      db.insertDownload('https://example.test/a', path.join(directory, 'a'), 'a'),
      db.insertDownload('https://example.test/b', path.join(directory, 'b'), 'b'),
      db.insertDownload('https://example.test/c', path.join(directory, 'c'), 'c'),
      db.insertDownload('https://example.test/d', path.join(directory, 'd'), 'd'),
    ];
    db.finishDownload(ids[1], 'completed', 10, 10);
    db.finishDownload(ids[2], 'cancelled', 4, 10);
    db.setDownloadStatus(ids[3], 'paused');
    assert.deepEqual(db.downloadCleanupStats([ids[0]]), { removable: 2, activeKept: 2 });
    assert.equal(db.clearFinishedDownloads([ids[0]]), 2);
    assert.deepEqual(ids.map((id) => db.download(id)?.status ?? null), ['downloading', null, null, 'paused']);
  } finally { db.close(); rmSync(directory, { recursive: true, force: true }); }
});
