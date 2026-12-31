export type SearchEngineEntry = {
  id: string;
  name: string;
  template: string;
  builtIn?: boolean;
};

export type SearchEngineBrand =
  | 'google'
  | 'yandex'
  | 'duckduckgo'
  | 'brave'
  | 'startpage'
  | 'bing'
  | 'ecosia'
  | 'qwant'
  | 'kagi'
  | 'wikipedia'
  | 'custom';

const BUILTIN_FALLBACKS: Record<string, SearchEngineEntry> = {
  google: { id: 'google', name: 'Google', template: 'https://www.google.com/search?q={query}', builtIn: true },
  yandex: { id: 'yandex', name: 'Yandex', template: 'https://yandex.com/search/?text={query}', builtIn: true },
  duckduckgo: { id: 'duckduckgo', name: 'DuckDuckGo', template: 'https://duckduckgo.com/?q={query}', builtIn: true },
  brave: { id: 'brave', name: 'Brave Search', template: 'https://search.brave.com/search?q={query}', builtIn: true },
  startpage: { id: 'startpage', name: 'Startpage', template: 'https://www.startpage.com/sp/search?query={query}', builtIn: true },
};

export function resolveActiveSearchEngine(
  searchEngineId: string,
  engines: readonly SearchEngineEntry[],
): SearchEngineEntry {
  const found = engines.find((engine) => engine.id === searchEngineId);
  if (found) return found;
  if (BUILTIN_FALLBACKS[searchEngineId]) return BUILTIN_FALLBACKS[searchEngineId];
  return engines[0] ?? BUILTIN_FALLBACKS.google;
}

export function resolveSearchEngineBrand(engine: Pick<SearchEngineEntry, 'id' | 'name' | 'template'>): SearchEngineBrand {
  const id = engine.id.trim().toLowerCase();
  if (id === 'google' || id === 'yandex' || id === 'duckduckgo' || id === 'brave' || id === 'startpage') {
    return id;
  }
  let host = '';
  try {
    host = new URL(engine.template.replace('{query}', 'test')).hostname.toLowerCase();
  } catch {
    host = '';
  }
  const probe = `${id} ${engine.name.toLowerCase()} ${host}`;
  if (probe.includes('yandex')) return 'yandex';
  if (probe.includes('google')) return 'google';
  if (probe.includes('duckduckgo') || host.endsWith('ddg.gg')) return 'duckduckgo';
  if (probe.includes('brave')) return 'brave';
  if (probe.includes('startpage')) return 'startpage';
  if (probe.includes('bing')) return 'bing';
  if (probe.includes('ecosia')) return 'ecosia';
  if (probe.includes('qwant')) return 'qwant';
  if (probe.includes('kagi')) return 'kagi';
  if (probe.includes('wikipedia')) return 'wikipedia';
  return 'custom';
}

export function searchEnginePlaceholder(engineName: string, language: 'tr' | 'en'): string {
  const trimmed = engineName.trim();
  if (!trimmed) return language === 'tr' ? 'Adres veya ara' : 'Search or enter address';
  return language === 'tr' ? `${trimmed} ile ara` : `Search with ${trimmed}`;
}
