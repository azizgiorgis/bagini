import type { DownloadEntry } from './database.js';

export interface DownloadLookup { download(id: number): DownloadEntry | null }

export function assertDownloadCanBeRemoved(entry: Pick<DownloadEntry, 'status'>, isActive: boolean): void {
  if (isActive || entry.status === 'downloading' || entry.status === 'paused') {
    throw new Error('İndirme sürerken kaldırılamaz, önce iptal edin.');
  }
}

export function requireDownloadEntry(database: DownloadLookup, rawId: unknown): DownloadEntry {
  const id = Number(rawId);
  if (!Number.isSafeInteger(id) || id <= 0) throw new Error('İndirme kaydı bulunamadı.');
  const entry = database.download(id);
  if (!entry) throw new Error('İndirme kaydı bulunamadı.');
  return entry;
}

export function downloadEntryForUi(entry: DownloadEntry) {
  const { path: _path, ...safeEntry } = entry;
  return safeEntry;
}
