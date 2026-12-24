/** THE ATTRIBUTION HOOKS (`readTrace`, `sightTrace`, `actTrace`, `policyTrace`, `tutorTrace`, `spendTrace`; #1993): they tell what a game did and change nothing of it. Real rows (`__fixtures__`), no model call. */
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { describe, expect, test, vi } from "vitest";
import type { DeckCard } from "../../types.js";
import { legacyCallOf, pairArmOptions, simResultJson } from "../entry.js";
import { EV_CAST, EV_DRAW } from "./events.js";
import { simulateLegacy, type CardReading, type LegacyOptions } from "./legacy.js";

vi.setConfig({ testTimeout: 30_000 });
const file = (n: string): Record<string, DeckCard> => JSON.parse(readFileSync(new URL(`./__fixtures__/${n}-cards.json`, import.meta.url), "utf8")) as Record<string, DeckCard>;
const extra = file("extra-cost"), acts = file("activation"), more = file("more-triggers"), pay = file("trigger-pay"), asks = file("trigger-asks"), filter = file("trigger-filter");
const cheap = (d: DeckCard): DeckCard => ({ ...d, card: { ...d.card, manaCost: "{1}", manaValue: 1 } }) as DeckCard;
const basic = (name: string, c: string): DeckCard => ({ card: { name, typeLine: `Basic Land — ${name}`, oracleText: `({T}: Add {${c}}.)`, keywords: [], colors: [], colorIdentity: [c], producedMana: [c], manaValue: 0, manaCost: "", layout: "normal" }, tags: null }) as unknown as DeckCard;
const chief = { card: { name: "Chief", typeLine: "Legendary Creature — Bear", oracleText: "", keywords: [], colors: [], colorIdentity: ["B", "R", "G"], manaValue: 4, manaCost: "{4}", power: "4", toughness: "4", layout: "normal" }, tags: null } as unknown as DeckCard;
const spells = [...["Thrill of Possibility", "Village Rites", "Harrow", "Crop Rotation", "Skyshroud Claim", "Diabolic Intent", "Toxic Deluge", "War Room", "Mind Stone", "Windswept Heath", "Sol Ring"].map((n) => extra[n]!), ...["Expedition Map", "Wayfarer's Bauble"].map((n) => acts[n]!),
  ...[more["Beast Whisperer"]!, more["Elemental Bond"]!, more["Welcoming Vampire"]!, pay["Mentor of the Meek"]!, pay["Seer's Sundial"]!, pay["Hazoret's Monument"]!, asks["Colossal Majesty"]!, asks["Sultai Flayer"]!, asks["Heartless Summoning"]!, filter["Sram, Senior Edificer"]!, pay["Glorious Anthem"]!].map(cheap)];
const library = [...spells, ...spells.slice(0, 14), cheap(pay["Seer's Sundial"]!), cheap(pay["Seer's Sundial"]!), ...Array.from({ length: 36 }, (_, i) => [basic("Forest", "G"), basic("Swamp", "B"), basic("Mountain", "R")][i % 3]!)];
const TRIALS = 80;
type Sight = Parameters<NonNullable<LegacyOptions["sightTrace"]>>[0];
type Use = Parameters<NonNullable<LegacyOptions["actTrace"]>>[0];
type Trace = Parameters<NonNullable<LegacyOptions["clauseTrace"]>>[0];
const run = (options: object, holdUp: 0 | "held", hooks: Partial<LegacyOptions> = {}): { sha: string } => {
  const c = legacyCallOf([chief], library, { ...pairArmOptions({ trials: TRIALS, turns: 8, answers: new Set<string>(), protection: new Set<string>(), cardsAvailable: "perGame", doNothing: "perGame", heldManaUp: "perGame", landsInHand: "perGame", neverCastable: "perGame", ...options }, holdUp) });
  return { sha: createHash("sha256").update(JSON.stringify(simResultJson(simulateLegacy(c.library, { ...c.options, ...hooks })))).digest("hex") };
};
const STATES = { off: {}, "more triggers": { moreTriggers: true } } as const, ON = STATES["more triggers"];

