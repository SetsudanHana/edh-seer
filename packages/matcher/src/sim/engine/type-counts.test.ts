/** HOW MANY PERMANENTS OF A KIND WE CONTROL, as the number a clause moves (#1993; the option `tokens`): "draw a card for each creature you control", "3 life for each artifact you control". Real rows, derived by this tree (`__fixtures__/type-count-cards.json`), some with another cost so that a small deck casts them; what is synthetic says so. */
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, test, vi } from "vitest";
import type { DeckCard } from "../../types.js";
import { planCard } from "./clause-plan.js";
import { LEAST, countCheck, numberOf, type TypeCount } from "./counts.js";
import { EV_CREATE_TOKEN, EV_DRAW, EV_ENTERS, EV_GAIN_LIFE, EV_LEAVES, EV_LOSE_LIFE, EV_SACRIFICE } from "./events.js";
import { NOTHING_DIES } from "./half-card.js";
import { LATE_TOKEN, boardCheck, extraCheck, simulateLegacy, tokenCheck, zoneCheck, type LegacyOptions } from "./legacy.js";
import { heldUpCheck } from "./legacy-support.js";
import { cardFacts, creatureTypesOf, printedMost, readCard, readCounting, worthOf } from "./more-triggers.js";
import { tokenCardOf, withTokens } from "./tokens.js";

vi.setConfig({ testTimeout: 60_000 });
const load = (f: string): Record<string, unknown> => JSON.parse(readFileSync(new URL(`./__fixtures__/${f}`, import.meta.url), "utf8")) as Record<string, unknown>;
const fx = { ...load("creature-token-cards.json"), ...load("token-cards.json"), ...load("type-count-cards.json") };
const real = (n: string, over: Record<string, unknown> = {}): DeckCard => { const d = structuredClone(fx[n]) as DeckCard; if (d === undefined) throw new Error(n); d.card = { ...d.card, ...over } as never; return d; };
const at = (n: string, cost: number, over: Record<string, unknown> = {}) => (): DeckCard => real(n, { manaCost: `{${cost}}`, manaValue: cost, ...over });
const times = (n: number, f: (i: number) => DeckCard): DeckCard[] => Array.from({ length: n }, (_, i) => f(i));
/** So many of the real card, each for one mana of any kind. */
const cheap = (n: number, name: string, over: Record<string, unknown> = {}): DeckCard[] => times(n, at(name, 1, over));
const swamps = (n: number): DeckCard[] => times(n, () => real("Swamp"));
const ours = (f: Partial<TypeCount>): TypeCount => ({ control: "you", token: null, ...f });

type Trace = Parameters<NonNullable<LegacyOptions["clauseTrace"]>>[0];
const options = (extra: Partial<LegacyOptions> = {}): LegacyOptions => ({ answers: new Set<string>(), protection: new Set<string>(), trials: 80, turns: 8, seed: 5, holdUp: 0, mulligan: false, memoCheck: true, tokens: true, ...extra });
const play = (deck: DeckCard[], extra: Partial<LegacyOptions> = {}): Trace[] => { const ev: Trace[] = []; simulateLegacy(deck, options({ clauseTrace: (e) => ev.push(e), ...extra })); return ev; };
const plan = (dc: DeckCard, tokens = true): ReturnType<typeof planCard> => planCard(tokens ? withTokens([readCounting(dc)])[0]! : readCard(dc), false, undefined, NOTHING_DIES);
interface Use { trial: number; turn: number; draws: number; gained: number; lost: number; /** The cards in the library as it begins. */ lib: number; out: string[] }
/** Each use of the clause: the cards it draws, the life it moves, and the names of what is out as it begins (cards and tokens). */
function uses(ev: Trace[], id: string): Use[] {
  const all: Use[] = [], [name, clause] = id.split("#"), n = plan(real(name!)).run.find((d) => d.clause === Number(clause))!.steps.length;
  let out: string[] = [], trial = -1, open: Use | undefined, life = 40, steps = 0;
  for (const e of ev) {
    if (e.trial !== trial) { trial = e.trial; out = []; open = undefined; life = 40; }
    const mine = e.kind === "step" && e.clause === id;
    // It ends with its last step's cards and life: at another step or event, and at the next turn.
    if (open !== undefined && (e.turn !== open.turn || (mine ? steps === n : e.kind === "step" || (e.kind === "emit" && ![EV_DRAW, EV_GAIN_LIFE, EV_LOSE_LIFE].includes(e.event))))) open = undefined;
    if (mine && open === undefined) { open = { trial, turn: e.turn, draws: 0, gained: 0, lost: 0, lib: e.lib, out: [...out] }; all.push(open); steps = 0; }
    if (mine) steps++;
    if (e.kind === "emit" && e.event === EV_ENTERS) out.push(e.card);
    if (e.kind === "emit" && e.event === EV_LEAVES) out.splice(out.indexOf(e.card), 1);
    if (open !== undefined && e.kind === "emit" && e.event === EV_DRAW) open.draws++;
    if (open !== undefined && e.life > life) open.gained += e.life - life;
    if (open !== undefined && e.life < life) open.lost += life - e.life;
    life = e.life;
  }
  return all;
}
const has = (out: string[], re: RegExp): number => out.filter((n) => re.test(n)).length;

