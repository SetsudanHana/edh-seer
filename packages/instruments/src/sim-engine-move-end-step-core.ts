/** THE MOVE INSTRUMENT OF THE END-STEP SPEND, pure half (`sim-engine-move.ts --mode end-step-exposure` and `--mode end-step`; H2, #1993). No Mongo, no Node import. OLD = the product call as it ships, NEW = the same with `endStepSpend`; the option acts in the hold-up arm alone, so that arm is compared, per game, on the same seed and per-game streams, and greedy is only checked to be untouched.
 *
 *  THE FIRST EVENT of a game (`LegacyOptions.spendTrace`): in a main phase, ramp left for the end step or mana saved for it (one class, "ramp waits": the two are one decision); at the end step before our next turn, the first ability used or spell cast there. OLD and NEW are the same game until it, so a game with none cannot move, and the EXPOSED games (those with one) are an exact upper bound on the moved ones. It is a bound by game index, so it needs no margin.
 *  THE EXPOSURE RUN plays the option ON and reads the first event only. What happens after it is another game than OLD's, but the first event is the same whether or not anything is then done about it, so this equals a run that asks and does nothing. No result of that run is read (`endStepExposure`, the worker).
 *  THE GATES need a pre-registration the owner approved BEFORE a comparison was run (`approvedEndStep`); without one the mode refuses to run.
 *  EVERY FIGURE is an engine check: the opponents are inert, so what an answer is held for never comes (`LABEL`). */
export const LABEL = "inert opponents: an engine check, not a product figure";
/** The classes of a first event, and of what is spent at the end step. */
export const FIRST_CLASSES = ["ramp waits", "use ramp", "use draw", "use tutor", "use minor", "cast ramp", "cast draw", "cast plain"] as const;
export type FirstClass = (typeof FIRST_CLASSES)[number];
export interface SpendLike { trial: number; turn: number; kind: "saved" | "withheld" | "use" | "cast" | "end"; cls: string }
/** The class of an event, or undefined for the end of the spend, which is none. */
export const classOfEvent = (e: Pick<SpendLike, "kind" | "cls">): FirstClass | undefined => (e.kind === "end" ? undefined : e.kind === "use" || e.kind === "cast" ? (`${e.kind} ${e.cls}` as FirstClass) : "ramp waits");
/** The first event of each game: its class and turn, by trial. */
export class FirstEvents {
  readonly at = new Map<number, { cls: FirstClass; turn: number }>();
  note(e: SpendLike): void { const cls = classOfEvent(e); if (cls !== undefined && !this.at.has(e.trial)) this.at.set(e.trial, { cls, turn: e.turn }); }
}

// --- exposure
export interface ExposureRow { deck: string; games: number; /** The exposed games, by index, ascending. */ exposed: number[]; byClass: Record<FirstClass, number>; /** By the turn of the first event, turn 1 first. */ byTurn: number[] }
export function exposureRow(deck: string, games: number, turns: number, f: FirstEvents): ExposureRow {
  const byClass = Object.fromEntries(FIRST_CLASSES.map((c) => [c, 0])) as Record<FirstClass, number>, byTurn = Array.from({ length: turns }, () => 0);
  for (const { cls, turn } of f.at.values()) { byClass[cls]++; byTurn[turn - 1]!++; }
  return { deck, games, exposed: [...f.at.keys()].sort((a, b) => a - b), byClass, byTurn };
}
const pc = (x: number): string => `${(100 * x).toFixed(2)}%`;
const share = (n: number, of: number): string => pc(of === 0 ? 0 : n / of);
export function exposureMarkdown(rows: readonly ExposureRow[], commit: string, trials: number): string[] {
  const sum = (f: (r: ExposureRow) => number): number => rows.reduce((n, r) => n + f(r), 0), games = sum((r) => r.games), all = sum((r) => r.exposed.length);
  const some = rows.filter((r) => r.exposed.length > 0), shares = some.map((r) => r.exposed.length / r.games).sort((a, b) => a - b);
  const at = (p: number): string => (shares.length === 0 ? "-" : pc(shares[Math.min(shares.length - 1, Math.max(0, Math.ceil(p * shares.length) - 1))]!));
  return [`# End-step spend: exposure count (commit ${commit})`, "", `Hold-up arm, ${trials} games per deck, turns 1 to 10, the entry seed. Only the first event of each game was read; no result of a game was. ${LABEL}.`, "",
    `- Decks ${rows.length}; with an exposed game ${some.length}; with none ${rows.length - some.length}.`,
    `- Exposed games ${all} of ${games} (${share(all, games)}).`,
    `- Per deck with one: median ${at(0.5)}, p90 ${at(0.9)}, max ${at(1)}.`, "",
    "| first event | games | share of all games |", "|---|---|---|", ...FIRST_CLASSES.map((c) => { const n = sum((r) => r.byClass[c]); return `| ${c} | ${n} | ${share(n, games)} |`; }), "",
    `| turn of the first event | ${(rows[0]?.byTurn ?? []).map((_x, i) => i + 1).join(" | ")} |`, `|---|${(rows[0]?.byTurn ?? []).map(() => "---|").join("")}`, `| games | ${(rows[0]?.byTurn ?? []).map((_x, i) => sum((r) => r.byTurn[i]!)).join(" | ")} |`, "",
    `| deck | exposed | share | ${FIRST_CLASSES.join(" | ")} |`, `|---|---|---|${FIRST_CLASSES.map(() => "---|").join("")}`, ...some.map((r) => `| ${r.deck} | ${r.exposed.length} | ${share(r.exposed.length, r.games)} | ${FIRST_CLASSES.map((c) => r.byClass[c]).join(" | ")} |`), ""];
}

