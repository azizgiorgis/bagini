export type DownloadProgressDecision = { persist: boolean; publish: boolean };

export class DownloadProgressThrottle {
  private lastPersistedAt = 0;
  private lastPublishedAt = 0;
  private readonly persistIntervalMs: number;
  private readonly publishIntervalMs: number;

  constructor(persistIntervalMs = 5000, publishIntervalMs = 500) {
    this.persistIntervalMs = persistIntervalMs;
    this.publishIntervalMs = publishIntervalMs;
  }

  start(now: number) {
    this.lastPersistedAt = now;
    this.lastPublishedAt = now;
  }

  update(now: number, statusChanged: boolean): DownloadProgressDecision {
    const persist = statusChanged || now - this.lastPersistedAt >= this.persistIntervalMs;
    const publish = statusChanged || now - this.lastPublishedAt >= this.publishIntervalMs;
    if (persist) this.lastPersistedAt = now;
    if (publish) this.lastPublishedAt = now;
    return { persist, publish };
  }
}
