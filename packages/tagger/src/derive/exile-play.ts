/** THE TOP OF OUR LIBRARY EXILED, AND WE MAY PLAY IT (#1993; `Unit.counted`, beside the reasons the unit keeps): "Exile the top two cards of your library. Until the end of your next turn, you may play those cards." One step holds all of it (`Step.exile`): how many cards, what the words allow ("play": a land too; "cast": a spell alone; CR 701.18b), and when the permission ends.
 *  THE CLAUSE IS READ WHOLE OR NOT AT ALL: each sentence is one of this file. Another player's library, a price other than the card's own ("without paying its mana cost", "mana of any type"), a condition on the permission ("if it's red", "during any turn you attacked"), a kind of card ("an instant or sorcery spell from among them"), a number that is counted, and anything that is done with a card left in exile keep the clause as it was. */
import type { ExilePlay, LibraryLook, Step } from "../schema.js";
import { beside, N, NUMBER, re } from "./library-take.js";

const WORDS = "the end of your next turn|end of turn|your next end step", STAYS = "for as long as (?:it|that card|they|those cards) remains? exiled";
const THEM = "(?:it|them|that card|those cards|the exiled cards?|cards exiled this way|those exiled cards)";
const TOP = `exile the top (?:${N} cards|(x) cards|(card)) of your library`;
/** What may stand before it in its own sentence. */
const LEAD = "(?:(you lose \\d+ life) and |(scry \\d+), then )?";
const EXILE = re(`${LEAD}${TOP}`), CHOOSE = re("choose one(?: of (?:them|those cards))?");
const MAY = re(`(?:(?:until (${WORDS})|(${STAYS})), )?you may (?:(play|cast) ${THEM}|(cast) spells from among ${THEM}|play lands and cast spells from among ${THEM})(?: (this turn)| until (${WORDS})| (${STAYS}))?`);
/** When the permission ends (CR 514.2 for "this turn", CR 611.2a for the rest). */
const ends = (s: string): ExilePlay["until"] => (/^(?:this turn|end of turn)$/i.test(s) ? "turn" : /^the end of your next turn$/i.test(s) ? "next-turn" : /^your next end step$/i.test(s) ? "end-step" : "exiled");

/** What the sentence allows, or undefined. With no end said it lasts as long as the card stays there only where the text says so: a bare "you may cast that card" is an offer made once, as the ability resolves. */
function permitOf(said: string): Pick<ExilePlay, "how" | "until"> | undefined {
  const m = MAY.exec(said);
  if (m === null) return undefined;
  const end = [m[1], m[2], m[5], m[6], m[7]].filter((x) => x !== undefined);
  return end.length === 1 ? { how: /cast/i.test(m[3] ?? m[4] ?? "play") ? "cast" : "play", until: ends(end[0]!) } : undefined;
}

/** "Look at the top three cards of your library. Put one of them into your hand, put one of them on the bottom of your library, and exile one of them. You may play the exiled card this turn." */
const LOOK = re(`look at the top ${N} cards of your library`), SPREAD = re("put one of them into your hand, put one of them on the bottom of your library, and exile one of them");

