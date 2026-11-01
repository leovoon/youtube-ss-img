// Differential test: the layout math extension/engine.js uses, backed by Lean
// (extension/lean-core.js over lean/LineStack/Engine.lean, the browser build
// of lean/Main.lean), must return exactly what the original JS
// (extension/reference/engine-math.js) returns, on seeded random inputs.
// Numbers are compared with Object.is (so -0, NaN and Infinity count);
// paginate is also checked for item identity. Part of `npm test`:
//   node lean/test/build-lean.mjs && node --import ./lean/test/lasm-node.mjs --test lean/test/engine-differential.test.mjs
// LINESTACK_DIFF_CASES sets the cases per function (default 2000).
import test from 'node:test';
import assert from 'node:assert/strict';
import * as js from '../../extension/reference/engine-math.js';
import * as lean from '../../extension/lean-core.js';
import { MAX_PAGE_HEIGHT as ENGINE_MAX_PAGE_HEIGHT } from '../../extension/engine.js';

const CASES = Number(process.env.LINESTACK_DIFF_CASES ?? 2000);

// mulberry32, fixed seed: failures are reproducible.
let seed = 0x5eed4321;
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
// Edge values JS distinguishes: -0, NaN, ±Infinity, exact halves.
const special = () => pick([0, -0, NaN, Infinity, -Infinity, 0.5, -0.5, 1.5, -2.5, 0.49999999999999994]);
const ratio = () => pick([() => int(0, 20) / 20, () => random(), () => random() * 2 - 0.5, () => int(-4, 24) / 20, special]) ();
const size = () => pick([() => int(1, 4000), () => int(1, 40) * 16, () => random() * 3000, () => int(0, 3), special]) ();

function same(actual, expected, path = '') {
  if (typeof expected === 'object' && expected !== null) {
    assert.equal(typeof actual, 'object', `${path}: ${actual} vs ${JSON.stringify(expected)}`);
    assert.ok(actual !== null, `${path}: null vs ${JSON.stringify(expected)}`);
    assert.equal(Array.isArray(actual), Array.isArray(expected), `${path}: array`);
    assert.deepEqual(Object.keys(actual).sort(), Object.keys(expected).sort(), `${path}: keys`);
    for (const key of Object.keys(expected)) same(actual[key], expected[key], `${path}.${key}`);
  } else {
    assert.ok(Object.is(actual, expected), `${path}: lean ${String(actual)} !== js ${String(expected)}`);
  }
}

function check(name, makeArgs, compare = same) {
  test(`${name} (Lean vs original JS, ${CASES} cases)`, () => {
    for (let i = 0; i < CASES; i++) {
      const args = makeArgs();
      let expected;
      let actual;
      try {
        expected = js[name](...args);
        actual = lean[name](...args);
        compare(actual, expected, name);
      } catch (error) {
        console.error(`${name} differs on case ${i}:`, args, '\njs:', JSON.stringify(expected), '\nlean:', JSON.stringify(actual));
        throw error;
      }
    }
  });
}

test('MAX_PAGE_HEIGHT', () => {
  same(lean.MAX_PAGE_HEIGHT, js.MAX_PAGE_HEIGHT, 'MAX_PAGE_HEIGHT');
  assert.equal(ENGINE_MAX_PAGE_HEIGHT, lean.MAX_PAGE_HEIGHT);
});

check('maxPageHeight', () => [pick([720, 1080, 1440, 0, -0, NaN, undefined, null, 1080.5, 719])]);

check('paginate', () => {
  const height = () => pick([() => int(0, 600), () => random() * 600, () => int(-50, 50), special]) ();
  const items = Array.from({ length: int(0, 12) }, (_, id) => ({ id, height: height() }));
  return [items, pick([() => int(0, 1200), () => random() * 1200, () => 12000, special]) ()];
}, (actual, expected, path) => {
  same(actual, expected, path);
  actual.forEach((page, p) => page.items.forEach((it, k) => assert.equal(it, expected[p].items[k], `${path}: identity`)));
});

