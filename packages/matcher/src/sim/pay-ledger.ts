/** THE TURN'S LEDGER (rebuild unit 4.2, owner ruling 2026-12-05): CAN EVERY PAYMENT OF A TURN BE MADE, IN ORDER, FROM THE MANA THAT EXISTED WHEN IT WAS MADE? Pure and exact; fuzzed against `pay-reference.ts`, the naive
 *  step-by-step model of the same rules (`pay-fuzz.test.ts`).
 *
 *  THE MODEL (the owner's). A payment is a STEP. At each step the player taps untapped sources that exist then; each tap puts the source's whole output in the pool, and what the cost leaves floats nowhere (CR 106.4: the pool
 *  empties at the end of every step). So a source is tapped for ONE step of the turn, or for the hold-up, or not at all, and what it makes is what the board made of it AT THAT STEP: the caller hands in, for every step, the
 *  board as it stood when that step was paid (`PayStep.board`), so a source a step made is not on the boards before it, a bonus permanent is on a source's tap only if it was on the board then, and a gate holds at a step if
 *  the permanents were there at that step. The hold-up is `hold.mana` generic mana that sources left untapped after every payment can still make, on `hold.board`.
 *
 *  THE ANSWER is one assignment of sources to steps. A source that makes one unit and no bonus is exactly a unit of a bipartite matching (a pip may take it iff it is on that step's board and its colours fit). A source that
 *  makes several units at some step (Sol Ring, a land with a tap bonus) must give them all to ONE step, so those sources are assigned a step each, by a search over interchangeable classes that cuts a branch the moment its relaxation (every unplaced unit usable alone) fails, with the rest decided by one
 *  matching (Kuhn's augmenting paths). No limit on the sources tied: the search is not exponential in them where the relaxation decides, and over the 277 decks no call took over 71 ms. A tap bonus that fires only on a tap that made {C} (`PayBonus.ifColourless`) makes the tap a choice of two variants: one {C} mana and the bonus, or no {C} and no bonus. */

/** The sixth bit of a colour mask: colourless (`goldfish.ts`'s `COLORLESS`; a test pins them equal). */
export const PAY_COLORLESS = 32;

/** One extra mana a tap replacement adds when a source is tapped: of `colors`, and (`ifColourless`) only if the tap made at least one {C}. */
export interface PayBonus { colors: number; ifColourless: boolean }

/** A source on a board: what it makes when tapped there. `key` names the physical source across boards. */
export interface PaySource { key: string; mana: number; colors: number; bonus?: readonly PayBonus[] }

/** A payment: the board as it stood when it was paid, and what it cost (a colour set, or `"any"` for generic). */
export interface PayStep { board: readonly PaySource[]; pips: readonly (number | "any")[] }

/** The ways one tap of `s` can come out, each as the colour sets of its units. */
function variantsOf(s: PaySource): number[][] {
  const stat = (s.bonus ?? []).filter((b) => !b.ifColourless).map((b) => b.colors);
  const cond = (s.bonus ?? []).filter((b) => b.ifColourless).map((b) => b.colors);
  const plain = (c: number): number[] => Array.from({ length: s.mana }, () => c);
  if (cond.length === 0 || (s.colors & PAY_COLORLESS) === 0) return [[...plain(s.colors), ...stat]];
  const out: number[][] = [[PAY_COLORLESS, ...plain(s.colors).slice(1), ...stat, ...cond]];
  const rest = s.colors & ~PAY_COLORLESS;
  if (rest !== 0) out.push([...plain(rest), ...stat]);
  return out;
}

interface Unit { maskAt: Int32Array }
interface Pip { mask: number | "any"; at: number }

