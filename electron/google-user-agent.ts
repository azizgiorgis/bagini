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

export function clientIdentityForUrl(value: string): ClientIdentity {
  try {
    const url = new URL(value);
    if (url.protocol === 'about:') return 'native';
    const host = url.hostname.toLowerCase().replace(/\.$/, '');
    const nativeHosts = ['accounts.google.com', 'accounts.youtube.com', 'consent.google.com', 'myaccount.google.com', 'ogs.google.com', 'gstatic.com', 'googleusercontent.com'];
    return nativeHosts.some((domain) => host === domain || host.endsWith(`.${domain}`)) ? 'native' : 'bagin';
  } catch {
    return 'bagin';
  }
}

export function transitionClientIdentity<T>(identity: ClientIdentity, current: ClientIdentity | undefined, apply: (identity: 'bagin') => T, reset: () => T): T | undefined {
  if (identity === current) return undefined;
  return identity === 'native' ? reset() : apply(identity);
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
