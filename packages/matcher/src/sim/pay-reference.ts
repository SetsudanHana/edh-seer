/** THE REFERENCE MODEL OF ONE TURN'S PAYMENTS UNDER THE MANA POOL (sim event-engine unit E2, owner ruling 2026-12-07 "follow rule 106.4, drop the exact ledger"). A deliberately NAIVE, step-by-step simulator of explicit taps and an
 *  explicit pool that shares no code with the checker (`pay-pool.ts`) and never builds a matching: it is what the checker is fuzzed against (`pay-fuzz.test.ts`). The ledger's own reference (the whole-source-to-one-payment model)
 *  is `pay-reference-ledger.ts`.
 *
 *  CR 106.4: "When an effect instructs a player to add mana, that mana goes into a player's mana pool. From there, it can be used to pay costs immediately, or it can stay in the player's mana pool as unspent mana. Each player's mana pool
 *  empties at the end of each step and phase, and the player is said to lose this mana." CR 500.5: "As a step or phase ends, ... any unspent mana left in a player's mana pool empties."
 *
 *  THE MODEL. A board of permanents; some are mana sources, each untapped or tapped. A STEP is the casting of one card or the activation of one ability, in order, and happens in a PHASE (`RefStep.phase`, default 0; the steps of
 *  one phase are consecutive). To pay a step's cost the player taps any untapped sources that exist at that moment; each source's colours and AMOUNT are read at that moment, from the board as it then stands (a board-count gate
 *  holds on the permanents there are, the source itself included), and tapping adds its WHOLE output to the POOL. The cost is paid from the pool, each mana paying one pip, and what is left STAYS in the pool for the next step of the
 *  SAME phase (so one Sol Ring tapped for {C}{C} pays two {1} spells), and is lost when the phase changes. A tap bonus (Forsaken Monument) adds its mana only if the bonus permanent is on the battlefield when the source is tapped.
 *  What a step puts on the board comes after it is paid for: a card does not pay with what it makes. Mana a RITUAL adds is a one-unit source that exists from the next step on and is gone when the phase ends. The HOLD-UP is `holdUp` mana
 *  that must still be makeable from the sources left untapped after every payment (it is spent outside the main phase, so the pool cannot carry it, and a source tapped for a payment cannot also be held).
 *
 *  THE ANSWER to "can this sequence of payments all be made?" is an EXHAUSTIVE search over which untapped sources to tap at each step, over the colour each mana of a tap is, and over which mana of the pool pays which pip, memoised over
 *  (step, tapped set, pool). It is slow on purpose and meant to be obviously right: small boards only. */

export type Mana = "W" | "U" | "B" | "R" | "G" | "C";
const TYPES: readonly Mana[] = ["W", "U", "B", "R", "G", "C"];

/** A board-count gate: it holds when `need` permanents on the battlefield have `kind` among their kinds. */
export interface RefGate { kind: string; need: number }

export interface RefSource {
  /** Every mana of one tap is one of these. */
  colours: readonly Mana[];
  /** Mana per tap, before a gate. */
  amount: number;
  /** Once the gate holds the tap makes this many (never fewer than `amount`). */
  amountGate?: { gate: RefGate; amount: number };
  /** Once the gate holds the tap may also make these colours. */
  colourGate?: { gate: RefGate; colours: readonly Mana[] };
  /** It cannot be tapped this turn (summoning sickness); it still counts as a permanent for a gate. */
  sick?: boolean;
  /** Its mana is ADDED by a trigger, not made by tapping it (landfall mana): a tap bonus does not see it. */
  triggered?: boolean;
}

/** "Whenever you tap a permanent for {C}, add an additional {C}" and its kin: one extra mana per source tapped that the need names. */
export interface RefBonus { need: "creature" | "colourless" | `land:${string}`; colours: readonly Mana[] }

