import { expect, test } from "vitest";
import type { CardTags } from "@edh-seer/tagger";
import type { GameState } from "@edh-seer/engine";
import { analyzeDeckStructured } from "./analyze.js";
import { demandedRows, resolveCensusDeck, resourceRows } from "./supply-demand-names.js";
import type { DeckCard, Hierarchy } from "./types.js";

const H: Hierarchy = { wizard: ["creature"], zombie: ["creature"] };

const dc = (name: string, abilities: CardTags["abilities"], typeLine = "Creature", extra: Partial<CardTags> = {}): DeckCard => ({
  card: { name, typeLine, oracleText: "", keywords: [], colors: [], manaValue: 0 } as never,
  tags: {
    oracleId: name, schemaVersion: 1, promptVersion: 1, model: "t",
    characteristics: { types: [typeLine.toLowerCase()], subtypes: [], colors: [], identity: [], cmc: 0, power: null, toughness: null, token: false, keywords: [] },
    abilities, ...extra,
  },
});
const me = { type: "creature", control: "you", token: null } as const;
/** Listens for a creature dying. */
const payoff = (name: string) => dc(name, [{ kind: "triggered", trigger: { verbs: ["dies"], subject: me }, effect: { kind: "lifegain" } }]);
/** Emits a creature dying. */
const outlet = (name: string) => dc(name, [{ kind: "activated", effect: { kind: "sacrifice", subject: me }, emits: [{ verb: "dies", subject: me }] }]);
/** Emits a creature entering, listened for by nobody here. */
const maker = (name: string) => dc(name, [{ kind: "activated", effect: { kind: "token-generation", subject: { ...me, token: true } }, emits: [{ verb: "enters", subject: { ...me, token: true } }] }]);
const filler = (i: number) => dc(`Filler ${i}`, []);

const DECK = (): DeckCard[] => [
  outlet("Commander"), payoff("Payoff A"), payoff("Payoff B"), outlet("Outlet"), maker("Maker"),
  ...Array.from({ length: 10 }, (_, i) => filler(i)), filler(0),
];
const COMMANDERS = new Set(["Commander"]);

test("RED-1: every key deckMath.demand lists has the producer and consumer counts it carries, and the names agree with the counts", () => {
  const deck = DECK();
  const report = analyzeDeckStructured(deck, ["Commander"], H);
  const demand = report.deckMath!.demand;
  expect(demand.length).toBeGreaterThan(0);
  const rows = resourceRows(resolveCensusDeck(deck, COMMANDERS, H, undefined), H);
  for (const d of demand) {
    const row = rows.find((r) => r.key === d.key)!;
    expect(row, d.key).toBeDefined();
    expect(row.producers).toHaveLength(d.suppliers);
    expect(row.consumers).toHaveLength(d.consumers);
  }
  const dies = rows.find((r) => r.key === "dies:type:creature")!;
  expect(dies.consumers.sort()).toEqual(["Payoff A", "Payoff B"]);
  expect(dies.producers.sort()).toEqual(["Commander", "Outlet"]);
});

test("a copy of a card is a slot of its own, as in the library deckMath counts, so a count and its names agree", () => {
  const deck = [...DECK(), payoff("Payoff A")];
  const report = analyzeDeckStructured(deck, ["Commander"], H);
  const row = resourceRows(resolveCensusDeck(deck, COMMANDERS, H, undefined), H).find((r) => r.key === "dies:type:creature")!;
  expect(row.consumers.filter((n) => n === "Payoff A")).toHaveLength(2);
  expect(row.consumers).toHaveLength(report.deckMath!.demand.find((d) => d.key === "dies:type:creature")!.consumers);
});

test("a key with a producer and no consumer is listed too, with the cards it would satisfy", () => {
  const rows = resourceRows(resolveCensusDeck(DECK(), COMMANDERS, H, undefined), H);
  const enters = rows.find((r) => r.producers.includes("Maker") && r.key.startsWith("enters"))!;
  expect(enters).toBeDefined();
  expect(enters.consumers).toEqual([]);
});

test("a game state that silences an ability is applied, as the analysis applied it", () => {
  const gated = dc("Gated", [{ kind: "triggered", requires: { marker: "monarch", min: 1 }, trigger: { verbs: ["dies"], subject: me }, effect: { kind: "lifegain" } } as never]);
  const deck = [...DECK(), gated];
  const state: GameState = {};
  const off = resourceRows(resolveCensusDeck(deck, COMMANDERS, H, state), H).find((r) => r.key === "dies:type:creature")!;
  expect(off.consumers).not.toContain("Gated");
  const on = resourceRows(resolveCensusDeck(deck, COMMANDERS, H, { monarch: true } as GameState), H).find((r) => r.key === "dies:type:creature")!;
  expect(on.consumers).toContain("Gated");
});

test("demandedRows keeps only the keys some card asks for, with their counts unchanged", () => {
  const all = resourceRows(resolveCensusDeck(DECK(), COMMANDERS, H, undefined), H);
  const kept = demandedRows(all);
  expect(kept.length).toBeGreaterThan(0);
  expect(kept.length).toBeLessThan(all.length);
  expect(kept.every((r) => r.consumers.length > 0)).toBe(true);
  expect(kept).toEqual(all.filter((r) => r.consumers.length > 0));
});

const selfEtb = (name: string) => dc(name, [{ kind: "triggered", trigger: { verbs: ["enters"], subject: { type: "creature", self: true } }, effect: { kind: "lifegain" } } as never]);

test("a trigger on the card's own entry is self-supplied: the row carries the flag deckMath's refusal carries, for every key deckMath lists", () => {
  const deck = [outlet("Commander"), selfEtb("Self A"), selfEtb("Self B"), payoff("Payoff"), ...Array.from({ length: 9 }, (_, i) => filler(i))];
  expect(deck).toHaveLength(13);
  const demand = analyzeDeckStructured(deck, ["Commander"], H).deckMath!.demand;
  const enters = demand.find((d) => d.key === "enters:type:creature")!;
  expect(enters).toMatchObject({ consumers: 2, suppliers: 0, available: null });
  const rows = resourceRows(resolveCensusDeck(deck, COMMANDERS, H, undefined), H);
  for (const d of demand) expect(rows.find((r) => r.key === d.key)!.selfSupplied, d.key).toBe(d.available === null);
  expect(rows.find((r) => r.key === "enters:type:creature")!.selfSupplied).toBe(true);
  expect(rows.find((r) => r.key === "dies:type:creature")!.selfSupplied).toBe(false);
});
