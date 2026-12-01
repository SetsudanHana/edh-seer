/** INTERACTION KINDS (#1884, owner 2026-11-30): a PAGE-LEVEL fact about what a card does to an opponent, read off the derived tags.
 *
 *  THEFT is the first: the card gains control of a PERMANENT that is not yours -- Control Magic, Treachery, Agent of Treachery, a temporary steal (Act of
 *  Threaten: "until end of turn"), an exchange (Gilded Drake, Switcheroo, Oko's -5). NOT theft: goad (a restriction, no control change), regaining a permanent
 *  you own, giving yours away (Donate: the GAINER is the opponent), a spell on the stack (Commandeer: `rules.json` counts that as stack interaction), a
 *  card put onto the battlefield from a zone, and a PLAYER (Mindslaver, Opposition Agent).
 *
 *  OUTSIDE THE DECK REPORT, ON PURPOSE (owner 2026-11-30): this is not a `BuildCategory`, `detectBuildCategories` and quality.ts never see it, and nothing in
 *  `orchestrate` or the report imports this file -- the frozen deck report must not move. The build writes it onto the card page record (`CardPageRecord.theft`).
 *
 *  THE DURATION AND THE SWAP ARE READ FROM THE ABILITY'S OWN CLAUSE (`segment`, the same text the page quotes), never the whole card: the emit carries no duration. */
import type { GameEvent } from "@edh-seer/tagger";
import { segment } from "@edh-seer/tagger/segment";
import { countedNounPlural, emitSubjectNoun } from "./sentence.js";
import type { BounceWire, BounceWho, BounceScale, FogWire, FogWho, FogScale, PhasingScale, PhasingWho, PhasingWire, TheftWire } from "./interaction-sentence.js";
import { detectBuildRules } from "./build.js";
import type { DeckCard } from "./types.js";

export interface TheftKind {
  kind: "theft";
  /** False for a steal that ends ("until end of turn"). An exchange and "for as long as ..." are lasting. */
  lasting: boolean;
  exchange: boolean;
  /** The stolen thing, in player words. */
  what: string;
  /** When temporary, how long ("end of turn"). */
  until?: string;
  /** For an exchange, what the opponent gets, when the clause says. */
  back?: string;
}
/** A FOG (#1886, owner 2026-11-30): prevention of combat damage (or of all damage) at whole-combat or whole-source scale. Symmetric (Fog, Holy Day), one-sided (Inkshield), repeatable (Maze of Ith, Constant Mists'
 *  buyback), use-once (Spore Frog), a lasting lock-out (Solitary Confinement, Teferi's Protection). NOT fog: "prevent the next N damage" (a shield), a shield on a creature of yours (protection), tapping attackers,
 *  "can't attack" effects. The words are the printed ones (`FogWire`); `lasting` is a duration past this turn. */
export interface FogKind extends FogWire { kind: "fog"; lasting: boolean; repeatable: boolean }
/** A BOUNCE (#1888, owner 2026-11-30): the card's ONLY removal is returning a permanent that is not only yours to its owner's HAND -- Into the Roil, Cyclonic Rift, Snap, Evacuation, Aetherize, a repeatable
 *  Karakas, an Aethersnipe on enter. NOT bounce: a tuck into the library (Chaos Warp, Spin into Myth), a card that also destroys, exiles, kills, shrinks or damages a permanent by the report's removal rules, or makes players sacrifice (an edict or each-player sacrifice, Omen of Fire) (its removal is not only
 *  bounce), your own permanent returned (a flicker, a self-bounce, a bounce land), a spell on the stack (Remand), a card in a graveyard (Regrowth). The deck report is untouched: `targetedRemoval` and `boardWipe` still
 *  read the card as removal; this is the page's word for what KIND of removal. `repeatable`: it can be done again (an activated ability, a "whenever" trigger, buyback, flashback). */
export interface BounceKind extends BounceWire { kind: "bounce"; repeatable: boolean }
/** PHASING (#1891, owner 2026-12-01): the card phases out a permanent that is not only yours, and nothing else on it is removal -- Reality Ripple, Vodalian Illusionist, Sapphire Charm, Teferi, Master of Time's -3. NOT phasing: phasing out your own
 *  permanents (protection), a card that phases itself out, a card that also destroys, exiles or bounces. Page-only; the deck report is untouched. `repeatable`: it can be done again (an activated ability, a "whenever" trigger). */
export interface PhasingKind extends PhasingWire { kind: "phasing"; repeatable: boolean }
export type InteractionKind = TheftKind | FogKind | BounceKind | PhasingKind;

/** WHY A `gains-control` / `exchange` EMIT IS NOT THEFT, for the census. */
export type NotTheft = "donation" | "spell" | "from-zone" | "player" | "unaimed" | "own" | "self" | "other-exchange"
  /** Theft the card does, but the engine cannot word truthfully: a plural with a printed restriction it cannot quote, a clause it cannot find. A wrong sentence is worse than none. */
  | "wording";

/** HOW LONG, as the card says it: "until end of turn", "until the end of your next turn" (Treasure Nabber, Stilt-Man). Read from the sentence that gains control, not the clause. */
const TEMPORARY = /\buntil ((?:the )?end of (?:your next turn|turn|combat)|your next turn)\b/i;
const CONTROL_SENTENCE = /\b(?:gains?|exchange) control\b/i;
/** WHAT A PLURAL STEAL TAKES, quoted as printed: "all creatures target opponent controls", "each noncommander creature with mana value 3 or less". */
const PLURAL_OBJECT = /\bcontrol of ((?:all|each|every) [^.]*?)(?=\suntil\b|\sfor as long as\b|,\sthen\b|\.|$)/i;
/** Insurrection: "Untap all creatures and gain control of them until end of turn." */
const PLURAL_PRONOUN = /\buntap ((?:all|each) [a-z]+) and gain control of (?:them|those)\b/i;
/** Reins of Power, Twist Allegiance: both players gain what the other controls. */
const MUTUAL = /\byou and (that|target) (opponent|player) each gain control of\b/i;
/** "all creatures the other controls" without the tail (a literal slice, not a pattern: nothing here for a regex to backtrack on). */
const withoutOther = (x: string): string => (x.toLowerCase().endsWith(" the other controls") ? x.slice(0, x.length - " the other controls".length) : x);
/** A phrase that points back at something the sentence does not carry ("that type", "that player", "them"): it cannot stand alone on a card page. */
const DANGLING = /\b(?:that|those|them|it|chosen|this way)\b/i;
const EXCHANGES = /\bexchange control\b/i;
const CONTROLS_A_PLAYER = /\byou control (?:your opponents|target (?:player|opponent)|that player)\b/i;
const SELF_SWAP = (name: string) => new RegExp(`\\bexchange control of (?:this (?:creature|artifact|permanent|enchantment|land|planeswalker|vehicle)|it|~|${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")})\\b`, "i");

type Ab = NonNullable<DeckCard["tags"]>["abilities"][number];
type Target = { type?: string | string[]; subtype?: string | string[]; control?: string; player?: boolean };

/** Is this target of the same kind as the emit's subject? Stolen Uniform's "creature you control" is not the Equipment it takes. */
const kindsOf = (x: { type?: string | string[]; subtype?: string | string[] }): string[] => [x.type ?? [], x.subtype ?? []].flat();
const sharesKind = (t: Target, s: { type?: string | string[]; subtype?: string | string[] }): boolean => kindsOf(t).some((k) => kindsOf(s).includes(k));

const NONLAND = ["artifact", "battle", "creature", "enchantment", "planeswalker"];
/** The noun a player says for a subject: "a creature", "a nonland permanent" for the five non-land types (the list reads as a mouthful), "a permanent" when unread. */
function nounOf(x: { type?: string | string[]; subtype?: string | string[]; anyOf?: unknown }): string {
  const all = (x as { allTypes?: string[] }).allTypes;
  // "enchant artifact creature": the card is BOTH (Domineer), not either.
  if (all !== undefined && all.length > 1 && x.subtype === undefined) { const w = all.map((t) => t.toLowerCase()).join(" "); return `${/^[aeiou]/.test(w) ? "an" : "a"} ${w}`; }
  const types = [x.type ?? []].flat().map((t) => t.toLowerCase()).sort();
  if (x.subtype === undefined && types.length === NONLAND.length && types.every((t, i) => t === NONLAND[i])) return "a nonland permanent";
  return emitSubjectNoun(x as never) ?? "a permanent";
}
/** The sentence of the clause that gains control: a duration elsewhere in the clause (a haste "until end of turn") is not how long the control lasts. */
const controlSentence = (clause: string): string => { const ss = clause.split(/(?<=[.!?])\s+/); return ss.find((x) => CONTROL_SENTENCE.test(x)) ?? ss.find((x) => /\bcontrol\b/i.test(x)) ?? ""; };

