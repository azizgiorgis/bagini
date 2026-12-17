import assert from 'node:assert/strict';
import test from 'node:test';
import { activeTabAfterClose, relatedTabOptions } from '../electron/tab-lifecycle.ts';

test('related tab-opening paths retain their source as opener', () => {
  for (const path of ['target=_blank', 'window.open', 'middle click', 'open in new tab']) {
    assert.deepEqual(relatedTabOptions('source'), { insertAfterTabId: 'source', openerTabId: 'source' }, path);
  }
  assert.deepEqual(relatedTabOptions(), {});
});

test('closing the active tab prefers its open opener, then right, then left', () => {
  assert.equal(activeTabAfterClose(['left', 'source', 'child', 'right'], 'child', 'child', 'source'), 'source');
  assert.equal(activeTabAfterClose(['left', 'child', 'right'], 'child', 'child', 'closed-source'), 'right');
  assert.equal(activeTabAfterClose(['left', 'child'], 'child', 'child', 'closed-source'), 'left');
  assert.equal(activeTabAfterClose(['left', 'child', 'right'], 'right', 'child', 'source'), 'right');
  assert.equal(activeTabAfterClose(['child'], 'child', 'child'), null);
});
