/** THE CLAUSE PLAN OF A CARD (spec 2.4 "Unread, unhandled, needs opponents", 2.9; E5b T4, #1993): which of a card's clauses the clause engine runs, and why each other clause is not. ONE function, read by both the engine (`legacy.ts`
 *  subscribes and resolves exactly `run`) and the report (`unhandled.ts`'s flag-on join), so the list of what is not run and the game cannot disagree. Pure and browser-safe: it reads the card's own `CardTags.units` (the DeckCard), never Mongo.
 *
 *  A CARD IS RUN WHOLE OR NOT AT ALL (T2), but for a half card (below): a sibling clause that is not run (it did not read completely, holds an op the executor does not run, is a static or an activation the engine cannot pay) may be the drawback or the limit of the clause that is (Song of Creation's discard, Moderation's cast limit),
 *  and the old extractors that kept such a card going are off under the flag, so a card that is not whole runs NOTHING through the clause engine. A mana line (`class: "mana"`) is no sibling: the mana path runs it whatever else the card does.
 *
 *  HALF CARDS (owner ruling 2026-12-22; `half-card.ts`): a card that is not whole runs the clauses that would run alone when EVERY other clause is proven to be one that may be left out (an activated ability, a trigger that cannot fire yet, something that only helps us or only hits opponents; or one of the harmless parts listed in `harmless.ts`). Those clauses are `skipped`, each a row of the report with that reason.
 *
 *  THE REASON a clause is not run, in order (the report's `reason`, after the reading reason `unhandled.ts` puts first): (1) `unrunnable(def)`, a compiled clause the executor cannot run; (2) the compile's skip reason; (3) `whole-card: <first refusing clause's reason>`, for a clause that
 *  would run alone and is refused only because a sibling is not run.
 *
 *  TWO CLAUSES THAT DO NOT REFUSE THE CARD (owner rulings 2026-12-18, E5b-F3 R1, R3). R1: a sibling unit that is only a CONTINUOUS MODIFICATION (every step a grant of an ability, a +N/+N or a "can't"; `inertUnit`) has no goldfish effect, so it is skipped and the card runs its other units
 *  ("Target creature gains haste until end of turn. Draw a card."). A granted MANA ability is excluded: it would change the mana the sim measures. R3: a trigger whose header waits for an opponent's permanent or action ("Whenever one or more creatures an opponent controls attack you") never fires in a goldfish: it
 *  is a `needsOpponents` clause (`plan.opponents`), no refusal. R2 (a spell that needs an opponent's target) is NOT a ruling: those cards stay refused (CR 601.2c, 115.1).
 *
 *  A COMMANDER (#1985, CR 903.6: it starts in the command zone and is cast from there, or from the hand when it is an accelerant) is a PERMANENT card: its triggered clauses subscribe as it enters and go as it leaves. A spell clause of a commander never applies (a permanent has none): a commander
 *  that holds a compiled `spell` clause is refused whole (reason `kind: spell (a commander is a permanent)`), so nothing is half run. */
import { segment, type Clause } from "@edh-seer/tagger/segment";
import type { Unit } from "@edh-seer/tagger/schema";
import type { DeckCard } from "../../types.js";
import { ADVENTURE_FACE, compileClausesDetailed, type ClauseDef } from "./clauses.js";
import { landsPutBy, unrunnable } from "./clause-exec.js";
import { counterCostOf, e4aClause } from "./unit-gaps.js";
import { engineUnits, landCost, type SpellCost } from "./extra-cost.js";
import { isFetchSource } from "../../mana-lines.js";
import { countsAsLand } from "../../typeline.js";
import { harmless, LOYALTY_ALONE, loyaltyAlone, type LoyaltyAlone } from "./harmless.js";
import { SKIPPED_DEATH, plainWords, sacrificesOf, skipReason, type Deaths, TOKENS_ONLY } from "./half-card.js";

