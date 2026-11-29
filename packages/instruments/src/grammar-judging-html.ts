/** The grammar judging sheet as one static page (#1856). Disputes first, then the rest; each card shows the printed text beside the two readings. */
import { esc } from "./rejudge-sheet-html.js";
import type { Bar, VerdictEntry } from "./grammar-judging-core.js";

export interface JudgingRow {
  oracleId: string; name: string; typeLine: string; oracleText: string; group: string;
  grammar: string[]; model: string[]; verdict: null;
}

const list = (items: readonly string[]): string => items.length === 0 ? `<p class="none">(no abilities)</p>` : `<ul>${items.map((i) => `<li>${esc(i)}</li>`).join("")}</ul>`;

function card(r: JudgingRow, v: VerdictEntry | undefined, dispute: boolean): string {
  const badge = v === undefined ? `<span class="v unjudged">unjudged</span>` : `<span class="v ${esc(v.verdict)}">${esc(v.verdict)}${v.uncertain ? " (uncertain)" : ""}</span>`;
  return `<section class="card${dispute ? " dispute" : ""}" id="${esc(r.oracleId)}">
<h3>${esc(r.name)} ${badge}</h3><p class="type">${esc(r.typeLine)}</p>
<div class="oracle">${esc(r.oracleText).split("\n").map((l) => `<p>${l}</p>`).join("")}</div>
<div class="cols"><div><h4>grammar</h4>${list(r.grammar)}</div><div><h4>model</h4>${list(r.model)}</div></div>
<p class="group">differ group: ${esc(r.group)}</p>${v ? `<p class="reason">${esc(v.reason)}</p>` : ""}</section>`;
}

export function renderJudgingSheet(rows: readonly JudgingRow[], verdicts: Readonly<Record<string, VerdictEntry>>, disputeIds: ReadonlySet<string>, bar: Bar): string {
  const disputes = rows.filter((r) => disputeIds.has(r.oracleId)), rest = rows.filter((r) => !disputeIds.has(r.oracleId));
  const barText = bar.judged === 0 ? "nothing judged yet" : `${bar.correct} of ${bar.judged} correct: ${bar.rate.toFixed(1)}% [${bar.lower.toFixed(1)}, ${bar.upper.toFixed(1)}] ${bar.pass ? "PASS" : "FAIL"}`;
  return `<!doctype html><meta charset="utf-8"><title>Grammar correctness judging sheet</title>
<style>body{font:14px/1.4 system-ui;max-width:1000px;margin:2em auto;padding:0 1em}.card{border:1px solid #bbb;border-radius:6px;padding:.5em 1em;margin:1em 0}.dispute{border-color:#c33;background:#fff6f6}
.cols{display:grid;grid-template-columns:1fr 1fr;gap:1em}.oracle{background:#f4f4f4;padding:.3em .8em}.type,.group,.none{color:#666}.v{font-size:12px;padding:1px 6px;border-radius:8px;background:#ddd}
.model-right,.both-wrong{background:#f6c}.grammar-right,.both-right{background:#9d9}li{font:12px/1.4 ui-monospace,monospace;margin:.3em 0}</style>
<h1>Grammar correctness judging sheet</h1><p>${esc(barText)}</p><p>${disputes.length} dispute(s) first, then ${rest.length} other card(s).</p>
<h2>Disputes (${disputes.length})</h2>${disputes.map((r) => card(r, verdicts[r.oracleId], true)).join("\n")}
<h2>The rest (${rest.length})</h2>${rest.map((r) => card(r, verdicts[r.oracleId], false)).join("\n")}`;
}
