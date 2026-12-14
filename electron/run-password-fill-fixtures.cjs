const { spawn } = require('node:child_process');
const { mkdtempSync, rmSync } = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const userData = mkdtempSync(path.join(os.tmpdir(), 'bagin-password-fixtures-'));
const electron = path.resolve(__dirname, '../node_modules/electron/dist/electron');
const runner = path.join(__dirname, 'password-fill-fixtures.cjs');
const child = spawn(electron, [runner], {
  cwd: path.resolve(__dirname, '..'),
  env: { ...process.env, BAGIN_PASSWORD_FIXTURE_USER_DATA: userData },
  stdio: 'inherit',
});

function cleanup() {
  rmSync(userData, { recursive: true, force: true });
}

child.once('error', (error) => {
  cleanup();
  console.error(error.message);
  process.exitCode = 1;
});
child.once('close', (code) => {
  cleanup();
  process.exitCode = code ?? 1;
});
