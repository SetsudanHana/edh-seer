import { describe, expect, test } from "vitest";
import goldfishCards from "../../fixtures/goldfish-cards.json" with { type: "json" };
import { manaTags } from "../../mana-test-support.js";
import type { DeckCard } from "../../types.js";
import { BIT } from "../pay-fuzz-gen.js";
import type { PaySource } from "../pay-ledger.js";
import { commitStep } from "./commit.js";
import { canPayNow } from "./pay.js";
import { simulateLegacy, type HoldTurn, type LegacyOptions } from "./legacy.js";

/** H1 task 2: `holdUp: "held"` (spec 2.7 "The hold-up arm", 6.4 SYN-HOLD). The reserve R is the set of the cheapest held instants in hand that the hold board can pay; a non-held payment is allowed iff untapped whole sources can still pay one of them. */
const card = (name: string, typeLine: string, manaValue: number, manaCost?: string, tags: DeckCard["tags"] = null): DeckCard => ({
  card: { name, typeLine, oracleText: "", keywords: [], colors: [], manaValue, ...(manaCost ? { manaCost } : {}), ...(typeLine.startsWith("Basic Land") ? { producedMana: [name.startsWith("Island") ? "U" : "G"] } : {}) } as never,
  tags,
});
const many = (n: number, f: (i: number) => DeckCard): DeckCard[] => Array.from({ length: n }, (_, i) => f(i));
const forests = (n: number): DeckCard[] => many(n, (i) => card(`Forest ${i}`, "Basic Land — Forest", 0));
const islands = (n: number): DeckCard[] => many(n, (i) => card(`Island ${i}`, "Basic Land — Island", 0));
const instant = (name: string, cost: string, mv: number, n: number): DeckCard[] => many(n, () => card(name, "Instant", mv, cost, manaTags([])));
const vanilla = (n: number, cost = "{3}", mv = 3): DeckCard[] => many(n, (i) => card(`Vanilla ${i}`, "Creature — Bear", mv, cost));
const sol = (): DeckCard => structuredClone((goldfishCards as unknown as DeckCard[]).find((c) => c.card.name === "Sol Ring")!);
const you = { control: "you", token: null };
const drawer = (name: string, cost: string, mv: number): DeckCard => ({ ...card(name, "Sorcery", mv, cost), tags: { abilities: [{ kind: "on-cast", effect: { kind: "draw-card", subject: you }, amount: "2", repeats: "once" }], characteristics: { types: ["sorcery"], subtypes: [], colors: [], identity: [], cmc: mv, power: null, toughness: null, token: false, keywords: [] } } as never });
const freeDraw = (i: number): DeckCard => drawer(`Free Draw ${i}`, "{0}", 0);
const costedDraw = (i: number): DeckCard => drawer(`Costed Draw ${i}`, "{2}", 2);
const base = (names: string[], extra: Partial<LegacyOptions> = {}): LegacyOptions => ({ answers: new Set(names), protection: new Set<string>(), trials: 400, turns: 8, seed: 11, mulligan: false, clauses: false, ...extra } as LegacyOptions);
const json = (r: unknown): string => JSON.stringify(r, (_k, v) => (v instanceof Map ? [...v] : v instanceof Set ? [...v] : v));

/** The phase's committed taps, replayed under the hold the phase ended with (the way the ledger asks them): the hold sources left untapped. */
const left = (g: HoldTurn): PaySource[] => {
  const tapped = new Set<string>();
  let pool: number[] = [];
  for (const st of g.steps) {
    if (st.pips.length === 0) continue;
    const r = commitStep(st.pips, st.board.filter((x) => !tapped.has(x.key)), pool, g.hold.board.filter((x) => !tapped.has(x.key)), g.hold.costs);
    if (r === null) throw new Error(`T${g.turn}: the phase's own step is refused by its own hold`);
    for (const k of r.tapped) tapped.add(k);
    pool = r.pool;
  }
  return g.hold.board.filter((x) => !tapped.has(x.key));
};
const trace = (deck: DeckCard[], o: LegacyOptions): { turns: HoldTurn[]; res: ReturnType<typeof simulateLegacy> } => {
  const turns: HoldTurn[] = [];
  const res = simulateLegacy(deck, { ...o, holdTrace: (g) => turns.push({ ...g, steps: g.steps.slice(), hold: { board: g.hold.board.slice(), costs: g.hold.costs } }) });
  return { turns, res };
};

