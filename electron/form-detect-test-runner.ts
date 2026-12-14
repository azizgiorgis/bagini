import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { app, BrowserWindow } from 'electron';

type Diagnostic = {
  index: number; type: string; visible: boolean; editable: boolean;
  usernameCandidate: boolean; passwordCandidate: boolean; searchField: boolean;
  excludedBy: string | null; width: number; height: number; opacity: number;
  displayNone: boolean; visibilityHidden: boolean; opacityHidden: boolean;
  offscreen: boolean; zeroSize: boolean; ariaHidden: boolean; honeypot: boolean;
  searchRule: string | null; searchSource: string | null; searchWord: string | null;
  searchAncestorTag: string | null; searchAncestorRole: string | null; searchAncestorDepth: number | null;
};
type FrameProbe = { index: number; sandboxed: boolean; sandboxAllowsSameOrigin: boolean; contentDocumentAvailable: boolean; documentIdentityMatches: boolean; originMatches: boolean; inheritedAboutDocument: boolean; sameOriginAccessible: boolean; readyState: string | null };
type SafeResult = {
  username: string | null; password: string | null; mode: string | null;
  reasons: { rule: string; matched: boolean; count?: number }[];
  diagnostics: Diagnostic[];
  frames: FrameProbe[];
  __error?: string;
  stage?: string;
};
type Expected = { username: string | null; password: string | null; mode: string | null; frameSameOriginAccessible?: boolean };

const rootDir = path.resolve(__dirname, '..');
const browserBundlePath = path.join(rootDir, 'dist-electron', 'form-detect.browser.js');
const fixtureDir = path.join(rootDir, 'electron', 'fixtures');
const genericStyle = '<style>body{margin:32px;font:16px sans-serif}.test-form{width:560px;padding:20px}.row{display:grid;grid-template-columns:180px 1fr;gap:12px;align-items:center;min-height:48px}input{min-height:32px}</style>';
let passed = 0;
let failed = 0;
let rendererConsoleErrors: string[] = [];
let runnerStage = 'setup';

