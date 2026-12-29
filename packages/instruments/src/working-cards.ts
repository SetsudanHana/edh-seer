/** FREE (Mongo read-only). THE WORKING-CARDS RATCHET (#1993, "cards first"): over OWN-71 + PRE-206 (the sim instruments' 277 decks), per deck and overall, how many of the cards that draw, ramp, make Treasures, make creature tokens, make Clues or Food, copy a creature or cycle DO that job in the sim. The rules are in `working-cards-core.ts`.
 *  WHAT RUNS is the sim's own answer: each deck plays `--trials` games (default 40) of the product's greedy arm, and a clause runs when the result's not-run list does not name it; `declined` is that list's own reason. The clauses the form cannot read come from the reviewed list `packages/instruments/working-cards-list.json`, and any problem with the list (a row for a clause that now reads, an unread clause with a job and no row) is exit 1.
 *  THE FIRED SHARE, printed and not banked (any change of the pilot moves it): of the games that saw a working card, the share in which it did its job (the step ran, for a fetchland it was cracked), and the working cards that never did.
 *  The snapshot is `packages/instruments/working-cards.json`, stamped with DERIVE_VERSION. Exit 1 when a job's working total FALLS, and when it RISES (or any count moves) and is not banked, as `engine-handled.ts` does. `--bank` rewrites it. About half a minute.
 *
 *  Usage: npx tsx packages/instruments/src/working-cards.ts [--bank] [--trials N] [--decks] [--unlisted] [--tokens] [--cycling]
 *  `--tokens`: the same count with the engine's option `tokens` on (`sim/engine/tokens.ts`), printed beside the bank and never banked; the fired share is not printed. A Clue counts, for it is cracked, and a Food where the deck has a payoff for it (the run lists one that is only kept: "Food Token"). A maker of creature tokens counts whether anything uses them or not, so beside it stands how many card slots have a clause of their deck that hears, asks for, counts or gives up a token they make (`token-uses.ts`; the maker's own other clauses count).
 *  `--cycling`: the same count with the engine's option `cycling` on (`sim/engine/cycling.ts`), printed beside the bank and never banked, without the fired share: a card works when the pilot may cycle it (`cyclingRun`), and those it reads and never cycles are named. Rows of a DERIVE_VERSION before 649 hold no cycling record, so there the record is derived in memory from the card's printed text; nothing is written.
 *  Every run prints how many clauses do not read, have no row and name no job; `--unlisted` lists them.
 *  A card that needs a creature of ours to give up counts as one that can fire where its clause runs (`stateOf`), and stays under `gone` where it does not. */
