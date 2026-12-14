export type DetectionMode = 'login' | 'signup' | 'change' | 'username-only' | 'password-only';

export type DetectionReason = {
  rule: string;
  matched: boolean;
  count?: number;
};

export type FormDetectionResult = {
  usernameField: HTMLInputElement | null;
  passwordField: HTMLInputElement | null;
  mode: DetectionMode | null;
  reasons: DetectionReason[];
};

export type InputDiagnostic = {
  index: number;
  type: string;
  visible: boolean;
  editable: boolean;
  usernameCandidate: boolean;
  passwordCandidate: boolean;
  searchField: boolean;
  excludedBy: string | null;
  width: number;
  height: number;
  opacity: number;
  displayNone: boolean;
  visibilityHidden: boolean;
  opacityHidden: boolean;
  offscreen: boolean;
  zeroSize: boolean;
  ariaHidden: boolean;
  honeypot: boolean;
  searchRule: string | null;
  searchSource: string | null;
  searchWord: string | null;
  searchAncestorTag: string | null;
  searchAncestorRole: string | null;
  searchAncestorDepth: number | null;
};

type DetectionRoot = Document | ShadowRoot | Element;
type InputRecord = { field: HTMLInputElement; doc: Document; index: number };

const identityWords = new Set([
  'user', 'username', 'login', 'email', 'mail', 'posta', 'eposta', 'kullanici', 'kimlik', 'tckn', 'tc',
  'kullanıcı', 'hesap', 'account', 'identifier', 'identity', 'telefon', 'phone', 'telephone', 'mobile', 'numara', 'number',
]);
const searchWords = new Set(['ara', 'arama', 'search', 'searchbox', 'query', 'q']);
const continueWords = new Set(['devam', 'next', 'ileri', 'continue']);
const confirmationWords = new Set(['confirm', 'confirmation', 'repeat', 'retype', 'again', 'tekrar', 'onay', 'dogrula', 'doğrula', 'yeniden']);
const currentPasswordWords = new Set(['current', 'old', 'existing', 'eski', 'mevcut']);

function splitWords(value: string): string[] {
  const camelSeparated = value.replace(/([\p{Ll}\p{N}])([\p{Lu}])/gu, '$1 $2');
  return camelSeparated.toLocaleLowerCase('tr-TR').split(/[^\p{L}\p{N}]+/u).filter(Boolean);
}

function unique<T>(values: T[]): T[] { return [...new Set(values)]; }

function rootDocument(root: DetectionRoot): Document | null {
  if (!root) return null;
  if (root.nodeType === 9) return root as Document;
  if (root.nodeType === 11) return (root as ShadowRoot).ownerDocument ?? null;
  return (root as Element).ownerDocument ?? null;
}

