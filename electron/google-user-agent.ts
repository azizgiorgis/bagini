// @ts-ignore Node's strip-types test runner imports the source module directly.
import { buildUserAgentMetadata, serializeLowEntropyClientHints } from './user-agent-metadata.ts';

export type ClientIdentity = 'bagin' | 'native';
export type ClientRuntime = {
  chromeVersion: string;
  appVersion: string;
  electronVersion: string;
  platform: NodeJS.Platform;
  arch: string;
};

export const CHROME_COMPATIBLE_HOSTS = ['web.whatsapp.com'] as const;

export const GOOGLE_AUTH_FIREFOX_VERSION = '162.0';

export const GOOGLE_AUTH_NATIVE_HOSTS = [
  'accounts.google.com',
  'accounts.youtube.com',
  'consent.google.com',
  'myaccount.google.com',
  'ogs.google.com',
  'gds.google.com',
] as const;

export function firefoxUserAgentForPlatform(platform: NodeJS.Platform, arch = 'x64'): string {
  if (platform === 'win32') {
    const winToken = arch === 'ia32' ? 'Windows NT 10.0' : 'Windows NT 10.0; Win64; x64';
    return `Mozilla/5.0 (${winToken}; rv:${GOOGLE_AUTH_FIREFOX_VERSION}) Gecko/20100101 Firefox/${GOOGLE_AUTH_FIREFOX_VERSION}`;
  }
  if (platform === 'darwin') {
    return `Mozilla/5.0 (Macintosh; Intel Mac OS X 10.15; rv:${GOOGLE_AUTH_FIREFOX_VERSION}) Gecko/20100101 Firefox/${GOOGLE_AUTH_FIREFOX_VERSION}`;
  }
  const linuxArch = arch === 'arm64' ? 'aarch64' : arch === 'arm' ? 'armv7l' : arch === 'ia32' ? 'i686' : 'x86_64';
  return `Mozilla/5.0 (X11; Linux ${linuxArch}; rv:${GOOGLE_AUTH_FIREFOX_VERSION}) Gecko/20100101 Firefox/${GOOGLE_AUTH_FIREFOX_VERSION}`;
}

export function isGoogleAuthNativeHost(hostname: string): boolean {
  const host = hostname.trim().toLowerCase().replace(/\.$/, '');
  if (!host) return false;
  return GOOGLE_AUTH_NATIVE_HOSTS.some((domain) => host === domain || host.endsWith(`.${domain}`));
}

export function isGoogleAuthNativeUrl(value: string): boolean {
  try {
    const url = new URL(value);
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return false;
    return isGoogleAuthNativeHost(url.hostname);
  } catch {
    return false;
  }
}

