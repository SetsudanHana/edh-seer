/** HAND COUNTS AND WHEELS (#1993; owner ruling 2026-12-25). Real rows from Mongo at DERIVE 645 (`__fixtures__/wheel-cards.json`), some with another cost so that a small deck casts them; what is synthetic says so. */
import { readFileSync } from "node:fs";
import { afterAll, afterEach, beforeAll, describe, expect, test, vi } from "vitest";
import type { DeckCard } from "../../types.js";
import { opponentHandSize } from "../../goldfish.js";
import { planCard } from "./clause-plan.js";
import { ASSUMES_HANDS, COUNTS, countCheck, tell } from "./counts.js";
import { EV_DISCARD, EV_DRAW, EV_ENTERS, EV_GAIN_LIFE, EV_LOSE_LIFE } from "./events.js";
import { NOTHING_DIES } from "./half-card.js";
import { boardCheck, extraCheck, simulateLegacy, zoneCheck, type LegacyOptions } from "./legacy.js";
import { heldUpCheck } from "./legacy-support.js";
import { readCard, trustedCard } from "./more-triggers.js";
import { profitsFromDraws, type Punisher } from "./wheels.js";

vi.setConfig({ testTimeout: 60_000 });
const fx = JSON.parse(readFileSync(new URL("./__fixtures__/wheel-cards.json", import.meta.url), "utf8")) as Record<string, unknown>;
const real = (n: string, over: Record<string, unknown> = {}): DeckCard => { const d = structuredClone(fx[n]) as DeckCard; if (d === undefined) throw new Error(n); d.card = { ...d.card, ...over } as never; return d; };
const cheap = (n: string, over: Record<string, unknown> = {}): DeckCard => real(n, { manaCost: "{1}", manaValue: 1, ...over });
const times = (n: number, f: (i: number) => DeckCard): DeckCard[] => Array.from({ length: n }, (_, i) => f(i));
const COLOUR: Record<string, string> = { Island: "U", Swamp: "B", Mountain: "R", Plains: "W", Forest: "G" };
const land = (name: string): DeckCard => ({ card: { name, typeLine: `Basic Land — ${name}`, oracleText: `({T}: Add {${COLOUR[name]}}.)`, keywords: [], colors: [], colorIdentity: [COLOUR[name]], producedMana: [COLOUR[name]], manaValue: 0, manaCost: "", layout: "normal" }, tags: null }) as unknown as DeckCard;
/** A card with no text, castable for `cost` generic mana. */
const blank = (cost: number, name = `Blank ${cost}`) => (i: number): DeckCard => ({ card: { name: `${name} ${i}`, typeLine: "Sorcery", oracleText: "", keywords: [], colors: [], colorIdentity: [], manaValue: cost, manaCost: `{${cost}}`, layout: "normal" }, tags: null }) as unknown as DeckCard;
const dear = blank(15, "Dear");

type Trace = Parameters<NonNullable<LegacyOptions["clauseTrace"]>>[0];
interface Use { trial: number; turn: number; card: string; why: string; thrown: string[]; drew: number }
interface Played { ev: Trace[]; uses: Use[] }
const play = (deck: DeckCard[], extra: Partial<LegacyOptions> = {}): Played => {
  const ev: Trace[] = [], uses: Use[] = [];
  countCheck.seen = (w) => uses.push(w);
  simulateLegacy(deck, { answers: new Set<string>(), protection: new Set<string>(), trials: 60, turns: 8, seed: 5, holdUp: 0, mulligan: false, memoCheck: true, reportUnhandled: true, clauseTrace: (e) => ev.push(e), ...extra });
  countCheck.seen = null;
  return { ev, uses };
};
/** A land's own "enters tapped unless ..." is the land path's, so it is no clause that refuses the card. */
const plan = (dc: DeckCard, commander = false) => planCard(readCard(dc), commander, dc.card.typeLine === "Land" ? "check" : undefined, NOTHING_DIES);
/** Each run of a clause: its first step's trace, what it discarded, drew and did to our life. */
const runs = (ev: Trace[], id: string): { at: Trace; discards: number; draws: number; events: Trace[] }[] => {
  const out: { at: Trace; discards: number; draws: number; events: Trace[] }[] = [];
  let cur: (typeof out)[number] | undefined, steps = 0;
  const want = plan(real(id.split("#")[0]!)).run.find((d) => d.id === id)!.steps.length;
  for (const e of ev) {
    if (e.kind === "step" && e.clause === id) { if (cur === undefined || steps === want) { cur = { at: e, discards: 0, draws: 0, events: [] }; out.push(cur); steps = 0; } steps++; }
    else if (cur !== undefined && e.kind === "emit" && [EV_DRAW, EV_DISCARD, EV_LOSE_LIFE, EV_GAIN_LIFE].includes(e.event)) { cur.events.push(e); if (e.event === EV_DRAW) cur.draws++; if (e.event === EV_DISCARD) cur.discards++; }
    else if (e.kind !== "discard" && e.kind !== "fire" && !(e.kind === "step" && e.clause === id)) cur = undefined;
  }
  return out;
};
const deckOf = (dc: () => DeckCard, filler: (i: number) => DeckCard = dear, basic = "Island", more: DeckCard[] = []): DeckCard[] => [...times(8, dc), ...more, ...times(28, () => land(basic)), ...times(24, filler)];

