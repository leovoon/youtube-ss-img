import LineStack.Engine

/-! JavaScript number semantics at `Float` for the runtime (Main.lean). Lean's
default `max`/`min` on `Float` are `if x ≤ y then y else x`, which differ from
`Math.max`/`Math.min` on `NaN` and on `±0`; `Float.round` rounds halves away
from zero, `Math.round` toward `+∞`. These definitions follow ECMA-262 and
are tested against JavaScript (lean/test/engine-differential.test.mjs), not
proved (TRUSTED.md). -/

namespace LineStack.JsFloat

def nan : Float := 0.0 / 0.0
def infinity : Float := 1.0 / 0.0

/-- The sign bit (distinguishes `-0` from `0`). -/
def signBit (x : Float) : Bool := x.toBits >>> 63 == 1

/-- `Math.max(a, b)`. -/
def jsMax (a b : Float) : Float :=
  if a.isNaN || b.isNaN then nan
  else if a < b then b
  else if b < a then a
  else if signBit a then b else a

/-- `Math.min(a, b)`. -/
def jsMin (a b : Float) : Float :=
  if a.isNaN || b.isNaN then nan
  else if a < b then a
  else if b < a then b
  else if signBit a then a else b

/-- `Math.round(x)`: `floor x`, plus one when the fraction is at least 1/2
(`x - floor x` is exact for doubles); `-0` for `x ∈ [-0.5, -0]`. -/
def jsRound (x : Float) : Float :=
  let r := x.floor
  let y := if x - r ≥ 0.5 then r + 1 else r
  if y == 0 && (x < 0 || signBit x) then -0.0 else y

/-- `Math.max`/`Math.min` for the generic LineStack functions at `Float`
(`open scoped LineStack.JsFloat`). -/
scoped instance (priority := high) : Max Float := ⟨jsMax⟩
scoped instance (priority := high) : Min Float := ⟨jsMin⟩

end LineStack.JsFloat

namespace LineStack

instance : Round Float := ⟨JsFloat.jsRound⟩
instance : JsInfinity Float := ⟨fun x => x < JsFloat.infinity, fun o => o.getD JsFloat.infinity⟩

end LineStack