// --- the pre-registration
export type Direction = "up" | "down" | "either";
export const END_STEP_CELLS = ["mana>=6@T6", "mean-cards@T8", "held-mana-up@T8", "casts/game T1-T10", "doNothing(a)@T4", "doNothing(a)@T8", "doNothing(b)@T4", "doNothing(b)@T8", "lands-in-hand>=2@T5"] as const;
export type EndStepCell = (typeof END_STEP_CELLS)[number];
/** THE DIRECTIONS OF THE DRAFT, hold-up arm. `casts/game` counts the plain spells of the main phases AND those of the end step: a spell cast there is not cast on our next turn, so the main phases alone would count a spell cast earlier as one fewer (`plainMain` reports them, ungated). */
export const END_STEP_DIRECTIONS: Record<EndStepCell, Direction> = {
  "mana>=6@T6": "up", "mean-cards@T8": "up", "held-mana-up@T8": "up", "casts/game T1-T10": "up",
  "doNothing(a)@T4": "either", "doNothing(a)@T8": "either", "doNothing(b)@T4": "either", "doNothing(b)@T8": "either", "lands-in-hand>=2@T5": "either",
};
export interface Prereg { approved: string | null; cells: Record<string, Direction>; /** The games a deck was played: an index means nothing in a run of another length. */ trials: number; /** The most games of each deck that may move: exactly its exposed games. */ capByDeck: Record<string, number>; /** Those games, by index. */ exposed: Record<string, number[]>; source: { commit: string; decks: number; games: number; exposedGames: number; byClass: Record<string, number> } }
export function preregDraft(rows: readonly ExposureRow[], cells: Record<string, Direction>, commit: string, trials: number): Prereg {
  const sum = (f: (r: ExposureRow) => number): number => rows.reduce((n, r) => n + f(r), 0);
  return { approved: null, cells, trials, capByDeck: Object.fromEntries(rows.map((r) => [r.deck, r.exposed.length])), exposed: Object.fromEntries(rows.map((r) => [r.deck, r.exposed])),
    source: { commit, decks: rows.length, games: sum((r) => r.games), exposedGames: sum((r) => r.exposed.length), byClass: Object.fromEntries(FIRST_CLASSES.map((c) => [c, sum((r) => r.byClass[c])])) } };
}
/** The file `--prereg` names, checked: it is APPROVED (`approved`: who and when), every cell has a direction, and every deck's cap is the length of its list of exposed games. A draft throws, so no comparison is run before the owner has seen it. */
export function approvedEndStep(text: string): Prereg {
  const j = JSON.parse(text) as Partial<Prereg>;
  if (typeof j.approved !== "string" || j.approved.trim() === "") throw new Error("prereg: not approved (`approved` must say who approved it and when); the comparison is not run before that");
  if (j.cells === undefined || j.cells === null) throw new Error("prereg: `cells` is missing");
  for (const [id, d] of Object.entries(j.cells)) { if (!(END_STEP_CELLS as readonly string[]).includes(id)) throw new Error(`prereg: unknown cell ${id}`); if (d !== "up" && d !== "down" && d !== "either") throw new Error(`prereg: cell ${id} has no direction`); }
  const missing = END_STEP_CELLS.filter((id) => j.cells![id] === undefined);
  if (missing.length > 0) throw new Error(`prereg: no direction for ${missing.join(", ")}`);
  if (!Number.isInteger(j.trials) || j.trials! <= 0) throw new Error("prereg: `trials` must be the games per deck of the exposure run");
  if (j.exposed === undefined || j.exposed === null || j.capByDeck === undefined || j.capByDeck === null) throw new Error("prereg: `exposed` or `capByDeck` is missing");
  for (const k of new Set([...Object.keys(j.exposed), ...Object.keys(j.capByDeck)])) {
    const l = j.exposed[k];
    if (!Array.isArray(l) || l.some((g, i) => !Number.isInteger(g) || g < 0 || g >= j.trials! || (i > 0 && g <= l[i - 1]!))) throw new Error(`prereg: exposed ${k} is no ascending list of games below ${j.trials}`);
    if (j.capByDeck[k] !== l.length) throw new Error(`prereg: capByDeck ${k} is ${j.capByDeck[k]}, its list has ${l.length} games`);
  }
  return j as Prereg;
}

