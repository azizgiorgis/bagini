import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { applyNativeRequestHeaders, clientIdentityForUrl, firefoxUserAgentForPlatform, GOOGLE_AUTH_NATIVE_HOSTS, isGoogleAuthNativeHost, isGoogleAuthNativeUrl, metadataForIdentity, requestHeadersForIdentity, requestHeadersForUrl, sanitizeDefaultSessionRequestHeaders, sanitizeNativeUserAgent, shouldResetNativeFrameIdentity, stripGoogleAuthClientHintResponseHeaders, transitionClientIdentity } from '../electron/google-user-agent.ts';
import { executeGoogleAuthRecoveryAction, GOOGLE_AUTH_RESET_ORIGINS, GOOGLE_SIGNIN_FALLBACK_URL, isAllowedGoogleContinueUrl, isGoogleAuthCookieDomain, isGoogleSigninRejectedUrl, resetGoogleAuthCookiesAndStorage, resolveGoogleAuthRecoveryTargets, validateExternalAuthRecoveryUrl, type GoogleAuthCookieRecord, type GoogleAuthSessionLike } from '../electron/google-auth-recovery.ts';
import { buildNativeLowEntropyClientHints } from '../electron/user-agent-metadata.ts';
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

test('firefoxUserAgentForPlatform returns platform-specific Firefox 162 desktop UA without Chrome/Electron/Bagin tokens', () => {
  const cases: Array<[NodeJS.Platform, string, string]> = [
    ['linux', 'x64', 'Mozilla/5.0 (X11; Linux x86_64; rv:162.0) Gecko/20100101 Firefox/162.0'],
    ['linux', 'arm64', 'Mozilla/5.0 (X11; Linux aarch64; rv:162.0) Gecko/20100101 Firefox/162.0'],
    ['win32', 'x64', 'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:162.0) Gecko/20100101 Firefox/162.0'],
    ['win32', 'ia32', 'Mozilla/5.0 (Windows NT 10.0; rv:162.0) Gecko/20100101 Firefox/162.0'],
    ['darwin', 'arm64', 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10.15; rv:162.0) Gecko/20100101 Firefox/162.0'],
    ['darwin', 'x64', 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10.15; rv:162.0) Gecko/20100101 Firefox/162.0'],
  ];
  for (const [platform, arch, expected] of cases) {
    const ua = firefoxUserAgentForPlatform(platform, arch);
    assert.equal(ua, expected, `${platform}/${arch}`);
    assert.equal(/chrome|electron|bagin/i.test(ua), false, `${platform}/${arch}`);
  }
});

