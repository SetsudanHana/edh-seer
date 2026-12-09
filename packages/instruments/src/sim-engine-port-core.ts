/** THE G-PORT'S PURE HALF (rebuild E1, #1997; spec section 4 row E1 and section 5). No Mongo, no Node import: the hash is the caller's.
 *
 *  The fork (`@edh-seer/matcher/sim-engine-legacy`, called with `streams: "run"`, the pre-E1b scheme, since E1b, and `pay: "ledger"`, the pre-E2 payment check, since E2) must give, byte for byte, what today's `simulate` gives with `castPlainSpells`, `xAsOne` and `discardToSeven` on. This runs both in ONE process, on the entry's own canonical deck and seed,
 *  T15, 2,000 trials, both arms, every counter at "perGame", and compares the sha256 of the canonical full result (the entry's `SimJson` text). It is the one file besides the frozen-equality harness that may pass `castPlainSpells` to `simulate` (`castplain-fence.test.ts`).
 *
 *  It also times four paths per game, in the same process, for the speed table of spec section 5: `fork` (the equality arm: `streams: "run"`, `pay: "ledger"`), `on` (today's options-on `simulate`), `frozen` (every option off, the control) and `product`, the path the product runs: the entry's own `simulateCanonical` call (`pay: "pool"`, the default since E2, and per-game streams, E1b). Only `product` says what a user waits for; `fork` is there to prove equality. */
import { simulate, type SimulateOptions, type SimulateResult } from "@edh-seer/matcher/goldfish";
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

/** The fork, called as the entry calls it but on the OLD stream scheme (`streams: "run"`, one stream for the run) and on the OLD payment check (`pay: "ledger"`, E2 made the pool the default): E1b (#1999) gave the entry per-game streams, so the entry's own result no longer equals `simulate`'s and the port can only be checked against the old scheme. The canonical text of the full result. */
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

/** TODAY'S `simulate` with the options on, called the way the entry called it before the fork: the same canonical deck, seed and counters, `castPlainSpells`, `xAsOne` and `discardToSeven` true. */
export function onRun(deck: PortDeck, arm: Arm, trials: number, turns: number, o: CallOptions = {}): string {
  const c = canonicalDeck(deck.commanders, deck.library);
  const opts: SimulateOptions = {
    trials, turns, seed: seedOfText(c.text), alsoPrice: c.commanders, holdUp: arm.holdUp,
    castPlainSpells: true, answers: deck.answers, protection: deck.protection, xAsOne: true, discardToSeven: true,
    ...counters(o.counters ?? "perGame"),
  };
  return JSON.stringify(simResultJson(simulate(c.library, opts)));
}

/** THE FROZEN `simulate`: every option off, on the same canonical deck and seed (the speed table's baseline; its result is not compared). */
export function frozenRun(deck: PortDeck, arm: Arm, trials: number, turns: number): string {
  const c = canonicalDeck(deck.commanders, deck.library);
  const r: SimulateResult = simulate(c.library, { trials, turns, seed: seedOfText(c.text), alsoPrice: c.commanders, holdUp: arm.holdUp });
  return JSON.stringify(simResultJson(r));
}

export interface ArmEqual { arm: Arm["name"]; on: string; fork: string; onMs: number; forkMs: number }
export interface EqualResult { id: string; equal: boolean; arms: ArmEqual[] }

/** One deck, both arms: the sha256 of the options-on `simulate`'s canonical result and of the fork's, and the wall time of each call. */
export function runEqual(deck: PortDeck, trials: number, turns: number, hash: (s: string) => string, now: () => number): EqualResult {
  const arms: ArmEqual[] = ARMS.map((arm) => {
    let t = now();
    const on = hash(onRun(deck, arm, trials, turns));
    const onMs = now() - t;
    t = now();
    const fork = hash(forkRun(deck, arm, trials, turns));
    return { arm: arm.name, on, fork, onMs, forkMs: now() - t };
  });
  return { id: deck.id, equal: arms.every((a) => a.on === a.fork), arms };
}

/** The line that ties a run to the code it ran: `git describe --always --dirty` and the sha256 of the fork's source. */
export const provenanceLine = (describe: string, legacySha256: string): string => `code: git ${describe}; sim/engine/legacy.ts sha256 ${legacySha256}`;

export interface PortSummary { ok: boolean; lines: string[] }
export function summarisePort(results: readonly EqualResult[], skipped: readonly string[]): PortSummary {
  const lines: string[] = [];
  for (const r of results) {
    if (r.equal) lines.push(`equal   ${r.id}  ${r.arms.map((a) => `${a.arm} ${a.fork.slice(0, 12)}`).join("  ")}`);
    else for (const a of r.arms) if (a.on !== a.fork) lines.push(`DIFFER  ${r.id} [${a.arm}] options-on ${a.on} fork ${a.fork}`);
  }
  const differing = results.filter((r) => !r.equal).length;
  lines.push(`decks equal: ${results.length - differing}; decks differing: ${differing}; skipped: ${skipped.length === 0 ? "none" : skipped.join(", ")}`);
  return { ok: differing === 0, lines };
}

/** Nearest-rank quantile (`q` in (0, 1]). */
export function quantile(xs: readonly number[], q: number): number {
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.max(0, Math.ceil(q * s.length) - 1)]!;
}

export const PATHS = ["fork", "on", "frozen", "product"] as const;
export type Path = (typeof PATHS)[number];
/** One deck-arm timed on the four paths (ms for the whole call). */
export interface TimeRow { id: string; arm: string; fork: number; on: number; frozen: number; product: number }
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
