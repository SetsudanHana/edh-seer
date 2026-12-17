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
      else if (s.op === "search" && d.kind === "spell") {
        const put = d.steps.find((x) => x.op === "put");
        if (put?.to === "hand") set("tutor", true); else if (put?.to === "battlefield") set("fetchSpell", true);
      } else if (s.op === "search" && d.kind === "activated" && isLand) set("fetchAct", true);
      else if (s.op === "put" || s.op === "shuffle") continue; // a search's own put and shuffle
      else extras.push(`${s.op} @ ${where}`);
    }
  }
  return { reading: r, extras };
}

export type Class = "kept" | "gained" | "changed" | "lost" | "neither";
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
  commanderOnly: boolean;
  /** the card's compiled clauses, by id */
  clauses: string[];
}

const same = (a: Value, b: Value): boolean => a === b || (typeof a === "number" && typeof b === "number" && Math.abs(a - b) < 1e-9);
/** The verbs a fact comes from, to find the unit that held it. */
const VERB_OF: Record<Key, string> = { once: "draw", upkeep: "draw", endStep: "draw", act: "draw", tutor: "search", toHand: "search", fetchAct: "search", fetchSpell: "search" };

export function classOf(old: Reading, nw: Reading, compiled: number, skipped: readonly Skipped[]): { class: Class; how: string[]; reason?: string } {
  const oldKeys = KEYS.filter((k) => old[k] !== undefined);
  if (oldKeys.length === 0) return { class: compiled > 0 ? "gained" : "neither", how: [] };
  const how: string[] = [];
  let kept = 0, missing = 0;
  let reason: string | undefined;
  for (const k of oldKeys) {
    const o = old[k]!, n = nw[k];
    if (n === undefined) {
      missing++;
      how.push(`${k}: old ${o}, new none`);
      reason ??= (skipped.find((s) => s.class === "unhandled" && s.verbs.includes(VERB_OF[k])) ?? skipped.find((s) => s.class === "unhandled"))?.reason ?? "no unit";
    } else if (same(o, n)) kept++;
    else how.push(`${k}: old ${o}, new ${n}`);
  }
  for (const k of KEYS) if (old[k] === undefined && nw[k] !== undefined) how.push(`${k}: old none, new ${nw[k]}`);
  if (kept === 0 && missing === oldKeys.length) return { class: "lost", how, ...(reason !== undefined ? { reason } : {}) };
  return { class: how.length > 0 ? "changed" : "kept", how, ...(reason !== undefined ? { reason } : {}) };
}

export interface ShadowDeck { id: string; library: readonly DeckCard[]; commanders: readonly DeckCard[] }

/** The old reading of every library card of a deck, compiled the way `simulateLegacy` does (the deck's own gate deck and accelerant marks; no stripped draws; no gate weigher, as `sim/entry.ts` passes none). */
export function oldReadingsOfDeck(d: ShadowDeck): Map<string, Reading> {
  const deck = d.library;
  const slots = deck.map((_, i) => i);
  const gateDeck = [...deck, ...d.commanders];
  const cheapest = Math.min(Infinity, ...deck.filter((dc) => !countsAsLand(dc.card)).map((dc) => dc.card.manaValue ?? 0));
  const marks = markDeck(deck, (i) => countsAsLand(deck[i]!.card), d.commanders, { gateDeck, vanillaUnread: true, answers: new Set(), protection: new Set() });
  const defs = compileDefs(deck, slots, false, { gateDeck, cheapest, vanillaUnread: true, landColours: undefined }, { cards: d.commanders, slots: d.commanders.map((_, i) => deck.length + i) }, { stripDraws: false, isAccelerant: (s) => !!marks.library[s]!.accel, gates: NO_GATES });
  const out = new Map<string, Reading>();
  deck.forEach((dc, i) => { if (!out.has(dc.card.name)) out.set(dc.card.name, oldReadingOf(defs.of.get(i)!, countsAsLand(dc.card))); });
  return out;
}

export interface Shadow { rows: CardRow[]; deckDependent: number; decks: number; distinct: number }