describe("the attribution hooks", () => {
  for (const [name, o] of Object.entries(STATES)) for (const holdUp of [0, "held"] as const) test(`change nothing of the full result: ${name}, ${holdUp === 0 ? "greedy" : "hold-up"}`, () => {
    const told = new Set<string>(), tell = (k: string) => (): void => { told.add(k); };
    const on = run(o, holdUp, { readTrace: tell("read"), sightTrace: tell("sight"), actTrace: tell("act"), policyTrace: tell("policy"), tutorTrace: tell("tutor"), spendTrace: tell("spend"), clauseTrace: tell("clause") });
    expect([...told].sort()).toEqual(["act", "clause", "policy", "read", "sight", "spend", "tutor"]);
    expect(on.sha).toBe(run(o, holdUp).sha);
  });
  test("every hand of seven is told whole, one to three a game", () => {
    const seen: Sight[] = [];
    run(ON, 0, { sightTrace: (e) => seen.push(e) });
    for (let t = 0; t < TRIALS; t++) expect([7, 14, 21]).toContain(seen.filter((e) => e.trial === t && e.how === "seven").length);
    expect(new Set(seen.map((e) => e.how))).toEqual(new Set(["seven", "found-hand", "found-battlefield"]));
    expect(seen.filter((e) => e.how !== "seven").every((e) => e.turn > 0)).toBe(true);
  });
  test("a card that reaches the hand is told: what is cast was in a hand of seven, drawn, found for the hand, or in the command zone", () => {
    const had = new Set<string>();
    let casts = 0;
    run(ON, 0, {
      sightTrace: (e) => had.add(`${e.trial} ${e.card}`),
      clauseTrace: (e) => { if (e.kind !== "emit") return; if (e.event === EV_DRAW) had.add(`${e.trial} ${e.card}`); if (e.event === EV_CAST && e.card !== "Chief") { casts++; expect(had.has(`${e.trial} ${e.card}`), e.card).toBe(true); } },
    });
    expect(casts).toBeGreaterThan(300);
  });
  test("an ability is told as it is used, with its clause and class", () => {
    const uses: Use[] = [];
    run(ON, 0, { actTrace: (e) => uses.push(e) });
    expect(uses.find((u) => u.card === "War Room")).toMatchObject({ cls: "draw", clause: 2 });
  });
  test("a tutor's choice is told with its pool and what it finds, and the draws between are the policy stream's", () => {
    type Tutor = Parameters<NonNullable<LegacyOptions["tutorTrace"]>>[0];
    const told: (Tutor & { at: number })[] = [];
    let draws = 0, tied = 0;
    run(ON, 0, { policyTrace: () => { draws++; }, tutorTrace: (e) => told.push({ ...e, at: draws }) });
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
  test("the mana told is the mana of the steps the turn's ledger holds, and a payment a trigger makes is told just before it", () => {
    const spent = new Map<string, number>();
    let last = 0, made = 0, turns = 0;
    run(ON, 0, {
      spendTrace: (e) => { const k = `${e.trial} ${e.turn}`; spent.set(k, (spent.get(k) ?? 0) + e.mana); last = e.mana; },
      clauseTrace: (e) => { if (e.kind === "pay" && e.event === 1 && e.clause!.startsWith("Seer's Sundial")) { made++; expect(last).toBe(2); } last = 0; },
      holdTrace: (h) => { const n = h.steps.reduce((k, s) => k + s.pips.length, 0); if (n > 0) turns++; expect(spent.get(`${h.trial} ${h.turn}`) ?? 0).toBe(n); },
    });
    expect([turns > 300, made > 5]).toEqual([true, true]);
  });
  test("a turn is told as it begins, and how each trigger's resolution ended", () => {
    const ev: Trace[] = [];
    run(ON, "held", { clauseTrace: (e) => ev.push(e) });
    expect(ev.filter((e) => e.kind === "turn" && e.event === 0).length).toBe(TRIALS * 8);
    const ends = (name: string): number[] => [...new Set(ev.filter((e) => e.kind === "resolve-end" && e.card === name).map((e) => e.event))].sort();
    expect(ends("Beast Whisperer")).toEqual([0]);
    expect(ends("Seer's Sundial")).toEqual([0, 3]);
    for (const e of ev) if (e.kind === "fire") expect(typeof e.batch).toBe("number");
  });
  test("the reading says what the option turns on, and which cards a trigger hears", () => {
    const read = (o: object): Map<string, CardReading> => { let m = new Map<string, CardReading>(), n = 0; run(o, 0, { readTrace: (r) => { n++; m = new Map(r.map((x) => [x.name, x])); } }); expect(n).toBe(1); return m; };
    const off = read(STATES.off), on = read(ON), T = (m: Map<string, CardReading>, name: string) => m.get(name)!.triggers;
    expect(off.get("Chief")).toMatchObject({ commander: true, permanent: true, triggers: [], trusted: [] });
    expect([...off.values()].every((r) => r.trusted.length === 0)).toBe(true);
    expect([off.get("Beast Whisperer")!.run, on.get("Beast Whisperer")!.run]).toEqual([[], [1]]);
    expect(on.get("Beast Whisperer")!.trusted).toEqual([{ clause: 1, events: ["cast"], paid: false, filter: false, tokens: false }]);
    expect(T(on, "Beast Whisperer")[0]!.hears).toEqual(expect.arrayContaining(["cast Chief", "cast Mentor of the Meek"]) as string[]);
    expect(T(on, "Beast Whisperer")[0]!.hears).not.toContain("cast Sol Ring");
    expect(T(on, "Mentor of the Meek")[0]).toMatchObject({ events: ["enters"], pay: { mana: 1 }, silencedBy: ["Glorious Anthem"] });
    expect(T(on, "Hazoret's Monument")[0]).toMatchObject({ pay: { discard: 1 } });
    expect(T(on, "Elemental Bond")[0]!.silencedBy).toEqual(["Heartless Summoning"]);
    expect(T(on, "Colossal Majesty")[0]).toMatchObject({ hears: ["upkeep"], asks: { if: { kind: "control" } } });
    expect(T(on, "Welcoming Vampire")[0]!.asks).toEqual({ batch: true, oncePerTurn: true });
    expect(on.get("Sram, Senior Edificer")!.trusted[0]).toMatchObject({ filter: true });
  });
});
