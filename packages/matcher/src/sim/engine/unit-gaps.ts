/** THE ENGINE GAP OF A CARD-FORM UNIT (unit E5c-2, #1993; spec 2.4 "Unread, unhandled, needs opponents", 2.9).
 *
 *  A clause's not-run list has TWO parts. The READING gap is `Unit.read.unread`: derive's residue check, shipped with the card. The ENGINE gap is this file: what the engine cannot run yet, read off the unit's
 *  `steps[].op`, `trigger.events`, `modes` and `kind` against the engine's handled sets. It is no property of derive, so it lives here, in the matcher, and the browser's Worker computes it from the same shipped `CardTags`.
 *
 *  Pure, browser-safe: it imports only the tagger's closed tables (`action-verbs`, `census-shared`, both free of Node and of Mongo) and the board gate's parse (`gate.ts`). Outside the census (`clause-census.ts` imports the sets from HERE).
 *
 *  THE ORDER OF REASONS (stable, documented): a row's `reason` is the first of `read.unread` if there is one (derive's own order, `residue.ts`), else the first ENGINE reason, in this order:
 *    1. `kind: modal`            the unit has `modes` (the flag-off engine runs no modal choice; on the clause path a plain "choose one" is carried, E5b-F7: `clauses`, and a "choose one or more" of a card read for tokens, `runsModes`)
 *    2. `trigger: ...`           a triggered unit with no event, or an event outside E5b's trigger list
 *    3. `action: ...`            a step whose op the card form has and the engine does not run (destroy, exile, deal-damage, remove-counter, tap, pay, put/return to another zone)
 *    4. `unit: ...`              a step with no `Op` (`other`: a continuous effect, a tax), named by its stored verb
 *    5. `action: pay ...`        a mana ability, or in the report's join (`clauses` false) any activated unit, whose cost uses up a resource its path does not pay (`costResources`)
 *    6. `limits: ...`            a unit that carries a limit the engine does not honour yet (CF3a): `limits: once-per-turn (engine)` for a trigger's own once-a-turn limits and CR 603.2h's "Do this only once each turn", `limits: activation (engine)` for a timing, a per-turn count or a condition
 *    5b, 6b. on the CLAUSE PATH (`clauses`; `activationReasons`) a non-mana activated unit has these in place of 5 and 6: `action: pay <parts>` for a part the engine cannot pay, `cost: free ...`, `limits: timing <when> (engine)`, `limits: if <kind> (engine)`
 *    (then, in `rowsOf`: `engine: no handler (E5b)` for a step on a covered verb the compiled deck has no def for, or a unit with no step.) */
import type { ExtraCost } from "./extra-cost.js";
import { ENTERS_TAPPED, NO_ACTION, VERB_ALIAS } from "@edh-seer/tagger/action-verbs";
import { whoPerforms } from "@edh-seer/tagger/census-shared";
import type { HeaderIf, Step, Unit } from "@edh-seer/tagger/schema";
import { TURN_STEPS } from "./events.js";
import { boardGateOf } from "../../gate.js";
import { limitOn } from "./conditions.js";

/** E5b's coverage list in ACTION VERBS, as spec section 4 row E5b prints it: draw, add-mana, search, put and return (to hand or battlefield), untap, add-counter, gain-life,
 *  lose-life, mill, create, and the drawback actions discard and sacrifice; scry and surveil emit their events and no-op the library (owner, survey 2). */
export const E5B_COVERAGE_SPEC: readonly string[] = ["draw", "add-mana", "search", "put", "return", "untap", "add-counter", "gain-life", "lose-life", "mill", "create", "discard", "sacrifice", "scry", "surveil"];
/** ASSUMED additions, NOT in the spec's list, named so the owner can strike them: `shuffle` ends every search (the card form's `Step.op` has it; a physical shuffle is allowed from E1b), but ONLY a shuffle of a
 *  library (a shuffle "into" a library is a put:library, outside the list); and `cost-modify` is the static cost-mod of `StaticDef` (spec 2.4's table, Jet Medallion), but ONLY a reduction (a tax on others, Thalia, is outside); `reveal` (CF1b round 2) is the "reveal it" a tutor prints, a bare step that emits nothing the engine acts on (see `CLAUSE_OPS`). */
