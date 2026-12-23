import { describe, expect, test, vi } from "vitest";
import { manaTags, ritualLine, tapFor, triggerLine } from "../../mana-test-support.js";
import type { DeckCard } from "../../types.js";
import { fire, kindsOf, mostOverSet, readCastTriggers, type CastTrigDef, type LiveTrig } from "./cast-trigger.js";
import { boardCheck, simulateLegacy, zoneCheck, type LegacyOptions } from "./legacy.js";

// Games played with the engine's checks on make every kept answer again: seconds on a shared CI machine, near the 5 s default (#1993).
vi.setConfig({ testTimeout: 30_000 });

/** L1 (#1993): cast-trigger mana. The trigger resolves above the spell (CR 603.3), so its mana pays only LATER payments; it empties with the phase (CR 106.4) unless a keeper of mana holds it. */
const card = (name: string, typeLine: string, manaValue: number, manaCost?: string, tags: DeckCard["tags"] = null, oracleText = ""): DeckCard => ({
  card: { name, typeLine, oracleText, keywords: [], colors: [], manaValue, ...(manaCost ? { manaCost } : {}) } as never,
  tags,
});
const many = (n: number, f: (i: number) => DeckCard): DeckCard[] => Array.from({ length: n }, (_, i) => f(i));
const mountains = (n: number): DeckCard[] => many(n, (i) => card(`Mountain ${i}`, "Basic Land — Mountain", 0));
const oneDrops = (n: number): DeckCard[] => many(n, (i) => card(`Imp ${i}`, "Creature — Imp", 1, "{R}"));
const sorceries = (n: number): DeckCard[] => many(n, (i) => card(`Burn ${i}`, "Sorcery", 1, "{R}"));
const fillers = (n: number): DeckCard[] => many(n, (i) => card(`Filler ${i}`, "Creature — Wall", 9, "{9}"));
const BIRGI_TEXT = "Whenever you cast a spell, add {R}. Until end of turn, you don't lose this mana as steps and phases end.";
const trig = (name: string, subject: string, amount: number, text: string, over: Parameters<typeof triggerLine>[4] = {}, cost = "{0}", mv = 0): DeckCard =>
  card(name, "Legendary Creature — Test", mv, cost, manaTags([triggerLine("cast", subject, ["R"], amount, over)]), text);
const birgi = (): DeckCard => trig("Birgi", "a spell", 1, BIRGI_TEXT);
const urabrask = (): DeckCard => trig("Urabrask", "an instant or sorcery spell", 1, "Whenever you cast an instant or sorcery spell, add {R}.");
const electro = (): DeckCard => trig("Electro", "an instant or sorcery spell", 1, "You don't lose unspent red mana as steps and phases end.\nWhenever you cast an instant or sorcery spell, add {R}.");
const base = (answers: string[], extra: Partial<LegacyOptions> = {}): LegacyOptions => ({ answers: new Set(answers), protection: new Set<string>(), trials: 12, turns: 1, seed: 7, mulligan: false, castTriggerMana: true, ...extra } as LegacyOptions);
/** Plain spells cast by the end of turn 1, per game (the histogram row of a turn has every game at one value in these fixed hands). */
const castBy = (r: ReturnType<typeof simulateLegacy>, turn = 1): number[] => (r.plainCast![turn - 1] ?? []).flatMap((n, k) => Array<number>(n).fill(k));

describe("cast-trigger mana: the reading", () => {
  test("a spell's front face gives its card types", () => {
    expect(kindsOf("Instant")).toBe(2);
    expect(kindsOf("Legendary Creature — God // Legendary Artifact")).toBe(1);
  });
  test("the lines of the test cards read; a scaling or unknown gate is left unread with a reason", () => {
    expect(readCastTriggers(birgi()).defs).toMatchObject([{ name: "Birgi", filter: 0, first: false, nth: 0, mana: 1, colors: 8 }]);
    expect(readCastTriggers(urabrask()).defs).toMatchObject([{ filter: 6 }]);
    const first = trig("Rodeo", "your first spell each turn", 2, "Whenever you cast your first spell each turn, add {R}{R}.");
    expect(readCastTriggers(first).defs).toMatchObject([{ first: true, mana: 2 }]);
    const third = trig("Ashling", "an instant or sorcery spell", 4, "x", { gate: { kind: "unknown", text: "it's the third time" } as never });
    expect(readCastTriggers(third).defs).toMatchObject([{ nth: 3, mana: 4 }]);
    const maestro = trig("Maestro", "an instant or sorcery spell", 1, "x", { gate: { kind: "unknown", text: "five or more mana was spent to cast that spell" } as never });
    const m = readCastTriggers(maestro);
    expect(m.defs).toEqual([]);
    expect(m.unread[0]).toMatch(/five or more mana was spent/);
  });
});

