/** MORE TRIGGERS (#1993, T1), option off by default: a trigger header that is read whole runs, on the right objects only. Real rows from Mongo at DERIVE 640 (`__fixtures__/more-triggers-cards.json`), some with their cost changed so the games reach them, and once with an effect that is read put under a header (`drawsOn`). Every game is played with the engine's checks on. */
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, test, vi } from "vitest";
import type { DeckCard } from "../../types.js";
import { manaTags } from "../../mana-test-support.js";
import { planCard } from "./clause-plan.js";
import { EV_CAST, EV_DISCARD, EV_ENTERS, EV_LEAVES, EV_SACRIFICE } from "./events.js";
import { NOTHING_DIES } from "./half-card.js";
import { boardCheck, extraCheck, simulateLegacy, zoneCheck, type LegacyOptions } from "./legacy.js";
import { permanentFacts, trustedCard } from "./more-triggers.js";
import { FX_CLAUSE, newStack, priority, queueTrigger, TRIGGER_BOUND } from "./stack.js";

vi.setConfig({ testTimeout: 30_000 });
const fx = JSON.parse(readFileSync(new URL("./__fixtures__/more-triggers-cards.json", import.meta.url), "utf8")) as Record<string, unknown>;
const real = (n: string, over: Record<string, unknown> = {}): DeckCard => { const d = structuredClone(fx[n]) as DeckCard; d.card = { ...d.card, ...over } as never; return d; };
const cheap = (n: string, over: Record<string, unknown> = {}): DeckCard => real(n, { manaCost: "{1}", manaValue: 1, ...over });
const times = (n: number, f: (i: number) => DeckCard): DeckCard[] => Array.from({ length: n }, (_, i) => f(i));
const forest = (): DeckCard => ({ card: { name: "Forest", typeLine: "Basic Land — Forest", oracleText: "({T}: Add {G}.)", keywords: [], colors: [], colorIdentity: ["G"], producedMana: ["G"], manaValue: 0, manaCost: "", layout: "normal" }, tags: null }) as unknown as DeckCard;
const vanilla = (name: string, typeLine: string, power: string | null = null, over: Record<string, unknown> = {}): DeckCard => ({ card: { name, typeLine, oracleText: "", keywords: [], colors: [], colorIdentity: [], manaValue: 1, manaCost: "{1}", power, toughness: power, layout: "normal", ...over }, tags: manaTags([]) }) as unknown as DeckCard;
const big = (): DeckCard => vanilla("Big", "Creature — Bear", "3"), small = (): DeckCard => vanilla("Small", "Creature — Bear", "2"), rock = (): DeckCard => vanilla("Rock", "Artifact"), aura = (): DeckCard => vanilla("Rite", "Enchantment");

type Trace = Parameters<NonNullable<LegacyOptions["clauseTrace"]>>[0];
const play = (deck: DeckCard[], extra: Partial<LegacyOptions> = {}): { ev: Trace[]; res: ReturnType<typeof simulateLegacy> } => {
  const ev: Trace[] = [];
  const res = simulateLegacy(deck, { answers: new Set<string>(), protection: new Set<string>(), trials: 40, turns: 7, seed: 5, holdUp: 0, mulligan: false, memoCheck: true, moreTriggers: true, reportUnhandled: true, clauseTrace: (e) => ev.push(e), ...extra } as LegacyOptions);
  return { ev, res };
};
/** The names of the objects a clause triggered on, and every (trial, event) it heard. */
const heard = (ev: Trace[], id: string): Set<string> => new Set(ev.filter((e) => e.kind === "fire" && e.clause === id).map((e) => e.card));
const fires = (ev: Trace[], id: string): number => ev.filter((e) => e.kind === "fire" && e.clause === id).length;
const plan = (dc: DeckCard, on = true) => planCard(on ? trustedCard(dc) : dc, false, undefined, NOTHING_DIES);
const DRAW = { clause: 1, kind: "triggered", steps: [{ op: "draw", amount: { fixed: 1 } }], read: { complete: true, unread: [] } };
/** A real card whose one unit draws under the given trigger. */
const drawsOn = (event: string, subject: object): DeckCard => {
  const d = real("Beast Whisperer"), t = d.tags as unknown as { units: unknown[]; abilities: { trigger?: unknown }[] };
  t.units = [{ ...structuredClone((d.tags!.units as unknown[])[0]) as object, trigger: { events: [event], actor: "you" } }];
  t.abilities.forEach((a) => { if (a.trigger !== undefined) a.trigger = { verbs: [event], subject: { control: "you", token: null, ...subject } }; });
  return d;
};

