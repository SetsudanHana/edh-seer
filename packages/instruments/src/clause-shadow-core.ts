/** THE CLAUSE SHADOW (E5b T1, #1993), pure half: put every card of a population into ONE class by comparing the reading today's extractors give it (`compileDefs`: `drawOf`, `landToHandOf`, `tutorFilter`, the fetch land and the fetch spell) with the
 *  ClauseDefs compiled from its card form (`compileClausesDetailed`). Report-only: nothing the sim plays moves.
 *
 *  The OLD reading is a record of nine facts a def holds (`OldReading`); the NEW reading is the same nine facts derived from the compiled clauses (`newReadingOf`). They are compared key by key:
 *   - kept     every fact the old read, the new reads the same; the new reads nothing the old did not (it may compile more steps, which are listed as `extras`: Faithless Looting's discard);
 *   - gained   the old read nothing, and the new compiled a clause (a non-mana one);
 *   - changed  both read, but a fact differs, is missing while another is kept, or is read by the new alone: `how` says each;
 *   - lost     the old read something and the new reads none of it: the first reason the unit that holds it did not compile (`skipped`);
 *   - neither  neither read anything (counted, not listed).
 *  A commander gets no draws or effects today (`compileDefs`: a mana ability and nothing else, #1985), so a card that is only ever a commander has an empty old reading.
 *  CEILING: the old reading of a card is its reading in the FIRST deck that holds it in the library (a conditional accelerant or a gated draw can read differently per deck); `deckDependent` counts the cards whose reading differs between decks (measured 2026-12-17 over the 277 decks: 0 of 7,815). */
import type { DeckCard } from "@edh-seer/matcher/types";
import { compileDefs, drawFxOf, fetchOf, tutorOf, toHandOf, type CardDef } from "@edh-seer/matcher/sim-compile";
import { compileClausesDetailed, type ClauseAmount, type ClauseDef, type Skipped } from "@edh-seer/matcher/sim-clauses";
import { markDeck } from "@edh-seer/matcher/sim-policy";
import { answerNames } from "@edh-seer/matcher/sim-held-answers";
import { countsAsLand } from "@edh-seer/matcher/typeline";

export const KEYS = ["once", "upkeep", "endStep", "act", "tutor", "toHand", "fetchAct", "fetchSpell"] as const;
export type Key = (typeof KEYS)[number];
/** A fact's value: a number of cards, `true`, or an amount the clause states and does not fix ("x", "count"). */
export type Value = number | "x" | "count" | true;
export type Reading = Partial<Record<Key, Value>>;

const NO_GATES = undefined;

/** What the extractors read for one card, off its compiled def. `fetchSpell` is a nonland whose search finds lands (`searchNames`); `tutor` a cast search for a card of the deck. */
export function oldReadingOf(def: CardDef, isLand: boolean): Reading {
  const r: Reading = {};
  const d = drawFxOf(def);
  if (d !== undefined) {
    if (d.once > 0) r.once = d.once;
    if (d.upkeep > 0) r.upkeep = d.upkeep;
    if (d.endStep > 0) r.endStep = d.endStep;
    if (d.act !== undefined) r.act = d.act.effect.amount;
  }
  if (tutorOf(def) !== undefined) r.tutor = true;
  const h = toHandOf(def);
  if (h > 0) r.toHand = h;
  if (fetchOf(def) !== undefined) r.fetchAct = true;
  if (!isLand && def.searchNames !== undefined) r.fetchSpell = true;
  return r;
}

const amountValue = (a: ClauseAmount | undefined): Value => (a === undefined ? 1 : "fixed" in a ? a.fixed : "x" in a ? "x" : "count");
const plus = (a: Value | undefined, b: Value): Value => (a === undefined ? b : typeof a === "number" && typeof b === "number" ? a + b : typeof b === "number" ? a : b);

