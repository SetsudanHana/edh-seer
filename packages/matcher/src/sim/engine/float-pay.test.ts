import { describe, expect, test } from "vitest";
import goldfishCards from "../../fixtures/goldfish-cards.json" with { type: "json" };
import { heldUpCheck } from "./legacy-support.js";
import { manaTags, triggerLine } from "../../mana-test-support.js";
import type { DeckCard } from "../../types.js";
import type { PaySource } from "../pay-ledger.js";
import { answerNames } from "../held-answers.js";
import { keptUnits, manaRetention, simulateLegacy, upkeepManaPersists, type E2Game, type LegacyOptions } from "./legacy.js";

/** E2 task 2 (#2001; CR 106.4, 500.5; spec 2.7 A3a, 6.4 SYN-FLOAT): mana a trigger adds at the beginning of upkeep or the end step empties at that step's end, and no floating mana reaches the hold-up; plus the E2 attribution trace. */
const card = (name: string, typeLine: string, manaValue: number, manaCost?: string, tags: DeckCard["tags"] = null): DeckCard => ({
  card: { name, typeLine, oracleText: "", keywords: [], colors: [], manaValue, ...(manaCost ? { manaCost } : {}), ...(typeLine.startsWith("Basic Land") ? { producedMana: [name.startsWith("Island") ? "U" : "G"] } : {}) } as never,
  tags,
});
const lands = (n: number, name = "Forest"): DeckCard[] => Array.from({ length: n }, (_, i) => card(`${name} ${i}`, `Basic Land — ${name}`, 0));
const many = (n: number, f: (i: number) => DeckCard): DeckCard[] => Array.from({ length: n }, (_, i) => f(i));
const sim = (deck: DeckCard[], o: Partial<LegacyOptions>) => simulateLegacy(deck, { taps: "hindsight", ...answerNames(deck), clauses: false, ...o } as LegacyOptions);
const real = (name: string): DeckCard => structuredClone((goldfishCards as unknown as DeckCard[]).find((c) => c.card.name === name)!);
const PER_GAME = { cardsAvailable: "perGame", doNothing: "perGame", heldManaUp: "perGame", landsInHand: "perGame", neverCastable: "perGame" } as const;
const json = (r: unknown): string => JSON.stringify(r, (_k, v) => (v instanceof Map ? [...v] : v instanceof Set ? [...v] : v));

/** A permanent at {0} whose only mana is a trigger line of `event`: "At the beginning of your upkeep, add {G}" (the derive's own shape, `triggerLine`). */
const trigger = (name: string, event: string, subject: string, amount = 1, typeLine = "Enchantment"): DeckCard => card(name, typeLine, 0, "{0}", manaTags([triggerLine(event, subject, ["G"], amount)]));

describe("SYN-FLOAT (spec 6.4): 37 Forest, 1 {0} permanent \"At the beginning of your upkeep, add {G}\", 61 Vanilla 3", () => {
  const vanilla3 = (i: number): DeckCard => card(`Vanilla 3 ${i}`, "Sorcery", 3, "{3}");
  const withCard = (c: DeckCard): DeckCard[] => [...lands(37), c, ...many(61, vanilla3)];
  const upkeep = trigger("Float Card", "upkeep", "you");
  const plain = card("Float Card", "Enchantment", 0, "{0}");
  // Both decks name the card alike, so the only difference between the results is how the card is read; the whole results are compared (counters per game included).
  // `unread` names the cards read as vanilla for want of tags: the twin with no tags is listed there and the card with its line dropped is not, so it is the one field set aside (the card's own name).
  const run = (deck: DeckCard[], o: Partial<LegacyOptions>) => { const { unread: _u, ...r } = sim(deck, { trials: 500, turns: 8, seed: 5, mulligan: false, ...PER_GAME, ...o }); return json(r); };
  test.each([0, 2])("under the pool every cell equals the same deck with the card vanilla, exactly (hold-up %i)", (holdUp) => {
    expect(run(withCard(upkeep), { holdUp })).toBe(run(withCard(plain), { holdUp }));
  });
  test("an end-step trigger the same", () => {
    expect(run(withCard(trigger("Float Card", "end-step", "you")), { holdUp: 0 })).toBe(run(withCard(plain), { holdUp: 0 }));
  });
  test("the ledger arm still prices it as a dork: its mana cells are not the vanilla deck's (the pre-E2 reading, kept byte for byte)", () => {
    const a = sim(withCard(upkeep), { trials: 500, turns: 8, seed: 5, mulligan: false, pay: "ledger" });
    const b = sim(withCard(plain), { trials: 500, turns: 8, seed: 5, mulligan: false, pay: "ledger" });
    expect(json(a.manaAt)).not.toBe(json(b.manaAt));
  });
  test("a MAIN-PHASE trigger card still pays: its {G}{G} is added in the main phase, so the mana cells rise from the turn after it is cast", () => {
    const main = sim(withCard(trigger("Float Card", "main-phase", "you", 2)), { trials: 500, turns: 6, seed: 5, mulligan: false });
    const base = sim(withCard(plain), { trials: 500, turns: 6, seed: 5, mulligan: false });
    const mean = (r: typeof main, t: number): number => r.manaAt[t]!.reduce((a, b) => a + b, 0) / r.manaAt[t]!.length;
    expect(mean(main, 0)).toBe(mean(base, 0));
    expect(mean(main, 3)).toBeGreaterThan(mean(base, 3) + 0.1);
  });
});

