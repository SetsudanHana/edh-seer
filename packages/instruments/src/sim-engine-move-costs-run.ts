/** ONE DECK OF `sim-engine-move.ts --mode costs` (#1993; the rules and the figures are `sim-engine-move-costs-core.ts`'s): the three arms played through the product call's own options with the engine's hooks on, the games compared one by one, the payments counted, and the same six results asked of `simulatePair` with no hook. Runs in a worker; pure but for `node:crypto`. */
import { createHash } from "node:crypto";
import { extraCheck, simulateLegacy, type CardReading, type ExtraPayment } from "@edh-seer/matcher/sim-engine-legacy";
import { EV_CAST, EV_DRAW, EV_END_STEP } from "@edh-seer/matcher/sim-events";
import { legacyCallOf, pairArmOptions, simResultJson, simulatePair, type SimPairOptions } from "@edh-seer/matcher/sim-entry";
import { countsAsLand } from "@edh-seer/matcher/typeline";
import { segment } from "@edh-seer/tagger/segment";
import { PORT_TURNS, type PortDeck } from "./sim-engine-port-core.js";
import { compareRecords, type GameRecord } from "./sim-engine-move-core.js";
import { addTo, CAUSES, isBlank, KINDS, landDeck, MEASURES, noCauses, noKinds, noNotes, NOTES, noSums, PLAY, printedSize, touchedOf, VERSUS, type Cause, type CostsDeck, type CostsPaid, type CostsRow, type Kind, type Measure, type Play, type Sums, type Unexplained, type Touched, type Versus } from "./sim-engine-move-costs-core.js";

/** A fault planted by a test: `blind`, a kind of touched card is not read; `unseen`, no sighting is recorded; `ready`, no card is read as waiting; `still`, no card is read as one that moves a tutor's choice; `pay`, what the engine's payments are taken to be; `deaf`, one arm's hooks change its result; `throws`, an arm throws as a check of the engine does. */
export interface Faults { blind?: Kind; unseen?: boolean; ready?: boolean; still?: boolean; pay?: "drop" | "twice" | "size" | "floor"; deaf?: boolean; throws?: string }
type Arm = "0" | Versus;
const OPTIONS: Record<Arm, Pick<SimPairOptions, "halfCards" | "extraCosts">> = { 0: {}, A: { halfCards: true }, AB: { halfCards: true, extraCosts: true } };

// --- the log of a game: two numbers an event, what happened and to which card, and the state it happened in
const KIND = { emit: 0, fire: 1, step: 2, "resolve-end": 3, discard: 4, "to-library": 5, proliferate: 6, seven: 7, "found-hand": 8, "found-battlefield": 9, "found-library": 10, act: 11, main: 12 } as const;
const KIND_NAMES = Object.keys(KIND), EVENTS = 64, CARDS = 1024, CLAUSES = 2 ** 24;
const CLASSES = ["ramp", "draw", "tutor", "minor"] as const;
const kindOf = (code: number): number => code % 16, eventOf = (code: number): number => Math.floor(code / 16) % EVENTS, cardOf = (code: number): number => Math.floor(code / CARDS) % (CLAUSES / CARDS);
/** An event the clause engine emits, of a kind of `sim-events`. */
const emitted = (code: number, event: number): boolean => code % CARDS === KIND.emit + 16 * event;
const TURNS = 16, HANDS = 128, LIBS = 128, GRAVES = 256, LIFE0 = 2 ** 12;
const turnOf = (state: number): number => state % TURNS, handOf = (state: number): number => Math.floor(state / TURNS) % HANDS, lifeOf = (state: number): number => Math.floor(state / (TURNS * HANDS * LIBS * GRAVES)) - LIFE0;
class Names { readonly ids = new Map<string, number>(); readonly names: string[] = []; of(n: string): number { let i = this.ids.get(n); if (i === undefined) { i = this.names.length; this.ids.set(n, i); this.names.push(n); } return i; } }
interface Pay extends ExtraPayment { rock: boolean }
/** A tutor's choice: its place in the log (the event that comes next), the stream before and after it, the cards of the library it could find and the one it found. */
interface Choice { at: number; before: number; after: number; pool: string[]; card: string | undefined }
interface Played {
  codes: number[][]; states: number[][]; /** How many numbers the game had drawn from its policy stream at each event of the log. */ drawn: number[][]; tutors: Choice[][]; readings: readonly CardReading[]; pays: Pay[]; plays: number[][]; lands: number[][]; plain: number[][];
  r: PerGame; digest: string; /** The result without its per-game columns, as the product call returns it. */ product: string; rec(g: number): GameRecord;
}
type Per = number[][];
interface PerGame { manaAt: Per; cardsAvailableGames: Per; doNothingGames: Per; doNothingPayable: Per; doNothingHeld: Per; heldManaUpGames: Record<string, Per>; landsInHandGames: Record<string, Per>; neverCastableGames: number[]; underReservedGames?: Per; firstHeldTurn?: number[]; firstHeldSeen?: number[] }
/** The per-game columns, which the product call does not ask for. */
const PER_GAME = ["cardsAvailableGames", "cardsAvailableBottomed", "doNothingGames", "doNothingPayable", "doNothingHeld", "doNothingOther", "heldManaUpGames", "landsInHandGames", "neverCastableGames", "underReservedGames", "firstHeldTurn", "firstHeldSeen"];
const withoutGames = (r: object): string => JSON.stringify(Object.fromEntries(Object.entries(r).filter(([k]) => !PER_GAME.includes(k))));

