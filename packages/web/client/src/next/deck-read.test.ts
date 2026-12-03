import { expect, test } from "vitest";
import { deckReadOf } from "./deck-read.js";

const report = { cards: [{ name: "Sol Ring" }, { name: "Forest" }, { name: "Mystery" }], quantities: { Forest: 3 } };

test("a card entry with no `read` is missing, not read from anything else", () => {
  const r = deckReadOf(report, { readStateOf: (n) => ({ "sol ring": "unread", forest: "grammar-read" } as const)[n as "forest"] });
  expect(r.counts).toEqual({ "grammar-read": 3, "model-read": 0, unread: 1 });
  expect(r.missing).toEqual([{ name: "Mystery", copies: 1 }]);
});
