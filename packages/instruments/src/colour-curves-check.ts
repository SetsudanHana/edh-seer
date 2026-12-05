/** FREE (Mongo read-only). THE COLOUR-CURVES CHECK OVER THE FROZEN-SNAPSHOT DECKS (#1949): 71 calibration decks and 206 precons, each analysed as the snapshot does
 *  (`analyzeDecklist` over the live lookup), and the deck's resolved cards (the same `resolveDeck` + `buildDeckCards` the analysis runs) read by `colourCurves`.
 *
 *  Per deck: the frozen consistency against `report.deckMath.colors` (`supplied` equals; a `worst` without `fixedBy` has S(worst.turn) equal to `worst.available`; with
 *  `fixedBy`, S(worst.turn) at most `worst.available`), the shape falsifiers (S non-decreasing and at most `supplied`; P in order of turn and k; no-mulligan at most mulligan),
 *  and the module's own compute time. Every disagreement prints with deck, colour, turn and both numbers. The module is never bent to match.
 *
 *  `--gold-off` also times the call the browser makes on mount (`{ gold: false }`, #1954), and checks that it differs from the full call in `gold` and `goldPending` only.
 *
 *  Usage: npx tsx packages/instruments/src/colour-curves-check.ts [--only <deck id substring>] [--json <path>] [--gold-off] */
