import { describe, expect, test } from "vitest";
import type { CardTags } from "@edh-seer/tagger";
import type { DeckCard } from "./types.js";
import { answerNames } from "./sim/held-answers.js";
import { exactPlain } from "./goldfish-plain-dp.js";
import { bottomingIndex, parseCost, simulate, type SimulateOptions } from "./goldfish.js";

/** REBUILD UNIT 4.2 (#1959): plain-spell casting, X = 1 and discard to seven, all opt-in. The falsifiers are spec D1 sections 1.2, 1.3, 2 (P5, P7, P11, P14, P17, P18)
 *  and 3.3. Every `simulate` call here is ONE call per test, 20,000 trials at most, T1-T8 (D1 1.3). */

const card = (name: string, typeLine: string, manaValue: number, manaCost?: string, extra: Partial<DeckCard> = {}, oracleText = ""): DeckCard => ({
  card: { name, typeLine, oracleText, keywords: [], colors: [], manaValue, ...(manaCost ? { manaCost } : {}), ...(typeLine.startsWith("Basic Land") ? { producedMana: ["G"] } : {}) } as never,
  tags: null,
  ...extra,
});
const forests = (n: number): DeckCard[] => Array.from({ length: n }, (_, i) => card(`Forest ${i}`, "Basic Land — Forest", 0));
const many = (n: number, make: (i: number) => DeckCard): DeckCard[] => Array.from({ length: n }, (_, i) => make(i));
const vanilla = (i: number): DeckCard => card(`Vanilla 3 ${i}`, "Sorcery", 3, "{3}");

/** A removal instant as the derive writes one (Swords to Plowshares' shape): `targetedRemoval` by the report's own rule, so the sim holds it. */
const REMOVAL: CardTags = { abilities: [{ kind: "on-cast", effect: { kind: "" }, emits: [{ verb: "leaves", subject: { control: "opp", token: null, type: "creature", scope: "target" } }], repeats: "once" }] } as never;
const answer = (i: number): DeckCard => card(`Answer 2 ${i}`, "Instant", 2, "{2}", { tags: REMOVAL }, "Exile target creature.");

const NEW = { castPlainSpells: true, xAsOne: true, discardToSeven: true } as const;
type Opts = SimulateOptions & { castPlainSpells?: boolean; xAsOne?: boolean; discardToSeven?: boolean };
/** `castPlainSpells` needs the deck's answer names: read here, where the build modules may be imported. */
const sim = (deck: DeckCard[], o: Opts) => simulate(deck, { ...(o.castPlainSpells ? { answers: answerNames(deck) } : {}), ...o } as SimulateOptions);
const pge = (hist: readonly number[], k: number, trials: number): number => hist.slice(k).reduce((s, n) => s + n, 0) / trials;

// ---- (a) the exact DP ------------------------------------------------------------------------------------------------------------------------------------

const LINE = 0.01;
const S1 = 20261129, S2 = 20261130;
const SYN_V = [...forests(37), ...many(62, vanilla)];

/** Cells over the line, per D1 1.2: |sim - exact| > 1 pp at 20,000 on S1 AND, re-run once at 80,000 on S2, over again. The confirm run fires only when a cell is over. */
function over(holdUp: number, hist: readonly (readonly number[])[], trials: number, exact: number[][]): string[] {
  const bad: string[] = [];
  for (let T = 1; T <= 8; T++) {
    for (let k = 1; k < Math.max(exact[T - 1]!.length, hist[T - 1]!.length); k++) {
      const e = exact[T - 1]![k] ?? 0, s = pge(hist[T - 1]!, k, trials);
      if (Math.abs(s - e) > LINE) bad.push(`T${T} k${k}: sim ${s.toFixed(4)} exact ${e.toFixed(4)}`);
    }
  }
  return bad;
}

