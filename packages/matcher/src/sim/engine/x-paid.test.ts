/** X PAID under `countedAmounts` (#1993; owner ruling 2026-12-25): an X spell that draws cards or finds lands is cast last in the turn, for all the mana that is left, once X is 3 or more; every other X spell is cast at X = 1 as before. Real rows from Mongo at DERIVE 647 (`__fixtures__/x-paid-cards.json`), some with another cost so that a small deck casts them; what is synthetic says so. */
import { readFileSync } from "node:fs";
import { afterAll, afterEach, beforeAll, describe, expect, test, vi } from "vitest";
import type { DeckCard } from "../../types.js";
import { planCard } from "./clause-plan.js";
import { LEAST, countCheck, tell } from "./counts.js";
import { EV_CAST, EV_DISCARD, EV_DRAW, EV_ENTERS, EV_LOSE_LIFE } from "./events.js";
import { NOTHING_DIES } from "./half-card.js";
import { boardCheck, extraCheck, simulateLegacy, zoneCheck, type LegacyOptions } from "./legacy.js";
import { heldUpCheck } from "./legacy-support.js";
import { cardReader, xInCost } from "./more-triggers.js";

vi.setConfig({ testTimeout: 60_000 });
const fx = JSON.parse(readFileSync(new URL("./__fixtures__/x-paid-cards.json", import.meta.url), "utf8")) as Record<string, unknown>;
const real = (n: string, over: Record<string, unknown> = {}): DeckCard => { const d = structuredClone(fx[n]) as DeckCard; if (d === undefined) throw new Error(n); d.card = { ...d.card, ...over } as never; return d; };
const times = (n: number, f: (i: number) => DeckCard): DeckCard[] => Array.from({ length: n }, (_, i) => f(i));
const COLOUR: Record<string, string> = { Island: "U", Swamp: "B", Mountain: "R", Plains: "W", Forest: "G" };
const land = (name: string): DeckCard => ({ card: { name, typeLine: `Basic Land — ${name}`, oracleText: `({T}: Add {${COLOUR[name]}}.)`, keywords: [], colors: [], colorIdentity: [COLOUR[name]], producedMana: [COLOUR[name]], manaValue: 0, manaCost: "", layout: "normal" }, tags: null }) as unknown as DeckCard;
/** A Forest that is no basic land (synthetic): it pays, and no search for a basic finds it. */
const grove = (i: number): DeckCard => { const d = land("Forest"); d.card = { ...d.card, name: `Grove ${i}`, typeLine: "Land — Forest" } as never; return d; };
const blank = (cost: number, name = `Blank ${cost}`) => (i: number): DeckCard => ({ card: { name: `${name} ${i}`, typeLine: "Sorcery", oracleText: "", keywords: [], colors: [], colorIdentity: [], manaValue: cost, manaCost: `{${cost}}`, layout: "normal" }, tags: null }) as unknown as DeckCard;
/** Never payable, with any number of rings. */
const dear = blank(60, "Dear");

type Trace = Parameters<NonNullable<LegacyOptions["clauseTrace"]>>[0];
const play = (deck: DeckCard[], extra: Partial<LegacyOptions> = {}): { ev: Trace[]; r: ReturnType<typeof simulateLegacy> } => {
  const ev: Trace[] = [];
  const r = simulateLegacy(deck, { answers: new Set<string>(), protection: new Set<string>(), trials: 60, turns: 9, seed: 5, holdUp: 0, mulligan: false, memoCheck: true, reportUnhandled: true, countedAmounts: true, clauseTrace: (e) => ev.push(e), ...extra });
  return { ev, r };
};
const plan = (dc: DeckCard, on = true) => planCard(cardReader(on)(dc), false, undefined, NOTHING_DIES);
interface Run { trial: number; turn: number; draws: number; discards: number; life: number; at: number; lands: number }
/** Each run of the one clause: what it drew and discarded, and the lands on the battlefield. */
const runs = (ev: Trace[], id: string): Run[] => {
  const out: Run[] = [], n = plan(real(id.split("#")[0]!)).run.find((d) => d.id === id)!.steps.length;
  let k = 0, on = false, lands = 0, game = -1;
  ev.forEach((e, at) => {
    if (e.turn !== out.at(-1)?.turn) on = false;
    if (e.trial !== game) { game = e.trial; lands = 0; }
    if (e.kind === "emit" && e.event === EV_ENTERS && COLOUR[e.card] !== undefined) lands++;
    if (e.kind === "step" && e.clause === id) { if (k % n === 0) out.push({ trial: e.trial, turn: e.turn, draws: 0, discards: 0, life: e.life, at, lands }); k++; on = true; }
    else if (on && e.kind === "emit" && e.event === EV_DRAW) out.at(-1)!.draws++;
    else if (on && e.kind === "emit" && e.event === EV_DISCARD) { out.at(-1)!.discards++; on = false; }
    else if (on && e.kind === "emit" && e.event === EV_LOSE_LIFE) out.at(-1)!.life = e.life;
    else if (e.kind !== "discard" && e.kind !== "fire" && !(e.kind === "emit" && e.event !== EV_CAST)) on = false;
  });
  return out;
};
const ofTurn = (ev: Trace[], r: Run): Trace[] => ev.filter((e) => e.trial === r.trial && e.turn === r.turn);
const deckOf = (dc: () => DeckCard, basic: string, filler: (i: number) => DeckCard = dear, more: DeckCard[] = [], n = 8): DeckCard[] => [...times(n, dc), ...more, ...times(28, () => land(basic)), ...times(32 - n - more.length + 0, filler)];

