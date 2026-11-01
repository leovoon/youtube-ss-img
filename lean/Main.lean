/-
The Lasm browser program behind extension/lean-core.js. `main` runs once
when the loader mounts it, publishes the pure LineStack functions as
synchronous JavaScript functions on the mount element (`element.lineStack`),
and returns. Every function body is in LineStack/ (pure, proved); this file
only converts arguments and results (trusted, see TRUSTED.md). `max`/`min`
at `Float` are JavaScript's `Math.max`/`Math.min` (LineStack/JsFloat.lean).
-/
import Lasm.JS
import LineStack.Core
import LineStack.Engine
import LineStack.JsFloat
open Lasm.JS
open scoped LineStack.JsFloat

/-- The element the loader mounted this instance on (lasm:app, per instance). -/
@[js "lasm:app" "root"] opaque appRoot : IO Value

instance : NatCast Float := ⟨Nat.toFloat⟩

/-- `String(x ?? '')` for strings, booleans, `null` and `undefined` (other
values, which callers do not pass, read as `""`). -/
private def captionString : Data → String
  | .string s => s
  | .bool b => if b then "true" else "false"
  | _ => ""

private def arg (args : Array Data) (i : Nat) : Data := args[i]?.getD .undefined

/-- JavaScript truthiness. -/
private def truthy : Data → Bool
  | .undefined | .null => false
  | .bool b => b
  | .number n => !(n == 0 || n.isNaN)
  | .string s => !s.isEmpty
  | .bigint i => i != 0
  | _ => true

/-- `Number(x)` for the values callers pass (numbers, booleans, `null`);
anything else is `NaN`. -/
private def number : Data → Float
  | .number n => n
  | .null => 0
  | .bool b => if b then 1 else 0
  | _ => 0.0 / 0.0

/-- An integral JS number (array indices); anything else is an error. -/
private def integer (context : String) (d : Data) : IO Int :=
  decodeAs Int context d

/-- `o[key]` for plain objects (copied as data) and other objects (held as
references, e.g. a `DOMRect`). -/
private def field (d : Data) (key : String) : IO Data :=
  match d with
  | .ref v _ => v.get key Data
  | _ => pure (d.field key)

private def numberField (d : Data) (key : String) : IO Float := return number (← field d key)

private def list : Data → List Data
  | .array xs => xs.toList
  | _ => []

private def videoCandidate (d : Data) : IO (LineStack.VideoCandidate Float) := do
  let ratio ← field d "visibleRatio"
  return {
    visible := truthy (← field d "visible")
    visibleRatio := match ratio with
      | .undefined | .null => none
      | r => some (number r)
    playing := truthy (← field d "playing")
    centerDistance := ← numberField d "centerDistance" }

private def stripSlot (d : Data) : IO (LineStack.StripSlot Float) := do
  return {
    index := ← integer "slot.index" (← field d "index")
    top := ← numberField d "top"
    bottom := ← numberField d "bottom" }

/-- `previous`/`next` of `isDuplicateAutoCapture`: falsy is `none`. -/
private def captureSignature (d : Data) : IO (Option LineStack.CaptureSignature) := do
  if !truthy d then return none
  let captionText := captionString (← field d "captionText")
  let hash := match ← field d "hash" with
    | .string s => some s
    | _ => none
  return some { captionText, hash }

private def gray? : Data → Option (Array Float)
  | .bytes b => some (b.toList.toArray.map (·.toNat.toFloat))
  | .array xs => some (xs.map number)
  | _ => none

private def dimension (context : String) (default : Nat) : Data → IO Nat
  | .undefined => pure default
  | d => decodeAs Nat context d

/-- `clamp` arguments: numbers, anything else `0` (`clampNum` itself maps
non-finite values to 0 before clamping). -/
private def clampArg : Data → Float
  | .number n => n
  | _ => 0

private def infinity : Float := 1.0 / 0.0

/-- A `typeof x === 'number'` value: `some x`, else `none`. -/
private def numberOpt : Data → Option Float
  | .number n => some n
  | _ => none

/-- `x || default`: `none` for a falsy `x`, else `Number(x)`. -/
private def truthyNumber (d : Data) : Option Float :=
  if truthy d then some (number d) else none

/-- `clampNum`'s guard: finite numbers as is, anything else `0`. -/
private def finiteOrZero : Data → Float
  | .number n => if n.isFinite then n else 0
  | _ => 0