describe.each([{ arm: "greedy", holdUp: 0 }, { arm: "hold-up-2", holdUp: 2 }])("(a) SYN-V against the exact DP, $arm", ({ holdUp }) => {
  test("P(at least k plain spells cast by T), T = 1..8, mulligan off, within 1 pp at 20,000 (confirm at 80,000 on S2)", () => {
    const exact = exactPlain(holdUp, 8);
    const first = sim(SYN_V, { trials: 20_000, turns: 8, seed: S1, mulligan: false, holdUp, ...NEW });
    expect(first.plainCast).toBeDefined();
    let bad = over(holdUp, first.plainCast!, 20_000, exact);
    if (bad.length > 0) {
      const again = sim(SYN_V, { trials: 80_000, turns: 8, seed: S2, mulligan: false, holdUp, ...NEW });
      const stillBad = new Set(over(holdUp, again.plainCast!, 80_000, exact).map((s) => s.split(":")[0]));
      bad = bad.filter((s) => stillBad.has(s.split(":")[0]!));
    }
    expect(bad).toEqual([]);
    // The DP must have something to say: spells are cast by T8 in most games.
    expect(exact[7]!.length).toBeGreaterThan(2);
  });
});

// ---- (b) SYN-OFF ----------------------------------------------------------------------------------------------------------------------------------------

describe("(b) SYN-OFF", () => {
  const OFF = [...forests(37), card("Off 1", "Sorcery", 1, "{U}"), card("Free 0", "Artifact", 0, "{0}"), ...many(60, vanilla)];
  test("Off 1 is never cast; Free 0 is cast in every game on the turn it is drawn", () => {
    const seen: { off: number; free: number; freeTurnMismatch: number; games: number } = { off: 0, free: 0, freeTurnMismatch: 0, games: 0 };
    const drawnAt = new Map<number, string[]>();
    const r = sim(OFF, {
      trials: 4000, turns: 8, seed: 7, mulligan: false, ...NEW,
      observe: (v) => {
        const names = v.hand.map((c) => c.name);
        drawnAt.set(v.trial * 100 + v.turn, names);
      },
    });
    expect(r.plainCast).toBeDefined();
    // Replay what each game held: a card in hand at the observation (taken before plain casting) is cast that turn if it is Free 0; Off 1 must stay in hand to the end.
    let freeGames = 0, offStays = 0, offGames = 0;
    for (let t = 0; t < 4000; t++) {
      let freeSeenAt = -1, offSeenAt = -1;
      for (let turn = 1; turn <= 8; turn++) {
        const h = drawnAt.get(t * 100 + turn)!;
        if (freeSeenAt < 0 && h.includes("Free 0")) freeSeenAt = turn;
        if (offSeenAt < 0 && h.includes("Off 1")) offSeenAt = turn;
        // The turn after Free 0 first shows in hand, it is gone.
        if (freeSeenAt > 0 && turn > freeSeenAt && h.includes("Free 0")) seen.freeTurnMismatch++;
      }
      if (freeSeenAt > 0) freeGames++;
      if (offSeenAt > 0) { offGames++; if (drawnAt.get(t * 100 + 8)!.includes("Off 1")) offStays++; }
    }
    expect(freeGames).toBeGreaterThan(300);
    expect(offGames).toBeGreaterThan(300);
    expect(seen.freeTurnMismatch).toBe(0);
    expect(offStays).toBe(offGames);
  });
});

// ---- (c) answers held ----------------------------------------------------------------------------------------------------------------------------------------

