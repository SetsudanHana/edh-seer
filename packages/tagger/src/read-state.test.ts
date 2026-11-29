import { expect, test } from "vitest";
import { pageReadOf, readStateOf, type CardFacts } from "./read-state.js";

const base: CardFacts = { name: "The Mind Stone", hasAnswer: false, answerMatchesText: false, textHash: "t", grammarComplete: false, clausesRead: 1, clausesTotal: 3 };

test("a blocker with no phrase ships without one: the census placeholder '(none)' is not a wire value (#1862 review)", () => {
  const facts: CardFacts = { ...base, blocker: { kind: "action" } };
  const read = readStateOf(facts);
  expect(read.blocker?.shape).toBe("(none)"); // the census's own placeholder, kept there
  const wire = pageReadOf(read, facts);
  expect(wire.blocker).toEqual({ kind: "action" });
  expect(JSON.stringify(wire)).not.toContain("(none)");
});

test("a blocker with a phrase ships its shape", () => {
  const facts: CardFacts = { ...base, blocker: { kind: "trigger", phrase: "Whenever The Mind Stone dies" } };
  expect(pageReadOf(readStateOf(facts), facts).blocker).toEqual({ kind: "trigger", phrase: "whenever ~ dies" });
});
