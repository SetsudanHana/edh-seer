/** `sim-engine-move.ts --mode triggers` (#1993): each check holds on decks played here and fails on a fault planted for it, and nothing is measured without the rules. The cards are the engine's own fixtures (real rows) among blanks; no decklist is read. */
import { readFileSync } from "node:fs";
import { describe, expect, test, vi } from "vitest";
import type { CardReading } from "@edh-seer/matcher/sim-engine-legacy";
import type { DeckCard } from "@edh-seer/matcher/types";
import { portDeck, type PortDeck } from "./sim-engine-port-core.js";
import { addTo, changeOf, draftRules, dryData, dryMarkdown, FAULTS, figuresOf, kindsOf, KINDS, measuresMarkdown, MEASURES, noSums, refusal, REGISTERED, RULES_SHA, shortOf, soundness, touchedList, touchedOf, traceOf, type Fault, type Kind, type Measure, type Sums, type TriggersDeck, type TriggersRow } from "./sim-engine-move-triggers-core.js";
import { figuresAt, isTutor, makeWatch, playArm, triggersRun, tutorMovers, type Planted } from "./sim-engine-move-triggers-run.js";

vi.setConfig({ testTimeout: 60_000 });
const file = (n: string): Record<string, DeckCard> => JSON.parse(readFileSync(new URL(`../../matcher/src/sim/engine/__fixtures__/${n}-cards.json`, import.meta.url), "utf8")) as Record<string, DeckCard>;
const cards = { ...file("more-triggers"), ...file("trigger-pay"), ...file("trigger-asks"), ...file("trigger-filter"), ...file("clause-library-top") };
const forest = { card: { name: "Forest", typeLine: "Basic Land — Forest", oracleText: "({T}: Add {G}.)", keywords: [], colors: [], colorIdentity: ["G"], producedMana: ["G"], manaValue: 0, manaCost: "", layout: "normal" }, tags: null } as unknown as DeckCard;
const blank = (mv: number, name = `Vanilla ${mv}`, typeLine = "Creature — Bear"): DeckCard => ({ card: { name, typeLine, oracleText: "", keywords: [], colors: [], colorIdentity: [], manaValue: mv, manaCost: `{${mv}}`, power: "1", toughness: "1", layout: "normal" }, tags: null }) as unknown as DeckCard;
/** The card at two mana of any colour, so it is cast in a deck of Forests. */
const cheap = (n: string): DeckCard => ({ ...cards[n]!, card: { ...cards[n]!.card, manaCost: "{2}", manaValue: 2 } }) as DeckCard;
const chief = blank(4, "Chief", "Legendary Creature — Bear");
/** Sixty cards: six of each name, blanks, 24 Forests. */
const deck = (id: string, names: string[], more: DeckCard[] = []): PortDeck => {
  const own = [...names.flatMap((n) => Array.from({ length: 6 }, () => cheap(n))), ...more];
  return portDeck({ id, commanders: [chief], library: [...own, ...Array.from({ length: 36 - own.length }, (_, i) => blank(1 + (i % 5))), ...Array.from({ length: 24 }, () => forest)] });
};
const GAMES = 40;
const runOf = (d: PortDeck, f: Planted = {}, measure = false): TriggersDeck => ({ deck: d.id, ...triggersRun(d, GAMES, measure, f) });
const failing = (r: TriggersDeck): string[] => soundness([r], false).filter((g) => !g.pass).map((g) => g.rule);
const EXPLAINED = "every moved game is explained", none = (k: Fault): string => `none: ${FAULTS[k]}`;
/** Decks whose touched cards are of these kinds alone. */
const OF_KIND: Record<string, { d: PortDeck; kinds: Kind[] }> = {
  header: { d: deck("header", ["Beast Whisperer"]), kinds: ["header"] },
  mana: { d: deck("mana", ["Mentor of the Meek", "Seer's Sundial"]), kinds: ["paid"] },
  discard: { d: deck("discard", ["Hazoret's Monument", "Bitter Reunion"]), kinds: ["paid"] },
  filter: { d: deck("filter", ["Inexorable Tide", "Canoptek Spyder"]), kinds: ["filter"] },
  step: { d: deck("step", ["Gavel of the Righteous"]), kinds: ["step or Nth"] },
  Nth: { d: deck("Nth", ["Alphinaud Leveilleur"]), kinds: ["step or Nth"] },
  condition: { d: deck("condition", ["Scute Mob"]), kinds: ["condition"] },
  "limit and batch": { d: deck("limit and batch", ["Welcoming Vampire"]), kinds: ["limit", "batch"] },
  limit: { d: deck("limit", ["Venat, Heart of Hydaelyn // Hydaelyn, the Mothercrystal"]), kinds: ["limit"] },
};
const plain = deck("plain", []), mixed = deck("mixed", ["Mentor of the Meek", "Hazoret's Monument", "Welcoming Vampire", "Alphinaud Leveilleur"]);

