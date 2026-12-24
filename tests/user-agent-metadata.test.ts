import assert from 'node:assert/strict';
import test from 'node:test';
import { acceptLanguageHeaderForLocale, acceptLanguagesForLocale, buildNativeLowEntropyClientHints, buildUserAgentMetadata, serializeLowEntropyClientHints } from '../electron/user-agent-metadata.ts';

test('client hints use the runtime Chromium version and Bagin app major without claiming Google Chrome', () => {
  const result = buildUserAgentMetadata({ chromeVersion: '156.0.8123.7', appVersion: '0.1.46', platform: 'linux', arch: 'x64' });
  assert.deepEqual(result.userAgentMetadata.brands, [
    { brand: 'Not_A Brand', version: '8' },
    { brand: 'Chromium', version: '156' },
    { brand: 'Bagin', version: '0' },
  ]);
  assert.equal(result.userAgentMetadata.fullVersionList[1].version, '156.0.8123.7');
  assert.equal(result.userAgentMetadata.fullVersionList[2].version, '0.1.46');
  assert.equal(result.userAgentMetadata.brands.some(({ brand }) => /google chrome/i.test(brand)), false);
  assert.equal(result.userAgentMetadata.platform, 'Linux');
  assert.equal(result.navigatorPlatform, 'Linux x86_64');
});

test('platform hints map Windows and macOS to their standard platform names', () => {
  assert.equal(buildUserAgentMetadata({ chromeVersion: '1.2.3.4', appVersion: '3.0.0', platform: 'win32', arch: 'x64' }).userAgentMetadata.platform, 'Windows');
  assert.equal(buildUserAgentMetadata({ chromeVersion: '1.2.3.4', appVersion: '3.0.0', platform: 'darwin', arch: 'arm64' }).userAgentMetadata.platform, 'macOS');
});

test('serializes honest low entropy headers consistent with navigator metadata', () => {
  const metadata = buildUserAgentMetadata({ chromeVersion: '156.0.8123.7', appVersion: '0.1.46', platform: 'linux', arch: 'x64' }).userAgentMetadata;
  assert.deepEqual(serializeLowEntropyClientHints(metadata), {
    'Sec-CH-UA': '"Not_A Brand";v="8", "Chromium";v="156", "Bagin";v="0"',
    'Sec-CH-UA-Mobile': '?0',
    'Sec-CH-UA-Platform': '"Linux"',
  });
});

test('builds a weighted Accept-Language list from the system locale', () => {
  assert.equal(acceptLanguagesForLocale('tr-TR'), 'tr-TR,tr,en-US,en');
  assert.equal(acceptLanguageHeaderForLocale('tr-TR'), 'tr-TR,tr;q=0.9,en-US;q=0.8,en;q=0.7');
});

test('native low-entropy client hints match Chromium navigator.userAgentData without claiming Bagin or Google Chrome', () => {
  assert.deepEqual(buildNativeLowEntropyClientHints({ chromeVersion: '156.0.8078.129', platform: 'linux' }), {
    'Sec-CH-UA': '"Not:A-Brand";v="8", "Chromium";v="156"',
    'Sec-CH-UA-Mobile': '?0',
    'Sec-CH-UA-Platform': '"Linux"',
  });
  assert.equal(buildNativeLowEntropyClientHints({ chromeVersion: '156.0.8078.129', platform: 'win32' })['Sec-CH-UA-Platform'], '"Windows"');
  assert.equal(buildNativeLowEntropyClientHints({ chromeVersion: '156.0.8078.129', platform: 'darwin' })['Sec-CH-UA-Platform'], '"macOS"');
});
