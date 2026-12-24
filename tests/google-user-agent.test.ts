import assert from 'node:assert/strict';
import test from 'node:test';
import { applyNativeRequestHeaders, clientIdentityForUrl, GOOGLE_AUTH_NATIVE_HOSTS, isGoogleAuthNativeHost, isGoogleAuthNativeUrl, metadataForIdentity, requestHeadersForIdentity, requestHeadersForUrl, sanitizeNativeUserAgent, shouldResetNativeFrameIdentity, transitionClientIdentity } from '../electron/google-user-agent.ts';
import { authPopupAllowed, classifyWindowOpenForAuthPopup, parseAuthPopupFeatures, sanitizeUrlForDiagnostic } from '../electron/auth-popup.ts';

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

test('authPopupAllowed handles claude.ai OAuth initiation and callback while blocking untrusted origins', () => {
  const opener = 'claude.ai';
  for (const allowedOpen of [
    '',
    'about:blank',
    'https://accounts.google.com/o/oauth2/v2/auth?client_id=abc&state=xyz',
    'https://claude.ai/api/auth/google',
    'https://auth.claude.ai/oauth2/authorize?client_id=1',
    'https://app.firebaseapp.com/__/auth/handler',
  ]) {
    assert.equal(authPopupAllowed(allowedOpen, opener, 'open'), true, `open should allow ${allowedOpen}`);
  }

  for (const blockedOpen of [
    'https://claude.ai/chats/123',
    'http://claude.ai/api/auth/google',
    'https://evil.com/auth',
    'https://claude.ai.evil.com/auth',
    'javascript:alert(1)',
    'file:///etc/passwd',
  ]) {
    assert.equal(authPopupAllowed(blockedOpen, opener, 'open'), false, `open should block ${blockedOpen}`);
  }

  // Distinct tenants on shared hosting suffixes must never be treated as same-site.
  assert.equal(authPopupAllowed('https://evil.github.io/auth', 'good.github.io', 'open'), false);
  assert.equal(authPopupAllowed('https://other.firebaseapp.com/login', 'app.firebaseapp.com', 'open'), false);
  assert.equal(authPopupAllowed('https://other.firebaseapp.com/callback', 'app.firebaseapp.com', 'navigate'), false);

  for (const allowedNavigate of [
    'https://claude.ai/api/auth/google/callback?code=1&state=2',
    'https://claude.ai/',
    'https://www.claude.ai/login',
    'https://accounts.google.com/v3/signin/accountchooser',
    'https://app.firebaseapp.com/__/auth/handler',
  ]) {
    assert.equal(authPopupAllowed(allowedNavigate, opener, 'navigate'), true, `navigate should allow ${allowedNavigate}`);
  }

  for (const blockedNavigate of [
    'https://evil.com/callback',
    'http://claude.ai/callback',
    'javascript:alert(1)',
    'file:///etc/passwd',
  ]) {
    assert.equal(authPopupAllowed(blockedNavigate, opener, 'navigate'), false, `navigate should block ${blockedNavigate}`);
  }
});

test('parseAuthPopupFeatures accepts numeric, inner*, and explicit popup flags while rejecting invalid values', () => {
  assert.deepEqual(parseAuthPopupFeatures('width=500,height=600'), { width: 500, height: 600 });
  assert.deepEqual(parseAuthPopupFeatures('width=512.5,height=640.5'), { width: 513, height: 641 });
  assert.deepEqual(parseAuthPopupFeatures('innerWidth=520,innerHeight=620'), { width: 520, height: 620 });
  assert.deepEqual(parseAuthPopupFeatures('popup'), { width: 520, height: 640 });
  assert.deepEqual(parseAuthPopupFeatures('popup=yes'), { width: 520, height: 640 });
  assert.deepEqual(parseAuthPopupFeatures('popup=1'), { width: 520, height: 640 });

  for (const invalid of ['', 'noopener', 'popup=no', 'width=0,height=600', 'width=20000,height=600']) {
    assert.equal(parseAuthPopupFeatures(invalid), null, `should reject ${JSON.stringify(invalid)}`);
  }
});

