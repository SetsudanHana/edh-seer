/** WHAT ONLY THE FORK READS (rebuild unit D, #1993). These helpers lived in `goldfish.ts` beside `simulate`; once D deleted the options-on path from `simulate` (the plain step, the discard to seven, the held answers, the counters) nothing frozen reaches them, so they moved here, with no change of behaviour: `manaFloats`, the two test hooks (`boardMemoCheck`, `heldUpCheck`), the two held-card readings
 *  (`HELD_PAYS_FROM_RESERVE`, `RITUAL_NOT_PAYABLE_ALONE`), `bottomingIndex` (the discard's order; the mulligan's own bottom is the same rule, written inline in `simulate`) and the unread-card reading (`isUnreadCard`, `unreadVanilla`). */
import type { ManaLine } from "@edh-seer/tagger";
import type { DeckCard } from "../../types.js";
import { isLoyaltyAbility, isPhaseTrigger } from "../../mana-lines.js";
import { perUse, playableLines, tapOnly, type TapBonus } from "../../goldfish.js";
import { PAY_COLORLESS } from "../pay-ledger.js";

/** MANA THAT FLOATS: the line that sets the source's priced amount is a planeswalker's loyalty ability (main phase only, CR 606.3) or a phase trigger (made at the beginning of a main phase, upkeep or end step: Hulking Raptor, Chaos Moon, Go-Shintai), so the mana empties at the end of that step or phase (CR 106.4) and is never held up.
 *  MIRRORS `manaOutput`'S PRICING, not a new rule: the lines it prices are the paying lines that are tap-only and have a fixed amount above 0 (or a scaling floor of 2 or more), and the amount is the best of them. The source floats if every paying line is floating, or if the best priced FLOATING line beats the best priced line that is not
 *  (a tie goes to the tap, which stands). Coalition Relic prices at 1 from its {T} line (its charge line has no fixed amount), so it does not float; Hulking Raptor has only a phase line, so it does.
 *  Read by `heldManaUp` only (it marks the slot `floats`, under `castPlainSpells` only); `manaOutput` and every frozen reader are untouched. */
export function manaFloats(dc: DeckCard, deck?: readonly DeckCard[], perGame = false): boolean {
  const pays = playableLines(dc, deck, perGame).filter((l) => l.source === "activated" || l.source === "static-grant" || l.source === "aura-trigger" || isPhaseTrigger(l));
  if (pays.length === 0) return false;
  const floating = (l: ManaLine): boolean => isLoyaltyAbility(l) || isPhaseTrigger(l);
  if (pays.every(floating)) return true;
  const priced = pays.filter((l) => tapOnly(l) && (l.amount.fixed !== null ? l.amount.fixed > 0 : perUse(l) >= 2));
  const best = (xs: ManaLine[]): number => Math.max(0, ...xs.map(perUse));
  return best(priced.filter(floating)) > best(priced.filter((l) => !floating(l)));
}

/** IS THE SOURCE'S MANA A LOYALTY ABILITY (CR 606.3: main phase, empty stack, once a turn per planeswalker)? The same reading as `manaFloats`, narrowed: a source that floats, has a loyalty line among its paying lines and no phase trigger among them. A walker's mana floats because of its loyalty line, so for a walker this is `manaFloats` and a loyalty line; a card with both a loyalty line and a phase trigger is left unmarked.
 *  Read by `compile.ts` into `ManaAbility.limits`; nothing in the fork's pricing reads it (the amount is priced once a turn already, which is the once-per-turn limit). */
export function loyaltyMana(dc: DeckCard, deck?: readonly DeckCard[], perGame = false): boolean {
  const pays = playableLines(dc, deck, perGame).filter((l) => l.source === "activated" || l.source === "static-grant" || l.source === "aura-trigger" || isPhaseTrigger(l));
  return pays.some(isLoyaltyAbility) && !pays.some(isPhaseTrigger) && manaFloats(dc, deck, perGame);
}

/** TEST HOOK: when `on`, the ledger's board memo is checked against a fresh build on every hit (see `ledgerBoard`). Off in every product call. */
export const boardMemoCheck = { on: false };

