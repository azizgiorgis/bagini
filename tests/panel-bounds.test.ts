import test from 'node:test';
import assert from 'node:assert/strict';
import { barMenuSize, panelAnchorPosition, panelResizeBounds } from '../electron/panel-bounds.ts';

const workArea = { x: 0, y: 0, width: 1280, height: 766 };

test('panelAnchorPosition right-aligns the panel to the anchor and clamps to work area', () => {
  assert.deepEqual(
    panelAnchorPosition({ mainBounds: { x: 50, y: 0 }, workArea, anchor: { left: 8, bottom: 116.5, width: 300 }, panelWidth: 300, panelHeight: 50 }),
    { x: 58, y: 121 },
  );
  // Anchor near the right edge: panel right edge stays at anchor.left + anchor.width.
  assert.deepEqual(
    panelAnchorPosition({ mainBounds: { x: 0, y: 0 }, workArea, anchor: { left: 1100, bottom: 100, width: 300 }, panelWidth: 300, panelHeight: 50 }),
    { x: 980, y: 104 },
  );
});

test('panelResizeBounds keeps the left edge for dropdown/context panels', () => {
  const guide = { left: 58, top: 121, right: 358, bottom: 171, place: 'below' as const };
  assert.deepEqual(
    panelResizeBounds({ guide, workArea, width: 340, height: 180, edge: 'left' }),
    { x: 58, y: 121, width: 340, height: 180 },
  );
});

test('panelResizeBounds keeps the right edge for the overflow menu', () => {
  const guide = { left: 915, top: 121, right: 1215, bottom: 313, place: 'below' as const };
  assert.deepEqual(
    panelResizeBounds({ guide, workArea, width: 394, height: 191, edge: 'right' }),
    { x: 821, y: 121, width: 394, height: 191 },
  );
});

test('panelResizeBounds anchors the bottom edge for menus opening upward', () => {
  const guide = { left: 100, top: 50, right: 400, bottom: 400, place: 'above' as const };
  assert.deepEqual(
    panelResizeBounds({ guide, workArea, width: 300, height: 180, edge: 'left' }),
    { x: 100, y: 220, width: 300, height: 180 },
  );
  // When the measured menu is taller than the space above, the bottom edge still wins and y clamps to the work area top.
  const tall = panelResizeBounds({ guide, workArea, width: 300, height: 500, edge: 'left' });
  assert.equal(tall.y, 0);
  assert.equal(tall.y + tall.height <= workArea.height, true);
});

test('panelResizeBounds clamps inside the work area', () => {
  const guide = { left: 1000, top: 740, right: 1300, bottom: 790, place: 'below' as const };
  const result = panelResizeBounds({ guide, workArea, width: 340, height: 200, edge: 'left' });
  assert.equal(result.x + result.width <= workArea.x + workArea.width, true);
  assert.equal(result.y + result.height <= workArea.y + workArea.height, true);
  assert.equal(result.x, 940);
  assert.equal(result.y, 566);
});

test('barMenuSize clamps width to [240,360] and height to the work area', () => {
  assert.deepEqual(barMenuSize({ width: 150, height: 100, workArea, top: 121, overflow: false }), { width: 240, height: 100 });
  assert.deepEqual(barMenuSize({ width: 500, height: 100, workArea, top: 121, overflow: false }), { width: 360, height: 100 });
  assert.deepEqual(barMenuSize({ width: 300, height: 900, workArea, top: 121, overflow: false }), { width: 300, height: 742 });
});

test('barMenuSize passes through natural content widths inside [240,360]', () => {
  // Widths measured from the longest label's max-content size pass through unclamped.
  assert.deepEqual(barMenuSize({ width: 260, height: 120, workArea, top: 121, overflow: false }), { width: 260, height: 120 });
  assert.deepEqual(barMenuSize({ width: 340.4, height: 120, workArea, top: 121, overflow: false }), { width: 340, height: 120 });
});

test('barMenuSize caps the overflow menu at 480px and never covers the toolbar', () => {
  const size = barMenuSize({ width: 300, height: 900, workArea, top: 122, overflow: true });
  assert.equal(size.height, 480);
  // With a top near the bottom of the work area the cap shrinks further.
  const low = barMenuSize({ width: 300, height: 900, workArea, top: 700, overflow: true });
  assert.equal(low.height, Math.min(480, workArea.y + workArea.height - 700 - 12));
});
