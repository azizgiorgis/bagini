export interface PanelWorkArea {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface PanelAnchor {
  left: number;
  bottom: number;
  width: number;
  place?: 'below' | 'above';
  align?: 'left' | 'right';
}

export interface PanelGuide {
  left: number;
  top: number;
  right: number;
  bottom: number;
  place: 'below' | 'above';
}

const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(value, max));

// Converts a renderer-provided anchor (coordinates relative to the main window's
// top-left corner) into integer screen coordinates for a panel window. By default
// the panel's right edge is aligned to anchor.left + anchor.width; when
// anchor.align === 'left' the panel's left edge aligns to anchor.left instead.
// Its top edge sits 4px below anchor.bottom, clamped inside the display work area.
export function panelAnchorPosition(input: {
  mainBounds: { x: number; y: number };
  workArea: PanelWorkArea;
  anchor: PanelAnchor;
  panelWidth: number;
  panelHeight: number;
}): { x: number; y: number } {
  const { mainBounds, workArea, anchor, panelWidth, panelHeight } = input;
  const rawX = anchor.align === 'left'
    ? mainBounds.x + anchor.left
    : mainBounds.x + anchor.left + anchor.width - panelWidth;
  return {
    x: Math.round(clamp(
      rawX,
      workArea.x,
      workArea.x + workArea.width - panelWidth,
    )),
    y: Math.round(clamp(
      mainBounds.y + anchor.bottom + 4,
      workArea.y,
      workArea.y + workArea.height - panelHeight,
    )),
  };
}

// Computes bounds for the unified site alert dropdown anchored directly beneath
// the address bar lock/key icon, plus the horizontal caret offset inside the
// dropdown so the arrow points at the center of the icon.
export function siteAlertViewBounds(input: {
  contentWidth: number;
  contentHeight: number;
  anchor: { left: number; bottom: number; width: number };
  measuredHeight: number;
  desiredWidth?: number;
  gap?: number;
}): { x: number; y: number; width: number; height: number; arrowLeft: number } | null {
  const { contentWidth, contentHeight, anchor, measuredHeight } = input;
  if (contentWidth < 1 || contentHeight < 1 || measuredHeight < 1) return null;
  const margin = 8;
  const gap = input.gap ?? 4;
  const maxWidth = Math.max(1, Math.floor(contentWidth - margin * 2));
  const width = Math.max(1, Math.min(input.desiredWidth ?? 376, maxWidth));
  const rawX = Math.round(anchor.left - 8);
  const x = Math.round(clamp(rawX, margin, Math.max(margin, contentWidth - width - margin)));
  const y = Math.round(clamp(anchor.bottom + gap, 0, Math.max(0, contentHeight - margin)));
  const availableBelow = Math.max(1, Math.floor(contentHeight - y - margin));
  const height = Math.max(1, Math.min(Math.ceil(measuredHeight), Math.min(520, availableBelow)));
  const iconCenterX = anchor.left + anchor.width / 2;
  const arrowLeft = Math.round(clamp(iconCenterX - x, 18, Math.max(18, width - 18)));
  return { x, y, width, height, arrowLeft };
}

// Repositions a bar menu panel after its content was measured. The guide captures
// the screen edges the panel was originally aligned to: `edge` picks the vertical
// anchor side ('left' keeps the left edge for dropdowns/context menus, 'right'
// keeps the right edge for the overflow "»" menu) and `place` picks the
// horizontal anchor ('below' keeps the top edge under the button, 'above' keeps
// the bottom edge above it). The result is clamped inside the work area.
export function panelResizeBounds(input: {
  guide: PanelGuide;
  workArea: PanelWorkArea;
  width: number;
  height: number;
  edge: 'left' | 'right';
  maxHeight?: number;
}): { x: number; y: number; width: number; height: number } {
  const { guide, workArea, edge } = input;
  const place = guide.place;
  const width = Math.max(1, Math.min(Math.round(input.width), workArea.width));
  const height = Math.max(1, Math.min(Math.round(input.height), workArea.height, input.maxHeight ?? workArea.height));
  const x = clamp(
    edge === 'right' ? guide.right - width : guide.left,
    workArea.x,
    workArea.x + workArea.width - width,
  );
  const y = clamp(
    place === 'above' ? guide.bottom - height : guide.top,
    workArea.y,
    workArea.y + workArea.height - height,
  );
  return { x, y, width, height };
}

// Computes the final pixel size for a bar menu panel from the menu's measured
// content size (which already includes the panel chrome padding). Width is
// clamped to [240, 360]; height is clamped to the work area, and for the overflow
// menu additionally to 480px and to the space below the toolbar so it can never
// cover the toolbar.
export function barMenuSize(input: {
  width: number;
  height: number;
  workArea: PanelWorkArea;
  top: number;
  overflow: boolean;
}): { width: number; height: number } {
  const { workArea, top, overflow } = input;
  const width = Math.min(Math.max(240, Math.round(input.width)), 360, workArea.width);
  const maxHeight = overflow
    ? Math.min(480, workArea.y + workArea.height - top - 12)
    : workArea.height - 24;
  const height = Math.min(Math.max(40, Math.round(input.height)), Math.max(1, maxHeight), workArea.height);
  return { width: Math.max(1, width), height: Math.max(1, height) };
}
