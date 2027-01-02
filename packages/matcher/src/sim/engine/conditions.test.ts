/** CONDITIONS ON A TRIGGER AND ON AN ABILITY (#1993): "if you control your commander", "if you control no Snakes", "activate only if you have the city's blessing". Real rows, derived in memory from Mongo's text and clauses (`__fixtures__/condition-cards.json`), some with another cost. The engine's checks are on in every game: each condition is worked out again from the printed cards. */
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import type { DeckCard } from "../../types.js";
import { countCheck } from "./counts.js";
import { EV_CAST, EV_COUNTER_ADDED, EV_CREATE_TOKEN, EV_DIES, EV_DRAW, EV_ENTERS, EV_GAIN_LIFE, EV_UPKEEP } from "./events.js";
import { byThePrint, type Seen } from "./conditions.js";
import { askedOf } from "./more-triggers.js";
import { boardCheck, cycleCheck, extraCheck, simulateLegacy, tokenCheck, zoneCheck, type LegacyOptions } from "./legacy.js";

const fx = JSON.parse(readFileSync(new URL("./__fixtures__/condition-cards.json", import.meta.url), "utf8")) as Record<string, DeckCard>;
const real = (n: string, over: Record<string, unknown> = {}): DeckCard => { const d = structuredClone(fx[n]!); d.card = { ...d.card, ...over } as never; return d; };
/** The card for so much generic mana. */
const cheap = (n: string, mv = 1): DeckCard => real(n, { manaCost: `{${mv}}`, manaValue: mv });
const times = (n: number, f: (i: number) => DeckCard): DeckCard[] => Array.from({ length: n }, (_, i) => f(i));
const LETTER: Record<string, string> = { Swamp: "B", Mountain: "R", Forest: "G", Island: "U", Plains: "W" };
const land = (name: string): DeckCard => ({ card: { name, typeLine: `Basic Land — ${name}`, oracleText: `({T}: Add {${LETTER[name]}}.)`, keywords: [], colors: [], colorIdentity: [], producedMana: [LETTER[name]], manaValue: 0, manaCost: "", layout: "normal" }, tags: null }) as unknown as DeckCard;
const other = (i: number): DeckCard => { const d = land("Island"); d.card = { ...d.card, name: `Isle ${i}`, typeLine: "Land — Island" } as never; return d; };
const spell = (mv: number, name = `Bear ${mv}`, typeLine = "Creature — Bear", toughness = "2"): DeckCard => ({ card: { name, typeLine, oracleText: "", keywords: [], colors: [], colorIdentity: [], manaValue: mv, manaCost: `{${mv}}`, power: "1", toughness, layout: "normal" }, tags: null }) as unknown as DeckCard;
/** A card no game casts. */
const idle = (): DeckCard => spell(14, "Far Rite", "Sorcery");
/** A card with one clause that runs, in Mongo's form. */
const made = (name: string, typeLine: string, oracleText: string, unit: Record<string, unknown>, mv = 1): DeckCard => ({ card: { ...spell(mv, name, typeLine).card, oracleText }, tags: { abilities: [], units: [{ clause: 1, read: { complete: true, unread: [] }, ...unit }] } }) as unknown as DeckCard;
const gains = (n: number, i = 0): DeckCard => made(`Balm ${n}${i}`, "Sorcery", `You gain ${n} life.`, { kind: "spell", steps: [{ op: "gain-life", amount: { fixed: n } }] });
type Trace = Parameters<NonNullable<LegacyOptions["clauseTrace"]>>[0];
const play = (deck: DeckCard[], extra: Partial<LegacyOptions> = {}): { ev: Trace[]; res: ReturnType<typeof simulateLegacy> } => {
  const ev: Trace[] = [];
  return { ev, res: simulateLegacy(deck, { answers: new Set<string>(), protection: new Set<string>(), trials: 12, turns: 7, seed: 5, holdUp: 0, mulligan: false, memoCheck: true, reportUnhandled: true, clauseTrace: (e) => ev.push(e), ...extra }) };
};
const of = (ev: Trace[], kind: string, event?: number, card?: string): Trace[] => ev.filter((e) => e.kind === kind && (event === undefined || e.event === event) && (card === undefined || e.card === card));
const fired = (ev: Trace[], clause: string): Trace[] => ev.filter((e) => e.kind === "fire" && e.clause === clause);
const steps = (ev: Trace[], clause: string, op: string): Trace[] => ev.filter((e) => e.kind === "step" && e.clause === clause && e.card === op);
const key = (e: Trace): string => `${e.trial}:${e.turn}`;
/** The turn a card entered, by game. */
const came = (ev: Trace[], card: string): Map<number, number> => new Map(of(ev, "emit", EV_ENTERS, card).map((e) => [e.trial, e.turn]));

