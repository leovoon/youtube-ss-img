# LineStack proofs

Checked by `npm run proofs` (builds `LineStack` with Lasm's Lean 4.35.0, then
`Axioms.lean` rejects `sorry` and any axiom beyond `propext`,
`Classical.choice`, `Quot.sound`). Numeric theorems are stated at `Int`
(`clamp`) or `Rat` (everything else); the runtime uses the same definitions
at `Float` (see [TRUSTED.md](TRUSTED.md)). That the Lean port returns what
`extension/core.js` returns is tested, not proved:
`lean/test/core-differential.mjs` (part of `npm run test:lean-artifact`)
compares the built artifact with `core.js` on seeded random inputs.

Helper lemmas (`mismatches_*`, `collapseSpaces_idem`, `normalizeChars_idem`,
`cons_eraseIdx_perm`, `reorderByInsertion_of_moves`/`_of_not_moves`,
`reorderTarget_bounds`, `ceil_rat`, `edgeFraction_bounds`,
`foldl_keep_or_take`, `ranksAhead_*`, `foldl_ranksAhead_playing`,
`isDuplicateAutoCapture_of_not_captionsMatch`, `isJsSpace_space`) are not
listed.

| Theorem (`LineStack.Proofs.*`) | Plain English |
| --- | --- |
| **clamp** | |
| `clamp_mem` | If `lo ≤ hi`, `clamp lo hi v` is between `lo` and `hi`. |
| `clamp_id` | A value already in `[lo, hi]` is returned unchanged. |
| **hammingDistance** | |
| `hammingDistance_self` | A non-empty string is at Hamming distance 0 from itself. |
| `hammingDistance_comm` | The distance is symmetric (including the `Infinity` cases). |
| `hammingDistance_eq_zero_iff` | The distance is 0 exactly for two equal non-empty strings. |
| `hammingDistance_le_length` | A finite distance is at most the string length. |
| `hammingDistance_none_iff` | The distance is `Infinity` exactly when the first string is empty or the lengths differ. |
| **dHashFromGray** | |
| `dHashFromGray_length` | A hash has `(width − 1) · height` characters. |
| `dHashFromGray_isSome_iff` | A hash is returned exactly when there are at least `width · height` pixels (else `null`). |
| `dHashFromGray_bits` | Every hash character is `'0'` or `'1'`. |
| **normalizeCaptionText** | |
| `normalizeCaptionText_idem` | Normalizing a caption twice gives the same text as once. |
| **insertionIndexForPoint** | |
| `insertionIndexForPoint_mem` | The result is `index` or `index + 1`. |
| `insertionIndexForPoint_vertical_after` | On a vertical item, a point at or below the midpoint gives `index + 1`. |
| `insertionIndexForPoint_vertical_before` | On a vertical item, a point above the midpoint gives `index`. |
| **reorderByInsertion** | |
| `reorderByInsertion_perm` | The result is a permutation of the items. |
| `reorderByInsertion_length` | The result has the same length. |
| `reorderByInsertion_noop` | Inserting an item just before or after itself returns the items unchanged. |
| `reorderByInsertion_out_of_range` | Out-of-range indices return the items unchanged. |
| `reorderByInsertion_lands` | The moved item ends up at the insertion index (one less when moving down past its old slot). |
| **latestCaptureFrame** | |
| `latestCaptureFrame_nil` | No frames: `null`. |
| `latestCaptureFrame_append` | After appending a frame, it is the latest one. |
| **stripDropTarget** | |
| `stripDropTarget_moves` | `moves` is "insertion index is neither `fromIndex` nor `fromIndex + 1`". |
| `stripDropTarget_not_moves_iff` | `moves = false` exactly when the insertion index is a no-op for `fromIndex`. |
| `stripDropTarget_not_moves_reorder` | When `moves = false`, applying the drop with `reorderByInsertion` changes nothing. |
| `stripDropTarget_insertionIndex_range` | With slot indices in `[0, n)` and the dragged slot among them, the insertion index is in `[0, n]`. |
| **edgeScrollVelocity** | |
| `edgeScrollSpeed_bounds` | The unsigned speed is between 0 and `⌈maxSpeed⌉` (for `zone > 0`, `maxSpeed ≥ 0`). |
| `edgeScrollVelocity_middle` | Outside both edge zones the velocity is 0. |
| `edgeScrollVelocity_top` | In the top zone the velocity is in `[−⌈maxSpeed⌉, 0]` (scrolls up). |
| `edgeScrollVelocity_bottom` | In the bottom zone (not the top one) the velocity is in `[0, ⌈maxSpeed⌉]` (scrolls down). |
| `edgeScrollVelocity_bounded` | Everywhere, `|v| ≤ ⌈maxSpeed⌉`. |
| `edgeScrollVelocity_bounded_int` | For an integer `maxSpeed` (the side panel's 16), `|v| ≤ maxSpeed`. |
| `edgeScrollVelocity_full_top` | At or above the top edge the velocity is `−⌈maxSpeed⌉` (full speed). |
| **chooseActiveVideoIndex** | |
| `chooseActiveVideoIndex_eq` | The result is `-1` or an index `i` whose candidate is visible with ratio ≥ 0.25. |
| `chooseActiveVideoIndex_valid` | Same, stated on the result itself (a non-negative index of an eligible candidate). |
| `chooseActiveVideoIndex_eq_neg_one_iff` | `-1` exactly when no candidate is visible with ratio ≥ 0.25. |
| `chooseActiveVideoIndex_prefers_playing` | If an eligible candidate is playing, the chosen one is playing. |
| **isDuplicateAutoCapture** | |
| `isDuplicateAutoCapture_none_left` / `_none_right` | A missing previous or next capture is never a duplicate. |
| `isDuplicateAutoCapture_different_captions` | Two different non-empty (normalized) captions are never duplicates. |
| `isDuplicateAutoCapture_caption_appears` | A caption appearing (empty → non-empty) is never a duplicate. |
| `isDuplicateAutoCapture_caption_disappears` | A caption disappearing (non-empty → empty) is never a duplicate. |
| `isDuplicateAutoCapture_hashes` | A duplicate has matching captions and two comparable hashes within the threshold. |
| `isDuplicateAutoCapture_mono` | Raising the threshold never turns a duplicate into a non-duplicate. |
| `captionsMatch_self` | A caption always matches itself. |
| `isDuplicateAutoCapture_self` | The same capture (with a non-empty hash) twice is a duplicate at any threshold ≥ 0. |
