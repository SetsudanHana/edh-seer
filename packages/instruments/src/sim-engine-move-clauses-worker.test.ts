/** The instrument's own A/A (E5b T5): `--mode clauses` on S-FIX, 20 trials; NEW with `clauses` off too, so OLD = NEW in every game and the table says nothing moved. */
import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";
import type { DeckCard } from "@edh-seer/matcher/types";
import { portDeck, sFix } from "./sim-engine-port-core.js";
import { createHash } from "node:crypto";
import { legacyCallOf, pairArmOptions, simulatePair } from "@edh-seer/matcher/sim-entry";
import { simulateLegacy } from "@edh-seer/matcher/sim-engine-legacy";
import { clausesArm, run, setDecks, type Reply } from "./sim-engine-move-worker.js";
import { CLAUSE_CELLS } from "./sim-engine-move-clauses-core.js";

const cards = JSON.parse(readFileSync(new URL("../../matcher/src/fixtures/goldfish-cards.json", import.meta.url), "utf8")) as DeckCard[];
/** S-FIX with its last vanilla sorcery swapped for Relic of Sauron: the old extractors price its "{3}, {T}: Draw two cards, then discard a card" as a repeatable draw, the clause path does not run an activated clause yet (CF3), so the flag moves games.
 *  (S-FIX's other changed cards were Kodama's Reach, which E5b-F2 made the clause path run as the old branch does, and Sakura-Tribe Elder, whose old self-sacrifice fetch E5b-F3 O1 keeps on the flag-on path until CF3.) */
const base = sFix(cards);
const deck = portDeck({ ...base, library: [...base.library.slice(0, -1), cards.find((c) => c.card.name === "Relic of Sauron")!] });
setDecks([deck]);
const clauses = (aa: boolean): Extract<Reply, { kind: "clauses" }> => run({ deck: 0, arm: 0, kind: "clauses", trials: 20, aa }) as Extract<Reply, { kind: "clauses" }>;

describe("the clauses worker", () => {
  test("A/A: NEW with clauses off moves no game, in either arm, and carries every headline cell", () => {
    const r = clauses(true);
    expect(r.rows.map((x) => x.arm)).toEqual(["greedy", "held"]);
    for (const row of r.rows) {
      expect(row.moved, row.arm).toBe(0);
      expect(row.unattributed).toBe(0);
      expect(row.cellsOld).toEqual(row.cellsNew);
      expect(row.cellsOld.map((c) => c.id)).toEqual([...CLAUSE_CELLS]);
    }
    expect(r.changed).toEqual([]);
  }, 120_000);
  test("flag on: moves games, every moved game is attributed, and the trace hooks change nothing (sha256 with clauseChanged and clauseTrace = without)", () => {
    const r = clauses(false);
    for (const row of r.rows) { expect(row.games).toBe(20); expect(row.moved).toBe(row.strict + row.loose + row.unattributed); expect(row.unattributed).toBe(0); }
    expect(r.rows.reduce((n, x) => n + x.moved, 0)).toBeGreaterThan(0);
    for (const holdUp of [0, "held"] as const) expect(clausesArm(deck, 100, holdUp, true, { digest: true, hooks: true }).digest).toBe(clausesArm(deck, 100, holdUp, true, { digest: true, hooks: false }).digest);
  }, 120_000);
  test("OLD is the flag-off call (`clauses: false`): its per-arm digest equals simulatePair's with the flag off (cast-trigger mana and scaling read literally, S-FIX holds Birgi and Gaea's Cradle), and differs from the same call with both off; NEW equals the default simulatePair, what ships", () => {
    const sha = (j: unknown): string => createHash("sha256").update(JSON.stringify(j)).digest("hex");
    const o = { trials: 100, turns: 10, answers: deck.answers, protection: deck.protection, cardsAvailable: "perGame" as const, doNothing: "perGame" as const, heldManaUp: "perGame" as const, landsInHand: "perGame" as const, neverCastable: "perGame" as const, clauses: false };
    const pair = simulatePair(deck.commanders, deck.library, o);
    expect(clausesArm(deck, 100, 0, false, { digest: true }).digest).toBe(sha(pair.greedy));
    expect(clausesArm(deck, 100, "held", false, { digest: true }).digest).toBe(sha(pair.holdUp));
    const { clauses: _off, ...shipped } = o;
    const prod = simulatePair(deck.commanders, deck.library, shipped);
    expect(clausesArm(deck, 100, 0, true, { hooks: false, digest: true }).digest).toBe(sha(prod.greedy));
    expect(clausesArm(deck, 100, "held", true, { hooks: false, digest: true }).digest).toBe(sha(prod.holdUp));
    expect(sha(simulatePair(deck.commanders, deck.library, { ...o, castTriggerMana: false, scalingLiteral: false }).greedy)).not.toBe(sha(pair.greedy));
  }, 120_000);
});

