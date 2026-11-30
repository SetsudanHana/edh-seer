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
import type { FogWire, FogWho, FogScale, TheftWire } from "./interaction-sentence.js";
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
export type InteractionKind = TheftKind | FogKind;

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

/** The interaction kinds a card has: theft, then fog. Empty for most cards. */
export function interactionKinds(d: DeckCard): InteractionKind[] {
  const { theft } = theftRead(d);
  const { fog } = fogRead(d);
  return [...(theft ? [theft] : []), ...(fog ? [fog] : [])];
}

/** The page record's compact form of a theft. */
export function theftWire(t: TheftKind): TheftWire {
  return { what: t.what, ...(t.until !== undefined ? { until: t.until } : {}), ...(t.exchange ? { swap: true as const } : {}), ...(t.back !== undefined ? { back: t.back } : {}) };
}


// ---------------------------------------------------------------------------------------------------------------------------------------------------------------
// FOG (#1886). Read off the ability's OWN clause (`segment`), never the whole card: the emit carries neither the duration nor who is protected, and a card may print another prevention elsewhere.
// A prevention sentence is worded only when it is one of the CLOSED SHAPES below; any other (a condition in front, a chosen source, "non-Spider creatures", a creature of yours) is refused with its reason.

/** WHY A `prevented` CARRIER IS NOT A FOG, for the census. `shape` is a prevention sentence that fits no worded shape (listed by the census so none hides). */
export type NotFog = "partial" | "noncombat" | "replacement" | "conditional" | "self" | "own-shield" | "chosen-source" | "restricted-source" | "points-back" | "disagree" | "no-clause" | "no-sentence" | "wording" | "shape";

const SENTENCES = (clause: string): string[] => clause.split(/(?<=[.!?])\s+/);
const TIME = "(this turn|this combat)";
/** Whom and what it prevents, in the one shape that names no creature: "all combat damage that would be dealt [to you [and creatures you control]] [this turn] [by SRC]". */
const FOG_PLAYER = new RegExp(
  `^(?:(until your next turn), )?prevent all (combat )?damage that would be dealt(?: ${TIME})?(?: to (you|you and (?:creatures|planeswalkers|permanents) you control|players))?(?: ${TIME})?(?: by (creatures your opponents control|creatures target opponent controls|sources your opponents control|sources you don't control|attacking creatures|creatures))?(?: ${TIME})?\\.?$`, "i");
