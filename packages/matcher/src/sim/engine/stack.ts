/** THE STACK AND PRIORITY (spec 2.5). A LIFO of spells and abilities (CR 405.2: each object goes on top; CR 405.5: when all players pass, the top one resolves), and the queue of triggers that have triggered and wait for the next priority (CR 603.2, 603.3).
 *
 *  What the rules ask, in the order `priority` does it (CR 117.5): state-based actions first (CR 704.3), then every waiting trigger goes on the stack, then all players pass and the top resolves (CR 405.5, 608.1), and the player gets priority again (CR 117.3b).
 *  Nobody responds (the seats never answer our spells; spec 2.5), so "all players pass in succession" (CR 117.4) is our pass and a trigger put on the stack resolves at once.
 *
 *  A TRIGGER NEVER GOES ON THE STACK MID-RESOLUTION (CR 603.3): `queueTrigger` only records it; the stack changes at `priority`, which the caller makes when a player would receive priority. SIMULTANEOUS TRIGGERS are put on the stack in the order the controller chooses
 *  (CR 603.3b); ours is the order they were queued (today's order: the engines' order), so the first queued resolves first, which is the last put on the stack.
 *
 *  NOTHING HERE ALLOCATES AFTER `newStack`: two parallel int arrays (the kind, the effect), one array of what each object is about (a card, an engine record: a reference, never a new object), and the pending queue the same. A spell's resolution is the caller's own code, which runs between
 *  `putOnStack` and `resolveTop`; only a TRIGGER is resolved by the hook, and the hook is built once per run. The trace sink is `null` in a product run. This module is generic like `turn.ts`: what an effect DOES for the legacy sim lives in `legacy.ts`. */

/** What an object on the stack is (CR 405.1). */
export const OBJ_SPELL = 0;
/** An activated ability (CR 602.2: it goes on the stack as it is activated). */
export const OBJ_ABILITY = 1;
/** A triggered ability (CR 603.3). */
export const OBJ_TRIGGER = 2;

/** What a trigger or an ability does, as an integer (no object per trigger). The legacy sim reads these in its hook; `FX_NONE` is a spell, which resolves in the caller's own code. */
export const FX_NONE = 0;
/** A landfall permanent's trigger for one land that entered (CR 603.2, 603.6a). */
export const FX_LANDFALL = 5;
/** A cast trigger's mana (CR 601.2i: it triggers as the spell is cast, and resolves above it, CR 603.3). */
export const FX_CAST_MANA = 6;
/** A TRIGGERED CLAUSE (E5b T2): `src` is the dispatcher's subscription (`dispatch.ts`), the clause's steps run when it resolves. */
export const FX_CLAUSE = 7;
/** The same, of a clause that asks for a payment as it resolves ("you may pay {1}. If you do, ..."): of the triggers that wait together it is put lowest, so it resolves after the others (owner ruling 2026-12-24; the order is ours, CR 603.3b). Whoever queues one sets `Stack.paying`. */
export const FX_CLAUSE_PAID = 8;

/** What asks for a state-based action check (CR 704.3): a permanent that a check could act on has entered; a player tried to draw from an empty library (CR 704.5b). */
export const SBA_BOARD = 1;
export const SBA_LIBRARY = 2;
/** Our life total moved down (CR 704.5a). */
export const SBA_LIFE = 4;

/** The trace's events (tests; `null` in a product run). */
export const EV_PUT = 0;
export const EV_RESOLVE = 1;
export const EV_QUEUE = 2;
export const EV_SBA = 3;
export type StackSink = null | ((event: number, kind: number, fx: number, src: unknown) => void);

const CAPACITY = 64;

export interface Stack {
  kind: Int32Array;
  fx: Int32Array;
  src: unknown[];
  /** How many objects are on the stack; the top is `depth - 1`. */
  depth: number;
  /** The triggers that have triggered and wait for the next priority, in the order they triggered. */
  pendFx: Int32Array;
  pendSrc: unknown[];
  pendN: number;
  /** One of the waiting triggers is `FX_CLAUSE_PAID`. */
  paying: boolean;
  /** One of the waiting triggers has a target (CR 603.3d): whoever queues one sets it, and `StackHooks.aim` is asked as they go on the stack. */
  aiming: boolean;
  /** `SBA_*` bits: what has happened since the last check that a check must read. Zero when nothing has. */
  sbaDirty: number;
  sink: StackSink;
  /** The most objects it holds, and the most triggers that wait: 64; more in a deck that makes tokens, where one effect can set off a trigger for each of many. */
  capacity: number;
  /** The most triggers one priority resolves. */
  bound: number;
  /** The triggers the priority under way has resolved; 0 outside one. */
  resolved: number;
  /** How many priorities have resolved something or checked something: the number of the one under way. */
  run: number;
}

/** What the caller supplies for the two things a priority does besides moving objects. Built once per run. */
export interface StackHooks {
  /** A trigger on top of the stack resolves (its `fx` and what it is about). */
  trigger(fx: number, src: unknown): void;
  /** The state-based actions for the `SBA_*` bits asked since the last check (CR 704.3). Called once per check, before any trigger goes on the stack (CR 117.5); it may ask another check by setting `sbaDirty` again. */
  sba(bits: number): void;
  /** The waiting triggers went on the stack, from the place `floor` up, and one of them has a target: each is given its own, the one that resolves first choosing first. */
  aim?(floor: number): void;
}

