/** THE ENGINE CENSUS'S PURE HALF (sim event-engine redesign, unit E0 = CF0; #1995). No Mongo, no file I/O: `engine-census.ts` reads, this file judges.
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
import type { Clause } from "@edh-seer/tagger";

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

export function classifyCard(card: CensusCardInput, extra: { unknownTriggers?: boolean; unclaimed?: boolean } = {}, opts: CensusOptions = DEFAULT_OPTIONS): CardCensus {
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
    unknownTriggers: extra.unknownTriggers === true, unclaimed: extra.unclaimed === true,
    refusedTrigger: card.abilities.some((a) => a.claimsNothing === "refused-trigger"),
    grammarComplete: card.grammar?.complete === true,
    keywordParams: card.segments.some((c) => c.kind === "keyword" && KEYWORD_PARAM.test(c.text)),
  };
}

// ---------------------------------------------------------------------------------------------------------------------------------------------------------
// Population statistics.

/** The advisor's quantile (floor index), so a per-deck figure compares with theirs. */
export function quantile(sorted: readonly number[], p: number): number {
  if (sorted.length === 0) return NaN;
  return sorted[Math.floor((sorted.length - 1) * p)]!;
}
export interface Spread { min: number; p25: number; median: number; p75: number; max: number }
export function spread(values: readonly number[]): Spread {
  const s = [...values].sort((a, b) => a - b);
  return { min: s[0] ?? NaN, p25: quantile(s, 0.25), median: quantile(s, 0.5), p75: quantile(s, 0.75), max: s[s.length - 1] ?? NaN };
}

export interface PopCard { id: string; name: string; isLand: boolean; decks: number; census: CardCensus }
export interface PopDeck { id: string; cardIds: string[] }

export interface WorklistRow { id: string; name: string; decks: number; step: Step; class: Verdict; reasons: string[] }

/** Per deck: the share of its distinct nonland cards with rules text that are executable at each level; the drawback-unhandled share beside it. */
export function deckShares(decks: readonly PopDeck[], byId: ReadonlyMap<string, PopCard>): { perDeck: { id: string; n: number; now: number; cf1: number; cf12: number; drawbackUnhandled: number; linkUncarried: number }[]; spreads: Record<"now" | "cf1" | "cf12" | "drawbackUnhandled" | "linkUncarried", Spread> } {
  const perDeck = decks.map((d) => {
    const cards = [...new Set(d.cardIds)].map((id) => byId.get(id)).filter((c): c is PopCard => c !== undefined && !c.isLand && c.census.hasRules);
    const n = cards.length;
    const share = (f: (c: PopCard) => boolean): number => (n === 0 ? 0 : cards.filter(f).length / n);
    return {
      id: d.id, n,
      now: share((c) => c.census.executable.now), cf1: share((c) => c.census.executable.cf1), cf12: share((c) => c.census.executable.cf12),
      drawbackUnhandled: share((c) => c.census.clauses.some((k) => k.rules && !k.executable.now && k.holdsDrawback)),
      linkUncarried: share((c) => c.census.clauses.some((k) => k.links.some((l) => l.carriedBy !== "derive"))),
    };
  });
  const sp = (k: "now" | "cf1" | "cf12" | "drawbackUnhandled" | "linkUncarried"): Spread => spread(perDeck.map((p) => p[k]));
  return { perDeck, spreads: { now: sp("now"), cf1: sp("cf1"), cf12: sp("cf12"), drawbackUnhandled: sp("drawbackUnhandled"), linkUncarried: sp("linkUncarried") } };
}

/** Every card not executable now, by deck weight (then name). `step` is when it first becomes executable. */
export function worklist(cards: readonly PopCard[]): WorklistRow[] {
  return cards
    .filter((c) => c.census.hasRules && !c.census.executable.now)
    .map((c): WorklistRow => ({ id: c.id, name: c.name, decks: c.decks, step: c.census.step as Step, class: c.census.class === "none" ? "unknown" : c.census.class, reasons: c.census.reasons }))
    .sort((a, b) => b.decks - a.decks || (a.name < b.name ? -1 : 1));
}

export interface LinkTableRow { link: LinkName; printed: number; derive: number; stored: number; grammar: number; grammarReads: number; uncarried: number }
export interface Counts { [k: string]: number }

