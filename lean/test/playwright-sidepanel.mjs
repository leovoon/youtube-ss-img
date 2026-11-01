// Manual check (not a CI gate): loads .output/chrome-mv3 unpacked in
// Playwright's Chromium, opens sidepanel.html (the extension page CSP applies)
// and calls the Lean exports there. Playwright is not a repo dependency:
//   npm i --no-save playwright && npx playwright install chromium
//   npm run build && node lean/test/playwright-sidepanel.mjs
import { chromium } from 'playwright';
import * as core from '../../extension/core.js';
import { mkdtempSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ext = fileURLToPath(new URL('../../.output/chrome-mv3', import.meta.url));
const chunk = readdirSync(join(ext, 'chunks')).find((f) => f.startsWith('lean-core-'));
const ctx = await chromium.launchPersistentContext(mkdtempSync(join(tmpdir(), 'lean-sidepanel-')), {
  channel: 'chromium',
  headless: true,
  args: [`--disable-extensions-except=${ext}`, `--load-extension=${ext}`],
});
const worker = ctx.serviceWorkers()[0] ?? (await ctx.waitForEvent('serviceworker'));
const page = await ctx.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
await page.goto(`chrome-extension://${new URL(worker.url()).host}/sidepanel.html`);
const result = await page.evaluate(async (chunk) => {
  // Same module instance the side panel's own import() created.
  const lean = await import(`/chunks/${chunk}`);
  const started = performance.now();
  for (let i = 0; i < 10000; i++) lean.hammingDistance('0101010101010101', '1101010101010100');
  return {
    marks: performance.getEntriesByType('mark').map((e) => e.name),
    clamp: [lean.clamp(-5, 0, 10), lean.clamp(15, 0, 10), lean.clamp(0.25, -1, 1)],
    hamming: [lean.hammingDistance('0101', '0110'), lean.hammingDistance('1111', '1111'), String(lean.hammingDistance('', ''))],
    // A real DOMRect (read by reference) and a Uint8Array (copied as bytes).
    insertion: lean.insertionIndexForPoint(3, new DOMRect(0, 0, 100, 200), 50, 150),
    dHash: lean.dHashFromGray(Uint8Array.from({ length: 72 }, (_, i) => (i * 37) % 256)),
    reorder: lean.reorderByInsertion(['a', 'b', 'c'], 0, 3),
    tenThousandCallsMs: performance.now() - started,
  };
}, chunk);
await ctx.close();
console.log(JSON.stringify(result));
const expected = JSON.stringify({
  clamp: [0, 10, 0.25],
  hamming: [2, 0, 'Infinity'],
  insertion: 4,
  dHash: core.dHashFromGray(Uint8Array.from({ length: 72 }, (_, i) => (i * 37) % 256)),
  reorder: ['b', 'c', 'a'],
});
const { clamp, hamming, insertion, dHash, reorder } = result;
if (JSON.stringify({ clamp, hamming, insertion, dHash, reorder }) !== expected || errors.length) {
  console.error('side panel check failed', errors);
  process.exit(1);
}