const CHECKS = [countCheck, extraCheck, boardCheck, zoneCheck, tokenCheck, cycleCheck];
beforeAll(() => { for (const c of CHECKS) c.on = true; });
afterAll(() => { for (const c of CHECKS) c.on = false; });

describe("a condition on a trigger", () => {
  const boss = spell(3, "Boss", "Legendary Creature — Bear");
  test("Loyal Apprentice: a Thopter each combat with the commander out, and none without", () => {
    const deck = [...times(8, () => cheap("Loyal Apprentice")), ...times(20, () => land("Mountain")), ...times(12, idle)], id = "Loyal Apprentice#2";
    const { ev } = play(deck, { alsoPrice: [boss] }), at = came(ev, "Boss");
    expect(at.size).toBeGreaterThan(8);
    expect(fired(ev, id).length).toBeGreaterThan(20);
    for (const e of fired(ev, id)) expect(e.turn).toBeGreaterThanOrEqual(at.get(e.trial)!);
    expect(steps(ev, id, "create").length).toBe(fired(ev, id).length);
    expect(fired(play(deck).ev, id)).toEqual([]);
  });
  test("the condition is asked again as it resolves (CR 603.4): a commander that left since makes no Thopter", () => {
    // The commander is given up at the same combat by a trigger that resolves first.
    const knife = (): DeckCard => made("Knife", "Enchantment", "At the beginning of combat on your turn, sacrifice a creature.", { kind: "triggered", trigger: { events: ["begin-combat"], actor: "you" }, steps: [{ op: "sacrifice", object: { control: "you", token: null, type: "creature", legendary: true } }] });
    const { ev } = play([...times(6, () => cheap("Loyal Apprentice")), ...times(6, knife), ...times(20, () => land("Mountain")), ...times(8, idle)], { alsoPrice: [boss] }), id = "Loyal Apprentice#2";
    const dead = new Set(of(ev, "emit", EV_DIES, "Boss").map(key)), made_ = new Set(steps(ev, id, "create").map(key)), heard = new Set(fired(ev, id).map(key));
    expect([...dead].filter((k) => heard.has(k) && !made_.has(k)).length).toBeGreaterThan(0);
  });
  test("Ophiomancer: one Snake over every upkeep, and another once it was given up", () => {
    const deck = [...times(1, () => cheap("Ophiomancer")), ...times(20, () => land("Swamp")), ...times(6, idle)], id = "Ophiomancer#1";
    const { ev } = play(deck, { turns: 12 });
    const games = new Map<number, number>();
    for (const e of steps(ev, id, "create")) games.set(e.trial, (games.get(e.trial) ?? 0) + 1);
    expect(games.size).toBeGreaterThan(5);
    expect([...games.values()].every((n) => n === 1)).toBe(true);
    const altar = (): DeckCard => made("Altar", "Artifact", "At the beginning of your end step, sacrifice a creature token.", { kind: "triggered", trigger: { events: ["end-step"], actor: "you" }, steps: [{ op: "sacrifice", object: { control: "you", token: true, type: "creature" } }] });
    const again = play([...deck.slice(0, 21), ...times(6, altar)], { turns: 12 }).ev;
    expect(steps(again, id, "create").length).toBeGreaterThan(steps(ev, id, "create").length + 10);
  });
  test("Jadar: one Zombie with decayed at a time; a creature without it is none", () => {
    const { ev } = play([...times(3, () => cheap("Jadar, Ghoulcaller of Nephalia")), ...times(10, () => spell(1)), ...times(20, () => land("Swamp"))]);
    const games = new Map<number, number>();
    for (const e of steps(ev, "Jadar, Ghoulcaller of Nephalia#1", "create")) games.set(e.trial, (games.get(e.trial) ?? 0) + 1);
    expect(games.size).toBeGreaterThan(8);
    expect(Math.max(...games.values())).toBe(1);
  });
  test("Guardian Project: a creature draws, its second copy and a token do not", () => {
    const id = "Guardian Project#1", bears = (names: number): DeckCard[] => times(16, (i) => spell(1, `Cub ${i % names}`));
    const one = play([...times(4, () => cheap("Guardian Project")), ...bears(1), ...times(20, () => land("Forest"))]).ev, many = play([...times(4, () => cheap("Guardian Project")), ...bears(16), ...times(20, () => land("Forest"))]).ev;
    const games = new Set(fired(one, id).map((e) => e.trial)), cubs = of(one, "emit", EV_ENTERS, "Cub 0");
    expect(games.size).toBeGreaterThan(0);
    // The first Cub of a game at most.
    for (const e of fired(one, id)) expect(cubs.filter((c) => c.trial === e.trial && one.indexOf(c) < one.indexOf(e)).length).toBe(1);
    expect(fired(many, id).length).toBeGreaterThan(20);
    const tokens = play([...times(4, () => cheap("Guardian Project")), ...times(8, () => cheap("Jadar, Ghoulcaller of Nephalia")), ...times(20, () => land("Forest"))]).ev;
    expect(of(tokens, "emit", EV_CREATE_TOKEN).length).toBeGreaterThan(5);
    expect(fired(tokens, id).every((e) => e.card.startsWith("Jadar"))).toBe(true);
  });
  test("The Gaffer: three life in one turn, in one or in two parts; a new turn starts at none", () => {
    const id = "The Gaffer#1", deck = (rest: DeckCard[]): DeckCard[] => [...times(6, () => cheap("The Gaffer")), ...times(18, () => land("Plains")), ...rest];
    const { ev } = play(deck([...times(6, (i) => gains(2, i)), ...times(6, (i) => gains(1, i))]));
    const sum = new Map<string, number>(), heard = new Set(fired(ev, id).map(key));
    for (const e of ev) if (e.kind === "step" && e.card === "gain-life") sum.set(key(e), (sum.get(key(e)) ?? 0) + Number(e.clause!.slice(5, 6)));
    expect([...sum.values()].some((n) => n === 2)).toBe(true);
    expect(heard.size).toBeGreaterThan(3);
    for (const k of heard) expect(sum.get(k) ?? 0, k).toBeGreaterThanOrEqual(3);
    expect(of(ev, "emit", EV_GAIN_LIFE).length).toBeGreaterThan(0);
  });
  test("Damia: up to seven at the upkeep, and no card of the draw step", () => {
    const { ev } = play([...times(4, () => cheap("Damia, Sage of Stone")), ...times(24, () => land("Swamp")), ...times(20, () => spell(1))]), at = came(ev, "Damia, Sage of Stone"), id = "Damia, Sage of Stone#3";
    expect(at.size).toBeGreaterThan(5);
    expect(fired(ev, id).length).toBeGreaterThan(10);
    const from = fired(ev, id)[0]!, turn = ev.filter((e) => e.trial === from.trial && e.turn === from.turn && e.kind === "emit" && e.event === EV_DRAW);
    expect(turn.length).toBe(7 - from.hand);
    // A hand of seven draws nothing at all.
    for (const [trial, t] of at) for (const u of of(ev, "emit", EV_UPKEEP)) if (u.trial === trial && u.turn > t) expect(ev.filter((e) => e.trial === trial && e.turn === u.turn && e.kind === "emit" && e.event === EV_DRAW).length).toBe(Math.max(0, 7 - u.hand));
  });
  test("a skipped draw step with no card in its place is not run: Necropotence; Taigam's look is", () => {
    const row = (n: string): (string | undefined)[] => play([cheap(n), ...times(20, () => land("Swamp"))], { trials: 1, turns: 1 }).res.unhandled!.filter((u) => u.card === n).map((u) => u.reason);
    expect(row("Necropotence").length).toBeGreaterThan(1);
    expect(row("Taigam, Sidisi's Hand")).toEqual(["op: modify-pt"]);
    expect(row("Damia, Sage of Stone")).toEqual([]);
  });
  test("Kozilek: the hand without him, as he is cast, up to seven", () => {
    const { ev } = play([...times(8, () => cheap("Kozilek, the Great Distortion", 3)), ...times(24, () => land("Swamp")), ...times(6, () => spell(1))]), id = "Kozilek, the Great Distortion#1";
    expect(fired(ev, id).length).toBeGreaterThan(5);
    for (const e of fired(ev, id)) expect(ev.slice(ev.indexOf(e), ev.findIndex((x, i) => i > ev.indexOf(e) && x.kind === "resolve-end")).filter((x) => x.kind === "emit" && x.event === EV_DRAW).length).toBeGreaterThan(0);
    expect(fired(ev, id).length).toBeLessThanOrEqual(of(ev, "emit", EV_CAST, "Kozilek, the Great Distortion").length);
  });
  test("Field of the Dead: seven names, its own among them; seven Forests are one", () => {
    const id = "Field of the Dead#3", field = times(12, () => real("Field of the Dead"));
    const names = play([...field, ...times(20, other)], { turns: 13 }).ev, lands = (e: Trace): number => new Set(names.slice(0, names.indexOf(e)).filter((x) => x.trial === e.trial && x.kind === "emit" && x.event === EV_ENTERS && !x.card.includes("Token")).map((x) => x.card)).size;
    expect(fired(names, id).length).toBeGreaterThan(5);
    for (const e of fired(names, id)) expect(lands(e)).toBeGreaterThanOrEqual(7);
    // Its own entry is the seventh name at least once.
    expect(fired(names, id).some((e) => e.card === "Field of the Dead")).toBe(true);
    expect(fired(play([...field, ...times(20, () => land("Forest"))], { turns: 13 }).ev, id)).toEqual([]);
  });
  test("what happened this turn: a creature entered, one died, a counter was put, a card left the graveyard, a token was made", () => {
    const lands = times(18, () => land("Swamp")), turnsOf = (ev: Trace[], id: string): Set<string> => new Set(fired(ev, id).map(key));
    const flock = play([...times(4, () => cheap("Gargoyle Flock")), ...times(4, () => spell(1)), ...lands]).ev, in_ = new Set(ev1(flock));
    function ev1(l: Trace[]): string[] { return of(l, "emit", EV_ENTERS).filter((e) => e.card === "Bear 1" || e.card === "Gargoyle Flock").map(key); }
    expect(turnsOf(flock, "Gargoyle Flock#2").size).toBeGreaterThan(5);
    for (const k of turnsOf(flock, "Gargoyle Flock#2")) expect(in_.has(k), k).toBe(true);
    const back = play([...times(4, () => cheap("Primary Research")), ...times(4, () => cheap("Oversold Cemetery")), ...times(14, () => spell(14)), ...lands], { turns: 12 }).ev;
    for (const k of turnsOf(back, "Primary Research#2")) expect(back.some((e) => e.kind === "back" && key(e) === k), k).toBe(true);
    const bennie = play([...times(4, () => cheap("Bennie Bracks, Zoologist")), ...times(4, () => cheap("Ophiomancer")), ...lands]).ev, tokens = new Set(of(bennie, "emit", EV_CREATE_TOKEN).map(key));
    expect(turnsOf(bennie, "Bennie Bracks, Zoologist#2").size).toBeGreaterThan(2);
    for (const k of turnsOf(bennie, "Bennie Bracks, Zoologist#2")) expect(tokens.has(k), k).toBe(true);
    const when = (event: string, steps: unknown[], text: string): DeckCard => made(`At ${event}`, "Enchantment", text, { kind: "triggered", trigger: { events: [event], actor: "you" }, steps });
    const death = play([...times(4, () => cheap("Denethor, Ruling Steward")), ...times(3, () => when("upkeep", [{ op: "sacrifice", object: { control: "you", token: null, type: "creature", subtype: "bear" } }], "At the beginning of your upkeep, sacrifice a Bear.")), ...times(8, () => spell(1)), ...lands]).ev, dead = new Set(of(death, "emit", EV_DIES).map(key));
    expect(turnsOf(death, "Denethor, Ruling Steward#1").size).toBeGreaterThan(2);
    for (const k of turnsOf(death, "Denethor, Ruling Steward#1")) expect(dead.has(k), k).toBe(true);
    const put = play([...times(6, () => cheap("Lord Jyscal Guado")), ...times(6, () => { const d = when("upkeep", [{ op: "add-counter", amount: { fixed: 1 }, abilities: [0], object: { control: "you", token: null, type: "creature" } }], "At the beginning of your upkeep, put a +1/+1 counter on each creature you control."); d.tags!.abilities = [{ kind: "triggered", effect: { kind: "other" }, emits: [{ verb: "counter-added", subject: { control: "you", token: null, type: "creature", counter: "+1/+1" } }], clause: 1 }] as never; return d; }), ...lands]).ev, counted = new Set(of(put, "emit", EV_COUNTER_ADDED).map(key));
    expect(turnsOf(put, "Lord Jyscal Guado#2").size).toBe(counted.size);
  });
});

