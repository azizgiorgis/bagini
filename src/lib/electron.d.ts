export {};

declare global {
  interface Window {
    bagini?: {
      invoke(command: string, args?: Record<string, unknown>): Promise<unknown>;
      bookmarks: {
        list(search?: string): Promise<unknown>;
        folders(): Promise<unknown>;
        createFolder(name: string, parentId: number | null): Promise<unknown>;
        renameFolder(id: number, name: string): Promise<unknown>;
        deleteFolder(id: number): Promise<unknown>;
        add(title: string, url: string, folderId: number | null): Promise<unknown>;
        update(id: number, title: string, url: string, folderId: number | null): Promise<unknown>;
        move(id: number, folderId: number | null, position?: number): Promise<unknown>;
        remove(id: number): Promise<unknown>;
        importHtml(items: { title: string; url: string; folder: string | null }[]): Promise<unknown>;
        exportHtml(): Promise<unknown>;
      };
      listen(channel: string, callback: (payload: unknown) => void): () => void;
    };
  }
}
