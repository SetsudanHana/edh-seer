/** ONE DECK OF `sim-cycling-compare.ts` (#1993): the two arms, `cycling` off and on, played through the product call's own options with the engine's hooks on, the games compared one by one. A deck is played in PIECES of `PIECE` games (`LegacyOptions.piece`), so no deck holds a run up, and once WHOLE as the product call plays it (`wholeRun`), to which every piece is held (`joinDeck`).
 *  A DRY piece has every check of the engine on in the ON arm, holds it to the watch (`sim-cycling-compare-watch.ts`), and asks for the same result as the arm without a check. A MEASURED piece is lean: no check and no watch; each arm's result must be, by its digest, the one the dry pass checked. Runs in a worker; pure but for `node:crypto`. */
import { createHash } from "node:crypto";
import { countCheck } from "@edh-seer/matcher/sim-counts";
import { boardCheck, cycleCheck, extraCheck, simulateLegacy, tokenCheck, zoneCheck, type CardReading, type CyclingEvent, type LegacyOptions, type RawGame } from "@edh-seer/matcher/sim-engine-legacy";
import { heldUpCheck } from "@edh-seer/matcher/sim-engine-support";
import { EV_PUT, OBJ_SPELL } from "@edh-seer/matcher/sim-stack";
import { EV_CAST, EV_END_STEP, EV_LAND_PLAY } from "@edh-seer/matcher/sim-events";
import { legacyCallOf, pairArmOptions, simResultJson, simulatePair, type SimPairOptions } from "@edh-seer/matcher/sim-entry";
import { PORT_TURNS, type PortDeck } from "./sim-engine-port-core.js";
import { addGame, broke, KEEP, MEASURES, noAllowed, noAsked, noFaults, noJudged, noReasons, pass, piecesOf, PLAY, REASONS, type Allow, type Ask, type Asked, type Broken, type CyclingRow, type Fault, type Figures, type Kind, type Measure, type PieceRow, type Play, type Share, type Touched, type WholeRow } from "./sim-cycling-compare-core.js";
import { colorsOf, knownOf, makeWatch, touchedOf, type Known, type Sight, type Spend, type Trace, type Use, type Watch } from "./sim-cycling-compare-watch.js";
import { samePips } from "./sim-cycling-compare-print.js";

/** A fault planted by a test: `unseen`, no cycling is taken as seen; `deaf`, the ON arm's hooks change its result; `memo`, `memoCheck` does; `throws`, the ON arm throws as a check of the engine does; `hide`, a card of the ON arm read otherwise than it is; the others, what the watch is told in the place of one thing the ON arm did. */
export interface Planted { unseen?: boolean; deaf?: boolean; /** The engine's own checks are off, so what is seen the watch alone has seen. */ quiet?: boolean; memo?: boolean; throws?: string; puts?: number; hide?: (r: CardReading) => CardReading; clause?: (e: Trace) => Trace[]; spend?: (e: Spend) => Spend[]; act?: (e: Use) => Use[]; sight?: (e: Sight) => Sight[]; cycling?: (e: CyclingEvent) => CyclingEvent[]; raw?: (g: RawGame) => RawGame; /** No card is named as one that may be cycled. */ blind?: boolean }

