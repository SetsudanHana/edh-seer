/** THE OBJECT FILTER, EVALUATED (spec 2.9 `ObjectFilter`, E5b; #1993): does one object satisfy a `SubjectFilter`? A CLOSED field list: `SubjectFilter` is open (about eighty keys, most of them the matcher's edge vocabulary), so a clause may carry a filter
 *  only when every key it uses is one the engine evaluates. `FILTER_CLASS` classes EVERY key of the schema as `evaluated` or `unhandled`; it is a `Record<keyof SubjectFilter, ...>`, so a key added to the schema fails the typecheck and `object.test.ts` until
 *  someone classes it (a filter silently read as satisfied is a silent wrong answer). `filterGaps` names the unhandled keys a filter uses, as `filter: <key>`, the reason vocabulary of `read.unread` and `unit-gaps.ts`.
 *
 *  Evaluated: self / other (the source itself), control, card types (type, notType, allTypes), subtypes (subtype, notSubtype), supertypes (legendary, basic, snow), token / nontoken, mana value, power and toughness against a number (`stats` with a `value`),
 *  colour (colors, notColors), tapped / untapped. `scope` is a QUANTIFIER (target, each, all): it says how many objects, not which, so no object fails it here; `clauses.ts` LIFTS it into `ClauseStep.scope` (and `target`, and the amount `all`) and reads nothing of it from the filter.
 *  Pure and browser-safe. */
import type { SubjectFilter } from "@edh-seer/tagger";

/** An object the engine can ask about: a permanent on the battlefield, a card in a zone, a spell on the stack. `controller` is the seat relative to the source's controller. */
export interface ObjectFacts {
  /** The object is the source of the ability itself ("this creature"). */
  isSelf: boolean;
  controller: "you" | "opp";
  /** Card types, lowercase ("creature", "land"). */
  types: readonly string[];
  /** Subtypes, lowercase ("elf", "forest"). */
  subtypes: readonly string[];
  /** Supertypes, lowercase ("legendary", "basic", "snow"). */
  supertypes: readonly string[];
  token: boolean;
  manaValue: number;
  /** Absent on an object that has none (a noncreature). A comparison against it fails. */
  power?: number;
  toughness?: number;
  /** Colours, as WUBRG letters or names, lowercase; empty is colourless. */
  colors: readonly string[];
  tapped: boolean;
}

/** A filter as the engine itself writes it (`more-triggers.ts` `askable`): `among` is satisfied by an object that satisfies ONE of its filters. No derived card holds the key, so nothing else can ask it. */
export type EngineFilter = SubjectFilter & { among?: readonly Partial<SubjectFilter>[] };

export type FilterClass = "evaluated" | "unhandled";

/** EVERY key of `SubjectFilter`, classed. `unhandled` keys are the matcher's edge vocabulary and the shapes no object test reads yet; a clause whose filter uses one is `unhandled: filter <key>`. */
export const FILTER_CLASS: Readonly<Record<keyof SubjectFilter, FilterClass>> = {
  ref: "unhandled", type: "evaluated", notType: "evaluated", notSubtype: "evaluated", notCast: "unhandled", entersTapped: "unhandled", restricted: "unhandled", transformed: "unhandled", umbrella: "unhandled",
  allTypes: "evaluated", subtype: "evaluated", colors: "evaluated", self: "evaluated", other: "evaluated", control: "evaluated", owner: "unhandled", edict: "unhandled", edictAll: "unhandled", token: "evaluated",
  chosenType: "unhandled", chosenKind: "unhandled", chosenNegated: "unhandled", chosenBy: "unhandled", chosenColor: "unhandled", selection: "unhandled", keeps: "unhandled", sharesTypeWith: "unhandled", notCommander: "unhandled",
  historic: "unhandled", outlaw: "unhandled", prepared: "unhandled", modified: "unhandled", combat: "unhandled", tapped: "evaluated", notColors: "evaluated", colorCount: "unhandled", allColors: "unhandled", snow: "evaluated",
  withoutDying: "unhandled", viaCraft: "unhandled", notMillAction: "unhandled", legendary: "evaluated", basic: "evaluated", keyword: "unhandled", notKeyword: "unhandled", commander: "unhandled", anyOf: "unhandled",
  uniqueName: "unhandled", multiples: "unhandled", named: "unhandled", abilityKind: "unhandled", paidWith: "unhandled", paidColors: "unhandled", unread: "unhandled", counter: "unhandled", hasCounter: "unhandled", status: "unhandled",
  notStatus: "unhandled", player: "unhandled", abilityOf: "unhandled", shares: "unhandled", history: "unhandled", nameRelation: "unhandled", notNamed: "unhandled", notFromZone: "unhandled", combatWith: "unhandled", except: "unhandled",
  targets: "unhandled", targetsOnly: "unhandled", condition: "unhandled", printedIn: "unhandled", otherThanRef: "unhandled", notZone: "unhandled", relation: "unhandled", copyOf: "unhandled", phase: "unhandled", zone: "unhandled",
  fromZone: "unhandled", scope: "evaluated", targetPlayer: "unhandled", stats: "evaluated",
  // The matcher attaches these to a PRODUCER's subject ("never authored by the LLM"): they are facts about an object, not a demand on one.
  power: "unhandled", toughness: "unhandled", manaValue: "unhandled",
};

