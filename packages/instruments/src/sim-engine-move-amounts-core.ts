/** THE MOVE INSTRUMENT OF THE OPTION `countedAmounts`, pure half (`sim-engine-move.ts --mode amounts`; #1993). No Mongo, no Node import. Two arms, the product call as it ships (OFF) and the same with `countedAmounts` (ON), each greedy and hold-up, paired per game on the entry's seed and per-game streams.
 *
 *  NO MEASURE WITHOUT THE RULES: they are the owner's and are frozen before any run. `RULES_SHA` is the sha256 of that file; unless that very file is given, and a port check that says SAME (R6), the mode compares nothing. `--dry` plays the same games and says only what is below: the touched cards, how often each check was asked, the faults and whether every moved game is explained.
 *  A GAME MOVED when anything of it differs: its log (every card seen, drawn, cast, played, found, discarded, put into or taken off the battlefield, every trigger, ability, payment and mana spent, with the hand, life, library and graveyard at each) or a counter the entry reads per game.
 *  THE TOUCHED CARDS are read off the engine (`CardReading`), deck by deck: `touchedOf`. */
import type { CardReading, ClauseReading } from "@edh-seer/matcher/sim-engine-legacy";

/** The sha256 of the rules file, R1 to R7 of 2026-12-25. An approval that edits the file needs its new sum here. */
export const RULES_SHA: string = "74155282df9a331b7348c02be9e26ecf4fde6253e4b36ff7f1a36c0ca0addd86";
/** The main R6 is asked against: the full commit the port bank was made at. */
export const PORT_MAIN: string = "43a69e149c604ecbf4fc60aacc943e6b3343d0d5";
/** The size the rules are written for. */
export const REGISTERED = { decks: 277, trials: 2000, turns: 10 } as const;
/** Why the run may not be made, or undefined. `sha`: of the rules file given, absent when none was; `short`: what makes the run less than the registered one (`shortOf`); `port`: why the port check does not hold (`portProblem`); `dryPass`: why there is no sound dry pass of this code (`dryProblem`). Asked before a deck is loaded: the decks are compared once, whole, and never in part to look first. A dry run takes no rules, for it measures nothing. */
export function refusal(dry: boolean, sha: string | undefined, short: readonly string[], port: string | undefined, dryPass: string | undefined, frozen: string = RULES_SHA): string | undefined {
  if (dry) return sha === undefined ? undefined : "--dry measures nothing and takes no --prereg";
  if (sha === undefined) return "no --prereg <the frozen rules>, and without them only --dry may be run";
  if (sha !== frozen) return `the rules given have sha256 ${sha}, the frozen ones ${frozen}`;
  if (short.length > 0) return `the decks are compared only in the registered run (${REGISTERED.decks} decks, ${REGISTERED.trials} games): ${short.join(", ")}`;
  if (port !== undefined) return `R6 does not hold: ${port}`;
  return dryPass === undefined ? undefined : `there is no sound dry pass: ${dryPass}`;
}
/** Why the `--json` of a dry run is not the PASS the measured run is made after, or undefined: of this commit, this code and this DERIVE, every deck, all games, and every gate of a full run there and passed. */
export function dryProblem(text: string | undefined, now: { commit: string; code: string; derive: number }): string | undefined {
  if (text === undefined) return "no --dry-pass <the --json of --mode amounts --dry on this commit>";
  const none = "the file is not the result of a dry run of this mode";
  let d: { dry?: unknown; commit?: unknown; code?: unknown; derive?: unknown; trials?: unknown; gates?: unknown; decks?: unknown } | null;
  try { d = JSON.parse(text) as typeof d; } catch { return none; }
  if (d === null || typeof d !== "object" || d.dry !== true || typeof d.commit !== "string" || typeof d.code !== "string" || !Array.isArray(d.gates) || d.gates.length === 0 || !Array.isArray(d.decks)) return none;
  if (!/^[0-9a-f]{7,40}$/.test(d.commit) || !now.commit.startsWith(d.commit)) return `it is of commit ${d.commit}, and this is ${now.commit}`;
  if (d.code !== now.code) return `it ran other code (sha256 ${d.code}, here ${now.code})`;
  if (d.derive !== now.derive) return `it was made at DERIVE ${String(d.derive)}, and this is ${now.derive}`;
  const ids = new Set((d.decks as { deck: string }[]).map((x) => x.deck));
  if (d.decks.length !== REGISTERED.decks || ids.size !== REGISTERED.decks) return `it is of ${ids.size} decks, and not of the ${REGISTERED.decks}`;
  if (d.trials !== REGISTERED.trials) return `it is of ${String(d.trials)} games an arm, and not of ${REGISTERED.trials}`;
  const gates = d.gates as Gate[], failed = gates.filter((g) => g.pass !== true), missing = soundness([], true).filter((g) => !gates.some((h) => h.rule === g.rule));
  if (failed.length > 0) return `it failed: ${failed.map((g) => g.rule).join("; ")}`;
  return missing.length === 0 ? undefined : `it was not asked: ${missing.map((g) => g.rule).join("; ")}`;
}
/** What makes a run less than the registered one. */
export function shortOf(r: { realDecks: number; trials: number; only: readonly string[]; skip: readonly string[]; dirty: boolean }): string[] {
  return [r.only.length > 0 && `--only ${r.only.join(",")}`, r.skip.length > 0 && `--skip ${r.skip.join(",")}`, r.trials !== REGISTERED.trials && `--trials ${r.trials}`, r.dirty && "a dirty tree", r.realDecks !== REGISTERED.decks && `${r.realDecks} real decks`].filter((x) => x !== false);
}
/** R6: WHY THE LOG OF `sim-engine-port.ts --against <bank>` IS NOT THE PORT CHECK THE RULES ASK FOR, or undefined. It has to be the whole run (every deck-arm, `REGISTERED.trials` games), against the bank of `PORT_MAIN`, by the engine that plays now (the sha256 of legacy.ts, the commit, no dirty tree) at this DERIVE version, and to say SAME.
 *  CEILING: it is the log that is read, not the bank and the digests again, so a log written by hand would pass; the check takes twenty minutes to make again and has its own tool. */
