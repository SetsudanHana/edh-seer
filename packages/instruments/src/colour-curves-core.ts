/** The arithmetic of `colour-curves-check.ts`, apart from Mongo so a test can reach it (#1949). */
import type { ColourCurves } from "@edh-seer/matcher/colour-curves";

/** What the check reads of a frozen `deckMath.colors[]` row. */
export interface FrozenColour { color: string; supplied: number; worst?: { turn: number; available: number; fixedBy?: readonly string[] } }

export interface Disagreement { check: "supplied" | "worst-unfixed" | "worst-fixed"; colour: string; turn?: number; curves: number; frozen: number }
/** A turn where S(t), which counts each source from its first online turn, sits above the frozen `available` because a source online on an earlier turn is not online on that one (owner 2026-12-05): not a disagreement. */
export interface Lifted { colour: string; turn: number; curves: number; frozen: number }
export interface Violation { check: "online-decreasing" | "online-above-supplied" | "p-decreasing-in-turn" | "p-increasing-in-k"; colour: string; turn?: number; detail: string }
export interface FrozenResult {
  disagreements: Disagreement[]; lifted: Lifted[];
  ran: { supplied: number; unfixed: number; fixed: number; lifted: number };
  skipped: { missingColour: number; beyondTurn15: number };
}

/** What the check reads of the frozen `deckMath.gold` row (the worst gold group the old report shows). */
export interface FrozenGold { colours: readonly string[]; pips: readonly number[]; turn: number; pJoint: number; pEach: number }
export interface GoldDisagreement { check: "missing-group" | "old-recompute-pJoint" | "old-recompute-pEach" | "dropped-other" | "added-other" | "module-sets" | "module-sets-pEach"; key: string; curves?: number; frozen?: number; detail?: string }
/** One colour's source sets at the due turn, old rule against the module's, differenced per card. `dropped`: in the old set, not the module's. `added`: in the module's, not the old. */
export interface GoldSourceDiff {
  colour: string;
  dropped: { name: string; ignoresGate: boolean }[];
  added: { name: string; lifted: boolean }[];
}
export interface GoldParityInput {
  frozen: FrozenGold;
  /** The old block's numbers recomputed from the old rule's source sets (ungated `sourceOnline` at the due turn), its own `pEach` and the joint table's `pJoint`. */
  oldRecomputed: { pJoint: number; pEach: number };
  diffs: GoldSourceDiff[];
  /** The module's group for the frozen row's key, and `pJoint` recomputed from the module-side sets the diffs were taken against. */
  module?: { pJoint: number; pEach: number };
  moduleSetsPJoint: number;
  /** `pEach` from the same module-side sets, computed independently of the module (the full class table through `pCanPayByTurn`, the other
   *  colours' pips at 0): it catches an each-alone built against the wrong colour's pips or a wrong pool count in `pCanPayByTurnEach`. */
  moduleSetsPEach: number;
}
export interface GoldResult {
  ran: boolean;
  disagreements: GoldDisagreement[];
  /** The old gold block counts a gated source (`hasGatedColourLine`, not a fetch) the audit's own rows do not. */
  ignoresGates: boolean;
  /** The module counts a source online on an earlier turn that is offline on the due turn (owner 2026-12-05, per source). */
  lifted: boolean;
  dropped: string[]; added: string[];
}

const EPS = 1e-9;
/** FROZEN GOLD PARITY. (1) The old block recomputed from the old rule's sets must equal the frozen row within 1e-9, else the instrument's reading of the old rule is wrong and it says so.
 *  (2) The difference between the old sets and the module's is classified PER CARD: a dropped card that is a gated, non-fetch source is "the old gold block ignores gates"; an added card offline
 *  on the due turn and online earlier is "lifted"; anything else is a disagreement. (3) The module's group exists and its `pJoint` is the one its own sets give. */
