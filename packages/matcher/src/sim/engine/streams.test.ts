import { describe, expect, test } from "vitest";
import type { DeckCard } from "../../types.js";
import { fetchTags, withTap } from "../../mana-test-support.js";
import { answerNames } from "../held-answers.js";
import { heldUpCheck, simulate } from "../../goldfish.js";
import { noOpponentsOptions } from "../entry.js";
import { gameStreams, mix, STREAM, simulateLegacy, type LegacyOptions } from "./legacy.js";

/** E1b (#1999; spec section 4 row E1b, section 5 "Random-stream discipline"): per-game streams `rng(mix(seed, game, streamId))`, so the two arms of a pair hold the same opening hand and library in every game. */

const card = (name: string, typeLine: string, manaValue: number, manaCost?: string, extra: Partial<DeckCard> = {}, oracleText = ""): DeckCard => ({
  card: { name, typeLine, oracleText, keywords: [], colors: [], manaValue, ...(manaCost ? { manaCost } : {}), ...(typeLine.startsWith("Basic Land") ? { producedMana: ["G"] } : {}) } as never,
  tags: null,
  ...extra,
});
const fetchSpell = (i: number): DeckCard => ({ ...card(`Fetch ${i}`, "Sorcery", 2, "{1}{G}", { tags: fetchTags({ reach: ["G"], tapped: false } as never) }), card: { name: `Fetch ${i}`, typeLine: "Sorcery", oracleText: "Search your library for a basic land card, put it onto the battlefield, then shuffle.", keywords: [], colors: [], manaValue: 2, manaCost: "{1}{G}" } as never });
/** Unique names throughout, so the opening hand and the library read as a sequence of distinct cards. */
const FETCH_DECK: DeckCard[] = [
  ...Array.from({ length: 36 }, (_, i) => card(`Forest ${i}`, "Basic Land — Forest", 0)),
  ...Array.from({ length: 6 }, (_, i) => fetchSpell(i)),
  ...Array.from({ length: 30 }, (_, i) => card(`Spell ${i}`, "Sorcery", 1 + (i % 4), `{${1 + (i % 4)}}`)),
];

interface Open { hand: string; library: string }
const opens = (deck: DeckCard[], o: Partial<LegacyOptions>): Open[] => {
  const out: Open[] = [];
  simulateLegacy(deck, { ...answerNames(deck), trials: 300, turns: 4, seed: 20261207, observeOpen: (g) => { out[g.trial] = { hand: g.hand.join("|"), library: g.library.join("|") }; }, ...o } as LegacyOptions);
  return out;
};

describe("both arms hold the same opening hand and library in every game", () => {
  test("a deck with fetch spells: greedy against hold-up 2", () => {
    const a = opens(FETCH_DECK, { holdUp: 0 }), b = opens(FETCH_DECK, { holdUp: 2 });
    expect(a.length).toBe(300);
    expect(b).toEqual(a);
  });
  test("with mulligans off as well", () => {
    expect(opens(FETCH_DECK, { holdUp: 2, mulligan: false })).toEqual(opens(FETCH_DECK, { holdUp: 0, mulligan: false }));
  });
  test("the games differ from one another (the equality is not a constant)", () => {
    const a = opens(FETCH_DECK, { holdUp: 0 });
    expect(new Set(a.map((o) => o.hand)).size).toBeGreaterThan(250);
  });
});

describe("the streams", () => {
  const draw = (r: () => number, n: number): number[] => Array.from({ length: n }, () => r());
  test("F18: drawing from the opponent stream leaves the game and policy streams of that game unchanged", () => {
    const s0 = gameStreams(77, 5);
    const g0 = draw(s0.game, 40), p0 = draw(s0.policy, 40);
    const s1 = gameStreams(77, 5);
    draw(s1.opponent, 1000);
    expect(draw(s1.game, 40)).toEqual(g0);
    expect(draw(s1.policy, 40)).toEqual(p0);
    const s2 = gameStreams(77, 5);
    draw(s2.game, 13); draw(s2.opponent, 3);
    expect(draw(s2.policy, 40)).toEqual(p0);
  });
  test("the three streams of one game differ", () => {
    const s = gameStreams(1, 0);
    const a = draw(s.game, 8), b = draw(s.policy, 8), c = draw(s.opponent, 8);
    expect(new Set([a.join(), b.join(), c.join()]).size).toBe(3);
  });
  test("mix is deterministic, an unsigned 32-bit integer, and has no collision across a small grid", () => {
    expect(mix(1, 2, STREAM.GAME)).toBe(mix(1, 2, STREAM.GAME));
    const seen = new Set<number>();
    let n = 0;
    for (const seed of [0, 1, 2, 20261207, 4294967295]) for (let g = 0; g < 400; g++) for (const id of [STREAM.GAME, STREAM.POLICY, STREAM.OPPONENT]) {
      const h = mix(seed, g, id);
      expect(Number.isInteger(h) && h >= 0 && h <= 0xffffffff).toBe(true);
      seen.add(h); n++;
    }
    expect(seen.size).toBe(n);
    expect(mix(1, 2, STREAM.OPPONENT, 3, 4, 5)).not.toBe(mix(1, 2, STREAM.OPPONENT, 3, 4, 6));
    expect(mix(1, 2, 3)).not.toBe(mix(2, 1, 3));
  });
});

