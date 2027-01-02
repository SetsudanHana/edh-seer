/** THE `unhandled` AND `needsOpponents` RESULT FIELDS (unit E5c; unit E5c-2 moved their source to the card form; spec 2.4 "Unread, unhandled, needs opponents"; owner rulings 2026-12-16).
 *
 *  A clause the tagger read but the engine does not run yet STAYS NAMED AND DOES NOTHING; the result lists it, one row per printed ability (a clause, CR 113.3), not per sentence. THE VERDICT IS COMPUTED HERE, from the card's own `CardTags.units`
 *  (they ship in the shards, so the build and the browser's Worker compute the identical list from the same DeckCards; E5c-2): a clause is HANDLED only if its unit is `read.complete` (the READING gap, `Unit.read.unread`, derive's) AND the engine has
 *  a handler for every step and trigger (the ENGINE gap, `unit-gaps.ts`'s `engineReasons`, then the kept paths' verbs, `keptVerbsOf`). Otherwise it is one row, `reason` the first reading reason, else the first engine reason (`unit-gaps.ts`, order). A clause the engine can run and the pilot always declines is a row too, `declined: ...` (`joinUnhandled`).
 *  `sentence` and `sentenceCount` come from `segment()` over the card's printed text (`dc.card`); the sim reads `dc.tags.units` of the FULL tags (never a matcher view: several views keep the whole `units` beside a filtered `abilities`, so step attributions point at the wrong abilities).
 *
 *  A LAND'S OWN ENTERS-TAPPED CLAUSE is E4a's and handled whatever its unit says (`e4aClause`; CF1 flags it `unit: no step`, `self: unplaced`, `derive: unclaimed`): see `rowsOf`.
 *  NEEDS OPPONENTS: a handled clause (no gap at all) whose trigger waits for an opponent's action (`Unit.trigger.actor` is `each-opponent`). The seat is the gap, not the reading.
 *
 *  THE JOIN is BY CLAUSE ID for every clause the clause engine runs, and for every clause it does not run (a row with its own reason): see `rowsOf`'s `plan`. Only the KEPT non-clause paths (mana, a fetchland, `keptVerbsOf`) still join per card and verb: the CEILING at the kept check below. */
import type { DeckCard } from "../../types.js";
import { LOYALTY_ALONE } from "./harmless.js";
import { segment } from "@edh-seer/tagger/segment";
import type { Unit } from "@edh-seer/tagger/schema";
import { classOfUnit, e4aClause, engineReasons, pureEntersTapped, sentenceCount, stepsOf, unitVerbs, unpaidUnit, type Verdict } from "./unit-gaps.js";
import { countsAsLand } from "../../typeline.js";
import { elsewhere, type ClauseDef } from "./clauses.js";
import { engineUnits } from "./extra-cost.js";
import { fetchOf, type CardDef } from "./compile.js";
import { NO_UNIT, planCard, type ClausePlan } from "./clause-plan.js";
import type { Deaths } from "./half-card.js";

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

/** Does a LAND's compiled mana ability make mana? (`output` is `{amount: 0}` for an unread land with no basic land type; a gate, a speed line, a tron or scaling estimate also count.) Only for a land: a NONLAND's ability is `manaOutput`'s
 *  default `{amount: 1}`, whatever the card does (Kodama's Reach, Wayfarer's Bauble, Waste Not all carry it), and says nothing about whether the engine taps it. */
export function defMakesMana(def: CardDef): boolean {
  return def.manaAbilities.some((m) => { const o = m.output; return o.amount > 0 || o.gated !== undefined || o.speed !== undefined || o.tron !== undefined || o.estimated !== undefined || o.needsLands !== undefined; });
}

/** THE VERBS THE KEPT NON-CLAUSE PATHS RUN FOR A CARD (E5b T4): the clause engine owns draw, search and put. Only these stay on today's code, because E5b does not replace them:
 *   - add-mana (E2 owns the pool): `mana` (a land that taps, an accelerant), `triggeredMana` (a tap bonus), `statics` (a fixer), a landfall trigger and a ritual's `onResolve` add-mana;
 *   - search, put, shuffle of a FETCHLAND's activation (`land.ts`'s `activateFetch`): `activated` `search-put`. A nonland fetch's search runs as a clause or not at all.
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

/** A FETCHLAND'S OWN UNTAP SENTENCE (Fabled Passage), the whole sentence and nothing else, with its count. */
const FETCH_UNTAP_SENTENCE = /(?<=^|\. )(?:then )?if you control (four|five|six) or more lands, untap that land\.(?= |$)/i;
const LANDS: Readonly<Record<string, number>> = { four: 4, five: 5, six: 6 };
const CONDITION = /\b(?:if|as long as|unless|when|whenever)\b/i;
/** THE UNIT WITHOUT THE UNTAP THE LAND PATH PLAYS. `activateFetch` untaps the found land when `untapsAt` OTHER lands are down, so the printed count is one more (the found land is a land we control too). That sentence is run although the reader leaves its "if" unread; its step and its reason are taken out, and the rest of the clause is judged as any fetchland's.
 *  The unit is itself, so its reason stays, when the def holds no untap, the printed count is not the def's, the text states another condition, the unit has another untap, or the reader names any other gap. `untapsAt` alone is not enough: the def has it from the words "untap that land", which Elven Passage prints for an Elf. */
