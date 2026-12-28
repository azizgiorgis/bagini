// @ts-ignore Node's strip-types test runner imports the source module directly.
import { cookieMatchesSiteForRemoval, cookieRemovalUrl } from './browsing-data.ts';

export const GOOGLE_SIGNIN_FALLBACK_URL = 'https://accounts.google.com/ServiceLogin';

export const GOOGLE_AUTH_RESET_SITES = [
  'accounts.google.com',
  'google.com',
  'accounts.youtube.com',
  'consent.google.com',
  'myaccount.google.com',
  'ogs.google.com',
  'gds.google.com',
] as const;

export const GOOGLE_AUTH_RESET_ORIGINS = [
  'https://accounts.google.com',
  'https://accounts.youtube.com',
  'https://consent.google.com',
  'https://myaccount.google.com',
] as const;

export const GOOGLE_AUTH_RESET_STORAGES = [
  'cookies',
  'localstorage',
  'indexdb',
  'serviceworkers',
  'cachestorage',
] as const;

const GOOGLE_REJECTED_PATH = /^\/(?:v\d+\/)?signin\/rejected(?:\/|$)/i;
const MAX_RECOVERY_URL_LENGTH = 4096;

export type GoogleAuthRecoveryAction = 'reset-retry' | 'open-external' | 'dismiss';

export type GoogleAuthRecoveryTarget = {
  retryUrl: string;
  externalUrl: string;
  trustedOpenerOrigin: string | null;
};

export type GoogleAuthCookieRecord = {
  name: string;
  domain?: string;
  path?: string;
  secure?: boolean;
};

export type GoogleAuthResetStorage = (typeof GOOGLE_AUTH_RESET_STORAGES)[number];

export type GoogleAuthSessionLike = {
  cookies: {
    get(filter: Record<string, unknown>): Promise<GoogleAuthCookieRecord[]>;
    remove(url: string, name: string): Promise<void>;
  };
  clearStorageData(options: { origin: string; storages: GoogleAuthResetStorage[] }): Promise<void>;
};

function normalizeHost(host: string): string {
  return host.trim().toLowerCase().replace(/\.$/, '');
}

function isGoogleOwnedHost(host: string): boolean {
  const normalized = normalizeHost(host);
  return (
    normalized === 'google.com' ||
    normalized.endsWith('.google.com') ||
    normalized === 'youtube.com' ||
    normalized.endsWith('.youtube.com')
  );
}

function parseSafeHttpsUrl(value: string | null | undefined): URL | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > MAX_RECOVERY_URL_LENGTH || /[\u0000-\u001f\u007f]/.test(trimmed)) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:' || parsed.username || parsed.password || !parsed.hostname) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function isGoogleSigninRejectedUrl(value: string): boolean {
  if (typeof value !== 'string') return false;
  try {
    const parsed = new URL(value);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return false;
    return normalizeHost(parsed.hostname) === 'accounts.google.com' && GOOGLE_REJECTED_PATH.test(parsed.pathname);
  } catch {
    return false;
  }
}

export function isAllowedGoogleContinueUrl(value: string | null | undefined): boolean {
  const parsed = parseSafeHttpsUrl(value);
  if (!parsed) return false;
  if (!isGoogleOwnedHost(parsed.hostname)) return false;
  if (isGoogleSigninRejectedUrl(parsed.toString())) return false;
  return true;
}

export function validateExternalAuthRecoveryUrl(
  value: string | null | undefined,
  options: { trustedOpenerOrigin?: string | null } = {},
): string | null {
  const parsed = parseSafeHttpsUrl(value);
  if (!parsed) return null;
  if (isGoogleSigninRejectedUrl(parsed.toString())) return null;
  if (isGoogleOwnedHost(parsed.hostname)) return parsed.toString();
  if (options.trustedOpenerOrigin) {
    const opener = parseSafeHttpsUrl(options.trustedOpenerOrigin);
    if (opener && parsed.origin === opener.origin) return parsed.toString();
  }
  return null;
}