beforeAll(() => { extraCheck.on = true; boardCheck.on = true; zoneCheck.on = true; });
afterAll(() => { extraCheck.on = false; boardCheck.on = false; zoneCheck.on = false; });

describe("the option", () => {
  test.each(["Beast Whisperer", "Elemental Bond", "Garruk's Packleader", "Soul of the Harvest", "Mesa Enchantress", "Enchantress's Presence", "Tatyova, Benthic Druid", "Moldervine Reclamation"])("%s runs with it and is refused by the reason it had without it", (name) => {
    const off = plan(real(name), false);
    expect(off.run).toEqual([]);
    expect([...off.reasons.values()]).toContain("cond: trigger");
    expect(plan(real(name)).run.length).toBe(1);
  });
  test("off, a game never fires it and the not-run list says what it said", () => {
    const { ev, res } = play([...times(10, () => cheap("Beast Whisperer")), ...times(15, big), ...times(25, forest)], { moreTriggers: false });
    expect(fires(ev, "Beast Whisperer#1")).toBe(0);
    expect(res.unhandled!.find((u) => u.card === "Beast Whisperer")!.reason).toBe("cond: trigger");
  });
  test("on, the not-run list and the game agree: a clause that runs is in neither list, for a commander too", () => {
    const { ev, res } = play([...times(10, () => cheap("Beast Whisperer")), ...times(15, big), ...times(25, forest)], { alsoPrice: [cheap("Mesa Enchantress")] });
    expect(fires(ev, "Beast Whisperer#1")).toBeGreaterThan(0);
    expect(res.unhandled!.filter((u) => u.card === "Beast Whisperer" || u.card === "Mesa Enchantress")).toEqual([]);
  });
  test("a card is read once, and one with no such header is itself", () => {
    const dc = real("Beast Whisperer");
    expect(trustedCard(dc)).toBe(trustedCard(dc));
    const plain = big();
    expect(trustedCard(plain)).toBe(plain);
  });
});

