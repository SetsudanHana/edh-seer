/** JOB CHIPS ON A SIMILAR ROW (#1882, owner ruling 2026-11-30): when a listed card does the SAME JOB as the page's card, the row also says
 *  how the two compare at that job, on the facts the card page's job line already states (`role-facts.ts`): how often it repeats and the
 *  amount it makes.
 *
 *  A POST-PASS, NOT PART OF `similar.ts`. `similarIndex` / `compareCards` read tags only and say nothing of roles; `sameJob` needs the whole
 *  DeckCard (printed text and the grammar's reading), which the build and the redundancy drawer both hold and the index does not. Both call
 *  `withJobChips` on rows `similar.ts` already produced, so a row's ORDER, TIER and SCORE are untouched: this file only appends chips.
 *  (Owner ruling 2026-10-25 keeps `sameJob` out of the similar PANEL's ranking; here it gates a chip, never a row.)
 *
 *  SIGNED FROM THE CANDIDATE'S SIDE, like every chip on the row ("1 mana more"): "makes 1 more mana" is the listed card against the page's.
 *  PRICE IS NOT HERE: the cost chip owns it. TIMING is not either (a sort key, not a fact the job line states).
 *  NO CHIP when a fact is equal, or not read on either side (`not read` is never a zero), or the two cards share no role they pass `sameJob` in.
 *  REPEATS: when `similar.ts` already put a `repeats` chip on the row ("once only", "every time it happens") this adds none, so a reader never
 *  gets two words for one difference. The ability-level repeats `similar.ts` reads and the role's frequency class are not the same ladder, so
 *  a row without that chip can still gain one here. */
import type { Chip } from "./similar.js";
import { rolesOfCard, roleFacts, type Role } from "./quality.js";
import { sameJob } from "./same-job.js";
import { FACT_ROLES, NOT_READ, RATE_FAMILY_OF, factsOfJob, type RoleFacts } from "./role-facts.js";
import type { DeckCard } from "./types.js";

/** The candidate's repeats class in the words of `REPEATS_WORDS` (role-facts.ts), index = the wire code. */
const REPEATS_CHIP: readonly string[] = ["once only", "repeats each time it untaps", "repeats each turn", "repeats with no set limit", "repeats as often as you can pay"];

/** [verb, one, many, less] per family a role defines a rate in: "makes 1 more mana", "1 more card to hand", "finds 2 fewer cards". */
const AMOUNT_WORDS: Record<string, { head: string; one: string; many: string; fewer: string }> = {
  mana: { head: "makes ", one: "mana", many: "mana", fewer: "less" },
  cards: { head: "", one: "card to hand", many: "cards to hand", fewer: "fewer" },
  search: { head: "finds ", one: "card", many: "cards", fewer: "fewer" },
  damage: { head: "deals ", one: "damage", many: "damage", fewer: "less" },
};

const rolesCache = new WeakMap<DeckCard, readonly Role[]>();
const rolesOf = (d: DeckCard): readonly Role[] => {
  let r = rolesCache.get(d);
  if (!r) rolesCache.set(d, (r = rolesOfCard(d).filter((x) => FACT_ROLES.includes(x))));
  return r;
};
const factsCache = new WeakMap<DeckCard, Map<Role, RoleFacts | null>>();
function factsOf(d: DeckCard, role: Role): RoleFacts | null {
  let m = factsCache.get(d);
  if (!m) factsCache.set(d, (m = new Map()));
  if (!m.has(role)) m.set(role, factsOfJob([role], [roleFacts(d, role)], role));
  return m.get(role)!;
}

/** The least and the most one use makes (the row's floor and ceiling) in the role's own family; null when not read, or open ("what a deck makes of it"). */
function amountOf(f: RoleFacts | null, role: string): { floor: number; ceiling: number } | null {
  const family = RATE_FAMILY_OF[role];
  if (!f || family === undefined || f.rate === undefined || f.rate === NOT_READ) return null;
  const row = f.rate.find((r) => r.family === family);
  const floor = row?.span[0], ceiling = row?.span[2];
  return typeof floor === "number" && typeof ceiling === "number" ? { floor, ceiling } : null;
}

/** The job chips of one pair: `seed` is the page's card (the cut), `cand` the listed one (the add, as `sameJob` reads the add). */
export function jobChips(seed: DeckCard, cand: DeckCard, existing: readonly Chip[] = []): Chip[] {
  const shared = rolesOf(seed).filter((r) => rolesOf(cand).includes(r));
  const out: Chip[] = [];
  const has = (label: string): boolean => out.some((c) => c.label === label) || existing.some((c) => c.label === label);
  const hasRepeats = existing.some((c) => c.dim === "repeats");
  for (const role of shared) {
    if (!sameJob(seed, cand, role)) continue;
    const a = factsOf(seed, role), b = factsOf(cand, role);
    if (!hasRepeats && !out.some((c) => REPEATS_CHIP.includes(c.label)) && a && b && typeof a.repeats === "number" && typeof b.repeats === "number" && a.repeats !== b.repeats) {
      const label = REPEATS_CHIP[b.repeats];
      if (label !== undefined && !has(label)) out.push({ dim: "job", label });
    }
    const ax = amountOf(a, role), ay = amountOf(b, role);
    const w = AMOUNT_WORDS[RATE_FAMILY_OF[role] ?? ""];
    // Chip the ceilings only when the floors move the same way (or hold): a span that overlaps the
    // seed's ("finds 0-2" against "finds 1", Increasing Ambition's 2 is its flashback mode) is no
    // "more" a player can rely on, so it gets no chip.
    const x = ax?.ceiling, y = ay?.ceiling;
    const dominates = ax && ay && ((ay.ceiling > ax.ceiling && ay.floor >= ax.floor) || (ay.ceiling < ax.ceiling && ay.floor <= ax.floor));
    if (dominates && x !== undefined && y !== undefined && w && Number.isInteger(x) && Number.isInteger(y)) {
      const n = Math.abs(y - x);
      const noun = n === 1 ? w.one : w.many;
      const label = `${w.head}${n} ${y > x ? "more" : w.fewer} ${noun}`;
      if (!has(label)) out.push({ dim: "job", label });
    }
  }
  return out;
}

/** Appends each row's job chips. `deckOf` names the DeckCard a row stands for (undefined = unknown: no chip, never a guess). Rows keep their order. */
export function withJobChips<H extends { name: string; chips: Chip[] }>(hits: readonly H[], seed: DeckCard | undefined, deckOf: (name: string) => DeckCard | undefined): H[] {
  if (!seed) return [...hits];
  return hits.map((h) => {
    const cand = deckOf(h.name);
    const extra = cand ? jobChips(seed, cand, h.chips) : [];
    return extra.length > 0 ? { ...h, chips: [...h.chips, ...extra] } : h;
  });
}