export const E5B_COVERAGE_ASSUMED: readonly string[] = ["shuffle", "cost-modify", "reveal", "land-play"];
export const E5B_COVERAGE: ReadonlySet<string> = new Set([...E5B_COVERAGE_SPEC, ...E5B_COVERAGE_ASSUMED]);
/** E5b-F6: the verbs only the clause path runs (`proliferate`, CR 701.34a; `exile-play`, the top cards of our library exiled to be played, `Step.exile`). The flag-off engine never runs them, so its not-run report keeps calling such a unit unhandled (`engineReasons` takes `clauses`). */
export const E5B_COVERAGE_CLAUSES: ReadonlySet<string> = new Set([...E5B_COVERAGE, "proliferate", "exile-play"]);
/** WHAT A TRIGGER ASKS BESIDE ITS EVENT AND ITS FILTER (#1993, T4 and T5): written by `trustedCard` alone (`more-triggers.ts`), on a unit whose whole header it could read; a unit without it is refused for a limit or a step of the turn.
 *  `nth`: the Nth such event of a turn, all of the turn counted. `batch`: one trigger for what happens at the same time (CR 603.2c). `counter`: the kind of counter put on the card. `if`: the condition right after the event (CR 603.4).
 *  THE THREE LIMITS ARE THREE RULES (owner ruling 2026-12-21): "for the first time each turn" is part of the event, so it is `nth: 1`; `oncePerTurn` ("this ability triggers only once each turn") is spent when it triggers; `doOnce` ("do this only once each turn", CR 603.2h) is spent when it is done. The last two are kept per permanent. */
export interface TriggerAsks { nth?: number; batch?: true; counter?: string; if?: HeaderIf; oncePerTurn?: true; doOnce?: true }
export type AskingUnit = Unit & { asks?: TriggerAsks };
/** `CountedReading.each`, carried by the unit it was read into (`countedCard`). */
export type SharedUnit = Unit & { /** What it may be paid for as it resolves (`CountedReading.gained`), and what must be out for it to be cast (`CountedReading.needs`). */ gained?: "mana" | "life"; needs?: "creature"; /** It is "Skip your draw step." (`CountedReading.skips`). */ skips?: "draw-step"; each?: true; /** The spell exiles itself as it resolves (`CountedReading.exiled`). */ exiled?: true; /** One of two modes that are both chosen with a commander of ours (`CountedReading.both`). */ both?: true; /** The place of the mode taken of a "choose one" whose steps these are (`CountedReading.mode`). */ mode?: number; /** The verbs of what the stored clause does and the reading left out, as nobody plays it ("those creatures gain indestructible"): a row of the not-run list, though the clause runs. Of a count of what we control alone (`TypeCount`), and of our half of a clause in which opponents act too (`our-half.ts`), whose left-out gains are named in words where no verb says it. */ beside?: string[]; /** How many {X} the spell's cost has, where the clause draws or finds lands by the X paid (`paidX`). */ x?: number; /** A "choose one or more" whose modes are taken by the rule of `ClauseDef.fewer` (written by `withTokens` alone, tokens.ts). */ many?: true; /** The run makes tokens, so "only if you created a token this turn" can be told (`withTokens` alone). */ tokens?: true };
export const asksOf = (u: Unit): TriggerAsks | undefined => (u as AskingUnit).asks;
/** E5b's trigger verbs (section 4 row E5b). */
export const E5B_TRIGGER_VERBS: ReadonlySet<string> = new Set(["enters", "dies", "leaves", "cast", "land-play", "draw", "discard", "upkeep", "end-step", "taps", "create-token", "sacrifice", "counter-added", "gain-life", "lose-life"]);
/** An action outside the list that the card form (2.9) has a Step.op for, as against a continuous effect with no unit. */
export const STEP_OP = /^(?:destroy|exile|deal-damage(?::self)?|remove-counter|tap|pay)$|^(?:put|return):/;
export const isStepOp = (v: string): boolean => STEP_OP.test(v);