/-- `{ x, y, w, h }` of extension/reference/engine-math.js. -/
private def rectData (r : LineStack.Rect Float) : Data :=
  obj [("x", toJS r.left), ("y", toJS r.top), ("w", toJS r.width), ("h", toJS r.height)]

/-- `view` of `coverRect` (`view?.zoom || 1`, `view?.offsetX ?? 0`, …). -/
private def coverView (view : Data) : LineStack.View Float :=
  { zoom := truthyNumber (view.field "zoom")
    offsetX := finiteOrZero (view.field "offsetX")
    offsetY := finiteOrZero (view.field "offsetY") }

/-- `block` of a collage item (`m.block?.colSpan || 1`, …). -/
private def collageBlock (block : Data) : LineStack.Block Float :=
  { colSpan := truthyNumber (block.field "colSpan")
    heightScale := truthyNumber (block.field "heightScale") }

private def collageItem (d : Data) : IO (LineStack.CollageItem Float) := do
  return { natW := ← numberField d "natW", natH := ← numberField d "natH",
           block := collageBlock (← field d "block") }

/-- The collage config: `Math.max(1, c.columns)` must be an integer (the
grid's `i % cols` and masonry's `new Array(cols)` assume one). -/
private def collageConfig (c : Data) : IO (LineStack.CollageConfig Float) := do
  let kind : LineStack.CollageKind := match ← field c "layout" with
    | .string "masonry" => .masonry
    | .string "strip" => .strip
    | _ => .grid
  let cols := max (1 : Float) (number (← field c "columns"))
  return { kind, columns := ← decodeAs Nat "columns" (.number cols),
           cellAspect := ← numberField c "cellAspect",
           outputWidth := ← numberField c "outputWidth", gap := ← numberField c "gap" }

