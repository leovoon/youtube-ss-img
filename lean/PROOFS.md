# LineStack proofs

Checked by `npm run proofs` (builds `LineStack` with Lasm's Lean 4.35.0, then
`Axioms.lean` rejects `sorry` and any axiom beyond `propext`,
`Classical.choice`, `Quot.sound`). Numeric theorems are stated at `Int`
(`clamp`) or `Rat` (everything else); the runtime uses the same definitions
at `Float` (see [TRUSTED.md](TRUSTED.md)). `extension/core.js` and `extension/engine.js` run
these definitions (via `extension/lean-core.js`). That the Lean port returns
what the original JS (`extension/reference/core.js`,
`extension/reference/engine-math.js`) returns is tested, not proved:
`lean/test/core-differential.test.mjs` and
`lean/test/engine-differential.test.mjs` (part of `npm test`) compare the
Lean build with the original JS on seeded random inputs (2000 per function).

Helper lemmas (`mismatches_*`, `collapseSpaces_idem`, `normalizeChars_idem`,
`cons_eraseIdx_perm`, `reorderByInsertion_of_moves`/`_of_not_moves`,
`reorderTarget_bounds`, `ceil_rat`, `edgeFraction_bounds`,
`foldl_keep_or_take`, `ranksAhead_*`, `foldl_ranksAhead_playing`,
`isDuplicateAutoCapture_of_not_captionsMatch`, `isJsSpace_space`;
engine: `paginateFrom_*`, `div_nonneg'`, `round_*`, `cover_dim`, `pan`,
`slot_*`, `one_le_cols`, `cols_pos`, `cols_stride`, `CollageFits.cellW`/`.cellH`,
`foldl_*`, `le_listMax`, `listMax_le`, `getD_mem`, `spanTop_ge`,
`masonrySpan_bounds`, `masonryPlace_spec`, `masonryCells_length`) are not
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

## Engine math (`LineStack/Proofs/Engine.lean`, port of `extension/reference/engine-math.js`)

Collage theorems assume `CollageFits c`: `gap ≥ 0`, room for the gaps
(`gap · (cols + 1) ≤ outputWidth`, i.e. `cellW ≥ 0`) and `cellAspect > 0`;
masonry also assumes `ItemFits` items (`natW > 0`, `natH ≥ 0`). "Inside the
canvas" (`InsideCanvas`) means a gap from every edge: `gap ≤ x`,
`x + w + gap ≤ outputWidth`, `gap ≤ y`, `y + h + gap ≤ height`.

| Theorem (`LineStack.Proofs.*`) | Plain English |
| --- | --- |
| **paginate** | |
| `paginate_items` | Concatenating the pages gives back the input items, in order (none lost, duplicated or reordered). |
| `paginate_good` | Every page is non-empty, its height is the sum of its items' heights, and a page with two or more items is at most `maxHeight` high (only a single over-tall item may exceed it). |
| **maxPageHeight** | |
| `maxPageHeight_1080` / `_720` | Width 1080 → 12000, width 720 → 18000. |
| `maxPageHeight_cases` | Every width gets 18000 or 12000 (unknown widths fall back to 720's). |
| **clampNum** | |
| `clamp_mem_rat` | If `min ≤ max`, the result is in `[min, max]` (`clampNum` first maps non-finite input to 0 at the JS boundary). |
| `clamp_id_rat` | A value already in `[min, max]` is returned unchanged. |
| **lineStackCrop** | |
| `clampCrop_bounds` / `lineStackCrop_bounds` | For any requested crops: `0 ≤ cropTop ≤ 0.95`, `0 ≤ cropBottom`, `cropTop + cropBottom ≤ 0.95`, `keptRatio ≥ 0.05`. |
| `clampCrop_exact` | Requested crops with `top, bottom ≥ 0` and `top + bottom ≤ 0.95` are kept as is, and `keptRatio = 1 − top − bottom`. |
| `clampCrop_partition` | For non-negative requested crops, `cropTop + keptRatio + cropBottom = 1`: the kept band ends exactly at the bottom crop. |
| `requestedCrop_nonneg` | The requested crops are non-negative unless an image's `cropTop`/`cropBottom` is negative, its legacy `cropRatio` exceeds 1, or `bottomKeepRatio` exceeds 1. |
| `lineStackCrop_negative_overflow` | **Flagged JS behavior (kept):** `keptRatio` is computed from the unclamped crops, so `{cropTop: −0.5, cropBottom: 0}` gives `cropTop = 0` but `keptRatio = 1.5` — the source band `[cropTop, cropTop + keptRatio]` runs past the image bottom. Pinned in `extension/engine.test.js`. |
| **lineStackItemHeight** | |
| `lineStackItemHeight_spec` | With `natW > 0` and non-negative `natH`, `keptRatio`, `outputWidth`: the height is a whole, non-negative number of pixels. |
| `lineStackItemHeight_keyframe` | A keyframe keeps the whole frame: `round(natH · outputWidth / natW)`. |
| **coverRect** | |
| `coverRect_covers` | With positive source size and a non-negative cell, the drawn rect covers the whole cell for any zoom and offsets (pans never expose an edge). |
| `coverRect_aspect` | The drawn rect keeps the source aspect ratio. |
| **collageLayout** | |
| `collageLayout_length` | One cell per item, for every layout. |
| `collageLayout_inside` | Every cell (grid, strip, masonry) lies inside the canvas. |
| `collageLayout_disjoint` | Grid and strip cells never overlap. Masonry non-overlap is **not** proved; a random-layout test in `extension/engine.test.js` checks it (and containment) at `Float`. |
| `gridCell_inside` / `stripCell_inside` | Per-cell versions of `collageLayout_inside`. |
| `gridCell_disjoint` / `stripCell_disjoint` | Distinct grid (strip) cells do not overlap. |
| `masonryChoice_some` | The masonry search always picks a start column with `best + span ≤ cols`, and `bestTop` is that span's bottom — never the `Infinity` initial value. |
| `masonryCells_inside` | Masonry placement keeps one bottom per column (all ≥ gap), bottoms only grow, and every block lies inside the canvas. |

Observed while porting (behavior unchanged, not bugs the proofs rule out):

- `strip` cells are `outputWidth − 2·gap` wide but `cellW / cellAspect` high,
  where `cellW` is the *grid* column width from `columns`; so a strip's cell
  aspect is `cellAspect` only when `columns` is 1.
- Collage containment needs `gap · (cols + 1) ≤ outputWidth`; a larger gap
  gives negative cell widths in the JS too.
