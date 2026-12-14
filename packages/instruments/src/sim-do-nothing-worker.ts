/** Worker thread of `sim-do-nothing.ts`: a broadcast hands it the decks once; an item is one deck and one arm. Results come back in input order (`@edh-seer/data/parallel`). */
import { isMainThread } from "node:worker_threads";
import { serveWorker } from "@edh-seer/data/parallel";
import { ARMS, dnCheck, identityRun, type DeckInputs, type DnReport, type IdentityRow } from "./sim-do-nothing-core.js";

export interface Item { deck: number; arm: 0 | 1; trials: number; /** `--identity`: the per-game identity of the two arms on this deck, not the F3 check of one arm. */ identity?: true; /** `--identity --cast-trigger`: the identity with cast-trigger mana on (L1). */ castTrigger?: true; /** `--identity --scaling`: the identity with scaling mana read literally (L2). */ scaling?: true }
export interface Reply { report: DnReport | null; identity?: IdentityRow; ms: number }

let decks: DeckInputs[] = [];
export function run(item: Item): Reply {
  const t0 = performance.now();
  if (item.identity) return { report: null, identity: identityRun(decks[item.deck]!, item.trials, undefined, undefined, item.castTrigger === true, item.scaling === true), ms: performance.now() - t0 };
  return { report: dnCheck(decks[item.deck]!, ARMS[item.arm], item.trials), ms: performance.now() - t0 };
}
if (!isMainThread) serveWorker<Item, Reply>(run, (msg: DeckInputs[]) => { decks = msg; });
