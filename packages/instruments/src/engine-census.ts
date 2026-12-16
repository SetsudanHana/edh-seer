/** FREE (Mongo read-only), REPORT-ONLY. THE ENGINE CENSUS (sim event-engine redesign, unit E0 = CF0; #1995). Over the 277 decks the sim instruments use (OWN-71 calibration + PRE-206 precons; the frozen-snapshot
 *  decks, resolved the way `sim-unread.ts` resolves them): per printed clause, the segment kind, the link tokens and whether derive carries each, the actions in action verbs, the grammar reading and the order
 *  check; which clauses and cards an event engine (E5b) could execute as derive stands, with CF1 and with CF1 + CF2; the drawback share; a worklist by deck weight. It re-measures the advisor's r3 figures and
 *  prints them beside the originals. The pure half, with the definitions, is `engine-census-core.ts`. Changes no engine, derive or stored record.
 *
 *  Usage: npx tsx packages/instruments/src/engine-census.ts [--json <report.json>] [--worklist N] */
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { connect, loadConfig, mongoLookup, parseDecklistSections } from "@edh-seer/data";
import { normalizeName } from "@edh-seer/data/names";
import { parseCommanderBox } from "@edh-seer/data/sections";
import type { Precon } from "@edh-seer/data/precons";
import { createTagsLookup, DERIVE_VERSION, grammarClauseRecords, segment } from "@edh-seer/tagger";
import { buildDeckCards } from "@edh-seer/matcher/deck-cards";
import { censusExtraOf, censusInputOf } from "@edh-seer/matcher/sim-clause-census";
import { drawOf } from "@edh-seer/matcher/goldfish";
import { resolveDeck } from "@edh-seer/matcher/orchestrate";
import { calibrationDecks, preconDecks } from "./frozen-snapshot-decks.js";
import {
  abilityFigures, cf2Composition, classifyCard, clauseTables, deckShares, DEFAULT_OPTIONS, E5B_COVERAGE_ASSUMED, E5B_COVERAGE_SPEC, headline, isStepOp, laterSizing, LITERAL_OPTIONS, marginalGains, worklist,
  type AbilityLike, type CensusCardInput, type CensusOptions, type FigureCard, type GrammarLike, type PopCard, type PopDeck, type StoredClause,
} from "./engine-census-core.js";

const { values } = parseArgs({ options: { json: { type: "string" }, worklist: { type: "string" }, "stored-free": { type: "boolean" } }, strict: true });
const worklistN = values.worklist ? Number(values.worklist) : 30;
const commit = execFileSync("git", ["rev-parse", "--short", "HEAD"], { encoding: "utf8" }).trim() + (execFileSync("git", ["status", "--porcelain"], { encoding: "utf8" }).trim() !== "" ? "-dirty" : "");

const store = await connect(loadConfig());
const lookup = mongoLookup(store);
const tagsLookup = createTagsLookup(store.db);

// ---- the population: decks -> distinct cards
const precons = JSON.parse(readFileSync("packages/data/precons.json", "utf8")) as Precon[];
const inputs = [...calibrationDecks(), ...preconDecks(precons)];
const decks: PopDeck[] = [];
const weight = new Map<string, number>();
const dcById = new Map<string, Awaited<ReturnType<typeof buildDeckCards>>[number]>();
let missing = 0;
for (const d of inputs) {
  const sections = parseDecklistSections(d.decklist);
  const commanderNames = d.commanders?.trim() ? parseCommanderBox(d.commanders) : sections.commanders;
  const r = await resolveDeck(commanderNames, sections.deck, lookup, []);
  missing += r.missing.length;
  const dcs = await buildDeckCards(r.cards, lookup, tagsLookup);
  const here: string[] = [];
  for (const dc of dcs) {
    const doc = await lookup.findByName(normalizeName(dc.card.name));
    if (!doc) { missing++; continue; }
    if (!dcById.has(doc._id)) dcById.set(doc._id, dc);
    here.push(doc._id);
  }
  const ids = [...new Set(here)];
  decks.push({ id: d.id, cardIds: ids });
  for (const id of ids) weight.set(id, (weight.get(id) ?? 0) + 1);
}
const ids = [...weight.keys()];

