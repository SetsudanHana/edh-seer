/** THE G-MOVE INSTRUMENT OF THE ACTIVATIONS, pure half (`sim-engine-move.ts --mode activations` and `--mode activations-exposure`; #1993, T6). No Mongo, no Node import. OLD = the product call with `activations` off, NEW = on, both arms (greedy, held), per game, paired on the same seed and per-game streams.
 *
 *  A TOUCHED CARD is one the option changes (`LegacyOptions.activationCards`, read off the plans): the pilot may use an activation of it, or a clause of it that is no activation runs only with the option on. A card whose activations are all always declined and that gains no clause (Mind Stone) is not touched.
 *  EXPOSURE: a game the option can move has seen a touched card, so the share of games that see one by turn 10, counted on the flag-OFF arm alone, bounds the share that can move: until a game's first difference it is the same game with the option on or off. That share plus a margin is the deck-arm's cap.
 *  MOVED AND PLAY CHANGED: a game is MOVED when any per-game column differs, the counters included: a turn on which an ability was merely payable moves it (`landsInHand.activations`), and that first difference is the one gate 1 attributes. So gate 1 can fail only in a game that saw no touched card in time; it does not check a later change of play. `play` does, reported and not gated: the games where a column of the play itself differs (`playOf`), attributed at THAT column's first differing turn.
 *  THE GATES need a pre-registration the owner approved BEFORE any flag-on game was read (`approvedActivations`); without one the mode refuses to run. */
export type Arm = "greedy" | "held";
export interface TouchedLike { name: string; commander: boolean; uses: readonly string[]; declined: number; sibling: boolean }
export const isTouched = (c: TouchedLike): boolean => c.uses.length > 0 || c.sibling;

// --- exposure (flag off only)
export const KINDS = ["any", "ramp", "draw", "tutor", "minor", "sibling"] as const;
export type Kind = (typeof KINDS)[number];
const hasKind = (c: TouchedLike, k: Kind): boolean => (k === "any" ? isTouched(c) : k === "sibling" ? c.sibling : c.uses.includes(k));
/** The first turn (1-indexed) each game saw a touched card, per kind; unset: never by the last turn. SEEN: the card reached the hand (the kept opening hand, a draw, a tutor: the engine's `drawn` names), is a land on the battlefield, or is a commander (from turn 1). */
export class SeenTracker {
  readonly first: Record<Kind, (number | undefined)[]> = { any: [], ramp: [], draw: [], tutor: [], minor: [], sibling: [] };
  private readonly sets: { k: Kind; names: string[]; commander: boolean }[];
  constructor(cards: readonly TouchedLike[]) { this.sets = KINDS.map((k) => { const of = cards.filter((c) => hasKind(c, k)); return { k, names: of.map((c) => c.name), commander: of.some((c) => c.commander) }; }); }
  observe(trial: number, turn: number, drawn: ReadonlySet<string>, landNames: readonly string[]): void {
    for (const s of this.sets) if (this.first[s.k][trial] === undefined && (s.commander || s.names.some((n) => drawn.has(n) || landNames.includes(n)))) this.first[s.k][trial] = turn;
  }
}
export interface ExposureRow { deck: string; arm: Arm; games: number; t4: number; t8: number; t10: number; byKind: Record<Kind, number>; touched: string[]; declinedOnly: string[]; commanderTouched: boolean }
export function exposureRow(deck: string, arm: Arm, games: number, t: SeenTracker, cards: readonly TouchedLike[]): ExposureRow {
  const by = (k: Kind, turn: number): number => { let n = 0; for (let g = 0; g < games; g++) { const f = t.first[k][g]; if (f !== undefined && f <= turn) n++; } return n; };
  return { deck, arm, games, t4: by("any", 4), t8: by("any", 8), t10: by("any", 10), byKind: Object.fromEntries(KINDS.map((k) => [k, by(k, 10)])) as Record<Kind, number>, touched: cards.filter(isTouched).map((c) => c.name), declinedOnly: cards.filter((c) => !isTouched(c)).map((c) => c.name), commanderTouched: cards.some((c) => isTouched(c) && c.commander) };
}
const pc = (x: number): string => `${(100 * x).toFixed(2)}%`;
export function exposureMarkdown(rows: readonly ExposureRow[], commit: string, trials: number): string[] {
  const games = rows.reduce((n, r) => n + r.games, 0), pooled = (f: (r: ExposureRow) => number): string => pc(games === 0 ? 0 : rows.reduce((n, r) => n + f(r), 0) / games);
  const with_ = rows.filter((r) => r.touched.length > 0), shares = with_.map((r) => r.t10 / r.games).sort((a, b) => a - b);
  const at = (p: number): string => (shares.length === 0 ? "-" : pc(shares[Math.min(shares.length - 1, Math.max(0, Math.ceil(p * shares.length) - 1))]!));
  const decks = (rs: readonly ExposureRow[]): number => new Set(rs.map((r) => r.deck)).size;
  return [`# Activations: flag-off exposure count (commit ${commit})`, "", `**The flag-OFF arm only. No game was played with the option on.** Both arms, ${trials} games per deck-arm, turn 10, the entry seed.`, "",
    `- Decks ${decks(rows)}; with a touched card ${decks(with_)}; with none ${decks(rows) - decks(with_)}, of which ${decks(rows.filter((r) => r.touched.length === 0 && r.declinedOnly.length > 0))} hold only activations the pilot always declines.`,
    `- Pooled share of games that see a touched card: by turn 4 ${pooled((r) => r.t4)}, by turn 8 ${pooled((r) => r.t8)}, by turn 10 ${pooled((r) => r.t10)}.`,
    `- By kind, by turn 10 (a game counts in each it sees): ${KINDS.filter((k) => k !== "any").map((k) => `${k} ${pooled((r) => r.byKind[k])}`).join(", ")}.`,
    `- Per deck-arm with a touched card, by turn 10: median ${at(0.5)}, p90 ${at(0.9)}, max ${at(1)}.`,
    "- LAG: a turn is read before its plain spells and its end step, so a card that arrives there on turn 10 is not counted; the margin of the cap covers it.", "",
    "| deck | arm | T4 | T8 | T10 | touched cards |", "|---|---|---|---|---|---|", ...with_.map((r) => `| ${r.deck} | ${r.arm} | ${pc(r.t4 / r.games)} | ${pc(r.t8 / r.games)} | ${pc(r.t10 / r.games)} | ${r.touched.join("; ")}${r.commanderTouched ? " (a commander)" : ""} |`), ""];
}

