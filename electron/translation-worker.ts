import { parentPort, workerData } from 'node:worker_threads';
import { BatchTranslator, TranslatorBacking } from '@mkljczk/bergamot-translator';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { debugTranslationLog, setTranslationDebugLogPath, TRANSLATION_MODELS, type TranslationPair } from './page-translation-shared.js';

if (!parentPort) throw new Error('Translation worker requires a parent port.');

if (workerData && typeof workerData === 'object' && typeof (workerData as { debugLogPath?: unknown }).debugLogPath === 'string') {
  setTranslationDebugLogPath((workerData as { debugLogPath: string }).debugLogPath);
}

let translator: BatchTranslator | null = null;
let loadedDirectory = '';
let loadedPair: TranslationPair | null = null;
let queue = Promise.resolve();
let translatedCount = 0;
let activeReject: ((error: Error) => void) | null = null;

function resetTranslator(target: BatchTranslator | null) {
  if (translator === target) {
    translator = null;
    loadedDirectory = '';
    loadedPair = null;
  }
  if (target) {
    void Promise.resolve().then(() => target.delete()).catch(() => undefined);
  }
}

function handleWorkerRuntimeError(stage: string, rawError: unknown, target?: BatchTranslator | null) {
  const error = rawError instanceof Error ? rawError : new Error(String(rawError));
  debugTranslationLog(stage, `${error.name}:${error.message}`);
  resetTranslator(target ?? translator);
  if (activeReject) {
    const reject = activeReject;
    activeReject = null;
    reject(error);
  }
}

process.on('uncaughtException', (error) => {
  handleWorkerRuntimeError('worker-uncaughtException', error);
});
process.on('unhandledRejection', (reason) => {
  handleWorkerRuntimeError('worker-unhandledRejection', reason);
});

const bytes = (buffer: Buffer): ArrayBuffer => buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength) as ArrayBuffer;
class LocalBacking extends TranslatorBacking {
  readonly directory: string;
  readonly pair: TranslationPair;
  constructor(directory: string, pair: TranslationPair, onerror: (error: unknown) => void) {
    const workerDir = path.join(path.dirname(fileURLToPath(import.meta.url)), 'bergamot-worker');
    const packageWorker = path.join(workerDir, 'translator-worker.cjs');
    const wasmFile = path.join(workerDir, 'bergamot-translator-worker.wasm');
    const jsFile = path.join(workerDir, 'bergamot-translator-worker.js');
    debugTranslationLog(
      'backing-init',
      `workerDir=${workerDir} cjsExists=${fs.existsSync(packageWorker)} jsExists=${fs.existsSync(jsFile)} wasmExists=${fs.existsSync(wasmFile)} modelDir=${directory}`,
    );
    super({ pivotLanguage: 'en', downloadTimeout: 0, workerUrl: pathToFileURL(packageWorker).href });
    this.onerror = onerror;
    this.directory = directory;
    this.pair = pair;
  }
  async loadModelRegistry() { return Object.values(TRANSLATION_MODELS).map((model) => ({ from: model.from, to: model.to, files: {} })) as never; }
  async loadTranslationModel() {
    const startedAt = Date.now();
    debugTranslationLog('backing-loadModel-start', `pair=${this.pair} dir=${this.directory}`);
    const files = TRANSLATION_MODELS[this.pair].files;
    const read = (key: string) => {
      const file = files.find((entry) => entry.key === key);
      if (!file) throw new Error(`Çeviri modelinde ${key} dosyası tanımlı değil.`);
      const fullPath = path.join(this.directory, file.file);
      let compressed: Buffer;
      try { compressed = fs.readFileSync(fullPath); }
      catch (err) {
        debugTranslationLog('backing-read-error', `key=${key} file=${fullPath} err=${err instanceof Error ? err.message : String(err)}`);
        throw new Error(`Gömülü çeviri modeli eksik: ${file.file}`);
      }
      if (createHash('sha256').update(compressed).digest('hex') !== file.sha256) throw new Error(`Gömülü çeviri modeli doğrulanamadı: ${file.file}`);
      let expanded: Buffer;
      try { expanded = zlib.gunzipSync(compressed); }
      catch { throw new Error(`Gömülü çeviri modeli açılamadı: ${file.file}`); }
      if (file.uncompressedSha256 && createHash('sha256').update(expanded).digest('hex') !== file.uncompressedSha256) throw new Error(`Gömülü çeviri modeli açıldıktan sonra doğrulanamadı: ${file.file}`);
      debugTranslationLog('backing-read-ok', `key=${key} compressed=${compressed.length} expanded=${expanded.length}`);
      return bytes(expanded);
    };
    const loaded = { model: read('model'), shortlist: read('shortlist'), vocabs: [read('vocab')], config: { 'gemm-precision': TRANSLATION_MODELS[this.pair].gemmPrecision } };
    debugTranslationLog('backing-loadModel-done', `pair=${this.pair} durationMs=${Date.now() - startedAt}`);
    return loaded;
  }
}