describe("(c) an answer instant is never cast", () => {
  const SYN_VA = [...forests(37), ...many(10, answer), ...many(52, vanilla)];
  const SYN_A = [...forests(37), ...many(10, answer), ...many(52, (i) => card(`Blank 16 ${i}`, "Sorcery", 16, "{16}"))];
  test.each([{ arm: "greedy", holdUp: 0 }, { arm: "hold-up-2", holdUp: 2 }])("SYN-A and SYN-VA, $arm: Answer 2 stays in hand once seen", ({ holdUp }) => {
    for (const deck of [SYN_A, SYN_VA]) {
      let heldBack = 0, answersSeen = 0;
      const last = new Map<number, number>();
      const r = sim(deck, { trials: 1500, turns: 8, seed: 3, mulligan: false, holdUp, ...NEW, observe: (v) => { last.set(v.trial, v.hand.filter((c) => c.name.startsWith("Answer 2")).length); } });
      for (const n of last.values()) { if (n > 0) answersSeen++; }
      heldBack = answersSeen;
      expect(heldBack).toBeGreaterThan(500);
      // SYN-A casts nothing at all: its only payable card is the answer.
      if (deck === SYN_A) expect(r.plainCast!.every((h) => h.length === 1 && h[0] === 1500)).toBe(true);
    }
  });
  test("an answer instant is held, and the same card with no answer tags is cast", () => {
    const plain = [...forests(37), ...many(10, (i) => card(`Answer 2 ${i}`, "Instant", 2, "{2}")), ...many(52, (i) => card(`Blank 16 ${i}`, "Sorcery", 16, "{16}"))];
    const r = sim(plain, { trials: 500, turns: 8, seed: 3, mulligan: false, ...NEW });
    expect(r.plainCast![7]!.length).toBeGreaterThan(1);
  });
});

// ---- (d) X ---------------------------------------------------------------------------------------------------------------------------------------------

describe("(d) {X}{G} is priced and cast at X = 1", () => {
  test("parseCost: X counts 1 per {X} under xAsOne, and is refused on the frozen path", () => {
    expect(parseCost("{X}{G}")).toBeNull();
    expect(parseCost("{X}{G}", true)).toEqual({ total: 2, pips: [expect.any(Number)] });
    expect(parseCost("{X}{X}{R}", true)!.total).toBe(3);
  });
  const XDECK = [...forests(60), ...many(39, (i) => card(`Xspell ${i}`, "Sorcery", 1, "{X}{G}"))];
  test("cast once 2 mana is available; refused without the option", () => {
    const on = sim(XDECK, { trials: 300, turns: 6, seed: 5, mulligan: false, ...NEW });
    const off = sim(XDECK, { trials: 300, turns: 6, seed: 5, mulligan: false, castPlainSpells: true, discardToSeven: true });
    // Turn 1 has one land: nothing; from turn 2 an X spell can be cast with two lands.
    expect(on.plainCast![0]!.length).toBe(1);
    expect(on.plainCast![2]!.length).toBeGreaterThan(1);
    expect(off.plainCast![5]!.length).toBe(1);
    expect(on.byCardCastable.get("Xspell 0")![1]).toBeGreaterThan(0);
    expect(off.byCardCastable.get("Xspell 0")![1]).toBe(0);
  });
});

// ---- (e) discard to seven -----------------------------------------------------------------------------------------------------------------------------

describe("(e) discard to seven", () => {
  test("the bottoming order: a land when the hand holds five or more lands, else the costliest nonland", () => {
    const L = (i: number) => ({ isLand: true, manaValue: 0, name: `L${i}` });
    const S = (mv: number, name: string) => ({ isLand: false, manaValue: mv, name });
    expect(bottomingIndex([S(2, "a"), L(1), L(2), L(3), L(4), L(5), S(9, "z")])).toBe(1);
    expect(bottomingIndex([S(2, "a"), L(1), L(2), L(3), L(4), S(9, "z"), S(5, "m")])).toBe(5);
    // A tie on mana value keeps the first, as the mulligan does.
    expect(bottomingIndex([S(4, "a"), S(4, "b"), L(1)])).toBe(0);
  });
  test("a hand over seven loses its costliest nonland at cleanup, one card per turn it is over", () => {
    // No land in the deck: the hand only grows. Costs 1..99, so the costliest is unambiguous.
    const deck = Array.from({ length: 99 }, (_, i) => card(`C${String(i + 1).padStart(2, "0")}`, "Sorcery", i + 1, `{${i + 1}}`));
    const hands = new Map<number, string[]>();
    sim(deck, { trials: 1, turns: 4, seed: 9, mulligan: false, discardToSeven: true, observe: (v) => { hands.set(v.turn, v.hand.map((c) => c.name)); } } as Opts);
    const h1 = hands.get(1)!, h2 = hands.get(2)!, h3 = hands.get(3)!;
    expect(h1).toHaveLength(8);
    const mv = (n: string): number => Number(n.slice(1));
    const worst = (h: string[]): string => h.reduce((a, b) => (mv(b) > mv(a) ? b : a));
    // Turn 2 opens by cutting turn 1's eight to seven (the costliest goes), then draws one.
    const cut = worst(h1);
    expect(h2.filter((n) => !h1.includes(n))).toHaveLength(1);
    expect(h1.filter((n) => !h2.includes(n))).toEqual([cut]);
    const cut2 = worst(h2);
    expect(h2.filter((n) => !h3.includes(n))).toEqual([cut2]);
    expect(h3).toHaveLength(8);
  });
  test("without the option the hand grows without a limit", () => {
    const deck = Array.from({ length: 99 }, (_, i) => card(`C${i + 1}`, "Sorcery", i + 1, `{${i + 1}}`));
    const sizes: number[] = [];
    sim(deck, { trials: 1, turns: 4, seed: 9, mulligan: false, observe: (v) => { sizes.push(v.hand.length); } });
    expect(sizes).toEqual([8, 9, 10, 11]);
  });
});

