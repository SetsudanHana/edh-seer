/** DRAWS WHOSE NUMBER IS COUNTED OR CHOSEN, AND THE CARDS GIVEN FOR THEM (#1993; `Unit.counted`, beside the reasons the unit keeps). The shapes, each read from the printed words:
 *   - DRAW, THEN DISCARD with more to it: "then discard two cards unless you discard an artifact card" (`Step.instead`), "you may draw a card. If you do, discard a card" (a draw nobody turns down, so the two are plain steps), "untap up to three lands" after it.
 *   - SOME CARDS OF THE HAND FOR AS MANY NEW ONES: "discard up to two cards, then draw that many cards", "put any number of cards from your hand on the bottom of your library, then draw that many cards plus one". How many is the player's (`Step.upTo`); "any number" is as many as the hand holds (`count: "hand"`). "You may discard a card. If you do, draw two cards" is two for each of up to one.
 *   - A NUMBER NO OTHER READER HOLDS (`CountName`): the colours of mana spent, the cards an opponent's hand has more than ours, the creature cards of our graveyard.
 *  THE EFFECT IS READ WHOLE OR NOT AT ALL: each sentence is one of this file. A mode of "choose one. If you control a commander as you cast this spell, you may choose both instead" is read from its header where it alone draws (`commanderMode`); the other mode stays unread, for choosing one is allowed (CR 700.2a). */
import type { CountName, Step } from "../schema.js";
import { BOTH_WITH_COMMANDER } from "./exile-play.js";
import { beside, cardClass, N, NUMBER, re } from "./library-take.js";
import { ourShareOf } from "./our-share.js";

const HEADER = /^(?:when|whenever|at) [^,]*, /i, ABILITY_WORD = /^converge \u2014 /i;
const num = (s: string): number => NUMBER[s.toLowerCase()]!;
const fixed = (n: number): { fixed: number } => ({ fixed: n });
const DRAW = re(`(?:(target player) draws|draw) ${N} cards?(?:, then discard ${N} cards?)?`), DISCARD_BUT = re(`then (?:discard ${N} cards unless you discard (an? .+? card)|that player discards ${N} cards unless they discard (an? .+? card))`);
const LOOT = re("you may draw a card"), THEN_LOSE = re("if you do, discard a card"), UNTAP = re("untap up to (two|three|four|five) lands"), MANA = re("add (?:\\{[wubrg]\\}){1,9}");
const GIVE = re(`(?:discard (?:up to (one|two|three|four|five) cards?|any number of cards)|(put any number of cards from your hand on the bottom of your library)), then draw that many cards( plus one)?`);
const MAY_GIVE = re("you may discard a card"), THEN_DRAW = re(`if you do, draw (a card|two cards|three cards)`);
/** One sentence, or the two of a condition and its effect, with the count they draw; `loses`: and as much life. */
const NUMBERS: readonly { re: RegExp; count: CountName; loses?: true; kind?: "spell" }[] = [
  { re: re("you draw X cards and lose X life, where X is the number of colors of mana spent to cast this spell"), count: "colors-spent", loses: true, kind: "spell" },
  { re: re("draw cards equal to the number of cards in target opponent's hand"), count: "opponent-hand" },
  { re: re("choose an opponent\\. if that player has more cards in hand than you, draw cards equal to the difference"), count: "hand-behind" },
  { re: re("target player draws cards equal to the greatest mana value among permanents you control"), count: "greatest-mana-value" },
  { re: re("draw a card for each creature card in your graveyard"), count: "graveyard-creatures" },
  { re: re("you draw X cards and you lose X life, where X is the number of creature cards in target player's graveyard"), count: "graveyard-creatures", loses: true },
];
/** Finale of Revelation: what more it does for an X of ten, which no reader plays; it draws X cards either way. */
const TEN = re("draw X cards\\. if X is 10 or more, instead shuffle your graveyard into your library, draw X cards, untap up to five lands, and you have no maximum hand size for the rest of the game");

