import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const userData = mkdtempSync(path.join(tmpdir(), 'bagin-ui-zoom-test-'));
const executable = require('electron');

function run(phase) {
  return new Promise((resolve, reject) => {
    const child = spawn(executable, ['--no-sandbox', root], {
      cwd: root,
      windowsHide: true,
      stdio: 'inherit',
      env: { ...process.env, BAGIN_UI_ZOOM_E2E: '1', BAGIN_UI_ZOOM_PHASE: phase, BAGIN_UI_ZOOM_TEST_DATA: userData },
    });
    const timer = setTimeout(() => child.kill('SIGTERM'), 30_000);
    child.once('error', reject);
    child.once('exit', (code, signal) => {
      clearTimeout(timer);
      resolve(code ?? (signal ? 1 : 0));
    });
  });
}

let exitCode = 1;
try {
  console.info('UI_ZOOM_TEST_PROFILE temporary profile only');
  const seed = await run('seed');
  if (seed !== 0) throw new Error('seed phase failed');
  const verify = await run('verify');
  exitCode = verify;
} catch (error) {
  console.error(`UI_ZOOM_TEST_RUNNER_ERROR ${error instanceof Error ? error.message : 'Error'}`);
} finally {
  rmSync(userData, { recursive: true, force: true });
}
process.exitCode = exitCode;
