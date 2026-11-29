// Plain-JS helpers for the content script, which cannot load the Lean
// WebAssembly (lean/SPIKE.md: the page CSP blocks wasm compilation in the
// content script's world, and WXT bundles content scripts as classic scripts
// without top-level await). Pure: no chrome.*, no DOM.
//  - canonicalYouTubeVideoId: the URL parser, kept in JS (trusted boundary,
//    lean/TRUSTED.md); core.js re-exports it.
//  - chooseActiveVideoIndex: JS mirror of LineStack.chooseActiveVideoIndex
//    (lean/LineStack/Core.lean); lean/test/core-differential.test.mjs checks it
//    against the Lean build.

export function canonicalYouTubeVideoId(url) {
  try {
    const parsed = new URL(url, 'https://www.youtube.com');
    if (parsed.hostname === 'youtu.be') return parsed.pathname.split('/').filter(Boolean)[0] || null;
    const shorts = parsed.pathname.match(/^\/shorts\/([^/?#]+)/);
    if (shorts) return shorts[1];
    if (parsed.pathname === '/watch') return parsed.searchParams.get('v');
    return null;
  } catch {
    return null;
  }
}

export function chooseActiveVideoIndex(candidates) {
  const ranked = candidates
    .map((candidate, index) => ({ ...candidate, index }))
    .filter((candidate) => candidate.visible && (candidate.visibleRatio ?? 1) >= 0.25)
    .sort((a, b) => Number(b.playing) - Number(a.playing) || (b.visibleRatio ?? 1) - (a.visibleRatio ?? 1) || a.centerDistance - b.centerDistance);
  return ranked[0]?.index ?? -1;
}

export function normalizeCaptionText(text) {
  return String(text ?? '').replace(/\s+/g, ' ').trim();
}

export function classifyCaptionTransition(prevText, nextText) {
  const prev = normalizeCaptionText(prevText);
  const next = normalizeCaptionText(nextText);
  if (prev === next) return 'unchanged';
  if (!prev && next) return 'appeared';
  if (prev && !next) return 'disappeared';
  return 'changed';
}