describe("cast-trigger mana: the stack order (RED FIRST)", () => {
  // A seven-card deck, one turn: the hand is the whole deck whatever the shuffle. Birgi costs {0}: it is cast first and is on the battlefield for every other cast.
  test("Birgi, one land and two 1-drops: N + 1 casts with the flag, N without; Birgi is among the casts", () => {
    const deck = [birgi(), ...mountains(4), ...oneDrops(2)];
    expect(new Set(castBy(simulateLegacy(deck, base([]))))).toEqual(new Set([3]));
    expect(new Set(castBy(simulateLegacy(deck, base([], { castTriggerMana: false }))))).toEqual(new Set([2]));
  });
  test("the mana of a cast never pays that cast: with no land at all nothing is cast, however many 1-drops follow", () => {
    const deck = [birgi(), ...fillers(3), ...oneDrops(3)];
    expect(new Set(castBy(simulateLegacy(deck, base([]))))).toEqual(new Set([1]));
  });
  test("the chain runs through every 1-drop on one land", () => {
    const deck = [birgi(), ...mountains(1), ...oneDrops(5)];
    expect(new Set(castBy(simulateLegacy(deck, base([]))))).toEqual(new Set([6]));
  });
  test("a trigger whose subject the spell does not match makes nothing: Urabrask and creatures", () => {
    const deck = [urabrask(), ...mountains(4), ...oneDrops(2)];
    expect(new Set(castBy(simulateLegacy(deck, base([]))))).toEqual(new Set([2]));
    const deck2 = [urabrask(), ...mountains(4), ...sorceries(2)];
    expect(new Set(castBy(simulateLegacy(deck2, base([]))))).toEqual(new Set([3]));
  });
});

describe("cast-trigger mana: rituals are spells too", () => {
  test("Dark-Ritual-like {R}: RRR then a {2}{R}{R} spell needs the mana the ritual's own cast made", () => {
    const ritual = (): DeckCard => card("Rite", "Instant", 1, "{R}", manaTags([ritualLine(["R"], 3)]));
    const big = (): DeckCard => card("Big", "Creature — Ogre", 4, "{2}{R}{R}");
    const deck = [birgi(), ...mountains(3), ritual(), big(), ...fillers(1)];
    const on = castBy(simulateLegacy(deck, base([], { memoCheck: true })));
    const off = castBy(simulateLegacy(deck, base([], { castTriggerMana: false, memoCheck: true })));
    // Flag on: Birgi, the ritual (a spell: its cast makes R) and Big are all cast; off: the ritual alone leaves 3, which cannot pay Big.
    expect(new Set(on)).toEqual(new Set([2]));
    expect(Math.max(...off)).toBeLessThan(2);
  });
});

describe("cast-trigger mana: a smaller set unpayable does not mean a bigger one is (the choice may not prune on it)", () => {
  // Three free sources of G and one Mountain on the board (Moxen cast for {0}), a hand of Birgi {2}{R}, Y {R} and Z {G}: [Birgi, Y] needs two red and has one, [Birgi, Z, Y] pays all three (Birgi's trigger on Z makes the R for Y). Y and Z take either hand order over the games.
  test("Birgi, a {R} spell and a {G} spell on 3 Forest-Moxen and a Mountain: all three are cast in every game, whatever the hand order", () => {
    const mox = (i: number): DeckCard => card(`Mox ${i}`, "Artifact", 0, "{0}", manaTags([tapFor(["G"])]));
    const deck = [trig("Birgi", "a spell", 1, BIRGI_TEXT, {}, "{2}{R}", 3), card("Y", "Creature — Imp", 1, "{R}"), card("Z", "Creature — Imp", 1, "{G}"), ...mountains(1), mox(0), mox(1), mox(2)];
    expect(new Set(castBy(simulateLegacy(deck, base([], { trials: 60, mulligan: false }))))).toEqual(new Set([3]));
  });
});

