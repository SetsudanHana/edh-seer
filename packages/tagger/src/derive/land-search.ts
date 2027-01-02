/** A SEARCH FOR UP TO N BASIC LANDS whose words the residue check cannot place (#1993; `Unit.counted`, beside the reasons the unit keeps):
 *   - "that share a land type" (Myriad Landscape), written on the search as `Step.share`;
 *   - "basic land cards and/or Gate cards" (Circuitous Route), read as the basic lands alone;
 *   - "you may sacrifice a land. If you do, ..." (Springbloom Druid): a payment made as the ability resolves (CR 118.12), written as the reading's `cost`.
 *   - "up to X basic land cards, where X is the greatest power among creatures you control. Put those cards onto the battlefield tapped" (Traverse the Outlands): the phrases of `our-share.ts` (`BOARD`), in the same words.
 *   - "up to X basic land cards", X the one the spell was cast for (CR 107.3a): of a spell, or as the creature it became enters (Sporocyst; CR 107.3m).
 *   - "a Forest card and a Plains card" (Krosan Verge): two searches in one, written as the search for two lands of either kind with what each of them has to be (`Step.each`).
 *   - A SPELL'S SEARCH AND ONE MORE SENTENCE of a closed list (`MORE`), each a gain nobody plays, which the reading names (`beside`): a kicker that is never paid, tokens, energy. Never "anything after the shuffle": a permanent an opponent gets, a discard or a sacrifice would be one too.
 *   - "up to two basic Forest cards, reveal those cards, and put one onto the battlefield tapped and the rest into your hand" (Nissa's Pilgrimage), the split put of Cultivate in other words; and "up to two Forest cards" (Hunting Wilds).
 *  The whole effect is one sentence of this file, onto the battlefield (tapped but for the two kinds, where the words say) and then a shuffle, or it is not read: "with different names", a number counted from the board, a card for the hand and any sentence more leave the clause as it was. The steps carry the class themselves (`object`), so no stored record is asked for it. */
import { BOARD } from "./our-share.js";
import type { Amount, CountedReading, Step, SubjectFilter } from "../schema.js";