export interface CountedDraw { steps: Step[]; plain: string; as: Step[]; beside?: string[] }
/** The reading of the clause `text`, or undefined. `plain`, `as`: as `libraryTakeOf` gives them, with a small fixed number in place of each that is read here. */
export function countedDrawOf(text: string, kind: "spell" | "activated" | "triggered"): CountedDraw | undefined {
  const t = text.trim(), head = kind === "triggered" ? HEADER.exec(t)?.[0] : "";
  if (head === undefined || !t.endsWith(".")) return undefined;
  const body = t.slice(head.length, -1).replace(ABILITY_WORD, ""), steps: Step[] = [], as: Step[] = [], words: string[] = [];
  const add = (s: Step, like: Step, word: string): void => { steps.push(s); as.push(like); words.push(word); };
  const draw = (s: Step, n = 1): void => add(s, { op: "draw", amount: fixed(n) }, `draw ${n === 1 ? "a card" : `${n} cards`}`), discard = (s: Step, n: number): void => add(s, { op: "discard", amount: fixed(n) }, `discard ${n === 1 ? "a card" : `${n} cards`}`);
  const whole = (more?: string[]): CountedDraw => ({ steps, plain: `${head}${words.join(". ")}.`, as, ...(more === undefined ? {} : { beside: more }) });
  const number = NUMBERS.find((x) => x.re.test(body) && (x.kind === undefined || x.kind === kind));
  if (number !== undefined) {
    draw({ op: "draw", amount: { count: number.count } }, 3);
    if (number.loses === true) add({ op: "lose-life", amount: { count: number.count } }, { op: "lose-life", amount: fixed(3) }, "you lose 3 life");
    return whole();
  }
  if (kind === "spell" && TEN.test(body)) { draw({ op: "draw", amount: { x: true } }, 3); return whole(["more for an X of ten"]); }
  const said = body.split(". ");
  let read = false;
  for (let i = 0; i < said.length; i++) {
    const s = said[i]!, other = beside(s), next = said[i + 1] ?? "", m = read ? null : DRAW.exec(s), give = read || m !== null ? null : GIVE.exec(s);
    if (other !== undefined) { add(other, other, s); continue; }
    if (read && UNTAP.test(s)) { const n = num(UNTAP.exec(s)![1]!), u: Step = { op: "untap", upTo: true, amount: fixed(n), object: { control: "you", type: "land", token: null } }; steps.push(u); continue; }
    if (read && MANA.test(s)) { for (const c of new Set(s.slice(4).toUpperCase().replace(/[{}]/g, ""))) { const m: Step = { op: "add-mana", amount: fixed(s.toUpperCase().split(`{${c}}`).length - 1), colors: [c] }; add(m, m, `add ${`{${c}}`.repeat(s.toUpperCase().split(`{${c}}`).length - 1)}`); } continue; }
    if (m !== null) {
      const but = DISCARD_BUT.exec(next), n = num(m[2]!);
      draw({ op: "draw", amount: fixed(n) }, n);
      if (m[3] !== undefined) { if (m[1] !== undefined || num(m[3]) > n) return undefined; discard({ op: "discard", amount: fixed(num(m[3])) }, num(m[3])); read = UNTAP.test(next) || MANA.test(next); }
      else if (but !== null && (m[1] !== undefined) === (but[3] !== undefined)) {
        const k = num(but[1] ?? but[3]!), of = cardClass((but[2] ?? but[4]!).replace(/^an? /, ""));
        if (of === undefined || of.length === 0 || k > n) return undefined;
        discard({ op: "discard", amount: fixed(k), instead: of }, k);
        read = true; i++;
      }
      // "Draw three cards, then discard a card" with nothing more is a clause the records hold.
      if (!read) return undefined;
    } else if (!read && LOOT.test(s) && THEN_LOSE.test(next)) { draw({ op: "draw", amount: fixed(1) }); discard({ op: "discard", amount: fixed(1) }, 1); read = true; i++; }
    else if (give !== null) {
      const most = give[1] === undefined ? { count: "hand" as const } : fixed(num(give[1])), plus = give[3] === undefined ? {} : { plus: 1 };
      if (give[2] === undefined) discard({ op: "discard", upTo: true, amount: most }, 1); else discard({ op: "put", from: "hand", to: "library", position: "bottom", upTo: true, amount: most }, 1);
      draw({ op: "draw", amount: { count: "discarded", ...plus } });
      read = true;
    } else if (!read && kind !== "triggered" && MAY_GIVE.test(s) && THEN_DRAW.test(next)) {
      const n = num(THEN_DRAW.exec(next)![1]!.split(" ")[0]!);
      discard({ op: "discard", upTo: true, amount: fixed(1) }, 1); draw({ op: "draw", amount: { count: "discarded", ...(n === 1 ? {} : { times: n }) } });
      read = true; i++;
    } else return undefined;
  }
  return read ? whole() : undefined;
}

/** THE MODE THAT DRAWS of "Choose one. If you control a commander as you cast this spell, you may choose both instead" (Will of the Temur, Drown in Dreams, Will of the Jeskai), with its place: the one that does, where one alone is read so. */
export function commanderMode(header: string, modes: readonly string[], names: readonly string[]): { steps: Step[]; each?: true; mode: number } | undefined {
  if (!BOTH_WITH_COMMANDER.test(header.trim())) return undefined;
  const read = modes.flatMap((t, mode) => { const r = countedDrawOf(t, "spell") ?? ourShareOf(t, "spell", names); return r !== undefined && r.steps.some((s) => s.op === "draw") ? [{ steps: r.steps, ...("each" in r && r.each === true ? { each: true as const } : {}), mode }] : []; });
  return read.length === 1 ? read[0] : undefined;
}
