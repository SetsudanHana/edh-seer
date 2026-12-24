/** THE ATTRIBUTION HOOKS (`readTrace`, `sightTrace`, `actTrace`, `policyTrace`, `tutorTrace`; #1993): they tell what a game did and change nothing of it. Real rows (`__fixtures__`), no model call. */
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { describe, expect, test, vi } from "vitest";
import type { DeckCard } from "../../types.js";
import { legacyCallOf, pairArmOptions, simResultJson } from "../entry.js";
import { EV_CAST, EV_DRAW } from "./events.js";
import { simulateLegacy, type CardReading, type LegacyOptions } from "./legacy.js";

vi.setConfig({ testTimeout: 30_000 });
const file = (n: string): Record<string, DeckCard> => JSON.parse(readFileSync(new URL(`./__fixtures__/${n}.json`, import.meta.url), "utf8")) as Record<string, DeckCard>;
const extra = file("extra-cost-cards"), half = file("half-cards"), acts = file("activation-cards");
const basic = (name: string, c: string): DeckCard => ({ card: { name, typeLine: `Basic Land — ${name}`, oracleText: `({T}: Add {${c}}.)`, keywords: [], colors: [], colorIdentity: [c], producedMana: [c], manaValue: 0, manaCost: "", layout: "normal" }, tags: null }) as unknown as DeckCard;
const chief = { card: { name: "Chief", typeLine: "Legendary Creature — Bear", oracleText: "", keywords: [], colors: [], colorIdentity: ["B", "R", "G"], manaValue: 4, manaCost: "{4}", power: "4", toughness: "4", layout: "normal" }, tags: null } as unknown as DeckCard;
const spells = [...["Thrill of Possibility", "Big Score", "Village Rites", "Harrow", "Crop Rotation", "Skyshroud Claim", "Diabolic Intent", "Toxic Deluge", "Viscera Seer", "War Room", "Mind Stone", "Insolent Neonate", "Blighted Woodland", "Windswept Heath", "Sol Ring"].map((n) => extra[n]!), ...["Staff of Nin", "Yavimaya Elder", "Sakura-Tribe Elder", "Thragtusk"].map((n) => half[n]!), ...["Expedition Map", "Wayfarer's Bauble"].map((n) => acts[n]!)];
const library = [...spells, ...spells.slice(0, 7), ...Array.from({ length: 36 }, (_, i) => [basic("Forest", "G"), basic("Swamp", "B"), basic("Mountain", "R")][i % 3]!)];
const TRIALS = 80;
type Sight = Parameters<NonNullable<LegacyOptions["sightTrace"]>>[0];
type Use = Parameters<NonNullable<LegacyOptions["actTrace"]>>[0];
const run = (options: object, holdUp: 0 | "held", hooks: Partial<LegacyOptions> = {}): { sha: string } => {
  const c = legacyCallOf([chief], library, { ...pairArmOptions({ trials: TRIALS, turns: 8, answers: new Set<string>(), protection: new Set<string>(), cardsAvailable: "perGame", doNothing: "perGame", heldManaUp: "perGame", landsInHand: "perGame", neverCastable: "perGame", ...options }, holdUp) });
  return { sha: createHash("sha256").update(JSON.stringify(simResultJson(simulateLegacy(c.library, { ...c.options, ...hooks })))).digest("hex") };
};
const STATES = { off: {}, "half cards": { halfCards: true }, both: { halfCards: true, extraCosts: true } } as const;

