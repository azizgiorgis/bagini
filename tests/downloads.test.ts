import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { LocalDatabase } from '../electron/database.ts';
import { DownloadProgressThrottle } from '../electron/download-progress.ts';
import { downloadEntryForUi, requireDownloadEntry } from '../electron/download-operations.ts';

test('download records persist lifecycle states and clear only finished entries', () => {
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
    assert.equal(db.download(interruptedId)?.status, 'interrupted');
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

test('progress persistence and publication are throttled with immediate status changes', () => {
  const throttle = new DownloadProgressThrottle();
  throttle.start(0);
  let published = 0;
  let persisted = 0;
  for (let now = 1; now <= 10_000; now += 10) {
    const decision = throttle.update(now, false);
    if (decision.publish) published++;
    if (decision.persist) persisted++;
  }
  assert.ok(published <= 20, `published=${published}`);
  assert.ok(persisted <= 2, `persisted=${persisted}`);
  assert.deepEqual(throttle.update(10_001, true), { publish: true, persist: true });
});
