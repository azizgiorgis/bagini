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
