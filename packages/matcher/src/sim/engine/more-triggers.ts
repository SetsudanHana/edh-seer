/** MORE TRIGGERS (#1993, T1; behind `LegacyOptions.moreTriggers`, off by default): a trigger header the residue could not call plain, but whose every word is in the unit's own trigger (`HEADER_READ`, derive's `trigger-header.ts`: the trigger grammar reads the same thing), is taken as read.
 *  With the option off a card is read as before: `engineUnits` calls the reason `cond: trigger`. With it on `simulateLegacy` reads `trustedCard`, a copy without that reason, so the plan, the deaths and the report all see one card. What the header asks is then the engine's own to answer: an actor other than us and a filter key it cannot test are refused by name in `clauses.ts`.
 *  FAIL CLOSED: a header of a face that is not in play is not trusted (`faceInPlay`; CR 712.6c: a permanent with its front face up has only that face's characteristics). A header that a card's PRINTED numbers could satisfy when the object on the battlefield does not is not trusted (`misjudged`), nor is a card that a keyword ends or charges for at our upkeep.
 *  Pure and browser-safe.
 *  THE PAYMENT (T2): a trigger that says "you may pay {1}. If you do, ..." or "you may discard a card. If you do, ..." is read by `paidUnit`; when it is paid is the turn's to answer (`payFor`, `legacy.ts`). */
import type { SubjectFilter } from "@edh-seer/tagger";
import { HEADER_READ } from "@edh-seer/tagger/census-shared";
import type { Unit } from "@edh-seer/tagger/schema";
import type { DeckCard } from "../../types.js";
import { countsAsLand } from "../../typeline.js";
import { UPKEEP_KEYWORDS } from "./clause-plan.js";
import { factsOfCard } from "./dispatch.js";
import type { ObjectFacts } from "./object.js";
import { PAYABLE_SYMBOL, dropParens } from "./unit-gaps.js";
import { segment } from "@edh-seer/tagger/segment";

/** CAN THE PRINTED CARD PASS A TEST THE OBJECT FAILS? "Power 2 or less": a printed 0/0 enters with counters. "Mana value 3 or less" of a spell: its X is on the stack (CR 202.3e). "Mana value 5 or greater" of an instant: a split card prints both halves' together, and one half is cast. A permanent that is no creature: a printed creature may be none (`permanentFacts`).
 *  `paid`: the clause asks for a payment, and the engine asks of the battlefield whether a creature that enters may be bigger than it prints (`growsItself`, `raisesOthers`), so "power 2 or less" is one it can answer. */
function misjudged(events: readonly string[], f: SubjectFilter, paid: boolean): boolean {
  const cast = events.every((e) => e === "cast" || e === "discard");
  const split = [f.type ?? "permanent"].flat().some((t) => t !== "creature" && t !== "artifact" && t !== "planeswalker");
  if (paid && events.every((e) => e === "enters") && [f.type].flat().includes("creature") && (f.stats ?? []).every((p) => p.op === "lte" && p.metric !== "mana-value")) return false;
  return (f.stats ?? []).some((p) => (p.op !== "gte" ? p.metric !== "mana-value" || cast : p.metric === "mana-value" && cast && split)) || (!cast && [f.notType ?? []].flat().includes("creature"));
}

/** The land face a card is played as, when that is not its front (`countsAsLand`; CR 712.9); 0 is the front. */
const faceInPlay = (card: DeckCard["card"]): number => { const faces = (card.typeLine ?? "").split("//"); return countsAsLand(card) && !/\bLand\b/.test(faces[0]!) ? Math.max(1, faces.findIndex((x) => /\bLand\b/.test(x))) : 0; };

/** Reasons that say no more than "you may pay ..., if you do": what `paidUnit` reads itself. */
const PAID_UNREAD: ReadonlySet<string> = new Set(["link: if-did", "op: pay", HEADER_READ]);
/** Words after "If you do," that ask for something the steps do not say. */
const MORE_ASKED = /\b(?:may|pays?|unless|instead|otherwise|if|when|whenever|only)\b/i;
/** A TRIGGER THAT ASKS FOR A PAYMENT AS IT RESOLVES (T2, #1993; CR 603.5, CR 608.2d, CR 118.12: the "if you do" asks whether the choice was made and the cost paid): "<header>, you may pay {1}. If you do, <effect>." or "... you may discard a card. If you do, <effect>.", those words and no other. The unit with the payment as its `cost`, and the steps the payment buys with no "may" of their own; undefined for any other clause.
 *  Derive stores no amount for a payment (`op: pay` in `read.unread`, no step), so the mana is read off the printed clause, as a card's own costs are. FAIL CLOSED: {X}, energy, life, a sacrifice, two parts ("pay {1} and discard a card"), "when you do" and any limit after it keep the clause unread. */
