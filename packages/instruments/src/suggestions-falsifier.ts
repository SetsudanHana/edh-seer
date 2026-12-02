/** FREE (Mongo read-only; slow the first time). THE DECK-SUGGESTIONS FALSIFIER (#1919): F1, F2 and F3 over the 206 precons and the 71 calibration decks, each set reported on its own.
 *
 *  The rule is `suggestions.ts`'s ("cards that fit better": same job, e and p, never one up and one down). What is checked:
 *   F1 EXACTNESS     every shown row (deck rows and the first 5 candidates of every job group, every deck) is recomputed by BRUTE-FORCE `directedReasons` (+ `meldReason`), not from the matrix,
 *                    and the rule is re-checked on the recomputed counts. Fails on 1 or more violations. On a fixed seeded sample of 20 decks per set, every card that satisfies the rule per
 *                    brute force (all identity-legal role cards, every one asked) must be in the UNCAPPED list. Fails on 1 or more missing.
 *   F2 INFORMATION   share of in-deck role cards with p >= 1 / the same share among identity-legal, read, commander-legal role cards outside the deck. Fails below 1.3 on either set.
 *   F3 PLANT RECOVERY for every in-deck role card Y with e >= 1: remove Y, add the lowest-position eligible 0-edge card that shares Y's first job, run `suggest` and read Y's rank in that
 *                    job's uncapped candidate list. no-signal rate = mean over plants of min(1, 10 / pool), pool = that list's size. Fails if the share at rank <= 10 is below 2 x no-signal.
 *  If F2 or F3 fails the block does not ship with the word "better"; the numbers go to the owner. THE INSTRUMENT NEVER TUNES THE RULE OR THE ORDER.
 *
 *  e comes from the cells the static build writes: `suggestions-world.ts` runs the build's own `buildPartnerArtifactInWorkers`, `matrixRowsInWorkers`, `assembleMatrix` and reads them back with
 *  `readRows`. The plan is `reportPlan(axis, null)` of the deck analysed as the frozen snapshot analyses it. Same-job keys are `groupKey` (same-job.ts), per the job's leaf roles.
 *
 *  Usage: NODE_OPTIONS=--max-old-space-size=12000 npx tsx packages/instruments/src/suggestions-falsifier.ts [--cache <file>] [--workers N] [--set precons|calibration] [--only <deck id substring>] [--show <deck id substring>]
 *    --cache    the world file (default: <tmp>/edh-seer-suggestions-world.json); built on a miss (~90+ minutes on 3 workers), valid for one DERIVE_VERSION and card count
 *    --show     print the first 3 job groups of the first deck whose id contains the string, by card name, and exit
 *  Exits 1 on any fail. */
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { performance } from "node:perf_hooks";
import { loadHierarchy } from "@edh-seer/matcher";
import { directedReasons, meldReason } from "@edh-seer/matcher/edges";
import { tagSpecificity } from "@edh-seer/matcher/card-commanders";
import { jobsOfCard, type GroupId } from "@edh-seer/matcher/commander-roles";
import { groupKey } from "@edh-seer/matcher/same-job";
import { readRows, type MatrixGroup } from "@edh-seer/matcher/matrix-store";
import { pairSummary, planKey, reportPlan, tagSummary } from "@edh-seer/matcher/on-plan";
import { ROLE_CODES } from "@edh-seer/matcher/role-facts";
import { ROLE_PARENTS } from "@edh-seer/matcher/role-parents";
import { rowsByPosition, suggest, suggestAll, SUGGEST_CAP, type SuggestCard, type SuggestInputs } from "@edh-seer/matcher/suggestions";
import type { DeckCard } from "@edh-seer/matcher/types";
import type { Role } from "@edh-seer/matcher/quality";
import { loadPartnerCards } from "./matrix-oracle-load.js";
import { F2_BAR, F3_RANK, SAMPLE_DECKS, SAMPLE_SEED, completeness, exactnessViolations, lift, plantResult, seededSample, type Plant, type Truth } from "./suggestions-falsifier-core.js";
import { loadWorld, type WorldDeck } from "./suggestions-world.js";

const { values } = parseArgs({
  options: { cache: { type: "string" }, workers: { type: "string" }, set: { type: "string" }, only: { type: "string" }, show: { type: "string" } },
  strict: true,
});
const t0 = performance.now();
const world = await loadWorld(values.cache ?? join(tmpdir(), "edh-seer-suggestions-world.json"), values.workers ? Math.max(1, Number(values.workers)) : 3);
const partnerCards = await loadPartnerCards();
const deckCardOf = new Map<string, DeckCard>();
for (const d of partnerCards) if (!deckCardOf.has(d.card.name)) deckCardOf.set(d.card.name, d);
const H = loadHierarchy();

