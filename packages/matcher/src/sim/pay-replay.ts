/** AN INDEPENDENT REPLAY OF A PAYMENT PLAN (sim event-engine unit E2, Amendment 5 of #2001). `pay-pool.ts` can return the payment it found for a turn it calls payable (`PoolOpts.plan`); this file CHECKS that payment against the rule, tap by tap, with no search and no
 *  matching, and it imports NOTHING from `pay-pool.ts`, `pay-ledger.ts` or `pay-reference.ts`: the colour bits, the reading of a tap (bonus included) and the hold-up rule are written out again here from the rule and the engine's documented model, and
 *  `pay-replay.test.ts` pins the constants equal to the checker's. A wrong "yes" of the checker is a plan this replay refuses, or (when the plan is legal) a "yes" that is right.
 *
 *  CR 106.4: "When an effect instructs a player to add mana, that mana goes into a player's mana pool. From there, it can be used to pay costs immediately, or it can stay in the player's mana pool as unspent mana. Each player's mana pool empties at the end of
 *  each step and phase, and the player is said to lose this mana." CR 500.5: "As a step or phase ends, ... any unspent mana left in a player's mana pool empties."
 *
 *  THE LAW. A plan is a list of TAPS and a list of RESERVED sources. A tap is one source tapped once, at payment `at`, on the board that payment was made on (it must be on it), making what that board makes of it (its mana, each unit of any colour of its colour
 *  set; a static bonus adds one more unit of the bonus's colours; a bonus that fires only when the tap made {C} adds one more only if one plain unit is {C}). Each unit it makes pays ONE pip, of payment `at` or of a LATER payment of the SAME phase
 *  (never an earlier one: the mana was not there; never another phase: the pool emptied). Every pip of every payment is paid exactly once, in a colour that fits it. The hold-up (`hold.mana` generic, spent outside the main phase, where the pool cannot
 *  carry it) is paid from whole sources that no payment tapped, that are on the hold-up's board, each making the most it can there. */

/** The colour bits, written out again (a test pins them equal to the checker's): W U B R G, then colourless. */
export const REPLAY_BITS: readonly number[] = [1, 2, 4, 8, 16, 32];
export const REPLAY_COLOURLESS = 32;

export interface ReplayBonus { colors: number; ifColourless: boolean }
export interface ReplaySource { key: string; mana: number; colors: number; bonus?: readonly ReplayBonus[] }
export interface ReplayStep { board: readonly ReplaySource[]; pips: readonly (number | "any")[]; phase?: number }
export interface ReplayUnit { colour: number; step: number; pip: number }
export interface ReplayPlan { taps: readonly { key: string; at: number; units: readonly ReplayUnit[] }[]; reserve: readonly string[] }
export interface ReplayResult {
  /** Undefined when the plan is a legal payment of every pip and the hold-up; else the first thing wrong with it. */
  bad?: string;
  /** Units that paid a LATER payment than the one their source was tapped for (mana carried in the pool). */
  carried: number;
  /** Taps that carried at least one unit. */
  carriedTaps: number;
}

const bitsOf = (m: number): number[] => REPLAY_BITS.filter((b) => (m & b) !== 0);

