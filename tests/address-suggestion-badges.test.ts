import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

type Badge = { kind: string; colorKey: string; iconPath: string; favicon: string | null };
type BadgeApi = {
  badgeKind: (source: string) => string;
  badgeFor: (item: { source: string; favicon?: unknown }, failed?: Set<string>) => Badge;
};

const html = readFileSync(new URL('../electron/suggestions.html', import.meta.url), 'utf8');
const logic = html.match(/\/\* badge-logic:start \*\/([\s\S]*?)\/\* badge-logic:end \*\//)?.[1];
assert.ok(logic, 'suggestions.html must keep the badge logic block');
const { badgeKind, badgeFor } = new Function(`${logic}; return { badgeKind, badgeFor };`)() as BadgeApi;
const png = 'data:image/png;base64,iVBORw0KGgo=';

test('row source maps to badge kind and color key', () => {
  const expected: Record<string, string> = { history: 'history', bookmark: 'bookmark', search: 'search', 'search-suggestion': 'search', direct: 'url' };
  for (const [source, kind] of Object.entries(expected)) {
    assert.equal(badgeKind(source), kind);
    const badge = badgeFor({ source });
    assert.equal(badge.kind, kind);
    assert.equal(badge.colorKey, kind);
    assert.match(badge.iconPath, /^M/);
  }
  assert.equal(badgeKind('unknown'), 'search');
});

test('every badge kind has a CSS color pair for both themes', () => {
  for (const kind of ['history', 'bookmark', 'search', 'url']) {
    assert.equal(html.match(new RegExp(`--sg-badge-${kind}-bg:`, 'g'))?.length, 2);
    assert.equal(html.match(new RegExp(`--sg-badge-${kind}-fg:`, 'g'))?.length, 2);
  }
});

test('local favicon replaces the badge only for history and bookmark rows', () => {
  assert.equal(badgeFor({ source: 'history', favicon: png }).favicon, png);
  assert.equal(badgeFor({ source: 'bookmark', favicon: png }).favicon, png);
  assert.equal(badgeFor({ source: 'search', favicon: png }).favicon, null);
  assert.equal(badgeFor({ source: 'direct', favicon: png }).favicon, null);
});

test('missing, remote or failed favicons fall back to the type badge', () => {
  assert.equal(badgeFor({ source: 'history' }).favicon, null);
  assert.equal(badgeFor({ source: 'history', favicon: '' }).favicon, null);
  assert.equal(badgeFor({ source: 'history', favicon: 'https://example.com/favicon.ico' }).favicon, null);
  assert.equal(badgeFor({ source: 'bookmark', favicon: 42 }).favicon, null);
  assert.equal(badgeFor({ source: 'bookmark', favicon: png }, new Set([png])).favicon, null);
  assert.equal(badgeFor({ source: 'bookmark', favicon: png }, new Set([png])).kind, 'bookmark');
});

test('popup CSP allows only local data images and no network targets', () => {
  const csp = html.match(/Content-Security-Policy" content="([^"]+)"/)?.[1] ?? '';
  assert.match(csp, /img-src data:;/);
  assert.match(csp, /connect-src 'none'/);
  assert.doesNotMatch(csp, /img-src[^;]*(https?:|\*)/);
});
