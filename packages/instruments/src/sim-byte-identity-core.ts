/** THE BYTE-IDENTITY GATE'S PURE HALF (rebuild unit 4.1, #1955; spec D1 §5): which decks, which runs, and how two runs are compared.
 *  Browser-safe (no Node import) because `sim-byte-identity-browser.ts` bundles `runArms` into Chromium: the code that produces the
 *  bytes is ONE function, whichever engine runs it.
 *
 *  The decks are fixed BY NAME, so a regenerated corpus runs the same twenty. Owner decks are `packages/cli/decks/calibration/<name>.txt`;
 *  a precon is `packages/data/precons.json`'s `fileName`. */
import type { DeckCard } from "@edh-seer/matcher/types";

export const OWNER_DECKS: readonly string[] = [
  "abzan-defenders", "bello-enchantress", "big-mana-big-plays", "draguns", "gengar",
  "inalla", "izzet-big-mana", "mono-blue-blink", "rakdos-landfall", "voltron-mill",
];
export const PRECON_DECKS: readonly string[] = [
  "20WaysToWin_SLD", "BuiltFromScratch_C14", "DevourForPower_CM2", "EternalBargain_C13", "GraveDanger_SCD",
  "LandingPartyCollectorSEdition_TRC", "NecronDynastiesCollectorSEdition_40K", "PrimalGenesis_C19", "SneakAttack_ZNC", "TrickyTerrain_M3C",
];
export const TRIALS = 2000;
export const TURNS = 10;
/** The arms, all through the entry's own call, sharing ONE seed (the entry derives it from the deck alone): greedy, `holdUp2` (the numeric hold-up 2, the pair's OLD second arm, kept as the reference the H1 move measures against) and `holdUp` (the product's hold-up arm since H1, `holdUp: "held"`). */
export const ARMS = [{ name: "greedy" }, { name: "holdUp2", holdUp: 2 }, { name: "holdUp", holdUp: "held" }] as const;
export type ArmName = (typeof ARMS)[number]["name"];

/** A deck as the entry takes it: resolved commanders and library, in any order. */
export interface DeckInputs {
  id: string; commanders: DeckCard[]; library: DeckCard[];
  /** The names of the deck's cards with an answer kind (`@edh-seer/matcher/sim/held-answers`), read where the build modules are; the entry takes them as an input (unit 4.2). */
  answers: string[];
  /** ...and of its protection spells, held the same way (D1 P6). */
  protection: string[];
}

export type SimulateFn = (commanders: readonly DeckCard[], library: readonly DeckCard[], opts: { trials: number; turns: number; holdUp?: number | "held"; answers: ReadonlySet<string>; protection: ReadonlySet<string> }) => unknown;

/** One deck's run: the serialised JSON of each arm (the BYTES compared) and the wall time of the two arms. */
export interface DeckRun { id: string; bytes: Record<ArmName, string>; ms: number }

export function runArms(simulate: SimulateFn, deck: DeckInputs, now: () => number, trials = TRIALS, turns = TURNS): DeckRun {
  const t0 = now();
  const bytes = {} as Record<ArmName, string>;
  for (const arm of ARMS) {
    bytes[arm.name] = JSON.stringify(simulate(deck.commanders, deck.library, { trials, turns, answers: new Set(deck.answers), protection: new Set(deck.protection), ...("holdUp" in arm ? { holdUp: arm.holdUp } : {}) }));
  }
  return { id: deck.id, bytes, ms: now() - t0 };
}

export interface Difference { deck: string; arm: ArmName; a: string; b: string; at: number; aLength: number; bLength: number }

/** Index of the first differing UTF-16 unit, or -1 when the strings are equal. */
export function firstDifference(a: string, b: string): number {
  if (a === b) return -1;
  const n = Math.min(a.length, b.length);
  for (let i = 0; i < n; i++) if (a[i] !== b[i]) return i;
  return n;
}

/** Every byte difference between two runs of the same decks (`a`, `b` are run labels). A deck missing from one run is a difference. */
export function compareRuns(a: { label: string; runs: readonly DeckRun[] }, b: { label: string; runs: readonly DeckRun[] }): Difference[] {
  const out: Difference[] = [];
  const bById = new Map(b.runs.map((r) => [r.id, r] as const));
  for (const ra of a.runs) {
    const rb = bById.get(ra.id);
    for (const arm of ARMS) {
      const sa = ra.bytes[arm.name], sb = rb?.bytes[arm.name] ?? "";
      const at = rb ? firstDifference(sa, sb) : 0;
      if (at >= 0) out.push({ deck: ra.id, arm: arm.name, a: a.label, b: b.label, at, aLength: sa.length, bLength: sb.length });
    }
  }
  return out;
}

export interface Summary { decks: number; differingDecks: number; lines: string[]; ok: boolean }

/** `runs[0]` is the reference; every later run is compared to it. */
export function summarise(runs: readonly { label: string; runs: readonly DeckRun[] }[]): Summary {
  const ref = runs[0]!;
  const diffs = runs.slice(1).flatMap((r) => compareRuns(ref, r));
  const differing = new Set(diffs.map((d) => d.deck));
  const lines = [
    ...diffs.map((d) => `DIFF ${d.deck} [${d.arm}] ${d.a} vs ${d.b}: first byte ${d.at}, lengths ${d.aLength} / ${d.bLength}`),
    ...ref.runs.map((r) => `${r.id}: ${runs.map((x) => `${x.label} ${Math.round(x.runs.find((y) => y.id === r.id)?.ms ?? -1)} ms`).join(", ")}`),
    `decks run: ${ref.runs.length}; decks differing: ${differing.size}; runs compared: ${runs.map((r) => r.label).join(", ")}`,
  ];
  return { decks: ref.runs.length, differingDecks: differing.size, lines, ok: differing.size === 0 };
}