def main : IO Unit := do
  -- clamp(v, min, max), the argument order of engine.js's clampNum.
  let clamp ← Function.ofSyncFn fun args =>
    return toJS (LineStack.clamp (clampArg (arg args 1)) (clampArg (arg args 2)) (clampArg (arg args 0)))
  let chooseActiveVideoIndex ← Function.ofSyncFn fun args => do
    let candidates ← (list (arg args 0)).mapM videoCandidate
    return toJS (LineStack.chooseActiveVideoIndex candidates)
  let insertionIndexForPoint ← Function.ofSyncFn fun args => do
    let rect := arg args 1
    let r : LineStack.Rect Float := {
      left := ← numberField rect "left", top := ← numberField rect "top",
      width := ← numberField rect "width", height := ← numberField rect "height" }
    return toJS (LineStack.insertionIndexForPoint (number (arg args 0)) r (number (arg args 2)) (number (arg args 3)))
  let stripDropTarget ← Function.ofSyncFn fun args => do
    let slots ← (list (arg args 0)).mapM stripSlot
    let drop := LineStack.stripDropTarget slots (← integer "fromIndex" (arg args 1)) (number (arg args 2))
    return obj [("insertionIndex", toJS drop.insertionIndex), ("boundaryY", toJS drop.boundaryY),
      ("moves", toJS drop.moves)]
  let edgeScrollVelocity ← Function.ofSyncFn fun args =>
    return toJS (LineStack.edgeScrollVelocity (number (arg args 0)) (number (arg args 1))
      (number (arg args 2)) (number (arg args 3)) (number (arg args 4)))
  -- Reorders the indices 0..length-1 (lean-core.js maps them back to the
  -- caller's items, keeping object identity); `null` = `items` unchanged.
  let reorderIndices ← Function.ofSyncFn fun args => do
    let order := List.range (← decodeAs Nat "length" (arg args 0))
    let next := LineStack.reorderByInsertion order (← integer "fromIndex" (arg args 1))
      (← integer "insertionIndex" (arg args 2))
    return if next == order then .null else toJS next
  -- Index of the latest frame (lean-core.js reads `frames[index] || null`).
  let latestCaptureIndex ← Function.ofSyncFn fun args => do
    return toJS (LineStack.latestCaptureFrame (List.range (← decodeAs Nat "length" (arg args 0))))
  let normalizeCaptionText ← Function.ofSyncFn fun args =>
    return toJS (LineStack.normalizeCaptionText (captionString (arg args 0)))
  let dHashFromGray ← Function.ofSyncFn fun args => do
    let width ← dimension "width" 9 (arg args 1)
    let height ← dimension "height" 8 (arg args 2)
    match gray? (arg args 0) with
    | some gray => return toJS (LineStack.dHashFromGray gray width height)
    | none =>
      if truthy (arg args 0) then throw (IO.userError "dHashFromGray: expected an array or Uint8Array")
      return .null
  let hammingDistance ← Function.ofSyncFn fun args =>
    return match arg args 0, arg args 1 with
      | .string a, .string b =>
        match LineStack.hammingDistance a b with
        | some d => toJS d
        | none => toJS infinity
      | _, _ => toJS infinity
  -- isDuplicateAutoCapture(previous, next, threshold = AUTO_DEDUP_HASH_THRESHOLD)
  let isDuplicateAutoCapture ← Function.ofSyncFn fun args => do
    let threshold : Float := match arg args 2 with
      | .undefined => LineStack.autoDedupHashThreshold.toFloat
      | d => number d
    return toJS (LineStack.isDuplicateAutoCapture (← captureSignature (arg args 0))
      (← captureSignature (arg args 1)) threshold)
  let maxPageHeight ← Function.ofSyncFn fun args =>
    return toJS (LineStack.maxPageHeight (number (arg args 0)))
  -- Pages of the indices 0..n-1 of `heights` (lean-core.js maps them back to
  -- the caller's items): [{ indices, height }].
  let paginatePages ← Function.ofSyncFn fun args => do
    let heights := (list (arg args 0)).toArray.map number
    let pages := LineStack.paginate (fun i => heights[i]?.getD 0) (List.range heights.size) (number (arg args 1))
    return .array (pages.toArray.map fun p => obj [("indices", toJS p.items), ("height", toJS p.height)])
  let lineStackCrop ← Function.ofSyncFn fun args => do
    let image := arg args 0
    let input : LineStack.CropInput Float := {
      cropTop := numberOpt (← field image "cropTop"), cropBottom := numberOpt (← field image "cropBottom"),
      cropRatio := numberOpt (← field image "cropRatio") }
    let crop := LineStack.lineStackCrop input (number (arg args 1))
    return obj [("cropTop", toJS crop.cropTop), ("cropBottom", toJS crop.cropBottom),
      ("keptRatio", toJS crop.keptRatio)]
  let lineStackItemHeight ← Function.ofSyncFn fun args =>
    return toJS (LineStack.lineStackItemHeight (number (arg args 0)) (number (arg args 1))
      (truthy (arg args 2)) (number (arg args 3)) (number (arg args 4)))
  let clampNum ← Function.ofSyncFn fun args =>
    return toJS (LineStack.clamp (number (arg args 1)) (number (arg args 2)) (finiteOrZero (arg args 0)))
  let coverRect ← Function.ofSyncFn fun args => do
    let cell : LineStack.Rect Float := {
      left := number (arg args 2), top := number (arg args 3),
      width := number (arg args 4), height := number (arg args 5) }
    return rectData (LineStack.coverRect (number (arg args 0)) (number (arg args 1)) cell (coverView (arg args 6)))
  let collageLayout ← Function.ofSyncFn fun args => do
    let items ← (list (arg args 0)).mapM collageItem
    let layout := LineStack.collageLayout (← collageConfig (arg args 1)) items
    return obj [("cells", .array (layout.cells.toArray.map rectData)), ("height", toJS layout.height)]
  (← appRoot).set "lineStack" (obj [
    ("maxPageHeight", toJS maxPageHeight),
    ("paginatePages", toJS paginatePages),
    ("lineStackCrop", toJS lineStackCrop),
    ("lineStackItemHeight", toJS lineStackItemHeight),
    ("clampNum", toJS clampNum),
    ("coverRect", toJS coverRect),
    ("collageLayout", toJS collageLayout),
    ("clamp", toJS clamp),
    ("chooseActiveVideoIndex", toJS chooseActiveVideoIndex),
    ("insertionIndexForPoint", toJS insertionIndexForPoint),
    ("stripDropTarget", toJS stripDropTarget),
    ("edgeScrollVelocity", toJS edgeScrollVelocity),
    ("reorderIndices", toJS reorderIndices),
    ("latestCaptureIndex", toJS latestCaptureIndex),
    ("AUTO_DEDUP_HASH_THRESHOLD", toJS LineStack.autoDedupHashThreshold),
    ("normalizeCaptionText", toJS normalizeCaptionText),
    ("dHashFromGray", toJS dHashFromGray),
    ("hammingDistance", toJS hammingDistance),
    ("isDuplicateAutoCapture", toJS isDuplicateAutoCapture)])
