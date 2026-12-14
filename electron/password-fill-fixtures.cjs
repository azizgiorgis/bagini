const assert = require('node:assert/strict');
const http = require('node:http');
const path = require('node:path');
const { app, BrowserWindow } = require('electron');
const { build } = require('esbuild');

app.setName('BaginPasswordFixtures');
app.setPath('userData', process.env.BAGIN_PASSWORD_FIXTURE_USER_DATA);
let server;
let window;

const credentialForm = (identity) =>
  `<form>${identity}<input type="password" autocomplete="off"></form>`;
const iframeForm = credentialForm('<input type="email" autocomplete="off">');
const fixtures = [
  { name: 'email and password', route: '/email', html: credentialForm('<input type="email" autocomplete="off">'), expected: { username: true, password: true } },
  { name: 'text username and password', route: '/username', html: credentialForm('<input type="text" autocomplete="off">'), expected: { username: true, password: true } },
  { name: 'numeric identifier and password', route: '/number', html: credentialForm('<input type="number" autocomplete="off">'), expected: { username: true, password: true } },
  { name: 'masked password identifier with reveal control and password', route: '/masked-identifier', html: '<form><label>Account number<input type="password" name="account" autocomplete="username" inputmode="numeric"><button type="button" aria-label="Show account number">◉</button></label><label>Password<input type="password" name="password" autocomplete="current-password"></label></form>', expected: { username: true, password: true } },
  { name: 'telephone identifier and password', route: '/telephone', html: credentialForm('<input type="tel" autocomplete="off">'), expected: { username: true, password: true } },
  { name: 'multi-step username', route: '/multi-step', html: '<form><input type="text" autocomplete="username"></form>', expected: { username: true, password: false } },
  { name: 'late SPA form', route: '/spa', html: '<main></main>', setup: `document.querySelector('main').innerHTML=${JSON.stringify(credentialForm('<input type="email" autocomplete="off">'))}`, expected: { username: true, password: true } },
  { name: 'modal form', route: '/modal', html: `<dialog open>${credentialForm('<input type="email" autocomplete="off">')}</dialog>`, expected: { username: true, password: true } },
  { name: 'same-origin iframe form', route: '/iframe', html: '<iframe src="/iframe-child"></iframe>', expected: { username: true, password: true }, iframe: true },
  { name: 'open Shadow DOM form', route: '/shadow', html: '<main></main>', setup: `const host=document.createElement('div');const root=host.attachShadow({mode:'open'});root.innerHTML=${JSON.stringify(credentialForm('<input type="email" autocomplete="off">'))};document.querySelector('main').append(host)`, expected: { username: true, password: true } },
  { name: 'search-only page', route: '/search', html: '<form><input type="search" autocomplete="off"></form>', expected: { username: false, password: false } },
];

async function main() {
  try {
    const compiled = await build({
      entryPoints: [path.join(__dirname, 'password-fill.ts')],
      bundle: true,
      format: 'esm',
      platform: 'node',
      write: false,
    });
    const moduleUrl = `data:text/javascript;base64,${Buffer.from(compiled.outputFiles[0].contents).toString('base64')}`;
    const { detectCredentialFields } = await import(moduleUrl);
    server = http.createServer((request, response) => {
      const pathname = new URL(request.url, 'http://127.0.0.1').pathname;
      const fixture = fixtures.find((item) => item.route === pathname);
      const html = pathname === '/iframe-child' ? iframeForm : fixture?.html;
      response.writeHead(html ? 200 : 404, { 'content-type': 'text/html; charset=utf-8' });
      response.end(html ?? '');
    });
    await new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(0, '127.0.0.1', resolve);
    });
    window = new BrowserWindow({
      width: 800,
      height: 600,
      show: false,
      webPreferences: { nodeIntegration: false, contextIsolation: true, sandbox: true },
    });
    const origin = `http://127.0.0.1:${server.address().port}`;
    const detector = `(${detectCredentialFields.toString()})`;
    for (const fixture of fixtures) {
      const loaded = new Promise((resolve, reject) => {
        window.webContents.once('did-finish-load', resolve);
        window.webContents.once('did-fail-load', (_event, _code, _description, failedUrl) => reject(new Error(`Fixture failed to load: ${new URL(failedUrl).pathname}`)));
      });
      await window.loadURL(`${origin}${fixture.route}`);
      await loaded;
      if (fixture.setup) await window.webContents.executeJavaScript(fixture.setup, true);
      if (fixture.iframe) {
        await window.webContents.executeJavaScript(`new Promise(resolve=>{const frame=document.querySelector('iframe');if(frame.contentDocument?.readyState==='complete')resolve();else frame.addEventListener('load',resolve,{once:true})})`, true);
      }

      const expression = fixture.iframe
        ? `(()=>{const detect=${detector};const frame=document.querySelector('iframe');const child=frame.contentDocument;const result=detect(child,'fill');return {sameOrigin:child.location.origin===location.origin,username:!!result.usernameField,password:!!result.passwordField}})()`
        : `(()=>{const result=${detector}(document,'fill');return {username:!!result.usernameField,password:!!result.passwordField}})()`;
      const result = await window.webContents.executeJavaScript(expression, true);
      if (fixture.iframe) assert.equal(result.sameOrigin, true, 'iframe fixture must be same-origin');
      assert.deepEqual({ username: result.username, password: result.password }, fixture.expected, fixture.name);
      console.log(`PASS ${fixture.name}`);
    }
    console.log(`PASS ${fixtures.length} browser DOM fixtures`);
  } finally {
    if (window && !window.isDestroyed()) window.destroy();
    if (server?.listening) await new Promise((resolve) => server.close(resolve));
  }
}

app.whenReady().then(main).then(() => app.quit(), (error) => {
  console.error(error instanceof Error ? error.message : 'Password fixture runner failed');
  process.exitCode = 1;
  app.quit();
});
