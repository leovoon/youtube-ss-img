# Agent Instructions

These instructions apply to every change in this repository. Quality gates
are defined in `.github/workflows/ci.yml`.

## Repository facts

- **Language**: Plain JavaScript (ES modules) for the Chrome extension, built
  with [WXT](https://wxt.dev). No Rust; the only WASM is Lean compiled by Lasm
  (below) — the legacy `src/lib.rs` and
  `Cargo.toml` are leftovers from a previous iteration and are not built.
- **Build output**: `.output/chrome-mv3/`; release zip via `npm run zip`.
- **Node**: 24+ (`@lasm/cli` requirement). Package manager: npm, with
  `package-lock.json` committed (CI runs `npm ci`).
- **Lean**: `lean/` is a Lake project compiled to WebAssembly by
  [Lasm](https://www.npmjs.com/package/@lasm/cli) (`@lasm/cli` devDependency,
  `@lasm/cli/vite` plugin in `wxt.config.ts`). `lean/Main.lean` publishes the
  pure `LineStack/` functions to `extension/lean-core.js`; proofs live in
  `lean/LineStack/Proofs/` (see `lean/PROOFS.md`, `lean/TRUSTED.md`,
  `lean/SPIKE.md`).
- **Lean-backed modules**: `extension/core.js` (except
  `canonicalYouTubeVideoId`) and the layout math of `extension/engine.js`
  are thin re-exports of `extension/lean-core.js`, i.e. the Lean build; the
  public API (names, sync calls) is unchanged. The originals are kept,
  unshipped, as test oracles in `extension/reference/`. The content script
  cannot run WebAssembly (`lean/SPIKE.md`), so it imports
  `extension/content-core.js` (JS URL parser + `chooseActiveVideoIndex`
  mirror). `npm test` builds `lean/Main.lean` (`lean/test/build-lean.mjs`)
  and runs under `--import ./lean/test/lasm-node.mjs`; the differential tests
  `lean/test/*-differential.test.mjs` compare Lean with the oracles and the
  mirror on seeded random inputs.

## Local commands agents must run before finishing

Run from the repo root:

```sh
npm run check      # node --check on every source file
npm test           # Lean build + unit and differential tests (node --test)
npm run proofs     # Lean proofs build, no sorry / non-standard axioms
npm run build      # WXT production build -> .output/chrome-mv3/
npm run zip        # WXT package -> .output/<name>-<version>-chrome.zip
```

CI runs the same gates (plus `npm run test:lean-artifact` after the build). Match them locally before pushing.

## Architecture rules

- **No new runtime dependencies without justification.** The extension is
  plain JS; the only devDependency is `wxt`. Anything new must be evaluated
  against the standard library and existing modules first.
- **Keep `extension/core.js` pure.** No `chrome.*`, no DOM (the Lean loader
  in `lean-core.js` only mounts on a detached element). It is used by the
  side panel; the content script uses `content-core.js` instead (no
  WebAssembly there). Host-run unit tests: `extension/core.test.js`,
  `extension/engine.test.js`.
- **WXT owns the manifest.** `manifest.json` is generated; overrides belong
  in `wxt.config.ts` (permissions, commands, icons), never in a checked-in
  manifest. `extension/public/` holds verbatim-copied assets (`icons/`).
- **Entrypoints live in `extension/entrypoints/`.** Use WXT helpers
  (`defineBackground`, `defineContentScript`, `#imports`), and import shared
  modules (`core.js`, `engine.js`, `store.js`, `icons.js`) directly — there
  is no `globalThis.YTFrameCore` bridge anymore.
- **Do not weaken CI to make a change pass.** If a gate fails, fix the code.

## Testing expectations

- `extension/core.test.js` and `extension/engine.test.js` run under
  `node --test` (via `npm test`, against the Lean build). When you add
  behavior to `core.js`, add tests for it there; when you change a Lean-backed
  function, change `lean/LineStack/` and keep the oracle in
  `extension/reference/` and the differential tests in step.
- DOM/extension behavior is not unit-tested; verify entrypoint changes with
  `npm run build` plus a manual (or Playwright-driven) load of
  `.output/chrome-mv3` in Chromium before merging.

## Build and release

```sh
npm install        # runs `wxt prepare`
npm run dev        # HMR dev build, loads unpacked
npm run build      # -> .output/chrome-mv3/
npm run zip        # -> .output/<name>-<version>-chrome.zip
```

The extension version is `package.json#version`; the zip name derives from
it. Bump it there, not in any manifest.
