/** THE CHANGED SET OF THE CLAUSE FLIP (E5b T5, #1993), on real rows from Mongo (`__fixtures__/clause-notrun-cards.json`, `clause-run-cards.json`, DERIVE 622): a deck of one card and fifty-nine Forests, read through `LegacyOptions.clauseChanged`. */
import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";
import type { DeckCard } from "../../types.js";
import { answerNames } from "../held-answers.js";
import { simulateLegacy, type LegacyOptions } from "./legacy.js";
import type { ChangedCard } from "./clause-changed.js";

const fx = JSON.parse(readFileSync(new URL("./__fixtures__/clause-notrun-cards.json", import.meta.url), "utf8")) as Record<string, { card: Record<string, unknown>; tags: Record<string, any> }>;
const runFx = JSON.parse(readFileSync(new URL("./__fixtures__/clause-run-cards.json", import.meta.url), "utf8")) as typeof fx;
const real = (n: string): DeckCard => { const f = fx[n] ?? runFx[n]; if (!f) throw new Error(`no fixture ${n}`); return structuredClone({ card: f.card, tags: f.tags }) as unknown as DeckCard; };
const changedOf = (n: string, o: Partial<LegacyOptions> = {}): { rows: ChangedCard[]; calls: number } => {
  const d = [real(n), ...Array.from({ length: 59 }, () => real("Forest"))];
  let rows: ChangedCard[] = [], calls = 0;
  simulateLegacy(d, { ...answerNames(d), trials: 2, turns: 2, seed: 5, holdUp: 0, cardsAvailable: "perGame", clauses: true, clauseChanged: (c) => { rows = c; calls++; }, ...o } as LegacyOptions);
  return { rows, calls };
};
const find = (rows: ChangedCard[], n: string): ChangedCard | undefined => rows.find((r) => r.name === n);

describe("the changed set", () => {
  test("Search for Tomorrow is changed: a flag-off extractor acts, the plan does not run it whole", () => {
    const c = find(changedOf("Search for Tomorrow").rows, "Search for Tomorrow"); expect(c).toBeDefined(); expect(c!.reasons).toContain("lost");
  });
  test("Sakura-Tribe Elder is NOT changed (O1, interim until CF3): the engine keeps its old self-sacrifice fetch, so flag on does what flag off does", () => {
    expect(find(changedOf("Sakura-Tribe Elder").rows, "Sakura-Tribe Elder")).toBeUndefined();
  });
  test("Farseek runs whole and keeps its mark: not changed", () => { expect(find(changedOf("Farseek").rows, "Farseek")).toBeUndefined(); });
  test("Faithless Looting is not lost, class- or mark-changed (a net-zero loot is a plain spell flag on as flag off); its draw-and-discard clause is GAINED, the brief's rule", () => {
    const c = find(changedOf("Faithless Looting").rows, "Faithless Looting");
    expect(c?.reasons).toEqual(["gained"]);
  });
  test("Temple of Deceit (a gained surveil clause on a land) is changed: gained", () => {
    const c = find(changedOf("Temple of Deceit").rows, "Temple of Deceit");
    expect(c).toBeDefined(); expect(c!.reasons).toContain("gained"); expect(c!.gained.length).toBeGreaterThan(0);
  });
  test("the hook is called once per run, never with the flag off", () => {
    expect(changedOf("Farseek").calls).toBe(1);
    expect(changedOf("Farseek", { clauses: false }).calls).toBe(0);
  });
});
