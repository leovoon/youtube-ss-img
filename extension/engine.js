// ============================================================================
// Shared image engine for the revamped "YouTube Capture + LineStack + Collage"
// project. This ports the distilled LineStack tool-section logic (from
// ailogocreator.io/line-stack) to plain Canvas so it runs in a normal page and
// later inside an MV3 Chrome extension (OffscreenCanvas in a worker).
//
// -- Distilled LineStack model --------------------------------------------
// Config defaults observed in the shipped bundle:
//   outputWidth: 720 | 1080          (canvas width; everything scales to it)
//
//   backgroundColor: "#FFFFFF"
//   bottomKeepRatio: 0.2             ("subtitle crop" slider, 0..1)
//   watermarkText: ""
//   jpgQuality: 0.9
//   MAX_IMAGES: 30
//   MAX_PAGE_HEIGHT: {720: 18000, 1080: 12000}  (split into multiple images)
//
// Per-image sizing:
//   scale = outputWidth / naturalWidth
//   keyframe -> keep full height
//   subtitle -> keep only bottom band: keptHeight = round(naturalHeight * ratio)
//   drawHeight = round(keptHeight * scale)
//
// Render: stack images top-to-bottom on a white canvas. Subtitle images are
// source-cropped to their bottom band (sy = h*(1-ratio), sh = h*ratio) so the
// output becomes: full keyframe(s) + a continuous ribbon of subtitle lines.
// ============================================================================
// The pure layout math (pagination, crop, sizes, cover-fit, collage cells) is
// the Lean-compiled LineStack engine (extension/lean-core.js, proofs in
// lean/LineStack/Proofs/Engine.lean); this file decodes and draws around it.

import {
  MAX_PAGE_HEIGHT,
  maxPageHeight,
  paginate,
  lineStackCrop,
  lineStackItemHeight,
  coverRect,
  collageLayout,
} from './lean-core.js';

export const LINESTACK_DEFAULTS = {
  outputWidth: 1080,
  enableKeyframeGap: false,

  backgroundColor: "#FFFFFF",
  bottomKeepRatio: 0.2,
  watermarkText: "",
  jpgQuality: 0.9,
};

export const MAX_IMAGES = 30;
export { MAX_PAGE_HEIGHT };

// Load a File/Blob/HTMLImageElement into an ImageBitmap-like source.
const _bitmapCache = new Map(); // source (string) -> decoded bitmap/image

async function loadBitmap(source) {
  // Cache by stable string sources (data URLs / object URLs) so repeated
  // renders during interactive editing don't re-decode every image.
  if (typeof source === "string" && _bitmapCache.has(source)) {
    return _bitmapCache.get(source);
  }
  let result;
  if (typeof createImageBitmap === "function" && (source instanceof Blob)) {
    result = await createImageBitmap(source);
  } else if (source instanceof HTMLImageElement) {
    result = source;
  } else {
    result = await new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = reject;
      img.src = typeof source === "string" ? source : URL.createObjectURL(source);
    });
  }
  if (typeof source === "string") {
    _bitmapCache.set(source, result);
    // Bound the cache so long sessions don't grow without limit.
    if (_bitmapCache.size > 240) {
      const firstKey = _bitmapCache.keys().next().value;
      _bitmapCache.delete(firstKey);
    }
  }
  return result;
}

/** Drop cached decodes (call when frames are cleared). */
export function clearBitmapCache() {
  _bitmapCache.clear();
}

function bitmapSize(b) {
  return { w: b.width || b.naturalWidth, h: b.height || b.naturalHeight };
}

function makeCanvas(w, h) {
  if (typeof OffscreenCanvas !== "undefined") return new OffscreenCanvas(w, h);
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  return c;
}

function drawWatermark(ctx, text, w, h) {
  if (!text) return;
  const fs = Math.round(w * 0.025);
  const pad = Math.round(w * 0.02);
  ctx.font = `${fs}px Arial, sans-serif`;
  ctx.textAlign = "right";
  ctx.textBaseline = "bottom";
  ctx.fillStyle = "rgba(0,0,0,0.5)";
  ctx.fillText(text, w - pad + 1, h - pad + 1);
  ctx.fillStyle = "rgba(255,255,255,0.8)";
  ctx.fillText(text, w - pad, h - pad);
}

async function canvasToBlob(canvas, type, quality) {
  if (canvas.convertToBlob) return await canvas.convertToBlob({ type, quality });
  return await new Promise((res) => canvas.toBlob(res, type, quality));
}

