/** Worker thread of `sim-engine-move.ts`: a broadcast hands it the decks once. An item is one deck and one arm, either the PAIRED run ("game": OLD = `pay: "ledger"` and NEW = `pay: "pool"`, both with the E2 trace, NEW also with the commit counter, same entry seed and per-game streams; every game's record compared) or the three-path timing ("time": the product call, histograms, no trace). */
import { isMainThread } from "node:worker_threads";
import { serveWorker } from "@edh-seer/data/parallel";
import { createHash } from "node:crypto";
import { readCastTriggers, readScaling, simulateLegacy } from "@edh-seer/matcher/sim-engine-legacy";
import { EV_CAST } from "@edh-seer/matcher/sim-events";
import type { ChangedCard } from "@edh-seer/matcher/sim-clause-changed";
import { ExposureTracker, exposureRow, kindSetsOf, offClassOf, onClassOf, touchedCards, type EffectEntry, type ExposureRow } from "./sim-engine-move-exposure-core.js";
import { clauseAttribution, isUnexposed, pairedSumsOf, type Cell as ClauseCell, type ClausesRow, type PairedSums } from "./sim-engine-move-clauses-core.js";
import { canonicalDeck, legacyCallOf, noOpponentsOptions, pairArmOptions, seedOfText, simResultJson, simulateCanonical, simulatePair } from "@edh-seer/matcher/sim-entry";
import { drawOf, frontTypeLine, landToHandOf, parseCost } from "@edh-seer/matcher/goldfish";
import { compileClauses } from "@edh-seer/matcher/sim-clauses";
import { castableManaCost } from "@edh-seer/matcher/split-cost";
import { countsAsLand } from "@edh-seer/matcher/typeline";
import { refSym } from "@edh-seer/matcher/sim-pay-reference-board";
import { ARMS, PORT_TURNS, frozenRun, type PortDeck } from "./sim-engine-port-core.js";
import { cellsOf, fingerprint, type Cell } from "./sim-redraw-compare-core.js";
import { castAttributed, scaleAttributed, type ScaleRow, type CastRow, attributeMoved, strictAttribution, compareRecords, heldClassOf, pairedStats, reserveKind, type HeldRow, type ReserveKind, extrasOf, noRef, summariseArm, type ArmSummary, type TapsUnflagged, type E2Flag, type Extras, type GameOutcome, type GameRecord, type Identity, type RefSample } from "./sim-engine-move-core.js";

export interface Item { deck: number; arm: 0 | 1; kind: "game" | "time" | "commit" | "taps" | "taps-time" | "taps-digest" | "timings" | "held" | "held-time" | "cast-trigger" | "cast-trigger-time" | "scaling" | "scaling-time" | "clauses" | "clauses-time" | "exposure"; trials: number; /** `clauses` kind: the instrument's own A/A: NEW also runs with `clauses` off, so every game must be equal. */ aa?: boolean; /** `commit` kind: also run the deck-arm with the counter off and compare the sha256 of the full result. */ verify?: boolean; /** `taps-digest` kind: leave `taps` out, so the run takes the option's default (the flip, E4b task 10). */ defaultTaps?: boolean; /** `timings` kind: the fork (pay "ledger", streams "run") instead of the product path. */ fork?: boolean; /** `timings` kind with `fork`: keep the fork's per-game streams (a diagnostic: the fork's own `"run"` stream is one stream shared by every game, so a changed draw in one game shifts the games after it). */ forkPerGame?: boolean; /** Run `memoCheck` (default on). */ memoCheck?: boolean }
export type Reply =
  | { kind: "exposure"; deck: number; arm: 0 | 1; row: Omit<ExposureRow, "deck">; /** The static effect classes of the touched cards (arm 0 only; no game outcome). */ effects: Omit<EffectEntry, "deck">[] }
  | { kind: "clauses"; deck: number; rows: Omit<ClausesRow, "deck">[]; changed: ChangedCard[] }
  | { kind: "clauses-time"; deck: number; off: number; on: number }
  | { kind: "cast-trigger"; deck: number; rows: Omit<CastRow, "deck">[] }
  | { kind: "cast-trigger-time"; deck: number; off: number; on: number }
  | { kind: "scaling"; deck: number; rows: Omit<ScaleRow, "deck">[] }
  | { kind: "scaling-time"; deck: number; off: number; on: number }
  | { kind: "held"; deck: number; row: Omit<HeldRow, "deck"> }
  | { kind: "held-time"; deck: number; pair: number; frozenPair: number; held: number; hold2: number }
  | { kind: "timings"; deck: number; arm: 0 | 1; hashes: string[]; timing: number[]; cells: Cell[]; extras: Extras; ms: number }
  | { kind: "taps-digest"; deck: number; arm: 0 | 1; sha256: string }
  | { kind: "taps-time"; deck: number; arm: 0 | 1; hindsight: number; committed: number }
  | { kind: "taps"; deck: number; arm: 0 | 1; games: number; moved: number; flaggedGames: number; movedUnflagged: number; firstUnflagged: TapsUnflagged[]; cellsOld: Cell[]; cellsNew: Cell[]; extrasOld: Extras; extrasNew: Extras; oldMs: number; newMs: number }
  | { kind: "game"; deck: number; arm: 0 | 1; summary: ArmSummary; cellsOld: Cell[]; cellsNew: Cell[]; extrasOld: Extras; extrasNew: Extras; oldMs: number; newMs: number }
  | { kind: "time"; deck: number; arm: 0 | 1; now: number; old: number; frozen: number }
  | { kind: "commit"; deck: number; arm: 0 | 1; games: number; flaggedGames: number; checks: number; commitDifferingChecks: number; commitReverse: number; ms: number; /** Set only with `verify`: the result with the counter on is byte for byte the result with it off. */ digestEqual?: boolean };

let decks: PortDeck[] = [];
/** For a test: what a broadcast does. */
export function setDecks(d: PortDeck[]): void { decks = d; }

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

/** The checks the item-(f) reservoir keeps (distinct ones are taken from it) and how many it takes. */
const RESERVOIR = 200, SAMPLE = 40, REF_WALL_MS = 1000, REF_BUDGET = 50_000_000;
interface Sampled { steps: { board: PaySource[]; pips: (number | "any")[]; phase: number }[]; hold: { board: PaySource[]; mana: number }; verdict: boolean }
type PaySource = { key: string; mana: number; colors: number; bonus?: readonly { colors: number; ifColourless: boolean }[] };

