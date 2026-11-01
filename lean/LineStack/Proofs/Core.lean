import LineStack.Core

/-! Properties of LineStack/Core.lean (the port of extension/reference/core.js).
Numeric statements are at `Rat`; see PROOFS.md for the plain-English list. -/

namespace LineStack.Proofs
open LineStack

/-! ## clamp -/

/-- With `lo ≤ hi`, `clamp lo hi v` lies in `[lo, hi]`. -/
theorem clamp_mem (lo hi v : Int) (h : lo ≤ hi) :
    lo ≤ clamp lo hi v ∧ clamp lo hi v ≤ hi := by
  unfold clamp
  omega

/-- A value already in `[lo, hi]` is unchanged by `clamp`. -/
theorem clamp_id (lo hi v : Int) (h₁ : lo ≤ v) (h₂ : v ≤ hi) :
    clamp lo hi v = v := by
  unfold clamp
  omega

/-! ## hammingDistance -/

theorem mismatches_self (l : List Char) : mismatches l l = 0 := by
  induction l with
  | nil => rfl
  | cons x xs ih => simp [mismatches, ih]

theorem mismatches_comm : ∀ (a b : List Char), mismatches a b = mismatches b a
  | [], [] | [], _ :: _ | _ :: _, [] => rfl
  | x :: xs, y :: ys => by
    simp only [mismatches, mismatches_comm xs ys]
    by_cases h : x = y <;> simp [h, eq_comm]

theorem mismatches_le_length : ∀ (a b : List Char), mismatches a b ≤ a.length
  | [], _ => by simp [mismatches]
  | _ :: _, [] => by simp [mismatches]
  | x :: xs, y :: ys => by
    have := mismatches_le_length xs ys
    simp only [mismatches, List.length_cons]
    split <;> omega

theorem eq_of_mismatches_eq_zero : ∀ (a b : List Char), a.length = b.length → mismatches a b = 0 → a = b
  | [], [], _, _ => rfl
  | [], _ :: _, h, _ | _ :: _, [], h, _ => by simp at h
  | x :: xs, y :: ys, h, h0 => by
    simp only [mismatches] at h0
    have hxy : x = y := by
      by_cases hx : x = y
      · exact hx
      · simp [hx] at h0
    have hrest : mismatches xs ys = 0 := by simp [hxy] at h0; exact h0
    simp at h
    rw [hxy, eq_of_mismatches_eq_zero xs ys h hrest]

/-- A non-empty string is at Hamming distance 0 from itself. -/
theorem hammingDistance_self (a : String) (h : a.length ≠ 0) :
    hammingDistance a a = some 0 := by
  simp [hammingDistance, h, mismatches_self]

/-- `hammingDistance a b = hammingDistance b a` (including the `Infinity` cases). -/
theorem hammingDistance_comm (a b : String) : hammingDistance a b = hammingDistance b a := by
  unfold hammingDistance
  by_cases hl : a.length = b.length
  · simp [hl, mismatches_comm a.toList]
  · have : b.length ≠ a.length := fun e => hl e.symm
    simp [hl, this]

/-- Distance 0 exactly for two equal non-empty strings. -/
theorem hammingDistance_eq_zero_iff (a b : String) :
    hammingDistance a b = some 0 ↔ a = b ∧ a.length ≠ 0 := by
  constructor
  · intro h
    unfold hammingDistance at h
    split at h
    · simp at h
    · rename_i hc
      simp only [not_or, Decidable.not_not] at hc
      simp only [Option.some.injEq] at h
      refine ⟨String.ext (eq_of_mismatches_eq_zero _ _ ?_ h), hc.1⟩
      simp [String.length_toList, hc.2]
  · rintro ⟨rfl, h⟩
    exact hammingDistance_self a h

/-- A finite distance never exceeds the string length. -/
theorem hammingDistance_le_length (a b : String) (d : Nat) (h : hammingDistance a b = some d) :
    d ≤ a.length := by
  unfold hammingDistance at h
  split at h
  · simp at h
  · simp only [Option.some.injEq] at h
    subst h
    simpa [String.length_toList] using mismatches_le_length a.toList b.toList

/-- Strings of different lengths (or empty ones) are never comparable (JS `Infinity`). -/
theorem hammingDistance_none_iff (a b : String) :
    hammingDistance a b = none ↔ a.length = 0 ∨ a.length ≠ b.length := by
  unfold hammingDistance
  split
  · next h => exact ⟨fun _ => h, fun _ => rfl⟩
  · next h => exact ⟨fun e => (nomatch e), fun h' => absurd h' h⟩

