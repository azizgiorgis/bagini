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
// top-left corner) into integer screen coordinates for a panel window. The panel's
// right edge is aligned to anchor.left + anchor.width and its top edge sits 4px
// below anchor.bottom, clamped inside the display work area.
export function panelAnchorPosition(input: {
  mainBounds: { x: number; y: number };
  workArea: PanelWorkArea;
  anchor: PanelAnchor;
  panelWidth: number;
  panelHeight: number;
}): { x: number; y: number } {
  const { mainBounds, workArea, anchor, panelWidth, panelHeight } = input;
  return {
    x: Math.round(clamp(
      mainBounds.x + anchor.left + anchor.width - panelWidth,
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
}): { x: number; y: number; width: number; height: number } {
  const { guide, workArea, edge } = input;
  const place = guide.place;
  const width = Math.max(1, Math.min(Math.round(input.width), workArea.width));
  const height = Math.max(1, Math.min(Math.round(input.height), workArea.height));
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
