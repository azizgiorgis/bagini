import assert from 'node:assert/strict';
import test from 'node:test';
import { classifyNavigationError } from '../electron/navigation-error.ts';

test('classifies network and DNS failures without offering an HTTP downgrade', () => {
  for (const [errorCode, expectedKind, expectedName] of [
    [-106, 'offline', 'ERR_INTERNET_DISCONNECTED'],
    [-21, 'offline', 'ERR_NETWORK_CHANGED'],
    [-105, 'dns', 'ERR_NAME_NOT_RESOLVED'],
    [-102, 'offline', 'ERR_CONNECTION_REFUSED'],
  ] as const) {
    const result = classifyNavigationError(errorCode);
    assert.equal(result.kind, expectedKind);
    assert.equal(result.code, expectedName);
    assert.equal(result.retry, true);
    assert.equal(result.httpOnerisi, false);
  }
});

test('classifies certificate and TLS errors separately', () => {
  const certificate = classifyNavigationError(-202);
  assert.equal(certificate.code, 'ERR_CERT_AUTHORITY_INVALID');
  assert.equal(certificate.kind, 'tls');
  assert.equal(certificate.httpOnerisi, false);

  const protocol = classifyNavigationError(-107);
  assert.equal(protocol.code, 'ERR_SSL_PROTOCOL_ERROR');
  assert.equal(protocol.kind, 'tls');
  assert.equal(protocol.httpOnerisi, true);
});
