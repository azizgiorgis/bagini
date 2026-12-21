import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  debugTranslationLog,
  maskHomeDirectory,
  setTranslationDebugLogPath,
  TRANSLATION_DEBUG_LOG_MAX_BYTES,
} from '../electron/page-translation-shared.ts';

const require = createRequire(import.meta.url);
const { patchTranslatorWorkerSource } = require('../scripts/build-translation-worker.cjs') as {
  patchTranslatorWorkerSource: (source: string) => string;
};

test('patchTranslatorWorkerSource transforms both file URL patterns', () => {
  const sample = [
    'const buffer = await readFile(url.pathname);',
    'return new URL(`file://${__filename}`);',
  ].join('\n');
  const patched = patchTranslatorWorkerSource(sample);
  assert.match(patched, /readFile\(require\('node:url'\)\.fileURLToPath\(url\)\)/);
  assert.match(patched, /return require\('node:url'\)\.pathToFileURL\(__filename\);/);
  assert.equal(patched.includes('url.pathname'), false);
  assert.equal(patched.includes('new URL(`file://${__filename}`)'), false);
});

test('patchTranslatorWorkerSource throws when either expected pattern is missing', () => {
  assert.throws(
    () => patchTranslatorWorkerSource('const buffer = await readFile(url.pathname);'),
    /file-url-location/,
  );
  assert.throws(
    () => patchTranslatorWorkerSource('return new URL(`file://${__filename}`);'),
    /file-url-read/,
  );
});

test('maskHomeDirectory masks Linux, Windows, and URL-encoded home paths without false prefix matches', () => {
  assert.equal(
    maskHomeDirectory('file=/home/aziz/App/model.gz', '/home/aziz'),
    'file=~/App/model.gz',
  );
  assert.equal(
    maskHomeDirectory('file=/home/aziz2/App/model.gz', '/home/aziz'),
    'file=/home/aziz2/App/model.gz',
  );
  assert.equal(
    maskHomeDirectory(
      "ENOENT: open 'C:\\Users\\Ayşe Yılmaz\\AppData\\Local\\Programs\\Bagin\\file.wasm'",
      'C:\\Users\\Ayşe Yılmaz',
    ),
    "ENOENT: open '~\\AppData\\Local\\Programs\\Bagin\\file.wasm'",
  );
  assert.equal(
    maskHomeDirectory(
      "open '/C:/Users/Ay%C5%9Fe%20Y%C4%B1lmaz/AppData/file.wasm'",
      'C:\\Users\\Ayşe Yılmaz',
    ),
    "open '/~/AppData/file.wasm'",
  );
});

test('debugTranslationLog writes masked lines to file with 0o600 mode and trims above 1 MB', () => {
  const tmpDir = mkdtempSync(path.join(os.tmpdir(), 'bagin-translation-log-'));
  const logFile = path.join(tmpDir, 'translation-debug.log');
  const originalEnv = process.env.BAGIN_DEBUG_TRANSLATION;
  const originalWrite = process.stderr.write.bind(process.stderr);
  const stderrLines: string[] = [];
  process.stderr.write = ((chunk: string | Uint8Array) => {
    stderrLines.push(String(chunk));
    return true;
  }) as typeof process.stderr.write;

  try {
    process.env.BAGIN_DEBUG_TRANSLATION = '1';
    setTranslationDebugLogPath(logFile);
    const home = os.homedir();
    debugTranslationLog('worker-spawn', `workerPath=${path.join(home, 'Bagin', 'worker.mjs')}`);

    const content = readFileSync(logFile, 'utf8');
    assert.match(content, /^\d{4}-\d{2}-\d{2}T.* \[TRANSLATION_DEBUG\] worker-spawn workerPath=~[\\/]Bagin[\\/]worker\.mjs\n$/);
    assert.equal(content.includes(home), false);
    assert.equal(stderrLines[0].includes(home), false);
    if (process.platform !== 'win32') {
      assert.equal(statSync(logFile).mode & 0o777, 0o600);
    }

    // Seed file just over 1 MB and verify trimming keeps it under the 1 MB limit.
    const fillerLine = `${'x'.repeat(1023)}\n`;
    const seedCount = Math.ceil((TRANSLATION_DEBUG_LOG_MAX_BYTES + 2048) / fillerLine.length);
    writeFileSync(logFile, fillerLine.repeat(seedCount), { mode: 0o600 });
    assert.ok(statSync(logFile).size > TRANSLATION_DEBUG_LOG_MAX_BYTES);

    debugTranslationLog('post-trim', 'ok=true');
    const afterSize = statSync(logFile).size;
    assert.ok(afterSize <= TRANSLATION_DEBUG_LOG_MAX_BYTES, `expected <= ${TRANSLATION_DEBUG_LOG_MAX_BYTES}, got ${afterSize}`);
    assert.match(readFileSync(logFile, 'utf8'), /\[TRANSLATION_DEBUG\] post-trim ok=true\n$/);
  } finally {
    setTranslationDebugLogPath(null);
    process.stderr.write = originalWrite;
    if (originalEnv === undefined) delete process.env.BAGIN_DEBUG_TRANSLATION;
    else process.env.BAGIN_DEBUG_TRANSLATION = originalEnv;
    rmSync(tmpDir, { recursive: true, force: true });
  }
});
