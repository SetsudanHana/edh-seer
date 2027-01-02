/** CARDS OF OUR LIBRARY THAT SOMEBODY ELSE HAS A SAY IN (#1993; `Unit.counted`, beside the reasons the unit keeps). Fixed forms:
 *   - TWO PILES (CR 700.3): the top cards parted into two, one pile into our hand and the other where the words say. `LibraryLook.split` says who parts them and who chooses: an opponent parts and we choose (Fact or Fiction), we part and an opponent chooses (Steam Augury), or they lie as they come and an opponent chooses (Hostile Negotiations). How many cards that gives is the reader's to say who plays the game.
 *  THE EFFECT IS READ WHOLE OR NOT AT ALL. Piles of permanents, of a graveyard or of another player's library, three piles, a pile that is exiled, manifested or shuffled back, and a card cast out of one are other words, and stay unread. */
import type { LibraryLook, Step } from "../schema.js";
import { beside, N, NUMBER, PLACE, placeOf, re } from "./library-take.js";

const HEADER = /^(?:when|whenever|at) [^,]*, /i;
const num = (s: string): number => NUMBER[s.toLowerCase()]!;
/** Each form, over the first sentences of the effect: how many they are, and the look they say. */
const FORMS: readonly { re: RegExp; sentences: number; look: (m: RegExpExecArray) => LibraryLook | undefined }[] = [
  { re: re(`(?:look at|reveal) the top ${N} cards of your library\\. an opponent separates those cards into two piles\\. put one pile into your hand and the other ${PLACE}`), sentences: 3, look: (m) => ({ n: num(m[1]!), how: "reveal", split: "theirs", takes: [], rest: placeOf(m[2])! }) },
  { re: re(`(?:look at|reveal) the top ${N} cards of your library and separate them into two piles\\. an opponent chooses one of those piles\\. put that pile into your hand and the other ${PLACE}`), sentences: 3, look: (m) => ({ n: num(m[1]!), how: "reveal", split: "ours", takes: [], rest: placeOf(m[2])! }) },
  { re: re(`exile the top ${N} cards of your library in a face-down pile, then exile the top ${N} cards of your library in another face-down pile\\. look at the cards in each pile, then turn a pile of your choice face up\\. an opponent chooses one of those piles\\. put that pile into your hand and the other ${PLACE}`), sentences: 4, look: (m) => (num(m[1]!) !== num(m[2]!) ? undefined : { n: 2 * num(m[1]!), how: "exile", split: "blind", takes: [], rest: placeOf(m[3])! }) },
];
const draw: Step = { op: "draw", amount: { fixed: 1 } };

/** The reading of the clause `text`, or undefined. `plain`, `as`: as `libraryTakeOf` gives them. */
export function libraryPilesOf(text: string, kind: "spell" | "activated" | "triggered"): { steps: Step[]; plain: string; as: Step[] } | undefined {
  const t = text.trim(), head = kind === "triggered" ? HEADER.exec(t)?.[0] : "";
  if (head === undefined || !t.endsWith(".")) return undefined;
  const body = t.slice(head.length, -1);
  const said = body.split(". ");
  for (const f of FORMS) {
    const m = f.re.exec(said.slice(0, f.sentences).join(". ")), look = m === null ? undefined : f.look(m), more = said.slice(f.sentences), other = more.map(beside);
    if (look === undefined || !other.every((s) => s !== undefined)) continue;
    return { steps: [{ op: "put", from: "library", to: "hand", look }, ...other], plain: `${head}${["draw a card", ...more].join(". ")}.`, as: [draw, ...other] };
  }
  return undefined;
}
