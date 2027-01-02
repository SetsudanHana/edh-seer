/** PARTS THAT CANNOT COST US ANYTHING (#1993; owner rulings 2026-12-22, item 1, and 2026-12-31): the clauses a half card may leave out beside those `half-card.ts` proves from the card form. ONE UNREAD PART REFUSES THE WHOLE CARD because it might cost us life, cards, permanents, mana or the turn, or change what the read part does; a part that can do neither while nobody attacks and nobody is attacked refuses nothing.
 *  A WHITELIST, NEVER "UNKNOWN MEANS HARMLESS": each form below is the WHOLE printed effect, first word to last, with its reason; a clause with one word more is no such clause and refuses the card as before. The reason is what the not-run list says. Leaving a gain out makes a card look weaker than it is, never stronger.
 *  A TARGET. A player can always be chosen, and we choose an opponent. "Up to one" and "any number of" may be none (CR 115.6), and none is what we choose. A trigger with no legal target is taken off the stack (CR 603.3d). A spell that must have an object to aim at is not cast without one (CR 601.2c), so a removal spell that also draws stays refused, or held where the deck holds it; the one exception is the ruling of 2026-12-18 (R1, `clause-plan.ts`: "Target creature gains haste until end of turn. Draw a card." is run), which the spells that also change the creature's colour follow (`RECOLOURS`).
 *  WHAT STAYS OFF, by not being here: what sacrifices, discards or pays anything of ours, what takes abilities from creatures of ours (Dress Down), storm and its kin, a permanent another player gets, damage to ours, and a static that would change what the clause that runs does (Biotransference makes every creature spell one that costs a life).
 *  CEILING: read word by word, so another wording of the same thing still refuses its card. Measured 2026-12-31 over the 277 decks: it lets 88 cards start in 194 slots, 6 of them with a clause of `our-half.ts` besides; 185 cards with a clause that would run alone stay refused.
 *  Pure and browser-safe. */
import type { Clause } from "@edh-seer/tagger/segment";
import type { Unit } from "@edh-seer/tagger/schema";
import type { DeckCard } from "../../types.js";
import type { ClauseDef } from "./clauses.js";
import { declinable, onlyHelps } from "./half-card.js";
import { effectWords, ourHalf } from "./our-half.js";

