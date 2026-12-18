import assert from 'node:assert/strict';
import test from 'node:test';
import { EN_TR_MODEL_FILES, EN_TR_MODEL_TOTAL_BYTES, isEnglishPage, shouldTranslateTextNode } from '../electron/page-translation-shared.ts';

test('translation suggestion detects English pages and leaves other languages alone', () => {
  assert.equal(isEnglishPage('en-US', ''), true);
  assert.equal(isEnglishPage('tr', 'The browser stores your bookmarks and browsing history locally.'), false);
  assert.equal(isEnglishPage('', 'The browser stores your bookmarks and browsing history locally. You can change these settings when you need to, and the page will remember them for your next visit. This is the way to keep the browser ready for you.'), true);
  assert.equal(isEnglishPage('', 'Browser tarayıcı sekmelerini bu cihazda açar.'), false);
});

test('only the English-to-Turkish tiny model files are pinned with known hashes', () => {
  assert.equal(EN_TR_MODEL_FILES.length, 3);
  assert.equal(EN_TR_MODEL_TOTAL_BYTES, 15_101_045);
  for (const file of EN_TR_MODEL_FILES) assert.match(file.sha256, /^[a-f0-9]{64}$/);
  assert.equal(EN_TR_MODEL_FILES.some((file) => file.remote.includes('tr-en')), false);
});

test('text-node filter skips code, scripts, forms, buttons, and keyboard markup', () => {
  const candidate = (excluded: boolean, text = ' readable text ') => shouldTranslateTextNode({
    textContent: text,
    parentElement: { closest: () => excluded ? {} : null },
  });
  assert.equal(candidate(false), true);
  assert.equal(candidate(true), false);
  assert.equal(candidate(false, '  '), false);
  assert.equal(shouldTranslateTextNode({ parentElement: null, textContent: 'orphan' }), false);
});
