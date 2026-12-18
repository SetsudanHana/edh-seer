import { describe, expect, test } from "vitest";
import { deriveAsCorpus } from "../derive-worker.js";
import type { Unit } from "../schema.js";
import { mayLink, mayRuns } from "./residue.js";

/** E5b-F1 (#1993): a printed "may" covers one MAXIMAL RUN of consecutive `may` steps (owner ruling #1214: "you may A and B" makes B optional too), so `link: may` compares printed "may" tokens with RUNS, not with steps.
 *  Solemn Simulacrum's oracle text as the corpus holds it (2026-12-18): "When this creature enters, you may search your library for a basic land card, put that card onto the battlefield tapped, then shuffle.\nWhen this creature dies, you may draw a card." */
const SOLEMN = { name: "Solemn Simulacrum", typeLine: "Artifact Creature — Golem", oracleText: "When this creature enters, you may search your library for a basic land card, put that card onto the battlefield tapped, then shuffle.\nWhen this creature dies, you may draw a card.", keywords: [], colors: [], colorIdentity: [], manaValue: 4, manaCost: "{4}", power: "2", toughness: "2", layout: "normal" };
const unitsOf = (src: Record<string, unknown>): Unit[] => deriveAsCorpus({ doc: { oracleId: "x", name: String(src["name"]), canonical: [], segmentHash: "x" } as never, source: src, isToken: false }).tags.units!;
const textUnit = (text: string): Unit => unitsOf({ ...SOLEMN, name: "May Runs", oracleText: text })[0]!;

describe("link: may counts runs", () => {
  test("Solemn Simulacrum: one printed may over three optional steps is one run, and the clause reads whole", () => {
    const us = unitsOf(SOLEMN);
    const one = us.find((u) => u.clause === 1)!;
    expect(one.steps.map((s) => [s.op, s.may])).toEqual([["search", true], ["put", true], ["shuffle", true]]);
    expect(one.read.unread).not.toContain("link: may");
    expect(one.read.complete, one.read.unread.join(", ")).toBe(true);
    expect(us.find((u) => u.clause === 2)!.read.complete).toBe(true);
  });
  test("two printed mays and two separated runs stay whole", () => {
    const u = textUnit("When this creature enters, you may draw a card. Gain 1 life. You may scry 1.");
    expect(u.steps.map((s) => s.may === true)).toEqual([true, false, true]);
    expect(u.read.unread).not.toContain("link: may");
  });
  test("mayRuns: maximal runs of consecutive may steps", () => {
    const m = (...f: boolean[]): number => mayRuns(f.map((may) => ({ may })));
    expect([m(), m(false), m(true), m(true, true, true), m(true, false, true), m(true, false, true, true, false, true)]).toEqual([0, 0, 1, 1, 2, 3]);
  });
  test("one printed may over two separated runs is unread (a run with no printed may)", () => {
    // "you may A, B, then C" stored with A and C optional and B not: one token, two runs
    expect(mayLink(1, [true, false, true])).toBe(true);
    expect(mayLink(2, [true, false, true])).toBe(false);
    expect(mayLink(1, [true, true, true])).toBe(false);
    // "you may A. You may B.": two printed mays over two consecutive optional steps (one run of two, or two runs of one) is consistent; a third printed may has no step
    expect([mayLink(2, [true, true]), mayLink(3, [true, true]), mayLink(2, [true, false, true])]).toEqual([false, true, false]);
  });
  test("\"you may A. You may B.\" is complete: two printed mays over two consecutive optional steps", () => {
    const u = textUnit("When this creature enters, you may draw a card. You may discard a card.");
    expect(u.steps.map((s) => s.may === true)).toEqual([true, true]);
    expect(u.read.unread).not.toContain("link: may");
  });
  test("a printed may with no optional step, and an optional step with no printed may, both still flag", () => {
    expect(mayLink(1, [false])).toBe(true);
    expect(mayLink(0, [true])).toBe(true);
    expect(textUnit("When this creature enters, draw a card.").read.unread).not.toContain("link: may");
  });
  test("\"you may tap or untap target X\" (Twiddle, Pestermite, as the corpus holds them) is an either-or and stays unread: link: or", () => {
    const base = { typeLine: "Instant", keywords: [], colors: ["U"], colorIdentity: ["U"], manaValue: 1, manaCost: "{U}", layout: "normal" };
    const twiddle = unitsOf({ ...base, name: "Twiddle", oracleText: "You may tap or untap target artifact, creature, or land." });
    const pester = unitsOf({ ...base, name: "Pestermite", typeLine: "Creature — Faerie Rogue", oracleText: "Flash\nFlying\nWhen this creature enters, you may tap or untap target permanent.", power: "2", toughness: "1", keywords: ["Flying", "Flash"] });
    for (const u of [twiddle[0]!, pester.find((x) => x.kind === "triggered")!]) {
      expect(u.read.unread).toContain("link: or");
      expect(u.read.complete).toBe(false);
    }
  });
});
