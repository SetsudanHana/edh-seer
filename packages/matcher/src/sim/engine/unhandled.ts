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
  /** The clause's index among the card's segments (the census's `id`), or -1 for a CARD-LEVEL row: the card's `unknownTriggers`, or an `unclaimed` entry that names no rules clause (reason `derive: unknownTriggers` / `derive: unclaimed`, empty `sentence`, `sentenceCount` 0, class unknown). Other `derive:` reasons (`derive: refused-trigger`, `derive: unclaimed`) are per clause. */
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

/** Is the clause NOTHING BUT an enters-tapped condition, in a form the land classifier reads (`classifyLand`)? Reminder text is dropped; every sentence must be one of: "<this land> enters tapped[ unless ...]", "As <it> enters, you may pay N life | reveal ... from your hand",
 *  "If you don't, <it> enters tapped", "If you control ..., <it> enters tapped". Anything more ("with two charge counters on it", "As it enters, choose a color") is another effect the engine does not run, and keeps its normal path. */
export function pureEntersTapped(text: string): boolean {
  const t = text.toLowerCase().replace(/\([^)]*\)/g, " ").replace(/\s+/g, " ").trim().replace(/\.$/, "");
  const sentences = t.split(/\.\s+/);
  const forms = [
    /^[^.,]+? enters(?: the battlefield)? tapped(?: unless [^.]+)?$/,
    /^as [^.,]+? enters, you may (?:pay \d+ life|reveal [^.]+ from your hand)$/,
    /^if you don't, [^.,]+? enters(?: the battlefield)? tapped$/,
    /^if you control [^.,]+, [^.,]+? enters(?: the battlefield)? tapped$/,
  ];
  return sentences.length > 0 && sentences.every((x) => forms.some((f) => f.test(x)));
}

type TriggerLike = { clause?: number; claimsNothing?: string; trigger?: { verbs?: string[]; subject?: { control?: string } } };

/** All of the clause's triggers fire on an opponent's action (and there is at least one). `trigger.subject.control` is the schema's `Control` ("you" | "opp" | "any"). */
const oppOnly = (abs: readonly TriggerLike[]): boolean => abs.length > 0 && abs.every((a) => a.trigger?.subject?.control === "opp");

/** One card's rows. `defVerbs` are the verbs the engine runs for the card (`defVerbsOf`, every copy; one name), `dc` the card as the caller passed it (its derived `abilities` say who a trigger waits for, which clause is refused or unclaimed).
 *  A land's E4a clause is HANDLED (the engine runs it; derive's flags on it do not matter). Any other clause is UNHANDLED for the first of: a census reason; `claimsNothing: "refused-trigger"` or an `unclaimed` action on it (derive's channels, spec 2.4 item 2); no action and not E4a's land clause (nothing the engine runs);
 *  an action verb with no run def. The card's `unknownTriggers`, and an `unclaimed` entry that names no rules clause, are ONE card-level row (clause -1, no sentence). */
