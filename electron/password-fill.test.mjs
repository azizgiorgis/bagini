import assert from 'node:assert/strict';
import { test } from 'node:test';
import { detectCredentialFields } from './password-fill.ts';

function makeDocument(forms = []) {
  const view = {
    innerWidth: 1200,
    innerHeight: 800,
    getComputedStyle: (element) => ({ display: 'block', visibility: 'visible', opacity: '1', webkitTextSecurity: element?.webkitTextSecurity ?? 'none' }),
  };
  const html = { nodeType: 1, tagName: 'HTML', children: forms };
  const doc = { nodeType: 9, defaultView: view, documentElement: html, body: html };
  return { doc, html };
}

function makeForm(inputs = []) {
  const form = {
    nodeType: 1,
    tagName: 'FORM',
    children: inputs,
    getAttribute: () => null,
  };
  for (const input of inputs) {
    input.parentElement = form;
    input.form = form;
  }
  return form;
}

function makeInput(attributes = {}) {
  return {
    nodeType: 1,
    tagName: 'INPUT',
    children: [],
    labels: [],
    disabled: false,
    readOnly: false,
    hidden: false,
    tabIndex: 0,
    value: '',
    maxLength: -1,
    attributes,
    get type() { return attributes.type ?? 'text'; },
    get autocomplete() { return attributes.autocomplete ?? ''; },
    get inputMode() { return attributes.inputmode ?? ''; },
    hasAttribute(name) { return Object.hasOwn(attributes, name); },
    getAttribute(name) { return attributes[name] ?? null; },
    getBoundingClientRect() { return { left: 10, top: 10, right: 210, bottom: 42, width: 200, height: 32 }; },
  };
}

test('detects number and telephone identity fields with autocomplete disabled', () => {
  for (const type of ['number', 'tel']) {
    const identity = makeInput({ type, autocomplete: 'off' });
    const password = makeInput({ type: 'password', autocomplete: 'off' });
    const { doc } = makeDocument([makeForm([identity, password])]);
    const result = detectCredentialFields(doc, 'fill');
    assert.equal(result.usernameField, identity);
    assert.equal(result.passwordField, password);
  }
});

test('detects email and password fields with autocomplete disabled', () => {
  const email = makeInput({ type: 'email', autocomplete: 'off' });
  const password = makeInput({ type: 'password', autocomplete: 'off' });
  const { doc } = makeDocument([makeForm([email, password])]);
  const result = detectCredentialFields(doc, 'fill');
  assert.equal(result.usernameField, email);
  assert.equal(result.passwordField, password);
});

test('detects a masked password-type identity field before the real password field', () => {
  const identity = makeInput({ type: 'password', name: 'account', autocomplete: 'username', inputmode: 'numeric' });
  const password = makeInput({ type: 'password', name: 'password', autocomplete: 'current-password' });
  // The reveal control is a button, not a credential input, and must not alter field selection.
  const reveal = { nodeType: 1, tagName: 'BUTTON', children: [], getAttribute: () => null };
  const form = makeForm([identity, password]);
  form.children.splice(1, 0, reveal);
  reveal.parentElement = form;
  const { doc } = makeDocument([form]);
  const result = detectCredentialFields(doc, 'fill');
  assert.equal(result.usernameField, identity);
  assert.equal(result.passwordField, password);
  assert.equal(result.diagnostics.visibleInputCount, 2);
  assert.equal(result.diagnostics.typeCounts.password, 2);
  assert.equal(result.diagnostics.passwordCandidateCount, 2);
  assert.equal(result.diagnostics.selectedPasswordIndex, 1);
  assert.deepEqual(result.diagnostics.usernameCandidates, [{ index: 0, score: 133, selected: true, reason: 'identity-hint' }]);
});

test('does not mistake a password confirmation form for a login form', () => {
  const first = makeInput({ type: 'password', autocomplete: 'new-password' });
  const confirmation = makeInput({ type: 'password', name: 'confirmPassword' });
  const { doc } = makeDocument([makeForm([first, confirmation])]);
  const result = detectCredentialFields(doc, 'fill');
  assert.equal(result.usernameField, null);
  assert.equal(result.passwordField, null);
});

test('accepts CSS-masked text fields as username candidates', () => {
  const identity = makeInput({ type: 'text' });
  identity.webkitTextSecurity = 'disc';
  const password = makeInput({ type: 'password' });
  const { doc } = makeDocument([makeForm([identity, password])]);
  assert.equal(detectCredentialFields(doc, 'fill').usernameField, identity);
});

test('detects a text username associated with a password by form structure', () => {
  const username = makeInput({ autocomplete: 'off' });
  const password = makeInput({ type: 'password', autocomplete: 'off' });
  const { doc } = makeDocument([makeForm([password, username])]);
  const result = detectCredentialFields(doc, 'fill');
  assert.equal(result.usernameField, username);
  assert.equal(result.passwordField, password);
});

test('detects a username-only multi-step login form', () => {
  const username = makeInput({ autocomplete: 'username' });
  const { doc } = makeDocument([makeForm([username])]);
  const result = detectCredentialFields(doc, 'fill');
  assert.equal(result.usernameField, username);
  assert.equal(result.passwordField, null);
});

test('re-scans a form added after initial page load', () => {
  const { doc, html } = makeDocument();
  assert.equal(detectCredentialFields(doc, 'fill').usernameField, null);
  const username = makeInput({ type: 'email', autocomplete: 'off' });
  html.children.push(makeForm([username]));
  assert.equal(detectCredentialFields(doc, 'fill').usernameField, username);
});

test('detects a credential form inside an iframe document', () => {
  const username = makeInput({ autocomplete: 'username' });
  const password = makeInput({ type: 'password', autocomplete: 'current-password' });
  const { doc } = makeDocument([makeForm([username, password])]);
  const result = detectCredentialFields(doc, 'fill');
  assert.equal(result.usernameField, username);
  assert.equal(result.passwordField, password);
});

test('detects inputs inside an open shadow root', () => {
  const username = makeInput({ autocomplete: 'off' });
  const password = makeInput({ type: 'password', autocomplete: 'current-password' });
  const form = makeForm([username, password]);
  const shadowRoot = { nodeType: 11, children: [form] };
  const host = { nodeType: 1, tagName: 'LOGIN-FORM', children: [], shadowRoot };
  const { doc } = makeDocument([host]);
  const result = detectCredentialFields(doc, 'fill');
  assert.equal(result.usernameField, username);
  assert.equal(result.passwordField, password);
});

test('detects a credential form inside modal content', () => {
  const email = makeInput({ type: 'email', autocomplete: 'off' });
  const password = makeInput({ type: 'password', autocomplete: 'off' });
  const modal = { nodeType: 1, tagName: 'DIALOG', children: [makeForm([email, password])] };
  const { doc } = makeDocument([modal]);
  const result = detectCredentialFields(doc, 'fill');
  assert.equal(result.usernameField, email);
  assert.equal(result.passwordField, password);
});

test('does not classify a search-only page as a credential form', () => {
  const search = makeInput({ type: 'search', autocomplete: 'off' });
  const { doc } = makeDocument([makeForm([search])]);
  const result = detectCredentialFields(doc, 'fill');
  assert.equal(result.usernameField, null);
  assert.equal(result.passwordField, null);
});

test('does not classify an unlabelled text input as a multi-step login field', () => {
  const text = makeInput({ autocomplete: 'off' });
  const { doc } = makeDocument([makeForm([text])]);
  const result = detectCredentialFields(doc, 'fill');
  assert.equal(result.usernameField, null);
  assert.equal(result.passwordField, null);
});
