// Shared helpers of the side panel: thin re-exports of the Lean-compiled
// LineStack core (extension/lean-core.js, proofs in lean/LineStack/Proofs/),
// plus the JS URL parser (extension/content-core.js). Importing this module
// loads the Lean WebAssembly (top-level await), so it runs in extension pages
// only; the content script imports extension/content-core.js instead. The
// original JS implementation is kept as the test oracle in
// extension/reference/core.js.

export { canonicalYouTubeVideoId } from './content-core.js';
export {
  chooseActiveVideoIndex,
  insertionIndexForPoint,
  stripDropTarget,
  edgeScrollVelocity,
  reorderByInsertion,
  latestCaptureFrame,
  AUTO_DEDUP_HASH_THRESHOLD,
  normalizeCaptionText,
  dHashFromGray,
  hammingDistance,
  isDuplicateAutoCapture,
} from './lean-core.js';
