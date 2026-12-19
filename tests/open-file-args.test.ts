import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { pathToFileURL } from 'node:url';
import { localFileUrlsFromArgs } from '../electron/open-file-args.ts';

test('accepts an existing local HTML path with spaces and Turkish characters', () => {
  const directory = mkdtempSync(path.join(os.tmpdir(), 'bagin-open-file-'));
  try {
    const relative = path.join('Belgelerim', 'İçerik dosyası.html');
    const absolute = path.join(directory, relative);
    mkdirSync(path.dirname(absolute), { recursive: true });
    writeFileSync(absolute, '<!doctype html><title>Deneme</title>');
    assert.deepEqual(localFileUrlsFromArgs([relative], directory), [pathToFileURL(absolute).href]);
  } finally { rmSync(directory, { recursive: true, force: true }); }
});

test('rejects URLs, missing files, and unsupported local extensions', () => {
  const directory = mkdtempSync(path.join(os.tmpdir(), 'bagin-open-file-'));
  try {
    const unsupported = path.join(directory, 'script.js');
    writeFileSync(unsupported, 'void 0');
    const allowed = path.join(directory, 'local.html');
    writeFileSync(allowed, '<p>local</p>');
    const rejected = [
      'https://example.com/page.html',
      'http://example.com/page.html',
      'javascript:alert(1)',
      'data:text/html,<h1>x</h1>',
      pathToFileURL(allowed).href,
      path.join(directory, 'missing.html'),
      unsupported,
    ];
    assert.deepEqual(localFileUrlsFromArgs(rejected, directory), []);
  } finally { rmSync(directory, { recursive: true, force: true }); }
});

test('accepts multiple existing documents as separate file URLs', () => {
  const directory = mkdtempSync(path.join(os.tmpdir(), 'bagin-open-file-'));
  try {
    const files = ['one.html', 'two.xhtml', 'three.pdf'];
    for (const filename of files) writeFileSync(path.join(directory, filename), 'document');
    assert.deepEqual(localFileUrlsFromArgs(files, directory), files.map((filename) => pathToFileURL(path.join(directory, filename)).href));
  } finally { rmSync(directory, { recursive: true, force: true }); }
});
