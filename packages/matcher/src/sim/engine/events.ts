/** THE EVENT VOCABULARY, as far as E4a needs it (spec 2.3). An event is an integer kind and the card it is about; a game with nobody listening passes `null` and pays nothing (no object is made per event). The step events (0, 1) are `turn.ts`'s and carry their own sink;
 *  the action events continue the numbering. A dispatcher with subscriptions (spec 2.4) comes with the first handler that listens. */
/** A land is played (a special action: CR 116.2a, 305.1). */
export const EV_LAND_PLAY = 2;
export type ActionEventKind = typeof EV_LAND_PLAY;
/** One sink for the action events: the kind and the card. `null` when nobody listens. */
export type ActionSink<C> = null | ((kind: ActionEventKind, card: C) => void);
