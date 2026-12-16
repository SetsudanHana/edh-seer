import { describe, expect, test } from "vitest";
import { deriveCardTags } from "./derive.js";
import { deriveInputOf } from "../derive-input.js";
import { deriveAsCorpus } from "../derive-worker.js";
import type { ClauseRecord } from "../canonicalize.js";
import { OPS, type Cond, type Step, type Unit } from "../schema.js";
import { opOf, reindexUnits, RESIDUE_NOT_BUILT, type UnitCounts } from "./units.js";
import fixtures from "./units.fixtures.json" with { type: "json" };

/** THE GOLDEN-UNITS FIXTURE (CF1; spec 2.9 gap table): the twelve cards of the table, one token (Treasure) and two double-faced cards (Delver, Visage of Dread), each with the oracle text as the corpus holds it and the
 *  stored clause record (`cardClauses.canonical`), dumped from Mongo 2026-12-16 (DERIVE 611). CF1 task 2 asserts what the bundle half carries: how many units, which clauses, their kinds and faces, the ops of the steps in
 *  RECORD order, and which abilities each step made. Later CF1 tasks extend the expectations (cost, may, modes, ...) and `read`. Where the target form of the gap table differs from what is asserted here, the comment says which task closes it. */
type Fx = { token?: boolean; source: Record<string, unknown> & { oracleText: string }; canonical: ClauseRecord[]; segmentHash?: string };
const F = fixtures as unknown as Record<string, Fx>;
const derive = (name: string) => { const f = F[name]!; return deriveAsCorpus({ doc: { oracleId: name, name, canonical: f.canonical, segmentHash: f.segmentHash } as never, source: f.source, isToken: f.token === true }); };

/** [clause, kind, face, [[op, abilities...], ...]]; `op` is `other:<verb>` for an op with no name. */
type Want = [number, Unit["kind"], number | undefined, (string | number)[][]];
const EXPECT: Record<string, { source: "grammar" | "model"; units: Want[]; unattributed?: number[] }> = {
  // Gap table: the target form has 4 steps (sacrifice, sacrifice, lose-life, draw); the stored record has 3 actions, in the model's order (CF2/CF4 close it).
  "Braids, Arisen Nightmare": { source: "model", units: [[1, "triggered", undefined, [["sacrifice", 0], ["draw", 1], ["lose-life", 2]]]] },
  // The flashback keyword clause is no rules clause: no unit (CF3's keyword table).
  "Faithless Looting": { source: "grammar", units: [[1, "spell", undefined, [["draw", 0], ["discard", 1]]]] },
  // The cost's sacrifice is also step 0 and an ability, `tap it` (the put's state) is a step no ability made: the cost moves out of the steps in task 3.
  "Evolving Wilds": { source: "grammar", units: [[1, "activated", undefined, [["sacrifice", 0], ["search", 1], ["put", 2], ["tap"], ["shuffle", 3]]]] },
  "Sol Ring": { source: "grammar", units: [[1, "activated", undefined, [["add-mana", 0]]]] },
  // Landfall's `investigate` is the create op through the alias table; the second trigger's self is task 6.
  "Tireless Tracker": { source: "model", units: [[1, "triggered", undefined, [["create", 0]]], [2, "triggered", undefined, [["add-counter", 1]]]] },
  // The additional cost is clause 1, a discard step for now (task 3 makes it `cost.discard`).
  "Big Score": { source: "grammar", units: [[1, "spell", undefined, [["discard", 0]]], [2, "spell", undefined, [["draw", 1], ["create", 2]]]] },
  "Rhystic Study": { source: "grammar", units: [[1, "triggered", undefined, [["draw", 0]]]] },
  // The header's face-a-dilemma ability is made by no action: a step of its own and the reason (task 5 builds `modes`).
  "Austere Command": { source: "grammar", units: [
    [1, "spell", undefined, [["other:face-a-dilemma", 0]]], [2, "spell", undefined, [["destroy", 1]]], [3, "spell", undefined, [["destroy", 2]]],
    [4, "spell", undefined, [["destroy", 3]]], [5, "spell", undefined, [["destroy", 4]]] ], unattributed: [1] },
  "Jet Medallion": { source: "grammar", units: [[1, "static", undefined, [["other:cost-modify", 0]]]] },
  "Fertilid": { source: "grammar", units: [[1, "static", undefined, [["add-counter", 0]]], [2, "activated", undefined, [["remove-counter", 1], ["search", 2], ["put", 3], ["tap"], ["shuffle", 4]]]] },
  // Annihilator 2 has no record and is a keyword clause: no unit.
  "Artisan of Kozilek": { source: "grammar", units: [[1, "triggered", undefined, [["return", 0]]]] },
  // connive is `other` until its draw and discard are read (CF2 grammar extension); `cant` and `grant-ability` are continuous effects with no Op.
  "Kamiz, Obscura Oculus": { source: "model", units: [[1, "triggered", undefined, [["other:cant", 0], ["other:connive", 1], ["other:grant-ability", 2]]]] },
  "Treasure (token)": { source: "model", units: [[1, "activated", undefined, [["sacrifice", 0], ["add-mana", 1]]]] },
  "Delver of Secrets // Insectile Aberration": { source: "grammar", units: [[1, "triggered", undefined, [["other:transform", 0]]]] },
  // Clause 4 is printed on the back face; the stored answer's 5th record is its textless twin ("enters or attacks") and adds no steps: its ability is on the partner's step.
  "Visage of Dread // Dread Osseosaur": { source: "model", units: [[1, "triggered", undefined, [["discard", 0]]], [2, "activated", undefined, [["exile", 1], ["exile", 2]]], [4, "triggered", 1, [["mill", 3, 4]]]] },
};