/** The same facts, from compiled clauses. `extras` names every compiled step the nine facts do not hold, as `op @ kind (events)`. */
export function newReadingOf(defs: readonly ClauseDef[], isLand: boolean): { reading: Reading; extras: string[] } {
  const r: Reading = {};
  const extras: string[] = [];
  const set = (k: Key, v: Value): void => { r[k] = k === "tutor" || k === "fetchAct" || k === "fetchSpell" ? true : plus(r[k] === true ? undefined : r[k], v); };
  for (const d of defs) {
    const where = `${d.kind}${d.listen.length > 0 ? ` ${d.self ? "self " : ""}${d.listen.join("/")}` : ""}`;
    const phase = d.kind === "triggered" && d.listen.length > 0 && d.listen.every((e) => e === "upkeep" || e === "end-step");
    const selfEnters = d.kind === "triggered" && d.self && d.listen.length === 1 && d.listen[0] === "enters";
    for (const s of d.steps) {
      if (s.op === "draw" && (d.kind === "spell" || selfEnters)) set("once", amountValue(s.amount));
      else if (s.op === "draw" && phase) { set("upkeep", amountValue(s.amount)); if (d.listen.includes("end-step") && !d.listen.includes("upkeep")) set("endStep", amountValue(s.amount)); }
      else if (s.op === "draw" && d.kind === "activated") set("act", amountValue(s.amount));
      else if (s.op === "search") {
        // A search is read by where its card goes: to the hand (a cast tutor), or onto the battlefield (a fetch land's activation; the fetch SPELL of any nonland, whatever its kind: `searchNames`).
        const put = d.steps.find((x) => x.op === "put" || x.op === "return");
        if (put?.to === "hand" && d.kind === "spell") set("tutor", true);
        else if (put?.to === "battlefield") set(d.kind === "activated" && isLand ? "fetchAct" : "fetchSpell", true);
        else extras.push(`search @ ${where}`);
      }
      else if (s.op === "put" || s.op === "shuffle" || s.op === "reveal") continue; // a search's own put, reveal and shuffle
      else extras.push(`${s.op} @ ${where}`);
    }
  }
  return { reading: r, extras };
}

/** `held`: the no-opponents preset NEVER CASTS the card (an answer or a protection spell, `markDeck`'s `held`) in any deck that has it, so neither reading runs and a kept / gained / lost verdict would be about a card nobody plays. */
export type Class = "kept" | "gained" | "changed" | "lost" | "neither" | "held";
export interface CardRow {
  name: string;
  oracleText: string;
  decks: number;
  class: Class;
  old: Reading;
  new: Reading;
  /** changed: how; kept: nothing. */
  how: string[];
  /** compiled steps the nine facts do not hold */
  extras: string[];
  /** lost (and a changed card's missing fact): the first reason the unit holding the fact did not compile. */
  reason?: string;
  /** lost: every reason of each unit holding a lost fact */
  allReasons: string[][];
  commanderOnly: boolean;
  /** in how many of its decks the card is held (never cast); `class` is `held` when that is every deck that has it in the library */
  heldDecks: number;
  /** the class the card would have had, when `held` */
  wouldBe?: Class;
  /** the card's compiled clauses, by id */
  clauses: string[];
}

const same = (a: Value, b: Value): boolean => a === b || (typeof a === "number" && typeof b === "number" && Math.abs(a - b) < 1e-9);
/** The verbs a fact comes from, to find the unit that held it. */
const VERB_OF: Record<Key, string> = { once: "draw", upkeep: "draw", endStep: "draw", act: "draw", tutor: "search", toHand: "search", fetchAct: "search", fetchSpell: "search" };