describe("decks played", () => {
  test("a deck without a touched card is the same, byte for byte, and every check holds", () => {
    const r = runOf(plain);
    expect([r.touched, r.rows.map((x) => [x.play, x.identical, x.moved])]).toEqual([[], [["greedy", true, 0], ["hold-up", true, 0]]]);
    expect(failing(r)).toEqual([]);
  });
  for (const [name, { d, kinds }] of Object.entries(OF_KIND)) test(`${name}: the cards are read, fire, move games, and every one is explained`, () => {
    const r = runOf(d);
    expect(KINDS.filter((k) => r.touched.some((t) => t.kinds.includes(k)))).toEqual(kinds);
    expect(r.did.reduce((n, x) => n + x.fires, 0)).toBeGreaterThan(10);
    expect(r.rows.every((x) => x.moved > 5 && !x.identical)).toBe(true);
    expect(failing(r)).toEqual([]);
  });
  for (const name of ["header", "mana", "filter", "Nth", "condition", "limit"]) test(`${name}: with that kind not read, the deck is one without a touched card that moved, its cards are outside and its games unexplained`, () => {
    const { d, kinds } = OF_KIND[name]!, r = runOf(d, { blind: kinds[0]! });
    expect(r.touched).toEqual([]);
    expect(failing(r)).toEqual([none("same"), none("outside"), EXPLAINED]);
    expect(r.rows[0]!.firstUnexplained[0]).toMatchObject({ deck: name, play: "greedy", seed: r.seed });
  });
  test("a step told only because a clause asks for it moves no game: a trigger of the beginning of combat that never holds", () => {
    // Loyal Drake at sixteen mana is never cast, and the deck has the step told all the same.
    const drake = { ...cards["Loyal Drake"]!, card: { ...cards["Loyal Drake"]!.card, manaCost: "{16}", manaValue: 16 } } as DeckCard, r = runOf(deck("drake", [], [drake, drake, drake]));
    expect(r.touched.map((t) => t.kinds)).toEqual([["step or Nth", "condition"]]);
    expect([r.did, r.rows.map((x) => x.moved), failing(r)]).toEqual([[], [0, 0], []]);
  });
  test("what explains a game is seen: with no touched card taken as seen, none is explained", () => {
    const r = runOf(OF_KIND["header"]!.d, { unseen: true });
    expect(failing(r)).toEqual([EXPLAINED]);
    expect(r.rows.every((x) => x.unexplained === x.moved)).toBe(true);
  });
  test("the hooks change nothing: an arm whose result is not the product call's fails", () => {
    expect(failing(runOf(mixed))).toEqual([]);
    expect(failing(runOf(mixed, { deaf: true }))).toEqual([none("product")]);
  });
  test("a throw is a bound reached or a check of the engine, and the deck is named", () => {
    for (const x of ["legacy: more than 1000 activations at T3", "stack: more than 1000 triggers resolved in one priority"]) expect(failing(runOf(mixed, { throws: x }))).toEqual([none("bound")]);
    const r = runOf(mixed, { throws: "legacy: a payment is not made in full" });
    expect(failing(r)).toEqual([none("check")]);
    expect(soundness([r], false).find((g) => !g.pass)!.detail).toContain("mixed greedy on: legacy: a payment is not made in full");
  });
  test("two runs of one deck are the same rows", () => {
    const strip = (r: TriggersDeck): string => JSON.stringify({ ...r, ms: 0 });
    expect(strip(runOf(mixed, {}, true))).toBe(strip(runOf(mixed, {}, true)));
  });
  test("the trace is counted by clause and by kind", () => {
    const t = traceOf([runOf(mixed)]), of = (c: string) => t.cards.find((x) => x.card === c)!, kind = (k: Kind) => t.kinds.find((x) => x.card === k)!;
    const mentor = of("Mentor of the Meek");
    expect(mentor.offered).toBe(mentor.made + Object.values(mentor.refused).reduce((a, b) => a + b, 0));
    expect([mentor.made > 0, mentor.offered - mentor.made > 0, mentor.resolved]).toEqual([true, true, mentor.fires]);
    expect(kind("paid").made).toBe(mentor.made + of("Hazoret's Monument").made);
    expect([kind("limit").fires, kind("batch").fires]).toEqual([of("Welcoming Vampire").fires, of("Welcoming Vampire").fires]);
    expect(t.all.fires).toBe(t.cards.reduce((n, x) => n + x.fires, 0));
  });
});

