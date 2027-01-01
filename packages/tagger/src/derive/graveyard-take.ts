/** A CARD OF OUR GRAVEYARD BACK TO OUR HAND, or to the top of our library, in words the residue check cannot place (#1993; `Unit.counted`, beside the reasons the unit keeps, as `library-take.ts` reads a card of the library): "return target creature card from your graveyard to your hand", "return up to two target land cards ...", "return all enchantment cards ...", "mill three cards, then you may return a creature or land card ...", "put target creature card from your graveyard on top of your library".
 *  One step says which cards (`Step.back`), and the step itself whether they are targets and whether there may be none (`target`, `upTo`; CR 601.2c, 115.6). "You may" is the step's `may`.
 *  THE EFFECT IS READ WHOLE OR NOT AT ALL, and only of our own graveyard: a card picked at random or by another player, an X, any player's graveyard, a card that must share or count something, the card itself ("return this card"), and a second sentence about the card returned leave the clause as it was. */
import type { GraveyardTake, Step } from "../schema.js";
import { beside, cardClass, CHOOSES, N, NUMBER, re, usesType, WITH } from "./library-take.js";

const CARDS = `(?:(up to )?(?:(one or two|all|any number of)|${N}) )?((?:up to one )?(?:an)?other )?(target )?((?:.+? )?cards?${WITH}) from your graveyard`;
const BACK = re(`return ${CARDS} to your hand`), TOP = re(`put ${CARDS} on top of your library`), MILLED = re(`mill ${N} cards?, then (.+)`);
const DRAW = re(`draw ${N} cards?`);
/** Grave Sifter: what we do of it. The type is ours to choose, and so is the number, which is all of them. */
const EACH = re("each player chooses a creature type and returns any number of cards of that type from their graveyard to their hand");
/** The one step the sentence says, or undefined. */
function backOf(text: string, chosen: boolean): Step | undefined {
  if (EACH.test(text)) return { op: "return", from: "graveyard", to: "hand", back: { of: [{ control: "you", token: null, chosenType: true, chosenKind: "creature-type" }], n: "all" } };
  const said = text.replace(/^you may /i, ""), may = said !== text;
  const hand = BACK.exec(said), m = hand ?? TOP.exec(said);
  if (m === null) return undefined;
  const word = m[2]?.toLowerCase(), number = m[3] === undefined ? undefined : NUMBER[m[3].toLowerCase()]!, other = m[4]?.toLowerCase(), target = m[5] !== undefined, kinds = cardClass(m[6]!, chosen);
  // "An artifact", "another card", "target card" and "other target card" each say one; "cards" alone says no number.
  if (kinds === undefined || (word === undefined && number === undefined && other === undefined && !target)) return undefined;
  const upTo = m[1] !== undefined || word === "any number of" || other?.startsWith("up to") === true, n = word === "one or two" ? 2 : word !== undefined ? "all" as const : number ?? 1;
  const back: GraveyardTake = { ...(kinds.length === 0 ? {} : { of: kinds }), n, ...(target && !upTo && word === undefined && typeof n === "number" && n > 1 ? { least: n } : {}), ...(other === undefined ? {} : { other: true as const }) };
  return { op: hand === null ? "put" : "return", from: "graveyard", to: hand === null ? "library" : "hand", ...(hand === null ? { position: "top" as const } : {}), ...(target ? { target: true as const } : {}), ...(upTo ? { upTo: true as const } : {}), ...(may ? { may: true as const } : {}), back };
}

/** With the condition a trigger states right after its event (CR 603.4): `units.ts` reads it from the words kept here and puts it in the reading's header, or the clause is not read. */
const HEADER = /^(?:when|whenever|at) [^,]*, (?:if [^,]*, )?/i;
/** The reading of the clause `text`, or undefined: as `libraryTakeOf` gives it. */
export function graveyardTakeOf(text: string, kind: "spell" | "activated" | "triggered", chosen = false): { steps: Step[]; plain: string; as: Step[] } | undefined {
  const t = text.trim(), head = kind === "triggered" ? HEADER.exec(t)?.[0] : "";
  if (head === undefined || !t.endsWith(".")) return undefined;
  const steps: Step[] = [], as: Step[] = [], words: string[] = [];
  let read = false;
  const all = t.slice(head.length, -1).split(". "), now = CHOOSES.test(all[0]!), typed = chosen || now;
  for (const said of now ? all.slice(1) : all) {
    const draw = DRAW.exec(said), other = draw === null ? beside(said) : { op: "draw" as const, amount: { fixed: NUMBER[draw[1]!.toLowerCase()]! } };
    if (other !== undefined) { steps.push(other); as.push(other); words.push(said); continue; }
    const mill = MILLED.exec(said), back = read ? undefined : backOf(mill === null ? said : mill[2]!, typed);
    if (back === undefined) return undefined;
    read = true;
    if (mill !== null) steps.push({ op: "mill", amount: { fixed: NUMBER[mill[1]!.toLowerCase()]! } });
    steps.push(back);
    as.push({ op: "draw", amount: { fixed: 1 } });
    words.push("draw a card");
  }
  return read && (!now || usesType(steps)) ? { steps, plain: `${head}${words.join(". ")}.`, as } : undefined;
}
