import LineStack.Engine

/-! Properties of LineStack/Engine.lean (the port of extension/reference/engine-math.js).
Numeric statements are at `Rat`; see PROOFS.md for the plain-English list. -/

namespace LineStack.Proofs
open LineStack

/-! ## paginate -/

section Paginate
variable {β : Type} (height : β → Rat) (maxHeight : Rat)

/-- Pages keep every item, in order: `cur ++ rest`. -/
theorem paginateFrom_items : ∀ (cur : List β) (curH : Rat) (rest : List β),
    (paginateFrom height maxHeight cur curH rest).flatMap (·.items) = cur ++ rest
  | cur, curH, [] => by
    unfold paginateFrom
    split <;> simp_all
  | cur, curH, it :: rest => by
    unfold paginateFrom
    split
    · simp [paginateFrom_items [it] _ rest]
    · simp [paginateFrom_items (cur ++ [it]) _ rest]

/-- Concatenating the pages gives back the input, in order. -/
theorem paginate_items (items : List β) :
    (paginate height items maxHeight).flatMap (·.items) = items := by
  simp [paginate, paginateFrom_items]

/-- A well-formed page: non-empty, its height is the sum of its items'
heights, and it fits under `maxHeight` unless it is a single item. -/
def GoodPage (p : Page β Rat) : Prop :=
  p.items ≠ [] ∧ p.height = (p.items.map height).sum ∧ (2 ≤ p.items.length → p.height ≤ maxHeight)

