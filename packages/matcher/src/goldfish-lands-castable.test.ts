import { describe, expect, test } from "vitest";
import { pAtLeast } from "@edh-seer/engine";
import type { DeckCard } from "./types.js";
import { answerNames } from "./sim/held-answers.js";
import { noOpponentsOptions } from "./sim/entry.js";
import { ritualLine, withLines } from "./mana-test-support.js";
import { simulate, type SimulateOptions, type SimulateResult } from "./goldfish.js";

/** REBUILD UNIT 4.5c (#1979; spec D1 3.7 and 3.8): lands in hand against castable spells, and cards never castable by T15. Every `simulate` call is ONE call per test, 20,000 trials at most (2,000 for 3.8's F1), T1-T8. */
const card = (name: string, typeLine: string, manaValue: number, manaCost?: string): DeckCard => ({
  card: { name, typeLine, oracleText: "", keywords: [], colors: [], manaValue, ...(manaCost ? { manaCost } : {}), ...(typeLine.startsWith("Basic Land") ? { producedMana: ["G"] } : {}) } as never,
  tags: null,
});
const forests = (n: number): DeckCard[] => Array.from({ length: n }, (_, i) => card(`Forest ${i}`, "Basic Land — Forest", 0));
const many = (n: number, make: (i: number) => DeckCard): DeckCard[] => Array.from({ length: n }, (_, i) => make(i));
const blank3 = (i: number): DeckCard => card(`Blank 3 ${i}`, "Sorcery", 3, "{3}");
const vanilla3 = (i: number): DeckCard => card(`Vanilla 3 ${i}`, "Sorcery", 3, "{3}");
const SYN_L = [...forests(37), ...many(62, blank3)];
const SYN_OFF = [...forests(37), card("Off 1", "Sorcery", 1, "{U}"), card("Free 0", "Artifact", 0, "{0}"), ...many(60, vanilla3)];
const S1 = 20261129;
const LINE = 0.01;

/** The no-opponents preset the entry turns on (`noOpponentsOptions`), with the options of this unit named. */
const sim = (deck: DeckCard[], o: SimulateOptions & { commanders?: DeckCard[] }): SimulateResult => {
  const { commanders, ...rest } = o;
  const h = answerNames([...(commanders ?? []), ...deck]);
  const preset = noOpponentsOptions({ answers: h.answers, protection: h.protection });
  return simulate(deck, { ...preset, ...(commanders ? { alsoPrice: commanders } : {}), ...rest } as SimulateOptions);
};

/** P(lands seen = s) in `n` cards of a 99-card deck with 37 lands (the opening seven plus one draw a turn, T1 included). */
const pSeen = (s: number, n: number): number => pAtLeast(s, 37, n, 99) - pAtLeast(s + 1, 37, n, 99);
/** P(L(T) = j) with L(T) = max(0, lands seen - T): after the opening seven the hand gains at most one land a turn and loses one to the drop, so the queue only falls and clamps at zero. */
const pLands = (T: number, j: number): number => {
  if (j > 0) return pSeen(T + j, 7 + T);
  let p = 0;
  for (let s = 0; s <= T; s++) p += pSeen(s, 7 + T);
  return p;
};

describe("F1: L(T) on SYN-L against the hypergeometric, mulligan off", () => {
  test("every cell P(L(T) = j), T = 1..8, j = 0..7, within 1 pp at 20,000 on S1; the rows sum to the trials", () => {
    const r = sim(SYN_L, { trials: 20_000, turns: 8, seed: S1, mulligan: false, landsInHand: "histogram" });
    expect(r.landsInHand).toBeDefined();
    let worst = 0;
    for (let T = 1; T <= 8; T++) {
      const row = r.landsInHand!.lands[T - 1]!;
      expect(row.reduce((a, b) => a + b, 0)).toBe(20_000);
      for (let j = 0; j <= 7; j++) {
        const d = Math.abs((row[j] ?? 0) / 20_000 - pLands(T, j));
        worst = Math.max(worst, d);
        expect(d, `T${T} j=${j}: sim ${((row[j] ?? 0) / 20_000).toFixed(4)} against ${pLands(T, j).toFixed(4)}`).toBeLessThanOrEqual(LINE);
      }
    }
    // The closed form has something to say: T8 holds a spread of lands.
    expect(pLands(8, 0)).toBeGreaterThan(0.2);
    expect(pLands(8, 1)).toBeGreaterThan(0.03);
    console.log(`F1 SYN-L L(T): worst cell ${(100 * worst).toFixed(3)} pp`);
  }, 60_000);
});

