import test from 'node:test';
import assert from 'node:assert/strict';
import { contentTopOffset, tabViewBounds } from '../electron/tab-bounds.ts';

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
