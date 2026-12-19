import { parentPort } from 'node:worker_threads';
import { BatchTranslator, TranslatorBacking } from '@mkljczk/bergamot-translator';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { TRANSLATION_MODELS, type TranslationPair } from './page-translation-shared.js';

if (!parentPort) throw new Error('Translation worker requires a parent port.');

const bytes = (buffer: Buffer): ArrayBuffer => buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength) as ArrayBuffer;
class LocalBacking extends TranslatorBacking {
  readonly directory: string;
  readonly pair: TranslationPair;
  constructor(directory: string, pair: TranslationPair) {
    const packageWorker = path.join(path.dirname(fileURLToPath(import.meta.url)), 'bergamot-worker', 'translator-worker.cjs');
    super({ pivotLanguage: 'en', downloadTimeout: 0, workerUrl: pathToFileURL(packageWorker).href });
    this.directory = directory;
    this.pair = pair;
  }
  async loadModelRegistry() { return Object.values(TRANSLATION_MODELS).map((model) => ({ from: model.from, to: model.to, files: {} })) as never; }
  async loadTranslationModel() {
    const files = TRANSLATION_MODELS[this.pair].files;
    const read = (key: string) => {
      const file = files.find((entry) => entry.key === key);
      if (!file) throw new Error(`Çeviri modelinde ${key} dosyası tanımlı değil.`);
      let compressed: Buffer;
      try { compressed = fs.readFileSync(path.join(this.directory, file.file)); }
      catch { throw new Error(`Gömülü çeviri modeli eksik: ${file.file}`); }
      if (createHash('sha256').update(compressed).digest('hex') !== file.sha256) throw new Error(`Gömülü çeviri modeli doğrulanamadı: ${file.file}`);
      let expanded: Buffer;
      try { expanded = zlib.gunzipSync(compressed); }
      catch { throw new Error(`Gömülü çeviri modeli açılamadı: ${file.file}`); }
      if (file.uncompressedSha256 && createHash('sha256').update(expanded).digest('hex') !== file.uncompressedSha256) throw new Error(`Gömülü çeviri modeli açıldıktan sonra doğrulanamadı: ${file.file}`);
      return bytes(expanded);
    };
    return { model: read('model'), shortlist: read('shortlist'), vocabs: [read('vocab')], config: { 'gemm-precision': 'int8shiftAlphaAll' } };
  }
}

let translator: BatchTranslator | null = null;
let loadedDirectory = '';
let loadedPair: TranslationPair | null = null;
let queue = Promise.resolve();
async function processMessage(message: { id?: number; text?: string; modelDir?: string; pair?: TranslationPair; from?: string; to?: string; type?: string }) {
  if (message.type === 'shutdown') {
    await translator?.delete(); translator = null; loadedDirectory = ''; loadedPair = null;
    parentPort!.postMessage({ type: 'shutdown-complete' }); parentPort!.close(); return;
  }
  const { id, text, modelDir, pair = 'en-tr' } = message;
  if (!Number.isSafeInteger(id) || typeof text !== 'string' || typeof modelDir !== 'string' || !(pair in TRANSLATION_MODELS)) return;
  try {
    if (!translator || loadedDirectory !== modelDir || loadedPair !== pair) {
      await translator?.delete();
      translator = new BatchTranslator({ pivotLanguage: 'en', downloadTimeout: 0, workers: 1, batchSize: 1 }, new LocalBacking(modelDir, pair));
      loadedDirectory = modelDir; loadedPair = pair;
    }
    const model = TRANSLATION_MODELS[pair];
    const response = await translator.translate({ from: model.from, to: model.to, text, html: false });
    parentPort!.postMessage({ id, text: response.target.text });
  } catch (error) { parentPort!.postMessage({ id, error: error instanceof Error ? error.message : 'Çeviri başarısız.' }); }
}
parentPort.on('message', (message: { id?: number; text?: string; modelDir?: string; pair?: TranslationPair; from?: string; to?: string; type?: string }) => {
  queue = queue.then(() => processMessage(message)).catch((error) => {
    if (Number.isSafeInteger(message.id)) parentPort!.postMessage({ id: message.id, error: error instanceof Error ? error.message : 'Çeviri başarısız.' });
  });
});
