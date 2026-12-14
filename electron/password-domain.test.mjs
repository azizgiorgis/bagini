import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { parsePublicSuffixList, passwordDomainMatch, registrableDomain } from './password-domain.ts';

const rules = parsePublicSuffixList(readFileSync(new URL('./public_suffix_list.dat', import.meta.url), 'utf8'));
const singleLabelSuffix = [...rules.exact].find((rule) => !rule.includes('.'));

test('prefers an exact HTTPS origin while ignoring path differences', () => {
  assert.ok(singleLabelSuffix);
  const host = `login.fixture.${singleLabelSuffix}`;
  assert.equal(passwordDomainMatch(`https://${host}/sign-in`, `https://${host}/account`, rules), 'exact');
});

test('recognizes related subdomains using multi-part public suffixes', () => {
  const suffix = [...rules.exact].find((rule) => rule.split('.').length > 1);
  assert.ok(suffix);
  const domain = `fixture.${suffix}`;
  assert.equal(registrableDomain(`nested.login.${domain}`, rules), domain);
  assert.equal(passwordDomainMatch(`https://login.${domain}`, `https://${domain}/path`, rules), 'related');
});

test('rejects HTTP and unrelated registrable domains', () => {
  assert.ok(singleLabelSuffix);
  const firstDomain = `first.${singleLabelSuffix}`;
  const secondDomain = `second.${singleLabelSuffix}`;
  assert.equal(passwordDomainMatch(`http://login.${firstDomain}`, `https://${firstDomain}`, rules), 'none');
  assert.equal(passwordDomainMatch(`https://${firstDomain}`, `http://${firstDomain}`, rules), 'none');
  assert.equal(passwordDomainMatch(`https://${firstDomain}`, `https://${secondDomain}`, rules), 'none');
});
