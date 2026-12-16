/** THE ACTION-VERB TABLES the card form's `Step.op` and the engine census (`matcher/src/sim/clause-census.ts`) both read, moved here verbatim from the census (CF1) so there is one copy: the census sits in
 *  the matcher, which depends on the tagger, so the shared tables live on this side. A stored verb is an ACTION verb after `VERB_ALIAS`; an emit (a `""` ability's event name) is an action only where
 *  `EMIT_ACTION` names it, or where no action in the clause explains it (`EMIT_CAUSES`). */

/** Stored verbs that are one covered verb under another name. */
export const VERB_ALIAS: Readonly<Record<string, string>> = { investigate: "create", "create-token": "create", exiled: "exile" };
/** Verbs that are no action at all. */
export const NO_ACTION: ReadonlySet<string> = new Set(["none"]);

/** An emit is EVENT NOISE when an action in the clause explains it (a sacrifice emits `dies`, a put emits `enters`): then it is no action of its own. Unexplained, it is the action. */
export const EMIT_CAUSES: Readonly<Record<string, readonly string[]>> = {
  dies: ["sacrifice", "destroy", "damage", "fight", "lose-life"],
  enters: ["put", "return", "create", "search", "investigate", "amass", "populate", "copy", "reanimate"],
  leaves: ["return", "exile", "sacrifice", "put", "destroy", "bounce"],
  "counter-added": ["add-counter", "proliferate"],
  "counter-removed": ["remove-counter", "proliferate"],
  draw: ["connive", "explore", "loot", "rummage"],
  discard: ["connive", "loot", "rummage"],
};
/** An emit that names a covered action by another name. */
export const EMIT_ACTION: Readonly<Record<string, string>> = { "create-token": "create", exiled: "exile" };
