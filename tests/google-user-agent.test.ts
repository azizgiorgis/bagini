import assert from 'node:assert/strict';
import test from 'node:test';
import { clientIdentityForUrl, metadataForIdentity, requestHeadersForIdentity, requestHeadersForUrl, sanitizeNativeUserAgent, transitionClientIdentity } from '../electron/google-user-agent.ts';

const runtime = { chromeVersion: '156.0.8078.129', appVersion: '0.1.48', electronVersion: '45.7.0', platform: 'linux' as NodeJS.Platform, arch: 'x64' };

test('only WhatsApp hosts use Bagin identity; Google sign-in hosts remain native', () => {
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
  assert.equal(clientIdentityForUrl('https://chat.web.whatsapp.com/'), 'bagin');
  for (const url of ['https://accounts.google.com/', 'https://github.com/', 'https://chatgpt.com/', 'https://auth.openai.com/']) {
    assert.equal(clientIdentityForUrl(url), 'native', url);
  }

  const otherMetadata = metadataForIdentity(runtime, clientIdentityForUrl('https://web.whatsapp.com/')).userAgentMetadata;
  assert.deepEqual(otherMetadata.brands.map(({ brand }) => brand), ['Not_A Brand', 'Chromium', 'Bagin']);
  const originalHeaders = { cookie: 'session=present', 'User-Agent': 'Electron-default-UA' };
  assert.deepEqual(requestHeadersForIdentity(originalHeaders, 'Bagin-UA', otherMetadata)['User-Agent'], 'Bagin-UA');
  assert.equal(originalHeaders.cookie, 'session=present');
});

test('uses native identity by default outside the exact WhatsApp allowlist', () => {
  assert.equal(clientIdentityForUrl('https://google.com/'), 'native');
  assert.equal(clientIdentityForUrl('http://accounts.google.com/'), 'native');
  assert.equal(clientIdentityForUrl('https://accounts.google.com.evil.example/'), 'native');
  assert.equal(clientIdentityForUrl('https://notweb.whatsapp.com/'), 'native');
  assert.equal(clientIdentityForUrl('https://whatsapp.com/'), 'native');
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

test('excluded OAuth hosts keep request headers unchanged', () => {
  const input = { 'User-Agent': 'Electron default', 'Sec-CH-UA': 'runtime value', cookie: 'session=opaque' };
  const unchanged = requestHeadersForUrl('https://accounts.google.com/', input, 'Chrome override', metadataForIdentity(runtime, 'bagin').userAgentMetadata);
  assert.deepEqual(unchanged, input);
  assert.notEqual(unchanged, input);
});

test('identity transitions reset for Google and restore the existing Bagin identity afterward', () => {
  let current: 'bagin' | undefined;
  const actions: string[] = [];
  const transition = (url: string) => {
    const identity = clientIdentityForUrl(url);
    transitionClientIdentity(identity, current, () => actions.push('apply-bagin'), () => actions.push('reset-native'));
    current = identity === 'bagin' ? 'bagin' : undefined;
  };
  transition('https://web.whatsapp.com/');
  transition('https://accounts.google.com/');
  transition('https://web.whatsapp.com/');
  assert.deepEqual(actions, ['apply-bagin', 'reset-native', 'apply-bagin']);
});

test('redirects into WhatsApp do not install identity mid-chain', () => {
  let attached = 0;
  let current: 'bagin' | undefined;
  const identity = clientIdentityForUrl('https://web.whatsapp.com/login');
  transitionClientIdentity(identity, current, () => { attached += 1; }, () => {}, false);
  assert.equal(attached, 0);
  assert.equal(current, undefined);
  transitionClientIdentity(identity, current, () => { attached += 1; }, () => {}, true);
  assert.equal(attached, 1);
});

test('leaving WhatsApp invokes cleanup and clears the stored override state', () => {
  let current: 'bagin' | undefined = 'bagin';
  let detached = 0;
  const identity = clientIdentityForUrl('https://accounts.google.com/');
  transitionClientIdentity(identity, current, () => {}, () => { detached += 1; });
  current = undefined;
  assert.equal(detached, 1);
  assert.equal(current, undefined);
});

test('sanitizeNativeUserAgent removes Bagin and Electron tokens cleanly across platforms', () => {
  const cases = [
    [
      'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Bagin/0.1.81 Chrome/156.0.8078.129 Electron/45.7.0 Safari/537.36',
      'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/156.0.8078.129 Safari/537.36',
    ],
    [
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) bagin/0.1.81 Chrome/156.0.8078.129 electron/45.7.0 Safari/537.36',
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/156.0.8078.129 Safari/537.36',
    ],
    [
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Bagin/0.1.81  Chrome/156.0.8078.129  Electron/45.7.0 Safari/537.36',
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/156.0.8078.129 Safari/537.36',
    ],
  ] as const;

  for (const [raw, expected] of cases) {
    const cleaned = sanitizeNativeUserAgent(raw);
    assert.equal(cleaned, expected);
    assert.equal(/bagin|electron/i.test(cleaned), false);
    assert.equal(/\s{2,}/.test(cleaned), false);
    assert.equal(sanitizeNativeUserAgent(cleaned), cleaned);
  }
});
