/** THE G-MOVE INSTRUMENT OF THE CLAUSE FLIP, pure half (`sim-engine-move.ts --mode clauses`; E5b T5, #1993; spec section 5 "G-move", game-level attribution). No Mongo, no Node import.
 *  OLD = the product call with `clauses` off, NEW = `clauses: true`, both arms (greedy, held), per game, paired on the same seed and per-game streams.
 *
 *  A game MOVED when `compareRecords` finds any per-game record differing (the hand fingerprint at every turn included); `m.turn` is the first differing turn (0: only a per-game column differs).
 *  ATTRIBUTION: a moved game is STRICT when, at or before that turn, a run clause fired or resolved a step (`clauseTrace` `fire` / `step`), or a CHANGED card was cast (`clause-changed.ts`: decided per deck from the plans alone); LOOSE when a changed card was only in hand, on the battlefield or in the command zone by then; else UNATTRIBUTED. The gate is UNATTRIBUTED = 0.
 *  The pre-registration (`--prereg FILE`, written before the run by T6) holds the direction of each headline cell and two caps on the share of games that move. */
/** A headline cell: `cellsOf`'s shape with an id that also names the casts cell. */
export interface Cell { id: string; n: number; k?: number; sum?: number; sumSq?: number }

/** The first turn (1-indexed) each kind of event was traced in one game, 0 when none. `fired`: a run clause fired or resolved a step; `cast`: a changed card was cast; `seen`: a changed card was in hand, on the battlefield or in the command zone. */
export interface ClauseEvents { fired: number; cast: number; seen: number }
export type ClauseAttr = "strict" | "loose" | "unattributed";
const upTo = (first: number, turn: number): boolean => first > 0 && (turn === 0 || first <= turn);
export function clauseAttribution(e: ClauseEvents, turn: number): ClauseAttr {
  if (upTo(e.fired, turn) || upTo(e.cast, turn)) return "strict";
  return upTo(e.seen, turn) ? "loose" : "unattributed";
}

export type Direction = "up" | "down" | "either";
/** The headline cells, in the order they are reported: the ids `cellsOf` writes (the cells `--mode commit` and `--mode taps` compute) and the mean plain casts by T10 (a per-game mean, as a `Cell` with `sum`). */
export const CLAUSE_CELLS = ["casts/game T1-T10", "mana>=6@T6", "mean-cards@T8", "doNothing(a)@T4", "doNothing(a)@T8", "doNothing(b)@T4", "doNothing(b)@T8", "held-mana-up@T8", "lands-in-hand>=2@T5"] as const;
export interface Prereg { cells: Record<string, Direction>; capDeckArm: number; capTotal: number; /** Read and echoed, not evaluated: T5 defines no class. */ classes?: unknown }
export function parsePrereg(text: string): Prereg {
  const j = JSON.parse(text) as { cells?: Record<string, unknown>; capDeckArm?: unknown; capTotal?: unknown; classes?: unknown };
  if (j === null || typeof j !== "object" || j.cells === undefined || typeof j.cells !== "object") throw new Error("prereg: `cells` is missing");
  const cells: Record<string, Direction> = {};
  for (const [id, d] of Object.entries(j.cells)) {
    if (!(CLAUSE_CELLS as readonly string[]).includes(id)) throw new Error(`prereg: unknown cell ${JSON.stringify(id)} (cells: ${CLAUSE_CELLS.join(", ")})`);
    if (d !== "up" && d !== "down" && d !== "either") throw new Error(`prereg: cell ${id} has direction ${JSON.stringify(d)}; it must be "up", "down" or "either"`);
    cells[id] = d;
  }
  for (const k of ["capDeckArm", "capTotal"] as const) if (typeof j[k] !== "number" || !(j[k] as number >= 0)) throw new Error(`prereg: \`${k}\` must be a number >= 0`);
  return { cells, capDeckArm: j.capDeckArm as number, capTotal: j.capTotal as number, ...(j.classes !== undefined ? { classes: j.classes } : {}) };
}

