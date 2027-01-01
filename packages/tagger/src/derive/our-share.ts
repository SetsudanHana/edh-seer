/** WHAT A CLAUSE THAT NAMES OTHER PLAYERS DOES TO US (#1993, "who draws"; `Unit.counted`): "Each player draws two cards", "Target player draws two cards and loses 2 life", "At the beginning of each player's draw step, that player draws an additional card".
 *  The residue check says `who: another player performs` of every such clause, and that stays: this reading is written BESIDE it, for a reader that plays one seat and asks for it (the simulator). It is our share alone: what the other players draw, discard or lose is not in it.
 *
 *  THE WHOLE EFFECT IS READ HERE OR NONE OF IT. The steps are made from the printed words, never from the stored records, so a sentence that is not on this file's list leaves the clause unread, with the words it had. The list:
 *   - a FIXED number of cards drawn, of cards discarded (at random too), of life lost or gained, in printed order;
 *   - done by "each player" (us among them: each draws, we our own cards, CR 121.2c); by "target player", who is us (we choose the target, CR 115.1); by "that player", the one just targeted, or the one whose step it is; by us, beside one of those.
 *  "Target player" is us only where that player draws at least the cards it discards, or does nothing but gain life: "target player discards two cards", "loses 2 life" and "draws two cards, then discards four cards" are aimed at somebody else, so they stay unread. What a player is made to do in a clause that draws for them is always in the steps: Sign in Blood is two cards AND 2 life.
 *  "AT THE BEGINNING OF EACH PLAYER'S draw step / end step / upkeep" is read as that step of OUR turn (it triggers as each one's begins, CR 603.2b), its "if this artifact is untapped" as the condition it is (CR 603.4), and only where nothing but "that player" acts: what we or everybody would do on the other players' turns too (a life lost at each upkeep) is more than one step of ours, and stays unread.
 *  A clause in which only somebody else acts ("each opponent draws a card", "target opponent", "each other player") is on no list.
 *
 *  A COUNTED NUMBER OF CARDS (`Amount.count`, a `CountName`) is read off a closed list of phrases (`COUNTED`), and any other leaves the clause unread with the words it had. Of what the other players do, one thing is read: each of them draws or discards ONE card, and we draw a card for each that did ("this way"); a clause that says no more of it is not read. A counted clause that names no other player ("draw cards equal to the number of opponents you have", "discard your hand, then draw three cards") is read here too.
 *  A NUMBER OF OUR BOARD (`BOARD`) is a phrase too, after "cards equal to" or as what X is ("you draw X cards and you lose X life, where X is ..."). It is ours alone to count, so a clause that has another player draw by it is not read.
 *  HOW MANY PERMANENTS OF A KIND WE CONTROL (`typeCountOf`) is such a number too, after "a card for each", "N life for each", "the number of" and as what X is; a clause of life alone is read by it as well.
 *  X, OF A SPELL (`Amount.x`): "target player draws X cards and loses X life" with no word of what X is means the one its caster chose for the cost (CR 107.3a). Whether the card's cost has an {X} is the reader's to ask. An ability's X is not read here: a trigger has none of its own, and an activation's is its cost's.
 *  THE HAND: thrown away whole, counted, or counted by what was discarded or drawn before ("that many cards", "this way"). Only a clause that draws is read so. "May discard their hand and draw five cards" is read of a spell or an activated ability alone: there the choice is made as it is cast; as a trigger resolves nobody here says when it is worth it. */
import type { BoardCount, CountName, Op, Step, SubjectFilter, TriggerHeader } from "../schema.js";
import { typeCountOf } from "./type-count.js";

const N: Readonly<Record<string, number>> = { a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10 };
const numberOf = (w: string): number | undefined => (/^\d{1,2}$/.test(w) ? Number(w) : N[w.toLowerCase()]);

