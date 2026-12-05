/** WHICH CARDS CARRY AN ANSWER KIND (rebuild unit 4.2, #1959; spec D1 P5). The no-opponents preset never casts an answer: nothing is there to answer.
 *
 *  THE ENGINE'S OWN MARKS, not a new reading of the text. The kinds are the answer list of the spec (section 5): the build roles that are answers --
 *  targeted removal, stack interaction (a counter, stack theft), board wipe, graveyard hate, and stax (soft stax and tax) -- and the page-level interaction
 *  kinds of `interaction-kind.ts` (theft, fog, bounce, phasing). Burn and protection are NOT here: burn is a plain damage spell as far as this list goes (its
 *  role does not say it answers a permanent). PROTECTION is its own group (P6), returned beside the answers, never inside them.
 *
 *  NAMES, because that is what the build roles report. Whether the card is an instant or a sorcery, and so held, is the caller's question (owner 2026-11-29:
 *  a permanent with an answer ability is cast as a permanent and its answer goes unused). */
import { detectBuildCategories, type BuildCategory } from "../build.js";
import { interactionKinds } from "../interaction-kind.js";
import type { DeckCard } from "../types.js";

export const ANSWER_ROLES: readonly BuildCategory[] = ["targetedRemoval", "stackInteraction", "boardWipe", "graveyardHate", "stax"];

/** THE TWO SETS, kept apart (D1 P5, P6): the answers, and the protection of your own pieces, which is its own group. Both are held under the no-opponents preset and both count in the do-nothing series (b), which tells them apart.
 *  A name in both is an answer. */
export interface HeldKinds { answers: Set<string>; protection: Set<string> }

export function answerNames(deck: readonly DeckCard[]): HeldKinds {
  const answers = new Set<string>();
  const roles = detectBuildCategories([...deck]);
  for (const role of ANSWER_ROLES) for (const name of roles.get(role) ?? []) answers.add(name);
  for (const dc of deck) if (interactionKinds(dc).length > 0) answers.add(dc.card.name);
  const protection = new Set([...(roles.get("protection") ?? [])].filter((n) => !answers.has(n)));
  return { answers, protection };
}