check('lineStackCrop', () => {
  const image = {};
  for (const key of ['cropTop', 'cropBottom', 'cropRatio']) {
    const value = pick(['absent', 'absent', undefined, null, '0.5', ratio, ratio, ratio]);
    if (value !== 'absent') image[key] = typeof value === 'function' ? value() : value;
  }
  if (bool()) image.isKeyframe = bool();
  return [image, pick([() => 0.2, ratio, () => undefined]) ()];
});

check('lineStackItemHeight', () => [size(), size(), pick([true, false, 0, 1, undefined, null, 'yes', '']), ratio(), pick([720, 1080, () => size()].map((v) => (typeof v === 'function' ? v() : v)))]);

check('clampNum', () => {
  const v = pick([() => random() * 4 - 2, () => int(-3, 3), special, () => undefined, () => null, () => '0.5', () => true]) ();
  const lo = pick([-1, 0, 1, -0, () => random() * 2 - 1].map((x) => (typeof x === 'function' ? x() : x)));
  const hi = pick([1, 0, -1, 2, -0, () => random() * 2].map((x) => (typeof x === 'function' ? x() : x)));
  return [v, lo, hi];
});

const view = () => pick([
  () => null,
  () => undefined,
  () => ({}),
  () => ({ zoom: pick([0, 1, 1.5, 2, 3, 0.5, NaN, null, undefined]) }),
  () => ({
    zoom: pick([1, 1.25, 2, 4, () => 1 + random() * 3, NaN, 0, -1].map((x) => (typeof x === 'function' ? x() : x))),
    offsetX: pick([0, -0, 1, -1, 0.5, -0.25, 2, -3, NaN, Infinity, null, undefined, '0.5', () => random() * 2 - 1].map((x) => (typeof x === 'function' ? x() : x))),
    offsetY: pick([0, 1, -1, 0.75, NaN, -Infinity, null, () => random() * 2 - 1].map((x) => (typeof x === 'function' ? x() : x))),
  }),
]) ();
const coord = () => pick([() => int(-20, 2000), () => random() * 1000, () => int(-40, 40) / 2, special]) ();
check('coverRect', () => [size(), size(), coord(), coord(), size(), size(), view()]);

// Collage columns are integers (TRUSTED.md: the Lean boundary rejects
// fractional `Math.max(1, columns)`, where masonry's `new Array` throws too).
const block = () => pick([
  () => null,
  () => undefined,
  () => ({}),
  () => ({ colSpan: pick([1, 2, 3, 4, 6, 0, 1.5, 2.5, -1, NaN, Infinity, undefined]), heightScale: pick([1, 0.35, 0.2, 0.5, 2.5, 3, 4, 0, NaN, undefined, () => random() * 3].map((x) => (typeof x === 'function' ? x() : x))) }),
]) ();
check('collageLayout', () => {
  const items = Array.from({ length: int(0, 14) }, () => ({
    natW: pick([1920, 1080, 1280, 720, () => int(1, 4000), () => random() * 2000].map((x) => (typeof x === 'function' ? x() : x))),
    natH: pick([1080, 1920, 720, () => int(0, 4000), () => random() * 2000].map((x) => (typeof x === 'function' ? x() : x))),
    block: block(),
  }));
  const c = {
    layout: pick(['grid', 'masonry', 'strip', 'other']),
    columns: pick([1, 2, 3, 4, 5, 6, 0, -2]),
    cellAspect: pick([16 / 9, 1, 4 / 3, 9 / 16, () => 0.5 + random() * 2].map((x) => (typeof x === 'function' ? x() : x))),
    outputWidth: pick([1080, 720, 1440, () => int(100, 3000)].map((x) => (typeof x === 'function' ? x() : x))),
    gap: pick([0, 8, 12, 16, 2.5, () => int(0, 40), () => random() * 30].map((x) => (typeof x === 'function' ? x() : x))),
  };
  return [items, c];
});
