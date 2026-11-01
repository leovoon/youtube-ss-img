// Differential test: every core.js export ported to Lean (lean/LineStack/
// Core.lean, built into .output/chrome-mv3 by `npm run build`) must return
// exactly what extension/core.js returns, on seeded random inputs. Results
// are compared with Object.is (so -0, NaN and Infinity count), and object
// identity is checked where callers rely on it (reorderByInsertion,
// latestCaptureFrame).
//   npm run build && node lean/test/core-differential.mjs [cases-per-function]
import assert from 'node:assert/strict';
import * as js from '../../extension/core.js';
import { loadLeanArtifact } from './load-artifact.mjs';

const { lean } = await loadLeanArtifact();
const CASES = Number(process.argv[2] ?? 2000);

// mulberry32, fixed seed: failures are reproducible.
let seed = 0x5eed1234;
function random() {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = seed;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}
const int = (lo, hi) => lo + Math.floor(random() * (hi - lo + 1));
const pick = (xs) => xs[int(0, xs.length - 1)];
const bool = () => random() < 0.5;
// Coordinates: mostly small integers and halves (so ties and exact midpoints
// happen), sometimes arbitrary doubles, negatives and -0.
const coord = () => pick([() => int(-20, 20), () => int(-40, 40) / 2, () => (random() - 0.5) * 1000, () => -0, () => 0]) ();

function same(actual, expected, path = '') {
  if (typeof expected === 'object' && expected !== null) {
    assert.equal(typeof actual, 'object', `${path}: ${actual} vs ${JSON.stringify(expected)}`);
    assert.ok(actual !== null, `${path}: null vs ${JSON.stringify(expected)}`);
    assert.deepEqual(Object.keys(actual).sort(), Object.keys(expected).sort(), `${path}: keys`);
    for (const key of Object.keys(expected)) same(actual[key], expected[key], `${path}.${key}`);
  } else {
    assert.ok(Object.is(actual, expected), `${path}: lean ${String(actual)} !== js ${String(expected)}`);
  }
}

function check(name, makeArgs, compare = same) {
  for (let i = 0; i < CASES; i++) {
    const args = makeArgs();
    let expected;
    let actual;
    try {
      expected = js[name](...args);
      actual = lean[name](...args);
      compare(actual, expected, name);
    } catch (error) {
      console.error(`${name} differs on case ${i}:`, JSON.stringify(args), '\njs:', expected, '\nlean:', actual);
      throw error;
    }
  }
  console.log(`ok ${name} (${CASES} cases)`);
}

same(lean.AUTO_DEDUP_HASH_THRESHOLD, js.AUTO_DEDUP_HASH_THRESHOLD, 'AUTO_DEDUP_HASH_THRESHOLD');

check('chooseActiveVideoIndex', () => [Array.from({ length: int(0, 6) }, () => {
  const candidate = {
    visible: random() < 0.8,
    playing: bool(),
    centerDistance: pick([() => int(0, 5), () => random() * 500]) (),
  };
  const ratio = pick([undefined, null, 'absent', 0, 0.1, 0.2499, 0.25, 0.5, 0.95, 1, random()]);
  if (ratio !== 'absent') candidate.visibleRatio = ratio;
  return candidate;
})]);

class FakeDomRect {
  constructor(left, top, width, height) {
    Object.assign(this, { left, top, width, height });
  }
}
check('insertionIndexForPoint', () => {
  const box = [coord(), coord(), pick([() => int(0, 10), coord]) (), pick([() => int(0, 10), coord]) ()];
  // Plain objects are copied into Lean; class instances (DOMRect) are read by reference.
  const rect = bool() ? { left: box[0], top: box[1], width: box[2], height: box[3] } : new FakeDomRect(...box);
  const x = bool() ? rect.left + rect.width / 2 : coord();
  const y = bool() ? rect.top + rect.height / 2 : coord();
  return [int(0, 10), rect, x, y];
});

check('stripDropTarget', () => {
  const n = int(0, 6);
  const order = Array.from({ length: n }, (_, k) => k).sort(() => random() - 0.5);
  const slots = order.map((index) => {
    const top = pick([() => int(0, 4) * 50, coord]) ();
    return { index, top, bottom: top + pick([50, 100, int(0, 120)]) };
  });
  const pointerY = bool() && slots.length ? (slots[0].top + slots[0].bottom) / 2 : pick([() => int(-50, 350), coord]) ();
  return [slots, int(-1, n), pointerY];
});