/** Can one tap of `s` make at least the single colours `used`? Plain units: `mana` of them, each ANY colour of the set. A static bonus: one more unit of its colours. A colourless-conditional bonus: one more, only if a plain unit is {C}. */
function tapMakes(s: ReplaySource, used: readonly number[]): boolean {
  const stat = (s.bonus ?? []).filter((b) => !b.ifColourless).map((b) => b.colors);
  const cond = (s.bonus ?? []).filter((b) => b.ifColourless).map((b) => b.colors);
  const fit = (slots: readonly number[]): boolean => {
    const taken = slots.map(() => false);
    const place = (i: number): boolean => {
      if (i === used.length) return true;
      for (let k = 0; k < slots.length; k++) {
        // A unit of colour 0 is a unit of NO type (owner 2026-12-09): only a slot of mask 0 makes one.
        if (taken[k] || (used[i] === 0 ? slots[k] !== 0 : (slots[k]! & used[i]!) === 0)) continue;
        taken[k] = true;
        if (place(i + 1)) return true;
        taken[k] = false;
      }
      return false;
    };
    return place(0);
  };
  const n = Math.max(0, s.mana);
  if (fit([...Array.from({ length: n }, () => s.colors), ...stat])) return true;
  // The conditional bonus fires: a plain unit is {C} (so the source can make {C}), and one more unit is added.
  if (cond.length > 0 && n > 0 && (s.colors & REPLAY_COLOURLESS) !== 0) return fit([REPLAY_COLOURLESS, ...Array.from({ length: n - 1 }, () => s.colors), ...stat, ...cond]);
  return false;
}

/** The most a source can make in one tap there (for the hold-up). */
function most(s: ReplaySource): number {
  const n = Math.max(0, s.mana);
  const fires = (s.bonus ?? []).filter((b) => !b.ifColourless || ((s.colors & REPLAY_COLOURLESS) !== 0 && n > 0)).length;
  return n + fires;
}

export function replayPlan(steps: readonly ReplayStep[], hold: { board: readonly ReplaySource[]; mana: number }, plan: ReplayPlan): ReplayResult {
  const phaseOf = (j: number): number => steps[j]?.phase ?? 0;
  const tapped = new Set<string>();
  const paid = steps.map((s) => s.pips.map(() => false));
  let carried = 0, carriedTaps = 0;
  const fail = (bad: string): ReplayResult => ({ bad, carried, carriedTaps });
  for (const t of plan.taps) {
    if (tapped.has(t.key)) return fail(`${t.key} tapped twice`);
    tapped.add(t.key);
    const board = steps[t.at]?.board;
    const s = board?.find((x) => x.key === t.key);
    if (s === undefined) return fail(`${t.key} is not on the board of payment ${t.at}`);
    if (t.units.some((u) => u.colour !== 0 && (bitsOf(u.colour).length !== 1 || u.colour !== bitsOf(u.colour)[0]))) return fail(`${t.key}: a unit that is not one colour`);
    if (!tapMakes(s, t.units.map((u) => u.colour))) return fail(`${t.key} cannot make those units at payment ${t.at}`);
    let later = 0;
    for (const u of t.units) {
      if (u.step < t.at) return fail(`${t.key}: mana spent before its tap`);
      if (u.step >= steps.length) return fail(`${t.key}: mana spent on a payment that is not there`);
      for (let j = t.at; j <= u.step; j++) if (phaseOf(j) !== phaseOf(t.at)) return fail(`${t.key}: mana crossed a phase`);
      const pip = steps[u.step]!.pips[u.pip];
      if (pip === undefined || paid[u.step]![u.pip]) return fail(`pip ${u.step}.${u.pip} missing or paid twice`);
      if (pip !== "any" && (pip & u.colour) === 0) return fail(`pip ${u.step}.${u.pip} paid in the wrong colour`);
      paid[u.step]![u.pip] = true;
      if (u.step > t.at) later++;
    }
    carried += later;
    if (later > 0) carriedTaps++;
  }
  if (paid.some((p) => p.some((x) => !x))) return fail("a pip is unpaid");
  let held = 0;
  const seen = new Set<string>();
  for (const k of plan.reserve) {
    if (seen.has(k)) return fail(`${k} reserved twice`);
    seen.add(k);
    if (tapped.has(k)) return fail(`${k} reserved and tapped`);
    const s = hold.board.find((x) => x.key === k);
    if (s === undefined) return fail(`${k} reserved but not on the hold-up's board`);
    held += most(s);
  }
  if (held < hold.mana) return fail(`hold-up ${held} < ${hold.mana}`);
  return { carried, carriedTaps };
}