theorem paginateFrom_good : ∀ (cur : List β) (curH : Rat) (rest : List β),
    curH = (cur.map height).sum → (2 ≤ cur.length → curH ≤ maxHeight) →
      ∀ p ∈ paginateFrom height maxHeight cur curH rest, GoodPage height maxHeight p
  | cur, curH, [], hsum, hfit => by
    unfold paginateFrom
    split
    · simp
    · next hne =>
      simp only [List.mem_singleton]
      rintro p rfl
      exact ⟨by simpa using hne, hsum, hfit⟩
  | cur, curH, it :: rest, hsum, hfit => by
    unfold paginateFrom
    split
    · next hcut =>
      simp only [Bool.and_eq_true, Bool.not_eq_true', List.isEmpty_eq_false_iff, decide_eq_true_eq] at hcut
      intro p hp
      simp only [List.mem_cons] at hp
      rcases hp with rfl | hp
      · exact ⟨hcut.1, hsum, hfit⟩
      · exact paginateFrom_good [it] _ rest (by simp [Rat.add_zero, Rat.zero_add]) (by simp) p hp
    · next hkeep =>
      apply paginateFrom_good (cur ++ [it]) _ rest (by simp [hsum, Rat.add_zero])
      intro hlen
      cases cur with
      | nil => simp at hlen
      | cons x xs =>
        have : ¬ maxHeight < curH + height it := by simpa using hkeep
        grind

/-- Every page is non-empty, its height is the sum of its items' heights, and
a page of two or more items is at most `maxHeight` high. -/
theorem paginate_good (items : List β) :
    ∀ p ∈ paginate height items maxHeight, GoodPage height maxHeight p :=
  paginateFrom_good height maxHeight [] 0 items (by simp) (by simp)

end Paginate

/-! ## maxPageHeight -/

theorem maxPageHeight_1080 : maxPageHeight (1080 : Rat) = 12000 := by decide
theorem maxPageHeight_720 : maxPageHeight (720 : Rat) = 18000 := by decide

/-- Every width gets one of the two limits (unknown widths 720's). -/
theorem maxPageHeight_cases (w : Rat) :
    maxPageHeight w = 18000 ∨ maxPageHeight w = 12000 := by
  by_cases h₁ : w = 720
  · subst h₁; decide
  by_cases h₂ : w = 1080
  · subst h₂; decide
  have e₁ : (w == (720 : Rat)) = false := by simpa using h₁
  have e₂ : (w == (1080 : Rat)) = false := by simpa using h₂
  simp [maxPageHeight, maxPageHeightTable, List.find?, e₁, e₂]

/-! ## clampNum -/

/-- `clampNum` (`clamp lo hi v` after the JS finite guard) lies in `[lo, hi]`. -/
theorem clamp_mem_rat (lo hi v : Rat) (h : lo ≤ hi) :
    lo ≤ clamp lo hi v ∧ clamp lo hi v ≤ hi := by
  unfold clamp
  grind

theorem clamp_id_rat (lo hi v : Rat) (h₁ : lo ≤ v) (h₂ : v ≤ hi) : clamp lo hi v = v := by
  unfold clamp
  grind

theorem div_nonneg' (a b : Rat) (ha : 0 ≤ a) (hb : 0 < b) : 0 ≤ a / b := by
  have := (Rat.div_lt_iff hb (a := a) (c := 0))
  grind

/-! ## lineStackCrop -/

/-- The clamped crops are in range and the kept band is at least 5%:
`0 ≤ cropTop ≤ 0.95`, `0 ≤ cropBottom`, `cropTop + cropBottom ≤ 0.95`,
`keptRatio ≥ 0.05` — for any requested crops. -/
theorem clampCrop_bounds (t b : Rat) :
    let c := clampCrop t b
    0 ≤ c.cropTop ∧ c.cropTop ≤ 0.95 ∧ 0 ≤ c.cropBottom ∧ c.cropTop + c.cropBottom ≤ 0.95 ∧ 0.05 ≤ c.keptRatio := by
  simp only [clampCrop]
  grind

theorem lineStackCrop_bounds (input : CropInput Rat) (bottomKeepRatio : Rat) :
    let c := lineStackCrop input bottomKeepRatio
    0 ≤ c.cropTop ∧ c.cropTop ≤ 0.95 ∧ 0 ≤ c.cropBottom ∧ c.cropTop + c.cropBottom ≤ 0.95 ∧ 0.05 ≤ c.keptRatio :=
  clampCrop_bounds _ _

/-- Requested crops already in range are kept as is. -/
theorem clampCrop_exact (t b : Rat) (ht : 0 ≤ t) (hb : 0 ≤ b) (h : t + b ≤ 0.95) :
    clampCrop t b = ⟨t, b, 1 - t - b⟩ := by
  simp only [clampCrop, Crop.mk.injEq]
  grind

/-- For non-negative requested crops, the top crop, the kept band and the
bottom crop partition the frame — even though `keptRatio` is computed before
clamping. -/
theorem clampCrop_partition (t b : Rat) (ht : 0 ≤ t) (hb : 0 ≤ b) :
    let c := clampCrop t b
    c.cropTop + c.keptRatio + c.cropBottom = 1 := by
  simp only [clampCrop]
  grind

/-- The requested crops are non-negative unless an image's `cropTop` or
`cropBottom` is negative, its legacy `cropRatio` exceeds 1, or
`bottomKeepRatio` exceeds 1. -/
theorem requestedCrop_nonneg (input : CropInput Rat) (r : Rat)
    (htop : ∀ v, input.cropTop = some v → 0 ≤ v) (hbottom : ∀ v, input.cropBottom = some v → 0 ≤ v)
    (hratio : ∀ v, input.cropRatio = some v → v ≤ 1) (hr : r ≤ 1) :
    0 ≤ (requestedCrop input r).1 ∧ 0 ≤ (requestedCrop input r).2 := by
  unfold requestedCrop
  split
  · constructor
    · cases h : input.cropTop with
      | none => simp; grind
      | some v => simpa using htop v h
    · cases h : input.cropBottom with
      | none => simp
      | some v => simpa using hbottom v h
  · split
    · next v hv => simp; have := hratio v hv; grind
    · simp; grind

/-- The flagged JS behavior (kept, not fixed): `keptRatio` is computed from
the unclamped crops, so a negative request clamps `cropTop` to 0 but keeps a
band of 1.5 frames — the source rect `[cropTop, cropTop + keptRatio]` runs
past the bottom of the image. -/
theorem lineStackCrop_negative_overflow (r : Rat) :
    lineStackCrop ⟨some (-1/2), some 0, none⟩ r = ⟨0, 0, 3/2⟩ := by
  simp only [lineStackCrop, requestedCrop, clampCrop, Crop.mk.injEq]
  grind

/-! ## lineStackItemHeight -/

/-- `Math.round` at `Rat` (`floor (x + 1/2)`) is within a half of `x`. -/
theorem round_bounds (x : Rat) : x - 1/2 < Round.round x ∧ Round.round x ≤ x + 1/2 := by
  show x - 1/2 < (((x + 1/2).floor : Int) : Rat) ∧ (((x + 1/2).floor : Int) : Rat) ≤ x + 1/2
  have h1 := Rat.floor_le (x + 1/2)
  have h2 := Rat.lt_floor_add_one (x + 1/2)
  push_cast at h2
  grind

theorem round_nonneg (x : Rat) (h : 0 ≤ x) : 0 ≤ Round.round x := by
  show (0 : Rat) ≤ (((x + 1/2).floor : Int) : Rat)
  have : (0 : Int) ≤ (x + 1/2).floor := Rat.le_floor_iff.2 (by grind)
  exact_mod_cast this

theorem round_int (x : Rat) : ∃ n : Int, Round.round x = n := ⟨(x + 1/2).floor, rfl⟩

/-- Item heights are whole, non-negative pixel counts. -/
theorem lineStackItemHeight_spec (natW natH keptRatio outputWidth : Rat) (isKeyframe : Bool)
    (hW : 0 < natW) (hH : 0 ≤ natH) (hk : 0 ≤ keptRatio) (ho : 0 ≤ outputWidth) :
    0 ≤ lineStackItemHeight natW natH isKeyframe keptRatio outputWidth ∧
      ∃ n : Int, lineStackItemHeight natW natH isKeyframe keptRatio outputWidth = n := by
  refine ⟨?_, round_int _⟩
  unfold lineStackItemHeight
  apply round_nonneg
  apply Rat.mul_nonneg _ (div_nonneg' _ _ ho hW)
  split
  · exact hH
  · exact round_nonneg _ (Rat.mul_nonneg hH hk)

/-- A keyframe keeps the whole frame: `round(natH * outputWidth / natW)`. -/
theorem lineStackItemHeight_keyframe (natW natH keptRatio outputWidth : Rat) :
    lineStackItemHeight natW natH true keptRatio outputWidth = Round.round (natH * (outputWidth / natW)) := rfl

/-! ## coverRect -/
/-- `natW * scale` covers the cell width (`scale ≥ w / natW`, `zoom ≥ 1`). -/
theorem cover_dim (natW w s z : Rat) (hn : 0 < natW) (hw : 0 ≤ w) (hs : w / natW ≤ s) (hz : 1 ≤ z) :
    w ≤ natW * (s * z) := by
  have h0 : 0 ≤ w / natW := div_nonneg' w natW hw hn
  have h1 : s ≤ s * z := by
    have := Rat.mul_nonneg (a := s) (b := z - 1) (by grind) (by grind)
    grind
  have h2 := Rat.mul_le_mul_of_nonneg_left (show w / natW ≤ s * z by grind) (show 0 ≤ natW by grind)
  have h3 : natW * (w / natW) = w := by
    rw [Rat.mul_comm]; exact Rat.div_mul_cancel (by grind)
  grind

/-- Panning by `o ∈ [-1, 1]` keeps a `d ≥ w` wide image over the `w` wide cell. -/
theorem pan (x w d o : Rat) (hd : w ≤ d) (ho1 : -1 ≤ o) (ho2 : o ≤ 1) :
    x + (w - d) / 2 + (o * max 0 (d - w)) / 2 ≤ x ∧ x + w ≤ x + (w - d) / 2 + (o * max 0 (d - w)) / 2 + d := by
  have hm : max 0 (d - w) = d - w := by grind
  rw [hm]
  have := Rat.mul_nonneg (a := 1 - o) (b := d - w) (by grind) (by grind)
  have := Rat.mul_nonneg (a := 1 + o) (b := d - w) (by grind) (by grind)
  grind

/-- The cover rect covers the whole cell, for any zoom and offsets. -/
theorem coverRect_covers (natW natH : Rat) (cell : Rect Rat) (view : View Rat)
    (hW : 0 < natW) (hH : 0 < natH) (hw : 0 ≤ cell.width) (hh : 0 ≤ cell.height) :
    let r := coverRect natW natH cell view
    r.left ≤ cell.left ∧ cell.left + cell.width ≤ r.left + r.width ∧
      r.top ≤ cell.top ∧ cell.top + cell.height ≤ r.top + r.height := by
  have hz : 1 ≤ max 1 (view.zoom.getD 1) := by grind
  have dw := cover_dim natW cell.width _ _ hW hw (show cell.width / natW ≤ max (cell.width / natW) (cell.height / natH) by grind) hz
  have dh := cover_dim natH cell.height _ _ hH hh (show cell.height / natH ≤ max (cell.width / natW) (cell.height / natH) by grind) hz
  have ox := clamp_mem_rat (-1) 1 view.offsetX (by grind)
  have oy := clamp_mem_rat (-1) 1 view.offsetY (by grind)
  have px := pan cell.left cell.width _ _ dw ox.1 ox.2
  have py := pan cell.top cell.height _ _ dh oy.1 oy.2
  simp only [coverRect]
  exact ⟨px.1, px.2, py.1, py.2⟩

/-- The cover rect keeps the source aspect ratio. -/
theorem coverRect_aspect (natW natH : Rat) (cell : Rect Rat) (view : View Rat) :
    let r := coverRect natW natH cell view
    r.width * natH = r.height * natW := by
  simp only [coverRect]
  grind

/-! ## collageLayout -/

/-- Two rects do not overlap (they may touch). -/
def Disjoint (a b : Rect Rat) : Prop :=
  a.left + a.width ≤ b.left ∨ b.left + b.width ≤ a.left ∨ a.top + a.height ≤ b.top ∨ b.top + b.height ≤ a.top

/-- Slot `a` of size `s` (stride `s + g`) ends, plus the gap, before slot `b > a` starts. -/
theorem slot_le (a b : Nat) (h : a + 1 ≤ b) (s g : Rat) (hs : 0 ≤ s) (hg : 0 ≤ g) :
    g + (a : Rat) * (s + g) + s + g ≤ g + (b : Rat) * (s + g) := by
  have hc : ((a + 1 : Nat) : Rat) ≤ (b : Rat) := Rat.natCast_le_natCast.2 h
  have := Rat.mul_le_mul_of_nonneg_right hc (show 0 ≤ s + g by grind)
  push_cast at this
  grind

theorem slot_nonneg (a : Nat) (s g : Rat) (hs : 0 ≤ s) (hg : 0 ≤ g) : g ≤ g + (a : Rat) * (s + g) := by
  have := Rat.mul_nonneg (a := (a : Rat)) (b := s + g) (by exact_mod_cast Nat.zero_le a) (by grind)
  grind

theorem one_le_cols (c : CollageConfig Rat) : (1 : Rat) ≤ (c.cols : Rat) := by
  have : 1 ≤ c.cols := by unfold CollageConfig.cols; omega
  have := Rat.natCast_le_natCast.2 this
  push_cast at this
  exact this

theorem cols_pos (c : CollageConfig Rat) : (0 : Rat) < (c.cols : Rat) := by
  have := one_le_cols c
  grind

/-- `cols` cells and `cols + 1` gaps fill the width exactly. -/
theorem cols_stride (c : CollageConfig Rat) :
    c.gap + (c.cols : Rat) * (c.cellW + c.gap) = c.outputWidth := by
  have := cols_pos c
  simp only [CollageConfig.cellW]
  have h : (c.cols : Rat) * ((c.outputWidth - c.gap * ((c.cols : Rat) + 1)) / (c.cols : Rat)) = c.outputWidth - c.gap * ((c.cols : Rat) + 1) := by
    rw [Rat.mul_comm]; exact Rat.div_mul_cancel (by grind)
  grind

/-- The collage assumptions: a non-negative gap, room for the gaps
(`cellW ≥ 0`), and a positive cell aspect. -/
structure CollageFits (c : CollageConfig Rat) : Prop where
  gap : 0 ≤ c.gap
  room : c.gap * ((c.cols : Rat) + 1) ≤ c.outputWidth
  aspect : 0 < c.cellAspect

theorem CollageFits.cellW (h : CollageFits c) : 0 ≤ c.cellW :=
  div_nonneg' _ _ (by have := h.room; grind) (cols_pos c)

theorem CollageFits.cellH (h : CollageFits c) : 0 ≤ c.cellH :=
  div_nonneg' _ _ h.cellW h.aspect

/-- Grid cells lie inside the canvas, a gap from its edges. -/
theorem gridCell_inside (c : CollageConfig Rat) (h : CollageFits c) (n i : Nat) (hi : i < n) :
    let r := gridCell c i
    c.gap ≤ r.left ∧ r.left + r.width + c.gap ≤ c.outputWidth ∧
      c.gap ≤ r.top ∧ r.top + r.height + c.gap ≤ (gridLayout c n).height := by
  have hcols := cols_pos c
  have hc : 0 < c.cols := by unfold CollageConfig.cols; omega
  have := h.gap
  have hx := slot_le (i % c.cols) c.cols (Nat.mod_lt _ hc) c.cellW c.gap h.cellW h.gap
  have hy := slot_le (i / c.cols) (gridRows c n) (by
    simp only [gridRows]
    exact (Nat.le_div_iff_mul_le hc).2 (by have := Nat.div_mul_le_self i c.cols; have := Nat.mod_add_div i c.cols; grind)) c.cellH c.gap h.cellH h.gap
  have := cols_stride c
  simp only [gridCell, gridLayout]
  refine ⟨slot_nonneg _ _ _ h.cellW h.gap, by grind, slot_nonneg _ _ _ h.cellH h.gap, by grind⟩

/-- Distinct grid cells do not overlap. -/
theorem gridCell_disjoint (c : CollageConfig Rat) (h : CollageFits c) (i j : Nat) (hij : i ≠ j) :
    Disjoint (gridCell c i) (gridCell c j) := by
  have hc : 0 < c.cols := by unfold CollageConfig.cols; omega
  have := h.gap
  simp only [Disjoint, gridCell]
  have : i % c.cols ≠ j % c.cols ∨ i / c.cols ≠ j / c.cols := by
    by_cases hm : i % c.cols = j % c.cols
    · right; intro hd; apply hij
      rw [← Nat.mod_add_div i c.cols, ← Nat.mod_add_div j c.cols, hm, hd]
    · left; exact hm
  rcases this with h1 | h1
  · rcases Nat.lt_or_gt_of_ne h1 with h2 | h2
    · have := slot_le _ _ h2 c.cellW c.gap h.cellW h.gap; grind
    · have := slot_le _ _ h2 c.cellW c.gap h.cellW h.gap; grind
  · rcases Nat.lt_or_gt_of_ne h1 with h2 | h2
    · have := slot_le _ _ h2 c.cellH c.gap h.cellH h.gap; grind
    · have := slot_le _ _ h2 c.cellH c.gap h.cellH h.gap; grind

theorem stripCell_inside (c : CollageConfig Rat) (h : CollageFits c) (n i : Nat) (hi : i < n) :
    let r := stripCell c i
    c.gap ≤ r.left ∧ r.left + r.width + c.gap ≤ c.outputWidth ∧
      c.gap ≤ r.top ∧ r.top + r.height + c.gap ≤ (stripLayout c n).height := by
  have hy := slot_le i n hi c.cellH c.gap h.cellH h.gap
  have := h.gap
  have := h.room
  have := Rat.mul_le_mul_of_nonneg_left (one_le_cols c) h.gap
  simp only [stripCell, stripLayout]
  refine ⟨by grind, by grind, slot_nonneg _ _ _ h.cellH h.gap, by grind⟩

theorem stripCell_disjoint (c : CollageConfig Rat) (h : CollageFits c) (i j : Nat) (hij : i ≠ j) :
    Disjoint (stripCell c i) (stripCell c j) := by
  have := h.gap
  simp only [Disjoint, stripCell]
  rcases Nat.lt_or_gt_of_ne hij with h2 | h2
  · have := slot_le _ _ h2 c.cellH c.gap h.cellH h.gap; grind
  · have := slot_le _ _ h2 c.cellH c.gap h.cellH h.gap; grind

/-! ## masonry -/

section FoldMax
variable (P : Nat → Prop) [DecidablePred P] (g : Nat → Rat)

theorem foldl_maxIf_ge : ∀ (L : List Nat) (t : Rat),
    t ≤ L.foldl (fun t k => if P k then max t (g k) else t) t ∧
      ∀ k ∈ L, P k → g k ≤ L.foldl (fun t k => if P k then max t (g k) else t) t
  | [], t => by simp
  | k :: L, t => by
    have ih := foldl_maxIf_ge L (if P k then max t (g k) else t)
    simp only [List.foldl_cons, List.mem_cons]
    refine ⟨?_, ?_⟩
    · split at ih <;> grind
    · rintro k' (rfl | hk) hp
      · simp only [hp, ite_true] at ih; grind
      · exact ih.2 k' hk hp
end FoldMax

theorem foldl_max_ge : ∀ (L : List Rat) (a : Rat), a ≤ L.foldl max a ∧ ∀ x ∈ L, x ≤ L.foldl max a
  | [], a => by simp
  | b :: L, a => by
    have ih := foldl_max_ge L (max a b)
    simp only [List.foldl_cons, List.mem_cons]
    refine ⟨by grind, ?_⟩
    rintro x (rfl | hx)
    · grind
    · exact ih.2 x hx

theorem foldl_max_le : ∀ (L : List Rat) (a M : Rat), a ≤ M → (∀ x ∈ L, x ≤ M) → L.foldl max a ≤ M
  | [], a, M, ha, _ => by simpa using ha
  | b :: L, a, M, ha, hL => by
    simp only [List.foldl_cons]
    exact foldl_max_le L (max a b) M (by have := hL b (by simp); grind) (fun x hx => hL x (by simp [hx]))

theorem le_listMax (l : List Rat) (x : Rat) (hx : x ∈ l) : x ≤ listMax l := by
  cases l with
  | nil => simp at hx
  | cons b bs =>
    simp only [listMax]
    have := foldl_max_ge bs b
    rcases List.mem_cons.1 hx with rfl | hx
    · exact this.1
    · exact this.2 x hx

theorem listMax_le (l : List Rat) (M : Rat) (hne : l ≠ []) (h : ∀ x ∈ l, x ≤ M) : listMax l ≤ M := by
  cases l with
  | nil => simp at hne
  | cons b bs =>
    simp only [listMax]
    exact foldl_max_le bs b M (h b (by simp)) (fun x hx => h x (by simp [hx]))

theorem getD_mem (l : List Rat) (j : Nat) (hj : j < l.length) : l.getD j 0 ∈ l := by
  rw [List.getD_eq_getElem?_getD, List.getElem?_eq_getElem hj]
  exact List.getElem_mem hj

/-- `spanTop` is at least 0 and every bottom in its span. -/
theorem spanTop_ge (B : List Rat) (cols s : Nat) (span : Rat) :
    0 ≤ spanTop B cols s span ∧ ∀ k < cols, (k : Rat) < span → B.getD (s + k) 0 ≤ spanTop B cols s span := by
  have := foldl_maxIf_ge (fun k : Nat => (k : Rat) < span) (fun k => B.getD (s + k) 0) (List.range cols) 0
  exact ⟨this.1, fun k hk hp => this.2 k (List.mem_range.2 hk) hp⟩

theorem foldl_inv {σ : Type} (f : σ → Nat → σ) (P : σ → Prop) (h : ∀ st s, P st → P (f st s)) :
    ∀ (L : List Nat) (st : σ), P st → P (L.foldl f st)
  | [], _, hst => hst
  | s :: L, st, hst => foldl_inv f P h L (f st s) (h st s hst)

/-- At `Rat` the masonry search always picks a start column `best` with
`best + span ≤ cols`, and `bestTop` is that column's `spanTop` (never the
`Infinity` fallback). -/
theorem masonryChoice_some (B : List Rat) (cols : Nat) (span : Rat) (h : span ≤ (cols : Rat)) :
    (masonryChoice B cols span).2 = some (spanTop B cols (masonryChoice B cols span).1 span) ∧
      ((masonryChoice B cols span).1 : Rat) ≤ (cols : Rat) - span := by
  let P : Nat × Option Rat → Prop := fun st => st.2 = some (spanTop B cols st.1 span) ∧ (st.1 : Rat) ≤ (cols : Rat) - span
  have step : ∀ st s, P st → P (masonryStep B cols span st s) := by
    intro st s hst
    simp only [masonryStep]
    split
    · next hs =>
      split <;> (try split) <;> first | exact ⟨rfl, hs⟩ | exact hst
    · exact hst
  unfold masonryChoice
  rw [List.range_succ_eq_map, List.foldl_cons]
  apply foldl_inv _ P step
  have : ((0 : Nat) : Rat) ≤ (cols : Rat) - span := by simp; grind
  simp only [masonryStep, this, JsInfinity.belowInfinity, P]
  exact ⟨rfl, this⟩

/-- The masonry assumptions on items: positive width, non-negative height. -/
def ItemFits (m : CollageItem Rat) : Prop := 0 < m.natW ∧ 0 ≤ m.natH

/-- Column bottoms: one per column, none above the top gap. -/
def BottomsFit (c : CollageConfig Rat) (B : List Rat) : Prop :=
  B.length = c.cols ∧ ∀ x ∈ B, c.gap ≤ x

theorem masonrySpan_bounds (c : CollageConfig Rat) (b : Block Rat) :
    1 ≤ masonrySpan c.cols b ∧ masonrySpan c.cols b ≤ (c.cols : Rat) := by
  have := one_le_cols c
  simp only [masonrySpan]
  grind

/-- One placement: the block lies within the canvas width, below the top gap
and above its new column bottom; bottoms only grow and stay below the gap. -/
theorem masonryPlace_spec (c : CollageConfig Rat) (hc : CollageFits c) (B : List Rat) (m : CollageItem Rat)
    (hB : BottomsFit c B) (hm : ItemFits m) :
    let placed := masonryPlace c B m
    BottomsFit c placed.2 ∧ listMax B ≤ listMax placed.2 ∧
      c.gap ≤ placed.1.left ∧ placed.1.left + placed.1.width + c.gap ≤ c.outputWidth ∧
      c.gap ≤ placed.1.top ∧ placed.1.top + placed.1.height + c.gap ≤ listMax placed.2 := by
  intro placed
  have hg := hc.gap
  have hcw := hc.cellW
  obtain ⟨hs1, hs2⟩ := masonrySpan_bounds c m.block
  generalize hspan : masonrySpan c.cols m.block = span at hs1 hs2
  obtain ⟨hy, hbest⟩ := masonryChoice_some B c.cols span hs2
  generalize hch : masonryChoice B c.cols span = choice at hy hbest
  obtain ⟨best, bestTop⟩ := choice
  simp only [] at hy hbest
  subst hy
  generalize hyv : spanTop B c.cols best span = y
  have hscale : (0.35 : Rat) ≤ masonryHeightScale m.block := by simp only [masonryHeightScale]; grind
  generalize hhs : masonryHeightScale m.block = hScale at hscale
  have hbest_lt : best < c.cols := by
    have : (best : Rat) < (c.cols : Rat) := by grind
    exact Rat.natCast_lt_natCast.1 this
  obtain ⟨hy0, hyk⟩ := spanTop_ge B c.cols best span
  rw [hyv] at hy0 hyk
  have hlen := hB.1
  -- y is at least the gap: it covers column `best`.
  have hyg : c.gap ≤ y := by
    have := hyk 0 (by omega) (by simp; grind)
    have := hB.2 _ (getD_mem B best (by omega))
    simp at *; grind
  have hw : 0 ≤ span * c.cellW + (span - 1) * c.gap := by
    have := Rat.mul_nonneg (a := span) (b := c.cellW) (by grind) hcw
    have := Rat.mul_nonneg (a := span - 1) (b := c.gap) (by grind) hg
    grind
  generalize hwv : span * c.cellW + (span - 1) * c.gap = w at hw
  have hh : 0 ≤ (w * m.natH) / m.natW * hScale :=
    Rat.mul_nonneg (div_nonneg' _ _ (Rat.mul_nonneg hw hm.2) hm.1) (by grind)
  generalize hhv : (w * m.natH) / m.natW * hScale = h at hh
  have hplaced : placed = ({ left := c.gap + (best : Rat) * (c.cellW + c.gap), top := y, width := w, height := h },
      B.mapIdx fun j b => if best ≤ j ∧ ((j - best : Nat) : Rat) < span then y + h + c.gap else b) := by
    simp only [placed, masonryPlace, hspan, hch, hhs, JsInfinity.orInfinity, Option.getD_some, hyv, hwv, hhv]
  rw [hplaced]
  simp only []
  generalize hB' : (B.mapIdx fun j b => if best ≤ j ∧ ((j - best : Nat) : Rat) < span then y + h + c.gap else b) = B'
  have hlen' : B'.length = B.length := by rw [← hB']; simp
  -- Bottoms only grow.
  have hgrow : ∀ j (hj : j < B.length), B[j] ≤ B'[j]'(by omega) := by
    intro j hj
    simp only [← hB', List.getElem_mapIdx]
    split
    · next hk =>
      have := hyk (j - best) (by omega) hk.2
      rw [show best + (j - best) = j by omega, List.getD_eq_getElem?_getD, List.getElem?_eq_getElem hj] at this
      simp at this; grind
    · grind
  have hnew : B'[best]'(by omega) = y + h + c.gap := by
    simp only [← hB', List.getElem_mapIdx]
    simp
    grind
  have hne' : B' ≠ [] := by
    intro he; rw [he] at hlen'; simp at hlen'; omega
  refine ⟨⟨by omega, ?_⟩, ?_, slot_nonneg _ _ _ hcw hg, ?_, hyg, ?_⟩
  · intro x hx
    obtain ⟨j, hj, rfl⟩ := List.mem_iff_getElem.1 hx
    have := hgrow j (by omega)
    have := hB.2 _ (List.getElem_mem (show j < B.length by omega))
    grind
  · apply listMax_le B _ (by intro he; rw [he] at hlen; simp at hlen; omega)
    intro x hx
    obtain ⟨j, hj, rfl⟩ := List.mem_iff_getElem.1 hx
    have := hgrow j hj
    have := le_listMax B' _ (List.getElem_mem (show j < B'.length by omega))
    grind
  · -- x + w = (best + span) * (cellW + gap) ≤ cols * (cellW + gap) = W - gap
    have := cols_stride c
    have := Rat.mul_le_mul_of_nonneg_right (show (best : Rat) + span ≤ (c.cols : Rat) by grind)
      (show 0 ≤ c.cellW + c.gap by grind)
    rw [← hwv]
    grind
  · have := le_listMax B' _ (List.getElem_mem (show best < B'.length by omega))
    rw [hnew] at this
    grind

/-- Every masonry cell lies inside the canvas (a gap from its edges), given
the collage and item assumptions. -/
theorem masonryCells_inside (c : CollageConfig Rat) (hc : CollageFits c) :
    ∀ (items : List (CollageItem Rat)) (B : List Rat), BottomsFit c B → (∀ m ∈ items, ItemFits m) →
      let res := masonryCells c B items
      BottomsFit c res.2 ∧ listMax B ≤ listMax res.2 ∧ ∀ r ∈ res.1,
        c.gap ≤ r.left ∧ r.left + r.width + c.gap ≤ c.outputWidth ∧
          c.gap ≤ r.top ∧ r.top + r.height + c.gap ≤ listMax res.2
  | [], B, hB, _ => by simp [masonryCells, hB]
  | m :: ms, B, hB, hms => by
    have hp := masonryPlace_spec c hc B m hB (hms m (by simp))
    have ih := masonryCells_inside c hc ms (masonryPlace c B m).2 hp.1 (fun m' h' => hms m' (by simp [h']))
    simp only [masonryCells, List.mem_cons]
    refine ⟨ih.1, by grind, ?_⟩
    rintro r (rfl | hr)
    · obtain ⟨-, -, h1, h2, h3, h4⟩ := hp
      exact ⟨h1, h2, h3, by grind⟩
    · exact ih.2.2 r hr

