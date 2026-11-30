/** PER-ROLE FACTS ON THE NAME INDEX (#1866), the leaf a client imports: wire shape, codes and decoder.
 *  Nothing here imports the engine, so the Functions build and the browser can read it. The encoder is
 *  `roleFacts` in quality.ts, which reads `ingredients()`.
 *
 *  Only SHOWN facts. No percentile, no score: the role lists order on these (owner rulings 41 and 47).
 *  Rate is the raw floor-ceiling per mana in the card's own family, never compared across families. */
import type { RateFamily, RateSpan } from "./rate.js";

/** WIRE FORMAT, append only: a rate family's index in a row's rate list. */
export const RATE_FAMILY_CODES: readonly RateFamily[] = [
  "cards", "damage", "mana", "life", "life-loss", "mill", "tokens", "counters", "search", "recursion", "untap", "flicker", "copies",
];

/** One role's facts: `[repeats, cost, timing, rate?]`, aligned index-for-index with the entry's `r`.
 *  `null` = defined for the role but not read (a whole-slot `null` in `f` = the role defines no facts: `lands`); a missing rate slot = the role defines no rate.
 *  Rate rows are `[familyCode, ...RateSpan]`. Repeats class 0 once < 1 per cycle < 2 per turn < 3
 *  unbounded trigger < 4 at will; timing 0 sorcery < 1 trigger/static < 2 instant. */
export type RoleFactsWire = [repeats: number | null, cost: number | null, timing: number | null, rate?: (number | null)[][] | null];

export const NOT_READ = "not read" as const;
export type NotRead = typeof NOT_READ;

export interface RoleFacts {
  repeats: number | NotRead;
  cost: number | NotRead;
  timing: number | NotRead;
  /** Absent when the role defines no rate; "not read" when it does and the card has none. */
  rate?: NotRead | { family: RateFamily; span: RateSpan }[];
}

const read = (v: number | null | undefined): number | NotRead => (typeof v === "number" ? v : NOT_READ);

/** Decode a name-index entry's `f` against its `r`: role code -> facts. An entry with no `f` (a cached
 *  index from before it existed) decodes to an empty map: no facts, never a guess. */
export function decodeRoleFacts(row: { r?: number[]; f?: (RoleFactsWire | null)[] }): Map<number, RoleFacts> {
  const out = new Map<number, RoleFacts>();
  if (!row.r || !row.f) return out;
  row.r.forEach((code, i) => {
    const w = row.f![i];
    if (!w) return;
    const facts: RoleFacts = { repeats: read(w[0]), cost: read(w[1]), timing: read(w[2]) };
    if (w.length > 3) {
      facts.rate = w[3] == null ? NOT_READ : w[3].map((x) => ({ family: RATE_FAMILY_CODES[x[0]!]!, span: x.slice(1) as unknown as RateSpan }));
    }
    out.set(code, facts);
  });
  return out;
}

/** THE REPEATS CLASS IN PLAIN WORDS (#1868), index = the wire code (`frequencyOf`): 0 once < 1 a {T} activation < 2 per turn
 *  < 3 a repeatable trigger OR a lasting (static/continuous) effect < 4 an activation with no {T}, at will. Class 3 covers
 *  Lightning Greaves's static abilities, so it never says "triggers"; class 1 never says "cycle" (a keyword to a player). */
export const REPEATS_WORDS: readonly string[] = ["once", "once each time it untaps", "once each turn", "no set limit (a trigger or a lasting effect)", "as often as you can pay"];

/** [verb, singular, plural] per rate family, for the families a role defines a rate in; any other family reads "makes N <family>".
 *  CARDS ARE NET OF WHAT IS GIVEN BACK (`rate.ts`: Big Score draws 2 and discards 1), so the verb is what reaches the hand. */
const RATE_WORDS: Partial<Record<RateFamily, [string, string, string]>> = {
  mana: ["makes", "mana", "mana"],
  cards: ["adds", "card to your hand", "cards to your hand"],
  search: ["finds", "card", "cards"],
  damage: ["deals", "damage", "damage"],
};

const manaWords = (n: number): string => (n === 0 ? "no mana" : `${n} mana`);

/** ONE RATE ROW AS A PHRASE: "makes 1–2 mana for 2 mana". The floor is priced with the first cast, the ceiling with
 *  what each later use costs (`spanOf`), so when the two prices differ both are said, each with what it counts. An open
 *  ceiling (a trigger's yield is what a deck makes of it) says "at least", or, on a zero floor, that the game decides. */
export function ratePhrase(family: RateFamily, span: RateSpan): string {
  const [floor, floorMana, ceiling, ceilingMana, delayed] = span;
  const [verb, one, many] = RATE_WORDS[family] ?? ["makes", family, family];
  const noun = (n: number) => (n === 1 ? one : many);
  const tail = delayed ? ", the turn after" : "";
  if (ceiling === null) {
    return floor === 0
      ? `${verb} ${many} for ${manaWords(floorMana)}${tail}; how many depends on the game`
      : `${verb} at least ${floor} ${noun(floor)} for ${manaWords(floorMana)}${tail}`;
  }
  if (ceilingMana === floorMana) {
    return `${verb} ${floor === ceiling ? `${floor} ${noun(floor)}` : `${floor}–${ceiling} ${many}`} for ${manaWords(floorMana)}${tail}`;
  }
  return `${verb} ${floor} ${noun(floor)}${delayed ? ", the turn after it is cast," : ""} for the ${manaWords(floorMana)} spent casting and using it; after that up to ${ceiling} ${noun(ceiling)} each time, for ${manaWords(ceilingMana)}`;
}