import { readFileSync, writeFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { connect, loadConfig, mongoLookup, parseDecklistSections } from "@edh-seer/data";
import { parseCommanderBox } from "@edh-seer/data/sections";
import type { Precon } from "@edh-seer/data/precons";
import { createTagsLookup, deriveCardTags, deriveInputOf, DERIVE_VERSION } from "@edh-seer/tagger";
import { buildDeckCards } from "@edh-seer/matcher/deck-cards";
import { isFetchSource } from "@edh-seer/matcher/mana-lines";
import { resolveDeck } from "@edh-seer/matcher/orchestrate";
import { planCard } from "@edh-seer/matcher/sim-clause-plan";
import { CREATURE_MODE } from "@edh-seer/matcher/sim-clauses";
import { deathsOf } from "@edh-seer/matcher/sim-half-card";
import { readCard, readCounting } from "@edh-seer/matcher/sim-more-triggers";
import { kindsMade, tokenCardOf, withTokens } from "@edh-seer/matcher/sim-tokens";
import { tokenUses } from "@edh-seer/matcher/sim-token-uses";
import { simulateLegacy } from "@edh-seer/matcher/sim-engine-legacy";
import { legacyCallOf, pairArmOptions } from "@edh-seer/matcher/sim-entry";
import { EV_SACRIFICE } from "@edh-seer/matcher/sim-events";
import { answerNames } from "@edh-seer/matcher/sim-held-answers";
import { markDeck } from "@edh-seer/matcher/sim-policy";
import { countsAsLand } from "@edh-seer/matcher/typeline";
import type { DeckCard } from "@edh-seer/matcher/types";
import { calibrationDecks, preconDecks } from "./frozen-snapshot-decks.js";
import { COUNT_KEYS, JOBS, compareToSnapshot, count, cyclingRun, emptyDeck, firedSummary, indexList, jobClauses, listProblems, snapshotProblems, stateOf, sumDecks, unlisted, type CardRun, type DeckCounts, type Fired, type Job, type JobClause, type ListRow, type WorkingSnapshot } from "./working-cards-core.js";

const SNAPSHOT = "packages/instruments/working-cards.json", LIST = "packages/instruments/working-cards-list.json", TURNS = 10;
const { values } = parseArgs({ options: { bank: { type: "boolean", default: false }, trials: { type: "string", default: "40" }, decks: { type: "boolean", default: false }, unlisted: { type: "boolean", default: false }, tokens: { type: "boolean", default: false }, cycling: { type: "boolean", default: false } }, strict: true });
const trials = Number(values.trials);
if (values.bank && (values.tokens || values.cycling)) { console.error("working-cards: --tokens and --cycling are printed, never banked"); process.exit(1); }

const store = await connect(loadConfig());
// The decks share most of their cards, and no deck here asks for combos: each card and its tags are fetched once.
const once = <T>(f: (k: string) => Promise<T>): ((k: string) => Promise<T>) => { const m = new Map<string, Promise<T>>(); return (k) => { let p = m.get(k); if (p === undefined) { p = f(k); m.set(k, p); } return p; }; };
const mongo = mongoLookup(store), tags = createTagsLookup(store.db);
const lookup = { findByName: once((n) => mongo.findByName(n)), allCombos: async () => [] }, tagsLookup = { findOne: once((id) => tags.findOne(id)) };
const loaded: { id: string; commanders: DeckCard[]; library: DeckCard[] }[] = [];
const precons = JSON.parse(readFileSync("packages/data/precons.json", "utf8")) as Precon[];
for (const d of [...calibrationDecks(), ...preconDecks(precons)]) {
  const sections = parseDecklistSections(d.decklist);
  const r = await resolveDeck(d.commanders?.trim() ? parseCommanderBox(d.commanders) : sections.commanders, sections.deck, lookup, []);
  if (r.missing.length > 0) throw new Error(`${d.id}: ${r.missing.length} card(s) did not resolve: ${r.missing.slice(0, 5).join(", ")}`);
  const cmd = new Set(r.commanderResolved), cards = await buildDeckCards(r.cards, lookup, tagsLookup);
  loaded.push({ id: d.id, commanders: cards.filter((dc) => cmd.has(dc.card.name)), library: cards.filter((dc) => !cmd.has(dc.card.name)) });
}
await store.close();

/** The first version whose rows hold the cycling records (`CardTags.faces`). */
const CYCLING_ROWS = 649;
if (values.cycling && DERIVE_VERSION < CYCLING_ROWS) for (const dc of new Set(loaded.flatMap((d) => [...d.commanders, ...d.library]))) {
  if (dc.tags === null || !/cycling/i.test(dc.card.oracleText ?? "")) continue;
  const { faces } = deriveCardTags(deriveInputOf(dc.card as never, dc.tags.oracleId, dc.card.name, []));
  if (faces !== undefined) dc.tags = { ...dc.tags, faces };
}

const rows = JSON.parse(readFileSync(LIST, "utf8")) as ListRow[];
const byName = new Map(loaded.flatMap((d) => [...d.commanders, ...d.library]).map((dc) => [dc.card.name, dc]));
const wrong = listProblems(byName, rows);
if (wrong.length > 0) { console.error(`working-cards: ${wrong.length} problem(s) with ${LIST}\n${wrong.join("\n")}`); process.exit(1); }
const silent = unlisted(byName, rows);
if (values.unlisted) for (const x of silent) console.log(`${x.card}#${x.clause} | ${x.text.replace(/\n/g, " / ")}`);
const index = indexList(rows);
const clausesOfCard = new Map<string, JobClause[]>([...byName].map(([n, dc]) => [n, jobClauses(readCard(dc), index)]));

/** The step that does the job, by the op of the run step. */
const DOES: Readonly<Record<string, readonly Job[]>> = { draw: ["draw"], put: ["ramp"], return: ["ramp"], create: ["treasure", "tokens", "clueFood", "copies"] };
const decks: Record<string, DeckCounts> = {};
/** The working makers of creature tokens, by slot, and those with a use of one in their deck. */
const makers = { slots: 0, used: 0, idle: new Map<string, number>() };
/** `--cycling`: the cards with a cycling job that the pilot does not cycle, by slot. */
const idleCyclers = new Map<string, number>();
const fired = new Map<Job, Map<string, Fired>>(JOBS.map((j) => [j, new Map()]));
for (const d of loaded) {
  const all = [...d.commanders, ...d.library], held = answerNames(all);
  const call = legacyCallOf(d.commanders, d.library, pairArmOptions({ trials, turns: TURNS, answers: held.answers, protection: held.protection, reportUnhandled: true, tokens: values.tokens, cycling: values.cycling }, 0));
  // The cards as the run reads them, in the order of `all`.
  const read = values.tokens ? withTokens(all.map(readCounting)) : all.map(readCard), deaths = deathsOf(read);
  const did = new Set<string>(), seen: ReadonlySet<string>[] = [];
  const result = simulateLegacy(call.library, { ...call.options,
    clauseTrace: (e) => {
      if (e.kind === "step") for (const j of DOES[e.card] ?? []) did.add(`${e.trial}|${j}|${e.clause}`);
      else if (e.kind === "emit" && e.event === EV_SACRIFICE) did.add(`${e.trial}|crack|${e.card}`);
    },
    observe: (g) => { if (g.turn === TURNS) seen[g.trial] = new Set(g.drawn); } });
  const notRun = new Map<string, string>([...(result.unhandled ?? []), ...(result.needsOpponents ?? [])].map((u) => [`${u.card}#${u.clause}`, u.reason]));
  const library = [...call.library], commander = new Set(d.commanders.map((dc) => dc.card.name));
  const marks = markDeck(library, (i) => countsAsLand(library[i]!.card), d.commanders, { gateDeck: library, vanillaUnread: true, ...held });
  const isHeld = new Set(library.filter((_, i) => marks.library[i]!.held !== undefined).map((dc) => dc.card.name));
  const deck = emptyDeck(), done = new Set<string>();
  // Of the cards that are cast: a held one never is, and a cost the run declined is a row of it.
  const plans = !values.tokens ? [] : all.map((dc, i) => ({ name: dc.card.name, ...planCard(read[i]!, commander.has(dc.card.name), countsAsLand(dc.card) ? "tapped" : undefined, deaths) })).filter((p) => !isHeld.has(p.name));
  const uses = values.tokens ? tokenUses(read, plans.map((p) => (p.cost !== undefined && notRun.has(`${p.name}#${p.cost.clause}`) ? undefined : p.cost)), plans.flatMap((p) => p.run.filter((x) => !notRun.has(`${p.name}#${x.clause}`)))) : undefined;
  for (const [at, dc] of all.entries()) {
    const name = dc.card.name, clauses = clausesOfCard.get(name)!;
    if (clauses.length === 0) continue;
    const reason = (c: number): string | undefined => notRun.get(`${name}#${c}`);
    // A fetchland's activation is the land path's, so no clause of the plan holds it: it runs (owner: a fetchland is working ramp).
    const fetch = countsAsLand(dc.card) && isFetchSource(dc);
    // Read for the mode a "choose one" takes; whether the clause runs is the result's to say. (The template of a land's own enters-tapped clause only has to be one that was read.)
    const defs = planCard(read[at]!, commander.has(name), countsAsLand(dc.card) ? "tapped" : undefined, deaths).run;
    const run: CardRun = {
      held: isHeld.has(name),
      declined: (c) => reason(c)?.startsWith("declined:") === true,
      // The steps that RUN must do the job: a "choose one" runs one mode, and it may be another one.
      runs: (c, job) => { if (reason(c) !== undefined) return false; const def = defs.find((x) => x.clause === c); if (job === "tokens" && (def?.leftOut?.some((x) => x.reason === CREATURE_MODE) === true || (def?.creature !== undefined && reason(def.creature.clause) !== undefined))) return false; if (job === "clueFood" && def?.steps.some((x) => x.token !== undefined && notRun.has(`${tokenCardOf(x.token).card.name}#1`)) === true) return false; return def === undefined ? fetch && job === "ramp" : def.modes === undefined || def.steps.some((x) => DOES[x.op]?.includes(job) === true && (job !== "ramp" || x.to === "battlefield")); },
    };
    const cyc = values.cycling ? cyclingRun(dc, clauses, run) : undefined;
    for (const job of JOBS) {
      const s = cyc === undefined ? stateOf(clauses, job, run) : stateOf(cyc.clauses, job, cyc.run(job));
      if (s === undefined) continue;
      if (cyc !== undefined && (job === "cycling" || job === "typecycling") && s.state !== "working") idleCyclers.set(`${name} (${s.state})`, (idleCyclers.get(`${name} (${s.state})`) ?? 0) + 1);
      count(deck[job], s);
      if (uses !== undefined && job === "tokens" && s.state === "working") {
        makers.slots++;
        if ([...kindsMade(defs.filter((x) => s.by.includes(x.clause)))].some(uses)) makers.used++; else makers.idle.set(name, (makers.idle.get(name) ?? 0) + 1);
      }
      if (s.state !== "working" || done.has(`${job}|${name}`)) continue;
      done.add(`${job}|${name}`);
      const f = fired.get(job)!, row = f.get(name) ?? { seen: 0, did: 0 };
      for (let g = 0; g < trials; g++) {
        if (!commander.has(name) && seen[g]?.has(name) !== true) continue;
        row.seen++;
        if (s.by.some((c) => did.has(`${g}|${job}|${name}#${c}`)) || (fetch && did.has(`${g}|crack|${name}`))) row.did++;
      }
      f.set(name, row);
    }
  }
  decks[d.id] = deck;
}

const now: WorkingSnapshot = { format: 1, deriveVersion: DERIVE_VERSION, decks, overall: sumDecks(Object.values(decks)) };
const bad = snapshotProblems(now);
if (bad.length > 0) { console.error(bad.join("\n")); process.exit(1); }
const n = Object.keys(decks).length;
console.log(`working-cards: DERIVE_VERSION ${DERIVE_VERSION}; ${n} decks; card slots per deck (gone = needs a creature of ours to die or leave)`);
console.log(`${silent.length} unread clause(s) of ${new Set(silent.map((x) => x.card)).size} cards have no row in the list and name no job (--unlisted lists them)`);
const line = (label: string, c: DeckCounts[Job], by: number): string => `${label.padEnd(13)}${COUNT_KEYS.map((k) => (c[k] / by).toFixed(by === 1 ? 0 : 2).padStart(10)).join("")}`;
console.log(`${"job".padEnd(13)}${COUNT_KEYS.map((k) => k.padStart(10)).join("")}`);
for (const j of JOBS) console.log(line(j, now.overall[j], n));
if (values.decks) for (const [id, d] of Object.entries(decks)) { console.log(id); for (const j of JOBS) console.log(line(`  ${j}`, d[j], 1)); }
if (values.tokens) console.log(`of the ${makers.slots} card slots that make creature tokens and work, ${makers.used} have a use of one in their deck; most often without: ${[...makers.idle].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1)).slice(0, 10).map(([k, c]) => `${k} ${c}`).join("; ")}`);
if (values.cycling) console.log(`cards with cycling that the pilot does not cycle, in card slots: ${[...idleCyclers].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1)).map(([k, c]) => `${k} ${c}`).join("; ") || "none"}`);
const plain = !values.tokens && !values.cycling;
if (plain) console.log(`fired share (greedy arm, ${trials} games a deck, T${TURNS}): of the games that saw a working card, it did its job in`);
if (plain) for (const j of JOBS) { const f = firedSummary(fired.get(j)!); if (f.seen > 0) console.log(`  ${j.padEnd(11)} ${(100 * f.share).toFixed(1)}% (${f.did} of ${f.seen}); working cards seen in 20 games or more that never did: ${f.never.length}${f.never.length > 0 ? ` (${f.never.join("; ")})` : ""}`); }

if (values.bank) {
  // One deck a line, so a moved deck is one line of the diff.
  const body = Object.entries(decks).map(([id, d]) => `  ${JSON.stringify(id)}: ${JSON.stringify(d)}`).join(",\n");
  writeFileSync(SNAPSHOT, `{\n "format": 1,\n "deriveVersion": ${DERIVE_VERSION},\n "decks": {\n${body}\n },\n "overall": ${JSON.stringify(now.overall)}\n}\n`);
  console.log(`banked ${SNAPSHOT}`);
} else {
  const v = compareToSnapshot(now, JSON.parse(readFileSync(SNAPSHOT, "utf8")) as WorkingSnapshot);
  console.log(`working-cards: ${v.message}`);
  if (v.exit !== 0) process.exit(1);
}
