/** HOW MANY PERMANENTS OF A KIND WE CONTROL, as the number a clause moves (#1993; the option `tokens`): "draw a card for each creature you control", "3 life for each artifact you control". Real rows, derived by this tree (`__fixtures__/type-count-cards.json`), some with another cost so that a small deck casts them; what is synthetic says so. */
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, test, vi } from "vitest";
import type { DeckCard } from "../../types.js";
import { planCard } from "./clause-plan.js";
import { LEAST, countCheck, numberOf, type TypeCount } from "./counts.js";
import { EV_CREATE_TOKEN, EV_DRAW, EV_ENTERS, EV_GAIN_LIFE, EV_LEAVES, EV_LOSE_LIFE } from "./events.js";
import { NOTHING_DIES } from "./half-card.js";
import { boardCheck, extraCheck, simulateLegacy, tokenCheck, zoneCheck, type LegacyOptions } from "./legacy.js";
import { heldUpCheck } from "./legacy-support.js";
import { creatureTypesOf, readCard, readCounting, worthOf } from "./more-triggers.js";
import { tokenCardOf, withTokens } from "./tokens.js";

vi.setConfig({ testTimeout: 60_000 });
const load = (f: string): Record<string, unknown> => JSON.parse(readFileSync(new URL(`./__fixtures__/${f}`, import.meta.url), "utf8")) as Record<string, unknown>;
const fx = { ...load("token-cards.json"), ...load("type-count-cards.json") };
const real = (n: string, over: Record<string, unknown> = {}): DeckCard => { const d = structuredClone(fx[n]) as DeckCard; if (d === undefined) throw new Error(n); d.card = { ...d.card, ...over } as never; return d; };
const at = (n: string, cost: number, over: Record<string, unknown> = {}) => (): DeckCard => real(n, { manaCost: `{${cost}}`, manaValue: cost, ...over });
const times = (n: number, f: (i: number) => DeckCard): DeckCard[] => Array.from({ length: n }, (_, i) => f(i));
const card = (name: string, typeLine: string, over: Record<string, unknown> = {}): DeckCard => ({ card: { name, typeLine, oracleText: "", keywords: [], colors: [], colorIdentity: [], manaValue: 1, manaCost: "{1}", layout: "normal", ...(/Creature/.test(typeLine) ? { power: "1", toughness: "1" } : {}), ...over }, tags: null }) as unknown as DeckCard;
const swamps = (n: number): DeckCard[] => times(n, () => card("Swamp", "Basic Land — Swamp", { oracleText: "({T}: Add {B}.)", colorIdentity: ["B"], producedMana: ["B"], manaValue: 0, manaCost: "" }));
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
    ["Filigree Angel", 2, "gain-life", undefined], ["Tomb of the Spirit Dragon", 2, "gain-life", undefined], ["Riptide Director", 1, "draw", true], ["Intelligence Bobblehead", 2, "draw", true],
  ])("%s #%i, with the option alone", (name, clause, ops, least) => {
    const d = plan(real(name)).run.find((x) => x.clause === clause)!, off = plan(real(name), false);
    expect([d.steps.map((s) => s.op).join(), d.least, d.counted]).toEqual([ops, least, true]);
    expect(off.ran.has(clause)).toBe(false);
    expect(off.reasons.get(clause)).toMatch(/^(?:link: for-each|later: counted amount|op: modify-pt)$/);
  });
});