describe("the exposure worker (E5b T6)", () => {
  test("the touched set is the helper's changed set plus the cards the plan runs; it equals clausesArm's changed() on a real deck, and the flag-off call never runs a clause", () => {
    const plan = clausesArm(deck, 1, 0, true);
    const ex = run({ deck: 0, arm: 0, kind: "exposure", trials: 40 }) as Extract<Reply, { kind: "exposure" }>;
    const changed = plan.changed().map((c) => c.name);
    expect(changed.length).toBeGreaterThan(0);
    for (const n of changed) expect(ex.row.touchedCards).toContain(n);
    for (const r of plan.ran()) expect(ex.row.touchedCards).toContain(r.name);
    expect(ex.row.touchedCards).toEqual([...new Set([...changed, ...plan.ran().map((r) => r.name)])].sort());
    expect(ex.row.changedCount).toBe(changed.length);
    expect(ex.row.games).toBe(40);
    expect(ex.row.exposedT4).toBeLessThanOrEqual(ex.row.exposedT8); expect(ex.row.exposedT8).toBeLessThanOrEqual(ex.row.exposedT10); expect(ex.row.exposedT10).toBeGreaterThan(0);
  }, 120_000);
  test("A/A: two runs give the same row", () => {
    const a = run({ deck: 0, arm: 1, kind: "exposure", trials: 40 }), b = run({ deck: 0, arm: 1, kind: "exposure", trials: 40 });
    expect(JSON.stringify(a)).toBe(JSON.stringify(b));
  }, 120_000);
});

describe("firstTouched (E5b T6b)", () => {
  test("flag on, S-FIX: per game firstTouched is the first turn a touched name is in the observed drawn or landNames (1 for a touched commander), and the flag-off arm carries none", () => {
    const plan = clausesArm(deck, 1, 0, true);
    const touched = new Set([...plan.changed().map((c) => c.name), ...plan.ran().map((r) => r.name)]);
    const cmdTouched = [...plan.changed(), ...plan.ran()].some((c) => c.commander);
    expect(touched.size).toBeGreaterThan(0);
    const trials = 30;
    // The expectation from an observe of the test's own, on the same flag-on call.
    const expected: number[] = [];
    const call = legacyCallOf(deck.commanders, deck.library, pairArmOptions({ trials, turns: 10, answers: deck.answers, protection: deck.protection, cardsAvailable: "perGame", doNothing: "perGame", heldManaUp: "perGame", landsInHand: "perGame", neverCastable: "perGame", clauses: true } as never, 0));
    simulateLegacy(call.library, { ...call.options, observe: (g: { trial: number; turn: number; landNames: readonly string[]; drawn: ReadonlySet<string> }) => {
      if ((expected[g.trial] ?? 0) === 0 && (cmdTouched || [...g.drawn].some((n) => touched.has(n)) || g.landNames.some((n) => touched.has(n)))) expected[g.trial] = g.turn;
    } } as never);
    const now = clausesArm(deck, trials, 0, true);
    for (let g = 0; g < trials; g++) expect(now.firstTouched[g] ?? 0, `game ${g}`).toBe(expected[g] ?? 0);
    expect(expected.filter((t) => t > 0).length).toBeGreaterThan(0);
    expect(clausesArm(deck, 20, 0, false).firstTouched.filter((t) => t !== undefined).length).toBe(0);
  }, 120_000);
});
