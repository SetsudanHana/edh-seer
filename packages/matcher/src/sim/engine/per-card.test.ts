import { expect, test } from "vitest";
import type { DeckCard } from "../../types.js";
import { perCard } from "./per-card.js";

const card = (name: string): DeckCard => ({ card: { name } as DeckCard["card"], tags: null });

test("a card is read once, and again when its card or its tags are replaced", () => {
  let reads = 0;
  const nameOf = perCard((dc) => { reads++; return `${dc.card.name}/${dc.tags === null ? "-" : "tags"}`; });
  const a = card("A"), b = card("B");
  expect([nameOf(a), nameOf(b), nameOf(a), nameOf(b)]).toEqual(["A/-", "B/-", "A/-", "B/-"]);
  expect(reads).toBe(2);
  a.card = { ...a.card, name: "A2" };
  expect(nameOf(a)).toBe("A2/-");
  a.tags = {} as NonNullable<DeckCard["tags"]>;
  expect(nameOf(a)).toBe("A2/tags");
  expect(reads).toBe(4);
  // Two objects of one card are two readings.
  expect(nameOf({ ...a })).toBe("A2/tags");
  expect(reads).toBe(5);
});
