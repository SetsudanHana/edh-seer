/** HALF CARDS: the engine's own guard (`legacy.ts` `leave`). A death trigger is skipped only on the proof that nothing it watches can die (`deathsOf`). When that proof is wrong, as a later unit that adds a way to die could make it, the run stops and says so: a skipped trigger that would have fired is never a silent wrong answer. Here `deathsOf` is made to lie. */
import { readFileSync } from "node:fs";
import { expect, test, vi } from "vitest";
import type { DeckCard } from "../../types.js";
import { simulateLegacy, type LegacyOptions } from "./legacy.js";

vi.mock("./half-card.js", async (original) => ({ ...(await original<typeof import("./half-card.js")>()), deathsOf: () => ({ any: false, creature: false }) }));

const fx = JSON.parse(readFileSync(new URL("./__fixtures__/half-cards.json", import.meta.url), "utf8")) as Record<string, unknown>;
const copy = (n: string, name: string, card: Record<string, unknown>): DeckCard => { const d = structuredClone(fx[n]) as DeckCard; d.card = { ...d.card, name, ...card } as never; return d; };
const watcher = (i: number): DeckCard => {
  const d = copy("Staff of Nin", `Watcher ${i}`, { typeLine: "Creature", power: "1", toughness: "1", manaCost: "{1}", manaValue: 1, oracleText: "At the beginning of your upkeep, draw a card.\nWhenever another creature you control dies, you lose 1 life." }), t = d.tags as any;
  t.units = [t.units.find((u: { clause: number }) => u.clause === 1), { clause: 2, kind: "triggered", trigger: { events: ["dies"], actor: "you" }, steps: [{ op: "lose-life", amount: { fixed: 1 } }], read: { complete: false, unread: ["cond: trigger"] } }];
  return d;
};
const forest = (): DeckCard => ({ card: { name: "Forest", typeLine: "Basic Land — Forest", oracleText: "({T}: Add {G}.)", keywords: [], colors: [], colorIdentity: ["G"], manaValue: 0, manaCost: "", layout: "normal" }, tags: null }) as unknown as DeckCard;

test("a death that a skipped trigger watches stops the run; without the watcher the same deck plays on", () => {
  const elders = Array.from({ length: 15 }, (_, i) => copy("Sakura-Tribe Elder", `Elder ${i}`, {})), forests = Array.from({ length: 30 }, forest);
  const run = (cards: DeckCard[]) => simulateLegacy(cards, { trials: 20, turns: 6, seed: 5, holdUp: 0, answers: new Set(), protection: new Set(), halfCards: true } as LegacyOptions);
  expect(() => run([...elders, ...Array.from({ length: 15 }, (_, i) => watcher(i)), ...forests])).toThrow(/was skipped as one that cannot fire/);
  expect(() => run([...elders, ...forests])).not.toThrow();
});
