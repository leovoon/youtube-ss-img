import { defineBackground } from '#imports';
import {
  initStore,
  getActiveStackId,
  appendCapturedFrame,
  deleteFrames,
} from '../store.js';

async function saveBackgroundCapture(response) {
  try {
    await initStore();
    const stackId = await getActiveStackId();
    const { frame, count } = await appendCapturedFrame(
      stackId,
      response,
      { type: response.hasCaption ? 'subtitle' : 'keyframe' },
      'background'
    );
    return {
      ok: true,
      frameId: frame.id,
      stackId,
      count,
      captionText: response.captionText || '',
    };
  } catch (err) {
    return { ok: false, error: err?.message || String(err) };
  }
}

async function undoBackgroundFrame(frameId) {
  try {
    await initStore();
    const stackId = await getActiveStackId();
    const { count } = await deleteFrames(stackId, frameId, 'background');
    return { ok: true, count };
  } catch (err) {
    return { ok: false, error: err?.message || String(err) };
  }
}

export default defineBackground(() => {
  // Open the side panel directly when the toolbar icon is clicked.
  if (chrome.sidePanel?.setPanelBehavior) {
    chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(() => {});
  }

  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (message?.action === 'player-capture' && message.frame) {
      saveBackgroundCapture(message.frame).then(sendResponse);
      return true;
    }
    if (message?.action === 'undo-frame' && message.frameId) {
      undoBackgroundFrame(message.frameId).then(sendResponse);
      return true;
    }
  });

  chrome.commands.onCommand.addListener((command) => {
    if (command !== 'grab-frame') return;
    chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
      const tab = tabs?.[0];
      if (!tab?.id || !tab.url?.includes('youtube.com')) return;
      chrome.tabs.sendMessage(tab.id, { action: 'capture-frame' }, (response) => {
        if (chrome.runtime.lastError) {
          console.error(chrome.runtime.lastError.message);
          return;
        }
        if (response?.ok) {
          saveBackgroundCapture(response).then((saved) => {
            chrome.tabs.sendMessage(tab.id, {
              action: 'show-capture-toast',
              frameId: saved?.frameId || null,
              count: saved?.count || 0,
              captionText: saved?.captionText || '',
              error: saved?.ok ? undefined : (saved?.error || 'Could not save frame.'),
            }, () => { void chrome.runtime.lastError; });
          });
        } else {
          const err = response?.error || 'Could not capture frame.';
          console.error(err);
          chrome.tabs.sendMessage(tab.id, {
            action: 'show-capture-toast',
            error: err,
          }, () => { void chrome.runtime.lastError; });
        }
      });
    });
  });
});
