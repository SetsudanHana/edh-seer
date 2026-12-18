/** THE EVENT VOCABULARY (spec 2.3). An event is an integer kind and the card it is about; a game with nobody listening passes `null` and pays nothing (no object is made per event). The step events (0, 1) are `turn.ts`'s and carry their own sink;
 *  the action events continue the numbering. THE DISPATCHER (`dispatch.ts`, spec 2.4, E5b T2) is the one listener, and it exists only under `LegacyOptions.clauses`.
 *
 *  One kind per E5b trigger verb (`E5B_TRIGGER_VERBS`, unit-gaps.ts), then the three actions no trigger verb names (shuffle, scry, surveil), which a step emits and nothing listens to yet.
 *  WHICH KINDS ARE EMITTED (`EMITTED_KINDS`): T2 land-play, enters, cast, draw, discard, upkeep, end-step; T3 sacrifice, leaves, dies, counter-added, gain-life, lose-life. Declared and not emitted: taps, create-token (E7a). A mill has no kind: no E5b trigger verb listens to one. */
/** A land is played (a special action: CR 116.2a, 305.1). */
export const EV_LAND_PLAY = 2;
/** A permanent enters the battlefield (CR 603.6a). */
export const EV_ENTERS = 3;
/** A permanent is put into a graveyard from the battlefield (CR 700.4: "dies"). T3 emits it for ANY permanent that goes there; whether a clause hears it is the clause's filter (dispatch.ts: an untyped subject means a creature). */
export const EV_DIES = 4;
/** A permanent leaves the battlefield (CR 603.6c). T3 emits it. */
export const EV_LEAVES = 5;
/** A spell is cast (CR 601.2i). */
export const EV_CAST = 6;
/** A card is drawn, one per card (CR 121.2). */
export const EV_DRAW = 7;
/** A card is discarded (CR 701.9a). */
export const EV_DISCARD = 8;
/** The beginning of our upkeep (CR 503.1a). */
export const EV_UPKEEP = 9;
/** The beginning of our end step (CR 513.1). */
export const EV_END_STEP = 10;
/** A permanent becomes tapped. Declared, not emitted: the engine taps nothing it could read (legacy prices mana from the ledger). */
export const EV_TAPS = 11;
/** A token is created (CR 111.1). Declared; E7a emits it. */
export const EV_CREATE_TOKEN = 12;
/** A permanent is sacrificed (CR 701.21a). T3 emits it, before the leave. */
export const EV_SACRIFICE = 13;
/** A counter is put on an object (CR 122.1). T3 emits it, once per permanent. */
export const EV_COUNTER_ADDED = 14;
/** A player gains life (CR 119.3). T3 emits it. */
export const EV_GAIN_LIFE = 15;
/** A player loses life (CR 119.3). T3 emits it. */
export const EV_LOSE_LIFE = 16;
/** A library is shuffled (CR 701.24). A step's own event; no trigger verb listens to it. */
export const EV_SHUFFLE = 17;
/** A player scries (CR 701.22). A step's own event; no trigger verb listens to it. */
export const EV_SCRY = 18;
/** A player surveils (CR 701.25). A step's own event; no trigger verb listens to it. */
export const EV_SURVEIL = 19;
/** How many kinds there are (the dispatcher's table is this long). The step events (0, 1) have no entry in it. */
export const EV_KINDS = 20;

export type ActionEventKind = typeof EV_LAND_PLAY | typeof EV_ENTERS | typeof EV_DIES | typeof EV_LEAVES | typeof EV_CAST | typeof EV_DRAW | typeof EV_DISCARD | typeof EV_UPKEEP | typeof EV_END_STEP | typeof EV_TAPS
  | typeof EV_CREATE_TOKEN | typeof EV_SACRIFICE | typeof EV_COUNTER_ADDED | typeof EV_GAIN_LIFE | typeof EV_LOSE_LIFE | typeof EV_SHUFFLE | typeof EV_SCRY | typeof EV_SURVEIL;
/** One sink for the action events: the kind and the card. `null` when nobody listens. */
export type ActionSink<C> = null | ((kind: ActionEventKind, card: C) => void);

/** The event kind a trigger verb (`Unit.trigger.events`, the E5b list) listens to. */
export const EVENT_OF_VERB: Readonly<Record<string, ActionEventKind>> = {
  enters: EV_ENTERS, dies: EV_DIES, leaves: EV_LEAVES, cast: EV_CAST, "land-play": EV_LAND_PLAY, draw: EV_DRAW, discard: EV_DISCARD, upkeep: EV_UPKEEP, "end-step": EV_END_STEP, taps: EV_TAPS,
  "create-token": EV_CREATE_TOKEN, sacrifice: EV_SACRIFICE, "counter-added": EV_COUNTER_ADDED, "gain-life": EV_GAIN_LIFE, "lose-life": EV_LOSE_LIFE,
};
/** The kinds the engine emits as of T3: a clause is subscribed only if EVERY event it listens to is one of these (a clause on an unemitted kind would be subscribed and never fire, which is today's answer by accident, not a reading). Not yet: `taps` (the engine taps nothing it could read) and `create-token` (E7a). */
export const EMITTED_KINDS: ReadonlySet<number> = new Set([EV_LAND_PLAY, EV_ENTERS, EV_DIES, EV_LEAVES, EV_CAST, EV_DRAW, EV_DISCARD, EV_UPKEEP, EV_END_STEP, EV_SACRIFICE, EV_COUNTER_ADDED, EV_GAIN_LIFE, EV_LOSE_LIFE, EV_SHUFFLE, EV_SCRY, EV_SURVEIL]);