async function main(): Promise<void> {
  const bundle = await readFile(browserBundlePath, 'utf8');
  const win = new BrowserWindow({ width: 1100, height: 850, show: true, webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true } });
  win.webContents.on('console-message', (_event, level, message) => {
    if (level >= 3) rendererConsoleErrors.push(safeErrorText(message, 240));
  });
  const inspectCurrent = async (): Promise<SafeResult> => {
    runnerStage = 'executeJavaScript-measurement';
    try { return await win.webContents.executeJavaScript(`(() => {
    let stage = 'bootstrap';
    const safeMessage = (value) => String(value ?? 'Unknown error').replace(/(?:https?|file|data|blob):[^\\s"'<>]+/gi, '[url]').replace(/'[^']*'|"[^"]*"/g, '[redacted]').replace(/[\\w.+-]+@[\\w.-]+\\.[A-Za-z]{2,}/g, '[redacted]').replace(/\\b(?:[a-z0-9-]+\\.)+[a-z]{2,}\\b/gi, '[host]').replace(/[\\r\\n\\t]+/g, ' ').slice(0, 240);
    try {
      stage = 'detect-run';
      const result = window.BaginFormDetect.detectForm(document);
      stage = 'selector-serialization';
      const selector = (field) => field ? (field.id ? '#' + field.id : 'input[type=' + (field.type || 'text') + ']') : null;
      stage = 'frame-access';
      const frames = Array.from(document.querySelectorAll('iframe,frame')).map((frame, index) => {
        const sandboxed = frame.hasAttribute('sandbox');
        const sandboxAllowsSameOrigin = !sandboxed || frame.sandbox.contains('allow-same-origin');
        let child = null, available = false, identity = false, originMatches = false, inheritedAbout = false, readyState = null;
        // An opaque sandboxed frame has a unique origin. Do not read any Window or
        // Document property from it; report only its parent-visible sandbox flags.
        if (!sandboxed || sandboxAllowsSameOrigin) {
          try {
            stage = 'frame-access';
            child = frame.contentDocument;
            const childWindow = frame.contentWindow;
            available = !!child;
            if (child && childWindow) {
              stage = 'frame-location';
              identity = childWindow.document === child;
              originMatches = childWindow.location.origin === window.location.origin;
              inheritedAbout = /^about:(?:srcdoc|blank)(?:$|[?#])/i.test(child.URL);
              readyState = child.readyState;
            }
          } catch { /* Cross-origin frame is skipped; parent scan continues. */ }
        }
        return { index, sandboxed, sandboxAllowsSameOrigin, contentDocumentAvailable: available, documentIdentityMatches: identity, originMatches, inheritedAboutDocument: inheritedAbout, sameOriginAccessible: identity && (originMatches || inheritedAbout), readyState };
      });
      stage = 'input-diagnostics';
      const diagnostics = window.BaginFormDetect.diagnoseFormInputs(document);
      stage = 'serialize';
      return { username: selector(result.usernameField), password: selector(result.passwordField), mode: result.mode, reasons: result.reasons, diagnostics, frames };
    } catch (error) {
      return { __error: safeMessage(error && error.name ? error.name + ': ' + error.message : error), stage, username: null, password: null, mode: null, reasons: [], diagnostics: [], frames: [] };
    }
  })()`); }
    catch (error) {
      const name = error instanceof Error ? error.name : 'NonError';
      const message = error instanceof Error ? error.message : 'Non-Error exception';
      return { __error: `${safeErrorText(name, 48)}: ${safeErrorText(message, 240)}`, stage: 'executeJavaScript-bridge', username: null, password: null, mode: null, reasons: [], diagnostics: [], frames: [] };
    }
  };
  const loadFixture = async (filename: string): Promise<SafeResult> => {
    runnerStage = 'load-fixture';
    await win.loadFile(path.join(fixtureDir, filename));
    runnerStage = 'install-detection-bundle';
    await win.webContents.executeJavaScript(bundle);
    return inspectCurrent();
  };
  const runMarkup = async (name: string, markup: string, expected: Expected): Promise<void> => runCase(name, expected, async () => {
    runnerStage = 'install-markup';
    await win.webContents.executeJavaScript(`document.body.innerHTML = ${JSON.stringify(genericStyle + markup)}; void 0`);
    return inspectCurrent();
  });
  const waitForFrameLoad = async (): Promise<void> => {
    runnerStage = 'frame-load-wait';
    for (let attempt = 0; attempt < 100; attempt++) {
      if (await win.webContents.executeJavaScript('window.__detectTestFrameLoaded === true')) return;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    throw new Error('frame timeout');
  };

  try {
    console.log('Senaryo | Beklenen | Gerçek | PASS/FAIL | Alan tanılama (değer içermez)');
    await runCase('gerçek Ekşi Sözlük fixture', { username: '#username', password: '#password', mode: 'login' }, () => loadFixture('real-eksisozluk-login.html'));
    await runCase('gerçek e-Devlet fixture', { username: '#tridField', password: '#egpField', mode: 'login' }, () => loadFixture('real-edevlet-login.html'));
    try { await loadFixture('real-eksisozluk-login.html'); } catch { /* Her senaryo kendi sonucunu yine raporlar. */ }

    await runMarkup('email + parola', '<form class="test-form"><div class="row"><label for="u">E-posta</label><input id="u" type="email"></div><div class="row"><label for="p">Parola</label><input id="p" type="password"></div></form>', { username: '#u', password: '#p', mode: 'login' });
    await runMarkup('kullanıcı adı + parola', '<form class="test-form"><div class="row"><label for="u">Kullanıcı adı</label><input id="u" type="text" autocomplete="off"></div><div class="row"><label for="p">Parola</label><input id="p" type="password"></div></form>', { username: '#u', password: '#p', mode: 'login' });
    await runMarkup('type tel kimlik', '<form class="test-form"><div class="row"><label for="u">Kimlik</label><input id="u" type="tel" inputmode="numeric"></div><div class="row"><label for="p">Parola</label><input id="p" type="password"></div></form>', { username: '#u', password: '#p', mode: 'login' });
    await runMarkup('çok adımlı kullanıcı adı', '<form class="test-form"><div class="row"><label for="u">E-posta adresi</label><input id="u" type="email"></div><button type="submit">Devam</button></form>', { username: '#u', password: null, mode: 'username-only' });
    await runMarkup('çok adımlı parola', '<form class="test-form"><div class="row"><label for="p">Parola</label><input id="p" type="password"></div></form>', { username: null, password: '#p', mode: 'password-only' });
    await runMarkup('modal içinde giriş', '<div role="dialog"><form class="test-form"><div class="row"><label for="u">Oturum e-posta</label><input id="u" type="email"></div><div class="row"><label for="p">Parola</label><input id="p" type="password"></div></form></div>', { username: '#u', password: '#p', mode: 'login' });

    await runCase('aynı origin iframe', { username: '#frameUser', password: '#framePass', mode: 'login', frameSameOriginAccessible: true }, async () => {
      await win.webContents.executeJavaScript(`document.body.innerHTML = ${JSON.stringify(genericStyle)};
        window.__detectTestFrameLoaded = false;
        const frame = document.createElement('iframe'); frame.style.cssText = 'display:block;width:720px;height:240px';
        frame.addEventListener('load', () => { window.__detectTestFrameLoaded = true; }, { once:true });
        frame.srcdoc = '<!doctype html><html><body style="margin:20px;font:16px sans-serif"><form><div style="display:grid;grid-template-columns:180px 1fr;min-height:50px"><label for="frameUser">Email</label><input id="frameUser" type="email"></div><div style="display:grid;grid-template-columns:180px 1fr;min-height:50px"><label for="framePass">Password</label><input id="framePass" type="password"></div></form></body></html>';
        document.body.append(frame); void 0`);
      await waitForFrameLoad();
      return inspectCurrent();
    });
    await runCase('opaque/cross-origin iframe dışlanır', { username: null, password: null, mode: null, frameSameOriginAccessible: false }, async () => {
      await win.webContents.executeJavaScript(`document.body.innerHTML = ${JSON.stringify(genericStyle)};
        (() => {
        window.__detectTestFrameLoaded = false;
        const frame = document.createElement('iframe'); frame.setAttribute('sandbox', 'allow-scripts'); frame.style.cssText = 'display:block;width:720px;height:240px';
        frame.addEventListener('load', () => { window.__detectTestFrameLoaded = true; }, { once:true });
        frame.srcdoc = '<!doctype html><html><body><form><input id="opaqueUser" type="email"><input id="opaquePass" type="password"></form></body></html>';
        document.body.append(frame);
        })(); void 0`);
      await waitForFrameLoad();
      return inspectCurrent();
    });
    await runCase('ana belge formu opaque iframe hatasından etkilenmez', { username: '#mainUser', password: '#mainPass', mode: 'login', frameSameOriginAccessible: false }, async () => {
      await win.webContents.executeJavaScript(`document.body.innerHTML = ${JSON.stringify(genericStyle + '<form class="test-form"><input id="mainUser" type="email"><input id="mainPass" type="password"></form>')};
        (() => {
        window.__detectTestFrameLoaded = false;
        const frame = document.createElement('iframe'); frame.setAttribute('sandbox', 'allow-scripts'); frame.style.cssText = 'display:block;width:720px;height:240px';
        frame.addEventListener('load', () => { window.__detectTestFrameLoaded = true; }, { once:true });
        frame.srcdoc = '<!doctype html><html><body><form><input id="opaqueUser" type="email"><input id="opaquePass" type="password"></form></body></html>';
        document.body.append(frame);
        })(); void 0`);
      await waitForFrameLoad();
      return inspectCurrent();
    });
    await runCase('açık Shadow DOM', { username: '#shadowUser', password: '#shadowPass', mode: 'login' }, async () => {
      await win.webContents.executeJavaScript(`document.body.innerHTML = ${JSON.stringify(genericStyle + '<div id="shadowHost"></div>')};
        const root = document.querySelector('#shadowHost').attachShadow({mode:'open'});
        root.innerHTML = '<form><div style="display:grid;grid-template-columns:180px 1fr;min-height:50px"><label for="shadowUser">Kullanıcı</label><input id="shadowUser" type="text"></div><div style="display:grid;grid-template-columns:180px 1fr;min-height:50px"><label for="shadowPass">Parola</label><input id="shadowPass" type="password"></div></form>'; void 0`);
      return inspectCurrent();
    });

    await runMarkup('yalnızca arama kutusu', '<form role="search"><input type="text" placeholder="Search"></form>', { username: null, password: null, mode: null });
    await runMarkup('kayıt / yeni parola tekrarı', '<form class="test-form"><input id="p1" type="password" autocomplete="new-password"><input id="p2" type="password" autocomplete="new-password" name="confirmPassword"></form>', { username: null, password: '#p1', mode: 'signup' });
    await runMarkup('3 parolalı değiştirme', '<form class="test-form"><input id="p1" type="password" autocomplete="current-password"><input id="p2" type="password" autocomplete="new-password"><input id="p3" type="password" autocomplete="new-password" name="confirmPassword"></form>', { username: null, password: '#p2', mode: 'change' });
    await runMarkup('parola DOM sırasıyla önce', '<form class="test-form"><div class="row"><label for="p">Parola</label><input id="p" type="password"></div><div class="row"><label for="u">E-posta</label><input id="u" type="email"></div></form>', { username: '#u', password: '#p', mode: 'login' });

    await runMarkup('metin: Numaranızı Girin', '<form><input id="u" type="text" aria-label="Numaranızı Girin"><input id="p" type="password"></form>', { username: '#u', password: '#p', mode: 'login' });
    await runMarkup('metin: kullanıcı adı', '<form><input id="u" type="text" aria-label="kullanıcı adı"><input id="p" type="password"></form>', { username: '#u', password: '#p', mode: 'login' });
    await runMarkup('metin: e-mail adresi', '<form><input id="u" type="text" aria-label="e-mail adresi"><input id="p" type="password"></form>', { username: '#u', password: '#p', mode: 'login' });
    await runMarkup('metin: T.C. Kimlik No', '<form><input id="u" type="text" aria-label="T.C. Kimlik No"><input id="p" type="password"></form>', { username: '#u', password: '#p', mode: 'login' });
    for (const term of ['Ara', 'Arama yap', 'Search', 'q']) {
      await runMarkup(`arama kelimesi: ${term}`, `<form><input id="u" type="text" aria-label="${term}"><input id="p" type="password"></form>`, { username: null, password: '#p', mode: 'password-only' });
    }
    for (const term of ['parola', 'kare', 'sorgu']) {
      await runMarkup(`arama olmayan kelime: ${term}`, `<form><input id="u" type="text" aria-label="${term}"><input id="p" type="password"></form>`, { username: '#u', password: '#p', mode: 'login' });
    }
    await runMarkup('label[for] büyük/küçük harf', '<form><label for="UserName">Kullanıcı adı</label><input id="username" type="text"><input id="p" type="password"></form>', { username: '#username', password: '#p', mode: 'login' });
    await runMarkup('gizli RememberMe alanı', '<form><input id="remember" name="RememberMe" type="checkbox"><input name="RememberMe" type="hidden"><input id="u" type="email"><input id="p" type="password"></form>', { username: '#u', password: '#p', mode: 'login' });
    await runMarkup('gizli kullanıcı alanı elenir', '<form><input id="u" type="text" aria-hidden="true"><input id="p" type="password"></form>', { username: null, password: '#p', mode: 'password-only' });
    await runCase('SPA form 1 sn sonra', { username: '#u', password: '#p', mode: 'login' }, async () => {
      await win.webContents.executeJavaScript(`document.body.innerHTML = ${JSON.stringify(genericStyle)};
        window.setTimeout(() => { const form = document.createElement('form'); form.innerHTML = '<input id="u" type="email"><input id="p" type="password">'; document.body.append(form); }, 1000); void 0`);
      await new Promise((resolve) => setTimeout(resolve, 1100));
      return inspectCurrent();
    });
  } finally {
    if (!win.isDestroyed()) win.destroy();
  }

  console.log(`Özet: ${passed} geçti, ${failed} kaldı, ${passed + failed} senaryo.`);
  app.exit(failed === 0 ? 0 : 1);
}

