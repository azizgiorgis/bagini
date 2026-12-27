import { appendFileSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export type TranslationPair = 'en-tr' | 'tr-en';
export type TranslationLanguage = 'en' | 'tr';
export const TRANSLATION_MODELS: Record<TranslationPair, { from: TranslationLanguage; to: TranslationLanguage; gemmPrecision: 'int8shiftAlphaAll' | 'int8shiftAll'; files: readonly { key: string; file: string; bytes: number; sha256: string; uncompressedSha256: string }[] }> = {
  'en-tr': { from: 'en', to: 'tr', gemmPrecision: 'int8shiftAlphaAll', files: [
    { key: 'shortlist', file: 'lex.50.50.entr.s2t.bin.gz', bytes: 332_407, sha256: 'a456b214a28349fe17e858fd35fa957f9966930423f74032d52e94dd22b0aeaf', uncompressedSha256: '' },
    { key: 'model', file: 'model.entr.intgemm.alphas.bin.gz', bytes: 14_129_267, sha256: 'f7172f35b77adc04f4a07f1e04564587864a22bc36f59127c07e907515dc9608', uncompressedSha256: 'f372e6504405ba324242e0711dd0d9fa5270e5a1b34f903d4f40291104efbe3a' },
    { key: 'vocab', file: 'vocab.entr.spm.gz', bytes: 415_653, sha256: 'dd362bccb2d124d60e6450c020d48bde4ffe9a0447d4e62ef142b37b2519e532', uncompressedSha256: '' },
  ] },
  'tr-en': { from: 'tr', to: 'en', gemmPrecision: 'int8shiftAlphaAll', files: [
    { key: 'shortlist', file: 'lex.50.50.tren.s2t.bin.gz', bytes: 2_470_683, sha256: 'e06304247fc4dfd55fcab21bfc9656a28f81fcf8efb2ccb0a5796b296bfeac1b', uncompressedSha256: '' },
    { key: 'model', file: 'model.tren.intgemm.alphas.bin.gz', bytes: 12_362_908, sha256: '0939c2d12325a2f80a92d3c3ddaf718510837d03ee59303aa963b179368ec68a', uncompressedSha256: 'bd18594ac5a7f1d9997e7ea5bd80272082219cf8b1ce604766e4f207eb86abbf' },
    { key: 'vocab', file: 'vocab.tren.spm.gz', bytes: 409_060, sha256: 'dfa22c3d15a6bdfb7765edc9e42c77daff8597a9ebe088fe886094ff0baeaef1', uncompressedSha256: '' },
  ] },
};
export const EN_TR_MODEL_FILES = TRANSLATION_MODELS['en-tr'].files;
export const EN_TR_MODEL_TOTAL_BYTES = EN_TR_MODEL_FILES.reduce((sum, file) => sum + file.bytes, 0);
export const EMBEDDED_MODEL_TOTAL_BYTES = Object.values(TRANSLATION_MODELS).flatMap((model) => model.files).reduce((sum, file) => sum + file.bytes, 0);

export const TRANSLATION_STALL_TIMEOUT_MS = 20_000;
export const TRANSLATION_DEBUG_LOG_MAX_BYTES = 1024 * 1024;

let translationDebugLogPath: string | null = null;

export function setTranslationDebugLogPath(filePath: string | null): void {
  translationDebugLogPath = filePath && filePath.trim() ? filePath : null;
}

export function getTranslationDebugLogPath(): string | null {
  return translationDebugLogPath;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function maskHomeDirectory(value: string, homeDir: string = os.homedir()): string {
  if (!value || !homeDir) return value;
  const trimmed = homeDir.replace(/[\\/]+$/, '');
  if (!trimmed) return value;
  const variants = new Set<string>([trimmed]);
  if (trimmed.includes('\\')) {
    const forward = trimmed.replace(/\\/g, '/');
    variants.add(forward);
    const encoded = forward.split('/').map((part, index) => (index === 0 && /^[A-Za-z]:$/.test(part) ? part : encodeURIComponent(part))).join('/');
    variants.add(encoded);
  } else {
    const encoded = trimmed.split('/').map((part) => (part ? encodeURIComponent(part) : '')).join('/');
    variants.add(encoded);
  }
  let masked = value;
  for (const variant of [...variants].sort((a, b) => b.length - a.length)) {
    if (!variant) continue;
    const flags = trimmed.includes('\\') ? 'gi' : 'g';
    const pattern = new RegExp(`${escapeRegExp(variant)}(?=$|[\\\\/\\s'"\\)\\],;:])`, flags);
    masked = masked.replace(pattern, '~');
  }
  return masked;
}

function appendDebugLogFile(filePath: string, line: string, maxBytes = TRANSLATION_DEBUG_LOG_MAX_BYTES): void {
  try {
    mkdirSync(path.dirname(filePath), { recursive: true });
    let size = 0;
    try { size = statSync(filePath).size; } catch { size = 0; }
    const lineBytes = Buffer.byteLength(line, 'utf8');
    if (size > 0 && size + lineBytes > maxBytes) {
      const keepBytes = Math.max(0, Math.floor(maxBytes / 2) - lineBytes);
      let tail = Buffer.alloc(0);
      if (keepBytes > 0) {
        const existing = readFileSync(filePath);
        const sliced = existing.subarray(Math.max(0, existing.length - keepBytes));
        const newlineIndex = sliced.indexOf(0x0a);
        tail = newlineIndex >= 0 ? sliced.subarray(newlineIndex + 1) : sliced;
      }
      writeFileSync(filePath, tail, { mode: 0o600 });
    }
    appendFileSync(filePath, line, { mode: 0o600 });
  } catch {
    // Diagnostic log I/O must never interfere with translation.
  }
}

export function debugTranslationLog(stage: string, detail?: string): void {
  if (typeof process === 'undefined' || process.env?.BAGIN_DEBUG_TRANSLATION !== '1') return;
  const maskedDetail = detail ? maskHomeDirectory(detail) : undefined;
  const suffix = maskedDetail ? ` ${maskedDetail}` : '';
  process.stderr.write(`[TRANSLATION_DEBUG] ${stage}${suffix}\n`);
  if (translationDebugLogPath) {
    appendDebugLogFile(translationDebugLogPath, `${new Date().toISOString()} [TRANSLATION_DEBUG] ${stage}${suffix}\n`);
  }
}

export function resolveTranslationModelsRoot(appPath: string, resourcesPath: string, isPackaged: boolean, pathApi: typeof path = path): string {
  return isPackaged ? pathApi.join(resourcesPath, 'translation-models') : pathApi.join(appPath, 'resources', 'translation-models');
}

export function translationModelDirectory(root: string, pair: TranslationPair, pathApi: typeof path = path): string {
  return pathApi.join(root, pair);
}

export function translationPairForLanguages(from: string, to: string): TranslationPair | null {
  return (from === 'en' && to === 'tr') || (from === 'tr' && to === 'en') ? `${from}-${to}` as TranslationPair : null;
}

export function detectPageLanguage(language: string, sample: string): TranslationLanguage | null {
  const declared = language.trim().toLowerCase().split(/[-_]/)[0];
  if (declared === 'en' || declared === 'tr') return declared;
  if (declared && declared !== 'und' && declared !== 'x-default') return null;
  const text = sample.toLowerCase();
  const turkishChars = (text.match(/[çğıöşü]/g) ?? []).length;
  const turkishWords = (text.match(/\b(ve|bir|bu|için|ile|olarak|değil|olan|daha|çok|gibi|üzerinde|tarafından)\b/g) ?? []).length;
  if (turkishChars >= 2 || turkishWords >= 3) return 'tr';
  const words = text.match(/[a-z]+/g) ?? [];
  if (words.length < 20) return null;
  const common = new Set(['the', 'and', 'is', 'are', 'for', 'with', 'that', 'this', 'from', 'you', 'your', 'to', 'of', 'in', 'on', 'as', 'it', 'we', 'can', 'will']);
  return words.filter((word) => common.has(word)).length / words.length >= 0.12 ? 'en' : null;
}

export function detectSelectedTextLanguage(sample: string): TranslationLanguage | null {
  const text = sample.toLowerCase();
  const turkishChars = (text.match(/[çğıöşü]/g) ?? []).length;
  const turkishWords = (text.match(/\b(ve|bir|bu|için|ile|olarak|değil|olan|daha|çok|gibi|üzerinde|tarafından|merhaba|nasıl)\b/g) ?? []).length;
  if (turkishChars > 0 || turkishWords >= 1) return 'tr';
  const englishWords = (text.match(/\b(the|and|is|are|for|with|that|this|from|you|your|to|of|in|on|as|it|we|can|will|hello|how|what|where|when|have|has|was|were)\b/g) ?? []).length;
  if (englishWords >= 1 || /\b(hello|thanks|please|good|morning|world)\b/i.test(text)) return 'en';
  return detectPageLanguage('', sample);
}

export function isEnglishPage(language: string, sample: string): boolean {
  return detectPageLanguage(language, sample) === 'en';
}

export function prepareSelectedText(selection: string, maxLength = 2000): { text: string; truncated: boolean } {
  const normalized = selection.trim();
  return { text: normalized.slice(0, maxLength), truncated: normalized.length > maxLength };
}

export function canOfferSelectedTextTranslation(isEditable: boolean, formControlType: string, selection: string): boolean {
  return !isEditable && formControlType === 'none' && selection.trim().length > 0;
}

export function shouldTranslateTextNode(node: { parentElement: { closest(selector: string): unknown } | null; textContent: string | null }): boolean {
  return Boolean(node.parentElement && node.textContent?.trim() && !node.parentElement.closest('code,pre,script,style,form,textarea,input,select,option,button,kbd,[contenteditable="true"]'));
}
