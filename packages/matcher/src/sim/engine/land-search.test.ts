/** A SEARCH FOR UP TO N BASIC LANDS (#1993): "that share a land type", "and/or Gate cards", and a land given up for it as a trigger resolves. Real rows from Mongo at DERIVE 643 (`__fixtures__/land-search-cards.json`), some with another cost so that a small deck casts them. */
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, test, vi } from "vitest";
import type { DeckCard } from "../../types.js";
import { manaTags } from "../../mana-test-support.js";
import { planCard } from "./clause-plan.js";
import { countCheck } from "./counts.js";
import { EV_CAST, EV_ENTERS, EV_LEAVES, EV_SHUFFLE } from "./events.js";
import { NOTHING_DIES } from "./half-card.js";
import { boardCheck, extraCheck, simulateLegacy, zoneCheck, type LegacyOptions } from "./legacy.js";
import { readCard, trustedCard } from "./more-triggers.js";
import { fetchedCards, makeLandPolicy, type LandPolicyEnv } from "./policy.js";

vi.setConfig({ testTimeout: 30_000 });
const fx = JSON.parse(readFileSync(new URL("./__fixtures__/land-search-cards.json", import.meta.url), "utf8")) as Record<string, unknown>;
const real = (n: string, over: Record<string, unknown> = {}): DeckCard => { const d = structuredClone(fx[n]) as DeckCard; d.card = { ...d.card, ...over } as never; return d; };
const times = (n: number, f: () => DeckCard): DeckCard[] => Array.from({ length: n }, f);
const COLOR: Record<string, string> = { Forest: "G", Island: "U", Swamp: "B", Plains: "W" };
const basic = (n: string) => (): DeckCard => ({ card: { name: n, typeLine: n === "Wastes" ? "Basic Land" : `Basic Land — ${n}`, oracleText: `({T}: Add {${COLOR[n] ?? "C"}}.)`, keywords: [], colors: [], colorIdentity: [], producedMana: [COLOR[n] ?? "C"], manaValue: 0, manaCost: "", layout: "normal" }, tags: null }) as unknown as DeckCard;
const blank = (mv: number): DeckCard => ({ card: { name: `Vanilla ${mv}`, typeLine: "Creature — Bear", oracleText: "", keywords: [], colors: [], colorIdentity: [], manaValue: mv, manaCost: `{${mv}}`, power: "1", toughness: "1", layout: "normal" }, tags: null }) as unknown as DeckCard;

/** An instant to hold up: read (it has tags), since a card with none is played as a blank and never held. */
const answer = (manaCost: string) => (): DeckCard => { const b = blank(1); return { card: { ...b.card, name: "Answer", typeLine: "Instant", manaCost }, tags: manaTags([]) } as unknown as DeckCard; };
type Trace = Parameters<NonNullable<LegacyOptions["clauseTrace"]>>[0];
const play = (deck: DeckCard[], extra: Partial<LegacyOptions> = {}): Trace[] => {
  const ev: Trace[] = [];
  simulateLegacy(deck, { answers: new Set<string>(), protection: new Set<string>(), trials: 80, turns: 8, seed: 5, holdUp: 0, mulligan: false, memoCheck: true, clauseTrace: (e) => ev.push(e), ...extra });
  return ev;
};
/** The lands that moved for each resolution of a search of `card`: what it gave up and what it found, to the shuffle that ends it. */
const moves = (ev: Trace[], card: string): { trial: number; moved: string[] }[] => {
  const out: { trial: number; moved: string[] }[] = [];
  ev.forEach((e, at) => {
    if (e.kind !== "step" || e.card !== "search" || !e.clause!.startsWith(`${card}#`)) return;
    const moved: string[] = [];
    for (let i = at + 1; !(ev[i]!.kind === "emit" && ev[i]!.event === EV_SHUFFLE); i++) if (ev[i]!.kind === "emit" && ev[i]!.event === EV_ENTERS) moved.push(ev[i]!.card);
    // What left right before the search is what was given up for it.
    for (let i = at - 1; i >= 0 && !(ev[i]!.kind === "emit" && [EV_CAST, EV_ENTERS].includes(ev[i]!.event)) && ev[i]!.turn === e.turn; i--) if (ev[i]!.kind === "emit" && ev[i]!.event === EV_LEAVES) { moved.unshift(`-${ev[i]!.card}`); break; }
    out.push({ trial: e.trial, moved });
  });
  return out;
};
const pays = (ev: Trace[]): Trace[] => ev.filter((e) => e.kind === "pay");
/** `seat`: with the clauses read for our seat, as a run reads them; without it, as derive stored them. */
const plan = (n: string, seat = true) => planCard((seat ? readCard : trustedCard)(real(n)), false, ["Myriad Landscape", "Krosan Verge"].includes(n) ? "tapped" : undefined, NOTHING_DIES);