describe("the hold-up board holds whole untapped sources only", () => {
  // 36 Islands, a {0} permanent whose landfall trigger adds {G}, and {U}{U} spells: on turn 2 two Islands pay a {U}{U} and only the landfall {G} is left for a hold-up of 1.
  const landfall = trigger("Landfall G", "enters", "a land you control", 1);
  const deck = [...lands(36, "Island"), landfall, ...many(20, (i) => card(`UU ${i}`, "Sorcery", 2, "{U}{U}")), ...many(42, (i) => card(`Blank 16 ${i}`, "Sorcery", 16, "{16}"))];
  const castByT2 = (pay: "pool" | "ledger", holdUp: number): number => {
    const r = sim(deck, { trials: 1500, turns: 2, seed: 9, mulligan: false, holdUp, pay, forceName: "Landfall G", forceTurn: 1 });
    return r.plainCast![1]!.reduce((n, g, k) => n + (k > 0 ? g : 0), 0);
  };
  test("a landfall add cannot be held: with a hold-up of 1 the pool arm casts fewer {U}{U} on turn 2 than the ledger arm, and never more", () => {
    const pool = castByT2("pool", 1), ledger = castByT2("ledger", 1);
    expect(ledger).toBeGreaterThan(20);
    expect(pool).toBeLessThan(ledger);
  });
  test("with no hold-up the two arms cast the same: the landfall add pays the step, it only cannot be held", () => {
    expect(castByT2("pool", 0)).toBe(castByT2("ledger", 0));
  });
});

