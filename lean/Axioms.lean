/-
Run by `npm run proofs` after `lake build`: fails unless every theorem in a
`LineStack.Proofs.*` module depends only on Lean's standard axioms (propext,
Classical.choice, Quot.sound) — so no `sorry` (`sorryAx`) — and no LineStack
module declares an axiom of its own.
-/
import Lean
import LineStack
open Lean Elab Command

#eval show CommandElabM Unit from do
  let env ← getEnv
  let standard := [``propext, ``Classical.choice, ``Quot.sound]
  let mut theorems := 0
  let mut failures : Array String := #[]
  for (name, info) in env.constants.toList do
    let some idx := env.getModuleIdxFor? name | continue
    let moduleName := env.header.moduleNames[idx.toNat]!
    unless (`LineStack).isPrefixOf moduleName do continue
    if info matches .axiomInfo _ then
      failures := failures.push s!"{name}: an axiom declared in {moduleName}"
    unless (`LineStack.Proofs).isPrefixOf name && info matches .thmInfo _ do continue
    if name.isInternal then continue
    theorems := theorems + 1
    let axioms ← liftCoreM (collectAxioms name)
    let extra := axioms.filter (!standard.contains ·)
    if extra.isEmpty then logInfo m!"ok {name}: {axioms.toList}"
    else failures := failures.push s!"{name} uses {extra.toList}"
  if theorems == 0 then throwError "no theorems found in LineStack.Proofs"
  unless failures.isEmpty do throwError "axiom check failed:\n{"\n".intercalate failures.toList}"
  logInfo m!"{theorems} theorems use only standard axioms"
