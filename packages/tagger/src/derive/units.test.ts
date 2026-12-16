import { describe, expect, test } from "vitest";
import { deriveCardTags } from "./derive.js";
import { deriveInputOf } from "../derive-input.js";
import { deriveAsCorpus } from "../derive-worker.js";
import { grammarClauseRecords } from "../grammar/clause-record.js";
import type { ClauseRecord } from "../canonicalize.js";
import { OPS, type Cond, type Step, type Unit } from "../schema.js";
import { chooseOf, opOf, reindexUnits, RESIDUE_NOT_BUILT, type UnitCounts } from "./units.js";
import fixtures from "./units.fixtures.json" with { type: "json" };

/** THE GOLDEN-UNITS FIXTURE (CF1; spec 2.9 gap table): the twelve cards of the table, one token (Treasure) and two double-faced cards (Delver, Visage of Dread), each with the oracle text as the corpus holds it and the
 *  stored clause record (`cardClauses.canonical`), dumped from Mongo 2026-12-16 (DERIVE 611). CF1 task 2 asserts what the bundle half carries: how many units, which clauses, their kinds and faces, the ops of the steps in
 *  RECORD order, and which abilities each step made. Later CF1 tasks extend the expectations (cost, may, modes, ...) and `read`. Where the target form of the gap table differs from what is asserted here, the comment says which task closes it. */
type Fx = { token?: boolean; source: Record<string, unknown> & { oracleText: string }; canonical: ClauseRecord[]; segmentHash?: string };
const F = fixtures as unknown as Record<string, Fx>;
const derive = (name: string) => { const f = F[name]!; return deriveAsCorpus({ doc: { oracleId: name, name, canonical: f.canonical, segmentHash: f.segmentHash } as never, source: f.source, isToken: f.token === true }); };