function arm(deck: PortDeck, a: 0 | 1, trials: number, pay: "pool" | "ledger", mode: { trace: boolean; memoCheck?: boolean; sample?: Sampled[] }) {
  const c = canonicalDeck(deck.commanders, deck.library);
  const hands: number[][] = [];
  const flags: E2Flag[] = [];
  // THE RESERVOIR (item f): every agreeing multi-unit check is offered; each of the first RESERVOIR is kept and later ones replace a random slot with falling probability (a seeded stream, so a re-run draws the same).
  let seen = 0, st = (seedOfText(c.text) ^ (a + 1) * 0x9e3779b1) >>> 0;
  const next = (): number => { st = (Math.imul(st, 1664525) + 1013904223) >>> 0; return st / 4294967296; };
  const offer = (steps: readonly { board: readonly PaySource[]; pips: readonly (number | "any")[]; phase?: number }[], hold: { board: readonly PaySource[]; mana: number }, verdict: boolean): void => {
    seen++;
    const slot = mode.sample!.length < RESERVOIR ? mode.sample!.length : Math.floor(next() * seen);
    if (slot >= RESERVOIR) return;
    const copy = (b: readonly PaySource[]): PaySource[] => b.map((x) => ({ ...x, ...(x.bonus ? { bonus: x.bonus.map((y) => ({ ...y })) } : {}) }));
    mode.sample![slot] = { steps: steps.map((x) => ({ board: copy(x.board), pips: [...x.pips], phase: x.phase ?? 0 })), hold: { board: copy(hold.board), mana: hold.mana }, verdict };
  };
  const t0 = performance.now();
  const r = simulateLegacy(c.library, {
    trials, turns: PORT_TURNS, seed: seedOfText(c.text), alsoPrice: c.commanders, holdUp: ARMS[a].holdUp, streams: "perGame", pay, taps: "hindsight" as const,
    ...noOpponentsOptions({ answers: deck.answers, protection: deck.protection, cardsAvailable: "perGame", doNothing: "perGame", heldManaUp: "perGame", landsInHand: "perGame", neverCastable: "perGame" }),
    ...(mode.trace ? { e2Trace: (g: E2Game) => { flags[g.trial] = g; }, ...(pay === "pool" ? { commitCounter: true } : {}), ...(mode.sample ? { e2Sample: offer } : {}) } : {}),
    ...(mode.memoCheck ? { memoCheck: true } : {}),
    observe: (g) => { (hands[g.trial] ??= [])[g.turn - 1] = fingerprint(g.hand.map((x) => x.name).join("|")); },
  });
  // THE FULL RESULT, as the entry returns it (`simResultJson`): hashed, so the trace's effect on ANY field is seen.
  const hash = createHash("sha256").update(JSON.stringify(simResultJson(r))).digest("hex");
  return { r: r as unknown as Shape, cells: cellsOf(r as never), hands, flags, ms: performance.now() - t0, hash };
}
/** Item (f): up to SAMPLE distinct sampled checks go to the explicit-tap reference; a decided answer that is not the pool's is a mismatch. */
function refCheck(reservoir: readonly Sampled[]): RefSample {
  const out = noRef();
  const seen = new Set<string>();
  const t0 = performance.now();
  for (const x of reservoir) {
    if (x === undefined || out.sampled >= SAMPLE) continue;
    const key = JSON.stringify([x.steps, x.hold]);
    if (seen.has(key)) continue;
    seen.add(key);
    out.sampled++;
    if (x.verdict) out.yes++; else out.no++;
    const r = refSym(x.steps, x.hold, REF_BUDGET, REF_WALL_MS);
    if (r.ok === undefined) out.undecided++;
    else { out.decided++; if (r.ok !== x.verdict) { out.mismatches++; out.first ??= `pool ${x.verdict}, reference ${r.ok}: ${x.steps.length} steps (pips ${x.steps.map((y) => y.pips.join(".")).join(" / ")}), hold-up ${x.hold.mana}`; } }
  }
  out.ms = performance.now() - t0;
  return out;
}
type E2Game = import("@edh-seer/matcher/sim-engine-legacy").E2Game;

/** `--mode commit-count` (E4b task 7): one deck-arm on the product path (`pay: "pool"`, no trace) with the stricter commit counter (`commitChecks`): per game, every payment check also asked of committed taps. Counting only. */
function commitCount(deck: PortDeck, a: 0 | 1, trials: number, verify: boolean): Extract<Reply, { kind: "commit" }> {
  const c = canonicalDeck(deck.commanders, deck.library);
  let flaggedGames = 0, games = 0, checks = 0, commitDifferingChecks = 0, commitReverse = 0;
  const t0 = performance.now();
  const base = {
    trials, turns: PORT_TURNS, seed: seedOfText(c.text), alsoPrice: c.commanders, holdUp: ARMS[a].holdUp, streams: "perGame" as const, pay: "pool" as const, taps: "hindsight" as const,
    ...noOpponentsOptions({ answers: deck.answers, protection: deck.protection, cardsAvailable: "perGame", doNothing: "perGame", heldManaUp: "perGame", landsInHand: "perGame", neverCastable: "perGame" }),
  };
  const r = simulateLegacy(c.library, {
    ...base, commitChecks: true,
    commitTrace: (g) => { games++; checks += g.checks; commitDifferingChecks += g.differing; commitReverse += g.reverse; if (g.flagged) flaggedGames++; },
  });
  const ms = performance.now() - t0;
  const hash = (x: unknown): string => createHash("sha256").update(JSON.stringify(simResultJson(x as never))).digest("hex");
  const digestEqual = verify ? hash(r) === hash(simulateLegacy(c.library, base)) : undefined;
  return { kind: "commit", deck: 0, arm: a, games, flaggedGames, checks, commitDifferingChecks, commitReverse, ms, ...(digestEqual === undefined ? {} : { digestEqual }) };
}

/** `--mode commit` (E4b task 9): one deck-arm twice on the product pool, paired by game. OLD = hindsight taps with the stricter counter on (which games hold a flagged check) and the E2 trace (the per-game plain-cast columns); NEW = `taps: "committed"` with the trace. A game MOVED when any per-game record differs (`compareRecords`, as E2's move mode); a moved game with no flagged check is `movedUnflagged`. */
function tapsRun(deck: PortDeck, a: 0 | 1, trials: number): Extract<Reply, { kind: "taps" }> {
  const c = canonicalDeck(deck.commanders, deck.library);
  const go = (committed: boolean): { r: Shape; hands: number[][]; flags: E2Flag[]; flagged: boolean[]; ms: number; cells: Cell[] } => {
    const hands: number[][] = [], flags: E2Flag[] = [], flagged: boolean[] = [];
    const t0 = performance.now();
    const r = simulateLegacy(c.library, {
      trials, turns: PORT_TURNS, seed: seedOfText(c.text), alsoPrice: c.commanders, holdUp: ARMS[a].holdUp, streams: "perGame", pay: "pool", taps: committed ? "committed" as const : "hindsight" as const,
      ...noOpponentsOptions({ answers: deck.answers, protection: deck.protection, cardsAvailable: "perGame", doNothing: "perGame", heldManaUp: "perGame", landsInHand: "perGame", neverCastable: "perGame" }),
      e2Trace: (g: E2Game) => { flags[g.trial] = g; },
      ...(committed ? {} : { commitChecks: true, commitTrace: (g: { trial: number; flagged: boolean }) => { flagged[g.trial] = g.flagged; } }),
      observe: (g) => { (hands[g.trial] ??= [])[g.turn - 1] = fingerprint(g.hand.map((x) => x.name).join("|")); },
    });
    return { r: r as unknown as Shape, hands, flags, flagged, ms: performance.now() - t0, cells: cellsOf(r as never) };
  };
  const old = go(false), now = go(true);
  let moved = 0, flaggedGames = 0, movedUnflagged = 0;
  const firstUnflagged: TapsUnflagged[] = [];
  for (let g = 0; g < trials; g++) {
    const m = compareRecords(recordOf(old.r, old.hands, old.flags[g], g, PORT_TURNS), recordOf(now.r, now.hands, now.flags[g], g, PORT_TURNS));
    const f = old.flagged[g] === true;
    if (f) flaggedGames++;
    if (m) { moved++; if (!f) { movedUnflagged++; if (firstUnflagged.length < 5) firstUnflagged.push({ game: g, turn: m.turn, check: m.check }); } }
  }
  const extras = (x: Shape): Extras => extrasOf(x.plainCast[PORT_TURNS - 1] ?? [], x.doNothingPayable);
  return { kind: "taps", deck: 0, arm: a, games: trials, moved, flaggedGames, movedUnflagged, firstUnflagged, cellsOld: old.cells, cellsNew: now.cells, extrasOld: extras(old.r), extrasNew: extras(now.r), oldMs: old.ms, newMs: now.ms };
}

