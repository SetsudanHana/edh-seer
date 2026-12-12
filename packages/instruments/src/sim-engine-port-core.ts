/** THE G-PORT'S PURE HALF (rebuild E1, #1997, reworked in D, #1993; spec section 4 rows E1 and D, and section 5). No Mongo, no Node import: the hash is the caller's.
 *
 *  Since D the frozen `simulate` has no options-on path to be the reference, so the port is a DIGEST GATE: per deck-arm the sha256 of the canonical full result of the PRODUCT's call (the entry's `simulateCanonical`, every counter at "perGame", the entry's own canonical deck and seed, T15, 2,000 trials, the `SimJson` text), banked to a file at one commit (`--bank`) and compared at another (`--against`).
 *  A refactor of the engine is then correct when every digest is unchanged.
 *
 *  It also times three paths per game, in the same process, for the speed table of spec section 5: `fork` (`streams: "run"`, `pay: "ledger"`, the pre-E1b stream scheme and pre-E2 payment check), `frozen` (every option off, the control) and `product`, the path the product runs: the entry's own `simulateCanonical` call (`pay: "pool"`, the default since E2, and per-game streams, E1b). Only `product` says what a user waits for. */
import { simulate, type SimulateResult } from "@edh-seer/matcher/goldfish";
import { simulateLegacy } from "@edh-seer/matcher/sim-engine-legacy";
import { canonicalDeck, noOpponentsOptions, seedOfText, simResultJson, simulateCanonical, type SimEntryOptions } from "@edh-seer/matcher/sim-entry";
import { answerNames } from "@edh-seer/matcher/sim-held-answers";
import type { DeckCard } from "@edh-seer/matcher/types";
import type { DeckInputs } from "./sim-frozen-equality-core.js";

export type { DeckInputs };
export const PORT_TRIALS = 2000;
export const PORT_TURNS = 15;
export const ARMS = [{ name: "greedy", holdUp: 0 }, { name: "holdUp2", holdUp: 2 }] as const;
export type Arm = (typeof ARMS)[number];

/** A deck with the answer and protection names the entry takes as an input (read from the whole deck, as every sim instrument reads them). */
export interface PortDeck extends DeckInputs { answers: ReadonlySet<string>; protection: ReadonlySet<string> }
export function portDeck(d: DeckInputs): PortDeck {
  const held = answerNames([...d.commanders, ...d.library]);
  return { ...d, answers: held.answers, protection: held.protection };
}

/** `"perGame"` is every counter of the entry; `"histogram"` is the entry's own default (the product call, used for the speed table). */
export interface CallOptions { counters?: "perGame" | "histogram" }
const counters = (c: "perGame" | "histogram"): Pick<SimEntryOptions, "cardsAvailable" | "doNothing" | "heldManaUp" | "landsInHand" | "neverCastable"> =>
  ({ cardsAvailable: c, doNothing: c, heldManaUp: c, landsInHand: c, neverCastable: c });

/** The fork's OLD ARM, called as the entry calls it but on the pre-E1b stream scheme (`streams: "run"`, one stream for the run) and the pre-E2 payment check (`pay: "ledger"`; E2 made the pool the default). It is not the product's path: it is pinned (`digestRun`) because `sim-redraw-compare` and `sim-engine-move` read it as a reference. The canonical text of the full result. */
export function forkRun(deck: PortDeck, arm: Arm, trials: number, turns: number, o: CallOptions = {}): string {
  const c = canonicalDeck(deck.commanders, deck.library);
  const r = simulateLegacy(c.library, {
    trials, turns, seed: seedOfText(c.text), alsoPrice: c.commanders, holdUp: arm.holdUp, streams: "run", pay: "ledger",
    ...noOpponentsOptions({ answers: deck.answers, protection: deck.protection, ...counters(o.counters ?? "perGame") }),
  });
  return JSON.stringify(simResultJson(r));
}

/** THE PRODUCT'S PATH: the entry's own call, `simulateCanonical` (`packages/matcher/src/sim/entry.ts`, the `simulateLegacy(...)` call at lines 112-117), so it takes the fork's defaults, `pay: "pool"` and per-game streams, and cannot drift from the entry. Counters default to the entry's own (histograms). The canonical text of the full result. */
export function productRun(deck: PortDeck, arm: Arm, trials: number, turns: number, o: CallOptions = {}): string {
  const r = simulateCanonical(deck.commanders, deck.library, { trials, turns, holdUp: arm.holdUp, answers: deck.answers, protection: deck.protection, ...counters(o.counters ?? "histogram") });
  return JSON.stringify(r.result);
}

