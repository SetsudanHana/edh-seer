/** WHICH CARDS CARRY AN ANSWER KIND (rebuild unit 4.2, #1959; spec D1 P5). The no-opponents preset never casts an answer: nothing is there to answer.
 *
 *  THE ENGINE'S OWN MARKS, not a new reading of the text. The kinds are the answer list of the spec (section 5): the build roles that are answers --
 *  targeted removal, stack interaction (a counter, stack theft), board wipe, graveyard hate, and stax (soft stax and tax) -- and the page-level interaction
 *  kinds of `interaction-kind.ts` (theft, fog, bounce, phasing). Burn and protection are NOT here: burn is a plain damage spell as far as this list goes (its
 *  role does not say it answers a permanent), and protection is its own group (P6), which the brief of this unit does not hold.
 *
 *  NAMES, because that is what the build roles report. Whether the card is an instant or a sorcery, and so held, is the caller's question (owner 2026-11-29:
 *  a permanent with an answer ability is cast as a permanent and its answer goes unused). */
import { detectBuildCategories, type BuildCategory } from "../build.js";
import { interactionKinds } from "../interaction-kind.js";
import type { DeckCard } from "../types.js";

export const ANSWER_ROLES: readonly BuildCategory[] = ["targetedRemoval", "stackInteraction", "boardWipe", "graveyardHate", "stax"];

export function answerNames(deck: readonly DeckCard[]): Set<string> {
  const out = new Set<string>();
  const roles = detectBuildCategories([...deck]);
  for (const role of ANSWER_ROLES) for (const name of roles.get(role) ?? []) out.add(name);
  for (const dc of deck) if (interactionKinds(dc).length > 0) out.add(dc.card.name);
  return out;
}