const productOptions = (deck: PortDeck, trials: number, arm: Arm): SimPairOptions => ({ trials, turns: PORT_TURNS, answers: deck.answers, protection: deck.protection, ...OPTIONS[arm] });
/** One arm, greedy or hold-up, with every hook on. `extraCheck` is on in every arm: the engine throws on a cast or a use whose cost is not paid once and in full, on life below 10 for a cost and on a victim the rulings do not allow; a skipped trigger that would have fired throws with or without it. */
export function playArm(deck: PortDeck, trials: number, play: Play, arm: Arm, names = new Names(), faults: Faults = {}): Played {
  const codes: number[][] = Array.from({ length: trials }, () => []), states: number[][] = Array.from({ length: trials }, () => []), pays: Pay[] = [];
  const row = (): number[][] => Array.from({ length: trials }, () => Array<number>(PORT_TURNS).fill(0)), plays = row(), lands = row(), plain = row();
  const drawn: number[][] = Array.from({ length: trials }, () => []), tutors: Choice[][] = Array.from({ length: trials }, () => []), stream = Array<number>(trials).fill(0);
  let readings: readonly CardReading[] = [], rocks = 0;
  const put = (g: number, kind: number, event: number, card: string, clause: string, state: number): void => { codes[g]!.push(kind + 16 * event + CARDS * names.of(card) + CLAUSES * names.of(clause)); states[g]!.push(state); drawn[g]!.push(stream[g]!); };
  names.of("");
  const call = legacyCallOf(deck.commanders, deck.library, pairArmOptions({ ...productOptions(deck, trials, arm), cardsAvailable: "perGame", doNothing: "perGame", heldManaUp: "perGame", landsInHand: "perGame", neverCastable: "perGame" }, play === "greedy" ? 0 : "held"));
  const was = { on: extraCheck.on, seen: extraCheck.seen };
  extraCheck.on = true; rocks = extraCheck.rocks;
  extraCheck.seen = (p) => { const rock = extraCheck.rocks > rocks; rocks = extraCheck.rocks; pays.push({ ...p, rock }); };
  let result: ReturnType<typeof simulateLegacy>;
  try {
    if (faults.throws !== undefined && arm === "AB") throw new Error(faults.throws);
    result = simulateLegacy(call.library, { ...call.options,
      readTrace: (cards) => { readings = cards; },
      policyTrace: (g) => { stream[g]!++; },
      tutorTrace: (e) => {
        const l = tutors[e.trial]!;
        if (e.when === "asked") l.push({ at: codes[e.trial]!.length, before: stream[e.trial]!, after: 0, pool: e.pool, card: undefined });
        else { const c = l.at(-1)!; c.after = stream[e.trial]!; c.card = e.card; }
      },
      sightTrace: (e) => { if (faults.unseen !== true) put(e.trial, KIND[e.how], 0, e.card, "", e.turn); },
      actTrace: (e) => { put(e.trial, KIND.act, CLASSES.indexOf(e.cls), e.card, `#${e.clause}`, e.turn); },
      clauseTrace: (e) => { put(e.trial, KIND[e.kind], e.event, e.card, e.clause ?? "", e.turn + TURNS * (e.hand + HANDS * (e.lib + LIBS * (e.gy + GRAVES * (e.life + LIFE0))))); },
      holdTrace: (g) => { plays[g.trial]![g.turn - 1] = g.plays; lands[g.trial]![g.turn - 1] = g.landsOnBoard; plain[g.trial]![g.turn - 1] = g.plain; put(g.trial, KIND.main, 0, "", "", g.turn + TURNS * (g.plays + 1024 * g.landsOnBoard)); },
    });
  } finally { extraCheck.on = was.on; extraCheck.seen = was.seen; }
  const r = result as unknown as PerGame, json = simResultJson(result);
  const rec = (g: number): GameRecord => {
    const col = (p: Per | undefined): number[] => Array.from({ length: PORT_TURNS }, (_, t) => p?.[t]?.[g] ?? -1);
    const out: GameRecord = { mana: col(r.manaAt), cardsAvailable: col(r.cardsAvailableGames), doNothing: col(r.doNothingGames), doNothingPayable: col(r.doNothingPayable), doNothingHeld: col(r.doNothingHeld), underReserved: col(r.underReservedGames), plainCast: plain[g]!, lands: lands[g]!, plays: plays[g]!,
      neverCastable: [r.neverCastableGames[g] ?? -1], firstHeldTurn: [r.firstHeldTurn?.[g] ?? -1], firstHeldSeen: [r.firstHeldSeen?.[g] ?? -1] };
    for (const [k, p] of Object.entries(r.heldManaUpGames)) out[`heldManaUp.${k}`] = col(p);
    for (const [k, p] of Object.entries(r.landsInHandGames)) out[`landsInHand.${k}`] = col(p);
    return out;
  };
  return { codes, states, drawn, tutors, readings, pays, plays, lands, plain, r, rec, digest: createHash("sha256").update(JSON.stringify(json)).digest("hex"), product: withoutGames(json) + (faults.deaf === true && arm === "AB" ? "!" : "") };
}

