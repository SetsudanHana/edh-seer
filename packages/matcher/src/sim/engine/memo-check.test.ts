import { describe, expect, test } from "vitest";
import goldfishCards from "../../fixtures/goldfish-cards.json" with { type: "json" };
import { manaTags, ritualLine, triggerLine, withTap } from "../../mana-test-support.js";
import type { DeckCard } from "../../types.js";
import { answerNames } from "../held-answers.js";
import { boardCheck, simulateLegacy, type LegacyOptions } from "./legacy.js";
import { hallCheck, stableCheck } from "../pay-pool-fast.js";

/** FRESH vs MEMO (`LegacyOptions.memoCheck`, test-only): every hit of every memo the game keeps is recomputed and must equal the stored answer, so a memo key that leaves out something its verdict reads fails here, not in a gate run. The decks cover tap dorks, main-phase trigger dorks (whose `floats` flag depends on which card took the index), rituals, landfall, keepers, held answers and a Sol Ring; hold-up 0 and 2; both payment checks. The trace is OFF: with it on the run-wide memos are cleared per game. */
const card = (name: string, typeLine: string, manaValue: number, manaCost?: string, tags: DeckCard["tags"] = null, oracleText = ""): DeckCard => ({
  card: { name, typeLine, oracleText, keywords: [], colors: [], manaValue, ...(manaCost ? { manaCost } : {}), ...(typeLine.startsWith("Basic Land") ? { producedMana: [name.startsWith("Island") ? "U" : "G"] } : {}) } as never,
  tags,
});
const lands = (n: number, name = "Island"): DeckCard[] => Array.from({ length: n }, (_, i) => card(`${name} ${i}`, `Basic Land — ${name}`, 0));
const many = (n: number, f: (i: number) => DeckCard): DeckCard[] => Array.from({ length: n }, (_, i) => f(i));
const PER_GAME = { cardsAvailable: "perGame", doNothing: "perGame", heldManaUp: "perGame", landsInHand: "perGame", neverCastable: "perGame" } as const;
const json = (r: unknown): string => JSON.stringify(r, (_k, v) => (v instanceof Map ? [...v] : v instanceof Set ? [...v] : v));
const sol = (): DeckCard => structuredClone((goldfishCards as unknown as DeckCard[]).find((c) => c.card.name === "Sol Ring")!);
const tapDork = (i: number): DeckCard => withTap(card(`Tap Dork ${i}`, "Creature — Elf", 1, "{1}"), ["C"], 2);
const mainDork = (i: number): DeckCard => card(`Main Dork ${i}`, "Creature — Elf", 1, "{1}", manaTags([triggerLine("main-phase", "you", ["C"], 2)]));
const landfall = (c = "G"): DeckCard => card("Landfall", "Enchantment", 0, "{0}", manaTags([triggerLine("enters", "a land you control", [c], 1)]));
const keeper = (n: string, text: string): DeckCard => card(n, "Enchantment", 0, "{0}", null, text);
const OMNATH = "Omnath gets +1/+1 for each unspent mana you have.\nIf you would lose unspent mana, that mana becomes colorless instead.";
const TYRANT = "Flying\nYou don't lose unspent red mana as steps and phases end.";
const counters = (n: number, cost = "{U}"): DeckCard[] => many(n, () => card("Counter", "Instant", 1, cost, manaTags([])));
const uu = (n: number): DeckCard[] => many(n, (i) => card(`UU ${i}`, "Sorcery", 2, "{U}{U}"));
const big = (n: number): DeckCard[] => many(n, (i) => card(`B16 ${i}`, "Sorcery", 16, "{16}"));
const ritual = (i: number): DeckCard => card(`Ritual ${i}`, "Sorcery", 1, "{U}", manaTags([ritualLine(["U"], 3)]));

