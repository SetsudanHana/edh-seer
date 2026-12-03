/** FREE (Mongo read-only; slow the first time). THE DECK-SUGGESTIONS FALSIFIER (#1919): F1, F2 and F3 over the 206 precons and the 71 calibration decks, each set reported on its own.
 *
 *  The rule is `suggestions.ts`'s: per job the deck holds, the deck's own cards with their counts and the "cards with an edge to your commander" (same job, eligible, e >= 1, not in the
 *  deck), ordered p, e, shared key with any deck card of the job, then the tie-break. No comparison between cards, no claim. What is checked:
 *   F1 EXACTNESS     every shown row (deck rows and the first 5 candidates of every job group, every deck) is recomputed by BRUTE-FORCE `directedReasons` (+ `meldReason`), not from the matrix,
 *                    and the rule is re-checked on the recomputed counts: deck rows exactly the deck's cards of the job, candidates eligible, of the job, e >= 1, `sharesKey` right, order
 *                    non-increasing. Fails on 1 or more violations. On a fixed seeded sample of 20 decks per set, the UNCAPPED list must equal exactly every eligible edged same-job card
 *                    outside the deck, per brute force over all identity-legal role cards. Fails on 1 or more missing or extra.
 *   F2 INFORMATION   share of in-deck role cards with p >= 1 / the same share among identity-legal, read, commander-legal role cards outside the deck. Fails below 1.3 on either set.
 *   F3 PLANT RECOVERY for every in-deck role card Y with e >= 1: remove Y, add the lowest-position eligible 0-edge card that shares Y's first job, run the suggestions and read Y's rank in
 *                    that job's UNCAPPED candidate list (`suggestAll`; the page shows only the first SUGGEST_CAP = 5, so the share at rank <= 5 is printed too, but the gate is rank <= 10).
 *                    no-signal rate = mean over plants of min(1, 10 / pool), pool = that list's size. Fails if the share at rank <= 10 is below 2 x no-signal.
 *                    THE PLAN IS RE-INFERRED ON THE PLANTED DECK, not read from the deck with Y in it (Y's tags would feed `buildAxis`'s `deckFreq`). The axis needs the deck's whole edge graph
 *                    (`relationThemeFreq` over every pair's reasons), so it cannot be fed to `buildAxis` from a card list: it takes a `readDecklist` (the report without the mana simulation,
 *                    ~2.3 s a deck). Re-inferring all ~3,800 plants would take ~2.5 h on one thread, so the DEFAULT run reads a fixed seeded SAMPLE of 300 plants per set (`PLANT_SAMPLE`) with the
 *                    re-inferred plan (`--plants all` is the evidence run); the leaky share is printed for ALL plants and for the same 300, beside it.
 *  If F2 or F3 fails the block does not ship; the numbers go to the owner. THE INSTRUMENT NEVER TUNES THE RULE OR THE ORDER.
 *
 *  e comes from the cells the static build writes: `suggestions-world.ts` runs the build's own `buildPartnerArtifactInWorkers`, `matrixRowsInWorkers`, `assembleMatrix` and reads them back with
 *  `readRows`. The plan is `reportPlan(axis, null)` of the deck analysed as the frozen snapshot analyses it. Same-job keys, read state, legality and the Game Changer flag are the facts file `build-static` writes (`suggestFactsOf`, #1921: `groupKey` per the job's leaf roles).
 *
 *  Usage: NODE_OPTIONS=--max-old-space-size=12000 npx tsx packages/instruments/src/suggestions-falsifier.ts [--cache <file>] [--workers N] [--set precons|calibration] [--only <deck id substring>] [--show <deck id substring>] [--plants <n|all>]
 *    --cache    the world file (default: .suggestions-cache/world.json under the repo root, gitignored); built on a miss (~90+ minutes on 3 workers), valid for one DERIVE_VERSION and card count
 *    --plants   how many plants the F3 gate re-infers a plan for: a seeded sample of n (default 300, seed 1919: a sample; `all` is the evidence run) (~2.3 s each, ~2.5 h for both sets on one thread; progress every 100 plants)
 *    --dump     write every deck's shown groups by name to a JSON file (honours --set and --only) and exit; no gate runs
 *    --show     print the first 3 job groups of the first deck whose id contains the string, by card name, and exit
 *  Exits 1 on any fail. */
