// Lets plain Node import extension modules that load Lean
// (`import lean from '../lean/Main.lean?lasm'`, extension/lean-core.js):
//   node lean/test/build-lean.mjs && node --import ./lean/test/lasm-node.mjs --test …
// `?lasm` imports resolve to the browser build of lean/Main.lean that
// build-lean.mjs made (the loader + Wasm the extension ships). The browser
// APIs the loader needs are stubbed: `document` (the mount element, and the
// loader's auto-mount scan for `[data-lasm-app]`, which finds nothing) and
// `fetch` of file: URLs (the Wasm next to the loader).
import { registerHooks } from 'node:module';
import { readFile } from 'node:fs/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { leanBuild, leanBuildFiles } from './lean-build-path.mjs';

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (!specifier.endsWith('?lasm')) return nextResolve(specifier, context);
    const file = fileURLToPath(new URL(specifier.slice(0, -'?lasm'.length), context.parentURL));
    if (file !== leanBuild().source) throw new Error(`${specifier}: only lean/Main.lean is built for Node tests`);
    return { url: pathToFileURL(leanBuildFiles().entry).href, shortCircuit: true };
  },
});

const nodeFetch = globalThis.fetch;
globalThis.fetch = async (url, init) => {
  const target = new URL(String(url));
  if (target.protocol !== 'file:') return nodeFetch(url, init);
  return new Response(await readFile(target), { headers: { 'content-type': 'application/wasm' } });
};
globalThis.document ??= {
  readyState: 'complete',
  createElement: () => ({ nodeType: 1, replaceChildren() {} }),
  querySelectorAll: () => [],
};
