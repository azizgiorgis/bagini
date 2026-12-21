export interface WebContentsLike {
  isDestroyed(): boolean;
}

export type TabWebContents<TTab> = TTab extends { view?: { webContents?: infer T | null } | null }
  ? Exclude<T, null | undefined>
  : never;

export function liveTabWebContents<TTab extends { view?: { webContents?: WebContentsLike | null } | null }>(
  tab: TTab | null | undefined,
): TabWebContents<TTab> | null {
  const contents = tab?.view?.webContents;
  if (!contents || contents.isDestroyed()) return null;
  return contents as TabWebContents<TTab>;
}

export function mapLiveTabs<TTab extends { view?: { webContents?: WebContentsLike | null } | null }, TResult>(
  tabs: Iterable<TTab>,
  mapper: (tab: TTab, contents: TabWebContents<TTab>) => TResult,
): TResult[] {
  const results: TResult[] = [];
  for (const tab of tabs) {
    const contents = liveTabWebContents(tab);
    if (!contents) continue;
    results.push(mapper(tab, contents));
  }
  return results;
}
