/** `sim-cycling-compare-run.ts` and `-watch.ts` (#1993): made-up decks are sound and every check is asked; the pieces of a deck are the deck; and a fault put into what the engine TELLS is caught by its own line. A play that is wrong and truly told: `sim-cycling-compare-plant.test.ts`. */
import { describe, expect, test, vi } from "vitest";
import { ASKS, FAULTS, joinDeck, soundness, type Ask, type CyclingDeck, type Fault } from "./sim-cycling-compare-core.js";
import { DECKS, dry, found, N, smallDecks } from "./sim-cycling-compare-decks.js";
import { PLANTS } from "./sim-cycling-compare-plants.js";
import { countersMoved, pieceRun, wholeRun, type Planted } from "./sim-cycling-compare-run.js";
import { run } from "./sim-cycling-compare-worker.js";

vi.setConfig({ testTimeout: 120_000 });
const all = Object.fromEntries(Object.entries(DECKS).map(([k, f]) => [k, dry(f())])) as Record<keyof typeof DECKS, CyclingDeck>;

describe("made-up decks", () => {
  test.each(Object.keys(DECKS) as (keyof typeof DECKS)[])("%s is sound, and every moved game begins with a card cycled", (k) => {
    expect(found(all[k])).toEqual({});
    for (const r of all[k].rows) expect([r.unexplained, r.moved > 0]).toEqual([0, k !== "plain"]);
  });
  test("between them they ask every check but the engine's own of a cost beside mana", () => {
    const never = (Object.keys(ASKS) as Ask[]).filter((k) => Object.values(all).every((d) => d.asked[k] === 0));
    expect(never).toEqual(["engine: payment made whole (extraCheck)"]);
  });
  test("the cards that print cycling and are left out are named with the reason", () => {
    expect(all.plain.touched).toEqual([]);
    expect(all.plain.out).toEqual([{ name: "Decree of Pain", why: "its own trigger hits our board" }, { name: "Shark Typhoon", why: "an {X} in the cost" }]);
    expect(all.tokens.out).toEqual([{ name: "Slice and Dice", why: "a held answer" }]);
  });
});

describe("a deck in pieces", () => {
  test("they are the games of the whole, and one that is not is caught", () => {
    const d = DECKS.lands(), whole = wholeRun(d, 300), pieces = [{ from: 0, n: 250 }, { from: 250, n: 50 }].map((p) => pieceRun(d, p, 300, undefined)), r = joinDeck(whole, pieces);
    expect(found(r)).toEqual({});
    expect(r.rows.map((x) => x.games)).toEqual([300, 300]);
    expect(found(joinDeck(whole, [pieces[0]!, { ...pieceRun(d, { from: 249, n: 50 }, 300, undefined), from: 250 }]))).toHaveProperty("product");
  });
  test("a measured run holds each piece to the dry pass, and gives figures", () => {
    const d = DECKS.lands(), was = all.lands.digests, ok = pieceRun(d, { from: 0, n: N }, N, was), bad = pieceRun(d, { from: 0, n: N }, N, { ...was, "greedy on from 0": "0" });
    expect([ok.faults.replay.n, bad.faults.replay.first]).toEqual([0, ["greedy on from game 0"]]);
    const f = ok.rows[0]!.figures!;
    expect(f.pooled!["cards cycled"].now).toBeGreaterThan(0);
    expect(f.moved!["cards seen by T10"].d).toBeGreaterThan(0);
    expect(all.lands.rows[0]!.figures).toBeUndefined();
  });
  test("a worker past its time begins nothing", () => {
    expect(run({ deck: 0, key: "k", trials: 5, until: 1 }, smallDecks())).toEqual({ key: "k" });
    expect(run({ deck: 7, key: "k", trials: 5, piece: { from: 0, n: 5 } }, smallDecks()).row).toHaveProperty("piece");
  });
});