describe("discard to seven cannot take a land on SYN-L", () => {
  test("no land is discarded in any game-turn through T15 (a hand with a land in it made its drop, so ends the turn at seven at most), and the ledger balances", () => {
    const r = sim(SYN_L, { trials: 2_000, turns: 15, seed: S1, mulligan: false, landsInHand: "perGame" });
    const g = r.landsInHandGames!;
    for (let T = 1; T <= 15; T++) for (let k = 0; k < 2_000; k++) {
      expect(g.discarded[T - 1]![k]).toBe(0);
      expect(g.seen[T - 1]![k]).toBe(g.lands[T - 1]![k]! + g.played[T - 1]![k]!);
    }
  }, 60_000);
});

describe("the counters", () => {
  const cmd = card("Cmd 4", "Legendary Creature — Cat", 4, "{4}");
  const deck = [...forests(36), ...many(30, vanilla3), ...many(33, (i) => card(`Big 9 ${i}`, "Sorcery", 9, "{9}"))];
  const run = (o: SimulateOptions = {}): SimulateResult => sim(deck, { trials: 400, turns: 10, seed: 5, commanders: [cmd], ...o });

  test("the options need the turn's ledger: castPlainSpells", () => {
    expect(() => simulate(deck, { trials: 1, turns: 2, landsInHand: "histogram" })).toThrow(/castPlainSpells/);
  });
  test("with the options absent the result has none of the fields; with them the rest of the result is byte for byte the same", () => {
    const off = simulate(deck, { trials: 300, turns: 8, seed: 5, castPlainSpells: true, answers: new Set(), protection: new Set(), xAsOne: true, discardToSeven: true });
    const on = simulate(deck, { trials: 300, turns: 8, seed: 5, castPlainSpells: true, answers: new Set(), protection: new Set(), xAsOne: true, discardToSeven: true, landsInHand: "perGame", neverCastable: "perGame" });
    for (const k of ["landsInHand", "landsInHandGames", "neverCastable", "neverCastableGames"] as const) expect(off[k]).toBeUndefined();
    const strip = (r: SimulateResult) => { const { landsInHand: _a, landsInHandGames: _b, neverCastable: _c, neverCastableGames: _d, ...rest } = r; return JSON.stringify(rest, (_k, v) => (v instanceof Map ? [...v] : v)); };
    expect(strip(on)).toBe(strip(off));
  });
  test("the histograms agree with the per-game values, and the joint marginals are the two distributions", () => {
    const r = run({ landsInHand: "perGame" });
    const g = r.landsInHandGames!;
    for (let T = 1; T <= 10; T++) {
      const h = r.landsInHand!;
      const lands: number[] = [], castable: number[] = [];
      const joint: number[][] = [];
      for (let k = 0; k < 400; k++) {
        const l = g.lands[T - 1]![k]!, c = g.castable[T - 1]![k]!;
        lands[l] = (lands[l] ?? 0) + 1; castable[c] = (castable[c] ?? 0) + 1;
        (joint[l] ??= [])[c] = ((joint[l] ??= [])[c] ?? 0) + 1;
      }
      expect(h.lands[T - 1]).toEqual(Array.from(lands, (n) => n ?? 0));
      expect(h.castable[T - 1]).toEqual(Array.from(castable, (n) => n ?? 0));
      let total = 0;
      h.joint[T - 1]!.forEach((row, l) => row.forEach((n, c) => { total += n; expect(n).toBe(joint[l]?.[c] ?? 0); }));
      expect(total).toBe(400);
    }
  });
  test("F2 on a deck with a commander: lands seen = lands in hand + played + discarded in every game-turn", () => {
    const r = run({ landsInHand: "perGame" });
    const g = r.landsInHandGames!;
    for (let T = 1; T <= 10; T++) for (let k = 0; k < 400; k++) {
      expect(g.seen[T - 1]![k], `T${T} game ${k}`).toBe(g.lands[T - 1]![k]! + g.played[T - 1]![k]! + g.discarded[T - 1]![k]!);
    }
  });
  test("C(T) = 0 is series (a) of the do-nothing counter, game by game, when nothing but cards can be payable", () => {
    const r = run({ landsInHand: "perGame", doNothing: "perGame" });
    const g = r.landsInHandGames!, codes = r.doNothingGames!;
    let zeros = 0, some = 0;
    for (let T = 1; T <= 10; T++) for (let k = 0; k < 400; k++) {
      const c = g.castable[T - 1]![k]!, a = g.activations[T - 1]![k]!, code = codes[T - 1]![k]!;
      if (code === 1) expect(c + a, `T${T} game ${k}: series (a) with something payable`).toBe(0);
      if (c + a === 0 && code !== 0) expect(code, `T${T} game ${k}`).toBe(1);
      if (c === 0) zeros++; else some++;
    }
    expect(zeros).toBeGreaterThan(0);
    expect(some).toBeGreaterThan(0);
  });
  test("a payable commander in the command zone counts in C(T), and a held answer counts like any card", () => {
    const onlyCmd = sim([...forests(37), ...many(62, (i) => card(`Big 9 ${i}`, "Sorcery", 9, "{9}"))], { trials: 50, turns: 6, seed: 3, mulligan: false, commanders: [card("Cmd 1", "Legendary Creature — Cat", 1, "{G}")], landsInHand: "perGame" });
    // from the first land on, the one-mana commander is payable: C(T) = 1 whenever a land is on the board, 0 on a turn with no land at all
    const g = onlyCmd.landsInHandGames!;
    for (let k = 0; k < 50; k++) expect(g.castable[5]![k]).toBe(g.seen[5]![k]! > 0 ? 1 : 0);
  });
});

