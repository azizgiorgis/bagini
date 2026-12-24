export type ClosedNavigationEntry = {
  url: string;
  title: string;
};

export type ClosedTabSnapshot = {
  url: string;
  title: string;
  entries: ClosedNavigationEntry[];
  index: number;
};

export type ClosedEntry =
  | { kind: 'tab'; tabs: [ClosedTabSnapshot] }
  | { kind: 'window'; tabs: ClosedTabSnapshot[]; activeIndex: number };

export const MAX_CLOSED_STACK = 25;

const RESTORABLE_INTERNAL_URLS = new Set([
  'bagini://settings',
  'bagini://downloads',
  'bagini://bookmarks',
  'bagini://history',
  'bagini://about',
  'bagini://support',
]);

export function isRestorableUrl(value: string): boolean {
  const trimmed = String(value ?? '').trim();
  if (!trimmed) return false;
  if (RESTORABLE_INTERNAL_URLS.has(trimmed)) return true;
  if (/^bagini:\/\/settings#[a-z0-9-]+$/i.test(trimmed)) return true;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

export function isNetworkErrorLikeUrl(value: string): boolean {
  const trimmed = String(value ?? '').trim().toLowerCase();
  return trimmed.includes('network-error.html');
}

export function sanitizeNavigationStack(
  entries: ReadonlyArray<{ url?: string; title?: string }>,
  activeIndex: number,
  fallbackUrl: string,
  fallbackTitle: string,
): ClosedTabSnapshot | null {
  const filtered: ClosedNavigationEntry[] = [];
  let mappedIndex = -1;
  const safeActive = Number.isInteger(activeIndex) ? activeIndex : entries.length - 1;

  for (let i = 0; i < entries.length; i += 1) {
    const rawUrl = String(entries[i]?.url ?? '').trim();
    if (!rawUrl || isNetworkErrorLikeUrl(rawUrl) || !isRestorableUrl(rawUrl)) continue;
    const rawTitle = String(entries[i]?.title ?? '').trim().slice(0, 160);
    filtered.push({ url: rawUrl, title: rawTitle || rawUrl });
    if (i <= safeActive) mappedIndex = filtered.length - 1;
  }

  if (filtered.length > 0) {
    const clampedIndex = mappedIndex >= 0 ? Math.min(mappedIndex, filtered.length - 1) : filtered.length - 1;
    const active = filtered[clampedIndex];
    const isWebStack = filtered.every((entry) => /^https?:\/\//i.test(entry.url));
    if (isWebStack) {
      return {
        url: active.url,
        title: active.title || fallbackTitle || active.url,
        entries: filtered,
        index: clampedIndex,
      };
    }
    return {
      url: active.url,
      title: active.title || fallbackTitle || active.url,
      entries: [],
      index: 0,
    };
  }

  const cleanFallback = String(fallbackUrl ?? '').trim();
  if (!isRestorableUrl(cleanFallback) || isNetworkErrorLikeUrl(cleanFallback)) return null;
  const cleanTitle = String(fallbackTitle ?? '').trim().slice(0, 160) || cleanFallback;
  const webFallback = /^https?:\/\//i.test(cleanFallback);
  return {
    url: cleanFallback,
    title: cleanTitle,
    entries: webFallback ? [{ url: cleanFallback, title: cleanTitle }] : [],
    index: 0,
  };
}

export class ClosedTabStack {
  private readonly items: ClosedEntry[] = [];
  private readonly limit: number;

  constructor(limit = MAX_CLOSED_STACK) {
    this.limit = Math.max(1, limit);
  }

  get size(): number {
    return this.items.length;
  }

  pushTab(snapshot: ClosedTabSnapshot | null): void {
    if (!snapshot) return;
    this.push({ kind: 'tab', tabs: [snapshot] });
  }

  pushWindow(snapshots: ClosedTabSnapshot[], activeIndex: number): void {
    if (!snapshots.length) return;
    const clamped = Math.max(0, Math.min(activeIndex, snapshots.length - 1));
    this.push({ kind: 'window', tabs: [...snapshots], activeIndex: clamped });
  }

  pop(): ClosedEntry | null {
    return this.items.pop() ?? null;
  }

  clear(): void {
    this.items.length = 0;
  }

  private push(entry: ClosedEntry): void {
    this.items.push(entry);
    while (this.items.length > this.limit) {
      this.items.shift();
    }
  }
}
