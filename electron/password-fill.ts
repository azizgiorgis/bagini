export type PasswordFillResult = {
  usernameFilled: boolean;
  passwordFilled: boolean;
  reason?: string;
  diagnostics?: CredentialDetectionDiagnostics;
};

type CredentialDetectionDiagnostics = {
  visibleInputCount: number;
  typeCounts: Record<string, number>;
  passwordCandidateCount: number;
  selectedPasswordIndex: number | null;
  usernameCandidates: Array<{ index: number; score: number; selected: boolean; reason: string }>;
  excludedInputs: Array<{ index: number; reason: string }>;
};

type FillOptions = {
  waitMs: number;
  coordinationKey: string;
};

/**
 * This detector is also serialized into each same-origin page frame by the
 * main process. Keep it self-contained so the injected version has no module
 * or privileged Electron dependencies.
 */
export function detectCredentialFields(root: any, mode: 'fill' | 'save' = 'fill'): any {
  const doc = root?.nodeType === 9 ? root : root?.ownerDocument ?? (globalThis as any).document;
  const win = doc?.defaultView ?? (globalThis as any).window;
  const emptyDiagnostics: CredentialDetectionDiagnostics = {
    visibleInputCount: 0, typeCounts: {}, passwordCandidateCount: 0,
    selectedPasswordIndex: null, usernameCandidates: [], excludedInputs: [],
  };
  if (!root || !doc || !win) return { inputs: [], usernameField: null, passwordField: null, reason: 'form-not-found', diagnostics: emptyDiagnostics };

  const inputs: any[] = [];
  const visited = new Set<any>();
  const visit = (node: any) => {
    if (!node || visited.has(node)) return;
    visited.add(node);
    if (node.nodeType === 1 && String(node.tagName).toLowerCase() === 'input') inputs.push(node);
    if (node.shadowRoot) visit(node.shadowRoot);
    for (const child of Array.from(node.children ?? [])) visit(child);
  };
  if (root.nodeType === 9) visit(root.documentElement);
  else visit(root);

  const composedParent = (element: any) => element?.parentElement ?? element?.getRootNode?.()?.host ?? null;
  const visible = (field: any) => {
    if (!field || field.disabled || field.readOnly || field.hidden) return false;
    let current = field;
    while (current && current.nodeType === 1) {
      if (String(current.getAttribute?.('aria-hidden') ?? '').toLowerCase() === 'true') return false;
      const style = win.getComputedStyle(current);
      if (style.display === 'none' || style.visibility === 'hidden' || style.visibility === 'collapse' || Number(style.opacity) <= 0) return false;
      current = composedParent(current);
    }
    const rect = field.getBoundingClientRect();
    if (!(rect.width > 0 && rect.height > 0)) return false;
    if (field.tabIndex === -1 && rect.width === 0 && rect.height === 0) return false;
    const viewportWidth = win.innerWidth || doc.documentElement?.clientWidth || 0;
    const viewportHeight = win.innerHeight || doc.documentElement?.clientHeight || 0;
    if (rect.right <= 0 || rect.bottom <= 0 || rect.left >= viewportWidth || rect.top >= viewportHeight) return false;
    return true;
  };
  const inputType = (field: any) => field.hasAttribute('type') ? String(field.type).toLowerCase() : 'text';
  const editable = (field: any) => {
    const type = inputType(field);
    return (!field.hasAttribute('type') || ['text', 'email', 'tel', 'number'].includes(type)) && visible(field);
  };
  const visibleInputs = inputs.filter(visible);
  const typeCounts: Record<string, number> = {};
  for (const field of visibleInputs) {
    const type = inputType(field);
    typeCounts[type] = (typeCounts[type] ?? 0) + 1;
  }
  const passwordFields = inputs.filter((field) => inputType(field) === 'password' && visible(field));
  const currentPasswords = passwordFields.filter((field) => String(field.autocomplete).toLowerCase() === 'current-password');
  const newPasswords = passwordFields.filter((field) => String(field.autocomplete).toLowerCase() === 'new-password');

  const commonAncestor = (first: any, second: any) => {
    const ancestors = new Set<any>();
    for (let node = first; node; node = composedParent(node)) ancestors.add(node);
    for (let node = second; node; node = composedParent(node)) if (ancestors.has(node)) return node;
    return null;
  };
  const sameContainer = (candidate: any, password: any) => {
    if (password.form) return candidate.form === password.form;
    const common = commonAncestor(candidate, password);
    return Boolean(common && common !== doc.body && common !== doc.documentElement);
  };
  const keywords = ['username', 'user', 'login', 'email', 'e-posta', 'eposta', 'mail', 'kullanici', 'account', 'hesap', 'identity', 'identifier', 'phone', 'telephone', 'mobile', 'tc', 'tckn', 'kimlik'];
  const searchWords = ['search', 'ara', 'arama', 'query', 'q'];
  const confirmationWords = ['confirm', 'confirmation', 'repeat', 'retype', 'again', 'tekrar', 'onay', 'dogrula', 'doğrula', 'yeniden'];
  const normalize = (value: string) => value.toLocaleLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  const fieldMetadata = (field: any) => normalize([
    field.name, field.id, field.placeholder, field.getAttribute('aria-label'),
    field.getAttribute('aria-labelledby'), field.autocomplete,
    ...Array.from(field.labels ?? []).map((label: any) => String(label.textContent ?? '').slice(0, 200)),
  ].filter(Boolean).join(' '));
  const metadataHasWord = (metadata: string, word: string) => word === 'q'
    ? metadata.split(/[^a-z0-9]+/).includes(word)
    : metadata.includes(normalize(word));
  const hasSearchHint = (field: any) => {
    const metadata = fieldMetadata(field);
    return searchWords.some((word) => metadataHasWord(metadata, word));
  };
  const hasConfirmationHint = (field: any) => {
    const metadata = fieldMetadata(field);
    return confirmationWords.some((word) => metadataHasWord(metadata, word));
  };
  const hasIdentityHint = (field: any) => {
    const type = inputType(field);
    const autocomplete = normalize(String(field.autocomplete ?? ''));
    const metadata = fieldMetadata(field);
    const inputMode = normalize(String(field.inputMode ?? field.getAttribute('inputmode') ?? ''));
    return ['email', 'number', 'tel'].includes(type) || ['numeric', 'decimal', 'tel', 'email'].includes(inputMode) ||
      autocomplete === 'username' ||
      keywords.some((word) => metadata.includes(normalize(word)));
  };
  const isMaskedTextField = (field: any) => {
    try {
      const style = win.getComputedStyle(field);
      const value = String(style.webkitTextSecurity ?? style.getPropertyValue?.('-webkit-text-security') ?? '').toLowerCase();
      return value !== '' && value !== 'none' && value !== 'normal';
    } catch { return false; }
  };
  const score = (field: any, distance: number) => {
    let points = Math.max(0, 16 - distance);
    const autocomplete = normalize(String(field.autocomplete ?? ''));
    const type = inputType(field);
    const inputMode = normalize(String(field.inputMode ?? field.getAttribute('inputmode') ?? ''));
    if (autocomplete === 'username') points += 60;
    if (autocomplete === 'email') points += 48;
    if (type === 'email') points += 30;
    if (type === 'number' || type === 'tel') points += 18;
    if (type === 'password' && hasIdentityHint(field)) points += 24;
    if (['numeric', 'decimal', 'tel'].includes(inputMode)) points += 18;
    if (isMaskedTextField(field)) points += 12;
    const metadata = fieldMetadata(field);
    if (keywords.some((word) => metadata.includes(normalize(word)))) points += 16;
    if (hasSearchHint(field)) points -= 64;
    return points;
  };

  const passwordIndexByField = (field: any) => inputs.indexOf(field);
  const confirmationPasswordFields = passwordFields.filter(hasConfirmationHint);
  const signUpOrChangeForm = newPasswords.length > 0 || confirmationPasswordFields.length > 0 || passwordFields.length >= 3;
  let passwordField: any = null;
  let usernamePasswordField: any = null;
  if (mode === 'fill' && !signUpOrChangeForm && passwordFields.length === 2) {
    const [first, second] = [...passwordFields].sort((a, b) => passwordIndexByField(a) - passwordIndexByField(b));
    if (hasIdentityHint(first) && !hasConfirmationHint(second)) {
      usernamePasswordField = first;
      passwordField = second;
    }
  }
  if (!passwordField && mode === 'fill' && !signUpOrChangeForm && passwordFields.length === 1 && hasIdentityHint(passwordFields[0]) &&
      String(passwordFields[0].autocomplete).toLowerCase() === 'username') {
    usernamePasswordField = passwordFields[0];
  }
  if (!passwordField) {
    if (mode === 'save' && currentPasswords.length === 1) passwordField = currentPasswords[0];
    else if (mode === 'save' && newPasswords.length > 0 && newPasswords.every((field) => field.value === newPasswords[0].value)) passwordField = newPasswords[0];
    else if (!signUpOrChangeForm && currentPasswords.length === 1) passwordField = currentPasswords[0];
    else if (!signUpOrChangeForm && passwordFields.length === 1 && !usernamePasswordField) passwordField = passwordFields[0];
  }

  let usernameField: any = null;
  const usernameCandidateDiagnostics: CredentialDetectionDiagnostics['usernameCandidates'] = [];
  const excludedInputs: CredentialDetectionDiagnostics['excludedInputs'] = [];
  if (signUpOrChangeForm) {
    for (const field of passwordFields) excludedInputs.push({ index: inputs.indexOf(field), reason: 'signup-or-confirmation-form' });
  }
  if (passwordField) {
    const passwordIndex = inputs.indexOf(passwordField);
    const candidates = inputs.map((field, index) => ({ field, index })).flatMap(({ field, index }) => {
      if (!visible(field)) { excludedInputs.push({ index, reason: 'not-visible-or-editable' }); return []; }
      const type = inputType(field);
      const supported = editable(field) || type === 'password' && field !== passwordField && hasIdentityHint(field);
      if (!supported) { excludedInputs.push({ index, reason: type === 'search' ? 'search-input' : 'unsupported-input-type' }); return []; }
      if (field === passwordField || hasSearchHint(field)) { excludedInputs.push({ index, reason: field === passwordField ? 'selected-password-field' : 'search-metadata' }); return []; }
      if (!sameContainer(field, passwordField)) { excludedInputs.push({ index, reason: 'outside-password-form' }); return []; }
      if (type === 'password' && (index >= passwordIndex || hasConfirmationHint(field) || String(field.autocomplete).toLowerCase() === 'new-password')) {
        excludedInputs.push({ index, reason: 'password-not-identity-candidate' }); return [];
      }
      return [{ field, index, points: score(field, Math.abs(passwordIndex - index)) }];
    }).sort((a, b) => b.points - a.points);
    for (const candidate of candidates) usernameCandidateDiagnostics.push({
      index: candidate.index, score: candidate.points, selected: false,
      reason: hasIdentityHint(candidate.field) || isMaskedTextField(candidate.field) ? 'identity-hint' : 'form-position',
    });
    if (mode === 'save') {
      usernameField = candidates.find(({ field, points }) => String(field.value ?? '').trim().length > 0 && points > 0)?.field ?? null;
    } else {
      usernameField = candidates.find(({ points }) => points > 0)?.field ?? null;
    }
    if (usernameField) {
      const picked = usernameCandidateDiagnostics.find((candidate) => candidate.index === inputs.indexOf(usernameField));
      if (picked) picked.selected = true;
    }
  } else if (mode === 'fill' && !signUpOrChangeForm) {
    const candidates = inputs.filter(editable)
      .map((field) => ({ field, points: score(field, 0) }))
      .filter(({ field, points }) => points > 0 && (hasIdentityHint(field) || isMaskedTextField(field)))
      .sort((a, b) => b.points - a.points);
    if (candidates.length === 1 || (candidates.length > 1 && candidates[0].points > 0 && candidates[0].points > candidates[1].points)) usernameField = candidates[0]?.field ?? null;
    for (const candidate of candidates) usernameCandidateDiagnostics.push({
      index: inputs.indexOf(candidate.field), score: candidate.points, selected: candidate.field === usernameField,
      reason: hasIdentityHint(candidate.field) ? 'identity-hint' : 'masked-text-field',
    });
  }
  if (usernamePasswordField && !passwordField) {
    usernameField = usernamePasswordField;
    usernameCandidateDiagnostics.push({
      index: inputs.indexOf(usernamePasswordField), score: score(usernamePasswordField, 0), selected: true,
      reason: 'username-autocomplete',
    });
  }

  const diagnostics: CredentialDetectionDiagnostics = {
    visibleInputCount: visibleInputs.length,
    typeCounts,
    passwordCandidateCount: passwordFields.length,
    selectedPasswordIndex: passwordField ? inputs.indexOf(passwordField) : null,
    usernameCandidates: usernameCandidateDiagnostics,
    excludedInputs,
  };

  if (!passwordField && !usernameField) return { inputs, usernameField: null, passwordField: null, reason: 'form-not-found', diagnostics };
  if (passwordField && !usernameField) return { inputs, usernameField: null, passwordField, reason: 'username-field-not-found', diagnostics };
  if (!passwordField && usernameField) return { inputs, usernameField, passwordField: null, reason: 'password-field-not-found', diagnostics };
  return { inputs, usernameField, passwordField, reason: undefined, diagnostics };
}

