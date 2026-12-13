/** CAST-TRIGGER MANA (L1 of #1993; spec section 4 row L1, owner r3 Q6a): the pure half. A permanent's derived mana line `source: "trigger"`, `trigger.event: "cast"` ("Whenever you cast a spell, add {R}": Birgi) is mana
 *  the PRODUCT engine makes when a spell WE cast matches the line's subject. `legacy.ts` owns the board and the payments; this module reads a card's lines into definitions and answers, for one cast, how much mana the
 *  definitions on the battlefield make. No state is kept here: the caller holds the counts, so the same function answers the real cast and every hypothetical order the plain choice asks about.
 *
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
  /** "Until end of turn, you don't lose this mana as steps and phases end" (Birgi): the mana survives to our end step. */
  keeps: boolean;
}

/** The types of the front face of a cast card, as `KIND` bits. */
export function kindsOf(typeLine: string): number {
  const front = typeLine.split("//")[0]!.toLowerCase();
  let k = 0;
  for (const [name, bit] of Object.entries(KIND)) if (front.includes(name)) k |= bit;
  return k;
}

const NTH: Record<string, number> = { second: 2, third: 3, fourth: 4, fifth: 5 };
const KEEPS = /\bwhenever you cast [^\n]*\badd\b[^\n]*?\.\s*until end of turn, you don'?t lose this mana as steps and phases end\./i;

/** The cast-trigger lines of a card, read, and the ones left unread with the reason. */
export function readCastTriggers(dc: DeckCard): { defs: CastTrigDef[]; unread: string[] } {
  const defs: CastTrigDef[] = [];
  const unread: string[] = [];
  const name = dc.card.name;
  for (const l of dc.tags?.manaLines ?? []) {
    if (l.source !== "trigger" || l.trigger?.event !== "cast") continue;
    const no = (why: string): void => { unread.push(`${name}: ${why}`); };
    const read = readLine(l, name, KEEPS.test(dc.card.oracleText ?? ""), no);
    if (read !== null) defs.push(read);
  }
  return { defs, unread };
}

function readLine(l: ManaLine, name: string, keeps: boolean, no: (why: string) => void): CastTrigDef | null {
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
  return { name, filter, first, nth, mana: amount, colors, keeps };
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

/** The most one cast of `kinds` can add, ignoring the counts: an upper bound, for the choice's cap. */
export function mostFrom(defs: readonly CastTrigDef[], kinds: number): number {
  let n = 0;
  for (const d of defs) if (matchesKinds(d, kinds)) n += d.mana;
  return n;
}