const shape = (u: Unit): Want => [u.clause, u.kind, u.face, u.steps.map((s) => [s.op === "other" ? `other:${s.verb}` : s.op, ...(s.abilities ?? [])])];

describe("golden units: the bundle half of the card form", () => {
  test("every fixture card is covered by an expectation", () => {
    expect(Object.keys(F).sort()).toEqual(Object.keys(EXPECT).sort());
  });
  test.each(Object.keys(EXPECT))("%s", (name) => {
    const row = derive(name);
    const want = EXPECT[name]!;
    expect(row.fromGrammar ? "grammar" : "model", "the card's source is one of the fixtures' facts (a flip is a different card)").toBe(want.source);
    expect(row.tags.units!.map(shape)).toEqual(want.units);
    // This task's residue: every unit is unread, with the one reason (and the bundle's own where an ability was made by no action).
    for (const u of row.tags.units!) {
      const own = want.unattributed?.includes(u.clause) ? ["bundle: unattributed ability"] : [];
      expect(u.read).toEqual({ complete: false, unread: [RESIDUE_NOT_BUILT, ...own] });
    }
  });
  test.each(Object.keys(EXPECT))("%s: every ability is on exactly one step, and no step names an ability that is not there", (name) => {
    const { abilities, units } = derive(name).tags;
    const named = units!.flatMap((u) => u.steps.flatMap((s) => s.abilities ?? []));
    expect([...named].sort((a, b) => a - b)).toEqual(abilities.map((_, i) => i));
  });
});

describe("the groups a card's abilities and records fall into", () => {
  const countsOf = (name: string): UnitCounts => {
    const f = F[name]!;
    let counts: UnitCounts | undefined;
    const input = deriveInputOf(f.source as never, name, name, f.canonical);
    deriveCardTags(input, { onUnitCounts: (c) => { counts = c; } });
    return counts!;
  };
  test("Sol Ring: one unit, its one ability on a step", () => {
    expect(countsOf("Sol Ring")).toMatchObject({ units: 1, abilities: 1, attributed: 1, unattributedInUnit: 0, noClause: 0, unknownClause: 0, twinMapped: 0 });
  });
  test("Austere Command: the header's ability was made by no action", () => {
    expect(countsOf("Austere Command")).toMatchObject({ units: 5, abilities: 5, attributed: 4, unattributedInUnit: 1 });
  });
  test("Visage of Dread: a textless twin that repeats its partner is merged, and the partner's unit is on the back face", () => {
    expect(countsOf("Visage of Dread // Dread Osseosaur")).toMatchObject({ units: 3, twinMapped: 1, twinMerged: 1, attributed: 5, faceMismatch: 0 });
  });
  test("an ability with no printed clause (Ascend's implied one) gets the card-level unit, never dropped", () => {
    const f = F["Sol Ring"]!;
    const tags = deriveCardTags(deriveInputOf({ ...f.source, keywords: [...((f.source.keywords as string[]) ?? []), "Ascend"] } as never, "x", "Sol Ring", f.canonical));
    const unit0 = tags.units!.find((u) => u.clause === 0)!;
    expect(unit0.read.unread).toEqual([RESIDUE_NOT_BUILT, "bundle: unattributed ability"]);
    expect(unit0.steps.flatMap((s) => s.abilities ?? [])).toEqual([tags.abilities.length - 1]);
  });
});