beforeAll(() => { extraCheck.on = true; boardCheck.on = true; zoneCheck.on = true; countCheck.on = true; });
afterAll(() => { extraCheck.on = false; boardCheck.on = false; zoneCheck.on = false; countCheck.on = false; });

describe("which clauses run", () => {
  test.each<[string, number, Record<string, unknown>]>([["Myriad Landscape", 3, { share: "land-type" }], ["Springbloom Druid", 1, {}], ["Circuitous Route", 1, {}], ["Map the Frontier", 1, {}]])("%s #%i", (name, clause, more) => {
    const d = plan(name).run.find((x) => x.clause === clause)!;
    expect(d.steps[0]).toEqual({ op: "search", to: "battlefield", upTo: true, amount: { fixed: 2 }, object: { control: "you", token: null, type: "land", basic: true }, ...more });
    // They enter tapped, as printed.
    expect(d.steps[1]).toMatchObject({ op: "put", to: "battlefield", state: { tapped: true } });
    expect(plan(name, false).run.some((x) => x.clause === clause)).toBe(false);
    expect(plan(name, false).reasons.get(clause)).toBeDefined();
  });
  test("Krosan Verge: two lands, and what each has to be", () => {
    const d = plan("Krosan Verge").run.find((x) => x.kind === "activated")!, of = (subtype: unknown) => ({ control: "you", token: null, type: "land", subtype });
    expect(d.steps[0]).toEqual({ op: "search", to: "battlefield", upTo: true, amount: { fixed: 2 }, object: of(["forest", "plains"]), each: [of("forest"), of("plains")] });
    expect(d.activation).toMatchObject({ landsPut: 2, sacrificeSelf: true, mana: "{2}" });
    expect(plan("Krosan Verge", false).run.some((x) => x.kind === "activated")).toBe(false);
  });
  test("a land or a Lander is another cost, and stays refused", () => expect(plan("Larval Scoutlander").run).toEqual([]));
});

describe("Myriad Landscape", () => {
  const myriad = (): DeckCard => real("Myriad Landscape");
  test("two Forests or two Islands for itself, never one of each", () => {
    const m = moves(play([...times(10, myriad), ...times(6, () => blank(9)), ...times(10, basic("Forest")), ...times(10, basic("Island"))], { trials: 250 }), "Myriad Landscape");
    expect(m.length).toBeGreaterThan(60);
    expect(new Set(m.map((x) => x.moved.join()))).toEqual(new Set(["-Myriad Landscape,Forest,Forest", "-Myriad Landscape,Island,Island"]));
  });
  test("one when one is left, and it is not used when none can come back", () => {
    const m = moves(play([...times(24, myriad), ...times(1, basic("Forest")), ...times(6, () => blank(9))], { trials: 150 }), "Myriad Landscape");
    expect(m.length).toBeGreaterThan(20);
    expect(new Set(m.map((x) => x.moved.join()))).toEqual(new Set(["-Myriad Landscape,Forest"]));
    // The one Forest is found once a game.
    expect(new Set(m.map((x) => x.trial)).size).toBe(m.length);
    expect(moves(play([...times(24, myriad), ...times(8, () => blank(9))]), "Myriad Landscape")).toEqual([]);
  });
  test("never a land that is no basic", () => {
    const m = moves(play([...times(10, myriad), ...times(16, () => real("War Room")), ...times(3, basic("Forest")), ...times(6, () => blank(9))], { trials: 150 }), "Myriad Landscape");
    expect(m.length).toBeGreaterThan(30);
    expect(new Set(m.flatMap((x) => x.moved.slice(1)))).toEqual(new Set(["Forest"]));
  });
});

