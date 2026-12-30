/** THE COMPARISON OF CYCLING, pure half (`sim-cycling-compare.ts`; #1993). No Mongo, no Node import. Two arms, the product call as it ships (OFF) and the same with `cycling` (ON), each greedy and hold-up, paired per game on the entry's seed and per-game streams. Modelled on the tool of the token step.
 *
 *  NO MEASURE WITHOUT THE RULES: they are the owner's and are frozen before any run. `RULES_SHA` is the sha256 of that file, empty until it is approved; unless that very file is given, a port check that says SAME (R6), and the PASS of a dry run of the same code, the tool compares nothing.
 *  A DRY run says only: the cards, how often each check was asked, the faults, how many games moved and whether each is explained. It works no figure of play out. How often a check of one cycling was asked IS nearly the cards seen more, so those numbers are written as "1,000 or more" (`about`) and never exactly.
 *  A GAME MOVED when anything of it differs: its log or a counter the entry reads per game. */
import { PORT_MAIN, RULES_SHA } from "./sim-cycling-compare-frozen.js";

/** The size the rules are written for, and the games of one piece of a deck. */
export const REGISTERED = { decks: 277, trials: 2000, turns: 10 } as const, PIECE = 250;
export const PLAY = ["greedy", "hold-up"] as const;
export type Play = (typeof PLAY)[number];
export const ARMS = ["greedy off", "greedy on", "hold-up off", "hold-up on"] as const;
/** The games a deck is played in: where each piece begins and how many it has. */
export const piecesOf = (trials: number, size: number = PIECE): { from: number; n: number }[] => Array.from({ length: Math.ceil(trials / size) }, (_, i) => ({ from: i * size, n: Math.min(size, trials - i * size) }));
/** The names of the digests of a deck: of each arm whole, and of each piece of it. */
export const digestKeys = (trials: number): string[] => ARMS.flatMap((a) => [a, ...piecesOf(trials).map((p) => `${a} from ${p.from}`)]);

/** Why the run may not be made, or undefined. Asked before a deck is loaded: the decks are compared once, whole, and never in part to look first. */
export function refusal(dry: boolean, sha: string | undefined, short: readonly string[], port: string | undefined, dryPass: string | undefined, frozen: string = RULES_SHA): string | undefined {
  if (dry) return sha === undefined ? undefined : "--dry measures nothing and takes no --prereg";
  if (sha === undefined) return "no --prereg <the frozen rules>, and without them only --dry may be run";
  if (!/^[0-9a-f]{64}$/.test(frozen)) return "no rules are approved yet (RULES_SHA is empty)";
  if (sha !== frozen) return `the rules given have sha256 ${sha}, the frozen ones ${frozen}`;
  if (short.length > 0) return `the decks are compared only in the registered run (${REGISTERED.decks} decks, ${REGISTERED.trials} games): ${short.join(", ")}`;
  if (port !== undefined) return `R6 does not hold: ${port}`;
  return dryPass === undefined ? undefined : `there is no sound dry pass: ${dryPass}`;
}
export interface DryPass { digests: Record<string, Record<string, string>>; shares: Shares }
/** Why the `--json` of a dry run is not the PASS the measured run is made after, or undefined: of this code and this DERIVE, no dirty tree, every deck, all games, and every gate of a full run there and passed. */
export function dryProblem(text: string | undefined, now: { code: string; derive: number }): string | undefined {
  if (text === undefined) return "no --dry-pass <the --json of --dry by this code>";
  const none = "the file is not the result of a dry run of this tool";
  let d: { dry?: unknown; commit?: unknown; code?: unknown; derive?: unknown; trials?: unknown; gates?: unknown; decks?: unknown; digests?: unknown; shares?: unknown } | null;
  try { d = JSON.parse(text) as typeof d; } catch { return none; }
  if (d === null || typeof d !== "object" || d.dry !== true || typeof d.commit !== "string" || typeof d.code !== "string" || !Array.isArray(d.gates) || d.gates.length === 0 || !Array.isArray(d.decks) || typeof d.digests !== "object" || d.digests === null || typeof d.shares !== "object" || d.shares === null) return none;
  if (!/^[0-9a-f]{7,40}$/.test(d.commit)) return `it was made on a dirty tree (${d.commit})`;
  if (d.code !== now.code) return `it ran other code (sha256 ${d.code}, here ${now.code})`;
  if (d.derive !== now.derive) return `it was made at DERIVE ${String(d.derive)}, and this is ${now.derive}`;
  const ids = new Set((d.decks as { deck: string }[]).map((x) => x.deck));
  if (d.decks.length !== REGISTERED.decks || ids.size !== REGISTERED.decks) return `it is of ${ids.size} decks, and not of the ${REGISTERED.decks}`;
  if (d.trials !== REGISTERED.trials) return `it is of ${String(d.trials)} games an arm, and not of ${REGISTERED.trials}`;
  const gates = d.gates as Gate[], failed = gates.filter((g) => g.pass !== true), missing = soundness([], true).filter((g) => !gates.some((h) => h.rule === g.rule));
  if (failed.length > 0) return `it failed: ${failed.map((g) => g.rule).join("; ")}`;
  const digests = d.digests as DryPass["digests"], keys = digestKeys(REGISTERED.trials), bare = [...ids].filter((x) => keys.some((k) => typeof digests[x]?.[k] !== "string"));
  if (bare.length > 0) return `it does not say what the games of ${bare.length} decks were`;
  return missing.length === 0 ? undefined : `it was not asked: ${missing.map((g) => g.rule).join("; ")}`;
}
/** What makes a run less than the registered one. */
export function shortOf(r: { realDecks: number; trials: number; only: readonly string[]; skip: readonly string[]; dirty: boolean }): string[] {
  return [r.only.length > 0 && `--only ${r.only.join(",")}`, r.skip.length > 0 && `--skip ${r.skip.join(",")}`, r.trials !== REGISTERED.trials && `--trials ${r.trials}`, r.dirty && "a dirty tree", r.realDecks !== REGISTERED.decks && `${r.realDecks} real decks`].filter((x) => x !== false);
}
/** R6: WHY THE LOG OF `sim-engine-port.ts --against <bank>` IS NOT THE PORT CHECK THE RULES ASK FOR, or undefined: the whole run, against the bank of `PORT_MAIN`, by the code that runs now, at this DERIVE version, and it says SAME. It is the log that is read, and not the bank and the digests again. */
export function portProblem(log: string | undefined, now: { code: string; derive: number }, main: string = PORT_MAIN): string | undefined {
  if (log === undefined) return "no --port <the log of sim-engine-port.ts --against the bank of main>";
  const head = /^sim-engine-port: DERIVE_VERSION (\d+); commit [0-9a-f]+$/m.exec(log), tree = /^code: git (\S+);/m.exec(log), code = /^runs: \d+ files, sha256 ([0-9a-f]{64})$/m.exec(log), size = /^port: \d+ decks resolved \((\d+) OWN, (\d+) PRE\b[^)]*\); trials (\d+); workers \d+(.*)$/m.exec(log), arms = /^deck-arms same \(product and fork\): (\d+); differing: (\d+); in the bank but not run: (\d+); bank commit ([0-9a-f]+)$/m.exec(log);
  if (head === null || tree === null || code === null || size === null || arms === null) return "the log is not a finished run of sim-engine-port.ts --against";
  if (arms[4] !== main) return `the bank is of ${arms[4]}, not of main at ${main}`;
  if (Number(head[1]) !== now.derive) return `it was made at DERIVE ${head[1]}, and this is ${now.derive}`;
  if (tree[1]!.endsWith("-dirty")) return "it was made on a dirty tree";
  if (code[1] !== now.code) return `it ran other code (sha256 ${code[1]}, here ${now.code})`;
  if (Number(size[1]) + Number(size[2]) !== REGISTERED.decks || Number(size[3]) !== REGISTERED.trials || size[4]!.trim() !== "") return `it is not the full run (${size[0]})`;
  if (Number(arms[1]) < 2 * REGISTERED.decks || arms[2] !== "0" || arms[3] !== "0") return `${arms[1]} deck-arms are the same, ${arms[2]} differ, ${arms[3]} were not run`;
  return /; PORT: SAME$/m.test(log) ? undefined : "it does not say PORT: SAME";
}