/** Who acts, as a phrase may open. `that`: a player named before. */
const WHO: readonly (readonly [RegExp, "each" | "target" | "that" | "you"])[] = [[/^each player /i, "each"], [/^target player /i, "target"], [/^(?:that player|they) /i, "that"], [/^you /i, "you"]];
/** One act of one player, with the verb in the third person or not: nothing may stand after it. */
const DRAWS = /^draws? (\w+?)(?: additional)? cards?$/i;
const DISCARDS = /^discards? (\w+) cards?( at random)?$/i;
const LIFE = /^(loses?|gains?) (\d+|X) life$/i;
/** `x`: the X of the spell's own cost may be the number of cards drawn and of life. */
const actOf = (t: string, x: boolean): Step | undefined => {
  const draw = DRAWS.exec(t), discard = DISCARDS.exec(t), life = LIFE.exec(t), said = (draw ?? discard)?.[1] ?? life?.[2] ?? "", n = numberOf(said);
  if (x && said === "X" && discard === null) return { op: draw !== null ? "draw" : life![1]!.toLowerCase().startsWith("lose") ? "lose-life" : "gain-life", amount: { x: true } };
  if (n === undefined || n === 0) return undefined;
  if (draw !== null) return { op: "draw", amount: { fixed: n } };
  if (discard !== null) return { op: "discard", ...(discard[2] === undefined ? {} : { random: true as const }), amount: { fixed: n } };
  return { op: life![1]!.toLowerCase().startsWith("lose") ? "lose-life" : "gain-life", amount: { fixed: n } };
};
/** What each other player does, one card each. */
const OTHERS = /^each (?:other player|opponent) (draws|discards) a card$/i;
const HAND = "(?:all (?:the )?cards in )?(?:your|their) hand";
/** The counted numbers, whole; `after`: the count that a step before must have; `each`: every player does it; `of`: what the others must have done "this way" (`OTHERS`).
 *  CEILING: every opponent is taken to have a card to discard and a library to draw from, so what "each other player" did, each did: Syphon Mind draws three. The seats are three (owner 2026-11-29) and their hands are assumed at three cards or more (`opponentHandSize`). Measured 2026-12-25 over the corpus: 2 cards count it so (Syphon Mind, Cut a Deal), 26 slots of the 277 decks. */