describe("Krosan Verge", () => {
  const verge = (): DeckCard => real("Krosan Verge"), filler = times(6, () => blank(9));
  const found = (deck: DeckCard[], trials = 60): string[] => moves(play(deck, { trials }), "Krosan Verge").map((x) => { expect(x.moved[0]).toBe("-Krosan Verge"); return x.moved.slice(1).sort().join(); });
  test("a Forest and a Plains for itself, never two of one kind", () => {
    const m = found([...times(10, verge), ...filler, ...times(10, basic("Forest")), ...times(10, basic("Plains"))]);
    expect(m.length).toBeGreaterThan(10);
    expect(new Set(m)).toEqual(new Set(["Forest,Plains"]));
  });
  test("with one kind left that one, and with neither it is not used", () => {
    const m = found([...times(10, verge), ...filler, ...times(12, basic("Forest")), ...times(6, basic("Island"))]);
    expect(m.length).toBeGreaterThan(10);
    expect(new Set(m)).toEqual(new Set(["Forest"]));
    expect(found([...times(10, verge), ...filler, ...times(12, basic("Island"))])).toEqual([]);
  });
  test("a card of both kinds is one of them, and another card the other", () => {
    const m = found([...times(8, verge), ...filler, ...times(14, basic("Forest")), real("Temple Garden")], 150);
    expect(new Set(m)).toEqual(new Set(["Forest", "Forest,Temple Garden"]));
  });
});

describe("a spell's search and one more sentence", () => {
  const cheap = (n: string, mv = 1) => (): DeckCard => real(n, { manaCost: mv === 1 ? "{G}" : "{G}{G}", manaValue: mv });
  test.each<[string, number, string | undefined]>([["Hour of Promise", 1, "two Zombies with three Deserts"], ["Vastwood Surge", 2, "the kicker, which is never paid"], ["Primal Growth", 2, "the kicker, which is never paid"], ["Growth Spasm", 1, "an Eldrazi Spawn"], ["Attune with Aether", 1, "energy"], ["Hunting Wilds", 2, undefined], ["Nissa's Pilgrimage", 1, undefined], ["Far Wanderings", 1, undefined]])("%s #%i runs, and says what it leaves out", (n, clause, left) => {
    const p = plan(n), d = p.run.find((x) => x.clause === clause)!;
    expect(p.run).toHaveLength(1);
    expect(d.leftOut).toEqual(left === undefined ? undefined : [{ clause, reason: `unit: ${left}` }]);
  });
  test("an artifact another player gets, and an \"instead\" that asks for a creature beside a land given up, run nothing", () => { for (const n of ["Hithlain Rope", "Entish Restoration"]) expect(plan(n).run, n).toEqual([]); });
  const deck = (n: string, mv = 1): DeckCard[] => [...times(12, cheap(n, mv)), ...times(30, basic("Forest")), ...times(12, () => blank(9))];
  /** The lands each search put onto the battlefield, and the cards the hand gained by it. */
  const got = (n: string, lands = deck(n), extra: Partial<LegacyOptions> = {}): string[] => moves(play(lands, { trials: 30, turns: 4, ...extra }), n).map((x) => x.moved.join());
  test("two, one, and one with a second for the hand", () => {
    for (const [n, want] of [["Hour of Promise", "Forest,Forest"], ["Hunting Wilds", "Forest,Forest"], ["Growth Spasm", "Forest"], ["Nissa's Pilgrimage", "Forest"], ["Attune with Aether", ""]] as const) { const m = got(n); expect(m.length, n).toBeGreaterThan(15); expect(new Set(m), n).toEqual(new Set([want])); }
    const ev = play(deck("Nissa's Pilgrimage"), { trials: 30, turns: 4 }), at = ev.findIndex((e) => e.kind === "step" && e.card === "search"), end = ev.findIndex((e, i) => i > at && e.kind === "emit" && e.event === EV_SHUFFLE);
    expect([ev[end]!.hand - ev[at]!.hand, ev[end]!.lib - ev[at]!.lib]).toEqual([1, -2]);
  });
  test("Far Wanderings finds one with any graveyard (a floor)", () => {
    const m = got("Far Wanderings", [...times(30, cheap("Far Wanderings")), ...times(20, basic("Forest"))], { turns: 9, trials: 15 });
    expect(m.length).toBeGreaterThan(50);
    expect(new Set(m)).toEqual(new Set(["Forest"]));
  });
  test("Hour of Promise may find any land, but not a fetchland, which would tap for mana here", () => {
    const m = got("Hour of Promise", [...times(12, cheap("Hour of Promise")), ...times(12, basic("Forest")), ...times(8, () => real("Evolving Wilds")), ...times(8, () => real("War Room"))]);
    expect(m.length).toBeGreaterThan(10);
    expect(m.join()).toContain("War Room");
    expect(m.join()).not.toContain("Evolving Wilds");
  });
  test("the land of Primal Growth makes mana this turn, the one of Growth Spasm does not", () => {
    const left = (n: string): Set<number | undefined> => { const pool = new Map<number, number>(), ev = play(deck(n, 2), { trials: 60, turns: 2, observe: (g) => { if (g.turn === 2) pool.set(g.trial, g.pool); } }); return new Set(ev.filter((e) => e.kind === "step" && e.card === "search" && e.turn === 2).map((e) => pool.get(e.trial))); };
    expect([left("Primal Growth"), left("Growth Spasm")]).toEqual([new Set([1]), new Set([0])]);
  });
});

