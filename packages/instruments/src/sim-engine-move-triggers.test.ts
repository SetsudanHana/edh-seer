/** `sim-engine-move.ts --mode triggers` (#1993): each check holds on decks played here and fails on a fault planted for it, and nothing is measured without the rules. The cards are the engine's own fixtures (real rows) among blanks; no decklist is read. */
import { readFileSync } from "node:fs";
import { describe, expect, test, vi } from "vitest";
import type { CardReading } from "@edh-seer/matcher/sim-engine-legacy";
import type { DeckCard } from "@edh-seer/matcher/types";
import { portDeck, type PortDeck } from "./sim-engine-port-core.js";
import { addTo, attribution, changeOf, dryData, dryMarkdown, FAULTS, figuresOf, kindsOf, KINDS, measuresMarkdown, MEASURES, MOST, mostMoved, noChecked, noReasons, noSums, paidOnly, REASONS, refusal, REGISTERED, reportOf, RULES_SHA, rulesGates, SHARES_MOVED, shortOf, soundness, touchedList, touchedOf, traceOf, type Fault, type Group, type Kind, type Play, type Reason, type Measure, type Sums, type TriggersDeck, type TriggersRow } from "./sim-engine-move-triggers-core.js";
import { figuresAt, isTutor, makeWatch, playArm, printOf, triggersRun, tutorMovers, type Planted } from "./sim-engine-move-triggers-run.js";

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
  const E = { land: 2, enters: 3, leaves: 5, cast: 6, draw: 7, discard: 8, counter: 14, life: 15 };
  const card = (name: string, manaValue: number, over: object = {}): CardReading => ({ name, commander: false, land: false, permanent: true, held: false, manaValue, run: [1], acts: [], half: false, marks: "plain", triggers: [], trusted: [], ...over });
  const asks = (name: string, over: object): CardReading => card(name, 2, { triggers: [{ clause: 1, events: ["enters"], hears: ["enters Bear"], silencedBy: [], ...over }] });
  const read = [asks("Once", { asks: { oncePerTurn: true } }), asks("Do", { asks: { doOnce: true } }), asks("Batch", { asks: { batch: true } }), asks("Second", { events: ["cast"], hears: ["cast Bear", "cast Second"], asks: { nth: 2 } }), asks("Drawn", { events: ["draw"], asks: { nth: 2 } }), asks("Pays", { pay: { mana: 2 } }), asks("Gives", { pay: { discard: 1 } }),
    card("Used", 2, { acts: [{ clause: 2, cls: "draw", perTurn: 1 }] }), card("Bear", 3), card("Twice", 3), card("Trick", 1, { held: true }), card("Forest", 0, { land: true }), card("Boss", 4, { commander: true }),
    asks("Big", { asks: { if: { kind: "control", need: 1, nouns: ["creature"], minPower: 4, text: "you control a creature with power 4 or greater" } } }), asks("Lands", { asks: { if: { kind: "control", need: 2, nouns: ["land"], text: "you control two or more lands" } } }),
    asks("Leads", { asks: { if: { kind: "commander", text: "you control your commander" } } }), asks("Noncreature", { asks: { if: { kind: "cast", need: 1, subject: { control: "you", type: ["artifact", "instant"], notType: ["creature"] }, text: "you've cast a noncreature spell this turn" } } })];
  /** What is printed on them: Bear a 2/2, Giant a 4/4, Trick an instant, Relic an artifact creature. */
  const print = new Map([["Bear", "2"], ["Giant", "4"]].map(([n, power]) => [n!, printOf({ card: { ...blank(3, n).card, power } } as DeckCard)] as const).concat([["Forest", printOf(forest)], ["Trick", printOf(blank(1, "Trick", "Instant"))], ["Relic", printOf(blank(1, "Relic", "Artifact Creature — Golem"))], ["Boss", printOf(blank(4, "Boss", "Legendary Creature — Bear"))]]));
  type W = ReturnType<typeof makeWatch>;
  const ev = (kind: Told["kind"], event: number, name = "", clause?: string, batch?: number) => (w: W): void => w.clause({ trial: 0, turn: 3, kind, event, card: name, hand: 0, life: 40, lib: 50, gy: 0, ...(clause === undefined ? {} : { clause }), ...(batch === undefined ? {} : { batch }) });
  const emit = (event: number, name = "") => ev("emit", event, name), turn = ev("turn", 0), fire = (n: string, batch?: number) => ev("fire", 3, "Bear", `${n}#1`, batch), end = (n: string, how = 0) => ev("resolve-end", how, n, `${n}#1`), step = (n: string) => ev("step", 0, "draw", `${n}#1`), pay = (n: string, plan = "", made = 1) => ev("pay", made, plan, `${n}#1`), out = (n: string) => ev("discard", 0, n);
  const mana = (n: number) => (w: W): void => w.spend({ trial: 0, turn: 3, mana: n }), use = (w: W): void => w.act({ trial: 0, turn: 3, card: "Used", clause: 2, cls: "draw" });
  const watched = (...told: ((w: W) => void)[]): W => { const w = makeWatch(read, { held: new Set(["Trick"]), many: new Set(["Twice"]), print }, () => ["header"]); for (const x of told) x(w); w.end(); return w; };
  const faults = (...told: ((w: W) => void)[]): Partial<Record<Fault, number>> => { const w = watched(...told); return Object.fromEntries(Object.entries(w.faults).filter(([, f]) => f.n > 0).map(([k, f]) => [k, f.n])); };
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
    // The planned one, with another as large cast in its place. Of a name the deck holds twice, with the hand not known, it can not be said.
    expect(faults(turn, ...give("Bear", "Bear"), mana(3), emit(E.cast, "Trick"))).toEqual({ spare: 1 });
    const twice = watched(turn, ...give("Twice", "Twice"), mana(3), emit(E.cast, "Bear"));
    expect([twice.faults.spare.n, twice.checked.spare]).toEqual([0, { judged: 0, unknown: 1 }]);
  });
  describe("the card given up is the one the rule names (extra land first), by the watch's own hand", () => {
    const seven = (...names: string[]) => (w: W): void => { for (const n of [...names, ...Array.from({ length: 7 - names.length }, () => "Relic")]) w.sight({ trial: 0, turn: 0, how: "seven", card: n }); };
    const begins = (hand: number) => (w: W): void => w.clause({ trial: 0, turn: 3, kind: "turn", event: 0, card: "", hand, life: 40, lib: 50, gy: 0 });
    const give = (n: string, plan = "") => [out(n), emit(E.discard, n), pay("Gives", plan), step("Gives"), end("Gives")], drop = emit(E.land, "Forest"), F = "Forest";
    /** Seven cards and the turn's land played: the hand given up from is what is left. */
    const gives = (hand: string[], n: string, ...then: ((w: W) => void)[]) => [seven(F, ...hand), begins(7), drop, ...give(n), ...then];
    const spare = (...told: ((w: W) => void)[]): unknown => { const w = watched(...told); return [w.faults.spare.n, w.checked.spare]; };
    test("a land while another stays, and not the last one", () => {
      expect(spare(...gives([F, F, "Bear"], F))).toEqual([0, { judged: 1, unknown: 0 }]);
      expect(spare(...gives([F, F, "Bear"], "Bear"))).toEqual([1, { judged: 1, unknown: 0 }]);
      expect(spare(...gives([F, "Bear"], "Bear"))).toEqual([0, { judged: 1, unknown: 0 }]);
      expect(spare(...gives([F, "Bear"], F))).toEqual([1, { judged: 1, unknown: 0 }]);
    });
    test("of a planned name the hand holds twice, one is spare, whatever a card drawn makes of the turn; the only one, or one of two that are both planned, is not", () => {
      // The one kept is planned; a Forest is drawn and played, and the commander is cast in its place.
      expect(spare(seven(F, "Twice", "Twice"), begins(7), drop, ...give("Twice", "Twice"), emit(E.draw, F), drop, mana(4), emit(E.cast, "Boss"))).toEqual([0, { judged: 1, unknown: 0 }]);
      expect(spare(seven(F, "Twice", "Bear"), begins(7), drop, ...give("Twice", "Twice"), mana(3), emit(E.cast, "Bear"))).toEqual([1, expect.anything()]);
      expect(spare(seven(F, "Twice", "Twice"), begins(7), drop, ...give("Twice", "Twice | Twice"), mana(3), emit(E.cast, "Twice"), mana(3), emit(E.cast, "Bear"))).toEqual([1, expect.anything()]);
    });
    test("lands are not spare while one more may be played: then a card is right, and one that is played proves it", () => {
      expect(spare(seven(F, F, "Bear"), begins(7), ...give("Bear"))).toEqual([0, { judged: 1, unknown: 0 }]);
      expect(spare(...gives([F, F, "Bear"], "Bear", drop))).toEqual([0, { judged: 1, unknown: 0 }]);
    });
    test("the dearest nonland: a dearer one that no mana of ours could cast should have gone; one that could be cast, or is planned, leaves it open or right", () => {
      expect(spare(...gives(["Bear", "Big"], "Big"))).toEqual([1, { judged: 1, unknown: 0 }]);
      expect(spare(seven(F, "Bear", "Big"), begins(7), drop, ...give("Big", "Bear"), mana(3), emit(E.cast, "Bear"))).toEqual([0, { judged: 1, unknown: 0 }]);
      expect(spare(seven(F, "Bear", "Big"), ...[1, 2, 3].map(() => emit(E.enters, F)), begins(7), drop, ...give("Big"))).toEqual([0, { judged: 0, unknown: 1 }]);
      // Three lands, one mana of them spent: two are left for a card of three.
      expect(spare(seven(F, "Bear", "Big"), ...[1, 2, 3].map(() => emit(E.enters, F)), begins(7), drop, mana(1), emit(E.cast, "Relic"), ...give("Big"))).toEqual([1, { judged: 1, unknown: 0 }]);
    });
    test("a hand that is not the one the engine counts, or a card we did not know of, is not judged", () => {
      expect(spare(seven(F, F, "Bear"), begins(6), drop, ...give("Bear"))).toEqual([0, { judged: 0, unknown: 1 }]);
      expect(spare(...gives([F, F], "Bear"))).toEqual([0, { judged: 0, unknown: 1 }]);
    });
    test("the hand is the last seven looked at, with what is drawn and found and without what is cast", () => {
      const found = (w: W): void => w.sight({ trial: 0, turn: 3, how: "found-hand", card: F });
      expect(spare(seven(F, F, F, F), seven(F, "Bear"), begins(7), drop, ...give("Bear"))).toEqual([0, { judged: 1, unknown: 0 }]);
      expect(spare(seven(F, "Bear"), begins(7), drop, found, emit(E.draw, F), ...give("Bear"))).toEqual([1, { judged: 1, unknown: 0 }]);
    });
  });
  test("the mana a card may give is never told too low: a number of symbols or a word, and no end to it where the text counts or repeats", () => {
    const of = (oracleText: string, typeLine = "Artifact"): number => printOf({ card: { ...blank(1, "x", typeLine).card, oracleText } } as DeckCard).mana;
    expect([of("Flying"), of("({T}: Add {B} or {R}.)", "Land"), of("{T}: Add {C}{C}."), of("Add three mana of any one color."), of("", "Land"), of("{T}: Add {G} for each creature you control."), of("Whenever you cast a spell, add {R}."), of("Untap target land.")]).toEqual([0, 1, 2, 3, 1, Infinity, Infinity, Infinity]);
  });
  test("a condition is held to our own board and casts, with the types and powers printed, as it triggers and as it resolves", () => {
    const enters = (n: string) => emit(E.enters, n), leaves = (n: string) => emit(E.leaves, n);
    expect(faults(enters("Giant"), turn, fire("Big"), end("Big"))).toEqual({});
    expect(faults(enters("Bear"), turn, fire("Big"))).toEqual({ condition: 1 });
    // It died with the trigger waiting: it does nothing, and a clause that does is a fault.
    expect(faults(enters("Giant"), turn, fire("Big"), leaves("Giant"), end("Big", 1))).toEqual({});
    expect(faults(enters("Giant"), turn, fire("Big"), leaves("Giant"), end("Big"))).toEqual({ condition: 1 });
    expect(faults(enters("Forest"), enters("Forest"), turn, fire("Lands"))).toEqual({});
    expect(faults(enters("Forest"), enters("Bear"), turn, fire("Lands"))).toEqual({ condition: 1 });
    expect(faults(enters("Boss"), turn, fire("Leads"))).toEqual({});
    expect(faults(turn, fire("Leads"))).toEqual({ condition: 1 });
    expect(faults(turn, emit(E.cast, "Trick"), fire("Noncreature"))).toEqual({});
    expect(faults(turn, emit(E.cast, "Relic"), fire("Noncreature"))).toEqual({ condition: 1 });
    expect(faults(turn, emit(E.cast, "Trick"), turn, fire("Noncreature"))).toEqual({ condition: 1 });
  });
  test("a creature with counters, whose number is not told, leaves a condition of power not judged, and is judged again when it has left", () => {
    const grown = [emit(E.enters, "Bear"), emit(E.counter, "Bear"), turn, fire("Big")];
    expect([faults(...grown), watched(...grown).checked.condition]).toEqual([{}, { judged: 0, unknown: 1 }]);
    expect(faults(...grown, emit(E.leaves, "Bear"), emit(E.enters, "Bear"), fire("Big"))).toEqual({ condition: 1 });
  });
  test("the payments are counted by whether a planned spell could be judged", () => {
    const once = (plan: string) => [mana(2), pay("Pays", plan), step("Pays"), end("Pays")];
    const w = watched(turn, ...once(""), turn, ...once("Bear"), emit(E.draw, "Trick"), turn, ...once("Bear"), mana(3), emit(E.cast, "Bear"), turn);
    expect([w.checked.planned, w.made]).toEqual([{ nothing: 1, exempt: 1, judged: 1 }, 3]);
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
});