function withoutLandUntap(u: Unit, text: string, untapsAt: number | undefined): Unit {
  if (untapsAt === undefined || u.kind !== "activated" || u.read.unread.length !== 1 || u.read.unread[0] !== "cond: if") return u;
  const m = FETCH_UNTAP_SENTENCE.exec(text);
  if (m === null || LANDS[m[1]!.toLowerCase()] !== untapsAt + 1 || CONDITION.test(text.replace(m[0], ""))) return u;
  const steps = u.steps.filter((s) => s.op !== "untap");
  return steps.length === u.steps.length - 1 ? { ...u, steps, read: { complete: true, unread: [] } } : u;
}

/** A LAND SACRIFICED AS IT ENTERS, WHICH THEN FINDS ANOTHER (Riveteers Overlook): the whole of both clauses. The land path plays them (`activateFetch`) though the reader leaves the "when you do" unread. The 1 life is not gained, as no fetchland's life is moved. */
const ENTERS_FETCH = [/^When this land enters, sacrifice it\.$/, /^When you do, search your library for a basic [A-Za-z, ]+ card, put it onto the battlefield tapped, then shuffle(?: and you gain 1 life)?\.$/] as const;
/** The clauses of `segs` that are those two. */
const entersFetch = (segs: readonly { id: number; text: string }[]): readonly number[] => { const at = segs.findIndex((g, i) => ENTERS_FETCH[0].test(g.text) && ENTERS_FETCH[1].test(segs[i + 1]?.text ?? "")); return at < 0 ? [] : [segs[at]!.id, segs[at + 1]!.id]; };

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

/** One card's rows, from its `CardTags.units`. `defVerbs` are the verbs the kept paths run for the card (`keptVerbsOf`, every copy; one name), `landTemplate` the template of its compiled enters-tapped replacement (none when `landsUntapped` drops it).
 *  For each rules clause of `segment()` over the printed text, in clause order: its unit (the clause's id) is HANDLED when `read.complete`, no engine reason (`engineReasons`), and the clause engine runs it or a kept path does (`defVerbs`).
 *  A LAND's enters-tapped clause is exempt (`e4aClause`): E4a compiles the tapped replacement from the printed text with `classifyLand`, so the clause is handled when the def exists and the classifier read it (`landTemplate` is not `unclassified`), whatever the unit's reading says of it.
 *  The choice (against overriding CF1's reasons for that shape in derive) keeps the exemption where the engine's own path is, and leaves a land clause with another effect on the normal path (`pureEntersTapped`).
 *  `commander`: does the deck have one? `untapsAt` is the compiled fetch's (`SearchPutEffect`): the sentence it came from is the land path's (`withoutLandUntap`).
 *  A mode clause with no unit of its own is its header's (`Unit.modes`). A rules clause with no unit, and a card with tags but no `units` at all, are rows (`unit: no unit`, `unit: no card form`): never a silent handled.
 *  The card-level unit (clause 0) is no printed clause: each `derive:` reason it holds (`unknownTriggers`, `unclaimed` naming no rules clause) is ONE card-level row (clause -1, empty sentence, class unknown). */
