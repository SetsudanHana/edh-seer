/** Worker thread of `sim-redraw-compare.ts`: a broadcast hands it the decks once; an item is one deck, one policy arm and one role: OLD (`run`, seed tag S), OLD' (`run`, seed tag S') or NEW (`perGame`, seed tag S). It returns the headline cells, a fingerprint of every game's opening hand and library, and the per-game values the pairing check reads. */
import { isMainThread } from "node:worker_threads";
import { serveWorker } from "@edh-seer/data/parallel";
import { simulateLegacy } from "@edh-seer/matcher/sim-engine-legacy";
import { canonicalDeck, noOpponentsOptions, seedOfText } from "@edh-seer/matcher/sim-entry";
import { ARMS, PORT_TURNS, type PortDeck } from "./sim-engine-port-core.js";
import { cellsOf, fingerprint, type Cell } from "./sim-redraw-compare-core.js";

export type Role = "old" | "oldPrime" | "new";
export interface Item { deck: number; arm: 0 | 1; role: Role; /** The seed text is the deck's canonical text + "\n#" + tag. */ tag: string; trials: number }
export interface Reply { deck: number; arm: 0 | 1; role: Role; cells: Cell[]; opens: number[]; /** Per game: 1 when mana >= 6 at T6, and the cards available at the end of T8. */ mana6: number[]; cards8: number[]; ms: number }

let decks: PortDeck[] = [];

export function run(item: Item): Reply {
  const deck = decks[item.deck]!;
  const arm = ARMS[item.arm];
  const c = canonicalDeck(deck.commanders, deck.library);
  const opens: number[] = [];
  const t0 = performance.now();
  const r = simulateLegacy(c.library, {
    trials: item.trials, turns: PORT_TURNS, seed: seedOfText(`${c.text}\n#${item.tag}`), alsoPrice: c.commanders, holdUp: arm.holdUp, streams: item.role === "new" ? "perGame" : "run",
    ...noOpponentsOptions({ answers: deck.answers, protection: deck.protection, cardsAvailable: "perGame" }),
    observeOpen: (g) => { opens[g.trial] = fingerprint(`${g.hand.join("|")}#${g.library.join("|")}`); },
  });
  const games = (r as { cardsAvailableGames?: number[][] }).cardsAvailableGames;
  if (games === undefined) throw new Error("result has no cardsAvailableGames");
  return { deck: item.deck, arm: item.arm, role: item.role, cells: cellsOf(r), opens, mana6: r.manaAt[5]!.map((m) => (m >= 6 ? 1 : 0)), cards8: games[7]!, ms: performance.now() - t0 };
}
if (!isMainThread) serveWorker<Item, Reply>(run, (msg: PortDeck[]) => { decks = msg; });