/** TEST HOOK (`heldManaUp`): when `on`, the hand it counts is checked against the hand the next cleanup makes (it throws on a difference), and every held card the end-of-turn count calls payable is checked against the mana of the untapped permanents alone, summed from the game's own lands, rocks and dorks and what the tap bonuses add to them (`tapBonusMana`; its total cost may not exceed it) and the game throws if not; `checked` counts the payable cards seen, `cleanups` the hands compared with the next cleanup's, `peeked` the end-step cards counted and `discarded` the cards the cleanup cut, so a test can show its deck reached the case. Off in every product call. */
export const heldUpCheck = { on: false, checked: 0, cleanups: 0, peeked: 0, discarded: 0, /** Sources left out of that mana because they are tapped: by an ability, or as they entered (added up over the payable cards). */ tapped: 0, /** The mana the tap bonuses added to that sum (added up over the payable cards). */ bonus: 0, /** The check sees every such card cost this much more, so that a test can show it throws one mana above the sum. */ over: 0 };
/** WHAT THE TAP BONUSES ON THE BATTLEFIELD ADD to these sources, each tapped once: one mana for every source a bonus names, however much the source makes (CR 605.1b). For `heldUpCheck`, and its own reading: the sources and the bonuses are the permanents', and the payment board is not asked. */
export function tapBonusMana(sources: readonly { kind: "land" | "rock" | "dork"; mana: number; colors: number; typeLine?: string; everyLandType?: boolean }[], bonuses: readonly TapBonus[]): number {
  const adds = (b: TapBonus, x: (typeof sources)[number]): boolean => x.mana > 0 && (b === "creature" ? x.kind === "dork" : b === "colorless" ? (x.colors & PAY_COLORLESS) !== 0 : x.kind === "land" && (x.everyLandType === true || (x.typeLine ?? "").toLowerCase().split(/[^a-z]+/).includes(b.slice(5))));
  return bonuses.reduce((n, b) => n + sources.filter((x) => adds(b, x)).length, 0);
}

type Said = "planned" | "order" | "reserve" | "cost" | "few" | "refused";
/** WHY THE TURN LEFT A CARD IT COULD PAY FOR NOW (`AfterPlay.left`). `had`: it was there at the choice; `said`: what the choice said of it; `couldPay`: whether it could be paid for then beside what was chosen, undefined where that was not asked; `keptLess`: less mana is kept for the held cards now; `heldGone`: one of them has left the hand; `moreMana`: the turn makes more. Only a card that could not be paid for then waited for the mana. */
export function whyLeft(x: { had: boolean; said: Said | undefined; couldPay: boolean | undefined; keptLess: boolean; heldGone: boolean; moreMana: boolean }): Said | "drawn" | "cheaper" | "mana" | "payable" | "unasked" {
  if (!x.had) return "drawn";
  if (x.said === "reserve" && x.keptLess) return x.heldGone ? "reserve" : x.moreMana ? "mana" : "cheaper";
  if (x.said === undefined || x.said === "refused" || x.said === "reserve") {
    if (x.couldPay === true) return "payable";
    if (x.couldPay === false && x.moreMana) return "mana";
    return x.said === undefined ? "unasked" : "refused";
  }
  return x.said;
}

/** WHICH MANA A HELD CARD MAY BE PAID FROM (spec D1 3.4; owner ruling 2026-11-29, Q3 option A; confirmed by the owner 2026-12-05, "answers can use the reserve"): the reserve is held FOR a held answer or protection spell, so it is payable from every untapped source and the hold-up does not apply to it. A card that is not held is payable only from what the hold-up leaves.
 *  Flip to `false` to make a held card obey the hold-up as well. This is the one place the reading lives. */
export const HELD_PAYS_FROM_RESERVE = true;

