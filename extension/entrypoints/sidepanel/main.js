import { renderLineStack, renderCollage, clearBitmapCache, STYLE_PRESETS, formatTimestampRange } from '../../engine.js';
import { icon as ICON, applyIcons, emptyStateArt } from '../../icons.js';
import {
  canonicalYouTubeVideoId,
  chooseActiveVideoIndex,
  insertionIndexForPoint,
  stripDropTarget,
  edgeScrollVelocity,
  reorderByInsertion,
  dHashFromGray,
  isDuplicateAutoCapture,
} from '../../core.js';
import {
  initStore,
  getActiveStackId,
  setActiveStackId,
  listStacks,
  getStack,
  createStack,
  updateStackMeta,
  deleteStack,
  duplicateStack,
  appendCapturedFrame,
  deleteFrames,
  saveStackFrames,
  getFrameBlob,
  subscribeStoreChanges,
  readImageFile,
  captureFrame,
  startCaptionWatch,
  stopCaptionWatch,
  loadSettings,
  saveSettings,
  MAX_FRAMES,
  SOFT_FRAME_WARN,
} from '../../store.js';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------
const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

function move(arr, from, to) {
  if (to < 0 || to >= arr.length) return arr;
  const next = [...arr];
  const [it] = next.splice(from, 1);
  next.splice(to, 0, it);
  return next;
}

