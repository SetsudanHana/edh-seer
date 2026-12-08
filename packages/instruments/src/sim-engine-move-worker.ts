/** Worker thread of `sim-engine-move.ts`: a broadcast hands it the decks once. An item is one deck and one arm, either the PAIRED run ("game": OLD = `pay: "ledger"` and NEW = `pay: "pool"`, both with the E2 trace, NEW also with the commit counter, same entry seed and per-game streams; every game's record compared) or the three-path timing ("time": the product call, histograms, no trace). */
import { isMainThread } from "node:worker_threads";
import { serveWorker } from "@edh-seer/data/parallel";
import { simulateLegacy } from "@edh-seer/matcher/sim-engine-legacy";
import { canonicalDeck, noOpponentsOptions, seedOfText } from "@edh-seer/matcher/sim-entry";
import { ARMS, PORT_TURNS, frozenRun, type PortDeck } from "./sim-engine-port-core.js";
import { cellsOf, fingerprint, type Cell } from "./sim-redraw-compare-core.js";
import { compareRecords, countDiffering, extrasOf, summariseArm, type ArmSummary, type E2Flag, type Extras, type GameOutcome, type GameRecord } from "./sim-engine-move-core.js";

export interface Item { deck: number; arm: 0 | 1; kind: "game" | "time"; trials: number }
export type Reply =
  | { kind: "game"; deck: number; arm: 0 | 1; summary: ArmSummary; cellsOld: Cell[]; cellsNew: Cell[]; extrasOld: Extras; extrasNew: Extras; oldMs: number; newMs: number }
  | { kind: "time"; deck: number; arm: 0 | 1; now: number; old: number; frozen: number };

let decks: PortDeck[] = [];

type Per = number[][];
interface Shape {
  trials: number; manaAt: Per; cardsAvailableGames: Per; doNothingGames: Per; doNothingPayable: Per; doNothingHeld: Per;
  heldManaUpGames: Record<string, Per>; landsInHandGames: Record<string, Per>; neverCastableGames: number[]; plainCast: Per;
}

/** One game's record: every per-game counter the entry reads, per turn, and the hand at every turn (a column of one entry is per game). */
function recordOf(r: Shape, hands: readonly number[][], flag: E2Flag | undefined, g: number, turns: number): GameRecord {
  const col = (p: Per): number[] => Array.from({ length: turns }, (_, t) => p[t]?.[g] ?? -1);
  const rec: GameRecord = { hand: Array.from({ length: turns }, (_, t) => hands[g]?.[t] ?? -1), mana: col(r.manaAt), cardsAvailable: col(r.cardsAvailableGames), doNothing: col(r.doNothingGames), doNothingPayable: col(r.doNothingPayable), doNothingHeld: col(r.doNothingHeld), neverCastable: [r.neverCastableGames[g] ?? -1],
    // The three outputs no per-game column carries: the plain spells cast by each turn, the commander burst start (`fastStart`), and the `byCardCastable` hits.
    plainCast: Array.from({ length: turns }, (_, t) => flag?.plainTurns[t] ?? 0), fastStart: Array.from({ length: turns }, (_, t) => flag?.fastTurns[t] ?? 0), castableHits: Array.from({ length: turns }, (_, t) => flag?.castableTurns[t] ?? 0) };
  for (const [k, p] of Object.entries(r.heldManaUpGames)) rec[`heldManaUp.${k}`] = col(p);
  for (const [k, p] of Object.entries(r.landsInHandGames)) rec[`landsInHand.${k}`] = col(p);
  return rec;
}

