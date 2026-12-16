/** THE RESIDUE CHECK (CF1 task 4; spec 2.9, #1993): what a unit's printed clause says that the unit does not carry as structure. `Unit.read.complete` is true only when this finds nothing, and `read.unread` holds the reasons,
 *  in THIS fixed order and a closed vocabulary (the card form is a refusal channel: an unread word is a reason, never a guess):
 *
 *   1. `kind: chapter | granted | level | modal | nonmodal-mode`   a unit kind nobody builds; a modal header whose choice is unread (its modes stay units, each says `kind: modal`); a mode clause under a header that chooses nothing (an ability word, Tiered, a chapter)
 *   2. `link: may | if-did | for-each | unless | otherwise | instead | or`   a printed lexicon token with no structure, COUNTED PER TOKEN (two "may"s and one optional step is unread; so is an optional step with no printed "may"). `then` is order only and never a reason. `or`: an unless-pays the record states and the words do not
 *   3. `order: unverified`   a model-sourced unit of two or more steps whose stored action order the grammar's reading (or the printed words) does not confirm
 *   4. `op: <verb>`   a step with no `Op` (the stored verb; a stored "other" is `op: other`)
 *   5. `unit: no clause record` / `unit: record has no printed clause` / `unit: twin record mapped by content`, `bundle: unattributed ability`   the bundle half's own reasons
 *   5b. `cost: unsettled`   a step shares a verb with the unit's printed cost and no cost item took it by object: kept as a step, not guessed away
 *   6. `keyword: <name>`   a keyword clause with a parameter (cost, number): the keyword table is CF3's
 *   7. `derive: unclaimed` / `derive: refused-trigger` per clause, `derive: unknownTriggers` on the card-level unit   derive's own refusal channels (the shipped shards drop `unclaimed`, so `read` carries it)
 *   8. `who: another player performs`   an action another player performs (`whoPerforms`, the census's words)
 *   9. `self: unplaced`   the effect names the card itself and no step, cost or trigger took self
 *  10. `later: additional-cost | alternative-cost | timing-limit | duration | counted amount`   CF3 / CF5 fields no unit carries yet
 *  11. `zone: <zone>`   a zone the records state that no step carries (`Step.from` / `to` are not written yet)
 *  12. `filter: <field>`   a subject qualifier outside the ObjectFilter list (spec 2.9)
 *
 *  Coverage reasons (`action:`, `unit:` of the engine, `trigger:`) are the ENGINE's, not derive's, and stay out of `read`.
 *  CEILING: `zone` and `filter` are conservative, not exhaustive: `zone` reads only the zones of put / return / exile steps (draw, search, shuffle, mill, scry, counters, life and the like have theirs implied), and `filter` reads the
 *  subject of the abilities a step made; an object the records state in free text and in no subject field is not seen. */
import type { Action } from "../canonicalize.js";
import type { Ability, Step } from "../schema.js";
import { COUNTED, DURATION, LINK_RES, laterNeedsOf, orderCheck, whoPerforms } from "./census-shared.js";
import { mentionsSelf } from "./self-reference.js";

/** The clause records a part of a unit read (a unit is one clause, or a modal header and its modes). */
export interface PartFacts {
  text: string; abilityType?: string;
  /** Per record of the clause: the live action verbs, aliased, with the cost's taken off (what `orderCheck` compares), and the grammar's reading of it. */
  records: { verbs: string[]; reading?: readonly { verb: string; actor?: { scope?: string; control?: string } }[] }[];
}
export interface StepFact { step: Step; action?: Action; made: readonly Ability[]; /** Made by no action (`ownStep`). */ own: boolean }

export interface ResidueFacts {
  /** Reasons the caller decided from the clause structure (kind), in order. */
  kinds: string[];
  parts: PartFacts[];
  steps: StepFact[];
  abilities: readonly Ability[];
  fromGrammar: boolean;
  /** Reasons the bundle half collected (`unit:`, `bundle:`, and a costed mode's `later: additional-cost`). */
  flags: readonly string[];
  keywords: readonly string[];
  derive: { unclaimed: boolean; refused: boolean; unknownTriggers: boolean };
  /** Self the unit already carries: the trigger watches the card itself, or the cost names it. */
  selfPlaced: boolean;
  cardNames: readonly string[];
}

const BUNDLE_ORDER = ["unit: no clause record", "unit: record has no printed clause", "unit: twin record mapped by content", "bundle: unattributed ability"] as const;
const LATER_ORDER = ["later: additional-cost", "later: alternative-cost", "later: timing-limit"] as const;
/** Steps whose zones are implied by the verb (draw is library to hand, a search is of the library, a counter is on the battlefield): no `zone` reason for them. */
const ZONE_FREE = new Set(["draw", "discard", "search", "shuffle", "mill", "scry", "surveil", "add-counter", "remove-counter", "add-mana", "gain-life", "lose-life", "damage", "sacrifice", "destroy", "create", "tap", "untap", "pay"]);
/** SubjectFilter fields the ObjectFilter list (self, other, control, types, notTypes, subtypes, supertypes, token, colours, stats, tapped, counter, keyword, zone) holds, plus the fields that only say how many (`scope`). */
const FILTER_OK = new Set(["type", "notType", "allTypes", "subtype", "notSubtype", "colors", "notColors", "colorCount", "allColors", "self", "other", "control", "token", "tapped", "keyword", "notKeyword", "legendary", "basic", "snow", "zone", "fromZone", "scope", "stats", "power", "toughness", "manaValue", "counter", "counters"]);

const present = (v: unknown): boolean => v !== undefined && v !== null && v !== false;