export function rowsOf(dc: DeckCard, census: CardCensus, defVerbs: ReadonlySet<string>, landTemplate?: string): { unhandled: UnhandledRow[]; needsOpponents: UnhandledRow[] } {
  const unhandled: UnhandledRow[] = [], needsOpponents: UnhandledRow[] = [];
  const abilities = (dc.tags?.abilities ?? []) as unknown as readonly TriggerLike[];
  const rulesIds = new Set(census.clauses.filter((c) => c.rules).map((c) => c.id));
  // from the CENSUS, never from `dc.tags`: the shipped shards drop `unclaimed` (`shippedTags`)
  const unclaimedOn = (id: number): boolean => census.unclaimedClauses.includes(id);
  for (const c of census.clauses) {
    if (!c.rules) continue;
    const row = (reason: string): UnhandledRow => ({ card: census.name, clause: c.id, sentence: c.text, sentenceCount: c.sentences, reason, class: c.class });
    if (!c.executable.now) { unhandled.push(row(c.reasons.map((r) => r.text).join("; "))); continue; }
    // A LAND'S ENTERS-TAPPED CLAUSE IS E4a's (`EntersTappedDef`, `compileDefs`): the engine runs the tapped replacement, so a clause that is NOTHING BUT that condition is handled whatever derive's flags say of it (an `unclaimed` "tap this land" sits on it in 662 of 772 flagged land rows).
    // It must be compiled for the card (`landTemplate`: none when `landsUntapped` drops it) and read by the classifier (`unclassified` is a conservative guess, not the printed condition); a clause with another effect on it keeps its normal path.
    const e4aRuns = c.e4aLand && landTemplate !== undefined && landTemplate !== "unclassified" && pureEntersTapped(c.text);
    if (!e4aRuns) {
      if (abilities.some((a) => a.clause === c.id && a.claimsNothing === "refused-trigger")) { unhandled.push(row("derive: refused-trigger")); continue; }
      if (unclaimedOn(c.id)) { unhandled.push(row("derive: unclaimed")); continue; }
      // Any other clause with no action runs nothing.
      const verbs = [...new Set(c.actions)];
      if (verbs.length === 0 || verbs.some((v) => !defVerbs.has(v))) { unhandled.push(row(NO_HANDLER)); continue; }
    }
    const trig = abilities.filter((a) => a.clause === c.id && a.trigger !== undefined);
    if (oppOnly(trig)) needsOpponents.push(row(`needs opponents: ${[...new Set(trig.flatMap((a) => a.trigger!.verbs ?? []))].join(", ")}`));
  }
  const cardRow = (reason: string): UnhandledRow => ({ card: census.name, clause: -1, sentence: "", sentenceCount: 0, reason, class: "unknown" });
  if (census.unknownTriggers) unhandled.push(cardRow("derive: unknownTriggers"));
  if (census.unclaimed && !census.unclaimedClauses.some((id) => rulesIds.has(id))) unhandled.push(cardRow("derive: unclaimed"));
  return { unhandled, needsOpponents };
}

/** Code-unit order (never a locale compare), then the clause index. */
const byCardThenClause = (a: UnhandledRow, b: UnhandledRow): number => (a.card < b.card ? -1 : a.card > b.card ? 1 : a.clause - b.clause);

/** THE JOIN, once per run. `cards` are the deck's and the priced commanders' cards, each with its compiled def. A card without tags is UNREAD (its own list) and is skipped; a card without a census entry is skipped (the caller did not judge it).
 *  The defs of copies of one name are one set of verbs (their defs are equal but for the deck's slots). */
export function joinUnhandled(cards: readonly { dc: DeckCard; def: CardDef; /** Does the engine make mana from this card in this call (`legacy.ts` `makesMana`)? */ mana: boolean }[], reads: ReadonlyMap<string, CardCensus>): UnhandledFields {
  const verbsOf = new Map<string, { dc: DeckCard; verbs: Set<string>; land?: string }>();
  for (const { dc, def, mana } of cards) {
    if (dc.tags === null) continue;
    const e = verbsOf.get(dc.card.name);
    const land = def.replacements.find((r) => r.kind === "enters-tapped")?.cond.template;
    if (e) { for (const x of defVerbsOf(def, mana)) e.verbs.add(x); e.land ??= land; }
    else verbsOf.set(dc.card.name, { dc, verbs: defVerbsOf(def, mana), land });
  }
  const unhandled: UnhandledRow[] = [], needsOpponents: UnhandledRow[] = [];
  for (const [name, { dc, verbs, land }] of verbsOf) {
    const census = reads.get(name);
    if (!census) continue;
    const r = rowsOf(dc, census, verbs, land);
    unhandled.push(...r.unhandled); needsOpponents.push(...r.needsOpponents);
  }
  return { unhandled: unhandled.sort(byCardThenClause), needsOpponents: needsOpponents.sort(byCardThenClause) };
}