import { join } from "node:path";
import { writeFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { performance } from "node:perf_hooks";
import { connect, loadConfig, normalizeName, parseDecklistSections } from "@edh-seer/data";
import { loadHierarchy } from "@edh-seer/matcher";
import { readDecklist } from "@edh-seer/matcher/orchestrate";
import { directedReasons, meldReason } from "@edh-seer/matcher/edges";
import { tagSpecificity } from "@edh-seer/matcher/card-commanders";
import { jobsOfCard, type GroupId } from "@edh-seer/matcher/commander-roles";
import { readSuggestFacts } from "@edh-seer/matcher/suggest-facts";
import { suggestFactsOf } from "@edh-seer/matcher/suggest-facts-build";
import { readRows, type MatrixGroup } from "@edh-seer/matcher/matrix-store";
import { pairSummary, planKey, reportPlan, tagSummary } from "@edh-seer/matcher/on-plan";
import { rowsByPosition, suggest, suggestAll, SUGGEST_CAP, type SuggestCard, type SuggestInputs } from "@edh-seer/matcher/suggestions";
import type { DeckCard } from "@edh-seer/matcher/types";
import { loadPartnerCards } from "./matrix-oracle-load.js";
import { F2_BAR, F3_RANK, PLANT_SAMPLE, SAMPLE_DECKS, SAMPLE_SEED, completeness, exactnessViolations, lift, plantResult, seededSample, type Plant, type Truth } from "./suggestions-falsifier-core.js";
import { deckInputs, liveSources, loadWorld, type WorldDeck } from "./suggestions-world.js";

const { values } = parseArgs({
  options: { cache: { type: "string" }, workers: { type: "string" }, set: { type: "string" }, only: { type: "string" }, show: { type: "string" }, plants: { type: "string" }, dump: { type: "string" } },
  strict: true,
});
const plantsArg: number | "all" = values.plants === undefined ? PLANT_SAMPLE : values.plants === "all" ? "all" : Math.max(1, Math.floor(Number(values.plants)));
if (plantsArg !== "all" && !Number.isFinite(plantsArg)) throw new Error(`--plants wants a number or "all", got ${values.plants}`);
const t0 = performance.now();
const world = await loadWorld(values.cache ?? join(".suggestions-cache", "world.json"), values.workers ? Math.max(1, Number(values.workers)) : 3);
const partnerCards = await loadPartnerCards();
const deckCardOf = new Map<string, DeckCard>();
for (const d of partnerCards) if (!deckCardOf.has(d.card.name)) deckCardOf.set(d.card.name, d);
const H = loadHierarchy();

// THE INDEX, KINDS, MATRIX ROWS AND SPECIFICITY, as the world holds them; read state, legality, the Game Changer flag and the same-job keys come from THE FACTS FILE `build-static` writes
// (`suggestFactsOf`, #1921), built here by the same function from the world's index, so the falsifier checks the exact inputs the precon pages are built from.
const kinds = new Map(world.kinds);
const facts = readSuggestFacts(
  suggestFactsOf(world.index, (n) => deckCardOf.get(n), (pos) => world.index[pos]!.read, kinds),
  world.index,
)!;
// The world records legality and the flag from the same card document; the file must say the same.
world.index.forEach((c, i) => { const f = facts.cards[i]!; if (f.legal !== c.legal || f.gameChanger !== c.gameChanger) throw new Error(`facts file and world disagree on ${c.name}`); });
const index: SuggestCard[] = facts.cards;
const posOf = new Map(index.map((c, i) => [c.name, i] as const));
const mxOf = new Map<number, readonly MatrixGroup[]>(world.mx);
const codeOf = new Map(world.tags.map((t, i) => [t, i] as const));
const specificity = (tag: string): number => tagSpecificity(codeOf.get(tag) ?? -1, world.tagCells);
const within = (id: readonly string[], identity: ReadonlySet<string>): boolean => id.every((c) => identity.has(c));
const sameKey = facts.sameKey;

interface DeckRun { deck: WorldDeck; inputs: SuggestInputs; deckPos: number[]; commanderPos: number[]; plan: NonNullable<ReturnType<typeof reportPlan>>; identity: Set<string> }
function prepare(deck: WorldDeck): DeckRun | string {
  const commanderPos = deck.commanders.map((n) => posOf.get(n));
  if (commanderPos.some((p) => p === undefined)) return "a commander is not in the name index";
  const sides = (commanderPos as number[]).map((pos) => ({ pos, mx: mxOf.get(pos) }));
  if (sides.some((s) => !s.mx)) return "a commander has no matrix row";
  const deckPos = deck.cards.flatMap((n) => { const p = posOf.get(n); return p === undefined ? [] : [p]; });
  const plan = reportPlan(deck.axis, null)!;
  const memo = new Map<string, boolean>();
  const onPlan = (tag: string): boolean => { let v = memo.get(tag); if (v === undefined) { v = tagSummary([tag], plan).onPlan === 1; memo.set(tag, v); } return v; };
  const cells = readRows(sides, world.tags, index, deck.identity);
  return {
    deck, deckPos, commanderPos: commanderPos as number[], plan, identity: new Set(deck.identity),
    inputs: { index, rows: rowsByPosition(cells, index), deck: deckPos, commanders: commanderPos as number[], identity: deck.identity, kinds, onPlan, specificity, sameKey },
  };
}

/** BRUTE FORCE: e and p of one card against the deck's commanders, by `directedReasons` both ways and `meldReason`, summed over the commanders; p by `pairSummary` on the reasons themselves. */
function bruteTruth(run: DeckRun): (pos: number) => Truth {
  const memo = new Map<number, Truth>();
  const cmd = run.deck.commanders.map((n) => deckCardOf.get(n)!);
  return (pos) => {
    let t = memo.get(pos);
    if (!t) {
      const x = deckCardOf.get(index[pos]!.name);
      let e = 0, p = 0;
      const tags = new Set<string>();
      if (x) for (const c of cmd) {
        if (c.card.name === x.card.name) continue;
        const rs = [...directedReasons(c, x, H, { tokensMediate: false }), ...meldReason(c, x), ...directedReasons(x, c, H, { tokensMediate: false })];
        const s = pairSummary(rs, run.plan);
        e += s.edges; p += s.onPlan;
        for (const r of rs) tags.add(planKey(r));
      }
      t = { e, p, tags: [...tags] };
      memo.set(pos, t);
    }
    return t;
  };
}

const eligibleOf = (run: DeckRun) => (pos: number): boolean => { const c = index[pos]!; return c.read && c.legal && within(c.identity, run.identity); };
const jobsOf = (pos: number): GroupId[] => jobsOfCard(index[pos]!, kinds.get(pos));

/** e and p from the matrix rows, the way F2 and F3 read a card with no run of `suggest`. */
function rowCounts(run: DeckRun, pos: number, onPlan: (tag: string) => boolean = run.inputs.onPlan): { e: number; p: number } {
  let e = 0, p = 0;
  for (const part of run.inputs.rows.get(pos) ?? []) {
    if (!part) continue;
    for (const t of new Set([...part.f, ...part.r])) { e++; if (onPlan(t)) p++; }
  }
  return { e, p };
}

interface SetResult {
  set: string; decks: number; skipped: string[]; shownRows: number; violations: string[]; sampleDecks: number; expectedN: number; missing: string[]; extra: string[];
  f2: { inDeck: { hit: number; n: number }; outside: { hit: number; n: number }; lift: number | null; unreadDropped: number; loo: { hit: number; n: number; leakyHit: number } };
  f3: ReturnType<typeof plantResult>; f3Leaky: ReturnType<typeof plantResult>; f3LeakySample: ReturnType<typeof plantResult>; unlisted: number; noPlant: number; replanSkipped: number; baseline: string;
}

const store = await connect(loadConfig());
const live = await liveSources(store);
const inputOf = deckInputs();
/** THE DECK'S AXIS WITH Y REPLACED BY THE PLANT, inferred as the report infers it (`readDecklist`: the whole report but the mana simulation). `null` if Y's line is not found in the list. */
async function axisOf(run: DeckRun, y: number | null, plant: number | null): Promise<{ tag: string; weight: number }[] | null> {
  const names = [...parseDecklistSections(inputOf.get(run.deck.id)!.decklist).deck];
  if (y !== null) {
    const want = normalizeName(index[y]!.name), front = normalizeName(index[y]!.name.split(" // ")[0]!);
    const at = names.findIndex((n) => { const m = normalizeName(n); return m === want || m === front; });
    if (at < 0) return null;
    names.splice(at, 1, index[plant!]!.name);
  }
  const r = await readDecklist(`Deck\n${names.map((n) => `1 ${n}`).join("\n")}`, run.deck.commanders.join("\n"), live);
  return (r.axis ?? []).map((x) => ({ tag: x.tag, weight: x.weight }));
}

async function runSet(set: string, decks: WorldDeck[]): Promise<SetResult> {
  const res: SetResult = { set, decks: 0, skipped: [], shownRows: 0, violations: [], sampleDecks: 0, expectedN: 0, missing: [], extra: [], f2: { inDeck: { hit: 0, n: 0 }, outside: { hit: 0, n: 0 }, lift: null, unreadDropped: 0, loo: { hit: 0, n: 0, leakyHit: 0 } }, f3: plantResult([]), f3Leaky: plantResult([]), f3LeakySample: plantResult([]), unlisted: 0, noPlant: 0, replanSkipped: 0, baseline: "" };
  const runs: DeckRun[] = [];
  for (const d of decks) { const r = prepare(d); if (typeof r === "string") res.skipped.push(`${d.id}: ${r}`); else runs.push(r); }
  res.decks = runs.length;
  const sample = new Set(seededSample(runs.map((r) => r.deck.id).sort(), SAMPLE_DECKS, SAMPLE_SEED));
  const pending: { run: DeckRun; y: number; plant: number; job: GroupId; leaky: Plant }[] = [];
  let expectedN = 0;
  for (const run of runs) {
    const all = suggestAll(run.inputs);
    const shown = suggest(run.inputs);
    const truth = bruteTruth(run);
    const eligible = eligibleOf(run);
    const ctx = { truth, deck: new Set(run.deckPos), commanders: new Set(run.commanderPos), eligible, jobsOf, specificity };
    res.shownRows += shown.reduce((n, g) => n + g.deck.length + g.candidates.length, 0);
    const keyOk = (job: GroupId, pos: number, deckOfJob: readonly number[], shares: boolean): boolean => {
      const k = sameKey(pos, job);
      return shares === (k.length > 0 && deckOfJob.some((y) => sameKey(y, job).some((x) => k.includes(x))));
    };
    let expectedTotals: Map<GroupId, number> | null = null;
    let expectedSets: Map<GroupId, Set<number>> | null = null;
    if (sample.has(run.deck.id)) {
      const inD = new Set(run.deckPos), cm = new Set(run.commanderPos);
      const gs = new Set<GroupId>(run.deckPos.flatMap((p) => jobsOf(p)));
      expectedSets = new Map([...gs].map((j) => [j, new Set<number>()] as const));
      for (let pos = 0; pos < index.length; pos++) {
        if (inD.has(pos) || cm.has(pos) || !eligible(pos)) continue;
        const js = jobsOf(pos).filter((j) => gs.has(j));
        if (js.length === 0 || truth(pos).e < 1) continue;
        for (const j of js) expectedSets.get(j)!.add(pos);
      }
      expectedTotals = new Map([...expectedSets].map(([j, s]) => [j, s.size] as const));
    }
    for (const v of exactnessViolations(shown, ctx, keyOk, expectedTotals)) res.violations.push(`${run.deck.id}: ${v}`);

    if (sample.has(run.deck.id)) {
      res.sampleDecks++;
      const expected = expectedSets!;
      for (const set of expected.values()) expectedN += set.size;
      const c = completeness(expected, all);
      res.missing.push(...c.missing.map((m) => `${run.deck.id}: ${m}`));
      res.extra.push(...c.extra.map((m) => `${run.deck.id}: ${m}`));
    }

    // F2.
    const inDeck = new Set(run.deckPos);
    for (const pos of run.deckPos) {
      if (jobsOf(pos).length === 0) continue;
      if (!index[pos]!.read) { res.f2.unreadDropped++; continue; }
      res.f2.inDeck.n++;
      if (rowCounts(run, pos).p >= 1) res.f2.inDeck.hit++;
    }
    for (let pos = 0; pos < index.length; pos++) {
      if (inDeck.has(pos) || run.commanderPos.includes(pos) || !eligible(pos) || jobsOf(pos).length === 0) continue;
      res.f2.outside.n++;
      if (rowCounts(run, pos).p >= 1) res.f2.outside.hit++;
    }

    // F3: a plant per in-deck role card with e >= 1.
    for (const y of run.deckPos) {
      const jobs = jobsOf(y);
      if (jobs.length === 0 || !index[y]!.read || rowCounts(run, y).e < 1) continue;
      const job = jobs[0]!;
      let plant = -1;
      for (let pos = 0; pos < index.length; pos++) {
        if (inDeck.has(pos) || run.commanderPos.includes(pos) || !eligible(pos) || !jobsOf(pos).includes(job)) continue;
        if (run.inputs.rows.has(pos)) continue;
        plant = pos; break;
      }
      if (plant < 0) { res.noPlant++; continue; }
      const planted = suggestAll({ ...run.inputs, deck: [...run.deckPos.filter((p) => p !== y), plant] });
      const g = planted.find((x) => x.job === job);
      const at = g ? g.candidates.findIndex((c) => c[0] === y) : -1;
      pending.push({ run, y, plant, job, leaky: { rank: at < 0 ? null : at + 1, pool: g?.total ?? 0 } });
    }
  }
  // THE GATE: a seeded sample of plants, each with the plan re-inferred on the planted deck (Y out, the plant in).
  const chosen = plantsArg === "all" ? pending : seededSample(pending, plantsArg, SAMPLE_SEED);
  res.f3Leaky = plantResult(pending.map((p) => p.leaky));
  res.f3LeakySample = plantResult(chosen.map((p) => p.leaky));
  const re: Plant[] = [];
  const seen = new Set<string>();
  const baselines: boolean[] = [];
  for (const [i, c] of chosen.entries()) {
    // The re-inference is checked once per sampled deck: the unplanted list must give the axis the world holds.
    if (!seen.has(c.run.deck.id) && seen.size < 8) {
      seen.add(c.run.deck.id);
      const base = await axisOf(c.run, null, null);
      baselines.push(JSON.stringify(base) === JSON.stringify(c.run.deck.axis));
    }
    const axis = await axisOf(c.run, c.y, c.plant);
    if (axis === null) { res.replanSkipped++; continue; }
    const plan = reportPlan(axis, null)!;
    const memo = new Map<string, boolean>();
    const onPlan = (tag: string): boolean => { let v = memo.get(tag); if (v === undefined) { v = tagSummary([tag], plan).onPlan === 1; memo.set(tag, v); } return v; };
    res.f2.loo.n++;
    if (rowCounts(c.run, c.y, onPlan).p >= 1) res.f2.loo.hit++;
    if (rowCounts(c.run, c.y).p >= 1) res.f2.loo.leakyHit++;
    const g = suggestAll({ ...c.run.inputs, onPlan, deck: [...c.run.deckPos.filter((p) => p !== c.y), c.plant] }).find((x) => x.job === c.job);
    const at = g ? g.candidates.findIndex((x) => x[0] === c.y) : -1;
    if (at < 0) res.unlisted++;
    re.push({ rank: at < 0 ? null : at + 1, pool: g?.total ?? 0 });
    if ((i + 1) % 100 === 0) console.error(`[${set}] re-inferred ${i + 1}/${chosen.length} plants`);
  }
  res.baseline = `${baselines.filter(Boolean).length}/${baselines.length}`;
  res.expectedN = expectedN;
  res.f2.lift = lift(res.f2.inDeck, res.f2.outside);
  res.f3 = plantResult(re);
  return res;
}

if (values.show) {
  const deck = world.decks.find((d) => d.id.includes(values.show!));
  const run = deck ? prepare(deck) : "no such deck";
  if (typeof run === "string") { console.error(run); process.exit(1); }
  const nm = (p: number): string => index[p]!.name;
  console.log(`${run.deck.id}: commanders ${run.deck.commanders.join(" + ")}, identity ${run.deck.identity.join("") || "C"}`);
  for (const g of suggest(run.inputs).slice(0, 3)) {
    console.log(`\n[${g.job}] deck rows (name e/p): ${g.deck.map((r) => `${nm(r[0])} ${r[1]}/${r[2]}`).join("; ")}`);
    console.log(`  ${g.total} cards with an edge to the commander; first ${g.candidates.length}:`);
    for (const c of g.candidates) console.log(`   ${nm(c[0])}  e${c[1]} p${c[2]}${c[3] ? "  shares key" : ""}${c[4] ? "  GAME CHANGER" : ""}`);
  }
  process.exit(0);
}
const only = (d: WorldDeck): boolean => !values.only || d.id.includes(values.only);
if (values.dump) {
  // Every deck's shown groups BY NAME, for a byte-level comparison with what a static build writes (e.g. the precon pages' `suggestions`). No gate runs.
  const nm = (p: number): string => index[p]!.name;
  const out: Record<string, { commanders: string[]; groups: { job: string; deck: [string, number, number][]; total: number; candidates: [string, number, number, boolean, boolean][] }[] } | string> = {};
  for (const d of world.decks) {
    if ((values.set && d.set !== values.set) || !only(d)) continue;
    const run = prepare(d);
    out[d.id] = typeof run === "string" ? run : {
      commanders: [...d.commanders],
      groups: suggest(run.inputs).map((g) => ({ job: g.job, deck: g.deck.map((r) => [nm(r[0]), r[1], r[2]] as [string, number, number]), total: g.total, candidates: g.candidates.map((c) => [nm(c[0]), c[1], c[2], c[3], c[4]] as [string, number, number, boolean, boolean]) })),
    };
  }
  writeFileSync(values.dump, JSON.stringify(out));
  console.log(`dumped ${Object.keys(out).length} decks to ${values.dump}`);
  process.exit(0);
}
const sets = [["precons", world.decks.filter((d) => d.set === "precons" && only(d))], ["calibration", world.decks.filter((d) => d.set === "calibration" && only(d))]] as const;
let failed = false;
const pct = (x: number): string => `${(x * 100).toFixed(1)}%`;
console.log(`suggestions falsifier, DERIVE_VERSION ${world.derive}, ${world.cardCount} cards, cap ${SUGGEST_CAP}; world built in decks ${world.secs.decks.toFixed(0)} s / partners ${world.secs.partners.toFixed(0)} s / matrix ${world.secs.matrix.toFixed(0)} s`);
for (const [name, decks] of sets) {
  if (values.set && values.set !== name) continue;
  if (decks.length === 0) continue;
  const r = await runSet(name, [...decks]);
  const f1 = r.violations.length === 0 && r.missing.length === 0;
  const f2 = r.f2.lift !== null && r.f2.lift >= F2_BAR;
  console.log(`\n== ${name}: ${r.decks} decks run, ${r.skipped.length} skipped, ${r.shownRows} shown rows`);
  for (const s of r.skipped) console.log(`   skipped ${s}`);
  console.log(`F1 exactness      violations ${r.violations.length} (bar 0), missing ${r.missing.length} of ${r.expectedN} brute-force candidates over the ${r.sampleDecks}-deck sample (bar 0), extra ${r.extra.length}   ${f1 && r.extra.length === 0 ? "PASS" : "FAIL"}`);
  for (const v of [...r.violations, ...r.missing.map((m) => `missing ${m}`), ...r.extra.map((m) => `extra ${m}`)].slice(0, 20)) console.log(`   ${v}`);
  console.log(`F2 information    in-deck ${r.f2.inDeck.hit}/${r.f2.inDeck.n} (${pct(r.f2.inDeck.hit / r.f2.inDeck.n)}), outside ${r.f2.outside.hit}/${r.f2.outside.n} (${pct(r.f2.outside.hit / r.f2.outside.n)}), lift ${r.f2.lift === null ? "n/a" : r.f2.lift.toFixed(3)} (bar ${F2_BAR}; ${r.f2.unreadDropped} unread in-deck role cards dropped)   ${f2 ? "PASS" : "FAIL"}`);
  console.log(`   leave-one-out in-deck p>=1 share ${r.f2.loo.hit}/${r.f2.loo.n} (${pct(r.f2.loo.n === 0 ? 0 : r.f2.loo.hit / r.f2.loo.n)}), lift vs outside ${lift(r.f2.loo, r.f2.outside) === null ? "n/a" : lift(r.f2.loo, r.f2.outside)!.toFixed(3)} (plan re-inferred with Y removed; the same Ys under the deck's own plan ${r.f2.loo.leakyHit}/${r.f2.loo.n} = ${pct(r.f2.loo.n === 0 ? 0 : r.f2.loo.leakyHit / r.f2.loo.n)}; ${plantsArg === "all" ? "every plant" : "the sampled plants"}; not gated)`);
  const f3line = (label: string, x: ReturnType<typeof plantResult>): string => `${label}: plants ${x.plants}, rank <= ${F3_RANK} ${x.found} = ${pct(x.share)}, rank <= ${SUGGEST_CAP} ${x.found5} = ${pct(x.share5)}; no-signal ${pct(x.noSignal)}, bar (2x) ${pct(x.bar)}`;
  console.log(`F3 plant recovery (rank in the UNCAPPED list; the gate is rank <= ${F3_RANK}, rank <= ${SUGGEST_CAP} is what the page shows)   ${r.f3.pass ? "PASS" : "FAIL"}`);
  console.log(`   GATE, plan re-inferred, ${plantsArg === "all" ? "every plant" : "seeded sample"}: ${f3line("", r.f3).slice(2)}; Y not listed ${r.unlisted}; skipped (Y's line not found) ${r.replanSkipped}; baseline re-inference equals the stored axis on ${r.baseline} decks`);
  console.log(`   ${f3line(plantsArg === "all" ? "leaky plan, same plants" : "leaky plan, same sample", r.f3LeakySample)}`);
  console.log(`   ${f3line("leaky plan, all plants", r.f3Leaky)}`);
  console.log(`   role cards with e >= 1 skipped for lack of a 0-edge plant: ${r.noPlant}`);
  if (!f1 || r.extra.length > 0 || !f2 || !r.f3.pass) failed = true;
}
await store.close();
console.log(`\nwall ${((performance.now() - t0) / 1000).toFixed(0)} s (excluding a world build)`);
process.exit(failed ? 1 : 0);