export interface RefPermanent {
  kinds: readonly string[]; source?: RefSource; bonus?: RefBonus;
  /** Mana a RITUAL added (owner 2026-12-05): it is in the pool for the rest of the turn's payments, is not a tap (no bonus sees it) and is gone by the end of the turn, so it is not there for the hold-up. */
  temporary?: boolean;
}

/** `pips`: each a set of mana that may pay it (a hybrid pip names two). `generic`: paid with any mana. */
export interface RefCost { generic: number; pips: readonly (readonly Mana[])[] }

/** One payment, and what the card it pays for puts on the board once it has been paid. */
export interface RefStep {
  cost: RefCost; creates?: readonly RefPermanent[];
  /** The phase this payment is made in (default 0). The pool empties when it changes (CR 500.5). */
  phase?: number;
}

export interface RefTurn { board: readonly RefPermanent[]; steps: readonly RefStep[]; holdUp: number }

type Counts = readonly number[];
const keyOf = (v: Counts): string => v.join(",");
/** One slot per colour plus one for a unit of NO type (owner 2026-12-09): a source with no colours and an amount makes such units; they pay generic costs and nothing else. */
const NO_TYPE = TYPES.length;
const NONE = "-" as const;
const zero = (): number[] => [...TYPES.map(() => 0), 0];

/** How many permanents on `board` have `kind`. */
const count = (board: readonly RefPermanent[], kind: string): number => board.filter((p) => p.kinds.includes(kind)).length;
const holds = (g: RefGate, board: readonly RefPermanent[]): boolean => count(board, g.kind) >= g.need;

/** Every pool one tap of `source` can add to the pool, as counts per mana type, on `board`. */
function tapOutcomes(source: RefSource, kinds: readonly string[], board: readonly RefPermanent[]): Counts[] {
  const amount = source.amountGate !== undefined && holds(source.amountGate.gate, board) ? Math.max(source.amount, source.amountGate.amount) : source.amount;
  const colours = [...source.colours];
  if (source.colourGate !== undefined && holds(source.colourGate.gate, board)) for (const c of source.colourGate.colours) if (!colours.includes(c)) colours.push(c);
  const bonuses = board.flatMap((p) => (p.bonus ? [p.bonus] : []));
  const seen = new Map<string, Counts>();
  // Every way to colour the `amount` mana of the tap...
  const colourings: (Mana | typeof NONE)[][] = [];
  const colour = (left: number, picked: (Mana | typeof NONE)[]): void => {
    if (left === 0) { colourings.push(picked); return; }
    // A source with no colours makes units of no type: no colour to pick, so each is one unit in the NO_TYPE slot.
    if (colours.length === 0) { colour(left - 1, [...picked, NONE]); return; }
    for (const c of colours) colour(left - 1, [...picked, c]);
  };
  colour(amount, []);
  for (const picked of colourings) {
    // ...and every way to colour the one mana each bonus that fires adds.
    const fires = bonuses.filter((b) => !source.triggered && (b.need === "colourless" ? picked.includes("C") : kinds.includes(b.need)));
    const add = (i: number, got: (Mana | typeof NONE)[]): void => {
      if (i === fires.length) {
        const v = zero();
        for (const m of got) v[m === NONE ? NO_TYPE : TYPES.indexOf(m)]!++;
        seen.set(keyOf(v), v);
        return;
      }
      for (const c of fires[i]!.colours) add(i + 1, [...got, c]);
    };
    add(0, picked);
  }
  return [...seen.values()];
}

/** Every pool a set of taps can add up to: the sum of one outcome per tapped source. */
function poolsOf(tapped: readonly { source: RefSource; kinds: readonly string[] }[], board: readonly RefPermanent[]): Counts[] {
  let pools = new Map<string, Counts>([[keyOf(zero()), zero()]]);
  for (const t of tapped) {
    const next = new Map<string, Counts>();
    for (const p of pools.values()) {
      for (const o of tapOutcomes(t.source, t.kinds, board)) {
        const v = p.map((n, i) => n + o[i]!);
        next.set(keyOf(v), v);
      }
    }
    pools = next;
  }
  return [...pools.values()];
}

