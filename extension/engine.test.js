import test from 'node:test';
import assert from 'node:assert/strict';
import {
  MAX_PAGE_HEIGHT,
  maxPageHeight,
  paginate,
  lineStackCrop,
  lineStackItemHeight,
  clampNum,
  coverRect,
  collageLayout,
} from './lean-core.js'; // engine.js's layout math (the Lean port)
import { MAX_PAGE_HEIGHT as ENGINE_MAX_PAGE_HEIGHT } from './engine.js';

test('engine.js re-exports MAX_PAGE_HEIGHT', () => {
  assert.equal(ENGINE_MAX_PAGE_HEIGHT, MAX_PAGE_HEIGHT);
  assert.deepEqual(MAX_PAGE_HEIGHT, { 720: 18000, 1080: 12000 });
});

test('maxPageHeight looks up the output width, falling back to 720', () => {
  assert.equal(maxPageHeight(720), 18000);
  assert.equal(maxPageHeight(1080), 12000);
  assert.equal(maxPageHeight(1440), 18000);
  assert.equal(maxPageHeight(undefined), 18000);
});

test('paginate starts a page when the next item would exceed maxHeight', () => {
  const items = [100, 200, 300, 50, 500, 10].map((height, id) => ({ id, height }));
  const pages = paginate(items, 400);
  assert.deepEqual(pages.map((p) => p.items.map((it) => it.id)), [[0, 1], [2, 3], [4], [5]]);
  assert.deepEqual(pages.map((p) => p.height), [300, 350, 500, 10]);
  assert.equal(pages[0].items[0], items[0], 'keeps item identity');
  assert.deepEqual(paginate([], 400), []);
});

test('paginate keeps items in order, sums heights, respects maxHeight, no empty pages', () => {
  let seed = 7;
  const random = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
  for (let n = 0; n < 500; n++) {
    const items = Array.from({ length: Math.floor(random() * 12) }, (_, id) => ({ id, height: Math.floor(random() * 300) }));
    const maxHeight = Math.floor(random() * 600);
    const pages = paginate(items, maxHeight);
    assert.deepEqual(pages.flatMap((p) => p.items), items);
    for (const page of pages) {
      assert.ok(page.items.length > 0);
      assert.equal(page.height, page.items.reduce((sum, it) => sum + it.height, 0));
      if (page.items.length >= 2) assert.ok(page.height <= maxHeight);
    }
  }
});

test('lineStackCrop defaults, legacy cropRatio and two-direction crops', () => {
  const near = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-12, `${actual} vs ${expected}`);
  const dflt = lineStackCrop({}, 0.2);
  near(dflt.cropTop, 0.8);
  assert.equal(dflt.cropBottom, 0);
  near(dflt.keptRatio, 0.2);
  const legacy = lineStackCrop({ cropRatio: 0.3 }, 0.2);
  near(legacy.cropTop, 0.7);
  near(legacy.keptRatio, 0.3);
  // Either crop number switches to two-direction mode; the other defaults.
  near(lineStackCrop({ cropBottom: 0.1, cropRatio: 0.5 }, 0.25).cropTop, 0.75);
  assert.equal(lineStackCrop({ cropTop: 0.5, cropRatio: 0.9 }, 0.2).cropBottom, 0);
  near(lineStackCrop({ cropTop: 0.5, cropBottom: 0.2 }, 0.2).keptRatio, 0.3);
});

test('lineStackCrop clamps to a kept band of at least 5%', () => {
  const over = lineStackCrop({ cropTop: 1.2, cropBottom: 0.3 }, 0.2);
  assert.equal(over.cropTop, 0.95);
  assert.equal(over.keptRatio, 0.05);
  // 1 - 0.95 - 0.05 is 4.2e-17 in doubles, not 0.
  assert.equal(over.cropBottom, 1 - 0.95 - 0.05);
  const sum = lineStackCrop({ cropTop: 0.5, cropBottom: 0.6 }, 0.2);
  assert.equal(sum.cropTop, 0.5);
  assert.ok(Math.abs(sum.cropBottom - 0.45) < 1e-12);
  assert.equal(sum.keptRatio, 0.05);
});

