import { describe, expect, test } from "vitest";
import { deriveAsCorpus } from "../derive-worker.js";
import type { ClauseRecord } from "../canonicalize.js";
import type { Unit } from "../schema.js";
import fixtures from "./sac-object-1993.fixtures.json" with { type: "json" };

/** The stored clause records (`cardClauses.canonical`) and the oracle text of the cards, dumped from Mongo 2026-12-19 (DERIVE 633). */
type Fx = { source: Record<string, unknown> & { oracleText: string }; canonical: ClauseRecord[]; segmentHash?: string };
const F = fixtures as unknown as Record<string, Fx>;
const unitsOfCard = (name: string): Unit[] => { const f = F[name]!; return deriveAsCorpus({ doc: { oracleId: name, name, canonical: f.canonical, segmentHash: f.segmentHash } as never, source: f.source, isToken: false }).tags.units!; };

/** E5b-F6 T10: "sacrifice a land / a permanent" is a sacrifice step whose object is the class (CR 701.21a: the player moves a permanent they control from the battlefield to their graveyard). The class is the one the sacrifice emit states. */
describe("a sacrifice of a class of our permanents", () => {
  test.each([["Perilous Research", "permanent"], ["Roiling Regrowth", "land"]])("%s: the sacrifice step names its class and the unit reads whole", (name, type) => {
    const u = unitsOfCard(name)[0]!;
    expect(u.steps.find((s) => s.op === "sacrifice")).toMatchObject({ object: { control: "you", type } });
    expect(u.read.unread, u.read.unread.join(", ")).toEqual([]);
    expect(u.read.complete).toBe(true);
  });
  test("an opponent's sacrifice (Archon of Cruelty, Cruel Ultimatum) is no class of ours: no object, still unread", () => {
    for (const n of ["Archon of Cruelty", "Cruel Ultimatum"]) {
      const u = unitsOfCard(n).find((x) => x.steps.some((s) => s.op === "sacrifice"))!;
      expect(u.steps.find((s) => s.op === "sacrifice")!.object, n).toBeUndefined();
      expect(u.read.unread, n).toContain("filter: no object");
    }
  });
  test("a sacrifice that is a choice (Springbloom Druid's \"you may sacrifice a land. If you do\") keeps the link it leaves unread", () => {
    const u = unitsOfCard("Springbloom Druid")[0]!;
    expect(u.read.complete).toBe(false);
    expect(u.read.unread).toContain("link: if-did");
  });
  test("a sacrifice that is a cost of casting (Harrow) is `additional` and no step (#1993)", () => {
    const u = unitsOfCard("Harrow")[0]!;
    expect(u.read.complete).toBe(true);
    expect(u.steps).toEqual([]);
    expect(u.additional).toMatchObject({ sacrifice: [{ amount: "1", subject: { type: "land" } }] });
  });
  test("a sacrifice of the activated ability's cost (Instant Ramen) is no step", () => {
    const u = unitsOfCard("Instant Ramen").find((x) => x.kind === "activated")!;
    expect(u.steps.some((s) => s.op === "sacrifice")).toBe(false);
  });
});