/** `--mode timings-dump` and `--mode timings` (E4b task 11): one deck-arm on the product path (committed taps) with the E2 trace, and per game a short hash of the whole per-game record (every column `compareRecords` reads, the hand at every turn, the plain-cast, burst and castable columns): two runs on different code are compared game by game by their hashes. `timing`: the permanents the game put on the battlefield that carry a static fixer, a landfall trigger or a tap bonus (0 on code that does not count them). */
function timingsRun(deck: PortDeck, a: 0 | 1, trials: number, fork: boolean, forkPerGame: boolean): Extract<Reply, { kind: "timings" }> {
  const c = canonicalDeck(deck.commanders, deck.library);
  const hands: number[][] = [], flags: E2Game[] = [];
  const t0 = performance.now();
  const r = simulateLegacy(c.library, {
    trials, turns: PORT_TURNS, seed: seedOfText(c.text), alsoPrice: c.commanders, holdUp: ARMS[a].holdUp, ...(fork ? { streams: forkPerGame ? "perGame" as const : "run" as const, pay: "ledger" as const } : { streams: "perGame" as const, pay: "pool" as const, taps: "committed" as const }),
    ...noOpponentsOptions({ answers: deck.answers, protection: deck.protection, cardsAvailable: "perGame", doNothing: "perGame", heldManaUp: "perGame", landsInHand: "perGame", neverCastable: "perGame" }),
    e2Trace: (g: E2Game) => { flags[g.trial] = g; },
    observe: (g) => { (hands[g.trial] ??= [])[g.turn - 1] = fingerprint(g.hand.map((x) => x.name).join("|")); },
  });
  const hashes: string[] = [], timing: number[] = [];
  for (let g = 0; g < trials; g++) {
    const rec = recordOf(r as unknown as Shape, hands, flags[g] as unknown as E2Flag | undefined, g, PORT_TURNS);
    hashes.push(createHash("sha1").update(JSON.stringify(rec)).digest("hex").slice(0, 12));
    timing.push((flags[g] as { timingCards?: number } | undefined)?.timingCards ?? 0);
  }
  const x = r as unknown as Shape;
  return { kind: "timings", deck: 0, arm: a, hashes, timing, cells: cellsOf(r as never), extras: extrasOf(x.plainCast[PORT_TURNS - 1] ?? [], x.doNothingPayable), ms: performance.now() - t0 };
}

/** `--mode commit-time`: the product call (histograms, no trace) with hindsight and with committed taps, ALTERNATING (H C H C), so a slow second does not fall on one path; the two paths' times in ms, two rounds summed. */
function tapsTime(deck: PortDeck, a: 0 | 1, trials: number): Extract<Reply, { kind: "taps-time" }> {
  const call = (committed: boolean): number => { const t = performance.now(); const c = canonicalDeck(deck.commanders, deck.library); simulateLegacy(c.library, { trials, turns: PORT_TURNS, seed: seedOfText(c.text), alsoPrice: c.commanders, holdUp: ARMS[a].holdUp, streams: "perGame", pay: "pool", taps: committed ? "committed" as const : "hindsight" as const, ...noOpponentsOptions({ answers: deck.answers, protection: deck.protection }) }); return performance.now() - t; };
  let hindsight = 0, committed = 0;
  for (let i = 0; i < 2; i++) { hindsight += call(false); committed += call(true); }
  return { kind: "taps-time", deck: 0, arm: a, hindsight, committed };
}

/** `--mode commit-digest`: sha256 of the full product result (`simResultJson`) with `taps: "committed"` (or, with `defaultTaps`, no `taps` option: the default), no trace. A verdict-identical speed change leaves every one of these as it was. */
function tapsDigest(deck: PortDeck, a: 0 | 1, trials: number, defaultTaps: boolean): Extract<Reply, { kind: "taps-digest" }> {
  const c = canonicalDeck(deck.commanders, deck.library);
  const r = simulateLegacy(c.library, {
    trials, turns: PORT_TURNS, seed: seedOfText(c.text), alsoPrice: c.commanders, holdUp: ARMS[a].holdUp, streams: "perGame", pay: "pool", ...(defaultTaps ? {} : { taps: "committed" as const }),
    ...noOpponentsOptions({ answers: deck.answers, protection: deck.protection, cardsAvailable: "perGame", doNothing: "perGame", heldManaUp: "perGame", landsInHand: "perGame", neverCastable: "perGame" }),
  });
  return { kind: "taps-digest", deck: 0, arm: a, sha256: createHash("sha256").update(JSON.stringify(simResultJson(r))).digest("hex") };
}

/** `--mode held` (H1, #1993): one run of the product's arm on pay "pool" with committed taps, with `holdTrace` on (per game, per priced turn: the plain spells cast so far, and under "held" the kind of the reserve R and the held instants in hand). A game is reproduced by its own per-game streams, so one run per arm is the whole experiment and the trace of a moved game is the NEW run's own. */
function heldArm(deck: PortDeck, trials: number, holdUp: 0 | 2 | "held") {
  const c = canonicalDeck(deck.commanders, deck.library);
  const hands: number[][] = [], plains: number[][] = [], kinds: (ReserveKind | undefined)[][] = [];
  const seen = new Set<string>();
  const t0 = performance.now();
  const r = simulateLegacy(c.library, {
    trials, turns: PORT_TURNS, seed: seedOfText(c.text), alsoPrice: c.commanders, holdUp, streams: "perGame", pay: "pool", taps: "committed",
    ...noOpponentsOptions({ answers: deck.answers, protection: deck.protection, cardsAvailable: "perGame", doNothing: "perGame", heldManaUp: "perGame", landsInHand: "perGame", neverCastable: "perGame" }),
    holdTrace: (g) => { (plains[g.trial] ??= [])[g.turn - 1] = g.plain; if (holdUp === "held") { (kinds[g.trial] ??= [])[g.turn - 1] = reserveKind(g.hold.costs); for (const n of g.heldInstants) seen.add(n); } },
    observe: (g) => { (hands[g.trial] ??= [])[g.turn - 1] = fingerprint(g.hand.map((x) => x.name).join("|")); },
  });
  const rec = (g: number): GameRecord => recordOf(r as unknown as Shape, hands, { plainTurns: plains[g] ?? [], fastTurns: [], castableTurns: [] } as unknown as E2Flag, g, PORT_TURNS);
  const digest = (): string => { const h = createHash("sha256"); for (let g = 0; g < trials; g++) h.update(JSON.stringify(rec(g))).update("\n"); return h.digest("hex"); };
  const casts = (g: number): number => { const a = plains[g]; return a === undefined ? 0 : (a[a.length - 1] ?? 0); };
  return { r: r as unknown as LegacyShape, rec, digest, casts, kinds, seen, ms: performance.now() - t0 };
}
type LegacyShape = Shape & { underReserved?: number[]; firstHeldTurn?: number[] };

