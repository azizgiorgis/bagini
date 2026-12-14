import { isIP } from 'node:net';
import { domainToASCII } from 'node:url';

export type PasswordDomainMatch = 'exact' | 'related' | 'none';

export type PublicSuffixRules = { exact: Set<string>; wildcard: Set<string>; exception: Set<string> };

export function parsePublicSuffixList(source: string): PublicSuffixRules {
  const exact = new Set<string>();
  const wildcard = new Set<string>();
  const exception = new Set<string>();
  for (const rawLine of source.split(/\r?\n/)) {
    const rawRule = rawLine.trim().toLowerCase();
    if (!rawRule || rawRule.startsWith('//')) continue;
    if (rawRule.startsWith('!')) {
      const normalized = domainToASCII(rawRule.slice(1));
      if (normalized) exception.add(normalized);
    } else if (rawRule.startsWith('*.')) {
      const normalized = domainToASCII(rawRule.slice(2));
      if (normalized) wildcard.add(normalized);
    } else {
      const normalized = domainToASCII(rawRule);
      if (normalized) exact.add(normalized);
    }
  }
  return { exact, wildcard, exception };
}

export function registrableDomain(hostname: string, rules: PublicSuffixRules): string | null {
  const asciiHost = domainToASCII(hostname.trim().replace(/\.$/, '').toLowerCase());
  if (!asciiHost || isIP(asciiHost)) return null;
  const labels = asciiHost.split('.');
  if (labels.length < 2) return null;

  let publicSuffixLength = 1; // PSL's implicit `*` rule.
  for (let start = 0; start < labels.length; start++) {
    const suffix = labels.slice(start).join('.');
    if (rules.exception.has(suffix)) {
      publicSuffixLength = labels.length - start - 1;
      break;
    }
    if (rules.exact.has(suffix)) publicSuffixLength = Math.max(publicSuffixLength, labels.length - start);
    if (start + 1 < labels.length && rules.wildcard.has(labels.slice(start + 1).join('.'))) {
      publicSuffixLength = Math.max(publicSuffixLength, labels.length - start);
    }
  }
  if (labels.length <= publicSuffixLength) return null;
  return labels.slice(-(publicSuffixLength + 1)).join('.');
}

export function passwordDomainMatch(
  pageOrigin: string,
  savedUrl: string,
  rules: PublicSuffixRules,
): PasswordDomainMatch {
  let page: URL;
  let saved: URL;
  try {
    page = new URL(pageOrigin);
    saved = new URL(savedUrl);
  } catch { return 'none'; }
  if (page.protocol !== 'https:' || saved.protocol !== 'https:' || page.username || page.password || saved.username || saved.password) return 'none';
  if (page.origin === saved.origin) return 'exact';
  const pageDomain = registrableDomain(page.hostname, rules);
  const savedDomain = registrableDomain(saved.hostname, rules);
  return pageDomain && pageDomain === savedDomain ? 'related' : 'none';
}
