import { contextBridge, ipcRenderer } from 'electron';

contextBridge.exposeInMainWorld('electronAPI', {
  invoke: (command: string, args?: Record<string, unknown>) => ipcRenderer.invoke('bagini:invoke', { command, args }),
  onUpdateState: (callback: (event: Electron.IpcRendererEvent, state: string, data: Record<string, unknown>) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, state: string, data: Record<string, unknown>) => callback(_event, state, data);
    ipcRenderer.on('bagini:update-state', handler);
    return () => ipcRenderer.removeListener('bagini:update-state', handler);
  },
});
