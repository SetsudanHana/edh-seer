import { createHash } from "node:crypto";
import { describe, expect, test } from "vitest";
import stackCards from "../../fixtures/stack-cards.json" with { type: "json" };
import type { DeckCard } from "../../types.js";
import type { GateWeigher } from "../../effect-gate-weight.js";
import { answerNames } from "../held-answers.js";
import { simulateLegacy, type LegacyOptions } from "./legacy.js";
import { EV_PUT, EV_QUEUE, EV_RESOLVE, EV_SBA, FX_DRAW_END, FX_DRAW_ENTERS, FX_DRAW_UPKEEP, FX_NONE, OBJ_SPELL, OBJ_TRIGGER } from "./stack.js";

/** DRAWS ARE TRIGGERS THAT WAIT FOR PRIORITY (E5a, commit 3), on stored rows of the corpus (`fixtures/stack-cards.json`, whole `cards` + `cardTagsDerived` rows, 2026-12-15). Oracle text as stored:
 *  Elvish Visionary "When this creature enters, draw a card."; Prophetic Prism "When this artifact enters, draw a card. / {1}, {T}: Add one mana of any color."; Phyrexian Arena "At the beginning of your upkeep, you draw a card and lose 1 life.";
 *  Sinister Gnarlbark "At the beginning of your end step, draw a card and blight 1."; Thickest in the Thicket "...At the beginning of your end step, draw two cards if you control the creature with the greatest power or tied for the greatest power.";
 *  Primal Empathy "At the beginning of your upkeep, draw a card if you control a creature with the greatest power among creatures on the battlefield. Otherwise, ..."; Abzan Beastmaster "At the beginning of your upkeep, draw a card if you control the creature with the greatest toughness or tied for the greatest toughness.";
 *  Divination "Draw two cards."; Spring // Mind "Search your library for a basic land card, put it onto the battlefield tapped, then shuffle. // Aftermath ... Draw two cards." (derived as a land-fetch that also draws two);
 *  Library of Lat-Nam "An opponent chooses one - You draw three cards at the beginning of the next turn's upkeep. - You search your library for a card, put that card into your hand, then shuffle." (derived as a draw and a tutor). */
const fixture = stackCards as unknown as DeckCard[];
const real = (n: string): DeckCard => { const c = fixture.find((x) => x.card.name === n); if (!c) throw new Error(`fixture has no ${n}`); return structuredClone(c); };
const filler = (name: string, typeLine: string, manaValue: number, manaCost: string): DeckCard => ({ card: { name, typeLine, oracleText: "", keywords: [], colors: [], manaValue, manaCost } as never, tags: null });
const lands = (): DeckCard[] => [...Array.from({ length: 9 }, () => real("Forest")), ...Array.from({ length: 8 }, () => real("Swamp")), ...Array.from({ length: 8 }, () => real("Island"))];
/** Every draw engine and an enters draw, castable with the lands above. */
const engineDeck = (): DeckCard[] => [...lands(), ...["Phyrexian Arena", "Sinister Gnarlbark", "Thickest in the Thicket", "Elvish Visionary", "Prophetic Prism", "Spectral Sailor", "Primal Empathy", "Abzan Beastmaster", "Sol Ring", "Llanowar Elves"].map(real), ...Array.from({ length: 12 }, (_, i) => filler(`Five ${i}`, "Sorcery", 5, "{4}{G}"))];
/** The spells that draw and also fetch or tutor. */
const spellDeck = (): DeckCard[] => [...lands(), ...["Divination", "Spring // Mind", "Library of Lat-Nam", "Sol Ring", "Llanowar Elves", "Elvish Visionary"].map(real), ...Array.from({ length: 14 }, (_, i) => filler(`Five ${i}`, "Sorcery", 5, "{4}{G}"))];
/** A gate weight that is no whole number, so a gated draw is a fraction the game carries. */
const half: GateWeigher = { of: () => ({ weight: 0.4, conditional: true, basis: "ungated" }) };

