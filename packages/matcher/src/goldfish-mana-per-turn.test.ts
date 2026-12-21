import { describe, expect, test } from "vitest";
import { pAtLeast, seen } from "@edh-seer/engine";
import type { DeckCard } from "./types.js";
import { fetchTags, withTap } from "./mana-test-support.js";
import type { SimulateResult } from "./goldfish.js";
import { simulateLegacy } from "./sim/engine/legacy.js";
import { canonicalDeck, noOpponentsOptions } from "./sim/entry.js";
import { answerNames } from "./sim/held-answers.js";
import { manaPerTurn, shareAtLeast, type ManaTurn } from "./sim/mana-per-turn.js";
import { DECK, exactCurve, exactFetchCurve } from "./goldfish-mana-dp.js";

/** MANA PER TURN FALSIFIERS (rebuild unit 4.5b; spec D1 3.2 F1, F2, F3). Each test is ONE `simulate` call under the no-opponents preset (`noOpponentsOptions`, plain spells ON) on the canonical deck, T1-T8, 20,000 trials, mulligan OFF, seed S1,
 *  and reads the run through `manaPerTurn`. The tolerance is the D1 default, 1 pp, tighter than the frozen tests' 1.5 and 2 pp (which keep theirs). A cell over the line is confirmed on S2 at 80,000 by an instrument, not re-run here (D1 1.2).
 *  `simulateCanonical` has no mulligan switch, so the call is the one `sim-dp-confirm-core.ts` makes: `simulate` with `mulligan: false` and the entry's own `noOpponentsOptions`. */
const TRIALS = 20_000, TURNS = 8, S1 = 20261129, LINE = 0.01;
const ARMS = [{ arm: "greedy", holdUp: 0 }, { arm: "hold-up-2", holdUp: 2 }] as const;

const card = (name: string, typeLine: string, manaValue: number, oracleText = "", manaCost?: string, producedMana?: string[]): DeckCard => ({
  card: { name, typeLine, oracleText, keywords: [], colors: [], manaValue, ...(manaCost ? { manaCost } : {}), ...(producedMana ? { producedMana } : {}) } as never,
  tags: null,
});
const many = (n: number, f: (i: number) => DeckCard): DeckCard[] => Array.from({ length: n }, (_, i) => f(i));
const forests = (n: number): DeckCard[] => many(n, (i) => card(`Forest ${i}`, "Basic Land — Forest", 0, "", undefined, ["G"]));
const blank3 = (n: number): DeckCard[] => many(n, (i) => card(`Blank 3 ${i}`, "Sorcery", 3, "", "{3}"));
const fourDrops = (n: number): DeckCard[] => many(n, (i) => card(`Spell ${i}`, "Sorcery", 4, "", "{4}"));

/** The entry's own call, one per test. */
function run(deck: DeckCard[], holdUp: number): { result: SimulateResult; rows: ManaTurn[] } {
  const held = answerNames(deck);
  const result = simulateLegacy(canonicalDeck([], deck).library, { trials: TRIALS, turns: TURNS, seed: S1, mulligan: false, holdUp, ...noOpponentsOptions({ answers: held.answers, protection: held.protection, clauses: false }) });
  return { result, rows: manaPerTurn(result.manaAt) };
}
/** The largest |sim - exact| over the cells, for the failure message and the report. */
const worst = (cells: { sim: number; exact: number }[]): number => Math.max(...cells.map((c) => Math.abs(c.sim - c.exact)));

/** SYN-L's one run per arm, shared by F1 and F2 (both read the same deck and the same cells); computed on first use. */
const synL = new Map<number, ReturnType<typeof run>>();
const synLRun = (holdUp: number): ReturnType<typeof run> => { if (!synL.has(holdUp)) synL.set(holdUp, run([...forests(37), ...blank3(62)], holdUp)); return synL.get(holdUp)!; };