describe("cast-trigger mana: it empties with the phase unless a keeper holds it (CR 106.4)", () => {
  const counter = (): DeckCard => card("Counter R", "Instant", 1, "{R}", manaTags([]));
  const held = (t: DeckCard): number => {
    const deck = [t, ...mountains(1), ...sorceries(1), counter(), ...fillers(3)];
    const r = simulateLegacy(deck, base(["Counter R"], { heldManaUp: "histogram", trials: 10 }));
    return r.heldManaUp!.answer[0]!;
  };
  // The held instant is cast on the opponents' turn (the end step of the seat before ours): "until end of turn" ended in our cleanup and the pool emptied (CR 106.4), so Birgi's mana is gone.
  test("Birgi's mana (until end of turn) does not reach the held instant on the opponents' turn", () => { expect(held(birgi())).toBe(0); });
  test("a phase-bound trigger's mana (Urabrask) does not", () => { expect(held(urabrask())).toBe(0); });
  test("a keeper of red (Electro) keeps it", () => { expect(held(electro())).toBe(10); });
  test("with the flag off nothing is left over", () => { expect(simulateLegacy([birgi(), ...mountains(1), ...sorceries(1), counter(), ...fillers(3)], base(["Counter R"], { heldManaUp: "histogram", trials: 10, castTriggerMana: false })).heldManaUp!.answer[0]).toBe(0); });
});

/** A deck that exercises every trigger shape. */
const bigDeck = (): DeckCard[] => [
  ...mountains(22),
  card("Birgi", "Legendary Creature — God", 3, "{2}{R}", manaTags([triggerLine("cast", "a spell", ["R"], 1)]), BIRGI_TEXT),
  card("Urabrask", "Legendary Creature — Praetor", 3, "{1}{R}{R}", manaTags([triggerLine("cast", "an instant or sorcery spell", ["R"], 1)]), "Whenever you cast an instant or sorcery spell, add {R}."),
  card("Rodeo", "Creature — Human", 3, "{2}{R}", manaTags([triggerLine("cast", "your first spell each turn", ["R"], 2, { trigger: { event: "cast", text: "your first spell each turn", subject: { control: "you", token: null, type: "spell", scope: "each" } as never } })]), "Whenever you cast your first spell each turn, add {R}{R}."),
  card("Ashling", "Legendary Creature — Elemental", 3, "{1}{R}{R}", manaTags([triggerLine("cast", "an instant or sorcery spell", ["R"], 4, { gate: { kind: "unknown", text: "it's the third time" } as never })]), "You don't lose unspent red mana as steps and phases end.\nMagecraft"),
  card("Tangleroot", "Artifact", 3, "{3}", manaTags([triggerLine("cast", "a creature spell", ["G"], 1)]), "x"),
  ...oneDrops(8), ...sorceries(6),
  ...many(4, (i) => card(`Instant ${i}`, "Instant", 2, "{1}{R}", manaTags([]))),
  ...many(3, (i) => card(`Counter ${i}`, "Instant", 2, "{1}{R}", manaTags([]))),
  ...many(4, (i) => card(`Bear ${i}`, "Creature — Bear", 2, "{1}{R}")),
  ...many(5, (i) => card(`Ogre ${i}`, "Creature — Ogre", 4, "{3}{R}")),
];

