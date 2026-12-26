/** SCALING MANA READ LITERALLY (L2 of #1993, owner r3): the pure half. A mana ability whose amount scales ("{G} for each creature you control", "add X mana of any one color, where X is this creature's power", "for each color among permanents you control", "your devotion to green") added, in the old model, `max(floor, 1)` per use (`goldfish.ts perUse`, owner ruling 2026-10-20 #1272): Gaea's Cradle
 *  with no creature made 1. In the PRODUCT engine (`simulatePair`, option `scalingLiteral`) it adds the count as it stands on the sim's battlefield at the moment of the payment.
 *  `legacy.ts` owns the board and the payments; this module reads a card's lines into definitions and counts a board. No state is kept here.
 *
 *  THE RULE. A mana ability resolves at once, so the count is read at activation (CR 605.3b), on the battlefield as it stands then: a permanent that entered earlier in the turn is counted by a later payment and not by an earlier one (each payment step carries its own board). The source counts itself when it qualifies.
 *  A count of 0 adds 0. The amount of a use is `max(base, fixed + count)`: `fixed` is the printed fixed part of the line (`ManaAmount.floor` less what the card itself contributes to its own count: that contribution is in the count already, so it is never added twice), and `base` is the best amount of the card's OTHER plain tap lines (Arbor Adherent's "{T}: Add one mana of any color"; none: 0).
 *  Devotion is the mana symbols of the permanents' mana costs (CR 700.5); an object's colours are the card's own: those of its mana cost (CR 202.2), a colour indicator (CR 202.2e) and "is all colors" (CR 604.3), which the card's `colors` carries. A changeling is every creature type (CR 702.73a): it matches any creature subtype a count names.
 *
 *  WHAT IS READ (`readScaling`): an `activated` line of the front face that costs the tap alone (`tapOnly`), with no gate and no restriction, on a card whose output is the plain amount, and whose count is one of: a number of permanents of a type or subtype ("for each creature you control", "for each Elf on the battlefield", "the number of Allies you control", "for each Locus on the battlefield"), your devotion to a colour, the number of colours among permanents you control,
 *  the greatest power among creatures you control, the greatest toughness among OTHER creatures you control (the source never counts its own), the number of creatures you control with defender, the number of different powers among creatures you control, the number of basic land types among lands you control, the source's own power. Everything else is UNREAD with the reason and keeps the old value: counters (charge, storage, time, +1/+1), X, cards drawn or revealed this turn, a sacrificed card's value, an opponent's permanents or hand, life,
 *  a qualifier the board does not carry (a keyword but defender, "another", "token", a colour), a triggered or gated or restricted line (a trigger reads its count when it triggers, not at the payment).
 *
 *  WHICH SPELLS HELP A COUNT (`raises`; the plain choice's helper mark, `legacy.ts`): a spell's permanent helps only if some read source that is on the battlefield and can still tap this turn counts more with it out, on the board as it stands. A rule of the deck whose source is not out, a source that counts only its own power, a colour, a power or a land type the board already has, a tapped or summoning-sick source: none makes a spell a helper.
 *
 *  CEILING: "on the battlefield" counts OUR permanents only: the opponent seats are inert and have none, so "for each Elf on the battlefield" is under-counted by the Elves an opponent would control. Measured over the 277 sim decks (census of the literally read cards): three cards say "on the battlefield", Priest of Titania (3 decks), Wirewood Channeler (1) and Cloudpost (3); the other ten read "you control" and are exact on this point.
 *  CEILING: the board holds the deck's own cards and, with the option `tokens`, the tokens the engine makes but Treasure and Gold (`tokens.ts`): one it does not make is not counted, an under-count.
 *  CEILING: a power is the printed one: counters, auras and pumps are not on the board (Elvish Archdruid's +1/+1 to Elves), so a power count under-counts them, and a '*' power counts as none (`permOf`). A card that grows its own power with +1/+1 counters it puts on itself (Marwyn) is unread.
 *  CEILING: the units of a multi-unit tap keep the model's old colour ceiling: each unit may be any colour the card makes (`goldfish.ts perUse`), so "X mana of any one color" splits colours. */