export function portProblem(log: string | undefined, now: { commit: string; legacy: string; derive: number }, main: string = PORT_MAIN): string | undefined {
  if (log === undefined) return "no --port <the log of sim-engine-port.ts --against the bank of main>";
  const head = /^sim-engine-port: DERIVE_VERSION (\d+); commit ([0-9a-f]+)$/m.exec(log), code = /^code: git (\S+); sim\/engine\/legacy\.ts sha256 ([0-9a-f]{64})$/m.exec(log), size = /^port: \d+ decks resolved \((\d+) OWN, (\d+) PRE\b[^)]*\); trials (\d+); workers \d+(.*)$/m.exec(log), arms = /^deck-arms same \(product and fork\): (\d+); differing: (\d+); in the bank but not run: (\d+); bank commit ([0-9a-f]+)$/m.exec(log);
  if (head === null || code === null || size === null || arms === null) return "the log is not a finished run of sim-engine-port.ts --against";
  if (arms[4] !== main) return `the bank is of ${arms[4]}, not of main at ${main}`;
  if (Number(head[1]) !== now.derive) return `it was made at DERIVE ${head[1]}, and this is ${now.derive}`;
  if (code[1]!.endsWith("-dirty")) return "it was made on a dirty tree";
  if (!now.commit.startsWith(head[2]!)) return `it was made at ${head[2]}, and this is ${now.commit}`;
  if (code[2] !== now.legacy) return `it ran another legacy.ts (sha256 ${code[2]}, here ${now.legacy})`;
  if (Number(size[1]) + Number(size[2]) !== REGISTERED.decks || Number(size[3]) !== REGISTERED.trials || size[4]!.trim() !== "") return `it is not the full run (${size[0]})`;
  if (Number(arms[1]) < 2 * REGISTERED.decks || arms[2] !== "0" || arms[3] !== "0") return `${arms[1]} deck-arms are the same, ${arms[2]} differ, ${arms[3]} were not run`;
  return /; PORT: SAME$/m.test(log) ? undefined : "it does not say PORT: SAME";
}

// --- the touched cards
export const KINDS = ["who", "lands", "opponents", "hand", "wheel", "greatest", "X", "search"] as const;
export type Kind = (typeof KINDS)[number];
/** What each kind is, for the report. */
export const KIND_SAYS: Readonly<Record<Kind, string>> = {
  who: "each player or target player does it, a fixed number", lands: "a search for a fixed number of lands", opponents: "a number of opponents", hand: "a number of the hand, or of what was drawn or thrown away", wheel: "throws the hand away and draws",
  greatest: "a number of the board: a power, a mana value, Islands", X: "the X its spell was cast for", search: "a search for three lands or more, whose fault in a thin library the option repairs",
};
export interface TouchedClause { clause: number; kinds: Kind[]; why: string; /** It draws; it searches for lands. */ draws: boolean; finds: boolean; /** Held until it moves three (`least`). */ held: boolean }
export interface Touched { name: string; kinds: Kind[]; clauses: TouchedClause[] }
const BOARD_COUNT = /^(?:greatest-|target-power$|own-power$|islands$|commander-mana-value$)/, HAND_COUNT: ReadonlySet<string> = new Set(["hand", "discarded", "drawn", "most-discarded"]);
/** Is it a search for three lands or more, all of them one number? Only a search for lands may ask for more than one card (`clause-exec.ts`). */
const threeLands = (c: ClauseReading): boolean => c.steps.some((s) => s.op === "search" && s.amount !== undefined && "fixed" in s.amount && s.amount.fixed >= 3);
/** The kinds of a clause that runs with the option on, by what the engine says it moves. A wheel counts the hand by what it is, so that is no kind of its own there. `own`: its number is the creature's own power, which the engine reads off the card before the game, so its steps name no count. */
export function kindsOf(c: ClauseReading, own = false): Kind[] {
  const out = new Set<Kind>(), wheel = c.wheel === true, count = c.counts;
  if (wheel) out.add("wheel");
  if (c.x !== undefined) out.add("X");
  if (count.includes("opponents")) out.add("opponents");
  if (!wheel && count.some((n) => HAND_COUNT.has(n))) out.add("hand");
  if (count.some((n) => BOARD_COUNT.test(n)) || own) out.add("greatest");
  if (out.size === 0) out.add(c.steps.some((s) => s.op === "search") ? "lands" : "who");
  if (threeLands(c)) out.add("search");
  return KINDS.filter((k) => out.has(k));
}
/** THE TOUCHED CARDS OF A DECK: every card with a clause that runs in one arm alone or is not the same clause in the two, and every card with a search for three lands or more.
 *  `blind` (tests): one kind is not read. `outside`: the cards the engine reads differently in the two arms and none of this names, which should be none. */
export function touchedOf(off: readonly CardReading[], on: readonly CardReading[], blind?: Kind, own: (card: string, clause: number) => boolean = () => false): { touched: Map<string, Touched>; outside: string[] } {
  const touched = new Map<string, Touched>(), outside = new Set<string>(), id = (r: CardReading): string => `${r.commander ? 1 : 0}${r.name}`, ON = new Map(on.map((r) => [id(r), r]));
  if (ON.size !== off.length) throw new Error("amounts: the two arms do not read the same cards");
  for (const o of off) {
    const n = ON.get(id(o));
    if (n === undefined) throw new Error(`amounts: ${o.name} is read in one arm and not in the other`);
    const key = (c: ClauseReading): string => `${c.clause} ${c.kind}`, was = new Map(o.clauses.map((c) => [key(c), c])), now = new Map(n.clauses.map((c) => [key(c), c]));
    const clauses = [...new Set([...was.keys(), ...now.keys()])].flatMap((k): TouchedClause[] => {
      const a = was.get(k), b = now.get(k), c = (b ?? a)!, same = a !== undefined && b !== undefined && JSON.stringify(a) === JSON.stringify(b), all = same ? (threeLands(c) ? ["search" as const] : []) : kindsOf(c, own(o.name, c.clause)), kinds = all.filter((x) => x !== blind);
      return kinds.length === 0 ? [] : [{ clause: c.clause, kinds, why: same ? "runs in both arms, and what its search finds is repaired" : a === undefined ? "runs only with the option on" : b === undefined ? "runs only with the option off" : "runs in both arms, and is not the same clause", draws: c.steps.some((s) => s.op === "draw"), finds: c.steps.some((s) => s.op === "search"), held: c.least === true }];
    });
    if (clauses.length > 0) { const t = touched.get(o.name), cs = t === undefined ? clauses : [...t.clauses, ...clauses.filter((c) => !t.clauses.some((x) => x.clause === c.clause))]; touched.set(o.name, { name: o.name, kinds: KINDS.filter((k) => cs.some((c) => c.kinds.includes(k))), clauses: cs }); }
    else if (JSON.stringify(o) !== JSON.stringify(n)) outside.add(o.name);
  }
  return { touched, outside: [...outside].filter((x) => !touched.has(x)).sort() };
}