test('applyNativeRequestHeaders sends Firefox UA with zero Sec-CH-UA* on Google auth hosts and keeps low-entropy Client Hints elsewhere', () => {
  const hints = {
    'Sec-CH-UA': '"Not:A-Brand";v="8", "Chromium";v="156"',
    'Sec-CH-UA-Mobile': '?0',
    'Sec-CH-UA-Platform': '"Linux"',
  };
  const acceptLanguage = 'tr-TR,tr;q=0.9,en-US;q=0.8,en;q=0.7';
  const firefoxUa = firefoxUserAgentForPlatform('linux', 'x64');

  // Google auth hosts: Firefox UA, weighted Accept-Language, cookies preserved, ALL Sec-CH-UA* headers stripped.
  for (const domain of GOOGLE_AUTH_NATIVE_HOSTS) {
    const googleInput = {
      'User-Agent': 'Clean-Chrome-UA',
      Cookie: 'SID=1',
      'Accept-Language': 'tr',
      'Sec-CH-UA': '"Chromium";v="156"',
      'sec-ch-ua-mobile': '?0',
      'Sec-CH-UA-Platform': '"Linux"',
      'Sec-CH-UA-Full-Version-List': '"Chromium";v="156.0.8078.129"',
    };
    const googleOut = applyNativeRequestHeaders(`https://${domain}/signin/`, googleInput, hints, acceptLanguage, firefoxUa);
    assert.equal(googleOut['User-Agent'], firefoxUa, domain);
    assert.equal(googleOut.Cookie, 'SID=1', domain);
    assert.equal(googleOut['Accept-Language'], acceptLanguage, domain);
    assert.equal(Object.keys(googleOut).some((key) => key.toLowerCase().startsWith('sec-ch-ua')), false, domain);
    assert.equal(/chrome|bagin|electron/i.test(googleOut['User-Agent']), false, domain);
  }
  const googleHttpOut = applyNativeRequestHeaders(
    'http://accounts.google.com/',
    { 'User-Agent': 'Clean-Chrome-UA', 'Sec-CH-UA': '"Chromium";v="156"' },
    hints,
    acceptLanguage,
    firefoxUa,
  );
  assert.equal(googleHttpOut['User-Agent'], firefoxUa);
  assert.equal(googleHttpOut['Accept-Language'], acceptLanguage);
  assert.equal(Object.keys(googleHttpOut).some((key) => key.toLowerCase().startsWith('sec-ch-ua')), false);

  // Other native HTTPS sites (Meta, Facebook, Claude): keep Chrome UA, low-entropy Client Hints and weighted Accept-Language.
  for (const url of ['https://accounts.meta.com/', 'https://facebook.com/', 'https://claude.ai/']) {
    const input = { 'User-Agent': 'Chrome-UA', Cookie: 'SID=1', 'Accept-Language': 'tr' };
    const result = applyNativeRequestHeaders(url, input, hints, acceptLanguage, firefoxUa);
    assert.equal(result['User-Agent'], 'Chrome-UA', url);
    assert.equal(result.Cookie, 'SID=1', url);
    assert.equal(result['Accept-Language'], acceptLanguage, url);
    assert.equal(result['Sec-CH-UA'], hints['Sec-CH-UA'], url);
    assert.equal(result['Sec-CH-UA-Mobile'], '?0', url);
    assert.equal(result['Sec-CH-UA-Platform'], '"Linux"', url);
  }

  // Existing Sec-CH-UA header (case-insensitive) is preserved verbatim on non-Google sites.
  const preserved = applyNativeRequestHeaders('https://claude.ai/', { 'sec-ch-ua': '"Custom";v="1"' }, hints, 'tr-TR,tr;q=0.9', firefoxUa);
  assert.equal(preserved['sec-ch-ua'], '"Custom";v="1"');
  assert.equal('Sec-CH-UA' in preserved, false);

  // Plain HTTP non-Google site never receives Sec-CH-UA headers.
  const httpResult = applyNativeRequestHeaders('http://example.org/', { 'Accept-Language': 'tr' }, hints, 'tr-TR,tr;q=0.9', firefoxUa);
  assert.equal('Sec-CH-UA' in httpResult, false);
  assert.equal(httpResult['Accept-Language'], 'tr-TR,tr;q=0.9');

  // WhatsApp ('bagin' identity) stays untouched by native header helper.
  const whatsappInput = { 'Accept-Language': 'en' };
  const whatsappOut = applyNativeRequestHeaders('https://web.whatsapp.com/', whatsappInput, hints, 'tr-TR,tr;q=0.9', firefoxUa);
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

test('header sanitization prevents Electron/Bagin leaks and UA/Sec-CH-UA contradictions on *.google.com redirects', () => {
  const hints = {
    'Sec-CH-UA': '"Not:A-Brand";v="8", "Chromium";v="156"',
    'Sec-CH-UA-Mobile': '?0',
    'Sec-CH-UA-Platform': '"Linux"',
  };
  const chromeUa = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/156.0.8078.129 Safari/537.36';
  const firefoxUa = firefoxUserAgentForPlatform('linux', 'x64');

  // Default session sanitizer strips Electron/Bagin/Bagini tokens and leaked Sec-CH-UA headers.
  const sanitizedDefault = sanitizeDefaultSessionRequestHeaders({
    'User-Agent': 'Mozilla/5.0 (X11; Linux x86_64) Bagini/0.1.98 Chrome/156.0.0.0 Electron/45.7.0 Safari/537.36',
    'Sec-CH-UA': '"Chromium";v="156", "Bagin";v="0"',
    Accept: '*/*',
  }, chromeUa);
  assert.equal(/bagin|electron/i.test(sanitizedDefault['User-Agent']), false);
  assert.equal('Sec-CH-UA' in sanitizedDefault, false);
  assert.equal(sanitizedDefault.Accept, '*/*');

  // On *.google.com redirects outside GOOGLE_AUTH_NATIVE_HOSTS, Firefox UA or stale Bagin/Windows Sec-CH-UA is reconciled to native Chrome + Linux hints.
  const googleRedirectHeaders = applyNativeRequestHeaders(
    'https://mail.google.com/mail/u/0/',
    {
      'User-Agent': firefoxUa,
      'Sec-CH-UA': '"Not_A Brand";v="8", "Chromium";v="156", "Bagin";v="0"',
      'Sec-CH-UA-Platform': '"Windows"',
    },
    hints,
    'tr-TR,tr;q=0.9',
    firefoxUa,
    chromeUa,
  );
  assert.equal(googleRedirectHeaders['User-Agent'], chromeUa);
  assert.equal(googleRedirectHeaders['Sec-CH-UA'], hints['Sec-CH-UA']);
  assert.equal(googleRedirectHeaders['Sec-CH-UA-Platform'], '"Linux"');

  // Accept-CH and Critical-CH response headers are stripped on Google auth responses.
  const stripped = stripGoogleAuthClientHintResponseHeaders({
    'Accept-CH': ['Sec-CH-UA-Model, Sec-CH-UA-Full-Version-List'],
    'critical-ch': ['Sec-CH-UA-Platform'],
    'Content-Type': ['text/html'],
  });
  assert.equal(stripped.changed, true);
  assert.deepEqual(stripped.responseHeaders, { 'Content-Type': ['text/html'] });
});

test('Google signin/rejected detection and open-redirect-safe recovery target resolution', () => {
  assert.equal(isGoogleSigninRejectedUrl('https://accounts.google.com/v3/signin/rejected?dsh=S-123&rrk=47'), true);
  assert.equal(isGoogleSigninRejectedUrl('https://accounts.google.com/signin/rejected'), true);
  assert.equal(isGoogleSigninRejectedUrl('https://accounts.google.com/v3/signin/identifier'), false);
  assert.equal(isGoogleSigninRejectedUrl('https://accounts.google.com.evil.example/v3/signin/rejected'), false);
  assert.equal(isGoogleSigninRejectedUrl('javascript:alert(1)'), false);

  // Allowed continue URLs are strictly HTTPS Google/YouTube origins without credentials.
  assert.equal(isAllowedGoogleContinueUrl('https://mail.google.com/mail/u/0/'), true);
  assert.equal(isAllowedGoogleContinueUrl('https://www.youtube.com/'), true);
  assert.equal(isAllowedGoogleContinueUrl('https://evil.example/phish'), false);
  assert.equal(isAllowedGoogleContinueUrl('http://mail.google.com/'), false);
  assert.equal(isAllowedGoogleContinueUrl('https://user:pass@mail.google.com/'), false);
  assert.equal(isAllowedGoogleContinueUrl('https://accounts.google.com/v3/signin/rejected'), false);

  // Open-redirect attempts in continue= fall back safely to ServiceLogin.
  const phishingRejected = 'https://accounts.google.com/v3/signin/rejected?continue=https%3A%2F%2Fevil.example%2Fsteal';
  const safeFallback = resolveGoogleAuthRecoveryTargets({ rejectedUrl: phishingRejected });
  assert.equal(safeFallback.retryUrl, GOOGLE_SIGNIN_FALLBACK_URL);
  assert.equal(safeFallback.externalUrl, GOOGLE_SIGNIN_FALLBACK_URL);

  // Valid Google continue= is preserved safely on ServiceLogin.
  const gmailRejected = 'https://accounts.google.com/v3/signin/rejected?continue=https%3A%2F%2Fmail.google.com%2Fmail%2Fu%2F0%2F';
  const gmailRecovery = resolveGoogleAuthRecoveryTargets({ rejectedUrl: gmailRejected });
  assert.equal(gmailRecovery.retryUrl, 'https://accounts.google.com/ServiceLogin?continue=https%3A%2F%2Fmail.google.com%2Fmail%2Fu%2F0%2F');
  assert.equal(gmailRecovery.externalUrl, gmailRecovery.retryUrl);

  // Pre-rejected accounts.google.com OAuth URL + trusted opener URL in popup recovery.
  const oauthEntry = 'https://accounts.google.com/o/oauth2/v2/auth?client_id=abc&redirect_uri=https%3A%2F%2Fclaude.ai%2Fcallback';
  const popupRecovery = resolveGoogleAuthRecoveryTargets({
    rejectedUrl: phishingRejected,
    lastPreRejectedUrl: oauthEntry,
    openerUrl: 'https://claude.ai/login',
  });
  assert.equal(popupRecovery.retryUrl, oauthEntry);
  assert.equal(popupRecovery.externalUrl, 'https://claude.ai/login');
  assert.equal(popupRecovery.trustedOpenerOrigin, 'https://claude.ai');

  // External URL validator rejects untrusted origins, non-HTTPS, credentials, and rejected URLs.
  assert.equal(validateExternalAuthRecoveryUrl('https://claude.ai/login', { trustedOpenerOrigin: 'https://claude.ai' }), 'https://claude.ai/login');
  assert.equal(validateExternalAuthRecoveryUrl('https://evil.example/login', { trustedOpenerOrigin: 'https://claude.ai' }), null);
  assert.equal(validateExternalAuthRecoveryUrl('javascript:alert(1)'), null);
  assert.equal(validateExternalAuthRecoveryUrl('https://accounts.google.com/v3/signin/rejected'), null);
});

test('cold-start Google & *.google.com requests never leak Electron/Bagin or contradict UA vs Sec-CH-UA across platforms', () => {
  const platforms: Array<{ platform: NodeJS.Platform; arch: string; chromeUa: string; expectedPlatformHint: string }> = [
    {
      platform: 'linux',
      arch: 'x64',
      chromeUa: 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/156.0.8078.129 Safari/537.36',
      expectedPlatformHint: '"Linux"',
    },
    {
      platform: 'win32',
      arch: 'x64',
      chromeUa: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/156.0.8078.129 Safari/537.36',
      expectedPlatformHint: '"Windows"',
    },
    {
      platform: 'darwin',
      arch: 'arm64',
      chromeUa: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/156.0.8078.129 Safari/537.36',
      expectedPlatformHint: '"macOS"',
    },
  ];
  const googleRedirectUrls = [
    'https://www.google.com/search?q=bagin',
    'https://mail.google.com/mail/u/0/',
    'https://drive.google.com/drive/my-drive',
    'https://docs.google.com/document/u/0/',
    'https://apis.google.com/js/api.js',
  ];

  for (const { platform, arch, chromeUa, expectedPlatformHint } of platforms) {
    const hints = buildNativeLowEntropyClientHints({ chromeVersion: '156.0.8078.129', platform });
    const firefoxUa = firefoxUserAgentForPlatform(platform, arch);
    const electronTaintedUa = `${chromeUa} Bagin/0.1.98 Electron/45.7.0`;

    // 1. Auth native hosts: Firefox UA, zero Sec-CH-UA*, zero Electron/Bagin tokens.
    for (const host of GOOGLE_AUTH_NATIVE_HOSTS) {
      const out = applyNativeRequestHeaders(
        `https://${host}/v3/signin/identifier`,
        {
          'User-Agent': electronTaintedUa,
          'Sec-CH-UA': '"Not_A Brand";v="8", "Chromium";v="156", "Bagin";v="0"',
          'Sec-CH-UA-Platform': '"Windows"',
          'Sec-CH-UA-Full-Version-List': '"Chromium";v="156.0.8078.129", "Electron";v="45.7.0"',
        },
        hints,
        'tr-TR,tr;q=0.9',
        firefoxUa,
        chromeUa,
      );
      assert.equal(out['User-Agent'], firefoxUa);
      assert.equal(/electron|bagin|chrome/i.test(out['User-Agent']), false);
      assert.equal(Object.keys(out).some((key) => key.toLowerCase().startsWith('sec-ch-ua')), false);
    }

    // 2. *.google.com redirects: clean Chrome UA + matching Sec-CH-UA & Sec-CH-UA-Platform, zero Electron/Bagin leaks, even with empty or tainted headers.
    for (const url of googleRedirectUrls) {
      for (const rawInput of [
        {},
        { 'User-Agent': electronTaintedUa, 'Sec-CH-UA': '"Chromium";v="156", "Bagin";v="0"', 'Sec-CH-UA-Platform': '"Bogus"' },
        { 'User-Agent': firefoxUa, 'Sec-CH-UA-Full-Version-List': '"Bagin";v="0.1.98"' },
      ]) {
        const out = applyNativeRequestHeaders(url, rawInput, hints, 'tr-TR,tr;q=0.9', firefoxUa, chromeUa);
        assert.equal(out['User-Agent'], chromeUa, `${platform} ${url}`);
        assert.equal(/electron|bagin|firefox/i.test(out['User-Agent']), false, `${platform} ${url}`);
        assert.equal(out['Sec-CH-UA'], hints['Sec-CH-UA'], `${platform} ${url}`);
        assert.equal(out['Sec-CH-UA-Mobile'], '?0', `${platform} ${url}`);
        assert.equal(out['Sec-CH-UA-Platform'], expectedPlatformHint, `${platform} ${url}`);
        assert.equal(
          Object.entries(out).some(([key, val]) => key.toLowerCase().startsWith('sec-ch-ua') && /electron|bagin/i.test(val)),
          false,
          `${platform} ${url}`,
        );
      }
    }
  }
});

test('main.ts wires defaultSession and browserSession UA sanitization, Accept-CH stripping, and signin/rejected recovery for tabs and popups', () => {
  const mainSource = readFileSync(new URL('../electron/main.ts', import.meta.url), 'utf8');
  assert.match(mainSource, /app\.userAgentFallback\s*=\s*cleanNativeUserAgent/);
  assert.match(mainSource, /browserSession\.setUserAgent\(cleanNativeUserAgent\)/);
  assert.match(mainSource, /session\.defaultSession\.setUserAgent\(cleanNativeUserAgent\)/);
  assert.match(mainSource, /session\.defaultSession\.webRequest\.onBeforeSendHeaders/);
  assert.match(mainSource, /sanitizeDefaultSessionRequestHeaders/);
  assert.match(mainSource, /stripGoogleAuthClientHintResponseHeaders/);
  assert.match(mainSource, /trackGoogleAuthRecoveryForTab/);
  assert.match(mainSource, /case 'recover_google_auth':/);
  assert.match(mainSource, /promptPopupRecovery/);
  assert.match(mainSource, /if \(isGoogleSigninRejectedUrl\(currentPopupUrl\)\) promptPopupRecovery\(currentPopupUrl\)/);
});

test('cold-start signin/rejected recovery works with zero cookies for both tab and popup flows', async () => {
  const createMockSession = (initialCookies: GoogleAuthCookieRecord[]) => {
    const cookies = [...initialCookies];
    const removed: Array<{ url: string; name: string }> = [];
    const clearedOrigins: string[] = [];
    const session: GoogleAuthSessionLike = {
      cookies: {
        async get() { return [...cookies]; },
        async remove(url: string, name: string) {
          removed.push({ url, name });
          const idx = cookies.findIndex((item) => item.name === name);
          if (idx >= 0) cookies.splice(idx, 1);
        },
      },
      async clearStorageData(options) {
        clearedOrigins.push(options.origin);
      },
    };
    return { session, cookies, removed, clearedOrigins };
  };

  // 1. Cold-start tab flow: 0 cookies, direct landing on signin/rejected with phishing continue=.
  const coldTabSession = createMockSession([]);
  const coldDefaultSession = createMockSession([]);
  const tabTargets = resolveGoogleAuthRecoveryTargets({
    rejectedUrl: 'https://accounts.google.com/v3/signin/rejected?continue=https%3A%2F%2Fevil.example%2Fphish&rrk=47',
  });
  const tabNavigated: string[] = [];
  const tabExternal: string[] = [];
  const tabRetry = await executeGoogleAuthRecoveryAction({
    action: 'reset-retry',
    target: tabTargets,
    resetSession: () => resetGoogleAuthCookiesAndStorage([coldTabSession.session, coldDefaultSession.session]),
    navigateRetry: async (url) => { tabNavigated.push(url); },
    openExternal: async (url) => { tabExternal.push(url); },
  });
  assert.equal(tabRetry.ok, true);
  assert.equal(tabRetry.url, GOOGLE_SIGNIN_FALLBACK_URL);
  assert.deepEqual(tabNavigated, [GOOGLE_SIGNIN_FALLBACK_URL]);
  assert.deepEqual(tabExternal, []);
  assert.deepEqual(coldTabSession.clearedOrigins, [...GOOGLE_AUTH_RESET_ORIGINS]);
  assert.deepEqual(coldDefaultSession.clearedOrigins, [...GOOGLE_AUTH_RESET_ORIGINS]);

  // Cold-start tab external fallback opens only validated Google URL, never evil.example.
  const tabExtResult = await executeGoogleAuthRecoveryAction({
    action: 'open-external',
    target: tabTargets,
    resetSession: async () => assert.fail('open-external must not reset session'),
    navigateRetry: async () => assert.fail('open-external must not navigate tab'),
    openExternal: async (url) => { tabExternal.push(url); },
  });
  assert.equal(tabExtResult.ok, true);
  assert.deepEqual(tabExternal, [GOOGLE_SIGNIN_FALLBACK_URL]);

  // 2. Cold-start popup flow: 0 cookies, OAuth popup rejected with trusted opener https://claude.ai/login.
  const coldPopupSession = createMockSession([]);
  const oauthStart = 'https://accounts.google.com/o/oauth2/v2/auth?client_id=abc&redirect_uri=https%3A%2F%2Fclaude.ai%2Fcallback';
  const popupTargets = resolveGoogleAuthRecoveryTargets({
    rejectedUrl: 'https://accounts.google.com/v3/signin/rejected?dsh=S-cold&rhlk=js',
    lastPreRejectedUrl: oauthStart,
    openerUrl: 'https://claude.ai/login',
  });
  const popupNavigated: string[] = [];
  const popupExternal: string[] = [];
  let popupClosed = 0;

  const popupRetry = await executeGoogleAuthRecoveryAction({
    action: 'reset-retry',
    target: popupTargets,
    resetSession: () => resetGoogleAuthCookiesAndStorage([coldPopupSession.session]),
    navigateRetry: async (url) => { popupNavigated.push(url); },
    openExternal: async (url) => { popupExternal.push(url); },
    closePopup: () => { popupClosed += 1; },
  });
  assert.equal(popupRetry.ok, true);
  assert.deepEqual(popupNavigated, [oauthStart]);
  assert.equal(popupClosed, 0);
  assert.deepEqual(coldPopupSession.clearedOrigins, [...GOOGLE_AUTH_RESET_ORIGINS]);

  const popupExt = await executeGoogleAuthRecoveryAction({
    action: 'open-external',
    target: popupTargets,
    resetSession: async () => undefined,
    navigateRetry: async () => undefined,
    openExternal: async (url) => { popupExternal.push(url); },
    closePopup: () => { popupClosed += 1; },
  });
  assert.equal(popupExt.ok, true);
  assert.deepEqual(popupExternal, ['https://claude.ai/login']);
  assert.equal(popupClosed, 1);

  // Tampered external target is refused even if someone forged target.externalUrl.
  const blockedExt = await executeGoogleAuthRecoveryAction({
    action: 'open-external',
    target: { retryUrl: GOOGLE_SIGNIN_FALLBACK_URL, externalUrl: 'https://evil.example/steal', trustedOpenerOrigin: 'https://claude.ai' },
    resetSession: async () => undefined,
    navigateRetry: async () => undefined,
    openExternal: async () => assert.fail('unvalidated external URL must never open'),
    closePopup: () => assert.fail('popup must not close when validation fails'),
  });
  assert.equal(blockedExt.ok, false);

  // 3. Selective cookie reset removes Google auth cookies while preserving unrelated site logins.
  assert.equal(isGoogleAuthCookieDomain('.accounts.google.com'), true);
  assert.equal(isGoogleAuthCookieDomain('.google.com'), true);
  assert.equal(isGoogleAuthCookieDomain('github.com'), false);
  const mixedSession = createMockSession([
    { name: '__Host-GAPS', domain: 'accounts.google.com', path: '/', secure: true },
    { name: 'SID', domain: '.google.com', path: '/', secure: true },
    { name: 'CONSENT', domain: '.consent.google.com', path: '/', secure: true },
    { name: 'gh_sess', domain: 'github.com', path: '/', secure: true },
    { name: 'sessionKey', domain: '.claude.ai', path: '/', secure: true },
  ]);
  const resetSummary = await resetGoogleAuthCookiesAndStorage([mixedSession.session]);
  assert.equal(resetSummary.removedCookies, 3);
  assert.equal(resetSummary.clearedOrigins, GOOGLE_AUTH_RESET_ORIGINS.length);
  assert.deepEqual(mixedSession.cookies.map((c) => c.name), ['gh_sess', 'sessionKey']);
});
