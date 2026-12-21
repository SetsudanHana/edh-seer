/** THE PILOT USES ACTIVATED ABILITIES (the "activations run" unit, T3 and T4, #1993; owner rulings 2026-12-21), behind `activations`. Real rows from Mongo at DERIVE 637 (`__fixtures__/activation-cards.json`); the basics, the vanilla creatures and the edited cards are hand-made and say so. Every game runs with the engine's own checks on: the zones (`zoneCheck`), the boards (`boardCheck`), the memos (`memoCheck`). */
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import type { DeckCard } from "../../types.js";
import { EV_DIES, EV_ENTERS, EV_SACRIFICE } from "./events.js";
import { boardCheck, simulateLegacy, zoneCheck, type LegacyOptions } from "./legacy.js";

const fx = JSON.parse(readFileSync(new URL("./__fixtures__/activation-cards.json", import.meta.url), "utf8")) as Record<string, unknown>;
const real = (n: string): DeckCard => structuredClone(fx[n]) as DeckCard;
const basic = (name: string, c: string): DeckCard => ({ card: { name, typeLine: `Basic Land — ${name}`, oracleText: `({T}: Add {${c}}.)`, keywords: [], colors: [], colorIdentity: [c], producedMana: [c], manaValue: 0, manaCost: "", layout: "normal" }, tags: null }) as unknown as DeckCard;
const forests = (n: number): DeckCard[] => Array.from({ length: n }, () => basic("Forest", "G"));
const islands = (n: number): DeckCard[] => Array.from({ length: n }, () => basic("Island", "U"));

type Trace = Parameters<NonNullable<LegacyOptions["clauseTrace"]>>[0];
interface Seen { turns: { trial: number; turn: number; lands: number; made: number; tappedNow: number }[]; events: Trace[] }
/** Plays `deck` with the activations on (`extra` says otherwise) and one named card drawn by turn 1. */
const play = (deck: DeckCard[], extra: Partial<LegacyOptions> = {}): Seen => {
  const out: Seen = { turns: [], events: [] };
  simulateLegacy(deck, {
    answers: new Set<string>(), protection: new Set<string>(), trials: 30, turns: 6, seed: 5, mulligan: false, memoCheck: true, activations: true, forceTurn: 1,
    observe: (g: { trial: number; turn: number; landsOnBoard: number; made: number; tappedNow: number }) => { out.turns.push({ trial: g.trial, turn: g.turn, lands: g.landsOnBoard, made: g.made, tappedNow: g.tappedNow }); },
    clauseTrace: (e: Trace) => { out.events.push(e); },
    ...extra,
  } as LegacyOptions);
  return out;
};
/** The distinct values of a turn over the games. */
const at = (s: Seen, turn: number, f: "lands" | "made" | "tappedNow"): number[] => [...new Set(s.turns.filter((x) => x.turn === turn).map((x) => x[f]))].sort((a, b) => a - b);
/** How often a clause's step ran, per game, on a turn. */
const steps = (s: Seen, clause: string, op: string, turn: number, trial: number): number => s.events.filter((e) => e.kind === "step" && e.clause === clause && e.card === op && e.turn === turn && e.trial === trial).length;
const TRIALS = Array.from({ length: 30 }, (_, i) => i);

beforeAll(() => { zoneCheck.on = true; boardCheck.on = true; });
afterAll(() => { zoneCheck.on = false; boardCheck.on = false; });