beforeAll(() => { for (const c of [countCheck, extraCheck, boardCheck, zoneCheck, heldUpCheck, tokenCheck]) c.on = true; });
afterAll(() => { for (const c of [countCheck, extraCheck, boardCheck, zoneCheck, heldUpCheck, tokenCheck]) c.on = false; });

describe("which clauses run", () => {
  test.each<[string, number, string, true | undefined]>([
    ["Shamanic Revelation", 1, "draw", true], ["Shamanic Revelation", 2, "gain-life", undefined], ["Distant Melody", 1, "draw", true], ["Collective Unconscious", 1, "draw", true], ["Camaraderie", 1, "gain-life,draw", true],
    ["Be'lakor, the Dark Master", 2, "draw,lose-life", true], ["Champion of Dusk", 1, "draw,lose-life", true], ["Earthshaker Dreadmaw", 2, "draw", true], ["Regal Force", 1, "draw", true], ["Honden of Seeing Winds", 1, "draw", true],
    ["Inspiring Call", 1, "draw", true], ["Armorcraft Judge", 1, "draw", true], ["Filigree Angel", 2, "gain-life", undefined], ["Tomb of the Spirit Dragon", 2, "gain-life", undefined], ["Riptide Director", 1, "draw", true], ["Intelligence Bobblehead", 2, "draw", true],
  ])("%s #%i, with the option alone", (name, clause, ops, least) => {
    const d = plan(real(name)).run.find((x) => x.clause === clause)!, off = plan(real(name), false);
    expect([d.steps.map((s) => s.op).join(), d.least, d.counted]).toEqual([ops, least, true]);
    expect(off.ran.has(clause)).toBe(false);
    expect(off.reasons.get(clause)).toMatch(/^(?:link: for-each|later: counted amount|op: modify-pt)$/);
  });
  test("what the clause does beside its number and nobody plays is a row of the not-run list, on the clause itself", () => {
    const left = (name: string): unknown => plan(real(name)).run.find((d) => d.clause === 1)!.leftOut;
    expect([left("Inspiring Call"), left("Camaraderie"), left("Shamanic Revelation")]).toEqual([[{ clause: 1, reason: "unit: grant-ability" }], [{ clause: 1, reason: "unit: modify-pt" }], undefined]);
    // A clause read for every run (synthetic: a fixed number in place of the count) says nothing new.
    const fixed = real("Camaraderie");
    (fixed.tags!.units as never as { counted: object }[])[0]!.counted = { steps: [{ op: "draw", amount: { fixed: 1 } }] };
    expect(plan(fixed).run.map((d) => [d.steps.length, d.leftOut])).toEqual([[1, undefined]]);
    const rows = simulateLegacy([...times(4, () => real("Inspiring Call")), ...swamps(30)], options({ trials: 1, reportUnhandled: true })).unhandled!;
    expect(rows.map((r) => [r.card, r.clause, r.reason, r.class])).toEqual([["Inspiring Call", 1, "unit: grant-ability", "benefit"]]);
    expect(rows[0]!.sentence).toMatch(/^Draw a card for each .*indestructible until end of turn\./);
  });
});