export function newStack(capacity = CAPACITY, bound = TRIGGER_BOUND): Stack {
  return { kind: new Int32Array(capacity), fx: new Int32Array(capacity), src: new Array<unknown>(capacity).fill(null), depth: 0, pendFx: new Int32Array(capacity), pendSrc: new Array<unknown>(capacity).fill(null), pendN: 0, paying: false, aiming: false, sbaDirty: 0, sink: null, capacity, bound, resolved: 0, run: 0 };
}

/** Back to an empty stack with nothing waiting, in place (per trial). The sink stays. */
export function resetStack(s: Stack): void {
  s.depth = 0;
  s.pendN = 0;
  s.paying = false;
  s.aiming = false;
  s.sbaDirty = 0;
  s.resolved = 0;
}

/** CR 405.2: the object goes on top of everything already there. A spell is put on the stack as it is cast (CR 601.2a), an ability as it is activated or as it goes on the stack from the queue (CR 602.2, 603.3). */
export function putOnStack(s: Stack, kind: number, fx: number, src: unknown): void {
  const d = s.depth;
  if (d === s.capacity) throw new Error(`stack: more than ${s.capacity} objects on the stack`);
  s.kind[d] = kind;
  s.fx[d] = fx;
  s.src[d] = src;
  s.depth = d + 1;
  if (s.sink !== null) s.sink(EV_PUT, kind, fx, src);
}

/** CR 405.5, 608.1: all players pass, and the top object resolves, which is `src`: the stack is last in, first out, so anything else on top is a defect and throws. The caller's code for the spell or ability runs after this and is its resolution; the object has left the stack. */
export function resolveTop(s: Stack, src: unknown): void {
  const d = s.depth - 1;
  if (d < 0 || s.src[d] !== src) throw new Error("stack: the top of the stack is not the object that resolves (CR 405.5)");
  s.depth = d;
  if (s.sink !== null) s.sink(EV_RESOLVE, s.kind[d]!, s.fx[d]!, src);
}

/** CR 603.2: the ability triggers, and does nothing else yet (CR 603.3: it goes on the stack the next time a player would receive priority). */
export function queueTrigger(s: Stack, fx: number, src: unknown): void {
  const n = s.pendN;
  if (n === s.capacity) throw new Error(`stack: more than ${s.capacity} triggers waiting`);
  s.pendFx[n] = fx;
  s.pendSrc[n] = src;
  s.pendN = n + 1;
  if (s.sink !== null) s.sink(EV_QUEUE, OBJ_TRIGGER, fx, src);
}

/** A player would receive priority (CR 117.3b, 116.3, 503.1a): nothing is done when nothing waits and nothing asks for a check, which is the common case, and this is the whole of its cost. */
export function priority(s: Stack, h: StackHooks): void {
  if ((s.pendN | s.sbaDirty) !== 0) runPriority(s, h);
}

/** The most triggers one priority resolves: more is a trigger that causes itself, and it throws (as `legacy.ts` ACT_BOUND does for activations), never a silent cut. The widest priority of the 277 decks is far below it. */
export const TRIGGER_BOUND = 1000;
/** CR 117.5: the state-based actions as a single event, repeated until none is performed; then the triggers go on the stack; then the top resolves and the player gets priority again. Objects below the one the caller has on the stack (a spell with its cast triggers above it) are left alone. */
function runPriority(s: Stack, h: StackHooks): void {
  const floor = s.depth;
  s.run++;
  s.resolved = 0;
  for (;;) {
    while (s.sbaDirty !== 0) {
      const bits = s.sbaDirty;
      s.sbaDirty = 0;
      if (s.sink !== null) s.sink(EV_SBA, 0, bits, null);
      h.sba(bits);
    }
    const n = s.pendN;
    if (n > 0) {
      const from = s.depth;
      // CR 603.3b: the controller orders them; the first queued is put on last, so it resolves first.
      if (s.paying) {
        s.paying = false;
        for (let i = n - 1; i >= 0; i--) if (s.pendFx[i] === FX_CLAUSE_PAID) putOnStack(s, OBJ_TRIGGER, FX_CLAUSE_PAID, s.pendSrc[i]);
        for (let i = n - 1; i >= 0; i--) if (s.pendFx[i] !== FX_CLAUSE_PAID) putOnStack(s, OBJ_TRIGGER, s.pendFx[i]!, s.pendSrc[i]);
      } else for (let i = n - 1; i >= 0; i--) putOnStack(s, OBJ_TRIGGER, s.pendFx[i]!, s.pendSrc[i]);
      s.pendN = 0;
      if (s.aiming) { s.aiming = false; h.aim!(from); }
    }
    const d = s.depth - 1;
    if (d < floor) { s.resolved = 0; return; }
    const fx = s.fx[d]!;
    const src = s.src[d];
    s.depth = d;
    if (++s.resolved > s.bound) throw new Error(`stack: more than ${s.bound} triggers resolved in one priority`);
    if (s.sink !== null) s.sink(EV_RESOLVE, OBJ_TRIGGER, fx, src);
    h.trigger(fx, src);
  }
}
