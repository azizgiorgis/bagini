// @ts-ignore Node's strip-types test runner imports the source module directly.
import { buildUserAgentMetadata, serializeLowEntropyClientHints } from './user-agent-metadata.ts';

export type ClientIdentity = 'bagin' | 'electron';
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
    return url.protocol === 'https:' && url.hostname.toLowerCase().replace(/\.$/, '') === 'accounts.google.com'
      ? 'electron'
      : 'bagin';
  } catch {
    return 'bagin';
  }
}

export function metadataForIdentity(runtime: ClientRuntime, identity: ClientIdentity) {
  const metadata = buildUserAgentMetadata(runtime);
  if (identity === 'electron') {
    metadata.userAgentMetadata.brands = metadata.userAgentMetadata.brands.filter(({ brand }) => brand !== 'Bagin');
    metadata.userAgentMetadata.fullVersionList = metadata.userAgentMetadata.fullVersionList.filter(({ brand }) => brand !== 'Bagin');
    const version = runtime.electronVersion || '0.0.0';
    metadata.userAgentMetadata.brands.push({ brand: 'Electron', version: version.split('.')[0] || '0' });
    metadata.userAgentMetadata.fullVersionList.push({ brand: 'Electron', version });
  } else if (!metadata.userAgentMetadata.brands.some(({ brand }) => brand === 'Bagin')) {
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
