// Manual probe (not a CI gate): can a content script run the Lean wasm?
// Copies .output/chrome-mv3, adds a probe content script for 127.0.0.1 pages
// (the wasm and chunk made web-accessible), and loads a page without a CSP and
// one with `script-src 'self'` (stricter pages behave like this). Prints what
// worked. Needs Playwright (see playwright-sidepanel.mjs).
import { chromium } from 'playwright';
import http from 'node:http';
import { cpSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const built = fileURLToPath(new URL('../../.output/chrome-mv3', import.meta.url));
const ext = mkdtempSync(join(tmpdir(), 'lean-cs-ext-'));
cpSync(built, ext, { recursive: true });
const chunk = readdirSync(join(ext, 'chunks')).find((f) => f.startsWith('lean-core-'));
const wasm = readdirSync(join(ext, 'assets')).find((f) => f.endsWith('.wasm'));
writeFileSync(join(ext, 'cs-probe.js'), `(async () => {
  const out = {};
  try {
    const bytes = await (await fetch(chrome.runtime.getURL('assets/${wasm}'))).arrayBuffer();
    await WebAssembly.compile(bytes);
    out.compileWasm = 'ok';
  } catch (e) { out.compileWasm = 'ERR ' + String(e); }
  try {
    const lean = await import(chrome.runtime.getURL('chunks/${chunk}'));
    out.importLeanCore = 'ok hammingDistance=' + lean.hammingDistance('0101', '0110');
  } catch (e) { out.importLeanCore = 'ERR ' + e.message; }
  document.documentElement.dataset.probe = JSON.stringify(out);
})();`);
const manifest = JSON.parse(readFileSync(join(ext, 'manifest.json'), 'utf8'));
manifest.content_scripts = [{ matches: ['http://127.0.0.1/*'], js: ['cs-probe.js'] }];
manifest.host_permissions.push('http://127.0.0.1/*');
manifest.web_accessible_resources = [{ resources: ['assets/*', 'chunks/*'], matches: ['http://127.0.0.1/*'] }];
writeFileSync(join(ext, 'manifest.json'), JSON.stringify(manifest));

const server = http.createServer((req, res) => {
  const csp = req.url.startsWith('/strict') ? { 'content-security-policy': "script-src 'self'; object-src 'none'" } : {};
  res.writeHead(200, { 'content-type': 'text/html', ...csp });
  res.end('<!doctype html><title>probe</title>');
}).listen(0, '127.0.0.1');
await new Promise((resolve) => server.once('listening', resolve));
const ctx = await chromium.launchPersistentContext(mkdtempSync(join(tmpdir(), 'lean-cs-')), {
  channel: 'chromium', headless: true, args: [`--disable-extensions-except=${ext}`, `--load-extension=${ext}`],
});
if (!ctx.serviceWorkers().length) await ctx.waitForEvent('serviceworker');
for (const path of ['/no-csp', '/strict-csp']) {
  const page = await ctx.newPage();
  await page.goto(`http://127.0.0.1:${server.address().port}${path}`);
  await page.waitForFunction(() => document.documentElement.dataset.probe, null, { timeout: 15000 }).catch(() => {});
  console.log(path, await page.evaluate(() => document.documentElement.dataset.probe));
}
await ctx.close();
server.close();