// --- the comparison
/** The first turn of each kind of event of one game of NEW, 0 for never. */
export interface GameEvents { main: number; stub: number }
/** IS A FIRST DIFFERENCE ON `turn` EXPLAINED? An event of a main phase explains its own turn and every later one. An event at the end step AFTER turn T explains turn T + 1 and later: every per-turn counter of T is written by the end of T's main phase, before that end step, so none of T can hold it. `turn` 0: only a column with one value a game differs, which any event of the game explains. */
export const attributed = (e: GameEvents, turn: number): boolean => (turn === 0 ? e.main > 0 || e.stub > 0 : (e.main > 0 && e.main <= turn) || (e.stub > 0 && e.stub < turn));
/** The columns of the play itself: every one but the do-nothing classes and the count of payable activations, which the option moves without changing a play. */
export const playOf = <T>(rec: Record<string, T>): Record<string, T> => Object.fromEntries(Object.entries(rec).filter(([k]) => k !== "landsInHand.activations" && !k.startsWith("doNothing")));
/** What gate 7 asks of the cards named at an end step. `speed`: of a card, may it be cast at instant speed; of an ability (`clause`), is it free of a timing limit. An unknown card is none of the deck's and fails. */
export interface Legality { held: ReadonlySet<string>; lands: ReadonlySet<string>; instantSpeed: ReadonlySet<string>; /** Clause ids an ability limits to sorcery timing or to our turn. */ limited: ReadonlySet<string> }
export interface Illegal { held: number; land: number; sorcery: number; first: string[] }
export const noIllegal = (): Illegal => ({ held: 0, land: 0, sorcery: 0, first: [] });
export function checkEvent(e: SpendLike & { card: string; clause: string; landDrops: number }, l: Legality, into: Illegal): void {
  const bad = (k: "held" | "land" | "sorcery", n = 1): void => { into[k] += n; if (into.first.length < 20) into.first.push(`${k}: trial ${e.trial} turn ${e.turn} ${e.kind} ${e.card}${e.clause === "" ? "" : ` (${e.clause})`}`); };
  if (e.kind === "end" && e.landDrops > 0) bad("land", e.landDrops);
  if (e.kind === "use" && l.limited.has(e.clause)) bad("sorcery");
  if (e.kind !== "cast") return;
  if (l.held.has(e.card)) bad("held");
  if (l.lands.has(e.card)) bad("land");
  if (!l.instantSpeed.has(e.card)) bad("sorcery");
}
/** The paired sums of one cell over some games: n, the sum of NEW - OLD and of its squares. */
export interface PairedSums { n: number; sumD: number; sumD2: number }
export function pairedSumsOf(old: readonly number[], now: readonly number[]): PairedSums {
  let sumD = 0, sumD2 = 0;
  for (let i = 0; i < old.length; i++) { const d = now[i]! - old[i]!; sumD += d; sumD2 += d * d; }
  return { n: old.length, sumD, sumD2 };
}
export interface Unexplained { trial: number; turn: number; check: string }
export interface EndStepRow {
  deck: string; games: number;
  /** The sha256 of the full result of greedy is the same with the option asked for and without. */ greedyEqual: boolean;
  /** The same of the hold-up arm. */ heldEqual: boolean;
  /** The games of the hold-up arm in which any per-game column differs, by index. */ moved: number[];
  unattributed: number; firstUnattributed: Unexplained[];
  /** The hold-up arm against greedy before the first held turn (`holdIdentityViolations`). */ identity: { old: number; now: number; first?: string };
  illegal: Illegal;
  playChanged: number; spends: Partial<Record<FirstClass, number>>; /** Turns under-reserved. */ underOld: number; underNow: number; /** The end steps at which something could be used or cast, and the sources still untapped after them. */ ends: number; unspent: number;
  /** Plain spells of the main phases alone, per game. */ plainMain: { old: number; now: number };
  cells: Record<string, { old: number; now: number; paired: PairedSums }>; oldMs: number; newMs: number;
}
export interface CellVerdict { id: string; dir: Direction; old: number; now: number; delta: number; se: number; miss: boolean }
export interface Gate { name: string; pass: boolean; detail: string }
export interface EndStepVerdict { pass: boolean; gates: Gate[]; cells: CellVerdict[]; deckMisses: { deck: string; cell: CellVerdict }[]; lines: string[] }
function cellsOver(rows: readonly EndStepRow[], prereg: Prereg): CellVerdict[] {
  return END_STEP_CELLS.map((id) => {
    let n = 0, o = 0, w = 0, d = 0, q = 0;
    for (const r of rows) { const c = r.cells[id]!; n += c.paired.n; o += c.old * c.paired.n; w += c.now * c.paired.n; d += c.paired.sumD; q += c.paired.sumD2; }
    const delta = n === 0 ? 0 : d / n, se = n < 2 ? 0 : Math.sqrt(Math.max(0, q - (d * d) / n) / (n - 1) / n), dir = prereg.cells[id]!;
    return { id, dir, old: n === 0 ? 0 : o / n, now: n === 0 ? 0 : w / n, delta, se, miss: (dir === "up" && delta < 0 && -delta > 2 * se) || (dir === "down" && delta > 0 && delta > 2 * se) };
  });
}
const sg = (x: number): string => (x >= 0 ? "+" : "") + x.toFixed(4);
export function evaluateEndStep(rows: readonly EndStepRow[], prereg: Prereg): EndStepVerdict {
  const sum = (f: (r: EndStepRow) => number): number => rows.reduce((n, r) => n + f(r), 0), games = sum((r) => r.games), moved = sum((r) => r.moved.length);
  const some = (xs: readonly string[]): string => (xs.length === 0 ? "" : `: ${xs.slice(0, 10).join("; ")}`);
  const greedy = rows.filter((r) => !r.greedyEqual);
  const outside = rows.flatMap((r) => { const l = prereg.exposed[r.deck], s = new Set(l ?? []), bad = r.moved.filter((g) => !s.has(g)); return l === undefined || r.games !== prereg.trials || bad.length > 0 ? [`${r.deck}${l === undefined ? " NOT REGISTERED" : r.games !== prereg.trials ? ` ${r.games} games, registered on ${prereg.trials}` : ""}${bad.length > 0 ? ` games ${bad.slice(0, 5).join(", ")}` : ""}`] : []; });
  const absent = Object.keys(prereg.exposed).filter((k) => !rows.some((r) => r.deck === k));
  const quiet = rows.filter((r) => (prereg.exposed[r.deck] ?? []).length === 0), leaked = quiet.filter((r) => !r.heldEqual || r.moved.length > 0);
  const apart = rows.filter((r) => r.identity.old + r.identity.now > 0), illegal = rows.filter((r) => r.illegal.held + r.illegal.land + r.illegal.sorcery > 0);
  const cells = cellsOver(rows, prereg), misses = cells.filter((c) => c.miss);
  const gates: Gate[] = [
    { name: "1 greedy is identical in its full result (sha256) in every deck", pass: greedy.length === 0, detail: `${rows.length} decks; ${greedy.length} differ${some(greedy.map((r) => r.deck))}` },
    { name: "2 every moved game is one of its deck's exposed games, by index (a deck not registered, not run or of another length fails)", pass: outside.length === 0 && absent.length === 0, detail: `moved ${moved} of ${sum((r) => (prereg.exposed[r.deck] ?? []).length)} exposed; ${outside.length} decks outside${some(outside)}; ${absent.length} not run${some(absent)}` },
    { name: "3 UNATTRIBUTED = 0: ramp waited on or before the first differing turn, or something was spent at an end step before it", pass: sum((r) => r.unattributed) === 0, detail: `UNATTRIBUTED ${sum((r) => r.unattributed)}${some(rows.flatMap((r) => r.firstUnattributed.slice(0, 3).map((x) => `${r.deck} trial ${x.trial} first turn ${x.turn} (${x.check})`)))}` },
    { name: "4 a deck with no exposed game is identical in its full result (sha256)", pass: leaked.length === 0, detail: `${quiet.length} decks; ${leaked.length} differ${some(leaked.map((r) => r.deck))}` },
    { name: "5 the hold-up arm is greedy's game on every turn before the first with an answer in hand, OLD and NEW", pass: apart.length === 0, detail: `violations OLD ${sum((r) => r.identity.old)}, NEW ${sum((r) => r.identity.now)}${some(apart.map((r) => `${r.deck} ${r.identity.first ?? ""}`))}` },
    { name: "6 no pooled cell moves against its registered direction by more than 2 standard errors", pass: misses.length === 0, detail: `${misses.length} miss${some(misses.map((c) => `${c.id} (${c.dir}) ${sg(c.delta)} se ${c.se.toFixed(4)}`))}` },
    { name: "7 at an end step no held card is cast, no land is played and nothing of sorcery speed is done", pass: illegal.length === 0, detail: `held ${sum((r) => r.illegal.held)}, lands ${sum((r) => r.illegal.land)}, sorcery speed ${sum((r) => r.illegal.sorcery)}${some(illegal.flatMap((r) => r.illegal.first.slice(0, 3).map((x) => `${r.deck} ${x}`)))}` },
  ];
  const deckMisses = rows.flatMap((r) => cellsOver([r], prereg).filter((c) => c.miss).map((cell) => ({ deck: r.deck, cell })));
  const mean = (f: (r: EndStepRow) => number): string => (games === 0 ? 0 : sum((r) => f(r) * r.games) / games).toFixed(4);
  const lines = [...gates.map((g) => `gate ${g.pass ? "PASS" : "MISS"}: ${g.name}: ${g.detail}`), ...cells.map((c) => `cell ${c.id.padEnd(20)} ${c.dir.padEnd(6)} OLD ${c.old.toFixed(4)} NEW ${c.now.toFixed(4)} ${sg(c.delta)} (se ${c.se.toFixed(4)})${c.miss ? " MISS" : ""}`),
    `moved ${moved} of ${games} games (${share(moved, games)}); the play changed, not only a counter, in ${sum((r) => r.playChanged)} (${share(sum((r) => r.playChanged), games)})`,
    `spent at the end step: ${FIRST_CLASSES.filter((c) => c !== "ramp waits").map((c) => `${c} ${sum((r) => r.spends[c] ?? 0)}`).join(", ")}`,
    `under-reserved turns: OLD ${sum((r) => r.underOld)}, NEW ${sum((r) => r.underNow)}`,
    `sources left untapped after an end step with something to use or cast: ${sum((r) => r.unspent)} over ${sum((r) => r.ends)} end steps`,
    `plain spells of the main phases alone, per game: OLD ${mean((r) => r.plainMain.old)}, NEW ${mean((r) => r.plainMain.now)}`,
    `decks moving against a direction by more than 2 se: ${deckMisses.length}${some(deckMisses.map((m) => `${m.deck} ${m.cell.id} ${sg(m.cell.delta)}`))}`].map((l) => (l.startsWith("gate ") ? l : `${l} [${LABEL}]`));
  return { pass: gates.every((g) => g.pass), gates, cells, deckMisses, lines };
}
export function endStepMarkdown(v: EndStepVerdict, commit: string, rows: readonly EndStepRow[], prereg: Prereg): string[] {
  const shown = rows.filter((r) => (prereg.exposed[r.deck] ?? []).length > 0 || r.moved.length > 0 || !r.heldEqual);
  return [`# End-step spend: OLD vs NEW (commit ${commit})`, "", `Pre-registration approved: ${prereg.approved}. OLD = the product call; NEW = the same with \`endStepSpend\`. Hold-up arm, paired per game. Every figure: ${LABEL}.`, "", "## Gates", "", ...v.gates.map((g) => `- ${g.pass ? "PASS" : "MISS"}: ${g.name}: ${g.detail}`), "",
    `## Measures, all decks (${LABEL})`, "", "| measure | registered | OLD | NEW | delta (se) |", "|---|---|---|---|---|", ...v.cells.map((c) => `| ${c.id} | ${c.dir} | ${c.old.toFixed(4)} | ${c.now.toFixed(4)} | ${sg(c.delta)} (${c.se.toFixed(4)})${c.miss ? " MISS" : ""} |`), "",
    `## Reported, not gated (${LABEL})`, "", ...v.lines.filter((l) => !l.startsWith("gate ") && !l.startsWith("cell ")).map((l) => `- ${l}`), "",
    `## Decks with an exposed game or a difference (${shown.length} of ${rows.length}; ${LABEL})`, "", "| deck | moved | cap | unattributed | play changed | spent | under-reserved OLD / NEW | unspent |", "|---|---|---|---|---|---|---|---|",
    ...shown.map((r) => `| ${r.deck} | ${r.moved.length} | ${prereg.capByDeck[r.deck] ?? "-"} | ${r.unattributed} | ${r.playChanged} | ${FIRST_CLASSES.reduce((n, c) => n + (r.spends[c] ?? 0), 0)} | ${r.underOld} / ${r.underNow} | ${r.unspent} |`), ""];
}
