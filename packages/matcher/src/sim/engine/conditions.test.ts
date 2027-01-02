/** CONDITIONS ON A TRIGGER AND ON AN ABILITY (#1993): "if you control your commander", "if you control no Snakes", "activate only if you have the city's blessing". Real rows, derived in memory from Mongo's text and clauses (`__fixtures__/condition-cards.json`), some with another cost. The engine's checks are on in every game: each condition that the printed cards and the zones can say is worked out again from them, some both ways and some one way only. What is not (the spells cast, "is untapped", and a creature that died, a counter put or a card that left the graveyard this turn) is asked of the trace here; `byThePrint` (conditions.ts) has the list. */
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import type { DeckCard } from "../../types.js";
import { countCheck } from "./counts.js";
import { EV_CAST, EV_COUNTER_ADDED, EV_CREATE_TOKEN, EV_DIES, EV_DRAW, EV_ENTERS, EV_GAIN_LIFE, EV_LEAVES, EV_SACRIFICE, EV_UPKEEP } from "./events.js";
import { byThePrint, type Seen } from "./conditions.js";
import { askedOf } from "./more-triggers.js";
import { LATE_TOKEN, boardCheck, cycleCheck, extraCheck, simulateLegacy, tokenCheck, zoneCheck, type LegacyOptions } from "./legacy.js";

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
    // Yawgmoth's Bargain skips it too, and its own ability is not used: the draw step stays, one card a turn.
    const { ev } = play([...times(8, () => cheap("Yawgmoth's Bargain")), ...times(20, () => land("Swamp")), ...times(12, idle)]), at = came(ev, "Yawgmoth's Bargain");
    expect(at.size).toBeGreaterThan(8);
    for (const e of of(ev, "emit", EV_UPKEEP)) if (e.turn > (at.get(e.trial) ?? 99)) expect(of(ev, "emit", EV_DRAW).filter((x) => key(x) === key(e)).length, key(e)).toBe(1);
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
    const back = play([...times(4, () => cheap("Primary Research")), ...times(4, () => cheap("Oversold Cemetery")), ...times(20, () => spell(14)), ...times(10, () => land("Swamp"))], { turns: 14, trials: 20 }).ev;
    expect(turnsOf(back, "Primary Research#2").size).toBeGreaterThan(10);
    for (const k of turnsOf(back, "Primary Research#2")) expect(back.some((e) => e.kind === "back" && key(e) === k), k).toBe(true);
    // A turn in which no card left it is a turn of its own, and so below for the counters.
    const grow = (): DeckCard => { const d = structuredClone((JSON.parse(readFileSync(new URL("./__fixtures__/graveyard-take-cards.json", import.meta.url), "utf8")) as Record<string, DeckCard>)["Regrowth"]!); d.card = { ...d.card, manaCost: "{1}", manaValue: 1 } as never; return d; };
    const few = play([...times(5, () => cheap("Primary Research")), ...times(3, grow), ...times(10, (i) => gains(1, i)), ...times(18, () => land("Swamp"))], { turns: 9 }).ev, leaves = new Set(few.filter((e) => e.kind === "back").map(key));
    expect(turnsOf(few, "Primary Research#2").size).toBeGreaterThan(3);
    for (const k of turnsOf(few, "Primary Research#2")) expect(leaves.has(k), k).toBe(true);
    const bennie = play([...times(4, () => cheap("Bennie Bracks, Zoologist")), ...times(4, () => cheap("Ophiomancer")), ...lands]).ev, tokens = new Set(of(bennie, "emit", EV_CREATE_TOKEN).map(key));
    expect(turnsOf(bennie, "Bennie Bracks, Zoologist#2").size).toBeGreaterThan(2);
    for (const k of turnsOf(bennie, "Bennie Bracks, Zoologist#2")) expect(tokens.has(k), k).toBe(true);
    const when = (event: string, steps: unknown[], text: string): DeckCard => made(`At ${event}`, "Enchantment", text, { kind: "triggered", trigger: { events: [event], actor: "you" }, steps });
    const death = play([...times(4, () => cheap("Denethor, Ruling Steward")), ...times(3, () => when("upkeep", [{ op: "sacrifice", object: { control: "you", token: null, type: "creature", subtype: "bear" } }], "At the beginning of your upkeep, sacrifice a Bear.")), ...times(8, () => spell(1)), ...lands]).ev, dead = new Set(of(death, "emit", EV_DIES).map(key));
    expect(turnsOf(death, "Denethor, Ruling Steward#1").size).toBeGreaterThan(2);
    for (const k of turnsOf(death, "Denethor, Ruling Steward#1")) expect(dead.has(k), k).toBe(true);
    const sprout = (): DeckCard => { const d = when("upkeep", [{ op: "add-counter", amount: { fixed: 1 }, abilities: [0], object: "self" }], "At the beginning of your upkeep, put a +1/+1 counter on this creature."); d.card = { ...d.card, name: "Sprout", typeLine: "Creature — Plant" } as never; d.tags!.abilities = [{ kind: "triggered", effect: { kind: "other" }, emits: [{ verb: "counter-added", subject: { control: "you", token: null, self: true, counter: "+1/+1" } }], clause: 1 }] as never; return d; };
    const put = play([...times(3, () => cheap("Lord Jyscal Guado")), ...times(3, sprout), ...times(8, idle), ...times(18, () => land("Plains"))]).ev, counted = new Set(of(put, "emit", EV_COUNTER_ADDED).map(key));
    const born = (): DeckCard => { const d = sprout(); d.card = { ...d.card, name: "Seedling" } as never; (d.tags!.units as { trigger: unknown }[])[0]!.trigger = { events: ["enters"], self: true, actor: "you" }; return d; };
    const once = play([...times(3, () => cheap("Lord Jyscal Guado")), ...times(5, born), ...times(8, idle), ...times(18, () => land("Plains"))]).ev, on = new Set(of(once, "emit", EV_COUNTER_ADDED).map(key));
    expect(turnsOf(once, "Lord Jyscal Guado#2").size).toBeGreaterThan(3);
    for (const k of turnsOf(once, "Lord Jyscal Guado#2")) expect(on.has(k), k).toBe(true);
    expect(turnsOf(put, "Lord Jyscal Guado#2").size).toBeGreaterThan(10);
    for (const k of turnsOf(put, "Lord Jyscal Guado#2")) expect(counted.has(k), k).toBe(true);
  });
});