/** The clause-level tables over the whole population (each distinct card once). */
export function clauseTables(cards: readonly PopCard[]): {
  segKinds: Counts; clauses: number; rulesClauses: number; multiAbility: number; abilitiesInMulti: number; multiSentence: number;
  linkTable: LinkTableRow[]; clausesWithLink: number; clausesLinkUncarried: number; cardsLinkUncarried: number;
  byClass: Record<Verdict, number>; holdsDrawbackUnhandled: number; unhandledNow: number; reasonCounts: Counts; actionOutsideCounts: Counts; stepCounts: Counts;
  order: { comparable: number; differs: number; grammar: { comparable: number; differs: number }; words: { comparable: number; differs: number }; examples: string[] };
  levels: Record<Level, { clauses: number; cards: number }>; laterNeeds: Counts;
  /** Clauses whose stored action is `other`, by the first 46 characters of their text (clauses, deck slots). */
  otherByText: Record<string, { clauses: number; slots: number }>;
} {
  const segKinds: Counts = {};
  let clauses = 0, rulesClauses = 0, multiAbility = 0, abilitiesInMulti = 0, multiSentence = 0, clausesWithLink = 0, clausesLinkUncarried = 0, cardsLinkUncarried = 0, unhandledNow = 0;
  const lt = new Map<LinkName, LinkTableRow>(LINK_NAMES.map((l) => [l, { link: l, printed: 0, derive: 0, stored: 0, grammar: 0, grammarReads: 0, uncarried: 0 }]));
  const byClass: Record<Verdict, number> = { benefit: 0, drawback: 0, unknown: 0 };
  let holdsDrawbackUnhandled = 0;
  const reasonCounts: Counts = {}, actionOutsideCounts: Counts = {}, stepCounts: Counts = {}, laterNeeds: Counts = {};
  const order = { comparable: 0, differs: 0, grammar: { comparable: 0, differs: 0 }, words: { comparable: 0, differs: 0 }, examples: [] as string[] };
  const levels: Record<Level, { clauses: number; cards: number }> = { now: { clauses: 0, cards: 0 }, cf1: { clauses: 0, cards: 0 }, cf12: { clauses: 0, cards: 0 } };
  const otherByText: Record<string, { clauses: number; slots: number }> = {};
  const bump = (o: Counts, k: string): void => { o[k] = (o[k] ?? 0) + 1; };
  for (const c of cards) {
    let cardUncarried = false;
    for (const lv of Object.keys(LEVELS) as Level[]) if (c.census.hasRules && c.census.executable[lv]) levels[lv].cards++;
    for (const k of c.census.clauses) {
      bump(segKinds, k.kind);
      if (k.kind === "ability" || k.kind === "mode" || k.kind === "chapter" || k.kind === "granted") clauses++;
      if (!k.rules) continue;
      rulesClauses++;
      for (const lv of Object.keys(LEVELS) as Level[]) if (k.executable[lv]) levels[lv].clauses++;
      if (k.nAbilities >= 2) { multiAbility++; abilitiesInMulti += k.nAbilities; }
      if (k.sentences >= 2) multiSentence++;
      let anyLink = false, anyUncarried = false;
      for (const l of k.links) {
        anyLink = true;
        const row = lt.get(l.name)!;
        row.printed++; if (l.derive && l.name !== "then") row.derive++; if (l.stored) row.stored++; if (l.grammar) row.grammar++; if (k.grammar.clauseRead) row.grammarReads++;
        if (l.name !== "then" && !l.derive) { row.uncarried++; anyUncarried = true; }
      }
      if (anyLink) clausesWithLink++;
      if (anyUncarried) { clausesLinkUncarried++; cardUncarried = true; }
      if (!k.executable.now) {
        unhandledNow++; byClass[k.class]++; if (k.holdsDrawback) holdsDrawbackUnhandled++; bump(stepCounts, k.step);
        for (const r of k.reasons) bump(reasonCounts, r.text.split(":")[0]!);
        for (const v of k.actionsOutside) bump(actionOutsideCounts, k.emitActions.includes(v) ? `${v} (event)` : v);
      }
      for (const n of k.laterNeeds) bump(laterNeeds, n);
      if (k.actions.includes("other")) { const t = k.text.toLowerCase().replace(/\d+/g, "N").slice(0, 46); const e = (otherByText[t] ??= { clauses: 0, slots: 0 }); e.clauses++; e.slots += c.decks; }
      if (k.order.comparable) {
        order.comparable++; const src = k.order.source!; order[src].comparable++;
        if (!k.order.same) { order.differs++; order[src].differs++; if (order.examples.length < 15) order.examples.push(`${c.name}: stored ${k.order.stored!.join(">")} | printed ${k.order.printed!.join(">")} (${src})`); }
      }
    }
    if (cardUncarried) cardsLinkUncarried++;
  }
  return { segKinds, clauses, rulesClauses, multiAbility, abilitiesInMulti, multiSentence, linkTable: [...lt.values()], clausesWithLink, clausesLinkUncarried, cardsLinkUncarried, byClass, holdsDrawbackUnhandled, unhandledNow, reasonCounts, actionOutsideCounts, stepCounts, order, levels, laterNeeds, otherByText };
}

