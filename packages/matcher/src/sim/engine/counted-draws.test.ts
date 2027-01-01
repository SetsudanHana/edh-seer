/** DRAWS WHOSE NUMBER IS COUNTED OR CHOSEN, AND THE CARDS GIVEN FOR THEM (#1993). Real rows from Mongo (`__fixtures__/counted-draw-cards.json`) with the reading of `derive/counted-draws.ts`; some with another cost, so that a small deck casts them. */
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { manaTags } from "../../mana-test-support.js";
import type { DeckCard } from "../../types.js";
import { planCard } from "./clause-plan.js";
import { countCheck, leastOf, numberOf, tell, TYPICAL } from "./counts.js";
import { EV_CAST, EV_COUNTER_ADDED, EV_DISCARD, EV_DRAW, EV_END_STEP, EV_ENTERS, EV_LAND_PLAY, EV_UPKEEP } from "./events.js";
import { NOTHING_DIES } from "./half-card.js";
import { simulateLegacy, tokenCheck, zoneCheck, type LegacyOptions } from "./legacy.js";
import { readCard } from "./more-triggers.js";

const fx = JSON.parse(readFileSync(new URL("./__fixtures__/counted-draw-cards.json", import.meta.url), "utf8")) as Record<string, unknown>;
const real = (n: string, over: Record<string, unknown> = {}) => (): DeckCard => { const d = structuredClone(fx[n]) as DeckCard; d.card = { ...d.card, ...over } as never; return d; };
const other = (file: string, n: string, over: Record<string, unknown> = {}) => (): DeckCard => { const d = structuredClone((JSON.parse(readFileSync(new URL(`./__fixtures__/${file}.json`, import.meta.url), "utf8")) as Record<string, unknown>)[n]) as DeckCard; d.card = { ...d.card, ...over } as never; return d; };
const times = (n: number, f: () => DeckCard): DeckCard[] => Array.from({ length: n }, f);
const land = (n: string, c: string) => (): DeckCard => ({ card: { name: n, typeLine: `Basic Land — ${n}`, oracleText: `({T}: Add {${c}}.)`, keywords: [], colors: [], colorIdentity: [], producedMana: [c], manaValue: 0, manaCost: "", layout: "normal" }, tags: null }) as unknown as DeckCard;
const island = land("Island", "U"), mountain = land("Mountain", "R"), swamp = land("Swamp", "B");
const blank = (mv: number, name = `Bear ${mv}`, over: Record<string, unknown> = {}) => (): DeckCard => ({ card: { name, typeLine: "Creature — Bear", oracleText: "", keywords: [], colors: [], colorIdentity: [], manaValue: mv, manaCost: `{${mv}}`, power: "1", toughness: "1", layout: "normal", ...over }, tags: manaTags([]) }) as unknown as DeckCard;
type Trace = Parameters<NonNullable<LegacyOptions["clauseTrace"]>>[0];
const run = (deck: DeckCard[], extra: Partial<LegacyOptions> = {}): Trace[] => {
  const ev: Trace[] = [];
  simulateLegacy(deck, { answers: new Set<string>(), protection: new Set<string>(), trials: 30, turns: 6, seed: 5, holdUp: 0, mulligan: false, memoCheck: true, clauseTrace: (e) => ev.push(e), ...extra });
  return ev;
};
/** Each time the clause ran: the turn, and the cards discarded, put back and drawn and the life of it, up to the next cast or land. */
interface Use { trial: number; turn: number; gone: string[]; back: string[]; drew: number; life: number; lands: number; hand: number }
const usesOf = (ev: Trace[], card: string): Use[] => {
  const out: Use[] = [];
  let at: Use | undefined, lands = 0, game = -1;
  for (const e of ev) {
    if (e.trial !== game) { game = e.trial; lands = 0; at = undefined; }
    if (e.kind === "step") { if (e.clause?.startsWith(`${card}#`) !== true) at = undefined; else if (at === undefined) out.push((at = { trial: e.trial, turn: e.turn, gone: [], back: [], drew: 0, life: e.life, lands, hand: e.hand })); }
    if (e.kind === "to-library") at?.back.push(e.card);
    if (e.kind !== "emit") continue;
    if (e.event === EV_LAND_PLAY) lands++;
    if (e.event === EV_CAST || e.event === EV_LAND_PLAY || e.event === EV_END_STEP || e.event === EV_COUNTER_ADDED || e.turn !== at?.turn) at = undefined;
    if (at !== undefined && e.event === EV_DISCARD) at.gone.push(e.card);
    if (at !== undefined && e.event === EV_DRAW) at.drew++;
  }
  return out;
};
const plan = (n: string) => planCard(readCard(real(n)()), false, "tapped", NOTHING_DIES);

