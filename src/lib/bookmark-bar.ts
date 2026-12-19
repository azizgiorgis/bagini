export type BookmarkBarMode = 'always' | 'newtab' | 'never';
export const BOOKMARK_BAR_FOLDER_NAME = 'Yer işaretleri çubuğu';
export const OTHER_BOOKMARKS_LABEL = 'Diğer yer imleri';

export type BarFolder = { id: number; name: string; parentId: number | null; sortOrder: number };
export type BarBookmark = { id: number; title: string; url: string; folderId: number | null; sortOrder: number };
export type BarLeaf = { kind: 'bookmark'; id: number; title: string; url: string; folderId: number; sortOrder: number }
  | { kind: 'folder'; id: number; name: string; parentId: number; sortOrder: number; leaves: BarLeafBookmark[] };
export type BarLeafBookmark = { id: number; title: string; url: string; sortOrder: number };
export type BarItem = BarLeaf | { kind: 'other'; leaves: BarLeafBookmark[] };

export function bookmarkBarMode(value: unknown): BookmarkBarMode {
  return value === 'never' || value === 'newtab' ? value : 'always';
}

export type BookmarkBarPageKind = 'launcher' | 'internal' | 'web' | 'none';

export function bookmarkBarPageKind(url: string | null | undefined): BookmarkBarPageKind {
  if (!url) return 'none';
  if (url === 'bagini://newtab') return 'launcher';
  if (url.startsWith('bagini://') || url.startsWith('file:')) return 'internal';
  return 'web';
}

export function bookmarkBarVisible(mode: BookmarkBarMode, pageKind: BookmarkBarPageKind): boolean {
  if (mode === 'always') return true;
  if (mode === 'never') return false;
  return pageKind === 'launcher' || pageKind === 'none';
}

export function resolveColorTheme(setting: unknown, systemDark: boolean): 'light' | 'dark' {
  return setting === 'light' || setting === 'dark' ? setting : systemDark ? 'dark' : 'light';
}

export const ACCENT_COLORS = ['#4849f5', '#2563eb', '#7c3aed', '#059669', '#ea580c', '#db2777', '#0891b2', '#64748b'] as const;
export const DEFAULT_ACCENT_COLOR = ACCENT_COLORS[0];

export function accentColor(value: unknown): string {
  return typeof value === 'string' && /^#[0-9a-fA-F]{6}$/.test(value) ? value : DEFAULT_ACCENT_COLOR;
}

function subtreeBookmarks(folderId: number, folders: BarFolder[], bookmarks: BarBookmark[]): BarLeafBookmark[] {
  const childIds = new Set(folders.filter((folder) => folder.parentId === folderId).map((folder) => folder.id));
  const direct = bookmarks.filter((bookmark) => bookmark.folderId === folderId)
    .map((bookmark) => ({ id: bookmark.id, title: bookmark.title, url: bookmark.url, sortOrder: bookmark.sortOrder }))
    .sort((a, b) => a.sortOrder - b.sortOrder || a.title.localeCompare(b.title));
  const nested = [...childIds].flatMap((id) => subtreeBookmarks(id, folders, bookmarks));
  return [...direct, ...nested];
}

export function bookmarkBarItems(folders: BarFolder[], bookmarks: BarBookmark[]): BarItem[] {
  const root = folders.find((folder) => folder.parentId === null && folder.name === BOOKMARK_BAR_FOLDER_NAME);
  const items: BarItem[] = [];
  if (root) {
    const children = folders.filter((folder) => folder.parentId === root.id).sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name));
    const direct = bookmarks.filter((bookmark) => bookmark.folderId === root.id)
      .map((bookmark) => ({ kind: 'bookmark' as const, id: bookmark.id, title: bookmark.title, url: bookmark.url, folderId: root.id, sortOrder: bookmark.sortOrder }));
    const merged: BarLeaf[] = [
      ...direct,
      ...children.map((folder): BarLeaf => ({ kind: 'folder', id: folder.id, name: folder.name, parentId: root.id, sortOrder: folder.sortOrder, leaves: subtreeBookmarks(folder.id, folders, bookmarks) })),
    ].sort((a, b) => a.sortOrder - b.sortOrder || (a.kind === 'folder' ? a.name : a.title).localeCompare(b.kind === 'folder' ? b.name : b.title));
    items.push(...merged);
  }
  const otherLeaves = bookmarks.filter((bookmark) => bookmark.folderId === null)
    .map((bookmark) => ({ id: bookmark.id, title: bookmark.title, url: bookmark.url, sortOrder: bookmark.sortOrder }))
    .sort((a, b) => a.sortOrder - b.sortOrder || a.title.localeCompare(b.title));
  const otherFolder = folders.find((folder) => folder.parentId === null && folder.name === OTHER_BOOKMARKS_LABEL);
  if (otherFolder) otherLeaves.push(...subtreeBookmarks(otherFolder.id, folders, bookmarks));
  if (otherLeaves.length) items.push({ kind: 'other', leaves: otherLeaves });
  return items;
}

export function estimateBarItemWidth(title: string, kind: 'bookmark' | 'folder' | 'other'): number {
  const textWidth = Math.min(title.length * 7, 160);
  return Math.round(16 + 6 + textWidth + (kind === 'bookmark' ? 8 : 18) + 10);
}

export function layoutBookmarkBar<T>(items: T[], widths: number[], availableWidth: number, overflowWidth: number): { visible: T[]; overflow: T[] } {
  const fit = (limit: number) => {
    const visible: T[] = [];
    let used = 0;
    for (let index = 0; index < items.length; index += 1) {
      const width = widths[index] ?? 0;
      if (used + width > limit && visible.length) break;
      visible.push(items[index]);
      used += width;
    }
    return visible;
  };
  const plain = fit(availableWidth);
  if (plain.length === items.length) return { visible: plain, overflow: [] };
  const reserved = fit(Math.max(0, availableWidth - overflowWidth));
  return { visible: reserved, overflow: items.slice(reserved.length) };
}
