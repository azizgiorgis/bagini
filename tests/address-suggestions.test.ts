import assert from 'node:assert/strict';
import test from 'node:test';
import {
  MAX_SUGGESTION_ROWS, SuggestionQuerySequence, applyLocalSuggestions, applyRemoteSuggestions, closesSuggestionList,
  inlineCompletion, mergeDuplicateSuggestions, moveSuggestionSelection, rankLocalSuggestions, suggestionInputText,
  type AddressSuggestion,
} from '../src/lib/address-suggestions.ts';

const now = Date.UTC(2026, 11, 20);
const day = 86_400_000;
const search = (query: string): AddressSuggestion => ({ title: query, url: `https://search.test/?q=${encodeURIComponent(query)}`, source: 'search' });
const remote = (...titles: string[]): AddressSuggestion[] => titles.map((title) => ({ title, url: `https://search.test/?q=${encodeURIComponent(title)}`, source: 'search-suggestion' }));

test('a response with an older query id is discarded', () => {
  const sequence = new SuggestionQuerySequence();
  const first = sequence.next();
  const second = sequence.next();
  const shown: string[] = [];
  assert.equal(sequence.accept(first, 'gi', (value) => shown.push(value)), false);
  assert.equal(sequence.accept(second, 'git', (value) => shown.push(value)), true);
  assert.deepEqual(shown, ['git']);
  assert.ok(second > first);
});

test('duplicate URLs merge into one row, keeping the bookmark and the history stats', () => {
  const merged = mergeDuplicateSuggestions([
    { title: 'GitHub history', url: 'https://github.com/', source: 'history', visitCount: 5, lastVisitAt: now },
    { title: 'GitHub', url: 'https://www.github.com', source: 'bookmark' },
    { title: 'GitHub', url: 'https://github.com/', source: 'history', visitCount: 2 },
  ]);
  assert.equal(merged.length, 1);
  assert.equal(merged[0].source, 'bookmark');
  assert.equal(merged[0].title, 'GitHub');
  assert.equal(merged[0].visitCount, 5);
});

test('ranking: URL prefix match > bookmark > history (frequency and recency) > search', () => {
  const items: AddressSuggestion[] = [
    search('git'),
    { title: 'Old', url: 'https://old.example/git', source: 'history', visitCount: 3, lastVisitAt: now - 60 * day },
    { title: 'Recent', url: 'https://recent.example/git', source: 'history', visitCount: 3, lastVisitAt: now - day },
    { title: 'Git book', url: 'https://books.example/git', source: 'bookmark' },
    { title: 'GitHub', url: 'https://github.com/', source: 'history', visitCount: 1, lastVisitAt: now - 90 * day },
  ];
  const ranked = rankLocalSuggestions('git', items, now).map((item) => item.title);
  assert.deepEqual(ranked, ['GitHub', 'Git book', 'Recent', 'Old', 'git']);
});

test('ranking is stable: same query gives the same order regardless of input order', () => {
  const items: AddressSuggestion[] = [
    { title: 'B', url: 'https://b.example/x', source: 'history', visitCount: 1, lastVisitAt: now },
    { title: 'A', url: 'https://a.example/x', source: 'history', visitCount: 1, lastVisitAt: now },
    { title: 'C', url: 'https://c.example/x', source: 'bookmark' },
    search('x'),
  ];
  const first = rankLocalSuggestions('x', items, now).map((item) => item.url);
  const second = rankLocalSuggestions('x', [...items].reverse(), now).map((item) => item.url);
  assert.deepEqual(first, second);
});