export interface CellStat { id: string; old: number; now: number; delta: number; se: number }
const rate = (c: Cell): number => (c.k !== undefined ? c.k / c.n : c.sum! / c.n);
const varOf = (c: Cell): number => {
  if (c.k !== undefined) { const p = c.k / c.n; return p * (1 - p); }
  return c.n < 2 ? 0 : Math.max(0, (c.sumSq! - (c.sum! * c.sum!) / c.n) / (c.n - 1));
};
/** NEW - OLD of one cell and its standard error (two samples, as `zProp` / `zWelch`: the games are paired, so this is the conservative one). */
export function cellStat(old: Cell, now: Cell): CellStat {
  return { id: old.id, old: rate(old), now: rate(now), delta: rate(now) - rate(old), se: Math.sqrt(varOf(old) / old.n + varOf(now) / now.n) };
}
export type CellVerdict = "ok" | "MISS" | "reported";
/** A MISS is a move against the registered direction by more than 2 standard errors. No registered direction (no file, or the cell not in it): reported. */
export function cellVerdict(dir: Direction | undefined, delta: number, se: number): CellVerdict {
  if (dir === undefined) return "reported";
  if (dir === "up") return delta < 0 && -delta > 2 * se ? "MISS" : "ok";
  if (dir === "down") return delta > 0 && delta > 2 * se ? "MISS" : "ok";
  return "ok";
}
const addCell = (a: Cell | undefined, b: Cell): Cell => (a === undefined ? { ...b } : { id: b.id, n: a.n + b.n, ...(b.k !== undefined ? { k: a.k! + b.k } : { sum: a.sum! + b.sum!, sumSq: a.sumSq! + b.sumSq! }) });

export interface ClausesRow {
  deck: string; arm: "greedy" | "held"; games: number; moved: number; strict: number; loose: number; unattributed: number; firstUnattributed: { trial: number; turn: number; check: string }[];
  /** Games in which a run clause fired or resolved a step (NEW). */ fired: number;
  /** The size of the deck's changed set (`clause-changed.ts`). */ changedCount: number;
  cellsOld: Cell[]; cellsNew: Cell[]; oldMs: number; newMs: number;
}
export interface ClausesGate { name: string; pass: boolean; detail: string }
export interface PooledCell extends CellStat { dir: Direction | undefined; verdict: CellVerdict }
export interface ClausesVerdict { pass: boolean; gated: boolean; gates: ClausesGate[]; pooled: PooledCell[]; deckMisses: { deck: string; arm: string; cell: PooledCell }[]; emptyMoved: string[]; totals: { games: number; moved: number; strict: number; loose: number; unattributed: number }; lines: string[] }
const pc = (x: number): string => `${(100 * x).toFixed(2)}%`;
const sg = (x: number): string => (x >= 0 ? "+" : "") + x.toFixed(4);
const pool = (rows: readonly ClausesRow[], which: "cellsOld" | "cellsNew"): Map<string, Cell> => {
  const m = new Map<string, Cell>();
  for (const r of rows) for (const c of r[which]) m.set(c.id, addCell(m.get(c.id), c));
  return m;
};
const statsOf = (rows: readonly ClausesRow[], prereg: Prereg | undefined): PooledCell[] => {
  const o = pool(rows, "cellsOld"), n = pool(rows, "cellsNew");
  return CLAUSE_CELLS.filter((id) => o.has(id) && n.has(id)).map((id) => { const s = cellStat(o.get(id)!, n.get(id)!); const dir = prereg?.cells[id]; return { ...s, dir, verdict: cellVerdict(dir, s.delta, s.se) }; });
};
export function evaluateClauses(rows: readonly ClausesRow[], prereg: Prereg | undefined): ClausesVerdict {
  const sum = (f: (r: ClausesRow) => number): number => rows.reduce((a, r) => a + f(r), 0);
  const totals = { games: sum((r) => r.games), moved: sum((r) => r.moved), strict: sum((r) => r.strict), loose: sum((r) => r.loose), unattributed: sum((r) => r.unattributed) };
  const gates: ClausesGate[] = [{ name: "UNATTRIBUTED = 0: every moved game holds a fired clause, a cast changed card (strict) or a changed card in hand, on the battlefield or in the command zone (loose) at or before its first differing turn", pass: totals.unattributed === 0, detail: `${rows.length} deck-arm(s); moved ${totals.moved}; strict ${totals.strict}; loose only ${totals.loose}; UNATTRIBUTED ${totals.unattributed}` }];
  const pooled = statsOf(rows, prereg);
  const emptyMoved = rows.filter((r) => r.moved > 0 && r.changedCount === 0).map((r) => `${r.deck} [${r.arm}]`);
  const deckMisses: ClausesVerdict["deckMisses"] = [];
  if (prereg !== undefined) {
    const over = rows.filter((r) => r.moved / r.games > prereg.capDeckArm);
    gates.push({ name: `deck-arm moved share <= capDeckArm ${pc(prereg.capDeckArm)}`, pass: over.length === 0, detail: `${over.length} over${over.length > 0 ? `: ${over.slice(0, 10).map((r) => `${r.deck} [${r.arm}] ${pc(r.moved / r.games)}`).join("; ")}` : ""}` });
    const share = totals.games === 0 ? 0 : totals.moved / totals.games;
    gates.push({ name: `total moved share <= capTotal ${pc(prereg.capTotal)}`, pass: share <= prereg.capTotal, detail: `${totals.moved} of ${totals.games} = ${pc(share)}` });
    const misses = pooled.filter((c) => c.verdict === "MISS");
    gates.push({ name: "pooled headline cells: no move against the registered direction by more than 2 se", pass: misses.length === 0, detail: `${misses.length} MISS${misses.length > 0 ? `: ${misses.map((c) => `${c.id} (${c.dir}) ${sg(c.delta)} se ${c.se.toFixed(4)}`).join("; ")}` : ""}` });
    for (const r of rows) for (const c of statsOf([r], prereg)) if (c.verdict === "MISS") deckMisses.push({ deck: r.deck, arm: r.arm, cell: c });
  }
  const lines: string[] = [];
  if (prereg === undefined) lines.push("NOT THE GATE (no pre-registration): every cell reported, none gated; only UNATTRIBUTED = 0 is checked");
  for (const g of gates) lines.push(`gate ${g.pass ? "PASS" : "MISS"}: ${g.name}: ${g.detail}`);
  for (const c of pooled) lines.push(`cell ${c.id.padEnd(20)} ${prereg === undefined ? "-     " : (c.dir ?? "-").padEnd(6)} OLD ${c.old.toFixed(4)} NEW ${c.now.toFixed(4)} ${sg(c.delta)} (se ${c.se.toFixed(4)}) ${c.verdict}`);
  if (deckMisses.length > 0) lines.push(`per deck-arm moves against a direction by more than 2 se (reported, not gated): ${deckMisses.length}`);
  if (emptyMoved.length > 0) lines.push(`decks with an EMPTY changed set that moved games (unattributed by construction unless a clause fired): ${emptyMoved.length}: ${emptyMoved.slice(0, 10).join("; ")}`);
  for (const r of rows) for (const u of r.firstUnattributed.slice(0, 3)) lines.push(`  UNATTRIBUTED ${r.deck} [${r.arm}] trial ${u.trial} first turn ${u.turn} (${u.check})`);
  return { pass: gates.every((g) => g.pass), gated: prereg !== undefined, gates, pooled, deckMisses, emptyMoved, totals, lines };
}

