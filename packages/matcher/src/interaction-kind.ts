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
import type { TheftWire } from "./interaction-sentence.js";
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
export type InteractionKind = TheftKind;

/** WHY A `gains-control` / `exchange` EMIT IS NOT THEFT, for the census. */
export type NotTheft = "donation" | "spell" | "from-zone" | "player" | "unaimed" | "own" | "self" | "other-exchange";

const TEMPORARY = /\buntil (end of turn|end of combat|your next turn|the end of turn|the end of combat)\b/i;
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
  const types = [x.type ?? []].flat().map((t) => t.toLowerCase()).sort();
  if (x.subtype === undefined && types.length === NONLAND.length && types.every((t, i) => t === NONLAND[i])) return "a nonland permanent";
  return emitSubjectNoun(x as never) ?? "a permanent";
}
const plain = (noun: string): string => noun.replace(/^an? /, "");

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
  const temp = exchange ? null : TEMPORARY.exec(clause);
  const plural = s.scope === "all" || s.scope === "each";
  const noun = (s as { commander?: boolean }).commander === true && s.type === undefined ? "a commander" : nounOf(s);
  const oppTarget = targets.find((t) => t.control === "opp" && (t.type !== undefined || t.subtype !== undefined));
  const mine = targets.find((t) => t.control === "you" && (t.type !== undefined || t.subtype !== undefined));
  const selfSwap = exchange && SELF_SWAP((d.card as { name: string }).name).test(clause);
  // THE TARGET'S OWN TYPE beats the subject's when the card typed one: Seasinger's subject carries the "Island" of its "whose controller controls an Island"
  // beside creature, Eyes Everywhere's types its own half. An exchange names the thing you TAKE by the opponent's target (Oko: "creature an opponent controls").
  const aimed = targets.find((t) => t.player !== true && t.control !== "you" && (t.type !== undefined || t.subtype !== undefined));
  const single = !plural && (!exchange || selfSwap || oppTarget !== undefined);
  let what = plural ? `every ${plain(noun)}` : oppTarget ? nounOf(oppTarget) : single && aimed ? nounOf(aimed) : noun;
  if (s.control === "opp" || targets.some((t) => t.control === "opp")) what = `${what} an opponent controls`;
  const out: TheftWire & { lasting: boolean; exchange: boolean } = { what, lasting: temp === null, exchange };
  if (temp) out.until = temp[1]!.replace(/^the /, "").toLowerCase();
  if (exchange) {
    out.swap = true;
    if (selfSwap) out.back = (d.card as { name: string }).name;
    else if (mine) out.back = `${nounOf(mine)} you control`;
    else {
      // Two targets and nothing said about whose: they trade places ("two creatures"), the opponent's half is not named.
      const many = noun.includes(",") || noun.includes(" or ") ? "permanents" : countedNounPlural(s as never).toLowerCase();
      out.what = `two ${s.subtype === undefined ? many : countedNounPlural(s as never)}${oppTarget ? " an opponent controls" : ""}`;
    }
  }
  return out;
}

/** The clause text an ability was read from; the whole oracle text when the ability names none. */
function clauseTextOf(d: DeckCard, a: Ab, byId: Map<number, string>): string {
  const c = (a as { clause?: number }).clause;
  return (c !== undefined ? byId.get(c) : undefined) ?? (d.card as { oracleText?: string }).oracleText ?? "";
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
    const clause = clauseTextOf(d, a, byId);
    for (const e of a.emits ?? []) {
      if (e.verb !== "gains-control" && e.verb !== "exchange") continue;
      const r = classify(d, a, e, clause);
      if (typeof r === "string") { refused.push(r); continue; }
      // The first steal is the card's line; a later LASTING one outranks a temporary first (the page says the strongest).
      if (theft === null || (!theft.lasting && r.lasting)) theft = { kind: "theft", lasting: r.lasting, exchange: r.exchange, what: r.what, ...(r.until !== undefined ? { until: r.until } : {}), ...(r.back !== undefined ? { back: r.back } : {}) };
    }
  }
  return { theft, refused };
}

/** The interaction kinds a card has: today only theft. Empty for most cards. */
export function interactionKinds(d: DeckCard): InteractionKind[] {
  const { theft } = theftRead(d);
  return theft ? [theft] : [];
}

/** The page record's compact form of a theft. */
export function theftWire(t: TheftKind): TheftWire {
  return { what: t.what, ...(t.until !== undefined ? { until: t.until } : {}), ...(t.exchange ? { swap: true as const } : {}), ...(t.back !== undefined ? { back: t.back } : {}) };
}
