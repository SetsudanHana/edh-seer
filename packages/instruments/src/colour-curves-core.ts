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
export interface GoldDisagreement { check: "missing-group" | "pJoint" | "pEach"; key: string; curves?: number; frozen: number }
/** A frozen gold row whose numbers differ only because a colour's S(t) at the due turn sits above the clock's own count there (a source online on an earlier turn, owner 2026-12-05). */
export interface GoldLifted { key: string; colours: string[]; curvesPJoint: number; frozenPJoint: number; curvesPEach: number; frozenPEach: number }
export interface GoldResult { ran: boolean; disagreements: GoldDisagreement[]; lifted: GoldLifted[] }

const EPS = 1e-9;
/** The frozen gold consistency: the same group (colours, pips, due turn) here has the same `pJoint` and `pEach` within 1e-9, or is `lifted` when a colour's S(due turn) exceeds the clock's own count. */
export function compareGold(curves: ColourCurves, frozen: FrozenGold | undefined): GoldResult {
  const r: GoldResult = { ran: false, disagreements: [], lifted: [] };
  if (!frozen) return r;
  r.ran = true;
  const key = `${frozen.colours.map((c, i) => c + frozen.pips[i]).join("")}:${frozen.turn}`;
  const g = curves.gold.find((x) => `${x.colours.map((c, i) => c + x.pips[i]).join("")}:${x.turn}` === key);
  if (!g) { r.disagreements.push({ check: "missing-group", key, frozen: frozen.pJoint }); return r; }
  if (Math.abs(g.pJoint - frozen.pJoint) <= EPS && Math.abs(g.pEach - frozen.pEach) <= EPS) return r;
  const lifted = g.colours.some((c) => {
    const col = curves.colours.find((x) => x.colour === c);
    const s = col?.online[g.turn - 1], raw = col?.rawOnline[g.turn - 1];
    return s !== undefined && raw !== undefined && s > raw;
  });
  if (lifted) { r.lifted.push({ key, colours: g.colours, curvesPJoint: g.pJoint, frozenPJoint: frozen.pJoint, curvesPEach: g.pEach, frozenPEach: frozen.pEach }); return r; }
  if (Math.abs(g.pJoint - frozen.pJoint) > EPS) r.disagreements.push({ check: "pJoint", key, curves: g.pJoint, frozen: frozen.pJoint });
  if (Math.abs(g.pEach - frozen.pEach) > EPS) r.disagreements.push({ check: "pEach", key, curves: g.pEach, frozen: frozen.pEach });
  return r;
}

/** The shape falsifiers of the fixer and gold facts: P(seen) 0 before the fixer is out and non-decreasing; the conditional series at least S(t) and at most the any-mana cap;
 *  the conditional series at most the cap. */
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
  return v;
}

/** Gold groups whose P(all together) is above P(each colour alone): a COUNT, not a violation. The keep band {2,3,4} reads a hand's land count; applied to one colour's sources it
 *  mulligans hands holding five or more of them, which the joint class table (every colour's sources together) does not, so the free-mulligan joint can sit above the single-colour
 *  figure when a colour has few sources (the same mechanism as the no-mulligan end above the mulligan end). The unit tests hold the order on small fixtures. */
export function jointAboveEach(curves: ColourCurves): string[] {
  return curves.gold.filter((g) => g.pJoint > g.pEach + EPS).map((g) => `${g.colours.join("")}:${g.turn} ${g.pJoint} > ${g.pEach}`);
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