export function resolveGoogleAuthRecoveryTargets(input: {
  rejectedUrl: string;
  lastPreRejectedUrl?: string | null;
  openerUrl?: string | null;
}): GoogleAuthRecoveryTarget {
  let retryUrl = GOOGLE_SIGNIN_FALLBACK_URL;

  const previous = parseSafeHttpsUrl(input.lastPreRejectedUrl);
  if (previous && normalizeHost(previous.hostname) === 'accounts.google.com' && !isGoogleSigninRejectedUrl(previous.toString())) {
    retryUrl = previous.toString();
  } else {
    try {
      const rejected = new URL(input.rejectedUrl);
      const continueParam = rejected.searchParams.get('continue');
      if (continueParam && isAllowedGoogleContinueUrl(continueParam)) {
        const serviceLogin = new URL(GOOGLE_SIGNIN_FALLBACK_URL);
        serviceLogin.searchParams.set('continue', continueParam);
        retryUrl = serviceLogin.toString();
      }
    } catch { /* fall back to GOOGLE_SIGNIN_FALLBACK_URL */ }
  }

  let trustedOpenerOrigin: string | null = null;
  let externalUrl = validateExternalAuthRecoveryUrl(retryUrl) ?? GOOGLE_SIGNIN_FALLBACK_URL;
  const opener = parseSafeHttpsUrl(input.openerUrl);
  if (opener && !isGoogleOwnedHost(opener.hostname)) {
    trustedOpenerOrigin = opener.origin;
    const validatedOpener = validateExternalAuthRecoveryUrl(opener.toString(), { trustedOpenerOrigin });
    if (validatedOpener) externalUrl = validatedOpener;
  }

  return { retryUrl, externalUrl, trustedOpenerOrigin };
}

export function isGoogleAuthCookieDomain(domain: string | undefined): boolean {
  if (!domain) return false;
  return GOOGLE_AUTH_RESET_SITES.some((site) => cookieMatchesSiteForRemoval(domain, site));
}

export async function resetGoogleAuthCookiesAndStorage(
  sessions: readonly (GoogleAuthSessionLike | null | undefined)[],
): Promise<{ removedCookies: number; clearedOrigins: number }> {
  const uniqueSessions = [...new Set(sessions.filter((item): item is GoogleAuthSessionLike => Boolean(item)))];
  let removedCookies = 0;
  let clearedOrigins = 0;
  for (const currentSession of uniqueSessions) {
    try {
      const cookies = await currentSession.cookies.get({});
      await Promise.all(cookies.map(async (cookie) => {
        if (!isGoogleAuthCookieDomain(cookie.domain)) return;
        try {
          await currentSession.cookies.remove(cookieRemovalUrl(cookie), cookie.name);
          removedCookies += 1;
        } catch { /* ignore individual cookie errors */ }
      }));
    } catch { /* ignore cookie enumeration errors */ }
    for (const origin of GOOGLE_AUTH_RESET_ORIGINS) {
      try {
        await currentSession.clearStorageData({
          origin,
          storages: [...GOOGLE_AUTH_RESET_STORAGES],
        });
        clearedOrigins += 1;
      } catch { /* ignore storage cleanup errors */ }
    }
  }
  return { removedCookies, clearedOrigins };
}

export async function executeGoogleAuthRecoveryAction(input: {
  action: GoogleAuthRecoveryAction;
  target: GoogleAuthRecoveryTarget;
  resetSession: () => Promise<unknown>;
  navigateRetry: (url: string) => Promise<void>;
  openExternal: (url: string) => Promise<void>;
  closePopup?: () => void;
}): Promise<{ ok: boolean; url?: string }> {
  if (input.action === 'dismiss') return { ok: true };
  if (input.action === 'reset-retry') {
    const validatedRetry = validateExternalAuthRecoveryUrl(input.target.retryUrl);
    if (!validatedRetry) return { ok: false };
    await input.resetSession();
    await input.navigateRetry(validatedRetry);
    return { ok: true, url: validatedRetry };
  }
  const validatedExternal = validateExternalAuthRecoveryUrl(input.target.externalUrl, {
    trustedOpenerOrigin: input.target.trustedOpenerOrigin,
  });
  if (!validatedExternal) return { ok: false };
  await input.openExternal(validatedExternal);
  input.closePopup?.();
  return { ok: true, url: validatedExternal };
}
