export type ExportLanguage = 'tr' | 'en';
export type PageSaveType = 'HTMLComplete' | 'HTMLOnly' | 'MHTML';
export type PrintPageSize = 'A4' | 'Letter';

export type PrintPdfOptions = {
  landscape: boolean;
  printBackground: boolean;
  pageSize: PrintPageSize;
};

export function brandDisplayName(language: ExportLanguage): string {
  return language === 'en' ? 'Bagin Browser' : 'Bagin Tarayıcı';
}

export function canExportPageUrl(value: string): boolean {
  const trimmed = String(value ?? '').trim();
  if (!trimmed) return false;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

export function suggestedExportFilename(
  title: string,
  url: string,
  extension: '.pdf' | '.html' | '.mhtml',
): string {
  let base = String(title ?? '').trim();
  if (!base) {
    try {
      base = new URL(url).hostname.replace(/^www\./i, '');
    } catch {
      base = '';
    }
  }
  base = base
    .replace(/[\u0000-\u001f\u007f<>:"/\\|?*]+/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/^[.\s]+|[.\s]+$/g, '');
  if (base.toLowerCase().endsWith(extension)) {
    base = base.slice(0, -extension.length).replace(/^[.\s]+|[.\s]+$/g, '');
  }
  if (!base) base = 'sayfa';
  if (base.length > 80) base = base.slice(0, 80).replace(/^[.\s]+|[.\s]+$/g, '') || 'sayfa';
  return `${base}${extension}`;
}

export function saveTypeForPath(
  filePath: string,
  filterHint?: PageSaveType,
): PageSaveType {
  const lower = String(filePath ?? '').trim().toLowerCase();
  if (lower.endsWith('.mhtml') || lower.endsWith('.mht')) return 'MHTML';
  if (filterHint === 'HTMLOnly') return 'HTMLOnly';
  if (filterHint === 'HTMLComplete') return 'HTMLComplete';
  return 'HTMLComplete';
}

export function normalizePrintPdfOptions(input: unknown): PrintPdfOptions {
  const record = input && typeof input === 'object' ? (input as Record<string, unknown>) : {};
  return {
    landscape: Boolean(record.landscape),
    printBackground: record.printBackground !== false,
    pageSize: record.pageSize === 'Letter' ? 'Letter' : 'A4',
  };
}

export function exportBlockedNotice(action: 'save' | 'print', language: ExportLanguage): string {
  if (action === 'save') {
    return language === 'en'
      ? 'This internal page cannot be saved.'
      : 'Bu iç sayfa kaydedilemez.';
  }
  return language === 'en'
    ? 'This internal page cannot be printed.'
    : 'Bu iç sayfa yazdırılamaz.';
}