beforeAll(() => { for (const c of [countCheck, extraCheck, boardCheck, zoneCheck, heldUpCheck]) c.on = true; });
afterAll(() => { for (const c of [countCheck, extraCheck, boardCheck, zoneCheck, heldUpCheck]) c.on = false; });
afterEach(() => { countCheck.castable.splice(0); });

describe("which clauses run", () => {
  const X = { x: true };
  test.each<[string, number, unknown[], number]>([
    ["Pull from Tomorrow", 1, [{ op: "draw", amount: X }, { op: "discard", amount: { fixed: 1 } }], 1],
    ["Blue Sun's Zenith", 1, [{ op: "draw", amount: X }, { op: "shuffle", object: "self", to: "library" }], 1],
    ["Stroke of Genius", 1, [{ op: "draw", amount: X }], 1],
    ["Damnable Pact", 1, [{ op: "draw", amount: X }, { op: "lose-life", amount: X }], 1],
    ["Sphinx's Revelation", 1, [{ op: "gain-life", amount: X }, { op: "draw", amount: X }], 1],
    ["Universal Surveillance", 2, [{ op: "draw", amount: X }], 1],
    ["Skyscribing", 1, [{ op: "draw", amount: X }], 1],
    ["Sporocyst", 3, [{ op: "search", amount: X, upTo: true, to: "battlefield", object: { control: "you", token: null, type: "land", basic: true } }, { op: "put", to: "battlefield", state: { tapped: true } }, { op: "shuffle" }], 2],
  ])("%s #%i", (name, clause, steps, x) => {
    const d = plan(real(name)).run.find((y) => y.clause === clause)!;
    expect(d.steps).toMatchObject(steps);
    expect(d.steps.length).toBe(steps.length);
    expect(d.x).toBe(x);
    expect(plan(real(name), false).run.some((y) => y.clause === clause)).toBe(false);
  });
  // Half of X, a card for the graveyard as a cost, an ability's X, another X on the back, words nobody reads; and a tutor's "mana value X or less", which is no number of cards.
  test.each(["Hydroid Krasis", "Skeletal Scrying", "Bruce Banner // The Incredible Hulk", "Dirgur Focusmage // Braingeyser", "Expansion // Explosion", "West Coast Expansion", "Finale of Revelation", "Occult Epiphany", "Green Sun's Zenith", "Whir of Invention"])("%s does not", (name) => {
    expect(plan(real(name)).run.filter((d) => d.x !== undefined || d.steps.some((s) => s.op === "draw"))).toEqual([]);
  });
  test("a card with no {X} in its cost has no X to pay (synthetic cost)", () => expect(plan(real("Pull from Tomorrow", { manaCost: "{1}{U}{U}" })).run).toEqual([]));
  test("told in advance, asked with the X of the moment", () => {
    const steps = plan(real("Damnable Pact")).run[0]!.steps, at = { hand: 2, oppHand: 4, discarded: 0, drawn: 0 };
    expect(tell(steps, { ...at, x: 5 })).toMatchObject({ draws: 5, loses: 5, hand: 7 });
    expect(tell(steps, { ...at, x: 0 })).toMatchObject({ draws: 0, loses: 0 });
    expect([xInCost(real("Sporocyst")), xInCost(real("Stroke of Genius")), xInCost(real("Hydroid Krasis"))]).toEqual([2, 1, 1]);
  });
});

