export type RelatedTabOptions = { insertAfterTabId: string; openerTabId: string };

export function relatedTabOptions(sourceTabId?: string): Partial<RelatedTabOptions> {
  return sourceTabId ? { insertAfterTabId: sourceTabId, openerTabId: sourceTabId } : {};
}

export function activeTabAfterClose(
  tabOrder: readonly string[],
  activeTabId: string | null,
  closingTabId: string,
  openerTabId?: string,
): string | null {
  if (activeTabId !== closingTabId) return activeTabId;
  if (openerTabId && openerTabId !== closingTabId && tabOrder.includes(openerTabId)) return openerTabId;
  const index = tabOrder.indexOf(closingTabId);
  if (index < 0) return tabOrder.at(-1) ?? null;
  return tabOrder[index + 1] ?? tabOrder[index - 1] ?? null;
}