describe("each trigger hears the right objects only", () => {
  test("Beast Whisperer: a creature spell, not its own cast, never an artifact or an enchantment", () => {
    const { ev } = play([...times(8, () => cheap("Beast Whisperer")), ...times(6, big), ...times(6, rock), ...times(6, aura), ...times(24, forest)]);
    expect(heard(ev, "Beast Whisperer#1")).toEqual(new Set(["Big", "Beast Whisperer"]));
    // Its first copy of a game is on the stack when it is cast, so nothing hears it (CR 603.2: the ability triggers from the battlefield).
    for (let t = 0; t < 40; t++) {
      const first = ev.findIndex((e) => e.trial === t && e.kind === "emit" && e.event === EV_CAST && e.card === "Beast Whisperer");
      if (first >= 0) expect(ev[first + 1]?.kind === "fire" && ev[first + 1]!.trial === t, `trial ${t}`).toBe(false);
    }
    // Each trigger draws one card.
    expect(ev.filter((e) => e.kind === "step" && e.clause === "Beast Whisperer#1" && e.card === "draw").length).toBe(fires(ev, "Beast Whisperer#1"));
  });
  test("Elemental Bond: power 3 or greater, printed; a * is no number", () => {
    const { ev } = play([...times(8, () => cheap("Elemental Bond")), ...times(8, big), ...times(8, small), ...times(6, () => cheap("Lhurgoyf")), ...times(20, forest)]);
    expect(ev.some((e) => e.kind === "emit" && e.event === EV_ENTERS && e.card === "Lhurgoyf")).toBe(true);
    expect(heard(ev, "Elemental Bond#1")).toEqual(new Set(["Big"]));
  });
  test("Garruk's Packleader and Soul of the Harvest: another one, never themselves", () => {
    for (const name of ["Garruk's Packleader", "Soul of the Harvest"]) {
      const id = `${name}#${name.startsWith("G") ? 1 : 2}`;
      const { ev } = play([cheap(name), ...times(8, big), ...times(8, small), ...times(6, rock), ...times(17, forest)], { trials: 150 });
      expect(heard(ev, id)).toEqual(new Set(name.startsWith("G") ? ["Big"] : ["Big", "Small"]));
      expect(ev.some((e) => e.kind === "emit" && e.event === EV_ENTERS && e.card === name)).toBe(true);
    }
  });
  test("Mesa Enchantress and Enchantress's Presence: an enchantment spell", () => {
    const { ev } = play([...times(6, () => cheap("Mesa Enchantress")), ...times(6, () => cheap("Enchantress's Presence")), ...times(8, aura), ...times(6, big), ...times(22, forest)]);
    for (const id of ["Mesa Enchantress#1", "Enchantress's Presence#1"]) expect(heard(ev, id)).toEqual(new Set(["Rite", "Enchantress's Presence"]));
  });
  test("Tatyova: once for each land, a fetched one too", () => {
    const { ev } = play([cheap("Tatyova, Benthic Druid"), ...times(10, () => real("Evolving Wilds")), ...times(24, forest)], { trials: 200 });
    const id = "Tatyova, Benthic Druid#1";
    expect(heard(ev, id)).toEqual(new Set(["Evolving Wilds", "Forest"]));
    let out = false, trial = -1, entered = 0;
    for (const e of ev) {
      if (e.trial !== trial) { trial = e.trial; out = false; }
      if (e.kind !== "emit" || e.event !== EV_ENTERS) continue;
      if (e.card === "Tatyova, Benthic Druid") out = true;
      else if (out) entered++;
    }
    expect(entered).toBeGreaterThan(50);
    expect(fires(ev, id)).toBe(entered);
    // Both halves of the clause, once each.
    const steps = ev.filter((e) => e.kind === "step" && e.clause === id).map((e) => e.card);
    expect([steps.filter((s) => s === "gain-life").length, steps.filter((s) => s === "draw").length]).toEqual([entered, entered]);
  });
});

describe("what a card is on the battlefield", () => {
  const facts = (n: string) => permanentFacts(real(n));
  test("a land on the back of a creature card is played as a land: no creature enters", () => {
    expect(facts("Kazandu Mammoth // Kazandu Valley")!.types).toEqual(["land"]);
    const { ev } = play([...times(8, () => cheap("Soul of the Harvest")), ...times(12, () => real("Kazandu Mammoth // Kazandu Valley")), ...times(6, big), ...times(14, forest)]);
    expect(ev.some((e) => e.kind === "emit" && e.event === EV_ENTERS && e.card.startsWith("Kazandu"))).toBe(true);
    expect(heard(ev, "Soul of the Harvest#2")).toEqual(new Set(["Big", "Soul of the Harvest"]));
  });
  test("a God below its devotion and a sleeping Kraken are no creatures; as spells they are", () => {
    for (const n of ["Purphoros, God of the Forge", "Arixmethes, Slumbering Isle"]) expect(facts(n)!.types).not.toContain("creature");
    const { ev } = play([...times(6, () => cheap("Beast Whisperer")), ...times(6, () => cheap("Elemental Bond")), ...times(10, () => cheap("Purphoros, God of the Forge")), ...times(20, forest)]);
    expect(heard(ev, "Beast Whisperer#1")).toContain("Purphoros, God of the Forge");
    expect(heard(ev, "Elemental Bond#1")).toEqual(new Set());
  });
  test("an Enduring creature enters as a creature: its \"(It's not a creature.)\" is about its return", () => {
    const d = cheap("Beast Whisperer", { oracleText: "When Enduring Vitality dies, if it was a creature, return it to the battlefield under its owner's control. It's an enchantment. (It's not a creature.)" });
    expect(permanentFacts(d)).toBeUndefined();
  });
  test("one that enters with -1/-1 counters has no power to test; any other card is what it prints", () => {
    expect(facts("Shrewd Hatchling")).toMatchObject({ types: ["creature"] });
    expect(facts("Shrewd Hatchling")!.power).toBeUndefined();
    expect(facts("Beast Whisperer")).toBeUndefined();
  });
});

