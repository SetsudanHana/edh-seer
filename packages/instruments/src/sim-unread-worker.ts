/** Worker thread of `sim-unread.ts`: a broadcast hands it the decks once; an item is one deck and one arm. Results come back in input order (`@edh-seer/data/parallel`). */
import { isMainThread } from "node:worker_threads";
import { serveWorker } from "@edh-seer/data/parallel";
import { ARMS, unreadCheck, type DeckInputs, type UnreadReport } from "./sim-unread-core.js";

export interface Item { deck: number; arm: 0 | 1; trials: number }
export interface Reply { report: UnreadReport; ms: number }

let decks: DeckInputs[] = [];
export function run(item: Item): Reply {
  const t0 = performance.now();
  return { report: unreadCheck(decks[item.deck]!, ARMS[item.arm], item.trials), ms: performance.now() - t0 };
}
if (!isMainThread) serveWorker<Item, Reply>(run, (msg: DeckInputs[]) => { decks = msg; });