describe("window 1: before the spells, ramp that gives up no mana source, then free draws", () => {
  test("Wayfarer's Bauble among Forests: cast turn 1, cracked turn 2, four lands on turn 3; the land it finds enters tapped; off, three lands", () => {
    const deck = [real("Wayfarer's Bauble"), ...forests(39)];
    const s = play(deck, { forceName: "Wayfarer's Bauble" });
    expect([at(s, 1, "lands"), at(s, 2, "lands"), at(s, 3, "lands")]).toEqual([[1], [3], [4]]);
    expect(at(s, 2, "tappedNow")).toEqual([1]);
    expect([at(s, 2, "made"), at(s, 3, "made")]).toEqual([[2], [4]]);
    for (const t of TRIALS) expect(steps(s, "Wayfarer's Bauble#1", "search", 2, t)).toBe(1);
    const off = play(deck, { forceName: "Wayfarer's Bauble", activations: false });
    expect(at(off, 3, "lands")).toEqual([3]);
  });
  test("Burnished Hart: cast turn 3, two lands on turn 4", () => {
    const s = play([real("Burnished Hart"), ...forests(39)], { forceName: "Burnished Hart" });
    expect([at(s, 3, "lands"), at(s, 4, "lands"), at(s, 5, "lands")]).toEqual([[3], [6], [7]]);
  });
  test("Sakura-Tribe Elder: cast and cracked on turn 2, sacrificed and dead (its events fire before the land enters), out of play afterwards; the old branch is not live beside it, so one land and not two", () => {
    const deck = [real("Sakura-Tribe Elder"), ...forests(39)];
    const s = play(deck, { forceName: "Sakura-Tribe Elder" });
    expect([at(s, 2, "lands"), at(s, 3, "lands")]).toEqual([[3], [4]]);
    expect(at(s, 2, "tappedNow")).toEqual([1]);
    const game = s.events.filter((e) => e.trial === 0 && e.turn === 2 && e.kind === "emit" && [EV_SACRIFICE, EV_DIES, EV_ENTERS].includes(e.event)).map((e) => [e.event, e.card]);
    expect(game).toEqual([[EV_ENTERS, "Forest"], [EV_ENTERS, "Sakura-Tribe Elder"], [EV_SACRIFICE, "Sakura-Tribe Elder"], [EV_DIES, "Sakura-Tribe Elder"], [EV_ENTERS, "Forest"]]);
    expect(zoneCheck.board.some((p) => p.card?.name === "Sakura-Tribe Elder")).toBe(false);
    const off = play(deck, { forceName: "Sakura-Tribe Elder", activations: false });
    expect([at(off, 2, "lands"), at(off, 3, "lands")]).toEqual([[3], [4]]);
    expect(off.events.some((e) => e.kind === "emit" && e.event === EV_DIES)).toBe(false);
  });
  test("Merfolk Looter: nothing on the turn it enters (summoning sick), then one loot a turn", () => {
    const s = play([real("Merfolk Looter"), ...islands(39)], { forceName: "Merfolk Looter" });
    for (const t of TRIALS) expect([1, 2, 3, 4, 5].map((n) => [steps(s, "Merfolk Looter#1", "draw", n, t), steps(s, "Merfolk Looter#1", "discard", n, t)])).toEqual([[0, 0], [0, 0], [1, 1], [1, 1], [1, 1]]);
  });
  test("ramp is before the free draw: with a Hart and a Looter out, the search is resolved first", () => {
    const s = play([real("Burnished Hart"), ...Array.from({ length: 12 }, () => real("Merfolk Looter")), ...islands(27)], { forceName: "Burnished Hart", trials: 60 });
    let both = 0;
    for (let t = 0; t < 60; t++) for (let n = 1; n <= 6; n++) {
      const ops = s.events.filter((e) => e.trial === t && e.turn === n && e.kind === "step").map((e) => e.card);
      if (!ops.includes("search") || !ops.includes("draw")) continue;
      both++;
      expect(ops.indexOf("search")).toBeLessThan(ops.indexOf("draw"));
    }
    expect(both).toBeGreaterThan(5);
  });
  test("asked of committed taps in the pool arm only: hindsight taps and the ledger arm throw", () => {
    const deck = forests(20);
    expect(() => play(deck, { taps: "hindsight" })).toThrow(/activations is asked of the pool arm under committed taps only/);
    expect(() => play(deck, { pay: "ledger" })).toThrow(/activations is asked of the pool arm under committed taps only/);
    expect(() => play(deck, { taps: "hindsight", activations: false })).not.toThrow();
  });
});
