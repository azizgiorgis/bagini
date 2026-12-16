import assert from 'node:assert/strict';
import test from 'node:test';
import { AddressSuggestionGate } from '../src/lib/address-suggestion-gate.ts';

test('closing after choosing a suggestion blocks the old result', () => {
  const gate = new AddressSuggestionGate();
  const request = gate.begin();
  gate.close();
  assert.equal(gate.accepts(request), false);
  assert.equal(gate.isOpen(), false);
});

test('navigation from the launcher invalidates an open suggestion request', () => {
  const gate = new AddressSuggestionGate();
  const request = gate.begin();
  gate.close();
  assert.equal(gate.accepts(request), false);
});

test('switching tabs closes the suggestion gate', () => {
  const gate = new AddressSuggestionGate();
  const request = gate.begin();
  gate.close();
  assert.equal(gate.isOpen(), false);
  assert.equal(gate.accepts(request), false);
});

test('a delayed response cannot reopen suggestions after close', () => {
  const gate = new AddressSuggestionGate();
  const request = gate.begin();
  gate.close();
  assert.equal(gate.accepts(request), false);
  const nextRequest = gate.begin();
  assert.equal(gate.accepts(request), false);
  assert.equal(gate.accepts(nextRequest), true);
});
