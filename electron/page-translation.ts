import { app } from 'electron';
import path from 'node:path';
import { Worker } from 'node:worker_threads';
import { ensureTranslationModels } from './translation-model-cache.js';
export { EN_TR_MODEL_FILES, EN_TR_MODEL_TOTAL_BYTES, isEnglishPage, shouldTranslateTextNode } from './page-translation-shared.js';

const modelDirectory = () => path.join(app.getPath('userData'), 'translation-models', 'en-tr');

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
export async function translateText(text: string, modelDir: string): Promise<string> {
  const current = getWorker(); const id = ++serial;
  const result = new Promise<string>((resolve, reject) => pending.set(id, { resolve, reject }));
  current.postMessage({ id, text, modelDir });
  try { return await result; } finally { idleTimer = setTimeout(terminateWorker, 60_000); idleTimer.unref(); }
}
export async function prepareTranslationModels(onProgress: (current: number, total: number) => void, signal?: AbortSignal) { return ensureTranslationModels(modelDirectory(), onProgress, signal); }
export function unloadTranslationModel() { terminateWorker(); }
