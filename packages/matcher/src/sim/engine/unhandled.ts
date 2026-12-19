/** THE `unhandled` AND `needsOpponents` RESULT FIELDS (unit E5c; unit E5c-2 moved their source to the card form; spec 2.4 "Unread, unhandled, needs opponents"; owner rulings 2026-12-16).
 *
 *  A clause the tagger read but the engine cannot run yet STAYS NAMED AND DOES NOTHING; the result lists it, one row per printed ability (a clause, CR 113.3), not per sentence. THE VERDICT IS COMPUTED HERE, from the card's own `CardTags.units`
 *  (they ship in the shards, so the build and the browser's Worker compute the identical list from the same DeckCards; E5c-2): a clause is HANDLED only if its unit is `read.complete` (the READING gap, `Unit.read.unread`, derive's) AND the engine has
 *  a handler for every step and trigger (the ENGINE gap, `unit-gaps.ts`'s `engineReasons`, then a compiled def for every action verb, `defVerbsOf`). Otherwise it is one row, `reason` the first reading reason, else the first engine reason (`unit-gaps.ts`, order).
 *  `sentence` and `sentenceCount` come from `segment()` over the card's printed text (`dc.card`); the sim reads `dc.tags.units` of the FULL tags (never a matcher view: several views keep the whole `units` beside a filtered `abilities`, so step attributions point at the wrong abilities).
 *
 *  A LAND'S OWN ENTERS-TAPPED CLAUSE is E4a's and handled whatever its unit says (`e4aClause`; CF1 flags it `unit: no step`, `self: unplaced`, `derive: unclaimed`): see `rowsOf`.
 *  NEEDS OPPONENTS: a handled clause (no gap at all) whose trigger waits for an opponent's action (`Unit.trigger.actor` is `each-opponent`). The seat is the gap, not the reading.
 *
 *  UNDER `LegacyOptions.clauses` (E5b T4) the join is BY CLAUSE ID for every clause the clause engine runs, and for every clause it does not run (a row with its own reason): see `rowsOf`'s `plan`. Only the KEPT non-clause paths (mana, a fetchland, `keptVerbsOf`) still join per card and verb: the CEILING at the kept check below. Flag off keeps today's join exactly.
 *
 *  CEILING: the join is per CARD and VERB, not per clause: a card with two draw clauses where `drawOf` reads only one shows both as handled (measured over the 277 decks, 2026-12-16: 125 distinct cards hold two or more census-executable clauses sharing an action verb, in 198 of the 277 decks; most are lands and mana cards with two add-mana clauses). E5b's clause ids replace the join. */
import type { DeckCard } from "../../types.js";
import { segment } from "@edh-seer/tagger/segment";
import type { Unit } from "@edh-seer/tagger/schema";
import { classOfUnit, e4aClause, engineReasons, pureEntersTapped, sentenceCount, stepsOf, unitVerbs, type Verdict } from "./unit-gaps.js";
import type { CardDef } from "./compile.js";
import { NO_UNIT, planCard, type ClausePlan } from "./clause-plan.js";

export interface UnhandledRow {
  card: string;
  /** The clause's index among the card's segments (the unit's `clause`), or -1 for a CARD-LEVEL row: the card's `unknownTriggers`, or an `unclaimed` entry that names no rules clause (reason `derive: unknownTriggers` / `derive: unclaimed`, empty `sentence`, `sentenceCount` 0, class unknown). Other `derive:` reasons (`derive: refused-trigger`, `derive: unclaimed`) are per clause. */
  clause: number;
  /** The WHOLE printed clause: one row per ability, not per sentence (owner 2026-12-16). */
  sentence: string;
  sentenceCount: number;
  reason: string;
  class: Verdict;
}
export interface UnhandledFields { unhandled: UnhandledRow[]; needsOpponents: UnhandledRow[] }

export const NO_HANDLER = "engine: no handler (E5b)";

/** Does a LAND's compiled mana ability make mana? (`output` is `{amount: 0}` for an unread land with no basic land type; a gate, a speed line, a tron or scaling estimate also count.) Only for a land: a NONLAND's ability is `manaOutput`'s
 *  default `{amount: 1}`, whatever the card does (Kodama's Reach, Wayfarer's Bauble, Waste Not all carry it), and says nothing about whether the engine taps it. */
export function defMakesMana(def: CardDef): boolean {
  return def.manaAbilities.some((m) => { const o = m.output; return o.amount > 0 || o.gated !== undefined || o.speed !== undefined || o.tron !== undefined || o.estimated !== undefined || o.needsLands !== undefined; });
}

