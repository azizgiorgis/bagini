export function contentTopOffset(toolbarHeight: number, panelHeight: number): number {
  return Math.max(panelHeight, toolbarHeight);
}

export function tabViewBounds(input: { width: number; height: number; top: number; fullscreen: boolean }) {
  const top = input.fullscreen ? 0 : input.top;
  return { x: 0, y: top, width: Math.max(1, input.width), height: Math.max(1, input.height - top) };
}
