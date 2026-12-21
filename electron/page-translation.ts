import { app } from 'electron';
import path from 'node:path';
import { Worker } from 'node:worker_threads';
import { createHash } from 'node:crypto';
import { createReadStream, existsSync, statSync } from 'node:fs';
import { debugTranslationLog, getTranslationDebugLogPath, resolveTranslationModelsRoot, setTranslationDebugLogPath, shouldTranslateTextNode, TRANSLATION_MODELS, translationModelDirectory, type TranslationPair } from './page-translation-shared.js';
export { EN_TR_MODEL_FILES, EN_TR_MODEL_TOTAL_BYTES, EMBEDDED_MODEL_TOTAL_BYTES, TRANSLATION_STALL_TIMEOUT_MS, debugTranslationLog, getTranslationDebugLogPath, isEnglishPage, detectPageLanguage, detectSelectedTextLanguage, maskHomeDirectory, prepareSelectedText, canOfferSelectedTextTranslation, resolveTranslationModelsRoot, setTranslationDebugLogPath, translationModelDirectory, translationPairForLanguages, shouldTranslateTextNode } from './page-translation-shared.js';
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
    debugTranslationLog('worker-terminate');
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
    const debugLogPath = getTranslationDebugLogPath() ?? path.join(app.getPath('userData'), 'translation-debug.log');
    if (!getTranslationDebugLogPath()) setTranslationDebugLogPath(debugLogPath);
    debugTranslationLog('worker-spawn', `packaged=${app.isPackaged} appPath=${appPath} workerRoot=${workerRoot} workerPath=${workerPath} exists=${existsSync(workerPath)}`);
    const created = new Worker(workerPath, { workerData: { debugLogPath } });
    worker = created;
    created.on('online', () => debugTranslationLog('worker-online', `threadId=${created.threadId}`));
    created.on('message', (message: { id: number; text?: string; error?: string }) => {
      const job = pending.get(message.id); if (!job) return; pending.delete(message.id);
      if (message.error) {
        debugTranslationLog('worker-message-error', `id=${message.id} error=${message.error}`);
        job.reject(new Error(message.error));
      } else {
        job.resolve(message.text ?? '');
      }
    });
    created.on('error', (error) => {
      debugTranslationLog('worker-error', `${error instanceof Error ? `${error.name}:${error.message}` : String(error)}`);
      for (const item of pending.values()) item.reject(error);
      pending.clear();
      if (worker === created) worker = null;
    });
    created.on('exit', (code) => {
      debugTranslationLog('worker-exit', `code=${code}`);
      if (worker === created) worker = null;
      if (pending.size > 0) {
        const err = new Error(`Çeviri worker beklenmedik şekilde sonlandı (kod=${code}).`);
        for (const item of pending.values()) item.reject(err);
        pending.clear();
      }
    });
  }
  if (idleTimer) clearTimeout(idleTimer);
  return worker;
}
export async function translateText(text: string, modelDir: string, pair: TranslationPair = 'en-tr', signal?: AbortSignal): Promise<string> {
  const startedAt = Date.now();
  const current = getWorker(); const id = ++serial;
  debugTranslationLog('translate-request', `id=${id} pair=${pair} len=${text.length}`);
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
  try {
    return await result;
  } catch (error) {
    debugTranslationLog('translate-failed', `id=${id} durationMs=${Date.now() - startedAt} err=${error instanceof Error ? `${error.name}:${error.message}` : String(error)}`);
    throw error;
  } finally { idleTimer = setTimeout(terminateWorker, 60_000); idleTimer.unref(); }
}
export async function prepareTranslationModels(pair: TranslationPair, onProgress: (current: number, total: number) => void = () => undefined, signal?: AbortSignal) {
  const model = TRANSLATION_MODELS[pair];
  if (!model) throw new Error('Bu dil çifti için gömülü çeviri modeli bulunamadı.');
  const root = modelRoot();
  const directory = translationModelDirectory(root, pair);
  debugTranslationLog('models-prepare-start', `pair=${pair} root=${root} dir=${directory} exists=${existsSync(directory)}`);
  let checkedBytes = 0;
  for (const file of model.files) {
    if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
    const filename = path.join(directory, file.file);
    let info;
    try { info = statSync(filename); } catch (err) {
      debugTranslationLog('model-stat-error', `file=${filename} err=${err instanceof Error ? err.message : String(err)}`);
      throw new Error(`Gömülü çeviri modeli eksik: ${file.file}`);
    }
    if (!info.isFile() || info.size !== file.bytes) {
      debugTranslationLog('model-size-mismatch', `file=${file.file} actual=${info.size} expected=${file.bytes}`);
      throw new Error(`Gömülü çeviri modeli bozuk: ${file.file}`);
    }
    const hash = createHash('sha256');
    try { for await (const chunk of createReadStream(filename)) { if (signal?.aborted) throw new DOMException('Aborted', 'AbortError'); hash.update(chunk); } }
    catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') throw error;
      debugTranslationLog('model-read-error', `file=${file.file} err=${error instanceof Error ? error.message : String(error)}`);
      throw new Error(`Gömülü çeviri modeli okunamadı: ${file.file}`);
    }
    const digest = hash.digest('hex');
    if (digest !== file.sha256) {
      debugTranslationLog('model-sha-mismatch', `file=${file.file}`);
      throw new Error(`Gömülü çeviri modeli doğrulanamadı: ${file.file}`);
    }
    debugTranslationLog('model-verified', `file=${file.file} bytes=${file.bytes}`);
    checkedBytes += file.bytes;
    onProgress(checkedBytes, model.files.reduce((sum, item) => sum + item.bytes, 0));
  }
  debugTranslationLog('models-prepare-done', `pair=${pair} dir=${directory}`);
  return directory;
}
export function unloadTranslationModel() { terminateWorker(); }
