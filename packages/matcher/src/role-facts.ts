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

/** THE REPEATS CLASS IN PLAIN WORDS (#1868), index = the wire code: 0 once < 1 per cycle < 2 per turn < 3 unbounded trigger < 4 at will. */
export const REPEATS_WORDS: readonly string[] = ["once", "once per cycle", "once each turn", "every time it triggers", "as often as you can pay"];

/** [verb, singular, plural] per rate family, for the families a role defines a rate in; any other family reads "makes N <family>". */
const RATE_WORDS: Partial<Record<RateFamily, [string, string, string]>> = {
  mana: ["makes", "mana", "mana"],
  cards: ["draws", "card", "cards"],
  search: ["finds", "card", "cards"],
  damage: ["deals", "damage", "damage"],
};

const manaWords = (n: number): string => (n === 0 ? "no mana" : `${n} mana`);

/** ONE RATE ROW AS A PHRASE: "makes 1–2 mana for 2 mana". The floor is priced with the first cast, the ceiling with
 *  what each use costs (`spanOf`), so when the two prices differ both are said rather than one hidden. An open
 *  ceiling (a trigger's yield is what a deck makes of it) says "at least". */
export function ratePhrase(family: RateFamily, span: RateSpan): string {
  const [floor, floorMana, ceiling, ceilingMana, delayed] = span;
  const [verb, one, many] = RATE_WORDS[family] ?? ["makes", family, family];
  const noun = (n: number) => (n === 1 ? one : many);
  const tail = delayed ? ", the turn after" : "";
  if (ceiling === null) return `${verb} at least ${floor} ${noun(floor)} for ${manaWords(floorMana)}${tail}`;
  if (ceilingMana === floorMana) {
    return `${verb} ${floor === ceiling ? floor : `${floor}–${ceiling}`} ${noun(ceiling)} for ${manaWords(floorMana)}${tail}`;
  }
  return `${verb} ${floor} ${noun(floor)} for ${manaWords(floorMana)}, then up to ${ceiling} ${noun(ceiling)} for ${manaWords(ceilingMana)} each time${tail}`;
}

/** THE COUNT-ONLY SENTENCE for a card page's "What it does in a deck" (#1868): the role and its shown facts, attributed to
 *  our rules, with no target to measure a deck against. `facts` null = the role defines none (only the role is said);
 *  a slot that is `not read` says so. Timing is not said: no page section reads it yet. */
export function roleFactsSentence(name: string, noun: string, facts: RoleFacts | null): string {
  const out = [`${name} is ${noun}, as our rules read it.`];
  if (facts) {
    out.push(`Repeats: ${typeof facts.repeats === "number" ? REPEATS_WORDS[facts.repeats] ?? NOT_READ : NOT_READ}.`);
    out.push(typeof facts.cost === "number" ? `Costs ${manaWords(facts.cost)} to use.` : `Cost to use: ${NOT_READ}.`);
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