describe("the choice of one land for each kind", () => {
  type L = { name: string; isLand: true; cost: null; colors: number; kinds: number };
  const l = (name: string, colors: number, kinds: number): L => ({ name, isLand: true, cost: null, colors, kinds });
  const F = l("Forest", 16, 1), P = l("Plains", 1, 2), D = l("Dual", 17, 3), T = l("Forest Island", 18, 1);
  const find = (library: L[], want: number[]): string[] => {
    const lib = library.map((x) => ({ ...x })), env = { game: { library: lib, hand: [], battlefield: [] }, defs: new Map(), lands: [], landsBoard: () => ({}), nowColors: (x: { colors: number }) => x.colors, manaOf: (x: L) => ({ colors: x.colors }), needPips: () => want, runStream: false, rand: () => 0, shuffled: <T>(xs: readonly T[]) => [...xs], tiePick: <T>(xs: readonly T[]) => xs[0]!, landWeight: () => 0 } as unknown as LandPolicyEnv<L>;
    return fetchedCards(makeLandPolicy(env), new Set(lib.map((x) => x.name)), 2, undefined, [1, 2].map((k) => new Set(lib.filter((x) => (x.kinds & k) !== 0)))).map((x) => x.name).sort();
  };
  test("two wherever two can be had: a lone dual is never the Forest that leaves no Plains", () => {
    expect(find([F, F, D], [1])).toEqual(["Dual", "Forest"]);
    expect(find([F, F, D], [16])).toEqual(["Dual", "Forest"]);
    expect(find([D, D], [])).toEqual(["Dual", "Dual"]);
    expect(find([F, T, P], [2])).toEqual(["Forest Island", "Plains"]);
    expect(find([F, F], [])).toEqual(["Forest"]);
    expect(find([D], [])).toEqual(["Dual"]);
    expect(find([], [])).toEqual([]);
  });
});

