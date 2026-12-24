/** THE DISPATCHER (spec 2.4, E5b T2; #1993): a subscription table by event kind. A permanent's triggered `ClauseDef`s subscribe when it enters the battlefield (`legacy.ts`'s `enter`); an event reaches a subscription by the RULES FILTER:
 *  the clause's own `{listen, self, actor}` and `objectSatisfies` on the trigger filter. `self: true` matches only an event about the subscribing object itself (SYN-SELF).
 *
 *  A match does NOT run the clause: it calls `fire`, which queues the trigger (CR 603.2); it goes on the stack the next time a player would receive priority (CR 603.3).
 *  One is made per run (`dispatchCounters.created` counts them, which a test pins).
 *
 *  A permanent's subscriptions are REMOVED when it leaves the battlefield (`unsubscribe`, E5b T3), AFTER the leave's events have been emitted: a leaves-the-battlefield trigger looks back in time (CR 603.10a), so the permanent's own clause (and any other it hears) meets the event it caused.
 *  DIES carries the implied class of the verb (schema `VERB_IMPLIED_CLASS`: an untyped `dies` subject is a creature, and the card form does not store it): a non-self clause whose filter names no type hears only a creature die. The event itself is emitted for any permanent put into a graveyard (CR 700.4).
 *  CEILING: a clause that listens to BOTH `leaves` and `dies` is subscribed to both lists, so one leave to the graveyard fires it twice (CR 603.2 would trigger it once per event, and "leaves or dies" is one event in the rules). Measured 2026-12-18 over the 277 decks: 0 compiled clauses listen to both.
 *  CEILING: `tapped` of an object is read as untapped (the engine taps nothing it could read; legacy prices mana from the ledger), so a filter that says `tapped: true` never matches. */
import type { DeckCard } from "../../types.js";
import { frontTypeLine } from "../../goldfish.js";
import { EV_DIES, EV_KINDS, EVENT_OF_VERB } from "./events.js";
import type { ClauseDef } from "./clauses.js";
import { objectSatisfies, type EngineFilter, type ObjectFacts } from "./object.js";

/** Module counters, for the tests that count the dispatchers made and the events emitted and fired. */
export const dispatchCounters = { created: 0, emitted: 0, fired: 0 };

/** The cards a clause hears, by event kind, worked out before the first game (`hearing`, `more-triggers.ts`); a kind with no set is asked as below. The clause's own card is judged by the clause (`self`, `other`). */
export type Heard<S> = readonly (ReadonlySet<S> | undefined)[];
/** A SUBSCRIPTION IS ONE ABILITY OF ONE PERMANENT: a card that enters again gets a new one, so what it keeps starts fresh (CR 400.7). `batch`, `fired`, `done` (`TriggerAsks`, `legacy.ts`): the batch it last triggered for, the turn it last triggered in, and the turn its effect was last done in; absent until then. */
export interface Sub<S> { def: ClauseDef; card: S; heard?: Heard<S> | undefined; batch?: number; fired?: number; done?: number }
export interface Dispatcher<S> {
  subscribe(def: ClauseDef, card: S): void;
  /** An event of `kind` about `card` (null: no object, a step). Every matching subscription is passed to `fire`, in subscription order. */
  emit(kind: number, card: S | null): void;
  /** The card left the battlefield: every subscription of it goes (E5b T3). Emit the leave's events first (CR 603.10a). */
  unsubscribe(card: S): void;
  /** A new game: nothing is subscribed. */
  reset(): void;
}