export function compareGold(input: GoldParityInput | undefined): GoldResult {
  const r: GoldResult = { ran: false, disagreements: [], ignoresGates: false, lifted: false, dropped: [], added: [] };
  if (!input) return r;
  r.ran = true;
  const { frozen, oldRecomputed: o } = input;
  const key = `${frozen.colours.map((c, i) => c + frozen.pips[i]).join("")}:${frozen.turn}`;
  if (Math.abs(o.pJoint - frozen.pJoint) > EPS) r.disagreements.push({ check: "old-recompute-pJoint", key, curves: o.pJoint, frozen: frozen.pJoint });
  if (Math.abs(o.pEach - frozen.pEach) > EPS) r.disagreements.push({ check: "old-recompute-pEach", key, curves: o.pEach, frozen: frozen.pEach });
  for (const d of input.diffs) {
    for (const x of d.dropped) {
      if (x.ignoresGate) { r.ignoresGates = true; r.dropped.push(`${d.colour} ${x.name}`); }
      else r.disagreements.push({ check: "dropped-other", key, detail: `${d.colour} ${x.name}` });
    }
    for (const x of d.added) {
      if (x.lifted) { r.lifted = true; r.added.push(`${d.colour} ${x.name}`); }
      else r.disagreements.push({ check: "added-other", key, detail: `${d.colour} ${x.name}` });
    }
  }
  if (!input.module) r.disagreements.push({ check: "missing-group", key, frozen: frozen.pJoint });
  else {
    if (Math.abs(input.module.pJoint - input.moduleSetsPJoint) > EPS) r.disagreements.push({ check: "module-sets", key, curves: input.module.pJoint, frozen: input.moduleSetsPJoint });
    if (Math.abs(input.module.pEach - input.moduleSetsPEach) > EPS) r.disagreements.push({ check: "module-sets-pEach", key, curves: input.module.pEach, frozen: input.moduleSetsPEach });
  }
  return r;
}

/** The shape falsifiers of the fixer and gold facts: P(seen) 0 before the fixer is out and non-decreasing; the conditional series at least S(t) and at most the any-mana cap;
 *  the conditional series at most the cap; P(all together) at most P(each alone) (the same class table and keep rule, owner 2026-12-05). */
export function fixerGoldViolations(curves: ColourCurves): { check: string; detail: string }[] {
  const v: { check: string; detail: string }[] = [];
  for (const f of curves.fixers) {
    f.pSeen.forEach((p, i) => {
      if (f.outTurn === null || i + 1 < f.outTurn) { if (p !== 0) v.push({ check: "pSeen-before-out", detail: `${f.name} turn ${i + 1}: ${p}` }); }
      if (i > 0 && p < f.pSeen[i - 1]! - EPS) v.push({ check: "pSeen-decreasing", detail: `${f.name} turn ${i + 1}` });
    });
  }
  for (const c of curves.conditional) {
    const s = curves.colours.find((x) => x.colour === c.colour)!.online;
    c.online.forEach((n, i) => {
      if (n < s[i]!) v.push({ check: "conditional-below-S", detail: `${c.colour} turn ${i + 1}: ${n} < ${s[i]}` });
      if (n > Math.max(s[i]!, curves.anyManaOnline[i]!)) v.push({ check: "conditional-above-cap", detail: `${c.colour} turn ${i + 1}: ${n}` });
    });
  }
  for (const g of curves.gold) if (g.pJoint > g.pEach + EPS) v.push({ check: "joint-above-each", detail: `${g.colours.join("")}:${g.turn} ${g.pJoint} > ${g.pEach}` });
  return v;
}

export function median(xs: readonly number[]): number {
  if (xs.length === 0) return 0;
  const s = [...xs].sort((a, b) => a - b), m = s.length >> 1;
  return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
}