/** The held instants of the deck as the engine reads them (`legacy.ts`, the slot's `held` and `heldInstants`): not a land, not an unread card (no tags: the product reads it vanilla and holds nothing), the name in answers or protection, a front face that is an Instant, and a printed cost (`parseCost(castableManaCost(card), true)`, {X} at 1; a card with no cost reserves nothing). Name to cost total. */
function heldInstantCosts(deck: PortDeck): Map<string, number> {
  const out = new Map<string, number>();
  for (const dc of canonicalDeck(deck.commanders, deck.library).library) {
    if (dc.tags === null || countsAsLand(dc.card) || !(deck.answers.has(dc.card.name) || deck.protection.has(dc.card.name))) continue;
    if (!/\binstant\b/i.test(frontTypeLine(dc.card.typeLine, dc.card.layout, dc.card.keywords))) continue;
    const cost = parseCost(castableManaCost(dc.card), true);
    if (cost !== null) out.set(dc.card.name, cost.total);
  }
  return out;
}

function heldRun(deck: PortDeck, trials: number): Extract<Reply, { kind: "held" }> {
  const greedyOld = heldArm(deck, trials, 0), greedyNew = heldArm(deck, trials, 0);
  const old = heldArm(deck, trials, 2), now = heldArm(deck, trials, "held");
  const costs = heldInstantCosts(deck);
  const cls = heldClassOf([...costs.values()]);
  let greedyMoved = 0, holdMoved = 0, unattributed = 0, outside = 0;
  const attributed = { empty: 0, cheaper: 0, dearer: 0, "colour-bound-cheaper": 0, "colour-bound-2": 0, "colour-bound-dearer": 0 };
  const firstUnattributed: { trial: number; turn: number }[] = [];
  const strict = { any2: 0, empty: 0, cheaper: 0, dearer: 0, "colour-bound-cheaper": 0, "colour-bound-2": 0, "colour-bound-dearer": 0, untraced: 0 }, strictTurn0 = { empty: 0, cheaper: 0, dearer: 0, "colour-bound-cheaper": 0, "colour-bound-2": 0, "colour-bound-dearer": 0, "n/a": 0 };
  const firstStrictUnattributed: { trial: number; turn: number }[] = [];
  for (let g = 0; g < trials; g++) {
    if (compareRecords(greedyOld.rec(g), greedyNew.rec(g))) greedyMoved++;
    const m = compareRecords(old.rec(g), now.rec(g));
    if (!m) continue;
    holdMoved++;
    const sa = strictAttribution(now.kinds[g] ?? [], m.turn);
    if (sa.turn0) strictTurn0[sa.kind as keyof typeof strictTurn0]++;
    else { strict[sa.kind as keyof typeof strict]++; if (sa.kind === "any2" && firstStrictUnattributed.length < 20) firstStrictUnattributed.push({ trial: g, turn: m.turn }); }
    const a = attributeMoved(now.kinds[g] ?? [], m.turn);
    if (a) attributed[a.kind]++;
    else { unattributed++; if (firstUnattributed.length < 20) firstUnattributed.push({ trial: g, turn: m.turn }); }
  }
  for (const n of now.seen) if (!costs.has(n)) outside++;
  const casts = (x: ReturnType<typeof heldArm>): number[] => Array.from({ length: trials }, (_, g) => x.casts(g));
  const co = casts(old), cn = casts(now);
  const st = pairedStats(co, cn);
  const mean = (xs: number[]): number => (xs.length === 0 ? 0 : xs.reduce((a, b) => a + b, 0) / xs.length);
  const ur = now.r.underReserved ?? [];
  const never = (now.r.firstHeldTurn ?? []).length === trials && (now.r.firstHeldTurn ?? []).every((x) => x === 0);
  const row: Omit<HeldRow, "deck"> = {
    cls, cheapest: costs.size === 0 ? null : Math.min(...costs.values()), games: trials, greedyMoved, holdMoved, attributed, unattributed, firstUnattributed, strict, firstStrictUnattributed, strictTurn0, noHeld: cls === "none", neverHeld: never,
    digestEqualToGreedy: now.digest() === greedyNew.digest(), castsOld: mean(co), castsNew: mean(cn), castDiff: st.mean, castSe: st.se,
    underShare: trials === 0 ? 0 : ur.reduce((n, x) => n + x, 0) / (trials * PORT_TURNS), movedShare: trials === 0 ? 0 : holdMoved / trials, namesOutsideClass: outside, oldMs: old.ms, newMs: now.ms,
  };
  return { kind: "held", deck: 0, row };
}

/** `--mode held` speed: the product pair call (`simulatePair`: greedy + held) against the frozen `simulate` pair (greedy + holdUp 2), and the product's held call against its holdUp 2 call, histograms, no trace. Two rounds in the same order, the mean per round, so the one-off compile cost falls on the first and not on one path. */
function heldTime(deck: PortDeck, trials: number): Extract<Reply, { kind: "held-time" }> {
  const timed = (f: () => unknown): number => { const t = performance.now(); f(); return performance.now() - t; };
  const o = { trials, turns: PORT_TURNS, answers: deck.answers, protection: deck.protection };
  const sum = { pair: 0, frozenPair: 0, held: 0, hold2: 0 };
  for (let i = 0; i < 2; i++) {
    sum.frozenPair += timed(() => { frozenRun(deck, ARMS[0], trials, PORT_TURNS); frozenRun(deck, ARMS[1], trials, PORT_TURNS); });
    sum.pair += timed(() => simulatePair(deck.commanders, deck.library, o));
    sum.hold2 += timed(() => simulateCanonical(deck.commanders, deck.library, { ...o, holdUp: 2 }));
    sum.held += timed(() => simulateCanonical(deck.commanders, deck.library, { ...o, holdUp: "held" }));
  }
  return { kind: "held-time", deck: 0, pair: sum.pair / 2, frozenPair: sum.frozenPair / 2, held: sum.held / 2, hold2: sum.hold2 / 2 };
}