describe("the choice of lands that share a type", () => {
  type L = { name: string; isLand: true; cost: null; colors: number; types: string[] };
  const l = (name: string, colors: number, types: string[]): L => ({ name, isLand: true, cost: null, colors, types });
  const F = l("Forest", 16, ["forest"]), I = l("Island", 2, ["island"]), S = l("Snow-Covered Forest", 16, ["forest"]), W = l("Wastes", 0, []);
  /** The lands found of a library, the need being for `want`. */
  const find = (library: L[], n: number, want: number[], share = true): string[] => {
    const lib = library.map((x) => ({ ...x })), env = { game: { library: lib, hand: [], battlefield: [] }, defs: new Map(), lands: [], landsBoard: () => ({}), nowColors: (x: { colors: number }) => x.colors, manaOf: (x: L) => ({ colors: x.colors }), needPips: () => want, runStream: false, rand: () => 0, shuffled: <T>(xs: readonly T[]) => [...xs], tiePick: <T>(xs: readonly T[]) => xs[0]!, landWeight: () => 0 } as unknown as LandPolicyEnv<L>;
    return fetchedCards(makeLandPolicy(env), new Set(lib.map((x) => x.name)), n, share ? (x: L) => x.types : undefined).map((x) => x.name);
  };
  test("the need chooses the type; without the condition it takes one of each", () => {
    expect(find([I, I, F, F], 2, [16, 2])).toHaveLength(2);
    expect(new Set(find([I, I, F, F], 2, [16]))).toEqual(new Set(["Forest"]));
    expect(new Set(find([F, F, I, I], 2, [2]))).toEqual(new Set(["Island"]));
    expect(new Set(find([I, I, F, F], 2, [16, 2], false))).toEqual(new Set(["Forest", "Island"]));
  });
  test("two of one type come before the one that is wanted more", () => expect(find([F, I, I], 2, [16])).toEqual(["Island", "Island"]));
  test("a snow-covered Forest is a Forest", () => expect(find([F, S, I], 2, [2]).sort()).toEqual(["Forest", "Snow-Covered Forest"]));
  test("one of each left: one is found. A Wastes has no land type and shares none", () => {
    expect(find([F, I], 2, [16])).toEqual(["Forest"]);
    expect(find([W, W], 2, [])).toEqual(["Wastes"]);
    expect(find([W, F, F], 2, [])).toEqual(["Forest", "Forest"]);
    expect(find([], 2, [])).toEqual([]);
  });
  test("three", () => { expect(find([F, F, I, I, I], 3, [16])).toEqual(["Island", "Island", "Island"]); expect(find([F, S, I], 3, [])).toHaveLength(2); });
});