async function fillCredentialsInPage(
  detect: (root: any, mode?: 'fill' | 'save') => any,
  username: string,
  password: string,
  options: FillOptions,
): Promise<PasswordFillResult> {
  const doc = (globalThis as any).document;
  const win = (globalThis as any).window;
  const token = options.coordinationKey;
  const key = `__bagin_password_fill_${token}`;
  const eventName = `bagin-password-fill-${token}`;
  let shared: any = null;
  if (options.waitMs > 0) {
    try {
      const top = win.top;
      shared = top[key];
      if (!shared) {
        shared = { done: false, result: null };
        Object.defineProperty(top, key, { value: shared, configurable: true });
      }
    } catch { /* A same-origin frame must be able to coordinate with its top frame. */ }
  }
  const fill = (field: any, value: string) => {
    if (String(field.value ?? '') !== '') return { ok: String(field.value) === value, changed: false };
    const maxLength = Number(field.maxLength);
    if (inputTypeForFill(field) !== 'number' && maxLength >= 0 && value.length > maxLength) return { ok: false, changed: false };
    const fieldWindow = field.ownerDocument?.defaultView ?? win;
    try { field.focus({ preventScroll: true }); } catch { try { field.focus(); } catch {} }
    const setter = Object.getOwnPropertyDescriptor(fieldWindow.HTMLInputElement.prototype, 'value')?.set;
    if (!setter) return { ok: false, changed: false };
    setter.call(field, value);
    try { field.dispatchEvent(new fieldWindow.InputEvent('input', { bubbles: true, inputType: 'insertText', data: null })); }
    catch { field.dispatchEvent(new fieldWindow.Event('input', { bubbles: true })); }
    field.dispatchEvent(new fieldWindow.Event('change', { bubbles: true }));
    try { field.blur(); } catch {}
    return { ok: String(field.value ?? '').length === value.length && String(field.value) === value, changed: true };
  };
  const inputTypeForFill = (field: any) => field.hasAttribute('type') ? String(field.type).toLowerCase() : 'text';
  const attempt = (): any => {
    const fields = detect(doc, 'fill');
    const withDiagnostics = (result: PasswordFillResult): PasswordFillResult => ({ ...result, diagnostics: fields.diagnostics });
    if (!fields.passwordField && !fields.usernameField) return { matched: false, result: withDiagnostics({ usernameFilled: false, passwordFilled: false, reason: 'form-not-found' }) };
    const usernameField = fields.usernameField;
    const passwordField = fields.passwordField;
    if (usernameField && String(usernameField.value ?? '') && String(usernameField.value) !== username) {
      return { matched: true, result: withDiagnostics({ usernameFilled: false, passwordFilled: false, reason: 'username-already-filled' }) };
    }
    if (passwordField && String(passwordField.value ?? '') && String(passwordField.value) !== password) {
      return { matched: true, result: withDiagnostics({ usernameFilled: usernameField ? String(usernameField.value) === username : false, passwordFilled: false, reason: 'password-already-filled' }) };
    }
    if (!passwordField && usernameField) {
      const user = fill(usernameField, username);
      return { matched: true, result: withDiagnostics({ usernameFilled: user.ok, passwordFilled: false, reason: user.ok ? 'password-field-not-found' : 'value-verification-failed' }) };
    }
    const user = usernameField ? fill(usernameField, username) : { ok: false, changed: false };
    const pass = passwordField ? fill(passwordField, password) : { ok: false, changed: false };
    const usernameFilled = usernameField ? user.ok && String(usernameField.value) === username : false;
    const passwordFilled = passwordField ? pass.ok && String(passwordField.value) === password : false;
    const reason = usernameFilled && passwordFilled ? undefined
      : passwordFilled ? (usernameField ? 'username-fill-failed' : 'username-field-not-found')
      : usernameFilled ? (passwordField ? 'password-fill-failed' : 'password-field-not-found')
      : fields.reason ?? 'value-verification-failed';
    return { matched: true, result: withDiagnostics({ usernameFilled, passwordFilled, reason }) };
  };

  const initial = attempt();
  if (initial.matched && shared && !shared.done) {
    shared.done = true;
    shared.result = initial.result;
    try { win.top.dispatchEvent(new win.CustomEvent(eventName)); } catch {}
  }
  if (initial.matched || options.waitMs <= 0) return shared?.result ?? initial.result;
  if (shared?.done) return shared.result;

  return await new Promise<PasswordFillResult>((resolve) => {
    let finished = false;
    let lastResult: PasswordFillResult = initial.result;
    const observers: any[] = [];
    const observed = new Set<any>();
    const cleanup = () => {
      for (const observer of observers) observer.disconnect();
      observers.length = 0;
      try { win.top.removeEventListener(eventName, onSharedComplete); } catch {}
      win.clearTimeout(timer);
    };
    const finish = (result: PasswordFillResult) => {
      if (finished) return;
      finished = true;
      cleanup();
      resolve(result);
    };
    const onSharedComplete = () => {
      if (shared?.done) finish(shared.result);
    };
    const scan = () => {
      if (finished) return;
      if (shared?.done) return finish(shared.result);
      const next = attempt();
      lastResult = next.result;
      if (!next.matched) return;
      if (shared && !shared.done) {
        shared.done = true;
        shared.result = next.result;
        try { win.top.dispatchEvent(new win.CustomEvent(eventName)); } catch {}
      }
      finish(shared?.result ?? next.result);
    };
    const observeRoots = () => {
      const roots: any[] = [doc];
      const collectOpenRoots = (node: any) => {
        if (!node) return;
        if (node.shadowRoot) {
          roots.push(node.shadowRoot);
          collectOpenRoots(node.shadowRoot);
        }
        for (const child of Array.from(node.children ?? [])) collectOpenRoots(child);
      };
      collectOpenRoots(doc.documentElement);
      for (const root of roots) {
        if (observed.has(root)) continue;
        observed.add(root);
        try {
          const observer = new win.MutationObserver((records: any[]) => {
            for (const record of records) for (const node of Array.from(record.addedNodes ?? [])) collectOpenRoots(node);
            observeRoots();
            scan();
          });
          observer.observe(root, { childList: true, subtree: true, attributes: true, attributeFilter: ['type', 'name', 'id', 'autocomplete', 'style', 'class', 'aria-hidden', 'disabled', 'readonly'] });
          observers.push(observer);
        } catch {}
      }
    };
    const timer = win.setTimeout(() => {
      if (shared?.done) finish(shared.result);
      else finish(lastResult.reason === 'form-not-found' ? lastResult : { usernameFilled: false, passwordFilled: false, reason: 'form-not-found' });
    }, Math.min(Math.max(options.waitMs, 0), 5000));
    try { win.top.addEventListener(eventName, onSharedComplete); } catch {}
    observeRoots();
    if (shared?.done) onSharedComplete();
  });
}