export function classOf(old: Reading, nw: Reading, compiled: number, skipped: readonly Skipped[]): { class: Class; how: string[]; reason?: string; all: string[][] } {
  const oldKeys = KEYS.filter((k) => old[k] !== undefined);
  if (oldKeys.length === 0) return { class: compiled > 0 ? "gained" : "neither", how: [], all: [] };
  const how: string[] = [];
  let kept = 0, missing = 0;
  let reason: string | undefined;
  /** Every reason of every unit that holds a missing fact: what a fix must clear (one list per unit). */
  const all: string[][] = [];
  for (const k of oldKeys) {
    const o = old[k]!, n = nw[k];
    if (n === undefined) {
      missing++;
      how.push(`${k}: old ${o}, new none`);
      const held = skipped.filter((x) => x.class === "unhandled" && x.verbs.includes(VERB_OF[k]));
      const unit = held[0] ?? skipped.find((x) => x.class === "unhandled");
      reason ??= unit?.reason ?? "compiled, fact unmapped";
      for (const h of held.length > 0 ? held : unit ? [unit] : []) all.push(h.all);
    } else if (same(o, n)) kept++;
    else how.push(`${k}: old ${o}, new ${n}`);
  }
  for (const k of KEYS) if (old[k] === undefined && nw[k] !== undefined) how.push(`${k}: old none, new ${nw[k]}`);
  if (kept === 0 && missing === oldKeys.length) return { class: "lost", how, all, ...(reason !== undefined ? { reason } : {}) };
  return { class: how.length > 0 ? "changed" : "kept", how, all, ...(reason !== undefined ? { reason } : {}) };
}

export interface ShadowDeck { id: string; library: readonly DeckCard[]; commanders: readonly DeckCard[] }

/** The old reading of every library card of a deck, compiled the way `simulateLegacy` does (the deck's own gate deck and accelerant marks; no stripped draws; no gate weigher, as `sim/entry.ts` passes none). */
export function oldReadingsOfDeck(d: ShadowDeck): { readings: Map<string, Reading>; held: Set<string> } {
  const deck = d.library;
  const slots = deck.map((_, i) => i);
  const gateDeck = [...deck, ...d.commanders];
  const cheapest = Math.min(Infinity, ...deck.filter((dc) => !countsAsLand(dc.card)).map((dc) => dc.card.manaValue ?? 0));
  // THE HELD NAMES, as every caller of the entry computes them (`sim-byte-identity`, `sim-unread-core`): over the commanders and the library; the marks then hold an answer that is an instant or sorcery, and a protection spell, under `held`.
  const kinds = answerNames([...d.commanders, ...deck]);
  const marks = markDeck(deck, (i) => countsAsLand(deck[i]!.card), d.commanders, { gateDeck, vanillaUnread: true, answers: kinds.answers, protection: kinds.protection });
  const defs = compileDefs(deck, slots, false, { gateDeck, cheapest, vanillaUnread: true, landColours: undefined }, { cards: d.commanders, slots: d.commanders.map((_, i) => deck.length + i) }, { stripDraws: false, isAccelerant: (s) => !!marks.library[s]!.accel, gates: NO_GATES });
  const out = new Map<string, Reading>();
  const held = new Set<string>();
  deck.forEach((dc, i) => {
    if (!out.has(dc.card.name)) out.set(dc.card.name, oldReadingOf(defs.of.get(i)!, countsAsLand(dc.card)));
    if (marks.library[i]!.held !== undefined) held.add(dc.card.name);
  });
  return { readings: out, held };
}

export interface Shadow { /** compiled clauses holding a `reveal` step, over the distinct cards (the second CEILING's number in clauses.ts) */ reveal: { clauses: number; cards: number }; rows: CardRow[]; deckDependent: number; decks: number; distinct: number; /** compiled clauses holding a scry or surveil step, over the distinct cards (the CEILING's number), and the cards */ scry: { clauses: number; cards: number } }

