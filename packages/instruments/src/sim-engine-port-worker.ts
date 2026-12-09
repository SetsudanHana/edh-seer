/** Worker thread of `sim-engine-port.ts`: a broadcast hands it the decks once; an item is one deck and one arm, either the equality pair (options-on `simulate` against the fork, every counter per game) or the four-path timing (histograms; `product` is the entry's own call). */
import { createHash } from "node:crypto";
import { isMainThread } from "node:worker_threads";
import { serveWorker } from "@edh-seer/data/parallel";
import { ARMS, PORT_TURNS, forkRun, frozenRun, onRun, productRun, type ArmEqual, type PortDeck } from "./sim-engine-port-core.js";

export interface Item { deck: number; arm: 0 | 1; kind: "equal" | "time"; trials: number }
export type Reply = { kind: "equal"; deck: number; result: ArmEqual } | { kind: "time"; deck: number; arm: string; fork: number; on: number; frozen: number; product: number };

let decks: PortDeck[] = [];
const sha = (s: string): string => createHash("sha256").update(s).digest("hex");
const timed = (f: () => string): { ms: number; out: string } => { const t = performance.now(); const out = f(); return { ms: performance.now() - t, out }; };

export function run(item: Item): Reply {
  const deck = decks[item.deck]!;
  const arm = ARMS[item.arm];
  if (item.kind === "equal") {
    const on = timed(() => onRun(deck, arm, item.trials, PORT_TURNS));
    const fork = timed(() => forkRun(deck, arm, item.trials, PORT_TURNS));
    return { kind: "equal", deck: item.deck, result: { arm: arm.name, on: sha(on.out), fork: sha(fork.out), onMs: on.ms, forkMs: fork.ms } };
  }
  const o = { counters: "histogram" } as const;
  const fork = timed(() => forkRun(deck, arm, item.trials, PORT_TURNS, o));
  const on = timed(() => onRun(deck, arm, item.trials, PORT_TURNS, o));
  const frozen = timed(() => frozenRun(deck, arm, item.trials, PORT_TURNS));
  const product = timed(() => productRun(deck, arm, item.trials, PORT_TURNS, o));
  return { kind: "time", deck: item.deck, arm: arm.name, fork: fork.ms, on: on.ms, frozen: frozen.ms, product: product.ms };
}
if (!isMainThread) serveWorker<Item, Reply>(run, (msg: PortDeck[]) => { decks = msg; });