export function buildPasswordFillScript(username: string, password: string, waitMs: number, coordinationKey: string): string {
  const options: FillOptions = { waitMs: Math.min(Math.max(waitMs, 0), 5000), coordinationKey };
  const detectFromFormModule = `(() => {
    const api = globalThis.BaginFormDetect;
    return (root) => {
    if (!api || typeof api.detectForm !== 'function' || typeof api.diagnoseFormInputs !== 'function') return { inputs: [], usernameField: null, passwordField: null, reason: 'form-not-found', diagnostics: null };
    const result = api.detectForm(root);
    const diagnostics = api.diagnoseFormInputs(root);
    const visibleInputs = Array.from(root.querySelectorAll ? root.querySelectorAll('input') : []);
    const visible = diagnostics.filter((item) => item.visible && item.editable);
    const typeCounts = {};
    for (const item of diagnostics.filter((entry) => entry.visible)) typeCounts[item.type] = (typeCounts[item.type] || 0) + 1;
    const usernameIndex = visibleInputs.indexOf(result.usernameField);
    const passwordIndex = visibleInputs.indexOf(result.passwordField);
    return {
      usernameField: result.usernameField,
      passwordField: result.passwordField,
      reason: result.mode === 'username-only' ? 'password-field-not-found' : result.mode === 'password-only' ? 'username-field-not-found' : result.mode ? undefined : 'form-not-found',
      diagnostics: {
        visibleInputCount: visible.length,
        typeCounts,
        passwordCandidateCount: diagnostics.filter((item) => item.passwordCandidate).length,
        selectedPasswordIndex: passwordIndex >= 0 ? passwordIndex : null,
        usernameCandidates: diagnostics.filter((item) => item.usernameCandidate).map((item) => ({ index: item.index, score: 0, selected: item.index === usernameIndex, reason: 'form-detect' })),
        excludedInputs: diagnostics.filter((item) => item.excludedBy).map((item) => ({ index: item.index, reason: item.excludedBy })),
      },
    };
    };
  })()`;
  return `(${fillCredentialsInPage.toString()})(${detectFromFormModule}, ${JSON.stringify(username)}, ${JSON.stringify(password)}, ${JSON.stringify(options)})`;
}