/-! ## dHashFromGray -/

/-- A dHash has `(width - 1) * height` bits. -/
theorem dHashFromGray_length (gray : Array Rat) (width height : Nat) (s : String)
    (h : dHashFromGray gray width height = some s) : s.length = (width - 1) * height := by
  unfold dHashFromGray at h
  split at h
  · simp at h
  · simp only [Option.some.injEq] at h
    subst h
    simp [String.length_ofList, List.length_flatMap, dHashRow, List.map_const', List.sum_replicate_nat, Nat.mul_comm]

/-- `dHashFromGray` returns a hash exactly when there are `width * height` pixels. -/
theorem dHashFromGray_isSome_iff (gray : Array Rat) (width height : Nat) :
    (dHashFromGray gray width height).isSome ↔ width * height ≤ gray.size := by
  unfold dHashFromGray
  split <;> simp_all <;> omega

/-- Every dHash character is a bit. -/
theorem dHashFromGray_bits (gray : Array Rat) (width height : Nat) (s : String)
    (h : dHashFromGray gray width height = some s) : ∀ c ∈ s.toList, c = '0' ∨ c = '1' := by
  unfold dHashFromGray at h
  split at h
  · simp at h
  · simp only [Option.some.injEq] at h
    subst h
    simp only [String.toList_ofList, List.mem_flatMap, dHashRow, List.mem_map]
    rintro c ⟨_, _, _, _, rfl⟩
    split <;> simp

/-! ## normalizeCaptionText -/

theorem isJsSpace_space : isJsSpace ' ' = true := by decide

theorem collapseSpaces_idem : ∀ (pending : Bool) (l : List Char),
    collapseSpaces false (collapseSpaces pending l) = collapseSpaces pending l
  | _, [] => rfl
  | pending, c :: cs => by
    by_cases hc : isJsSpace c
    · simp only [collapseSpaces, hc, ite_true]
      exact collapseSpaces_idem true cs
    · cases pending
      · simp [collapseSpaces, hc, collapseSpaces_idem false cs]
      · simp [collapseSpaces, hc, isJsSpace_space, collapseSpaces_idem false cs]

theorem normalizeChars_idem : ∀ (l : List Char), normalizeChars (normalizeChars l) = normalizeChars l
  | [] => rfl
  | c :: cs => by
    by_cases hc : isJsSpace c
    · simp only [normalizeChars, hc, ite_true]
      exact normalizeChars_idem cs
    · simp [normalizeChars, hc, collapseSpaces_idem]

/-- Normalizing a caption twice is the same as once. -/
theorem normalizeCaptionText_idem (text : String) :
    normalizeCaptionText (normalizeCaptionText text) = normalizeCaptionText text := by
  simp [normalizeCaptionText, String.toList_ofList, normalizeChars_idem]

/-! ## insertionIndexForPoint -/

/-- The insertion index is the hovered item's index or the one after it. -/
theorem insertionIndexForPoint_mem (index : Rat) (rect : Rect Rat) (x y : Rat) :
    insertionIndexForPoint index rect x y = index ∨ insertionIndexForPoint index rect x y = index + 1 := by
  unfold insertionIndexForPoint
  simp only []
  split <;> (by_cases h : (if rect.width ≤ rect.height then decide (rect.top + rect.height / 2 ≤ y)
      else decide (rect.left + rect.width / 2 ≤ x)) = true) <;> simp_all [Rat.add_zero]

/-- On a vertical item (`height ≥ width`), past the vertical midpoint is "after". -/
theorem insertionIndexForPoint_vertical_after (index : Rat) (rect : Rect Rat) (x y : Rat)
    (hv : rect.width ≤ rect.height) (hy : rect.top + rect.height / 2 ≤ y) :
    insertionIndexForPoint index rect x y = index + 1 := by
  simp [insertionIndexForPoint, hv, hy]

/-- On a vertical item, above the vertical midpoint is "before". -/
theorem insertionIndexForPoint_vertical_before (index : Rat) (rect : Rect Rat) (x y : Rat)
    (hv : rect.width ≤ rect.height) (hy : y < rect.top + rect.height / 2) :
    insertionIndexForPoint index rect x y = index := by
  have : ¬ rect.top + rect.height / 2 ≤ y := Rat.not_le.2 hy
  simp [insertionIndexForPoint, hv, this, Rat.add_zero]

/-! ## reorderByInsertion -/

theorem cons_eraseIdx_perm {β : Type} (l : List β) (i : Nat) (item : β) (h : l[i]? = some item) :
    (item :: l.eraseIdx i).Perm l := by
  obtain ⟨hi, hitem⟩ := List.getElem?_eq_some_iff.1 h
  have hl : l = l.take i ++ item :: l.drop (i + 1) := by
    conv => lhs; rw [← List.take_append_drop i l]
    rw [← List.getElem_cons_drop hi, hitem]
  rw [List.eraseIdx_eq_take_drop_succ]
  have := (List.perm_middle (a := item) (l₁ := l.take i) (l₂ := l.drop (i + 1))).symm
  rwa [← hl] at this

/-- Indices that `reorderByInsertion` actually moves with. -/
def ReorderMoves (n : Nat) (fromIndex insertionIndex : Int) : Prop :=
  0 ≤ fromIndex ∧ fromIndex < n ∧ 0 ≤ insertionIndex ∧ insertionIndex ≤ n ∧
    reorderTarget fromIndex insertionIndex ≠ fromIndex

theorem reorderByInsertion_of_not_moves {β : Type} (items : List β) (f i : Int)
    (h : ¬ ReorderMoves items.length f i) : reorderByInsertion items f i = items := by
  unfold reorderByInsertion
  unfold ReorderMoves at h
  split
  · rfl
  · split
    · rfl
    · exfalso; apply h; omega

theorem reorderByInsertion_of_moves {β : Type} (items : List β) (f i : Int)
    (h : ReorderMoves items.length f i) :
    ∃ item, items[f.toNat]? = some item ∧
      reorderByInsertion items f i = (items.eraseIdx f.toNat).insertIdx (reorderTarget f i).toNat item := by
  unfold ReorderMoves at h
  have hf : f.toNat < items.length := by omega
  refine ⟨items[f.toNat], List.getElem?_eq_getElem hf, ?_⟩
  unfold reorderByInsertion
  rw [ite_eq_right (by omega), ite_eq_right h.2.2.2.2, List.getElem?_eq_getElem hf]

theorem reorderTarget_bounds (n : Nat) (f i : Int) (h : ReorderMoves n f i) :
    0 ≤ reorderTarget f i ∧ reorderTarget f i < n := by
  unfold ReorderMoves at h
  unfold reorderTarget at *
  split at * <;> omega

/-- `reorderByInsertion` only rearranges the items. -/
theorem reorderByInsertion_perm {β : Type} (items : List β) (f i : Int) :
    (reorderByInsertion items f i).Perm items := by
  by_cases h : ReorderMoves items.length f i
  · obtain ⟨item, hitem, heq⟩ := reorderByInsertion_of_moves items f i h
    have hb := reorderTarget_bounds _ _ _ h
    have hf : f.toNat < items.length := by unfold ReorderMoves at h; omega
    rw [heq]
    refine (List.perm_insertIdx item _ ?_).trans (cons_eraseIdx_perm items _ item hitem)
    rw [List.length_eraseIdx_of_lt hf]
    omega
  · rw [reorderByInsertion_of_not_moves items f i h]

/-- `reorderByInsertion` keeps the length. -/
theorem reorderByInsertion_length {β : Type} (items : List β) (f i : Int) :
    (reorderByInsertion items f i).length = items.length :=
  (reorderByInsertion_perm items f i).length_eq

/-- Dropping an item just before or after itself is the identity. -/
theorem reorderByInsertion_noop {β : Type} (items : List β) (f i : Int) (h : i = f ∨ i = f + 1) :
    reorderByInsertion items f i = items := by
  apply reorderByInsertion_of_not_moves
  unfold ReorderMoves reorderTarget
  split <;> omega

/-- Out-of-range indices return the items unchanged. -/
theorem reorderByInsertion_out_of_range {β : Type} (items : List β) (f i : Int)
    (h : f < 0 ∨ items.length ≤ f ∨ i < 0 ∨ items.length < i) :
    reorderByInsertion items f i = items := by
  apply reorderByInsertion_of_not_moves
  unfold ReorderMoves
  omega

/-- The moved item lands at the insertion index (shifted past its old slot). -/
theorem reorderByInsertion_lands {β : Type} (items : List β) (f i : Int)
    (h0 : 0 ≤ f) (h1 : f < items.length) (h2 : 0 ≤ i) (h3 : i ≤ items.length) :
    (reorderByInsertion items f i)[(reorderTarget f i).toNat]? = items[f.toNat]? := by
  by_cases h : ReorderMoves items.length f i
  · obtain ⟨item, hitem, heq⟩ := reorderByInsertion_of_moves items f i h
    have hb := reorderTarget_bounds _ _ _ h
    rw [heq, hitem, List.getElem?_insertIdx_self, ite_eq_left]
    rw [List.length_eraseIdx_of_lt (by omega)]
    omega
  · rw [reorderByInsertion_of_not_moves items f i h]
    unfold ReorderMoves at h
    have : reorderTarget f i = f := by omega
    rw [this]

/-! ## latestCaptureFrame -/

theorem latestCaptureFrame_nil {β : Type} : latestCaptureFrame ([] : List β) = none := rfl

/-- After appending a frame, it is the latest one. -/
theorem latestCaptureFrame_append {β : Type} (frames : List β) (frame : β) :
    latestCaptureFrame (frames ++ [frame]) = some frame := by
  simp [latestCaptureFrame]

/-! ## stripDropTarget -/

/-- `moves` is exactly "the insertion index is not a no-op for `fromIndex`". -/
theorem stripDropTarget_moves (slots : List (StripSlot Rat)) (f : Int) (y : Rat) :
    (stripDropTarget slots f y).moves =
      ((stripDropTarget slots f y).insertionIndex != f && (stripDropTarget slots f y).insertionIndex != f + 1) := by
  unfold stripDropTarget
  split
  · simp
  · simp only

/-- `moves = false` exactly when dropping there is a no-op (`reorderByInsertion` identity). -/
theorem stripDropTarget_not_moves_iff (slots : List (StripSlot Rat)) (f : Int) (y : Rat) :
    (stripDropTarget slots f y).moves = false ↔
      (stripDropTarget slots f y).insertionIndex = f ∨ (stripDropTarget slots f y).insertionIndex = f + 1 := by
  rw [stripDropTarget_moves]
  by_cases h₁ : (stripDropTarget slots f y).insertionIndex = f <;>
    by_cases h₂ : (stripDropTarget slots f y).insertionIndex = f + 1 <;> simp [h₁, h₂]

/-- When the drop target does not move, applying it is the identity. -/
theorem stripDropTarget_not_moves_reorder {β : Type} (items : List β) (slots : List (StripSlot Rat))
    (f : Int) (y : Rat) (h : (stripDropTarget slots f y).moves = false) :
    reorderByInsertion items f (stripDropTarget slots f y).insertionIndex = items :=
  reorderByInsertion_noop items _ _ ((stripDropTarget_not_moves_iff slots f y).1 h)

/-- With slot indices in `[0, slots.length)` and the dragged slot among them,
the insertion index is in `[0, slots.length]`, a valid `reorderByInsertion` argument. -/
theorem stripDropTarget_insertionIndex_range (slots : List (StripSlot Rat)) (f : Int) (y : Rat)
    (hidx : ∀ s ∈ slots, 0 ≤ s.index ∧ s.index < slots.length)
    (hfrom : ∃ s ∈ slots, s.index = f) :
    0 ≤ (stripDropTarget slots f y).insertionIndex ∧
      (stripDropTarget slots f y).insertionIndex ≤ slots.length := by
  obtain ⟨s₀, hs₀, hs₀f⟩ := hfrom
  have hlt : (slots.filter (·.index != f)).length < slots.length :=
    List.length_filter_lt_length_iff_exists.2 ⟨s₀, hs₀, by simp [hs₀f]⟩
  unfold stripDropTarget
  split
  · have := hidx s₀ hs₀
    simp only
    omega
  · next first rest heq =>
    have hperm := List.mergeSort_perm (slots.filter (·.index != f)) (fun a b => decide (a.top ≤ b.top))
    rw [heq] at hperm
    simp only
    split
    · next s hs =>
      have hmem : s ∈ slots := by
        have := hperm.mem_iff.1 (List.mem_of_find?_eq_some hs)
        exact (List.mem_filter.1 this).1
      have := hidx s hmem
      omega
    · have := hperm.length_eq
      simp only [List.length_cons] at this ⊢
      omega

/-! ## edgeScrollVelocity -/

theorem ceil_rat (q : Rat) : (Ceil.ceil q : Rat) = (q.ceil : Rat) := rfl

/-- `0 ≤ t ≤ 1` for the zone fraction `t = min 1 (depth / zone)`. -/
theorem edgeFraction_bounds (depth zone : Rat) (hd : 0 ≤ depth) (hz : 0 < zone) :
    0 ≤ min 1 (depth / zone) ∧ min 1 (depth / zone) ≤ 1 := by
  have : ¬ depth / zone < 0 := by rw [Rat.div_lt_iff hz]; grind
  grind

/-- The unsigned speed is between 0 and `ceil maxSpeed`. -/
theorem edgeScrollSpeed_bounds (depth zone maxSpeed : Rat) (hd : 0 ≤ depth) (hz : 0 < zone)
    (hm : 0 ≤ maxSpeed) :
    0 ≤ edgeScrollSpeed depth zone maxSpeed ∧ edgeScrollSpeed depth zone maxSpeed ≤ (maxSpeed.ceil : Rat) := by
  obtain ⟨t0, t1⟩ := edgeFraction_bounds depth zone hd hz
  unfold edgeScrollSpeed
  simp only [ceil_rat]
  generalize min 1 (depth / zone) = t at t0 t1 ⊢
  have hmt : maxSpeed * t ≤ maxSpeed := by
    have := Rat.mul_le_mul_of_nonneg_left t1 hm
    rwa [Rat.mul_one] at this
  have hmt0 : 0 ≤ maxSpeed * t := Rat.mul_nonneg hm t0
  have hmtt : maxSpeed * t * t ≤ maxSpeed := by
    have := Rat.mul_le_mul_of_nonneg_left t1 hmt0
    rw [Rat.mul_one] at this
    exact Rat.le_trans this hmt
  have hmtt0 : 0 ≤ maxSpeed * t * t := Rat.mul_nonneg hmt0 t0
  refine ⟨Rat.le_trans hmtt0 Rat.le_ceil, Rat.intCast_le_intCast.2 (Rat.ceil_le_iff.2 ?_)⟩
  exact Rat.le_trans hmtt Rat.le_ceil

/-- Outside both edge zones the strip does not scroll. -/
theorem edgeScrollVelocity_middle (pointerY top bottom zone maxSpeed : Rat)
    (h₁ : top + zone ≤ pointerY) (h₂ : pointerY ≤ bottom - zone) :
    edgeScrollVelocity pointerY top bottom zone maxSpeed = 0 := by
  unfold edgeScrollVelocity
  rw [ite_eq_right (Rat.not_lt.2 h₁), ite_eq_right (Rat.not_lt.2 h₂)]

/-- In the top zone the velocity is `≤ 0` (scrolls up), with `|v| ≤ ceil maxSpeed`. -/
theorem edgeScrollVelocity_top (pointerY top bottom zone maxSpeed : Rat)
    (hz : 0 < zone) (hm : 0 ≤ maxSpeed) (h : pointerY < top + zone) :
    -(maxSpeed.ceil : Rat) ≤ edgeScrollVelocity pointerY top bottom zone maxSpeed ∧
      edgeScrollVelocity pointerY top bottom zone maxSpeed ≤ 0 := by
  unfold edgeScrollVelocity
  rw [ite_eq_left h]
  have := edgeScrollSpeed_bounds (top + zone - pointerY) zone maxSpeed (by grind) hz hm
  exact ⟨Rat.neg_le_neg this.2, by grind⟩

/-- In the bottom zone (and not the top one) the velocity is `≥ 0` (scrolls
down), with `v ≤ ceil maxSpeed`. -/
theorem edgeScrollVelocity_bottom (pointerY top bottom zone maxSpeed : Rat)
    (hz : 0 < zone) (hm : 0 ≤ maxSpeed) (h₁ : top + zone ≤ pointerY) (h₂ : bottom - zone < pointerY) :
    0 ≤ edgeScrollVelocity pointerY top bottom zone maxSpeed ∧
      edgeScrollVelocity pointerY top bottom zone maxSpeed ≤ (maxSpeed.ceil : Rat) := by
  unfold edgeScrollVelocity
  rw [ite_eq_right (Rat.not_lt.2 h₁), ite_eq_left h₂]
  exact edgeScrollSpeed_bounds _ zone maxSpeed (by grind) hz hm

/-- `|v| ≤ ceil maxSpeed` everywhere (so `|v| ≤ maxSpeed` for an integer
`maxSpeed`, as the side panel's 16 px/frame). -/
theorem edgeScrollVelocity_bounded (pointerY top bottom zone maxSpeed : Rat)
    (hz : 0 < zone) (hm : 0 ≤ maxSpeed) :
    -(maxSpeed.ceil : Rat) ≤ edgeScrollVelocity pointerY top bottom zone maxSpeed ∧
      edgeScrollVelocity pointerY top bottom zone maxSpeed ≤ (maxSpeed.ceil : Rat) := by
  have hc : (0 : Rat) ≤ (maxSpeed.ceil : Rat) := Rat.le_trans hm Rat.le_ceil
  by_cases h₁ : pointerY < top + zone
  · have := edgeScrollVelocity_top pointerY top bottom zone maxSpeed hz hm h₁
    exact ⟨this.1, Rat.le_trans this.2 hc⟩
  · have h₁ := Rat.not_lt.1 h₁
    by_cases h₂ : bottom - zone < pointerY
    · have := edgeScrollVelocity_bottom pointerY top bottom zone maxSpeed hz hm h₁ h₂
      exact ⟨Rat.le_trans (Rat.neg_le_neg hc) (by simpa using this.1), this.2⟩
    · rw [edgeScrollVelocity_middle pointerY top bottom zone maxSpeed h₁ (Rat.not_lt.1 h₂)]
      exact ⟨by simpa using Rat.neg_le_neg hc, hc⟩

/-- For an integer `maxSpeed` (the side panel uses 16), `|v| ≤ maxSpeed`. -/
theorem edgeScrollVelocity_bounded_int (pointerY top bottom zone : Rat) (maxSpeed : Int)
    (hz : 0 < zone) (hm : 0 ≤ maxSpeed) :
    -(maxSpeed : Rat) ≤ edgeScrollVelocity pointerY top bottom zone (maxSpeed : Rat) ∧
      edgeScrollVelocity pointerY top bottom zone (maxSpeed : Rat) ≤ (maxSpeed : Rat) :=
  edgeScrollVelocity_bounded pointerY top bottom zone maxSpeed hz (Rat.intCast_le_intCast.2 hm)

/-- At or past the top edge the strip scrolls up at full speed. -/
theorem edgeScrollVelocity_full_top (pointerY top bottom zone maxSpeed : Rat)
    (hz : 0 < zone) (h : pointerY ≤ top) :
    edgeScrollVelocity pointerY top bottom zone maxSpeed = -(maxSpeed.ceil : Rat) := by
  have hlt : pointerY < top + zone := by grind
  have h1 : ¬ (top + zone - pointerY) / zone < 1 := by rw [Rat.div_lt_iff hz]; grind
  have hmin : min 1 ((top + zone - pointerY) / zone) = 1 := by grind
  simp only [edgeScrollVelocity, ite_eq_left hlt, edgeScrollSpeed, hmin, Rat.mul_one, ceil_rat]

/-! ## chooseActiveVideoIndex -/

/-- A candidate `chooseActiveVideoIndex` may pick: visible, `ratio ≥ 0.25`. -/
def Eligible (c : VideoCandidate Rat) : Prop := c.visible = true ∧ (0.25 : Rat) ≤ c.ratio

/-- The scan's step keeps the best so far or takes the new entry. -/
theorem foldl_keep_or_take {γ : Type} (g : γ → γ → Bool) (P : γ → Prop) :
    ∀ (rest : List γ) (best : γ), P best → (∀ e ∈ rest, P e) →
      P (rest.foldl (fun b e => if g e b then e else b) best)
  | [], _, hb, _ => hb
  | e :: es, best, hb, he => by
    simp only [List.foldl_cons]
    apply foldl_keep_or_take g P es
    · split
      · exact he e (by simp)
      · exact hb
    · exact fun x hx => he x (by simp [hx])

theorem chooseActiveVideoIndex_eq (candidates : List (VideoCandidate Rat)) :
    chooseActiveVideoIndex candidates = -1 ∨
      ∃ (i : Nat) (c : VideoCandidate Rat), candidates[i]? = some c ∧ Eligible c ∧
        chooseActiveVideoIndex candidates = i := by
  unfold chooseActiveVideoIndex
  split
  · exact .inl rfl
  · next first rest heq =>
    right
    let P : VideoCandidate Rat × Nat → Prop := fun e => candidates[e.2]? = some e.1 ∧ Eligible e.1
    have hP : ∀ e ∈ first :: rest, P e := by
      intro e he
      rw [← heq, List.mem_filter, List.mem_zipIdx_iff_getElem?] at he
      simp only [Bool.and_eq_true, decide_eq_true_eq] at he
      exact ⟨by simpa using he.1, he.2⟩
    have := foldl_keep_or_take (fun e best => ranksAhead e.1 best.1) P rest first
      (hP first (by simp)) (fun e he => hP e (by simp [he]))
    exact ⟨_, _, this.1, this.2, rfl⟩

/-- The chosen index is `-1` or a visible candidate with ratio `≥ 0.25`. -/
theorem chooseActiveVideoIndex_valid (candidates : List (VideoCandidate Rat)) :
    chooseActiveVideoIndex candidates = -1 ∨
      ∃ c, candidates[(chooseActiveVideoIndex candidates).toNat]? = some c ∧ Eligible c ∧
        0 ≤ chooseActiveVideoIndex candidates := by
  rcases chooseActiveVideoIndex_eq candidates with h | ⟨i, c, hc, he, hi⟩
  · exact .inl h
  · exact .inr ⟨c, by rw [hi]; simpa using hc, he, by omega⟩

/-- `-1` exactly when no candidate is eligible. -/
theorem chooseActiveVideoIndex_eq_neg_one_iff (candidates : List (VideoCandidate Rat)) :
    chooseActiveVideoIndex candidates = -1 ↔ ∀ c ∈ candidates, ¬ Eligible c := by
  constructor
  · intro h c hc helig
    obtain ⟨i, hi⟩ := List.getElem?_of_mem hc
    unfold chooseActiveVideoIndex at h
    split at h
    · next heq =>
      have : (c, i) ∈ candidates.zipIdx.filter
          (fun e => e.1.visible && decide ((0.25 : Rat) ≤ e.1.ratio)) := by
        rw [List.mem_filter, List.mem_zipIdx_iff_getElem?]
        simpa [Eligible, hi] using helig
      rw [heq] at this
      simp at this
    · omega
  · intro h
    unfold chooseActiveVideoIndex
    rw [List.filter_eq_nil_iff.2]
    intro e he
    rw [List.mem_zipIdx_iff_getElem?] at he
    have := h e.1 (List.mem_of_getElem? he)
    simpa [Eligible] using this

theorem ranksAhead_playing_of_playing (c d : VideoCandidate Rat)
    (h : ranksAhead c d = true) (hd : d.playing = true) : c.playing = true := by
  unfold ranksAhead at h
  by_cases hc : c.playing = d.playing
  · rw [hc]; exact hd
  · simp_all

theorem ranksAhead_of_playing (c d : VideoCandidate Rat)
    (hc : c.playing = true) (hd : d.playing = false) : ranksAhead c d = true := by
  simp [ranksAhead, hc, hd]

theorem foldl_ranksAhead_playing :
    ∀ (rest : List (VideoCandidate Rat × Nat)) (best : VideoCandidate Rat × Nat),
      (best.1.playing = true ∨ ∃ e ∈ rest, e.1.playing = true) →
        (rest.foldl (fun b e => if ranksAhead e.1 b.1 then e else b) best).1.playing = true
  | [], _, h => by simpa using h
  | e :: es, best, h => by
    simp only [List.foldl_cons]
    apply foldl_ranksAhead_playing es
    rcases h with hb | ⟨x, hx, hxp⟩
    · left
      split
      · next hr => exact ranksAhead_playing_of_playing _ _ hr hb
      · exact hb
    · rcases List.mem_cons.1 hx with rfl | hx
      · left
        split
        · exact hxp
        · next hr =>
          cases hb : best.1.playing
          · exact absurd (ranksAhead_of_playing _ _ hxp hb) hr
          · rfl
      · exact .inr ⟨x, hx, hxp⟩

/-- A playing eligible video always wins over paused ones. -/
theorem chooseActiveVideoIndex_prefers_playing (candidates : List (VideoCandidate Rat))
    (h : ∃ c ∈ candidates, Eligible c ∧ c.playing = true) :
    ∃ c, candidates[(chooseActiveVideoIndex candidates).toNat]? = some c ∧ c.playing = true := by
  obtain ⟨c, hc, helig, hplay⟩ := h
  obtain ⟨i, hi⟩ := List.getElem?_of_mem hc
  have hmem : (c, i) ∈ candidates.zipIdx.filter
      (fun e => e.1.visible && decide ((0.25 : Rat) ≤ e.1.ratio)) := by
    rw [List.mem_filter, List.mem_zipIdx_iff_getElem?]
    simpa [Eligible, hi] using helig
  unfold chooseActiveVideoIndex
  split
  · next heq => rw [heq] at hmem; simp at hmem
  · next first rest heq =>
    let P : VideoCandidate Rat × Nat → Prop := fun e => candidates[e.2]? = some e.1
    have hP : ∀ e ∈ first :: rest, P e := by
      intro e he
      rw [← heq, List.mem_filter, List.mem_zipIdx_iff_getElem?] at he
      simpa using he.1
    have hpos := foldl_keep_or_take (fun e best => ranksAhead e.1 best.1) P rest first
      (hP first (by simp)) (fun e he => hP e (by simp [he]))
    refine ⟨_, by simpa using hpos, foldl_ranksAhead_playing rest first ?_⟩
    rw [heq] at hmem
    rcases List.mem_cons.1 hmem with h | h
    · exact .inl (by rw [← h]; exact hplay)
    · exact .inr ⟨_, h, hplay⟩

/-! ## isDuplicateAutoCapture -/

/-- A missing previous or next capture is never a duplicate. -/
theorem isDuplicateAutoCapture_none_left (next : Option CaptureSignature) (t : Rat) :
    isDuplicateAutoCapture none next t = false := rfl

theorem isDuplicateAutoCapture_none_right (previous : Option CaptureSignature) (t : Rat) :
    isDuplicateAutoCapture previous none t = false := by
  cases previous <;> rfl

theorem isDuplicateAutoCapture_of_not_captionsMatch (p n : CaptureSignature) (t : Rat)
    (h : captionsMatch p.captionText n.captionText = false) :
    isDuplicateAutoCapture (some p) (some n) t = false := by
  simp [isDuplicateAutoCapture, h]

/-- Two different non-empty (normalized) captions are never duplicates. -/
theorem isDuplicateAutoCapture_different_captions (p n : CaptureSignature) (t : Rat)
    (hp : normalizeCaptionText p.captionText ≠ "") (hn : normalizeCaptionText n.captionText ≠ "")
    (hne : normalizeCaptionText p.captionText ≠ normalizeCaptionText n.captionText) :
    isDuplicateAutoCapture (some p) (some n) t = false :=
  isDuplicateAutoCapture_of_not_captionsMatch p n t (by simp [captionsMatch, hp, hn, hne])

/-- A caption appearing is never a duplicate. -/
theorem isDuplicateAutoCapture_caption_appears (p n : CaptureSignature) (t : Rat)
    (hp : normalizeCaptionText p.captionText = "") (hn : normalizeCaptionText n.captionText ≠ "") :
    isDuplicateAutoCapture (some p) (some n) t = false :=
  isDuplicateAutoCapture_of_not_captionsMatch p n t (by simp [captionsMatch, hp, hn])

/-- A caption disappearing is never a duplicate. -/
theorem isDuplicateAutoCapture_caption_disappears (p n : CaptureSignature) (t : Rat)
    (hp : normalizeCaptionText p.captionText ≠ "") (hn : normalizeCaptionText n.captionText = "") :
    isDuplicateAutoCapture (some p) (some n) t = false :=
  isDuplicateAutoCapture_of_not_captionsMatch p n t (by simp [captionsMatch, hp, hn])

/-- A duplicate needs both hashes, comparable, within the threshold. -/
theorem isDuplicateAutoCapture_hashes (p n : CaptureSignature) (t : Rat)
    (h : isDuplicateAutoCapture (some p) (some n) t = true) :
    captionsMatch p.captionText n.captionText = true ∧
      ∃ a b d, p.hash = some a ∧ n.hash = some b ∧ hammingDistance a b = some d ∧ (d : Rat) ≤ t := by
  simp only [isDuplicateAutoCapture, Bool.and_eq_true] at h
  refine ⟨h.1, ?_⟩
  have h2 := h.2
  split at h2
  · next a b ha hb =>
    split at h2
    · next d hd => exact ⟨a, b, d, ha, hb, hd, by simpa using h2⟩
    · simp at h2
  · simp at h2

/-- A larger threshold only adds duplicates. -/
theorem isDuplicateAutoCapture_mono (previous next : Option CaptureSignature) (t₁ t₂ : Rat)
    (ht : t₁ ≤ t₂) (h : isDuplicateAutoCapture previous next t₁ = true) :
    isDuplicateAutoCapture previous next t₂ = true := by
  match previous, next with
  | some p, some n =>
    obtain ⟨hc, a, b, d, ha, hb, hd, hdt⟩ := isDuplicateAutoCapture_hashes p n t₁ h
    simp [isDuplicateAutoCapture, hc, ha, hb, hd, Rat.le_trans hdt ht]
  | none, _ => simp [isDuplicateAutoCapture] at h
  | some _, none => simp [isDuplicateAutoCapture] at h

theorem captionsMatch_self (text : String) : captionsMatch text text = true := by
  unfold captionsMatch
  simp only []
  split <;> simp

/-- The same capture (with a hash) twice is a duplicate at any threshold `≥ 0`. -/
theorem isDuplicateAutoCapture_self (p : CaptureSignature) (a : String) (t : Rat)
    (ha : p.hash = some a) (hl : a.length ≠ 0) (ht : 0 ≤ t) :
    isDuplicateAutoCapture (some p) (some p) t = true := by
  simp [isDuplicateAutoCapture, captionsMatch_self, ha, hammingDistance_self a hl, ht]

end LineStack.Proofs