describe("what is counted", () => {
  const creature = ours({ type: "creature" }), god = real("Erebos, God of the Dead");
  test("a kind, a subtype, a colour, no colour; what is a creature only at times is none, a changeling is every type", () => {
    const elf = real("Elvish Warrior"), any = real("Woodland Changeling"), golem = real("Stone Golem"), car = real("Smuggler's Copter"), aura = real("Rancor");
    const worth = (f: TypeCount): unknown[] => [elf, any, golem, car, aura, god].map((dc) => worthOf(f, dc));
    const _ = undefined;
    expect(worth(creature)).toEqual([1, 1, 1, _, _, _]);
    expect(worth(ours({ subtype: "elf" }))).toEqual([1, 1, _, _, _, _]);
    expect(worth(ours({ subtype: "vehicle" }))).toEqual([_, _, _, 1, _, _]);
    expect(worth(ours({ type: "creature", colors: ["G"] }))).toEqual([1, 1, _, _, _, _]);
    expect(worth(ours({ type: "creature", notColors: ["W", "U", "B", "R", "G"] }))).toEqual([_, _, 1, _, _, _]);
    expect(worth(ours({ type: "permanent", notType: ["creature"] }))).toEqual([_, _, _, 1, 1, 1]);
    // The power itself, 3 too: the run asks whether it is enough, with the counters it has. A star is no number, so never "4 or greater" (a card too few).
    const four = ours({ type: "creature", stats: [{ metric: "power", op: "gte", value: 4 }] });
    expect(["5", "4", "3", "*"].map((power) => worthOf(four, real("Golden Bear", { power })))).toEqual([5, 4, 3, undefined]);
  });
  test("a token is asked as a card is", () => {
    const treasure = tokenCardOf("treasure");
    expect([ours({ type: "artifact" }), ours({ subtype: "treasure" }), ours({ type: "permanent" }), ours({ type: "artifact", token: true }), ours({ type: "artifact", token: false }), creature].map((f) => worthOf(f, treasure))).toEqual([1, 1, 1, 1, undefined, undefined]);
    expect(worthOf(ours({ type: "artifact", token: false }), real("Darksteel Relic"))).toBe(1);
    expect(worthOf(ours({ type: "artifact", token: true }), real("Darksteel Relic"))).toBeUndefined();
  });
  test("... and a creature token too", () => {
    const token = (n: string, clause: number): DeckCard => tokenCardOf(plan(real(n)).run.find((d) => d.clause === clause)!.steps.find((x) => x.op === "create")!.token!), insect = token("Hornet Queen", 2), elf = token("Imperious Perfect", 2), any = token("Maskwood Nexus", 2), beast = token("Rampaging Baloths", 2), thopter = token("Whirler Rogue", 1), _ = undefined;
    const worth = (f: Partial<TypeCount>): unknown[] => [insect, elf, any, beast, thopter].map((dc) => worthOf(ours(f), dc));
    expect(worth({ type: "creature" })).toEqual([1, 1, 1, 1, 1]);
    expect(worth({ type: "creature", token: false })).toEqual([_, _, _, _, _]);
    expect(worth({ type: "creature", token: true })).toEqual([1, 1, 1, 1, 1]);
    expect(worth({ subtype: "elf" })).toEqual([_, 1, 1, _, _]);
    expect(worth({ type: "artifact" })).toEqual([_, _, _, _, 1]);
    expect(worth({ type: "creature", colors: ["U"] })).toEqual([_, _, 1, _, _]);
    expect(worth({ type: "creature", notColors: ["W", "U", "B", "R", "G"] })).toEqual([_, _, _, _, 1]);
    expect(worth({ type: "creature", stats: [{ metric: "power", op: "gte", value: 4 }] })).toEqual([1, 1, 2, 4, 1]);
    expect([insect, elf, any].map((dc) => creatureTypesOf(dc))).toEqual([["insect"], ["elf", "warrior"], "all"]);
  });
  test("the creature types a card is of", () => {
    expect(creatureTypesOf(real("Elvish Warrior"))).toEqual(["elf", "warrior"]);
    expect(creatureTypesOf(real("Woodland Changeling"))).toBe("all");
    expect(creatureTypesOf(real("Smuggler's Copter"))).toEqual([]);
    expect(creatureTypesOf(god)).toEqual([]);
  });
  test("every real row of the fixtures is of the types its line prints, each once", () => {
    // Derive's row lists the types of the type line again: a list of both had each type twice, and the best type of the board two for each creature.
    let n = 0;
    for (const name of Object.keys(fx)) {
      const dc = real(name), [left, right] = dc.card.typeLine!.split(" — ");
      if (!/Creature/.test(left!) || dc.tags?.characteristics?.creatureOnlyIf === true || dc.card.keywords?.includes("Changeling") === true || name === "Stonework Packbeast") continue;
      expect(creatureTypesOf(dc), name).toEqual(right!.toLowerCase().split(" "));
      expect(cardFacts(dc).subtypes, name).toEqual(right!.toLowerCase().split(" "));
      n++;
    }
    expect(n).toBeGreaterThan(20);
  });
  test("a card that says it is also a Cleric, Rogue, Warrior, and Wizard is each of them, in the count and in the check of it (Stonework Packbeast)", () => {
    const beast = real("Stonework Packbeast"), types = ["beast", "cleric", "rogue", "warrior", "wizard"];
    expect([...creatureTypesOf(beast)].sort()).toEqual(types);
    expect(types.map((t) => [worthOf(ours({ subtype: t }), beast), printedMost(ours({ subtype: t }), [beast.card])])).toEqual(types.map(() => [1, 1]));
    expect(printedMost(ours({ type: "permanent", chosenType: true }), [beast.card, real("Fugitive Wizard").card, real("Elvish Warrior").card])).toBe(2);
    // A name with a title is cut short in the text (Burakos, Party Leader; synthetic here).
    expect(printedMost(ours({ subtype: "wizard" }), [{ ...beast.card, name: "Stonework Packbeast, Party Leader" }])).toBe(1);
    // What the text says of another object, or of no type, is none of its own.
    const says = (oracleText: string): number[] => ["orc", "wizard"].map((t) => printedMost(ours({ subtype: t }), [{ ...beast.card, oracleText }]));
    expect([says("Amass Orcs 1. It's also an Orc."), says("Other creatures are Orcs. Stonework Packbeast is a Wizard at heart."), says("Stonework Packbeast is also an Orc. Draw a card for each Wizard you control.")]).toEqual([[0, 0], [0, 0], [1, 0]]);
    // `countCheck` throws where the two do not agree.
    const director = uses(play([...times(6, at("Riptide Director", 1)), ...cheap(10, "Stonework Packbeast"), ...times(24, () => real("Island"))], { turns: 9 }), "Riptide Director#1"), melody = uses(play([...times(6, at("Distant Melody", 2)), ...cheap(7, "Stonework Packbeast"), ...cheap(7, "Fugitive Wizard"), ...swamps(24)]), "Distant Melody#1");
    expect([director.length > 20, melody.length > 20]).toEqual([true, true]);
    for (const u of director) expect(u.draws).toBe(has(u.out, /^(?:Stonework|Riptide)/));
    for (const u of melody) expect(u.draws).toBe(has(u.out, /^(?:Stonework|Fugitive)/));
  });
  test("the count again from the printed type lines (`countCheck`): the most there can be", () => {
    const board = ["Elvish Warrior", "Grizzled Outrider", "Grizzly Bears", "Woodland Changeling", "Darksteel Relic", "Stone Golem"].map((n) => real(n).card), most = (f: Partial<TypeCount>): number => printedMost(ours(f), board), best: Partial<TypeCount> = { type: "permanent", chosenType: true };
    expect([most(best), most({ subtype: "elf" }), most({ subtype: "equipment" }), most({ type: "artifact" }), most({ allTypes: ["artifact", "creature"] }), most({ type: "permanent" })]).toEqual([3, 3, 0, 2, 1, 6]);
    // A changeling is one Shapeshifter too, not two.
    const any = real("Woodland Changeling").card;
    expect(printedMost(ours(best), [any, any])).toBe(2);
    // A type of two words is one type.
    const two = real("Grizzly Bears", { typeLine: "Creature — Time Lord" }).card;
    expect([printedMost(ours(best), [two, two]), printedMost(ours({ subtype: "time lord" }), [two, two])]).toEqual([2, 2]);
    const before = countCheck.kinds;
    play([...times(6, at("Shamanic Revelation", 2)), ...cheap(14, "Grizzly Bears"), ...swamps(24)]);
    expect(countCheck.kinds - before).toBeGreaterThan(40);
    // A row whose stored types are not the printed ones (synthetic) is found out.
    const wrong = at("Grizzly Bears", 1)();
    (wrong.tags!.characteristics as { subtypes: string[] }).subtypes = ["bear", "demon"];
    expect(() => play([...times(6, at("Be'lakor, the Dark Master", 2)), ...times(20, () => structuredClone(wrong)), ...swamps(24)])).toThrow(/permanents are counted .* by their type lines there are/);
  });
  test("one card, read for both runs", () => {
    const dc = real("Collective Unconscious"), ran = (read: DeckCard): number => planCard(read, false, undefined, NOTHING_DIES).run.length;
    expect([readCard(dc), readCounting(dc), readCard(dc), readCounting(dc)].map(ran)).toEqual([0, 1, 0, 1]);
    // Synthetic: a clause that is read for every run beside it.
    const both = real("Shamanic Revelation");
    (both.tags!.units as never as { clause: number; counted: object }[]).find((u) => u.clause === 2)!.counted = { steps: [{ op: "gain-life", amount: { fixed: 4 } }] };
    expect([readCard(both), readCounting(both), readCard(both), readCounting(both)].map(ran)).toEqual([1, 2, 1, 2]);
  });
  test("so many for each", () => { expect(numberOf({ count: creature, times: 4 }, { hand: 0, oppHand: 0, discarded: 0, drawn: 0, board: () => 3 })).toBe(12); });
});

