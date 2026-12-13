/** CAST-TRIGGER MANA (L1 of #1993; spec section 4 row L1, owner r3 Q6a): the pure half. A permanent's derived mana line `source: "trigger"`, `trigger.event: "cast"` ("Whenever you cast a spell, add {R}": Birgi) is mana
 *  the PRODUCT engine makes when a spell WE cast matches the line's subject. `legacy.ts` owns the board and the payments; this module reads a card's lines into definitions and answers, for one cast, how much mana the
 *  definitions on the battlefield make. No state is kept here: the caller holds the counts, so the same function answers the real cast and every hypothetical order the plain choice asks about.
 *
 *  BIRGI'S "Until end of turn, you don't lose this mana" is NOT read as keeping it: it ends in our cleanup and the pool empties (CR 106.4), while the held instant is cast on an opponent's turn (spec 2.7, 2.8). Only a keeper of mana on the battlefield (`manaRetention`) carries trigger mana further, as for every other floating unit.
 *  THE RULE (CR 603.3: a triggered ability goes on the stack above the spell that triggered it and resolves first): the mana enters the pool AFTER the triggering spell is paid, so it can never pay the spell that caused it.
 *  `fire` is asked after a payment; the units it returns are born then, and pay every later payment in the same phase.
 *
 *  WHAT IS READ, and what is not (`readCastTriggers`): the line must be a `cast` trigger of the front face with a fixed amount of one colour (or of colourless), no restriction, a subject of "a spell", a list of card types, or "your first spell each
 *  turn" (`scope: "each"`), and a gate that is null or "it's the Nth time" (Ashling's magecraft, evaluated as the Nth matching cast of the turn since the permanent entered). Anything else is UNREAD, with the reason, and makes no mana:
 *  Molten-Core Maestro ("five or more mana was spent to cast that spell", with a power-scaled amount). COPIES: "cast or copy" (Ashling) counts casts only; the engine makes no copies.
 *  COLOURS ARE OF THE PIP-BIT KIND `PaySource.colors` uses (W U B R G = bits 0-4, colourless 32). */
import type { ManaLine } from "@edh-seer/tagger";
import type { DeckCard } from "../../types.js";

/** The card types a cast subject can name, as bits. */
export const KIND = { creature: 1, instant: 2, sorcery: 4, artifact: 8, enchantment: 16, planeswalker: 32 } as const;
const KIND_OF: Record<string, number> = KIND;
const COLOUR_BIT: Record<string, number> = { W: 1, U: 2, B: 4, R: 8, G: 16 };
const COLOURLESS_BIT = 32;

/** One cast-trigger line, read. */
export interface CastTrigDef {
  /** The card that carries it, for the trace. */
  name: string;
  /** The card types the cast spell must have (any one of them); 0 for any spell. */
  filter: number;
  /** "your first spell each turn": only when no spell was cast earlier this turn. */
  first: boolean;
  /** The line fires only as the Nth matching cast of the turn since the permanent entered (0: every matching cast). */
  nth: number;
  /** Units of mana one firing adds, each of `colors`. */
  mana: number;
  colors: number;
}

/** The types of the front face of a cast card, as `KIND` bits. */
export function kindsOf(typeLine: string): number {
  const front = typeLine.split("//")[0]!.toLowerCase();
  let k = 0;
  for (const [name, bit] of Object.entries(KIND)) if (front.includes(name)) k |= bit;
  return k;
}

const NTH: Record<string, number> = { second: 2, third: 3, fourth: 4, fifth: 5 };

/** The cast-trigger lines of a card, read, and the ones left unread with the reason. */
export function readCastTriggers(dc: DeckCard): { defs: CastTrigDef[]; unread: string[] } {
  const defs: CastTrigDef[] = [];
  const unread: string[] = [];
  const name = dc.card.name;
  for (const l of dc.tags?.manaLines ?? []) {
    if (l.source !== "trigger" || l.trigger?.event !== "cast") continue;
    const no = (why: string): void => { unread.push(`${name}: ${why}`); };
    const read = readLine(l, name, no);
    if (read !== null) defs.push(read);
  }
  return { defs, unread };
}

function readLine(l: ManaLine, name: string, no: (why: string) => void): CastTrigDef | null {
  if (l.face !== 0) { no("a back-face trigger"); return null; }
  if (l.unread) { no("the line is unread"); return null; }
  if (l.restriction !== null) { no("restricted mana"); return null; }
  const amount = l.amount.fixed;
  if (amount === null || amount === undefined || l.amount.scales !== null && l.amount.scales !== undefined) { no("the amount scales"); return null; }
  if (l.anyColour !== null) { no("the colour is chosen"); return null; }
  const colours = l.colours.filter((c) => c in COLOUR_BIT);
  let colors: number;
  if (colours.length === 1 && l.colourless === 0) colors = COLOUR_BIT[colours[0]!]!;
  else if (colours.length === 0 && l.colourless > 0) colors = COLOURLESS_BIT;
  else { no("more than one colour of mana"); return null; }
  const subject = l.trigger?.subject;
  if (subject === null || subject === undefined) { no("no subject"); return null; }
  if (subject.control === "opp") { no("an opponent's spell"); return null; }
  for (const k of Object.keys(subject)) if (k !== "control" && k !== "token" && k !== "type" && k !== "scope") { no(`a qualified subject (${k})`); return null; }
  let filter = 0;
  const type = subject.type;
  if (type === undefined || type === "spell") filter = 0;
  else for (const t of Array.isArray(type) ? type : [type]) {
    const bit = KIND_OF[t];
    if (bit === undefined) { no(`the spell type "${t}"`); return null; }
    filter |= bit;
  }
  const first = /\bfirst\b/i.test(l.trigger?.text ?? "") && subject.scope === "each";
  let nth = 0;
  if (l.gate !== null) {
    const m = l.gate.kind === "unknown" ? /^it'?s the (second|third|fourth|fifth) time\b/i.exec(l.gate.text ?? "") : null;
    if (m === null) { no(`the gate "${l.gate.text ?? l.gate.kind}"`); return null; }
    nth = NTH[m[1]!.toLowerCase()]!;
  }
  return { name, filter, first, nth, mana: amount, colors };
}