// A DECK WITH BOARD GATES (the review of round 1 found none here): real cards whose amount or colour reads the board (a metalcraft Mox, the Verges, Tron, Temple of the False God, Tainted Peak, a creature-count dork), beside creatures, artifacts and basics that turn the gates on.
const real = (n: string): DeckCard => { const c = (goldfishCards as unknown as DeckCard[]).find((x) => x.card.name === n); if (!c) throw new Error(`fixture has no ${n}`); return structuredClone(c); };
const GATED = ["Leafkin Druid", "Mox Jasper", "Thornspire Verge", "Hushwood Verge", "Bleachbone Verge", "Mox Opal", "Sol Ring", "Dark Ritual", "Urza's Mine", "Urza's Power Plant", "Urza's Tower", "Temple of the False God", "Sceptre of Eternal Glory", "Spire of Industry", "Tainted Peak", "Omnath, Locus of the Void"];
const gated = (): DeckCard[] => [
  ...GATED.map(real),
  ...lands(8, "Forest"), ...lands(6, "Mountain"), ...lands(6, "Swamp"),
  ...many(10, (i) => card(`Dragon ${i}`, "Creature — Dragon", 3, "{2}{R}")), ...many(8, (i) => card(`Elf ${i}`, "Creature — Elf", 1, "{G}")),
  ...counters(6, "{1}{B}"),
  ...many(10, (i) => card(`Art ${i}`, "Artifact", 2, "{2}")), ...many(15, (i) => card(`Big ${i}`, "Sorcery", 5, "{3}{G}{G}")),
];

const DECKS: [string, DeckCard[]][] = [
  ["board gates: gated amounts and colours, Tron, a ritual, held answers", gated()],
  // A Wall is counted by the Druids' gate and turns none (four creatures): cast beside others it is a step of its own, between payments made together (#2128). It was asked as if each were paid alone, a "no" to sets the turn could pay.
  ["a creature a gate counts that turns no gate, beside answers held", [...many(6, () => real("Leafkin Druid")), ...lands(9, "Forest"), ...lands(9, "Mountain"), ...lands(9), ...counters(8, "{R}"), ...many(12, (i) => card(`Wall ${i}`, "Creature — Wall", 1 + (i % 2), i % 2 === 0 ? "{1}" : "{2}")), ...many(36, (i) => card(`Small ${i}`, "Sorcery", 1, ["{1}", "{R}", "{G}"][i % 3]!)), ...many(10, (i) => card(`Two ${i}`, "Sorcery", 2, "{1}{G}"))]],
  ["planeswalkers and trigger rocks (their mana floats), a Sol Ring and held answers", [...lands(20, "Mountain"), sol(), ...["Chandra, Torch of Defiance", "Koth of the Hammer", "Jaya Ballard", "Sarkhan, Fireblood", "Thran Turbine", "Coalition Relic"].map(real), ...many(6, (i) => card(`Main Rock ${i}`, "Artifact", 1, "{1}", manaTags([triggerLine("main-phase", "you", ["C"], 2)]))), ...counters(8), ...uu(25), ...big(37)]],
  ["tap dorks and main-phase trigger dorks", [...lands(16), ...many(6, tapDork), ...many(6, mainDork), ...uu(38), ...big(29)]],
  ["rituals and held answers", [...lands(16), ...many(6, ritual), ...counters(6), ...uu(20), ...big(51)]],
  ["landfall, an Omnath keeper and held answers", [...lands(30), landfall(), keeper("Keeper", OMNATH), keeper("Keeper2", OMNATH), ...counters(8, "{G}"), ...counters(4, "{1}"), ...uu(20), ...big(34)]],
  ["landfall, a Leyline Tyrant keeper and held answers", [...lands(30), landfall("R"), keeper("Keeper", TYRANT), keeper("Keeper2", TYRANT), ...counters(8, "{R}"), ...uu(20), ...big(37)]],
  ["a Sol Ring, tap dorks, landfall and held answers", [...lands(28), sol(), ...many(3, tapDork), landfall(), ...counters(6), ...uu(25), ...big(36)]],
];

describe("fresh vs memo: no memo hit differs from a recomputation", () => {
  for (const [name, deck] of DECKS) for (const holdUp of [0, 2, "held"] as const) for (const pay of ["pool", "ledger", "committed"] as const) {
    // H1: "held" is asked of committed taps only.
    if (holdUp === "held" && pay !== "committed") continue;
    test(`${name}; hold-up ${holdUp}; pay ${pay}`, () => {
      const o = { ...answerNames(deck), answers: new Set(["Counter"]), trials: 300, turns: 6, seed: 5, mulligan: false, holdUp, ...(pay === "committed" ? { pay: "pool", taps: "committed" } : pay === "pool" ? { pay: "pool", taps: "hindsight" } : { pay }), ...PER_GAME } as LegacyOptions;
      const checked = simulateLegacy(deck, { ...o, memoCheck: true });
      // The check changes nothing: the same run with the memos in charge is the same result.
      expect(json(checked)).toBe(json(simulateLegacy(deck, o)));
    }, 120_000);
  }
});

