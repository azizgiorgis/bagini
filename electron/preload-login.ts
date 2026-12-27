import { contextBridge, ipcRenderer, webFrame } from 'electron';
import { isGoogleAuthNativeHost } from './google-user-agent.js';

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
function installMainWorldShims() {
  if (!['http:', 'https:'].includes(location.protocol)) return;
  if (isGoogleAuthNativeHost(location.hostname)) return;
  const isTopFrame = window === window.top;
  const initialPermStates = isTopFrame
    ? ipcRenderer.sendSync('bagini:permission-prompt-state') as Record<string, 'ask' | 'allow' | 'block'> | null
    : null;
  const initialGeoState = isTopFrame
    ? ipcRenderer.sendSync('bagini:geolocation-state') as {
      active?: boolean;
      permission?: 'ask' | 'allow' | 'block';
      hasApiKey?: boolean;
      latitude?: number;
      longitude?: number;
      accuracy?: number;
    } | null
    : null;
  const initialWebAuthnState = ipcRenderer.sendSync('bagini:webauthn-state') as { enabled?: boolean } | null;
  const hasPermStates = Boolean(initialPermStates && typeof initialPermStates === 'object');
  const hasGeoState = Boolean(initialGeoState && typeof initialGeoState === 'object');
  const hasWebAuthnState = Boolean(initialWebAuthnState && typeof initialWebAuthnState === 'object');
  if (!hasPermStates && !hasGeoState && !hasWebAuthnState) return;

  const randomEventName = () => `ev_${Math.random().toString(36).slice(2)}_${Math.random().toString(36).slice(2)}`;
  const permStateEvent = randomEventName();
  const geoStateEvent = randomEventName();
  const geoUnavailableEvent = randomEventName();
  const webAuthnStateEvent = randomEventName();

  const shimSource = `(() => {
    const nativeStrings = new WeakMap();
    const origFnToString = Function.prototype.toString;
    const toStringWrapper = ({
      toString() {
        if (nativeStrings.has(this)) return nativeStrings.get(this);
        return origFnToString.call(this);
      },
    }).toString;
    nativeStrings.set(toStringWrapper, origFnToString.call(origFnToString));
    const toStringDesc = Object.getOwnPropertyDescriptor(Function.prototype, 'toString');
    if (!toStringDesc || toStringDesc.configurable) {
      try {
        Object.defineProperty(Function.prototype, 'toString', {
          value: toStringWrapper,
          writable: toStringDesc ? toStringDesc.writable : true,
          enumerable: toStringDesc ? toStringDesc.enumerable : false,
          configurable: true,
        });
      } catch {}
    }

    const permInit = ${JSON.stringify(hasPermStates ? initialPermStates : null)};
    if (permInit && typeof permInit === 'object') {
      const channel = ${JSON.stringify(permStateEvent)};
      let permStates = permInit;
      const tracked = { notifications: new Set(), geolocation: new Set(), camera: new Set(), microphone: new Set() };
      const statusMeta = new WeakMap();
      const mapPerm = (name) => (name === 'notifications' || name === 'geolocation' || name === 'camera' || name === 'microphone') ? name : null;
      const displayNotif = (setting, nativeVal) => (nativeVal === 'denied' && setting === 'ask' ? 'default' : nativeVal);
      const displayQuery = (setting, nativeVal) => (nativeVal === 'denied' && setting === 'ask' ? 'prompt' : nativeVal);

      if (typeof Notification === 'function') {
        const notifDesc = Object.getOwnPropertyDescriptor(Notification, 'permission');
        if (notifDesc && typeof notifDesc.get === 'function' && notifDesc.configurable) {
          const origGet = notifDesc.get;
          const getter = Object.getOwnPropertyDescriptor({
            get permission() {
              return displayNotif(permStates.notifications, origGet.call(this));
            },
          }, 'permission').get;
          nativeStrings.set(getter, origFnToString.call(origGet));
          try {
            Object.defineProperty(Notification, 'permission', {
              configurable: true,
              enumerable: notifDesc.enumerable,
              get: getter,
            });
          } catch {}
        }
      }

      const statusProto = typeof PermissionStatus === 'function' ? PermissionStatus.prototype : null;
      const statusProtoDesc = statusProto ? Object.getOwnPropertyDescriptor(statusProto, 'state') : null;
      const origStateGet = statusProtoDesc && typeof statusProtoDesc.get === 'function' ? statusProtoDesc.get : null;
      if (statusProto && statusProtoDesc && origStateGet && statusProtoDesc.configurable) {
        const stateGetter = Object.getOwnPropertyDescriptor({
          get state() {
            const nativeVal = origStateGet.call(this);
            const permName = statusMeta.get(this);
            if (!permName) return nativeVal;
            return displayQuery(permStates[permName], nativeVal);
          },
        }, 'state').get;
        nativeStrings.set(stateGetter, origFnToString.call(origStateGet));
        try {
          Object.defineProperty(statusProto, 'state', {
            configurable: true,
            enumerable: statusProtoDesc.enumerable,
            get: stateGetter,
          });
        } catch {}
      }

      if (typeof Permissions === 'function' && Permissions.prototype && typeof Permissions.prototype.query === 'function') {
        const queryDesc = Object.getOwnPropertyDescriptor(Permissions.prototype, 'query');
        const origQuery = Permissions.prototype.query;
        if (!queryDesc || queryDesc.configurable) {
          const queryWrapper = ({
            query(descriptor) {
              const permName = descriptor && typeof descriptor === 'object' ? mapPerm(descriptor.name) : null;
              return origQuery.call(this, descriptor).then((status) => {
                if (!permName || !status || !origStateGet) return status;
                statusMeta.set(status, permName);
                try {
                  let lastShown = status.state;
                  tracked[permName].add({
                    ref: typeof WeakRef === 'function' ? new WeakRef(status) : { deref: () => status },
                    getLast: () => lastShown,
                    setLast: (v) => { lastShown = v; },
                  });
                } catch {}
                return status;
              });
            },
          }).query;
          nativeStrings.set(queryWrapper, origFnToString.call(origQuery));
          try {
            Object.defineProperty(Permissions.prototype, 'query', {
              value: queryWrapper,
              writable: queryDesc ? queryDesc.writable : true,
              enumerable: queryDesc ? queryDesc.enumerable : true,
              configurable: true,
            });
          } catch {}
        }
      }

      window.addEventListener(channel, (event) => {
        event.stopImmediatePropagation();
        const next = event && event.detail;
        if (!next || typeof next !== 'object') return;
        permStates = next;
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
    }

    const geoInit = ${JSON.stringify(hasGeoState ? initialGeoState : null)};
    if (geoInit && typeof geoInit === 'object') {
      const stateEvent = ${JSON.stringify(geoStateEvent)};
      const unavailableEvent = ${JSON.stringify(geoUnavailableEvent)};
      let geoState = geoInit;
      const geoProto = typeof Geolocation === 'function' && Geolocation.prototype
        ? Geolocation.prototype
        : (navigator.geolocation ? Object.getPrototypeOf(navigator.geolocation) : null);
      if (geoProto) {
        const getDesc = Object.getOwnPropertyDescriptor(geoProto, 'getCurrentPosition');
        const watchDesc = Object.getOwnPropertyDescriptor(geoProto, 'watchPosition');
        const clearDesc = Object.getOwnPropertyDescriptor(geoProto, 'clearWatch');
        const origGetCurrent = getDesc && typeof getDesc.value === 'function' ? getDesc.value : null;
        const origWatch = watchDesc && typeof watchDesc.value === 'function' ? watchDesc.value : null;
        const origClear = clearDesc && typeof clearDesc.value === 'function' ? clearDesc.value : null;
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
          geoState && geoState.active === true && geoState.permission === 'allow' &&
          typeof geoState.latitude === 'number' && typeof geoState.longitude === 'number'
        );
        const wrapError = (errorCb) => (err) => {
          if (err && err.code === 2 && geoState && geoState.permission === 'allow' && !geoState.hasApiKey && !isManualActive()) {
            try { window.dispatchEvent(new CustomEvent(unavailableEvent)); } catch {}
          }
          if (typeof errorCb === 'function') errorCb(err);
        };

        if (origGetCurrent && (!getDesc || getDesc.configurable)) {
          const getCurrentPosition = ({
            getCurrentPosition(successCb, ...rest) {
              const [errorCb, options] = rest;
              if (this === navigator.geolocation && isManualActive()) {
                const snapshot = makePosition(geoState);
                setTimeout(() => { if (typeof successCb === 'function') successCb(snapshot); }, 0);
                return;
              }
              return origGetCurrent.call(this, successCb, wrapError(errorCb), options);
            },
          }).getCurrentPosition;
          nativeStrings.set(getCurrentPosition, origFnToString.call(origGetCurrent));
          try {
            Object.defineProperty(geoProto, 'getCurrentPosition', {
              value: getCurrentPosition,
              writable: getDesc ? getDesc.writable : true,
              enumerable: getDesc ? getDesc.enumerable : true,
              configurable: true,
            });
          } catch {}
        }

        if (origWatch && (!watchDesc || watchDesc.configurable)) {
          const watchPosition = ({
            watchPosition(successCb, ...rest) {
              const [errorCb, options] = rest;
              if (this === navigator.geolocation && isManualActive()) {
                const id = ++nextWatchId;
                syntheticWatches.set(id, { successCb, errorCb });
                const snapshot = makePosition(geoState);
                setTimeout(() => { if (syntheticWatches.has(id) && typeof successCb === 'function') successCb(snapshot); }, 0);
                return id;
              }
              return origWatch.call(this, successCb, wrapError(errorCb), options);
            },
          }).watchPosition;
          nativeStrings.set(watchPosition, origFnToString.call(origWatch));
          try {
            Object.defineProperty(geoProto, 'watchPosition', {
              value: watchPosition,
              writable: watchDesc ? watchDesc.writable : true,
              enumerable: watchDesc ? watchDesc.enumerable : true,
              configurable: true,
            });
          } catch {}
        }

        if (origClear && (!clearDesc || clearDesc.configurable)) {
          const clearWatch = ({
            clearWatch(id) {
              if (this === navigator.geolocation && syntheticWatches.has(id)) {
                syntheticWatches.delete(id);
                return;
              }
              return origClear.call(this, id);
            },
          }).clearWatch;
          nativeStrings.set(clearWatch, origFnToString.call(origClear));
          try {
            Object.defineProperty(geoProto, 'clearWatch', {
              value: clearWatch,
              writable: clearDesc ? clearDesc.writable : true,
              enumerable: clearDesc ? clearDesc.enumerable : true,
              configurable: true,
            });
          } catch {}
        }

        window.addEventListener(stateEvent, (event) => {
          event.stopImmediatePropagation();
          if (!event || !event.detail || typeof event.detail !== 'object') return;
          geoState = event.detail;
          if (isManualActive()) {
            const snapshot = makePosition(geoState);
            for (const entry of syntheticWatches.values()) {
              if (typeof entry.successCb === 'function') {
                try { entry.successCb(snapshot); } catch {}
              }
            }
          } else {
            syntheticWatches.clear();
          }
        }, true);
      }
    }

    const webAuthnInit = ${JSON.stringify(hasWebAuthnState ? initialWebAuthnState : null)};
    if (webAuthnInit && typeof webAuthnInit === 'object') {
      const waChannel = ${JSON.stringify(webAuthnStateEvent)};
      let webAuthnEnabled = webAuthnInit.enabled === true;
      const isPublicKeyReq = (options) => Boolean(options && typeof options === 'object' && 'publicKey' in options && options.publicKey != null);
      const makeNotAllowedError = () => new DOMException('The operation either timed out or was not allowed.', 'NotAllowedError');

      const credProto = typeof CredentialsContainer === 'function' && CredentialsContainer.prototype
        ? CredentialsContainer.prototype
        : (navigator.credentials ? Object.getPrototypeOf(navigator.credentials) : null);
      if (credProto) {
        const getDesc = Object.getOwnPropertyDescriptor(credProto, 'get');
        const origCredGet = getDesc && typeof getDesc.value === 'function' ? getDesc.value : null;
        if (origCredGet && (!getDesc || getDesc.configurable)) {
          const get = ({
            get(options) {
              if (!webAuthnEnabled && isPublicKeyReq(options)) {
                return Promise.reject(makeNotAllowedError());
              }
              return origCredGet.call(this, options);
            },
          }).get;
          nativeStrings.set(get, origFnToString.call(origCredGet));
          try {
            Object.defineProperty(credProto, 'get', {
              value: get,
              writable: getDesc ? getDesc.writable : true,
              enumerable: getDesc ? getDesc.enumerable : true,
              configurable: true,
            });
          } catch {}
        }

        const createDesc = Object.getOwnPropertyDescriptor(credProto, 'create');
        const origCredCreate = createDesc && typeof createDesc.value === 'function' ? createDesc.value : null;
        if (origCredCreate && (!createDesc || createDesc.configurable)) {
          const create = ({
            create(options) {
              if (!webAuthnEnabled && isPublicKeyReq(options)) {
                return Promise.reject(makeNotAllowedError());
              }
              return origCredCreate.call(this, options);
            },
          }).create;
          nativeStrings.set(create, origFnToString.call(origCredCreate));
          try {
            Object.defineProperty(credProto, 'create', {
              value: create,
              writable: createDesc ? createDesc.writable : true,
              enumerable: createDesc ? createDesc.enumerable : true,
              configurable: true,
            });
          } catch {}
        }
      }

      if (typeof PublicKeyCredential === 'function') {
        const uvpaDesc = Object.getOwnPropertyDescriptor(PublicKeyCredential, 'isUserVerifyingPlatformAuthenticatorAvailable');
        const origUvpa = uvpaDesc && typeof uvpaDesc.value === 'function' ? uvpaDesc.value : null;
        if (origUvpa && (!uvpaDesc || uvpaDesc.configurable)) {
          const isUserVerifyingPlatformAuthenticatorAvailable = ({
            isUserVerifyingPlatformAuthenticatorAvailable() {
              if (!webAuthnEnabled) return Promise.resolve(false);
              return origUvpa.call(this);
            },
          }).isUserVerifyingPlatformAuthenticatorAvailable;
          nativeStrings.set(isUserVerifyingPlatformAuthenticatorAvailable, origFnToString.call(origUvpa));
          try {
            Object.defineProperty(PublicKeyCredential, 'isUserVerifyingPlatformAuthenticatorAvailable', {
              value: isUserVerifyingPlatformAuthenticatorAvailable,
              writable: uvpaDesc ? uvpaDesc.writable : true,
              enumerable: uvpaDesc ? uvpaDesc.enumerable : true,
              configurable: true,
            });
          } catch {}
        }

        const condDesc = Object.getOwnPropertyDescriptor(PublicKeyCredential, 'isConditionalMediationAvailable');
        const origCond = condDesc && typeof condDesc.value === 'function' ? condDesc.value : null;
        if (origCond && (!condDesc || condDesc.configurable)) {
          const isConditionalMediationAvailable = ({
            isConditionalMediationAvailable() {
              if (!webAuthnEnabled) return Promise.resolve(false);
              return origCond.call(this);
            },
          }).isConditionalMediationAvailable;
          nativeStrings.set(isConditionalMediationAvailable, origFnToString.call(origCond));
          try {
            Object.defineProperty(PublicKeyCredential, 'isConditionalMediationAvailable', {
              value: isConditionalMediationAvailable,
              writable: condDesc ? condDesc.writable : true,
              enumerable: condDesc ? condDesc.enumerable : true,
              configurable: true,
            });
          } catch {}
        }

        const capDesc = Object.getOwnPropertyDescriptor(PublicKeyCredential, 'getClientCapabilities');
        const origCap = capDesc && typeof capDesc.value === 'function' ? capDesc.value : null;
        if (origCap && (!capDesc || capDesc.configurable)) {
          const disabledFlags = [
            'conditionalCreate',
            'conditionalGet',
            'hybridTransport',
            'passkeyPlatformAuthenticator',
            'userVerifyingPlatformAuthenticator',
            'relatedOrigins',
            'signalAllAcceptedCredentials',
            'signalCurrentUserDetails',
            'signalUnknownCredential',
          ];
          const getClientCapabilities = ({
            getClientCapabilities() {
              if (webAuthnEnabled) return origCap.call(this);
              return Promise.resolve().then(() => origCap.call(this)).catch(() => ({})).then((caps) => {
                const next = Object.assign({}, caps && typeof caps === 'object' ? caps : {});
                for (const key of disabledFlags) next[key] = false;
                return next;
              });
            },
          }).getClientCapabilities;
          nativeStrings.set(getClientCapabilities, origFnToString.call(origCap));
          try {
            Object.defineProperty(PublicKeyCredential, 'getClientCapabilities', {
              value: getClientCapabilities,
              writable: capDesc ? capDesc.writable : true,
              enumerable: capDesc ? capDesc.enumerable : true,
              configurable: true,
            });
          } catch {}
        }
      }

      window.addEventListener(waChannel, (event) => {
        event.stopImmediatePropagation();
        const detail = event && event.detail;
        if (!detail || typeof detail !== 'object') return;
        webAuthnEnabled = detail.enabled === true;
      }, true);
    }
  })();`;

  void webFrame.executeJavaScript(shimSource);
  if (hasPermStates) {
    ipcRenderer.on('bagini:permission-states-changed', (_event, nextStates: Record<string, 'ask' | 'allow' | 'block'>) => {
      if (!nextStates || typeof nextStates !== 'object') return;
      void webFrame.executeJavaScript(`window.dispatchEvent(new CustomEvent(${JSON.stringify(permStateEvent)}, { detail: ${JSON.stringify(nextStates)} }));`);
    });
  }
  if (hasGeoState) {
    window.addEventListener(geoUnavailableEvent, (event) => {
      event.stopImmediatePropagation();
      try { ipcRenderer.send('bagini:geolocation-provider-unavailable'); } catch {}
    }, true);
    ipcRenderer.on('bagini:geolocation-state-changed', (_event, nextState: Record<string, unknown>) => {
      if (!nextState || typeof nextState !== 'object') return;
      void webFrame.executeJavaScript(`window.dispatchEvent(new CustomEvent(${JSON.stringify(geoStateEvent)}, { detail: ${JSON.stringify(nextState)} }));`);
    });
  }
  if (hasWebAuthnState) {
    ipcRenderer.on('bagini:webauthn-state-changed', (_event, nextState: { enabled?: boolean }) => {
      if (!nextState || typeof nextState !== 'object') return;
      void webFrame.executeJavaScript(`window.dispatchEvent(new CustomEvent(${JSON.stringify(webAuthnStateEvent)}, { detail: ${JSON.stringify({ enabled: nextState.enabled === true })} }));`);
    });
  }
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
  let hasPasswordNode = false;
  let needsPresenceCheck = true;
  let scanTimer: ReturnType<typeof setTimeout> | null = null;
  let observingVisibility = false;
  const structuralOptions: MutationObserverInit = { childList: true, subtree: true, attributes: true, attributeFilter: ['type'] };
  const visibilityOptions: MutationObserverInit = { childList: true, subtree: true, attributes: true, attributeFilter: ['type', 'hidden', 'disabled', 'style', 'class'] };
  const nodeListMayContainInput = (nodes: NodeList): boolean => {
    for (let i = 0; i < nodes.length; i++) {
      const node = nodes[i];
      if (node instanceof HTMLInputElement) return true;
      if (node instanceof Element && node.getElementsByTagName('input').length > 0) return true;
    }
    return false;
  };
  let observer: MutationObserver;
  const syncObserverMode = () => {
    const wantVisibility = hasPasswordNode && !lastSignature;
    if (wantVisibility === observingVisibility) return;
    observingVisibility = wantVisibility;
    observer.disconnect();
    observer.observe(document, wantVisibility ? visibilityOptions : structuralOptions);
  };
  const runScan = () => {
    hasPasswordNode = document.querySelectorAll('input[type="password"]').length > 0;
    needsPresenceCheck = false;
    if (!hasPasswordNode) {
      lastSignature = '';
      syncObserverMode();
      return;
    }
    const found = fields();
    const signature = `${Boolean(found.username)}:${Boolean(found.password)}`;
    if (found.password && signature !== lastSignature) {
      lastSignature = signature;
      ipcRenderer.send('bagini:login-form-ready');
    }
    syncObserverMode();
  };
  const scheduleScan = () => {
    if (scanTimer !== null) return;
    scanTimer = setTimeout(() => {
      scanTimer = null;
      runScan();
    }, 120);
  };
  observer = new MutationObserver((records) => {
    let relevant = false;
    for (let i = 0; i < records.length; i++) {
      const record = records[i];
      if (record.type === 'childList') {
        if (nodeListMayContainInput(record.addedNodes) || (hasPasswordNode && nodeListMayContainInput(record.removedNodes))) {
          needsPresenceCheck = true;
          relevant = true;
          break;
        }
      } else if (record.type === 'attributes') {
        if (record.attributeName === 'type') {
          needsPresenceCheck = true;
          relevant = true;
          break;
        }
        if (hasPasswordNode && !lastSignature) {
          relevant = true;
          break;
        }
      }
    }
    if (relevant || needsPresenceCheck) scheduleScan();
  });
  observer.observe(document, structuralOptions);
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', runScan, { once: true }); else runScan();
  window.addEventListener('pagehide', () => {
    observer.disconnect();
    if (scanTimer !== null) { clearTimeout(scanTimer); scanTimer = null; }
  }, { once: true });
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
  let flushTimer: ReturnType<typeof setTimeout> | null = null;
  const pendingRoots = new Set<Node>();
  let overflowedWhileHidden = false;
  let debugEnabled = false;
  const flushPending = () => {
    flushTimer = null;
    if (!requestId || document.hidden || pendingRoots.size === 0) return;
    const roots = [...pendingRoots];
    pendingRoots.clear();
    const added: Text[] = [];
    for (const root of roots) {
      if (!root.isConnected) continue;
      if (root instanceof Text) added.push(root);
      else if (root instanceof Element) {
        const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
        let current: Node | null;
        while ((current = walker.nextNode())) if (current instanceof Text) added.push(current);
      }
    }
    if (added.length > 0) sendNodes(added, requestId);
  };
  const scheduleFlush = () => {
    if (!requestId || document.hidden || flushTimer !== null) return;
    flushTimer = setTimeout(flushPending, 150);
  };
  const onTranslationVisibilityChange = () => {
    if (document.hidden || !requestId) return;
    if (overflowedWhileHidden) {
      overflowedWhileHidden = false;
      pendingRoots.clear();
      const nodes: Text[] = [];
      const walker = document.createTreeWalker(document.body ?? document.documentElement, NodeFilter.SHOW_TEXT);
      let current: Node | null;
      while ((current = walker.nextNode())) if (current instanceof Text) nodes.push(current);
      if (nodes.length > 0) sendNodes(nodes, requestId);
      return;
    }
    if (pendingRoots.size > 0) scheduleFlush();
  };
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
    pendingRoots.clear();
    overflowedWhileHidden = false;
    if (flushTimer !== null) { clearTimeout(flushTimer); flushTimer = null; }
    observer = new MutationObserver((recordsList) => {
      if (!requestId) return;
      if (document.hidden && pendingRoots.size >= 500) {
        overflowedWhileHidden = true;
        pendingRoots.clear();
        return;
      }
      for (const record of recordsList) {
        for (const root of record.addedNodes) {
          if (root instanceof Text || root instanceof Element) {
            if (document.hidden && pendingRoots.size >= 500) {
              overflowedWhileHidden = true;
              pendingRoots.clear();
              return;
            }
            pendingRoots.add(root);
          }
        }
      }
      if (pendingRoots.size > 0) scheduleFlush();
    });
    observer.observe(document.body ?? document.documentElement, { childList: true, subtree: true });
    document.addEventListener('visibilitychange', onTranslationVisibilityChange);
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
  const stop = () => {
    observer?.disconnect();
    observer = null;
    requestId = null;
    pendingRoots.clear();
    overflowedWhileHidden = false;
    if (flushTimer !== null) { clearTimeout(flushTimer); flushTimer = null; }
    document.removeEventListener('visibilitychange', onTranslationVisibilityChange);
  };
  window.addEventListener('pagehide', stop);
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
  installMainWorldShims();
  installPageTranslationHooks();
  installPasswordHooks();
  ipcRenderer.send('bagini:login-preload-ready');
} catch (error) {
  const name = error instanceof Error && /^[A-Za-z][A-Za-z0-9_$]{0,30}$/.test(error.name) ? error.name : 'Error';
  try { ipcRenderer.send('bagini:login-preload-failed', name); } catch { /* no renderer bridge available */ }
}
