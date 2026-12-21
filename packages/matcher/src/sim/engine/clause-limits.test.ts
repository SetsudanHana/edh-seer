/** CF3a (#1993): THE ENGINE HONOURS NO LIMIT, SO A UNIT THAT CARRIES ONE IS REFUSED. Derive now reads "This ability triggers only once each turn", "Activate only if ..." and the like into `Unit.trigger` / `Unit.limits` and no longer says `later: timing-limit` for them; without a refusal
 *  here such a unit would compile and run on EVERY event / at any time. Cards and stored `cardClauses` dumped from Mongo 2026-12-21, derived here as derive-corpus derives them (`__fixtures__/limits-cards.json`). The control in each test strips the field and the unit compiles, so the refusal is what stops it. */
import { describe, expect, test } from "vitest";
import { deriveAsCorpus } from "@edh-seer/tagger/derive-worker";
import type { CardTags } from "@edh-seer/tagger";
import type { DeckCard } from "../../types.js";
import { compileClausesDetailed } from "./clauses.js";
import { planCard } from "./clause-plan.js";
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
  test("Bonders' Enclave: 'Activate only if you control a creature with power 4 or greater' is limits.if, and the activated unit is refused `limits: activation (engine)`", () => {
    const tags = tagsOf("Bonders' Enclave");
    const u = tags.units!.find((x) => x.clause === 2)!;
    expect(u.limits?.if).toMatchObject({ kind: "control", minPower: 4 });
    expect(u.read.complete).toBe(true);
    const c = compileClausesDetailed(dc("Bonders' Enclave"));
    expect(c.defs.filter((d) => d.clause === 2)).toEqual([]);
    expect(c.skipped.find((s) => s.clause === 2)).toMatchObject({ reason: "limits: activation (engine)" });
    const bare: CardTags = { ...tags, units: tags.units!.map((x) => { if (x.clause !== 2) return x; const { limits: _l, ...rest } = x; return rest; }) };
    expect(compileClausesDetailed(dc("Bonders' Enclave", bare)).defs.filter((d) => d.clause === 2)).toHaveLength(1);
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
  test("Mindful Biomancer: the pump's only gaps are R1-inert plus its limit, and the limit keeps it a refusal: the card's ETB does not newly run (CF3a: the engine runs nothing new)", () => {
    const tags = tagsOf("Mindful Biomancer");
    const pump = tags.units!.find((u) => u.limits?.perTurn === 1)!;
    expect(pump.read.unread.every((r) => !r.startsWith("limits:"))).toBe(true);
    const plan = planCard(dc("Mindful Biomancer"), false);
    expect(plan.run).toEqual([]);
    // control: without the limit the pump is inert and the ETB runs (the R1 rule, as on a card with no rider)
    const bare: CardTags = { ...tags, units: tags.units!.map((u) => { if (u !== pump) return u; const { limits: _l, ...rest } = u; return rest; }) };
    expect(planCard(dc("Mindful Biomancer", bare), false).run.length).toBeGreaterThan(0);
  });
});