/** `--mode cast-trigger`: one arm of the product call with the flag as given, and the first turn each game fired a cast trigger. */
function castArm(deck: PortDeck, trials: number, holdUp: 0 | "held", flag: boolean) {
  const c = canonicalDeck(deck.commanders, deck.library);
  const hands: number[][] = [], plains: number[][] = [], firstFire: number[] = [], firstSource: number[] = [];
  const sources = new Set([...deck.commanders, ...deck.library].filter((dc) => readCastTriggers(dc).defs.length > 0).map((dc) => dc.card.name));
  const cmdSource = deck.commanders.some((dc) => sources.has(dc.card.name));
  const t0 = performance.now();
  const r = simulateLegacy(c.library, {
    trials, turns: PORT_TURNS, seed: seedOfText(c.text), alsoPrice: c.commanders, holdUp, streams: "perGame", pay: "pool", taps: "committed",
    ...noOpponentsOptions({ answers: deck.answers, protection: deck.protection, cardsAvailable: "perGame", doNothing: "perGame", heldManaUp: "perGame", landsInHand: "perGame", neverCastable: "perGame", castTriggerMana: flag, castTriggerTrace: (e) => { if ((firstFire[e.trial] ?? 0) === 0) firstFire[e.trial] = e.turn; } }),
    holdTrace: (g) => { (plains[g.trial] ??= [])[g.turn - 1] = g.plain; },
    observe: (g) => { (hands[g.trial] ??= [])[g.turn - 1] = fingerprint(g.hand.map((x) => x.name).join("|")); if ((firstSource[g.trial] ?? 0) === 0 && (cmdSource || g.hand.some((n) => sources.has(n.name)))) firstSource[g.trial] = g.turn; },
  });
  const rec = (g: number): GameRecord => recordOf(r as unknown as Shape, hands, { plainTurns: plains[g] ?? [], fastTurns: [], castableTurns: [] } as unknown as E2Flag, g, PORT_TURNS);
  const casts = (g: number): number => { const a = plains[g]; return a === undefined ? 0 : (a[a.length - 1] ?? 0); };
  return { rec, casts, firstFire, firstSource, ms: performance.now() - t0 };
}
function castRun(deck: PortDeck, trials: number): Extract<Reply, { kind: "cast-trigger" }> {
  const inScope = [...deck.commanders, ...deck.library].some((dc) => readCastTriggers(dc).defs.length > 0);
  const rows: Omit<CastRow, "deck">[] = [];
  for (const holdUp of [0, "held"] as const) {
    const old = castArm(deck, trials, holdUp, false), now = castArm(deck, trials, holdUp, true);
    let moved = 0, unattributed = 0, fired = 0;
    const firstUnattributed: { trial: number; turn: number }[] = [];
    for (let g = 0; g < trials; g++) {
      // ATTRIBUTION: a firing, or a card with a cast-trigger line in hand (or in the command zone) at or before the first differing turn. The second is a trigger the engine CONSIDERED without it firing: such a set is searched in every order (`trigOrdered`), where the flag-off search asks the canonical order alone, so a plan can move with nothing fired.
      const fs = now.firstFire[g] ?? 0, fh = now.firstSource[g] ?? 0;
      const f = fs === 0 ? fh : fh === 0 ? fs : Math.min(fs, fh);
      if (fs > 0) fired++;
      const m = compareRecords(old.rec(g), now.rec(g));
      if (!m) continue;
      moved++;
      if (!castAttributed(f, m.turn)) { unattributed++; if (firstUnattributed.length < 20) firstUnattributed.push({ trial: g, turn: m.turn }); }
    }
    const co = Array.from({ length: trials }, (_, g) => old.casts(g)), cn = Array.from({ length: trials }, (_, g) => now.casts(g));
    const st = pairedStats(co, cn);
    const mean = (xs: number[]): number => (xs.length === 0 ? 0 : xs.reduce((a, b) => a + b, 0) / xs.length);
    rows.push({ arm: holdUp === 0 ? "greedy" : "held", inScope, games: trials, moved, unattributed, firstUnattributed, fired, castsOld: mean(co), castsNew: mean(cn), castDiff: st.mean, castSe: st.se, oldMs: old.ms, newMs: now.ms });
  }
  return { kind: "cast-trigger", deck: 0, rows };
}
/** `--mode cast-trigger` speed: the product pair call (greedy + held) with the flag off and on, alternating, two rounds, the mean. */
function castTime(deck: PortDeck, trials: number): Extract<Reply, { kind: "cast-trigger-time" }> {
  const timed = (f: () => unknown): number => { const t = performance.now(); f(); return performance.now() - t; };
  const o = { trials, turns: PORT_TURNS, answers: deck.answers, protection: deck.protection };
  let off = 0, on = 0;
  for (let i = 0; i < 3; i++) {
    const a = timed(() => simulatePair(deck.commanders, deck.library, { ...o, castTriggerMana: false })), b = timed(() => simulatePair(deck.commanders, deck.library, { ...o, castTriggerMana: true }));
    if (i > 0) { off += a; on += b; }
  }
  return { kind: "cast-trigger-time", deck: 0, off: off / 2, on: on / 2 };
}

/** `--mode scaling`: one arm of the product call (cast-trigger mana on) with `scalingLiteral` as given; the first turn a payment could be made by a read source with differing units, and the first turn such a source was in hand. */
function scaleArm(deck: PortDeck, trials: number, holdUp: 0 | "held", flag: boolean) {
  const c = canonicalDeck(deck.commanders, deck.library);
  const hands: number[][] = [], plains: number[][] = [], firstPay: number[] = [], firstBoard: number[] = [], firstSource: number[] = [];
  const sources = new Set([...deck.commanders, ...deck.library].filter((dc) => readScaling(dc, deck.library).def !== undefined).map((dc) => dc.card.name));
  const cmdSource = deck.commanders.some((dc) => sources.has(dc.card.name));
  const t0 = performance.now();
  const r = simulateLegacy(c.library, {
    trials, turns: PORT_TURNS, seed: seedOfText(c.text), alsoPrice: c.commanders, holdUp, streams: "perGame", pay: "pool", taps: "committed",
    ...noOpponentsOptions({ answers: deck.answers, protection: deck.protection, cardsAvailable: "perGame", doNothing: "perGame", heldManaUp: "perGame", landsInHand: "perGame", neverCastable: "perGame", castTriggerMana: true, scalingLiteral: flag, ...(flag ? { scalingTrace: (e: { trial: number; turn: number; kind: "pay" | "board" }) => { const a = e.kind === "pay" ? firstPay : firstBoard; if ((a[e.trial] ?? 0) === 0) a[e.trial] = e.turn; } } : {}) }),
    holdTrace: (g) => { (plains[g.trial] ??= [])[g.turn - 1] = g.plain; },
    observe: (g) => { (hands[g.trial] ??= [])[g.turn - 1] = fingerprint(g.hand.map((x) => x.name).join("|")); if ((firstSource[g.trial] ?? 0) === 0 && (cmdSource || g.hand.some((n) => sources.has(n.name)))) firstSource[g.trial] = g.turn; },
  });
  const rec = (g: number): GameRecord => recordOf(r as unknown as Shape, hands, { plainTurns: plains[g] ?? [], fastTurns: [], castableTurns: [] } as unknown as E2Flag, g, PORT_TURNS);
  const casts = (g: number): number => { const a = plains[g]; return a === undefined ? 0 : (a[a.length - 1] ?? 0); };
  return { rec, casts, firstPay, firstBoard, firstSource, inScope: sources.size > 0, ms: performance.now() - t0 };
}
function scaleRun(deck: PortDeck, trials: number): Extract<Reply, { kind: "scaling" }> {
  const rows: Omit<ScaleRow, "deck">[] = [];
  for (const holdUp of [0, "held"] as const) {
    const old = scaleArm(deck, trials, holdUp, false), now = scaleArm(deck, trials, holdUp, true);
    let moved = 0, strict = 0, helperOnly = 0, loose = 0, unattributed = 0, paid = 0;
    const firstUnattributed: { trial: number; turn: number; check: string }[] = [];
    for (let g = 0; g < trials; g++) {
      const fp = now.firstPay[g] ?? 0, fb = now.firstBoard[g] ?? 0, fs = now.firstSource[g] ?? 0;
      if (fp > 0) paid++;
      const m = compareRecords(old.rec(g), now.rec(g));
      if (!m) continue;
      moved++;
      if (scaleAttributed(fp, m.turn)) strict++;
      else if (scaleAttributed(fb, m.turn)) helperOnly++;
      else if (scaleAttributed(fs, m.turn)) loose++;
      else { unattributed++; if (firstUnattributed.length < 20) firstUnattributed.push({ trial: g, turn: m.turn, check: m.check }); }
    }
    const co = Array.from({ length: trials }, (_, g) => old.casts(g)), cn = Array.from({ length: trials }, (_, g) => now.casts(g));
    const st = pairedStats(co, cn);
    const mean = (xs: number[]): number => (xs.length === 0 ? 0 : xs.reduce((a, b) => a + b, 0) / xs.length);
    rows.push({ arm: holdUp === 0 ? "greedy" : "held", inScope: now.inScope, games: trials, moved, strict, helperOnly, loose, unattributed, firstUnattributed, paid, castsOld: mean(co), castsNew: mean(cn), castDiff: st.mean, castSe: st.se, oldMs: old.ms, newMs: now.ms });
  }
  return { kind: "scaling", deck: 0, rows };
}
/** `--mode scaling` speed: the product pair call (greedy + held) with the flag off and on, alternating, three repeats, the median of each. */
function scaleTime(deck: PortDeck, trials: number): Extract<Reply, { kind: "scaling-time" }> {
  const timed = (f: () => unknown): number => { const t = performance.now(); f(); return performance.now() - t; };
  const o = { trials, turns: PORT_TURNS, answers: deck.answers, protection: deck.protection };
  const offs: number[] = [], ons: number[] = [];
  for (let i = 0; i < 3; i++) {
    offs.push(timed(() => simulatePair(deck.commanders, deck.library, { ...o, scalingLiteral: false })));
    ons.push(timed(() => simulatePair(deck.commanders, deck.library, { ...o, scalingLiteral: true })));
  }
  const median = (xs: number[]): number => xs.slice().sort((x, y) => x - y)[1]!;
  return { kind: "scaling-time", deck: 0, off: median(offs), on: median(ons) };
}

