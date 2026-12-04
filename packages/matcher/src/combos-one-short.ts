/** COMBOS COMPLETE IN A DECK, AND COMBOS ONE CARD SHORT (#1943): Commander Spellbook's combos as the report already loads them
 *  (`StaticLookup.allCombos()`), read two ways. Facts only: which cards the deck holds, which one it does not, and the combo's own `requires` and `result`.
 *
 *  THE COMPLETE LIST IS `report.combos`, by the same rule: `resolveNames` keeps a combo when every one of its `cards` is a resolved card's name
 *  (`ComboIndex.combosContainedIn`), and sorts them by the same key. The caller passes the names the analysis itself matched on.
 *
 *  ONE CARD AWAY is a combo with exactly one entry of `cards` outside the deck. `requires` pieces are templates, not named cards: carried as text, never
 *  counted. The missing card must be commander-legal (`commanderLegalityOf`, so an unreleased card reads legal) and inside the deck's identity (owner 2026-12-03);
 *  a line that fails is counted under ONE reason, never listed. */
import { commanderLegalityOf, type CardDoc, type ComboDoc } from "@edh-seer/data/docs";
import { normalizeName } from "@edh-seer/data/names";
import { anchorOf } from "./bin/build-static-core.js";
import { hasPage } from "./partners-core.js";

/** The three reads of the analysis's `StaticLookup` this needs; a plain object can stand in. */
export interface ComboSource {
  allCombos(): Promise<ComboDoc[]>;
  prefetch(names: string[]): Promise<void>;
  findByName(normalized: string): Promise<CardDoc | null>;
}

export interface OneShortLine {
  /** Every named card of the combo. */
  cards: string[];
  /** Those the deck holds. */
  held: string[];
  result: string;
  requires: string[];
}
export interface MissingGroup {
  /** The one card the deck does not hold. */
  missing: string;
  /** The missing card has a card page (`hasPage`). */
  paged: boolean;
  lines: OneShortLine[];
}
/** Lines left out, each counted once, under the first reason that applies, in this order. */
export interface Excluded {
  /** The missing card's record could not be read, or has no Commander legality. */
  notChecked: number;
  banned: number;
  /** Any other Commander legality than legal and banned (a card legal in no format). */
  notLegal: number;
  offIdentity: number;
}
export interface ComboLines {
  /** Each combo once. The lookup holds a combo once per fetch of the card it is filed under, and a two-faced card is fetched under each face's name, so `report.combos` on the
   *  browser path can list one combo twice; a line shown twice says nothing more. */
  complete: ComboDoc[];
  /** How many extra rows the lookup held for combos already in `complete`: the rows `report.combos` carries beyond the distinct combos. */
  duplicates: number;
  oneShort: MissingGroup[];
  excluded: Excluded;
}

const keyOf = (c: { cards: readonly string[]; result: string }): string => `${[...c.cards].sort().join("|")}::${c.result}`;
const byKey = (a: ComboDoc, b: ComboDoc): number => { const ka = keyOf(a), kb = keyOf(b); return ka < kb ? -1 : ka > kb ? 1 : 0; };

/** THE NAMES THE ANALYSIS MATCHED COMBOS ON, from the report: `resolveNames` builds its `present` set from each resolved card's PHYSICAL name (`doc.name`, the full
 *  "A // B" of a two-faced card), so a report row counts as `cardName ?? name`. A face's bare name is not a card: a back face named like a standalone card
 *  would otherwise stand in for it. The companion's row is left out: the browser path drops the companion resolve's combos, so `report.combos` never holds a combo
 *  that needs it. */
export function comboDeckNamesOf(report: { cards: readonly { name: string; cardName?: string; isCompanion?: boolean }[] }): Set<string> {
  const out = new Set<string>();
  for (const c of report.cards) if (!c.isCompanion) out.add(c.cardName ?? c.name);
  return out;
}

/** A combo one of whose cards is not in the deck, and that card. */
export interface OneAwayCandidate { combo: ComboDoc; missing: string }
export interface CompleteLines {
  complete: ComboDoc[];
  duplicates: number;
  /** The lines one card away, not yet checked for legality or identity: reading those needs the missing cards' records. */
  candidates: OneAwayCandidate[];
}

