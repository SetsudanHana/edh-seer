/** Worker thread of `sim-engine-port.ts`: a broadcast hands it the decks once; an item is one deck and one arm, either the digest (the product's full result, every counter per game) or the three-path timing (histograms; `product` is the entry's own call). */
import { createHash } from "node:crypto";
import { isMainThread } from "node:worker_threads";
import { serveWorker } from "@edh-seer/data/parallel";
import { ARMS, PORT_TURNS, digestRun, forkRun, frozenRun, productRun, type DigestRow, type PortDeck } from "./sim-engine-port-core.js";

export interface Item { deck: number; arm: 0 | 1; kind: "digest" | "time"; trials: number }
export type Reply = { kind: "digest"; deck: number; row: DigestRow } | { kind: "time"; deck: number; arm: string; fork: number; frozen: number; product: number };

let decks: PortDeck[] = [];
const sha = (s: string): string => createHash("sha256").update(s).digest("hex");
const timed = (f: () => string): { ms: number; out: string } => { const t = performance.now(); const out = f(); return { ms: performance.now() - t, out }; };

export function run(item: Item): Reply {
  const deck = decks[item.deck]!;
  const arm = ARMS[item.arm];
  if (item.kind === "digest") {
    const d = (() => { const t = performance.now(); const out = digestRun(deck, arm, item.trials, PORT_TURNS, sha); return { out, ms: performance.now() - t }; })();
    return { kind: "digest", deck: item.deck, row: { id: deck.id, arm: arm.name, sha256: d.out.product, forkSha256: d.out.fork, ms: d.ms } };
  }
  const o = { counters: "histogram" } as const;
  const fork = timed(() => forkRun(deck, arm, item.trials, PORT_TURNS, o));
  const frozen = timed(() => frozenRun(deck, arm, item.trials, PORT_TURNS));
  const product = timed(() => productRun(deck, arm, item.trials, PORT_TURNS, o));
  return { kind: "time", deck: item.deck, arm: arm.name, fork: fork.ms, frozen: frozen.ms, product: product.ms };
}
if (!isMainThread) serveWorker<Item, Reply>(run, (msg: PortDeck[]) => { decks = msg; });