export type Verdict = "benefit" | "drawback" | "unknown";
export const BENEFIT_VERBS: ReadonlySet<string> = new Set(["draw", "add-mana", "search", "put", "return", "untap", "add-counter", "gain-life", "create", "scry", "surveil", "shuffle", "cost-modify", "land-play"]);
const DRAWBACK_VERBS: ReadonlySet<string> = new Set(["discard", "sacrifice", "lose-life"]);
/** Damage a clause deals to its own controller ("This land deals 1 damage to you", Talisman, Battlefield Forge) is a drawback. */
const SELF_DAMAGE_TEXT = /\bdeals? (?:\d+|x) damage to you\b/i;
/** An object that names another player: a drawback verb aimed there is a benefit to us, a benefit verb is unknown. */
const OPPONENT_OBJECT = /\b(?:each|target|an?|every) (?:other )?opponents?\b|\bdefending player\b|\bthat player\b|\btarget player\b|\beach other player\b/i;
const OWN_ACT: Readonly<Record<string, RegExp>> = { sacrifice: /\byou (?:may )?sacrifice\b/i, discard: /\byou (?:may )?discard\b/i, "lose-life": /\byou (?:may )?lose\b/i };
const INTO_LIBRARY = /\bshuffles? [^.;]*?\binto\b[^.;]*?\blibrary\b/i;

/** Sentences of a clause, quoted text folded: the advisor's count (21.6% hold two or more). */
export function sentenceCount(text: string): number {
  return text.replace(/"[^"]*"/g, "Q").split(/[.!?](?:\s|$)/).filter((s) => s.trim() !== "").length;
}

/** The action verb of a step, in the census's names: the op, or the stored verb of an `other`; damage is `deal-damage` (`:self` to the controller); a put / return to a zone other than the hand or the battlefield is `put:<zone>`;
 *  a shuffle "into" a library is `put:library`; a cost change is `cost-modify` for a reduction of ours and `cost-modify:tax` otherwise. Null: a verb that is no action (`none`). */
export function stepVerb(s: Step, text: string, clauses = false): string | null {
  const raw = s.op === "other" ? (s.verb ?? "other") : s.op === "damage" ? "deal-damage" : s.op;
  if (NO_ACTION.has(raw)) return null;
  const v = VERB_ALIAS[raw] ?? raw;
  if (clauses && v === "exile" && s.exile !== undefined) return "exile-play";
  if (v === "other" && /\bno maximum hand size\b/i.test(text)) return "other:no-max-hand-size";
  if (v === "deal-damage" && SELF_DAMAGE_TEXT.test(text)) return "deal-damage:self";
  // E5b-F5: a put into the library with a position stated (cards from the hand, the top cards put back, a tutor's found card on top) is a plain `put` ONLY to the clause path (`clauses`: the executor places it, CR 401.4). The flag-off engine runs none of them (its tutor puts the card in the hand), so its report keeps `put:library` and calls the clause not handled.
  if ((v === "put" || v === "return") && s.to !== undefined && s.to !== "hand" && s.to !== "battlefield" && !(clauses && v === "put" && s.to === "library" && s.position !== undefined)) return `${v}:${s.to}`;
  // The spell itself, shuffled in (`Unit.counted`: "Shuffle Blue Sun's Zenith into its owner's library"), is a move the executor makes.
  if (v === "shuffle" && s.to === "library" && s.object === "self") return v;
  if (v === "shuffle" && INTO_LIBRARY.test(text)) return "put:library";
  if (v === "cost-modify") return /\bcosts? (?:\{[^{}]+\})+ less\b/i.test(text) && !/\bopponents?\b/i.test(text) ? v : "cost-modify:tax";
  return v;
}

/** A UNIT WHOSE ADDITIONAL COST THE ENGINE DOES NOT PAY (another face's, an unread one; #1993): the unread clause it was before the form could hold such a cost, its cost words still steps and `later: additional-cost` its reason. The class of a clause that prints one is read the same way (`classOfUnit`, in `rowsOf`). Any other unit is itself. */
export function unpaidUnit(u: Unit): Unit {
  if (u.additional === undefined) return u;
  const { additional: a, ...rest } = u;
  const steps: Step[] = [...(a.sacrifice ?? []).map((): Step => ({ op: "sacrifice" })), ...(a.discard ?? []).map((): Step => ({ op: "discard" })), ...(a.life !== undefined ? [{ op: "lose-life" } as Step] : [])];
  const unread = [...(u.kind === "static" ? ["kind: static-effect"] : []), ...(a.life !== undefined ? ["op: pay"] : []), "later: additional-cost"];
  return { ...rest, steps, read: { complete: false, unread } };
}