// ---- the records
interface CardRow { _id: string; name: string; oracleText?: string; keywords?: string[]; typeLine?: string }
interface DerivedRow { oracleId: string; abilities?: AbilityLike[]; clauseSource?: "grammar" | "model"; unknownTriggers?: unknown[]; unclaimed?: unknown[]; landFetch?: { tapped?: boolean } }
const cards = new Map((await store.db.collection("cards").find({ _id: { $in: ids as never[] } }, { projection: { name: 1, oracleText: 1, keywords: 1, typeLine: 1 } }).toArray() as unknown as CardRow[]).map((d) => [d._id, d]));
const derived = new Map((await store.db.collection("cardTagsDerived").find({ oracleId: { $in: ids } }, { projection: { oracleId: 1, abilities: 1, clauseSource: 1, unknownTriggers: 1, unclaimed: 1, landFetch: 1 } }).toArray() as unknown as DerivedRow[]).map((d) => [d.oracleId, d]));
const storedDocs = new Map((await store.db.collection("cardClauses").find({ oracleId: { $in: ids } }, { projection: { oracleId: 1, canonical: 1, clauses: 1 } }).toArray() as unknown as { oracleId: string; canonical?: StoredClause[]; clauses?: StoredClause[] }[]).map((d) => [d.oracleId, d]));
await store.close();

const pop: PopCard[] = [];
const inputs2: { input: CensusCardInput; extra: { unknownTriggers: boolean; unclaimed: boolean } }[] = [];
const figs: FigureCard[] = [];
let noDerived = 0, grammarThrew = 0;
const sourceCounts: Record<string, number> = {};
for (const id of ids) {
  const card = cards.get(id);
  if (!card) continue;
  const d = derived.get(id);
  if (!d) noDerived++;
  sourceCounts[d?.clauseSource ?? "none"] = (sourceCounts[d?.clauseSource ?? "none"] ?? 0) + 1;
  let grammar: GrammarLike;
  try { grammar = grammarClauseRecords({ name: card.name, oracleText: card.oracleText ?? "", keywords: card.keywords ?? [], typeLine: card.typeLine ?? "" }) as unknown as GrammarLike; } catch { grammar = { complete: false }; grammarThrew++; }
  const sd = storedDocs.get(id);
  const stored = sd?.canonical ?? sd?.clauses;
  const abilities = d?.abilities ?? [];
  const input: CensusCardInput = {
    name: card.name, segments: segment(card.oracleText ?? "", card.keywords ?? [], card.typeLine ?? ""), ...(stored ? { stored } : {}), abilities,
    ...(d?.clauseSource ? { clauseSource: d.clauseSource } : {}), ...(d?.landFetch ? { landFetch: d.landFetch } : {}), isLand: /\bLand\b/.test(card.typeLine ?? ""), grammar,
  };
  const extra = { unknownTriggers: (d?.unknownTriggers?.length ?? 0) > 0, unclaimed: (d?.unclaimed?.length ?? 0) > 0 };
  inputs2.push({ input, extra });
  const census = classifyCard(input, extra, DEFAULT_OPTIONS);
  pop.push({ id, name: card.name, isLand: /\bLand\b/.test(card.typeLine ?? ""), decks: weight.get(id)!, census });
  figs.push({ id, abilities, ...(stored ? { stored } : {}), census });
}
const byId = new Map(pop.map((p) => [p.id, p]));

// ---- the measures
const T = clauseTables(pop);
const F = abilityFigures(figs);
const D = deckShares(decks, byId);
const W = worklist(pop);
const rulesCards = pop.filter((p) => p.census.hasRules);
const nonlandRules = rulesCards.filter((p) => !p.isLand);
const pct = (a: number, b: number): string => (b === 0 ? "n/a" : `${((100 * a) / b).toFixed(1)}%`);
const sp = (s: { p25: number; median: number; p75: number; min: number; max: number }): string => `median ${(100 * s.median).toFixed(1)}%, quartiles ${(100 * s.p25).toFixed(1)}% and ${(100 * s.p75).toFixed(1)}%, range ${(100 * s.min).toFixed(1)}%-${(100 * s.max).toFixed(1)}%`;

// How today's options-on path counts a triggered draw that carries a gate: the entry passes no `gates` (sim/entry.ts), so `drawOf` is called with none.
const gatedDraw = { cards: 0, counted: 0, notCounted: 0, readable: 0, readableCounted: 0, examplesNot: [] as string[], readableNotCounted: [] as string[] };
for (const p of pop) {
  const abs = derived.get(p.id)?.abilities ?? [];
  if (!abs.some((a) => a.kind === "triggered" && a.effect?.kind === "draw-card" && (a as { gate?: unknown }).gate !== undefined)) continue;
  const dc = dcById.get(p.id);
  if (!dc) continue;
  gatedDraw.cards++;
  const readable = abs.some((a) => a.kind === "triggered" && a.effect?.kind === "draw-card" && (a as { gate?: unknown }).gate !== undefined && ((a.trigger?.subject?.self === true && (a.trigger.verbs ?? []).includes("enters")) || (a.trigger?.subject?.control !== "opp" && ((a.trigger?.verbs ?? []).includes("upkeep") || (a.trigger?.verbs ?? []).includes("end-step")))));
  const counted = drawOf(dc) !== null;
  if (readable) { gatedDraw.readable++; if (counted) gatedDraw.readableCounted++; else gatedDraw.readableNotCounted.push(p.name); }
  else if (gatedDraw.examplesNot.length < 8) gatedDraw.examplesNot.push(p.name);
  if (counted) gatedDraw.counted++; else gatedDraw.notCounted++;
}

