import { expect, test } from "vitest";
import { mapFixture } from "./orbit-map-fixture.js";
import { summaryOf, twoStepsText, farText } from "./orbit-summary.js";

test("a card with edges: counts only, with the on-plan count last", () => {
  const s = summaryOf(mapFixture(), "Cmdr");
  expect(s.sentence).toMatch(/^Cmdr: 34 edges with 18 cards\. \d+ on plan\.$/);
  expect(s.group).toBeNull();
});

test("no plan: the on-plan sentence is absent, not zero", () => {
  expect(summaryOf(mapFixture(false), "Cmdr").sentence).toBe("Cmdr: 34 edges with 18 cards.");
});

test("singular forms, and tokens", () => {
  const d = mapFixture(false);
  expect(summaryOf(d, "Solo").sentence).toBe("Solo: 4 edges with 2 cards.");
  d.cards["token:T"] = { name: "T", typeLine: "Token", isToken: true, isLand: false, isCommander: false, read: "grammar" };
  d.pairs.push({ a: "Solo", b: "token:T", group: "other", edges: [{ from: "Solo", to: "token:T", tag: "x", text: "x", read: "grammar" }] });
  expect(summaryOf(d, "Unr").sentence).toBe("Unr: 1 edge with 1 card.");
  expect(summaryOf(d, "Solo").sentence).toBe("Solo: 5 edges with 2 cards and 1 token.");
});

test("G4 falsifier: a 0-edge card in each of the three groups renders three different sentences", () => {
  const d = mapFixture();
  const role = summaryOf(d, "Tax0"), unread = summaryOf(d, "Unread0"), read = summaryOf(d, "Read0");
  for (const s of [role, unread, read]) expect(s.sentence).toMatch(/: 0 edges with the other cards in this deck\.$/);
  expect(role.group).toBe("Role by design: tax");
  expect(unread.group).toBe("Unread");
  expect(read.group).toBeNull();
  expect(new Set([role, unread, read].map((s) => `${s.sentence}|${s.group}`)).size).toBe(3);
});

test("two steps away: deck cards reached through one partner; the rest are more than two steps, in their three groups", () => {
  const s = summaryOf(mapFixture(), "Cmdr");
  expect(s.twoSteps).toEqual(["Wide"]);
  expect(twoStepsText(1)).toBe("1 card is two steps away.");
  expect(twoStepsText(3)).toBe("3 cards are two steps away.");
  expect(s.far.role).toEqual(["Tax0"]);
  expect(s.far.unread).toEqual(["Unread0"]);
  expect(s.far.read).toEqual(["Read0"]);
  expect(farText(3)).toBe("3 cards are more than two steps away.");
  expect(farText(1)).toBe("1 card is more than two steps away.");
  // every deck card is the focus, a partner, two steps, or farther: once
  const partners = 18, all = Object.values(mapFixture().cards).filter((c) => !c.isToken).length;
  expect(1 + partners + s.twoSteps.length + s.far.role.length + s.far.unread.length + s.far.read.length).toBe(all);
});

test("the farther lists follow the three-groups partition: a companion the partition leaves out is in no list", () => {
  const d = mapFixture();
  d.cards["Comp"] = { name: "Comp", typeLine: "Creature", isToken: false, isLand: false, isCommander: false, read: "unread" };
  expect(d.threeGroup.all.some((c) => c.name === "Comp")).toBe(false);
  const s = summaryOf(d, "Cmdr");
  const listed = [...s.twoSteps, ...s.far.role, ...s.far.unread, ...s.far.read];
  expect(listed).not.toContain("Comp");
  // far = (cards the three groups list) - the focus - its direct deck partners - the two-step cards
  const partners = 18;
  const far = s.far.role.length + s.far.unread.length + s.far.read.length;
  expect(far).toBe(new Set(d.threeGroup.all.map((c) => c.name)).size - 1 - partners - s.twoSteps.length);
});