// --- the watch, on a trace told by hand
type Told = Parameters<ReturnType<typeof makeWatch>["clause"]>[0];
describe("the watch", () => {
  const E = { land: 2, enters: 3, leaves: 5, cast: 6, draw: 7, discard: 8, life: 15 };
  const card = (name: string, manaValue: number, over: object = {}): CardReading => ({ name, commander: false, land: false, permanent: true, held: false, manaValue, run: [1], acts: [], half: false, marks: "plain", triggers: [], trusted: [], ...over });
  const asks = (name: string, over: object): CardReading => card(name, 2, { triggers: [{ clause: 1, events: ["enters"], hears: ["enters Bear"], silencedBy: [], ...over }] });
  const read = [asks("Once", { asks: { oncePerTurn: true } }), asks("Do", { asks: { doOnce: true } }), asks("Batch", { asks: { batch: true } }), asks("Second", { events: ["cast"], hears: ["cast Bear", "cast Second"], asks: { nth: 2 } }), asks("Drawn", { events: ["draw"], asks: { nth: 2 } }), asks("Pays", { pay: { mana: 2 } }), asks("Gives", { pay: { discard: 1 } }),
    card("Used", 2, { acts: [{ clause: 2, cls: "draw", perTurn: 1 }] }), card("Bear", 3), card("Twice", 3), card("Trick", 1, { held: true }), card("Forest", 0, { land: true })];
  type W = ReturnType<typeof makeWatch>;
  const ev = (kind: Told["kind"], event: number, name = "", clause?: string, batch?: number) => (w: W): void => w.clause({ trial: 0, turn: 3, kind, event, card: name, hand: 0, life: 40, lib: 50, gy: 0, ...(clause === undefined ? {} : { clause }), ...(batch === undefined ? {} : { batch }) });
  const emit = (event: number, name = "") => ev("emit", event, name), turn = ev("turn", 0), fire = (n: string, batch?: number) => ev("fire", 3, "Bear", `${n}#1`, batch), end = (n: string, how = 0) => ev("resolve-end", how, n, `${n}#1`), step = (n: string) => ev("step", 0, "draw", `${n}#1`), pay = (n: string, plan = "", made = 1) => ev("pay", made, plan, `${n}#1`), out = (n: string) => ev("discard", 0, n);
  const mana = (n: number) => (w: W): void => w.spend({ trial: 0, turn: 3, mana: n }), use = (w: W): void => w.act({ trial: 0, turn: 3, card: "Used", clause: 2, cls: "draw" });
  const faults = (...told: ((w: W) => void)[]): Partial<Record<Fault, number>> => { const w = makeWatch(read, new Set(["Trick"]), new Set(["Twice"]), () => ["header"]); for (const x of told) x(w); w.end(); return Object.fromEntries(Object.entries(w.faults).filter(([, f]) => f.n > 0).map(([k, f]) => [k, f.n])); };
  const has = (n: string) => emit(E.enters, n);
  test("a limit: once a turn for each copy, and again in the next turn", () => {
    expect(faults(has("Once"), turn, fire("Once"), turn, fire("Once"))).toEqual({});
    expect(faults(has("Once"), turn, fire("Once"), fire("Once"))).toEqual({ limit: 1 });
    expect(faults(has("Once"), has("Once"), turn, fire("Once"), fire("Once"))).toEqual({});
    // One that left and came back is a new object.
    expect(faults(has("Once"), turn, fire("Once"), emit(E.leaves, "Once"), has("Once"), fire("Once"))).toEqual({});
  });
  test("a limit: done once a turn, though it may trigger again", () => {
    expect(faults(has("Do"), turn, fire("Do"), fire("Do"), end("Do"), end("Do", 2))).toEqual({});
    expect(faults(has("Do"), turn, fire("Do"), fire("Do"), end("Do"), end("Do"))).toEqual({ limit: 1 });
  });
  test("a limit: one trigger for a batch", () => {
    expect(faults(has("Batch"), turn, fire("Batch", 1), fire("Batch", 2))).toEqual({});
    expect(faults(has("Batch"), turn, fire("Batch", 1), fire("Batch", 1))).toEqual({ limit: 1 });
  });
  test("a limit: the Nth spell of the kind it hears, its own card's cast among them, and the Nth draw", () => {
    const bear = emit(E.cast, "Bear"), draw = emit(E.draw, "Bear");
    expect(faults(has("Second"), turn, bear, bear, fire("Second"))).toEqual({});
    expect(faults(turn, emit(E.cast, "Second"), has("Second"), bear, fire("Second"))).toEqual({});
    expect(faults(has("Second"), turn, bear, emit(E.cast, "Trick"), fire("Second"))).toEqual({ limit: 1 });
    expect(faults(has("Second"), turn, bear, turn, bear, fire("Second"))).toEqual({ limit: 1 });
    expect(faults(has("Drawn"), turn, draw, draw, fire("Drawn"))).toEqual({});
    expect(faults(has("Drawn"), turn, draw, fire("Drawn"))).toEqual({ limit: 1 });
  });
  test("a limit: an ability used once a turn", () => {
    expect(faults(has("Used"), turn, use, turn, use)).toEqual({});
    expect(faults(has("Used"), turn, use, use)).toEqual({ limit: 1 });
  });
  test("a paid draw has its payment, of its size, right before it and once", () => {
    const drawn = [step("Pays"), end("Pays")];
    expect(faults(turn, mana(2), pay("Pays"), ...drawn)).toEqual({});
    expect(faults(turn, pay("Pays", "no mana for it", 0), end("Pays", 3))).toEqual({});
    expect(faults(turn, ...drawn)).toEqual({ unpaid: 2 });
    expect(faults(turn, pay("Pays"), ...drawn)).toEqual({ unpaid: 1 });
    expect(faults(turn, mana(1), pay("Pays"), ...drawn)).toEqual({ unpaid: 1 });
    expect(faults(turn, mana(2), mana(2), pay("Pays"), ...drawn)).toEqual({ unpaid: 1 });
    // The mana was another thing's.
    expect(faults(turn, mana(2), emit(E.cast, "Bear"), pay("Pays"), ...drawn)).toEqual({ unpaid: 1 });
    // One payment does not pay for two.
    expect(faults(turn, mana(2), pay("Pays"), ...drawn, ...drawn)).toEqual({ unpaid: 2 });
    expect(faults(turn, pay("Pays", "no mana for it", 0), ...drawn)).toEqual({ unpaid: 2 });
    expect(faults(turn, pay("Gives"), step("Gives"), end("Gives"))).toEqual({ unpaid: 1 });
  });
  test("a planned spell is cast after the payment, or another for as much mana", () => {
    const paid = [turn, mana(2), pay("Pays", "Bear"), step("Pays"), end("Pays")];
    expect(faults(...paid, mana(3), emit(E.cast, "Bear"), turn)).toEqual({});
    expect(faults(...paid, turn, emit(E.cast, "Bear"))).toEqual({ planned: 1 });
    expect(faults(...paid)).toEqual({ planned: 1 });
    expect(faults(...paid, mana(1), emit(E.cast, "Trick"))).toEqual({ planned: 1 });
    // A card the payment drew is another choice.
    expect(faults(...paid, emit(E.draw, "Trick"), mana(1), emit(E.cast, "Trick"))).toEqual({});
    expect(faults(...paid, emit(E.draw, "Forest"))).toEqual({ planned: 1 });
    // An instant drawn that the pilot holds takes the mana, and nothing is cast.
    expect(faults(...paid, emit(E.draw, "Trick"))).toEqual({});
    // One with X in its cost, for three mana.
    expect(faults(...paid, mana(3), emit(E.cast, "Trick"))).toEqual({});
  });
  test("a card given up is a spare one", () => {
    const give = (n: string, plan = "") => [out(n), emit(E.discard, n), pay("Gives", plan), step("Gives"), end("Gives")];
    expect(faults(turn, ...give("Bear"))).toEqual({});
    expect(faults(turn, ...give("Trick"))).toEqual({ spare: 1 });
    expect(faults(turn, ...give("Forest"))).toEqual({ spare: 1 });
    expect(faults(turn, emit(E.land, "Forest"), ...give("Forest"))).toEqual({});
    // The planned one, with another as large cast in its place; and one of two of a name.
    expect(faults(turn, ...give("Bear", "Bear"), mana(3), emit(E.cast, "Trick"))).toEqual({ spare: 1 });
    expect(faults(turn, ...give("Twice", "Twice"), mana(3), emit(E.cast, "Twice"))).toEqual({});
    expect(faults(turn, ...give("Twice", "Twice"), mana(3), emit(E.cast, "Bear"))).toEqual({ spare: 1 });
  });
  test("a fault told in a real game is found", () => {
    const twice = (kind: Told["kind"], clause: string) => (e: Told): Told[] => (e.kind === kind && e.clause === clause ? [e, e] : [e]);
    expect(failing(runOf(mixed, { tell: twice("fire", "Alphinaud Leveilleur#3") }))).toEqual([none("limit")]);
    expect(failing(runOf(mixed, { tell: twice("resolve-end", "Mentor of the Meek#1") }))).toEqual([none("unpaid")]);
  });
});