const ADV = {
  distinctCards: 7815, clauses: 13243, abilities: 17852, multiAbilityClauses: 3926, abilitiesInMulti: 9296, multiSentence: 2863, clausesWithLink: 3337, linkUncarriedClauses: 2159, linkUncarriedCards: 1951,
  emptyKind: 5209, optionalAbilities: 15, storedOptional: 2008, mayClauses: 1703, perDeckLink: "median 22.2%, quartiles 17.2% and 27.9%, range 6.7%-69.4%",
  grammarComplete: 6431, modelClauseCards: 2029, orderComparable: 2773, orderDiffers: 57, oppTriggerCards: 127, decksWithOpp: 161, anyControlCards: 98, ownDraw: 3549, ownDrawOutside: "47%",
  selfLoss: 27, manaRider: 329, selfCast: 127,
  segKinds: { mode: 627, modal: 110, chapter: 207, granted: 252, level: 28 } as Record<string, number>,
  links: { may: [1703, 13, 1514, 1080], "if-did": [474, 13, 0, 255], "for-each": [632, 502, 381, 344], unless: [169, 37, 43, 130], instead: [256, 63, 0, 122], otherwise: [47, 41, 0, 32] } as Record<string, number[]>,
  oppVerbs: { dies: 34, cast: 30, enters: 19, upkeep: 16, draw: 14, attacks: 11, "enters-graveyard": 11, discard: 9 } as Record<string, number>,
};