/** Every step of the unit in printed order, the modes' steps after the header's. */
export const stepsOf = (u: Unit): Step[] => [...u.steps, ...(u.modes?.modes.flat() ?? [])];

/** The unit's action verbs, in step order, distinct kept as stated (a repeat is one verb for every use below). */
export function unitVerbs(u: Unit, text: string, clauses = false): string[] {
  const out: string[] = [];
  for (const s of stepsOf(u)) { const v = stepVerb(s, text, clauses); if (v !== null) out.push(v); }
  return out;
}

/** A plain "choose one" (CR 700.2): one mode, no "or more", no minimum. */
export const chooseOne = (m: NonNullable<Unit["modes"]>): boolean => m.choose === 1 && m.upTo !== true && m.min === undefined;
/** Does the clause path run this modal unit: a plain "choose one", or a "choose one or more" of a card read for tokens (`SharedUnit.many`)? */
export const runsModes = (u: Unit): boolean => u.modes !== undefined && (chooseOne(u.modes) || (u as SharedUnit).many === true);
/** The verbs outside `covered` of a modal unit the clause path runs: the header's own, plus those of the mode that has the fewest (one mode is enough, CR 700.2b, and the others need never be chosen). */
function bestModeVerbs(u: Unit, text: string, covered: ReadonlySet<string>): string[] {
  const out = (steps: readonly Step[]): string[] => [...new Set(steps.map((s) => stepVerb(s, text, true)).filter((v): v is string => v !== null && !covered.has(v)))];
  let best: string[] | undefined;
  for (const m of u.modes!.modes) { const o = out(m); if (best === undefined || o.length < best.length) best = o; }
  return [...out(u.steps), ...(best ?? [])];
}

/** `paid`: the part of an activation's cost the run pays beside mana, {T} and its own permanent (`activationExtra`); a string is why it does not.
 *  THE ENGINE REASONS of one unit (module header: order), or `[]` when nothing in it is outside the handled sets. `defVerbs` is NOT consulted here: whether a compiled def exists is `rowsOf`'s join. */
export function engineReasons(u: Unit, text: string, clauses = false, paid?: ExtraCost | string): string[] {
  const out: string[] = [];
  // E5b-F7 T13 (CR 700.2; CR 700.2b): a plain "choose one" is run on the clause path (one mode is chosen), so it is no gap of its own there; "choose two", "choose one or more" and the rest stay `kind: modal`.
  if (u.modes !== undefined && !(clauses && runsModes(u))) out.push("kind: modal");
  if (u.kind === "triggered") {
    // E5b-F7 T11: a union trigger (this card OR another object of a class, CR 603.2) is heard only by the clause path; the flag-off engine's draws fire on the card's own enters, never on another object's, so its report keeps the clause unhandled.
    if (!clauses && u.trigger?.union === true) out.push("trigger: union (clause path only)");
    const ev = u.trigger?.events ?? [];
    if (ev.length === 0) out.push("trigger: none derived");
    else { const asked = asksOf(u) !== undefined, outside = [...new Set(ev.filter((e) => !E5B_TRIGGER_VERBS.has(e) && !(asked && TURN_STEPS.has(e))))]; if (outside.length > 0) out.push(`trigger: ${outside.join(", ")}`); }
  }
  const covered = clauses ? E5B_COVERAGE_CLAUSES : E5B_COVERAGE;
  const outside = [...new Set(clauses && runsModes(u) ? bestModeVerbs(u, text, covered) : unitVerbs(u, text, clauses).filter((v) => !covered.has(v)))];
  const ops = outside.filter(isStepOp), units = outside.filter((v) => !isStepOp(v));
  if (ops.length > 0) out.push(`action: ${ops.join(", ")}`);
  if (units.length > 0) out.push(`unit: ${units.join(", ")}`);
  // On the clause path a non-mana activation is asked of what the engine can pay and honour (#1993). The report's join (`clauses` false) asks the paths beside it: a fetchland, whose life and mana the land path does not charge, is no gap there.
  if (clauses && u.kind === "activated" && u.mana !== true) { out.push(...activationReasons(u, paid)); return out; }
  const fetch = u.kind === "activated" && u.mana !== true && u.steps.some((x) => x.op === "search");
  const pays = u.mana === true ? costResources(u.cost, false) : fetch ? costResources(u.cost, true) : u.kind === "activated" ? costResources(u.cost, false, true) : [];
  if (pays.length > 0) out.push(`action: pay ${pays.join(", ")}`);
  out.push(...limitReasons(u));
  return out;
}