/**
 * Render a vertical LineStack.
 * @param {Array<{source: Blob|HTMLImageElement|string, isKeyframe?: boolean, cropRatio?: number, cropTop?: number, cropBottom?: number}>} images
 * @param {object} cfg  overrides for LINESTACK_DEFAULTS
 * @param {(cur:number,total:number)=>void} [onProgress]
 * @returns {Promise<Blob[]>} one blob per page
 */
export async function renderLineStack(images, cfg = {}, onProgress = () => {}) {
  const c = { ...LINESTACK_DEFAULTS, ...cfg };
  const maxPage = maxPageHeight(c.outputWidth);

  // Measure
  const measured = [];
  for (let i = 0; i < images.length; i++) {
    onProgress(i + 1, images.length);
    const b = await loadBitmap(images[i].source);
    const { w, h } = bitmapSize(b);
    const isKeyframe = !!images[i].isKeyframe;
    const { cropTop, cropBottom, keptRatio } = lineStackCrop(images[i], c.bottomKeepRatio);
    const drawH = lineStackItemHeight(w, h, isKeyframe, keptRatio, c.outputWidth);
    measured.push({
      bitmap: b, natW: w, natH: h, height: drawH, isKeyframe,
      cropTop, cropBottom, keptRatio,
      captionText: images[i].captionText || '',
      hasBakedCaption: !!images[i].hasBakedCaption,
      captionScale: images[i].captionScale,
    });
  }

  const pages = paginate(measured, maxPage);

  const type = "image/jpeg";
  const blobs = [];
  for (const page of pages) {
    const canvas = makeCanvas(c.outputWidth, page.height);
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = c.backgroundColor || "#FFFFFF";
    ctx.fillRect(0, 0, c.outputWidth, page.height);
    let y = 0;
    for (const it of page.items) {
      if (it.isKeyframe) {
        ctx.drawImage(it.bitmap, 0, 0, it.natW, it.natH, 0, y, c.outputWidth, it.height);
      } else {
        const sy = it.natH * it.cropTop;
        const sh = it.natH * it.keptRatio;
        ctx.drawImage(it.bitmap, 0, sy, it.natW, sh, 0, y, c.outputWidth, it.height);
      }
      if (!it.hasBakedCaption && it.captionText) {
        drawCaptionOverlay(ctx, it.captionText, 0, y, c.outputWidth, it.height, it.captionScale);
      }
      y += it.height;
    }
    drawWatermark(ctx, c.watermarkText, c.outputWidth, page.height);
    blobs.push(await canvasToBlob(canvas, type, c.jpgQuality));
    if (measured.some((m) => m.bitmap.close)) {
      /* closed after all pages below */
    }
  }
  measured.forEach((m) => m.bitmap.close && m.bitmap.close());
  return blobs;
}

// ============================================================================
// Collage maker -- grid / mosaic layouts that reuse the same measured sources.
// ============================================================================

export const COLLAGE_DEFAULTS = {
  layout: "grid", // "grid" | "masonry" | "strip"
  columns: 2,
  cellAspect: 16 / 9, // used by "grid"
  outputWidth: 1080,
  gap: 8,
  backgroundColor: "#111111",
  cornerRadius: 0,
  jpgQuality: 0.92,
  watermarkText: "",
};

function roundRect(ctx, x, y, w, h, r) {
  if (!r) return ctx.rect(x, y, w, h);
  const rr = Math.min(r, w / 2, h / 2);
  ctx.moveTo(x + rr, y);
  ctx.arcTo(x + w, y, x + w, y + h, rr);
  ctx.arcTo(x + w, y + h, x, y + h, rr);
  ctx.arcTo(x, y + h, x, y, rr);
  ctx.arcTo(x, y, x + w, y, rr);
  ctx.closePath();
}

// cover-fit source into cell, with an optional per-image view transform
// (see coverRect in lean-core.js, lean/LineStack/Engine.lean).
function drawCover(ctx, b, natW, natH, x, y, w, h, r, view) {
  ctx.save();
  ctx.beginPath();
  roundRect(ctx, x, y, w, h, r);
  ctx.clip();
  const draw = coverRect(natW, natH, x, y, w, h, view);
  ctx.drawImage(b, draw.x, draw.y, draw.w, draw.h);
  ctx.restore();
}

