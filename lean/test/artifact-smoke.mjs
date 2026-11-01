// Checks that the extension `npm run build` emitted (.output/chrome-mv3)
// ships the Lean build the Node tests ran (lean/test/build-lean.mjs, via
// lasm-node.mjs): the same Wasm bytes, loaded by the side panel only.
//   npm run build && node lean/test/artifact-smoke.mjs
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { basename, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { leanBuildFiles } from './lean-build-path.mjs';

const output = fileURLToPath(new URL('../../.output/chrome-mv3/', import.meta.url));
const tested = leanBuildFiles();

const wasms = readdirSync(join(output, 'assets')).filter((f) => f.endsWith('.wasm'));
assert.equal(wasms.length, 1, `one wasm asset expected, got ${wasms}`);
const [wasm] = wasms;
assert.ok(readFileSync(join(output, 'assets', wasm)).equals(readFileSync(tested.wasm)),
  `assets/${wasm} differs from the tested ${tested.wasm}`);
await WebAssembly.compile(readFileSync(join(output, 'assets', wasm)));

const chunks = readdirSync(join(output, 'chunks'));
const loaders = chunks.filter((f) => readFileSync(join(output, 'chunks', f), 'utf8').includes(wasm));
assert.ok(loaders.length === 1 && loaders[0].startsWith('sidepanel-'), `wasm loaded from ${loaders} (expected the side panel chunk)`);
const contentScript = readFileSync(join(output, 'content-scripts', 'content.js'), 'utf8');
assert.ok(!contentScript.includes('.wasm') && !contentScript.includes('WebAssembly'), 'content script must not load the Lean wasm');

const manifest = JSON.parse(readFileSync(join(output, 'manifest.json'), 'utf8'));
assert.match(manifest.content_security_policy.extension_pages, /'wasm-unsafe-eval'/);
console.log(`lean artifact ok: assets/${wasm} == ${basename(tested.wasm)} (tested), loaded by chunks/${loaders[0]}`);