/** THE COUNT-ONLY SENTENCE for a card page's "What it does in a deck" (#1868): the role and its shown facts, attributed to
 *  our rules, with no target to measure a deck against. `facts` null = the role defines none (only the role is said);
 *  a slot that is `not read` says so. THE COST IS CAST PLUS ONE USE, PAID ONCE (`ingredients().manaValue`, the 09-17
 *  ruling), so it is never worded as a per-use price. Timing is not stated here: it is a sort key for the commander
 *  page's answer groups (owner, 2026-11-20), not a fact this sentence carries. */
export function roleFactsSentence(name: string, noun: string, facts: RoleFacts | null): string {
  const out = [`${name} is ${noun}, as our rules read it.`];
  if (facts) {
    out.push(`Repeats: ${typeof facts.repeats === "number" ? REPEATS_WORDS[facts.repeats] ?? NOT_READ : NOT_READ}.`);
    out.push(typeof facts.cost === "number" ? `Costs ${manaWords(facts.cost)} to cast and use once.` : `Cost: ${NOT_READ}.`);
    if (facts.rate !== undefined) {
      out.push(facts.rate === NOT_READ || facts.rate.length === 0
        ? `Amount made: ${NOT_READ}.`
        : facts.rate.map((r) => `${ratePhrase(r.family, r.span)}.`).map((x) => x[0]!.toUpperCase() + x.slice(1)).join(" "));
    }
  }
  return out.join(" ");
}

/** The facts of the role a job names, off a card page record's `roles` and `f`: `null` = the role defines none; a record
 *  with no `f` at all (a shard from before it existed) reads every slot "not read". */
export function factsOfJob(roles: readonly string[] | undefined, f: readonly (RoleFactsWire | null)[] | undefined, role: string): RoleFacts | null {
  const i = (roles ?? []).indexOf(role);
  if (i < 0) return null;
  if (!f) return { repeats: NOT_READ, cost: NOT_READ, timing: NOT_READ };
  return decodeRoleFacts({ r: (roles ?? []).map((_, k) => k), f: [...f] }).get(i) ?? null;
}

/** WIRE ORDER of `NameIndexEntry.r` (#1873): a role's code is its index here, the same list as `BUILD_CATEGORIES` (build.ts, which the browser cannot import;
 *  `role-facts.test.ts` pins them equal). Append only. */
export const ROLE_CODES: readonly string[] = [
  "ramp", "draw", "cardSelection", "impulseDraw", "targetedRemoval", "stackInteraction", "boardWipe", "burn", "stax", "protection", "tutor", "graveyardHate", "lands", "handFill",
];
/** The roles that define a rate, each with the ONE family its rate order reads: the first family of quality.ts `YIELD` (ramp: mana, not the lands it
 *  searches for). The test pins both to `YIELD`. */
export const RATE_FAMILY_OF: Readonly<Record<string, RateFamily>> = { ramp: "mana", draw: "cards", tutor: "search", burn: "damage" };
export const RATE_ROLES: readonly string[] = Object.keys(RATE_FAMILY_OF);
/** The roles that define facts at all (quality.ts `ROLES`: every role but `lands`, whose slot is a whole-slot null). The only ones any fact order is offered for. */
export const FACT_ROLES: readonly string[] = ROLE_CODES.filter((r) => r !== "lands");

/** THE FOUR ORDERS A ROLE'S FACTS GIVE (#1873), each a raw ladder and never a score. Natural ends (owner): repeats most often first,
 *  cost cheapest first, timing fastest first, rate highest per mana first. */
export const FACT_SORTS = ["repeats", "cost", "timing", "rate"] as const;
export type FactSort = (typeof FACT_SORTS)[number];
export const FACT_NATURAL_DIR: Record<FactSort, "asc" | "desc"> = { repeats: "desc", cost: "asc", timing: "desc", rate: "desc" };

/** A YIELD PER MANA, as `rate.ts` `per` reads it: for no mana at all any yield is the best there is (Infinity) and no yield for nothing is 0;
 *  an open ceiling (`null`, a trigger's yield is what a deck makes of it) is above every bounded one, so it is Infinity too. */
export function perMana(n: number | null, mana: number): number {
  return n === null ? Infinity : mana > 0 ? n / mana : n > 0 ? Infinity : 0;
}

/** WHAT A CARD IS ORDERED BY for one fact of `role`: `null` = not read (never a zero). Rate is `[ceiling per mana, floor per mana]` of the card's row in the
 *  role's OWN family (`RATE_FAMILY_OF`), and only that: a card with no row in it (Cultivate under ramp has a search row and no mana row) is not read, because
 *  rates are never compared across families. */
export function factTuple(facts: RoleFacts | null, key: FactSort, role: string): number[] | null {
  if (!facts) return null;
  if (key !== "rate") { const v = facts[key]; return typeof v === "number" ? [v] : null; }
  const family = RATE_FAMILY_OF[role];
  const row = family === undefined || facts.rate === undefined || facts.rate === NOT_READ ? undefined : facts.rate.find((r) => r.family === family);
  if (!row) return null;
  const [floor, floorMana, ceiling, ceilingMana] = row.span;
  return [perMana(ceiling, ceilingMana), perMana(floor, floorMana)];
}

/** `sign` 1 = ascending. A null (not read) is LAST in either direction, and two of them tie, so the next key settles them. */
export function compareFact(a: number[] | null, b: number[] | null, sign: 1 | -1): number {
  if (a === null) return b === null ? 0 : 1;
  if (b === null) return -1;
  for (let i = 0; i < a.length; i++) {
    const x = a[i]!, y = b[i]!;
    if (x !== y) return sign * (x < y ? -1 : 1);
  }
  return 0;
}
