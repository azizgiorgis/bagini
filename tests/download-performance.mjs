import { openSync, closeSync, ftruncateSync, readSync, mkdtempSync, rmSync } from 'node:fs';
import { monitorEventLoopDelay, performance } from 'node:perf_hooks';
import os from 'node:os';
import path from 'node:path';
import { LocalDatabase } from '../electron/database.ts';
import { DownloadProgressThrottle } from '../electron/download-progress.ts';

const directory = mkdtempSync(path.join(os.tmpdir(), 'bagin-download-perf-'));
const file = path.join(directory, 'synthetic-8gib.bin');
const fd = openSync(file, 'w+');
const size = 8 * 1024 ** 3;
const chunkSize = 4 * 1024 ** 2;
const chunk = Buffer.alloc(chunkSize);
ftruncateSync(fd, size);
const db = new LocalDatabase(path.join(directory, 'profile'));
const activeId = db.insertDownload('https://localhost/synthetic-8gib.bin', file, 'synthetic-8gib.bin');
for (let i = 0; i < 30; i++) db.insertDownload(`https://localhost/${i}.bin`, path.join(directory, `${i}.bin`), `${i}.bin`);

async function measure(mode) {
  const delay = monitorEventLoopDelay({ resolution: 10 });
  const throttle = new DownloadProgressThrottle();
  let legacyPersistedAt = 0, legacyPublishedAt = 0;
  throttle.start(0);
  delay.enable();
  const startedAt = performance.now();
  let event = 0, progressWrites = 0, listQueries = 0, fullListBroadcasts = 0, rowPublications = 0;
  const buffer = Buffer.alloc(chunkSize);
  await new Promise((resolve, reject) => {
    const next = () => {
      try {
        readSync(fd, buffer, 0, buffer.length, event * chunkSize);
        const received = (event + 1) * chunkSize;
        const syntheticNow = (event + 1) * 5;
        if (mode === 'before') {
          const persist = syntheticNow - legacyPersistedAt >= 5000;
          const publish = syntheticNow - legacyPublishedAt >= 500;
          if (persist) { legacyPersistedAt = syntheticNow; db.updateDownloadProgress(activeId, received, size); progressWrites++; }
          if (publish) {
            legacyPublishedAt = syntheticNow;
            const entries = db.downloads(); listQueries++;
            for (let window = 0; window < 3; window++) { JSON.stringify(entries.map(({ id, fileName, status }) => ({ id, fileName, status, received }))); fullListBroadcasts++; }
          }
        } else {
          const decision = throttle.update(syntheticNow, false);
          if (decision.publish) rowPublications++;
        }
        event++;
        if (event < size / chunkSize) setImmediate(next);
        else setTimeout(resolve, 25);
      } catch (error) { reject(error); }
    };
    setImmediate(next);
  });
  const elapsedMs = performance.now() - startedAt;
  delay.disable();
  return {
    rawEvents: event,
    rawEventsPerSecond: Number((event * 1000 / elapsedMs).toFixed(1)),
    elapsedMs: Number(elapsedMs.toFixed(1)),
    progressWrites,
    fullListQueries: listQueries,
    fullListBroadcasts,
    changedRowPublications: rowPublications,
    eventLoopMaxMs: Number((delay.max / 1e6).toFixed(2)),
    eventLoopP99Ms: Number((delay.percentile(99) / 1e6).toFixed(2)),
  };
}

try {
  console.log('Synthetic local sparse-file progress load: 8 GiB, 4 MiB per event');
  console.log(`before=${JSON.stringify(await measure('before'))}`);
  console.log(`after=${JSON.stringify(await measure('after'))}`);
} finally {
  db.close();
  closeSync(fd);
  rmSync(directory, { recursive: true, force: true });
}
