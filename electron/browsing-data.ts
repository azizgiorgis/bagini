export type BrowsingDataSelection = {
  cookies: boolean;
  cache: boolean;
  history: boolean;
};

export const BROWSING_COOKIE_STORAGES = [
  'cookies',
  'localstorage',
  'indexdb',
  'serviceworkers',
  'cachestorage',
  'filesystem',
  'shadercache',
] as const;

const COMPOUND_PUBLIC_SUFFIXES = new Set([
  'co.uk', 'org.uk', 'ac.uk', 'com.au', 'net.au', 'org.au', 'co.jp',
  'com.br', 'com.tr', 'org.tr', 'net.tr', 'gov.tr', 'co.nz', 'co.in', 'com.cn',
]);

const SHARED_MULTI_TENANT_SUFFIXES = new Set([
  'firebaseapp.com', 'web.app', 'github.io', 'appspot.com', 'netlify.app',
  'vercel.app', 'pages.dev', 'herokuapp.com', 'azurewebsites.net',
  'cloudfront.net', 'amazonaws.com',
]);

export function normalizeBrowsingDataSelection(raw: unknown): BrowsingDataSelection {
  const input = (raw && typeof raw === 'object' && !Array.isArray(raw))
    ? raw as Record<string, unknown>
    : {};
  const cookies = Boolean(input.cookies);
  const cache = Boolean(input.cache);
  const history = Boolean(input.history);
  if (!cookies && !cache && !history) {
    throw new Error('Temizlemek için en az bir veri türü seçin.');
  }
  return { cookies, cache, history };
}

export function isExternalWebTabUrl(value: string): boolean {
  try {
    const parsed = new URL(value);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

function normalizeHost(host: string): string {
  return host.trim().toLowerCase().replace(/^\.+/, '').replace(/\.+$/, '');
}

function isIpLiteral(host: string): boolean {
  return /^\d+(?:\.\d+){3}$/.test(host) || host.includes(':') || host.startsWith('[');
}

function registrableSiteKey(host: string): string | null {
  const normalized = normalizeHost(host);
  if (!normalized || isIpLiteral(normalized)) return null;
  const labels = normalized.split('.').filter(Boolean);
  if (labels.length < 2) return null;
  const suffix = labels.slice(-2).join('.');
  const needed = COMPOUND_PUBLIC_SUFFIXES.has(suffix) ? 3 : 2;
  if (labels.length < needed) return null;
  return labels.slice(-needed).join('.');
}

export function cookieMatchesSiteForRemoval(cookieDomain: string, siteHost: string): boolean {
  const cookieHost = normalizeHost(cookieDomain);
  const targetHost = normalizeHost(siteHost);
  if (!cookieHost || !targetHost) return false;
  if (cookieHost === targetHost || targetHost.endsWith(`.${cookieHost}`)) return true;
  const cookieSite = registrableSiteKey(cookieHost);
  const targetSite = registrableSiteKey(targetHost);
  if (!cookieSite || !targetSite || cookieSite !== targetSite) return false;
  return !SHARED_MULTI_TENANT_SUFFIXES.has(targetSite);
}

export function cookieRemovalUrl(cookie: { domain?: string; path?: string; secure?: boolean }): string {
  const domain = normalizeHost(cookie.domain ?? '');
  const path = typeof cookie.path === 'string' && cookie.path.startsWith('/') ? cookie.path : '/';
  return `${cookie.secure ? 'https' : 'http'}://${domain}${path}`;
}