describe("a condition on an ability", () => {
  const uses = (ev: Trace[], id: string): Trace[] => steps(ev, id, "draw");
  test("Endless Atlas: three lands with one name, not two", () => {
    const id = "Endless Atlas#1", deck = (l: DeckCard[]): DeckCard[] => [...times(6, () => cheap("Endless Atlas")), ...l, ...times(10, idle)];
    expect(uses(play(deck(times(20, () => land("Island")))).ev, id).length).toBeGreaterThan(15);
    expect(uses(play(deck([...times(2, () => land("Island")), ...times(18, other)])).ev, id)).toEqual([]);
  });
  test("Arch of Orazca: from ten permanents on, tokens among them, and for the rest of the game", () => {
    const id = "Arch of Orazca#3", deck = [...times(4, () => real("Arch of Orazca")), ...times(16, () => land("Swamp")), ...times(4, () => cheap("Ophiomancer")), ...times(12, () => spell(1))];
    const { ev } = play(deck, { turns: 10 });
    expect(uses(ev, id).length).toBeGreaterThan(5);
    for (const u of uses(ev, id)) expect(of(ev, "emit", EV_ENTERS).filter((e) => e.trial === u.trial && ev.indexOf(e) < ev.indexOf(u)).length).toBeGreaterThanOrEqual(10);
    expect(uses(play(deck.slice(0, 20), { turns: 8 }).ev, id)).toEqual([]);
    // Ten, then nine and fewer: a creature is given up each end step.
    const pyre = (): DeckCard => made("Pyre", "Enchantment", "At the beginning of your end step, sacrifice five creatures.", { kind: "triggered", trigger: { events: ["end-step"], actor: "you" }, steps: [{ op: "sacrifice", amount: { fixed: 5 }, object: { control: "you", token: null, type: "creature" } }] });
    const left = play([...deck.slice(0, 20), ...times(20, () => spell(1)), ...times(5, pyre)], { turns: 12 }).ev;
    const out = (u: Trace): number => left.slice(0, left.indexOf(u)).filter((e) => e.trial === u.trial && e.kind === "emit").reduce((n, e) => n + (e.event === EV_ENTERS ? 1 : e.event === EV_DIES ? -1 : 0), 0);
    expect(uses(left, id).some((u) => out(u) < 10)).toBe(true);
  });
  test("Baxter Building: a creature with toughness 4, not 3", () => {
    const deck = (t: string): DeckCard[] => [...times(4, () => real("Baxter Building")), ...times(16, () => land("Forest")), ...times(10, () => spell(2, "Wall", "Creature — Wall", t))];
    expect(uses(play(deck("4")).ev, "Baxter Building#3").length).toBeGreaterThan(3);
    expect(uses(play(deck("3")).ev, "Baxter Building#3")).toEqual([]);
  });
  test("Sea Gate Wreckage: with an empty hand only, after the spells and before an ability that fills it", () => {
    const { ev } = play([...times(12, () => real("Sea Gate Wreckage")), ...times(10, () => land("Island")), ...times(12, () => spell(1)), ...times(4, () => cheap("Endless Atlas"))], { turns: 10 });
    const own = uses(ev, "Sea Gate Wreckage#2");
    expect(own.length).toBeGreaterThan(2);
    for (const u of own) expect(u.hand).toBe(0);
  });
  test("Speaker of the Heavens: seven life over forty; Resonating Lute: seven cards in hand", () => {
    const id = "Speaker of the Heavens#2", deck = (n: number): DeckCard[] => [...times(6, () => cheap("Speaker of the Heavens")), ...times(18, () => land("Plains")), ...times(8, (i) => gains(n, i))];
    const { ev } = play(deck(7)), angels = steps(ev, id, "create");
    expect(angels.length).toBeGreaterThan(5);
    for (const a of angels) expect(a.life).toBeGreaterThanOrEqual(47);
    const lute = play([...times(6, () => cheap("Resonating Lute")), ...times(18, () => land("Island")), ...times(16, idle)], { turns: 10 }).ev, drew = uses(lute, "Resonating Lute#3");
    expect(drew.length).toBeGreaterThan(5);
    for (const u of drew) expect(u.hand).toBeGreaterThanOrEqual(7);
  });
  test("Cephalid Coliseum is not used: it is given up for its card, and we give no land up for one", () => {
    const { ev } = play([...times(6, () => real("Cephalid Coliseum")), ...times(14, () => land("Island")), ...times(12, () => spell(1))], { turns: 9 });
    expect(ev.some((e) => e.kind === "step" && e.clause?.startsWith("Cephalid Coliseum") === true)).toBe(false);
  });
});

