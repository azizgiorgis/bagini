import test from 'node:test';
import assert from 'node:assert/strict';
import { bookmarkBarItems, bookmarkBarMode, bookmarkBarVisible, layoutBookmarkBar, resolveColorTheme, accentColor, ACCENT_COLORS, estimateBarItemWidth, BOOKMARK_BAR_FOLDER_NAME } from '../src/lib/bookmark-bar.ts';

const folders = [
  { id: 1, name: BOOKMARK_BAR_FOLDER_NAME, parentId: null, sortOrder: 0 },
  { id: 2, name: 'Araçlar', parentId: 1, sortOrder: 0 },
  { id: 3, name: 'Alt', parentId: 2, sortOrder: 0 },
  { id: 4, name: 'Diğer klasör', parentId: null, sortOrder: 1 },
];
const bookmarks = [
  { id: 10, title: 'Bir', url: 'https://a.example', folderId: 1, sortOrder: 0 },
  { id: 11, title: 'İki', url: 'https://b.example', folderId: 2, sortOrder: 0 },
  { id: 12, title: 'Üç', url: 'https://c.example', folderId: 3, sortOrder: 0 },
  { id: 13, title: 'Dört', url: 'https://d.example', folderId: 4, sortOrder: 0 },
  { id: 14, title: 'Beş', url: 'https://e.example', folderId: null, sortOrder: 0 },
];

test('bookmark bar items come from the bookmarks bar folder subtree', () => {
  const items = bookmarkBarItems(folders, bookmarks);
  assert.deepEqual(items.map((item) => item.kind), ['folder', 'bookmark', 'other']);
  const folder = items[0];
  assert.equal(folder.kind, 'folder');
  if (folder.kind === 'folder') {
    assert.equal(folder.leaves.length, 2);
    assert.deepEqual(folder.leaves.map((leaf) => leaf.id), [11, 12]);
  }
  const other = items[2];
  assert.equal(other.kind, 'other');
  if (other.kind === 'other') assert.deepEqual(other.leaves.map((leaf) => leaf.id), [14]);
});

test('missing bookmarks bar folder yields only the other-bookmarks entry', () => {
  const items = bookmarkBarItems([{ id: 4, name: 'X', parentId: null, sortOrder: 0 }], bookmarks);
  assert.deepEqual(items.map((item) => item.kind), ['other']);
});

test('bar visibility modes', () => {
  assert.equal(bookmarkBarMode('bogus'), 'always');
  assert.equal(bookmarkBarMode('newtab'), 'newtab');
  assert.equal(bookmarkBarVisible('always', false), true);
  assert.equal(bookmarkBarVisible('never', true), false);
  assert.equal(bookmarkBarVisible('newtab', true), true);
  assert.equal(bookmarkBarVisible('newtab', false), false);
});

test('theme resolution', () => {
  assert.equal(resolveColorTheme('light', true), 'light');
  assert.equal(resolveColorTheme('dark', false), 'dark');
  assert.equal(resolveColorTheme('system', true), 'dark');
  assert.equal(resolveColorTheme('system', false), 'light');
  assert.equal(resolveColorTheme(undefined, true), 'dark');
});

test('accent color validation and presets', () => {
  assert.equal(accentColor('#abcdef'), '#abcdef');
  assert.equal(accentColor('red'), ACCENT_COLORS[0]);
  assert.equal(accentColor(undefined), ACCENT_COLORS[0]);
  assert.ok(ACCENT_COLORS.length >= 6 && ACCENT_COLORS.length <= 8);
});

test('bar layout splits visible and overflow items', () => {
  const items = ['a', 'b', 'c', 'd'];
  const widths = [50, 50, 50, 50];
  const all = layoutBookmarkBar(items, widths, 400, 30);
  assert.deepEqual(all.visible, items);
  assert.deepEqual(all.overflow, []);
  const split = layoutBookmarkBar(items, widths, 160, 30);
  assert.deepEqual(split.visible, ['a', 'b']);
  assert.deepEqual(split.overflow, ['c', 'd']);
  const tight = layoutBookmarkBar(items, widths, 105, 30);
  assert.deepEqual(tight.visible, ['a']);
  assert.deepEqual(tight.overflow, ['b', 'c', 'd']);
  const single = layoutBookmarkBar(['x'], [500], 100, 30);
  assert.deepEqual(single.visible, ['x']);
});

test('estimated item width truncates long titles', () => {
  assert.ok(estimateBarItemWidth('x'.repeat(200), 'bookmark') <= 220);
  assert.ok(estimateBarItemWidth('Kısa', 'bookmark') < estimateBarItemWidth('x'.repeat(100), 'bookmark'));
});
