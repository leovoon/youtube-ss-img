import LineStack.Core

namespace LineStack.Proofs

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

theorem mismatches_self (l : List Char) : mismatches l l = 0 := by
  induction l with
  | nil => rfl
  | cons x xs ih => simp [mismatches, ih]

/-- A non-empty string is at distance 0 from itself. -/
theorem hammingDistance_self (a : String) (h : a.length ≠ 0) :
    hammingDistance a a = some 0 := by
  simp [hammingDistance, h, mismatches_self]

end LineStack.Proofs