/** The keys of a filter whose value says something (`null`, `undefined` and a `false` of a true-only flag say nothing). `tapped`, `token`, `legendary`, `basic` and `snow` carry a `false` that MEANS something (untapped, nontoken, nonlegendary ...). */
const FALSE_MEANS: ReadonlySet<string> = new Set(["tapped", "token", "legendary", "basic", "snow"]);
const used = (key: string, v: unknown): boolean => v !== undefined && v !== null && (v !== false || FALSE_MEANS.has(key));

/** `stats` the engine compares against a number: power, toughness or mana value against a stated `value`, or odd / even. A predicate that compares with another object (`vs`), a variable (X) or a total is not one. */
const statReadable = (p: NonNullable<SubjectFilter["stats"]>[number]): boolean => p.vs === undefined && p.variable !== true && (p as { total?: unknown }).total === undefined && (p.op === "odd" || p.op === "even" || typeof p.value === "number");

// CEILING: `spell` (a stack object) is refused as `filter: type spell` rather than evaluated: the engine has no stack objects in a filter yet. Measured 2026-12-17 over the 31,295 derived cards: 19 clauses that would otherwise compile.
/** The card types a `type` / `allTypes` / `notType` value may name, and `permanent`, which stands for the permanent types. Any other value (`spell`, `card`, an unknown word) is `filter: type <value>`: `spell` is a stack object, not a card type, and nothing here knows the stack. */
export const CARD_TYPES: ReadonlySet<string> = new Set(["artifact", "battle", "creature", "enchantment", "instant", "kindred", "land", "planeswalker", "sorcery", "tribal"]);
export const PERMANENT_TYPES: readonly string[] = ["artifact", "battle", "creature", "enchantment", "land", "planeswalker"];
const typeValues = (f: SubjectFilter): string[] => [...(Array.isArray(f.type) ? f.type : f.type === undefined ? [] : [f.type]), ...(f.allTypes ?? []), ...(f.notType ?? [])];
const typeKnown = (t: string): boolean => CARD_TYPES.has(t.toLowerCase()) || t.toLowerCase() === "permanent";

/** OF A CREATURE TYPE WE CHOOSE, and of nothing else that is chosen: not the types left over, a land type or an opponent's choice. */
export const isOfChosenType = (f: SubjectFilter): boolean => f.chosenType === true && f.chosenKind === "creature-type" && f.chosenNegated === undefined && f.chosenBy === undefined && f.subtype === undefined;
/** `filter: <key>` for every key the filter uses that the engine does not evaluate, in key order, distinct. A `stats` predicate it cannot compare is `filter: stats`. `ref: sentence` ("it", the step order) is no demand. */
export function filterGaps(f: SubjectFilter | null | undefined): string[] {
  if (f === undefined || f === null) return [];
  const out: string[] = [];
  for (const [k, v] of Object.entries(f)) {
    if (!used(k, v)) continue;
    if (k === "ref" && v === "sentence") continue;
    if (k === "among") { for (const part of v as SubjectFilter[]) out.push(...filterGaps(part).filter((g) => !out.includes(g))); continue; }
    const cls = FILTER_CLASS[k as keyof SubjectFilter];
    if (cls !== "evaluated") out.push(`filter: ${k}`);
    else if (k === "stats" && !(v as NonNullable<SubjectFilter["stats"]>).every(statReadable)) out.push("filter: stats");
  }
  for (const t of typeValues(f)) { const r = `filter: type ${t.toLowerCase()}`; if (!typeKnown(t) && !out.includes(r)) out.push(r); }
  return out;
}