const COUNTED: readonly { re: RegExp; op: Op; count: CountName; of?: "draws" | "discards"; after?: "hand" | "draw"; each?: true }[] = [
  { re: /^draws? cards equal to the number of opponents you have$/i, op: "draw", count: "opponents" },
  { re: /^draws? a card for each opponent you have$/i, op: "draw", count: "opponents" },
  { re: /^draws? a card for each card discarded this way$/i, op: "draw", count: "opponents", of: "discards" },
  { re: /^draws? a card for each (?:card drawn|opponent who drew a card) this way$/i, op: "draw", count: "opponents", of: "draws" },
  { re: new RegExp(`^discards? ${HAND}$`, "i"), op: "discard", count: "hand" },
  { re: /^draws? that many cards(?: (plus|minus) (one|two))?$/i, op: "draw", count: "discarded", after: "hand" },
  { re: /^draws cards equal to the greatest number of cards a player discarded this way$/i, op: "draw", count: "most-discarded", after: "hand", each: true },
  { re: /^draws? cards equal to the number of cards in (?:your|their) hand(?: (plus|minus) (one|two))?$/i, op: "draw", count: "hand" },
  { re: /^discards? a card for each card drawn this way$/i, op: "discard", count: "drawn", after: "draw" },
  { re: /^loses? (?:life equal to the number of cards in|1 life for each card in) (?:your|their) hand$/i, op: "lose-life", count: "hand" },
  { re: /^gains? (?:life equal to the number of cards in|1 life for each card in) (?:your|their) hand$/i, op: "gain-life", count: "hand" },
];
/** THE NUMBERS OF OUR BOARD, each phrase whole. "Creatures you controlled as you cast this spell" are the same ones: nothing of ours enters or leaves between. */
export const BOARD: readonly (readonly [string, BoardCount])[] = [
  ["the greatest power among creatures you control(?:led as you cast this spell)?", "greatest-power"],
  ["the greatest power among non-Human creatures you control", "greatest-power-nonhuman"],
  ["the power of target creature you control", "target-power"],
  ["the greatest mana value among permanents you control", "greatest-mana-value"],
  ["the greatest mana value among artifacts you control", "greatest-mana-value-artifact"],
  ["the greatest mana value among historic permanents you control", "greatest-mana-value-historic"],
  ["the (?:greatest )?mana value of a commander (?:you|they) own on the battlefield or in the command zone", "commander-mana-value"],
];
const BOARD_DRAWS: readonly { re: RegExp; op: Op; count: CountName; after?: undefined; of?: undefined; each?: undefined }[] = [
  ...BOARD.map(([phrase, count]) => ({ re: new RegExp(`^draws? cards equal to ${phrase}$`, "i"), op: "draw" as const, count })),
  { re: /^draws? a card for each Island you control$/i, op: "draw", count: "islands" },
];
/** "..., where X is <a number of our board>", before the end of the sentence or its ", then": what X is in the sentence. */
const WHERE = BOARD.map(([phrase, count]) => ({ re: new RegExp(`, where X is ${phrase}(?=$|, then )`, "i"), count }));
/** A count of what we control after its verb: the words before it, the act, what is said for each, and whether the noun follows "the number of". */
const TYPED: readonly { re: RegExp; op: Op }[] = [
  { re: /^draws? (?:(a|two|three) cards? for each |cards equal to the number of )/i, op: "draw" },
  { re: /^gains? (?:(\d{1,2}) life for each |life equal to the number of )/i, op: "gain-life" },
  { re: /^loses? (?:(\d{1,2}) life for each |life equal to the number of )/i, op: "lose-life" },
];
const WHERE_NUMBER = ", where X is the number of ";
/** "Target player draws X cards, where X is the number of creatures THEY control of the chosen type": the player is us, and so are they (Pact of the Serpent). */
const THEIRS = / they control(?= of the chosen type$)/;
type Kind = { count: SubjectFilter; times?: number };
const typedOf = (act: string, chosen: boolean): { op: Op; amount: Kind } | undefined => {
  for (const { re, op } of TYPED) {
    const m = re.exec(act), count = m === null ? undefined : typeCountOf(act.slice(m[0].length), chosen), each = m?.[1] === undefined ? 1 : numberOf(m[1])!;
    if (count !== undefined) return { op, amount: { count, ...(each === 1 ? {} : { times: each }) } };
  }
  return undefined;
};
const X_ACT = /^(draws? X cards|loses? X life|gains? X life|scry X)$/i;
const X_OP: Readonly<Record<string, Op>> = { d: "draw", l: "lose-life", g: "gain-life", s: "scry" };
/** The creature's own power, asked as it enters: at any other time it is not what the card prints, and "its" may be another's. */
const ITS_POWER = /^draws? cards equal to its power$/i;
const enters = (printed: string, names: readonly string[]): boolean => { const m = /^When (.+) enters, $/i.exec(printed); return m !== null && (/^this creature$/i.test(m[1]!) || names.includes(m[1]!)); };
/** What the step counts, or undefined for a fixed number. */
const counts = (s: Step): unknown => (s.amount !== undefined && "count" in s.amount ? s.amount.count : undefined);
const CHOOSES = /^choose a creature type$/i;
/** What a clause does beside its number that no reader of it plays: a pump of our creatures for the turn, or indestructible for the ones counted. The stored steps still name it (`op: other`), and the simulator lists it as not run (`SharedUnit.beside`). */
const BESIDE = /^(?:Creatures you control get \+\d+\/\+\d+|Those creatures gain indestructible) until end of turn$/;
const HOLDS = "each player who controls a permanent named ", DREW = "each player who drew a card this way ";
/** "Draws two cards, loses 2 life, then discards a card": the acts of a sentence, in order. */
const PARTS = /, then |, and |, | then | and /;

