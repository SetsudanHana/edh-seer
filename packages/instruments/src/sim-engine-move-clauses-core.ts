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

/** THE EXPOSED GATE (E5b T6b): a moved game is UNEXPOSED when it holds no STRICT event (`fired`, `cast`) at or before its first differing turn AND no touched card (a changed card or a card the flag-on plan runs a clause of: `sim-engine-move-exposure-core.ts`) first seen by the turn after the divergence (`turn + 1`: `observe` lags a turn, and a card first seen after the divergence cannot have caused it; after it the flag-on `drawn` is no longer the flag-off game's). Turn 0 (only a per-game column differs): the window is 1..10. `touched` is the first turn (0: never) the NOW run saw one, read as the T6 count reads it. */
export function isUnexposed(e: { fired: number; cast: number; touched: number }, turn: number): boolean {
  if (upTo(e.fired, turn) || upTo(e.cast, turn)) return false;
  const last = turn === 0 ? 10 : Math.min(10, turn + 1);
  return !(e.touched >= 1 && e.touched <= last);
}

export type Direction = "up" | "down" | "either";
/** The headline cells, in the order they are reported: the ids `cellsOf` writes (the cells `--mode commit` and `--mode taps` compute) and the mean plain casts by T10 (a per-game mean, as a `Cell` with `sum`). */
export const CLAUSE_CELLS = ["casts/game T1-T10", "mana>=6@T6", "mean-cards@T8", "doNothing(a)@T4", "doNothing(a)@T8", "doNothing(b)@T4", "doNothing(b)@T8", "held-mana-up@T8", "lands-in-hand>=2@T5"] as const;
export interface Prereg { cells: Record<string, Direction>; /** The one cap for every deck-arm: used ONLY when `capByDeckArm` is absent. */ capDeckArm?: number; /** E5b T6b: each deck-arm's own cap, keyed `"<deck>|<arm>"`. When present a deck-arm missing from it FAILS the gate (no default, so a typo cannot pass). */ capByDeckArm?: Record<string, number>; capTotal: number; /** Read and echoed, not evaluated: T5 defines no class. */ classes?: unknown }
export function parsePrereg(text: string): Prereg {
  const j = JSON.parse(text) as { cells?: Record<string, unknown>; capDeckArm?: unknown; capByDeckArm?: unknown; capTotal?: unknown; classes?: unknown };
  if (j === null || typeof j !== "object" || j.cells === undefined || typeof j.cells !== "object") throw new Error("prereg: `cells` is missing");
  const cells: Record<string, Direction> = {};
  for (const [id, d] of Object.entries(j.cells)) {
    if (!(CLAUSE_CELLS as readonly string[]).includes(id)) throw new Error(`prereg: unknown cell ${JSON.stringify(id)} (cells: ${CLAUSE_CELLS.join(", ")})`);
    if (d !== "up" && d !== "down" && d !== "either") throw new Error(`prereg: cell ${id} has direction ${JSON.stringify(d)}; it must be "up", "down" or "either"`);
    cells[id] = d;
  }
  const missing = CLAUSE_CELLS.filter((id) => cells[id] === undefined);
  if (missing.length > 0) throw new Error(`prereg: \`cells\` does not name ${missing.join(", ")}; every headline cell needs a direction ("either" is the explicit opt-out)`);
  let capByDeckArm: Record<string, number> | undefined;
  if (j.capByDeckArm !== undefined) {
    if (j.capByDeckArm === null || typeof j.capByDeckArm !== "object" || Array.isArray(j.capByDeckArm)) throw new Error("prereg: `capByDeckArm` must be an object of \"<deck>|<arm>\" -> number");
    capByDeckArm = {};
    for (const [key, v] of Object.entries(j.capByDeckArm)) {
      const arm = key.slice(key.lastIndexOf("|") + 1);
      if (!key.includes("|") || (arm !== "greedy" && arm !== "held")) throw new Error(`prereg: capByDeckArm key ${JSON.stringify(key)} is not "<deck>|greedy" or "<deck>|held"`);
      if (typeof v !== "number" || !(v >= 0 && v <= 1)) throw new Error(`prereg: capByDeckArm[${JSON.stringify(key)}] must be a number in [0, 1]`);
      capByDeckArm[key] = v;
    }
  }
  const need = capByDeckArm === undefined ? (["capDeckArm", "capTotal"] as const) : (["capTotal"] as const);
  for (const k of need) if (typeof j[k] !== "number" || !(j[k] as number >= 0)) throw new Error(`prereg: \`${k}\` must be a number >= 0`);
  return { cells, ...(typeof j.capDeckArm === "number" ? { capDeckArm: j.capDeckArm } : {}), ...(capByDeckArm !== undefined ? { capByDeckArm } : {}), capTotal: j.capTotal as number, ...(j.classes !== undefined ? { classes: j.classes } : {}) };
}

