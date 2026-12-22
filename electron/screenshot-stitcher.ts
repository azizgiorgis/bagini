export const MAX_STITCH_PIXELS = 80_000_000;
export const MAX_DOCUMENT_CSS_PIXELS = 120_000_000;

export type CaptureRect = {
  x: number;
  y: number;
  width: number;
  height: number;
};

export type DocumentMetrics = {
  viewportWidth: number;
  viewportHeight: number;
  docWidth: number;
  docHeight: number;
  scrollX: number;
  scrollY: number;
  dpr: number;
};

export type CaptureSlicePlan = {
  docX: number;
  docY: number;
  docWidth: number;
  docHeight: number;
  scrollX: number;
  scrollY: number;
  rowIndex: number;
  colIndex: number;
  isFirstRow: boolean;
  isLastRow: boolean;
};

export type CapturedBitmapSlice = {
  docX: number;
  docY: number;
  docWidth: number;
  docHeight: number;
  actualScrollX: number;
  actualScrollY: number;
  bitmap: Buffer;
  bitmapWidth: number;
  bitmapHeight: number;
};

export type StitchedBitmapResult = {
  bitmap: Buffer;
  width: number;
  height: number;
  scaleX: number;
  scaleY: number;
};

export function clampCaptureRect(rect: CaptureRect, docWidth: number, docHeight: number): CaptureRect {
  const maxW = Math.max(0, Math.floor(docWidth));
  const maxH = Math.max(0, Math.floor(docHeight));
  const rawX = Number.isFinite(rect.x) ? Math.floor(rect.x) : 0;
  const rawY = Number.isFinite(rect.y) ? Math.floor(rect.y) : 0;
  const rawRight = Number.isFinite(rect.width) ? Math.round(rawX + rect.width) : rawX;
  const rawBottom = Number.isFinite(rect.height) ? Math.round(rawY + rect.height) : rawY;

  const x = Math.max(0, Math.min(maxW, rawX));
  const y = Math.max(0, Math.min(maxH, rawY));
  const right = Math.max(x, Math.min(maxW, rawRight));
  const bottom = Math.max(y, Math.min(maxH, rawBottom));
  const width = right - x;
  const height = bottom - y;

  if (width < 1 || height < 1) {
    throw new Error('Lütfen daha büyük bir alan seçin.');
  }
  return { x, y, width, height };
}

export function planCaptureSlices(
  target: CaptureRect,
  metrics: Pick<DocumentMetrics, 'viewportWidth' | 'viewportHeight' | 'docWidth' | 'docHeight'>,
): CaptureSlicePlan[] {
  const viewportWidth = Math.max(1, Math.floor(metrics.viewportWidth));
  const viewportHeight = Math.max(1, Math.floor(metrics.viewportHeight));
  const docWidth = Math.max(viewportWidth, Math.ceil(metrics.docWidth));
  const docHeight = Math.max(viewportHeight, Math.ceil(metrics.docHeight));
  const clamped = clampCaptureRect(target, docWidth, docHeight);

  if (clamped.width * clamped.height > MAX_DOCUMENT_CSS_PIXELS) {
    throw new Error('Sayfa görüntüsü çok büyük. Önce sayfayı kısaltıp yeniden deneyin.');
  }

  const maxScrollX = Math.max(0, docWidth - viewportWidth);
  const maxScrollY = Math.max(0, docHeight - viewportHeight);
  const endX = clamped.x + clamped.width;
  const endY = clamped.y + clamped.height;

  const rowStarts: number[] = [];
  for (let y = clamped.y; y < endY; y += viewportHeight) rowStarts.push(y);
  const colStarts: number[] = [];
  for (let x = clamped.x; x < endX; x += viewportWidth) colStarts.push(x);

  const slices: CaptureSlicePlan[] = [];
  for (let rowIndex = 0; rowIndex < rowStarts.length; rowIndex += 1) {
    const docY = rowStarts[rowIndex];
    const docHeight = Math.min(viewportHeight, endY - docY);
    const scrollY = Math.max(0, Math.min(docY, maxScrollY));
    const isFirstRow = rowIndex === 0;
    const isLastRow = rowIndex === rowStarts.length - 1;

    for (let colIndex = 0; colIndex < colStarts.length; colIndex += 1) {
      const docX = colStarts[colIndex];
      const docWidth = Math.min(viewportWidth, endX - docX);
      const scrollX = Math.max(0, Math.min(docX, maxScrollX));

      slices.push({
        docX,
        docY,
        docWidth,
        docHeight,
        scrollX,
        scrollY,
        rowIndex,
        colIndex,
        isFirstRow,
        isLastRow,
      });
    }
  }
  return slices;
}

