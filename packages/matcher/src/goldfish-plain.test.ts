import { describe, expect, test } from "vitest";
import { parseGate } from "@edh-seer/tagger/gate";
import type { CardTags } from "@edh-seer/tagger";
import type { DeckCard } from "./types.js";
import { answerNames } from "./sim/held-answers.js";
import { cellsOver, exactPlain } from "./goldfish-plain-dp.js";
import goldfishCards from "./fixtures/goldfish-cards.json" with { type: "json" };
import { fetchTags, ritualLine, tapFor, withLines, withTap } from "./mana-test-support.js";
import { activationCost, bottomingIndex, boardMemoCheck, drawOf, investCost, parseCost, colorMask, simulate, type SimulateOptions } from "./goldfish.js";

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
const sim = (deck: DeckCard[], o: Opts) => simulate(deck, { ...(o.castPlainSpells ? answerNames(deck) : {}), ...o } as SimulateOptions);

// ---- (a) the exact DP ------------------------------------------------------------------------------------------------------------------------------------

const LINE = 0.01;
const S1 = 20261129;
const SYN_V = [...forests(37), ...many(62, vanilla)];

describe.each([{ arm: "greedy", holdUp: 0 }, { arm: "hold-up-2", holdUp: 2 }])("(a) SYN-V against the exact DP, $arm", ({ holdUp }) => {
  test("P(at least k plain spells cast by T), T = 1..8, mulligan off, within 1 pp at 20,000 on S1 (a cell over the line is confirmed by `sim-dp-confirm`, an instrument)", () => {
    const exact = exactPlain(holdUp, 8);
    const first = sim(SYN_V, { trials: 20_000, turns: 8, seed: S1, mulligan: false, holdUp, ...NEW });
    expect(first.plainCast).toBeDefined();
    // D1 1.3: every confirm run is an instrument, so over the line here is a failure that names it, not a re-run inside `npm test`.
    expect(cellsOver(first.plainCast!, 20_000, exact, LINE), "over 1 pp on S1 at 20,000: run `npx tsx packages/instruments/src/sim-dp-confirm.ts` (S2 at 80,000) before reading this as a failure").toEqual([]);
    // The DP must have something to say: spells are cast by T8 in most games.
    expect(exact[7]!.length).toBeGreaterThan(2);
    // 20,000 trials is D1's fixed size, so the test is not shrunk; it took 11.7 s on the CI runner (Node 26), past vitest's 5 s default.
  }, 60_000);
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

// ---- review fixes (4.2 review) ---------------------------------------------------------------------------------------------------------------------------

/** A land by name with the colour it taps for, and a spell with a printed cost. */
const land = (name: string, type: string, colour: string): DeckCard => ({
  card: { name, typeLine: `Basic Land — ${type}`, oracleText: "", keywords: [], colors: [], manaValue: 0, producedMana: [colour] } as never, tags: null,
});

describe("the plain step keeps the colours the earlier steps paid", () => {
  test("two Islands, a green dork out, Birds cast for the dork's only G: {G} is NOT cast on that turn", () => {
    // Turn 1: Island, and the dork ({1}, makes {G}) is cast; {G} is unpayable. Turn 2: Island, three mana [U, U, G]; Birds ({1}{G}) takes the only G; then {G} would need a second one.
    // (Spending the turn's mana off the front of a unit list took the two Islands and left the G for {G}: a cast Birds had already used.)
    const dork = withTap({ card: { name: "Llanowar", typeLine: "Creature — Elf", oracleText: "", keywords: [], colors: [], manaValue: 1, manaCost: "{1}" } as never, tags: null }, ["G"], 1);
    const birds = withTap({ card: { name: "Birds", typeLine: "Creature — Bird", oracleText: "", keywords: [], colors: [], manaValue: 2, manaCost: "{1}{G}" } as never, tags: null }, ["C"], 1);
    const deck = [land("Island A", "Island", "U"), land("Island B", "Island", "U"), dork, birds, card("Plain G", "Sorcery", 1, "{G}")];
    const r = sim(deck, { trials: 20, turns: 3, seed: 1, mulligan: false, ...NEW });
    expect(r.plainCast![0]).toEqual([20]);
    expect(r.plainCast![1]).toEqual([20]);
    // turn 3: the G is free again (Birds was paid on turn 2), so the plain spell is cast
    expect(r.plainCast![2]).toEqual([0, 20]);
  });
});

describe("a card counts on the board once", () => {
  test("a {U} artifact is cast by the plain step on the turn an Island is down (it is no proxy off a lone Forest: the options have none), and is one artifact toward a two-artifact gate", () => {
    const art = { card: { name: "Trinket", typeLine: "Artifact", oracleText: "", keywords: [], colors: [], manaValue: 1, manaCost: "{U}" } as never, tags: null } as DeckCard;
    const dork = withLines({ card: { name: "Gate Dork", typeLine: "Creature — Elf", oracleText: "", keywords: [], colors: [], manaValue: 0, manaCost: "{0}" } as never, tags: null },
      [tapFor(["G"], { gate: parseGate("you control two or more artifacts") })]);
    const never = { card: { name: "Trinket Two", typeLine: "Artifact", oracleText: "", keywords: [], colors: [], manaValue: 30, manaCost: "{30}" } as never, tags: null } as DeckCard;
    const wantsG = card("Wants G", "Sorcery", 4, "{G}{G}{G}{G}");
    const deck = [land("Forest", "Forest", "G"), land("Island", "Island", "U"), dork, art, never, wantsG];
    const mana = (o: Opts): number[] => sim(deck, { trials: 5, turns: 6, seed: 2, mulligan: false, ...o }).manaAt.map((c) => c[0]!);
    // Forest first (the hand wants G): the frozen path proxies the {U} artifact on turn 1 colour-blind; under the options the plain step IS the cast, so it enters on turn 2, when the Island pays {U}, and only then (review of 05a153e7,
    // BLOCK 2: a proxy is paid outside the ledger and put onto the board what the plain step refused). Either way it is one artifact, which is not two: the dork never turns on, so the mana is the same.
    expect(mana(NEW)).toEqual(mana({}));
  });
});

describe("fastStart is not moved by plain casting, and a ritual is not a plain spell", () => {
  test("commander {4}: the burst counts the same turns with and without castPlainSpells", () => {
    const ritual = { ...withLines(card("Ritual", "Instant", 1, "{G}", {}, "Add {G}{G}{G}."), [ritualLine(["G"], 3)]), card: { name: "Ritual", typeLine: "Instant", oracleText: "Add {G}{G}{G}.", keywords: [], colors: [], manaValue: 1, manaCost: "{G}" } as never };
    // The vanilla costs {1}, which a Forest pays: the ritual is not needed for it, so it is not cast and the burst still has it.
    const deck = [...Array.from({ length: 5 }, (_, i) => land(`Forest ${i}`, "Forest", "G")), card("Vanilla 1", "Sorcery", 1, "{1}"), ritual];
    const cmd = card("Commander", "Legendary Creature — Elf", 4, "{4}");
    const base = { trials: 20, turns: 6, seed: 3, mulligan: false, alsoPrice: [cmd] } as const;
    const on = sim(deck, { ...base, ...NEW });
    const off = simulate(deck, base);
    expect(on.fastStart.get("Commander")).toEqual(off.fastStart.get("Commander"));
    expect(off.fastStart.get("Commander")!.some((p) => p > 0)).toBe(true);
    // the vanilla is cast, the ritual is not: no game ever casts two
    expect(on.plainCast![5]!.length).toBe(2);
  });
  test("a ritual spent on a plain spell is gone for the commander (owner 2026-12-05): a {2} spell on turn 1 takes the ritual, so the {4} commander starts later than the frozen burst's turn 2", () => {
    const ritual = { ...withLines(card("Ritual", "Instant", 1, "{G}", {}, "Add {G}{G}{G}."), [ritualLine(["G"], 3)]), card: { name: "Ritual", typeLine: "Instant", oracleText: "Add {G}{G}{G}.", keywords: [], colors: [], manaValue: 1, manaCost: "{G}" } as never };
    const deck = [...Array.from({ length: 5 }, (_, i) => land(`Forest ${i}`, "Forest", "G")), card("Vanilla 2", "Sorcery", 2, "{2}"), ritual];
    const cmd = card("Commander", "Legendary Creature — Elf", 4, "{4}");
    const base = { trials: 20, turns: 6, seed: 3, mulligan: false, alsoPrice: [cmd] } as const;
    const on = sim(deck, { ...base, ...NEW });
    const off = simulate(deck, base);
    expect(off.fastStart.get("Commander")![1]).toBeGreaterThan(0);
    expect(on.fastStart.get("Commander")![1]).toBe(0);
    expect(on.plainCast![0]).toEqual([0, 20]);
  });
});

describe("protection is held like an answer, and told apart from one", () => {
  const PROT: CardTags = { abilities: [{ kind: "on-cast", effect: { kind: "keyword-grant", subject: { control: "you", token: null, type: "creature", scope: "target" } }, grants: ["hexproof"], repeats: "once" }] } as never;
  const protection = (i: number): DeckCard => card(`Protect ${i}`, "Instant", 1, "{1}", { tags: PROT }, "Target creature you control gains hexproof until end of turn.");
  test("the name sets: protection is in `protection`, a removal instant in `answers`, neither in both", () => {
    const names = answerNames([protection(0), answer(0), vanilla(0)]);
    expect([...names.protection]).toEqual(["Protect 0"]);
    expect([...names.answers]).toEqual(["Answer 2 0"]);
  });
  test("a protection instant is never cast", () => {
    const deck = [...forests(37), ...many(10, protection), ...many(52, vanilla)];
    const names = answerNames(deck);
    expect(names.protection.size).toBe(10);
    const last = new Map<number, number>();
    const r = sim(deck, { trials: 800, turns: 8, seed: 3, mulligan: false, ...NEW, observe: (v) => { last.set(v.trial, v.hand.filter((c) => c.name.startsWith("Protect")).length); } });
    expect([...last.values()].filter((n) => n > 0).length).toBeGreaterThan(300);
    // casting needs both sets
    expect(() => simulate(deck, { trials: 1, turns: 1, castPlainSpells: true, answers: names.answers } as SimulateOptions)).toThrow(/protection/);
    expect(r.plainCast).toBeDefined();
  });
});

describe("discard comes after the end-step draw (CR 513, then 514.1)", () => {
  const tagged = (name: string, abilities: unknown[]): DeckCard => ({
    card: { name, typeLine: "Enchantment", oracleText: "", manaCost: "{0}", keywords: [], colors: [], manaValue: 0 } as never,
    tags: { abilities, characteristics: { types: ["enchantment"], subtypes: [], colors: [], identity: [], cmc: 0, power: null, toughness: null, token: false, keywords: [] } } as never,
  });
  const you = { control: "you", token: null };
  const engine = tagged("End Engine 0", [{ kind: "triggered", trigger: { verbs: ["end-step"], subject: you }, effect: { kind: "draw-card", subject: you }, amount: "1", repeats: "per-cycle" }]);
  test("an end-step draw engine with a full hand ends the turn at seven: the hand a turn later, after its one draw, is eight", () => {
    const deck = [engine, ...many(60, (i) => card(`Blank 16 ${i}`, "Sorcery", 16, "{16}"))];
    const sizes: number[] = [];
    sim(deck, { trials: 1, turns: 5, seed: 6, mulligan: false, discardToSeven: true, forceName: "End Engine 0", forceTurn: 1, observe: (v) => { sizes.push(v.hand.length); } });
    // turn 1: eight cards, the engine cast; then from turn 2 on, cleanup leaves seven and the draw step makes eight
    expect(sizes.slice(1)).toEqual([8, 8, 8, 8]);
  });
  test("without the option the end-step draw lands as it always did", () => {
    const deck = [engine, ...many(60, (i) => card(`Blank 16 ${i}`, "Sorcery", 16, "{16}"))];
    const sizes: number[] = [];
    sim(deck, { trials: 1, turns: 3, seed: 6, mulligan: false, forceName: "End Engine 0", forceTurn: 1, observe: (v) => { sizes.push(v.hand.length); } });
    expect(sizes).toEqual([7, 9, 11]);
  });
});

describe("the ledger under the options (owner ruling 2026-12-05)", () => {
  const spell = (name: string, mv: number, cost: string): DeckCard => card(name, "Sorcery", mv, cost);
  test("Sol Ring cannot pay for {G} and for itself off one Forest: turn 1 casts the Ring and NOT the {G} spell, turn 2 casts it", () => {
    const sol = withTap({ card: { name: "Sol Ring", typeLine: "Artifact", oracleText: "", keywords: [], colors: [], manaValue: 1, manaCost: "{1}" } as never, tags: null }, ["C"], 2);
    const deck = [land("Forest", "Forest", "G"), sol, spell("Plain G", 1, "{G}"), spell("Filler 20", 20, "{20}")];
    const r = sim(deck, { trials: 10, turns: 3, seed: 1, mulligan: false, ...NEW });
    expect(r.plainCast![0]).toEqual([10]);
    expect(r.plainCast![1]).toEqual([0, 10]);
    // the Ring was cast on turn 1: turn 2 has Forest plus the Ring's two
    expect(r.manaAt[1]).toEqual(Array(10).fill(3));
  });
  test("a rock that cannot be paid in colour is not cast, so it does not poison the turn: Island + Rock {G} + Plain {U} casts the Plain", () => {
    const rock = withTap({ card: { name: "Rock G", typeLine: "Artifact", oracleText: "", keywords: [], colors: [], manaValue: 1, manaCost: "{G}" } as never, tags: null }, ["C"], 1);
    const deck = [land("Island", "Island", "U"), rock, spell("Plain U", 1, "{U}")];
    const last = new Map<number, string[]>();
    const r = sim(deck, { trials: 10, turns: 2, seed: 1, mulligan: false, ...NEW, observe: (v) => { if (v.turn === 1) last.set(v.trial, v.hand.map((c) => c.name)); } });
    expect(r.plainCast![0]).toEqual([0, 10]);
    expect([...last.values()].every((h) => h.includes("Rock G"))).toBe(true);
  });
  test("an untapped fetched land pays for what comes after the fetch, never for the fetch: {G} fetch then {G} is cast; a fetch that costs two of one land is not", () => {
    const fetch = (cost: string, mv: number): DeckCard => ({ ...card("Fetch", "Sorcery", mv, cost, { tags: fetchTags({ reach: ["G"], tapped: false } as never) }), card: { name: "Fetch", typeLine: "Sorcery", oracleText: "Search your library for a basic land card, put it onto the battlefield, then shuffle.", keywords: [], colors: [], manaValue: mv, manaCost: cost } as never });
    // A FETCH FINDS A REAL LAND (owner 2026-12-06), so the library must hold one: ten Forests and ten {G} spells, the fetch forced into the opening hand; the one drop pays the fetch, the fetched Forest pays one spell.
    const ok = sim([fetch("{G}", 1), ...Array.from({ length: 10 }, () => spell("Plain G", 1, "{G}")), ...Array.from({ length: 10 }, (_, i) => land(`Forest ${i}`, "Forest", "G"))], { trials: 10, turns: 1, seed: 1, mulligan: false, forceName: "Fetch", forceTurn: 1, ...NEW });
    expect(ok.plainCast![0]).toEqual([0, 10]);
  });
});

describe("protection is held whatever its type", () => {
  const PROT: CardTags = { abilities: [{ kind: "on-cast", effect: { kind: "keyword-grant", subject: { control: "you", token: null, type: "creature", scope: "target" } }, grants: ["hexproof"], repeats: "once" }] } as never;
  test("a protection equipment is never cast, and an Aura is not either", () => {
    const equip = (i: number): DeckCard => card(`Greaves ${i}`, "Artifact — Equipment", 1, "{1}", { tags: PROT }, "Equipped creature has hexproof.");
    const deck = [...forests(37), ...many(10, equip), ...many(52, vanilla)];
    const names = answerNames(deck);
    expect(names.protection.size).toBe(10);
    const last = new Map<number, number>();
    sim(deck, { trials: 600, turns: 8, seed: 3, mulligan: false, ...NEW, observe: (v) => { last.set(v.trial, v.hand.filter((c) => c.name.startsWith("Greaves")).length); } });
    expect([...last.values()].filter((n) => n > 0).length).toBeGreaterThan(200);
    // the same cards with no protection tags are cast
    const plain = [...forests(37), ...many(10, (i) => card(`Greaves ${i}`, "Artifact — Equipment", 1, "{1}")), ...many(52, vanilla)];
    const seen = new Map<number, number>();
    sim(plain, { trials: 600, turns: 8, seed: 3, mulligan: false, ...NEW, observe: (v) => { seen.set(v.trial, v.hand.filter((c) => c.name.startsWith("Greaves")).length); } });
    expect([...seen.values()].filter((n) => n > 0).length).toBeLessThan(200);
  });
});

// ---- the review's third round: each is a case the first ledger got wrong (owner ruling 2026-12-05; the reference model, `sim/pay-reference.ts`, is what says what is right) -------------------------------------

describe("the ledger against the review's repros, in the simulation", () => {
  const real = (name: string, as?: string): DeckCard => {
    const hit = (goldfishCards as unknown as DeckCard[]).find((c) => c.card.name === name);
    expect(hit, `fixture for ${name}`).toBeDefined();
    const dc = structuredClone(hit!);
    if (as) dc.card.name = as;
    return dc;
  };
  const filler = (i: number): DeckCard => card(`F${i}`, "Sorcery", 30, "{30}");
  test("a bonus is on a source's tap only if it was out then: a Monument from an earlier turn does not pay a {C} rock cast this turn (six Islands, Monument, Sol Ring, {U}x6)", () => {
    const six = card("SixU", "Sorcery", 6, "{U}{U}{U}{U}{U}{U}");
    const deck = [...Array.from({ length: 6 }, () => land("Island", "Basic Land — Island", "U")), real("Forsaken Monument"), real("Sol Ring"), six, ...many(4, filler)];
    const rows = new Map<number, { src: string; hand: string[]; lands: number }[]>();
    sim(deck, { trials: 3000, turns: 9, seed: 2, mulligan: false, ...NEW, observe: (v) => { const r = rows.get(v.trial) ?? []; rows.set(v.trial, r); r.push({ src: v.sources.map((s) => `${s.mana}:${s.colors}`).join(","), hand: v.hand.map((c) => c.name), lands: v.landsOnBoard }); } });
    let over = 0, cast = 0;
    for (const r of rows.values()) for (let i = 1; i + 1 < r.length; i++) {
      const [prev, cur, next] = [r[i - 1]!, r[i]!, r[i + 1]!];
      const ringNow = cur.src.split(",").includes("2:32"), ringBefore = prev.src.split(",").includes("2:32");
      if (cur.hand.includes("SixU") && !next.hand.includes("SixU")) { cast++; if (ringNow && !ringBefore && cur.lands <= 6) over++; }
    }
    expect(cast, "the Six-U spell is cast in some games, so the count below means something").toBeGreaterThan(0);
    expect(over).toBe(0);
  });
  test("an amount gate is read at each step: Leafkin Druid gives its second {G} only to payments made after its gate held (Forest, 4 Islands, Leafkin, two {U} creatures, Bear {G}{G}, Elk {2}{G})", () => {
    const cr = (name: string, cost: string, mv: number): DeckCard => card(name, "Creature — Bear", mv, cost, { tags: null }, "");
    const withPower = (dc: DeckCard, p: string): DeckCard => ({ ...dc, card: { ...dc.card, power: p, toughness: p } as never });
    const isl = (): DeckCard => land("Island", "Basic Land — Island", "U");
    const deck = [land("Forest", "Basic Land — Forest", "G"), isl(), isl(), isl(), isl(), real("Leafkin Druid"), withPower(cr("U1", "{U}", 1), "1"), withPower(cr("U2", "{U}", 1), "1"), withPower(cr("Bear", "{G}{G}", 2), "2"), card("Elk", "Sorcery", 3, "{2}{G}")];
    const rows = new Map<number, { hand: string[] }[]>();
    sim(deck, { trials: 300, turns: 7, seed: 5, mulligan: false, ...NEW, observe: (v) => { const r = rows.get(v.trial) ?? []; rows.set(v.trial, r); r.push({ hand: v.hand.map((c) => c.name) }); } });
    let both = 0;
    for (const r of rows.values()) for (let i = 0; i + 1 < r.length; i++) {
      const [a, b] = [r[i]!.hand, r[i + 1]!.hand];
      if (a.includes("Bear") && a.includes("Elk") && !b.includes("Bear") && !b.includes("Elk") && !a.includes("U1") && !a.includes("U2") && !a.includes("Leafkin Druid")) both++;
    }
    expect(both).toBe(0);
  });
  test("the commander's burst is paid in colour under the options: Wastes, an Island, two Rock {U} and a {U} commander start at T2 in no game (the Island pays the first Rock)", () => {
    const rock = (n: string): DeckCard => withTap({ card: { name: n, typeLine: "Artifact", oracleText: "", keywords: [], colors: [], manaValue: 1, manaCost: "{U}" } as never, tags: null }, ["C"], 1);
    const cmd: DeckCard = { card: { name: "Cmdr", typeLine: "Legendary Creature — Wizard", oracleText: "", keywords: [], colors: ["U"], manaValue: 1, manaCost: "{U}", power: "1", toughness: "1" } as never, tags: null };
    const deck = [land("Wastes", "Basic Land — Wastes", "C"), land("Island", "Basic Land — Island", "U"), rock("Rock U"), rock("Rock U2"), ...many(3, (i) => card(`Big${i}`, "Sorcery", 20, "{20}"))];
    const on = sim(deck, { trials: 200, turns: 3, seed: 3, mulligan: false, alsoPrice: [cmd], ...NEW });
    const off = sim(deck, { trials: 200, turns: 3, seed: 3, mulligan: false, alsoPrice: [cmd] });
    expect(on.fastStart.get("Cmdr")![1]).toBe(0);
    // The frozen path reads it colour-blind, as it always did.
    expect(off.fastStart.get("Cmdr")![1]).toBeGreaterThan(0);
  });
  test("an activation and a put are paid in colour: {3}{U} is {3}{U}, Incubation Druid's Adapt is {3}{G}{G}, Pyramid's put {2}", () => {
    const u = colorMask(["U"]), g = colorMask(["G"]);
    expect(activationCost("{3}{U}, {T}", 4)).toEqual({ total: 4, pips: [u] });
    expect(activationCost("{3}{U}", 5)).toBeUndefined();
    expect(activationCost("{T}", 0)).toBeUndefined();
    const druid = real("Incubation Druid"), pyramid = real("Pyramid of the Pantheon");
    expect(investCost(druid.card.oracleText, 5)).toEqual({ total: 5, pips: [g, g] });
    expect(investCost(pyramid.card.oracleText, 2)).toEqual({ total: 2, pips: [] });
    expect(investCost(druid.card.oracleText, 4)).toBeUndefined();
  });
  test("a draw engine's activation carries its printed cost", () => {
    const you = { control: "you", token: null };
    const engine: DeckCard = {
      card: { name: "Sailor", typeLine: "Creature — Human", oracleText: "", manaCost: "{U}", keywords: [], colors: [], manaValue: 1 } as never,
      tags: { abilities: [{ kind: "activated", cost: "{3}{U}", effect: { kind: "draw-card", subject: you }, amount: "1", repeats: "repeatable" }], characteristics: { types: ["creature"], subtypes: [], colors: [], identity: [], cmc: 1, power: null, toughness: null, token: false, keywords: [] } } as never,
    };
    const d = drawOf(engine);
    expect(d?.activated?.mana).toBe(4);
    expect(d?.activated?.cost).toEqual({ total: 4, pips: [colorMask(["U"])] });
  });
});

// ---- temporary mana is not used for its own sake (owner ruling 2026-12-05) -------------------------------------------------------------------------------------------

describe("a ritual is cast only for a plain spell its mana pays for", () => {
  const rite = (colour = "R"): DeckCard => ({ ...withLines(card("Rite", "Instant", 1, `{${colour}}`, {}, `Add {${colour}}{${colour}}.`), [ritualLine([colour], 2)]), card: { name: "Rite", typeLine: "Instant", oracleText: `Add {${colour}}{${colour}}.`, keywords: [], colors: [], manaValue: 1, manaCost: `{${colour}}` } as never });
  const mountains = (n: number): DeckCard[] => Array.from({ length: n }, (_, i) => land(`Mountain ${i}`, "Mountain", "R"));
  /** The whole deck is the opening hand (it is smaller than seven): per turn, the names in hand when the turn's plays begin, and the plain spells cast. */
  const run = (deck: DeckCard[], turns: number): { hands: string[][]; plain: (number[] | undefined)[] } => {
    const hands: string[][] = [];
    const r = sim(deck, { trials: 6, turns, seed: 1, mulligan: false, ...NEW, observe: (v) => { if (v.trial === 0) hands[v.turn - 1] = v.hand.map((c) => c.name); } });
    return { hands, plain: r.plainCast! };
  };
  test("{R} -> {R}{R} with nothing else castable: not cast, and it stays in hand", () => {
    const { hands, plain } = run([...mountains(2), rite(), card("Big", "Sorcery", 20, "{20}")], 3);
    for (const t of [0, 1, 2]) expect(plain[t]).toEqual([6]);
    for (const t of [0, 1, 2]) expect(hands[t]).toContain("Rite");
  });
  test("the same ritual and a 3-MV spell with 2 lands: T1 casts neither, T2 casts the ritual and the spell, and the ritual leaves the hand", () => {
    const { hands, plain } = run([...mountains(2), rite(), card("Three", "Sorcery", 3, "{3}")], 3);
    expect(plain[0]).toEqual([6]);
    expect(plain[1]).toEqual([0, 6]);
    expect(hands[1]).toContain("Rite");
    expect(hands[2]).not.toContain("Rite");
    expect(hands[2]).not.toContain("Three");
  });
  test("the same ritual and a spell the lands already pay: the ritual is NOT cast", () => {
    const { hands, plain } = run([...mountains(2), rite(), card("One", "Sorcery", 1, "{1}")], 3);
    expect(plain[0]).toEqual([0, 6]);
    for (const t of [0, 1, 2]) expect(hands[t]).toContain("Rite");
  });
  test("a spell the ritual makes payable on turn 1 is cast on turn 1 (the ritual's two mana, one of them its own land's, is not the land)", () => {
    const { hands, plain } = run([...mountains(2), rite(), card("Two", "Sorcery", 2, "{2}")], 2);
    expect(plain[0]).toEqual([0, 6]);
    expect(hands[1]).not.toContain("Rite");
  });
  test("a ritual of the wrong colour does not enable a coloured spell: {R}{R} cannot pay {U}{U}", () => {
    const { hands, plain } = run([...mountains(2), rite(), card("Blue", "Sorcery", 3, "{U}{U}{U}")], 3);
    for (const t of [0, 1, 2]) expect(plain[t]).toEqual([6]);
    expect(hands[2]).toContain("Rite");
  });
  test("the ritual's mana cannot pay for the ritual: a 2-MV spell with one land and a {R} ritual needs the land for the ritual (ritual then {2} from its two mana)", () => {
    // One land: {R} to the ritual, {R}{R} to the 2-MV spell. A 3-MV spell cannot be paid from RR.
    const ok = run([...mountains(1), rite(), card("Two", "Sorcery", 2, "{2}")], 1);
    expect(ok.plain[0]).toEqual([0, 6]);
    const no = run([...mountains(1), rite(), card("Three", "Sorcery", 3, "{3}")], 1);
    expect(no.plain[0]).toEqual([6]);
  });
});

describe("a ritual's leftover mana is lost at the end of the plain step (CR 106.4)", () => {
  test("Mountain, {R}->{R}{R}{R}, a {2} spell and a priced {1} commander: the ritual's mana pays the spell AND the commander (the ritual raises the total, 4.5e), nothing carries into combat, and the commander is fielded by its cast", () => {
    const ritual = { ...withLines(card("Dark", "Instant", 1, "{R}", {}, "Add {R}{R}{R}."), [ritualLine(["R"], 3)]), card: { name: "Dark", typeLine: "Instant", oracleText: "Add {R}{R}{R}.", keywords: [], colors: [], manaValue: 1, manaCost: "{R}" } as never };
    const cmd = { card: { name: "Cmd", typeLine: "Creature — Elf", oracleText: "", keywords: [], colors: [], manaValue: 1, manaCost: "{1}", power: "40", toughness: "1" } as never, tags: null } as DeckCard;
    const deck = [land("Mountain", "Mountain", "R"), ritual, card("Two", "Sorcery", 2, "{2}")];
    const on = sim(deck, { trials: 6, turns: 3, seed: 1, mulligan: false, alsoPrice: [cmd], combatTo: 5, ...NEW } as never);
    // turn 1: the Mountain pays the ritual, and its three mana pay the {2} spell and the {1} commander (total 3 beats the spell alone, 2). Changed in unit 4.5e: this asserted no kill turn (round 7: the commander was only priced under the options);
    // the commander is now cast from the command zone and fielded, 40 power on turn 1. The plain row counts the hand's spell only (the commander is not a hand card), so it is still [0, 6].
    expect(on.plainCast![0]).toEqual([0, 6]);
    expect(Math.min(...on.killTurns.one)).toBe(1);
    expect(Math.min(...simulate(deck, { trials: 6, turns: 3, seed: 1, mulligan: false, alsoPrice: [cmd], combatTo: 5 }).killTurns.one)).toBeLessThan(Infinity);
  });
});

// ---- the plain step maximises the mana value cast (owner ruling 2026-12-05: "you should always maximize value and tempo, not cast the first cheapest spell") -----------------

describe("the plain step casts the set that maximises the total mana value of the non-ritual spells", () => {
  const ritualOf = (cost: string, colour: string, adds: number): DeckCard => ({ ...withLines(card("Rite", "Instant", 1, cost, {}, `Add ${`{${colour}}`.repeat(adds)}.`), [ritualLine([colour], adds)]), card: { name: "Rite", typeLine: "Instant", oracleText: `Add ${`{${colour}}`.repeat(adds)}.`, keywords: [], colors: [], manaValue: Number(/\d+/.exec(cost)?.[0] ?? (cost.match(/\{/g) ?? []).length), manaCost: cost } as never });
  const rite = (colour: string, adds: number): DeckCard => ritualOf(`{${colour}}`, colour, adds);
  const mountains = (n: number): DeckCard[] => Array.from({ length: n }, (_, i) => land(`Mountain ${i}`, "Mountain", "R"));
  /** Every (trial, turn) the game reached with the lands on the board then, the names in hand when the turn's plays begin, and the names in hand when the next turn's begin. The deck is the opening hand (smaller than seven),
   *  and the goldfish plays one land a turn, so a conflict between spells exists only on a turn where several become castable at once: the tests filter to those turns. */
  const events = (deck: DeckCard[], turns: number, trials = 40): { lands: number; hand: string[]; next: string[] }[] => {
    const seen = new Map<string, { lands: number; hand: string[] }>();
    sim(deck, { trials, turns, seed: 1, mulligan: false, ...NEW, observe: (v) => { seen.set(`${v.trial}.${v.turn}`, { lands: v.landsOnBoard, hand: v.hand.map((c) => c.name) }); } });
    const out: { lands: number; hand: string[]; next: string[] }[] = [];
    for (const [k, e] of seen) { const [t, turn] = k.split(".").map(Number); const n = seen.get(`${t}.${turn! + 1}`); if (n) out.push({ ...e, next: n.hand }); }
    return out;
  };
  test("1 Swamp, Dark Ritual {B} -> {B}{B}{B}, a {B} spell: the spell is cast WITHOUT the ritual, which stays in hand (this passes on the cheapest-first order too: it is the guard)", () => {
    const ev = events([land("Swamp", "Swamp", "B"), rite("B", 3), card("Bolt", "Sorcery", 1, "{B}")], 2, 4).filter((e) => e.lands === 1 && e.hand.includes("Bolt"));
    expect(ev.length).toBeGreaterThan(0);
    for (const e of ev) { expect(e.next).toContain("Rite"); expect(e.next).not.toContain("Bolt"); }
  });
  test("2 lands, {R} -> {G}{G}{G}, spells {R}{R} (MV 2) and {G}{G}{G}{R} (MV 4): the ritual and the 4-drop are cast (total 4), not the 2-drop (total 2)", () => {
    // By hand: two Mountains make RR. Cheapest first: the 2-drop takes both Mountains (total 2); then the 4-drop is unpayable (no land left for the ritual). Both spells need 6 mana of the 4 there are.
    // The ritual takes one Mountain's {R} and makes GGG; with the other Mountain's {R} that pays {G}{G}{G}{R} exactly: total 4. The maximum is 4.
    const deck = [...mountains(2), ritualOf("{R}", "G", 3), card("Two", "Sorcery", 2, "{R}{R}"), card("Four", "Sorcery", 4, "{G}{G}{G}{R}")];
    const ev = events(deck, 3, 6).filter((e) => e.lands === 2 && e.hand.includes("Two") && e.hand.includes("Four") && e.hand.includes("Rite"));
    expect(ev.length).toBeGreaterThan(0);
    for (const e of ev) { expect(e.next).not.toContain("Rite"); expect(e.next).not.toContain("Four"); expect(e.next).toContain("Two"); }
  });
  test("a tie between a 3-MV spell alone and a 3-MV spell only the ritual makes payable: no ritual is spent, though the ritual-needing spell comes first in hand order", () => {
    // Three Mountains. {3} is payable from them alone (total 3, no ritual). {G}{G}{G} is payable only by the ritual {R}{R}{R} -> {G}{G}{G}{G}, which takes all three lands (total 3, one ritual); it is then the only spell cast.
    // The ritual is cast first in hand order, and the lexicographically smaller index set; the FEWEST RITUALS is the first tie-break, so the {3} is cast and the ritual stays.
    const deck = [ritualOf("{R}{R}{R}", "G", 4), card("Triple", "Sorcery", 3, "{G}{G}{G}"), ...mountains(3), card("Three", "Sorcery", 3, "{3}")];
    const ev = events(deck, 4).filter((e) => e.lands === 3 && e.hand.includes("Three") && e.hand.includes("Triple") && e.hand.includes("Rite"));
    expect(ev.length).toBeGreaterThan(0);
    for (const e of ev) { expect(e.next).toContain("Rite"); expect(e.next).toContain("Triple"); expect(e.next).not.toContain("Three"); }
  });
});

// ---- round 6: the integration around the plain choice (whole-branch review of 05a153e7) ----------------------------------------------------------------------------------

describe("the commander's burst under the options skips a ritual that does not help (BLOCK 1)", () => {
  const desperate = (): DeckCard => ({ ...withLines(card("Desperate", "Instant", 2, "{1}{R}", {}, "Add {R}{R}{R}."), [ritualLine(["R"], 3)]), card: { name: "Desperate", typeLine: "Instant", oracleText: "Add {R}{R}{R}.", keywords: [], colors: [], manaValue: 2, manaCost: "{1}{R}" } as never });
  const cmd = card("Cmd", "Legendary Creature — Devil", 2, "{B}{R}");
  test("a Swamp, a Mountain, Desperate Ritual {1}{R} -> {R}{R}{R} and a {B}{R} commander: the commander starts on turn 2 with the ritual in hand, exactly as with the options off and as with no ritual", () => {
    const run = (withRitual: boolean) => {
      const deck = [land("Swamp", "Swamp", "B"), land("Mountain", "Mountain", "R"), ...(withRitual ? [desperate()] : []), ...many(3, (i) => card(`Big${i}`, "Sorcery", 20, "{20}"))];
      const base = { trials: 20, turns: 4, seed: 3, mulligan: false, alsoPrice: [cmd] } as const;
      return { on: sim(deck, { ...base, ...NEW }).fastStart.get("Cmd")!, off: simulate(deck, base).fastStart.get("Cmd")! };
    };
    const w = run(true), wo = run(false);
    // casting the ritual would take both lands (its {1}{R}) and leave RRR: no {B} for the commander. Not casting it, the lands pay the commander.
    expect(w.off).toEqual([0, 1, 1, 1]);
    expect(wo.on).toEqual(wo.off);
    expect(w.on).toEqual(w.off);
  });
});

describe("no card reaches the board except through a ledger-paid cast (BLOCK 2: no proxies under the options)", () => {
  const PROTECT: CardTags = { abilities: [{ kind: "on-cast", effect: { kind: "keyword-grant", subject: { control: "you", token: null, type: "creature", scope: "target" } }, grants: ["hexproof"], repeats: "once" }] } as never;
  test("held protection Equipment counts toward no artifact gate: the manaAt of the Equipment deck is the Aura deck's (an Aura is no artifact)", () => {
    const dork = withLines({ card: { name: "Gate Dork", typeLine: "Creature — Elf", oracleText: "", keywords: [], colors: [], manaValue: 0, manaCost: "{0}" } as never, tags: null },
      [tapFor(["G"], { gate: parseGate("you control two or more artifacts") })]);
    const deckOf = (type: string): DeckCard[] => [land("Forest", "Forest", "G"), land("Forest2", "Forest", "G"), land("Forest3", "Forest", "G"), dork, card("Greaves 0", type, 1, "{1}", { tags: PROTECT }, "Equipped creature has hexproof."), card("Greaves 1", type, 1, "{1}", { tags: PROTECT }, "Equipped creature has hexproof.")];
    const run = (type: string) => sim(deckOf(type), { trials: 5, turns: 5, seed: 2, mulligan: false, ...NEW });
    const equip = run("Artifact — Equipment"), aura = run("Enchantment — Aura");
    expect(answerNames(deckOf("Artifact — Equipment")).protection.size).toBe(2);
    expect(equip.plainCast![4]).toEqual([5]);
    expect(equip.manaAt).toEqual(aura.manaAt);
  });
});

describe("combat counts only what the ledger paid (round 7: no creature is fielded colour-blind from the pool)", () => {
  const giant = (name: string, cost: string, mv: number, extra: Partial<DeckCard> = {}): DeckCard => ({ card: { name, typeLine: "Creature — Giant", oracleText: "", keywords: [], colors: [], manaValue: mv, manaCost: cost, power: "40", toughness: "1" } as never, tags: null, ...extra });
  test("5 Forests and a {U}{U} creature of power 40, combatTo 6: it is never cast, so it never attacks (killTurns.one is never reached; it was [2,2,2,2,2] when the pool fielded it)", () => {
    const deck = [...Array.from({ length: 5 }, (_, i) => land(`Forest ${i}`, "Forest", "G")), giant("Blue Giant", "{U}{U}", 2)];
    const r = sim(deck, { trials: 5, turns: 4, seed: 1, mulligan: false, combatTo: 6, ...NEW });
    expect(r.plainCast).toEqual([[5], [5], [5], [5]]);
    expect(r.killTurns.one).toEqual([Infinity, Infinity, Infinity, Infinity, Infinity]);
  });
  test("a held protection creature is never cast and never attacks", () => {
    const PROTECT: CardTags = { abilities: [{ kind: "on-cast", effect: { kind: "keyword-grant", subject: { control: "you", token: null, type: "creature", scope: "target" } }, grants: ["hexproof"], repeats: "once" }] } as never;
    const deck = [...Array.from({ length: 5 }, (_, i) => land(`Forest ${i}`, "Forest", "G")), giant("Shield Giant", "{1}", 1, { tags: PROTECT })];
    expect(answerNames(deck).protection.has("Shield Giant")).toBe(true);
    const r = sim(deck, { trials: 5, turns: 4, seed: 1, mulligan: false, combatTo: 6, ...NEW });
    expect(r.plainCast).toEqual([[5], [5], [5], [5]]);
    expect(r.killTurns.one).toEqual([Infinity, Infinity, Infinity, Infinity, Infinity]);
  });
  test("a creature attacks from the turn the ledger casts it and not before: four Mountains, Rite {R}{R}{R} -> GGGG, A {G}{G}{G}, B {R} and a {1} creature of power 40 (the ritual's leftover is lost, it fields nothing)", () => {
    const rit = { ...withLines(card("Rite", "Instant", 3, "{R}{R}{R}", {}, "Add {G}{G}{G}{G}."), [ritualLine(["G"], 4)]), card: { name: "Rite", typeLine: "Instant", oracleText: "Add {G}{G}{G}{G}.", keywords: [], colors: [], manaValue: 3, manaCost: "{R}{R}{R}" } as never };
    const deck = [...Array.from({ length: 4 }, (_, i) => land(`Mountain ${i}`, "Mountain", "R")), card("C1", "Sorcery", 1, "{R}"), card("B", "Sorcery", 1, "{R}"), card("C2", "Sorcery", 2, "{R}{R}"), card("C3", "Sorcery", 3, "{R}{R}{R}"), rit, card("A", "Sorcery", 3, "{G}{G}{G}"), giant("Cmd", "{1}", 1)];
    const hands = new Map<string, string[]>();
    const r = sim(deck, { trials: 200, turns: 7, seed: 1, mulligan: false, combatTo: 9, ...NEW, observe: (v) => hands.set(`${v.trial}.${v.turn}`, v.hand.map((c) => c.name)) });
    let n = 0;
    for (let t = 0; t < 200; t++) {
      // the turn it leaves the hand is the turn it was cast
      let castOn = 0;
      for (let turn = 1; turn < 7 && castOn === 0; turn++) if (hands.get(`${t}.${turn}`)!.includes("Cmd") && !hands.get(`${t}.${turn + 1}`)!.includes("Cmd")) castOn = turn;
      if (castOn === 0) continue;
      n++;
      expect(r.killTurns.one[t], `trial ${t}`).toBe(castOn);
    }
    expect(n).toBeGreaterThan(50);
  });
});

describe("an activation is paid in colour, end to end (round 3 finding 5, pinned in the simulation)", () => {
  test("a {3}{U} draw engine on Mountains is never activated; the same engine at {3}{R} is", () => {
    const you = { control: "you", token: null };
    const engine = (colour: string): DeckCard => ({
      card: { name: "Sailor", typeLine: "Creature — Human", oracleText: "", manaCost: "{1}", keywords: [], colors: [], manaValue: 1 } as never,
      tags: { abilities: [{ kind: "activated", cost: `{3}{${colour}}`, effect: { kind: "draw-card", subject: you }, amount: "1", repeats: "repeatable" }], characteristics: { types: ["creature"], subtypes: [], colors: [], identity: [], cmc: 1, power: null, toughness: null, token: false, keywords: [] } } as never,
    });
    // Only the games where the engine is out and four lands are down by turn 4 count (the same games under either engine: the shuffle does not depend on the engine).
    const handSize = (colour: string): { mean: number; n: number } => {
      const deck = [...Array.from({ length: 14 }, (_, i) => land(`Mountain ${i}`, "Mountain", "R")), engine(colour), ...many(30, (i) => card(`Big${i}`, "Sorcery", 30, "{30}"))];
      const ready = new Set<number>();
      const at8 = new Map<number, number>();
      sim(deck, { trials: 600, turns: 8, seed: 4, mulligan: false, castPlainSpells: true, xAsOne: true, observe: (v) => {
        if (v.turn === 4 && v.landsOnBoard === 4 && !v.hand.some((c) => c.name === "Sailor")) ready.add(v.trial);
        if (v.turn === 8) at8.set(v.trial, v.hand.length);
      } });
      const xs = [...ready].filter((t) => at8.has(t)).map((t) => at8.get(t)!);
      return { mean: xs.reduce((a, b) => a + b, 0) / xs.length, n: xs.length };
    };
    const r = handSize("R"), u = handSize("U");
    expect(r.n).toBeGreaterThan(5);
    // the control draws extra cards (four Mountains pay {3}{R}); the mean hand a turn-8 game ends with is about a card larger; the blue engine, which they cannot pay, draws none
    expect(r.mean).toBeGreaterThan(u.mean + 0.5);
  });
});

describe("the ledger's board memo is keyed on array lengths, and nothing changes a board in place", () => {
  test("every real card of the goldfish fixture in decks of 40 cards and 20 lands: with the memo check on (a rebuild on every hit, content compared), 8 seeds of 60 trials never find it stale", () => {
    const cards = (goldfishCards as unknown as DeckCard[]).filter((c) => !/\bLand\b/.test(c.card.typeLine ?? ""));
    boardMemoCheck.on = true;
    try {
      for (let seed = 1; seed <= 8; seed++) {
        const deck = [...Array.from({ length: 20 }, (_, i) => land(`Forest ${i}`, i % 2 ? "Forest" : "Island", i % 2 ? "G" : "U")), ...cards.filter((_, i) => i % 8 === seed % 8).slice(0, 40)];
        expect(() => sim(deck, { trials: 60, turns: 8, seed, mulligan: false, ...NEW })).not.toThrow();
      }
    } finally { boardMemoCheck.on = false; }
  });
});
