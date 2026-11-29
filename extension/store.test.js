import test from 'node:test';
import assert from 'node:assert/strict';
import { dataUrlToBlob, normalizeFrame } from './store.js';

test('dataUrlToBlob converts JPEG and PNG data URLs to Blobs', async () => {
  const sample = 'data:image/png;base64,iVBORw0KGgo=';
  const blob = dataUrlToBlob(sample);
  assert.ok(blob instanceof Blob);
  assert.equal(blob.type, 'image/png');
  assert.equal(blob.size, 8);
});

test('dataUrlToBlob throws on invalid input', () => {
  assert.throws(() => dataUrlToBlob('not-a-data-url'), /Invalid image data URL/);
});

test('normalizeFrame preserves frame and divider fields cleanly', () => {
  const frame = normalizeFrame({ width: 1280, height: 720, captionText: 'Hello' }, 0);
  assert.equal(frame.kind, 'frame');
  assert.equal(frame.type, 'keyframe');
  assert.equal(frame.hasBakedCaption, true);
  assert.equal(frame.cropPreset, 'default');

  const divider = normalizeFrame({ kind: 'divider', dividerLabel: 'Act II', dividerStyle: 'chapter', dividerHeight: 56 }, 1);
  assert.equal(divider.kind, 'divider');
  assert.equal(divider.dividerLabel, 'Act II');
  assert.equal(divider.dividerStyle, 'chapter');
  assert.equal(divider.dividerHeight, 56);
});
