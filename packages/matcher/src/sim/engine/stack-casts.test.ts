import { expect, test } from "vitest";
import goldfishCards from "../../fixtures/goldfish-cards.json" with { type: "json" };
import type { DeckCard } from "../../types.js";
import { answerNames } from "../held-answers.js";
import { simulateLegacy, type LegacyOptions } from "./legacy.js";
import { EV_PUT, EV_QUEUE, EV_RESOLVE, EV_SBA, FX_NONE, OBJ_ABILITY, OBJ_SPELL, OBJ_TRIGGER } from "./stack.js";

/** EVERY CAST AND ACTIVATION GOES THROUGH THE STACK (E5a, commit 2), on stored rows of the corpus (`fixtures/goldfish-cards.json`, whole `cards` + `cardTagsDerived` rows): Sol Ring "{T}: Add {C}{C}.", Llanowar Elves "{T}: Add {G}.", Kodama's Reach (a land-fetch spell), Dark Ritual (a ritual),
 *  Polluted Delta (a fetchland: an activated ability), Prophetic Prism. Nothing responds, so each object put on the stack is on top when all players pass and resolves at once (CR 405.5): the trace alternates put and resolve of the same object and the stack is empty between. */
const real = (n: string): DeckCard => { const c = (goldfishCards as unknown as DeckCard[]).find((x) => x.card.name === n); if (!c) throw new Error(`fixture has no ${n}`); return structuredClone(c); };
const filler = (name: string, typeLine: string, manaValue: number, manaCost: string): DeckCard => ({ card: { name, typeLine, oracleText: "", keywords: [], colors: [], manaValue, manaCost } as never, tags: null });
const deck = (): DeckCard[] => [
  ...Array.from({ length: 13 }, () => real("Forest")),
  ...Array.from({ length: 13 }, () => real("Swamp")),
  real("Polluted Delta"), real("Sol Ring"), real("Llanowar Elves"), real("Kodama's Reach"), real("Dark Ritual"), real("Prophetic Prism"), real("Mind Stone"),
  ...Array.from({ length: 12 }, (_, i) => filler(`Beast ${i}`, "Creature — Beast", 3, "{2}{G}")),
  ...Array.from({ length: 12 }, (_, i) => filler(`Five ${i}`, "Sorcery", 5, "{4}{G}")),
  ...Array.from({ length: 6 }, (_, i) => filler(`Black ${i}`, "Creature — Horror", 5, "{1}{B}{B}{B}{B}")),
  filler("Free Charm", "Artifact", 0, "{0}"),
];
const run = (extra: Partial<LegacyOptions> = {}): { events: { ev: number; kind: number; fx: number; name: string }[]; trace: string[] } => {
  const d = deck();
  const events: { ev: number; kind: number; fx: number; name: string }[] = [];
  const o = { ...answerNames(d), trials: 300, turns: 10, seed: 11, holdUp: 0, ...extra, stackTrace: (ev: number, kind: number, fx: number, src: unknown) => { events.push({ ev, kind, fx, name: (src as { name?: string } | null)?.name ?? (src as { card?: { name: string } } | null)?.card?.name ?? "?" }); } } as LegacyOptions;
  simulateLegacy(d, o);
  return { events, trace: events.map((e) => `${e.ev}:${e.kind}:${e.name}`) };
};

test("every spell cast and every activation is put on the stack and resolves, last in first out (CR 601.2i, 602.2, 405.5)", () => {
  // The triggers (an enters draw) have their own tests (clause-run.test.ts); here the spells and abilities.
  const events = run().events.filter((e) => e.kind !== OBJ_TRIGGER && e.ev !== EV_QUEUE && e.ev !== EV_SBA);
  const puts = events.filter((e) => e.ev === EV_PUT);
  expect(puts.length, "a game with casts has stack events").toBeGreaterThan(300);
  // Nothing responds: each put is followed at once by the resolution of the same object.
  for (let i = 0; i < events.length; i += 2) {
    expect(events[i]!.ev, `event ${i}`).toBe(EV_PUT);
    expect(events[i + 1]!.ev, `event ${i + 1}`).toBe(EV_RESOLVE);
    expect(events[i + 1]!.name).toBe(events[i]!.name);
    expect(events[i + 1]!.kind).toBe(events[i]!.kind);
  }
  expect(events.length % 2).toBe(0);
});

test("each kind of cast site is on the stack: accelerant, ritual, land-fetch spell, free spell, plain permanent, fetchland activation, a rock given up for a card", () => {
  const { events } = run();
  const spells = new Set(events.filter((e) => e.ev === EV_PUT && e.kind === OBJ_SPELL && e.fx === FX_NONE).map((e) => e.name));
  for (const n of ["Sol Ring", "Llanowar Elves", "Kodama's Reach", "Dark Ritual", "Prophetic Prism", "Free Charm"]) expect(spells.has(n), n).toBe(true);
  expect([...spells].some((n) => n.startsWith("Beast")), "a plain creature").toBe(true);
  expect([...spells].some((n) => n.startsWith("Five")), "a plain sorcery").toBe(true);
  // A fetchland is an activated ability, not a spell (CR 602.2), and a land play is not on the stack at all (CR 116.2a).
  const abilities = events.filter((e) => e.ev === EV_PUT && e.kind === OBJ_ABILITY);
  expect(abilities.length).toBeGreaterThan(0);
  expect(new Set(abilities.map((e) => e.name))).toEqual(new Set(["Polluted Delta", "Mind Stone"]));
  expect(spells.has("Forest")).toBe(false);
  expect(spells.has("Polluted Delta")).toBe(false);
});

test("the trace changes nothing: the result is the same with and without a sink", () => {
  const d = deck();
  const base = { ...answerNames(d), trials: 150, turns: 10, seed: 5, holdUp: 1, cardsAvailable: "perGame", doNothing: "perGame" } as LegacyOptions;
  const json = (r: unknown): string => JSON.stringify(r, (_k, v) => (v instanceof Map ? [...v] : v instanceof Set ? [...v] : v));
  expect(json(simulateLegacy(d, { ...base, stackTrace: () => {} }))).toBe(json(simulateLegacy(d, base)));
});