import type { ManaLine } from "@edh-seer/tagger";
import { isPhaseTrigger } from "../../mana-lines.js";
import { manaOutput, perUse, playableLines, tapOnly } from "../../goldfish.js";
import { permOf, type Perm } from "../../gate.js";
import { CREATURE_SUBTYPES } from "@edh-seer/tagger/subtypes";
import { BASIC_LAND_TYPES } from "../../typeline.js";
import type { DeckCard } from "../../types.js";

/** What a permanent adds to a count the Perm does not carry: its colours (CR 202.2, 202.2e, 604.3) as WUBRG bits 0-4, the mana symbols of each colour in its mana cost (CR 700.5), W U B R G, whether it is every creature type (a changeling, CR 702.73a), its printed keywords (lowercase) and its printed toughness. */
export interface PermFacts { colours: number; pips: readonly number[]; changeling: boolean; keywords: ReadonlySet<string>; toughness: number | null }
const NO_KEYWORDS: ReadonlySet<string> = new Set();
const NO_FACTS: PermFacts = { colours: 0, pips: [0, 0, 0, 0, 0], changeling: false, keywords: NO_KEYWORDS, toughness: null };
const COLOUR_ORDER = "WUBRG";

/** The facts of a card as a permanent. The pips are the symbols of its FRONT face's mana cost (a hybrid or Phyrexian symbol counts for each of its colours, CR 202.2d, 700.5); a land has none. The colours are the card's `colors` (the front face's when the document has none of its own): a card that is all colours or has a colour indicator carries them with no symbol in its cost. */
export function factsOf(dc: DeckCard): PermFacts {
  const front = (dc.card.manaCost ?? "").split("//")[0]!;
  const pips = [0, 0, 0, 0, 0];
  for (const sym of front.match(/\{[^{}]+\}/g) ?? []) for (let i = 0; i < 5; i++) if (new RegExp(`(?:^|[{/])${COLOUR_ORDER[i]!}(?:[/}]|$)`).test(sym)) pips[i]!++;
  const named = (dc.card.colors?.length ?? 0) > 0 ? dc.card.colors : (dc.card.faces?.[0]?.colors ?? []);
  let colours = 0;
  for (let i = 0; i < 5; i++) if (named.includes(COLOUR_ORDER[i]!)) colours |= 1 << i;
  const oracle = dc.card.oracleText ?? "";
  const keywords = new Set((dc.card.keywords ?? []).map((k) => k.toLowerCase()));
  // The text may name the card itself (Mistform Ultimus: "Mistform Ultimus is every creature type"), by its whole name or the part before a comma, as `parseReferent` reads a self-reference.
  const names = [dc.card.name, dc.card.name.split(",")[0]!].filter((n) => n.length > 0).map(escape);
  const changeling = keywords.has("changeling") || new RegExp(`\\b(?:this (?:card|creature|permanent)|~|${names.join("|")}) is every creature type\\b`, "i").test(oracle);
  const printed = dc.card.toughness ?? dc.card.faces?.[0]?.toughness;
  return { colours, pips, changeling, keywords, toughness: /^\d+$/.test(printed ?? "") ? Number(printed) : null };
}

/** The rule a count follows. */
export type Rule =
  | { k: "match"; /** Every type named ("artifact creature": both). */ types: readonly string[]; subtypes: readonly string[]; basic: boolean; /** "with defender": a keyword the card prints. */ keyword?: string }
  | { k: "devotion"; mask: number }
  | { k: "colours" }
  | { k: "greatest-power" }
  | { k: "greatest-toughness"; /** "among other creatures": the source itself does not count. */ others: boolean }
  | { k: "different-powers" }
  | { k: "domain" }
  | { k: "own-power"; power: number };

