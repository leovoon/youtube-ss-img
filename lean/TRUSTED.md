# What the proofs do not cover (trusted)

- **Float vs Int.** Numeric functions are defined once, generically over
  `Min`/`Max` (and later the ordered-arithmetic operations they need). Proofs
  instantiate them at `Int`; the extension runs them at `Float` (IEEE-754
  doubles, as JS numbers). Rounding, `NaN`, `±Infinity` and `-0` are outside the
  proofs. JS callers keep their own `Number.isFinite` guards (e.g. `clampNum`
  maps non-finite input to 0 before clamping).
- **Strings.** Lean `String.length` counts Unicode scalar values; JS
  `.length` counts UTF-16 code units. They agree on the `'0'/'1'` hash strings
  `hammingDistance` is used on, not on arbitrary text with astral characters.
- **The JS boundary.** `Main.lean` converts JS arguments (`Lasm.JS.Data`) to
  Lean values: non-numbers become `0`, non-strings make `hammingDistance`
  return `Infinity`. That glue, Lasm's compiler, the Lean runtime in WebAssembly
  and the loader are trusted, as is `canonicalYouTubeVideoId` (stays JS).
