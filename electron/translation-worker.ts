import { parentPort } from 'node:worker_threads';
import { BatchTranslator, TranslatorBacking } from '@mkljczk/bergamot-translator';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath, pathToFileURL } from 'node:url';

if (!parentPort) throw new Error('Translation worker requires a parent port.');

const bytes = (buffer: Buffer): ArrayBuffer => buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength) as ArrayBuffer;
class LocalBacking extends TranslatorBacking {
  readonly directory: string;
  constructor(directory: string) {
    const packageWorker = path.join(path.dirname(fileURLToPath(import.meta.url)), 'bergamot-worker', 'translator-worker.cjs');
    super({ pivotLanguage: 'en', downloadTimeout: 0, workerUrl: pathToFileURL(packageWorker).href });
    this.directory = directory;
  }
  async loadModelRegistry() { return [{ from: 'en', to: 'tr', files: {} }] as never; }
  async loadTranslationModel() {
    const read = (name: string) => bytes(zlib.gunzipSync(fs.readFileSync(path.join(this.directory, name))));
    return { model: read('model.entr.intgemm.alphas.bin.gz'), shortlist: read('lex.50.50.entr.s2t.bin.gz'), vocabs: [read('vocab.entr.spm.gz')], config: { 'gemm-precision': 'int8shiftAlphaAll' } };
  }
}

let translator: BatchTranslator | null = null;
let loadedDirectory = '';
let queue = Promise.resolve();
async function processMessage(message: { id?: number; text?: string; modelDir?: string; type?: string }) {
  if (message.type === 'shutdown') {
    await translator?.delete(); translator = null; loadedDirectory = '';
    parentPort!.postMessage({ type: 'shutdown-complete' }); parentPort!.close(); return;
  }
  const { id, text, modelDir } = message;
  if (!Number.isSafeInteger(id) || typeof text !== 'string' || typeof modelDir !== 'string') return;
  try {
    if (!translator || loadedDirectory !== modelDir) {
      await translator?.delete();
      translator = new BatchTranslator({ pivotLanguage: 'en', downloadTimeout: 0, workers: 1, batchSize: 1 }, new LocalBacking(modelDir));
      loadedDirectory = modelDir;
    }
    const response = await translator.translate({ from: 'en', to: 'tr', text, html: false });
    parentPort!.postMessage({ id, text: response.target.text });
  } catch (error) { parentPort!.postMessage({ id, error: error instanceof Error ? error.message : 'Çeviri başarısız.' }); }
}
parentPort.on('message', (message: { id?: number; text?: string; modelDir?: string; type?: string }) => {
  queue = queue.then(() => processMessage(message)).catch((error) => {
    if (Number.isSafeInteger(message.id)) parentPort!.postMessage({ id: message.id, error: error instanceof Error ? error.message : 'Çeviri başarısız.' });
  });
});