// --- what a run is held to
/** THE FAULTS, each its own check, all of them 0 in a sound run (R1 and R3; `product` and `casts` hold this instrument itself). */
export const FAULTS = {
  number: "a number moved that is not the one counted again from the board, the hand or the seats",
  x: "an X paid that is not the X moved",
  skipped: "a part of a clause skipped",
  wheel: "a wheel outside the owner's rule",
  under: "a held draw or an X spell cast for less than three",
  share: "two found lands that should share a type and do not",
  more: "more lands found than printed",
  planned: "a payment that takes a planned spell's mana",
  left: "a spell in hand that could be paid for, left for a cause the rules do not name",
  bound: "a bound reached",
  check: "a check of the engine that threw",
  outside: "a card read differently that is not named",
  same: "a deck without a touched card that is not the same, byte for byte",
  product: "a run that is not the product's",
  casts: "a cast counted twice, or not at all",
} as const;
export type Fault = keyof typeof FAULTS;
export type Broken = Record<Fault, { n: number; first: string[] }>;
export const noFaults = (): Broken => Object.fromEntries(Object.keys(FAULTS).map((k) => [k, { n: 0, first: [] }])) as unknown as Broken;
export function broke(b: Broken, k: Fault, what: string): void { b[k].n++; if (b[k].first.length < 5) b[k].first.push(what); }

/** HOW OFTEN EACH CHECK WAS ASKED, by what it asked: a check that never ran looks like one that found nothing. The first group is this instrument's (the ON arm), the second the engine's own (both arms). `may`: one that may be 0 in a whole run, for nothing asks it there. */
export const ASKS = {
  "fixed number": "number", "opponents": "number", "cards in hand": "number", "cards thrown away": "number", "cards drawn": "number", "the most thrown away": "number", "greatest power": "number", "greatest power, no Human": "number", "power of a target": "number", "its own power": "number", "greatest mana value": "number", "greatest mana value, artifact": "number", "greatest mana value, historic": "number", "Islands": "number", "mana value of a commander": "number", "the hand told by the events, at the end step": "number",
  "X read off the mana paid": "x", "X against what moved": "x", "X with the library run out as it waited (may)": "x",
  "clause run whole": "skipped", "clause against derive's steps": "skipped", "search against the lands there": "skipped",
  "wheel for a punisher": "wheel", "wheel for a bad hand": "wheel", "cards of a bad hand": "wheel",
  "held draw is three or more": "under", "X is three or more": "under",
  "lands that share a type": "share", "lands against the printed number": "more",
  "play that waited": "planned", "other card at such a play": "planned", "engine: payment for a trigger, and the plan still paid (extraCheck)": "planned", "castable and left (may)": "left",
  "game with its casts counted twice over": "casts",
  "engine: payment made whole (extraCheck)": "check", "engine: board counted from scratch (boardCheck)": "check", "engine: zones counted (zoneCheck)": "check", "engine: mana held up (heldUpCheck)": "check", "engine: clause told in advance (countCheck)": "check", "engine: counted clause (countCheck)": "check", "engine: hand counted from the other zones (countCheck)": "check", "engine: X spell (countCheck)": "check", "engine: card a wheel throws away (countCheck)": "check", "engine: later draws of the turn (countCheck)": "check",
} as const satisfies Record<string, Fault>;
export type Ask = keyof typeof ASKS;
export type Asked = Record<Ask, number>;
/** WHAT IS COUNTED AND LISTED, every one of them, and is no failure. `CAUSES` are of any card or ability that waited for the turn's other plays: the engine chooses its spells once a turn. All are of both arms but `few`, which only the option can bring about. */
export const ALLOWED = {
  floor: "a number under the one counted again, of a count the engine declares a floor (`COUNTS`)",
  unread: "a land its reader declares unread and leaves in the library (`filter: anyOf`, land-search.ts)",
  drawn: "a spell left that could be paid for: drawn after the turn's choice",
  cost: "a spell left that could be paid for: its other cost was not ready at the choice",
  order: "a spell left that could be paid for: only another order of the payments pays it beside the chosen ones (#2090)",
  mana: "a spell left that could be paid for: the turn made more mana after the choice",
  reserve: "a spell left that could be paid for: the held instant its mana was kept for has left the hand",
  cheaper: "a spell left that could be paid for: a cheaper held instant was drawn, and less mana is kept",
  few: "a spell left that could be paid for: a draw held for moving too few cards came to move three later in the turn",
  board: "a play and arm played again with `boardCheck` alone off, for that check throws there without `memoCheck` (#2090; measured run only)",
  memo: "an arm that `memoCheck` plays otherwise than the product (#2090)",
} as const;
/** The six permanents of which a count may be under ours (R3), by the whole name of the card, and no other: the engine's `COUNTS` says why. */
export const FLOOR_CARDS: readonly string[] = ["Eirdu, Carrier of Dawn // Isilu, Carrier of Twilight", "Purphoros, God of the Forge", "The Night of the Doctor", "Krosan Cloudscraper", "Summon: Kujata", "Xenagos, God of Revels"];
/** The two cards of which a part may be left unread (R3), by name: they find basic lands alone, not Gates or Deserts. */
export const UNREAD_CARDS: readonly string[] = ["Circuitous Route", "Map the Frontier"];
/** The one card that draws as many cards as the hand holds and then discards as many, and so waits as a wheel does. */
export const LOOT_CARD = "Ancient Excavation";
/** WHAT THE PILOT'S OWN RULES KEEP BACK though it could be paid for, as an ability or a card that waited is paid for: counted by reason and by arm, and no failure where the card's words bear the reason out (`leftInHand`). `late`: not a card kept, but an ability used or an X spell cast at the end step before our turn, when the turn's spells are over. */
export const KEPT = { held: "a held answer", x: "an X spell", wheel: "a wheel", "too few": "a draw of too few cards", loot: "a spell that draws as many cards as the hand holds and then discards as many (Ancient Excavation)", ritual: "a ritual", cost: "a spell with another cost", late: "anything cast or used at the end step before our turn" } as const;
export type KeptWhy = keyof typeof KEPT;
/** Too many to write each: the number, and the first of a deck. */
export type Kept = Record<KeptWhy, Record<"off" | "on", { n: number; first: string[] }>>;
export const noKept = (): Kept => Object.fromEntries(Object.keys(KEPT).map((k) => [k, { off: { n: 0, first: [] }, on: { n: 0, first: [] } }])) as unknown as Kept;
export function keep(k: Kept, why: KeptWhy, arm: "off" | "on", what: string): void { const x = k[why][arm]; x.n++; if (x.first.length < 2) x.first.push(what); }
export type Allowed = Record<keyof typeof ALLOWED, string[]>;
export const noAllowed = (): Allowed => ({ floor: [], unread: [], drawn: [], cost: [], order: [], mana: [], reserve: [], cheaper: [], few: [], board: [], memo: [] });
export const noAsked = (): Asked => Object.fromEntries(Object.keys(ASKS).map((k) => [k, 0])) as Asked;

