import { contextBridge, ipcRenderer } from 'electron';

contextBridge.exposeInMainWorld('baginLauncher', {
  list: () => ipcRenderer.invoke('bagini:invoke', { command: 'list_launcher_shortcuts' }),
  add: (title: string, url: string) => ipcRenderer.invoke('bagini:invoke', { command: 'add_launcher_shortcut', args: { title, url } }),
  remove: (id: number) => ipcRenderer.invoke('bagini:invoke', { command: 'remove_launcher_shortcut', args: { id } }),
});