export function sanitizeNativeUserAgent(rawUserAgent: string): string {
  return rawUserAgent
    .replace(/\s+(?:Bagin(?:i)?|Electron)\/[^\s]+/gi, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

export function isGoogleDomainHost(hostname: string): boolean {
  const host = hostname.trim().toLowerCase().replace(/\.$/, '');
  return host === 'google.com' || host.endsWith('.google.com');
}

export function stripGoogleAuthClientHintResponseHeaders(
  responseHeaders?: Record<string, string[]>,
): { responseHeaders: Record<string, string[]>; changed: boolean } {
  const updated: Record<string, string[]> = {};
  let changed = false;
  for (const [key, value] of Object.entries(responseHeaders ?? {})) {
    const lower = key.toLowerCase();
    if (lower === 'accept-ch' || lower === 'critical-ch') {
      changed = true;
      continue;
    }
    updated[key] = value;
  }
  return { responseHeaders: updated, changed };
}

export function sanitizeDefaultSessionRequestHeaders(
  input: Record<string, string>,
  fallbackUserAgent: string,
): Record<string, string> {
  const headers = { ...input };
  let sawUserAgent = false;
  for (const key of Object.keys(headers)) {
    const lower = key.toLowerCase();
    if (lower === 'user-agent') {
      sawUserAgent = true;
      const cleaned = sanitizeNativeUserAgent(headers[key]);
      headers[key] = cleaned || fallbackUserAgent;
    } else if (lower.startsWith('sec-ch-ua') && /(?:bagin|electron)/i.test(headers[key])) {
      delete headers[key];
    }
  }
  if (!sawUserAgent && fallbackUserAgent) headers['User-Agent'] = fallbackUserAgent;
  return headers;
}

export function clientIdentityForUrl(value: string): ClientIdentity {
  try {
    const url = new URL(value);
    if (url.protocol === 'about:') return 'native';
    const host = url.hostname.toLowerCase().replace(/\.$/, '');
    return CHROME_COMPATIBLE_HOSTS.some((domain) => host === domain || host.endsWith(`.${domain}`)) ? 'bagin' : 'native';
  } catch {
    return 'native';
  }
}

export function transitionClientIdentity<T>(identity: ClientIdentity, current: ClientIdentity | undefined, apply: (identity: 'bagin') => T, reset: () => T, allowApply = true): T | undefined {
  if (identity === current || identity === 'bagin' && !allowApply) return undefined;
  return identity === 'native' ? reset() : apply(identity);
}

export function shouldResetNativeFrameIdentity(details: { url: string; isMainFrame?: boolean }): boolean {
  return details.isMainFrame === true && clientIdentityForUrl(details.url) === 'native';
}

export function metadataForIdentity(runtime: ClientRuntime, identity: 'bagin') {
  const metadata = buildUserAgentMetadata(runtime);
  if (!metadata.userAgentMetadata.brands.some(({ brand }) => brand === 'Bagin')) {
    const version = runtime.appVersion || '0.0.0';
    metadata.userAgentMetadata.brands.push({ brand: 'Bagin', version: version.split('.')[0] || '0' });
    metadata.userAgentMetadata.fullVersionList.push({ brand: 'Bagin', version });
  }
  return metadata;
}

export function requestHeadersForIdentity(
  input: Record<string, string>,
  userAgent: string,
  metadata: ReturnType<typeof metadataForIdentity>['userAgentMetadata'],
) {
  const headers = { ...input };
  const set = (name: string, value: string) => {
    for (const existing of Object.keys(headers)) if (existing.toLowerCase() === name.toLowerCase()) delete headers[existing];
    headers[name] = value;
  };
  set('User-Agent', userAgent);
  for (const [name, value] of Object.entries(serializeLowEntropyClientHints(metadata))) set(name, value);
  return headers;
}

export function requestHeadersForUrl(
  value: string,
  input: Record<string, string>,
  userAgent: string,
  metadata: ReturnType<typeof metadataForIdentity>['userAgentMetadata'],
): Record<string, string> {
  if (clientIdentityForUrl(value) !== 'bagin') return { ...input };
  if (new URL(value).protocol === 'https:') return requestHeadersForIdentity(input, userAgent, metadata);
  const headers = { ...input };
  for (const key of Object.keys(headers)) if (key.toLowerCase() === 'user-agent') delete headers[key];
  headers['User-Agent'] = userAgent;
  return headers;
}

export function applyNativeRequestHeaders(
  value: string,
  input: Record<string, string>,
  clientHints: Record<string, string>,
  acceptLanguage: string,
  googleAuthUserAgent?: string,
  nativeChromeUserAgent?: string,
): Record<string, string> {
  if (clientIdentityForUrl(value) !== 'native') return { ...input };
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return { ...input };
  }
  const headers = { ...input };
  if (isGoogleAuthNativeHost(url.hostname) && (url.protocol === 'https:' || url.protocol === 'http:')) {
    const firefoxUa = googleAuthUserAgent || firefoxUserAgentForPlatform(process.platform, process.arch);
    for (const key of Object.keys(headers)) {
      const lower = key.toLowerCase();
      if (lower === 'user-agent' || lower.startsWith('sec-ch-ua')) delete headers[key];
    }
    headers['User-Agent'] = firefoxUa;
    if (acceptLanguage) {
      for (const key of Object.keys(headers)) {
        if (key.toLowerCase() === 'accept-language') delete headers[key];
      }
      headers['Accept-Language'] = acceptLanguage;
    }
    return headers;
  }
  const googleDomain = isGoogleDomainHost(url.hostname);
  let sawUserAgent = false;
  for (const key of Object.keys(headers)) {
    const lower = key.toLowerCase();
    if (lower === 'user-agent') {
      sawUserAgent = true;
      const cleaned = sanitizeNativeUserAgent(headers[key]);
      if (googleDomain && (/firefox\//i.test(cleaned) || !cleaned) && nativeChromeUserAgent) {
        headers[key] = nativeChromeUserAgent;
      } else if (cleaned && cleaned !== headers[key]) {
        headers[key] = cleaned;
      }
    } else if (lower.startsWith('sec-ch-ua') && /(?:bagin|electron)/i.test(headers[key])) {
      delete headers[key];
    } else if (googleDomain && (lower === 'sec-ch-ua' || lower === 'sec-ch-ua-mobile' || lower === 'sec-ch-ua-platform')) {
      delete headers[key];
    }
  }
  if (googleDomain && !sawUserAgent && nativeChromeUserAgent) {
    headers['User-Agent'] = nativeChromeUserAgent;
  }
  if (acceptLanguage) {
    for (const key of Object.keys(headers)) {
      if (key.toLowerCase() === 'accept-language') delete headers[key];
    }
    headers['Accept-Language'] = acceptLanguage;
  }
  if (url.protocol === 'https:') {
    const existingLower = new Set(Object.keys(headers).map((key) => key.toLowerCase()));
    for (const [name, headerValue] of Object.entries(clientHints)) {
      if (!existingLower.has(name.toLowerCase())) {
        headers[name] = headerValue;
      }
    }
  }
  return headers;
}