/** A fault for the lines that no wrong play of the engine's plants gives. */
const TOLD: { says: string; fault: Fault; deck: keyof typeof DECKS; planted: Planted }[] = [
  { says: "a found card of another kind", fault: "found", deck: "finders", planted: { sight: (e) => [e.how === "found-hand" ? { ...e, card: "Mid 0" } : e] } },
  { says: "a search with no shuffle", fault: "found", deck: "finders", planted: { clause: (e) => (e.kind === "emit" && e.event === 17 ? [] : [e]) } },
  { says: "a discard heard twice", fault: "trigger", deck: "hearers", planted: { clause: (e) => (e.kind === "fire" ? Array.from({ length: 13 }, () => e) : [e]) } },
  { says: "a discard heard by a card that names none", fault: "trigger", deck: "hearers", planted: { clause: (e) => [e.kind === "fire" ? { ...e, clause: "Mid 0#1" } : e] } },
  { says: "a discard heard by a card that names another kind", fault: "trigger", deck: "hearers", planted: { clause: (e) => [e.kind === "fire" ? { ...e, clause: "Creature Hearer#1" } : e] } },
  { says: "a \"when you cycle\" that ran", fault: "own", deck: "spells", planted: { clause: (e) => (e.kind === "step" && e.clause?.endsWith("#cycling") === true ? [e, { ...e, clause: e.clause.replace("#cycling", "#2") }] : [e]) } },
  { says: "a second payment before the discard", fault: "mana", deck: "lands", planted: { spend: (e) => [e, { ...e, pips: ["any"] }] } },
  { says: "a card that is left out", fault: "refused", deck: "lands", planted: { cycling: (e) => [e.when === "cycle" ? { ...e, card: "Decree of Pain" } : e] } },
  { says: "a land in hand and none played", fault: "drop", deck: "lands", planted: { raw: (g) => ({ ...g, played: 0 }) } },
  { says: "no library", fault: "empty", deck: "lands", planted: { raw: (g) => ({ ...g, library: [] }) } },
  { says: "a cycling that is not read", fault: "reading", deck: "lands", planted: { hide: (r) => (r.name === "Barren Moor" ? { ...r, cycles: undefined as never } : r) } },
  { says: "a cycling read for another cost", fault: "reading", deck: "spells", planted: { hide: (r) => (r.cycles === undefined ? r : { ...r, cycles: { ...r.cycles, cost: 1, pips: ["any"] } }) } },
  { says: "mana that is not there", fault: "mana", deck: "lands", planted: { cycling: (e) => [{ ...e, mana: () => ({ from: [], holds: [] }) }] } },
  { says: "more mana than the board prints", fault: "mana", deck: "lands", planted: { spend: (e) => [{ ...e, pips: [...e.pips, ...Array<"any">(12).fill("any")] }] } },
  { says: "a bound", fault: "bound", deck: "lands", planted: { throws: "legacy: more than 1000 activations at T3" } },
  { says: "a check of the engine", fault: "check", deck: "lands", planted: { throws: "legacy: the hand is not the hand" } },
  { says: "a deck said to cycle nothing that plays otherwise", fault: "same", deck: "lands", planted: { blind: true } },
  { says: "checks that change the game", fault: "product", deck: "lands", planted: { deaf: true } },
  { says: "a spell put on the stack twice", fault: "casts", deck: "lands", planted: { puts: 2 } },
];
describe("a fault in what is told is caught by its line", () => {
  test.each(TOLD)("$says", ({ fault, deck, planted }) => { expect(found(all[deck])).not.toHaveProperty(fault); expect(Object.keys(found(dry(DECKS[deck](), planted)))).toContain(fault); });
  test("a moved game with no cycling seen is unexplained", () => {
    const r = dry(DECKS.lands(), { unseen: true });
    expect(r.rows[0]!.unexplained).toBe(r.rows[0]!.moved);
    expect(soundness([r], false).filter((g) => !g.pass).map((g) => g.rule)).toEqual(["R2 every moved game is explained"]);
  });
  test("a game moved by its count of short turns alone has no other counter that differs, in any turn", () => {
    const a = { mana: [1, 2, 3], underReserved: [0, 0, 0], firstHeldTurn: [2] };
    expect([countersMoved(a, { ...a, underReserved: [0, 1, 0] }), countersMoved(a, { ...a, underReserved: [0, 1, 0], mana: [1, 2, 4] }), countersMoved(a, { ...a, underReserved: [0, 1, 0], firstHeldTurn: [3] })]).toEqual([["underReserved"], ["mana", "underReserved"], ["firstHeldTurn", "underReserved"]]);
  });
  test("an arm that `memoCheck` plays otherwise is played without it, and listed", () => {
    const r = dry(DECKS.lands(), { memo: true });
    expect([found(r), r.allowed.memo]).toEqual([{}, { "greedy on": 1, "hold-up on": 1 }]);
  });
  test("every line of a fault has one planted, here or in the engine", () => {
    const has = new Set<string>([...TOLD.map((x) => x.fault), ...Object.values(PLANTS).map((p) => p.fault), "replay"]);
    expect(Object.keys(FAULTS).filter((k) => !has.has(k))).toEqual([]);
  });
});