/** `--mode clauses`: one arm of the product call with `clauses` as given. NEW (flag on) also traces: the first turn a run clause fired or resolved a step, the first turn a CHANGED card was cast (the `emit` of a cast event), and the first turn one was in hand, on the battlefield (a land: `landNames`) or in the command zone. The changed set comes from the engine's own plans (`LegacyOptions.clauseChanged`), once, before the first game. */
/** The entry options both the move and the timing read, so they measure the same game: the product pair's, with `clauses` as given. */
function clausesEntry(deck: PortDeck, trials: number, clauses: boolean) {
  return { trials, turns: PORT_TURNS, answers: deck.answers, protection: deck.protection, cardsAvailable: "perGame" as const, doNothing: "perGame" as const, heldManaUp: "perGame" as const, landsInHand: "perGame" as const, neverCastable: "perGame" as const, ...(clauses ? { clauses: true } : {}) };
}
export function clausesArm(deck: PortDeck, trials: number, holdUp: 0 | "held", flag: boolean, mode: { /** Set the trace hooks (default true): the changed set, the clause trace and the observe. */ hooks?: boolean; /** Also return the sha256 of the full result (default false). */ digest?: boolean } = {}) {
  const hooks = mode.hooks !== false;
  const hands: number[][] = [], plains: number[][] = [], firstFired: number[] = [], firstFiredChanged: number[] = [], firstCast: number[] = [], firstSeen: number[] = [];
  let changed: ChangedCard[] = [];
  let ran: { name: string; commander: boolean }[] = [];
  let names = new Set<string>();
  let cmdChanged = false;
  /** E5b T6b: the first turn a TOUCHED card (changed or run) is seen, per game: the T6 count's own tracker (`drawn`, `landNames`, a touched commander from turn 1), built when the plans are read. */
  let tracker: ExposureTracker | undefined;
  const t0 = performance.now();
  // THE PRODUCT CALL: the arm's options are `simulatePair`'s own (`pairArmOptions`, `legacyCallOf`), only `clauses` differs and the hooks are added.
  const call = legacyCallOf(deck.commanders, deck.library, pairArmOptions(clausesEntry(deck, trials, flag), holdUp));
  const r = simulateLegacy(call.library, {
    ...call.options,
    ...(flag && hooks ? {
      clauseChanged: (cs: ChangedCard[], rn: { name: string; commander: boolean }[]) => { changed = cs; ran = rn; names = new Set(cs.map((x) => x.name)); cmdChanged = cs.some((x) => x.commander); tracker = new ExposureTracker(kindSetsOf(touchedCards(cs, rn))); },
      clauseTrace: (e: { trial: number; turn: number; kind: string; event: number; card: string; clause?: string }) => {
        if (e.kind === "fire" || e.kind === "step") { if ((firstFired[e.trial] ?? 0) === 0) firstFired[e.trial] = e.turn; if (e.clause !== undefined && names.has(e.clause.slice(0, e.clause.lastIndexOf("#"))) && (firstFiredChanged[e.trial] ?? 0) === 0) firstFiredChanged[e.trial] = e.turn; }
        else if (e.kind === "emit" && e.event === EV_CAST && names.has(e.card)) { if ((firstCast[e.trial] ?? 0) === 0) firstCast[e.trial] = e.turn; }
      },
    } : {}),
    ...(hooks ? { holdTrace: (g: { trial: number; turn: number; plain: number }) => { (plains[g.trial] ??= [])[g.turn - 1] = g.plain; } } : {}),
    ...(hooks ? { observe: (g: { trial: number; turn: number; hand: readonly { name: string }[]; landNames: readonly string[]; drawn: ReadonlySet<string> }) => {
      tracker?.observe(g.trial, g.turn, g.drawn, g.landNames);
      (hands[g.trial] ??= [])[g.turn - 1] = fingerprint(g.hand.map((x) => x.name).join("|"));
      if (flag && (firstSeen[g.trial] ?? 0) === 0 && (cmdChanged || g.hand.some((n) => names.has(n.name)) || g.landNames.some((n) => names.has(n)))) firstSeen[g.trial] = g.turn;
    } } : {}),
  } as never);
  const rec = (g: number): GameRecord => recordOf(r as unknown as Shape, hands, { plainTurns: plains[g] ?? [], fastTurns: [], castableTurns: [] } as unknown as E2Flag, g, PORT_TURNS);
  const casts = (g: number): number => { const a = plains[g]; return a === undefined ? 0 : (a[a.length - 1] ?? 0); };
  const castCell = (): ClauseCell => { let s = 0, q = 0; for (let g = 0; g < trials; g++) { const x = casts(g); s += x; q += x * x; } return { id: "casts/game T1-T10", n: trials, sum: s, sumSq: q }; };
  /** Every headline cell's per-game value (the indicator or the count the cell is a rate of), checked against the cell the histograms give. */
  const values = (): Record<string, number[]> => {
    const x = r as unknown as { manaAt: number[][]; cardsAvailableGames: number[][]; doNothingGames: number[][]; heldManaUpGames: { answer: number[][] }; landsInHandGames: { lands: number[][] } };
    const out: Record<string, number[]> = {
      "casts/game T1-T10": Array.from({ length: trials }, (_, g) => casts(g)),
      "mana>=6@T6": Array.from({ length: trials }, (_, g) => (x.manaAt[5]![g]! >= 6 ? 1 : 0)),
      "mean-cards@T8": Array.from({ length: trials }, (_, g) => x.cardsAvailableGames[7]![g]!),
      "doNothing(a)@T4": x.doNothingGames[3]!.map((c) => (c === 1 ? 1 : 0)), "doNothing(a)@T8": x.doNothingGames[7]!.map((c) => (c === 1 ? 1 : 0)),
      "doNothing(b)@T4": x.doNothingGames[3]!.map((c) => (c === 2 ? 1 : 0)), "doNothing(b)@T8": x.doNothingGames[7]!.map((c) => (c === 2 ? 1 : 0)),
      "held-mana-up@T8": x.heldManaUpGames.answer[7]!.map((c) => (c > 0 ? 1 : 0)),
      "lands-in-hand>=2@T5": x.landsInHandGames.lands[4]!.map((c) => (c >= 2 ? 1 : 0)),
    };
    return out;
  };
  return { rec, casts, values, hist: (): number[] => { const c = (r as unknown as { cardsAvailable: number[][] }).cardsAvailable[7]!; return c.slice(); }, firstFired, firstFiredChanged, firstCast, firstSeen, firstTouched: (tracker?.first.any ?? []) as (number | undefined)[], changed: () => changed, ran: () => ran, cells: [castCell(), ...cellsOf(r as never)], ms: performance.now() - t0, digest: mode.digest ? createHash("sha256").update(JSON.stringify(simResultJson(r))).digest("hex") : "" };
}
function clausesRun(deck: PortDeck, trials: number, aa = false): Extract<Reply, { kind: "clauses" }> {
  const rows: Omit<ClausesRow, "deck">[] = [];
  let changed: ChangedCard[] = [];
  for (const holdUp of [0, "held"] as const) {
    const old = clausesArm(deck, trials, holdUp, false), now = clausesArm(deck, trials, holdUp, !aa);
    changed = now.changed();
    let moved = 0, strict = 0, loose = 0, unattributed = 0, unexposed = 0, fired = 0, strictChangedOnly = 0, unmoved = 0, baseStrict = 0, baseLoose = 0, baseStrictChangedOnly = 0;
    const firstUnattributed: { trial: number; turn: number; check: string }[] = [], firstUnexposed: { trial: number; turn: number; check: string }[] = [];
    for (let g = 0; g < trials; g++) {
      if ((now.firstFired[g] ?? 0) > 0) fired++;
      const ev = { fired: now.firstFired[g] ?? 0, cast: now.firstCast[g] ?? 0, seen: now.firstSeen[g] ?? 0 };
      const touched = now.firstTouched[g] ?? 0;
      const evChanged = { ...ev, fired: now.firstFiredChanged[g] ?? 0 };
      const m = compareRecords(old.rec(g), now.rec(g));
      if (!m) {
        // THE BASE RATE: an unmoved game read at the end of the game (turn 0: every traced event counts).
        unmoved++;
        const k = clauseAttribution(ev, 0);
        if (k === "strict") baseStrict++; else if (k === "loose") baseLoose++;
        if (clauseAttribution(evChanged, 0) === "strict") baseStrictChangedOnly++;
        continue;
      }
      moved++;
      const k = clauseAttribution(ev, m.turn);
      if (k === "strict") strict++;
      else if (k === "loose") loose++;
      else { unattributed++; if (firstUnattributed.length < 20) firstUnattributed.push({ trial: g, turn: m.turn, check: m.check }); }
      if (clauseAttribution(evChanged, m.turn) === "strict") strictChangedOnly++;
      if (isUnexposed({ fired: ev.fired, cast: ev.cast, touched }, m.turn)) { unexposed++; if (firstUnexposed.length < 20) firstUnexposed.push({ trial: g, turn: m.turn, check: m.check }); }
    }
    const vo = old.values(), vn = now.values();
    const paired: Record<string, PairedSums> = {};
    for (const id of Object.keys(vo)) paired[id] = pairedSumsOf(vo[id]!, vn[id]!);
    // The per-game values must give the cells the histograms give.
    for (const c of old.cells) if (c.k !== undefined && vo[c.id]!.reduce((a, b) => a + b, 0) !== c.k) throw new Error(`clauses: per-game ${c.id} does not add up to its cell`);
    rows.push({ arm: holdUp === 0 ? "greedy" : "held", games: trials, moved, strict, loose, unattributed, firstUnattributed, unexposed, firstUnexposed, fired, strictChangedOnly, unmoved, baseStrict, baseLoose, baseStrictChangedOnly, changedCount: changed.length, paired, cardsHistOld: old.hist(), cardsHistNew: now.hist(), cellsOld: old.cells, cellsNew: now.cells, oldMs: old.ms, newMs: now.ms });
  }
  return { kind: "clauses", deck: 0, rows, changed };
}
/** `--mode clauses` speed: the product pair call (greedy + held) with the flag off and on, alternating, three repeats, the median of each. */
function clausesTime(deck: PortDeck, trials: number): Extract<Reply, { kind: "clauses-time" }> {
  const timed = (f: () => unknown): number => { const t = performance.now(); f(); return performance.now() - t; };
  const offs: number[] = [], ons: number[] = [];
  for (let i = 0; i < 3; i++) {
    offs.push(timed(() => simulatePair(deck.commanders, deck.library, clausesEntry(deck, trials, false))));
    ons.push(timed(() => simulatePair(deck.commanders, deck.library, clausesEntry(deck, trials, true))));
  }
  const median = (xs: number[]): number => xs.slice().sort((x, y) => x - y)[1]!;
  return { kind: "clauses-time", deck: 0, off: median(offs), on: median(ons) };
}

