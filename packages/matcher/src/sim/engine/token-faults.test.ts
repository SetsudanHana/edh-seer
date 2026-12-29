/** WHAT THE COMPARISON OF THE OPTION `tokens` FOUND (#1993, #2127): games of real decks in which the engine did what the printed cards do not let it, each made small. Real rows from Mongo (`__fixtures__/token-fault-cards.json`, read at DERIVE 648, and the older fixtures), with cheaper costs where a test needs them. */
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, test, vi } from "vitest";
import type { DeckCard } from "../../types.js";
import { countCheck } from "./counts.js";
import { EV_COUNTER_ADDED, EV_ENTERS, EV_LEAVES } from "./events.js";
import { boardCheck, extraCheck, simulateLegacy, tokenCheck, zoneCheck, type LegacyOptions } from "./legacy.js";
import { heldUpCheck } from "./legacy-support.js";

vi.setConfig({ testTimeout: 60_000 });
const rows = (f: string): Record<string, unknown> => JSON.parse(readFileSync(new URL(`./__fixtures__/${f}.json`, import.meta.url), "utf8")) as Record<string, unknown>;
const fx: Record<string, unknown> = { ...rows("creature-token-cards"), ...rows("token-fault-cards") };
const real = (n: string, over: Record<string, unknown> = {}): DeckCard => { const d = structuredClone(fx[n]) as DeckCard; if (d === undefined) throw new Error(n); d.card = { ...d.card, ...over } as never; return d; };
const times = (n: number, f: (i: number) => DeckCard): DeckCard[] => Array.from({ length: n }, (_, i) => f(i));
const land = (name: string, color: string): DeckCard => ({ card: { name, typeLine: `Basic Land — ${name}`, oracleText: `({T}: Add {${color}}.)`, keywords: [], colors: [], colorIdentity: [color], producedMana: [color], manaValue: 0, manaCost: "", layout: "normal" }, tags: null }) as unknown as DeckCard;
const plain = (manaCost: string, manaValue: number, name: string, typeLine = "Sorcery"): DeckCard => ({ card: { name, typeLine, oracleText: "", keywords: [], colors: [], colorIdentity: [], manaValue, manaCost, power: "1", toughness: "1", layout: "normal" }, tags: null }) as unknown as DeckCard;
/** Never castable. */
const dear = (n: number): DeckCard[] => times(n, (i) => plain("{40}", 40, `Dear ${i}`));

type Trace = Parameters<NonNullable<LegacyOptions["clauseTrace"]>>[0];
const play = (deck: DeckCard[], extra: Partial<LegacyOptions> = {}): Trace[] => {
  const ev: Trace[] = [];
  simulateLegacy(deck, { answers: new Set<string>(), protection: new Set<string>(), trials: 100, turns: 9, seed: 5, holdUp: 0, mulligan: false, memoCheck: true, clauseTrace: (e) => ev.push(e), ...extra });
  return ev;
};
/** Each time the clause resolved: what was out by name, the cards in the graveyard, and what got a counter from it. */
const gave = (ev: readonly Trace[], clause: string): { out: ReadonlyMap<string, number>; gy: number; on: string[] }[] => {
  const all: { out: ReadonlyMap<string, number>; gy: number; on: string[] }[] = [], out = new Map<string, number>();
  let t = -1;
  ev.forEach((e, at) => {
    if (e.trial !== t) { t = e.trial; out.clear(); }
    if (e.kind === "emit" && (e.event === EV_ENTERS || e.event === EV_LEAVES)) out.set(e.card, (out.get(e.card) ?? 0) + (e.event === EV_ENTERS ? 1 : -1));
    if (e.kind !== "step" || e.clause !== clause) return;
    const on: string[] = [];
    for (let k = at + 1; k < ev.length && ev[k]!.kind === "emit" && ev[k]!.event === EV_COUNTER_ADDED; k++) on.push(ev[k]!.card);
    all.push({ out: new Map(out), gy: e.gy, on: on.sort() });
  });
  return all;
};
const CHECKS = [countCheck, extraCheck, boardCheck, zoneCheck, heldUpCheck, tokenCheck];
beforeAll(() => { for (const c of CHECKS) c.on = true; });
afterAll(() => { for (const c of CHECKS) c.on = false; });