describe("all the mana that is left, for three or more", () => {
  test("Pull from Tomorrow with seven lands and nothing else draws five and discards one", () => {
    const { ev } = play(deckOf(() => real("Pull from Tomorrow"), "Island")), r = runs(ev, "Pull from Tomorrow#1");
    expect(r.length).toBeGreaterThan(40);
    for (const x of r) { expect(x.draws).toBe(x.lands - 2); expect(x.discards).toBe(1); expect(x.draws).toBeGreaterThanOrEqual(LEAST); }
    expect(r.some((x) => x.lands === 7 && x.draws === 5)).toBe(true);
  });
  test("with X = 2 it is held: no game casts it from four lands", () => {
    const { ev } = play(deckOf(() => real("Pull from Tomorrow"), "Island"), { turns: 4 });
    expect(runs(ev, "Pull from Tomorrow#1")).toEqual([]);
    expect(ev.some((e) => e.kind === "emit" && e.event === EV_CAST && e.card === "Pull from Tomorrow")).toBe(false);
  });
  test("the turn's other spells come first, and X is what they leave", () => {
    const { ev } = play(deckOf(() => real("Pull from Tomorrow"), "Island", blank(2, "Two"))), r = runs(ev, "Pull from Tomorrow#1");
    let both = 0;
    for (const x of r) {
      const twos = ofTurn(ev, x).filter((e) => e.kind === "emit" && e.event === EV_CAST && e.card.startsWith("Two"));
      expect(twos.every((e) => ev.indexOf(e) < x.at)).toBe(true);
      expect(x.draws).toBe(x.lands - 2 - 2 * twos.length);
      if (twos.length > 0) both++;
    }
    expect(both).toBeGreaterThan(5);
  });
  test("the colours of the rest of the cost are paid: {U}{U} from two Islands among Forests, and never from one", () => {
    const deck = [...times(8, () => real("Pull from Tomorrow")), ...times(9, () => land("Island")), ...times(22, () => land("Forest")), ...times(21, dear)], { ev } = play(deck);
    const r = runs(ev, "Pull from Tomorrow#1");
    expect(r.length).toBeGreaterThan(15);
    for (const x of r) {
      expect(x.draws).toBe(x.lands - 2);
      expect(ev.slice(0, x.at).filter((e) => e.trial === x.trial && e.kind === "emit" && e.event === EV_ENTERS && e.card === "Island").length).toBeGreaterThanOrEqual(2);
    }
  });
  test("a source of two mana goes into X whole (Sol Ring)", () => {
    const { ev } = play(deckOf(() => real("Pull from Tomorrow"), "Island", dear, times(8, () => real("Sol Ring")))), r = runs(ev, "Pull from Tomorrow#1");
    const rings = (x: Run): number => ev.slice(0, x.at).filter((e) => e.trial === x.trial && e.kind === "emit" && e.event === EV_ENTERS && e.card === "Sol Ring").length;
    // A ring cast this turn cost one land, and its own two are there.
    const cast = (x: Run): number => ofTurn(ev, x).filter((e) => ev.indexOf(e) < x.at && e.kind === "emit" && e.event === EV_ENTERS && e.card === "Sol Ring").length;
    expect(r.filter((x) => rings(x) > 0).length).toBeGreaterThan(20);
    // The first of its turn: a second one, from a ring and a land the first drew, has what is left. (Late in a long game the library holds fewer cards than that.)
    for (const [i, x] of r.entries()) if (r[i - 1]?.trial !== x.trial || r[i - 1]!.turn !== x.turn) expect(x.draws).toBe(Math.min(ev[x.at]!.lib, x.lands + 2 * rings(x) - cast(x) - 2));
  });
  test("no more cards than the library holds, and no life below ten (Damnable Pact)", () => {
    const small = play([...times(6, () => real("Pull from Tomorrow")), ...times(12, () => land("Island"))], { turns: 14 });
    for (const x of runs(small.ev, "Pull from Tomorrow#1")) expect(x.draws).toBeLessThanOrEqual(small.ev[x.at]!.lib);
    const pact = play(deckOf(() => real("Damnable Pact", { manaCost: "{X}{B}" }), "Swamp", dear, times(8, () => real("Sol Ring")), 14), { turns: 14 }), r = runs(pact.ev, "Damnable Pact#1");
    expect(r.length).toBeGreaterThan(60);
    expect(Math.min(...r.map((x) => x.life))).toBe(10);
  });
  test("an X land search with {X}{X} in its cost: two mana for each land it finds (Sporocyst)", () => {
    const { ev } = play(deckOf(() => real("Sporocyst"), "Forest")), at = ev.flatMap((e, i) => (e.kind === "emit" && e.event === EV_ENTERS && e.card === "Sporocyst" ? [i] : []));
    expect(at.length).toBeGreaterThan(10);
    for (const i of at) {
      const before = ev.slice(0, i).filter((e) => e.trial === ev[i]!.trial && e.kind === "emit" && e.event === EV_ENTERS && e.card === "Forest").length;
      const found = ev.slice(i).filter((e) => e.trial === ev[i]!.trial && e.turn === ev[i]!.turn && e.kind === "emit" && e.event === EV_ENTERS && e.card === "Forest").length;
      expect(found).toBe(Math.floor((before - 1) / 2));
      expect(found).toBeGreaterThanOrEqual(3);
    }
  });
  test("Blue Sun's Zenith goes back into the library", () => {
    const { ev } = play([...times(1, () => real("Blue Sun's Zenith", { manaCost: "{X}{U}" })), ...times(17, () => land("Island"))], { turns: 14, trials: 40 }), r = runs(ev, "Blue Sun's Zenith#1");
    expect(r.length).toBeGreaterThan(20);
    // The one copy of the deck is cast again in the same game.
    expect(new Set(r.map((x) => x.trial)).size).toBeLessThan(r.length);
  });
  test("an X spell that neither draws nor finds lands still goes at X = 1", () => {
    for (const name of ["Whir of Invention", "Green Sun's Zenith"]) {
      const cast = (on: boolean): string[] => play(deckOf(() => real(name), name === "Whir of Invention" ? "Island" : "Forest", blank(3)), { countedAmounts: on }).ev.map((e) => `${e.trial}.${e.turn}.${e.kind}.${e.event}.${e.card}`);
      expect(cast(true), name).toEqual(cast(false));
      expect(cast(true).length).toBeGreaterThan(0);
    }
  });
  test("the turn goes on after it: a land it drew is played if the turn has had none", () => {
    const { ev } = play([...times(10, () => real("Pull from Tomorrow", { manaCost: "{X}{U}" })), ...times(12, () => real("Sol Ring")), ...times(14, () => land("Island")), ...times(24, dear)]);
    const after = runs(ev, "Pull from Tomorrow#1").filter((x) => ofTurn(ev, x).some((e) => ev.indexOf(e) > x.at && e.kind === "emit" && e.event === EV_ENTERS && e.card === "Island"));
    expect(after.length).toBeGreaterThan(5);
  });
  test("without the option the spell is what it was", () => {
    expect(runs(play(deckOf(() => real("Pull from Tomorrow"), "Island"), { countedAmounts: false }).ev, "Pull from Tomorrow#1")).toEqual([]);
  });
});

