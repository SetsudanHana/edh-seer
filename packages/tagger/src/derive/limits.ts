/** THE CARD FORM'S LIMITS (CF3a, #1993; spec 2.9): when an ability may be used and how often, read ONCE from the printed clause's restriction sentence, so no consumer parses "Activate only as a sorcery" again.
 *
 *  WHAT IS WRITTEN (all on the unit, absent = no limit printed):
 *   - `limits.timing`  from a CLOSED set: `sorcery` ("Activate only as a sorcery", CR 602.5d, 307.5), `your-turn`, or a step of CR 500.1 of YOUR turn ("only during your upkeep"). "Activate only as an instant" writes NOTHING: absent already means any time the
 *                      player has priority (CR 117.1b, 602.5e), and its reason is consumed.
 *   - `limits.perTurn` N: "only once each turn", "no more than twice each turn" (CR 602.5b).
 *   - `limits.loyalty` a planeswalker's loyalty cost (CR 606.3): from `Unit.cost.loyalty`, never from words.
 *   - `limits.if`      the condition of "Activate only if ...", read by the EXISTING gate parse (`parseGate`, the board / graveyard / counter / turn-event kinds the mana lines already carry); a condition outside it stays unread (`limits: condition`).
 *   - `limits.tokenMade` "only if you created a token this turn" (Idol of Oblivion): asked of the turn and of no board, so it is no `Gate`; the words whole and no others.
 *   - `limits.on`      the condition where `parseGate` has no kind for it (`condition.ts`: "you have the city's blessing", "you have no cards in hand", "you've cast two or more spells this turn"). Its own field: the readers of `if` take what they read there for a gate of the board.
 *   - `limits.doOnce`  CR 603.2h's "Do this only once each turn" (a triggered ability's instruction, not the trigger).
 *   - `trigger.oncePerTurn`   "This ability triggers only once each turn": the TRIGGER fires at most once a turn.
 *   - `trigger.firstEachTurn` "... for the first time each turn": part of the trigger EVENT (the grammar's `TriggerReading.oncePerTurn`), read off the header.
 *  The three are three different rules (the owner's ruling 2026-12-21) and are never merged.
 *
 *  WHAT STAYS UNREAD, with a narrower reason than the old `later: timing-limit`: `limits: condition` (an "only if" outside the gate parse), `limits: activator` (WHO may activate: "Any player may activate", "Only your opponents may activate"),
 *  `limits: per-combat` ("only once each combat"), `limits: timing unread` (a timing outside the closed set: "before attackers are declared", "during combat", "during an opponent's turn", a bare "only once").
 *
 *  THE RIDER IS CONSUMED SENTENCE BY SENTENCE: only a whole restriction sentence (`parseRestriction`, the one LIMIT / HEADS split) is cut from the text the residue check reads, so a "during" or an "if" inside another sentence ("spells you cast during your turn cost ...") still reads.
 *  A sentence whose head does not fit the unit (an activation restriction on a triggered unit) or whose limits are not all `LIMIT`s is left in the text: the old reasons say so.
 *
 *  The ENGINE honours an activation's `sorcery` and `your-turn` timing, its count a turn and a condition that is a board count; a unit carrying any other limit is refused by name (matcher `unit-gaps.ts`, `activationReasons` and `limitReasons`).
 *  CEILING: a unit with two timings or two frequencies (conflicting, or a restatement) writes none of that field and says `limits: timing unread`; a unit with two conditions writes the first and says `limits: condition`. Pure; no model. */
import { parseRestriction, isTriggerZoneRider } from "../grammar/restriction.js";
import type { Gate, HeaderIf, UnitKind, UnitLimits } from "../schema.js";
import { parseGate } from "./gate.js";

const COUNTS: Readonly<Record<string, number>> = { once: 1, twice: 2, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10 };
/** The steps of CR 500.1 a restriction may name, as printed after "only during your": the step's words, and its name in the form. */
const STEP_WORDS: Readonly<Record<string, NonNullable<UnitLimits["timing"]>>> = {
  upkeep: "upkeep", "draw step": "draw", "beginning of combat": "beginning-of-combat", "declare attackers step": "declare-attackers", "declare blockers step": "declare-blockers",
  "combat damage step": "combat-damage", "end of combat step": "end-of-combat", "end step": "end-step",
};
const ONCE_EACH_TURN = /^only (once|twice) each turn$/;
const NO_MORE_THAN = /^no more than (once|twice|[a-z]+ times?) each turn$/;
const PER_COMBAT = /^(?:only (?:once|twice)|no more than (?:once|twice|[a-z]+ times?)) each combat$/;
const DURING_YOUR = /^only during your ([a-z ]{1,30})$/;
const ONLY_IF = /^only if (.+)$/;
const TOKEN_MADE = "only if you created a token this turn";

export interface LimitsRead {
  /** The limits the printed riders state (no `loyalty`: that is the cost's). Absent when none was read. */
  limits?: UnitLimits;
  /** The trigger limits read off the riders (`firstEachTurn` is the header's, `firstEachTurnOf`). */
  trigger: { oncePerTurn?: true };
  /** The narrower unread reasons, in the residue's order, each once. */
  unread: string[];
  /** Each input text with its consumed restriction sentences cut (the very same string where none was). */
  texts: string[];
}

const SENTENCE_BREAK = /(?<=[.!?])\s+/;
/** Two conditions joined into one ("this land entered this turn or if you control a basic land"): the Gate type holds ONE condition, and `parseGate` reads such a text as its last disjunct (Gleaming Bastion), a gate STRICTER than the card. Unread, never one half. A noun list inside one gate ("a Plains or a Swamp") has no second "if". */
const JOINED = /\b(?:or|and)(?: only)? if\b/;
const UNREAD_ORDER = ["limits: condition", "limits: activator", "limits: per-combat", "limits: timing unread"] as const;

