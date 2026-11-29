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

export const STYLE_PRESETS = {
  seamless: {
    backgroundColor: "#FFFFFF",
    margin: 0,
    frameGap: 0,
    borderRadius: 0,
    frameBorderColor: null,
    inkColor: "#111111",
    mutedColor: "#666666",
    fontFamily: "system",
  },
  darkroom: {
    backgroundColor: "#111315",
    margin: 28,
    frameGap: 6,
    borderRadius: 6,
    frameBorderColor: "rgba(255,255,255,0.08)",
    inkColor: "#F3F4F6",
    mutedColor: "#9CA3AF",
    fontFamily: "sans",
  },
  paper: {
    backgroundColor: "#F4F1E9",
    margin: 32,
    frameGap: 8,
    borderRadius: 4,
    frameBorderColor: "#D5D4C7",
    inkColor: "#28342C",
    mutedColor: "#565D50",
    fontFamily: "serif",
  },
  filmstrip: {
    backgroundColor: "#0B0C0D",
    margin: 24,
    frameGap: 14,
    borderRadius: 2,
    frameBorderColor: "rgba(255,255,255,0.14)",
    inkColor: "#E5E7EB",
    mutedColor: "#9CA3AF",
    fontFamily: "mono",
  },
};

export const LINESTACK_DEFAULTS = {
  outputWidth: 1080,
  enableKeyframeGap: false,

  preset: "seamless",
  backgroundColor: "#FFFFFF",
  inkColor: "#111111",
  mutedColor: "#666666",
  margin: 0,
  frameGap: 0,
  borderRadius: 0,
  frameBorderColor: null,
  bottomKeepRatio: 0.2,
  header: null,
  footer: null,
  watermarkText: "",
  watermarkPosition: "bottom-right",
  watermarkOpacity: 0.8,
  jpgQuality: 0.9,
  format: "image/jpeg",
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

export function formatTimestamp(seconds) {
  if (typeof seconds !== "number" || !Number.isFinite(seconds) || seconds < 0) return "";
  const total = Math.floor(seconds);
  const s = String(total % 60).padStart(2, "0");
  const m = Math.floor(total / 60) % 60;
  const h = Math.floor(total / 3600);
  return h ? `${h}:${String(m).padStart(2, "0")}:${s}` : `${String(m).padStart(2, "0")}:${s}`;
}

export function formatTimestampRange(items) {
  const times = (items || [])
    .map((it) => it?.time)
    .filter((t) => typeof t === "number" && Number.isFinite(t) && t >= 0);
  if (!times.length) return "";
  const minT = Math.min(...times);
  const maxT = Math.max(...times);
  const a = formatTimestamp(minT);
  const b = formatTimestamp(maxT);
  return a === b ? a : `${a} – ${b}`;
}

function resolveStyleConfig(defaults, cfg) {
  const presetKey = cfg.preset && STYLE_PRESETS[cfg.preset] ? cfg.preset : "seamless";
  const preset = STYLE_PRESETS[presetKey];
  return {
    ...defaults,
    ...preset,
    ...cfg,
    preset: presetKey,
    margin: Math.max(0, Math.min(64, Number(cfg.margin ?? preset.margin) || 0)),
    frameGap: Math.max(0, Math.min(24, Number(cfg.frameGap ?? preset.frameGap) || 0)),
    borderRadius: Math.max(0, Math.min(20, Number(cfg.borderRadius ?? preset.borderRadius) || 0)),
    watermarkOpacity: Math.max(0.2, Math.min(1, Number(cfg.watermarkOpacity ?? 0.8) || 0.8)),
  };
}

function drawWatermark(ctx, text, w, h, cfg = {}) {
  if (!text) return;
  const pos = cfg.watermarkPosition || "bottom-right";
  const opacity = Math.max(0.2, Math.min(1, Number(cfg.watermarkOpacity ?? 0.8) || 0.8));
  const fs = Math.round(w * 0.025);
  const pad = Math.round(w * 0.02);
  ctx.save();
  ctx.font = `${fs}px Arial, sans-serif`;
  ctx.textBaseline = "bottom";
  ctx.globalAlpha = opacity;
  const isLeft = pos === "bottom-left";
  ctx.textAlign = isLeft ? "left" : "right";
  const tx = isLeft ? pad : w - pad;
  ctx.fillStyle = "rgba(0,0,0,0.5)";
  ctx.fillText(text, tx + 1, h - pad + 1);
  ctx.fillStyle = "rgba(255,255,255,0.9)";
  ctx.fillText(text, tx, h - pad);
  ctx.restore();
}

function wrapTitleLines(ctx, text, maxWidth, maxLines = 2) {
  const lines = wrapTextToWidth(ctx, text, maxWidth);
  if (lines.length <= maxLines) return lines;
  const trimmed = lines.slice(0, maxLines);
  let last = trimmed[maxLines - 1];
  while (last.length > 3 && ctx.measureText(`${last}…`).width > maxWidth) {
    last = last.slice(0, -1).trimEnd();
  }
  trimmed[maxLines - 1] = `${last}…`;
  return trimmed;
}

function measureHeaderHeight(cfg, innerWidth) {
  const h = cfg.header;
  if (!h || !h.enabled) return 0;
  const hasTitle = Boolean(String(h.title || "").trim());
  const hasSub = Boolean(String(h.subtitle || "").trim());
  if (!hasTitle && !hasSub) return 0;
  const titleFs = Math.round(innerWidth * 0.028);
  const subFs = Math.round(innerWidth * 0.017);
  let total = Math.round(innerWidth * 0.016);
  if (hasTitle) total += titleFs * 2.2;
  if (hasSub) total += subFs * 1.6;
  return Math.round(total);
}

function drawHeaderBlock(ctx, cfg, x, y, innerWidth) {
  const h = cfg.header;
  if (!h || !h.enabled) return 0;
  const title = String(h.title || "").trim();
  const subtitle = String(h.subtitle || "").trim();
  if (!title && !subtitle) return 0;

  ctx.save();
  const titleFs = Math.round(innerWidth * 0.028);
  const subFs = Math.round(innerWidth * 0.017);
  const fontFace = cfg.fontFamily === "serif"
    ? 'Georgia, "Times New Roman", serif'
    : cfg.fontFamily === "mono"
      ? 'ui-monospace, SFMono-Regular, Menlo, monospace'
      : '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';

  let curY = y;
  if (title) {
    ctx.font = `700 ${titleFs}px ${fontFace}`;
    ctx.fillStyle = cfg.inkColor || "#111111";
    ctx.textAlign = "left";
    ctx.textBaseline = "top";
    const lines = wrapTitleLines(ctx, title, innerWidth, 2);
    for (const line of lines) {
      ctx.fillText(line, x, curY, innerWidth);
      curY += Math.round(titleFs * 1.25);
    }
  }
  if (subtitle) {
    curY += Math.round(subFs * 0.25);
    ctx.font = `500 ${subFs}px ${fontFace}`;
    ctx.fillStyle = cfg.mutedColor || "#666666";
    ctx.textAlign = "left";
    ctx.textBaseline = "top";
    ctx.fillText(subtitle, x, curY, innerWidth);
    curY += Math.round(subFs * 1.4);
  }
  curY += Math.round(innerWidth * 0.014);
  ctx.restore();
  return curY - y;
}

function measureFooterHeight(cfg, innerWidth) {
  const f = cfg.footer;
  const inlineWm = cfg.watermarkPosition === "footer-inline" && Boolean(cfg.watermarkText);
  if ((!f || !f.enabled) && !inlineWm) return 0;
  return Math.round(innerWidth * 0.042);
}

function drawFooterBlock(ctx, cfg, x, y, innerWidth, footerH) {
  if (!footerH) return;
  const f = cfg.footer || {};
  const leftText = String(f.text || "").trim();
  const inlineWm = cfg.watermarkPosition === "footer-inline" ? String(cfg.watermarkText || "").trim() : "";
  if (!leftText && !inlineWm) return;
  ctx.save();
  const fs = Math.round(innerWidth * 0.016);
  ctx.font = `500 ${fs}px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif`;
  ctx.fillStyle = cfg.mutedColor || "#666666";
  ctx.textBaseline = "middle";
  const midY = y + footerH / 2 + Math.round(fs * 0.2);
  if (leftText) {
    ctx.textAlign = "left";
    ctx.fillText(leftText, x, midY, inlineWm ? innerWidth * 0.65 : innerWidth);
  }
  if (inlineWm) {
    ctx.globalAlpha = cfg.watermarkOpacity ?? 0.8;
    ctx.textAlign = "right";
    ctx.fillText(inlineWm, x + innerWidth, midY, innerWidth * 0.45);
  }
  ctx.restore();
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
  const c = resolveStyleConfig(LINESTACK_DEFAULTS, cfg);
  const innerWidth = Math.max(200, c.outputWidth - c.margin * 2);
  const headerH = measureHeaderHeight(c, innerWidth);
  const footerH = measureFooterHeight(c, innerWidth);
  const maxPage = Math.max(400, maxPageHeight(c.outputWidth) - c.margin * 2 - headerH - footerH);

  // Measure
  const measured = [];
  for (let i = 0; i < images.length; i++) {
    onProgress(i + 1, images.length);
    const imgItem = images[i];
    if (imgItem.isDivider || imgItem.kind === 'divider') {
      const baseH = typeof imgItem.dividerHeight === "number" ? imgItem.dividerHeight : 36;
      const drawH = Math.max(8, Math.round(baseH * (innerWidth / 1080)));
      measured.push({
        isDivider: true,
        dividerStyle: imgItem.dividerStyle || "hairline",
        dividerLabel: imgItem.dividerLabel || "",
        height: drawH,
      });
      continue;
    }
    const b = await loadBitmap(imgItem.source);
    const { w, h } = bitmapSize(b);
    const isKeyframe = !!imgItem.isKeyframe;
    const hasExplicitCrop =
      (typeof imgItem.cropTop === "number" && imgItem.cropTop > 0) ||
      (typeof imgItem.cropBottom === "number" && imgItem.cropBottom > 0) ||
      typeof imgItem.cropRatio === "number";
    const { cropTop, cropBottom, keptRatio } =
      isKeyframe && !hasExplicitCrop
        ? { cropTop: 0, cropBottom: 0, keptRatio: 1 }
        : lineStackCrop(imgItem, c.bottomKeepRatio);
    const drawH = lineStackItemHeight(w, h, isKeyframe && !hasExplicitCrop, keptRatio, innerWidth);
    measured.push({
      bitmap: b, natW: w, natH: h, height: drawH, isKeyframe,
      cropTop, cropBottom, keptRatio,
      captionText: imgItem.captionText || '',
      hasBakedCaption: !!imgItem.hasBakedCaption,
      captionScale: imgItem.captionScale,
    });
  }

  // Account for frameGap between adjacent non-divider items during pagination
  const gapPx = c.frameGap || 0;
  const paginatedInput = measured.map((m, i) => {
    const addGap = gapPx > 0 && i < measured.length - 1 && !m.isDivider ? gapPx : 0;
    return { ...m, itemHeight: m.height, height: m.height + addGap, gapAfter: addGap };
  });

  const pages = paginate(paginatedInput, maxPage);

  const type = c.format || "image/jpeg";
  const quality = typeof c.quality === "number" ? c.quality : c.jpgQuality;
  const blobs = [];
  for (let pIdx = 0; pIdx < pages.length; pIdx++) {
    const page = pages[pIdx];
    const isFirstPage = pIdx === 0;
    const isLastPage = pIdx === pages.length - 1;
    const pageHeaderH = isFirstPage ? headerH : 0;
    const pageFooterH = isLastPage || c.watermarkPosition === "footer-inline" ? footerH : 0;
    const itemsH = page.items.reduce((sum, it, idx) => {
      const g = idx < page.items.length - 1 ? it.gapAfter : 0;
      return sum + it.itemHeight + g;
    }, 0);
    const canvasH = c.margin * 2 + pageHeaderH + itemsH + pageFooterH;

    const canvas = makeCanvas(c.outputWidth, canvasH);
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = c.backgroundColor || "#FFFFFF";
    ctx.fillRect(0, 0, c.outputWidth, canvasH);

    let y = c.margin;
    if (pageHeaderH > 0) {
      drawHeaderBlock(ctx, c, c.margin, y, innerWidth);
      y += pageHeaderH;
    }

    for (let idx = 0; idx < page.items.length; idx++) {
      const it = page.items[idx];
      const itemH = it.itemHeight;
      if (it.isDivider) {
        drawDivider(ctx, it, c.margin, y, innerWidth, itemH, c);
        y += itemH + (idx < page.items.length - 1 ? it.gapAfter : 0);
        continue;
      }

      ctx.save();
      if (c.borderRadius > 0) {
        ctx.beginPath();
        roundRect(ctx, c.margin, y, innerWidth, itemH, c.borderRadius);
        ctx.clip();
      }
      if (it.isKeyframe && it.cropTop === 0 && it.cropBottom === 0) {
        ctx.drawImage(it.bitmap, 0, 0, it.natW, it.natH, c.margin, y, innerWidth, itemH);
      } else {
        const sy = it.natH * it.cropTop;
        const sh = it.natH * it.keptRatio;
        ctx.drawImage(it.bitmap, 0, sy, it.natW, sh, c.margin, y, innerWidth, itemH);
      }
      if (!it.hasBakedCaption && it.captionText) {
        drawCaptionOverlay(ctx, it.captionText, c.margin, y, innerWidth, itemH, it.captionScale);
      }
      ctx.restore();

      if (c.frameBorderColor && c.borderRadius > 0) {
        ctx.save();
        ctx.strokeStyle = c.frameBorderColor;
        ctx.lineWidth = 1;
        ctx.beginPath();
        roundRect(ctx, c.margin + 0.5, y + 0.5, innerWidth - 1, itemH - 1, c.borderRadius);
        ctx.stroke();
        ctx.restore();
      }

      y += itemH + (idx < page.items.length - 1 ? it.gapAfter : 0);
    }

    if (pageFooterH > 0) {
      drawFooterBlock(ctx, c, c.margin, y, innerWidth, pageFooterH);
    }
    if (c.watermarkPosition !== "footer-inline") {
      drawWatermark(ctx, c.watermarkText, c.outputWidth, canvasH, c);
    }
    blobs.push(await canvasToBlob(canvas, type, quality));
  }
  measured.forEach((m) => m.bitmap?.close && m.bitmap.close());
  return blobs;
}

function drawDivider(ctx, it, x, y, w, h, cfg) {
  const style = it.dividerStyle || "hairline";
  if (style === "gap") return;
  const ink = cfg.mutedColor || "#666666";
  const bg = cfg.backgroundColor || "#FFFFFF";
  const midY = y + h / 2;
  ctx.save();
  ctx.strokeStyle = ink;
  ctx.globalAlpha = 0.35;
  ctx.lineWidth = Math.max(1, Math.round(w * 0.0012));
  const lineW = w * 0.6;
  const lineX = x + (w - lineW) / 2;
  ctx.beginPath();
  ctx.moveTo(lineX, midY);
  ctx.lineTo(lineX + lineW, midY);
  ctx.stroke();
  if (it.dividerLabel) {
    ctx.globalAlpha = 0.85;
    const fs = Math.max(11, Math.round(w * (style === "chapter" ? 0.017 : 0.014)));
    ctx.font = style === "chapter"
      ? `600 italic ${fs}px Georgia, serif`
      : `600 ${fs}px -apple-system, BlinkMacSystemFont, sans-serif`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    const textW = ctx.measureText(it.dividerLabel).width;
    const padX = Math.round(fs * 0.7);
    ctx.fillStyle = bg;
    ctx.fillRect(x + w / 2 - textW / 2 - padX, midY - fs * 0.75, textW + padX * 2, fs * 1.5);
    ctx.fillStyle = cfg.inkColor || "#333333";
    ctx.fillText(it.dividerLabel, x + w / 2, midY, w * 0.75);
  }
  ctx.restore();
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
  format: "image/jpeg",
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
  const margin = Math.max(0, Math.min(64, Number(c.margin) || 0));
  const frameImages = images.filter((img) => !img.isDivider && img.kind !== 'divider');
  const measured = [];
  for (let i = 0; i < frameImages.length; i++) {
    onProgress(i + 1, frameImages.length);
    const b = await loadBitmap(frameImages[i].source);
    const { w, h } = bitmapSize(b);
    measured.push({ bitmap: b, natW: w, natH: h, view: frameImages[i].view || null, block: frameImages[i].block || null, index: i, captionText: frameImages[i].captionText || '', hasBakedCaption: !!frameImages[i].hasBakedCaption, captionScale: frameImages[i].captionScale });
  }
  if (measured.length === 0) return null;

  const W = c.outputWidth;
  const innerWidth = Math.max(200, W - margin * 2);
  const headerH = measureHeaderHeight(c, innerWidth);
  const footerH = measureFooterHeight(c, innerWidth);
  const { cells, height: innerH } = collageLayout(measured, { ...c, outputWidth: innerWidth });
  const canvasH = Math.round(innerH + margin * 2 + headerH + footerH);
  const layout = cells.map((cell, i) => ({ m: measured[i], ...cell, x: cell.x + margin, y: cell.y + margin + headerH }));

  const canvas = makeCanvas(W, canvasH);
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = c.backgroundColor;
  ctx.fillRect(0, 0, W, canvasH);
  if (headerH > 0) drawHeaderBlock(ctx, c, margin, margin, innerWidth);
  for (const cell of layout) {
    drawCover(ctx, cell.m.bitmap, cell.m.natW, cell.m.natH, cell.x, cell.y, cell.w, cell.h, c.cornerRadius, cell.m.view);
    if (!cell.m.hasBakedCaption && cell.m.captionText) {
      drawCaptionOverlay(ctx, cell.m.captionText, cell.x, cell.y, cell.w, cell.h, cell.m.captionScale);
    }
  }
  if (footerH > 0) drawFooterBlock(ctx, c, margin, margin + headerH + innerH, innerWidth, footerH);
  if (c.watermarkPosition !== "footer-inline") {
    drawWatermark(ctx, c.watermarkText, W, canvasH, c);
  }
  measured.forEach((m) => m.bitmap.close && m.bitmap.close());
  const format = c.format || "image/jpeg";
  const quality = typeof c.quality === "number" ? c.quality : c.jpgQuality;
  const blob = await canvasToBlob(canvas, format, quality);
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