beforeAll(() => { for (const c of [countCheck, extraCheck, boardCheck, zoneCheck, heldUpCheck]) c.on = true; });
afterAll(() => { for (const c of [countCheck, extraCheck, boardCheck, zoneCheck, heldUpCheck]) c.on = false; });
// NO WHEEL THROWS AWAY A CARD WE COULD CAST NOW, in any deck of this file (`castable`: `why` names what the turn never casts by itself).
afterEach(() => { countCheck.seen = null; const left = countCheck.castable.splice(0); expect(left.filter((c) => c.why === undefined)).toEqual([]); });

describe("which clauses run", () => {
  const hand = { count: "hand" }, all = { op: "discard", amount: hand };
  test.each<[string, number, unknown[], Record<string, unknown>]>([
    ["Windfall", 1, [all, { op: "draw", amount: { count: "most-discarded" } }], { wheel: true, each: true, assumes: ASSUMES_HANDS }],
    ["Jace's Archivist", 1, [all, { op: "draw", amount: { count: "most-discarded" } }], { wheel: true, each: true, assumes: ASSUMES_HANDS }],
    ["Magus of the Wheel", 1, [all, { op: "draw", amount: { fixed: 7 } }], { wheel: true, each: true }],
    ["Reforge the Soul", 1, [all, { op: "draw", amount: { fixed: 7 } }], { wheel: true, each: true }],
    ["Dark Deal", 1, [all, { op: "draw", amount: { count: "discarded", plus: -1 } }], { wheel: true, each: true }],
    ["Decaying Time Loop", 1, [all, { op: "draw", amount: { count: "discarded" } }], { wheel: true }],
    ["Snort", 1, [{ ...all, may: true }, { op: "draw", amount: { fixed: 5 }, may: true }], { wheel: true, each: true, may: true }],
    ["Ox of Agonas", 1, [all, { op: "draw", amount: { fixed: 3 } }], { wheel: true }],
    ["Ancient Excavation", 1, [{ op: "draw", amount: hand }, { op: "discard", amount: { count: "drawn" } }], {}],
    ["Castle Locthwain", 3, [{ op: "draw", amount: { fixed: 1 } }, { op: "lose-life", amount: hand }], {}],
    ["Vislor Turlough", 2, [{ op: "draw", amount: { fixed: 1 } }, { op: "lose-life", amount: hand }], {}],
  ])("%s #%i", (name, clause, steps, flags) => {
    const d = plan(real(name)).run.find((x) => x.clause === clause)!;
    expect(d.steps).toEqual(steps);
    expect(d.counted).toBe(true);
    expect({ wheel: d.wheel, each: d.each, assumes: d.assumes, may: d.may }).toEqual({ wheel: undefined, each: undefined, assumes: undefined, may: false, ...flags });
    expect(planCard(trustedCard(real(name)), false, undefined, NOTHING_DIES).run.some((x) => x.clause === clause)).toBe(false);
  });
  test("how many we would throw away, or when, is a choice nobody has ruled on: refused in the words it had", () => {
    expect(plan(real("Celes, Rune Knight")).run.some((d) => d.clause === 1)).toBe(false);
    expect(plan(real("Celes, Rune Knight")).reasons.get(1)).toBe("later: counted amount");
    expect(plan(real("Forgotten Creation")).reasons.get(2)).toBe("link: if-did");
  });
  test("a trigger that throws the hand away when nobody asked is not run, nor is a commander's as it enters", () => {
    expect(plan(real("Ox of Agonas"), true).reasons.get(1)).toBe("wheel: a commander that throws the hand away as it enters");
    const upkeep = real("Ox of Agonas"), u = upkeep.tags!.units!.find((x) => x.clause === 1)!;
    u.trigger = { events: ["upkeep"], actor: "you" };
    expect(plan(upkeep).reasons.get(1)).toBe("wheel: a trigger that throws the hand away");
  });
  test("each count says how true it is", () => expect(COUNTS).toEqual({
    paid: "exact", opponents: "exact", hand: "exact", "to-seven": "exact", discarded: "exact", drawn: "exact", "most-discarded": "assumed", "opponent-hand": "assumed", "hand-behind": "assumed", "colors-spent": "exact", "graveyard-creatures": "exact", "opponent-top": "assumed", islands: "exact", "commander-mana-value": "exact",
    // The real board's is that or more: no counter, anthem or star is counted.
    "greatest-power": "floor", "greatest-power-nonhuman": "floor", "target-power": "floor", "own-power": "floor", "greatest-mana-value": "floor", "greatest-mana-value-artifact": "floor", "greatest-mana-value-historic": "floor",
  }));
});

