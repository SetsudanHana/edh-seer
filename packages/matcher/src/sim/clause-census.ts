/** THE ENGINE CENSUS'S PURE HALF (sim event-engine redesign, unit E0 = CF0; #1995), moved from `packages/instruments` in unit E5c so the product sim can classify a card from a `DeckCard`
 *  (`censusInputOf`, at the foot). No Mongo, no file I/O: `engine-census.ts` reads, this file judges. Outside `sim/entry.ts`'s import graph, as `held-answers.ts` is.
 *
 *  The unit of count is the CLAUSE: one printed ability, the segmenter's clause (CR 113.3). For each clause it records
 *    (1) the segment kind;
 *    (2) the printed LINK tokens, found on the clause's printed text against the closed lexicon, and for each whether derive's records carry it as structure
 *        (and whether the stored clause and the grammar reading do);
 *    (3) the clause's actions in ACTION VERBS: the stored clause's verbs plus, for every ability with `effect.kind ""`, its `emits`. Never `Effect.kind`;
 *    (4) the grammar reading: complete, or the words where it stops;
 *    (5) the order check: stored action order against printed order.
 *  A clause is EXECUTABLE when its kind is ok, every link is carried, and every action is in E5b's coverage list. Otherwise it is unhandled, with its reasons
 *  and a class (benefit / drawback / unknown). Each reason carries the STEP that would supply it (CF1, CF2, ... or "action"/"unit" for an action outside the coverage
 *  list, "kind" for a unit nobody has built), so one pass answers "executable now", "with CF1" and "with CF1 + CF2" (spec section 2.9: what each step supplies).
 *
 *  REPORT-ONLY: nothing here is read by the engine, the matcher or derive. */
import { grammarClauseRecords, segment, type Clause } from "@edh-seer/tagger";
import type { DeckCard } from "../types.js";

// ---------------------------------------------------------------------------------------------------------------------------------------------------------
// Inputs. Structural, so a fixture JSON is a valid input without importing the schema.

export interface StoredAction {
  verb?: string; object?: string; fromZone?: string | null; toZone?: string | null; amount?: string | null; optional?: boolean;
  unless?: { cost?: string; payer?: string } | null;
}
export interface StoredClause { id: number; abilityType?: string; actions?: StoredAction[] }
export interface AbilityLike {
  clause?: number; kind?: string;
  effect?: { kind?: string; scaling?: string; subject?: { self?: boolean; control?: string } };
  emits?: { verb: string }[];
  optional?: boolean; unless?: unknown; gate?: { otherwise?: unknown }; otherwiseAlike?: boolean; replacement?: unknown; returnIf?: unknown;
  amount?: string; count?: { scalesWith?: unknown };
  trigger?: { reflexive?: boolean; verbs?: string[]; subject?: { control?: string; self?: boolean } };
  claimsNothing?: string;
}
export interface ReadingAction {
  verb: string; amount?: string; optional?: true; condition?: string; text?: string;
  object?: { self?: boolean; control?: string }; actor?: { scope?: string; control?: string };
}
export interface GrammarLike {
  complete: boolean;
  blocker?: { clause: number; kind: string; phrase?: string };
  readings?: Record<number, { actions?: ReadingAction[] }>;
}
export interface CensusCardInput {
  name: string;
  /** `segment()` over the card's printed text. */
  segments: readonly Clause[];
  /** `cardClauses.canonical` (what derive read for a model-sourced card): absent when the card has no stored record. */
  stored?: readonly StoredClause[];
  /** `cardTagsDerived.abilities`. */
  abilities: readonly AbilityLike[];
  clauseSource?: "grammar" | "model";
  /** `cardTagsDerived.landFetch`: a fetch that derive records as entering tapped carries the put's state (spec 2.9, Evolving Wilds). */
  landFetch?: { tapped?: boolean };
  /** The card is a land: its enters-tapped replacement, whatever its condition, is E4a's (land-conditions). */
  isLand?: boolean;
  /** `grammarClauseRecords(card)`. */
  grammar?: GrammarLike;
}

// ---------------------------------------------------------------------------------------------------------------------------------------------------------
// The closed vocabularies.

