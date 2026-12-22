import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildCaptureSessionScripts,
  clampCaptureRect,
  MAX_DOCUMENT_CSS_PIXELS,
  planCaptureSlices,
  stitchBitmapSlices,
} from '../electron/screenshot-stitcher.ts';

function solidSlice(width: number, height: number, color: [number, number, number, number]): Buffer {
  const buf = Buffer.alloc(width * height * 4);
  for (let i = 0; i < width * height * 4; i += 4) {
    buf[i] = color[0];
    buf[i + 1] = color[1];
    buf[i + 2] = color[2];
    buf[i + 3] = color[3];
  }
  return buf;
}

function pixelAt(buf: Buffer, width: number, x: number, y: number): [number, number, number, number] {
  const i = (y * width + x) * 4;
  return [buf[i], buf[i + 1], buf[i + 2], buf[i + 3]];
}

test('clampCaptureRect clamps coordinates and rejects empty rects', () => {
  assert.deepEqual(clampCaptureRect({ x: -10, y: 20.4, width: 500, height: 1000 }, 400, 600), {
    x: 0,
    y: 20,
    width: 400,
    height: 580,
  });
  assert.throws(() => clampCaptureRect({ x: 400, y: 0, width: 50, height: 50 }, 400, 600));
  assert.throws(() => clampCaptureRect({ x: 10, y: 10, width: 0, height: 50 }, 400, 600));
});

test('planCaptureSlices plans multi-row, 2D grid, and area slices without overscrolling', () => {
  const single = planCaptureSlices(
    { x: 0, y: 0, width: 100, height: 80 },
    { viewportWidth: 200, viewportHeight: 100, docWidth: 200, docHeight: 100 },
  );
  assert.equal(single.length, 1);
  assert.equal(single[0].isFirstRow, true);
  assert.equal(single[0].isLastRow, true);

  const vertical = planCaptureSlices(
    { x: 0, y: 0, width: 100, height: 250 },
    { viewportWidth: 100, viewportHeight: 100, docWidth: 100, docHeight: 250 },
  );
  assert.equal(vertical.length, 3);
  assert.deepEqual(vertical.map((s) => ({ docY: s.docY, docHeight: s.docHeight, scrollY: s.scrollY })), [
    { docY: 0, docHeight: 100, scrollY: 0 },
    { docY: 100, docHeight: 100, scrollY: 100 },
    { docY: 200, docHeight: 50, scrollY: 150 },
  ]);
  assert.equal(vertical[0].isFirstRow, true);
  assert.equal(vertical[2].isLastRow, true);

  const area = planCaptureSlices(
    { x: 50, y: 120, width: 200, height: 180 },
    { viewportWidth: 120, viewportHeight: 100, docWidth: 300, docHeight: 400 },
  );
  assert.equal(area.length, 4);
  assert.equal(area[0].scrollX, 50);
  assert.equal(area[0].scrollY, 120);
  assert.equal(area[3].docX, 170);
  assert.equal(area[3].docWidth, 80);
  assert.equal(area[3].docY, 220);
  assert.equal(area[3].docHeight, 80);

  assert.throws(() =>
    planCaptureSlices(
      { x: 0, y: 0, width: 20_000, height: 20_000 },
      { viewportWidth: 1000, viewportHeight: 1000, docWidth: 20_000, docHeight: 20_000 },
    ),
  );
  assert.ok(20_000 * 20_000 > MAX_DOCUMENT_CSS_PIXELS);
});