describe("the count", () => {
  test("Windfall never counts itself, and draws the most a player threw away", () => {
    const { ev, uses } = play(deckOf(() => cheap("Windfall"))), r = runs(ev, "Windfall#1");
    expect(r.length).toBeGreaterThan(60);
    expect(uses).toHaveLength(r.length);
    for (const [i, x] of r.entries()) {
      // The hand as the spell resolves: it has left it.
      expect(x.discards).toBe(x.at.hand);
      expect(uses[i]!.thrown).toHaveLength(x.discards);
      expect(x.draws).toBe(Math.max(x.discards, opponentHandSize(x.at.turn)));
    }
    expect(r.some((x) => x.draws === x.discards && x.draws > opponentHandSize(x.at.turn)) || r.some((x) => x.discards === opponentHandSize(x.at.turn))).toBe(true);
    expect(r.some((x) => x.draws > x.discards)).toBe(true);
  });
  test("after two plain spells of the turn the hand it throws away is the one they left", () => {
    // Blanks of {1}: the turn casts them first; the dear cards that stay make the hand bad.
    const { ev, uses } = play([...times(6, () => cheap("Windfall")), ...times(14, blank(1)), ...times(24, () => land("Island")), ...times(16, dear)]);
    const r = runs(ev, "Windfall#1");
    expect(r.length).toBeGreaterThan(40);
    for (const x of r) expect(x.discards).toBe(x.at.hand);
    const after = r.map((x) => ev.filter((e) => e.trial === x.at.trial && e.turn === x.at.turn && e.kind === "emit" && e.card.startsWith("Blank 1") && ev.indexOf(e) < ev.indexOf(x.at) && e.event !== EV_DRAW && e.event !== EV_DISCARD).length);
    expect(after.filter((n) => n >= 2).length).toBeGreaterThan(5);
    // What was cast is not thrown away, and nothing castable was left.
    for (const u of uses) expect(u.thrown.filter((c) => c.startsWith("Blank"))).toEqual([]);
  });
  test("cast in the draw step: a life for each card then in the hand, the one drawn among them (Union of the Third Path)", () => {
    const { ev } = play(deckOf(() => cheap("Union of the Third Path"), dear, "Plains")), r = runs(ev, "Union of the Third Path#1");
    expect(r.length).toBeGreaterThan(60);
    for (const x of r) { expect(x.events.map((e) => e.event)).toEqual([EV_DRAW, EV_GAIN_LIFE]); expect(x.events[1]!.life - x.at.life).toBe(x.at.hand + 1); }
  });
  test("in the plain step the cards already cast are still in the engine's hand, and are not counted (synthetic: Ox of Agonas gains a life for each card in the hand instead)", () => {
    const life = (): DeckCard => { const d = cheap("Ox of Agonas"); d.tags!.units!.find((x) => x.clause === 1)!.counted = { steps: [{ op: "gain-life", amount: { count: "hand" } }] }; return d; };
    const { ev } = play(deckOf(life, blank(1))), steps = ev.flatMap((e, i) => (e.kind === "step" && e.clause === "Ox of Agonas#1" ? [i] : []));
    let less = 0;
    for (const i of steps) { const n = ev[i + 1]!.life - ev[i]!.life; if (n < ev[i]!.hand) less++; expect(n).toBeLessThanOrEqual(ev[i]!.hand); }
    expect(steps.length).toBeGreaterThan(60);
    expect(less).toBeGreaterThan(40);
  });
  test("Castle Locthwain takes a life for each card in the hand AFTER the draw, and is not used below ten", () => {
    const { ev } = play([...times(8, () => real("Castle Locthwain")), ...times(24, () => land("Swamp")), ...times(28, dear)], { turns: 12 }), r = runs(ev, "Castle Locthwain#3");
    expect(r.length).toBeGreaterThan(60);
    for (const x of r) { expect(x.events.map((e) => e.event)).toEqual([EV_DRAW, EV_LOSE_LIFE]); expect(x.at.life - x.events[1]!.life).toBe(x.at.hand + 1); expect(x.events[1]!.life).toBeGreaterThanOrEqual(10); }
    // The floor binds: some game stops there while the mana is still made.
    const last = new Map<number, number>();
    for (const x of r) last.set(x.at.trial, x.events[1]!.life);
    expect([...last.values()].some((l) => l < 18)).toBe(true);
  });
  test("Ancient Excavation draws the hand and discards as many, itself in neither, after the other plays", () => {
    const { ev } = play(deckOf(() => cheap("Ancient Excavation"))), r = runs(ev, "Ancient Excavation#1");
    expect(r.length).toBeGreaterThan(60);
    for (const x of r) { expect(x.at.hand).toBeGreaterThan(0); expect(x.draws).toBe(x.at.hand); expect(x.discards).toBe(x.draws); }
  });
  test("told in advance: a wheel, a draw less than none, and what the steps before left", () => {
    const at = { hand: 3, oppHand: 5, discarded: 0, drawn: 0 }, of = (n: string) => tell(plan(real(n)).run[0]!.steps, at);
    expect(of("Windfall")).toEqual({ draws: 5, discards: 3, loses: 0, hand: 5, finds: 0, takes: 0 });
    expect(of("Dark Deal")).toEqual({ draws: 2, discards: 3, loses: 0, hand: 2, finds: 0, takes: 0 });
    expect(tell(plan(real("Dark Deal")).run[0]!.steps, { ...at, hand: 0 }).draws).toBe(0);
    expect(of("Ancient Excavation")).toEqual({ draws: 3, discards: 3, loses: 0, hand: 3, finds: 0, takes: 0 });
  });
});

describe("an ability that wheels", () => {
  test("Magus of the Wheel is given up, throws the hand away and draws seven", () => {
    const { ev, uses } = play(deckOf(() => cheap("Magus of the Wheel"), dear, "Mountain")), r = runs(ev, "Magus of the Wheel#1");
    expect(r.length).toBeGreaterThan(40);
    expect(uses.every((u) => u.card === "Magus of the Wheel" && u.why === "bad hand" && u.drew === 7)).toBe(true);
    for (const x of r) { expect(x.draws).toBe(7); expect(x.discards).toBe(x.at.hand); }
  });
  test("Jace's Archivist, used turn after turn", () => {
    const { ev } = play(deckOf(() => cheap("Jace's Archivist"))), r = runs(ev, "Jace's Archivist#1");
    expect(r.length).toBeGreaterThan(80);
    for (const x of r) expect(x.draws).toBe(Math.max(x.discards, opponentHandSize(x.at.turn)));
  });
});