describe("the touched cards", () => {
  const card = (name: string, over: object = {}): CardReading => ({ name, commander: false, land: false, permanent: true, held: false, manaValue: 2, run: [1], acts: [], half: false, marks: "plain", triggers: [], trusted: [], ...over });
  const trig = (over: object = {}): object => ({ clause: 1, events: ["enters"], hears: ["enters Bear", "enters Elf"], silencedBy: [], ...over });
  const of = (off: object, on: object): unknown => { const { touched, outside } = touchedOf([card("A", off)], [card("A", on)]); return outside.length > 0 ? outside : touched.get("A")?.clauses; };
  test("the kinds of a clause are what it asks", () => {
    const k = (over: object): Kind[] => kindsOf({ events: ["enters"], paid: false, filter: false, ...over });
    expect([k({}), k({ paid: true }), k({ filter: true }), k({ asks: { counter: "+1/+1" } }), k({ asks: { nth: 2 } }), k({ events: ["begin-combat"] }), k({ asks: { oncePerTurn: true, batch: true } }), k({ asks: { doOnce: true } })]).toEqual([["header"], ["paid"], ["filter"], ["filter"], ["step or Nth"], ["step or Nth"], ["limit", "batch"], ["limit"]]);
  });
  test("a trigger that runs in both arms and hears others, is silenced or asks for more is touched; the same is not", () => {
    expect(of({ triggers: [trig()] }, { triggers: [trig()] })).toBeUndefined();
    expect(of({ triggers: [trig()] }, { triggers: [trig({ hears: ["enters Bear"] })] })).toEqual([{ clause: 1, kinds: ["filter"], why: "runs in both arms, and no longer hears enters Elf" }]);
    expect(of({ triggers: [trig()] }, { triggers: [trig({ silencedBy: ["Anthem"] })] })).toEqual([{ clause: 1, kinds: ["filter"], why: "runs in both arms, and is silent beside Anthem" }]);
    expect(of({ triggers: [trig()] }, { triggers: [trig({ asks: { oncePerTurn: true } })] })).toEqual([{ clause: 1, kinds: ["limit"], why: "runs in both arms, and asks for more" }]);
    expect(of({ triggers: [trig()] }, { triggers: [trig({ pay: { mana: 1 } })] })).toMatchObject([{ kinds: ["paid"] }]);
  });
  test("a clause the option stops is touched; one it starts with no reading of its own takes its card's kinds, or is another card's doing", () => {
    expect(of({ run: [1] }, { run: [], trusted: [{ clause: 1, events: ["enters"], paid: false, filter: false, tokens: true }] })).toEqual([{ clause: 1, kinds: ["filter"], why: "runs only with the option off" }]);
    expect(of({ run: [] }, { run: [1, 2], trusted: [{ clause: 1, events: ["enters"], paid: true, filter: false, tokens: false }] })).toMatchObject([{ clause: 1, kinds: ["paid"] }, { clause: 2, kinds: ["paid"], why: "runs only with the option on, with the card's other clauses read" }]);
    expect(of({ run: [] }, { run: [1] })).toMatchObject([{ kinds: ["another card"] }]);
  });
  test("any other difference is outside", () => {
    expect(of({}, { marks: "draw" })).toEqual(["A"]);
    expect(of({}, { trusted: [{ clause: 1, events: ["enters"], paid: false, filter: false, tokens: false }] })).toBeUndefined();
    expect(() => touchedOf([card("A")], [card("B")])).toThrow(/read in one arm/);
  });
  test("the engine's count of \"your second spell\" takes in the card's own cast, and of an enchantment spell only an enchantment", () => {
    const hears = (n: string): string[] => playArm(deck("nth", [n]), 1, "greedy", "on").readings.find((r) => r.name === n)!.triggers[0]!.hears;
    expect(hears("Alphinaud Leveilleur")).toContain("cast Alphinaud Leveilleur");
    expect(hears("Tuvasa the Sunlit")).toEqual([]);
  });
});