// --- the cards
export const KIND_SAYS = { land: "a land that draws", spell: "a spell that draws", "typed land": "a land that finds a land", "typed spell": "a spell that finds a land", "own trigger": "a card with a \"when you cycle this card\" of its own, which is not run" } as const;
export type Kind = keyof typeof KIND_SAYS;
export const KINDS = Object.keys(KIND_SAYS) as Kind[];
export interface Touched { name: string; kinds: Kind[] }

// --- what a run is held to
/** THE FAULTS, each its own check, all of them 0 in a sound run (`product`, `casts` and `replay` hold this instrument itself). */
export const FAULTS = {
  keep: "a land cycled with no more lands in hand than are kept",
  needed: "a land cycled that a card in hand or the commander needs next turn",
  drop: "a card cycled in our turn with a land in hand and no land played",
  useful: "a spell cycled that could be cast this turn, next turn, or with the lands in hand",
  find: "a landcycling with a land in hand, or of a land with no colour missing",
  early: "a card cycled before the turn's spells that is no landcycling for a missed land, or with four lands out",
  answer: "a held answer cycled other than for the missed land of the turn",
  kept: "a cycling paid with the mana kept for a held answer",
  mana: "a cycling paid with other mana than it prints, or than there is",
  treasure: "a Treasure given up for a cycling",
  first: "a card cycled while a spell could be cast or a Clue cracked, or before an ability that was there",
  whole: "a cycling whose payment, discard and draw or search did not all happen, once each",
  found: "a found card that is not of the printed kind or not the one for our colours, or a search with no shuffle",
  trigger: "a trigger that hears one discard twice, or hears what its words do not name",
  own: "a \"when you cycle\" trigger that ran",
  refused: "a card cycled that the rules leave out",
  left: "a card left in the hand that should have been cycled with the mana left",
  empty: "a card cycled with no card in the library",
  reading: "a card whose cycling is not read as it is printed",
  bound: "a bound reached",
  check: "a check of the engine that threw",
  order: "a card cycled while one that goes before it could be: one that finds a land, or a cheaper one",
  land: "a land played beyond one a turn and what the cards in play print, or other land plays told than were made",
  life: "a cycling that cost life, or life that changed in it with nothing told",
  same: "a deck without a card to cycle that is not the same, byte for byte",
  product: "a run that is not the product's",
  casts: "a cast counted twice, or not at all",
  replay: "a measured game that is not the one the dry pass checked",
} as const;
export type Fault = keyof typeof FAULTS;
export type Broken = Record<Fault, { n: number; first: string[] }>;
export const noFaults = (): Broken => Object.fromEntries(Object.keys(FAULTS).map((k) => [k, { n: 0, first: [] }])) as unknown as Broken;
export const KEEP = 5;
export function broke(b: Broken, k: Fault, what: string): void { b[k].n++; if (b[k].first.length < KEEP) b[k].first.push(what); }

