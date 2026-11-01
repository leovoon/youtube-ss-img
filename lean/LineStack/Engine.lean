import LineStack.Core

/-! Pure math of extension/engine.js (the layout math it draws with; the
original JS is extension/reference/engine-math.js): LineStack pagination,
per-image crop and height, the cover-fit rect, and collage cell layout.

Like Core.lean, numeric functions are written once over the operations they
need, proved at `Rat` (LineStack/Proofs/Engine.lean) and run at `Float`
(LineStack/JsFloat.lean supplies JavaScript's `Math.max`/`Math.min`/
`Math.round` there; see TRUSTED.md). -/

namespace LineStack

/-- JavaScript's `Math.round` (half rounds up, toward `+∞`). -/
class Round (α : Type) where
  round : α → α

instance : Round Rat := ⟨fun q => ((q + 1 / 2).floor : Rat)⟩

/-- JavaScript's `Infinity`, for masonry's initial `bestTop = Infinity`:
`belowInfinity x` is `x < Infinity`, `orInfinity o` is `o`'s value or
`Infinity`. `Rat` has no infinity: every rational is below it, and masonry
never reads `orInfinity none` at `Rat` (`masonryChoice_some`), so the Rat
instance's fallback value is never used. -/
class JsInfinity (α : Type) where
  belowInfinity : α → Bool
  orInfinity : Option α → α

instance : JsInfinity Rat := ⟨fun _ => true, fun o => o.getD 0⟩

/-! ## LineStack pages -/

/-- `MAX_PAGE_HEIGHT` of extension/reference/engine-math.js: output width ↦ page limit. -/
def maxPageHeightTable : List (Nat × Nat) := [(720, 18000), (1080, 12000)]

/-- `maxPageHeight`: the table entry for `outputWidth`, else the 720 entry. -/
def maxPageHeight {α : Type} [BEq α] [NatCast α] (outputWidth : α) : α :=
  match maxPageHeightTable.find? (fun e => outputWidth == (e.1 : α)) with
  | some e => (e.2 : α)
  | none => (18000 : Nat)

/-- One `paginate` page. -/
structure Page (β α : Type) where
  items : List β
  height : α

/-- The `paginate` loop: `cur` is the page being filled, `curH` its height. -/
def paginateFrom {α β : Type} [Add α] [LT α] [DecidableRel (α := α) (· < ·)] [OfNat α 0]
    (height : β → α) (maxHeight : α) : List β → α → List β → List (Page β α)
  | cur, curH, [] => if cur.isEmpty then [] else [⟨cur, curH⟩]
  | cur, curH, it :: rest =>
    if !cur.isEmpty && decide (maxHeight < curH + height it) then
      ⟨cur, curH⟩ :: paginateFrom height maxHeight [it] (0 + height it) rest
    else paginateFrom height maxHeight (cur ++ [it]) (curH + height it) rest

/-- `paginate` of extension/reference/engine-math.js: start a new page when the next
item would push the current (non-empty) page over `maxHeight`. -/
def paginate {α β : Type} [Add α] [LT α] [DecidableRel (α := α) (· < ·)] [OfNat α 0]
    (height : β → α) (items : List β) (maxHeight : α) : List (Page β α) :=
  paginateFrom height maxHeight [] 0 items

section Numeric
variable {α : Type} [Add α] [Sub α] [Mul α] [Div α] [Neg α] [Min α] [Max α] [LT α] [LE α]
  [DecidableRel (α := α) (· < ·)] [DecidableRel (α := α) (· ≤ ·)]
  [OfNat α 0] [OfNat α 1] [OfNat α 2] [OfScientific α]

/-! ## LineStack crop and height -/

/-- The crop fields of a `renderLineStack` image; `none` = not a number. -/
structure CropInput (α : Type) where
  cropTop : Option α
  cropBottom : Option α
  cropRatio : Option α

/-- Result of `lineStackCrop`. -/
structure Crop (α : Type) where
  cropTop : α
  cropBottom : α
  keptRatio : α

/-- The requested (unclamped) `(cropTop, cropBottom)`: two-direction crops if
either is a number (the other defaults), else legacy `cropRatio`
(`cropTop = 1 - ratio`), else the default `1 - bottomKeepRatio`. -/
def requestedCrop (input : CropInput α) (bottomKeepRatio : α) : α × α :=
  if input.cropTop.isSome || input.cropBottom.isSome then
    (input.cropTop.getD (1 - bottomKeepRatio), input.cropBottom.getD 0)
  else match input.cropRatio with
    | some ratio => (1 - ratio, 0)
    | none => (1 - bottomKeepRatio, 0)

