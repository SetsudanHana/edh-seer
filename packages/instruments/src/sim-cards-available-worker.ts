/** Worker thread of `sim-cards-available.ts`: a broadcast hands it the decks once; an item is one deck, one arm, one mode. Results come back in input order (`@edh-seer/data/parallel`). */
import { isMainThread } from "node:worker_threads";
import { serveWorker } from "@edh-seer/data/parallel";
import { ARMS, f1Check, f2Cells, type DeckInputs, type F1Result, type F2Cell } from "./sim-cards-available-core.js";

export interface Item { mode: "f1" | "f2"; deck: number; arm: 0 | 1; trials: number }
export interface Reply { f1?: F1Result; f2?: F2Cell[]; ms: number }

let decks: DeckInputs[] = [];
/** CEILING: F2 measures the FLAG-OFF engine (`clauses: false`, as F1 does). `vanillaOf` strips only the `tags.abilities` draw and search entries; it leaves `tags.units`, which the clause engine runs, and shifts the positions the units point at. T8 must make `vanillaOf` strip units before it deletes the flag-off engine, or F2 has nothing left to measure. */
export function run(item: Item): Reply {
  const t0 = performance.now();
  const deck = decks[item.deck]!, arm = ARMS[item.arm];
  return item.mode === "f1" ? { f1: f1Check(deck, arm, item.trials), ms: performance.now() - t0 } : { f2: f2Cells(deck, arm, item.trials, false), ms: performance.now() - t0 };
}
if (!isMainThread) serveWorker<Item, Reply>(run, (msg: DeckInputs[]) => { decks = msg; });