describe("when we wheel (owner 2026-12-25)", () => {
  /** Every use throws away what the assertion allows. */
  const nonland = (u: Use): string[] => u.thrown.filter((c) => COLOUR[c] === undefined);
  const wheels = { spell: () => cheap("Windfall"), ability: () => cheap("Jace's Archivist") };
  // Spells of {6}: with five lands, or four and one in the hand, one is cast next turn.
  const six = blank(6, "Six");
  test.each(["spell", "ability"] as const)("held with a good hand and no permanent that punishes (%s)", (kind) => {
    const { ev, uses } = play(deckOf(wheels[kind], six));
    expect(uses.length).toBeGreaterThan(5);
    for (const u of uses) {
      expect(u.why).toBe("bad hand");
      // Lands out by turn t are at most t: a Six in the hand is castable next turn from turn five on when a land has come every turn.
      if (nonland(u).some((c) => c.startsWith("Six"))) expect(landsOut(ev, u) + (u.thrown.includes("Island") ? 1 : 0)).toBeLessThan(6);
    }
    // The same deck with cards that are never cast wheels far more in the late turns.
    const late = (p: Played): number => p.uses.filter((u) => u.turn >= 6).length;
    expect(late(play(deckOf(wheels[kind], dear)))).toBeGreaterThan(late({ ev, uses }) * 1.5);
  });
  test.each(["spell", "ability"] as const)("used with a good hand once a punisher is on the battlefield, and not while it is in the hand (%s)", (kind) => {
    const out = play(deckOf(wheels[kind], six, "Island", times(6, () => cheap("Underworld Dreams"))));
    const good = out.uses.filter((u) => u.why === "punisher" && nonland(u).some((c) => c.startsWith("Six")) && landsOut(out.ev, u) >= 5);
    expect(good.length).toBeGreaterThan(5);
    // Its printed {B}{B}{B} is never paid with Islands: it stays in the hand, or is thrown away.
    const held = play(deckOf(wheels[kind], six, "Island", times(6, () => real("Underworld Dreams"))));
    expect(held.uses.length).toBeGreaterThan(5);
    expect(held.uses.some((u) => u.thrown.includes("Underworld Dreams"))).toBe(true);
    expect(held.uses.filter((u) => u.why === "punisher")).toEqual([]);
  });
  test("lands alone, or nothing, is a bad hand", () => {
    const { uses } = play([...times(12, () => cheap("Windfall")), ...times(48, () => land("Island"))]);
    expect(uses.length).toBeGreaterThan(60);
    expect(uses.some((u) => u.thrown.length > 0 && nonland(u).every((c) => c === "Windfall"))).toBe(true);
    expect(play([...times(20, () => cheap("Windfall")), ...times(18, () => land("Island")), ...times(22, blank(0, "Free"))]).uses.some((u) => u.thrown.length === 0)).toBe(true);
  });
  test("a held answer we can pay for is worth keeping, one we cannot is not", () => {
    // The answer needs its tags, or it is played as a blank and nothing is held.
    const with_ = (cost: string, mv: number, answers = new Set(["Murder"]), holdUp: 0 | "held" = 0): Played => play(deckOf(() => cheap("Windfall"), () => real("Murder", { manaCost: cost, manaValue: mv })), { answers, holdUp } as Partial<LegacyOptions>);
    for (const holdUp of [0, "held"] as const) {
      const cheapOne = with_("{1}", 1, undefined, holdUp), dearOne = with_("{15}", 15, undefined, holdUp);
      expect(cheapOne.uses.filter((u) => u.thrown.includes("Murder"))).toEqual([]);
      expect(dearOne.uses.filter((u) => u.thrown.includes("Murder")).length).toBeGreaterThan(40);
    }
    // Not held, the cheap one is cast and is no answer kept.
    expect(with_("{1}", 1, new Set()).uses.length).toBeGreaterThan(with_("{1}", 1).uses.length * 2);
  });
  test("Dark Deal gives back one card fewer: never for a bad hand, but with a punisher out", () => {
    expect(play(deckOf(() => cheap("Dark Deal"), dear, "Swamp")).uses).toEqual([]);
    const { ev, uses } = play(deckOf(() => cheap("Dark Deal"), dear, "Swamp", times(6, () => cheap("Underworld Dreams"))));
    expect(uses.length).toBeGreaterThan(20);
    expect(uses.every((u) => u.why === "punisher")).toBe(true);
    for (const x of runs(ev, "Dark Deal#1")) expect(x.draws).toBe(Math.max(0, x.discards - 1));
  });
  test("a wheel of ours alone, or one the opponents may refuse, punishes nobody", () => {
    for (const name of ["Decaying Time Loop", "Snort", "Ox of Agonas"]) {
      const { uses } = play(deckOf(() => cheap(name), dear, "Swamp", times(6, () => cheap("Underworld Dreams"))));
      // The Ox draws three, so it waits for a bad hand of three or fewer.
      expect(uses.length, name).toBeGreaterThan(name === "Ox of Agonas" ? 0 : 10);
      if (name === "Ox of Agonas") expect(uses.every((u) => u.thrown.length <= 3)).toBe(true);
      expect(uses.every((u) => u.why === "bad hand"), name).toBe(true);
    }
  });
  test("with instants held up the hand counted at the end of the turn is the hand of the cleanup", () => {
    const n = heldUpCheck.cleanups;
    for (const holdUp of [0, "held"] as const) for (const dc of [() => cheap("Windfall"), () => cheap("Jace's Archivist"), () => cheap("Ancient Excavation")])
      play([...times(8, dc), ...times(8, () => real("Murder")), ...times(4, () => cheap("Underworld Dreams")), ...times(24, () => land("Swamp")), ...times(16, blank(4))], { answers: new Set(["Murder"]), holdUp, heldManaUp: "perGame", cardsAvailable: "perGame", doNothing: "perGame" } as Partial<LegacyOptions>);
    expect(heldUpCheck.cleanups).toBeGreaterThan(n + 1000);
  });
});