/** One scaling line, read. */
export interface ScaleDef {
  /** The card that carries it, for the trace. */
  name: string;
  rule: Rule;
  /** The printed fixed part of the line (`floor` less the card's own contribution). */
  fixed: number;
  /** The best amount of the card's other plain tap lines (0 for none). */
  base: number;
  /** The referent as read, for the report. */
  text: string;
}

/** THE COUNT of a rule on a board: the permanents standing (`perms`, ours only). */
export function countRule(rule: Rule, perms: readonly Perm[], facts: (p: Perm) => PermFacts | undefined, source?: string): number {
  switch (rule.k) {
    case "match": {
      let n = 0;
      for (const p of perms) if (matches(rule, p, facts)) n++;
      return n;
    }
    case "devotion": {
      let n = 0;
      for (const p of perms) { const f = facts(p) ?? NO_FACTS; for (let i = 0; i < 5; i++) if ((rule.mask & (1 << i)) !== 0) n += f.pips[i]!; }
      return n;
    }
    case "colours": {
      let m = 0;
      for (const p of perms) m |= (facts(p) ?? NO_FACTS).colours;
      let n = 0;
      for (; m !== 0; m &= m - 1) n++;
      return n;
    }
    case "greatest-power": {
      let g = 0;
      for (const p of perms) if (p.power !== null && p.types.has("creature") && p.power > g) g = p.power;
      return g;
    }
    case "greatest-toughness": {
      // CEILING: "other" is told by the name: a deck holds one card of a name but a basic land, and a land is no creature.
      let g = 0;
      for (const p of perms) { const t = facts(p)?.toughness; if (t !== undefined && t !== null && p.types.has("creature") && !(rule.others && p.name === source) && t > g) g = t; }
      return g;
    }
    case "different-powers": {
      const seen = new Set<number>();
      for (const p of perms) if (p.power !== null && p.types.has("creature")) seen.add(p.power);
      return seen.size;
    }
    case "domain": {
      let m = 0;
      for (const p of perms) if (p.land) BASIC_LAND_TYPES.forEach((t, i) => { if (p.subtypes.has(t)) m |= 1 << i; });
      let n = 0;
      for (; m !== 0; m &= m - 1) n++;
      return n;
    }
    case "own-power": return rule.power;
  }
}

const CREATURE_TYPE_SET: ReadonlySet<string> = new Set(CREATURE_SUBTYPES);
const matches = (r: Extract<Rule, { k: "match" }>, p: Perm, facts: (p: Perm) => PermFacts | undefined): boolean => {
  const f = facts(p);
  if (r.basic && !p.basic) return false;
  for (const t of r.types) if (t !== "permanent" && !p.types.has(t)) return false;
  // A changeling is every creature type (CR 702.73a): any creature subtype a count names, on a creature. A land type, a Locus or a Clue is no creature type.
  for (const s of r.subtypes) if (!p.subtypes.has(s) && !(f?.changeling === true && p.types.has("creature") && CREATURE_TYPE_SET.has(s))) return false;
  if (r.keyword !== undefined && f?.keywords.has(r.keyword) !== true) return false;
  return true;
};

/** THE UNITS ONE USE ADDS on a board. */
export const unitsOn = (d: ScaleDef, perms: readonly Perm[], facts: (p: Perm) => PermFacts | undefined): number => Math.max(d.base, d.fixed + countRule(d.rule, perms, facts, d.name));

/** Can this permanent ever change the count of the rule, whatever the board (a board gate's `permCounts`, for a scaling count)? A permanent that cannot leaves every board as it was. The quick no of `raises`, which reads the board. */
export function contributes(rule: Rule, p: Perm, facts: (p: Perm) => PermFacts | undefined): boolean {
  switch (rule.k) {
    case "match": return matches(rule, p, facts);
    case "devotion": { const f = facts(p) ?? NO_FACTS; for (let i = 0; i < 5; i++) if ((rule.mask & (1 << i)) !== 0 && f.pips[i]! > 0) return true; return false; }
    case "colours": return (facts(p) ?? NO_FACTS).colours !== 0;
    case "greatest-toughness": return p.types.has("creature") && (facts(p)?.toughness ?? null) !== null;
    case "greatest-power": case "different-powers": return p.power !== null && p.types.has("creature");
    case "domain": return p.land && BASIC_LAND_TYPES.some((t) => p.subtypes.has(t));
    case "own-power": return false;
  }
}