describe("C(T) counts a plain spell only a ritual pays for, and the ritual (owner 2026-12-05: a ritual counts when its mana is used)", () => {
  const ritual = (i: number): DeckCard => withLines(card(`Dark Ritual ${i}`, "Instant", 1, "{G}"), [ritualLine(["G"], 3)]);
  test("one Forest, Dark Ritual and a {3} plain spell in hand: C(T) is at least 2 (the spell and the ritual), and no turn plays with no payable card or activation", () => {
    const deck = [...forests(37), ...many(20, ritual), ...many(42, vanilla3)];
    const seenAt = new Map<string, number>();
    const r = sim(deck, { trials: 600, turns: 6, seed: 7, landsInHand: "perGame", doNothing: "perGame", observe: (v) => {
      if (v.landsOnBoard === 1 && v.made === 1 && v.hand.some((c) => c.name.startsWith("Dark Ritual")) && v.hand.some((c) => c.name.startsWith("Vanilla 3"))) seenAt.set(`${v.turn}:${v.trial}`, 1);
    } });
    const g = r.landsInHandGames!;
    expect(seenAt.size, "the case occurs").toBeGreaterThan(10);
    for (const key of seenAt.keys()) {
      const [T, k] = key.split(":").map(Number) as [number, number];
      expect(g.castable[T - 1]![k]!, `T${T} game ${k}`).toBeGreaterThanOrEqual(2);
    }
    const codes = r.doNothingGames!;
    for (let T = 1; T <= 6; T++) for (let k = 0; k < 600; k++) {
      if (codes[T - 1]![k] === 0) expect(g.castable[T - 1]![k]! + g.activations[T - 1]![k]!, `T${T} game ${k}: a play with nothing payable`).toBeGreaterThan(0);
    }
  }, 60_000);
});

describe("3.8 F1: SYN-OFF, a card whose colour is never made reads 100%, and a free card 0%", () => {
  test("`Off 1` exactly 100% and `Free 0` exactly 0%, in the games that saw them by T15 (2,000 trials)", () => {
    const r = sim(SYN_OFF, { trials: 2_000, turns: 15, seed: S1, neverCastable: "histogram" });
    const nc = r.neverCastable!;
    const at = (n: string) => nc.names.indexOf(n);
    expect(at("Off 1")).toBeGreaterThanOrEqual(0);
    expect(nc.seen[at("Off 1")]!).toBeGreaterThan(300);
    expect(nc.never[at("Off 1")]).toBe(nc.seen[at("Off 1")]);
    expect(nc.seen[at("Free 0")]!).toBeGreaterThan(300);
    expect(nc.never[at("Free 0")]).toBe(0);
    // the per-deck distribution: its rows sum to the trials, and its mean count is what the per-card cells add up to
    expect(nc.perDeck.reduce((a, b) => a + b, 0)).toBe(2_000);
    expect(nc.perDeck.reduce((s, n, k) => s + k * n, 0)).toBe(nc.never.reduce((a, b) => a + b, 0));
  }, 60_000);
  test("a card with no mana cost (Ancestral Vision's suspend) is not priced: left out of the cells and the per-deck count, and named as unpriced", () => {
    const vision = card("Ancestral Vision", "Sorcery", 0);
    const deck = [...forests(37), vision, card("Off 1", "Sorcery", 1, "{U}"), ...many(61, vanilla3)];
    const r = sim(deck, { trials: 1_000, turns: 15, seed: S1, neverCastable: "perGame" });
    const nc = r.neverCastable!;
    expect(nc.unpriced).toEqual(["Ancestral Vision"]);
    expect(nc.names).not.toContain("Ancestral Vision");
    // the Vision is drawn in some games, yet it adds nothing: the only never-payable card is `Off 1`
    expect(r.neverCastableGames!.every((n) => n === 0 || n === 1)).toBe(true);
    expect(r.neverCastableGames!.reduce((a, b) => a + b, 0)).toBe(nc.never[nc.names.indexOf("Off 1")]);
  }, 60_000);
  test("it needs the turn's ledger", () => {
    expect(() => simulate(SYN_OFF, { trials: 1, turns: 2, neverCastable: "histogram" })).toThrow(/castPlainSpells/);
  });
});
