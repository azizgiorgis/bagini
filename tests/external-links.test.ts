import assert from 'node:assert/strict';
import test from 'node:test';
import { externalSchemeFromUrl, webUrlsFromArgs } from '../electron/external-url-args.ts';

test('extracts http and https URLs from argv in order', () => {
  assert.deepEqual(
    webUrlsFromArgs(['/opt/Bagin/bagin', 'https://example.com/?a=1&b=2', '--new-window', 'http://bagin.test/x']),
    ['https://example.com/?a=1&b=2', 'http://bagin.test/x'],
  );
});

test('preserves query strings, spaces, and Turkish characters (percent-encoded)', () => {
  const [url] = webUrlsFromArgs(['bagin', 'https://ornek.test/şğü/?soru=a b&ad=Örnek']);
  assert.ok(url);
  assert.equal(url, 'https://ornek.test/%C5%9F%C4%9F%C3%BC/?soru=a%20b&ad=%C3%96rnek');
});

test('returns every URL, not just the first', () => {
  assert.deepEqual(
    webUrlsFromArgs(['bagin', 'https://a.test/1', 'https://b.test/2', 'https://a.test/1']),
    ['https://a.test/1', 'https://b.test/2'],
  );
});

test('rejects non-web schemes, flags, and plain paths', () => {
  assert.deepEqual(
    webUrlsFromArgs([
      'bagin',
      '--new-window',
      '-foreground',
      'javascript:alert(1)',
      'data:text/html,<h1>x</h1>',
      'file:///tmp/a.html',
      'chatgpt://auth/callback',
      'vbscript:msgbox(1)',
      'bagini://support',
      '/home/user/Belgeler/sayfa.html',
      'sayfa.html',
      'C:\\Users\\x\\sayfa.html',
    ]),
    [],
  );
});

test('externalSchemeFromUrl prompts only for unknown external schemes', () => {
  assert.equal(externalSchemeFromUrl('chatgpt://auth?token=1'), 'chatgpt:');
  assert.equal(externalSchemeFromUrl('vscode://file/home/x'), 'vscode:');
  assert.equal(externalSchemeFromUrl('mailto:a@b.c'), 'mailto:');
  assert.equal(externalSchemeFromUrl('ms-settings:display'), 'ms-settings:');
});

test('externalSchemeFromUrl stays silent for web and unsafe/internal schemes', () => {
  for (const value of [
    'https://example.com/',
    'http://127.0.0.1:8080/callback',
    'javascript:alert(1)',
    'data:text/html,x',
    'file:///tmp/a.html',
    'vbscript:msgbox(1)',
    'about:blank',
    'blob:https://a.test/uuid',
    'view-source:https://a.test/',
    'bagini://support',
    'not a url',
    '--flag',
  ]) {
    assert.equal(externalSchemeFromUrl(value), null, value);
  }
});
