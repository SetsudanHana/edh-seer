import type { Ability, SubjectFilter } from "@edh-seer/tagger";

/** IS THIS SACRIFICE YOUR OWN COST? (#1805, owner ruling 2026-11-24: "it is not an answer it is part of the cost of the spell".) Derive files "Each foe sacrifices an artifact or enchantment" (Pir's Whim), "that creature's controller sacrifices" (Maarika), "unless they sacrifice" (Torment of Venom)
 *  and "Sacrifice them" (Devastating Onslaught's own copies) as a sacrifice of `control: "you"`, so the control says nothing. What does:
 *   - an ACTIVATION COST pays it (`payment.sacrifice` names the same types): the structural signal, read first;
 *   - a victim's option (`victimMay`, "unless they sacrifice") is never your cost. (A `token` subject is NOT read: "an artifact, enchantment, or token" and "Sacrifice them" both derive `token: true`; the printed words tell them apart);
 *   - a COUNT of "nonland permanent" (`notType`) is no named "X or Y", ruled or not;
 *   - the rest (an additional cost, "you may sacrifice", Kicker) have NO derived signal on the ability (the on-cast ability carries no cost), so the printed words decide: the sentence must hold a bare "sacrifice" in the imperative or after "you may" / an
 *     additional cost / Kicker. Third person ("sacrifices") is another player's, and a pronoun ("them", "it") is a thing already named.
 *  CEILING: the printed-words test is per card, not per sentence: a card with both an edict and a cost of the same types is read by its cost.
 *  The derive's control misread ("each foe sacrifices" as `you`) is the root cause and is NOT changed here. */
const OWN_PRINTED = /\badditional cost[^.]{0,200}?\bsacrifice\b|\bkicker\s*—\s*sacrifice\b|\byou may sacrifice\b|\b(?:by|and) sacrificing (?:an?|another|one|two|three|x|any number of)\b|(?:^|\n|[.:,—]\s*|\bthen |\bunless you |\bor |\band )sacrifice (?:an?|another|one|two|three|x|any number of)\b/i;

const typesOf = (s: Partial<SubjectFilter> | undefined): string[] => (Array.isArray(s?.type) ? [...s!.type] : s?.type ? [s.type] : []).sort();

export function ownSacrificeCost(a: Ability, e: { subject: SubjectFilter; victimMay?: boolean }, oracleText: string | undefined, allowNotType = false): boolean {
  const s = e.subject;
  if (s.control !== "you" || s.self === true || (s.notType !== undefined && !allowNotType) || e.victimMay === true) return false;
  const want = typesOf(s).join();
  if (a.payment?.sacrifice?.some((x) => typesOf(x.subject as SubjectFilter).join() === want)) return true;
  return OWN_PRINTED.test(oracleText ?? "");
}

/** NO SINGULAR THIRD-PERSON "sacrifices it": "Target permanent's controller sacrifices IT" (Reweave) names a target's permanent and is the polymorph's real outlet, so it is not read. The plural third person ("sacrifice them") does match, harmlessly: City in a Bottle ("their controllers sacrifice them") is owner-ruled, and
 *  Vaevictis Asmadi ("Those players sacrifice those permanents") is no polymorph and had no fodder edges.
 *  A SACRIFICE OF NOTHING BUT THE TOKENS THE CARD MADE ITSELF IS NO OUTLET (#1821, the single-type sibling of #1805). "Create a token that's a copy of another target creature ... Sacrifice IT at the beginning of the next end step" (Saheeli, the Sun's Brilliance; Kiki-Jiki, Mirror Breaker,
 *  Molten Duplication, Harried Dronesmith's Thopter) sacrifices a back-reference, the permanent the card just made, so no outside permanent feeds it. Derive files it as a `sacrifice {control: you, type: creature}` all the same. Read off the printed words, as `ownSacrificeCost` is: the card
 *  sacrifices a pronoun or a "that creature" and prints NO own-cost sacrifice (the activation payment, an additional cost, "you may sacrifice a ...", ...). A card that also has a real outlet is read by it (`ownSacrificeCost`), as #1805 reads a card with both an edict and a cost.
 *  CEILING: the test is CARD-LEVEL, not per sentence. The cards that print a back-reference sacrifice BESIDE a real outlet (a class sacrifice such as "sacrifice a creature" or a cost `ownSacrificeCost` reads: 24 corpus cards, e.g. Tempestra, Dame of Games; Foot Chopper; Gorbag of Minas Morgul) keep the outlet for the whole card, so their back-reference ability keeps a false outlet too. */
const BACK_REFERENCE_SACRIFICE = /\bsacrifice (?:it|them|that (?:creature|token|permanent|artifact|land)|those (?:creatures|tokens|permanents|lands|artifacts)|the (?:creature|token|permanent))\b/i;
const CLASS_SACRIFICE = /\bsacrifices? (?:an?|another|one|two|three|four|five|six|seven|eight|nine|ten|x|any number of|up to|all|each|half|that many)\b/i;
export function sacrificesOnlyItsOwnTokens(a: Ability, e: { subject: SubjectFilter; victimMay?: boolean }, oracleText: string | undefined): boolean {
  if (a.payment?.sacrifice?.length) return false;
  const text = oracleText ?? "";
  // ANY OTHER SACRIFICE OF A CLASS the card prints ("sacrifice five lands" in Jokulmorder's unless clause, "sacrifice a nontoken Elemental", a number, "all", "half") may be a real cost `OWN_PRINTED` does not list: the card is left as it was.
  return BACK_REFERENCE_SACRIFICE.test(text) && !CLASS_SACRIFICE.test(text) && !ownSacrificeCost(a, e, text, true);
}
