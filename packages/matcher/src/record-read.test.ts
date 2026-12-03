import { expect, test } from "vitest";
import { physicalCardsOf, readOfRecord } from "./record-read.js";

test("a record with null tags is unread; otherwise the tags' clauseSource decides", () => {
  expect(readOfRecord({ tags: null })).toBe("unread");
  expect(readOfRecord({ tags: { clauseSource: "grammar" } })).toBe("grammar-read");
  expect(readOfRecord({ tags: { clauseSource: "model" } })).toBe("model-read");
});

test("tags with no clauseSource are unread, never guessed", () => {
  expect(readOfRecord({ tags: {} })).toBe("unread");
  expect(readOfRecord({})).toBe("unread");
});

test("a two-faced card is one physical card, a basic keeps its copies, the companion is left out", () => {
  const cards = [
    { name: "Sol Ring", isCommander: false },
    { name: "Fell the Profane", cardName: "Fell the Profane // Fell Mire", isCommander: false },
    { name: "Fell Mire", cardName: "Fell the Profane // Fell Mire", face: 1, isCommander: false },
    { name: "Forest", isCommander: false },
    { name: "Lurrus of the Dream-Den", isCommander: false, isCompanion: true },
  ];
  expect(physicalCardsOf({ cards, quantities: { Forest: 30 } })).toEqual([
    { name: "Sol Ring", copies: 1 },
    { name: "Fell the Profane // Fell Mire", copies: 1 },
    { name: "Forest", copies: 30 },
  ]);
});