export const WHOLE_CARD = "whole-card: ";
export const OPPONENT_ACTOR = "trigger: actor each-opponent";
/** A rules segment with no unit of its own (`unhandled.ts` NO_UNIT): the card form does not say what it does, so it may be the limit or the drawback of a clause that is read. */
export const NO_UNIT = "unit: no unit";
/** A fetchland's read-complete activation: the land path cracks the land (`compile.ts` `FetchActivation`), so it registers no clause activation beside that. */
export const FETCHLAND_KEPT = "kind: activated (a fetchland)";
/** Such a commander would be cast with the plain spells, and its trigger would take the hand they are cast from. */
export const COMMANDER_WHEEL = "wheel: a commander that throws the hand away as it enters";
export const COMMANDER_SPELL = "kind: spell (a commander is a permanent)";

/** R1: the ops of a continuous modification that moves nothing a goldfish measures: what a unit made only of these does is give a creature an ability, a stat change or a restriction. */
const INERT_VERBS: ReadonlySet<string> = new Set(["grant-ability", "modify-pt", "cant"]);
/** R1: the reading gaps such a unit may carry, all of them about the modification itself (its duration, its count, its condition, its unplaced "this"). Any other reason (an unclaimed action, an unread trigger, another seat) keeps the unit a refusal. */
const INERT_UNREAD: ReadonlySet<string> = new Set(["op: grant-ability", "op: modify-pt", "op: cant", "later: duration", "later: counted amount", "self: unplaced", "bundle: duplicate step", "cond: if", "kind: granted"]);
/** R1: a unit whose text adds mana ("Enchanted land has \"{T}: Add one mana of any color.\"") grants a MANA ability: it would change what the sim measures, so it is never inert. Wide on purpose: a refusal is the safe side. */
const MANA_TEXT = /\badd\b[^.]{0,60}\bmana\b|\badd \{|\{T\}\s*:\s*add\b/i;
/** R1: a grant of a basic land type carries that type's intrinsic mana ability (CR 305.6: "all basic land types", "is a Forest in addition to its other land types", "the basic land type of your choice"), so it is a granted mana ability too. Wide on purpose. */
const LAND_TYPE_TEXT = /\bland types?\b|\b(?:is|are|becomes?|become) (?:an? |the )?(?:Plains|Islands?|Swamps?|Mountains?|Forests?)\b/i;
/** R1: a grant that has a goldfish effect of its own: no maximum hand size (the sim discards to seven at the cleanup, CR 514.1), a change of costs, a casting keyword (miracle, flashback, cascade, convoke), a "can't" on drawing, casting, playing, searching or untapping. */
const EFFECT_TEXT = /\bmaximum hand size\b|\bcosts?\b|\bmiracle\b|\bflashback\b|\bcascade\b|\bconvoke\b|\bdelve\b|\bemerge\b|\bimprovise\b|\baffinity\b|\bencore\b|\bcan(?:'|’)t (?:draw|cast|play|search|untap|activate)\b/i;
// CEILING: a unit made only of grants of an ability, +N/+N and "can't" is read as having NO goldfish effect and is skipped (owner ruling 2026-12-18, R1): the sim has no combat, no opponent and no targeting, so a granted keyword or a stat change moves nothing it measures. A grant that changes what the card IS or does outside that (an animate, a damage, a cost change, a granted mana ability) is not inert. Measured 2026-12-19 over the 277 decks, after the review fix that refuses land-type, hand-size, cost and casting-keyword grants: 14 cards / 29 slots leave the lost set, 7 more cards newly run a clause (Might of the Meek, Nighthaze, Carrion Grub, Splinterfright, Baxter, The Flesh Is Weak, Voice of the Blessed).
/** R1: is this unit, by its ops alone, a continuous modification with no goldfish effect? */
export function inertUnit(u: Unit, text: string): boolean {
  if (u.steps.length === 0 || u.modes !== undefined) return false;
  // A limit on a modification that is never made limits nothing, so it does not count against the unit (Mindful Biomancer's once-a-turn pump: the card's enters trigger runs).
  if (!u.read.unread.every((r) => INERT_UNREAD.has(r))) return false;
  if (!u.steps.every((st) => st.op === "other" && st.verb !== undefined && INERT_VERBS.has(st.verb))) return false;
  return !MANA_TEXT.test(text) && !LAND_TYPE_TEXT.test(text) && !EFFECT_TEXT.test(text);
}
/** R3: a trigger header that waits for an opponent: its subject is an opponent ("Whenever an opponent ...") or a permanent an opponent controls ("Whenever one or more creatures an opponent controls attack you"). The header is the clause up to its first comma; "deals damage to an opponent" is not one (that actor is you). */
const OPPONENT_HEADER = /^(?:when|whenever)\s+(?:an opponent\b|[^,]*?\ban opponent controls\b)/i;
/** "one or more" is no alternative; any other " or " before the opponent phrase is ("enters or becomes the target of a spell or ability an opponent controls": the first event is the card's own and does fire). */
export const opponentHeader = (text: string): boolean => { const h = text.replace(/^[^—]{1,30}—\s*/, "").trim(); return OPPONENT_HEADER.test(h) && !/\bor\b/i.test(/^[^,]*?(?=\ban opponent\b)/i.exec(h.replace(/\bone or more\b/gi, "oneormore"))?.[0] ?? ""); };

export interface ClausePlan {
  /** The compiled clauses the engine runs for this card: all of them or none (a commander's: its triggered clauses). */
  run: ClauseDef[];
  /** The ids (`Unit.clause`) of `run`. */
  ran: ReadonlySet<number>;
  /** The reason of each clause the plan does not run and the mana path does not own: `unrunnable`, then the compile skip, then `whole-card:`. The report puts the unit's own reading reason before all of them. */
  reasons: ReadonlyMap<number, string>;
  /** Clauses whose first gap is that the trigger waits for an opponent (`trigger: actor each-opponent`): the report's `needsOpponents`, not a gap. */
  opponents: ReadonlySet<number>;
  /** The refusal that made the card not whole, or undefined when it is whole or has nothing to run. */
  refusal: string | undefined;
  /** R3: the card-level `derive: unknownTriggers` row is the opponent-header clause's own (every unknown trigger the card lists is one of them), so it is no refusal and the report does not list it. */
  unknownTriggersExplained?: true;
  /** HALF CARDS: the clauses left out of a card that runs its others, and the class that was proven of each: the report's reason. Absent on a card that runs whole or not at all. */
  skipped?: ReadonlyMap<number, string>;
  /** HALF CARDS: the skipped clauses that wait for a death nothing in the deck can cause (`legacy.ts` refuses to go on if one happens). `own`: the clause watches the card itself; otherwise any creature of ours. */
  deathSkips?: readonly { clause: number; own: boolean }[];
  /** EXTRA COSTS (`extra-cost.ts`): the card's mandatory additional cost; with `waits` the card is never cast, and that is why. */
  cost?: SpellCost;
  /** THE COUNTERS IT ENTERS WITH, by kind (CR 122.6, CR 306.5b), of the kinds a clause in `run` pays with, and of no other. */
  enters?: Readonly<Record<string, number>>;
  /** ITS ABILITIES THAT ADD LOYALTY AND ARE USED FOR THAT ALONE (`loyaltyAlone`), where one that runs costs loyalty. Their effect is in `reasons`. */
  alone?: readonly LoyaltyAlone[];
}

/** Why an ability paid with counters is never used: too few of the kind are proven to arrive. What another card would put there is not looked for.
 *  CEILING: so a card whose counters come from another card alone (a proliferate needs one to begin with) keeps its other clauses and never pays. */
export const noCounters = (kind: string): string => (kind === "loyalty" ? "loyalty: it never has that much" : `counters: nothing of the card that runs puts enough ${kind} counters on it`);
const NUMBERS = ["a", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve"];
const ENTERS_WITH = /^(?:~|this [a-z]+) enters with (an?|[a-z]+|\d+) (\S+) counters? on (?:it|him|her|them)\.?$/;
/** The counters of `kinds` the card enters with, each with the clause that says so (0: the printed loyalty): only by a sentence that says nothing else, a number and a kind.
 *  CEILING: a number that is counted or paid ("a number of", "X"), and one more on each planeswalker from another card, are not read: such a card has fewer counters here than it would. */
function entersWith(card: DeckCard["card"], segs: readonly Clause[], kinds: ReadonlySet<string>): Map<string, { n: number; clause: number }> {
  const out = new Map<string, { n: number; clause: number }>();
  if (kinds.size === 0) return out;
  const printed = card.loyalty ?? card.faces?.[0]?.loyalty;
  if (kinds.has("loyalty") && /\bPlaneswalker\b/.test((card.typeLine ?? "").split("//")[0]!) && printed !== undefined && /^[1-9]\d*$/.test(printed)) out.set("loyalty", { n: Number(printed), clause: 0 });
  for (const g of segs) {
    const m = g.kind !== "ability" || (g.face ?? 0) !== 0 ? null : ENTERS_WITH.exec(plainWords(card.name, g.text));
    if (m === null || !kinds.has(m[2]!) || m[2] === "loyalty") continue;
    const word = m[1] === "an" ? 1 : NUMBERS.indexOf(m[1]!), n = /^\d+$/.test(m[1]!) ? Number(m[1]) : word < 1 ? (word === 0 ? 1 : 0) : word;
    if (n > 0 && !out.has(m[2]!)) out.set(m[2]!, { n, clause: g.id });
  }
  return out;
}

/** A clause printed below a station symbol ("7+ | Flying" and every line under it) is part of that symbol's static ability (CR 722.2): the permanent has it only with that many charge counters (CR 722.2a), and we never station.
 *  CEILING: we never station, where a player with idle creatures would, so a card with a low symbol (Uthros Research Craft's 3+, Hearthhull, the Worldseed's 2+) looks weaker than it is. */
export const STATION_SYMBOL = "station: only with its charge counters, and we never station";
const SYMBOL_LINE = /^\d+\+ \|/;
const CAST_COPY: ReadonlySet<string> = new Set(["storm", "conspire", "gravestorm"]);
/** The keywords whose cost comes due at our own upkeep: cumulative upkeep (CR 702.24a), echo (CR 702.30a), fading (CR 702.32a), vanishing (CR 702.63a). */
export const UPKEEP_KEYWORDS: ReadonlySet<string> = new Set(["cumulative upkeep", "echo", "fading", "vanishing"]);
const RULES_SEGMENTS: ReadonlySet<string> = new Set(["ability", "mode", "modal", "chapter", "granted", "level"]);
const UNKNOWN_TRIGGERS = "derive: unknownTriggers";
/** The reasons of a clause that holds a trigger derive does not know. */
const UNKNOWN_HEADER: ReadonlySet<string> = new Set(["cond: trigger", "derive: refused-trigger", "kind: chapter"]);
const NO_PLAN: ClausePlan = { run: [], ran: new Set(), reasons: new Map(), opponents: new Set(), refusal: undefined };

/** The plan of one card. `commander`: the card is a priced commander (its spell clauses do not apply). `landTemplate`: the template of the card's compiled enters-tapped replacement (E4a), or undefined when it has none: a land's OWN enters-tapped clause is E4a's, run by the land path
 *  whatever its unit says (CF1 reads it `unit: no step`), so it is no sibling that refuses the card (`unhandled.ts` handles it the same way). A card with no tags or no units has none.
 *  `deaths`: what of ours can die in this deck (`deathsOf`), which the proof of a half card rests on.
 *  A spell's additional cost the form reads is its cost (`ClausePlan.cost`), no clause that refuses the card.
 *  An activated clause the engine can pay, limit and run is in the plan like any other clause (`ClauseDef.activation`, #1993). What the pilot then uses is its own choice, not the plan's. */
export function planCard(dc: DeckCard, commander: boolean, landTemplate: string | undefined, deaths: Deaths): ClausePlan {
  const pl = planOf(dc, commander, landTemplate, deaths);
  return pl.cost === undefined ? pl : withCost(dc, pl, pl.cost, commander);
}
/** THE PLAN OF A CARD WITH A MANDATORY ADDITIONAL COST. Cast only if the cost can be paid and either some clause of the card runs or it is a permanent; otherwise it waits in the hand (`waits`), so none of its clauses is run, a mana line neither, and each is a row. A card that is cast has its cost paid: that clause is run. A ritual and a commander are cast by the plain step, which weighs mana alone and pays no other cost, so they wait. */
function withCost(dc: DeckCard, pl: ClausePlan, cost: SpellCost, commander: boolean): ClausePlan {
  const ritual = SPELL_FACE.test(dc.card.typeLine ?? "") && !countsAsLand(dc.card) && [...pl.reasons.values()].includes(MANA_LINE);
  const waits = cost.waits ?? (commander ? COSTED_COMMANDER : ritual ? COSTED_RITUAL : pl.run.length === 0 && SPELL_FACE.test(dc.card.typeLine ?? "") ? pl.refusal ?? ONLY_ITS_COST : cost.extra !== undefined && landCost(cost.extra) && pl.run.reduce((n, d) => n + (d.kind === "spell" ? landsPutBy(d.steps) : 0), 0) < cost.extra.sacrifice!.n ? DECLINED_LAND : undefined);
  if (waits === undefined) return { ...pl, ran: new Set([...pl.ran, cost.clause]) };
  const reasons = new Map(pl.reasons);
  // A card with a land on its back is played as that land (`countsAsLand`), whose mana runs whatever the spell waits for.
  if (!countsAsLand(dc.card)) for (const [c, r] of reasons) if (r === MANA_LINE) reasons.set(c, `${WHOLE_CARD}${waits}`);
  reasons.set(cost.clause, cost.waits ?? `${WHOLE_CARD}${waits}`);
  for (const d of pl.run) reasons.set(d.clause, `${WHOLE_CARD}${waits}`);
  return { ...pl, run: [], ran: new Set(), reasons, cost: { ...cost, waits } };
}
const MANA_LINE = "mana: mana line";
/** An instant or a sorcery by its front face. */
const SPELL_FACE = /^[^/]*\b(?:Instant|Sorcery)\b/;
const COSTED_RITUAL = "cost: a ritual that costs more than mana is not cast", COSTED_COMMANDER = "cost: a commander that costs more than mana is not cast";
/** The pilot gives up a land only for at least as many (owner ruling 2026-12-23, item 1). */
const DECLINED_LAND = "declined: gives up a land and brings back fewer";
const ONLY_ITS_COST = "cost: nothing of the spell is run but its cost";
function planOf(dc: DeckCard, commander: boolean, landTemplate: string | undefined, deaths: Deaths): ClausePlan {
  const tags = dc.tags;
  if (tags === null || tags.units === undefined) return NO_PLAN;
  const units = engineUnits(dc);
  const det = compileClausesDetailed(dc);
  const reading = (clause: number): string | undefined => { const u = units.find((x) => x.clause === clause); return u === undefined || u.read.complete ? undefined : (u.read.unread[0] ?? "unit: unread"); };
  /** Per clause: the reason it cannot run on its own (the reading reason first, as the report orders it). A mana line has none: the mana path owns it. */
  const own = new Map<number, string>();
  const opponents = new Set<number>();
  /** The compile skip reason of a mana line: no refusal (the mana path owns it), but the report's reason when the mana path does not run it either. */
  const manaSkip = new Map<number, string>();
  const isLand = /\bLand\b/.test(dc.card.typeLine ?? "");
  const segs = segment(dc.card.oracleText ?? "", [...(dc.card.keywords ?? [])], dc.card.typeLine ?? "");
  const e4a = landTemplate === undefined || landTemplate === "unclassified" ? undefined : segs.filter((g) => e4aClause(isLand, g.abilityType, g.text)).map((g) => g.id);
  /** R1: the clauses that are inert modifications (never refuse the card). R3: the opponent-header clauses the reading does not own (`opponentHeaderOnly`: unread, so the card-level unknownTriggers row may be theirs). */
  const inert = new Set<number>();
  const opponentHeaderOnly = new Set<number>();
  // The lands `compile.ts` makes a `FetchActivation` for (`CardDef.activated`): the same two questions.
  const fetchland = countsAsLand(dc.card) && isFetchSource(dc);
  for (const s of det.skipped) {
    if (s.class === "mana") { manaSkip.set(s.clause, s.reason); continue; }
    if (e4a !== undefined && e4a.includes(s.clause)) continue;
    const r = reading(s.clause);
    const u = units.find((x) => x.clause === s.clause), text = segs.find((g) => g.id === s.clause)?.text ?? "";
    if (r === undefined && s.reason === OPPONENT_ACTOR) { opponents.add(s.clause); own.set(s.clause, OPPONENT_ACTOR); continue; }
    if (u !== undefined && u.kind === "triggered" && !(u.trigger?.actor === "you" && u.trigger.self === true) && opponentHeader(text)) { opponents.add(s.clause); if (r !== undefined) opponentHeaderOnly.add(s.clause); own.set(s.clause, OPPONENT_ACTOR); continue; }
    own.set(s.clause, r ?? (fetchland && u?.kind === "activated" ? FETCHLAND_KEPT : s.reason));
    if (s.reason === ADVENTURE_FACE) inert.add(s.clause);
    else if (u !== undefined && inertUnit(u, text)) inert.add(s.clause);
  }
  // A RULES SEGMENT WITH NO UNIT, and a CARD-LEVEL `derive:` reason (clause 0: `unknownTriggers`, `unclaimed`), are what `rowsOf` reports as rows of their own; the card is not whole while either stands (`compileClausesDetailed` does not see them).
  for (const g of segs) {
    if (!RULES_SEGMENTS.has(g.kind) || g.kind === "mode" || units.some((x) => x.clause === g.id)) continue;
    if (e4a !== undefined && e4a.includes(g.id)) continue;
    own.set(g.id, NO_UNIT);
  }
  // R3: every unknown trigger the card lists is an opponent-header clause's own (the grammar refuses its narrowing), so the card-level row says nothing more than that clause.
  const explained = opponentHeaderOnly.size > 0 && (tags.unknownTriggers?.length ?? 0) <= opponentHeaderOnly.size;
  for (const u of units) if (u.clause === 0) for (const r of u.read.unread) if (r === "derive: unknownTriggers" || r === "derive: unclaimed") { if (r === "derive: unknownTriggers" && explained) continue; if (!own.has(-1)) own.set(-1, r); }
  // E5b-F6: a spell that COPIES ITSELF when cast (storm CR 702.40a, conspire CR 702.78a, gravestorm CR 702.69a) has a keyword segment and no unit, so nothing else refuses it and its body would run once. The copies are not modelled: the card is refused, by the card's own keywords field.
  // CEILING: refused, not run: the copies a cast makes are not played. Measured 2026-12-20 in Mongo: 10 Storm, 2 Conspire and 1 Gravestorm cards read every unit complete and would have run once.
  if (!own.has(-1) || own.get(-1) === UNKNOWN_TRIGGERS) for (const k of dc.card.keywords ?? []) { const w = k.toLowerCase(); if (CAST_COPY.has(w)) { own.set(-1, `keyword: ${w}`); break; } }
  // A KEYWORD THAT ENDS THE PERMANENT, OR CHARGES FOR IT, AT OUR UPKEEP, beside an activation: it is a keyword segment, so nothing else refuses the card, and the engine plays none of it: the permanent would stay for ever and be used every turn (Urza's Blueprints' echo).
  // CEILING: refused, not run: the upkeep payment and the counters are not played. Measured 2026-12-21 over the 32,606 tagged cards: 3 cards with an activation that would run carry one (Urza's Blueprints, Survivor of the Unseen, Rejuvenation Chamber), in none of the 277 decks. A card with no activation is judged as before.
  if ((!own.has(-1) || own.get(-1) === UNKNOWN_TRIGGERS) && det.defs.some((d) => d.activation !== undefined)) for (const k of dc.card.keywords ?? []) { const w = k.toLowerCase(); if (UPKEEP_KEYWORDS.has(w)) { own.set(-1, `keyword: ${w}`); break; } }
  const costed = det.cost === undefined ? {} : { cost: det.cost };
  if (det.cost?.waits !== undefined) own.set(det.cost.clause, det.cost.waits);
  const unrunnableOf = new Map<number, string>();
  // A die roll's table prints the same mark ("10+ | ..."), so the card's own keyword is asked too. The lines above the first symbol are had at all times (CR 722.4).
  const symbol = (dc.card.keywords ?? []).some((k) => k.toLowerCase() === "station") ? segs.findIndex((g) => SYMBOL_LINE.test(g.text)) : -1;
  const below = new Set(symbol < 0 ? [] : segs.slice(symbol).map((g) => g.id));
  for (const d of det.defs) {
    const u = below.has(d.clause) ? STATION_SYMBOL : commander && d.kind === "spell" ? COMMANDER_SPELL : commander && d.wheel === true && d.kind === "triggered" ? COMMANDER_WHEEL : unrunnable(d) ?? (fetchland && d.kind === "activated" ? FETCHLAND_KEPT : undefined);
    if (u !== undefined) { unrunnableOf.set(d.clause, u); own.set(d.clause, u); }
  }
  // COUNTERS ARE SPENT ONLY WHERE THEY ARE PROVEN TO ARRIVE: with the card, or by a clause of it that runs.
  const payers = det.defs.filter((d) => d.activation?.counters !== undefined && !own.has(d.clause)), comes = entersWith(dc.card, segs, new Set(payers.map((d) => d.activation!.counters!.kind)));
  const alone = payers.some((d) => d.activation!.counters!.loyalty === true) ? segs.flatMap((g): LoyaltyAlone[] => {
    const u = units.find((x) => x.clause === g.id), c = counterCostOf(u?.cost);
    if (c?.loyalty !== true || c.change <= 0 || manaSkip.has(g.id) || payers.some((d) => d.clause === g.id)) return [];
    const yes = loyaltyAlone(dc.card, g, u, inert.has(g.id));
    return yes === undefined ? [] : [{ clause: g.id, change: c.change, ...yes }];
  }) : [];
  for (const d of payers) {
    const { kind: k, change } = d.activation!.counters!, has = comes.get(k)?.n ?? 0;
    const more = (k === "loyalty" && has > 0 && alone.length > 0) || det.defs.some((x) => x !== d && !own.has(x.clause) && ((has > 0 && (x.activation?.counters?.change ?? 0) > 0) || x.steps.some((s) => s.op === "add-counter" && s.object === "self" && s.counter === k)));
    if (!more && (has < -change || (k === "loyalty" && has === 0))) own.set(d.clause, noCounters(k));
  }
  // The sentence that says it enters with them is then a clause that runs.
  for (const { clause } of comes.values()) own.delete(clause);
  const enters = comes.size === 0 ? {} : { enters: Object.fromEntries([...comes].map(([k, x]) => [k, x.n])) }, said = [...comes.values()].map((x) => x.clause).filter((c) => c > 0);
  if (det.defs.length === 0) return { ...NO_PLAN, reasons: new Map([...manaSkip, ...[...own].filter(([c]) => !opponents.has(c))]), opponents, ...(det.cost === undefined ? {} : { cost: det.cost, refusal: [...own].find(([c]) => !opponents.has(c) && c !== det.cost!.clause)?.[1] ?? det.cost.waits }) };
  // The card-level row (-1) is the LAST refusal named: a clause's own reason says more than the card's.
  // R1, R3: an inert modification and an opponent's trigger are skipped, they do not refuse the card (an inert one keeps its reason in `reasons` for the report).
  const refusing = [...own].filter(([c]) => !inert.has(c) && !opponents.has(c)).sort((a, b) => (a[0] < 0 ? Infinity : a[0]) - (b[0] < 0 ? Infinity : b[0]));
  const reasons = new Map<number, string>(manaSkip);
  const flags = { ...costed, ...(explained ? { unknownTriggersExplained: true as const } : {}) };
  /** Those of a card that runs an ability which costs loyalty: with none there is nothing to add it for. */
  const adds = (run: readonly ClauseDef[]): { alone?: readonly LoyaltyAlone[] } => {
    if (alone.length === 0 || !run.some((d) => d.activation?.counters?.loyalty === true && d.activation.counters.change < 0)) return {};
    for (const x of alone) reasons.set(x.clause, LOYALTY_ALONE);
    return { alone };
  };
  if (refusing.length === 0) { for (const c of inert) reasons.set(c, own.get(c)!); return { ...adds(det.defs), run: det.defs, ran: new Set([...det.defs.map((d) => d.clause), ...said]), reasons, opponents, refusal: undefined, ...flags, ...enters }; }
  const halfPlan = halfOf();
  if (halfPlan !== undefined) return halfPlan;
  const first = refusing[0]![1];
  for (const [c, r] of own) if (!opponents.has(c)) reasons.set(c, r);
  for (const c of [...det.defs.map((d) => d.clause), ...said]) if (!own.has(c)) reasons.set(c, `${WHOLE_CARD}${first}`);
  return { run: [], ran: new Set(), reasons, opponents, refusal: first, ...flags };

  /** The half card's plan, or undefined when some refusing clause has no proof (of the card-level rows only the unknown triggers may have one) or nothing is left to run. */
  function halfOf(): ClausePlan | undefined {
    const run = det.defs.filter((d) => !own.has(d.clause));
    // The ability of another face runs only once the card is that face, and a level's only at that level: both are reached by a clause that would be left out.
    if (run.length === 0 || run.some((d) => (d.face ?? 0) > 0) || segs.some((g) => g.kind === "level" || /^level \d/i.test(g.text))) return undefined;
    const goes = sacrificesOf(det.defs), mayGo = isLand || goes.self || goes.other;
    const skipped = new Map<number, string>(), deathSkips: { clause: number; own: boolean }[] = [];
    // A keyword that ends the permanent or charges for it is played by nothing.
    const upkeep = (dc.card.keywords ?? []).some((k) => UPKEEP_KEYWORDS.has(k.toLowerCase()));
    let known = false;
    const ask = { card: dc.card, segs, units, run, out: (c: number): boolean => skipped.has(c) || inert.has(c) || opponents.has(c) };
    for (const [c] of refusing) {
      const seg = segs.find((g) => g.id === c), u = units.find((x) => x.clause === c);
      // THE CARD'S OWN ROW says that some trigger of it is not known. It is the last refusal asked, so every clause that does not run is proven by now, from its printed words: where the unknown triggers are theirs, the row says nothing more.
      if (c === -1 && !upkeep && own.get(c) === UNKNOWN_TRIGGERS && (tags!.unknownTriggers?.length ?? Infinity) <= segs.filter((g) => !run.some((d) => d.clause === g.id) && units.find((x) => x.clause === g.id)?.read.unread.some((r) => UNKNOWN_HEADER.has(r)) === true).length) { known = true; continue; }
      const why = seg === undefined || own.get(c) === COMMANDER_SPELL ? undefined : own.get(c) === TOKENS_ONLY ? TOKENS_ONLY : own.get(c) === STATION_SYMBOL ? STATION_SYMBOL : skipReason(dc.card, seg, u, deaths, mayGo) ?? (upkeep ? undefined : harmless(ask, seg, u));
      if (why === undefined) return undefined;
      skipped.set(c, why);
      if (why === SKIPPED_DEATH) deathSkips.push({ clause: c, own: u!.trigger?.self === true });
    }
    for (const c of inert) reasons.set(c, own.get(c)!);
    for (const [c, why] of skipped) reasons.set(c, why);
    return { ...adds(run), run, ran: new Set([...run.map((d) => d.clause), ...said]), reasons, opponents, refusal: undefined, ...flags, ...enters, ...(known ? { unknownTriggersExplained: true as const } : {}), skipped, ...(deathSkips.length > 0 ? { deathSkips } : {}) };
  }
}