/** THE FROZEN `simulate`: every option off, on the same canonical deck and seed (the speed table's baseline; its result is not compared). */
export function frozenRun(deck: PortDeck, arm: Arm, trials: number, turns: number): string {
  const c = canonicalDeck(deck.commanders, deck.library);
  const r: SimulateResult = simulate(c.library, { trials, turns, seed: seedOfText(c.text), alsoPrice: c.commanders, holdUp: arm.holdUp });
  return JSON.stringify(simResultJson(r));
}

/** THE DIGESTS of one deck-arm: the sha256 of the product's canonical full result and of the fork's OLD arm (`forkRun`: `streams: "run"`, `pay: "ledger"`), every counter per game. The old arm is pinned too because `sim-redraw-compare` and `sim-engine-move` still use it as a reference. */
export function digestRun(deck: PortDeck, arm: Arm, trials: number, turns: number, hash: (s: string) => string): { product: string; fork: string } {
  return { product: hash(productRun(deck, arm, trials, turns, { counters: "perGame" })), fork: hash(forkRun(deck, arm, trials, turns, { counters: "perGame" })) };
}

/** One deck-arm's digests and the wall time of the call. */
export interface DigestRow { id: string; arm: Arm["name"]; sha256: string; forkSha256: string; ms: number }

/** THE BANK (`--bank`): per deck id and arm, the product digest and the fork's old-arm digest, with the commit and the settings they were made at. `--against` refuses a bank made at other settings. */
export interface Bank { commit: string; describe: string; legacySha256: string; trials: number; turns: number; digests: Record<string, Partial<Record<Arm["name"], { product: string; fork: string }>>> }
export function makeBank(rows: readonly DigestRow[], meta: Pick<Bank, "commit" | "describe" | "legacySha256" | "trials" | "turns">): Bank {
  const digests: Bank["digests"] = {};
  for (const r of rows) (digests[r.id] ??= {})[r.arm] = { product: r.sha256, fork: r.forkSha256 };
  return { ...meta, digests };
}

export interface PortSummary { ok: boolean; lines: string[] }
/** Compare a run against a bank. Every deck-arm RUN must be in the bank with both digests the same. A deck-arm only in the bank was not run: on a full run (`subset` false) that FAILS; on a subset run (`--only`, `--skip`, `--trials`) it is counted and the verdict says "subset". A bank at other trials or turns cannot be compared. */
export function compareBank(rows: readonly DigestRow[], bank: Bank, trials: number, turns: number, subset = false): PortSummary {
  const lines: string[] = [];
  if (bank.trials !== trials || bank.turns !== turns) {
    return { ok: false, lines: [`DIFFER  the bank was made at trials ${bank.trials}, turns ${bank.turns}; this run is trials ${trials}, turns ${turns}`] };
  }
  let same = 0, different = 0, productDiff = 0, forkDiff = 0;
  for (const r of rows) {
    const want = bank.digests[r.id]?.[r.arm];
    if (want === undefined) { different++; lines.push(`DIFFER  ${r.id} [${r.arm}] not in the bank (product ${r.sha256}, fork ${r.forkSha256})`); continue; }
    let bad = false;
    if (want.product !== r.sha256) { bad = true; productDiff++; lines.push(`DIFFER  ${r.id} [${r.arm}] product: bank ${want.product} run ${r.sha256}`); }
    if (want.fork !== r.forkSha256) { bad = true; forkDiff++; lines.push(`DIFFER  ${r.id} [${r.arm}] fork (run streams, ledger pay): bank ${want.fork} run ${r.forkSha256}`); }
    if (bad) different++; else same++;
  }
  const ran = new Set(rows.map((r) => `${r.id}\u0000${r.arm}`));
  const unrun = Object.entries(bank.digests).flatMap(([id, arms]) => Object.keys(arms).map((arm) => `${id}\u0000${arm}`)).filter((k) => !ran.has(k)).length;
  if (unrun > 0 && !subset) lines.push(`DIFFER  ${unrun} deck-arm(s) of the bank were not run, on a full run`);
  lines.push(`fork digests (run streams, ledger pay) differing: ${forkDiff} of ${rows.length}; product digests differing: ${productDiff} of ${rows.length}`);
  lines.push(`deck-arms same (product and fork): ${same}; differing: ${different}; in the bank but not run: ${unrun}; bank commit ${bank.commit}`);
  return { ok: different === 0 && (subset || unrun === 0), lines };
}

