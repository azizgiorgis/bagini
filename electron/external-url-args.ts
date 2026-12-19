/** Schemes that must never leave the browser or trigger an external-app prompt. */
const silentExternalSchemes = new Set([
  'javascript:',
  'data:',
  'file:',
  'vbscript:',
  'about:',
  'blob:',
  'filesystem:',
  'chrome:',
  'chrome-extension:',
  'chrome-error:',
  'devtools:',
  'edge:',
  'view-source:',
  'bagini:',
]);

/** Return the external protocol when `value` is a navigable non-web URL worth prompting for. */
export function externalSchemeFromUrl(value: string): string | null {
  try {
    const url = new URL(value);
    if (url.protocol === 'http:' || url.protocol === 'https:') return null;
    return silentExternalSchemes.has(url.protocol) ? null : url.protocol;
  } catch {
    return null;
  }
}

/** Extract http/https URLs from OS-provided argv, in order and without duplicates. */
export function webUrlsFromArgs(args: string[]): string[] {
  const results: string[] = [];
  const seen = new Set<string>();
  for (const value of args) {
    try {
      const url = new URL(value);
      if (url.protocol !== 'http:' && url.protocol !== 'https:') continue;
      const normalized = url.toString();
      if (!seen.has(normalized)) {
        seen.add(normalized);
        results.push(normalized);
      }
    } catch {
      // Not a URL (flag, file path, executable name, etc.).
    }
  }
  return results;
}