/** What one clause of a touched card did in the ON arm: how often it ran. */
export interface Did { card: string; clause: number; kinds: Kind[]; runs: number }

// --- the figures
export const MEASURES = ["cards seen by T8", "cards seen by T10", "spells cast by T10", "lands on the battlefield at T8", "lands on the battlefield at T10", "mana spent by T10", "turns with nothing to do", "hand at T8", "hand at T10", "life at T10", "mulligans"] as const;
export type Measure = (typeof MEASURES)[number];
/** The paired sums of one figure over some games: n, OFF, ON, the differences ON - OFF and their squares. */
export interface Sums { n: number; old: number; now: number; d: number; d2: number }
export const noSums = (): Sums => ({ n: 0, old: 0, now: 0, d: 0, d2: 0 });
export function addTo(s: Sums, old: number, now: number): void { const d = now - old; s.n++; s.old += old; s.now += now; s.d += d; s.d2 += d * d; }
export interface Change { /** Those that have a game. */ decks: number; n: number; old: number; now: number; mean: number; se: number; clustered: number }
/** The change over the games of every deck: the plain standard error (each game its own draw, as `pairedStats`) and the one that takes the games of a deck together (a ratio estimate over decks), which the games of one deck, sharing its cards, ask for. */
export function changeOf(decks: readonly Sums[]): Change {
  let n = 0, old = 0, now = 0, d = 0, d2 = 0;
  for (const s of decks) { n += s.n; old += s.old; now += s.now; d += s.d; d2 += s.d2; }
  const mean = n === 0 ? 0 : d / n, held = decks.filter((s) => s.n > 0);
  let q = 0;
  for (const s of held) q += (s.d - mean * s.n) ** 2;
  return { decks: held.length, n, old: n === 0 ? 0 : old / n, now: n === 0 ? 0 : now / n, mean, se: n < 2 ? 0 : Math.sqrt(Math.max(0, d2 - n * mean * mean) / (n - 1) / n), clustered: held.length < 2 ? 0 : Math.sqrt((q * held.length) / (held.length - 1)) / n };
}
/** The games a figure is taken over: all; those that moved; those that moved with a touched card of a kind seen at or before the first difference; and those with no other kind seen. */
export const GROUPS = ["pooled", "moved", ...KINDS.flatMap((k) => [`${k}` as const, `${k}, alone` as const])] as const;
export type Group = (typeof GROUPS)[number];
export type Figures = Partial<Record<Group, Record<Measure, Sums>>>;
export function addGame(f: Figures, g: Group, old: Record<Measure, number>, now: Record<Measure, number>): void {
  const row = (f[g] ??= Object.fromEntries(MEASURES.map((m) => [m, noSums()])) as Record<Measure, Sums>);
  for (const m of MEASURES) addTo(row[m], old[m], now[m]);
}

export const PLAY = ["greedy", "hold-up"] as const;
export type Play = (typeof PLAY)[number];
/** WHAT EXPLAINS A MOVED GAME (R2), the first that holds: at or before its first difference a touched clause triggered or was used; a touched card was cast or entered; one was in a hand of seven, drawn or found into the hand or onto the battlefield; a tutor put one on top of the library; one was in the command zone (true of every game of its deck, so nothing can fail there); or the arms part first at a tutor's choice whose pool holds a touched card that moves it. */
export const REASONS = ["it acted", "it was in play", "it was in hand", "a tutor put it on top of the library", "it was in the command zone", "a tutor's choice"] as const;
export type Reason = (typeof REASONS)[number];
export const noReasons = (): Record<Reason, number> => Object.fromEntries(REASONS.map((r) => [r, 0])) as Record<Reason, number>;
export interface Unexplained { deck: string; play: Play; seed: number; trial: number; turn: number; off: string; on: string }
/** One deck, greedy or hold-up, ON against OFF. `moved` and `reasons` are for the attribution; a dry run writes neither count. */
export interface AmountsRow { deck: string; play: Play; games: number; moved: number; counterOnly: number; reasons: Record<Reason, number>; unexplained: number; firstUnexplained: Unexplained[]; identical: boolean; /** Absent in a dry run: it is not worked out. */ figures?: Figures }
export interface AmountsDeck { deck: string; seed: number; touched: Touched[]; commanders: string[]; rows: AmountsRow[]; did: (Did & { play: Play })[]; faults: Broken; asked: Asked; allowed: Allowed; kept: Kept; ms: number }