describe("ops", () => {
  test("a stored verb is its op through the shared alias table; a verb with no op keeps its name", () => {
    expect(opOf("investigate")).toEqual({ op: "create" });
    expect(opOf("create-token")).toEqual({ op: "create" });
    expect(opOf("exiled")).toEqual({ op: "exile" });
    expect(opOf("deal-damage")).toEqual({ op: "damage" });
    expect(opOf("draw")).toEqual({ op: "draw" });
    expect(opOf("grant-ability")).toEqual({ op: "other", verb: "grant-ability" });
    expect(opOf("cost-modify")).toEqual({ op: "other", verb: "cost-modify" });
  });
  test("the Op list is the spec's closed list of action verbs, plus other", () => {
    expect([...OPS]).toEqual(["draw", "discard", "sacrifice", "destroy", "exile", "create", "search", "put", "return", "add-mana", "gain-life", "lose-life", "damage",
      "add-counter", "remove-counter", "tap", "untap", "mill", "scry", "surveil", "shuffle", "pay", "other"]);
  });
});

describe("reindexUnits: the keyword-grant fold runs after the units are built", () => {
  test("a step is re-pointed at its ability's new place, and a folded-away ability leaves the step", () => {
    const a = { kind: "static" } as never, b = { kind: "triggered" } as never, c = { kind: "activated" } as never;
    const units: Unit[] = [{ clause: 1, kind: "static", steps: [{ op: "draw", abilities: [0, 1] }, { op: "create", abilities: [1] }, { op: "tap" }, { op: "mill", abilities: [2] }], read: { complete: false, unread: [RESIDUE_NOT_BUILT] } }];
    const out = reindexUnits(units, [a, b, c], [a, c]);
    expect(out[0]!.steps).toEqual([{ op: "draw", abilities: [0] }, { op: "create" }, { op: "tap" }, { op: "mill", abilities: [1] }]);
    expect(reindexUnits(units, [a, b, c], [a, b, c])).toBe(units);
  });
});

/** THE SCHEMA, ENUMERATED. A key added to `Unit`, `Step` or `Cond` is a type error here until it is named, and a runtime key not listed fails the second test: the card form ships in every row, so a field is a decision. */
describe("the card-form schema is pinned", () => {
  const UNIT_KEYS: Record<keyof Unit, true> = { clause: true, face: true, kind: true, functionsIn: true, cost: true, mana: true, modes: true, steps: true, read: true };
  const STEP_KEYS: Record<keyof Step, true> = { op: true, verb: true, who: true, chooser: true, object: true, target: true, upTo: true, amount: true, from: true, to: true, state: true, duration: true, may: true, when: true, abilities: true };
  const COND_KINDS: Record<Cond["kind"], true> = { "if-did": true, "unless-pays": true, otherwise: true, "when-you-do": true };
  test("the declared keys", () => {
    expect(Object.keys(UNIT_KEYS).sort()).toEqual(["clause", "cost", "face", "functionsIn", "kind", "mana", "modes", "read", "steps"]);
    expect(Object.keys(STEP_KEYS).sort()).toEqual(["abilities", "amount", "chooser", "duration", "from", "may", "object", "op", "state", "target", "to", "upTo", "verb", "when", "who"]);
    expect(Object.keys(COND_KINDS).sort()).toEqual(["if-did", "otherwise", "unless-pays", "when-you-do"]);
  });
  test("the keys CF1 task 2 writes, over every fixture card: no default, nothing outside the declared set", () => {
    const unitKeys = new Set<string>(), stepKeys = new Set<string>(), readKeys = new Set<string>();
    for (const name of Object.keys(F)) for (const u of derive(name).tags.units!) {
      Object.keys(u).forEach((k) => unitKeys.add(k)); Object.keys(u.read).forEach((k) => readKeys.add(k));
      for (const s of u.steps) Object.keys(s).forEach((k) => stepKeys.add(k));
    }
    expect([...unitKeys].sort()).toEqual(["clause", "face", "kind", "read", "steps"]);
    expect([...stepKeys].sort()).toEqual(["abilities", "op", "verb"]);
    // `read.source` equals the row's `clauseSource`, which ships: not written.
    expect([...readKeys].sort()).toEqual(["complete", "unread"]);
  });
});