describe("holdUp held: SYN-HOLD (spec 6.4)", () => {
  const deck = [...forests(20), ...islands(17), ...instant("Counter U", "{U}", 1, 10), ...vanilla(52)];
  const o = base(["Counter U"], { holdUp: "held", doNothing: "perGame" });
  const held = trace(deck, o);
  test("with a Counter U in hand and an Island on the battlefield an Island stays untouched through the phase and the reserve is exactly one source", () => {
    let n = 0;
    for (const g of held.turns) {
      if (g.heldInstants.length === 0 || !g.hold.board.some((x) => x.colors === BIT.U)) continue;
      n++;
      expect(g.under, `trial ${g.trial} T${g.turn}`).toBe(false);
      expect(g.hold.costs).toEqual([[BIT.U]]);
      const rest = left(g);
      expect(rest.some((x) => x.colors === BIT.U), `trial ${g.trial} T${g.turn}: an Island is untouched`).toBe(true);
      expect(canPayNow([BIT.U], rest)).toBe(true);
    }
    expect(n).toBeGreaterThan(300);
  });
  test("with a Counter U in hand and no Island on the battlefield the reserve is 0 and the turn is under-reserved, and the result counts those turns", () => {
    let n = 0;
    const perTurn = Array<number>(8).fill(0);
    for (const g of held.turns) {
      const noIsland = !g.hold.board.some((x) => x.colors === BIT.U);
      if (g.heldInstants.length === 0 || !noIsland) { expect(g.under, `trial ${g.trial} T${g.turn}`).toBe(false); continue; }
      n++; perTurn[g.turn - 1]!++;
      expect(g.under).toBe(true);
      expect(g.hold.costs).toEqual([]);
    }
    expect(n).toBeGreaterThan(50);
    expect(held.res.underReserved).toEqual(perTurn);
    // The per-game form carries the same counts, one 0 or 1 per trial.
    expect(held.res.underReservedGames!.map((r) => r.reduce((a, b) => a + b, 0))).toEqual(perTurn);
    expect(held.res.underReservedGames!.every((r) => r.length === 400)).toBe(true);
  });
  test("firstHeldTurn[trial] is the first turn whose phase ended with a held instant in hand (0: none), the same turn the trace names", () => {
    const first = new Map<number, number>();
    for (const g of held.turns) if (g.heldInstants.length > 0 && !first.has(g.trial)) first.set(g.trial, g.turn);
    const f = held.res.firstHeldTurn!;
    expect(f).toHaveLength(400);
    for (let k = 0; k < 400; k++) expect(f[k], `trial ${k}`).toBe(first.get(k) ?? 0);
    expect(f.some((x) => x > 0) && f.some((x) => x === 0)).toBe(true);
    // present only under "held" with the per-game flag
    expect("firstHeldTurn" in trace(deck, base(["Counter U"], { holdUp: "held" })).res).toBe(false);
    expect("firstHeldTurn" in trace(deck, base(["Counter U"], { holdUp: 2, doNothing: "perGame" })).res).toBe(false);
  });
  test("before the first Counter U is in hand the record equals greedy's on every turn", () => {
    const greedy = trace(deck, base(["Counter U"], { holdUp: 0 }));
    const first = new Map<number, number>();
    for (const g of held.turns) if (g.heldInstants.length > 0 && !first.has(g.trial)) first.set(g.trial, g.turn);
    const gr = new Map(greedy.turns.map((g) => [`${g.trial}.${g.turn}`, g] as const));
    let compared = 0;
    for (const g of held.turns) {
      if (g.turn >= (first.get(g.trial) ?? Infinity)) continue;
      const w = gr.get(`${g.trial}.${g.turn}`)!;
      expect({ plays: g.plays, lands: g.landsOnBoard, steps: g.steps.map((s) => s.pips.join(".")) }, `trial ${g.trial} T${g.turn}`).toEqual({ plays: w.plays, lands: w.landsOnBoard, steps: w.steps.map((s) => s.pips.join(".")) });
      compared++;
    }
    expect(compared).toBeGreaterThan(1000);
    // It can fail: from the first Counter U on, the arms differ somewhere.
    let differ = 0;
    for (const g of held.turns) { const w = gr.get(`${g.trial}.${g.turn}`)!; if (g.turn >= (first.get(g.trial) ?? Infinity) && g.plays !== w.plays) differ++; }
    expect(differ).toBeGreaterThan(50);
  });
});

