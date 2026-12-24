/** WHAT A PERMANENT'S OWN TEXT DOES TO US THAT THE ENGINE DOES NOT PLAY (#1993; asked only under `moreTriggers`, by a condition or a filter that would be wrong for it): it may end the permanent, or make our creatures smaller. The engine leaves such a permanent out for ever and as printed, so "if you control a creature with power 4 or greater" would be true of a Ball Lightning turn after turn.
 *  Read from the printed words, FAIL CLOSED: a permanent named here satisfies nothing, which costs a card and never gives one. `ran`: the clauses of the card the engine runs (`ClausePlan.ran`); what those do, it does.
 *  Pure and browser-safe. */
import { segment } from "@edh-seer/tagger/segment";
import type { DeckCard } from "../../types.js";
import { UPKEEP_KEYWORDS } from "./clause-plan.js";
import { plainWords } from "./half-card.js";
import { perCard } from "./per-card.js";

type Card = DeckCard["card"];
/** One clause of the face in play that is no activated ability (nobody has to activate it) and is not run: `head` the trigger's event, "" for a static; `says` what it does. Reminder text and quoted abilities are out. */
interface Said { head: string; says: string }
function unplayed(card: Card, ran: ReadonlySet<number>): Said[] {
  const out: Said[] = [];
  // "Acererak the Archlich" calls itself "Acererak": a legendary card with no comma and "the" after its first word.
  const full = card.name.split(" // ")[0]!, short = /\blegendary\b/i.test(card.typeLine ?? "") ? /^([\p{L}'’-]{3,}) the [^,]*$/u.exec(full)?.[1] : undefined;
  const named = (t: string): string => (short === undefined ? t : t.replaceAll(full, "~").replaceAll(short, "~"));
  for (const g of segment(card.oracleText ?? "", [...(card.keywords ?? [])], card.typeLine ?? "")) {
    // CEILING: a card played as the land on its back is read by its front, so it may be named for a clause that is not in play. Its land leaves by none of its own words in the corpus.
    if (ran.has(g.id) || ((g.face ?? 0) > 0 && card.layout !== "split") || g.cost !== undefined || g.abilityType === "activated") continue;
    // A mode is ours to choose, but for one that must come in its turn.
    if (g.kind !== "ability" && g.kind !== "modal" && !(g.kind === "mode" && /\bhasn(?:'|’)t been chosen\b/.test(card.oracleText ?? ""))) continue;
    const t = plainWords(card.name, named(g.text).replace(/\([^()]*\)|"[^"]*"/g, " ")), at = t.search(/,/), trigger = /^(?:[^,.]{1,40} — )?(?:when|whenever|at)\b/.test(t) && at > 0;
    if (!trigger && t.includes(":")) continue;
    out.push(trigger ? { head: t.slice(0, at), says: t.slice(at + 1) } : { head: "", says: t });
  }
  return out;
}

/** Echo and the like, champion (CR 702.72a: sacrificed unless another is exiled) and phasing (CR 702.26a). */
const ENDS: ReadonlySet<string> = new Set([...UPKEEP_KEYWORDS, "champion", "phasing"]);
const SELF = "(?:~|this (?:creature|permanent|artifact|enchantment|land|aura|equipment|vehicle|planeswalker|saga|spacecraft))(?![a-z'’])(?! from)";
const goes = (o: string): RegExp => new RegExp(`\\b(?:sacrifices?|exiles?|destroys?|shuffles?|returns?) ${o}|\\bputs? ${o} (?:into|on)\\b|\\b(?:gains?|exchange) control of ${o}|\\b(?:sacrifice|exile) (?:him|her)\\b|${o === "it" ? "$^" : `${o} phases out`}`, "g");
const NAMED = goes(SELF), IT = goes("it(?![a-z'’])(?! from)");
/** "Sacrifice a creature": one of a class the permanent is of. */
const ONE_OF = /\bsacrifices? (?:an?|one|two|three|four|five|x|half the|all|that many) (?!other|another)([^.;]*)/g;
const SHRINKS = /\bputs? (?:an?|one|two|three|four|x|that many) -\d+\/-\d+ counters? on (~|it\b|this creature)/g;
/** The event is an attack, a block or their damage, which we choose and the engine never does. */
const FIGHTS = /\b(?:attacks?|blocks?|becomes blocked|deals? combat damage)\b/, ELSE = /\b(?:enters?|dies|upkeep|step|beginning|casts?|draws?|becomes the target)\b/;
/** The permanent has gone already, or was not there yet. */
const GONE = /^(?:when|whenever) (?:~|this [a-z]+) (?:dies|leaves the battlefield|is put into (?:a|your) graveyard)|\bcast this spell\b|\byou sacrifice (?:~|this [a-z]+)$/;
/** What cannot be: it did not attack, it is cast at the usual time for mana, and it goes to another zone only as it is going already. */
const NEVER_SO = /\bif [^.]*\b(?:attacked|blocked) this combat\b|\bif (?:~|it|this [a-z]+) (?:attacked|blocked)\b|\bwould (?:lose the game|die|leave|be put|be destroyed)\b|\bcouldn(?:'|’)t have been cast\b|\bwasn(?:'|’)t cast\b/;
/** What "it" may be: the last thing named before it. */
const ANOTHER = /\b(?:target|another|cards?|tokens?|commander|equipped|enchanted|spells?|an? (?:[a-z-]+ ){0,3}(?:creature|permanent|artifact|land))\b/g, ITSELF = /~|\bthis (?:creature|permanent|artifact|enchantment|land|aura|equipment|vehicle|planeswalker|spacecraft)\b/g;
const last = (re: RegExp, t: string): number => { let at = -1; for (const m of t.matchAll(re)) at = m.index; return at; };
/** IS IT OUR CHOICE? "You may sacrifice ~", "you may pay {2} and sacrifice a land", and what an "If you do" after a "you may" brings; not what "if you don't" or "unless" brings. */
function chosen(before: string): boolean {
  const at = before.lastIndexOf(". ") + 1, sentence = before.slice(at), earlier = before.slice(0, at);
  return (/\byou may\b/.test(sentence) && !/\b(?:unless|if you (?:don|do not|can))/.test(sentence)) || (/^\s*if you (?:do,|[a-z]+ [^,]*this way,)/.test(sentence) && /\byou may\b/.test(earlier));
}
/** MAY THE PERMANENT LEAVE BY ITS OWN TEXT, by a clause the engine does not play: "sacrifice this creature at the beginning of the end step", "sacrifice it unless ...", "return it to its owner's hand", another player taking it, "sacrifice a creature" that may be itself, echo and the other keywords above, a Saga's last chapter (CR 704.5s)? What we choose to pay or do is none: it stays while we do not (Lotus Petal).
 *  CEILING: read word by word, so a permanent that leaves in words not listed still counts, as does one that ANOTHER permanent's text ends ("each player sacrifices a creature") or that a sweep of its own damage would kill. Measured 2026-12-24 over the 25,416 permanents of the corpus: 866 are named. */
export function leavesByItself(card: Card, ran: ReadonlySet<number>): boolean {
  const front = (card.typeLine ?? "").split("//")[0]!.toLowerCase();
  if ((card.keywords ?? []).some((k) => ENDS.has(k.toLowerCase())) || /\bsaga\b/.test(front)) return true;
  return unplayed(card, ran).some(({ head, says }) => {
    if (GONE.test(head) || (FIGHTS.test(head) && !ELSE.test(head)) || /\bthis turn$/.test(head) || NEVER_SO.test(says)) return false;
    for (const m of says.matchAll(NAMED)) if (!chosen(says.slice(0, m.index))) return true;
    if (!/\bdies$/.test(head)) for (const m of says.matchAll(IT)) { const before = says.slice(0, m.index), all = `${head},${before}`.replace(/\bthe target of an? [a-z ]+|\bother than (?:~|this [a-z]+)/g, ""); if (last(ITSELF, all) > last(ANOTHER, all) && !chosen(before) && !(/^ at the beginning of the next\b/.test(says.slice(m.index + m[0].length)) && /\bonto the battlefield\b|\bcreate\b/.test(before))) return true; }
    if (head === "" || /\bopponents?\b/.test(head)) return false;
    // -1/-1 counters it gets again and again: smaller each time, then gone.
    for (const m of says.matchAll(SHRINKS)) if (m[1] !== "it" || last(ITSELF, `${head},${says.slice(0, m.index)}`) >= 0) return true;
    for (const m of says.matchAll(ONE_OF)) {
      const before = says.slice(0, m.index), kinds = m[1]!.split(/\bof their choice\b|\bunless\b|\bfor each\b|, (?!(?:or )?(?:non)?[a-z]+(?:,| or\b|s? of\b|$))/)[0]!;
      if (chosen(before) || /\b(?:target player|controller|can(?:'|’)t) $|\bopponents?\b[^.]*$/.test(before) || (/\bunless\b[^.]*$/.test(before)) || /\bother than\b/.test(m[1]!)) continue;
      const not = [...kinds.matchAll(/\bnon-?([a-z]+)/g)].map((x) => x[1]!);
      if (not.some((w) => new RegExp(`\\b${w}\\b`).test(front))) continue;
      if (/\bpermanents?\b/.test(kinds) || ["creature", "artifact", "enchantment", "land", "planeswalker"].some((w) => new RegExp(`\\b${w}\\b`).test(front) && new RegExp(`(?<!non)\\b${w}s?\\b`).test(kinds))) return true;
    }
    return false;
  });
}

const NOT_OURS = /\b(?:opponents?|enchanted|equipped|attacking|blocking|tokens?|noncreature|don(?:'|’)t control|until)\b/;
const NUMBER = "(?:\\d+|x)";
/** "Creatures you control get -1/-1", "each other creature gets +1/-1": what it takes from power and from toughness. */
const GET = new RegExp(`(?:\\bget|\\b(?:each|every|other|another)\\b[^,]*\\bcreature\\b[^,]*\\bgets) ([+-])${NUMBER}/([+-])(${NUMBER})`), ZERO = /\bgets? -0\//;
/** "Other creatures have base power and toughness 5/3", "each other non-Aura enchantment is a 4/4 ... creature". */
const BASE = /\b(?:creatures?|permanents?|artifacts?|enchantments?|allies)\b[^.]*\b(?:(?:has|have) base (?:power|toughness)\b[^.\d]*(?:(\d+)\/(\d+))?|(?:is|are) (?:an? )?(\d+)\/(\d+)\b)/;
const COUNTED = /\bputs? (?:an?|one|two|three|four|x|that many) -(\d+)\/-(\d+) counters? on (?:an? creature you control|(?:another )?target creature you control|each (?:other )?(?:non-?[a-z]+ )?creature\b(?! (?:target|an opponent|your opponents|you don|blocking|with)))/;
/** What our creatures may be down to beside a permanent, by its text. */
export interface Lowered { power: number; toughness: number }
/** HOW LOW MAY OUR CREATURES BE BESIDE THIS PERMANENT of ours: Infinity where its text takes nothing from them. "Creatures you control get -1/-1" and -1/-1 counters the engine does not put may take all (-Infinity); "other creatures have base power and toughness 5/3" brings them to those, never below.
 *  What lasts "until" a turn ends is left out, and what an Aura or an Equipment does: nothing of ours is attached to ours.
 *  CEILING: every creature of ours counts as lowered, one it does not reach too (Dread of Night lowers white ones), which costs cards; counters for "target creature", which may be an opponent's, are not read; and the counters a permanent put are forgotten with it, though they stay on the creature. Measured 2026-12-24 over the 25,416 permanents of the corpus: 46 are named. */
export function lowersOurs(card: Card, ran: ReadonlySet<number>): Lowered {
  const out: Lowered = { power: Infinity, toughness: Infinity };
  const down = (power: number, toughness: number): void => { out.power = Math.min(out.power, power); out.toughness = Math.min(out.toughness, toughness); };
  for (const { head, says } of unplayed(card, ran)) for (const s of says.split(/\. /)) {
    if (/\buntil\b/.test(s)) continue;
    const put = COUNTED.exec(s);
    if (put !== null) down(put[1] === "0" ? Infinity : -Infinity, put[2] === "0" ? Infinity : -Infinity);
    if (head !== "" || NOT_OURS.test(s)) continue;
    const get = GET.exec(s), base = BASE.exec(s);
    if (get !== null) down(get[1] === "-" && !ZERO.test(s) ? -Infinity : Infinity, get[2] === "-" && get[3] !== "0" ? -Infinity : Infinity);
    if (base !== null && !/(?:~|\bthis [a-z]+|\bit) (?:is|has)\b/.test(s)) down(Number(base[1] ?? base[3] ?? -Infinity), Number(base[2] ?? base[4] ?? -Infinity));
  }
  return out;
}
const kept = perCard(() => new Map<string, { leaves: boolean; low: Lowered }>());
/** Both answers for a card whose run clauses are `ran`, each kept by the card and by those clauses. */
export function ownText(dc: DeckCard, ran: ReadonlySet<number>): { leaves: boolean; low: Lowered } {
  const m = kept(dc), key = [...ran].join(",");
  let x = m.get(key);
  if (x === undefined) { x = { leaves: leavesByItself(dc.card, ran), low: lowersOurs(dc.card, ran) }; m.set(key, x); }
  return x;
}
