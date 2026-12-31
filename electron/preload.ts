import { contextBridge, ipcRenderer } from 'electron';

const allowedEvents = new Set(['tabs-changed', 'open-link-new-tab', 'new-tab-request', 'focus-address-bar', 'downloads-changed', 'download-changed', 'download-removed', 'downloads-refresh', 'open-history', 'history-changed', 'panel-opened', 'panel-closed', 'settings-changed', 'search-engines-changed', 'screenshot-preview', 'update-status', 'aux-state', 'address-suggestions', 'address-suggestions-closed', 'credential-saved', 'translation-ui-error', 'geolocation-notice', 'site-permission-prompt', 'display-source-prompt', 'google-auth-recovery', 'site-alert-update', 'find-init', 'find-result', 'find-step', 'ipc-rejected', 'bookmark-edit-request']);
const invokeMain = (command: string, args?: Record<string, unknown>) =>
  ipcRenderer.invoke('bagini:invoke', { command, args });

window.addEventListener('wheel', (event) => {
  if (!event.ctrlKey && !event.metaKey) return;
  event.preventDefault();
  if (event.deltaY !== 0) ipcRenderer.send('bagini:zoom-wheel', event.deltaY < 0 ? 'in' : 'out');
}, { passive: false, capture: true });

contextBridge.exposeInMainWorld('bagini', {
  invoke: invokeMain,
  bookmarks: {
    list: (search = '') => invokeMain('list_bookmarks', { search }),
    folders: () => invokeMain('list_bookmark_folders'),
    createFolder: (name: string, parentId: number | null) => invokeMain('add_bookmark_folder', { name, parentId }),
    renameFolder: (id: number, name: string) => invokeMain('rename_bookmark_folder', { id, name }),
    deleteFolder: (id: number) => invokeMain('remove_bookmark_folder', { id }),
    add: (title: string, url: string, folderId: number | null) => invokeMain('add_bookmark', { title, input: url, folder: folderId }),
    update: (id: number, title: string, url: string, folderId: number | null) => invokeMain('update_bookmark', { id, title, url, folderId }),
    move: (id: number, folderId: number | null, position?: number) => invokeMain('move_bookmark', { id, folderId, position }),
    remove: (id: number) => invokeMain('remove_bookmark', { id }),
    importHtml: (items: { title: string; url: string; folder: string | null }[]) => invokeMain('import_bookmarks', { items }),
    exportHtml: () => invokeMain('export_bookmarks'),
  },
  listen: (channel: string, callback: (payload: unknown) => void) => {
    if (!allowedEvents.has(channel)) throw new Error('Unsupported app event');
    const eventName = `bagini:event:${channel}`;
    const handler = (_event: Electron.IpcRendererEvent, payload: unknown) => callback(payload);
    ipcRenderer.on(eventName, handler);
    return () => ipcRenderer.removeListener(eventName, handler);
  },
});