// --- the log of a game: two numbers an event, what happened and to which card, and the state it happened in
const KIND = { emit: 0, fire: 1, step: 2, "resolve-end": 3, discard: 4, "to-library": 5, proliferate: 6, seven: 7, "found-hand": 8, "found-battlefield": 9, "found-library": 10, act: 11, main: 12, pay: 13, spend: 14, cycle: 15 } as const;
const KIND_NAMES = Object.keys(KIND), EVENTS = 256, CARDS = 16 * EVENTS, CLAUSES = CARDS * 2 ** 14, CLASSES = ["ramp", "draw", "tutor", "minor"] as const;
const kindOf = (code: number): number => code % 16, eventOf = (code: number): number => Math.floor(code / 16) % EVENTS, cardOf = (code: number): number => Math.floor(code / CARDS) % (CLAUSES / CARDS), clauseOf = (code: number): number => Math.floor(code / CLAUSES);
const emitted = (code: number, event: number): boolean => code % CARDS === KIND.emit + 16 * event;
const TURNS = 16, HANDS = 128, LIBS = 128, GRAVES = 256, LIFE0 = 2 ** 12;
const turnOf = (state: number): number => state % TURNS, handOf = (state: number): number => Math.floor(state / TURNS) % HANDS, lifeOf = (state: number): number => Math.floor(state / (TURNS * HANDS * LIBS * GRAVES)) - LIFE0;
export class Names { readonly ids = new Map<string, number>(); readonly names: string[] = []; of(n: string): number { let i = this.ids.get(n); if (i === undefined) { i = this.names.length; this.ids.set(n, i); this.names.push(n); } return i; } }
type Per = number[][];
interface PerGame { cardsAvailableGames: Per; doNothingGames: Per; manaAt: Per; doNothingPayable: Per; doNothingHeld: Per; heldManaUpGames: Record<string, Per>; landsInHandGames: Record<string, Per>; neverCastableGames: number[]; underReservedGames?: Per; firstHeldTurn?: number[]; firstHeldSeen?: number[] }
type GameRecord = Record<string, number[]>;
export interface Played { codes: number[][]; states: number[][]; readings: readonly CardReading[]; lands: Per; r: PerGame; /** The sha256 of the result of these games, what is counted per game in it. */ digest: string; puts: number[]; rec(g: number): GameRecord; watch?: Watch }
const PER_GAME = ["cardsAvailableGames", "cardsAvailableBottomed", "doNothingGames", "doNothingPayable", "doNothingHeld", "doNothingOther", "heldManaUpGames", "landsInHandGames", "neverCastableGames", "underReservedGames", "firstHeldTurn", "firstHeldSeen"];
const sha = (s: string): string => createHash("sha256").update(s).digest("hex");
const productOf = (r: object): string => sha(JSON.stringify(Object.fromEntries(Object.entries(r).filter(([k]) => !PER_GAME.includes(k)))));

export type Arm = "off" | "on";
const productOptions = (deck: PortDeck, trials: number, arm: Arm): SimPairOptions => ({ trials, turns: PORT_TURNS, answers: deck.answers, protection: deck.protection, ...(arm === "on" ? { cycling: true } : {}) });
const perGame = { cardsAvailable: "perGame", doNothing: "perGame", heldManaUp: "perGame", landsInHand: "perGame", neverCastable: "perGame" } as const;
const callOf = (deck: PortDeck, trials: number, play: Play, arm: Arm): ReturnType<typeof legacyCallOf> => legacyCallOf(deck.commanders, deck.library, pairArmOptions({ ...productOptions(deck, trials, arm), ...perGame }, play === "greedy" ? 0 : "held"));
/** What the entry counts of one game, by name. */
function recordOf(r: PerGame, g: number): GameRecord {
  const col = (p: Per | undefined): number[] => Array.from({ length: PORT_TURNS }, (_, t) => p?.[t]?.[g] ?? -1);
  const out: GameRecord = { mana: col(r.manaAt), cardsAvailable: col(r.cardsAvailableGames), doNothing: col(r.doNothingGames), doNothingPayable: col(r.doNothingPayable), doNothingHeld: col(r.doNothingHeld), underReserved: col(r.underReservedGames),
    neverCastable: [r.neverCastableGames[g] ?? -1], firstHeldTurn: [r.firstHeldTurn?.[g] ?? -1], firstHeldSeen: [r.firstHeldSeen?.[g] ?? -1] };
  for (const [k, p] of Object.entries(r.heldManaUpGames)) out[`heldManaUp.${k}`] = col(p);
  for (const [k, p] of Object.entries(r.landsInHandGames)) out[`landsInHand.${k}`] = col(p);
  return out;
}
/** The sha256 of what is counted of the games `from` to `from + n`. */
const recordsOf = (r: PerGame, from: number, n: number): string => sha(JSON.stringify(Array.from({ length: n }, (_, i) => recordOf(r, from + i))));

