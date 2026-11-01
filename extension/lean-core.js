// Lean-compiled LineStack functions (lean/, built by Lasm to WebAssembly via
// the `@lasm/cli/vite` plugin). Importing this module mounts one Lean instance
// on a detached element; its `main` (lean/Main.lean) publishes synchronous JS
// functions on `element.lineStack`. Module evaluation waits for that (top-level
// await), so every export is a plain synchronous function once imported.
// Needs `document`: it runs in extension pages (Node tests stub it, see
// lean/test/lasm-node.mjs).
// extension/core.js and extension/engine.js re-export these; the exports keep
// the names and signatures of the original JS (extension/reference/core.js and
// extension/reference/engine-math.js, the test oracles).
import lean from '../lean/Main.lean?lasm';

const host = document.createElement('div');
await lean.mount(host);
const exported = host.lineStack;

export const clamp = exported.clamp;
export const chooseActiveVideoIndex = exported.chooseActiveVideoIndex;
export const insertionIndexForPoint = exported.insertionIndexForPoint;
export const stripDropTarget = exported.stripDropTarget;
export const edgeScrollVelocity = exported.edgeScrollVelocity;
export const AUTO_DEDUP_HASH_THRESHOLD = exported.AUTO_DEDUP_HASH_THRESHOLD;
export const normalizeCaptionText = exported.normalizeCaptionText;
export const dHashFromGray = exported.dHashFromGray;
export const hammingDistance = exported.hammingDistance;
export const isDuplicateAutoCapture = exported.isDuplicateAutoCapture;

// Lean reorders the indices 0..n-1 (null when nothing moves); mapping them
// back here keeps the caller's item objects (and `items` itself on a no-op).
export function reorderByInsertion(items, fromIndex, insertionIndex) {
  const order = exported.reorderIndices(items.length, fromIndex, insertionIndex);
  return order === null ? items : order.map((k) => items[k]);
}

export const maxPageHeight = exported.maxPageHeight;
// The page height table, read from the Lean maxPageHeight (engine.js
// re-exports it).
export const MAX_PAGE_HEIGHT = { 720: maxPageHeight(720), 1080: maxPageHeight(1080) };
// Pass only the crop fields: frames carry multi-MB data: URLs in `source`,
// and Lasm copies plain objects key by key into Lean.
const CROP_KEYS = ['cropTop', 'cropBottom', 'cropRatio'];
export function lineStackCrop(image, bottomKeepRatio) {
  const picked = {};
  for (const k of CROP_KEYS) if (image != null && k in image) picked[k] = image[k];
  return exported.lineStackCrop(picked, bottomKeepRatio);
}
export const lineStackItemHeight = exported.lineStackItemHeight;
export const clampNum = exported.clampNum;
export const coverRect = exported.coverRect;
export const collageLayout = exported.collageLayout;

// Lean paginates the indices of the heights; mapping them back here keeps
// the caller's item objects.
export function paginate(items, maxHeight) {
  return exported.paginatePages(items.map((it) => it.height), maxHeight)
    .map((page) => ({ items: page.indices.map((k) => items[k]), height: page.height }));
}

export function latestCaptureFrame(frames) {
  const index = exported.latestCaptureIndex(frames.length);
  return index === null ? null : frames[index] || null;
}