export function shadowOf(decks: readonly ShadowDeck[]): Shadow {
  const cards = new Map<string, { dc: DeckCard; decks: Set<string>; old: Reading | undefined; sig: Set<string>; lib: number; held: number }>();
  for (const d of decks) {
    const { readings: olds, held } = oldReadingsOfDeck(d);
    const note = (dc: DeckCard, lib: boolean): void => {
      let e = cards.get(dc.card.name);
      if (!e) { e = { dc, decks: new Set(), old: undefined, sig: new Set(), lib: 0, held: 0 }; cards.set(dc.card.name, e); }
      e.decks.add(d.id);
      if (lib) { const o = olds.get(dc.card.name)!; e.old ??= o; e.sig.add(JSON.stringify(o)); e.lib++; if (held.has(dc.card.name)) e.held++; }
    };
    for (const dc of d.library) note(dc, true);
    for (const dc of d.commanders) note(dc, false);
  }
  const rows: CardRow[] = [];
  let deckDependent = 0;
  const scry = { clauses: 0, cards: 0 };
  const reveal = { clauses: 0, cards: 0 };
  for (const [name, e] of cards) {
    if (e.sig.size > 1) deckDependent++;
    const isLand = countsAsLand(e.dc.card);
    const { defs, skipped } = compileClausesDetailed(e.dc);
    const nw = newReadingOf(defs, isLand);
    const sc = defs.filter((d) => d.steps.some((x) => x.op === "scry" || x.op === "surveil")).length;
    scry.clauses += sc; if (sc > 0) scry.cards++;
    const rc = defs.filter((d) => d.steps.some((x) => x.op === "reveal")).length;
    reveal.clauses += rc; if (rc > 0) reveal.cards++;
    const old = e.old ?? {};
    const c = classOf(old, nw.reading, defs.length, skipped);
    const isHeld = e.lib > 0 && e.held === e.lib && c.class !== "neither";
    rows.push({ name, oracleText: e.dc.card.oracleText ?? "", decks: e.decks.size, class: isHeld ? "held" : c.class, ...(isHeld ? { wouldBe: c.class } : {}), heldDecks: e.held, old, new: nw.reading, how: c.how, extras: nw.extras, ...(c.reason !== undefined ? { reason: c.reason } : {}), allReasons: c.all, commanderOnly: e.old === undefined, clauses: defs.map((d) => d.id) });
  }
  rows.sort((a, b) => b.decks - a.decks || (a.name < b.name ? -1 : 1));
  return { rows, deckDependent, decks: decks.length, distinct: rows.length, scry, reveal };
}

export const CLASSES: readonly Class[] = ["kept", "gained", "changed", "lost", "held", "neither"];
export interface Summary { distinct: Record<Class, number>; weighted: Record<Class, number>; lostReasons: [string, { cards: number; weighted: number }][]; keptWithExtras: number }

export function summarise(rows: readonly CardRow[]): Summary {
  const z = (): Record<Class, number> => ({ kept: 0, gained: 0, changed: 0, lost: 0, held: 0, neither: 0 });
  const distinct = z(), weighted = z();
  const reasons = new Map<string, { cards: number; weighted: number }>();
  let keptWithExtras = 0;
  for (const r of rows) {
    distinct[r.class]++; weighted[r.class] += r.decks;
    if (r.class === "kept" && r.extras.length > 0) keptWithExtras++;
    if (r.class === "lost") { const e = reasons.get(r.reason ?? "no unit") ?? { cards: 0, weighted: 0 }; e.cards++; e.weighted += r.decks; reasons.set(r.reason ?? "no unit", e); }
  }
  return { distinct, weighted, lostReasons: [...reasons].sort((a, b) => b[1].weighted - a[1].weighted || (a[0] < b[0] ? -1 : 1)), keptWithExtras };
}

