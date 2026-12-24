/** MORE TRIGGERS (#1993, T1; behind `LegacyOptions.moreTriggers`, off by default): a trigger header the residue could not call plain, but whose every word is in the unit's own trigger (`HEADER_READ`, derive's `trigger-header.ts`: the trigger grammar reads the same thing), is taken as read.
 *  With the option off a card is read as before: `engineUnits` calls the reason `cond: trigger`. With it on `simulateLegacy` reads `trustedCard`, a copy without that reason, so the plan, the deaths and the report all see one card. What the header asks is then the engine's own to answer: an actor other than us and a filter key it cannot test are refused by name in `clauses.ts`.
 *  FAIL CLOSED: a header of a face that is not in play is not trusted (`faceInPlay`; CR 712.6c: a permanent with its front face up has only that face's characteristics). A header that a card's PRINTED numbers could satisfy when the object on the battlefield does not is not trusted (`misjudged`), nor is a card that a keyword ends or charges for at our upkeep.
 *  Pure and browser-safe. */
import type { SubjectFilter } from "@edh-seer/tagger";
import { HEADER_READ } from "@edh-seer/tagger/census-shared";
import type { Unit } from "@edh-seer/tagger/schema";
import type { DeckCard } from "../../types.js";
import { countsAsLand } from "../../typeline.js";
import { UPKEEP_KEYWORDS } from "./clause-plan.js";
import { factsOfCard } from "./dispatch.js";
import type { ObjectFacts } from "./object.js";

/** CAN THE PRINTED CARD PASS A TEST THE OBJECT FAILS? "Power 2 or less": a printed 0/0 enters with counters. "Mana value 3 or less" of a spell: its X is on the stack (CR 202.3e). "Mana value 5 or greater" of an instant: a split card prints both halves' together, and one half is cast. A permanent that is no creature: a printed creature may be none (`permanentFacts`). */
function misjudged(events: readonly string[], f: SubjectFilter): boolean {
  const cast = events.every((e) => e === "cast" || e === "discard");
  const split = [f.type ?? "permanent"].flat().some((t) => t !== "creature" && t !== "artifact" && t !== "planeswalker");
  return (f.stats ?? []).some((p) => (p.op !== "gte" ? p.metric !== "mana-value" || cast : p.metric === "mana-value" && cast && split)) || (!cast && [f.notType ?? []].flat().includes("creature"));
}

/** The land face a card is played as, when that is not its front (`countsAsLand`; CR 712.9); 0 is the front. */
const faceInPlay = (card: DeckCard["card"]): number => { const faces = (card.typeLine ?? "").split("//"); return countsAsLand(card) && !/\bLand\b/.test(faces[0]!) ? Math.max(1, faces.findIndex((x) => /\bLand\b/.test(x))) : 0; };

const memo = new WeakMap<DeckCard, { tags: DeckCard["tags"]; card: DeckCard["card"]; out: DeckCard }>();
/** The card with its trusted headers read, made once per card: the plans are kept by the card they are made of (`planKept`). A card with none is itself. */
export function trustedCard(dc: DeckCard): DeckCard {
  const units = dc.tags?.units as readonly Unit[] | undefined;
  if (units === undefined || !units.some((u) => u.read.unread.includes(HEADER_READ))) return dc;
  const kept = memo.get(dc);
  if (kept !== undefined && kept.tags === dc.tags && kept.card === dc.card) return kept.out;
  let out = dc;
  const face = faceInPlay(dc.card);
  // CEILING: refused, not run, as for an activation (`planOf`): the upkeep payment and the counters are not played, so the permanent would stay and trigger for ever. Measured 2026-12-24 at DERIVE 640: 5 cards of the corpus (Soultether Golem, Cold Snap, Mystic Remora, Tangle Wire, Dystopia); of them Mystic Remora is in the 277 decks, and it waits for opponents anyway.
  if (!(dc.card.keywords ?? []).some((k) => UPKEEP_KEYWORDS.has(k.toLowerCase()))) out = { ...dc, tags: { ...dc.tags!, units: units.map((u) => {
    if (!u.read.unread.includes(HEADER_READ) || (u.face ?? 0) !== face || dc.tags!.abilities.some((a) => a.clause === u.clause && a.kind === "triggered" && a.trigger !== undefined && misjudged(u.trigger!.events, a.trigger.subject))) return u;
    const unread = u.read.unread.filter((r) => r !== HEADER_READ);
    return { ...u, read: { ...u.read, complete: unread.length === 0, unread } };
  }) } };
  memo.set(dc, { tags: dc.tags, card: dc.card, out });
  return out;
}