describe("a commander with an X (Gadwick, the Wizened)", () => {
  const GADWICK = "Gadwick, the Wizened#1", boss = (over: Record<string, unknown> = {}): Partial<LegacyOptions> => ({ alsoPrice: [real("Gadwick, the Wizened", over)] });
  const cast = (ev: Trace[], n = "Gadwick, the Wizened"): number[] => ev.flatMap((e, i) => (e.kind === "emit" && e.event === EV_CAST && e.card === n ? [i] : []));
  test("waits in the command zone for three, and draws the X that was paid", () => {
    const { ev } = play([...times(30, () => land("Island")), ...times(30, dear)], boss()), r = runs(ev, GADWICK);
    expect(r.length).toBeGreaterThan(40);
    expect(cast(ev).length).toBe(r.length);
    for (const x of r) { expect(x.draws).toBe(x.lands - 3); expect(x.draws).toBeGreaterThanOrEqual(LEAST); }
    expect(new Set(r.map((x) => x.trial)).size).toBe(r.length);
  });
  test("with five lands in play at the most it stays there", () => {
    const { ev } = play([...times(30, () => land("Island")), ...times(30, dear)], { ...boss(), turns: 5 });
    expect(cast(ev)).toEqual([]);
  });
  test("the hand's other spells come first, and X is what they leave", () => {
    const { ev } = play([...times(30, () => land("Island")), ...times(30, blank(1, "One"))], { ...boss(), turns: 12 }), r = runs(ev, GADWICK);
    let both = 0;
    for (const x of r) {
      const ones = ofTurn(ev, x).filter((e) => ev.indexOf(e) < x.at && e.kind === "emit" && e.event === EV_CAST && e.card.startsWith("One")).length;
      expect(x.draws).toBe(x.lands - 3 - ones);
      if (ones > 0) both++;
    }
    expect(both).toBeGreaterThan(5);
  });
  test("beside an X spell of the hand the cheaper goes first, and each draws its own X", () => {
    // Hands that nearly always hold one: a commander of three more waits behind it all game, one of the same cost goes first.
    const deck = [...times(30, () => real("Pull from Tomorrow", { manaCost: "{X}{U}", manaValue: 1 })), ...times(30, () => land("Island"))];
    const count = (over: Record<string, unknown>): { boss: number; hand: number } => { const { ev } = play(deck, boss(over)), b = runs(ev, GADWICK), h = runs(ev, "Pull from Tomorrow#1"); for (const x of [...b, ...h]) expect(x.draws).toBeGreaterThanOrEqual(LEAST); return { boss: b.length, hand: h.length }; };
    const dearer = count({}), same = count({ manaCost: "{X}{U}", manaValue: 1 });
    expect(same.boss).toBeGreaterThan(50);
    expect(dearer.boss).toBeLessThan(10);
    expect(dearer.hand).toBeGreaterThan(100);
  });
  test("it is no plain spell of the hand, and a turn that keeps it names no gap", () => {
    interface Series { plainCast: number[][]; doNothing: { residualCommander: number[] }; doNothingOther: { cards: string[] }[]; doNothingGames: number[][] }
    const { ev, r } = play([...times(30, () => land("Island")), ...times(30, dear)], { ...boss(), doNothing: "perGame" } as Partial<LegacyOptions>), s = r as unknown as Series;
    expect(cast(ev).length).toBeGreaterThan(40);
    expect(s.plainCast.at(-1)!.reduce((n, games, k) => n + games * k, 0)).toBe(0);
    expect(s.doNothing.residualCommander).toEqual(Array(9).fill(0));
    expect(s.doNothingOther).toEqual([]);
    // Payable at X = 1 from four lands on, and kept on purpose.
    expect(s.doNothingGames[4]!.filter((code) => code === 3).length).toBeGreaterThan(20);
  });
  test("the mana an answer needs is not spent on its X", () => {
    const spent = (holdUp: 0 | "held"): { all: number; into: number } => {
      const at = new Set<string>(), out = { all: 0, into: 0 };
      play([...times(8, () => real("Counterspell")), ...times(30, () => land("Island")), ...times(22, dear)], { ...boss(), holdUp, answers: new Set(["Counterspell"]), clauseTrace: (e) => { if (e.kind === "step" && e.clause === GADWICK) at.add(`${e.trial}.${e.turn}`); }, holdTrace: (g) => { if (!at.has(`${g.trial}.${g.turn}`) || (holdUp === "held" && (g.heldInstants.length === 0 || g.under))) return; out.all++; if (g.steps.reduce((n, s) => n + s.pips.length, 0) > g.landsOnBoard - 2) out.into++; } });
      return out;
    };
    const held = spent("held"), greedy = spent(0);
    expect(held.all).toBeGreaterThan(5);
    expect(held.into).toBe(0);
    expect(greedy.into).toBeGreaterThan(5);
  });
  test("without the option it is cast as before", () => expect(runs(play([...times(30, () => land("Island")), ...times(30, dear)], { ...boss(), countedAmounts: false }).ev, GADWICK)).toEqual([]));
});