// ---------------------------------------------------------------------------------------------------------------------------------------------------------
// Ability-level figures (the advisor's r3 and revision 1's), over the distinct cards of the population.

export interface AbilityFigures {
  abilities: number; emptyKind: number; cardsWithEmptyKind: number; emitsOfEmpty: Counts;
  optionalAbilities: number; storedOptionalActions: number; mayClauses: number; mayStored: number; mayDerive: number;
  oppTriggerVerbs: Counts; oppTriggerCards: number; anyControlCards: number; selfCastTriggers: number; selfCastTriggerCards: number;
  ownDrawClauses: number; ownDrawWithOutsideSibling: number; selfLoss: number; manaRider: number; refusedTrigger: number;
  cardsUnknownTriggers: number; cardsUnclaimed: number;
}
/** Effect kinds E5b's revision-1 list names (draw, mana, tutor, tokens, counters, life, mill, recursion): a sibling outside it is "out of list". Revision 1's measure was by Effect.kind; this is the one place that is. */
const REV1_EFFECT_LIST: ReadonlySet<string> = new Set(["draw-card", "mana-generation", "search", "token-generation", "counter-placement", "life-gain", "player-life-loss", "mill", "graveyard-recursion", "untap", "enters-with-counters"]);
const ANY_CONTROL_VERBS: ReadonlySet<string> = new Set(["cast", "draw", "upkeep", "end-step", "begin-combat", "land-play"]);

export interface FigureCard { id: string; abilities: readonly AbilityLike[]; stored?: readonly StoredClause[]; census: CardCensus }
export function abilityFigures(cards: readonly FigureCard[]): AbilityFigures {
  const f: AbilityFigures = {
    abilities: 0, emptyKind: 0, cardsWithEmptyKind: 0, emitsOfEmpty: {}, optionalAbilities: 0, storedOptionalActions: 0, mayClauses: 0, mayStored: 0, mayDerive: 0,
    oppTriggerVerbs: {}, oppTriggerCards: 0, anyControlCards: 0, selfCastTriggers: 0, selfCastTriggerCards: 0,
    ownDrawClauses: 0, ownDrawWithOutsideSibling: 0, selfLoss: 0, manaRider: 0, refusedTrigger: 0, cardsUnknownTriggers: 0, cardsUnclaimed: 0,
  };
  for (const c of cards) {
    let empty = false, opp = false, anyCtl = false, selfCast = false;
    for (const a of c.abilities) {
      f.abilities++;
      if (a.optional === true) f.optionalAbilities++;
      if (a.claimsNothing === "self-loss") f.selfLoss++;
      if (a.claimsNothing === "mana-rider") f.manaRider++;
      if (a.claimsNothing === "refused-trigger") f.refusedTrigger++;
      if (a.effect?.kind === "") { f.emptyKind++; empty = true; for (const e of a.emits ?? []) f.emitsOfEmpty[e.verb] = (f.emitsOfEmpty[e.verb] ?? 0) + 1; }
      if (a.kind === "triggered") {
        const verbs = a.trigger?.verbs ?? [];
        if (a.trigger?.subject?.control === "opp") { opp = true; for (const v of verbs) f.oppTriggerVerbs[v] = (f.oppTriggerVerbs[v] ?? 0) + 1; }
        if (a.trigger?.subject?.control === "any" && verbs.some((v) => ANY_CONTROL_VERBS.has(v))) anyCtl = true;
        if (verbs.includes("cast") && a.trigger?.subject?.self === true) { f.selfCastTriggers++; selfCast = true; }
      }
    }
    for (const s of c.stored ?? []) for (const a of s.actions ?? []) if (a.optional === true) f.storedOptionalActions++;
    if (empty) f.cardsWithEmptyKind++;
    if (opp) f.oppTriggerCards++;
    if (anyCtl) f.anyControlCards++;
    if (selfCast) f.selfCastTriggerCards++;
    if (c.census.unknownTriggers) f.cardsUnknownTriggers++;
    if (c.census.unclaimed) f.cardsUnclaimed++;
    // Own-draw clauses: a clause with a draw-card ability of ours; its siblings are the clause's other abilities.
    const byClause = new Map<number, AbilityLike[]>();
    for (const a of c.abilities) if (a.clause !== undefined) byClause.set(a.clause, [...(byClause.get(a.clause) ?? []), a]);
    for (const abs of byClause.values()) {
      if (!abs.some((a) => a.effect?.kind === "draw-card" && a.effect.subject?.control !== "opp")) continue;
      f.ownDrawClauses++;
      if (abs.some((a) => !REV1_EFFECT_LIST.has(a.effect?.kind ?? ""))) f.ownDrawWithOutsideSibling++;
    }
    for (const k of c.census.clauses) {
      const may = k.links.find((l) => l.name === "may");
      if (!may || !k.rules) continue;
      f.mayClauses++; if (may.stored) f.mayStored++; if (may.derive) f.mayDerive++;
    }
  }
  return f;
}