// Wrap a single string into lines that fit within maxWidth, using the current
// ctx font. Word-wraps on whitespace; long words are broken greedily.
function wrapTextToWidth(ctx, text, maxWidth) {
  const words = String(text).split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  const lines = [];
  let cur = words[0];
  for (let i = 1; i < words.length; i++) {
    const test = `${cur} ${words[i]}`;
    if (ctx.measureText(test).width <= maxWidth) {
      cur = test;
    } else {
      lines.push(cur);
      cur = words[i];
    }
  }
  lines.push(cur);
  return lines;
}

// Draw an editable caption overlay for frames whose caption is NOT baked into
// the pixels (uploads + caption-less captures). Renders a semi-transparent
// band at the bottom of the given rect with wrapped, centered white text.
// Used by both LineStack and collage exports so caption placement is consistent.
function drawCaptionOverlay(ctx, text, x, y, w, h, scale = 1) {
  if (!text) return;
  const s = Math.max(0.4, Math.min(2.5, scale));
  const padH = Math.round(w * 0.04);
  const bandH = Math.round(h * 0.26 * s);
  const fs = Math.round(bandH * 0.42);
  if (fs < 8) return; // too small to render legibly
  ctx.save();
  ctx.font = `600 ${fs}px "YouTube Noto", Roboto, Arial, sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const maxTextWidth = Math.max(1, w - padH * 2);
  const lines = wrapTextToWidth(ctx, text, maxTextWidth);
  const lineHeight = fs * 1.25;
  const blockH = Math.min(bandH, lines.length * lineHeight + padH);
  const bandY = y + h - blockH;
  // Soft dark band so text reads over any imagery.
  ctx.fillStyle = 'rgba(8, 8, 8, 0.62)';
  ctx.fillRect(x, bandY, w, blockH);
  let ty = bandY + (blockH - lines.length * lineHeight) / 2 + lineHeight / 2;
  ctx.fillStyle = '#ffffff';
  for (const ln of lines) {
    ctx.fillText(ln, x + w / 2, ty, maxTextWidth);
    ty += lineHeight;
  }
  ctx.restore();
}

/**
 * Render a collage from images. By default returns a Blob. If cfg.returnLayout
 * is true, returns { blob, layout, width, height } for preview hit-testing.
 * @param {Array<{source: Blob|HTMLImageElement|string, view?: {zoom:number,offsetX:number,offsetY:number}, block?: {colSpan:number,heightScale:number}}>} images
 */
export async function renderCollage(images, cfg = {}, onProgress = () => {}) {
  const c = { ...COLLAGE_DEFAULTS, ...cfg };
  const measured = [];
  for (let i = 0; i < images.length; i++) {
    onProgress(i + 1, images.length);
    const b = await loadBitmap(images[i].source);
    const { w, h } = bitmapSize(b);
    measured.push({ bitmap: b, natW: w, natH: h, view: images[i].view || null, block: images[i].block || null, index: i, captionText: images[i].captionText || '', hasBakedCaption: !!images[i].hasBakedCaption, captionScale: images[i].captionScale });
  }
  if (measured.length === 0) return null;

  const W = c.outputWidth;
  const { cells, height: canvasH } = collageLayout(measured, c);
  const layout = cells.map((cell, i) => ({ m: measured[i], ...cell }));

  const canvas = makeCanvas(W, Math.round(canvasH));
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = c.backgroundColor;
  ctx.fillRect(0, 0, W, canvasH);
  for (const cell of layout) {
    drawCover(ctx, cell.m.bitmap, cell.m.natW, cell.m.natH, cell.x, cell.y, cell.w, cell.h, c.cornerRadius, cell.m.view);
    if (!cell.m.hasBakedCaption && cell.m.captionText) {
      drawCaptionOverlay(ctx, cell.m.captionText, cell.x, cell.y, cell.w, cell.h, cell.m.captionScale);
    }
  }
  drawWatermark(ctx, c.watermarkText, W, canvasH);
  measured.forEach((m) => m.bitmap.close && m.bitmap.close());
  const blob = await canvasToBlob(canvas, "image/jpeg", c.jpgQuality);
  if (!c.returnLayout) return blob;
  const outLayout = layout.map((cell) => ({
    index: cell.m.index,
    x: cell.x,
    y: cell.y,
    w: cell.w,
    h: cell.h,
  }));
  return { blob, layout: outLayout, width: W, height: Math.round(canvasH) };
}
