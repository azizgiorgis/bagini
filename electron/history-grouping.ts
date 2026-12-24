export type HistoryListEntry = {
  id: number;
  title: string;
  url: string;
  visitedAt: string;
};

export type HistoryDateGroup = {
  key: string;
  label: string;
  items: HistoryListEntry[];
};

export type HistoryDomainGroup = {
  domain: string;
  latestVisitedAt: string;
  items: HistoryListEntry[];
};

export function parseHistoryTimestamp(visitedAt: string): Date {
  const raw = String(visitedAt ?? '').trim();
  if (!raw) return new Date(0);
  if (/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}/.test(raw)) {
    return new Date(`${raw.replace(' ', 'T')}Z`);
  }
  const parsed = new Date(raw);
  return Number.isNaN(parsed.getTime()) ? new Date(0) : parsed;
}

export function historyDomain(url: string): string {
  const raw = String(url ?? '').trim();
  try {
    const parsed = new URL(raw);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return parsed.hostname.toLowerCase().replace(/^www\./, '') || raw;
    }
    return parsed.hostname || raw;
  } catch {
    return raw;
  }
}

function localDayKey(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function groupHistoryByDate(
  entries: ReadonlyArray<HistoryListEntry>,
  now: Date = new Date(),
  language: 'tr' | 'en' = 'tr',
): HistoryDateGroup[] {
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const yesterday = new Date(today);
  yesterday.setDate(today.getDate() - 1);
  const todayKey = localDayKey(today);
  const yesterdayKey = localDayKey(yesterday);
  const formatter = new Intl.DateTimeFormat(language === 'en' ? 'en-US' : 'tr-TR', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  });

  const groups = new Map<string, HistoryDateGroup>();
  for (const entry of entries) {
    const date = parseHistoryTimestamp(entry.visitedAt);
    const key = localDayKey(date);
    let group = groups.get(key);
    if (!group) {
      const label = key === todayKey
        ? (language === 'en' ? 'Today' : 'Bugün')
        : key === yesterdayKey
          ? (language === 'en' ? 'Yesterday' : 'Dün')
          : formatter.format(date);
      group = { key, label, items: [] };
      groups.set(key, group);
    }
    group.items.push(entry);
  }
  return [...groups.values()];
}

export function groupHistoryByDomain(
  entries: ReadonlyArray<HistoryListEntry>,
): HistoryDomainGroup[] {
  const groups = new Map<string, { domain: string; latestMs: number; latestVisitedAt: string; items: HistoryListEntry[] }>();
  for (const entry of entries) {
    const domain = historyDomain(entry.url);
    const ms = parseHistoryTimestamp(entry.visitedAt).getTime();
    let group = groups.get(domain);
    if (!group) {
      group = { domain, latestMs: ms, latestVisitedAt: entry.visitedAt, items: [] };
      groups.set(domain, group);
    } else if (ms > group.latestMs) {
      group.latestMs = ms;
      group.latestVisitedAt = entry.visitedAt;
    }
    group.items.push(entry);
  }
  return [...groups.values()]
    .sort((a, b) => b.latestMs - a.latestMs)
    .map(({ domain, latestVisitedAt, items }) => ({ domain, latestVisitedAt, items }));
}
