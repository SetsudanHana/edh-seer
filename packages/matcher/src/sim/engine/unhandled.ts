/** THE `unhandled` AND `needsOpponents` RESULT FIELDS (unit E5c, spec 2.4 "Unread, unhandled, needs opponents"; owner rulings 2026-12-16).
 *
 *  A clause the tagger read but the engine cannot run yet STAYS NAMED AND DOES NOTHING; the result lists it, one row per printed ability (a clause, CR 113.3), not per sentence. The VERDICT comes from the CALLER
 *  (`LegacyOptions.clauseReads`: the census of each card, `classifyCard`): the sim never reads Mongo and never classifies. This file only JOINS the verdict to what `compileDefs` compiled.
 *
 *  HANDLED, before E5b: the census says "executable now" AND every action verb of the clause has a def compiled for the card (`defVerbsOf`). Not handled: a census reason, or `engine: no handler (E5b)`.
 *  NEEDS OPPONENTS: ALL the clause's triggers fire on an opponent's action (`trigger.subject.control: "opp"`) and the clause has NO OTHER GAP (census-executable, every verb with a def). The seat is the gap, not the reading.
 *
 *  CEILING: the join is per CARD and VERB, not per clause: a card with two draw clauses where `drawOf` reads only one shows both as handled (measured over the 277 decks, 2026-12-16: 125 distinct cards hold two or more census-executable clauses sharing an action verb, in 198 of the 277 decks; most are lands and mana cards with two add-mana clauses). E5b's clause ids replace the join.
 *  Type-only imports from the census: the sim's import graph takes no census code. */
import type { DeckCard } from "../../types.js";
import type { CardCensus, Verdict } from "../clause-census.js";
import type { CardDef } from "./compile.js";

export interface UnhandledRow {
  card: string;
  /** The clause's index among the card's segments (the census's `id`). */
  clause: number;
  /** The WHOLE printed clause: one row per ability, not per sentence (owner 2026-12-16). */
  sentence: string;
  sentenceCount: number;
  reason: string;
  class: Verdict;
}
export interface UnhandledFields { unhandled: UnhandledRow[]; needsOpponents: UnhandledRow[] }

export const NO_HANDLER = "engine: no handler (E5b)";

/** THE ACTION VERBS A COMPILED DEF RUNS TODAY, from `compileDefs`'s outputs and nothing else:
 *   - `manaAbilities[0]` that makes mana (an amount, or a gate, a speed line, a tron or scaling estimate); `onResolve` `add-mana`; a `triggers` landfall `add-mana`; `triggeredMana` (a tap bonus); a `fixer` static: add-mana
 *   - `onResolve` or `triggers` or `activated` `draw`: draw
 *   - `activated` `search-put` (a fetch land), `onResolve` `search-hand` and `tutor`: search, put, shuffle
 *   - `replacements` `enters-tapped`: no verb. The E4a land clause is exempt from the join (`ClauseCensus.e4aLand`), as the census exempts it from every reason. */
export function defVerbsOf(def: CardDef): Set<string> {
  const v = new Set<string>();
  for (const m of def.manaAbilities) {
    const o = m.output;
    if (o.amount > 0 || o.gated !== undefined || o.speed !== undefined || o.tron !== undefined || o.estimated !== undefined || o.needsLands !== undefined) v.add("add-mana");
  }
  if (def.triggeredMana.length > 0 || def.statics.length > 0) v.add("add-mana");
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

type TriggerLike = { clause?: number; trigger?: { verbs?: string[]; subject?: { control?: string } } };

/** All of the clause's triggers fire on an opponent's action (and there is at least one). `trigger.subject.control` is the schema's `Control` ("you" | "opp" | "any"). */
const oppOnly = (abs: readonly TriggerLike[]): boolean => abs.length > 0 && abs.every((a) => a.trigger?.subject?.control === "opp");

/** One card's rows. `defs` are the compiled defs of the card (every copy; one name), `dc` the card as the caller passed it (its derived `abilities` say who a trigger waits for). */
export function rowsOf(dc: DeckCard, census: CardCensus, defVerbs: ReadonlySet<string>): { unhandled: UnhandledRow[]; needsOpponents: UnhandledRow[] } {
  const unhandled: UnhandledRow[] = [], needsOpponents: UnhandledRow[] = [];
  const abilities = (dc.tags?.abilities ?? []) as unknown as readonly TriggerLike[];
  for (const c of census.clauses) {
    if (!c.rules) continue;
    const row = (reason: string): UnhandledRow => ({ card: census.name, clause: c.id, sentence: c.text, sentenceCount: c.sentences, reason, class: c.class });
    if (!c.executable.now) { unhandled.push(row(c.reasons.map((r) => r.text).join("; "))); continue; }
    // An enters-tapped land clause is E4a's (`EntersTappedDef`, `compileDefs`): it names no verb the join asks for.
    const missing = c.e4aLand ? [] : [...new Set(c.actions)].filter((v) => !defVerbs.has(v));
    if (missing.length > 0) { unhandled.push(row(NO_HANDLER)); continue; }
    const trig = abilities.filter((a) => a.clause === c.id && a.trigger !== undefined);
    if (oppOnly(trig)) needsOpponents.push(row(`needs opponents: ${[...new Set(trig.flatMap((a) => a.trigger!.verbs ?? []))].join(", ")}`));
  }
  return { unhandled, needsOpponents };
}

/** Code-unit order (never a locale compare), then the clause index. */
const byCardThenClause = (a: UnhandledRow, b: UnhandledRow): number => (a.card < b.card ? -1 : a.card > b.card ? 1 : a.clause - b.clause);

/** THE JOIN, once per run. `cards` are the deck's and the priced commanders' cards, each with its compiled def. A card without tags is UNREAD (its own list) and is skipped; a card without a census entry is skipped (the caller did not judge it).
 *  The defs of copies of one name are one set of verbs (their defs are equal but for the deck's slots). */
export function joinUnhandled(cards: readonly { dc: DeckCard; def: CardDef }[], reads: ReadonlyMap<string, CardCensus>): UnhandledFields {
  const verbsOf = new Map<string, { dc: DeckCard; verbs: Set<string> }>();
  for (const { dc, def } of cards) {
    if (dc.tags === null) continue;
    const e = verbsOf.get(dc.card.name);
    if (e) for (const x of defVerbsOf(def)) e.verbs.add(x);
    else verbsOf.set(dc.card.name, { dc, verbs: defVerbsOf(def) });
  }
  const unhandled: UnhandledRow[] = [], needsOpponents: UnhandledRow[] = [];
  for (const [name, { dc, verbs }] of verbsOf) {
    const census = reads.get(name);
    if (!census) continue;
    const r = rowsOf(dc, census, verbs);
    unhandled.push(...r.unhandled); needsOpponents.push(...r.needsOpponents);
  }
  return { unhandled: unhandled.sort(byCardThenClause), needsOpponents: needsOpponents.sort(byCardThenClause) };
}