describe("the E2 attribution trace (`e2Trace`)", () => {
  const collect = (deck: DeckCard[], o: Partial<LegacyOptions>): E2Game[] => {
    const out: E2Game[] = [];
    sim(deck, { trials: 400, turns: 6, seed: 3, mulligan: false, e2Trace: (g) => out.push(g), ...o });
    return out;
  };
  test("one record per game, in order, and none when unset (the option costs nothing off)", () => {
    const deck = [...lands(36), ...many(63, (i) => card(`Vanilla 1 ${i}`, "Sorcery", 1, "{1}"))];
    const g = collect(deck, {});
    expect(g.map((x) => x.trial)).toEqual(Array.from({ length: 400 }, (_, i) => i));
    // The fingerprint's three extra outputs ride along: the plain spells cast by each turn (non-decreasing, one per priced turn).
    expect(g.every((x) => x.plainTurns.length === 6 && x.plainTurns.every((n, i) => i === 0 || n >= x.plainTurns[i - 1]!))).toBe(true);
    expect(json(sim(deck, { trials: 50, turns: 6, seed: 3, mulligan: false }))).toBe(json(sim(deck, { trials: 50, turns: 6, seed: 3, mulligan: false, e2Trace: () => {} })));
  });
  test("differing: a deck with no multi-unit source has none; with Sol Ring every game whose opening hand holds the Ring, a Forest and two Vanilla 1 has one, and each is a PROVEN float", () => {
    const ones = many(62, (i) => card(`Vanilla 1 ${i}`, "Sorcery", 1, "{1}"));
    expect(collect([...lands(37), ...ones], {}).every((g) => g.differing === 0 && g.ledgerOnly === 0)).toBe(true);
    const deck = [...lands(36), real("Sol Ring"), ...ones];
    const open = new Map<number, string[]>();
    const g = collect(deck, { observeOpen: (x) => open.set(x.trial, [...x.hand]) });
    const q = g.filter((x) => { const h = open.get(x.trial)!; return h.includes("Sol Ring") && h.some((n) => n.startsWith("Forest")) && h.filter((n) => n.startsWith("Vanilla 1")).length >= 2; });
    expect(q.length).toBeGreaterThan(5);
    expect(q.every((x) => x.differing > 0)).toBe(true);
    expect(g.some((x) => x.differing === 0)).toBe(true);
    expect(g.every((x) => x.ledgerOnly === 0), "every ledger payment is a pool payment").toBe(true);
    // A differing check is never its own explanation: each is a float whose plan replays as legal and whose one-phase-per-payment answer is no, and none is unexplained.
    expect(g.every((x) => x.float === x.differing && x.unexplained === 0 && x.planMismatch === 0)).toBe(true);
    expect(g.reduce((n, x) => n + x.float, 0)).toBeGreaterThan(5);
    expect(g.reduce((n, x) => n + x.replays, 0)).toBeGreaterThan(5);
  });
  // PROVEN PAYMENTS (trace `payCheck`): a differing check is explained only by a plan the independent replay accepts plus the "no" side; `e2Fault` plants a fault in the TRACE's own pool checks.
  const twoColour = [...lands(18), ...lands(18, "Island"), ...many(63, (i) => card(`UU ${i}`, "Sorcery", 2, "{U}{U}"))];
  const floatDeck = [...lands(36), real("Sol Ring"), ...many(62, (i) => card(`Vanilla 1 ${i}`, "Sorcery", 1, "{1}"))];
  const ringDeck = [...lands(14), ...lands(14, "Island"), real("Sol Ring"), ...many(70, (i) => card(`UU ${i}`, "Sorcery", 2, "{U}{U}"))];
  test("a one-unit deck: unfaulted, the pool and the ledger agree on every check; with a colour-blind pool in the trace the wrong yes carries a plan the replay refuses: UNEXPLAINED", () => {
    expect(collect(twoColour, { holdUp: 2 }).every((x) => x.differing === 0 && x.unexplained === 0)).toBe(true);
    const g = collect(twoColour, { holdUp: 2, e2Fault: { fault: 1, on: "asked" } });
    expect(g.filter((x) => x.differing > 0 && x.unexplained > 0).length).toBeGreaterThan(20);
    expect(g.every((x) => x.float === 0)).toBe(true);
    expect(g.find((x) => x.unexplained > 0)!.where).toMatch(/pool true, ledger on its boards false/);
  });
  test("a one-unit deck with a verdict forced to yes on the asked boards: a yes with no plan is UNEXPLAINED, every differing check", () => {
    const g = collect(twoColour, { holdUp: 2, e2Fault: { force: true, on: "asked" } });
    expect(g.reduce((n, x) => n + x.differing, 0)).toBeGreaterThan(100);
    expect(g.reduce((n, x) => n + x.unexplained, 0)).toBe(g.reduce((n, x) => n + x.differing, 0));
    expect(g.every((x) => x.float === 0 && x.holdFloat === 0 && x.keeperHeld === 0)).toBe(true);
  });
  test("a verdict forced to yes where the pool arm's hold board differs (a landfall add taken off it): the yes is UNEXPLAINED even when the ledger arm's board has a floating plan", () => {
    // Round-5 review: when the pool on the LEDGER arm's (larger) hold board also says yes, its plan proves nothing about the yes the sim shipped on the pool arm's (smaller) board; that yes must carry its own replayable plan.
    const landfall = trigger("Landfall G", "enters", "a land you control", 1);
    const deck = [...lands(34), real("Sol Ring"), landfall, ...many(40, (i) => card(`Vanilla 1 ${i}`, "Sorcery", 1, "{1}")), ...many(23, (i) => card(`Vanilla 2 ${i}`, "Sorcery", 2, "{2}"))];
    const o = { holdUp: 1, forceName: "Landfall G", forceTurn: 1 } as const;
    expect(collect(deck, o).every((x) => x.unexplained === 0 && x.planMismatch === 0)).toBe(true);
    const g = collect(deck, { ...o, e2Fault: { force: true, on: "asked" } });
    expect(g.reduce((n, x) => n + x.differing, 0)).toBeGreaterThan(100);
    expect(g.reduce((n, x) => n + x.unexplained, 0)).toBe(g.reduce((n, x) => n + x.differing, 0));
    expect(g.every((x) => x.float === 0 && x.holdFloat === 0 && x.keeperHeld === 0)).toBe(true);
  });
  test("a pool verdict of no where the ledger says yes is UNEXPLAINED (ledgerOnly)", () => {
    const g = collect(twoColour, { holdUp: 2, e2Fault: { force: false, on: "asked" } });
    expect(g.some((x) => x.ledgerOnly > 0 && x.unexplained > 0)).toBe(true);
  });
  test("the one-phase-per-payment side is checked: a pool that says YES there (mana crossing a phase planted in the 'no' side) leaves the float unproven", () => {
    expect(collect(floatDeck, { holdUp: 0 }).reduce((n, x) => n + x.float, 0)).toBeGreaterThan(5);
    const g = collect(floatDeck, { holdUp: 0, e2Fault: { force: true, on: "sep" } });
    expect(g.reduce((n, x) => n + x.differing, 0)).toBeGreaterThan(5);
    expect(g.every((x) => x.float === 0)).toBe(true);
    expect(g.reduce((n, x) => n + x.unexplained, 0)).toBe(g.reduce((n, x) => n + x.differing, 0));
  });
  test("planted solver faults in the trace's pool on a Sol Ring deck: every wrong yes is unexplained; the unfaulted trace has none", () => {
    expect(collect(ringDeck, { holdUp: 0 }).every((x) => x.unexplained === 0 && x.planMismatch === 0)).toBe(true);
    for (const fault of [1, 2, 3] as const) {
      const g = collect(ringDeck, { holdUp: 0, e2Fault: { fault, on: "asked" } });
      // The fault changes some answers; every differing check it creates beyond the true floats is unexplained, and a true float stays proven only when its plan still replays.
      const diff = g.reduce((n, x) => n + x.differing, 0), proven = g.reduce((n, x) => n + x.float, 0), bad = g.reduce((n, x) => n + x.unexplained, 0);
      expect(diff, `fault ${fault}`).toBe(proven + bad);
      if (fault === 1) expect(bad, "a colour-blind pool says yes to {U}{U} on Forests").toBeGreaterThan(5);
    }
  });
  test("a Sol Ring splits are all explained, at hold-up 0 and 2: the Ring is not a witness by being on a board", () => {
    for (const holdUp of [0, 2]) {
      const g = collect(floatDeck, { holdUp });
      expect(g.every((x) => x.float === x.differing && x.unexplained === 0)).toBe(true);
    }
  });
  test("offPhase: a game is flagged iff its hand held the upkeep-mana card at some priced turn (on the ledger arm as well)", () => {
    const deck = [...lands(37), trigger("Upkeep G", "upkeep", "you"), ...many(61, (i) => card(`Vanilla 3 ${i}`, "Sorcery", 3, "{3}"))];
    for (const pay of ["pool", "ledger"] as const) {
      const seen = new Set<number>();
      const g = collect(deck, { pay, observe: (v) => { if (v.hand.some((c) => c.name === "Upkeep G")) seen.add(v.trial); } });
      // The ledger arm casts it on the turn it is drawn (a dork), before the observer sees the hand, so the observer misses it there; the opening hand is the check both arms share.
      const open = new Set<number>();
      collect(deck, { pay, observeOpen: (x) => { if (x.hand.includes("Upkeep G")) open.add(x.trial); } });
      const flagged = new Set(g.filter((x) => x.offPhase).map((x) => x.trial));
      expect(open.size).toBeGreaterThan(5);
      for (const t of open) expect(flagged.has(t), `${pay}: trial ${t} held it in the opening hand`).toBe(true);
      for (const t of seen) expect(flagged.has(t)).toBe(true);
      expect(flagged.size).toBeLessThan(400);
    }
    // A MAIN-PHASE trigger card is not an E2 event.
    expect(collect([...lands(37), trigger("Main G", "main-phase", "you", 2), ...many(61, (i) => card(`Vanilla 3 ${i}`, "Sorcery", 3, "{3}"))], {}).some((g) => g.offPhase)).toBe(false);
  });
  test("holdFloat: counted only where the check on the unfiltered hold board answers differently, not whenever a floating source sat there", () => {
    // Plenty of lands: the landfall {G} is never the difference between holding up and not, so no game may count it, while the filter still removes it from every hold board.
    const rich = [...lands(60), trigger("Landfall G", "enters", "a land you control", 1), ...many(39, (i) => card(`UU ${i}`, "Sorcery", 1, "{1}"))];
    expect(collect(rich, { holdUp: 1 }).every((g) => g.holdFloat === 0)).toBe(true);
  });
  test("holdFloat: a hold-up that lost a landfall source is counted, and only where the hold-up asked for mana", () => {
    const deck = [...lands(36, "Island"), trigger("Landfall G", "enters", "a land you control", 1), ...many(20, (i) => card(`UU ${i}`, "Sorcery", 2, "{U}{U}")), ...many(42, (i) => card(`Blank 16 ${i}`, "Sorcery", 16, "{16}"))];
    const hold = collect(deck, { holdUp: 1, forceName: "Landfall G", forceTurn: 1 });
    expect(hold.filter((g) => g.holdFloat > 0).length).toBeGreaterThan(20);
    expect(collect(deck, { holdUp: 0, forceName: "Landfall G", forceTurn: 1 }).every((g) => g.holdFloat === 0)).toBe(true);
    // The ledger arm removes nothing from a hold board, so it counts nothing.
    expect(collect(deck, { holdUp: 1, forceName: "Landfall G", forceTurn: 1, pay: "ledger" }).every((g) => g.holdFloat === 0)).toBe(true);
  });
});