/** THE ACTION VERBS THE ENGINE RUNS FOR A CARD IN THIS CALL, from `compileDefs`'s outputs and `mana` (what the caller, `legacy.ts`, says makes mana):
 *   - add-mana: `mana` (a land that taps for mana; a nonland marked an accelerant, `marksOf(..).accel`; a nonland with a cast-trigger line when `castTriggerMana` is on for the call, `castDefs`); `onResolve` `add-mana` (a ritual); a `triggers` landfall `add-mana`;
 *     `triggeredMana` (a tap bonus); a `fixer` static. NOT the mana ability's default amount: every nonland def carries one (`manaOutput`), and the engine taps only the slots above. A mana line `dropOff` removed (upkeep, end step) is no line of the compiled card.
 *   - draw: `onResolve` or `triggers` or `activated` `draw`
 *   - search, put, shuffle: `activated` `search-put` (a fetch land); `onResolve` `search-hand` and `tutor`; `searchNames` (a nonland fetch is run by `policy.chooseFetched`)
 *   - `replacements` `enters-tapped`: no verb. A LAND's E4a clause is exempt from the join (`ClauseCensus.e4aLand`); a NONLAND's "enters tapped" is not run at all (a rock pays the turn it lands), so a clause with no action that is not E4a's is unhandled (`rowsOf`). */
export function defVerbsOf(def: CardDef, mana: boolean): Set<string> {
  const v = new Set<string>();
  if (mana) v.add("add-mana");
  if (def.triggeredMana.length > 0 || def.statics.length > 0) v.add("add-mana");
  if (def.searchNames !== undefined) { v.add("search"); v.add("put"); v.add("shuffle"); }
  for (const t of def.triggers) v.add(t.effect.kind);
  for (const e of def.onResolve) {
    if (e.kind === "add-mana" || e.kind === "draw") v.add(e.kind);
    else { v.add("search"); v.add("put"); v.add("shuffle"); }
  }
  for (const a of def.activated) {
    if (a.effect.kind === "draw") v.add("draw");
    else { v.add("search"); v.add("put"); v.add("shuffle"); }
  }
  return v;
}

/** THE VERBS THE KEPT NON-CLAUSE PATHS RUN FOR A CARD, under `clauses` (E5b T4): what is left of `defVerbsOf` once the clause engine owns draw, search and put. Only these stay on today's code, because E5b does not replace them:
 *   - add-mana (E2 owns the pool): `mana` (a land that taps, an accelerant), `triggeredMana` (a tap bonus), `statics` (a fixer), a landfall trigger and a ritual's `onResolve` add-mana;
 *   - search, put, shuffle of a FETCHLAND's activation (`land.ts`'s `activateFetch`): `activated` `search-put`. NOT `searchNames`: a nonland fetch's pool is read only by the fetch branch of the accelerant cast, which is the search itself, so under the flag its search runs as a clause or not at all.
 *  The E4a land replacement has no verb (`e4aClause`). */
export function keptVerbsOf(def: CardDef, mana: boolean): Set<string> {
  const v = new Set<string>();
  if (mana || def.triggeredMana.length > 0 || def.statics.length > 0) v.add("add-mana");
  for (const t of def.triggers) if (t.effect.kind === "add-mana") v.add("add-mana");
  for (const e of def.onResolve) if (e.kind === "add-mana") v.add("add-mana");
  for (const a of def.activated) if (a.effect.kind === "search-put") { v.add("search"); v.add("put"); v.add("shuffle"); }
  return v;
}

export { pureEntersTapped };

/** Rules clauses: the segment kinds a unit of the card form compiles (the census's `rules`). Keyword and reminder clauses carry no verdict. */
const RULES_KINDS: ReadonlySet<string> = new Set(["ability", "mode", "modal", "chapter", "granted", "level"]);
export const NO_CARD_FORM = "unit: no card form";
/** A clause the plan has no reason for (it compiled neither to a def nor to a skip): never expected, never a silent handled. */
export const NOT_COMPILED = "engine: not compiled";
export { NO_UNIT };

/** The number of rules clauses `rowsOf` judges for a card: each rules segment with a unit of its own (a mode clause under a parsed header is its header's), or none at all (a row of its own: `unit: no unit`). The denominator of the handled-share ratchet. 0 for an unread card. */
export function clauseTotal(dc: DeckCard): number {
  if (dc.tags === null) return 0;
  const units = (dc.tags.units ?? []) as readonly Unit[];
  return segment(dc.card.oracleText ?? "", [...(dc.card.keywords ?? [])], dc.card.typeLine ?? "").filter((s) => RULES_KINDS.has(s.kind) && (s.kind !== "mode" || units.some((u) => u.clause === s.id))).length;
}