describe("a stated token or nontoken stays in the filter", () => {
  test.each([["Wildwood Mentor", 1], ["Nadier, Agent of the Duskenel", 1], ["Eloise, Nephalia Sleuth", 2]] as const)("%s#%i asks for a token: a deck that makes none never fires it", (name, clause) => {
    const def = plan(real(name)).run.find((d) => d.clause === clause)!;
    expect(def.filter).toMatchObject({ token: true });
    const { ev } = play([...times(8, () => cheap(name, { typeLine: "Creature — Elf" })), ...times(10, () => cheap("Wayfarer's Bauble")), ...times(6, big), ...times(20, forest)], { trials: 80 });
    // It was there, and cards entered, were sacrificed and left beside it.
    for (const [event, card] of [[EV_ENTERS, name], [EV_ENTERS, "Forest"], [EV_SACRIFICE, "Wayfarer's Bauble"], [EV_LEAVES, "Wayfarer's Bauble"]] as const) expect(ev.some((e) => e.kind === "emit" && e.event === event && e.card === card), `${event} ${card}`).toBe(true);
    expect(fires(ev, `${name}#${clause}`)).toBe(0);
  });
  test("nontoken with nothing else beside it, too; the owner's seat alone is no filter", () => {
    expect(plan(drawsOn("enters", { token: false })).run[0]!.filter).toMatchObject({ token: false });
    expect(plan(drawsOn("enters", {})).run[0]!.filter).toBeUndefined();
  });
});

describe("only the face in play has triggers", () => {
  const EPHARA = "Invasion of Theros // Ephara, Ever-Sheltering";
  test("the back of a Siege draws nothing while its front is there; the front's own trigger runs", () => {
    expect(plan(real(EPHARA)).run.map((d) => d.clause)).toEqual([2]);
    const { ev } = play([...times(8, () => cheap(EPHARA)), ...times(14, aura), ...times(20, forest)]);
    expect(ev.some((e) => e.kind === "emit" && e.event === EV_ENTERS && e.card === EPHARA)).toBe(true);
    expect(fires(ev, `${EPHARA}#4`)).toBe(0);
  });
  test("a card played as the land on its back: that face's header is read, the front's is not", () => {
    const faced = (face: number | undefined, over: object): number => {
      const d = drawsOn("cast", { type: "creature" });
      d.card = { ...d.card, ...over } as never;
      for (const x of [...d.tags!.units!, ...d.tags!.abilities] as { face?: number }[]) if (face === undefined) delete x.face; else x.face = face;
      return plan(d).run.length;
    };
    const mdfc = { layout: "modal_dfc", typeLine: "Creature — Elf // Land" }, land = { layout: "modal_dfc", typeLine: "Land // Land" }, front = { layout: "transform", typeLine: "Creature — Elf // Land" };
    expect([faced(undefined, mdfc), faced(0, mdfc), faced(1, mdfc)]).toEqual([0, 0, 1]);
    for (const over of [land, front, {}]) expect([faced(undefined, over), faced(0, over), faced(1, over)]).toEqual([1, 1, 0]);
  });
});