// --- the verdict
export interface Gate { rule: string; pass: boolean; detail: string }
const sg = (x: number, k = 4): string => (x >= 0 ? "+" : "") + x.toFixed(k);
const say = (c: Change): string => `${sg(c.mean)} (se ${c.se.toFixed(4)}, by deck ${c.clustered.toFixed(4)}, ${c.n} games)`;
/** The standard error that decides a fall is the smaller of the two, so one is caught sooner, and the one that decides a rise the larger; with games of fewer than two decks there is only the plain one. */
export const fell = (c: Change): boolean => -c.mean > 2 * (c.decks < 2 ? c.se : Math.min(c.se, c.clustered));
export const rose = (c: Change): boolean => c.mean > 2 * (c.decks < 2 ? c.se : Math.max(c.se, c.clustered));
export const overDecks = (decks: readonly AmountsDeck[], p: Play, g: Group, m: Measure): Change => changeOf(decks.flatMap((d) => d.rows.filter((r) => r.play === p).map((r) => r.figures?.[g]?.[m] ?? noSums())));
const RULE_OF: Readonly<Record<Fault, string>> = { number: "R3", x: "R3", skipped: "R3", wheel: "R3", under: "R3", share: "R3", more: "R3", planned: "R3", left: "R3", bound: "R3", check: "R3", outside: "R3", same: "R1", product: "the instrument", casts: "the instrument" };
export const askedOver = (decks: readonly AmountsDeck[]): Asked => { const a = noAsked(); for (const d of decks) for (const k of Object.keys(a) as Ask[]) a[k] += d.asked[k]; return a; };
/** R1 to R3, which a dry run asks too. `full`: every deck of the registered run was played, so every kind must be found in some deck and every check asked at least once. */
export function soundness(decks: readonly AmountsDeck[], full: boolean): Gate[] {
  const asked = askedOver(decks), gates = (Object.keys(FAULTS) as Fault[]).map((k): Gate => {
    const n = decks.reduce((x, d) => x + d.faults[k].n, 0), by = (Object.keys(ASKS) as Ask[]).filter((a) => ASKS[a] === k);
    return { rule: `${RULE_OF[k]} none: ${FAULTS[k]}`, pass: n === 0, detail: `${n}${by.length === 0 ? "" : ` (asked: ${by.map((a) => `${a} ${asked[a]}`).join("; ")})`}${n === 0 ? "" : `: ${decks.flatMap((d) => d.faults[k].first.map((x) => `${d.deck} ${x}`)).slice(0, 10).join("; ")}`}` };
  });
  const un = decks.flatMap((d) => d.rows).reduce((n, r) => n + r.unexplained, 0), missing = decks.filter((d) => d.faults.check.n + d.faults.bound.n === 0 && d.rows.length !== PLAY.length).map((d) => d.deck);
  gates.push({ rule: "R2 every moved game is explained", pass: un === 0 && missing.length === 0, detail: `${un} unexplained${missing.length === 0 ? "" : `; no games of ${missing.join(", ")}`}` });
  if (full) {
    const none = KINDS.filter((k) => !decks.some((d) => d.touched.some((t) => t.kinds.includes(k)))), never = (Object.keys(ASKS) as Ask[]).filter((a) => asked[a] === 0 && !a.endsWith("(may)"));
    gates.push({ rule: "R3 every kind is in some deck", pass: none.length === 0, detail: none.length === 0 ? "yes" : `NO CARD READ as ${none.join(", ")}` });
    gates.push({ rule: "R3 every check was asked", pass: never.length === 0, detail: never.length === 0 ? "yes" : `NEVER ASKED: ${never.join(", ")}` });
  }
  return gates;
}
const some = (d: AmountsDeck, f: (c: TouchedClause) => boolean): boolean => d.touched.some((t) => t.clauses.some(f));
/** R4: a deck with a touched card that draws. */
export const drawDeck = (d: AmountsDeck): boolean => some(d, (c) => c.draws);
/** R5a: a deck with an X card, a wheel or a draw held until it moves three. */
export const heldDeck = (d: AmountsDeck): boolean => some(d, (c) => c.kinds.includes("X") || c.kinds.includes("wheel") || (c.held && c.draws));
/** R5c: every touched card of the deck is a land one: all its touched clauses search for lands and none draws. */
export const landDeck = (d: AmountsDeck): boolean => d.touched.length > 0 && !some(d, (c) => !c.finds || c.draws);
/** THE RULES THAT ASK A FIGURE (R4 to R5c), each in both plays; R1 to R3 are `soundness`. A rule with no game to ask it of fails: it was not kept, it was not asked. */
export function rulesGates(decks: readonly AmountsDeck[]): Gate[] {
  const ask = (rule: string, of: (p: Play) => Change[], holds: (c: Change[]) => boolean): Gate => { const c = PLAY.map((p) => ({ p, c: of(p) })); return { rule, pass: c.every((x) => x.c[0]!.n > 0 && holds(x.c)), detail: c.map((x) => `${x.p} ${x.c[0]!.n === 0 ? "NO GAME TO ASK IT OF" : x.c.map(say).join(", cards seen ")}`).join("; ") }; };
  const draw = decks.filter(drawDeck), held = decks.filter(heldDeck), land = decks.filter(landDeck);
  return [
    ask(`R4 cards seen by T8, within the moved games of the ${draw.length} decks with a touched draw card: not down by more than 2 standard errors`, (p) => [overDecks(draw, p, "moved", "cards seen by T8")], ([c]) => !fell(c!)),
    ask(`R5a spells cast by T10, over all games of the ${held.length} decks with an X card, a wheel or a held draw: not down by more than 2 standard errors`, (p) => [overDecks(held, p, "pooled", "spells cast by T10")], ([c]) => !fell(c!)),
    ask("R5b hand at T8, within the moved games: a fall of more than 2 standard errors only with cards seen by T8 up by more than 2", (p) => [overDecks(decks, p, "moved", "hand at T8"), overDecks(decks, p, "moved", "cards seen by T8")], ([h, c]) => !fell(h!) || rose(c!)),
    ask(`R5c lands on the battlefield at T8, over all games of the ${land.length} decks whose touched cards are all land ones: not down by more than 2 standard errors`, (p) => [overDecks(land, p, "pooled", "lands on the battlefield at T8")], ([c]) => !fell(c!)),
  ];
}
/** THE SIZE STATED BEFORE ANY FIGURE, over all games of all decks. Outside of it is explained by kind and by deck, and fails nothing. The rules name no turn for the lands, so both are printed. */
export const EXPECTED: readonly { measure: Measure; from: number; to: number }[] = [{ measure: "cards seen by T10", from: 0.28, to: 0.4 }, { measure: "lands on the battlefield at T8", from: 0.04, to: 0.07 }, { measure: "lands on the battlefield at T10", from: 0.04, to: 0.07 }];
export const expectedLines = (decks: readonly AmountsDeck[]): string[] => EXPECTED.flatMap(({ measure, from, to }) => PLAY.map((p) => { const c = overDecks(decks, p, "pooled", measure); return `- ${p}, ${measure}: ${sg(c.mean)}, ${c.mean < from || c.mean > to ? "OUTSIDE" : "inside"} the stated ${sg(from, 2)} to ${sg(to, 2)}`; }));
export const MOST = 10;
/** The decks that move a figure most each way, by the mean change over all their games. */
export function mostMoved(decks: readonly AmountsDeck[], play: Play, m: Measure): Record<"up" | "down", { deck: string; change: Change }[]> {
  const all = decks.map((d) => ({ deck: d.deck, change: overDecks([d], play, "pooled", m) })).sort((a, b) => b.change.mean - a.change.mean || (a.deck < b.deck ? -1 : 1));
  return { up: all.filter((x) => x.change.mean > 0).slice(0, MOST), down: all.filter((x) => x.change.mean < 0).reverse().slice(0, MOST) };
}
/** WORKING DRAW AND RAMP CARDS PER DECK that the option adds, by the copies in the deck: the cards with a clause that draws, or finds lands, only with the option on. A card that did the same job before by another clause is counted too, so it is no more than the difference `working-cards.ts --counted` prints. */
export function addedJobs(decks: readonly AmountsDeck[]): { draw: number; lands: number } {
  const per = (f: (c: TouchedClause) => boolean): number => decks.reduce((n, d) => n + d.touched.filter((t) => t.clauses.some((c) => c.why === "runs only with the option on" && f(c))).length, 0) / Math.max(1, decks.length);
  return { draw: per((c) => c.draws), lands: per((c) => c.finds) };
}

