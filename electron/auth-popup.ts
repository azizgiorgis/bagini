export const GENERAL_POPUP_GESTURE_MS = 1500;
export const AUTH_POPUP_GESTURE_MS = 5000;

export type AuthPopupPhase = 'open' | 'navigate';
export type AuthPopupDimensions = { width: number; height: number };
export type AuthPopupDiagnosticReason =
  | 'disposition-not-new-window'
  | 'missing-popup-features'
  | 'no-user-gesture'
  | 'url-not-allowed'
  | 'opener-destroyed';

export type WindowOpenClassificationInput = {
  url: string;
  openerHost: string;
  disposition: string;
  features: string;
  gestureAgeMs: number;
  popupsAllowed: boolean;
};

export type WindowOpenClassification =
  | {
      decision: 'allow-auth-popup';
      dimensions: AuthPopupDimensions;
      generalUserGesture: boolean;
      authUserGesture: boolean;
      diagnosticReason: null;
    }
  | {
      decision: 'fallback';
      dimensions: null;
      generalUserGesture: boolean;
      authUserGesture: boolean;
      diagnosticReason: AuthPopupDiagnosticReason | null;
    };

const COMPOUND_PUBLIC_SUFFIXES = new Set([
  'co.uk', 'org.uk', 'ac.uk', 'com.au', 'net.au', 'org.au', 'co.jp',
  'com.br', 'com.tr', 'org.tr', 'net.tr', 'gov.tr', 'co.nz', 'co.in', 'com.cn',
]);

const SHARED_MULTI_TENANT_SUFFIXES = new Set([
  'firebaseapp.com', 'web.app', 'github.io', 'appspot.com', 'netlify.app',
  'vercel.app', 'pages.dev', 'herokuapp.com', 'azurewebsites.net',
  'cloudfront.net', 'amazonaws.com',
]);

const OAUTH_PATH_PATTERN = /(?:^|\/)(?:__\/auth\/|oauth2?|oidc|sso|auth|authenticate|login|log-in|signin|sign-in|callback|google)(?:\/|$|[._-])/i;
const OAUTH_QUERY_KEYS = ['client_id', 'redirect_uri', 'response_type', 'oauth_token', 'id_token', 'code_challenge'] as const;

export function normalizeAuthHost(host: string): string {
  return host.trim().toLowerCase().replace(/\.$/, '');
}

export function isGoogleAuthHost(host: string): boolean {
  const normalized = normalizeAuthHost(host);
  return normalized === 'accounts.google.com' || normalized === 'google.com' || normalized.endsWith('.google.com');
}

export function isFirebaseAuthHost(host: string): boolean {
  const normalized = normalizeAuthHost(host);
  return normalized === 'firebaseapp.com' || normalized.endsWith('.firebaseapp.com') || normalized === 'web.app' || normalized.endsWith('.web.app');
}

function isIpLiteral(host: string): boolean {
  return /^\d+(?:\.\d+){3}$/.test(host) || host.includes(':') || host.startsWith('[');
}

function registrableSiteKey(host: string): string | null {
  const normalized = normalizeAuthHost(host);
  if (!normalized || isIpLiteral(normalized)) return null;
  const labels = normalized.split('.').filter(Boolean);
  if (labels.length < 2) return null;
  const suffix = labels.slice(-2).join('.');
  const needed = COMPOUND_PUBLIC_SUFFIXES.has(suffix) ? 3 : 2;
  if (labels.length < needed) return null;
  return labels.slice(-needed).join('.');
}

export function isSameOpenerSite(targetHost: string, openerHost: string): boolean {
  const target = normalizeAuthHost(targetHost);
  const opener = normalizeAuthHost(openerHost);
  if (!target || !opener || target === 'invalid.local' || opener === 'invalid.local') return false;
  if (target === opener) return true;
  const targetSite = registrableSiteKey(target);
  const openerSite = registrableSiteKey(opener);
  if (!targetSite || !openerSite || targetSite !== openerSite) return false;
  return !SHARED_MULTI_TENANT_SUFFIXES.has(targetSite);
}

export function isLikelyOAuthUrl(url: URL): boolean {
  if (OAUTH_PATH_PATTERN.test(url.pathname)) return true;
  for (const key of OAUTH_QUERY_KEYS) {
    if (url.searchParams.has(key)) return true;
  }
  if (url.searchParams.has('code') && url.searchParams.has('state')) return true;
  if (url.searchParams.has('provider') && url.searchParams.has('state')) return true;
  return false;
}

