import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const entry = path.join(root, 'electron', 'find-test-main.cjs');
let child;
let exitCode = 1;
try {
  const executable = require('electron');
  exitCode = await new Promise((resolve, reject) => {
    child = spawn(executable, ['--no-sandbox', entry], { cwd: root, stdio: 'inherit', windowsHide: true });
    child.once('error', reject);
    child.once('exit', (code, signal) => {
      if (code === null) console.error(`FIND_TEST_RUNNER_ERROR ${signal ?? 'process-exit'}`);
      resolve(code ?? 1);
    });
  });
} catch (error) {
  const reason = error && typeof error === 'object' && 'code' in error && typeof error.code === 'string'
    ? error.code
    : error instanceof Error ? error.name : 'Error';
  console.error(`FIND_TEST_RUNNER_ERROR ${reason}`);
  exitCode = 1;
} finally {
  if (child && child.exitCode === null) child.kill('SIGTERM');
}
process.exitCode = exitCode;
