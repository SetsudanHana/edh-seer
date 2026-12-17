/** One encoding per fact, settled in code after extraction.
 *
 *  Measurement said half of all residual drift between two identical runs was not the model
 *  disagreeing about what a card does — it was two spellings of the same thing. A rule belongs here
 *  only when it settles a fact the model was never entitled to choose:
 *
 *    - a clause with no actions and one recorded as [none] are the same clause;
 *    - a cast always goes to the stack, so stating it adds nothing;
 *    - (WITHDRAWN 2026-09-07) this used to add: "the DEFAULT origin of a move is implied by the
 *      verb, so recording it is optional bookkeeping: an unstated fromZone and an explicit
 *      `library` are the same fact". That is not true and the CR says why. **CR 400.1** lists
 *      library as one of the seven zones, level with graveyard and exile; **CR 400.7** makes the
 *      move itself the event — "an object that moves from one zone to another becomes a NEW object
 *      with no memory of its previous existence". The origin IS the mechanic, which is why casting
 *      from a graveyard (601.2a, via the stack) and putting from a graveyard are not the same
 *      action under a "can't enter from a graveyard" effect.
 *      The corpus showed the assumption failing hardest on `exile`, where UNSTATED is the MODE:
 *      1,023 of 2,118 actions state no origin against 358 that say `library`, and exile usually
 *      happens from the battlefield or a graveyard. Encoding those 1,023 as library-equivalent
 *      invented a zone. **A stated zone is now always kept; `null` means only "the model did not
 *      say".**
 *    - "reveal" is dropped, but not because it is never a game action — Duress and Thoughtseize
 *      reveal a hand with no search anywhere. It is dropped because exactly one card in the game
 *      (Priority Boarding) triggers off revealing, so no payoff consumes it as its own event, while
 *      the discard or draw beside it carries the edge.
 *
 *  A NON-DEFAULT origin is never normalised, because it is the whole card: `exile target card from
 *  a GRAVEYARD` is Scavenging Ooze and Bojuka Bog, `put target creature card from a GRAVEYARD onto
 *  the battlefield` is Reanimate and Necromancy, and `search your GRAVEYARD, hand, and/or library`
 *  is Boonweaver Giant. An earlier version of this dropped fromZone for put and exile outright,
 *  which split reanimation on templating alone — `return` (Animate Dead) kept its graveyard while
 *  `put` (Reanimate) lost it — and silently erased the graveyard-hate kind the vocabulary had just
 *  gained.
 *
 *  This runs in the pipeline so the derivation layer consumes one encoding, and the scorer imports
 *  the same functions so the reported numbers cannot drift from what the pipeline actually does. */

export interface Action {
  verb?: string;
  object?: string;
  fromZone?: string | null;
  toZone?: string | null;
  amount?: string | null;
  optional?: boolean;
  /** THE PAYMENT THAT STOPS THE ACTION (CR 118.12a): "draw a card unless that player pays {1}",
   *  "counter target spell unless its controller pays {3}", "sacrifice this unless you pay {W}".
   *  The action is what happens when the payment is NOT made; the payment is its floor. Added
   *  2026-09-17 for the rate axis, after the census showed the prompt had been dropping it. */
  unless?: { cost: string; payer: string } | null;
  /** THE PRINTED CONDITION on an action the action grammar read ("if you do", "if you control an
   *  artifact", "instead"): KEPT, and the action still claims (owner, 2026-10-01, #896 task 6). Set at
   *  derive time, never stored; nothing reads it yet. */
  condition?: string;
  /** WHO DOES AN ACTION THE GRAMMAR READ WITH A NAMED PLAYER ("you and target opponent each create a Treasure token", #1391 F2; "each other player sacrifices a creature", #1395): a
   *  `create`'s stored object is only the token, and a clause with two actions of one verb has no single actor to cue, so the player rides here. Set at derive time (`withGrammarActions`), never stored; read where derive settles an action's controller. */
  actor?: "you" | "opp";
  /** WHOSE ZONE A SPLIT MULTI-ZONE EXILE TAKES FROM, when the printed words (or the ruling on the search-and-exile hate cards, 2026-11-05) make it the opponent's (#1311, `splitMultiZoneExiles`). Set at derive time, never stored; it
   *  rides here instead of in the object string so a pronoun object ("those cards": Ancient Vendetta's `up to four`) still resolves to its antecedent. */
  fromOwner?: "opp";
  /** A zone half of a split multi-zone exile that is NOT the first (#1311): it is the same printed "exile" as the half before it, so it shares that half's "if" gate. Set at derive time, never stored. */
  splitFrom?: true;
  /** THE ACTION'S OBJECT IS THE CARD ITSELF, as the action grammar read it (`ActionReading.object.self`: "put a +1/+1 counter on this creature"), where the stored object is a class or a bare word (Tireless Tracker's is `{control: any}`). Set at derive time
   *  (`withGrammarActions`, model and grammar paths alike), never stored; read only by the card form (`Step.object: "self"`). Only `true` is written. */
  self?: true;
}