describe("Springbloom Druid gives up a land that made its mana", () => {
  const druid = (over: Record<string, unknown> = {}) => (): DeckCard => real("Springbloom Druid", { manaCost: "{1}", manaValue: 1, ...over });
  test("one goes and two come, on every Druid while a basic is left", () => {
    const ev = play([...times(8, druid()), ...times(8, () => blank(9)), ...times(24, basic("Forest"))], { turns: 6 }), m = moves(ev, "Springbloom Druid");
    expect(m.length).toBeGreaterThan(60);
    expect(new Set(m.map((x) => x.moved.join()))).toEqual(new Set(["-Forest,Forest,Forest"]));
    expect(pays(ev).every((e) => e.event === 1)).toBe(true);
  });
  test("it declines with no basic left to find, and keeps its land", () => {
    const ev = play([...times(12, druid({ manaCost: "{0}", manaValue: 0 })), ...times(16, () => blank(1)), ...times(2, basic("Forest"))], { turns: 8, trials: 150 });
    const no = pays(ev).filter((e) => e.event === 0);
    expect(no.some((e) => e.card === "no land would come back")).toBe(true);
    for (const e of no) expect(ev[ev.indexOf(e) + 1]!.kind).toBe("resolve-end");
  });
  test("it declines when no land has made its mana: a free one with nothing cast before it", () => {
    const ev = play([...times(12, druid({ manaCost: "{0}", manaValue: 0 })), ...times(20, basic("Forest"))], { turns: 5 });
    expect(pays(ev).length).toBeGreaterThan(50);
    expect(new Set(pays(ev).map((e) => e.card))).toEqual(new Set(["no land has made its mana"]));
    expect(moves(ev, "Springbloom Druid")).toEqual([]);
  });
  test.each(["War Room", "Ancient Tomb"])("%s is never given up, though it alone was tapped", (n) => {
    const ev = play([...times(8, druid()), ...times(16, () => real(n)), ...times(8, basic("Forest"))], { trials: 150, turns: 6 }), m = moves(ev, "Springbloom Druid");
    expect(m.length).toBeGreaterThan(20);
    expect(new Set(m.map((x) => x.moved[0]))).toEqual(new Set(["-Forest"]));
    expect(pays(ev).some((e) => e.card === "no land has made its mana")).toBe(true);
  });
  test("the lands found are tapped: a turn never spends more than the lands it opened with and dropped", () => {
    const ev = play([...times(8, druid()), ...times(12, () => blank(1)), ...times(12, () => blank(2)), ...times(20, basic("Forest"))], { trials: 150, turns: 7 });
    let trial = -1, out = 0, turn = 0, had = 0, spent = 0, full = 0;
    ev.forEach((e, i) => {
      if (e.kind !== "emit") return;
      if (e.trial !== trial) { trial = e.trial; out = 0; turn = 0; }
      if (e.turn !== turn) { turn = e.turn; had = out; spent = 0; }
      if (e.card === "Forest" && e.event === EV_LEAVES) out--;
      if (e.card === "Forest" && e.event === EV_ENTERS) { out++; let k = i; while (ev[k]!.kind !== "step" && ev[k]!.kind !== "resolve-end" && k > 0 && ev[k]!.turn === e.turn) k--; if (ev[k]!.kind !== "step") had++; }
      if (e.event === EV_CAST) { spent += e.card === "Vanilla 2" ? 2 : 1; expect(spent, `${trial}/${turn}`).toBeLessThanOrEqual(had); if (spent === had) full++; }
    });
    expect(full).toBeGreaterThan(20);
  });
  test("Urborg, the only land tapped, stays while a held answer is black through it alone; with nothing held it goes", () => {
    const extra = JSON.parse(readFileSync(new URL("./__fixtures__/extra-cost-cards.json", import.meta.url), "utf8")) as Record<string, unknown>;
    const urborg = (): DeckCard => structuredClone(extra["Urborg, Tomb of Yawgmoth"]) as DeckCard;
    const run = (answers: string[]): Trace[] => play([...times(10, druid()), ...times(6, urborg), ...times(8, answer("{B}")), ...times(16, basic("Forest"))], { holdUp: "held", answers: new Set(answers), trials: 300, turns: 6 });
    const held = run(["Answer"]), no = pays(held).filter((e) => e.card === "a held answer needs it");
    expect(no.length).toBeGreaterThan(20);
    // Refused whole: nothing is given up and nothing found.
    for (const e of no) expect([e.event, held[held.indexOf(e) + 1]!.kind]).toEqual([0, "resolve-end"]);
    const free = run([]);
    expect(pays(free).filter((e) => e.card === "a held answer needs it")).toEqual([]);
    expect(moves(free, "Springbloom Druid").some((x) => x.moved[0]!.startsWith("-Urborg"))).toBe(true);
  });
  test("with a held answer, both arms and every check on", () => {
    const arms = ([0, "held"] as const).map((holdUp) => {
      const ev = play([...times(6, druid({ manaCost: "{2}{G}", manaValue: 3 })), ...times(4, () => real("Myriad Landscape")), ...times(3, () => real("War Room")), ...times(4, answer("{G}")), ...times(6, () => blank(1)), ...times(6, () => blank(2)), ...times(9, basic("Forest")), ...times(9, basic("Island"))], { holdUp, answers: new Set(["Answer"]), trials: 200, turns: 9 });
      expect(moves(ev, "Springbloom Druid").length).toBeGreaterThan(50);
      expect(moves(ev, "Myriad Landscape").length).toBeGreaterThan(50);
      return JSON.stringify(ev);
    });
    // Mana is really kept for it: the arms play other games.
    expect(arms[0]).not.toBe(arms[1]);
  });
});

test("Circuitous Route finds two basics", () => {
  const m = moves(play([...times(8, () => real("Circuitous Route", { manaCost: "{2}", manaValue: 2 })), ...times(6, () => blank(9)), ...times(8, () => real("War Room")), ...times(12, basic("Forest")), ...times(8, basic("Island"))]), "Circuitous Route");
  expect(m.length).toBeGreaterThan(40);
  for (const x of m) { expect(x.moved).toHaveLength(2); for (const c of x.moved) expect(["Forest", "Island"]).toContain(c); }
});
