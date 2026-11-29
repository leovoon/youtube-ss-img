// Shared IndexedDB + capture helpers for YouTube LineStack Studio.
// Used by both the MV3 background service worker and the side panel.

export const LEGACY_FRAMES_KEY = 'youtube-frame-grab.frames';
export const ACTIVE_STACK_KEY = 'youtube-frame-grab.activeStackId';
export const REV_KEY = 'youtube-frame-grab.rev';
export const SETTINGS_KEY = 'youtube-frame-grab.settings';
export const SOFT_FRAME_WARN = 500;
export const MAX_FRAMES = 500; // soft warning threshold

const DB_NAME = 'linestack-studio-db';
const DB_VERSION = 1;
const SYNC_CHANNEL = 'linestack-sync';

export function uid() {
  return crypto.randomUUID ? crypto.randomUUID() : `f-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

function storageGet(key) {
  return new Promise((resolve, reject) => {
    chrome.storage.local.get(key, (res) => {
      if (chrome.runtime.lastError) reject(new Error(chrome.runtime.lastError.message));
      else resolve(res?.[key]);
    });
  });
}

function storageSet(obj) {
  return new Promise((resolve, reject) => {
    chrome.storage.local.set(obj, () => {
      if (chrome.runtime.lastError) reject(new Error(chrome.runtime.lastError.message));
      else resolve();
    });
  });
}

function storageRemove(key) {
  return new Promise((resolve, reject) => {
    chrome.storage.local.remove(key, () => {
      if (chrome.runtime.lastError) reject(new Error(chrome.runtime.lastError.message));
      else resolve();
    });
  });
}

// Convert a data URL (image/jpeg, image/png, image/webp) into a Blob without
// relying on fetch() so it works identically in MV3 service workers & pages.
export function dataUrlToBlob(dataUrl) {
  if (dataUrl instanceof Blob) return dataUrl;
  const str = String(dataUrl || '');
  const comma = str.indexOf(',');
  if (comma === -1) throw new Error('Invalid image data URL.');
  const meta = str.slice(0, comma);
  const b64 = str.slice(comma + 1);
  const mimeMatch = meta.match(/data:([^;]+)/);
  const mime = mimeMatch ? mimeMatch[1] : 'image/jpeg';
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Blob([bytes], { type: mime });
}

// Normalize any stored frame shape (older builds saved bare {url,width,height}).
export function normalizeFrame(f, index = 0) {
  const v = f.view || {};
  const b = f.block || {};
  const kind = f.kind === 'divider' ? 'divider' : 'frame';
  return {
    id: f.id || uid(),
    stackId: f.stackId || null,
    kind,
    blobId: f.blobId || null,
    url: f.url || '',
    width: f.width || 0,
    height: f.height || 0,
    type: f.type === 'keyframe' || f.type === 'subtitle' ? f.type : (index === 0 ? 'keyframe' : 'subtitle'),
    time: typeof f.time === 'number' ? f.time : null,
    videoId: f.videoId || null,
    videoTitle: f.videoTitle || '',
    channelName: f.channelName || '',
    captionText: f.captionText || '',
    hasBakedCaption: typeof f.hasBakedCaption === 'boolean' ? f.hasBakedCaption : Boolean(f.captionText),
    captionScale: typeof f.captionScale === 'number' && Number.isFinite(f.captionScale) ? f.captionScale : 1,
    cropTop: typeof f.cropTop === 'number' && Number.isFinite(f.cropTop) ? f.cropTop : null,
    cropBottom: typeof f.cropBottom === 'number' && Number.isFinite(f.cropBottom) ? f.cropBottom : null,
    cropPreset: f.cropPreset || 'default',
    hash: f.hash || null,
    dividerLabel: f.dividerLabel || '',
    dividerStyle: f.dividerStyle === 'gap' || f.dividerStyle === 'chapter' ? f.dividerStyle : 'hairline',
    dividerHeight: typeof f.dividerHeight === 'number' && Number.isFinite(f.dividerHeight) ? f.dividerHeight : 36,
    capturedAt: f.capturedAt || Date.now(),
    view: {
      zoom: typeof v.zoom === 'number' ? v.zoom : 1,
      offsetX: typeof v.offsetX === 'number' ? v.offsetX : 0,
      offsetY: typeof v.offsetY === 'number' ? v.offsetY : 0,
    },
    block: {
      colSpan: typeof b.colSpan === 'number' ? b.colSpan : 1,
      heightScale: typeof b.heightScale === 'number' ? b.heightScale : 1,
    },
  };
}

let dbPromise = null;
function openDb() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains('stacks')) {
        const stacks = db.createObjectStore('stacks', { keyPath: 'id' });
        stacks.createIndex('byUpdatedAt', 'updatedAt', { unique: false });
      }
      if (!db.objectStoreNames.contains('frames')) {
        const frames = db.createObjectStore('frames', { keyPath: 'id' });
        frames.createIndex('byStackId', 'stackId', { unique: false });
      }
      if (!db.objectStoreNames.contains('blobs')) {
        db.createObjectStore('blobs', { keyPath: 'id' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('Failed to open IndexedDB'));
  });
  return dbPromise;
}

function idbReq(req) {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('IndexedDB request failed'));
  });
}

function txDone(tx) {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => {
      const err = tx.error;
      if (err && err.name === 'QuotaExceededError') {
        reject(new Error('Browser storage full — delete an old stack to free space.'));
      } else {
        reject(err || new Error('IndexedDB transaction failed'));
      }
    };
    tx.onabort = () => {
      const err = tx.error;
      if (err && err.name === 'QuotaExceededError') {
        reject(new Error('Browser storage full — delete an old stack to free space.'));
      } else {
        reject(err || new Error('IndexedDB transaction aborted'));
      }
    };
  });
}

let syncSeq = 0;
let bc = null;
function getChannel() {
  if (!bc && typeof BroadcastChannel !== 'undefined') {
    bc = new BroadcastChannel(SYNC_CHANNEL);
  }
  return bc;
}

async function bumpRev(stackId, source, action, frameId = null) {
  syncSeq += 1;
  const payload = { seq: Date.now() * 1000 + (syncSeq % 1000), stackId, source, action, frameId };
  try {
    getChannel()?.postMessage(payload);
  } catch {}
  try {
    await storageSet({ [REV_KEY]: payload });
  } catch {}
}

export function subscribeStoreChanges(cb) {
  const ch = getChannel();
  const onBc = (ev) => {
    if (ev?.data) cb(ev.data);
  };
  ch?.addEventListener('message', onBc);

  const onStorage = (changes, area) => {
    if (area === 'local' && changes[REV_KEY]?.newValue) {
      cb(changes[REV_KEY].newValue);
    }
  };
  chrome.storage.onChanged.addListener(onStorage);

  return () => {
    ch?.removeEventListener('message', onBc);
    chrome.storage.onChanged.removeListener(onStorage);
  };
}

let initPromise = null;
export async function initStore() {
  if (initPromise) return initPromise;
  initPromise = (async () => {
    const db = await openDb();

    // 1. One-time idempotent migration from legacy chrome.storage.local frames
    const legacyFrames = await storageGet(LEGACY_FRAMES_KEY);
    if (Array.isArray(legacyFrames) && legacyFrames.length > 0) {
      const stackId = uid();
      const now = Date.now();
      const frameOrder = [];
      const firstWithTitle = legacyFrames.find((f) => f.videoTitle);
      const firstWithVideo = legacyFrames.find((f) => f.videoId);

      const tx = db.transaction(['stacks', 'frames', 'blobs'], 'readwrite');
      const stacksStore = tx.objectStore('stacks');
      const framesStore = tx.objectStore('frames');
      const blobsStore = tx.objectStore('blobs');

      let coverBlobId = null;
      for (let i = 0; i < legacyFrames.length; i++) {
        const nf = normalizeFrame(legacyFrames[i], i);
        const frameId = nf.id;
        frameOrder.push(frameId);
        let blobId = null;
        if (nf.kind !== 'divider' && nf.url) {
          try {
            const blob = dataUrlToBlob(nf.url);
            blobId = uid();
            if (!coverBlobId) coverBlobId = blobId;
            blobsStore.put({ id: blobId, stackId, blob, byteLength: blob.size });
          } catch {}
        }
        const record = { ...nf, stackId, blobId, url: '' };
        framesStore.put(record);
      }

      stacksStore.put({
        id: stackId,
        title: firstWithTitle?.videoTitle || 'Recovered Stack',
        videoId: firstWithVideo?.videoId || null,
        channelName: firstWithTitle?.channelName || '',
        mode: 'linestack',
        frameOrder,
        style: null,
        coverBlobId,
        createdAt: now,
        updatedAt: now,
      });

      await txDone(tx);
      await storageSet({ [ACTIVE_STACK_KEY]: stackId });
      await storageRemove(LEGACY_FRAMES_KEY);
      return { activeStackId: stackId };
    }

    // 2. Ensure activeStackId points to a real stack
    let activeStackId = await storageGet(ACTIVE_STACK_KEY);
    const stacks = await listStacks();
    if (activeStackId && stacks.some((s) => s.id === activeStackId)) {
      return { activeStackId };
    }
    if (stacks.length > 0) {
      activeStackId = stacks[0].id;
      await storageSet({ [ACTIVE_STACK_KEY]: activeStackId });
      return { activeStackId };
    }
    const created = await createStack({ title: 'Untitled Stack' });
    await storageSet({ [ACTIVE_STACK_KEY]: created.id });
    return { activeStackId: created.id };
  })();
  return initPromise;
}

export async function getActiveStackId() {
  const { activeStackId } = await initStore();
  return activeStackId;
}

export async function setActiveStackId(stackId) {
  await storageSet({ [ACTIVE_STACK_KEY]: stackId });
}

export async function listStacks() {
  const db = await openDb();
  const tx = db.transaction('stacks', 'readonly');
  const all = await idbReq(tx.objectStore('stacks').getAll());
  return (all || [])
    .map((s) => ({
      ...s,
      frameCount: Array.isArray(s.frameOrder) ? s.frameOrder.length : 0,
    }))
    .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
}

export async function createStack({ title = 'Untitled Stack', videoId = null, channelName = '', mode = 'linestack', style = null } = {}) {
  const db = await openDb();
  const now = Date.now();
  const stack = {
    id: uid(),
    title: title || 'Untitled Stack',
    videoId,
    channelName,
    mode,
    frameOrder: [],
    style,
    coverBlobId: null,
    createdAt: now,
    updatedAt: now,
  };
  const tx = db.transaction('stacks', 'readwrite');
  tx.objectStore('stacks').put(stack);
  await txDone(tx);
  return stack;
}

export async function getStack(stackId) {
  const db = await openDb();
  const tx = db.transaction(['stacks', 'frames'], 'readonly');
  const stack = await idbReq(tx.objectStore('stacks').get(stackId));
  if (!stack) return null;
  const idx = tx.objectStore('frames').index('byStackId');
  const rawFrames = (await idbReq(idx.getAll(stackId))) || [];
  const byId = new Map(rawFrames.map((f) => [f.id, f]));
  const ordered = [];
  for (const id of stack.frameOrder || []) {
    const f = byId.get(id);
    if (f) {
      ordered.push(normalizeFrame(f, ordered.length));
      byId.delete(id);
    }
  }
  for (const leftover of byId.values()) {
    ordered.push(normalizeFrame(leftover, ordered.length));
  }
  return { stack, frames: ordered };
}

export async function updateStackMeta(stackId, patch) {
  const db = await openDb();
  const tx = db.transaction('stacks', 'readwrite');
  const store = tx.objectStore('stacks');
  const existing = await idbReq(store.get(stackId));
  if (!existing) throw new Error('Stack not found.');
  const updated = { ...existing, ...patch, updatedAt: Date.now() };
  store.put(updated);
  await txDone(tx);
  return updated;
}

export async function deleteStack(stackId) {
  const db = await openDb();
  const tx = db.transaction(['stacks', 'frames', 'blobs'], 'readwrite');
  const framesIdx = tx.objectStore('frames').index('byStackId');
  const stackFrames = (await idbReq(framesIdx.getAll(stackId))) || [];
  const framesStore = tx.objectStore('frames');
  const blobsStore = tx.objectStore('blobs');
  for (const f of stackFrames) {
    framesStore.delete(f.id);
    if (f.blobId) blobsStore.delete(f.blobId);
  }
  tx.objectStore('stacks').delete(stackId);
  await txDone(tx);
}

export async function duplicateStack(stackId) {
  const loaded = await getStack(stackId);
  if (!loaded) throw new Error('Stack not found.');
  const { stack, frames } = loaded;
  const db = await openDb();
  const newStackId = uid();
  const now = Date.now();

  // Read all blobs first
  const blobCopies = new Map();
  for (const f of frames) {
    if (f.blobId) {
      const b = await getFrameBlob(f.blobId);
      if (b) blobCopies.set(f.blobId, b);
    }
  }

  const tx = db.transaction(['stacks', 'frames', 'blobs'], 'readwrite');
  const stacksStore = tx.objectStore('stacks');
  const framesStore = tx.objectStore('frames');
  const blobsStore = tx.objectStore('blobs');

  const newOrder = [];
  let newCoverBlobId = null;
  for (const f of frames) {
    const newFrameId = uid();
    newOrder.push(newFrameId);
    let newBlobId = null;
    const origBlob = f.blobId ? blobCopies.get(f.blobId) : null;
    if (origBlob) {
      newBlobId = uid();
      if (!newCoverBlobId) newCoverBlobId = newBlobId;
      blobsStore.put({ id: newBlobId, stackId: newStackId, blob: origBlob, byteLength: origBlob.size });
    }
    framesStore.put({ ...f, id: newFrameId, stackId: newStackId, blobId: newBlobId, url: '' });
  }

  const newStack = {
    ...stack,
    id: newStackId,
    title: `${stack.title || 'Untitled Stack'} (Copy)`,
    frameOrder: newOrder,
    coverBlobId: newCoverBlobId,
    createdAt: now,
    updatedAt: now,
  };
  stacksStore.put(newStack);
  await txDone(tx);
  return newStack;
}

export async function getFrameBlob(blobId) {
  if (!blobId) return null;
  const db = await openDb();
  const tx = db.transaction('blobs', 'readonly');
  const rec = await idbReq(tx.objectStore('blobs').get(blobId));
  return rec?.blob || null;
}

export async function appendCapturedFrame(stackId, response, preset = {}, source = 'sidepanel') {
  const db = await openDb();
  const blob = response.blob instanceof Blob ? response.blob : dataUrlToBlob(response.url);
  const blobId = uid();
  const frameId = uid();

  const tx = db.transaction(['stacks', 'frames', 'blobs'], 'readwrite');
  const stacksStore = tx.objectStore('stacks');
  const framesStore = tx.objectStore('frames');
  const blobsStore = tx.objectStore('blobs');

  let stack = await idbReq(stacksStore.get(stackId));
  const now = Date.now();
  if (!stack) {
    stack = {
      id: stackId,
      title: response.videoTitle || 'Untitled Stack',
      videoId: response.videoId || null,
      channelName: response.channelName || '',
      mode: 'linestack',
      frameOrder: [],
      style: null,
      coverBlobId: null,
      createdAt: now,
      updatedAt: now,
    };
  }

  const frame = normalizeFrame(
    {
      id: frameId,
      stackId,
      kind: 'frame',
      blobId,
      url: '',
      width: response.width,
      height: response.height,
      time: response.time ?? null,
      videoId: response.videoId || null,
      videoTitle: response.videoTitle || '',
      channelName: response.channelName || '',
      captionText: response.captionText || '',
      hasBakedCaption: Boolean(response.hasCaption),
      type: preset.type === 'subtitle' || preset.type === 'keyframe' ? preset.type : (response.hasCaption ? 'subtitle' : 'keyframe'),
      cropTop: preset.cropTop,
      cropBottom: preset.cropBottom,
      hash: preset.hash || null,
      capturedAt: now,
    },
    stack.frameOrder.length
  );

  blobsStore.put({ id: blobId, stackId, blob, byteLength: blob.size });
  framesStore.put(frame);

  const nextOrder = [...(stack.frameOrder || []), frameId];
  const shouldAutoTitle =
    (!stack.title || stack.title === 'Untitled Stack') && Boolean(response.videoTitle);
  const updatedStack = {
    ...stack,
    title: shouldAutoTitle ? response.videoTitle : stack.title,
    videoId: stack.videoId || response.videoId || null,
    channelName: stack.channelName || response.channelName || '',
    frameOrder: nextOrder,
    coverBlobId: stack.coverBlobId || blobId,
    updatedAt: now,
  };
  stacksStore.put(updatedStack);
  await txDone(tx);
  await bumpRev(stackId, source, 'append', frameId);
  return { frame, blob, count: nextOrder.length, stack: updatedStack };
}

export async function deleteFrames(stackId, frameIds, source = 'sidepanel') {
  const idSet = new Set(Array.isArray(frameIds) ? frameIds : [frameIds]);
  if (!idSet.size) return { count: 0 };
  const db = await openDb();
  const tx = db.transaction(['stacks', 'frames', 'blobs'], 'readwrite');
  const stacksStore = tx.objectStore('stacks');
  const framesStore = tx.objectStore('frames');
  const blobsStore = tx.objectStore('blobs');

  const stack = await idbReq(stacksStore.get(stackId));
  if (!stack) return { count: 0 };

  for (const fid of idSet) {
    const rec = await idbReq(framesStore.get(fid));
    if (rec?.blobId) blobsStore.delete(rec.blobId);
    framesStore.delete(fid);
  }
  const nextOrder = (stack.frameOrder || []).filter((id) => !idSet.has(id));
  const updatedStack = {
    ...stack,
    frameOrder: nextOrder,
    updatedAt: Date.now(),
  };
  stacksStore.put(updatedStack);
  await txDone(tx);
  await bumpRev(stackId, source, 'delete', null);
  return { count: nextOrder.length };
}

export async function saveStackFrames(stackId, orderedFrames, source = 'sidepanel') {
  const db = await openDb();
  const tx = db.transaction(['stacks', 'frames', 'blobs'], 'readwrite');
  const stacksStore = tx.objectStore('stacks');
  const framesStore = tx.objectStore('frames');
  const blobsStore = tx.objectStore('blobs');

  const stack = await idbReq(stacksStore.get(stackId));
  if (!stack) throw new Error('Stack not found.');

  const existingIdx = framesStore.index('byStackId');
  const existing = (await idbReq(existingIdx.getAll(stackId))) || [];
  const nextIds = new Set(orderedFrames.map((f) => f.id));

  for (const old of existing) {
    if (!nextIds.has(old.id)) {
      framesStore.delete(old.id);
      if (old.blobId) blobsStore.delete(old.blobId);
    }
  }

  const nextOrder = [];
  let firstBlobId = null;
  for (let i = 0; i < orderedFrames.length; i++) {
    const f = normalizeFrame(orderedFrames[i], i);
    nextOrder.push(f.id);
    let blobId = f.blobId;
    if (f.kind !== 'divider' && !blobId && f.url && f.url.startsWith('data:')) {
      const blob = dataUrlToBlob(f.url);
      blobId = uid();
      blobsStore.put({ id: blobId, stackId, blob, byteLength: blob.size });
    }
    if (blobId && !firstBlobId) firstBlobId = blobId;
    framesStore.put({ ...f, stackId, blobId, url: '' });
  }

  stacksStore.put({
    ...stack,
    frameOrder: nextOrder,
    coverBlobId: firstBlobId,
    updatedAt: Date.now(),
  });
  await txDone(tx);
  await bumpRev(stackId, source, 'save', null);
}

export async function loadSettings() {
  return (await storageGet(SETTINGS_KEY)) || {};
}

export async function saveSettings(settings) {
  await storageSet({ [SETTINGS_KEY]: settings });
}

// Send a message to the active YouTube tab, injecting content.js if needed.
function sendToActiveTab(message) {
  return new Promise((resolve, reject) => {
    chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
      const tab = tabs?.[0];
      if (chrome.runtime.lastError) return reject(new Error(chrome.runtime.lastError.message));
      if (!tab?.id) return reject(new Error('No active tab found.'));
      if (!tab.url || !tab.url.includes('youtube.com')) {
        return reject(new Error('Open a YouTube video tab first.'));
      }
      chrome.tabs.sendMessage(tab.id, message, (response) => {
        if (chrome.runtime.lastError) return reject(new Error(chrome.runtime.lastError.message));
        resolve(response);
      });
    });
  });
}

async function sendWithInject(message) {
  try {
    return await sendToActiveTab(message);
  } catch (error) {
    if (!String(error?.message ?? error).includes('Receiving end does not exist')) throw error;
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!tab?.id) throw new Error('No active tab found.');
    const files = (chrome.runtime.getManifest().content_scripts || []).flatMap((cs) => cs.js || []);
    if (!files.length) throw new Error('No content script registered in the manifest.');
    await chrome.scripting.executeScript({ target: { tabId: tab.id }, files });
    return await sendToActiveTab(message);
  }
}

export async function captureFrame() {
  const response = await sendWithInject({ action: 'capture-frame' });
  if (!response?.ok) throw new Error(response?.error || 'Could not capture frame.');
  return response;
}

export async function startCaptionWatch(opts = {}) {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  const response = await sendWithInject({ action: 'start-caption-watch', ...opts });
  return { ...response, tabId: tab?.id || null };
}

export async function stopCaptionWatch(tabId) {
  if (tabId) {
    return new Promise((resolve) => {
      chrome.tabs.sendMessage(tabId, { action: 'stop-caption-watch' }, () => {
        void chrome.runtime.lastError;
        resolve();
      });
    });
  }
  try {
    await sendToActiveTab({ action: 'stop-caption-watch' });
  } catch {}
}

// Read an uploaded image file into a Blob + natural dimensions.
export function readImageFile(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Could not read image file.'));
    reader.onload = () => {
      const url = reader.result;
      const img = new Image();
      img.onerror = () => reject(new Error('Unsupported or corrupt image.'));
      img.onload = () => resolve({ url, width: img.naturalWidth, height: img.naturalHeight });
      img.src = url;
    };
    reader.readAsDataURL(file);
  });
}
