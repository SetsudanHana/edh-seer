/** ONE DECK OF `sim-engine-move.ts --mode triggers` (#1993; what is touched, a fault and a figure are `sim-engine-move-triggers-core.ts`'s): the two arms played through the product call's own options with the engine's hooks on, the games compared one by one, the ON arm's trace held to what the cards ask, and the same results asked of `simulatePair` with no hook. Runs in a worker; pure but for `node:crypto`. */
import { createHash } from "node:crypto";
import { extraCheck, simulateLegacy, type CardReading, type LegacyOptions, type TriggerReading } from "@edh-seer/matcher/sim-engine-legacy";
import { EV_BEGIN_COMBAT, EV_CAST, EV_COUNTER_ADDED, EV_DISCARD, EV_DRAW, EV_DRAW_STEP, EV_END_STEP, EV_ENTERS, EV_FIRST_MAIN, EV_GAIN_LIFE, EV_LAND_PLAY, EV_LEAVES, EV_SECOND_MAIN } from "@edh-seer/matcher/sim-events";
import { legacyCallOf, pairArmOptions, simResultJson, simulatePair, type SimPairOptions } from "@edh-seer/matcher/sim-entry";
import type { DeckCard } from "@edh-seer/matcher/types";
import { PORT_TURNS, type PortDeck } from "./sim-engine-port-core.js";
import { compareRecords, type GameRecord } from "./sim-engine-move-core.js";
import { addGame, broke, KINDS, MEASURES, noChecked, noFaults, noReasons, PLAY, touchedOf, type Broken, type Checked, type Did, type Figures, type Kind, type Measure, type Play, type Reason, type Touched, type TriggersDeck, type TriggersRow } from "./sim-engine-move-triggers-core.js";

type Trace = Parameters<NonNullable<LegacyOptions["clauseTrace"]>>[0];
type Spend = Parameters<NonNullable<LegacyOptions["spendTrace"]>>[0];
type Sight = Parameters<NonNullable<LegacyOptions["sightTrace"]>>[0];
type Use = Parameters<NonNullable<LegacyOptions["actTrace"]>>[0];
/** A fault planted by a test: `blind`, a kind of touched card is not read; `unseen`, no touched card is taken as seen; `still`, no card is read as one that moves a tutor's choice; `deaf`, the ON arm's hooks change its result; `throws`, the ON arm throws as a check of the engine does; `tell`, what the watch is told in the place of one event of the ON arm. */
export interface Planted { blind?: Kind; unseen?: boolean; still?: boolean; deaf?: boolean; throws?: string; tell?: (e: Trace) => Trace[] }

