export type DownloadNotificationInput = { id: number; fileName: string; status: string; receivedBytes: number; totalBytes: number; speedBytesPerSecond: number };
export type DownloadNotificationView = DownloadNotificationInput & { percent: number; sizeLabel: string; speedLabel: string; statusLabel: string; detailLabel: string };
export type DownloadAction = 'pause' | 'resume' | 'cancel' | 'open' | 'reveal' | 'retry' | 'remove' | 'trash';

export function downloadActionsForStatus(status: string): DownloadAction[] {
  if (status === 'downloading') return ['pause', 'cancel'];
  if (status === 'paused') return ['resume', 'cancel'];
  if (status === 'completed') return ['open', 'reveal', 'trash', 'remove'];
  if (status === 'cancelled' || status === 'interrupted') return ['open', 'reveal', 'remove'];
  if (status === 'failed') return ['retry', 'reveal', 'remove'];
  if (status === 'missing') return ['retry', 'remove'];
  return ['remove'];
}

export function formatBytes(bytes: number): string {
  const safe = Math.max(0, Number.isFinite(bytes) ? bytes : 0);
  if (safe < 1024) return `${Math.round(safe)} B`;
  const units = ['KB', 'MB', 'GB', 'TB'];
  let value = safe / 1024, unit = 0;
  while (value >= 1024 && unit < units.length - 1) { value /= 1024; unit++; }
  return `${value.toLocaleString('tr-TR', { maximumFractionDigits: 1 })} ${units[unit]}`;
}

export function downloadNotification(input: DownloadNotificationInput): DownloadNotificationView {
  const total = Math.max(0, input.totalBytes);
  const received = Math.max(0, input.receivedBytes);
  const percent = total > 0 ? Math.min(100, Math.round(received / total * 100)) : 0;
  const labels: Record<string, string> = { downloading: 'İndiriliyor', paused: 'Duraklatıldı', completed: 'Tamamlandı', cancelled: 'İptal edildi', interrupted: 'Kesildi', failed: 'İndirilemedi' };
  const detailLabels: Record<string, string> = { interrupted: 'İndirme kesildi. Bağlantıyı veya kayıt yerini kontrol edin.', failed: 'İndirme tamamlanamadı. Bağlantıyı ve kayıt yerini kontrol edip yeniden deneyin.', cancelled: 'İndirme iptal edildi.' };
  return { ...input, percent, sizeLabel: total ? `${formatBytes(received)} / ${formatBytes(total)}` : formatBytes(received), speedLabel: input.status === 'downloading' && input.speedBytesPerSecond > 0 ? `${formatBytes(input.speedBytesPerSecond)}/sn` : '', statusLabel: labels[input.status] ?? 'İndiriliyor', detailLabel: detailLabels[input.status] ?? '' };
}