/** The line that ties a run to the code it ran: `git describe --always --dirty` and the sha256 of the fork's source. */
export const provenanceLine = (describe: string, legacySha256: string): string => `code: git ${describe}; sim/engine/legacy.ts sha256 ${legacySha256}`;

/** Nearest-rank quantile (`q` in (0, 1]). */
export function quantile(xs: readonly number[], q: number): number {
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.max(0, Math.ceil(q * s.length) - 1)]!;
}

export const PATHS = ["fork", "frozen", "product"] as const;
export type Path = (typeof PATHS)[number];
/** One deck-arm timed on the three paths (ms for the whole call). */
export interface TimeRow { id: string; arm: string; fork: number; frozen: number; product: number }
export interface TimeLine { set: string; path: Path; n: number; medianMs: number; p90Ms: number; maxMs: number; totalMs: number }

export const setOf = (id: string): string => id.startsWith("calibration/") ? "OWN-71" : id.startsWith("precon/") ? "PRE-206" : id;

/** Ms PER GAME (call ms over `trials`) over the deck-arms of each set, per path; `totalMs` is the set's summed call time (the PRE-206 sweep, single-thread equivalent). */
export function timeTable(rows: readonly TimeRow[], trials: number): TimeLine[] {
  const sets = [...new Set(rows.map((r) => setOf(r.id)))];
  return sets.flatMap((set) => PATHS.map((path): TimeLine => {
    const ms = rows.filter((r) => setOf(r.id) === set).map((r) => r[path]);
    const per = ms.map((m) => m / trials);
    return { set, path, n: ms.length, medianMs: quantile(per, 0.5), p90Ms: quantile(per, 0.9), maxMs: Math.max(...per), totalMs: ms.reduce((a, b) => a + b, 0) };
  }));
}

export function formatTimeTable(lines: readonly TimeLine[]): string[] {
  const f = (x: number): string => x.toFixed(3);
  return [
    "ms per T15 game (call time / trials), over the deck-arms of each set; total = the set's summed call time",
    "set      path    n     median     p90        max        total s",
    ...lines.map((l) => `${l.set.padEnd(8)} ${l.path.padEnd(7)} ${String(l.n).padEnd(5)} ${f(l.medianMs).padEnd(10)} ${f(l.p90Ms).padEnd(10)} ${f(l.maxMs).padEnd(10)} ${(l.totalMs / 1000).toFixed(1)}`),
  ];
}

/** S-FIX (D1 section 7.1): the first 37 nonland cards of the goldfish fixture in file order, 37 fixture basics (Forest 8, Island 8, Swamp 7, Mountain 7, Plains 7) and 25 vanilla sorceries (5 each at {2}..{6}). `cards` is `goldfish-cards.json`. */
export function sFix(cards: readonly DeckCard[]): DeckInputs {
  const isLand = (c: DeckCard): boolean => /\bland\b/i.test(c.card.typeLine ?? "");
  const nonland = cards.filter((c) => !isLand(c)).slice(0, 37);
  const basic = (name: string): DeckCard => { const c = cards.find((x) => x.card.name === name); if (!c) throw new Error(`S-FIX: the fixture has no ${name}`); return c; };
  const counts: [string, number][] = [["Forest", 8], ["Island", 8], ["Swamp", 7], ["Mountain", 7], ["Plains", 7]];
  const basics = counts.flatMap(([n, k]) => Array.from({ length: k }, () => basic(n)));
  const sorceries = [2, 3, 4, 5, 6].flatMap((mv) => Array.from({ length: 5 }, (_, i): DeckCard => ({ card: { name: `Vanilla ${mv} ${i}`, typeLine: "Sorcery", oracleText: "", keywords: [], colors: [], manaValue: mv, manaCost: `{${mv}}` } as never, tags: null })));
  return { id: "S-FIX", commanders: [], library: [...nonland, ...basics, ...sorceries] };
}