describe("a game with no E2 event is the same game under the pool and the ledger", () => {
  // Sol Ring and basics, cheap and dear spells: some games pay a Ring's units to two payments (flagged), many do not.
  const deck = [...lands(36), real("Sol Ring"), ...many(30, (i) => card(`Vanilla 1 ${i}`, "Sorcery", 1, "{1}")), ...many(32, (i) => card(`Vanilla 3 ${i}`, "Sorcery", 3, "{3}"))];
  const trials = 600;
  const play = (pay: "pool" | "ledger", holdUp: number): { fp: string[]; flags: E2Game[] } => {
    const hands: string[][] = Array.from({ length: trials }, () => []);
    const flags: E2Game[] = [];
    const r = sim(deck, { trials, turns: 8, seed: 21, mulligan: false, holdUp, pay, ...PER_GAME, e2Trace: (g) => flags.push(g), observe: (v) => { hands[v.trial]!.push(v.hand.map((c) => c.name).join(",")); } });
    const col = (rows: readonly (readonly number[])[] | undefined, i: number): unknown[] => (rows ?? []).map((row) => row[i]);
    const hm = r.heldManaUpGames!, li = r.landsInHandGames!;
    const fp = Array.from({ length: trials }, (_, i) => json([hands[i], col(r.manaAt, i), col(r.cardsAvailableGames, i), col(r.doNothingGames, i), col(r.doNothingPayable, i), col(r.doNothingHeld, i), col(hm.answer, i), col(hm.answerCount, i), col(li.lands, i), col(li.castable, i), col(li.activations, i), r.neverCastableGames![i]]));
    return { fp, flags };
  };
  test.each([0, 2])("every game that differs between the arms is flagged by the pool arm's trace, and the flagged games are a minority (hold-up %i)", (holdUp) => {
    const pool = play("pool", holdUp), ledger = play("ledger", holdUp);
    const differs = pool.fp.map((f, i) => f !== ledger.fp[i]);
    const flagged = pool.flags.map((g) => g.differing > 0 || g.offPhase);
    expect(pool.flags.every((g) => g.unexplained === 0 && g.planMismatch === 0), "every differing check is proven").toBe(true);
    if (holdUp === 0) expect(differs.some(Boolean), "the arms differ somewhere, so the check has teeth").toBe(true);
    for (let i = 0; i < trials; i++) if (differs[i]) expect(flagged[i], `game ${i} differs and carries no E2 event`).toBe(true);
    const unflagged = flagged.filter((f) => !f).length;
    expect(unflagged, "most games hold no E2 event").toBeGreaterThan(trials / 3);
    for (let i = 0; i < trials; i++) if (!flagged[i]) expect(pool.fp[i]).toBe(ledger.fp[i]);
  }, 60_000);
});

/** THE CORPUS TEXTS (fetched from the cards collection, not recalled): the six cards whose derive reading has a trigger mana line at an upkeep or end step. */
const CORPUS = {
  springcaller: "At the beginning of your upkeep, add {G}. Until end of turn, you don't lose this mana as steps and phases end.",
  shizuko: "At the beginning of each player's upkeep, that player adds {G}{G}{G}. Until end of turn, they don't lose this mana as steps and phases end.",
  karn: "Karn's power and toughness are each equal to the greatest mana value among artifacts you control.\nAt the beginning of your upkeep, add {C} for each artifact you control. This mana can't be spent to cast nonartifact spells. Until end of turn, you don't lose this mana as steps and phases end.",
  turbine: "At the beginning of your upkeep, you may add {C}{C}. This mana can't be spent to cast spells.",
  goShintai: "Trample\nAt the beginning of your end step, you may pay {1}. When you do, put a +1/+1 counter on target Shrine for each Shrine you control.",
  chaosMoon: "At the beginning of each upkeep, count the number of permanents. If the number is odd, until end of turn, red creatures get +1/+1 and whenever a player taps a Mountain for mana, that player adds an additional {R}. If the number is even, until end of turn, red creatures get -1/-1 and if a player taps a Mountain for mana, that Mountain produces colorless mana instead of any other type.",
  omnathVoid: "Omnath gets +1/+1 for each unspent mana you have.\nIf you would lose unspent mana, that mana becomes colorless instead.\nLandfall \u2014 Whenever a land you control enters, add {C}{C}.",
  tyrant: "Flying\nYou don't lose unspent red mana as steps and phases end.\nWhen this creature dies, you may pay any amount of {R}. When you do, it deals that much damage to any target.",
};