/** A sentence about other players only, whole: none of it is ours.
 *   - of a step that is ours, the player whose step it is is no opponent (Fevered Visions);
 *   - what an opponent who drew may not do to us (The Second Doctor);
 *   - "any number of target players" is none of them (Stonespeaker Crystal). */
const NOT_OURS: readonly ((s: string, ourStep: boolean) => boolean)[] = [
  (s, ourStep) => ourStep && /^If (?:the|that) player is (?:your|an) opponent\b/.test(s) && / deals \d+ damage to (?:that player|them|him or her)$/.test(s) && !/\byou\b/.test(s),
  (s) => s === "Each opponent who does can't attack you or permanents you control during their next turn",
  (s) => s === "Exile any number of target players' graveyards",
  // Foretold and the like: we cast from the hand alone (Lifestream's Blessing).
  (s) => s === "If this spell was cast from exile, you gain twice X life",
  // Snort: only the opponents who took the offer.
  (s) => /^Then [A-Z][^.]{1,40} deals \d+ damage to each opponent who discarded their hand this way$/.test(s),
];

const STEP = /^At the beginning of each player['’]s (draw step|end step|upkeep), (?:if (this [a-z]+) is untapped, )?/i;
const EVENT: Readonly<Record<string, string>> = { "draw step": "draw-step", "end step": "end-step", upkeep: "upkeep" };
/** A header of another kind, up to its comma. A name with a comma of its own is cut short, and what is left is no act. */
const HEADER = /^(?:when|whenever|at) [^,]*, /i;

/** Our share of the clause `text` (no reminder text, no limit sentence), or undefined. `plain`: the clause with what we do in words the residue check reads, under the header it printed; `header`: the trigger, where it is a step of each player's. `names`: the card's name, whole and short. */
export function ourShareOf(text: string, kind: "spell" | "activated" | "triggered", names: readonly string[]): { steps: Step[]; plain: string; header?: TriggerHeader; each?: true } | undefined {
  let t = text.trim(), header: TriggerHeader | undefined, printed = "";
  const step = kind === "triggered" ? STEP.exec(t) : null;
  if (step !== null) header = { events: [EVENT[step[1]!.toLowerCase()]!], ...(step[2] === undefined ? {} : { if: { kind: "untapped" as const, text: `${step[2]} is untapped` } }) };
  else if (kind === "triggered") { printed = HEADER.exec(t)?.[0] ?? ""; if (printed === "") return undefined; }
  t = t.slice(step?.[0].length ?? printed.length);
  if (!t.endsWith(".")) return undefined;
  const steps: Step[] = [];
  let whose: "each" | "target" | undefined, named = false, others: "draws" | "discards" | undefined, asked = false, typed = false, chosen = false, again = "";
  const aimed: Step[] = [];
  for (const said of t.slice(0, -1).split(". ")) {
    if (NOT_OURS.some((f) => f(said, step !== null))) { named = true; continue; }
    if (CHOOSES.test(said)) { if (chosen || steps.length > 0) return undefined; chosen = true; continue; }
    if (typed && BESIDE.test(said)) continue;
    // Blue Sun's Zenith: the spell itself, once what it does is done.
    if (kind === "spell" && steps.length > 0 && names.some((n) => said === `Shuffle ${n} into its owner's library`)) { steps.push({ op: "shuffle", object: "self", to: "library" }); again = `${said}.`; continue; }
    if (again !== "") return undefined;
    // What the offer of our own power brings: "You may draw cards equal to its power. If you do, discard two cards."
    const paid = /^If you do, (?!you )/.test(said) && steps.length === 1 && steps[0]!.may === true && counts(steps[0]!) === "own-power", x = WHERE.find((w) => w.re.test(said)), aims = chosen && /^Target player /.test(said) && THEIRS.test(said), at = said.indexOf(WHERE_NUMBER), xKind = x !== undefined || at < 0 ? undefined : typeCountOf((aims ? said.replace(THEIRS, " you control") : said).slice(at + WHERE_NUMBER.length), chosen);
    const told = paid ? said.slice(11) : said, sentence = xKind !== undefined ? told.slice(0, at) : x === undefined ? told : told.replace(x.re, "");
    let who: "each" | "target" | "that" | "you" | undefined, may = paid;
    for (const [i, part] of sentence.split(PARTS).entries()) {
      let act = i === 0 ? part.charAt(0).toLowerCase() + part.slice(1) : part, did = paid;
      const they = OTHERS.exec(act)?.[1]?.toLowerCase() as typeof others;
      if (they !== undefined) { if (others !== undefined || steps.length > 0 || step !== null) return undefined; others = they; named = true; continue; }
      // The one who holds the card named: we do, for it is our permanent's ability.
      for (const n of names) if (n !== "" && act.startsWith(`${HOLDS}${n} `)) act = `each player ${act.slice(HOLDS.length + n.length + 1)}`;
      if (may && act.startsWith(DREW)) { act = `each player ${act.slice(DREW.length)}`; did = true; }
      const says = WHO.find(([re]) => re.test(act));
      if (says !== undefined) { act = act.replace(says[0], ""); who = says[1]; }
      // An act with nobody named is ours: "Draw a card."
      else if (i === 0) who = "you";
      if (step !== null && who !== "that") return undefined;
      if (who === "each" || who === "target") { if (whose !== undefined && (whose !== who || (who === "target" && says !== undefined))) return undefined; whose = who; named = true; }
      if (who === "that") { if (step === null && whose !== "target") return undefined; named = true; }
      const asks = act.startsWith("may ") && (who === "each" || who === "you") && says !== undefined;
      if (asks) act = act.slice(4);
      const xAct = x === undefined && xKind === undefined ? undefined : X_ACT.exec(act)?.[1];
      const by: (typeof COUNTED)[number] | undefined = COUNTED.find((c) => c.re.test(act)) ?? BOARD_DRAWS.find((c) => c.re.test(act)) ?? (ITS_POWER.test(act) && enters(printed, names) ? { re: ITS_POWER, op: "draw", count: "own-power" } : xAct === undefined || x === undefined ? undefined : { re: X_ACT, op: X_OP[xAct.charAt(0).toLowerCase()]!, count: x.count });
      // A number of permanents of ours is ours to count, for what we do ourselves and are not asked. (The Islands have a name of their own.)
      const ofKind = xAct !== undefined && xKind !== undefined ? { op: X_OP[xAct.charAt(0).toLowerCase()]!, amount: { count: xKind } } : by === undefined ? typedOf(act, chosen) : undefined;
      if (ofKind !== undefined) { if (step !== null || others !== undefined || (who !== "you" && !(aims && who === "target")) || asks || may) return undefined; steps.push(ofKind); asked = true; typed = true; continue; }
      if (asks && who === "you" && by?.count !== "own-power") return undefined;
      if (by !== undefined) {
        // Each player counts their own hand, and we ours; the opponents are ours alone to count.
        const theirs = /\bthe(?:ir|y)\b/i.test(act) || by.each === true;
        if (step !== null || by.of !== others || (who === "each" ? !(theirs || by.after !== undefined) : who !== "you" || theirs) || (who === "each" && by.count === "opponents")) return undefined;
        if (by.after !== undefined && !steps.some((x) => (by.after === "draw" ? x.op === "draw" : x.op === "discard" && counts(x) === "hand"))) return undefined;
        // Thrown away before anything else: what is drawn after it is what the card is for.
        if (by.op === "discard" && by.count === "hand" && steps.length > 0) return undefined;
        asked = true;
      }
      const m = xAct === undefined ? by?.re.exec(act) : undefined, plus = m?.[1] === undefined ? undefined : numberOf(m[2]!)! * (m[1].toLowerCase() === "minus" ? -1 : 1);
      const s: Step | undefined = by === undefined ? actOf(act, kind === "spell" && x === undefined && xKind === undefined) : { op: by.op, amount: { count: by.count, ...(plus === undefined ? {} : { plus }) } };
      if (s === undefined) return undefined;
      // "Each player may draw a card, then each player who drew a card this way gains 1 life": the life is part of the same choice, and any other act after a "may" is not told apart from it.
      // "May discard their hand and draw five cards" is one offer: the verb of its second half is the bare one.
      const offer = kind !== "triggered" && asks && s.op === "discard" && counts(s) === "hand", taken = may && !asks && steps.length === 1 && steps[0]!.op === "discard" && s.op === "draw" && /^draw /i.test(act);
      if (asks ? s.op !== "draw" && !offer : may && !did && !taken) return undefined;
      if (asks) may = true;
      if (may) s.may = true;
      steps.push(s);
      if (whose === "target" && who !== "you") aimed.push(s);
    }
  }
  // A hand thrown away for nothing, or life for what is in it, is no clause of cards; what ends with an offer half made is none either.
  if (asked && !typed && !steps.some((s) => s.op === "draw")) return undefined;
  // A creature type is chosen for a count and nothing else.
  if (chosen && !typed) return undefined;
  if (!(named || asked) || (others !== undefined && !asked) || steps.length === 0) return undefined;
  const cards = (op: string): number => aimed.reduce((n, s) => n + (s.op === op ? (s.amount !== undefined && "fixed" in s.amount ? s.amount.fixed : 3) : 0), 0);
  if (aimed.length > 0 && (cards("draw") === 0 || cards("discard") > cards("draw")) && !aimed.every((s) => s.op === "gain-life")) return undefined;
  const words = steps.filter((s) => s.op !== "shuffle").map((s) => { const n = s.amount !== undefined && "fixed" in s.amount ? s.amount.fixed : 3, own = s.op === "draw" ? `draw ${n} cards` : s.op === "scry" ? `scry ${n}` : s.op === "discard" ? `discard ${n} cards${s.random === true ? " at random" : ""}` : `${s.op === "lose-life" ? "lose" : "gain"} ${n} life`; return s.may === true ? `you may ${own}` : own; });
  return { steps, plain: `${step === null ? printed : "At the beginning of your upkeep, "}${words.join(", then ")}.${again === "" ? "" : ` ${again}`}`, ...(header === undefined ? {} : { header }), ...(whose === "each" && steps.some((s) => s.op === "discard" && counts(s) === "hand") ? { each: true as const } : {}) };
}

/** THE MODE OF A "CHOOSE ONE" THAT DRAWS BY A NUMBER OF OUR BOARD ("Choose one — Draw cards equal to the greatest power among non-Human creatures you control. / ... get +3/+3"): its reading and its place among the modes, or undefined when none or more than one does. The mode is ours to choose (CR 700.2a), and the one that draws is taken (owner 2026-12-25), so the others need not be read. A spell or an activated ability alone; a fixed number is the modes' own to say. */
export function drawingMode(choice: { choose: number; upTo?: true; min?: 1 }, texts: readonly string[], kind: string, names: readonly string[]): (ReturnType<typeof ourShareOf> & { mode: number }) | undefined {
  if (choice.choose !== 1 || choice.upTo === true || choice.min !== undefined || (kind !== "spell" && kind !== "activated")) return undefined;
  const read = texts.flatMap((t, mode) => { const r = ourShareOf(t, kind, names); return r !== undefined && r.steps.some((s) => s.op === "draw" && BOARD_DRAWS.some((b) => b.count === counts(s))) ? [{ ...r, mode }] : []; });
  return read.length === 1 ? read[0] : undefined;
}
