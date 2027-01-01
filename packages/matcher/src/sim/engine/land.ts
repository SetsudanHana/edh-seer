/** LAND PLAY AND THE FETCHLAND'S ACTIVATION: the rules side (spec 2.3, 2.4). Which land to play and which to fetch is the policy's (`policy.ts`); this module moves the cards.
 *  A land is played as a special action (CR 116.2a, 305.1): it leaves the hand, enters the battlefield (the replacements apply as it enters, CR 614.12 -- the caller's `make`), counts against the turn's land plays (CR 305.2), and the `land-play` event follows.
 *  A fetchland is an activated ability: its cost is its sacrifice (CR 701.21: it goes to the graveyard), and the effect searches the library and puts the land onto the battlefield. A found land is PUT there, not played: it does not count against the land plays (CR 305.2 counts plays only). */
import type { FetchActivation } from "./compile.js";
import { EV_LAND_PLAY, type ActionSink } from "./events.js";
import type { Game, Permanent } from "./state.js";

/** What the caller makes of a land card. `make` builds the permanent with the entry's replacements applied (`effectTapped`: the land arrives tapped because an effect says so, a fetch's "tapped"; `fetched`: it was put there by a search, not played) and `enter` puts it on the battlefield. */
export interface LandRules<C, P extends Permanent<C>> {
  make(card: C, effectTapped: boolean, fetched: boolean): P;
  enter(p: P): void;
  /** How many lands the controller has on the battlefield now. */
  landsOnBoard(): number;
  /** E5b T3: the caller's own SACRIFICE of `p` (it leaves its views, the sacrifice and leave events are emitted, its subscriptions go). The caller pays the cost itself with it, as the ability is activated, and passes `costPaid` to `activateFetch`. */
  sacrifice?(p: P): void;
  /** The library is shuffled once the search is over, found or not (CR 701.24a). */
  shuffle?(): void;
}

/** The part of the policy a fetch activation asks: the one land to put onto the battlefield (`bf`), chosen from the library's lands that are in `names`. */
export interface FetchChooser<C> { chooseFetched(names: ReadonlySet<string>, nToHand: number): { bf: C | undefined; hand: C[] } }

/** PLAY the land at `hand[at]`, or refuse (`null`) when the turn's land plays are used up (CR 305.2). On success the card has left the hand, entered, and `land-play` has been emitted; the permanent is returned. */
export function playLand<C, P extends Permanent<C>>(g: Game<C, P>, at: number, rules: LandRules<C, P>, sink: ActionSink<C>): P | null {
  if (g.landsPlayed >= g.landsAllowed) return null;
  const card = g.hand.splice(at, 1)[0]!;
  g.landsPlayed++;
  const p = rules.make(card, false, false);
  rules.enter(p);
  if (sink !== null) sink(EV_LAND_PLAY, card);
  return p;
}

/** SACRIFICE a permanent (CR 701.21): it leaves the battlefield for its owner's graveyard. Only a permanent with no entry in the caller's board views (a fetchland has none) may be sacrificed this way; the one just entered is the last, so the search from the end is one step. */
export function sacrificePermanent<C, P extends Permanent<C>>(g: Game<C, P>, p: P): void {
  g.battlefield.splice(g.battlefield.lastIndexOf(p), 1);
  g.graveyard.push(p.card!);
}

/** ACTIVATE a fetchland (a search-put effect): pay its cost (the sacrifice), then search -- the policy names the land -- and put it onto the battlefield, tapped if the effect says so (unless the board already holds `untapsAt` lands) or its own replacement does. An empty pool finds nothing
 *  (CR 701.23b: a search for a quality may come up empty) and the sacrifice, being part of the cost, has been paid all the same. Returns the land put onto the battlefield, or `null`. */
export function activateFetch<C, P extends Permanent<C>>(g: Game<C, P>, p: P, a: FetchActivation, rules: LandRules<C, P>, policy: FetchChooser<C>, costPaid?: true): P | null {
  if (costPaid !== true) sacrificePermanent(g, p);
  const f = policy.chooseFetched(a.effect.names, 0).bf;
  if (f === undefined) { rules.shuffle?.(); return null; }
  g.library.splice(g.library.indexOf(f), 1);
  const effectTapped = a.effect.tapped && !(a.effect.untapsAt !== undefined && rules.landsOnBoard() >= a.effect.untapsAt);
  const found = rules.make(f, effectTapped, true);
  rules.enter(found);
  rules.shuffle?.();
  return found;
}