/** Classify one emit: the theft it is, or the reason it is not. */
function classify(d: DeckCard, a: Ab, e: GameEvent, clause: string): TheftWire & { lasting: boolean; exchange: boolean } | NotTheft {
  const s = e.subject;
  const targets = ((a as { targets?: Target[] }).targets ?? []) as Target[];
  const exchangeVerb = e.verb === "exchange";
  // Juxtapose's "You and target player exchange control of ..." derives a `gains-control`, not an `exchange`: the clause says which it is.
  const exchange = exchangeVerb || EXCHANGES.test(clause);
  if (exchangeVerb) {
    if (!EXCHANGES.test(clause)) return "other-exchange";
    // A spell on the stack traded for a permanent (Perplexing Chimera, Sudden Substitution) is the redirect the owner keeps out.
    if (/\bexchange control of [^.]*\bspell\b/i.test(clause)) return "spell";
  }
  else if (!exchange) {
    // The GAINER is `subject.control`: an opponent gaining control of what you own is Donate (Harmless Offering, Humble Defector), not a steal.
    if (s.control === "opp") return "donation";
  }
  if (s.fromZone === "stack") return "spell";
  if (s.fromZone !== undefined) return "from-zone";
  const aimsAtPlayer = s.player === true || targets.some((t) => t.player === true);
  const named = s.type !== undefined || s.subtype !== undefined || (s.anyOf?.length ?? 0) > 0 || (s as { commander?: boolean }).commander === true;
  // "You control your opponents while they're searching" (Opposition Agent) names no player target, but the clause says whose turn or search it is.
  if (!named && (aimsAtPlayer || CONTROLS_A_PLAYER.test(clause))) return "player";
  // The card ITSELF changes hands (Contested War Zone, Karona, Pumpkin Bombs): nothing of an opponent's is taken.
  if (s.self === true) return "self";
  if (!named) return "unaimed";
  // A PLAYER PUTS A CARD ONTO THE BATTLEFIELD under your control (Visions of Dread: "Target opponent puts a creature card of their choice from their graveyard onto the
  // battlefield under your control"; Thought Dissector's library): derive types the card and drops the zone, but the aimed thing is the player and nothing is aimed at a
  // permanent. A real steal that also names a player (Juxtapose, Twist Allegiance) aims at the permanent: scope `target` or `all`.
  if (aimsAtPlayer && s.scope === undefined && !exchange) return "from-zone";
  // Regaining what you own (Gruul Charm, Brand, Coveted Falcon's "you own"), or targets that are all yours.
  const typed = targets.filter((t) => t.player !== true);
  if (s.owner === "you" || (!exchange && typed.length > 0 && typed.every((t) => t.control === "you") && typed.some((t) => sharesKind(t, s)))) return "own";
  const sentence = controlSentence(clause);
  const temp = exchange ? null : TEMPORARY.exec(sentence);
  const plural = s.scope === "all" || s.scope === "each";
  const mutual = plural && MUTUAL.test(sentence);
  const name = (d.card as { name: string }).name;
  // A plural steal is worded from what is printed, never as "every <type>": the printed object carries the restriction ("target opponent controls", "with power 4 or
  // greater"). One it cannot quote alone, or one the engine stored as plural for a single card (Charisma), or an exchange of "any number", is refused.
  let printed: string | undefined;
  if (plural) {
    const m = PLURAL_OBJECT.exec(sentence) ?? PLURAL_PRONOUN.exec(sentence);
    printed = m?.[1]?.replace(/\bthis (?:creature|permanent|artifact|enchantment|land|planeswalker|vehicle)\b/gi, name);
    if (printed === undefined || DANGLING.test(withoutOther(printed).replace(/\bon it\b/gi, "")) || (exchange && !mutual)) return "wording";
  }
  const noun = (s as { commander?: boolean }).commander === true && s.type === undefined ? "a commander" : nounOf(s);
  const oppTarget = targets.find((t) => t.control === "opp" && (t.type !== undefined || t.subtype !== undefined));
  const mine = targets.find((t) => t.control === "you" && (t.type !== undefined || t.subtype !== undefined));
  const selfSwap = exchange && SELF_SWAP((d.card as { name: string }).name).test(clause);
  // THE TARGET'S OWN TYPE beats the subject's when the card typed one: Seasinger's subject carries the "Island" of its "whose controller controls an Island"
  // beside creature, Eyes Everywhere's types its own half. An exchange names the thing you TAKE by the opponent's target (Oko: "creature an opponent controls").
  const aimed = targets.find((t) => t.player !== true && t.control !== "you" && (t.type !== undefined || t.subtype !== undefined));
  const single = !plural && (!exchange || selfSwap || oppTarget !== undefined);
  let what = printed !== undefined ? printed : oppTarget ? nounOf(oppTarget) : single && aimed ? nounOf(aimed) : noun;
  if (printed === undefined && (s.control === "opp" || targets.some((t) => t.control === "opp"))) what = `${what} an opponent controls`;
  const out: TheftWire & { lasting: boolean; exchange: boolean } = { what, lasting: temp === null, exchange: exchange || mutual };
  if (temp) out.until = temp[1]!.toLowerCase();
  if (mutual) {
    // Both gain what the other controls: the opponent gets your side of it back.
    const kind = withoutOther(printed!);
    // Who, as printed: "target opponent"; "that opponent" points back at a sentence the page does not carry, so it reads "an opponent".
    const who = MUTUAL.exec(sentence)!;
    out.what = `${kind} ${who[1]!.toLowerCase() === "target" ? "target" : "an"} ${who[2]!.toLowerCase()} controls`;
    out.swap = true;
    out.back = `${kind} you control`;
  } else if (exchange) {
    out.swap = true;
    if (selfSwap) out.back = (d.card as { name: string }).name;
    else if (mine) out.back = `${nounOf(mine)} you control`;
    else {
      // Two targets and nothing said about whose: they trade places ("two creatures"), the opponent's half is not named.
      const many = noun === "a nonland permanent" ? "nonland permanents" : noun.includes(",") || noun.includes(" or ") ? "permanents" : countedNounPlural(s as never).toLowerCase();
      out.what = `two ${s.subtype === undefined ? many : countedNounPlural(s as never)}${oppTarget ? " an opponent controls" : ""}`;
    }
  }
  return out;
}

/** The clause text an ability was read from, or undefined when the ability names none (or none that exists): the caller refuses, it does not guess from the whole card. */
function clauseTextOf(a: Ab, byId: Map<number, string>): string | undefined {
  const c = (a as { clause?: number }).clause;
  return c !== undefined ? byId.get(c) : undefined;
}

/** EVERY REASON A CARD'S control-change EMITS WERE REFUSED, and the theft they were not: the census's one question per card. */
export function theftRead(d: DeckCard): { theft: TheftKind | null; refused: NotTheft[] } {
  const refused: NotTheft[] = [];
  let theft: TheftKind | null = null;
  const abilities = d.tags?.abilities ?? [];
  if (!abilities.some((a) => (a.emits ?? []).some((e) => e.verb === "gains-control" || e.verb === "exchange"))) return { theft, refused };
  const c = d.card as { oracleText?: string; keywords?: string[]; typeLine?: string };
  const byId = new Map(segment(c.oracleText ?? "", c.keywords ?? [], c.typeLine ?? "").map((x) => [x.id, x.text.trim()] as const));
  for (const a of abilities) {
    const clause = clauseTextOf(a, byId);
    for (const e of a.emits ?? []) {
      if (e.verb !== "gains-control" && e.verb !== "exchange") continue;
      // No clause to read the duration or the object from: whatever would have been a theft is refused as unworded; other refusals stand.
      const got = classify(d, a, e, clause ?? "");
      const r = clause === undefined && typeof got !== "string" ? "wording" as const : got;
      if (typeof r === "string") { refused.push(r); continue; }
      // The first steal is the card's line; a later LASTING one outranks a temporary first (the page says the strongest).
      if (theft === null || (!theft.lasting && r.lasting)) theft = { kind: "theft", lasting: r.lasting, exchange: r.exchange, what: r.what, ...(r.until !== undefined ? { until: r.until } : {}), ...(r.back !== undefined ? { back: r.back } : {}) };
    }
  }
  return { theft, refused };
}

/** The interaction kinds a card has: theft, then fog, then bounce, then phasing. Empty for most cards. */
export function interactionKinds(d: DeckCard): InteractionKind[] {
  const { theft } = theftRead(d);
  const { fog } = fogRead(d);
  const { bounce } = bounceRead(d);
  const { phasing } = phasingRead(d);
  return [...(theft ? [theft] : []), ...(fog ? [fog] : []), ...(bounce ? [bounce] : []), ...(phasing ? [phasing] : [])];
}

/** The page record's compact form of a theft. */
export function theftWire(t: TheftKind): TheftWire {
  return { what: t.what, ...(t.until !== undefined ? { until: t.until } : {}), ...(t.exchange ? { swap: true as const } : {}), ...(t.back !== undefined ? { back: t.back } : {}) };
}


// ---------------------------------------------------------------------------------------------------------------------------------------------------------------
// FOG (#1886). Read off the ability's OWN clause (`segment`), never the whole card: the emit carries neither the duration nor who is protected, and a card may print another prevention elsewhere.
// CEILING: the shapes below are a CLOSED LIST of printed sentences, not a grammar (owner 2026-11-30: widen, then one ceiling). Still refused, with the census reason `shape`: damage by a SPELL (Hallow, Dromoka's Command),
// a card's own name for itself (Cho-Manno, Sevinne, Istvan), several or X target creatures (Soul Parry, Serene Sunset, Redeem, Feint), and a source restricted by a quality ("creatures with flying", "without trample",
// colours, "except ..."; Scarecrow, Al-abara's Carpet, Tanglesap, Inspire Awe, Luminesce). Also in `shape`, none of them a fog under the rulings: creatures of yours (Kry Shield,
// Pack Leader), "damage this creature would deal" (Goblin Furrier, Indentured Oaf), a chosen name (Gideon's Intervention), an unless-payment (Heroism). Their own reasons: conditional, chosen source, "non-X" sources, a creature of yours, an Aura's host. Upgrade by adding a shape and a fixture.
// A prevention sentence is worded only when it is one of the CLOSED SHAPES below; any other (a condition in front, a chosen source, "non-Spider creatures", a creature of yours) is refused with its reason.

/** WHY A `prevented` CARRIER IS NOT A FOG, for the census. `shape` is a prevention sentence that fits no worded shape (listed by the census so none hides). */
export type NotFog = "partial" | "noncombat" | "replacement" | "conditional" | "self" | "own-shield" | "creatures-only" | "host" | "chosen-source" | "restricted-source" | "points-back" | "disagree" | "no-clause" | "no-sentence" | "wording" | "shape";