const NUM = "(?:\\d+|X)", COUNTED = /\benters with .*-\d+\/-\d+ counters?\b/i;
const SMALLER = new RegExp(`\\bgets (?:-${NUM}/|[+-]${NUM}/-${NUM}\\b)`), BASED = /\bbase power and toughness (\d+)\/(\d+)/;
/** DOES A CREATURE'S OWN TEXT MAKE IT SMALLER THAN IT PRINTS as it stands on the battlefield: "enters with two -1/-1 counters on it", "this creature gets -1/-1 for each card in your hand", "during your turn, this creature has base power and toughness 5/2" (toughness 5 printed)? A gate ("as long as ...") is taken as met. What others get, what lasts until a turn ends and what an activation does are not its own size. */
function shrinksItself(card: DeckCard["card"]): boolean {
  const name = card.name.split("//")[0]!.trim(), selves = ["this creature", name, name.split(",")[0]!, "it", "he", "she"].map((x) => x.toLowerCase());
  const own = (before: string): boolean => { const b = before.trimEnd().toLowerCase(); return selves.some((x) => b === x || b.endsWith(` ${x}`)); };
  for (const s of (card.oracleText ?? "").replace(/\([^()]*\)|"[^"]*"/g, " ").split(/\n|\. /)) {
    if (COUNTED.test(s)) return true;
    if (/\buntil\b/i.test(s)) continue;
    const gets = SMALLER.exec(s), base = BASED.exec(s);
    if (gets !== null && own(s.slice(0, gets.index))) return true;
    if (base !== null && (Number(base[1]) < Number(card.power) || Number(base[2]) < Number(card.toughness)) && own(s.slice(0, s.search(/ (?:has base|is an?) /)))) return true;
  }
  return false;
}
/** The ones derive's `creatureOnlyIf` does not mark: "isn't a creature unless ..." and a land's "(It's not a creature.)" (Arvinox; Arixmethes). A Reconfigure or an Impending card is a creature as it enters: the engine attaches nothing and casts it for its own cost. */
const NOT_ALWAYS_CREATURE = /\bisn(?:'|’)t a creature unless\b|\bit(?:'|’)s a land\. \(It(?:'|’)s not a creature\b/i;
/** THE CARD AS A PERMANENT, where that is not its front face as printed; undefined when it is. A card with a land on its back is played as that land (`countsAsLand`; CR 712.9), that face up, so it is no creature. A creature that is one only while something holds (a devotion) is asked as none. One that its own text makes smaller than it prints (`shrinksItself`) has no power or toughness to test; its mana value stays the printed one (CR 202.3).
 *  CEILING: power and toughness are the printed ones, so "with power 4 or greater" misses a 3 that a counter, an anthem or a pump raises (a missing card), and hears a printed 4 that ANOTHER permanent's effect shrinks as it enters ("Creatures you control get -1/-1", Heartless Summoning), which is a wrong draw. Measured 2026-12-24 over the corpus: 43 trusted clauses test a number, 17 of them on cards of the 277 decks; 51 creatures shrink themselves and are refused (34 enter with -1/-1 counters, 3 of those in the decks; 17 by a static, none in them); a text search finds 31 cards at most whose effect could shrink another creature of ours, none in them. */
export function permanentFacts(dc: DeckCard): ObjectFacts | undefined {
  const text = dc.card.oracleText ?? "", line = dc.card.typeLine ?? "";
  const face = faceInPlay(dc.card);
  if (face > 0) {
    const back = line.split("//")[face]!;
    return { ...factsOfCard({ ...dc, card: { ...dc.card, typeLine: back.trim(), power: undefined, toughness: undefined } as DeckCard["card"] }), manaValue: dc.card.manaValue ?? 0, colors: [] };
  }
  const f = factsOfCard(dc);
  const never = dc.tags?.characteristics?.creatureOnlyIf === true || NOT_ALWAYS_CREATURE.test(text), shrunk = shrinksItself(dc.card);
  if (!f.types.includes("creature") || (!never && !shrunk)) return undefined;
  const { power: _p, toughness: _t, ...rest } = f;
  return never ? { ...rest, types: f.types.filter((t) => t !== "creature") } : rest;
}