test('lineStackCrop computes keptRatio before clamping (negative crops overflow the frame)', () => {
  // Pins current behavior (lean/PROOFS.md, lineStackCrop_negative_overflow):
  // cropTop is clamped to 0 but keptRatio stays 1.5, so the source band
  // [cropTop, cropTop + keptRatio] runs past the bottom of the frame.
  assert.deepEqual(lineStackCrop({ cropTop: -0.5, cropBottom: 0 }, 0.2), { cropTop: 0, cropBottom: 0, keptRatio: 1.5 });
});

test('lineStackItemHeight scales to outputWidth with Math.round', () => {
  assert.equal(lineStackItemHeight(1920, 1080, true, 0.2, 1080), 608); // 1080 * 0.5625 = 607.5
  assert.equal(lineStackItemHeight(1920, 1080, false, 0.2, 1080), 122); // round(216 * 0.5625 = 121.5)
  assert.equal(lineStackItemHeight(1280, 720, false, 0.05, 720), 20); // round(36 * 0.5625 = 20.25)
});

test('clampNum maps non-finite values to 0, then clamps', () => {
  assert.equal(clampNum(2, -1, 1), 1);
  assert.equal(clampNum(-2, -1, 1), -1);
  assert.equal(clampNum(0.25, -1, 1), 0.25);
  assert.equal(clampNum(NaN, -1, 1), 0);
  assert.equal(clampNum(Infinity, -1, 1), 0);
  assert.equal(clampNum(NaN, 2, 3), 2);
});

test('coverRect cover-fits and pans within the overflow', () => {
  assert.deepEqual(coverRect(1920, 1080, 10, 20, 400, 400, null), { x: 10 + (400 - 1920 * (400 / 1080)) / 2, y: 20, w: 1920 * (400 / 1080), h: 400 });
  const minus = coverRect(200, 100, 0, 0, 100, 100, { offsetX: -1 });
  assert.equal(minus.x + minus.w, 100);
  const plus = coverRect(200, 100, 0, 0, 100, 100, { offsetX: 5 });
  assert.equal(plus.x, 0);
  const zoomed = coverRect(100, 100, 0, 0, 100, 100, { zoom: 2, offsetY: 1 });
  assert.deepEqual(zoomed, { x: -50, y: 0, w: 200, h: 200 });
  for (const view of [null, { zoom: 0.5 }, { zoom: 3, offsetX: 0.3, offsetY: -0.7 }, { offsetX: NaN }]) {
    const r = coverRect(640, 360, 5, 5, 120, 90, view);
    assert.ok(r.x <= 5 + 1e-9 && r.x + r.w >= 125 - 1e-9 && r.y <= 5 + 1e-9 && r.y + r.h >= 95 - 1e-9);
  }
});

test('collageLayout grid places cells row by row', () => {
  const items = Array.from({ length: 5 }, () => ({ natW: 16, natH: 9 }));
  const { cells, height } = collageLayout(items, { layout: 'grid', columns: 2, cellAspect: 2, outputWidth: 1000, gap: 10 });
  assert.equal(cells.length, 5);
  assert.deepEqual(cells[0], { x: 10, y: 10, w: 485, h: 242.5 });
  assert.deepEqual(cells[3], { x: 505, y: 262.5, w: 485, h: 242.5 });
  assert.deepEqual(cells[4], { x: 10, y: 515, w: 485, h: 242.5 });
  assert.equal(height, 10 + 3 * 252.5);
});

