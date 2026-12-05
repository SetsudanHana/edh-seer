/** THE SAME-JOB SECTION AGAINST THE PRECON PAGE (#1958), over every precon:
 *
 *    npx tsx packages/instruments/src/same-job-check.ts [--static static-out] [--only <n substring>] [--show 5]
 *
 *  `--static` is a directory `build-static` wrote (default `static-out`), served to `StaticLookup` the way `build-precons.mts` serves it. For each precon in `packages/data/precons.json`:
 *   F1  the report's block with no pin (`sameJobOf` over the analysis's own lookup, as the section calls it) equals the precon page's block (`preconSuggestions` over the build's lookup, then
 *       `suggestionViews` with the page's `unpaged`), field by field and in order. A precon with no block on the page (null or no group) must have none in the report.
 *   F2  a pin (the plan's top tag, then an empty pin) changes only each row's on-plan figure and the order (`pinViolations`).
 *   F3  no candidate is a card of the deck or a commander, unpinned and pinned.
 *  Then the browser time per deck: the call plus `suggestionsFor`'s views, cold (the analysis's fresh lookup, as the browser has it) and warm (a pin change on the same lookup).
 *  Exit 1 on any failed falsifier. Free; reads files only.
 *
 *  The web code is imported by a computed path: `instruments` does not depend on `web` (and its `rootDir` is `src`), so the compiler is not asked to follow it. */
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { preconDecklist, type Precon } from "@edh-seer/data/precons";
import { pinOf } from "@edh-seer/matcher/deck-plan";
import { encodePlanPin } from "@edh-seer/matcher/on-plan";
import { slugOf } from "@edh-seer/matcher/slug";
import { StaticLookup } from "@edh-seer/matcher/static-lookup";
import { STATIC_BASE, staticFetch } from "./static-deck.js";
import { deckCardCandidates, firstDifference, pinViolations, spread, tally, gateFailures, type DeckResult, type GroupView } from "./same-job-check-core.js";

const { values } = parseArgs({ options: { static: { type: "string" }, only: { type: "string" }, show: { type: "string" } } });
const root = resolve(import.meta.dirname, "..", "..", "..");
const web = join(root, "packages", "web", "client", "src");
const load = async <T>(rel: string): Promise<T> => (await import(join(web, rel))) as T;

const { analyzeDeckStatic } = await load<{ analyzeDeckStatic: (d: string, c: string | undefined, base: string, f: typeof fetch) => Promise<{ report: { axis?: { tag: string; weight: number }[]; commanders: string[]; cards: { name: string; cardName?: string; isCommander?: boolean }[] } }> }>("api.static.ts");
const { lookupOf } = await load<{ lookupOf: (r: object) => unknown }>("lib/analysis-lookup.ts");
const { preconSuggestions } = await load<{ preconSuggestions: (l: unknown, d: unknown, c: readonly string[]) => Promise<unknown[] | null> }>("lib/precon-suggest-build.ts");
const { suggestionViews } = await load<{ suggestionViews: (g: unknown, unpaged: ReadonlySet<string>) => GroupView[] }>("lib/precon-suggestions.ts");
const { sameJobOf, deckNamesOf } = await load<{
  sameJobOf: (s: unknown, d: unknown, plan: unknown) => Promise<{ status: "unavailable" } | { status: "ready"; groups: GroupView[] }>;
  deckNamesOf: (d: unknown) => string[];
}>("next/same-job.ts");

const staticDir = resolve(values.static ?? join(root, "static-out"));
const lookup = new StaticLookup(STATIC_BASE, staticFetch(staticDir));
const index = await lookup.nameIndex();
if (index.length === 0) { console.error(`${staticDir} has no name index: build it with build-static first`); process.exit(2); }
const paged = { names: new Set(index.map((e) => e.name)), slugs: new Set(index.map((e) => e.slug)) };
const precons = (JSON.parse(readFileSync(join(root, "packages", "data", "precons.json"), "utf8")) as Precon[]).filter((p) => !values.only || p.name.includes(values.only));
const show = Number(values.show ?? 5);

