export type AddressSuggestionSource = 'bookmark' | 'history' | 'direct' | 'search' | 'search-suggestion';
export type AddressSuggestion = {
  title: string;
  url: string;
  source: AddressSuggestionSource;
  visitCount?: number;
  lastVisitAt?: number;
};

export const MAX_SUGGESTION_ROWS = 8;
export const MAX_NAVIGATION_ROWS = 5;
export const SEARCH_SUGGESTION_DEBOUNCE_MS = 120;
export const SUGGESTION_ROW_HEIGHT = 44;

export class SuggestionQuerySequence {
  private latest = 0;

  next(): number {
    this.latest += 1;
    return this.latest;
  }

  isCurrent(id: number): boolean {
    return id === this.latest;
  }

  accept<T>(id: number, result: T, apply: (result: T) => void): boolean {
    if (!this.isCurrent(id)) return false;
    apply(result);
    return true;
  }
}

const lower = (value: string) => value.toLocaleLowerCase('tr');

export function stripUrlForMatch(value: string): string {
  return value.trim().toLowerCase().replace(/^[a-z][a-z\d+.-]*:\/\//, '').replace(/^www\./, '');
}

export function displayUrl(value: string): string {
  return value.replace(/^https:\/\//i, '').replace(/^www\./i, '').replace(/\/$/, '');
}

export function suggestionKey(item: Pick<AddressSuggestion, 'url' | 'source'>): string {
  const kind = item.source === 'search' || item.source === 'search-suggestion' ? 'search' : 'nav';
  if (kind === 'search') return `search:${item.url}`;
  try {
    const parsed = new URL(item.url);
    const host = parsed.hostname.toLowerCase().replace(/^www\./, '');
    const port = parsed.port ? `:${parsed.port}` : '';
    const pathname = parsed.pathname === '/' ? '' : parsed.pathname.replace(/\/$/, '');
    return `nav:${host}${port}${pathname}${parsed.search}${parsed.hash}`;
  } catch {
    return `nav:${stripUrlForMatch(item.url)}`;
  }
}

const isSearch = (item: AddressSuggestion) => item.source === 'search' || item.source === 'search-suggestion';
const sourceRank: Record<AddressSuggestionSource, number> = { direct: 0, bookmark: 1, history: 2, search: 3, 'search-suggestion': 4 };

export function isUrlPrefixMatch(query: string, url: string): boolean {
  const typed = stripUrlForMatch(query);
  return typed.length > 0 && !/\s/.test(typed) && stripUrlForMatch(url).startsWith(typed);
}

export function historyScore(item: Pick<AddressSuggestion, 'visitCount' | 'lastVisitAt'>, now: number): number {
  const visits = Math.max(0, item.visitCount ?? 0);
  if (!visits) return 0;
  const ageDays = Math.max(0, (now - (item.lastVisitAt ?? 0)) / 86_400_000);
  return visits / (1 + ageDays / 7);
}

export function mergeDuplicateSuggestions(items: AddressSuggestion[]): AddressSuggestion[] {
  const merged = new Map<string, AddressSuggestion>();
  for (const item of items) {
    const key = suggestionKey(item);
    const existing = merged.get(key);
    if (!existing) { merged.set(key, { ...item }); continue; }
    const preferred = sourceRank[item.source] < sourceRank[existing.source] ? item : existing;
    const titled = existing.source === 'bookmark' ? existing : item.source === 'bookmark' ? item : existing.title ? existing : item;
    merged.set(key, {
      ...preferred,
      title: titled.title || preferred.title,
      visitCount: Math.max(existing.visitCount ?? 0, item.visitCount ?? 0) || undefined,
      lastVisitAt: Math.max(existing.lastVisitAt ?? 0, item.lastVisitAt ?? 0) || undefined,
    });
  }
  return [...merged.values()];
}

function navigationGroup(query: string, item: AddressSuggestion): number {
  if (item.source === 'direct' || isUrlPrefixMatch(query, item.url)) return 0;
  return item.source === 'bookmark' ? 1 : 2;
}

export function rankLocalSuggestions(query: string, items: AddressSuggestion[], now = Date.now()): AddressSuggestion[] {
  const merged = mergeDuplicateSuggestions(items);
  const typed = stripUrlForMatch(query);
  const navigation = merged.filter((item) => !isSearch(item)).map((item) => ({
    item,
    group: navigationGroup(query, item),
    exact: stripUrlForMatch(item.url).replace(/\/$/, '') === typed.replace(/\/$/, '') ? 0 : 1,
    score: historyScore(item, now),
  })).sort((a, b) => a.group - b.group || a.exact - b.exact || sourceRank[a.item.source] - sourceRank[b.item.source] ||
    b.score - a.score || a.item.url.length - b.item.url.length || (a.item.url < b.item.url ? -1 : a.item.url > b.item.url ? 1 : 0))
    .map(({ item }) => item)
    .slice(0, MAX_NAVIGATION_ROWS);
  const searchAction = merged.find((item) => item.source === 'search');
  return [...navigation, ...(searchAction ? [searchAction] : [])];
}

function appendRemote(base: AddressSuggestion[], remote: AddressSuggestion[]): AddressSuggestion[] {
  const keys = new Set(base.map(suggestionKey));
  const titles = new Set(base.filter(isSearch).map((item) => lower(item.title)));
  const rows = [...base];
  for (const item of remote) {
    if (rows.length >= MAX_SUGGESTION_ROWS) break;
    const key = suggestionKey(item);
    if (keys.has(key) || titles.has(lower(item.title))) continue;
    keys.add(key); titles.add(lower(item.title));
    rows.push({ ...item, source: 'search-suggestion' });
  }
  return rows;
}

/** New local results replace the navigation rows; remote rows that still fit the query stay until new remote results arrive. */
export function applyLocalSuggestions(query: string, local: AddressSuggestion[], current: AddressSuggestion[], now = Date.now()): AddressSuggestion[] {
  const typed = lower(query.trim());
  const carried = current.filter((item) => item.source === 'search-suggestion' && lower(item.title).startsWith(typed));
  return appendRemote(rankLocalSuggestions(query, local, now), carried);
}

/** Remote results only append to the search group: existing rows keep their position. */
export function applyRemoteSuggestions(current: AddressSuggestion[], remote: AddressSuggestion[]): AddressSuggestion[] {
  const incoming = new Set(remote.map((item) => lower(item.title)));
  const kept = current.filter((item) => item.source !== 'search-suggestion' || incoming.has(lower(item.title)));
  return appendRemote(kept, remote);
}

export function suggestionInputText(item: AddressSuggestion): string {
  return isSearch(item) ? item.title : displayUrl(item.url);
}

export function moveSuggestionSelection(current: number, delta: 1 | -1, count: number): number {
  if (count <= 0) return -1;
  if (delta > 0) return Math.min(current + 1, count - 1);
  return Math.max(current - 1, -1);
}

export type InlineCompletionState = { typed: string; suggestions: AddressSuggestion[]; suppressed: boolean; composing: boolean };

/** Returns the remaining text to append inline, or '' when no confident URL prefix match exists. */
export function inlineCompletion({ typed, suggestions, suppressed, composing }: InlineCompletionState): string {
  if (suppressed || composing || !typed || /\s/.test(typed)) return '';
  const typedKey = stripUrlForMatch(typed);
  if (!typedKey) return '';
  for (const item of suggestions) {
    if (item.source !== 'bookmark' && item.source !== 'history') continue;
    if (item.source === 'history' && (item.visitCount ?? 0) < 2) continue;
    const target = stripUrlForMatch(item.url).replace(/\/$/, '');
    if (!target.startsWith(typedKey) || target.length <= typedKey.length) continue;
    const host = target.split(/[/?#]/, 1)[0];
    const completed = typedKey.length < host.length && !/[/?#]/.test(typedKey) ? host : target;
    return completed.slice(typedKey.length);
  }
  return '';
}

export type SuggestionCloseTrigger = 'input' | 'escape' | 'blur' | 'enter' | 'results' | 'select';

export function closesSuggestionList(trigger: SuggestionCloseTrigger, state: { value?: string; selected?: number } = {}): boolean {
  switch (trigger) {
    case 'input': return !(state.value ?? '').trim();
    case 'escape': return (state.selected ?? -1) < 0;
    case 'blur':
    case 'enter': return true;
    default: return false;
  }
}
