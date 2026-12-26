/** `sim-engine-move.ts --mode amounts` (#1993): each check holds on decks played here and fails on a fault planted for it, and nothing is measured without the rules and the port check. The cards are the engine's own fixtures (real rows) among blanks; no decklist is read. */
import { readFileSync } from "node:fs";
import { describe, expect, test, vi } from "vitest";
import type { AfterPlay, CardReading, ClauseReading, RawGame } from "@edh-seer/matcher/sim-engine-legacy";
import type { DeckCard } from "@edh-seer/matcher/types";
import { portDeck, type PortDeck } from "./sim-engine-port-core.js";
import { addTo, ASKS, attribution, changeOf, drawDeck, dryData, dryMarkdown, expectedLines, FAULTS, figuresOf, heldDeck, kindsOf, KINDS, landDeck, measuresMarkdown, MEASURES, MOST, mostMoved, noAllowed, noAsked, noKept, dryProblem, FLOOR_CARDS, KEPT, noFaults, noReasons, noSums, PORT_MAIN, portProblem, REASONS, refusal, REGISTERED, reportOf, RULES_SHA, rulesGates, SHARES_MOVED, shortOf, soundness, touchedList, touchedOf, type AmountsDeck, type AmountsRow, type Ask, type Fault, type Group, type Kind, type Measure, type Play, type Reason, type Sums } from "./sim-engine-move-amounts-core.js";
import { amountsRun, declaresUnread, figuresAt, isTutor, leftInHand, landSearch, makeWatch, playArm, printOf, punishes, readAsStored, shownAs, tutorMovers, type Planted, type Print } from "./sim-engine-move-amounts-run.js";

vi.setConfig({ testTimeout: 60_000 });
const file = (n: string): Record<string, DeckCard> => JSON.parse(readFileSync(new URL(`../../matcher/src/sim/engine/__fixtures__/${n}-cards.json`, import.meta.url), "utf8")) as Record<string, DeckCard>;
const cards = { ...file("clause-run"), ...file("clause-library-top"), ...file("extra-cost"), ...file("counted"), ...file("board-count"), ...file("wheel"), ...file("x-paid"), ...file("land-search") };
const basic = (name: string, c: string): DeckCard => ({ card: { name, typeLine: `Basic Land — ${name}`, oracleText: `({T}: Add {${c}}.)`, keywords: [], colors: [], colorIdentity: [c], producedMana: [c], manaValue: 0, manaCost: "", layout: "normal" }, tags: null }) as unknown as DeckCard;
const blank = (mv: number, name = `Vanilla ${mv}`, typeLine = "Creature — Bear", power = mv): DeckCard => ({ card: { name, typeLine, oracleText: "", keywords: [], colors: [], colorIdentity: [], manaValue: mv, manaCost: `{${mv}}`, power: String(power), toughness: "1", layout: "normal" }, tags: null }) as unknown as DeckCard;
/** The card at two mana of any colour ({X}{1} where it has an X), so any land casts it; a land as it is. */
const cheap = (n: string): DeckCard => { const d = cards[n]!; if (d === undefined) throw new Error(n); return /\bLand\b/.test(d.card.typeLine ?? "") ? d : ({ ...d, card: { ...d.card, manaCost: (d.card.manaCost ?? "").includes("{X}") ? "{X}{1}" : "{2}", manaValue: (d.card.manaCost ?? "").includes("{X}") ? 1 : 2 } }) as DeckCard; };
const ghastly = (JSON.parse(readFileSync(new URL("../../matcher/src/fixtures/goldfish-cards.json", import.meta.url), "utf8")) as DeckCard[]).find((d) => d.card.name === "Crypt Ghast")!;
const chief = blank(4, "Chief", "Legendary Creature — Bear");
const LANDS = [basic("Island", "U"), basic("Swamp", "B"), basic("Forest", "G")];
/** Sixty cards: six of each name, blanks, 26 lands. */
const deck = (id: string, names: string[], more: DeckCard[] = [], boss = chief): PortDeck => {
  const own = [...names.flatMap((n) => Array.from({ length: 6 }, () => cheap(n))), ...more];
  return portDeck({ id, commanders: [boss], library: [...own, ...Array.from({ length: 34 - own.length }, (_, i) => blank(1 + (i % 5))), ...Array.from({ length: 26 }, (_, i) => LANDS[i % 3]!)] });
};
const GAMES = 40;
const NOBODY = { print: (n: string) => (n === "C" ? printOf(blank(1, n, "Instant")) : undefined), held: new Set(["C"]), few: () => undefined };
const runOf = (d: PortDeck, f: Planted = {}, measure = false): AmountsDeck => ({ deck: d.id, ...amountsRun(d, GAMES, measure, f) });
const failing = (r: AmountsDeck): string[] => soundness([r], false).filter((g) => !g.pass).map((g) => g.rule);
const EXPLAINED = "R2 every moved game is explained", none = (k: Fault): string => `${k === "same" ? "R1" : k === "product" || k === "casts" ? "the instrument" : "R3"} none: ${FAULTS[k]}`;
/** Decks whose touched cards are of these kinds alone. */
const OF_KIND: Record<Kind, PortDeck> = {
  who: deck("who", ["Sign in Blood", "Temple Bell"]), lands: deck("lands", ["Circuitous Route", "Myriad Landscape"]), opponents: deck("opponents", ["Syphon Mind"]), hand: deck("hand", ["Vislor Turlough"]), wheel: deck("wheel", ["Windfall"]),
  greatest: deck("greatest", ["Rishkar's Expertise", "Champion of Wits"]), X: deck("X", ["Stroke of Genius"]),
  // A search for three (synthetic: the Route's own row with three in place of two), whose clause runs in both arms once it needs no `counted` reading.
  search: deck("search", [], Array.from({ length: 6 }, () => threeLands())),
};
function threeLands(): DeckCard {
  const d = structuredClone(cheap("Circuitous Route")) as unknown as { card: { name: string; oracleText: string }; tags: { units: { counted?: { steps: unknown[] }; steps: unknown[]; read: unknown }[] } };
  d.card.name = "Three Lands"; d.card.oracleText = "Search your library for up to three basic land cards, put them onto the battlefield tapped, then shuffle.";
  const u = d.tags.units.find((x) => x.counted !== undefined)!, steps = structuredClone(u.counted!.steps) as { op: string; amount?: object; object?: object }[];
  steps.find((s) => s.op === "search")!.amount = { fixed: 3 };
  delete u.counted; u.steps = steps; u.read = { complete: true, unread: [] };
  return d as unknown as DeckCard;
}
const plain = deck("plain", []), mixed = deck("mixed", ["Stroke of Genius", "Windfall", "Syphon Mind", "Rishkar's Expertise"]);

