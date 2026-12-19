import { app } from 'electron';
import path from 'node:path';
import { Worker } from 'node:worker_threads';
import { createHash } from 'node:crypto';
import { createReadStream, statSync } from 'node:fs';
import { resolveTranslationModelsRoot, shouldTranslateTextNode, TRANSLATION_MODELS, translationModelDirectory, type TranslationPair } from './page-translation-shared.js';
export { EN_TR_MODEL_FILES, EN_TR_MODEL_TOTAL_BYTES, EMBEDDED_MODEL_TOTAL_BYTES, isEnglishPage, detectPageLanguage, detectSelectedTextLanguage, prepareSelectedText, canOfferSelectedTextTranslation, resolveTranslationModelsRoot, translationModelDirectory, translationPairForLanguages, shouldTranslateTextNode } from './page-translation-shared.js';
export type { TranslationPair } from './page-translation-shared.js';

const modelRoot = () => resolveTranslationModelsRoot(app.getAppPath(), process.resourcesPath, app.isPackaged);

let worker: Worker | null = null;
let idleTimer: ReturnType<typeof setTimeout> | null = null;
let serial = 0;
const pending = new Map<number, { resolve(value: string): void; reject(error: Error): void }>();
function terminateWorker() {
  if (idleTimer) clearTimeout(idleTimer);
  idleTimer = null;
  for (const item of pending.values()) item.reject(new Error('Çeviri worker kapatıldı.'));
  pending.clear();
  const current = worker; worker = null;
  if (current) {
    const forceTimer = setTimeout(() => { void current.terminate(); }, 3000); forceTimer.unref();
    current.once('exit', () => clearTimeout(forceTimer));
    try { current.postMessage({ type: 'shutdown' }); } catch { void current.terminate(); }
  }
}
function getWorker() {
  if (!worker) {
    const appPath = app.getAppPath();
    const workerRoot = appPath.endsWith('.asar') ? `${appPath}.unpacked` : appPath;
    const workerPath = path.join(workerRoot, 'dist-electron', 'translation-worker.mjs');
    worker = new Worker(workerPath);
    worker.on('message', (message: { id: number; text?: string; error?: string }) => {
      const job = pending.get(message.id); if (!job) return; pending.delete(message.id);
      message.error ? job.reject(new Error(message.error)) : job.resolve(message.text ?? '');
    });
    worker.on('error', (error) => { for (const item of pending.values()) item.reject(error); pending.clear(); worker = null; });
  }
  if (idleTimer) clearTimeout(idleTimer);
  return worker;
}
export async function translateText(text: string, modelDir: string, pair: TranslationPair = 'en-tr', signal?: AbortSignal): Promise<string> {
  const current = getWorker(); const id = ++serial;
  const result = new Promise<string>((resolve, reject) => {
    if (signal?.aborted) { reject(new DOMException('Aborted', 'AbortError')); return; }
    const onAbort = () => { pending.delete(id); reject(new DOMException('Aborted', 'AbortError')); };
    signal?.addEventListener('abort', onAbort, { once: true });
    pending.set(id, {
      resolve(value) { signal?.removeEventListener('abort', onAbort); resolve(value); },
      reject(error) { signal?.removeEventListener('abort', onAbort); reject(error); },
    });
  });
  if (pending.has(id)) current.postMessage({ id, text, modelDir, pair });
  try { return await result; } finally { idleTimer = setTimeout(terminateWorker, 60_000); idleTimer.unref(); }
}
export async function prepareTranslationModels(pair: TranslationPair, onProgress: (current: number, total: number) => void = () => undefined, signal?: AbortSignal) {
  const model = TRANSLATION_MODELS[pair];
  if (!model) throw new Error('Bu dil çifti için gömülü çeviri modeli bulunamadı.');
  const directory = translationModelDirectory(modelRoot(), pair);
  let checkedBytes = 0;
  for (const file of model.files) {
    if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
    const filename = path.join(directory, file.file);
    let info;
    try { info = statSync(filename); } catch { throw new Error(`Gömülü çeviri modeli eksik: ${file.file}`); }
    if (!info.isFile() || info.size !== file.bytes) throw new Error(`Gömülü çeviri modeli bozuk: ${file.file}`);
    const hash = createHash('sha256');
    try { for await (const chunk of createReadStream(filename)) { if (signal?.aborted) throw new DOMException('Aborted', 'AbortError'); hash.update(chunk); } }
    catch (error) { if (error instanceof DOMException && error.name === 'AbortError') throw error; throw new Error(`Gömülü çeviri modeli okunamadı: ${file.file}`); }
    if (hash.digest('hex') !== file.sha256) throw new Error(`Gömülü çeviri modeli doğrulanamadı: ${file.file}`);
    checkedBytes += file.bytes;
    onProgress(checkedBytes, model.files.reduce((sum, item) => sum + item.bytes, 0));
  }
  return directory;
}
export function unloadTranslationModel() { terminateWorker(); }
