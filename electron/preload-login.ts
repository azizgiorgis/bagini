import { contextBridge, ipcRenderer } from 'electron';

type Fields = { username: HTMLInputElement | null; password: HTMLInputElement | null };
const textTypes = new Set(['text', 'email', 'tel', 'number']);
function visible(input: HTMLInputElement): boolean {
  if (input.disabled || input.readOnly || input.type === 'hidden' || input.getAttribute('aria-hidden') === 'true') return false;
  const style = getComputedStyle(input), rect = input.getBoundingClientRect();
  return style.display !== 'none' && style.visibility !== 'hidden' && Number(style.opacity || 1) > 0 && rect.width > 0 && rect.height > 0;
}
function fields(root: ParentNode = document): Fields {
  const password = [...root.querySelectorAll<HTMLInputElement>('input[type="password"]')].find(visible) ?? null;
  if (!password) return { username: null, password: null };
  const scope: ParentNode = password.form ?? password.parentElement?.parentElement ?? document;
  const inputs = [...scope.querySelectorAll<HTMLInputElement>('input')], index = inputs.indexOf(password);
  const username = inputs.slice(0, Math.max(index, 0)).reverse().find((input) => textTypes.has(input.type) && visible(input)) ?? null;
  return { username, password };
}
function isLauncher(): boolean {
  try { return location.protocol === 'file:' && location.pathname.endsWith('/newtab.html') && window === window.top; } catch { return false; }
}
function notifyAttempt(form: HTMLFormElement | null) {
  if (location.protocol !== 'https:' || window !== window.top) return;
  const pair = fields(form ?? document);
  if (!pair.username?.value.trim() || !pair.password?.value) return;
  ipcRenderer.send('bagini:login-candidate', { origin: location.origin, username: pair.username.value.trim().slice(0, 1024), password: pair.password.value.slice(0, 4096) });
}
function installPasswordHooks() {
  if (location.protocol !== 'https:' || window !== window.top) return;
  let lastSubmit = 0;
  const trySubmit = (form: HTMLFormElement | null) => { const now = Date.now(); if (now - lastSubmit < 1200) return; lastSubmit = now; notifyAttempt(form); };
  document.addEventListener('submit', (event) => trySubmit(event.target instanceof HTMLFormElement ? event.target : null), true);
  document.addEventListener('keydown', (event) => { if (event.key === 'Enter') { const target = event.target; trySubmit(target instanceof HTMLInputElement ? target.form : null); } }, true);
  document.addEventListener('click', (event) => { const target = event.target instanceof Element ? event.target.closest('button,input[type=submit]') : null; if (!target) return; const form = (target as HTMLButtonElement).form ?? target.closest('form'); if (form) trySubmit(form); }, true);
  let lastSignature = '';
  const scan = () => { const found = fields(); const signature = `${Boolean(found.username)}:${Boolean(found.password)}`; if (found.password && signature !== lastSignature) { lastSignature = signature; ipcRenderer.send('bagini:login-form-ready'); } };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', scan, { once: true }); else scan();
  const observer = new MutationObserver(scan); observer.observe(document, { childList: true, subtree: true, attributes: true, attributeFilter: ['type', 'hidden', 'disabled', 'style', 'class'] });
  window.addEventListener('pagehide', () => observer.disconnect(), { once: true });
}

function installCtrlWheelZoomHook() {
  window.addEventListener('wheel', (event) => {
    if (!event.ctrlKey && !event.metaKey) return;
    event.preventDefault();
    if (event.deltaY === 0) return;
    ipcRenderer.send('bagini:zoom-wheel', event.deltaY < 0 ? 'in' : 'out');
  }, { passive: false, capture: true });
}