function escapeHtml(s) {
  return String(s).replace(/[&<>\"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
}

function formatTime(seconds) {
  if (typeof seconds !== 'number') return '';
  const s = Math.floor(seconds % 60).toString().padStart(2, '0');
  const m = Math.floor(seconds / 60) % 60;
  const h = Math.floor(seconds / 3600);
  return h ? `${h}:${String(m).padStart(2, '0')}:${s}` : `${m}:${s}`;
}

function downloadBlob(blob, filename) {
  if (!blob) return;
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1200);
}

// ---------------------------------------------------------------------------
// State
// ---------------------------------------------------------------------------
let frames = [];
let autoTimer = null;
let autoRunning = false;
let autoVideoId = null;
let autoWatchTabId = null;
let autoStats = { kept: 0, skipped: 0 };
let exportMode = 'linestack';
let selectedId = null;

// Auto-capture dedup: toggle state + fingerprint of the last KEPT frame
// (caption text + pixel dHash). Reset at start/stop so a fresh run never
// compares against a previous session's frames.
let autoDedupEnabled = true;
let lastAutoCapture = null;

let lastStackBlobs = [];
let lastCollageBlob = null;
let lastCollageLayout = null;
let previewUrl = null;
let previewToken = 0;
let dragState = null;
let reorderState = null;
let dragCueText = '';
let frameSaveQueue = Promise.resolve();
let frameSavesPending = 0;

// Task 1.3: Active keyboard frame + undo/redo history
let activeFrameId = null;
const MAX_UNDO = 30;
const undoStack = [];
const redoStack = [];
let undoPillTimer = null;

// Task 2.2: Batch selection
const selectedIds = new Set();
let lastClickedId = null;

let stylePreset = 'seamless';
let styleState = {
  preset: 'seamless',
  margin: 0,
  frameGap: 0,
  borderRadius: 0,
  headerEnabled: false,
  headerTitle: '',
  showTimestamps: true,
  footerEnabled: false,
  watermarkPosition: 'bottom-right',
  watermarkOpacity: 0.8,
};

// Task 2.3: Edit vs Final preview
let previewView = 'edit';
let renderGeneration = 0;
let finalPageUrls = [];
let activePreviewPage = 0;

// Strip drag state
let stripDragState = null;

// Task 3.2 & 3.3: IndexedDB active stack + blob URL cache + video switch
let activeStackId = null;
let activeStackMeta = null;
const frameUrlMap = new Map(); // blobId -> objectUrl
let dismissedVideoSwitchFor = null;
let pendingSwitchFrameId = null;

function revokeUnusedBlobUrls(currentFrames = frames) {
  const keep = new Set(currentFrames.map((f) => f.blobId).filter(Boolean));
  for (const [blobId, url] of frameUrlMap.entries()) {
    if (!keep.has(blobId)) {
      URL.revokeObjectURL(url);
      frameUrlMap.delete(blobId);
    }
  }
}

async function hydrateFrameUrl(f) {
  if (f.kind === 'divider' || !f.blobId) return f;
  if (frameUrlMap.has(f.blobId)) {
    return { ...f, url: frameUrlMap.get(f.blobId) };
  }
  const blob = await getFrameBlob(f.blobId);
  if (!blob) return f;
  const objUrl = URL.createObjectURL(blob);
  frameUrlMap.set(f.blobId, objUrl);
  return { ...f, url: objUrl };
}

async function hydrateFrames(list) {
  return Promise.all(list.map(hydrateFrameUrl));
}

function syncActiveStackTrigger() {
  if (els.activeStackTitle) {
    els.activeStackTitle.textContent = activeStackMeta?.title || 'Untitled Stack';
  }
  if (els.activeStackCount) {
    const count = frames.filter((f) => f.kind !== 'divider').length;
    els.activeStackCount.textContent = String(count);
  }
}

function saveFrames(next) {
  if (!activeStackId) return Promise.resolve();
  frameSavesPending += 1;
  const save = frameSaveQueue.then(() => saveStackFrames(activeStackId, next, 'sidepanel'));
  frameSaveQueue = save.catch(() => {});
  return save.finally(() => {
    frameSavesPending -= 1;
    revokeUnusedBlobUrls(frames);
    syncActiveStackTrigger();
  });
}

function pushUndo(label, prevFrames = frames) {
  undoStack.push({ label, snapshot: prevFrames.map((f) => ({ ...f })) });
  if (undoStack.length > MAX_UNDO) undoStack.shift();
  redoStack.length = 0;
  showUndoPill(label);
}

function showUndoPill(label) {
  if (!els.undoToastBtn) return;
  clearTimeout(undoPillTimer);
  els.undoToastBtn.textContent = label ? `Undo ${label}` : 'Undo';
  els.undoToastBtn.hidden = false;
  undoPillTimer = setTimeout(() => {
    if (els.undoToastBtn) els.undoToastBtn.hidden = true;
  }, 5000);
}

async function performUndo() {
  const entry = undoStack.pop();
  if (!entry) return;
  redoStack.push({ label: entry.label, snapshot: frames.map((f) => ({ ...f })) });
  frames = entry.snapshot;
  if (activeFrameId && !frames.some((f) => f.id === activeFrameId)) {
    activeFrameId = frames[0]?.id || null;
  }
  await saveFrames(frames);
  renderStrip();
  syncBlockEditor();
  scheduleExport();
  setStatus(`Undid ${entry.label || 'change'}.`, 'ok');
  if (els.undoToastBtn) els.undoToastBtn.hidden = undoStack.length === 0;
}

async function performRedo() {
  const entry = redoStack.pop();
  if (!entry) return;
  undoStack.push({ label: entry.label, snapshot: frames.map((f) => ({ ...f })) });
  frames = entry.snapshot;
  await saveFrames(frames);
  renderStrip();
  syncBlockEditor();
  scheduleExport();
  setStatus(`Redid ${entry.label || 'change'}.`, 'ok');
}

async function updateFrames(next, undoLabel = null) {
  if (undoLabel) pushUndo(undoLabel, frames);
  frames = next;
  await saveFrames(frames);
  renderStrip();
  scheduleExport();
}

// ---------------------------------------------------------------------------
// DOM refs
// ---------------------------------------------------------------------------
const els = {
  status: $('#status'),
  countLabel: $('#countLabel'),
  outputStrip: $('#outputStrip'),
  previewContainer: $('#previewContainer'),
  previewLabel: $('#previewLabel'),
  emptyState: $('#emptyState'),
  captureBtn: $('#captureBtn'),
  autoBtn: $('#autoBtn'),
  autoMode: $('#autoMode'),
  intervalField: $('#intervalField'),
  interval: $('#interval'),
  dedupToggle: $('#dedupToggle'),
  ratio: null, // removed — per-frame crop only
  ratioLabel: null,
  downloadExportBtn: $('#downloadExportBtn'),
  exportFormat: $('#exportFormat'),
  copyBtn: $('#copyBtn'),
  undoToastBtn: $('#undoToastBtn'),
  batchBar: $('#batchBar'),
  batchCount: $('#batchCount'),
  viewSwitch: $('#viewSwitch'),
  pageNav: $('#pageNav'),
  pagePrevBtn: $('#pagePrevBtn'),
  pageNextBtn: $('#pageNextBtn'),
  pageIndicator: $('#pageIndicator'),
  styleToggleBtn: $('#styleToggleBtn'),
  styleDrawer: $('#styleDrawer'),
  presetChips: $('#presetChips'),
  styleMargin: $('#styleMargin'),
  styleGap: $('#styleGap'),
  styleRadius: $('#styleRadius'),
  styleWatermarkPos: $('#styleWatermarkPos'),
  styleWatermarkOpacity: $('#styleWatermarkOpacity'),
  styleHeaderEnabled: $('#styleHeaderEnabled'),
  styleHeaderTitle: $('#styleHeaderTitle'),
  styleTimestamps: $('#styleTimestamps'),
  styleFooterEnabled: $('#styleFooterEnabled'),
  stacksTriggerBtn: $('#stacksTriggerBtn'),
  activeStackTitle: $('#activeStackTitle'),
  activeStackCount: $('#activeStackCount'),
  stacksDrawer: $('#stacksDrawer'),
  newStackBtn: $('#newStackBtn'),
  closeStacksBtn: $('#closeStacksBtn'),
  stacksSearch: $('#stacksSearch'),
  stacksList: $('#stacksList'),
  storageEstimate: $('#storageEstimate'),
  videoSwitchBanner: $('#videoSwitchBanner'),
  videoSwitchText: $('#videoSwitchText'),
  videoSwitchKeepBtn: $('#videoSwitchKeepBtn'),
  videoSwitchNewBtn: $('#videoSwitchNewBtn'),
  shareXBtn: $('#shareXBtn'),
  shareFbBtn: $('#shareFbBtn'),
  shareBtn: $('#shareBtn'),
  clearBtn: $('#clearBtn'),
  zoomInBtn: $('#zoomInBtn'),
  zoomOutBtn: $('#zoomOutBtn'),
  zoomResetBtn: $('#zoomResetBtn'),
  uploadBtn: $('#uploadBtn'),
  uploadInput: $('#uploadInput'),
  // Collage block editor
  blockEditor: $('#blockEditor'),
  blockHead: $('#blockHead'),
  blockTitle: $('#blockTitle'),
  blockCollapse: $('#blockCollapse'),
  blockClose: $('#blockClose'),
  blockZoom: $('#blockZoom'),
  zoomLabel: $('#zoomLabel'),
  blockViewSummary: $('#blockViewSummary'),
  blockOffsetX: $('#blockOffsetX'),
  blockOffsetY: $('#blockOffsetY'),
  blockReset: $('#blockReset'),
  blockSizeGroup: $('#blockSizeGroup'),
  blockSpan: $('#blockSpan'),
  spanLabel: $('#spanLabel'),
  blockHeight: $('#blockHeight'),
  heightLabel: $('#heightLabel'),
  frameCaption: $('#frameCaption'),
  frameCaptionHint: $('#frameCaptionHint'),
  frameType: $('#frameType'),
  frameCaptionScale: $('#frameCaptionScale'),
  frameCaptionScaleLabel: $('#frameCaptionScaleLabel'),
  frameEarlier: $('#frameEarlier'),
  frameLater: $('#frameLater'),
  frameDelete: $('#frameDelete'),
};

// ---------------------------------------------------------------------------
// Status
// ---------------------------------------------------------------------------
function setStatus(message, cls = '') {
  els.status.className = `status ${cls}`;
  els.status.textContent = message;
}

// ---------------------------------------------------------------------------
// Preview zoom (works for both strip and collage)
// ---------------------------------------------------------------------------
const ZOOM_MIN = 0.25;
const ZOOM_MAX = 4;
const ZOOM_STEPS = [0.25, 0.5, 0.75, 1, 1.25, 1.5, 2, 3, 4];
let previewZoom = 1;

function applyPreviewZoom() {
  // For collage: zoom the preview stage
  const stage = document.getElementById('previewStage');
  if (stage) stage.style.zoom = String(previewZoom);
  // For strip: scale via width (reliable across browsers)
  const inner = document.getElementById('stripInner');
  if (inner) inner.style.width = `${previewZoom * 100}%`;
  if (els.zoomResetBtn) els.zoomResetBtn.textContent = `${Math.round(previewZoom * 100)}%`;
  if (els.zoomInBtn) els.zoomInBtn.disabled = previewZoom >= ZOOM_MAX;
  if (els.zoomOutBtn) els.zoomOutBtn.disabled = previewZoom <= ZOOM_MIN;
}

function setPreviewZoom(z) {
  previewZoom = Math.max(ZOOM_MIN, Math.min(ZOOM_MAX, z));
  applyPreviewZoom();
}

function stepZoom(dir) {
  if (dir > 0) {
    const next = ZOOM_STEPS.find((s) => s > previewZoom + 1e-3);
    setPreviewZoom(next ?? ZOOM_MAX);
  } else {
    const rev = [...ZOOM_STEPS].reverse();
    const next = rev.find((s) => s < previewZoom - 1e-3);
    setPreviewZoom(next ?? ZOOM_MIN);
  }
}

// ---------------------------------------------------------------------------
// Export mode switch
// ---------------------------------------------------------------------------
function updateFooterScrollFade() {
  const dock = document.querySelector('.footer-dock');
  if (!dock) return;
  const scroller = exportMode === 'linestack' && previewView !== 'final'
    ? els.outputStrip
    : els.previewContainer;
  if (!scroller || !frames.length) {
    dock.classList.add('is-at-bottom');
    return;
  }
  const atBottom =
    scroller.scrollHeight <= scroller.clientHeight + 2 ||
    scroller.scrollTop + scroller.clientHeight >= scroller.scrollHeight - 2;
  dock.classList.toggle('is-at-bottom', atBottom);
}

els.outputStrip.addEventListener('scroll', updateFooterScrollFade, { passive: true });
els.previewContainer.addEventListener('scroll', updateFooterScrollFade, { passive: true });
window.addEventListener('resize', updateFooterScrollFade, { passive: true });

function syncViewVisibility() {
  const hasItems = frames.length > 0;
  if (els.viewSwitch) els.viewSwitch.hidden = exportMode !== 'linestack' || !hasItems;
  if (els.pageNav) {
    els.pageNav.hidden = exportMode !== 'linestack' || previewView !== 'final' || finalPageUrls.length <= 1;
  }
  if (exportMode === 'linestack') {
    const showFinal = previewView === 'final' && hasItems;
    els.outputStrip.classList.toggle('active', !showFinal && hasItems);
    els.previewContainer.hidden = !showFinal;
    const blockOverlay = document.getElementById('blockOverlay');
    if (blockOverlay) blockOverlay.hidden = showFinal;
  } else {
    els.outputStrip.classList.remove('active');
    els.previewContainer.hidden = !hasItems;
    const blockOverlay = document.getElementById('blockOverlay');
    if (blockOverlay) blockOverlay.hidden = false;
  }
}

function setExportMode(mode) {
  exportMode = mode;
  $$('.mode-switch__btn').forEach((b) => {
    const isActive = b.dataset.mode === mode;
    b.classList.toggle('active', isActive);
    b.setAttribute('aria-selected', String(isActive));
  });
  $$('[data-settings]').forEach((p) => { p.hidden = p.dataset.settings !== mode; });

  if (mode === 'linestack') {
    els.downloadExportBtn.innerHTML = `${ICON('download')}<span class="btxt">Download LineStack</span>`;
    renderStrip();
  } else {
    els.downloadExportBtn.innerHTML = `${ICON('download')}<span class="btxt">Download Collage</span>`;
  }

  syncViewVisibility();
  syncBlockEditor();
  scheduleExport();
  requestAnimationFrame(updateFooterScrollFade);
}

function setPreviewView(view) {
  previewView = view === 'final' ? 'final' : 'edit';
  if (els.viewSwitch) {
    for (const btn of els.viewSwitch.querySelectorAll('[data-view]')) {
      const isActive = btn.dataset.view === previewView;
      btn.classList.toggle('active', isActive);
      btn.setAttribute('aria-selected', String(isActive));
    }
  }
  syncViewVisibility();
  scheduleExport();
}

if (els.viewSwitch) {
  els.viewSwitch.addEventListener('click', (ev) => {
    const btn = ev.target.closest('[data-view]');
    if (!btn) return;
    setPreviewView(btn.dataset.view);
  });
}

function showPreviewPage(pageIdx) {
  if (!finalPageUrls.length) return;
  activePreviewPage = Math.max(0, Math.min(finalPageUrls.length - 1, pageIdx));
  const img = document.getElementById('previewImg');
  if (img) img.src = finalPageUrls[activePreviewPage];
  if (els.pageIndicator) {
    els.pageIndicator.textContent = `${activePreviewPage + 1} / ${finalPageUrls.length}`;
  }
  if (els.pagePrevBtn) els.pagePrevBtn.disabled = activePreviewPage === 0;
  if (els.pageNextBtn) els.pageNextBtn.disabled = activePreviewPage >= finalPageUrls.length - 1;
}

if (els.pagePrevBtn) els.pagePrevBtn.addEventListener('click', () => showPreviewPage(activePreviewPage - 1));
if (els.pageNextBtn) els.pageNextBtn.addEventListener('click', () => showPreviewPage(activePreviewPage + 1));

$$('.mode-switch__btn').forEach((btn) => {
  btn.addEventListener('click', () => setExportMode(btn.dataset.mode));
});

// ---------------------------------------------------------------------------
// Output strip rendering (LineStack editing surface)
// ---------------------------------------------------------------------------

// Default crop: Scene (keyframe) always 0/0, SUB reads from inputs
function getDefaultCrop(type) {
  if (type === 'keyframe') return { top: 0, bottom: 0 };
  const top = (Number($('#defaultCropTop')?.value) || 0) / 100;
  const bottom = (Number($('#defaultCropBottom')?.value) || 0) / 100;
  return { top, bottom };
}

function syncBatchBar() {
  for (const id of [...selectedIds]) {
    if (!frames.some((f) => f.id === id)) selectedIds.delete(id);
  }
  if (!els.batchBar) return;
  const count = selectedIds.size;
  els.batchBar.hidden = count === 0 || exportMode !== 'linestack';
  if (els.batchCount) els.batchCount.textContent = `${count} selected`;
}

function renderStrip() {
  if (els.countLabel) els.countLabel.textContent = `${frames.length} / ${MAX_FRAMES}`;
  syncBatchBar();

  if (!frames.length) {
    els.outputStrip.innerHTML = '';
    els.outputStrip.classList.remove('active');
    els.emptyState.hidden = false;
    els.emptyState.innerHTML = `<div class="empty-state__inner">
      ${emptyStateArt(80)}
      <p>No frames yet</p>
      <p class="empty-state__hint">Press Capture or Auto to start building your strip.</p>
      <p class="empty-state__hint">Enable YouTube captions for subtitle bands.</p>
    </div>`;
    syncViewVisibility();
    return;
  }

  els.emptyState.hidden = true;
  syncViewVisibility();
  
  const watermark = $('#stackWatermark').value.trim();

  // Keyed reconciliation: reuse each frame's node (and its already-decoded
  // <img>) by id instead of rebuilding the strip from an HTML string. A full
  // rebuild re-decoded every data-URL image on each capture/edit, which is
  // what made subtitle bands blink and jump into place.
  let inner = document.getElementById('stripInner');
  if (!inner) {
    els.outputStrip.textContent = '';
    inner = document.createElement('div');
    inner.className = 'output-strip-inner';
    inner.id = 'stripInner';
    els.outputStrip.appendChild(inner);
  }
  applyStripStyleTokens(inner);

  const existing = new Map();
  for (const el of inner.children) {
    // Only frame nodes participate. Transient children — the drag drop
    // indicator, appended here by stripDragBegin — carry no frame id, and
    // treating them as stale deleted the gap line on the first render that
    // landed mid-drag.
    if (el.dataset.id) existing.set(el.dataset.id, el);
  }

  frames.forEach((f, i) => {
    let el = existing.get(f.id);
    if (el) existing.delete(f.id);
    else el = createStripFrame(f);
    updateStripFrame(el, f, i, watermark);
    const current = inner.children[i];
    if (current !== el) inner.insertBefore(el, current || null);
  });
  existing.forEach((el) => el.remove());

  // Apply zoom via width scaling (reliable across browsers)
  inner.style.width = `${previewZoom * 100}%`;
}

// Resolve a frame's crop, falling back to the type defaults from the inputs.
function effectiveCrop(f) {
  const defaults = getDefaultCrop(f.type);
  return {
    cropTop: typeof f.cropTop === 'number' ? f.cropTop : defaults.top,
    cropBottom: typeof f.cropBottom === 'number' ? f.cropBottom : defaults.bottom,
  };
}

// Crop-window geometry. Everything is expressed relative to the crop-view box
// (whose height comes from `aspect-ratio`), so the image's rendered size and
// offset are fixed by CSS before the bitmap decodes:
//   view height  = W * (h * kept) / w
//   image height = view height / kept = W * h / w   (natural aspect)
//   image top    = -(cropTop / kept) * view height = -cropTop * image height
// Previously the image used `height:auto`, so the band only settled once the
// intrinsic size was known, causing a visible shift on every (re)render.
function cropGeometry(f, cropTop, cropBottom) {
  const keptRatio = Math.max(0.05, 1 - cropTop - cropBottom);
  const frameWidth = f.width > 0 ? f.width : 16;
  const frameHeight = f.height > 0 ? f.height : 9;
  return {
    aspectRatio: `${frameWidth} / ${frameHeight * keptRatio}`,
    imgTop: `${-(cropTop / keptRatio) * 100}%`,
    imgHeight: `${(1 / keptRatio) * 100}%`,
  };
}

function applyCropGeometry(cropView, f, cropTop, cropBottom) {
  const g = cropGeometry(f, cropTop, cropBottom);
  cropView.style.aspectRatio = g.aspectRatio;
  const img = cropView.querySelector('img');
  if (img) {
    img.style.top = g.imgTop;
    img.style.height = g.imgHeight;
  }
}

const CROP_PRESETS = {
  '1-line': { top: 0.86, bottom: 0, label: '1L' },
  '2-line': { top: 0.78, bottom: 0, label: '2L' },
  'wide': { top: 0.68, bottom: 0, label: 'Wide' },
};

function createStripFrame(f) {
  if (f.kind === 'divider') {
    const el = document.createElement('div');
    el.className = 'strip-frame strip-divider';
    el.dataset.id = f.id;
    el.dataset.kind = 'divider';
    el.innerHTML = `
      <input type="checkbox" class="strip-frame__select" data-select-id="${f.id}" aria-label="Select divider">
      <span class="strip-frame__grip" data-grip="0">⠿</span>
      <span class="strip-divider__rule"></span>
      <input type="text" class="strip-divider__input" data-divider-label="${f.id}" placeholder="Scene divider label…">
      <button type="button" class="strip-divider__style" data-action="cycle-divider-style" title="Cycle divider style">Line</button>
      <button type="button" class="strip-act strip-act--danger" data-action="skip" title="Remove divider">${ICON('remove', 10)}</button>
    `;
    return el;
  }
  const el = document.createElement('div');
  el.className = 'strip-frame';
  el.dataset.id = f.id;
  const cropView = document.createElement('div');
  cropView.className = 'strip-frame__crop-view';
  const img = document.createElement('img');
  img.decoding = 'async';
  img.draggable = false;
  cropView.appendChild(img);
  const overlay = document.createElement('div');
  overlay.className = 'strip-frame__overlay';
  const topHandle = document.createElement('div');
  topHandle.className = 'crop-drag-handle crop-drag-handle--top';
  topHandle.dataset.cropDrag = 'top';
  topHandle.title = 'Drag to adjust top crop';
  const botHandle = document.createElement('div');
  botHandle.className = 'crop-drag-handle crop-drag-handle--bottom';
  botHandle.dataset.cropDrag = 'bottom';
  botHandle.title = 'Drag to adjust bottom crop';
  el.append(cropView, overlay, topHandle, botHandle);
  return el;
}

function dividerStyleLabel(style) {
  if (style === 'gap') return 'Gap';
  if (style === 'chapter') return 'Chapter';
  return 'Line';
}

function updateStripFrame(el, f, i, watermark) {
  if (f.kind === 'divider') {
    el.dataset.index = String(i);
    el.dataset.kind = 'divider';
    el.classList.toggle('is-active', f.id === activeFrameId);
    el.classList.toggle('is-selected', selectedIds.has(f.id));
    const cb = el.querySelector('.strip-frame__select');
    if (cb) cb.checked = selectedIds.has(f.id);
    const grip = el.querySelector('.strip-frame__grip');
    if (grip) grip.dataset.grip = String(i);
    const input = el.querySelector('.strip-divider__input');
    if (input && document.activeElement !== input) input.value = f.dividerLabel || '';
    const styleBtn = el.querySelector('.strip-divider__style');
    if (styleBtn) styleBtn.textContent = dividerStyleLabel(f.dividerStyle);
    return;
  }

  const { cropTop, cropBottom } = effectiveCrop(f);
  el.dataset.index = String(i);
  el.dataset.type = f.type;
  el.classList.toggle('is-active', f.id === activeFrameId);
  el.classList.toggle('is-selected', selectedIds.has(f.id));

  const cropView = el.querySelector('.strip-frame__crop-view');
  const img = cropView.querySelector('img');
  if (img.getAttribute('src') !== f.url) img.src = f.url;
  img.alt = `Frame ${String(i + 1).padStart(2, '0')}`;
  applyCropGeometry(cropView, f, cropTop, cropBottom);

  let wm = el.querySelector('.strip-watermark');
  if (watermark && i === frames.length - 1) {
    if (!wm) {
      wm = document.createElement('div');
      wm.className = 'strip-watermark';
      cropView.after(wm);
    }
    wm.textContent = watermark;
  } else if (wm) {
    wm.remove();
  }

  // Controls are cheap to rebuild (no images). Skip while a caption inside
  // this frame is being edited so a background refresh can't steal focus.
  const overlay = el.querySelector('.strip-frame__overlay');
  if (!overlay.contains(document.activeElement)) {
    overlay.innerHTML = frameOverlayMarkup(f, i, cropTop, cropBottom);
  }
}

function frameOverlayMarkup(f, i, cropTop, cropBottom) {
  const pos = String(i + 1).padStart(2, '0');
  const topPct = Math.round(cropTop * 100);
  const bottomPct = Math.round(cropBottom * 100);
  const timeStr = formatTime(f.time);
  const caption = f.captionText ? escapeHtml(f.captionText) : '';
  return `<div class="strip-frame__top">
          <input type="checkbox" class="strip-frame__select" data-select-id="${f.id}" ${selectedIds.has(f.id) ? 'checked' : ''} aria-label="Select frame #${pos}">
          <span class="strip-frame__grip" data-grip="${i}">⠿</span>
          <span class="strip-frame__pos">#${pos}</span>
          ${timeStr && f.videoId ? `<span class="strip-frame__pos strip-frame__time-link" data-action="seek-time" data-video-id="${f.videoId}" data-time="${f.time}" role="button" tabindex="0" title="Jump to ${timeStr}">${timeStr}</span>` : (timeStr ? `<span class="strip-frame__pos">${timeStr}</span>` : '')}
          <span class="spacer"></span>
          <span class="strip-frame__type" data-type="${f.type}" data-action="toggle-type" role="button" tabindex="0" aria-label="Toggle frame type (currently ${f.type === 'keyframe' ? 'scene' : 'subtitle'})">${f.type === 'keyframe' ? 'Scene' : 'Sub'}</span>
          <span class="crop-inline">
            <span class="crop-inline__label">T</span>
            <button class="crop-btn" data-crop-step="top" data-step="-1">−</button>
            <span class="crop-row__val" data-crop-val="top">${topPct}%</span>
            <button class="crop-btn" data-crop-step="top" data-step="1">+</button>
          </span>
          <span class="crop-inline">
            <span class="crop-inline__label">B</span>
            <button class="crop-btn" data-crop-step="bottom" data-step="-1">−</button>
            <span class="crop-row__val" data-crop-val="bottom">${bottomPct}%</span>
            <button class="crop-btn" data-crop-step="bottom" data-step="1">+</button>
          </span>
          ${f.type === 'subtitle'
            ? `<span class="crop-presets">${Object.entries(CROP_PRESETS).map(([key, p]) => `<button class="crop-preset-btn${f.cropPreset === key ? ' is-active' : ''}" data-crop-preset="${key}" title="Crop preset: ${p.label}">${p.label}</button>`).join('')}<button class="crop-preset-btn" data-crop-preset="default" title="Reset crop">Reset</button></span>`
            : (topPct > 0 || bottomPct > 0 ? `<span class="crop-presets"><button class="crop-preset-btn" data-crop-preset="default" title="Reset crop">Reset</button></span>` : '')}
          <button class="strip-act" data-action="move-up" title="Move up" ${i === 0 ? 'disabled' : ''}>${ICON('arrow-up', 10)}</button>
          <button class="strip-act" data-action="move-down" title="Move down" ${i === frames.length - 1 ? 'disabled' : ''}>${ICON('arrow-down', 10)}</button>
          <button class="strip-act" data-action="jump-top" title="Jump to top" ${i === 0 ? 'disabled' : ''}>${ICON('jump-top', 10)}</button>
          <button class="strip-act" data-action="jump-bottom" title="Jump to bottom" ${i === frames.length - 1 ? 'disabled' : ''}>${ICON('jump-bottom', 10)}</button>
          <button class="strip-act" data-action="duplicate" title="Duplicate frame">${ICON('duplicate', 10)}</button>
          <button class="strip-act strip-act--danger" data-action="skip" title="Skip">${ICON('remove', 10)}</button>
        </div>
        ${caption && !f.hasBakedCaption ? `<div class="strip-frame__caption" contenteditable="true" data-caption-id="${f.id}" data-placeholder="Add caption…">${caption}</div>` : ''}`;
}

// ---------------------------------------------------------------------------
// Strip interactions
// ---------------------------------------------------------------------------



els.outputStrip.addEventListener('keydown', (ev) => {
  if ((ev.key === 'Enter' || ev.key === ' ') && ev.target.matches('[data-action="toggle-type"]')) {
    ev.preventDefault();
    ev.target.click();
  }
});

function setActiveFrame(id) {
  if (activeFrameId === id) return;
  activeFrameId = id;
  for (const el of els.outputStrip.querySelectorAll('.strip-frame')) {
    el.classList.toggle('is-active', el.dataset.id === activeFrameId);
  }
}

function toggleSelection(id, { shiftKey = false } = {}) {
  if (shiftKey && lastClickedId && lastClickedId !== id) {
    const a = frames.findIndex((f) => f.id === lastClickedId);
    const b = frames.findIndex((f) => f.id === id);
    if (a >= 0 && b >= 0) {
      const [lo, hi] = a < b ? [a, b] : [b, a];
      for (let i = lo; i <= hi; i++) selectedIds.add(frames[i].id);
    }
  } else {
    if (selectedIds.has(id)) selectedIds.delete(id);
    else selectedIds.add(id);
    lastClickedId = id;
  }
  for (const el of els.outputStrip.querySelectorAll('.strip-frame')) {
    const fid = el.dataset.id;
    const isSel = selectedIds.has(fid);
    el.classList.toggle('is-selected', isSel);
    const cb = el.querySelector('.strip-frame__select');
    if (cb) cb.checked = isSel;
  }
  syncBatchBar();
}

function makeDivider(label = '') {
  return {
    id: crypto.randomUUID ? crypto.randomUUID() : `d-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    kind: 'divider',
    url: '',
    width: 0,
    height: 0,
    type: 'subtitle',
    time: null,
    videoId: null,
    videoTitle: '',
    channelName: '',
    captionText: '',
    hasBakedCaption: false,
    captionScale: 1,
    cropTop: 0,
    cropBottom: 0,
    cropPreset: 'default',
    hash: null,
    dividerLabel: label,
    dividerStyle: 'hairline',
    dividerHeight: 36,
    capturedAt: Date.now(),
    view: { zoom: 1, offsetX: 0, offsetY: 0 },
    block: { colSpan: 1, heightScale: 1 },
  };
}

if (els.batchBar) {
  els.batchBar.addEventListener('click', async (ev) => {
    const btn = ev.target.closest('[data-batch]');
    if (!btn) return;
    const op = btn.dataset.batch;
    if (op === 'done') {
      selectedIds.clear();
      renderStrip();
      return;
    }
    if (!selectedIds.size) return;

    if (op === 'scene' || op === 'subtitle') {
      const defaults = getDefaultCrop(op === 'scene' ? 'keyframe' : 'subtitle');
      const newType = op === 'scene' ? 'keyframe' : 'subtitle';
      const next = frames.map((f) =>
        selectedIds.has(f.id) && f.kind !== 'divider'
          ? { ...f, type: newType, cropTop: defaults.top, cropBottom: defaults.bottom, cropPreset: 'default' }
          : f
      );
      await updateFrames(next, `set ${op}`);
    } else if (op === 'reset-crop') {
      const next = frames.map((f) => {
        if (!selectedIds.has(f.id) || f.kind === 'divider') return f;
        const d = getDefaultCrop(f.type);
        return { ...f, cropTop: d.top, cropBottom: d.bottom, cropPreset: 'default' };
      });
      await updateFrames(next, 'reset crop');
    } else if (op === 'delete') {
      const count = selectedIds.size;
      const next = frames.filter((f) => !selectedIds.has(f.id));
      selectedIds.clear();
      await updateFrames(next, `delete ${count}`);
    } else if (op === 'move-up') {
      const next = [...frames];
      for (let i = 1; i < next.length; i++) {
        if (selectedIds.has(next[i].id) && !selectedIds.has(next[i - 1].id)) {
          [next[i - 1], next[i]] = [next[i], next[i - 1]];
        }
      }
      await updateFrames(next, 'reorder');
    } else if (op === 'move-down') {
      const next = [...frames];
      for (let i = next.length - 2; i >= 0; i--) {
        if (selectedIds.has(next[i].id) && !selectedIds.has(next[i + 1].id)) {
          [next[i], next[i + 1]] = [next[i + 1], next[i]];
        }
      }
      await updateFrames(next, 'reorder');
    } else if (op === 'add-divider') {
      const lastSelIdx = frames.reduce((acc, f, i) => (selectedIds.has(f.id) ? i : acc), -1);
      const insertAt = lastSelIdx >= 0 ? lastSelIdx + 1 : frames.length;
      const next = [...frames];
      next.splice(insertAt, 0, makeDivider());
      selectedIds.clear();
      await updateFrames(next, 'add divider');
    }
  });
}

els.outputStrip.addEventListener('input', async (ev) => {
  const divInput = ev.target.closest('[data-divider-label]');
  if (!divInput) return;
  const id = divInput.dataset.dividerLabel;
  frames = frames.map((f) => (f.id === id ? { ...f, dividerLabel: divInput.value } : f));
  await saveFrames(frames);
  scheduleExport();
});

els.outputStrip.addEventListener('click', async (ev) => {
  const selectBox = ev.target.closest('.strip-frame__select');
  if (selectBox) {
    toggleSelection(selectBox.dataset.selectId, { shiftKey: ev.shiftKey });
    return;
  }

  const frameEl = ev.target.closest('.strip-frame');
  if (frameEl && (ev.metaKey || ev.ctrlKey || ev.shiftKey)) {
    ev.preventDefault();
    toggleSelection(frameEl.dataset.id, { shiftKey: ev.shiftKey });
    return;
  }
  if (frameEl) setActiveFrame(frameEl.dataset.id);

  const presetBtn = ev.target.closest('[data-crop-preset]');
  if (presetBtn && frameEl) {
    const idx = Number(frameEl.dataset.index);
    const presetKey = presetBtn.dataset.cropPreset;
    const f = frames[idx];
    if (!f) return;
    let cropTop;
    let cropBottom;
    if (presetKey === 'default') {
      const d = getDefaultCrop(f.type);
      cropTop = d.top;
      cropBottom = d.bottom;
    } else if (CROP_PRESETS[presetKey]) {
      cropTop = CROP_PRESETS[presetKey].top;
      cropBottom = CROP_PRESETS[presetKey].bottom;
    }
    if (typeof cropTop === 'number') {
      const next = frames.map((x, j) =>
        j === idx ? { ...x, cropTop, cropBottom, cropPreset: presetKey } : x
      );
      await updateFrames(next, 'crop preset');
    }
    return;
  }

  const actionEl = ev.target.closest('[data-action]');
  if (!actionEl) return;
  
  const frame = actionEl.closest('.strip-frame');
  if (!frame) return;
  const idx = Number(frame.dataset.index);
  const action = actionEl.dataset.action;
  
  if (action === 'cycle-divider-style') {
    const f = frames[idx];
    if (!f) return;
    const order = ['hairline', 'gap', 'chapter'];
    const nextStyle = order[(order.indexOf(f.dividerStyle || 'hairline') + 1) % order.length];
    const nextHeight = nextStyle === 'chapter' ? 56 : 36;
    const next = frames.map((x, j) =>
      j === idx ? { ...x, dividerStyle: nextStyle, dividerHeight: nextHeight } : x
    );
    await updateFrames(next, 'divider style');
    return;
  }

  if (action === 'toggle-type') {
    const f = frames[idx];
    const newType = f.type === 'keyframe' ? 'subtitle' : 'keyframe';
    const defaults = getDefaultCrop(newType);
    const next = frames.map((x, j) =>
      j === idx ? { ...x, type: newType, cropTop: defaults.top, cropBottom: defaults.bottom, cropPreset: 'default' } : x
    );
    await updateFrames(next, 'type');
  } else if (action === 'seek-time') {
    const videoId = actionEl.dataset.videoId;
    const time = Number(actionEl.dataset.time);
    if (!videoId || !Number.isFinite(time)) return;
    // Try to seek the active tab if it's the same video
    try {
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      if (tab?.url?.includes('youtube.com') && tab.url.includes(videoId)) {
        await chrome.tabs.sendMessage(tab.id, { action: 'seek-to', time });
        return;
      }
    } catch {}
    // Fallback: open in new tab
    window.open(`https://www.youtube.com/watch?v=${videoId}&t=${Math.floor(time)}`, '_blank');
  } else if (action === 'duplicate') {
    const copy = { ...frames[idx], id: crypto.randomUUID() };
    const next = [...frames];
    next.splice(idx + 1, 0, copy);
    await updateFrames(next, 'duplicate');
  } else if (action === 'skip') {
    const next = frames.filter((_, j) => j !== idx);
    await updateFrames(next, 'delete');
  } else if (action === 'move-up') {
    if (idx > 0) await updateFrames(move(frames, idx, idx - 1), 'reorder');
  } else if (action === 'move-down') {
    if (idx < frames.length - 1) await updateFrames(move(frames, idx, idx + 1), 'reorder');
  } else if (action === 'jump-top') {
    if (idx > 0) await updateFrames(move(frames, idx, 0), 'reorder');
  } else if (action === 'jump-bottom') {
    if (idx < frames.length - 1) await updateFrames(move(frames, idx, frames.length - 1), 'reorder');
  }
});