beforeAll(() => { countCheck.on = true; zoneCheck.on = true; });
afterAll(() => { countCheck.on = false; zoneCheck.on = false; });

describe("which clauses run", () => {
  test.each<[string, number[]]>([["Frantic Search", [1]], ["Thirst for Knowledge", [1]], ["Compulsive Research", [1]], ["Painful Truths", [1]], ["Valakut Awakening // Valakut Stoneforge", [1]], ["Daretti, Scrap Savant", [1]], ["Brass's Tunnel-Grinder // Tecutlan, the Searing Rift", [1]], ["Witch's Mark", [1]], ["Riddlesmith", [1]], ["Sandstone Oracle", [2]], ["Corpse Augur", [1]], ["Grim Flowering", [1]], ["Will of the Temur", [1]], ["Will of the Jeskai", [1]], ["Drown in Dreams", [1]], ["Finale of Revelation", [1]], ["Tezzeret, Betrayer of Flesh", [2]], ["Celes, Rune Knight", [1]]])("%s %j", (n, clauses) => { expect(plan(n).run.map((d) => d.clause)).toEqual(clauses); });
  test("what nobody plays of them is named", () => {
    // The other mode is no harmless one: with a commander of ours it is ours too.
    const other = (clause: number): unknown => ({ clause, reason: "unit: the other mode, with a commander" });
    expect(["Will of the Temur", "Will of the Jeskai", "Drown in Dreams"].map((n) => plan(n).run[0]!.leftOut)).toEqual([[other(2)], [other(3)], [other(3)]]);
    expect(plan("Will of the Temur").skipped).toBeUndefined();
    for (const [n, text] of [["Will of the Temur", "Create a token"], ["Will of the Jeskai", "Each instant and sorcery card"], ["Drown in Dreams", "Target player mills"]] as const) {
      const r = simulateLegacy([...times(4, real(n)), ...times(20, island)], { answers: new Set(), protection: new Set(), trials: 1, turns: 1, reportUnhandled: true });
      expect([...r.unhandled!, ...r.needsOpponents!].filter((u) => u.card === n && u.sentence.startsWith(text)).map((u) => u.reason)).toEqual(["unit: the other mode, with a commander"]);
    }
    expect(plan("Finale of Revelation").run[0]!.leftOut).toEqual([{ clause: 1, reason: "unit: more for an X of ten" }]);
    expect([...plan("Brass's Tunnel-Grinder // Tecutlan, the Searing Rift").skipped!.values()]).toEqual(["skipped, harmless: it turns to a face we never use", "skipped, harmless: a face it is never turned to"]);
  });
});

test("the numbers: what an opponent's hand has more, the creature cards of our graveyard, the cards given", () => {
  const at = { ...TYPICAL, hand: 2, oppHand: 5, spent: 2, yard: () => 4, gives: (most: number) => Math.min(most, 3) }, told = (n: string, f = at) => { const t = tell(plan(n).run[0]!.steps, f); return [t.draws, t.discards, t.loses, t.hand]; };
  expect(numberOf({ count: "hand-behind" }, at)).toBe(3);
  expect(numberOf({ count: "hand-behind" }, { ...at, hand: 6 })).toBe(0);
  expect(told("Corpse Augur")).toEqual([4, 0, 4, 6]);
  expect(told("Painful Truths")).toEqual([2, 0, 2, 4]);
  expect(told("Brass's Tunnel-Grinder // Tecutlan, the Searing Rift", { ...at, hand: 5 })).toEqual([4, 3, 0, 6]);
  expect(told("Daretti, Scrap Savant")).toEqual([2, 2, 0, 2]);
  expect(["Valakut Awakening // Valakut Stoneforge", "Witch's Mark", "Painful Truths"].map((n) => leastOf(plan(n).run[0]!, 2))).toEqual([3, 2, 2]);
  // A land with the spell on its front waits for one card given alone.
  expect(leastOf(plan("Valakut Awakening // Valakut Stoneforge").run[0]!, 2, true)).toBe(2);
});