describe("no more lands than the library still holds", () => {
  const sporocysts = (basics: number): { ev: Trace[]; r: number } => { const { ev } = play([...times(8, () => real("Sporocyst")), ...times(basics, () => land("Forest")), ...times(36 - basics, grove), ...times(16, dear)]); return { ev, r: ev.filter((e) => e.kind === "emit" && e.event === EV_CAST && e.card === "Sporocyst").length }; };
  test.each([0, 1, 2])("Sporocyst with %i basic land(s) in the deck is never cast for its search", (basics) => expect(sporocysts(basics).r).toBe(0));
  test("nor does it save a hand from a wheel then", () => {
    // Seven or eight lands pay for X = 3, and none was searched for yet.
    const thrown = (basics: number): number => {
      let n = 0;
      const lands = new Map<number, number>();
      countCheck.seen = (w) => { if (w.thrown.includes("Sporocyst") && !w.thrown.some((c) => /Forest|Grove/.test(c)) && [7, 8].includes(lands.get(w.trial) ?? 0)) n++; };
      play([...times(8, () => real("Sporocyst")), ...times(12, () => real("Windfall", { manaCost: "{G}", manaValue: 1 })), ...times(basics, () => land("Forest")), ...times(30 - basics, grove), ...times(10, dear)], { turns: 12, trials: 100, clauseTrace: (e) => { if (e.kind === "emit" && e.event === EV_ENTERS && /^(?:Forest|Grove)/.test(e.card)) lands.set(e.trial, (lands.get(e.trial) ?? 0) + 1); } });
      countCheck.seen = null;
      return n;
    };
    expect(thrown(0)).toBeGreaterThan(5);
    expect(thrown(30)).toBe(0);
  });
  test("with four, X is no more than those left, and all of X is found", () => {
    const { ev, r } = sporocysts(4), before = { ...countCheck.x };
    expect(r).toBeGreaterThan(5);
    let most = 0;
    ev.forEach((e, i) => {
      if (e.kind !== "emit" || e.event !== EV_ENTERS || e.card !== "Sporocyst") return;
      const found = ev.slice(i).filter((x) => x.trial === e.trial && x.turn === e.turn && x.kind === "emit" && x.event === EV_ENTERS && x.card === "Forest").length;
      expect(found).toBeGreaterThanOrEqual(LEAST);
      most = Math.max(most, found);
    });
    expect(most).toBeLessThanOrEqual(4);
    expect(before.casts).toBeGreaterThan(0);
  });
});