// --- the watch over the ON arm
export interface Watch { clause(e: Trace): void; sight(e: Sight): void; spend(e: Spend): void; act(e: Use): void; /** The last game is over. */ end(): void; faults: Broken; did: Map<string, Did>; /** Games in which a payment was made. */ paid: Set<number>; /** The payments made. */ made: number; checked: Checked }
const bump = <K>(m: Map<K, number>, k: K, n = 1): number => { const x = (m.get(k) ?? 0) + n; m.set(k, x); return x; };
/** What a card prints that a condition can ask: the words of the type line of each face, and the highest power a face prints (none, or one that is no number: -Infinity). `mana`: the most mana it may give in a turn, never too low: the longest run of symbols or the number word after "add", one for any other land, and no end to it for a text that counts, repeats or untaps. */
export interface Print { faces: ReadonlySet<string>[]; power: number; mana: number }
export function printOf({ card }: DeckCard): Print {
  const powers = [card.power, ...((card as { faces?: { power?: string | null }[] }).faces ?? []).map((f) => f.power)].map((x) => Number.parseInt(x ?? "", 10)).filter((x) => !Number.isNaN(x));
  const text = card.oracleText ?? "", adds = [...text.matchAll(/\badds? ([^.\n]*)/gi)].map((m) => m[1]!);
  const mana = /\buntap\b/i.test(text) || (adds.length > 0 && /\bwhenever\b|\bfor each\b|\bequal to\b|\bX\b|\bthat much\b|\badditional\b|\btwice\b|\bamount\b/i.test(text)) ? Infinity
    : Math.max(/\bLand\b/.test(card.typeLine ?? "") || adds.length > 0 ? 1 : 0, ...adds.flatMap((a) => [...[...a.matchAll(/(?:\{[^}]+\})+/g)].map((m) => m[0].split("}").length - 1), ...["one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten"].flatMap((w, i) => (new RegExp(`\\b${w}\\b`, "i").test(a) ? [i + 1] : []))]));
  return { mana, faces: (card.typeLine ?? "").toLowerCase().split("//").map((f) => new Set(f.split(/[^a-z0-9'-]+/).filter((w) => w !== ""))), power: Math.max(-Infinity, ...powers) };
}
/** THE ON ARM'S TRACE HELD TO WHAT THE CARDS ASK. It keeps its own board, casts, draws and life gains of each turn from the events. What a card asks it takes from the engine's reading (`CardReading`: the limits, uses a turn, cards heard, condition and payment).
 *   - limit: a clause that triggers (or is done, or is used) more often in a turn, or for one batch, than its permanents may: one each for every copy that stood as the turn began or entered in it (CR 400.7: a new object); one that triggers on another spell, card or gain of the turn than the Nth;
 *   - unpaid: a step of a clause that asks for a payment with none made since the last resolution; a payment made without so much mana spent, or one card discarded, right before it;
 *   - planned: the spells the turn's plan still had to cast as a payment was made, and spells of less mana in all cast from then to our next turn, each by its mana value or what was paid for it, the larger (one with X in its cost may take a planned one's place), with no card drawn since cast, nor an instant drawn since that the pilot holds mana for: a card just drawn is a choice the plan did not have;
 *   - spare: the card discarded was one the plan casts (one of a name the deck holds twice: and the turn then casts too few of it, `many`), a land before the turn's land was played, or an instant the hold-up arm holds; or not the one the owner's rule names (2026-12-24, extra land first): the last land of the hand, a card while two lands or more were there and none more was played in the turn, or a nonland while a dearer one was there that the turn does not cast and that the mana our permanents may still give could not cast either. The hand is the watch's own, from the cards seen, drawn, found, cast, played and discarded, and is not judged from where its size is not the engine's (a card put on the bottom by a mulligan is not told) or where a dearer card might have been cast.
 *   - condition: a clause with a condition that triggers, or does what it says, while the board or the casts of the turn say it is false: the types and powers are those printed (`Print`), any face counting, and a power condition that only a creature with counters could meet is not judged, for the trace does not tell how many it has.
 *  CEILING: what a card asks is the engine's reading and not the printed text, so a card read wrongly passes; no check asks whether a clause heard the right card (headers and filters), nor whether one that should have triggered did not; "spare" and "planned" take the plan from the engine (`pay`), so a spell the engine wrongly left out of the plan is not missed here, a turn in which a card drawn since the payment is cast or held is not judged by "planned", and a batch is the engine's own number (`batchNo`); the plan is held to the payment solver by `extraCheck`, which is on. */
export function makeWatch(readings: readonly CardReading[], { held, many, print }: { held: ReadonlySet<string>; many: ReadonlySet<string>; print: ReadonlyMap<string, Print> }, kindsOf: (card: string, clause: number) => Kind[] | undefined): Watch {
  const faults = noFaults(), checked = noChecked(), raised = new Set<string>(), did = new Map<string, Did>(), paid = new Set<number>();
  const triggers = new Map<string, TriggerReading & { card: string }>(), acts = new Map<string, number>(), mv = new Map(readings.map((r) => [r.name, r.manaValue])), lands = new Set(readings.filter((r) => r.land).map((r) => r.name)), stays = new Set(readings.filter((r) => r.permanent).map((r) => r.name));
  for (const r of readings) { for (const t of r.triggers) triggers.set(`${r.name}#${t.clause}`, { ...t, card: r.name }); for (const a of r.acts) if (a.perTurn !== undefined) acts.set(`${r.name}#${a.clause}`, a.perTurn); }
  const of = (id: string): Did | undefined => {
    let d = did.get(id);
    if (d === undefined) { const at = id.lastIndexOf("#"), card = id.slice(0, at), clause = Number(id.slice(at + 1)), kinds = kindsOf(card, clause); if (kinds === undefined) return undefined; d = { card, clause, kinds, fires: 0, resolved: 0, offered: 0, made: 0, refused: {}, falseThen: 0, already: 0, uses: 0 }; did.set(id, d); }
    return d;
  };
  const commanders = readings.filter((r) => r.commander).map((r) => r.name);
  let game = -1, turn = 0, where = "";
  const board = new Map<string, number>(), had = new Map<string, number>(), fired = new Map<string, number>(), done = new Map<string, number>(), used = new Map<string, number>(), batch = new Map<string, { no: number; n: number }>();
  /** The hand as the cards told make it, whether it is known, and the mana paid and made by spells this turn. */
  let hand: string[] = [], known = true, sevens = 0, paidNow = 0, madeNow = 0, given: { at: string; id: string; card: string }[] = [];
  const take = (c: string): void => { const i = hand.indexOf(c); if (i >= 0) hand.splice(i, 1); else if (!commanders.includes(c)) known = false; };
  let casts: string[] = [], draws = 0, gains = 0, landPlayed = false;
  /** What was paid since the last thing that is no payment, the payment made in the resolution that runs, and the plans still open. */
  let spent: number[] = [], out: string[] = [], pay: string | null = null, plans: { id: string; at: string; want: number; got: number; plan: string[]; gone: string[]; casts: string[]; drawn: string[]; other: boolean }[] = [];
  const newTurn = (): void => { had.clear(); for (const [c, n] of board) had.set(c, n); fired.clear(); done.clear(); used.clear(); batch.clear(); casts = []; draws = 0; gains = 0; landPlayed = false; paidNow = 0; madeNow = 0; };
  /** Is the condition of a clause true, as the board and the casts of the turn stand? Undefined: it can not be told. */
  const holds = (on: NonNullable<NonNullable<TriggerReading["asks"]>["if"]>): boolean | undefined => {
    if (on.kind === "commander") return commanders.some((c) => (board.get(c) ?? 0) > 0);
    if (on.kind === "cast") {
      const { type, notType, control: _c, token: _t, ...rest } = on.subject, is = (f: ReadonlySet<string>): boolean => (type === undefined || [type].flat().some((x) => f.has(x))) && !(notType ?? []).some((x) => f.has(x));
      return Object.keys(rest).length > 0 ? undefined : casts.filter((c) => print.get(c)?.faces.some(is) === true).length >= on.need;
    }
    let sure = 0, may = 0;
    for (const [c, n] of board) {
      const p = print.get(c);
      if (p === undefined || !p.faces.some((f) => on.nouns.some((x) => x === "permanent" || f.has(x)))) continue;
      if (on.minPower === undefined || p.power >= on.minPower) sure += n; else if (raised.has(c)) may += n;
    }
    return sure >= on.need ? true : sure + may >= on.need ? undefined : false;
  };
  const condition = (id: string, t: TriggerReading, what: string): void => {
    if (t.asks?.if === undefined) return;
    const is = holds(t.asks.if);
    if (is === undefined) { checked.condition.unknown++; return; }
    checked.condition.judged++;
    if (!is) broke(faults, "condition", `${where} ${id}: ${what}, and "${t.asks.if.text}" is false`);
  };
  const close = (): void => {
    for (const p of plans) checked.planned[p.other ? "exempt" : "judged"]++;
    for (const p of plans) if (p.got < p.want && !p.other) broke(faults, "planned", `${p.at} ${p.id}: planned ${p.plan.join(", ")}, and spells for ${p.got} mana were cast after it`);
    for (const p of plans) for (const c of p.gone) if (many.has(c) && !p.other && p.plan.includes(c) && p.casts.filter((x) => x === c).length < p.plan.filter((x) => x === c).length) broke(faults, "spare", `${p.at} ${p.id}: ${c} is discarded, which the turn casts`);
    for (const x of given) broke(faults, "spare", `${x.at} ${x.id}: ${x.card} is discarded, and two lands or more are kept`);
    plans = []; given = [];
  };
  /** Was `c`, which has just left the hand for a draw, the one to give up? */
  const tradeOf = (id: string, c: string, plan: readonly string[]): void => {
    const kept = hand.filter((x) => lands.has(x)).length, bad = (what: string): void => broke(faults, "spare", `${where} ${id}: ${c} is discarded, ${what}`);
    if (!known) { checked.spare.unknown++; return; }
    if (lands.has(c)) { checked.spare.judged++; if (kept === 0) bad("the last land of the hand"); return; }
    // Two lands or more and the turn's land down: one of them should have gone, unless one more is played yet.
    if (landPlayed && kept > 1) given.push({ at: where, id, card: c });
    const planned = plan.slice(), dearer = hand.filter((x) => { const i = planned.indexOf(x); if (i >= 0) { planned.splice(i, 1); return false; } return !lands.has(x) && !held.has(x) && (mv.get(x) ?? 0) > (mv.get(c) ?? 0); });
    let room = madeNow - paidNow;
    for (const [x, n] of board) if (n > 0) room += n * (print.get(x)?.mana ?? 1);
    const sure = dearer.find((x) => mv.get(x)! > room);
    if (sure === undefined && dearer.length > 0) { checked.spare.unknown++; return; }
    checked.spare.judged++;
    if (sure !== undefined) bad(`and ${sure} is kept`);
  };
  const none = (): void => { if (spent.length > 0) spent = []; if (out.length > 0) out = []; };
  const start = (trial: number): void => { close(); game = trial; board.clear(); raised.clear(); hand = []; known = true; sevens = 0; newTurn(); none(); pay = null; };
  const at = (e: { trial: number; turn: number }): void => { if (e.trial !== game) start(e.trial); turn = e.turn; where = `game ${game} T${turn}`; };
  const nth = (t: TriggerReading): number => (t.events[0] === "cast" ? casts.filter((c) => t.hears.includes(`cast ${c}`)).length : t.events[0] === "draw" ? draws : gains);
  const w: Watch = {
    faults, did, paid, checked, made: 0, end: () => start(-1),
    spend(e): void { at(e); spent.push(e.mana); paidNow += e.mana; },
    sight(e): void { at(e); if (e.how === "seven") { if (sevens++ % 7 === 0) hand = []; hand.push(e.card); } else if (e.how === "found-hand") hand.push(e.card); },
    act(e): void {
      at(e); none();
      const id = `${e.card}#${e.clause}`, d = of(id), most = acts.get(id);
      if (d !== undefined) d.uses++;
      if (most !== undefined && bump(used, id) > most * (had.get(e.card) ?? 0)) broke(faults, "limit", `${where} ${id}: used ${used.get(id)} times`);
    },
    clause(e): void {
      at(e);
      const id = e.clause ?? "", t = triggers.get(id);
      if (e.kind === "turn") { none(); if (e.event === 0) { close(); if (hand.length !== e.hand) known = false; } newTurn(); }
      else if (e.kind === "emit") {
        const mana = spent.at(-1) ?? 0;
        if (e.event !== EV_DISCARD) none();
        if (e.event === EV_ENTERS) { bump(board, e.card); bump(had, e.card); }
        else if (e.event === EV_LEAVES) { if (bump(board, e.card, -1) <= 0) raised.delete(e.card); }
        else if (e.event === EV_COUNTER_ADDED) raised.add(e.card);
        else if (e.event === EV_CAST) { casts.push(e.card); take(e.card); if (!stays.has(e.card)) madeNow += print.get(e.card)?.mana ?? 0; for (const p of plans) { p.got += Math.max(mv.get(e.card) ?? 0, mana); p.casts.push(e.card); if (p.drawn.includes(e.card) && !p.plan.includes(e.card)) p.other = true; } }
        else if (e.event === EV_DISCARD) take(e.card);
        else if (e.event === EV_DRAW) { draws++; hand.push(e.card); for (const p of plans) { p.drawn.push(e.card); if (held.has(e.card)) p.other = true; } }
        else if (e.event === EV_GAIN_LIFE) gains++;
        else if (e.event === EV_LAND_PLAY) { landPlayed = true; given = []; take(e.card); }
      } else if (e.kind === "to-library") { none(); take(e.card); }
      else if (e.kind === "discard") { if (e.card !== "") out.push(e.card); }
      else if (e.kind === "fire") {
        const d = of(id), a = t?.asks;
        if (d !== undefined) d.fires++;
        if (t === undefined || a === undefined) return;
        condition(id, t, "it triggered");
        const copies = had.get(t.card) ?? 0;
        if ((a.oncePerTurn === true || a.nth !== undefined) && bump(fired, id) > copies) broke(faults, "limit", `${where} ${id}: triggered ${fired.get(id)} times in the turn`);
        if (a.nth !== undefined && nth(t) !== a.nth) broke(faults, "limit", `${where} ${id}: triggered on number ${nth(t)} of the turn, not ${a.nth}`);
        if (a.batch === true) { const b = batch.get(id); if (b === undefined || b.no !== e.batch) batch.set(id, { no: e.batch!, n: 1 }); else if (++b.n > copies) broke(faults, "limit", `${where} ${id}: triggered ${b.n} times for one batch`); }
      } else if (e.kind === "pay") {
        const d = of(id);
        if (d !== undefined) d.offered++;
        if (e.event !== 1) { if (d !== undefined) d.refused[e.card] = (d.refused[e.card] ?? 0) + 1; none(); return; }
        if (d !== undefined) d.made++;
        paid.add(game);
        w.made++;
        pay = id;
        const plan = e.card === "" ? [] : e.card.split(" | "), p = t?.pay;
        if (p === undefined || ("mana" in p ? spent.length !== 1 || spent[0] !== p.mana || out.length > 0 : out.length !== 1 || spent.length > 0)) broke(faults, "unpaid", `${where} ${id}: a payment is told, and what was given up is ${spent.map((n) => `${n} mana`).concat(out).join(", ") || "nothing"}`);
        if (p !== undefined && "discard" in p) for (const c of out) if ((plan.includes(c) && !many.has(c)) || (lands.has(c) && !landPlayed) || held.has(c)) broke(faults, "spare", `${where} ${id}: ${c} is discarded, ${plan.includes(c) ? "which the turn casts" : lands.has(c) ? "before the turn's land" : "which is held"}`); else tradeOf(id, c, plan);
        if (plan.length > 0) plans.push({ id, at: where, want: plan.reduce((n, c) => n + (mv.get(c) ?? 0), 0), got: 0, plan, gone: out, casts: [], drawn: [], other: false }); else checked.planned.nothing++;
        none();
      } else if (e.kind === "step") {
        none();
        if (t?.pay !== undefined && pay !== id) broke(faults, "unpaid", `${where} ${id}: ${e.card} runs and nothing was paid`);
      } else if (e.kind === "resolve-end") {
        const d = of(id);
        if (d !== undefined) { d.resolved++; if (e.event === 1) d.falseThen++; else if (e.event === 2) d.already++; }
        if (t !== undefined && e.event === 0) condition(id, t, "it did what it says");
        if (t?.pay !== undefined && e.event === 0 && pay !== id) broke(faults, "unpaid", `${where} ${id}: it did what it says and nothing was paid`);
        if (t?.asks?.doOnce === true && e.event === 0 && bump(done, id) > (had.get(t.card) ?? 0)) broke(faults, "limit", `${where} ${id}: done ${done.get(id)} times in the turn`);
        pay = null; none();
      } else none();
    },
  };
  return w;
}

// --- the log of a game: two numbers an event, what happened and to which card, and the state it happened in
const KIND = { emit: 0, fire: 1, step: 2, "resolve-end": 3, discard: 4, "to-library": 5, proliferate: 6, seven: 7, "found-hand": 8, "found-battlefield": 9, "found-library": 10, act: 11, main: 12, pay: 13, turn: 14, spend: 15 } as const;
const KIND_NAMES = Object.keys(KIND), EVENTS = 64, CARDS = 1024, CLAUSES = 2 ** 24;
const CLASSES = ["ramp", "draw", "tutor", "minor"] as const;
const kindOf = (code: number): number => code % 16, eventOf = (code: number): number => Math.floor(code / 16) % EVENTS, cardOf = (code: number): number => Math.floor(code / CARDS) % (CLAUSES / CARDS), clauseOf = (code: number): number => Math.floor(code / CLAUSES);
/** An event the clause engine emits, of a kind of `sim-events`. */
const emitted = (code: number, event: number): boolean => code % CARDS === KIND.emit + 16 * event;
/** The steps the engine tells of only when a clause of the deck asks for them: that it tells one is no part of the game, and the log leaves them out. What a clause does in one is in the log as any other. */
const ASKED_STEPS: ReadonlySet<number> = new Set([EV_FIRST_MAIN, EV_SECOND_MAIN, EV_DRAW_STEP, EV_BEGIN_COMBAT]);
const TURNS = 16, HANDS = 128, LIBS = 128, GRAVES = 256, LIFE0 = 2 ** 12;
const turnOf = (state: number): number => state % TURNS, handOf = (state: number): number => Math.floor(state / TURNS) % HANDS, lifeOf = (state: number): number => Math.floor(state / (TURNS * HANDS * LIBS * GRAVES)) - LIFE0;
class Names { readonly ids = new Map<string, number>(); readonly names: string[] = []; of(n: string): number { let i = this.ids.get(n); if (i === undefined) { i = this.names.length; this.ids.set(n, i); this.names.push(n); } return i; } }
/** A tutor's choice: its place in the log (the event that comes next), the stream before and after it, the cards of the library it could find and the one it found. */
interface Choice { at: number; before: number; after: number; pool: string[]; card: string | undefined }
type Per = number[][];
interface PerGame { cardsAvailableGames: Per; doNothingGames: Per; manaAt: Per; doNothingPayable: Per; doNothingHeld: Per; heldManaUpGames: Record<string, Per>; landsInHandGames: Record<string, Per>; neverCastableGames: number[]; underReservedGames?: Per; firstHeldTurn?: number[]; firstHeldSeen?: number[] }
export interface Played {
  codes: number[][]; states: number[][]; /** How many numbers the game had drawn from its policy stream at each event of the log. */ drawn: number[][]; tutors: Choice[][]; readings: readonly CardReading[]; plays: Per; lands: Per; plain: Per;
  r: PerGame; digest: string; /** The result without its per-game columns, as the product call returns it. */ product: string; rec(g: number): GameRecord;
  watch?: Watch;
}
/** The per-game columns, which the product call does not ask for. */
const PER_GAME = ["cardsAvailableGames", "cardsAvailableBottomed", "doNothingGames", "doNothingPayable", "doNothingHeld", "doNothingOther", "heldManaUpGames", "landsInHandGames", "neverCastableGames", "underReservedGames", "firstHeldTurn", "firstHeldSeen"];
const withoutGames = (r: object): string => JSON.stringify(Object.fromEntries(Object.entries(r).filter(([k]) => !PER_GAME.includes(k))));

export type Arm = "off" | "on";
const productOptions = (deck: PortDeck, trials: number, arm: Arm): SimPairOptions => ({ trials, turns: PORT_TURNS, answers: deck.answers, protection: deck.protection, ...(arm === "on" ? { moreTriggers: true } : {}) });
/** One arm, greedy or hold-up, with every hook on. `watchFor`, for the ON arm: makes the watch from what the engine read. `extraCheck` is on in both arms: the engine throws on a payment that is not made once and in full, or after which the turn's plan cannot be paid. */
export function playArm(deck: PortDeck, trials: number, play: Play, arm: Arm, names = new Names(), planted: Planted = {}, watchFor?: (readings: readonly CardReading[]) => Watch): Played {
  const rows = (): number[][] => Array.from({ length: trials }, () => []), row = (): number[][] => Array.from({ length: trials }, () => Array<number>(PORT_TURNS).fill(0));
  const codes = rows(), states = rows(), drawn = rows(), plays = row(), lands = row(), plain = row(), tutors: Choice[][] = Array.from({ length: trials }, () => []), stream = Array<number>(trials).fill(0);
  let readings: readonly CardReading[] = [], watch: Watch | undefined;
  const put = (g: number, kind: number, event: number, card: string, clause: string, state: number): void => { codes[g]!.push(kind + 16 * event + CARDS * names.of(card) + CLAUSES * names.of(clause)); states[g]!.push(state); drawn[g]!.push(stream[g]!); };
  names.of("");
  const call = legacyCallOf(deck.commanders, deck.library, pairArmOptions({ ...productOptions(deck, trials, arm), cardsAvailable: "perGame", doNothing: "perGame", heldManaUp: "perGame", landsInHand: "perGame", neverCastable: "perGame" }, play === "greedy" ? 0 : "held"));
  const was = extraCheck.on, trig = extraCheck.trig;
  extraCheck.on = true;
  let result: ReturnType<typeof simulateLegacy>;
  try {
    if (planted.throws !== undefined && arm === "on") throw new Error(planted.throws);
    result = simulateLegacy(call.library, { ...call.options,
      readTrace: (cards) => { readings = cards; watch = watchFor?.(cards); },
      policyTrace: (g) => { stream[g]!++; },
      tutorTrace: (e) => {
        const l = tutors[e.trial]!;
        if (e.when === "asked") l.push({ at: codes[e.trial]!.length, before: stream[e.trial]!, after: 0, pool: e.pool, card: undefined });
        else { const c = l.at(-1)!; c.after = stream[e.trial]!; c.card = e.card; }
      },
      sightTrace: (e) => { put(e.trial, KIND[e.how], 0, e.card, "", e.turn); watch?.sight(e); },
      actTrace: (e) => { put(e.trial, KIND.act, CLASSES.indexOf(e.cls), e.card, `${e.card}#${e.clause}`, e.turn); watch?.act(e); },
      spendTrace: (e) => { if (e.mana >= EVENTS) throw new Error(`triggers: a payment of ${e.mana} mana does not fit the log`); put(e.trial, KIND.spend, e.mana, "", "", e.turn); watch?.spend(e); },
      // What a payment asked for says in words is the watch's; the log keeps whether it was made.
      clauseTrace: (e) => { if (e.kind !== "emit" || !ASKED_STEPS.has(e.event)) put(e.trial, KIND[e.kind], e.event, e.kind === "pay" ? "" : e.card, e.clause ?? "", e.turn + TURNS * (e.hand + HANDS * (e.lib + LIBS * (e.gy + GRAVES * (e.life + LIFE0))))); if (watch !== undefined) { if (planted.tell === undefined) watch.clause(e); else for (const x of planted.tell(e)) watch.clause(x); } },
      holdTrace: (g) => { plays[g.trial]![g.turn - 1] = g.plays; lands[g.trial]![g.turn - 1] = g.landsOnBoard; plain[g.trial]![g.turn - 1] = g.plain; put(g.trial, KIND.main, 0, "", "", g.turn + TURNS * (g.plays + 1024 * g.landsOnBoard)); },
    });
  } finally { extraCheck.on = was; }
  watch?.end();
  if (watch !== undefined && planted.tell === undefined && watch.made !== extraCheck.trig - trig) broke(watch.faults, "unpaid", `${play}: ${watch.made} payments are told and the engine's check counted ${extraCheck.trig - trig}`);
  const r = result as unknown as PerGame, json = simResultJson(result);
  const rec = (g: number): GameRecord => {
    const col = (p: Per | undefined): number[] => Array.from({ length: PORT_TURNS }, (_, t) => p?.[t]?.[g] ?? -1);
    const out: GameRecord = { mana: col(r.manaAt), cardsAvailable: col(r.cardsAvailableGames), doNothing: col(r.doNothingGames), doNothingPayable: col(r.doNothingPayable), doNothingHeld: col(r.doNothingHeld), underReserved: col(r.underReservedGames), plainCast: plain[g]!, lands: lands[g]!, plays: plays[g]!,
      neverCastable: [r.neverCastableGames[g] ?? -1], firstHeldTurn: [r.firstHeldTurn?.[g] ?? -1], firstHeldSeen: [r.firstHeldSeen?.[g] ?? -1] };
    for (const [k, p] of Object.entries(r.heldManaUpGames)) out[`heldManaUp.${k}`] = col(p);
    for (const [k, p] of Object.entries(r.landsInHandGames)) out[`landsInHand.${k}`] = col(p);
    return out;
  };
  return { codes, states, drawn, tutors, readings, plays, lands, plain, r, rec, digest: createHash("sha256").update(JSON.stringify(json)).digest("hex"), product: withoutGames(json) + (planted.deaf === true && arm === "on" ? "!" : ""), ...(watch === undefined ? {} : { watch }) };
}

// --- one game against its twin
/** The counters taken as the turn opens, after the land drop and before anything is cast. */
const atOpen = (column: string): boolean => column.startsWith("doNothing") || column.startsWith("landsInHand.");
/** THE FIRST DIFFERENCE of a game, as a place in the two logs (they are one log before it), or undefined for a game that is the same. `counter`: the logs are the same there and a counter of the turn differs: its place is the end of what the counter reads, the opening of the turn (before the first cast or ability) or the end of its main phase; a counter with one value a game is read at the end. */
export function firstDifference(a: Played, b: Played, g: number): { at: number; counter?: string; log: boolean } | undefined {
  const x = a.codes[g]!, y = b.codes[g]!, p = a.states[g]!, q = b.states[g]!, n = Math.min(x.length, y.length);
  let at = 0;
  while (at < n && x[at] === y[at] && p[at] === q[at]) at++;
  const log = at < n || x.length !== y.length, ra = a.rec(g), rb = b.rec(g), m = compareRecords(ra, rb);
  if (!log && m === undefined) return undefined;
  if (m === undefined) return { at, log };
  let place = x.length, counter = m.check;
  if (m.turn > 0) {
    const open = Object.keys(ra).find((k) => atOpen(k) && ra[k]![m.turn - 1] !== rb[k]![m.turn - 1]);
    if (open !== undefined) counter = open;
    for (let i = 0; i < x.length; i++) if (turnOf(p[i]!) === m.turn && (kindOf(x[i]!) === KIND.main || (open !== undefined && (kindOf(x[i]!) === KIND.act || emitted(x[i]!, EV_CAST))))) { place = kindOf(x[i]!) === KIND.main && open === undefined ? i : i - 1; break; }
  }
  return log && at <= place ? { at, log } : { at: place, counter, log };
}
/** Is this event one by which a player sees a card: a hand of seven of any mulligan, a draw, or a search's find? */
const isSight = (code: number): boolean => { const k = kindOf(code); return (k >= KIND.seven && k <= KIND["found-library"]) || emitted(code, EV_DRAW); };
/** What of the touched cards the game had shown at or before its first difference, in either arm: `seen`, the bits of the kinds seen; `best`, the place in `REASONS` of the strongest thing (3: none was seen but in the command zone, or none at all). */
function shownBy(a: Played, b: Played, g: number, at: number, bits: ReadonlyMap<number, number>, clauses: ReadonlySet<number>): { seen: number; best: number } {
  let seen = 0, best = 3;
  const look = (c: number | undefined): void => {
    if (c === undefined) return;
    const k = kindOf(c);
    if ((k === KIND.fire || k === KIND.act) && clauses.has(clauseOf(c))) { best = 0; return; }
    const w = bits.get(cardOf(c));
    if (w === undefined) return;
    if (isSight(c)) { seen |= w; best = Math.min(best, 2); }
    if (emitted(c, EV_CAST) || emitted(c, EV_ENTERS)) best = Math.min(best, 1);
  };
  for (let i = 0; i <= at; i++) look(a.codes[g]![i]);
  look(b.codes[g]![at]);
  return { seen, best };
}
const accelOf = (r: CardReading): string => r.marks.split(" ").filter((m) => !["draw", "tutor", "fixer", "ritual", "plain"].includes(m)).join(" ");
/** The touched cards that move a tutor's choice from the library (`tutored`, policy.ts): one that waits for its cost in one arm alone, and one whose accelerant mark is not the same in the two. */
export function tutorMovers(off: readonly CardReading[], on: readonly CardReading[], touched: ReadonlyMap<string, Touched>): Set<string> {
  const was = new Map(off.map((r) => [r.name, r])), waits = (r: CardReading): boolean => r.extra === null && !r.held;
  return new Set(on.filter((r) => touched.has(r.name) && (waits(r) !== waits(was.get(r.name)!) || accelOf(r) !== accelOf(was.get(r.name)!))).map((r) => r.name));
}
/** IS IT THE TUTOR CASE: up to the first difference `at`, the FIRST place where the two arms part, in the card a tutor finds or in how far the policy stream has been drawn, is a tutor's choice, and the pool of that choice holds, in the library, a card that moves it (`movers`). A stream that parts anywhere else first, a pool with no such card, or a tutor that merely was cast before, is not. */
export function isTutor(a: Pick<Played, "drawn" | "tutors">, b: Pick<Played, "drawn" | "tutors">, g: number, at: number, movers: ReadonlySet<string>): boolean {
  const x = a.tutors[g]!, y = b.tutors[g]!, p = a.drawn[g]!, q = b.drawn[g]!;
  const k = x.findIndex((c, i) => { const o = y[i]; return o === undefined || c.at !== o.at || c.before !== o.before || c.after !== o.after || c.card !== o.card; });
  if (k < 0) return false;
  const c = x[k]!, o = y[k];
  if (o === undefined || c.at !== o.at || c.before !== o.before || c.at > at) return false;
  for (let i = 0; i < c.at; i++) if (p[i] !== q[i]) return false;
  return c.pool.some((n) => movers.has(n));
}

/** The figures of one game. Hand and life are read at the beginning of our end step, before the cleanup's discard; mana and spells count the end step before our next turn too. */
export function figuresAt(p: Played, g: number): Record<Measure, number> {
  const codes = p.codes[g]!, states = p.states[g]!, hand = [0, 0];
  let casts = 0, spent = 0, life = 0, sevens = 0;
  for (let i = 0; i < codes.length; i++) {
    const c = codes[i]!, k = kindOf(c), s = states[i]!;
    if (k <= KIND.proliferate) life = lifeOf(s);
    if (k === KIND.seven) sevens++;
    else if (k === KIND.spend) spent += eventOf(c);
    else if (emitted(c, EV_CAST)) casts++;
    else if (emitted(c, EV_END_STEP)) { if (turnOf(s) === 8) hand[0] = handOf(s); else if (turnOf(s) === 10) hand[1] = handOf(s); }
  }
  return { "cards seen by T8": p.r.cardsAvailableGames[7]![g]!, "cards seen by T10": p.r.cardsAvailableGames[9]![g]!, "spells cast by T10": casts, "lands on the battlefield at T8": p.lands[g]![7]!, "mana spent by T10": spent,
    "turns with nothing to do": p.r.doNothingGames.reduce((n, t) => n + (t[g]! > 0 ? 1 : 0), 0), "hand at T8": hand[0]!, "hand at T10": hand[1]!, "life at T10": life, mulligans: sevens / 7 - 1 };
}

const WHAT: Readonly<Record<number, string>> = { 2: "land played", 3: "enters", 4: "dies", 5: "leaves", 6: "cast", 7: "draw", 8: "discarded", 9: "upkeep", 10: "end step", 13: "sacrificed", 14: "counter", 15: "life gained", 16: "life lost", 17: "shuffle", 18: "scry", 19: "surveil", 20: "first main phase", 21: "second main phase", 22: "draw step", 23: "combat" };
function describe(p: Played, g: number, at: number, names: Names): string {
  const c = p.codes[g]![at];
  if (c === undefined) return "the game is over";
  const k = kindOf(c), card = names.names[cardOf(c)]!, clause = names.names[clauseOf(c)]!;
  return [k === KIND.emit ? WHAT[eventOf(c)] ?? `event ${eventOf(c)}` : KIND_NAMES[k]!, k === KIND.spend || k === KIND.pay || k === KIND["resolve-end"] ? String(eventOf(c)) : "", k === KIND.act ? "" : card, clause, `(hand ${k <= KIND.proliferate ? handOf(p.states[g]![at]!) : "?"})`].filter((s) => s !== "").join(" ");
}

const KEEP = 5;
/** ONE DECK: the two arms, greedy then hold-up, ON against OFF. `measure`: the figures too; without it none is worked out. */
export function triggersRun(deck: PortDeck, trials: number, measure: boolean, planted: Planted = {}): Omit<TriggersDeck, "deck"> {
  const t0 = performance.now(), out: Omit<TriggersDeck, "deck"> = { seed: legacyCallOf(deck.commanders, deck.library, pairArmOptions(productOptions(deck, 1, "off"), 0)).seed, touched: [], commanders: [], rows: [], did: [], faults: noFaults(), checked: noChecked(), ms: 0 };
  const into = (b: Broken, play: string): void => { for (const k of Object.keys(b) as (keyof Broken)[]) { out.faults[k].n += b[k].n; for (const x of b[k].first) if (out.faults[k].first.length < KEEP) out.faults[k].first.push(`${play} ${x}`); } };
  // The names of the instants the hold-up arm keeps mana for.
  const instants = new Set([...deck.library, ...deck.commanders].filter((d) => /\bInstant\b/.test(d.card.typeLine ?? "")).map((d) => d.card.name));
  const names = [...deck.library, ...deck.commanders].map((d) => d.card.name), many = new Set(names.filter((n, i) => names.indexOf(n) !== i)), print = new Map([...deck.library, ...deck.commanders].map((d) => [d.card.name, printOf(d)]));
  let at = "";
  try {
    const products: Record<string, string> = {};
    for (const arm of ["off", "on"] as const) { at = `the product call, ${arm}`; const p = simulatePair(deck.commanders, deck.library, productOptions(deck, trials, arm)); products[`greedy ${arm}`] = JSON.stringify(p.greedy); products[`hold-up ${arm}`] = JSON.stringify(p.holdUp); }
    for (const play of PLAY) {
      const names = new Names();
      const arm = (which: Arm, watchFor?: (r: readonly CardReading[]) => Watch): Played => { at = `${play} ${which}`; const p = playArm(deck, trials, play, which, names, planted, watchFor); if (p.product !== products[at]) broke(out.faults, "product", at); return p; };
      const a = arm("off");
      let T: ReturnType<typeof touchedOf> = { touched: new Map(), outside: [] };
      const b = arm("on", (readings) => {
        T = touchedOf(a.readings, readings, planted.blind);
        return makeWatch(readings, { many, print, held: play === "greedy" ? new Set() : new Set(readings.filter((r) => r.held && instants.has(r.name)).map((r) => r.name)) }, (card, clause) => T.touched.get(card)?.clauses.find((x) => x.clause === clause)?.kinds);
      });
      at = play;
      const touched = [...T.touched.values()];
      if (play === "greedy") { out.touched = touched; for (const x of T.outside) broke(out.faults, "outside", x); out.commanders = deck.commanders.map((d) => d.card.name).filter((n) => T.touched.has(n)); }
      else if (JSON.stringify(out.touched) !== JSON.stringify(touched)) throw new Error("the hold-up arm reads the cards otherwise than the greedy one");
      into(b.watch!.faults, play);
      const { planned: q, condition: c } = b.watch!.checked, to = out.checked;
      to.planned.nothing += q.nothing; to.planned.exempt += q.exempt; to.planned.judged += q.judged; to.condition.judged += c.judged; to.condition.unknown += c.unknown; to.spare.judged += b.watch!.checked.spare.judged; to.spare.unknown += b.watch!.checked.spare.unknown;
      for (const d of b.watch!.did.values()) out.did.push({ ...d, play });
      out.rows.push(compare(deck, play, a, b, { touched: T.touched, movers: planted.still === true ? new Set() : tutorMovers(a.readings, b.readings, T.touched), names, trials, seed: out.seed, commanders: out.commanders, measure, unseen: planted.unseen === true }));
      const row = out.rows.at(-1)!;
      if (touched.length === 0 && (!row.identical || row.moved > 0)) broke(out.faults, "same", play);
    }
  } catch (e) { const what = `${at}: ${(e as Error).message.slice(0, 300)}`; broke(out.faults, /\bmore than \d+ (?:activations|triggers|objects)\b/.test(what) ? "bound" : "check", what); out.rows = []; out.did = []; }
  out.ms = performance.now() - t0;
  return out;
}
interface Ctx { touched: ReadonlyMap<string, Touched>; movers: ReadonlySet<string>; names: Names; trials: number; seed: number; commanders: readonly string[]; measure: boolean; unseen: boolean }
function compare(deck: PortDeck, play: Play, a: Played, b: Played, c: Ctx): TriggersRow {
  const { names } = c, bitsOf = (t: Touched): number => t.kinds.reduce((n, k) => n | (1 << KINDS.indexOf(k)), 0), touched = c.unseen ? [] : [...c.touched.values()];
  const bits = new Map(touched.map((t) => [names.of(t.name), bitsOf(t)])), clauses = new Set(touched.flatMap((t) => t.clauses.map((x) => names.of(`${t.name}#${x.clause}`)))), heads = c.unseen ? 0 : c.commanders.reduce((n, h) => n | bitsOf(c.touched.get(h)!), 0);
  const row: TriggersRow = { deck: deck.id, play, games: c.trials, moved: 0, counterOnly: 0, reasons: noReasons(), unexplained: 0, firstUnexplained: [], identical: a.digest === b.digest };
  const figures: Figures = {};
  for (let g = 0; g < c.trials; g++) {
    const diff = firstDifference(a, b, g), old = c.measure ? figuresAt(a, g) : undefined, now = c.measure ? figuresAt(b, g) : undefined;
    if (old !== undefined && now !== undefined) { addGame(figures, "pooled", old, now); if (b.watch!.paid.has(g)) addGame(figures, "a payment made", old, now); }
    if (diff === undefined) {
      const m = old === undefined || now === undefined ? undefined : MEASURES.find((x) => old[x] !== now[x]);
      if (m !== undefined) throw new Error(`triggers: game ${g} is not marked moved and its ${m} is not the same`);
      if (b.watch!.paid.has(g)) throw new Error(`triggers: game ${g} is not marked moved and a payment was made in it`);
      continue;
    }
    row.moved++;
    if (diff.log) row.identical = false; else row.counterOnly++;
    const { seen, best } = shownBy(a, b, g, diff.at, bits, clauses), all = seen | heads;
    if (old !== undefined && now !== undefined) {
      addGame(figures, "moved", old, now);
      for (const [i, k] of KINDS.entries()) if ((all & (1 << i)) !== 0) { addGame(figures, k, old, now); if (all === 1 << i) addGame(figures, `${k}, alone`, old, now); }
    }
    const why: Reason | undefined = best < 3 ? (["it triggered", "it was in play", "it was in hand"] as const)[best] : heads !== 0 ? "it was in the command zone" : isTutor(a, b, g, diff.at, c.movers) ? "a tutor's choice" : undefined;
    if (why !== undefined) { row.reasons[why]++; continue; }
    row.unexplained++;
    const what = (p: Played): string => (diff.counter === undefined ? describe(p, g, diff.at, names) : `${diff.counter} differs after: ${describe(p, g, diff.at, names)}`);
    if (row.firstUnexplained.length < KEEP) row.firstUnexplained.push({ deck: deck.id, play, seed: c.seed, trial: g, turn: turnOf(a.states[g]![diff.at] ?? b.states[g]![diff.at] ?? 0), off: what(a), on: what(b) });
  }
  // A result that differs where no game does is one no game explains.
  if (a.digest !== b.digest && row.moved === 0) { row.unexplained++; row.firstUnexplained.push({ deck: deck.id, play, seed: c.seed, trial: -1, turn: 0, off: "the full result", on: "is not the same, and no game differs" }); }
  if (c.measure) row.figures = figures;
  return row;
}