describe("after an ability or a wheel the turn casts what it can (review of T4)", () => {
  const dreams = times(6, () => cheap("Underworld Dreams"));
  const isPlayed = (e: Trace): boolean => e.kind === "emit" && e.event !== EV_DRAW && e.event !== EV_DISCARD;
  /** The events of the turn after each wheel, up to the next one. */
  const after = (ev: Trace[], id: string): Trace[][] => { const at = runs(ev, id).map((x) => ev.indexOf(x.at)); return at.map((i, n) => ev.slice(i, at[n + 1]).filter((e) => e.trial === ev[i]!.trial && e.turn === ev[i]!.turn)); };
  test("a card a wheel draws is cast from the mana that is left, before the next wheel", () => {
    const { ev, uses } = play([...times(12, () => cheap("Windfall")), ...dreams, ...times(24, () => land("Island")), ...times(18, blank(1, "One"))]);
    expect(after(ev, "Windfall#1").filter((es) => es.some((e) => isPlayed(e) && e.card.startsWith("One"))).length).toBeGreaterThan(40);
    const second = uses.filter((u, i) => i > 0 && uses[i - 1]!.trial === u.trial && uses[i - 1]!.turn === u.turn);
    expect(second.length).toBeGreaterThan(20);
    // One {1} spell is payable whenever the wheel itself is.
    for (const u of second) expect(u.thrown.filter((c) => c.startsWith("One"))).toEqual([]);
  });
  test("a land it draws is played if the turn has had none, after a wheel spell and after an ability", () => {
    for (const name of ["Windfall", "Jace's Archivist"]) {
      const { ev } = play([...times(12, () => cheap(name)), ...times(18, () => land("Island")), ...times(30, dear)]);
      expect(after(ev, `${name}#1`).filter((es) => es.some((e) => e.kind === "emit" && e.event === EV_ENTERS && e.card === "Island")).length, name).toBeGreaterThan(10);
    }
  });
  test("the turn's other abilities come first (Castle Locthwain)", () => {
    const { ev } = play([...times(10, () => cheap("Windfall")), ...times(6, () => real("Castle Locthwain")), ...times(24, () => land("Swamp")), ...times(20, dear)]);
    let both = 0;
    for (const x of runs(ev, "Windfall#1")) {
      const i = ev.indexOf(x.at), same = (e: Trace): boolean => e.trial === x.at.trial && e.turn === x.at.turn;
      const later = ev.findIndex((e, k) => k > i && same(e) && e.kind === "step" && e.clause === "Castle Locthwain#3");
      // A land that enters after the wheel pays for one more.
      const entered = ev.some((e, k) => k > i && k < later && e.kind === "emit" && e.event === EV_ENTERS && (e.card === "Castle Locthwain" || e.card === "Swamp"));
      // So may a smaller hand, whose count of life is asked before each use.
      if (later >= 0 && x.at.life - (x.at.hand + 2) >= 10) expect(entered).toBe(true);
      if (ev.some((e, k) => k < i && same(e) && e.kind === "step" && e.clause === "Castle Locthwain#3")) both++;
    }
    expect(both).toBeGreaterThan(10);
  });
  test("so are a spell an ability draws before the first wheel, and a draw spell a wheel draws", () => {
    // `castable` (after each test) says that none of them is thrown away.
    const one = play([...times(6, () => cheap("Windfall")), ...times(8, () => real("Castle Locthwain")), ...dreams, ...times(24, () => land("Swamp")), ...times(16, blank(1, "One"))], { turns: 12, trials: 200 });
    const drew = runs(one.ev, "Castle Locthwain#3").map((x) => ({ trial: x.at.trial, turn: x.at.turn }));
    expect(one.uses.filter((u) => u.why === "punisher" && drew.some((d) => d.trial === u.trial && d.turn === u.turn)).length).toBeGreaterThan(5);
    const union = play([...times(10, () => cheap("Windfall")), ...dreams, ...times(24, () => land("Plains")), ...times(20, () => cheap("Union of the Third Path"))]);
    expect(union.uses.filter((u, i) => i > 0 && union.uses[i - 1]!.trial === u.trial && union.uses[i - 1]!.turn === u.turn).length).toBeGreaterThan(10);
  });
  test("an ability the turn can pay for only after a wheel is used in the same turn (Castle Locthwain, by a land the wheel draws or by the smaller count of its hand)", () => {
    const { ev } = play([...times(12, () => cheap("Windfall")), ...times(6, () => real("Castle Locthwain")), ...times(20, () => land("Swamp")), ...times(22, dear)], { turns: 12, trials: 300 });
    const used = after(ev, "Windfall#1").filter((es) => es.some((e) => e.kind === "step" && e.clause === "Castle Locthwain#3"));
    expect(used.length).toBeGreaterThan(3);
  });
  test("Ancient Excavation is not cast with no other card in the hand", () => {
    const { ev } = play([...times(12, () => cheap("Ancient Excavation")), ...times(24, () => land("Island")), ...times(24, blank(1, "One"))], { turns: 12, trials: 200 });
    const r = runs(ev, "Ancient Excavation#1");
    expect(r.length).toBeGreaterThan(20);
    expect(r.filter((x) => x.at.hand === 0)).toEqual([]);
  });
  test("a wheel in the hand is used before one of a permanent, which stays", () => {
    const { uses } = play([...times(8, () => cheap("Windfall")), ...times(8, () => cheap("Jace's Archivist")), ...dreams, ...times(28, () => land("Island")), ...times(10, dear)]);
    expect(uses.some((u) => u.card === "Windfall") && uses.some((u) => u.card === "Jace's Archivist")).toBe(true);
    expect(countCheck.castable.filter((c) => c.why === "wheel" && c.by !== "Windfall")).toEqual([]);
  });
  test("an instant that wheels is not cast at the end step before our turn (synthetic: Windfall, an instant)", () => {
    const { ev, uses } = play([...times(8, () => cheap("Windfall", { typeLine: "Instant" })), ...times(8, () => real("Murder", { manaCost: "{15}", manaValue: 15 })), ...times(28, () => land("Island")), ...times(16, blank(6, "Six"))], { answers: new Set(["Murder"]), holdUp: "held" } as Partial<LegacyOptions>);
    // `uses` are those of the main phase.
    expect(uses.length).toBeGreaterThan(10);
    expect(runs(ev, "Windfall#1")).toHaveLength(uses.length);
  });
});

