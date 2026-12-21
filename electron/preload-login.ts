import { contextBridge, ipcRenderer, webFrame } from 'electron';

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
function installGeolocationFallbackShim() {
  if (window !== window.top || !['http:', 'https:'].includes(location.protocol)) return;
  const initialState = ipcRenderer.sendSync('bagini:geolocation-state') as {
    active?: boolean;
    permission?: 'ask' | 'allow' | 'block';
    hasApiKey?: boolean;
    latitude?: number;
    longitude?: number;
    accuracy?: number;
  } | null;
  if (!initialState || typeof initialState !== 'object') return;
  const suffix = `${Math.random().toString(36).slice(2)}_${Date.now().toString(36)}`;
  const stateChannel = `__bagin_g_${suffix}`;
  const unavailableChannel = `__bagin_gu_${suffix}`;
  const shimSource = `(() => {
    const stateEvent = ${JSON.stringify(stateChannel)};
    const unavailableEvent = ${JSON.stringify(unavailableChannel)};
    let state = ${JSON.stringify(initialState)};
    const geo = navigator.geolocation;
    if (!geo) return;
    const origGetCurrent = geo.getCurrentPosition.bind(geo);
    const origWatch = geo.watchPosition.bind(geo);
    const origClear = geo.clearWatch.bind(geo);
    const nativeStrings = new WeakMap();
    const origToString = Function.prototype.toString;
    const toStringWrapper = function toString() {
      if (nativeStrings.has(this)) return nativeStrings.get(this);
      return origToString.call(this);
    };
    nativeStrings.set(toStringWrapper, 'function toString() { [native code] }');
    try { Object.defineProperty(Function.prototype, 'toString', { value: toStringWrapper, writable: true, configurable: true }); } catch {}

    const syntheticWatches = new Map();
    let nextWatchId = 900000;
    const makePosition = (current) => ({
      coords: {
        latitude: current.latitude,
        longitude: current.longitude,
        altitude: null,
        accuracy: typeof current.accuracy === 'number' ? current.accuracy : 100,
        altitudeAccuracy: null,
        heading: null,
        speed: null,
      },
      timestamp: Date.now(),
    });
    const isManualActive = () => Boolean(
      state && state.active === true && state.permission === 'allow' &&
      typeof state.latitude === 'number' && typeof state.longitude === 'number'
    );
    const wrapError = (errorCb) => (err) => {
      if (err && err.code === 2 && state && state.permission === 'allow' && !state.hasApiKey && !isManualActive()) {
        try { window.dispatchEvent(new CustomEvent(unavailableEvent)); } catch {}
      }
      if (typeof errorCb === 'function') errorCb(err);
    };

    const getCurrentPosition = function getCurrentPosition(successCb, errorCb, options) {
      if (isManualActive()) {
        const snapshot = makePosition(state);
        setTimeout(() => { if (typeof successCb === 'function') successCb(snapshot); }, 0);
        return;
      }
      return origGetCurrent(successCb, wrapError(errorCb), options);
    };
    const watchPosition = function watchPosition(successCb, errorCb, options) {
      if (isManualActive()) {
        const id = ++nextWatchId;
        syntheticWatches.set(id, { successCb, errorCb });
        const snapshot = makePosition(state);
        setTimeout(() => { if (syntheticWatches.has(id) && typeof successCb === 'function') successCb(snapshot); }, 0);
        return id;
      }
      return origWatch(successCb, wrapError(errorCb), options);
    };
    const clearWatch = function clearWatch(id) {
      if (syntheticWatches.has(id)) {
        syntheticWatches.delete(id);
        return;
      }
      return origClear(id);
    };

    nativeStrings.set(getCurrentPosition, 'function getCurrentPosition() { [native code] }');
    nativeStrings.set(watchPosition, 'function watchPosition() { [native code] }');
    nativeStrings.set(clearWatch, 'function clearWatch() { [native code] }');
    try {
      Object.defineProperty(geo, 'getCurrentPosition', { value: getCurrentPosition, writable: true, configurable: true });
      Object.defineProperty(geo, 'watchPosition', { value: watchPosition, writable: true, configurable: true });
      Object.defineProperty(geo, 'clearWatch', { value: clearWatch, writable: true, configurable: true });
    } catch {}

    window.addEventListener(stateEvent, (event) => {
      if (!event || !event.detail || typeof event.detail !== 'object') return;
      state = event.detail;
      if (isManualActive()) {
        const snapshot = makePosition(state);
        for (const entry of syntheticWatches.values()) {
          if (typeof entry.successCb === 'function') {
            try { entry.successCb(snapshot); } catch {}
          }
        }
      } else {
        syntheticWatches.clear();
      }
    }, true);
  })();`;
  void webFrame.executeJavaScript(shimSource);
  window.addEventListener(unavailableChannel, () => {
    try { ipcRenderer.send('bagini:geolocation-provider-unavailable'); } catch {}
  }, true);
  ipcRenderer.on('bagini:geolocation-state-changed', (_event, nextState: Record<string, unknown>) => {
    if (!nextState || typeof nextState !== 'object') return;
    void webFrame.executeJavaScript(`window.dispatchEvent(new CustomEvent(${JSON.stringify(stateChannel)}, { detail: ${JSON.stringify(nextState)} }));`);
  });
}