// --- what is written
/** The touched cards over every deck: the card, its kinds, its reasons (they may differ by deck) and the decks it is in. */
export function touchedList(decks: readonly AmountsDeck[]): { name: string; kinds: Kind[]; why: string[]; decks: number }[] {
  const out = new Map<string, { name: string; kinds: Kind[]; why: string[]; decks: number }>();
  for (const d of decks) for (const t of d.touched) {
    const x = out.get(t.name) ?? { name: t.name, kinds: [], why: [], decks: 0 };
    x.decks++;
    x.kinds = KINDS.filter((k) => x.kinds.includes(k) || t.kinds.includes(k));
    for (const c of t.clauses) { const w = `clause ${c.clause} (${c.kinds.join(", ")}) ${c.why}`; if (!x.why.includes(w)) x.why.push(w); }
    out.set(t.name, x);
  }
  return [...out.values()].sort((a, b) => b.decks - a.decks || (a.name < b.name ? -1 : 1));
}
export function kindTable(decks: readonly AmountsDeck[]): { kind: Kind; cards: number; slots: number; decks: number; runs: number }[] {
  const list = touchedList(decks);
  return KINDS.map((kind) => { const t = list.filter((x) => x.kinds.includes(kind)); return { kind, cards: t.length, slots: t.reduce((n, x) => n + x.decks, 0), decks: decks.filter((x) => x.touched.some((y) => y.kinds.includes(kind))).length, runs: decks.reduce((n, d) => n + d.did.reduce((m, x) => m + (x.kinds.includes(kind) ? x.runs : 0), 0), 0) }; });
}
const heads = (xs: readonly string[]): string[] => [`| ${xs.join(" | ")} |`, `|${"---|".repeat(xs.length)}`];
/** With fewer moved games than this no share is written. */
export const SHARES_MOVED = 200;
/** HOW THE MOVED GAMES ARE EXPLAINED, as whole percents of the explained ones. How many games moved is a measure, and must not be got back from these: exact shares of one count give the count, and so does a share of all moved games beside an exact number of unexplained ones.
 *  Rounded, a share allows a hundredth of the count, so above 200 moved games nearly every count from there on gives the same percents (tested); below it few do.
 *  ONLY THE REGISTERED RUN writes them (`registered`: every deck, none picked or skipped, and exactly its games): in any other, decks without a touched card or more games could be added until the shares appear, which would count the moved games of the rest. */