export function authPopupAllowed(value: string, openerHost: string, phase: AuthPopupPhase = 'open'): boolean {
  if (value === '' || value === 'about:blank') return true;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return false;
  }
  if (url.protocol !== 'https:') return false;
  const host = normalizeAuthHost(url.hostname);
  if (!host) return false;
  if (isGoogleAuthHost(host)) return true;
  if (url.pathname.startsWith('/__/auth/handler') && (host === normalizeAuthHost(openerHost) || isFirebaseAuthHost(host))) {
    return true;
  }
  if (isSameOpenerSite(host, openerHost)) {
    return phase === 'navigate' ? true : isLikelyOAuthUrl(url);
  }
  return false;
}

export function parseAuthPopupFeatures(features: string): AuthPopupDimensions | null {
  const widthMatch = /(?:^|[;,\s])(?:inner)?width\s*=\s*(\d+(?:\.\d+)?)(?:px)?(?=$|[;,\s])/i.exec(features);
  const heightMatch = /(?:^|[;,\s])(?:inner)?height\s*=\s*(\d+(?:\.\d+)?)(?:px)?(?=$|[;,\s])/i.exec(features);
  if (widthMatch && heightMatch) {
    const requestedWidth = Math.round(Number(widthMatch[1]));
    const requestedHeight = Math.round(Number(heightMatch[1]));
    if (
      !Number.isSafeInteger(requestedWidth) ||
      !Number.isSafeInteger(requestedHeight) ||
      requestedWidth < 1 ||
      requestedHeight < 1 ||
      requestedWidth > 10_000 ||
      requestedHeight > 10_000
    ) {
      return null;
    }
    return {
      width: Math.max(500, requestedWidth),
      height: Math.max(600, requestedHeight),
    };
  }
  const popupMatch = /(?:^|[;,\s])popup(?:\s*=\s*([^;,\s]+))?(?=$|[;,\s])/i.exec(features);
  if (popupMatch) {
    const flag = popupMatch[1];
    if (flag === undefined || /^(?:1|yes|true)$/i.test(flag)) {
      return { width: 520, height: 640 };
    }
  }
  return null;
}

export function classifyWindowOpenForAuthPopup(input: WindowOpenClassificationInput): WindowOpenClassification {
  const dimensions = input.disposition === 'new-window' ? parseAuthPopupFeatures(input.features) : null;
  const authTarget = authPopupAllowed(input.url, input.openerHost, 'open');
  const generalUserGesture = input.gestureAgeMs >= 0 && input.gestureAgeMs <= GENERAL_POPUP_GESTURE_MS;
  const authUserGesture = input.gestureAgeMs >= 0 && input.gestureAgeMs <= AUTH_POPUP_GESTURE_MS;

  if (dimensions && authTarget && (authUserGesture || input.popupsAllowed)) {
    return {
      decision: 'allow-auth-popup',
      dimensions,
      generalUserGesture,
      authUserGesture,
      diagnosticReason: null,
    };
  }

  let diagnosticReason: AuthPopupDiagnosticReason | null = null;
  if (authTarget) {
    if (input.disposition !== 'new-window') diagnosticReason = 'disposition-not-new-window';
    else if (!dimensions) diagnosticReason = 'missing-popup-features';
    else if (!authUserGesture && !input.popupsAllowed) diagnosticReason = 'no-user-gesture';
  } else if (input.disposition === 'new-window') {
    if (!dimensions) diagnosticReason = 'missing-popup-features';
    else if (!authUserGesture && !input.popupsAllowed) diagnosticReason = 'no-user-gesture';
    else diagnosticReason = 'url-not-allowed';
  } else if (!generalUserGesture && !input.popupsAllowed) {
    diagnosticReason = 'no-user-gesture';
  }

  return {
    decision: 'fallback',
    dimensions: null,
    generalUserGesture,
    authUserGesture,
    diagnosticReason,
  };
}

export function nonAuthWindowOpenTarget(disposition: string, features: string): 'new-window' | 'tab' | 'ignore' {
  if (disposition === 'new-window' && !features.trim()) return 'new-window';
  if (disposition === 'foreground-tab' || disposition === 'background-tab' || disposition === 'new-window') return 'tab';
  return 'ignore';
}

export function sanitizeUrlForDiagnostic(value: string): { target: string; host: string } {
  if (value === '' || value === 'about:blank') {
    return { target: 'about:blank', host: 'about:blank' };
  }
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return { target: 'invalid-url', host: 'invalid' };
  }
  if (url.protocol === 'http:' || url.protocol === 'https:') {
    return {
      target: `${url.origin}${url.pathname}`.slice(0, 160),
      host: normalizeAuthHost(url.hostname),
    };
  }
  return {
    target: `${url.protocol}//`,
    host: url.protocol.replace(/:$/, ''),
  };
}