function arm(deck: PortDeck, a: 0 | 1, trials: number, pay: "pool" | "ledger", trace: boolean) {
  const c = canonicalDeck(deck.commanders, deck.library);
  const hands: number[][] = [];
  const flags: E2Flag[] = [];
  const t0 = performance.now();
  const r = simulateLegacy(c.library, {
    trials, turns: PORT_TURNS, seed: seedOfText(c.text), alsoPrice: c.commanders, holdUp: ARMS[a].holdUp, streams: "perGame", pay,
    ...noOpponentsOptions({ answers: deck.answers, protection: deck.protection, cardsAvailable: "perGame", doNothing: "perGame", heldManaUp: "perGame", landsInHand: "perGame", neverCastable: "perGame" }),
    ...(trace ? { e2Trace: (g: E2Game) => { flags[g.trial] = g; }, ...(pay === "pool" ? { commitCounter: true } : {}) } : {}),
    observe: (g) => { (hands[g.trial] ??= [])[g.turn - 1] = fingerprint(g.hand.join("|")); },
  });
  return { r: r as unknown as Shape, cells: cellsOf(r as never), hands, flags, ms: performance.now() - t0 };
}
type E2Game = import("@edh-seer/matcher/sim-engine-legacy").E2Game;

export function run(item: Item): Reply {
  const deck = decks[item.deck]!;
  if (item.kind === "time") {
    const timed = (f: () => unknown): number => { const t = performance.now(); f(); return performance.now() - t; };
    const hist = (pay: "pool" | "ledger"): number => timed(() => { const c = canonicalDeck(deck.commanders, deck.library); simulateLegacy(c.library, { trials: item.trials, turns: PORT_TURNS, seed: seedOfText(c.text), alsoPrice: c.commanders, holdUp: ARMS[item.arm].holdUp, streams: "perGame", pay, ...noOpponentsOptions({ answers: deck.answers, protection: deck.protection }) }); });
    return { kind: "time", deck: item.deck, arm: item.arm, now: hist("pool"), old: hist("ledger"), frozen: timed(() => frozenRun(deck, ARMS[item.arm], item.trials, PORT_TURNS)) };
  }
  const old = arm(deck, item.arm, item.trials, "ledger", true);
  const now = arm(deck, item.arm, item.trials, "pool", true);
  // THE TRACE CHANGES NOTHING: the same NEW run with no trace must hold every game's record (the columns the trace does not carry).
  const bare = arm(deck, item.arm, item.trials, "pool", false);
  const traceDiff = countDiffering(Array.from({ length: item.trials }, (_, g) => recordOf(now.r, now.hands, undefined, g, PORT_TURNS)), Array.from({ length: item.trials }, (_, g) => recordOf(bare.r, bare.hands, undefined, g, PORT_TURNS)));
  const outs: GameOutcome[] = [];
  for (let g = 0; g < item.trials; g++) {
    const moved = compareRecords(recordOf(old.r, old.hands, old.flags[g], g, PORT_TURNS), recordOf(now.r, now.hands, now.flags[g], g, PORT_TURNS));
    const none: E2Flag = { split: 0, splitWitnessed: 0, unexplained: 0, ledgerOnly: 0, offPhase: false, holdFloat: 0, commitRefused: 0, keeperDropped: 0, keeperHeld: 0, plainTurns: [], fastTurns: [], castableTurns: [] };
    // `offPhase` is read in BOTH arms: a tutor or the mulligan can take the card in the ledger arm only.
    const flag = { ...(now.flags[g] ?? none), offPhase: (now.flags[g]?.offPhase ?? false) || (old.flags[g]?.offPhase ?? false) };
    outs.push({ game: g, flag, ...(moved ? { moved } : {}) });
  }
  const extras = (x: Shape): Extras => extrasOf(x.plainCast[PORT_TURNS - 1] ?? [], x.doNothingPayable);
  return { kind: "game", deck: item.deck, arm: item.arm, summary: summariseArm(outs, 10, traceDiff), cellsOld: old.cells, cellsNew: now.cells, extrasOld: extras(old.r), extrasNew: extras(now.r), oldMs: old.ms, newMs: now.ms };
}
if (!isMainThread) serveWorker<Item, Reply>(run, (msg: PortDeck[]) => { decks = msg; });
