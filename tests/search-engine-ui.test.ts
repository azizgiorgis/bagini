import assert from 'node:assert/strict';
import test from 'node:test';
import {
  resolveActiveSearchEngine,
  resolveSearchEngineBrand,
  searchEnginePlaceholder,
  type SearchEngineEntry,
} from '../src/lib/search-engine-ui.ts';

const sampleEngines: SearchEngineEntry[] = [
  { id: 'google', name: 'Google', template: 'https://www.google.com/search?q={query}', builtIn: true },
  { id: 'yandex', name: 'Yandex', template: 'https://yandex.com/search/?text={query}', builtIn: true },
  { id: 'duckduckgo', name: 'DuckDuckGo', template: 'https://duckduckgo.com/?q={query}', builtIn: true },
  { id: 'brave', name: 'Brave Search', template: 'https://search.brave.com/search?q={query}', builtIn: true },
  { id: 'startpage', name: 'Startpage', template: 'https://www.startpage.com/sp/search?query={query}', builtIn: true },
  { id: 'custom-bing', name: 'Bing', template: 'https://www.bing.com/search?q={query}', builtIn: false },
  { id: 'custom-local', name: 'Arama', template: 'https://arama.example.com/?q={query}', builtIn: false },
];

test('resolveActiveSearchEngine finds active engine and falls back safely before engines load', () => {
  assert.equal(resolveActiveSearchEngine('yandex', sampleEngines).name, 'Yandex');
  assert.equal(resolveActiveSearchEngine('custom-bing', sampleEngines).name, 'Bing');
  assert.equal(resolveActiveSearchEngine('yandex', []).name, 'Yandex');
  assert.equal(resolveActiveSearchEngine('duckduckgo', []).name, 'DuckDuckGo');
  assert.equal(resolveActiveSearchEngine('unknown-id', sampleEngines).id, 'google');
});

test('resolveSearchEngineBrand detects built-in, common custom, and generic custom engines', () => {
  assert.equal(resolveSearchEngineBrand(sampleEngines[0]), 'google');
  assert.equal(resolveSearchEngineBrand(sampleEngines[1]), 'yandex');
  assert.equal(resolveSearchEngineBrand(sampleEngines[2]), 'duckduckgo');
  assert.equal(resolveSearchEngineBrand(sampleEngines[3]), 'brave');
  assert.equal(resolveSearchEngineBrand(sampleEngines[4]), 'startpage');
  assert.equal(resolveSearchEngineBrand(sampleEngines[5]), 'bing');
  assert.equal(resolveSearchEngineBrand(sampleEngines[6]), 'custom');
  assert.equal(
    resolveSearchEngineBrand({ id: 'c1', name: 'My Engine', template: 'https://www.ecosia.org/search?q={query}' }),
    'ecosia',
  );
});

test('searchEnginePlaceholder formats localized search box placeholder by active search engine', () => {
  assert.equal(searchEnginePlaceholder('Yandex', 'tr'), 'Yandex ile ara');
  assert.equal(searchEnginePlaceholder('Google', 'tr'), 'Google ile ara');
  assert.equal(searchEnginePlaceholder('DuckDuckGo', 'tr'), 'DuckDuckGo ile ara');
  assert.equal(searchEnginePlaceholder('Yandex', 'en'), 'Search with Yandex');
  assert.equal(searchEnginePlaceholder('Google', 'en'), 'Search with Google');
  assert.equal(searchEnginePlaceholder('   ', 'tr'), 'Adres veya ara');
  assert.equal(searchEnginePlaceholder('', 'en'), 'Search or enter address');
});