// THE INDEX, KINDS, MATRIX ROWS AND SPECIFICITY, as the world holds them.
const index: SuggestCard[] = world.index.map((c) => ({ name: c.name, slug: c.slug, identity: c.identity, r: c.r, read: c.read, legal: c.legal, gameChanger: c.gameChanger }));
const posOf = new Map(index.map((c, i) => [c.name, i] as const));
const kinds = new Map(world.kinds);
const mxOf = new Map<number, readonly MatrixGroup[]>(world.mx);
const codeOf = new Map(world.tags.map((t, i) => [t, i] as const));
const specificity = (tag: string): number => tagSpecificity(codeOf.get(tag) ?? -1, world.tagCells);
const within = (id: readonly string[], identity: ReadonlySet<string>): boolean => id.every((c) => identity.has(c));

// THE SAME-JOB KEY of a card in a job: `groupKey` of its first leaf role of the job's parent (the kind groups read the interaction parent's leaves), memoised across decks.
const leavesOf = (job: GroupId): readonly string[] => ROLE_PARENTS.find((p) => p.key === (["theft", "fog", "bounce", "phasing"].includes(job) ? "interaction" : job))?.leaves ?? [];
const keyMemo = new Map<string, string | null>();
function sameKey(pos: number, job: GroupId): string | null {
  const id = `${pos}|${job}`;
  if (keyMemo.has(id)) return keyMemo.get(id)!;
  const d = deckCardOf.get(index[pos]!.name);
  const roles = (index[pos]!.r ?? []).map((c) => ROLE_CODES[c]!);
  const role = leavesOf(job).find((l) => roles.includes(l));
  const key = d && role ? groupKey(d, role as Role) : null;
  const out = key === null || role === undefined ? null : `${role}:${key}`;
  keyMemo.set(id, out);
  return out;
}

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
function rowCounts(run: DeckRun, pos: number): { e: number; p: number } {
  let e = 0, p = 0;
  for (const part of run.inputs.rows.get(pos) ?? []) {
    if (!part) continue;
    for (const t of new Set([...part.f, ...part.r])) { e++; if (run.inputs.onPlan(t)) p++; }
  }
  return { e, p };
}

interface SetResult {
  set: string; decks: number; skipped: string[]; shownRows: number; violations: string[]; sampleDecks: number; expectedN: number; missing: string[]; extra: string[];
  f2: { inDeck: { hit: number; n: number }; outside: { hit: number; n: number }; lift: number | null; unreadDropped: number };
  f3: ReturnType<typeof plantResult>; unlisted: number;
}