/-- The clamps of `lineStackCrop` on the requested `top`/`bottom`.
`keptRatio` is computed from the requested crops before they are clamped (as
in the JS). -/
def clampCrop (top bottom : α) : Crop α :=
  let keptRatio := max 0.05 (1 - top - bottom)
  let cropTop := max 0 (min (1 - 0.05) top)
  { cropTop, cropBottom := max 0 (min (1 - cropTop - 0.05) bottom), keptRatio }

/-- `lineStackCrop` of extension/reference/engine-math.js. -/
def lineStackCrop (input : CropInput α) (bottomKeepRatio : α) : Crop α :=
  let requested := requestedCrop input bottomKeepRatio
  clampCrop requested.1 requested.2

/-- `lineStackItemHeight` of extension/reference/engine-math.js. -/
def lineStackItemHeight [Round α] (natW natH : α) (isKeyframe : Bool) (keptRatio outputWidth : α) : α :=
  let scale := outputWidth / natW
  let keptH := if isKeyframe then natH else Round.round (natH * keptRatio)
  Round.round (keptH * scale)

/-! ## Cover fit -/

/-- A collage view transform after the JS defaults: `zoom = none` is a falsy
`view?.zoom` (`|| 1`); offsets are `view?.offsetX ?? 0` with non-finite
values mapped to 0 (`clampNum`'s guard, done at the JS boundary). -/
structure View (α : Type) where
  zoom : Option α
  offsetX : α
  offsetY : α

/-- `coverRect` of extension/reference/engine-math.js: the destination rect that
cover-fits a `natW × natH` source into `cell`, panned by the view offsets. -/
def coverRect (natW natH : α) (cell : Rect α) (view : View α) : Rect α :=
  let zoom := max 1 (view.zoom.getD 1)
  let scale := max (cell.width / natW) (cell.height / natH) * zoom
  let dw := natW * scale
  let dh := natH * scale
  let slackX := max 0 (dw - cell.width)
  let slackY := max 0 (dh - cell.height)
  let ox := clamp (-1) 1 view.offsetX
  let oy := clamp (-1) 1 view.offsetY
  { left := cell.left + (cell.width - dw) / 2 + (ox * slackX) / 2
    top := cell.top + (cell.height - dh) / 2 + (oy * slackY) / 2
    width := dw
    height := dh }

/-! ## Collage layout -/

inductive CollageKind where
  | grid
  | masonry
  | strip
  deriving DecidableEq, Repr

/-- The layout fields of the collage config. `columns` is `Math.max(1,
c.columns)`'s argument as a natural number (the JS boundary requires an
integer, see TRUSTED.md). -/
structure CollageConfig (α : Type) where
  kind : CollageKind
  columns : Nat
  cellAspect : α
  outputWidth : α
  gap : α

/-- A masonry block; `none` = a falsy `block?.colSpan` / `block?.heightScale`. -/
structure Block (α : Type) where
  colSpan : Option α
  heightScale : Option α

structure CollageItem (α : Type) where
  natW : α
  natH : α
  block : Block α

/-- Result of `collageLayout`: one cell per item and the unrounded height. -/
structure CollageLayout (α : Type) where
  cells : List (Rect α)
  height : α

/-- `Math.max(1, c.columns)`. -/
def CollageConfig.cols (c : CollageConfig α) : Nat := max 1 c.columns

variable [NatCast α]

/-- `cellW = (W - gap * (cols + 1)) / cols`. -/
def CollageConfig.cellW (c : CollageConfig α) : α :=
  (c.outputWidth - c.gap * ((c.cols : α) + 1)) / (c.cols : α)

/-- `cellH = cellW / cellAspect` (grid and strip). -/
def CollageConfig.cellH (c : CollageConfig α) : α := c.cellW / c.cellAspect

/-- Grid cell `i`: row `i / cols`, column `i % cols`. -/
def gridCell (c : CollageConfig α) (i : Nat) : Rect α :=
  { left := c.gap + ((i % c.cols : Nat) : α) * (c.cellW + c.gap)
    top := c.gap + ((i / c.cols : Nat) : α) * (c.cellH + c.gap)
    width := c.cellW
    height := c.cellH }

/-- Grid rows, `Math.ceil(n / cols)`. -/
def gridRows (c : CollageConfig α) (n : Nat) : Nat := (n + c.cols - 1) / c.cols