describe("the tutor case", () => {
  type P = Parameters<typeof isTutor>[0];
  const p = (drawn: number[], ...tutors: P["tutors"][number]): P => ({ drawn: [drawn], tutors: [tutors] }), c = (over: object = {}): P["tutors"][number][number] => ({ at: 2, before: 1, after: 2, pool: ["w", "x"], card: "x", ...over }), movers = new Set(["w"]);
  test("only the FIRST place the arms part counts, and only a choice whose pool holds a mover", () => {
    const a = p([0, 1, 2, 2], c());
    expect(isTutor(a, p([0, 1, 2, 2], c({ card: "w" })), 0, 2, movers)).toBe(true);
    expect(isTutor(a, p([0, 1, 1, 1], c({ after: 1 })), 0, 3, movers)).toBe(true);
    expect(isTutor(a, p([0, 1, 1, 1], c({ after: 1 })), 0, 3, new Set(["z"]))).toBe(false);
    expect(isTutor(a, p([0, 2, 3, 3], c({ before: 2, after: 3, card: "w" })), 0, 3, movers)).toBe(false);
    expect(isTutor(a, p([1, 1, 2, 2], c({ card: "w" })), 0, 3, movers)).toBe(false);
    expect(isTutor(a, p([0, 1, 2, 2], c()), 0, 3, movers)).toBe(false);
    expect(isTutor(a, p([0, 1, 2, 2], c({ card: "w" })), 0, 1, movers)).toBe(false);
    expect(isTutor(a, p([0, 1, 2, 2]), 0, 3, movers)).toBe(false);
  });
  test("a card moves a choice when it is touched and waits, or ramps, in one arm alone", () => {
    const r = (name: string, over: object = {}): CardReading => ({ name, commander: false, land: false, permanent: true, held: false, manaValue: 2, run: [], acts: [], half: false, marks: "plain", triggers: [], trusted: [], ...over }), all = ["both wait", "waits", "ramps", "draws", "untouched"];
    const off = [r("both wait", { extra: null }), r("waits"), r("ramps"), r("draws"), r("untouched")], on = [r("both wait", { extra: null }), r("waits", { extra: null }), r("ramps", { marks: "land-fetch plain" }), r("draws", { marks: "draw" }), r("untouched", { extra: null })];
    expect([...tutorMovers(off, on, new Map(all.slice(0, 4).map((name) => [name, { name, kinds: [], clauses: [] }])))]).toEqual(["waits", "ramps"]);
  });
  test("a deck of tutors is explained", () => { expect(failing(runOf(deck("tutors", ["Beast Whisperer", "Mystical Tutor"], [blank(1, "Trick", "Instant")])))).toEqual([]); });
});