describe("before a wheel, never after", () => {
  type Use = Parameters<NonNullable<typeof countCheck.seen>>[0];
  const wheels = (deck: DeckCard[], extra: Partial<LegacyOptions> = {}): { ev: Trace[]; seen: Use[] } => { const seen: Use[] = []; countCheck.seen = (w) => seen.push(w); const { ev } = play(deck, extra); countCheck.seen = null; return { ev, seen }; };
  const pull = (): DeckCard => real("Pull from Tomorrow", { manaCost: "{X}{U}" }), windfall = (): DeckCard => real("Windfall", { manaCost: "{U}", manaValue: 1 });
  test("a wheel wanted whatever the hand is, for an opponent's draws, comes after X too", () => {
    const { ev, seen } = wheels(deckOf(pull, "Island", dear, [...times(8, windfall), ...times(8, () => real("Underworld Dreams", { manaCost: "{U}", manaValue: 1 }))]));
    expect(seen.filter((w) => w.why === "punisher").length).toBeGreaterThan(20);
    expect(countCheck.castable.filter((c) => c.card === "Pull from Tomorrow" && c.why !== "too few")).toEqual([]);
    expect(runs(ev, "Pull from Tomorrow#1").length).toBeGreaterThan(10);
  });
  test("an X spell the next turn could not cast for three saves no hand from a wheel", () => {
    const { ev, seen } = wheels(deckOf(() => real("Pull from Tomorrow"), "Island", dear, times(12, windfall)), { trials: 200 }), lands = (w: Use): number => ev.filter((e) => e.trial === w.trial && e.turn <= w.turn && e.kind === "emit" && e.event === EV_ENTERS && e.card === "Island").length;
    const young = seen.filter((w) => w.thrown.includes("Pull from Tomorrow") && w.thrown.every((n) => n !== "Island") && lands(w) >= 3 && lands(w) <= 4);
    expect(young.length).toBeGreaterThan(5);
  });
  test("the wheel throws away no X spell that could be cast, and X comes first", () => {
    const seen: { trial: number; turn: number; thrown: string[] }[] = [];
    countCheck.seen = (w) => seen.push(w);
    const { ev } = play(deckOf(() => real("Pull from Tomorrow", { manaCost: "{X}{U}" }), "Island", dear, times(10, () => real("Windfall", { manaCost: "{U}", manaValue: 1 }))));
    countCheck.seen = null;
    expect(seen.length).toBeGreaterThan(20);
    // Every card thrown away was asked; an X spell among them could not be cast for three.
    expect(countCheck.castable.filter((c) => c.card === "Pull from Tomorrow" && c.why !== "too few")).toEqual([]);
    expect(runs(ev, "Pull from Tomorrow#1").length).toBeGreaterThan(10);
  });
});