/** WHERE A FIX FOR A LOST CARD LIVES. Each reason names one group; the site is the file and function a follow-up unit would change. A reason outside every rule is `unclassed` (the report lists them, so a new reason cannot hide). */
export interface FixGroup { id: string; title: string; site: string; test: (reason: string) => boolean }
export const FIX_GROUPS: readonly FixGroup[] = [
  { id: "cost", title: "CF1 derive: a cost item no step matches (`cost: unsettled`): what remains after CF1b settled \"Pay N life\" is a joined item (\"Remove a counter and sacrifice it\"), a cost the stored payment lacks, an unmatched object", site: "packages/tagger/src/derive/action-verbs.ts `settleCostStrict` / `costItemsOf` (called at derive/units.ts): an item with no step of its kind, or one that opens with its own cost verb after \"and\", flags the unit", test: (r) => /^cost: /.test(r) },
  { id: "order", title: "CF1 derive: model-sourced unit whose step order is unverified (`order: unverified`): what remains after CF1b is a model-kept row whose clause the grammar does not read completely, or a reading whose verbs differ from the stored ones", site: "packages/tagger/src/derive-worker.ts `deriveRow` / `adoptGrammarUnits` (the grammar's unit is adopted only when the grammar reads the clause completely and the model's abilities match) and derive/residue.ts rule 3 (`orderCheck` against the reading, the settled cost verbs and the reveal taken into account)", test: (r) => r === "order: unverified" },
  { id: "to", title: "CF1 derive: a zone the step does not carry (`zone: ...`): what remains after CF1b is a put INTO the library (its position: top, bottom, Nth, any order), a put from the library, graveyard, exile or stack, and an ability that works from the hand (\"put this card from your hand\")", site: "packages/tagger/src/derive/units.ts `finishStep` (writes `from` / `to` for a put to or from the hand only) and derive/residue.ts rule 11 (`zone: <z>` for any zone the step does not carry); the library position needs a field the form lacks", test: (r) => /^zone: /.test(r) },
  { id: "links", title: "CF2 links: may / if-did / for-each / unless / or / otherwise / instead printed and not carried", site: "packages/tagger/src/derive/residue.ts rule 2 (`LINK_RES` counted per token against `Step.may`, `when`, `amount.count`); the structure is written by derive/units.ts", test: (r) => /^link: /.test(r) },
  { id: "cond", title: "CF1/CF2 conditions: a printed if / trigger-header qualifier / ability word no step carries (`cond: ...`)", site: "packages/tagger/src/derive/residue.ts rule 2b (`condIf`, `triggerQualified`, `MARKER_FREE`)", test: (r) => /^cond: /.test(r) },
  { id: "seats", title: "OWNER SCOPE: another player performs the action, or the trigger waits for an opponent (`who: ...`, `trigger: actor ...`)", site: "CF2 `Step.who` / CF4 seat choices (spec 2.9); the engine side is O0/O1 (seats). Owner decides scope", test: (r) => /^who: /.test(r) || /^trigger: actor /.test(r) },
  { id: "later", title: "CF3 / CF5 fields: counted amounts, additional costs, timing, durations, keyword parameters (`later: ...`, `keyword: ...`)", site: "packages/tagger/src/derive/residue.ts rule 10 / 6 (`laterNeedsOf`, census-shared.ts); the fields are CF3 and CF5 (spec 2.9)", test: (r) => /^later: /.test(r) || /^keyword: /.test(r) },
  { id: "carry", title: "CLAUSES scope, not derive: a step field `ClauseDef` does not carry yet (`step: when`, `step: mana unread`, `step: counter kind unread`) or a `filter: type` the engine cannot evaluate", site: "packages/matcher/src/sim/engine/clauses.ts `stepOf` (the unless-pays `when`, the add-mana output, the counter kind) and object.ts `filterGaps` (`type spell`)", test: (r) => /^step: /.test(r) || /^filter: type /.test(r) },
  { id: "derive", title: "CF1 derive: refusal channels and bundling (`derive: ...`, `bundle: ...`, `unit: ...`, `self: ...`, `filter: ...`)", site: "packages/tagger/src/derive/residue.ts rules 5, 7, 9, 12 and derive/units.ts (the bundle half)", test: (r) => /^(?:derive|bundle|unit|self|filter): /.test(r) },
  { id: "ops", title: "CF1 schema: a verb with no `Op` (`op: proliferate`, `op: drain`, `op: play`, ...) or a unit kind nobody builds (`kind: chapter`, `modal`, `mode`)", site: "packages/tagger/src/schema.ts `OPS` and derive/units.ts (ops); `Unit.modes` / chapter units (kinds)", test: (r) => /^(?:op|kind): /.test(r) },
  { id: "engine", title: "ENGINE scope, not derive: an action or trigger outside T1's lists, or a compiled clause whose fact the shadow does not map", site: "packages/matcher/src/sim/engine/clauses.ts (`CLAUSE_OPS`, create waits for E7a) and unit-gaps.ts", test: (r) => /^(?:action|trigger|engine): /.test(r) || r === "compiled, fact unmapped" },
];
export const groupOf = (reason: string): string => FIX_GROUPS.find((g) => g.test(reason))?.id ?? "unclassed";