/** DOES THE PERMANENT RAISE THE COUNT of the rule on the board as it stands (`perms`, the permanent not among them)? The helper mark of a spell (CR 605.3b: the count is read on the battlefield at the payment): `countRule(perms + q) > countRule(perms)`, exactly.
 *  EVERY COUNT HERE HAS DIMINISHING RETURNS: what a permanent adds on a bigger board is at most what it adds on a smaller one (a sum adds the same; a greatest value, a set of colours, of powers or of land types adds less once others are out). So a permanent that does not raise the count now raises it on no later board of the turn either, whatever enters before it: the mark is asked once, of the board as it stands. */
export function raises(rule: Rule, perms: readonly Perm[], q: Perm, facts: (p: Perm) => PermFacts | undefined, source?: string): boolean {
  if (!contributes(rule, q, facts)) return false;
  // A sum: each permanent adds its own part whatever else is out.
  if (rule.k === "match" || rule.k === "devotion") return true;
  return countRule(rule, [...perms, q], facts, source) > countRule(rule, perms, facts, source);
}

/** WHAT ONE PERMANENT ADDS TO A COUNT, AS A NUMBER (#2027): `countRule` of a board is a function of the keys of its permanents and nothing else (a sum of them for a kind or a devotion, the bits of them together for the colours and the land types, the greatest for a power or a toughness, the distinct ones for the powers; `scaling.test.ts` holds it on random boards). So two permanents with the same key are interchangeable for the rule: whichever of them stands, every board counts the same, whatever else is out.
 *  The order search of a set with helpers (`legacy.ts scaleSearch`) tries one of such a pair where it would try both. `source` is the name of the card that carries the rule ("among OTHER creatures": the source's own toughness is no part of its count). */
export function countKey(rule: Rule, p: Perm, facts: (p: Perm) => PermFacts | undefined, source?: string): number {
  switch (rule.k) {
    case "match": return matches(rule, p, facts) ? 1 : 0;
    case "devotion": { const f = facts(p) ?? NO_FACTS; let n = 0; for (let i = 0; i < 5; i++) if ((rule.mask & (1 << i)) !== 0) n += f.pips[i]!; return n; }
    case "colours": return (facts(p) ?? NO_FACTS).colours;
    case "greatest-power": case "different-powers": return p.power !== null && p.types.has("creature") ? p.power + 1 : 0;
    case "greatest-toughness": { const t = facts(p)?.toughness; return t !== undefined && t !== null && p.types.has("creature") && !(rule.others && p.name === source) ? t + 1 : 0; }
    case "domain": { let m = 0; if (p.land) BASIC_LAND_TYPES.forEach((t, i) => { if (p.subtypes.has(t)) m |= 1 << i; }); return m; }
    case "own-power": return 0;
  }
}

/** A COUNT KEPT AS THE BOARD GROWS (#2027): `accAdd` takes the count so far (0 for an empty board) and the `countKey` of a permanent that enters, `accCount` reads the count. After every permanent it is `countRule` of the board so far (`scaling.test.ts`, on random boards), so a board is not counted again from its first permanent each time a source is read.
 *  What is kept: the sum for a kind or a devotion, the colours or land types seen as bits, the greatest key, the powers seen as bits. A power above 30 does not fit the bits: the count then answers a negative number for good (`accAdd` of a negative is negative), and the caller counts the board from scratch. */