describe("trace on equals trace off, every field", () => {
  test.each([[1], [9]])("tap dorks and main-phase trigger dorks, hold-up 2, seed %i (a memo key must not confuse a tap dork with a trigger dork that took the same index in another game)", (seed) => {
    const deck = DECKS[0]![1];
    const o = { ...answerNames(deck), pay: "pool", trials: 3000, turns: 4, seed, mulligan: false, holdUp: 2, ...PER_GAME } as LegacyOptions;
    const { unread: _a, ...off } = simulateLegacy(deck, o);
    const { unread: _b, ...on } = simulateLegacy(deck, { ...o, e2Trace: () => {} });
    expect(Object.keys(off).filter((k) => json((off as Record<string, unknown>)[k]) !== json((on as Record<string, unknown>)[k]))).toEqual([]);
  }, 120_000);
});

// MAINTAINED == RECOMPUTED (#2004). The fork registers its boards with the pool checker (`stableBoard`: the compiled form is kept on the board) and keeps a board's hold board, its content number and the turn's answers beside it; all of that rests on ONE invariant, that a board is never changed once built.
// `stableCheck` recompiles every registered board on every check and throws on a difference; `memoCheck` (above) recomputes every memo hit. Here the checked run must also give the result of the plain run.
describe("registered boards: the compiled form the checker keeps is the board, on every check", () => {
  for (const [name, deck] of DECKS) for (const holdUp of [0, 2]) {
    test(`${name}; hold-up ${holdUp}`, () => {
      const o = { ...answerNames(deck), answers: new Set(["Counter"]), trials: 300, turns: 6, seed: 5, mulligan: false, holdUp, ...PER_GAME } as LegacyOptions;
      const plain = json(simulateLegacy(deck, o));
      stableCheck.on = true;
      stableCheck.checked = 0;
      let checked: string;
      try { checked = json(simulateLegacy(deck, o)); } finally { stableCheck.on = false; }
      expect(stableCheck.checked).toBeGreaterThan(1000);
      expect(checked).toBe(plain);
    }, 120_000);
  }
});

// MAINTAINED == RECOMPUTED, ROUND 2 (#2004). Three more things are kept beside a board, and each is recomputed here at every use: the board itself, made in one pass (`boardCheck`: the reference builder makes it again and the two are compared; a board's floating flag against its sources);
// the counting check of the pool checker (`hallCheck`: every answer it gives is asked of the matching too); and the compiled boards (`stableCheck`, as above). The decks include one with board gates; both hold-ups; the result must be the plain run's.
describe("what the fork keeps beside a board is what a recomputation gives, at every use", () => {
  for (const [name, deck] of DECKS) for (const holdUp of [0, 2, "held"] as const) {
    test(`${name}; hold-up ${holdUp}`, () => {
      const o = { ...answerNames(deck), answers: new Set(["Counter"]), trials: 300, turns: 8, seed: 7, mulligan: false, holdUp, ...PER_GAME } as LegacyOptions;
      const plain = json(simulateLegacy(deck, o));
      boardCheck.on = true; hallCheck.on = true; stableCheck.on = true;
      boardCheck.checked = 0; hallCheck.checked = 0; hallCheck.capped = 0;
      let checked: string;
      try { checked = json(simulateLegacy(deck, o)); } finally { boardCheck.on = false; hallCheck.on = false; stableCheck.on = false; }
      expect(boardCheck.checked).toBeGreaterThan(1000);
      expect(hallCheck.checked).toBeGreaterThan(500);
      // #2004 round 5: the total-mana no of the checker (`overCap`) was given in the game, and each one was asked of the checker too.
      expect(hallCheck.capped).toBeGreaterThan(0);
      expect(checked).toBe(plain);
    }, 120_000);
  }
});