const N: Readonly<Record<string, number>> = { two: 2, three: 3, four: 4 };
// CEILING: of "basic land cards and/or Gate cards" the basics are found and never a Gate, which "up to" allows and a player with none of the basics would not do: an under-claim. Measured 2026-12-25 over the corpus: 3 cards (Circuitous Route, Explore the Underdark, Map the Frontier), 3 slots of the 277 decks.
const SEARCH = /^(you may sacrifice a land\. If you do, )?search your library for up to (two|three|four) basic land cards( that share a land type| and\/or (?:Gate|Desert) cards)?, put them onto the battlefield tapped, then shuffle\.$/i;
/** The same for a number of our board. */
const BOARD_SEARCH = BOARD.map(([phrase, count]) => ({ re: new RegExp(`^search your library for up to X basic land cards, where X is ${phrase}\\. Put those cards onto the battlefield tapped, then shuffle\\.$`, "i"), count }));
const X_SEARCH = /^search your library for up to X basic land cards, put them onto the battlefield tapped, then shuffle\.$/i, ENTERS = /^When this creature enters, $/i;
const basics = (amount: Amount, share = false): Step[] => [{ op: "search", upTo: true, amount, object: { control: "you", token: null, type: "land", basic: true }, ...(share ? { share: "land-type" as const } : {}) }, { op: "put", state: { tapped: true } }, { op: "shuffle" }];
/** Words the residue check reads for a search so: up to `n` of them, or one. */
const plainly = (head: string, n: string | undefined, tapped = true): string => `${head}Search your library for ${n === undefined ? "a basic land card, put it" : `up to ${n} basic land cards, put them`} onto the battlefield${tapped ? " tapped" : ""}, then shuffle.`;
/** One land of each of two kinds, two basic land types. A card for the hand, one kind or the other, and a card that is no land are other searches. */
const TWO_KINDS = /^search your library for an? (basic )?(Plains|Island|Swamp|Mountain|Forest) card and an? (basic )?(Plains|Island|Swamp|Mountain|Forest) card, put them onto the battlefield( tapped)?, then shuffle\.$/i;
function twoKinds(said: string): Step[] | undefined {
  const m = TWO_KINDS.exec(said);
  if (m === null || m[1] !== m[3] || m[2]!.toLowerCase() === m[4]!.toLowerCase()) return undefined;
  const of = (subtype: string | string[]): SubjectFilter => ({ control: "you", token: null, type: "land", ...(m[1] === undefined ? {} : { basic: true }), subtype }), kinds = [m[2]!.toLowerCase(), m[4]!.toLowerCase()];
  return [{ op: "search", upTo: true, amount: { fixed: 2 }, object: of(kinds), each: kinds.map(of) }, { op: "put", ...(m[5] === undefined ? {} : { state: { tapped: true as const } }) }, { op: "shuffle" }];
}
const KICKED = "the kicker, which is never paid";
// CEILING: what such a sentence gives is not played, so the card looks weaker than it is: no Zombies with three Deserts, no energy, no Eldrazi Spawn, nothing of a kicker. Measured 2027-01-02 over the 277 decks: 5 cards, 8 slots.
const MORE: readonly (readonly [RegExp, string])[] = [
  [/^Then if you control three or more Deserts, create two 2\/2 black Zombie creature tokens\.$/, "two Zombies with three Deserts"],
  [/^If this spell was kicked, put two \+1\/\+1 counters on each creature you control\.$/, KICKED],
  [/^If this spell was kicked, instead search your library for (?:up to )?two basic land cards, put them onto the battlefield, then shuffle\.$/, KICKED],
  [/^You get (?:\{E\})+ ?\.$/, "energy"],
  [/^Create a 0\/1 colorless Eldrazi Spawn creature token\. It has "Sacrifice this token: Add \{C\}\."$/, "an Eldrazi Spawn"],
];
const ONTO = /^Search your library for (?:a|up to (two|three)) (basic land|land|Plains|Island|Swamp|Mountain|Forest) cards?, put (?:it|that card|them) onto the battlefield( tapped)?, then shuffle\.$/;
const TO_HAND = /^Search your library for a basic land card, reveal it, put it into your hand, then shuffle\.$/;
const SPLIT = /^Search your library for up to two basic (Plains|Island|Swamp|Mountain|Forest) cards, reveal those cards, and put one onto the battlefield tapped and the rest into your hand\. Then shuffle\.$/;
type Found = Omit<CountedReading, "header"> & { plain: string; as?: Step[] };
/** What such a spell does, or undefined. A search with nothing after it is read here only for a basic land type: the others are the residue check's. */
function spellSearch(text: string): Found | undefined {
  const mine = { control: "you" as const, token: null, type: "land" }, two = SPLIT.exec(text);
  if (two !== null) return { steps: [{ op: "search", upTo: true, amount: { fixed: 2 }, object: { ...mine, basic: true, subtype: two[1]!.toLowerCase() } }, { op: "reveal" }, { op: "put", state: { tapped: true } }, { op: "put", to: "hand" }, { op: "shuffle" }], plain: plainly("", "two") };
  const at = text.search(/hen shuffle\. /), end = at < 0 ? text.length : at + "hen shuffle.".length, rest = text.slice(end).trim(), said = text.slice(0, end), left = MORE.find(([re]) => re.test(rest))?.[1];
  if (rest !== "" && left === undefined) return undefined;
  const beside = left === undefined ? {} : { beside: [left] }, m = ONTO.exec(said);
  if (m === null) return left !== undefined && TO_HAND.test(said) ? { steps: [{ op: "search", object: { ...mine, basic: true }, to: "hand" }, { op: "reveal" }, { op: "put", to: "hand" }, { op: "shuffle" }], ...beside, plain: "Draw a card.", as: [{ op: "draw", amount: { fixed: 1 } }] } : undefined;
  const of = m[2]!, basicType = !/land/.test(of);
  if (left === undefined && !basicType) return undefined;
  const object: SubjectFilter = { ...mine, ...(of === "basic land" ? { basic: true } : {}), ...(basicType ? { subtype: of.toLowerCase() } : {}) };
  return { steps: [{ op: "search", ...(m[1] === undefined ? { amount: { fixed: 1 } } : { upTo: true as const, amount: { fixed: N[m[1]]! } }), object }, { op: "put", ...(m[3] === undefined ? {} : { state: { tapped: true as const } }) }, { op: "shuffle" }], ...beside, plain: plainly("", m[1], m[3] !== undefined) };
}
const HEADER = /^(?:when|whenever|at) [^,]*, /i;

/** The reading of the clause `text` (no reminder text, no limit sentence), or undefined: a plain search for basics is the residue check's own to read. `plain`: the clause in words the residue check reads, under the header it printed. */
export function landSearchOf(text: string, kind: "spell" | "activated" | "triggered"): Found | undefined {
  const t = text.trim(), head = kind === "triggered" ? HEADER.exec(t)?.[0] : "";
  if (head === undefined) return undefined;
  const said = t.slice(head.length), board = BOARD_SEARCH.find((x) => x.re.test(said));
  if (board !== undefined) return { steps: basics({ count: board.count }), plain: plainly(head, "three") };
  if (X_SEARCH.test(said) && (kind === "spell" || (kind === "triggered" && ENTERS.test(head)))) return { steps: basics({ x: true }), plain: plainly(head, "three") };
  const spell = kind === "spell" ? spellSearch(said) : undefined;
  if (spell !== undefined) return spell;
  const two = twoKinds(said);
  if (two !== undefined) return { steps: two, plain: plainly(head, "two", two[1]!.state !== undefined) };
  const m = SEARCH.exec(said);
  // A payment as it resolves is a trigger's here: a spell or an ability that asks for one has no reader.
  if (m === null || (m[1] ?? m[3]) === undefined || (m[1] !== undefined && kind !== "triggered")) return undefined;
  const n = m[2]!.toLowerCase();
  return {
    steps: basics({ fixed: N[n]! }, /share/i.test(m[3] ?? "")),
    ...(m[1] === undefined ? {} : { cost: { sacrifice: [{ amount: "1", subject: { control: "you", token: null, type: "land" } }] } }),
    plain: plainly(head, n),
  };
}