export function accAdd(rule: Rule, acc: number, key: number): number {
  if (acc < 0) return -1;
  switch (rule.k) {
    case "match": case "devotion": return acc + key;
    case "colours": case "domain": return acc | key;
    case "greatest-power": case "greatest-toughness": return key > acc ? key : acc;
    case "different-powers": return key === 0 ? acc : key > 31 ? -1 : acc | (1 << (key - 1));
    case "own-power": return acc;
  }
}
export function accCount(rule: Rule, acc: number): number {
  switch (rule.k) {
    case "match": case "devotion": return acc;
    case "colours": case "domain": case "different-powers": { let n = 0; for (let m = acc; m !== 0; m &= m - 1) n++; return n; }
    case "greatest-power": case "greatest-toughness": return acc > 0 ? acc - 1 : 0;
    case "own-power": return rule.power;
  }
}

const TYPES = new Set(["creature", "artifact", "enchantment", "land", "planeswalker", "battle", "permanent"]);
const COLOUR_WORD: Record<string, number> = { white: 1, blue: 2, black: 4, red: 8, green: 16 };
/** Words that name something that is not a permanent kind on our battlefield: a zone, a counter, a player, a quantity. */
const NOT_A_KIND = new Set(["card", "cards", "counter", "counters", "opponent", "opponents", "player", "players", "spell", "spells", "mana", "life", "token", "tokens", "creatures'", "attacking", "blocking", "tapped", "untapped", "legendary", "snow", "nonland", "noncreature", "nonartifact", "another", "other", "your", "their", "its", "different", "each", "that", "this", "all", "any"]);
const singular = (w: string): string => (w.endsWith("ves") ? `${w.slice(0, -3)}f` : w.endsWith("ies") ? `${w.slice(0, -3)}y` : w.endsWith("s") && !/(?:ss|us|is)$/.test(w) ? w.slice(0, -1) : w);

