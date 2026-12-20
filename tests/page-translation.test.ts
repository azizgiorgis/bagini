import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { gunzipSync } from 'node:zlib';
import test from 'node:test';
import {
  EMBEDDED_MODEL_TOTAL_BYTES, TRANSLATION_MODELS, TRANSLATION_STALL_TIMEOUT_MS, canOfferSelectedTextTranslation,
  debugTranslationLog, detectPageLanguage, detectSelectedTextLanguage, isEnglishPage, prepareSelectedText,
  resolveTranslationModelsRoot, shouldTranslateTextNode, translationModelDirectory,
  translationPairForLanguages,
} from '../electron/page-translation-shared.ts';

const root = path.resolve(import.meta.dirname, '..');

test('language detection selects the supported English-Turkish direction', () => {
  assert.equal(detectPageLanguage('en-US', ''), 'en');
  assert.equal(detectPageLanguage('tr', ''), 'tr');
  assert.equal(isEnglishPage('', 'The browser stores your bookmarks and browsing history locally. You can change these settings when you need to, and the page will remember them for your next visit. This is the way to keep the browser ready for you.'), true);
  assert.equal(detectPageLanguage('', 'Browser tarayıcı sekmelerini bu cihazda açar.'), 'tr');
  assert.equal(detectSelectedTextLanguage('Hello, world!'), 'en');
  assert.equal(detectSelectedTextLanguage('Merhaba, nasılsın?'), 'tr');
  assert.equal(translationPairForLanguages('en', 'tr'), 'en-tr');
  assert.equal(translationPairForLanguages('tr', 'en'), 'tr-en');
  assert.equal(translationPairForLanguages('fr', 'tr'), null);
});

test('model roots resolve to app resources in development and process resources when packaged', () => {
  assert.equal(resolveTranslationModelsRoot('/work/bagini', '/opt/Bagin/resources', false), path.join('/work/bagini', 'resources', 'translation-models'));
  assert.equal(resolveTranslationModelsRoot('/work/bagini', '/opt/Bagin/resources', true), path.join('/opt/Bagin/resources', 'translation-models'));
  assert.equal(resolveTranslationModelsRoot('C:\\Users\\Öz\\Bagin', 'C:\\Program Files\\Bagin\\resources', false, path.win32), 'C:\\Users\\Öz\\Bagin\\resources\\translation-models');
  assert.equal(translationModelDirectory('C:\\Program Files\\Bagin\\resources\\translation-models', 'tr-en', path.win32), 'C:\\Program Files\\Bagin\\resources\\translation-models\\tr-en');
});

test('both compressed model pairs are present, pinned, and the primary model payload is bundled', () => {
  assert.equal(EMBEDDED_MODEL_TOTAL_BYTES, 30_343_696);
  for (const [pair, model] of Object.entries(TRANSLATION_MODELS)) {
    assert.equal(model.files.length, 3);
    for (const file of model.files) {
      const bytes = readFileSync(path.join(root, 'resources', 'translation-models', pair, file.file));
      assert.equal(bytes.length, file.bytes, `${pair}/${file.file} size`);
      assert.equal(createHash('sha256').update(bytes).digest('hex'), file.sha256, `${pair}/${file.file} sha256`);
      if (file.uncompressedSha256) assert.equal(createHash('sha256').update(gunzipSync(bytes)).digest('hex'), file.uncompressedSha256, `${pair}/${file.file} expanded sha256`);
    }
  }
});

test('selected text is trimmed, capped at 2,000 characters, and hidden for editable/password controls', () => {
  assert.deepEqual(prepareSelectedText('  hello  '), { text: 'hello', truncated: false });
  const long = prepareSelectedText('x'.repeat(2001));
  assert.equal(long.text.length, 2000);
  assert.equal(long.truncated, true);
  assert.equal(canOfferSelectedTextTranslation(false, 'none', 'selected'), true);
  assert.equal(canOfferSelectedTextTranslation(true, 'none', 'secret'), false);
  assert.equal(canOfferSelectedTextTranslation(false, 'input-password', 'secret'), false);
  assert.equal(canOfferSelectedTextTranslation(false, 'text-area', 'text'), false);
  assert.equal(canOfferSelectedTextTranslation(false, 'none', '  '), false);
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

test('stall timeout is 20 seconds and debugTranslationLog writes only when BAGIN_DEBUG_TRANSLATION=1', () => {
  assert.equal(TRANSLATION_STALL_TIMEOUT_MS, 20_000);
  const originalEnv = process.env.BAGIN_DEBUG_TRANSLATION;
  const originalWrite = process.stderr.write.bind(process.stderr);
  const lines: string[] = [];
  process.stderr.write = ((chunk: string | Uint8Array) => {
    lines.push(String(chunk));
    return true;
  }) as typeof process.stderr.write;
  try {
    delete process.env.BAGIN_DEBUG_TRANSLATION;
    debugTranslationLog('worker-spawn', 'exists=true');
    assert.equal(lines.length, 0);

    process.env.BAGIN_DEBUG_TRANSLATION = '1';
    debugTranslationLog('worker-spawn', 'exists=true');
    assert.equal(lines.length, 1);
    assert.match(lines[0], /^\[TRANSLATION_DEBUG\] worker-spawn exists=true\n$/);
  } finally {
    process.stderr.write = originalWrite;
    if (originalEnv === undefined) delete process.env.BAGIN_DEBUG_TRANSLATION;
    else process.env.BAGIN_DEBUG_TRANSLATION = originalEnv;
  }
});