describe("upkeep mana that persists (CR 106.4: an effect can stop the pool emptying)", () => {
  test("the clause is read narrowly from the printed text: Springcaller, Shizuko and Karn have it; Thran Turbine, Go-Shintai and Chaos Moon do not", () => {
    expect(upkeepManaPersists(CORPUS.springcaller)).toBe(true);
    expect(upkeepManaPersists(CORPUS.shizuko)).toBe(true);
    expect(upkeepManaPersists(CORPUS.karn)).toBe(true);
    for (const t of [CORPUS.turbine, CORPUS.goShintai, CORPUS.chaosMoon, CORPUS.tyrant, "", undefined]) expect(upkeepManaPersists(t)).toBe(false);
    // The clause on another ability does not rescue an upkeep line without it.
    expect(upkeepManaPersists("At the beginning of your upkeep, add {G}.\nWhenever you attack, add {R}. Until end of turn, you don't lose this mana as steps and phases end.")).toBe(false);
  });
  const springcaller = (): DeckCard => ({ ...trigger("Sakura-Tribe Springcaller", "upkeep", "you", 1, "Creature \u2014 Snake Shaman"), card: { ...trigger("Sakura-Tribe Springcaller", "upkeep", "you", 1, "Creature").card, oracleText: CORPUS.springcaller } });
  const vanilla3 = (i: number): DeckCard => card(`Vanilla 3 ${i}`, "Sorcery", 3, "{3}");
  const deck = (c: DeckCard): DeckCard[] => [...lands(37), c, ...many(61, vanilla3)];
  test.each([0, 2])("Sakura-Tribe Springcaller (real text) keeps today's reading under the pool: the whole result equals the ledger arm's, and is not the vanilla deck's (hold-up %i)", (holdUp) => {
    const o = { trials: 500, turns: 8, seed: 5, mulligan: false, holdUp, ...PER_GAME } as const;
    const pool = json(sim(deck(springcaller()), { ...o, pay: "pool" })), ledger = json(sim(deck(springcaller()), { ...o, pay: "ledger" }));
    expect(pool).toBe(ledger);
    const twin = card("Sakura-Tribe Springcaller", "Creature", 0, "{0}");
    const { unread: _u, ...vanilla } = sim(deck(twin), { ...o, pay: "pool" });
    const { unread: _v, ...kept } = sim(deck(springcaller()), { ...o, pay: "pool" });
    expect(json(kept)).not.toBe(json(vanilla));
  });
  test("it is not an offPhase event (nothing is dropped), and a line without the clause still is", () => {
    const flags = (c: DeckCard): E2Game[] => { const out: E2Game[] = []; sim(deck(c), { trials: 300, turns: 6, seed: 3, mulligan: false, e2Trace: (g) => out.push(g) }); return out; };
    expect(flags(springcaller()).some((g) => g.offPhase)).toBe(false);
    expect(flags(trigger("Upkeep G", "upkeep", "you")).some((g) => g.offPhase)).toBe(true);
  });
});

describe("mana a permanent stops from emptying stays on the hold board (CR 106.4)", () => {
  test("the rule is read from the printed text: Omnath, Locus of the Void keeps all as colourless, Leyline Tyrant keeps red", () => {
    expect(manaRetention(CORPUS.omnathVoid)).toEqual({ all: true, to: 32 });
    expect(manaRetention("Players don't lose unspent mana as steps and phases end.")).toEqual({ all: true, to: null });
    expect(manaRetention(CORPUS.tyrant)).toEqual({ mask: 8 });
    expect(manaRetention(CORPUS.springcaller)).toBeUndefined();
    expect(manaRetention("Until end of turn, you don't lose unspent red mana as steps and phases end.")).toBeUndefined();
    expect(manaRetention("You don't lose unspent green mana as steps and phases end.\nOmnath gets +1/+1 for each unspent green mana you have.")).toEqual({ mask: 16 });
  });
  // 36 Islands, a {0} permanent whose landfall trigger adds `colour`, {U}{U} spells and a {0} commander: on turn 2 two Islands pay a {U}{U} and only the landfall mana is left for a hold-up of 1.
  const landfall = (colour: string): DeckCard => card("Landfall", "Enchantment", 0, "{0}", manaTags([triggerLine("enters", "a land you control", [colour], 1)]));
  const cmd = (text: string): DeckCard => ({ ...card("Keeper", "Legendary Creature", 0, "{0}"), card: { ...card("Keeper", "Legendary Creature", 0, "{0}").card, oracleText: text } });
  const deck = (c: string): DeckCard[] => [...lands(36, "Island"), landfall(c), ...many(20, (i) => card(`UU ${i}`, "Sorcery", 2, "{U}{U}")), ...many(42, (i) => card(`Blank 16 ${i}`, "Sorcery", 16, "{16}"))];
  const castByT2 = (d: DeckCard[], pay: "pool" | "ledger", alsoPrice?: DeckCard[]): number => {
    const r = sim(d, { trials: 1500, turns: 2, seed: 9, mulligan: false, holdUp: 1, pay, forceName: "Landfall", forceTurn: 1, ...(alsoPrice ? { alsoPrice } : {}) });
    return r.plainCast![1]!.reduce((n, g, k) => n + (k > 0 ? g : 0), 0);
  };
  test("with no keeper the landfall mana is dropped (the pool arm casts fewer); with Omnath, Locus of the Void on the battlefield it stays, and the arms cast the same", () => {
    const d = deck("G");
    const ledger = castByT2(d, "ledger");
    expect(ledger).toBeGreaterThan(20);
    expect(castByT2(d, "pool")).toBeLessThan(ledger);
    expect(castByT2(d, "pool", [cmd(CORPUS.omnathVoid)])).toBe(castByT2(d, "ledger", [cmd(CORPUS.omnathVoid)]));
  });
  test("under Leyline Tyrant only RED units stay: a red landfall add is kept, a green one is dropped", () => {
    const red = deck("R"), green = deck("G");
    expect(castByT2(red, "pool", [cmd(CORPUS.tyrant)])).toBe(castByT2(red, "ledger", [cmd(CORPUS.tyrant)]));
    expect(castByT2(green, "pool", [cmd(CORPUS.tyrant)])).toBeLessThan(castByT2(green, "ledger", [cmd(CORPUS.tyrant)]));
  });
  test("a game that held the keeper's mana is not a holdFloat event: nothing was removed from the hold board", () => {
    const out: E2Game[] = [];
    sim(deck("G"), { trials: 400, turns: 2, seed: 9, mulligan: false, holdUp: 1, forceName: "Landfall", forceTurn: 1, alsoPrice: [cmd(CORPUS.omnathVoid)], e2Trace: (g) => out.push(g) });
    expect(out.every((g) => g.holdFloat === 0)).toBe(true);
  });
});