const SENTENCES = (clause: string): string[] => clause.split(/(?<=[.!?])\s+/);
const TIME = "(this turn|this combat)";
/** Whom and what it prevents, in the one shape that names no creature: "all combat damage that would be dealt [to you [and creatures you control]] [this turn] [by SRC]". */
const FOG_PLAYER = new RegExp(
  `^(?:(until your next turn), )?prevent all (combat )?damage that would be dealt(?: ${TIME})?(?: to (you|you and (?:creatures|planeswalkers|permanents) you control|players))?(?: ${TIME})?(?: by (creatures your opponents control|creatures target opponent controls|sources your opponents control|sources you don't control|attacking creatures|creatures))?(?: ${TIME})?\\.?$`, "i");
/** One creature (Maze of Ith, Kor Haven, Restrain, Fend Off, Inquisitor's Snare): the damage it would deal, with or without the damage dealt to it. The creature is "target ..." or the "that creature" of an earlier
 *  sentence of the clause; "up to one target creature ... for as long as this Saga remains on the battlefield" (Old Fat Spider Can't See Me) holds. A time may stand after "dealt" (Songstitcher). */
const WHO_CREATURE = "(?:attacking or blocking |attacking |blocked )?creature(?: with [a-z]{1,12})?";
const FOG_CREATURE = new RegExp(
  `^prevent all (combat )?damage (?:that would be dealt(?: ${TIME})? (to and dealt by|by) (that|target|up to one target) (${WHO_CREATURE})|(target|up to one target) (${WHO_CREATURE}) would deal)(?: ${TIME}| for as long as this \\w{1,12} remains on the battlefield)?\\.?$`, "i");