describe("holdUp held: identity with greedy where nothing is held", () => {
  const strip = (r: Record<string, unknown>): string => { const { underReserved: _u, underReservedGames: _g, firstHeldTurn: _f, ...rest } = r; return json(rest); };
  test.each([
    ["no held card at all", [...forests(18), ...islands(8), ...vanilla(40), ...vanilla(33, "{1}{G}", 2)], [] as string[]],
    ["held sorceries only (a held sorcery reserves nothing)", [...forests(18), ...islands(8), ...many(10, () => card("Wrath U", "Sorcery", 2, "{U}{U}", manaTags([]))), ...vanilla(63)], ["Wrath U"]],
  ])("%s: the held result is the holdUp 0 result, every field", (_n, deck, names) => {
    const a = simulateLegacy(deck, base(names, { holdUp: 0, doNothing: "perGame", cardsAvailable: "perGame" }));
    const b = simulateLegacy(deck, base(names, { holdUp: "held", doNothing: "perGame", cardsAvailable: "perGame" }));
    expect(strip(b as never)).toBe(strip(a as never));
    expect(b.underReserved).toEqual(Array(8).fill(0));
    expect("underReserved" in a).toBe(false);
  });
  test("held needs pay pool and committed taps, and no trace", () => {
    const d = [...forests(10), ...vanilla(20)];
    for (const bad of [{ pay: "ledger" }, { taps: "hindsight" }, { e2Trace: () => {} }, { commitCounter: true }] as Partial<LegacyOptions>[]) expect(() => simulateLegacy(d, base([], { holdUp: "held", ...bad }))).toThrow(/held/);
  });
});

describe("holdUp held: what R is", () => {
  test("a held {U}{U} instant reserves two Islands, never a Sol Ring (it makes no blue)", () => {
    const deck = [sol(), ...islands(8), ...forests(14), ...instant("Counter UU", "{U}{U}", 2, 10), ...vanilla(65)];
    const { turns, res } = trace(deck, base(["Counter UU"], { holdUp: "held", trials: 600 }));
    let two = 0, solOnly = 0;
    for (const g of turns) {
      if (g.heldInstants.length === 0) continue;
      const islandsUp = g.hold.board.filter((x) => x.colors === BIT.U).length;
      if (islandsUp >= 2) { two++; expect(g.hold.costs).toEqual([[BIT.U, BIT.U]]); expect(left(g).filter((x) => x.colors === BIT.U).length).toBeGreaterThanOrEqual(2); }
      else { expect(g.under, "one Island and a Sol Ring pay no {U}{U}").toBe(true); if (g.hold.board.some((x) => x.colors === BIT.C)) solOnly++; }
    }
    expect(two).toBeGreaterThan(100);
    expect(solOnly).toBeGreaterThan(10);
    expect(res.underReserved!.reduce((a, b) => a + b, 0)).toBeGreaterThan(0);
  });
  test("drawing a {U} instant while holding a {2}{U} one shrinks the reserve", () => {
    const deck = [...islands(14), ...forests(8), ...instant("Counter 3", "{2}{U}", 3, 8), ...instant("Counter 1", "{U}", 1, 8), ...vanilla(61, "{4}", 4)];
    const { turns } = trace(deck, base(["Counter 3", "Counter 1"], { holdUp: "held", trials: 600 }));
    let shrunk = 0, three = 0, one = 0;
    const by = new Map<string, HoldTurn>();
    for (const g of turns) by.set(`${g.trial}.${g.turn}`, g);
    for (const g of turns) {
      if (g.under || g.heldInstants.length === 0) continue;
      const names = new Set(g.heldInstants);
      if (names.has("Counter 1")) { one++; expect(g.hold.costs).toEqual([[BIT.U]]); } else { three++; expect(g.hold.costs).toEqual([[BIT.U, "any", "any"]]); }
      const prev = by.get(`${g.trial}.${g.turn - 1}`);
      if (prev && prev.hold.costs.length === 1 && prev.hold.costs[0]!.length === 3 && g.hold.costs[0]!.length === 1) shrunk++;
    }
    expect(one).toBeGreaterThan(100);
    expect(three).toBeGreaterThan(100);
    expect(shrunk).toBeGreaterThan(10);
  });
  test("a held {X}{U} instant reserves at X = 1: one generic and the {U}", () => {
    const deck = [...islands(12), ...forests(10), ...instant("Counter X", "{X}{U}", 1, 8), ...vanilla(69, "{4}", 4)];
    const { turns } = trace(deck, base(["Counter X"], { holdUp: "held", trials: 300 }));
    const seen = turns.filter((g) => g.heldInstants.length > 0 && !g.under);
    expect(seen.length).toBeGreaterThan(100);
    for (const g of seen) expect(g.hold.costs).toEqual([[BIT.U, "any"]]);
  });
});