describe("what each condition leaves out", () => {
  const Z = "Zegana, Utopian Speaker", forests = times(18, () => land("Forest"));
  const fix = (name: string): DeckCard => structuredClone((JSON.parse(readFileSync(new URL("./__fixtures__/trigger-asks-cards.json", import.meta.url), "utf8")) as Record<string, DeckCard>)[name]!);
  /** A 1/9 that puts these counters on itself at each upkeep. */
  const grows = (...kinds: string[]): DeckCard => { const d = made(`Grower ${kinds.length}`, "Creature — Plant", kinds.map((k) => `At the beginning of your upkeep, put a ${k} counter on this creature.`).join("\n"), {}); d.card = { ...d.card, toughness: "9" } as never;
    d.tags!.units = kinds.map((_, i) => ({ clause: i + 1, kind: "triggered", trigger: { events: ["upkeep"], actor: "you" }, steps: [{ op: "add-counter", amount: { fixed: 1 }, abilities: [i], object: "self" }], read: { complete: true, unread: [] } })) as never;
    d.tags!.abilities = kinds.map((k, i) => ({ kind: "triggered", effect: { kind: "other" }, emits: [{ verb: "counter-added", subject: { control: "you", token: null, self: true, counter: k } }], clause: i + 1 })) as never; return d; };
  const draws = (deck: DeckCard[], id: string, extra: Partial<LegacyOptions> = {}): number => steps(play(deck, extra).ev, id, "draw").length;
  const rite = (name: string, text: string, unit: unknown): DeckCard => made(name, "Sorcery", text, { kind: "spell", steps: [unit] });
  const cubs = (n: number): DeckCard[] => times(n, () => spell(1, "Cub")), project = times(4, () => cheap("Guardian Project"));

  test("the blessing comes at the tenth permanent and beside one that prints ascend (the check says both ways)", () => {
    const arch = "Arch of Orazca", sweep = made("Sweep", "Enchantment", "At the beginning of your end step, sacrifice five creatures.", { kind: "triggered", trigger: { events: ["end-step"], actor: "you" }, steps: [{ op: "sacrifice", amount: { fixed: 5 }, object: { control: "you", token: null, type: "creature" } }] });
    const { ev } = play([...times(2, () => real(arch)), ...times(12, () => land("Swamp")), ...times(22, () => spell(1)), ...times(6, () => structuredClone(sweep))], { turns: 14, trials: 40 });
    let t = -1, n = 0, arches = 0, ten = false, bare = false, late = 0, used = 0;
    for (const e of ev) {
      if (e.trial !== t) { t = e.trial; n = arches = 0; ten = bare = false; }
      if (e.kind === "emit" && e.event === EV_ENTERS) { n++; if (e.card === arch) arches++; }
      if (e.kind === "emit" && e.event === EV_DIES) n--;
      if (n >= 10) { if (arches > 0) ten = true; else bare = true; }
      if (bare && arches > 0 && !ten) late++;
      if (e.kind === "step" && e.clause === `${arch}#3`) { used++; expect(ten).toBe(true); }
    }
    expect(used).toBeGreaterThan(5);
    // Ten without it, fewer as it came: no blessing yet.
    expect(late).toBeGreaterThan(0);
  });
  test("Guardian Project: a card of the name in the graveyard, or given up before the draw, and no card that is no creature", () => {
    const id = "Guardian Project#1", knife = made("Knife", "Enchantment", "At the beginning of your upkeep, sacrifice a creature.", { kind: "triggered", trigger: { events: ["upkeep"], actor: "you" }, steps: [{ op: "sacrifice", object: { control: "you", token: null, type: "creature" } }] });
    const { ev } = play([...project, ...times(3, () => structuredClone(knife)), ...cubs(16), ...times(18, () => land("Forest"))]), dead = new Set<number>();
    let again = 0;
    for (const e of ev) {
      if (e.kind === "emit" && e.event === EV_DIES && e.card === "Cub") dead.add(e.trial);
      if (e.kind === "emit" && e.event === EV_ENTERS && e.card === "Cub" && dead.has(e.trial)) again++;
      if (e.kind === "fire" && e.clause === id) expect(dead.has(e.trial)).toBe(false);
    }
    expect(again).toBeGreaterThan(5);
    // The one that entered goes before the draw: its own card lies in the graveyard as the name is asked again.
    const pit = made("Pit", "Enchantment", "Whenever a creature you control enters, sacrifice a creature.", { kind: "triggered", trigger: { events: ["enters"], actor: "you" }, steps: [{ op: "sacrifice", object: { control: "you", token: null, type: "creature" } }] });
    pit.tags!.abilities = [{ kind: "triggered", effect: { kind: "other" }, trigger: { verbs: ["enters"], subject: { control: "you", token: null, type: "creature" } }, emits: [], clause: 1 }] as never;
    const gone = play([...times(4, () => structuredClone(pit)), ...project, ...times(16, (i) => spell(1, `Cub ${i}`)), ...times(18, () => land("Forest"))]).ev;
    expect(fired(gone, id).length).toBeGreaterThan(steps(gone, id, "draw").length);
    // A sorcery in the graveyard and an artifact on the battlefield, both with the name.
    for (const type of ["Sorcery", "Artifact"]) {
      const same = play([...project, ...times(8, () => type === "Sorcery" ? { ...gains(1), card: { ...gains(1).card, name: "Cub" } } as DeckCard : spell(1, "Cub", type)), ...cubs(1), ...times(18, () => land("Forest"))], { trials: 40 }).ev;
      expect(fired(same, id).some((e) => same.slice(0, same.indexOf(e)).some((x) => x.trial === e.trial && x.kind === "emit" && x.event === EV_CAST && x.card === "Cub" && x.turn < e.turn)), type).toBe(true);
    }
  });
  test("\"another\": not itself (Éowyn, White Glove Gourmand; Zegana's words without the counter)", () => {
    const e = "Éowyn, Shieldmaiden#2", g = "White Glove Gourmand#2", men = times(6, () => spell(1, "Man", "Creature — Human"));
    const eowyn = [cheap("Éowyn, Shieldmaiden"), ...times(18, () => land("Plains"))];
    expect(fired(play([...eowyn, ...times(6, () => spell(1))]).ev, e)).toEqual([]);
    expect(steps(play([...eowyn, ...men]).ev, e, "create").length).toBeGreaterThan(2);
    const knife = (sub: string): DeckCard => made("Knife", "Enchantment", "At the beginning of your upkeep, sacrifice a creature.", { kind: "triggered", trigger: { events: ["upkeep"], actor: "you" }, steps: [{ op: "sacrifice", object: { control: "you", token: sub === "human", type: "creature" } }] });
    expect(fired(play([...times(6, () => cheap("White Glove Gourmand")), ...times(4, () => knife("human")), ...times(18, () => land("Swamp"))]).ev, g).length).toBeGreaterThan(5);
    const lone = cheap(Z); for (const u of lone.tags!.units as { header?: { if?: { counter?: string } } }[]) if (u.header?.if !== undefined) delete u.header.if.counter;
    expect(draws([structuredClone(lone), ...forests], `${Z}#1`)).toBe(0);
    expect(draws([structuredClone(lone), ...forests, ...times(8, () => spell(1))], `${Z}#1`)).toBeGreaterThan(1);
  });
  test("Zegana: a +1/+1 counter, and none a -1/-1 counter takes off", () => {
    const deck = (...kinds: string[]): DeckCard[] => [...times(4, () => cheap(Z, 3)), ...forests, ...times(8, () => grows(...kinds))], both = play(deck("+1/+1", "-1/-1")).ev;
    expect(draws(deck(), `${Z}#1`)).toBe(0);
    expect(draws(deck("+1/+1"), `${Z}#1`)).toBeGreaterThan(3);
    expect(new Set(both.filter((e) => e.kind === "step" && e.card === "add-counter").map((e) => e.clause)).size).toBe(2);
    expect(steps(both, `${Z}#1`, "draw")).toEqual([]);
  });
  test("the graveyard: four creature cards for Oversold Cemetery, four card types for Ishkanah", () => {
    const cheapRites = times(20, (i) => gains(1, i));
    expect(fired(play([...times(6, () => cheap("Oversold Cemetery")), ...cheapRites, ...times(18, () => land("Plains"))], { turns: 9 }).ev, "Oversold Cemetery#1")).toEqual([]);
    const id = "Ishkanah, Grafwidow#2", yard = (types: string[]): number => {
      // The cards that are discarded, one of each type at least: nothing else reaches the graveyard.
      const { ev } = play([...times(4, () => cheap("Ishkanah, Grafwidow", 9)), ...times(18, () => land("Swamp")), ...types.flatMap((x) => times(20 / types.length, (i) => spell(14, `${x} ${i}`, x)))], { turns: 14 });
      return fired(ev, id).length;
    };
    expect(yard(["Artifact Creature — Golem", "Sorcery"])).toBe(0);
    expect(yard(["Artifact Creature — Golem", "Sorcery", "Enchantment", "Instant"])).toBeGreaterThan(0);
  });
  test("Baxter Building beside Heartless Summoning: a toughness of 4 is none", () => {
    const deck = [...times(4, () => real("Baxter Building")), ...times(16, () => land("Forest")), ...times(10, () => spell(2, "Wall", "Creature — Wall", "4"))], id = "Baxter Building#3";
    const dark = (): DeckCard => { const d = fix("Heartless Summoning"); d.card = { ...d.card, manaCost: "{1}", manaValue: 1 } as never; return d; };
    const { ev } = play([...deck, ...times(2, dark)], { trials: 24 }), at = came(ev, "Heartless Summoning");
    expect(steps(ev, id, "draw").some((e) => !at.has(e.trial) || e.turn < at.get(e.trial)!)).toBe(true);
    for (const e of steps(ev, id, "draw")) expect(e.turn).toBeLessThanOrEqual(at.get(e.trial) ?? 99);
  });
  test("The Gaffer: life lost in the turn takes none of the life gained away", () => {
    const loss = (): DeckCard => rite("Toll", "You lose 1 life.", { op: "lose-life", amount: { fixed: 1 } });
    const { ev } = play([...times(6, () => cheap("The Gaffer")), ...times(18, () => land("Plains")), ...times(8, (i) => gains(3, i)), ...times(8, loss)]), turns = new Set(fired(ev, "The Gaffer#1").map(key));
    expect(ev.some((e) => e.kind === "step" && e.card === "lose-life" && turns.has(key(e)))).toBe(true);
  });
  test("Sea Gate Wreckage is used before Endless Atlas fills the hand", () => {
    const wastes = (): DeckCard => { const d = land("Island"); d.card = { ...d.card, name: "Twin Wastes", typeLine: "Land", oracleText: "{T}: Add {C}{C}.", producedMana: ["C"] } as never; return d; };
    const { ev } = play([...times(8, () => real("Sea Gate Wreckage")), ...times(8, wastes), ...times(30, () => spell(1)), ...times(4, () => cheap("Endless Atlas"))], { turns: 14, trials: 24 }), a = steps(ev, "Endless Atlas#1", "draw"), own = new Map(steps(ev, "Sea Gate Wreckage#2", "draw").map((e) => [key(e), ev.indexOf(e)]));
    const both = a.filter((e) => own.has(key(e)));
    expect(both.length).toBeGreaterThan(2);
    for (const e of both) expect(ev.indexOf(e)).toBeGreaterThan(own.get(key(e))!);
  });
  test("a token made at combat is not made where a later draw asks for one this turn, or for a creature that entered", () => {
    const late = (beside: DeckCard[]): boolean => play([cheap("Loyal Apprentice"), ...beside, ...times(20, () => land("Mountain"))], { alsoPrice: [spell(3, "Boss", "Legendary Creature — Bear")], trials: 1, turns: 1 }).res.unhandled!.some((u) => u.card === "Loyal Apprentice" && u.reason === LATE_TOKEN);
    const drake = (): DeckCard => { const d = cheap("Gargoyle Flock"); d.card = { ...d.card, name: "Watcher" } as never; for (const u of d.tags!.units as { header?: unknown; steps: unknown[] }[]) if (u.header !== undefined) u.steps = [{ op: "draw", amount: { fixed: 1 }, abilities: [] }]; return d; };
    expect([late([]), late([cheap("Bennie Bracks, Zoologist")]), late([drake()])]).toEqual([false, true, true]);
  });
});