export function stitchBitmapSlices(
  target: CaptureRect,
  viewport: { viewportWidth: number; viewportHeight: number },
  slices: CapturedBitmapSlice[],
  maxPixels = MAX_STITCH_PIXELS,
): StitchedBitmapResult {
  if (!slices.length) {
    throw new Error('Ekran görüntüsü dilimi oluşturulamadı.');
  }
  const viewportWidth = Math.max(1, viewport.viewportWidth);
  const viewportHeight = Math.max(1, viewport.viewportHeight);
  const first = slices[0];
  const scaleX = first.bitmapWidth / viewportWidth;
  const scaleY = first.bitmapHeight / viewportHeight;
  if (!Number.isFinite(scaleX) || !Number.isFinite(scaleY) || scaleX <= 0 || scaleY <= 0) {
    throw new Error('Ekran görüntüsü ölçeği hesaplanamadı.');
  }

  const outWidth = Math.max(1, Math.round(target.width * scaleX));
  const outHeight = Math.max(1, Math.round(target.height * scaleY));
  if (outWidth * outHeight > maxPixels) {
    throw new Error('Sayfa görüntüsü çok büyük. Önce sayfayı kısaltıp yeniden deneyin.');
  }

  const out = Buffer.alloc(outWidth * outHeight * 4);
  for (const slice of slices) {
    if (slice.bitmapWidth < 1 || slice.bitmapHeight < 1) continue;
    if (slice.bitmap.length < slice.bitmapWidth * slice.bitmapHeight * 4) {
      throw new Error('Ekran görüntüsü dilimi bozuk veya eksik.');
    }
    const srcX = Math.max(0, Math.round((slice.docX - slice.actualScrollX) * scaleX));
    const srcY = Math.max(0, Math.round((slice.docY - slice.actualScrollY) * scaleY));
    const dstX = Math.max(0, Math.round((slice.docX - target.x) * scaleX));
    const dstY = Math.max(0, Math.round((slice.docY - target.y) * scaleY));
    const copyW = Math.min(Math.round(slice.docWidth * scaleX), slice.bitmapWidth - srcX, outWidth - dstX);
    const copyH = Math.min(Math.round(slice.docHeight * scaleY), slice.bitmapHeight - srcY, outHeight - dstY);
    if (copyW <= 0 || copyH <= 0) continue;

    const rowBytes = copyW * 4;
    const srcStride = slice.bitmapWidth * 4;
    const dstStride = outWidth * 4;
    for (let row = 0; row < copyH; row += 1) {
      const srcStart = (srcY + row) * srcStride + srcX * 4;
      const dstStart = (dstY + row) * dstStride + dstX * 4;
      slice.bitmap.copy(out, dstStart, srcStart, srcStart + rowBytes);
    }
  }

  return { bitmap: out, width: outWidth, height: outHeight, scaleX, scaleY };
}

export function buildReadDocumentMetricsScript(): string {
  return `(() => {
    const doc = document.documentElement;
    const body = document.body;
    const viewportWidth = Math.max(1, window.innerWidth || doc?.clientWidth || 1);
    const viewportHeight = Math.max(1, window.innerHeight || doc?.clientHeight || 1);
    const docWidth = Math.max(
      viewportWidth,
      doc?.scrollWidth || 0,
      doc?.offsetWidth || 0,
      doc?.clientWidth || 0,
      body?.scrollWidth || 0,
      body?.offsetWidth || 0,
      body?.clientWidth || 0,
    );
    const docHeight = Math.max(
      viewportHeight,
      doc?.scrollHeight || 0,
      doc?.offsetHeight || 0,
      doc?.clientHeight || 0,
      body?.scrollHeight || 0,
      body?.offsetHeight || 0,
      body?.clientHeight || 0,
    );
    return {
      viewportWidth,
      viewportHeight,
      docWidth,
      docHeight,
      scrollX: window.scrollX || doc?.scrollLeft || 0,
      scrollY: window.scrollY || doc?.scrollTop || 0,
      dpr: Number(window.devicePixelRatio) > 0 ? Number(window.devicePixelRatio) : 1,
    };
  })()`;
}