/** The headline over a set of classified cards: clauses (of rules clauses) and cards (with rules text) executable at each level. */
export interface Headline { rulesClauses: number; rulesCards: number; now: { clauses: number; cards: number }; cf1: { clauses: number; cards: number }; cf12: { clauses: number; cards: number } }
export function headline(cards: readonly CardCensus[]): Headline {
  const h: Headline = { rulesClauses: 0, rulesCards: 0, now: { clauses: 0, cards: 0 }, cf1: { clauses: 0, cards: 0 }, cf12: { clauses: 0, cards: 0 } };
  for (const c of cards) {
    if (c.hasRules) { h.rulesCards++; for (const l of ["now", "cf1", "cf12"] as const) if (c.executable[l]) h[l].cards++; }
    for (const k of c.clauses) if (k.rules) { h.rulesClauses++; for (const l of ["now", "cf1", "cf12"] as const) if (k.executable[l]) h[l].clauses++; }
  }
  return h;
}

// ---------------------------------------------------------------------------------------------------------------------------------------------------------
// Which outside verb buys what (E5b's verb list is the owner's decision), CF2's composition, and CF3-CF5 sizing.

interface ClauseInfo { w: number; hard: boolean; out: readonly string[]; trig: readonly string[] }
function infoOf(k: ClauseCensus): ClauseInfo {
  let w = 0, hard = false;
  for (const r of k.reasons) {
    const rank = STEP_RANK[r.step];
    if (rank <= STEP_RANK.grammar) w = Math.max(w, rank);
    else if (r.step === "kind" || r.text === "unit: none read" || r.text === "unit: no clause record" || r.text === "trigger: none derived") hard = true;
  }
  return { w, hard, out: k.e4aLand ? [] : k.actionsOutside, trig: k.triggerOutside };
}
export interface Gain { clauses: number; cards: number; slots: number }
export interface GainRow extends Gain { verb: string }
export interface MarginalLevel { base: Gain; totals: Gain; rows: GainRow[]; greedy: GainRow[]; all: Gain; triggerRows: GainRow[]; groups: { action: Gain; unit: Gain; both: Gain } }

/** For each level: what is executable with no outside verb added (base), what each outside action verb adds ALONE (rows, by deck-slot gain), a greedy cumulative order by deck slots, and everything added.
 *  `triggerRows` is the same for one trigger verb outside E5b's trigger list. A clause with a hard reason (a unit nobody builds, no clause record, no derived trigger) is never cleared. */