/** E5b T6b, `--effects-md`: the static effect classes (see `effectsTable`) of every touched card of the deck, from the card data and the plans alone. A touched card the changed set does not list is a card the plan runs that the flag-off report handles too: read as unchanged (OFF = ON). */
function effectEntries(deck: PortDeck, changed: readonly ChangedCard[], ran: readonly { name: string; commander: boolean }[]): Omit<EffectEntry, "deck">[] {
  const all = [...deck.commanders.map((dc) => ({ dc, commander: true })), ...deck.library.map((dc) => ({ dc, commander: false }))];
  const copies = new Map<string, number>(), first = new Map<string, { dc: (typeof all)[number]["dc"]; commander: boolean }>();
  for (const x of all) { copies.set(x.dc.card.name, (copies.get(x.dc.card.name) ?? 0) + 1); if (!first.has(x.dc.card.name)) first.set(x.dc.card.name, x); }
  const ranNames = new Set(ran.map((r) => r.name));
  const out: Omit<EffectEntry, "deck">[] = [];
  for (const t of touchedCards(changed, ran)) {
    const x = first.get(t.name);
    if (x === undefined) continue;
    const ch = changed.find((c) => c.name === t.name);
    const defs = ranNames.has(t.name) ? compileClauses(x.dc).filter((d) => !t.commander || d.kind === "triggered") : [];
    const on = onClassOf(defs);
    const off = ch === undefined ? on : offClassOf({ draws: drawOf(x.dc) !== null, landToHand: landToHandOf(x.dc) > 0, lost: ch.reasons.includes("lost") });
    out.push({ card: t.name, off, on, copies: copies.get(t.name)! });
  }
  return out;
}

