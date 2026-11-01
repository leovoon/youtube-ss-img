// Manual check (not a CI gate): loads .output/chrome-mv3 unpacked in
// Playwright's Chromium, opens sidepanel.html (the extension page CSP applies)
// and checks the side panel module, which imports the Lean (Lasm) WebAssembly
// through extension/core.js and extension/engine.js, loads and runs: the wasm
// is fetched, the boot code after the top-level await ran, and a collage of
// two seeded frames renders (collageLayout and coverRect run in Lean). Prints
// every console message. Playwright is not a repo dependency:
//   npm i --no-save playwright && npx playwright install chromium
//   npm run build && node lean/test/playwright-sidepanel.mjs
import { chromium } from 'playwright';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ext = fileURLToPath(new URL('../../.output/chrome-mv3', import.meta.url));
const ctx = await chromium.launchPersistentContext(mkdtempSync(join(tmpdir(), 'lean-sidepanel-')), {
  channel: 'chromium',
  headless: true,
  args: [`--disable-extensions-except=${ext}`, `--load-extension=${ext}`],
});
const worker = ctx.serviceWorkers()[0] ?? (await ctx.waitForEvent('serviceworker'));

// Two small frames, as the side panel stores captures.
await worker.evaluate(async () => {
  const frame = async (color, id) => {
    const canvas = new OffscreenCanvas(160, 90);
    const g = canvas.getContext('2d');
    g.fillStyle = color;
    g.fillRect(0, 0, 160, 90);
    const blob = await canvas.convertToBlob({ type: 'image/png' });
    const bytes = new Uint8Array(await blob.arrayBuffer());
    let binary = '';
    for (const b of bytes) binary += String.fromCharCode(b);
    return { id, url: `data:image/png;base64,${btoa(binary)}`, width: 160, height: 90, type: 'subtitle' };
  };
  await chrome.storage.local.set({ 'youtube-frame-grab.frames': [await frame('#c33', 'a'), await frame('#33c', 'b')] });
});

const page = await ctx.newPage();
const consoleLines = [];
const errors = [];
const requests = [];
page.on('request', (r) => requests.push(r.url()));
page.on('pageerror', (e) => { consoleLines.push(`[pageerror] ${e.message}`); errors.push(e.message); });
page.on('console', (m) => {
  consoleLines.push(`[${m.type()}] ${m.text()}`);
  if (m.type() === 'error') errors.push(m.text());
});
await page.goto(`chrome-extension://${new URL(worker.url()).host}/sidepanel.html`);
await page.waitForSelector('[data-icon].has-icon', { timeout: 15000 });
await page.click('[data-mode="collage"]');
await page.waitForFunction(() => {
  const img = document.getElementById('previewImg');
  return img?.src.startsWith('blob:') && img.complete && img.naturalWidth > 0;
}, null, { timeout: 15000 });
const result = await page.evaluate(() => {
  const img = document.getElementById('previewImg');
  return {
    booted: document.querySelectorAll('[data-icon].has-icon').length > 0,
    collage: { width: img.naturalWidth, height: img.naturalHeight },
    previewLabel: document.getElementById('previewLabel')?.textContent,
  };
});
result.wasm = requests.filter((u) => u.endsWith('.wasm')).map((u) => new URL(u).pathname);
await ctx.close();
console.log('console:', consoleLines.length ? `\n  ${consoleLines.join('\n  ')}` : '(none)');
console.log(JSON.stringify(result));
if (result.wasm.length !== 1 || !result.booted || result.collage.width <= 0 || errors.length) {
  console.error('side panel check failed', errors);
  process.exit(1);
}
console.log('side panel ok');
