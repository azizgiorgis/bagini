import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { ClosedTabStack, MAX_CLOSED_STACK, sanitizeNavigationStack } from '../electron/closed-tabs.ts';
import { groupHistoryByDate, groupHistoryByDomain, historyDomain, parseHistoryTimestamp } from '../electron/history-grouping.ts';
import { nonAuthWindowOpenTarget } from '../electron/auth-popup.ts';
import { LocalDatabase } from '../electron/database.ts';

test('nonAuthWindowOpenTarget distinguishes full new windows from tabs', () => {
  assert.equal(nonAuthWindowOpenTarget('new-window', ''), 'new-window');
  assert.equal(nonAuthWindowOpenTarget('new-window', '   '), 'new-window');
  assert.equal(nonAuthWindowOpenTarget('new-window', 'width=500,height=600'), 'tab');
  assert.equal(nonAuthWindowOpenTarget('foreground-tab', ''), 'tab');
  assert.equal(nonAuthWindowOpenTarget('background-tab', ''), 'tab');
  assert.equal(nonAuthWindowOpenTarget('save-to-disk', ''), 'ignore');
  assert.equal(nonAuthWindowOpenTarget('other', ''), 'ignore');
});

test('sanitizeNavigationStack preserves web back/forward stack and active index while dropping invalid entries', () => {
  const snapshot = sanitizeNavigationStack(
    [
      { url: 'about:blank', title: 'Blank' },
      { url: 'https://example.org/1', title: 'One' },
      { url: 'file:///tmp/network-error.html', title: 'Error' },
      { url: 'https://example.org/2', title: 'Two' },
      { url: 'https://example.org/3', title: 'Three' },
    ],
    3,
    'https://example.org/2',
    'Two',
  );
  assert.deepEqual(snapshot, {
    url: 'https://example.org/2',
    title: 'Two',
    entries: [
      { url: 'https://example.org/1', title: 'One' },
      { url: 'https://example.org/2', title: 'Two' },
      { url: 'https://example.org/3', title: 'Three' },
    ],
    index: 1,
  });

  // Bare new tab should not be added to the closed stack.
  assert.equal(sanitizeNavigationStack([{ url: 'bagini://newtab', title: 'Yeni sekme' }], 0, 'bagini://newtab', 'Yeni sekme'), null);
  assert.equal(sanitizeNavigationStack([], 0, 'about:blank', ''), null);

  // Restorable internal pages like bagini://history keep single-URL restore cleanly.
  const internal = sanitizeNavigationStack([], 0, 'bagini://history', 'Geçmiş');
  assert.deepEqual(internal, {
    url: 'bagini://history',
    title: 'Geçmiş',
    entries: [],
    index: 0,
  });
});

test('ClosedTabStack supports LIFO tab/window restore, respects limit, and clears cleanly', () => {
  const stack = new ClosedTabStack(3);
  assert.equal(stack.size, 0);
  stack.pushTab(null);
  assert.equal(stack.size, 0);

  const tabA = sanitizeNavigationStack([], 0, 'https://a.example/', 'A')!;
  const tabB = sanitizeNavigationStack([], 0, 'https://b.example/', 'B')!;
  const tabC = sanitizeNavigationStack([], 0, 'https://c.example/', 'C')!;
  const tabD = sanitizeNavigationStack([], 0, 'https://d.example/', 'D')!;

  stack.pushTab(tabA);
  stack.pushWindow([tabB, tabC], 1);
  stack.pushTab(tabD);
  assert.equal(stack.size, 3);

  // Adding 4th entry evicts oldest (tabA).
  const tabE = sanitizeNavigationStack([], 0, 'https://e.example/', 'E')!;
  stack.pushTab(tabE);
  assert.equal(stack.size, 3);
  assert.equal(stack.pop()?.kind, 'tab');
  assert.equal(stack.pop()?.tabs[0].url, 'https://d.example/');
  const win = stack.pop();
  assert.equal(win?.kind, 'window');
  assert.equal(win?.kind === 'window' ? win.activeIndex : -1, 1);
  assert.equal(win?.tabs.length, 2);
  assert.equal(stack.pop(), null);

  const defaultStack = new ClosedTabStack();
  for (let i = 0; i < MAX_CLOSED_STACK + 5; i += 1) {
    defaultStack.pushTab(sanitizeNavigationStack([], 0, `https://s${i}.example/`, `S${i}`));
  }
  assert.equal(defaultStack.size, MAX_CLOSED_STACK);
  defaultStack.clear();
  assert.equal(defaultStack.size, 0);
});

