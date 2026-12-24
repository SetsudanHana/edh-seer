/** WHAT THE PILOT DECLINES, AND THE LOOPS AROUND THE WINDOWS (the review of the "activations run" unit, #1993; owner ruling 2026-12-22: a permanent is not sacrificed when a minor effect is all it gets). Real rows from Mongo at DERIVE 637 (`__fixtures__/activation-cards.json`, Divination's from `clause-run-cards.json`); the basics and the filler are hand-made. */
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { withTap } from "../../mana-test-support.js";
import type { DeckCard } from "../../types.js";
import { divinationRow } from "./__fixtures__/clause-rows.js";
import { planCard } from "./clause-plan.js";
import { NOTHING_DIES } from "./half-card.js";
import { EV_CAST, EV_DRAW, EV_ENTERS, EV_LAND_PLAY, EV_SACRIFICE } from "./events.js";
import { boardCheck, simulateLegacy, zoneCheck, type LegacyOptions } from "./legacy.js";

const fx = JSON.parse(readFileSync(new URL("./__fixtures__/activation-cards.json", import.meta.url), "utf8")) as Record<string, unknown>;
const real = (n: string): DeckCard => structuredClone(fx[n]) as DeckCard;
const times = (n: number, f: () => DeckCard): DeckCard[] => Array.from({ length: n }, f);
const plain = (name: string, typeLine: string, manaCost: string, manaValue: number, extra: Record<string, unknown> = {}): DeckCard => ({ card: { name, typeLine, oracleText: "", keywords: [], colors: [], colorIdentity: [], manaValue, manaCost, layout: "normal", ...extra }, tags: null }) as unknown as DeckCard;
const basics = (n: number, name: string, c: string): DeckCard[] => times(n, () => plain(name, `Basic Land — ${name}`, "", 0, { oracleText: `({T}: Add {${c}}.)`, producedMana: [c], colorIdentity: [c] }));
const forests = (n: number): DeckCard[] => basics(n, "Forest", "G");
const islands = (n: number): DeckCard[] => basics(n, "Island", "U");
type Trace = Parameters<NonNullable<LegacyOptions["clauseTrace"]>>[0];
const play = (deck: DeckCard[], extra: Partial<LegacyOptions> = {}): Trace[] => {
  const out: Trace[] = [];
  simulateLegacy(deck, { answers: new Set<string>(), protection: new Set<string>(), trials: 40, turns: 7, seed: 5, mulligan: false, memoCheck: true, forceTurn: 1, clauseTrace: (e: Trace) => { out.push(e); }, ...extra } as LegacyOptions);
  return out;
};
const emitted = (ev: readonly Trace[], event: number, card: string): Trace[] => ev.filter((e) => e.kind === "emit" && e.event === event && e.card === card);
const stepsOf = (ev: readonly Trace[], clause: string): Trace[] => ev.filter((e) => e.kind === "step" && e.clause === clause);
/** Every game's turns, each its own events in order. */
const turnsOf = (ev: readonly Trace[]): Trace[][] => { const m = new Map<string, Trace[]>(); for (const e of ev) { const k = `${e.trial}.${e.turn}`; const l = m.get(k); if (l === undefined) m.set(k, [e]); else l.push(e); } return [...m.values()]; };

beforeAll(() => { zoneCheck.on = true; boardCheck.on = true; });
afterAll(() => { zoneCheck.on = false; boardCheck.on = false; });

describe("a permanent is not sacrificed for a minor effect alone (owner ruling 2026-12-22)", () => {
  test.each([["Bottle Gnomes", 1], ["Omen of the Hunt", 3], ["Gingerbrute", 3], ["Instant Ramen", 3], ["Cankerbloom", 1]])("%s stays: clause %i is never used", (name, clause) => {
    const deck = [real(name), ...forests(39)];
    const ev = play(deck, { forceName: name });
    expect(emitted(ev, EV_ENTERS, name).length).toBeGreaterThan(20);
    expect(emitted(ev, EV_SACRIFICE, name)).toEqual([]);
    expect(stepsOf(ev, `${name}#${clause}`)).toEqual([]);
  });
  test("Nutrient Block is sacrificed: its own trigger draws a card as it goes to the graveyard", () => {
    const deck = [real("Nutrient Block"), ...forests(39)];
    const ev = play(deck, { forceName: "Nutrient Block" });
    expect(emitted(ev, EV_SACRIFICE, "Nutrient Block")).toHaveLength(40);
    expect(stepsOf(ev, "Nutrient Block#3").filter((e) => e.card === "draw")).toHaveLength(40);
  });
  test("a minor effect that costs no permanent still runs (Crystal Ball), and so does a sacrifice for more than one (Burnished Hart)", () => {
    const ball = play([real("Crystal Ball"), ...forests(39)], { forceName: "Crystal Ball" }), hart = play([real("Burnished Hart"), ...forests(39)], { forceName: "Burnished Hart" });
    expect(new Set(stepsOf(ball, "Crystal Ball#1").map((e) => e.trial)).size).toBe(40);
    expect(emitted(hart, EV_SACRIFICE, "Burnished Hart")).toHaveLength(40);
  });
});

