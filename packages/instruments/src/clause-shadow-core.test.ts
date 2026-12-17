/** THE CLAUSE SHADOW (E5b T1): the classes on golden cards (the matcher's frozen DERIVE-621 fixtures) and on synthetic readings. */
import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";
import type { DeckCard } from "@edh-seer/matcher/types";
import { classOf, reportOf, shadowOf, summarise, type CardRow } from "./clause-shadow-core.js";

const fx = JSON.parse(readFileSync(new URL("../../matcher/src/sim/engine/__fixtures__/clauses-golden.json", import.meta.url), "utf8")) as Record<string, { card: Record<string, unknown>; tags: Record<string, unknown> }>;
const dc = (n: string): DeckCard => ({ card: fx[n]!.card, tags: fx[n]!.tags }) as unknown as DeckCard;

describe("classOf", () => {
  test("nothing old, a clause new: gained; nothing either side: neither", () => {
    expect(classOf({}, { once: 1 }, 1, []).class).toBe("gained");
    expect(classOf({}, {}, 0, []).class).toBe("neither");
  });
  test("same facts: kept; a different amount: changed with how; a fact missing while another is kept: changed", () => {
    expect(classOf({ once: 2 }, { once: 2 }, 1, []).class).toBe("kept");
    expect(classOf({ once: 2 }, { once: 3 }, 1, [])).toMatchObject({ class: "changed", how: ["once: old 2, new 3"] });
    expect(classOf({ once: 2, upkeep: 1 }, { once: 2 }, 1, []).class).toBe("changed");
    expect(classOf({ once: 2 }, { once: 2, act: 1 }, 1, []).how).toEqual(["act: old none, new 1"]);
  });
  test("every old fact missing: lost, with the reason of the skipped unit holding that verb", () => {
    const sk = [{ card: "x", clause: 1, reason: "zone: hand", class: "unhandled" as const, verbs: ["search"] }, { card: "x", clause: 2, reason: "cond: trigger", class: "unhandled" as const, verbs: ["draw"] }];
    expect(classOf({ tutor: true }, {}, 0, sk)).toMatchObject({ class: "lost", reason: "zone: hand" });
    expect(classOf({ once: 1 }, {}, 0, sk)).toMatchObject({ class: "lost", reason: "cond: trigger" });
  });
});

describe("shadowOf, golden cards", () => {
  const deck = { id: "T", library: ["Faithless Looting", "Evolving Wilds", "Sol Ring", "Phyrexian Arena", "Elvish Visionary", "Brainstorm", "Rhystic Study"].map(dc), commanders: [] };
  const s = shadowOf([deck, { ...deck, id: "U", library: [dc("Brainstorm")] }]);
  const by = (n: string): CardRow => s.rows.find((r) => r.name === n)!;
  test("Faithless Looting: GAINED. The old `drawOf` nets a loot (draw 2, discard 2) to nothing; the clause reads the draw and the discard apart", () => {
    expect(by("Faithless Looting")).toMatchObject({ class: "gained", old: {}, new: { once: 2 }, extras: ["discard @ spell"] });
  });
  test("Phyrexian Arena and Elvish Visionary: kept (the old reading is the same); Arena's life loss is an extra", () => {
    expect(by("Phyrexian Arena")).toMatchObject({ class: "kept", old: { upkeep: 1 }, new: { upkeep: 1 } });
    expect(by("Phyrexian Arena").extras).toEqual(["lose-life @ triggered upkeep"]);
    expect(by("Elvish Visionary")).toMatchObject({ class: "kept", old: { once: 1 }, new: { once: 1 } });
  });
  test("Brainstorm: lost (the old reading nets draw 3 and the put-back to 1), `zone: hand`; its deck count is the decks that hold it (2)", () => {
    expect(by("Brainstorm")).toMatchObject({ class: "lost", old: { once: 1 }, reason: "zone: hand", decks: 2 });
  });
  test("Rhystic Study: neither (the old extractor never ran it, the new does not compile it); Sol Ring neither (mana line)", () => {
    expect(by("Rhystic Study").class).toBe("neither");
    expect(by("Sol Ring").class).toBe("neither");
  });
  test("a commander-only card has an empty old reading: its compiled clause is gained", () => {
    const c = shadowOf([{ id: "C", library: [dc("Brainstorm")], commanders: [dc("Elvish Visionary")] }]);
    expect(c.rows.find((r) => r.name === "Elvish Visionary")).toMatchObject({ class: "gained", commanderOnly: true });
  });
  test("summary counts distinct and deck-weighted; the report lists each lost card with its oracle text", () => {
    const sum = summarise(s.rows);
    expect(sum.distinct.lost).toBe(1);
    expect(sum.weighted.lost).toBe(2);
    expect(sum.lostReasons[0]).toEqual(["zone: hand", { cards: 1, weighted: 2 }]);
    const md = reportOf(s, { deriveVersion: 621, commit: "x" });
    expect(md).toContain("**Brainstorm** (2 decks)");
    expect(md).toContain("Draw three cards, then put two cards from your hand");
  });
});
