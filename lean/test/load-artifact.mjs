// Loads the Lean (Lasm) chunk that `npm run build` emitted into
// .output/chrome-mv3 and returns its module, with the browser APIs the loader
// needs stubbed: `document` (the mount element, and the loader's auto-mount
// scan for `[data-lasm-app]`, which finds nothing), `self.location` (Vite
// resolves the wasm asset against it) and `fetch` of that extension URL
// (served from .output/chrome-mv3).
import assert from 'node:assert/strict';
import { readdirSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export async function loadLeanArtifact() {
  const output = fileURLToPath(new URL('../../.output/chrome-mv3/', import.meta.url));
  const chunk = readdirSync(join(output, 'chunks')).find((f) => f.startsWith('lean-core-'));
  assert.ok(chunk, 'no chunks/lean-core-*.js in .output/chrome-mv3 (run npm run build)');

  const origin = 'chrome-extension://artifact-smoke';
  globalThis.self = { location: { href: `${origin}/sidepanel.html` } };
  globalThis.fetch = async (url) => {
    const target = new URL(String(url));
    assert.ok(String(target).startsWith(`${origin}/`), `unexpected fetch ${target}`);
    const body = await readFile(join(output, decodeURIComponent(target.pathname)));
    return new Response(body, { headers: { 'content-type': 'application/wasm' } });
  };
  globalThis.document = {
    readyState: 'complete',
    createElement: () => ({ nodeType: 1, replaceChildren() {} }),
    querySelectorAll: () => [],
  };

  const started = performance.now();
  const lean = await import(pathToFileURL(join(output, 'chunks', chunk)).href);
  return { lean, chunk, loadMs: performance.now() - started };
}
