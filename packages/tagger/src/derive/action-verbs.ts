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

/** A put's state ("put it onto the battlefield tapped") and a permanent's own ("This land enters tapped"). */
export const PUT_TAPPED = /\b(?:onto the battlefield|enters(?: the battlefield)?|enter(?: the battlefield)?) tapped\b/i;
export const ENTERS_TAPPED = /\benters(?: the battlefield)? tapped\b/i;

/** WHICH OF A CLAUSE'S ACTIONS ARE NOT STEPS (shared by the engine census and the card form's units). `verbs` are the clause's action verbs after `VERB_ALIAS`, `objects` their object text, in record order;
 *  `costActions` are the verbs the clause's own cost performs (`Clause.costActions`). An index in `gone` is
 *   (1) a cost verb: the cost is paid, not performed, and the card form carries it as `Unit.cost` (each cost verb takes the first action with that verb);
 *   (2) the `tap` of a put's state ("put it onto the battlefield tapped"): `tapState` says so, and the put carries `state.tapped`; keyed on the printed words, whatever the put's object, never a tap of "target / all / each / every";
 *   (3) the bare `tap it` of "This land enters tapped" (the land's own replacement).
 *  `costRepeated` says a cost verb was found among the actions: derive stores a cost's verb as an action and an ability too. */
export function settleCost(verbs: readonly string[], objects: readonly string[], costActions: readonly string[], text: string): { gone: ReadonlySet<number>; costRepeated: boolean; tapState: boolean } {
  const gone = new Set<number>();
  let costRepeated = false, tapState = false;
  for (const c of costActions) {
    const want = VERB_ALIAS[c] ?? c;
    const i = verbs.findIndex((v, k) => !gone.has(k) && v === want);
    if (i >= 0) { gone.add(i); costRepeated = true; }
  }
  const puts = verbs.some((v, k) => !gone.has(k) && (v === "put" || v === "return" || v === "create" || v === "search"));
  if (puts && PUT_TAPPED.test(text)) {
    for (let i = verbs.length - 1; i >= 0; i--) if (!gone.has(i) && verbs[i] === "tap" && !/^(?:target|all|each|every)\b/i.test(objects[i] ?? "")) { gone.add(i); tapState = true; }
  } else if (ENTERS_TAPPED.test(text)) {
    for (let i = verbs.length - 1; i >= 0; i--) if (!gone.has(i) && verbs[i] === "tap" && /^(?:it|this|~|them)\b/i.test(objects[i] ?? "")) gone.add(i);
  }
  return { gone, costRepeated, tapState };
}
