/** THE DISPATCHER (spec 2.4, E5b T2; #1993): a subscription table by event kind. A permanent's triggered `ClauseDef`s subscribe when it enters the battlefield (`legacy.ts`'s `enter`); an event reaches a subscription by the RULES FILTER:
 *  the clause's own `{listen, self, actor}` and `objectSatisfies` on the trigger filter. `self: true` matches only an event about the subscribing object itself (SYN-SELF).
 *
 *  A match does NOT run the clause: it calls `fire`, which queues the trigger (CR 603.2); it goes on the stack the next time a player would receive priority (CR 603.3).
 *  It exists only under `LegacyOptions.clauses`; with the flag off none is made (`dispatchCounters.created` stays 0, which a test pins).
 *
 *  CEILING: a subscription is never removed. Permanents DO leave the battlefield in this engine (`activateFetch` sacrifices a fetchland, land.ts), but no subscribed clause belongs to a permanent that leaves: a fetchland's clause is activated, and activated clauses are not run in T2. T3 (leaving, dies) unsubscribes. Measured 2026-12-18 over the 277 decks: 69 cards run, 0 of them hold an activated clause, 4 are lands (scry lands: Zhalfirin Void, The Grey Havens, Gallifrey Council Chamber, Conduit Pylons), none a fetchland.
 *  CEILING: `tapped` of an object is read as untapped (the engine taps nothing it could read; legacy prices mana from the ledger), so a filter that says `tapped: true` never matches. */
import type { DeckCard } from "../../types.js";
import { frontTypeLine } from "../../goldfish.js";
import { EV_KINDS, EVENT_OF_VERB } from "./events.js";
import type { ClauseDef } from "./clauses.js";
import { objectSatisfies, type ObjectFacts } from "./object.js";

/** Module counters, for the test that a game with `clauses` off makes no dispatcher and emits nothing. Only the flag-on path touches them. */
export const dispatchCounters = { created: 0, emitted: 0, fired: 0 };

export interface Sub<S> { def: ClauseDef; card: S }
export interface Dispatcher<S> {
  subscribe(def: ClauseDef, card: S): void;
  /** An event of `kind` about `card` (null: no object, a step). Every matching subscription is passed to `fire`, in subscription order. */
  emit(kind: number, card: S | null): void;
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
  /** The facts of a card; the caller keeps one per slot and sets `isSelf`. */
  facts(card: S, isSelf: boolean): ObjectFacts;
  /** A subscription matched: queue its trigger. */
  fire(sub: Sub<S>, kind: number, card: S | null): void;
}

export function createDispatcher<S>(env: DispatchEnv<S>): Dispatcher<S> {
  dispatchCounters.created++;
  const subs: Sub<S>[][] = Array.from({ length: EV_KINDS }, () => []);
  return {
    subscribe(def, card): void {
      const sub: Sub<S> = { def, card };
      for (const verb of def.listen) { const k = EVENT_OF_VERB[verb]; if (k !== undefined) subs[k]!.push(sub); }
    },
    emit(kind, card): void {
      dispatchCounters.emitted++;
      const list = subs[kind]!;
      for (let i = 0; i < list.length; i++) {
        const sub = list[i]!;
        const d = sub.def;
        // Our events only (the seats do nothing yet): an actor other than us is refused at compile (`clauses.ts`).
        if (d.self) { if (card === null || card !== sub.card) continue; }
        else if (d.filter !== undefined) { if (card === null || !objectSatisfies(d.filter, env.facts(card, card === sub.card))) continue; }
        dispatchCounters.fired++;
        env.fire(sub, kind, card);
      }
    },
    reset(): void { for (const l of subs) l.length = 0; },
  };
}