const out: string[] = [];
const say = (s = ""): void => { out.push(s); };
say(`engine-census: DERIVE_VERSION ${DERIVE_VERSION}; commit ${commit}; ${decks.length} decks (OWN-71 + PRE-206), ${missing} unresolved names`);
say(`E5b coverage list (action verbs): ${E5B_COVERAGE_SPEC.join(", ")}`);
say(`  ASSUMED additions, not in the spec's list: ${E5B_COVERAGE_ASSUMED.join(", ")}; put/return count only to hand or battlefield; a clause's own cost is paid, not performed`);
say();
say("== POPULATION ==");
say(`distinct cards ${pop.length} (advisor ${ADV.distinctCards}); no derived row ${noDerived}; grammar threw ${grammarThrew}; clauseSource ${JSON.stringify(sourceCounts)}`);
say(`cards with rules clauses ${rulesCards.length} (nonland ${nonlandRules.length}); lands ${pop.filter((p) => p.isLand).length}; cards with none (vanilla / keywords only) ${pop.length - rulesCards.length}`);
say(`rules clauses ${T.rulesClauses} (kinds ability, mode, modal, chapter, granted, level); advisor-comparable clauses (ability+mode+chapter+granted) ${T.clauses} (advisor ${ADV.clauses}); abilities ${F.abilities} (advisor ${ADV.abilities})`);
say();
say("== HEADLINE: share E5b could execute (a clause, then a card: every rules clause executable) ==");
say("E5b needs CF1 (spec section 4): the 'now' row is a COUNTERFACTUAL (what would run on derive's records alone); the CF1 row is the decision baseline.");
say("                                 clauses (of rules clauses)   cards with rules text   nonland cards, per deck");
for (const [lv, label] of [["now", "now (counterfactual)"], ["cf1", "with CF1 (baseline)"], ["cf12", "with CF1 + CF2"]] as const) {
  say(`${label.padEnd(31)}${(pct(T.levels[lv].clauses, T.rulesClauses) + " (" + T.levels[lv].clauses + ")").padEnd(29)}${(pct(T.levels[lv].cards, rulesCards.length) + " (" + T.levels[lv].cards + ")").padEnd(24)}${sp(D.spreads[lv])}`);
}
const nonlandPop = pop.filter((p) => !p.isLand);
const hn = headline(nonlandPop.map((p) => p.census));
say(`NONLAND ONLY (${hn.rulesCards} cards, ${hn.rulesClauses} rules clauses):`);
for (const [lv, label] of [["now", "now (counterfactual)"], ["cf1", "with CF1 (baseline)"], ["cf12", "with CF1 + CF2"]] as const) say(`${label.padEnd(31)}${(pct(hn[lv].clauses, hn.rulesClauses) + " (" + hn[lv].clauses + ")").padEnd(29)}${pct(hn[lv].cards, hn.rulesCards)} (${hn[lv].cards})`);
const hland = headline(pop.filter((p) => p.isLand).map((p) => p.census));
say(`LANDS ONLY (${hland.rulesCards} cards): now ${pct(hland.now.cards, hland.rulesCards)}, CF1 ${pct(hland.cf1.cards, hland.rulesCards)}, CF1+CF2 ${pct(hland.cf12.cards, hland.rulesCards)}`);
say(`CF3 fields held by rules clauses (gated at CF3 in the final definition): ${JSON.stringify(T.laterNeeds)}`);
say();
say("== SENSITIVITY: the headline under other definitions (clauses % of rules clauses | cards % of cards with rules text; now / with CF1 / with CF1+CF2) ==");
const variants: [string, CensusOptions][] = [
  ["(a) final definition", DEFAULT_OPTIONS],
  ["(b) literal E0 definition: spec list only, no assumed additions, no step credits, no bundling, no trigger gate (a different definition, not a bound)", LITERAL_OPTIONS],
  ["(c1) final, without the assumed `shuffle`", { ...DEFAULT_OPTIONS, assumeShuffle: false }],
  ["(c2) final, without the assumed `cost-modify`", { ...DEFAULT_OPTIONS, assumeCostMod: false }],
  ["(c3) final, both assumed additions removed", { ...DEFAULT_OPTIONS, assumeShuffle: false, assumeCostMod: false }],
  ["(d) final, bundling NOT credited to CF1 (a multi-record clause is executable at the clause grain)", { ...DEFAULT_OPTIONS, bundling: false }],
  ["(e) assumed additions kept; step credits (cost, tapped, who, self, CF3), bundling and trigger gate off", { ...DEFAULT_OPTIONS, credit: false, bundling: false, triggerGate: false }],
  ["(f) final, without the trigger gate (the previous commit plus the E4a land change)", { ...DEFAULT_OPTIONS, triggerGate: false }],
];
const sensitivity: Record<string, unknown> = {};
for (const [label, o] of variants) {
  const h = headline(inputs2.map((x) => classifyCard(x.input, x.extra, o)));
  sensitivity[label] = h;
  const f = (l: "now" | "cf1" | "cf12"): string => `${pct(h[l].clauses, h.rulesClauses)} | ${pct(h[l].cards, h.rulesCards)}`;
  say(`  ${label}\n      now ${f("now")}   CF1 ${f("cf1")}   CF1+CF2 ${f("cf12")}`);
}
say();
say("== UNHANDLED NOW: class and reason ==");
say(`unhandled clauses ${T.unhandledNow}: class benefit ${T.byClass.benefit}, drawback ${T.byClass.drawback} (${pct(T.byClass.drawback, T.unhandledNow)}), unknown ${T.byClass.unknown}; clauses HOLDING a drawback action (damage to you, discard, sacrifice, own life loss, mana rider) ${T.holdsDrawbackUnhandled} (${pct(T.holdsDrawbackUnhandled, T.unhandledNow)})`);
say(`per deck, share of nonland cards with an unhandled clause holding a drawback action: ${sp(D.spreads.drawbackUnhandled)}`);
say(`reasons (a clause can hold several): ${JSON.stringify(T.reasonCounts)}`);
say(`first step that clears an unhandled clause: ${JSON.stringify(T.stepCounts)}   (action = outside the list but has a Step.op in 2.9; unit = no Step.op, a continuous effect; trigger = no derived trigger or a verb outside E5b's trigger list; kind = unit nobody builds)`);
const outsideSorted = Object.entries(T.actionOutsideCounts).sort((a, b) => b[1] - a[1]);
const verbOf = (k: string): string => k.replace(/ \(event\)$/, "");
say(`ACTION outside the list (has a Step.op in 2.9: destroy, exile, damage, remove-counter, tap, put/return elsewhere), by unhandled clauses: ${outsideSorted.filter(([k]) => isStepOp(verbOf(k))).slice(0, 20).map(([k, v]) => `${k} ${v}`).join(", ")}`);
say(`UNIT-LESS (continuous effect or no Step.op: grant-ability, modify-pt, cant, animate, a tax, prevent ...; "(event)" = an emitted event name, not a printed action), by unhandled clauses: ${outsideSorted.filter(([k]) => !isStepOp(verbOf(k))).slice(0, 25).map(([k, v]) => `${k} ${v}`).join(", ")}`);
say("'other' (stored verb the model could not name), by the clause's first words (clauses, deck slots):");
for (const [t, v] of Object.entries(T.otherByText).sort((a, b) => b[1].slots - a[1].slots).slice(0, 12)) say(`   ${String(v.clauses).padStart(4)} ${String(v.slots).padStart(5)}  ${t}`);
say(`   (\`other:no-max-hand-size\` is carved out as its own verb: ${T.actionOutsideCounts["other:no-max-hand-size"] ?? 0} clauses)`);
say(`cards with unknownTriggers ${F.cardsUnknownTriggers}, with unclaimed ${F.cardsUnclaimed}, refused-trigger abilities ${F.refusedTrigger} (reported only: unknownTriggers and unclaimed are not part of the definition, though spec 2.4 lists them as unhandled)`);
say();
say("== SEGMENT KINDS (clauses) ==");
say(Object.entries(T.segKinds).map(([k, v]) => `${k} ${v}${ADV.segKinds[k] !== undefined ? ` (advisor ${ADV.segKinds[k]})` : ""}`).join("; "));
say();
say("== SIDE BY SIDE WITH THE ADVISOR (spec 2.4 / 2.9, section 4 E0); measured | advisor ==");
const row = (label: string, mine: string, adv: string): void => { say(`${label.padEnd(58)}${mine.padEnd(34)}| ${adv}`); };
row("distinct cards", String(pop.length), String(ADV.distinctCards));
row("clauses (ability, mode, chapter, granted)", String(T.clauses), String(ADV.clauses));
row("abilities", String(F.abilities), String(ADV.abilities));
row("clauses with >= 2 abilities", `${T.multiAbility} (${pct(T.multiAbility, T.clauses)})`, `${ADV.multiAbilityClauses} (29.6%)`);
row("  abilities in them", `${T.abilitiesInMulti} (${pct(T.abilitiesInMulti, F.abilities)})`, `${ADV.abilitiesInMulti} (52.1%)`);
row("clauses with >= 2 sentences", `${T.multiSentence} (${pct(T.multiSentence, T.rulesClauses)} of rules clauses)`, `${ADV.multiSentence} (21.6%)`);
row("clauses with a link word", `${T.clausesWithLink} (${pct(T.clausesWithLink, T.rulesClauses)})`, `${ADV.clausesWithLink} (25.2%)`);
row("  link other than then, carried nowhere by derive", `${T.clausesLinkUncarried}, on ${T.cardsLinkUncarried} cards`, `${ADV.linkUncarriedClauses}, on ${ADV.linkUncarriedCards} cards`);
row("per deck, nonland cards with such a link", sp(D.spreads.linkUncarried), ADV.perDeckLink);
row("abilities with effect.kind \"\"", `${F.emptyKind} (${pct(F.emptyKind, F.abilities)}) on ${F.cardsWithEmptyKind} cards`, `${ADV.emptyKind} (29.2%) on 3,468 cards`);
row("  their emits (top)", Object.entries(F.emitsOfEmpty).sort((a, b) => b[1] - a[1]).slice(0, 5).map(([k, v]) => `${k} ${v}`).join(", "), "dies 1387, sacrifice 829, exiled 747, enters 474, discard 340");
row("optional on abilities / stored optional actions", `${F.optionalAbilities} / ${F.storedOptionalActions}`, `${ADV.optionalAbilities} / ${ADV.storedOptional}`);
const rawOptional = [...storedDocs.values()].reduce((n, d) => n + (d.clauses ?? []).flatMap((k) => k.actions ?? []).filter((a) => a.optional === true).length, 0);
row("  stored optional actions, raw `clauses` field (the advisor's) vs `canonical` (what derive reads)", `${rawOptional} vs ${F.storedOptionalActions}`, `${ADV.storedOptional}`);
row("printed may clauses; stored carries; derive carries", `${F.mayClauses}; ${pct(F.mayStored, F.mayClauses)}; ${pct(F.mayDerive, F.mayClauses)}`, `${ADV.mayClauses}; 88.9%; 0.8%`);
row("model action order differs (comparable multi-action clauses)", `${T.order.differs} of ${T.order.comparable} (grammar ${T.order.grammar.differs} of ${T.order.grammar.comparable}; words ${T.order.words.differs} of ${T.order.words.comparable})`, `${ADV.orderDiffers} of ${ADV.orderComparable}`);
row("opponent-controlled trigger cards; decks holding one", `${F.oppTriggerCards}; ${decks.filter((d) => d.cardIds.some((i) => derived.get(i)?.abilities?.some((a) => a.kind === "triggered" && a.trigger?.subject?.control === "opp"))).length}`, `${ADV.oppTriggerCards}; ${ADV.decksWithOpp}`);
row("opponent trigger verbs (abilities)", Object.entries(F.oppTriggerVerbs).sort((a, b) => b[1] - a[1]).slice(0, 8).map(([k, v]) => `${k} ${v}`).join(", "), Object.entries(ADV.oppVerbs).map(([k, v]) => `${k} ${v}`).join(", "));
row("cards: any-controlled step or cast trigger", String(F.anyControlCards), String(ADV.anyControlCards));
row("own-draw clauses; with a sibling outside the list (population only)", `${F.ownDrawClauses}; ${pct(F.ownDrawWithOutsideSibling, F.ownDrawClauses)}`, `${ADV.ownDraw}; ${ADV.ownDrawOutside} (advisor, whole corpus; by Effect.kind, approximated list)`);
row("self-loss / mana-rider abilities (claimsNothing)", `${F.selfLoss} / ${F.manaRider}`, `${ADV.selfLoss} / ${ADV.manaRider} (advisor, whole corpus)`);
row("self-cast triggers (abilities; cards)", `${F.selfCastTriggers}; ${F.selfCastTriggerCards}`, `${ADV.selfCast} (advisor, whole corpus)`);
row("cards the grammar reads completely", `${pop.filter((p) => p.census.grammarComplete).length} (${pct(pop.filter((p) => p.census.grammarComplete).length, pop.length)})`, `${ADV.grammarComplete} (82.3%)`);
row("cards derived from stored model clauses", String(sourceCounts.model ?? 0), String(ADV.modelClauseCards));
say();
say("per link word: printed clauses | derive carries | stored carries | grammar carries (lower bound) | uncarried by derive; advisor in brackets");
for (const r of T.linkTable) { const a = ADV.links[r.link] ?? [920, 0, 0, 0]; say(`  ${r.link.padEnd(10)}${String(r.printed).padStart(6)} | ${String(r.derive).padStart(5)} | ${String(r.stored).padStart(5)} | ${String(r.grammar).padStart(5)} | ${String(r.uncarried).padStart(5)}    [${a.join(" | ")}]`); }
say();
say("== HOW TODAY'S OPTIONS-ON PATH COUNTS A GATED TRIGGERED DRAW (spec 2.4: [i], goldfish.ts:944-948; the entry passes no `gates`) ==");
say(`cards holding a triggered draw-card ability with a gate: ${gatedDraw.cards}; of them ${gatedDraw.readable} have a trigger drawOf reads (self-enters, or your upkeep / end step); ${gatedDraw.readableCounted} of those ${gatedDraw.readable} count in full (the entry passes no gates, so w = 1); ${gatedDraw.cards - gatedDraw.readable} are skipped for their trigger event${gatedDraw.examplesNot.length ? ` (e.g. ${gatedDraw.examplesNot.join(", ")})` : ""}; readable but NOT counted: ${gatedDraw.readableNotCounted.join(", ") || "none"}`);
say();
say("== ORDER CHECK: examples where stored order differs from printed order ==");
for (const e of T.order.examples) say(`  ${e}`);
say();
say(`== WORKLIST: ${W.length} cards not executable now, by deck weight (top ${worklistN}); step = first step that makes the card executable ==`);
for (const w of W.slice(0, worklistN)) say(`  ${String(w.decks).padStart(3)} decks  ${w.name}  [${w.step}, ${w.class}]  ${w.reasons.join("; ")}`);
const byStep: Record<string, { cards: number; slots: number }> = {};
for (const w of W) { const e = (byStep[w.step] ??= { cards: 0, slots: 0 }); e.cards++; e.slots += w.decks; }
say(`worklist by step (cards, deck slots): ${JSON.stringify(byStep)}`);

