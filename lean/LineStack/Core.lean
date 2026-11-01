/-! Pure logic of extension/core.js (no JavaScript, no Lasm.JS); the original
JS is extension/reference/core.js.

Numeric functions are written once over the ordered-arithmetic operations
they need, proved at `Rat` (LineStack/Proofs), and instantiated at `Float`
by Main.lean for the JavaScript runtime (see TRUSTED.md for that gap).
Indices are `Int` (JS numbers that callers only ever pass as integers). -/

namespace LineStack

/-- `clampNum` of extension/engine.js: `min hi (max lo v)`. The JS caller
maps non-finite `v` to 0 before calling. -/
def clamp {α : Type} [Min α] [Max α] (lo hi v : α) : α :=
  min hi (max lo v)

/-- JavaScript's `Math.ceil`, for the numeric types the functions run at. -/
class Ceil (α : Type) where
  ceil : α → α

instance : Ceil Float := ⟨Float.ceil⟩
instance : Ceil Rat := ⟨fun q => (q.ceil : Rat)⟩

section Geometry
variable {α : Type} [Add α] [Sub α] [Mul α] [Div α] [Neg α] [Min α] [LT α] [LE α]
  [DecidableRel (α := α) (· < ·)] [DecidableRel (α := α) (· ≤ ·)]
  [OfNat α 0] [OfNat α 1] [OfNat α 2]

/-- One `candidates` entry of `chooseActiveVideoIndex`. `visibleRatio = none`
is JS `undefined`/`null`, which the JS reads as `1` (`visibleRatio ?? 1`). -/
structure VideoCandidate (α : Type) where
  visible : Bool
  visibleRatio : Option α
  playing : Bool
  centerDistance : α

/-- `candidate.visibleRatio ?? 1`. -/
def VideoCandidate.ratio (c : VideoCandidate α) : α := c.visibleRatio.getD 1

/-- Whether the JS sort comparator puts `c` strictly before `d`:
playing first, then larger visible ratio, then smaller center distance.
(`x - y` is negative exactly when `x < y`, and `0`/`NaN` fall through `||`.) -/
def ranksAhead (c d : VideoCandidate α) : Bool :=
  if c.playing != d.playing then c.playing
  else if d.ratio < c.ratio then true
  else if c.ratio < d.ratio then false
  else decide (c.centerDistance < d.centerDistance)

/-- `chooseActiveVideoIndex` of extension/core.js: the index of the first
entry of the stably sorted eligible candidates (visible, ratio ≥ 0.25), or
`-1`. On non-`NaN` keys the comparator is a total preorder, so a left scan
that only replaces the best on a strict win picks the entry a stable sort
puts first. -/
def chooseActiveVideoIndex [OfScientific α] (candidates : List (VideoCandidate α)) : Int :=
  match candidates.zipIdx.filter (fun e => e.1.visible && decide ((0.25 : α) ≤ e.1.ratio)) with
  | [] => -1
  | first :: rest => (rest.foldl (fun best e => if ranksAhead e.1 best.1 then e else best) first).2

/-- A DOMRect-like box (`left`, `top`, `width`, `height`). -/
structure Rect (α : Type) where
  left : α
  top : α
  width : α
  height : α

/-- `insertionIndexForPoint` of extension/core.js: `index + 1` when the point
is past the rect's midpoint along its long axis (vertical when
`height ≥ width`), else `index`. -/
def insertionIndexForPoint (index : α) (rect : Rect α) (clientX clientY : α) : α :=
  let after : Bool :=
    if rect.width ≤ rect.height then decide (rect.top + rect.height / 2 ≤ clientY)
    else decide (rect.left + rect.width / 2 ≤ clientX)
  index + (if after then 1 else 0)

/-- One `slots` entry of `stripDropTarget`. -/
structure StripSlot (α : Type) where
  index : Int
  top : α
  bottom : α

/-- Result of `stripDropTarget`; `boundaryY = none` is JS `null`. -/
structure StripDrop (α : Type) where
  insertionIndex : Int
  boundaryY : Option α
  moves : Bool

/-- `stripDropTarget` of extension/core.js. The other slots are stably sorted
by `top`; the insertion index is the original index of the first one whose
vertical midpoint is not above the pointer (or `others.length + 1`). -/
def stripDropTarget (slots : List (StripSlot α)) (fromIndex : Int) (pointerY : α) : StripDrop α :=
  match (slots.filter (·.index != fromIndex)).mergeSort (fun a b => decide (a.top ≤ b.top)) with
  | [] => { insertionIndex := fromIndex, boundaryY := none, moves := false }
  | first :: rest =>
    let others := first :: rest
    let hit := others.find? (fun s => !decide ((s.top + s.bottom) / 2 ≤ pointerY))
    let insertionIndex := match hit with
      | some s => s.index
      | none => (others.length : Int) + 1
    { insertionIndex
      boundaryY := some (match hit with
        | some s => s.top
        | none => (others.getLast (List.cons_ne_nil first rest)).bottom)
      moves := insertionIndex != fromIndex && insertionIndex != fromIndex + 1 }

/-- Unsigned edge-scroll speed `ceil(maxSpeed · t²)`, `t = min 1 (depth / zone)`. -/
def edgeScrollSpeed [Ceil α] (depth zone maxSpeed : α) : α :=
  let t := min 1 (depth / zone)
  Ceil.ceil (maxSpeed * t * t)