// Direct vertical drag-cropping on .crop-drag-handle
els.outputStrip.addEventListener('pointerdown', (ev) => {
  const handle = ev.target.closest('[data-crop-drag]');
  if (!handle) return;
  const frameEl = handle.closest('.strip-frame');
  if (!frameEl) return;
  const idx = Number(frameEl.dataset.index);
  const f = frames[idx];
  if (!f) return;

  ev.preventDefault();
  ev.stopPropagation();
  handle.classList.add('is-dragging');
  handle.setPointerCapture?.(ev.pointerId);

  const edge = handle.dataset.cropDrag; // 'top' | 'bottom'
  const cropView = frameEl.querySelector('.strip-frame__crop-view');
  const startY = ev.clientY;
  const startCrop = effectiveCrop(f);
  const prevSnapshot = frames.map((x) => ({ ...x }));
  const naturalImg = cropView.querySelector('img');
  const fullHeightPx = Math.max(80, (naturalImg?.getBoundingClientRect().height || cropView.getBoundingClientRect().height / Math.max(0.05, 1 - startCrop.cropTop - startCrop.cropBottom)));

  let currentTop = startCrop.cropTop;
  let currentBottom = startCrop.cropBottom;

  const onMove = (moveEv) => {
    const deltaPct = Math.round(((moveEv.clientY - startY) / fullHeightPx) * 100);
    if (edge === 'top') {
      currentTop = Math.max(0, Math.min(90, Math.round(startCrop.cropTop * 100) + deltaPct)) / 100;
      if (currentTop + currentBottom > 0.95) {
        currentTop = Math.max(0, Math.round((0.95 - currentBottom) * 100) / 100);
      }
    } else {
      currentBottom = Math.max(0, Math.min(90, Math.round(startCrop.cropBottom * 100) - deltaPct)) / 100;
      if (currentTop + currentBottom > 0.95) {
        currentBottom = Math.max(0, Math.round((0.95 - currentTop) * 100) / 100);
      }
    }
    applyCropGeometry(cropView, f, currentTop, currentBottom);
    const topVal = frameEl.querySelector('[data-crop-val="top"]');
    const botVal = frameEl.querySelector('[data-crop-val="bottom"]');
    if (topVal) topVal.textContent = `${Math.round(currentTop * 100)}%`;
    if (botVal) botVal.textContent = `${Math.round(currentBottom * 100)}%`;
  };

  const onUp = async () => {
    handle.classList.remove('is-dragging');
    window.removeEventListener('pointermove', onMove);
    window.removeEventListener('pointerup', onUp);
    window.removeEventListener('pointercancel', onUp);
    if (currentTop !== startCrop.cropTop || currentBottom !== startCrop.cropBottom) {
      pushUndo('crop', prevSnapshot);
      frames = frames.map((x, j) =>
        j === idx ? { ...x, cropTop: currentTop, cropBottom: currentBottom, cropPreset: 'custom' } : x
      );
      await saveFrames(frames);
      scheduleExport();
    }
  };

  window.addEventListener('pointermove', onMove);
  window.addEventListener('pointerup', onUp);
  window.addEventListener('pointercancel', onUp);
});

// Per-frame crop stepper buttons
els.outputStrip.addEventListener('click', async (ev) => {
  const btn = ev.target.closest('[data-crop-step]');
  if (!btn) return;
  const frame = btn.closest('.strip-frame');
  if (!frame) return;
  const idx = Number(frame.dataset.index);
  const direction = btn.dataset.cropStep; // 'top' or 'bottom'
  const step = Number(btn.dataset.step); // -5 or +5
  
  const f = frames[idx];
  const defaults = getDefaultCrop(f.type);
  let cropTop = typeof f.cropTop === 'number' ? f.cropTop : defaults.top;
  let cropBottom = typeof f.cropBottom === 'number' ? f.cropBottom : defaults.bottom;
  
  if (direction === 'top') {
    cropTop = Math.max(0, Math.min(90, Math.round(cropTop * 100) + step)) / 100;
    // Ensure at least 5% kept region
    if (cropTop + cropBottom > 0.95) cropBottom = Math.max(0, 0.95 - cropTop);
  } else {
    cropBottom = Math.max(0, Math.min(90, Math.round(cropBottom * 100) + step)) / 100;
    if (cropTop + cropBottom > 0.95) cropTop = Math.max(0, 0.95 - cropBottom);
  }
  
  // Update frame data
  frames = frames.map((x, j) => j === idx ? { ...x, cropTop, cropBottom } : x);
  await saveFrames(frames);
  
  // Update display values
  const topVal = frame.querySelector('[data-crop-val="top"]');
  const botVal = frame.querySelector('[data-crop-val="bottom"]');
  if (topVal) topVal.textContent = `${Math.round(cropTop * 100)}%`;
  if (botVal) botVal.textContent = `${Math.round(cropBottom * 100)}%`;
  
  // Update the image position live
  const cropView = frame.querySelector('.strip-frame__crop-view');
  if (cropView) applyCropGeometry(cropView, f, cropTop, cropBottom);
  
  scheduleExport();
});

// Caption editing
async function saveCaptionEdit(id, el) {
  const text = el.textContent.trim();
  const f = frames.find((x) => x.id === id);
  if (!f || text === (f.captionText || '')) return;
  frames = frames.map((x) => (x.id === id ? { ...x, captionText: text } : x));
  await saveFrames(frames);
  scheduleExport();
}