export interface WorkItem { id: string; title: string; site: string; first: { cards: number; weighted: number }; /** every reason of every unit holding a lost fact is in this group: fixing it ALONE rescues the card */ alone: { cards: number; weighted: number }; reasons: [string, number][]; top: { name: string; decks: number; reason: string }[] }
export function worklistOf(rows: readonly CardRow[]): { items: WorkItem[]; lostCards: number; lostWeighted: number } {
  const lost = rows.filter((r) => r.class === "lost");
  const groups = [...FIX_GROUPS.map((g) => ({ id: g.id, title: g.title, site: g.site })), { id: "unclassed", title: "unclassed (a reason no group names)", site: "-" }];
  const items = groups.map((g): WorkItem => {
    const mine = lost.filter((r) => groupOf(r.reason ?? "") === g.id);
    const alone = lost.filter((r) => r.allReasons.length > 0 && r.allReasons.every((l) => l.every((x) => groupOf(x) === g.id)));
    const reasons = new Map<string, number>();
    for (const r of mine) reasons.set(r.reason ?? "", (reasons.get(r.reason ?? "") ?? 0) + r.decks);
    return { id: g.id, title: g.title, site: g.site, first: { cards: mine.length, weighted: mine.reduce((n, r) => n + r.decks, 0) }, alone: { cards: alone.length, weighted: alone.reduce((n, r) => n + r.decks, 0) }, reasons: [...reasons].sort((a, b) => b[1] - a[1]), top: mine.slice(0, 5).map((r) => ({ name: r.name, decks: r.decks, reason: r.reason ?? "" })) };
  }).filter((i) => i.first.cards > 0 || i.id !== "unclassed");
  return { items, lostCards: lost.length, lostWeighted: lost.reduce((n, r) => n + r.decks, 0) };
}

const fmtReading = (r: Reading): string => { const s = KEYS.filter((k) => r[k] !== undefined).map((k) => `${k} ${r[k]}`).join(", "); return s === "" ? "nothing" : s; };
const oneLine = (t: string): string => t.split("\n").map((l) => l.trim()).join(" / ");

