/** PERMANENTS OF OURS THAT MAKE OUR SPELLS COST LESS (#1993; CR 601.2f, 118.7a): what is read, what is refused, and what a game then pays. Real rows from Mongo (`__fixtures__/cost-reducer-cards.json`), some with another cost, so that a small deck casts them. */
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, test, vi } from "vitest";
import type { DeckCard } from "../../types.js";
import { planCard } from "./clause-plan.js";
import { compileClausesDetailed } from "./clauses.js";
import { cutCheck, describes, lessBy } from "./cost-reducer.js";
import { countCheck } from "./counts.js";
import { readDeck } from "./deck-type.js";
import { EV_CAST, EV_DRAW, EV_ENTERS } from "./events.js";
import { NOTHING_DIES } from "./half-card.js";
import { boardCheck, extraCheck, simulateLegacy, zoneCheck, type LegacyOptions } from "./legacy.js";

vi.setConfig({ testTimeout: 30_000 });
const load = (f: string): Record<string, unknown> => JSON.parse(readFileSync(new URL(`./__fixtures__/${f}.json`, import.meta.url), "utf8")) as Record<string, unknown>;
const fx = { ...load("graveyard-take-cards"), ...load("chosen-type-cards"), ...load("cost-reducer-cards"), ...load("x-paid-cards"), ...load("trigger-pay-cards"), ...load("more-triggers-cards") };
const real = (n: string, over: Record<string, unknown> = {}): DeckCard => { const d = structuredClone(fx[n]) as DeckCard; if (d === undefined) throw new Error(n); d.card = { ...d.card, ...over } as never; return d; };
const of = (n: number, name: string, over: Record<string, unknown> = {}): DeckCard[] => Array.from({ length: n }, () => real(name, over));
const COLOR: Record<string, string> = { Swamp: "B", Wastes: "C" };
const lands = (n: number, name = "Swamp"): DeckCard[] => Array.from({ length: n }, () => ({ card: { name, typeLine: `Basic Land — ${name}`, oracleText: `({T}: Add {${COLOR[name]}}.)`, keywords: [], colors: [], colorIdentity: [], producedMana: [COLOR[name]], manaValue: 0, manaCost: "", layout: "normal" }, tags: null }) as unknown as DeckCard);
/** A card that says nothing: its cost, its types and its colours. */
const blank = (n: number, name: string, manaCost: string, manaValue: number, over: Record<string, unknown> = {}): DeckCard[] => Array.from({ length: n }, () => ({ card: { name, typeLine: "Creature — Bear", oracleText: "", keywords: [], colors: ["B"], colorIdentity: ["B"], manaCost, manaValue, power: "2", toughness: "2", layout: "normal", ...over }, tags: { schemaVersion: 1, abilities: [], units: [], characteristics: { types: [], subtypes: [], keywords: [], colors: [], identity: [] } } }) as unknown as DeckCard);
const plan = (deck: DeckCard[], n = 0) => planCard(readDeck(deck)[n]!, false, undefined, NOTHING_DIES);
type Cast = Parameters<NonNullable<typeof cutCheck.seen>>[0];
const play = (deck: DeckCard[], extra: Partial<LegacyOptions> = {}): Cast[] => {
  const out: Cast[] = [];
  cutCheck.seen = (c) => out.push(c);
  simulateLegacy(deck, { answers: new Set<string>(), protection: new Set<string>(), trials: 40, turns: 7, seed: 5, holdUp: 0, mulligan: false, memoCheck: true, ...extra });
  cutCheck.seen = undefined;
  return out;
};
const CHECKS = [countCheck, extraCheck, boardCheck, zoneCheck, cutCheck];
beforeAll(() => { for (const c of CHECKS) c.on = true; });
afterAll(() => { for (const c of CHECKS) c.on = false; });
const types = (typeLine: string, over: Record<string, unknown> = {}): DeckCard => blank(1, "X", "{3}", 3, { typeLine, colors: [], ...over })[0]!;