export function rowsOf(dc: DeckCard, defVerbs: ReadonlySet<string>, landTemplate: string | undefined, plan: ClausePlan, declined?: ReadonlyMap<number, string>, untapsAt?: number, commander = true, hand?: ClauseDef): { unhandled: UnhandledRow[]; needsOpponents: UnhandledRow[] } {
  const unhandled: UnhandledRow[] = [], needsOpponents: UnhandledRow[] = [];
  const tags = dc.tags;
  if (tags === null) return { unhandled, needsOpponents };
  const name = dc.card.name;
  const typeLine = dc.card.typeLine ?? "";
  const isLand = /\bLand\b/.test(typeLine);
  const segs = segment(dc.card.oracleText ?? "", [...(dc.card.keywords ?? [])], typeLine);
  const units = engineUnits(dc);
  // EXTRA COSTS: a card that is never cast makes no mana either, unless it is played as the land on its back.
  const keptVerbs: ReadonlySet<string> = plan.cost?.waits === undefined || countsAsLand(dc.card) ? defVerbs : NO_VERBS;
  const abilities = (tags.abilities ?? []) as readonly { clause?: number; claimsNothing?: string }[];
  // Read with another clause, and said there: no row, unless the card does not run.
  const cracked = isLand && defVerbs.has("search") ? entersFetch(segs) : [];
  const told = plan.run.length === 0 ? () => false : elsewhere(segs, units);
  for (const seg of segs) {
    if (!RULES_KINDS.has(seg.kind) || told(seg)) continue;
    const sentence = seg.text, count = sentenceCount(sentence);
    const row = (reason: string, cls: Verdict): UnhandledRow => ({ card: name, clause: seg.id, sentence, sentenceCount: count, reason, class: cls });
    const u = units.find((x) => x.clause === seg.id);
    if (u === undefined) {
      if (seg.kind === "mode") continue; // the header's unit holds its modes
      unhandled.push(row(plan.skipped?.get(seg.id) ?? (tags.units === undefined ? NO_CARD_FORM : NO_UNIT), "unknown"));
      continue;
    }
    // Used from the hand (`handUseOf`): only what it leaves out of itself has a row.
    if (hand?.clause === seg.id) { for (const x of hand.leftOut ?? []) unhandled.push(row(x.reason, classOfUnit(unpaidUnit(u), sentence, seg.abilityType, 0))); continue; }
    const riders = abilities.filter((a) => a.clause === seg.id && (a.claimsNothing === "mana-rider" || a.claimsNothing === "self-loss")).length;
    const cls = classOfUnit(unpaidUnit(u), sentence, seg.abilityType, riders);
    if (landTemplate !== undefined && landTemplate !== "unclassified" && e4aClause(isLand, seg.abilityType, sentence)) continue; // E4a runs it
    if (cracked.includes(seg.id)) continue;
    const asRun = withoutLandUntap(u, sentence, untapsAt);
    const reading = asRun.read.complete ? undefined : (asRun.read.unread[0] ?? "unit: unread");
    const engine = engineReasons(asRun, sentence)[0];
    // BY CLAUSE ID (E5b T4). HANDLED iff the clause engine runs THIS clause in this call (its card is whole and the clause compiled to a run def), or one of the kept non-clause paths does (`defVerbs` is `keptVerbsOf`: mana, E4a, a fetchland).
    // Otherwise one row: the reading reason, else the plan's (`unrunnable`, the compile skip, `whole-card: <first refusing clause>`).
    // One the pilot never uses is in the plan and does nothing: its row says why (`declined`, by clause).
    if (plan.ran.has(seg.id)) {
      // What of it is not run (`ClauseDef.leftOut`): a mode that is never taken, on the clause that prints it, or what the clause does beside its number, on itself.
      for (const x of plan.run.find((d) => d.clause === seg.id)?.leftOut ?? []) { const mode = segs.find((g) => g.id === x.clause)!; unhandled.push({ card: name, clause: x.clause, sentence: mode.text, sentenceCount: sentenceCount(mode.text), reason: x.reason, class: cls }); }
      // The second mode of a "choose both" that asks for a commander of ours (`ClauseDef.both`), in a deck with none.
      if (!commander && plan.run.find((d) => d.clause === seg.id)?.both === true) { const mode = segs.filter((g) => g.kind === "mode" && g.parentId === seg.id).at(-1)!; unhandled.push({ card: name, clause: mode.id, sentence: mode.text, sentenceCount: sentenceCount(mode.text), reason: NO_COMMANDER, class: cls }); }
      // A mode of it this deck has no use for (`ClauseDef.creature`).
      for (const mode of segs) { const no = mode.kind === "mode" && mode.parentId === seg.id ? declined?.get(mode.id) : undefined; if (no !== undefined) unhandled.push({ card: name, clause: mode.id, sentence: mode.text, sentenceCount: sentenceCount(mode.text), reason: no, class: cls }); }
      const why = declined?.get(seg.id); if (why !== undefined) unhandled.push(row(why, cls)); continue; }
    // EXTRA COSTS: the cost of a card that is never cast says why it waits (`withCost`), whatever else its clause leaves unread.
    if (plan.cost?.waits !== undefined && plan.cost.clause === seg.id) { unhandled.push(row(plan.reasons.get(seg.id)!, cls)); continue; }
    // R3 (E5b-F3): an opponent's trigger header is a needs-opponents row whatever else it leaves unread (it never fires in a goldfish), so it is asked before the reading.
    if (plan.opponents.has(seg.id)) { needsOpponents.push(row(`needs opponents: ${[...new Set(u.trigger?.events ?? [])].join(", ")}`, cls)); continue; }
    // HALF CARDS: a clause left out of a card that runs its others says so, whatever it leaves unread.
    const left = plan.alone?.some((x) => x.clause === seg.id) === true ? LOYALTY_ALONE : plan.skipped?.get(seg.id);
    if (reading !== undefined) { unhandled.push(row(left ?? reading, cls)); continue; }
    // CEILING: the kept paths join per CARD and VERB, not per clause (`keptVerbsOf` is one set per card): a clause of a card with two clauses on the same kept verb (two add-mana lines, a land's two taps) is handled when the card's mana path runs any add-mana, whichever line the engine taps. Measured 2026-12-18 over the 277 decks (7,762 distinct tagged cards): 864 (card, clause) rows are handled by a kept path, 192 of them share a verb with another clause of their card.
    // CEILING: a `reveal` step is no verb the engine must run: it is a bare event with no consumer fired (the CEILING at `CLAUSE_OPS`), so the kept join skips it. Measured 2026-12-17 over the 277 decks: 13 complete units carry one.
    const kept = unitVerbs(asRun, sentence).filter((v) => v !== "reveal");
    if (engine === undefined && stepsOf(asRun).length > 0 && kept.length > 0 && kept.every((v) => keptVerbs.has(v))) {
      if (u.kind === "triggered" && u.trigger?.actor === "each-opponent") needsOpponents.push(row(`needs opponents: ${[...new Set(u.trigger.events)].join(", ")}`, cls));
      continue;
    }
    unhandled.push(row(plan.reasons.get(seg.id) ?? engine ?? NOT_COMPILED, cls));
    continue;
  }
  const cardRow = (reason: string): UnhandledRow => ({ card: name, clause: -1, sentence: "", sentenceCount: 0, reason, class: "unknown" });
  for (const u of units) if (u.clause === 0) for (const r of u.read.unread) if (r === "derive: unknownTriggers" || r === "derive: unclaimed") { if (r === "derive: unknownTriggers" && plan.unknownTriggersExplained === true) continue; unhandled.push(cardRow(r)); }
  return { unhandled, needsOpponents };
}