/** HOW OFTEN EACH CHECK WAS ASKED, by what it asked: a check that never ran looks like one that found nothing. */
export const ASKS = {
  "land cycled, 0 or 1 lands out": "keep", "land cycled, 2 or 3 lands out": "keep", "land cycled, 4 or 5 lands out": "keep", "land cycled, 6 or more lands out": "keep",
  "card that a land in hand may be needed for": "needed", "cycling in our turn": "drop", "spell cycled": "useful", "landcycling of a spell": "find", "landcycling of a land": "find", "landcycling before the turn's spells": "early",
  "held answer cycled": "answer", "cycling with a held answer that could be paid": "kept", "payment against the printed cost": "mana", "payment against the mana left": "mana", "payments of the turn against what the board prints": "mana",
  "cycling with a Treasure in play": "treasure", "card beside a cycling": "first", "cycling with a Clue in play": "first", "spell or ability after a cycling": "first",
  "cycling counted from the zones": "whole", "cycling that sets something off": "whole", "land found": "found",
  "trigger that hears the discard": "trigger", "card with its own trigger cycled": "own", "cycling against the cards left out": "refused",
  "land that stays": "left", "spell that stays": "left", "landcycling that stays": "left", "turn that opens without a land to play": "left",
  "library counted": "empty", "card read against its words": "reading",
  "card that could go before the one cycled": "order", "land played": "land", "land plays told against those made": "land", "life before and after the payment": "life", "life before and after the cycling": "life", "game with its casts counted twice over": "casts", "piece against the whole run": "product", "deck without a card to cycle": "same",
  "engine: card cycled (cycleCheck)": "check", "engine: end of a main phase (cycleCheck)": "check", "engine: payment made whole (extraCheck)": "check", "engine: board counted from scratch (boardCheck)": "check", "engine: zones counted (zoneCheck)": "check", "engine: mana held up (heldUpCheck)": "check", "engine: clause told in advance (countCheck)": "check", "engine: rows of tokens (tokenCheck)": "check",
} as const satisfies Record<string, Fault>;
export type Ask = keyof typeof ASKS;
export type Asked = Record<Ask, number>;
export const noAsked = (): Asked => Object.fromEntries(Object.keys(ASKS).map((k) => [k, 0])) as Asked;
/** WHAT IS COUNTED AND LISTED and is no failure, by the card or the reason it is of. */
export const ALLOWED = {
  late: "a card drawn by cycling that the whole mana of the turn would have cast, and what is left does not",
  answer: "a held answer cycled for a land, by the rule",
  over: "a landcycling before the spells that took the mana a held answer needed, by the rule",
  waits: "a card the mana left would cast, left for a reason of its own as another is cycled",
  stands: "a cycling after which the held answer is paid for with a Treasure",
  phantom: "a turn paid with a land that prints no mana, which the engine counts for one",
  mix: "a turn paid with two mana of one colour from a source that makes one of each of two, which the engine takes for two of either",
  half: "a cycling that takes the mana of a held answer and leaves the price of the half of a held card that is no instant, which the engine keeps for it (the hold-up does so with cycling off too)",
  twice: "a turn that pays on after a clause of a card of ours gave up a mana source that stood before another, for which the engine may tap a source twice (with cycling off too)",
  tapped: "a land of the hand counted as untapped next turn that enters tapped, where it said whether a card is of use",
  double: "a land of the hand that makes more than the one mana it is counted for, where that would have made the card of use",
  cheaper: "a spell cycled as too dear whose own words let it cost less, which the engine does not read",
  own: "a \"when you cycle this card\" that was not run",
  payoff: "a card in play that hears a cycling or a discard, and was not set off by one",
  unread: "a judgement this tool does not give, by the reason",
  memo: "an arm that `memoCheck` plays otherwise than the product (#2090)",
} as const;
export type Allow = keyof typeof ALLOWED;
export type Allowed = Record<Allow, Record<string, number>>;
export const noAllowed = (): Allowed => Object.fromEntries(Object.keys(ALLOWED).map((k) => [k, {}])) as unknown as Allowed;
export function pass(a: Allowed, k: Allow, of: string, n = 1): void { a[k][of] = (a[k][of] ?? 0) + n; }
/** THE SHARE OF ITS QUESTIONS THAT A CHECK ANSWERS, for those that cannot answer each: the rest is under `unread`, by the reason. A check of R3 that is not here answers every one. */
export const SHARES = {
  needed: "R3.2 a cycled land that a card needs next turn",
  useful: "R3.4 and R3.7 a cycled spell that could be cast soon",
  colour: "R3.5 Ash Barrens cycled with a colour missing",
  kept: "R3.8 the mana kept for a held answer",
  mana: "R3.9 the mana left pays for the cycling",
  turn: "R3.9 all the turn paid, against what the board prints",
  first: "R3.11 a card in hand or the commander that could be cast first",
  after: "R3.11 a spell or ability used after a cycling",
  found: "R3.13 the land found is the best for our colours",
  opens: "R3.17 a landcycling that should open the turn",
  land: "R3.17 a land left in hand",
  spell: "R3.17 a spell left in hand",
  find: "R3.17 a landcycling left in hand",
  order: "R3.21 the card that goes first",
  plays: "R3.22 the land plays of a turn",
} as const;
export type Share = keyof typeof SHARES;
export type Judged = Record<Share, { asked: number; judged: number }>;
export const noJudged = (): Judged => Object.fromEntries(Object.keys(SHARES).map((k) => [k, { asked: 0, judged: 0 }])) as Judged;
/** A share as it may be written: whole percents, and never 100 for less than all. */
export const shareOf = (x: { asked: number; judged: number }): string => { if (x.asked === 0) return "not asked"; if (x.judged === x.asked) return "all"; const p = Math.round((100 * x.judged) / x.asked); return p >= 100 ? "over 99%" : p <= 0 && x.judged > 0 ? "under 1%" : `${p}%`; };
/** A count as it may be written before the rules are approved. */
export const about = (n: number): string => { let k = 1; while (k * 10 <= n) k *= 10; return n === 0 ? "0" : `${k.toLocaleString("en-US")} or more`; };

