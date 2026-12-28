import test from 'node:test';
import assert from 'node:assert/strict';
import { addressSuggestionsViewBounds, contentTopOffset, findBarViewBounds, tabViewBounds } from '../electron/tab-bounds.ts';

test('contentTopOffset uses the larger of toolbar and panel height', () => {
  assert.equal(contentTopOffset(90, 90), 90);
  assert.equal(contentTopOffset(122, 90), 122);
  assert.equal(contentTopOffset(90, 200), 200);
});

test('tabViewBounds places the view below the toolbar', () => {
  assert.deepEqual(tabViewBounds({ width: 1000, height: 800, top: 122, fullscreen: false }), { x: 0, y: 122, width: 1000, height: 678 });
});

test('tabViewBounds covers the full window in fullscreen', () => {
  assert.deepEqual(tabViewBounds({ width: 1000, height: 800, top: 122, fullscreen: true }), { x: 0, y: 0, width: 1000, height: 800 });
});

test('tabViewBounds clamps degenerate sizes', () => {
  assert.deepEqual(tabViewBounds({ width: 0, height: 50, top: 90, fullscreen: false }), { x: 0, y: 90, width: 1, height: 1 });
});

test('addressSuggestionsViewBounds anchors directly below the address bar in window-local coordinates', () => {
  assert.deepEqual(
    addressSuggestionsViewBounds({
      contentWidth: 1280,
      contentHeight: 760,
      anchor: { left: 132.4, bottom: 84.2, width: 930.6 },
      measuredHeight: 100,
    }),
    { x: 132, y: 88, width: 931, height: 100 },
  );
});

test('addressSuggestionsViewBounds clamps height to maxHeight and available window space without shifting upward', () => {
  assert.deepEqual(
    addressSuggestionsViewBounds({
      contentWidth: 1280,
      contentHeight: 760,
      anchor: { left: 130, bottom: 84, width: 900 },
      measuredHeight: 600,
    }),
    { x: 130, y: 88, width: 900, height: 430 },
  );
  assert.deepEqual(
    addressSuggestionsViewBounds({
      contentWidth: 800,
      contentHeight: 260,
      anchor: { left: 130, bottom: 84, width: 900 },
      measuredHeight: 300,
    }),
    { x: 130, y: 88, width: 670, height: 164 },
  );
  assert.equal(
    addressSuggestionsViewBounds({ contentWidth: 800, contentHeight: 600, anchor: { left: 100, bottom: 80, width: 400 }, measuredHeight: 0 }),
    null,
  );
});

test('findBarViewBounds anchors top-right below toolbar inside the window', () => {
  assert.deepEqual(
    findBarViewBounds({ contentWidth: 1280, contentHeight: 760, toolbarHeight: 90 }),
    { x: 786, y: 98, width: 480, height: 62 },
  );
  assert.deepEqual(
    findBarViewBounds({ contentWidth: 400, contentHeight: 200, toolbarHeight: 90 }),
    { x: 10, y: 98, width: 376, height: 62 },
  );
});