describe("Frantic Search: the lands that paid for it pay once more", () => {
  /** By turn: what the spells cast in it cost, by `of`. */
  const spent = (ev: Trace[], of: (name: string) => number): Map<string, number> => { const out = new Map<string, number>(); for (const e of ev) if (e.kind === "emit" && e.event === EV_CAST) out.set(`${e.trial}.${e.turn}`, (out.get(`${e.trial}.${e.turn}`) ?? 0) + of(e.card)); return out; };
  test("a spell for three beside it, of three lands, and no second", () => {
    const ev = run([...times(12, real("Frantic Search")), ...times(12, blank(3)), ...times(20, island)], { turns: 3 }), bears = spent(ev, (n) => (n === "Bear 3" ? 3 : 0)), all = spent(ev, () => 3);
    // However many of them it draws, each pays for itself alone.
    expect(Math.max(...bears.values())).toBe(3);
    expect([...bears].some(([k, n]) => n === 3 && all.get(k)! > 3)).toBe(true);
  });
  test("what it discards is chosen with the mana of its own untapped lands: a spell they pay for stays, and one of another colour goes", () => {
    // So many of the other colour that the hand nearly always holds two of them.
    const u = usesOf(run([...times(7, real("Frantic Search")), ...times(8, blank(3)), ...times(26, blank(2, "Red", { manaCost: "{R}{R}", colors: ["R"] })), ...times(18, island)], { turns: 3, trials: 60 }), "Frantic Search").filter((x) => x.hand > 4);
    expect(u.filter((x) => x.gone.includes("Red")).length).toBeGreaterThan(15);
    expect(u.filter((x) => x.gone.includes("Bear 3"))).toEqual([]);
  });
  // `countCheck` throws where a land is untapped with the mana of its last untapping still there.
  test("a land whose returned mana is unspent is not untapped once more", () => {
    const rock = (): DeckCard => ({ card: { name: "Rock", typeLine: "Artifact", oracleText: "{T}: Add {C}{C}{C}.", keywords: [], colors: [], colorIdentity: [], producedMana: ["C"], manaValue: 0, manaCost: "{0}", layout: "normal" }, tags: null }) as unknown as DeckCard;
    expect(run([...times(12, real("Frantic Search", { manaCost: "{3}" })), ...times(8, rock), ...times(20, island)], { turns: 4, trials: 40 }).filter((e) => e.kind === "emit" && e.event === EV_CAST && e.card === "Frantic Search").length).toBeGreaterThan(40);
  });
  test("a land that was not tapped is not untapped for more", () => {
    // Free, with one land out: nothing was tapped for it, so there is one mana and no second.
    const ev = run([...times(12, real("Frantic Search", { manaCost: "{0}", manaValue: 0 })), ...times(20, blank(1)), ...times(14, island)], { turns: 1 }), most = spent(ev, (n) => (n === "Bear 1" ? 1 : 0));
    expect(usesOf(ev, "Frantic Search").length).toBeGreaterThan(5);
    expect(Math.max(...most.values())).toBe(1);
  });
});

describe("one card of the kind, or two others", () => {
  const thirst = (): DeckCard => real("Thirst for Knowledge", { manaCost: "{1}", manaValue: 1 })(), relic = blank(2, "Relic", { typeLine: "Artifact" });
  test("the artifact goes where two good cards would, and two spare lands go before it", () => {
    const few = usesOf(run([...times(10, thirst), ...times(8, relic), ...times(16, blank(3)), ...times(10, island)], { turns: 4 }), "Thirst for Knowledge").filter((u) => u.drew === 3), many = usesOf(run([...times(6, thirst), ...times(6, relic), ...times(34, island)], { turns: 4 }), "Thirst for Knowledge").filter((u) => u.drew === 3);
    expect(few.filter((u) => u.gone.join() === "Relic").length).toBeGreaterThan(5);
    expect(many.filter((u) => u.gone.join() === "Island,Island").length).toBeGreaterThan(5);expect(many.filter((u) => u.gone[0] === "Relic").length).toBe(0);
    // One card for two only where it is an artifact.
    expect([...few, ...many].filter((u) => u.gone.length === 1 && u.gone[0] !== "Relic")).toEqual([]);
  });
});