const N = "(?:an?|one|two|three|four|five|six|seven|eight|x|\\d+)", MORE = "(?:one|two|three|four|five|x)", KINDS = "(?:treasure|powerstone|food|clue|gold)";
/** `[form, reason, spell]`: `spell` where a line of an instant or a sorcery may be left out so too, for it asks for nothing of ours and for no target we may lack. */
type Form = readonly [form: string, why: string, spell?: true];
const FORMS: readonly (readonly [RegExp, string, true?])[] = ([
  // Opponents.
  ["(?:each|target) opponent (?:who [^.,]*? )?(?:loses|gets|discards|sacrifices|mills|exiles|returns) (?:(?!~|\\b(?:you|your|sacrifice|discard|lose|exile|return|pay|put|skip|destroy|mill|draw|create|tap|remove)\\b)[^.])*?(?: and you gain (?:x|\\d+|that much) life(?:, where x is [^.]*)?)?", "it only hits opponents", true],
  ["target opponent mills \\w+ cards\\. if two nonland cards that share a color were milled this way, repeat this process", "it only hits opponents"],
  [`~ deals (?:x|\\d+) damage to (?:each opponent(?: and each battle they protect)?|target opponent(?: chosen at random from among your opponents)?)`, "it only hits opponents", true],
  [`~ deals (?:x|\\d+) damage to any target(?:\\. you create a treasure token)?`, "it is aimed at an opponent", true],
  ["target player (?:returns each commander they control from the battlefield to the command zone|shuffles their graveyard into their library)", "it is aimed at an opponent", true],
  ["look at target player's hand", "it is aimed at an opponent", true],
  // CEILING: the card may be one of ours where no opponent has any, and a card that returns one from our graveyard could then not take it. Judged again when that was built (#1993): three opponents have a card there by the fourth turn, and the pilot takes one of theirs. Measured over the 277 decks (400 games of ten turns): in the nine decks with Soul-Guide Lantern and a card that returns one, 29 of its 893 entries come by the third turn with a card of ours there.
  ["exile target card from (?:a|an opponent's) graveyard", "it takes a card nothing of ours uses"],
  // The size of our creatures, and what they may do in a combat there is none of.
  ["(?:~|this creature)'s power is equal to [^.]*", "a creature's power, which is asked of no attack"],
  ["creatures with (?:flying|power [^.]*) can't (?:attack you or planeswalkers you control|block creatures you control)", "nobody attacks"],
  ["~ can't (?:attack|block|attack or block|be blocked)(?: unless [^.]*)?", "nobody attacks"],
  ["no more than one creature can attack ~ each combat", "nobody attacks"],
  ["spells your opponents cast that target [^.]* you control cost \\{\\d+\\} more to cast", "it only hits opponents"],
  // CR 903.3a: it functions before the game begins.
  ["~ can be your commander", "it says who may be a commander"],
  ["prevent all combat damage that would be dealt to [^.]*\\bcreatures you control", "nobody attacks"],
  ["\\d+\\+ \\| (?:flying|trample|haste|vigilance|lifelink|menace|reach)(?:, (?:flying|trample|haste|vigilance|lifelink|menace|reach))*", "keywords of a station, and nobody attacks"],
  ["as long as your devotion to [^.,]* is less than \\w+, ~ isn't a creature", "it only says when it is a creature"],
  // What we may do, and do not (CR 702.77a; CR 702.124j; CR 701.56a).
  ["reinforce \\w+—[^ ]+", "an option we do not take", true],
  ["partner with [^.]+", "an option we do not take"],
  ["time travel", "an option we do not take", true],
  ["you may cast spells this turn as though they had flash", "an option we do not take", true],
  ["each player may play an additional land on each of their turns", "an option we do not take"],
  ["players have no maximum hand size", "it only helps us"],
  ["if you would draw a card while your library has no cards in it, you win the game instead", "it only helps us"],
  // CEILING: a search that would find more is never the one made, and a kicker is never paid: fewer lands than the card can give. Measured 2027-01-02 over the 277 decks: 3 cards, 5 slots.
  ["if there are seven or more cards in your graveyard, instead search your library for up to three basic land cards, put them onto the battlefield tapped, then shuffle", "it would only find more", true],
  ["if there are two or more instant and/or sorcery cards in your graveyard, search your library for up to three basic forest cards instead of two", "it would only find more", true],
  ["if this spell was kicked, untap all forests put onto the battlefield this way\\. they become \\d/\\d green creatures with haste that are still lands", "the kicker is never paid", true],
  // None chosen (CR 115.6).
  [`exile (?:up to ${MORE}|any number of) target creatures? you control, then return (?:that card|those cards) to the battlefield under (?:its owner|their owners?)'s? control`, "it may choose nothing", true],
  ["put (?:up to \\w+|any number of) target creature cards? from your graveyard on top of your library", "it may choose nothing", true],
  [`put ${N} [^ ]+ counters? on up to one (?:other )?target [a-z ]+?(?: and ${N} [^ ]+ counters? on up to one target [a-z]+)?`, "it may choose nothing"],
  ["choose up to one target vehicle you control\\. until end of turn, it becomes an artifact creature and gains haste", "it may choose nothing"],
  ["attach up to one target equipment you control to target [a-z]+ you control", "it may choose nothing"],
  ["~ fights up to one target creature you don't control", "it may choose nothing"],
  ["exile up to one target permanent that's one or more colors", "it may choose nothing"],
  ["create an? [a-z]+ role token attached to up to one target creature you control", "it may choose nothing", true],
  ["up to one other target permanent you control becomes a copy of that spell until end of turn", "it may choose nothing"],
  ["return up to one target [a-z ]+ card from your graveyard to the battlefield attached to that token", "it may choose nothing"],
  // Gains.
  [`create ${N} (?:tapped )?${KINDS} tokens?`, "it only makes tokens for us"],
  [`create ${N} \\d/\\d red and white spirit creature tokens?`, "it only makes tokens for us"],
  [`create ${N} \\d/1 colorless eldrazi (?:spawn|scion) creature tokens? with "sacrifice this token: add \\{c\\}\\."`, "it only makes tokens for us"],
  // What replaces something else than a spell of ours (the Crystals).
  ["if (?:a|an) (?:nontoken )?creature an opponent controls would die, instead exile it and you gain \\d+ life", "it only hits opponents"],
  ["if an opponent would mill one or more cards, they mill that many cards plus \\w+ instead", "it only hits opponents"],
  ["if one or more \\+1/\\+1 counters would be put on a creature you control, twice that many \\+1/\\+1 counters are put on that creature instead", "it only helps us"],
  ["activated abilities of [^.]* you control cost \\{\\d+\\} less to activate(?:\\. this effect can't reduce the mana in that cost to less than one mana)?", "it only makes ours cheaper"],
  ["the first [^.]*?spell you cast each turn (?:that mana from a treasure was spent to cast )?has (?:cascade|casualty \\d+)", "it only helps us"],
  ["each planeswalker you control enters with an additional loyalty counter on it", "it only helps us"],
  ["put that many \\+1/\\+1 counters on target [a-z ]+", "it only helps us"],
  ["if there are two or more instant and/or sorcery cards in your graveyard, also regenerate each other creature you control", "nothing of ours is destroyed", true],
  ["untap ~ during each other player's untap step", "it only helps us"],
  ["reveal cards from the top of your library until you reveal a creature card\\. put that card onto the battlefield and the rest on the bottom of your library in a random order", "it only helps us"],
  ["each player gains control of all creatures they own", "we own all we control"],
  ["choose an opponent\\. you gain \\d+ life for each creature you control and that player gains \\d+ life for each creature they control", "both gain", true],
  ["choose an opponent\\. untap all nonland permanents you control and all nonland permanents that player controls", "both gain", true],
  // CR 701.31a: a player may planeswalk only during a Planechase game.
  ["starting with you, each player votes for planeswalk or chaos\\. if planeswalk gets more votes, planeswalk\\. if chaos gets more votes or the vote is tied, chaos ensues", "it asks for a planar deck", true],
] as readonly Form[]).map(([re, why, spell]) => [new RegExp(`^${re}\\.?$`), why, spell] as const);
/** The last line of a spell that is exiled as it resolves, which the engine does (`legacy.ts`, `runSpell`). */
const GOES = /^exile ~\.$/;
export const SPELL_EXILED = "skipped, harmless: the spell itself is exiled, and it is";
/** A turn to the back face after so many turns (Brass's Tunnel-Grinder). */
const LATER_FACE = /^put an? [a-z]+ counter on ~\. then if there are \w+ or more [a-z]+ counters on it, remove those counters and transform it\.$/;
/** The spells of R1 that change the creature's colour besides. */
const RECOLOURS = /^target creature becomes (?:white|blue|black|red|green) and (?:gains [a-z ]+|gets \+\d\/\+\d) until end of turn\.$/;
/** The header of a trigger only a combat sets off, whether or not derive knows it. */
const COMBAT = /^when(?:ever)? (?:you attack(?: with \w+ or more creatures)?|~ attacks(?: a player who has more life than you)?|one or more creatures you control deal combat damage to one or more players this turn|(?:~|a creature you control) deals combat damage to a player|a creature attacks you or a planeswalker you control)$/;
/** Grants an ability to what is ours, the quoted one a clause of its own. */
const GRANTS = /^(?:(?:enchanted|equipped) (?:land|creature|permanent) has|(?:each )?[^.,]* you control (?:has|have)) that ability\.?$/;
const CHOOSES_TYPE = /^as ~ enters, choose a creature type\.$/, ADDS_TYPE = /^[^.]* you control are the chosen type in addition to their other (?:creature )?types\.(?: the same is true for [^.]*\.)?$/;
/** Every "of the chosen type" in a clause that runs is a creature type: of any other choice the clause is refused. */
const OF_CHOSEN = " of the chosen type";
/** ... and so is the one a permanent of the chosen type shares with what it counts (`deck-type.ts`). */
const SHARES = " that shares a creature type with it";
const HOME = /^return (?:~|it) to its owner's hand(?: at the beginning of the next end step)?\.$/, TURNS = /^(?:if [^.,]*, )?transform ~\.$/;
const OWN_COUNTERS = /^put an? ([a-z]+) counter on ~\.$|^~ enters with a number of ([a-z]+) counters on it equal to [^.]*\.$/;

