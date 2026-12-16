import assert from 'node:assert/strict';
import test from 'node:test';
import { buildUserAgentMetadata } from '../electron/user-agent-metadata.ts';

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
