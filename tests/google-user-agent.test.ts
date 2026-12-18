import assert from 'node:assert/strict';
import test from 'node:test';
import { clientIdentityForUrl, metadataForIdentity, requestHeadersForIdentity, transitionClientIdentity } from '../electron/google-user-agent.ts';

const runtime = { chromeVersion: '156.0.8078.129', appVersion: '0.1.48', electronVersion: '45.7.0', platform: 'linux' as NodeJS.Platform, arch: 'x64' };

test('Google sign-in hosts use native identity while other sites retain Bagin identity', () => {
  const googleHosts = [
    'https://accounts.google.com/signin/',
    'https://accounts.youtube.com/',
    'https://consent.google.com/',
    'https://myaccount.google.com/',
    'https://ogs.google.com/',
    'https://fonts.gstatic.com/font.woff2',
    'https://lh3.googleusercontent.com/avatar',
  ];
  assert.deepEqual(googleHosts.map(clientIdentityForUrl), googleHosts.map(() => 'native'));
  assert.equal(clientIdentityForUrl('https://web.whatsapp.com/'), 'bagin');
  assert.equal(clientIdentityForUrl('https://example.net/'), 'bagin');

  const otherMetadata = metadataForIdentity(runtime, clientIdentityForUrl('https://example.net/')).userAgentMetadata;
  assert.deepEqual(otherMetadata.brands.map(({ brand }) => brand), ['Not_A Brand', 'Chromium', 'Bagin']);
  const originalHeaders = { cookie: 'session=present', 'User-Agent': 'Electron-default-UA' };
  assert.deepEqual(requestHeadersForIdentity(originalHeaders, 'Bagin-UA', otherMetadata)['User-Agent'], 'Bagin-UA');
  assert.equal(originalHeaders.cookie, 'session=present');
});

test('does not classify unrelated Google hosts or lookalike hosts as native', () => {
  assert.equal(clientIdentityForUrl('https://google.com/'), 'bagin');
  assert.equal(clientIdentityForUrl('http://accounts.google.com/'), 'native');
  assert.equal(clientIdentityForUrl('https://accounts.google.com.evil.example/'), 'bagin');
});

test('Google transition never invokes the identity application path (including debugger attach)', () => {
  let attached = 0;
  let reset = 0;
  const result = transitionClientIdentity(clientIdentityForUrl('https://accounts.google.com/v3/signin/accountchooser'), undefined, () => {
    attached += 1; // This is the production path that calls setUserAgent/debugger.attach.
  }, () => { reset += 1; });
  assert.equal(attached, 0);
  assert.equal(reset, 1);
  assert.equal(result, undefined);
});

test('identity transitions reset for Google and restore the existing Bagin identity afterward', () => {
  let current: 'bagin' | 'native' | undefined;
  const actions: string[] = [];
  const transition = (url: string) => {
    const identity = clientIdentityForUrl(url);
    transitionClientIdentity(identity, current, () => actions.push('apply-bagin'), () => actions.push('reset-native'));
    current = identity;
  };
  transition('https://web.whatsapp.com/');
  transition('https://accounts.google.com/');
  transition('https://web.whatsapp.com/');
  assert.deepEqual(actions, ['apply-bagin', 'reset-native', 'apply-bagin']);
});