function runSet(set: string, decks: WorldDeck[]): SetResult {
  const res: SetResult = { set, decks: 0, skipped: [], shownRows: 0, violations: [], sampleDecks: 0, expectedN: 0, missing: [], extra: [], f2: { inDeck: { hit: 0, n: 0 }, outside: { hit: 0, n: 0 }, lift: null, unreadDropped: 0 }, f3: plantResult([]), unlisted: 0 };
  const runs: DeckRun[] = [];
  for (const d of decks) { const r = prepare(d); if (typeof r === "string") res.skipped.push(`${d.id}: ${r}`); else runs.push(r); }
  res.decks = runs.length;
  const sample = new Set(seededSample(runs.map((r) => r.deck.id).sort(), SAMPLE_DECKS, SAMPLE_SEED));
  const plants: Plant[] = [];
  let expectedN = 0;
  for (const run of runs) {
    const all = suggestAll(run.inputs);
    const shown = suggest(run.inputs);
    const truth = bruteTruth(run);
    const eligible = eligibleOf(run);
    const ctx = { truth, deck: new Set(run.deckPos), commanders: new Set(run.commanderPos), eligible, jobsOf, specificity };
    res.shownRows += shown.reduce((n, g) => n + g.deck.length + g.candidates.length, 0);
    const keyOk = (job: GroupId, pos: number, beats: readonly number[], shares: boolean): boolean => {
      const k = sameKey(pos, job);
      return shares === (k !== null && beats.some((y) => sameKey(y, job) === k));
    };
    for (const v of exactnessViolations(shown, ctx, keyOk)) res.violations.push(`${run.deck.id}: ${v}`);

    if (sample.has(run.deck.id)) {
      res.sampleDecks++;
      // Every identity-legal, read, legal role card outside the deck, recomputed from scratch: the rule applied to all of them.
      const inDeck = new Set(run.deckPos), cmds = new Set(run.commanderPos);
      const groups = new Map<GroupId, number[]>();
      for (const pos of run.deckPos) for (const j of jobsOf(pos)) (groups.get(j) ?? groups.set(j, []).get(j)!).push(pos);
      const expected = new Map<GroupId, Set<number>>([...groups.keys()].map((j) => [j, new Set<number>()] as const));
      for (let pos = 0; pos < index.length; pos++) {
        if (inDeck.has(pos) || cmds.has(pos) || !eligible(pos)) continue;
        const js = jobsOf(pos).filter((j) => groups.has(j));
        if (js.length === 0) continue;
        const t = truth(pos);
        if (t.e < 1) continue;
        for (const j of js) {
          if (groups.get(j)!.some((y) => { const ty = truth(y); return t.e >= ty.e && t.p >= ty.p && (t.e > ty.e || t.p > ty.p); })) expected.get(j)!.add(pos);
        }
      }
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
      if (plant < 0) continue;
      const planted = suggestAll({ ...run.inputs, deck: [...run.deckPos.filter((p) => p !== y), plant] });
      const g = planted.find((x) => x.job === job);
      const at = g ? g.candidates.findIndex((c) => c[0] === y) : -1;
      if (at < 0) res.unlisted++;
      plants.push({ rank: at < 0 ? null : at + 1, pool: g?.total ?? 0 });
    }
  }
  res.expectedN = expectedN;
  res.f2.lift = lift(res.f2.inDeck, res.f2.outside);
  res.f3 = plantResult(plants);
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
    console.log(`  ${g.total} candidates beat a deck card; first ${g.candidates.length}:`);
    for (const c of g.candidates) console.log(`   ${nm(c[0])}  e${c[1]} p${c[2]}  beats ${c[3].length} of ${g.deck.length}${c[4] ? "  shares key" : ""}${c[5] ? "  GAME CHANGER" : ""}`);
  }
  process.exit(0);
}
const only = (d: WorldDeck): boolean => !values.only || d.id.includes(values.only);
const sets = [["precons", world.decks.filter((d) => d.set === "precons" && only(d))], ["calibration", world.decks.filter((d) => d.set === "calibration" && only(d))]] as const;
let failed = false;
const pct = (x: number): string => `${(x * 100).toFixed(1)}%`;
console.log(`suggestions falsifier, DERIVE_VERSION ${world.derive}, ${world.cardCount} cards, cap ${SUGGEST_CAP}; world built in decks ${world.secs.decks.toFixed(0)} s / partners ${world.secs.partners.toFixed(0)} s / matrix ${world.secs.matrix.toFixed(0)} s`);
for (const [name, decks] of sets) {
  if (values.set && values.set !== name) continue;
  if (decks.length === 0) continue;
  const r = runSet(name, [...decks]);
  const f1 = r.violations.length === 0 && r.missing.length === 0;
  const f2 = r.f2.lift !== null && r.f2.lift >= F2_BAR;
  console.log(`\n== ${name}: ${r.decks} decks run, ${r.skipped.length} skipped, ${r.shownRows} shown rows`);
  for (const s of r.skipped) console.log(`   skipped ${s}`);
  console.log(`F1 exactness      violations ${r.violations.length} (bar 0), missing ${r.missing.length} of ${r.expectedN} brute-force candidates over the ${r.sampleDecks}-deck sample (bar 0), extra ${r.extra.length}   ${f1 && r.extra.length === 0 ? "PASS" : "FAIL"}`);
  for (const v of [...r.violations, ...r.missing.map((m) => `missing ${m}`), ...r.extra.map((m) => `extra ${m}`)].slice(0, 20)) console.log(`   ${v}`);
  console.log(`F2 information    in-deck ${r.f2.inDeck.hit}/${r.f2.inDeck.n} (${pct(r.f2.inDeck.hit / r.f2.inDeck.n)}), outside ${r.f2.outside.hit}/${r.f2.outside.n} (${pct(r.f2.outside.hit / r.f2.outside.n)}), lift ${r.f2.lift === null ? "n/a" : r.f2.lift.toFixed(3)} (bar ${F2_BAR}; ${r.f2.unreadDropped} unread in-deck role cards dropped)   ${f2 ? "PASS" : "FAIL"}`);
  console.log(`F3 plant recovery plants ${r.f3.plants} (${r.unlisted} with Y not listed), rank <= ${F3_RANK}: ${r.f3.found} = ${pct(r.f3.share)}; no-signal rate ${pct(r.f3.noSignal)}; bar (2x) ${pct(r.f3.bar)}   ${r.f3.pass ? "PASS" : "FAIL"}`);
  if (!f1 || r.extra.length > 0 || !f2 || !r.f3.pass) failed = true;
}
console.log(`\nwall ${((performance.now() - t0) / 1000).toFixed(0)} s (excluding a world build)`);
process.exit(failed ? 1 : 0);