say();
const MG = marginalGains(pop);
const gp = (g: { clauses: number; cards: number; slots: number }, t: { clauses: number; cards: number; slots: number }): string => `clauses ${pct(g.clauses, t.clauses)}, cards ${pct(g.cards, t.cards)}, deck slots ${pct(g.slots, t.slots)}`;
say("== WHICH OUTSIDE VERBS BUY WHAT (the E5b verb list is the owner's decision) ==");
say("Per level: the base (nothing outside the list added), each outside ACTION verb added ALONE (+clauses, +cards, +deck slots; deck slots = cards weighted by the decks holding them), a greedy cumulative order by deck slots, and every outside verb added. A clause with a unit nobody builds, no clause record, or no derived trigger is never cleared.");
for (const [lv, label] of [["now", "now (counterfactual)"], ["cf1", "with CF1 (baseline)"], ["cf12", "with CF1 + CF2"]] as const) {
  const m = MG[lv];
  say(`-- ${label}: base ${gp(m.base, m.totals)}; ALL outside action and trigger verbs added: ${gp(m.all, m.totals)}`);
  say(`   group totals (clauses | cards | deck slots): every ACTION verb added ${gp(m.groups.action, m.totals)}; every UNIT verb added ${gp(m.groups.unit, m.totals)}; both ${gp(m.groups.both, m.totals)}`);
  say("   context: destroy, exile and damage include sweepers that hit our own board (Blasphemous Act, Austere Command), so they need a target policy, not a no-op.");
  say("   single verb added alone (sorted by deck-slot gain):");
  for (const r of m.rows.slice(0, 20)) say(`     ${r.verb.padEnd(26)}${(isStepOp(r.verb) ? "[action]" : "[unit]").padEnd(10)}+${r.clauses} clauses  +${r.cards} cards  +${r.slots} slots`);
  if (lv !== "now") { say("   greedy cumulative (by deck slots):"); for (const g of m.greedy) say(`     + ${g.verb.padEnd(24)}${(isStepOp(g.verb) ? "[action]" : "[unit]").padEnd(10)}-> ${gp(g, m.totals)}`); }
  if (lv !== "now") { say("   one TRIGGER verb outside E5b's list added alone:"); for (const r of m.triggerRows.slice(0, 8)) say(`     ${r.verb.padEnd(26)}+${r.clauses} clauses  +${r.cards} cards  +${r.slots} slots`); }
}
say();
say("== CF2 COMPOSITION: cards whose first step is CF2 (cards, deck slots) ==");
for (const c of cf2Composition(pop)) say(`  ${String(c.cards).padStart(4)} cards ${String(c.slots).padStart(5)} slots  ${c.key}   e.g. ${c.examples.join(", ")}`);
say();
say("== CF3-CF5 ARE NOT FULLY SIZED BY THIS CENSUS. Reported only, among clauses and cards executable at each level ==");
const LS = laterSizing(pop);
for (const lv of ["now", "cf1", "cf12"] as const) say(`  ${lv}: printed counted amount with no scaling record (CF5) ${LS[lv].countedNoScaling} clauses; printed duration (CF3) ${LS[lv].duration} clauses; cards holding a keyword with a cost or parameter (CF3) ${LS[lv].keywordCards}`);
say(`  CF3 fields already gated at CF3 (additional cost, alternative cost, timing limit), clauses: ${JSON.stringify(T.laterNeeds)}`);
say();
say("== NOTES (no fix) ==");
const PRE = /\b(?:treasure|clue|food|blood|map|powerstone|junk|gold|shard|incubator) tokens?\b|\binvestigate\b/i;
for (const lv of ["now", "cf1", "cf12"] as const) {
  let n = 0, pre = 0;
  for (const p of pop) for (const k of p.census.clauses) if (k.rules && k.executable[lv] && k.actions.includes("create")) { n++; if (PRE.test(k.text)) pre++; }
  say(`  executable ${lv} clauses with \`create\`: ${n}, of which name a predefined token (waits for E7a): ${pre}; all of them are event-only at E5b (predefined tokens wait for E7a, creature tokens for E7b)`);
}
say("  selfLost (self on the effect subject) needs a grammar reading: a clause the grammar did not read is never flagged (the advisor measured 66 such clauses).");
say("  who is a closed noun list (WHO_RE) plus the grammar's actor: a performer phrased outside it is missed (the advisor measured 10 clauses).");
say();
say(`== NONLAND WORKLIST: ${worklist(nonlandPop).length} nonland cards not executable now, by deck weight (top ${worklistN}) ==`);
for (const w of worklist(nonlandPop).slice(0, worklistN)) say(`  ${String(w.decks).padStart(3)} decks  ${w.name}  [${w.step}, ${w.class}]  ${w.reasons.join("; ")}`);

