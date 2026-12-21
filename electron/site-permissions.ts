import type { SitePermissionName, SitePermissionSetting } from './database.js';

export const SITE_PERMISSION_NAMES: SitePermissionName[] = [
  'notifications', 'geolocation', 'camera', 'microphone', 'clipboard-read',
  'clipboard-sanitized-write', 'fullscreen', 'pointerLock', 'midi',
  'idle-detection', 'window-management', 'display-capture', 'popups',
];

const askByDefault = new Set<SitePermissionName>([
  'notifications', 'geolocation', 'camera', 'microphone', 'clipboard-read',
  'midi', 'display-capture', 'pointerLock', 'idle-detection', 'window-management',
]);
const secureOnly = new Set<SitePermissionName>([
  'notifications', 'geolocation', 'camera', 'microphone', 'clipboard-read',
]);

export function normalizePermissionOrigin(value: string): string | null {
  try {
    const url = new URL(value);
    if ((url.protocol !== 'https:' && url.protocol !== 'http:') || url.origin === 'null') return null;
    return url.origin;
  } catch {
    return null;
  }
}

export function isSecurePermissionOrigin(origin: string): boolean {
  try {
    const url = new URL(origin);
    return url.protocol === 'https:' || (url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname));
  } catch {
    return false;
  }
}

export function defaultSitePermission(permission: SitePermissionName): SitePermissionSetting {
  if (permission === 'fullscreen' || permission === 'clipboard-sanitized-write') return 'allow';
  if (permission === 'popups') return 'block';
  return askByDefault.has(permission) ? 'ask' : 'block';
}

export function resolveSitePermission(
  origin: string,
  permission: SitePermissionName,
  stored: SitePermissionSetting | null,
): SitePermissionSetting {
  if (secureOnly.has(permission) && !isSecurePermissionOrigin(origin)) return 'block';
  return stored ?? defaultSitePermission(permission);
}

export const PROMPT_QUERY_PERMISSIONS = ['notifications', 'geolocation', 'camera', 'microphone'] as const;
export type PromptQueryPermission = (typeof PROMPT_QUERY_PERMISSIONS)[number];

export function mapPermissionsApiName(name: unknown): PromptQueryPermission | null {
  return typeof name === 'string' && (PROMPT_QUERY_PERMISSIONS as readonly string[]).includes(name)
    ? (name as PromptQueryPermission)
    : null;
}

export function displayNotificationPermission(
  setting: SitePermissionSetting,
  nativePermission: 'default' | 'granted' | 'denied',
): 'default' | 'granted' | 'denied' {
  return nativePermission === 'denied' && setting === 'ask' ? 'default' : nativePermission;
}

export function displayPermissionsQueryState(
  setting: SitePermissionSetting,
  nativeState: 'prompt' | 'granted' | 'denied',
): 'prompt' | 'granted' | 'denied' {
  return nativeState === 'denied' && setting === 'ask' ? 'prompt' : nativeState;
}