/** THE COMPLETE LIST, with no fetch: it reads only the combos the lookup already holds.
 *  `deckNames`: the names the analysis matched combos on (a resolved card's name, and the companion's). */
export async function comboCompleteOf(source: Pick<ComboSource, "allCombos">, deckNames: ReadonlySet<string>): Promise<CompleteLines> {
  // The one-away list only sees combos anchored on a deck card: the static build files a combo under its alphabetically first card (`anchorOf`), so a line whose
  // missing card sorts first is not loaded. Owner decision 2026-12-04: ship this floor and say so in the glossary; follow-up #1944.
  // A COPY: `prefetch` appends the combos of the cards it fetches to the lookup's own list.
  // Only a combo filed under a card of this deck (`anchorOf`, how build-static files it) is read, so the answer does not depend on what was fetched before.
  const all = [...await source.allCombos()].filter((c) => c.cards.length > 0 && deckNames.has(anchorOf(c.cards)));
  const completeRows = all.filter((c) => c.cards.every((n) => deckNames.has(n))).sort(byKey);
  // Each combo once: the lookup pushes a two-faced card's combos once per face name it was fetched under, so report.combos can hold one combo twice.
  const complete = completeRows.filter((c, i) => i === 0 || keyOf(c) !== keyOf(completeRows[i - 1]!));

  const seen = new Set<string>();
  const candidates: OneAwayCandidate[] = [];
  for (const c of [...all].sort(byKey)) {
    const out = c.cards.filter((n) => !deckNames.has(n));
    if (out.length !== 1 || seen.has(keyOf(c))) continue;
    seen.add(keyOf(c));
    candidates.push({ combo: c, missing: out[0]! });
  }
  return { complete, duplicates: completeRows.length - complete.length, candidates };
}

/** THE LINES ONE CARD AWAY: one batched read of the missing cards' records through the source, then the legality and identity filter.
 *  `identity`: the commanders' colour identity. */
export async function comboOneAwayOf(source: Pick<ComboSource, "prefetch" | "findByName">, candidates: readonly OneAwayCandidate[], deckNames: ReadonlySet<string>, identity: readonly string[]): Promise<Pick<ComboLines, "oneShort" | "excluded">> {
  const missingNames = [...new Set(candidates.map((c) => c.missing))];
  if (missingNames.length > 0) await source.prefetch(missingNames.map(normalizeName));

  const records = new Map<string, CardDoc | null>();
  for (const n of missingNames) records.set(n, await source.findByName(normalizeName(n)));
  const inIdentity = new Set(identity);
  const excluded: Excluded = { notChecked: 0, banned: 0, notLegal: 0, offIdentity: 0 };
  const groups = new Map<string, MissingGroup>();
  for (const { combo, missing } of candidates) {
    const rec = records.get(missing) ?? null;
    const legality = rec ? commanderLegalityOf(rec) : undefined;
    if (!rec || legality === undefined) { excluded.notChecked++; continue; }
    if (legality === "banned") { excluded.banned++; continue; }
    if (legality !== "legal") { excluded.notLegal++; continue; }
    if (!rec.colorIdentity.every((c) => inIdentity.has(c))) { excluded.offIdentity++; continue; }
    const line: OneShortLine = { cards: [...combo.cards], held: combo.cards.filter((n) => deckNames.has(n)), result: combo.result, requires: [...(combo.requires ?? [])] };
    const g = groups.get(missing);
    if (g) g.lines.push(line);
    else groups.set(missing, { missing, paged: hasPage(rec), lines: [line] });
  }
  const oneShort = [...groups.values()].sort((a, b) => b.lines.length - a.lines.length || (a.missing < b.missing ? -1 : a.missing > b.missing ? 1 : 0));
  return { oneShort, excluded };
}

/** Both reads in one call (the instrument and the tests). */
export async function comboLinesOf(source: ComboSource, deckNames: ReadonlySet<string>, identity: readonly string[]): Promise<ComboLines> {
  const first = await comboCompleteOf(source, deckNames);
  const away = await comboOneAwayOf(source, first.candidates, deckNames, identity);
  return { complete: first.complete, duplicates: first.duplicates, ...away };
}
