export function contentTopOffset(toolbarHeight: number, panelHeight: number): number {
  return Math.max(panelHeight, toolbarHeight);
}

export function tabViewBounds(input: { width: number; height: number; top: number; fullscreen: boolean }) {
  const top = input.fullscreen ? 0 : input.top;
  return { x: 0, y: top, width: Math.max(1, input.width), height: Math.max(1, input.height - top) };
}

export function addressSuggestionsViewBounds(input: {
  contentWidth: number;
  contentHeight: number;
  anchor: { left: number; bottom: number; width: number };
  measuredHeight: number;
  maxHeight?: number;
  gap?: number;
}): { x: number; y: number; width: number; height: number } | null {
  const { contentWidth, contentHeight, anchor, measuredHeight } = input;
  if (contentWidth < 1 || contentHeight < 1 || measuredHeight < 1) return null;
  const maxWidth = Math.floor(contentWidth);
  const maxContentHeight = Math.floor(contentHeight);
  const gap = input.gap ?? 4;
  const maxHeight = input.maxHeight ?? 430;
  const x = Math.max(0, Math.min(Math.round(anchor.left), Math.max(0, maxWidth - 1)));
  const y = Math.max(0, Math.min(Math.round(anchor.bottom + gap), Math.max(0, maxContentHeight - 1)));
  const width = Math.max(1, Math.min(Math.round(anchor.width), Math.max(1, maxWidth - x)));
  const availableBelow = Math.max(1, maxContentHeight - y - 8);
  const height = Math.max(1, Math.min(maxHeight, Math.ceil(measuredHeight), availableBelow));
  return { x, y, width, height };
}

export function findBarViewBounds(input: {
  contentWidth: number;
  contentHeight: number;
  toolbarHeight: number;
}): { x: number; y: number; width: number; height: number } {
  const maxWidth = Math.max(1, Math.floor(input.contentWidth));
  const maxHeight = Math.max(1, Math.floor(input.contentHeight));
  const width = Math.max(1, Math.min(480, Math.max(Math.min(340, maxWidth), maxWidth - 24)));
  const height = Math.max(1, Math.min(62, maxHeight));
  const x = Math.max(0, maxWidth - width - 14);
  const y = Math.max(0, Math.min(Math.round(input.toolbarHeight) + 8, maxHeight - height));
  return { x, y, width, height };
}