describe("decks played", () => {
  test("R1: a deck without a touched card is the same, byte for byte, and every check holds", () => {
    const r = runOf(plain);
    expect([r.touched, r.rows.map((x) => [x.play, x.identical, x.moved])]).toEqual([[], [["greedy", true, 0], ["hold-up", true, 0]]]);
    expect(failing(r)).toEqual([]);
  });
  for (const k of KINDS) test(`${k}: the cards are read, run, and every check holds`, () => {
    const r = runOf(OF_KIND[k]);
    expect(KINDS.filter((x) => r.touched.some((t) => t.kinds.includes(x)))).toEqual([k]);
    expect(r.did.reduce((n, x) => n + x.runs, 0)).toBeGreaterThan(10);
    expect(failing(r)).toEqual([]);
    // Only a library with hardly more lands than are looked for is what the option repairs.
    if (k !== "search") expect(r.rows.every((x) => x.moved > 5 && !x.identical)).toBe(true);
  });
  test("search: a deck with no newly started card moves where the library holds hardly more lands than are looked for, and is explained", () => {
    const few = portDeck({ id: "few", commanders: [chief], library: [...Array.from({ length: 8 }, () => threeLands()), ...Array.from({ length: 12 }, () => ({ ...basic("Grove", "G"), card: { ...basic("Grove", "G").card, name: "Grove", typeLine: "Land — Forest" } }) as DeckCard), ...Array.from({ length: 5 }, () => LANDS[2]!), ...Array.from({ length: 15 }, (_, i) => blank(1 + (i % 3)))] });
    const r = runOf(few);
    expect(r.touched.map((t) => [t.name, t.kinds, t.clauses[0]!.why])).toEqual([["Three Lands", ["search"], "runs in both arms, and what its search finds is repaired"]]);
    expect([r.rows[0]!.moved > 0, failing(r)]).toEqual([true, []]);
    // Not read, the same deck is one without a touched card that moved: R1 and R2 fail.
    expect(failing(runOf(few, { blind: "search" }))).toEqual([none("same"), EXPLAINED]);
  });
  for (const k of KINDS.filter((x) => x !== "search")) test(`${k}: with that kind not read, the deck is one without a touched card that moved, its cards are outside and its games unexplained`, () => {
    const r = runOf(OF_KIND[k], { blind: k });
    expect(r.touched).toEqual([]);
    expect(failing(r)).toEqual([none("outside"), none("same"), EXPLAINED]);
    expect(r.rows[0]!.firstUnexplained[0]).toMatchObject({ deck: k, play: "greedy", seed: r.seed });
  });
  test("R2: what explains a game is seen: with no touched card taken as seen, none is explained", () => {
    const r = runOf(OF_KIND.who, { unseen: true });
    expect(failing(r)).toEqual([EXPLAINED]);
    expect(r.rows.every((x) => x.unexplained === x.moved)).toBe(true);
  });
  test("a deck of tutors is explained, some of it by a tutor's choice alone; with no card read as moving a choice, those games are not", () => {
    // The Route ramps in one arm alone, and then ties with Farseek, which ramps in both: the tie is broken by a draw of the policy stream, and the game moves though Farseek is found. A game in which the Route itself is found is explained by the Route.
    const d = deck("tutors", ["Mystical Tutor", "Vampiric Tutor"], [cheap("Circuitous Route"), cheap("Farseek")]), r = runOf(d), by = r.rows.reduce((n, x) => n + x.reasons["a tutor's choice"], 0);
    expect([failing(r), by > 0]).toEqual([[], true]);
    const still = runOf(d, { still: true });
    expect([failing(still), still.rows.reduce((n, x) => n + x.unexplained, 0)]).toEqual([[EXPLAINED], by]);
  });
  test("a touched commander explains every game of its deck, and is named", () => {
    const r = runOf(deck("boss", [], [], { ...cheap("Seizan, Perverter of Truth"), card: { ...cheap("Seizan, Perverter of Truth").card, typeLine: "Legendary Creature — Demon Spirit" } } as DeckCard));
    expect([r.commanders, failing(r)]).toEqual([["Seizan, Perverter of Truth"], []]);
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
  test("heldUpCheck is on in every deck and arm: a tap bonus is in its sum, and a throw of it is a fault", () => {
    const held = Array.from({ length: 6 }, () => ({ ...cards["Murder"]!, card: { ...cards["Murder"]!.card, manaCost: "{5}{B}{B}", manaValue: 7 } }) as DeckCard), A = "engine: mana held up (heldUpCheck)";
    const d = portDeck({ id: "precon/Ghast", commanders: [chief], library: [...Array.from({ length: 8 }, () => ghastly), ...held, ...Array.from({ length: 6 }, () => cheap("Sign in Blood")), ...Array.from({ length: 14 }, () => blank(5)), ...Array.from({ length: 26 }, () => LANDS[1]!)] });
    const r = runOf(d);
    expect([failing(r), r.asked[A] > 0]).toEqual([[], true]);
    expect(dryMarkdown([r], false, false).join("\n")).not.toMatch(/heldUpCheck off|#2107/);
    expect(failing(runOf(d, { throws: "goldfish: Murder (cost 7) counted payable with 6 mana of untapped permanents at turn 5" }))).toEqual([none("check")]);
  });
  test("a deck that memoCheck alone plays otherwise is listed; one that is not the product's without it either is a fault", () => {
    const r = runOf(mixed, { memo: true });
    expect([failing(r), r.allowed.memo]).toEqual([[], ["greedy on", "hold-up on"]]);
    expect(dryMarkdown([r], false, false).join("\n")).toContain("- mixed greedy on");
    expect(runOf(mixed, { deaf: true }).allowed.memo).toEqual([]);
    // A measured run is played without memoCheck, and does not say that no deck is moved by it.
    const said = (dry: boolean): string => { const x = reportOf({ decks: [r], trials: 40, dry, full: false, registered: false, rules: dry ? undefined : RULES_SHA, port: undefined, commit: "x", code: "c", derive: 1 }); return `${x.markdown.join("\n")}\n${JSON.stringify(x.json)}`; };
    expect(said(true)).toMatch(/2: an arm that `memoCheck`/);
    expect(said(false)).not.toMatch(/\d+: an arm that `memoCheck`|"memo":\[/);
    expect(said(false)).toContain("in the dry report");
    expect(runOf(mixed, { memo: true }, true).allowed.memo).toEqual([]);
  });
  test("boardCheck's throw of #2090 in a measured run: that play and arm alone is played again without that check, in a list of its own, and nothing of the first try is counted", () => {
    const plain = runOf(mixed, {}, true), B = "engine: board counted from scratch (boardCheck)";
    for (const at of ["greedy off", "greedy on", "hold-up on"] as const) {
      const r = runOf(mixed, { oneOrder: at }, true);
      expect([failing(r), r.allowed.board, r.allowed.memo], at).toEqual([[], [`${at}: legacy: a set whose permanents turn no gate is answered false at T4 and the orders say otherwise`], []]);
      expect([r.rows, r.did, r.faults, { ...r.allowed, board: [] }], at).toEqual([plain.rows, plain.did, plain.faults, plain.allowed]);
      expect({ ...r.asked, [B]: 0 }, at).toEqual({ ...plain.asked, [B]: 0 });
      expect(r.asked[B] > 0 && r.asked[B] < plain.asked[B], at).toBe(true);
    }
    const text = dryMarkdown([runOf(mixed, { oneOrder: "greedy on" }, true)], false, false).join("\n");
    expect(text).toMatch(/1: a play and arm played again with `boardCheck` alone off[^\n]*\n\n- mixed greedy on: legacy: a set whose/);
    // A dry run has every check, and no other message is excused.
    expect(failing(runOf(mixed, { oneOrder: "greedy on" }))).toEqual([none("check")]);
    for (const x of ["legacy: a payment is not made in full", "legacy: a part of a set changes the board at T4 and the set does not", "x legacy: a set whose permanents turn no gate is answered false at T4 and the orders say otherwise", "legacy: a set whose permanents turn no gate is answered true at T4 and the orders say otherwise"]) { const r = runOf(mixed, { throws: x }, true); expect([failing(r), r.allowed.board], x).toEqual([[none("check")], []]); }
  });
  test("the engine's own checks are asked, and counted by deck", () => {
    const d = deck("asks", ["Stroke of Genius", "Windfall", "Temple Bell", "Diabolic Intent"]), a = runOf(d).asked, b = runOf(d).asked;
    for (const k of (Object.keys(ASKS) as Ask[]).filter((x) => x.startsWith("engine: "))) if (!/heldUpCheck|boardCheck|later draws|payment for a trigger/.test(k)) expect(a[k], k).toBeGreaterThan(0);
    expect(b).toEqual(a);
  });
  test("two runs of one deck are the same rows", () => {
    const strip = (r: AmountsDeck): string => JSON.stringify({ ...r, ms: 0 });
    expect(strip(runOf(mixed, {}, true))).toBe(strip(runOf(mixed, {}, true)));
  });
});

describe("spells cast, counted twice over", () => {
  test("an X spell is one cast wherever it is cast, and a commander one, in either arm: the events and the stack agree in every game", () => {
    // An X commander, an X spell cast in the main phase and, in the hold-up arm, at the end step.
    const gadwick = cheap("Gadwick, the Wizened"), held = Array.from({ length: 6 }, () => cards["Counterspell"]!), r = runOf(deck("casts", ["Stroke of Genius"], held, gadwick));
    expect([failing(r), r.asked["game with its casts counted twice over"]]).toEqual([[], 4 * GAMES]);
    expect(r.did.some((d) => d.card === "Gadwick, the Wizened" && d.runs > 0)).toBe(true);
  });
  test("a spell the stack counts twice fails, and so does one the events tell twice", () => {
    expect(failing(runOf(mixed, { puts: 2 }))).toEqual([none("casts")]);
    const a = playArm(mixed, GAMES, "greedy", "off"), casts = a.puts.reduce((x, y) => x + y, 0);
    expect(casts).toBe(Array.from({ length: GAMES }, (_, g) => figuresAt(a, g)["spells cast by T10"]).reduce((x, y) => x + y, 0));
  });
});

describe("R3, each fault planted in a real game", () => {
  const drop = (is: (e: any) => boolean, as: (e: any) => any[]) => { let done = false; return (e: any): any[] => { if (done || !is(e)) return [e]; done = true; return as(e); }; };
  const of = (names: string[], f: Planted, more: DeckCard[] = []): string[] => failing(runOf(deck("planted", names, more), f));
  test("a number: a creature the board does not show, a card drawn that is not told, a life total that is not the one lost", () => {
    // Every creature of power 4 or 5 is hidden from the count.
    expect(of(["Rishkar's Expertise"], { raw: (g: RawGame) => ({ ...g, field: g.field.filter((p) => !/Vanilla [45]|Chief/.test(p.card)) }) })).toContain(none("number"));
    expect(of(["Syphon Mind"], { clause: drop((e) => e.kind === "emit" && e.event === 7 && e.turn > 3, () => []) })).toEqual([none("number")]);
    let n = 0;
    expect(of(["Sign in Blood"], { raw: (g) => ({ ...g, life: g.life + n++ }) })).toContain(none("number"));
    // And with nothing hidden they hold.
    expect(of(["Rishkar's Expertise", "Syphon Mind", "Sign in Blood"], {})).toEqual([]);
  });
  test("a number: a -1/-1 counter lowers the power, Islands are counted, a commander's mana value is its own", () => {
    expect(of(["Rishkar's Expertise"], { raw: (g) => ({ ...g, field: g.field.map((p) => ({ ...p, counters: { "-1/-1": 1 } })) }) })).toContain(none("number"));
    expect(of(["Flow of Knowledge"], {})).toEqual([]);
    expect(of(["Flow of Knowledge"], { raw: (g) => ({ ...g, field: g.field.filter((p, i) => p.card !== "Island" || g.field.findIndex((q) => q.card === "Island") !== i) }) })).toContain(none("number"));
    expect(of(["Stinging Study"], {})).toEqual([]);
  });
  test("a number: a permanent that is no creature until our devotion is met has no power before and its whole power from then on, and a printed -1/-1 counter is taken off", () => {
    // Made-up rows with the words of Purphoros, God of the Forge and of Wickerbough Elder.
    const worded = (d: DeckCard, over: object): DeckCard => ({ ...d, card: { ...d.card, ...over } }) as DeckCard, six = (d: DeckCard): DeckCard[] => Array.from({ length: 6 }, () => d);
    const god = six(worded(blank(3, "God", "Legendary Enchantment Creature — God", 9), { manaCost: "{2}{B}", oracleText: "As long as your devotion to black is less than five, God isn't a creature." }));
    const elder = six(worded(blank(3, "Elder", "Creature — Treefolk", 8), { oracleText: "This creature enters with a -1/-1 counter on it." }));
    const field = (raw: RawGame, ...cards: string[]): RawGame => ({ ...raw, field: cards.map((card) => ({ card, land: false, counters: {} })) });
    const said = (more: DeckCard[], ...on: string[]): string => { const r = runOf(deck("worded", ["Rishkar's Expertise"], more), { raw: (g) => field(g, ...on) }); return [...r.faults.number.first, ...r.allowed.floor].find((x) => x.includes("greatest-power")) ?? ""; };
    expect(said(god, "God", "Vanilla 1")).toContain("(greatest-power of Vanilla 1) is 1");
    expect(said(god, "God", "God", "God", "God", "God", "Vanilla 1")).toContain("(greatest-power of God) is 9");
    expect(said(elder, "Elder")).toContain("(greatest-power of Elder) is 7");
  });
  test("a count the engine calls a floor may be under ours and is listed, never over; one it calls exact may be neither", () => {
    const SOFT = FLOOR_CARDS[3]!, more = [blank(9, SOFT, "Creature — Giant", 9), blank(8, "Hidden giant", "Creature — Bear", 8)], see = (names: string[], raw: (g: RawGame) => RawGame): AmountsDeck => runOf(deck("floor", names, more), { raw });
    // Ours is higher: a creature of power 9 more than the engine has.
    const under = see(["Rishkar's Expertise"], (g) => ({ ...g, field: [...g.field, { card: SOFT, land: false, counters: {} }] }));
    expect([failing(under), under.faults.number.n, under.allowed.floor.length > 10, under.allowed.floor[0]]).toEqual([[], 0, true, expect.stringMatching(/^greedy game \d+ T\d+ Rishkar's Expertise#1: draw \d, and the count \(greatest-power of Krosan Cloudscraper\) is 9$/)]);
    expect(dryMarkdown([under], false, false).join("\n")).toContain(`- floor ${under.allowed.floor.at(-1)!}`);
    // Only for the six permanents of the rules, by name: not for another, though its words say one, and not where another is under-counted beside one.
    expect(FLOOR_CARDS).toHaveLength(6);
    for (const there of [["Hidden giant"], [SOFT, "Hidden giant"]]) {
      const other = see(["Rishkar's Expertise"], (g) => ({ ...g, field: [...g.field, ...there.map((card) => ({ card, land: false, counters: {} }))] }));
      // Where the bear is on the engine's board too, the engine moves its eight, and only the giant's nine is over that.
      expect([other.allowed.floor.filter((x) => !(there.length === 2 && x.includes(": draw 8, "))), failing(other)], there.join()).toEqual([[], expect.arrayContaining([none("number")])]);
    }
    const like = runOf(deck("floor", ["Rishkar's Expertise"], [blank(9, `Like ${SOFT}`, "Creature — Giant", 9)]), { raw: (g) => ({ ...g, field: [...g.field, { card: `Like ${SOFT}`, land: false, counters: {} }] }) });
    expect([like.allowed.floor, failing(like)]).toEqual([[], expect.arrayContaining([none("number")])]);
    // Ours is lower: every creature is gone.
    const over = see(["Rishkar's Expertise"], (g) => ({ ...g, field: g.field.filter((p) => p.land) }));
    expect([over.allowed.floor, failing(over)]).toEqual([[], expect.arrayContaining([none("number")])]);
    // Islands are exact: one more and one fewer both fail.
    for (const by of [1, -1]) {
      const r = see(["Flow of Knowledge"], (g) => { const i = g.field.findIndex((p) => p.card === "Island"); return { ...g, field: by > 0 ? [...g.field, { card: "Island", land: true, counters: {} }] : g.field.filter((_, k) => k !== i) }; });
      expect([r.allowed.floor, failing(r)]).toEqual([[], expect.arrayContaining([none("number")])]);
    }
  });
  test("a floor under three is no reason to use a draw that is held for three", () => {
    // The engine moves two and we count nine.
    let skip = 0;
    const r = runOf(deck("low", ["Rishkar's Expertise"], [blank(9, "Krosan Cloudscraper", "Creature — Bear", 9)]), { raw: (g) => ({ ...g, field: [...g.field.filter((p) => p.land), { card: "Krosan Cloudscraper", land: false, counters: {} }] }), clause: (e) => (e.kind === "step" && e.card === "draw" ? ((skip = 0), [e]) : e.kind === "emit" && e.event === 7 && e.turn > 3 && ++skip > 2 ? [] : [e]) });
    expect(failing(r)).toContain(none("under"));
  });
  test("X: one mana more or less than was paid is not the X that moves", () => {
    for (const by of [1, -1]) expect(of(["Stroke of Genius"], { spend: (e) => [{ ...e, mana: e.mana + by }] })).toContain(none("x"));
    expect(of(["Sporocyst"], {})).toEqual([]);
    expect(of(["Sporocyst"], { sight: drop((e) => e.how === "found-battlefield", () => []) })).toContain(none("x"));
  });
  test("a step skipped, or run twice", () => {
    expect(of(["Sign in Blood"], { clause: drop((e) => e.kind === "step" && e.card === "lose-life", () => []) })).toEqual([none("skipped")]);
    expect(of(["Sign in Blood"], { clause: drop((e) => e.kind === "step" && e.card === "draw", (e) => [e, e]) })).toContain(none("skipped"));
  });
  test("a wheel nobody asked for, for no reason, and for a hand that holds something", () => {
    expect(of(["Windfall"], { after: () => [] })).toEqual([none("wheel")]);
    expect(of(["Windfall"], { after: (e) => { const { why: _w, ...x } = e; return [x]; } })).toEqual([none("wheel")]);
    // A punisher named with none out.
    expect(of(["Windfall"], { after: (e) => [{ ...e, why: "punisher" as const }] })).toEqual([none("wheel")]);
    expect(of(["Windfall"], { after: (e) => [{ ...e, hand: [...e.hand, { card: "Vanilla 1", now: false, pips: ["any" as const] }], next: [[{ key: "l0", mana: 1, colors: 2 }]] }] })).toEqual([none("wheel")]);
    // A wheel with a permanent that works for us out.
    const r = runOf(deck("punisher", ["Windfall", "Underworld Dreams"]));
    expect([failing(r), r.asked["wheel for a punisher"] > 5, r.asked["wheel for a bad hand"] > 5]).toEqual([[], true, true]);
  });
  test("a held draw and an X spell for less than three", () => {
    expect(of(["Rishkar's Expertise"], { raw: (g) => ({ ...g, field: g.field.map((p) => (/Vanilla|Chief/.test(p.card) ? { ...p, card: "Vanilla 2" } : p)) }) })).toContain(none("under"));
    expect(of(["Stroke of Genius"], { spend: (e) => [{ ...e, mana: Math.min(e.mana, 3) }] })).toContain(none("under"));
  });
  test("two lands that share no type, one more than is printed, one that is no basic", () => {
    const second = (card: string) => { let n = 0; return (e: Parameters<NonNullable<Planted["sight"]>>[0]) => (e.how === "found-battlefield" && ++n === 2 ? [{ ...e, card }] : [e]); };
    // Any three lands in a row name another type than the first found.
    const other = (() => { let first = ""; return (e: Parameters<NonNullable<Planted["sight"]>>[0]) => { if (e.how !== "found-battlefield") return [e]; if (first === "") { first = e.card; return [e]; } const was = first; first = ""; return [{ ...e, card: was === "Island" ? "Swamp" : "Island" }]; }; })();
    expect(of(["Myriad Landscape"], {})).toEqual([]);
    expect(of(["Myriad Landscape"], { sight: other })).toEqual([none("share")]);
    expect(of(["Circuitous Route"], { sight: drop((e) => e.how === "found-battlefield", (e) => [e, e]) })).toEqual(expect.arrayContaining([none("more")]));
    expect(of(["Circuitous Route"], { sight: second("Vanilla 1") })).toContain(none("more"));
  });
  test("a search that finds one land fewer than the library holds is a part left out", () => {
    expect(of(["Circuitous Route"], { sight: drop((e) => e.how === "found-battlefield", () => []) })).toContain(none("skipped"));
  });
  test("lands left in the library: Gates, which the reader of the clause declares unread, are listed; a basic land left there, or a clause that declares nothing, is a part skipped", () => {
    const gates = Array.from({ length: 3 }, (_, i) => blank(0, `Gate ${i}`, "Land — Gate"));
    // Two basics alone are in the deck, so many a search finds one or none; its lands are non-basic.
    const few = (names: string[], f: Planted = {}, own: DeckCard[] = []): AmountsDeck => runOf(portDeck({ id: "gates", commanders: [chief], library: [...own, ...names.flatMap((n) => Array.from({ length: 6 }, () => cheap(n))), ...gates, LANDS[0]!, LANDS[1]!, ...Array.from({ length: 26 }, () => ({ ...basic("Grove", "G"), card: { ...basic("Grove", "G").card, name: "Grove", typeLine: "Land — Forest" } }) as DeckCard), ...Array.from({ length: 23 }, (_, i) => blank(1 + (i % 5)))] }), f);
    const r = few(["Circuitous Route"]);
    expect([failing(r), r.allowed.unread.length > 5, r.allowed.unread[0]]).toEqual([[], true, expect.stringMatching(/Circuitous Route#1: [01] lands are found of the [12] it may, and [01] basic ones were there$/)]);
    // The same card with a basic land it did not find: planted, and seen among the listed ones.
    expect(failing(few(["Circuitous Route"], { sight: drop((e) => e.how === "found-battlefield", () => []) }))).toContain(none("skipped"));
    // A step left out of the same clause is not let pass either.
    expect(failing(few(["Circuitous Route"], { clause: drop((e) => e.kind === "step" && e.card === "shuffle", () => []) }))).toContain(none("skipped"));
    // Only where the stored unit says so.
    expect([["Circuitous Route", 1], ["Map the Frontier", 1], ["Myriad Landscape", 3], ["Sign in Blood", 1]].map(([n, c]) => declaresUnread(cards[n as string], c as number))).toEqual([true, true, false, false]);
    const silent = structuredClone(cheap("Circuitous Route")) as unknown as { tags: { units: { read?: { unread?: string[] } }[] } };
    for (const u of silent.tags.units) if (u.read?.unread) u.read.unread = u.read.unread.filter((x) => x !== "filter: anyOf");
    expect(declaresUnread(silent as unknown as DeckCard, 1)).toBe(false);
    // Nor of any card but the two the rules name, though its unit says the same.
    const like = structuredClone(cheap("Circuitous Route")); like.card.name = "Winding Route";
    expect(declaresUnread(like, 1)).toBe(false);
    const other = few([], {}, Array.from({ length: 6 }, () => like));
    expect([other.allowed.unread, failing(other)]).toEqual([[], [none("skipped")]]);
  });
  test("a spell the turn could still pay for as an ability is used: listed for the causes of the rules, counted by cause and arm, and for any other a fault", () => {
    type Left = NonNullable<AfterPlay["hand"][number]["left"]>;
    const as = (left: Left) => runOf(deck("left", ["Temple Bell", "Faerie Mastermind"]), { after: (e) => [{ ...e, hand: [{ card: "Vanilla 5", left, now: true, pips: [] }] }] });
    const NAMED = ["drawn", "cost", "order", "mana", "reserve", "cheaper", "few"] as const;
    for (const left of NAMED) {
      const r = as(left), on = r.allowed[left].filter((x) => / on game \d+ T\d+ /.test(x)), md = dryMarkdown([r], false, false).join("\n");
      expect([failing(r), on.length > 10, on[0]], left).toEqual([[], true, expect.stringMatching(new RegExp(`^greedy on game .*: Vanilla 5 could be cast \\(${left}\\)$`))]);
      expect(md, left).toMatch(new RegExp(`\\| ${left} \\| [^|]+ \\| \\d+ \\(\\d+\\) \\| ${r.allowed[left].filter((x) => x.split(" ")[1] === "on").length} \\(1\\) \\|`));
      expect(md, left).toContain(`- ${left}: left ${on[0]}`);
    }
    for (const left of ["payable", "refused", "unasked"] as const) expect(failing(as(left)), left).toEqual([none("left")]);
    expect(failing(as("planned"))).toEqual([none("planned")]);
    // With the option off no draw is held for too few cards.
    const by = (left: Left, arm: "off" | "on") => { const out = { faults: noFaults(), asked: noAsked(), allowed: noAllowed(), kept: noKept() }; leftInHand({ trial: 1, turn: 2, card: "Any", how: "act", late: false, hand: [{ card: "A", left, now: true, pips: [] }], next: [] }, arm, "game 1 T2", out, NOBODY); return [out.faults.left.n, out.allowed[left as "few"].length]; };
    expect([by("few", "off"), by("few", "on")]).toEqual([[1, 0], [0, 1]]);
    for (const left of NAMED) if (left !== "few") expect([by(left, "off"), by(left, "on")], left).toEqual([[0, 1], [0, 1]]);
    // Any card or ability that waited, not the touched alone; nothing at the end step, nor of a card kept back.
    const e: AfterPlay = { trial: 1, turn: 2, card: "Any", clause: 1, how: "act", late: false, hand: [{ card: "A", left: "refused", now: true, pips: [] }, { card: "B", left: "mana", now: false, pips: [] }, { card: "C", kept: "held", now: true, pips: [] }], next: [] };
    const told = (x: AfterPlay) => { const out = { faults: noFaults(), asked: noAsked(), allowed: noAllowed(), kept: noKept() }; leftInHand(x, "off", "game 1 T2", out, NOBODY); return [out.faults.left, out.asked["other card at such a play"]]; };
    expect([told(e), told({ ...e, late: true })]).toEqual([[{ n: 1, first: ["off game 1 T2 Any#1: A could be cast (refused)"] }, 2], [{ n: 0, first: [] }, 0]]);
  });
  test("a card the pilot's own rules keep back is counted by reason and arm, where its words bear the reason out; an ordinary spell marked so fails", () => {
    type Kept = NonNullable<AfterPlay["hand"][number]["kept"]>;
    const held = new Set(["Murder"]), book = new Map(["Murder", "Stroke of Genius", "Windfall", "Rishkar's Expertise", "Diabolic Intent", "Dark Ritual"].map((n) => [n, printOf(n === "Dark Ritual" ? { card: { ...blank(1, n, "Instant").card, oracleText: "Add {B}{B}{B}." } } as DeckCard : cards[n]!)])); book.set("Vanilla 5", printOf(blank(5)));
    const see = (card: string, kept: Kept, arm: "off" | "on", few?: boolean) => { const out = { faults: noFaults(), asked: noAsked(), allowed: noAllowed(), kept: noKept() }; leftInHand({ trial: 1, turn: 2, card: "Any", how: "act", late: false, hand: [{ card, kept, now: true, pips: [] }, { card, kept, now: false, pips: [] }], next: [] }, arm, "game 1 T2", out, { print: (n) => book.get(n), held, few: () => few }); return [out.faults.left.n, out.kept[kept as "held"]?.[arm].n ?? 0]; };
    const GOOD: [string, Kept][] = [["Murder", "held"], ["Stroke of Genius", "x"], ["Windfall", "wheel"], ["Stroke of Genius", "too few"], ["Rishkar's Expertise", "too few"], ["Diabolic Intent", "cost"], ["Dark Ritual", "ritual"]];
    for (const [card, kept] of GOOD) {
      expect(see(card, kept, "on", true), `${card} ${kept}`).toEqual([0, 1]);
      expect(see("Vanilla 5", kept, "on", false), `an ordinary spell, ${kept}`).toEqual([1, 0]);
      // With the option off nothing waits for its X, as a wheel or for more to draw.
      expect(see(card, kept, "off", true), `${card} ${kept} off`).toEqual(kept === "x" || kept === "wheel" || kept === "too few" ? [1, 0] : [0, 1]);
    }
    // A draw the board has three for now is not kept for too few.
    expect(see("Rishkar's Expertise", "too few", "on", false)).toEqual([1, 0]);
    // As many cards as the hand holds, and as many thrown away: one card, by name and by its words, and with the option on alone.
    const DIG = "Draw cards equal to the number of cards in your hand, then discard a card for each card drawn this way.\nBasic landcycling {2}", dig = (name: string, oracleText: string): void => { book.set(name, printOf({ card: { ...blank(4, name, "Instant").card, oracleText } } as DeckCard)); };
    dig("Ancient Excavation", DIG); dig("Modern Excavation", DIG);
    expect([see("Ancient Excavation", "loot", "on"), see("Ancient Excavation", "loot", "off"), see("Modern Excavation", "loot", "on"), see("Vanilla 5", "loot", "on")]).toEqual([[0, 1], [1, 0], [1, 0], [1, 0]]);
    dig("Ancient Excavation", "Draw cards equal to the number of cards in your hand.");
    expect(see("Ancient Excavation", "loot", "on")).toEqual([1, 0]);
    // In a run: the marks of the engine pass, and a mark put on a blank does not.
    const d = deck("kept", ["Temple Bell", "Faerie Mastermind", "Stroke of Genius", "Windfall"]), r = runOf(d), md = dryMarkdown([r], false, false).join("\n");
    expect([failing(r), r.kept.x.on.n > 0, r.kept.wheel.on.n > 0, r.kept.x.off.n]).toEqual([[], true, true, 0]);
    expect(md).toMatch(new RegExp(`\\| x \\| [^|]+ \\| 0 \\(0\\) \\| ${r.kept.x.on.n} \\(1\\) \\|`));
    expect(md).toContain(`- x: kept ${r.kept.x.on.first[0]}`);
    expect(r.kept.x.on.first[0]).toMatch(/^greedy on game \d+ T\d+ .*: Stroke of Genius could be cast \(kept: x\)$/);
    expect(failing(runOf(d, { after: (e) => [{ ...e, hand: [{ card: "Vanilla 5", kept: "ritual", now: true, pips: [] }] }] }))).toContain(none("left"));
  });
  test("abilities used at the end step before our turn are counted by arm", () => {
    const e: AfterPlay = { trial: 1, turn: 2, card: "Any", clause: 1, how: "act", late: true, hand: [{ card: "Vanilla 5", left: "refused", now: true, pips: [] }], next: [] }, out = { faults: noFaults(), asked: noAsked(), allowed: noAllowed(), kept: noKept() };
    leftInHand(e, "off", "game 1 T2", out, { print: () => undefined, held: new Set(), few: () => undefined });
    expect([out.kept.late.off, out.kept.late.on.n, out.faults.left.n]).toEqual([{ n: 1, first: ["off game 1 T2 Any#1"] }, 0, 0]);
    expect(Object.keys(KEPT)).toEqual(["held", "x", "wheel", "too few", "loot", "ritual", "cost", "late"]);
  });
  test("a planned spell whose mana goes into X, a wheel or an ability", () => {
    const more = (e: AfterPlay): AfterPlay[] => [{ ...e, hand: [...e.hand, { card: "Vanilla 5", now: true, pips: [] }] }];
    expect(of(["Stroke of Genius"], { after: more })).toEqual([none("planned")]);
    expect(of(["Temple Bell", "Faerie Mastermind"], { after: more })).toEqual([none("planned")]);
    expect(of(["Windfall"], { after: (e) => [{ ...e, hand: [...e.hand, { card: "Vanilla 5", kept: "x" as const, now: true, pips: [] }] }] })).toContain(none("planned"));
  });
  test("a clause read with a step fewer than derive stored", () => {
    const c: ClauseReading = { clause: 1, kind: "spell", steps: [{ op: "draw", amount: { fixed: 2 } }], counts: [], reads: "{}" } as unknown as ClauseReading, whole = { ...c, steps: [...c.steps, { op: "lose-life", amount: { fixed: 2 } }] } as unknown as ClauseReading;
    expect(readAsStored(cards["Sign in Blood"]!, whole)).toBeUndefined();
    expect(readAsStored(cards["Sign in Blood"]!, c)).toMatch(/runs draw 2, and derive stored draw 2, lose-life 2/);
  });
});

// --- the watch, on a trace told by hand
type Told = Parameters<ReturnType<typeof makeWatch>["clause"]>[0];
type W = ReturnType<typeof makeWatch>;
describe("the watch", () => {
  const clause = (clauseNo: number, steps: object[], over: object = {}): ClauseReading => ({ clause: clauseNo, kind: "spell", steps, counts: [], reads: "{}", ...over }) as unknown as ClauseReading;
  const card = (name: string, clauses: ClauseReading[] = [], over: object = {}): CardReading => ({ name, commander: false, land: false, permanent: false, held: false, manaValue: 2, clauses, marks: "plain", ...over });
  const text = (name: string, oracleText: string, over: object = {}): [string, Print] => [name, printOf({ card: { ...blank(2, name, "Sorcery").card, oracleText, ...over } } as DeckCard)];
  const read = [card("Tide", [clause(1, [{ op: "draw", amount: { x: true } }], { x: 1 })], { after: "x" }), card("Wheel", [clause(1, [{ op: "discard", amount: { count: "hand" } }, { op: "draw", amount: { fixed: 7 } }], { wheel: true })], { after: "wheel" }), card("Bear"), card("Dreams")];
  const print = new Map<string, Print>([text("Tide", "Draw X cards.", { manaCost: "{X}{U}" }), text("Wheel", "Each player discards their hand, then draws seven cards."), ["Bear", printOf(blank(2, "Bear"))], text("Dreams", "Whenever an opponent draws a card, this enchantment deals 1 damage to that player.", { typeLine: "Enchantment" })]);
  const touched = new Map(["Tide", "Wheel"].map((name) => [name, { name, kinds: ["X" as const], clauses: [{ clause: 1, kinds: ["X" as const], why: "", draws: true, finds: false, held: false }] }]));
  let zones: RawGame;
  const at = { trial: 0, turn: 5 }, emit = (event: number, name = "Bear") => (w: W): void => w.clause({ ...at, kind: "emit", event, card: name, hand: 0, life: 40, lib: 50, gy: 0 } as Told), step = (op: string, id: string) => (w: W): void => w.clause({ ...at, kind: "step", event: 0, card: op, clause: id, hand: 0, life: 40, lib: 50, gy: 0 } as Told);
  const seven = (w: W): void => { for (let i = 0; i < 7; i++) w.sight({ trial: 0, turn: 0, how: "seven", card: "Bear" }); }, begin = (id: string) => (w: W): void => w.run({ ...at, when: "begin", clause: id }), end = (id: string) => (w: W): void => w.run({ ...at, when: "end", clause: id }), spend = (mana: number) => (w: W): void => w.spend({ ...at, mana }), lib = (n: number) => (): void => { zones = { ...zones, library: Array<string>(n).fill("Bear") }; };
  const draw = 7, discard = 8, cast = 6;
  const watched = (...told: ((w: W) => void)[]): W => { zones = { field: [], hand: [], library: Array<string>(50).fill("Bear"), life: 40 }; const w = makeWatch(read, print, touched, () => zones, undefined, undefined, new Set(["Bear"])); for (const x of told) x(w); return w; };
  const faults = (...told: ((w: W) => void)[]): Partial<Record<Fault, number>> => Object.fromEntries(Object.entries(watched(...told).faults).filter(([, f]) => f.n > 0).map(([k, f]) => [k, f.n]));
  const tide = (paid: number, drawn: number, ...between: ((w: W) => void)[]) => [seven, spend(paid), emit(cast, "Tide"), ...between, begin("Tide#1"), step("draw", "Tide#1"), ...Array.from({ length: drawn }, () => emit(draw)), end("Tide#1")];
  test("X is what is paid beside the rest of the cost, and that many are drawn", () => {
    expect(faults(...tide(5, 4))).toEqual({});
    expect(faults(...tide(5, 3))).toEqual({ x: 1 });
    expect(faults(...tide(5, 5))).toEqual({ x: 1 });
    expect(faults(...tide(3, 2))).toEqual({ under: 1 });
  });
  test("X: a library that ran out while the spell waited is let pass and counted, one that was too small as it was cast is not", () => {
    const w = watched(...tide(5, 2, lib(2)));
    expect([w.faults.x.n, w.asked["X with the library run out as it waited (may)"]]).toEqual([0, 1]);
    expect(faults(lib(2), ...tide(5, 2))).toEqual({ x: 1 });
  });
  test("an X spell cast with no mana told before it", () => expect(faults(seven, emit(cast, "Tide"), begin("Tide#1"), step("draw", "Tide#1"), end("Tide#1"))).toMatchObject({ x: 2, under: 1 }));
  const asks = (over: Partial<AfterPlay> = {}) => (w: W): void => w.after({ ...at, card: "Wheel", how: "wheel", late: false, why: "bad hand", hand: [], next: [], ...over });
  const wheel = (thrown: number, drawn: number, ...before: ((w: W) => void)[]) => [seven, ...before, spend(2), emit(cast, "Wheel"), begin("Wheel#1"), step("discard", "Wheel#1"), ...Array.from({ length: thrown }, () => emit(discard)), step("draw", "Wheel#1"), ...Array.from({ length: drawn }, () => emit(draw)), end("Wheel#1")];
  test("a wheel for a bad hand throws the whole hand away and does not leave fewer cards", () => {
    expect(faults(...wheel(6, 7, asks()))).toEqual({});
    expect(faults(...wheel(5, 7, asks()))).toEqual({ number: 1 });
    // Ten cards go and seven come.
    expect(faults(...wheel(10, 7, ...Array.from({ length: 4 }, () => emit(draw)), asks()))).toEqual({ wheel: 1 });
  });
  test("a bad hand holds nothing that can be paid for now or next turn: an answer held counts, another wheel and a cost that can not be paid do not", () => {
    const one = [{ key: "l0", mana: 1, colors: 2 }], of = (c: object, next: AfterPlay["next"] = []) => faults(...wheel(6, 7, asks({ hand: [{ card: "Bear", now: false, pips: [2], ...c }], next })));
    expect([of({}), of({ now: true }), of({}, [one]), of({ pips: [4] }, [one]), of({ pips: [2, "any"] }, [one])]).toEqual([{}, { wheel: 1, planned: 1 }, { wheel: 1 }, {}, {}]);
    expect([of({ kept: "held", now: true }), of({ kept: "held" }, [one]), of({ card: "Wheel", kept: "wheel", now: true }), of({ kept: "cost" }, [one]), of({ kept: "too few" }, [one])]).toEqual([{ wheel: 1 }, { wheel: 1 }, {}, {}, {}]);
    // An X spell of {X}{U} is of use from four mana on.
    const four = [{ key: "l0", mana: 4, colors: 2 }], tideIn = (next: AfterPlay["next"]) => faults(...wheel(6, 7, asks({ hand: [{ card: "Tide", kept: "too few", now: true, pips: [2, "any"] }], next })));
    expect([tideIn([[{ key: "l0", mana: 3, colors: 2 }]]), tideIn([four])]).toEqual([{}, { wheel: 1 }]);
  });
  test("a wheel for a punisher needs one out", () => {
    const out = (w: W): void => { void w; zones = { ...zones, field: [{ card: "Dreams", land: false, counters: {} }] }; };
    expect([faults(...wheel(6, 7, asks({ why: "punisher" }))), faults(...wheel(6, 7, out, asks({ why: "punisher" })))]).toEqual([{ wheel: 1 }, {}]);
  });
  test("the hand is told again at each end step", () => {
    const hand = (n: number) => (): void => { zones = { ...zones, hand: Array<string>(n).fill("Bear") }; };
    expect([faults(seven, hand(7), emit(10)), faults(seven, hand(6), emit(10)), faults(seven, seven, seven, hand(6), emit(10))]).toEqual([{}, { number: 1 }, {}]);
  });
});

describe("what is printed", () => {
  test("the power, the mana value and the cost of the front face", () => {
    const of = (over: object) => { const { power, mv, x, rest } = printOf({ card: { ...blank(3, "c").card, ...over } } as DeckCard); return [power, mv, x, rest]; };
    expect([of({}), of({ power: "*" }), of({ power: "1+*" }), of({ manaCost: "{X}{X}{2/W}{U/P}{3}" }), of({ manaCost: "{1}{G} // {4}{G}" }), of({ manaCost: "{1}{G} // {4}{G}", layout: "split" }), of({ power: null, faces: [{ power: "6" }, { power: "1" }] })]).toEqual([[3, 3, 0, 3], [0, 3, 0, 3], [0, 3, 0, 3], [3, 6, 2, 6], [3, 2, 0, 2], [3, 7, 0, 7], [6, 3, 0, 3]]);
  });
  test("what works for us as an opponent draws, and from which card on", () => {
    const p = (n: string) => printOf(cards[n]!), at = (n: string, draws: number, field: Print[] = []) => punishes(p(n), draws, field);
    expect(["Underworld Dreams", "Nekusar, the Mindrazer", "Kederekt Parasite", "Smuggler's Share", "Faerie Mastermind", "Mind's Eye"].map((n) => [cards[n]!.card.name, at(n, 7, [printOf({ card: { ...blank(1, "r").card, colors: ["R"] } } as DeckCard)])])).toEqual(["Underworld Dreams", "Nekusar, the Mindrazer", "Kederekt Parasite", "Smuggler's Share", "Faerie Mastermind", "Mind's Eye"].map((n) => [n, true]));
    expect([at("Faerie Mastermind", 1), at("Smuggler's Share", 1), at("Kederekt Parasite", 7), at("Howling Mine", 7), at("Sign in Blood", 7), at("Tataru Taru", 7)]).toEqual([false, false, false, false, false, /during (?:their|your) turn/i.test(p("Tataru Taru").text) ? false : at("Tataru Taru", 7)]);
  });
  test("what a search for lands says", () => {
    const of = (n: string) => { const s = [...printOf(cards[n]!).clauses.values()].map(landSearch).find((x) => x !== undefined)!; return [s.most, s.share, ...["Basic Land — Island", "Land — Island", "Land — Gate", "Land — Desert", "Creature"].map((t) => s.is(printOf(blank(1, "x", t))))]; };
    expect([of("Myriad Landscape"), of("Circuitous Route"), of("Map the Frontier"), of("Traverse the Outlands")]).toEqual([[2, true, true, false, false, false, false], [2, false, true, false, true, false, false], [2, false, true, false, false, true, false], [undefined, false, true, false, false, false, false]]);
  });
});

describe("the touched cards", () => {
  const c = (over: object = {}): ClauseReading => ({ clause: 1, kind: "spell", steps: [{ op: "draw", amount: { fixed: 2 } }], counts: [], reads: "{}", ...over }) as unknown as ClauseReading;
  const card = (clauses: ClauseReading[], over: object = {}): CardReading => ({ name: "A", commander: false, land: false, permanent: false, held: false, manaValue: 2, clauses, marks: "plain", ...over });
  const of = (off: CardReading, on: CardReading): unknown => { const { touched, outside } = touchedOf([off], [on]); return outside.length > 0 ? outside : touched.get("A")?.clauses.map((x) => [x.clause, x.kinds, x.why]); };
  test("the kinds of a clause are what the engine says it moves", () => {
    const find = (n: object) => c({ steps: [{ op: "search", amount: n, object: { type: "land" } }] });
    expect([c(), find({ fixed: 2 }), find({ fixed: 3 }), c({ counts: ["opponents"] }), c({ counts: ["hand"] }), c({ wheel: true, counts: ["hand", "most-discarded"] }), c({ wheel: true, counts: ["hand", "commander-mana-value"] }), c({ counts: ["islands"] }), c({ x: 1 })].map((x) => kindsOf(x))).toEqual([["who"], ["lands"], ["lands", "search"], ["opponents"], ["hand"], ["wheel"], ["wheel", "greatest"], ["greatest"], ["X"]]);
    expect(kindsOf(c(), true)).toEqual(["greatest"]);
  });
  test("a clause of one arm alone or that is not the same in both is touched, and the same clause is not, but for a search for three", () => {
    expect(of(card([]), card([c()]))).toEqual([[1, ["who"], "runs only with the option on"]]);
    expect(of(card([c()]), card([]))).toEqual([[1, ["who"], "runs only with the option off"]]);
    expect(of(card([c()]), card([c({ reads: "{\"a\":1}" })]))).toEqual([[1, ["who"], "runs in both arms, and is not the same clause"]]);
    expect(of(card([c()]), card([c()]))).toBeUndefined();
    const three = c({ steps: [{ op: "search", amount: { fixed: 3 } }] });
    expect(of(card([three]), card([three]))).toEqual([[1, ["search"], "runs in both arms, and what its search finds is repaired"]]);
  });
  test("any other difference is outside", () => {
    expect(of(card([]), card([], { marks: "draw" }))).toEqual(["A"]);
    expect(of(card([]), card([], { after: "x" }))).toEqual(["A"]);
    expect(() => touchedOf([card([])], [{ ...card([]), name: "B" }])).toThrow(/read in one arm/);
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
    const r = (name: string, over: object = {}): CardReading => ({ name, commander: false, land: false, permanent: true, held: false, manaValue: 2, clauses: [], marks: "plain", ...over }), all = ["both wait", "waits", "ramps", "draws", "untouched"];
    const off = [r("both wait", { extra: null }), r("waits"), r("ramps"), r("draws"), r("untouched")], on = [r("both wait", { extra: null }), r("waits", { extra: null }), r("ramps", { marks: "land-fetch plain" }), r("draws", { marks: "draw" }), r("untouched", { extra: null })];
    expect([...tutorMovers(off, on, new Map(all.slice(0, 4).map((name) => [name, { name, kinds: [], clauses: [] }])))]).toEqual(["waits", "ramps"]);
  });
});

describe("the figures", () => {
  test("they are the engine's: a hand of seven, one land and one spell a turn", () => {
    const d = portDeck({ id: "ones", commanders: [blank(16, "Far off", "Legendary Creature — Bear")], library: [...Array.from({ length: 50 }, () => blank(1)), ...Array.from({ length: 50 }, () => LANDS[0]!)] });
    const a = playArm(d, GAMES, "greedy", "off");
    for (let g = 0; g < GAMES; g++) {
      const f = figuresAt(a, g);
      expect([f["mana spent by T10"], f["life at T10"], f["lands on the battlefield at T8"], f["lands on the battlefield at T10"], f["cards seen by T8"]]).toEqual([f["spells cast by T10"], 40, a.lands[g]![7], a.lands[g]![9], a.r.cardsAvailableGames[7]![g]]);
      expect(f["cards seen by T10"] - f["cards seen by T8"]).toBe(2);
      expect(Number.isInteger(f.mulligans) && f.mulligans >= 0).toBe(true);
    }
  });
  test("the changes are ON against OFF, over all games, the moved ones and those of a kind", () => {
    const r = runOf(mixed, {}, true), f = r.rows[0]!.figures!, m: Measure = "cards seen by T8";
    expect([f.pooled![m].n, f.moved![m].n]).toEqual([GAMES, r.rows[0]!.moved]);
    expect([f.pooled![m].d, f.moved![m].d > 0]).toEqual([f.moved![m].d, true]);
    expect(f["opponents, alone"]![m].n).toBeLessThanOrEqual(f.opponents![m].n);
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
type Clause = AmountsDeck["touched"][number]["clauses"][number];
const DRAW: Partial<Clause> = { kinds: ["who"], draws: true }, LAND: Partial<Clause> = { kinds: ["lands"], finds: true }, XCARD: Partial<Clause> = { kinds: ["X"], draws: true }, WHEEL: Partial<Clause> = { kinds: ["wheel"], draws: true }, HELD: Partial<Clause> = { kinds: ["greatest"], draws: true, held: true };
const madeUp = (deckId: string, touched: Partial<Clause>[], made: Made, plays: readonly Play[] = ["greedy", "hold-up"], games = 400): AmountsDeck => {
  const sums = (d: number, spread: number): Sums => { const s = noSums(); for (let i = 0; i < games; i++) addTo(s, 10, 10 + d + (i % 2 === 0 ? spread : -spread)); return s; };
  const rows = (["greedy", "hold-up"] as const).map((play): AmountsRow => ({ deck: deckId, play, games, moved: games, counterOnly: 0, reasons: { ...noReasons(), "it acted": games }, unexplained: 0, firstUnexplained: [], identical: false,
    figures: Object.fromEntries((["pooled", "moved"] as const).map((g) => [g, Object.fromEntries(MEASURES.map((m) => { const [d, spread] = (plays.includes(play) ? made[g]?.[m] : undefined) ?? [0, 1]; return [m, sums(d, spread)]; })) as Record<Measure, Sums>])) }));
  return { deck: deckId, seed: 1, touched: touched.map((k, i) => ({ name: `card ${i}`, kinds: k.kinds!, clauses: [{ clause: 1, why: "runs only with the option on", draws: false, finds: false, held: false, kinds: k.kinds!, ...k }] })), commanders: [], rows, did: [], faults: noFaults(), asked: noAsked(), allowed: noAllowed(), kept: noKept(), ms: 0 };
};
describe("a measured run asks for the dry pass of the same code", () => {
  const now = { commit: "abc1234def", code: "c0de", derive: 647 }, asked = Object.fromEntries((Object.keys(ASKS) as Ask[]).map((k) => [k, 1])) as ReturnType<typeof noAsked>;
  const dry = (over: object = {}, n = 277, change: (d: AmountsDeck[]) => void = () => {}): string => {
    const decks = Array.from({ length: n }, (_, i) => ({ ...madeUp(`d${i}`, i === 0 ? KINDS.map((k) => ({ kinds: [k], draws: true })) : [], {}), asked }));
    change(decks);
    return JSON.stringify({ ...reportOf({ decks, trials: 2000, dry: true, full: n === 277, registered: n === 277, rules: undefined, port: undefined, commit: "abc1234", code: "c0de", derive: 647 }).json, ...over });
  };
  test("the whole one, that passed, will do", () => { expect(dryProblem(dry(), now)).toBeUndefined(); });
  test("none, one that is no such file, a FAILED one, another commit's or code's, a smaller one and one that measured are refused", () => {
    expect(dryProblem(undefined, now)).toMatch(/no --dry-pass/);
    for (const x of ["", "{", "[]", "null", "{}"]) expect(dryProblem(x, now), x).toMatch(/is not the result of a dry run/);
    expect(dryProblem(dry({}, 277, (d) => { d[5]!.faults = noFaults(); d[5]!.faults.left = { n: 1, first: ["x"] }; }), now)).toMatch(/it failed: R3 none: a spell in hand/);
    expect(dryProblem(dry({}, 277, (d) => { d[0]!.touched = []; }), now)).toMatch(/it failed: R3 every kind/);
    expect(dryProblem(dry({ commit: "fffffff" }), now)).toMatch(/it is of commit fffffff/);
    expect(dryProblem(dry({ commit: "abc1234-dirty" }), now)).toMatch(/it is of commit abc1234-dirty/);
    expect(dryProblem(dry({ code: "other" }), now)).toMatch(/it ran other code/);
    expect(dryProblem(dry({ derive: 646 }), now)).toMatch(/DERIVE 646/);
    expect(dryProblem(dry({}, 276), now)).toMatch(/276 decks/);
    expect(dryProblem(dry({ trials: 100 }), now)).toMatch(/100 games/);
    expect(dryProblem(dry({ dry: false }), now)).toMatch(/is not the result of a dry run/);
    expect(dryProblem(dry({ gates: [] }), now)).toMatch(/is not the result of a dry run/);
  });
});
describe("the rules, on made-up rows", () => {
  const T8: Measure = "cards seen by T8", cast: Measure = "spells cast by T10", hand: Measure = "hand at T8", land: Measure = "lands on the battlefield at T8", ALL = [XCARD], lands = madeUp("lands", [LAND], {});
  const gates = (...decks: AmountsDeck[]): boolean[] => rulesGates([...decks, lands]).map((g) => g.pass);
  test("the rules are R4, R5a, R5b and R5c, and hold where nothing falls", () => {
    expect(rulesGates([madeUp("a", ALL, {}), lands]).map((g) => [g.rule.split(" ")[0], g.pass])).toEqual([["R4", true], ["R5a", true], ["R5b", true], ["R5c", true]]);
  });
  test("R4: cards seen by T8 within the moved games of the decks with a touched draw card, in either play", () => {
    for (const p of ["greedy", "hold-up"] as const) expect(gates(madeUp("a", ALL, { moved: { [T8]: [-0.5, 1] } }, [p]))[0]).toBe(false);
    expect(gates(madeUp("a", ALL, { moved: { [T8]: [-0.05, 1] } }))[0]).toBe(true);
    expect(gates(madeUp("a", ALL, { pooled: { [T8]: [-0.5, 1] } }))[0]).toBe(true);
    // A fall in a deck of lands alone is not its question.
    expect(rulesGates([madeUp("a", ALL, {}), madeUp("b", [LAND], { moved: { [T8]: [-0.5, 1] } })])[0]!.pass).toBe(true);
  });
  test("R5a: spells cast over ALL games of the decks with an X card, a wheel or a held draw, and of no other", () => {
    for (const k of [XCARD, WHEEL, HELD]) expect(gates(madeUp("a", [k], { pooled: { [cast]: [-0.5, 1] } }))[1]).toBe(false);
    expect(gates(madeUp("a", ALL, { moved: { [cast]: [-0.5, 1] } }))[1]).toBe(true);
    expect(gates(madeUp("a", ALL, {}), madeUp("b", [DRAW], { pooled: { [cast]: [-0.5, 1] } }))[1]).toBe(true);
    expect([XCARD, WHEEL, HELD, DRAW, LAND, { ...HELD, draws: false, finds: true }].map((k) => heldDeck(madeUp("a", [k], {})))).toEqual([true, true, true, false, false, false]);
  });
  test("R5b: a fall of the hand is accepted only with a rise of the cards seen beyond two standard errors, in the same play", () => {
    const of = (h: number, c: number): boolean => rulesGates(["a", "b"].map((n) => madeUp(n, ALL, { moved: { [hand]: [h, 1], [T8]: [c, 1] } })))[2]!.pass;
    expect([of(-0.5, 0.5), of(-0.5, 0.05), of(-0.5, 0), of(0, 0), of(0.5, -0.05)]).toEqual([true, false, false, true, true]);
    const g = madeUp("a", ALL, { moved: { [hand]: [-0.5, 1] } }, ["greedy"]), h = madeUp("a", ALL, { moved: { [T8]: [0.5, 1] } }, ["hold-up"]);
    expect(gates({ ...g, rows: [g.rows[0]!, h.rows[1]!] })[2]).toBe(false);
  });
  test("R5c: lands at T8 in the decks whose touched cards are all land ones", () => {
    const down: Made = { pooled: { [land]: [-0.5, 1] } };
    expect(rulesGates([madeUp("a", ALL, {}), madeUp("b", [LAND, { kinds: ["search"], finds: true }], down)])[3]!.pass).toBe(false);
    expect(gates(madeUp("a", [LAND, XCARD], down))[3]).toBe(true);
    expect([[LAND], [LAND, DRAW], [], [{ kinds: ["who" as const] }]].map((t) => [landDeck(madeUp("a", t, {})), drawDeck(madeUp("a", t, {}))])).toEqual([[true, false], [false, true], [false, false], [false, false]]);
  });
  test("the smaller standard error decides a fall and the larger one a rise; with fewer than two decks, the plain one", () => {
    // Two decks that say the same, each game far from it: plain 0.35, by deck 0. The fall of 0.1 counts.
    const same = (d: number): AmountsDeck[] => ["a", "b"].map((n) => madeUp(n, ALL, { moved: { [T8]: [d, 10] } }));
    expect([gates(...same(-0.1))[0], gates(same(-0.1)[0]!)[0]]).toEqual([false, true]);
    // Two decks far apart, each game close: plain about 0.035, by deck 1. The fall of the mean counts by the plain one, and a rise as large is none by the larger.
    const apart = (h: number, c: number): boolean => rulesGates([madeUp("a", ALL, { moved: { [hand]: [h - 1, 0.1], [T8]: [c + 1, 0.1] } }), madeUp("b", ALL, { moved: { [hand]: [h + 1, 0.1], [T8]: [c - 1, 0.1] } })])[2]!.pass;
    expect([apart(-0.5, 0.5), apart(-0.5, 2.5)]).toEqual([false, true]);
  });
  test("a rule with no game to ask it of fails", () => {
    expect(rulesGates([madeUp("a", [DRAW], {})]).map((g) => g.pass)).toEqual([true, false, true, false]);
    expect(rulesGates([{ ...madeUp("a", ALL, {}), rows: [] }]).map((g) => g.pass)).toEqual([false, false, false, false]);
  });
  test("the size stated before: inside or outside, for the cards and for the lands, and it fails nothing", () => {
    const of = (cardsBy: number, landsBy: number): string[] => expectedLines([madeUp("a", ALL, { pooled: { "cards seen by T10": [cardsBy, 1], [land]: [landsBy, 1], "lands on the battlefield at T10": [landsBy, 1] } })]).filter((l) => l.startsWith("- greedy")).map((l) => /inside|OUTSIDE/.exec(l)![0]);
    expect([of(0.3, 0.05), of(0.27, 0.05), of(0.41, 0.03), of(0.3, 0.08)]).toEqual([["inside", "inside", "inside"], ["OUTSIDE", "inside", "inside"], ["OUTSIDE", "OUTSIDE", "OUTSIDE"], ["inside", "OUTSIDE", "OUTSIDE"]]);
  });
  test("the ten decks that move a figure most each way, largest first, and none that does not move it", () => {
    const decks = Array.from({ length: 30 }, (_, i) => madeUp(`d${i}`, ALL, { pooled: { [T8]: [(i - 15) / 10, 1] } })), m = mostMoved(decks, "greedy", T8);
    expect([m.up.length, m.down.length, MOST]).toEqual([10, 10, 10]);
    expect([m.up[0]!.deck, m.up[9]!.deck, m.down[0]!.deck, m.down[9]!.deck]).toEqual(["d29", "d20", "d0", "d9"]);
  });
});

describe("what shows a touched card", () => {
  test("one a tutor puts on top of the library is not told as in hand", () => {
    expect([shownAs("found-library"), shownAs("found-hand"), shownAs("seven")]).toEqual(["a tutor put it on top of the library", "it was in hand", "it was in hand"].map((r) => REASONS.indexOf(r as Reason)));
    // Vampiric Tutor finds the draw spell: a real run says so.
    const r = runOf(deck("top", ["Vampiric Tutor", "Sign in Blood"]));
    expect(failing(r)).toEqual([]);
  });
});
describe("how many games moved is not told", () => {
  const rows = (games: number, counts: number[], unexplained = 0): AmountsDeck[] => { const d = madeUp("a", [XCARD], {}); return [{ ...d, rows: d.rows.map((r) => ({ ...r, games, moved: counts.reduce((a, b) => a + b, 0) + unexplained, unexplained, reasons: Object.fromEntries(REASONS.map((k, i) => [k, counts[i] ?? 0])) as Record<Reason, number> })) }]; };
  const shares = (games: number, counts: number[], unexplained = 0, registered = true): unknown => attribution(rows(games, counts, unexplained), registered)[0]!.shares;
  test("the shares are whole percents of the explained games, and only the registered run writes them, with 200 moved games or more", () => {
    expect(shares(27_700, [4_111, 545, 233])).toEqual({ "it acted": 84, "it was in play": 11, "it was in hand": 5, "a tutor put it on top of the library": 0, "it was in the command zone": 0, "a tutor's choice": 0 });
    expect(shares(27_700, [500, 0, 0], 500)).toMatchObject({ "it acted": 100 });
    expect(SHARES_MOVED).toBe(200);
    expect([shares(554_000, [4_111, 545, 233], 0, false), shares(554_000, [150, 30, 19]), shares(554_000, [150, 30, 20])]).toEqual([undefined, undefined, expect.anything()]);
  });
  test("a run that is not the registered one says so and shows no share", () => {
    const r = reportOf({ decks: rows(554_000, [4_111, 545, 233]), trials: 1_999, dry: true, full: false, registered: false, rules: undefined, port: undefined, commit: "x", code: "c", derive: 1 }), md = r.markdown.join("\n");
    expect(md).toMatch(/No shares: they are written only for the registered run \(277 decks, no --only or --skip, 2000 games an arm\)/);
    expect(md).toContain("| greedy | - | - | - | - | - | - | 0 |");
    expect(JSON.stringify(r.json)).not.toContain("shares");
  });
  test("the count can not be got back: nearly every number of moved games the run could have gives the same shares", () => {
    for (const counts of [[4_111, 545, 233], [150, 30, 20], [201, 0, 0], [97, 41, 37, 17, 13]]) {
      const told = Object.values(shares(27_700, counts) as Record<string, number>);
      let fit = 0;
      for (let n = SHARES_MOVED; n <= 27_700; n++) {
        const lo = told.map((p) => Math.max(0, Math.ceil(((p - 0.5) * n) / 100))), hi = told.map((p) => Math.ceil(((p + 0.5) * n) / 100) - 1);
        if (lo.every((x, i) => x <= hi[i]!) && lo.reduce((a, b) => a + b, 0) <= n && hi.reduce((a, b) => a + b, 0) >= n) fit++;
      }
      expect(fit / (27_700 - SHARES_MOVED + 1), counts.join()).toBeGreaterThan(0.98);
    }
  });
});

describe("R6: the port check is read, whole", () => {
  const now = { commit: "a".repeat(40), legacy: "b".repeat(64), derive: 647 };
  const log = (over: Record<string, string> = {}): string => { const o = { derive: "647", commit: "aaaaaaaa", describe: "aaaaaaaa", legacy: now.legacy, size: "278 decks resolved (71 OWN, 206 PRE, S-FIX); trials 2000; workers 2", same: "556", differ: "0", unrun: "0", bank: PORT_MAIN, end: "PORT: SAME", ...over }; return `sim-engine-port: DERIVE_VERSION ${o.derive}; commit ${o.commit}\ncode: git ${o.describe}; sim/engine/legacy.ts sha256 ${o.legacy}\nport: ${o.size}\ndeck-arms same (product and fork): ${o.same}; differing: ${o.differ}; in the bank but not run: ${o.unrun}; bank commit ${o.bank}\nwall 1 ms on 2 workers; ${o.end}\n`; };
  test("the whole check, on this commit, against the bank of main, that says SAME", () => {
    expect(PORT_MAIN).toBe("43a69e149c604ecbf4fc60aacc943e6b3343d0d5");
    expect(portProblem(log(), now)).toBeUndefined();
  });
  test.each<[string, Record<string, string>, RegExp]>([
    ["another main", { bank: "d".repeat(40) }, /the bank is of ddd/], ["another DERIVE", { derive: "646" }, /DERIVE 646/], ["a dirty tree", { describe: "aaaaaaaa-dirty" }, /dirty tree/], ["another commit", { commit: "cccccccc" }, /made at cccccccc/], ["another engine", { legacy: "c".repeat(64) }, /another legacy\.ts/],
    ["fewer games", { size: "278 decks resolved (71 OWN, 206 PRE, S-FIX); trials 100; workers 2  (NOT the gate's full run)" }, /not the full run/], ["fewer decks", { size: "2 decks resolved (1 OWN, 1 PRE); trials 2000; workers 2" }, /not the full run/], ["a difference", { same: "555", differ: "1", end: "PORT: DIFFERENT" }, /1 differ/], ["a subset", { end: "SAME (subset)" }, /does not say PORT: SAME/],
  ])("%s is refused", (_n, over, why) => expect(portProblem(log(over), now)).toMatch(why));
  test("no log, and a log of something else", () => {
    expect(portProblem(undefined, now)).toMatch(/no --port/);
    expect(portProblem(log().split("\n").slice(0, 3).join("\n"), now)).toMatch(/not a finished run/);
  });
});

describe("nothing is measured without the rules", () => {
  const frozen = "f".repeat(64);
  const of = (decks: AmountsDeck[], over: object = {}, f: string = frozen): ReturnType<typeof reportOf> => reportOf({ decks, trials: 400, dry: false, full: false, registered: false, rules: frozen, port: undefined, commit: "abc1234", code: "c0de", derive: 647, ...over }, f);
  const good = [madeUp("a", [XCARD], {}), madeUp("b", [LAND], {})], HAS = /cards seen by T8 \||spells cast by T10|Games moved|"figures"|"rows"|"moved":|"measured"|inside the stated/;
  test("the comparison opens only with the frozen rules, the whole registered run and the port check", () => {
    expect(RULES_SHA).toMatch(/^[0-9a-f]{64}$/);
    expect(refusal(false, undefined, [], undefined, undefined)).toMatch(/no --prereg/);
    expect(refusal(false, frozen, [], undefined, undefined)).toMatch(/the rules given have sha256 f/);
    expect(refusal(false, RULES_SHA, ["--only a"], undefined, undefined)).toMatch(/registered run .*--only a/);
    expect(refusal(false, RULES_SHA, [], "it is not the full run", undefined)).toMatch(/R6 does not hold: it is not the full run/);
    expect(refusal(false, RULES_SHA, [], undefined, undefined)).toBeUndefined();
    expect(refusal(false, RULES_SHA, [], undefined, "it says FAIL")).toMatch(/no sound dry pass: it says FAIL/);
    expect(refusal(true, undefined, ["--trials 100"], "no --port", "no --dry-pass")).toBeUndefined();
    expect(refusal(true, RULES_SHA, [], undefined, undefined)).toMatch(/takes no --prereg/);
    expect(shortOf({ realDecks: 277, trials: 2000, only: [], skip: [], dirty: false })).toEqual([]);
    expect(shortOf({ realDecks: 1, trials: 100, only: ["a"], skip: ["b"], dirty: true })).toEqual(["--only a", "--skip b", "--trials 100", "a dirty tree", "1 real decks"]);
    expect(REGISTERED).toEqual({ decks: 277, trials: 2000, turns: 10 });
  });
  test("every fault of R1 and R3, one unexplained game and a port check that fails each withhold every figure", () => {
    for (const k of Object.keys(FAULTS) as Fault[]) {
      const d = structuredClone(good);
      d[0]!.faults[k] = { n: 1, first: ["x"] };
      const r = of(d);
      expect([r.pass, (r.json as { withheld?: string }).withheld, HAS.test(r.markdown.join("\n")), HAS.test(JSON.stringify(r.json))], k).toEqual([false, none(k), false, false]);
    }
    const un = structuredClone(good);
    un[1]!.rows[1]!.unexplained = 1;
    for (const [r, why] of [[of(un), /R2/], [of(good, { port: "it is not the full run" }), /R6/]] as const) expect([r.pass, HAS.test(r.markdown.join("\n")), HAS.test(JSON.stringify(r.json)), why.test((r.json as { withheld: string }).withheld)]).toEqual([false, false, false, true]);
    expect(Object.keys(FAULTS).length).toBe(15);
  });
  test("over every deck a kind no deck holds and a check never asked each fail", () => {
    const asked = Object.fromEntries((Object.keys(ASKS) as Ask[]).map((k) => [k, 1])) as ReturnType<typeof noAsked>, all = [madeUp("a", KINDS.map((k) => ({ kinds: [k], draws: true })), {}), madeUp("b", [], {})].map((d) => ({ ...d, asked: structuredClone(asked) }));
    const bad = (ds: AmountsDeck[]): string[] => soundness(ds, true).filter((g) => !g.pass).map((g) => `${g.rule}: ${g.detail}`);
    expect(bad(all)).toEqual([]);
    expect(bad([{ ...all[0]!, touched: all[0]!.touched.slice(1) }, ...all.slice(1)])).toEqual(["R3 every kind is in some deck: NO CARD READ as who"]);
    expect(bad(all.map((d) => ({ ...d, asked: { ...d.asked, Islands: 0 } })))).toEqual(["R3 every check was asked: NEVER ASKED: Islands"]);
    expect(bad(all.map((d) => ({ ...d, asked: { ...d.asked, "X with the library run out as it waited (may)": 0 } })))).toEqual([]);
  });
  test("the tables of measures throw without the rules, and so does a report", () => {
    const r = [runOf(mixed, {}, true)];
    for (const [given, f] of [[undefined, undefined], [undefined, frozen], ["0", frozen], [frozen, undefined]] as const) expect(() => measuresMarkdown(r, [], given, f)).toThrow(/without the frozen rules/);
    expect(measuresMarkdown(r, rulesGates(r), frozen, frozen).join("\n")).toMatch(/\| greedy \| moved \| cards seen by T8 \|/);
    expect(() => of(good, { rules: undefined })).toThrow(/without the frozen rules/);
  });
  test("a dry run works no figure out, and writes none, nor how many games moved; and a dry report of rows that hold them writes none", () => {
    const r = [runOf(mixed)], text = `${dryMarkdown(r, false, false).join("\n")}\n${JSON.stringify(dryData(r, false, false))}`;
    expect(r[0]!.rows.every((x) => x.figures === undefined)).toBe(true);
    expect(figuresOf(r)).toEqual([]);
    for (const m of MEASURES) expect(text).not.toContain(m);
    expect(text).not.toMatch(/"moved":|"figures":|"rows":|"games":/);
    expect(touchedList(r).map((t) => t.name).sort()).toEqual(["Rishkar's Expertise", "Stroke of Genius", "Syphon Mind", "Windfall"]);
    const dry = of(good, { dry: true, rules: undefined, port: "no --port" });
    expect([dry.pass, HAS.test(dry.markdown.join("\n")), HAS.test(JSON.stringify(dry.json))]).toEqual([true, false, false]);
  });
  test("a sound run writes the rules, the figures by kind, the commit, the DERIVE version, what is not covered, and that PASS is not the whole verdict", () => {
    const r = of(good), md = r.markdown.join("\n");
    expect([r.pass, HAS.test(md), HAS.test(JSON.stringify(r.json))]).toEqual([true, true, true]);
    expect((r.json as { measured: { rule: string }[] }).measured.map((g) => g.rule.split(" ")[0])).toEqual(["R4", "R5a", "R5b", "R5c"]);
    expect(r.json).toMatchObject({ commit: "abc1234", derive: 647, rules: frozen });
    for (const x of [/commit abc1234, DERIVE 647/, /PASS R6/, /R7/, /not the whole verdict/, /NOT COVERED\. .*printed power only/, /move it most/, /The size stated before any figure/, /Working cards the option adds per deck/]) expect(md).toMatch(x);
  });
  test("a rule that fails fails the run, with the figures written", () => {
    const r = of([madeUp("a", [XCARD], { moved: { "cards seen by T8": [-0.5, 1] } }), good[1]!]);
    expect([r.pass, HAS.test(r.markdown.join("\n"))]).toEqual([false, true]);
  });
});