els.outputStrip.addEventListener('blur', (ev) => {
  const el = ev.target.closest('.strip-frame__caption');
  if (el?.dataset.captionId) saveCaptionEdit(el.dataset.captionId, el);
}, true);

els.outputStrip.addEventListener('keydown', (ev) => {
  const el = ev.target.closest('.strip-frame__caption');
  if (!el) return;
  if (ev.key === 'Enter' && !ev.shiftKey) { ev.preventDefault(); el.blur(); }
  else if (ev.key === 'Escape') { ev.preventDefault(); el.blur(); }
});

// ---------------------------------------------------------------------------
// Strip drag-to-reorder
//
// Design notes:
// - The drop target lives in `stripDragState`, never in DOM classes, so
//   pointerup can't read a stale/half-cleared indicator.
// - Frames are re-queried by id on every move. renderStrip() may run
//   mid-drag (auto-capture appends frames); indices before the dragged
//   frame are stable, element references are not.
// - Pointer capture goes to the strip container, which is also where the
//   listeners live, so capture doesn't depend on the grip staying hittable.
// - Near the top/bottom edge the strip auto-scrolls on a rAF loop and the
//   target is recomputed from the last known pointer position.
// ---------------------------------------------------------------------------
const STRIP_DRAG_THRESHOLD = 5;
const STRIP_EDGE_ZONE = 48;
const STRIP_EDGE_MAX_SPEED = 20;

function stripFrameById(id) {
  return els.outputStrip.querySelector(`.strip-frame[data-id="${id}"]`);
}

// The strip itself is `overflow: auto` but `.app` is min-height: 100vh, so in
// practice the document scrolls. Resolve whichever ancestor really scrolls.
function stripScrollParent() {
  let el = els.outputStrip;
  while (el && el !== document.body) {
    const { overflowY } = getComputedStyle(el);
    if ((overflowY === 'auto' || overflowY === 'scroll') && el.scrollHeight > el.clientHeight + 1) return el;
    el = el.parentElement;
  }
  return document.scrollingElement || document.documentElement;
}

function stripScrollerBounds(scroller) {
  if (scroller === document.scrollingElement || scroller === document.documentElement) {
    return { top: 0, bottom: window.innerHeight };
  }
  const rect = scroller.getBoundingClientRect();
  return { top: rect.top, bottom: rect.bottom };
}

function stripDragBegin(state) {
  state.started = true;
  state.scroller = stripScrollParent();
  els.outputStrip.classList.add('is-dragging');
  document.body.classList.add('strip-dragging');

  // Ghost: a scaled clone of the cropped thumbnail that follows the pointer.
  const frame = stripFrameById(state.fromId);
  const cropView = frame?.querySelector('.strip-frame__crop-view');
  const ghost = document.createElement('div');
  ghost.className = 'strip-drag-ghost';
  if (cropView) ghost.appendChild(cropView.cloneNode(true));
  const badge = document.createElement('span');
  badge.className = 'strip-drag-ghost__badge';
  ghost.appendChild(badge);
  const frameWidth = frame?.getBoundingClientRect().width || 200;
  ghost.style.width = `${Math.min(220, Math.max(120, Math.round(frameWidth * 0.45)))}px`;
  document.body.appendChild(ghost);
  state.ghost = ghost;
  state.badge = badge;

  // Drop indicator: one line, repositioned rather than re-created.
  const inner = document.getElementById('stripInner');
  const indicator = document.createElement('div');
  indicator.className = 'strip-drop-indicator';
  indicator.hidden = true;
  (inner || els.outputStrip).appendChild(indicator);
  state.indicator = indicator;
}

function stripDragPositionGhost(state) {
  if (!state.ghost) return;
  // Offset so the pointer sits just inside the ghost's top-left, where the grip was.
  state.ghost.style.transform = `translate3d(${Math.round(state.pointerX - 14)}px, ${Math.round(state.pointerY - 14)}px, 0)`;
}

function stripDragUpdateTarget(state) {
  const frameEls = $$('.strip-frame', els.outputStrip);
  const fromEl = frameEls.find((el) => el.dataset.id === state.fromId);
  if (!fromEl) return false; // frame vanished (skipped/cleared) — caller cancels

  const fromIndex = Number(fromEl.dataset.index);
  if (fromEl !== state.frame) {
    // Re-rendered onto a fresh element: re-apply the dragging state to it.
    state.frame?.classList.remove('dragging');
    fromEl.classList.add('dragging');
    state.frame = fromEl;
  }
  // A render that happens mid-drag (an auto-capture tick, a storage echo) drops
  // the indicator: it is a child of #stripInner with no frame id, so the keyed
  // reconciliation treats it as stale and removes it. The frame node survives
  // that pass, so this cannot be folded into the branch above — re-attach it
  // whenever it has come apart, or the gap line disappears for the rest of the
  // drag and the transform below reads a null parent.
  if (state.indicator && !state.indicator.isConnected) {
    (document.getElementById('stripInner') || els.outputStrip).appendChild(state.indicator);
  }
  state.fromIndex = fromIndex;

  const slots = frameEls.map((el) => {
    const rect = el.getBoundingClientRect();
    return { index: Number(el.dataset.index), top: rect.top, bottom: rect.bottom };
  });
  const target = stripDropTarget(slots, fromIndex, state.pointerY);
  state.insertionIndex = target.insertionIndex;
  state.moves = target.moves;

  // Indicator line at the gap the frame would slide into.
  if (state.indicator) {
    if (target.moves && target.boundaryY != null) {
      const host = state.indicator.parentElement;
      const hostTop = host.getBoundingClientRect().top;
      state.indicator.style.transform = `translateY(${Math.round(target.boundaryY - hostTop)}px)`;
      state.indicator.hidden = false;
    } else {
      state.indicator.hidden = true;
    }
  }

  // Badge: where the frame will land, or its current slot if nothing changes.
  if (state.badge) {
    const finalIndex = target.moves
      ? (target.insertionIndex > fromIndex ? target.insertionIndex - 1 : target.insertionIndex)
      : fromIndex;
    const pos = String(finalIndex + 1).padStart(2, '0');
    state.badge.textContent = target.moves ? `→ #${pos}` : `#${pos}`;
    state.badge.classList.toggle('is-noop', !target.moves);
  }
  return true;
}

function stripDragTick() {
  const state = stripDragState;
  if (!state || !state.started) return;
  const scroller = state.scroller;
  const { top, bottom } = stripScrollerBounds(scroller);
  const v = edgeScrollVelocity(state.pointerY, top, bottom, STRIP_EDGE_ZONE, STRIP_EDGE_MAX_SPEED);
  if (v !== 0) {
    const before = scroller.scrollTop;
    scroller.scrollTop = before + v;
    if (scroller.scrollTop !== before) stripDragUpdateTarget(state);
  }
  state.raf = requestAnimationFrame(stripDragTick);
}

function stripDragFinish(commit) {
  const state = stripDragState;
  if (!state) return null;
  stripDragState = null;

  if (state.raf) cancelAnimationFrame(state.raf);
  state.frame?.classList.remove('dragging');
  state.ghost?.remove();
  state.indicator?.remove();
  els.outputStrip.classList.remove('is-dragging');
  document.body.classList.remove('strip-dragging');
  window.removeEventListener('keydown', stripDragOnKeydown, true);
  try { els.outputStrip.releasePointerCapture(state.pointerId); } catch { /* already released */ }

  if (!commit || !state.started || !state.moves) return null;
  return { fromIndex: state.fromIndex, insertionIndex: state.insertionIndex, id: state.fromId };
}

function stripDragOnKeydown(ev) {
  if (ev.key === 'Escape' && stripDragState) {
    ev.preventDefault();
    ev.stopPropagation();
    stripDragFinish(false);
  }
}

els.outputStrip.addEventListener('pointerdown', (ev) => {
  if (stripDragState || (ev.pointerType === 'mouse' && ev.button !== 0)) return;
  const grip = ev.target.closest('.strip-frame__grip');
  if (!grip) return;
  const frame = grip.closest('.strip-frame');
  if (!frame || !frame.dataset.id) return;
  ev.preventDefault();

  stripDragState = {
    pointerId: ev.pointerId,
    fromId: frame.dataset.id,
    fromIndex: Number(frame.dataset.index),
    startX: ev.clientX,
    startY: ev.clientY,
    pointerX: ev.clientX,
    pointerY: ev.clientY,
    started: false,
    moves: false,
    insertionIndex: null,
    frame,
    ghost: null,
    badge: null,
    indicator: null,
    raf: 0,
  };
  frame.classList.add('dragging');
  els.outputStrip.setPointerCapture(ev.pointerId);
  window.addEventListener('keydown', stripDragOnKeydown, true);
});

els.outputStrip.addEventListener('pointermove', (ev) => {
  const state = stripDragState;
  if (!state || ev.pointerId !== state.pointerId) return;
  state.pointerX = ev.clientX;
  state.pointerY = ev.clientY;

  if (!state.started) {
    if (Math.hypot(ev.clientX - state.startX, ev.clientY - state.startY) < STRIP_DRAG_THRESHOLD) return;
    stripDragBegin(state);
    state.raf = requestAnimationFrame(stripDragTick);
  }

  stripDragPositionGhost(state);
  if (!stripDragUpdateTarget(state)) stripDragFinish(false);
});

els.outputStrip.addEventListener('pointerup', async (ev) => {
  if (!stripDragState || ev.pointerId !== stripDragState.pointerId) return;
  const result = stripDragFinish(true);
  if (!result) return;

  const next = reorderByInsertion(frames, result.fromIndex, result.insertionIndex);
  if (next === frames) return;
  await updateFrames(next);

  // Confirm where it landed.
  const landed = stripFrameById(result.id);
  if (landed) {
    landed.classList.add('dropped');
    landed.addEventListener('animationend', () => landed.classList.remove('dropped'), { once: true });
    landed.scrollIntoView({ block: 'nearest' });
  }
});

els.outputStrip.addEventListener('pointercancel', (ev) => {
  if (stripDragState && ev.pointerId === stripDragState.pointerId) stripDragFinish(false);
});
els.outputStrip.addEventListener('lostpointercapture', (ev) => {
  if (stripDragState && ev.pointerId === stripDragState.pointerId) stripDragFinish(false);
});

// ---------------------------------------------------------------------------
// Capture
// ---------------------------------------------------------------------------
// Downscale a captured frame (data URL) to a 9x8 luminance grid and hash it
// with dHashFromGray. Runs in well under a millisecond per tick; returns null
// if the image cannot be decoded so the dedup check degrades to caption-only.
const DEDUP_GRID_W = 9;
const DEDUP_GRID_H = 8;
let dedupCanvas = null;
function computeFrameHash(url) {
  return new Promise((resolve) => {
    const img = new Image();
    img.onerror = () => resolve(null);
    img.onload = () => {
      try {
        if (!dedupCanvas) dedupCanvas = document.createElement('canvas');
        dedupCanvas.width = DEDUP_GRID_W;
        dedupCanvas.height = DEDUP_GRID_H;
        const ctx = dedupCanvas.getContext('2d', { willReadFrequently: true });
        ctx.drawImage(img, 0, 0, DEDUP_GRID_W, DEDUP_GRID_H);
        const data = ctx.getImageData(0, 0, DEDUP_GRID_W, DEDUP_GRID_H).data;
        const gray = new Uint8Array(DEDUP_GRID_W * DEDUP_GRID_H);
        for (let i = 0; i < gray.length; i++) {
          gray[i] = (data[i * 4] * 299 + data[i * 4 + 1] * 587 + data[i * 4 + 2] * 114) / 1000;
        }
        resolve(dHashFromGray(gray, DEDUP_GRID_W, DEDUP_GRID_H));
      } catch {
        resolve(null);
      }
    };
    img.src = url;
  });
}

function syncAutoModeUI() {
  const mode = els.autoMode?.value || 'caption';
  if (els.intervalField) {
    els.intervalField.hidden = mode !== 'interval';
  }
}

if (els.autoMode) {
  els.autoMode.addEventListener('change', () => {
    syncAutoModeUI();
    if (autoRunning) {
      stopAuto();
    }
  });
  syncAutoModeUI();
}

function checkVideoSwitch(response, frameId) {
  const newVid = response?.videoId;
  if (!newVid || !activeStackMeta?.videoId) return;
  if (newVid === activeStackMeta.videoId) return;
  if (frames.length <= 1) return;
  if (dismissedVideoSwitchFor === newVid) return;
  pendingSwitchFrameId = frameId;
  if (els.videoSwitchText) {
    const title = response.videoTitle || 'Another YouTube video';
    els.videoSwitchText.textContent = `New video detected: ${title}`;
  }
  if (els.videoSwitchBanner) els.videoSwitchBanner.hidden = false;
}

async function appendFrameToActiveStack(response, preset) {
  if (!activeStackId) {
    activeStackId = await getActiveStackId();
  }
  const { frame, blob, count, stack } = await appendCapturedFrame(activeStackId, response, preset, 'sidepanel');
  activeStackMeta = stack;
  const objUrl = URL.createObjectURL(blob);
  if (frame.blobId) frameUrlMap.set(frame.blobId, objUrl);
  const hydrated = { ...frame, url: objUrl };
  frames = [...frames, hydrated];
  syncActiveStackTrigger();
  checkVideoSwitch(response, frame.id);
  if (count >= SOFT_FRAME_WARN) {
    setStatus(`Large stack (${count}+ frames) — consider starting a new stack for faster export`, 'warn');
  }
  return hydrated;
}

async function handleIncomingAutoFrame(response, { isCaptionWatch = false } = {}) {
  if (autoVideoId && response.videoId && response.videoId !== autoVideoId) {
    stopAuto();
    setStatus('Auto stopped — video changed.', 'warn');
    return;
  }
  autoVideoId ||= response.videoId;

  let hash = null;
  if (autoDedupEnabled) {
    hash = await computeFrameHash(response.url);
    const candidate = {
      captionText: response.captionText || '',
      hash,
    };
    if (isDuplicateAutoCapture(lastAutoCapture, candidate)) {
      autoStats.skipped += 1;
      setStatus(
        isCaptionWatch
          ? `Auto · ${autoStats.kept} kept · ${autoStats.skipped} dup skipped`
          : 'Skipped duplicate.',
        'ok'
      );
      return;
    }
    lastAutoCapture = candidate;
  }

  // First-frame Scene rule in caption watch mode when stack is empty
  const defaultType = isCaptionWatch && frames.length === 0
    ? 'keyframe'
    : ($('#defaultCaptureType')?.value || 'subtitle');
  const defaultCrop = getDefaultCrop(defaultType);
  await appendFrameToActiveStack(response, {
    type: defaultType,
    cropTop: defaultCrop.top,
    cropBottom: defaultCrop.bottom,
    hash,
  });
  autoStats.kept += 1;
  renderStrip();
  scheduleExport();
  if (frames.length < SOFT_FRAME_WARN) {
    setStatus(
      isCaptionWatch
        ? `Auto · ${autoStats.kept} kept · ${autoStats.skipped} dup skipped`
        : `Captured #${frames.length}`,
      'ok'
    );
  }
  if (exportMode === 'linestack') {
    requestAnimationFrame(() => {
      const lastFrame = els.outputStrip.querySelector('.strip-frame:last-child');
      lastFrame?.scrollIntoView({ behavior: 'smooth', block: 'end' });
    });
  }
}

