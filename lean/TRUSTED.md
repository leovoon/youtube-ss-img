# What the proofs do not cover (trusted)

- **Lean port vs `extension/core.js`.** That `LineStack/Core.lean` computes
  what `core.js` computes is not proved. It is checked by
  `lean/test/core-differential.mjs` (in `npm run test:lean-artifact`): the
  built artifact and `core.js` on seeded random inputs, compared with
  `Object.is` (and object identity where callers rely on it). In particular
  `chooseActiveVideoIndex` replaces the JS stable sort with a left scan that
  keeps the first best candidate (`ranksAhead`); that the two agree,
  including ties, is tested, not proved.
- **Lean port vs `extension/engine-math.js`.** Likewise not proved; checked
  by `lean/test/engine-differential.mjs` (seeded, `Object.is` on every
  number, including the tiny `1 − 0.95 − 0.05` crop residue, `-0` and `NaN`,
  plus item identity for `paginate`). engine.js (Canvas drawing, bitmap
  decoding, captions, watermark, `wrapTextToWidth`) stays JS; it calls the
  pure functions in `engine-math.js`, which is a plain-JS module (the content
  script and the render path stay synchronous and do not load WebAssembly).
- **Float vs Rat/Int.** Numeric functions are defined once, generically over
  the ordered-arithmetic operations they need (plus `Ceil` for `Math.ceil`).
  Proofs instantiate them at `Rat` (`clamp` at `Int`); the extension runs them
  at `Float` (IEEE-754 doubles, as JS numbers). Rounding, `NaN`, `±Infinity`
  and `-0` are outside the proofs (e.g. `edgeScrollVelocity` with `zone = 0`,
  or a `NaN` comparison). The differential test does exercise these at
  `Float` against JS. JS callers keep their own `Number.isFinite` guards
  (e.g. `clampNum` maps non-finite input to 0 before clamping).
  At `Float` the engine port uses `LineStack/JsFloat.lean`: `max`/`min` are
  transcriptions of ECMA-262 `Math.max`/`Math.min` (`NaN` propagates,
  `+0 > −0`; Lean's own `Float` `max` differs on both) and `Round Float` is
  `Math.round` (halves toward +∞, `−0` for `[−0.5, −0)`); at `Rat`, `round`
  is `floor (x + 1/2)`. These are tested against JS, not proved. The
  masonry search's `bestTop = Infinity` is an `Option` (`none` = ∞, the
  `JsInfinity` class: `Infinity − 0.5 = Infinity` at `Float`); at `Rat`
  `masonryChoice_some` shows ∞ never survives the search. The canvas height
  `Math.max(...colBottoms)` is `listMax` (a left fold of `max`).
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
  Engine boundary: `lineStackCrop` reads a crop field only if
  `typeof === 'number'`; `zoom`, `colSpan` and `heightScale` use JS
  `x || default` truthiness; `coverRect` offsets go through the
  `Number.isFinite`-or-0 guard of `clampNum`; collage `Math.max(1, columns)`
  must be a whole number (otherwise the Lean call throws; the JS grid would
  run with fractional columns and masonry's `new Array` throws), so columns
  are a `Nat` in Lean; layout names other than `masonry`/`strip` mean grid;
  `maxPageHeight` takes numbers only (JS also accepts the strings `'720'`
  and `'1080'` as property keys). `paginate` runs on the indices `0..n-1`
  and `lean-core.js` maps pages back to the caller's items.
  `reorderByInsertion` and `latestCaptureFrame` run in Lean on the indices
  `0..n-1`; `lean-core.js` maps the result back to the caller's items (so
  object identity, and `items` itself on a no-op, are kept). That glue,
  Lasm's compiler, the Lean runtime in WebAssembly and the loader are trusted,
  as is `canonicalYouTubeVideoId` (stays JS).
