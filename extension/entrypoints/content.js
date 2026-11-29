// Content script for YouTube page
import { defineContentScript } from '#imports';
import {
  canonicalYouTubeVideoId,
  chooseActiveVideoIndex,
  normalizeCaptionText,
  classifyCaptionTransition,
} from '../content-core.js';

export default defineContentScript({
  matches: ['https://*.youtube.com/*'],
  main() {
  // NOTE: body kept at its pre-WXT indentation during the migration wrap.
  function getVideoElement() {
    const viewportCenter = window.innerHeight / 2;
    const videos = [...document.querySelectorAll('video')];
    const candidates = videos.map((video) => {
      const rect = video.getBoundingClientRect();
      const visibleWidth = Math.max(0, Math.min(rect.right, window.innerWidth) - Math.max(rect.left, 0));
      const visibleHeight = Math.max(0, Math.min(rect.bottom, window.innerHeight) - Math.max(rect.top, 0));
      const style = window.getComputedStyle(video);
      return {
        visible: visibleWidth * visibleHeight > 0 && style.display !== 'none' && style.visibility !== 'hidden',
        visibleRatio: (visibleWidth * visibleHeight) / Math.max(1, rect.width * rect.height),
        playing: !video.paused && !video.ended && video.readyState >= 2,
        centerDistance: Math.abs(rect.top + rect.height / 2 - viewportCenter),
      };
    });
    const index = chooseActiveVideoIndex(candidates);
    return index >= 0 ? videos[index] : null;
  }

  function getCaptionData(player) {
    const container = player?.querySelector('.ytp-caption-window-container');
    if (!container) return null;

    // Check container visibility
    const style = window.getComputedStyle(container);
    if (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') {
      return null;
    }

    // Find the caption window element
    const captionWindow = container.querySelector('.caption-window');
    if (!captionWindow) return null;

    // YouTube's caption DOM varies by build: older versions wrap each line
    // in `.caption-visual-line` / `.caption-rollup-line`, the current build
    // uses a flat list of `.ytp-caption-segment` with no per-line wrapper.
    // Grouping by rendered Y position works for all of them.
    const segments = Array.from(captionWindow.querySelectorAll('.ytp-caption-segment'));
    if (segments.length === 0) return null;

    const lineGroups = groupSegmentsByLine(segments);

    const lines = [];
    for (const group of lineGroups) {
      const lineData = { text: '', segments: [] };
      for (const seg of group) {
        const segStyle = window.getComputedStyle(seg);
        lineData.text += seg.textContent || '';
        lineData.segments.push({
          text: seg.textContent || '',
          color: segStyle.color,
          backgroundColor: segStyle.backgroundColor,
          fontSize: segStyle.fontSize,
          fontFamily: segStyle.fontFamily,
          fontWeight: segStyle.fontWeight,
          fontStyle: segStyle.fontStyle,
          padding: segStyle.padding,
        });
      }
      if (lineData.text.trim()) {
        lines.push(lineData);
      }
    }

    if (lines.length === 0) return null;

    // Get caption window position and styles
    const winStyle = window.getComputedStyle(captionWindow);

    return {
      lines,
      windowRect: captionWindow.getBoundingClientRect(),
      winBackgroundColor: winStyle.backgroundColor,
      winTextAlign: winStyle.textAlign,
    };
  }

  function drawCaptionsOnCanvas(ctx, captionData, playerRect, scaleX, scaleY) {
    const winRect = captionData.windowRect;

    // Caption window position relative to the reference rect (union of video
    // and caption bounds), scaled to canvas resolution
    const winX = (winRect.left - playerRect.left) * scaleX;
    const winY = (winRect.top - playerRect.top) * scaleY;
    const winWidth = winRect.width * scaleX;
    const winHeight = winRect.height * scaleY;

    ctx.save();

    // Parse text alignment
    const textAlign = captionData.winTextAlign || 'center';

    // Get font metrics from first segment
    const firstSeg = captionData.lines[0]?.segments[0];
    if (!firstSeg) {
      ctx.restore();
      return;
    }

    const fontSize = parseFloat(firstSeg.fontSize) || 16;
    const scaledFontSize = fontSize * scaleY;
    const lineHeight = scaledFontSize * 1.4;
    // Segment padding is "top right bottom left", e.g. "0px 8.9px"
    const paddingParts = (firstSeg.padding || '0px 8.9px').split(/\s+/);
    const padV = parseFloat(paddingParts[0]) || 0;
    const padH = parseFloat(paddingParts[1] || paddingParts[0]) || 8.9;
    const scaledPadV = padV * scaleY;
    const scaledPadH = padH * scaleX;
    const fontFamily = firstSeg.fontFamily || '"YouTube Noto", Roboto, Arial, sans-serif';
    const fontWeight = firstSeg.fontWeight || '400';
    const fontStyle = firstSeg.fontStyle || 'normal';
    ctx.font = `${fontStyle} ${fontWeight} ${scaledFontSize}px ${fontFamily}`;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';

    // YouTube's caption DOM keeps multi-line captions as a single segment with
    // `white-space: pre-wrap` — the browser wraps visually but the DOM text
    // stays as one long string. Wrap to fit within the caption window so
    // canvas output matches what the player shows.
    const maxTextWidth = Math.max(1, winWidth - 2 * scaledPadH);
    const wrappedLines = [];
    for (const line of captionData.lines) {
      wrappedLines.push(...wrapLineToWidth(line, maxTextWidth, ctx));
    }

    // Draw caption window background tall enough to cover all wrapped lines.
    const totalHeight = wrappedLines.length * lineHeight + scaledFontSize * 0.4;
    ctx.fillStyle = captionData.winBackgroundColor || 'rgba(8, 8, 8, 0.5)';
    ctx.fillRect(winX, winY, winWidth, Math.max(winHeight, totalHeight));

    let currentY = winY + scaledFontSize * 1.1;

    for (const line of wrappedLines) {
      // Measure the full line text width
      const fullTextWidth = ctx.measureText(line.text).width;

      // Compute starting X based on alignment
      let drawX;
      if (textAlign === 'center') {
        drawX = winX + (winWidth - fullTextWidth) / 2;
      } else if (textAlign === 'right') {
        drawX = winX + winWidth - fullTextWidth - scaledPadH;
      } else {
        drawX = winX + scaledPadH;
      }

      for (const s of line.segments) {
        const segTextWidth = ctx.measureText(s.text).width;

        // Segment background
        ctx.fillStyle = s.backgroundColor || 'rgba(8, 8, 8, 0.75)';
        ctx.fillRect(
          drawX - scaledPadH,
          currentY - scaledFontSize - scaledPadV,
          segTextWidth + scaledPadH * 2,
          scaledFontSize + scaledPadV * 2
        );

        // Segment text
        ctx.fillStyle = s.color || '#ffffff';
        ctx.fillText(s.text, drawX, currentY);

        drawX += segTextWidth;
      }

      currentY += lineHeight;
    }

    ctx.restore();
  }

  // Wrap a line's text into sub-lines that fit within maxWidth. Single-segment
  // lines word-wrap on whitespace; multi-segment lines pack segments greedily
  // and split between segments when they would overflow.
  function wrapLineToWidth(line, maxWidth, ctx) {
    if (!line.segments || line.segments.length === 0) return [line];

    const fullWidth = ctx.measureText(line.text).width;
    if (fullWidth <= maxWidth) return [line];

    if (line.segments.length === 1) {
      const seg = line.segments[0];
      const wrapped = [];
      let currentText = '';
      let currentWidth = 0;

      // Split on whitespace boundaries, keeping separators so spaces survive.
      // Each wrapped line keeps ONE segment (the original style); drawing one
      // background per line — not per token — matches the unwrapped look.
      const tokens = seg.text.split(/(\s+)/);
      for (const token of tokens) {
        if (!token) continue;
        const tokenWidth = ctx.measureText(token).width;
        if (currentWidth + tokenWidth > maxWidth && currentText.length > 0) {
          wrapped.push({
            text: currentText,
            segments: [{ ...seg, text: currentText }],
          });
          currentText = '';
          currentWidth = 0;
        }
        currentText += token;
        currentWidth += tokenWidth;
      }
      if (currentText.length > 0) {
        wrapped.push({
          text: currentText,
          segments: [{ ...seg, text: currentText }],
        });
      }
      return wrapped.length > 0 ? wrapped : [line];
    }

    // Multi-segment: pack segments greedily, splitting between segments.
    const wrapped = [];
    let current = { text: '', segments: [] };
    let currentWidth = 0;
    for (const seg of line.segments) {
      const segWidth = ctx.measureText(seg.text).width;
      if (currentWidth + segWidth > maxWidth && current.segments.length > 0) {
        wrapped.push(current);
        current = { text: '', segments: [] };
        currentWidth = 0;
      }
      current.text += seg.text;
      current.segments.push(seg);
      currentWidth += segWidth;
    }
    if (current.segments.length > 0) wrapped.push(current);
    return wrapped.length > 0 ? wrapped : [line];
  }

  // Group caption segments into visual lines by their rendered Y position.
  // Segments at the same Y (within a small threshold) belong to the same line.
  function groupSegmentsByLine(segments) {
    const LINE_THRESHOLD_PX = 4;
    const sorted = segments.slice().sort((a, b) => {
      const aTop = a.getBoundingClientRect().top;
      const bTop = b.getBoundingClientRect().top;
      return aTop - bTop || a.getBoundingClientRect().left - b.getBoundingClientRect().left;
    });

    const groups = [];
    for (const seg of sorted) {
      const segTop = seg.getBoundingClientRect().top;
      const lastGroup = groups[groups.length - 1];
      if (lastGroup) {
        const lastTop = lastGroup[0].getBoundingClientRect().top;
        if (Math.abs(segTop - lastTop) <= LINE_THRESHOLD_PX) {
          lastGroup.push(seg);
          continue;
        }
      }
      groups.push([seg]);
    }

    for (const group of groups) {
      group.sort((a, b) => a.getBoundingClientRect().left - b.getBoundingClientRect().left);
    }

    return groups;
  }

  async function captureFrame() {
    const video = getVideoElement();
    if (!video) {
      return { ok: false, error: 'No video element found on this page.' };
    }

    const vw = video.videoWidth || video.clientWidth || 320;
    const vh = video.videoHeight || video.clientHeight || 180;

    if (!vw || !vh) {
      return { ok: false, error: 'Video dimensions unavailable. Try after video starts playing.' };
    }

    // Capture native video pixels only. YouTube Shorts wraps the video in a
    // larger player containing controls, gradients, and margins that should
    // not become part of the exported frame.
    const player = video.closest('.html5-video-player') || video.parentElement;
    const videoRect = video.getBoundingClientRect();

    const scaleX = vw / videoRect.width;
    const scaleY = vh / videoRect.height;

    const canvasWidth = vw;
    const canvasHeight = vh;

    const canvas = document.createElement('canvas');
    canvas.width = canvasWidth;
    canvas.height = canvasHeight;

    const ctx = canvas.getContext('2d');
    if (!ctx) {
      return { ok: false, error: 'Could not create canvas context.' };
    }

    try {
      ctx.drawImage(video, 0, 0, vw, vh);

      let captionText = '';
      const captionData = getCaptionData(player);
      if (captionData && captionData.lines.length > 0) {
        captionText = captionData.lines.map((l) => l.text).join(' ').trim();
        try {
          drawCaptionsOnCanvas(ctx, captionData, videoRect, scaleX, scaleY);
        } catch (_captionError) {
          // Silently fall back to video-only if caption rendering fails
        }
      }

      return {
        ok: true,
        url: canvas.toDataURL('image/jpeg', 0.92),
        width: canvasWidth,
        height: canvasHeight,
        time: Number.isFinite(video.currentTime) ? video.currentTime : null,
        captionText,
        hasCaption: Boolean(captionText),
        videoId: canonicalYouTubeVideoId(location.href),
        videoTitle: getVideoTitle(),
        channelName: getChannelName(),
      };
    } catch (error) {
      return {
        ok: false,
        error: `Could not capture video frame: ${error?.message ?? error}`,
      };
    }
  }

  function getVideoTitle() {
    const el =
      document.querySelector('h1.ytd-watch-metadata yt-formatted-string') ||
      document.querySelector('ytd-reel-video-renderer[is-active] h2.title') ||
      document.querySelector('#title h1 yt-formatted-string');
    const raw = el?.textContent?.trim();
    if (raw) return raw;
    return document.title.replace(/\s*-\s*YouTube$/, '').trim();
  }

  function getChannelName() {
    const el =
      document.querySelector('#owner #channel-name a') ||
      document.querySelector('ytd-reel-video-renderer[is-active] #channel-name a') ||
      document.querySelector('ytd-video-owner-renderer #channel-name a');
    return el?.textContent?.trim() || '';
  }

  // -------------------------------------------------------------------------
  // In-player Shadow-DOM toast (works in normal, theater, and fullscreen)
  // -------------------------------------------------------------------------
  let toastHost = null;
  let toastShadow = null;
  let toastHideTimer = null;

  function getToastMountTarget() {
    if (location.pathname.startsWith('/shorts/')) {
      return document.querySelector('ytd-reel-video-renderer[is-active] #player-container') ||
        document.querySelector('#shorts-player') ||
        document.body;
    }
    return document.querySelector('#movie_player') || document.body;
  }

  function ensureToastRoot() {
    const target = getToastMountTarget();
    if (!target) return null;
    if (toastHost && toastHost.parentElement === target && toastShadow) {
      return toastShadow;
    }
    if (toastHost) toastHost.remove();
    toastHost = document.createElement('div');
    toastHost.setAttribute('data-linestack-toast', 'true');
    toastHost.style.cssText = 'position:absolute;top:16px;right:16px;z-index:2147483647;pointer-events:none;';
    if (target === document.body) {
      toastHost.style.position = 'fixed';
    }
    toastShadow = toastHost.attachShadow({ mode: 'open' });
    const style = document.createElement('style');
    style.textContent = `
      .ls-toast {
        pointer-events: auto;
        display: flex;
        align-items: center;
        gap: 10px;
        max-width: 320px;
        padding: 8px 12px;
        border-radius: 999px;
        background: rgba(18, 22, 19, 0.92);
        color: #f4f1e9;
        border: 1px solid rgba(255, 255, 255, 0.14);
        box-shadow: 0 8px 24px rgba(0, 0, 0, 0.38);
        font: 500 12.5px/1.3 -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
        backdrop-filter: blur(8px);
        opacity: 0;
        transform: translateY(-6px);
        transition: opacity 160ms ease, transform 160ms ease;
      }
      .ls-toast.is-visible {
        opacity: 1;
        transform: translateY(0);
      }
      .ls-toast.is-error {
        background: rgba(95, 22, 22, 0.94);
        border-color: rgba(255, 140, 140, 0.35);
      }
      .ls-dot {
        width: 7px;
        height: 7px;
        border-radius: 50%;
        background: #58b970;
        flex: 0 0 auto;
      }
      .ls-toast.is-error .ls-dot { background: #ff7b7b; }
      .ls-body {
        display: flex;
        align-items: baseline;
        gap: 6px;
        min-width: 0;
        flex: 1;
      }
      .ls-title {
        font-weight: 600;
        white-space: nowrap;
      }
      .ls-caption {
        color: rgba(244, 241, 233, 0.72);
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
        font-size: 12px;
      }
      .ls-undo {
        flex: 0 0 auto;
        appearance: none;
        border: 1px solid rgba(255, 255, 255, 0.22);
        background: rgba(255, 255, 255, 0.1);
        color: #f4f1e9;
        border-radius: 999px;
        padding: 3px 9px;
        font: 600 11.5px/1.2 inherit;
        cursor: pointer;
      }
      .ls-undo:hover { background: rgba(255, 255, 255, 0.22); }
    `;
    const box = document.createElement('div');
    box.className = 'ls-toast';
    toastShadow.append(style, box);
    target.appendChild(toastHost);
    return toastShadow;
  }

  function showCaptureToast({ frameId = null, count = 0, captionText = '', error = '' } = {}) {
    const shadow = ensureToastRoot();
    if (!shadow) return;
    const box = shadow.querySelector('.ls-toast');
    if (!box) return;
    clearTimeout(toastHideTimer);

    box.className = error ? 'ls-toast is-error' : 'ls-toast';
    box.replaceChildren();

    const dot = document.createElement('span');
    dot.className = 'ls-dot';

    const body = document.createElement('div');
    body.className = 'ls-body';

    const title = document.createElement('span');
    title.className = 'ls-title';
    title.textContent = error ? 'Capture failed' : (count > 0 ? `Captured #${count}` : 'Captured');

    const sub = document.createElement('span');
    sub.className = 'ls-caption';
    sub.textContent = error || (captionText ? captionText : 'Scene frame');

    body.append(title, sub);
    box.append(dot, body);

    if (!error && frameId) {
      const undoBtn = document.createElement('button');
      undoBtn.type = 'button';
      undoBtn.className = 'ls-undo';
      undoBtn.textContent = 'Undo';
      undoBtn.addEventListener('click', () => {
        clearTimeout(toastHideTimer);
        chrome.runtime.sendMessage({ action: 'undo-frame', frameId }, (res) => {
          if (chrome.runtime.lastError || !res?.ok) {
            box.classList.remove('is-visible');
            return;
          }
          title.textContent = 'Undone';
          sub.textContent = '';
          undoBtn.remove();
          toastHideTimer = setTimeout(() => box.classList.remove('is-visible'), 1200);
        });
      });
      box.appendChild(undoBtn);
    }

    requestAnimationFrame(() => box.classList.add('is-visible'));
    toastHideTimer = setTimeout(() => box.classList.remove('is-visible'), error ? 3000 : 4500);
  }

  // -------------------------------------------------------------------------
  // In-player capture button injection (Watch + Shorts, SPA-safe)
  // -------------------------------------------------------------------------
  const BUTTON_SVG = `<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="4" width="18" height="11" rx="2"/><path d="M5 18.5h14"/><path d="M7 21.5h10"/><circle cx="12" cy="9.5" r="2.2"/></svg>`;

  function createCaptureButton(isShorts = false) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.setAttribute('data-linestack-btn', 'true');
    btn.setAttribute('aria-label', 'Capture frame with captions (LineStack)');
    btn.title = 'Capture frame (Ctrl+Shift+G / Cmd+Shift+G)';
    btn.innerHTML = BUTTON_SVG;

    if (isShorts) {
      btn.className = 'linestack-shorts-btn';
      btn.style.cssText = [
        'position:absolute',
        'right:12px',
        'bottom:96px',
        'z-index:20',
        'width:42px',
        'height:42px',
        'border-radius:50%',
        'border:1px solid rgba(255,255,255,0.22)',
        'background:rgba(15,15,15,0.72)',
        'color:#fff',
        'display:inline-flex',
        'align-items:center',
        'justify-content:center',
        'cursor:pointer',
        'backdrop-filter:blur(6px)',
      ].join(';');
    } else {
      btn.className = 'ytp-button linestack-ytp-btn';
      btn.style.cssText = 'display:inline-flex;align-items:center;justify-content:center;';
    }

    btn.addEventListener('click', async (ev) => {
      ev.stopPropagation();
      btn.disabled = true;
      try {
        const frame = await captureFrame();
        if (!frame?.ok) {
          showCaptureToast({ error: frame?.error || 'Could not capture frame.' });
          return;
        }
        chrome.runtime.sendMessage({ action: 'player-capture', frame }, (res) => {
          if (chrome.runtime.lastError) {
            showCaptureToast({ error: chrome.runtime.lastError.message });
            return;
          }
          if (res?.ok) {
            showCaptureToast({
              frameId: res.frameId,
              count: res.count,
              captionText: res.captionText,
            });
          } else {
            showCaptureToast({ error: res?.error || 'Could not save frame.' });
          }
        });
      } finally {
        btn.disabled = false;
      }
    });

    return btn;
  }

  function injectPlayerButton() {
    const isShorts = location.pathname.startsWith('/shorts/');
    if (isShorts) {
      const activeReel = document.querySelector('ytd-reel-video-renderer[is-active]');
      if (!activeReel) return;
      if (activeReel.querySelector('[data-linestack-btn="true"]')) return;
      const host = activeReel.querySelector('#player-container') || activeReel;
      host.appendChild(createCaptureButton(true));
      return;
    }

    const controls = document.querySelector('#movie_player .ytp-right-controls');
    if (!controls) return;
    if (controls.querySelector('[data-linestack-btn="true"]')) return;
    const settingsBtn = controls.querySelector('.ytp-settings-button');
    const btn = createCaptureButton(false);
    if (settingsBtn && settingsBtn.parentElement === controls) {
      controls.insertBefore(btn, settingsBtn);
    } else {
      controls.prepend(btn);
    }
  }

  let injectScheduled = false;
  function scheduleInjectPlayerButton() {
    if (injectScheduled) return;
    injectScheduled = true;
    requestAnimationFrame(() => {
      injectScheduled = false;
      injectPlayerButton();
    });
  }

  injectPlayerButton();
  // -------------------------------------------------------------------------
  // Event-driven Caption-Change Auto-Capture (Task 2.1)
  // -------------------------------------------------------------------------
  let captionObserver = null;
  let captionSettleTimer = null;
  let captionMaxWaitTimer = null;
  let captionWatchActive = false;
  let captionWatchVideoId = null;
  let lastWatchedCaption = '';
  let captionDebounceMs = 350;
  let captionMaxWaitMs = 1500;

  function setButtonsRecording(active) {
    for (const btn of document.querySelectorAll('[data-linestack-btn="true"]')) {
      btn.classList.toggle('is-recording', active);
      if (active) {
        btn.style.boxShadow = 'inset 0 0 0 2px rgba(235, 87, 87, 0.85)';
      } else {
        btn.style.boxShadow = '';
      }
    }
  }

  function readCurrentCaptionText() {
    const video = getVideoElement();
    const player = video?.closest('.html5-video-player') || document.querySelector('#movie_player');
    const data = getCaptionData(player);
    if (!data?.lines?.length) return '';
    return normalizeCaptionText(data.lines.map((l) => l.text).join(' '));
  }

  function isVideoCapturable() {
    const video = getVideoElement();
    if (!video || video.paused || video.ended || video.readyState < 2) return false;
    const player = video.closest('.html5-video-player');
    if (player?.classList.contains('ad-showing')) return false;
    return true;
  }

  async function flushCaptionCapture() {
    clearTimeout(captionSettleTimer);
    clearTimeout(captionMaxWaitTimer);
    captionSettleTimer = null;
    captionMaxWaitTimer = null;
    if (!captionWatchActive) return;
    if (!isVideoCapturable()) return;

    const current = readCurrentCaptionText();
    const transition = classifyCaptionTransition(lastWatchedCaption, current);
    if (transition === 'unchanged' || transition === 'disappeared') return;

    const frame = await captureFrame();
    if (!frame?.ok) return;
    const frameNorm = normalizeCaptionText(frame.captionText);
    if (!frameNorm) return;
    lastWatchedCaption = frameNorm;
    chrome.runtime.sendMessage({ action: 'caption-frame-captured', frame }, () => {
      void chrome.runtime.lastError;
    });
  }

  function onCaptionDomMutation() {
    if (!captionWatchActive) return;
    const curVideoId = canonicalYouTubeVideoId(location.href);
    if (captionWatchVideoId && curVideoId && curVideoId !== captionWatchVideoId) {
      stopCaptionWatch('navigated');
      return;
    }
    if (!isVideoCapturable()) return;

    const current = readCurrentCaptionText();
    const transition = classifyCaptionTransition(lastWatchedCaption, current);
    if (transition === 'unchanged' || transition === 'disappeared') return;

    clearTimeout(captionSettleTimer);
    captionSettleTimer = setTimeout(flushCaptionCapture, captionDebounceMs);
    if (!captionMaxWaitTimer) {
      captionMaxWaitTimer = setTimeout(flushCaptionCapture, captionMaxWaitMs);
    }
  }

  function startCaptionWatch({ debounceMs = 350, maxWaitMs = 1500 } = {}) {
    stopCaptionWatch();
    captionWatchActive = true;
    captionWatchVideoId = canonicalYouTubeVideoId(location.href);
    captionDebounceMs = debounceMs;
    captionMaxWaitMs = maxWaitMs;
    lastWatchedCaption = '';

    const target =
      document.querySelector('#movie_player .ytp-caption-window-container') ||
      document.querySelector('#movie_player') ||
      document.body;
    captionObserver = new MutationObserver(onCaptionDomMutation);
    captionObserver.observe(target, { childList: true, subtree: true, characterData: true });
    setButtonsRecording(true);

    const ccBtn = document.querySelector('#movie_player .ytp-subtitles-button');
    const captionsEnabled = ccBtn ? ccBtn.getAttribute('aria-pressed') === 'true' : true;

    // Capture immediately if a caption is already visible on screen
    if (isVideoCapturable() && readCurrentCaptionText()) {
      flushCaptionCapture();
    }
    return { ok: true, captionsEnabled };
  }

  function stopCaptionWatch(reason = null) {
    captionWatchActive = false;
    clearTimeout(captionSettleTimer);
    clearTimeout(captionMaxWaitTimer);
    captionSettleTimer = null;
    captionMaxWaitTimer = null;
    if (captionObserver) {
      captionObserver.disconnect();
      captionObserver = null;
    }
    setButtonsRecording(false);
    if (reason) {
      chrome.runtime.sendMessage({ action: 'caption-watch-state', active: false, reason }, () => {
        void chrome.runtime.lastError;
      });
    }
  }

  window.addEventListener('yt-navigate-finish', () => {
    scheduleInjectPlayerButton();
    if (captionWatchActive) {
      const curVideoId = canonicalYouTubeVideoId(location.href);
      if (captionWatchVideoId && curVideoId !== captionWatchVideoId) {
        stopCaptionWatch('navigated');
      }
    }
  });
  const playerMountObserver = new MutationObserver(scheduleInjectPlayerButton);
  if (document.body) {
    playerMountObserver.observe(document.body, { childList: true, subtree: true });
  }

  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (message?.action === 'capture-frame') {
      captureFrame().then(sendResponse).catch((err) => {
        sendResponse({ ok: false, error: err?.message ?? err });
      });
      return true;
    }
    if (message?.action === 'start-caption-watch') {
      const res = startCaptionWatch(message);
      sendResponse(res);
      return true;
    }
    if (message?.action === 'stop-caption-watch') {
      stopCaptionWatch();
      sendResponse({ ok: true });
      return true;
    }
    if (message?.action === 'show-capture-toast') {
      showCaptureToast(message);
      sendResponse({ ok: true });
      return true;
    }
    if (message?.action === 'seek-to') {
      const videos = [...document.querySelectorAll('video')];
      const active = videos.find((v) => !v.paused) || videos[0];
      if (active && typeof message.time === 'number') {
        active.currentTime = message.time;
        active.play().catch(() => {});
        sendResponse({ ok: true });
      } else {
        sendResponse({ ok: false, error: 'No video found' });
      }
      return true;
    }
  });

  window.youtubeFrameGrabber = { captureFrame };
  },
});