export function turnPayable(steps: readonly PayStep[], hold: { board: readonly PaySource[]; mana: number }): boolean {
  const nb = steps.length;
  const boards: readonly (readonly PaySource[])[] = [...steps.map((s) => s.board), hold.board];
  const pips: Pip[] = [];
  steps.forEach((s, at) => { for (const mask of s.pips) pips.push({ mask, at }); });
  for (let k = 0; k < hold.mana; k++) pips.push({ mask: "any", at: nb });
  if (pips.length === 0) return true;

  const mkUnit = (): Unit => ({ maskAt: new Int32Array(nb + 1).fill(-1) });
  const matches = (units: readonly Unit[]): boolean => {
    if (units.length < pips.length) return false;
    const owner = new Int32Array(units.length).fill(-1);
    const place = (p: number, tried: Uint8Array): boolean => {
      const pip = pips[p]!;
      for (let u = 0; u < units.length; u++) {
        if (tried[u]) continue;
        const m = units[u]!.maskAt[pip.at]!;
        if (m < 0) continue;
        if (pip.mask !== "any" && (m & pip.mask) === 0) continue;
        tried[u] = 1;
        if (owner[u]! < 0 || place(owner[u]!, tried)) { owner[u] = p; return true; }
      }
      return false;
    };
    for (let p = 0; p < pips.length; p++) if (!place(p, new Uint8Array(units.length))) return false;
    return true;
  };

  // THE COMMON TURN: every source makes one mana and carries no bonus on every board it is on, so each is one unit of one matching and nothing needs assigning.
  if (boards.every((b) => b.every((s) => s.mana === 1 && (s.bonus === undefined || s.bonus.length === 0)))) {
    const byKey = new Map<string, Unit>();
    boards.forEach((b, i) => { for (const s of b) { let u = byKey.get(s.key); if (!u) { u = mkUnit(); byKey.set(s.key, u); } u.maskAt[i] = s.colors; } });
    return matches([...byKey.values()]);
  }

  // Per key, the variants at each board (null where the source is not there).
  const keys: string[] = [];
  const seen = new Set<string>();
  for (const b of boards) for (const s of b) if (!seen.has(s.key)) { seen.add(s.key); keys.push(s.key); }
  const at = new Map<string, (number[][] | null)[]>();
  for (const k of keys) at.set(k, boards.map(() => null));
  boards.forEach((b, i) => { for (const s of b) if (s.mana > 0 || (s.bonus?.length ?? 0) > 0) at.get(s.key)![i] = variantsOf(s); });
  // The hold-up wants the most a source can make, so it gets the variant with the most units.
  for (const k of keys) { const v = at.get(k)![nb]; if (v) at.get(k)![nb] = [v.reduce((a, b) => (b.length > a.length ? b : a))]; }

  const single = (v: (number[][] | null)[]): boolean => v.every((x) => x === null || (x.length === 1 && x[0]!.length === 1));
  const singles: string[] = [];
  const multis: string[] = [];
  for (const k of keys) (single(at.get(k)!) ? singles : multis).push(k);

  const singleUnits: Unit[] = singles.map((k) => {
    const u = mkUnit();
    at.get(k)!.forEach((v, i) => { if (v) u.maskAt[i] = v[0]![0]!; });
    return u;
  });

  if (multis.length === 0) return matches(singleUnits);

  // THE ASSIGNMENT: interchangeable many-unit sources (the same variants on every board) form a class; each class is split among (step, variant) options and "unused", by a search that tries every split but cuts a branch the
  // moment its RELAXATION fails. The relaxation: the sources not yet placed make each of their units usable on its own, at any step they could still go to (one unit still pays one pip at most). Looser than the truth, so a
  // failing relaxation is a failing branch; and with it the search is not exponential in the number of tied sources, only in the splits the relaxation cannot rule out (a failing turn is ruled out near the root).
  const classes = new Map<string, string[]>();
  for (const k of multis) { const sig = JSON.stringify(at.get(k)); (classes.get(sig) ?? classes.set(sig, []).get(sig)!).push(k); }
  const pipsAt = new Array<number>(nb + 1).fill(0);
  for (const p of pips) pipsAt[p.at]!++;
  const list = [...classes.values()].map((ks) => {
    const v = at.get(ks[0]!)!;
    const options: { step: number; units: number[] }[] = [];
    v.forEach((vs, step) => { if (vs && pipsAt[step]! > 0) for (const units of vs) options.push({ step, units }); });
    return { n: ks.length, options };
  });
  /** `n` sources of a class, each unit of each usable at any of the options from `from` on. */
  const relaxedOf = (ci: number, from: number, n: number, into: Unit[]): void => {
    const { options } = list[ci]!;
    const width = options.slice(from).reduce((a, o) => Math.max(a, o.units.length), 0);
    for (let j = 0; j < n; j++) for (let k = 0; k < width; k++) {
      const u = mkUnit();
      for (let oi = from; oi < options.length; oi++) { const o = options[oi]!; if (k < o.units.length) u.maskAt[o.step] = u.maskAt[o.step]! < 0 ? o.units[k]! : u.maskAt[o.step]! | o.units[k]!; }
      into.push(u);
    }
  };
  const used = new Array<number>(nb + 1).fill(0);
  const chosen: Unit[] = [];
  const loose = (ci: number, from: number, left: number): boolean => {
    const units: Unit[] = [...singleUnits, ...chosen];
    if (ci < list.length) relaxedOf(ci, from, left, units);
    for (let cj = ci + 1; cj < list.length; cj++) relaxedOf(cj, 0, list[cj]!.n, units);
    return matches(units);
  };
  const dist = (ci: number): boolean => {
    if (ci === list.length) return matches([...singleUnits, ...chosen]);
    const { n, options } = list[ci]!;
    const go = (oi: number, left: number): boolean => {
      if (!loose(ci, oi, left)) return false;
      if (oi === options.length) return dist(ci + 1);
      const o = options[oi]!;
      for (let c = Math.min(left, pipsAt[o.step]! - used[o.step]!); c >= 0; c--) {
        used[o.step]! += c;
        const mark = chosen.length;
        for (let j = 0; j < c; j++) for (const m of o.units) { const u = mkUnit(); u.maskAt[o.step] = m; chosen.push(u); }
        const ok = go(oi + 1, left - c);
        chosen.length = mark;
        used[o.step]! -= c;
        if (ok) return true;
      }
      return false;
    };
    return go(0, n);
  };
  return dist(0);
}

/** A cost as pips: each coloured pip its colour set, the rest generic. */
export const payPips = (total: number, pipMasks: readonly number[]): (number | "any")[] => [
  ...pipMasks,
  ...Array.from({ length: Math.max(0, total - pipMasks.length) }, () => "any" as const),
];
