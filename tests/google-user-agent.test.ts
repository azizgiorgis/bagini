import assert from 'node:assert/strict';
import test from 'node:test';
import { clientIdentityForUrl, metadataForIdentity, requestHeadersForIdentity } from '../electron/google-user-agent.ts';

const runtime = { chromeVersion: '156.0.8078.129', appVersion: '0.1.48', electronVersion: '45.7.0', platform: 'linux' as NodeJS.Platform, arch: 'x64' };

test('switches to Electron identity only on accounts.google.com and restores Bagin identity on the next site', () => {
  const visited = ['https://example.com/', 'https://accounts.google.com/signin/', 'https://example.net/'];
  assert.deepEqual(visited.map(clientIdentityForUrl), ['bagin', 'electron', 'bagin']);

  const googleMetadata = metadataForIdentity(runtime, clientIdentityForUrl(visited[1])).userAgentMetadata;
  const otherMetadata = metadataForIdentity(runtime, clientIdentityForUrl(visited[2])).userAgentMetadata;
  assert.deepEqual(googleMetadata.brands.map(({ brand }) => brand), ['Not_A Brand', 'Chromium', 'Electron']);
  assert.deepEqual(otherMetadata.brands.map(({ brand }) => brand), ['Not_A Brand', 'Chromium', 'Bagin']);

  const googleHeaders = requestHeadersForIdentity({ cookie: 'session=present' }, 'Electron-default-UA', googleMetadata);
  const restoredHeaders = requestHeadersForIdentity(googleHeaders, 'Bagin-UA', otherMetadata);
  assert.equal(googleHeaders['User-Agent'], 'Electron-default-UA');
  assert.equal(googleHeaders['Sec-CH-UA'], '"Not_A Brand";v="8", "Chromium";v="156", "Electron";v="45"');
  assert.equal(restoredHeaders['User-Agent'], 'Bagin-UA');
  assert.equal(restoredHeaders['Sec-CH-UA'], '"Not_A Brand";v="8", "Chromium";v="156", "Bagin";v="0"');
  assert.equal(restoredHeaders.cookie, 'session=present');
});

test('does not classify other Google hosts or non-HTTPS account URLs as the login page', () => {
  assert.equal(clientIdentityForUrl('https://google.com/'), 'bagin');
  assert.equal(clientIdentityForUrl('http://accounts.google.com/'), 'bagin');
  assert.equal(clientIdentityForUrl('https://accounts.google.com.evil.example/'), 'bagin');
});