describe("the attribution hooks", () => {
  for (const [name, o] of Object.entries(STATES)) for (const holdUp of [0, "held"] as const) test(`change nothing of the full result: ${name}, ${holdUp === 0 ? "greedy" : "hold-up"}`, () => {
    let n = 0;
    const with3 = run(o, holdUp, { readTrace: () => { n++; }, sightTrace: () => { n++; }, actTrace: () => { n++; }, policyTrace: () => { n++; }, tutorTrace: () => { n++; } });
    expect(n).toBeGreaterThan(TRIALS * 7);
    expect(with3.sha).toBe(run(o, holdUp).sha);
  });
  test("every hand of seven is told whole, one to three a game, and every found card is one the library or the hand then has", () => {
    const seen: Sight[] = [];
    run(STATES.both, 0, { sightTrace: (e) => seen.push(e) });
    for (let t = 0; t < TRIALS; t++) expect([7, 14, 21]).toContain(seen.filter((e) => e.trial === t && e.how === "seven").length);
    expect(new Set(seen.map((e) => e.how))).toEqual(new Set(["seven", "found-hand", "found-battlefield"]));
    expect(seen.filter((e) => e.how !== "seven").every((e) => e.turn > 0)).toBe(true);
    expect(seen.some((e) => e.how === "seven" && e.card === "Harrow")).toBe(true);
  });
  test("a card that reaches the hand is told: what is cast was in a hand of seven, drawn, found for the hand, or in the command zone", () => {
    const had = new Set<string>();
    let casts = 0;
    run(STATES.both, 0, {
      sightTrace: (e) => had.add(`${e.trial} ${e.card}`),
      clauseTrace: (e) => { if (e.kind !== "emit") return; if (e.event === EV_DRAW) had.add(`${e.trial} ${e.card}`); if (e.event === EV_CAST && e.card !== "Chief") { casts++; expect(had.has(`${e.trial} ${e.card}`), e.card).toBe(true); } },
    });
    expect(casts).toBeGreaterThan(300);
  });
  test("an ability is told as it is used, with its clause and class", () => {
    const uses: Use[] = [];
    run(STATES.both, 0, { actTrace: (e) => uses.push(e) });
    expect(new Set(uses.map((u) => u.card)).has("War Room")).toBe(true);
    expect(uses.find((u) => u.card === "War Room")).toMatchObject({ cls: "draw", clause: 2 });
  });
  test("a tutor's choice is told with its pool and what it finds, and the draws between are the policy stream's", () => {
    type Tutor = Parameters<NonNullable<LegacyOptions["tutorTrace"]>>[0];
    const told: (Tutor & { at: number })[] = [];
    let draws = 0, tied = 0;
    run(STATES.both, 0, { policyTrace: () => { draws++; }, tutorTrace: (e) => told.push({ ...e, at: draws }) });
    expect(told.length).toBeGreaterThan(20);
    for (let i = 0; i < told.length; i += 2) {
      const asked = told[i]!, found = told[i + 1]!;
      if (asked.when !== "asked" || found.when !== "found") throw new Error("out of order");
      if (asked.pool.length > 0) expect(asked.pool).toContain(found.card); else expect(found.card).toBeUndefined();
      expect(found.at - asked.at).toBeLessThanOrEqual(1);
      tied += found.at - asked.at;
    }
    expect(tied).toBeGreaterThan(0);
    expect(draws).toBeGreaterThan(tied);
  });
  test("the reading says what each option turns on", () => {
    const read = (o: object): Map<string, CardReading> => { let m = new Map<string, CardReading>(), n = 0; run(o, 0, { readTrace: (r) => { n++; m = new Map(r.map((x) => [x.name, x])); } }); expect(n).toBe(1); return m; };
    const off = read(STATES.off), h = read(STATES["half cards"]), both = read(STATES.both);
    expect(off.get("Chief")).toMatchObject({ commander: true, permanent: true });
    expect([off.get("Staff of Nin")!.run, off.get("Staff of Nin")!.half, h.get("Staff of Nin")!.run.length, h.get("Staff of Nin")!.half]).toEqual([[], false, 1, true]);
    expect([off, h, both].map((m) => m.get("Thrill of Possibility")!.extra)).toEqual([undefined, undefined, { discard: { n: 1 } }]);
    expect([both.get("Toxic Deluge")!.extra, typeof both.get("Toxic Deluge")!.waits]).toEqual([null, "string"]);
    expect([off, h, both].map((m) => m.get("War Room")!.acts.map((a) => a.extra))).toEqual([[], [], [{ life: "commander-colors" }]]);
    expect(both.get("Mind Stone")!.acts).toEqual([{ clause: 2, cls: "draw", sacrificeSelf: true, source: true }]);
    expect([off, both].map((m) => m.get("Skyshroud Claim")!.run.length)).toEqual([0, 1]);
    expect(both.get("Skyshroud Claim")!.foundPut).toEqual(both.get("Skyshroud Claim")!.run);
  });
});