describe("cast-trigger mana: the whole engine with the flag on", () => {
  test("memoCheck is silent and the boards and zones agree, greedy and held arms", () => {
    const deck = bigDeck();
    for (const holdUp of [0, "held"] as const) {
      const events: string[] = [];
      zoneCheck.on = true; boardCheck.on = true;
      try {
        const o = base(["Counter 0", "Counter 1", "Counter 2"], { trials: 120, turns: 10, holdUp, memoCheck: true, heldManaUp: "histogram", doNothing: "histogram", castTriggerTrace: (e) => events.push(e.source) });
        const r = simulateLegacy(deck, o);
        expect(r.plainCast).toBeDefined();
      } finally { zoneCheck.on = false; boardCheck.on = false; }
      expect(events.length, `holdUp ${holdUp}`).toBeGreaterThan(0);
    }
  });
  test("the firings obey the lines: Rodeo on the first spell of a turn only, Ashling on the third matching cast only, units as printed", () => {
    const events: { trial: number; turn: number; source: string; spell: string; castIndex: number; units: number }[] = [];
    simulateLegacy(bigDeck(), base(["Counter 0"], { trials: 400, turns: 12, castTriggerTrace: (e) => events.push(e) }));
    const by = (s: string) => events.filter((e) => e.source === s);
    expect(by("Rodeo").length).toBeGreaterThan(0);
    for (const e of by("Rodeo")) { expect(e.castIndex).toBe(0); expect(e.units).toBe(2); }
    for (const e of by("Tangleroot")) expect(/^(Imp|Bear|Ogre|Birgi|Urabrask|Rodeo|Ashling)/.test(e.spell)).toBe(true);
    for (const e of by("Urabrask")) expect(/^(Burn|Instant|Counter)/.test(e.spell)).toBe(true);
    // Nothing fires on its own cast: a source is on the battlefield before the spell is cast.
    for (const e of events) expect(e.spell).not.toBe(e.source);
  });
  test("Ashling adds RRRR on the third instant or sorcery of a turn, once, and keeps the red it leaves", () => {
    const ashling = card("Ashling", "Legendary Creature — Elemental", 3, "{1}{R}{R}", manaTags([triggerLine("cast", "an instant or sorcery spell", ["R"], 4, { gate: { kind: "unknown", text: "it's the third time" } as never })]), "You don't lose unspent red mana as steps and phases end.\nMagecraft");
    const deck = [ashling, birgi(), ...mountains(20), ...sorceries(30)];
    const events: { trial: number; turn: number; source: string; spell: string; castIndex: number; units: number }[] = [];
    simulateLegacy(deck, base([], { trials: 200, turns: 10, castTriggerTrace: (e) => events.push(e), memoCheck: true }));
    const mine = events.filter((e) => e.source === "Ashling");
    expect(mine.length).toBeGreaterThan(0);
    const seen = new Set<string>();
    for (const e of mine) { expect(e.units).toBe(4); expect(e.castIndex).toBeGreaterThanOrEqual(2); const k = `${e.trial}.${e.turn}`; expect(seen.has(k)).toBe(false); seen.add(k); expect(e.spell.startsWith("Burn")).toBe(true); }
  });
  test("a deck with no cast-trigger card is the same game with the flag on and off", () => {
    const deck = [...mountains(24), ...oneDrops(10), ...sorceries(6), ...many(8, (i) => card(`Bear ${i}`, "Creature — Bear", 2, "{1}{R}")), ...many(12, (i) => card(`Ogre ${i}`, "Creature — Ogre", 4, "{3}{R}"))];
    for (const holdUp of [0, "held"] as const) {
      const a = JSON.stringify(simulateLegacy(deck, base([], { trials: 150, turns: 10, holdUp, castTriggerMana: true, doNothing: "perGame", heldManaUp: "perGame" })), (_k, v) => (v instanceof Map ? [...v] : v));
      const b = JSON.stringify(simulateLegacy(deck, base([], { trials: 150, turns: 10, holdUp, castTriggerMana: false, doNothing: "perGame", heldManaUp: "perGame" })), (_k, v) => (v instanceof Map ? [...v] : v));
      expect(a).toBe(b);
    }
  });
  test("the flag is refused on the ledger arm", () => {
    expect(() => simulateLegacy(bigDeck(), base([], { pay: "ledger" }))).toThrow(/castTriggerMana/);
  });
});