/** Made-up rows: `games` differences of a figure, [mean, spread], in a group. */
type Made = Partial<Record<Group, Partial<Record<Measure, readonly [number, number]>>>>;
const madeUp = (deck: string, kinds: Kind[][], made: Made, plays: readonly Play[] = ["greedy", "hold-up"], games = 400): TriggersDeck => {
  const sums = (d: number, spread: number): Sums => { const s = noSums(); for (let i = 0; i < games; i++) addTo(s, 10, 10 + d + (i % 2 === 0 ? spread : -spread)); return s; };
  const rows = (["greedy", "hold-up"] as const).map((play): TriggersRow => ({ deck, play, games, moved: games, counterOnly: 0, reasons: { ...noReasons(), "it triggered": games }, unexplained: 0, firstUnexplained: [], identical: false,
    figures: Object.fromEntries((["pooled", "moved"] as const).map((g) => [g, Object.fromEntries(MEASURES.map((m) => { const [d, spread] = (plays.includes(play) ? made[g]?.[m] : undefined) ?? [0, 1]; return [m, sums(d, spread)]; })) as Record<Measure, Sums>])) }));
  return { deck, seed: 1, touched: kinds.map((k, i) => ({ name: `card ${i}`, kinds: k, clauses: [] })), commanders: [], rows, did: [], faults: runOf(plain).faults, checked: noChecked(), ms: 0 };
};
describe("the rules, on made-up rows", () => {
  const T8: Measure = "cards seen by T8", cast: Measure = "spells cast by T10", hand: Measure = "hand at T8", PAID: Kind[][] = [["paid"]];
  const gates = (...decks: TriggersDeck[]): boolean[] => rulesGates(decks).map((g) => g.pass);
  test("the three rules are R4, R5a and R5b, and hold where nothing falls", () => {
    expect(rulesGates([madeUp("a", PAID, {})]).map((g) => [g.rule.split(" ")[0], g.pass])).toEqual([["R4", true], ["R5a", true], ["R5b", true]]);
  });
  test("R4: cards seen by T8 within the moved games, in either play", () => {
    for (const p of ["greedy", "hold-up"] as const) expect(gates(madeUp("a", PAID, { moved: { [T8]: [-0.5, 1] } }, [p]))).toEqual([false, true, true]);
    expect(gates(madeUp("a", PAID, { moved: { [T8]: [-0.05, 1] } }))).toEqual([true, true, true]);
    // The same fall over all games, and not within the moved ones, is not what it asks.
    expect(gates(madeUp("a", PAID, { pooled: { [T8]: [-0.5, 1] } }))).toEqual([true, true, true]);
  });
  test("R5a: spells cast over ALL games of the decks with a paid card, and of no other", () => {
    expect(gates(madeUp("a", PAID, { pooled: { [cast]: [-0.5, 1] } }))).toEqual([true, false, true]);
    expect(gates(madeUp("a", [["header"], ["paid", "limit"]], { pooled: { [cast]: [-0.5, 1] } }))).toEqual([true, false, true]);
    expect(gates(madeUp("a", PAID, { moved: { [cast]: [-0.5, 1] } }))).toEqual([true, true, true]);
    expect(gates(madeUp("a", PAID, {}), madeUp("b", [["header"]], { pooled: { [cast]: [-0.5, 1] } }))).toEqual([true, true, true]);
  });
  test("R5b: a fall of the hand is accepted only with a rise of the cards seen beyond two standard errors", () => {
    const of = (h: number, c: number): boolean => rulesGates([madeUp("a", PAID, { moved: { [hand]: [h, 1], [T8]: [c, 1] } })])[2]!.pass;
    // One deck of 400 games: a standard error of 0.05.
    expect([of(-0.5, 0.5), of(-0.5, 0.05), of(-0.5, 0), of(-0.05, 0), of(0.5, -0.05)]).toEqual([true, false, false, true, true]);
  });
  test("R5b is asked of each play by itself: a rise in one does not cover a fall in the other", () => {
    const g = madeUp("a", PAID, { moved: { [hand]: [-0.5, 1] } }, ["greedy"]), h = madeUp("a", PAID, { moved: { [T8]: [0.5, 1] } }, ["hold-up"]);
    expect(gates({ ...g, rows: [g.rows[0]!, h.rows[1]!] })).toEqual([true, true, false]);
  });
  test("the smaller standard error decides a fall and the larger one a rise; with fewer than two decks, the plain one", () => {
    // Two decks that say the same, each game far from it: plain 0.35, by deck 0. The fall of 0.1 counts.
    const same = (m: Measure, d: number): TriggersDeck[] => ["a", "b"].map((n) => madeUp(n, PAID, { moved: { [m]: [d, 10] } }));
    expect(gates(...same(T8, -0.1))[0]).toBe(false);
    expect(gates(same(T8, -0.1)[0]!)[0]).toBe(true);
    // Two decks far apart, each game close: plain about 0.035, by deck 1. The fall of the mean counts by the plain one, and a rise as large is none by the larger.
    const apart = (h: number, c: number): boolean => rulesGates([madeUp("a", PAID, { moved: { [hand]: [h - 1, 0.1], [T8]: [c + 1, 0.1] } }), madeUp("b", PAID, { moved: { [hand]: [h + 1, 0.1], [T8]: [c - 1, 0.1] } })])[2]!.pass;
    expect([apart(-0.5, 0.5), apart(-0.5, 2.5)]).toEqual([false, true]);
  });
  test("a rule with no game to ask it of fails", () => {
    const d = madeUp("a", [["header"]], {});
    expect(gates(d)).toEqual([true, false, true]);
    expect(gates({ ...d, rows: [] })).toEqual([false, false, false]);
  });
  test("the decks whose touched cards are all paid ones: a card of two kinds, or one of another, puts a deck out", () => {
    expect([madeUp("a", PAID, {}), madeUp("b", [["paid"], ["paid"]], {}), madeUp("c", [["paid", "limit"]], {}), madeUp("d", [["paid"], ["header"]], {}), madeUp("e", [], {})].filter(paidOnly).map((d) => d.deck)).toEqual(["a", "b"]);
  });
  test("the ten decks that move a figure most each way, largest first, and none that does not move it", () => {
    const decks = Array.from({ length: 30 }, (_, i) => madeUp(`d${i}`, PAID, { pooled: { [T8]: [(i - 15) / 10, 1] } })), m = mostMoved(decks, "greedy", T8);
    expect([m.up.length, m.down.length, MOST]).toEqual([10, 10, 10]);
    expect([m.up[0]!.deck, m.up[9]!.deck, m.down[0]!.deck, m.down[9]!.deck]).toEqual(["d29", "d20", "d0", "d9"]);
    expect(mostMoved(decks.slice(14, 17), "greedy", T8)).toMatchObject({ up: [{ deck: "d16" }], down: [{ deck: "d14" }] });
  });
});

