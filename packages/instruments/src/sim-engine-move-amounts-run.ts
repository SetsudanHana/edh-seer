/** ONE DECK OF `sim-engine-move.ts --mode amounts` (#1993; what is touched, a fault and a figure are `sim-engine-move-amounts-core.ts`'s): the two arms played through the product call's own options with the engine's hooks and checks on, the games compared one by one, the ON arm's trace held to a count made here, and the same results asked of `simulatePair` with no hook. Runs in a worker; pure but for `node:crypto`. */
import { createHash } from "node:crypto";
import { countCheck, COUNTS } from "@edh-seer/matcher/sim-counts";
import { boardCheck, extraCheck, simulateLegacy, zoneCheck, type AfterPlay, type CardReading, type ClauseReading, type LegacyOptions, type RawGame } from "@edh-seer/matcher/sim-engine-legacy";
import { heldUpCheck } from "@edh-seer/matcher/sim-engine-support";
import { EV_PUT, OBJ_SPELL } from "@edh-seer/matcher/sim-stack";
import { EV_BEGIN_COMBAT, EV_CAST, EV_DISCARD, EV_DRAW, EV_DRAW_STEP, EV_END_STEP, EV_ENTERS, EV_FIRST_MAIN, EV_SECOND_MAIN } from "@edh-seer/matcher/sim-events";
import { legacyCallOf, pairArmOptions, simResultJson, simulatePair, type SimPairOptions } from "@edh-seer/matcher/sim-entry";
import { refSym } from "@edh-seer/matcher/sim-pay-reference-board";
import type { DeckCard } from "@edh-seer/matcher/types";
import { segment } from "@edh-seer/tagger/segment";
import { PORT_TURNS, type PortDeck } from "./sim-engine-port-core.js";
import { compareRecords, type GameRecord } from "./sim-engine-move-core.js";
import { addGame, type Allowed, broke, CAUSES, FLOOR_CARDS, keep, KEPT, type Kept, type KeptWhy, KINDS, LOOT_CARD, MEASURES, noAllowed, noAsked, noFaults, noKept, noReasons, PLAY, REASONS, touchedOf, UNREAD_CARDS, type AmountsDeck, type AmountsRow, type Ask, type Asked, type Broken, type Did, type Figures, type Kind, type Measure, type Play, type Reason, type Touched } from "./sim-engine-move-amounts-core.js";

type Trace = Parameters<NonNullable<LegacyOptions["clauseTrace"]>>[0];
type Spend = Parameters<NonNullable<LegacyOptions["spendTrace"]>>[0];
type Sight = Parameters<NonNullable<LegacyOptions["sightTrace"]>>[0];
type Use = Parameters<NonNullable<LegacyOptions["actTrace"]>>[0];
type RunEvent = Parameters<NonNullable<LegacyOptions["runTrace"]>>[0];
/** A fault planted by a test: `blind`, a kind of touched card is not read; `unseen`, no touched card is taken as seen; `still`, no card is read as one that moves a tutor's choice; `deaf`, the ON arm's hooks change its result; `throws`, the ON arm throws as a check of the engine does; the others, what the watch is told in the place of one thing the ON arm did. */
export interface Planted { /** `memoCheck` changes the result. */ memo?: boolean; /** `boardCheck` throws as it does in #2090, in the middle of this play and arm. */ oneOrder?: `${Play} ${Arm}`; blind?: Kind; unseen?: boolean; still?: boolean; deaf?: boolean; throws?: string; clause?: (e: Trace) => Trace[]; spend?: (e: Spend) => Spend[]; sight?: (e: Sight) => Sight[]; run?: (e: RunEvent) => RunEvent[]; after?: (e: AfterPlay) => AfterPlay[]; raw?: (g: RawGame) => RawGame; /** A spell put on the stack is counted this many times. */ puts?: number }

