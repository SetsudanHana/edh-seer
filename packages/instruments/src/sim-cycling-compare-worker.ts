/** Worker thread of `sim-cycling-compare.ts`: a broadcast hands it the decks once, an item is one piece of a deck, or the deck whole. */
import { isMainThread } from "node:worker_threads";
import { serveWorker } from "@edh-seer/data/parallel";
import { writePart, type Stamp } from "./sim-cycling-compare-parts.js";
import type { PortDeck } from "./sim-engine-port-core.js";
import type { PieceRow, WholeRow } from "./sim-cycling-compare-core.js";
import { pieceRun, wholeRun } from "./sim-cycling-compare-run.js";

/** `piece` absent: the deck whole. `against`: the digests of the dry pass, and then the figures are worked out. `part`: the row is written there under `key` and not sent back. `until`: after this moment nothing is begun, and nothing is said. */
export interface Item { deck: number; key: string; trials: number; piece?: { from: number; n: number }; against?: Readonly<Record<string, string>>; part?: { dir: string; stamp: Stamp; cards: string }; until?: number }
export type Row = { piece: PieceRow } | { whole: WholeRow };
export type Reply = { key: string; row?: Row };
let decks: readonly PortDeck[] = [];
export function run(item: Item, from: readonly PortDeck[] = decks): Reply {
  if (item.until !== undefined && Date.now() > item.until) return { key: item.key };
  const deck = from[item.deck]!, row: Row = item.piece === undefined ? { whole: wholeRun(deck, item.trials) } : { piece: pieceRun(deck, item.piece, item.trials, item.against) };
  if (item.part === undefined) return { key: item.key, row };
  writePart(item.part.dir, item.part.stamp, item.key, item.part.cards, row);
  return { key: item.key };
}
if (!isMainThread) serveWorker<Item, Reply>((i) => run(i), (msg: PortDeck[]) => { decks = msg; });
