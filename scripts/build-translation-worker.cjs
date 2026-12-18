const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const packageWorker = path.join(root, 'node_modules', '@mkljczk', 'bergamot-translator', 'worker');
const destination = path.join(root, 'dist-electron', 'bergamot-worker');
fs.mkdirSync(destination, { recursive: true });
fs.copyFileSync(path.join(packageWorker, 'translator-worker.js'), path.join(destination, 'translator-worker.cjs'));
fs.copyFileSync(path.join(packageWorker, 'bergamot-translator-worker.js'), path.join(destination, 'bergamot-translator-worker.js'));
fs.copyFileSync(path.join(packageWorker, 'bergamot-translator-worker.wasm'), path.join(destination, 'bergamot-translator-worker.wasm'));
