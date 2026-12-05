/** The arithmetic of `colour-curves-check.ts`, apart from Mongo so a test can reach it (#1949). */
import type { ColourCurves } from "@edh-seer/matcher/colour-curves";

/** What the check reads of a frozen `deckMath.colors[]` row. */
export interface FrozenColour { color: string; supplied: number; worst?: { turn: number; available: number; fixedBy?: readonly string[] } }

export interface Disagreement { check: "supplied" | "worst-unfixed" | "worst-fixed"; colour: string; turn?: number; curves: number; frozen: number }
export interface Violation { check: "online-decreasing" | "online-above-supplied" | "p-decreasing-in-turn" | "p-increasing-in-k" | "low-above-high"; colour: string; turn?: number; detail: string }

export function median(xs: readonly number[]): number {
  if (xs.length === 0) return 0;
  const s = [...xs].sort((a, b) => a - b), m = s.length >> 1;
  return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
}

/** The frozen consistency check: `supplied` equals; a `worst` without `fixedBy` equals S(worst.turn); one with it has S(worst.turn) <= available. */
export function compareToFrozen(curves: ColourCurves, frozen: readonly FrozenColour[]): Disagreement[] {
  const out: Disagreement[] = [];
  for (const f of frozen) {
    const c = curves.colours.find((x) => x.colour === f.color);
    if (!c) continue;
    if (c.supplied !== f.supplied) out.push({ check: "supplied", colour: f.color, curves: c.supplied, frozen: f.supplied });
    if (!f.worst) continue;
    const s = c.online[f.worst.turn - 1];
    if (s === undefined) continue;
    if (f.worst.fixedBy?.length) {
      if (s > f.worst.available) out.push({ check: "worst-fixed", colour: f.color, turn: f.worst.turn, curves: s, frozen: f.worst.available });
    } else if (s !== f.worst.available) out.push({ check: "worst-unfixed", colour: f.color, turn: f.worst.turn, curves: s, frozen: f.worst.available });
  }
  return out;
}

const EPS = 1e-9;
/** The shape falsifiers on one deck: S non-decreasing and at most `supplied`; P non-decreasing in turn, non-increasing in k, no-mulligan at most mulligan. */
export function shapeViolations(curves: ColourCurves): Violation[] {
  const out: Violation[] = [];
  for (const c of curves.colours) {
    c.online.forEach((n, i) => {
      if (i > 0 && n < c.online[i - 1]!) out.push({ check: "online-decreasing", colour: c.colour, turn: i + 1, detail: `${c.online[i - 1]} -> ${n}` });
    });
    if (c.online[c.online.length - 1]! > c.supplied) out.push({ check: "online-above-supplied", colour: c.colour, detail: `${c.online[c.online.length - 1]} > ${c.supplied}` });
    for (const [j, a] of c.atLeast.entries()) {
      for (const end of ["noMulligan", "mulligan"] as const) {
        a[end].forEach((p, i) => {
          if (i > 0 && p < a[end][i - 1]! - EPS) out.push({ check: "p-decreasing-in-turn", colour: c.colour, turn: i + 1, detail: `k=${a.k} ${end} ${a[end][i - 1]} -> ${p}` });
          if (j > 0 && p > c.atLeast[j - 1]![end][i]! + EPS) out.push({ check: "p-increasing-in-k", colour: c.colour, turn: i + 1, detail: `${end} k=${a.k} ${p} > k=${c.atLeast[j - 1]!.k}` });
        });
      }
      a.noMulligan.forEach((p, i) => {
        if (p > a.mulligan[i]! + EPS) out.push({ check: "low-above-high", colour: c.colour, turn: i + 1, detail: `k=${a.k} ${p} > ${a.mulligan[i]}` });
      });
    }
  }
  return out;
}