/** One card's rows, from its `CardTags.units`. `defVerbs` are the verbs the engine runs for the card (`defVerbsOf`, every copy; one name), `landTemplate` the template of its compiled enters-tapped replacement (none when `landsUntapped` drops it).
 *  For each rules clause of `segment()` over the printed text, in clause order: its unit (the clause's id) is HANDLED when `read.complete`, no engine reason (`engineReasons`), and every action verb has a compiled def (`defVerbs`): a unit with no step runs nothing (`engine: no handler (E5b)`).
 *  A LAND's enters-tapped clause is exempt (`e4aClause`): E4a compiles the tapped replacement from the printed text with `classifyLand`, so the clause is handled when the def exists and the classifier read it (`landTemplate` is not `unclassified`), whatever the unit's reading says of it.
 *  The choice (against overriding CF1's reasons for that shape in derive) keeps the exemption where the engine's own path is, and leaves a land clause with another effect on the normal path (`pureEntersTapped`).
 *  A mode clause with no unit of its own is its header's (`Unit.modes`). A rules clause with no unit, and a card with tags but no `units` at all, are rows (`unit: no unit`, `unit: no card form`): never a silent handled.
 *  The card-level unit (clause 0) is no printed clause: each `derive:` reason it holds (`unknownTriggers`, `unclaimed` naming no rules clause) is ONE card-level row (clause -1, empty sentence, class unknown). */
export function rowsOf(dc: DeckCard, defVerbs: ReadonlySet<string>, landTemplate?: string, plan?: ClausePlan): { unhandled: UnhandledRow[]; needsOpponents: UnhandledRow[] } {
  const unhandled: UnhandledRow[] = [], needsOpponents: UnhandledRow[] = [];
  const tags = dc.tags;
  if (tags === null) return { unhandled, needsOpponents };
  const name = dc.card.name;
  const typeLine = dc.card.typeLine ?? "";
  const isLand = /\bLand\b/.test(typeLine);
  const segs = segment(dc.card.oracleText ?? "", [...(dc.card.keywords ?? [])], typeLine);
  const units = (tags.units ?? []) as readonly Unit[];
  const abilities = (tags.abilities ?? []) as readonly { clause?: number; claimsNothing?: string }[];
  for (const seg of segs) {
    if (!RULES_KINDS.has(seg.kind)) continue;
    const sentence = seg.text, count = sentenceCount(sentence);
    const row = (reason: string, cls: Verdict): UnhandledRow => ({ card: name, clause: seg.id, sentence, sentenceCount: count, reason, class: cls });
    const u = units.find((x) => x.clause === seg.id);
    if (u === undefined) {
      if (seg.kind === "mode") continue; // the header's unit holds its modes
      unhandled.push(row(tags.units === undefined ? NO_CARD_FORM : NO_UNIT, "unknown"));
      continue;
    }
    const riders = abilities.filter((a) => a.clause === seg.id && (a.claimsNothing === "mana-rider" || a.claimsNothing === "self-loss")).length;
    const cls = classOfUnit(u, sentence, seg.abilityType, riders);
    if (landTemplate !== undefined && landTemplate !== "unclassified" && e4aClause(isLand, seg.abilityType, sentence)) continue; // E4a runs it
    const reading = u.read.complete ? undefined : (u.read.unread[0] ?? "unit: unread");
    const engine = engineReasons(u, sentence)[0];
    if (plan !== undefined) {
      // BY CLAUSE ID (E5b T4, `clauses`). HANDLED iff the clause engine runs THIS clause in this call (its card is whole and the clause compiled to a run def), or one of the kept non-clause paths does (`defVerbs` is `keptVerbsOf`: mana, E4a, a fetchland).
      // Otherwise one row: the reading reason, else the plan's (`unrunnable`, the compile skip, `whole-card: <first refusing clause>`).
      if (plan.ran.has(seg.id)) continue;
      // O1 (interim until CF3): the old self-sacrifice fetch branch runs this clause, as it does flag off.
      if (plan.legacyFetch === true && plan.reasons.get(seg.id) === "kind: activated") continue;
      // R3 (E5b-F3): an opponent's trigger header is a needs-opponents row whatever else it leaves unread (it never fires in a goldfish), so it is asked before the reading.
      if (plan.opponents.has(seg.id)) { needsOpponents.push(row(`needs opponents: ${[...new Set(u.trigger?.events ?? [])].join(", ")}`, cls)); continue; }
      if (reading !== undefined) { unhandled.push(row(reading, cls)); continue; }
      // CEILING: the kept paths join per CARD and VERB, not per clause (`keptVerbsOf` is one set per card): a clause of a card with two clauses on the same kept verb (two add-mana lines, a land's two taps) is handled when the card's mana path runs any add-mana, whichever line the engine taps. Measured 2026-12-18 over the 277 decks (7,762 distinct tagged cards): 864 (card, clause) rows are handled by a kept path, 192 of them share a verb with another clause of their card.
      const kept = unitVerbs(u, sentence).filter((v) => v !== "reveal");
      if (engine === undefined && stepsOf(u).length > 0 && kept.length > 0 && kept.every((v) => defVerbs.has(v))) {
        if (u.kind === "triggered" && u.trigger?.actor === "each-opponent") needsOpponents.push(row(`needs opponents: ${[...new Set(u.trigger.events)].join(", ")}`, cls));
        continue;
      }
      unhandled.push(row(plan.reasons.get(seg.id) ?? engine ?? NOT_COMPILED, cls));
      continue;
    }
    if (reading !== undefined) { unhandled.push(row(reading, cls)); continue; }
    if (engine !== undefined) { unhandled.push(row(engine, cls)); continue; }
    // CEILING: a `reveal` step is no verb the engine must run: it is a bare event with no consumer fired (the CEILING at `CLAUSE_OPS`), so the join skips it. Measured 2026-12-17 over the 277 decks: 13 complete units carry one.
    const verbs = unitVerbs(u, sentence);
    const joined = verbs.filter((v) => v !== "reveal");
    if (stepsOf(u).length === 0 || joined.length === 0 || joined.some((v) => !defVerbs.has(v))) { unhandled.push(row(NO_HANDLER, cls)); continue; }
    if (u.kind === "triggered" && u.trigger?.actor === "each-opponent") needsOpponents.push(row(`needs opponents: ${[...new Set(u.trigger.events)].join(", ")}`, cls));
  }
  const cardRow = (reason: string): UnhandledRow => ({ card: name, clause: -1, sentence: "", sentenceCount: 0, reason, class: "unknown" });
  for (const u of units) if (u.clause === 0) for (const r of u.read.unread) if (r === "derive: unknownTriggers" || r === "derive: unclaimed") { if (r === "derive: unknownTriggers" && plan?.unknownTriggersExplained === true) continue; unhandled.push(cardRow(r)); }
  return { unhandled, needsOpponents };
}

