/** THE COMMITTED PAYMENT PROCEDURE (E4b, spec 2.7 "committed taps"; used by the stricter commit counter now and by `taps: "committed"` later, so a game with no flagged check is the same game under both). Each payment taps WHOLE sources, chosen at that payment and never taken back; what a tap makes and the payment does not use stays in the pool for the rest of the phase and is gone when the phase changes (CR 106.4, 500.5).
 *  THE PROCEDURE for one payment (`commitStep`): `commitTaps` (pay.ts, least flexible first) on the sources still untapped, with the pool. The HOLD-UP (`holdMana` generic, spent outside our main phase) is whole untapped sources, each making the most it can: if the plain choice leaves too few, the payment is made again with sources reserved for it, first by most units (a Sol Ring is kept up and the lands tapped),
 *  then by most colours (the most flexible kept); the first reserve that lets the cost be paid wins, else the payment is refused.
 *  `committedPayable` runs a whole turn's steps (the shape `payCheck` is asked) through it, in order. It is a function of its arguments alone: no state, no mutation. */
import { variantsOf, type PaySource } from "../pay-ledger.js";
import type { PoolStep } from "../pay-pool.js";
import { commitTaps, type PayPip } from "./pay.js";

const bits = (m: number): number => { let n = 0; for (; m !== 0; m &= m - 1) n++; return n; };
/** The most units one tap of `x` can make. */
const unitsOf = (x: PaySource): number => { let m = 0; for (const v of variantsOf(x)) if (v.length > m) m = v.length; return m; };

export interface CommitResult { /** Keys of the sources tapped by this payment. */ tapped: string[]; /** The pool after it. */ pool: number[] }

/** Pay `pips` from `board` (the untapped sources) and `pool`, keeping `holdMana` units makeable from the untapped sources of `hold` (`board` and `hold` share keys). */
export function commitStep(pips: readonly PayPip[], board: readonly PaySource[], pool: readonly number[], hold: readonly PaySource[], holdMana: number): CommitResult | null {
  const take = (b: readonly PaySource[]): { tapped: string[]; pool: number[] } | null => {
    const c = commitTaps(pips, b, pool);
    return c === null ? null : { tapped: c.taps.map((i) => b[i]!.key), pool: c.pool };
  };
  const plain = take(board);
  if (holdMana <= 0) return plain;
  const left = (tapped: readonly string[]): number => { let n = 0; for (const x of hold) if (!tapped.includes(x.key)) n += unitsOf(x); return n; };
  if (plain !== null && left(plain.tapped) >= holdMana) return plain;
  const keep = hold.filter((x) => board.some((y) => y.key === x.key));
  // Hold sources this payment's board does not hold (floating mana is off the hold board, not the other way) are never tapped by it and count toward the hold-up as they stand.
  let off = 0;
  for (const x of hold) if (!keep.includes(x)) off += unitsOf(x);
  const orders: ((a: PaySource, b: PaySource) => number)[] = [
    (a, b) => unitsOf(b) - unitsOf(a) || bits(a.colors) - bits(b.colors) || (a.key < b.key ? -1 : 1),
    (a, b) => bits(b.colors) - bits(a.colors) || unitsOf(b) - unitsOf(a) || (a.key < b.key ? -1 : 1),
  ];
  for (const order of orders) {
    const reserved = new Set<string>();
    let units = off;
    for (const x of keep.slice().sort(order)) { if (units >= holdMana) break; reserved.add(x.key); units += unitsOf(x); }
    const r = take(board.filter((x) => !reserved.has(x.key)));
    if (r !== null && left(r.tapped) >= holdMana) return r;
  }
  return null;
}

/** Can the turn's `steps` be paid by committed taps in order, with `hold.mana` kept? */
export function committedPayable(steps: readonly PoolStep[], hold: { board: readonly PaySource[]; mana: number }): boolean {
  const tapped = new Set<string>();
  let pool: number[] = [];
  let phase = steps.length > 0 ? (steps[0]!.phase ?? 0) : 0;
  for (const st of steps) {
    const ph = st.phase ?? 0;
    if (ph !== phase) { pool = []; phase = ph; }
    if (st.pips.length === 0) continue;
    const board = st.board.filter((x) => !tapped.has(x.key));
    const r = commitStep(st.pips, board, pool, hold.board.filter((x) => !tapped.has(x.key)), hold.mana);
    if (r === null) return false;
    for (const k of r.tapped) tapped.add(k);
    pool = r.pool;
  }
  if (hold.mana > 0) { let n = 0; for (const x of hold.board) if (!tapped.has(x.key)) n += unitsOf(x); if (n < hold.mana) return false; }
  return true;
}
