export const DEFAULT_WEBAUTHN_ENABLED = false;

export function isPublicKeyCredentialRequest(options: unknown): boolean {
  return Boolean(
    options &&
    typeof options === 'object' &&
    'publicKey' in options &&
    (options as { publicKey?: unknown }).publicKey != null,
  );
}

export function shouldBlockWebAuthnRequest(enabled: boolean, options: unknown): boolean {
  return !enabled && isPublicKeyCredentialRequest(options);
}

export const WEBAUTHN_BLOCKED_PERMISSIONS_POLICY_DIRECTIVES = [
  'publickey-credentials-get=()',
  'publickey-credentials-create=()',
] as const;

export function applyWebAuthnPermissionsPolicy(
  responseHeaders?: Record<string, string[]>,
): Record<string, string[]> {
  const updated: Record<string, string[]> = { ...(responseHeaders ?? {}) };
  let headerKey: string | null = null;
  const directives: string[] = [];
  for (const key of Object.keys(updated)) {
    if (key.toLowerCase() !== 'permissions-policy') continue;
    if (!headerKey) headerKey = key;
    const rawValues = Array.isArray(updated[key]) ? updated[key] : [String(updated[key])];
    for (const rawValue of rawValues) {
      for (const part of String(rawValue).split(',')) {
        const trimmed = part.trim();
        if (!trimmed) continue;
        const name = trimmed.split('=')[0]?.trim().toLowerCase();
        if (name === 'publickey-credentials-get' || name === 'publickey-credentials-create') continue;
        directives.push(trimmed);
      }
    }
    delete updated[key];
  }
  directives.push(...WEBAUTHN_BLOCKED_PERMISSIONS_POLICY_DIRECTIVES);
  updated[headerKey ?? 'Permissions-Policy'] = [directives.join(', ')];
  return updated;
}

export function shouldApplyGoogleAuthWebAuthnPolicy(input: {
  webauthnEnabled: boolean;
  isGoogleAuthUrl: boolean;
  resourceType: string;
}): boolean {
  return (
    !input.webauthnEnabled &&
    input.isGoogleAuthUrl &&
    (input.resourceType === 'mainFrame' || input.resourceType === 'subFrame')
  );
}