check('edgeScrollVelocity', () => {
  const top = pick([0, coord()]);
  const bottom = top + pick([600, int(0, 200), 50]);
  const zone = pick([48, int(1, 60), random() * 60, 0]);
  const maxSpeed = pick([16, int(0, 30), random() * 30]);
  const pointerY = pick([() => int(top - 100, bottom + 100), () => top + zone, () => bottom - zone, coord]) ();
  return [pointerY, top, bottom, zone, maxSpeed];
});

const reorderCompare = (items) => (actual, expected) => {
  assert.equal(actual === items, expected === items, 'returns items itself on a no-op');
  assert.equal(actual.length, expected.length);
  for (let k = 0; k < expected.length; k++) assert.equal(actual[k], expected[k], `item ${k} (identity)`);
};
for (let i = 0; i < CASES; i++) {
  const items = Array.from({ length: int(0, 6) }, (_, k) => ({ id: k }));
  const args = [items, int(-2, items.length + 2), int(-2, items.length + 2)];
  try {
    reorderCompare(items)(lean.reorderByInsertion(...args), js.reorderByInsertion(...args));
  } catch (error) {
    console.error('reorderByInsertion differs on', JSON.stringify(args));
    throw error;
  }
}
console.log(`ok reorderByInsertion (${CASES} cases)`);

check('latestCaptureFrame', () => [Array.from({ length: int(0, 3) }, (_, k) => ({ id: k }))], (actual, expected) =>
  assert.equal(actual, expected));

const SPACES = ['\t', '\n', '\v', '\f', '\r', ' ', '\u00a0', '\u1680', '\u2000', '\u2005', '\u200a', '\u2028',
  '\u2029', '\u202f', '\u205f', '\u3000', '\ufeff'];
const NOT_SPACES = ['a', 'b', 'Z', '0', '1', '.', 'é', '中', '\u200b', '\u0085', '\u180e', '😀'];
const text = (maxLength = 12) => Array.from({ length: int(0, maxLength) }, () => (random() < 0.4 ? pick(SPACES) : pick(NOT_SPACES))).join('');
check('normalizeCaptionText', () => [pick([() => text(), () => text(3), () => null, () => undefined, () => true, () => false]) ()]);

check('dHashFromGray', () => {
  const width = pick([undefined, 9, int(0, 5)]);
  const height = pick([undefined, 8, int(0, 5)]);
  const needed = (width ?? 9) * (height ?? 8);
  const length = pick([needed, needed + int(1, 3), Math.max(0, needed - int(1, 3)), 0]);
  const pixels = Array.from({ length }, () => pick([() => int(0, 3), () => int(0, 255)]) ());
  const gray = pick([() => pixels, () => Uint8Array.from(pixels), () => null, () => undefined]) ();
  return width === undefined && height === undefined ? (bool() ? [gray] : [gray, undefined, undefined]) : [gray, width, height];
});

// BMP-only text: on astral characters Lean counts scalar values and JS UTF-16
// code units (documented in lean/TRUSTED.md); hashes are '0'/'1' strings.
const bmpText = (maxLength) => text(maxLength).replaceAll('😀', 'x');
const bits = (length) => Array.from({ length }, () => (random() < 0.5 ? '0' : '1')).join('');
check('hammingDistance', () => {
  const length = int(0, 10);
  const a = pick([() => bits(length), () => bmpText(5), () => null, () => 1]) ();
  const b = pick([() => bits(length), () => bits(int(0, 10)), () => bmpText(5), () => a, () => undefined]) ();
  return [a, b];
});

const CAPTIONS = ['', ' ', 'hi', ' hi ', 'hi\n', 'hi there', 'hi\n  there', 'old line', null, undefined];
const HASHES = ['0'.repeat(8), '0'.repeat(7) + '1', '1'.repeat(4) + '0'.repeat(4), '1'.repeat(8), '0'.repeat(9), '', null, undefined, 7];
const signature = () => pick([
  () => ({ captionText: pick(CAPTIONS), hash: pick(HASHES) }),
  () => ({ hash: pick(HASHES) }),
  () => null,
  () => undefined,
]) ();
check('isDuplicateAutoCapture', () => {
  const args = [signature(), signature()];
  const threshold = pick(['default', undefined, null, 0, 1, 2, 4.5, 6, 8, -1]);
  if (threshold !== 'default') args.push(threshold);
  return args;
});

console.log('lean core differential ok');