/** A definition on the battlefield with its count: the matching casts of this turn since it entered. */
export interface LiveTrig { def: CastTrigDef; n: number }

/** Does a cast of `kinds` match the definition's subject (the count aside)? */
export const matchesKinds = (def: CastTrigDef, kinds: number): boolean => def.filter === 0 || (def.filter & kinds) !== 0;

/** The units of mana ONE cast adds: `live` is what stands on the battlefield when the spell is cast (never the spell itself), `casts` the spells cast earlier this turn. Each live entry's count advances on a match. `out` receives the definitions that fired, once per firing. */
export function fire(live: readonly LiveTrig[], kinds: number, casts: number, out: CastTrigDef[]): void {
  for (const e of live) {
    const d = e.def;
    if (!matchesKinds(d, kinds)) continue;
    if (d.first && casts !== 0) continue;
    e.n++;
    if (d.nth !== 0 && e.n !== d.nth) continue;
    out.push(d);
  }
}

/** THE MOST UNITS THE CASTS OF A SET CAN MAKE FOR ONE ANOTHER, OVER EVERY ORDER OF IT (#2023): an upper bound on what an order's casts make BEFORE ITS LAST ONE (what the last cast makes is born after every payment of the set, CR 603.3, and pays none of them), for a count that refuses a set before its orders are searched.
 *  `live` is the battlefield (counts as they stand), `casts` the spells cast earlier this turn; of cast j, `kinds[j]` its types, `own[j]` the definitions it carries itself (they stand from its cast on, at count 0, and so fire on the casts AFTER it only; a ritual carries none) and `adds[j]` the units a ritual adds when it is cast (0 for a spell).
 *  WHY NO ORDER MAKES MORE. The whole order, line by line of `fire`: a definition fires only on a cast that matches it, m of the set for a battlefield one, at most the m' OTHER casts of the set for one the set carries; a "first spell" line fires only on a cast with none before it this turn, which is at most the first cast of the order
 *  and only when `casts` is 0, and never for a line the set carries (its own cast came before); an Nth-time line fires on the one cast that brings its count to N exactly, so at most once, and only if the count is below N now and the matching casts can reach it; any other line (PLAIN) fires at most once per matching cast.
 *  Each firing adds `mana` units, and each ritual its `adds`: that is `total`. THE LAST CAST x: its own `adds` are made last; a plain battlefield line fires on every matching cast, so the firing on x is one of the m counted; a plain line carried by another cast y fires on at most the matching casts after y, x among them, so of the m' counted at most m' - 1 are before the last
 *  and the lines x carries itself never fire at all. So what is made before the last cast is at most `total - waste(x)`, waste(x) = adds of x + everything counted for the lines x carries + `mana` of every plain battlefield line and every plain line of ANOTHER cast that x matches (the terms are of different lines, or of different casts of one line, so none is taken off twice);
 *  whichever cast is last, that is at most `total` less the smallest waste. */
export function mostOverSet(live: readonly LiveTrig[], casts: number, kinds: readonly number[], own: readonly (readonly CastTrigDef[] | undefined)[], adds: readonly number[]): number {
  let total = 0;
  for (const e of live) {
    const d = e.def;
    let m = 0;
    for (const k of kinds) if (matchesKinds(d, k)) m++;
    if (m === 0) continue;
    if (d.first) { if (casts === 0) total += d.mana; }
    else if (d.nth !== 0) { if (e.n < d.nth && e.n + m >= d.nth) total += d.mana; }
    else total += d.mana * m;
  }
  // What the lines carried by cast j were counted for: none of it is made when j is the last cast.
  let ownMade: number[] | undefined;
  for (let j = 0; j < own.length; j++) {
    const ds = own[j];
    if (ds === undefined) continue;
    let made = 0;
    for (const d of ds) {
      if (d.first) continue;
      let m = 0;
      for (let i = 0; i < kinds.length; i++) if (i !== j && matchesKinds(d, kinds[i]!)) m++;
      if (d.nth !== 0) { if (m >= d.nth) made += d.mana; }
      else made += d.mana * m;
    }
    if (made > 0) { (ownMade ??= new Array<number>(own.length).fill(0))[j] = made; total += made; }
  }
  for (const a of adds) total += a;
  let least = Infinity;
  for (let x = 0; x < kinds.length && least > 0; x++) {
    let w = adds[x]! + (ownMade === undefined ? 0 : ownMade[x]!);
    const k = kinds[x]!;
    for (const e of live) { const d = e.def; if (!d.first && d.nth === 0 && matchesKinds(d, k)) w += d.mana; }
    for (let j = 0; j < own.length; j++) {
      const ds = own[j];
      if (j === x || ds === undefined) continue;
      for (const d of ds) if (!d.first && d.nth === 0 && matchesKinds(d, k)) w += d.mana;
    }
    if (w < least) least = w;
  }
  return least === Infinity ? total : total - least;
}

/** The most one cast of `kinds` can add, ignoring the counts: an upper bound, for the choice's cap. */
export function mostFrom(defs: readonly CastTrigDef[], kinds: number): number {
  let n = 0;
  for (const d of defs) if (matchesKinds(d, kinds)) n += d.mana;
  return n;
}