export function buildCaptureSessionScripts(token: string) {
  const keyExpr = `Symbol.for(${JSON.stringify(token)})`;
  const init = `(() => {
    const key = ${keyExpr};
    const doc = document.documentElement;
    const viewportHeight = Math.max(1, window.innerHeight || doc?.clientHeight || 1);
    const tracked = [];
    const nodes = document.querySelectorAll('*');
    for (const el of nodes) {
      if (!(el instanceof HTMLElement)) continue;
      const style = getComputedStyle(el);
      if (style.position !== 'fixed' && style.position !== 'sticky') continue;
      if (style.display === 'none' || style.visibility === 'hidden') continue;
      const rect = el.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) continue;
      const isBottomFixed = style.position === 'fixed' && rect.top >= viewportHeight / 2 && rect.bottom >= viewportHeight - 160;
      tracked.push({
        el,
        position: style.position,
        origVis: el.style.getPropertyValue('visibility'),
        origPriority: el.style.getPropertyPriority('visibility'),
        isBottomFixed,
      });
    }
    window[key] = {
      origScrollX: window.scrollX || doc?.scrollLeft || 0,
      origScrollY: window.scrollY || doc?.scrollTop || 0,
      tracked,
    };
    return { trackedCount: tracked.length };
  })()`;

  const prepareSlice = (
    scrollX: number,
    scrollY: number,
    options: { isFirstSlice: boolean; isLastRow: boolean; fullPage: boolean },
  ) => `(async () => {
    const key = ${keyExpr};
    const state = window[key];
    window.scrollTo({ left: ${Math.round(scrollX)}, top: ${Math.round(scrollY)}, behavior: 'instant' });
    if (state && Array.isArray(state.tracked)) {
      const isFirstSlice = ${options.isFirstSlice ? 'true' : 'false'};
      const isLastRow = ${options.isLastRow ? 'true' : 'false'};
      const fullPage = ${options.fullPage ? 'true' : 'false'};
      for (const entry of state.tracked) {
        const { el, position, origVis, origPriority, isBottomFixed } = entry;
        if (!el || !el.isConnected) continue;
        let hide = false;
        if (position === 'fixed') {
          if (isFirstSlice) {
            hide = fullPage && !isLastRow && isBottomFixed;
          } else {
            hide = isBottomFixed ? !(fullPage && isLastRow) : true;
          }
        } else if (position === 'sticky') {
          hide = !isFirstSlice;
        }
        if (hide) {
          el.style.setProperty('visibility', 'hidden', 'important');
        } else if (origVis) {
          el.style.setProperty('visibility', origVis, origPriority || '');
        } else {
          el.style.removeProperty('visibility');
        }
      }
    }
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    const doc = document.documentElement;
    return {
      actualScrollX: window.scrollX || doc?.scrollLeft || 0,
      actualScrollY: window.scrollY || doc?.scrollTop || 0,
    };
  })()`;

  const restore = `(() => {
    const key = ${keyExpr};
    const state = window[key];
    if (!state) return false;
    if (Array.isArray(state.tracked)) {
      for (const entry of state.tracked) {
        const { el, origVis, origPriority } = entry;
        if (!el || !el.isConnected) continue;
        if (origVis) {
          el.style.setProperty('visibility', origVis, origPriority || '');
        } else {
          el.style.removeProperty('visibility');
        }
      }
    }
    window.scrollTo({ left: state.origScrollX || 0, top: state.origScrollY || 0, behavior: 'instant' });
    delete window[key];
    return true;
  })()`;

  return { init, prepareSlice, restore };
}