function paidUnit(u: Unit, text: string): Unit | undefined {
  if (u.kind !== "triggered" || u.cost !== undefined || u.modes !== undefined || u.limits !== undefined || !u.read.unread.includes("link: if-did") || u.read.unread.some((r) => !PAID_UNREAD.has(r))) return undefined;
  const t = dropParens(text).trim(), at = t.indexOf(", you may "), rest = t.slice(at + 10), end = rest.indexOf(". If you do, ");
  if (at < 0 || end < 0 || t.slice(0, at).includes(".")) return undefined;
  const asks = rest.slice(0, end), effect = rest.slice(end + 13);
  if (effect.indexOf(".") !== effect.length - 1 || MORE_ASKED.test(effect)) return undefined;
  const bare = (steps: Unit["steps"]): Unit["steps"] => steps.map(({ may: _m, ...s }) => s);
  const read = { ...u.read, unread: u.read.unread.filter((r) => r === HEADER_READ) };
  if (asks === "discard a card") {
    const [first, ...buys] = u.steps;
    if (first === undefined || first.op !== "discard" || first.may !== true || Object.keys(first).some((k) => k !== "op" && k !== "may" && k !== "amount" && k !== "abilities") || JSON.stringify(first.amount) !== '{"fixed":1}' || buys.length === 0 || u.read.unread.includes("op: pay")) return undefined;
    return { ...u, steps: bare(buys), cost: { discard: [{ amount: "1", subject: {} }] } as unknown as NonNullable<Unit["cost"]>, read };
  }
  if (!asks.startsWith("pay {") || !u.read.unread.includes("op: pay") || u.steps.length === 0 || u.steps[0]!.may !== true) return undefined;
  const mana = asks.slice(4), symbols = mana.match(/\{[^{}]*\}/g) ?? [];
  if (symbols.join("") !== mana || symbols.some((x) => !PAYABLE_SYMBOL.test(x)) || symbols.every((x) => x === "{0}")) return undefined;
  return { ...u, steps: bare(u.steps), cost: { mana }, read };
}

const memo = new WeakMap<DeckCard, { tags: DeckCard["tags"]; card: DeckCard["card"]; out: DeckCard }>();
/** The card with its trusted headers read, made once per card: the plans are kept by the card they are made of (`planKept`). A card with none is itself. */
export function trustedCard(dc: DeckCard): DeckCard {
  const units = dc.tags?.units as readonly Unit[] | undefined;
  if (units === undefined || !units.some((u) => u.read.unread.includes(HEADER_READ) || u.read.unread.includes("link: if-did"))) return dc;
  const kept = memo.get(dc);
  if (kept !== undefined && kept.tags === dc.tags && kept.card === dc.card) return kept.out;
  let out = dc;
  const face = faceInPlay(dc.card);
  // CEILING: refused, not run, as for an activation (`planOf`): the upkeep payment and the counters are not played, so the permanent would stay and trigger for ever. Measured 2026-12-24 at DERIVE 640: 5 cards of the corpus (Soultether Golem, Cold Snap, Mystic Remora, Tangle Wire, Dystopia); of them Mystic Remora is in the 277 decks, and it waits for opponents anyway.
  if (!(dc.card.keywords ?? []).some((k) => UPKEEP_KEYWORDS.has(k.toLowerCase()))) {
    // The printed clauses are asked only of a card with an "if you do".
    const texts = units.some((u) => u.read.unread.includes("link: if-did")) ? new Map(segment(dc.card.oracleText ?? "", [...(dc.card.keywords ?? [])], dc.card.typeLine ?? "").map((g) => [g.id, g.text] as const)) : undefined;
    let changed = false;
    const next = units.map((u): Unit => {
      if ((u.face ?? 0) !== face) return u;
      const paid = texts === undefined ? undefined : paidUnit(u, texts.get(u.clause) ?? ""), read = paid ?? u;
      if (paid === undefined && !u.read.unread.includes(HEADER_READ)) return u;
      if (u.read.unread.includes(HEADER_READ) && dc.tags!.abilities.some((a) => a.clause === u.clause && a.kind === "triggered" && a.trigger !== undefined && misjudged(u.trigger!.events, a.trigger.subject, paid !== undefined))) return u;
      changed = true;
      const unread = read.read.unread.filter((r) => r !== HEADER_READ);
      return { ...read, read: { ...read.read, complete: unread.length === 0, unread } };
    });
    if (changed) out = { ...dc, tags: { ...dc.tags!, units: next } };
  }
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

/** Keywords with which a creature may enter with +1/+1 counters, for a card that prints one without its reminder text. */
const ENTERS_BIGGER: ReadonlySet<string> = new Set(["amplify", "bloodthirst", "devour", "graft", "modular", "ravenous", "riot", "sunburst", "tribute", "unleash"]);
/** The sentences of a card that hold as it stands on the battlefield: no reminder text taken away (it says what the keyword does), what lasts "until" something left out. */
const standing = (card: DeckCard["card"]): string[] => (card.oracleText ?? "").split(/\n|\. /).filter((s) => !/\buntil\b/i.test(s));
/** MAY A CREATURE BE BIGGER THAN IT PRINTS as it enters, by its own text: counters it enters with, "gets +1/+1 for each ...", a base power it sets? Asked for "with power 2 or less" (`misjudged`). Wide on purpose: a creature this names is not heard by such a trigger, which costs a card and never gives one. */
export const growsItself = (card: DeckCard["card"]): boolean => (card.keywords ?? []).some((k) => ENTERS_BIGGER.has(k.toLowerCase())) || standing(card).some((s) => /^as\b.*\benters?\b|\benters? (?:the battlefield )?(?:tapped )?(?:and )?with\b|\bgets? \+|\bbase power\b/i.test(s));
/** MAY A PERMANENT MAKE ANOTHER CREATURE OF OURS BIGGER AS IT ENTERS: "creatures you control get +1/+1", "each other Elf you control gets +1/+1", "enters with an additional +1/+1 counter on it"? What an Aura or an Equipment does to its one creature is none: nothing is attached to a creature that has just entered. */
export const raisesOthers = (card: DeckCard["card"]): boolean => standing(card).some((s) => /\bget \+|\b(?:each|other|another)\b.*\bgets \+|\benters? (?:the battlefield )?with (?:an|\w+) additional\b|\bcreatures?\b.*\bbase power\b|\byou control enters? (?:the battlefield )?with\b/i.test(s));