describe("in a game", () => {
  /** Golden Bear, which puts these counters on itself as it enters (synthetic). */
  const pet = (kinds: string[]) => (): DeckCard => {
    const d = at("Golden Bear", 1, { toughness: "4", oracleText: `When this creature enters, put a ${kinds.join(" counter and a ")} counter on it.` })(), subject = { control: "you", token: null };
    d.tags = { ...d.tags!, units: [{ clause: 1, read: { complete: true, unread: [] }, kind: "triggered", trigger: { events: ["enters"], self: true, actor: "you" }, steps: kinds.map((_, i) => ({ op: "add-counter", object: "self", amount: { fixed: 1 }, abilities: [i] })) }],
      abilities: kinds.map((kind) => ({ clause: 1, repeats: "per-cycle", count: { floor: 1, ceiling: 1 }, amount: "1", kind: "triggered", trigger: { verbs: ["enters"], subject }, effect: { kind: "" }, emits: [{ verb: "counter-added", subject: { ...subject, self: true, counter: kind } }] })) } as never;
    return d;
  };
  const bears = (n: number): DeckCard[] => cheap(n, "Grizzly Bears");
  test("Shamanic Revelation waits for three creatures and draws one for each; without the option it does nothing", () => {
    const deck = [...times(6, at("Shamanic Revelation", 2)), ...bears(14), ...cheap(6, "Darksteel Relic"), ...swamps(24)], all = uses(play(deck), "Shamanic Revelation#1");
    expect(all.length).toBeGreaterThan(40);
    for (const u of all) { expect(u.draws).toBe(has(u.out, /^Grizzly Bears$/)); expect(u.draws).toBeGreaterThanOrEqual(LEAST); }
    expect(new Set(all.map((u) => u.draws)).size).toBeGreaterThan(2);
    expect(uses(play(deck, { tokens: false }), "Shamanic Revelation#1")).toEqual([]);
  });
  test("... and 4 life for each with power 4 or greater, by the power each prints", () => {
    // Of power 4, 5 and 3.
    const big = [...cheap(3, "Golden Bear"), ...cheap(3, "Grizzled Outrider"), ...cheap(3, "Raptor Companion")];
    const all = uses(play([...times(6, at("Shamanic Revelation", 2)), ...bears(8), ...big, ...swamps(24)]), "Shamanic Revelation#2");
    expect(all.length).toBeGreaterThan(40);
    for (const u of all) expect(u.gained).toBe(4 * has(u.out, /^(?:Golden Bear|Grizzled Outrider)$/));
    expect(new Set(all.map((u) => u.gained)).size).toBeGreaterThan(2);
  });
  test("an enchantment that shrinks our creatures takes them below 4 (Heartless Summoning)", () => {
    const all = uses(play([...times(6, at("Shamanic Revelation", 2)), ...cheap(14, "Golden Bear"), ...cheap(4, "Heartless Summoning"), ...swamps(24)]), "Shamanic Revelation#2");
    for (const u of all) expect(u.gained).toBe(has(u.out, /^Heartless/) > 0 ? 0 : 4 * has(u.out, /^Golden/));
    expect(all.some((u) => u.gained > 0) && all.some((u) => u.gained === 0)).toBe(true);
  });
  test("a -1/-1 counter our own clause put takes a creature of power 4 below it (synthetic, as in board-counts.test.ts)", () => {
    const gained = (kind: string): number[] => uses(play([...times(6, at("Shamanic Revelation", 2)), ...times(14, pet([kind])), ...swamps(24)]), "Shamanic Revelation#2").map((u) => u.gained);
    const less = gained("-1/-1"), same = gained("stun");
    expect([less.length > 20, same.length > 20]).toEqual([true, true]);
    expect([less.every((n) => n === 0), same.every((n) => n >= 12)]).toEqual([true, true]);
  });
  test("Armorcraft Judge and Inspiring Call: only the creatures a clause of ours put a +1/+1 counter on", () => {
    // Each Coatl out as a card is drawn gets a counter: by the draw step of the next turn every one of an earlier turn has one. The bears have none.
    for (const name of ["Armorcraft Judge", "Inspiring Call"]) {
      const ev = play([...times(6, at(name, 2)), ...cheap(12, "Lorescale Coatl"), ...cheap(6, "Grizzly Bears"), ...swamps(24)]), id = `${name}#1`;
      let trial = -1, out = 0, grown = 0, uses = 0, some = 0, open: { want: number; got: number } | undefined;
      const close = (): void => { if (open !== undefined) { expect(open.got, name).toBe(open.want); if (open.want > 0) some++; uses++; } open = undefined; };
      for (const e of ev) {
        if (e.trial !== trial) { close(); trial = e.trial; out = 0; grown = 0; }
        if (open !== undefined && e.kind !== "fire" && !(e.kind === "emit" && e.event === EV_DRAW)) close();
        if (e.kind === "step" && e.clause === id) open = { want: Math.min(e.lib, grown), got: 0 };
        else if (e.kind === "emit" && e.event === EV_ENTERS && e.card === "Lorescale Coatl") out++;
        else if (e.kind === "emit" && e.event === EV_DRAW) { if (open !== undefined) open.got++; grown = out; }
      }
      close();
      expect(uses, name).toBeGreaterThan(20);
      expect(some, name).toBeGreaterThan(10);
    }
  });
  test("a creature with as many -1/-1 counters as +1/+1 has none left (CR 704.5q), and no other kind counts (synthetic)", () => {
    const draws = (kinds: string[]): number[] => uses(play([...times(6, at("Armorcraft Judge", 2)), ...times(14, pet(kinds)), ...swamps(24)]), "Armorcraft Judge#1").map((u) => u.draws - Math.min(u.lib, has(u.out, /^Golden/)));
    const plus = draws(["+1/+1"]), both = draws(["+1/+1", "-1/-1"]), more = draws(["+1/+1", "+1/+1", "-1/-1"]), stun = draws(["stun"]);
    for (const x of [plus, both, more, stun]) expect(x.length).toBeGreaterThan(20);
    expect([plus.every((n) => n === 0), more.every((n) => n === 0)]).toEqual([true, true]);
    // Nothing is counted: nothing is drawn.
    for (const x of [both, stun]) expect(x.some((n) => n < 0)).toBe(true);
  });
  test("a token has no counter (synthetic: Filigree Angel asked for the artifacts with one)", () => {
    const angel = (): DeckCard => { const d = at("Filigree Angel", 3)(); (d.tags!.units as never as { clause: number; counted: { steps: { amount: { count: { counter?: string } } }[] } }[]).find((u) => u.clause === 2)!.counted.steps[0]!.amount.count.counter = "+1/+1"; return d; };
    const all = uses(play([...times(6, angel), ...times(8, at("Rapacious Dragon", 2)), ...swamps(28)]), "Filigree Angel#2");
    expect(all.some((u) => has(u.out, /^Treasure/) > 1)).toBe(true);
    for (const u of all) expect(u.gained).toBe(0);
  });
  test("a creature that may be gone by its own words is not counted (Ball Lightning)", () => {
    const all = uses(play([...times(6, at("Shamanic Revelation", 2)), ...bears(8), ...cheap(6, "Ball Lightning"), ...swamps(24)]), "Shamanic Revelation#1");
    expect(all.some((u) => has(u.out, /^Ball/) > 0)).toBe(true);
    for (const u of all) expect(u.draws).toBe(has(u.out, /^Grizzly Bears$/));
  });
  test("Distant Melody: the best creature type there is, a changeling with all of them, an artifact with none", () => {
    const deck = [...times(6, at("Distant Melody", 2)), ...bears(7), ...cheap(6, "Elvish Warrior"), ...cheap(3, "Woodland Changeling"), ...cheap(4, "Darksteel Relic"), ...swamps(24)];
    const all = uses(play(deck), "Distant Melody#1");
    expect(all.length).toBeGreaterThan(40);
    for (const u of all) expect(u.draws).toBe(Math.max(has(u.out, /^Grizzly Bears$/), has(u.out, /^Elvish/)) + has(u.out, /^Woodland/));
    expect(all.some((u) => has(u.out, /^Elvish/) > has(u.out, /^Grizzly Bears$/)) && all.some((u) => has(u.out, /^Woodland/) > 0)).toBe(true);
  });
  test("Be'lakor, the Dark Master: a card and a life for each Demon, itself among them, and a trigger is not held back", () => {
    const all = uses(play([...times(6, at("Be'lakor, the Dark Master", 3)), ...cheap(8, "Renegade Demon"), ...bears(8), ...swamps(26)]), "Be'lakor, the Dark Master#2");
    expect(all.length).toBeGreaterThan(40);
    for (const u of all) expect([u.draws, u.lost]).toEqual(Array(2).fill(has(u.out, /^(?:Renegade Demon|Be'lakor)/)));
    expect(all.some((u) => u.draws === 1)).toBe(true);
  });
  test("Earthshaker Dreadmaw: each OTHER Dinosaur, another copy of itself too", () => {
    const all = uses(play([...times(8, at("Earthshaker Dreadmaw", 3)), ...cheap(4, "Raptor Companion"), ...cheap(4, "Orazca Frillback"), ...swamps(60)]), "Earthshaker Dreadmaw#2");
    expect(all.length).toBeGreaterThan(40);
    for (const u of all) expect(u.draws).toBe(has(u.out, /^(?:Raptor|Orazca|Earthshaker)/) - 1);
    expect(all.some((u) => u.draws === 0) && all.some((u) => has(u.out, /^Earthshaker/) > 1)).toBe(true);
  });
  test("a later step of the turn is told what it will draw, the asking permanent left out of \"other\" (synthetic: Honden of Seeing Winds at our end step)", () => {
    const late = (): DeckCard => {
      const d = at("Honden of Seeing Winds", 1, { oracleText: "At the beginning of your end step, draw a card for each other Shrine you control." })();
      const u = (d.tags!.units as never as { trigger: { events: string[] }; counted: { steps: { amount: { count: Record<string, unknown> } }[] } }[])[0]!;
      u.trigger.events = ["end-step"]; u.counted.steps[0]!.amount.count.other = true;
      (d.tags!.abilities[0]!.trigger as { verbs: string[] }).verbs = ["end-step"];
      return d;
    };
    // `countCheck` throws where what the step draws is not what it was told to as the main phase ended.
    const before = countCheck.turns, all = uses(play([...times(4, late), ...swamps(80)], { turns: 6, cardsAvailable: "perGame", heldManaUp: "perGame" }), "Honden of Seeing Winds#1");
    expect(countCheck.turns - before).toBeGreaterThan(100);
    for (const u of all) expect(u.draws).toBe(Math.min(u.lib, has(u.out, /^Honden/) - 1));
    expect(all.some((u) => u.draws > 1)).toBe(true);
  });
  test("Filigree Angel: the Treasures out are artifacts, and so is she", () => {
    const deck = [...times(6, at("Filigree Angel", 3)), ...times(8, at("Rapacious Dragon", 2)), ...swamps(28)], ev = play(deck), all = uses(ev, "Filigree Angel#2");
    expect(ev.some((e) => e.kind === "emit" && e.event === EV_CREATE_TOKEN)).toBe(true);
    expect(all.length).toBeGreaterThan(40);
    for (const u of all) expect(u.gained).toBe(3 * has(u.out, /^(?:Filigree Angel|Treasure Token)$/));
    expect(all.some((u) => has(u.out, /^Treasure/) > 1)).toBe(true);
  });
  test("an ability with nothing to count is not used, and one that draws for mana waits for three", () => {
    const director = at("Riptide Director", 1, { oracleText: real("Riptide Director").card.oracleText }), all = uses(play([...times(6, director), ...cheap(10, "Fugitive Wizard"), ...times(24, () => real("Island"))], { turns: 9 }), "Riptide Director#1");
    expect(all.length).toBeGreaterThan(20);
    for (const u of all) { expect(u.draws).toBe(has(u.out, /^(?:Fugitive Wizard|Riptide)/)); expect(u.draws).toBeGreaterThanOrEqual(LEAST); }
    const tomb = (n: DeckCard[]): Use[] => uses(play([...times(10, () => real("Tomb of the Spirit Dragon")), ...n, ...swamps(16)]), "Tomb of the Spirit Dragon#2");
    expect(tomb(bears(12))).toEqual([]);
    const gained = tomb(cheap(12, "Stone Golem"));
    expect(gained.length).toBeGreaterThan(20);
    for (const u of gained) { expect(u.gained).toBe(has(u.out, /^Stone Golem$/)); expect(u.gained).toBeGreaterThan(0); }
  });
});

describe("creature tokens are counted as cards are", () => {
  test("Shamanic Revelation with one creature and Hornet Queen's four: a card for each of the five", () => {
    const all = uses(play([...times(6, at("Shamanic Revelation", 2)), ...times(5, at("Hornet Queen", 2)), ...swamps(28)]), "Shamanic Revelation#1");
    expect(all.length).toBeGreaterThan(40);
    for (const u of all) expect(u.draws).toBe(Math.min(u.lib, has(u.out, /^(?:Hornet Queen|Insect Token)$/)));
    expect(all.some((u) => u.draws === 5 && has(u.out, /^Hornet Queen$/) === 1 && has(u.out, /^Insect Token$/) === 4)).toBe(true);
  });
  test("Distant Melody: a changeling token is of the best type, whichever that is (Maskwood Nexus)", () => {
    const all = uses(play([...times(6, at("Distant Melody", 2)), ...times(4, at("Maskwood Nexus", 1)), ...cheap(6, "Grizzly Bears"), ...cheap(6, "Elvish Warrior"), ...swamps(24)], { turns: 9 }), "Distant Melody#1");
    expect(all.length).toBeGreaterThan(40);
    for (const u of all) expect(u.draws).toBe(Math.min(u.lib, Math.max(has(u.out, /^Grizzly Bears$/), has(u.out, /^Elvish/)) + has(u.out, /^Shapeshifter Token$/)));
    expect(all.some((u) => has(u.out, /^Shapeshifter Token$/) > 1)).toBe(true);
  });
  /** Cathars' Crusade with so many counters of a kind (synthetic): "whenever a creature you control enters, put ... on each creature you control". */
  const crusade = (kind: string, n: number) => (): DeckCard => {
    const d = at("Cathars' Crusade", 1)(), t = d.tags as never as { units: { steps: { op: string; amount: object }[] }[]; abilities: { emits?: { verb: string; subject?: { counter?: string } }[] }[] };
    for (const u of t.units) for (const s of u.steps) if (s.op === "add-counter") s.amount = { fixed: n };
    for (const a of t.abilities) for (const e of a.emits ?? []) if (e.subject?.counter !== undefined) e.subject.counter = kind;
    return d;
  };
  /** The life each use of Shamanic Revelation's second clause gives, and what it should: 4 for each creature whose power and counters come to 4. `power`: of the names on the board. */
  const checked = (ev: Trace[], id: string, power: Readonly<Record<string, number>>, delta: number, want: (sizes: { size: number; grown: boolean }[]) => number, what: "gained" | "draws"): number => {
    const all = uses(ev, id);
    let trial = -1, at = 0, moved = 0, board: { name: string; size: number; grown: boolean }[] = [], inside = false;
    for (const e of ev) {
      if (e.trial !== trial) { trial = e.trial; board = []; inside = false; }
      if (e.kind === "step" && e.clause === id) { if (!inside) { const w = want(board), u = all[at++]!; expect(u[what]).toBe(what === "draws" ? Math.min(w, u.lib) : w); if (w > 0 && board.some((c) => c.grown)) moved++; } inside = true; } else if (e.kind !== "emit" || ![EV_DRAW, EV_GAIN_LIFE, EV_LOSE_LIFE].includes(e.event)) inside = false;
      if (e.kind === "emit" && e.event === EV_ENTERS && power[e.card] !== undefined) { board.push({ name: e.card, size: power[e.card]!, grown: false }); }
      // Each trigger of each Crusade puts its counters on every creature out as it resolves.
      if (e.kind === "step" && e.card === "add-counter") for (const c of board) { c.size += delta; c.grown = true; }
      if (e.kind === "emit" && e.event === EV_LEAVES && power[e.card] !== undefined) board.splice(board.findIndex((c) => c.name === e.card && c.size === Math.min(...board.filter((x) => x.name === e.card).map((x) => x.size))), 1);
    }
    expect(at).toBe(all.length);
    return moved;
  };
  test("power 4 or greater with the counters put on it, of a token and of a card, up and down (Cathars' Crusade)", () => {
    const four = (b: { size: number }[]): number => 4 * b.filter((c) => c.size >= 4).length;
    const up = play([...times(6, at("Shamanic Revelation", 2)), ...times(3, crusade("+1/+1", 3)), ...times(4, at("Hornet Queen", 2)), ...cheap(5, "Raptor Companion"), ...swamps(26)]);
    expect(checked(up, "Shamanic Revelation#2", { "Hornet Queen": 2, "Insect Token": 1, "Raptor Companion": 3 }, 3, four, "gained")).toBeGreaterThan(20);
    const down = play([...times(6, at("Shamanic Revelation", 2)), ...times(3, crusade("-1/-1", 1)), ...times(6, at("Rampaging Baloths", 2)), ...cheap(5, "Golden Bear"), ...swamps(26)]);
    expect(checked(down, "Shamanic Revelation#2", { "Rampaging Baloths": 6, "Beast Token": 4, "Golden Bear": 4 }, -1, four, "gained")).toBeGreaterThan(20);
  });
  test("a +1/+1 counter on a token is one (Inspiring Call beside Cathars' Crusade)", () => {
    const ev = play([...times(6, at("Inspiring Call", 1)), ...times(3, at("Cathars' Crusade", 1)), ...times(4, at("Hornet Queen", 2)), ...cheap(5, "Raptor Companion"), ...swamps(26)]);
    expect(checked(ev, "Inspiring Call#1", { "Hornet Queen": 2, "Insect Token": 1, "Raptor Companion": 3 }, 1, (b) => b.filter((c) => c.grown).length, "draws")).toBeGreaterThan(20);
  });
  test("a creature token made at combat is not made where our end step draws for each creature (`LATE_TOKEN`; synthetic: Honden of Seeing Winds)", () => {
    const honden = (kind: Partial<TypeCount>): DeckCard => {
      const d = at("Honden of Seeing Winds", 1, { oracleText: "At the beginning of your end step, draw a card for each creature you control." })(), u = (d.tags!.units as never as { trigger: { events: string[] }; counted: { steps: { amount: { count: unknown } }[] } }[])[0]!;
      u.trigger.events = ["end-step"]; u.counted.steps[0]!.amount.count = ours(kind);
      (d.tags!.abilities[0]!.trigger as { verbs: string[] }).verbs = ["end-step"];
      return d;
    };
    const why = (kind: Partial<TypeCount>): string[] => { const deck = [...times(4, at("Kinbinding", 1)), honden(kind), ...swamps(28)]; return simulateLegacy(deck, { answers: new Set(), protection: new Set(), trials: 1, turns: 1, seed: 5, holdUp: 0, mulligan: false, tokens: true, reportUnhandled: true }).unhandled!.filter((x) => x.card === "Kinbinding" && x.clause === 2).map((x) => x.reason); };
    expect([why({ type: "creature" }), why({ type: "creature", token: false }), why({ type: "enchantment" })]).toEqual([[LATE_TOKEN], [], []]);
  });
  test("a token a card of ours counts is kept, and one that is not goes first (Deadly Dispute; Riptide Director asked for Insects, synthetic)", () => {
    const director = (kind: string) => (): DeckCard => { const d = at("Riptide Director", 1)(); (d.tags!.units as never as { counted: { steps: { amount: { count: { subtype: string } } }[] } }[])[0]!.counted.steps[0]!.amount.count.subtype = kind; return d; };
    const went = (kind: string): { insect: number; beast: number } => {
      const ev = play([...times(5, director(kind)), ...times(5, at("Hornet Queen", 1)), ...times(5, at("Rampaging Baloths", 1)), ...times(6, at("Deadly Dispute", 1)), ...times(26, () => real("Island", { name: "Any Land", typeLine: "Land", oracleText: "{T}: Add one mana of any color.", producedMana: ["W", "U", "B", "R", "G"] }))]), n = { insect: 0, beast: 0 };
      let trial = -1, out: string[] = [];
      for (const e of ev) {
        if (e.trial !== trial) { trial = e.trial; out = []; }
        if (e.kind !== "emit") continue;
        const both = has(out, /^Insect Token$/) > 0 && has(out, /^Beast Token$/) > 0 && has(out, /^Riptide/) > 0;
        if (e.event === EV_SACRIFICE && both) { if (e.card === "Insect Token") n.insect++; else if (e.card === "Beast Token") n.beast++; }
        if (e.event === EV_ENTERS) out.push(e.card);
        if (e.event === EV_LEAVES) out.splice(out.indexOf(e.card), 1);
      }
      return n;
    };
    const counted = went("insect"), not = went("wizard");
    expect([counted.beast > 5, counted.insect, not.insect > 5, not.beast]).toEqual([true, 0, true, 0]);
  });
});
