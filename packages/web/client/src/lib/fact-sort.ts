import { compareFact, decodeRoleFacts, factTuple, FACT_NATURAL_DIR, FACT_ROLES, FACT_SORTS, RATE_ROLES, ROLE_CODES, type FactSort } from "@edh-seer/matcher/role-facts";
import type { FieldFilter, SortKey } from "./facets.js";
import type { Query } from "./search/query.js";
import type { NameIndexEntry } from "./partners.js";

export const isFactSort = (k: SortKey): k is FactSort => (FACT_SORTS as readonly string[]).includes(k);

/** THE ROLE A QUERY FILTERS ON, when it is exactly one (#1873). The fact orders read that role's facts, so with none or several there is nothing to read.
 *  Counted: every build role the question asks FOR (a must row, an any-of value, a positive `r:` term of the typed text); a NOT row names none. */
export function roleOfFilters(filters: readonly FieldFilter[]): string | null {
  const roles = new Set(filters.filter((f) => f.field === "r" && f.op !== "not" && f.op !== "range").map((f) => (f as { value: string }).value));
  return roles.size === 1 ? [...roles][0]! : null;
}

export function roleOfQuery(q: Query): string | null {
  const roles = new Set<string>();
  const walk = (n: Query, negated: boolean): void => {
    if ("ability" in n) return;
    if ("and" in n) n.and.forEach((k) => walk(k, negated));
    else if ("or" in n) n.or.forEach((k) => walk(k, negated));
    else if ("not" in n) walk(n.not, !negated);
    else if (!negated && n.op === "has" && n.field === "r") roles.add(n.value);
  };
  walk(q, false);
  return roles.size === 1 ? [...roles][0]! : null;
}

/** Why a fact order cannot apply here, or null when it can. `role` is the one role the query filters on, or null. */
export function factSortIssue(key: FactSort, role: string | null): string | null {
  if (role !== null && !FACT_ROLES.includes(role)) return `"${key}" needs a search on exactly one build role that has facts, and this one has none; the usual order is used.`;
  if (role === null) return `"${key}" needs a search on exactly one build role; the usual order is used.`;
  if (key === "rate" && !RATE_ROLES.includes(role)) return `"rate" is only for ${RATE_ROLES.slice(0, -1).join(", ")} and ${RATE_ROLES[RATE_ROLES.length - 1]}, and this search is not on one of them; the usual order is used.`;
  return null;
}

/** One entry's ordering value for a fact of a role: null = not read (the role is absent, or defines no facts, or the slot is null). */
export function factOf(e: NameIndexEntry, role: string, key: FactSort): number[] | null {
  const code = ROLE_CODES.indexOf(role);
  return factTuple(code < 0 ? null : decodeRoleFacts(e).get(code) ?? null, key, role);
}

/** The comparator of one fact order on a set of entries; the tuples are read once per entry. */
export function factComparator(entries: readonly NameIndexEntry[], role: string, key: FactSort, dir: "asc" | "desc" | undefined): (a: NameIndexEntry, b: NameIndexEntry) => number {
  const sign = (dir ?? FACT_NATURAL_DIR[key]) === "asc" ? 1 : -1;
  const at = new Map(entries.map((e) => [e, factOf(e, role, key)] as const));
  return (a, b) => compareFact(at.get(a) ?? null, at.get(b) ?? null, sign);
}

/** WHAT THE RATE ORDER COUNTS, in words, for the role's own family. */
export const RATE_LABEL: Record<string, string> = { ramp: "Mana made per mana", draw: "Cards drawn per mana", tutor: "Cards found per mana", burn: "Damage per mana" };
