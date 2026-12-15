/** THE POLICY (spec 2.6): the only module that chooses for us. E4a moves in the choices about LANDS, exactly as `legacy.ts` made them (no choice changed, no random number drawn in another order):
 *  - which land to play: among the lands that enter untapped (the replacement test, `compile.ts`) and whose own gate is met, the one that covers the most colours the hand wants and the board cannot make; else any live land; else any land (`chooseLand`). A land whose gate is unmet is never chosen over one that is met: Temple of the False God
 *    taps for nothing under five lands, so it is played as the fifth land and no earlier (owner 2026-08-25; the gate counts the land itself, hence `lands + 1`);
 *  - which land a search finds (owner rulings 2026-12-06): by need now, then the deck's colour weight (`chooseFetched`), for a fetchland and a fetch spell alike;
 *  - whether to activate a fetchland: at once, as the code has always cracked it (`chooseActivation`).
 *  The rules side (`land.ts`) asks; this module reads the state and draws from the policy stream. One policy is built per trial (`makeLandPolicy`); nothing here allocates per call beyond the candidate lists the choice itself makes. */
import type { BoardGate } from "../../gate.js";
import type { LandBoard } from "../../land-conditions.js";
import { pickLand, type Cost } from "../../goldfish.js";
import { entersTappedBy, fetchOf, type CardDef, type FetchActivation, type ManaAbility } from "./compile.js";
import type { Game } from "./state.js";

/** What the choice reads of a card of the deck. */
export interface PolicySlot { name: string; isLand: boolean; cost: Cost | null }

export interface LandPolicyEnv<S extends PolicySlot> {
  game: Game<S>;
  defs: ReadonlyMap<S, CardDef>;
  /** The lands on the battlefield (the view the board keeps), read for their colours and their count. */
  lands: readonly { colors: number; baseColors?: number; colourGate?: BoardGate }[];
  landsBoard(): LandBoard;
  /** The colours a source makes with the board as it stands (a gated source makes its gated colours once its gate holds). */
  nowColors(x: { colors: number; baseColors?: number; colourGate?: BoardGate }): number;
  /** The mana ability of a card (`compile.ts`): what it taps for, and its gate. */
  manaOf(card: S): ManaAbility;
  /** The pips of everything available to the player now (hand, commanders, priced activations). Set each turn by the caller: it reads the turn's own state. */
  needPips: () => number[];
  /** `runStream`: the one-stream scheme (`streams: "run"`), where a tie falls to hand order and a pool is rotated by a random offset. */
  runStream: boolean;
  /** The policy stream's next number. */
  rand(): number;
  shuffled<T>(xs: readonly T[]): T[];
  tiePick<T>(xs: readonly T[]): T;
  landWeight(card: S): number;
}

export interface LandPolicy<S> {
  /** The index in the hand of the land to play, or -1 for none. */
  chooseLand(): number;
  /** The land(s) a search finds: `bf` for the battlefield, `hand` the ones a split search sends to the hand first. Nothing is removed from the library. */
  chooseFetched(names: ReadonlySet<string>, nToHand: number): { bf: S | undefined; hand: S[] };
  /** The activation to make of a permanent just entered: a fetchland's, at once; none for anything else. */
  chooseActivation(card: S): FetchActivation | null;
}

export function makeLandPolicy<S extends PolicySlot>(env: LandPolicyEnv<S>): LandPolicy<S> {
  const { game, defs } = env;
  return {
    chooseLand(): number {
      const board = env.landsBoard();
      const lands = env.lands;
      const blank = (c: S): boolean =>
        env.manaOf(c).output.needsLands !== undefined && lands.length + 1 < env.manaOf(c).output.needsLands!;
      const live = (c: S): boolean => c.isLand && !blank(c);
      // COLOUR IS ASKED OF THE HAND BEFORE THE SHUFFLE IS. Among the lands that enter untapped and whose own gate is met, the one that covers the most colours the hand wants and the board cannot make wins; an exact tie is broken at random from the policy stream (`streams: "run"`: hand order, as it was).
      const untappedIdx: number[] = [];
      for (let i = 0; i < game.hand.length; i++) {
        if (live(game.hand[i]!) && !entersTappedBy(defs.get(game.hand[i]!)!, board)) untappedIdx.push(i);
      }
      let boardColors = 0;
      for (const l of lands) boardColors |= env.nowColors(l);
      const demandPips: number[] = [];
      for (const c of game.hand) if (!c.isLand && c.cost) demandPips.push(...c.cost.pips);
      // THE TIE (E1b): `pickLand` keeps the first of an exact tie, so the candidates go in a random policy order; the fallbacks, every candidate equal, a random one of them.
      const untappedOrder = env.shuffled(untappedIdx);
      const anyOf = (ok: (c: S) => boolean): number => { const at: number[] = []; for (let i = 0; i < game.hand.length; i++) if (ok(game.hand[i]!)) at.push(i); return at.length === 0 ? -1 : env.tiePick(at); };
      // All three are asked, in this order, whatever the first answers: each draws from the policy stream.
      return [
        untappedOrder.length > 0
          ? untappedOrder[pickLand(untappedOrder.map((i) => ({ colors: env.nowColors(env.manaOf(game.hand[i]!)) })), boardColors, demandPips)]!
          : -1,
        anyOf(live),
        anyOf((c) => c.isLand),
      ].find((i) => i >= 0) ?? -1;
    },

    // THE CHOICE OF A FETCH (owner rulings 2026-12-06): the pool is the library's lands the fetch's text can find; the hand lands (a split fetch) are chosen first, then the battlefield land; a pool of one gives the battlefield land and nothing to the hand. An exact tie is broken at random from the policy stream:
    // under "perGame" the pool is shuffled (the first tied card of a uniform order is a uniform pick), under "run" it is rotated by a random offset, as it always was. Nothing is removed from the library here.
    chooseFetched(names: ReadonlySet<string>, nToHand: number): { bf: S | undefined; hand: S[] } {
      const pool0 = game.library.filter((x) => x.isLand && names.has(x.name));
      // Under "run" the pool is rotated by one random offset (the old scheme, byte for byte; a rotation is NOT uniform over a tied subset). Under "perGame" the pool is in a uniformly random order, so the first of any tied set is a uniform pick from it.
      const rot = env.runStream && pool0.length > 0 ? Math.floor(env.rand() * pool0.length) : 0;
      const cands = env.runStream ? [...pool0.slice(rot), ...pool0.slice(0, rot)] : env.shuffled(pool0);
      let bc = 0;
      for (const l of env.lands) bc |= env.nowColors(l);
      const demand = env.needPips();
      const choose = (): S => { const j = pickLand(cands.map((x) => ({ colors: env.manaOf(x).colors })), bc, demand, cands.map((x) => env.landWeight(x))); const [x] = cands.splice(j, 1); bc |= env.manaOf(x!).colors; return x!; };
      const toHand: S[] = [];
      for (let k = 0; k < Math.min(nToHand, Math.max(0, cands.length - 1)); k++) toHand.push(choose());
      return { bf: cands.length > 0 ? choose() : undefined, hand: toHand };
    },

    chooseActivation(card: S): FetchActivation | null {
      const d = defs.get(card);
      return d !== undefined && d.activated.length > 0 ? fetchOf(d) ?? null : null;
    },
  };
}