const NETWORK_ERROR_COMMANDS = new Set([
  'dismiss_security_warning',
  'retry_failed_navigation',
  'continue_insecure_http',
]);
function isNetworkErrorPage(): boolean {
  try {
    return location.protocol === 'file:' && location.pathname.endsWith('/network-error.html') && window === window.top;
  } catch {
    return false;
  }
}
function isLauncher(): boolean {
  function installPermissionPromptStateShim() {
  if (window !== window.top || !['http:', 'https:'].includes(location.protocol)) return;
  const initialStates = ipcRenderer.sendSync('bagini:permission-prompt-state') as Record<string, 'ask' | 'allow' | 'block'> | null;
  if (!initialStates || typeof initialStates !== 'object') return;
  const channelName = `__bagin_p_${Math.random().toString(36).slice(2)}_${Date.now().toString(36)}`;
  const shimSource = `(() => {
    const channel = ${JSON.stringify(channelName)};
    let states = ${JSON.stringify(initialStates)};
    const tracked = { notifications: new Set(), geolocation: new Set(), camera: new Set(), microphone: new Set() };
    const nativeStrings = new WeakMap();
    const origFnToString = Function.prototype.toString;
    const toStringWrapper = function toString() {
      if (nativeStrings.has(this)) return nativeStrings.get(this);
      return origFnToString.call(this);
    };
    nativeStrings.set(toStringWrapper, 'function toString() { [native code] }');
    try { Object.defineProperty(Function.prototype, 'toString', { value: toStringWrapper, writable: true, configurable: true }); } catch {}

    const mapPerm = (name) => (name === 'notifications' || name === 'geolocation' || name === 'camera' || name === 'microphone') ? name : null;
    const displayNotif = (setting, nativeVal) => (nativeVal === 'denied' && setting === 'ask' ? 'default' : nativeVal);
    const displayQuery = (setting, nativeVal) => (nativeVal === 'denied' && setting === 'ask' ? 'prompt' : nativeVal);

    if (typeof Notification === 'function') {
      const notifDesc = Object.getOwnPropertyDescriptor(Notification, 'permission');
      if (notifDesc && typeof notifDesc.get === 'function' && notifDesc.configurable) {
        const origGet = notifDesc.get;
        const getter = function permission() {
          return displayNotif(states.notifications, origGet.call(this));
        };
        nativeStrings.set(getter, origFnToString.call(origGet));
        Object.defineProperty(Notification, 'permission', { configurable: true, enumerable: true, get: getter });
      }
    }

    if (typeof Permissions === 'function' && Permissions.prototype && typeof Permissions.prototype.query === 'function') {
      const origQuery = Permissions.prototype.query;
      const statusProtoDesc = typeof PermissionStatus === 'function' ? Object.getOwnPropertyDescriptor(PermissionStatus.prototype, 'state') : null;
      const origStateGet = statusProtoDesc && typeof statusProtoDesc.get === 'function' ? statusProtoDesc.get : null;
      const queryWrapper = function query(descriptor) {
        const permName = descriptor && typeof descriptor === 'object' ? mapPerm(descriptor.name) : null;
        return origQuery.call(this, descriptor).then((status) => {
          if (!permName || !status || !origStateGet) return status;
          const stateGetter = function state() {
            return displayQuery(states[permName], origStateGet.call(this));
          };
          nativeStrings.set(stateGetter, origFnToString.call(origStateGet));
          try {
            Object.defineProperty(status, 'state', { configurable: true, enumerable: true, get: stateGetter });
            let lastShown = stateGetter.call(status);
            tracked[permName].add({ ref: typeof WeakRef === 'function' ? new WeakRef(status) : { deref: () => status }, getLast: () => lastShown, setLast: (v) => { lastShown = v; } });
          } catch {}
          return status;
        });
      };
      nativeStrings.set(queryWrapper, origFnToString.call(origQuery));
      Object.defineProperty(Permissions.prototype, 'query', { value: queryWrapper, writable: true, configurable: true });
    }

    window.addEventListener(channel, (event) => {
      event.stopImmediatePropagation();
      const next = event && event.detail;
      if (!next || typeof next !== 'object') return;
      states = next;
      for (const permName of Object.keys(tracked)) {
        const entries = tracked[permName];
        for (const entry of [...entries]) {
          const status = entry.ref.deref();
          if (!status) { entries.delete(entry); continue; }
          const nextShown = status.state;
          if (nextShown !== entry.getLast()) {
            entry.setLast(nextShown);
            try { status.dispatchEvent(new Event('change')); } catch {}
          }
        }
      }
    }, true);
  })();`;
  void webFrame.executeJavaScript(shimSource);
  ipcRenderer.on('bagini:permission-states-changed', (_event, nextStates: Record<string, 'ask' | 'allow' | 'block'>) => {
    if (!nextStates || typeof nextStates !== 'object') return;
    void webFrame.executeJavaScript(`window.dispatchEvent(new CustomEvent(${JSON.stringify(channelName)}, { detail: ${JSON.stringify(nextStates)} }));`);
  });
}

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
    function installPermissionPromptStateShim() {
  if (window !== window.top || !['http:', 'https:'].includes(location.protocol)) return;
  const initialStates = ipcRenderer.sendSync('bagini:permission-prompt-state') as Record<string, 'ask' | 'allow' | 'block'> | null;
  if (!initialStates || typeof initialStates !== 'object') return;
  const channelName = `__bagin_p_${Math.random().toString(36).slice(2)}_${Date.now().toString(36)}`;
  const shimSource = `(() => {
    const channel = ${JSON.stringify(channelName)};
    let states = ${JSON.stringify(initialStates)};
    const tracked = { notifications: new Set(), geolocation: new Set(), camera: new Set(), microphone: new Set() };
    const nativeStrings = new WeakMap();
    const origFnToString = Function.prototype.toString;
    const toStringWrapper = function toString() {
      if (nativeStrings.has(this)) return nativeStrings.get(this);
      return origFnToString.call(this);
    };
    nativeStrings.set(toStringWrapper, 'function toString() { [native code] }');
    try { Object.defineProperty(Function.prototype, 'toString', { value: toStringWrapper, writable: true, configurable: true }); } catch {}

    const mapPerm = (name) => (name === 'notifications' || name === 'geolocation' || name === 'camera' || name === 'microphone') ? name : null;
    const displayNotif = (setting, nativeVal) => (nativeVal === 'denied' && setting === 'ask' ? 'default' : nativeVal);
    const displayQuery = (setting, nativeVal) => (nativeVal === 'denied' && setting === 'ask' ? 'prompt' : nativeVal);

    if (typeof Notification === 'function') {
      const notifDesc = Object.getOwnPropertyDescriptor(Notification, 'permission');
      if (notifDesc && typeof notifDesc.get === 'function' && notifDesc.configurable) {
        const origGet = notifDesc.get;
        const getter = function permission() {
          return displayNotif(states.notifications, origGet.call(this));
        };
        nativeStrings.set(getter, origFnToString.call(origGet));
        Object.defineProperty(Notification, 'permission', { configurable: true, enumerable: true, get: getter });
      }
    }

    if (typeof Permissions === 'function' && Permissions.prototype && typeof Permissions.prototype.query === 'function') {
      const origQuery = Permissions.prototype.query;
      const statusProtoDesc = typeof PermissionStatus === 'function' ? Object.getOwnPropertyDescriptor(PermissionStatus.prototype, 'state') : null;
      const origStateGet = statusProtoDesc && typeof statusProtoDesc.get === 'function' ? statusProtoDesc.get : null;
      const queryWrapper = function query(descriptor) {
        const permName = descriptor && typeof descriptor === 'object' ? mapPerm(descriptor.name) : null;
        return origQuery.call(this, descriptor).then((status) => {
          if (!permName || !status || !origStateGet) return status;
          const stateGetter = function state() {
            return displayQuery(states[permName], origStateGet.call(this));
          };
          nativeStrings.set(stateGetter, origFnToString.call(origStateGet));
          try {
            Object.defineProperty(status, 'state', { configurable: true, enumerable: true, get: stateGetter });
            let lastShown = stateGetter.call(status);
            tracked[permName].add({ ref: typeof WeakRef === 'function' ? new WeakRef(status) : { deref: () => status }, getLast: () => lastShown, setLast: (v) => { lastShown = v; } });
          } catch {}
          return status;
        });
      };
      nativeStrings.set(queryWrapper, origFnToString.call(origQuery));
      Object.defineProperty(Permissions.prototype, 'query', { value: queryWrapper, writable: true, configurable: true });
    }

    window.addEventListener(channel, (event) => {
      event.stopImmediatePropagation();
      const next = event && event.detail;
      if (!next || typeof next !== 'object') return;
      states = next;
      for (const permName of Object.keys(tracked)) {
        const entries = tracked[permName];
        for (const entry of [...entries]) {
          const status = entry.ref.deref();
          if (!status) { entries.delete(entry); continue; }
          const nextShown = status.state;
          if (nextShown !== entry.getLast()) {
            entry.setLast(nextShown);
            try { status.dispatchEvent(new Event('change')); } catch {}
          }
        }
      }
    }, true);
  })();`;
  void webFrame.executeJavaScript(shimSource);
  ipcRenderer.on('bagini:permission-states-changed', (_event, nextStates: Record<string, 'ask' | 'allow' | 'block'>) => {
    if (!nextStates || typeof nextStates !== 'object') return;
    void webFrame.executeJavaScript(`window.dispatchEvent(new CustomEvent(${JSON.stringify(channelName)}, { detail: ${JSON.stringify(nextStates)} }));`);
  });
}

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

function installPermissionPromptStateShim() {
  if (window !== window.top || !['http:', 'https:'].includes(location.protocol)) return;
  const initialStates = ipcRenderer.sendSync('bagini:permission-prompt-state') as Record<string, 'ask' | 'allow' | 'block'> | null;
  if (!initialStates || typeof initialStates !== 'object') return;
  const channelName = `__bagin_p_${Math.random().toString(36).slice(2)}_${Date.now().toString(36)}`;
  const shimSource = `(() => {
    const channel = ${JSON.stringify(channelName)};
    let states = ${JSON.stringify(initialStates)};
    const tracked = { notifications: new Set(), geolocation: new Set(), camera: new Set(), microphone: new Set() };
    const nativeStrings = new WeakMap();
    const origFnToString = Function.prototype.toString;
    const toStringWrapper = function toString() {
      if (nativeStrings.has(this)) return nativeStrings.get(this);
      return origFnToString.call(this);
    };
    nativeStrings.set(toStringWrapper, 'function toString() { [native code] }');
    try { Object.defineProperty(Function.prototype, 'toString', { value: toStringWrapper, writable: true, configurable: true }); } catch {}

    const mapPerm = (name) => (name === 'notifications' || name === 'geolocation' || name === 'camera' || name === 'microphone') ? name : null;
    const displayNotif = (setting, nativeVal) => (nativeVal === 'denied' && setting === 'ask' ? 'default' : nativeVal);
    const displayQuery = (setting, nativeVal) => (nativeVal === 'denied' && setting === 'ask' ? 'prompt' : nativeVal);

    if (typeof Notification === 'function') {
      const notifDesc = Object.getOwnPropertyDescriptor(Notification, 'permission');
      if (notifDesc && typeof notifDesc.get === 'function' && notifDesc.configurable) {
        const origGet = notifDesc.get;
        const getter = function permission() {
          return displayNotif(states.notifications, origGet.call(this));
        };
        nativeStrings.set(getter, origFnToString.call(origGet));
        Object.defineProperty(Notification, 'permission', { configurable: true, enumerable: true, get: getter });
      }
    }

    if (typeof Permissions === 'function' && Permissions.prototype && typeof Permissions.prototype.query === 'function') {
      const origQuery = Permissions.prototype.query;
      const statusProtoDesc = typeof PermissionStatus === 'function' ? Object.getOwnPropertyDescriptor(PermissionStatus.prototype, 'state') : null;
      const origStateGet = statusProtoDesc && typeof statusProtoDesc.get === 'function' ? statusProtoDesc.get : null;
      const queryWrapper = function query(descriptor) {
        const permName = descriptor && typeof descriptor === 'object' ? mapPerm(descriptor.name) : null;
        return origQuery.call(this, descriptor).then((status) => {
          if (!permName || !status || !origStateGet) return status;
          const stateGetter = function state() {
            return displayQuery(states[permName], origStateGet.call(this));
          };
          nativeStrings.set(stateGetter, origFnToString.call(origStateGet));
          try {
            Object.defineProperty(status, 'state', { configurable: true, enumerable: true, get: stateGetter });
            let lastShown = stateGetter.call(status);
            tracked[permName].add({ ref: typeof WeakRef === 'function' ? new WeakRef(status) : { deref: () => status }, getLast: () => lastShown, setLast: (v) => { lastShown = v; } });
          } catch {}
          return status;
        });
      };
      nativeStrings.set(queryWrapper, origFnToString.call(origQuery));
      Object.defineProperty(Permissions.prototype, 'query', { value: queryWrapper, writable: true, configurable: true });
    }

    window.addEventListener(channel, (event) => {
      event.stopImmediatePropagation();
      const next = event && event.detail;
      if (!next || typeof next !== 'object') return;
      states = next;
      for (const permName of Object.keys(tracked)) {
        const entries = tracked[permName];
        for (const entry of [...entries]) {
          const status = entry.ref.deref();
          if (!status) { entries.delete(entry); continue; }
          const nextShown = status.state;
          if (nextShown !== entry.getLast()) {
            entry.setLast(nextShown);
            try { status.dispatchEvent(new Event('change')); } catch {}
          }
        }
      }
    }, true);
  })();`;
  void webFrame.executeJavaScript(shimSource);
  ipcRenderer.on('bagini:permission-states-changed', (_event, nextStates: Record<string, 'ask' | 'allow' | 'block'>) => {
    if (!nextStates || typeof nextStates !== 'object') return;
    void webFrame.executeJavaScript(`window.dispatchEvent(new CustomEvent(${JSON.stringify(channelName)}, { detail: ${JSON.stringify(nextStates)} }));`);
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
  if (isNetworkErrorPage()) {
    contextBridge.exposeInMainWorld('baginErrorPage', {
      invoke: (command: string, args: { id?: string } = {}) => {
        if (!NETWORK_ERROR_COMMANDS.has(command)) {
          return Promise.reject(new Error('Bu komut hata sayfası tarafından çağrılamaz.'));
        }
        return ipcRenderer.invoke('bagini:invoke', {
          command,
          args: { id: typeof args?.id === 'string' ? args.id : '' },
        });
      },
    });
  }
  installCtrlWheelZoomHook();
  installPermissionPromptStateShim();
  installGeolocationFallbackShim();
  installPageTranslationHooks();
  installPasswordHooks();
  ipcRenderer.send('bagini:login-preload-ready');
} catch (error) {
  const name = error instanceof Error && /^[A-Za-z][A-Za-z0-9_$]{0,30}$/.test(error.name) ? error.name : 'Error';
  function installPermissionPromptStateShim() {
  if (window !== window.top || !['http:', 'https:'].includes(location.protocol)) return;
  const initialStates = ipcRenderer.sendSync('bagini:permission-prompt-state') as Record<string, 'ask' | 'allow' | 'block'> | null;
  if (!initialStates || typeof initialStates !== 'object') return;
  const channelName = `__bagin_p_${Math.random().toString(36).slice(2)}_${Date.now().toString(36)}`;
  const shimSource = `(() => {
    const channel = ${JSON.stringify(channelName)};
    let states = ${JSON.stringify(initialStates)};
    const tracked = { notifications: new Set(), geolocation: new Set(), camera: new Set(), microphone: new Set() };
    const nativeStrings = new WeakMap();
    const origFnToString = Function.prototype.toString;
    const toStringWrapper = function toString() {
      if (nativeStrings.has(this)) return nativeStrings.get(this);
      return origFnToString.call(this);
    };
    nativeStrings.set(toStringWrapper, 'function toString() { [native code] }');
    try { Object.defineProperty(Function.prototype, 'toString', { value: toStringWrapper, writable: true, configurable: true }); } catch {}

    const mapPerm = (name) => (name === 'notifications' || name === 'geolocation' || name === 'camera' || name === 'microphone') ? name : null;
    const displayNotif = (setting, nativeVal) => (nativeVal === 'denied' && setting === 'ask' ? 'default' : nativeVal);
    const displayQuery = (setting, nativeVal) => (nativeVal === 'denied' && setting === 'ask' ? 'prompt' : nativeVal);

    if (typeof Notification === 'function') {
      const notifDesc = Object.getOwnPropertyDescriptor(Notification, 'permission');
      if (notifDesc && typeof notifDesc.get === 'function' && notifDesc.configurable) {
        const origGet = notifDesc.get;
        const getter = function permission() {
          return displayNotif(states.notifications, origGet.call(this));
        };
        nativeStrings.set(getter, origFnToString.call(origGet));
        Object.defineProperty(Notification, 'permission', { configurable: true, enumerable: true, get: getter });
      }
    }

    if (typeof Permissions === 'function' && Permissions.prototype && typeof Permissions.prototype.query === 'function') {
      const origQuery = Permissions.prototype.query;
      const statusProtoDesc = typeof PermissionStatus === 'function' ? Object.getOwnPropertyDescriptor(PermissionStatus.prototype, 'state') : null;
      const origStateGet = statusProtoDesc && typeof statusProtoDesc.get === 'function' ? statusProtoDesc.get : null;
      const queryWrapper = function query(descriptor) {
        const permName = descriptor && typeof descriptor === 'object' ? mapPerm(descriptor.name) : null;
        return origQuery.call(this, descriptor).then((status) => {
          if (!permName || !status || !origStateGet) return status;
          const stateGetter = function state() {
            return displayQuery(states[permName], origStateGet.call(this));
          };
          nativeStrings.set(stateGetter, origFnToString.call(origStateGet));
          try {
            Object.defineProperty(status, 'state', { configurable: true, enumerable: true, get: stateGetter });
            let lastShown = stateGetter.call(status);
            tracked[permName].add({ ref: typeof WeakRef === 'function' ? new WeakRef(status) : { deref: () => status }, getLast: () => lastShown, setLast: (v) => { lastShown = v; } });
          } catch {}
          return status;
        });
      };
      nativeStrings.set(queryWrapper, origFnToString.call(origQuery));
      Object.defineProperty(Permissions.prototype, 'query', { value: queryWrapper, writable: true, configurable: true });
    }

    window.addEventListener(channel, (event) => {
      event.stopImmediatePropagation();
      const next = event && event.detail;
      if (!next || typeof next !== 'object') return;
      states = next;
      for (const permName of Object.keys(tracked)) {
        const entries = tracked[permName];
        for (const entry of [...entries]) {
          const status = entry.ref.deref();
          if (!status) { entries.delete(entry); continue; }
          const nextShown = status.state;
          if (nextShown !== entry.getLast()) {
            entry.setLast(nextShown);
            try { status.dispatchEvent(new Event('change')); } catch {}
          }
        }
      }
    }, true);
  })();`;
  void webFrame.executeJavaScript(shimSource);
  ipcRenderer.on('bagini:permission-states-changed', (_event, nextStates: Record<string, 'ask' | 'allow' | 'block'>) => {
    if (!nextStates || typeof nextStates !== 'object') return;
    void webFrame.executeJavaScript(`window.dispatchEvent(new CustomEvent(${JSON.stringify(channelName)}, { detail: ${JSON.stringify(nextStates)} }));`);
  });
}

try { ipcRenderer.send('bagini:login-preload-failed', name); } catch { /* no renderer bridge available */ }
}