async function processMessage(message: { id?: number; text?: string; modelDir?: string; pair?: TranslationPair; from?: string; to?: string; type?: string }) {
  if (message.type === 'shutdown') {
    const current = translator;
    translator = null; loadedDirectory = ''; loadedPair = null;
    try { await current?.delete(); } catch { /* ignore broken worker placeholder */ }
    parentPort!.postMessage({ type: 'shutdown-complete' }); parentPort!.close(); return;
  }
  const { id, text, modelDir, pair = 'en-tr' } = message;
  if (!Number.isSafeInteger(id) || typeof text !== 'string' || typeof modelDir !== 'string' || !(pair in TRANSLATION_MODELS)) return;
  const startedAt = Date.now();
  try {
    if (!translator || loadedDirectory !== modelDir || loadedPair !== pair) {
      debugTranslationLog('batch-translator-create', `pair=${pair} dir=${modelDir}`);
      const previous = translator;
      translator = null;
      try { await previous?.delete(); } catch { /* ignore broken worker placeholder */ }
      let created: BatchTranslator | null = null;
      const onerror = (err: unknown) => handleWorkerRuntimeError('bergamot-onerror', err, created);
      created = new BatchTranslator(
        { pivotLanguage: 'en', downloadTimeout: 0, workers: 1, batchSize: 1 },
        new LocalBacking(modelDir, pair, onerror),
      );
      created.onerror = onerror;
      translator = created;
      loadedDirectory = modelDir; loadedPair = pair;
    }
    const activeTranslator = translator;
    const response = await new Promise<{ target: { text: string } }>((resolve, reject) => {
      activeReject = reject;
      activeTranslator.translate({ from: TRANSLATION_MODELS[pair].from, to: TRANSLATION_MODELS[pair].to, text, html: false })
        .then(resolve, reject);
    }).finally(() => {
      activeReject = null;
    });
    translatedCount++;
    if (translatedCount === 1) debugTranslationLog('first-translate-ok', `id=${id} outLen=${response.target.text.length} durationMs=${Date.now() - startedAt}`);
    parentPort!.postMessage({ id, text: response.target.text });
  } catch (error) {
    debugTranslationLog('worker-translate-error', `id=${id} durationMs=${Date.now() - startedAt} err=${error instanceof Error ? `${error.name}:${error.message}` : String(error)}`);
    parentPort!.postMessage({ id, error: error instanceof Error ? error.message : 'Çeviri başarısız.' });
  }
}
parentPort.on('message', (message: { id?: number; text?: string; modelDir?: string; pair?: TranslationPair; from?: string; to?: string; type?: string }) => {
  queue = queue.then(() => processMessage(message)).catch((error) => {
    debugTranslationLog('worker-queue-error', error instanceof Error ? `${error.name}:${error.message}` : String(error));
    if (Number.isSafeInteger(message.id)) parentPort!.postMessage({ id: message.id, error: error instanceof Error ? error.message : 'Çeviri başarısız.' });
  });
});