describe("Painful Truths: a card and a life for each colour of mana", () => {
  const truths = real("Painful Truths");
  test("three colours, and it waits for them", () => {
    const u = usesOf(run([...times(12, truths), ...times(10, swamp), ...times(8, island), ...times(8, mountain), ...times(6, blank(1))]), "Painful Truths");
    expect(u.length).toBeGreaterThan(10);
    expect(new Set(u.map((x) => x.drew))).toEqual(new Set([3]));
    expect(usesOf(run([...times(12, truths), ...times(20, swamp), ...times(8, blank(1))]), "Painful Truths")).toEqual([]);
  });
  test("made cheaper, it is cast for the colours the lower cost takes", () => {
    const drew = (medallions: number): Set<number> => new Set(usesOf(run([...times(12, truths), ...times(medallions, other("cost-reducer-cards", "Jet Medallion", { manaCost: "{0}", manaValue: 0 })), ...times(8, swamp), ...times(8, island), ...times(8, mountain)], { trials: 40 }), "Painful Truths").map((x) => x.drew));
    expect(drew(0)).toEqual(new Set([3]));
    expect(drew(12)).toContain(2);
  });
  // `tokenCheck` asks whether one Treasure less would pay the same cost.
  test("a Treasure that makes its third colour is spent for it", () => {
    const innkeeper = other("token-cards", "Prosperous Innkeeper", { manaCost: "{0}", manaValue: 0 });
    tokenCheck.on = true;
    try { expect(usesOf(run([...times(12, truths), ...times(8, innkeeper), ...times(20, swamp)], { trials: 40 }), "Painful Truths").length).toBeGreaterThan(5); } finally { tokenCheck.on = false; }
  });
  test("two are all a deck of two colours has, and life stops at ten", () => {
    const boss = blank(9, "Boss", { colorIdentity: ["B", "U"], typeLine: "Legendary Creature — Bear" })(), u = usesOf(run([...times(30, truths), ...times(20, swamp), ...times(20, island)], { alsoPrice: [boss], turns: 14, trials: 12 }), "Painful Truths");
    expect(new Set(u.map((x) => x.drew))).toEqual(new Set([2]));
    // Two at a time from forty: the last leaves ten.
    expect(Math.min(...u.map((x) => x.life))).toBe(12);
  });
});