describe("holdUp held: the reserve changes inside a phase with the hand (memo keys carry R)", () => {
  // A free draw spell that finds a cheaper instant after the first check of the phase.
  // On three lands (an Island and two Forests) with a {2}{U} instant held a {2} draw spell is not payable (all three lands are the reserve); once the free draw finds the {U} instant it is. The same board, the same steps and the same cost are asked twice with another R.
  const deck = [...islands(6), ...forests(10), ...instant("Counter 3", "{2}{U}", 3, 6), ...instant("Counter 1", "{U}", 1, 6), ...many(6, freeDraw), ...many(6, costedDraw), ...vanilla(49, "{4}", 4)];
  test("the reserve inside one phase follows a mid-phase draw, and memoCheck finds no stale memo", () => {
    const o = base(["Counter 3", "Counter 1"], { holdUp: "held", trials: 3000, doNothing: "perGame", landsInHand: "perGame", heldManaUp: "perGame", cardsAvailable: "perGame", neverCastable: "perGame" });
    const a = simulateLegacy(deck, { ...o, memoCheck: true });
    expect(json(a)).toBe(json(simulateLegacy(deck, o)));
  }, 120_000);
});

describe("holdUp held: R is judged on the board the turn's committed steps leave", () => {
  // The reviewer's case: a {U} draw spell taps the Island; it draws a held {U} instant; a held {G}{G} instant is in hand. The whole board pays {U}, but the Island is already spent, so the reserve cannot be {U}.
  const deck = [...islands(6), ...forests(14), ...instant("Counter GG", "{G}{G}", 2, 6), ...instant("Counter U", "{U}", 1, 8), ...many(8, (i) => drawer(`Draw U ${i}`, "{U}", 1)), ...many(30, (i) => card(`Vanilla G ${i}`, "Creature — Bear", 1, "{G}"))];
  const o = base(["Counter GG", "Counter U"], { holdUp: "held", trials: 4000, turns: 6 });
  const { turns, res } = trace(deck, o);
  test("in every phase the committed steps replay under the phase's final R, or the phase is marked under-reserved", () => {
    let replayed = 0, marked = 0;
    for (const g of turns) {
      if (g.under) { marked++; expect(g.hold.costs, `trial ${g.trial} T${g.turn}`).toEqual([]); continue; }
      replayed++;
      left(g); // throws if the phase's own step is refused by its own hold
    }
    expect(replayed).toBeGreaterThan(5000);
    expect(marked).toBeGreaterThan(300);
    expect(res.underReserved!.reduce((a, b) => a + b, 0)).toBeGreaterThanOrEqual(marked);
  });
  test("memoCheck finds no stale memo on this deck: the reserve memo is keyed on the committed steps too (a step taps the Island the held {U} instant would have used)", () => {
    const m = { ...o, trials: 1500, doNothing: "perGame" } as LegacyOptions;
    expect(json(simulateLegacy(deck, { ...m, memoCheck: true }))).toBe(json(simulateLegacy(deck, m)));
  }, 120_000);
  test("a cheaper off-colour instant drawn after a colour-bound step is not the reserve: R is the dearer one the board still pays, or empty with the turn under-reserved, and a later {G} play is still made", () => {
    let dearer = 0, empty = 0;
    for (const g of turns) {
      const uStep = g.steps.findIndex((s) => s.pips.length === 1 && s.pips[0] === BIT.U);
      if (!g.heldInstants.includes("Counter U") || uStep < 0 || g.hold.board.filter((x) => x.colors === BIT.U).length !== 1) continue;
      // the whole board pays {U}, the Island is spent by the step
      if (!g.steps.slice(uStep + 1).some((s) => s.pips.length === 1 && s.pips[0] === BIT.G)) continue;
      expect(g.hold.costs, `trial ${g.trial} T${g.turn}`).not.toEqual([[BIT.U]]);
      if (g.under) { empty++; expect(g.hold.costs).toEqual([]); } else { dearer++; expect(g.hold.costs).toEqual([[BIT.G, BIT.G]]); }
    }
    expect(dearer + empty).toBeGreaterThan(20);
  });
});

