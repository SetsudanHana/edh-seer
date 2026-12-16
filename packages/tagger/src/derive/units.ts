/** THE CARD FORM, BUNDLE HALF (spec 2.9, CF1 tasks 1-2; #1993): `CardTags.units`, one `Unit` per printed rules clause (the segmenter's clause) with its steps in RECORD order and `Step.op` in ACTION verbs.
 *  Built in `deriveCardTags` beside `deriveMana`, the `manaLines` precedent: read once at derive time so no consumer parses oracle text again. `abilities` stay the edge records; nothing in the matcher reads `units`.
 *
 *  WHAT IS READ: the records derive itself read, i.e. each clause AFTER `withGrammarActions` and the rewrites that follow it (`deriveAbilities`' `read` entries): for a grammar-sourced card that is the grammar's reading,
 *  not the stored answer. WHICH ABILITY CAME OF WHICH STEP: `deriveAbilities` notes, per ability, the action of its clause record that made it (`ReadSlot`); a step's `abilities` are indices into the FINAL `abilities[]`.
 *  NOTHING IS DROPPED SILENTLY: an ability no clause owns, an id no segment has, a record with no printed clause, and an ability no action made each leave a reason on a unit.
 *
 *  Every unit is `read: {complete: false, unread: ["cf1: residue not built"]}` at this step; the residue check is a later CF1 task. */
import type { Action } from "../canonicalize.js";
import type { Ability, Op, Step, Unit, UnitKind } from "../schema.js";
import { OPS } from "../schema.js";
import type { ClauseKind } from "../segment.js";
import { EMIT_ACTION, NO_ACTION, VERB_ALIAS } from "./action-verbs.js";

/** One clause record as `deriveAbilities` read it: its id and its actions AFTER the grammar's reading and every rewrite, in record order. */
export interface ReadEntry { id: number | string; actions: readonly Action[]; abilityType?: string }
/** The action of a clause record that made an ability (`action` is an index into `entry.actions`, or -1: made by no action, a drain or a synthesized event). */
export interface ReadSlot { entry: ReadEntry; action: number }

export const RESIDUE_NOT_BUILT = "cf1: residue not built";
const OP_SET: ReadonlySet<string> = new Set(OPS);
/** Stored verbs whose Op is another word. */
const OP_NAME: Readonly<Record<string, Op>> = { "deal-damage": "damage" };

/** A stored (or emitted) verb as the card form's Op: the alias table first, then the Op list; any other verb is `other`, which keeps the verb. */
export function opOf(raw: string): { op: Op; verb?: string } {
  const v = VERB_ALIAS[raw] ?? raw;
  const named = OP_NAME[v] ?? v;
  return OP_SET.has(named) ? { op: named as Op } : { op: "other", verb: raw };
}

/** Rules clauses: the kinds the engine compiles or refuses (`clause-census.ts` RULES_KINDS). A keyword or reminder clause gets a unit only when an ability or a record is attached to it. */
const RULES_KINDS: ReadonlySet<ClauseKind> = new Set(["ability", "mode", "modal", "chapter", "granted", "level"]);
const KIND_OF_ABILITY: Readonly<Record<string, UnitKind>> = { "on-cast": "spell", activated: "activated", triggered: "triggered", static: "static" };
const KIND_OF_TYPE: Readonly<Record<string, UnitKind>> = { spell: "spell", activated: "activated", triggered: "triggered", static: "static" };
/** What a clause with no ability and no stated type is, by the segmenter's kind: a chapter is a triggered ability, a level or a quoted grant a static one. */
const KIND_OF_SEGMENT: Readonly<Partial<Record<ClauseKind, UnitKind>>> = { chapter: "triggered", level: "static", granted: "static" };