if (values["stored-free"]) {
  // ---- E5c: the stored-free verdict (`censusInputOf`, no `cardClauses.canonical`, no clauseSource) against the with-stored verdict above.
  const free = new Map<string, ReturnType<typeof classifyCard>>();
  for (const p of pop) { const dc = dcById.get(p.id); if (dc) free.set(p.id, classifyCard(censusInputOf(dc), censusExtraOf(dc), DEFAULT_OPTIONS)); }
  const reasonStep = (k: { step: string }): string => k.step;
  const cc = { clauses: 0, now: 0, cls: 0, step: 0, any: 0, nowGain: 0, nowLoss: 0 }, kc = { cards: 0, now: 0, cls: 0, step: 0, any: 0, nowGain: 0, nowLoss: 0 }, kw = { slots: 0, now: 0, cls: 0, step: 0, any: 0 };
  const ww = { clauses: 0, now: 0, cls: 0, step: 0, any: 0 };
  let shapeMismatch = 0, noFree = 0;
  const diffCards: { name: string; decks: number; withS: typeof pop[number]["census"]; without: typeof pop[number]["census"] }[] = [];
  for (const p of pop) {
    const f = free.get(p.id);
    if (!f) { noFree++; continue; }
    const a = p.census;
    if (a.clauses.length !== f.clauses.length) shapeMismatch++;
    // per rules clause (clause i of both sides is the same printed clause: both read `segment()`)
    let clauseAny = false;
    for (let i = 0; i < Math.min(a.clauses.length, f.clauses.length); i++) {
      const x = a.clauses[i]!, y = f.clauses[i]!;
      if (!x.rules) continue;
      cc.clauses++; ww.clauses += p.decks;
      const dNow = x.executable.now !== y.executable.now, dCls = x.class !== y.class, dStep = reasonStep(x) !== reasonStep(y);
      if (dNow) { cc.now++; ww.now += p.decks; if (y.executable.now) cc.nowGain++; else cc.nowLoss++; }
      if (dCls) { cc.cls++; ww.cls += p.decks; }
      if (dStep) { cc.step++; ww.step += p.decks; }
      if (dNow || dCls || dStep) { cc.any++; ww.any += p.decks; clauseAny = true; }
    }
    if (!a.hasRules) continue;
    kc.cards++; kw.slots += p.decks;
    const dNow = a.executable.now !== f.executable.now, dCls = a.class !== f.class, dStep = a.step !== f.step;
    if (dNow) { kc.now++; kw.now += p.decks; if (f.executable.now) kc.nowGain++; else kc.nowLoss++; }
    if (dCls) { kc.cls++; kw.cls += p.decks; }
    if (dStep) { kc.step++; kw.step += p.decks; }
    if (dNow || dCls || dStep || clauseAny) { kc.any++; kw.any += p.decks; diffCards.push({ name: p.name, decks: p.decks, withS: a, without: f }); }
  }
  say();
  say("== E5c: STORED-FREE VERDICT (censusInputOf: no cardClauses.canonical, no clauseSource) AGAINST THE WITH-STORED VERDICT ABOVE ==");
  say(`cards compared ${kc.cards} (with rules clauses); no DeckCard ${noFree}; clause-count mismatches ${shapeMismatch}. 'step' = the clause's / card's first step that clears it (none = executable now).`);
  say(`                          per RULES CLAUSE (of ${cc.clauses})     per CARD (of ${kc.cards})     deck-weighted clauses (of ${ww.clauses})   deck-weighted cards (of ${kw.slots} slots)`);
  const row2 = (label: string, c: number, k: number, w: number, s: number): void => say(`${label.padEnd(26)}${(`${c} (${pct(c, cc.clauses)})`).padEnd(30)}${(`${k} (${pct(k, kc.cards)})`).padEnd(24)}${(`${w} (${pct(w, ww.clauses)})`).padEnd(36)}${s} (${pct(s, kw.slots)})`);
  row2("executable now differs", cc.now, kc.now, ww.now, kw.now);
  say(`   of them: free GAINS executable ${cc.nowGain} clauses / ${kc.nowGain} cards; free LOSES it ${cc.nowLoss} clauses / ${kc.nowLoss} cards`);
  row2("class differs", cc.cls, kc.cls, ww.cls, kw.cls);
  row2("reason step differs", cc.step, kc.step, ww.step, kw.step);
  row2("any of the three differs", cc.any, kc.any, ww.any, kw.any);
  say(`top 20 differing cards by deck count (with-stored | stored-free: [step, class, executable now] reasons):`);
  const rs = (c: { step: string; class: string; executable: { now: boolean }; reasons: string[] }): string => `[${c.step}, ${c.class}, now ${c.executable.now}] ${c.reasons.join("; ") || "-"}`;
  for (const d of diffCards.sort((a, b) => b.decks - a.decks || a.name.localeCompare(b.name)).slice(0, 20)) say(`  ${String(d.decks).padStart(3)} decks  ${d.name}\n        with stored: ${rs(d.withS)}\n        stored-free: ${rs(d.without)}`);
}

console.log(out.join("\n"));
if (values.json) {
  writeFileSync(values.json, JSON.stringify({
    deriveVersion: DERIVE_VERSION, commit, decks: decks.length, coverage: { spec: E5B_COVERAGE_SPEC, assumed: E5B_COVERAGE_ASSUMED }, advisor: ADV,
    population: { cards: pop.length, rulesCards: rulesCards.length, nonlandRulesCards: nonlandRules.length, sourceCounts },
    sensitivity, tables: T, marginal: MG, cf2: cf2Composition(pop), laterSizing: LS, figures: F, perDeck: D, gatedDraw, worklist: W,
    cards: pop.map((p) => ({ id: p.id, name: p.name, decks: p.decks, isLand: p.isLand, executable: p.census.executable, step: p.census.step, class: p.census.class, reasons: p.census.reasons })),
  }, null, 1));
  console.log(`wrote ${values.json}`);
}