describe("what is read", () => {
  const TEAM = of(5, "Grizzly Bears");
  // The card, its clause, how much, and of six spells those it describes: a black creature, a blue instant, an artifact, a colourless creature, a Wizard, a Bear.
  const SIX: [string, DeckCard][] = [["black", types("Creature — Dragon", { colors: ["B"], power: "4" })], ["instant", types("Instant", { colors: ["U"] })], ["artifact", types("Artifact")], ["eldrazi", types("Creature — Eldrazi", { manaValue: 7, power: "7" })], ["wizard", types("Creature — Wizard", { colors: ["R"] })], ["bear", types("Creature — Bear", { colors: ["G"] })]];
  test.each<[string, number, number, string]>([
    ["Jet Medallion", 1, 1, "black"], ["The Darkness Crystal", 1, 1, "black"], ["The Water Crystal", 1, 1, "instant"], ["The Earth Crystal", 1, 1, "bear"], ["Etherium Sculptor", 1, 1, "artifact"], ["Goblin Electromancer", 1, 1, "instant"], ["Nightscape Familiar", 1, 1, "instant wizard"], ["Goblin Anarchomancer", 1, 1, "wizard bear"],
    ["Stonybrook Banneret", 2, 1, "wizard"], ["Danitha Capashen, Paragon", 2, 1, ""], ["Lyse Hext", 2, 1, "instant artifact"], ["Jhoira's Familiar", 2, 1, "artifact"],
    ["Goreclaw, Terror of Qal Sisma", 1, 2, "black eldrazi"], ["It That Heralds the End", 1, 1, "eldrazi"], ["Arcane Melee", 1, 2, "instant"], ["Bontu's Monument", 1, 1, "black"], ["Herald's Horn", 2, 1, "bear"], ["Urza's Incubator", 2, 2, "bear"],
  ])("%s #%i: {%i} less for %s", (name, clause, n, which) => {
    const d = plan([real(name), ...TEAM]).run.find((x) => x.cuts !== undefined)!;
    expect([d.clause, d.kind, d.cuts!.n, SIX.filter(([, dc]) => describes(d.cuts!, dc)).map(([k]) => k).join(" ")]).toEqual([clause, "static", n, which]);
  });
  test.each(["Shadow in the Warp", "Alisaie Leveilleur", "Serah Farron // Crystallized Serah", "Magnus the Red", "The Ur-Dragon", "Morophon, the Boundless", "Cloud Key", "Geyser Drake", "Sage of the Beyond", "Emet-Selch of the Third Seat", "Killian, Ink Duelist", "Artist's Talent", "Racers' Scoreboard", "Samut, the Driving Force", "Kadena, Slinking Sorcerer", "Doran, Besieged by Time", "Seal of the Guildpact", "Gonti, Canny Acquisitor", "Cunning Nightbonder", "Warden of Evos Isle", "Defiler of Flesh", "Gran-Gran", "Pollywog Symbiote", "Centaur Omenreader", "Strong Back", "Spellbinding Soprano", "Council of the Absolute", "Thalia, Guardian of Thraben", "Blasphemous Act"])("%s says more than that, and is refused", (name) => {
    expect(plan([real(name), ...TEAM]).run.filter((x) => x.cuts !== undefined)).toEqual([]);
  });
  test("the words are read whole: one more on the line, and it is refused", () => {
    for (const [was, now] of [["Black", "The first black"], ["you cast", "you cast from your graveyard"], ["you cast", "you cast during your turn"], ["to cast.", "to cast for each Swamp you control."], ["to cast.", "to cast if you control a Swamp."], ["{1}", "{X}"], ["{1}", "{B}"]] as const) {
      const d = real("Jet Medallion"); d.card = { ...d.card, oracleText: d.card.oracleText!.replace(was, now) } as never;
      expect(plan([d]).run, `${was} -> ${now}`).toEqual([]);
    }
    expect(plan([real("Jet Medallion")]).run).toHaveLength(1);
  });
  test("a card whose other half could cost us does not run its reduction either", () => {
    for (const n of ["The Immortal Sun", "Heartless Summoning", "The Sibsig Ceremony", "Ugin, the Ineffable", "Primal Amulet // Primal Wellspring"]) expect(plan([real(n)]).run, n).toEqual([]);
    expect(plan([real("Thunderclap Drake")]).skipped!.size).toBeGreaterThan(0);
  });
  test("an \"instead\" beside it replaces no part of it (The Water Crystal), and still stops another clause", () => {
    const d = real("The Water Crystal"), text = `${d.card.oracleText}\nAt the beginning of your upkeep, draw a card.`, clause = 4;
    const draws = { clause, kind: "triggered", trigger: { events: ["upkeep"], self: false, actor: "you" }, steps: [{ op: "draw", amount: { fixed: 1 } }], read: { complete: true, unread: [] } };
    const defs = (units: unknown[]): unknown[] => compileClausesDetailed({ ...d, card: { ...d.card, oracleText: text }, tags: { ...d.tags!, units, abilities: [...d.tags!.abilities, { kind: "triggered", clause, effect: { kind: "draw" }, trigger: { verbs: ["upkeep"], subject: { control: "you", token: null } } }] } } as unknown as DeckCard).defs.map((x) => [x.clause, x.kind]);
    const all = [...d.tags!.units!, draws];
    expect(defs(all)).toEqual([[1, "static"]]);
    // Without the replacement the draw compiles too.
    expect(defs(all.filter((u) => (u as { clause: number }).clause !== 2))).toEqual([[1, "static"], [clause, "triggered"]]);
  });
  test("a long run of open parentheses is read in no time", () => {
    const d = real("Jet Medallion"); d.card = { ...d.card, oracleText: `${d.card.oracleText!} ${"(".repeat(200_000)}` } as never;
    const t = performance.now();
    plan([d]);
    expect(performance.now() - t).toBeLessThan(1000);
  });
  test("a split card is one of its halves, so each has to be of the kind", () => {
    const d = plan([real("Jet Medallion")]).run[0]!.cuts!;
    const halves = (b: string): DeckCard => types("Instant // Instant", { layout: "split", manaCost: `{1}{B} // {1}${b}`, colors: ["B", "U"] });
    expect([describes(d, halves("{B}")), describes(d, halves("{U}"))]).toEqual([true, false]);
  });
});