export function shadowOf(decks: readonly ShadowDeck[]): Shadow {
  const cards = new Map<string, { dc: DeckCard; decks: Set<string>; old: Reading | undefined; sig: Set<string> }>();
  for (const d of decks) {
    const olds = oldReadingsOfDeck(d);
    const note = (dc: DeckCard, lib: boolean): void => {
      let e = cards.get(dc.card.name);
      if (!e) { e = { dc, decks: new Set(), old: undefined, sig: new Set() }; cards.set(dc.card.name, e); }
      e.decks.add(d.id);
      if (lib) { const o = olds.get(dc.card.name)!; e.old ??= o; e.sig.add(JSON.stringify(o)); }
    };
    for (const dc of d.library) note(dc, true);
    for (const dc of d.commanders) note(dc, false);
  }
  const rows: CardRow[] = [];
  let deckDependent = 0;
  for (const [name, e] of cards) {
    if (e.sig.size > 1) deckDependent++;
    const isLand = countsAsLand(e.dc.card);
    const { defs, skipped } = compileClausesDetailed(e.dc);
    const nw = newReadingOf(defs, isLand);
    const old = e.old ?? {};
    const c = classOf(old, nw.reading, defs.length, skipped);
    rows.push({ name, oracleText: e.dc.card.oracleText ?? "", decks: e.decks.size, class: c.class, old, new: nw.reading, how: c.how, extras: nw.extras, ...(c.reason !== undefined ? { reason: c.reason } : {}), commanderOnly: e.old === undefined, clauses: defs.map((d) => d.id) });
  }
  rows.sort((a, b) => b.decks - a.decks || (a.name < b.name ? -1 : 1));
  return { rows, deckDependent, decks: decks.length, distinct: rows.length };
}

export const CLASSES: readonly Class[] = ["kept", "gained", "changed", "lost", "neither"];
export interface Summary { distinct: Record<Class, number>; weighted: Record<Class, number>; lostReasons: [string, { cards: number; weighted: number }][]; keptWithExtras: number }

export function summarise(rows: readonly CardRow[]): Summary {
  const z = (): Record<Class, number> => ({ kept: 0, gained: 0, changed: 0, lost: 0, neither: 0 });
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

const fmtReading = (r: Reading): string => { const s = KEYS.filter((k) => r[k] !== undefined).map((k) => `${k} ${r[k]}`).join(", "); return s === "" ? "nothing" : s; };
const oneLine = (t: string): string => t.split("\n").map((l) => l.trim()).join(" / ");

/** The markdown report. Every card of gained, changed and lost is listed with its oracle text and deck count. */
export function reportOf(s: Shadow, meta: { deriveVersion: number; commit: string }): string {
  const sum = summarise(s.rows);
  const L: string[] = [];
  L.push(`# clause-shadow (E5b T1)`, ``, `DERIVE_VERSION ${meta.deriveVersion}; commit ${meta.commit}; ${s.decks} decks (OWN-71 + PRE-206); ${s.distinct} distinct cards. Report-only: no engine behaviour moves.`);
  L.push(`Old reading = \`compileDefs\` (draw once / upkeep / end-step / activated, tutor, land-to-hand, fetch land, fetch spell). New = ClauseDefs from the card form. Commander-only cards have an empty old reading (compileDefs gives a commander no effects, #1985). ${s.deckDependent} cards read differently in different decks (the first deck's reading is used).`);
  L.push(`The old draw is NET: \`drawOf\` prices a draw against its discard or put-back companion (a loot reads 0, Brainstorm 1), while a clause carries the draw and the discard apart. So a loot is \`gained\` and a draw-then-discard-less-than-drawn is \`changed\` by the discard's amount; the nonland activated fetch (Wayfarer's Bauble) and the landfall / mana reads are not among the nine facts, so those cards show their clauses as \`extras\`.`, ``);
  L.push(`## Classes`, ``, `| class | distinct cards | deck-weighted (card x decks) |`, `|---|---:|---:|`);
  for (const c of CLASSES) L.push(`| ${c} | ${sum.distinct[c]} | ${sum.weighted[c]} |`);
  L.push(``, `${sum.keptWithExtras} kept cards also compile steps the old reading did not hold (extras).`, ``);
  L.push(`## Lost: first-reason histogram`, ``, `| reason | cards | deck-weighted |`, `|---|---:|---:|`);
  for (const [r, v] of sum.lostReasons) L.push(`| ${r} | ${v.cards} | ${v.weighted} |`);
  for (const c of ["lost", "changed", "gained"] as const) {
    const rows = s.rows.filter((r) => r.class === c);
    L.push(``, `## ${c} (${rows.length} cards)`, ``);
    for (const r of rows) {
      L.push(`- **${r.name}** (${r.decks} decks${r.commanderOnly ? ", commander only" : ""}): old ${fmtReading(r.old)}; new ${fmtReading(r.new)}${r.how.length > 0 && c === "changed" ? ` | ${r.how.join("; ")}` : ""}${r.reason !== undefined ? ` | reason: ${r.reason}` : ""}${r.extras.length > 0 ? ` | extras: ${r.extras.join("; ")}` : ""}`);
      L.push(`  > ${oneLine(r.oracleText)}`);
    }
  }
  return L.join("\n") + "\n";
}