/** Read the restriction sentences of one unit's printed clause texts (a modal header and its modes are several). `canTrigger`: the unit holds a trigger the riders of a triggered ability may be written on. */
export function readLimits(texts: readonly string[], kind: UnitKind, canTrigger: boolean, onOf: (text: string) => HeaderIf | undefined = () => undefined): LimitsRead {
  const timings: NonNullable<UnitLimits["timing"]>[] = [], freqs: number[] = [], conds: (Gate | null)[] = [];
  const ons: HeaderIf[] = [];
  let tokenMade = false, doOnce = false, oncePerTurn = false, timingUnread = false, activator = false, perCombat = false;
  const out: string[] = [];
  for (const text of texts) {
    const sentences = text.split(SENTENCE_BREAK);
    const kept: string[] = [];
    for (const sentence of sentences) {
      const r = isTriggerZoneRider(sentence) ? null : parseRestriction(sentence);
      const fits = r !== null && r.plain && ((r.head === "activate" || r.head === "activator") ? kind === "activated" : kind === "triggered" && canTrigger);
      if (!fits) { kept.push(sentence); continue; }
      if (r.head === "activator") activator = true;
      for (const printed of r.limits) {
        const l = printed.toLowerCase();
        const once = ONCE_EACH_TURN.exec(l), nmt = NO_MORE_THAN.exec(l), yours = DURING_YOUR.exec(l), cond = ONLY_IF.exec(l);
        if (PER_COMBAT.test(l)) perCombat = true;
        else if (once || nmt) {
          const n = COUNTS[(once?.[1] ?? nmt![1]!).replace(/ times?$/, "")];
          if (r.head === "triggers") { if (n === 1) oncePerTurn = true; else timingUnread = true; }
          else if (r.head === "do-this") { if (n === 1) doOnce = true; else timingUnread = true; }
          else if (n === undefined) timingUnread = true;
          else freqs.push(n);
        } else if (r.head === "triggers" || r.head === "do-this") {
          // CEILING: a trigger's or a "do this" instruction's only limit the form carries is once each turn.
          if (cond) conds.push(null); else timingUnread = true;
        } else if (/^only as an? instant$/.test(l)) { /* CR 117.1b, 602.5e: any time with priority is the default; nothing to write */ }
        else if (/^only as a sorcery$/.test(l)) timings.push("sorcery");
        else if (l === TOKEN_MADE) tokenMade = true;
        else if (l === "only during your turn") timings.push("your-turn");
        else if (yours && STEP_WORDS[yours[1]!] !== undefined) timings.push(STEP_WORDS[yours[1]!]!);
        else if (cond) {
          const g = JOINED.test(cond[1]!) ? null : parseGate(cond[1]!), on = g?.kind === "unknown" ? onOf(printed.slice("only if ".length)) : undefined;
          if (on !== undefined) ons.push(on); else conds.push(g === null || g.kind === "unknown" ? null : g);
        }
        else timingUnread = true;
      }
    }
    out.push(kept.length === sentences.length ? text : kept.join(" "));
  }
  const limits: UnitLimits = {};
  if (timings.length === 1) limits.timing = timings[0]!; else if (timings.length > 1) timingUnread = true;
  if (freqs.length === 1) limits.perTurn = freqs[0]!; else if (freqs.length > 1) timingUnread = true;
  const gate = conds.find((g): g is Gate => g !== null);
  if (gate !== undefined) limits.if = gate;
  if (tokenMade) limits.tokenMade = true;
  // One condition, and whole: a second of any kind, or one unread, leaves it out, and the unit says so.
  const alone = ons.length === 1 && conds.length === 0 && !tokenMade && timings.every((x) => x === "sorcery");
  if (alone) limits.on = ons[0]!;
  if (doOnce) limits.doOnce = true;
  const unread = new Set<string>();
  if (conds.some((g) => g === null) || conds.filter((g) => g !== null).length > 1 || (ons.length > 0 && !alone)) unread.add("limits: condition");
  if (activator) unread.add("limits: activator");
  if (perCombat) unread.add("limits: per-combat");
  if (timingUnread) unread.add("limits: timing unread");
  return { ...(Object.keys(limits).length > 0 ? { limits } : {}), trigger: oncePerTurn ? { oncePerTurn: true } : {}, unread: UNREAD_ORDER.filter((r) => unread.has(r)), texts: out };
}

/** "Whenever one or more counters are put on this creature for the first time each turn": the header (up to its first comma) ends in the words. Part of the trigger EVENT (the grammar's `TriggerReading.oncePerTurn`), a different rule from a once-each-turn LIMIT on the ability. */
const FIRST_TIME_EACH_TURN = / for the first time each turn$/i;
const HEADER = /^(?:when|whenever|at)\b[^,]*/i;
export function headerOf(text: string): string | undefined {
  const m = HEADER.exec(text.replace(/^[^—]{1,30}—\s*/, ""));
  return m === null ? undefined : m[0].trim();
}
export const firstEachTurnOf = (text: string): boolean => { const h = headerOf(text); return h !== undefined && FIRST_TIME_EACH_TURN.test(h); };
/** The header with the "for the first time each turn" suffix cut (what `triggerQualified` judges against the plain shapes once the unit carries `trigger.firstEachTurn`). */
export const withoutFirstEachTurn = (header: string): string => header.replace(FIRST_TIME_EACH_TURN, "");
