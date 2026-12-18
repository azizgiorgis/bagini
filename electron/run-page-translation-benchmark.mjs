import { Worker } from 'node:worker_threads';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { performance } from 'node:perf_hooks';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const temporary = mkdtempSync(path.join(tmpdir(), 'bagin-translation-benchmark-'));
const modelDir = path.join(temporary, 'models');
const { ensureTranslationModels } = await import(pathToFileURL(path.join(root, 'dist-electron', 'translation-model-cache.mjs')).href);
const texts = [
  ['news', 'A severe storm swept across the northern coast on Tuesday, bringing heavy rain and strong winds. Emergency crews cleared roads blocked by fallen trees, while local officials asked residents to avoid flooded areas. Power was restored to most homes by evening, but several schools will remain closed until inspections are complete.'],
  ['technical', 'Electron applications can keep privileged operations in the main process and expose a narrow API to renderer pages through a preload script. With context isolation enabled, the page and preload run in separate JavaScript worlds. Large documents should be divided into meaningful text blocks, translated asynchronously, and applied only if the source text has not changed in the meantime.'],
  ['twenty-sentences', 'The browser stores your bookmarks and browsing history locally. You can export bookmarks from the settings page and import them on another device. Downloads can be paused, resumed, or canceled from the downloads page. Private data stays on this computer unless you choose to share it with a website. The browser checks for updates when it starts, but it does not install them without your confirmation. Translation models are downloaded only when you first use a language pair. After download, translation works without an internet connection. A page may contain text inside frames or images that ordinary page translation cannot read. Screen readers and keyboard navigation should continue to work after translation. If a translation looks wrong, you can switch back to the original text. The source page remains available in its original language. A long page may take several seconds to translate on an older computer. The first translation is usually slower because the engine and model must be loaded into memory. Later paragraphs can reuse the same model. Closing the browser releases the model memory. Keep technical identifiers, code samples, and form controls unchanged where possible. Never send page text to a remote service when the user chose offline translation. Show a clear progress indicator while the page is being processed. Let users cancel a translation before it finishes. Preserve links, headings, and paragraph structure in the translated page.'],
];
import fs from 'node:fs';
function pss() { try { return Number(fs.readFileSync('/proc/self/smaps_rollup', 'utf8').match(/^Pss:\s+(\d+) kB/m)?.[1] ?? 0) * 1024; } catch { return 0; } }

let worker;
let peak = pss();
const sampler = setInterval(() => { peak = Math.max(peak, pss()); }, 20); sampler.unref();
try {
  const downloadStart = performance.now();
  const actualModelDir = await ensureTranslationModels(modelDir, (current, total) => { peak = Math.max(peak, pss()); console.info(`MODEL_PROGRESS ${Math.floor(current / total * 100)}%`); });
  const downloadMs = performance.now() - downloadStart;
  worker = new Worker(path.join(root, 'dist-electron', 'translation-worker.mjs'));
  let requestId = 0;
  const request = (text) => new Promise((resolve, reject) => {
    const id = ++requestId;
    const onMessage = (message) => {
      if (message.id !== id) return;
      worker.off('message', onMessage);
      message.error ? reject(new Error(message.error)) : resolve(message.text);
    };
    worker.on('message', onMessage);
    worker.postMessage({ id, text, modelDir: actualModelDir });
  });
  for (const [name, text] of texts) {
    const started = performance.now();
    const output = await request(text);
    const elapsedMs = performance.now() - started;
    peak = Math.max(peak, pss());
    console.info(JSON.stringify({ sample: name, elapsedMs: Number(elapsedMs.toFixed(1)), output }));
  }
  console.info(JSON.stringify({ modelDownloadMs: Number(downloadMs.toFixed(1)), peakProcessPssMiB: Number((peak / 1024 / 1024).toFixed(1)), temporaryProfile: temporary }));
} catch (error) {
  console.error(error instanceof Error ? error.stack : String(error));
  process.exitCode = 1;
} finally {
  clearInterval(sampler);
  if (worker) {
    await new Promise((resolve) => { worker.once('exit', resolve); worker.postMessage({ type: 'shutdown' }); });
  }
  rmSync(temporary, { recursive: true, force: true });
}