describe("what makes a hand good", () => {
  const out = (ev: Trace[], u: Use, names: readonly string[]): number => ev.filter((e) => e.trial === u.trial && e.turn <= u.turn && e.kind === "emit" && e.event === EV_ENTERS && names.includes(e.card)).length;
  /** Those of them that entered after the turn's wheel. */
  const later = (ev: Trace[], u: Use, name: string): number => { const i = ev.findIndex((e) => e.trial === u.trial && e.turn === u.turn && e.kind === "step" && e.clause === "Windfall#1"); return ev.filter((e, k) => k > i && e.trial === u.trial && e.turn === u.turn && e.kind === "emit" && e.event === EV_ENTERS && e.card === name).length; };
  const has = (u: Use, name: string): boolean => u.thrown.some((c) => c.startsWith(name));
  const wind = times(8, () => cheap("Windfall"));
  test("a land that entered tapped makes mana next turn (Bojuka Bog)", () => {
    const three = (i: number): DeckCard => real("Murder", { name: `Three ${i}`, manaCost: "{2}{B}", manaValue: 3, typeLine: "Sorcery", oracleText: "" });
    const { ev, uses } = play([...wind, ...times(26, () => real("Bojuka Bog")), ...times(26, (i) => ({ ...three(i), tags: null }) as unknown as DeckCard)]);
    expect(uses.length).toBeGreaterThan(30);
    const first = uses.filter((u, i) => i === 0 || uses[i - 1]!.trial !== u.trial || uses[i - 1]!.turn !== u.turn);
    for (const u of first.filter((x) => has(x, "Three"))) { expect(out(ev, u, ["Bojuka Bog"]) - later(ev, u, "Bojuka Bog") + (has(u, "Bojuka Bog") ? 1 : 0)).toBeLessThan(3); }
  });
  test("the land of the hand brings its own colour and no other", () => {
    const { ev, uses } = play([...wind, ...times(28, () => land("Island")), ...times(24, (i) => { const d = blank(2, "Red")(i); (d.card as { manaCost: string }).manaCost = "{1}{R}"; return d; })]);
    // Two lands and more next turn, none of them red.
    expect(uses.filter((u) => has(u, "Red") && has(u, "Island") && out(ev, u, ["Island"]) >= 1).length).toBeGreaterThan(20);
  });
  test("a held answer the mana of this turn alone would pay for is kept (Lotus Cobra's, gone next turn)", () => {
    const { uses } = play([...times(8, () => cheap("Jace's Archivist")), ...times(10, () => cheap("Lotus Cobra")), ...times(20, () => land("Island")), ...times(22, (i) => real("Murder", { manaCost: `{${4 + (i % 4)}}`, manaValue: 4 + (i % 4) }))], { answers: new Set(["Murder"]) });
    expect(uses.length).toBeGreaterThan(20);
    expect(uses.every((u) => u.why === "bad hand")).toBe(true);
    expect(countCheck.castable.filter((c) => c.why === "held")).toEqual([]);
  });
  test("a spell whose additional cost we cannot pay is none (Village Rites with no creature)", () => {
    const { ev, uses } = play([...wind, ...times(28, () => land("Swamp")), ...times(24, () => real("Village Rites"))]);
    expect(uses.filter((u) => has(u, "Village Rites") && out(ev, u, ["Swamp"]) >= 1).length).toBeGreaterThan(40);
  });
  test("a ritual with nothing to pay for is none, and one that pays for another spell makes that one good", () => {
    const ritual = times(12, () => real("Dark Ritual")), lands = times(28, () => land("Swamp"));
    expect(play([...wind, ...lands, ...ritual, ...times(12, dear)]).uses.filter((u) => has(u, "Dark Ritual")).length).toBeGreaterThan(40);
    // {6}: a ritual adds two to the lands of next turn.
    const { ev, uses } = play([...wind, ...lands, ...ritual, ...times(12, blank(6, "Six"))]);
    const thrown = uses.filter((u) => has(u, "Six") && has(u, "Dark Ritual"));
    expect(thrown.length).toBeGreaterThan(5);
    for (const u of thrown) expect(out(ev, u, ["Swamp"]) - later(ev, u, "Swamp") + (has(u, "Swamp") ? 1 : 0) + 2 * u.thrown.filter((c) => c === "Dark Ritual").length).toBeLessThan(6);
  });
});