const lc = (xs: readonly string[]): string[] => xs.map((x) => x.toLowerCase());
const asList = (x: string | string[] | undefined): string[] => (x === undefined ? [] : Array.isArray(x) ? x : [x]);
const WUBRG: Readonly<Record<string, string>> = { w: "white", u: "blue", b: "black", r: "red", g: "green", c: "colorless" };
const colourName = (c: string): string => WUBRG[c.toLowerCase()] ?? c.toLowerCase();

function statHolds(p: NonNullable<SubjectFilter["stats"]>[number], o: ObjectFacts): boolean {
  const v = p.metric === "power" ? o.power : p.metric === "toughness" ? o.toughness : o.manaValue;
  if (v === undefined) return false;
  switch (p.op) {
    case "odd": return Math.abs(v) % 2 === 1;
    case "even": return v % 2 === 0;
    case "lte": return v <= p.value!;
    case "gte": return v >= p.value!;
    case "lt": return v < p.value!;
    case "gt": return v > p.value!;
    case "eq": return v === p.value!;
  }
}

const GAP_FREE = new WeakMap<SubjectFilter, boolean>();
/** Does `o` satisfy `f`? Every evaluated key must hold (they are ANDed). A filter with an unhandled key does not satisfy anything: the caller refuses the clause at compile time (`filterGaps`), and this never reads such a key as met. */
export function objectSatisfies(f: SubjectFilter, o: ObjectFacts): boolean {
  // SPEED (#1993): whether a filter has an unhandled key is read off the filter alone, so it is asked once per filter object and kept (weakly: it goes with the filter). A filter is never written to once it is made (a unit's own, or a copy the compile made of one).
  let whole = GAP_FREE.get(f);
  if (whole === undefined) { whole = filterGaps(f).length === 0; GAP_FREE.set(f, whole); }
  if (!whole) return false;
  if (f.self === true && !o.isSelf) return false;
  if (f.other === true && o.isSelf) return false;
  if (f.control === "you" && o.controller !== "you") return false;
  if (f.control === "opp" && o.controller !== "opp") return false;
  // SPEED (#1993): the lists of a question are made only when the filter asks it (most name one or two keys, and this is asked of every permanent out).
  if (f.type !== undefined || f.allTypes !== undefined || f.notType !== undefined) {
    const types = lc(o.types);
    const wantTypes = lc(asList(f.type));
    // `type` is an OR ("instant or sorcery"); `allTypes` is an AND ("artifact creature"). `permanent` is any permanent type.
    const hasType = (t: string): boolean => (t === "permanent" ? PERMANENT_TYPES.some((p) => types.includes(p)) : types.includes(t));
    if (wantTypes.length > 0 && !wantTypes.some(hasType)) return false;
    if (f.allTypes !== undefined && !lc(f.allTypes).every(hasType)) return false;
    if (f.notType !== undefined && lc(f.notType).some(hasType)) return false;
  }
  if (f.subtype !== undefined || f.notSubtype !== undefined) {
    const subs = lc(o.subtypes);
    const wantSubs = lc(asList(f.subtype));
    if (wantSubs.length > 0 && !wantSubs.some((t) => subs.includes(t))) return false;
    if (f.notSubtype !== undefined && lc(f.notSubtype).some((t) => subs.includes(t))) return false;
  }
  if (f.legendary !== undefined || f.basic !== undefined || f.snow !== undefined) {
    const sup = lc(o.supertypes);
    for (const [key, flag] of [["legendary", f.legendary], ["basic", f.basic], ["snow", f.snow]] as const) if (flag !== undefined && sup.includes(key) !== flag) return false;
  }
  if (typeof f.token === "boolean" && o.token !== f.token) return false;
  if (typeof f.tapped === "boolean" && o.tapped !== f.tapped) return false;
  if (f.colors !== undefined || f.notColors !== undefined) {
    const cols = o.colors.map(colourName);
    // `colors` is an OR ("a red or green creature"), the way `type` is; `notColors` excludes each.
    if (f.colors !== undefined && f.colors.length > 0 && !f.colors.map(colourName).some((c) => cols.includes(c))) return false;
    if (f.notColors !== undefined && f.notColors.map(colourName).some((c) => cols.includes(c))) return false;
  }
  for (const p of f.stats ?? []) if (!statHolds(p, o)) return false;
  const among = (f as EngineFilter).among;
  if (among !== undefined && !among.some((part) => objectSatisfies(part as SubjectFilter, o))) return false;
  return true;
}
