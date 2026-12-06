/** Worker thread of `sim-do-nothing.ts`: a broadcast hands it the decks once; an item is one deck and one arm. Results come back in input order (`@edh-seer/data/parallel`). */
import { isMainThread } from "node:worker_threads";
import { serveWorker } from "@edh-seer/data/parallel";
import { ARMS, dnCheck, type DeckInputs, type DnReport } from "./sim-do-nothing-core.js";

export interface Item { deck: number; arm: 0 | 1; trials: number }
export interface Reply { report: DnReport; ms: number }

let decks: DeckInputs[] = [];
export function run(item: Item): Reply {
  const t0 = performance.now();
  return { report: dnCheck(decks[item.deck]!, ARMS[item.arm], item.trials), ms: performance.now() - t0 };
}
if (!isMainThread) serveWorker<Item, Reply>(run, (msg: DeckInputs[]) => { decks = msg; });