async function runCase(name: string, expected: Expected, action: () => Promise<SafeResult>): Promise<void> {
  let actual: SafeResult | null = null;
  let infrastructureError: { category: string; name: string; message: string; stage?: string; consoleErrors?: string[] } | null = null;
  rendererConsoleErrors = [];
  try {
    actual = await action();
    if (actual.__error) {
      const split = actual.__error.indexOf(':');
      infrastructureError = {
        category: 'renderer-script-error',
        name: safeErrorText(split >= 0 ? actual.__error.slice(0, split) : 'RendererError', 48),
        message: safeErrorText(split >= 0 ? actual.__error.slice(split + 1).trim() : actual.__error, 240),
        stage: actual.stage,
        consoleErrors: [...rendererConsoleErrors],
      };
      actual = null;
    }
  } catch (error) {
    const name = error instanceof Error ? safeErrorText(error.name, 48) : 'NonError';
    const message = error instanceof Error ? safeErrorText(error.message, 240) : 'Non-Error exception';
    const category = error instanceof Error && error.message === 'frame timeout' ? 'frame-load-timeout' :
      error instanceof Error ? 'renderer-script-or-inspection-error' : 'unknown-runner-error';
    infrastructureError = { category, name, message, stage: runnerStage, consoleErrors: [...rendererConsoleErrors] };
  }
  if (rendererConsoleErrors.length) {
    if (infrastructureError) infrastructureError.consoleErrors = [...rendererConsoleErrors];
    else infrastructureError = {
      category: 'renderer-console-error', name: 'ConsoleError',
      message: rendererConsoleErrors.join(' | ').slice(0, 480), stage: 'renderer-console-message',
      consoleErrors: [...rendererConsoleErrors],
    };
  }
  const frameCheck = expected.frameSameOriginAccessible === undefined || actual?.frames.some((frame) => frame.sameOriginAccessible) === expected.frameSameOriginAccessible;
  const pass = infrastructureError === null && actual !== null && actual.username === expected.username && actual.password === expected.password && actual.mode === expected.mode && frameCheck;
  if (pass) passed++; else failed++;
  const status = pass ? 'PASS' : 'FAIL';
  console.log(JSON.stringify({ scenario: name, expected, actual: actual ? {
    username: actual.username, password: actual.password, mode: actual.mode,
    reasons: actual.reasons, diagnostics: actual.diagnostics, frames: actual.frames,
  } : null, infrastructureError, status }));
}

function safeErrorText(value: string, maxLength: number): string {
  // Error messages can include navigated URLs or arbitrary page text. Keep only a
  // short, sanitized diagnostic string and redact URL-like tokens before output.
  return value
    .replace(/(?:https?|file|data|blob):[^\s"'<>]+/gi, '[url]')
    .replace(/'[^']*'|"[^"]*"/g, '[redacted]')
    .replace(/[\w.+-]+@[\w.-]+\.[A-Za-z]{2,}/g, '[redacted]')
    .replace(/\b(?:[a-z0-9-]+\.)+[a-z]{2,}\b/gi, '[host]')
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/[^\p{L}\p{N} _.:()\[\]'-]/gu, '')
    .slice(0, maxLength);
}

app.whenReady().then(main).catch(() => {
  console.error('Form detection runner setup failed.');
  app.exit(1);
});
