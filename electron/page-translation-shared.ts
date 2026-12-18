export const EN_TR_MODEL_FILES = [
  { key: 'shortlist', file: 'lex.50.50.entr.s2t.bin.gz', bytes: 1_546_258, sha256: 'cf74d4edec0b51affd30a43e6bd2c2274bf4ce7fd54c24fd293db2c5c4bf043d', remote: 'models/en-tr/spring-2024_LiFGeNrEQpKdNlziG2qP_A/exported/lex.50.50.entr.s2t.bin.gz' },
  { key: 'model', file: 'model.entr.intgemm.alphas.bin.gz', bytes: 13_159_314, sha256: '52d10136b1a4804879989aa9ee146e83ced75aa0ce2d371b4e582473ed6b9020', remote: 'models/en-tr/spring-2024_LiFGeNrEQpKdNlziG2qP_A/exported/model.entr.intgemm.alphas.bin.gz' },
  { key: 'vocab', file: 'vocab.entr.spm.gz', bytes: 395_473, sha256: '01e55973e65a34c5efbdce3968857d4e53998b4bef131c5125a19f8e44d8f87c', remote: 'models/en-tr/spring-2024_LiFGeNrEQpKdNlziG2qP_A/exported/vocab.entr.spm.gz' },
] as const;
export const EN_TR_MODEL_TOTAL_BYTES = EN_TR_MODEL_FILES.reduce((sum, file) => sum + file.bytes, 0);

export function isEnglishPage(language: string, sample: string): boolean {
  const declared = language.trim().toLowerCase().split(/[-_]/)[0];
  if (declared === 'en') return true;
  if (declared && declared !== 'und' && declared !== 'x-default') return false;
  const words = sample.toLowerCase().match(/[a-z]+/g) ?? [];
  if (words.length < 20) return false;
  const common = new Set(['the', 'and', 'is', 'are', 'for', 'with', 'that', 'this', 'from', 'you', 'your', 'to', 'of', 'in', 'on', 'as', 'it', 'we', 'can', 'will']);
  return words.filter((word) => common.has(word)).length / words.length >= 0.12;
}

export function shouldTranslateTextNode(node: { parentElement: { closest(selector: string): unknown } | null; textContent: string | null }): boolean {
  return Boolean(node.parentElement && node.textContent?.trim() && !node.parentElement.closest('code,pre,script,style,form,textarea,input,select,option,button,kbd,[contenteditable="true"]'));
}