async function captureAndStore({ auto = false } = {}) {
  els.captureBtn.disabled = true;
  try {
    if (!auto) setStatus('Capturing…');
    const response = await captureFrame();
    if (auto) {
      await handleIncomingAutoFrame(response, { isCaptionWatch: false });
      return;
    }
    const defaultType = $('#defaultCaptureType')?.value || 'subtitle';
    const defaultCrop = getDefaultCrop(defaultType);
    await appendFrameToActiveStack(response, {
      type: defaultType,
      cropTop: defaultCrop.top,
      cropBottom: defaultCrop.bottom,
    });
    renderStrip();
    scheduleExport();
    if (frames.length < SOFT_FRAME_WARN) {
      setStatus(`Captured #${frames.length}`, 'ok');
    }
  } catch (err) {
    console.error(err);
    setStatus(err.message || String(err), 'warn');
  } finally {
    els.captureBtn.disabled = autoRunning;
  }
}

async function autoTick() {
  if (!autoRunning) return;
  await captureAndStore({ auto: true });
  if (!autoRunning) return;
  const delay = Math.max(0.5, Math.min(60, Number(els.interval.value) || 1)) * 1000;
  autoTimer = setTimeout(autoTick, delay);
}

function stopAuto() {
  autoRunning = false;
  clearTimeout(autoTimer);
  autoTimer = null;
  autoVideoId = null;
  lastAutoCapture = null;
  if (autoWatchTabId !== null) {
    stopCaptionWatch(autoWatchTabId);
    autoWatchTabId = null;
  }
  els.autoBtn.innerHTML = `${ICON('play')}<span class="btxt">Auto</span>`;
  els.autoBtn.classList.add('secondary');
  els.autoBtn.classList.remove('auto-btn--active');
  els.captureBtn.disabled = false;
}

async function startAuto() {
  autoRunning = true;
  autoVideoId = null;
  lastAutoCapture = null;
  autoStats = { kept: 0, skipped: 0 };
  els.autoBtn.innerHTML = `${ICON('stop')}<span class="btxt">Stop</span>`;
  els.autoBtn.classList.remove('secondary');
  els.autoBtn.classList.add('auto-btn--active');
  els.captureBtn.disabled = true;

  const mode = els.autoMode?.value || 'caption';
  if (mode === 'caption') {
    try {
      const res = await startCaptionWatch({ debounceMs: 350, maxWaitMs: 1500 });
      if (!autoRunning) {
        stopCaptionWatch(res.tabId);
        return;
      }
      autoWatchTabId = res.tabId || null;
      if (res.captionsEnabled === false) {
        setStatus('Waiting for captions — turn on CC in YouTube', 'warn');
      } else {
        setStatus('Auto · Watching captions…', 'ok');
      }
    } catch (err) {
      stopAuto();
      setStatus(err.message || String(err), 'warn');
    }
    return;
  }
  autoTick();
}

chrome.runtime.onMessage.addListener((message) => {
  if (!autoRunning) return;
  if (message?.action === 'caption-frame-captured' && message.frame) {
    handleIncomingAutoFrame(message.frame, { isCaptionWatch: true }).catch((err) => {
      console.error(err);
      setStatus(err.message || String(err), 'warn');
    });
  } else if (message?.action === 'caption-watch-state' && message.active === false) {
    stopAuto();
    if (message.reason === 'navigated') {
      setStatus('Auto stopped — video changed.', 'warn');
    }
  }
});

window.addEventListener('beforeunload', () => {
  if (autoRunning) stopAuto();
});

els.captureBtn.addEventListener('click', captureAndStore);
els.autoBtn.addEventListener('click', () => (autoRunning ? stopAuto() : startAuto()));

// ---------------------------------------------------------------------------
// Upload / paste / drop images
// ---------------------------------------------------------------------------
async function uploadFiles(files) {
  const imgs = [...files].filter((f) => f.type.startsWith('image/'));
  if (!imgs.length) {
    setStatus('Drop an image file (PNG, JPEG, or WebP).', 'warn');
    return;
  }
  els.uploadBtn.disabled = true;
  try {
    setStatus(`Adding ${imgs.length} image${imgs.length > 1 ? 's' : ''}…`);
    for (const f of imgs) {
      const { url, width, height } = await readImageFile(f);
      await appendFrameToActiveStack(
        { url, blob: f, width, height, hasCaption: false, captionText: '' },
        { type: 'keyframe', cropTop: 0, cropBottom: 0 }
      );
    }
    renderStrip();
    scheduleExport();
    setStatus(`Added ${imgs.length} image${imgs.length > 1 ? 's' : ''} (${frames.length}).`, 'ok');
  } catch (err) {
    console.error(err);
    setStatus(err.message || String(err), 'warn');
  } finally {
    els.uploadBtn.disabled = false;
  }
}

els.uploadBtn.addEventListener('click', () => els.uploadInput.click());
els.uploadInput.addEventListener('change', () => {
  const files = els.uploadInput.files;
  if (files && files.length) uploadFiles(files);
  els.uploadInput.value = '';
});

const appEl = $('.app');
window.addEventListener('dragover', (ev) => {
  if (ev.dataTransfer && [...ev.dataTransfer.types].includes('Files')) {
    ev.preventDefault();
    appEl.classList.add('dragover');
  }
});
window.addEventListener('dragleave', (ev) => {
  if (!ev.relatedTarget || !appEl.contains(ev.relatedTarget)) appEl.classList.remove('dragover');
});
window.addEventListener('drop', async (ev) => {
  ev.preventDefault();
  appEl.classList.remove('dragover');
  const files = ev.dataTransfer?.files ? [...ev.dataTransfer.files] : [];
  if (files.length) await uploadFiles(files);
});

window.addEventListener('paste', async (ev) => {
  const t = ev.target;
  if (t && t.closest && t.closest('input, textarea, select, [contenteditable="true"]')) return;
  const items = ev.clipboardData?.items;
  if (!items) return;
  const files = [];
  for (const it of items) {
    if (it.kind === 'file') {
      const f = it.getAsFile();
      if (f) files.push(f);
    }
  }
  if (!files.length) return;
  ev.preventDefault();
  await uploadFiles(files);
});

// ---------------------------------------------------------------------------
// Export rendering (debounced)
// ---------------------------------------------------------------------------
let exportTimer = null;
function scheduleExport() {
  previewToken += 1;
  clearTimeout(exportTimer);
  const delay = exportMode === 'linestack' && previewView === 'final'
    ? (frames.length > 40 ? 350 : 150)
    : 300;
  exportTimer = setTimeout(runExport, delay);
}

function hasExportableFrames() {
  return frames.some((f) => f.kind !== 'divider');
}

function lineStackInputs() {
  return frames.map((f) =>
    f.kind === 'divider'
      ? {
          isDivider: true,
          kind: 'divider',
          dividerStyle: f.dividerStyle || 'hairline',
          dividerLabel: f.dividerLabel || '',
          dividerHeight: f.dividerHeight || 36,
        }
      : {
          source: f.url,
          isKeyframe: f.type === 'keyframe',
          cropTop: f.cropTop,
          cropBottom: f.cropBottom,
          captionText: f.captionText,
          hasBakedCaption: f.hasBakedCaption,
          captionScale: f.captionScale,
        }
  );
}

function collageInputs() {
  return frames
    .filter((f) => f.kind !== 'divider')
    .map((f) => ({
      source: f.url,
      view: f.view,
      block: f.block,
      captionText: f.captionText,
      hasBakedCaption: f.hasBakedCaption,
      captionScale: f.captionScale,
    }));
}

function revokeFinalPageUrls() {
  for (const url of finalPageUrls) URL.revokeObjectURL(url);
  finalPageUrls = [];
}