// #2004 round 4: a turn that ends with no held card in the hand or in the end-step draw writes its zero counts without building the end board or the cleanup's hand. Only a histogram run takes that path (a per-game run and the hooks take the whole one),
// so the two runs here are histogram runs: the first takes the shortcut, the second (under `boardCheck`) counts every such turn whole and throws unless it counts zero. Both kinds of turn must occur.
describe("a turn that ends with no held card counts what the whole count gives", () => {
  const HIST = { cardsAvailable: "histogram", doNothing: "histogram", heldManaUp: "histogram", landsInHand: "histogram", neverCastable: "histogram" } as const;
  for (const [name, deck] of DECKS) for (const holdUp of [0, 2]) {
    test(`${name}; hold-up ${holdUp}`, () => {
      const o = { ...answerNames(deck), answers: new Set(["Counter"]), trials: 300, turns: 8, seed: 7, mulligan: false, holdUp, ...HIST } as LegacyOptions;
      const short = simulateLegacy(deck, o);
      boardCheck.on = true; boardCheck.quiet = 0;
      let whole: ReturnType<typeof simulateLegacy>;
      try { whole = simulateLegacy(deck, o); } finally { boardCheck.on = false; }
      expect(json(whole)).toBe(json(short));
      const turnsCounted = 300 * 8;
      if (deck.some((c) => c.card.name === "Counter")) {
        expect(boardCheck.quiet).toBeGreaterThan(0);
        expect(boardCheck.quiet).toBeLessThan(turnsCounted);
      } else expect(boardCheck.quiet).toBe(turnsCounted);
    }, 120_000);
  }
});

// #2004 round 4, branch review: the shortcut must stand aside under the trace. The whole path strips the end board through the keeper rule and COUNTS each floating source the keeper cannot keep as one source (`keeperDropped`), on a turn with no held card too.
// The deck: main-phase trigger creatures that add {R} or {C} (their mana floats), a {0} Forsaken Monument (a tap for {C} adds {C}: two ways the tap comes out, so no one source says what a keeper keeps), a Leyline Tyrant keeper, and two held answers in 99 cards, so most turns end with none in hand.
describe("under the trace a turn that ends with no held card still counts what the keeper dropped", () => {
  const floatDork = (i: number): DeckCard => card(`Float Dork ${i}`, "Creature — Elf", 0, "{0}", manaTags([triggerLine("main-phase", "you", ["R", "C"], 1)]));
  const monument = (i: number): DeckCard => { const m = real("Forsaken Monument"); return { ...m, card: { ...m.card, name: `Monument ${i}`, manaCost: "{0}", manaValue: 0 } as never }; };
  const deck = [...lands(30, "Mountain"), ...many(10, floatDork), ...many(6, monument), ...many(6, (i) => keeper(`Keeper ${i}`, TYRANT)), ...counters(2, "{R}"), ...big(45)];
  const dropped = (heldManaUp: "histogram" | "perGame"): { perGameDropped: number[]; answer: unknown } => {
    const perGameDropped: number[] = [];
    const r = simulateLegacy(deck, { ...answerNames(deck), answers: new Set(["Counter"]), trials: 300, turns: 6, seed: 7, mulligan: false, holdUp: 0, pay: "pool", heldManaUp, e2Trace: (g) => perGameDropped.push(g.keeperDropped) } as LegacyOptions);
    return { perGameDropped, answer: r.heldManaUp!.answer };
  };
  test("a histogram run (the shortcut's) and a per-game run (always the whole path) count the same keeperDropped in every game", () => {
    const hist = dropped("histogram"), whole = dropped("perGame");
    expect(whole.perGameDropped.reduce((a, b) => a + b, 0)).toBeGreaterThan(100);
    expect(hist.perGameDropped).toEqual(whole.perGameDropped);
  }, 120_000);
});

/** #1993: a drawn card finds its counting slot on its own record, and only a run that has a reader for them keeps the names a game has seen. */
describe("the names a game has seen and the cells it counts in are the same facts", () => {
  test("every game's names, as an observer is given them, are the held counts of every card at every turn; the observer changes no result; and a second deck in between leaves no slot of the first behind", () => {
    const deck = DECKS[0]![1], o = { ...answerNames(deck), trials: 60, turns: 6, seed: 3, mulligan: false, ...PER_GAME } as LegacyOptions;
    const plain = simulateLegacy(deck, o);
    simulateLegacy(DECKS[1]![1], o);
    const seen = new Map<string, number[]>();
    const watched = simulateLegacy(deck, { ...o, observe: (x: { turn: number; drawn: Iterable<string> }) => { for (const n of new Set(x.drawn)) { const row = seen.get(n) ?? Array<number>(6).fill(0); if (!seen.has(n)) seen.set(n, row); if (x.turn <= 6) row[x.turn - 1]!++; } } } as LegacyOptions);
    expect(json(watched)).toBe(json(plain));
    let cells = 0;
    for (const [name, row] of plain.byCardHeld) { expect(row, name).toEqual(seen.get(name) ?? Array(6).fill(0)); cells += row.reduce((a, b) => a + b, 0); }
    expect(cells).toBeGreaterThan(1000);
  }, 60_000);
});
