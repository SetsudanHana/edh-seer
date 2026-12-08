import { describe, expect, test } from "vitest";
import { pAtLeast } from "@edh-seer/engine";
import type { DeckCard } from "./types.js";
import { answerNames } from "./sim/held-answers.js";
import { noOpponentsOptions } from "./sim/entry.js";
import { FREE_TAP, fetchTags, ritualLine, tapFor, withLines, withTap } from "./mana-test-support.js";
import { parseGate } from "@edh-seer/tagger/gate";
import { colourMaskOf, simulate, type SimulateResult } from "./goldfish.js";
import { simulateLegacy, type LegacyOptions } from "./sim/engine/legacy.js";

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
const sim = (deck: DeckCard[], o: Partial<LegacyOptions> & { commanders?: DeckCard[] }): SimulateResult => {
  const { commanders, ...rest } = o;
  const h = answerNames([...(commanders ?? []), ...deck]);
  const preset = noOpponentsOptions({ answers: h.answers, protection: h.protection });
  return simulateLegacy(deck, { ...preset, ...(commanders ? { alsoPrice: commanders } : {}), ...rest } as LegacyOptions);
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
  const run = (o: Partial<LegacyOptions> = {}): SimulateResult => sim(deck, { trials: 400, turns: 10, seed: 5, commanders: [cmd], ...o });

  test("the options need the turn's ledger: castPlainSpells", () => {
    expect(() => simulate(deck, { trials: 1, turns: 2, landsInHand: "histogram" })).toThrow(/castPlainSpells/);
  });
  test("with the options absent the result has none of the fields; with them the rest of the result is byte for byte the same", () => {
    const off = simulateLegacy(deck, { trials: 300, turns: 8, seed: 5, answers: new Set(), protection: new Set() });
    const on = simulateLegacy(deck, { trials: 300, turns: 8, seed: 5, answers: new Set(), protection: new Set(), landsInHand: "perGame", neverCastable: "perGame" });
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
    // from the first land on, the one-mana commander is payable: C(T) = 1 on the first turn a land is on the board, and 0 on a turn with no land at all. From the turn after, the plain step has cast it (unit 4.5e: a cast commander is on the battlefield, no longer a card of C(T)), so C = 0.
    const g = onlyCmd.landsInHandGames!;
    let firsts = 0;
    for (let k = 0; k < 50; k++) {
      let first = -1;
      for (let T = 1; T <= 6; T++) {
        const open = g.seen[T - 1]![k]! > 0 && first < 0;
        if (open) first = T;
        expect(g.castable[T - 1]![k], `game ${k} T${T}`).toBe(open ? 1 : 0);
      }
      if (first > 0) firsts++;
    }
    expect(firsts).toBeGreaterThan(0);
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

/** CULTIVATE, with the oracle text the corpus holds (read from Mongo 2026-12-06): "Search your library for up to two basic land cards, reveal those cards, put one onto the battlefield tapped and the other into your hand, then shuffle." {2}{G}, and the tags as the corpus stores it (one search of two, one `enters`). */
const cultivate = (cost = "{2}{G}", mv = 3, name = "Cultivate", searched = 2, entered = 1): DeckCard => {
  const base = fetchTags({ kind: "spell", tapped: true, reach: ["W", "U", "B", "R", "G"] });
  const land = { control: "you", token: null, type: "land", basic: true };
  const abilities = [
    { kind: "on-cast", effect: { kind: "search", subject: land }, amount: String(searched), emits: [{ verb: "search", subject: { ...land, fromZone: "library" } }], librarySearch: "yours", toZone: "battlefield", clause: 1, repeats: "once", count: { floor: searched, ceiling: searched } },
    { kind: "on-cast", effect: { kind: "" }, amount: String(entered), emits: [{ verb: "enters", subject: { ...land, entersTapped: true, fromZone: "library", owner: "you" } }], clause: 1, repeats: "once", count: { floor: entered, ceiling: entered } },
    { kind: "on-cast", effect: { kind: "" }, emits: [{ verb: "shuffle", subject: { control: "you", token: null } }], clause: 1, repeats: "once" },
  ];
  return { card: { name, typeLine: "Sorcery", oracleText: searched === 2 ? "Search your library for up to two basic land cards, reveal those cards, put one onto the battlefield tapped and the other into your hand, then shuffle." : "Search your library for a basic land card, put that card onto the battlefield tapped, then shuffle.", manaCost: cost, keywords: [], colors: [], manaValue: mv } as never, tags: { ...base, abilities, characteristics: { types: ["sorcery"], subtypes: [], colors: [], identity: [], cmc: mv, power: null, toughness: null, token: false, keywords: [] } } as never };
};
const big16 = (i: number): DeckCard => card(`Blank 16 ${i}`, "Sorcery", 16, "{16}");

describe("OWNER RULING 2026-12-06: under plain casting a land a land-to-hand spell fetches is a real card of the hand", () => {
  const trackCast = (deck: DeckCard[], trials: number, turns: number, o: Partial<LegacyOptions> = {}) => {
    // Cultivate is an accelerant, cast before `observe` runs: it was cast on the first turn whose observed hand lacks it after a turn that had it.
    const had = new Map<number, number>(), castAt = new Map<number, number>();
    const turnView = new Map<string, { drewLand: boolean; landDrop: boolean; landsOnBoard: number; made: number }>();
    const r = sim(deck, { trials, turns, seed: 11, mulligan: false, landsInHand: "perGame", observe: (v) => {
      turnView.set(`${v.turn}:${v.trial}`, { drewLand: v.drewLand, landDrop: v.landDrop, landsOnBoard: v.landsOnBoard, made: v.made });
      const has = v.hand.some((c) => c.name === "Cultivate");
      if (has) had.set(v.trial, v.turn);
      else if (had.get(v.trial) === v.turn - 1 && !castAt.has(v.trial)) castAt.set(v.trial, v.turn);
    }, ...o });
    return { r, castAt, turnView, lastHad: had };
  };
  test("a land fetched to the hand is played the turn it arrives when that turn's drop was unused (CR 305.1: any time in your main phase), else the next turn: either way the board gains the drop and the fetch, and L(T) stays 0", () => {
    const deck = [cultivate(), ...forests(9), ...many(30, big16)];
    const { r, castAt, turnView } = trackCast(deck, 6000, 8);
    const g = r.landsInHandGames!;
    let used = 0;
    for (const [k, Tc] of castAt) {
      if (Tc < 2 || Tc >= 8 || g.lands[Tc - 1]![k] !== 0) continue;
      const now = turnView.get(`${Tc}:${k}`)!, before = turnView.get(`${Tc - 1}:${k}`)!, next = turnView.get(`${Tc + 1}:${k}`)!;
      if (next.drewLand) continue;
      // the board gains the battlefield land and one drop (the opening one, or the late one) on T(c)
      expect(now.landsOnBoard - before.landsOnBoard, `game ${k} T${Tc}`).toBe(2);
      // opening drop used: the fetched land waits for T(c+1); unused: it was played on T(c), so T(c+1) has nothing to drop
      expect(next.landDrop, `game ${k}: the fetched land is played on T${now.landDrop ? Tc + 1 : Tc}`).toBe(now.landDrop);
      expect(g.lands[Tc]![k], `game ${k} L(T${Tc + 1})`).toBe(0);
      expect(g.played[Tc]![k]! - g.played[Tc - 1]![k]!, "one drop between the two counts").toBe(1);
      if (now.landDrop) used++;
    }
    expect(used, "the opening drop was used").toBeGreaterThan(3);
  }, 60_000);
  test("a turn with no land to play at its opening plays the land a free Cultivate fetches to the hand on that same turn (CR 305.1)", () => {
    const deck = [cultivate("{0}", 0), ...forests(9), ...many(30, big16)];
    const views: { first: boolean; landsOnBoard: number; handLands: number }[] = [];
    sim(deck, { trials: 800, turns: 1, seed: 4, mulligan: false, forceName: "Cultivate", forceTurn: 1, observe: (v) => {
      views.push({ first: v.landDrop, landsOnBoard: v.landsOnBoard, handLands: v.hand.filter((c) => c.isLand).length });
    } });
    const noLand = views.filter((x) => !x.first), landed = views.filter((x) => x.first);
    expect(noLand.length, "some opening hands hold no land").toBeGreaterThan(10);
    // no opening land: the fetch puts one on the battlefield (tapped) and one in the hand, which is played at once: two lands, none left in hand
    for (const x of noLand) { expect(x.landsOnBoard).toBe(2); expect(x.handLands).toBe(0); }
    // an opening land used: the fetched land waits in the hand for the next turn
    for (const x of landed) { expect(x.landsOnBoard).toBe(2); expect(x.handLands).toBeGreaterThanOrEqual(1); }
  }, 60_000);
  test("a split fetch finds from ONE pool, the lands the text allows: a library with one basic and many nonbasics yields exactly one land, and never a nonbasic", () => {
    const wastes = (i: number): DeckCard => ({ ...card(`Wastes ${i}`, "Land", 0), card: { name: `Wastes ${i}`, typeLine: "Land", oracleText: "", keywords: [], colors: [], manaValue: 0, producedMana: ["G"] } as never });
    const deck = [cultivate("{0}", 0), card("Forest", "Basic Land — Forest", 0), ...many(8, wastes), ...many(10, big16)];
    deck[1] = { ...deck[1]!, card: { ...deck[1]!.card, producedMana: ["G"] } };
    const views: { found: number; handForest: boolean }[] = [];
    sim(deck, { trials: 600, turns: 2, seed: 5, mulligan: false, forceName: "Cultivate", forceTurn: 1, landsInHand: "histogram", observe: (v) => {
      if (v.turn === 1) views.push({ found: v.landsOnBoard - (v.landDrop ? 1 : 0), handForest: v.hand.some((c) => c.name === "Forest") });
    } });
    expect(views.filter((x) => x.found === 1).length, "the Forest was in the library in some games").toBeGreaterThan(50);
    for (const [i, x] of views.entries()) {
      expect(x.found, `game ${i}`).toBeLessThanOrEqual(1);
      expect(x.found === 1 && x.handForest, `game ${i}: found the only basic AND holds it`).toBe(false);
    }
  }, 60_000);
  test("the battlefield half of a split fetch is the real card, not the deck-wide colour union: one Island in the deck goes to the hand, the battlefield land is a Forest, and {U}{U} is not payable the next turn on one blue source", () => {
    const island = { ...card("Island 0", "Basic Land — Island", 0), card: { name: "Island 0", typeLine: "Basic Land — Island", oracleText: "", keywords: [], colors: [], manaValue: 0, producedMana: ["U"] } as never } as DeckCard;
    const uu = (i: number): DeckCard => card(`UU 2 ${i}`, "Sorcery", 2, "{U}{U}");
    const deck = [cultivate("{0}", 0), ...forests(30), island, ...many(8, uu), ...many(10, big16)];
    const U = colourMaskOf(island);
    const at1: { handIsland: boolean }[] = [], at2: { uSources: number; uuInHand: number }[] = [];
    const r = sim(deck, { trials: 1500, turns: 2, seed: 8, mulligan: false, forceName: "Cultivate", forceTurn: 1, landsInHand: "perGame", observe: (v) => {
      if (v.turn === 1) at1.push({ handIsland: v.hand.some((c) => c.name === "Island 0") });
      else at2.push({ uSources: v.sources.filter((x) => (x.colors & U) !== 0).length, uuInHand: v.hand.filter((c) => c.name.startsWith("UU 2")).length });
    } });
    let scenario = 0, withUU = 0;
    for (let k = 0; k < at2.length; k++) {
      // the deck has ONE blue land: no board can have two blue sources
      expect(at2[k]!.uSources, `game ${k}`).toBeLessThanOrEqual(1);
      if (at1[k]!.handIsland) scenario++;
      if (at2[k]!.uuInHand > 0) { withUU++; expect(r.landsInHandGames!.castable[1]![k], `game ${k}: {U}{U} on one blue source`).toBe(0); }
    }
    expect(scenario, "the Island went to the hand in some games").toBeGreaterThan(50);
    expect(withUU, "a {U}{U} spell was in hand on T2").toBeGreaterThan(50);
  }, 60_000);
  test("an accelerant that the late land makes affordable is cast the same turn: no opening land, a free Cultivate, then a {1} Reach (the fetched land is played, then Reach is cast)", () => {
    const reach = cultivate("{1}", 1, "Reach One");
    const deck = [cultivate("{0}", 0), reach, ...forests(4), ...many(22, big16)];
    const views: { first: boolean; landsOnBoard: number; reachInHand: boolean; handLands: number }[] = [];
    sim(deck, { trials: 1500, turns: 1, seed: 6, mulligan: false, forceName: "Cultivate", forceTurn: 1, observe: (v) => {
      views.push({ first: v.landDrop, landsOnBoard: v.landsOnBoard, reachInHand: v.hand.some((c) => c.name === "Reach One"), handLands: v.hand.filter((c) => c.isLand).length });
    } });
    const noLand = views.filter((x) => !x.first);
    expect(noLand.length).toBeGreaterThan(20);
    // Cultivate: battlefield land + the late drop = 2; then Reach is payable from the late land and is cast: a second battlefield land = 3, its own hand land waiting
    for (const x of noLand) expect(x.reachInHand, "Reach is never left uncast with a land to pay it").toBe(false);
    const cast = noLand.filter((x) => x.landsOnBoard === 3);
    expect(cast.length, "Reach was in the opening hand in some games").toBeGreaterThan(3);
    for (const x of cast) expect(x.handLands).toBe(1);
    for (const x of noLand) expect(x.landsOnBoard === 2 || x.landsOnBoard === 3).toBe(true);
  }, 60_000);
  test("the hand land is chosen by need: 30 Forests, 5 Islands and blue spells in hand, the hand land is an Island whenever the board has no blue", () => {
    const island = (i: number): DeckCard => card(`Island ${i}`, "Basic Land — Island", 0);
    const islandCard = { ...island(0), card: { ...island(0).card, producedMana: ["U"] } };
    const blue = (i: number): DeckCard => card(`Blue 2 ${i}`, "Sorcery", 2, "{1}{U}");
    const isl = (i: number): DeckCard => ({ ...island(i), card: { ...island(i).card, producedMana: ["U"] } });
    const U = colourMaskOf(islandCard);
    const mk = (first: DeckCard): DeckCard[] => [first, ...forests(30), ...many(5, isl), ...many(8, blue), ...many(10, big16)];
    const run = (first: DeckCard) => {
      const out: { dropped: number; hand: string[]; blueInHand: boolean }[] = [];
      sim(mk(first), { trials: 800, turns: 1, seed: 9, mulligan: false, forceName: first.card.name, forceTurn: 1, observe: (v) => {
        out.push({ dropped: v.sources.length > 0 ? v.sources[0]!.colors : 0, hand: v.hand.map((c) => c.name), blueInHand: v.hand.some((c) => c.name.startsWith("Blue 2")) });
      } });
      return out;
    };
    const withFetch = run(cultivate("{0}", 0));
    let hit = 0;
    for (let k = 0; k < withFetch.length; k++) {
      const f = withFetch[k]!;
      // `sources` at T1 is the opening drop alone (the fetched land enters tapped). A blue spell in hand and a Forest dropped: no Island was in the hand (the drop would have been one), so all five are still in the library.
      if (!f.blueInHand || f.dropped === 0 || (f.dropped & U) !== 0) continue;
      hit++;
      expect(f.hand.some((n) => n.startsWith("Island")), `game ${k}: the hand land is an Island: ${JSON.stringify(f)}`).toBe(true);
    }
    expect(hit).toBeGreaterThan(30);
  }, 60_000);
  test("the fetched land leaves the library: drawing it later does not count it twice (9 Forests, one to the battlefield and one to the hand, 8 are ever seen)", () => {
    const deck = [cultivate(), ...forests(9), ...many(10, big16)];
    const { r } = trackCast(deck, 300, 16);
    const g = r.landsInHandGames!;
    // 20 cards, 23 seen by T16: every game draws every card. A Cultivate cast while a land is left in the library takes one to the battlefield (never seen) and moves one to the hand (seen once), so 8 of the 9 Forests are ever seen; cast after all nine were drawn, it finds none and 9 are seen. Counting the fetched card AND drawing it would give 10.
    let eight = 0;
    for (let k = 0; k < 300; k++) {
      const seen = g.seen[15]![k]!;
      expect([8, 9], `game ${k}: ${seen} lands seen`).toContain(seen);
      if (seen === 8) eight++;
      expect(seen).toBe(g.lands[15]![k]! + g.played[15]![k]! + g.discarded[15]![k]!);
    }
    expect(eight, "the fetch took a land out of the library in most games").toBeGreaterThan(100);
  }, 60_000);
});

describe("OWNER RULING 2026-12-06: a fetch chooses its land by need now, then by the deck's colour weight", () => {
  const land = (name: string, type: string, c: string): DeckCard => ({ card: { name, typeLine: `Basic Land — ${type}`, oracleText: "", keywords: [], colors: [], manaValue: 0, producedMana: [c] } as never, tags: null });
  const pips = (n: number, c: string): string => `{${c}}`.repeat(n);
  // 60 blue pips against 40 black in the deck's costs; an Island / Swamp pool and nothing else
  const blue6 = card("Blue 6", "Sorcery", 6, pips(6, "U")), blue6b = card("Blue 6b", "Sorcery", 6, pips(6, "U"));
  const black4 = card("Black 4", "Sorcery", 4, pips(4, "B")), black4b = card("Black 4b", "Sorcery", 4, pips(4, "B"));
  const pool = (): DeckCard[] => [...many(3, (i) => land(`Island ${i}`, "Island", "U")), ...many(3, (i) => land(`Swamp ${i}`, "Swamp", "B"))];
  const U = colourMaskOf(land("I", "Island", "U")), B = colourMaskOf(land("S", "Swamp", "B"));
  /** T1 games with no opening land: the late drop plays a fetched hand land, so the one source at T1 is the land the fetch chose for the hand. */
  const fetchedColours = (deck: DeckCard[], keep: (hand: string[]) => boolean, o: Partial<LegacyOptions> & { commanders?: DeckCard[] } = {}): number[] => {
    const out: number[] = [];
    sim(deck, { trials: 30000, turns: 1, seed: 12, mulligan: false, forceName: "Cultivate", forceTurn: 1, ...o, observe: (v) => {
      if (!v.landDrop && keep(v.hand.map((c) => c.name)) && v.sources.length === 1) out.push(v.sources[0]!.colors);
    } });
    return out;
  };
  test("no unmet need, a deck of 60 blue pips and 40 black: the fetched land is an Island", () => {
    // 6 + 6 blue pips... scaled to 60 : 40 by the pips of two blue and two black spells below (12 : 8)
    const deck = [cultivate("{0}", 0), ...pool(), blue6, blue6b, black4, black4b, ...many(14, (i) => card(`Pad ${i}`, "Sorcery", 16, "{16}"))];
    const got = fetchedColours(deck, (h) => !h.some((n) => /^(Blue|Black)/.test(n)));
    expect(got.length, "the case occurs").toBeGreaterThan(8);
    expect(new Set(got)).toEqual(new Set([U]));
  }, 120_000);
  test("need decides over distribution: a black spell in hand, a blue-heavy deck, no black on the board: the fetched land is a Swamp", () => {
    const deck = [cultivate("{0}", 0), ...pool(), blue6, blue6b, black4, ...many(14, (i) => card(`Pad ${i}`, "Sorcery", 16, "{16}"))];
    const got = fetchedColours(deck, (h) => h.includes("Black 4") && !h.some((n) => n.startsWith("Blue")));
    expect(got.length, "the case occurs").toBeGreaterThan(8);
    expect(new Set(got)).toEqual(new Set([B]));
  }, 60_000);
  test("the commander's colour is need: a black commander in the command zone, no coloured spell in hand, a blue-heavy deck: a Swamp", () => {
    const cmd = card("Black Cmd", "Legendary Creature — Cat", 2, pips(2, "B"));
    const deck = [cultivate("{0}", 0), ...pool(), blue6, blue6b, ...many(14, (i) => card(`Pad ${i}`, "Sorcery", 16, "{16}"))];
    const got = fetchedColours(deck, (h) => !h.some((n) => n.startsWith("Blue")), { commanders: [cmd] });
    expect(got.length, "the case occurs").toBeGreaterThan(8);
    expect(new Set(got)).toEqual(new Set([B]));
  }, 60_000);
  test("a battlefield-only fetch (Rampant Growth) puts the real land on the board: no source is two colours (the deck-wide wildcard was)", () => {
    const deck = [cultivate("{0}", 0, "Rampant 0", 1, 1), ...pool(), blue6, black4, ...many(8, (i) => card(`Pad ${i}`, "Sorcery", 16, "{16}"))];
    let seen = 0;
    sim(deck, { trials: 2000, turns: 2, seed: 3, mulligan: false, forceName: "Rampant 0", forceTurn: 1, observe: (v) => {
      if (v.turn !== 2) return;
      for (const x of v.sources) { seen++; expect(x.colors === U || x.colors === B, `a source of colours ${x.colors}`).toBe(true); }
    } });
    expect(seen).toBeGreaterThan(500);
  }, 60_000);
});

describe("OWNER RULING 2026-12-06, extended to a land that is itself the fetch (Evolving Wilds): a real chosen card, or nothing", () => {
  const land = (name: string, type: string, c: string): DeckCard => ({ card: { name, typeLine: `Basic Land — ${type}`, oracleText: "", keywords: [], colors: [], manaValue: 0, producedMana: [c] } as never, tags: null });
  const pips = (n: number, c: string): string => `{${c}}`.repeat(n);
  const wilds = (): DeckCard => ({ card: { name: "Evolving Wilds", typeLine: "Land", oracleText: "{T}, Sacrifice this land: Search your library for a basic land card, put it onto the battlefield tapped, then shuffle.", keywords: [], colors: [], manaValue: 0 } as never, tags: fetchTags({ kind: "permanent", tapped: true, reach: ["W", "U", "B", "R", "G"] }, { cost: { ...FREE_TAP, sacrificeSelf: true } }) });
  const pool = (): DeckCard[] => [...many(3, (i) => land(`Island ${i}`, "Island", "U")), ...many(3, (i) => land(`Swamp ${i}`, "Swamp", "B"))];
  const U = colourMaskOf(land("I", "Island", "U")), B = colourMaskOf(land("S", "Swamp", "B"));
  const spells = (): DeckCard[] => [card("Blue 6", "Sorcery", 6, pips(6, "U")), card("Blue 6b", "Sorcery", 6, pips(6, "U")), card("Black 4", "Sorcery", 4, pips(4, "B")), card("Black 4b", "Sorcery", 4, pips(4, "B")), ...many(14, (i) => card(`Pad ${i}`, "Sorcery", 16, "{16}"))];
  /** Games whose only land is the Wilds, played at T1 (it is gone from the T1 hand, and no land is left there), and nothing else by T2: the one source standing on T2 is the land it found. */
  const found = (deck: DeckCard[], keepHand: (hand: string[]) => boolean): number[] => {
    const out: number[] = [];
    const t1 = new Map<number, string[]>();
    sim(deck, { trials: 30000, turns: 2, seed: 12, mulligan: false, forceName: "Evolving Wilds", forceTurn: 1, observe: (v) => {
      if (v.turn === 1) t1.set(v.trial, v.hand.map((c) => c.name));
      else if (v.landsOnBoard === 1 && v.sources.length === 1 && keepHand(t1.get(v.trial) ?? ["Blue 6"]) && !(t1.get(v.trial) ?? []).some((n) => /^(Evolving|Island|Swamp)/.test(n))) out.push(v.sources[0]!.colors);
    } });
    return out;
  };
  test("no unmet need, 60 blue pips against 40 black: the Wilds finds an Island", () => {
    const got = found([wilds(), ...pool(), ...spells()], (h) => !h.some((n) => /^(Blue|Black)/.test(n)));
    expect(got.length, "the case occurs").toBeGreaterThan(8);
    expect(new Set(got)).toEqual(new Set([U]));
  }, 120_000);
  test("a black spell in hand and no black on the board: the Wilds finds a Swamp, whatever the deck's weight", () => {
    const got = found([wilds(), ...pool(), ...spells()], (h) => h.includes("Black 4") && !h.some((n) => n.startsWith("Blue")));
    expect(got.length, "the case occurs").toBeGreaterThan(8);
    expect(new Set(got)).toEqual(new Set([B]));
  }, 120_000);
  test("the land enters as its own colours (one of the two), never the wildcard of every colour the deck's lands make", () => {
    const got = found([wilds(), ...pool(), ...spells()], () => true);
    expect(got.length).toBeGreaterThan(8);
    for (const c of got) expect(c === U || c === B, `colours ${c}`).toBe(true);
  }, 120_000);
  test("a library with no land the text can find: the Wilds is sacrificed and no land enters, and the drop is used", () => {
    const deck = [wilds(), ...spells()];
    let seen = 0;
    const r = sim(deck, { trials: 2000, turns: 3, seed: 5, mulligan: false, forceName: "Evolving Wilds", forceTurn: 1, landsInHand: "perGame", observe: (v) => {
      if (v.turn === 1 && v.landDrop) { seen++; expect(v.landsOnBoard).toBe(0); expect(v.sources.length).toBe(0); }
    } });
    expect(seen, "the Wilds was played").toBeGreaterThan(500);
    const g = r.landsInHandGames!;
    for (let k = 0; k < 2000; k++) for (let T = 0; T < 3; T++) expect(g.seen[T]![k], `T${T + 1} game ${k}`).toBe(g.lands[T]![k]! + g.played[T]![k]! + g.discarded[T]![k]!);
  }, 60_000);
});

describe("a fetched card's OWN entry counts: a Triome found by an untapped fetch enters tapped", () => {
  const triome = (): DeckCard => withTap({ card: { name: "Ketria Triome", typeLine: "Land — Forest Island Mountain", oracleText: "({T}: Add {G}, {U}, or {R}.)\nThis land enters tapped.\nCycling {3} ({3}, Discard this card: Draw a card.)", keywords: [], colors: [], manaValue: 0, producedMana: ["G", "U", "R"] } as never, tags: null }, ["G", "U", "R"]);
  const delta = (): DeckCard => ({ card: { name: "Polluted Delta", typeLine: "Land", oracleText: "{T}, Pay 1 life, Sacrifice this land: Search your library for an Island or Swamp card, put it onto the battlefield, then shuffle.", keywords: [], colors: [], manaValue: 0 } as never, tags: fetchTags({ kind: "permanent", tapped: false, reach: ["U", "B"] }, { cost: { ...FREE_TAP, sacrificeSelf: true } }) });
  const untappedSpell = (name: string, text: string): DeckCard => {
    const c = cultivate("{0}", 0, name, 1, 1);
    const ft = fetchTags({ kind: "spell", tapped: false, reach: ["G"] });
    return { card: { ...c.card, oracleText: text } as never, tags: { ...c.tags, landFetch: ft.landFetch, manaLines: ft.manaLines } as never };
  };
  const one = (i: number): DeckCard => card(`One ${i}`, "Sorcery", 1, "{1}");
  /** T1 games with the fetch and nothing else to play: the Triome is the only land the fetch can find. */
  const run = (fetch: DeckCard, afterDrop: boolean): { n: number } => {
    let n = 0;
    const deck = [fetch, triome(), ...many(4, one), ...many(12, big16)];
    const r = sim(deck, { trials: 4000, turns: 1, seed: 7, mulligan: false, forceName: fetch.card.name, forceTurn: 1, landsInHand: "perGame", observe: (v) => {
      if (v.turn !== 1 || v.landsOnBoard !== 1 || v.hand.some((c) => c.name === "Ketria Triome")) return;
      n++;
      expect(v.sources.length, "the Triome entered tapped: nothing taps for mana this turn").toBe(0);
      expect(v.pool).toBe(0);
    } });
    expect(n, "the case occurs").toBeGreaterThan(50);
    // a land drop is made before the turn's count, so a one-drop is judged on the board it leaves; a fetch SPELL is cast after it, and is judged by the observed sources and pool above
    if (!afterDrop) return { n };
    const g = r.landsInHandGames!.castable[0]!;
    // a one-drop is not payable from a land that has not untapped: no game with the Triome fetched has anything castable
    let zero = 0;
    for (const c of g) if (c === 0) zero++;
    expect(zero).toBeGreaterThan(n - 1);
    return { n };
  };
  test("Polluted Delta (untapped fetchland) finds the Triome tapped", () => { run(delta(), true); }, 60_000);
  test.each([["Nature's Lore", "Search your library for a Forest card, put that card onto the battlefield, then shuffle."], ["Three Visits", "Search your library for a Forest card, put it onto the battlefield, then shuffle."]])("%s (untapped fetch spell) finds the Triome tapped", (name, text) => { run(untappedSpell(name, text), false); }, 60_000);
});

describe("needPips reads what payableAtOpen reads: an accelerant commander already cast demands nothing", () => {
  const land = (name: string, type: string, c: string): DeckCard => ({ card: { name, typeLine: `Basic Land — ${type}`, oracleText: "", keywords: [], colors: [], manaValue: 0, producedMana: [c] } as never, tags: null });
  const U = colourMaskOf(land("I", "Island", "U"));
  test("a {B}{B} dork commander already cast (from a rock, the lands make no black), a blue-heavy deck, a later fetch with no other need: an Island", () => {
    const cmd = withTap(card("Black Dork", "Legendary Creature — Elf", 2, "{B}{B}"), ["R"]);
    const rock = withTap(card("Black Rock", "Artifact", 0, "{0}"), ["B"], 2);
    const fetchSpell = cultivate("{0}", 0, "Rampant 0", 1, 1);
    const forest = (i: number): DeckCard => card(`Forest ${i}`, "Basic Land — Forest", 0);
    const pool = [...many(3, (i) => land(`Island ${i}`, "Island", "U")), ...many(3, (i) => land(`Swamp ${i}`, "Swamp", "B"))];
    const deck = [fetchSpell, rock, ...many(6, forest), ...pool, card("Blue 6", "Sorcery", 6, "{U}".repeat(6)), card("Blue 6b", "Sorcery", 6, "{U}".repeat(6)), ...many(10, (i) => card(`Pad ${i}`, "Sorcery", 16, "{16}"))];
    const B = colourMaskOf(land("S", "Swamp", "B")), R = colourMaskOf(card("Mtn", "Basic Land — Mountain", 0));
    const cand: { trial: number; colors: number; lands: number }[] = [];
    const early = new Set<number>();
    const r = sim(deck, { trials: 100000, turns: 4, seed: 9, landsInHand: "perGame", mulligan: false, commanders: [cmd], forceName: "Rampant 0", forceTurn: 3, observe: (v) => {
      // the commander is out BEFORE the fetch turn: by turn 2 its tap (red) is already a source (a source of a card cast this turn shows too), so it was cast by turn 2, before the fetch of turn 3
      if (v.turn === 2 && v.sources.some((x) => x.colors === R && x.mana === 1)) early.add(v.trial);
      // a pool land drawn and played before the fetch would be a pool source before the fetched land stands
      if (v.turn <= 3 && v.sources.some((x) => x.mana === 1 && (x.colors === U || x.colors === B))) early.delete(v.trial);
      if (v.turn !== 4 || !early.has(v.trial)) return;
      // exactly one pool-coloured source: a pool land drawn and played would be a second one, so this one is the fetched land
      const pl = v.sources.filter((x) => x.mana === 1 && (x.colors === U || x.colors === B));
      if (pl.length === 1) cand.push({ trial: v.trial, colors: pl[0]!.colors, lands: v.landsOnBoard });
    } });
    // the fetch was cast: one land stands on the board that was never played from the hand (the ledger counts the plays)
    const played = r.landsInHandGames!.played[3]!;
    const got = cand.filter((c) => c.lands - played[c.trial]! === 1).map((c) => c.colors);
    expect(got.length, "the case occurs").toBeGreaterThan(8);
    expect(new Set(got)).toEqual(new Set([U]));
  }, 120_000);
});

describe("the ritual count asks the reserve of the board the spell makes (the plain step's boardAfter)", () => {
  test("hold-up 2, a land that taps for {G} once an artifact is out, Dark Ritual and a {2} artifact: the artifact is payable only through the ritual and its reserve only with the artifact on the board, and C(T) counts both", () => {
    const gateLand = (i: number): DeckCard => withLines(card(`Gate Land ${i}`, "Land", 0), [tapFor(["G"], { gate: parseGate("you control an artifact") })]);
    const trinket = card("Trinket", "Artifact", 2, "{2}");
    const ritual = withLines(card("Dark Ritual", "Instant", 1, "{G}"), [ritualLine(["G"], 3)]);
    const deck = [...forests(6), ...many(3, gateLand), trinket, ritual, ...many(20, big16)];
    const spot: string[] = [];
    const r = sim(deck, { trials: 4000, turns: 5, seed: 3, holdUp: 2, mulligan: false, landsInHand: "perGame", doNothing: "perGame", observe: (v) => {
      const names = v.hand.map((c) => c.name);
      // two Forests and a gated land that is off: two mana, three lands
      if (names.includes("Trinket") && names.includes("Dark Ritual") && v.landsOnBoard === 3 && v.made === 2) spot.push(`${v.turn}:${v.trial}`);
    } });
    expect(spot.length, "the case occurs").toBeGreaterThan(10);
    const g = r.landsInHandGames!, codes = r.doNothingGames!;
    let plays = 0;
    for (const key of spot) {
      const [T, k] = key.split(":").map(Number) as [number, number];
      // nothing else in hand can be cast (a {16} blank): a turn that played at all played the ritual and the artifact, and C(T) must count both
      if (codes[T - 1]![k] !== 0) continue;
      plays++;
      expect(g.castable[T - 1]![k]!, `T${T} game ${k}`).toBeGreaterThanOrEqual(2);
    }
    expect(plays, "the plain step cast the pair on the board the artifact makes").toBeGreaterThan(3);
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
    // {1} SPELLS (E1b, per-game streams): with {3} ones, two of the 1,000 games keep two lands and draw no third in 15 turns, so 19 and 20 distinct {3} cards ended never-payable and "0 or 1" failed on the luck of the draw, not on the Vision. Any land pays a {1}.
    const deck = [...forests(37), vision, card("Off 1", "Sorcery", 1, "{U}"), ...many(61, (i) => card(`Vanilla 1 ${i}`, "Sorcery", 1, "{1}"))];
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