const checks = { extraCheck, boardCheck, zoneCheck, heldUpCheck, countCheck, tokenCheck, cycleCheck };
const engineAsked = (): Partial<Asked> => ({
  "engine: card cycled (cycleCheck)": cycleCheck.paid, "engine: end of a main phase (cycleCheck)": cycleCheck.left, "engine: payment made whole (extraCheck)": extraCheck.casts + extraCheck.acts, "engine: board counted from scratch (boardCheck)": boardCheck.checked + boardCheck.quiet, "engine: zones counted (zoneCheck)": zoneCheck.checked,
  "engine: mana held up (heldUpCheck)": heldUpCheck.checked + heldUpCheck.cleanups, "engine: clause told in advance (countCheck)": countCheck.clauses, "engine: rows of tokens (tokenCheck)": tokenCheck.rows,
});
export interface How { /** Every check of the engine. */ checked: boolean; /** Every remembered answer worked out again: it changes play in a few decks (#2090). */ memo: boolean }
/** One arm of one piece, its log kept. */
export function playArm(deck: PortDeck, piece: { from: number; n: number; of: number }, play: Play, arm: Arm, names: Names, planted: Planted, how: How, asked: Asked, watchFor?: (readings: readonly CardReading[], raw: () => RawGame) => Watch): Played {
  const { n: trials } = piece, rows = (): number[][] => Array.from({ length: trials }, () => []), codes = rows(), states = rows(), lands: Per = Array.from({ length: trials }, () => Array<number>(PORT_TURNS).fill(0)), puts = Array<number>(trials).fill(0);
  let readings: readonly CardReading[] = [], watch: Watch | undefined, zones: () => RawGame = () => { throw new Error("cycling: the zones are asked for before a game"); }, game = 0;
  const put = (g: number, kind: number, event: number, card: string, clause: string, state: number): void => { game = g; codes[g]!.push(kind + 16 * event + CARDS * names.of(card) + CLAUSES * names.of(clause)); states[g]!.push(state); };
  // The watch names a game by its number in the whole run.
  const told = <E extends { trial: number }>(e: E, as: ((e: E) => E[]) | undefined, tell: (w: Watch, e: E) => void): void => { if (watch === undefined) return; const mine = { ...e, trial: e.trial + piece.from }; if (as === undefined) tell(watch, mine); else for (const x of as(mine)) tell(watch, x); };
  names.of("");
  const call = callOf(deck, trials, play, arm), all = Object.values(checks), was = all.map((c) => c.on), before = engineAsked(), thrown = countCheck.castable.length, on = arm === "on";
  for (const c of all) c.on = how.checked;
  let result: ReturnType<typeof simulateLegacy>;
  try {
    if (planted.throws !== undefined && on && how.checked) throw new Error(planted.throws);
    result = simulateLegacy(call.library, { ...call.options, piece: { from: piece.from, of: piece.of }, ...(how.memo ? { memoCheck: true } : {}),
      ...(watchFor === undefined ? {} : { rawTrace: (r) => { zones = planted.raw === undefined ? r : () => planted.raw!(r()); } } satisfies Partial<LegacyOptions>),
      readTrace: (cards) => { readings = planted.hide === undefined || !on ? cards : cards.map(planted.hide); watch = watchFor?.(readings, () => zones()); },
      stackTrace: (event, kind) => { if (event === EV_PUT && kind === OBJ_SPELL) puts[game] = puts[game]! + (on ? planted.puts ?? 1 : 1); },
      sightTrace: (e) => { put(e.trial, KIND[e.how], 0, e.card, "", e.turn); told(e, planted.sight, (w, x) => w.sight(x)); },
      actTrace: (e) => { put(e.trial, KIND.act, CLASSES.indexOf(e.cls), e.card, `${e.card}#${e.clause}`, e.turn); told(e, planted.act, (w, x) => w.act(x)); },
      spendTrace: (e) => { if (e.pips.length >= EVENTS) throw new Error(`cycling: a payment of ${e.pips.length} mana does not fit the log`); put(e.trial, KIND.spend, e.pips.length, "", "", e.turn); told(e, planted.spend, (w, x) => w.spend(x)); },
      cyclingTrace: (e) => { if (e.when === "cycle") put(e.trial, KIND.cycle, 0, e.card, "", e.turn); told(e, planted.cycling, (w, x) => w.cycling(x)); },
      clauseTrace: (e) => { put(e.trial, KIND[e.kind], e.event, e.kind === "pay" ? "" : e.card, e.clause ?? "", e.turn + TURNS * (e.hand + HANDS * (e.lib + LIBS * (e.gy + GRAVES * (e.life + LIFE0))))); told(e, planted.clause, (w, x) => w.clause(x)); },
      holdTrace: (g) => { lands[g.trial]![g.turn - 1] = g.landsOnBoard; put(g.trial, KIND.main, 0, "", "", g.turn + TURNS * (g.plays + 1024 * g.landsOnBoard)); },
    });
  } finally { all.forEach((c, i) => { c.on = was[i]!; }); countCheck.castable.length = thrown; if (how.checked) { const now = engineAsked(); for (const k of Object.keys(now) as Ask[]) asked[k] += now[k]! - before[k]!; } }
  const r = result as unknown as PerGame, recs = new Map<number, GameRecord>();
  return { codes, states, puts, readings, lands, r, rec: (g) => { let x = recs.get(g); if (x === undefined) recs.set(g, (x = { ...recordOf(r, g), lands: lands[g]! })); return x; }, digest: sha(JSON.stringify(simResultJson(result))) + (on && how.checked && (planted.deaf === true || (planted.memo === true && how.memo)) ? "!" : ""), ...(watch === undefined ? {} : { watch }) };
}