describe("cards of the hand for new ones", () => {
  const valakut = "Valakut Awakening // Valakut Stoneforge";
  test("the spare lands go under the library, for one more, or the one there is, and it waits for one", () => {
    const ev = run([...times(8, real(valakut, { manaCost: "{1}", manaValue: 1 })), ...times(26, mountain), ...times(10, blank(2))]), u = usesOf(ev, valakut);
    expect(u.length).toBeGreaterThan(10);
    expect(u.every((x) => x.back.length >= 1 && x.drew === x.back.length + 1 && x.gone.length === 0)).toBe(true);
    expect(u.some((x) => x.back.length === 1)).toBe(true);
    expect(new Set(u.flatMap((x) => x.back)).has("Bear 2")).toBe(false);
    // It comes onto the battlefield only where it is played as its land.
    const of = (event: number): number => ev.filter((e) => e.kind === "emit" && e.event === event && e.card === valakut).length;
    expect(of(EV_ENTERS)).toBe(of(EV_LAND_PLAY));
  });
  test("another land is played first, unless it enters tapped or a colour asked for is the spell's alone", () => {
    // What is played on the first turn, of an opening hand that holds both.
    const first = (beside: () => DeckCard, more: () => DeckCard, over: Record<string, unknown> = {}, one = true): Set<string> => {
      const has = new Map<number, Set<string>>(), copies = new Map<number, number>(), played = new Map<number, string>(), name = beside().card.name;
      for (const e of run([...times(14, real(valakut, over)), ...times(14, beside), ...times(12, more)], { turns: 1, trials: 60, sightTrace: (x) => { if (x.how !== "seven") return; has.set(x.trial, (has.get(x.trial) ?? new Set<string>()).add(x.card)); if (x.card === valakut) copies.set(x.trial, (copies.get(x.trial) ?? 0) + 1); } })) if (e.kind === "emit") { if (e.event === EV_LAND_PLAY) played.set(e.trial, e.card); else if (e.event === EV_DRAW && e.card === valakut) copies.set(e.trial, (copies.get(e.trial) ?? 0) + 1); }
      return new Set([...played].filter(([t]) => has.get(t)!.has(name) && (one ? copies.get(t) === 1 : copies.get(t)! > 1) && has.get(t)!.has(more().card.name)).map(([, c]) => c));
    };
    const red = blank(3, "Red", { manaCost: "{2}{R}", colors: ["R"] });
    // Both enter tapped, and the policy takes either.
    const cave = other("cycling-cards", "Forgotten Cave"), moor = other("cycling-cards", "Barren Moor");
    expect(first(cave, red)).toEqual(new Set(["Forgotten Cave"]));
    expect(first(moor, blank(3))).toEqual(new Set(["Barren Moor"]));
    expect(first(moor, red)).toEqual(new Set(["Barren Moor", valakut]));
    // A second copy asks for red.
    expect(first(moor, blank(3), {}, false)).toEqual(new Set(["Barren Moor", valakut]));
    // One that enters untapped is played before a land that does not.
    expect(first(moor, blank(3), { oracleText: (real(valakut)().card.oracleText ?? "").replace("This land enters tapped.\n", "") })).toEqual(new Set([valakut]));
  });
  const daretti = (): DeckCard => real("Daretti, Scrap Savant", { manaCost: "{1}", manaValue: 1 })();
  test("a card far from being cast goes, one its own words make cheaper stays, and the ability is used with none to give", () => {
    const u = usesOf(run([...times(6, daretti), ...times(8, blank(9)), ...times(8, blank(9, "Act", { oracleText: "This spell costs {1} less to cast for each creature on the battlefield." })), ...times(20, mountain)], { turns: 4 }), "Daretti, Scrap Savant");
    expect(u.every((x) => x.gone.length <= 2 && x.drew === x.gone.length)).toBe(true);
    expect(new Set(u.flatMap((x) => x.gone))).toEqual(new Set(["Bear 9", "Mountain"]));
    expect(u.some((x) => x.gone.length === 0)).toBe(true);
  });
  // `memoCheck` works each trade out by the turn's whole plan too, and throws where the two differ.
  test("the spell with a land on its back is no land to spare in a turn that casts it", () => {
    const tezzeret = real("Tezzeret, Betrayer of Flesh", { manaCost: "{2}", manaValue: 2 });
    expect(run([...times(8, tezzeret), ...times(10, real(valakut, { manaCost: "{2}" })), ...times(12, blank(9)), ...times(22, mountain)], { turns: 5 }).length).toBeGreaterThan(100);
  });
  // `tokenCheck` counts what the Treasures could pay for and throws where a step casts a card the count left out.
  test("a Treasure pays for the spell with a land on its back", () => {
    const innkeeper = other("token-cards", "Prosperous Innkeeper", { manaCost: "{0}", manaValue: 0 });
    tokenCheck.on = true;
    try { expect(usesOf(run([...times(8, real(valakut)), ...times(8, innkeeper), ...times(20, mountain), ...times(6, blank(9))]), valakut).some((u) => u.turn < 3)).toBe(true); } finally { tokenCheck.on = false; }
  });
  const answer = blank(1, "Answer", { typeLine: "Instant" }), casts = (ev: Trace[], c: string): Trace[] => ev.filter((e) => e.kind === "emit" && e.event === EV_CAST && e.card === c);
  test("it is cast at the end step before our turn, as any instant that draws", () => {
    // `holdTrace` is called as the main phase ends.
    const late = new Set<string>(), ended = new Set<string>(), key = (e: { trial: number; turn: number }): string => `${e.trial}/${e.turn}`;
    run([...times(8, real(valakut)), ...times(8, answer), ...times(24, mountain)], { holdUp: "held", answers: new Set(["Answer"]), holdTrace: (g) => ended.add(key(g)), clauseTrace: (e) => { if (e.kind === "emit" && e.event === EV_CAST && e.card === valakut && ended.has(key(e))) late.add(key(e)); } });
    expect(late.size).toBeGreaterThan(5);
  });
  test("another land is given up before it, and one alone is none", () => {
    const gone = new Set(usesOf(run([...times(8, daretti), ...times(12, real(valakut, { manaCost: "{2}{U}" })), ...times(20, mountain)], { turns: 5 }), "Daretti, Scrap Savant").flatMap((u) => u.gone));
    expect(gone).toEqual(new Set(["Mountain"]));
  });
  test("drawn once the turn's spells are cast, it is cast with the mana that is left", () => {
    let drew = "", n = 0;
    for (const e of run([...times(8, other("activation-cards", "Mind Stone", { manaCost: "{0}", manaValue: 0 })), ...times(10, real(valakut, { manaCost: "{R}", manaValue: 1 })), ...times(6, blank(3)), ...times(20, mountain)], { trials: 60, turns: 7 })) {
      if (e.kind === "step" && e.clause?.startsWith("Mind Stone#") === true) drew = `${e.trial}/${e.turn}`;
      if (casts([e], valakut).length > 0 && drew === `${e.trial}/${e.turn}`) n++;
    }
    expect(n).toBeGreaterThan(10);
  });
  test("a card far from being cast is discarded before it", () => {
    const gone = usesOf(run([...times(10, real("Witch's Mark", { manaCost: "{1}", manaValue: 1 })), ...times(10, real(valakut)), ...times(4, blank(7)), ...times(20, mountain)], { trials: 60, turns: 7 }), "Witch's Mark").flatMap((u) => u.gone), of = (c: string): number => gone.filter((x) => x === c).length;
    expect(of("Bear 7")).toBeGreaterThan(of(valakut) * 1.3);
  });
  test("it is a land of the hand all the same: a hand of nothing else is empty, and a mana rock is given up for a card", () => {
    const stone = other("activation-cards", "Mind Stone", { manaCost: "{0}", manaValue: 0 }), used = (over: Record<string, unknown>): number => run([...times(10, stone), ...times(30, real(valakut, over))], { turns: 4 }).filter((e) => e.kind === "step" && e.clause?.startsWith("Mind Stone#") === true && e.hand > 0).length;
    expect(used({ manaCost: "{9}{R}", manaValue: 10 })).toBeGreaterThan(5);
  });
  test("one castable next turn is no hand to throw away", () => {
    const wheel = other("wheel-cards", "Reforge the Soul", { manaCost: "{0}", manaValue: 0 }), first = (c: string): number => casts(run([...times(8, wheel), ...times(8, real(valakut, { manaCost: c })), ...times(24, mountain)], { turns: 1, trials: 60 }), "Reforge the Soul").length;
    // A wheel finds the next: with no spell for next turn in the hand they go on.
    expect(first("{1}{R}") * 4).toBeLessThan(first("{9}{R}"));
  });
  test("it does not pay for itself: as the third land it is no spell for next turn, and the wheel is cast", () => {
    const silundi = "Silundi Vision // Silundi Isle", wheel = other("wheel-cards", "Reforge the Soul", { manaCost: "{0}", manaValue: 0 });
    // Of each game: two Islands, one Silundi Vision and five creatures that cost nothing in the first eight cards, and the wheel drawn on turn two.
    const seen = new Map<number, string[]>(), wheels = new Map<number, number>(), note = (t: number, c: string): void => { seen.set(t, [...(seen.get(t) ?? []), c]); };
    for (const e of run([...times(8, wheel), ...times(4, other("library-take-cards", silundi)), ...times(9, island), ...times(19, blank(0))], { turns: 2, trials: 500, memoCheck: false, sightTrace: (x) => { if (x.how === "seven") note(x.trial, x.card); } })) {
      if (e.kind !== "emit") continue;
      if (e.event === EV_CAST && e.card === "Reforge the Soul" && !wheels.has(e.trial)) wheels.set(e.trial, e.turn);
      if (e.event === EV_DRAW && !wheels.has(e.trial)) note(e.trial, e.card);
    }
    const at = [...seen].filter(([, c]) => c.length >= 9 && c[8] === "Reforge the Soul" && c.slice(0, 8).sort().join() === [...times(5, blank(0)), ...times(2, island)].map((d) => d.card.name).concat(silundi).sort().join()).map(([t]) => wheels.get(t));
    expect(at.length).toBeGreaterThan(1);
    expect(new Set(at)).toEqual(new Set([2]));
  });
  test("it is no land card to discard for one (CR 712.6a)", () => {
    const insight = other("extra-cost-cards", "Magmatic Insight", { manaCost: "{R}" });
    expect(casts(run([...times(20, insight), ...times(20, real(valakut))]), "Magmatic Insight")).toEqual([]);
  });
  test("its colour is asked for as it is cast", () => {
    const over = (beside: () => DeckCard): number => casts(run([...times(10, real(valakut)), ...times(30, beside)]), valakut).length;
    expect(over(mountain)).toBeGreaterThan(5);
    expect(over(island)).toBe(0);
    // Of two lands for the first turn, the one that makes it.
    const has = new Map<number, Set<string>>(), first = new Map<number, string>();
    for (const e of run([...times(8, real(valakut)), ...times(16, mountain), ...times(16, island)], { turns: 1, sightTrace: (x) => { if (x.how === "seven") has.set(x.trial, (has.get(x.trial) ?? new Set<string>()).add(x.card)); } })) if (e.kind === "emit" && e.event === EV_LAND_PLAY) first.set(e.trial, e.card);
    expect(new Set([...first].filter(([t]) => [valakut, "Mountain", "Island"].every((c) => has.get(t)!.has(c))).map(([, c]) => c))).toEqual(new Set(["Mountain"]));
  });
  test("the last land of the hand goes once there is mana for a whole turn, and not before", () => {
    const u = usesOf(run([...times(6, daretti), ...times(20, mountain), ...times(20, blank(0))], { turns: 10 }), "Daretti, Scrap Savant").filter((x) => x.hand === 1 && x.gone.join() === "Mountain");
    expect(u.length).toBeGreaterThan(0);
    expect(Math.min(...u.map((x) => x.lands))).toBeGreaterThanOrEqual(6);
  });
  test("one card for two is given although it is of use, but no held answer", () => {
    const mark = real("Witch's Mark", { manaCost: "{1}", manaValue: 1 }), deck = [...times(10, mark), ...times(14, blank(1, "Answer", { typeLine: "Instant" })), ...times(14, mountain)];
    const free = usesOf(run(deck), "Witch's Mark"), held = usesOf(run(deck, { answers: new Set(["Answer"]), holdUp: "held" }), "Witch's Mark");
    expect(free.length).toBeGreaterThan(10);
    expect(free.every((x) => x.gone.length === 1 && x.drew === 2)).toBe(true);
    expect(free.some((x) => x.gone[0] === "Answer")).toBe(true);
    expect(held.length).toBeGreaterThan(0);
    expect(held.some((x) => x.gone.includes("Answer"))).toBe(false);
    // Nor for a payoff a turn or two away: with nothing else to give, the spell waits.
    const smith = usesOf(run([...times(14, mark), ...times(16, real("Riddlesmith", { manaCost: "{3}", manaValue: 3 })), ...times(10, mountain)], { turns: 3 }), "Witch's Mark");
    expect(smith.length).toBeGreaterThan(5);
    expect(smith.some((x) => x.gone.includes("Riddlesmith"))).toBe(false);
  });
});