/** What a clause that runs says of a token it does not make (derive `effect-if.ts`; `ClauseDef.leftOut`). */
const NOT_MADE = "unit: a token that only hits opponents";
/** What our half of a clause may do and be left out. */
const GIVES: ReadonlySet<string> = new Set(["draw", "create", "gain-life", "search", "put", "shuffle"]);

/** What a clause is judged by: the card and its clauses, the ones that run, and the ones already left out. */
export interface HarmlessAsk { card: DeckCard["card"]; segs: readonly Clause[]; units: readonly Unit[]; run: readonly ClauseDef[]; /** Is the clause not run, and proven? */ out: (clause: number) => boolean }
const said = (why: string): string => `skipped, harmless: ${why}`;
/** What becomes of the cards exiled to be played this turn that were not (Glimpse the Impossible).
 *  CEILING: they stay in exile and no Eldrazi Spawn is made, where the real ones go to the graveyard for a token each: an under-claim. Measured over the 277 decks: 1 card, 3 slots. */
const UNPLAYED = /^at the beginning of the next end step, if any of those cards remain exiled, put them into your graveyard, then create a [^.]* creature token for each card put into your graveyard this way\.(?: those tokens have "[^"]*"\.?)?$/;
/** WHY this clause costs us nothing, or undefined: it refuses the card. */
export function harmless(ask: HarmlessAsk, seg: Clause, u: Unit | undefined): string | undefined {
  const { card, segs, run } = ask;
  // THE QUOTED ABILITY of a grant ("Enchanted land has '{T}: Add one mana of any color.'"): what is ours has one ability more, which nobody has to activate.
  if (seg.kind === "granted") {
    const by = segs.find((g) => g.id === seg.parentId);
    // The ability of a token the clause leaves out (Transpose).
    if (run.some((d) => d.clause === seg.parentId && d.leftOut?.some((x) => x.reason === NOT_MADE) === true)) return said("it is the ability of a token that is not made");
    // What an ability brings that is never used ("−8: You get an emblem with that ability") is never there.
    if (by?.abilityType === "activated" && by.cost !== undefined && ask.out(by.id)) return said("it comes with an ability that is not used");
    return seg.abilityType === "activated" && seg.cost !== undefined && by !== undefined && GRANTS.test(effectWords(card.name, by.text, by.abilityType === "triggered")) ? said("an ability we do not use") : undefined;
  }
  // "Choose one": the header runs the other mode (CR 700.2a). Where a commander lets us choose both, the one not run is no harmless one and is not asked here (`elsewhere`, clauses.ts).
  if (seg.kind === "mode" && run.some((d) => d.clause === seg.parentId)) return said("the other mode is chosen");
  const back = turned(ask, seg);
  if (back) return said("a face it is never turned to");
  if (seg.kind !== "ability" || seg.abilityType === "activated" || u === undefined) return undefined;
  const triggered = seg.abilityType === "triggered", spell = !triggered && /\b(?:Instant|Sorcery)\b/.test((card.typeLine ?? "").split("//")[seg.face ?? 0] ?? "");
  // "4, 5, or 6" is one thing the header asks, not its end.
  const text = seg.text.replace(/\b\d+, \d+, or (?=\d)/, ""), whole = effectWords(card.name, text, false);
  if (triggered && !/^(?:when|whenever|at) [^,]*, /.test(whole)) return undefined;
  const header = triggered ? whole.slice(0, whole.indexOf(",")) : "", effect = effectWords(card.name, text, triggered).replace(/ this ability triggers only once each turn\.$/, "");
  if (COMBAT.test(header)) return "skipped, cannot fire yet: combat";
  // CR 603.12: what asks "when you do" does nothing while the clause before it is not done.
  if (/^when (?:you|they) do$/.test(header) && ask.out(seg.id - 1)) return said("it follows what is not done");
  if (/^at the beginning of each other player's (?:draw step|upkeep)$/.test(header) && /^that player (?:draws|may draw) (?:an additional|a|\w+) cards?\.$/.test(effect)) return said("it is about the others");
  // CR 702.62a: suspend is one more way to begin; a card with no mana cost has no other, and is not cast from the hand (CR 202.1b).
  if (/^suspend \w+—[^ ]+$/.test(effect)) return (card.manaCost ?? "") === "" ? undefined : said("an option we do not take");
  if (spell && RECOLOURS.test(effect)) return said("a creature's colour and keyword for a turn");
  if (spell && GOES.test(effect)) return SPELL_EXILED;
  if (triggered && LATER_FACE.test(effect.replace(/^if [^,]*, /, ""))) return said("it turns to a face we never use");
  if (UNPLAYED.test(whole)) return said("what we did not play goes to the graveyard, and makes tokens");
  for (const [re, why, ok] of FORMS) if ((ok === true || !spell) && re.test(effect)) return said(why);
  if (ourHalf(card, u, seg.text)?.steps.every((s) => GIVES.has(s.op)) === true) return said("a gift that helps us too");
  if (spell) return undefined;
  const others = segs.filter((g) => g.id !== seg.id);
  if (GRANTS.test(effect)) return segs.some((g) => g.parentId === seg.id) && segs.every((g) => g.parentId !== seg.id || (g.abilityType === "activated" && g.cost !== undefined)) ? said("an ability we do not use") : undefined;
  // The type chosen: nothing of the card that runs asks for it (what it does for the other cards is `deck-type.ts`'s: one that is of the type itself is read so, one that gives it to others is a CEILING there), or what runs asks for the one the deck chooses (`deck-type.ts`), which needs no clause of its own.
  const typed = (g: Clause): boolean => run.some((d) => d.clause === g.id) && g.text.includes(SHARES);
  if (CHOOSES_TYPE.test(whole) && others.some(typed)) return others.every((g) => !run.some((d) => d.clause === g.id) || !/\btypes?\b/i.test(g.text.replaceAll(SHARES, ""))) ? said("the type is the deck's most common creature type") : undefined;
  if (CHOOSES_TYPE.test(whole) && others.some((g) => run.some((d) => d.clause === g.id) && g.text.includes(OF_CHOSEN)) && others.every((g) => !run.some((d) => d.clause === g.id) || !/\btypes?\b/i.test(g.text.replaceAll(OF_CHOSEN, "")))) return said("the type is the deck's most common creature type");
  if (CHOOSES_TYPE.test(whole) || ADDS_TYPE.test(effect)) return others.every((g) => !run.some((d) => d.clause === g.id) || !/\btypes?\b/i.test(g.text)) ? said("a type more, which nothing else on the card asks for") : undefined;
  // CEILING: a permanent that has done all it does as it entered may go home or turn over; the engine leaves it where it is, so whatever counts our permanents still has it. `leavesByItself` (own-text.ts) takes the one that returns out of the conditions.
  const done = run.length > 0 && run.every((d) => d.kind === "triggered" && d.self && d.filter === undefined && d.listen.join() === "enters");
  if (HOME.test(effect) && (done || /^when(?:ever)? ~ dies$/.test(header))) return said("the card comes back to our hand");
  if (TURNS.test(effect) && done) return said("it has done all it does");
  // Counters only its own activated abilities pay with or put. One that runs pays with those that are proven to arrive (`ClausePlan.enters`), and these are not counted.
  const kind = OWN_COUNTERS.exec(effect), k = kind?.[1] ?? kind?.[2];
  if (k !== undefined && others.every((g) => !new RegExp(`\\b${k} counter`, "i").test(`${g.cost ?? ""} ${g.text}`) || g.abilityType === "activated" || !run.some((d) => d.clause === g.id))) return said(run.some((d) => d.activation?.counters?.kind === k) ? "counters that are not counted" : "counters nothing that runs uses");
  return undefined;
}
/** Is the clause on a back face, and does nothing turn the card over but an ability we need not use? */
function turned({ card, segs, out }: HarmlessAsk, seg: Clause): boolean {
  if ((seg.face ?? 0) === 0 || card.layout !== "transform") return false;
  const turns = segs.filter((g) => (g.face ?? 0) === 0 && /\btransform/i.test(g.text));
  return turns.length > 0 && turns.every((g) => ((g.abilityType === "activated" && g.cost !== undefined) || LATER_FACE.test(effectWords(card.name, g.text, true).replace(/^if [^,]*, /, ""))) && out(g.id));
}

/** An ability that may be used for its loyalty alone, by its clause: what it adds, and the `lands` of ours it needs to aim at. */
export interface LoyaltyAlone { clause: number; change: number; lands: number }
/** What the not-run list says of its effect. */
export const LOYALTY_ALONE = "skipped, harmless: used for its loyalty alone";
const COUNT: Readonly<Record<string, number>> = { "": 1, two: 2, three: 3, four: 4 };
/** WHOLE EFFECTS OF SUCH AN ABILITY, as `FORMS` are, kept apart: they were read for an ability whose cost is loyalty alone and let no other clause be left out. */
const ALONE: readonly RegExp[] = [
  // It only hits opponents, or is aimed at one.
  "each opponent loses \\d+ life\\. you gain life equal to the life lost this way",
  "target player discards (?:a|\\w+) cards?",
  "look at the top card of target player's library\\. you may put that card on the bottom of that player's library",
  // Gains, and what we may decline.
  "search your library for a card named [^.]*, put it onto the battlefield, then shuffle",
  "look at the top card of your library\\. you may reveal that card and put it into your hand\\. if you do, you lose life equal to its mana value",
  "the next spell you cast this turn has affinity for artifacts",
  "untap all creatures you control",
  "until your next turn, you may cast creature spells as though they had flash, and each creature you control enters with an additional \\+1/\\+1 counter on it",
  // Nobody attacks.
  "until your next turn, creatures can't attack you or planeswalkers you control unless their controller pays \\d+ life for each of those creatures",
  // "Up to N" chosen as none (CR 115.6), and every sentence is about what was chosen.
  "(?:until your next turn, |until end of turn, )?(?:(?:exile|tap|untap|put an? \\+1/\\+1 counter on) )?up to (?:one|two) targets? (?:(?!\\b(?:you (?!control)|draw|discard|sacrifice|lose [^.]*life)\\b)[^.])*(?:\\. (?:it|untap it|return that card)(?: (?:(?!\\b(?:you (?!control)|draw|discard|sacrifice)\\b)[^.])*)?)*",
].map((re) => new RegExp(`^${re}\\.?$`));
/** Targets that are always there: a player (we choose an opponent), and "up to N", which may be none (CR 115.6). */
const TARGET_FREE = /\bup to (?:one|two|three|four|x)(?: other)? targets?\b|\bany number of targets?\b|\bany target\b|\btarget (?:opponent|player)\b/g;
/** MAY AN ABILITY THAT ADDS LOYALTY BE USED FOR THAT ALONE, its effect left out (owner's rule: play as a good player would)? Only where the effect costs us nothing by the proofs that let a clause be left out: it only helps us or hits opponents, it is a form of the list above, it is wholly a "you may", or it only changes what creatures are for a while (`inert`). And only with no target we may lack: an ability that must have one is not activated without it (CR 602.2b, 601.2c).
 *  CEILING: the gain is left out, so the planeswalker looks weaker than it is; and an effect no proof reads ("Mill two cards") leaves the ability alone, where a player would add the loyalty. */
export function loyaltyAlone(card: DeckCard["card"], seg: Clause, u: Unit | undefined, inert: boolean): { lands: number } | undefined {
  if (seg.kind !== "ability" || seg.abilityType !== "activated" || (seg.face ?? 0) !== 0 || u === undefined || u.mana === true) return undefined;
  const effect = effectWords(card.name, seg.text, false), own = /^untap (?:(two|three|four) )?target lands?\.$/.exec(effect);
  if (own !== null) return { lands: COUNT[own[1] ?? ""]! };
  if (effect.split(TARGET_FREE).some((p) => /\btargets?\b/.test(p))) return undefined;
  // A combat it waits for ("Until end of turn, whenever a creature you control deals combat damage to a player, ...").
  if (COMBAT.test(/^until end of turn, ([^,]*), /.exec(effect)?.[1] ?? "")) return { lands: 0 };
  return inert || onlyHelps(effect, u, seg) || declinable(effect) || ALONE.some((re) => re.test(effect)) || FORMS.some(([re]) => re.test(effect)) ? { lands: 0 } : undefined;
}