// --- the figures
export const MEASURES = ["cards seen by T8", "cards seen by T10", "spells cast by T8", "spells cast by T10", "lands on the battlefield at T8", "lands on the battlefield at T10", "hand at T8", "hand at T10", "mana spent by T10", "turns with nothing to do", "life at T10", "cards cycled", "lands cycled that draw", "spells cycled that draw", "lands cycled that find", "spells cycled that find", "lands cycled that the off arm later played"] as const;
export type Measure = (typeof MEASURES)[number];
/** The paired sums of one figure over some games: n, OFF, ON, the differences ON - OFF and their squares. */
export interface Sums { n: number; old: number; now: number; d: number; d2: number }
export const noSums = (): Sums => ({ n: 0, old: 0, now: 0, d: 0, d2: 0 });
export function addTo(s: Sums, old: number, now: number): void { const d = now - old; s.n++; s.old += old; s.now += now; s.d += d; s.d2 += d * d; }
export interface Change { /** Those that have a game. */ decks: number; n: number; old: number; now: number; mean: number; se: number; clustered: number }
/** The change over the games of every deck: the plain standard error (each game its own draw) and the one that takes the games of a deck together (a ratio estimate over decks). */
export function changeOf(decks: readonly Sums[]): Change {
  let n = 0, old = 0, now = 0, d = 0, d2 = 0;
  for (const s of decks) { n += s.n; old += s.old; now += s.now; d += s.d; d2 += s.d2; }
  const mean = n === 0 ? 0 : d / n, held = decks.filter((s) => s.n > 0);
  let q = 0;
  for (const s of held) q += (s.d - mean * s.n) ** 2;
  return { decks: held.length, n, old: n === 0 ? 0 : old / n, now: n === 0 ? 0 : now / n, mean, se: n < 2 ? 0 : Math.sqrt(Math.max(0, d2 - n * mean * mean) / (n - 1) / n), clustered: held.length < 2 ? 0 : Math.sqrt((q * held.length) / (held.length - 1)) / n };
}
/** The games a figure is taken over: all; those that moved; those in which a card of a kind was cycled; and those with no other kind cycled. */
export type Group = "pooled" | "moved" | Kind | `${Kind}, alone`;
export const GROUPS: readonly Group[] = ["pooled", "moved", ...KINDS.flatMap((k): Group[] => [k, `${k}, alone`])];
export type Figures = Partial<Record<Group, Record<Measure, Sums>>>;
export function addGame(f: Figures, g: Group, old: Record<Measure, number>, now: Record<Measure, number>): void {
  const row = (f[g] ??= Object.fromEntries(MEASURES.map((m) => [m, noSums()])) as Record<Measure, Sums>);
  for (const m of MEASURES) addTo(row[m], old[m], now[m]);
}
/** WHAT EXPLAINS A MOVED GAME (R2): its first difference IS a card being cycled, in the ON arm. Before it the two games are one, so nothing else can be the cause. */
export const REASONS = ["a card is cycled there", "only the count of turns that ended short for a held answer"] as const;
export type Reason = (typeof REASONS)[number];
export const noReasons = (): Record<Reason, number> => Object.fromEntries(REASONS.map((r) => [r, 0])) as Record<Reason, number>;
export interface Unexplained { deck: string; play: Play; seed: number; trial: number; turn: number; off: string; on: string }
/** One deck, greedy or hold-up, ON against OFF. */
export interface CyclingRow { deck: string; play: Play; games: number; moved: number; reasons: Record<Reason, number>; unexplained: number; firstUnexplained: Unexplained[]; identical: boolean; /** Absent in a dry run: it is not worked out. */ figures?: Figures }
interface Found { faults: Broken; asked: Asked; allowed: Allowed; judged: Judged }
/** A piece of a deck. `digests`: of each arm's result, what a measured run is held to; `records`: of what the entry counts per game, what the whole run is held to. */
export interface PieceRow extends Found { deck: string; from: number; seed: number; touched: Touched[]; out: { name: string; why: string }[]; rows: CyclingRow[]; digests: Record<string, string>; records: Record<string, string>; ms: number }
/** The product call of a deck, whole. `records`: of the games of each piece, in their order. */
export interface WholeRow { deck: string; digests: Record<string, string>; records: Record<string, string[]>; faults: Broken; ms: number }
export interface CyclingDeck extends Found { deck: string; seed: number; touched: Touched[]; out: { name: string; why: string }[]; rows: CyclingRow[]; digests: Record<string, string>; ms: number; /** The longest piece. */ longest: number }

const mergeInto = (to: Found, from: Partial<Found>): void => {
  if (from.faults !== undefined) for (const k of Object.keys(FAULTS) as Fault[]) { to.faults[k].n += from.faults[k].n; for (const x of from.faults[k].first) if (to.faults[k].first.length < KEEP) to.faults[k].first.push(x); }
  if (from.asked !== undefined) for (const k of Object.keys(ASKS) as Ask[]) to.asked[k] += from.asked[k];
  if (from.judged !== undefined) for (const k of Object.keys(SHARES) as Share[]) { to.judged[k].asked += from.judged[k].asked; to.judged[k].judged += from.judged[k].judged; }
  if (from.allowed !== undefined) for (const k of Object.keys(ALLOWED) as Allow[]) for (const [of, n] of Object.entries(from.allowed[k])) pass(to.allowed, k, of, n);
};
const addFigures = (to: Figures, from: Figures): void => { for (const g of Object.keys(from) as Group[]) { const row = (to[g] ??= Object.fromEntries(MEASURES.map((m) => [m, noSums()])) as Record<Measure, Sums>); for (const m of MEASURES) for (const k of ["n", "old", "now", "d", "d2"] as const) row[m][k] += from[g]![m][k]; } };
/** THE PIECES OF A DECK AS ONE, and each held to the games of the whole product call. */
export function joinDeck(whole: WholeRow, pieces: readonly PieceRow[]): CyclingDeck {
  const first = pieces[0]!, out: CyclingDeck = { deck: first.deck, seed: first.seed, touched: first.touched, out: first.out, rows: [], faults: noFaults(), asked: noAsked(), allowed: noAllowed(), judged: noJudged(), digests: { ...whole.digests }, ms: whole.ms, longest: whole.ms };
  mergeInto(out, whole);
  pieces.forEach((p, i) => {
    mergeInto(out, p);
    out.ms += p.ms; out.longest = Math.max(out.longest, p.ms);
    if (JSON.stringify([p.touched, p.out, p.seed]) !== JSON.stringify([first.touched, first.out, first.seed])) broke(out.faults, "product", `the piece from game ${p.from} reads other cards than the first`);
    for (const [arm, d] of Object.entries(p.digests)) out.digests[`${arm} from ${p.from}`] = d;
    for (const [arm, r] of Object.entries(p.records)) { out.asked["piece against the whole run"]++; if (whole.records[arm]?.[i] !== r) broke(out.faults, "product", `${arm}, the games from ${p.from}, are not those of the whole run`); }
    for (const r of p.rows) {
      const to = out.rows.find((x) => x.play === r.play);
      if (to === undefined) { out.rows.push({ ...structuredClone(r) }); continue; }
      to.games += r.games; to.moved += r.moved; to.unexplained += r.unexplained; to.identical &&= r.identical;
      for (const k of REASONS) to.reasons[k] += r.reasons[k];
      for (const u of r.firstUnexplained) if (to.firstUnexplained.length < KEEP) to.firstUnexplained.push(u);
      if (to.figures !== undefined && r.figures !== undefined) addFigures(to.figures, r.figures);
    }
  });
  return out;
}