describe("the figures", () => {
  test("they are the engine's: a hand of seven, one land and one spell a turn", () => {
    const d = portDeck({ id: "ones", commanders: [blank(16, "Far off", "Legendary Creature — Bear")], library: [...Array.from({ length: 50 }, () => blank(1)), ...Array.from({ length: 50 }, () => forest)] });
    const a = playArm(d, GAMES, "greedy", "off");
    for (let g = 0; g < GAMES; g++) {
      const f = figuresAt(a, g);
      expect([f["mana spent by T10"], f["life at T10"], f["lands on the battlefield at T8"], f["cards seen by T8"]]).toEqual([f["spells cast by T10"], 40, a.lands[g]![7], a.r.cardsAvailableGames[7]![g]]);
      expect(f["cards seen by T10"] - f["cards seen by T8"]).toBe(2);
      expect(Number.isInteger(f.mulligans) && f.mulligans >= 0).toBe(true);
    }
  });
  test("the changes are ON against OFF, over all games, the moved ones, those of a kind and those with a payment", () => {
    const r = runOf(mixed, {}, true), f = r.rows[0]!.figures!, m: Measure = "cards seen by T8";
    expect([f.pooled![m].n, f.moved![m].n]).toEqual([GAMES, r.rows[0]!.moved]);
    expect([f.pooled![m].d, f.moved![m].d > 0]).toEqual([f.moved![m].d, true]);
    expect(f["a payment made"]![m].n).toBeGreaterThan(0);
    expect(f["paid, alone"]![m].n).toBeLessThanOrEqual(f.paid![m].n);
  });
  test("the paired standard error, plain and by deck", () => {
    const of = (ds: number[]): Sums => { const s = noSums(); for (const d of ds) addTo(s, 10, 10 + d); return s; };
    const c = changeOf([of([1, 3]), of([2, 2])]);
    expect([c.n, c.old, c.now, c.mean, c.clustered]).toEqual([4, 10, 12, 2, 0]);
    expect(c.se).toBeCloseTo(Math.sqrt(2 / 3 / 4), 12);
    // Two decks of means 0 and 2: every game of a deck says the same thing.
    expect(changeOf([of([0, 0]), of([2, 2])]).clustered).toBeCloseTo(1, 12);
    expect(changeOf([])).toMatchObject({ n: 0, mean: 0, se: 0 });
  });
  const planted = (group: "moved" | "a payment made", m: Measure, d: number): TriggersDeck => {
    const s = noSums();
    for (let i = 0; i < 400; i++) addTo(s, 10, 10 + d + (i % 2 === 0 ? 1 : -1));
    const row: TriggersRow = { deck: "p", play: "hold-up", games: 400, moved: 400, counterOnly: 0, reasons: { "it triggered": 400, "it was in play": 0, "it was in hand": 0, "it was in the command zone": 0, "a tutor's choice": 0 }, unexplained: 0, firstUnexplained: [], identical: false, figures: { [group]: { ...Object.fromEntries(MEASURES.map((x) => [x, noSums()])), [m]: s } as Record<Measure, Sums> } };
    return { ...runOf(plain), deck: "p", rows: [row] };
  };
  test("the draft rules fail on a fall of more than two standard errors, in either play, and not inside them", () => {
    const pass = (d: TriggersDeck): boolean[] => draftRules([d]).map((g) => g.pass);
    expect(pass(planted("moved", "cards seen by T8", -0.5))).toEqual([false, true]);
    expect(pass(planted("moved", "cards seen by T8", -0.05))).toEqual([true, true]);
    expect(pass(planted("a payment made", "spells cast by T10", -0.5))).toEqual([true, false]);
    expect(pass(planted("a payment made", "spells cast by T10", 0.5))).toEqual([true, true]);
  });
});