// --- what is printed on a card, read here and nowhere else
const LAND_TYPES = ["plains", "island", "swamp", "mountain", "forest"] as const;
const WORDS: Readonly<Record<string, number>> = { a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7 };
/** The front face of a card, and of a card with a land on its back what that is on the battlefield as one. `mv` is added up from the printed cost (CR 202.3: X is 0, a hybrid symbol its largest part), `x` its number of {X}, `rest` what is paid beside them. */
export interface Print { types: ReadonlySet<string>; power: number; mv: number; x: number; rest: number; keywords: readonly string[]; text: string; colours: readonly string[]; /** The mana symbols of its cost. */ symbols: readonly string[]; clauses: ReadonlyMap<number, string>; /** Of the face behind, where that is a land. */ behind?: ReadonlySet<string> }
const typesOf = (line: string): Set<string> => new Set(line.toLowerCase().split(/[^a-z0-9'-]+/).filter((w) => w !== ""));
export function printOf({ card }: DeckCard): Print {
  const face = (card as { faces?: { power?: string | null; colors?: string[] }[] }).faces?.[0], lines = (card.typeLine ?? "").split(" // "), costs = (card.manaCost ?? "").split(" // "), power = Number.parseInt(/^\d+$/.test(face?.power ?? card.power ?? "") ? (face?.power ?? card.power)! : "0", 10);
  // A split card is both halves everywhere but on the stack (CR 202.3d).
  const symbols = [...(card.layout === "split" ? costs.join("") : costs[0]!).matchAll(/\{([^}]+)\}/g)].map((m) => m[1]!), worth = (s: string): number => (s === "X" ? 0 : Math.max(...s.split("/").map((p) => (/^\d+$/.test(p) ? Number(p) : 1))));
  const mv = symbols.reduce((n, s) => n + worth(s), 0), behind = lines[1] === undefined ? undefined : typesOf(lines[1]);
  return {
    types: typesOf(lines[0]!), power, mv, x: symbols.filter((s) => s === "X").length, rest: mv, keywords: (card.keywords ?? []).map((k) => k.toLowerCase()), text: (card.oracleText ?? "").split("\n//\n")[0]!, colours: face?.colors ?? card.colors ?? [], symbols,
    clauses: new Map(segment(card.oracleText ?? "", [...(card.keywords ?? [])], card.typeLine ?? "").map((g) => [g.id, g.text] as const)), ...(behind?.has("land") === true ? { behind } : {}),
  };
}
const COLOUR: Readonly<Record<string, string>> = { white: "W", blue: "U", black: "B", red: "R", green: "G" };
/** IS IT A CREATURE NOW: printed as one, and, where it says so, only with that much devotion (CR 700.5: the mana symbols of those colours among the costs of our permanents, one of two colours once). */
export function isCreature(p: Print, field: readonly Print[]): boolean {
  if (!p.types.has("creature")) return false;
  const m = /\bas long as your devotion to (\w+)(?: and (\w+))? is less than (\w+), [^.]*\bisn't a creature\b/i.exec(p.text);
  if (m === null) return true;
  const of = [m[1]!, m[2] ?? m[1]!].map((c) => COLOUR[c.toLowerCase()]!);
  return field.reduce((n, q) => n + q.symbols.filter((x) => x.split("/").some((h) => of.includes(h))).length, 0) >= WORDS[m[3]!.toLowerCase()]!;
}
/** The -1/-1 counters it says it enters with. */
const shrunk = (p: Print): number => WORDS[/\benters(?: the battlefield)? with (\w+) -1\/-1 counters? on it\b/i.exec(p.text)?.[1]?.toLowerCase() ?? ""] ?? 0;
/** An opponent's hand this turn, by the owner's table: seven on turns 1 and 2, then nine less the turn, never under three. */
const theirHand = (turn: number): number => (turn < 3 ? 7 : turn > 6 ? 3 : 9 - turn);
const SEATS = 3, LEAST = 3;
/** DOES THIS PERMANENT WORK FOR US when an opponent draws `n` cards in our turn: an ability that hears their draw (or counts it at an end step, or takes it over) and says something for us. Read off the words again; the engine's own reading is `wheels.ts`. */
export function punishes(p: Print, n: number, field: readonly Print[]): boolean {
  return p.text.split("\n").some((line) => {
    const t = line.toLowerCase().replace(/\([^)]*\)/g, "");
    if (!/\b(?:opponent|player)s?\b[^.]*\b(?:draws?|drew)\b/.test(t) || !/^(?:whenever|when this|at the beginning of (?:each|your) end step|if an opponent would draw)\b/.test(t) || /\bdraws?\b[^,]*\bduring their\b/.test(t)) return false;
    const asks = /\b(second|third|fourth|fifth) card\b/.exec(t)?.[1] ?? /\b(two|three|four|five|six|seven) or more cards\b/.exec(t)?.[1], least = asks === undefined ? 1 : ({ second: 2, third: 3, fourth: 4, fifth: 5 } as Record<string, number>)[asks] ?? WORDS[asks]!, beside = /\bif you control an? (white|blue|black|red|green) (\w+)/.exec(t);
    if (n < least) return false;
    if (beside !== null) { const c = { white: "W", blue: "U", black: "B", red: "R", green: "G" }[beside[1]!]!; if (!field.some((q) => q.colours.includes(c) && (beside[2] === "permanent" || q.types.has(beside[2]!)))) return false; }
    return /\bdamage to\b|\bloses? (?:\d+|x|that much) life\b|\bcreate\b|\bcounters? on\b|\byou\b[^.]*\bdraws?\b|, draw\b/.test(t);
  });
}
/** WHAT A SEARCH FOR LANDS SAYS: how many (undefined: a number counted, or X), which cards, and whether they must share a type. */
export function landSearch(text: string): { most: number | undefined; is: (p: Print) => boolean; share: boolean; /** "basic land cards and/or <type> cards": `basic` says which are of the first half. */ other: boolean; basic: (p: Print) => boolean } | undefined {
  const m = /\bsearch your library for (?:up to )?(a|an|one|two|three|four|five|six|seven|x) (basic )?(\w+)(?: cards?)?(?: and\/or (\w+))? cards?\b/i.exec(text);
  if (m === null) return undefined;
  const one = m[3]!.toLowerCase(), other = m[4]?.toLowerCase(), n = m[1]!.toLowerCase();
  return { most: n === "x" ? undefined : WORDS[n]!, is: (p) => p.types.has("land") && ((m[2] === undefined || p.types.has("basic")) && (one === "land" || p.types.has(one)) || (other !== undefined && p.types.has(other))), share: /\bshare a land type\b/i.test(text), other: m[2] !== undefined && other !== undefined, basic: (p) => p.types.has("land") && p.types.has("basic") };
}

/** DOES THE READER OF THIS CLAUSE DECLARE A FILTER IT LEAVES OUT: the reason the stored unit keeps beside its reading (`Unit.read.unread`; `land-search.ts`: of "basic land cards and/or Gate cards" the basics alone)? And is it one of the two cards the rules name (`UNREAD_CARDS`)? */
export function declaresUnread(d: DeckCard | undefined, clause: number): boolean {
  const units = (d?.tags as { units?: { clause: number; read?: { unread?: readonly string[] }; counted?: unknown }[] } | null | undefined)?.units ?? [];
  return UNREAD_CARDS.includes(d?.card.name ?? "") && units.some((u) => u.clause === clause && u.counted !== undefined && u.read?.unread?.includes("filter: anyOf") === true);
}
/** What `leftInHand` asks for itself: a card as printed, the deck's answers and protection by name, and whether the draw of a card is of fewer than three now (undefined: it is none that is held for that). */
export interface Book { print: (card: string) => Print | undefined; held: ReadonlySet<string>; few: (card: string) => boolean | undefined }
/** DO THE CARD'S OWN WORDS BEAR OUT WHY THE ENGINE KEEPS IT, asked without the engine's mark: an answer or protection by the deck's own lists; {X} in its cost; a hand thrown away or shuffled in, and cards drawn; an additional cost printed; an instant or sorcery that adds mana; a draw we count as fewer than three; as many cards drawn as the hand holds and as many discarded, of the one card named. An X spell, a wheel, that card and a draw held for three are held by the option alone, so with it off these are no reasons.
 *  CEILING: that the X to be had is under three, that the additional cost can not be met now, and that the rule for wheels says no are the engine's word alone; and no word is asked of a ritual but that it adds mana. */
function bornOut(card: string, why: KeptWhy, arm: Arm, book: Book): boolean {
  const p = book.print(card);
  if (p === undefined) return false;
  switch (why) {
    case "held": return book.held.has(card);
    case "x": return arm === "on" && p.x > 0;
    case "wheel": return arm === "on" && /\b(?:discards?|shuffles?)\b[^.]*\bhands?\b/i.test(p.text) && /\bdraws?\b/i.test(p.text);
    case "too few": return arm === "on" && (p.x > 0 || book.few(card) === true);
    case "loot": return arm === "on" && card === LOOT_CARD && /\bdraw cards equal to the number of cards in your hand, then discard a card for each card drawn this way\b/i.test(p.text);
    case "ritual": return (p.types.has("instant") || p.types.has("sorcery")) && /\badds? \{/i.test(p.text);
    case "cost": return /\bas an additional cost to cast this spell\b/i.test(p.text);
    case "late": return false;
  }
}
/** WHAT THE TURN LEFT IN HAND AND COULD PAY FOR as a card or an ability that waited is about to be paid for (any of the deck's, in either arm): each is a fault or is listed, by the engine's own word for why (`AfterPlay.left`). Nothing at the end step before our turn, when the reserve is spent too. */
export function leftInHand(e: AfterPlay, arm: Arm, where: string, out: { faults: Broken; asked: Asked; allowed: Allowed; kept: Kept }, book: Book): void {
  out.asked["play that waited"]++;
  const by = `${e.clause === undefined ? e.card : `${e.card}#${e.clause}`}`;
  if (e.late) { keep(out.kept, "late", arm, `${arm} ${where} ${by}`); return; }
  for (const c of e.hand) {
    if (c.kept !== undefined && !(e.how === "wheel" && c.kept === "x")) {
      if (!c.now) continue;
      const says = `${arm} ${where} ${by}: ${c.card} could be cast (kept: ${c.kept})`;
      if (c.kept in KEPT && bornOut(c.card, c.kept as KeptWhy, arm, book)) keep(out.kept, c.kept as KeptWhy, arm, says); else broke(out.faults, "left", says);
      continue;
    }
    out.asked["other card at such a play"]++;
    if (!c.now) continue;
    const says = `${arm} ${where} ${by}: ${c.card} could be cast (${c.left ?? c.kept ?? "no cause told"})`;
    if (c.left !== undefined) out.asked["castable and left (may)"]++;
    // Only the option holds a draw back for moving too few cards, so with it off that is no cause.
    const cause = CAUSES.find((k) => k === c.left && (k !== "few" || arm === "on"));
    if (cause !== undefined) out.allowed[cause].push(says);
    else broke(out.faults, c.left === undefined || c.left === "planned" ? "planned" : "left", says);
  }
}

// --- the watch over the ON arm
export interface Watch { clause(e: Trace): void; sight(e: Sight): void; spend(e: Spend): void; act(e: Use): void; run(e: RunEvent): void; after(e: AfterPlay): void; /** The last game is over. */ end(): void; faults: Broken; asked: Asked; allowed: Allowed; kept: Kept; did: Map<string, Did> }
type Count = "opponents" | "hand" | "discarded" | "drawn" | "most-discarded" | "greatest-power" | "greatest-power-nonhuman" | "target-power" | "own-power" | "greatest-mana-value" | "greatest-mana-value-artifact" | "greatest-mana-value-historic" | "islands" | "commander-mana-value";
const ASK_OF: Readonly<Record<Count, Ask>> = { opponents: "opponents", hand: "cards in hand", discarded: "cards thrown away", drawn: "cards drawn", "most-discarded": "the most thrown away", "greatest-power": "greatest power", "greatest-power-nonhuman": "greatest power, no Human", "target-power": "power of a target", "own-power": "its own power", "greatest-mana-value": "greatest mana value", "greatest-mana-value-artifact": "greatest mana value, artifact", "greatest-mana-value-historic": "greatest mana value, historic", islands: "Islands", "commander-mana-value": "mana value of a commander" };
type Step = ClauseReading["steps"][number];
interface Doing { s: Step; want: number | undefined; ask: Ask | undefined; of: string; /** The count without the six permanents of `FLOOR_CARDS`, where one of them makes it. */ rest?: number; lib: number; hand: number; life: number; draws: number; out: number }
interface Frame { id: string; card: string; c: ClauseReading | undefined; text: string; at: number; now: Doing | undefined; x: { n: number; lib: number; lands: number } | undefined; hand: number; drawn: number; out: number; found: string[]; search: { want: number | undefined; there: number; basics: number; byX: boolean } | undefined; bad: boolean }
/** THE ON ARM'S TRACE HELD TO A COUNT OF OUR OWN. It keeps the hand from the events (a hand of seven, drawn, found, cast, played, put, discarded), reads the raw zones the engine shows (`RawGame`: names and counters, no number of the engine's) and the printed cards (`Print`), and never asks `counts.ts`. For each clause of a touched card:
 *   - number: what each step moves against the number counted here as it begins: the seats, our hand, an opponent's by the owner's table, what the steps before threw away and drew, the greatest printed power (less -1/-1 counters) or mana value, Islands, a commander's mana value; as many as the library, or the hand, holds;
 *   - x: X is the mana paid less the rest of the printed cost, over the number of {X}; what moved is that many, or all the library had left where it ran out between the cast and the resolving;
 *   - skipped: every step it is read with runs, in order; that reading is the one derive stored; a search finds as many lands as it says and the library holds;
 *   - wheel: with a permanent out that works for us as opponents draw, when every player draws; or with a hand of which nothing can be paid for now or next turn (an answer held counts, a land does not; next turn's payment by the reference solver), and then no fewer cards after it than before; and never without the question;
 *   - under: three or more, for a draw held for the board and for X;
 *   - share, more: the found lands against the clause's own words;
 *   - planned and left: `leftInHand`. A payment for a trigger is the engine's to check (`extraCheck`: the plan is still paid after it).
 *   - number and skipped let two things pass, each listed: a number under ours of a count that `COUNTS` calls a floor, where one of the six permanents of `FLOOR_CARDS` makes ours, and not under what ours is without them (never over, and never under three where the draw is held for three), and lands not found that the reader of the clause declares unread (`declared`), where every basic land it may find was found.
 *  CEILING: "planned" and "could be paid now" are the engine's payment check asked again at that moment (`AfterPlay`), with the cards the turn does not cast by itself named by the engine; that check is held to the reference solver by its own tests. A ritual in a bad hand is not added to next turn's mana. What a scry counts moves nothing and is not seen (Ugin's Insight). A power is the printed one, as the rules say of the engine's board: where the engine takes less for a creature that may leave or shrink, the numbers differ and it is a fault here. */
export function makeWatch(readings: readonly CardReading[], print: ReadonlyMap<string, Print>, touched: ReadonlyMap<string, Touched>, raw: () => RawGame, own: (id: string) => boolean = () => false, declared: (id: string) => boolean = () => false, held: ReadonlySet<string> = new Set()): Watch {
  const faults = noFaults(), asked = noAsked(), allowed = noAllowed(), kept = noKept(), did = new Map<string, Did>(), read = new Map<string, { r: CardReading; c: ClauseReading }>(), by = new Map(readings.map((r) => [r.name, r])), commanders = new Set(readings.filter((r) => r.commander).map((r) => r.name));
  const kindsAt = (card: string, clause: number): Kind[] | undefined => touched.get(card)?.clauses.find((c) => c.clause === clause)?.kinds;
  for (const r of readings) for (const c of r.clauses) if (kindsAt(r.name, c.clause) !== undefined) read.set(`${r.name}#${c.clause}`, { r, c });
  let game = -1, turn = 0, where = "", hand = 0, sevens = 0, fetched = 0, paid = 0, open: Frame[] = [];
  let xs = new Map<string, { n: number; lib: number; lands: number }>(), wheels = new Map<string, boolean>();
  const at = (e: { trial: number; turn: number }): void => { if (e.trial !== game) { game = e.trial; hand = 0; sevens = 0; fetched = 0; paid = 0; open = []; xs = new Map(); wheels = new Map(); } turn = e.turn; where = `game ${game} T${turn}`; };
  const bad = (k: Parameters<typeof broke>[1], id: string, what: string): void => broke(faults, k, `${where} ${id}: ${what}`);
  const pass = (k: keyof Allowed, id: string, what: string): void => { allowed[k].push(`${where} ${id}: ${what}`); };
  /** The permanents as they are printed; a card on its land side is that land. */
  const field = (): { p: Print; name: string; minus: number }[] => raw().field.flatMap((q) => { const p = print.get(q.card); return p === undefined ? [] : [{ name: q.card, minus: q.counters["-1/-1"] ?? 0, p: q.land && !p.types.has("land") && p.behind !== undefined ? { ...p, types: p.behind, power: 0, mv: 0, text: "", symbols: [] } : p }]; });
  const most = (of: (p: Print) => boolean, n: (q: { p: Print; minus: number }) => number): { n: number; card: string; rest: number } => { const all = field().filter((q) => of(q.p)), top = all.reduce((m, q) => (n(q) > m.n ? { n: n(q), card: q.name } : m), { n: 0, card: "nothing" }); return { ...top, rest: Math.max(0, ...all.filter((q) => !FLOOR_CARDS.includes(q.name)).map(n)) }; };
  const creature = (p: Print): boolean => isCreature(p, field().map((q) => q.p)), power = (q: { p: Print; minus: number }): number => q.p.power - q.minus - shrunk(q.p), mv = (q: { p: Print }): number => q.p.mv;
  /** The number, counted here. `f`: what the clause threw away and drew before. */
  const count = (n: Count, f: { drawn: number; out: number }, id: string): { n: number; card?: string; rest?: number } => {
    switch (n) {
      case "opponents": return { n: SEATS };
      case "hand": return { n: hand };
      case "discarded": return { n: f.out };
      case "drawn": return { n: f.drawn };
      case "most-discarded": return { n: Math.max(f.out, theirHand(turn)) };
      case "greatest-power": return most(creature, power);
      // A changeling is a Human (CR 702.73a).
      case "greatest-power-nonhuman": return most((p) => creature(p) && !p.types.has("human") && !p.keywords.includes("changeling"), power);
      case "target-power": { const colours = print.get(id.slice(0, id.lastIndexOf("#")))!.colours, names: Record<string, string> = { W: "white", U: "blue", B: "black", R: "red", G: "green" }; return most((p) => creature(p) && !p.keywords.includes("shroud") && !(p.keywords.includes("protection") && (/\bprotection from (?:everything|all colors|each color)\b/i.test(p.text) || colours.some((c) => new RegExp(`\\bprotection from [^.\\n]*\\b${names[c]!}\\b`, "i").test(p.text)))), power); }
      case "greatest-mana-value": return most(() => true, mv);
      case "greatest-mana-value-artifact": return most((p) => p.types.has("artifact"), mv);
      case "greatest-mana-value-historic": return most((p) => p.types.has("artifact") || p.types.has("legendary") || p.types.has("saga"), mv);
      case "islands": return { n: field().filter((q) => q.p.types.has("land") && q.p.types.has("island")).length };
      case "commander-mana-value": return { n: Math.max(0, ...[...commanders].map((c) => print.get(c)!.mv)) };
      case "own-power": return { n: print.get(id.slice(0, id.lastIndexOf("#")))!.power };
    }
  };
  const amount = (s: Step, f: Pick<Frame, "drawn" | "out" | "x">, id: string): { want: number | undefined; ask: Ask | undefined; of: string; rest?: number } => {
    const a = s.amount;
    if (a === undefined || "all" in a) return { want: undefined, ask: undefined, of: "" };
    if ("fixed" in a) return s.op === "draw" && own(id) ? { want: count("own-power", f, id).n, ask: "its own power", of: "own-power" } : { want: a.fixed, ask: "fixed number", of: "fixed" };
    if ("x" in a) return { want: f.x?.n, ask: "X against what moved", of: "X" };
    if (!("count" in a) || typeof a.count !== "string") return { want: undefined, ask: undefined, of: "" };
    const n = count(a.count as Count, f, id);
    return { want: Math.max(0, n.n + (a.plus ?? 0)), ask: ASK_OF[a.count as Count], of: n.card === undefined ? a.count : `${a.count} of ${n.card}`, ...(n.rest === undefined ? {} : { rest: Math.max(0, n.rest + (a.plus ?? 0)) }) };
  };
  const lands = (text: string): number => { const s = landSearch(text); if (s === undefined) return 0; const there = raw().library.map((n) => print.get(n)).filter((p) => p !== undefined && s.is(p)) as Print[]; return s.share ? Math.max(0, ...LAND_TYPES.map((t) => there.filter((p) => p.types.has(t)).length)) : there.length; };
  const basicsThere = (text: string): number => { const s = landSearch(text); return s === undefined ? 0 : raw().library.filter((n) => { const p = print.get(n); return p !== undefined && s.basic(p); }).length; };
  const countOfStep = (s: Step): keyof typeof COUNTS => (s.amount !== undefined && "count" in s.amount ? s.amount.count : "") as keyof typeof COUNTS;
  const close = (f: Frame): void => {
    const d = f.now;
    f.now = undefined;
    if (d === undefined) return;
    const moved = d.s.op === "draw" ? d.draws : d.s.op === "discard" ? d.out : d.s.op === "gain-life" || d.s.op === "lose-life" ? Math.abs(raw().life - d.life) : undefined;
    f.drawn += d.draws; f.out += d.out;
    if (moved === undefined || d.ask === undefined) return;
    const x = d.of === "X";
    if (d.want === undefined) { bad(x ? "x" : "number", f.id, `${d.s.op}: nothing says how many`); return; }
    const want = d.s.op === "draw" ? Math.min(d.want, d.lib) : d.s.op === "discard" ? Math.min(d.want, d.hand) : d.want;
    asked[d.ask]++;
    if (x && want < d.want) { asked["X with the library run out as it waited (may)"]++; if (f.x!.lib < d.want) bad("x", f.id, `X is ${d.want}, and the library held ${f.x!.lib} as it was cast`); }
    if (moved === want) return;
    const says = `${d.s.op} ${moved}, and the count (${d.of}) is ${want}`;
    if (moved > want || COUNTS[countOfStep(d.s)] !== "floor" || d.rest === undefined || d.rest >= d.want || moved < Math.min(d.rest, d.s.op === "draw" ? d.lib : d.s.op === "discard" ? d.hand : d.rest)) bad(x ? "x" : "number", f.id, says);
    else { pass("floor", f.id, says); if (f.c?.least === true && moved < Math.min(LEAST, d.lib)) bad("under", f.id, says); }
  };
  /** A draw or a search that is held until it moves three. */
  const under = (id: string, c: ClauseReading): void => {
    const n = c.steps.reduce((k, s) => k + (s.op === "draw" || s.op === "search" ? amount(s, { drawn: 0, out: 0, x: undefined }, id).want ?? 0 : 0), 0);
    asked["held draw is three or more"]++;
    if (n < LEAST) bad("under", id, `used for ${n}`);
  };
  /** Is a draw that is held for three one of fewer now, by our count without the six permanents the engine may count too low, and no more than the library? Its own card is still in the hand. */
  const few = (card: string): boolean | undefined => {
    const held3 = by.get(card)?.clauses.filter((c) => c.least === true && c.use === undefined) ?? [];
    if (held3.length === 0) return undefined;
    const own = commanders.has(card) ? 0 : 1;
    hand -= own;
    try { return held3.some((c) => Math.min(raw().library.length, c.steps.reduce((k, s) => { if (s.op !== "draw" && s.op !== "search") return k; const n = amount(s, { drawn: 0, out: 0, x: undefined }, `${card}#${c.clause}`); return k + (n.rest ?? n.want ?? 0); }, 0)) < LEAST); } finally { hand += own; }
  };
  const book: Book = { print: (n) => print.get(n), held, few };
  /** Can it be paid next turn, from one of the boards of that turn? By the reference solver, which shares no code with the engine's. */
  const next = (e: AfterPlay, pips: readonly (number | "any")[]): boolean => e.next.some((b) => b.reduce((n, s) => n + s.mana + (s.bonus?.length ?? 0), 0) >= pips.length && refSym([{ board: b, pips }], { board: [], mana: 0 }, 1_000_000).ok === true);
  return {
    faults, asked, allowed, kept, did, end: () => at({ trial: -1, turn: 0 }),
    spend(e): void { at(e); paid = e.mana; },
    sight(e): void { at(e); if (e.how === "seven") { if (sevens++ % 7 === 0) hand = 7 - Math.max(0, Math.ceil(sevens / 7) - 2); } else { if (e.how === "found-hand") hand++; if (e.how === "found-battlefield") fetched++; open.at(-1)?.found.push(e.card); } },
    act(e): void { at(e); const id = `${e.card}#${e.clause}`, x = read.get(id); if (x?.c.least === true) under(id, x.c); },
    run(e): void {
      at(e);
      if (e.when === "begin") {
        const x = read.get(e.clause), card = e.clause.slice(0, e.clause.lastIndexOf("#")), why = wheels.get(card);
        if (x !== undefined) { const d = did.get(e.clause) ?? { card, clause: x.c.clause, kinds: kindsAt(card, x.c.clause)!, runs: 0 }; d.runs++; did.set(e.clause, d); }
        open.push({ id: e.clause, card, c: x?.c, text: x === undefined ? "" : print.get(card)!.clauses.get(x.c.clause) ?? "", at: 0, now: undefined, x: x?.c.x === undefined ? undefined : xs.get(card), hand, drawn: 0, out: 0, found: [], search: undefined, bad: why === true });
        if (x?.c.wheel === true) { if (why === undefined) bad("wheel", e.clause, "used, and nobody asked whether to"); wheels.delete(card); }
        return;
      }
      const f = open.pop();
      if (f === undefined || f.c === undefined) return;
      close(f);
      asked["clause run whole"]++;
      if (f.at !== f.c.steps.length) bad("skipped", f.id, `${f.at} of ${f.c.steps.length} steps run`);
      if (f.search !== undefined) {
        const { want, there, byX } = f.search, s = landSearch(f.text), types = f.found.map((n) => LAND_TYPES.filter((t) => print.get(n)?.types.has(t) === true)), n = f.found.length;
        asked["lands against the printed number"]++;
        if (s === undefined) bad("more", f.id, "its words name no search for lands");
        else {
          if (n > (s.most ?? want ?? 0)) bad("more", f.id, `${n} lands are found, and it says ${s.most ?? want}`);
          if (s.share && n > 1) { asked["lands that share a type"]++; if (!LAND_TYPES.some((t) => types.every((x) => x.includes(t)))) bad("share", f.id, f.found.join(", ")); }
          for (const c of f.found) if (print.get(c) === undefined || !s.is(print.get(c)!)) bad("more", f.id, `${c} is no land it may find`);
        }
        const all = Math.min(want ?? 0, there);
        if (byX) { asked["X against what moved"]++; if (want !== undefined && there < want) { asked["X with the library run out as it waited (may)"]++; if (f.x!.lands < want) bad("x", f.id, `X is ${want}, and ${f.x!.lands} lands were there as it was cast`); } if (n !== all) bad("x", f.id, `${n} lands are found for an X of ${want}`); }
        else { asked["search against the lands there"]++; if (n !== all && declared(f.id) && s?.other === true && n === Math.min(want ?? 0, f.search.basics) && f.found.every((c) => s.basic(print.get(c)!))) pass("unread", f.id, `${n} lands are found of the ${all} it may, and ${f.search.basics} basic ones were there`); else if (n !== all) bad("skipped", f.id, `${n} lands are found of the ${all} it may`); }
      }
      if (f.c.wheel === true && f.bad && (hand < f.hand || f.drawn === 0)) bad("wheel", f.id, `a bad hand of ${f.hand} is thrown away for ${f.drawn}`);
    },
    after(e): void {
      at(e);
      leftInHand(e, "on", where, { faults, asked, allowed, kept }, book);
      const id = e.clause === undefined ? e.card : `${e.card}#${e.clause}`;
      if (!touched.has(e.card) || (e.clause !== undefined && !read.has(id))) return;
      if (e.how !== "wheel") return;
      const clause = e.clause ?? by.get(e.card)!.clauses.find((c) => c.wheel === true)!.clause, c = read.get(`${e.card}#${clause}`)!.c, text = print.get(e.card)!.clauses.get(clause) ?? "", ours = hand - (e.clause === undefined ? 1 : 0);
      wheels.set(e.card, e.why === "bad hand");
      if (e.why === "punisher") {
        asked["wheel for a punisher"]++;
        // What each opponent draws: a printed number, as many as they threw away, or as many as anyone did.
        const theirs = theirHand(turn), n = c.steps.reduce((k, s) => k + (s.op !== "draw" || s.amount === undefined ? 0 : "fixed" in s.amount ? s.amount.fixed : !("count" in s.amount) ? 0 : s.amount.count === "discarded" ? theirs : s.amount.count === "most-discarded" ? Math.max(theirs, ours) : count(s.amount.count as Count, { drawn: 0, out: 0 }, id).n), 0), out = field().map((q) => q.p);
        if (!/\beach player\b/i.test(text) || /\beach player may\b/i.test(text)) bad("wheel", id, "for a punisher, and not every player draws");
        else if (!out.some((p) => punishes(p, n, out))) bad("wheel", id, `for a punisher, and no permanent of ours works for us as an opponent draws ${n}`);
      } else if (e.why === "bad hand") {
        asked["wheel for a bad hand"]++;
        for (const h of e.hand) {
          if (commanders.has(h.card)) continue;
          const p = print.get(h.card), waits = by.get(h.card)?.after === "x" && p !== undefined;
          asked["cards of a bad hand"]++;
          if (h.kept === "wheel" || h.kept === "cost" || h.kept === "ritual" || (h.kept === "too few" && !waits)) continue;
          // An X spell is of use from an X of three on, with the library and the life for it.
          const g = raw(), of = waits ? [...h.pips, ...Array<"any">((LEAST - 1) * p.x).fill("any")] : h.pips, never = waits && (g.library.length < LEAST || g.life < 10 + LEAST || (p.types.has("creature") && lands(p.text) < LEAST));
          if (!never && ((waits ? h.kept === "x" : h.now) || next(e, of))) bad("wheel", id, `a hand with ${h.card}, which can be cast ${h.now && !waits ? "now" : "next turn"}, is no bad one`);
        }
      } else bad("wheel", id, "for no reason");
    },
    clause(e): void {
      at(e);
      const f = open.at(-1);
      if (e.kind === "emit") {
        if (e.event === EV_DRAW) { hand++; if (f?.now !== undefined) f.now.draws++; }
        else if (e.event === EV_CAST) {
          const r = by.get(e.card), p = print.get(e.card);
          if (!commanders.has(e.card)) hand--;
          if (r !== undefined && p !== undefined && touched.has(e.card)) {
            const c = r.clauses.find((k) => k.x !== undefined);
            if (c !== undefined) {
              const n = (paid - p.rest) / p.x;
              asked["X read off the mana paid"]++; asked["X is three or more"]++;
              if (!Number.isInteger(n) || n < 1) bad("x", e.card, `${paid} mana is paid for ${p.x} {X} and ${p.rest} more`);
              if (n < LEAST) bad("under", e.card, `cast for an X of ${n}`);
              xs.set(e.card, { n, lib: raw().library.length, lands: lands(p.clauses.get(c.clause) ?? "") });
            }
            for (const k of r.clauses) if (k.least === true && k.use === undefined && kindsAt(e.card, k.clause) !== undefined) under(`${e.card}#${k.clause}`, k);
          }
        }
        else if (e.event === EV_DISCARD) { hand--; if (f?.now !== undefined) f.now.out++; }
        else if (e.event === EV_END_STEP) { const n = raw().hand.length; asked["the hand told by the events, at the end step"]++; if (n !== hand) { bad("number", "the hand", `${n} cards are there and the events leave ${hand}`); hand = n; } }
        // A land that enters and was not searched for comes from the hand: the turn's land, or one put there.
        else if (e.event === EV_ENTERS && by.get(e.card)?.land === true) { if (fetched > 0) fetched--; else hand--; }
      }
      else if (e.kind === "to-library") hand--;
      else if (e.kind === "step" && f?.c !== undefined) {
        close(f);
        const s = f.c.steps[f.at++], g = raw();
        if (s === undefined || s.op !== e.card) { bad("skipped", f.id, `${e.card} runs where it says ${s?.op ?? "nothing"}`); return; }
        const n = amount(s, f, f.id);
        if (s.op === "search") { if (n.ask !== undefined && n.ask !== "X against what moved") asked[n.ask]++; f.search = { want: s.amount === undefined ? 1 : n.want, there: lands(f.text), basics: basicsThere(f.text), byX: n.of === "X" }; }
        f.now = { s, ...n, lib: g.library.length, hand, life: g.life, draws: 0, out: 0 };
      }
      paid = 0;
    },
  };
}
/** The clause counts the creature's own power, which the engine reads off the card before the game and runs as a fixed number: derive names it. */
export const ownPowered = (dc: DeckCard | undefined, clause: number): boolean => (dc?.tags?.units ?? []).some((u) => u.clause === clause && ((u as { counted?: { steps: Step[] } }).counted?.steps ?? []).some((s) => s.amount !== undefined && "count" in s.amount && s.amount.count === "own-power"));
/** IS A TOUCHED CLAUSE READ AS DERIVE STORED IT: the same steps in the same order and of the same numbers, the power of the creature itself being the printed one? Returns what is not. (Every fault here is a part of a clause left out before a game began.) */
export function readAsStored(dc: DeckCard, c: ClauseReading): string | undefined {
  const units = (dc.tags?.units ?? []).filter((u) => u.clause === c.clause), all = units.map((u) => (u as { counted?: { steps: Step[] } }).counted?.steps ?? (u.steps as readonly Step[])), own = printOf(dc).power;
  const said = (s: Step): string => { const a = s.amount; return `${s.op}${a === undefined ? "" : " " + ("fixed" in a ? String(a.fixed) : "x" in a ? "X" : "count" in a && a.count === "own-power" ? String(own) : "count" in a ? `${JSON.stringify(a.count)}+${a.plus ?? 0}` : "all")}`; };
  const mine = c.steps.map(said).join(", "), theirs = all.map((l) => l.map(said).join(", "));
  return theirs.includes(mine) ? undefined : `runs ${mine}, and derive stored ${theirs.join(" or ") || "nothing"}`;
}

// --- the log of a game: two numbers an event, what happened and to which card, and the state it happened in
const KIND = { emit: 0, fire: 1, step: 2, "resolve-end": 3, discard: 4, "to-library": 5, proliferate: 6, seven: 7, "found-hand": 8, "found-battlefield": 9, "found-library": 10, act: 11, main: 12, pay: 13, spend: 14 } as const;
const KIND_NAMES = Object.keys(KIND), EVENTS = 256, CARDS = 16 * EVENTS, CLAUSES = CARDS * 2 ** 14;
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
  r: PerGame; digest: string; /** The spells put on the stack, counted by the stack itself, per game. */ puts: number[]; /** The result without its per-game columns, as the product call returns it. */ product: string; rec(g: number): GameRecord;
  watch?: Watch;
}
/** The per-game columns, which the product call does not ask for. */
const PER_GAME = ["cardsAvailableGames", "cardsAvailableBottomed", "doNothingGames", "doNothingPayable", "doNothingHeld", "doNothingOther", "heldManaUpGames", "landsInHandGames", "neverCastableGames", "underReservedGames", "firstHeldTurn", "firstHeldSeen"];
const withoutGames = (r: object): string => JSON.stringify(Object.fromEntries(Object.entries(r).filter(([k]) => !PER_GAME.includes(k))));

export type Arm = "off" | "on";
const productOptions = (deck: PortDeck, trials: number, arm: Arm): SimPairOptions => ({ trials, turns: PORT_TURNS, answers: deck.answers, protection: deck.protection, ...(arm === "on" ? { countedAmounts: true } : {}) });
const checks = { extraCheck, boardCheck, zoneCheck, heldUpCheck, countCheck };
/** What the engine's own checks have been asked so far. */
const engineAsked = (): Partial<Asked> => ({
  "engine: payment made whole (extraCheck)": extraCheck.casts + extraCheck.acts, "engine: payment for a trigger, and the plan still paid (extraCheck)": extraCheck.trig, "engine: board counted from scratch (boardCheck)": boardCheck.checked + boardCheck.quiet, "engine: zones counted (zoneCheck)": zoneCheck.checked, "engine: mana held up (heldUpCheck)": heldUpCheck.checked + heldUpCheck.cleanups,
  "engine: clause told in advance (countCheck)": countCheck.clauses, "engine: counted clause (countCheck)": countCheck.counted, "engine: hand counted from the other zones (countCheck)": countCheck.hands, "engine: X spell (countCheck)": countCheck.x.casts, "engine: card a wheel throws away (countCheck)": countCheck.asked, "engine: later draws of the turn (countCheck)": countCheck.turns,
});
/** One arm, greedy or hold-up, with every hook on and every check of the engine: it throws on a payment that is not made once and in full or after which the turn's plan cannot be paid, a board, hand or zone that is not what it is counted from scratch, a clause that does not move what was told, an X paid that is not moved. `watchFor`, for the ON arm: makes the watch from what the engine read. */
/** Which checks an arm is played with: `memo`, every remembered answer worked out again (`memoCheck`: it changes play in a few decks, #2090, so the measured run is without it); `board`, `boardCheck`. The rest are always on. */
export interface How { memo: boolean; board: boolean }
export function playArm(deck: PortDeck, trials: number, play: Play, arm: Arm, names = new Names(), planted: Planted = {}, watchFor?: (readings: readonly CardReading[], raw: () => RawGame) => Watch, asked: Asked = noAsked(), how: How = { memo: true, board: true }, left?: { faults: Broken; asked: Asked; allowed: Allowed; kept: Kept; book: Book }): Played {
  const rows = (): number[][] => Array.from({ length: trials }, () => []), row = (): number[][] => Array.from({ length: trials }, () => Array<number>(PORT_TURNS).fill(0));
  const codes = rows(), states = rows(), drawn = rows(), plays = row(), lands = row(), plain = row(), tutors: Choice[][] = Array.from({ length: trials }, () => []), stream = Array<number>(trials).fill(0), puts = Array<number>(trials).fill(0);
  let readings: readonly CardReading[] = [], watch: Watch | undefined, zones: () => RawGame = () => { throw new Error("amounts: the zones are asked for before a game"); }, game = 0;
  const put = (g: number, kind: number, event: number, card: string, clause: string, state: number): void => { game = g; codes[g]!.push(kind + 16 * event + CARDS * names.of(card) + CLAUSES * names.of(clause)); states[g]!.push(state); drawn[g]!.push(stream[g]!); };
  /** What the watch is told, or what a test has it told. */
  const told = <E>(e: E, as: ((e: E) => E[]) | undefined, tell: (w: Watch, e: E) => void): void => { if (watch === undefined) return; if (as === undefined) tell(watch, e); else for (const x of as(e)) tell(watch, x); };
  names.of("");
  const call = legacyCallOf(deck.commanders, deck.library, pairArmOptions({ ...productOptions(deck, trials, arm), cardsAvailable: "perGame", doNothing: "perGame", heldManaUp: "perGame", landsInHand: "perGame", neverCastable: "perGame" }, play === "greedy" ? 0 : "held"));
  const was = Object.values(checks).map((c) => c.on), before = engineAsked();
  for (const c of Object.values(checks)) c.on = true;
  boardCheck.on = how.board;
  countCheck.castable.length = 0;
  let result: ReturnType<typeof simulateLegacy>;
  try {
    if (planted.throws !== undefined && arm === "on") throw new Error(planted.throws);
    result = simulateLegacy(call.library, { ...call.options, ...(how.memo ? { memoCheck: true } : {}),
      rawTrace: (r) => { zones = planted.raw === undefined ? r : () => planted.raw!(r()); },
      readTrace: (cards) => { readings = cards; watch = watchFor?.(cards, () => zones()); },
      policyTrace: (g) => { stream[g]!++; },
      tutorTrace: (e) => {
        const l = tutors[e.trial]!;
        if (e.when === "asked") l.push({ at: codes[e.trial]!.length, before: stream[e.trial]!, after: 0, pool: e.pool, card: undefined });
        else { const c = l.at(-1)!; c.after = stream[e.trial]!; c.card = e.card; }
      },
      stackTrace: (event, kind) => { if (event === EV_PUT && kind === OBJ_SPELL) puts[game] = puts[game]! + (arm === "on" ? planted.puts ?? 1 : 1); },
      sightTrace: (e) => { put(e.trial, KIND[e.how], 0, e.card, "", e.turn); told(e, planted.sight, (w, x) => w.sight(x)); },
      actTrace: (e) => { put(e.trial, KIND.act, CLASSES.indexOf(e.cls), e.card, `${e.card}#${e.clause}`, e.turn); watch?.act(e); },
      runTrace: (e) => told(e, planted.run, (w, x) => w.run(x)),
      afterTrace: (e) => { if (left !== undefined) leftInHand(e, "off", `game ${e.trial} T${e.turn}`, left, left.book); told(e, planted.after, (w, x) => w.after(x)); },
      spendTrace: (e) => { if (e.mana >= EVENTS) throw new Error(`amounts: a payment of ${e.mana} mana does not fit the log`); put(e.trial, KIND.spend, e.mana, "", "", e.turn); told(e, planted.spend, (w, x) => w.spend(x)); },
      // What a payment asked for says in words is left out; the log keeps whether it was made.
      clauseTrace: (e) => { if (e.kind !== "emit" || !ASKED_STEPS.has(e.event)) put(e.trial, KIND[e.kind], e.event, e.kind === "pay" ? "" : e.card, e.clause ?? "", e.turn + TURNS * (e.hand + HANDS * (e.lib + LIBS * (e.gy + GRAVES * (e.life + LIFE0))))); told(e, planted.clause, (w, x) => w.clause(x)); },
      holdTrace: (g) => { if (planted.oneOrder === `${play} ${arm}` && how.board && g.trial === trials >> 1) throw new Error("legacy: a set whose permanents turn no gate is answered false at T4 and the orders say otherwise"); plays[g.trial]![g.turn - 1] = g.plays; lands[g.trial]![g.turn - 1] = g.landsOnBoard; plain[g.trial]![g.turn - 1] = g.plain; put(g.trial, KIND.main, 0, "", "", g.turn + TURNS * (g.plays + 1024 * g.landsOnBoard)); },
    });
  } finally { Object.values(checks).forEach((c, i) => { c.on = was[i]!; }); const now = engineAsked(); for (const k of Object.keys(now) as Ask[]) asked[k] += now[k]! - before[k]!; }
  watch?.end();
  // The cards a wheel threw away that the turn casts by itself and could have (`noneCastable`).
  if (watch !== undefined) for (const c of countCheck.castable) if (c.why === undefined) broke(watch.faults, "wheel", `game ${c.trial} T${c.turn} ${c.by}: the engine's own check says ${c.card} could be cast`);
  countCheck.castable.length = 0;
  const r = result as unknown as PerGame, json = simResultJson(result);
  const rec = (g: number): GameRecord => {
    const col = (p: Per | undefined): number[] => Array.from({ length: PORT_TURNS }, (_, t) => p?.[t]?.[g] ?? -1);
    const out: GameRecord = { mana: col(r.manaAt), cardsAvailable: col(r.cardsAvailableGames), doNothing: col(r.doNothingGames), doNothingPayable: col(r.doNothingPayable), doNothingHeld: col(r.doNothingHeld), underReserved: col(r.underReservedGames), plainCast: plain[g]!, lands: lands[g]!, plays: plays[g]!,
      neverCastable: [r.neverCastableGames[g] ?? -1], firstHeldTurn: [r.firstHeldTurn?.[g] ?? -1], firstHeldSeen: [r.firstHeldSeen?.[g] ?? -1] };
    for (const [k, p] of Object.entries(r.heldManaUpGames)) out[`heldManaUp.${k}`] = col(p);
    for (const [k, p] of Object.entries(r.landsInHandGames)) out[`landsInHand.${k}`] = col(p);
    return out;
  };
  return { codes, states, drawn, tutors, puts, readings, plays, lands, plain, r, rec, digest: createHash("sha256").update(JSON.stringify(json)).digest("hex"), product: withoutGames(json) + ((planted.deaf === true || (planted.memo === true && how.memo)) && arm === "on" ? "!" : ""), ...(watch === undefined ? {} : { watch }) };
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
/** Where in `REASONS` a sight of a card belongs: one put on top of the library by a tutor is not in hand. */
const sightPlace = (kind: number): number => REASONS.indexOf(kind === KIND["found-library"] ? "a tutor put it on top of the library" : "it was in hand");
/** The same by the name of the sight, for a test. */
export const shownAs = (kind: keyof typeof KIND): number => sightPlace(KIND[kind]);
/** `shownBy`: no touched card was seen. */
const UNSEEN = REASONS.indexOf("it was in the command zone");
/** What of the touched cards the game had shown at or before its first difference, in either arm: `seen`, the bits of the kinds seen; `best`, the place in `REASONS` of the strongest thing (`UNSEEN`: none was seen but in the command zone, or none at all). */
function shownBy(a: Played, b: Played, g: number, at: number, bits: ReadonlyMap<number, number>, clauses: ReadonlySet<number>): { seen: number; best: number } {
  let seen = 0, best: number = UNSEEN;
  const look = (c: number | undefined): void => {
    if (c === undefined) return;
    const k = kindOf(c);
    if ((k === KIND.fire || k === KIND.act) && clauses.has(clauseOf(c))) { best = 0; return; }
    const w = bits.get(cardOf(c));
    if (w === undefined) return;
    if (isSight(c)) { seen |= w; best = Math.min(best, sightPlace(kindOf(c))); }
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
  return { "cards seen by T8": p.r.cardsAvailableGames[7]![g]!, "cards seen by T10": p.r.cardsAvailableGames[9]![g]!, "spells cast by T10": casts, "lands on the battlefield at T8": p.lands[g]![7]!, "lands on the battlefield at T10": p.lands[g]![9]!, "mana spent by T10": spent,
    "turns with nothing to do": p.r.doNothingGames.reduce((n, t) => n + (t[g]! > 0 ? 1 : 0), 0), "hand at T8": hand[0]!, "hand at T10": hand[1]!, "life at T10": life, mulligans: sevens / 7 - 1 };
}

const WHAT: Readonly<Record<number, string>> = { 2: "land played", 3: "enters", 4: "dies", 5: "leaves", 6: "cast", 7: "draw", 8: "discarded", 9: "upkeep", 10: "end step", 13: "sacrificed", 14: "counter", 15: "life gained", 16: "life lost", 17: "shuffle", 18: "scry", 19: "surveil", 20: "first main phase", 21: "second main phase", 22: "draw step", 23: "combat" };
function describe(p: Played, g: number, at: number, names: Names): string {
  const c = p.codes[g]![at];
  if (c === undefined) return "the game is over";
  const k = kindOf(c), card = names.names[cardOf(c)]!, clause = names.names[clauseOf(c)]!;
  return [k === KIND.emit ? WHAT[eventOf(c)] ?? `event ${eventOf(c)}` : KIND_NAMES[k]!, k === KIND.spend || k === KIND.pay ? String(eventOf(c)) : "", k === KIND.act ? "" : card, clause, `(hand ${k <= KIND.proliferate ? handOf(p.states[g]![at]!) : "?"})`].filter((s) => s !== "").join(" ");
}

const KEEP = 5;
/** The throw of `boardCheck` that is #2090's: a set refused in the one order it was asked in. */
const ONE_ORDER = /^legacy: a set whose permanents turn no gate is answered false at T\d+ and the orders say otherwise$/;
/** Every cast is told once by the event and once by the stack, in either arm: a commander's, a free spell's, an X spell's in the main phase or at the end step. */
function countCasts(p: Played, g: number): number { let n = 0; for (const c of p.codes[g]!) if (emitted(c, EV_CAST)) n++; return n; }
/** ONE DECK: the two arms, greedy then hold-up, ON against OFF. `measure`: the figures too; without it none is worked out. */
export function amountsRun(deck: PortDeck, trials: number, measure: boolean, planted: Planted = {}): Omit<AmountsDeck, "deck"> {
  const t0 = performance.now(), out: Omit<AmountsDeck, "deck"> = { seed: legacyCallOf(deck.commanders, deck.library, pairArmOptions(productOptions(deck, 1, "off"), 0)).seed, touched: [], commanders: [], rows: [], did: [], faults: noFaults(), asked: noAsked(), allowed: noAllowed(), kept: noKept(), ms: 0 };
  const into = (b: Broken, play: string): void => { for (const k of Object.keys(b) as (keyof Broken)[]) { out.faults[k].n += b[k].n; for (const x of b[k].first) if (out.faults[k].first.length < KEEP) out.faults[k].first.push(`${play} ${x}`); } };
  const all = [...deck.library, ...deck.commanders], print = new Map(all.map((d) => [d.card.name, printOf(d)])), cards = new Map(all.map((d) => [d.card.name, d]));
  const held = new Set([...deck.answers, ...deck.protection]), book: Book = { print: (n) => print.get(n), held, few: () => undefined };
  const keptOf = (k: Kept, play: string): void => { for (const w of Object.keys(KEPT) as KeptWhy[]) for (const a of ["off", "on"] as const) { const o = out.kept[w][a]; o.n += k[w][a].n; for (const x of k[w][a].first) if (o.first.length < 2) o.first.push(`${play} ${x}`); } };
  let at = "";
  try {
    const products: Record<string, string> = {};
    for (const arm of ["off", "on"] as const) { at = `the product call, ${arm}`; const p = simulatePair(deck.commanders, deck.library, productOptions(deck, trials, arm)); products[`greedy ${arm}`] = JSON.stringify(p.greedy); products[`hold-up ${arm}`] = JSON.stringify(p.holdUp); }
    for (const play of PLAY) {
      const names = new Names();
      const arm = (which: Arm, watchFor?: (r: readonly CardReading[], raw: () => RawGame) => Watch): Played => {
        at = `${play} ${which}`;
        const how: How = { memo: !measure, board: true }, fresh = () => ({ faults: noFaults(), asked: noAsked(), allowed: noAllowed(), kept: noKept(), book });
        let left = fresh();
        const go = (h: How, own: boolean): Played => playArm(deck, trials, play, which, names, planted, own ? watchFor : undefined, own ? out.asked : noAsked(), h, own && which === "off" ? left : undefined);
        let p: Played;
        // Without `memoCheck` a set answered in one order throws under `boardCheck` where another order pays (#2090): this play and arm is played again, from its first game, with that check alone off, and is listed. What the first try counted is dropped. Any other throw is a fault.
        const asked = { ...out.asked }, faults = structuredClone(out.faults);
        try { p = go(how, true); } catch (e) {
          const says = (e as Error).message;
          if (how.memo || !ONE_ORDER.test(says)) throw e;
          out.asked = asked; out.faults = faults; left = fresh();
          out.allowed.board.push(`${at}: ${says}`);
          p = go({ ...how, board: false }, true);
        }
        if (p.product !== products[at]) { if (how.memo && go({ ...how, memo: false, board: false }, false).product === products[at]) out.allowed.memo.push(at); else broke(out.faults, "product", at); }
        into(left.faults, play); keptOf(left.kept, play);
        for (const k of Object.keys(out.asked) as Ask[]) out.asked[k] += left.asked[k];
        for (const k of Object.keys(out.allowed) as (keyof Allowed)[]) out.allowed[k].push(...left.allowed[k].map((x) => `${play} ${x}`));
        for (let g = 0; g < trials; g++) { out.asked["game with its casts counted twice over"]++; const n = countCasts(p, g); if (n !== p.puts[g]) broke(out.faults, "casts", `${at} game ${g}: ${n} casts are told and ${p.puts[g]} spells were put on the stack`); }
        return p;
      };
      const a = arm("off");
      let T: ReturnType<typeof touchedOf> = { touched: new Map(), outside: [] };
      const b = arm("on", (readings, raw) => {
        T = touchedOf(a.readings, readings, planted.blind, (card, clause) => ownPowered(cards.get(card), clause));
        if (play === "greedy") for (const r of readings) for (const c of r.clauses) if (T.touched.get(r.name)?.clauses.some((x) => x.clause === c.clause) === true) { out.asked["clause against derive's steps"]++; const no = readAsStored(cards.get(r.name)!, c); if (no !== undefined) broke(out.faults, "skipped", `${r.name}#${c.clause}: ${no}`); }
        return makeWatch(readings, print, T.touched, raw, (id) => { const k = id.lastIndexOf("#"); return ownPowered(cards.get(id.slice(0, k)), Number(id.slice(k + 1))); }, (id) => { const k = id.lastIndexOf("#"); return declaresUnread(cards.get(id.slice(0, k)), Number(id.slice(k + 1))); }, held);
      });
      at = play;
      const touched = [...T.touched.values()];
      if (play === "greedy") { out.touched = touched; for (const x of T.outside) broke(out.faults, "outside", x); out.commanders = deck.commanders.map((d) => d.card.name).filter((n) => T.touched.has(n)); }
      else if (JSON.stringify(out.touched) !== JSON.stringify(touched)) throw new Error("the hold-up arm reads the cards otherwise than the greedy one");
      into(b.watch!.faults, play); keptOf(b.watch!.kept, play);
      for (const k of Object.keys(out.allowed) as (keyof Allowed)[]) out.allowed[k].push(...b.watch!.allowed[k].map((x) => `${play} ${x}`));
      for (const k of Object.keys(out.asked) as Ask[]) out.asked[k] += b.watch!.asked[k];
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
function compare(deck: PortDeck, play: Play, a: Played, b: Played, c: Ctx): AmountsRow {
  const { names } = c, bitsOf = (t: Touched): number => t.kinds.reduce((n, k) => n | (1 << KINDS.indexOf(k)), 0), touched = c.unseen ? [] : [...c.touched.values()];
  const bits = new Map(touched.map((t) => [names.of(t.name), bitsOf(t)])), clauses = new Set(touched.flatMap((t) => t.clauses.map((x) => names.of(`${t.name}#${x.clause}`)))), heads = c.unseen ? 0 : c.commanders.reduce((n, h) => n | bitsOf(c.touched.get(h)!), 0);
  const row: AmountsRow = { deck: deck.id, play, games: c.trials, moved: 0, counterOnly: 0, reasons: noReasons(), unexplained: 0, firstUnexplained: [], identical: a.digest === b.digest };
  const figures: Figures = {};
  for (let g = 0; g < c.trials; g++) {
    const diff = firstDifference(a, b, g), old = c.measure ? figuresAt(a, g) : undefined, now = c.measure ? figuresAt(b, g) : undefined;
    if (old !== undefined && now !== undefined) { addGame(figures, "pooled", old, now); }
    if (diff === undefined) {
      const m = old === undefined || now === undefined ? undefined : MEASURES.find((x) => old[x] !== now[x]);
      if (m !== undefined) throw new Error(`amounts: game ${g} is not marked moved and its ${m} is not the same`);
      continue;
    }
    row.moved++;
    if (diff.log) row.identical = false; else row.counterOnly++;
    const { seen, best } = shownBy(a, b, g, diff.at, bits, clauses), all = seen | heads;
    if (old !== undefined && now !== undefined) {
      addGame(figures, "moved", old, now);
      for (const [i, k] of KINDS.entries()) if ((all & (1 << i)) !== 0) { addGame(figures, k, old, now); if (all === 1 << i) addGame(figures, `${k}, alone`, old, now); }
    }
    const why: Reason | undefined = best < UNSEEN ? REASONS[best] : heads !== 0 ? "it was in the command zone" : isTutor(a, b, g, diff.at, c.movers) ? "a tutor's choice" : undefined;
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