test('remote results only append to the search group and never move existing rows', () => {
  const local = applyLocalSuggestions('git', [
    { title: 'GitHub', url: 'https://github.com/', source: 'bookmark' },
    { title: 'Blog', url: 'https://blog.example/git', source: 'history', visitCount: 1 },
    search('git'),
  ], [], now);
  const before = local.map((item) => item.url);
  const merged = applyRemoteSuggestions(local, remote('git', 'github', 'gitlab'));
  assert.deepEqual(merged.slice(0, before.length).map((item) => item.url), before);
  assert.deepEqual(merged.slice(before.length).map((item) => item.title), ['github', 'gitlab']);
  const again = applyRemoteSuggestions(merged, remote('github', 'gitlab', 'git commit'));
  assert.deepEqual(again.map((item) => item.title).slice(-3), ['github', 'gitlab', 'git commit']);
  assert.ok(applyRemoteSuggestions(again, remote(...Array.from({ length: 20 }, (_, i) => `git ${i}`))).length <= MAX_SUGGESTION_ROWS);
});

test('new local results keep still-matching remote rows until the new remote response arrives', () => {
  const current = applyRemoteSuggestions(applyLocalSuggestions('gi', [search('gi')], [], now), remote('github', 'gif'));
  const next = applyLocalSuggestions('git', [search('git')], current, now);
  assert.deepEqual(next.map((item) => item.title), ['git', 'github']);
});

test('inline completion: only confident URL prefix matches complete', () => {
  const suggestions: AddressSuggestion[] = [
    { title: 'GitHub', url: 'https://github.com/azizgiorgis', source: 'history', visitCount: 4 },
  ];
  assert.equal(inlineCompletion({ typed: 'gi', suggestions, suppressed: false, composing: false }), 'thub.com');
  assert.equal(inlineCompletion({ typed: 'www.Gi', suggestions, suppressed: false, composing: false }), 'thub.com');
  assert.equal(inlineCompletion({ typed: 'github.com/a', suggestions, suppressed: false, composing: false }), 'zizgiorgis');
  assert.equal(inlineCompletion({ typed: 'hub', suggestions, suppressed: false, composing: false }), '');
  assert.equal(inlineCompletion({ typed: 'git hub', suggestions, suppressed: false, composing: false }), '');
  const lowConfidence: AddressSuggestion[] = [{ title: 'Once', url: 'https://gitea.io/', source: 'history', visitCount: 1 }];
  assert.equal(inlineCompletion({ typed: 'gi', suggestions: lowConfidence, suppressed: false, composing: false }), '');
  assert.equal(inlineCompletion({ typed: 'gi', suggestions: [search('gi')], suppressed: false, composing: false }), '');
});

test('inline completion: Backspace/Delete suppress it and IME composition disables it', () => {
  const suggestions: AddressSuggestion[] = [{ title: 'GitHub', url: 'https://github.com/', source: 'bookmark' }];
  assert.equal(inlineCompletion({ typed: 'gi', suggestions, suppressed: true, composing: false }), '');
  assert.equal(inlineCompletion({ typed: 'gi', suggestions, suppressed: false, composing: true }), '');
  assert.equal(inlineCompletion({ typed: 'gi', suggestions, suppressed: false, composing: false }), 'thub.com');
});

test('list closes only for empty input, Escape without selection, blur and Enter', () => {
  assert.equal(closesSuggestionList('input', { value: 'g' }), false);
  assert.equal(closesSuggestionList('input', { value: '  ' }), true);
  assert.equal(closesSuggestionList('escape', { selected: 2 }), false);
  assert.equal(closesSuggestionList('escape', { selected: -1 }), true);
  assert.equal(closesSuggestionList('blur'), true);
  assert.equal(closesSuggestionList('enter'), true);
  assert.equal(closesSuggestionList('results'), false);
  assert.equal(closesSuggestionList('select'), false);
});

test('keyboard selection moves within bounds and returns to the typed text', () => {
  assert.equal(moveSuggestionSelection(-1, 1, 3), 0);
  assert.equal(moveSuggestionSelection(2, 1, 3), 2);
  assert.equal(moveSuggestionSelection(0, -1, 3), -1);
  assert.equal(moveSuggestionSelection(-1, -1, 3), -1);
  assert.equal(suggestionInputText({ title: 'GitHub', url: 'https://github.com/', source: 'bookmark' }), 'github.com');
  assert.equal(suggestionInputText({ title: 'git log', url: 'https://search.test/?q=git+log', source: 'search-suggestion' }), 'git log');
});
