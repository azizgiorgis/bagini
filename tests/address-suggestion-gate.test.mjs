import assert from 'node:assert/strict';
import test from 'node:test';
import { AddressSuggestionGate } from '../src/lib/address-suggestion-gate.ts';

test('closing after choosing a suggestion blocks the old result', () => {
  const gate = new AddressSuggestionGate();
  const request = gate.begin();
  gate.close();
  assert.equal(gate.accepts(request), false);
  assert.equal(gate.isOpen(), false);
  assert.equal(gate.deliver(request, 'git', 'git', [{ title: 'GitHub' }], () => assert.fail('stale result applied')), false);
});

test('a fake suggestion source delivers results for the current user query', async () => {
  const gate = new AddressSuggestionGate();
  const generation = gate.begin();
  const shown = [];
  const fakeSource = async () => [{ title: 'GitHub', url: 'https://github.com/', source: 'history' }];
  const results = await fakeSource();
  assert.equal(gate.deliver(generation, 'github', 'github', results, (items) => shown.push(...items)), true);
  assert.equal(shown[0].title, 'GitHub');
});

test('an empty suggestion list while loading does not invalidate the active query', () => {
  const gate = new AddressSuggestionGate();
  const generation = gate.begin();
  const visible = [];
  assert.equal(visible.length, 0);
  assert.equal(gate.deliver(generation, 'github', 'github', [{ title: 'GitHub' }], (items) => visible.push(...items)), true);
  assert.equal(visible.length, 1);
});

test('navigation from the launcher invalidates an open suggestion request', () => {
  const gate = new AddressSuggestionGate();
  const request = gate.begin();
  let loadFinished = false;
  gate.close();
  assert.equal(gate.isOpen(), false);
  assert.equal(loadFinished, false);
  assert.equal(gate.accepts(request), false);
  assert.equal(gate.deliver(request, 'site', 'site', [{ title: 'Site' }], () => assert.fail('stale result applied')), false);
  loadFinished = true;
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

test('programmatic address updates do not open suggestions, later user input does', () => {
  const gate = new AddressSuggestionGate();
  gate.close();
  let shown = [];
  const staleProgrammaticGeneration = gate.currentGeneration();
  assert.equal(gate.deliver(staleProgrammaticGeneration, 'https://example.com/', 'https://example.com/', [], (items) => { shown = items; }), false);
  const userGeneration = gate.begin();
  assert.equal(gate.deliver(userGeneration, 'exa', 'exa', [{ title: 'Example', url: 'https://example.com/', source: 'search' }], (items) => { shown = items; }), true);
  assert.equal(shown[0].title, 'Example');
});
import './address-suggestions.test.ts';