describe("how much less (CR 118.7a, 601.2f)", () => {
  test("the generic mana alone, never below none; a tax is generic and is added first", () => {
    const cost = (manaCost: string, tax: number, less: number): number => lessBy(types("Creature", { manaCost }), tax, less);
    expect([cost("{3}{B}", 0, 1), cost("{3}{B}", 0, 5), cost("{B}{B}", 0, 3), cost("{B}{B}", 1, 3), cost("{2}", 0, 2), cost("{X}{B}", 0, 2), cost("{2/W}{C}", 0, 2), cost("{0}", 0, 1), cost("{1}{S}", 0, 3)]).toEqual([1, 3, 0, 1, 2, 1, 0, 0, 1]);
  });
});

describe("what a game pays", () => {
  const medallions = (n: number, mv = 1): DeckCard[] => of(n, "Jet Medallion", { manaCost: `{${mv}}`, manaValue: mv });
  test("each one out takes one off, from the next spell on; the colours stay and what it does not describe costs what it did", () => {
    const casts = play([...medallions(8), ...blank(8, "Black", "{2}{B}", 3), ...blank(5, "Dark", "{B}{B}", 2), ...blank(5, "Gray", "{3}", 3, { colors: [] }), ...lands(14)]);
    const seen = new Map<string, Set<string>>();
    for (const c of casts) { const k = seen.get(c.card) ?? new Set<string>(); k.add(`${Math.min(c.out.length, 3)}:${c.paid}`); seen.set(c.card, k); }
    expect([...seen.get("Black")!].sort()).toEqual(["0:3", "1:2", "2:1", "3:1"]);
    expect([...seen.get("Dark")!].every((x) => x.endsWith(":2")), [...seen.get("Dark")!].join()).toBe(true);
    for (const n of ["Gray", "Jet Medallion"]) expect([...seen.get(n)!].every((x) => x.endsWith(n === "Gray" ? ":3" : ":1")), n).toBe(true);
    expect(casts.every((c) => c.mv === c.full)).toBe(true);
  });
  test("with the reducer first, the turn casts more than its lands would", () => {
    const deck = (r: DeckCard[]): DeckCard[] => [...r, ...blank(18, "Black", "{1}{B}", 2), ...lands(14)];
    const per = (cs: Cast[]): number => { const by = new Map<string, number>(); for (const c of cs) by.set(`${c.trial}.${c.turn}`, (by.get(`${c.trial}.${c.turn}`) ?? 0) + c.mv); return Math.max(...[...by].filter(([k]) => k.endsWith(".4")).map(([, n]) => n)); };
    expect(per(play(deck(blank(8, "Jet", "{2}", 2, { colors: [] }))))).toBe(4);
    const now = play(deck(medallions(8, 2)));
    expect(per(now)).toBeGreaterThan(4);
    // In one turn: the first Medallion, then what it makes cheaper (a second takes nothing off {1}{B}).
    for (const c of now.filter((x) => x.card === "Jet Medallion" && !now.some((y) => y.trial === x.trial && y.at < x.at && y.card === x.card))) { const before = now.filter((x) => x.trial === c.trial && x.turn === c.turn && x.at < c.at && x.card === "Black"); expect(before, `${c.trial}.${c.turn}`).toEqual([]); }
  });
  test("a draw goes before a reducer that would cost it its mana, and after one that would not", () => {
    const sign = (c: string, mv: number): DeckCard[] => of(8, "Divination", { manaCost: c, manaValue: mv, colors: ["B"] });
    const order = (cs: Cast[]): string[] => [...new Set(cs.filter((c) => c.card === "Jet Medallion").flatMap((m) => cs.filter((d) => d.trial === m.trial && d.turn === m.turn && d.card === "Divination").map((d) => (d.at < m.at ? "draw first" : "reducer first"))))];
    // Four lands pay for both only with the reducer first: {2}, then {2} of {2}{B}.
    const both = play([...medallions(8, 2), ...sign("{2}{B}", 3), ...lands(16)], { turns: 4 });
    expect(order(both)).toContain("reducer first");
    expect(both.some((c) => c.card === "Divination" && c.turn === 4 && c.paid === 2)).toBe(true);
    // {B}{B} gets no cheaper.
    expect(order(play([...medallions(8, 2), ...sign("{B}{B}", 2), ...lands(16)], { turns: 4 }))).toEqual(["draw first"]);
  });
  /** The games in which, with `lands` lands out on turn `turn`, the Medallion is drawn on that turn and the cards of `has` before it: whether `card` is cast then. */
  const when = (deck: DeckCard[], turn: number, has: string[], card: string, n = 120): boolean[] => {
    const drawn = new Map<string, string[]>(), landed = new Map<number, number>(), cast = new Set<string>();
    play(deck, { trials: n, turns: turn, memoCheck: false, observe: (g) => { drawn.set(`${g.trial}.${g.turn}`, [...g.drawn]); }, clauseTrace: (e) => { if (e.kind !== "emit") return; if (e.event === EV_ENTERS && e.card === "Swamp") landed.set(e.trial, (landed.get(e.trial) ?? 0) + 1); if (e.event === EV_CAST) cast.add(`${e.trial}.${e.turn}.${e.card}`); } });
    return [...landed].filter(([t, n]) => { const before = drawn.get(`${t}.${turn - 1}`)!; return n === turn && !before.includes("Jet Medallion") && drawn.get(`${t}.${turn}`)!.includes("Jet Medallion") && has.every((h) => before.includes(h)) && !cast.has(`${t}.${turn - 1}.${card}`); }).map(([t]) => cast.has(`${t}.${turn}.${card}`));
  };
  test("no draw is given up for a reducer, however much more the turn would cast", () => {
    // Three lands: {B}{B}{B} for two cards, or the Medallion and a {1}{B} for one.
    const got = when([...medallions(6, 2), ...of(8, "Divination", { manaCost: "{B}{B}{B}", manaValue: 3, colors: ["B"] }), ...blank(12, "Black", "{1}{B}", 2), ...lands(18)], 3, ["Divination", "Black"], "Divination");
    expect([got.length > 5, got.every((x) => x)]).toEqual([true, true]);
  });
  test("nor a permanent that goes on giving (Beast Whisperer)", () => {
    // Four lands: the Whisperer, or the Medallion and a {2}{B} for two, which is more mana value.
    const got = when([...medallions(6, 2), ...of(12, "Beast Whisperer", { manaCost: "{3}{B}", manaValue: 4, colors: ["B"] }), ...blank(8, "Black", "{2}{B}", 3), ...lands(18)], 4, ["Beast Whisperer", "Black"], "Beast Whisperer", 240);
    expect([got.length > 2, got.every((x) => x)]).toEqual([true, true]);
  });
  test("the rest of the turn is chosen again once a reducer of its plain spells is out", () => {
    // With mana for a Scout, the Medallion and a Scout, those are the set. The commander, a Whisperer, draws as the first is cast, and a {1}{B} drawn there costs {B} once the Medallion is out and is worth more than the other Scout.
    const mids = Array.from({ length: 10 }, (_, k) => blank(1, `Mid ${k}`, "{1}{B}", 2, { typeLine: "Enchantment" })[0]!);
    let game = -1, on = -1, landed = 0, drew: string[] = [];
    /** The turns with a Mid drawn and not yet cast as the Medallion is cast, and the lands out. */
    const held = new Map<string, number>();
    const casts = play([...medallions(8), ...blank(22, "Scout", "{B}", 1), ...mids, ...lands(20)], {
      trials: 120, memoCheck: false, alsoPrice: of(1, "Beast Whisperer", { manaCost: "{B}", manaValue: 1, colors: ["B"] }),
      clauseTrace: (e) => {
        if (e.kind !== "emit") return;
        if (e.trial !== game) { game = e.trial; landed = 0; }
        if (e.turn !== on) { on = e.turn; drew = []; }
        if (e.event === EV_ENTERS && e.card === "Swamp") landed++;
        if (e.event === EV_DRAW && e.card.startsWith("Mid")) drew.push(e.card);
        if (e.event !== EV_CAST) return;
        drew = drew.filter((n) => n !== e.card);
        if (e.card === "Jet Medallion" && drew.length > 0) held.set(`${e.trial}.${e.turn}`, landed);
      },
    });
    let asked = 0;
    for (const [key, mana] of held) {
      const turn = casts.filter((c) => `${c.trial}.${c.turn}` === key), at = Math.max(...turn.filter((c) => c.card === "Jet Medallion").map((c) => c.at));
      if (!turn.some((c) => c.at < at && c.card === "Scout") || turn.filter((c) => c.at <= at).reduce((a, c) => a + c.paid, 0) >= mana) continue;
      asked++;
      expect(turn.some((c) => c.at > at && c.card.startsWith("Mid")), key).toBe(true);
    }
    expect(asked).toBeGreaterThan(5);
  });
  test("for the same mana a permanent that goes on giving is cast before a cheaper bigger one", () => {
    // Three lands and the Medallion of turn two: {B}{B} for the Whisperer, or as much for a {2}{B} worth three.
    const drawn = new Map<string, string[]>();
    const casts = play([...medallions(10, 2), ...of(12, "Beast Whisperer", { manaCost: "{B}{B}", manaValue: 2, colors: ["B"] }), ...blank(14, "Black", "{2}{B}", 3), ...lands(20)], { trials: 150, turns: 3, memoCheck: false, observe: (g) => { drawn.set(`${g.trial}.${g.turn}`, [...g.drawn]); } });
    const got: boolean[] = [];
    for (let t = 0; t < 150; t++) {
      const mine = casts.filter((c) => c.trial === t), last = mine.filter((c) => c.turn === 3), had = drawn.get(`${t}.3`)!;
      if (mine.some((c) => c.turn < 3 && c.card !== "Jet Medallion") || !mine.some((c) => c.turn === 2) || last.length === 0 || !["Beast Whisperer", "Black"].every((n) => had.includes(n)) || last.every((c) => c.card === "Jet Medallion")) continue;
      got.push(last.some((c) => c.card === "Beast Whisperer"));
    }
    expect([got.length > 5, got.every((x) => x)]).toEqual([true, true]);
  });
  describe("the turn's set keeps what came first in it once the reducer is out", () => {
    /** Three lands and the one Signet, of turn two: the turns whose Medallion, the one drawn, is one of the spells the four mana pay, with `has` drawn: whether `card` is cast too. */
    const stays = (deck: DeckCard[], has: (drawn: readonly string[]) => boolean, card: string, extra: Partial<LegacyOptions> = {}, less = 1): boolean[] => {
      const drawn = new Map<number, string[]>(), signet = new Set<number>();
      const jets = medallions(8, 2).map((d, k) => JSON.parse(JSON.stringify(d).replace("cost {1} less", `cost {${less}} less`).replace('"mana":"{1}"', `"mana":"{${less}}"`).replaceAll("Jet Medallion", `Jet ${k}`)) as DeckCard);
      const casts = play([...jets, ...of(8, "Arcane Signet"), ...deck, ...lands(20)], { trials: 200, turns: 3, memoCheck: false, observe: (g) => { if (g.turn === 3) drawn.set(g.trial, [...g.drawn]); }, ...extra });
      for (const c of casts) if (c.card === "Arcane Signet" && c.turn === 2 && !casts.some((x) => x.trial === c.trial && x.card === c.card && x.turn === 3)) signet.add(c.trial);
      return casts.filter((m) => m.turn === 3 && m.card.startsWith("Jet") && signet.has(m.trial) && drawn.get(m.trial)!.filter((n) => n.startsWith("Jet")).length === 1 && has(drawn.get(m.trial)!)).flatMap((m) => { const now = casts.filter((c) => c.trial === m.trial && c.turn === 3 && c.at > m.at); return now.reduce((a, c) => a + c.paid, m.paid) < 4 ? [] : [now.some((c) => c.card === card)]; });
    };
    test("a commander", () => {
      // {B}{B} for it, or as much for a {2}{B} worth more.
      const got = stays(blank(14, "Black", "{2}{B}", 3), (d) => d.includes("Black"), "Lead", { alsoPrice: blank(1, "Lead", "{B}{B}", 2) });
      expect([got.length > 5, got.every((x) => x)]).toEqual([true, true]);
    });
    test("a permanent that goes on giving", () => {
      // Four mana: the Medallion and the Whisperer, which no other set is worth; then {B}{B} for it, or for two {2}{B} at {B} each, which are worth six.
      const black = Array.from({ length: 14 }, (_, k) => blank(1, `Black ${k}`, "{2}{B}", 3)[0]!);
      const got = stays([...of(10, "Beast Whisperer", { manaCost: "{B}{B}", manaValue: 2, colors: ["B"] }), ...black], (d) => d.includes("Beast Whisperer") && d.filter((n) => n.startsWith("Black")).length > 1, "Beast Whisperer", { trials: 300 }, 2);
      expect([got.length > 5, got.every((x) => x)]).toEqual([true, true]);
    });
  });
  test("a card that comes after the turn's plays is asked for at what it costs now", () => {
    // `countCheck` stops a game whose turn ends with a card left that its mana pays for: one drawn late, in a deck where no card is printed at so little.
    const late = (spells: DeckCard[], n: number, turns: number): number => play([...medallions(5, 2), ...of(8, "Beast Whisperer", { manaCost: "{2}{B}", manaValue: 3, colors: ["B"] }), ...spells, ...lands(n)], { turns, memoCheck: false }).length;
    expect(late([...blank(12, "Small", "{2}", 2), ...blank(8, "Dear", "{4}", 4)], 18, 5)).toBeGreaterThan(0);
  });
  test("of two draws the one that costs less now goes first, whatever its mana value", () => {
    const sign = (name: string, manaCost: string, manaValue: number): DeckCard[] => of(7, "Divination", { name, manaCost, manaValue, colors: ["B"] });
    // Not the turns a Cut is drawn in: it may have come after the other was cast.
    const fresh = new Set<string>();
    const casts = play([...medallions(8), ...sign("Flat", "{B}{B}", 2), ...sign("Cut", "{2}{B}", 3), ...lands(18)], { trials: 60, clauseTrace: (e) => { if (e.kind === "emit" && e.event === EV_DRAW && e.card === "Cut") fresh.add(`${e.trial}.${e.turn}`); } });
    // Both in one turn, two Medallions out before either: {B}{B} against {B}.
    const both = casts.filter((c) => c.card === "Flat" && c.out.length > 1 && !fresh.has(`${c.trial}.${c.turn}`)).flatMap((f) => casts.filter((c) => c.card === "Cut" && c.trial === f.trial && c.turn === f.turn && c.out.length > 1).map((c) => c.at < f.at));
    expect([both.length > 5, both.every((x) => x)]).toEqual([true, true]);
  });
  test("a second commander cast: the tax, then the reduction", () => {
    // An enchantment that has us give up a creature as it enters, and the commander is the only one.
    const gives = blank(10, "Gives", "{1}", 1, { typeLine: "Enchantment", colors: [], oracleText: "When this enchantment enters, sacrifice a creature." }).map((d) => ({ ...d, tags: { ...d.tags!, units: [{ clause: 1, kind: "triggered", trigger: { events: ["enters"], self: true }, steps: [{ op: "sacrifice", object: { type: "creature", control: "you", token: null }, amount: { fixed: 1 } }], read: { complete: true, unread: [] } }], abilities: [{ kind: "triggered", clause: 1, effect: { kind: "sacrifice" }, trigger: { verbs: ["enters"], subject: { self: true, control: "you", token: null } } }] } }) as unknown as DeckCard);
    const casts = play([...medallions(8), ...gives, ...lands(22)], { turns: 10, alsoPrice: blank(1, "Lead", "{1}{B}", 2) }).filter((c) => c.card === "Lead");
    const again = casts.filter((c) => c.full > 2);
    expect(again.length).toBeGreaterThan(5);
    for (const c of casts) expect(c.paid).toBe(1 + Math.max(0, c.full - 1 - c.out.length));
    expect(again.some((c) => c.out.length > 1 && c.paid < c.full - 1)).toBe(true);
  });
  test("one that leaves takes its reduction with it", () => {
    const gone = (d: DeckCard): DeckCard => { const u = { clause: 2, kind: "triggered", trigger: { events: ["end-step"], self: false, actor: "you" }, steps: [{ op: "sacrifice", object: "self", amount: { fixed: 1 } }], read: { complete: true, unread: [] } }; return { ...d, card: { ...d.card, oracleText: `${d.card.oracleText}\nAt the beginning of your end step, sacrifice this artifact.` }, tags: { ...d.tags!, units: [...d.tags!.units!, u], abilities: [...d.tags!.abilities, { kind: "triggered", clause: 2, effect: { kind: "sacrifice" }, trigger: { verbs: ["end-step"], subject: { control: "you", token: null } } }] } } as unknown as DeckCard; };
    const casts = play([...medallions(6).map(gone), ...blank(16, "Black", "{2}{B}", 3), ...lands(16)]).filter((c) => c.card === "Black");
    const out = (c: Cast): boolean => c.out.length > 0;
    expect([casts.some(out), casts.filter(out).every((c) => c.paid < 3), casts.filter((c) => !out(c)).every((c) => c.paid === 3)]).toEqual([true, true, true]);
    // A later turn of the same game pays the whole again.
    expect(casts.some((c) => out(c) && casts.some((d) => d.trial === c.trial && d.turn > c.turn && !out(d)))).toBe(true);
  });
  test("an X is as much greater as the reducers take off the whole (Stroke of Genius, made black: {X}{2}{B})", () => {
    const seen: { kind: string; event: number; card: string; trial: number; turn: number }[] = [];
    play([...medallions(10), ...of(10, "Stroke of Genius", { manaCost: "{X}{2}{B}", colors: ["B"] }), ...lands(30), ...blank(40, "Dear", "{12}", 12, { colors: [] })], { trials: 60, turns: 8, clauseTrace: (e) => seen.push(e) });
    let more = 0;
    for (let t = 0; t < 60; t++) {
      let land = 0, out = 0;
      for (let k = 1; k <= 8; k++) {
        const ev = seen.filter((e) => e.trial === t && e.turn === k && e.kind === "emit"), casts = ev.filter((e) => e.event === EV_CAST).map((e) => e.card), at = ev.findIndex((e) => e.event === EV_CAST && e.card === "Stroke of Genius");
        // What is on the board as it is cast: nothing else is paid for that turn.
        const before = at < 0 ? ev : ev.slice(0, at), count = (l: typeof ev, n: string): number => l.filter((e) => e.event === EV_ENTERS && e.card === n).length;
        if (casts.join() === "Stroke of Genius") {
          const drew = ev.slice(at).filter((e) => e.event === EV_DRAW).length;
          expect(drew, `${t}.${k}`).toBe(land + count(before, "Swamp") + out - 3);
          if (out > 1) more++;
        }
        land += count(ev, "Swamp"); out += count(ev, "Jet Medallion");
      }
    }
    expect(more).toBeGreaterThan(10);
  });
  test("what costs nothing now is cast, and the turn ends", () => {
    const casts = play([...medallions(10), ...blank(20, "Small", "{2}", 2), ...lands(10)], { turns: 6 });
    const free = casts.filter((c) => c.card === "Small" && c.paid === 0);
    expect(free.length).toBeGreaterThan(20);
    for (const c of free) expect(c.out.length).toBeGreaterThan(1);
  });
  test("no permanent of the kind, no change: the same games with the line unread", () => {
    const deck = (r: DeckCard[]): DeckCard[] => [...r, ...blank(15, "Gray", "{3}", 3, { colors: [] }), ...lands(15)];
    const mute = (d: DeckCard): DeckCard => ({ ...d, tags: { ...d.tags!, units: [] } }) as DeckCard;
    expect(play(deck(medallions(6))).map((c) => [c.trial, c.turn, c.card, c.paid])).toEqual(play(deck(medallions(6).map(mute))).map((c) => [c.trial, c.turn, c.card, c.paid]));
  });
});
