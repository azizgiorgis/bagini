import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const assets = ['translation-popover.html', 'translation-popover.css', 'translation-popover.js'];

test('selected-text translation popover assets resolve beside packaged electron pages after build', () => {
  const compiledMain = path.join(root, 'dist-electron', 'main.cjs');
  assert.ok(existsSync(compiledMain), 'npm run build must create dist-electron/main.cjs');

  // main.ts uses path.join(__dirname, '../electron/...'), as do the other
  // internal pages. From dist-electron this resolves to the source/package
  // electron directory, including when the app is stored inside app.asar.
  const runtimeElectronDir = path.resolve(path.dirname(compiledMain), '..', 'electron');
  for (const asset of assets) {
    assert.ok(existsSync(path.join(runtimeElectronDir, asset)), `${asset} must exist at the runtime load path`);
  }
  assert.equal(
    path.win32.join('C:\\Users\\Çağrı\\AppData\\Local\\Bagin\\resources\\app.asar\\dist-electron', '..\\electron\\translation-popover.html'),
    'C:\\Users\\Çağrı\\AppData\\Local\\Bagin\\resources\\app.asar\\electron\\translation-popover.html',
    'the relative load path must preserve Windows separators and Unicode paths',
  );

  const html = readFileSync(path.join(runtimeElectronDir, 'translation-popover.html'), 'utf8');
  for (const asset of assets.slice(1)) assert.ok(html.includes(asset), `popover HTML must load ${asset}`);

  const builderFiles = (JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8')) as {
    build: { files: string[] };
  }).build.files;
  for (const asset of assets) assert.ok(builderFiles.includes(`electron/${asset}`), `${asset} must be included in app.asar`);
});
