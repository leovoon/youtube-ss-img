# What the proofs do not cover (trusted)

- **Lean port vs `extension/core.js`.** That `LineStack/Core.lean` computes
  what `core.js` computes is not proved. It is checked by
  `lean/test/core-differential.mjs` (in `npm run test:lean-artifact`): the
  built artifact and `core.js` on seeded random inputs, compared with
  `Object.is` (and object identity where callers rely on it). In particular
  `chooseActiveVideoIndex` replaces the JS stable sort with a left scan that
  keeps the first best candidate (`ranksAhead`); that the two agree,
  including ties, is tested, not proved.
- **Float vs Rat/Int.** Numeric functions are defined once, generically over
  the ordered-arithmetic operations they need (plus `Ceil` for `Math.ceil`).
  Proofs instantiate them at `Rat` (`clamp` at `Int`); the extension runs them
  at `Float` (IEEE-754 doubles, as JS numbers). Rounding, `NaN`, `±Infinity`
  and `-0` are outside the proofs (e.g. `edgeScrollVelocity` with `zone = 0`,
  or a `NaN` comparison). The differential test does exercise these at
  `Float` against JS. JS callers keep their own `Number.isFinite` guards
  (e.g. `clampNum` maps non-finite input to 0 before clamping).
- **Strings.** Lean `String.length` counts Unicode scalar values; JS
  `.length` counts UTF-16 code units. `hammingDistance` therefore differs from
  JS on strings with astral characters (e.g. emoji); it agrees on the
  `'0'/'1'` hash strings it is used on, and the differential test only feeds
  it BMP text. `normalizeCaptionText` works on characters and agrees with JS
  on all text; its whitespace set (`isJsSpace`) is transcribed from the JS
  `\s` / `trim` definition (WhiteSpace + LineTerminator), not proved equal.
- **The JS boundary** (`Main.lean`, `extension/lean-core.js`). Converting JS
  arguments (`Lasm.JS.Data`) to Lean values: numbers as is, `null` → 0,
  booleans → 0/1, anything else `NaN` (`clamp`: non-numbers → 0); truthiness
  as in JS; captions are strings, booleans, or `''` for anything else (JS
  `String(x)` of numbers or objects is not mirrored); indices must be
  integers (otherwise the call throws); `dHashFromGray` takes arrays and
  `Uint8Array`s (other truthy values throw). Plain objects are copied into
  Lean, other objects (e.g. `DOMRect`) are read field by field.
  `reorderByInsertion` and `latestCaptureFrame` run in Lean on the indices
  `0..n-1`; `lean-core.js` maps the result back to the caller's items (so
  object identity, and `items` itself on a no-op, are kept). That glue,
  Lasm's compiler, the Lean runtime in WebAssembly and the loader are trusted,
  as is `canonicalYouTubeVideoId` (stays JS).