test("the card types of a graveyard are card types alone: a split card of two instants is one (CR 709.4)", () => {
  const ice = spell(2, "Fire // Ice", "Instant // Instant"); ice.card = { ...ice.card, layout: "split" } as never;
  const on = { kind: "yard", need: 2, kinds: true, text: "" } as const;
  expect([...new Set(askedOf({ steps: [], asks: { if: on } } as never, [["x", ice]], new Set<string>()).types!.get("x"))]).toEqual(["instant"]);
  expect(byThePrint(on, { out: [], yard: [ice.card], hand: 0, life: 40, from: 40, lost: 0, about: undefined })).toEqual({ holds: false, how: "exact" });
});

test("the same question from the print", () => {
  const w = (over: Partial<Seen>): Seen => ({ out: [], yard: [], hand: 0, life: 40, from: 40, lost: 0, about: undefined, ...over });
  const p = (d: DeckCard, over: Partial<Seen["out"][number]> = {}): Seen["out"][number] => ({ card: d.card, counters: undefined, own: false, fresh: false, ...over });
  const text = "";
  expect(byThePrint({ kind: "gained", need: 3, text }, w({ life: 41, from: 40, lost: 2 }))).toEqual({ holds: true, how: "exact" });
  expect(byThePrint({ kind: "names", need: 2, text }, w({ out: [p(land("Island")), p(land("Island"))] }))!.holds).toBe(false);
  expect(byThePrint({ kind: "yard", need: 2, kinds: true, text }, w({ yard: [spell(1, "Golem", "Artifact Creature — Golem").card] }))!.holds).toBe(true);
  expect(byThePrint({ kind: "control", need: 1, nouns: ["creature"], other: true, text }, w({ out: [p(spell(1), { own: true })] }))).toEqual({ holds: false, how: "most" });
});

test("a deck without such a card writes nothing down and plays the same games with the checks on and off", () => {
  const deck = [...times(20, () => land("Swamp")), ...times(12, (i) => spell(1 + (i % 5)))], n = countCheck.conditions;
  const { res } = play(deck);
  expect(countCheck.conditions).toBe(n);
  for (const c of CHECKS) c.on = false;
  try { expect(JSON.stringify(play(deck).res)).toBe(JSON.stringify(res)); } finally { for (const c of CHECKS) c.on = true; }
});