function collectInputs(root: DetectionRoot): InputRecord[] {
  const rootDoc = rootDocument(root);
  if (!rootDoc) return [];
  const rootOrigin = rootDoc.defaultView?.location.origin ?? null;
  const records: InputRecord[] = [];
  const visitedRoots = new Set<Node>();
  const visitedFrames = new Set<HTMLIFrameElement | HTMLFrameElement>();
  const visit = (node: Node, owner: Document) => {
    if (visitedRoots.has(node)) return;
    visitedRoots.add(node);
    if (node.nodeType === 1) {
      const element = node as Element;
      if (element.tagName.toLowerCase() === 'input') records.push({ field: element as HTMLInputElement, doc: owner, index: records.length });
      const shadow = (element as HTMLElement).shadowRoot;
      if (shadow?.mode === 'open') visit(shadow, owner);
      if (element.tagName.toLowerCase() === 'iframe' || element.tagName.toLowerCase() === 'frame') {
        const frame = element as HTMLIFrameElement | HTMLFrameElement;
        if (!visitedFrames.has(frame)) {
          visitedFrames.add(frame);
          try {
            const childDoc = frame.contentDocument;
            const childWindow = frame.contentWindow;
            if (childDoc && childWindow) {
              // Reading frame.contentWindow.document is guarded by Chromium's same-origin
              // policy. This also handles inherited about:srcdoc/file origins whose
              // serialized location.origin can differ despite being directly accessible.
              const directlyAccessible = childWindow.document === childDoc;
              const childOrigin = childWindow.location.origin;
              const inheritedAboutDocument = /^about:(?:srcdoc|blank)(?:$|[?#])/i.test(childDoc.URL);
              const sameOrigin = directlyAccessible && (childOrigin === rootOrigin || inheritedAboutDocument);
              if (sameOrigin) visit(childDoc, childDoc);
            }
          } catch { /* Cross-origin frames are not inspected. */ }
        }
      }
    }
    for (const child of Array.from(node.childNodes)) visit(child, owner);
  };
  visit(root, rootDoc);
  return records;
}

function composedParent(element: Element | null): Element | null {
  return element?.parentElement ?? (element?.getRootNode() as ShadowRoot)?.host ?? null;
}

function composedDistance(first: Element, second: Element): number {
  const firstAncestors = new Map<Element, number>();
  let distance = 0;
  for (let node: Element | null = first; node; node = composedParent(node)) firstAncestors.set(node, distance++);
  distance = 0;
  for (let node: Element | null = second; node; node = composedParent(node)) {
    const firstDistance = firstAncestors.get(node);
    if (firstDistance !== undefined) return firstDistance + distance;
    distance++;
  }
  return Number.MAX_SAFE_INTEGER;
}

function commonAncestor(first: Element, second: Element): Element | null {
  const ancestors = new Set<Element>();
  for (let node: Element | null = first; node; node = composedParent(node)) ancestors.add(node);
  for (let node: Element | null = second; node; node = composedParent(node)) if (ancestors.has(node)) return node;
  return null;
}

type SearchDecision = {
  matched: boolean;
  rule: string | null;
  source: string | null;
  word: string | null;
  ancestorTag: string | null;
  ancestorRole: string | null;
  ancestorDepth: number | null;
};

const nonSearchableTypes = new Set(['password', 'checkbox', 'radio', 'hidden', 'button', 'submit', 'reset', 'image', 'file']);
const textLikeTypes = new Set(['text', 'email', 'tel', 'number', 'url', 'search']);

function searchDecision(field: HTMLInputElement): SearchDecision {
  const type = field.type?.toLocaleLowerCase('tr-TR') || 'text';
  const none: SearchDecision = { matched: false, rule: null, source: null, word: null, ancestorTag: null, ancestorRole: null, ancestorDepth: null };
  if (nonSearchableTypes.has(type) || !textLikeTypes.has(type)) return none;
  if (type === 'search') return { ...none, matched: true, rule: 'type=search', source: 'type', word: 'search' };

  const ownRole = field.getAttribute('role')?.toLocaleLowerCase('tr-TR');
  if (ownRole === 'searchbox') return { ...none, matched: true, rule: 'role=searchbox', source: 'field role', word: 'searchbox' };
  if (ownRole === 'search') return { ...none, matched: true, rule: 'role=search', source: 'field role', word: 'search' };

  let depth = 1;
  for (let node = composedParent(field); node; node = composedParent(node), depth++) {
    const role = node.getAttribute('role')?.toLocaleLowerCase('tr-TR') ?? null;
    const tag = node.tagName.toLowerCase();
    if (tag === 'form' && role === 'search') {
      return { ...none, matched: true, rule: 'form[role=search]', source: 'ancestor role=search', ancestorTag: tag, ancestorRole: role, ancestorDepth: depth };
    }
    if (role === 'search') {
      return { ...none, matched: true, rule: '[role=search]', source: 'ancestor role=search', ancestorTag: tag, ancestorRole: role, ancestorDepth: depth };
    }
    if (tag === 'search') {
      return { ...none, matched: true, rule: '<search>', source: 'ancestor tag', ancestorTag: tag, ancestorRole: role, ancestorDepth: depth };
    }
  }

  const ownAttributes: { source: string; value: string; allowSingleQ: boolean }[] = [
    { source: 'id', value: field.id, allowSingleQ: true },
    { source: 'name', value: field.name, allowSingleQ: true },
    { source: 'class', value: field.getAttribute('class') ?? '', allowSingleQ: false },
    { source: 'placeholder', value: field.getAttribute('placeholder') ?? '', allowSingleQ: false },
    { source: 'aria-label', value: field.getAttribute('aria-label') ?? '', allowSingleQ: true },
    { source: 'title', value: field.getAttribute('title') ?? '', allowSingleQ: false },
  ];
  for (const attribute of ownAttributes) {
    for (const word of splitWords(attribute.value)) {
      if (!searchWords.has(word) || word === 'q' && !attribute.allowSingleQ) continue;
      return { ...none, matched: true, rule: 'exact-word', source: attribute.source, word };
    }
  }
  return none;
}

function metadataElements(field: HTMLInputElement): Element[] {
  const doc = field.ownerDocument;
  const root = field.getRootNode() as Document | ShadowRoot;
  const labels: Element[] = [];
  const id = field.id;
  if (id) {
    const normalizedId = id.toLocaleLowerCase('tr-TR');
    for (const label of Array.from(doc.querySelectorAll('label[for]'))) {
      if (label.getAttribute('for')?.toLocaleLowerCase('tr-TR') === normalizedId) labels.push(label);
    }
    if ('querySelectorAll' in root) {
      for (const label of Array.from(root.querySelectorAll('label[for]'))) {
        if (label.getAttribute('for')?.toLocaleLowerCase('tr-TR') === normalizedId) labels.push(label);
      }
    }
  }
  if (field.labels) labels.push(...Array.from(field.labels));
  const ancestorLabel = field.closest('label');
  if (ancestorLabel) labels.push(ancestorLabel);

  const labelledBy = (field.getAttribute('aria-labelledby') ?? '').split(/\s+/).filter(Boolean);
  const refs: Element[] = [];
  for (const idref of labelledBy) {
    const referenced = ('getElementById' in root ? root.getElementById(idref) : null) ?? doc.getElementById(idref);
    if (referenced) refs.push(referenced);
  }
  return unique([...labels, ...refs]);
}

function previousLabelText(field: HTMLInputElement): string[] {
  const values: string[] = [];
  let branch: Element = field;
  for (let parent = composedParent(branch), depth = 0; parent && depth < 4; parent = composedParent(parent), depth++) {
    let sibling = branch.previousElementSibling;
    let siblings = 0;
    while (sibling && siblings < 3) {
      const labels = sibling.matches('label') ? [sibling] : Array.from(sibling.querySelectorAll('label'));
      const content = labels.map((label) => label.textContent ?? '').join(' ');
      values.push(content || sibling.textContent || '');
      sibling = sibling.previousElementSibling;
      siblings++;
    }
    branch = parent;
  }
  return values;
}

function metadata(field: HTMLInputElement): string[] {
  const root = field.getRootNode() as Document | ShadowRoot;
  const labelledBy = (field.getAttribute('aria-labelledby') ?? '').split(/\s+/).filter(Boolean);
  const labelledByText = labelledBy.map((id) => (('getElementById' in root ? root.getElementById(id) : null) ?? field.ownerDocument.getElementById(id))?.textContent ?? '');
  return [
    field.name,
    field.id,
    field.getAttribute('autocomplete') ?? '',
    field.getAttribute('aria-label') ?? '',
    field.getAttribute('title') ?? '',
    field.getAttribute('placeholder') ?? '',
    ...labelledByText,
    ...metadataElements(field).map((label) => label.textContent ?? ''),
    ...previousLabelText(field),
  ].filter(Boolean);
}

function tokensFor(field: HTMLInputElement): Set<string> {
  return new Set(metadata(field).flatMap(splitWords));
}

function isSearchField(field: HTMLInputElement): boolean {
  return searchDecision(field).matched;
}

function isHoneypot(field: HTMLInputElement): boolean {
  const tokens = new Set([...splitWords(field.name), ...splitWords(field.id), ...splitWords(field.className)]);
  return tokens.has('honeypot') || tokens.has('botfield');
}

function inspectInput(field: HTMLInputElement, index: number): InputDiagnostic {
  const type = field.type?.toLocaleLowerCase('tr-TR') || 'text';
  const win = field.ownerDocument.defaultView;
  const rect = field.getBoundingClientRect();
  const width = Number.isFinite(rect.width) ? Math.round(rect.width * 100) / 100 : 0;
  const height = Number.isFinite(rect.height) ? Math.round(rect.height * 100) / 100 : 0;
  let displayNone = false;
  let visibilityHidden = false;
  let opacity = 1;
  let opacityHidden = false;
  let ariaHidden = false;
  if (win) {
    for (let node: Element | null = field; node; node = composedParent(node)) {
      if (node.getAttribute('aria-hidden')?.toLocaleLowerCase('tr-TR') === 'true') ariaHidden = true;
      const style = win.getComputedStyle(node);
      if (style.display === 'none') displayNone = true;
      if (style.visibility === 'hidden' || style.visibility === 'collapse') visibilityHidden = true;
      const nodeOpacity = Number(style.opacity);
      if (Number.isFinite(nodeOpacity) && nodeOpacity <= 0) opacityHidden = true;
      if (node === field) {
        opacity = Number.isFinite(nodeOpacity) ? nodeOpacity : 1;
      }
    }
  }
  const zeroSize = !(rect.width > 0 && rect.height > 0);
  const viewportWidth = win?.innerWidth || field.ownerDocument.documentElement.clientWidth;
  const viewportHeight = win?.innerHeight || field.ownerDocument.documentElement.clientHeight;
  const offscreen = rect.right <= 0 || rect.bottom <= 0 || rect.left >= viewportWidth || rect.top >= viewportHeight;
  const honeypot = isHoneypot(field);
  const visible = !field.hidden && !ariaHidden && !displayNone && !visibilityHidden && !opacityHidden && !zeroSize && !offscreen;
  const editable = !field.disabled && !field.readOnly;
  const search = searchDecision(field);
  const searchField = search.matched;
  const usernameCandidate = visible && editable && !honeypot && !searchField && ['text', 'email', 'tel', 'number'].includes(type);
  const passwordCandidate = visible && editable && !honeypot && !searchField && type === 'password';
  let excludedBy: string | null = null;
  if (type === 'hidden') excludedBy = 'hidden-type';
  else if (field.hidden) excludedBy = 'hidden-attribute';
  else if (!editable) excludedBy = field.disabled ? 'disabled' : 'readonly';
  else if (honeypot) excludedBy = 'honeypot';
  else if (ariaHidden) excludedBy = 'aria-hidden';
  else if (displayNone) excludedBy = 'display-none';
  else if (visibilityHidden) excludedBy = 'visibility-hidden';
  else if (opacityHidden) excludedBy = 'opacity-zero';
  else if (zeroSize) excludedBy = 'zero-size';
  else if (offscreen) excludedBy = 'offscreen';
  else if (searchField) excludedBy = 'search-field';
  else if (!usernameCandidate && !passwordCandidate) excludedBy = 'unsupported-type';

  return {
    index, type, visible, editable, usernameCandidate, passwordCandidate, searchField, excludedBy,
    width, height, opacity, displayNone, visibilityHidden, opacityHidden, offscreen, zeroSize, ariaHidden, honeypot,
    searchRule: search.rule, searchSource: search.source, searchWord: search.word,
    searchAncestorTag: search.ancestorTag, searchAncestorRole: search.ancestorRole, searchAncestorDepth: search.ancestorDepth,
  };
}

function hasIdentityHint(field: HTMLInputElement): boolean {
  const type = field.type.toLocaleLowerCase('tr-TR') || 'text';
  const autocomplete = field.getAttribute('autocomplete')?.toLocaleLowerCase('tr-TR') ?? '';
  const inputMode = field.getAttribute('inputmode')?.toLocaleLowerCase('tr-TR') ?? '';
  const tokens = tokensFor(field);
  return autocomplete === 'username' || autocomplete === 'email' || ['email', 'tel', 'number'].includes(type) ||
    ['numeric', 'decimal', 'tel', 'email'].includes(inputMode) || [...identityWords].some((word) => tokens.has(word));
}

function hasWords(field: HTMLInputElement, words: Set<string>): boolean {
  return [...tokensFor(field)].some((word) => words.has(word));
}

function sameScope(candidate: HTMLInputElement, password: HTMLInputElement): boolean {
  if (candidate.ownerDocument !== password.ownerDocument) return false;
  const passwordForm = password.form ?? password.closest('form');
  const candidateForm = candidate.form ?? candidate.closest('form');
  if (passwordForm) return candidateForm === passwordForm;
  const common = commonAncestor(candidate, password);
  return !!common && common !== candidate.ownerDocument.body && common !== candidate.ownerDocument.documentElement;
}

function formContinueControls(field: HTMLInputElement): number {
  let container: Element | null = field.form ?? field.closest('form');
  if (!container) {
    for (let node = composedParent(field); node; node = composedParent(node)) {
      if (node.getAttribute('role') === 'dialog' || node.tagName.toLowerCase() === 'fieldset') {
        container = node;
        break;
      }
    }
  }
  container ??= commonAncestor(field, field.parentElement ?? field);
  if (!container) return 0;
  return Array.from(container.querySelectorAll('button,input[type="submit"],input[type="button"],[role="button"]'))
    .filter((control) => splitWords([
      control.textContent ?? '', control.getAttribute('value') ?? '',
      control.getAttribute('aria-label') ?? '', control.getAttribute('title') ?? '',
    ].join(' ')).some((word) => continueWords.has(word))).length;
}

function reason(rule: string, matched: boolean, count?: number): DetectionReason {
  return count === undefined ? { rule, matched } : { rule, matched, count };
}

function summarizeGroup(records: InputRecord[], passwords: HTMLInputElement[], diagnostics: InputDiagnostic[]): FormDetectionResult {
  const reasons: DetectionReason[] = [reason('password-fields-visible', passwords.length > 0, passwords.length)];
  const candidateSet = new Set(diagnostics.filter((item) => item.usernameCandidate).map((item) => item.index));
  const candidates = records.filter((record) => candidateSet.has(record.index)).map((record) => record.field);
  const passwordCount = passwords.length;
  const newPasswordFields = passwords.filter((field) => field.getAttribute('autocomplete')?.toLocaleLowerCase('tr-TR') === 'new-password');
  const confirmationFields = passwords.filter((field) => hasWords(field, confirmationWords));
  const currentPasswordFields = passwords.filter((field) => field.getAttribute('autocomplete')?.toLocaleLowerCase('tr-TR') === 'current-password' || hasWords(field, currentPasswordWords));
  const changeMode = passwordCount >= 3 || currentPasswordFields.length > 0 && newPasswordFields.length > 0 || currentPasswordFields.length > 0 && passwordCount >= 2;
  const signupMode = !changeMode && (newPasswordFields.length > 0 || confirmationFields.length > 0 || passwordCount >= 2);
  reasons.push(reason('new-password-signal', newPasswordFields.length > 0, newPasswordFields.length));
  reasons.push(reason('confirmation-signal', confirmationFields.length > 0, confirmationFields.length));
  reasons.push(reason('current-password-signal', currentPasswordFields.length > 0, currentPasswordFields.length));
  reasons.push(reason('multi-password-form', passwordCount >= 2, passwordCount));

  const primaryPassword = changeMode
    ? (newPasswordFields.find((field) => !hasWords(field, confirmationWords)) ?? passwords.at(-1) ?? null)
    : signupMode
      ? (newPasswordFields.find((field) => !hasWords(field, confirmationWords)) ?? passwords.find((field) => !confirmationFields.includes(field)) ?? passwords.at(-1) ?? null)
      : passwords[0] ?? null;

  let usernameField: HTMLInputElement | null = null;
  if (primaryPassword && !signupMode && !changeMode) {
    const eligible = candidates.filter((field) => field !== primaryPassword && !isSearchField(field) && sameScope(field, primaryPassword));
    eligible.sort((first, second) => {
      const distance = composedDistance(first, primaryPassword) - composedDistance(second, primaryPassword);
      if (distance !== 0) return distance;
      const firstHint = hasIdentityHint(first) ? 1 : 0;
      const secondHint = hasIdentityHint(second) ? 1 : 0;
      return secondHint - firstHint;
    });
    usernameField = eligible[0] ?? null;
    reasons.push(reason('username-nearest-structural-candidate', !!usernameField, eligible.length));
  } else if (!primaryPassword) {
    const identityCandidates = candidates.filter((field) => !isSearchField(field) && hasIdentityHint(field));
    const uniqueScopes = unique(identityCandidates.map((field) => field.form ?? field.closest('form') ?? commonAncestor(field, field.parentElement ?? field)));
    const candidatesInScope = identityCandidates.filter((field) => formContinueControls(field) > 0 && uniqueScopes.length === 1);
    if (candidatesInScope.length === 1) usernameField = candidatesInScope[0];
    reasons.push(reason('username-only-continue-control', !!usernameField, candidatesInScope.length));
  }

  const mode = changeMode ? 'change' : signupMode ? 'signup' : primaryPassword && usernameField ? 'login'
    : primaryPassword ? 'password-only' : usernameField ? 'username-only' : null;
  reasons.push(reason('mode-selected', mode !== null, mode ? 1 : 0));
  return { usernameField, passwordField: primaryPassword, mode, reasons };
}

/** Finds visible login-like fields without reading or returning their values. Safe to call again after DOM/SPA changes. */
export function detectForm(root: DetectionRoot): FormDetectionResult {
  const doc = rootDocument(root);
  if (!doc) return { usernameField: null, passwordField: null, mode: null, reasons: [reason('root-document-available', false, 0)] };
  const records = collectInputs(root);
  const diagnostics = records.map(({ field, index }) => inspectInput(field, index));
  const inputRecords = records.filter(({ field }) => field.type.toLocaleLowerCase('tr-TR') !== 'hidden');
  const visibleEditable = diagnostics.filter(({ type, visible, editable }) => visible && editable && ['text', 'email', 'tel', 'number'].includes(type));
  const passwordRecords = records.filter(({ index }) => diagnostics[index]?.passwordCandidate);
  const visibleTypeCounts = new Map<string, number>();
  for (const item of diagnostics.filter(({ visible }) => visible)) {
    const category = ['text', 'password', 'search', 'email', 'tel', 'number'].includes(item.type) ? item.type : 'other';
    visibleTypeCounts.set(category, (visibleTypeCounts.get(category) ?? 0) + 1);
  }
  const reasons: DetectionReason[] = [
    reason('root-document-available', true, 1),
    reason('visible-editable-inputs', visibleEditable.length > 0, visibleEditable.length),
    reason('visible-password-fields', passwordRecords.length > 0, passwordRecords.length),
    reason('search-fields-excluded', inputRecords.some(({ field }) => isSearchField(field)), inputRecords.filter(({ field }) => isSearchField(field)).length),
    ...['text', 'password', 'search', 'email', 'tel', 'number', 'other'].map((type) => reason(`visible-type-${type}`, (visibleTypeCounts.get(type) ?? 0) > 0, visibleTypeCounts.get(type) ?? 0)),
  ];
  if (passwordRecords.length) {
    const used = new Set<HTMLInputElement>();
    const groups: { records: InputRecord[]; passwords: HTMLInputElement[] }[] = [];
    for (const { field: password } of passwordRecords) {
      if (used.has(password)) continue;
      const sameGroup = passwordRecords.map((record) => record.field).filter((field) => sameScope(field, password));
      for (const item of sameGroup) used.add(item);
      groups.push({ records: records.filter(({ field }) => sameScope(field, password)), passwords: sameGroup });
    }
    const results = groups.map((group) => summarizeGroup(group.records, group.passwords, diagnostics));
    const result = results.find((item) => item.mode === 'login' || item.mode === 'change' || item.mode === 'signup') ??
      results.find((item) => item.mode === 'password-only') ?? results[0];
    return { ...result, reasons: [...reasons, ...result.reasons] };
  }

  const candidateIndexes = new Set(visibleEditable.map(({ index }) => index));
  const candidates = records.filter(({ index, field }) => candidateIndexes.has(index) && !isSearchField(field) && hasIdentityHint(field));
  const continueCandidates = candidates.filter(({ field }) => formContinueControls(field) > 0);
  const usernameField = candidates.length === 1 && continueCandidates.length === 1 ? candidates[0].field : null;
  reasons.push(reason('username-only-continue-control', !!usernameField, continueCandidates.length));
  reasons.push(reason('mode-selected', !!usernameField, usernameField ? 1 : 0));
  return { usernameField, passwordField: null, mode: usernameField ? 'username-only' : null, reasons };
}

/** Test/debug-only input audit. Contains type, geometry and booleans, never field values. */
export function diagnoseFormInputs(root: DetectionRoot): InputDiagnostic[] {
  return collectInputs(root).map(({ field, index }) => inspectInput(field, index));
}
