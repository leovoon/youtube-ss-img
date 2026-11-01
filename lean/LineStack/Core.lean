/-! Pure logic shared with the extension (no JavaScript, no Lasm.JS).

Numeric functions are written once over the ordered-arithmetic operations
they need, proved at `Int` (LineStack/Proofs), and instantiated at `Float`
by Main.lean for the JavaScript runtime (see TRUSTED.md for that gap). -/

namespace LineStack

/-- `clampNum` of extension/engine.js: `min hi (max lo v)`. The JS caller
maps non-finite `v` to 0 before calling. -/
def clamp {α : Type} [Min α] [Max α] (lo hi v : α) : α :=
  min hi (max lo v)

/-- Positions where two equal-length character lists differ. -/
def mismatches : List Char → List Char → Nat
  | x :: xs, y :: ys => (if x = y then 0 else 1) + mismatches xs ys
  | _, _ => 0

/-- `hammingDistance` of extension/core.js: `none` (JS `Infinity`) unless both
strings are non-empty and of equal length. -/
def hammingDistance (a b : String) : Option Nat :=
  if a.length = 0 ∨ a.length ≠ b.length then none
  else some (mismatches a.toList b.toList)

end LineStack
