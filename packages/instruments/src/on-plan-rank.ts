/** FREE (Mongo read-only). THE ON-PLAN RANK CHECK (#1908): does the on-plan count order a deck's cards the way today's score does, and is it ever more than the edges?
 *
 *  Decks: the 71 calibration lists and the 206 precons, each through `analyzeDecklist()` as the frozen report runs them. Per non-commander card with an edge:
 *  E = distinct (partner, tag) pairs over its edges; P = the same, restricted to `isOnPlan(r, report.axis)`. rho = Spearman (Pearson on average ranks) against
 *  `CardSynergy.score`; the swap strength (`cardStrength`) is a second column. Changes no report and no score.
 *
 *  FAIL, and only these: F-a (P > E for a card; onPlan > edges for a pair, or for a matrix cell under its commander's plan) and F-b (rho(P, score) < 0.3 with an
 *  on-plan share >= 10%; owner ruling). Below 0.3 with share < 10% is a "narrow plan", an undefined rho is "undefined": neither fails.
 *
 *  Usage: npx tsx packages/instruments/src/on-plan-rank.ts [--only <deck id substring>] [--artifact <static dir>] [--decks-only | --matrix-only] [--workers N]
 *    default           the 277 decks, then F-a over the 131-commander sample of matrix-oracle.sample.json (recomputed by the matrix oracle, workers)
 *    --artifact DIR    F-a over EVERY `mx` cell of the built artifact in DIR instead of the sample; its `planTags` are the plans
 *    --only S          only the decks whose id contains S (a quick look)
 *    (exit 1 on any F-a or F-b failure) */
import { readFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { performance } from "node:perf_hooks";
import { calibrationDecks, preconDecks, type DeckInput } from "./frozen-snapshot-decks.js";
import { cardRows, checkFa, classifyDeck, deckRow, movers, summarise, type CardRow, type DeckRow } from "./on-plan-rank-core.js";

const { values } = parseArgs({
  options: {
    only: { type: "string" }, artifact: { type: "string" }, "decks-only": { type: "boolean", default: false }, "matrix-only": { type: "boolean", default: false }, workers: { type: "string" },
  },
  strict: true,
});
const fails: string[] = [];
const fmt = (x: number | null, d = 3): string => (x === null ? "  -  " : x.toFixed(d));

if (!values["matrix-only"]) {
  const { connect, loadConfig, mongoLookup } = await import("@edh-seer/data");
  const { createTagsLookup, DERIVE_VERSION } = await import("@edh-seer/tagger");
  const { loadTokenTags } = await import("@edh-seer/matcher");
  const { analyzeDecklist } = await import("@edh-seer/matcher/orchestrate");
  const { reportPlan } = await import("@edh-seer/matcher/on-plan");
  const { loadImpactWeights } = await import("@edh-seer/engine");
  const { versionDrift } = await import("./role-ratchet-core.js");
  const precons = JSON.parse(readFileSync("packages/data/precons.json", "utf8"));
  const store = await connect(loadConfig());
  const groups = await store.db.collection("cardTagsDerived").aggregate<{ _id: number | null; n: number }>([{ $group: { _id: "$deriveVersion", n: { $sum: 1 } } }]).toArray();
  const drift = versionDrift(groups, DERIVE_VERSION);
  if (drift.length > 0) {
    console.error(`cardTagsDerived is not at DERIVE_VERSION ${DERIVE_VERSION}: ${drift.map((g) => `v${g._id ?? "none"} x${g.n}`).join(", ")}. Re-run derive-corpus.`);
    await store.close();
    process.exit(1);
  }
  const lookup = mongoLookup(store), tagsLookup = createTagsLookup(store.db), tokenTags = await loadTokenTags(store.db);
  const textById = new Map((await store.db.collection<{ _id: string; oracleText?: string }>("tokens").find({}, { projection: { oracleText: 1 } }).toArray()).flatMap((t) => (t.oracleText ? [[t._id, t.oracleText] as const] : [])));
  const live = async () => ({
    lookup, tagsLookup, tokenTags, tokenArt: async () => new Map<string, string>(),
    tokenText: async (ids: string[]) => new Map(ids.flatMap((id) => (textById.has(id) ? [[id, textById.get(id)!] as const] : []))),
  });
  const all: DeckInput[] = [...calibrationDecks(), ...preconDecks(precons)];
  const decks = values.only ? all.filter((d) => d.id.includes(values.only!)) : all;
  const weights = loadImpactWeights();
  const t0 = performance.now();
  const deckRows: DeckRow[] = [];
  const allRows: CardRow[] = [];
  for (const [i, deck] of decks.entries()) {
    const { report } = await analyzeDecklist(deck.decklist, deck.commanders, live);
    const plan = reportPlan(report.axis ?? [], null)!;
    const { rows, pairViolations } = cardRows(deck.id, report, plan, weights);
    for (const v of checkFa(rows, pairViolations)) fails.push(`F-a ${v}`);
    deckRows.push(deckRow(deck.id, rows));
    allRows.push(...rows);
    if ((i + 1) % 20 === 0) console.error(`${i + 1}/${decks.length} decks, ${((performance.now() - t0) / 1000).toFixed(0)} s`);
  }
  await store.close();

  console.log(`on-plan rank, ${decks.length} decks, DERIVE_VERSION ${DERIVE_VERSION}, ${((performance.now() - t0) / 1000).toFixed(0)} s`);
  console.log("deck                                           n  rho(P,score) rho(E,score) rho(P,strength)  share  P=0  class");
  const classes = new Map<string, DeckRow[]>();
  for (const d of deckRows) {
    const c = classifyDeck(d);
    (classes.get(c) ?? classes.set(c, []).get(c)!).push(d);
    console.log(`${d.deck.padEnd(44)} ${String(d.n).padStart(4)}  ${fmt(d.rhoP).padStart(11)} ${fmt(d.rhoE).padStart(12)} ${fmt(d.rhoStrength).padStart(15)}  ${(d.share * 100).toFixed(1).padStart(5)}%  ${String(d.zeroP).padStart(3)}  ${c}`);
    if (c === "fail") fails.push(`F-b ${d.deck}: rho(P, score) ${fmt(d.rhoP)} < 0.3 with on-plan share ${(d.share * 100).toFixed(1)}% >= 10%`);
  }
  const s = summarise(deckRows);
  console.log(`\nrho(P, score) over ${s.defined} decks (${s.undefined} undefined): median ${fmt(s.median)}, 10th percentile ${fmt(s.p10)}, min ${fmt(s.min)}`);
  console.log(`rho(E, score): median ${fmt(s.medianE)}; on-plan share (sum P / sum E): median ${(s.medianShare * 100).toFixed(1)}%`);
  const under = deckRows.filter((d) => d.rhoP !== null && d.rhoP < 0.3);
  console.log(`decks under 0.3: ${under.length}; narrow plan ${classes.get("narrow plan")?.length ?? 0}; fail ${classes.get("fail")?.length ?? 0}; undefined ${classes.get("undefined")?.length ?? 0}`);
  for (const d of under) console.log(`  ${classifyDeck(d).padEnd(11)} ${d.deck}: rho ${fmt(d.rhoP)}, share ${(d.share * 100).toFixed(1)}%, n ${d.n}`);
  for (const d of classes.get("undefined") ?? []) console.log(`  undefined   ${d.deck}: n ${d.n}, sum P ${d.sumP}`);
  console.log(`\nthe 20 largest movers, |rank(P) - rank(score)| within the deck (ranks ascending, ties averaged):`);
  for (const m of movers(allRows, 20)) console.log(`  ${m.gap.toFixed(1).padStart(6)}  ${m.deck} / ${m.card}: P ${m.P} (rank ${m.rankP}), score ${m.score.toFixed(3)} (rank ${m.rankScore})`);
}

if (!values["decks-only"]) {
  const { checkMatrixCells: check } = await import("./on-plan-rank-core.js");
  let cells = 0, commanders = 0, noPlan = 0;
  if (values.artifact) {
    const { readBuiltRows } = await import("./on-plan-rank-build.js");
    for (const row of readBuiltRows(values.artifact)) {
      commanders++;
      if (row.planTags === undefined) { noPlan++; fails.push(`F-a ${row.commander}: a commander row with an mx and no planTags`); continue; }
      const r = check(row.commander, row.planTags, row.groups);
      cells += r.cells;
      for (const v of r.violations) fails.push(`F-a ${v}`);
    }
    console.log(`\nF-a over the artifact ${values.artifact}: ${commanders} commander rows, ${cells} mx cells checked, ${fails.filter((f) => f.startsWith("F-a") && f.includes("onPlan")).length} violations${noPlan ? `, ${noPlan} rows without planTags` : ""}`);
  } else {
    const { createPool, defaultWorkers } = await import("@edh-seer/data/parallel");
    const { commanderPlanTags } = await import("@edh-seer/matcher/commander-themes");
    const { loadPartnerCards } = await import("./matrix-oracle-load.js");
    const sample = JSON.parse(readFileSync("packages/instruments/src/matrix-oracle.sample.json", "utf8")) as { commanders: string[] };
    const workers = values.workers !== undefined ? Math.max(1, Number(values.workers)) : defaultWorkers();
    const tagsOf = new Map((await loadPartnerCards()).map((d) => [d.card.name, d.tags] as const));
    const pool = createPool<{ name: string }, { stat: { c: string }; cells: [string, string[], string[]][] }>(new URL("./matrix-oracle-worker.ts", import.meta.url), { workers, heapMb: 6144 });
    try {
      await pool.broadcast({ type: "init" });
      for (const r of await pool.map(sample.commanders.map((name) => ({ name })))) {
        commanders++;
        const out = check(r.stat.c, commanderPlanTags(tagsOf.get(r.stat.c) ?? undefined), r.cells.map(([, f, rr]) => ({ f, r: rr, n: 1 })));
        cells += out.cells;
        for (const v of out.violations) fails.push(`F-a ${v}`);
      }
    } finally { await pool.close(); }
    console.log(`\nF-a over the matrix oracle's ${commanders}-commander sample: ${cells} cells checked, ${fails.filter((f) => f.startsWith("F-a") && f.includes("onPlan")).length} violations`);
  }
}

for (const f of fails.slice(0, 40)) console.error(f);
console.log(fails.length === 0 ? "on-plan rank: no F-a, no F-b" : `on-plan rank: ${fails.length} failure(s)`);
process.exit(fails.length === 0 ? 0 : 1);