theorem masonryCells_length (c : CollageConfig Rat) :
    ∀ (items : List (CollageItem Rat)) (B : List Rat), (masonryCells c B items).1.length = items.length
  | [], _ => rfl
  | _ :: ms, B => by simp [masonryCells, masonryCells_length c ms]

/-- A cell inside the canvas, a gap from each edge. -/
def InsideCanvas (c : CollageConfig Rat) (height : Rat) (r : Rect Rat) : Prop :=
  c.gap ≤ r.left ∧ r.left + r.width + c.gap ≤ c.outputWidth ∧ c.gap ≤ r.top ∧ r.top + r.height + c.gap ≤ height

/-- One cell per item, for every layout. -/
theorem collageLayout_length (c : CollageConfig Rat) (items : List (CollageItem Rat)) :
    (collageLayout c items).cells.length = items.length := by
  unfold collageLayout
  split <;> simp [masonryLayout, stripLayout, gridLayout, masonryCells_length]

/-- Every collage cell (grid, strip or masonry) lies inside the canvas, given
a non-negative gap, room for the gaps, a positive cell aspect and (masonry)
items of positive width and non-negative height. -/
theorem collageLayout_inside (c : CollageConfig Rat) (hc : CollageFits c) (items : List (CollageItem Rat))
    (hitems : ∀ m ∈ items, ItemFits m) :
    ∀ r ∈ (collageLayout c items).cells, InsideCanvas c (collageLayout c items).height r := by
  unfold collageLayout
  split
  · have hB : BottomsFit c (List.replicate c.cols c.gap) := by
      refine ⟨by simp, fun x hx => ?_⟩
      rw [(List.mem_replicate.1 hx).2]
      grind
    exact (masonryCells_inside c hc items _ hB hitems).2.2
  · intro r hr
    obtain ⟨i, hi, rfl⟩ := List.mem_map.1 hr
    exact stripCell_inside c hc _ i (List.mem_range.1 hi)
  · intro r hr
    obtain ⟨i, hi, rfl⟩ := List.mem_map.1 hr
    exact gridCell_inside c hc _ i (List.mem_range.1 hi)