/-- `edgeScrollVelocity` of extension/core.js: signed px/frame when the
pointer is inside the top (negative) or bottom (positive) edge zone. -/
def edgeScrollVelocity [Ceil α] (pointerY top bottom zone maxSpeed : α) : α :=
  if pointerY < top + zone then -(edgeScrollSpeed (top + zone - pointerY) zone maxSpeed)
  else if bottom - zone < pointerY then edgeScrollSpeed (pointerY - (bottom - zone)) zone maxSpeed
  else 0

end Geometry

/-- Where `reorderByInsertion` puts the moved item (insertion index in the
original index space, shifted down past the removed slot). -/
def reorderTarget (fromIndex insertionIndex : Int) : Int :=
  if fromIndex < insertionIndex then insertionIndex - 1 else insertionIndex

/-- `reorderByInsertion` of extension/core.js: move `items[fromIndex]` to
`insertionIndex`. Out-of-range indices and no-op moves return `items`. -/
def reorderByInsertion {β : Type} (items : List β) (fromIndex insertionIndex : Int) : List β :=
  if fromIndex < 0 ∨ items.length ≤ fromIndex ∨ insertionIndex < 0 ∨ items.length < insertionIndex then items
  else if reorderTarget fromIndex insertionIndex = fromIndex then items
  else match items[fromIndex.toNat]? with
    | some item => (items.eraseIdx fromIndex.toNat).insertIdx (reorderTarget fromIndex insertionIndex).toNat item
    | none => items

/-- `latestCaptureFrame` of extension/core.js (`frames.at(-1) || null`;
frames are objects, never falsy). -/
def latestCaptureFrame {β : Type} (frames : List β) : Option β := frames.getLast?

/-- `AUTO_DEDUP_HASH_THRESHOLD` of extension/core.js (bits out of 64). -/
def autoDedupHashThreshold : Nat := 6

/-- JavaScript's `\s` (and `String.prototype.trim`) character set:
WhiteSpace and LineTerminator. -/
def isJsSpace (c : Char) : Bool :=
  let n := c.toNat
  (9 ≤ n && n ≤ 13) || n == 32 || n == 0xA0 || n == 0x1680 || (0x2000 ≤ n && n ≤ 0x200A) ||
    n == 0x2028 || n == 0x2029 || n == 0x202F || n == 0x205F || n == 0x3000 || n == 0xFEFF

/-- After the first word: `pending` = a whitespace run was skipped and is
emitted as one `' '` only if another word follows. -/
def collapseSpaces : Bool → List Char → List Char
  | _, [] => []
  | pending, c :: cs =>
    if isJsSpace c then collapseSpaces true cs
    else if pending then ' ' :: c :: collapseSpaces false cs
    else c :: collapseSpaces false cs

/-- `replace(/\s+/g, ' ').trim()` on a character list. -/
def normalizeChars : List Char → List Char
  | [] => []
  | c :: cs => if isJsSpace c then normalizeChars cs else c :: collapseSpaces false cs

/-- `normalizeCaptionText` of extension/core.js for a string argument (the JS
glue maps `null`/`undefined` to `""`). -/
def normalizeCaptionText (text : String) : String := String.ofList (normalizeChars text.toList)

/-- Row `y` of a dHash: one bit per horizontal pixel pair. -/
def dHashRow {α : Type} [LT α] [DecidableRel (α := α) (· < ·)] [OfNat α 0]
    (gray : Array α) (width y : Nat) : List Char :=
  (List.range (width - 1)).map fun x =>
    if gray.getD (y * width + x) 0 < gray.getD (y * width + x + 1) 0 then '1' else '0'

/-- `dHashFromGray` of extension/core.js: `none` (JS `null`) when there are
fewer than `width * height` pixels. -/
def dHashFromGray {α : Type} [LT α] [DecidableRel (α := α) (· < ·)] [OfNat α 0]
    (gray : Array α) (width height : Nat) : Option String :=
  if gray.size < width * height then none
  else some (String.ofList ((List.range height).flatMap (dHashRow gray width)))

/-- Positions where two equal-length character lists differ. -/
def mismatches : List Char → List Char → Nat
  | x :: xs, y :: ys => (if x = y then 0 else 1) + mismatches xs ys
  | _, _ => 0

/-- `hammingDistance` of extension/core.js: `none` (JS `Infinity`) unless both
strings are non-empty and of equal length. -/
def hammingDistance (a b : String) : Option Nat :=
  if a.length = 0 ∨ a.length ≠ b.length then none
  else some (mismatches a.toList b.toList)

/-- `previous`/`next` of `isDuplicateAutoCapture`; `hash = none` is a missing
or non-string hash. -/
structure CaptureSignature where
  captionText : String
  hash : Option String

/-- Caption rule of `isDuplicateAutoCapture`: the captions do not rule out a
duplicate (both normalized captions non-empty and equal, or both empty). -/
def captionsMatch (previous next : String) : Bool :=
  let p := normalizeCaptionText previous
  let n := normalizeCaptionText next
  if p ≠ "" ∧ n ≠ "" then decide (p = n) else decide ((p = "") = (n = ""))

/-- `isDuplicateAutoCapture` of extension/core.js (`none` = falsy argument). -/
def isDuplicateAutoCapture {α : Type} [NatCast α] [LE α] [DecidableRel (α := α) (· ≤ ·)]
    (previous next : Option CaptureSignature) (threshold : α) : Bool :=
  match previous, next with
  | some p, some n =>
    captionsMatch p.captionText n.captionText &&
      match p.hash, n.hash with
      | some a, some b =>
        match hammingDistance a b with
        | some d => decide ((d : α) ≤ threshold)
        | none => false
      | _, _ => false
  | _, _ => false

end LineStack
