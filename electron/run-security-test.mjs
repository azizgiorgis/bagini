import { spawn, execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import https from 'node:https';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const tlsDir = mkdtempSync(path.join(tmpdir(), 'bagin-security-tls-'));
const userData = mkdtempSync(path.join(tmpdir(), 'bagin-security-test-'));
const keyPath = path.join(tlsDir, 'key.pem');
const certPath = path.join(tlsDir, 'cert.pem');
const results = [];
const servers = [];
let child;

async function startFixture(port) {
  const server = https.createServer({ key: readFileSync(keyPath), cert: readFileSync(certPath) }, (request, response) => {
    const pathname = new URL(request.url ?? '/', 'https://127.0.0.1').pathname;
    response.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
    if (pathname === '/cross') response.end('<!doctype html><html><body><input type="password" value="synthetic-cross-origin-only"></body></html>');
    else response.end('<!doctype html><html><head><title>Local security fixture</title></head><body>Local test fixture</body></html>');
  });
  servers.push(server);
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(port, '127.0.0.1', resolve); });
  return server.address().port;
}

try {
  execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', keyPath, '-out', certPath, '-days', '1', '-subj', '/CN=127.0.0.1', '-addext', 'subjectAltName=IP:127.0.0.1'], { stdio: 'ignore' });
  const firstPort = await startFixture(0);
  let secondPort = await startFixture(0);
  while (secondPort === firstPort) secondPort = await startFixture(0);
  const executable = require('electron');
  const args = ['--no-sandbox', root];
  const env = {
    ...process.env,
    BAGIN_SECURITY_E2E: '1',
    BAGIN_SECURITY_TEST_DATA: userData,
    BAGIN_SECURITY_TEST_URL: `https://127.0.0.1:${firstPort}/test`,
    BAGIN_SECURITY_TEST_CROSS_ORIGIN_URL: `https://127.0.0.1:${secondPort}/cross`,
  };
  const exitCode = await new Promise((resolve, reject) => {
    child = spawn(executable, args, { cwd: root, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'], env });
    let stdoutBuffer = '';
    const collect = (buffer, chunk) => {
      const output = buffer + chunk.toString();
      const lines = output.split(/\r?\n/);
      return { rest: lines.pop() ?? '', lines };
    };
    child.stdout.on('data', (chunk) => {
      const parsed = collect(stdoutBuffer, chunk); stdoutBuffer = parsed.rest;
      for (const line of parsed.lines) { console.log(line); if (line.startsWith('SECURITY_TEST_RESULT ') || line.startsWith('SECURITY_TEST_SUMMARY ')) results.push(line); }
    });
    child.stderr.on('data', (chunk) => process.stderr.write(chunk));
    const timer = setTimeout(() => child.kill('SIGTERM'), 90000);
    child.once('error', reject);
    child.once('exit', (code, signal) => {
      clearTimeout(timer);
      if (stdoutBuffer) { console.log(stdoutBuffer); if (stdoutBuffer.startsWith('SECURITY_TEST_RESULT ') || stdoutBuffer.startsWith('SECURITY_TEST_SUMMARY ')) results.push(stdoutBuffer); }
      resolve(code ?? (signal ? 1 : 0));
    });
  });
  const summary = results.find((line) => line.startsWith('SECURITY_TEST_SUMMARY '));
  const failures = results.filter((line) => line.includes('status=FAIL'));
  if (!summary) { console.error('SECURITY_TEST_RUNNER_ERROR results-missing'); process.exitCode = 1; }
  else if (!/failed=0(?:\s|$)/.test(summary) || failures.length > 0 || exitCode !== 0) process.exitCode = 1;
} catch (error) {
  const reason = error && typeof error === 'object' && 'code' in error && typeof error.code === 'string'
    ? error.code
    : error instanceof Error ? error.name : 'Error';
  console.error(`SECURITY_TEST_RUNNER_ERROR ${reason}`);
  process.exitCode = 1;
} finally {
  if (child && child.exitCode === null) child.kill('SIGTERM');
  await Promise.all(servers.map((server) => new Promise((resolve) => server.close(() => resolve()))));
  rmSync(userData, { recursive: true, force: true });
  rmSync(tlsDir, { recursive: true, force: true });
}