export function attribution(decks: readonly AmountsDeck[], registered: boolean): { play: Play; /** In percent. Absent but in the registered run. */ shares?: Record<Reason, number>; unexplained: number }[] {
  return PLAY.map((play) => {
    const rows = decks.flatMap((d) => d.rows.filter((r) => r.play === play)), sum = (f: (r: AmountsRow) => number): number => rows.reduce((n, r) => n + f(r), 0), told = REASONS.map((x) => sum((r) => r.reasons[x])), all = told.reduce((a, b) => a + b, 0);
    return { play, ...(!registered || all < SHARES_MOVED ? {} : { shares: Object.fromEntries(REASONS.map((x, i) => [x, Math.round((100 * told[i]!) / all)])) as Record<Reason, number> }), unexplained: sum((r) => r.unexplained) };
  });
}
/** Everything that may be written without the rules. No figure, and no count of moved games. */
/** Why a spell was left that could be paid for, as the rules name it. */
export const CAUSES = ["drawn", "cost", "order", "mana", "reserve", "cheaper", "few"] as const satisfies readonly (keyof Allowed)[];
const isCause = (k: string): boolean => (CAUSES as readonly string[]).includes(k), ofArm = (l: readonly string[], arm: "off" | "on", at: number): string[] => l.filter((x) => x.split(" ")[at] === arm);
/** What R3 lets pass, all of it, by what it is. */
export const allowedOver = (decks: readonly AmountsDeck[]): Allowed => { const a = noAllowed(); for (const d of decks) for (const k of Object.keys(a) as (keyof Allowed)[]) for (const x of d.allowed[k]) a[k].push(`${d.deck} ${x}`); return a; };
/** A measured run is played without `memoCheck`, so it can not say which arms that check plays otherwise. */
const MEMO_ELSEWHERE = "The arms that `memoCheck` plays otherwise than the product (#2090) are in the dry report: this run is played without that check, and can not tell them.";
export function dryData(decks: readonly AmountsDeck[], full: boolean, registered: boolean, dry = true): { gates: Gate[]; asked: Asked; allowed: Omit<Allowed, "memo"> & { memo: string[] | string }; kept: { deck: string; kept: Kept }[]; kinds: ReturnType<typeof kindTable>; touched: ReturnType<typeof touchedList>; attribution: ReturnType<typeof attribution>; commanders: { deck: string; cards: string[] }[]; unexplained: Unexplained[]; decks: { deck: string; seed: number; touched: Touched[]; ms: number }[] } {
  return { gates: soundness(decks, full), asked: askedOver(decks), allowed: { ...allowedOver(decks), ...(dry ? {} : { memo: MEMO_ELSEWHERE }) }, kept: decks.map((d) => ({ deck: d.deck, kept: d.kept })), kinds: kindTable(decks), touched: touchedList(decks), attribution: attribution(decks, registered), commanders: decks.filter((d) => d.commanders.length > 0).map((d) => ({ deck: d.deck, cards: d.commanders })), unexplained: decks.flatMap((d) => d.rows.flatMap((r) => r.firstUnexplained)), decks: decks.map(({ deck, seed, touched, ms }) => ({ deck, seed, touched, ms })) };
}
/** What the rules file asks to be said beside every result. */
export const NOT_COVERED = "NOT COVERED. Counts are checked against the engine's board, which has no tokens and printed power only. Windfall rests on an assumed opponents' hand. What opponents gain when each player draws is in no figure. After a wheel, or while one only waits, the turn's plays are made again; what that adds is credited to the wheel.";
export function dryMarkdown(decks: readonly AmountsDeck[], full: boolean, registered: boolean, dry = true): string[] {
  const d = dryData(decks, full, registered, dry), WHY = Object.keys(KEPT) as KeptWhy[], ARMS = ["off", "on"] as const, all = allowedOver(decks);
  return ["## R1, R2 and R3", "", ...d.gates.map((g) => `- ${g.pass ? "PASS" : "FAIL"} ${g.rule}: ${g.detail}`), "",
    NOT_COVERED, "",
    "## Counted and listed, no failure", "", ...(Object.keys(ALLOWED) as (keyof Allowed)[]).filter((k) => !isCause(k)).flatMap((k) => k === "memo" && !dry ? [MEMO_ELSEWHERE, ""] : [`${all[k].length}: ${ALLOWED[k]}`, "", ...all[k].map((x) => `- ${x}`), ...(all[k].length === 0 ? [] : [""])]),
    "A spell left in hand that could be paid for, by cause: cases, and decks in brackets.", "", ...heads(["cause", "what it is", "option off", "option on"]), ...CAUSES.map((k) => `| ${k} | ${ALLOWED[k]} | ${(["off", "on"] as const).map((arm) => `${ofArm(all[k], arm, 2).length} (${decks.filter((x) => ofArm(x.allowed[k], arm, 1).length > 0).length})`).join(" | ")} |`), "",
    "Examples (every case is in the JSON):", "", ...CAUSES.flatMap((k) => (["off", "on"] as const).flatMap((arm) => ofArm(all[k], arm, 2).slice(0, 3).map((x) => `- ${k}: ${x}`))), "",
    "By deck, option off and on:", "", ...heads(["deck", ...CAUSES.flatMap((k) => [`${k}, off`, `${k}, on`])]), ...decks.flatMap((x) => { const n = CAUSES.flatMap((k) => (["off", "on"] as const).map((arm) => ofArm(x.allowed[k], arm, 1).length)); return n.some((v) => v > 0) ? [`| ${x.deck} | ${n.join(" | ")} |`] : []; }), "",
    "Kept back by the pilot's own rules though it could be paid for, by reason: cases, and decks in brackets.", "", ...heads(["reason", "what it is", "option off", "option on"]), ...WHY.map((k) => `| ${k} | ${KEPT[k]} | ${ARMS.map((arm) => `${decks.reduce((n, x) => n + x.kept[k][arm].n, 0)} (${decks.filter((x) => x.kept[k][arm].n > 0).length})`).join(" | ")} |`), "",
    "Examples:", "", ...WHY.flatMap((k) => ARMS.flatMap((arm) => decks.flatMap((x) => x.kept[k][arm].first.slice(0, 1).map((y) => `- ${k}: ${x.deck} ${y}`)).slice(0, 3))), "",
    "By deck, option off and on:", "", ...heads(["deck", ...WHY.flatMap((k) => [`${k}, off`, `${k}, on`])]), ...decks.flatMap((x) => { const n = WHY.flatMap((k) => ARMS.map((arm) => x.kept[k][arm].n)); return n.some((v) => v > 0) ? [`| ${x.deck} | ${n.join(" | ")} |`] : []; }), "",
    registered ? `The explained games by the first thing that explains them, in whole percents (none with fewer than ${SHARES_MOVED} to round):` : `No shares: they are written only for the registered run (${REGISTERED.decks} decks, no --only or --skip, ${REGISTERED.trials} games an arm).`, "", ...heads(["play", ...REASONS, "unexplained games"]), ...d.attribution.map((a) => `| ${a.play} | ${REASONS.map((r) => (a.shares === undefined ? "-" : `${a.shares[r]}%`)).join(" | ")} | ${a.unexplained} |`), "",
    `Decks with a touched commander, where no game can be unexplained (${d.commanders.length}): ${d.commanders.map((x) => `${x.deck} (${x.cards.join(", ")})`).join("; ") || "none"}.`,
    ...(d.unexplained.length === 0 ? [] : ["", "## Unexplained games (the first of each deck)", "", ...heads(["deck", "play", "seed", "game", "turn", "off", "on"]), ...d.unexplained.map((u) => `| ${u.deck} | ${u.play} | ${u.seed} | ${u.trial} | ${u.turn} | ${u.off} | ${u.on} |`)]), "",
    `## Touched cards: ${d.touched.length} in ${decks.filter((x) => x.touched.length > 0).length} of ${decks.length} decks`, "", `With a touched draw card (R4): ${decks.filter(drawDeck).length}. With an X card, a wheel or a held draw (R5a): ${decks.filter(heldDeck).length}. With land ones alone (R5c): ${decks.filter(landDeck).length}.`, "",
    "\"times run\" is of the ON arm, both plays. A card of two kinds counts for each.", "", ...heads(["kind", "what it is", "cards", "slots", "decks", "times run"]), ...d.kinds.map((x) => `| ${x.kind} | ${KIND_SAYS[x.kind]} | ${x.cards} | ${x.slots} | ${x.decks} | ${x.runs} |`), "",
    ...heads(["card", "decks", "why"]), ...d.touched.map((t) => `| ${t.name} | ${t.decks} | ${t.why.join("; ")} |`), ""];
}
export interface Figure { play: Play; group: Group; measure: Measure; change: Change }
export function figuresOf(decks: readonly AmountsDeck[]): Figure[] { return PLAY.flatMap((play) => GROUPS.flatMap((group) => MEASURES.map((measure) => ({ play, group, measure, change: overDecks(decks, play, group, measure) })))).filter((f) => f.change.n > 0); }
/** The measures. `rules`: the sha256 of the rules file the run was given, which is asked again here: no figure is written without it. */
export function measuresMarkdown(decks: readonly AmountsDeck[], gates: readonly Gate[], rules: string | undefined, frozen: string = RULES_SHA): string[] {
  if (rules !== frozen) throw new Error("amounts: a measure was asked for without the frozen rules");
  const share = PLAY.map((p) => { const r = decks.flatMap((d) => d.rows.filter((x) => x.play === p)), n = r.reduce((k, x) => k + x.games, 0), m = r.reduce((k, x) => k + x.moved, 0); return `${p} ${m} of ${n} (${((100 * m) / Math.max(1, n)).toFixed(2)}%), ${r.reduce((k, x) => k + x.counterOnly, 0)} by a counter alone`; });
  const row = (c: Change): string => `${c.n} | ${c.old.toFixed(4)} | ${c.now.toFixed(4)} | ${sg(c.mean)} | ${c.se.toFixed(4)} | ${c.clustered.toFixed(4)} |`, jobs = addedJobs(decks);
  return ["## Rules", "", ...gates.map((g) => `- ${g.pass ? "PASS" : "FAIL"} ${g.rule}: ${g.detail}`), "", "R1, R2 and R3 are under their own heading.", "",
    "## The size stated before any figure, over all games of all decks (outside it is explained by kind and by deck, not a failure)", "", ...expectedLines(decks), "", `Games moved: ${share.join("; ")}.`, "", `Working cards the option adds per deck, each name once: ${jobs.draw.toFixed(2)} that draw, ${jobs.lands.toFixed(2)} that find lands.`, "",
    "\"se\" takes every game as its own draw, \"by deck\" the games of a deck together. A game counts for every kind seen in it at or before its first difference; \"alone\": no other kind was. Mana and spells by T10 take in the end step before our next turn; the hand is read at our end step, before the discard to seven.", "",
    ...heads(["play", "games", "figure", "n", "off", "on", "change", "se", "by deck"]), ...figuresOf(decks).map(({ play, group, measure, change: c }) => `| ${play} | ${group} | ${measure} | ${row(c)}`), "",
    `## The decks that move it most (${MOST} each way, by the mean change over all their games)`, "", ...heads(["play", "figure", "way", "deck", "n", "off", "on", "change", "se", "by deck"]), ...PLAY.flatMap((p) => MEASURES.flatMap((m) => Object.entries(mostMoved(decks, p, m)).flatMap(([way, xs]) => xs.map((x) => `| ${p} | ${m} | ${way} | ${x.deck} | ${row(x.change)}`)))), ""];
}
export interface Run { decks: readonly AmountsDeck[]; trials: number; dry: boolean; /** Every registered deck was played. */ full: boolean; /** ... none of them picked, and at exactly the registered games. */ registered: boolean; /** The sha256 of the rules file given. */ rules: string | undefined; /** Why R6 does not hold (`portProblem`). */ port: string | undefined; commit: string; /** The sha256 of every module it ran. */ code: string; derive: number }
/** ALL A RUN WRITES. A run whose R1, R2, R3 or R6 fails writes what a dry one does and says why there is no figure, so the run after the repair is still blind. */
export function reportOf(run: Run, frozen: string = RULES_SHA): { markdown: string[]; json: object; pass: boolean } {
  const { decks, dry, full, registered, rules, commit, code, derive, trials } = run, unsound = soundness(decks, full).filter((g) => !g.pass);
  if (!dry && rules !== frozen) throw new Error("amounts: a comparison was asked for without the frozen rules");
  const six: Gate = { rule: "R6 option off, the port check against main says SAME", pass: run.port === undefined, detail: run.port ?? `the same, against ${PORT_MAIN}` };
  if (!dry && !six.pass) unsound.push(six);
  const measured = !dry && unsound.length === 0, withheld = dry || measured ? undefined : unsound.map((g) => g.rule).join("; "), gates = measured ? rulesGates(decks) : [];
  const head = [`# Counted amounts, ${dry ? "a dry run: nothing is compared" : "on against off"} (commit ${commit}, DERIVE ${derive})`, "", `${decks.length} decks, ${trials} games an arm, T10, paired by game.${dry ? "" : ` Rules sha256 ${rules}.`}`, "",
    ...(dry ? [] : [`- ${six.pass ? "PASS" : "FAIL"} ${six.rule}: ${six.detail}`, "", "R7 (speed) comes from other tools: a PASS here is of R1 to R6, and not the whole verdict.", ""]),
    ...(withheld === undefined ? [] : [`NO FIGURE WAS WRITTEN. What failed: ${withheld}. The run after the repair is still blind.`, ""])];
  return { pass: unsound.length === 0 && gates.every((g) => g.pass), markdown: [...head, ...(measured ? measuresMarkdown(decks, gates, rules, frozen) : []), ...dryMarkdown(decks, full, registered, dry)],
    json: { derive, commit, code, trials, dry, pass: unsound.length === 0 && gates.every((g) => g.pass), ...(dry ? {} : { rules, port: six }), ...(withheld === undefined ? {} : { withheld }), ...dryData(decks, full, registered, dry), ...(measured ? { measured: gates, figures: figuresOf(decks), expected: expectedLines(decks), added: addedJobs(decks), most: PLAY.flatMap((play) => MEASURES.map((measure) => ({ play, measure, ...mostMoved(decks, play, measure) }))), rows: decks.map((d) => ({ ...d, allowed: { ...d.allowed, memo: MEMO_ELSEWHERE } })) } : {}) } };
}