// --- one game against its twin
/** The counters taken as the turn opens, after the land drop and before anything is cast. */
const atOpen = (column: string): boolean => column.startsWith("doNothing") || column.startsWith("landsInHand.");
/** THE FIRST DIFFERENCE of a game, as a place in the two logs (they are one log before it), or undefined for a game that is the same. `counter`: the logs are the same there and a counter of the turn differs: its place is the end of what the counter reads, the opening of the turn (before the first cast or ability) or the end of its main phase; a counter with one value a game is read at the end. */
export function firstDifference(a: Played, b: Played, g: number): { at: number; counter?: string; log: boolean; record: boolean } | undefined {
  const x = a.codes[g]!, y = b.codes[g]!, p = a.states[g]!, q = b.states[g]!, n = Math.min(x.length, y.length);
  let at = 0;
  while (at < n && x[at] === y[at] && p[at] === q[at]) at++;
  const log = at < n || x.length !== y.length, ra = a.rec(g), rb = b.rec(g), m = compareRecords(ra, rb);
  if (!log && m === undefined) return undefined;
  if (m === undefined) return { at, log, record: false };
  let place = x.length, counter = m.check;
  if (m.turn > 0) {
    const open = Object.keys(ra).find((k) => atOpen(k) && ra[k]![m.turn - 1] !== rb[k]![m.turn - 1]);
    if (open !== undefined) counter = open;
    for (let i = 0; i < x.length; i++) if (turnOf(p[i]!) === m.turn && (kindOf(x[i]!) === KIND.main || (open !== undefined && (kindOf(x[i]!) === KIND.act || emitted(x[i]!, EV_CAST))))) { place = kindOf(x[i]!) === KIND.main && open === undefined ? i : i - 1; break; }
  }
  return log && at <= place ? { at, log, record: true } : { at: place, counter, log, record: true };
}
/** Is this event one by which a player sees a card: a hand of seven of any mulligan, a draw, or a search's find? */
const isSight = (code: number): boolean => { const k = kindOf(code); return (k >= KIND.seven && k <= KIND["found-library"]) || emitted(code, EV_DRAW); };
/** The bits of the kinds of touched card seen in either arm at or before the first difference; `start` those of the command zone, seen from the first. */
export function sightedBy(a: Played, b: Played, g: number, at: number, bits: ReadonlyMap<number, number>, start: number): number {
  let seen = start;
  const x = a.codes[g]!, y = b.codes[g]!;
  for (let i = 0; i <= at && i < x.length; i++) if (isSight(x[i]!)) seen |= bits.get(cardOf(x[i]!)) ?? 0;
  if (at >= 0 && at < y.length && isSight(y[at]!)) seen |= bits.get(cardOf(y[at]!)) ?? 0;
  return seen;
}
/** IS THE FIRST DIFFERENCE A FETCHED LAND: at one place, each arm's search finds a land and the two are not the same one? "battlefield", or "hand" for the half of a split search that goes to the hand (Cultivate), chosen by the same weight as the one the same search puts onto the battlefield right after; a tutor's land is chosen by no weight and is none. */
export function fetchedLand(a: Played, b: Played, g: number, at: number, land: (card: number) => boolean): "battlefield" | "hand" | undefined {
  const x = a.codes[g]!, y = b.codes[g]!;
  if (at >= x.length || at >= y.length || cardOf(x[at]!) === cardOf(y[at]!) || kindOf(x[at]!) !== kindOf(y[at]!) || !land(cardOf(x[at]!)) || !land(cardOf(y[at]!))) return undefined;
  if (kindOf(x[at]!) === KIND["found-battlefield"]) return "battlefield";
  const split = (l: readonly number[]): boolean => { for (let i = at + 1; i < l.length; i++) { const k = kindOf(l[i]!); if (k === KIND["found-battlefield"]) return true; if (k === KIND["resolve-end"] || k === KIND.act || k === KIND.main || emitted(l[i]!, EV_CAST)) return false; } return false; };
  return kindOf(x[at]!) === KIND["found-hand"] && split(x) && split(y) ? "hand" : undefined;
}

