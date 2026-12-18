/** The instrument's own A/A (E5b T5): `--mode clauses` on S-FIX, 20 trials; NEW with `clauses` off too, so OLD = NEW in every game and the table says nothing moved. */
import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";
import type { DeckCard } from "@edh-seer/matcher/types";
import { portDeck, sFix } from "./sim-engine-port-core.js";
import { run, setDecks, type Reply } from "./sim-engine-move-worker.js";
import { CLAUSE_CELLS } from "./sim-engine-move-clauses-core.js";

const cards = JSON.parse(readFileSync(new URL("../../matcher/src/fixtures/goldfish-cards.json", import.meta.url), "utf8")) as DeckCard[];
setDecks([portDeck(sFix(cards))]);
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
  test("flag on runs end to end on S-FIX and every moved game is attributed or counted", () => {
    const r = clauses(false);
    for (const row of r.rows) { expect(row.games).toBe(20); expect(row.moved).toBe(row.strict + row.loose + row.unattributed); }
  }, 120_000);
});
