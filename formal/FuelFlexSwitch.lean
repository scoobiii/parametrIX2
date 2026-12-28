/-
  ParametrIX2 — Formal Safety Invariants for Fuel-Flex Injector Switching
  Status: Core Lean 4 (no Mathlib, zero `sorry`).
  Scope: CONCEPTUAL_STUDY_NOT_CERTIFIED — proves discrete state-transition invariants
  using basis points (0..10000 = 0%..100%) to guarantee exact arithmetic.
  Verification command (Debian with elan/lean4 installed):
    lean formal/FuelFlexSwitch.lean
-/

namespace ParametrixFuelFlex

inductive LiquidState where
  | none
  | activeEthanol
  | activeBiodiesel
  | purging (remainingSec : Nat)
  deriving DecidableEq, Repr

/-- Thermal mix represented in basis points (sum must equal 10000 = 100.00%). -/
structure ThermalMixBps where
  gn : Nat
  ethanol : Nat
  biodiesel : Nat
  h2 : Nat
  deriving DecidableEq, Repr

def mixSum (m : ThermalMixBps) : Nat :=
  m.gn + m.ethanol + m.biodiesel + m.h2

def validLiquidMix (ls : LiquidState) (m : ThermalMixBps) : Prop :=
  ¬ (m.ethanol > 0 ∧ m.biodiesel > 0) ∧
  (match ls with
   | LiquidState.activeEthanol => m.biodiesel = 0
   | LiquidState.activeBiodiesel => m.ethanol = 0
   | LiquidState.purging _ => m.ethanol = 0 ∧ m.biodiesel = 0
   | LiquidState.none => True)

structure SwitchState where
  mix : ThermalMixBps
  liquid : LiquidState
  activeSec : Nat
  deriving DecidableEq, Repr

def SafeState (s : SwitchState) (maxH2Bps : Nat) : Prop :=
  mixSum s.mix = 10000 ∧
  s.mix.h2 ≤ maxH2Bps ∧
  validLiquidMix s.liquid s.mix

/-- Absolute difference between two Nat values. -/
def absDiff (a b : Nat) : Nat :=
  if a ≥ b then a - b else b - a

def rampOk (prev next : ThermalMixBps) (rGn rEt rBio rH2 : Nat) : Prop :=
  absDiff prev.gn next.gn ≤ rGn ∧
  absDiff prev.ethanol next.ethanol ≤ rEt ∧
  absDiff prev.biodiesel next.biodiesel ≤ rBio ∧
  absDiff prev.h2 next.h2 ≤ rH2

def purgeTransitionOk (prevLs nextLs : LiquidState) (nextMix : ThermalMixBps) : Prop :=
  (match prevLs, nextLs with
   | LiquidState.activeEthanol, LiquidState.activeBiodiesel => False
   | LiquidState.activeBiodiesel, LiquidState.activeEthanol => False
   | _, _ => True) ∧
  validLiquidMix nextLs nextMix

/-- Guarded transition accepted only when every safety invariant holds. -/
def ValidStep
    (prev next : SwitchState)
    (maxH2Bps rGn rEt rBio rH2 minDwell : Nat)
    (emergency : Bool) : Prop :=
  mixSum next.mix = 10000 ∧
  next.mix.h2 ≤ maxH2Bps ∧
  rampOk prev.mix next.mix rGn rEt rBio rH2 ∧
  purgeTransitionOk prev.liquid next.liquid next.mix ∧
  (emergency = true ∨ prev.mix = next.mix ∨ prev.activeSec ≥ minDwell)

/-- Theorem 1: Every accepted transition preserves SafeState. -/
theorem validStep_preserves_safeState
    {prev next : SwitchState}
    {maxH2Bps rGn rEt rBio rH2 minDwell : Nat}
    {emergency : Bool}
    (hStep : ValidStep prev next maxH2Bps rGn rEt rBio rH2 minDwell emergency) :
    SafeState next maxH2Bps := by
  rcases hStep with ⟨hSum, hH2, _hRamp, hPurge, _hDwell⟩
  exact ⟨hSum, hH2, hPurge.2⟩

/-- Theorem 2: Direct Ethanol -> Biodiesel switch without purging is impossible. -/
theorem no_direct_ethanol_to_biodiesel
    {prev next : SwitchState}
    {maxH2Bps rGn rEt rBio rH2 minDwell : Nat}
    {emergency : Bool}
    (hPrev : prev.liquid = LiquidState.activeEthanol)
    (hStep : ValidStep prev next maxH2Bps rGn rEt rBio rH2 minDwell emergency) :
    next.liquid ≠ LiquidState.activeBiodiesel := by
  intro hNext
  rcases hStep with ⟨_, _, _, hPurge, _⟩
  have hForbidden := hPurge.1
  simp [hPrev, hNext] at hForbidden

/-- Theorem 3: Direct Biodiesel -> Ethanol switch without purging is impossible. -/
theorem no_direct_biodiesel_to_ethanol
    {prev next : SwitchState}
    {maxH2Bps rGn rEt rBio rH2 minDwell : Nat}
    {emergency : Bool}
    (hPrev : prev.liquid = LiquidState.activeBiodiesel)
    (hStep : ValidStep prev next maxH2Bps rGn rEt rBio rH2 minDwell emergency) :
    next.liquid ≠ LiquidState.activeEthanol := by
  intro hNext
  rcases hStep with ⟨_, _, _, hPurge, _⟩
  have hForbidden := hPurge.1
  simp [hPrev, hNext] at hForbidden

/-- Theorem 4: During any non-emergency step before minDwell, mix cannot change. -/
theorem dwell_prevents_chattering
    {prev next : SwitchState}
    {maxH2Bps rGn rEt rBio rH2 minDwell : Nat}
    (hNoEmerg : prev.activeSec < minDwell)
    (hStep : ValidStep prev next maxH2Bps rGn rEt rBio rH2 minDwell false) :
    prev.mix = next.mix := by
  rcases hStep with ⟨_, _, _, _, hDwell⟩
  rcases hDwell with hE | hEq | hGe
  · cases hE
  · exact hEq
  · omega

end ParametrixFuelFlex