/** Every pool that can be left after paying `cost` out of `pool`: each pip takes one mana of its set, the generic takes any mana left. Empty when the cost cannot be paid. */
function leftovers(cost: RefCost, pool: Counts): Counts[] {
  const out = new Map<string, Counts>();
  const left = [...pool];
  const generic = (n: number, from: number): void => {
    if (n === 0) { out.set(keyOf(left), [...left]); return; }
    for (let at = from; at < left.length; at++) {
      if (left[at]! <= 0) continue;
      left[at]!--;
      generic(n - 1, at);
      left[at]!++;
    }
  };
  const go = (i: number): void => {
    if (i === cost.pips.length) { generic(cost.generic, 0); return; }
    for (const m of cost.pips[i]!) {
      const at = TYPES.indexOf(m);
      if (left[at]! <= 0) continue;
      left[at]!--;
      go(i + 1);
      left[at]!++;
    }
  };
  go(0);
  return [...out.values()];
}

/** CAN EVERY PAYMENT OF THE TURN BE MADE, IN ORDER, WITH `holdUp` MANA STILL MAKEABLE AFTER THEM? */
export function referencePayable(turn: RefTurn): boolean {
  // Every permanent that is ever on the board, in the order it arrives; `presentAt[i]` is how many of them are there when step i is paid.
  const all: RefPermanent[] = [...turn.board];
  const presentAt: number[] = [];
  /** The step whose payment's phase a permanent arrived in (-1: it was there at the start). */
  const bornAt: number[] = all.map(() => -1);
  for (const [i, s] of turn.steps.entries()) { presentAt.push(all.length); for (const p of s.creates ?? []) { all.push(p); bornAt.push(i); } }
  presentAt.push(all.length);
  const phaseOf = (i: number): number => turn.steps[i]!.phase ?? 0;
  const memo = new Map<string, boolean>();
  /** The untapped sources that can be tapped at step `i`: a ritual's mana (`temporary`) is gone once the phase it was made in has ended. */
  const tappable = (i: number, mask: number): number[] => {
    const out: number[] = [];
    for (let k = 0; k < presentAt[i]!; k++) {
      const p = all[k]!;
      if (p.source === undefined || p.source.sick === true || (mask & (1 << k)) !== 0) continue;
      if (p.temporary === true && i < turn.steps.length && phaseOf(bornAt[k]!) !== phaseOf(i)) continue;
      out.push(k);
    }
    return out;
  };
  const go = (i: number, mask: number, pool: Counts): boolean => {
    const key = `${i}:${mask}:${keyOf(pool)}`;
    const known = memo.get(key);
    if (known !== undefined) return known;
    let ok = false;
    const board = all.slice(0, presentAt[i]!);
    if (i === turn.steps.length) {
      // The hold-up, outside the phase: the pool is gone. Tap every source still untapped, and see if the best pool is big enough.
      const left = tappable(i, mask).filter((k) => all[k]!.temporary !== true).map((k) => ({ source: all[k]!.source!, kinds: all[k]!.kinds }));
      ok = poolsOf(left, board).some((p) => p.reduce((a, b) => a + b, 0) >= turn.holdUp);
    } else {
      // The pool empties as the previous step's phase ends (CR 500.5).
      const carried = i > 0 && phaseOf(i - 1) !== phaseOf(i) ? zero() : pool;
      const avail = tappable(i, mask);
      const cost = turn.steps[i]!.cost;
      for (let sub = 0; sub < 1 << avail.length && !ok; sub++) {
        let m = mask;
        const taps: { source: RefSource; kinds: readonly string[] }[] = [];
        avail.forEach((k, bit) => { if (sub & (1 << bit)) { m |= 1 << k; taps.push({ source: all[k]!.source!, kinds: all[k]!.kinds }); } });
        for (const added of poolsOf(taps, board)) {
          const now = carried.map((n, t) => n + added[t]!);
          for (const rest of leftovers(cost, now)) if (go(i + 1, m, rest)) { ok = true; break; }
          if (ok) break;
        }
      }
    }
    memo.set(key, ok);
    return ok;
  };
  return go(0, 0, zero());
}