// --- the verdict
export interface Gate { rule: string; pass: boolean; detail: string }
const sg = (x: number, k = 4): string => (x >= 0 ? "+" : "") + x.toFixed(k);
const say = (c: Change): string => `${sg(c.mean)} (se ${c.se.toFixed(4)}, by deck ${c.clustered.toFixed(4)}, ${c.n} games)`;
/** The standard error that decides a fall is the smaller of the two, so one is caught sooner, and the one that decides a rise the larger; with games of fewer than two decks there is only the plain one. */
export const fell = (c: Change): boolean => -c.mean > 2 * (c.decks < 2 ? c.se : Math.min(c.se, c.clustered));
export const rose = (c: Change): boolean => c.mean > 2 * (c.decks < 2 ? c.se : Math.max(c.se, c.clustered));
export const overDecks = (decks: readonly CyclingDeck[], p: Play, g: Group, m: Measure): Change => changeOf(decks.flatMap((d) => d.rows.filter((r) => r.play === p).map((r) => r.figures?.[g]?.[m] ?? noSums())));
export const judgedOver = (decks: readonly CyclingDeck[]): Judged => { const a = noJudged(); for (const d of decks) for (const k of Object.keys(a) as Share[]) { a[k].asked += d.judged[k].asked; a[k].judged += d.judged[k].judged; } return a; };
export type Shares = Record<Share, string>;
export const sharesOf = (decks: readonly CyclingDeck[]): Shares => { const j = judgedOver(decks); return Object.fromEntries((Object.keys(SHARES) as Share[]).map((k) => [k, shareOf(j[k])])) as Shares; };
const RULE_OF = (f: Fault): string => (f === "same" ? "R1" : f === "product" || f === "casts" || f === "replay" ? "the instrument" : "R3");
export const askedOver = (decks: readonly CyclingDeck[]): Asked => { const a = noAsked(); for (const d of decks) for (const k of Object.keys(a) as Ask[]) a[k] += d.asked[k]; return a; };
export const allowedOver = (decks: readonly CyclingDeck[]): Record<Allow, { of: string; n: number; decks: number }[]> => Object.fromEntries((Object.keys(ALLOWED) as Allow[]).map((k) => { const by = new Map<string, { of: string; n: number; decks: number }>(); for (const d of decks) for (const [of, n] of Object.entries(d.allowed[k])) { const x = by.get(of) ?? { of, n: 0, decks: 0 }; x.n += n; x.decks++; by.set(of, x); } return [k, [...by.values()].sort((a, b) => b.n - a.n || (a.of < b.of ? -1 : 1))]; })) as Record<Allow, { of: string; n: number; decks: number }[]>;
/** R1 to R3, which a dry run asks too. `full`: every deck of the registered run was played, so every kind must be found in some deck and every check asked at least once, there or in `small`, the tool's own made-up decks. */
export function soundness(decks: readonly CyclingDeck[], full: boolean, small: readonly CyclingDeck[] = []): Gate[] {
  const all = [...decks, ...small], asked = askedOver(decks), extra = askedOver(small), gates = (Object.keys(FAULTS) as Fault[]).map((k): Gate => {
    const n = all.reduce((x, d) => x + d.faults[k].n, 0), by = (Object.keys(ASKS) as Ask[]).filter((a) => ASKS[a] === k);
    return { rule: `${RULE_OF(k)} none: ${FAULTS[k]}`, pass: n === 0, detail: `${n}${by.length === 0 ? "" : ` (asked: ${by.map((a) => `${a} ${about(asked[a])}`).join("; ")})`}${n === 0 ? "" : `: ${all.flatMap((d) => d.faults[k].first.map((x) => `${d.deck} (seed ${d.seed}) ${x}`)).slice(0, 10).join("; ")}`}` };
  });
  const un = all.flatMap((d) => d.rows).reduce((n, r) => n + r.unexplained, 0), missing = all.filter((d) => d.faults.check.n + d.faults.bound.n === 0 && d.rows.length !== PLAY.length).map((d) => d.deck);
  gates.push({ rule: "R2 every moved game is explained", pass: un === 0 && missing.length === 0, detail: `${un} unexplained${missing.length === 0 ? "" : `; no games of ${missing.join(", ")}`}` });
  if (full) {
    const none = KINDS.filter((k) => !decks.some((d) => d.touched.some((t) => t.kinds.includes(k)))), never = (Object.keys(ASKS) as Ask[]).filter((a) => asked[a] + extra[a] === 0), only = (Object.keys(ASKS) as Ask[]).filter((a) => asked[a] === 0 && extra[a] > 0);
    gates.push({ rule: "R3 every kind is in some deck", pass: none.length === 0, detail: none.length === 0 ? "yes" : `NO CARD READ as ${none.join(", ")}` });
    gates.push({ rule: "R3 every check was asked", pass: never.length === 0, detail: never.length === 0 ? `yes${only.length === 0 ? "" : `; only in the tool's own small decks: ${only.join(", ")}`}` : `NEVER ASKED: ${never.join(", ")}` });
  }
  return gates;
}
/** THE RULES THAT ASK A FIGURE (R4 to R5c), each in both plays, within the moved games. A rule with no game to ask it of fails: it was not kept, it was not asked. */
export function rulesGates(decks: readonly CyclingDeck[]): Gate[] {
  const ask = (rule: string, of: (p: Play) => Change[], holds: (c: Change[]) => boolean, more: readonly string[] = []): Gate => { const c = PLAY.map((p) => ({ p, c: of(p) })); return { rule, pass: c.every((x) => x.c[0]!.n > 0 && holds(x.c)), detail: c.map((x) => `${x.p} ${x.c[0]!.n === 0 ? "NO GAME TO ASK IT OF" : x.c.map((y, i) => `${i === 0 ? "" : `${more[i - 1]} `}${say(y)}`).join(", ")}`).join("; ") }; };
  const not = "within the moved games: not down by more than 2 standard errors";
  return [
    ask(`R4 cards seen by T8, ${not}`, (p) => [overDecks(decks, p, "moved", "cards seen by T8")], ([c]) => !fell(c!)),
    ask(`R5a spells cast by T10, ${not}`, (p) => [overDecks(decks, p, "moved", "spells cast by T10")], ([c]) => !fell(c!)),
    ask("R5b hand at T8, within the moved games: a fall of more than 2 standard errors only with cards seen by T8 up by more than 2", (p) => [overDecks(decks, p, "moved", "hand at T8"), overDecks(decks, p, "moved", "cards seen by T8")], ([h, c]) => !fell(h!) || rose(c!), ["cards seen"]),
    ask(`R5c lands on the battlefield at T8, ${not}`, (p) => [overDecks(decks, p, "moved", "lands on the battlefield at T8")], ([c]) => !fell(c!)),
  ];
}
/** THE SIZE STATED BEFORE ANY FIGURE. Outside of it is explained by kind and by deck, and fails nothing. The draft's sizes, kept knowingly though a rule built since (the lands that stay in the hand) would lower them. The share of games moved is not among them: the dry pass says it before the run, so it is no prediction. */
export const EXPECTED = [
  { says: "cards seen by T10, over all games", from: 0.04, to: 0.08, line: "+0.04 to +0.08", of: (d: readonly CyclingDeck[], p: Play): number => overDecks(d, p, "pooled", "cards seen by T10").mean },
  { says: "lands on the battlefield at T10, over all games", from: -0.03, to: 0.01, line: "-0.03 to +0.01", of: (d: readonly CyclingDeck[], p: Play): number => overDecks(d, p, "pooled", "lands on the battlefield at T10").mean },
  { says: "cards seen by T10, within the moved games", from: 1, to: 1, line: "about +1", of: (d: readonly CyclingDeck[], p: Play): number => overDecks(d, p, "moved", "cards seen by T10").mean },
] as const;
/** The sizes as the rules file must write them, a line each: the one source is `EXPECTED`. */
export const expectedText = (): string[] => EXPECTED.map((e) => `- ${e.says}: ${e.line}`);
/** Why the rules file does not state the sizes this tool holds the figures to, or undefined. */
export function expectedProblem(rules: string): string | undefined {
  const lines = rules.split("\n").map((l) => l.trim()), no = expectedText().filter((l) => !lines.includes(l)), more = lines.filter((l) => EXPECTED.some((e) => l.startsWith(`- ${e.says}: `)) && !expectedText().includes(l));
  return no.length + more.length === 0 ? undefined : `the rules file and the tool state other sizes: ${[...no.map((l) => `the tool alone says "${l.slice(2)}"`), ...more.map((l) => `the file alone says "${l.slice(2)}"`)].join("; ")}`;
}
/** Why a rules file is not ready to be approved, or undefined: anything in square brackets, or a TBD, is a place still to be filled. */
export function openProblem(rules: string): string | undefined {
  const open = /\[[^\]]*\]?|\bTBD\b/i.exec(rules)?.[0];
  return open === undefined ? undefined : `the rules file still has a place to fill: ${open.slice(0, 60)}`;
}
/** A MEASURED RUN THAT FINISHED, as the file beside its output keeps it (`<output>.ran.json`): one a run, the first first. `digests`: the sha256 of the digests of the games it played, by which two runs are the same. */
export interface Ran { date: string; commit: string; rules: string; digests: string }
export const ranOf = (text: string | undefined): Ran[] => (text === undefined ? [] : (JSON.parse(text) as Ran[]));
/** What a second run says of those before it. */
export const ranLines = (before: readonly Ran[], digests: string): string[] => before.map((r) => `already run on ${r.date}, ${r.digests === digests ? "same digests" : `OTHER digests (${r.digests.slice(0, 12)}, here ${digests.slice(0, 12)})`} (commit ${r.commit.slice(0, 8)})`);
export const expectedLines = (decks: readonly CyclingDeck[]): string[] => EXPECTED.flatMap((e) => PLAY.map((p) => { const x = e.of(decks, p); return `- ${p}, ${e.says}: ${sg(x)}, stated ${e.line}${e.from === e.to ? "" : `, ${x < e.from || x > e.to ? "OUTSIDE" : "inside"}`}`; }));
export const MOST = 10;
/** The decks that move a figure most each way, by the mean change over all their games. */
export function mostMoved(decks: readonly CyclingDeck[], play: Play, m: Measure): Record<"up" | "down", { deck: string; change: Change }[]> {
  const all = decks.map((d) => ({ deck: d.deck, change: overDecks([d], play, "pooled", m) })).sort((a, b) => b.change.mean - a.change.mean || (a.deck < b.deck ? -1 : 1));
  return { up: all.filter((x) => x.change.mean > 0).slice(0, MOST), down: all.filter((x) => x.change.mean < 0).reverse().slice(0, MOST) };
}

// --- what is written
export function touchedList(decks: readonly CyclingDeck[]): { name: string; kinds: Kind[]; decks: number }[] {
  const out = new Map<string, { name: string; kinds: Kind[]; decks: number }>();
  for (const d of decks) for (const t of d.touched) { const x = out.get(t.name) ?? { name: t.name, kinds: t.kinds, decks: 0 }; x.decks++; out.set(t.name, x); }
  return [...out.values()].sort((a, b) => b.decks - a.decks || (a.name < b.name ? -1 : 1));
}
export function outList(decks: readonly CyclingDeck[]): { name: string; why: string; decks: number }[] {
  const out = new Map<string, { name: string; why: string; decks: number }>();
  for (const d of decks) for (const t of d.out) { const x = out.get(t.name) ?? { ...t, decks: 0 }; x.decks++; out.set(t.name, x); }
  return [...out.values()].sort((a, b) => b.decks - a.decks || (a.name < b.name ? -1 : 1));
}
export const kindTable = (decks: readonly CyclingDeck[]): { kind: Kind; cards: number; slots: number; decks: number }[] => KINDS.map((kind) => { const t = touchedList(decks).filter((x) => x.kinds.includes(kind)); return { kind, cards: t.length, slots: t.reduce((n, x) => n + x.decks, 0), decks: decks.filter((x) => x.touched.some((y) => y.kinds.includes(kind))).length }; });
const heads = (xs: readonly string[]): string[] => [`| ${xs.join(" | ")} |`, `|${"---|".repeat(xs.length)}`];
export const movedOver = (decks: readonly CyclingDeck[]): { play: Play; games: number; moved: number; decks: number; reasons: Record<Reason, number>; unexplained: number }[] => PLAY.map((play) => {
  const rows = decks.flatMap((d) => d.rows.filter((r) => r.play === play)), sum = (f: (r: CyclingRow) => number): number => rows.reduce((n, r) => n + f(r), 0);
  return { play, games: sum((r) => r.games), moved: sum((r) => r.moved), decks: rows.filter((r) => r.moved > 0).length, reasons: Object.fromEntries(REASONS.map((x) => [x, sum((r) => r.reasons[x])])) as Record<Reason, number>, unexplained: sum((r) => r.unexplained) };
});
/** Everything that may be written without the rules: no figure of play, and the counts that go by the card cycled only as `about` says them. */
export function dryData(decks: readonly CyclingDeck[], full: boolean, small: readonly CyclingDeck[] = []): { gates: Gate[]; asked: Record<Ask, string>; allowed: Record<Allow, { of: string; n: string; decks: number }[]>; kinds: ReturnType<typeof kindTable>; touched: ReturnType<typeof touchedList>; out: ReturnType<typeof outList>; moved: ReturnType<typeof movedOver>; unexplained: Unexplained[]; shares: Shares; digests: DryPass["digests"]; faults: { deck: string; seed: number; faults: Partial<Broken> }[]; decks: { deck: string; seed: number; touched: Touched[]; moved: number[]; ms: number; longest: number }[] } {
  return { gates: soundness(decks, full, small), asked: Object.fromEntries(Object.entries(askedOver(decks)).map(([k, n]) => [k, about(n)])) as Record<Ask, string>, allowed: Object.fromEntries(Object.entries(allowedOver(decks)).map(([k, l]) => [k, l.map((x) => ({ ...x, n: about(x.n) }))])) as Record<Allow, { of: string; n: string; decks: number }[]>,
    kinds: kindTable(decks), touched: touchedList(decks), out: outList(decks), moved: movedOver(decks), unexplained: [...decks, ...small].flatMap((d) => d.rows.flatMap((r) => r.firstUnexplained)), shares: sharesOf(decks), digests: Object.fromEntries(decks.map((d) => [d.deck, d.digests])),
    faults: [...decks, ...small].flatMap((d) => { const f = Object.fromEntries(Object.entries(d.faults).filter(([, x]) => x.n > 0)) as Partial<Broken>; return Object.keys(f).length === 0 ? [] : [{ deck: d.deck, seed: d.seed, faults: f }]; }), decks: decks.map((d) => ({ deck: d.deck, seed: d.seed, touched: d.touched, moved: d.rows.map((r) => r.moved), ms: d.ms, longest: d.longest })) };
}
/** What the rules file asks to be said beside every result. */
export const NOT_COVERED = "NOT COVERED. An {X} in a cycling cost, a card's own \"when you cycle this card\", \"whenever you cycle\", cards that give cycling to others or make it cheaper, the triggers of these decks that hear a discard (Drake Haven, Curator of Mysteries: the engine reads none of them), and what an opponent learns from a revealed card. A card with a land on its back is a land, and its front is never cast. A land counts as untapped next turn though it may enter tapped. A land that asks life for its mana costs none here. A source that makes two different mana at once (Everglades, a Signet, a bounce land where it is read so) can pay as two of either colour, in both arms (#2140). With cycling on and off alike: a land that finds another for itself (a Landscape) counts for the colours it can find, a turn early where that land enters tapped; mana for some spells only may be read as {C} (Obsidian Obelisk); a held card of two halves keeps the price of its cheaper half though that is no instant (Incubation // Incongruity); and after a clause gave up a mana source outside the engine's plain step a source may pay twice in that turn. Taken on the engine's word: the mana that is left at each moment, the colours it may still be tapped for and the costs kept for held answers; which cards are held; that a card with another cost, a ritual, a wheel or a draw that waits is rightly left; which of two cards of equal rank goes; which of two lands that serve our colours alike a search takes; that a shuffle leaves the library in random order; and that it tells of a cycling at all.";
export function dryMarkdown(decks: readonly CyclingDeck[], full: boolean, small: readonly CyclingDeck[] = [], shares?: Shares): string[] {
  const d = dryData(decks, full, small), part = shares ?? d.shares;
  return ["## R1, R2 and R3", "", ...d.gates.map((g) => `- ${g.pass ? "PASS" : "FAIL"} ${g.rule}: ${g.detail}`), "", NOT_COVERED, "", "How often a check of one cycling was asked says nearly how many cards more were seen, so it is written as \"1,000 or more\" and not exactly.", "",
    `## How much of its questions each check answers${shares === undefined ? "" : " (of the dry pass, which played these very games)"}`, "", "A check of R3 that is not in the table answers all of them. What is not answered is listed below, by the reason.", "", ...heads(["check", "answered"]), ...(Object.keys(SHARES) as Share[]).map((k) => `| ${SHARES[k]} | ${part[k]} |`), "",
    "## Counted and listed, no failure", "", ...(Object.keys(ALLOWED) as Allow[]).flatMap((k) => { const l = d.allowed[k]; return [`${ALLOWED[k]}: ${l.length === 0 ? "none" : l.map((x) => `${x.of} (${x.n}, ${x.decks} decks)`).join("; ")}`, ""]; }),
    "## Games moved, and by what each is explained", "", ...heads(["play", "games", "moved", "decks", ...REASONS, "unexplained"]), ...d.moved.map((m) => `| ${m.play} | ${m.games} | ${m.moved} (${((100 * m.moved) / Math.max(1, m.games)).toFixed(1)}%) | ${m.decks} | ${REASONS.map((r) => m.reasons[r]).join(" | ")} | ${m.unexplained} |`), "",
    ...(d.unexplained.length === 0 ? [] : ["## Unexplained games (the first of each deck)", "", ...heads(["deck", "play", "seed", "game", "turn", "off", "on"]), ...d.unexplained.map((u) => `| ${u.deck} | ${u.play} | ${u.seed} | ${u.trial} | ${u.turn} | ${u.off} | ${u.on} |`), ""]),
    `## Cards that may be cycled: ${d.touched.length} in ${decks.filter((x) => x.touched.length > 0).length} of ${decks.length} decks`, "", ...heads(["kind", "what it is", "cards", "slots", "decks"]), ...d.kinds.map((x) => `| ${x.kind} | ${KIND_SAYS[x.kind]} | ${x.cards} | ${x.slots} | ${x.decks} |`), "",
    ...heads(["card", "decks", "kinds"]), ...d.touched.map((t) => `| ${t.name} | ${t.decks} | ${t.kinds.join(", ")} |`), "", `Cards that print cycling and are never cycled: ${d.out.map((x) => `${x.name} (${x.why}; ${x.decks})`).join("; ") || "none"}.`, ""];
}
export interface Figure { play: Play; group: Group; measure: Measure; change: Change }
export function figuresOf(decks: readonly CyclingDeck[]): Figure[] { return PLAY.flatMap((play) => GROUPS.flatMap((group) => MEASURES.map((measure) => ({ play, group, measure, change: overDecks(decks, play, group, measure) })))).filter((f) => f.change.n > 0); }
/** The measures. `rules`: the sha256 of the rules file the run was given, which is asked again here: no figure is written without it. */
export function measuresMarkdown(decks: readonly CyclingDeck[], gates: readonly Gate[], rules: string | undefined, frozen: string = RULES_SHA): string[] {
  if (frozen === "" || rules !== frozen) throw new Error("cycling: a measure was asked for without the frozen rules");
  const row = (c: Change): string => `${c.n} | ${c.old.toFixed(4)} | ${c.now.toFixed(4)} | ${sg(c.mean)} | ${c.se.toFixed(4)} | ${c.clustered.toFixed(4)} |`, per = (k: Kind): string => (kindTable(decks).find((x) => x.kind === k)!.slots / Math.max(1, decks.length)).toFixed(2);
  return ["## Rules", "", ...gates.map((g) => `- ${g.pass ? "PASS" : "FAIL"} ${g.rule}: ${g.detail}`), "", "R1, R2 and R3 are under their own heading. A rule that fails is marked, every figure is shown all the same, and the owner decides: nothing is run again or made longer for it.", "",
    "## The size stated before any figure (outside it is explained by kind and by deck, not a failure)", "", ...expectedLines(decks), "", `Cards that may be cycled per deck, each name once: ${per("land")} lands and ${per("spell")} spells that draw, ${per("typed land")} lands and ${per("typed spell")} spells that find a land.`, "",
    "\"se\" takes every game as its own draw, \"by deck\" the games of a deck together. A game counts for every kind cycled in it; \"alone\": no other kind was. Mana and spells by T10 take in the end step before our next turn; the hand is read at our end step, before the discard to seven.", "",
    ...heads(["play", "games", "figure", "n", "off", "on", "change", "se", "by deck"]), ...figuresOf(decks).map(({ play, group, measure, change: c }) => `| ${play} | ${group} | ${measure} | ${row(c)}`), "",
    `## The decks that move it most (${MOST} each way, by the mean change over all their games)`, "", ...heads(["play", "figure", "way", "deck", "n", "off", "on", "change", "se", "by deck"]), ...PLAY.flatMap((p) => MEASURES.flatMap((m) => Object.entries(mostMoved(decks, p, m)).flatMap(([way, xs]) => xs.map((x) => `| ${p} | ${m} | ${way} | ${x.deck} | ${row(x.change)}`)))), ""];
}
export interface Run { decks: readonly CyclingDeck[]; /** The tool's own made-up decks, in a dry run. */ small?: readonly CyclingDeck[]; trials: number; dry: boolean; /** Every registered deck was played. */ full: boolean; /** The sha256 of the rules file given. */ rules: string | undefined; /** Why R6 does not hold (`portProblem`). */ port: string | undefined; commit: string; /** The sha256 of every module it ran. */ code: string; derive: number; /** How the decks' rows were made. */ rows: string; /** What the dry pass answered: a measured run holds its games to that and asks nothing itself. */ shares?: Shares | undefined }
/** ALL A RUN WRITES. A run whose R1, R2, R3 or R6 fails writes what a dry one does and says why there is no figure, so the run after the repair is still blind. */
export function reportOf(run: Run, frozen: string = RULES_SHA): { markdown: string[]; json: object; pass: boolean } {
  const { decks, dry, full, rules, commit, code, derive, trials, small = [] } = run, unsound = soundness(decks, full && dry, small).filter((g) => !g.pass);
  if (!dry && (frozen === "" || rules !== frozen)) throw new Error("cycling: a comparison was asked for without the frozen rules");
  const six: Gate = { rule: "R6 option off, the port check against main says SAME", pass: run.port === undefined, detail: run.port ?? `the same, against ${PORT_MAIN}` };
  if (!dry && !six.pass) unsound.push(six);
  const measured = !dry && unsound.length === 0, withheld = dry || measured ? undefined : unsound.map((g) => g.rule).join("; "), gates = measured ? rulesGates(decks) : [], ok = unsound.length === 0 && gates.every((g) => g.pass);
  const head = [`# Cycling, ${dry ? "a dry run: nothing is compared" : "on against off"} (commit ${commit}, DERIVE ${derive})`, "", `${decks.length} decks, ${trials} games an arm, T10, paired by game. ${run.rows}${dry ? "" : ` Rules sha256 ${rules}.`}`, "",
    `- ${six.pass ? "PASS" : dry ? "NOT ASKED" : "FAIL"} ${six.rule}: ${six.detail}`, "", ...(dry ? [] : ["R7 (speed) comes from other tools: a PASS here is of R1 to R6, and not the whole verdict.", ""]),
    ...(withheld === undefined ? [] : [`NO FIGURE WAS WRITTEN. What failed: ${withheld}. The run after the repair is still blind.`, ""])];
  // The checks of R3 are the dry pass's: a measured run plays the very games of it, by their digests, and asks only what it can.
  return { pass: ok, markdown: [...head, ...(measured ? measuresMarkdown(decks, gates, rules, frozen) : []), ...dryMarkdown(decks, full && dry, small, run.shares)],
    json: { derive, commit, code, trials, dry, pass: ok, rowsFrom: run.rows, port: six, ...(dry ? {} : { rules }), ...(withheld === undefined ? {} : { withheld }), ...dryData(decks, full && dry, small), ...(run.shares === undefined ? {} : { shares: run.shares }), ...(measured ? { measured: gates, figures: figuresOf(decks), expected: expectedLines(decks), most: PLAY.flatMap((play) => MEASURES.map((measure) => ({ play, measure, ...mostMoved(decks, play, measure) }))) } : {}) } };
}