const SUPERTYPES = new Set(["legendary", "basic", "snow", "world", "ongoing"]);
/** The facts of a card, as an object test reads them (`ObjectFacts`): types, subtypes and supertypes from the front type line. `isSelf` is set per ask. */
export function factsOfCard(dc: DeckCard): ObjectFacts {
  const line = frontTypeLine(dc.card.typeLine, dc.card.layout, dc.card.keywords).toLowerCase();
  // Scryfall type lines separate subtypes with an em dash; a plain split keeps this linear (CodeQL polynomial-redos).
  const dash = line.indexOf("—");
  const left = dash < 0 ? line : line.slice(0, dash), right = dash < 0 ? undefined : line.slice(dash + 1);
  const words = (left ?? "").split(/\s+/).filter((w) => w !== "");
  const num = (p: string | null | undefined): number | undefined => (typeof p === "string" && p.trim() !== "" && Number.isFinite(Number(p)) ? Number(p) : undefined);
  const f: ObjectFacts = {
    isSelf: false, controller: "you", types: words.filter((w) => !SUPERTYPES.has(w)), subtypes: (right ?? "").split(/\s+/).filter((w) => w !== ""), supertypes: words.filter((w) => SUPERTYPES.has(w)),
    token: false, manaValue: dc.card.manaValue ?? 0, colors: (dc.card.colors ?? []).map((c) => c.toLowerCase()), tapped: false,
  };
  const p = num(dc.card.power), t = num(dc.card.toughness);
  if (p !== undefined) f.power = p;
  if (t !== undefined) f.toughness = t;
  return f;
}

export interface DispatchEnv<S> {
  /** The facts of a card in an event of `kind`; the caller keeps them per slot and sets `isSelf`. */
  facts(card: S, isSelf: boolean, kind: number): ObjectFacts;
  /** The answers already worked out for a clause (`moreTriggers`): one set per event kind, in the place of a filter test per event. */
  heard?: ((def: ClauseDef) => Heard<S> | undefined) | undefined;
  /** A subscription matched: queue its trigger. */
  fire(sub: Sub<S>, kind: number, card: S | null): void;
}

/** Does the clause's trigger filter say a card type itself? */
export const namesType = (f: ClauseDef["filter"]): boolean => f !== undefined && (f.type !== undefined || f.allTypes !== undefined || (f as EngineFilter).among !== undefined);

export function createDispatcher<S>(env: DispatchEnv<S>): Dispatcher<S> {
  dispatchCounters.created++;
  const subs: Sub<S>[][] = Array.from({ length: EV_KINDS }, () => []);
  return {
    subscribe(def, card): void {
      const sub: Sub<S> = env.heard === undefined ? { def, card } : { def, card, heard: env.heard(def) };
      for (const verb of def.listen) { const k = EVENT_OF_VERB[verb]; if (k !== undefined) subs[k]!.push(sub); }
    },
    emit(kind, card): void {
      dispatchCounters.emitted++;
      const list = subs[kind]!;
      for (let i = 0; i < list.length; i++) {
        const sub = list[i]!;
        const d = sub.def, heard = sub.heard === undefined ? undefined : sub.heard[kind];
        if (heard !== undefined) {
          if (card === null || (card === sub.card ? !d.self && (d.filter?.other === true || !heard.has(card)) : !heard.has(card))) continue;
          dispatchCounters.fired++;
          env.fire(sub, kind, card);
          continue;
        }
        // Our events only (the seats do nothing yet): an actor other than us is refused at compile (`clauses.ts`).
        // A UNION (`self` and a filter: "this creature or another enchantment you control enters", CR 603.2) hears the card itself or another object that satisfies the filter; the subscription is ONE, so an event fires it once (CR 603.2c).
        if (d.self) { if (card === null || (card !== sub.card && (d.filter === undefined || !objectSatisfies(d.filter, env.facts(card, false, kind))))) continue; }
        else if (d.filter !== undefined) { if (card === null || !objectSatisfies(d.filter, env.facts(card, card === sub.card, kind))) continue; }
        // The implied class of `dies` (a creature) where the clause names no type of its own.
        if (kind === EV_DIES && !(d.self && card === sub.card) && card !== null && !namesType(d.filter) && !env.facts(card, card === sub.card, kind).types.includes("creature")) continue;
        dispatchCounters.fired++;
        env.fire(sub, kind, card);
      }
    },
    unsubscribe(card): void {
      for (const l of subs) for (let i = l.length - 1; i >= 0; i--) if (l[i]!.card === card) l.splice(i, 1);
    },
    // SPEED (E5b T7): a list that is already empty is left alone (writing `length` is not free, and almost every kind has no subscriber in almost every game).
    reset(): void { for (let k = 0; k < subs.length; k++) { const l = subs[k]!; if (l.length !== 0) l.length = 0; } },
  };
}