/** The mana symbols an activation may cost: a number, a colour or {C}, a hybrid or a Phyrexian one, each read as `parseCost` (goldfish.ts) reads it in a spell's cost (a Phyrexian symbol is its colour, never life). {X}, {S} and energy are not. */
export const PAYABLE_SYMBOL = /^\{(?:\d+|[WUBRGC](?:\/[WUBRG])?(?:\/P)?|2\/[WUBRG])\}$/;
/** THE COUNTERS AN ACTIVATION COSTS, as the engine pays them: those of the permanent itself, a printed number of one named kind ("Remove a gold counter from this artifact"), or a loyalty cost (CR 606.4: put on or removed, as the symbol says). `change` is what the payment does to the number. */
export interface CounterCost { kind: string; change: number; loyalty?: true }
const WHOLE = /^[+-]?\d+$/;
/** That cost, or undefined where there is none or the engine cannot pay it: an X or "any number", a counter of no named kind, one taken from another permanent, two of them, a loyalty cost beside a counter. */
export function counterCostOf(c: Unit["cost"]): CounterCost | undefined {
  const gone = c?.removeCounter;
  if (c?.loyalty !== undefined) return gone === undefined && WHOLE.test(c.loyalty) ? { kind: "loyalty", change: Number(c.loyalty), loyalty: true } : undefined;
  const one = gone?.length === 1 ? gone[0]! : undefined;
  return one === undefined || one.counter === undefined || one.subject.self !== true || !/^\d+$/.test(one.amount) || Number(one.amount) < 1 ? undefined : { kind: one.counter, change: -Number(one.amount) };
}
/** WHY A NON-MANA ACTIVATED UNIT CANNOT BE USED, or `[]` (the "activations run" unit, #1993; CR 602.1a the cost is what stands before the colon, CR 602.5 a limit on the activation). The engine pays mana, {T} and the sacrifice of the permanent itself, whole or not at all: any other part is `action: pay <part>`, never dropped.
 *  A cost with none of the three (or only {0}) is refused: nothing would stop the pilot using it for ever. The limits it honours are `sorcery` and `your-turn` (both hold in our own main phase with an empty stack), a count a turn, and a condition that is a board count (`boardGateOf`) or one of `conditions.ts`; any other is refused by name.
 *  CEILING: beside the three the engine pays life, a discard and the sacrifice of another permanent (`paid`, `activationExtra`), and counters of the permanent's own (`counterCostOf`); a cost that holds any other part ({Q}, an exile, a permanent tapped or returned, an X of counters or of loyalty) keeps the whole ability off. */
export function activationReasons(u: Unit, paid?: ExtraCost | string): string[] {
  const out: string[] = [], c = u.cost;
  if (typeof paid === "string") out.push(paid);
  const own = counterCostOf(c), pays = paid === undefined ? costResources(c, true, true).filter((x) => x !== "remove-counter" || own === undefined) : [];
  if (c?.untap === true) pays.push("untap");
  if ((c?.loyalty !== undefined || u.limits?.loyalty === true) && own?.loyalty !== true) pays.push("loyalty");
  // The engine plays a card as its front, and the counters it follows are that face's.
  if (own !== undefined && (u.face ?? 0) > 0) out.push("face: counters of a face that is not in play");
  const symbols = c?.mana?.match(/\{[^{}]*\}/g) ?? [], odd = [...new Set(symbols.filter((x) => !PAYABLE_SYMBOL.test(x)))];
  if (odd.length > 0) pays.push(`mana ${odd.join("")}`);
  if (pays.length > 0) out.push(`action: pay ${pays.join(", ")}`);
  else if (!symbols.some((x) => x !== "{0}") && c?.tap !== true && (c?.sacrifice?.length ?? 0) === 0 && paid === undefined && own === undefined) out.push("cost: free (no mana, no tap, no self-sacrifice)");
  if (u.trigger?.oncePerTurn === true || u.trigger?.firstEachTurn === true || u.limits?.doOnce === true) out.push(ONCE_PER_TURN);
  const { timing, if: gate } = u.limits ?? {};
  if (timing !== undefined && timing !== "sorcery" && timing !== "your-turn") out.push(`limits: timing ${timing} (engine)`);
  if (u.limits?.tokenMade === true && (u as SharedUnit).tokens !== true) out.push("limits: a token made this turn (engine)");
  if (gate !== undefined && boardGateOf(gate) === null && limitOn(u.limits) === undefined) out.push(`limits: if ${gate.kind} (engine)`);
  return out;
}