describe("what a punisher asks", () => {
  const six = blank(6, "Six"), punished = (p: Played): Use[] => p.uses.filter((u) => u.why === "punisher");
  test("Mind's Eye: its {1} is there once the wheel is paid for", () => {
    const p = play([...times(8, () => real("Windfall", { manaCost: "{3}", manaValue: 3 })), ...times(8, () => cheap("Mind's Eye")), ...times(26, () => land("Island")), ...times(18, six)]);
    expect(punished(p).length).toBeGreaterThan(10);
    for (const u of punished(p)) expect(landsOut(p.ev, u)).toBeGreaterThanOrEqual(4);
    // An ability's own tap is no mana of it: Jace's Archivist asks {U} and the Eye {1}.
    const a = play([...times(8, () => cheap("Jace's Archivist")), ...times(8, () => cheap("Mind's Eye")), ...times(26, () => land("Island")), ...times(18, six)]);
    expect(punished(a).length).toBeGreaterThan(10);
    for (const u of punished(a)) expect(landsOut(a.ev, u)).toBeGreaterThanOrEqual(2);
  });
  test("a fifth card: only a wheel that makes every opponent draw five (synthetic: Underworld Dreams; Dark Deal gives one fewer than they threw away)", () => {
    const fifth = times(6, () => cheap("Underworld Dreams", { oracleText: "Whenever an opponent draws their fifth card each turn, you draw a card." }));
    const p = play(deckOf(() => cheap("Dark Deal"), dear, "Swamp", fifth));
    expect(p.uses.length).toBeGreaterThan(10);
    for (const u of p.uses) expect(opponentHandSize(u.turn) - 1).toBeGreaterThanOrEqual(5);
    expect(opponentHandSize(8) - 1).toBeLessThan(5);
    // Windfall counts our own hand too: the greatest number any player threw away.
    for (const u of punished(play(deckOf(() => cheap("Windfall"), dear, "Swamp", fifth)))) expect(Math.max(opponentHandSize(u.turn), u.thrown.length)).toBeGreaterThanOrEqual(5);
  });
  test("Kederekt Parasite asks for a red permanent as we wheel", () => {
    const thing = (colour: string) => (): DeckCard => { const d = blank(1, "Thing")(0); Object.assign(d.card, { typeLine: "Artifact", colors: [colour], name: "Thing" }); return d; };
    const deck = (colour: string): DeckCard[] => [...times(8, () => cheap("Windfall")), ...times(8, () => cheap("Kederekt Parasite")), ...times(8, thing(colour)), ...times(24, () => land("Island")), ...times(12, six)];
    expect(punished(play(deck("U")))).toEqual([]);
    const { ev, uses } = play(deck("R")), red = uses.filter((u) => u.why === "punisher");
    expect(red.length).toBeGreaterThan(10);
    for (const u of red) for (const n of ["Thing", "Kederekt Parasite"]) expect(ev.some((e) => e.trial === u.trial && e.turn <= u.turn && e.kind === "emit" && e.event === EV_ENTERS && e.card === n)).toBe(true);
  });
  test("Smuggler's Share counts what they drew at the end step", () => expect(punished(play(deckOf(() => cheap("Windfall"), six, "Island", times(6, () => cheap("Smuggler's Share"))))).length).toBeGreaterThan(20));
});