/** The markdown report. Every card of gained, changed and lost is listed with its oracle text and deck count. */
export function reportOf(s: Shadow, meta: { deriveVersion: number; commit: string }): string {
  const sum = summarise(s.rows);
  const L: string[] = [];
  L.push(`# clause-shadow (E5b T1)`, ``, `DERIVE_VERSION ${meta.deriveVersion}; commit ${meta.commit}; ${s.decks} decks (OWN-71 + PRE-206); ${s.distinct} distinct cards. Report-only: no engine behaviour moves. A card the no-opponents preset never casts (an answer or protection spell, held in every deck that has it) is class \`held\` and is in no other class.`);
  L.push(`Old reading = \`compileDefs\` (draw once / upkeep / end-step / activated, tutor, land-to-hand, fetch land, fetch spell). New = ClauseDefs from the card form. Commander-only cards have an empty old reading (compileDefs gives a commander no effects, #1985). ${s.deckDependent} cards read differently in different decks (the first deck's reading is used).`);
  L.push(`The old draw is NET: \`drawOf\` prices a draw against its discard or put-back companion (a loot reads 0, Brainstorm 1), while a clause carries the draw and the discard apart. So a loot is \`gained\` and a draw-then-discard-less-than-drawn is \`changed\` by the discard's amount; the nonland activated fetch (Wayfarer's Bauble) and the landfall / mana reads are not among the nine facts, so those cards show their clauses as \`extras\`.`, ``);
  L.push(`## Classes`, ``, `| class | distinct cards | deck-weighted (card x decks) |`, `|---|---:|---:|`);
  for (const c of CLASSES) L.push(`| ${c} | ${sum.distinct[c]} | ${sum.weighted[c]} |`);
  L.push(``, `${sum.keptWithExtras} kept cards also compile steps the old reading did not hold (extras).`, ``);
  L.push(`## Lost: first-reason histogram`, ``, `| reason | cards | deck-weighted |`, `|---|---:|---:|`);
  for (const [r, v] of sum.lostReasons) L.push(`| ${r} | ${v.cards} | ${v.weighted} |`);
  const heldRows = s.rows.filter((r) => r.class === "held");
  L.push(``, `## held (${heldRows.length} cards): never cast under the no-opponents preset, so excluded from kept / gained / changed / lost`, ``);
  for (const r of heldRows) L.push(`- **${r.name}** (${r.decks} decks, held in ${r.heldDecks}): would be ${r.wouldBe}; old ${fmtReading(r.old)}; new ${fmtReading(r.new)}${r.reason !== undefined ? ` | reason: ${r.reason}` : ""}`);
  for (const c of ["lost", "changed", "gained"] as const) {
    const rows = s.rows.filter((r) => r.class === c);
    L.push(``, `## ${c} (${rows.length} cards)`, ``);
    for (const r of rows) {
      L.push(`- **${r.name}** (${r.decks} decks${r.commanderOnly ? ", commander only" : ""}): old ${fmtReading(r.old)}; new ${fmtReading(r.new)}${r.how.length > 0 && c === "changed" ? ` | ${r.how.join("; ")}` : ""}${r.reason !== undefined ? ` | reason: ${r.reason}` : ""}${r.extras.length > 0 ? ` | extras: ${r.extras.join("; ")}` : ""}`);
      L.push(`  > ${oneLine(r.oracleText)}`);
    }
  }
  const w = worklistOf(s.rows);
  L.push(``, `## Lost cards by fix site (the input to a CF1 follow-up unit)`, ``, `${w.lostCards} lost cards, ${w.lostWeighted} deck-weighted. "first" = the card's first reason falls in the group (the groups partition the lost cards). "alone" = EVERY reason of EVERY unit holding the lost fact falls in the group, so fixing that group alone rescues the card (groups overlap: a card with two kinds of blocker is in no "alone" count).`, ``, `| group | first: cards | first: weighted | alone: cards | alone: weighted |`, `|---|---:|---:|---:|---:|`);
  for (const i of w.items) L.push(`| ${i.title} | ${i.first.cards} | ${i.first.weighted} | ${i.alone.cards} | ${i.alone.weighted} |`);
  for (const i of w.items) {
    L.push(``, `### ${i.title}`, ``, `Fix site: ${i.site}`, ``, `Reasons (deck-weighted): ${i.reasons.map(([r, n]) => `${r} ${n}`).join("; ") || "-"}`, `Biggest: ${i.top.map((t) => `${t.name} (${t.decks})`).join(", ") || "-"}`);
  }
  L.push(``, `Compiled clauses holding a reveal step (the CEILING's number): ${s.reveal.clauses} clauses on ${s.reveal.cards} distinct cards.`);
  L.push(``, `Compiled clauses holding a scry or surveil step (the CEILING's number): ${s.scry.clauses} clauses on ${s.scry.cards} distinct cards.`);
  return L.join("\n") + "\n";
}