describe("nothing is measured without the rules", () => {
  const frozen = "f".repeat(64);
  test("no rules are frozen yet: only a dry run may be made", () => {
    expect(RULES_SHA).toBeUndefined();
    expect(refusal(false, undefined, [])).toMatch(/no rules are frozen/);
    expect(refusal(false, frozen, [])).toMatch(/no rules are frozen/);
    expect(refusal(true, undefined, ["--trials 100"])).toBeUndefined();
    expect(refusal(true, frozen, [])).toMatch(/takes no --prereg/);
  });
  test("with rules frozen: the file is asked, by its sha256, and the whole registered run", () => {
    expect(refusal(false, undefined, [], frozen)).toMatch(/no --prereg/);
    expect(refusal(false, "0".repeat(64), [], frozen)).toMatch(/the rules given have sha256 0/);
    expect(refusal(false, frozen, ["--trials 100"], frozen)).toMatch(/registered run .*--trials 100/);
    expect(refusal(false, frozen, [], frozen)).toBeUndefined();
    expect(shortOf({ realDecks: 277, trials: 2000, only: [], skip: [], dirty: false })).toEqual([]);
    expect(shortOf({ realDecks: 1, trials: 100, only: ["a"], skip: ["b"], dirty: true })).toEqual(["--only a", "--skip b", "--trials 100", "a dirty tree", "1 real decks"]);
    expect(REGISTERED).toEqual({ decks: 277, trials: 2000, turns: 10 });
  });
  test("the tables of measures throw without them", () => {
    const r = [runOf(mixed, {}, true)];
    for (const [given, f] of [[undefined, undefined], [undefined, frozen], ["0", frozen], [frozen, undefined]] as const) expect(() => measuresMarkdown(r, [], given, f)).toThrow(/without the frozen rules/);
    expect(measuresMarkdown(r, draftRules(r), frozen, frozen).join("\n")).toMatch(/\| greedy \| moved \| cards seen by T8 \|/);
  });
  test("a dry run works no figure out, and writes none, nor how many games moved", () => {
    const r = [runOf(mixed)], text = `${dryMarkdown(r, false).join("\n")}\n${JSON.stringify(dryData(r, false))}`;
    expect(r[0]!.rows.every((x) => x.figures === undefined)).toBe(true);
    expect(figuresOf(r)).toEqual([]);
    for (const m of MEASURES) expect(text).not.toContain(m);
    expect(text).not.toMatch(/"moved":|"figures":|"rows":|"games":/);
    expect(text).toContain("Mentor of the Meek");
    expect(touchedList(r).map((t) => t.name).sort()).toEqual(["Alphinaud Leveilleur", "Hazoret's Monument", "Mentor of the Meek", "Welcoming Vampire"]);
  });
  test("over every deck a kind no deck holds fails: its reader is broken", () => {
    const r = [runOf(OF_KIND["header"]!.d)];
    expect(soundness(r, true).at(-1)).toMatchObject({ pass: false, detail: expect.stringContaining("NO CARD READ as paid, filter, step or Nth, condition, limit, batch") as string });
  });
});