describe("holdUp held: a held protection spell that is not an instant reserves nothing", () => {
  test("it plays identically to holdUp 0", () => {
    const deck = [...forests(18), ...islands(8), ...many(10, () => card("Ward U", "Enchantment", 2, "{U}{U}", manaTags([]))), ...vanilla(63)];
    const o = (holdUp: LegacyOptions["holdUp"]): LegacyOptions => ({ ...base([], { holdUp, doNothing: "perGame" }), protection: new Set(["Ward U"]) });
    const strip = (r: Record<string, unknown>): string => { const { underReserved: _u, underReservedGames: _g, firstHeldTurn: _f, ...rest } = r; return json(rest); };
    const a = simulateLegacy(deck, o(0)), b = simulateLegacy(deck, o("held"));
    expect(strip(b as never)).toBe(strip(a as never));
    expect(b.underReserved).toEqual(Array(8).fill(0));
  });
});

describe("holdUp held: a set the choice asks is paid as one joint step, so payability is monotone in it (precon/BuiltFromScratch_C14 crashed)", () => {
  const mountains = (n: number): DeckCard[] => many(n, (i) => ({ ...card(`Mountain ${i}`, "Basic Land — Mountain", 0), card: { ...card(`Mountain ${i}`, "Basic Land — Mountain", 0).card, producedMana: ["R"] } as never }));
  const named = (n: string): DeckCard => structuredClone((goldfishCards as unknown as DeckCard[]).find((c) => c.card.name === n)!);
  const spell = (name: string, cost: string, mv: number, n: number): DeckCard[] => many(n, () => card(name, "Artifact", mv, cost));
  // Red lands, colourless rocks, a {R}{R}{1} held instant and spells of {3}, {1}{R}, {1}, {R}{R}: the greedy tap of a generic step takes red lands a later {R} step and the reserve then need.
  const mixes: DeckCard[][] = [0, 1, 2, 3, 4, 5].map((k) => [...mountains(14 + k * 2), named("Sol Ring"), named("Prismatic Lens"), ...instant("Red Counter", "{R}{R}{1}", 3, 8), ...spell("Tome", "{3}", 3, 6), ...spell("Welder", "{1}{R}", 2, 6), ...spell("Bauble", "{1}", 1, 4), ...spell("Hellkite", "{R}{R}", 2, 4), ...vanilla(60 - 2 * k)]);
  test("no game of 6 red-and-rocks decks crashes under held (the choice asks sets whose verdicts must agree between its two phases)", () => {
    for (const [k, deck] of mixes.entries()) expect(() => simulateLegacy(deck, base(["Red Counter"], { holdUp: "held", trials: 600, turns: 14, seed: 100 + k }))).not.toThrow();
  }, 120_000);
});

