/** CF3a (#1993): A UNIT WITH A LIMIT THE ENGINE DOES NOT HONOUR IS REFUSED, and one whose limit it does honour carries it (`ClauseDef.activation`). Derive now reads "This ability triggers only once each turn", "Activate only if ..." and the like into `Unit.trigger` / `Unit.limits` and no longer says `later: timing-limit` for them; without a refusal
 *  here such a unit would compile and run on EVERY event / at any time. Cards and stored `cardClauses` dumped from Mongo 2026-12-21, derived here as derive-corpus derives them (`__fixtures__/limits-cards.json`). The control in each test strips the field and the unit compiles, so the refusal is what stops it. */
import { describe, expect, test } from "vitest";
import { deriveAsCorpus } from "@edh-seer/tagger/derive-worker";
import type { CardTags } from "@edh-seer/tagger";
import type { DeckCard } from "../../types.js";
import { compileClausesDetailed } from "./clauses.js";
import { planCard } from "./clause-plan.js";
import { NOTHING_DIES } from "./half-card.js";
import fixtures from "./__fixtures__/limits-cards.json" with { type: "json" };

type Fx = { source: Record<string, unknown>; canonical: unknown[]; segmentHash?: string };
const F = fixtures as unknown as Record<string, Fx>;
const tagsOf = (name: string): CardTags => { const f = F[name]!; return deriveAsCorpus({ doc: { oracleId: name, name, canonical: f.canonical, segmentHash: f.segmentHash } as never, source: f.source, isToken: false }).tags; };
const dc = (name: string, tags: CardTags = tagsOf(name)): DeckCard => ({ card: { _id: name, ...F[name]!.source } as unknown as DeckCard["card"], tags });

describe("a unit with a limit the engine does not honour is refused by the clause plan", () => {
  test("Bloombrute: 'This ability triggers only once each turn' is trigger.oncePerTurn, and the unit is refused `limits: once-per-turn (engine)`", () => {
    const tags = tagsOf("Bloombrute");
    expect(tags.units!.find((u) => u.clause === 1)!.trigger?.oncePerTurn).toBe(true);
    const c = compileClausesDetailed(dc("Bloombrute"));
    expect(c.defs.filter((d) => d.clause === 1)).toEqual([]);
    expect(c.skipped.find((s) => s.clause === 1)).toMatchObject({ reason: "limits: once-per-turn (engine)", class: "unhandled" });
    // control: the same unit without the field compiles
    const bare: CardTags = { ...tags, units: tags.units!.map((u) => { if (u.clause !== 1) return u; const { oncePerTurn: _o, ...trigger } = u.trigger!; return { ...u, trigger }; }) };
    expect(compileClausesDetailed(dc("Bloombrute", bare)).defs.filter((d) => d.clause === 1)).toHaveLength(1);
  });
  test("Bonders' Enclave: 'Activate only if you control a creature with power 4 or greater' is limits.if, a board count the engine honours: the activated unit compiles with it as its gate", () => {
    const tags = tagsOf("Bonders' Enclave");
    const u = tags.units!.find((x) => x.clause === 2)!;
    expect(u.limits?.if).toMatchObject({ kind: "control", minPower: 4 });
    expect(u.read.complete).toBe(true);
    const c = compileClausesDetailed(dc("Bonders' Enclave"));
    expect(c.defs.find((d) => d.clause === 2)!.activation!.gate).toMatchObject({ need: 1, minPower: 4 });
    // a condition that is no board count is refused by its own name, and the same unit without the limit has no gate
    const odd: CardTags = { ...tags, units: tags.units!.map((x) => (x.clause === 2 ? { ...x, limits: { if: { kind: "initiative", text: "you have the initiative" } } } : x)) };
    expect(compileClausesDetailed(dc("Bonders' Enclave", odd)).skipped.find((s) => s.clause === 2)).toMatchObject({ reason: "limits: if initiative (engine)" });
    const bare: CardTags = { ...tags, units: tags.units!.map((x) => { if (x.clause !== 2) return x; const { limits: _l, ...rest } = x; return rest; }) };
    expect(compileClausesDetailed(dc("Bonders' Enclave", bare)).defs.find((d) => d.clause === 2)!.activation!.gate).toBeUndefined();
  });
  test("Nanoform Sentinel: a complete once-a-turn trigger is refused too, whatever else its reading carries", () => {
    const u = tagsOf("Nanoform Sentinel").units!.find((x) => x.clause === 1)!;
    expect(u.read).toEqual({ complete: true, unread: [] });
    expect(compileClausesDetailed(dc("Nanoform Sentinel")).defs.filter((d) => d.clause === 1)).toEqual([]);
  });
  test("Flash is on the face record only: the clause plan reads nothing of it, so a flash creature's units compile exactly as without it", () => {
    const tags = tagsOf("Faerie Mastermind");
    expect(tags.faces).toEqual([{ face: 0, keywords: [{ name: "flash" }] }]);
    const { faces: _f, ...bare } = tags;
    expect(compileClausesDetailed(dc("Faerie Mastermind"))).toEqual(compileClausesDetailed(dc("Faerie Mastermind", bare as CardTags)));
  });
  test("Mindful Biomancer: the pump is R1-inert, its limit included (a pump nobody activates needs no count), so it does not refuse the card and the ETB runs", () => {
    const tags = tagsOf("Mindful Biomancer");
    const pump = tags.units!.find((u) => u.limits?.perTurn === 1)!;
    expect(pump.read.unread.every((r) => !r.startsWith("limits:"))).toBe(true);
    const plan = planCard(dc("Mindful Biomancer"), false, undefined, NOTHING_DIES);
    expect(plan.refusal).toBeUndefined();
    expect(plan.run.map((d) => [d.kind, d.steps.map((s) => s.op)])).toEqual([["triggered", ["gain-life"]]]);
    // The pump itself is not run, and the report keeps its reason.
    expect(plan.reasons.get(pump.clause)).toBe("op: modify-pt");
  });
});
