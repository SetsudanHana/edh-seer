/** TEST SUPPORT ONLY: the cost-set hold-up (H1) by brute force, for `commit-hold-fuzz.test.ts`. No cap on the size of a reserve, no identical-source skipping, no early no: every subset of the hold sources is built and asked of the reference payer (`commit-reference.ts`), never of `canPayNow`. Not imported by product code. */
import type { PaySource } from "../pay-ledger.js";
import type { PoolStep } from "../pay-pool.js";
import { referenceCommitTaps, referenceTap, type Committed } from "./commit-reference.js";

type PayPip = number | "any";
type Costs = readonly (readonly PayPip[] & { readonly also?: readonly PayPip[] })[];
type Result = { tapped: string[]; pool: number[] };

const pays = (r: readonly PayPip[], s: readonly PaySource[]): boolean => referenceCommitTaps(r, s, []) !== null;
const paysAny = (costs: Costs, s: readonly PaySource[]): boolean => costs.some((r) => pays(r, s) && (r.also === undefined || pays(r.also, s)));

/** Every subset of `xs`, smallest first, then by position (lexicographic on positions). */
function* subsets<T>(xs: readonly T[]): Generator<T[]> {
  for (let k = 0; k <= xs.length; k++) {
    const idx: number[] = [];
    const go = function* (from: number): Generator<T[]> {
      if (idx.length === k) { yield idx.map((i) => xs[i]!); return; }
      for (let i = from; i < xs.length; i++) { idx.push(i); yield* go(i + 1); idx.pop(); }
    };
    yield* go(0);
  }
}

const takeOf = (pips: readonly PayPip[], b: readonly PaySource[], pool: readonly number[]): Result | null => {
  const c: Committed | null = referenceCommitTaps(pips, b, pool);
  return c === null ? null : { tapped: c.taps.map((i) => b[i]!.key), pool: c.pool };
};

/** THE VERDICT, from the rule's own words: is there a set S of hold sources (any subset of the untapped hold sources, those off the board included) that pays some r with an empty pool, with the payment made from the board minus S and the pool? */
export function refHoldAllows(pips: readonly PayPip[], board: readonly PaySource[], pool: readonly number[], hold: readonly PaySource[], costs: Costs): boolean {
  if (costs.length === 0) return referenceCommitTaps(pips, board, pool) !== null;
  for (const s of subsets(hold)) {
    if (!paysAny(costs, s)) continue;
    const ids = new Set(s.map((x) => x.key));
    if (referenceCommitTaps(pips, board.filter((x) => !ids.has(x.key)), pool) !== null) return true;
  }
  return false;
}

/** THE STEP, the order the product documents: the plain choice if what it leaves pays some r; else the first reserve (the hold sources off the board always in it, the rest by size then position) whose remainder pays. */
export function refCommitStepCosts(pips: readonly PayPip[], board: readonly PaySource[], pool: readonly number[], hold: readonly PaySource[], costs: Costs): Result | null {
  const plain = takeOf(pips, board, pool);
  if (plain === null || costs.length === 0) return plain;
  if (paysAny(costs, hold.filter((x) => !plain.tapped.includes(x.key)))) return plain;
  const on = new Set(board.map((x) => x.key));
  const keep = hold.filter((x) => on.has(x.key)), off = hold.filter((x) => !on.has(x.key));
  for (const t of subsets(keep)) {
    if (!paysAny(costs, off.concat(t))) continue;
    const ids = new Set(t.map((x) => x.key));
    const r = takeOf(pips, board.filter((x) => !ids.has(x.key)), pool);
    if (r !== null) return r;
  }
  return null;
}

/** A whole turn through `refCommitStepCosts`, the shape `committedPayable` runs. */
export function refCommittedPayableCosts(steps: readonly PoolStep[], hold: { board: readonly PaySource[]; costs: Costs }): boolean {
  const tapped = new Set<string>();
  let pool: number[] = [];
  let phase = steps.length > 0 ? (steps[0]!.phase ?? 0) : 0;
  for (const st of steps) {
    const ph = st.phase ?? 0;
    if (ph !== phase) { pool = []; phase = ph; }
    if (st.pips.length === 0) { if (!referenceTap(st, tapped)) return false; continue; }
    const r = refCommitStepCosts(st.pips, st.board.filter((x) => !tapped.has(x.key)), pool, hold.board.filter((x) => !tapped.has(x.key)), hold.costs);
    if (r === null) return false;
    for (const k of r.tapped) tapped.add(k);
    pool = r.pool;
  }
  return hold.costs.length === 0 || paysAny(hold.costs, hold.board.filter((x) => !tapped.has(x.key)));
}