/** A card of a hand for the value-max question: its mana value (what a spell is worth; X at 1), its payment, what it puts on the board once paid, and, for a ritual, the colours of the mana it adds. */
export interface RefHandCard { i: number; mv: number; cost: RefCost; creates?: readonly RefPermanent[]; ritual?: readonly Mana[] }

/** THE BEST SET BY BRUTE FORCE (owner 2026-12-05: "maximize value and tempo"): every subset of the hand's spells and of its net-positive rituals (adds more than its mana value), in EVERY order of casting, asked of `referencePayable`;
 *  the best is the highest total mana value of the spells, then the fewest rituals, then the smallest ascending index list (compared element by element, a prefix the smaller). It shares no code with `plain-choice.ts`'s search
 *  or its comparison. The empty set is the answer when nothing is payable (it always is a set; whether the hold-up alone can be met is not asked of it, as in the simulation). */
export function referenceBestPlain(board: readonly RefPermanent[], holdUp: number, hand: readonly RefHandCard[]): { rituals: number[]; spells: number[]; total: number } {
  const eligible = hand.filter((c) => c.ritual === undefined || c.ritual.length > c.mv);
  let best: { rituals: number[]; spells: number[]; total: number } = { rituals: [], spells: [], total: 0 };
  const lessList = (a: number[], b: number[]): boolean => {
    for (let k = 0; k < Math.min(a.length, b.length); k++) if (a[k] !== b[k]) return a[k]! < b[k]!;
    return a.length < b.length;
  };
  const stepOf = (c: RefHandCard): RefStep => ({
    cost: c.cost,
    ...(c.ritual !== undefined ? { creates: c.ritual.map((m): RefPermanent => ({ kinds: [], temporary: true, source: { colours: [m], amount: 1, triggered: true } })) } : c.creates !== undefined ? { creates: c.creates } : {}),
  });
  /** Is there an order of `set` the reference pays? */
  const someOrder = (set: readonly RefHandCard[]): boolean => {
    const used = new Array<boolean>(set.length).fill(false);
    const seq: RefHandCard[] = [];
    const rec = (): boolean => {
      if (seq.length === set.length) return referencePayable({ board, steps: seq.map(stepOf), holdUp });
      for (let k = 0; k < set.length; k++) {
        if (used[k]) continue;
        used[k] = true; seq.push(set[k]!);
        const ok = rec();
        seq.pop(); used[k] = false;
        if (ok) return true;
      }
      return false;
    };
    return rec();
  };
  for (let mask = 1; mask < 1 << eligible.length; mask++) {
    const set = eligible.filter((_, k) => (mask & (1 << k)) !== 0);
    const rituals = set.filter((c) => c.ritual !== undefined).map((c) => c.i).sort((a, b) => a - b);
    const spells = set.filter((c) => c.ritual === undefined).map((c) => c.i).sort((a, b) => a - b);
    const total = set.filter((c) => c.ritual === undefined).reduce((n, c) => n + c.mv, 0);
    const all = [...rituals, ...spells].sort((a, b) => a - b);
    const bestAll = [...best.rituals, ...best.spells].sort((a, b) => a - b);
    const better = total > best.total || (total === best.total && (rituals.length < best.rituals.length || (rituals.length === best.rituals.length && lessList(all, bestAll))));
    if (!better || total === 0) continue;
    if (someOrder(set)) best = { rituals, spells, total };
  }
  return best;
}