// --- one game against its twin
/** The first counter of a turn that differs; turn 0: one with a single value a game. */
function counterMoved(a: GameRecord, b: GameRecord): { turn: number; check: string } | undefined {
  const keys = [...new Set([...Object.keys(a), ...Object.keys(b)])];
  for (let t = 0; t < PORT_TURNS; t++) for (const n of keys) if (Math.max(a[n]?.length ?? 0, b[n]?.length ?? 0) > 1 && a[n]?.[t] !== b[n]?.[t]) return { turn: t + 1, check: n };
  for (const n of keys) if (Math.max(a[n]?.length ?? 0, b[n]?.length ?? 0) === 1 && a[n]?.[0] !== b[n]?.[0]) return { turn: 0, check: n };
  return undefined;
}
/** Every counter that differs, in any turn. */
export const countersMoved = (a: GameRecord, b: GameRecord): string[] => [...new Set([...Object.keys(a), ...Object.keys(b)])].filter((n) => JSON.stringify(a[n]) !== JSON.stringify(b[n])).sort();
/** THE FIRST DIFFERENCE of a game: a place in the two logs, which are one log before it, or `counter`: a turn whose counters differ before any event of a later turn does. Undefined for a game that is the same. */
export function firstDifference(a: Pick<Played, "codes" | "states" | "rec">, b: Pick<Played, "codes" | "states" | "rec">, g: number): { at: number; counter?: string } | undefined {
  const x = a.codes[g]!, y = b.codes[g]!, p = a.states[g]!, q = b.states[g]!, n = Math.min(x.length, y.length);
  let at = 0;
  while (at < n && x[at] === y[at] && p[at] === q[at]) at++;
  const log = at < n || x.length !== y.length, m = counterMoved(a.rec(g), b.rec(g));
  if (!log) return m === undefined ? undefined : { at, counter: m.check };
  const turn = turnOf(q[at] ?? p[at]!);
  // A counter of an earlier turn than the first event that differs is a difference of its own.
  return m !== undefined && m.turn > 0 && m.turn < turn ? { at, counter: m.check } : { at };
}
const NO_CYCLES = { land: "lands cycled that draw", spell: "spells cycled that draw", "typed land": "lands cycled that find", "typed spell": "spells cycled that find" } as const;
/** The figures of one game. Hand and life are read at the beginning of our end step, before the discard to seven; mana and spells count the end step before our next turn too. `other`: the same game of the other arm, for the lands this one cycled and that one played after. */
export function figuresAt(p: Played, g: number, names: Names, kinds: ReadonlyMap<number, Kind>, other: Played | undefined): Record<Measure, number> {
  const codes = p.codes[g]!, states = p.states[g]!, hand = [0, 0], casts = [0, 0], cycled = new Map<number, number[]>(), by: Record<string, number> = {};
  let spent = 0, life = 0, n = 0;
  for (let i = 0; i < codes.length; i++) {
    const c = codes[i]!, k = kindOf(c), s = states[i]!;
    if (k <= KIND.proliferate) life = lifeOf(s);
    if (k === KIND.spend) spent += eventOf(c);
    else if (k === KIND.cycle) { const w = kinds.get(cardOf(c))!; n++; by[w] = (by[w] ?? 0) + 1; if (w.endsWith("land")) cycled.set(cardOf(c), [...(cycled.get(cardOf(c)) ?? []), turnOf(s)]); }
    else if (emitted(c, EV_CAST)) { casts[1]!++; if (turnOf(s) <= 8) casts[0]!++; }
    else if (emitted(c, EV_END_STEP)) { if (turnOf(s) === 8) hand[0] = handOf(s); else if (turnOf(s) === 10) hand[1] = handOf(s); }
  }
  let given = 0;
  if (other !== undefined) for (const [card, turns] of cycled) { let more = other.codes[g]!.filter((c, i) => emitted(c, EV_LAND_PLAY) && cardOf(c) === card && turnOf(other.states[g]![i]!) >= turns[0]!).length - codes.filter((c, i) => emitted(c, EV_LAND_PLAY) && cardOf(c) === card && turnOf(states[i]!) >= turns[0]!).length; more = Math.max(0, more); given += Math.min(more, turns.length); }
  return { "cards seen by T8": p.r.cardsAvailableGames[7]![g]!, "cards seen by T10": p.r.cardsAvailableGames[9]![g]!, "spells cast by T8": casts[0]!, "spells cast by T10": casts[1]!, "lands on the battlefield at T8": p.lands[g]![7]!, "lands on the battlefield at T10": p.lands[g]![9]!, "hand at T8": hand[0]!, "hand at T10": hand[1]!, "mana spent by T10": spent,
    "turns with nothing to do": p.r.doNothingGames.reduce((x, t) => x + (t[g]! > 0 ? 1 : 0), 0), "life at T10": life, "cards cycled": n, ...Object.fromEntries(Object.entries(NO_CYCLES).map(([k, m]) => [m, by[k] ?? 0])), "lands cycled that the off arm later played": given } as Record<Measure, number>;
}
const WHAT: Readonly<Record<number, string>> = { 2: "land played", 3: "enters", 4: "dies", 5: "leaves", 6: "cast", 7: "draw", 8: "discarded", 9: "upkeep", 10: "end step", 12: "created", 13: "sacrificed", 14: "counter", 15: "life gained", 16: "life lost", 17: "shuffle", 18: "scry", 19: "surveil" };
function describe(p: Played, g: number, at: number, names: Names): string {
  const c = p.codes[g]![at];
  if (c === undefined) return "the game is over";
  const k = kindOf(c);
  return [k === KIND.emit ? WHAT[eventOf(c)] ?? `event ${eventOf(c)}` : KIND_NAMES[k]!, k === KIND.spend || k === KIND.pay ? String(eventOf(c)) : "", names.names[cardOf(c)]!, names.names[clauseOf(c)]!].filter((s) => s !== "").join(" ");
}