/** Why the second mode of Jeska's Will does not run in a deck without a commander. */
export const NO_COMMANDER = "declined: the deck has no commander to choose both modes with";
const NO_VERBS: ReadonlySet<string> = new Set();
/** Code-unit order (never a locale compare), then the clause index. */
const byCardThenClause = (a: UnhandledRow, b: UnhandledRow): number => (a.card < b.card ? -1 : a.card > b.card ? 1 : a.clause - b.clause);

/** THE JOIN, once per run. `cards` are the deck's and the priced commanders' cards, each with its compiled def. A card without tags is UNREAD (its own list) and is skipped.
 *  `declined`: by card name, the activated clauses of its plan the pilot never uses and why, as the pilot itself decided (`legacy.ts` `plan`; Mind Stone's draw gives up a mana source). Any other activation in the plan is handled, whether or not a game comes to use it.
 *  `deaths`: the half-card facts the engine planned with (`legacy.ts`), so the list and the game cannot disagree.
 *  The defs of copies of one name are one set of verbs (their defs are equal but for the deck's slots). */
export function joinUnhandled(cards: readonly { dc: DeckCard; def: CardDef; /** Does the engine make mana from this card in this call (`legacy.ts` `makesMana`)? */ mana: boolean; /** A priced commander (its spell clauses do not apply). */ commander?: boolean; /** The ability the pilot uses from the hand (`handUseOf`). */ hand?: ClauseDef }[], declined: ReadonlyMap<string, ReadonlyMap<number, string>> | undefined, deaths: Deaths): UnhandledFields {
  const verbsOf = new Map<string, { dc: DeckCard; verbs: Set<string>; land?: string; untapsAt?: number; commander: boolean; hand?: ClauseDef }>();
  for (const { dc, def, mana, commander, hand } of cards) {
    if (dc.tags === null) continue;
    const e = verbsOf.get(dc.card.name);
    const land = def.replacements.find((r) => r.kind === "enters-tapped")?.cond.template;
    const verbs = keptVerbsOf(def, mana), untapsAt = fetchOf(def)?.effect.untapsAt;
    if (e) { for (const x of verbs) e.verbs.add(x); e.land ??= land; e.untapsAt ??= untapsAt; e.commander &&= commander === true; e.hand ??= hand; }
    else verbsOf.set(dc.card.name, { dc, verbs, land, untapsAt, commander: commander === true, hand });
  }
  const unhandled: UnhandledRow[] = [], needsOpponents: UnhandledRow[] = [], boss = cards.some((c) => c.commander === true);
  for (const { dc, verbs, land, untapsAt, commander, hand } of verbsOf.values()) {
    const r = rowsOf(dc, verbs, land, planCard(dc, commander, land, deaths), declined?.get(dc.card.name), untapsAt, boss, hand);
    unhandled.push(...r.unhandled); needsOpponents.push(...r.needsOpponents);
  }
  return { unhandled: unhandled.sort(byCardThenClause), needsOpponents: needsOpponents.sort(byCardThenClause) };
}
