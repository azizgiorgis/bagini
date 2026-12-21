import assert from 'node:assert/strict';
import test from 'node:test';
import { buildNavigationErrorCopy, classifyNavigationError } from '../electron/navigation-error.ts';

test('classifies network and DNS failures accurately including -118 timeout fix', () => {
  for (const [errorCode, expectedKind, expectedName] of [
    [-106, 'offline', 'ERR_INTERNET_DISCONNECTED'],
    [-21, 'offline', 'ERR_NETWORK_CHANGED'],
    [-105, 'dns', 'ERR_NAME_NOT_RESOLVED'],
    [-102, 'offline', 'ERR_CONNECTION_REFUSED'],
    [-118, 'offline', 'ERR_CONNECTION_TIMED_OUT'],
  ] as const) {
    const result = classifyNavigationError(errorCode);
    assert.equal(result.kind, expectedKind);
    assert.equal(result.code, expectedName);
    assert.equal(result.retry, true);
    assert.equal(result.httpOnerisi, false);
  }
});

test('classifies certificate and TLS errors separately including -114 renegotiation', () => {
  const certificate = classifyNavigationError(-202);
  assert.equal(certificate.code, 'ERR_CERT_AUTHORITY_INVALID');
  assert.equal(certificate.kind, 'tls');
  assert.equal(certificate.httpOnerisi, false);

  const renegotiation = classifyNavigationError(-114);
  assert.equal(renegotiation.code, 'ERR_SSL_RENEGOTIATION_REQUESTED');
  assert.equal(renegotiation.kind, 'tls');
  assert.equal(renegotiation.httpOnerisi, false);

  const protocol = classifyNavigationError(-107);
  assert.equal(protocol.code, 'ERR_SSL_PROTOCOL_ERROR');
  assert.equal(protocol.kind, 'tls');
  assert.equal(protocol.httpOnerisi, true);
});

test('buildNavigationErrorCopy produces host-specific copy and checks for all key codes in TR and EN', () => {
  const cases = [
    ['ERR_CERT_AUTHORITY_INVALID', 'tls', 'back', 'danger'],
    ['ERR_CERT_DATE_INVALID', 'tls', 'back', 'danger'],
    ['ERR_CERT_COMMON_NAME_INVALID', 'tls', 'back', 'danger'],
    ['ERR_CERT_REVOKED', 'tls', 'back', 'danger'],
    ['ERR_NAME_NOT_RESOLVED', 'dns', 'retry', 'neutral'],
    ['ERR_INTERNET_DISCONNECTED', 'offline', 'retry', 'neutral'],
    ['ERR_CONNECTION_TIMED_OUT', 'offline', 'retry', 'warning'],
    ['ERR_CONNECTION_REFUSED', 'offline', 'retry', 'warning'],
  ] as const;

  const trTitles = new Set<string>();
  const enTitles = new Set<string>();

  for (const [code, kind, primaryAction, tone] of cases) {
    const trCopy = buildNavigationErrorCopy({ code, kind, host: 'example.test', language: 'tr' });
    const enCopy = buildNavigationErrorCopy({ code, kind, host: 'example.test', language: 'en' });

    assert.equal(trCopy.primaryAction, primaryAction, `TR primaryAction for ${code}`);
    assert.equal(enCopy.primaryAction, primaryAction, `EN primaryAction for ${code}`);
    assert.equal(trCopy.tone, tone, `TR tone for ${code}`);
    assert.equal(enCopy.tone, tone, `EN tone for ${code}`);
    assert.ok(trCopy.technical.length > 0);
    assert.ok(enCopy.technical.length > 0);
    assert.ok(trCopy.checks.length >= 2);
    assert.ok(enCopy.checks.length >= 2);
    if (code !== 'ERR_INTERNET_DISCONNECTED') {
      assert.ok(trCopy.title.includes('example.test'), `TR title missing host for ${code}`);
      assert.ok(enCopy.title.includes('example.test'), `EN title missing host for ${code}`);
    }
    trTitles.add(trCopy.title);
    enTitles.add(enCopy.title);
  }

  assert.equal(trTitles.size, cases.length);
  assert.equal(enTitles.size, cases.length);
});
