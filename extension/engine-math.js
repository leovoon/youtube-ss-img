// Pure layout math of extension/engine.js (no Canvas, no DOM, no chrome.*):
// LineStack pagination and per-image crop/size, collage cell layout, and the
// cover-fit rect. engine.js does the decoding and drawing around these.
// Ported to Lean in lean/LineStack/Engine.lean (proofs in
// lean/LineStack/Proofs/Engine.lean); lean/test/engine-differential.mjs
// checks the built Lean artifact against this module.

export const MAX_PAGE_HEIGHT = { 720: 18000, 1080: 12000 };

/** Page height limit for an output width (720's limit for unknown widths). */
export function maxPageHeight(outputWidth) {
  return MAX_PAGE_HEIGHT[outputWidth] || MAX_PAGE_HEIGHT[720];
}

/**
 * Split a flat list of measured items into pages under maxHeight. A new page
 * starts when adding an item would exceed maxHeight (a single item taller
 * than maxHeight gets a page of its own).
 * @template {{height:number}} T
 * @param {T[]} items
 * @param {number} maxHeight
 * @returns {Array<{items: T[], height: number}>}
 */
export function paginate(items, maxHeight) {
  const pages = [];
  let cur = [];
  let curH = 0;
  for (const it of items) {
    if (cur.length > 0 && curH + it.height > maxHeight) {
      pages.push({ items: cur, height: curH });
      cur = [];
      curH = 0;
    }
    curH += it.height;
    cur.push(it);
  }
  if (cur.length > 0) pages.push({ items: cur, height: curH });
  return pages;
}

/**
 * Crop of one LineStack image. Two-direction crop: cropTop removes from the
 * top, cropBottom from the bottom. Legacy cropRatio (single value) maps to
 * cropTop = 1 - ratio, cropBottom = 0. keptRatio (the source band height,
 * starting at cropTop) is at least 5% of the frame; it is computed from the
 * unclamped crops, before cropTop/cropBottom are clamped.
 * @param {{cropTop?: number, cropBottom?: number, cropRatio?: number}} image
 * @param {number} bottomKeepRatio  default kept bottom band
 * @returns {{cropTop: number, cropBottom: number, keptRatio: number}}
 */
export function lineStackCrop(image, bottomKeepRatio) {
  let cropTop, cropBottom;
  if (typeof image.cropTop === 'number' || typeof image.cropBottom === 'number') {
    cropTop = typeof image.cropTop === 'number' ? image.cropTop : (1 - bottomKeepRatio);
    cropBottom = typeof image.cropBottom === 'number' ? image.cropBottom : 0;
  } else if (typeof image.cropRatio === 'number') {
    cropTop = 1 - image.cropRatio;
    cropBottom = 0;
  } else {
    cropTop = 1 - bottomKeepRatio;
    cropBottom = 0;
  }
  // Clamp so the kept region is at least 5% of the frame
  const keptRatio = Math.max(0.05, 1 - cropTop - cropBottom);
  cropTop = Math.max(0, Math.min(1 - 0.05, cropTop));
  cropBottom = Math.max(0, Math.min(1 - cropTop - 0.05, cropBottom));
  return { cropTop, cropBottom, keptRatio };
}

/**
 * Drawn height of one LineStack image scaled to outputWidth: keyframes keep
 * the full height, others the band round(natH * keptRatio).
 */
export function lineStackItemHeight(natW, natH, isKeyframe, keptRatio, outputWidth) {
  const scale = outputWidth / natW;
  const keptH = isKeyframe ? natH : Math.round(natH * keptRatio);
  return Math.round(keptH * scale);
}

export function clampNum(v, min, max) {
  return Math.min(max, Math.max(min, Number.isFinite(v) ? v : 0));
}

/**
 * Destination rect that cover-fits a natW x natH source into the cell
 * (x, y, w, h), with an optional per-image view transform.
 * view = { zoom >= 1, offsetX in -1..1, offsetY in -1..1 } where the offsets
 * pan the image within the extra (overflow) space the cover-fit produces.
 * @returns {{x: number, y: number, w: number, h: number}}
 */
export function coverRect(natW, natH, x, y, w, h, view) {
  const zoom = Math.max(1, view?.zoom || 1);
  const scale = Math.max(w / natW, h / natH) * zoom;
  const dw = natW * scale;
  const dh = natH * scale;
  // Free room to pan (>= 0). offset -1 pins to left/top, +1 to right/bottom.
  const slackX = Math.max(0, dw - w);
  const slackY = Math.max(0, dh - h);
  const ox = clampNum(view?.offsetX ?? 0, -1, 1);
  const oy = clampNum(view?.offsetY ?? 0, -1, 1);
  const drawX = x + (w - dw) / 2 + (ox * slackX) / 2;
  const drawY = y + (h - dh) / 2 + (oy * slackY) / 2;
  return { x: drawX, y: drawY, w: dw, h: dh };
}

/**
 * Collage cell rects (one per item, in order) and the unrounded canvas height.
 * @param {Array<{natW: number, natH: number, block?: {colSpan?: number, heightScale?: number} | null}>} items
 * @param {{layout: string, columns: number, cellAspect: number, outputWidth: number, gap: number}} c
 * @returns {{cells: Array<{x: number, y: number, w: number, h: number}>, height: number}}
 */
export function collageLayout(items, c) {
  const cols = Math.max(1, c.columns);
  const W = c.outputWidth;
  const gap = c.gap;
  const cellW = (W - gap * (cols + 1)) / cols;

  if (c.layout === "masonry") {
    // Flexible mosaic: each block can span multiple columns (block.colSpan) and
    // scale its height (block.heightScale). Blocks are greedily packed into the
    // position that keeps columns as level as possible.
    const colBottoms = new Array(cols).fill(gap);
    const cells = items.map((m) => {
      const span = Math.max(1, Math.min(cols, Math.round(m.block?.colSpan || 1)));
      const hScale = Math.max(0.35, Math.min(3, m.block?.heightScale || 1));
      // Choose the start column (0..cols-span) with the lowest max bottom.
      let best = 0;
      let bestTop = Infinity;
      for (let s = 0; s <= cols - span; s++) {
        let top = 0;
        for (let k = 0; k < span; k++) top = Math.max(top, colBottoms[s + k]);
        if (top < bestTop - 0.5) { bestTop = top; best = s; }
      }
      const w = span * cellW + (span - 1) * gap;
      const x = gap + best * (cellW + gap);
      const y = bestTop;
      // Base height follows the image aspect at this width, then user scale.
      const baseH = (w * m.natH) / m.natW;
      const h = baseH * hScale;
      for (let k = 0; k < span; k++) colBottoms[best + k] = y + h + gap;
      return { x, y, w, h };
    });
    return { cells, height: Math.max(...colBottoms) };
  }
  if (c.layout === "strip") {
    // single vertical column, cover-fit to a fixed aspect
    const cellH = cellW / c.cellAspect;
    const cells = items.map((m, i) => ({
      x: gap,
      y: gap + i * (cellH + gap),
      w: W - gap * 2,
      h: cellH,
    }));
    return { cells, height: gap + items.length * (cellH + gap) };
  }
  // uniform grid, cover-fit to cellAspect
  const cellH = cellW / c.cellAspect;
  const rows = Math.ceil(items.length / cols);
  const cells = items.map((m, i) => {
    const r = Math.floor(i / cols);
    const col = i % cols;
    return {
      x: gap + col * (cellW + gap),
      y: gap + r * (cellH + gap),
      w: cellW,
      h: cellH,
    };
  });
  return { cells, height: gap + rows * (cellH + gap) };
}