export function marginalGains(cards: readonly PopCard[], greedySteps = 14): Record<Level, MarginalLevel> {
  const rc = cards.filter((c) => c.census.hasRules).map((c) => ({ decks: c.decks, cl: c.census.clauses.filter((k) => k.rules).map(infoOf) }));
  const totals: Gain = { clauses: rc.reduce((n, c) => n + c.cl.length, 0), cards: rc.length, slots: rc.reduce((n, c) => n + c.decks, 0) };
  const actionVerbs = new Set<string>(), trigVerbs = new Set<string>();
  for (const c of rc) for (const k of c.cl) { for (const v of k.out) actionVerbs.add(v); for (const v of k.trig) trigVerbs.add(v); }
  const score = (L: number, addA: ReadonlySet<string>, addT: ReadonlySet<string>): Gain => {
    let clauses = 0, nCards = 0, slots = 0;
    for (const c of rc) {
      let all = true;
      for (const k of c.cl) {
        if (!k.hard && k.w <= L && k.out.every((v) => addA.has(v)) && k.trig.every((v) => addT.has(v))) clauses++; else all = false;
      }
      if (all) { nCards++; slots += c.decks; }
    }
    return { clauses, cards: nCards, slots };
  };
  const none = new Set<string>();
  const out = {} as Record<Level, MarginalLevel>;
  for (const lv of Object.keys(LEVELS) as Level[]) {
    const L = LEVELS[lv];
    const base = score(L, none, none);
    const gain = (g: Gain): Gain => ({ clauses: g.clauses - base.clauses, cards: g.cards - base.cards, slots: g.slots - base.slots });
    const rows = [...actionVerbs].map((v): GainRow => ({ verb: v, ...gain(score(L, new Set([v]), none)) })).filter((r) => r.clauses > 0).sort((a, b) => b.slots - a.slots || b.clauses - a.clauses || (a.verb < b.verb ? -1 : 1));
    const triggerRows = [...trigVerbs].map((v): GainRow => ({ verb: v, ...gain(score(L, none, new Set([v]))) })).filter((r) => r.clauses > 0).sort((a, b) => b.slots - a.slots || (a.verb < b.verb ? -1 : 1));
    const added = new Set<string>();
    const greedy: GainRow[] = [];
    for (let i = 0; i < greedySteps; i++) {
      let best: { v: string; g: Gain } | undefined;
      for (const v of actionVerbs) { if (added.has(v)) continue; const g = score(L, new Set([...added, v]), none); if (!best || g.slots > best.g.slots || (g.slots === best.g.slots && g.clauses > best.g.clauses)) best = { v, g }; }
      if (!best) break;
      added.add(best.v);
      greedy.push({ verb: best.v, ...best.g });
    }
    const act = new Set([...actionVerbs].filter((v) => STEP_OP.test(v))), uni = new Set([...actionVerbs].filter((v) => !STEP_OP.test(v)));
    out[lv] = { base, totals, rows, greedy, all: score(L, actionVerbs, trigVerbs), triggerRows, groups: { action: score(L, act, none), unit: score(L, uni, none), both: score(L, actionVerbs, none) } };
  }
  return out;
}

/** What holds the cards whose first step is CF2: who alone, an own link by word, or both. */
export function cf2Composition(cards: readonly PopCard[]): { key: string; cards: number; slots: number; examples: string[] }[] {
  const g = new Map<string, { cards: number; slots: number; examples: string[] }>();
  for (const c of cards) {
    if (c.census.step !== "CF2") continue;
    const keys = new Set<string>();
    for (const k of c.census.clauses) {
      if (!k.rules || k.executable.cf1) continue;
      for (const r of k.reasons) {
        if (r.step !== "CF2") continue;
        if (r.text.startsWith("who")) keys.add("who");
        else keys.add(`link: ${k.links.filter((l) => l.carriedBy === "CF2").map((l) => l.name).join("+")}`);
      }
    }
    const key = [...keys].sort().join(" & ");
    const e = g.get(key) ?? { cards: 0, slots: 0, examples: [] };
    e.cards++; e.slots += c.decks; if (e.examples.length < 4) e.examples.push(c.name);
    g.set(key, e);
  }
  return [...g].map(([key, v]) => ({ key, ...v })).sort((a, b) => b.slots - a.slots);
}

/** CF3-CF5 are not sized by this census. Reported only, among the clauses (and cards) executable at each level: printed counted amounts with no scaling record, printed durations, cards holding a parameterised keyword. */
export function laterSizing(cards: readonly PopCard[]): Record<Level, { countedNoScaling: number; duration: number; keywordCards: number }> {
  const out = {} as Record<Level, { countedNoScaling: number; duration: number; keywordCards: number }>;
  for (const lv of Object.keys(LEVELS) as Level[]) {
    let countedNoScaling = 0, duration = 0, keywordCards = 0;
    for (const c of cards) {
      if (!c.census.hasRules) continue;
      for (const k of c.census.clauses) if (k.rules && k.executable[lv]) { if (k.countedNoScaling) countedNoScaling++; if (k.duration) duration++; }
      if (c.census.executable[lv] && c.census.keywordParams) keywordCards++;
    }
    out[lv] = { countedNoScaling, duration, keywordCards };
  }
  return out;
}
