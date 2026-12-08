import { describe, expect, test } from "vitest";
import goldfishCards from "../../fixtures/goldfish-cards.json" with { type: "json" };
import { manaTags, triggerLine } from "../../mana-test-support.js";
import type { DeckCard } from "../../types.js";
import { answerNames } from "../held-answers.js";
import { manaRetention, simulateLegacy, upkeepManaPersists, type E2Game, type LegacyOptions } from "./legacy.js";

/** E2 task 2 (#2001; CR 106.4, 500.5; spec 2.7 A3a, 6.4 SYN-FLOAT): mana a trigger adds at the beginning of upkeep or the end step empties at that step's end, and no floating mana reaches the hold-up; plus the E2 attribution trace. */
const card = (name: string, typeLine: string, manaValue: number, manaCost?: string, tags: DeckCard["tags"] = null): DeckCard => ({
  card: { name, typeLine, oracleText: "", keywords: [], colors: [], manaValue, ...(manaCost ? { manaCost } : {}), ...(typeLine.startsWith("Basic Land") ? { producedMana: [name.startsWith("Island") ? "U" : "G"] } : {}) } as never,
  tags,
});
const lands = (n: number, name = "Forest"): DeckCard[] => Array.from({ length: n }, (_, i) => card(`${name} ${i}`, `Basic Land — ${name}`, 0));
const many = (n: number, f: (i: number) => DeckCard): DeckCard[] => Array.from({ length: n }, (_, i) => f(i));
const sim = (deck: DeckCard[], o: Partial<LegacyOptions>) => simulateLegacy(deck, { ...answerNames(deck), ...o } as LegacyOptions);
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
  test("split: a deck with no multi-unit source has none; with Sol Ring every game whose opening hand holds the Ring, a Forest and two Vanilla 1 has one", () => {
    const ones = many(62, (i) => card(`Vanilla 1 ${i}`, "Sorcery", 1, "{1}"));
    expect(collect([...lands(37), ...ones], {}).every((g) => g.split === 0 && g.ledgerOnly === 0)).toBe(true);
    const deck = [...lands(36), real("Sol Ring"), ...ones];
    const open = new Map<number, string[]>();
    const g = collect(deck, { observeOpen: (x) => open.set(x.trial, [...x.hand]) });
    const q = g.filter((x) => { const h = open.get(x.trial)!; return h.includes("Sol Ring") && h.some((n) => n.startsWith("Forest")) && h.filter((n) => n.startsWith("Vanilla 1")).length >= 2; });
    expect(q.length).toBeGreaterThan(5);
    expect(q.every((x) => x.split > 0)).toBe(true);
    expect(g.some((x) => x.split === 0)).toBe(true);
    expect(g.every((x) => x.ledgerOnly === 0), "every ledger payment is a pool payment").toBe(true);
    // A split is never its own explanation: each carries a WITNESS (a source making two units, or a bonus), and none is unexplained.
    expect(g.every((x) => x.splitWitnessed === x.split && x.unexplained === 0)).toBe(true);
    expect(g.reduce((n, x) => n + x.splitWitnessed, 0)).toBeGreaterThan(5);
  });
  test("a split with no witness is UNEXPLAINED: a pool verdict that disagrees with the ledger on a one-unit deck is counted, in the game it happens", () => {
    // Forests and Islands, {U}{U} spells: no source makes two units, and many checks the ledger answers no (a Forest cannot pay {U}).
    const deck = [...lands(18), ...lands(18, "Island"), ...many(63, (i) => card(`UU ${i}`, "Sorcery", 2, "{U}{U}"))];
    expect(collect(deck, { holdUp: 2 }).every((x) => x.split === 0 && x.unexplained === 0), "unfaulted, the pool and the ledger agree on every check").toBe(true);
    // TEST-ONLY HOOK `e2Fault`: the pool says yes where the ledger says no. There is no witness, so every such split is unexplained; a witness test that said yes to anything (`isWitness = () => true`) would count them explained and fail here.
    const g = collect(deck, { holdUp: 2, e2Fault: (pool, ledger) => (ledger ? pool : true) });
    expect(g.filter((x) => x.split > 0 && x.unexplained > 0).length).toBeGreaterThan(20);
    expect(g.every((x) => x.splitWitnessed === 0)).toBe(true);
    expect(g.find((x) => x.unexplained > 0)!.where).toMatch(/pool true, ledger false/);
  });
  test("a witness must sit on a step board with a LATER step in the same phase (or on the hold board of the changed check): with a Sol Ring in the deck a faulted verdict is explained only where the Ring could float", () => {
    const deck = [...lands(14), ...lands(14, "Island"), real("Sol Ring"), ...many(70, (i) => card(`UU ${i}`, "Sorcery", 2, "{U}{U}"))];
    const g = collect(deck, { holdUp: 0, e2Fault: (pool, ledger) => (ledger ? pool : true) });
    expect(g.reduce((n, x) => n + x.splitWitnessed, 0), "some faulted checks hold a Ring with a later step").toBeGreaterThan(0);
    expect(g.reduce((n, x) => n + x.unexplained, 0), "and some hold a Ring on a one-step board, which explains nothing").toBeGreaterThan(0);
  });
  test("every check, asked with one phase per step, equals the ledger exactly (the trace's own assertion): no game of a Sol Ring deck is unexplained", () => {
    const deck = [...lands(30), real("Sol Ring"), ...many(30, (i) => card(`Vanilla 1 ${i}`, "Sorcery", 1, "{1}")), ...many(38, (i) => card(`Vanilla 3 ${i}`, "Sorcery", 3, "{3}"))];
    for (const holdUp of [0, 2]) expect(collect(deck, { holdUp }).every((x) => x.unexplained === 0)).toBe(true);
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
    const flagged = pool.flags.map((g) => g.split > 0 || g.offPhase || g.holdFloat > 0);
    expect(pool.flags.every((g) => g.unexplained === 0), "no event without a witness").toBe(true);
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
    expect(manaRetention(CORPUS.omnathVoid)).toEqual({ all: true });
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