export interface ClauseRecord {
  id: number;
  abilityType?: string;
  trigger?: { event?: string; subject?: string; control?: string } | null;
  actions?: Action[];
  /** THE GRAMMAR'S READING OF THE CLAUSE'S ACTIONS, as `withGrammarActions` took it: each reading's verb and named actor. Set at derive time, never stored; read only by the card form's residue check (the order of the verbs, who performs them),
   *  which has no other way to see a reading on the model path. Absent where the grammar read nothing for the clause. */
  reading?: { verb: string; actor?: { scope?: string; control?: string } }[];
}


/** Bookkeeping that no payoff keys off as its own event. */
const DROPPED_VERBS = new Set(["reveal"]);

/** A trigger recorded as the string "none" and an absent trigger are the same fact. One encoding
 *  per fact, or two runs disagree over nothing. */
export function canonicalTrigger(t: ClauseRecord["trigger"]): ClauseRecord["trigger"] | undefined {
  if (!t || t.event === "none" || t.event === undefined) return undefined;
  return t;
}

export function canonicalAction(a: Action): Action {
  // A STATED ZONE IS KEPT, WHATEVER IT IS. Only an UNSTATED origin becomes null, and null now means
  // exactly "the model did not say" rather than "the verb's default". See the header.
  const out: Action = {
    ...a,
    fromZone: a.fromZone === "" ? null : a.fromZone ?? null,
    toZone: a.verb === "cast" ? null : a.toZone ?? null,
  };
  // An absent payment and a null one are the same fact; one encoding.
  if (!a.unless?.cost) delete out.unless;
  return out;
}

/** The actions a clause states, in one encoding. Order is preserved: it is data, not spelling. */
export function canonicalActions(actions: Action[] | undefined): Action[] {
  const kept = (actions ?? []).filter((a) => !DROPPED_VERBS.has(a.verb ?? "")).map(canonicalAction);
  return kept.length ? kept : [{ verb: "none" }];
}

export function canonicalClause(c: ClauseRecord): ClauseRecord {
  const trigger = canonicalTrigger(c.trigger);
  return {
    id: c.id,
    ...(c.abilityType ? { abilityType: c.abilityType } : {}),
    ...(trigger ? { trigger } : {}),
    actions: canonicalActions(c.actions),
  };
}

export function canonicalize(clauses: ClauseRecord[] | undefined): ClauseRecord[] {
  return (clauses ?? []).map(canonicalClause);
}

/** Comparison key for a canonicalised clause list — what the derivation layer actually consumes:
 *  which verbs and zone transitions each clause contains. */
export function canonicalSignature(clauses: ClauseRecord[] | undefined): string {
  return JSON.stringify(canonicalize(clauses).map((c) => [
    c.id, c.abilityType ?? undefined, c.trigger?.event ?? null,
    [...new Set((c.actions ?? []).map((a) => `${a.verb}|${a.fromZone ?? ""}|${a.toZone ?? ""}`))].sort(),
  ]));
}