/** [clause, kind, face, [[op, abilities...], ...]]; `op` is `other:<verb>` for an op with no name. */
type Want = [number, Unit["kind"], number | undefined, (string | number)[][]];
const EXPECT: Record<string, { source: "grammar" | "model"; units: Want[]; unattributed?: number[]; extra?: Record<number, string[]> }> = {
  // Gap table: the target form has 4 steps (sacrifice, sacrifice, lose-life, draw); the stored record has 3 actions, in the model's order (CF2/CF4 close it).
  "Braids, Arisen Nightmare": { source: "model", units: [[1, "triggered", undefined, [["sacrifice", 0], ["draw", 1], ["lose-life", 2]]]] },
  // The flashback keyword clause is no rules clause: no unit (CF3's keyword table).
  "Faithless Looting": { source: "grammar", units: [[1, "spell", undefined, [["draw", 0], ["discard", 1]]]] },
  // The cost's sacrifice is no step (it is `cost`, its ability 0 is `costAbilities`), and `tap it` is the put's state, not a step.
  "Evolving Wilds": { source: "grammar", units: [[1, "activated", undefined, [["search", 1], ["put", 2], ["shuffle", 3]]]] },
  "Sol Ring": { source: "grammar", units: [[1, "activated", undefined, [["add-mana", 0]]]] },
  // Landfall's `investigate` is the create op through the alias table; the second trigger's self is task 6.
  "Tireless Tracker": { source: "model", units: [[1, "triggered", undefined, [["create", 0]]], [2, "triggered", undefined, [["add-counter", 1]]]] },
  // The additional cost is clause 1, a discard step for now (task 3 makes it `cost.discard`).
  "Big Score": { source: "grammar", units: [[1, "spell", undefined, [["discard", 0]]], [2, "spell", undefined, [["draw", 1], ["create", 2]]]] },
  "Rhystic Study": { source: "grammar", units: [[1, "triggered", undefined, [["draw", 0]]]] },
  // One modal unit on the header's clause: its steps are `modes` (below), the header's own face-a-dilemma ability is `headerAbilities`; the four mode clauses are no units.
  "Austere Command": { source: "grammar", units: [[1, "spell", undefined, []]], unattributed: [1] },
  "Jet Medallion": { source: "grammar", units: [[1, "static", undefined, [["other:cost-modify", 0]]]] },
  "Fertilid": { source: "grammar", units: [[1, "static", undefined, [["add-counter", 0]]], [2, "activated", undefined, [["search", 2], ["put", 3], ["shuffle", 4]]]] },
  // Annihilator 2 has no record and is a keyword clause: no unit.
  "Artisan of Kozilek": { source: "grammar", units: [[1, "triggered", undefined, [["return", 0]]]] },
  // connive is `other` until its draw and discard are read (CF2 grammar extension); `cant` and `grant-ability` are continuous effects with no Op.
  "Kamiz, Obscura Oculus": { source: "model", units: [[1, "triggered", undefined, [["other:cant", 0], ["other:connive", 1], ["other:grant-ability", 2]]]] },
  "Treasure (token)": { source: "model", units: [[1, "activated", undefined, [["add-mana", 1]]]] },
  "Goblin Goliath": { source: "grammar", units: [[1, "triggered", undefined, [["create", 0]]], [2, "replacement", undefined, [["other:double", 1]]]] },
  // "enters or attacks" / "enters or dies": the grammar writes ONE record per event, the second numbered past the last segment (a textless twin). Both records repeat the same action, so the twin merges into clause 1: its ability is on the same step, and there is no card-level unit.
  "Picard, Steadfast Captain": { source: "grammar", units: [[1, "triggered", undefined, [["add-counter", 0, 1]]]] },
  "Reputable Merchant": { source: "grammar", units: [[1, "triggered", undefined, [["add-counter", 0, 1]]]] },
  "Rankle's Prank": { source: "grammar", units: [[1, "spell", undefined, []]], unattributed: [1] },
  "Subtle Strike": { source: "grammar", units: [[1, "spell", undefined, []]], unattributed: [1] },
  // Header "Choose up to two. Return those cards ..." carries real words and an action: not a plain choice, so the modes stay units (and the unit says so).
  "Call Damage Control": { source: "model", units: [[1, "spell", undefined, [["return", 0], ["other:face-a-dilemma", 1]]], [2, "spell", undefined, [["other:undefined"]]], [3, "spell", undefined, [["other:undefined"]]], [4, "spell", undefined, [["other:undefined"]]], [5, "spell", undefined, [["other:undefined"]]]], unattributed: [1], extra: { 1: ["modal: choose unread"] } },
  "Ravager Wurm": { source: "model", units: [[2, "triggered", undefined, []]], unattributed: [2] },
  "Road of Return": { source: "model", units: [[1, "spell", undefined, []]], unattributed: [1], extra: { 1: ["later: additional-cost"] } },
  "Sorcerer's Wand": { source: "grammar", units: [[1, "static", undefined, [["other:grant-ability", 0]]], [2, "activated", undefined, [["damage", 1], ["damage", 2]]]] },
  "Blasphemous Act": { source: "grammar", units: [[1, "spell", undefined, [["other:cost-modify", 0]]], [2, "spell", undefined, [["damage", 1]]]] },
  "Field-Tested Frying Pan": { source: "grammar", units: [[1, "triggered", undefined, [["create", 0], ["create", 1], ["other:attach", 2]]], [2, "static", undefined, [["other:grant-ability", 3]]], [3, "triggered", undefined, [["other:modify-pt", 4]]]] },
  "Stroke of Genius": { source: "grammar", units: [[1, "spell", undefined, [["draw", 0]]]] },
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
      expect(u.read).toEqual({ complete: false, unread: [RESIDUE_NOT_BUILT, ...own, ...(want.extra?.[u.clause] ?? [])] });
    }
  });
  test.each(Object.keys(EXPECT))("%s: every ability is on exactly one step, and no step names an ability that is not there", (name) => {
    const { abilities, units } = derive(name).tags;
    const named = units!.flatMap((u) => [...(u.costAbilities ?? []), ...(u.headerAbilities ?? []), ...u.steps.flatMap((s) => s.abilities ?? []), ...(u.modes?.modes ?? []).flat().flatMap((s) => s.abilities ?? [])]);
    expect([...named].sort((a, b) => a - b)).toEqual(abilities.map((_, i) => i));
  });
});