describe("an ability the pilot always declines is a not-run row, by its own reason", () => {
  type Rows = { unhandled?: { card: string; clause: number; reason: string }[] };
  const rows = (deck: DeckCard[], card: string, extra: Partial<LegacyOptions> = {}): [number, string][] =>
    (simulateLegacy(deck, { answers: new Set<string>(), protection: new Set<string>(), trials: 1, turns: 1, seed: 5, reportUnhandled: true, ...extra } as LegacyOptions) as unknown as Rows).unhandled!.filter((r) => r.card === card).map((r) => [r.clause, r.reason]);
  const SOURCE = "declined: gives up a mana source", MINOR = "declined: gives up the permanent for a minor effect";
  test.each([["Mind Stone", 2], ["Commander's Sphere", 2]])("%s: given up for its card with an empty hand, so clause %i is no row; as a commander it is kept, and is one", (name, clause) => {
    expect(rows([real(name), ...forests(39)], name)).toEqual([]);
    expect(rows(forests(39), name, { alsoPrice: [real(name)] })).toEqual([[clause, SOURCE]]);
  });
  test.each([["Bottle Gnomes", 1, MINOR]])("%s: clause %i is one row, in the library, as two copies and as a commander", (name, clause, reason) => {
    expect(rows([real(name), ...forests(39)], name)).toEqual([[clause, reason]]);
    expect(rows([real(name), real(name), ...forests(38)], name)).toEqual([[clause, reason]]);
    expect(rows(forests(39), name, { alsoPrice: [real(name)] })).toEqual([[clause, reason]]);
  });
  test.each(["Nutrient Block", "Wayfarer's Bauble"])("%s: the pilot sacrifices it for a card or a land, so it is no row", (name) => {
    expect(rows([real(name), ...forests(39)], name)).toEqual([]);
  });
});

describe("an activation that would do nothing is declined", () => {
  test("Karn's Bastion proliferates only once a permanent of ours carries a counter (Chronomaton's)", () => {
    const alone = play([real("Karn's Bastion"), ...forests(39)], { forceName: "Karn's Bastion", turns: 8 });
    expect(stepsOf(alone, "Karn's Bastion#2")).toEqual([]);
    const ev = play([real("Karn's Bastion"), ...times(10, () => real("Chronomaton")), ...forests(29)], { forceName: "Karn's Bastion", turns: 9, trials: 60 });
    const uses = stepsOf(ev, "Karn's Bastion#2");
    expect(uses.length).toBeGreaterThan(10);
    for (const u of uses) expect(ev.slice(0, ev.indexOf(u)).some((e) => e.trial === u.trial && e.clause === "Chronomaton#1"), `trial ${u.trial} T${u.turn}`).toBe(true);
  });
  test("Gavony Township puts a counter on each creature only with a creature out", () => {
    const deck = (n: number): DeckCard[] => [real("Gavony Township"), ...times(n, () => plain("Bear", "Creature — Bear", "{0}", 0, { power: "2", toughness: "2" })), ...forests(14), ...basics(14, "Plains", "W")];
    expect(stepsOf(play(deck(0), { forceName: "Gavony Township" }), "Gavony Township#2")).toEqual([]);
    expect(stepsOf(play(deck(12), { forceName: "Gavony Township" }), "Gavony Township#2").length).toBeGreaterThan(10);
  });
  test("Naya Panorama with no basic it can find left in the library is not sacrificed: the land would be given up for nothing", () => {
    const ev = play([real("Naya Panorama"), ...islands(39)], { forceName: "Naya Panorama" });
    expect(emitted(ev, EV_ENTERS, "Naya Panorama").length).toBeGreaterThan(20);
    expect(emitted(ev, EV_SACRIFICE, "Naya Panorama")).toEqual([]);
  });
  test("Spectral Sailor does not draw from an empty library", () => {
    const ev = play([real("Spectral Sailor"), ...islands(13)], { forceName: "Spectral Sailor", turns: 10 });
    const draws = stepsOf(ev, "Spectral Sailor#3");
    expect(draws.length).toBeGreaterThan(20);
    expect(ev.some((e) => e.lib === 0 && e.turn < 10), "the library does run out").toBe(true);
    for (const d of draws) expect(d.lib, `trial ${d.trial} T${d.turn}`).toBeGreaterThan(0);
  });
});