describe("what is counted", () => {
  const creature = ours({ type: "creature" }), god = card("God", "Legendary Enchantment Creature — God", { oracleText: "As long as your devotion to black is less than five, God isn't a creature." });
  god.tags = { characteristics: { creatureOnlyIf: true } } as never;
  test("a kind, a subtype, a colour, no colour; what is a creature only at times is none, a changeling is every type", () => {
    const elf = card("Elf", "Creature — Elf", { colors: ["G"], manaCost: "{G}" }), any = card("Any", "Creature — Shapeshifter", { keywords: ["Changeling"] }), car = card("Car", "Artifact — Vehicle", { power: "3", toughness: "3" }), aura = card("Aura", "Enchantment — Aura");
    const worth = (f: TypeCount): unknown[] => [elf, any, car, aura, god].map((dc) => worthOf(f, dc));
    expect(worth(creature)).toEqual([1, 1, undefined, undefined, undefined]);
    expect(worth(ours({ subtype: "elf" }))).toEqual([1, 1, undefined, undefined, undefined]);
    expect(worth(ours({ subtype: "vehicle" }))).toEqual([undefined, undefined, 1, undefined, undefined]);
    expect(worth(ours({ type: "creature", colors: ["G"] }))).toEqual([1, undefined, undefined, undefined, undefined]);
    expect(worth(ours({ type: "creature", notColors: ["W", "U", "B", "R", "G"] }))).toEqual([undefined, 1, undefined, undefined, undefined]);
    expect(worth(ours({ type: "permanent", notType: ["creature"] }))).toEqual([undefined, undefined, 1, 1, 1]);
    // The power itself, which the run asks again with what shrinks it; a star is no number, so never "4 or greater" (a card too few).
    const four = ours({ type: "creature", stats: [{ metric: "power", op: "gte", value: 4 }] });
    expect(["5", "4", "3", "*"].map((power) => worthOf(four, card("Big", "Creature — Bear", { power })))).toEqual([5, 4, undefined, undefined]);
  });
  test("a token is asked as a card is", () => {
    const treasure = tokenCardOf("treasure");
    expect([ours({ type: "artifact" }), ours({ subtype: "treasure" }), ours({ type: "permanent" }), ours({ type: "artifact", token: true }), ours({ type: "artifact", token: false }), creature].map((f) => worthOf(f, treasure))).toEqual([1, 1, 1, 1, undefined, undefined]);
    expect(worthOf(ours({ type: "artifact", token: false }), card("Ring", "Artifact"))).toBe(1);
    expect(worthOf(ours({ type: "artifact", token: true }), card("Ring", "Artifact"))).toBeUndefined();
  });
  test("the creature types a card is of", () => {
    expect(creatureTypesOf(card("E", "Creature — Elf Warrior"))).toEqual(["elf", "warrior"]);
    expect(creatureTypesOf(card("C", "Creature — Shapeshifter", { keywords: ["Changeling"] }))).toBe("all");
    expect(creatureTypesOf(card("V", "Artifact — Vehicle"))).toEqual([]);
    expect(creatureTypesOf(god)).toEqual([]);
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
  const bears = (n: number): DeckCard[] => times(n, (i) => card(`Bear ${i}`, "Creature — Bear"));
  test("Shamanic Revelation waits for three creatures and draws one for each; without the option it does nothing", () => {
    const deck = [...times(6, at("Shamanic Revelation", 2)), ...bears(14), ...times(6, (i) => card(`Rock ${i}`, "Artifact")), ...swamps(24)], all = uses(play(deck), "Shamanic Revelation#1");
    expect(all.length).toBeGreaterThan(40);
    for (const u of all) { expect(u.draws).toBe(has(u.out, /^Bear/)); expect(u.draws).toBeGreaterThanOrEqual(LEAST); }
    expect(new Set(all.map((u) => u.draws)).size).toBeGreaterThan(2);
    expect(uses(play(deck, { tokens: false }), "Shamanic Revelation#1")).toEqual([]);
  });
  test("... and 4 life for each with power 4 or greater, by the power each prints", () => {
    const big = times(8, (i) => card(`Big ${i}`, "Creature — Bear", { power: String(3 + (i % 3)) })), powers = (out: string[]): number => out.filter((n) => /^Big/.test(n) && Number(n.slice(4)) % 3 > 0).length;
    const all = uses(play([...times(6, at("Shamanic Revelation", 2)), ...bears(8), ...big, ...swamps(24)]), "Shamanic Revelation#2");
    expect(all.length).toBeGreaterThan(40);
    for (const u of all) expect(u.gained).toBe(4 * powers(u.out));
    expect(new Set(all.map((u) => u.gained)).size).toBeGreaterThan(2);
  });
  test("a creature that shrinks the others takes them below 4 (synthetic)", () => {
    // Its own words, on no card of the fixtures: "Creatures you control get -1/-1."
    const low = card("Low", "Enchantment", { oracleText: "Creatures you control get -1/-1." }), all = uses(play([...times(6, at("Shamanic Revelation", 2)), ...times(14, (i) => card(`Big ${i}`, "Creature — Bear", { power: "4" })), ...times(4, () => low), ...swamps(24)]), "Shamanic Revelation#2");
    for (const u of all) expect(u.gained).toBe(has(u.out, /^Low/) > 0 ? 0 : 4 * has(u.out, /^Big/));
    expect(all.some((u) => u.gained > 0) && all.some((u) => u.gained === 0)).toBe(true);
  });
  test("a -1/-1 counter our own clause put takes a creature of power 4 below it (synthetic, as in board-counts.test.ts)", () => {
    const pet = (kind: string) => (i: number): DeckCard => {
      const d = card(`Big ${i}`, "Creature — Bear", { power: "4", toughness: "4", oracleText: `When this creature enters, put a ${kind} counter on it.` }), subject = { control: "you", token: null };
      d.tags = { ...structuredClone(real("Collective Unconscious").tags!), units: [{ clause: 1, read: { complete: true, unread: [] }, kind: "triggered", trigger: { events: ["enters"], self: true, actor: "you" }, steps: [{ op: "add-counter", object: "self", amount: { fixed: 1 }, abilities: [0] }] }],
        abilities: [{ clause: 1, repeats: "per-cycle", count: { floor: 1, ceiling: 1 }, amount: "1", kind: "triggered", trigger: { verbs: ["enters"], subject }, effect: { kind: "" }, emits: [{ verb: "counter-added", subject: { ...subject, self: true, counter: kind } }] }] } as never;
      return d;
    };
    const gained = (kind: string): number[] => uses(play([...times(6, at("Shamanic Revelation", 2)), ...times(14, pet(kind)), ...swamps(24)]), "Shamanic Revelation#2").map((u) => u.gained);
    const less = gained("-1/-1"), same = gained("stun");
    expect([less.length > 20, same.length > 20]).toEqual([true, true]);
    expect([less.every((n) => n === 0), same.every((n) => n >= 12)]).toEqual([true, true]);
  });
  test("a creature that may be gone by its own words is not counted (Ball Lightning's sentence, on a synthetic card)", () => {
    const all = uses(play([...times(6, at("Shamanic Revelation", 2)), ...bears(8), ...times(6, (i) => card(`Ball ${i}`, "Creature — Elemental", { oracleText: "At the beginning of the end step, sacrifice this creature." })), ...swamps(24)]), "Shamanic Revelation#1");
    expect(all.some((u) => has(u.out, /^Ball/) > 0)).toBe(true);
    for (const u of all) expect(u.draws).toBe(has(u.out, /^Bear/));
  });
  test("Distant Melody: the best creature type there is, a changeling with all of them, an artifact with none", () => {
    const deck = [...times(6, at("Distant Melody", 2)), ...bears(7), ...times(6, (i) => card(`Elf ${i}`, "Creature — Elf Druid")), ...times(3, (i) => card(`Any ${i}`, "Creature — Shapeshifter", { keywords: ["Changeling"] })), ...times(4, (i) => card(`Rock ${i}`, "Artifact — Equipment")), ...swamps(24)];
    const all = uses(play(deck), "Distant Melody#1");
    expect(all.length).toBeGreaterThan(40);
    for (const u of all) expect(u.draws).toBe(Math.max(has(u.out, /^Bear/), has(u.out, /^Elf/)) + has(u.out, /^Any/));
    expect(all.some((u) => has(u.out, /^Elf/) > has(u.out, /^Bear/)) && all.some((u) => has(u.out, /^Any/) > 0)).toBe(true);
  });
  test("Be'lakor, the Dark Master: a card and a life for each Demon, itself among them, and a trigger is not held back", () => {
    const all = uses(play([...times(6, at("Be'lakor, the Dark Master", 3)), ...times(8, (i) => card(`Demon ${i}`, "Creature — Demon")), ...bears(8), ...swamps(26)]), "Be'lakor, the Dark Master#2");
    expect(all.length).toBeGreaterThan(40);
    for (const u of all) expect([u.draws, u.lost]).toEqual(Array(2).fill(has(u.out, /^(?:Demon|Be'lakor)/)));
    expect(all.some((u) => u.draws === 1)).toBe(true);
  });
  test("Earthshaker Dreadmaw: each OTHER Dinosaur, another copy of itself too", () => {
    const all = uses(play([...times(8, at("Earthshaker Dreadmaw", 3)), ...times(8, (i) => card(`Dino ${i}`, "Creature — Dinosaur")), ...swamps(60)]), "Earthshaker Dreadmaw#2");
    expect(all.length).toBeGreaterThan(40);
    for (const u of all) expect(u.draws).toBe(has(u.out, /^(?:Dino|Earthshaker)/) - 1);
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
    const wizards = (n: number): DeckCard[] => times(n, (i) => card(`Wizard ${i}`, "Creature — Wizard"));
    const director = at("Riptide Director", 1, { oracleText: real("Riptide Director").card.oracleText }), all = uses(play([...times(6, director), ...wizards(10), ...times(24, () => card("Island", "Basic Land — Island", { oracleText: "({T}: Add {U}.)", colorIdentity: ["U"], producedMana: ["U"], manaValue: 0, manaCost: "" }))], { turns: 9 }), "Riptide Director#1");
    expect(all.length).toBeGreaterThan(20);
    for (const u of all) { expect(u.draws).toBe(has(u.out, /^(?:Wizard|Riptide)/)); expect(u.draws).toBeGreaterThanOrEqual(LEAST); }
    const tomb = (n: DeckCard[]): Use[] => uses(play([...times(10, () => real("Tomb of the Spirit Dragon")), ...n, ...swamps(16)]), "Tomb of the Spirit Dragon#2");
    const green = times(12, (i) => card(`Green ${i}`, "Creature — Bear", { colors: ["G"] }));
    expect(tomb(green)).toEqual([]);
    const gained = tomb(bears(12));
    expect(gained.length).toBeGreaterThan(20);
    for (const u of gained) { expect(u.gained).toBe(has(u.out, /^Bear/)); expect(u.gained).toBeGreaterThan(0); }
  });
});