interface Ev { ev: number; kind: number; fx: number; src: unknown; name: string; amount: number }
const trace = (d: DeckCard[], extra: Partial<LegacyOptions> = {}): Ev[] => {
  const events: Ev[] = [];
  const o = { ...answerNames(d), trials: 300, turns: 12, seed: 3, holdUp: 0, clauses: false, ...extra, stackTrace: (ev: number, kind: number, fx: number, src: unknown) => {
    // A state-based action check (a draw that found the library empty asks for one) is the next test file's subject.
    if (ev === EV_SBA) return;
    const s = src as { name?: string; card?: { name: string }; d?: { upkeep: number; endStep: number } } | null;
    const amount = fx === FX_DRAW_UPKEEP ? s?.d?.upkeep ?? 0 : fx === FX_DRAW_END ? s?.d?.endStep ?? 0 : 0;
    events.push({ ev, kind, fx, src, name: s?.name ?? s?.card?.name ?? s?.d?.toString() ?? "?", amount });
  } } as LegacyOptions;
  simulateLegacy(d, o);
  return events;
};
const json = (r: unknown): string => JSON.stringify(r, (_k, v) => (v instanceof Map ? [...v] : v instanceof Set ? [...v] : v));
const digest = (d: DeckCard[], extra: Partial<LegacyOptions>): string => createHash("sha256").update(json(simulateLegacy(d, { ...answerNames(d), trials: 400, turns: 12, seed: 9, holdUp: 1, cardsAvailable: "perGame", doNothing: "perGame", clauses: false, ...extra } as LegacyOptions))).digest("hex");

describe("a permanent's enters draw is a trigger: it waits, and goes on the stack at the next priority (CR 603.6a, 603.3)", () => {
  const events = trace(engineDeck());
  test("the permanent resolves first, then its draw triggers and waits, then goes on the stack and resolves, with nothing between", () => {
    const at: number[] = [];
    events.forEach((e, i) => { if (e.ev === EV_QUEUE && e.fx === FX_DRAW_ENTERS) at.push(i); });
    expect(at.length, "enters draws happened").toBeGreaterThan(20);
    for (const i of at) {
      expect(events[i - 1]!.ev).toBe(EV_RESOLVE);
      expect(events[i - 1]!.kind).toBe(OBJ_SPELL);
      expect(["Elvish Visionary", "Prophetic Prism"]).toContain(events[i - 1]!.name);
      expect([events[i + 1]!.ev, events[i + 1]!.kind, events[i + 1]!.fx]).toEqual([EV_PUT, OBJ_TRIGGER, FX_DRAW_ENTERS]);
      expect([events[i + 2]!.ev, events[i + 2]!.kind, events[i + 2]!.fx]).toEqual([EV_RESOLVE, OBJ_TRIGGER, FX_DRAW_ENTERS]);
    }
  });
  test("every cast of a permanent with an enters draw has one trigger, and a card that only draws when it is cast has none", () => {
    const casts = events.filter((e) => e.ev === EV_RESOLVE && e.kind === OBJ_SPELL && (e.name === "Elvish Visionary" || e.name === "Prophetic Prism"));
    expect(events.filter((e) => e.ev === EV_QUEUE && e.fx === FX_DRAW_ENTERS).length).toBe(casts.length);
    const spells = trace(spellDeck());
    const divinations = spells.filter((e) => e.ev === EV_PUT && e.kind === OBJ_SPELL && e.name === "Divination");
    expect(divinations.length, "Divination is cast").toBeGreaterThan(0);
    // Divination, Spring // Mind and Library of Lat-Nam are instants and sorceries: their draw is a part of the resolution, no trigger.
    const fromSpells = spells.filter((e) => e.ev === EV_QUEUE && e.fx === FX_DRAW_ENTERS).length;
    const visionaries = spells.filter((e) => e.ev === EV_RESOLVE && e.kind === OBJ_SPELL && e.name === "Elvish Visionary").length;
    expect(fromSpells).toBe(visionaries);
  });
});

