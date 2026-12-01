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
import type { BounceWire, BounceWho, BounceScale, FogWire, FogWho, FogScale, TheftWire } from "./interaction-sentence.js";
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
export type InteractionKind = TheftKind | FogKind | BounceKind;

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

/** The interaction kinds a card has: theft, then fog, then bounce. Empty for most cards. */
export function interactionKinds(d: DeckCard): InteractionKind[] {
  const { theft } = theftRead(d);
  const { fog } = fogRead(d);
  const { bounce } = bounceRead(d);
  return [...(theft ? [theft] : []), ...(fog ? [fog] : []), ...(bounce ? [bounce] : [])];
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
const COUNT_BEFORE_TARGET: ReadonlySet<string> = new Set(["one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "other", "another", "of"]);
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
  let text = sentence.trim().replace(LABEL_PREFIX, "");
  // THE TRIGGER, from the sentence itself or (a mode of "When ..., choose one —") from the modal parent.
  let trig = BOUNCE_TRIGGER.exec(text)?.[1];
  if (trig !== undefined) text = text.slice(trig.length + 2);
  let how: string | undefined, often: "once" | "each" | undefined;
  const me = segs.find((x) => x.id === ab.clause);
  const parent = me?.parentId === undefined ? undefined : segs.find((x) => x.id === me.parentId);
  if (ab.kind === "triggered") {
    if (trig === undefined && parent !== undefined) {
      const pm = /^((?:when|whenever|at the beginning of)\b[^,]{1,160}), choose (?:up to )?(?:one|two|three|four|five)(?: or (?:more|both))?(?: —|\.|$)/i.exec(parent.text);
      if (pm === null) return "head";
      if (TRIGGER_DANGLING.test(pm[1]!.replace(TRIGGER_SELF, ""))) return "points-back";
      how = `, as one of the modes you can choose ${triggerPhrase(pm[1]!)}`;
      often = /\bwhenever\b|^at the beginning of\b/i.test(pm[1]!) ? "each" : undefined;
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
    }
  } else if (trig !== undefined) return "head";
  else if (ab.kind === "activated") {
    if (ab.cost === undefined) return "wording";
    ({ how, often } = costHow(ab.cost, card.name, ["sacrifice", "exile", "discard"]));
  } else if (parent !== undefined) how = ", as one of its modes";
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
  return { what, dest, ...(may ? { may: true as const } : {}), ...(unless !== undefined ? { unless } : {}), ...(over !== undefined ? { over, overCost: overCost! } : {}), ...(how !== undefined ? { how } : {}), ...(buyback !== undefined ? { buyback } : {}), ...(flashback !== undefined ? { flashback } : {}), who, scale, ...(often !== undefined ? { often } : {}), repeatable };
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
  return { what: b.what, dest: b.dest, ...(b.may === true ? { may: true as const } : {}), ...(b.unless !== undefined ? { unless: b.unless } : {}), ...(b.over !== undefined ? { over: b.over, ...(b.overCost !== undefined ? { overCost: b.overCost } : {}) } : {}), ...(b.how !== undefined ? { how: b.how } : {}), ...(b.buyback !== undefined ? { buyback: b.buyback } : {}), ...(b.flashback !== undefined ? { flashback: b.flashback } : {}), who: b.who, scale: b.scale, ...(b.often !== undefined ? { often: b.often } : {}) };
}