test('groupHistoryByDate and groupHistoryByDomain bucket entries cleanly in TR and EN', () => {
  const now = new Date('2026-12-24T12:00:00Z');
  const rows = [
    { id: 4, title: 'Today A', url: 'https://www.example.org/a', visitedAt: '2026-12-24 10:30:00' },
    { id: 3, title: 'Today B', url: 'https://github.com/azizgiorgis/bagini', visitedAt: '2026-12-24 09:00:00' },
    { id: 2, title: 'Yesterday A', url: 'https://example.org/b', visitedAt: '2026-12-23 15:00:00' },
    { id: 1, title: 'Older', url: 'https://news.ycombinator.com/', visitedAt: '2026-12-20 08:00:00' },
  ];

  assert.equal(historyDomain('https://www.example.org/a'), 'example.org');
  assert.equal(parseHistoryTimestamp('2026-12-24 10:30:00').toISOString(), '2026-12-24T10:30:00.000Z');

  const trGroups = groupHistoryByDate(rows, now, 'tr');
  assert.deepEqual(trGroups.map((g) => [g.label, g.items.length]), [
    ['Bugün', 2],
    ['Dün', 1],
    [trGroups[2].label, 1],
  ]);
  assert.equal(trGroups[2].label.includes('2026'), true);

  const enGroups = groupHistoryByDate(rows, now, 'en');
  assert.equal(enGroups[0].label, 'Today');
  assert.equal(enGroups[1].label, 'Yesterday');

  const domainGroups = groupHistoryByDomain(rows);
  assert.deepEqual(domainGroups.map((g) => [g.domain, g.items.length]), [
    ['example.org', 2],
    ['github.com', 1],
    ['news.ycombinator.com', 1],
  ]);
});

test('LocalDatabase.removeHistoryEntries deletes selected valid IDs in one batch without touching others', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'bagin-hist-batch-'));
  const db = new LocalDatabase(dir);
  try {
    const id1 = db.recordVisit('One', 'https://one.example/', true)!;
    const id2 = db.recordVisit('Two', 'https://two.example/', true)!;
    const id3 = db.recordVisit('Three', 'https://three.example/', true)!;
    assert.equal(db.removeHistoryEntries([id1, id3, id3, -5, Number.NaN]), 2);
    const remaining = db.history();
    assert.deepEqual(remaining.map((r) => r.id), [id2]);
  } finally {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('CSS and Icon assets enforce truly passive disabled nav buttons and distinct AdBlock shield states', () => {
  const css = readFileSync(path.resolve('src/styles.css'), 'utf8');
  assert.equal(css.includes('.icon-button:not(:disabled):hover'), true);
  assert.equal(css.includes('.icon-button:hover,'), false);
  assert.equal(/\.icon-button:disabled\s*\{[^}]*color:\s*#fff/i.test(css), false);
  assert.equal(css.includes('.adblock-button.is-active'), true);
  assert.equal(css.includes('.adblock-button.is-inactive'), true);

  const iconSrc = readFileSync(path.resolve('src/components/Icon.tsx'), 'utf8');
  assert.equal(iconSrc.includes("'shield-active'"), true);
  assert.equal(iconSrc.includes("'shield-off'"), true);

  const historyHtml = readFileSync(path.resolve('electron/history.html'), 'utf8');
  assert.equal(historyHtml.includes('innerHTML'), false);
  assert.equal(historyHtml.includes('id="entries"'), true);
});
