import assert from 'node:assert/strict';
import test from 'node:test';
import { liveTabWebContents, mapLiveTabs } from '../electron/tab-snapshot.ts';

test('liveTabWebContents returns null for missing or destroyed webContents', () => {
  assert.equal(liveTabWebContents(undefined), null);
  assert.equal(liveTabWebContents(null), null);
  assert.equal(liveTabWebContents({ view: undefined }), null);
  assert.equal(liveTabWebContents({ view: { webContents: undefined } }), null);
  assert.equal(liveTabWebContents({ view: { webContents: { isDestroyed: () => true } } }), null);

  const live = { isDestroyed: () => false, id: 42 };
  assert.equal(liveTabWebContents({ view: { webContents: live } }), live);
});

test('mapLiveTabs skips entries with undefined or destroyed webContents without throwing', () => {
  const tabs = new Map([
    ['page-1', { id: 'page-1', view: { webContents: undefined } }],
    ['page-2', { id: 'page-2', view: { webContents: { isDestroyed: () => true, zoom: 1 } } }],
    ['page-3', { id: 'page-3', view: { webContents: { isDestroyed: () => false, zoom: 1.25 } } }],
  ]);

  const mapped = mapLiveTabs(tabs.values(), (tab, contents) => ({
    id: tab.id,
    zoom: Math.round((contents as { zoom?: number }).zoom! * 100),
  }));

  assert.deepEqual(mapped, [{ id: 'page-3', zoom: 125 }]);
});