test('stitchBitmapSlices stitches 1x and 2x DPR tiles with partial last-slice overlap crop', () => {
  const red: [number, number, number, number] = [0, 0, 255, 255];
  const green: [number, number, number, number] = [0, 255, 0, 255];
  const blue: [number, number, number, number] = [255, 0, 0, 255];

  // 1x vertical with bottom overlap (docHeight=15, viewportHeight=10)
  const slice0 = solidSlice(10, 10, red);
  const slice1 = Buffer.alloc(10 * 10 * 4);
  // top half (rows 0..4) belongs to docY=5..9 (blue), bottom half (rows 5..9) belongs to docY=10..14 (green)
  for (let y = 0; y < 10; y += 1) {
    const color = y < 5 ? blue : green;
    for (let x = 0; x < 10; x += 1) {
      const i = (y * 10 + x) * 4;
      slice1[i] = color[0]; slice1[i + 1] = color[1]; slice1[i + 2] = color[2]; slice1[i + 3] = color[3];
    }
  }
  const stitched1x = stitchBitmapSlices(
    { x: 0, y: 0, width: 10, height: 15 },
    { viewportWidth: 10, viewportHeight: 10 },
    [
      { docX: 0, docY: 0, docWidth: 10, docHeight: 10, actualScrollX: 0, actualScrollY: 0, bitmap: slice0, bitmapWidth: 10, bitmapHeight: 10 },
      { docX: 0, docY: 10, docWidth: 10, docHeight: 5, actualScrollX: 0, actualScrollY: 5, bitmap: slice1, bitmapWidth: 10, bitmapHeight: 10 },
    ],
  );
  assert.equal(stitched1x.width, 10);
  assert.equal(stitched1x.height, 15);
  assert.deepEqual(pixelAt(stitched1x.bitmap, 10, 5, 0), red);
  assert.deepEqual(pixelAt(stitched1x.bitmap, 10, 5, 9), red);
  assert.deepEqual(pixelAt(stitched1x.bitmap, 10, 5, 10), green);
  assert.deepEqual(pixelAt(stitched1x.bitmap, 10, 5, 14), green);

  // 2x DPR area capture
  const stitched2x = stitchBitmapSlices(
    { x: 2, y: 3, width: 6, height: 5 },
    { viewportWidth: 10, viewportHeight: 8 },
    [
      { docX: 2, docY: 3, docWidth: 6, docHeight: 5, actualScrollX: 0, actualScrollY: 0, bitmap: solidSlice(20, 16, blue), bitmapWidth: 20, bitmapHeight: 16 },
    ],
  );
  assert.equal(stitched2x.width, 12);
  assert.equal(stitched2x.height, 10);
  assert.equal(stitched2x.scaleX, 2);
  assert.equal(stitched2x.scaleY, 2);
  assert.deepEqual(pixelAt(stitched2x.bitmap, 12, 11, 9), blue);

  // maxPixels guard
  assert.throws(() =>
    stitchBitmapSlices(
      { x: 0, y: 0, width: 10, height: 10 },
      { viewportWidth: 10, viewportHeight: 10 },
      [{ docX: 0, docY: 0, docWidth: 10, docHeight: 10, actualScrollX: 0, actualScrollY: 0, bitmap: slice0, bitmapWidth: 10, bitmapHeight: 10 }],
      50,
    ),
  );
});

test('buildCaptureSessionScripts uses scoped Symbol token and restores scroll/visibility', () => {
  const scripts = buildCaptureSessionScripts('cap-test-token');
  assert.ok(scripts.init.includes('Symbol.for("cap-test-token")'));
  assert.ok(scripts.init.includes("'fixed'"));
  assert.ok(scripts.init.includes("'sticky'"));
  const prep = scripts.prepareSlice(12, 340, { isFirstSlice: false, isLastRow: true, fullPage: true });
  assert.ok(prep.includes('left: 12, top: 340'));
  assert.ok(prep.includes('const isFirstSlice = false;'));
  assert.ok(prep.includes('const isLastRow = true;'));
  assert.ok(prep.includes('const fullPage = true;'));
  assert.ok(scripts.restore.includes('delete window[key];'));
  assert.ok(scripts.restore.includes('origScrollX'));
  assert.ok(scripts.restore.includes('origScrollY'));
});