/** THE PRODUCT CALL OF A DECK, whole, both options: its digests, and the records of the games of each piece. */
export function wholeRun(deck: PortDeck, trials: number, planted: Planted = {}): WholeRow {
  const t0 = performance.now(), out: WholeRow = { deck: deck.id, digests: {}, records: {}, faults: noFaults(), ms: 0 };
  for (const arm of ["off", "on"] as const) {
    const pair = simulatePair(deck.commanders, deck.library, productOptions(deck, trials, arm));
    for (const play of PLAY) {
      const key = `${play} ${arm}`, call = callOf(deck, trials, play, arm), result = simulateLegacy(call.library, call.options), r = result as unknown as PerGame;
      out.digests[key] = productOf(play === "greedy" ? pair.greedy : pair.holdUp);
      if (productOf(simResultJson(result)) !== out.digests[key]) broke(out.faults, "product", `${key}: the call that counts each game is not the product's`);
      out.records[key] = piecesOf(trials).map((p) => recordsOf(r, p.from, p.n) + (planted.deaf === true && arm === "on" ? "!" : ""));
    }
  }
  out.ms = performance.now() - t0;
  return out;
}
function countCasts(p: Played, g: number): number { let n = 0; for (const c of p.codes[g]!) if (emitted(c, EV_CAST)) n++; return n; }
/** ONE PIECE OF A DECK: the two arms, greedy then hold-up, ON against OFF. `against`: the digests of the dry pass, and then the figures are worked out; without it the run is dry and there is none. */
export function pieceRun(deck: PortDeck, piece: { from: number; n: number }, trials: number, against: Readonly<Record<string, string>> | undefined, planted: Planted = {}): PieceRow {
  const measure = against !== undefined, t0 = performance.now(), whole = { ...piece, of: trials }, ours = colorsOf(deck.commanders);
  const out: PieceRow = { deck: deck.id, from: piece.from, seed: callOf(deck, 1, "greedy", "off").seed, touched: [], out: [], rows: [], faults: noFaults(), asked: noAsked(), allowed: noAllowed(), judged: noJudged(), digests: {}, records: {}, ms: 0 };
  const into = (b: Broken, play: string): void => { for (const k of Object.keys(b) as Fault[]) { out.faults[k].n += b[k].n; for (const x of b[k].first) if (out.faults[k].first.length < KEEP) out.faults[k].first.push(`${play} ${x}`); } };
  const cards = new Map([...deck.library, ...deck.commanders].map((d) => [d.card.name, d]));
  let at = "";
  try {
    for (const play of PLAY) {
      const names = new Names(), known: Known[] = [];
      const lean = (which: Arm): Played => {
        at = `${play} ${which}`;
        const p = playArm(deck, whole, play, which, names, planted, { checked: false, memo: false }, noAsked());
        out.digests[at] = p.digest; out.records[at] = recordsOf(p.r, 0, piece.n);
        if (measure) { const was = against[`${at} from ${piece.from}`]; if (p.digest !== was) broke(out.faults, "replay", `${at} from game ${piece.from}`); }
        return p;
      };
      const a = lean("off");
      let b = lean("on");
      at = `${play} on`;
      for (const r of b.readings) known.push(knownOf(r, cards.get(r.name)!, ours));
      const T = touchedOf(known), touched = planted.blind === true ? [] : [...T.touched.values()].sort((x, y) => (x.name < y.name ? -1 : 1));
      if (play === "greedy") { out.touched = touched; out.out = T.out; reading(known, T.touched, out); }
      else if (JSON.stringify(out.touched) !== JSON.stringify(touched)) throw new Error("the hold-up arm reads the cards otherwise than the greedy one");
      if (!measure && touched.length > 0) {
        const watchFor = (readings: readonly CardReading[], raw: () => RawGame): Watch => makeWatch(readings, cards, ours, raw);
        let mine = noAsked(), w = playArm(deck, whole, play, "on", names, planted, { checked: planted.quiet !== true, memo: planted.quiet !== true }, mine, watchFor);
        if (w.digest !== b.digest) {
          // `memoCheck` works every remembered answer out again, which changes play in a few decks (#2090). The arm is then played with the memories left alone and every other check and the watch on, and THAT play, which must be the one without a check, counts.
          mine = noAsked();
          w = playArm(deck, whole, play, "on", names, planted, { checked: true, memo: false }, mine, watchFor);
          if (w.digest === b.digest) pass(out.allowed, "memo", at); else broke(out.faults, "product", `${at} from game ${piece.from}: the checks change the game`);
        }
        b = w;
        for (const k of Object.keys(mine) as Ask[]) out.asked[k] += mine[k] + w.watch!.asked[k];
        into(w.watch!.faults, play);
        for (const k of Object.keys(out.judged) as Share[]) { out.judged[k].asked += w.watch!.judged[k].asked; out.judged[k].judged += w.watch!.judged[k].judged; }
        for (const k of Object.keys(out.allowed) as Allow[]) for (const [of, n] of Object.entries(w.watch!.allowed[k])) pass(out.allowed, k, of, n);
      }
      for (const [which, p] of [["off", a], ["on", b]] as const) for (let g = 0; g < piece.n; g++) { out.asked["game with its casts counted twice over"]++; const n = countCasts(p, g); if (n !== p.puts[g]) broke(out.faults, "casts", `${play} ${which} game ${g + piece.from}: ${n} casts are told and ${p.puts[g]} spells were put on the stack`); }
      const row = compare(a, b, { deck: deck.id, play, touched, names, piece, seed: out.seed, measure, unseen: planted.unseen === true });
      out.rows.push(row);
      if (touched.length === 0) { out.asked["deck without a card to cycle"]++; if (!row.identical || row.moved > 0) broke(out.faults, "same", play); }
    }
  } catch (e) { const what = `${at}: ${(e as Error).message.slice(0, 400)}`; broke(out.faults, /\bmore than \d+ (?:activations|triggers|objects)\b/.test(what) ? "bound" : "check", `from game ${piece.from}, ${what}`); out.rows = []; }
  out.ms = performance.now() - t0;
  return out;
}
/** IS THE CYCLING OF EACH CARD READ AS IT IS PRINTED: the same cards, for the same cost, to draw or to find a land? */
function reading(known: readonly Known[], touched: ReadonlyMap<string, Touched>, out: PieceRow): void {
  for (const k of known) {
    const { name } = k.r, x = k.r.cycles, mine = touched.has(name) ? k.way : undefined;
    if (x === undefined && mine === undefined && k.why === undefined) continue;
    out.asked["card read against its words"]++;
    if ((x === undefined) !== (mine === undefined)) broke(out.faults, "reading", `${name}: the engine ${x === undefined ? "does not cycle it" : "cycles it"}, and by its words ${mine === undefined ? `it is not (${k.why ?? "it prints none, or is held"})` : "it is"}`);
    else if (x !== undefined && (!samePips(x.pips, mine!.pips) || x.cost !== mine!.pips.length || x.finds !== (mine!.finds !== undefined))) broke(out.faults, "reading", `${name}: the engine cycles it for ${x.pips.join(",")}${x.finds ? " to find" : ""}, and it prints ${mine!.cost.join("")}`);
  }
}
interface Ctx { deck: string; play: Play; touched: readonly Touched[]; names: Names; piece: { from: number; n: number }; seed: number; measure: boolean; unseen: boolean }
function compare(a: Played, b: Played, c: Ctx): CyclingRow {
  const { names } = c, kinds = new Map(c.touched.map((t) => [names.of(t.name), t.kinds[0]!])), all = new Map(c.touched.map((t) => [names.of(t.name), t.kinds]));
  const row: CyclingRow = { deck: c.deck, play: c.play, games: c.piece.n, moved: 0, reasons: noReasons(), unexplained: 0, firstUnexplained: [], identical: a.digest === b.digest }, figures: Figures = {};
  for (let g = 0; g < c.piece.n; g++) {
    const diff = firstDifference(a, b, g), old = c.measure ? figuresAt(a, g, names, kinds, undefined) : undefined, now = c.measure ? figuresAt(b, g, names, kinds, a) : undefined;
    if (old !== undefined && now !== undefined) addGame(figures, "pooled", old, now);
    if (diff === undefined) {
      const m = old === undefined || now === undefined ? undefined : MEASURES.find((x) => old[x] !== now[x]);
      if (m !== undefined) throw new Error(`cycling: game ${g + c.piece.from} is not marked moved and its ${m} is not the same`);
      continue;
    }
    row.moved++;
    row.identical = false;
    if (old !== undefined && now !== undefined) {
      addGame(figures, "moved", old, now);
      const seen = new Set(b.codes[g]!.filter((x) => kindOf(x) === KIND.cycle).flatMap((x) => all.get(cardOf(x)) ?? []));
      for (const k of seen) { addGame(figures, k, old, now); if (seen.size === 1) addGame(figures, `${k}, alone`, old, now); }
    }
    const x = b.codes[g]![diff.at];
    if (!c.unseen && diff.counter === undefined && x !== undefined && kindOf(x) === KIND.cycle && all.has(cardOf(x))) { row.reasons[REASONS[0]]++; continue; }
    // The engine notes what is spent late in a turn only where something may be: with the option on it counts such turns in more games, and plays each alike (every event of the two logs is the same).
    if (diff.counter !== undefined && diff.at === a.codes[g]!.length && diff.at === b.codes[g]!.length && countersMoved(a.rec(g), b.rec(g)).join() === "underReserved") { row.reasons[REASONS[1]]++; continue; }
    row.unexplained++;
    const what = (p: Played): string => (diff.counter === undefined ? describe(p, g, diff.at, names) : `${diff.counter} differs, and then: ${describe(p, g, diff.at, names)}`);
    if (row.firstUnexplained.length < KEEP) row.firstUnexplained.push({ deck: c.deck, play: c.play, seed: c.seed, trial: g + c.piece.from, turn: turnOf(b.states[g]![diff.at] ?? a.states[g]![diff.at] ?? 0), off: what(a), on: what(b) });
  }
  if (a.digest !== b.digest && row.moved === 0) { row.unexplained++; row.firstUnexplained.push({ deck: c.deck, play: c.play, seed: c.seed, trial: -1, turn: 0, off: "the full result", on: "is not the same, and no game differs" }); }
  if (c.measure) row.figures = figures;
  return row;
}
