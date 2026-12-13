export type UnlistenFn = () => void;

type Event<T> = { payload: T };

export function invoke<T = unknown>(command: string, args?: Record<string, unknown>): Promise<T> {
  if (window.bagini) return window.bagini.invoke(command, args) as Promise<T>;
  return Promise.reject(new Error('Bagin masaüstü köprüsü kullanılamıyor.'));
}

export function bookmarkInvoke<T = unknown>(method: keyof NonNullable<Window['bagini']>['bookmarks'], ...args: unknown[]): Promise<T> {
  const api = window.bagini?.bookmarks;
  if (!api) return Promise.reject(new Error('Yer imleri köprüsü kullanılamıyor.'));
  const operation = api[method] as (...values: unknown[]) => Promise<unknown>;
  return operation(...args) as Promise<T>;
}

export async function listen<T>(channel: string, callback: (event: Event<T>) => void): Promise<UnlistenFn> {
  if (!window.bagini) throw new Error('Bagin masaüstü köprüsü kullanılamıyor.');
  return window.bagini.listen(channel, (payload) => callback({ payload: payload as T }));
}

export async function copyTextToClipboard(text: string): Promise<void> {
  if (window.bagini) {
    try {
      await window.bagini.invoke('clipboard_write', { text });
      return;
    } catch {
      // Continue through browser clipboard fallbacks when the app bridge fails.
    }
  }
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return;
    }
  } catch {
    // Clipboard permissions can be unavailable in embedded web contexts.
  }
  const textarea = document.createElement('textarea');
  textarea.value = text;
  textarea.setAttribute('readonly', '');
  textarea.style.position = 'fixed';
  textarea.style.opacity = '0';
  textarea.style.pointerEvents = 'none';
  document.body.append(textarea);
  textarea.select();
  textarea.setSelectionRange(0, textarea.value.length);
  const copied = document.execCommand('copy');
  textarea.remove();
  if (!copied) throw new Error('Metin panoya kopyalanamadı.');
}