def gridLayout (c : CollageConfig α) (n : Nat) : CollageLayout α :=
  { cells := (List.range n).map (gridCell c)
    height := c.gap + ((gridRows c n : Nat) : α) * (c.cellH + c.gap) }

/-- Strip cell `i`: a full-width row. -/
def stripCell (c : CollageConfig α) (i : Nat) : Rect α :=
  { left := c.gap
    top := c.gap + (i : α) * (c.cellH + c.gap)
    width := c.outputWidth - c.gap * 2
    height := c.cellH }

def stripLayout (c : CollageConfig α) (n : Nat) : CollageLayout α :=
  { cells := (List.range n).map (stripCell c)
    height := c.gap + (n : α) * (c.cellH + c.gap) }

variable [Round α]

/-- `Math.max(1, Math.min(cols, Math.round(block?.colSpan || 1)))`. -/
def masonrySpan (cols : Nat) (b : Block α) : α :=
  max 1 (min (cols : α) (Round.round (b.colSpan.getD 1)))

/-- `Math.max(0.35, Math.min(3, block?.heightScale || 1))`. -/
def masonryHeightScale (b : Block α) : α :=
  max 0.35 (min ((3 : Nat) : α) (b.heightScale.getD 1))

/-- The masonry `top` of start column `s`: the highest bottom among the
`span` columns from `s` (from 0). -/
def spanTop (colBottoms : List α) (cols s : Nat) (span : α) : α :=
  (List.range cols).foldl (fun top (k : Nat) => if (k : α) < span then max top (colBottoms.getD (s + k : Nat) 0) else top) 0

/-- One start column of the masonry search: replace the best start on a top
lower by more than 0.5 (`none` = `bestTop = Infinity`). -/
def masonryStep [JsInfinity α] (colBottoms : List α) (cols : Nat) (span : α)
    (st : Nat × Option α) (s : Nat) : Nat × Option α :=
  if (s : α) ≤ (cols : α) - span then
    let top := spanTop colBottoms cols s span
    let better := match st.2 with
      | none => JsInfinity.belowInfinity top
      | some bestTop => decide (top < bestTop - 0.5)
    if better then (s, some top) else st
  else st

/-- The start column `best` and its `bestTop` (`s = 0 .. cols - span`). -/
def masonryChoice [JsInfinity α] (colBottoms : List α) (cols : Nat) (span : α) : Nat × Option α :=
  (List.range (cols + 1)).foldl (masonryStep colBottoms cols span) (0, none)

/-- Place one masonry block: its rect and the new column bottoms. -/
def masonryPlace [JsInfinity α] (c : CollageConfig α) (colBottoms : List α) (m : CollageItem α) :
    Rect α × List α :=
  let span := masonrySpan c.cols m.block
  let hScale := masonryHeightScale m.block
  let choice := masonryChoice colBottoms c.cols span
  let best := choice.1
  let w := span * c.cellW + (span - 1) * c.gap
  let x := c.gap + (best : α) * (c.cellW + c.gap)
  let y := JsInfinity.orInfinity choice.2
  let h := (w * m.natH) / m.natW * hScale
  ({ left := x, top := y, width := w, height := h },
    colBottoms.mapIdx fun j b => if best ≤ j ∧ ((j - best : Nat) : α) < span then y + h + c.gap else b)

/-- Masonry over a list, threading the column bottoms. -/
def masonryCells [JsInfinity α] (c : CollageConfig α) : List α → List (CollageItem α) → List (Rect α) × List α
  | colBottoms, [] => ([], colBottoms)
  | colBottoms, m :: ms =>
    let placed := masonryPlace c colBottoms m
    let rest := masonryCells c placed.2 ms
    (placed.1 :: rest.1, rest.2)

/-- `Math.max(...colBottoms)` (never empty: `cols ≥ 1`). -/
def listMax : List α → α
  | [] => 0
  | b :: bs => bs.foldl max b

def masonryLayout [JsInfinity α] (c : CollageConfig α) (items : List (CollageItem α)) : CollageLayout α :=
  let result := masonryCells c (List.replicate c.cols c.gap) items
  { cells := result.1, height := listMax result.2 }

/-- `collageLayout` of extension/reference/engine-math.js. -/
def collageLayout [JsInfinity α] (c : CollageConfig α) (items : List (CollageItem α)) : CollageLayout α :=
  match c.kind with
  | .masonry => masonryLayout c items
  | .strip => stripLayout c items.length
  | .grid => gridLayout c items.length

end Numeric

end LineStack
