/** THE CLAUSE SHADOW (E5b T1): the classes on golden cards (the matcher's frozen DERIVE-621 fixtures) and on synthetic readings. */
import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";
import type { DeckCard } from "@edh-seer/matcher/types";
import { classOf, groupOf, reportOf, shadowOf, summarise, worklistOf, type CardRow } from "./clause-shadow-core.js";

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
    const sk = [{ card: "x", clause: 1, reason: "zone: hand", all: ["zone: hand"], class: "unhandled" as const, verbs: ["search"] }, { card: "x", clause: 2, reason: "cond: trigger", all: ["cond: trigger"], class: "unhandled" as const, verbs: ["draw"] }];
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
  test("Brainstorm: lost (the old reading nets draw 3 and the put-back to 1), `zone: library` (CF1b carries the hand it comes from; the library's position is still unread); its deck count is the decks that hold it (2)", () => {
    expect(by("Brainstorm")).toMatchObject({ class: "lost", old: { once: 1 }, reason: "zone: library", decks: 2 });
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
    expect(sum.lostReasons[0]).toEqual(["zone: library", { cards: 1, weighted: 2 }]);
    const md = reportOf(s, { deriveVersion: 621, commit: "x" });
    expect(md).toContain("**Brainstorm** (2 decks)");
    expect(md).toContain("Draw three cards, then put two cards from your hand");
  });

  test("Sakura-Tribe Elder is KEPT (a nonland activated fetch: the old reading is the fetch spell, `searchNames`; the clause is an activated search to the battlefield; the census's 'lost: no unit' was an unmapped fact), as Evolving Wilds is for the land's activation", () => {
    const f = shadowOf([{ id: "F", library: [dc("Sakura-Tribe Elder"), dc("Evolving Wilds"), dc("Wayfarer's Bauble")], commanders: [] }]);
    for (const [n, k] of [["Sakura-Tribe Elder", "fetchSpell"], ["Evolving Wilds", "fetchAct"]] as const) {
      expect(f.rows.find((r) => r.name === n)).toMatchObject({ class: "kept", old: { [k]: true }, new: { [k]: true } });
    }
    // Wayfarer's Bauble: no extractor reads its fetch (the accelerant marks do), so the clause is a gain
    expect(f.rows.find((r) => r.name === "Wayfarer's Bauble")).toMatchObject({ class: "gained", old: {}, new: { fetchSpell: true } });
  });
  test("Preordain: its draw is read by both (kept); the scry is the one clause's extra", () => {
    const f = shadowOf([{ id: "P", library: [dc("Preordain")], commanders: [] }]);
    expect(f.rows[0]).toMatchObject({ class: "kept", old: { once: 1 }, new: { once: 1 }, extras: ["scry @ spell"] });
    expect(f.scry).toEqual({ clauses: 1, cards: 1 });
  });
});

describe("held cards (6)", () => {
  test("Cryptic Command is HELD (an answer the no-opponents preset never casts): its own class, whatever its readings", () => {
    const deck = { id: "H", library: [dc("Cryptic Command"), dc("Phyrexian Arena")], commanders: [] };
    const s = shadowOf([deck, { ...deck, id: "H2" }]);
    const c = s.rows.find((r) => r.name === "Cryptic Command")!;
    expect(c).toMatchObject({ class: "held", heldDecks: 2 });
    expect(s.rows.find((r) => r.name === "Phyrexian Arena")!.class).toBe("kept");
    const sum = summarise(s.rows);
    expect(sum.distinct.held).toBe(1);
    expect(sum.weighted.held).toBe(2);
    expect(sum.distinct.lost + sum.distinct.kept + sum.distinct.gained).toBe(1);
  });
});

describe("the worklist by fix site", () => {
  test("every reason of the vocabulary names a group, in order", () => {
    expect(groupOf("cost: unsettled")).toBe("cost");
    expect(groupOf("order: unverified")).toBe("order");
    expect(groupOf("zone: hand")).toBe("to");
    expect(groupOf("link: may")).toBe("links");
    expect(groupOf("who: another player performs")).toBe("seats");
    expect(groupOf("trigger: actor each-opponent")).toBe("seats");
    expect(groupOf("later: counted amount")).toBe("later");
    expect(groupOf("op: proliferate")).toBe("ops");
    expect(groupOf("action: create (E7a)")).toBe("engine");
    expect(groupOf("step: mana unread")).toBe("carry");
    expect(groupOf("filter: type spell")).toBe("carry");
    expect(groupOf("filter: no object")).toBe("derive");
    expect(groupOf("something new")).toBe("unclassed");
  });
  test("a lost card is `alone`-rescued only when every reason of its unit is in the group", () => {
    const f = shadowOf([{ id: "W", library: [dc("Brainstorm"), dc("Braids, Arisen Nightmare"), dc("Polluted Delta"), dc("Scalding Tarn")], commanders: [] }]);
    const w = worklistOf(f.rows);
    const by = (id: string) => w.items.find((i) => i.id === id)!;
    expect(by("to").first.cards).toBe(1);
    expect(by("to").alone.cards).toBe(1);
    // CF1b: Polluted Delta (the life cost) and Scalding Tarn (the cost and the order check) read completely now: they are kept, so no lost card has the cost or the order reason
    expect(by("cost").first.cards).toBe(0);
    expect(by("order").first.cards).toBe(0);
    expect(f.rows.filter((r) => r.class === "kept").map((r) => r.name).sort()).toEqual(["Polluted Delta", "Scalding Tarn"]);
    expect(w.lostCards).toBe(f.rows.filter((r) => r.class === "lost").length);
  });
});