/** `--mode clauses-exposure` (E5b T6): the FLAG-OFF product call of one arm, and per game the first turn a touched card was seen (`sim-engine-move-exposure-core.ts`). The touched set is read from the plans alone: ONE flag-on call of ONE trial (`clausesArm`, the same helper `--mode clauses` reads its changed set from) whose game is discarded; no flag-on game result is read. */
function exposureRun(deck: PortDeck, a: 0 | 1, trials: number): Extract<Reply, { kind: "exposure" }> {
  const holdUp = a === 0 ? 0 : "held" as const;
  const plan = clausesArm(deck, 1, holdUp, true);
  const touched = touchedCards(plan.changed(), plan.ran());
  const tracker = new ExposureTracker(kindSetsOf(touched));
  const call = legacyCallOf(deck.commanders, deck.library, pairArmOptions(clausesEntry(deck, trials, false), holdUp));
  simulateLegacy(call.library, { ...call.options, observe: (g: { trial: number; turn: number; landNames: readonly string[]; drawn: ReadonlySet<string> }) => { tracker.observe(g.trial, g.turn, g.drawn, g.landNames); } } as never);
  const effects = a === 0 ? effectEntries(deck, plan.changed(), plan.ran()) : [];
  const { deck: _d, ...row } = exposureRow("", holdUp === 0 ? "greedy" : "held", trials, tracker, touched, plan.changed().length, plan.ran().length);
  return { kind: "exposure", deck: 0, arm: a, row, effects };
}

export function run(item: Item): Reply {
  const deck = decks[item.deck]!;
  if (item.kind === "exposure") return { ...exposureRun(deck, item.arm, item.trials), deck: item.deck };
  if (item.kind === "clauses") return { ...clausesRun(deck, item.trials, item.aa === true), deck: item.deck };
  if (item.kind === "clauses-time") return { ...clausesTime(deck, item.trials), deck: item.deck };
  if (item.kind === "scaling") return { ...scaleRun(deck, item.trials), deck: item.deck };
  if (item.kind === "scaling-time") return { ...scaleTime(deck, item.trials), deck: item.deck };
  if (item.kind === "cast-trigger") return { ...castRun(deck, item.trials), deck: item.deck };
  if (item.kind === "cast-trigger-time") return { ...castTime(deck, item.trials), deck: item.deck };
  if (item.kind === "held") return { ...heldRun(deck, item.trials), deck: item.deck };
  if (item.kind === "held-time") return { ...heldTime(deck, item.trials), deck: item.deck };
  if (item.kind === "timings") return { ...timingsRun(deck, item.arm, item.trials, item.fork === true, item.forkPerGame === true), deck: item.deck };
  if (item.kind === "taps-digest") return { ...tapsDigest(deck, item.arm, item.trials, item.defaultTaps === true), deck: item.deck };
  if (item.kind === "taps-time") return { ...tapsTime(deck, item.arm, item.trials), deck: item.deck };
  if (item.kind === "taps") return { ...tapsRun(deck, item.arm, item.trials), deck: item.deck };
  if (item.kind === "commit") return { ...commitCount(deck, item.arm, item.trials, item.verify === true), deck: item.deck };
  if (item.kind === "time") {
    const timed = (f: () => unknown): number => { const t = performance.now(); f(); return performance.now() - t; };
    const hist = (pay: "pool" | "ledger"): number => timed(() => { const c = canonicalDeck(deck.commanders, deck.library); simulateLegacy(c.library, { trials: item.trials, turns: PORT_TURNS, seed: seedOfText(c.text), alsoPrice: c.commanders, holdUp: ARMS[item.arm].holdUp, streams: "perGame", pay, ...noOpponentsOptions({ answers: deck.answers, protection: deck.protection }) }); });
    return { kind: "time", deck: item.deck, arm: item.arm, now: hist("pool"), old: hist("ledger"), frozen: timed(() => frozenRun(deck, ARMS[item.arm], item.trials, PORT_TURNS)) };
  }
  const sample: Sampled[] = [];
  const old = arm(deck, item.arm, item.trials, "ledger", { trace: true });
  const now = arm(deck, item.arm, item.trials, "pool", { trace: true, sample });
  // (d) THE TRACE CHANGES NOTHING: the sha256 of the full NEW result with the trace off equals the one with it on (the commit counter, which needs the trace, included).
  const bare = arm(deck, item.arm, item.trials, "pool", { trace: false });
  // (d) MEMOCHECK, trace off: every memo hit recomputed and compared (a stale one throws); its result must be the trace-off result.
  const identity: Identity = { hashDiffers: now.hash !== bare.hash, memoRan: item.memoCheck !== false };
  if (item.memoCheck !== false) {
    try { const m = arm(deck, item.arm, item.trials, "pool", { trace: false, memoCheck: true }); if (m.hash !== bare.hash) identity.memoError = "the memoCheck run's result differs from the trace-off result"; }
    catch (e) { identity.memoError = (e as Error).message.slice(0, 300); }
  }
  const ref = refCheck(sample);
  const outs: GameOutcome[] = [];
  for (let g = 0; g < item.trials; g++) {
    const moved = compareRecords(recordOf(old.r, old.hands, old.flags[g], g, PORT_TURNS), recordOf(now.r, now.hands, now.flags[g], g, PORT_TURNS));
    const none: E2Flag = { differing: 0, float: 0, holdFloat: 0, keeperHeld: 0, unexplained: 0, ledgerOnly: 0, offPhase: false, planMismatch: 0, replays: 0, replayMs: 0, commitRefused: 0, keeperDropped: 0, plainTurns: [], fastTurns: [], castableTurns: [] };
    const n = now.flags[g] ?? none, o = old.flags[g] ?? none;
    // `offPhase` is read in BOTH arms: a tutor or the mulligan can take the card in the ledger arm only. Differing checks nothing proves, plan/verdict moves and replays are summed over BOTH arms' traces (the ledger arm's own checks are asked of the pool too); the proven kinds are the NEW arm's.
    const flag: E2Flag = { ...n, offPhase: n.offPhase || o.offPhase, unexplained: n.unexplained + o.unexplained, planMismatch: n.planMismatch + o.planMismatch, replays: n.replays + o.replays, replayMs: n.replayMs + o.replayMs };
    if (o.where !== undefined && n.where === undefined) flag.where = o.where;
    outs.push({ game: g, flag, ...(moved ? { moved } : {}) });
  }
  const extras = (x: Shape): Extras => extrasOf(x.plainCast[PORT_TURNS - 1] ?? [], x.doNothingPayable);
  return { kind: "game", deck: item.deck, arm: item.arm, summary: summariseArm(outs, 10, identity, ref), cellsOld: old.cells, cellsNew: now.cells, extrasOld: extras(old.r), extrasNew: extras(now.r), oldMs: old.ms, newMs: now.ms };
}
if (!isMainThread) serveWorker<Item, Reply>(run, (msg: PortDeck[]) => { decks = msg; });