describe("a counter on each creature we control goes on what is a creature now", () => {
  const forests = (n: number): DeckCard[] => times(n, () => land("Forest", "G"));
  for (const tokens of [false, true]) {
    test(`Karametra gets one from Abzan Ascendancy while our devotion to green and white is seven or more, and none below it (tokens ${tokens})`, () => {
      const KARAMETRA = "Karametra, God of Harvests";
      const ev = play([...times(6, () => real(KARAMETRA, { manaCost: "{G}{G}", manaValue: 2 })), ...times(14, () => real("Abzan Ascendancy", { manaCost: "{1}", manaValue: 1 })), ...times(10, () => plain("{G/W}{G/W}", 2, "Grove", "Enchantment")), ...times(4, () => plain("{1}", 1, "Bear", "Creature — Bear")), ...forests(26)], { tokens });
      let is = 0, not = 0;
      for (const { out, on } of gave(ev, "Abzan Ascendancy#1")) {
        // A symbol of both colours counts once (CR 700.5).
        const gods = out.get(KARAMETRA) ?? 0, devotion = 2 * (gods + (out.get("Grove") ?? 0)), bears = Array.from({ length: out.get("Bear") ?? 0 }, () => "Bear");
        if (gods > 0) { if (devotion >= 7) is++; else not++; }
        expect(on).toEqual([...bears, ...Array.from({ length: devotion >= 7 ? gods : 0 }, () => KARAMETRA)]);
      }
      expect(is).toBeGreaterThan(10);
      expect(not).toBeGreaterThan(10);
    });
    test(`The Warring Triad gets one with eight cards in our graveyard, and none with fewer (tokens ${tokens})`, () => {
      const ev = play([...times(6, () => real("The Warring Triad", { manaCost: "{1}", manaValue: 1 })), ...times(10, () => real("Abzan Ascendancy", { manaCost: "{2}", manaValue: 2 })), ...times(26, () => plain("{0}", 0, "Dust")), ...forests(18)], { tokens, turns: 14 });
      let is = 0, not = 0;
      for (const { out, gy, on } of gave(ev, "Abzan Ascendancy#1")) {
        const triads = out.get("The Warring Triad") ?? 0;
        if (triads > 0) { if (gy >= 8) is++; else not++; }
        expect(on).toHaveLength(gy >= 8 ? triads : 0);
      }
      expect(is).toBeGreaterThan(10);
      expect(not).toBeGreaterThan(10);
    });
    // #2127: a changeling is every creature type (CR 702.73a).
    test(`a changeling is a Plant to Avenger of Zendikar's landfall (tokens ${tokens})`, () => {
      const ev = play([...times(8, () => real("Avenger of Zendikar", { manaCost: "{2}", manaValue: 2 })), ...times(10, () => real("Universal Automaton")), ...times(6, () => plain("{1}", 1, "Bear", "Creature — Bear")), ...times(6, () => plain("{1}", 1, "Fern", "Creature — Plant")), ...forests(30)], { tokens });
      let seen = 0;
      for (const { out, on } of gave(ev, "Avenger of Zendikar#2")) {
        const some = (n: string): string[] => Array.from({ length: out.get(n) ?? 0 }, () => n);
        if (some("Universal Automaton").length > 0) seen++;
        expect(on.filter((n) => n !== "Plant Token")).toEqual([...some("Fern"), ...some("Universal Automaton")]);
      }
      expect(seen).toBeGreaterThan(20);
    });
  }
  test("Gavony Township is not used for a Karametra that is no creature, alone on the board", () => {
    const ev = play([...times(8, () => real("Karametra, God of Harvests", { manaCost: "{1}", manaValue: 1 })), ...times(10, () => real("Gavony Township")), ...dear(12), ...forests(15), ...times(15, () => land("Plains", "W"))]);
    expect(ev.some((e) => e.kind === "emit" && e.event === EV_ENTERS && e.card === "Karametra, God of Harvests")).toBe(true);
    expect(gave(ev, "Gavony Township#2")).toEqual([]);
  });
});