describe("how many games moved is not told", () => {
  const rows = (games: number, counts: number[], unexplained = 0): TriggersDeck[] => { const d = madeUp("a", [["paid"]], {}); return [{ ...d, rows: d.rows.map((r) => ({ ...r, games, moved: counts.reduce((a, b) => a + b, 0) + unexplained, unexplained, reasons: Object.fromEntries(REASONS.map((k, i) => [k, counts[i] ?? 0])) as Record<Reason, number> })) }]; };
  const shares = (games: number, counts: number[], unexplained = 0, registered = true): unknown => attribution(rows(games, counts, unexplained), registered)[0]!.shares;
  test("the shares are whole percents of the explained games, in the JSON and in the tables", () => {
    expect(shares(27_700, [4_111, 545, 233])).toEqual({ "it triggered": 84, "it was in play": 11, "it was in hand": 5, "it was in the command zone": 0, "a tutor's choice": 0 });
    const d = rows(27_700, [4_111, 545, 233]);
    expect(dryMarkdown(d, false, true).join("\n")).toContain("| greedy | 84% | 11% | 5% | 0% | 0% | 0 |");
    expect(JSON.stringify(dryData(d, false, true))).not.toMatch(/\d\.\d{3}/);
    // Taken of all moved games, the shares beside an exact count of unexplained ones would give the number.
    expect(shares(27_700, [500, 0, 0], 500)).toMatchObject({ "it triggered": 100 });
  });
  test("only the registered run writes them, and never with fewer than 200 moved games to round", () => {
    expect(SHARES_MOVED).toBe(200);
    expect([shares(554_000, [4_111, 545, 233], 0, false), shares(554_000, [150, 30, 19]), shares(554_000, [150, 30, 20])]).toEqual([undefined, undefined, expect.anything()]);
  });
  test("a run that is not the registered one says so and shows no share, however many games it plays or decks it is padded with", () => {
    const padded = [...rows(554_000, [4_111, 545, 233]), ...Array<TriggersDeck>(276).fill(madeUp("b", [], {}))];
    for (const trials of [1_999, 2_001, 200_000]) {
      const r = reportOf({ decks: padded, trials, dry: true, full: true, registered: false, rules: undefined, commit: "x", derive: 1 }), md = r.markdown.join("\n");
      expect(md).toMatch(/No shares: they are written only for the registered run \(277 decks, no --only or --skip, 2000 games an arm\)/);
      expect(md).toContain("| greedy | - | - | - | - | - | 0 |");
      expect(JSON.stringify(r.json)).not.toContain("shares");
    }
    expect(reportOf({ decks: padded, trials: 2_000, dry: true, full: true, registered: true, rules: undefined, commit: "x", derive: 1 }).markdown.join("\n")).not.toMatch(/No shares/);
  });
  test("the count can not be got back: nearly every number of moved games the run could have gives the same shares", () => {
    for (const counts of [[4_111, 545, 233], [150, 30, 20], [201, 0, 0], [101, 100, 0], [97, 41, 37, 17, 13], [8_000, 7_000, 6_000, 5_000, 1_700]]) {
      const told = Object.values(shares(27_700, counts) as Record<string, number>);
      let fit = 0;
      for (let n = SHARES_MOVED; n <= 27_700; n++) {
        // Whole counts k with round(100 k / n) = p for each share, that can add up to n.
        const lo = told.map((p) => Math.max(0, Math.ceil(((p - 0.5) * n) / 100))), hi = told.map((p) => Math.ceil(((p + 0.5) * n) / 100) - 1);
        if (lo.every((x, i) => x <= hi[i]!) && lo.reduce((a, b) => a + b, 0) <= n && hi.reduce((a, b) => a + b, 0) >= n) fit++;
      }
      expect(fit / (27_700 - SHARES_MOVED + 1), counts.join()).toBeGreaterThan(0.98);
    }
  });
});