function installPageTranslationHooks() {
  if (window !== window.top || !['http:', 'https:'].includes(location.protocol)) return;
  type TextRecord = { node: Text; source: string };
  type Original = { node: Text; original: string; translated: string };
  let requestId: string | null = null;
  let sequence = 0;
  let seen = new WeakSet<Text>();
  let records = new Map<string, TextRecord>();
  const originals = new Map<string, Original>();
  let observer: MutationObserver | null = null;
  let debugEnabled = false;
  const dbg = (stage: string, detail?: string) => {
    if (!debugEnabled) return;
    try { ipcRenderer.send('bagini:translation:debug', { stage, detail }); } catch { /* ignore */ }
  };
  const exclusions = 'code,pre,script,style,form,textarea,input,select,option,button,kbd,[contenteditable="true"]';
  const sendNodes = (nodes: Text[], id: string, countAll = false) => {
    const eligible = nodes.filter((node) => node.data.trim() && node.data.length <= 20_000 && node.parentElement && !node.parentElement.closest(exclusions) && !seen.has(node));
    const entries = eligible.map((node) => {
      seen.add(node); const key = String(++sequence); records.set(key, { node, source: node.data }); return { id: key, text: node.data };
    });
    if (countAll) {
      dbg('preload-send-count', `total=${entries.length}`);
      ipcRenderer.send('bagini:translation:count', { requestId: id, total: entries.length });
    }
    for (let i = 0; i < entries.length; i += 80) ipcRenderer.send('bagini:translation:nodes', { requestId: id, nodes: entries.slice(i, i + 80) });
    if (countAll) {
      dbg('preload-send-complete', `batches=${Math.ceil(entries.length / 80)}`);
      ipcRenderer.send('bagini:translation:complete', id);
    }
  };
  const collectFullPage = (id: string) => {
    const nodes: Text[] = [];
    const walker = document.createTreeWalker(document.body ?? document.documentElement, NodeFilter.SHOW_TEXT);
    let current: Node | null;
    while ((current = walker.nextNode())) if (current instanceof Text) nodes.push(current);
    sendNodes(nodes, id, true);
    observer?.disconnect();
    observer = new MutationObserver((recordsList) => {
      const added: Text[] = [];
      for (const record of recordsList) for (const root of record.addedNodes) {
        if (root instanceof Text) added.push(root);
        else if (root instanceof Element) {
          const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
          let current: Node | null; while ((current = walker.nextNode())) if (current instanceof Text) added.push(current);
        }
      }
      if (requestId) sendNodes(added, requestId);
    });
    observer.observe(document.body ?? document.documentElement, { childList: true, subtree: true });
  };
  ipcRenderer.on('bagini:translation:start', (_event, payload: { requestId?: unknown; debug?: unknown }) => {
    if (typeof payload?.requestId !== 'string') return;
    debugEnabled = payload.debug === true;
    dbg('preload-start-received');
    requestId = payload.requestId; seen = new WeakSet<Text>(); records = new Map(); sequence = 0;
    collectFullPage(requestId);
  });
  ipcRenderer.on('bagini:translation:apply', (_event, payload: { requestId?: unknown; nodes?: unknown }) => {
    if (payload?.requestId !== requestId || !Array.isArray(payload.nodes)) return;
    for (const result of payload.nodes) {
      if (!result || typeof result !== 'object') continue;
      const item = result as { id?: unknown; text?: unknown };
      if (typeof item.id !== 'string' || typeof item.text !== 'string') continue;
      const record = records.get(item.id);
      if (!record || !record.node.isConnected || record.node.data !== record.source) continue;
      originals.set(item.id, { node: record.node, original: record.source, translated: item.text });
      record.node.data = item.text;
    }
  });
  const stop = () => { observer?.disconnect(); observer = null; requestId = null; };
  ipcRenderer.on('bagini:translation:cancel', stop);
  ipcRenderer.on('bagini:translation:restore', () => {
    stop();
    for (const item of originals.values()) if (item.node.isConnected && item.node.data === item.translated) item.node.data = item.original;
    originals.clear(); records.clear(); seen = new WeakSet<Text>();
  });
}

try {
  if (isLauncher()) {
    contextBridge.exposeInMainWorld('baginLauncher', {
      list: () => ipcRenderer.invoke('bagini:invoke', { command: 'list_launcher_shortcuts' }),
      add: (title: string, url: string) => ipcRenderer.invoke('bagini:invoke', { command: 'add_launcher_shortcut', args: { title, url } }),
      remove: (id: number) => ipcRenderer.invoke('bagini:invoke', { command: 'remove_launcher_shortcut', args: { id } }),
      onSettingsChanged: (callback: (settings: { theme: 'dark' | 'light' | 'system' }) => void) => {
        const handler = (_event: Electron.IpcRendererEvent, settings: { theme: 'dark' | 'light' | 'system' }) => callback(settings);
        ipcRenderer.on('bagini:event:settings-changed', handler);
        return () => ipcRenderer.removeListener('bagini:event:settings-changed', handler);
      },
    });
  }
  installCtrlWheelZoomHook();
  installPageTranslationHooks();
  installPasswordHooks();
  ipcRenderer.send('bagini:login-preload-ready');
} catch (error) {
  const name = error instanceof Error && /^[A-Za-z][A-Za-z0-9_$]{0,30}$/.test(error.name) ? error.name : 'Error';
  try { ipcRenderer.send('bagini:login-preload-failed', name); } catch { /* no renderer bridge available */ }
}
