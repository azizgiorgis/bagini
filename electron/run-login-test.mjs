import { spawn, execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, readdirSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import https from 'node:https';
import { randomBytes } from 'node:crypto';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const fixtureDir = path.join(root, 'electron', 'fixtures');
const tlsDir = mkdtempSync(path.join(tmpdir(), 'bagin-login-tls-'));
const keyPath = path.join(tlsDir, 'key.pem');
const certPath = path.join(tlsDir, 'cert.pem');
let server;
const userData = mkdtempSync(path.join(tmpdir(), 'bagin-login-test-'));
const username = `test-${randomBytes(8).toString('hex')}`;
const password = `synthetic-${randomBytes(16).toString('hex')}`;
let child, exitCode = 1;
try {
  // Generate a throwaway local certificate instead of keeping a private key in the repository.
  execFileSync('openssl', [
    'req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', keyPath,
    '-out', certPath, '-days', '1', '-subj', '/CN=127.0.0.1',
    '-addext', 'subjectAltName=IP:127.0.0.1',
  ], { stdio: 'ignore' });
  server = https.createServer({ key: readFileSync(keyPath), cert: readFileSync(certPath) }, (request, response) => {
    const pathname = new URL(request.url ?? '/', 'https://127.0.0.1').pathname;
    if (request.method === 'POST' && pathname === '/submit') { console.info('LOGIN_TEST_SERVER submit-received'); request.resume(); request.on('end', () => { response.writeHead(303, { location: '/login', 'cache-control': 'no-store' }); response.end(); }); return; }
    if (request.method === 'GET' && pathname === '/login') { console.info('LOGIN_TEST_SERVER login-served'); response.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' }); response.end(readFileSync(path.join(fixtureDir, 'login-test.html'))); return; }
    response.writeHead(404); response.end();
  });
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
  const port = server.address().port;
  let executable, args;
  if (process.env.BAGIN_LOGIN_PACKAGED === '1') {
    const unpacked = path.join(root, 'dist', 'linux-unpacked');
    const candidate = readdirSync(unpacked).map((name) => path.join(unpacked, name)).find((entry) => existsSync(entry) && /\/bagin$/i.test(entry));
    if (!candidate) throw new Error('packaged executable not found');
    executable = candidate; args = [];
  } else { executable = require('electron'); args = ['--no-sandbox', root]; }
  exitCode = await new Promise((resolve, reject) => {
    child = spawn(executable, args, { cwd: root, windowsHide: true, stdio: 'inherit', env: { ...process.env, BAGIN_LOGIN_E2E: '1', BAGIN_LOGIN_TEST_DATA: userData, BAGIN_LOGIN_TEST_URL: `https://127.0.0.1:${port}/login`, BAGIN_LOGIN_TEST_USERNAME: username, BAGIN_LOGIN_TEST_PASSWORD: password } });
    const timer = setTimeout(() => child.kill('SIGTERM'), 45_000);
    child.once('error', reject);
    child.once('exit', (code, signal) => { clearTimeout(timer); resolve(code ?? (signal ? 1 : 0)); });
  });
} catch (error) {
  const reason = error && typeof error === 'object' && 'code' in error && typeof error.code === 'string'
    ? error.code
    : error instanceof Error ? error.name : 'Error';
  console.error(`LOGIN_TEST_RUNNER_ERROR ${reason}`);
  exitCode = 1;
} finally {
  if (child && child.exitCode === null) child.kill('SIGTERM');
  if (server) await new Promise((resolve) => server.close(() => resolve()));
  rmSync(userData, { recursive: true, force: true });
  rmSync(tlsDir, { recursive: true, force: true });
}
process.exitCode = exitCode;