describe("a keeper changes the hold board, so no memo may outlive the game that had it", () => {
  // 36 Islands, a landfall {G} permanent, four {0} keepers (or four blanks) and {U}{U} spells: games with and without a keeper on the battlefield share one run, so a verdict memoised in one must not be reused in the other. Trace on (which clears the memos each game) must equal trace off (run-wide memos).
  const keeperDeck = (text: string): DeckCard[] => {
    const keeper = (n: string): DeckCard => ({ ...card(n, "Enchantment", 0, "{0}"), card: { ...card(n, "Enchantment", 0, "{0}").card, oracleText: text } });
    return [...lands(36, "Island"), trigger("Landfall", "enters", "a land you control", 1), keeper("Keeper"), keeper("Keeper2"), keeper("Keeper3"), keeper("Keeper4"), ...many(20, (i) => card(`UU ${i}`, "Sorcery", 2, "{U}{U}")), ...many(41, (i) => card(`B16 ${i}`, "Sorcery", 16, "{16}"))];
  };
  test.each([["Omnath, Locus of the Void", CORPUS.omnathVoid], ["Leyline Tyrant", CORPUS.tyrant], ["no keeper", ""]])("%s: the result with the trace on equals the result with it off, every field", (_n, text) => {
    const deck = keeperDeck(text);
    const o = { ...answerNames(deck), trials: 3000, turns: 4, seed: 9, mulligan: false, holdUp: 1, forceName: "Landfall", forceTurn: 1, ...PER_GAME } as LegacyOptions;
    const { unread: _a, ...off } = simulateLegacy(deck, { taps: "hindsight", ...o });
    const { unread: _b, ...on } = simulateLegacy(deck, { taps: "hindsight", ...o, e2Trace: () => {} });
    expect(Object.keys(off).filter((k) => json((off as Record<string, unknown>)[k]) !== json((on as Record<string, unknown>)[k]))).toEqual([]);
  });
  test("the keeper does change the result against no keeper (the memo test is not vacuous)", () => {
    const run = (text: string) => { const deck = keeperDeck(text); const { unread: _u, ...r } = simulateLegacy(deck, { taps: "hindsight", ...answerNames(deck), trials: 3000, turns: 4, seed: 9, mulligan: false, holdUp: 1, forceName: "Landfall", forceTurn: 1, ...PER_GAME } as LegacyOptions); return r; };
    expect(json(run(CORPUS.omnathVoid))).not.toBe(json(run("")));
  });
});

const R = 8, G = 16, B = 4, C = 32;
describe("what a keeper keeps of a floating source, exactly (`keptUnits`)", () => {
  const src = (mana: number, colors: number, bonus?: PaySource["bonus"]): PaySource => ({ key: "f1:1", mana, colors, ...(bonus ? { bonus } : {}) });
  test("a colour keeper keeps the units of its colour, as that colour; a unit outside it is lost", () => {
    expect(keptUnits(src(1, G), { mask: R, conv: 0 })).toBeNull();
    expect(keptUnits(src(2, R), { mask: R, conv: 0 })).toEqual({ key: "f1:1", mana: 2, colors: R });
    expect(keptUnits(src(1, R | G), { mask: R, conv: 0 })).toEqual({ key: "f1:1", mana: 1, colors: R });
  });
  test("bonus units are counted: a red tap with a colourless bonus keeps ONE unit under a red keeper, two colourless units under a colourless one", () => {
    const bonus = [{ colors: C, ifColourless: false }] as const;
    expect(keptUnits(src(1, R, bonus), { mask: R, conv: 0 })).toEqual({ key: "f1:1", mana: 1, colors: R });
    expect(keptUnits(src(1, R, bonus), { mask: 0, conv: C })).toEqual({ key: "f1:1", mana: 2, colors: C });
  });
  test("a source whose kept units differ in colour, or that has several taps, cannot be one source exactly: undefined (counted as keeperDropped)", () => {
    expect(keptUnits(src(1, R, [{ colors: B, ifColourless: false }]), { mask: R | B, conv: 0 })).toBeUndefined();
    expect(keptUnits(src(1, C | G, [{ colors: R, ifColourless: true }]), { mask: R | G, conv: 0 })).toBeUndefined();
  });
});