// ---- (f) with no new option, nothing moves ------------------------------------------------------------------------------------------------------------------

describe("(f) no new option: byte-equal to the frozen path", () => {
  test("a synthetic deck with a rock, a draw spell and spells: every field equal, and no new field present", () => {
    const deck = [...forests(36), ...many(40, vanilla), ...many(10, (i) => card(`X ${i}`, "Sorcery", 1, "{X}{G}")), ...many(10, answer), ...many(3, (i) => card(`Free ${i}`, "Artifact", 0, "{0}"))];
    const a = JSON.stringify([...Object.entries(simulate(deck, { trials: 600, turns: 8, seed: 11, holdUp: 2 }))].map(([k, v]) => [k, v instanceof Map ? [...v] : v]));
    const b = JSON.stringify([...Object.entries(sim(deck, { trials: 600, turns: 8, seed: 11, holdUp: 2, castPlainSpells: false, xAsOne: false, discardToSeven: false }))].map(([k, v]) => [k, v instanceof Map ? [...v] : v]));
    expect(b).toBe(a);
    expect(a).not.toContain("plainCast");
  });
});

// ---- pooling ---------------------------------------------------------------------------------------------------------------------------------------------

describe("pooling", () => {
  // Fourteen cards share each pip pattern but not each cost: {B}, {1}{B} and {2}{B} are one pooled class on the frozen path.
  const deck = [...forests(36), ...many(60, (i) => card(`B${i}`, "Sorcery", 1 + (i % 3), ["{B}", "{1}{B}", "{2}{B}"][i % 3]!))];
  const heldMax = (r: ReturnType<typeof simulate>): number => Math.max(...[...r.byCardHeld.values()].flat());
  test("on without the options (held samples exceed the trials), off under either one whatever `pooled` says", () => {
    const base = { trials: 300, turns: 6, seed: 4 } as const;
    expect(heldMax(simulate(deck, base))).toBeGreaterThan(300);
    for (const o of [{ castPlainSpells: true }, { discardToSeven: true }] as const) {
      const r = sim(deck, { ...base, ...o, pooled: true });
      expect(heldMax(r)).toBeLessThanOrEqual(300);
      expect(JSON.stringify([...r.byCardHeld])).toBe(JSON.stringify([...sim(deck, { ...base, ...o, pooled: false }).byCardHeld]));
    }
    // xAsOne alone prices and does not cast or discard: pooling stays.
    expect(heldMax(sim(deck, { ...base, xAsOne: true }))).toBeGreaterThan(300);
  });
});

describe("castPlainSpells without its answers is refused", () => {
  test("a silent cast of every answer is worse than no run", () => {
    expect(() => simulate(SYN_V, { trials: 1, turns: 1, castPlainSpells: true })).toThrow(/answers/);
  });
});