const ONCE_PER_TURN = "limits: once-per-turn (engine)";
/** CF3a (CR 602.5b, 603.2h, 602.5d, 307.5): THE LIMITS NOTHING HONOURS (an activated unit's on the clause path are `activationReasons`'): a unit that carries one is refused whatever its read says: a field the engine does not apply must never become invisible once derive's unread reason for it is gone. The reason is STRUCTURAL (it reads the fields, never the unread words).
 *  `trigger.oncePerTurn` ("This ability triggers only once each turn"), `trigger.firstEachTurn` ("for the first time each turn") and `limits.doOnce` ("Do this only once each turn") are `limits: once-per-turn (engine)`, but for a unit whose header `more-triggers.ts` read whole (`TriggerAsks`).
 *  `limits.timing`, `perTurn` and `if` on an activated unit are the activation's own timing and count: `limits: activation (engine)`, asked of a mana ability and in the report's join. A loyalty limit alone (`limits.loyalty`, from the cost) is the legacy loyalty path's and is not refused here: it is no new field the unit's reading made visible. */
export function limitReasons(u: Unit): string[] {
  const out: string[] = [];
  if (asksOf(u) === undefined && (u.trigger?.oncePerTurn === true || u.trigger?.firstEachTurn === true || u.limits?.doOnce === true)) out.push(ONCE_PER_TURN);
  if (u.limits !== undefined && (u.limits.timing !== undefined || u.limits.perTurn !== undefined || u.limits.if !== undefined || u.limits.tokenMade !== undefined || u.limits.on !== undefined)) out.push("limits: activation (engine)");
  return out;
}

/** The cost items the engine does not pay. A MANA ability: the engine's mana lines refuse a self-sacrifice and everything `paidWithResource` names (`goldfish.ts` `playableLines`: another permanent sacrificed or tapped, a counter, energy or a discard, an exile, a return to hand), so such a clause is
 *  never tapped, whatever a sibling mana clause of the card does (the join is per verb). A FETCH (an activated search): the engine pays the tap, mana and life and the fetch's own self-sacrifice (a fetchland, `selfSacrificeOk`), but a
 *  sacrifice of another permanent, a counter, a discard and the like are never paid, though `isFetchSource` counts the fetch as a source (Wight of the Reliquary). ANY OTHER ACTIVATED UNIT in the report's join: no path beside the clause engine pays for it, so a sacrifice (the card's own too), a discard, life or any other piece is named; `withLife` adds the life that the mana lines alone allow. ON THE CLAUSE PATH (`activationReasons`) the card's own sacrifice is paid and life is not. A loyalty cost is not flagged (no engine path pays or refuses it per unit). */
export function costResources(c: Unit["cost"], selfSacrificeOk: boolean, withLife = false): string[] {
  if (c === undefined) return [];
  const out: string[] = [];
  const isSelf = (o: { subject: unknown }): boolean => (o.subject as { self?: true } | null)?.self === true;
  if ((c.sacrifice ?? []).some((o) => !(selfSacrificeOk && isSelf(o)))) out.push("sacrifice");
  if ((c.discard?.length ?? 0) > 0) out.push("discard");
  if ((c.exile?.length ?? 0) > 0) out.push("exile");
  if ((c.tapOther?.length ?? 0) > 0) out.push("tap-other");
  if ((c.returnToHand?.length ?? 0) > 0) out.push("return-to-hand");
  if ((c.removeCounter?.length ?? 0) > 0) out.push("remove-counter");
  if ((c.other?.length ?? 0) > 0 || c.lifeCount !== undefined) out.push("other");
  if (withLife && c.life !== undefined) out.push("life");
  return out;
}

