import test from 'node:test';
import assert from 'node:assert/strict';
import { navigationAvailability } from '../electron/navigation-state.ts';

test('new and single-entry histories disable both directions', () => {
  for (const count of [0, 1]) {
    assert.deepEqual(navigationAvailability({ canGoBack: () => count > 1, canGoForward: () => false }), { canGoBack: false, canGoForward: false });
  }
});

test('history position controls back and forward availability', () => {
  assert.deepEqual(navigationAvailability({ canGoBack: () => false, canGoForward: () => true }), { canGoBack: false, canGoForward: true });
  assert.deepEqual(navigationAvailability({ canGoBack: () => true, canGoForward: () => false }), { canGoBack: true, canGoForward: false });
  assert.deepEqual(navigationAvailability({ canGoBack: () => true, canGoForward: () => true }), { canGoBack: true, canGoForward: true });
});

test('unavailable history object fails closed', () => {
  assert.deepEqual(navigationAvailability({ canGoBack: () => { throw new Error('destroyed'); }, canGoForward: () => true }), { canGoBack: false, canGoForward: false });
});