export function residueOf(f: ResidueFacts): string[] {
  const out: string[] = [...f.kinds];
  const text = f.parts.map((p) => p.text).join(" ");
  const steps = f.steps.map((s) => s.step);

  // 2. links, per token
  const carried: Record<string, number> = { may: steps.filter((s) => s.may === true).length, unless: steps.filter((s) => s.when?.kind === "unless-pays").length, "for-each": steps.filter((s) => s.amount !== undefined && "count" in s.amount).length };
  for (const [name, re] of LINK_RES) {
    if (name === "then") continue;
    const tokens = (text.match(re) ?? []).length;
    // `may` is judged both ways: a step the record made optional with no printed "may" (Thirst for Discovery's "unless you discard", filed as an optional step of its own) is not a "may" either.
    const have = carried[name] ?? 0;
    if (name === "may" ? tokens !== have : tokens > have) out.push(`link: ${name}`);
  }
  // an unless-pays the record states and the sentence does not print ("you may pay {4}. If you do, ..." with "If you do" already a reason; "sacrifice a creature or pay {3}")
  if (steps.some((s) => s.unread?.includes("unless unbound")) && !out.includes("link: if-did")) out.push("link: or");

  // 3. order: a model-sourced unit of two or more steps
  if (!f.fromGrammar && steps.length >= 2) {
    const unverified = f.steps.some((s) => s.own) || f.parts.some((p) => p.records.some((r) => {
      if (r.verbs.length < 2) return false;
      const o = orderCheck(r.verbs, p.text, r.reading);
      return !o.comparable || o.same !== true;
    }));
    if (unverified) out.push("order: unverified");
  }

  // 4. ops, 5. the bundle's own
  for (const s of steps) if (s.op === "other") { const r = `op: ${s.verb ?? "other"}`; if (!out.includes(r)) out.push(r); }
  for (const r of BUNDLE_ORDER) if (f.flags.includes(r)) out.push(r);
  if (f.flags.includes("cost: unsettled")) out.push("cost: unsettled");
  for (const k of f.keywords) out.push(`keyword: ${k}`);

  // 7. derive's own channels
  if (f.derive.unclaimed) out.push("derive: unclaimed");
  if (f.derive.refused) out.push("derive: refused-trigger");
  if (f.derive.unknownTriggers) out.push("derive: unknownTriggers");

  // 8. who
  const drainCarried = f.abilities.some((a) => a.effect?.kind === "player-life-loss" && (a.effect.subject?.control === "opp" || a.effect.subject?.control === "any"));
  if (f.parts.some((p) => whoPerforms(p.text, p.abilityType, p.records.flatMap((r) => r.reading ?? []), drainCarried).step !== null)) out.push("who: another player performs");

  // 9. self: the EFFECT names the card (a trigger's head is the trigger's), and nothing took it
  // A quoted grant's "this creature" is the grantee (its unit is already `kind: granted`); an additional cost's "this spell" only says what the cost is paid for.
  const effects = f.parts.map((p) => (p.abilityType === "triggered" ? p.text.replace(/^(?:when|whenever|at)\b[^,]*,\s*/i, "") : p.text).replace(/\bas an additional cost to cast this spell\b/gi, ""));
  const namesCard = (t: string): boolean => mentionsSelf(t) || t.includes("~") || f.cardNames.some((n) => n !== "" && t.toLowerCase().includes(n.toLowerCase()));
  if (!f.kinds.includes("kind: granted") && effects.some(namesCard) && !f.selfPlaced && !steps.some((s) => s.object === "self")) out.push("self: unplaced");

  // 10. later
  const later = new Set([...f.parts.flatMap((p) => laterNeedsOf(p.text)).map((n) => `later: ${n}`), ...f.flags.filter((x) => x.startsWith("later: "))]);
  for (const r of LATER_ORDER) if (later.has(r)) out.push(r);
  if (DURATION.test(text)) out.push("later: duration");
  const scaled = f.abilities.some((a) => (a.effect?.scaling !== undefined && a.effect.scaling !== "fixed") || a.count?.scalesWith !== undefined);
  if (steps.some((s) => s.unread?.includes("counted amount")) || (COUNTED.test(text) && !scaled)) out.push("later: counted amount");

  // 11. zones: only where a step's verb does not imply them
  const zones = new Set<string>();
  for (const sf of f.steps) {
    if (!sf.action || ZONE_FREE.has(sf.step.op)) continue;
    const a = sf.action;
    // a put out of the library after a search is the search's own result; a return to the hand and an exile to exile are the verb's default
    for (const [z, side] of [[a.fromZone, "from"], [a.toZone, "to"]] as const) {
      if (!z || z === "battlefield") continue;
      if (sf.step.op === "return" && side === "to" && z === "hand") continue;
      if (sf.step.op === "exile" && side === "to" && z === "exile") continue;
      if (sf.step.op === "put" && side === "from" && z === "library" && steps.some((s) => s.op === "search")) continue;
      zones.add(z);
    }
  }
  for (const z of [...zones].sort()) out.push(`zone: ${z}`);

  // 12. filters
  const filters = new Set<string>();
  for (const sf of f.steps) for (const a of sf.made) {
    const subject = a.effect?.subject as Record<string, unknown> | undefined;
    if (!subject) continue;
    for (const [k, v] of Object.entries(subject)) {
      if (!present(v) || FILTER_OK.has(k)) continue;
      // "it" back to the sentence's own object is the step order, not a qualifier; a back-reference to the trigger's object is not carried yet
      if (k === "ref" && v === "sentence") continue;
      filters.add(k);
    }
  }
  for (const k of [...filters].sort()) out.push(`filter: ${k}`);
  return out;
}
