/** THE CLAUSE PLAN OF A CARD (spec 2.4 "Unread, unhandled, needs opponents", 2.9; E5b T4, #1993): which of a card's clauses the clause engine runs in a call under `LegacyOptions.clauses`, and why each other clause is not. ONE function, read by both the engine (`legacy.ts`
 *  subscribes and resolves exactly `run`) and the report (`unhandled.ts`'s flag-on join), so the list of what is not run and the game cannot disagree. Pure and browser-safe: it reads the card's own `CardTags.units` (the DeckCard), never Mongo.
 *
 *  A CARD IS RUN WHOLE OR NOT AT ALL (T2): a sibling clause that is not run (it did not read completely, holds an op the executor does not run, is a static or an activation) may be the drawback or the limit of the clause that is (Song of Creation's discard, Moderation's cast limit),
 *  and the old extractors that kept such a card going are off under the flag, so a card that is not whole runs NOTHING through the clause engine. A mana line (`class: "mana"`) is no sibling: the mana path runs it whatever else the card does.
 *
 *  THE REASON a clause is not run, in order (the report's `reason`, after the reading reason `unhandled.ts` puts first): (1) `unrunnable(def)`, a compiled clause the executor cannot run; (2) the compile's skip reason; (3) `whole-card: <first refusing clause's reason>`, for a clause that
 *  would run alone and is refused only because a sibling is not run.
 *
 *  A COMMANDER (#1985, CR 903.6: it starts in the command zone and is cast from there, or from the hand when it is an accelerant) is a PERMANENT card: its triggered clauses subscribe as it enters and go as it leaves. A spell clause of a commander never applies (a permanent has none): a commander
 *  that holds a compiled `spell` clause is refused whole (reason `kind: spell (a commander is a permanent)`), so nothing is half run. */
import { segment } from "@edh-seer/tagger/segment";
import type { Unit } from "@edh-seer/tagger/schema";
import type { DeckCard } from "../../types.js";
import { compileClausesDetailed, type ClauseDef } from "./clauses.js";
import { unrunnable } from "./clause-exec.js";
import { e4aClause } from "./unit-gaps.js";

export const WHOLE_CARD = "whole-card: ";
export const OPPONENT_ACTOR = "trigger: actor each-opponent";
/** A rules segment with no unit of its own (`unhandled.ts` NO_UNIT): the card form does not say what it does, so it may be the limit or the drawback of a clause that is read. */
export const NO_UNIT = "unit: no unit";
export const COMMANDER_SPELL = "kind: spell (a commander is a permanent)";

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
}

const RULES_SEGMENTS: ReadonlySet<string> = new Set(["ability", "mode", "modal", "chapter", "granted", "level"]);
const NO_PLAN: ClausePlan = { run: [], ran: new Set(), reasons: new Map(), opponents: new Set(), refusal: undefined };

/** The plan of one card. `commander`: the card is a priced commander (its spell clauses do not apply). `landTemplate`: the template of the card's compiled enters-tapped replacement (E4a), or undefined when it has none: a land's OWN enters-tapped clause is E4a's, run by the land path
 *  whatever its unit says (CF1 reads it `unit: no step`), so it is no sibling that refuses the card (`unhandled.ts` handles it the same way). A card with no tags or no units has none. */
export function planCard(dc: DeckCard, commander: boolean, landTemplate?: string): ClausePlan {
  const tags = dc.tags;
  if (tags === null || tags.units === undefined) return NO_PLAN;
  const units = tags.units as readonly Unit[];
  const det = compileClausesDetailed(dc);
  const reading = (clause: number): string | undefined => { const u = units.find((x) => x.clause === clause); return u === undefined || u.read.complete ? undefined : (u.read.unread[0] ?? "unit: unread"); };
  /** Per clause: the reason it cannot run on its own (the reading reason first, as the report orders it). A mana line has none: the mana path owns it. */
  const own = new Map<number, string>();
  const opponents = new Set<number>();
  /** The compile skip reason of a mana line: no refusal (the mana path owns it), but the report's reason when the mana path does not run it either. */
  const manaSkip = new Map<number, string>();
  const isLand = /\bLand\b/.test(dc.card.typeLine ?? "");
  const e4a = landTemplate === undefined || landTemplate === "unclassified" ? undefined : segment(dc.card.oracleText ?? "", [...(dc.card.keywords ?? [])], dc.card.typeLine ?? "").filter((g) => e4aClause(isLand, g.abilityType, g.text)).map((g) => g.id);
  for (const s of det.skipped) {
    if (s.class === "mana") { manaSkip.set(s.clause, s.reason); continue; }
    if (e4a !== undefined && e4a.includes(s.clause)) continue;
    const r = reading(s.clause);
    if (r === undefined && s.reason === OPPONENT_ACTOR) { opponents.add(s.clause); own.set(s.clause, OPPONENT_ACTOR); continue; }
    own.set(s.clause, r ?? s.reason);
  }
  // A RULES SEGMENT WITH NO UNIT, and a CARD-LEVEL `derive:` reason (clause 0: `unknownTriggers`, `unclaimed`), are what `rowsOf` reports as rows of their own; the card is not whole while either stands (`compileClausesDetailed` does not see them).
  for (const g of segment(dc.card.oracleText ?? "", [...(dc.card.keywords ?? [])], dc.card.typeLine ?? "")) {
    if (!RULES_SEGMENTS.has(g.kind) || g.kind === "mode" || units.some((x) => x.clause === g.id)) continue;
    if (e4a !== undefined && e4a.includes(g.id)) continue;
    own.set(g.id, NO_UNIT);
  }
  for (const u of units) if (u.clause === 0) for (const r of u.read.unread) if (r === "derive: unknownTriggers" || r === "derive: unclaimed") { if (!own.has(-1)) own.set(-1, r); }
  const unrunnableOf = new Map<number, string>();
  for (const d of det.defs) {
    const u = commander && d.kind === "spell" ? COMMANDER_SPELL : unrunnable(d);
    if (u !== undefined) { unrunnableOf.set(d.clause, u); own.set(d.clause, u); }
  }
  if (det.defs.length === 0) return { ...NO_PLAN, reasons: new Map([...manaSkip, ...[...own].filter(([c]) => !opponents.has(c))]), opponents };
  // The card-level row (-1) is the LAST refusal named: a clause's own reason says more than the card's.
  const refusing = [...own].sort((a, b) => (a[0] < 0 ? Infinity : a[0]) - (b[0] < 0 ? Infinity : b[0]));
  const reasons = new Map<number, string>(manaSkip);
  if (refusing.length === 0) return { run: det.defs, ran: new Set(det.defs.map((d) => d.clause)), reasons, opponents, refusal: undefined };
  const first = refusing[0]![1];
  for (const [c, r] of own) if (!opponents.has(c)) reasons.set(c, r);
  for (const d of det.defs) if (!own.has(d.clause)) reasons.set(d.clause, `${WHOLE_CARD}${first}`);
  return { run: [], ran: new Set(), reasons, opponents, refusal: first };
}
