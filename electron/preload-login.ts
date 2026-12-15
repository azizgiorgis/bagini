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
  installPasswordHooks();
  ipcRenderer.send('bagini:login-preload-ready');
} catch (error) {
  const name = error instanceof Error && /^[A-Za-z][A-Za-z0-9_$]{0,30}$/.test(error.name) ? error.name : 'Error';
  try { ipcRenderer.send('bagini:login-preload-failed', name); } catch { /* no renderer bridge available */ }
}
