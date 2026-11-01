# LineStack proofs

Checked by `npm run proofs` (builds `LineStack` with Lasm's Lean 4.35.0, then
`Axioms.lean` rejects `sorry` and any axiom beyond `propext`,
`Classical.choice`, `Quot.sound`). Theorems are stated at `Int`; the runtime
uses the same definitions at `Float` (see [TRUSTED.md](TRUSTED.md)).

| Theorem (`LineStack.Proofs.*`) | Plain English |
| --- | --- |
| `clamp_mem` | If `lo ≤ hi`, `clamp lo hi v` is between `lo` and `hi`. |
| `clamp_id` | A value already in `[lo, hi]` is returned unchanged. |
| `mismatches_self` | A character list has no mismatches with itself. |
| `hammingDistance_self` | A non-empty string is at Hamming distance 0 from itself. |
