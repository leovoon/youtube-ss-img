/-
The Lasm browser program behind extension/lean-core.js. `main` runs once
when the loader mounts it, publishes the pure LineStack functions as
synchronous JavaScript functions on the mount element (`element.lineStack`),
and returns. Every function body is in LineStack/ (pure, proved); this file
only converts arguments.
-/
import Lasm.JS
import LineStack.Core
open Lasm.JS

/-- The element the loader mounted this instance on (lasm:app, per instance). -/
@[js "lasm:app" "root"] opaque appRoot : IO Value

private def number (args : Array Data) (i : Nat) : Float :=
  match args[i]? with
  | some (.number n) => n
  | _ => 0

private def string? (args : Array Data) (i : Nat) : Option String :=
  match args[i]? with
  | some (.string s) => some s
  | _ => none

def main : IO Unit := do
  -- clamp(v, min, max), the argument order of engine.js's clampNum.
  let clamp ← Function.ofSyncFn fun args =>
    return toJS (LineStack.clamp (number args 1) (number args 2) (number args 0))
  let hammingDistance ← Function.ofSyncFn fun args =>
    return match string? args 0, string? args 1 with
      | some a, some b =>
        match LineStack.hammingDistance a b with
        | some d => toJS d
        | none => toJS (1.0 / 0.0 : Float)
      | _, _ => toJS (1.0 / 0.0 : Float)
  (← appRoot).set "lineStack"
    (obj [("clamp", toJS clamp), ("hammingDistance", toJS hammingDistance)])