describe("a creature its own text shrinks", () => {
  const SHRINKS = ["Death's Shadow", "Geralf's Masterpiece", "Grim Strider", "Nyxathid", "Dread Slag", "Stingerback Terror", "Mogg Squad", "Sulam Djinn", "Homarid", "Snowmelt Stag", "Circle of the Moon Druid", "Canker Abomination"];
  test.each(SHRINKS)("%s has no power or toughness to test, and its mana value", (name) => {
    const f = permanentFacts(real(name))!;
    expect([f.types, f.power, f.toughness, f.manaValue]).toEqual([["creature"], undefined, undefined, real(name).card.manaValue]);
  });
  test("Elemental Bond hears none of them", () => {
    const { ev } = play([...times(8, () => cheap("Elemental Bond")), ...SHRINKS.flatMap((n) => times(2, () => cheap(n))), ...times(4, big), ...times(20, forest)], { trials: 80 });
    expect(new Set(ev.filter((e) => e.kind === "emit" && e.event === EV_ENTERS && SHRINKS.includes(e.card)).map((e) => e.card)).size).toBe(SHRINKS.length);
    expect(heard(ev, "Elemental Bond#1")).toEqual(new Set(["Big"]));
  });
  test("either number is enough: base power and toughness 1/9 for a printed 2/3", () => {
    expect(permanentFacts(cheap("Beast Whisperer", { oracleText: "As long as this creature is untapped, it has base power and toughness 1/9." }))!.power).toBeUndefined();
  });
  test("one that only grows, a pump, an activation and a shrink of others leave it as printed", () => {
    expect(permanentFacts(real("Doc Ock, Sinister Scientist"))).toBeUndefined();
    for (const oracleText of ["This creature gets +1/+1 for each -1/-1 counter on creatures your opponents control.", "Other black creatures get -1/-1.", "{1}: Until end of turn, this creature gets -1/-1 and gains flying.", "{U}: This creature becomes a Bird with base power and toughness 1/1.", "Whenever this creature attacks, it gets -1/-1 until end of turn.", "Enchanted creature gets -2/-0.", "Other creatures have base power and toughness 1/1.", "When this creature enters, target creature gets -4/-4 until end of turn."])
      expect(permanentFacts(cheap("Beast Whisperer", { oracleText })), oracleText).toBeUndefined();
  });
});

describe("the facts of each event", () => {
  const GOD = "Purphoros, God of the Forge";
  const hears = (event: string): DeckCard => { const d = drawsOn(event, { type: "creature" }); d.card = { ...d.card, manaCost: "{1}", manaValue: 1, typeLine: "Enchantment" } as never; return d; };
  const emits = (ev: Trace[], event: number, card: string): boolean => ev.some((e) => e.kind === "emit" && e.event === event && e.card === card);
  test("a discarded God is a creature card: below its devotion it is none only on the battlefield", () => {
    const { ev } = play([...times(8, () => hears("discard")), ...times(22, () => real(GOD, { manaCost: "{9}{R}", manaValue: 10 })), ...times(12, forest)], { trials: 80 });
    expect(emits(ev, EV_DISCARD, GOD)).toBe(true);
    expect(heard(ev, "Beast Whisperer#1")).toContain(GOD);
  });
  test("a commander is asked as a permanent when it enters, and as a card when it is cast", () => {
    const run = (event: string): Trace[] => play([...times(12, () => hears(event)), ...times(24, forest)], { trials: 80, alsoPrice: [cheap(GOD, { manaCost: "{4}", manaValue: 4 })] }).ev;
    const enters = run("enters"), cast = run("cast");
    expect([emits(enters, EV_ENTERS, GOD), emits(cast, EV_CAST, GOD)]).toEqual([true, true]);
    expect(heard(enters, "Beast Whisperer#1")).toEqual(new Set());
    expect(heard(cast, "Beast Whisperer#1")).toEqual(new Set([GOD]));
  });
  test("with the option off a permanent is what its card prints, as on main", () => {
    const plain = hears("enters");
    for (const u of plain.tags!.units as unknown as { read: object }[]) u.read = { complete: true, unread: [] };
    const run = (moreTriggers: boolean): Set<string> => heard(play([...times(10, () => structuredClone(plain)), ...times(12, () => cheap(GOD)), ...times(20, forest)], { moreTriggers }).ev, "Beast Whisperer#1");
    expect([run(false), run(true)]).toEqual([new Set([GOD]), new Set()]);
  });
});