export interface CellStat { id: string; old: number; now: number; delta: number; se: number }
const rate = (c: Cell): number => (c.k !== undefined ? c.k / c.n : c.sum! / c.n);
/** The paired sums of one cell over some games: n, the sum of NEW - OLD and the sum of its squares. Their pooled mean and standard error are `pairedStats`' over the concatenated games (a test pins it), without carrying every game. */
export interface PairedSums { n: number; sumD: number; sumD2: number }
export function pairedSumsOf(old: readonly number[], now: readonly number[]): PairedSums {
  const n = Math.min(old.length, now.length);
  let sumD = 0, sumD2 = 0;
  for (let i = 0; i < n; i++) { const d = now[i]! - old[i]!; sumD += d; sumD2 += d * d; }
  return { n, sumD, sumD2 };
}
/** `pairedStats`' mean and standard error (sample variance, n - 1), from the sums. */
export function pairedFromSums(p: PairedSums): { n: number; mean: number; se: number } {
  if (p.n === 0) return { n: 0, mean: 0, se: 0 };
  const mean = p.sumD / p.n;
  const ss = Math.max(0, p.sumD2 - p.sumD * p.sumD / p.n);
  return { n: p.n, mean, se: p.n < 2 ? 0 : Math.sqrt(ss / (p.n - 1) / p.n) };
}
/** The lower median of a histogram indexed by value. */
export function medianOfHist(h: readonly number[]): number {
  const total = h.reduce((a, b) => a + b, 0);
  let cum = 0;
  for (let v = 0; v < h.length; v++) { cum += h[v]!; if (cum * 2 >= total && total > 0) return v; }
  return 0;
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
  /** E5b T6b: moved games with no STRICT event by the first differing turn and no touched card seen in T1..T10 (`isUnexposed`); the gate is 0. */ unexposed: number; firstUnexposed: { trial: number; turn: number; check: string }[];
  /** Games in which a run clause fired or resolved a step (NEW). */ fired: number;
  /** The size of the deck's changed set (`clause-changed.ts`). */ changedCount: number;
  /** Moved games that are STRICT by a changed-card-only reading: a firing whose clause belongs to a card of the changed set, or a changed card cast (a fire of an unchanged card does not count). */ strictChangedOnly: number;
  /** THE BASE RATE: the UNMOVED games `clauseAttribution` would mark strict, or loose (not strict), read at the end of the game (turn 10: every traced event counts), and the games it is read over; `baseStrictChangedOnly` is the strict count with the changed-card-only reading. A moved game's attribution means little if most unmoved games would be attributed too. */
  unmoved: number; baseStrict: number; baseLoose: number; baseStrictChangedOnly: number;
  /** Per headline cell the paired sums of NEW - OLD over the deck-arm's games. */ paired: Record<string, PairedSums>;
  /** The T8 cards-available histogram, OLD and NEW (index = cards). */ cardsHistOld: number[]; cardsHistNew: number[];
  cellsOld: Cell[]; cellsNew: Cell[]; oldMs: number; newMs: number;
}
export interface ClausesGate { name: string; pass: boolean; detail: string }
export interface PooledCell extends CellStat { dir: Direction | undefined; verdict: CellVerdict }
export interface Totals { games: number; moved: number; strict: number; loose: number; unattributed: number; unexposed: number; strictChangedOnly: number; unmoved: number; baseStrict: number; baseLoose: number; baseStrictChangedOnly: number }
export interface ClausesVerdict { pass: boolean; gated: boolean; gates: ClausesGate[]; pooled: PooledCell[]; deckMisses: { deck: string; arm: string; cell: PooledCell }[]; emptyMoved: string[]; totals: Totals; lines: string[] }
const pc = (x: number): string => `${(100 * x).toFixed(2)}%`;
const sg = (x: number): string => (x >= 0 ? "+" : "") + x.toFixed(4);
const pool = (rows: readonly ClausesRow[], which: "cellsOld" | "cellsNew"): Map<string, Cell> => {
  const m = new Map<string, Cell>();
  for (const r of rows) for (const c of r[which]) m.set(c.id, addCell(m.get(c.id), c));
  return m;
};
const sumHist = (rows: readonly ClausesRow[], which: "cardsHistOld" | "cardsHistNew"): number[] => { const h: number[] = []; for (const r of rows) r[which].forEach((v, i) => { h[i] = (h[i] ?? 0) + v; }); return h; };
/** The pooled cells: OLD and NEW are the pooled rates, the delta and its standard error are PAIRED (`pairedStats` from the per-game sums, pooled over the deck-arms). The median is reported only. */
const statsOf = (rows: readonly ClausesRow[], prereg: Prereg | undefined): PooledCell[] => {
  const o = pool(rows, "cellsOld"), n = pool(rows, "cellsNew");
  const out: PooledCell[] = CLAUSE_CELLS.filter((id) => o.has(id) && n.has(id)).map((id) => {
    const sums: PairedSums = { n: 0, sumD: 0, sumD2: 0 };
    for (const r of rows) { const p = r.paired[id]; if (p !== undefined) { sums.n += p.n; sums.sumD += p.sumD; sums.sumD2 += p.sumD2; } }
    const ps = pairedFromSums(sums);
    const dir = prereg?.cells[id];
    return { id, old: rate(o.get(id)!), now: rate(n.get(id)!), delta: ps.mean, se: ps.se, dir, verdict: cellVerdict(dir, ps.mean, ps.se) };
  });
  const ho = sumHist(rows, "cardsHistOld"), hn = sumHist(rows, "cardsHistNew");
  if (ho.length > 0 && hn.length > 0) { const a = medianOfHist(ho), b = medianOfHist(hn); out.push({ id: "median-cards@T8", old: a, now: b, delta: b - a, se: 0, dir: undefined, verdict: "reported" }); }
  return out;
};
/** The base rate line: of the UNMOVED games, the share the attribution would mark strict or loose by the end of the game (turn 10), beside the moved games' own shares. */
export const baseLine = (t: Totals): string => `base rate (unmoved games the attribution would mark, read at turn 10): strict ${t.baseStrict} / ${t.unmoved} = ${pc(t.unmoved === 0 ? 0 : t.baseStrict / t.unmoved)} (changed-card-only ${t.baseStrictChangedOnly} = ${pc(t.unmoved === 0 ? 0 : t.baseStrictChangedOnly / t.unmoved)}), loose ${t.baseLoose} = ${pc(t.unmoved === 0 ? 0 : t.baseLoose / t.unmoved)}; moved games: strict ${t.strict} / ${t.moved} (changed-card-only ${t.strictChangedOnly}), loose ${t.loose}`;
export function evaluateClauses(rows: readonly ClausesRow[], prereg: Prereg | undefined): ClausesVerdict {
  const sum = (f: (r: ClausesRow) => number): number => rows.reduce((a, r) => a + f(r), 0);
  const totals: Totals = { games: sum((r) => r.games), moved: sum((r) => r.moved), strict: sum((r) => r.strict), loose: sum((r) => r.loose), unattributed: sum((r) => r.unattributed), unexposed: sum((r) => r.unexposed), strictChangedOnly: sum((r) => r.strictChangedOnly), unmoved: sum((r) => r.unmoved), baseStrict: sum((r) => r.baseStrict), baseLoose: sum((r) => r.baseLoose), baseStrictChangedOnly: sum((r) => r.baseStrictChangedOnly) };
  const gates: ClausesGate[] = [{ name: "UNATTRIBUTED = 0: every moved game holds a fired clause, a cast changed card (strict) or a changed card in hand, on the battlefield or in the command zone (loose) at or before its first differing turn", pass: totals.unattributed === 0, detail: `${rows.length} deck-arm(s); moved ${totals.moved}; strict ${totals.strict} (changed-card-only ${totals.strictChangedOnly}); loose only ${totals.loose}; UNATTRIBUTED ${totals.unattributed}` }];
  gates.push({ name: "UNEXPOSED = 0: every moved game has a STRICT event by its first differing turn or a touched card seen by the turn after it (the exposed set the cap was drawn from)", pass: totals.unexposed === 0, detail: `moved ${totals.moved}; UNEXPOSED ${totals.unexposed}` });
  const pooled = statsOf(rows, prereg);
  const emptyMoved = rows.filter((r) => r.moved > 0 && r.changedCount === 0).map((r) => `${r.deck} [${r.arm}]`);
  const deckMisses: ClausesVerdict["deckMisses"] = [];
  if (prereg !== undefined) {
    const by = prereg.capByDeckArm;
    const capOf = (r: ClausesRow): number | undefined => (by !== undefined ? by[`${r.deck}|${r.arm}`] : prereg.capDeckArm);
    const over = rows.filter((r) => { const c = capOf(r); return c === undefined || r.moved / r.games > c; });
    const show = (r: ClausesRow): string => { const c = capOf(r); return c === undefined ? `${r.deck} [${r.arm}] NO CAP in the pre-registration` : `${r.deck} [${r.arm}] ${pc(r.moved / r.games)} > ${pc(c)}`; };
    gates.push({ name: by !== undefined ? "deck-arm moved share <= its own cap (a deck-arm missing from capByDeckArm fails)" : `deck-arm moved share <= capDeckArm ${pc(prereg.capDeckArm ?? 0)}`, pass: over.length === 0, detail: `${over.length} over${over.length > 0 ? `: ${over.slice(0, 10).map(show).join("; ")}` : ""}` });
    const share = totals.games === 0 ? 0 : totals.moved / totals.games;
    gates.push({ name: `total moved share <= capTotal ${pc(prereg.capTotal)}`, pass: share <= prereg.capTotal, detail: `${totals.moved} of ${totals.games} = ${pc(share)}` });
    const misses = pooled.filter((c) => c.verdict === "MISS");
    gates.push({ name: "pooled headline cells: no move against the registered direction by more than 2 se", pass: misses.length === 0, detail: `${misses.length} MISS${misses.length > 0 ? `: ${misses.map((c) => `${c.id} (${c.dir}) ${sg(c.delta)} se ${c.se.toFixed(4)}`).join("; ")}` : ""}` });
    for (const r of rows) for (const c of statsOf([r], prereg)) if (c.verdict === "MISS") deckMisses.push({ deck: r.deck, arm: r.arm, cell: c });
  }
  const lines: string[] = [];
  if (prereg === undefined) lines.push("NOT THE GATE (no pre-registration): every cell reported, none gated; only UNATTRIBUTED = 0 and UNEXPOSED = 0 are checked");
  for (const g of gates) lines.push(`gate ${g.pass ? "PASS" : "MISS"}: ${g.name}: ${g.detail}`);
  lines.push(baseLine(totals));
  for (const c of pooled) lines.push(`cell ${c.id.padEnd(20)} ${prereg === undefined ? "-     " : (c.dir ?? "-").padEnd(6)} OLD ${c.old.toFixed(4)} NEW ${c.now.toFixed(4)} ${sg(c.delta)} (se ${c.se.toFixed(4)}) ${c.verdict}`);
  if (deckMisses.length > 0) lines.push(`per deck-arm moves against a direction by more than 2 se (reported, not gated): ${deckMisses.length}`);
  if (emptyMoved.length > 0) lines.push(`decks with an EMPTY changed set that moved games (unattributed by construction unless a clause fired): ${emptyMoved.length}: ${emptyMoved.slice(0, 10).join("; ")}`);
  for (const r of rows) for (const u of r.firstUnattributed.slice(0, 3)) lines.push(`  UNATTRIBUTED ${r.deck} [${r.arm}] trial ${u.trial} first turn ${u.turn} (${u.check})`);
  for (const r of rows) for (const u of r.firstUnexposed.slice(0, 3)) lines.push(`  UNEXPOSED ${r.deck} [${r.arm}] trial ${u.trial} first turn ${u.turn} (${u.check})`);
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
  out.push("## Attribution", "", `Games ${v.totals.games}; moved ${v.totals.moved}; STRICT ${v.totals.strict} (changed-card-only ${v.totals.strictChangedOnly}); LOOSE ${v.totals.loose}; UNATTRIBUTED ${v.totals.unattributed}; UNEXPOSED ${v.totals.unexposed}.`, "", baseLine(v.totals), "");
  out.push("## Pooled headline cells (all deck-arms)", "", "| cell | registered | OLD | NEW | delta (se) | verdict |", "|---|---|---|---|---|---|", ...v.pooled.map((c) => `| ${c.id} | ${c.dir ?? "-"} | ${c.old.toFixed(4)} | ${c.now.toFixed(4)} | ${sg(c.delta)} (${c.se.toFixed(4)}) | ${c.verdict} |`), "");
  out.push(`## Per deck-arm (${shown.length} of ${rows.length} moved a game or hold a changed card)`, "", `| deck | arm | moved | strict | strict (changed-only) | loose | UNATTRIBUTED | UNEXPOSED | base strict / unmoved | base loose | changed | ${ids.join(" | ")} |`, `|---|---|---|---|---|---|---|---|---|---|---|${ids.map(() => "---").join("|")}|`,
    ...shown.map((r) => `| ${r.deck} | ${r.arm} | ${r.moved} / ${r.games} | ${r.strict} | ${r.strictChangedOnly} | ${r.loose} | ${r.unattributed} | ${r.unexposed} | ${r.baseStrict} / ${r.unmoved} | ${r.baseLoose} | ${r.changedCount} | ${cellsOf(r)} |`), "");
  const bad = v.lines.filter((l) => l.includes("UNATTRIBUTED ") || l.includes("UNEXPOSED ") || l.startsWith("decks with an EMPTY") || l.startsWith("per deck-arm moves"));
  out.push("## Failures", "", ...(bad.length === 0 && v.pass ? ["none"] : [...v.gates.filter((g) => !g.pass).map((g) => `- ${g.name}: ${g.detail}`), ...bad.map((l) => `- ${l.trim()}`)]), "");
  return out;
}