describe("a keeper on the held-mana-up board (`standing`, the end-of-turn peek)", () => {
  // 36 Islands and no other source of green; a landfall trigger adds {G}; ten held answers at {G} or {1}; a {0} commander is the keeper. Only the landfall mana can pay a {G} answer, and it is gone at the turn's end unless a keeper keeps it.
  const heldAnswer = (cost: string): DeckCard[] => many(10, () => card("Counter", "Instant", 1, cost, manaTags([])));
  const answerAt = (keeper: string, cost: string, pay: "pool" | "ledger" = "pool", trace?: (g: E2Game) => void, e2Fault?: LegacyOptions["e2Fault"]): number[] => {
    const deck = [...lands(36, "Island"), ...heldAnswer(cost), ...many(53, (i) => card(`B ${i}`, "Sorcery", 16, "{16}"))];
    const cmds = [trigger("Landfall", "enters", "a land you control", 1), { ...card("Keeper", "Legendary Creature", 0, "{0}"), card: { ...card("Keeper", "Legendary Creature", 0, "{0}").card, oracleText: keeper } }];
    return simulateLegacy(deck, { taps: "hindsight", trials: 2000, turns: 3, seed: 9, mulligan: false, holdUp: 1, answers: new Set(["Counter"]), protection: new Set(), heldManaUp: "histogram", pay, ...(trace ? { e2Trace: trace } : {}), ...(e2Fault ? { e2Fault } : {}), alsoPrice: cmds } as unknown as LegacyOptions).heldManaUp!.answer;
  };
  test("no keeper or a colourless keeper: the landfall {G} cannot pay a {G} answer; a green keeper keeps it", () => {
    expect(answerAt("", "{G}")).toEqual([0, 0, 0]);
    expect(answerAt(CORPUS.omnathVoid, "{G}")).toEqual([0, 0, 0]);
    expect(answerAt("You don't lose unspent green mana as steps and phases end.", "{G}")[1]).toBeGreaterThan(500);
    expect(answerAt("You don't lose unspent red mana as steps and phases end.", "{G}")).toEqual([0, 0, 0]);
  });
  test("the ledger arm (byte for byte the fork, and the frozen simulate) knows no keeper: its answer is the no-keeper one; the pool arm's difference is an E2 event (`keeperHeld`)", () => {
    expect(answerAt("You don't lose unspent green mana as steps and phases end.", "{G}", "ledger")).toEqual(answerAt("", "{G}", "ledger"));
    const flags: E2Game[] = [];
    answerAt("You don't lose unspent green mana as steps and phases end.", "{G}", "pool", (g) => flags.push(g));
    expect(flags.filter((g) => g.keeperHeld > 0).length).toBeGreaterThan(100);
    const none: E2Game[] = [];
    answerAt("", "{G}", "pool", (g) => none.push(g));
    expect(none.every((g) => g.keeperHeld === 0)).toBe(true);
  });
  test("the held-up hook (`heldUpCheck`, which re-counts standing mana from the game's own tables) counts a keeper's kept mana and does not throw: a {1}{G} answer on turn 2 is paid by an Island and the kept {G}", () => {
    heldUpCheck.on = true;
    heldUpCheck.checked = 0;
    try {
      const r = answerAt("You don't lose unspent green mana as steps and phases end.", "{1}{G}");
      expect(r[1]).toBeGreaterThan(100);
      expect(heldUpCheck.checked).toBeGreaterThan(100);
    } finally { heldUpCheck.on = false; }
  });
  test("keeperHeld is exact: a green keeper and a {1} answer on Islands (the kept {G} is not what pays it) gives keeperHeld 0 in every game, and the same keeper with a {G} answer gives it", () => {
    const one: E2Game[] = [], g: E2Game[] = [];
    answerAt("You don't lose unspent green mana as steps and phases end.", "{1}", "pool", (x) => one.push(x));
    answerAt("You don't lose unspent green mana as steps and phases end.", "{G}", "pool", (x) => g.push(x));
    expect(one.length).toBe(2000);
    expect(one.every((x) => x.keeperHeld === 0 && x.differing === 0 && x.unexplained === 0)).toBe(true);
    expect(g.filter((x) => x.keeperHeld > 0).length).toBeGreaterThan(100);
    expect(g.every((x) => x.unexplained === 0 && x.planMismatch === 0)).toBe(true);
  });
  test("a fault in the pool asked on the LEDGER ARM's boards only (the stripped board the keeper replaced) is UNEXPLAINED: the check on the pool arm's own boards is right, the no side is not", () => {
    const k = "You don't lose unspent green mana as steps and phases end.";
    const clean: E2Game[] = [], faulty: E2Game[] = [];
    answerAt(k, "{G}", "pool", (x) => clean.push(x));
    answerAt(k, "{G}", "pool", (x) => faulty.push(x), { force: true, on: "old" });
    expect(clean.every((x) => x.unexplained === 0)).toBe(true);
    expect(faulty.reduce((n, x) => n + x.unexplained, 0)).toBeGreaterThan(0);
    expect(faulty.reduce((n, x) => n + x.keeperHeld, 0)).toBeLessThan(clean.reduce((n, x) => n + x.keeperHeld, 0));
  });
  test("a {1} answer is paid by the Islands whatever the keeper (nothing else moves)", () => {
    expect(answerAt(CORPUS.omnathVoid, "{1}")).toEqual(answerAt("", "{1}"));
  });
  test("every game the two arms play differently on a keeper deck holds an explained event in the pool arm's trace (the ledger arm's boards are asked too)", () => {
    const keeper = (n: string): DeckCard => ({ ...card(n, "Enchantment", 0, "{0}"), card: { ...card(n, "Enchantment", 0, "{0}").card, oracleText: CORPUS.omnathVoid } });
    const deck = [...lands(26, "Island"), real("Sol Ring"), trigger("Landfall", "enters", "a land you control", 1), keeper("Keeper"), keeper("Keeper2"), ...many(8, () => card("Counter", "Instant", 1, "{1}{G}", manaTags([]))), ...many(20, (i) => card(`UU ${i}`, "Sorcery", 2, "{U}{U}")), ...many(41, (i) => card(`B16 ${i}`, "Sorcery", 16, "{16}"))];
    const play = (pay: "pool" | "ledger"): E2Game[] => {
      const out: E2Game[] = [];
      simulateLegacy(deck, { taps: "hindsight", ...answerNames(deck), answers: new Set(["Counter"]), trials: 1500, turns: 6, seed: 4, mulligan: false, holdUp: 2, pay, ...PER_GAME, e2Trace: (g) => out.push(g) } as LegacyOptions);
      return out;
    };
    const pool = play("pool"), ledger = play("ledger");
    const moved = pool.filter((g, i) => json(g.plainTurns) !== json(ledger[i]!.plainTurns) || json(g.castableTurns) !== json(ledger[i]!.castableTurns));
    const explained = (g: E2Game): boolean => g.float > 0 || g.holdFloat > 0 || g.keeperHeld > 0 || g.offPhase;
    expect(moved.length, "the arms differ in some games, or the test is vacuous").toBeGreaterThan(5);
    expect(moved.filter((g) => !explained(g)).length).toBe(0);
    expect(pool.every((g) => g.unexplained === 0)).toBe(true);
  });
});