/** The count a referent text names, or the reason it is not read. `self` is the card's own name (as printed), for "<name>'s power". */
export function parseReferent(text: string, name: string): { rule: Rule } | { why: string } {
  let t = text.toLowerCase().replace(/\s+/g, " ").trim().replace(/\.$/, "");
  const lowName = name.toLowerCase();
  for (const n of new Set([lowName, lowName.split(",")[0]!, "~"])) if (n.length > 0) t = t.split(`${n}'s`).join("this creature's").split(n).join("this creature");
  const tough = /^(?:for each |the number of |number of |equal to )?(?:the )?greatest toughness among (other )?creatures you control$/.exec(t);
  if (tough !== null) return { rule: { k: "greatest-toughness", others: tough[1] !== undefined } };
  if (/\bcounters?\b/.test(t)) return { why: "counters are not on the board" };
  if (/\b(?:opponents?|opponent's|opponents')\b/.test(t)) return { why: "an opponent's side is not on the board" };
  if (/\b(?:drawn|revealed|discarded|sacrificed|removed|attacked|attacking|died|lost|this turn|this way|spent|life total)\b/.test(t)) return { why: "an event of the turn or a value the board does not carry" };
  if (/\bmana value\b|\btoughness\b|\bmana\b/.test(t)) return { why: "a value the board does not carry" };
  t = t.replace(/^(?:for each|each|the number of|number of|an amount of mana equal to|equal to)\s+/, "").replace(/^(?:the )?number of\s+/, "");
  let m: (string | undefined)[] | null = /^(?:this creature's|its) power$/.exec(t);
  if (m !== null) return { why: "own power is resolved from the card" };
  if (/^(?:the )?greatest power among creatures you control$/.test(t)) return { rule: { k: "greatest-power" } };
  if (/^(?:different )?powers? among creatures you control$/.test(t)) return { rule: { k: "different-powers" } };
  if (/^colors? among (?:permanents|the permanents) you control$/.test(t) || /^color among permanents you control$/.test(t)) return { rule: { k: "colours" } };
  if (/^basic land types? among lands you control$/.test(t)) return { rule: { k: "domain" } };
  m = /^your devotion to (white|blue|black|red|green)(?: and (white|blue|black|red|green))?$/.exec(t);
  if (m !== null) return { rule: { k: "devotion", mask: COLOUR_WORD[m[1]!]! | (m[2] !== undefined ? COLOUR_WORD[m[2]]! : 0) } };
  if (/^your devotion to that color$/.test(t)) return { why: "the colour is chosen on activation" };
  // A KIND OF PERMANENT, on our side or "on the battlefield".
  // Split at the first " you control" / " they control" / " on the battlefield" after at least one
  // character, by indexOf: a lazy `^(.+?)(...)(.*)$` is polynomial on repeated input (CodeQL).
  m = splitAtSide(t);
  if (m === null) return { why: `a count the board does not read ("${t}")` };
  // The one qualifier the board carries: a printed keyword (the card's `keywords`).
  const kw = /^with (defender)$/.exec(m[3]!.trim());
  if (m[3]!.trim() !== "" && kw === null) return { why: `a qualifier the board does not carry ("${m[3]!.trim()}")` };
  const words = m[1]!.split(" ");
  const types: string[] = [], subtypes: string[] = [];
  let basic = false;
  for (const w0 of words) {
    if (w0 === "basic") { basic = true; continue; }
    if (w0 === "nontoken") continue;
    if (/^(?:and|or|with|without|of|than|that|who|which)$/.test(w0)) return { why: `a compound count ("${m[1]!}")` };
    if (COLOUR_WORD[w0] !== undefined || w0 === "colorless") return { why: "a colour filter" };
    if (NOT_A_KIND.has(w0)) return { why: `a kind the board does not carry ("${w0}")` };
    const w = singular(w0);
    if (!/^[a-z'-]+$/.test(w)) return { why: `a kind the board does not carry ("${w0}")` };
    if (TYPES.has(w)) types.push(w); else subtypes.push(w);
  }
  if (types.length === 0 && subtypes.length === 0) return { why: "no kind named" };
  if (subtypes.length > 1) return { why: `several subtypes ("${m[1]!}")` };
  return { rule: { k: "match", types, subtypes, basic, ...(kw !== null ? { keyword: kw[1]! } : {}) } };
}

/** `t` split as `^(.+?)( (you|they) control| on the battlefield)(.*)$` would split it, without a regex. */
function splitAtSide(t: string): (string | undefined)[] | null {
  let best = -1, side = "", who: string | undefined;
  for (const [needle, w] of [[" you control", "you"], [" they control", "they"], [" on the battlefield", undefined]] as const) {
    const i = t.indexOf(needle, 1);
    if (i !== -1 && (best === -1 || i < best)) { best = i; side = needle; who = w; }
  }
  if (best === -1) return null;
  return [t, t.slice(0, best), who, t.slice(best + side.length)];
}

/** The clause a line counts: its `scales`, or for the bare "x" the oracle's own "where X is ..." (or "equal to ..."). */
function referentOf(l: ManaLine, oracle: string): string | null {
  const s = l.amount.scales;
  if (s === null || s === undefined) return null;
  if (s.trim().toLowerCase() !== "x") return s;
  const m = /where x is ([^.\n]+)/i.exec(oracle) ?? /\bx is ([^.\n]+)/i.exec(oracle);
  return m === null ? null : m[1]!;
}

const WHY_SHAPE = (l: ManaLine): string | null => {
  if (l.face !== 0) return "a back-face line";
  if (l.source !== "activated") return `a ${l.source} line (a trigger reads its count when it triggers, not at the payment)`;
  if (l.unread) return "the line is unread";
  if (!tapOnly(l)) return "an activation cost beyond the tap (the sim does not price it)";
  if (l.gate !== null) return "a gated line";
  if (l.restriction !== null) return "restricted mana";
  return null;
};

/** The scaling lines of a card, read where they can be and refused with the reason where not. `deck` is the deck the card's lines are judged in (`playableLines`). */
export function readScaling(dc: DeckCard, deck?: readonly DeckCard[]): { def: ScaleDef | undefined; unread: string[] } {
  const name = dc.card.name;
  const unread: string[] = [];
  const scaling = (dc.tags?.manaLines ?? []).filter((l) => l.amount.scales !== null && l.amount.scales !== undefined && l.amount.fixed === null);
  if (scaling.length === 0) return { def: undefined, unread };
  const no = (l: ManaLine, why: string): void => {
    // The count's own reason too, when the line is refused for its shape first (Mage-Ring Network: an activation cost, and storage counters).
    const ref = referentOf(l, dc.card.oracleText ?? "");
    const p = ref === null ? null : parseReferent(ref, name);
    const also = p !== null && "why" in p && p.why !== why && p.why !== "own power is resolved from the card" ? `; ${p.why}` : "";
    unread.push(`${name} [${l.amount.scales}]: ${why}${also}`);
  };
  const playable = new Set<ManaLine>(playableLines(dc, deck, true));
  const candidates: ManaLine[] = [];
  for (const l of scaling) {
    const shape = WHY_SHAPE(l);
    if (shape !== null) { no(l, shape); continue; }
    if (!playable.has(l)) { no(l, "not a mana ability the sim plays"); continue; }
    candidates.push(l);
  }
  if (candidates.length === 0) return { def: undefined, unread };
  if (candidates.length > 1) { for (const l of candidates) no(l, "several scaling lines on one card"); return { def: undefined, unread }; }
  const l = candidates[0]!;
  const out = manaOutput(dc, deck, true);
  if (out.gated !== undefined || out.speed !== undefined || out.estimated !== undefined || out.needsLands !== undefined || out.tron !== undefined || out.needsMinMV !== undefined) { no(l, "the card's output is gated or restricted"); return { def: undefined, unread }; }
  const oracle = dc.card.oracleText ?? "";
  const ref = referentOf(l, oracle);
  if (ref === null) { no(l, "no count found in the text"); return { def: undefined, unread }; }
  const self = permOf(dc);
  if (self === null) { no(l, "the card is no permanent"); return { def: undefined, unread }; }
  let parsed = parseReferent(ref, name);
  if ("why" in parsed && parsed.why === "own power is resolved from the card") {
    // The source's own power, printed. A card that puts +1/+1 counters on itself grows past it: unread.
    const first = name.split(",")[0]!;
    const grows = new RegExp(`\\bput (?:a|an|one|two|three|\\d+) \\+1/\\+1 counters? on (?:this creature|${escape(name)}|${escape(first)})\\b`, "i").test(oracle);
    if (grows) parsed = { why: "its power moves with +1/+1 counters it puts on itself" };
    else if (self.power === null) parsed = { why: "no printed power" };
    else parsed = { rule: { k: "own-power", power: self.power } };
  }
  if ("why" in parsed) { no(l, parsed.why); return { def: undefined, unread }; }
  const rule = parsed.rule;
  const facts = factsOf(dc);
  const own = countRule(rule, [self], (p) => (p === self ? facts : undefined), name);
  const floor = l.amount.floor;
  if (floor === undefined || floor === null) { no(l, "no floor on the line"); return { def: undefined, unread }; }
  const fixed = floor - own;
  if (fixed < 0 || !Number.isInteger(fixed)) { no(l, `the line's floor (${floor}) is below the card's own count (${own})`); return { def: undefined, unread }; }
  let base = 0;
  for (const o of playableLines(dc, deck, true)) {
    if (o === l || !(o.source === "activated" || o.source === "static-grant" || o.source === "aura-trigger" || isPhaseTrigger(o)) || !tapOnly(o) || o.gate !== null || o.restriction !== null) continue;
    base = Math.max(base, o.amount.fixed ?? perUse(o));
  }
  return { def: { name, rule, fixed, base, text: ref }, unread };
}

function escape(s: string): string { return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"); }