describe("a loot that discards more than it draws is refused", () => {
  test("Bazaar of Baghdad and Magus of the Bazaar (draw two, discard three): their own reason; Merfolk Looter (one and one) runs", () => {
    for (const n of ["Bazaar of Baghdad", "Magus of the Bazaar"]) { const p = planCard(real(n), false, undefined, NOTHING_DIES); expect(p.run, n).toEqual([]); expect(p.reasons.get(1), n).toBe("step: discards more than it draws"); }
    expect(planCard(real("Merfolk Looter"), false, undefined, NOTHING_DIES).run).toHaveLength(1);
  });
});

describe("what an activation brings is used the same turn", () => {
  test("Expedition Map with the land drop unused: the land it finds is played", () => {
    const ev = play([real("Expedition Map"), ...times(24, () => plain("Wall", "Creature — Wall", "{9}", 9)), ...forests(15)], { forceName: "Expedition Map", forceTurn: 6, trials: 300 });
    let n = 0;
    for (const l of turnsOf(ev)) {
      const at = l.findIndex((e) => e.kind === "step" && e.clause === "Expedition Map#1" && e.card === "shuffle");
      if (at < 0 || l.slice(0, at).some((e) => e.kind === "emit" && e.event === EV_LAND_PLAY)) continue;
      n++;
      expect(l.slice(at).filter((e) => e.kind === "emit" && e.event === EV_LAND_PLAY), `trial ${l[0]!.trial} T${l[0]!.turn}`).toHaveLength(1);
    }
    expect(n).toBeGreaterThan(5);
  });
  test("a rock Archivist draws before the spells is cast at once", () => {
    const rock = (): DeckCard => withTap(plain("Free Rock", "Artifact", "{0}", 0, { oracleText: "{T}: Add {C}.", producedMana: ["C"] }), ["C"]);
    const ev = play([real("Archivist"), ...times(12, rock), ...islands(27)], { forceName: "Archivist", trials: 80 });
    let n = 0;
    for (const l of turnsOf(ev)) {
      const at = l.findIndex((e) => e.kind === "step" && e.clause === "Archivist#1");
      if (at < 0 || !(l[at + 1]?.kind === "emit" && l[at + 1]!.event === EV_DRAW && l[at + 1]!.card === "Free Rock")) continue;
      n++;
      expect(l.slice(at).some((e) => e.kind === "emit" && e.event === EV_CAST && e.card === "Free Rock"), `trial ${l[0]!.trial} T${l[0]!.turn}`).toBe(true);
    }
    expect(n).toBeGreaterThan(10);
  });
  test("Sakura-Tribe Elder drawn by a draw spell and cast is cracked before the plain spells, as one in the opening hand is", () => {
    const ev = play([...times(10, () => divinationRow("Free Draw", "{0}", 0)), ...times(10, () => real("Sakura-Tribe Elder")), ...times(8, () => plain("Free Bear", "Creature — Bear", "{0}", 0, { power: "2", toughness: "2" })), ...forests(22)], { trials: 200 });
    let n = 0;
    for (const l of turnsOf(ev)) {
      const cast = (card: string) => (e: Trace): boolean => e.kind === "emit" && e.event === EV_CAST && e.card === card;
      const draw = l.findIndex(cast("Free Draw")), elder = l.findIndex(cast("Sakura-Tribe Elder")), bear = l.findIndex(cast("Free Bear"));
      if (draw < 0 || elder < draw || bear < 0) continue;
      n++;
      const crack = l.findIndex((e) => e.kind === "step" && e.clause === "Sakura-Tribe Elder#1");
      expect(crack, `trial ${l[0]!.trial} T${l[0]!.turn}`).toBeGreaterThan(elder);
      expect(crack).toBeLessThan(bear);
    }
    expect(n).toBeGreaterThan(5);
  });
});