describe("holdUp held: a step keeps the taps it was committed with (spec 2.7: tapped permanents are state, never re-planned)", () => {
  // One Island, many Forests; a {1} draw spell that finds Counter U AFTER it tapped. {1} is paid with the Island (no held instant was in hand: the plain choice, ties by board position), so the Island is committed, the turn is under-reserved and a {G}{G} spell is cast. A replay that re-plans the draw under R = {U} taps a Forest instead, judges R payable and refuses {G}{G}.
  const deck = [...islands(1), ...forests(30), ...instant("Counter U", "{U}", 1, 8), ...many(10, (i) => drawer(`Cheap Draw ${i}`, "{1}", 1)), ...many(10, (i) => card(`GG Bear ${i}`, "Creature — Bear", 2, "{G}{G}")), ...vanilla(8)];
  const held = trace(deck, base(["Counter U"], { holdUp: "held", doNothing: "perGame", trials: 8000, turns: 6, seed: 21 }));
  test("a Counter U drawn after the Island was committed leaves the turn under-reserved and the {G}{G} spell is cast", () => {
    let n = 0, cast = 0;
    for (const g of held.turns) {
      const first = g.steps[0];
      if (first === undefined || first.pips.length !== 1 || first.pips[0] !== "any" || g.openHeld !== 0 || !g.heldInstants.includes("Counter U")) continue;
      const tap = commitStep(first.pips, first.board, [], g.hold.board, []);
      const island = g.hold.board.find((x) => x.colors === BIT.U);
      if (tap === null || island === undefined || !tap.tapped.includes(island.key)) continue;
      n++;
      expect(g.under, `trial ${g.trial} T${g.turn}: the Island is committed`).toBe(true);
      expect(g.hold.costs).toEqual([]);
      if (g.steps.some((st) => st.pips.length === 2 && st.pips.every((p) => p === BIT.G))) cast++;
    }
    expect(n).toBeGreaterThan(10);
    expect(cast).toBeGreaterThan(0);
  }, 120_000);
});

describe("holdUp held: every committed step carries taps, decided on the hold board the choice judged it on (a cast permanent can turn a gated source on)", () => {
  const withMana = (name: string, typeLine: string, produced: string[]): DeckCard => ({ ...card(name, typeLine, 0), card: { ...card(name, typeLine, 0).card, producedMana: produced } as never });
  const spire = (goldfishCards as unknown as DeckCard[]).find((c) => c.card.name === "Spire of Industry")!;
  // Spire of Industry makes any colour only while its controller has an artifact: a {G}{G} artifact spell turns it on, and the held {G} instant leans on it.
  const deck = [...many(6, () => structuredClone(spire)), ...many(14, (i) => withMana(`Forest ${i}`, "Basic Land — Forest", ["G"])), ...many(8, (i) => withMana(`Volcanic ${i}`, "Land — Island Mountain", ["U", "R"])), ...instant("Counter G", "{G}", 1, 8), ...instant("Answer 1G", "{1}{G}", 2, 8), ...many(15, (i) => card(`GG Golem ${i}`, "Artifact", 2, "{G}{G}")), ...many(15, (i) => card(`Ponder ${i}`, "Sorcery", 1, "{1}"))];
  test("no committed step with pips is bare and no source is tapped by two steps (memoCheck says the same)", () => {
    const o = base(["Counter G", "Answer 1G"], { holdUp: "held", doNothing: "perGame", trials: 2000, turns: 8, seed: 7 });
    const { turns } = trace(deck, o);
    let steps = 0, bare = 0, clash = 0;
    for (const g of turns) {
      const seen = new Set<string>();
      let bad = false;
      for (const st of g.steps) {
        if (st.pips.length === 0) continue;
        steps++;
        const taps = (st as { taps?: { tapped: readonly string[] } }).taps;
        if (taps === undefined) { bare++; continue; }
        for (const k of taps.tapped) { if (seen.has(k)) bad = true; seen.add(k); }
      }
      if (bad) clash++;
    }
    expect(steps).toBeGreaterThan(3000);
    expect({ bare, clash }).toEqual({ bare: 0, clash: 0 });
    expect(() => simulateLegacy(deck, { ...o, trials: 500, memoCheck: true })).not.toThrow();
  }, 180_000);
});