describe("a card held for its X, in the do-nothing series", () => {
  interface Series { doNothing: { nothingPayable: number[]; onlyHeldPayable: number[]; residual: number[]; residualCommander: number[] }; doNothingOther: { cards: string[] }[]; doNothingGames: number[][]; landsInHandGames: { castable: number[][] } }
  test.each([0, "held"] as const)("the turns that play nothing add up, and no card is named (hold-up %s)", (holdUp) => {
    const { ev, r } = play(deckOf(() => real("Pull from Tomorrow"), "Island"), { holdUp, doNothing: "perGame", landsInHand: "perGame" } as Partial<LegacyOptions>), s = r as unknown as Series;
    const played = new Set(runs(ev, "Pull from Tomorrow#1").map((x) => `${x.trial}.${x.turn - 1}`));
    let kept = 0;
    s.doNothingGames.forEach((row, k) => {
      expect(s.doNothing.nothingPayable[k]! + s.doNothing.onlyHeldPayable[k]! + s.doNothing.residual[k]!).toBe(row.filter((_, t) => !played.has(`${t}.${k}`)).length);
      row.forEach((code, t) => { const n = s.landsInHandGames.castable[k]![t]!; expect(code).toBe(played.has(`${t}.${k}`) ? 0 : n > 0 ? 3 : 1); if (code === 3) kept++; });
    });
    expect(kept).toBeGreaterThan(20);
    expect(s.doNothing.residualCommander).toEqual(Array(9).fill(0));
    expect(s.doNothingOther).toEqual([]);
  });
});

describe("the arm that holds an answer up", () => {
  /** What the X spell drew, in the main phase and at the end step before our turn, and whether an answer could still be paid as the main phase ended. */
  const arm = (name: string, holdUp: 0 | "held", over: Record<string, unknown> = {}) => {
    const ends = new Map<string, { lands: number; held: boolean; under: boolean; spent: number }>(), deck = [...times(8, () => real(name, over)), ...times(8, () => real("Counterspell")), ...times(28, () => land("Island")), ...times(16, dear)];
    let ended = "";
    const main: Run[] = [], end: Run[] = [], ev: Trace[] = [], at: string[] = [];
    play(deck, { holdUp, answers: new Set(["Counterspell"]), holdTrace: (g) => { ended = `${g.trial}.${g.turn}`; ends.set(ended, { lands: g.landsOnBoard, held: g.heldInstants.length > 0, under: g.under, spent: g.steps.reduce((n, s) => n + s.pips.length, 0) }); }, clauseTrace: (e) => { ev.push(e); at.push(ended); } });
    for (const r of runs(ev, `${name}#1`)) (at[r.at] === `${r.trial}.${r.turn}` ? end : main).push(r);
    return { main, end, ends };
  };
  test("the mana the answer needs is never spent on X in our own turn", () => {
    for (const name of ["Pull from Tomorrow", "Damnable Pact"]) {
      const { main, ends } = arm(name, "held", name === "Damnable Pact" ? { manaCost: "{X}{U}{U}" } : {});
      let kept = 0;
      for (const r of main) { const e = ends.get(`${r.trial}.${r.turn}`)!; if (e.held && !e.under) { kept++; expect(e.spent).toBeLessThanOrEqual(e.lands - 2); } }
      expect(kept, name).toBeGreaterThan(3);
      const greedy = arm(name, 0, name === "Damnable Pact" ? { manaCost: "{X}{U}{U}" } : {});
      expect(greedy.main.filter((r) => { const e = greedy.ends.get(`${r.trial}.${r.turn}`)!; return e.spent > e.lands - 2; }).length, name).toBeGreaterThan(20);
    }
  });
  test("an instant X draw takes the end step before our turn, for all the mana there is and three at least; a sorcery does not", () => {
    const zenith = arm("Pull from Tomorrow", "held"), pact = arm("Damnable Pact", "held", { manaCost: "{X}{U}{U}" });
    expect(zenith.end.length).toBeGreaterThan(20);
    for (const r of zenith.end) { const e = zenith.ends.get(`${r.trial}.${r.turn}`)!; expect(r.draws).toBeGreaterThanOrEqual(LEAST); if (e.spent === 0) expect(r.draws).toBe(e.lands - 2); }
    expect(zenith.end.filter((r) => zenith.ends.get(`${r.trial}.${r.turn}`)!.spent === 0).length).toBeGreaterThan(10);
    expect(pact.end).toEqual([]);
    expect(arm("Pull from Tomorrow", 0).end).toEqual([]);
  });
});