describe("byte identity", () => {
  test("two runs give the same bytes, per-game counters on", () => {
    const run = (): string => JSON.stringify(simulateLegacy(FETCH_DECK, { ...answerNames(FETCH_DECK), trials: 200, turns: 8, seed: 5, holdUp: 2, cardsAvailable: "perGame", doNothing: "perGame", heldManaUp: "perGame", landsInHand: "perGame", neverCastable: "perGame" } as LegacyOptions), (_k, v) => (v instanceof Map ? [...v] : v));
    expect(run()).toBe(run());
  });
});

/** E1b round 2: every tie-break draws from the game's POLICY stream. The tests hold the game stream fixed (`streamsFor`) and replace only the policy stream: the opening hands must not move, the choices must, and the policy stream must be what was read (a call count). A tie-break left on hand order,
 *  a policy site reading the game stream, and `policyRand = st.game` each leave the traces of two different policy streams equal, or the policy count at 0. */
describe("the policy stream owns every tie-break", () => {
  // The lands of the accelerant and plain decks share one name, so the land drop's own tie shows in no trace and each deck isolates one tie-break.
  const sameLands = (n: number): DeckCard[] => Array.from({ length: n }, () => card("Forest", "Basic Land — Forest", 0));
  const YOU = { control: "you", token: null };
  /** A card carrying the derived abilities the engine reads (a draw, a search). */
  const tagged = (name: string, typeLine: string, manaCost: string, manaValue: number, abilities: unknown[]): DeckCard => ({
    card: { name, typeLine, oracleText: "", manaCost, keywords: [], colors: [], manaValue } as never,
    tags: { abilities, characteristics: { types: typeLine.split(" — ")[0]!.toLowerCase().split(" "), subtypes: [], colors: [], identity: [], cmc: manaValue, power: null, toughness: null, token: false, keywords: [] } } as never,
  });
  const DECKS: Record<string, DeckCard[]> = {
    // equal-mana-value accelerants (rule 3's cheapest-first tie)
    accelerants: [...sameLands(30), ...Array.from({ length: 10 }, (_, i) => withTap(card(`Rock ${i}`, "Artifact", 2, "{2}"), ["G"]))],
    // equal-mana-value plain spells, only one of which the lands can pay (`choosePlain`'s last key)
    plain: [...sameLands(30), ...Array.from({ length: 12 }, (_, i) => card(`Spell ${i}`, "Sorcery", 3, "{3}"))],
    // lands that tie at the drop (`pickLand`'s first of an exact tie)
    landDrop: [...Array.from({ length: 40 }, (_, i) => card(`Forest ${i}`, "Basic Land — Forest", 0)), ...Array.from({ length: 20 }, (_, i) => card(`Big ${i}`, "Sorcery", 7, "{7}"))],
    // a fetch's pool of equal lands (`chooseFetched`): only the basics ("Pond i") are in its pool, the dropped lands ("Grove i", which enter tapped, so a Pond in hand is dropped first and no drop ties) are not, and the trace below keeps the basics only
    // the bottoming order's ties (`bottomingPick`): nothing is ever cast, so the hand grows past seven and the cleanup cuts one of many nonlands at the same mana value
    // `tutored()`: free artifact tutors, a library of equal-mana-value artifacts nothing casts (`minTies` on the cheapest nonland); the lands are untagged, so no tutor can find them
    tutor: [...sameLands(30), ...Array.from({ length: 6 }, (_, i) => tagged(`Tutor ${i}`, "Sorcery", "{0}", 0, [{ kind: "on-cast", effect: { kind: "search", subject: { ...YOU, type: "artifact" } }, amount: "1", repeats: "once" }])), ...Array.from({ length: 24 }, (_, i) => tagged(`Gem ${i}`, "Artifact", "{9}", 9, []))],
    // `tutored()`'s last fallback, `tiePick(there)`: one tutor of any card, whose only findable cards are the six tagged lands, while the untagged Forests keep a land in hand (so the land branch is not the one taken); the Moors enter tapped, so a Forest in hand is dropped first and the drop's own ties stay out of the trace
    tutorFallback: [...sameLands(25), ...Array.from({ length: 6 }, (_, i) => (() => { const m = withTap(tagged(`Moor ${i}`, "Land", "", 0, []), ["G"]); return { ...m, card: { ...m.card, oracleText: `Moor ${i} enters tapped.` } }; })()), tagged("Any Tutor", "Sorcery", "{0}", 0, [{ kind: "on-cast", effect: { kind: "search", subject: { ...YOU } }, amount: "1", repeats: "once" }]), ...Array.from({ length: 40 }, (_, i) => card(`Big ${i}`, "Sorcery", 9, "{9}"))],
    // the draw/tutor loop's cheapest-first tie: equal cantrips, the lands untagged and one name
    draw: [...sameLands(30), ...Array.from({ length: 14 }, (_, i) => tagged(`Cantrip ${i}`, "Sorcery", "{1}", 1, [{ kind: "on-cast", effect: { kind: "draw-card", subject: YOU }, amount: "1", repeats: "once" }])), ...Array.from({ length: 10 }, (_, i) => card(`Big ${i}`, "Sorcery", 9, "{9}"))],
    // the fixer loop's cheapest-first tie: equal static fixers that make no mana
    fixer: [...sameLands(30), ...Array.from({ length: 14 }, (_, i) => ({ card: { name: `Fixer ${i}`, typeLine: "Enchantment", oracleText: "", keywords: [], colors: [], manaValue: 2, manaCost: "{2}" } as never, tags: { staticFixer: { covers: "basics", colours: ["W", "U", "B", "R", "G"] } } as never })), ...Array.from({ length: 10 }, (_, i) => card(`Big ${i}`, "Sorcery", 9, "{9}"))],
    // the land drop's fallback when every live land enters tapped (`anyOf(live)`): the untapped list is empty
    tappedLands: [...Array.from({ length: 40 }, (_, i) => card(`Tap ${i}`, "Land", 0, undefined, {}, `Tap ${i} enters tapped.`)).map((c) => withTap(c, ["G"])), ...Array.from({ length: 20 }, (_, i) => card(`Big ${i}`, "Sorcery", 7, "{7}"))],
    bottom: [...sameLands(20), ...Array.from({ length: 40 }, (_, i) => card(`Big ${i}`, "Sorcery", 7, "{7}"))],
    fetch: [...Array.from({ length: 30 }, (_, i) => card(`Grove ${i}`, "Land", 0, undefined, {}, `Grove ${i} enters tapped.`)).map((c) => withTap(c, ["G"])), ...Array.from({ length: 8 }, (_, i) => card(`Pond ${i}`, "Basic Land — Forest", 0)), ...Array.from({ length: 6 }, (_, i) => fetchSpell(i)), ...Array.from({ length: 16 }, (_, i) => card(`Spell ${i}`, "Sorcery", 7, "{7}"))],
  };
  /** The game stream of `gameStreams`, the policy stream `policy(game)`, with the number of draws each made. */
  function run(deck: DeckCard[], policy: (game: number) => () => number): { opens: string[]; trace: string[]; policyCalls: number; gameCalls: number } {
    const opens: string[] = [], trace: string[] = [];
    let policyCalls = 0, gameCalls = 0;
    simulateLegacy(deck, {
      ...answerNames(deck), trials: 120, turns: 6, seed: 4242, mulligan: false,
      streamsFor: (seed, g) => {
        const st = gameStreams(seed, g), p = policy(g);
        return { game: () => { gameCalls++; return st.game(); }, policy: () => { policyCalls++; return p(); }, opponent: st.opponent };
      },
      observeOpen: (g) => { opens[g.trial] = `${g.hand.join("|")}#${g.library.join("|")}`; },
      observe: (v) => { trace.push(`${v.trial}:${v.turn}:${v.hand.map((c) => c.name).filter((n) => !n.startsWith("Grove")).sort().join("|")}:${v.landNames.filter((n) => !n.startsWith("Grove")).join("|")}`); },
    } as LegacyOptions);
    return { opens, trace, policyCalls, gameCalls };
  }
  const streamA = (g: number): (() => number) => gameStreams(111, g).policy;
  const streamB = (g: number): (() => number) => gameStreams(222, g).policy;
  // Floors above the 20 default where another tie also moves the trace: the tutor-fallback deck reads 198 moved rows with the policy pick and 121 with `there[0]` (a Forest-less hand takes the land branch, `minTies`, which stays random).
  const FLOOR: Record<string, number> = { fetch: 300, tutorFallback: 160 };
  for (const [name, deck] of Object.entries(DECKS)) {
    test(`${name}: the policy stream is read, moves the choices and leaves the opening hands and the game stream alone`, () => {
      const a = run(deck, streamA), b = run(deck, streamB);
      expect(a.opens.length).toBe(120);
      expect(b.opens).toEqual(a.opens);
      expect(b.gameCalls).toBe(a.gameCalls);
      expect(a.policyCalls).toBeGreaterThan(0);
      const moved = a.trace.filter((x, i) => x !== b.trace[i]).length;
      // The fetch deck's floor is higher: a Pond in hand tied with another still moves the trace when the fetch's own pick does not (140 of 120 x 6 turn rows with the pool left in library order, 413 with the policy shuffle).
      process.stderr.write(`MOVED ${name} ${moved} ${a.policyCalls}\n`);
      process.stderr.write(`MOVED ${name} ${moved} ${a.policyCalls}\n`);
      process.stderr.write(`MOVED ${name} ${moved} ${a.policyCalls}\n`);
      expect(moved).toBeGreaterThan(FLOOR[name] ?? 20);
    });
  }
  test("a constant policy stream picks one end of the tied set: the first tied accelerant at 0, the last at just under 1 (a uniform pick from the tied set, not hand order)", () => {
    const first = run(DECKS.accelerants!, () => () => 0), last = run(DECKS.accelerants!, () => () => 0.999999);
    expect(first.opens).toEqual(last.opens);
    expect(first.trace).not.toEqual(last.trace);
  });
  test.each([0, 2])("under streams \"run\" every site this branch changed is byte for byte today's options-on `simulate` (holdUp %i), on every deck here", (holdUp) => {
    const counters = { cardsAvailable: "perGame", doNothing: "perGame", heldManaUp: "perGame", landsInHand: "perGame", neverCastable: "perGame" } as const;
    const json = (r: unknown): string => JSON.stringify(r, (_k, v) => (v instanceof Map ? [...v] : v));
    for (const [name, deck] of Object.entries(DECKS)) {
      const kinds = answerNames(deck);
      const on = simulate(deck, { trials: 60, turns: 8, seed: 17, holdUp, castPlainSpells: true, answers: kinds.answers, protection: kinds.protection, xAsOne: true, discardToSeven: true, ...counters });
      const fork = simulateLegacy(deck, { trials: 60, turns: 8, seed: 17, holdUp, streams: "run", pay: "ledger", ...noOpponentsOptions({ ...kinds, ...counters }) });
      expect(json(fork), name).toBe(json(on));
    }
  });
  test("heldManaUp on or off, the game is the same under perGame: the end-of-turn peek draws ranks from the policy stream, harmless only because nothing draws from it between the peek and the next cleanup", () => {
    const held = Array.from({ length: 8 }, (_, i) => card(`Held ${i}`, "Instant", 2, "{2}"));
    const deck = [...sameLands(20), ...held, ...Array.from({ length: 32 }, (_, i) => card(`Big ${i}`, "Sorcery", 7, "{7}"))];
    const answers = new Set(held.map((c) => c.card.name));
    // the result carries no card names, so the hands of every turn (which card the cleanup cut) are compared too
    const go = (on: boolean): Record<string, unknown> => {
      const hands: string[] = [];
      const r = JSON.parse(JSON.stringify(simulateLegacy(deck, { trials: 120, turns: 10, seed: 55, mulligan: false, answers, protection: new Set<string>(), doNothing: "perGame", ...(on ? { heldManaUp: "perGame" } : {}), observe: (v) => { hands.push(`${v.trial}:${v.turn}:${v.hand.map((c) => c.name).sort().join("|")}`); } } as LegacyOptions)));
      return { ...r, hands };
    };
    const on = go(true), off = go(false);
    expect(on.heldManaUp).toBeDefined();
    expect(off.heldManaUp).toBeUndefined();
    delete on.heldManaUp; delete on.heldManaUpGames;
    expect(on).toEqual(off);
  });
  test("the end-of-turn peek cuts the same cards as the next cleanup under perGame, with ties (the goldfish hook throws on any difference)", () => {
    const deck = DECKS.bottom!;
    heldUpCheck.on = true; heldUpCheck.cleanups = 0; heldUpCheck.discarded = 0;
    try {
      simulateLegacy(deck, { ...answerNames(deck), trials: 150, turns: 10, seed: 31, mulligan: false, heldManaUp: "perGame", doNothing: "perGame" } as LegacyOptions);
      expect(heldUpCheck.cleanups).toBeGreaterThan(300);
      expect(heldUpCheck.discarded).toBeGreaterThan(300);
    } finally { heldUpCheck.on = false; }
  });
});
