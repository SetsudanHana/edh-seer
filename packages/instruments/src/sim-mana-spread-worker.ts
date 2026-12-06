/** Worker thread of `sim-mana-spread.ts`: a broadcast hands it the decks once; an item is one deck at one trial count. Results come back in input order (`@edh-seer/data/parallel`). */
import { isMainThread } from "node:worker_threads";
import { serveWorker } from "@edh-seer/data/parallel";
import { spreadCell, type DeckInputs, type SpreadCell } from "./sim-mana-spread-core.js";

export interface Item { deck: number; trials: number }
export interface Reply { cell: SpreadCell; ms: number }

let decks: DeckInputs[] = [];
export function run(item: Item): Reply {
  const t0 = performance.now();
  return { cell: spreadCell(decks[item.deck]!, item.trials), ms: performance.now() - t0 };
}
if (!isMainThread) serveWorker<Item, Reply>(run, (msg: DeckInputs[]) => { decks = msg; });