test("a card object whose tags or card were replaced is read again", () => {
  const dc = real("Beast Whisperer"), first = trustedCard(dc);
  dc.card = { ...dc.card, manaValue: 9 } as never;
  const second = trustedCard(dc);
  expect([second === first, second.card.manaValue]).toEqual([false, 9]);
  dc.tags = structuredClone(dc.tags);
  (dc.tags!.units as unknown as { steps: unknown[] }[])[0]!.steps = [];
  expect(trustedCard(dc).tags!.units![0]!.steps).toEqual([]);
});

describe("what stays refused", () => {
  test.each([["Kindred Discovery", "derive: unclaimed|op: other|cond: trigger"], ["Vanquisher's Banner", "cond: trigger"], ["Sunstar Lightsmith", "cond: trigger"], ["The Lost and the Damned", "cond: trigger"], ["Welcoming Vampire", "cond: trigger"], ["Venat, Heart of Hydaelyn // Hydaelyn, the Mothercrystal", "cond: trigger"], ["Danny Pink", "kind: granted"]])("%s", (name, why) => {
    const p = plan(real(name));
    expect(p.run).toEqual([]);
    expect([...p.reasons.values()].some((r) => new RegExp(why).test(r))).toBe(true);
  });
  test("an opponent's cast is not ours: Nezahal waits for opponents, and never draws", () => {
    const p = plan(real("Nezahal, Primal Tide"));
    expect([p.run, p.opponents.has(3)]).toEqual([[], true]);
  });
  test("a clause that makes mana is not run by the clause engine: Lotus Cobra's is the mana path's, Davvol's life loss is not split from its mana", () => {
    expect(plan(real("Lotus Cobra")).run).toEqual([]);
    expect(plan(real("Davvol, Evincar of Rath")).run).toEqual([]);
  });
  test("a permanent that a keyword ends at our upkeep, beside a trusted trigger", () => {
    const golem = real("Soultether Golem");
    expect(trustedCard(golem).tags!.units!.some((u) => u.read.unread.some((r) => r.startsWith("cond: trigger")))).toBe(true);
  });
  test("a test the printed card can pass and the object fail: power 2 or less of one that dies, a noncreature permanent", () => {
    const ask = (event: string, s: object): number => plan(drawsOn(event, s)).run.length;
    const stat = (metric: string, op: string, value: number) => ({ type: "creature", stats: [{ metric, op, value }] });
    expect(ask("enters", stat("power", "gte", 3))).toBe(1);
    // One that enters is asked for what makes it bigger (trigger-filter.test.ts).
    expect(ask("enters", stat("power", "lte", 2))).toBe(1);
    for (const event of ["dies", "leaves", "sacrifice"]) for (const metric of ["power", "toughness"]) expect(ask(event, stat(metric, "lte", 2))).toBe(0);
    expect(ask("enters", { ...stat("power", "lte", 2), type: "permanent" })).toBe(0);
    expect(ask("cast", stat("mana-value", "gte", 5))).toBe(1);
    // Of a spell each card is asked: {X} and the halves of a split card (trigger-filter.test.ts).
    expect(ask("cast", stat("mana-value", "lte", 3))).toBe(1);
    expect(ask("enters", stat("mana-value", "lte", 3))).toBe(1);
    expect(ask("enters", { type: "artifact", notType: ["creature"] })).toBe(0);
    expect(ask("cast", { type: "artifact", notType: ["creature"] })).toBe(1);
  });
});