const f1: DeckResult[] = [], f2: DeckResult[] = [], f3: DeckResult[] = [];
const cold: number[] = [], warm: number[] = [];
let swapped = 0, unavailable = 0, noBlock = 0, failed = 0;
for (const p of precons) {
  const id = `${p.name} (${p.setCode})`;
  try {
    const data = await analyzeDeckStatic(preconDecklist(p), p.commanders.join("\n"), STATIC_BASE, staticFetch(staticDir));
    const used = lookupOf(data);
    if (!used) throw new Error("the analysis left no lookup");
    // THE PRECON PAGE'S BLOCK, as build-precons writes it and the page renders it.
    const block = await preconSuggestions(lookup, data, p.commanders);
    const unpaged = new Set([...new Set(p.cards.map((c) => c.name))].filter((n) => !paged.names.has(n) && !paged.slugs.has(slugOf(n))));
    const precon = block && block.length > 0 ? suggestionViews(block, unpaged) : [];
    if (precon.length === 0) noBlock++;
    // THE REPORT'S BLOCK, no pin, on the analysis's own lookup, timed cold.
    const unpinned = pinOf(data.report as never, "");
    let t = performance.now();
    const base = await sameJobOf(used, data, unpinned.plan);
    cold.push(performance.now() - t);
    if (base.status !== "ready") unavailable++;
    const reportViews = base.status === "ready" ? base.groups : [];
    f1.push({ id, difference: firstDifference(precon, reportViews), empty: precon.length === 0 && reportViews.length === 0 });
    // F2 and F3 over two pins.
    const top = [...(data.report.axis ?? [])].filter((a) => a.weight > 0).sort((a, b) => b.weight - a.weight || (a.tag < b.tag ? -1 : 1))[0]?.tag;
    const deck = new Set(deckNamesOf(data));
    for (const c of data.report.cards) deck.add(c.name);
    const commanders = [...p.commanders, ...data.report.commanders];
    const own = deckCardCandidates(reportViews, deck, commanders);
    const problems: string[] = [];
    const violations: string[] = [];
    if (own.length > 0) problems.push(`unpinned: ${own.join("; ")}`);
    for (const [label, search] of [["top tag", top ? `?${encodePlanPin([top])}` : null], ["empty pin", "?plan="]] as const) {
      if (search === null) continue;
      t = performance.now();
      const r = await sameJobOf(used, data, pinOf(data.report as never, search).plan);
      warm.push(performance.now() - t);
      const views = r.status === "ready" ? r.groups : [];
      const hit = deckCardCandidates(views, deck, commanders);
      if (hit.length > 0) problems.push(`${label}: ${hit.join("; ")}`);
      if (r.status !== base.status) { violations.push(`${label}: ${base.status} then ${r.status}`); continue; }
      const v = pinViolations(reportViews, views);
      swapped += v.swapped;
      if (v.violations.length > 0) violations.push(`${label}: ${v.violations[0]}`);
    }
    f2.push({ id, difference: violations.length > 0 ? violations[0]! : null });
    f3.push({ id, difference: problems.length > 0 ? problems[0]! : null });
  } catch (err) {
    failed++;
    const message = `${id}: ${(err as Error).message}`;
    console.log(`ERROR ${message}`);
    for (const f of [f1, f2, f3]) f.push({ id, difference: `error: ${(err as Error).message}` });
  }
}

const ms = (n: number) => `${n.toFixed(1)} ms`;
const line = (name: string, rows: DeckResult[]) => {
  const t = tally(rows, show);
  console.log(`${name}: compared ${t.compared}, identical ${t.identical}, different ${t.different}`);
  for (const d of t.first) console.log(`  ${d}`);
  return t;
};
console.log(`same-job check over ${precons.length} precons, ${staticDir}; precons with no block on the page ${noBlock}, report unavailable ${unavailable}, errors ${failed}`);
const t1 = line("F1 report block (no pin) equals the precon page's block", f1);
const t2 = line("F2 a pin moves only the on-plan figure and the order", f2);
const t3 = line("F3 no candidate is a deck card or a commander", f3);
console.log(`  (the cap let ${swapped} candidates in or out across the pins: counted, the order's consequence)`);
const c = spread(cold), w = spread(warm);
console.log(`browser time per deck, cold (fresh lookup, files not network): n ${c.n}, median ${ms(c.median)}, p90 ${ms(c.p90)}, max ${ms(c.max)}`);
console.log(`browser time per pin change, warm (same lookup): n ${w.n}, median ${ms(w.median)}, p90 ${ms(w.p90)}, max ${ms(w.max)}`);
const why = gateFailures({ compared: t1.compared, different: t1.different + t2.different + t3.different, noBlock, unavailable, errors: failed });
console.log(why.length === 0 ? "PASS" : `FAIL: ${why.join("; ")}`);
process.exit(why.length === 0 ? 0 : 1);