test("Grim Flowering waits for three creature cards in the graveyard", () => {
  const u = usesOf(run([...times(10, real("Grim Flowering", { manaCost: "{1}", manaValue: 1 })), ...times(12, real("Daretti, Scrap Savant", { manaCost: "{1}", manaValue: 1 })), ...times(20, blank(9)), ...times(14, swamp)], { turns: 7 }), "Grim Flowering");
  expect(u.length).toBeGreaterThan(5);
  expect(Math.min(...u.map((x) => x.drew))).toBe(3);
});

test("Sandstone Oracle draws what an opponent's hand has more", () => {
  const u = usesOf(run([...times(14, real("Sandstone Oracle", { manaCost: "{0}", manaValue: 0 })), ...times(20, island), ...times(12, blank(0))], { turns: 3 }), "Sandstone Oracle");
  expect(u.some((x) => x.drew > 2)).toBe(true);
  expect(u.some((x) => x.drew === 0)).toBe(true);
});

test("a spell that exiles itself is not found in the graveyard", () => {
  let cast = 0, thrown = 0, game = -1;
  for (const e of run([...times(12, real("Finale of Revelation", { manaCost: "{X}{U}", manaValue: 1 })), ...times(24, island)], { trials: 10 })) {
    if (e.trial !== game) { game = e.trial; thrown = 0; }
    if (e.kind === "emit" && e.event === EV_DISCARD) thrown++;
    if (e.kind === "emit" && e.event === EV_CAST) cast++;
    // At our next upkeep nothing lies there but what was discarded.
    if (e.kind === "emit" && e.event === EV_UPKEEP) expect(e.gy).toBe(thrown);
  }
  expect(cast).toBeGreaterThan(5);
});