/-- Grid and strip cells never overlap. (Masonry non-overlap is not proved;
it is checked on random layouts in extension/engine.test.js.) -/
theorem collageLayout_disjoint (c : CollageConfig Rat) (hc : CollageFits c) (items : List (CollageItem Rat))
    (hkind : c.kind ≠ .masonry) (i j : Nat) (hij : i ≠ j) (a b : Rect Rat)
    (ha : (collageLayout c items).cells[i]? = some a) (hb : (collageLayout c items).cells[j]? = some b) :
    Disjoint a b := by
  revert ha hb
  unfold collageLayout
  split
  · contradiction
  · simp only [stripLayout, List.getElem?_map, Option.map_eq_some_iff, List.getElem?_eq_some_iff, List.getElem_range]
    rintro ⟨_, ⟨_, rfl⟩, rfl⟩ ⟨_, ⟨_, rfl⟩, rfl⟩
    exact stripCell_disjoint c hc i j hij
  · simp only [gridLayout, List.getElem?_map, Option.map_eq_some_iff, List.getElem?_eq_some_iff, List.getElem_range]
    rintro ⟨_, ⟨_, rfl⟩, rfl⟩ ⟨_, ⟨_, rfl⟩, rfl⟩
    exact gridCell_disjoint c hc i j hij

end LineStack.Proofs
