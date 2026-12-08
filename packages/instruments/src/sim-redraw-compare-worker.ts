/** Worker thread of `sim-redraw-compare.ts`: a broadcast hands it the decks once; an item is one deck, one arm and one stream scheme. It returns the headline cells and, for the per-game scheme, a fingerprint of every game's opening hand and library. */
import { isMainThread } from "node:worker_threads";
import { serveWorker } from "@edh-seer/data/parallel";
import { simulateLegacy } from "@edh-seer/matcher/sim-engine-legacy";
import { canonicalDeck, noOpponentsOptions, seedOfText } from "@edh-seer/matcher/sim-entry";
import { ARMS, PORT_TURNS, type PortDeck } from "./sim-engine-port-core.js";
import { cellsOf, fingerprint, type Cell } from "./sim-redraw-compare-core.js";

export interface Item { deck: number; arm: 0 | 1; scheme: "run" | "perGame"; trials: number }
export interface Reply { deck: number; arm: 0 | 1; scheme: "run" | "perGame"; cells: Cell[]; opens: number[]; ms: number }

let decks: PortDeck[] = [];

export function run(item: Item): Reply {
  const deck = decks[item.deck]!;
  const arm = ARMS[item.arm];
  const c = canonicalDeck(deck.commanders, deck.library);
  const opens: number[] = [];
  const t0 = performance.now();
  const r = simulateLegacy(c.library, {
    trials: item.trials, turns: PORT_TURNS, seed: seedOfText(c.text), alsoPrice: c.commanders, holdUp: arm.holdUp, streams: item.scheme,
    ...noOpponentsOptions({ answers: deck.answers, protection: deck.protection }),
    observeOpen: (g) => { opens[g.trial] = fingerprint(`${g.hand.join("|")}#${g.library.join("|")}`); },
  });
  return { deck: item.deck, arm: item.arm, scheme: item.scheme, cells: cellsOf(r), opens, ms: performance.now() - t0 };
}
if (!isMainThread) serveWorker<Item, Reply>(run, (msg: PortDeck[]) => { decks = msg; });