/** One attacking creature (Maze of Ith, Kor Haven, Restrain), or one creature (Fend Off): the damage it would deal, with or without the damage dealt to it. */
const FOG_CREATURE = /^prevent all (combat )?damage (?:that would be dealt (to and dealt by|by) (that|target) ((?:attacking or blocking |attacking )?creature)|(target) ((?:attacking )?creature) would deal)(?: (this turn|this combat))?\.?$/i;
/** Teferi's Protection, The Stasis Coffin: "you gain protection from everything" for as long as the sentence prints. */
const FOG_GRANT = /^(?:(until your next turn), )?(?:your life total can't change and )?you gain protection from everything(?: (until your next turn))?\.?$/i;
const ETB_PREFIX = /^when (?:this \w+|~) enters, /i;
const LABEL_PREFIX = /^[A-Z][^—.]{0,40} — /;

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
  if (new RegExp(`\\b(?:dealt to|dealt by|to and dealt by|would deal)\\s+(?:this \\w+|~|it|him|her|them|${nm})\\b`, "i").test(s)) return "self";
  if (/\bto (?:and dealt by )?(?:target|another|other|enchanted|equipped|those|that|creatures?|attacking|tapped|a creature|the creature|creature tokens)\b|\bdealt to (?:and dealt by )?(?:Dogs|Spirits|Soldiers)|\bcreatures (?:you control|this turn)\b|\bby enchanted creature\b|\bby those creatures\b|\bby the creature\b/i.test(s)) return /\bthose\b|\bthe creature\b|\bthat creature\b/i.test(s) ? "points-back" : "own-shield";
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
  const etb = ETB_PREFIX.test(text);
  if (etb) text = text.replace(ETB_PREFIX, "");
  let says: string, when: string | undefined, who: FogWho, scale: FogScale, sym = false;
  if (grant) {
    const m = FOG_GRANT.exec(text);
    if (!m) return "conditional";
    when = (m[1] ?? m[2])?.toLowerCase();
    if (when === undefined) return "wording";
    says = "gives you protection from everything"; who = "you"; scale = "everything";
  } else {
    if (ab.prevention === undefined || ab.prevention.amount !== "all") return "partial";
    const m = FOG_PLAYER.exec(text);
    const c = FOG_CREATURE.exec(text);
    if (m) {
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
      const recipient = to === undefined ? "" : ` to ${to.toLowerCase()}`;
      const source = by === undefined ? "" : ` by ${by.toLowerCase()}`;
      says = `prevents ${dmg} that would be dealt${recipient}${source}`;
      who = to === undefined ? (by === undefined || /^(?:creatures|attacking creatures)$/i.test(by) ? "all" : "opponents") : to.toLowerCase() === "you" ? "you" : to.toLowerCase() === "players" ? "players" : "you+";
      sym = who === "all";
      // The time is said after the words it ends: pull it out of the `says` order the sentence printed it in.
    } else if (c) {
      const [, combat, shape, which, noun1, target, noun2, time] = c as unknown as (string | undefined)[];
      let noun = `target ${(noun1 ?? noun2)!.toLowerCase()}`;
      if (which?.toLowerCase() === "that") {
        // "that creature" points back at an earlier sentence of the SAME clause ("Untap target attacking creature."): worded from that antecedent as printed, refused when the clause has none,
        // or when what it names is a creature of yours (Ebony Horse: a trick on your own attacker, not a fog) or carries a phrase this shape cannot hold.
        const before = SENTENCES(clause).slice(0, SENTENCES(clause).indexOf(sentence));
        const ante = before.map((x) => /\b(target (?:attacking or blocking |attacking )?creature(?: [^.,;:]*?)?)\.?$/i.exec(x.trim())).find((x) => x !== null);
        if (ante === undefined || ante === null) return "points-back";
        noun = ante[1]!.toLowerCase();
        if (/\byou control\b/.test(noun)) return "own-shield";
        if (!/^target (?:attacking or blocking |attacking )?creature(?: with [a-z]+)?$/.test(noun)) return "wording";
      }
      void target;
      when = time?.toLowerCase();
      if (when === undefined) return "wording";
      const dmg = combat === undefined ? "all damage" : "all combat damage";
      says = `prevents ${dmg} that would be dealt ${shape?.toLowerCase() === "to and dealt by" ? "to and by" : "by"} ${noun}`;
      who = "creature"; scale = "creature";
    } else return whyNot(text, a, name);
    const dm = ab.prevention.damage;
    // The fact and the printed sentence must agree on combat damage (a model read that disagrees with its own text is refused, never worded).
    if ((dm === "combat") !== (scale === "combat" || (scale === "creature" && /combat/i.test(says)))) return "disagree";
    if (dm === "noncombat") return "noncombat";
  }
  // HOW OFTEN, from the ability's own kind and cost.
  const cost = ab.cost;
  let how: string | undefined, often: "once" | "each" | undefined;
  const kind = ab.kind;
  const selfName = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  if (kind === "activated" && cost !== undefined) {
    const self = new RegExp(`(?:^|, )(sacrifice|exile) (?:this \\w+|~|${selfName})(?:,|$)`, "i").exec(cost);
    if (self) { how = `, once, by ${self[1]!.toLowerCase() === "sacrifice" ? "sacrificing" : "exiling"} itself`; often = "once"; }
    else { how = `, each time you activate it (cost: ${cost})`; often = "each"; }
  } else if (kind === "activated") return "wording";
  else if (etb) how = ", when it enters";
  let buyback: string | undefined;
  if (kind === "on-cast" && ((d.card as { keywords?: string[] }).keywords ?? []).some((k) => /^buyback$/i.test(k))) {
    const kc = keywordClauses.find((x) => /^buyback\b/i.test(x));
    // Slices, not a pattern: "Buyback—Sacrifice a land." / "Buyback {3}" (nothing here for a regex to backtrack on).
    const rest = kc === undefined ? "" : kc.slice("buyback".length).replace(/^[\s—-]{1,3}/, "");
    const b = rest.endsWith(".") ? rest.slice(0, -1) : rest;
    if (b === "") return "wording";
    buyback = b.startsWith("{") ? b : b.charAt(0).toLowerCase() + b.slice(1);
  }
  const repeatable = often === "each" || buyback !== undefined;
  const lasting = when !== "this turn" && when !== "this combat";
  return { says, ...(when !== undefined ? { when } : {}), ...(sym ? { sym: true as const } : {}), ...(how !== undefined ? { how } : {}), ...(buyback !== undefined ? { buyback } : {}), who, scale, ...(often !== undefined ? { often } : {}), lasting, repeatable };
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
  return { says: f.says, ...(f.when !== undefined ? { when: f.when } : {}), ...(f.sym === true ? { sym: true as const } : {}), ...(f.how !== undefined ? { how: f.how } : {}), ...(f.buyback !== undefined ? { buyback: f.buyback } : {}), who: f.who, scale: f.scale, ...(f.often !== undefined ? { often: f.often } : {}) };
}
