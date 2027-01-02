/** WHEELS (#1993): cards that throw our hand away and draw a new one, and when we use one.
 *  Owner, 2026-12-25: "Wheels are better if we have either punishment for opponents for drawing or we do not have anything useful aka our hand is bad". The turn asks (`legacy.ts`, after its other plays); what is read off the cards once is here.
 *  Pure and browser-safe. */
import { segment } from "@edh-seer/tagger/segment";
import type { DeckCard } from "../../types.js";
import type { ClauseDef } from "./clauses.js";

/** The step throws our whole hand away ("any number of cards" is the player's choice, `ClauseStep.upTo`). */
export const throwsHand = (s: ClauseDef["steps"][number]): boolean => s.op === "discard" && s.upTo !== true && s.amount !== undefined && "count" in s.amount && s.amount.count === "hand";
/** The clause is what casting the card does: a spell's own, or that of a permanent as it enters. */
export const asItIsCast = (d: ClauseDef): boolean => d.kind === "spell" || (d.kind === "triggered" && d.self && d.filter === undefined && d.pay === undefined && d.asks === undefined && d.listen.length === 1 && d.listen[0] === "enters");

/** A PERMANENT THAT WORKS FOR US AS OPPONENTS DRAW is an event, the least number of cards an opponent has to draw for it, and at most two things it asks: mana of ours ("you may pay {1}") and a permanent of a colour and type ("if you control a red permanent"). The turn answers them (`punishes`, `legacy.ts`). */
export interface Punisher { least: number; pay?: number; needs?: { colour: string; type: string } }

const NUMBER: Readonly<Record<string, number>> = { a: 1, an: 1, one: 1, first: 1, two: 2, second: 2, three: 3, third: 3, four: 4, fourth: 4, five: 5, fifth: 5, six: 6, seven: 7 };
const DRAW = "(?:an opponent|a player|enchanted opponent|enchanted player) draws (?:a card|their (?<nth>first|second|third|fourth|fifth) card each turn)(?: except the first one (?:they|he or she) draws? in each of their draw steps)?";
/** A trigger on an opponent's draw that a draw in OUR turn can set off; what it does is the group. "During your turn" and "if it isn't that player's turn" hold when we wheel; "during their turn" does not. Of the other conditions one is read, "if you control a [colour] [type]"; any other is one we cannot answer. */
const HEARS = new RegExp(`^(?:when this [a-z]+ enters and )?whenever ${DRAW}(?: during your turn)?, (?:if it(?:['’]s not| isn['’]t) (?:that player['’]s|their) turn, )?(?:if you control an? (?<colour>white|blue|black|red|green) (?<type>permanent|creature|artifact|enchantment|land|planeswalker), )?(?!if )(?<does>.+)$`, "is");
/** The same event, counted at the end step: a thing for us for each opponent who drew as many cards this turn (Smuggler's Share). */
const COUNTS_AT_END = /^at the beginning of (?:each|your) end step, (?<does>[^.]*?) for each opponent who drew (?:(?<n>two|three|four|five|six|seven) or more cards|(?:a|one or more) cards?) this turn\b/i;
/** An opponent's draw that is ours instead (Notion Thief), or a Treasure (Hullbreacher). */
const INSTEAD = /^if an opponent would draw (?:(?<n>two|three|four|five|six|seven) or more cards\b)?[^.]*?\binstead\b,? (?:[^.]*? and )?you (?:and that player each )?(?:draw|create) /i;
/** WHAT WORKS FOR US: damage or life lost for the player who drew (or any target), and for us a card, a token (Treasure among them) or a counter. Life for us, a card for the opponent and a loss of ours are none of these. */
const FOR_US: readonly RegExp[] = [
  /\bdeals? (?:\d+|X|that much) damage to (?:that player|them|him or her|any target)\b/i,
  /\b(?:that player|they) loses? \d+ life\b/i,
  /(?:^|\byou |\byou may |, )draws? (?:a|two|three|\d+) cards?\b/i,
  /(?:^|\byou |\byou may |, )create /i,
  /(?:^|\byou |\byou may |, )put (?:a|an|one|two|three|\d+) [+\w/]+ counters? on\b/i,
];
/** What the player may pay for it, in mana of any kind. */
const PAYS = /\byou may pay \{(\d+)\}/i;
const worksForUs = (does: string): boolean => does.split(/(?<=\.) /).some((s) => FOR_US.some((re) => re.test(s.trim())));
/** DOES THE PERMANENT PUNISH, OR PROFIT FROM, AN OPPONENT'S DRAW, and from which card on: one closed rule over the printed abilities of its front face, no list of names. A quoted ability (an emblem's) is not the card's. */
export function profitsFromDraws(card: DeckCard["card"]): Punisher | undefined {
  for (const g of segment(card.oracleText ?? "", [...(card.keywords ?? [])], card.typeLine ?? "")) {
    if (g.kind !== "ability" || (g.face ?? 0) !== 0) continue;
    const t = g.text.trim();
    const instead = INSTEAD.exec(t);
    if (instead !== null) return { least: NUMBER[instead.groups!.n?.toLowerCase() ?? "a"]! };
    const ends = COUNTS_AT_END.exec(t);
    if (ends !== null && worksForUs(ends.groups!.does!)) return { least: NUMBER[ends.groups!.n?.toLowerCase() ?? "a"]! };
    const hears = HEARS.exec(t)?.groups;
    if (hears === undefined || !worksForUs(hears.does!)) continue;
    const pay = PAYS.exec(hears.does!);
    return {
      least: NUMBER[hears.nth?.toLowerCase() ?? "a"]!,
      ...(pay === null ? {} : { pay: Number(pay[1]) }),
      ...(hears.colour === undefined ? {} : { needs: { colour: hears.colour.toLowerCase(), type: hears.type!.toLowerCase() } }),
    };
  }
  return undefined;
}