test('classifyWindowOpenForAuthPopup supports FedCM fallback gesture window and emits exact diagnostic reasons', () => {
  const allowedByFallbackGesture = classifyWindowOpenForAuthPopup({
    url: 'https://claude.ai/api/auth/google',
    openerHost: 'claude.ai',
    disposition: 'new-window',
    features: 'width=500,height=600',
    gestureAgeMs: 2500,
    popupsAllowed: false,
  });
  assert.equal(allowedByFallbackGesture.decision, 'allow-auth-popup');
  assert.equal(allowedByFallbackGesture.generalUserGesture, false);
  assert.equal(allowedByFallbackGesture.authUserGesture, true);
  assert.equal(allowedByFallbackGesture.diagnosticReason, null);

  const allowedBySitePermission = classifyWindowOpenForAuthPopup({
    url: 'https://accounts.google.com/o/oauth2/v2/auth',
    openerHost: 'claude.ai',
    disposition: 'new-window',
    features: 'popup',
    gestureAgeMs: 10_000,
    popupsAllowed: true,
  });
  assert.equal(allowedBySitePermission.decision, 'allow-auth-popup');
  assert.equal(allowedBySitePermission.diagnosticReason, null);

  assert.equal(classifyWindowOpenForAuthPopup({
    url: 'https://accounts.google.com/o/oauth2/v2/auth',
    openerHost: 'claude.ai',
    disposition: 'new-window',
    features: 'width=500,height=600',
    gestureAgeMs: 6000,
    popupsAllowed: false,
  }).diagnosticReason, 'no-user-gesture');

  assert.equal(classifyWindowOpenForAuthPopup({
    url: 'https://accounts.google.com/o/oauth2/v2/auth',
    openerHost: 'claude.ai',
    disposition: 'new-window',
    features: '',
    gestureAgeMs: 100,
    popupsAllowed: false,
  }).diagnosticReason, 'missing-popup-features');

  assert.equal(classifyWindowOpenForAuthPopup({
    url: 'https://accounts.google.com/o/oauth2/v2/auth',
    openerHost: 'claude.ai',
    disposition: 'foreground-tab',
    features: 'width=500,height=600',
    gestureAgeMs: 100,
    popupsAllowed: false,
  }).diagnosticReason, 'disposition-not-new-window');

  assert.equal(classifyWindowOpenForAuthPopup({
    url: 'https://evil.example/oauth',
    openerHost: 'claude.ai',
    disposition: 'new-window',
    features: 'width=500,height=600',
    gestureAgeMs: 100,
    popupsAllowed: false,
  }).diagnosticReason, 'url-not-allowed');

  const automatedBlank = classifyWindowOpenForAuthPopup({
    url: 'about:blank',
    openerHost: '127.0.0.1',
    disposition: 'foreground-tab',
    features: '',
    gestureAgeMs: Number.POSITIVE_INFINITY,
    popupsAllowed: false,
  });
  assert.equal(automatedBlank.decision, 'fallback');
  assert.equal(automatedBlank.generalUserGesture, false);
  assert.equal(automatedBlank.diagnosticReason, 'disposition-not-new-window');
});

test('sanitizeUrlForDiagnostic strips query strings and fragments', () => {
  assert.deepEqual(
    sanitizeUrlForDiagnostic('https://claude.ai/api/auth/google/callback?code=secret&state=123#access_token=xyz'),
    { target: 'https://claude.ai/api/auth/google/callback', host: 'claude.ai' },
  );
  assert.deepEqual(sanitizeUrlForDiagnostic('about:blank'), { target: 'about:blank', host: 'about:blank' });
  assert.deepEqual(sanitizeUrlForDiagnostic('javascript:alert(1)'), { target: 'javascript://', host: 'javascript' });
  assert.deepEqual(sanitizeUrlForDiagnostic('not a url'), { target: 'invalid-url', host: 'invalid' });
});

test('GOOGLE_AUTH_NATIVE_HOSTS matches exact hosts and subdomains without catching look-alikes or other sites', () => {
  assert.deepEqual(GOOGLE_AUTH_NATIVE_HOSTS, [
    'accounts.google.com',
    'accounts.youtube.com',
    'consent.google.com',
    'myaccount.google.com',
    'ogs.google.com',
    'gds.google.com',
  ]);
  for (const host of [
    'accounts.google.com',
    'sub.accounts.google.com',
    'ACCOUNTS.YOUTUBE.COM.',
    'consent.google.com',
    'myaccount.google.com',
    'ogs.google.com',
    'gds.google.com',
  ]) {
    assert.equal(isGoogleAuthNativeHost(host), true, `should match ${host}`);
    assert.equal(isGoogleAuthNativeUrl(`https://${host.replace(/\.$/, '').toLowerCase()}/signin`), true, `URL should match ${host}`);
  }
  for (const host of [
    'accounts.google.com.evil.example',
    'notaccounts.google.com',
    'google.com',
    'facebook.com',
    'accounts.meta.com',
    'claude.ai',
    'web.whatsapp.com',
  ]) {
    assert.equal(isGoogleAuthNativeHost(host), false, `should NOT match ${host}`);
    assert.equal(isGoogleAuthNativeUrl(`https://${host}/`), false, `URL should NOT match ${host}`);
  }
  assert.equal(isGoogleAuthNativeUrl('file:///accounts.google.com/'), false);
  assert.equal(isGoogleAuthNativeUrl('not-a-url'), false);
});