// --- the pre-registration
export type Direction = "up" | "down" | "either";
export const CELLS_REG = ["casts/game T1-T10", "mana>=6@T6", "mean-cards@T8", "doNothing(a)@T4", "doNothing(a)@T8", "doNothing(b)@T4", "doNothing(b)@T8", "held-mana-up@T8", "lands-in-hand>=2@T5"] as const;
/** THE DIRECTIONS OF THE DRAFT (plan of #1993, section 5, with owner ruling 3 of 2026-12-21: the minor effects run and count as plays). Up: more mana (ramp that is cracked) and more cards (tutors, repeatable draws). Down: do-nothing turns of both classes, since an ability is now payable and played, a scry included: (a), nothing payable, and (b), only held cards payable (an ability the reserve blocks is not payable, so it adds no turn to (b), and one that is used takes a turn out). Either: everything the rulings pull both ways. */
export const ACTIVATION_DIRECTIONS: Record<(typeof CELLS_REG)[number], Direction> = {
  "casts/game T1-T10": "either", "mana>=6@T6": "up", "mean-cards@T8": "up", "doNothing(a)@T4": "down", "doNothing(a)@T8": "down", "doNothing(b)@T4": "down", "doNothing(b)@T8": "down", "held-mana-up@T8": "either", "lands-in-hand>=2@T5": "either",
};
export interface Prereg { approved: string | null; cells: Record<string, Direction>; capTotal: number; capByDeckArm: Record<string, number>; exposure?: unknown }
/** The rounding is up, at 6 decimals, so a cap is never below its share; 1e-6 is taken off first so float noise does not add a step. */
const ceil6 = (x: number): number => Math.ceil(x * 1e6 - 1e-6) / 1e6;
/** THE DRAFT: a deck-arm's cap is its turn-10 share plus `margin` points; a deck with no touched card gets 0 (it must not move at all). `approved` is null until the owner approves it. */
export function preregDraft(rows: readonly ExposureRow[], cells: Record<string, Direction>, margin: number, commit: string, trials: number): Prereg {
  const capByDeckArm: Record<string, number> = {};
  let games = 0, seen = 0;
  for (const r of rows) { capByDeckArm[`${r.deck}|${r.arm}`] = r.touched.length === 0 ? 0 : Math.min(1, ceil6(r.t10 / r.games + margin / 100)); games += r.games; seen += r.t10; }
  return { approved: null, cells, capTotal: Math.min(1, ceil6((games === 0 ? 0 : seen / games) + margin / 100)), capByDeckArm, exposure: { commit, margin, trials, decks: new Set(rows.map((r) => r.deck)).size, source: "activations-exposure" } };
}
/** The file `--prereg` names, checked: every headline cell has a direction, every cap is a share, and it is APPROVED (`approved`: who and when). A draft throws, so no flag-on game is played before the owner has seen it. */
export function approvedActivations(text: string): Prereg {
  const j = JSON.parse(text) as Partial<Prereg>;
  if (typeof j.approved !== "string" || j.approved.trim() === "") throw new Error("prereg: not approved (`approved` must say who approved it and when); the flag-on arm is not run before that");
  if (j.cells === undefined || j.cells === null) throw new Error("prereg: `cells` is missing");
  for (const [id, d] of Object.entries(j.cells)) { if (!(CELLS_REG as readonly string[]).includes(id)) throw new Error(`prereg: unknown cell ${id}`); if (d !== "up" && d !== "down" && d !== "either") throw new Error(`prereg: cell ${id} has no direction`); }
  const missing = CELLS_REG.filter((id) => j.cells![id] === undefined);
  if (missing.length > 0) throw new Error(`prereg: no direction for ${missing.join(", ")}`);
  if (typeof j.capTotal !== "number" || !(j.capTotal >= 0 && j.capTotal <= 1)) throw new Error("prereg: `capTotal` must be a share");
  if (j.capByDeckArm === undefined || j.capByDeckArm === null) throw new Error("prereg: `capByDeckArm` is missing");
  for (const [k, v] of Object.entries(j.capByDeckArm)) if (!/\|(?:greedy|held)$/.test(k) || typeof v !== "number" || !(v >= 0 && v <= 1)) throw new Error(`prereg: capByDeckArm ${k} is not "<deck>|<arm>" with a share`);
  return j as Prereg;
}