import { readFileSync, writeFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { performance } from "node:perf_hooks";
import { parseCommanderBox, parseDecklistSections } from "@edh-seer/data/sections";
import { buildDeckCards } from "@edh-seer/matcher/deck-cards";
import { analyzeDecklist, resolveDeck, type AnalysisSources } from "@edh-seer/matcher/orchestrate";
import { colourCurves, goldProbabilities } from "@edh-seer/matcher/colour-curves";
import { colourClock, type Color } from "@edh-seer/matcher/mana-audit";
import { hasGatedColourLine, isFetchSource } from "@edh-seer/matcher/mana-lines";
import { pCanPayByTurn } from "@edh-seer/matcher/mulligan";
import type { DeckCard } from "@edh-seer/matcher/types";
import { calibrationDecks, preconDecks, type DeckInput } from "./frozen-snapshot-decks.js";
import { compareGold, compareToFrozen, fixerGoldViolations, median, shapeViolations, type FrozenColour, type FrozenGold, type FrozenResult, type GoldParityInput, type GoldResult, type GoldSourceDiff, type Violation } from "./colour-curves-core.js";

const { values } = parseArgs({ options: { only: { type: "string" }, json: { type: "string" }, "gold-off": { type: "boolean" } }, strict: true });
const { connect, loadConfig, mongoLookup } = await import("@edh-seer/data");
const { createTagsLookup } = await import("@edh-seer/tagger");
const { loadTokenTags } = await import("@edh-seer/matcher");

const store = await connect(loadConfig());
const precons = JSON.parse(readFileSync("packages/data/precons.json", "utf8"));
const decks: DeckInput[] = [...calibrationDecks(), ...preconDecks(precons)].filter((d) => !values.only || d.id.includes(values.only));
const lookup = mongoLookup(store), tagsLookup = createTagsLookup(store.db), tokenTags = await loadTokenTags(store.db);
const live = async (): Promise<AnalysisSources> => ({ lookup, tagsLookup, tokenTags, tokenArt: async () => new Map<string, string>() });

/** THE OLD GOLD BLOCK, RECOMPUTED. Its source sets are the clock's own `sourceOnline(dc, due)` over each colour's sources (ungated, no per-source lift); its `pEach` the old one-colour call, its `pJoint` the joint table.
 *  The module's sets are each source's first online turn (the clock's own gated test) at most the due turn. The two are differenced per card. */
function goldParity(deckCards: DeckCard[], commanders: readonly string[], curves: ReturnType<typeof colourCurves>, frozen: FrozenGold | undefined): GoldParityInput | undefined {
  if (!frozen) return undefined;
  const clock = colourClock(deckCards, commanders);
  const due = frozen.turn, size = clock.library.length, colours = frozen.colours as Color[];
  const firstOnline = (dc: DeckCard, c: Color): number => { const a = clock.availability([dc], c); for (let t = 1; t <= due; t++) if (a(t) > 0) return t; return Infinity; };
  const oldSets = colours.map((c) => new Set(clock.sourcesByColor.get(c)!.filter((dc) => clock.sourceOnline(dc, due))));
  const newSets = colours.map((c) => new Set(clock.sourcesByColor.get(c)!.filter((dc) => firstOnline(dc, c) <= due)));
  const diffs: GoldSourceDiff[] = colours.map((c, i) => ({
    colour: c,
    dropped: [...oldSets[i]!].filter((dc) => !newSets[i]!.has(dc)).map((dc) => ({ name: dc.card.name, ignoresGate: hasGatedColourLine(dc) && !isFetchSource(dc) })),
    added: [...newSets[i]!].filter((dc) => !oldSets[i]!.has(dc)).map((dc) => ({ name: dc.card.name, lifted: !clock.sourceOnline(dc, due) && firstOnline(dc, c) < due })),
  }));
  const key = (g: { colours: readonly string[]; pips: readonly number[]; turn: number }) => `${g.colours.map((c, i) => c + g.pips[i]).join("")}:${g.turn}`;
  const moduleP = goldProbabilities(newSets, frozen.pips, due, size);
  // EACH ALONE, INDEPENDENTLY: the full class table of the module's sets through `pCanPayByTurn`, the other colours' pips at 0. Not
  // `goldProbabilities` again, which would share `pCanPayByTurnEach` with the module and could not see a fault inside it.
  const table = new Array<number>(1 << colours.length).fill(0);
  for (const dc of new Set(newSets.flatMap((s) => [...s]))) table[newSets.reduce((m, s, i) => (s.has(dc) ? m | (1 << i) : m), 0)]!++;
  table[0] = size - table.slice(1).reduce((a, b) => a + b, 0);
  const independentPEach = Math.min(...frozen.pips.map((_, i) => pCanPayByTurn(table, frozen.pips.map((p, j) => (j === i ? p : 0)), due)));
  return {
    frozen,
    oldRecomputed: {
      pJoint: goldProbabilities(oldSets, frozen.pips, due, size).pJoint,
      pEach: Math.min(...oldSets.map((s, i) => pCanPayByTurn([size - s.size, s.size], [frozen.pips[i]!], due))),
    },
    diffs,
    module: curves.gold.find((g) => key(g) === key(frozen)),
    moduleSetsPJoint: moduleP.pJoint,
    moduleSetsPEach: independentPEach,
  };
}

interface Row { id: string; frozen: FrozenResult; gold: GoldResult; fixerCount: number; computed: number; notComputed: string[]; shape: string[]; violations: Violation[]; lowAboveHigh: number; ms: number; frozenColours: number; msOff?: number; offDiffers?: boolean }
const rows: Row[] = [];
for (const deck of decks) {
  const data = await analyzeDecklist(deck.decklist, deck.commanders, live);
  const sections = parseDecklistSections(deck.decklist);
  const commanderNames = deck.commanders?.trim() ? parseCommanderBox(deck.commanders) : sections.commanders;
  const resolved = await resolveDeck(commanderNames, sections.deck, lookup, sections.companions);
  const deckCards = await buildDeckCards(resolved.cards, lookup, tagsLookup);
  const t0 = performance.now();
  const curves = colourCurves(deckCards, resolved.commanderResolved);
  const ms = performance.now() - t0;
  let msOff: number | undefined, offDiffers: boolean | undefined;
  if (values["gold-off"]) {
    const t1 = performance.now();
    const off = colourCurves(deckCards, resolved.commanderResolved, { gold: false });
    msOff = performance.now() - t1;
    const { gold: _g, goldPending: _p, ...rest } = off;
    const { gold: _g2, ...full } = curves;
    offDiffers = JSON.stringify(rest) !== JSON.stringify(full) || off.goldPending !== curves.gold.length;
  }
  const frozen = (data.report.deckMath?.colors ?? []) as FrozenColour[];
  const shape = shapeViolations(curves);
  const goldRow = compareGold(goldParity(deckCards, resolved.commanderResolved, curves, (data.report.deckMath as { gold?: FrozenGold } | undefined)?.gold));
  rows.push({
    id: deck.id, frozen: compareToFrozen(curves, frozen), gold: goldRow, fixerCount: curves.fixers.length, computed: curves.gold.length,
    notComputed: curves.goldNotComputed.map((n) => n.reason), shape: fixerGoldViolations(curves).map((v) => `${v.check}: ${v.detail}`),
    violations: shape.violations, lowAboveHigh: shape.lowAboveHigh, ms, frozenColours: frozen.length, msOff, offDiffers });
  if (rows.length % 40 === 0) console.error(`${rows.length}/${decks.length} decks`);
}
await store.close();

for (const r of rows) {
  for (const d of r.frozen.disagreements) console.log(`DISAGREES ${r.id} ${d.colour}${d.turn ? ` turn ${d.turn}` : ""} ${d.check}: colour-curves ${d.curves}, deckMath ${d.frozen}`);
  for (const l of r.frozen.lifted) console.log(`LIFTED ${r.id} ${l.colour} turn ${l.turn}: S ${l.curves} (a source online on an earlier turn), deckMath available ${l.frozen}`);
  for (const d of r.gold.disagreements) console.log(`DISAGREES ${r.id} gold ${d.key} ${d.check}: ${d.curves ?? "-"} against ${d.frozen ?? "-"}${d.detail ? ` (${d.detail})` : ""}`);
  if (r.gold.ignoresGates) console.log(`GOLD IGNORES GATES ${r.id}: old block counts ${r.gold.dropped.join(", ")}`);
  if (r.gold.lifted) console.log(`GOLD LIFTED ${r.id}: module counts ${r.gold.added.join(", ")} (online on an earlier turn, offline on the due turn)`);
  for (const v of r.shape) console.log(`VIOLATES ${r.id} ${v}`);
  for (const v of r.violations) console.log(`VIOLATES ${r.id} ${v.colour}${v.turn ? ` turn ${v.turn}` : ""} ${v.check}: ${v.detail}`);
}
const count = (check: string) => rows.reduce((n, r) => n + r.frozen.disagreements.filter((d) => d.check === check).length, 0);
const pct = (xs: number[], q: number): number => [...xs].sort((a, b) => a - b)[Math.min(xs.length - 1, Math.floor(q * xs.length))] ?? 0;
const sum = (f: (r: Row) => number) => rows.reduce((n, r) => n + f(r), 0);
const violations = sum((r) => r.violations.length), lifted = sum((r) => r.frozen.lifted.length), breaches = sum((r) => r.lowAboveHigh);
const goldDisagree = sum((r) => r.gold.disagreements.length), goldLifted = sum((r) => (r.gold.lifted ? 1 : 0)), goldRan = sum((r) => (r.gold.ran ? 1 : 0)), goldGates = sum((r) => (r.gold.ignoresGates ? 1 : 0)), goldBoth = sum((r) => (r.gold.ignoresGates && r.gold.lifted ? 1 : 0)), shapeBad = sum((r) => r.shape.length);
const reasons = new Map<string, number>();
for (const r of rows) for (const n of r.notComputed) reasons.set(n, (reasons.get(n) ?? 0) + 1);
const bad = rows.filter((r) => r.offDiffers).length + goldDisagree + shapeBad + count("supplied") + count("worst-unfixed") + count("worst-fixed") + violations;
console.log(
  `colour-curves: ${rows.length} decks, ${sum((r) => r.frozenColours)} frozen colour rows; ` +
  `ran: supplied ${sum((r) => r.frozen.ran.supplied)}, worst unfixed ${sum((r) => r.frozen.ran.unfixed)}, worst fixed ${sum((r) => r.frozen.ran.fixed)}, lifted ${sum((r) => r.frozen.ran.lifted)}; ` +
  `skipped: missing colour ${sum((r) => r.frozen.skipped.missingColour)}, worst.turn > 15 ${sum((r) => r.frozen.skipped.beyondTurn15)}; ` +
  `disagreements: supplied ${count("supplied")}, worst unfixed ${count("worst-unfixed")}, worst fixed ${count("worst-fixed")}; lifted (a source online on an earlier turn): ${lifted}; ` +
  `shape violations ${violations}; no-mulligan above mulligan (not a failure) ${breaches} cells; ` +
  `fixers: ${rows.filter((r) => r.fixerCount > 0).length} decks with a fixer; ` +
  `gold groups: ${sum((r) => r.computed)} computed, ${sum((r) => r.notComputed.length)} not computed (${[...reasons].map(([k, n]) => `${k} ${n}`).join(", ") || "none"}); ` +
  `frozen gold rows compared ${goldRan} of ${rows.length} decks (old block recomputed equal): ignores gates ${goldGates}, lifted ${goldLifted}, both ${goldBoth}, neither ${goldRan - goldGates - goldLifted + goldBoth}, disagreements ${goldDisagree}; fixer and gold shape violations ${shapeBad}; ` +
  `compute time median ${median(rows.map((r) => r.ms)).toFixed(1)} ms, p90 ${pct(rows.map((r) => r.ms), 0.9).toFixed(1)} ms, max ${Math.max(...rows.map((r) => r.ms)).toFixed(1)} ms per deck; slowest: ${[...rows].sort((a, b) => b.ms - a.ms).slice(0, 3).map((r) => `${r.id} ${r.ms.toFixed(0)} ms`).join(", ")}`,
);
if (values["gold-off"]) {
  const off = rows.map((r) => r.msOff!);
  console.log(`gold off (#1954): ${rows.length} decks, compute time median ${median(off).toFixed(1)} ms, p90 ${pct(off, 0.9).toFixed(1)} ms, max ${Math.max(...off).toFixed(1)} ms per deck; slowest: ${[...rows].sort((a, b) => b.msOff! - a.msOff!).slice(0, 3).map((r) => `${r.id} ${r.msOff!.toFixed(0)} ms`).join(", ")}; decks where gold off differs from gold on beyond gold and goldPending: ${rows.filter((r) => r.offDiffers).length}`);
}
if (values.json) writeFileSync(values.json, JSON.stringify(rows, null, 1));
process.exit(bad > 0 ? 1 : 0);
