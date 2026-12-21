const fs = require('node:fs');
const path = require('node:path');

const PATCHES = [
  {
    name: 'file-url-location',
    target: 'new URL(`file://${__filename}`)',
    replacement: "require('node:url').pathToFileURL(__filename)",
  },
  {
    name: 'file-url-read',
    target: 'readFile(url.pathname)',
    replacement: "readFile(require('node:url').fileURLToPath(url))",
  },
];

function patchTranslatorWorkerSource(source) {
  let output = source;
  for (const patch of PATCHES) {
    if (!output.includes(patch.target)) {
      throw new Error(
        `build-translation-worker: expected pattern "${patch.target}" (${patch.name}) not found in translator-worker.js`,
      );
    }
    output = output.split(patch.target).join(patch.replacement);
  }
  return output;
}

function buildTranslationWorker(root = path.resolve(__dirname, '..')) {
  const packageWorker = path.join(root, 'node_modules', '@mkljczk', 'bergamot-translator', 'worker');
  const destination = path.join(root, 'dist-electron', 'bergamot-worker');
  fs.mkdirSync(destination, { recursive: true });
  const rawWorker = fs.readFileSync(path.join(packageWorker, 'translator-worker.js'), 'utf8');
  const patchedWorker = patchTranslatorWorkerSource(rawWorker);
  fs.writeFileSync(path.join(destination, 'translator-worker.cjs'), patchedWorker, 'utf8');
  fs.copyFileSync(path.join(packageWorker, 'bergamot-translator-worker.js'), path.join(destination, 'bergamot-translator-worker.js'));
  fs.copyFileSync(path.join(packageWorker, 'bergamot-translator-worker.wasm'), path.join(destination, 'bergamot-translator-worker.wasm'));
}

if (require.main === module) {
  buildTranslationWorker();
}

module.exports = { PATCHES, patchTranslatorWorkerSource, buildTranslationWorker };