describe("nothing is measured without the rules", () => {
  const frozen = "f".repeat(64);
  const of = (decks: TriggersDeck[], over: object = {}, f: string = frozen): ReturnType<typeof reportOf> => reportOf({ decks, trials: 400, dry: false, full: false, registered: false, rules: frozen, commit: "abc1234", derive: 641, ...over }, f);
  const good = [madeUp("a", [["paid"]], {}), madeUp("b", [["header"]], {})], HAS = /cards seen by T8|spells cast by T10|Games moved|"figures"|"rows"|"moved":|"measured"/;
  test("the rules frozen are those the owner approved on 2026-12-24, and no others open the comparison", () => {
    expect(RULES_SHA).toBe("39fa3c0e5e1a0b8e65844a5caa9d3bc7a3671ccffcd79efdb3286e2fe4e0f29b");
    expect(refusal(false, undefined, [])).toMatch(/no --prereg/);
    expect(refusal(false, frozen, [])).toMatch(/the rules given have sha256 f/);
    expect(refusal(false, RULES_SHA, ["--only a"])).toMatch(/registered run .*--only a/);
    expect(refusal(true, undefined, ["--trials 100"])).toBeUndefined();
    expect(refusal(true, RULES_SHA, [])).toMatch(/takes no --prereg/);
  });
  test("every check R1 to R3 names withholds the figures, and R4 to R5b are asked of them", () => {
    // R1; R3 in the order of the file, with the condition of its first clarification.
    for (const k of ["same", "limit", "unpaid", "planned", "spare", "bound", "check", "product", "outside", "condition"] as const) {
      const d = structuredClone(good);
      d[0]!.faults[k] = { n: 1, first: ["x"] };
      expect([of(d).pass, (of(d).json as { withheld?: string }).withheld], k).toEqual([false, none(k)]);
    }
    expect(Object.keys(FAULTS).length).toBe(10);
    expect((of(good, { full: true }).json as { withheld?: string }).withheld).toBe("every kind of touched card is in some deck");
    expect((of(good).json as { measured: { rule: string }[] }).measured.map((g) => g.rule.split(" ")[0])).toEqual(["R4", "R5a", "R5b"]);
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
    expect(measuresMarkdown(r, rulesGates(r), frozen, frozen).join("\n")).toMatch(/\| greedy \| moved \| cards seen by T8 \|/);
  });
  test("a dry run works no figure out, and writes none, nor how many games moved", () => {
    const r = [runOf(mixed)], text = `${dryMarkdown(r, false, false).join("\n")}\n${JSON.stringify(dryData(r, false, false))}`;
    expect(r[0]!.rows.every((x) => x.figures === undefined)).toBe(true);
    expect(figuresOf(r)).toEqual([]);
    for (const m of MEASURES) expect(text).not.toContain(m);
    expect(text).not.toMatch(/"moved":|"figures":|"rows":|"games":/);
    expect(text).toContain("Mentor of the Meek");
    expect(touchedList(r).map((t) => t.name).sort()).toEqual(["Alphinaud Leveilleur", "Hazoret's Monument", "Mentor of the Meek", "Welcoming Vampire"]);
  });
  test("a sound run writes the rules, the figures, the commit, the DERIVE version, and that PASS is not the whole verdict", () => {
    const r = of(good), md = r.markdown.join("\n");
    expect([r.pass, HAS.test(md), HAS.test(JSON.stringify(r.json))]).toEqual([true, true, true]);
    expect(md).toContain("commit abc1234, DERIVE 641");
    expect(r.json).toMatchObject({ commit: "abc1234", derive: 641, rules: frozen });
    for (const x of [/R6 .*other tools?/, /R7/, /not the whole verdict/, /R5a again, over the 1 decks whose touched cards are all paid ones/, /move it most/, /falls by definition/]) expect(md).toMatch(x);
  });
  test("a rule that fails fails the run, with the figures written", () => {
    const r = of([madeUp("a", [["paid"]], { moved: { "cards seen by T8": [-0.5, 1] } })]);
    expect([r.pass, HAS.test(r.markdown.join("\n"))]).toEqual([false, true]);
  });
  test("a fault, or one unexplained game: no figure is written anywhere, it is said why, and the run fails", () => {
    const fault = structuredClone(good), un = structuredClone(good);
    fault[0]!.faults.limit = { n: 1, first: ["greedy game 3 T4 X#1: triggered 2 times in the turn"] };
    un[1]!.rows[1]!.unexplained = 1;
    for (const [d, why] of [[fault, /a limit broken/], [un, /every moved game is explained/]] as const) {
      const r = of(d), md = r.markdown.join("\n");
      expect(r.pass).toBe(false);
      expect([HAS.test(md), HAS.test(JSON.stringify(r.json))]).toEqual([false, false]);
      expect(md).toMatch(/NO FIGURE WAS WRITTEN/);
      expect((r.json as { withheld: string }).withheld).toMatch(why);
    }
  });
  test("a dry report holds no figure though the rows do, and without the rules a report of figures throws", () => {
    const r = of(good, { dry: true, rules: undefined });
    expect([r.pass, HAS.test(r.markdown.join("\n")), HAS.test(JSON.stringify(r.json))]).toEqual([true, false, false]);
    expect(() => of(good, { rules: undefined })).toThrow(/without the frozen rules/);
    expect(() => reportOf({ decks: good, trials: 400, dry: false, full: false, registered: false, rules: frozen, commit: "x", derive: 1 })).toThrow(/without the frozen rules/);
  });
  test("what is checked and what is not is said beside the faults", () => {
    const d = structuredClone(good);
    d[0]!.checked = { planned: { nothing: 5, exempt: 2, judged: 3 }, condition: { judged: 7, unknown: 1 }, spare: { judged: 4, unknown: 2 } };
    const md = of(d, { dry: true, rules: undefined }).markdown.join("\n");
    expect(md).toContain("0 (payments made 10: nothing planned 5, not judged 2, judged 3)");
    expect(md).toContain("0 (times asked 8: judged 7, not judged 1)");
    expect(md).toContain("0 (cards given up 6: judged 4, not judged 2)");
    expect(md).toMatch(/Headers and filters have no check of their own/);
  });
  test("over every deck a kind no deck holds fails: its reader is broken", () => {
    const r = [runOf(OF_KIND["header"]!.d)];
    expect(soundness(r, true).at(-1)).toMatchObject({ pass: false, detail: expect.stringContaining("NO CARD READ as paid, filter, step or Nth, condition, limit, batch") as string });
  });
});