describe("a grammar-sourced \"or\" trigger has no card-level unit", () => {
  test.each(["Picard, Steadfast Captain", "Reputable Merchant"])("%s: the second record is the first clause's twin, merged", (name) => {
    const units = derive(name).tags.units!;
    expect(units.some((u) => u.clause === 0)).toBe(false);
    expect(units.flatMap((u) => u.read.unread).filter((x) => x.startsWith("unit:"))).toEqual([]);
  });
  test("the twin is counted as merged", () => {
    const f = F["Picard, Steadfast Captain"]!;
    let c: UnitCounts | undefined;
    const g = grammarClauseRecords(f.source as never);
    deriveCardTags(deriveInputOf(f.source as never, "x", "Picard", g.records, undefined, g.readings), { onUnitCounts: (x) => { c = x; } });
    expect(c).toMatchObject({ twinMapped: 1, twinMerged: 1, recordsNoSegment: 0, unknownClause: 0 });
  });
  test("a twin whose actions differ from its partner's is a step of the partner's unit, with the reason", () => {
    const f = F["Reputable Merchant"]!;
    const g = grammarClauseRecords(f.source as never);
    const records = g.records.map((r) => (r.id === 2 ? { ...r, actions: [{ verb: "draw", object: "a card", amount: "1" }] } : r)) as ClauseRecord[];
    let c: UnitCounts | undefined;
    const tags = deriveCardTags(deriveInputOf(f.source as never, "x", "Merchant", records, undefined, g.readings), { onUnitCounts: (x) => { c = x; } });
    expect(c).toMatchObject({ twinMapped: 1, twinMerged: 0, twinByContent: 1 });
    expect(tags.units!.find((u) => u.clause === 1)!.read.unread).toContain("unit: twin record mapped by content");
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
    expect(countsOf("Austere Command")).toMatchObject({ units: 1, abilities: 5, attributed: 4, unattributedInUnit: 1, withModes: 1, modeClauses: 4 });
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

/** CF1 task 3-4: cost apart from the steps, `mana`, `may`, the stored unless, and the amounts the records state. The fixtures' oracle text and stored records are quoted in units.fixtures.json. */
describe("cost, mana, may, unless and amounts", () => {
  const unit = (name: string, clause = 1): Unit => derive(name).tags.units!.find((u) => u.clause === clause)!;
  test("Evolving Wilds: the cost is {tap, sacrifice this land}; the sacrifice is no step and its ability is the unit's costAbilities; `tap it` is the put's state", () => {
    const u = unit("Evolving Wilds");
    expect(u.cost).toEqual({ tap: true, sacrifice: [{ amount: "1", subject: { self: true } }] });
    expect(u.costAbilities).toEqual([0]);
    expect(u.steps).toEqual([{ op: "search", amount: { fixed: 1 }, abilities: [1] }, { op: "put", state: { tapped: true }, abilities: [2] }, { op: "shuffle", abilities: [3] }]);
  });
  test("Fertilid: the removed counter is the cost", () => {
    const u = unit("Fertilid", 2);
    expect(u.cost).toMatchObject({ mana: "{1}{G}", removeCounter: [expect.anything()] });
    expect(u.costAbilities).toEqual([1]);
  });
  test("Treasure: sacrifice self and tap are the cost, the mana is the step", () => {
    const u = unit("Treasure (token)");
    expect(u.cost).toMatchObject({ tap: true });
    expect(u.mana).toBe(true);
    expect(u.steps.map((s) => s.op)).toEqual(["add-mana"]);
  });
  test("Big Score: the stored record files the additional cost as an ordinary spell clause (discard), so nothing says it is a cost: it stays a step, and no unit has a cost (task 6 names `later: additional-cost`). The amount 1 is the grammar's reading of 'a card', which won for this card", () => {
    const u = unit("Big Score");
    expect(u.cost).toBeUndefined();
    expect(u.steps).toEqual([{ op: "discard", amount: { fixed: 1 }, abilities: [0] }]);
  });
  test("Sol Ring is a mana ability; a creature spell's trigger and Austere Command are not", () => {
    expect(unit("Sol Ring").mana).toBe(true);
    expect(unit("Sol Ring").cost).toEqual({ tap: true });
    expect(unit("Austere Command", 1).mana).toBeUndefined();
    expect(unit("Rhystic Study").mana).toBeUndefined();
  });
  test("Rhystic Study: draw is may, unless the player the trigger names pays {1}", () => {
    expect(unit("Rhystic Study").steps).toEqual([{ op: "draw", may: true, amount: { fixed: 1 }, when: { kind: "unless-pays", payer: "that-player", cost: { mana: "{1}" } }, abilities: [0] }]);
  });
  test("Artisan of Kozilek: return is may; the amount is not stated", () => {
    expect(unit("Artisan of Kozilek").steps).toEqual([{ op: "return", may: true, abilities: [0] }]);
  });
  test("Braids: the stored sacrifice is may (the record has it), the draw and the life loss are not; the opponents' sacrifice is not in the record (CF4)", () => {
    expect(unit("Braids, Arisen Nightmare").steps).toEqual([
      { op: "sacrifice", may: true, abilities: [0] }, { op: "draw", amount: { fixed: 1 }, abilities: [1] }, { op: "lose-life", amount: { fixed: 2 }, abilities: [2] }]);
  });
  test("Faithless Looting: draw 2 and discard 2 are fixed amounts", () => {
    expect(unit("Faithless Looting").steps).toEqual([{ op: "draw", amount: { fixed: 2 }, abilities: [0] }, { op: "discard", amount: { fixed: 2 }, abilities: [1] }]);
  });
  test("X: Stroke of Genius draws X", () => {
    expect(unit("Stroke of Genius").steps).toEqual([{ op: "draw", amount: { x: true }, abilities: [0] }]);
  });
  test("per opponent: Goblin Goliath makes a token for each opponent you have", () => {
    expect(unit("Goblin Goliath").steps).toEqual([{ op: "create", amount: { count: "opponents" }, abilities: [0] }]);
  });
  test("a printed count that is not the number of opponents (\"for each creature your opponents control\") is NOT an amount: the step says it is unread", () => {
    const row = deriveCardTags(deriveInputOf({ ...F["Stroke of Genius"]!.source, oracleText: "You gain 1 life for each creature your opponents control." } as never, "x", "Riot", [{ id: 1, abilityType: "spell", actions: [{ verb: "gain-life", object: "you", amount: "1 for each creature your opponents control", optional: false }] }] as never));
    expect(row.units![0]!.steps[0]).toMatchObject({ op: "gain-life", unread: ["counted amount"] });
    expect(row.units![0]!.steps[0]!.amount).toBeUndefined();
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
  const UNIT_KEYS: Record<keyof Unit, true> = { clause: true, face: true, kind: true, functionsIn: true, cost: true, costAbilities: true, mana: true, modes: true, headerAbilities: true, trigger: true, steps: true, read: true };
  const STEP_KEYS: Record<keyof Step, true> = { op: true, verb: true, unread: true, who: true, chooser: true, object: true, target: true, upTo: true, amount: true, from: true, to: true, state: true, duration: true, may: true, when: true, abilities: true };
  const COND_KINDS: Record<Cond["kind"], true> = { "if-did": true, "unless-pays": true, otherwise: true, "when-you-do": true };
  test("the declared keys", () => {
    expect(Object.keys(UNIT_KEYS).sort()).toEqual(["clause", "cost", "costAbilities", "face", "functionsIn", "headerAbilities", "kind", "mana", "modes", "read", "steps", "trigger"]);
    expect(Object.keys(STEP_KEYS).sort()).toEqual(["abilities", "amount", "chooser", "duration", "from", "may", "object", "op", "state", "target", "to", "unread", "upTo", "verb", "when", "who"]);
    expect(Object.keys(COND_KINDS).sort()).toEqual(["if-did", "otherwise", "unless-pays", "when-you-do"]);
  });
  test("the keys CF1 task 2 writes, over every fixture card: no default, nothing outside the declared set", () => {
    const unitKeys = new Set<string>(), stepKeys = new Set<string>(), readKeys = new Set<string>(), modesKeys = new Set<string>(), triggerKeys = new Set<string>();
    for (const name of Object.keys(F)) for (const u of derive(name).tags.units!) {
      Object.keys(u).forEach((k) => unitKeys.add(k)); Object.keys(u.read).forEach((k) => readKeys.add(k));
      for (const s of [...u.steps, ...(u.modes?.modes ?? []).flat()]) Object.keys(s).forEach((k) => stepKeys.add(k));
      Object.keys(u.modes ?? {}).forEach((k) => modesKeys.add(k)); Object.keys(u.trigger ?? {}).forEach((k) => triggerKeys.add(k));
    }
    expect([...unitKeys].sort()).toEqual(["clause", "cost", "costAbilities", "face", "functionsIn", "headerAbilities", "kind", "mana", "modes", "read", "steps", "trigger"]);
    expect([...stepKeys].sort()).toEqual(["abilities", "amount", "may", "object", "op", "state", "verb", "when"]);
    expect([...modesKeys].sort()).toEqual(["choose", "min", "modes", "upTo"]);
    expect([...triggerKeys].sort()).toEqual(["actor", "events", "self"]);
    // `read.source` equals the row's `clauseSource`, which ships: not written.
    expect([...readKeys].sort()).toEqual(["complete", "unread"]);
  });
});

/** CF1 task 5: modes (CR 700.2), `functionsIn`, self on effect subjects, and the trigger. Oracle text and stored records are quoted in units.fixtures.json (Mongo, 2026-12-16). */
describe("modes, functionsIn, self and the trigger", () => {
  const unit = (name: string, clause = 1): Unit => derive(name).tags.units!.find((u) => u.clause === clause)!;
  const ops = (steps: Step[]): string[] => steps.map((s) => (s.op === "other" ? `other:${s.verb}` : s.op));
  test("Austere Command: choose two of four destroy modes, one unit, the header's own ability is headerAbilities", () => {
    const u = unit("Austere Command");
    expect(u.modes!.choose).toBe(2);
    expect(u.modes!.upTo).toBeUndefined();
    expect(u.modes!.modes.map(ops)).toEqual([["destroy"], ["destroy"], ["destroy"], ["destroy"]]);
    expect(u.modes!.modes.map((m) => m[0]!.abilities)).toEqual([[1], [2], [3], [4]]);
    expect(u.headerAbilities).toEqual([0]);
    expect(u.steps).toEqual([]);
    expect(derive("Austere Command").tags.units!.map((x) => x.clause)).toEqual([1]);
  });
  test("one or more: up to every mode, at least one (Rankle's Prank); one or both is two modes, at least one (Subtle Strike)", () => {
    expect(unit("Rankle's Prank").modes).toMatchObject({ choose: 3, upTo: true, min: 1 });
    expect(unit("Rankle's Prank").modes!.modes.map(ops)).toEqual([["discard"], ["lose-life"], ["sacrifice"]]);
    expect(unit("Subtle Strike").modes).toMatchObject({ choose: 2, upTo: true, min: 1 });
  });
  test("up to one, under a trigger header (Ravager Wurm): choose 1 upTo, the header is the triggered unit, the modes are its steps, and the trigger is the card's own enter", () => {
    const u = unit("Ravager Wurm", 2);
    expect(u.kind).toBe("triggered");
    expect(u.modes).toMatchObject({ choose: 1, upTo: true });
    expect(u.modes!.modes.map(ops)).toEqual([["other:fight"], ["destroy"]]);
    expect(u.trigger).toEqual({ events: ["enters"], self: true, actor: "you" });
    expect(derive("Ravager Wurm").tags.units!.map((x) => x.clause)).toEqual([2]);
  });
  test("a header whose words are not a plain choice keeps its modes as units and says so (Call Damage Control: 'Choose up to two. Return those cards ...')", () => {
    const units = derive("Call Damage Control").tags.units!;
    expect(units.map((x) => x.clause)).toEqual([1, 2, 3, 4, 5]);
    expect(units[0]!.modes).toBeUndefined();
    expect(units[0]!.read.unread).toContain("modal: choose unread");
  });
  test("chooseOf: the words that are a choice, and the words that are not (never a wrong choose)", () => {
    expect(chooseOf("Choose one —", 3)).toEqual({ choose: 1 });
    expect(chooseOf("Choose two", 4)).toEqual({ choose: 2 });
    expect(chooseOf("When this creature enters, choose up to one —", 2)).toEqual({ choose: 1, upTo: true });
    expect(chooseOf("Choose any number", 4)).toEqual({ choose: 4, upTo: true });
    expect(chooseOf("Choose one or more —", 3)).toEqual({ choose: 3, upTo: true, min: 1 });
    expect(chooseOf("Choose one or both —", 2)).toEqual({ choose: 2, upTo: true, min: 1 });
    expect(chooseOf("Choose one or both —", 3)).toBeUndefined();
    expect(chooseOf("Choose three —", 2)).toBeUndefined();
    expect(chooseOf("Choose one at random —", 2)).toBeUndefined();
    expect(chooseOf("Choose X —", 2)).toBeUndefined();
    expect(chooseOf("Choose two. You may choose the same mode more than once.", 3)).toBeUndefined();
    expect(chooseOf("Whenever you attack, you may choose one —", 2)).toBeUndefined();
    expect(chooseOf("An opponent chooses one —", 2)).toBeUndefined();
  });
  test("a costed mode (Entwine) keeps its modes and says `later: additional-cost`; the choose is still the printed one", () => {
    const u = unit("Road of Return");
    expect(u.modes!.choose).toBe(1);
    expect(u.read.unread).toContain("later: additional-cost");
  });
  test("Artisan of Kozilek: the cast trigger functions on the stack; Blasphemous Act's own cost modifier does; a battlefield trigger writes nothing", () => {
    expect(unit("Artisan of Kozilek").functionsIn).toEqual(["stack"]);
    expect(unit("Artisan of Kozilek").trigger).toEqual({ events: ["cast"], self: true, actor: "you" });
    expect(unit("Blasphemous Act").functionsIn).toEqual(["stack"]);
    expect(unit("Blasphemous Act", 2).functionsIn).toBeUndefined();
    expect(unit("Jet Medallion").functionsIn).toBeUndefined();
    expect(unit("Rhystic Study").functionsIn).toBeUndefined();
    expect(unit("Rhystic Study").trigger).toMatchObject({ events: ["cast"] });
    expect(unit("Rhystic Study").trigger!.self).toBeUndefined();
  });
  test("Tireless Tracker: the second trigger's counter goes on the card itself (the stored object is a class, the grammar read self); the landfall trigger is not self", () => {
    expect(derive("Tireless Tracker").fromGrammar).toBe(false);
    expect(unit("Tireless Tracker", 2).steps[0]).toMatchObject({ op: "add-counter", object: "self" });
    expect(unit("Tireless Tracker", 2).trigger!.self).toBeUndefined();
    expect(unit("Tireless Tracker", 1).steps[0]!.object).toBeUndefined();
    expect(unit("Tireless Tracker", 1).trigger!.self).toBeUndefined();
  });
  test("Fertilid: the removed counter is the cost, not a self step; the enter counters are", () => {
    expect(unit("Fertilid", 2).steps.map((s) => s.object)).toEqual([undefined, undefined, undefined]);
    expect(unit("Fertilid", 1).steps[0]).toMatchObject({ op: "add-counter", object: "self" });
  });
  test("a granted clause's \"this creature\" is the grantee: the quoted ability's steps are not self (Frying Pan clause 3, Sorcerer's Wand)", () => {
    expect(unit("Field-Tested Frying Pan", 3).steps.map((s) => s.object)).toEqual([undefined]);
    expect(unit("Sorcerer's Wand", 2).steps.map((s) => s.object)).toEqual([undefined, undefined]);
    // ...while the Equipment's own enter trigger attaches itself.
    expect(unit("Field-Tested Frying Pan", 1).steps.map((s) => s.object)).toEqual([undefined, undefined, "self"]);
  });
  test("counts: modes, stack, self steps, triggers", () => {
    const c = (name: string): UnitCounts => { const f = F[name]!; let out: UnitCounts | undefined; deriveCardTags(deriveInputOf(f.source as never, name, name, f.canonical), { onUnitCounts: (x) => { out = x; } }); return out!; };
    expect(c("Austere Command")).toMatchObject({ withModes: 1, modeClauses: 4, modesUnparsed: 0 });
    expect(c("Call Damage Control")).toMatchObject({ withModes: 0, modesUnparsed: 1, modeUnitsUnparsed: 4 });
    expect(c("Artisan of Kozilek")).toMatchObject({ stackUnits: 1, stackBySelfCast: 1, triggerUnits: 1, selfTriggers: 1 });
    expect(c("Blasphemous Act")).toMatchObject({ stackUnits: 1, stackByOwnCost: 1, selfSteps: 1 });
    expect(c("Road of Return")).toMatchObject({ modeCosted: 1 });
  });
});