/** #2023: `mostOverSet` is the born-mana half of the count the plain choice refuses a set on before it searches its orders, so it must never be below what the casts of an order really make for one another. */
describe("cast-trigger mana: the most the casts of a set can make before the last one, over every order (#2023)", () => {
  const def = (over: Partial<CastTrigDef> = {}): CastTrigDef => ({ name: "T", filter: 0, first: false, nth: 0, mana: 1, colors: 8, ...over });
  interface Cast { kinds: number; own?: readonly CastTrigDef[]; adds?: number }
  /** What the casts of one order make before its last cast, counted as the engine's order search does: a ritual's mana at its cast, the battlefield's triggers on a cast, then the cast's own triggers stand for the casts after it. What the last cast makes pays nothing of the set. */
  const madeBy = (live: readonly LiveTrig[], casts: number, order: readonly Cast[]): number => {
    const now = live.map((e) => ({ ...e }));
    const got: CastTrigDef[] = [];
    let n = 0, count = casts;
    for (const x of order.slice(0, -1)) {
      n += x.adds ?? 0;
      got.length = 0;
      fire(now, x.kinds, count, got);
      count++;
      for (const d of got) n += d.mana;
      if (x.own !== undefined) for (const d of x.own) now.push({ def: d, n: 0 });
    }
    return n;
  };
  const orders = <T,>(xs: readonly T[]): T[][] => (xs.length <= 1 ? [xs.slice()] : xs.flatMap((x, i) => orders([...xs.slice(0, i), ...xs.slice(i + 1)]).map((o) => [x, ...o])));
  const best = (live: readonly LiveTrig[], casts: number, set: readonly Cast[]): number => Math.max(...orders(set).map((o) => madeBy(live, casts, o)));
  const bound = (live: readonly LiveTrig[], casts: number, set: readonly Cast[]): number => mostOverSet(live, casts, set.map((x) => x.kinds), set.map((x) => x.own), set.map((x) => x.adds ?? 0));
  test("MUST NOT REJECT, the chain: Birgi on the battlefield and three casts make two units for one another, the two the chain through three 1-drops on one land is paid with", () => {
    const live = [{ def: def(), n: 0 }];
    const set = [{ kinds: 1 }, { kinds: 1 }, { kinds: 4 }];
    expect(bound(live, 0, set)).toBe(2);
    expect(best(live, 0, set)).toBe(2);
  });
  test("MUST NOT REJECT, Birgi IN the set fires on the casts after her: cast first, both other spells are after her and the first of them is not the last cast, one unit; a set of her alone makes none", () => {
    const set = [{ kinds: 1, own: [def()] }, { kinds: 1 }, { kinds: 2 }];
    expect(best([], 0, set)).toBe(1);
    expect(bound([], 0, set)).toBe(1);
    expect(bound([], 0, [set[0]!])).toBe(0);
  });
  test("MUST NOT REJECT, a ritual cast before the last cast gives all it adds; cast alone it gives the set nothing", () => {
    const set = [{ kinds: 2, adds: 3 }, { kinds: 1 }];
    expect(best([], 0, set)).toBe(3);
    expect(bound([], 0, set)).toBe(3);
    expect(bound([], 0, [set[0]!])).toBe(0);
  });
  test("a first-spell line counts once and only when nothing was cast this turn; an Nth-time line once and only when the set reaches the count", () => {
    const rodeo = [{ def: def({ first: true, mana: 2 }), n: 0 }];
    expect(bound(rodeo, 0, [{ kinds: 1 }, { kinds: 1 }])).toBe(2);
    expect(bound(rodeo, 1, [{ kinds: 1 }, { kinds: 1 }])).toBe(0);
    const ashling = (n: number) => [{ def: def({ filter: 6, nth: 3, mana: 4 }), n }];
    expect(bound(ashling(1), 0, [{ kinds: 2 }, { kinds: 4 }, { kinds: 1 }])).toBe(4);
    expect(best(ashling(1), 0, [{ kinds: 2 }, { kinds: 4 }, { kinds: 1 }])).toBe(4);
    expect(bound(ashling(0), 0, [{ kinds: 2 }, { kinds: 4 }, { kinds: 1 }])).toBe(0);
    expect(bound(ashling(3), 0, [{ kinds: 2 }, { kinds: 4 }])).toBe(0);
  });
  test("never below the best order: 4000 random sets (rituals, lines on the battlefield and in the set) against every order played through `fire`, and equal to it most of the time", () => {
    let s = 0x2023;
    const r = (): number => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 4294967296; };
    const kinds = [1, 2, 4, 8, 16, 2 | 8];
    const rdef = (): CastTrigDef => def({ filter: r() < 0.5 ? 0 : kinds[Math.floor(r() * kinds.length)]!, first: r() < 0.15, nth: r() < 0.25 ? 2 + Math.floor(r() * 3) : 0, mana: 1 + Math.floor(r() * 3) });
    let equal = 0, positive = 0;
    for (let t = 0; t < 4000; t++) {
      const live = Array.from({ length: Math.floor(r() * 3) }, () => ({ def: rdef(), n: Math.floor(r() * 3) }));
      const casts = r() < 0.5 ? 0 : 1 + Math.floor(r() * 2);
      const set: Cast[] = Array.from({ length: 1 + Math.floor(r() * 5) }, () => (r() < 0.2 ? { kinds: r() < 0.5 ? 2 : 4, adds: 1 + Math.floor(r() * 3) } : { kinds: kinds[Math.floor(r() * kinds.length)]!, ...(r() < 0.25 ? { own: Array.from({ length: 1 + Math.floor(r() * 2) }, rdef) } : {}) }));
      const b = bound(live, casts, set), most = best(live, casts, set);
      expect(b, `case ${t}`).toBeGreaterThanOrEqual(most);
      if (b === most) equal++;
      if (most > 0) positive++;
    }
    expect(positive).toBeGreaterThan(1500);
    expect(equal).toBeGreaterThan(3000);
  });
});