describe("a drawback", () => {
  /** Beast Whisperer with a drawback in the same clause (one more step of its unit), or in a clause of its own. */
  const LOSE = { op: "lose-life", amount: { fixed: 1 } };
  test("in the same clause it runs with it", () => {
    const d = cheap("Beast Whisperer");
    (d.tags!.units as unknown as { steps: unknown[] }[])[0]!.steps.push(LOSE);
    const { ev } = play([...times(8, () => structuredClone(d)), ...times(14, big), ...times(24, forest)]);
    const steps = ev.filter((e) => e.kind === "step" && e.clause === "Beast Whisperer#1").map((e) => e.card);
    expect(steps.filter((s) => s === "lose-life").length).toBeGreaterThan(20);
    expect(steps.filter((s) => s === "lose-life").length).toBe(steps.filter((s) => s === "draw").length);
  });
  test("in another clause that is not run it refuses the card", () => {
    const d = cheap("Beast Whisperer", { oracleText: "Whenever you cast a creature spell, draw a card.\nAt the beginning of your upkeep, sacrifice a creature." });
    (d.tags!.units as unknown[]).push({ ...DRAW, clause: 2, trigger: { events: ["upkeep"], actor: "you" }, steps: [], read: { complete: false, unread: ["derive: unclaimed"] } });
    expect(plan(d)).toMatchObject({ run: [], refusal: "derive: unclaimed" });
  });
});

test("a trusted clause that sacrifices is a way to die: the proof that lets another card skip its death trigger sees it", () => {
  const eats = cheap("Beast Whisperer");
  (eats.tags!.units as unknown as { steps: unknown[] }[])[0]!.steps.push({ op: "sacrifice", amount: { fixed: 1 }, object: { control: "you", token: null, type: "creature" } });
  const watcher = cheap("Garruk's Packleader", { name: "Watcher", oracleText: "At the beginning of your upkeep, draw a card.\nWhenever another creature you control dies, you lose 1 life." });
  (watcher.tags as unknown as { units: unknown[]; abilities: unknown[] }).units = [{ ...DRAW, trigger: { events: ["upkeep"], actor: "you" } }, { clause: 2, kind: "triggered", trigger: { events: ["dies"], actor: "you" }, steps: [{ op: "lose-life", amount: { fixed: 1 } }], read: { complete: false, unread: ["cond: trigger"] } }];
  (watcher.tags as unknown as { abilities: unknown[] }).abilities = [];
  const runs = (d: DeckCard[]): boolean => play(d).ev.some((e) => e.kind === "fire" && e.clause === "Watcher#1");
  const with_ = [...times(10, () => structuredClone(watcher)), ...times(12, big), ...times(20, forest)];
  expect(runs(with_)).toBe(true);
  expect(runs([...with_, ...times(8, () => structuredClone(eats))])).toBe(false);
});

describe("the bound", () => {
  test("a trigger that causes itself throws, never loops", () => {
    const s = newStack();
    let n = 0;
    queueTrigger(s, FX_CLAUSE, "x");
    expect(() => priority(s, { trigger: () => { n++; queueTrigger(s, FX_CLAUSE, "x"); }, sba: () => {} })).toThrow(/more than 1000 triggers/);
    expect(n).toBe(TRIGGER_BOUND);
  });
  test("as many as the bound is no loop", () => {
    const s = newStack();
    let n = 0;
    queueTrigger(s, FX_CLAUSE, "x");
    priority(s, { trigger: () => { if (++n < TRIGGER_BOUND) queueTrigger(s, FX_CLAUSE, "x"); }, sba: () => {} });
    expect(n).toBe(TRIGGER_BOUND);
  });
});