/** A RITUAL IS NOT A PAYABLE THING BY ITSELF for the do-nothing series (owner 2026-12-05: a ritual is used only when its mana is used). Ritual mana is spent ONLY in the plain step (`castPlainSpells`); the accelerant, fixer, draw, tutor, engine and investment steps are paid from board mana alone (the commander in the command zone is a candidate of the plain step since unit 4.5e, so a ritual may pay for it there).
 *  So a ritual in hand makes a turn payable in exactly two ways: (1) it lets a PLAIN spell be cast -- then the turn is a play and the plain step has counted it; (2) its mana, added to the board's, would pay a non-held card that is NOT a plain spell (accelerant, fixer, draw, tutor), an activation or investment the sim reads, which the sim
 *  does not do: a policy gap (a separate issue), so the turn goes to the residual and `doNothingOther` names "Ritual -> card" ("A + B -> card" for a chain). A commander a ritual pays for is cast by the plain step (unit 4.5e): a play, not a gap.
 *  THE SEARCH MATCHES THE PLAIN STEP'S: every set of the net-gain rituals in hand (smallest first) and, through `orderedPayable`, every order of a set -- each ritual paid from the board and the mana the ones before it made, the target last against the board and all it made, the hold-up left as for any non-held card --
 *  which is how `burstFits` asks it of the commander and how the plain step prices several rituals. Rituals in hand are few, and the plain step's own subset enumeration has no other bound.
 *  A ritual that was CAST is a play and was payable alone, so `doNothingPayable` counts it payable on that turn. Set the flag to `false` to count every ritual in hand as payable alone (it then lands in the residual). */
export const RITUAL_NOT_PAYABLE_ALONE = true;

/** WHICH CARD LEAVES A HAND, in the mulligan's bottoming order (owner 2026-08-23; the second mulligan's London bottom, and from unit 4.2 the discard to seven at cleanup, owner 2026-11-29; CR 402.2, 514.1): a land when the hand
 *  holds five or more lands, else the costliest nonland, the first of equals. Never negative: an all-land hand under five does not occur, and index 0 is what the mulligan always took. */
export function bottomingIndex(hand: readonly { isLand: boolean; manaValue: number }[]): number {
  let out = hand.filter((c) => c.isLand).length >= 5 ? hand.findIndex((c) => c.isLand) : -1;
  if (out < 0) {
    for (let i = 0; i < hand.length; i++) {
      if (!hand[i]!.isLand && (out < 0 || hand[i]!.manaValue > hand[out]!.manaValue)) out = i;
    }
  }
  return Math.max(0, out);
}

/** AN UNREAD CARD (rebuild unit 4.5d, #1982; spec D1 P16): `DeckCard.tags` is null, so nothing says what the card does. */
export const isUnreadCard = (dc: DeckCard): boolean => dc.tags === null;

/** THE VANILLA READING OF AN UNREAD CARD, under `castPlainSpells` only. Several readers in this module take a fact straight off the printed text (`classifyLand`'s tapped clause, `manaOutput`'s bounce, `isEveryLandType`, `tapBonusOf`, `fetchMaskOf`, `fetchUntapsOf`, `investCost`,
 *  `ritualLine`'s additional-cost test, the frozen goldfish's tutor graveyard test, `gate.ts`'s initiative) or off a Scryfall field (`attackOf`'s infect keyword), and a card with no tags is one the engine has not read: whatever its text says, it is a plain spell for its printed cost. So the card the simulation reads
 *  has no text -- on the card or on its faces -- and no infect; its name, type line, cost, mana value, power and layout are the printed characteristics a vanilla card has. The sources that are tags (`manaLines`, `landFetch`, `abilities`, `staticFixer`) are null already.
 *  An unread LAND keeps the intrinsic ability its basic land types give it (CR 305.6): `colourSourceColours` reads them off the type line. */
export function unreadVanilla(dc: DeckCard): DeckCard {
  if (!isUnreadCard(dc)) return dc;
  const { producedMana: _p, ...card } = dc.card;
  return { ...dc, card: { ...card, oracleText: "", keywords: (card.keywords ?? []).filter((k) => k.toLowerCase() !== "infect"), ...(card.faces ? { faces: card.faces.map((f) => ({ ...f, oracleText: "" })) } : {}) } };
}