describe("the end step before our turn", () => {
  test("every cast of an X spell is in the row of plain spells once, whichever step it was cast in", () => {
    const row = (holdUp: 0 | "held"): { end: number; main: number } => {
      const deck = [...times(8, () => real("Pull from Tomorrow")), ...times(8, () => real("Counterspell")), ...times(28, () => land("Island")), ...times(16, dear)], at: { turn: number; end: boolean }[] = [];
      let ended = "";
      const { r } = play(deck, { holdUp, answers: new Set(["Counterspell"]), holdTrace: (g) => { ended = `${g.trial}.${g.turn}`; }, clauseTrace: (e) => { if (e.kind === "emit" && e.event === EV_CAST) at.push({ turn: e.turn, end: ended === `${e.trial}.${e.turn}` }); } });
      (r as unknown as { plainCast: number[][] }).plainCast.forEach((games, k) => expect(games.reduce((n, g, casts) => n + g * casts, 0), `turn ${k + 1}`).toBe(at.filter((x) => x.turn <= k + 1).length));
      return { end: at.filter((x) => x.end).length, main: at.filter((x) => !x.end).length };
    };
    const held = row("held"), greedy = row(0);
    expect(held.end).toBeGreaterThan(20);
    expect(greedy.end).toBe(0);
    expect(greedy.main).toBeGreaterThan(20);
  });
  test("an ability that draws there comes before the X spell, which takes all that is left (Spectral Sailor)", () => {
    // Synthetic: once each turn, so that it leaves mana for X at all.
    const sailor = (): DeckCard => { const d = real("Spectral Sailor"); d.tags!.units = d.tags!.units!.map((u) => (u.clause === 3 ? { ...u, limits: { perTurn: 1 } } : u)) as never; return d; };
    const deck = [...times(8, () => real("Pull from Tomorrow", { manaCost: "{X}{U}", manaValue: 1 })), ...times(8, sailor), ...times(8, () => real("Counterspell", { manaCost: "{6}{U}{U}", manaValue: 8 })), ...times(8, () => real("Sol Ring")), ...times(28, () => land("Island"))], seen = new Map<string, string[]>(), out = new Map<number, number>();
    let ended = "";
    play(deck, { holdUp: "held", turns: 12, answers: new Set(["Counterspell"]), holdTrace: (g) => { ended = `${g.trial}.${g.turn}`; }, clauseTrace: (e) => { const k = `${e.trial}.${e.turn}`; if (e.kind === "emit" && e.event === EV_ENTERS && e.card === "Spectral Sailor" && !out.has(e.trial)) out.set(e.trial, e.turn); if (e.kind === "step" && ended === k && (e.clause === "Spectral Sailor#3" || e.clause === "Pull from Tomorrow#1")) seen.set(k, [...(seen.get(k) ?? []), e.clause]); } });
    // Whenever a Sailor stood there first, the turn's end opens with it: what pays for X = 3 pays for its ability.
    const both = [...seen].filter(([k, l]) => { const [trial, turn] = k.split(".").map(Number); return l.includes("Pull from Tomorrow#1") && (out.get(trial!) ?? 99) < turn!; });
    expect(both.length).toBeGreaterThan(5);
    for (const [k, l] of both) expect(l[0], k).toBe("Spectral Sailor#3");
  });
});

describe("the rough mana count of the turn", () => {
  test("an X spell cast at X = 1 costs its {X} too", () => {
    // Synthetic: a draw of two with an {X} nobody reads, cast in the draw step at X = 1, the step the count is read after.
    const two = (): DeckCard => real("Counsel of the Soratami", { manaCost: "{X}{U}", manaValue: 1 });
    const pools = (on: boolean): number[] => { const out: number[] = []; play([...times(20, two), ...times(28, () => land("Island")), ...times(12, dear)], { countedAmounts: on, trials: 20, turns: 6, observe: (o: { pool: number; made: number; landsOnBoard: number; hand: readonly { name: string }[] }) => out.push(o.pool) } as unknown as Partial<LegacyOptions>); return out; };
    const on = pools(true), off = pools(false);
    expect(on.every((n) => n >= 0)).toBe(true);
    expect(on.length).toBe(off.length);
    expect(on.some((n, i) => n < off[i]!)).toBe(true);
    expect(on.every((n, i) => n <= off[i]!)).toBe(true);
  });
});
