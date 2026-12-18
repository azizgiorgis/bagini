export type DownloadProgressDecision = { publish: boolean };

export class DownloadProgressThrottle {
  private lastPublishedAt = 0;
  private readonly publishIntervalMs: number;

  constructor(publishIntervalMs = 250) {
    this.publishIntervalMs = Math.max(250, publishIntervalMs);
  }

  start(now: number) {
    this.lastPublishedAt = now;
  }

  update(now: number, statusChanged: boolean): DownloadProgressDecision {
    const publish = statusChanged || now - this.lastPublishedAt >= this.publishIntervalMs;
    if (publish) this.lastPublishedAt = now;
    return { publish };
  }
}