describe("a token that is made again for nothing is given up first", () => {
  const jadar = "Jadar, Ghoulcaller of Nephalia", ZOMBIE = "Zombie Token", SOLDIER = "Human Soldier Token";
  const axe = (): DeckCard => made("Axe", "Enchantment", "At the beginning of your upkeep, sacrifice a creature token.", { kind: "triggered", trigger: { events: ["upkeep"], actor: "you" }, steps: [{ op: "sacrifice", object: { control: "you", token: true, type: "creature" } }] });
  /** Jadar's words without his condition: a Zombie each end step, and none that stands in for the last. */
  const loose = (): DeckCard => { const d = cheap(jadar); d.card = { ...d.card, name: "Raiser" } as never; for (const u of d.tags!.units as { header?: { if?: unknown } }[]) if (u.header !== undefined) delete u.header.if; return d; };
  /** What was given up, to the Axe at an upkeep or as a cost, with a Zombie and a Soldier out, each with how many Zombies there were. */
  const taken = (more: DeckCard[], axes = 2): { card: string; zombies: number }[] => {
    const out = new Map<string, number>(), at: { card: string; zombies: number }[] = [];
    let t = -1;
    for (const e of play([...more, ...times(3, () => cheap("White Glove Gourmand")), ...times(axes, axe), ...times(18, () => land("Swamp"))], { trials: 16, turns: 9 }).ev) {
      if (e.trial !== t) { t = e.trial; out.clear(); }
      if (e.kind !== "emit") continue;
      const n = (c: string): number => out.get(c) ?? 0;
      if (e.event === EV_CREATE_TOKEN) out.set(e.card, n(e.card) + 1);
      if (e.event === EV_SACRIFICE) { if (n(ZOMBIE) > 0 && n(SOLDIER) > 0) at.push({ card: e.card, zombies: n(ZOMBIE) }); out.set(e.card, n(e.card) - 1); }
    }
    return at;
  };
  test("Jadar's last Zombie before a smaller Soldier; of two Zombies the Soldier still goes, and so it does where nothing makes the Zombie again", () => {
    const one = taken(times(3, () => cheap(jadar)));
    expect(one.length).toBeGreaterThan(8);
    for (const x of one) expect(x).toEqual({ card: ZOMBIE, zombies: 1 });
    const none = taken(times(3, loose));
    expect(none.length).toBeGreaterThan(8);
    for (const x of none) expect(x.card).toBe(SOLDIER);
    const both = taken([...times(3, () => cheap(jadar)), ...times(3, loose)]), two = both.filter((x) => x.zombies > 1);
    expect(two.length).toBeGreaterThan(5);
    for (const x of two) expect(x.card).toBe(SOLDIER);
  });
  test("after the payoffs: a Soldier whose death draws goes before the Zombie", () => {
    const wake = (text: string, step: object) => (): DeckCard => { const d = made("Wake", "Enchantment", `Whenever a Human you control dies, ${text}.`, { kind: "triggered", trigger: { events: ["dies"], actor: "you" }, steps: [step] }); d.tags!.abilities = [{ kind: "triggered", effect: { kind: "other" }, trigger: { verbs: ["dies"], subject: { control: "you", token: null, subtype: "human" } }, emits: [], clause: 1 }] as never; return d; };
    // The cards it gives, and then the lesser payoffs.
    for (const [text, step] of [["draw a card", { op: "draw", amount: { fixed: 1 }, abilities: [0] }], ["you gain 1 life", { op: "gain-life", amount: { fixed: 1 } }]] as const) expect(taken([...times(3, () => cheap(jadar)), ...times(8, wake(text, step))]).some((x) => x.card === SOLDIER), text).toBe(true);
  });
  test("as a cost too, where `inOrder` says the order again", () => {
    const rite = JSON.parse(readFileSync(new URL("./__fixtures__/extra-cost-cards.json", import.meta.url), "utf8"))["Village Rites"] as DeckCard;
    const at = taken([...times(3, () => cheap(jadar)), ...times(8, () => structuredClone(rite))], 0);
    expect(at.length).toBeGreaterThan(5);
    for (const x of at) expect(x).toEqual({ card: ZOMBIE, zombies: 1 });
  });
  /** What Village Rites took with a token of ours and an older Soldier out, by game; each with how many permanents of these names were out. */
  const given = (deck: DeckCard[], token: string, names: string[], mv = 1): { card: string; out: number[] }[] => {
    const rite = JSON.parse(readFileSync(new URL("./__fixtures__/extra-cost-cards.json", import.meta.url), "utf8"))["Village Rites"] as DeckCard, at: { card: string; out: number[] }[] = [], out = new Map<string, number>(), n = (c: string): number => out.get(c) ?? 0;
    let t = -1, older = false;
    for (const e of play([...deck, ...times(3, () => cheap("White Glove Gourmand")), ...times(8, () => ({ ...structuredClone(rite), card: { ...rite.card, manaCost: `{${mv}}`, manaValue: mv } })), ...times(18, () => land("Swamp"))], { trials: 24, turns: 9 }).ev) {
      if (e.trial !== t) { t = e.trial; out.clear(); }
      if (e.kind !== "emit") continue;
      if (e.event === EV_SACRIFICE && e.card.endsWith("Token") && n(token) === 1 && n(SOLDIER) > 0 && older) at.push({ card: e.card, out: names.map(n) });
      if (e.event === EV_CREATE_TOKEN && e.card === token) older = n(SOLDIER) > 0;
      if (e.event === EV_ENTERS) out.set(e.card, n(e.card) + 1);
      if (e.event === EV_LEAVES) out.set(e.card, n(e.card) - 1);
      if (n(SOLDIER) === 0) older = false;
    }
    return at;
  };
  test("as a cost: with Jadar gone his Zombie is not made again, and the Soldier goes", () => {
    const exile = (): DeckCard => made("Knell", "Enchantment", "At the beginning of your upkeep, sacrifice a legendary creature.", { kind: "triggered", trigger: { events: ["upkeep"], actor: "you" }, steps: [{ op: "sacrifice", object: { control: "you", token: null, type: "creature", legendary: true } }] });
    const at = given([...times(4, () => cheap(jadar)), ...times(3, exile)], ZOMBIE, [jadar]), gone = at.filter((x) => x.out[0] === 0);
    expect(gone.length).toBeGreaterThan(2);
    for (const x of gone) expect(x.card).toBe(SOLDIER);
  });
  test("as a cost: Ophiomancer's Snake beside a Snake card is not the last one, and the older Soldier goes", () => {
    const at = given([...times(3, () => cheap("Ophiomancer", 2)), ...times(5, () => spell(3, "Adder", "Creature — Snake"))], "Snake Token", ["Ophiomancer", "Adder"], 3).filter((x) => x.out[0]! > 0);
    const two = at.filter((x) => x.out[1]! > 0), last = at.filter((x) => x.out[1] === 0);
    expect(two.length).toBeGreaterThan(2);
    for (const x of two) expect(x.card).toBe(SOLDIER);
    for (const x of last) expect(x.card).toBe("Snake Token");
    expect(last.length).toBeGreaterThan(0);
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
  expect(byThePrint(on, { out: [], yard: [ice.card], hand: 0, life: 40, from: 40, lost: 0, about: undefined, commanders: new Set<string>(), ten: false })).toEqual({ holds: false, how: "exact" });
});

test("the same question from the print", () => {
  const w = (over: Partial<Seen>): Seen => ({ out: [], yard: [], hand: 0, life: 40, from: 40, lost: 0, about: undefined, commanders: new Set<string>(), ten: false, ...over });
  const p = (d: DeckCard, over: Partial<Seen["out"][number]> = {}): Seen["out"][number] => ({ card: d.card, counters: undefined, own: false, fresh: false, token: false, ...over });
  const text = "";
  expect(byThePrint({ kind: "gained", need: 3, text }, w({ life: 41, from: 40, lost: 2 }))).toEqual({ holds: true, how: "exact" });
  expect(byThePrint({ kind: "names", need: 2, text }, w({ out: [p(land("Island")), p(land("Island"))] }))!.holds).toBe(false);
  expect(byThePrint({ kind: "yard", need: 2, kinds: true, text }, w({ yard: [spell(1, "Golem", "Artifact Creature — Golem").card] }))!.holds).toBe(true);
  expect(byThePrint({ kind: "control", need: 1, nouns: ["creature"], other: true, text }, w({ out: [p(spell(1), { own: true })] }))).toEqual({ holds: false, how: "most" });
  const put = (power: number, counters?: Record<string, number>): Seen["out"][number] => p({ card: { ...spell(1).card, power: String(power) }, tags: null } as DeckCard, { counters });
  // A power, and the counters that are left of both kinds.
  for (const [out, holds] of [[put(4), true], [put(3), false], [put(3, { "+1/+1": 1 }), true], [put(4, { "+1/+1": 1, "-1/-1": 2 }), false]] as const) expect(byThePrint({ kind: "control", need: 1, nouns: ["creature"], minPower: 4, text }, w({ out: [out] }))!.holds).toBe(holds);
  expect(byThePrint({ kind: "control", need: 1, nouns: ["creature"], counter: "+1/+1", text }, w({ out: [put(1, { "+1/+1": 1, "-1/-1": 1 })] }))!.holds).toBe(false);
  expect(byThePrint({ kind: "commander", text }, w({ out: [p(spell(1))], commanders: new Set(["Bear 1"]) }))).toEqual({ holds: true, how: "most" });
  expect([false, true].map((ten) => byThePrint({ kind: "blessing", text }, w({ ten })))).toEqual([{ holds: false, how: "exact" }, { holds: true, how: "exact" }]);
  expect(byThePrint({ kind: "happened", what: "token", text }, w({ out: [p(spell(1), { fresh: true, token: true })] }))).toEqual({ holds: true, how: "least" });
  for (const on of [{ kind: "untapped", text }, { kind: "happened", what: "died", text }, { kind: "happened", what: "counter", text }, { kind: "happened", what: "left-graveyard", text }] as const) expect(byThePrint(on as never, w({})), JSON.stringify(on)).toBeUndefined();
});

test("a deck without such a card writes nothing down and plays the same games with the checks on and off", () => {
  const deck = [...times(20, () => land("Swamp")), ...times(12, (i) => spell(1 + (i % 5)))], n = countCheck.conditions;
  const { res } = play(deck);
  expect(countCheck.conditions).toBe(n);
  for (const c of CHECKS) c.on = false;
  try { expect(JSON.stringify(play(deck).res)).toBe(JSON.stringify(res)); } finally { for (const c of CHECKS) c.on = true; }
});
