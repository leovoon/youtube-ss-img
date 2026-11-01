# Lasm spike (stage 1): findings

Pipeline: `lean/Main.lean?lasm` → `@lasm/cli/vite` (in `wxt.config.ts`) runs
`lasm build --target browser --bundler` → WXT emits `chunks/lean-core-*.js`
(loader + glue) and `assets/app.*.wasm`.

## How JS calls one Lean function

Lasm 0.3.6 documents no per-function export for browser builds (the
`lasm.json` library interface is a legacy Node-pipeline fixture). The browser target mounts a
whole program; library-style calls work by having `main` publish
`Lasm.JS.Function.ofSyncFn` callbacks on the mount element (`lasm:app` `root`)
and return. `extension/lean-core.js` mounts on a detached `div` with top-level
await, so its exports are ordinary **synchronous** functions once the module
has loaded.

## What ran

| Check | Result |
| --- | --- |
| `npm run build` | wasm 476,360 B + chunk 35.85 kB + `THIRD_PARTY_NOTICES.lasm.txt` 97 kB emitted |
| `npm run test:lean-artifact` (Node, built chunk + wasm) | calls return expected values; load ≈ 30 ms |
| `lean/test/playwright-sidepanel.mjs` (Chromium 141, unpacked) | mounted; `clamp`/`hammingDistance` correct and sync; 10k calls ≈ 50 ms (≈5 µs/call) |
| Side panel without `'wasm-unsafe-eval'` | fails: `Refused to compile or instantiate WebAssembly module because neither 'wasm-eval' nor 'unsafe-eval' is an allowed source of script … "script-src 'self'"` → CSP added in `wxt.config.ts` |
| `npm run proofs` | 4 theorems, standard axioms only; a planted `sorry` fails the check |

## Content scripts: no

`lean/test/playwright-content-script.mjs` results:

- Page without CSP: raw `WebAssembly.compile` of the wasm works, but the
  Lasm/Vite loader resolves the wasm URL against `self.location` (the page), so
  importing the chunk fails (`expected magic word 00 61 73 6d, found 3c 21 64 6f`).
- Page with `script-src 'self'`: `WebAssembly.compile` itself throws
  `CompileError` (the page CSP blocks wasm in the content script's world).
- WXT bundles content scripts as classic scripts (no top-level await).

So content-script functions (`chooseActiveVideoIndex`) need a JS mirror with
differential tests against the Lean build.

## Size

Zip: 32.84 kB → 204.72 kB (+171.9 kB). Unpacked: +≈609 kB (wasm 476 kB,
loader chunk 36 kB, notices 97 kB). Lasm reports 124.6 KiB brotli transfer.

## Open issues for stage 2

- `extension/core.test.js` runs core.js under plain `node --test`; a core.js
  importing `?lasm` cannot load there. Needs a decision (e.g. tests against the
  built artifact as `artifact-smoke.mjs` does, or a split pure-JS/Lean module).
- CI moves to Node 24 (Lasm requires it); a cold CI build downloads Lean and
  Lasm's toolchain (npm optional deps + first-build extraction).

## Resolution (stage 4)

- `extension/core.js` and `extension/engine.js` now import the Lean
  functions statically, so the loader is bundled into the side panel chunk
  (no separate `chunks/lean-core-*.js`). Node tests run the same Lasm build
  through `lean/test/lasm-node.mjs` (a `?lasm` resolve hook plus
  `document`/`fetch` stubs) after `lean/test/build-lean.mjs`;
  `lean/test/artifact-smoke.mjs` checks the extension ships the same Wasm.
- The content script imports `extension/content-core.js` (JS URL parser +
  `chooseActiveVideoIndex` mirror). The content-script probe above now only
  tries `WebAssembly.compile` (there is no loader chunk left to import).