/** Code-unit order (never a locale compare), then the clause index. */
const byCardThenClause = (a: UnhandledRow, b: UnhandledRow): number => (a.card < b.card ? -1 : a.card > b.card ? 1 : a.clause - b.clause);

/** THE JOIN, once per run. `cards` are the deck's and the priced commanders' cards, each with its compiled def. A card without tags is UNREAD (its own list) and is skipped.
 *  The defs of copies of one name are one set of verbs (their defs are equal but for the deck's slots). */
export function joinUnhandled(cards: readonly { dc: DeckCard; def: CardDef; /** Does the engine make mana from this card in this call (`legacy.ts` `makesMana`)? */ mana: boolean; /** A priced commander (`clauses` only: its spell clauses do not apply). */ commander?: boolean }[], clauses = false): UnhandledFields {
  const verbsOf = new Map<string, { dc: DeckCard; verbs: Set<string>; land?: string; commander: boolean }>();
  for (const { dc, def, mana, commander } of cards) {
    if (dc.tags === null) continue;
    const e = verbsOf.get(dc.card.name);
    const land = def.replacements.find((r) => r.kind === "enters-tapped")?.cond.template;
    const verbs = clauses ? keptVerbsOf(def, mana) : defVerbsOf(def, mana);
    if (e) { for (const x of verbs) e.verbs.add(x); e.land ??= land; e.commander &&= commander === true; }
    else verbsOf.set(dc.card.name, { dc, verbs, land, commander: commander === true });
  }
  const unhandled: UnhandledRow[] = [], needsOpponents: UnhandledRow[] = [];
  for (const { dc, verbs, land, commander } of verbsOf.values()) {
    const r = rowsOf(dc, verbs, land, clauses ? planCard(dc, commander, land) : undefined);
    unhandled.push(...r.unhandled); needsOpponents.push(...r.needsOpponents);
  }
  return { unhandled: unhandled.sort(byCardThenClause), needsOpponents: needsOpponents.sort(byCardThenClause) };
}