const accelOf = (r: CardReading): string => r.marks.split(" ").filter((m) => !["draw", "tutor", "fixer", "ritual", "plain"].includes(m)).join(" ");
/** The cards that move a tutor's choice from the library: one that waits in the new arm, and one whose accelerant mark is not the same in the two. */
export function tutorMovers(off: readonly CardReading[], now: readonly CardReading[]): Set<string> {
  const was = new Map(off.map((r) => [r.name, r]));
  return new Set(now.filter((r) => (r.extra === null && !r.held) || accelOf(r) !== accelOf(was.get(r.name)!)).map((r) => r.name));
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

interface Facts { names: Names; blanks: ReadonlySet<number>; rocks: ReadonlySet<string>; /** The abilities by which a nonbasic land gives itself up. */ lands: ReadonlySet<string> }
/** The figures of one game, and what it gave up by T6. */
function figuresAt(p: Played, g: number, f: Facts): { of: Record<Measure, number>; hands: number; rock: boolean; /** Uses by T6 of each ability of `Facts.lands`. */ lands: ReadonlyMap<string, number> } {
  const codes = p.codes[g]!, states = p.states[g]!, lands = new Map<string, number>();
  let casts = 0, blanks = 0, hand = 0, life = 0, sevens = 0, minor = 0, done = 0, rock = false, nothing = 0, nothingMinor = 0;
  for (let i = 0; i < codes.length; i++) {
    const c = codes[i]!, k = kindOf(c), s = states[i]!;
    if (k <= KIND.proliferate) life = lifeOf(s);
    if (k === KIND.seven) sevens++;
    else if (k === KIND.act) {
      // A use after the turn's main phase (the end step before our next turn) is no part of what the turn did (`HoldTurn.plays`).
      if (turnOf(s) > done && eventOf(c) === CLASSES.indexOf("minor")) minor++;
      if (turnOf(s) <= 6) { const key = `${f.names.names[cardOf(c)]}${f.names.names[Math.floor(c / CLAUSES)]}`; if (f.rocks.has(key)) rock = true; else if (f.lands.has(key)) lands.set(key, (lands.get(key) ?? 0) + 1); }
    } else if (k === KIND.main) {
      done = turnOf(s);
      const code = p.r.doNothingGames[done - 1]![g]!;
      if (code > 0) nothing++;
      if (code > 0 || (minor > 0 && p.plays[g]![done - 1] === minor)) nothingMinor++;
      minor = 0;
    } else if (emitted(c, EV_CAST)) { casts++; if (f.blanks.has(cardOf(c))) blanks++; }
    else if (emitted(c, EV_END_STEP) && turnOf(s) === 8) hand = handOf(s);
  }
  return { hands: sevens / 7, rock, lands, of: {
    "cards seen by T8": p.r.cardsAvailableGames[7]![g]!, "hand at T8": hand, "lands on the battlefield at T8": p.lands[g]![7]!, "spells cast by T10": casts, "spells cast by T10, blanks left out": casts - blanks,
    "do-nothing turns": nothing, "do-nothing turns, minor uses counted as nothing": nothingMinor, "P(6 or more mana at T6)": p.r.manaAt[5]![g]! >= 6 ? 1 : 0, "held with mana up at T8": p.r.heldManaUpGames.answer![7]![g]! > 0 ? 1 : 0, "life at T10": life, mulligans: sevens / 7 - 1 } };
}

const WHAT: Readonly<Record<number, string>> = { [EV_CAST]: "cast", [EV_DRAW]: "draw", [EV_END_STEP]: "end step", 2: "land played", 3: "enters", 4: "dies", 5: "leaves", 8: "discarded", 9: "upkeep", 13: "sacrificed", 14: "counter", 15: "life gained", 16: "life lost", 17: "shuffle", 18: "scry", 19: "surveil" };
function describe(p: Played, g: number, at: number, names: Names): string {
  const c = p.codes[g]![at];
  if (c === undefined) return "the game is over";
  const k = kindOf(c), clause = names.names[Math.floor(c / CLAUSES)]!;
  return [k === KIND.emit ? WHAT[eventOf(c)] ?? `event ${eventOf(c)}` : KIND_NAMES[k]!, names.names[cardOf(c)]!, clause].filter((s) => s !== "").join(" ");
}

/** R3, counted apart from the engine's checks: for each card whose casting or ability has a cost beside mana, as many payments as casts or uses, none for a card that waits (nor a cast of it), each of the size the engine read and the size the printed words say, and life left at 10 or more. */
function countPayments(deck: PortDeck, p: Played, names: Names, into: CostsPaid, faults: Faults): void {
  let pays = p.pays;
  if (faults.pay === "drop") pays = pays.slice(1);
  else if (faults.pay === "twice") pays = [...pays, ...pays.slice(0, 1)];
  else if (faults.pay === "size") pays = pays.map((x, i) => (i === 0 ? { ...x, discarded: [...x.discarded, "?"] } : x));
  else if (faults.pay === "floor") pays = pays.map((x, i) => (i === 0 ? { ...x, life: 1, left: 9 } : x));
  const bad = (s: string): void => { if (into.bad.length < 20) into.bad.push(s); };
  const colours = new Set(deck.commanders.flatMap((d) => d.card.colorIdentity ?? [])).size, casts = new Map<string, number>();
  for (const l of p.codes) for (const c of l) if (emitted(c, EV_CAST) || kindOf(c) === KIND.act) { const key = `${names.names[cardOf(c)]}${kindOf(c) === KIND.act ? names.names[Math.floor(c / CLAUSES)] : ""}`; casts.set(key, (casts.get(key) ?? 0) + 1); }
  const cards = new Map([...deck.library, ...deck.commanders].map((d) => [d.card.name, d.card]));
  const keyOf = (x: Pay): string => `${x.card}${x.clause === null ? "" : x.clause.slice(x.clause.lastIndexOf("#"))}`, left = new Map<string, Pay[]>();
  for (const x of pays) { const l = left.get(keyOf(x)); if (l === undefined) left.set(keyOf(x), [x]); else l.push(x); }
  const ask = (key: string, extra: NonNullable<CardReading["extra"]>, words: string, name: string, ability: boolean): void => {
    const l = (left.get(key) ?? []).filter((x) => !x.rock), n = casts.get(key) ?? 0;
    left.delete(key);
    if (ability) into.abilities += l.length; else into.spells += l.length;
    if (l.length !== n) bad(`${key}: ${n} ${ability ? "use" : "cast"}(s) and ${l.length} payment(s)`);
    const print = printedSize(words, name), life = extra.life === "commander-colors" ? colours : extra.life ?? 0;
    if (print === null) { if (!into.unread.includes(key)) into.unread.push(key); }
    else if (print.discard !== (extra.discard?.n ?? 0) || print.land !== (extra.discard?.land === true) || print.sacrifice !== (extra.sacrifice?.n ?? 0) || (print.life === "colours" ? colours : print.life) !== life) bad(`${key}: the cost read is not the printed one`);
    for (const x of l) if (x.discarded.length !== (extra.discard?.n ?? 0) || x.sacrificed.length !== (extra.sacrifice?.n ?? 0) || x.life !== life || (x.life > 0 && x.left < 10)) bad(`${key}, game ${x.trial} T${x.turn}: ${x.discarded.length} discarded, ${x.sacrificed.length} sacrificed, ${x.life} life paid and ${x.left} left`);
  };
  for (const r of p.readings) {
    const card = cards.get(r.name)!, segs = segment(card.oracleText ?? "", [...(card.keywords ?? [])], card.typeLine ?? "");
    if (r.extra === null && !r.held && (casts.get(r.name) ?? 0) > 0) bad(`${r.name} waits for its cost and is cast ${casts.get(r.name)} time(s)`);
    else if (r.extra != null) ask(r.name, r.extra, /as an additional cost to cast this spell, ([^.\n]*)/i.exec(card.oracleText ?? "")?.[1] ?? "", r.name, false);
    for (const x of r.acts) if (x.extra !== undefined) ask(`${r.name}#${x.clause}`, x.extra, segs.find((s) => s.id === x.clause)?.cost ?? "", r.name, true);
  }
  for (const [key, l] of left) { const own = l.filter((x) => x.rock).length; into.rocks += own; if (own < l.length) bad(`${key}: ${l.length - own} payment(s) for no cost that was read`); }
}

const KEEP = 5;
/** The first unexplained games of a row, those that are not the tutor case before those that are: when the owner takes the tutor case as explained, the game that still fails R2 is one of the named. */
export function keepUnexplained(kept: Unexplained[], u: Unexplained): void {
  const others = kept.findIndex((x) => x.note === "TUTOR"), at = u.note === "TUTOR" || others < 0 ? kept.length : others;
  kept.splice(at, 0, u);
  if (kept.length > KEEP) kept.pop();
}
/** Was some ability used more often in the new arm? Counted per ability: a land that both arms give up (a Panorama) hides no other. */
const moreUsed = (old: ReadonlyMap<string, number>, now: ReadonlyMap<string, number>): boolean => [...now].some(([k, n]) => n > (old.get(k) ?? 0));
/** ONE DECK: the three arms, greedy then hold-up; A and AB against 0. */
export function costsRun(deck: PortDeck, trials: number, faults: Faults = {}): Omit<CostsDeck, "deck"> {
  const t0 = performance.now(), paid: CostsPaid = { spells: 0, abilities: 0, rocks: 0, unread: [], bad: [] };
  const out: Omit<CostsDeck, "deck"> = { touched: { A: [], AB: [] }, outside: [], waits: [], blanks: [], landDeck: false, rows: [], paid, notProduct: [], ms: 0 };
  let at = "";
  try {
    const products: Record<string, string> = {};
    for (const arm of ["0", ...VERSUS] as const) { at = `the product call of arm ${arm}`; const p = simulatePair(deck.commanders, deck.library, productOptions(deck, trials, arm)); products[`greedy ${arm}`] = JSON.stringify(p.greedy); products[`hold-up ${arm}`] = JSON.stringify(p.holdUp); }
    for (const play of PLAY) {
      const names = new Names(), arms = {} as Record<Arm, Played>;
      for (const arm of ["0", ...VERSUS] as const) { at = `${play} ${arm}`; arms[arm] = playArm(deck, trials, play, arm, names, faults); if (arms[arm].product !== products[at]) out.notProduct.push(at); }
      at = play;
      const T = Object.fromEntries(VERSUS.map((v) => [v, touchedOf(arms["0"].readings, arms.A.readings, arms.AB.readings, v, faults.blind)])) as Record<Versus, ReturnType<typeof touchedOf>>, touched = { A: [...T.A.touched.values()], AB: [...T.AB.touched.values()] };
      const waits = arms.AB.readings.filter((r) => r.extra === null && !r.held), off = new Map(arms["0"].readings.map((r) => [r.name, r])), blanks = waits.filter((r) => isBlank(off.get(r.name)!, r)).map((r) => r.name);
      if (play === "greedy") Object.assign(out, { touched, outside: [...new Set(VERSUS.flatMap((v) => T[v].outside))], waits: waits.map((r) => r.name), blanks, landDeck: landDeck(touched.AB, arms.AB.readings) });
      else if (JSON.stringify(out.touched) !== JSON.stringify(touched)) throw new Error("the hold-up arm reads the cards otherwise than the greedy one");
      countPayments(deck, arms.AB, names, paid, faults);
      const givesUp = (is: (r: CardReading, x: CardReading["acts"][number]) => boolean): Set<string> => new Set(arms.AB.readings.flatMap((r) => r.acts.filter((x) => x.sacrificeSelf && is(r, x)).map((x) => `${r.name}#${x.clause}`)));
      const facts: Facts = { names, blanks: new Set(blanks.map((n) => names.of(n))), rocks: givesUp((r, x) => !r.land && x.source && x.cls !== "ramp"), lands: givesUp((r) => r.land && !r.basic) };
      const landNames = new Set([...deck.library, ...deck.commanders].filter((d) => countsAsLand(d.card)).map((d) => d.card.name)), basics = new Set(arms.AB.readings.filter((r) => r.basic).map((r) => r.name));
      const base = Array.from({ length: trials }, (_, g) => figuresAt(arms["0"], g, facts));
      for (const versus of VERSUS) out.rows.push(compare(deck, play, versus, arms["0"], arms[versus], { touched: T[versus].touched, movers: faults.still === true ? new Set() : tutorMovers(arms["0"].readings, arms[versus].readings), facts, base, trials, landNames, basics, waits: faults.ready !== true && arms[versus].readings.some((r) => r.extra === null && !r.held) }));
    }
  } catch (e) { out.threw = `${at}: ${(e as Error).message.slice(0, 300)}`; out.rows = []; }
  out.ms = performance.now() - t0;
  return out;
}
interface Ctx { touched: ReadonlyMap<string, Touched>; movers: ReadonlySet<string>; facts: Facts; base: ReturnType<typeof figuresAt>[]; trials: number; landNames: ReadonlySet<string>; basics: ReadonlySet<string>; waits: boolean }
function compare(deck: PortDeck, play: Play, versus: Versus, a: Played, b: Played, c: Ctx): CostsRow {
  const { names } = c.facts, bitsOf = (t: Touched): number => t.kinds.reduce((n, k) => n | (1 << KINDS.indexOf(k)), 0);
  const bits = new Map([...c.touched.values()].map((t) => [names.of(t.name), bitsOf(t)]));
  const heads = deck.commanders.map((d) => d.card.name).filter((n) => c.touched.has(n)), start = heads.reduce((n, h) => n | bits.get(names.of(h))!, 0);
  const land = (card: number): boolean => c.landNames.has(names.names[card]!);
  const gaveLand = new Set(b.pays.filter((x) => x.turn <= 6 && x.sacrificed.some((n) => c.landNames.has(n) && !c.basics.has(n))).map((x) => x.trial));
  const measures = MEASURES.filter((m) => play === "hold-up" || m !== "held with mana up at T8"), sums = (): Partial<Record<Measure, Sums>> => Object.fromEntries(measures.map((m) => [m, noSums()]));
  const row: CostsRow = { deck: deck.id, play, versus, games: c.trials, moved: 0, counterOnly: 0, countersMoved: 0, weighed: 0, weighedToHand: 0, unexplained: 0, firstUnexplained: [], notes: noNotes(), atFirst: 0, cardsOfT: c.touched.size, commandersOfT: heads, identical: a.digest === b.digest, pooled: sums(), within: sums(), kinds: noKinds(), p6: noCauses() };
  for (let g = 0; g < c.trials; g++) {
    const old = c.base[g]!, now = figuresAt(b, g, c.facts), diff = firstDifference(a, b, g);
    for (const m of measures) addTo(row.pooled[m]!, old.of[m], now.of[m]);
    if (diff === undefined) {
      const m = measures.find((x) => old.of[x] !== now.of[x]);
      if (m !== undefined) throw new Error(`costs: game ${g} is not marked moved and its ${m} went ${old.of[m]} -> ${now.of[m]}`);
      continue;
    }
    row.moved++;
    if (diff.log) row.identical = false;
    if (!diff.log) row.counterOnly++;
    if (diff.record) row.countersMoved++;
    for (const m of measures) addTo(row.within[m]!, old.of[m], now.of[m]);
    const seen = sightedBy(a, b, g, diff.at, bits, start);
    for (const [i, k] of KINDS.entries()) if ((seen & (1 << i)) !== 0) {
      const r = row.kinds[k], m = "cards seen by T8";
      r.games++; addTo(r.cards, old.of[m], now.of[m]);
      if (seen === 1 << i) { r.alone++; addTo(r.cardsAlone, old.of[m], now.of[m]); }
    }
    if (seen === 0) {
      const f = c.waits && diff.counter === undefined ? fetchedLand(a, b, g, diff.at, land) : undefined;
      if (f === "battlefield") row.weighed++; else if (f === "hand") row.weighedToHand++;
      else {
        row.unexplained++;
        const x = a.codes[g]!, found = (code: number | undefined): boolean => code !== undefined && kindOf(code) >= KIND["found-hand"] && kindOf(code) <= KIND["found-library"];
        const note = isTutor(a, b, g, diff.at, c.movers) ? NOTES[0] : NOTES[diff.counter === undefined && found(x[diff.at]) && found(b.codes[g]![diff.at]) ? 1 : x.slice(0, diff.at).some(found) ? 2 : 3];
        const what = (p: Played): string => (diff.counter === undefined ? describe(p, g, diff.at, names) : `${diff.counter} differs after: ${describe(p, g, diff.at, names)}`);
        row.notes[note]++;
        keepUnexplained(row.firstUnexplained, { deck: deck.id, play, versus, trial: g, turn: turnOf(a.states[g]![diff.at] ?? b.states[g]![diff.at] ?? 0), old: what(a), now: what(b), note });
      }
    } else if (diff.counter === undefined && sightedBy(a, b, g, diff.at - 1, bits, start) === 0) row.atFirst++;
    const was6 = old.of["P(6 or more mana at T6)"], is6 = now.of["P(6 or more mana at T6)"];
    if (was6 !== is6) {
      const why = ([[now.rock, CAUSES[0]], [gaveLand.has(g) || moreUsed(old.lands, now.lands), CAUSES[1]], [old.hands !== now.hands, CAUSES[2]]] as [boolean, Cause][]).filter(([x]) => x).map(([, k]) => k);
      row.p6[why.length === 0 ? CAUSES[4] : why.length > 1 ? CAUSES[3] : why[0]!][was6 > is6 ? "lost" : "won"]++;
    }
  }
  return row;
}