/** E3 (spec 4 row E3, risks (e) and (g)): the step loop runs every turn's end step and cleanup, and the upkeep draws before the draw step, yet the counters read what the old loop read. */
describe("E3 step loop keeps the old read moments", () => {
  const you = { control: "you", token: null };
  const engine = (name: string, verb: "upkeep" | "end-step"): DeckCard => card(name, "Enchantment", 0, "{0}", { abilities: [{ kind: "triggered", trigger: { verbs: [verb], subject: you }, effect: { kind: "draw-card", subject: you }, amount: "1", repeats: "per-cycle" }], characteristics: { types: ["enchantment"], subtypes: [], colors: [], identity: [], cmc: 0, power: null, toughness: null, token: false, keywords: [] } } as never);

  test("(g) observe.drewLand is the card the draw step draws, under the upkeep draws (owner 2026-12-10; it was the top before the upkeep draws until this unit)", () => {
    const deck = [...lands(5), engine("Arena", "upkeep"), ...many(5, (i) => card(`Blank 16 ${i}`, "Sorcery", 16, "{16}"))];
    const open = new Map<number, { hand: string[]; library: string[] }>();
    const seen: { trial: number; drewLand: boolean }[] = [];
    sim(deck, { trials: 400, turns: 2, seed: 3, mulligan: false, observeOpen: (x) => open.set(x.trial, { hand: [...x.hand], library: [...x.library] }), observe: (v) => { if (v.turn === 2) seen.push({ trial: v.trial, drewLand: v.drewLand }); } });
    let checked = 0, differs = 0;
    for (const s of seen) {
      const o = open.get(s.trial)!;
      if (!o.hand.includes("Arena")) continue; // cast on turn 1 only from the opening hand: the T1 draw is library[0], T2's upkeep draw is library[1], T2's draw-step card is library[2]
      checked++;
      const want = o.library[2]!.startsWith("Forest");
      if (o.library[1]!.startsWith("Forest") !== want) differs++;
      expect(s.drewLand, `trial ${s.trial}`).toBe(want);
    }
    expect(checked).toBeGreaterThan(50);
    expect(differs, "the trials where the two candidate cards differ in landness are the ones that bite").toBeGreaterThan(10);
  });

  test("(e) the last end step's draw does not set e2.offPhase (the old loop never drew it)", () => {
    const deck = [...lands(8), engine("End Engine", "end-step"), trigger("Upkeep G", "upkeep", "you")];
    const flags = new Map<number, boolean>();
    const inHand = new Set<number>();
    sim(deck, { trials: 600, turns: 1, seed: 8, mulligan: false, e2Trace: (g) => flags.set(g.trial, g.offPhase), observeOpen: (x) => { if (x.hand.includes("Upkeep G")) inHand.add(x.trial); }, observe: (v) => { if (v.hand.some((c) => c.name === "Upkeep G")) inHand.add(v.trial); } });
    let clean = 0;
    for (const [trial, off] of flags) if (!inHand.has(trial)) { clean++; expect(off, `trial ${trial}`).toBe(false); }
    expect(clean).toBeGreaterThan(50);
  });

  test("(e) neverCastable counts only what the game saw by its last main phase: a card drawn at the last end step is not seen", () => {
    const deck = [...lands(8), engine("End Engine", "end-step"), card("Late Blank", "Sorcery", 16, "{16}")];
    const held = new Set<number>();
    const r = sim(deck, { trials: 600, turns: 1, seed: 8, mulligan: false, neverCastable: "perGame", observeOpen: (x) => { if (x.hand.includes("Late Blank")) held.add(x.trial); }, observe: (v) => { if (v.hand.some((c) => c.name === "Late Blank")) held.add(v.trial); } });
    const nc = r.neverCastable!;
    const i = nc.names.indexOf("Late Blank");
    expect(i).toBeGreaterThanOrEqual(0);
    expect(nc.seen[i]).toBe(held.size);
    expect(held.size).toBeLessThan(600);
  });
});