/** One PERMANENT of an opponent's, locked out until your next turn (Kiora, Dovin), or any permanent's damage (Gideon of the Trials). */
const FOG_PERMANENT = /^until your next turn, prevent all damage (?:that would be dealt to and dealt by target permanent an opponent controls|target permanent would deal)\.?$/i;
/** Damage creatures would deal "to players" (Chameleon Blur), or the "other creatures" of a triggered fog (Haze Frog). */
const FOG_WOULD = new RegExp(`^prevent all (combat )?damage that (creatures|other creatures) would deal(?: to (players))?(?: ${TIME})?\\.?$`, "i");
/** Teferi's Protection, The Stasis Coffin: "you gain protection from everything" for as long as the sentence prints. */
const FOG_GRANT = /^(?:(until your next turn), )?(?:your life total can't change and )?you gain protection from everything(?: (until your next turn))?\.?$/i;
/** A trigger in front of the prevention (Selfless Squire, Haze Frog, Leery Fogbeast): worded as when the fog happens. */
const TRIGGER_PREFIX = /^when(?:ever)? (?:this \w{1,12}|~) (enters|becomes blocked|attacks|blocks), /i;
const LABEL_PREFIX = /^[A-Z][^—.]{0,40} — /;

/** A printed cost in plain words: "{1}{W}, {T}" -> "1W, tap". Braces come off (`[^{}]{1,8}` is bounded and cannot overlap itself), {T} reads "tap". */
const plainCost = (cost: string): string => cost.replace(/\{T\}/g, "tap").replace(/\{([^{}]{1,8})\}/g, "$1");

/** HOW OFTEN AN ACTIVATED ABILITY CAN BE USED, from its cost (shared by fog and bounce): a cost that spends the card itself is a one-shot ("once, by sacrificing itself"), a bare {T} is "by tapping it",
 *  a loyalty cost is "its +1 loyalty ability", anything else is quoted in plain words. `selfVerbs` are the costs that use the card up. */
function costHow(cost: string, name: string, selfVerbs: readonly ("sacrifice" | "exile" | "discard")[]): { how: string; often: "once" | "each" } {
  const selfName = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const self = new RegExp(`(?:^|, )(${selfVerbs.join("|")}) (?:this \\w+|~|${selfName})(?:,|$)`, "i").exec(cost);
  if (self) { const v = self[1]!.toLowerCase(); return { how: `, once, by ${v === "sacrifice" ? "sacrificing" : v === "exile" ? "exiling" : "discarding"} itself`, often: "once" }; }
  // The cost in plain words: no braces on a page that does not draw mana symbols ("{1}{W}, {T}" -> "1W, tap"); a bare {T} is "by tapping it", a loyalty cost is "its +1 loyalty ability".
  return { how: cost === "{T}" ? ", each time you activate it by tapping it" : /^[+−-]?\d+$/.test(cost) ? `, each time you activate its ${cost} loyalty ability` : `, each time you activate it (cost: ${plainCost(cost)})`, often: "each" };
}

/** A spell that can be cast again (shared by fog and bounce): buyback (Constant Mists) or flashback (Moment's Peace), the printed cost from the card's own keyword clause. Undefined when the card has none, "wording" when it has one with no cost to quote. */
function printedAgain(d: DeckCard, kind: string | undefined, keywordClauses: string[], word: string): string | undefined | "wording" {
  if (kind !== "on-cast" || !((d.card as { keywords?: string[] }).keywords ?? []).some((k) => k.toLowerCase() === word)) return undefined;
  const kc = keywordClauses.find((x) => x.toLowerCase().startsWith(word));
  // Slices, not a pattern: "Buyback—Sacrifice a land." / "Flashback {2}{G}" (nothing here for a regex to backtrack on).
  const rest = kc === undefined ? "" : kc.slice(word.length).replace(/^[\s—-]{1,3}/, "");
  const b = rest.endsWith(".") ? rest.slice(0, -1) : rest;
  if (b === "") return "wording";
  return b.includes("{") ? plainCost(b) : b.charAt(0).toLowerCase() + b.slice(1);
}

/** The sentence's refusal reason, when it is a prevention that is not a fog. Heuristic and only for the census: a sentence that matched a shape never comes here. */
function whyNot(s: string, a: Ab, name: string): NotFog {
  const p = (a as { prevention?: { amount?: unknown } }).prevention;
  if (p !== undefined && p.amount !== "all") return "partial";
  if (/\bprevent that damage\b|\bdamage would be dealt\b|\bwould be dealt damage\b|\bwould deal combat damage\b/i.test(s) && /^(?:if|when|whenever)\b/i.test(s)) return /\bif\b|\bwhile\b|\bas long as\b/i.test(s) && !/^if (?:noncombat |a |an )?(?:source|creature|spell|damage|that)/i.test(s) ? "conditional" : "replacement";
  if (/\bnoncombat\b/i.test(s)) return "noncombat";
  if (/\bchoice\b/i.test(s)) return "chosen-source";
  if (/^(?:if|as long as|during|whenever|when|at the beginning)\b|\bif\b|\bas long as\b|\bduring your turn\b|\bwhile\b/i.test(s)) return "conditional";
  if (/\b(?:non-?\w+|other than|with power|with no|unblocked|of the color|black and\/or|share a color)\b/i.test(s) && /\bby\b|\bwould deal\b/i.test(s)) return "restricted-source";
  const nm = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  if (new RegExp(`\\b(?:dealt to|dealt by|to and dealt by|would deal)\\s+(?:this (?!turn\\b|combat\\b)\\w+|~|it|him|her|them|${nm})\\b`, "i").test(s)) return "self";
  // The host of an Aura or an Equipment (Muzzle, Temporal Isolation, Magebane Armor) is whatever it is attached to, not a creature of yours.
  if (/\b(?:enchanted|equipped) creature\b/i.test(s)) return "host";
  // "to creatures (this turn)": every creature and no player (Forfend, Blinding Fog, Bubble Matrix) -- a shield for creatures, not yours in particular.
  if (/\bto creatures(?: this turn)?\.?$/i.test(s)) return "creatures-only";
  if (/\bto (?:and dealt by )?(?:target|another|other|those|that|creatures?|attacking|tapped|a creature|the creature|creature tokens)\b|\bdealt to (?:and dealt by )?(?:Dogs|Spirits|Soldiers)|\bcreatures (?:you control|this turn)\b|\bby those creatures\b|\bby the creature\b/i.test(s)) return /\bthose\b|\bthe creature\b|\bthat creature\b/i.test(s) ? "points-back" : "own-shield";
  return "shape";
}

/** The fog an ability is, or the reason it is not. `clause` is the ability's own clause text. */
function classifyFog(d: DeckCard, a: Ab, clause: string, keywordClauses: string[]): FogWire & { lasting: boolean; repeatable: boolean } | NotFog {
  const card = d.card as { name: string; typeLine?: string };
  const name = card.name;
  const ab = a as { prevention?: { damage?: string; amount?: unknown; duration?: string }; grants?: string[]; cost?: string; kind?: string };
  const grant = (ab.grants ?? []).includes("protection") && /protection from everything/i.test(clause);
  const sentences = SENTENCES(clause);
  const sentence = grant ? sentences.find((x) => /protection from everything/i.test(x)) : (sentences.find((x) => /\bprevent all\b/i.test(x)) ?? sentences.find((x) => /\bprevent/i.test(x)));
  if (sentence === undefined) return "no-sentence";
  // A SECOND prevention in the clause, or a sentence that takes some of it back ("instead", "doesn't affect", "unless"), changes what this one says: refused, never worded around.
  if (!grant && sentences.some((x) => x !== sentence && (/\bprevent\b(?! this way)/i.test(x) || /\b(?:instead|doesn't affect|except|unless)\b/i.test(x)))) return "wording";
  // The printed words of the sentence, the card's name as printed in it kept out of the shape: a self-reference is refused below, never worded.
  let text = sentence.trim().replace(LABEL_PREFIX, "");
  const trig = TRIGGER_PREFIX.exec(text);
  if (trig) text = text.replace(TRIGGER_PREFIX, "");
  let note: string | undefined;
  let says: string, when: string | undefined, who: FogWho, scale: FogScale, sym = false;
  if (grant) {
    const m = FOG_GRANT.exec(text);
    if (!m) return "conditional";
    when = (m[1] ?? m[2])?.toLowerCase();
    if (when === undefined) return "wording";
    // CR 702.16j: "All damage that would be dealt to such a permanent or player is prevented." The page says what the protection does here.
    says = "gives you protection from everything"; who = "you"; scale = "everything"; note = ", so all damage to you is prevented";
  } else {
    if (ab.prevention === undefined || ab.prevention.amount !== "all") return "partial";
    const m = FOG_PLAYER.exec(text);
    const c = FOG_CREATURE.exec(text);
    const w = FOG_WOULD.exec(text);
    const pm = FOG_PERMANENT.exec(text);
    let combatSaid: boolean;
    if (pm) {
      when = "until your next turn";
      const mine = /target permanent an opponent controls/i.test(text);
      says = mine ? "prevents all damage that would be dealt to and by target permanent an opponent controls" : "prevents all damage target permanent would deal";
      who = "permanent"; scale = "permanent"; combatSaid = false;
    } else if (w) {
      const [, combat, creatures, to, time] = w as unknown as (string | undefined)[];
      when = time?.toLowerCase();
      if (when === undefined) return "wording";
      combatSaid = combat !== undefined;
      says = `prevents ${combat === undefined ? "all damage" : "all combat damage"} that ${creatures!.toLowerCase()} would deal${to === undefined ? "" : " to players"}`;
      who = to === undefined ? "all" : "players"; scale = combatSaid ? "combat" : "damage";
    } else if (m) {
      const [, until, combat, t1, to, t2, by, t3] = m as unknown as (string | undefined)[];
      const time = (t1 ?? t2 ?? t3)?.toLowerCase();
      if (until !== undefined && time !== undefined) return "wording";
      when = until?.toLowerCase() ?? time;
      if (when === undefined) {
        // A static ability prints no duration: it lasts as long as the permanent does. Anything else with none is not worded.
        if (ab.kind !== "static" || /^(?:instant|sorcery)\b/i.test(card.typeLine ?? "")) return "wording";
        when = "for as long as it is on the battlefield";
      }
      const dmg = combat === undefined ? "all damage" : "all combat damage";
      scale = combat === undefined ? "damage" : "combat";
      combatSaid = combat !== undefined;
      const recipient = to === undefined ? "" : ` to ${to.toLowerCase()}`;
      const source = by === undefined ? "" : ` by ${by.toLowerCase()}`;
      says = `prevents ${dmg} that would be dealt${recipient}${source}`;
      who = to === undefined ? (by === undefined || /^(?:creatures|attacking creatures)$/i.test(by) ? "all" : "opponents") : to.toLowerCase() === "you" ? "you" : to.toLowerCase() === "players" ? "players" : "you+";
      sym = who === "all";
      // The time is said after the words it ends: pull it out of the `says` order the sentence printed it in.
    } else if (c) {
      const [, combat, timeA, shape, which, noun1, which2, noun2, time] = c as unknown as (string | undefined)[];
      let noun = (which2 ?? which)!.toLowerCase() === "that" ? "that" : `${(which2 ?? which)!.toLowerCase()} ${(noun1 ?? noun2)!.toLowerCase()}`;
      if (noun === "that") {
        // "that creature" points back at an earlier sentence of the SAME clause ("Untap target attacking creature."): worded from that antecedent as printed, refused when the clause has none,
        // or when what it names is a creature of yours (Ebony Horse: a trick on your own attacker, not a fog) or carries a phrase this shape cannot hold.
        const before = SENTENCES(clause).slice(0, SENTENCES(clause).indexOf(sentence));
        const ante = before.map((x) => /\b(target (?:attacking or blocking |attacking )?creature(?: [^.,;:]*?)?)\.?$/i.exec(x.trim())).find((x) => x !== null);
        if (ante === undefined || ante === null) return "points-back";
        noun = ante[1]!.toLowerCase();
        if (/\byou control\b/.test(noun)) return "own-shield";
        if (!/^target (?:attacking or blocking |attacking )?creature(?: with [a-z]+)?$/.test(noun)) return "wording";
      }
      const t = (time ?? timeA)?.toLowerCase();
      // The printed noun, not "it": after "up to one target creature", "it" would read as that creature (Old Fat Spider's hold ends with the Saga).
      const hold = /for as long as this (\w+) remains on the battlefield/i.exec(text);
      when = hold ? `for as long as the ${hold[1]} remains on the battlefield` : t;
      if (when === undefined) return "wording";
      combatSaid = combat !== undefined;
      const dmg = combat === undefined ? "all damage" : "all combat damage";
      says = `prevents ${dmg} that would be dealt ${shape?.toLowerCase() === "to and dealt by" ? "to and by" : "by"} ${noun}`;
      who = "creature"; scale = "creature";
    } else return whyNot(text, a, name);
    const dm = ab.prevention.damage;
    // The fact and the printed sentence must agree on combat damage (a model read that disagrees with its own text is refused, never worded).
    if ((dm === "combat") !== combatSaid) return "disagree";
    if (dm === "noncombat") return "noncombat";
  }
  // HOW OFTEN, from the ability's own kind and cost.
  const cost = ab.cost;
  let how: string | undefined, often: "once" | "each" | undefined;
  const kind = ab.kind;
  if (kind === "activated" && cost !== undefined) {
    ({ how, often } = costHow(cost, name, ["sacrifice", "exile"]));
  } else if (kind === "activated") return "wording";
  else if (trig) how = trig[1]!.toLowerCase() === "enters" ? ", when it enters" : `, whenever it ${trig[1]!.toLowerCase()}`;
  // A spell that can be cast again: buyback (Constant Mists) or flashback (Moment's Peace), the printed cost from the card's own keyword clause.
  const again = (word: string) => printedAgain(d, kind, keywordClauses, word);
  const buyback = again("buyback"), flashback = again("flashback");
  if (buyback === "wording" || flashback === "wording") return "wording";
  const repeatable = often === "each" || buyback !== undefined || flashback !== undefined;
  const lasting = when !== "this turn" && when !== "this combat";
  return { says, ...(when !== undefined ? { when } : {}), ...(sym ? { sym: true as const } : {}), ...(note !== undefined ? { note } : {}), ...(how !== undefined ? { how } : {}), ...(buyback !== undefined ? { buyback } : {}), ...(flashback !== undefined ? { flashback } : {}), who, scale, ...(often !== undefined ? { often } : {}), lasting, repeatable };
}

/** EVERY REASON A CARD'S PREVENTION CARRIERS WERE REFUSED, and the fog they were not. A carrier is an ability with a `prevented` emit, or one that grants protection and says "protection from everything" (Teferi's Protection
 *  derives no `prevented` emit at all). The first fog is the card's line; a later one-sided fog outranks a symmetric first (the page says the stronger). */
export function fogRead(d: DeckCard): { fog: FogKind | null; refused: NotFog[] } {
  const refused: NotFog[] = [];
  let fog: FogKind | null = null;
  let replaced = false;
  const abilities = d.tags?.abilities ?? [];
  const carries = (a: Ab) => (a.emits ?? []).some((e) => e.verb === "prevented") || ((a as { grants?: string[] }).grants ?? []).includes("protection");
  if (!abilities.some(carries)) return { fog, refused };
  const c = d.card as { oracleText?: string; keywords?: string[]; typeLine?: string };
  const segs = segment(c.oracleText ?? "", c.keywords ?? [], c.typeLine ?? "");
  const byId = new Map(segs.map((x) => [x.id, x.text.trim()] as const));
  const keywordClauses = segs.filter((x) => (x as { kind?: string }).kind === "keyword").map((x) => x.text.trim());
  for (const a of abilities) {
    if (!carries(a)) continue;
    const clause = clauseTextOf(a, byId);
    if (clause === undefined) { refused.push("no-clause"); continue; }
    // A protection grant that is not "protection from everything" is no carrier (Teferi's Protection is the shape; a Knight's "protection from red" is not).
    if (!(a.emits ?? []).some((e) => e.verb === "prevented") && !/protection from everything/i.test(clause)) continue;
    // Another prevention on the card that replaces this one ("Ferocious — ... instead prevent ...", Winds of Qal Sisma) makes the plain sentence half the card: the card is refused whole.
    if (/\binstead\b/i.test(clause)) { replaced = true; refused.push("wording"); continue; }
    const r = classifyFog(d, a, clause, keywordClauses);
    if (typeof r === "string") { refused.push(r); continue; }
    const rank = (x: { who: FogWho }) => (x.who === "all" ? 0 : 1);
    if (fog === null || rank(r) > rank(fog)) fog = { kind: "fog", ...r };
  }
  return { fog: replaced ? null : fog, refused };
}

/** The page record's compact form of a fog. */
export function fogWire(f: FogKind): FogWire {
  return { says: f.says, ...(f.when !== undefined ? { when: f.when } : {}), ...(f.sym === true ? { sym: true as const } : {}), ...(f.note !== undefined ? { note: f.note } : {}), ...(f.how !== undefined ? { how: f.how } : {}), ...(f.buyback !== undefined ? { buyback: f.buyback } : {}), ...(f.flashback !== undefined ? { flashback: f.flashback } : {}), who: f.who, scale: f.scale, ...(f.often !== undefined ? { often: f.often } : {}) };
}


// ---------------------------------------------------------------------------------------------------------------------------------------------------------------
// BOUNCE (#1888). The ability is found by the engine's own read (`effect.kind: "bounce"` with a `leaves` emit from the battlefield); the WORDS are the printed sentence's, taken from the ability's own clause.
// A card is bounce only when NOTHING ELSE on it is removal: the same removal rules the deck report runs (`removal.*`, `boardWipe.text`) are asked of the card with its bounce abilities taken out, so "destroy or bounce"
// (Silumgar's Command) and "bounce and damage" (Jeskai Revelation) are decided by the report's own definition, and nothing here is a second one. Every refusal carries a census reason.

/** WHY A BOUNCE CARRIER IS NOT A BOUNCE, for the census. */
export type NotBounce = "tuck" | "own" | "self" | "spell" | "other-removal" | "conditional" | "chooser" | "points-back" | "graveyard" | "instead" | "granted" | "static" | "kind" | "no-clause" | "no-sentence" | "head" | "tail" | "second-return" | "wording";

/** The rules that make a card removal in the deck report (rules.json): the card is a bounce only when none of them holds for what is left of it. */
const REMOVAL_RULES: ReadonlySet<string> = new Set(["removal.land", "removal.targeted", "removal.neutralise", "boardWipe.text"]);
/** Where the card is returned to, as printed: "its owner's hand", "their owner's hand" (Aetherize), "their owners' hands" (Evacuation). */
const BOUNCE_DEST = / to ((?:its|their) owner(?:'s|s') hands?)(?=[ ,.;:]|$)/i;
/** The trigger in front of a bounce, up to its comma (bounded, so a run of spaces cannot make it backtrack). */
const BOUNCE_TRIGGER = /^((?:when|whenever|at the beginning of)\b[^,]{1,160}), /i;
/** A phrase that points back at something the sentence does not carry. "on it" is the creature's own counter ("without a +1/+1 counter on it"). */
const BOUNCE_DANGLING = /\b(?:that|those|them|it|its|their|they|chosen|this|these|enchanted|equipped|attached|crewed)\b/i;
const TRIGGER_DANGLING = /\b(?:that|those|them|it|its|their|they|this way|you do|chosen)\b/i;
const OWN_WORDS = /\byou (?:control|own)\b/i;
const THEIR_WORDS = /\byou don't (?:control|own)\b|\b(?:your )?opponents? (?:controls?|owns?)\b|\btarget player controls\b/i;
const TRIGGER_SELF = /\bthis (?:creature|permanent|artifact|enchantment|land|planeswalker|vehicle|equipment|aura|saga|siege|class|battle|spell|token)\b/gi;
/** A word that makes "target" part of a count ("up to one target creature", "one or two target ...", "another target ..."), so no article goes in. */
const COUNT_BEFORE_TARGET: ReadonlySet<string> = new Set(["x", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "other", "another", "of"]);
const COUNT_WORDS = /^(?:up to (?:two|three|four|five|six|seven|eight|nine|ten)|two|three|four|five|six|seven|eight|nine|ten|one or two|any number)\b/i;
const article = (next: string): string => (/^[aeiou]/i.test(next) && !/^(?:uni|use|usu|one|eur)/i.test(next) ? "an" : "a");
/** "target nonland permanent you don't control" -> "a nonland permanent you don't control"; "up to two target creatures" -> "up to two creatures"; "target player controls" stays as printed. Words, not a pattern.
 *  A "target" anywhere else ("blocked by target creature") is not turned into an article, which would lose that one chosen creature: undefined, and the caller refuses. */
function plainObject(raw: string): string | undefined {
  const words = raw.split(" "), out: string[] = [];
  for (let i = 0; i < words.length; i++) {
    const w = words[i]!;
    if (w.toLowerCase() !== "target") { out.push(w); continue; }
    const prev = out[out.length - 1]?.toLowerCase(), next = (words[i + 1] ?? "").toLowerCase();
    if (next === "player" || next === "opponent") { out.push(w); continue; }
    if (prev !== undefined && COUNT_BEFORE_TARGET.has(prev)) continue;
    if (prev !== undefined && prev !== "and" && prev !== "or" && prev !== "and/or") return undefined;
    out.push(article(next));
  }
  return out.join(" ");
}
/** A trigger phrase as the page says it: "When this creature enters" -> "when it enters". Only its first word is lowered, a printed name stays. */
const triggerPhrase = (t: string): string => (t.charAt(0).toLowerCase() + t.slice(1)).replace(TRIGGER_SELF, "it");

type Seg = { id: number; kind?: string; text: string; parentId?: number };

/** WHY AN ABILITY'S OPENING CANNOT BE WORDED (shared by bounce and phasing). */
type NotOpening = "head" | "points-back" | "conditional" | "wording";
type SpeedCard = { typeLine?: string; oracleText?: string; keywords?: string[] };
/** SPEED (#1891), read only by the order, POSITIVE KNOWLEDGE ONLY: `fast` is set when the page can show the ability is usable at instant speed, and an ability nobody can show is slow. A spell: an Instant face (the face the clause is
 *  printed on) or Flash (CR 117.1a). An activated ability: any time its controller has priority (CR 117.1b), but a loyalty ability (CR 606.3: main phase, empty stack) only where the card says "any time you could cast an instant"
 *  (Teferi, Master of Time). A triggered ability follows its event: "When you cast this spell" is the spell's own speed; an entering permanent is as fast as the card can be put onto the battlefield (Flash, a printed
 *  "{4}: Put this card from your hand onto the battlefield" activation, Ninjutsu: CR 702.49a, an activated ability); a "whenever" is fast only for an event of combat or of casting (INSTANT_EVENT), a mutate (the spell's speed) and a turning face up (CR 116.2b). Everything else is slow:
 *  a step ("at the beginning of ...", and a phasing in: the untap step gives no priority, CR 502.4), a level (CR 716.2a, sorcery speed), an unlock (CR 709.5e, a sorcery-speed special action), an exploit (it happens on the entering, CR 702.110a),
 *  and any trigger this list does not name. */
function spellFast(card: SpeedCard, clause: string): boolean {
  if ((card.keywords ?? []).some((k) => k.toLowerCase() === "flash")) return true;
  const types = (card.typeLine ?? "").split(" // ");
  const faces = (card.oracleText ?? "").split("\n//\n");
  const probe = clause.slice(0, 40);
  const at = faces.length === types.length ? faces.findIndex((f) => f.includes(probe)) : -1;
  return (at >= 0 ? [types[at]!] : types).some((t) => /\bInstant\b/.test(t.split("—")[0]!));
}
/** The events a "whenever" can wait on at any time a player has priority: combat steps give priority, and a spell is cast with it. */
const INSTANT_EVENT = /\b(?:blocks|becomes blocked|attacks|is dealt (?:combat )?damage|casts? (?:a|an|another|one or more|your|their)\b)/i;
/** Can the card put ITSELF onto the battlefield at instant speed: Ninjutsu, or a printed "{cost}: Put this card from your hand onto the battlefield" activation (Talon Gates of Madara). */
function entersAtInstantSpeed(card: SpeedCard): boolean {
  if ((card.keywords ?? []).some((k) => k.toLowerCase() === "flash" || /ninjutsu/i.test(k))) return true;
  return (card.oracleText ?? "").split("\n").some((line) => { const i = line.indexOf(": "); return i > 0 && line.slice(i + 2).startsWith("Put this card from your hand onto the battlefield"); });
}
function triggerFast(trigger: string, card: SpeedCard, clause: string): boolean {
  return trigger.split(/ and (?=when\b|whenever\b|at the beginning\b)/i).some((part) => {
    if (/^at the beginning of\b/i.test(part) || /\bphases in\b/i.test(part)) return false;
    if (/^when you cast (?:this spell|it)$/i.test(part.trim())) return spellFast(card, clause);
    // "Whenever this creature mutates" happens as the mutating creature spell resolves (CR 702.140d): the card's own casting speed. "When this creature is turned face up": a special action any time its controller has priority (CR 116.2b).
    if (/\bmutates\b/i.test(part)) return spellFast(card, clause);
    if (/\bis turned face up$/i.test(part.trim())) return true;
    if (/\benters\b/i.test(part) && !/^whenever\b/i.test(part)) return entersAtInstantSpeed(card);
    return INSTANT_EVENT.test(part);
  });
}

/** THE OPENING OF ONE ABILITY'S SENTENCE (shared by bounce and phasing): the trigger (from the sentence or a modal parent), a condition between the trigger and the effect, or the cost; how often, and how fast.
 *  The text is what is left after it. A reason when it cannot be worded truthfully. */
function opening(d: DeckCard, a: Ab, sentence: string, clause: string, segs: Seg[]): { text: string; how?: string; often?: "once" | "each"; fast: boolean } | NotOpening {
  const card = d.card as { name: string } & SpeedCard;
  const ab = a as { kind?: string; cost?: string };
  let text = sentence.trim().replace(LABEL_PREFIX, "");
  // THE TRIGGER, from the sentence itself or (a mode of "When ..., choose one —") from the modal parent.
  const trig = BOUNCE_TRIGGER.exec(text)?.[1];
  if (trig !== undefined) text = text.slice(trig.length + 2);
  let how: string | undefined, often: "once" | "each" | undefined, fast = false;
  const me = segs.find((x) => x.id === (a as { clause?: number }).clause);
  const parent = me?.parentId === undefined ? undefined : segs.find((x) => x.id === me.parentId);
  if (ab.kind === "triggered") {
    if (trig === undefined && parent !== undefined) {
      const pm = /^((?:when|whenever|at the beginning of)\b[^,]{1,160}), choose (?:up to )?(?:one|two|three|four|five)(?: or (?:more|both))?(?: —|\.|$)/i.exec(parent.text);
      if (pm === null) return "head";
      if (TRIGGER_DANGLING.test(pm[1]!.replace(TRIGGER_SELF, ""))) return "points-back";
      how = `, as one of the modes you can choose ${triggerPhrase(pm[1]!)}`;
      often = /\bwhenever\b|^at the beginning of\b/i.test(pm[1]!) ? "each" : undefined;
      fast = triggerFast(pm[1]!, card, clause);
    } else if (trig === undefined) return /^(?:if|then)\b/i.test(text) ? "conditional" : "head";
    else {
      if (TRIGGER_DANGLING.test(trig.replace(TRIGGER_SELF, ""))) return "points-back";
      how = `, ${triggerPhrase(trig)}`;
      // A CONDITION BETWEEN THE TRIGGER AND THE RETURN ("When this creature enters, if it was kicked, return ...") is carried as printed, bound to the trigger it follows. It may say "it" only when the trigger is the card's
      // own entering ("it" is then the card); anything else it points at, and any mana symbol (a page draws none), refuses the card.
      const cm = /^if ([^,{}]{1,100}), /i.exec(text);
      if (cm !== null) {
        const own = new RegExp(`^when (?:this \\w{1,12}|${card.name.split(",")[0]!.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}) enters$`, "i").test(trig);
        if (/\b(?:that|those|them|its|their|they|this way|you do|chosen)\b/i.test(cm[1]!) || (!own && /\bit\b/i.test(cm[1]!))) return "conditional";
        how += `, if ${cm[1]!}`;
        text = text.slice(cm[0].length);
      }
      often = /\bwhenever\b|^at the beginning of\b/i.test(trig) ? "each" : undefined;
      fast = triggerFast(trig, card, clause);
    }
  } else if (trig !== undefined) return "head";
  else if (ab.kind === "activated") {
    if (ab.cost === undefined) return "wording";
    ({ how, often } = costHow(ab.cost, card.name, ["sacrifice", "exile", "discard"]));
    fast = /^[+−-]?\d+$/.test(ab.cost) ? /\bloyalty abilities of [^.]{1,60}any time you could cast an instant\b/i.test(card.oracleText ?? "") : true;
  } else {
    if (parent !== undefined) how = ", as one of its modes";
    fast = spellFast(card, clause);
  }
  return { text, ...(how !== undefined ? { how } : {}), ...(often !== undefined ? { often } : {}), fast };
}

/** One bounce ability's words, or the reason it is not worded. `e` is its `leaves` emit from the battlefield. */
function classifyBounce(d: DeckCard, a: Ab, e: GameEvent, clause: string, segs: Seg[], keywordClauses: string[]): BounceWire & { repeatable: boolean } | NotBounce {
  const card = d.card as { name: string; keywords?: string[]; oracleText?: string };
  const ab = a as { kind?: string; cost?: string; gate?: unknown; clause?: number };
  const sentences = SENTENCES(clause.replace(/’/g, "'"));
  const dests = sentences.filter((x) => BOUNCE_DEST.test(x) && /\breturns?\b/i.test(x));
  if (dests.length === 0) return "no-sentence";
  if (dests.length > 1) return "second-return";
  const sentence = dests[0]!;
  // Another sentence of the clause takes the return back or swaps it ("... put it on top of its owner's library instead"): the plain sentence is half the card.
  if (sentences.some((x) => /\binstead\b/i.test(x))) return "instead";
  // A restriction on WHEN the ability can be used ("Activate only if you control four or more snow permanents", "Activate only as a sorcery") is a condition the plain sentence would drop: refused, as a trigger's "if" is carried or refused.
  if (sentences.some((x) => /^Activate only\b/.test(x.trim()))) return "conditional";
  // An ability the card GRANTS (Banishing Knack: target creature gains "{T}: Return ..."): the card does not do the return itself.
  // The segmenter lifts a granted ability into a clause of its own, quotes off, so the card's printed text is asked: is the sentence inside a pair of quotes there?
  const printedSentence = sentence.trim();
  if (((d.card as { oracleText?: string }).oracleText ?? "").replace(/’/g, "'").split('"').some((part, i) => i % 2 === 1 && part.includes(printedSentence))) return "granted";
  if (ab.gate !== undefined) return "conditional";
  if (ab.kind === "static") return "static";
  if (ab.kind !== "on-cast" && ab.kind !== "activated" && ab.kind !== "triggered") return "kind";
  const op = opening(d, a, sentence, clause, segs);
  if (typeof op === "string") return op;
  let text = op.text;
  const { how, often, fast } = op;
  let may = false;
  if (/^you may /i.test(text)) { may = true; text = text.slice(8); }
  if (!/^return /i.test(text)) return /\breturns\b/i.test(text) ? "chooser" : /\b(?:if|unless|pay|whenever|when)\b/i.test(text) ? "conditional" : "head";
  text = text.slice(7);
  const dm = BOUNCE_DEST.exec(" " + text)!;
  const at = dm.index - 1;
  if (at < 1) return "head";
  const raw = text.slice(0, at);
  const dest = dm[1]!.toLowerCase();
  let tail = text.slice(at + dm[0].length);
  if (tail.endsWith(".")) tail = tail.slice(0, -1);
  let unless: string | undefined;
  if (tail === "") { /* the whole sentence */ }
  else if (/^ unless [^.;]{1,80}$/i.test(tail)) {
    unless = plainCost(tail.slice(8).trim());
    if (BOUNCE_DANGLING.test(unless.replace(/\b(?:its|their) controller\b/gi, ""))) return "points-back";
  }
  else if (/^, then /i.test(tail)) { /* a further effect, not a condition on the return */ }
  else return /^ (?:if|as long)\b/i.test(tail) ? "conditional" : "tail";
  // THE OBJECT, as printed. Anything it points back at, or that is not on the battlefield, is refused.
  if (/\bX\b|[[\]]/.test(raw)) return "wording";
  if (raw.includes(card.name)) return "self";
  if (/\bcards?\b|graveyard/i.test(raw)) return "graveyard";
  if (BOUNCE_DANGLING.test(raw.replace(/\bon it\b/gi, ""))) return "points-back";
  const mine = OWN_WORDS.test(raw), theirs = THEIR_WORDS.test(raw);
  if (mine && !theirs) return "own";
  const what = plainObject(raw);
  if (what === undefined) return "wording";
  const who: BounceWho = mine ? "both" : theirs ? "theirs" : "anyone";
  const scale: BounceScale = /\b(?:all|each|every)\b/i.test(raw) ? "all" : COUNT_WORDS.test(raw) || / and target /i.test(raw) || / and\/or /i.test(raw) ? "several" : "one";
  let over: string | undefined, overCost: string | undefined;
  if (ab.kind === "on-cast" && (card.keywords ?? []).some((k) => k.toLowerCase() === "overload")) {
    if (!/^target /i.test(raw)) return "wording";
    const rest = plainObject(raw.slice(7));
    if (rest === undefined) return "wording";
    over = `each ${rest}`;
    // The overload cost, as printed on its keyword line ("Overload {6}{U}"): without it the page cannot say what the bigger cast costs.
    const line = /^Overload ((?:\{[^{}]{1,8}\}){1,12})/m.exec(card.oracleText ?? "");
    if (line === null) return "wording";
    overCost = plainCost(line[1]!);
  }
  const buyback = printedAgain(d, ab.kind, keywordClauses, "buyback"), flashback = printedAgain(d, ab.kind, keywordClauses, "flashback");
  if (buyback === "wording" || flashback === "wording") return "wording";
  const repeatable = often === "each" || buyback !== undefined || flashback !== undefined;
  return { what, dest, ...(may ? { may: true as const } : {}), ...(unless !== undefined ? { unless } : {}), ...(over !== undefined ? { over, overCost: overCost! } : {}), ...(how !== undefined ? { how } : {}), ...(buyback !== undefined ? { buyback } : {}), ...(flashback !== undefined ? { flashback } : {}), who, scale, ...(often !== undefined ? { often } : {}), ...(fast ? { fast: true as const } : {}), repeatable };
}

// CEILING: the bounce wording is a grammar ("<trigger or cost> return <object> to <owner's hand>") that REFUSES what it cannot word truthfully, so real bounces are left without a sentence (owner 2026-12-01). Families: X-cost objects, "wording"
// (Distorting Wake, Repeal, Aether Tide, Displacement Wave, Stolen by the Fae); an object that points back at a chosen type or a same name, "points-back" (Raise the Palisade, Echoing Truth, Hammerhead Tyrant, Mists of Lorien); Saga chapters and
// "for each opponent" loyalty abilities, "head" (The Theorist, Jace Beleren, Vronos); an ability the segmenter reads as static, "static" (Aethersquall Ancient, Crystal Shard); a destination "to their hand" that BOUNCE_DEST does not match
// (Hurkyl's Recall). Measured recall: labels 9/10 (Raise the Palisade); 7 real bounces missed in a seeded sample of 40 of the 623 undetected to-hand carriers (draws on earlier code: 6/40 and 2/40), so about 78-90%. Upgrade by adding a shape and a fixture.
/** EVERY REASON A CARD'S BOUNCE ABILITIES WERE REFUSED, and the bounce they were not. The first worded bounce is the card's line; a later repeatable one outranks a one-shot first (the page says the stronger). */
export function bounceRead(d: DeckCard): { bounce: BounceKind | null; refused: NotBounce[] } {
  const refused: NotBounce[] = [];
  const abilities = d.tags?.abilities ?? [];
  const isBounce = (a: Ab) => (a as { effect?: { kind?: string } }).effect?.kind === "bounce";
  const fromBattlefield = (a: Ab) => (a.emits ?? []).find((e) => e.verb === "leaves" && e.subject.fromZone === "battlefield");
  const carriers = abilities.filter((a) => isBounce(a));
  if (carriers.length === 0) return { bounce: null, refused };
  // A bounce of a spell alone (Remand, Hullbreaker's first mode) is stack interaction, not removal of a permanent.
  for (const a of carriers) if (fromBattlefield(a) === undefined && (a.emits ?? []).some((e) => e.verb === "leaves" && e.subject.fromZone === "stack")) refused.push("spell");
  const aimed = carriers.filter((a) => {
    const e = fromBattlefield(a);
    if (e === undefined) return false;
    if (e.subject.self === true) { refused.push("self"); return false; }
    if (e.subject.control === "you") { refused.push("own"); return false; }
    return true;
  });
  if (aimed.length === 0) return { bounce: null, refused };
  // A tuck is removal that is not a bounce (Chaos Warp's "shuffle" reads as removal on its own and needs no carrier).
  if (aimed.some((a) => (fromBattlefield(a) as { tuck?: boolean }).tuck === true)) { refused.push("tuck"); return { bounce: null, refused }; }
  // THE CARD'S OTHER REMOVAL, by the report's own rules, on the card with every bounce ability taken out.
  // A sacrifice the report's rules do not count as removal (every player sacrifices: Omen of Fire) is still a sacrifice: the card's removal is not only the return.
  const edict = abilities.some((a) => !isBounce(a) && ((a as { effect?: { kind?: string } }).effect?.kind === "forced-sacrifice" || (a.emits ?? []).some((e) => e.subject.self !== true && ((e.subject as { edict?: boolean; edictAll?: boolean }).edictAll === true || (e.subject as { edict?: boolean }).edict === true))));
  if (edict) { refused.push("other-removal"); return { bounce: null, refused }; }
  const rest = { ...d, tags: { ...d.tags!, abilities: abilities.filter((a) => !isBounce(a)) } } as DeckCard;
  for (const id of detectBuildRules([rest]).keys()) if (REMOVAL_RULES.has(id)) { refused.push("other-removal"); return { bounce: null, refused }; }
  const c = d.card as { oracleText?: string; keywords?: string[]; typeLine?: string };
  const segs = segment(c.oracleText ?? "", c.keywords ?? [], c.typeLine ?? "") as Seg[];
  const byId = new Map(segs.map((x) => [x.id, x.text.trim()] as const));
  const keywordClauses = segs.filter((x) => x.kind === "keyword").map((x) => x.text.trim());
  let bounce: BounceKind | null = null;
  for (const a of aimed) {
    const clause = clauseTextOf(a, byId);
    if (clause === undefined) { refused.push("no-clause"); continue; }
    const r = classifyBounce(d, a, fromBattlefield(a)!, clause, segs, keywordClauses);
    if (typeof r === "string") { refused.push(r); continue; }
    if (bounce === null || (!bounce.repeatable && r.repeatable)) bounce = { kind: "bounce", ...r };
  }
  return { bounce, refused };
}

/** The page record's compact form of a bounce. */
export function bounceWire(b: BounceKind): BounceWire {
  return { what: b.what, dest: b.dest, ...(b.may === true ? { may: true as const } : {}), ...(b.unless !== undefined ? { unless: b.unless } : {}), ...(b.over !== undefined ? { over: b.over, ...(b.overCost !== undefined ? { overCost: b.overCost } : {}) } : {}), ...(b.how !== undefined ? { how: b.how } : {}), ...(b.buyback !== undefined ? { buyback: b.buyback } : {}), ...(b.flashback !== undefined ? { flashback: b.flashback } : {}), who: b.who, scale: b.scale, ...(b.often !== undefined ? { often: b.often } : {}), ...(b.fast === true ? { fast: true as const } : {}) };
}


// ---------------------------------------------------------------------------------------------------------------------------------------------------------------
// PHASING (#1891, owner 2026-12-01). Start from the derived `phases-out` emits (the grammar census's CARRIER_VERBS); the WORDS are the printed sentence's, taken from the ability's own clause, and the duration is the
// printed one: the sentence's own "until ..." or the reminder text that follows it (never a rule the card does not print). A card is phasing only when it phases out something that is not only yours (phasing out your
// own permanents is protection, owner 2026-11-12) and NOTHING ELSE on it is removal: the partition bounce uses (`detectBuildRules` on the card with its phasing abilities taken out, plus the edict check).
// Every refusal carries a census reason.
// CEILING: refused real phasing (owner 2026-12-01: one ceiling, 875 -> 876; recall 15 of 22, about 68%, Oubliette being a derive miss, #1894): six cards that phase out an opponent's permanents and that this reader cannot word truthfully
// because the object points back at an earlier choice or a ban on phasing in carries the duration -- Disciple of Caelus Nin, Equipoise, Spectral Adversary, Teferi's Realm ("points-back"), The City on the Edge of Forever and The Pandorica ("lock").
// Not refused for shape: Time and Tide (a reset that phases in as much as out), Divine Smite, Unite the Coalition, Teferi, Timeless Voyager and The Phasing of Zhalfir (removal as well, by the report's own rules), Ferris Wheel (an Attraction).

/** WHY A PHASE-OUT CARRIER IS NOT PHASING, for the census. */
export type NotPhasing = "self" | "own" | "attraction" | "other-removal" | "conditional" | "lock" | "instead" | "points-back" | "second-phase" | "phase-in" | "granted" | "static" | "kind"
  | "no-clause" | "no-sentence" | "head" | "tail" | "wording";

const PHASE_OUT = /\bphases? out\b/i;
/** A sentence about phasing IN or about a ban on it (not "phased out this way", which is a count). */
const LOCKISH = /\bphases? in\b|\bphased in\b|\b(?:can't|cannot|doesn't|don't)\b[^.]{0,40}\bphase\b/i;
/** "If this spell was kicked, each creature target player controls phases out instead." (Galadriel's Dismissal). */
const KICKED_INSTEAD = /^If this spell was kicked, ([^,.]{1,100}?) phases? out instead\.?$/;
/** The printed duration of a phase-out, from the reminder text that follows the sentence: "... as though they don't exist until its controller's next turn." / "It phases in before its controller untaps during their next untap step." */
const REMINDER_UNTIL = /as though (?:they|it) (?:don't|doesn't) exist (until [^.()]{1,60})\./i;
/** "It phases in before its controller untaps during their next untap step." -> "until its controller's next untap step". Words, not a pattern: a class that contains a space, then a space, can backtrack on a run of them. */
function phasesInBefore(rem: string): string | undefined {
  const at = rem.search(/\bphases? in before\b/i);
  if (at < 0) return undefined;
  const from = rem.indexOf("before", at), end = rem.indexOf(".", from);
  const words = rem.slice(from, end < 0 ? undefined : end).split(" ");
  const u = words.findIndex((w) => w === "untaps" || w === "untap");
  const ok = u >= 2 && u <= 8 && words.length === u + 6 && words[u + 1] === "during" && ["their", "your", "its"].includes(words[u + 2]!) && words[u + 3] === "next" && words[u + 4] === "untap" && words[u + 5] === "step";
  if (!ok) return undefined;
  // "before its controller untaps during their next untap step" -> "until its controller's next untap step"; "before you untap during your next untap step" -> "until your next untap step".
  const who = words.slice(1, u).join(" ");
  return `until ${who === "you" ? "your" : `${who}'s`} next untap step`;
}
const HOST_WORDS = /^(?:enchanted|equipped) \w{1,20}$/i;

/** Where the sentence ends and its reminder begins: the first parenthesised text after the sentence, on the same printed line. Slices, no pattern over the pad. */
function reminderAfter(oracle: string, sentence: string): string | undefined {
  const at = oracle.indexOf(sentence);
  if (at < 0) return undefined;
  const from = at + sentence.length;
  const eol = oracle.indexOf("\n", from);
  const line = oracle.slice(from, eol < 0 ? oracle.length : eol);
  const open = line.indexOf("(");
  const close = open < 0 ? -1 : line.indexOf(")", open);
  return open < 0 || close < 0 ? undefined : line.slice(open + 1, close);
}

/** One phasing ability's words, or the reason it is not worded. */
function classifyPhasing(d: DeckCard, a: Ab, clause: string, segs: Seg[]): PhasingWire & { repeatable: boolean } | NotPhasing {
  const card = d.card as { name: string; keywords?: string[]; oracleText?: string; manaCost?: string };
  const ab = a as { kind?: string; gate?: unknown };
  const name = card.name;
  const oracle = (card.oracleText ?? "").replace(/’/g, "'");
  // The clause without its reminder text: the sentences are the card's rules, not an explanation of them.
  const sentences = SENTENCES(clause.replace(/’/g, "'").replace(/\([^()]{0,600}\)/g, " ").trim()).filter((x) => x.trim() !== "");
  const outs = sentences.filter((x) => PHASE_OUT.test(x) && !/\bcan't phase out\b/i.test(x));
  if (outs.length === 0) return "no-sentence";
  let kicked: RegExpExecArray | null = null;
  if (outs.length === 2) kicked = KICKED_INSTEAD.exec(outs[1]!.trim());
  if (outs.length > 2 || (outs.length === 2 && kicked === null)) return "second-phase";
  const sentence = outs[0]!;
  // WHOSE, from the printed subject of the sentence (the trigger and a leading condition off, then everything in front of "phases out"). Self and own are decided first: they are what the owner's rulings exclude.
  let pre = sentence.trim().replace(LABEL_PREFIX, "");
  const trig = BOUNCE_TRIGGER.exec(pre)?.[1];
  if (trig !== undefined) pre = pre.slice(trig.length + 2);
  const cond = /^if [^,{}]{1,100}, /i.exec(pre);
  if (cond !== null) pre = pre.slice(cond[0].length);
  let may = false;
  if (/^you may /i.test(pre)) { may = true; pre = pre.slice(8); }
  const m = PHASE_OUT.exec(pre);
  if (m === null) return "head";
  let subject = pre.slice(0, m.index).trim();
  let tail = pre.slice(m.index + m[0].length).trim();
  if (tail.endsWith(".")) tail = tail.slice(0, -1).trim();
  if (subject === "") return "head";
  const before = sentences.slice(0, sentences.indexOf(sentence));
  // "Untap all creatures, then those creatures phase out" (Out of Time): the object is the one the sentence just printed.
  const untapThen = /^untap ((?:all|each) [a-z ]{1,40}), then those [a-z ]{1,40}$/i.exec(subject);
  if (untapThen !== null) subject = untapThen[1]!;
  // "It phases out" after "Put a +1/+1 counter on target creature." (Slip Out the Back): the target the same clause printed, when it printed exactly one.
  if (/^it$/i.test(subject)) {
    const targets = before.map((x) => /\b(target [a-z']{1,20}(?: [a-z']{1,20}){0,3}?(?: (?:you don't control|an opponent controls))?)\.?$/i.exec(x.trim())).filter((x) => x !== null);
    if (targets.length === 1 && !OWN_WORDS.test(targets[0]![1]!)) subject = targets[0]![1]!;
  }
  // "they control" after "Choose target opponent." (Teferi's Reproach): the player the card chose, as printed there.
  const chose = /^Choose target (opponent|player)\.?$/i.exec((sentences[0] ?? "").trim());
  if (chose !== null) subject = subject.replace(/\b(?:they|that player) controls?\b/i, `target ${chose[1]!.toLowerCase()} controls`);
  // "this creature and that creature" (Dream Fighter): itself and the creature it blocks or is blocked by, said from the trigger printed in front.
  let themselves = false;
  if (/^this \w{1,20} and that \w{1,20}$/i.test(subject) && trig !== undefined && /blocks or becomes blocked by a creature$/i.test(trig)) { themselves = true; subject = "the creature it blocks or is blocked by"; }
  if (subject.includes(name) || subject === name.split(",")[0] || /^(?:this \w{1,20}|~|he|she)$/i.test(subject)) return "self";
  if (/^equipped \w{1,20}$/i.test(subject)) return "own";
  const host = HOST_WORDS.test(subject);
  const mine = OWN_WORDS.test(subject), theirs = THEIR_WORDS.test(subject);
  if (mine && !theirs) return "own";
  // A pronoun or "that/chosen" the sentence does not carry: yours when the earlier sentences or the trigger say "you control" and name no opponent, otherwise refused as pointing back.
  const probe = (themselves ? "" : subject).replace(/\bX\b/g, "").replace(HOST_WORDS, "");
  if (BOUNCE_DANGLING.test(probe)) return before.some((x) => OWN_WORDS.test(x)) && !before.some((x) => THEIR_WORDS.test(x)) || (trig !== undefined && OWN_WORDS.test(trig) && !THEIR_WORDS.test(trig)) ? "own" : "points-back";
  const xOk = /\bX\b/.test(subject) && /\{X\}/.test(card.manaCost ?? "");
  if (/[[\]]/.test(subject) || (/\bX\b/.test(subject) && !xOk) || /\bcards?\b|graveyard/i.test(subject)) return "wording";
  // A phase-out that is mostly a phase-in (Time and Tide: "all phased-out creatures phase in and all creatures with phasing phase out") is a reset, not an aimed phase-out.
  if (/\bphase in\b|\bphased-out\b/i.test(subject)) return "phase-in";
  let what: string | undefined;
  if (themselves) what = "itself and the creature it blocks or is blocked by";
  else if (host) what = `the ${subject.toLowerCase()}`;
  else what = plainObject(subject.charAt(0).toLowerCase() + subject.slice(1));
  if (what === undefined) return "wording";
  const who: PhasingWho = host ? "host" : mine ? "both" : theirs ? "theirs" : "anyone";
  const scale: PhasingScale = /\b(?:all|each)\b/i.test(subject) ? "all" : COUNT_WORDS.test(subject) || (/^up to /i.test(subject) && !/^up to one\b/i.test(subject)) || / and target /i.test(subject) ? "several" : "one";
  // THE REST OF THE CLAUSE: a restriction on when it can be used, a card that takes the phase-out back or adds a removal, a ban on phasing back in. Refused, or carried when it is one printed shape.
  if (sentences.some((x) => /^Activate only\b/.test(x.trim()))) return "conditional";
  const others = sentences.filter((x) => x !== sentence && x !== outs[1]);
  const inst = others.find((x) => /\binstead\b/i.test(x));
  if (inst !== undefined) return /\b(?:exile|destroy|sacrifice|damage|dies?)\b/i.test(inst) ? "other-removal" : "instead";
  // A ban on phasing back in is a duration the plain sentence would drop (Teferi, Timeless Voyager's "they can't phase in", The City on the Edge of Forever's token): refused.
  if (others.some((x) => LOCKISH.test(x))) return "lock";
  // THE PRINTED DURATION, in the sentence: "until this enchantment leaves the battlefield". Anything else after the verb is not carried.
  let dur: string | undefined;
  if (tail !== "") {
    if (/^until [^.;,]{1,80}$/i.test(tail) && !/\b(?:that|those|them|they|its|their|chosen|this way)\b/i.test(tail.replace(TRIGGER_SELF, "it"))) dur = tail.replace(TRIGGER_SELF, "it");
    else return /^unless\b/i.test(tail) ? "conditional" : "tail";
  }
  const printedSentence = sentence.trim();
  if (oracle.split('"').some((part, i) => i % 2 === 1 && part.includes(printedSentence))) return "granted";
  if (ab.gate !== undefined) return "conditional";
  if (ab.kind === "static") return "static";
  if (ab.kind !== "on-cast" && ab.kind !== "activated" && ab.kind !== "triggered") return "kind";
  const op = opening(d, a, sentence, clause, segs);
  if (typeof op === "string") return op;
  const { how, often, fast } = op;
  // THE KICKED CAST: what it phases out instead, and the kicker's printed cost.
  let kick: string | undefined, kickCost: string | undefined;
  if (kicked !== null) {
    kick = plainObject(kicked[1]!);
    const line = /^Kicker ((?:\{[^{}]{1,8}\}){1,12})/m.exec(oracle);
    if (kick === undefined || line === null || BOUNCE_DANGLING.test(kicked[1]!) || !(card.keywords ?? []).some((k) => k.toLowerCase() === "kicker")) return "wording";
    kickCost = plainCost(line[1]!);
  }
  // THE PRINTED DURATION, in the reminder text after the sentence, when the sentence prints none. The sentence that ends the effect is the last phase-out sentence.
  if (dur === undefined) {
    const rem = reminderAfter(oracle, (kicked !== null ? outs[1]! : sentence).trim());
    const until = rem === undefined ? null : REMINDER_UNTIL.exec(rem);
    const back = rem === undefined || until !== null ? undefined : phasesInBefore(rem);
    if (until !== null) dur = until[1]!;
    else if (back !== undefined) dur = back;
  }
  const keywordClauses = segs.filter((x) => x.kind === "keyword").map((x) => x.text.trim());
  const buyback = printedAgain(d, ab.kind, keywordClauses, "buyback"), flashback = printedAgain(d, ab.kind, keywordClauses, "flashback");
  if (buyback === "wording" || flashback === "wording") return "wording";
  const repeatable = often === "each" || buyback !== undefined || flashback !== undefined;
  return { what, ...(may ? { may: true as const } : {}), ...(dur !== undefined ? { dur } : {}), ...(kick !== undefined ? { kick, kickCost: kickCost! } : {}), ...(how !== undefined ? { how } : {}), ...(buyback !== undefined ? { buyback } : {}), ...(flashback !== undefined ? { flashback } : {}), who, scale, ...(often !== undefined ? { often } : {}), ...(fast ? { fast: true as const } : {}), repeatable };
}

/** EVERY REASON A CARD'S PHASE-OUT CARRIERS WERE REFUSED, and the phasing they were not. The first worded phase-out is the card's line; a later repeatable one outranks a one-shot first (the page says the stronger). */
export function phasingRead(d: DeckCard): { phasing: PhasingKind | null; refused: NotPhasing[] } {
  const refused: NotPhasing[] = [];
  const abilities = d.tags?.abilities ?? [];
  const isCarrier = (a: Ab) => (a.emits ?? []).some((e) => e.verb === "phases-out");
  const carriers = abilities.filter(isCarrier);
  if (carriers.length === 0) return { phasing: null, refused };
  // An Attraction is never in a Commander deck (owner ruling on Attractions).
  if (/\bAttraction\b/.test((d.card as { typeLine?: string }).typeLine ?? "")) return { phasing: null, refused: ["attraction"] };
  const c = d.card as { oracleText?: string; keywords?: string[]; typeLine?: string };
  const segs = segment(c.oracleText ?? "", c.keywords ?? [], c.typeLine ?? "") as Seg[];
  const byId = new Map(segs.map((x) => [x.id, x.text.trim()] as const));
  let phasing: PhasingKind | null = null;
  for (const a of carriers) {
    const clause = clauseTextOf(a, byId);
    if (clause === undefined) { refused.push("no-clause"); continue; }
    const r = classifyPhasing(d, a, clause, segs);
    if (typeof r === "string") { refused.push(r); continue; }
    if (phasing === null || (!phasing.repeatable && r.repeatable)) phasing = { kind: "phasing", ...r };
  }
  // A card whose every carrier was refused as the card's own (self, own) has no opponent's permanent to partition.
  const aimed = phasing !== null || refused.some((r) => r !== "self" && r !== "own" && r !== "no-clause");
  if (!aimed) return { phasing, refused };
  // THE CARD'S OTHER REMOVAL, by the report's own rules, on the card with every phasing ability taken out; a sacrifice by every player is still a sacrifice (Omen of Fire).
  const edict = abilities.some((a) => !isCarrier(a) && ((a as { effect?: { kind?: string } }).effect?.kind === "forced-sacrifice" || (a.emits ?? []).some((e) => e.subject.self !== true && ((e.subject as { edict?: boolean; edictAll?: boolean }).edictAll === true || (e.subject as { edict?: boolean }).edict === true))));
  if (edict) { refused.push("other-removal"); return { phasing: null, refused }; }
  const rest = { ...d, tags: { ...d.tags!, abilities: abilities.filter((a) => !isCarrier(a)) } } as DeckCard;
  for (const id of detectBuildRules([rest]).keys()) if (REMOVAL_RULES.has(id)) { if (!refused.includes("other-removal")) refused.push("other-removal"); return { phasing: null, refused }; }
  return { phasing, refused };
}

/** The page record's compact form of a phasing. */
export function phasingWire(p: PhasingKind): PhasingWire {
  return { what: p.what, ...(p.may === true ? { may: true as const } : {}), ...(p.dur !== undefined ? { dur: p.dur } : {}), ...(p.kick !== undefined ? { kick: p.kick, ...(p.kickCost !== undefined ? { kickCost: p.kickCost } : {}) } : {}), ...(p.how !== undefined ? { how: p.how } : {}), ...(p.buyback !== undefined ? { buyback: p.buyback } : {}), ...(p.flashback !== undefined ? { flashback: p.flashback } : {}), who: p.who, scale: p.scale, ...(p.often !== undefined ? { often: p.often } : {}), ...(p.fast === true ? { fast: true as const } : {}) };
}