describe("a turn that keeps its wheel, in the do-nothing series", () => {
  interface Series { doNothing: { nothingPayable: number[]; onlyHeldPayable: number[]; residual: number[]; residualCommander: number[] }; doNothingOther: { cards: string[] }[]; doNothingGames: number[][]; doNothingPayable: number[][]; landsInHandGames: { castable: number[][]; activations: number[][] } }
  const six = blank(6, "Six"), murder = times(6, () => real("Murder", { manaCost: "{2}", manaValue: 2 }));
  /** The series of a deck, and per turn and game whether anything was cast or used, read off the trace and the wheels used. */
  const series = (deck: DeckCard[], holdUp: 0 | "held"): Series & { ev: Trace[]; played: boolean[][] } => {
    const ev: Trace[] = [], played = times(8, () => times(60, () => false as never) as never) as unknown as boolean[][];
    countCheck.seen = (w) => { played[w.turn - 1]![w.trial] = true; };
    const r = simulateLegacy(deck, { clauseTrace: (e) => ev.push(e), answers: new Set(["Murder"]), protection: new Set<string>(), trials: 60, turns: 8, seed: 5, holdUp, mulligan: false, memoCheck: true, doNothing: "perGame", landsInHand: "perGame" } as LegacyOptions) as unknown as Series;
    countCheck.seen = null;
    for (const e of ev) if (e.kind === "emit" && e.card !== "" && COLOUR[e.card] === undefined && e.event !== EV_DRAW && e.event !== EV_DISCARD) played[e.turn - 1]![e.trial] = true;
    return { ...r, ev, played };
  };
  const arms = (["Windfall", "Jace's Archivist"] as const).flatMap((name) => ([0, "held"] as const).flatMap((holdUp) => [false, true].map((answers) => ({ name, holdUp, answers }))));
  test.each(arms)("a turn that casts and uses nothing is in exactly one series ($name, hold-up $holdUp, held answers $answers)", ({ name, holdUp, answers }) => {
    const r = series(deckOf(() => cheap(name), six, "Island", answers ? murder : []), holdUp), dn = r.doNothing;
    let kept = 0;
    for (let k = 0; k < 8; k++) {
      const idle = r.played[k]!.filter((p) => !p).length;
      expect(dn.nothingPayable[k]! + dn.onlyHeldPayable[k]! + dn.residual[k]!, `turn ${k + 1}`).toBe(idle);
      r.doNothingGames[k]!.forEach((code, t) => {
        const could = r.doNothingPayable[k]![t] === 1, n = r.landsInHandGames.castable[k]![t]! + r.landsInHandGames.activations[k]![t]!;
        expect(code === 0, `game ${t} turn ${k + 1}`).toBe(r.played[k]![t]);
        expect(could).toBe(n > 0);
        if (code !== 0) expect(code === 1).toBe(!could);
        if (code === 3) kept++;
      });
    }
    if (!answers) expect(kept).toBeGreaterThan(name === "Windfall" ? 4 : 20);
    // No gap of the policy, and no commander.
    expect(dn.residualCommander).toEqual(Array(8).fill(0));
    expect(r.doNothingOther).toEqual([]);
  });
  test("with a held answer payable beside the wheel the turn is one of held cards alone", () => {
    for (const name of ["Windfall", "Jace's Archivist"]) {
      const r = series(deckOf(() => cheap(name), six, "Island", murder), 0);
      let both = 0;
      r.doNothingGames.forEach((row, k) => row.forEach((code, t) => { if (code === 2 && r.landsInHandGames.castable[k]![t]! + r.landsInHandGames.activations[k]![t]! >= 2) both++; }));
      expect(both, name).toBeGreaterThan(5);
    }
  });
});
/** The lands on the battlefield as the wheel of `u` is used. */
function landsOut(ev: Trace[], u: Use): number { return ev.filter((e) => e.trial === u.trial && e.turn <= u.turn && e.kind === "emit" && e.event === EV_ENTERS && COLOUR[e.card] !== undefined).length; }

describe("a permanent that works for us when an opponent draws", () => {
  test.each(["Underworld Dreams", "Nekusar, the Mindrazer", "Faerie Mastermind", "Tataru Taru"])("%s", (n) => expect(profitsFromDraws(real(n).card)).toBeDefined());
  const card = (oracleText: string, typeLine = "Enchantment"): DeckCard["card"] => ({ ...land("Island").card, name: "Some Card", typeLine, oracleText }) as DeckCard["card"];
  test.each([
    "Whenever a player draws a card, that player loses 2 life unless they pay {2}.", "If an opponent would draw a card except the first one they draw in each of their draw steps, instead you create a Treasure token.",
    "Whenever an opponent draws their second card each turn, put a +1/+1 counter on this creature.", "Whenever an opponent draws a card, you may pay {1}. If you do, draw a card.", "Whenever an opponent draws a card during your turn, create a 1/1 blue Faerie creature token with flying.",
    "Whenever an opponent draws a card, that player may pay {2}. If the player doesn't, you create a Treasure token.",
  ])("it does: %s", (t) => expect(profitsFromDraws(card(t))).toBeDefined());
  test.each([
    // It hurts us, helps the one who draws, hears our own draws, waits for a turn that is not ours, or asks what we cannot answer.
    "Whenever a player draws a card, you lose 2 life.", "Whenever an opponent draws a card, that player gains 1 life.", "Whenever you draw a card, each opponent loses 1 life.", "Whenever a player draws their second card each turn, that player exiles the top card of their library.",
    "Whenever an opponent who controls an artifact named Wedding Ring draws a card during their turn, you draw a card.", "Whenever an opponent draws a card, if you control three or more artifacts, you draw a card.", "Whenever an opponent draws a card, if you have no cards in hand, you draw a card.", "Whenever an opponent draws a card, if you control a red permanent, that player gains 1 life.",
    "At the beginning of each end step, that player loses the game for each opponent who drew two or more cards this turn.", "At the beginning of each opponent's end step, draw a card for each opponent who drew two or more cards this turn.",
    "At the beginning of each player's draw step, that player draws an additional card.", "If a player would draw a card, that player skips that draw instead.", "You get an emblem with \"Whenever an opponent draws a card, this emblem deals 1 damage to them.\"", "Whenever an opponent draws a card, that player draws a card.",
  ])("it does not: %s", (t) => expect(profitsFromDraws(card(t))).toBeUndefined());
  test.each<[string, Punisher]>([
    ["Underworld Dreams", { least: 1 }], ["Faerie Mastermind", { least: 2 }], ["Mind's Eye", { least: 1, pay: 1 }], ["Smuggler's Share", { least: 2 }], ["Kederekt Parasite", { least: 1, needs: { colour: "red", type: "permanent" } }],
  ])("from which card on, and what it asks: %s", (n, want) => expect(profitsFromDraws(real(n).card)).toEqual(want));
  test.each<[string, Punisher]>([
    ["Whenever an opponent draws their third card each turn, you draw a card.", { least: 3 }], ["At the beginning of your end step, create a Treasure token for each opponent who drew three or more cards this turn.", { least: 3 }],
    ["If an opponent would draw two or more cards, instead you and that player each draw a card.", { least: 2 }], ["Whenever an opponent draws a card, if you control a blue creature, you draw a card.", { least: 1, needs: { colour: "blue", type: "creature" } }],
  ])("the same rule: %s", (t, want) => expect(profitsFromDraws(card(t))).toEqual(want));
});