/** The closed LINK lexicon (spec 2.4). `then` is order only and never gates. */
export const LINK_NAMES = ["may", "if-did", "then", "for-each", "unless", "otherwise", "instead"] as const;
export type LinkName = (typeof LINK_NAMES)[number];
const LINK_RES: readonly (readonly [LinkName, RegExp])[] = [
  ["may", /\bmay\b/gi],
  ["if-did", /\bif (?:you|they|that player|the player|he or she|that opponent) (?:do|does|don't|doesn't|did|didn't)\b|\bwhen (?:you|they) do\b|\bwho (?:does|doesn't|do|don't)\b/gi],
  ["then", /\bthen\b/gi],
  ["for-each", /\bfor each\b/gi],
  ["unless", /\bunless\b/gi],
  ["otherwise", /\botherwise\b|\bif not,/gi],
  ["instead", /\binstead\b/gi],
];

/** E5b's coverage list in ACTION VERBS, as spec section 4 row E5b prints it: draw, add-mana, search, put and return (to hand or battlefield), untap, add-counter, gain-life,
 *  lose-life, mill, create, and the drawback actions discard and sacrifice; scry and surveil emit their events and no-op the library (owner, survey 2). */
export const E5B_COVERAGE_SPEC: readonly string[] = ["draw", "add-mana", "search", "put", "return", "untap", "add-counter", "gain-life", "lose-life", "mill", "create", "discard", "sacrifice", "scry", "surveil"];
/** ASSUMED additions, NOT in the spec's list, named so the owner can strike them: `shuffle` ends every search (the card form's `Step.op` has it; a physical shuffle is allowed from E1b), but ONLY a shuffle of a
 *  library (a shuffle "into" a library is a put:library, outside the list); and `cost-modify` is the static cost-mod of `StaticDef` (spec 2.4's table, Jet Medallion), but ONLY a reduction (a tax on others, Thalia, is outside). */
export const E5B_COVERAGE_ASSUMED: readonly string[] = ["shuffle", "cost-modify"];
export const E5B_COVERAGE: ReadonlySet<string> = new Set([...E5B_COVERAGE_SPEC, ...E5B_COVERAGE_ASSUMED]);

/** What the census assumes. DEFAULT is the final definition. The sensitivity block in the report runs the others. */
export interface CensusOptions {
  assumeShuffle: boolean; assumeCostMod: boolean;
  /** A triggered clause needs a derived trigger whose verbs are all in E5b's trigger list (spec 2.4, section 4 E5b). */
  triggerGate: boolean;
  /** Credit work to the step spec 2.9 assigns it (a cost the clause also states as an action, a put's tapped state, who performs an action, self on the effect subject, CF3 cost and timing fields) instead of reading it as "now". Off = the literal E0 definition: kind, links, actions in the list. Off also keeps a clause's cost verbs and a put's `tap` in the action list. */
  credit: boolean;
  /** One resolution split over two or more ability records (spec 2.9: "Abilities split one resolution into unlinked edge records", CF1's bundles) clears at CF1. */
  bundling: boolean;
}
export const DEFAULT_OPTIONS: CensusOptions = { assumeShuffle: true, assumeCostMod: true, triggerGate: true, credit: true, bundling: true };
export const LITERAL_OPTIONS: CensusOptions = { assumeShuffle: false, assumeCostMod: false, triggerGate: false, credit: false, bundling: false };
/** E5b's trigger verbs (section 4 row E5b). */
export const E5B_TRIGGER_VERBS: ReadonlySet<string> = new Set(["enters", "dies", "leaves", "cast", "land-play", "draw", "discard", "upkeep", "end-step", "taps", "create-token", "sacrifice", "counter-added", "gain-life", "lose-life"]);
/** An action outside the list that the card form (2.9) has a Step.op for, as against a continuous effect with no unit. */
export const isStepOp = (v: string): boolean => STEP_OP.test(v);
const STEP_OP = /^(?:destroy|exile|deal-damage(?::self)?|remove-counter|tap|pay)$|^(?:put|return):/;
export function coverageOf(o: CensusOptions): ReadonlySet<string> {
  return new Set([...E5B_COVERAGE_SPEC, ...(o.assumeShuffle ? ["shuffle"] : []), ...(o.assumeCostMod ? ["cost-modify"] : [])]);
}

/** Stored verbs that are one covered verb under another name. */
const VERB_ALIAS: Readonly<Record<string, string>> = { investigate: "create", "create-token": "create", exiled: "exile" };
/** Verbs that are no action at all. */
const NO_ACTION: ReadonlySet<string> = new Set(["none"]);

/** An emit is EVENT NOISE when an action in the clause explains it (a sacrifice emits `dies`, a put emits `enters`): then it is no action of its own. Unexplained, it is the action. */
const EMIT_CAUSES: Readonly<Record<string, readonly string[]>> = {
  dies: ["sacrifice", "destroy", "damage", "fight", "lose-life"],
  enters: ["put", "return", "create", "search", "investigate", "amass", "populate", "copy", "reanimate"],
  leaves: ["return", "exile", "sacrifice", "put", "destroy", "bounce"],
  "counter-added": ["add-counter", "proliferate"],
  "counter-removed": ["remove-counter", "proliferate"],
  draw: ["connive", "explore", "loot", "rummage"],
  discard: ["connive", "loot", "rummage"],
};
/** An emit that names a covered action by another name. */
const EMIT_ACTION: Readonly<Record<string, string>> = { "create-token": "create", exiled: "exile" };

/** The class table over action verbs (spec 2.4 says "a fixed table over action verbs and `control`"). Anything not here is `unknown`. */
const BENEFIT_VERBS: ReadonlySet<string> = new Set(["draw", "add-mana", "search", "put", "return", "untap", "add-counter", "gain-life", "create", "scry", "surveil", "shuffle", "cost-modify"]);
const DRAWBACK_VERBS: ReadonlySet<string> = new Set(["discard", "sacrifice", "lose-life"]);
/** Damage a clause deals to its own controller ("This land deals 1 damage to you", Talisman, Battlefield Forge) is a drawback. */
const SELF_DAMAGE = /(?:^|\bto )(?:you|yourself)\b(?! (?:don't|do not|control|choose))/i;
/** An object that names another player: a drawback verb aimed there is a benefit to us, a benefit verb is unknown. */
const OPPONENT_OBJECT = /\b(?:each|target|an?|every) (?:other )?opponents?\b|\bdefending player\b|\bthat player\b|\btarget player\b|\beach other player\b/i;

// ---------------------------------------------------------------------------------------------------------------------------------------------------------
// Steps: what supplies a reason (spec 2.9). A reason is cleared at level L when its rank is <= L.

/** `trigger`: a triggered clause with no derived trigger, or one whose verb is outside E5b's trigger list. `kind`: a unit nobody builds. `action`: an action outside the coverage list that spec 2.9's card form HAS a Step.op for
 *  (destroy, exile, damage, remove-counter, tap, put/return elsewhere, pay). `unit`: no Step.op (a continuous effect: grant-ability, modify-pt, cant, animate, a tax, prevent; or an unread `other`). */
export const STEP_RANK = { CF1: 1, CF2: 2, CF3: 3, CF4: 4, CF5: 5, grammar: 6, trigger: 97, kind: 98, action: 99, unit: 100 } as const;
export type Step = keyof typeof STEP_RANK;
const STEP_OF_RANK = new Map<number, Step>(Object.entries(STEP_RANK).map(([s, r]) => [r, s as Step]));
export const LEVELS = { now: 0, cf1: 1, cf12: 2 } as const;
export type Level = keyof typeof LEVELS;

export type Verdict = "benefit" | "drawback" | "unknown";
export interface Reason { text: string; step: Step }
export interface LinkRow {
  name: LinkName; tokens: string[];
  /** derive's records carry it as structure (`then` is order only: carried is true by convention, never gating). */
  derive: boolean; stored: boolean; grammar: boolean;
  /** The lowest level at which the link is carried as structure: "derive", "CF1", "CF2", or null (nothing scheduled carries it). */
  carriedBy: "derive" | "CF1" | "CF2" | null;
}
export interface OrderCheck { comparable: boolean; source?: "grammar" | "words"; stored?: string[]; printed?: string[]; same?: boolean }
export interface ClauseCensus {
  id: number; kind: string; abilityType?: string; text: string;
  /** A clause of a kind the engine compiles or refuses; keyword and reminder clauses carry no census verdict. */
  rules: boolean;
  nAbilities: number; emptyKindAbilities: number; sentences: number; storedActions: number;
  links: LinkRow[];
  actions: string[]; costActions: string[]; actionsOutside: string[];
  /** Verbs of `actions` that came from a `""` ability's emits alone: an event name, not a printed action. */
  emitActions: string[];
  /** An action the class table calls a drawback, or a self-loss / mana-rider ability, is in the clause (the clause's class stays the spec's all-or-nothing). */
  holdsDrawback: boolean;
  /** Trigger verbs derive carries that are outside E5b's trigger list. */
  triggerOutside: string[];
  /** A printed counted amount ("where X is", "equal to the number of") on a clause no ability of which carries a scaling record; a printed duration. CF5 / CF3 sizing, reported, not gating. */
  countedNoScaling: boolean; duration: boolean;
  /** A land's enters-tapped clause, left to E4a. */
  e4aLand: boolean;
  reasons: Reason[];
  /** Per level: executable at that level. */
  executable: Record<Level, boolean>;
  /** The step at which the clause first becomes executable: "none" if now, otherwise the highest step among its reasons. */
  step: "none" | Step;
  class: Verdict;
  grammar: { complete: boolean; stopsAt?: string; clauseRead: boolean };
  order: OrderCheck;
  /** CF3 fields the clause holds that no unit before CF3 carries. Reported, not gating (the brief's executable definition is links, actions, kind). */
  laterNeeds: string[];
}
export interface CardCensus {
  name: string;
  clauses: ClauseCensus[];
  /** At least one rules clause: the card is in the executable denominators. */
  hasRules: boolean;
  executable: Record<Level, boolean>;
  step: "none" | Step;
  class: Verdict | "none";
  reasons: string[];
  unknownTriggers: boolean; unclaimed: boolean; refusedTrigger: boolean;
  /** The clause ids of the card's `unclaimed` entries (derive's "named and claimed for nothing" channel), numeric entries only. Carried HERE, not read from `DeckCard.tags`: the shipped shards drop `unclaimed` (`shippedTags`), the caller's Mongo read does not. */
  unclaimedClauses: number[];
  grammarComplete: boolean;
  /** A keyword clause carrying a cost or parameter (cycling, flashback, crew, kicker, ward ...): CF3's keyword table. Reported, not gating. */
  keywordParams: boolean;
}

// ---------------------------------------------------------------------------------------------------------------------------------------------------------

const RULES_KINDS: ReadonlySet<string> = new Set(["ability", "mode", "modal", "chapter", "granted", "level"]);
const KIND_STEP: Readonly<Record<string, Step>> = { mode: "CF1", modal: "CF1", chapter: "kind", granted: "kind", level: "kind" };

/** Sentences of a clause, quoted text folded: the advisor's count (21.6% hold two or more). */
export function sentenceCount(text: string): number {
  return text.replace(/"[^"]*"/g, "Q").split(/[.!?](?:\s|$)/).filter((s) => s.trim() !== "").length;
}

const PER_PLAYER = /\b(?:each|target|another|an|every) (?:other )?(?:opponents?|players?)\b|\bwho doesn't\b|\bthat player\b/i;

function linkTokens(text: string): Map<LinkName, string[]> {
  const out = new Map<LinkName, string[]>();
  for (const [name, re] of LINK_RES) {
    const m = text.match(re);
    if (m) out.set(name, [...new Set(m.map((t) => t.toLowerCase()))]);
  }
  return out;
}

function storedCarries(name: LinkName, acts: readonly StoredAction[]): boolean {
  switch (name) {
    case "may": return acts.some((a) => a.optional === true);
    case "unless": return acts.some((a) => a.unless?.cost !== undefined && a.unless.cost !== null);
    case "for-each": return acts.some((a) => /for each/i.test(`${a.amount ?? ""} ${a.object ?? ""}`));
    default: return false; // the stored clause has no link field for the if-did family, otherwise or instead (spec 2.4)
  }
}
function grammarCarries(name: LinkName, acts: readonly ReadingAction[]): boolean {
  const conds = acts.map((a) => a.condition ?? "").join(" | ");
  switch (name) {
    case "may": return acts.some((a) => a.optional === true);
    case "if-did": return /\bif (?:you|they|that player|the player) (?:do|does|don't|doesn't|did|didn't)\b|when you do|who (?:does|doesn't|do|don't)/i.test(conds);
    case "for-each": return acts.some((a) => /for each/i.test(a.amount ?? "") || a.actor?.scope === "each");
    case "unless": return /\bunless\b/i.test(conds);
    case "otherwise": return /otherwise|if not/i.test(conds);
    case "instead": return /instead/i.test(conds);
    default: return false;
  }
}
function deriveCarries(name: LinkName, abs: readonly AbilityLike[]): boolean {
  switch (name) {
    case "may": return abs.some((a) => a.optional === true);
    case "if-did": return abs.some((a) => a.trigger?.reflexive === true);
    case "for-each": return abs.some((a) => (a.effect?.scaling !== undefined && a.effect.scaling !== "fixed") || /for each|X|that many|equal/i.test(a.amount ?? "") || a.count?.scalesWith !== undefined);
    case "unless": return abs.some((a) => a.unless !== undefined && a.unless !== null);
    case "otherwise":
    case "instead": return abs.some((a) => a.gate?.otherwise !== undefined || a.otherwiseAlike === true || a.replacement !== undefined || a.returnIf !== undefined);
    default: return true;
  }
}

/** The step that would carry a link nothing carries today. CF1 reads the stored clause (may, unless; for a grammar-sourced card its own reading is the stored clause). CF2 carries what the
 *  grammar already reads. Past that: a per-player link is CF4's, a counted amount CF5's, the rest is unscheduled grammar extension. */
function linkStep(name: LinkName, text: string, row: Pick<LinkRow, "stored" | "grammar">, clauseSource: string | undefined): Step {
  if (name === "may" && (row.stored || (clauseSource === "grammar" && row.grammar))) return "CF1";
  if (name === "unless" && row.stored) return "CF1";
  if (row.grammar && name !== "for-each") return "CF2";
  if (PER_PLAYER.test(text)) return "CF4";
  return name === "for-each" ? "CF5" : "grammar";
}

// ---- the actions

/** The stored clause's action verbs, covered names, with the clause's own cost (paid, not performed) taken off and `tap it` after a put read as the put's state. */
function normalisedVerb(a: { verb?: string; toZone?: string | null; amount?: string | null; object?: string }, text: string): string | null {
  const raw = a.verb ?? "other";
  if (NO_ACTION.has(raw)) return null;
  const v = VERB_ALIAS[raw] ?? raw;
  if (v === "other" && /\bno maximum hand size\b/i.test(text)) return "other:no-max-hand-size";
  // Damage to the controller ("deals 1 damage to you": Talisman, Battlefield Forge) is a drawback of its own, apart from damage to others.
  if (v === "deal-damage" && ((a.object !== undefined && SELF_DAMAGE.test(a.object) && !OPPONENT_OBJECT.test(a.object)) || /\bdeals? (?:\d+|x) damage to you\b/i.test(text))) return "deal-damage:self";
  // put / return count only to the hand or the battlefield (spec: "put and return (to hand or battlefield)").
  if ((v === "put" || v === "return") && a.toZone && a.toZone !== "hand" && a.toZone !== "battlefield") return `${v}:${a.toZone}`;
  // A shuffle "into" a library puts cards there: outside the list. Only a shuffle of the library itself (after a search) is the assumed `shuffle`.
  if (v === "shuffle" && INTO_LIBRARY.test(text)) return "put:library";
  // A cost reduction of ours (Jet Medallion) is the assumed `cost-modify`; a tax (Thalia "cost {1} more") is not.
  if (v === "cost-modify") {
    const reduces = a.amount ? a.amount.trim().startsWith("-") : /\bcosts? (?:\{[^{}]+\})+ less\b/i.test(text);
    return reduces && !/\bopponents?\b/i.test(text) ? v : "cost-modify:tax";
  }
  return v;
}
const INTO_LIBRARY = /\bshuffles? [^.;]*?\binto\b[^.;]*?\blibrary\b/i;
const PUT_TAPPED = /\b(?:onto the battlefield|enters(?: the battlefield)?|enter(?: the battlefield)?) tapped\b/i;
const ENTERS_TAPPED = /\benters(?: the battlefield)? tapped\b/i;

interface ActionsOfClause { verbs: string[]; fromRecord: boolean; objects: string[]; emitVerbs: string[]; costRepeated: boolean; tapState: boolean }

function actionsOf(seg: Clause, stored: StoredClause | undefined, reading: ReadingAction[] | undefined, abs: readonly AbilityLike[], opts: CensusOptions): ActionsOfClause {
  const verbs: string[] = [];
  const objects: string[] = [];
  let fromRecord = false;
  if (stored?.actions) {
    fromRecord = true;
    for (const a of stored.actions) { const v = normalisedVerb(a, seg.text); if (v) { verbs.push(v); objects.push(a.object ?? ""); } }
  } else if (reading) {
    fromRecord = true;
    for (const a of reading) { const v = normalisedVerb({ verb: a.verb, amount: a.amount, ...(a.text !== undefined ? { object: a.text } : {}) }, seg.text); if (v) { verbs.push(v); objects.push(a.text ?? ""); } }
  }
  const costActions = [...(seg.costActions ?? [])];
  let costRepeated = false, tapState = false;
  if (opts.credit) {
    // The clause's cost is paid, not performed (the card form's `cost` is apart from `steps`, spec 2.9): today derive also stores it as an action and an ability, and CF1 carries `cost`.
    for (const c of costActions) {
      const i = verbs.indexOf(VERB_ALIAS[c] ?? c);
      if (i >= 0) { verbs.splice(i, 1); objects.splice(i, 1); costRepeated = true; }
    }
    // A put's state ("put it onto the battlefield tapped"): the stored `tap` is that state, not an action. Keyed on the printed words, whatever the put's object.
    const puts = verbs.some((v) => v === "put" || v === "return" || v === "create" || v === "search");
    if (puts && PUT_TAPPED.test(seg.text)) {
      for (let i = verbs.length - 1; i >= 0; i--) if (verbs[i] === "tap" && !/^(?:target|all|each|every)\b/i.test(objects[i] ?? "")) { verbs.splice(i, 1); objects.splice(i, 1); tapState = true; }
    } else if (ENTERS_TAPPED.test(seg.text)) {
      // "This land enters tapped": the replacement is E4a's (it reads the land's own enters-tapped condition), the bare stored `tap` is no effect action.
      for (let i = verbs.length - 1; i >= 0; i--) if (verbs[i] === "tap" && /^(?:it|this|~|them)\b/i.test(objects[i] ?? "")) { verbs.splice(i, 1); objects.splice(i, 1); }
    }
  }
  // `""` abilities: the action lives only in `emits`.
  const known = new Set([...verbs, ...(opts.credit ? costActions.map((c) => VERB_ALIAS[c] ?? c) : [])]);
  const emitVerbs: string[] = [];
  for (const a of abs) {
    if (a.effect?.kind !== "") continue;
    for (const e of a.emits ?? []) {
      const own = EMIT_ACTION[e.verb];
      if (own) { if (!known.has(own)) { verbs.push(own); objects.push(""); known.add(own); emitVerbs.push(own); } continue; }
      const causes = EMIT_CAUSES[e.verb];
      if (causes && causes.some((c) => known.has(c))) continue; // event noise: an action in the clause explains it
      // The event of tapping untapped creatures as a COST ("Tap three untapped Zombies you control:"): the printed cost before the colon explains it.
      if ((e.verb === "taps" || e.verb === "tapped") && seg.cost && /\btap\b/i.test(seg.cost)) continue;
      let v = VERB_ALIAS[e.verb] ?? e.verb;
      if (v === "shuffle" && INTO_LIBRARY.test(seg.text)) v = "put:library";
      if (!known.has(v)) { verbs.push(v); objects.push(""); known.add(v); emitVerbs.push(v); }
    }
  }
  return { verbs, fromRecord, objects, emitVerbs, costRepeated, tapState };
}

/** Per action: its class under the table. Opponent-aimed drawback verbs are benefits to us; damage to ourselves is a drawback. */
/** The controller doing it themselves ("you may sacrifice"): the drawback stays ours even when another player also acts in the clause (Braids). */
const OWN_ACT: Readonly<Record<string, RegExp>> = { sacrifice: /\byou (?:may )?sacrifice\b/i, discard: /\byou (?:may )?discard\b/i, "lose-life": /\byou (?:may )?lose\b/i };
function actionClasses(verbs: readonly string[], objects: readonly string[], otherPerforms: boolean, text: string): Verdict[] {
  return verbs.map((v, i): Verdict => {
    const o = objects[i] ?? "";
    const aimedAway = OPPONENT_OBJECT.test(o);
    if (v === "deal-damage:self") return "drawback";
    if (v === "deal-damage") return "unknown";
    if (DRAWBACK_VERBS.has(v)) return aimedAway || (otherPerforms && !OWN_ACT[v]?.test(text)) ? "benefit" : "drawback";
    if (BENEFIT_VERBS.has(v)) return aimedAway ? "unknown" : "benefit";
    return "unknown";
  });
}
function classOf(verbs: readonly string[], objects: readonly string[], riders: number, otherPerforms: boolean, text: string): { cls: Verdict; holdsDrawback: boolean } {
  const cls = actionClasses(verbs, objects, otherPerforms, text);
  if (riders > 0) cls.push("drawback");
  const holdsDrawback = cls.includes("drawback");
  if (cls.length === 0) return { cls: "unknown", holdsDrawback };
  if (cls.every((c) => c === "benefit")) return { cls: "benefit", holdsDrawback };
  if (cls.every((c) => c === "drawback")) return { cls: "drawback", holdsDrawback };
  return { cls: "unknown", holdsDrawback };
}

// ---- who performs the action (CF2: "who", "chooser"; per-player choices are CF4's), found on the EFFECT text (a trigger's own subject "an opponent draws" is not the effect)

const WHO_RE = /\b(?:each (?:other )?(?:player|opponent)|target (?:player|opponent)|that player|an opponent|defending player|each of your opponents|its controller|their controller|that creature's controller|its owner)(?: who [^,.]*?)? (?:sacrifices|discards|draws|loses|gains|mills|searches|puts|returns|creates|shuffles|exiles|surveils|scries|untaps|reveals)\b/i;
/** An edict or a per-player choice: the performer chooses what is lost (spec 2.9: "seat choices", CF4: Fleshbag Marauder, Butcher of Malakir, Plaguecrafter, Grave Pact, Archon of Cruelty). */
const EDICT = /\b(?:each|every) (?:other )?(?:player|opponent) sacrifices\b|\b(?:target|that|defending) (?:player|opponent) sacrifices\b|\bsacrifices? [^.,;]*?\bof (?:their|his or her) choice\b/i;
const WHO_G = new RegExp(WHO_RE.source, "gi");
/** The step an action performed by another player needs, or null when none is performed by another or derive already carries it. A drain ("each opponent loses N life") is carried when derive has the
 *  player-life-loss ability on an opponent or on any player: its subject says who. */
function whoOf(seg: Clause, reading: ReadingAction[] | undefined, abs: readonly AbilityLike[]): { other: boolean; step: Step | null } {
  const effect = seg.abilityType === "triggered" ? seg.text.replace(/^(?:when|whenever|at)\b[^,]*,\s*/i, "") : seg.text;
  const other = reading?.filter((a) => a.actor !== undefined && (a.actor.scope === "each" || a.actor.scope === "target" || a.actor.scope === "that" || a.actor.control === "opp")) ?? [];
  const textVerbs = [...effect.matchAll(WHO_G)].map((m) => m[0].split(/\s+/).pop()!.toLowerCase());
  if (textVerbs.length === 0 && other.length === 0) return { other: false, step: null };
  if (EDICT.test(effect)) return { other: true, step: "CF4" };
  const drainOnly = textVerbs.every((v) => v === "loses") && other.every((a) => a.verb === "lose-life");
  const carried = abs.some((a) => a.effect?.kind === "player-life-loss" && (a.effect.subject?.control === "opp" || a.effect.subject?.control === "any"));
  return { other: true, step: drainOnly && carried ? null : "CF2" };
}

// ---- the order check

/** A printed word for a stored verb, to find where the clause says it. Only verbs a word identifies. */
const VERB_WORD: Readonly<Record<string, RegExp>> = {
  draw: /\bdraws?\b/i, discard: /\bdiscards?\b/i, sacrifice: /\bsacrifices?\b/i, "lose-life": /\bloses? [^.,;]*?life\b/i, "gain-life": /\bgains? [^.,;]*?life\b/i,
  search: /\bsearch(?:es)?\b/i, put: /\bputs?\b/i, return: /\breturns?\b/i, create: /\bcreates?\b/i, mill: /\bmills?\b/i, scry: /\bscry\b/i, surveil: /\bsurveil\b/i,
  untap: /\buntaps?\b/i, shuffle: /\bshuffles?\b/i, destroy: /\bdestroys?\b/i, exile: /\bexiles?\b/i, "add-mana": /\badd\b/i,
};

function orderCheck(storedVerbs: readonly string[], text: string, reading: ReadingAction[] | undefined): OrderCheck {
  if (storedVerbs.length < 2) return { comparable: false };
  if (reading && reading.length >= 2) {
    const printed = reading.map((a) => VERB_ALIAS[a.verb] ?? a.verb);
    const same = [...storedVerbs].sort().join() === [...printed].sort().join();
    if (same) return { comparable: true, source: "grammar", stored: [...storedVerbs], printed, same: storedVerbs.join() === printed.join() };
    return { comparable: false };
  }
  // The grammar did not read the card: find the printed position of each stored verb by its word (distinct verbs only).
  if (new Set(storedVerbs).size !== storedVerbs.length) return { comparable: false };
  const at: [string, number][] = [];
  for (const v of storedVerbs) {
    const re = VERB_WORD[v];
    const m = re ? re.exec(text) : null;
    if (!m) return { comparable: false };
    at.push([v, m.index]);
  }
  const printed = [...at].sort((a, b) => a[1] - b[1]).map((x) => x[0]);
  return { comparable: true, source: "words", stored: [...storedVerbs], printed, same: storedVerbs.join() === printed.join() };
}

const COUNTED = /\bwhere x is\b|\bequal to (?:the number|its|that|the total|their|your|twice|half)\b|\bx is the\b|\bthat many\b|\bthat much\b/i;
const DURATION = /\buntil end of turn\b|\bthis turn\b|\buntil your next turn\b|\buntil end of combat\b|\bfor as long as\b/i;
const KEYWORD_PARAM = /\{[^{}]+\}|\b\d+\b|\bX\b|—/;

// ---- CF3 fields no earlier step carries

function laterNeedsOf(text: string): string[] {
  const out: string[] = [];
  if (/\bas an additional cost\b/i.test(text)) out.push("additional-cost");
  if (/\brather than pay\b|\bwithout paying (?:its|their) mana cost\b/i.test(text)) out.push("alternative-cost");
  if (/\bonly once each turn\b|\bonce each turn\b|\bactivate only (?:once|as a sorcery)\b|\bonly as a sorcery\b/i.test(text)) out.push("timing-limit");
  return out;
}

// ---- self lost on the effect subject (CF1 supplies it from the grammar reading; spec 2.4a, Tireless Tracker)

function selfLost(seg: Clause, reading: ReadingAction[] | undefined, abs: readonly AbilityLike[]): boolean {
  if (!reading) return false;
  const costLeft = [...(seg.costActions ?? [])];
  let sawSelf = false;
  for (const r of reading) {
    const i = costLeft.indexOf(r.verb);
    if (i >= 0) { costLeft.splice(i, 1); continue; }
    if (r.object?.self === true) sawSelf = true;
  }
  if (!sawSelf) return false;
  const withSubject = abs.filter((a) => a.effect?.subject !== undefined);
  return withSubject.length > 0 && !withSubject.some((a) => a.effect?.subject?.self === true);
}

// ---------------------------------------------------------------------------------------------------------------------------------------------------------

export function classifyClause(card: CensusCardInput, seg: Clause, opts: CensusOptions = DEFAULT_OPTIONS): ClauseCensus {
  const abs = card.abilities.filter((a) => a.clause === seg.id);
  const stored = card.stored?.find((s) => s.id === seg.id);
  const reading = card.grammar?.readings?.[seg.id]?.actions;
  const rules = RULES_KINDS.has(seg.kind);
  const text = seg.text;

  const links: LinkRow[] = [];
  for (const [name, tokens] of linkTokens(text)) {
    const row = {
      name, tokens,
      derive: deriveCarries(name, abs),
      stored: storedCarries(name, stored?.actions ?? []),
      grammar: reading ? grammarCarries(name, reading) : false,
    };
    const carriedBy: LinkRow["carriedBy"] = name === "then" || row.derive ? "derive" : null;
    links.push({ ...row, carriedBy });
  }
  const reasons: Reason[] = [];
  const linkStepOf = new Map<LinkName, Step>();
  for (const l of links) {
    if (l.name === "then" || l.derive) continue;
    const step = linkStep(l.name, text, l, card.clauseSource);
    linkStepOf.set(l.name, step);
    l.carriedBy = step === "CF1" ? "CF1" : step === "CF2" ? "CF2" : null;
  }

  const isModalHeader = seg.kind === "modal";
  const acts: ActionsOfClause = isModalHeader ? { verbs: [], fromRecord: true, objects: [], emitVerbs: [], costRepeated: false, tapState: false } : actionsOf(seg, stored, reading, abs, opts);
  const coverage = coverageOf(opts);
  const actionsOutside = [...new Set(acts.verbs.filter((v) => !coverage.has(v)))];
  const e4aLand = opts.credit && rules && card.isLand === true && (seg.abilityType === "static" || seg.abilityType === undefined) && ENTERS_TAPPED.test(text);
  const trigVerbs = [...new Set(abs.flatMap((a) => a.trigger?.verbs ?? []))];
  const triggerOutside = seg.abilityType === "triggered" ? trigVerbs.filter((v) => !E5B_TRIGGER_VERBS.has(v)) : [];

  if (rules && !e4aLand) {
    const kindStep = KIND_STEP[seg.kind];
    if (kindStep) reasons.push({ text: `kind: ${seg.kind}`, step: kindStep });
    // Each uncarried link is its own step; the reason text groups the words by step.
    const byStep = new Map<Step, string[]>();
    for (const l of links) { const s = linkStepOf.get(l.name); if (s) byStep.set(s, [...(byStep.get(s) ?? []), ...l.tokens]); }
    for (const [step, words] of byStep) reasons.push({ text: `link: ${[...new Set(words)].join(", ")}`, step });
    if (opts.credit) {
      if (selfLost(seg, reading, abs)) reasons.push({ text: "derive: self on the effect subject", step: "CF1" });
      if (acts.costRepeated) reasons.push({ text: "derive: cost also stored as an action and an ability", step: "CF1" });
      if (acts.tapState && !(card.landFetch?.tapped === true)) reasons.push({ text: "derive: put state (tapped)", step: "grammar" });
      if (!isModalHeader) { const w = whoOf(seg, reading, abs).step; if (w) reasons.push({ text: "who: an action performed by another player", step: w }); }
      for (const n of laterNeedsOf(text)) reasons.push({ text: `later: ${n}`, step: "CF3" });
    }
    if (opts.bundling && !isModalHeader && new Set(abs.map((a) => `${a.kind}|${a.effect?.kind}|${(a.emits ?? []).map((e) => e.verb).sort().join(",")}`)).size >= 2) reasons.push({ text: `derive: one resolution split over ${abs.length} ability records`, step: "CF1" });
    if (opts.triggerGate && !isModalHeader && seg.abilityType === "triggered") {
      if (trigVerbs.length === 0) reasons.push({ text: "trigger: none derived", step: "trigger" });
      else if (triggerOutside.length > 0) reasons.push({ text: `trigger: ${triggerOutside.join(", ")}`, step: "trigger" });
    }
    if (!isModalHeader) {
      const ops = actionsOutside.filter((v) => STEP_OP.test(v)), units = actionsOutside.filter((v) => !STEP_OP.test(v));
      if (ops.length > 0) reasons.push({ text: `action: ${ops.join(", ")}`, step: "action" });
      if (units.length > 0) reasons.push({ text: `unit: ${units.join(", ")}`, step: "unit" });
      if (actionsOutside.length === 0) {
        if (acts.verbs.length === 0 && !acts.fromRecord) reasons.push({ text: "unit: no clause record", step: "unit" });
        else if (acts.verbs.length === 0 && seg.kind !== "mode" && !ENTERS_TAPPED.test(seg.text)) reasons.push({ text: "unit: none read", step: "unit" });
      }
    }
  }
  const worst = reasons.reduce((m, r) => Math.max(m, STEP_RANK[r.step]), 0);
  const executable = {
    now: rules && worst === 0,
    cf1: rules && worst <= LEVELS.cf1,
    cf12: rules && worst <= LEVELS.cf12,
  };
  const cls = (() => { const c = classOf(acts.verbs, acts.objects, abs.filter((a) => a.claimsNothing === "mana-rider" || a.claimsNothing === "self-loss").length, !isModalHeader && whoOf(seg, reading, abs).other, seg.text); return { class: c.cls, holdsDrawback: c.holdsDrawback }; })();
  const grammarComplete = card.grammar?.complete === true;
  const blocker = card.grammar?.blocker;
  return {
    id: seg.id, kind: seg.kind, ...(seg.abilityType ? { abilityType: seg.abilityType } : {}), text, rules,
    nAbilities: abs.length, emptyKindAbilities: abs.filter((a) => a.effect?.kind === "").length, sentences: sentenceCount(text), storedActions: stored?.actions?.length ?? 0,
    links, actions: acts.verbs, costActions: [...(seg.costActions ?? [])], actionsOutside,
    reasons, executable,
    step: worst === 0 ? "none" : STEP_OF_RANK.get(worst)!,
    emitActions: acts.emitVerbs, triggerOutside, e4aLand, duration: rules && DURATION.test(text),
    countedNoScaling: rules && COUNTED.test(text) && !abs.some((a) => (a.effect?.scaling !== undefined && a.effect.scaling !== "fixed") || a.count?.scalesWith !== undefined), ...cls,
    grammar: {
      complete: grammarComplete,
      ...(!grammarComplete && blocker?.clause === seg.id && blocker.phrase ? { stopsAt: blocker.phrase } : {}),
      clauseRead: reading !== undefined,
    },
    order: rules ? orderCheck(acts.verbs, text, reading) : { comparable: false },
    laterNeeds: rules ? laterNeedsOf(text) : [],
  };
}

export function classifyCard(card: CensusCardInput, extra: { unknownTriggers?: boolean; unclaimed?: boolean; unclaimedClauses?: readonly number[] } = {}, opts: CensusOptions = DEFAULT_OPTIONS): CardCensus {
  const clauses = card.segments.map((s) => classifyClause(card, s, opts));
  const rules = clauses.filter((c) => c.rules);
  const all = (lvl: Level): boolean => rules.length > 0 && rules.every((c) => c.executable[lvl]);
  const unhandled = rules.filter((c) => !c.executable.now);
  const worst = unhandled.reduce((m, c) => Math.max(m, c.reasons.reduce((n, r) => Math.max(n, STEP_RANK[r.step]), 0)), 0);
  const classes = new Set(unhandled.map((c) => c.class));
  return {
    name: card.name, clauses, hasRules: rules.length > 0,
    executable: { now: all("now"), cf1: all("cf1"), cf12: all("cf12") },
    step: rules.length === 0 || worst === 0 ? "none" : STEP_OF_RANK.get(worst)!,
    class: unhandled.length === 0 ? "none" : classes.size === 1 ? [...classes][0]! : "unknown",
    reasons: [...new Set(unhandled.flatMap((c) => c.reasons.map((r) => r.text)))],
    unknownTriggers: extra.unknownTriggers === true, unclaimed: extra.unclaimed === true, unclaimedClauses: [...(extra.unclaimedClauses ?? [])],
    refusedTrigger: card.abilities.some((a) => a.claimsNothing === "refused-trigger"),
    grammarComplete: card.grammar?.complete === true,
    keywordParams: card.segments.some((c) => c.kind === "keyword" && KEYWORD_PARAM.test(c.text)),
  };
}

// ---------------------------------------------------------------------------------------------------------------------------------------------------------
// The product sim's input: a `DeckCard`, which holds no `cardClauses.canonical` (only Mongo does).

/** What Mongo holds about a card beyond its printed text: the stored clause record (`cardClauses.canonical`, else `.clauses`) and the derived row's census fields. Read by `engine-census.ts` (E0) and by the precon build. */
export interface CensusRecords {
  stored?: readonly StoredClause[];
  derived?: { abilities?: readonly AbilityLike[]; clauseSource?: "grammar" | "model"; landFetch?: { tapped?: boolean }; unknownTriggers?: readonly unknown[]; unclaimed?: readonly unknown[] };
}
export interface CensusCardText { name: string; oracleText?: string; keywords?: readonly string[]; typeLine?: string }

/** The numeric clause ids of a card's `unclaimed` entries, sorted and distinct. */
export function unclaimedIds(entries: readonly unknown[] | undefined): number[] {
  const ids: number[] = [];
  for (const u of entries ?? []) {
    const c = (u as { clause?: unknown } | null)?.clause;
    // a number, or an all-digit string; never null, "", " 1", "1.5" (`Number("")` is 0, `Number(null)` is 0)
    if (typeof c === "number" && Number.isInteger(c) && c >= 0) ids.push(c);
    else if (typeof c === "string" && /^\d+$/.test(c)) ids.push(Number(c));
  }
  return [...new Set(ids)].sort((a, b) => a - b);
}

/** THE CARD-READING FUNCTION of the census (E0's loop body, factored out in E5c): the classifier's input and its second argument from a card's printed text and its records. With `stored` and `clauseSource` this is E0's verdict. */
export function censusOf(card: CensusCardText, rec: CensusRecords = {}): { input: CensusCardInput; extra: { unknownTriggers: boolean; unclaimed: boolean; unclaimedClauses: number[] }; /** The grammar reader threw on this card (its reading is `{complete: false}`); E0 reports the count. */ grammarThrew: boolean } {
  const text = card.oracleText ?? "", kw = [...(card.keywords ?? [])], tl = card.typeLine ?? "";
  let grammar: GrammarLike, grammarThrew = false;
  try { grammar = grammarClauseRecords({ name: card.name, oracleText: text, keywords: kw, typeLine: tl }) as unknown as GrammarLike; } catch { grammar = { complete: false }; grammarThrew = true; }
  const d = rec.derived;
  const input: CensusCardInput = {
    name: card.name, segments: segment(text, kw, tl), ...(rec.stored ? { stored: rec.stored } : {}), abilities: d?.abilities ?? [],
    ...(d?.clauseSource ? { clauseSource: d.clauseSource } : {}), ...(d?.landFetch ? { landFetch: d.landFetch } : {}), isLand: /\bLand\b/.test(tl), grammar,
  };
  return { input, extra: { unknownTriggers: (d?.unknownTriggers?.length ?? 0) > 0, unclaimed: (d?.unclaimed?.length ?? 0) > 0, unclaimedClauses: unclaimedIds(d?.unclaimed) }, grammarThrew };
}

/** The verdict of one card WITH its stored records: E0's, to the byte. */
export function classifyWith(card: CensusCardText, rec: CensusRecords, opts: CensusOptions = DEFAULT_OPTIONS): CardCensus {
  const { input, extra } = censusOf(card, rec);
  return classifyCard(input, extra, opts);
}

/** The census input a `DeckCard` can supply: segments from the printed text, the derived abilities and landFetch, the grammar reading. NO `stored` and no `clauseSource`: a verdict from this
 *  input is the STORED-FREE verdict, which can differ from E0's (a stored record carries links and actions the grammar may not; `engine-census.ts --stored-free` measures how often). */
export function censusInputOf(dc: DeckCard): CensusCardInput {
  return censusOf(dc.card, { derived: dc.tags ? { abilities: (dc.tags.abilities ?? []) as unknown as readonly AbilityLike[], ...(dc.tags.landFetch ? { landFetch: dc.tags.landFetch } : {}) } : undefined }).input;
}

/** `classifyCard`'s second argument, from a `DeckCard`'s tags. */
export function censusExtraOf(dc: DeckCard): { unknownTriggers: boolean; unclaimed: boolean; unclaimedClauses: number[] } {
  return { unknownTriggers: (dc.tags?.unknownTriggers?.length ?? 0) > 0, unclaimed: (dc.tags?.unclaimed?.length ?? 0) > 0, unclaimedClauses: unclaimedIds(dc.tags?.unclaimed) };
}