describe.each(ARMS)("SYN-L, $arm", ({ holdUp }) => {
  // F1 (closed form): 37 Forest + 62 `Blank 3`; with the plain spells cast, the mana the board could tap is still the land drops.
  test("F1: P(>= T mana at T) is the hypergeometric within 1 pp, T1-T8", () => {
    const { rows } = synLRun(holdUp);
    const cells = Array.from({ length: TURNS }, (_, i) => ({ t: i + 1, sim: shareAtLeast(rows, i + 1, i + 1), exact: pAtLeast(i + 1, 37, seen(i + 1), 99) }));
    for (const c of cells) expect(Math.abs(c.sim - c.exact), `T${c.t}`).toBeLessThan(LINE);
    console.log(`F1 SYN-L ${holdUp}: max |sim - exact| ${(100 * worst(cells)).toFixed(2)} pp`);
  }, 60_000);

  // F2 (exact zero): one land drop a turn is the ceiling, and no plain spell makes mana. Reads F1's run.
  test("F2: P(>= T + 1 mana at T) is exactly 0, T1-T8", () => {
    const { rows } = synLRun(holdUp);
    for (let t = 1; t <= TURNS; t++) expect(shareAtLeast(rows, t + 1, t), `T${t} cannot make ${t + 1}`).toBe(0);
  }, 60_000);
});

// F1, the all-tapped variant: the land played on turn T pays from turn T+1, so P(>= T-1 mana at T) is the closed form one turn back. Greedy only: the arms differ in what they hold back, not in what the board makes.
test("F1: the all-tapped deck is the same curve shifted one turn, within 1 pp, T2-T8 (greedy)", () => {
  const tapped = many(37, (i) => withTap(card(`Tapped ${i}`, "Land", 0, "This land enters tapped.\n{T}: Add {G}."), ["G"]));
  const { rows } = run([...tapped, ...blank3(62)], 0);
  expect(shareAtLeast(rows, 1, 1), "the turn-1 land is tapped").toBe(0);
  const cells = Array.from({ length: TURNS - 1 }, (_, i) => ({ t: i + 2, sim: shareAtLeast(rows, i + 1, i + 2), exact: pAtLeast(i + 1, 37, seen(i + 1), 99) }));
  for (const c of cells) expect(Math.abs(c.sim - c.exact), `T${c.t}`).toBeLessThan(LINE);
  console.log(`F1 tapped: max |sim - exact| ${(100 * worst(cells)).toFixed(2)} pp`);
}, 60_000);

// F3 (exact DP): the three N16 decks, the programme of `goldfish-dp.test.ts` (greedy: the DP's rule spends everything it can on the accelerants), with the four-drops now CAST. A four-drop makes no mana, so `manaAt` is the N16 curve.
describe("SYN-R, greedy, against the N16 exact DP", () => {
  const FETCH = "Search your library for a basic land card, put it onto the battlefield, then shuffle.";
  const cases: { name: string; deck: () => DeckCard[]; exact: () => number[][] }[] = [
    { name: "rocks", deck: () => [...forests(36), ...many(10, (i) => withTap(card(`Signet ${i}`, "Artifact", 2, "{T}: Add {C}."), ["C"])), ...fourDrops(DECK - 46)], exact: () => exactCurve(36, 10, 0, TURNS) },
    { name: "dorks", deck: () => [...forests(36), ...many(10, (i) => withTap(card(`Bird ${i}`, "Creature — Bird", 2, "{T}: Add {C}."), ["C"])), ...fourDrops(DECK - 46)], exact: () => exactCurve(36, 10, 1, TURNS) },
    { name: "land fetches", deck: () => [...forests(30), ...many(12, (i) => ({ ...card(`Lore ${i}`, "Sorcery", 2, FETCH), tags: fetchTags({ kind: "spell", tapped: false, reach: ["G"] }) })), ...fourDrops(DECK - 42)], exact: () => exactFetchCurve(30, 12, TURNS) },
  ];
  test.each(cases)("F3: $name, P(>= m at T) within 1 pp, m and T = 1..8", ({ name, deck, exact }) => {
    const e = exact();
    const { result, rows } = run(deck(), 0);
    expect(result.trials).toBe(TRIALS);
    const cells: { t: number; m: number; sim: number; exact: number }[] = [];
    for (let t = 1; t <= TURNS; t++) for (let m = 1; m <= 8; m++) cells.push({ t, m, sim: shareAtLeast(rows, m, t), exact: e[t - 1]![m]! });
    for (const c of cells) expect(Math.abs(c.sim - c.exact), `T${c.t} >= ${c.m}`).toBeLessThan(LINE);
    console.log(`F3 ${name}: max |sim - exact| ${(100 * worst(cells)).toFixed(2)} pp`);
  }, 60_000);
});