const ANCHORS = re("as [^,.]+ enters, choose ([a-z]+) or ([a-z]+)\\.");
/** What is said of a cast that we never make: no spell of ours is cast from a graveyard. */
const FLASHED = re("if this spell was cast from a graveyard, you may play cards this way without paying their mana costs");
const ADD = re("add ((?:\\{[wubrg]\\}){1,9})");
const HEADER = /^(?:when|whenever|at) [^,]*, /i;
/** The reading of the clause `text`, or undefined. `plain`, `as`: as `libraryTakeOf` gives them, a card drawn in place of what is read here. */
export function exilePlayOf(text: string, kind: "spell" | "activated" | "triggered"): { steps: Step[]; plain: string; as: Step[] } | undefined {
  const t = text.trim(), head = kind === "triggered" ? HEADER.exec(t)?.[0] : "";
  if (head === undefined || !t.endsWith(".")) return undefined;
  const said = t.slice(head.length, -1).split(". "), steps: Step[] = [], as: Step[] = [], words: string[] = [];
  const add = (s: Step, like: Step, word: string): void => { steps.push(s); as.push(like); words.push(word); };
  let read = false;
  for (let i = 0; i < said.length; i++) {
    const other = beside(said[i]!), mana = ADD.exec(said[i]!);
    if (read && FLASHED.test(said[i]!)) continue;
    if (other !== undefined) { add(other, other, said[i]!); continue; }
    if (mana !== null && new Set(mana[1]!.toUpperCase().replace(/[{}]/g, "")).size === 1) { const s: Step = { op: "add-mana", amount: { fixed: mana[1]!.length / 3 }, colors: [mana[1]![1]!.toUpperCase()] }; add(s, s, said[i]!); continue; }
    const m = read ? null : EXILE.exec(said[i]!), look = read || m !== null ? null : LOOK.exec(said[i]!);
    if (m !== null) {
      const lead = m[1] ?? m[2], before = lead === undefined ? undefined : beside(lead);
      if (before !== undefined) add(before, before, lead!);
      const one = CHOOSE.test(said[i + 1] ?? ""), permit = permitOf(said[i + (one ? 2 : 1)] ?? "");
      if (permit === undefined) return undefined;
      add({ op: "exile", from: "library", amount: m[4] !== undefined ? { x: true } : { fixed: m[3] === undefined ? 1 : NUMBER[m[3].toLowerCase()]! }, exile: { ...permit, ...(one ? { choose: 1 as const } : {}) } }, { op: "draw", amount: m[4] !== undefined ? { x: true } : { fixed: 1 } }, m[4] !== undefined ? "draw X cards" : "draw a card");
      i += one ? 2 : 1;
    } else if (look !== null && look[1]!.toLowerCase() === "three" && SPREAD.test(said[i + 1] ?? "")) {
      const permit = permitOf(said[i + 2] ?? "");
      if (permit === undefined) return undefined;
      const at: LibraryLook = { n: 3, how: "look", takes: [{ n: 1, to: "exile" }, { n: 1 }], rest: "bottom" };
      add({ op: "put", from: "library", to: "hand", look: at, exile: permit }, { op: "draw", amount: { fixed: 1 } }, "draw a card");
      i += 2;
    } else return undefined;
    read = true;
  }
  return read ? { steps, plain: `${head}${words.join(". ")}.`, as } : undefined;
}

const MANA_EACH = re("add \\{([wubrg])\\} for each card in target opponent's hand\\.");
/** "Choose one. If you control a commander as you cast this spell, you may choose both instead." */
export const BOTH_WITH_COMMANDER = re("choose one\\. if you control a commander as you cast this spell, you may choose both instead\\.");
/** THE TWO MODES UNDER THAT HEADER (Jeska's Will): mana for the hand of an opponent, and cards exiled to be played. All the steps, and how many of them the first mode has. */
export function willOf(header: string, modes: readonly string[]): { steps: Step[]; first: number } | undefined {
  const m = BOTH_WITH_COMMANDER.test(header.trim()) && modes.length === 2 ? MANA_EACH.exec(modes[0]!.trim()) : null, second = m === null ? undefined : exilePlayOf(modes[1]!, "spell");
  return m === null || second === undefined ? undefined : { steps: [{ op: "add-mana", amount: { count: "opponent-hand" }, colors: [m[1]!.toUpperCase()] }, ...second.steps], first: 1 };
}
/** "As this enchantment enters, choose Khans or Dragons." with an ability under each word ("Khans — At the beginning of your upkeep, ..."): the ability, where its word is one of those chosen from. Whoever plays the card chooses the word, and no other ability of it is read then, so nothing says which word this was. */
export function anchorOf(chooses: string, text: string): string | undefined {
  const m = ANCHORS.exec(chooses.trim()), at = text.indexOf(" \u2014 "), word = text.slice(0, Math.max(0, at)).trim().toLowerCase();
  return m !== null && at > 0 && m.slice(1).some((w) => w.toLowerCase() === word) ? text.slice(at + 3) : undefined;
}
/** The one mode of a "choose one" that exiles cards to play, with its place among them; none where two do. */
export function exilingMode(choice: { choose: number; upTo?: true; min?: 1 }, texts: readonly string[], kind: string): { steps: Step[]; plain: string; as: Step[]; mode: number } | undefined {
  if (choice.choose !== 1 || choice.upTo === true || choice.min !== undefined || (kind !== "spell" && kind !== "activated")) return undefined;
  const read = texts.flatMap((t, mode) => { const x = exilePlayOf(t, kind); return x === undefined ? [] : [{ ...x, mode }]; });
  return read.length === 1 ? read[0] : undefined;
}
