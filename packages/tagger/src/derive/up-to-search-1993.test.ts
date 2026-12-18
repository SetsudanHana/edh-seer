import { describe, expect, test } from "vitest";
import { deriveAsCorpus } from "../derive-worker.js";
import type { Unit } from "../schema.js";

/** E5b-F2 (#1993): "search your library for up to two basic land cards" is a search for up to TWO cards (CR 701.23a: the player may find fewer, 701.23b), so the step stores `amount: {fixed: 2}` with `upTo: true` and the counted-amount residue clears.
 *  Oracle text as the corpus holds it (2026-12-18). */
const BASE = { typeLine: "Sorcery", keywords: [], colors: ["G"], colorIdentity: ["G"], manaValue: 3, manaCost: "{2}{G}", layout: "normal" };
const CULTIVATE = "Search your library for up to two basic land cards, reveal those cards, put one onto the battlefield tapped and the other into your hand, then shuffle.";
const unitsOf = (name: string, oracleText: string): Unit[] => deriveAsCorpus({ doc: { oracleId: "x", name, canonical: [], segmentHash: "x" } as never, source: { ...BASE, name, oracleText }, isToken: false }).tags.units!;

describe("an up-to-N search stores its count", () => {
  test("Explosive Vegetation: amount 2, upTo, no counted amount, the unit reads whole", () => {
    const u = unitsOf("Explosive Vegetation", "Search your library for up to two basic land cards, put them onto the battlefield tapped, then shuffle.")[0]!;
    const s = u.steps.find((x) => x.op === "search")!;
    expect(s.amount).toEqual({ fixed: 2 });
    expect(s.upTo).toBe(true);
    expect(s.unread).toBeUndefined();
    expect(u.read.unread, u.read.unread.join(", ")).toEqual([]);
    expect(u.read.complete).toBe(true);
  });
  test("Nissa's Renewal: up to three", () => {
    const u = unitsOf("Nissa's Renewal", "Search your library for up to three basic land cards, put them onto the battlefield tapped, then shuffle. You gain 7 life.")[0]!;
    expect(u.steps.find((x) => x.op === "search")).toMatchObject({ amount: { fixed: 3 }, upTo: true });
    expect(u.read.complete, u.read.unread.join(", ")).toBe(true);
  });
  test("\"up to X\" and a counted search stay unread", () => {
    const x = unitsOf("Up To X", "Search your library for up to X basic land cards, put them onto the battlefield tapped, then shuffle.")[0]!;
    expect(x.steps.find((s) => s.op === "search")!.upTo).toBeUndefined();
    expect(x.read.complete).toBe(false);
    const several = unitsOf("Two Kinds", "Search your library for up to two basic land cards and a Forest card, put them onto the battlefield tapped, then shuffle.")[0]!;
    expect(several.steps.find((s) => s.op === "search")!.upTo).toBeUndefined();
  });
  test("a single-card search is unchanged", () => {
    const u = unitsOf("Rampant Growth", "Search your library for a basic land card, put that card onto the battlefield tapped, then shuffle.")[0]!;
    const s = u.steps.find((x) => x.op === "search")!;
    expect(s.upTo).toBeUndefined();
    expect(u.read.complete).toBe(true);
  });
  test("Cultivate: the search carries 2, upTo (its split put is T3's)", () => {
    const u = unitsOf("Cultivate", CULTIVATE)[0]!;
    expect(u.steps.find((x) => x.op === "search")).toMatchObject({ amount: { fixed: 2 }, upTo: true });
    expect(u.read.unread).not.toContain("later: counted amount");
  });
});