test('collageLayout strip stacks full-width cells', () => {
  const items = [{ natW: 1, natH: 1 }, { natW: 1, natH: 1 }];
  const { cells, height } = collageLayout(items, { layout: 'strip', columns: 1, cellAspect: 1, outputWidth: 100, gap: 10 });
  assert.deepEqual(cells, [{ x: 10, y: 10, w: 80, h: 80 }, { x: 10, y: 100, w: 80, h: 80 }]);
  assert.equal(height, 190);
});

test('collageLayout masonry packs blocks into the lowest columns', () => {
  const items = [
    { natW: 100, natH: 100, block: { colSpan: 2, heightScale: 1 } },
    { natW: 100, natH: 50, block: null },
    { natW: 100, natH: 100, block: { heightScale: 0.1 } },
    { natW: 100, natH: 100, block: { colSpan: 9 } },
  ];
  const { cells, height } = collageLayout(items, { layout: 'masonry', columns: 3, cellAspect: 1, outputWidth: 340, gap: 10 });
  assert.deepEqual(cells, [
    { x: 10, y: 10, w: 210, h: 210 },
    { x: 230, y: 10, w: 100, h: 50 },
    { x: 230, y: 70, w: 100, h: 35 }, // heightScale clamps to 0.35
    { x: 10, y: 230, w: 320, h: 320 }, // colSpan clamps to the 3 columns
  ]);
  assert.equal(height, 560);
});

test('collageLayout cells stay inside the canvas and never overlap (random layouts)', () => {
  // Grid/strip non-overlap and all-layout containment are proved in Lean
  // (lean/LineStack/Proofs/Engine.lean); masonry non-overlap is only checked here.
  let seed = 11;
  const random = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
  const eps = 1e-6;
  for (let n = 0; n < 400; n++) {
    const items = Array.from({ length: Math.floor(random() * 14) }, () => ({
      natW: 1 + Math.floor(random() * 2000),
      natH: Math.floor(random() * 2000),
      block: random() < 0.3 ? null : { colSpan: Math.floor(random() * 5), heightScale: random() * 4 },
    }));
    const c = {
      layout: ['grid', 'strip', 'masonry'][Math.floor(random() * 3)],
      columns: 1 + Math.floor(random() * 5),
      cellAspect: 0.5 + random() * 2,
      outputWidth: 200 + Math.floor(random() * 1500),
      gap: Math.floor(random() * 30),
    };
    const { cells, height } = collageLayout(items, c);
    assert.equal(cells.length, items.length);
    for (const r of cells) {
      assert.ok(r.x >= c.gap - eps && r.x + r.w + c.gap <= c.outputWidth + eps, `${c.layout} x`);
      assert.ok(r.y >= c.gap - eps && r.y + r.h + c.gap <= height + eps, `${c.layout} y`);
    }
    for (let i = 0; i < cells.length; i++) {
      for (let j = i + 1; j < cells.length; j++) {
        const a = cells[i];
        const b = cells[j];
        const apart = a.x + a.w <= b.x + eps || b.x + b.w <= a.x + eps || a.y + a.h <= b.y + eps || b.y + b.h <= a.y + eps;
        assert.ok(apart, `${c.layout} cells ${i} and ${j} overlap`);
      }
    }
  }
});

test('STYLE_PRESETS and formatTimestampRange', async () => {
  const { STYLE_PRESETS, formatTimestampRange } = await import('./engine.js');
  assert.equal(STYLE_PRESETS.seamless.margin, 0);
  assert.equal(STYLE_PRESETS.seamless.backgroundColor, '#FFFFFF');
  assert.ok(STYLE_PRESETS.darkroom && STYLE_PRESETS.paper && STYLE_PRESETS.filmstrip);
  assert.equal(formatTimestampRange([{ time: null }, { time: undefined }]), '');
  assert.equal(formatTimestampRange([{ time: 74 }]), '01:14');
  assert.equal(formatTimestampRange([{ time: 74 }, { time: 108 }]), '01:14 – 01:48');
  assert.equal(formatTimestampRange([{ time: 3661 }, { time: 3725 }]), '1:01:01 – 1:02:05');
});