function formatByteSize(bytes) {
  if (!Number.isFinite(bytes)) return '';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function exportMimeType() {
  return els.exportFormat?.value || 'image/png';
}

function exportExt(mime) {
  if (mime === 'image/png') return 'png';
  if (mime === 'image/webp') return 'webp';
  return 'jpg';
}

function exportFilename(mode, width, mime, pageIndex = 0, totalPages = 1) {
  const rawTitle = frames.find((f) => f.videoTitle)?.videoTitle || '';
  const slug = rawTitle
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
  const base = slug || 'youtube';
  const pageSuffix = totalPages > 1 ? `-p${String(pageIndex + 1).padStart(2, '0')}` : '';
  return `${base}-${mode}-${width}px${pageSuffix}.${exportExt(mime)}`;
}

function applyStripStyleTokens(inner) {
  if (!inner) return;
  const preset = STYLE_PRESETS[styleState.preset] || STYLE_PRESETS.seamless;
  const isStyled = styleState.preset !== 'seamless' || styleState.margin > 0 || styleState.frameGap > 0 || styleState.borderRadius > 0;
  inner.dataset.styled = isStyled ? 'true' : 'false';
  inner.style.setProperty('--preview-bg', isStyled ? preset.backgroundColor : 'transparent');
  inner.style.setProperty('--preview-pad', `${Math.round(styleState.margin * 0.4)}px`);
  inner.style.setProperty('--preview-gap', `${Math.round(styleState.frameGap * 0.5)}px`);
  inner.style.setProperty('--preview-radius', `${Math.round(styleState.borderRadius * 0.5)}px`);
}

function buildStyleCfg() {
  const preset = STYLE_PRESETS[styleState.preset] || STYLE_PRESETS.seamless;
  const autoTitle = frames.find((f) => f.videoTitle)?.videoTitle || '';
  const channel = frames.find((f) => f.channelName)?.channelName || '';
  const tsRange = styleState.showTimestamps ? formatTimestampRange(frames) : '';
  const subtitleParts = [channel, tsRange].filter(Boolean);
  return {
    preset: styleState.preset,
    backgroundColor: preset.backgroundColor,
    inkColor: preset.inkColor,
    mutedColor: preset.mutedColor,
    fontFamily: preset.fontFamily,
    frameBorderColor: preset.frameBorderColor,
    margin: styleState.margin,
    frameGap: styleState.frameGap,
    borderRadius: styleState.borderRadius,
    watermarkPosition: styleState.watermarkPosition,
    watermarkOpacity: styleState.watermarkOpacity,
    header: styleState.headerEnabled
      ? {
          enabled: true,
          title: styleState.headerTitle.trim() || autoTitle,
          subtitle: subtitleParts.join(' · '),
        }
      : null,
    footer: styleState.footerEnabled
      ? {
          enabled: true,
          text: tsRange || autoTitle,
        }
      : null,
  };
}

function collageCfg(overrides = {}) {
  const style = buildStyleCfg();
  return {
    layout: $('#collageLayout').value,
    columns: Number($('#collageColumns').value) || 2,
    cellAspect: Number($('#collageAspect').value) || 16 / 9,
    outputWidth: Number($('#collageWidth').value) || 1080,
    gap: Number($('#collageGap').value) || 0,
    backgroundColor: $('#collageBg').value,
    cornerRadius: Number($('#collageRadius').value) || 0,
    margin: style.margin,
    header: style.header,
    footer: style.footer,
    inkColor: style.inkColor,
    mutedColor: style.mutedColor,
    fontFamily: style.fontFamily,
    watermarkText: $('#stackWatermark').value.trim(),
    watermarkPosition: style.watermarkPosition,
    watermarkOpacity: style.watermarkOpacity,
    format: exportMimeType(),
    returnLayout: true,
    ...overrides,
  };
}

function stackCfg(overrides = {}) {
  const style = buildStyleCfg();
  return {
    outputWidth: Number($('#stackWidth').value),
    bottomKeepRatio: 0.2, // default fallback; per-frame cropTop/cropBottom overrides
    watermarkText: $('#stackWatermark').value.trim(),
    jpgQuality: 0.92,
    format: exportMimeType(),
    ...style,
    ...overrides,
  };
}

function setExportAvailable(available) {
  els.downloadExportBtn.disabled = !available;
  if (els.copyBtn) els.copyBtn.disabled = !available;
  if (els.shareXBtn) els.shareXBtn.disabled = !available;
  if (els.shareFbBtn) els.shareFbBtn.disabled = !available;
}

async function runExport() {
  if (!hasExportableFrames()) {
    setExportAvailable(false);
    revokeFinalPageUrls();
    syncViewVisibility();
    return;
  }

  const token = previewToken;
  const gen = ++renderGeneration;
  try {
    if (exportMode === 'linestack') {
      setExportAvailable(true);
      if (previewView !== 'final') {
        const frameCount = frames.filter((f) => f.kind !== 'divider').length;
        els.previewLabel.textContent = `${frameCount} frame${frameCount === 1 ? '' : 's'}`;
        return;
      }
      els.previewLabel.textContent = 'Rendering…';
      const cfg = stackCfg();
      const blobs = await renderLineStack(lineStackInputs(), cfg);
      if (token !== previewToken || gen !== renderGeneration) return;
      lastStackBlobs = blobs;
      revokeFinalPageUrls();
      finalPageUrls = blobs.map((b) => URL.createObjectURL(b));
      if (activePreviewPage >= finalPageUrls.length) activePreviewPage = 0;
      showPreviewPage(activePreviewPage);
      syncViewVisibility();

      const activeBlob = blobs[activePreviewPage];
      if (activeBlob && finalPageUrls[activePreviewPage]) {
        const img = document.getElementById('previewImg');
        if (img) {
          img.onload = () => {
            if (gen !== renderGeneration) return;
            const totalKb = formatByteSize(blobs.reduce((s, b) => s + b.size, 0));
            els.previewLabel.textContent = `${img.naturalWidth} × ${img.naturalHeight} px · ${blobs.length} page${blobs.length > 1 ? 's' : ''} · ${totalKb}`;
          };
        }
      }
    } else {
      const result = await renderCollage(collageInputs(), collageCfg());
      if (token !== previewToken || gen !== renderGeneration || !result) return;
      lastCollageBlob = result.blob;
      lastCollageLayout = { layout: result.layout, width: result.width, height: result.height };

      const img = document.getElementById('previewImg');
      if (img) {
        const nextUrl = URL.createObjectURL(result.blob);
        const oldUrl = previewUrl;
        img.onload = () => { if (oldUrl && oldUrl !== nextUrl) URL.revokeObjectURL(oldUrl); };
        previewUrl = nextUrl;
        img.src = nextUrl;
      }
      buildBlockOverlay();
      setExportAvailable(true);
      els.previewLabel.textContent = `${result.width} × ${Math.round(result.height)} px · ${formatByteSize(result.blob.size)}`;
    }
  } catch (err) {
    if (token !== previewToken || gen !== renderGeneration) return;
    console.error(err);
    setStatus(`Export failed: ${err.message || err}`, 'warn');
  }
}

// ---------------------------------------------------------------------------
// Collage block overlay
// ---------------------------------------------------------------------------
function buildBlockOverlay() {
  const overlay = document.getElementById('blockOverlay');
  if (!overlay || !lastCollageLayout || exportMode !== 'collage') {
    if (overlay) overlay.innerHTML = '';
    return;
  }
  const isMasonry = $('#collageLayout').value === 'masonry';
  const W = lastCollageLayout.width;
  const H = lastCollageLayout.height;
  overlay.innerHTML = lastCollageLayout.layout
    .map((cell) => {
      const frame = frames[cell.index];
      if (!frame) return '';
      const sel = frame.id === selectedId;
      const dragging = dragState && dragState.id === frame.id;
      const left = (cell.x / W) * 100;
      const top = (cell.y / H) * 100;
      const w = (cell.w / W) * 100;
      const h = (cell.h / H) * 100;
      const pos = String(cell.index + 1).padStart(2, '0');
      const handles = isMasonry
        ? `<span class="bh bh-e" data-edge="e"></span>
           <span class="bh bh-s" data-edge="s"></span>
           <span class="bh bh-se" data-edge="se"></span>`
        : '';
      const cue = dragging && dragCueText ? `<span class="block-box__cue">${dragCueText}</span>` : '';
      return `<div class="block-box ${sel ? 'selected' : ''} ${dragging ? 'dragging' : ''}" data-index="${cell.index}" style="left:${left}%;top:${top}%;width:${w}%;height:${h}%">
        <span class="block-box__grip" title="Drag to reorder">⠿ #${pos}</span>
        <button type="button" class="block-box__edit" data-action="edit-block" title="Edit block">Edit</button>
        ${cue}
        ${handles}
      </div>`;
    })
    .join('');
}

// Block overlay pointer events (collage drag)
els.previewContainer.addEventListener('pointerdown', (ev) => {
  if (exportMode !== 'collage') return;
  const editBtn = ev.target.closest('[data-action="edit-block"]');
  const box = ev.target.closest('.block-box');
  if (!box) return;
  const index = Number(box.dataset.index);
  const f = frames[index];
  if (!f) return;

  if (editBtn) {
    ev.preventDefault();
    ev.stopPropagation();
    selectedId = f.id;
    setBlockEditorCollapsed(false);
    syncBlockEditor();
    buildBlockOverlay();
    return;
  }

  const grip = ev.target.closest('.block-box__grip');
  const edge = ev.target.closest('.bh');
  
  selectedId = f.id;
  syncBlockEditor();
  buildBlockOverlay();
  
  if (grip) {
    reorderState = {
      fromIndex: index,
      startX: ev.clientX,
      startY: ev.clientY,
      moved: false,
      insertionIndex: index,
    };
    ev.preventDefault();
    els.previewContainer.setPointerCapture?.(ev.pointerId);
    return;
  }
  
  if (edge) {
    const img = document.getElementById('previewImg');
    if (!img || !lastCollageLayout) return;
    const scale = lastCollageLayout.width / img.getBoundingClientRect().width;
    const cell = lastCollageLayout.layout[index];
    dragState = {
      id: f.id,
      index,
      box,
      mode: edge.dataset.edge,
      startX: ev.clientX,
      startY: ev.clientY,
      startSpan: f.block.colSpan,
      startHeight: f.block.heightScale,
      scale,
      cols: Number($('#collageColumns').value) || 2,
      cellUnit: (lastCollageLayout.width - (Number($('#collageGap').value) || 0) * (Number($('#collageColumns').value) + 1)) / (Number($('#collageColumns').value) || 1),
      baseHOutput: cell ? cell.h / (f.block.heightScale || 1) : 200,
      cellW: cell ? cell.w : 200,
      cellH: cell ? cell.h : 200,
      moved: false,
    };
    ev.preventDefault();
    els.previewContainer.setPointerCapture?.(ev.pointerId);
    return;
  }
  
  const img = document.getElementById('previewImg');
  if (!img || !lastCollageLayout) return;
  const cell = lastCollageLayout.layout[index];
  if (!cell) return;
  const scale = lastCollageLayout.width / img.getBoundingClientRect().width;
  dragState = {
    id: f.id,
    index,
    box,
    mode: 'pan',
    startX: ev.clientX,
    startY: ev.clientY,
    startOffX: f.view.offsetX,
    startOffY: f.view.offsetY,
    scale,
    cellW: cell.w / scale,
    cellH: cell.h / scale,
    moved: false,
  };
  ev.preventDefault();
  els.previewContainer.setPointerCapture?.(ev.pointerId);
});

els.previewContainer.addEventListener('pointermove', (ev) => {
  if (reorderState) {
    const distance = Math.hypot(ev.clientX - reorderState.startX, ev.clientY - reorderState.startY);
    if (distance < 6) return;
    reorderState.moved = true;
    $$('.block-box', els.previewContainer).forEach((b) => b.classList.remove('insert-before', 'insert-after'));
    const target = document.elementFromPoint(ev.clientX, ev.clientY)?.closest('.block-box');
    if (!target) return;
    const tidx = Number(target.dataset.index);
    const ins = insertionIndexForPoint(tidx, target.getBoundingClientRect(), ev.clientX, ev.clientY);
    reorderState.insertionIndex = ins;
    target.classList.add(ins === tidx ? 'insert-before' : 'insert-after');
    const source = $(`.block-box[data-index="${reorderState.fromIndex}"]`, els.previewContainer);
    if (source) source.classList.add('reorder-source');
    return;
  }
  if (!dragState) return;
  const f = frames.find((x) => x.id === dragState.id);
  if (!f) return;
  const dxCss = ev.clientX - dragState.startX;
  const dyCss = ev.clientY - dragState.startY;
  
  if (dragState.mode === 'pan') {
    const offsetX = Math.max(-1, Math.min(1, dragState.startOffX + (dxCss / Math.max(1, dragState.cellW)) * 2));
    const offsetY = Math.max(-1, Math.min(1, dragState.startOffY + (dyCss / Math.max(1, dragState.cellH)) * 2));
    dragState.moved = true;
    els.blockOffsetX.value = offsetX;
    els.blockOffsetY.value = offsetY;
    dragCueText = `⤢ ${offsetX.toFixed(2)}, ${offsetY.toFixed(2)}`;
    updateLiveCue();
    patchSelectedView({ offsetX, offsetY }, { rerender: false });
    scheduleLiveRender();
  } else {
    const patch = {};
    if (dragState.mode.includes('e') || dragState.mode.includes('se')) {
      const dxOut = dxCss * dragState.scale;
      const spanDelta = Math.round(dxOut / dragState.cellUnit);
      patch.colSpan = Math.max(1, Math.min(dragState.cols, dragState.startSpan + spanDelta));
    }
    if (dragState.mode.includes('s')) {
      const dyOut = dyCss * dragState.scale;
      patch.heightScale = Math.max(0.4, Math.min(2.5, dragState.startHeight + dyOut / Math.max(1, dragState.baseHOutput)));
      patch.heightScale = Math.round(patch.heightScale * 20) / 20;
    }
    dragState.moved = true;
    dragCueText = `${patch.colSpan ?? f.block.colSpan} col · ${Number(patch.heightScale ?? f.block.heightScale).toFixed(2)}×`;
    updateLiveCue();
    patchSelectedBlock(patch, { rerender: false });
    scheduleLiveRender();
  }
});

let liveRenderPending = false;
let liveRenderBusy = false;
function scheduleLiveRender() {
  if (liveRenderPending) return;
  liveRenderPending = true;
  requestAnimationFrame(runLiveRender);
}

async function runLiveRender() {
  liveRenderPending = false;
  if (!dragState || liveRenderBusy || exportMode !== 'collage') return;
  liveRenderBusy = true;
  try {
    const result = await renderCollage(
      frames.map((f) => ({
        source: f.url, view: f.view, block: f.block,
        captionText: f.captionText, hasBakedCaption: f.hasBakedCaption, captionScale: f.captionScale,
      })),
      collageCfg()
    );
    if (!result || !dragState) return;
    lastCollageBlob = result.blob;
    lastCollageLayout = { layout: result.layout, width: result.width, height: result.height };
    const img = document.getElementById('previewImg');
    if (img) {
      const nextUrl = URL.createObjectURL(result.blob);
      const oldUrl = previewUrl;
      img.onload = () => { if (oldUrl && oldUrl !== nextUrl) URL.revokeObjectURL(oldUrl); };
      previewUrl = nextUrl;
      img.src = nextUrl;
    }
    buildBlockOverlay();
    if (dragState) {
      const box = document.querySelector(`.block-box[data-index="${dragState.index}"]`);
      if (box) {
        dragState.box = box;
        box.classList.add('dragging', 'selected');
      }
    }
  } catch (err) {
    console.error(err);
  } finally {
    liveRenderBusy = false;
  }
}

function updateLiveCue() {
  if (!dragState || !dragState.box) return;
  let cue = dragState.box.querySelector('.block-box__cue');
  if (!cue) {
    cue = document.createElement('span');
    cue.className = 'block-box__cue';
    dragState.box.appendChild(cue);
  }
  cue.textContent = dragCueText;
  dragState.box.classList.add('dragging', 'selected');
}

function endDrag() {
  if (!dragState) return;
  dragState = null;
  dragCueText = '';
  buildBlockOverlay();
}

async function endPointer(ev, { cancel = false } = {}) {
  if (reorderState) {
    const state = reorderState;
    reorderState = null;
    if (!cancel && state.moved) await updateFrames(reorderByInsertion(frames, state.fromIndex, state.insertionIndex));
    else buildBlockOverlay();
    els.previewContainer.releasePointerCapture?.(ev.pointerId);
    return;
  }
  endDrag();
}

els.previewContainer.addEventListener('pointerup', (ev) => endPointer(ev));
els.previewContainer.addEventListener('pointercancel', (ev) => endPointer(ev, { cancel: true }));
window.addEventListener('keydown', (ev) => {
  if (ev.key === 'Escape' && reorderState) {
    reorderState = null;
    buildBlockOverlay();
  }
});

// ---------------------------------------------------------------------------
// Collage block editor
// ---------------------------------------------------------------------------
function selectedFrame() {
  return frames.find((f) => f.id === selectedId) || null;
}

// Compact readout for the collapsed zoom/pan group so a non-default view
// is still visible without expanding it.
function viewSummaryText(view) {
  const zoom = Number(view?.zoom ?? 1);
  const x = Number(view?.offsetX ?? 0);
  const y = Number(view?.offsetY ?? 0);
  if (Math.abs(zoom - 1) < 1e-3 && Math.abs(x) < 1e-3 && Math.abs(y) < 1e-3) return 'default';
  return `${zoom.toFixed(2)}× · ${x.toFixed(2)}, ${y.toFixed(2)}`;
}

function syncViewSummary(f) {
  if (els.blockViewSummary) els.blockViewSummary.textContent = viewSummaryText(f?.view);
}

function syncBlockEditor() {
  const f = selectedFrame();
  if (!f || exportMode !== 'collage') {
    els.blockEditor.hidden = true;
    return;
  }
  const pos = frames.findIndex((x) => x.id === f.id) + 1;
  const isMasonry = $('#collageLayout').value === 'masonry';
  els.blockEditor.hidden = false;
  els.blockTitle.textContent = `Block #${String(pos).padStart(2, '0')}`;
  els.blockSizeGroup.style.display = isMasonry ? '' : 'none';
  const maxSpan = Math.max(1, Math.min(6, Number($('#collageColumns').value) || 1));
  els.blockSpan.max = String(maxSpan);
  els.blockSpan.value = Math.min(maxSpan, f.block.colSpan);
  els.spanLabel.textContent = `${els.blockSpan.value}`;
  els.blockHeight.value = f.block.heightScale;
  els.heightLabel.textContent = `${Number(f.block.heightScale).toFixed(2)}×`;
  els.blockZoom.value = f.view.zoom;
  els.zoomLabel.textContent = `${Number(f.view.zoom).toFixed(2)}×`;
  els.blockOffsetX.value = f.view.offsetX;
  els.blockOffsetY.value = f.view.offsetY;
  syncViewSummary(f);
  els.frameCaption.value = f.captionText || '';
  els.frameCaption.disabled = Boolean(f.hasBakedCaption);
  els.frameCaptionHint.textContent = f.hasBakedCaption ? 'captured in image' : '';
  els.frameType.value = f.type;
  els.frameCaptionScale.value = f.captionScale || 1;
  els.frameCaptionScale.disabled = Boolean(f.hasBakedCaption);
  els.frameCaptionScaleLabel.textContent = `${Number(f.captionScale || 1).toFixed(1)}×`;
  els.frameEarlier.disabled = pos <= 1;
  els.frameLater.disabled = pos >= frames.length;
}

async function patchSelectedBlock(patch, { rerender = true } = {}) {
  const f = selectedFrame();
  if (!f) return;
  frames = frames.map((x) => (x.id === f.id ? { ...x, block: { ...x.block, ...patch } } : x));
  await saveFrames(frames);
  const cur = selectedFrame();
  if (cur) {
    els.spanLabel.textContent = `${cur.block.colSpan}`;
    els.heightLabel.textContent = `${Number(cur.block.heightScale).toFixed(2)}×`;
  }
  if (rerender) scheduleExport();
}

async function patchSelectedView(patch, { rerender = true } = {}) {
  const f = selectedFrame();
  if (!f) return;
  frames = frames.map((x) => (x.id === f.id ? { ...x, view: { ...x.view, ...patch } } : x));
  await saveFrames(frames);
  const cur = selectedFrame();
  if (cur) {
    els.zoomLabel.textContent = `${Number(cur.view.zoom).toFixed(2)}×`;
    syncViewSummary(cur);
  }
  if (rerender) scheduleExport();
}

async function patchSelectedFrame(patch) {
  const f = selectedFrame();
  if (!f) return;
  await updateFrames(frames.map((x) => (x.id === f.id ? { ...x, ...patch } : x)));
  syncBlockEditor();
}

els.blockZoom.addEventListener('input', () => patchSelectedView({ zoom: Number(els.blockZoom.value) }));
els.blockOffsetX.addEventListener('input', () => patchSelectedView({ offsetX: Number(els.blockOffsetX.value) }));
els.blockOffsetY.addEventListener('input', () => patchSelectedView({ offsetY: Number(els.blockOffsetY.value) }));
els.blockSpan.addEventListener('input', () => {
  els.spanLabel.textContent = `${els.blockSpan.value}`;
  patchSelectedBlock({ colSpan: Number(els.blockSpan.value) });
});
els.blockHeight.addEventListener('input', () => {
  els.heightLabel.textContent = `${Number(els.blockHeight.value).toFixed(2)}×`;
  patchSelectedBlock({ heightScale: Number(els.blockHeight.value) });
});
els.blockReset.addEventListener('click', async () => {
  const f = selectedFrame();
  if (!f) return;
  frames = frames.map((x) => (x.id === f.id
    ? { ...x, view: { zoom: 1, offsetX: 0, offsetY: 0 }, block: { colSpan: 1, heightScale: 1 } }
    : x));
  await saveFrames(frames);
  syncBlockEditor();
  scheduleExport();
});

els.frameCaption.addEventListener('change', () => patchSelectedFrame({ captionText: els.frameCaption.value.trim() }));
els.frameType.addEventListener('change', () => patchSelectedFrame({ type: els.frameType.value }));
els.frameCaptionScale.addEventListener('input', () => {
  const value = Number(els.frameCaptionScale.value);
  els.frameCaptionScaleLabel.textContent = `${value.toFixed(1)}×`;
  patchSelectedFrame({ captionScale: value });
});
els.frameEarlier.addEventListener('click', () => {
  const index = frames.findIndex((f) => f.id === selectedId);
  if (index > 0) updateFrames(move(frames, index, index - 1));
});
els.frameLater.addEventListener('click', () => {
  const index = frames.findIndex((f) => f.id === selectedId);
  if (index >= 0 && index < frames.length - 1) updateFrames(move(frames, index, index + 1));
});
els.frameDelete.addEventListener('click', () => {
  const index = frames.findIndex((f) => f.id === selectedId);
  if (index < 0) return;
  const next = frames.filter((_, i) => i !== index);
  selectedId = next[Math.min(index, next.length - 1)]?.id || null;
  updateFrames(next);
});

els.blockClose.addEventListener('click', () => {
  selectedId = null;
  syncBlockEditor();
  buildBlockOverlay();
});

// Collapse the editor down to its header so it stops covering the collage.
// The choice persists across block selections; the DOM is static so the
// class survives syncBlockEditor().
let blockEditorCollapsed = false;
function setBlockEditorCollapsed(collapsed) {
  blockEditorCollapsed = collapsed;
  els.blockEditor.classList.toggle('is-collapsed', collapsed);
  els.blockCollapse.setAttribute('aria-expanded', String(!collapsed));
  els.blockCollapse.title = collapsed ? 'Expand' : 'Collapse';
}
els.blockCollapse.addEventListener('click', (ev) => {
  ev.stopPropagation();
  setBlockEditorCollapsed(!blockEditorCollapsed);
});
// The title row doubles as a toggle; the action buttons opt out.
els.blockHead.addEventListener('click', (ev) => {
  if (ev.target.closest('.block-editor__head-actions')) return;
  setBlockEditorCollapsed(!blockEditorCollapsed);
});

$('#collageLayout').addEventListener('change', syncBlockEditor);
$('#collageColumns').addEventListener('input', syncBlockEditor);

// ---------------------------------------------------------------------------
// Type-bound crop inputs (Top%/Bot% default values based on type)
// ---------------------------------------------------------------------------
let savedVisCropTop = 0;
let savedVisCropBot = 0;
let savedSubCropTop = Number($('#defaultCropTop')?.value) || 80;
let savedSubCropBot = Number($('#defaultCropBottom')?.value) || 0;

function syncCropInputsToType() {
  const type = $('#defaultCaptureType')?.value;
  const topInput = $('#defaultCropTop');
  const botInput = $('#defaultCropBottom');
  if (!topInput || !botInput) return;

  if (type === 'keyframe') {
    // Scene: force 0/0 and disable (Scene never crops)
    topInput.value = '0';
    botInput.value = '0';
    topInput.disabled = true;
    botInput.disabled = true;
  } else {
    // SUB: show saved SUB values and enable
    topInput.value = String(savedSubCropTop);
    botInput.value = String(savedSubCropBot);
    topInput.disabled = false;
    botInput.disabled = false;
  }
}

// Save SUB crop values whenever they change (Scene is always 0/0, disabled)
$('#defaultCropTop')?.addEventListener('input', () => {
  const type = $('#defaultCaptureType')?.value;
  if (type !== 'keyframe') savedSubCropTop = Number($('#defaultCropTop').value) || 0;
});
$('#defaultCropBottom')?.addEventListener('input', () => {
  const type = $('#defaultCaptureType')?.value;
  if (type !== 'keyframe') savedSubCropBot = Number($('#defaultCropBottom').value) || 0;
});

$('#defaultCaptureType')?.addEventListener('change', syncCropInputsToType);
// Apply on boot
syncCropInputsToType();

// ---------------------------------------------------------------------------
// Export settings -> live preview
// ---------------------------------------------------------------------------
const stackControls = ['#stackWidth', '#stackWatermark', '#defaultCropTop', '#defaultCropBottom', '#defaultCaptureType'];
const collageControls = ['#collageLayout', '#collageColumns', '#collageAspect', '#collageWidth', '#collageGap', '#collageRadius', '#collageBg'];
[...stackControls, ...collageControls].forEach((sel) => {
  const el = $(sel);
  if (el) el.addEventListener('input', () => {
    scheduleExport();
    // Settings that need strip re-render
    if (exportMode === 'linestack' && ['#stackWatermark', '#defaultCropTop', '#defaultCropBottom', '#defaultCaptureType'].includes(sel)) {
      renderStrip();
      const inner = document.getElementById('stripInner');
      if (inner) inner.style.width = `${previewZoom * 100}%`;
    }
  });
});

// ---------------------------------------------------------------------------
// Downloads
// ---------------------------------------------------------------------------
els.downloadExportBtn.addEventListener('click', async () => {
  if (!hasExportableFrames()) {
    setStatus('Add at least one frame before exporting.', 'warn');
    return;
  }
  const mime = exportMimeType();
  if (exportMode === 'linestack') {
    setStatus('Rendering LineStack…');
    try {
      const cfg = stackCfg({ format: mime });
      const blobs = await renderLineStack(lineStackInputs(), cfg);
      lastStackBlobs = blobs;
      blobs.forEach((blob, i) => {
        downloadBlob(blob, exportFilename('linestack', cfg.outputWidth, mime, i, blobs.length));
      });
      setStatus(`Downloaded ${blobs.length} page${blobs.length > 1 ? 's' : ''}`, 'ok');
    } catch (err) {
      console.error(err);
      setStatus(`Export failed: ${err.message || err}`, 'warn');
    }
  } else {
    try {
      const cfg = collageCfg({ format: mime, returnLayout: false });
      const blob = mime === 'image/jpeg' && lastCollageBlob
        ? lastCollageBlob
        : await renderCollage(collageInputs(), cfg);
      downloadBlob(blob, exportFilename('collage', cfg.outputWidth, mime));
      setStatus('Downloaded collage!', 'ok');
    } catch (err) {
      console.error(err);
      setStatus(`Export failed: ${err.message || err}`, 'warn');
    }
  }
});

// ---------------------------------------------------------------------------
// Share helpers — get the rendered blob for copy/share actions
// ---------------------------------------------------------------------------
async function getExportBlob(overrides = {}) {
  if (!hasExportableFrames()) return { blob: null, totalPages: 0, filename: '', mime: 'image/png' };
  const mime = overrides.format || exportMimeType();
  if (exportMode === 'linestack') {
    setStatus('Rendering…');
    const cfg = stackCfg({ ...overrides, format: mime });
    const blobs = await renderLineStack(lineStackInputs(), cfg);
    if (!overrides.format) lastStackBlobs = blobs;
    const pageIdx = previewView === 'final' && activePreviewPage < blobs.length ? activePreviewPage : 0;
    return {
      blob: blobs[pageIdx],
      totalPages: blobs.length,
      filename: exportFilename('linestack', cfg.outputWidth, mime, pageIdx, blobs.length),
      mime,
    };
  }
  const cfg = collageCfg({ ...overrides, format: mime, returnLayout: false });
  const blob = !overrides.format && mime === 'image/jpeg' && lastCollageBlob
    ? lastCollageBlob
    : await renderCollage(collageInputs(), cfg);
  return {
    blob,
    totalPages: 1,
    filename: exportFilename('collage', cfg.outputWidth, mime),
    mime,
  };
}

let copyResetTimer = null;
async function copyExportToClipboard() {
  if (!frames.length) {
    setStatus('Nothing to copy yet.', 'warn');
    return;
  }
  if (els.copyBtn) els.copyBtn.dataset.state = 'working';
  try {
    // Always encode PNG directly for Clipboard API (JPEG/WebP rejected by Chromium)
    const { blob, totalPages } = await getExportBlob({ format: 'image/png' });
    if (!blob) {
      setStatus('Nothing to copy yet.', 'warn');
      if (els.copyBtn) els.copyBtn.dataset.state = 'error';
      return;
    }
    await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
    if (els.copyBtn) {
      els.copyBtn.dataset.state = 'copied';
      clearTimeout(copyResetTimer);
      copyResetTimer = setTimeout(() => {
        if (els.copyBtn) els.copyBtn.dataset.state = 'idle';
      }, 1500);
    }
    setStatus(
      totalPages > 1 ? `Copied page 1 of ${totalPages} (use Download for all pages)` : 'Copied to clipboard!',
      'ok'
    );
  } catch (err) {
    console.error(err);
    if (els.copyBtn) els.copyBtn.dataset.state = 'error';
    const msg = String(err?.name || err?.message || err);
    if (msg.includes('NotAllowedError') || msg.toLowerCase().includes('focus')) {
      setStatus('Focus panel to copy, or use Download', 'warn');
    } else {
      setStatus(`Copy failed: ${err.message || err}`, 'warn');
    }
  }
}

if (els.copyBtn) {
  els.copyBtn.addEventListener('click', copyExportToClipboard);
}

// Share to X (Twitter)
if (els.shareXBtn) {
  els.shareXBtn.addEventListener('click', async () => {
    try {
      const { blob, filename } = await getExportBlob();
      if (!blob) { setStatus('Nothing to share yet.', 'warn'); return; }
      const file = new File([blob], filename, { type: 'image/jpeg' });
      if (navigator.canShare && navigator.canShare({ files: [file] })) {
        try {
          await navigator.share({ files: [file], title: 'YouTube LineStack' });
          setStatus('Shared!', 'ok');
          return;
        } catch (err) {
          if (err.name === 'AbortError') return;
        }
      }
      // Fallback: open X compose in new tab
      window.open('https://twitter.com/intent/tweet?text=Check+out+my+YouTube+LineStack!', '_blank');
      downloadBlob(blob, filename);
      setStatus('Downloaded — attach the image to your post.', 'warn');
    } catch (err) {
      console.error(err);
      setStatus(`Share failed: ${err.message || err}`, 'warn');
    }
  });
}

// Share to Facebook
if (els.shareFbBtn) {
  els.shareFbBtn.addEventListener('click', async () => {
    try {
      const { blob, filename } = await getExportBlob();
      if (!blob) { setStatus('Nothing to share yet.', 'warn'); return; }
      const file = new File([blob], filename, { type: 'image/jpeg' });
      if (navigator.canShare && navigator.canShare({ files: [file] })) {
        try {
          await navigator.share({ files: [file], title: 'YouTube LineStack' });
          setStatus('Shared!', 'ok');
          return;
        } catch (err) {
          if (err.name === 'AbortError') return;
        }
      }
      // Fallback: open Facebook share dialog
      window.open('https://www.facebook.com/sharer/sharer.php', '_blank');
      downloadBlob(blob, filename);
      setStatus('Downloaded — attach the image to your post.', 'warn');
    } catch (err) {
      console.error(err);
      setStatus(`Share failed: ${err.message || err}`, 'warn');
    }
  });
}

els.clearBtn.addEventListener('click', async () => {
  if (!frames.length) return;
  stopAuto();
  pushUndo('clear', frames);
  await saveFrames([]);
  clearBitmapCache();
  frames = [];
  selectedId = null;
  activeFrameId = null;
  selectedIds.clear();
  revokeUnusedBlobUrls([]);
  syncActiveStackTrigger();
  renderStrip();
  syncBlockEditor();
  scheduleExport();
  setStatus('Cleared all frames.');
});

if (els.undoToastBtn) {
  els.undoToastBtn.addEventListener('click', () => {
    performUndo();
  });
}

// ---------------------------------------------------------------------------
// Keyboard shortcuts (Task 1.3)
// ---------------------------------------------------------------------------
function isTypingTarget(el) {
  if (!el) return false;
  const tag = el.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || el.isContentEditable;
}

document.addEventListener('keydown', async (ev) => {
  if (stripDragState) return;
  const mod = ev.ctrlKey || ev.metaKey;

  if (mod && ev.shiftKey && ev.key.toLowerCase() === 'c' && !isTypingTarget(ev.target)) {
    ev.preventDefault();
    copyExportToClipboard();
    return;
  }

  if (mod && !isTypingTarget(ev.target)) {
    if (ev.key.toLowerCase() === 'a' && exportMode === 'linestack' && frames.length) {
      ev.preventDefault();
      frames.forEach((f) => selectedIds.add(f.id));
      renderStrip();
      return;
    }
    if (ev.key.toLowerCase() === 'z' && !ev.shiftKey) {
      ev.preventDefault();
      await performUndo();
      return;
    }
    if ((ev.key.toLowerCase() === 'z' && ev.shiftKey) || ev.key.toLowerCase() === 'y') {
      ev.preventDefault();
      await performRedo();
      return;
    }
  }

  if (isTypingTarget(ev.target)) return;
  if (exportMode !== 'linestack' || !frames.length) return;

  const idx = activeFrameId ? frames.findIndex((f) => f.id === activeFrameId) : -1;

  if (ev.key === 'ArrowUp' || ev.key === 'ArrowDown') {
    ev.preventDefault();
    const dir = ev.key === 'ArrowUp' ? -1 : 1;
    if (ev.shiftKey && idx >= 0) {
      const targetIdx = idx + dir;
      if (targetIdx >= 0 && targetIdx < frames.length) {
        await updateFrames(move(frames, idx, targetIdx), 'reorder');
      }
      return;
    }
    const nextIdx = idx < 0
      ? (dir > 0 ? 0 : frames.length - 1)
      : Math.max(0, Math.min(frames.length - 1, idx + dir));
    const nextId = frames[nextIdx]?.id || null;
    setActiveFrame(nextId);
    const el = els.outputStrip.querySelector(`.strip-frame[data-id="${nextId}"]`);
    el?.scrollIntoView({ block: 'nearest' });
    return;
  }

  if (ev.key === 'Escape') {
    if (selectedIds.size) {
      selectedIds.clear();
      renderStrip();
    }
    setActiveFrame(null);
    return;
  }

  if ((ev.key === 'Backspace' || ev.key === 'Delete') && selectedIds.size > 0) {
    ev.preventDefault();
    const count = selectedIds.size;
    const next = frames.filter((x) => !selectedIds.has(x.id));
    selectedIds.clear();
    await updateFrames(next, `delete ${count}`);
    return;
  }

  if (idx < 0) return;
  const f = frames[idx];

  if (ev.key.toLowerCase() === 't' || ev.key === ' ') {
    ev.preventDefault();
    const newType = f.type === 'keyframe' ? 'subtitle' : 'keyframe';
    const defaults = getDefaultCrop(newType);
    const next = frames.map((x, j) =>
      j === idx ? { ...x, type: newType, cropTop: defaults.top, cropBottom: defaults.bottom, cropPreset: 'default' } : x
    );
    await updateFrames(next, 'type');
  } else if (ev.key === '[' || ev.key === ']') {
    ev.preventDefault();
    const delta = ev.key === '[' ? -0.02 : 0.02;
    const cur = effectiveCrop(f);
    const cropTop = Math.max(0, Math.min(0.9, Math.round((cur.cropTop + delta) * 100) / 100));
    const cropBottom = cur.cropBottom + cropTop > 0.95 ? Math.max(0, 0.95 - cropTop) : cur.cropBottom;
    const next = frames.map((x, j) =>
      j === idx ? { ...x, cropTop, cropBottom, cropPreset: 'custom' } : x
    );
    await updateFrames(next, 'crop');
  } else if (ev.key === 'Backspace' || ev.key === 'Delete') {
    ev.preventDefault();
    const next = frames.filter((_, j) => j !== idx);
    activeFrameId = next[Math.min(idx, next.length - 1)]?.id || null;
    await updateFrames(next, 'delete');
  }
});

// ---------------------------------------------------------------------------
// Style drawer (Task 3.1)
// ---------------------------------------------------------------------------
function syncStyleDrawerInputs() {
  if (els.styleMargin) els.styleMargin.value = String(styleState.margin);
  if (els.styleGap) els.styleGap.value = String(styleState.frameGap);
  if (els.styleRadius) els.styleRadius.value = String(styleState.borderRadius);
  if (els.styleWatermarkPos) els.styleWatermarkPos.value = styleState.watermarkPosition;
  if (els.styleWatermarkOpacity) els.styleWatermarkOpacity.value = String(styleState.watermarkOpacity);
  if (els.styleHeaderEnabled) els.styleHeaderEnabled.checked = Boolean(styleState.headerEnabled);
  if (els.styleHeaderTitle) els.styleHeaderTitle.value = styleState.headerTitle || '';
  if (els.styleTimestamps) els.styleTimestamps.checked = Boolean(styleState.showTimestamps);
  if (els.styleFooterEnabled) els.styleFooterEnabled.checked = Boolean(styleState.footerEnabled);
  if (els.presetChips) {
    for (const chip of els.presetChips.querySelectorAll('[data-preset]')) {
      chip.classList.toggle('active', chip.dataset.preset === styleState.preset);
    }
  }
}

async function persistStyleState() {
  applyStripStyleTokens(document.getElementById('stripInner'));
  scheduleExport();
  try {
    await saveSettings({ ...(await loadSettings()), style: styleState });
  } catch {}
}

if (els.styleToggleBtn && els.styleDrawer) {
  els.styleToggleBtn.addEventListener('click', () => {
    const open = els.styleDrawer.hidden;
    els.styleDrawer.hidden = !open;
    els.styleToggleBtn.setAttribute('aria-expanded', String(open));
  });
}

if (els.presetChips) {
  els.presetChips.addEventListener('click', (ev) => {
    const chip = ev.target.closest('[data-preset]');
    if (!chip) return;
    const key = chip.dataset.preset;
    const p = STYLE_PRESETS[key];
    if (!p) return;
    styleState = {
      ...styleState,
      preset: key,
      margin: p.margin,
      frameGap: p.frameGap,
      borderRadius: p.borderRadius,
    };
    syncStyleDrawerInputs();
    persistStyleState();
  });
}

for (const [el, key, parse] of [
  [els.styleMargin, 'margin', (v) => Math.max(0, Math.min(64, Number(v) || 0))],
  [els.styleGap, 'frameGap', (v) => Math.max(0, Math.min(24, Number(v) || 0))],
  [els.styleRadius, 'borderRadius', (v) => Math.max(0, Math.min(20, Number(v) || 0))],
  [els.styleWatermarkPos, 'watermarkPosition', (v) => v],
  [els.styleWatermarkOpacity, 'watermarkOpacity', (v) => Math.max(0.2, Math.min(1, Number(v) || 0.8))],
  [els.styleHeaderTitle, 'headerTitle', (v) => v],
]) {
  if (!el) continue;
  el.addEventListener('input', () => {
    styleState = { ...styleState, [key]: parse(el.value) };
    persistStyleState();
  });
}

for (const [el, key] of [
  [els.styleHeaderEnabled, 'headerEnabled'],
  [els.styleTimestamps, 'showTimestamps'],
  [els.styleFooterEnabled, 'footerEnabled'],
]) {
  if (!el) continue;
  el.addEventListener('change', () => {
    styleState = { ...styleState, [key]: el.checked };
    persistStyleState();
  });
}

// ---------------------------------------------------------------------------
// Preview zoom controls
// ---------------------------------------------------------------------------
els.zoomInBtn.addEventListener('click', () => stepZoom(1));
els.zoomOutBtn.addEventListener('click', () => stepZoom(-1));
els.zoomResetBtn.addEventListener('click', () => setPreviewZoom(1));
els.previewContainer.addEventListener('wheel', (ev) => {
  if (!(ev.ctrlKey || ev.metaKey)) return;
  ev.preventDefault();
  stepZoom(ev.deltaY < 0 ? 1 : -1);
}, { passive: false });

// Also zoom on Ctrl+wheel over the strip
els.outputStrip.addEventListener('wheel', (ev) => {
  if (!(ev.ctrlKey || ev.metaKey)) return;
  ev.preventDefault();
  stepZoom(ev.deltaY < 0 ? 1 : -1);
}, { passive: false });

// ---------------------------------------------------------------------------
// Boot
// ---------------------------------------------------------------------------
applyIcons();
applyPreviewZoom();
setExportMode('linestack');

// Auto-dedup toggle: persisted with the other panel settings.
if (els.dedupToggle) {
  els.dedupToggle.addEventListener('change', async () => {
    autoDedupEnabled = els.dedupToggle.checked;
    if (!autoDedupEnabled) lastAutoCapture = null; // don't compare against stale state when re-enabled
    try {
      await saveSettings({ ...(await loadSettings()), skipDuplicates: autoDedupEnabled });
    } catch (err) {
      console.warn('Could not persist dedup setting:', err);
    }
  });
  loadSettings()
    .then((settings) => {
      if (typeof settings.skipDuplicates === 'boolean') {
        autoDedupEnabled = settings.skipDuplicates;
        els.dedupToggle.checked = settings.skipDuplicates;
      }
      if (settings.style && typeof settings.style === 'object') {
        styleState = { ...styleState, ...settings.style };
        syncStyleDrawerInputs();
        applyStripStyleTokens(document.getElementById('stripInner'));
      }
    })
    .catch(() => {});
}

// ---------------------------------------------------------------------------
// Saved Stacks Library Drawer & Smart Video-Switch (Task 3.3)
// ---------------------------------------------------------------------------
function formatRelativeTime(ts) {
  if (!ts) return '';
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 60) return 'just now';
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)}m ago`;
  if (diffSec < 86400) return `${Math.floor(diffSec / 3600)}h ago`;
  return `${Math.floor(diffSec / 86400)}d ago`;
}

async function switchToStack(stackId) {
  const loaded = await getStack(stackId);
  if (!loaded) return;
  activeStackId = loaded.stack.id;
  activeStackMeta = loaded.stack;
  await setActiveStackId(activeStackId);

  selectedId = null;
  activeFrameId = null;
  selectedIds.clear();
  undoStack.length = 0;
  redoStack.length = 0;
  dismissedVideoSwitchFor = null;
  if (els.videoSwitchBanner) els.videoSwitchBanner.hidden = true;

  frames = await hydrateFrames(loaded.frames);
  revokeUnusedBlobUrls(frames);
  syncActiveStackTrigger();
  if (loaded.stack.style) {
    styleState = { ...styleState, ...loaded.stack.style };
    syncStyleDrawerInputs();
  }
  renderStrip();
  syncBlockEditor();
  scheduleExport();
}

const drawerThumbUrls = new Map();
function revokeDrawerThumbs() {
  for (const url of drawerThumbUrls.values()) URL.revokeObjectURL(url);
  drawerThumbUrls.clear();
}

async function renderStacksList() {
  if (!els.stacksList) return;
  const query = (els.stacksSearch?.value || '').trim().toLowerCase();
  const all = await listStacks();
  const filtered = query
    ? all.filter((s) =>
        (s.title || '').toLowerCase().includes(query) ||
        (s.channelName || '').toLowerCase().includes(query)
      )
    : all;

  revokeDrawerThumbs();
  els.stacksList.textContent = '';

  if (!filtered.length) {
    const empty = document.createElement('p');
    empty.className = 'empty-state__hint';
    empty.textContent = query ? `No stacks matching "${query}"` : 'No saved stacks yet.';
    els.stacksList.appendChild(empty);
  } else {
    for (const s of filtered) {
      const card = document.createElement('div');
      card.className = `stack-card${s.id === activeStackId ? ' is-active' : ''}`;
      card.dataset.stackId = s.id;

      const img = document.createElement('img');
      img.className = 'stack-card__thumb';
      img.alt = '';
      if (s.coverBlobId) {
        getFrameBlob(s.coverBlobId).then((blob) => {
          if (!blob || !card.isConnected) return;
          const url = URL.createObjectURL(blob);
          drawerThumbUrls.set(s.id, url);
          img.src = url;
        }).catch(() => {});
      }

      const meta = document.createElement('div');
      meta.className = 'stack-card__meta';
      const title = document.createElement('div');
      title.className = 'stack-card__title';
      title.textContent = s.title || 'Untitled Stack';
      const sub = document.createElement('div');
      sub.className = 'stack-card__sub';
      sub.textContent = `${s.frameCount} frame${s.frameCount === 1 ? '' : 's'} · ${s.mode || 'linestack'} · ${formatRelativeTime(s.updatedAt)}`;
      meta.append(title, sub);

      const actions = document.createElement('div');
      actions.className = 'stack-card__actions';
      actions.innerHTML = `
        <button type="button" class="batch-btn" data-stack-op="duplicate" title="Duplicate">Dup</button>
        <button type="button" class="batch-btn batch-btn--danger" data-stack-op="delete" title="Delete">Del</button>
      `;

      card.append(img, meta, actions);
      els.stacksList.appendChild(card);
    }
  }

  if (els.storageEstimate && navigator.storage?.estimate) {
    try {
      const est = await navigator.storage.estimate();
      if (typeof est.usage === 'number') {
        const mb = (est.usage / (1024 * 1024)).toFixed(1);
        els.storageEstimate.textContent = `${mb} MB stored locally`;
      }
    } catch {}
  }
}

function openStacksDrawer(open) {
  if (!els.stacksDrawer) return;
  els.stacksDrawer.hidden = !open;
  if (open) renderStacksList();
  else revokeDrawerThumbs();
}

if (els.stacksTriggerBtn) els.stacksTriggerBtn.addEventListener('click', () => openStacksDrawer(true));
if (els.closeStacksBtn) els.closeStacksBtn.addEventListener('click', () => openStacksDrawer(false));
if (els.stacksSearch) els.stacksSearch.addEventListener('input', () => renderStacksList());

if (els.newStackBtn) {
  els.newStackBtn.addEventListener('click', async () => {
    const created = await createStack({ title: 'Untitled Stack', style: styleState });
    await switchToStack(created.id);
    openStacksDrawer(false);
    setStatus('Started new stack.', 'ok');
  });
}

if (els.stacksList) {
  els.stacksList.addEventListener('click', async (ev) => {
    const card = ev.target.closest('.stack-card');
    if (!card) return;
    const id = card.dataset.stackId;
    const opBtn = ev.target.closest('[data-stack-op]');
    if (!opBtn) {
      await switchToStack(id);
      openStacksDrawer(false);
      return;
    }
    const op = opBtn.dataset.stackOp;
    if (op === 'duplicate') {
      await duplicateStack(id);
      await renderStacksList();
      setStatus('Duplicated stack.', 'ok');
    } else if (op === 'delete') {
      const all = await listStacks();
      const target = all.find((s) => s.id === id);
      if (target && target.frameCount > 10 && !confirm(`Delete "${target.title}" (${target.frameCount} frames)?`)) {
        return;
      }
      await deleteStack(id);
      if (id === activeStackId) {
        const remaining = await listStacks();
        if (remaining.length > 0) {
          await switchToStack(remaining[0].id);
        } else {
          const fresh = await createStack({ title: 'Untitled Stack', style: styleState });
          await switchToStack(fresh.id);
        }
      }
      await renderStacksList();
      setStatus('Deleted stack.');
    }
  });
}

if (els.videoSwitchKeepBtn) {
  els.videoSwitchKeepBtn.addEventListener('click', () => {
    const pending = frames.find((f) => f.id === pendingSwitchFrameId);
    dismissedVideoSwitchFor = pending?.videoId || activeStackMeta?.videoId || '__dismissed__';
    pendingSwitchFrameId = null;
    if (els.videoSwitchBanner) els.videoSwitchBanner.hidden = true;
  });
}

if (els.videoSwitchNewBtn) {
  els.videoSwitchNewBtn.addEventListener('click', async () => {
    const moving = frames.find((f) => f.id === pendingSwitchFrameId);
    if (els.videoSwitchBanner) els.videoSwitchBanner.hidden = true;
    pendingSwitchFrameId = null;
    if (!moving) return;

    const remaining = frames.filter((f) => f.id !== moving.id);
    await saveFrames(remaining);
    const newStack = await createStack({
      title: moving.videoTitle || 'New Video Stack',
      videoId: moving.videoId || null,
      channelName: moving.channelName || '',
      style: styleState,
    });
    await saveStackFrames(newStack.id, [{ ...moving, stackId: newStack.id }], 'sidepanel');
    await switchToStack(newStack.id);
    setStatus(`Moved shot to "${newStack.title}".`, 'ok');
  });
}

// ---------------------------------------------------------------------------
// Boot
// ---------------------------------------------------------------------------
initStore()
  .then(({ activeStackId: id }) => switchToStack(id))
  .catch((err) => {
    console.error('Store init failed:', err);
    setStatus(err?.message || 'Storage init failed', 'warn');
  });

subscribeStoreChanges(async (rev) => {
  if (!rev || rev.source === 'sidepanel' || frameSavesPending) return;
  if (rev.stackId !== activeStackId) return;
  const loaded = await getStack(activeStackId);
  if (!loaded) return;
  activeStackMeta = loaded.stack;
  frames = await hydrateFrames(loaded.frames);
  revokeUnusedBlobUrls(frames);
  syncActiveStackTrigger();
  if (selectedId && !frames.some((f) => f.id === selectedId)) selectedId = null;
  renderStrip();
  syncBlockEditor();
  scheduleExport();
});

window.addEventListener('unload', () => {
  revokeUnusedBlobUrls([]);
  revokeFinalPageUrls();
  revokeDrawerThumbs();
});