/** Is the clause NOTHING BUT an enters-tapped condition, in a form the land classifier reads (`classifyLand`)? Reminder text is dropped; every sentence must be one of: "<this land> enters tapped[ unless ...]", "As <it> enters, you may pay N life | reveal ... from your hand",
 *  "If you don't, <it> enters tapped", "If you control ..., <it> enters tapped". Anything more ("with two charge counters on it", "As it enters, choose a color") is another effect the engine does not run, and keeps its normal path. */
/** Each "(" up to the next ")" becomes one space, exactly as `/\([^)]*\)/g` did, in one linear pass (the regex is quadratic on a run of unclosed "(": CodeQL polynomial-redos). */
export function dropParens(s: string): string {
  let out = "", i = 0;
  while (i < s.length) {
    const open = s.indexOf("(", i);
    if (open < 0) break;
    const close = s.indexOf(")", open + 1);
    if (close < 0) break;
    out += s.slice(i, open) + " ";
    i = close + 1;
  }
  return out + s.slice(i);
}

export function pureEntersTapped(text: string): boolean {
  const t = dropParens(text.toLowerCase()).replace(/\s+/g, " ").trim().replace(/\.$/, "");
  const sentences = t.split(/\.\s+/);
  const forms = [
    /^[^.,]+? enters(?: the battlefield)? tapped(?: unless [^.]+)?$/,
    /^as [^.,]+? enters, you may (?:pay \d+ life|reveal [^.]+ from your hand)$/,
    /^if you don't, [^.,]+? enters(?: the battlefield)? tapped$/,
    /^if you control [^.,]+, [^.,]+? enters(?: the battlefield)? tapped$/,
  ];
  return sentences.length > 0 && sentences.every((x) => forms.some((f) => f.test(x)));
}

/** A LAND'S OWN ENTERS-TAPPED CLAUSE, run by E4a (`EntersTappedDef`, `compileDefs`): the clause is a land's, static (or unlabelled), says "enters tapped", and is nothing but that condition. The engine reads the condition off the printed text (`classifyLand`),
 *  never off the unit, so the unit's own reading (CF1 flags it `unit: no step`, `self: unplaced`, `derive: unclaimed`) is no gap in what the engine runs. The caller also needs the def compiled (`landTemplate` set and not `unclassified`). */
export function e4aClause(isLand: boolean, abilityType: string | undefined, text: string): boolean {
  return isLand && (abilityType === "static" || abilityType === undefined) && ENTERS_TAPPED.test(text) && pureEntersTapped(text);
}

/** The class of a clause, for display: a fixed table over action verbs (spec 2.4), as the census had it. All benefit: benefit; all drawback: drawback; anything else, or no verb: unknown. An opponent-aimed drawback verb is a benefit to us; a benefit verb aimed there is unknown;
 *  an ability the tagger marks `mana-rider` or `self-loss` is one more drawback. CEILING: "aimed" is a word test over the clause's EFFECT text (the trigger header is cut off), not a per-step object, because `Step.who` is not written yet (CF2). */
export function classOfUnit(u: Unit, text: string, abilityType: string | undefined, riders: number): Verdict {
  const effect = abilityType === "triggered" ? text.replace(/^(?:when|whenever|at)\b[^,]*,\s*/i, "") : text;
  const aimedAway = OPPONENT_OBJECT.test(effect);
  const otherPerforms = whoPerforms(text, abilityType, undefined, false).other;
  // A reveal is neither a benefit nor a drawback: it takes no part in the class of the clause it sits in.
  // E5b-F5: the class is what the clause IS (a put with a stated place is a benefit like any put), not whether the flag-off engine runs it, so a positioned put reads as `put` here (`clauses`); its handled-ness is `engineReasons`' call.
  const cls = unitVerbs(u, text, true).filter((v) => v !== "reveal").map((v): Verdict => {
    if (v === "deal-damage:self") return "drawback";
    if (v === "deal-damage") return "unknown";
    if (DRAWBACK_VERBS.has(v)) return aimedAway || (otherPerforms && !OWN_ACT[v]?.test(text)) ? "benefit" : "drawback";
    if (BENEFIT_VERBS.has(v)) return aimedAway ? "unknown" : "benefit";
    return "unknown";
  });
  for (let i = 0; i < riders; i++) cls.push("drawback");
  if (cls.length === 0) return "unknown";
  if (cls.every((c) => c === "benefit")) return "benefit";
  if (cls.every((c) => c === "drawback")) return "drawback";
  return "unknown";
}
