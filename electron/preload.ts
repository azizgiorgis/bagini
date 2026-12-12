import { contextBridge, ipcRenderer } from 'electron';

const allowedEvents = new Set(['tabs-changed', 'open-link-new-tab', 'new-tab-request', 'focus-address-bar', 'downloads-changed', 'open-history', 'history-changed', 'panel-closed', 'settings-changed', 'screenshot-preview', 'update-status', 'aux-state', 'address-suggestions', 'address-suggestions-closed', 'credential-saved']);

contextBridge.exposeInMainWorld('bagini', {
  invoke: (command: string, args?: Record<string, unknown>) =>
    ipcRenderer.invoke('bagini:invoke', { command, args }),
  listen: (channel: string, callback: (payload: unknown) => void) => {
    if (!allowedEvents.has(channel)) throw new Error('Unsupported app event');
    const eventName = `bagini:event:${channel}`;
    const handler = (_event: Electron.IpcRendererEvent, payload: unknown) => callback(payload);
    ipcRenderer.on(eventName, handler);
    return () => ipcRenderer.removeListener(eventName, handler);
  },
});
