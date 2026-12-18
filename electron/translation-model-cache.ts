import { createHash } from 'node:crypto';
import { createReadStream, createWriteStream, existsSync, mkdirSync, renameSync, rmSync } from 'node:fs';
import { pipeline } from 'node:stream/promises';
import path from 'node:path';
import { EN_TR_MODEL_FILES, EN_TR_MODEL_TOTAL_BYTES } from './page-translation-shared.js';

export async function ensureTranslationModels(directory: string, onProgress: (current: number, total: number) => void, signal?: AbortSignal) {
  mkdirSync(directory, { recursive: true });
  const base = 'https://storage.googleapis.com/moz-fx-translations-data--303e-prod-translations-data/';
  let done = 0;
  for (const item of EN_TR_MODEL_FILES) {
    const finalPath = path.join(directory, item.file);
    if (existsSync(finalPath)) {
      const hash = createHash('sha256');
      for await (const chunk of createReadStream(finalPath)) {
        if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
        hash.update(chunk);
      }
      if (hash.digest('hex') === item.sha256) { done += item.bytes; onProgress(done, EN_TR_MODEL_TOTAL_BYTES); continue; }
      rmSync(finalPath, { force: true });
    }
    const response = await fetch(new URL(item.remote, base), { signal });
    if (!response.ok || !response.body) throw new Error(`Model indirilemedi (${response.status}).`);
    const temporary = `${finalPath}.part`;
    const hash = createHash('sha256');
    const { Transform } = await import('node:stream');
    const verifier = new Transform({ transform(chunk, _encoding, callback) { hash.update(chunk); callback(null, chunk); } });
    try {
      await pipeline(response.body as unknown as NodeJS.ReadableStream, verifier, createWriteStream(temporary, { mode: 0o600 }), { signal });
      if (hash.digest('hex') !== item.sha256) throw new Error('Model SHA-256 doğrulaması başarısız.');
      renameSync(temporary, finalPath);
    } catch (error) { rmSync(temporary, { force: true }); throw error; }
    done += item.bytes; onProgress(done, EN_TR_MODEL_TOTAL_BYTES);
  }
  return directory;
}