/** The groups the units' bundling sorted abilities and records into, for the derive-corpus census and the tests. */
export interface UnitCounts {
  /** Units written, the card-level one included. */
  units: number;
  /** Units of a keyword or reminder clause (kept only because an ability or a record names them). */
  keywordUnits: number;
  cardLevelUnit: boolean;
  abilities: number;
  /** An ability put on the step of the record action that made it. */
  attributed: number;
  /** An ability of a segment clause that no action made: a step of its own with op `other` (or the emit's op), and the reason `bundle: unattributed ability`. */
  unattributedInUnit: number;
  /** An ability whose `clause` is absent (an implied ability: Ascend, the Aura's enchant line, a static `""`). */
  noClause: number;
  /** An ability with an integer clause id no segment has and no twin maps. */
  unknownClause: number;
  /** An ability whose clause is a non-integer id ("2.1": a normalizer split) put on the unit of its integer part. */
  splitIdMapped: number;
  /** A record or ability with a textless-twin id (`twinClauseOf`) put on the clause it was printed in. */
  twinMapped: number;
  /** A twin record whose actions repeat its partner's: merged, no steps of its own. */
  twinMerged: number;
  /** Records whose id is no segment's and maps nowhere: their actions are steps of the card-level unit. */
  recordsNoSegment: number;
  /** Rules clauses with no record read and no ability: the unit says `unit: no clause record`. */
  unitsNoRecord: number;
  /** An ability whose face is not its unit's: kept off that unit (never bundle across faces). */
  faceMismatch: number;
  /** A unit carrying more than one record with the same clause id (a duplicate id in a stored answer). */
  duplicateIds: number;
}
const noCounts = (): UnitCounts => ({ units: 0, keywordUnits: 0, cardLevelUnit: false, abilities: 0, attributed: 0, unattributedInUnit: 0, noClause: 0, unknownClause: 0, splitIdMapped: 0, twinMapped: 0, twinMerged: 0, recordsNoSegment: 0, unitsNoRecord: 0, faceMismatch: 0, duplicateIds: 0 });

export interface UnitsInput {
  /** The FINAL `CardTags.abilities`: a step's `abilities` index it. */
  abilities: readonly Ability[];
  /** Per ability (same index), the action that made it, where `deriveAbilities` knew; `undefined` for an ability it did not note (an implied one, or one a later pass rebuilt). */
  slotOf: readonly (ReadSlot | undefined)[];
  /** Every clause record read, in record order. */
  read: readonly ReadEntry[];
  clauseKinds: Readonly<Record<number, ClauseKind>>;
  clauseFaces?: Readonly<Record<number, number>>;
  clauseParents?: Readonly<Record<number, number>>;
  clauseTwins?: Readonly<Record<number, number>>;
}

interface Draft { clause: number; steps: Step[]; unread: string[]; entries: number; abilities: Ability[] }

