/** A SEARCH FOR UP TO N BASIC LANDS whose words the residue check cannot place (#1993; `Unit.counted`, beside the reasons the unit keeps):
 *   - "that share a land type" (Myriad Landscape), written on the search as `Step.share`;
 *   - "basic land cards and/or Gate cards" (Circuitous Route), read as the basic lands alone;
 *   - "you may sacrifice a land. If you do, ..." (Springbloom Druid): a payment made as the ability resolves (CR 118.12), written as the reading's `cost`.
 *   - "up to X basic land cards, where X is the greatest power among creatures you control. Put those cards onto the battlefield tapped" (Traverse the Outlands): the phrases of `our-share.ts` (`BOARD`), in the same words.
 *   - "up to X basic land cards", X the one the spell was cast for (CR 107.3a): of a spell, or as the creature it became enters (Sporocyst; CR 107.3m).
 *   - "a Forest card and a Plains card" (Krosan Verge): two searches in one, written as the search for two lands of either kind with what each of them has to be (`Step.each`).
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
const plainly = (head: string, n: string): string => `${head}Search your library for up to ${n} basic land cards, put them onto the battlefield tapped, then shuffle.`;
/** One land of each of two kinds, two basic land types. A card for the hand, one kind or the other, and a card that is no land are other searches. */
const TWO_KINDS = /^search your library for an? (basic )?(Plains|Island|Swamp|Mountain|Forest) card and an? (basic )?(Plains|Island|Swamp|Mountain|Forest) card, put them onto the battlefield( tapped)?, then shuffle\.$/i;
function twoKinds(said: string): Step[] | undefined {
  const m = TWO_KINDS.exec(said);
  if (m === null || m[1] !== m[3] || m[2]!.toLowerCase() === m[4]!.toLowerCase()) return undefined;
  const of = (subtype: string | string[]): SubjectFilter => ({ control: "you", token: null, type: "land", ...(m[1] === undefined ? {} : { basic: true }), subtype }), kinds = [m[2]!.toLowerCase(), m[4]!.toLowerCase()];
  return [{ op: "search", upTo: true, amount: { fixed: 2 }, object: of(kinds), each: kinds.map(of) }, { op: "put", ...(m[5] === undefined ? {} : { state: { tapped: true as const } }) }, { op: "shuffle" }];
}
const HEADER = /^(?:when|whenever|at) [^,]*, /i;

/** The reading of the clause `text` (no reminder text, no limit sentence), or undefined: a plain search for basics is the residue check's own to read. `plain`: the clause in words the residue check reads, under the header it printed. */
export function landSearchOf(text: string, kind: "spell" | "activated" | "triggered"): (Omit<CountedReading, "header"> & { plain: string }) | undefined {
  const t = text.trim(), head = kind === "triggered" ? HEADER.exec(t)?.[0] : "";
  if (head === undefined) return undefined;
  const said = t.slice(head.length), board = BOARD_SEARCH.find((x) => x.re.test(said));
  if (board !== undefined) return { steps: basics({ count: board.count }), plain: plainly(head, "three") };
  if (X_SEARCH.test(said) && (kind === "spell" || (kind === "triggered" && ENTERS.test(head)))) return { steps: basics({ x: true }), plain: plainly(head, "three") };
  const two = twoKinds(said);
  if (two !== undefined) return { steps: two, plain: plainly(head, "two") };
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
