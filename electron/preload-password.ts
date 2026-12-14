import { ipcRenderer } from 'electron';
import { detectForm } from './form-detect.js';

function safePreloadFailure(error: unknown): { name: string; message: string } {
  const value = error instanceof Error ? error : new Error();
  const name = /^[A-Za-z][A-Za-z0-9_$]{0,30}$/.test(value.name) ? value.name : 'Error';
  const text = value.message.toLowerCase();
  const message = /cannot find module|module not found/.test(text) ? 'module-not-found'
    : /unexpected token|syntax error/.test(text) ? 'syntax-error'
      : /access denied|permission denied|eacces/.test(text) ? 'access-denied'
        : /not defined|is not a function/.test(text) ? 'runtime-api-error'
          : value.message ? 'preload-runtime-error' : 'no-message';
  return { name, message };
}

try {

// A deliberately narrow observer. No API is exposed to page JavaScript.
// The only payload is sent to the main process after a form submit, where a
// native confirmation and HTTPS/origin checks are required before saving.
let lastCandidateAt = 0;

type CredentialFieldKind = 'username' | 'password';
const promptAtByField = new WeakMap<object, number>();

function credentialCandidate(doc: Document, event: Event): { field: HTMLInputElement; kind: CredentialFieldKind } | null {
  const fields = detectForm(doc);
  const allowed = [
    [fields.usernameField, 'username'],
    [fields.passwordField, 'password'],
  ] as const;
  const path = typeof event.composedPath === 'function' ? event.composedPath() : [event.target];
  let field = path.find((node): node is HTMLInputElement =>
    !!node && typeof node === 'object' && String((node as Element).tagName ?? '').toLowerCase() === 'input') ?? null;
  if (!field) {
    const label = path.find((node): node is HTMLLabelElement =>
      !!node && typeof node === 'object' && String((node as Element).tagName ?? '').toLowerCase() === 'label');
    if (label?.control && String(label.control.tagName).toLowerCase() === 'input') field = label.control as HTMLInputElement;
  }
  if (!field) return null;
  const match = allowed.find(([candidate]) => candidate === field);
  return match ? { field, kind: match[1] } : null;
}

function reportFocusedCredential(doc: Document, event: Event, kind: CredentialFieldKind, field: HTMLInputElement) {
  if (!event.isTrusted) return;
  const now = Date.now();
  if (now - (promptAtByField.get(field) ?? 0) < 650) return;
  promptAtByField.set(field, now);
  const view = doc.defaultView;
  if (!view || view.location.protocol !== 'https:') return;

  const rect = field.getBoundingClientRect();
  let left = rect.left;
  let top = rect.top;
  let bottom = rect.bottom;
  let frameWindow: Window | null = view;
  try {
    while (frameWindow && frameWindow !== frameWindow.top) {
      const frame = frameWindow.frameElement as HTMLIFrameElement | null;
      if (!frame) return;
      const frameRect = frame.getBoundingClientRect();
      left += frameRect.left + frame.clientLeft;
      top += frameRect.top + frame.clientTop;
      bottom += frameRect.top + frame.clientTop;
      frameWindow = frameWindow.parent;
    }
    if (frameWindow !== window || frameWindow.location.origin !== view.location.origin) return;
  } catch {
    // Cross-origin frames are intentionally excluded.
    return;
  }

  ipcRenderer.send('bagini:credential-focus', {
    origin: view.location.origin,
    kind,
    bounds: { x: Math.round(left), y: Math.round(top), bottom: Math.round(bottom), width: Math.round(rect.width), height: Math.round(rect.height) },
  });
}

const attachedDocuments = new WeakSet<Document>();
const observedDocuments = new WeakSet<Document>();
const attachedFrames = new WeakSet<Element>();
function attachDocument(doc: Document) {
  if (attachedDocuments.has(doc)) return;
  attachedDocuments.add(doc);
  doc.addEventListener('click', (event) => {
    if (!event.isTrusted) return;
    const match = credentialCandidate(doc, event);
    if (match) reportFocusedCredential(doc, event, match.kind, match.field);
  }, true);
  doc.addEventListener('focusin', (event) => {
    if (!event.isTrusted) return;
    const match = credentialCandidate(doc, event);
    if (match) reportFocusedCredential(doc, event, match.kind, match.field);
  }, true);
  const view = doc.defaultView;
  if (view && doc.documentElement && !observedDocuments.has(doc)) {
    observedDocuments.add(doc);
    const observer = new view.MutationObserver(() => attachSameOriginFrames(doc));
    observer.observe(doc.documentElement, { childList: true, subtree: true });
    view.addEventListener('pagehide', () => observer.disconnect(), { once: true });
  }
  attachSameOriginFrames(doc);
}

function attachSameOriginFrames(doc: Document) {
  for (const frame of Array.from(doc.querySelectorAll('iframe,frame'))) {
    if (!attachedFrames.has(frame)) {
      attachedFrames.add(frame);
      frame.addEventListener('load', () => attachSameOriginFrames(doc));
    }
    try {
      const frameDocument = (frame as HTMLIFrameElement).contentDocument;
      if (frameDocument && frameDocument.defaultView?.location.origin === doc.defaultView?.location.origin) attachDocument(frameDocument);
    } catch { /* Cross-origin frames are never observed. */ }
  }
}

function installCredentialFocusObserver() {
  if (!document.defaultView || document.defaultView.location.protocol !== 'https:') return;
  attachDocument(document);
}

if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', installCredentialFocusObserver, { once: true });
else installCredentialFocusObserver();

document.addEventListener('submit', (event) => {
  const form = event.target;
  if (!(form instanceof HTMLFormElement)) return;
  const fields = detectForm(form);
  const passwordField = fields.passwordField as HTMLInputElement | null;
  const identity = fields.usernameField as HTMLInputElement | null;
  if (!passwordField?.value || !identity?.value.trim() || Date.now() - lastCandidateAt < 1200) return;
  lastCandidateAt = Date.now();
  ipcRenderer.send('bagini:credential-candidate', {
    username: identity.value.slice(0, 1024),
    password: passwordField.value.slice(0, 4096),
  });
}, true);

  // Report readiness only after setup completed, without sending page data.
  ipcRenderer.send('bagini:password-preload-ready');
} catch (error) {
  try { ipcRenderer.send('bagini:password-preload-failed', safePreloadFailure(error)); } catch { /* Electron reports preload bootstrap failures separately. */ }
}
