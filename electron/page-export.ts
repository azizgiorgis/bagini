export type ExportLanguage = 'tr' | 'en';
export type PageSaveType = 'HTMLComplete' | 'HTMLOnly' | 'MHTML';
export type PrintPageSize = 'A4' | 'Letter';

export type PrintPdfOptions = {
  landscape: boolean;
  printBackground: boolean;
  pageSize: PrintPageSize;
};

export const PRINT_DIALOG_WINDOW_BOUNDS = Object.freeze({
  width: 480,
  height: 460,
  minWidth: 420,
  minHeight: 420,
  useContentSize: true,
});

export function formatSystemPrintError(
  failureReason: string | undefined | null,
  language: ExportLanguage,
): { cancelled: boolean; message: string } {
  const reason = String(failureReason ?? '').trim();
  if (/cancel/i.test(reason)) {
    return {
      cancelled: true,
      message: language === 'en' ? 'Printing was cancelled.' : 'Yazdırma iptal edildi.',
    };
  }
  if (/enumerate printers|no printers|default printer|invalid.?printer/i.test(reason)) {
    return {
      cancelled: false,
      message: language === 'en'
        ? 'No system printers were found. You can use "Save as PDF" instead.'
        : 'Sistemde tanımlı yazıcı bulunamadı. Bunun yerine "PDF Olarak Kaydet" seçeneğini kullanabilirsiniz.',
    };
  }
  return {
    cancelled: false,
    message: language === 'en'
      ? (reason
        ? `Could not open system printer (${reason}). You can try "Save as PDF" instead.`
        : 'Could not open system printer. You can try "Save as PDF" instead.')
      : (reason
        ? `Sistem yazıcısı açılamadı (${reason}). "PDF Olarak Kaydet" seçeneğini deneyebilirsiniz.`
        : 'Sistem yazıcısı açılamadı. "PDF Olarak Kaydet" seçeneğini deneyebilirsiniz.'),
  };
}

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