describe("the upkeep and end-step draws trigger as the step begins and resolve in the engines' order (CR 503.1a, 603.3, 603.3b)", () => {
  const events = trace(engineDeck(), { gates: half });
  /** The runs of queued triggers: each is put on the stack together, at the priority after them. */
  const groups: Ev[][] = [];
  events.forEach((e, i) => { if (e.ev === EV_QUEUE && (i === 0 || events[i - 1]!.ev !== EV_QUEUE)) { const g: Ev[] = []; for (let j = i; events[j]?.ev === EV_QUEUE; j++) g.push(events[j]!); groups.push(g); } });
  const phase = groups.filter((g) => g.every((e) => e.fx === FX_DRAW_UPKEEP || e.fx === FX_DRAW_END));
  test("simultaneous triggers: all are queued before any goes on the stack, put on last-first, and resolve first-queued first", () => {
    const several = phase.filter((g) => g.length >= 2);
    expect(several.length, "a step with two engines triggering").toBeGreaterThan(5);
    for (const g of several) {
      const start = events.indexOf(g[0]!);
      const puts = events.slice(start + g.length, start + 2 * g.length);
      expect(puts.map((e) => [e.ev, e.fx])).toEqual(g.map((e) => [EV_PUT, e.fx]));
      expect(puts.map((e) => e.src)).toEqual(g.map((e) => e.src).reverse());
      const resolves = events.slice(start + 2 * g.length, start + 3 * g.length);
      expect(resolves.map((e) => [e.ev, e.src])).toEqual(g.map((e) => [EV_RESOLVE, e.src]));
    }
  });
  test("an engine's draw is the def's share of the step: no trigger for an engine with none, and the gated ones are fractions", () => {
    for (const g of phase) for (const e of g) expect(e.amount, e.name).toBeGreaterThan(0);
    const fractional = phase.flat().filter((e) => !Number.isInteger(e.amount));
    expect(fractional.length, "gated engines carry a fraction").toBeGreaterThan(5);
  });
  test("nothing goes on the stack between a resolution and its priority except what was queued before it", () => {
    // The trace never shows a trigger put on the stack without a queue event before it, and a put trigger is always on the stack alone with its group.
    let waiting = 0;
    for (const e of events) {
      if (e.ev === EV_QUEUE) waiting++;
      else if (e.ev === EV_PUT && e.kind === OBJ_TRIGGER) { expect(waiting, "a trigger was put on the stack that never triggered").toBeGreaterThan(0); waiting--; }
    }
    expect(waiting).toBe(0);
  });
});

describe("a spell that draws and fetches or tutors keeps its draw in its own resolution (order is pinned by the digest below)", () => {
  test("a spell that draws and fetches, and one that draws and tutors, are cast with no trigger of their own", () => {
    const events = trace(spellDeck());
    for (const n of ["Spring // Mind", "Library of Lat-Nam"]) {
      const cast = events.filter((e) => e.ev === EV_PUT && e.kind === OBJ_SPELL && e.name === n);
      expect(cast.length, n).toBeGreaterThan(0);
      for (const e of cast) { const i = events.indexOf(e); expect([events[i + 1]!.ev, events[i + 1]!.name]).toEqual([EV_RESOLVE, n]); }
    }
    expect(FX_NONE).toBe(0);
  });
});

/** The pins: the result of these inputs on main 67093182 (before the stack), sha256 of its JSON. A draw that moved, or a fraction added in another order, changes it. */
describe("the result is main's", () => {
  test("two engines with fractional draws and an enters draw", () => {
    const d = digest(engineDeck(), { gates: half });
    if (process.env.PRINT_DIGEST) console.log("DIGEST engines", d);
    expect(d).toBe("9d40ab02135c5c62b8791aba89a6426862724414d057dff2004d8be7aef615ed");
  });
  test("a draw and a fetch, a draw and a tutor, a cantrip", () => {
    const d = digest(spellDeck(), {});
    if (process.env.PRINT_DIGEST) console.log("DIGEST spells", d);
    expect(d).toBe("4788a6cd25d83b99c3b0e92ad18efee8024ac684fec9960c72e1482da791cbd7");
  });
});
