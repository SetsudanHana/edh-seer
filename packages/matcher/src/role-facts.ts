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