export function buildUnits(input: UnitsInput): { units: Unit[]; counts: UnitCounts } {
  const { abilities, slotOf, read, clauseKinds, clauseFaces, clauseParents, clauseTwins } = input;
  const counts = noCounts();
  counts.abilities = abilities.length;
  const drafts = new Map<number, Draft>();
  const draftOf = (clause: number): Draft => { let d = drafts.get(clause); if (!d) { d = { clause, steps: [], unread: [], entries: 0, abilities: [] }; drafts.set(clause, d); } return d; };
  const flag = (d: Draft, reason: string): void => { if (!d.unread.includes(reason)) d.unread.push(reason); };
  // The card-level unit (clause 0): abilities no printed clause owns, and records with no printed clause.
  const orphan = (): Draft => draftOf(0);
  for (const id of Object.keys(clauseKinds).map(Number)) if (RULES_KINDS.has(clauseKinds[id]!)) draftOf(id);

  /** A clause id (an ability's or a record's) as the segment clause it belongs to: the id itself, a textless twin's printed clause, or a normalizer split's integer part ("2.1" -> 2). */
  const resolve = (key: number | string): { clause: number; via?: "twin" | "split" } | null => {
    const n = typeof key === "number" ? key : Number(key);
    if (!Number.isFinite(n)) return null;
    if (Number.isInteger(n)) {
      if (clauseKinds[n] !== undefined) return { clause: n };
      const twin = clauseTwins?.[n];
      return twin !== undefined && clauseKinds[twin] !== undefined ? { clause: twin, via: "twin" } : null;
    }
    const whole = Math.trunc(n);
    return clauseKinds[whole] !== undefined ? { clause: whole, via: "split" } : null;
  };

  // ---- the steps: each record's actions, in record order, once per record (a record visited twice, a mode under two header triggers, is one record).
  const stepAt = new Map<ReadEntry, { draft: Draft; at: (number | undefined)[] }>();
  const firstOfClause = new Map<number, ReadEntry>();
  const opsOf = (e: ReadEntry): string[] => e.actions.filter((a) => !NO_ACTION.has(a.verb ?? "other")).map((a) => JSON.stringify(opOf(a.verb ?? "other")));
  for (const e of read) {
    const r = resolve(e.id);
    const d = r ? draftOf(r.clause) : orphan();
    if (!r) { counts.recordsNoSegment++; flag(d, "unit: record has no printed clause"); }
    const prior = r ? firstOfClause.get(r.clause) : undefined;
    // A textless twin that repeats its printed clause's actions adds no steps: its abilities are attributed to the partner's.
    if (r?.via === "twin" && prior && opsOf(prior).join() === opsOf(e).join() && prior.actions.length === e.actions.length) {
      counts.twinMapped++; counts.twinMerged++;
      stepAt.set(e, stepAt.get(prior)!);
      continue;
    }
    if (r?.via === "twin") counts.twinMapped++;
    if (r && !prior) firstOfClause.set(r.clause, e);
    d.entries++;
    const at: (number | undefined)[] = [];
    for (const a of e.actions) {
      const raw = a.verb ?? "other";
      if (NO_ACTION.has(raw)) { at.push(undefined); continue; }
      at.push(d.steps.length);
      d.steps.push(opOf(raw));
    }
    stepAt.set(e, { draft: d, at });
  }

  // ---- the abilities: onto the step that made them, else a step of their own with a reason.
  const stepIndices = new Map<Step, number[]>();
  const attach = (step: Step, i: number): void => { const l = stepIndices.get(step) ?? []; l.push(i); stepIndices.set(step, l); };
  const faceOf = (clause: number): number => clauseFaces?.[clause] ?? 0;
  /** An ability that no action made: its own step, `other` unless it is a `""` ability whose event is an action by another name (EMIT_ACTION). */
  const ownStep = (a: Ability): Step => {
    const emitted = a.effect?.kind === "" ? (a.emits ?? []).map((e) => EMIT_ACTION[e.verb] ?? VERB_ALIAS[e.verb]).find((v) => v !== undefined) : undefined;
    if (emitted !== undefined) return opOf(emitted);
    return { op: "other", verb: a.effect?.kind || (a.emits ?? [])[0]?.verb || "ability" };
  };
  abilities.forEach((a, i) => {
    const slot = slotOf[i];
    const placed = slot ? stepAt.get(slot.entry) : undefined;
    const step = placed && slot && slot.action >= 0 ? placed.at[slot.action] : undefined;
    let home: Draft | undefined;
    if (a.clause === undefined) { counts.noClause++; home = orphan(); flag(home, "bundle: unattributed ability"); }
    else {
      const r = resolve(a.clause);
      if (!r) { counts.unknownClause++; home = orphan(); flag(home, "bundle: unattributed ability"); }
      else {
        if (r.via === "split") counts.splitIdMapped++;
        // The record's own unit wins over the ability's clause id (a twin's abilities are numbered by the twin).
        home = placed && step !== undefined ? placed.draft : draftOf(r.clause);
        if (home.clause !== 0 && (a.face ?? 0) !== faceOf(home.clause)) { counts.faceMismatch++; home = orphan(); flag(home, "bundle: unattributed ability"); }
        else if (r.via === "twin" && !(placed && step !== undefined)) counts.twinMapped++;
      }
    }
    home.abilities.push(a);
    if (home.clause !== 0 && placed && step !== undefined && placed.draft === home) { attach(home.steps[step]!, i); counts.attributed++; return; }
    if (home.clause !== 0) { counts.unattributedInUnit++; flag(home, "bundle: unattributed ability"); }
    const own = ownStep(a);
    home.steps.push(own);
    attach(own, i);
  });

  // ---- the units: one per draft, by clause id, the card-level unit last.
  const kindOf = (d: Draft, seen = new Set<number>()): UnitKind => {
    if (d.abilities.some((a) => a.replacement === true || a.replacementResult === true)) return "replacement";
    const fromAbility = d.abilities.map((a) => KIND_OF_ABILITY[a.kind]).find((k) => k !== undefined);
    if (fromAbility) return fromAbility;
    const types = read.filter((e) => resolve(e.id)?.clause === d.clause).map((e) => KIND_OF_TYPE[e.abilityType ?? ""]).find((k) => k !== undefined);
    if (types) return types;
    const seg = clauseKinds[d.clause];
    if (seg === "mode" && !seen.has(d.clause)) {
      const parent = clauseParents?.[d.clause];
      const p = parent !== undefined ? drafts.get(parent) : undefined;
      if (p) return kindOf(p, new Set([...seen, d.clause]));
    }
    return (seg !== undefined ? KIND_OF_SEGMENT[seg] : undefined) ?? "static";
  };
  const units: Unit[] = [];
  for (const d of [...drafts.values()].sort((x, y) => (x.clause === 0 ? 1 : 0) - (y.clause === 0 ? 1 : 0) || x.clause - y.clause)) {
    const seg = clauseKinds[d.clause];
    const rules = seg !== undefined && RULES_KINDS.has(seg);
    if (d.clause !== 0 && !rules && d.steps.length === 0 && d.abilities.length === 0) continue;
    if (d.clause !== 0 && !rules) counts.keywordUnits++;
    if (d.clause !== 0 && d.entries === 0 && d.abilities.length === 0) { counts.unitsNoRecord++; flag(d, "unit: no clause record"); }
    if (d.clause === 0 && d.steps.length === 0) continue;
    if (d.entries > 1) counts.duplicateIds++;
    const steps = d.steps.map((s) => { const idx = stepIndices.get(s); return idx ? { ...s, abilities: [...new Set(idx)].sort((x, y) => x - y) } : s; });
    const face = d.clause === 0 ? 0 : faceOf(d.clause);
    units.push({
      clause: d.clause, ...(face ? { face } : {}), kind: kindOf(d), steps,
      read: { complete: false, unread: [RESIDUE_NOT_BUILT, ...d.unread] },
    });
  }
  counts.units = units.length;
  counts.cardLevelUnit = units.some((u) => u.clause === 0);
  return { units, counts };
}

/** The units of a row whose abilities were filtered AFTER `deriveCardTags` (derive-worker's `folded`: the keyword-grant twin fold runs on the winner of the grammar switch, never before it). A step's `abilities` index the list
 *  it was built against, so each is re-pointed at the same ability object in `after`; an ability the fold dropped leaves its step (the step is the clause's, the dropped one was a JSON-identical twin). */
export function reindexUnits(units: readonly Unit[], before: readonly Ability[], after: readonly Ability[]): Unit[] {
  if (before.length === after.length && before.every((a, i) => a === after[i])) return units as Unit[];
  const now = new Map<Ability, number>(after.map((a, i) => [a, i]));
  const to = before.map((a) => now.get(a));
  return units.map((u) => ({
    ...u,
    steps: u.steps.map((s) => {
      if (!s.abilities) return s;
      const kept = [...new Set(s.abilities.flatMap((i) => (to[i] === undefined ? [] : [to[i]!])))].sort((x, y) => x - y);
      const { abilities: _a, ...rest } = s;
      return kept.length > 0 ? { ...rest, abilities: kept } : rest;
    }),
  }));
}