test('applyNativeRequestHeaders gives Google auth hosts weighted Accept-Language and low-entropy Client Hints without touching User-Agent', () => {
  const hints = {
    'Sec-CH-UA': '"Not:A-Brand";v="8", "Chromium";v="156"',
    'Sec-CH-UA-Mobile': '?0',
    'Sec-CH-UA-Platform': '"Linux"',
  };
  const acceptLanguage = 'tr-TR,tr;q=0.9,en-US;q=0.8,en;q=0.7';

  // Google auth hosts: UA and cookies are never rewritten; hints and weighted Accept-Language are added over HTTPS.
  for (const domain of GOOGLE_AUTH_NATIVE_HOSTS) {
    const googleInput = { 'User-Agent': 'Clean-Chrome-UA', Cookie: 'SID=1', 'Accept-Language': 'tr' };
    const googleOut = applyNativeRequestHeaders(`https://${domain}/signin/`, googleInput, hints, acceptLanguage);
    assert.equal(googleOut['User-Agent'], 'Clean-Chrome-UA', domain);
    assert.equal(googleOut.Cookie, 'SID=1', domain);
    assert.equal(googleOut['Accept-Language'], acceptLanguage, domain);
    assert.equal(googleOut['Sec-CH-UA'], hints['Sec-CH-UA'], domain);
    assert.equal(googleOut['Sec-CH-UA-Mobile'], '?0', domain);
    assert.equal(googleOut['Sec-CH-UA-Platform'], '"Linux"', domain);
    assert.equal(/bagin|electron/i.test(JSON.stringify(googleOut)), false, domain);
  }
  assert.equal('Sec-CH-UA' in applyNativeRequestHeaders('http://accounts.google.com/', {}, hints, acceptLanguage), false);

  // Other native HTTPS sites (Meta, Facebook, Claude): keep low-entropy Client Hints and weighted Accept-Language.
  for (const url of ['https://accounts.meta.com/', 'https://facebook.com/', 'https://claude.ai/']) {
    const input = { 'User-Agent': 'Chrome-UA', Cookie: 'SID=1', 'Accept-Language': 'tr' };
    const result = applyNativeRequestHeaders(url, input, hints, acceptLanguage);
    assert.equal(result['User-Agent'], 'Chrome-UA', url);
    assert.equal(result.Cookie, 'SID=1', url);
    assert.equal(result['Accept-Language'], acceptLanguage, url);
    assert.equal(result['Sec-CH-UA'], hints['Sec-CH-UA'], url);
    assert.equal(result['Sec-CH-UA-Mobile'], '?0', url);
    assert.equal(result['Sec-CH-UA-Platform'], '"Linux"', url);
  }

  // Existing Sec-CH-UA header (case-insensitive) is preserved verbatim on non-Google sites.
  const preserved = applyNativeRequestHeaders('https://claude.ai/', { 'sec-ch-ua': '"Custom";v="1"' }, hints, 'tr-TR,tr;q=0.9');
  assert.equal(preserved['sec-ch-ua'], '"Custom";v="1"');
  assert.equal('Sec-CH-UA' in preserved, false);

  // Plain HTTP never receives Sec-CH-UA headers.
  const httpResult = applyNativeRequestHeaders('http://example.org/', { 'Accept-Language': 'tr' }, hints, 'tr-TR,tr;q=0.9');
  assert.equal('Sec-CH-UA' in httpResult, false);
  assert.equal(httpResult['Accept-Language'], 'tr-TR,tr;q=0.9');

  // WhatsApp ('bagin' identity) stays untouched by native header helper.
  const whatsappInput = { 'Accept-Language': 'en' };
  const whatsappOut = applyNativeRequestHeaders('https://web.whatsapp.com/', whatsappInput, hints, 'tr-TR,tr;q=0.9');
  assert.deepEqual(whatsappOut, whatsappInput);
  assert.notEqual(whatsappOut, whatsappInput);
});

test('shouldResetNativeFrameIdentity gates resets strictly to main-frame native navigations', () => {
  for (const url of [
    'https://accounts.google.com/ServiceLogin',
    'https://ogs.google.com/widget/app',
    'https://www.google.com/',
    'about:blank',
  ]) {
    assert.equal(shouldResetNativeFrameIdentity({ url, isMainFrame: false }), false, `subframe ${url}`);
    assert.equal(shouldResetNativeFrameIdentity({ url }), false, `missing isMainFrame ${url}`);
    assert.equal(shouldResetNativeFrameIdentity({ url, isMainFrame: true }), true, `mainframe ${url}`);
  }
  assert.equal(shouldResetNativeFrameIdentity({ url: 'https://web.whatsapp.com/', isMainFrame: true }), false);
  assert.equal(shouldResetNativeFrameIdentity({ url: 'https://web.whatsapp.com/', isMainFrame: false }), false);
});

test('native and Google auth navigations never trigger setUserAgent transitions when no bagin override is active', () => {
  let current: 'bagin' | undefined;
  const setUserAgentCalls: string[] = [];
  const navigate = (url: string) => {
    const identity = clientIdentityForUrl(url);
    transitionClientIdentity(identity, current, () => {
      setUserAgentCalls.push(`apply:${url}`);
      current = 'bagin';
    }, () => {
      if (current === 'bagin') {
        setUserAgentCalls.push(`reset:${url}`);
      }
      current = undefined;
    });
  };
  for (const url of [
    'https://www.youtube.com/',
    ...GOOGLE_AUTH_NATIVE_HOSTS.map((host) => `https://${host}/`),
    'https://www.google.com/',
    'https://claude.ai/',
    'https://accounts.google.com/o/oauth2/v2/auth',
  ]) {
    navigate(url);
  }
  assert.deepEqual(setUserAgentCalls, []);
});