/** The move table: per deck-arm the headline cells OLD -> NEW, the pooled row, the attribution counts and the failures. Decks that moved no game and changed nothing are summarised, not listed. */
export function clausesMarkdown(v: ClausesVerdict, commit: string, rows: readonly ClausesRow[]): string[] {
  const ids = CLAUSE_CELLS;
  const cellsOf = (r: ClausesRow): string => ids.map((id) => { const o = r.cellsOld.find((c) => c.id === id), n = r.cellsNew.find((c) => c.id === id); return o === undefined || n === undefined ? "-" : `${rate(o).toFixed(3)} -> ${rate(n).toFixed(3)}`; }).join(" | ");
  const shown = rows.filter((r) => r.moved > 0 || r.changedCount > 0);
  const out = [`# E5b move: clauses off vs on (commit ${commit})`, "", "OLD = the product call, `clauses` off; NEW = `clauses: true`. Both arms, paired per game (same seed, per-game streams).", ""];
  if (!v.gated) out.push("**NOT THE GATE (no pre-registration).**", "");
  out.push("## Gates", "", ...v.gates.map((g) => `- ${g.pass ? "PASS" : "MISS"}: ${g.name}: ${g.detail}`), "");
  out.push("## Attribution", "", `Games ${v.totals.games}; moved ${v.totals.moved}; STRICT ${v.totals.strict}; LOOSE ${v.totals.loose}; UNATTRIBUTED ${v.totals.unattributed}.`, "");
  out.push("## Pooled headline cells (all deck-arms)", "", "| cell | registered | OLD | NEW | delta (se) | verdict |", "|---|---|---|---|---|---|", ...v.pooled.map((c) => `| ${c.id} | ${c.dir ?? "-"} | ${c.old.toFixed(4)} | ${c.now.toFixed(4)} | ${sg(c.delta)} (${c.se.toFixed(4)}) | ${c.verdict} |`), "");
  out.push(`## Per deck-arm (${shown.length} of ${rows.length} moved a game or hold a changed card)`, "", `| deck | arm | moved | strict | loose | UNATTRIBUTED | changed | ${ids.join(" | ")} |`, `|---|---|---|---|---|---|---|${ids.map(() => "---").join("|")}|`,
    ...shown.map((r) => `| ${r.deck} | ${r.arm} | ${r.moved} / ${r.games} | ${r.strict} | ${r.loose} | ${r.unattributed} | ${r.changedCount} | ${cellsOf(r)} |`), "");
  const bad = v.lines.filter((l) => l.includes("UNATTRIBUTED ") || l.startsWith("decks with an EMPTY") || l.startsWith("per deck-arm moves"));
  out.push("## Failures", "", ...(bad.length === 0 && v.pass ? ["none"] : [...v.gates.filter((g) => !g.pass).map((g) => `- ${g.name}: ${g.detail}`), ...bad.map((l) => `- ${l.trim()}`)]), "");
  return out;
}