// --- the move
/** The first turn of each event of one flag-on game, 0 for never. `used`: an activation was used; `ran`: a clause of a touched card fired or resolved a step; `seen`: a touched card was seen (`SeenTracker`). */
export interface ActEvents { used: number; ran: number; seen: number }
export type Attribution = "strict" | "loose" | "unattributed";
const by = (first: number, turn: number): boolean => first > 0 && (turn === 0 || first <= turn);
/** STRICT: a use or a touched card's clause at or before the first differing turn (`turn`; 0: only a per-game column differs, which any event of the game explains). LOOSE: a touched card seen by the turn AFTER it, no use of it by then: the reading of a turn comes before its plain spells and its end step, so a card that arrived there is read a turn late. */
export const attributionOf = (e: ActEvents, turn: number): Attribution => (by(e.used, turn) || by(e.ran, turn) ? "strict" : by(e.seen, turn === 0 ? 0 : turn + 1) ? "loose" : "unattributed");
/** The columns of the play itself: every one but the count of payable activations and the do-nothing classes, which the option moves without changing a play. */
export const playOf = <T>(rec: Record<string, T>): Record<string, T> => Object.fromEntries(Object.entries(rec).filter(([k]) => k !== "landsInHand.activations" && !k.startsWith("doNothing")));
export interface Unattributed { trial: number; turn: number; check: string }
/** The games whose play differs, by how the first differing turn of the play is attributed. */
export interface PlayMoves { changed: number; strict: number; loose: number; unattributed: number; firstUnattributed: Unattributed[] }
/** The paired sums of one cell over some games: n, the sum of NEW - OLD and of its squares. */
export interface PairedSums { n: number; sumD: number; sumD2: number }
export function pairedSumsOf(old: readonly number[], now: readonly number[]): PairedSums {
  let sumD = 0, sumD2 = 0;
  for (let i = 0; i < old.length; i++) { const d = now[i]! - old[i]!; sumD += d; sumD2 += d * d; }
  return { n: old.length, sumD, sumD2 };
}
export interface ActTotals { games: number; ramp: number; draw: number; tutor: number; minor: number; declined: number; minorOnly: number; gamesUsed: number; firstTurnSum: number }
export interface ActRow {
  deck: string; arm: Arm; games: number; touched: string[]; moved: number; strict: number; loose: number; unattributed: number; firstUnattributed: Unattributed[]; play: PlayMoves; /** The sha256 of the full result is the same off and on (it covers what the per-game record leaves out: `fastStart`, `byCardCastable`). */ digestEqual: boolean;
  uses: ActTotals; /** Per headline cell, the per-game mean of OLD and NEW and the paired sums. */ cells: Record<string, { old: number; now: number; paired: PairedSums }>; oldMs: number; newMs: number;
}
export interface ActCell { id: string; dir: Direction; old: number; now: number; delta: number; se: number; miss: boolean }
export interface ActGate { name: string; pass: boolean; detail: string }
export interface ActVerdict { pass: boolean; gates: ActGate[]; cells: ActCell[]; deckMisses: { deck: string; arm: string; cell: ActCell }[]; lines: string[] }
function cellsOver(rows: readonly ActRow[], prereg: Prereg): ActCell[] {
  return CELLS_REG.map((id) => {
    let n = 0, o = 0, w = 0, d = 0, q = 0;
    for (const r of rows) { const c = r.cells[id]!; n += c.paired.n; o += c.old * c.paired.n; w += c.now * c.paired.n; d += c.paired.sumD; q += c.paired.sumD2; }
    const delta = n === 0 ? 0 : d / n, se = n < 2 ? 0 : Math.sqrt(Math.max(0, q - (d * d) / n) / (n - 1) / n), dir = prereg.cells[id]!;
    return { id, dir, old: n === 0 ? 0 : o / n, now: n === 0 ? 0 : w / n, delta, se, miss: (dir === "up" && -delta > 2 * se && delta < 0) || (dir === "down" && delta > 2 * se && delta > 0) };
  });
}
const sg = (x: number): string => (x >= 0 ? "+" : "") + x.toFixed(4);
export function evaluateActivations(rows: readonly ActRow[], prereg: Prereg): ActVerdict {
  const sum = (f: (r: ActRow) => number): number => rows.reduce((n, r) => n + f(r), 0);
  const some = (xs: readonly string[]): string => (xs.length === 0 ? "" : `: ${xs.slice(0, 10).join("; ")}`);
  const leaked = rows.filter((r) => r.touched.length === 0 && (r.moved > 0 || !r.digestEqual));
  const capOf = (r: ActRow): number | undefined => prereg.capByDeckArm[`${r.deck}|${r.arm}`];
  const over = rows.filter((r) => { const c = capOf(r); return c === undefined || r.moved / r.games > c; });
  const absent = Object.keys(prereg.capByDeckArm).filter((k) => !rows.some((r) => `${r.deck}|${r.arm}` === k));
  const games = sum((r) => r.games), share = games === 0 ? 0 : sum((r) => r.moved) / games, cells = cellsOver(rows, prereg), misses = cells.filter((c) => c.miss);
  const gates: ActGate[] = [
    { name: "UNATTRIBUTED = 0: every moved game has a use of an activation or a touched card's clause by its first differing turn, or saw a touched card by the turn after it", pass: sum((r) => r.unattributed) === 0, detail: `moved ${sum((r) => r.moved)}; strict ${sum((r) => r.strict)}; loose ${sum((r) => r.loose)}; UNATTRIBUTED ${sum((r) => r.unattributed)}` },
    { name: "a deck with no touched card is identical, game for game and in its full result (sha256)", pass: leaked.length === 0, detail: `${rows.filter((r) => r.touched.length === 0).length} deck-arms; ${leaked.length} differ${some(leaked.map((r) => `${r.deck} [${r.arm}] ${r.moved}${r.digestEqual ? "" : ", full result differs"}`))}` },
    { name: "each deck-arm's moved share is within its own cap (a deck-arm with no cap, or a cap with no deck-arm, fails)", pass: over.length === 0 && absent.length === 0, detail: `${over.length} over${some(over.map((r) => `${r.deck} [${r.arm}] ${pc(r.moved / r.games)} > ${capOf(r) === undefined ? "NO CAP" : pc(capOf(r)!)}`))}; ${absent.length} not run${some(absent)}` },
    { name: `the total moved share is within ${pc(prereg.capTotal)}`, pass: share <= prereg.capTotal, detail: pc(share) },
    { name: "no pooled cell moves against its registered direction by more than 2 standard errors", pass: misses.length === 0, detail: `${misses.length} miss${some(misses.map((c) => `${c.id} (${c.dir}) ${sg(c.delta)} se ${c.se.toFixed(4)}`))}` },
  ];
  const deckMisses = rows.flatMap((r) => cellsOver([r], prereg).filter((c) => c.miss).map((cell) => ({ deck: r.deck, arm: r.arm, cell })));
  const u = (k: keyof ActTotals): number => sum((r) => r.uses[k]);
  const lines = [...gates.map((g) => `gate ${g.pass ? "PASS" : "MISS"}: ${g.name}: ${g.detail}`), ...cells.map((c) => `cell ${c.id.padEnd(20)} ${c.dir.padEnd(6)} OLD ${c.old.toFixed(4)} NEW ${c.now.toFixed(4)} ${sg(c.delta)} (se ${c.se.toFixed(4)})${c.miss ? " MISS" : ""}`),
    `moved ${sum((r) => r.moved)} of ${games} games (${pc(share)}); play changed in ${sum((r) => r.play.changed)} (${pc(games === 0 ? 0 : sum((r) => r.play.changed) / games)}): strict ${sum((r) => r.play.strict)}, loose ${sum((r) => r.play.loose)}, unattributed ${sum((r) => r.play.unattributed)} (reported, not gated)`,
    `uses: ramp ${u("ramp")}, draw ${u("draw")}, tutor ${u("tutor")}, minor ${u("minor")}; games with a use ${u("gamesUsed")} of ${games}, first on turn ${(u("gamesUsed") === 0 ? 0 : u("firstTurnSum") / u("gamesUsed")).toFixed(2)} on average; declines ${u("declined")}; turns whose only play was a minor effect ${u("minorOnly")}`,
    `per deck-arm moves against a direction by more than 2 se (reported, not gated): ${deckMisses.length}`,
    ...rows.flatMap((r) => r.firstUnattributed.slice(0, 3).map((x) => `  UNATTRIBUTED ${r.deck} [${r.arm}] trial ${x.trial} first turn ${x.turn} (${x.check})`)),
    ...rows.flatMap((r) => r.play.firstUnattributed.slice(0, 3).map((x) => `  PLAY UNATTRIBUTED ${r.deck} [${r.arm}] trial ${x.trial} first turn ${x.turn} (${x.check})`))];
  return { pass: gates.every((g) => g.pass), gates, cells, deckMisses, lines };
}
export function activationsMarkdown(v: ActVerdict, commit: string, rows: readonly ActRow[], prereg: Prereg): string[] {
  const shown = rows.filter((r) => r.touched.length > 0 || r.moved > 0 || !r.digestEqual);
  return [`# Activations: off vs on (commit ${commit})`, "", `Pre-registration approved: ${prereg.approved}. OLD = the product call, \`activations\` off; NEW = on. Both arms, paired per game.`, "", "## Gates", "", ...v.gates.map((g) => `- ${g.pass ? "PASS" : "MISS"}: ${g.name}: ${g.detail}`), "",
    "## Headline cells, all deck-arms", "", "| cell | registered | OLD | NEW | delta (se) |", "|---|---|---|---|---|", ...v.cells.map((c) => `| ${c.id} | ${c.dir} | ${c.old.toFixed(4)} | ${c.now.toFixed(4)} | ${sg(c.delta)} (${c.se.toFixed(4)})${c.miss ? " MISS" : ""} |`), "", ...v.lines.filter((l) => l.startsWith("moved ") || l.startsWith("uses:")).flatMap((l) => [l, ""]),
    `## Deck-arms with a touched card or a difference (${shown.length} of ${rows.length})`, "", "| deck | arm | moved | cap | strict | loose | unattributed | play changed | play strict | play loose | play unattributed | ramp | draw | tutor | minor | declines | minor-only turns |", "|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|",
    ...shown.map((r) => `| ${r.deck} | ${r.arm} | ${pc(r.moved / r.games)} | ${prereg.capByDeckArm[`${r.deck}|${r.arm}`] === undefined ? "-" : pc(prereg.capByDeckArm[`${r.deck}|${r.arm}`]!)} | ${r.strict} | ${r.loose} | ${r.unattributed} | ${pc(r.play.changed / r.games)} | ${r.play.strict} | ${r.play.loose} | ${r.play.unattributed} | ${r.uses.ramp} | ${r.uses.draw} | ${r.uses.tutor} | ${r.uses.minor} | ${r.uses.declined} | ${r.uses.minorOnly} |`), ""];
}