/** The frozen consistency check: `supplied` equals; a `worst` without `fixedBy` has S(worst.turn) equal to `worst.available`; with it, S(worst.turn) at most `worst.available`.
 *  Where S differs only because a source online on an earlier turn lifted that turn (the clock's own count there equals `available`, or is within it when fixed), it is `lifted`. */
export function compareToFrozen(curves: ColourCurves, frozen: readonly FrozenColour[]): FrozenResult {
  const r: FrozenResult = { disagreements: [], lifted: [], ran: { supplied: 0, unfixed: 0, fixed: 0, lifted: 0 }, skipped: { missingColour: 0, beyondTurn15: 0 } };
  for (const f of frozen) {
    const c = curves.colours.find((x) => x.colour === f.color);
    if (!c) { r.skipped.missingColour++; continue; }
    r.ran.supplied++;
    if (c.supplied !== f.supplied) r.disagreements.push({ check: "supplied", colour: f.color, curves: c.supplied, frozen: f.supplied });
    if (!f.worst) continue;
    const s = c.online[f.worst.turn - 1], raw = c.rawOnline[f.worst.turn - 1];
    if (s === undefined || raw === undefined) { r.skipped.beyondTurn15++; continue; }
    const fixed = !!f.worst.fixedBy?.length;
    const agrees = fixed ? s <= f.worst.available : s === f.worst.available;
    if (agrees) { r.ran[fixed ? "fixed" : "unfixed"]++; continue; }
    if (s > raw && (fixed ? raw <= f.worst.available : raw === f.worst.available)) {
      r.lifted.push({ colour: f.color, turn: f.worst.turn, curves: s, frozen: f.worst.available });
      r.ran.lifted++;
      continue;
    }
    r.ran[fixed ? "fixed" : "unfixed"]++;
    r.disagreements.push({ check: fixed ? "worst-fixed" : "worst-unfixed", colour: f.color, turn: f.worst.turn, curves: s, frozen: f.worst.available });
  }
  return r;
}

/** The shape falsifiers on one deck: S non-decreasing and at most `supplied`; P non-decreasing in turn and non-increasing in k.
 *  `lowAboveHigh` is a COUNT, not a violation: the no-mulligan end above the mulligan end is not an invariant (the keep band {2,3,4} read against one colour's sources
 *  mulligans hands holding five or more of them, so it happens from about S >= 57 of 99). */
export function shapeViolations(curves: ColourCurves): { violations: Violation[]; lowAboveHigh: number } {
  const violations: Violation[] = [];
  let lowAboveHigh = 0;
  for (const c of curves.colours) {
    c.online.forEach((n, i) => {
      if (i > 0 && n < c.online[i - 1]!) violations.push({ check: "online-decreasing", colour: c.colour, turn: i + 1, detail: `${c.online[i - 1]} -> ${n}` });
    });
    if (c.online[c.online.length - 1]! > c.supplied) violations.push({ check: "online-above-supplied", colour: c.colour, detail: `${c.online[c.online.length - 1]} > ${c.supplied}` });
    for (const [j, a] of c.atLeast.entries()) {
      for (const end of ["noMulligan", "mulligan"] as const) {
        const ps = a[end];
        if (!ps) continue;
        ps.forEach((p, i) => {
          if (i > 0 && p < ps[i - 1]! - EPS) violations.push({ check: "p-decreasing-in-turn", colour: c.colour, turn: i + 1, detail: `k=${a.k} ${end} ${ps[i - 1]} -> ${p}` });
          const prev = c.atLeast[j - 1]?.[end];
          if (prev && p > prev[i]! + EPS) violations.push({ check: "p-increasing-in-k", colour: c.colour, turn: i + 1, detail: `${end} k=${a.k} ${p} > k=${c.atLeast[j - 1]!.k}` });
        });
      }
      a.noMulligan.forEach((p, i) => { if (a.mulligan && p > a.mulligan[i]! + EPS) lowAboveHigh++; });
    }
  }
  return { violations, lowAboveHigh };
}
