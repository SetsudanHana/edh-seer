/** THE WATCH OVER THE ON ARM of `sim-cycling-compare.ts` (#1993): every game told to it by the engine's hooks, held to the play rules of the comparison by code of its own. It reads the raw zones (names only), the events, and what the cards print (`sim-cycling-compare-print.ts`): how many lands are out and in hand, what a cycling costs and finds, what a board could pay next turn. It never asks `cycling.ts` or the turn's own questions. Pure.
 *  WHAT IT TAKES ON THE ENGINE'S WORD, each said in the rules: the mana left at a moment and the costs kept for held answers (`CyclingEvent.mana`), which cards are held and which wait for a reason of their own (`CardReading`).
 *  What it cannot judge is counted under `ALLOWED`, with the reason, and never guessed. */
import type { CardReading, CyclingEvent, LegacyOptions, ManaTold, RawGame } from "@edh-seer/matcher/sim-engine-legacy";
import { EV_CAST, EV_CREATE_TOKEN, EV_DISCARD, EV_DRAW, EV_ENTERS, EV_GAIN_LIFE, EV_LAND_PLAY, EV_LEAVES, EV_LOSE_LIFE, EV_SACRIFICE, EV_SHUFFLE } from "@edh-seer/matcher/sim-events";
import type { DeckCard } from "@edh-seer/matcher/types";
import { broke, noAllowed, noAsked, noFaults, noJudged, pass, type Allow, type Allowed, type Asked, type Broken, type Fault, type Judged, type Kind, type Share, type Touched } from "./sim-cycling-compare-core.js";
import { canPay, cheaper, coloursOf, halvesOf, heardAs, hears, isFound, isLand, landBehind, mixed, moreLands, moreLandsAgain, ownTrigger, pays, pipsOf, samePips, sourceOf, slow, suits, symbolsOf, tapped, typeOf, wayOf, wordsOf, type Pip, type Source, type Tap, type Units, type Way } from "./sim-cycling-compare-print.js";

export type Trace = Parameters<NonNullable<LegacyOptions["clauseTrace"]>>[0];
export type Spend = Parameters<NonNullable<LegacyOptions["spendTrace"]>>[0];
export type Use = Parameters<NonNullable<LegacyOptions["actTrace"]>>[0];
export type Sight = Parameters<NonNullable<LegacyOptions["sightTrace"]>>[0];

const COLOUR: Readonly<Record<string, number>> = { W: 1, U: 2, B: 4, R: 8, G: 16 }, ANY = 31, ALL_ = 63;
/** The lands kept in hand for the turns to come, with so many out. */
const KEPT = (out: number): number => (out <= 1 ? 3 : out <= 3 ? 2 : out <= 5 ? 1 : 0);
const FEW = 4;
export interface Known { r: CardReading; dc: DeckCard; words: string; type: string; land: boolean; pips: Pip[]; /** Its cost is one number of pips: no {X}, one face. */ plain: boolean; /** Every cost it may be cast for: with {X} at 0 to 6, and each half of two. */ costs: Pip[][]; way: Way | undefined; why: string | undefined; source: Source; /** The colours of the lands it finds, for one that makes mana and gives itself up for another: the engine counts it for these (`fetchMaskOf`). */ wild?: number; /** As the one mana a land played next turn is counted for. */ drop: Units; /** The same at the most; undefined: not read. */ dropMost: Units | undefined; tapped: boolean; /** Does it enter tapped: always, never, or by what is there. */ slow: "yes" | "no" | "maybe"; /** The sentences that hear a card cycled. */ hears: { by: "discard" | "cycle"; says: string }[] }
export function knownOf(r: CardReading, dc: DeckCard, ours: number): Known {
  const words = wordsOf(dc), type = typeOf(dc), back = isLand(dc) ? undefined : landBehind(dc), cost = (dc.card.manaCost ?? "").split(" // ")[0]!, symbols = symbolsOf(cost), source = sourceOf(back ?? dc, ours), { way, why } = wayOf(dc.card.name, words), halves = (dc.card.manaCost ?? "").split(" // ").filter((x) => x !== "").map(symbolsOf), { least, most } = coloursOf(source), sentences = words.split(/\n|(?<=\.) /).flatMap((says) => { const by = hears(says); return by === undefined ? [] : [{ by, says }]; });
  return { r, dc, words, type, land: isLand(dc) || back !== undefined, pips: pipsOf(symbols), plain: symbols.length > 0 && !symbols.includes("X") && !(dc.card.manaCost ?? "").includes(" // "), way, why, source, costs: halves.flatMap((h) => { const xs = h.filter((x) => x === "X").length, rest = h.filter((x) => x !== "X"); return (xs === 0 ? [0] : [0, 1, 2, 3, 4, 5, 6]).map((n) => [...pipsOf(rest), ...Array<Pip>(n * xs).fill("any")]); }),
    drop: { mana: source.units.length === 0 && source.filter?.free !== true ? 0 : 1, colors: least }, dropMost: most === undefined ? undefined : { mana: source.most!.length === 0 && source.filter === undefined ? 0 : 1, colors: most }, tapped: tapped(words), slow: slow(words), hears: sentences };
}
export const colorsOf = (commanders: readonly DeckCard[]): number => commanders.flatMap((d) => d.card.colorIdentity ?? []).reduce((n, c) => n | (COLOUR[c] ?? 0), 0);
/** THE CARDS OF A DECK THAT MAY BE CYCLED, from their words, and those that print cycling and are not, with the reason. A held card is held by the engine's word. */
export function touchedOf(known: Iterable<Known>): { touched: Map<string, Touched>; out: { name: string; why: string }[] } {
  const touched = new Map<string, Touched>(), out: { name: string; why: string }[] = [];
  for (const k of known) {
    if (k.r.commander) continue;
    const { name } = k.r;
    if (k.why !== undefined) { out.push({ name, why: k.why }); continue; }
    if (k.way === undefined) continue;
    if (k.r.held && k.way.finds === undefined) { out.push({ name, why: "a held answer" }); continue; }
    const kinds: Kind[] = [k.land ? (k.way.finds === undefined ? "land" : "typed land") : k.way.finds === undefined ? "spell" : "typed spell"];
    if (ownTrigger(k.words)) kinds.push("own trigger");
    touched.set(name, { name, kinds });
  }
  return { touched, out: out.sort((a, b) => (a.name < b.name ? -1 : 1)) };
}
export interface Watch { cycling(e: CyclingEvent): void; clause(e: Trace): void; spend(e: Spend): void; act(e: Use): void; sight(e: Sight): void; faults: Broken; asked: Asked; allowed: Allowed; judged: Judged }
interface Doing { k: Known; /** A land may still be played this turn: never at the end step, whatever is left of the turn's drop. */ open: boolean; /** The costs kept for held answers as it began. */ holds: string | undefined; library: string[]; hand: string[]; treasures: number; spends: Pip[][]; discards: number; draws: string[]; found: string[]; shuffles: number; /** The triggers its discard fired, by clause. */ fires: Map<string, number>; any: number; field: string[]; /** Our life as it was last told of. */ life: number }
/** A land that takes another back to the hand as it enters. */
const BOUNCE = /\breturn a land you control to its owner's hand\b/i;
const amount = (u: readonly Units[]): number => u.reduce((n, x) => n + x.mana, 0);
const isMana = (n: string): boolean => n === "Treasure Token" || n === "Gold Token";
const without = (l: readonly string[], x: string): string[] => { const i = l.indexOf(x), out = [...l]; if (i >= 0) out.splice(i, 1); return out; };
const bag = (l: readonly string[]): string => [...l].sort().join("|");

export function makeWatch(readings: readonly CardReading[], cards: ReadonlyMap<string, DeckCard>, ours: number, raw: () => RawGame): Watch {
  const faults = noFaults(), asked = noAsked(), allowed = noAllowed(), judged = noJudged(), known = new Map<string, Known>();
  for (const r of readings) known.set(r.name, knownOf(r, cards.get(r.name)!, ours));
  for (const k of known.values()) if (k.source.looks !== undefined) {
    const to = [...cards.values()].filter((dc) => isFound(k.source.looks!, dc.card.typeLine ?? "")).map((dc) => coloursOf(sourceOf(dc, ours)));
    if (to.every((c) => c.least === c.most)) k.wild = to.reduce((n, c) => n | c.least, 0); else k.source = { ...k.source, sure: false };
  }
  let game = -1, turn = 0, cur: Doing | undefined;
  /** The payments of the turn; whether mana came or went in a way that is not read; Treasures given up. */
  let paid: Pip[][] = [], odd: string | undefined, gold = 0, cast = false;
  /** The permanents that left, whose mana the turn may have had; the lands played; the spells cast that are no permanents. */
  let gone: Known[] = [], lands_ = 0, spells: Known[] = [];
  /** A CLAUSE THAT GIVES UP A PERMANENT: its card, while its step runs, and what is in play. `moved`: the mana sources given up so with another of their kind behind them, after the turn had paid: how many payments were made, what could pay them, and how many permanents had left. The engine names a source by its place among the lands, the rocks or the creatures, and outside its plain step does not write the payments again as one goes (legacy.ts: `leave`, `seeLeave`), so one behind it that has paid stands there as if it had not. */
  let runs: string | undefined, stood: RawGame["field"][number][] = [], moved: { by: string; paid: number; left: number; board: Board }[] = [];
  const twiceTold = new Set<string>();
  const viewOf = (n: string): string | undefined => { const k = of(n); return k === undefined ? undefined : k.land ? "land" : (k.source.most?.length ?? 0) === 0 && k.source.filter === undefined ? undefined : /\bCreature\b/.test(k.type) ? "creature" : "rock"; };
  const givenUp = (card: string): void => {
    const i = stood.findIndex((p) => p.card === card), view = viewOf(card);
    if (i < 0) return;
    if (view !== undefined && paid.length > 0 && stood.slice(i + 1).some((p) => viewOf(p.card) === view)) moved.push({ by: runs!, paid: paid.length, left: gone.length + 1, board: boardOf({ ...raw(), field: stood }, gone) });
    stood = stood.filter((_, j) => j !== i);
  };
  /** Is every payment made before such a source went, and every one after it, paid by what was there then? */
  const paidApart = (g: RawGame, extra: Tap): boolean => { let from = 0; return moved.every((m) => { const part = paid.slice(from, m.paid).flat(); from = m.paid; return pays([...m.board.most, extra], part, false) === true; }) && pays([...boardOf(g, gone.slice(moved.at(-1)!.left)).most, extra], paid.slice(from).flat(), false) === true; };
  /** OUR LIFE while a card is cycled: nothing changes it but what a life event tells, and that in its own way. */
  const lifeTold = (c: Doing, event: number | undefined): void => {
    const now = raw().life, was = c.life;
    c.life = now;
    if (event === EV_GAIN_LIFE ? now <= was : event === EV_LOSE_LIFE ? now >= was : now !== was) bad("life", `${c.k.r.name} is cycled, and our life goes from ${was} to ${now}, and nothing told says so`);
  };
  /** A landcycling the turn should open with. */
  let due: string | undefined;
  /** What was in the hand and out as the last card was cycled, while nothing has come into play since. */
  let since: { hand: string[]; field: string[]; card: string; /** The card drawn is another answer to hold: the mana kept is not what it was. */ freed: boolean } | undefined;
  const bad = (k: Fault, what: string): void => broke(faults, k, `game ${game} T${turn} ${what}`), list = (k: Allow, of: string): void => pass(allowed, k, of);
  const at = (e: { trial: number; turn: number }): void => { if (e.trial === game && e.turn === turn) return; if (e.trial !== game) cur = undefined; game = e.trial; turn = e.turn; paid = []; odd = undefined; gold = 0; cast = false; due = undefined; since = undefined; gone = []; lands_ = 0; spells = []; runs = undefined; moved = []; twiceTold.clear(); };
  /** A check asks something, and does it answer? */
  const share = (k: Share, answers: boolean): void => { judged[k].asked++; if (answers) judged[k].judged++; };
  /** Payments that could not be asked about, so far. */
  let gaps = 0;
  const of = (n: string): Known | undefined => known.get(n);
  const nonlands = (hand: readonly string[]): Known[] => hand.flatMap((n) => { const k = of(n); return k === undefined || k.land ? [] : [k]; });
  const landsIn = (hand: readonly string[]): Known[] => hand.flatMap((n) => { const k = of(n); return k?.land === true ? [k] : []; });

  // --- the mana a board makes, from the words of what is in play
  // The engine counts a bounce land for one mana though it prints two (Boros Garrison), a land with no mana printed for one (Vesuva), a land of the hand for one, and any other land for what it prints (Everglades, Temple of the False God: two); and a card that makes mana of mana for what it gives more than it takes: one that gives no more (Opal Palace, Prophetic Prism) changes no colour there. What is printed may be more (Boros Garrison) or none (Dark Depths), so a judgement is given only where both counts say the same.
  // The count by the print has two sides: `least`, what the board makes at the least, by which a yes is one, and `most`, by which a no is.
  interface Board { one: Units[]; /** The same without the mana that is for some spells only, which the engine may read or not (Obsidian Obelisk: {C}). */ plain: Units[]; least: Tap[]; most: Tap[]; /** Something may make more than `most` says, or undefined: nothing does. */ more: string | undefined; /** What it makes at the least and at the most is not the same, for one of them. */ unsure: string | undefined }
  /** A card of the board as the engine counts it; `drop`: a land of the hand, played by then. With nothing printed a land is one mana all the same, of which colour is not asked. */
  const oneOf = (k: Known, drop = false, all = true): Units[] => {
    const { units, most, filter, some } = k.source, own = !all && some ? units : most ?? units, more = filter === undefined ? 0 : amount(filter.out) - filter.price.length, colors = [...own, ...(more > 0 ? filter!.out : [])].reduce((n, u) => n | u.colors, 0);
    if (k.wild !== undefined) return [{ mana: 1, colors: k.wild }];
    if (k.land) return [{ mana: drop || BOUNCE.test(k.words) ? 1 : Math.max(1, amount(own), more), colors: own.length === 0 && more <= 0 && (all || !some) ? ANY : colors }];
    return more > 0 ? [{ mana: Math.max(amount(own), more), colors }] : own;
  };
  const boardOf = (g: RawGame, left: readonly Known[] = []): Board => {
    const b: Board = { one: [], plain: [], least: [], most: [], more: undefined, unsure: undefined }, out = g.field.filter((p) => p.land).length;
    const put = (k: Known): void => {
      const { units, most, sure, gate, filter } = k.source, shut = gate !== undefined && out < gate;
      b.least.push({ units: shut ? [] : units, filter }); b.most.push({ units: shut ? [] : most ?? units, filter });
      // A gate that is shut gives none, in both counts.
      if (!shut) { b.one.push(...oneOf(k)); b.plain.push(...oneOf(k, false, false)); }
      if (most === undefined) b.more ??= `the mana of ${k.r.name} is not read`; else if (!sure) b.unsure ??= `the mana of ${k.r.name} is not read`;
    };
    for (const p of g.field) {
      const k = of(p.card);
      if (k === undefined) b.more ??= "a permanent that is no card of the deck";
      // The land on the back of a card.
      else if (p.land && !k.land) { b.least.push({ units: [{ mana: 1, colors: 0 }] }); b.most.push({ units: [{ mana: 1, colors: ANY }] }); b.one.push({ mana: 1, colors: ANY }); b.plain.push({ mana: 1, colors: ANY }); b.more ??= `the mana of ${p.card} is not read`; }
      else put(k);
    }
    left.forEach(put);
    for (const t of g.tokens) if (isMana(t.name)) { const units = [{ mana: t.n, colors: ANY }]; b.least.push({ units }); b.most.push({ units }); b.one.push(...units); b.plain.push(...units); } else if (/Spawn|Scion|Powerstone/.test(t.name)) b.more ??= `the mana of a ${t.name} is not read`;
    return b;
  };
  const TWO = "a card that prints other mana than the engine counts it for (Boros Garrison, Opal Palace, Prophetic Prism; mana for some spells only, which it may read as {C}: Obsidian Obelisk)", WILD = "a land that finds another, which the engine counts for the colours it can find (a Landscape)";
  /** The two counts, each by itself: what is printed (undefined: its least and its most do not agree), and what the engine counts (`oneOf`). */
  const byPrint = (pips: readonly Pip[], b: Board, drops: readonly Known[]): boolean | undefined => {
    if (pays([...b.least, ...drops.map((l) => ({ units: [l.drop] }))], pips, true) === true) return true;
    return pays([...b.most, ...drops.map((l) => ({ units: [l.dropMost ?? { mana: 1, colors: ANY }] }))], pips, false) === false && b.more === undefined ? false : undefined;
  };
  const byOne = (pips: readonly Pip[], b: Board, drops: readonly Known[]): boolean | undefined => suits([...b.plain, ...drops.flatMap((l) => oneOf(l, true, false))], pips) ? true : suits([...b.one, ...drops.flatMap((l) => oneOf(l, true))], pips) ? undefined : false;
  /** COULD `pips` BE PAID with this board and `drops`, lands of the hand played by then, each one mana of its colours? "no" and "yes" are sure. */
  const could = (pips: readonly Pip[], b: Board, drops: readonly Known[]): "yes" | "no" | string => {
    const print = byPrint(pips, b, drops), one = byOne(pips, b, drops);
    if (print === one && one !== undefined) return one ? "yes" : "no";
    if (print !== undefined && drops.some((l) => l.wild !== undefined)) return WILD;
    const land = drops.find((l) => !l.source.sure);
    return b.more ?? (print !== undefined ? TWO : b.unsure ?? (land === undefined ? TWO : `the mana of ${land.r.name} is not read`));
  };
  /** COULD A CARD BE CAST, for any cost it may have? A card with {X}, or of two halves, only where each of them says the same. */
  const cast_ = (k: Known, b: Board, drops: readonly Known[]): "yes" | "no" | string => {
    if (k.costs.length === 0) return "no";
    const all = new Set(k.costs.map((pips) => could(pips, b, drops)));
    return all.size === 1 ? [...all][0]! : [...all].find((x) => x !== "yes" && x !== "no") ?? "a cost with {X} or of two halves";
  };
  const taxes = new Map<string, number>();
  const bosses = (g: RawGame): { k: Known; tax: number }[] => g.command.flatMap((n) => { const k = of(n); return k === undefined ? [] : [{ k, tax: taxes.get(n) ?? 0 }]; });
  /** IS A CARD OF NO USE: castable neither now nor next turn nor once the lands of the hand are played, one a turn. */
  const noUse = (k: Known, b: Board, lands: readonly Known[], ritual: boolean): "yes" | "no" | string => { const x = cast_(k, b, lands); return x === "yes" ? "no" : x === "no" ? (ritual ? "a ritual in the hand" : "yes") : x; };
  const ritualIn = (g: RawGame): boolean => g.hand.some((n) => of(n)?.r.waits === "a ritual");
  /** IS THIS LAND THE ONE that casts a card of the hand or the commander next turn, where neither the lands out alone nor another land of the hand does? */
  const isNeeded = (l: Known, g: RawGame, b: Board, hand: readonly string[]): { is: "yes" | "no" | string; for?: string } => {
    const rest = without(hand, l.r.name), others = landsIn(rest);
    let unsure: string | undefined;
    // Where all is read, each count answers the whole question by itself: they may differ on what is paid and agree that this land changes nothing.
    const exact = b.more === undefined && b.unsure === undefined && [l, ...others].every((x) => x.source.sure), changes = (can: (d: readonly Known[]) => boolean | undefined): boolean | undefined => { const mine = can([l]); if (mine !== true) return mine; const without_ = [[], ...others.map((o) => [o])].map(can); return without_.includes(true) ? false : without_.includes(undefined) ? undefined : true; };
    const each = [...new Set(nonlands(rest))].map((k) => ({ k, tax: 0 })), ritual = rest.some((n) => of(n)?.r.waits === "a ritual");
    for (const { k, pips } of [...each, ...bosses(g)].flatMap((x) => x.k.costs.map((c) => ({ ...x, pips: [...c, ...Array<Pip>(x.tax).fill("any")] })))) {
      asked["card that a land in hand may be needed for"]++;
      if (exact && !ritual && changes((d) => byOne(pips, b, d)) === false && changes((d) => byPrint(pips, b, d)) === false) continue;
      const mine = could(pips, b, [l]);
      if (mine === "no") { if (ritual) unsure ??= "a ritual in the hand"; continue; }
      const ways = [[], ...others.map((o) => [o])].map((d) => could(pips, b, d));
      if (ways.includes("yes")) continue;
      if (mine !== "yes") { unsure ??= mine; continue; }
      const open = ways.find((w) => w !== "no");
      if (open !== undefined) { unsure ??= open; continue; }
      if (!k.plain || ritual) { unsure ??= ritual ? "a ritual in the hand" : "a cost with {X} or of two halves"; continue; }
      if (k.r.waits !== undefined) { unsure ??= `it waits: ${k.r.waits}`; continue; }
      return { is: "yes", for: k.r.name };
    }
    return { is: unsure ?? "no" };
  };
  /** The colours our cards ask for that no land out or in hand gives, each pip once; `sure`: every land of ours is read. `prices`: what waits in play for coloured mana asks too. `all`: a card that waits for a reason of its own asks too. */
  const missing = (g: RawGame, hand: readonly string[], prices = true, all = true): { pips: number[]; bits: number; sure: boolean } => {
    const lands = [...g.field.filter((p) => p.land).map((p) => of(p.card)), ...landsIn(hand)];
    // What the lands give at the least and at the most: a colour is there, or is missing, only where both say so.
    let have = 0, may = 0;
    for (const l of lands) { if (l === undefined || !l.land) { may = ALL_; continue; } const c = coloursOf(l.source); have |= c.least; may |= (c.most ?? ALL_) | (l.wild ?? 0); }
    // The price of an ability is what stands before a colon.
    const abilities = prices ? g.field.flatMap((p) => (of(p.card)?.words ?? "").split("\n").flatMap((s) => (/^[^:"]*\{[^:"]*:/.test(s) ? pipsOf(symbolsOf(s.slice(0, s.indexOf(":"))).filter((x) => /^[WUBRG/P]+$/.test(x))) : []))) : [];
    const pips = [...new Set([...nonlands(hand).filter((k) => all || k.r.waits === undefined).flatMap((k) => k.pips), ...bosses(g).flatMap(({ k }) => k.pips), ...abilities])].filter((p): p is number => p !== "any" && (p & have) === 0);
    return { pips, bits: pips.reduce((n, p) => n | p, 0), sure: pips.every((p) => (p & may) === 0) };
  };
  const colours = (l: Known): number => coloursOf(l.source).least, plainly = (l: Known): boolean => { const c = coloursOf(l.source); return c.least === c.most; };
  /** IS THE LAND FOUND THE ONE FOR OUR COLOURS: none that could be found gives more of those we miss, and of those that give as many none enters untapped where this one enters tapped, while a land may still be played? "" : it is; undefined: not judged. A judgement only where every reading of who asks for a colour says the same. */
  const findsBest = (l: Known, way: Way, g: RawGame, library: readonly string[], open: boolean): string | undefined => {
    const hand = without(g.hand, l.r.name), others = [...new Set(library)].flatMap((n) => { const k = of(n); return k?.land === true && plainly(k) && way.finds!(k.type) ? [k] : []; });
    let says = "";
    for (const [prices, all] of [[true, true], [false, true], [true, false], [false, false]] as const) {
      const m = missing(g, hand, prices, all);
      if (!m.sure || !plainly(l)) { list("unread", `the land found: ${m.sure ? "its colours are not read" : "whether a colour is missing"}`); return undefined; }
      const gives = (k: Known): number => m.pips.filter((p) => (p & colours(k)) !== 0).length, mine = gives(l), more = others.find((k) => gives(k) > mine);
      if (more !== undefined) { says = `gives ${mine} of the colours we miss, and ${more.r.name} gives ${gives(more)}`; continue; }
      const quick = open && l.slow === "yes" ? others.find((k) => gives(k) === mine && k.slow === "no") : undefined;
      if (quick === undefined) return "";
      says = `enters tapped, and ${quick.r.name} gives as many of the colours we miss and does not`;
    }
    return says;
  };
  const told = (e: CyclingEvent): ManaTold | undefined => { const m = e.mana(); if (m === undefined) list("unread", "the mana left at a moment of the turn (a tap bonus or a saved ability)"); return m; };
  const mayPay = (m: ManaTold, pips: readonly Pip[], holds: ManaTold["holds"]): boolean => { const x = canPay(m.from, pips, holds); if (x === undefined) { gaps++; list("unread", "a payment with too many ways to make it"); } return x === true; };

  /** THE TURN'S PAYMENTS TOGETHER, against everything in play as it prints, and what left: a source is counted once, tapped or not. Asked as each cycling ends, as the main phase does and at the end step, so that nothing is spent twice after the last card is cycled. */
  const turnPays = (says: string): void => {
    const g = raw(), b = boardOf(g, gone), all = paid.flat(), extra = { units: [{ mana: gold, colors: ANY }] };
    if (all.length === 0) return;
    asked["payments of the turn against what the board prints"]++;
    const it = odd === undefined ? pays([...b.most, extra], all, false) : undefined;
    const on = moved.length > 0 && paid.length > moved[0]!.paid, twice = on && it === false && odd === undefined && b.more === undefined && paidApart(g, extra);
    if (on && (it === true || twice)) { const what = `${twice ? "a source has paid twice" : "the payments stand"} (${[...new Set(moved.map((m) => m.by))].join(", ")})`; if (!twiceTold.has(what)) { twiceTold.add(what); list("twice", what); } }
    share("turn", it === true || (odd === undefined && it === false && b.more === undefined && !twice));
    if (twice) return;
    if (it === true) return;
    const why = odd ?? b.more ?? (it === undefined ? "too many ways to make it" : undefined);
    if (why !== undefined) list("unread", `the payments of a whole turn: ${why}`);
    else if (pays([...b.most.map(mixed), extra], all, false) === true) list("mix", [...new Set(g.field.filter((p) => (of(p.card)?.source.most?.length ?? 0) > 1).map((p) => p.card))].join(", "));
    else if (suits([...b.one, ...extra.units], all)) list("phantom", g.field.filter((p) => of(p.card)?.land === true && of(p.card)!.source.most?.length === 0).map((p) => p.card).join(", ") || "colours");
    else bad("mana", `${says}, and the permanents in play do not make the ${all.length} mana the turn has paid`);
  };
  /** THE LAND PLAYS as they were made, against one a turn and what is in play or was cast, and against what the engine tells. */
  const drops = (g: RawGame): { may: number | undefined; again: boolean } => { const from = [...g.field.flatMap((p) => { const k = of(p.card); return k === undefined ? [] : [k]; }), ...gone, ...spells], n = from.map((k) => moreLands(k.words)); return { may: n.includes(undefined) ? undefined : 1 + (n as number[]).reduce((x, y) => x + y, 0), again: from.some((k) => moreLandsAgain(k.words)) }; };
  const landPlayed = (card: string): void => {
    lands_++;
    asked["land played"]++;
    const { may, again } = drops(raw()), known_ = lands_ === 1 || (may !== undefined && (lands_ <= may || !again));
    share("plays", known_);
    if (!known_) list("unread", "a land played beyond what is counted: a card in play that lets us play more, by a trigger or a number that is not read"); else if (lands_ > 1 && lands_ > may!) bad("land", `${card} is played, the land ${lands_} of the turn, where the cards in play print ${may}`);
  };
  const landsTold = (g: RawGame): void => {
    asked["land plays told against those made"]++;
    const { may, again } = drops(g);
    if (g.played !== lands_) bad("land", `${g.played} land plays are told, and ${lands_} were made`);
    else if (may !== undefined && !again && g.allowed > may) bad("land", `${g.allowed} land plays are allowed, where the cards in play print ${may}`);
  };
  /** SHOULD THIS CARD OF THE HAND BE CYCLED by the rules, its cost aside: "yes", "no", or why it is not said. Undefined: the lands and the land drop alone say no. */
  const goes = (k: Known, g: RawGame, hand: readonly string[], lands: readonly Known[], board: () => Board): "yes" | "no" | string | undefined => {
    const way = k.way!, out = g.field.filter((p) => p.land).length;
    if (way.finds === undefined ? k.land && lands.length - 1 < KEPT(out) : k.land ? false : lands.length > 0 || (k.r.held && g.played >= g.allowed)) return undefined;
    if (way.finds !== undefined && !g.library.some((n) => way.finds!(of(n)!.type))) return "no";
    if (way.finds === undefined && k.land) { const n = isNeeded(k, g, board(), hand).is; return n === "no" ? "yes" : n === "yes" ? "no" : `is a land needed next turn: ${n}`; }
    if (!k.land) { const n = noUse(k, board(), lands, ritualIn(g)); return n === "yes" || n === "no" ? n : `could a spell be cast soon: ${n}`; }
    // The engine asks fewer cards for the colours they want than this tool does: the narrower is a yes.
    const x = missing(g, hand), pool = g.library.map((n) => of(n)!).filter((l) => way.finds!(l.type));
    if (x.bits === 0) return "no";
    if (!x.sure) return "is a colour missing: a land that is not read";
    const asks = [...nonlands(hand).filter((y) => y.r.waits === undefined).flatMap((y) => y.pips), ...bosses(g).flatMap((b) => b.k.pips)].reduce<number>((n, p) => (p === "any" ? n : n | p), 0) & x.bits;
    return pool.some((l) => (colours(l) & asks) !== 0) ? "yes" : pool.some((l) => ((coloursOf(l.source).most ?? ALL_) & x.bits) !== 0) ? "is a colour missing: one that only a card that waits, or a price in play, asks for" : "no";
  };

  // --- a card is cycled
  const begin = (e: CyclingEvent): void => {
    const g = raw(), k = of(e.card), hand = [...g.hand], out = g.field.filter((p) => p.land).length;
    if (k === undefined || k.way === undefined || !hand.includes(e.card)) { bad("refused", `${e.card} is cycled, and ${k === undefined ? "it is no card of the deck" : k.way === undefined ? k.why ?? "it prints no cycling" : "it is not in the hand"}`); return; }
    const { way } = k, lands = landsIn(hand), inHand = lands.length, board = boardOf(g), finds = way.finds !== undefined, says = `${e.card} is cycled with ${out} lands out and ${inHand} in hand`;
    asked["cycling against the cards left out"]++; asked["library counted"]++;
    landsTold(g);
    if (g.library.length === 0) bad("empty", `${says} and no card in the library`);
    if (!e.late) { asked["cycling in our turn"]++; if (inHand > 0 && g.played === 0) bad("drop", `${says}, and no land is played this turn`); }
    if (k.land && !finds) {
      asked[out <= 1 ? "land cycled, 0 or 1 lands out" : out <= 3 ? "land cycled, 2 or 3 lands out" : out <= 5 ? "land cycled, 4 or 5 lands out" : "land cycled, 6 or more lands out"]++;
      if (inHand - 1 < KEPT(out)) bad("keep", `${says}, where ${KEPT(out)} are kept`);
      const n = isNeeded(k, g, board, hand);
      share("needed", n.is === "yes" || n.is === "no");
      if (n.is === "yes") bad("needed", `${says}, and only it casts ${n.for} next turn`); else if (n.is !== "no") list("unread", `is a land needed next turn: ${n.is}`);
      if (lands.some((l) => l !== k && l.tapped)) list("tapped", "as a land was cycled");
    }
    if (!k.land) {
      asked["spell cycled"]++;
      const use = noUse(k, board, lands, ritualIn(g));
      share("useful", use === "yes" || use === "no");
      if (use === "no") { if (k.r.waits === undefined) bad("useful", `${says}, and that mana casts it (${k.dc.card.manaCost})`); else list("waits", `${e.card} itself: ${k.r.waits}`); }
      else if (use !== "yes") list("unread", `could a spell be cast soon: ${use}`);
      else {
        if (cheaper(k.words)) list("cheaper", e.card);
        if (lands.some((l) => amount(l.source.units) > 1) && pays([...board.least, ...lands.map((l) => ({ units: l.source.units, filter: l.source.filter }))], k.pips, true) === true) list("double", e.card);
      }
      if (lands.some((l) => l.tapped)) list("tapped", "as a spell was cycled");
    }
    if (finds && k.land) {
      asked["landcycling of a land"]++;
      const m = missing(g, hand);
      share("colour", m.bits === 0 || m.sure);
      if (m.bits === 0) bad("find", `${says}, and no colour is missing`); else if (!m.sure) list("unread", "is a colour missing: a land that is not read");
    } else if (finds) { asked["landcycling of a spell"]++; if (inHand > 0) bad("find", `${says}, for a land`); }
    if (e.early) {
      asked["landcycling before the turn's spells"]++;
      if (!finds || out >= FEW || g.played > 0 || inHand > 0 || cast) bad("early", `${says} before the turn's spells${finds ? "" : ", and it finds no land"}${g.played > 0 ? ", and the land is played" : ""}${cast ? ", and a spell is cast already" : ""}`);
    }
    if (k.r.held) {
      asked["held answer cycled"]++;
      if (!finds || inHand > 0 || g.played >= g.allowed) bad("answer", `${says}, a held answer${finds ? "" : " that finds no land"}, with ${g.played} of ${g.allowed} land drops made`); else list("answer", e.card);
    }
    // THE PAYMENT, from the mana the engine tells of: none of it a Treasure's.
    const m = told(e);
    if (m === undefined) { share("mana", false); if (nonlands(without(hand, e.card)).length > 0) share("first", false); if (hand.some((n) => n !== e.card && of(n)?.r.held === true)) share("kept", false); }
    else {
      asked["payment against the mana left"]++;
      const at0 = gaps, plain = mayPay(m, way.pips, []), kept = mayPay(m, way.pips, m.holds);
      share("mana", gaps === at0);
      if (!plain && gaps === at0) bad("mana", `${says}, and the mana left does not pay ${way.cost.join("")}`);
      const answers = m.holds.length === 0 ? [] : [...new Set(without(hand, e.card))].flatMap((n) => { const h = of(n); return h?.r.held === true ? halvesOf(h.dc).filter((x) => x.instant && x.hand && x.pips.length > 0).map((x) => x.pips) : []; });
      // A Treasure pays for an answer, though not for the cycling.
      const treasure = g.tokens.reduce((n, t) => n + (isMana(t.name) ? t.n : 0), 0), all: ManaTold = { ...m, from: [...m.from, ...Array.from({ length: Math.min(treasure, 8) }, () => ({ mana: 1, colors: ANY, pay: false, hold: true }))] };
      const at1 = gaps, canBe = answers.filter((h) => mayPay({ ...all, from: all.from.map((s) => ({ ...s, pay: s.hold })) }, h, []));
      if (canBe.length > 0 || m.holds.length > 0) {
        asked["cycling with a held answer that could be paid"]++;
        const safe = mayPay(all, way.pips, m.holds) && (canBe.length === 0 || mayPay(all, way.pips, canBe));
        // What the engine keeps for a held card of two halves may be the price of the one that is no instant (legacy.ts: `reserveNow` reads the one cost of a card, the cheaper half's).
        const halves = [...new Set(without(hand, e.card))].flatMap((n) => { const h = of(n); return h?.r.held === true && (h.dc.card.manaCost ?? "").includes(" // ") ? halvesOf(h.dc).filter((x) => !x.instant).map((x) => ({ n, pips: x.pips })) : []; });
        const half = safe || gaps !== at1 || e.early ? undefined : halves.find((h) => m.holds.some((x) => samePips(x, h.pips)) && !answers.some((x) => samePips(x, h.pips)) && mayPay(all, way.pips, [h.pips]));
        share("kept", gaps === at1 && half === undefined);
        if (safe && !kept) list("stands", e.card);
        if (!safe && gaps === at1) { if (e.early) list("over", e.card); else if (half !== undefined) list("half", half.n); else bad("kept", `${says}, and the mana left then pays for none of the held answers`); }
      }
      // ANYTHING FIRST: a card the mana left would cast, and a Clue.
      if (!e.early) {
        const beside = [...nonlands(without(hand, e.card)), ...(e.late ? [] : bosses(g).map((b) => b.k))];
        for (const x of new Set(beside)) {
          if (x.costs.length === 0 || (e.late && !/\bInstant\b/.test(x.type) && !/(?:^|, )flash(?:,|$)/im.test(x.words))) continue;
          asked["card beside a cycling"]++;
          const tax = x.r.commander ? taxes.get(x.r.name) ?? 0 : 0, was = gaps, can = x.costs.some((c) => mayPay(m, [...c, ...Array<Pip>(tax).fill("any")], m.holds));
          share("first", gaps === was && (!can || x.plain));
          if (!can) continue;
          if (!x.plain) { list("unread", `could a card beside a cycling be cast first: a cost with {X} or of two halves${x.r.waits === undefined ? "" : ` (${x.r.waits})`}`); continue; }
          if (x.r.held || x.r.waits !== undefined) list("waits", x.r.held ? "a held answer" : `${x.r.name}: ${x.r.waits}`); else bad("first", `${says} while ${x.r.name} (${x.dc.card.manaCost}) can be cast`);
        }
        if (g.tokens.some((t) => t.name === "Clue Token")) { asked["cycling with a Clue in play"]++; if (mayPay(m, ["any", "any"], m.holds)) bad("first", `${says} while a Clue can be cracked`); }
      }
    }
    // WHAT GOES FIRST: a card that finds a land before one that draws, and of those alike the cheaper.
    for (const y of new Set(hand.flatMap((n) => { const x = of(n); return x?.way === undefined || x === k || (x.r.held && x.way.finds === undefined) ? [] : [x]; }))) {
      const ahead = y.way!.finds !== undefined ? !finds || y.way!.pips.length < way.pips.length : !finds && y.way!.pips.length < way.pips.length;
      if (!ahead) continue;
      asked["card that could go before the one cycled"]++;
      if (m === undefined) { share("order", false); continue; }
      const was = gaps, can = mayPay(m, y.way!.pips, e.early ? [] : m.holds), rule = can ? goes(y, g, hand, lands, () => board) ?? "no" : "no";
      share("order", gaps === was && (rule === "yes" || rule === "no"));
      if (rule === "yes") bad("order", `${says} for ${way.cost.join("")}, and ${y.r.name} (${y.way!.cost.join("")}${y.way!.finds === undefined ? "" : ", for a land"}) is not`); else if (rule !== "no") list("unread", rule);
    }
    cur = { k, open: !e.late && g.played < g.allowed, holds: m === undefined ? undefined : JSON.stringify(m.holds), library: [...g.library], hand, treasures: g.tokens.reduce((n, t) => n + (isMana(t.name) ? t.n : 0), 0), spends: [], discards: 0, draws: [], found: [], shuffles: 0, fires: new Map(), any: 0, field: g.field.map((p) => p.card), life: g.life };
    if (cur.treasures > 0) asked["cycling with a Treasure in play"]++;
    if (due !== undefined && finds) due = undefined;
  };
  const end = (e: CyclingEvent): void => {
    const c = cur;
    cur = undefined;
    if (c === undefined) return;
    const g = raw(), { k } = c, way = k.way!, says = `${e.card} is cycled`;
    asked["payment against the printed cost"]++;
    if (c.spends.length !== 1 || !samePips(c.spends[0]!, way.pips)) bad("mana", `${says} for ${way.cost.join("")}, and what is paid is ${c.spends.map((p) => p.join(",")).join(" and ") || "nothing"}`);
    turnPays(says);
    asked["life before and after the cycling"]++;
    lifeTold(c, undefined);
    if (c.discards !== 1) bad("whole", `${says} and discarded ${c.discards} times`);
    const drew = c.draws.length, found = c.found.length, finds = way.finds !== undefined;
    if (c.any === 0) {
      asked["cycling counted from the zones"]++;
      const got = finds ? c.found[0] : c.library[0], hand = got === undefined ? without(c.hand, e.card) : [...without(c.hand, e.card), got];
      if (bag(g.hand) !== bag(hand) || g.graveyard.at(-1) !== e.card || (finds ? drew !== 0 || found !== 1 || bag(g.library) !== bag(without(c.library, c.found[0] ?? "")) : drew !== 1 || c.draws[0] !== got || found !== 0 || g.library.join("|") !== c.library.slice(1).join("|"))) bad("whole", `${says}: ${drew} cards are drawn and ${found} found, and the hand goes from ${c.hand.length} to ${g.hand.length}`);
    } else { asked["cycling that sets something off"]++; if (finds ? found < 1 : drew < 1) bad("whole", `${says}: ${drew} cards are drawn and ${found} found`); }
    if (finds) {
      asked["land found"]++;
      const l = c.found[0] === undefined ? undefined : of(c.found[0]);
      if (l === undefined || !way.finds!(l.type)) bad("found", `${says} and finds ${c.found[0] ?? "nothing"}, which is no ${way.kinds.join(" or ")}`);
      else { const no = findsBest(l, way, g, c.library, c.open); share("found", no !== undefined); if (no !== undefined && no !== "") bad("found", `${says} and finds ${l.r.name}, which ${no}`); }
      // The engine tells of the shuffle and leaves the order as it is (`clause-exec.ts`: the library is in random order already).
      if (c.shuffles !== 1) bad("found", `${says}, finds a land, and the library is shuffled ${c.shuffles} times`);
    }
    // WHAT THE DISCARD SETS OFF.
    for (const [id, n] of c.fires) {
      asked["trigger that hears the discard"]++;
      const name = id.slice(0, id.lastIndexOf("#")), out = c.field.filter((x) => x === name).length, x = of(name);
      if (n > out) bad("trigger", `${id} triggers ${n} times as ${e.card} is discarded, and ${out} of it are in play`);
      if (x === undefined || !x.hears.some((h) => h.by === "discard" && heardAs(h.says, k.type))) bad("trigger", `${id} triggers as ${e.card} is discarded, and its words name no discard of ours`);
    }
    for (const n of new Set(c.field)) if (of(n)?.hears.some((h) => h.by === "cycle" || heardAs(h.says, k.type)) === true && ![...c.fires.keys()].some((id) => id.startsWith(`${n}#`))) list("payoff", `${n} (${of(n)!.hears.some((h) => h.by === "discard") ? "a discard" : "a cycling alone"})`);
    if (ownTrigger(k.words)) { asked["card with its own trigger cycled"]++; list("own", e.card); }
    // A CARD DRAWN that the whole turn's mana would have cast.
    const m = c.draws[0] === undefined ? undefined : e.mana(), x = c.draws[0] === undefined ? undefined : of(c.draws[0]);
    if (m !== undefined && x !== undefined && !x.land && x.plain && !x.r.held && !e.late && pays(boardOf(g).least, x.pips, true) === true && canPay(m.from, x.pips, m.holds) !== true) list("late", x.r.name);
    if (!e.early && !e.late) { const n = c.holds === undefined ? undefined : e.mana(); since = { hand: without(c.hand, e.card), field: c.field, card: e.card, freed: n !== undefined && JSON.stringify(n.holds) !== c.holds }; }
  };

  // --- what is left
  const LEFT = { land: "land that stays", spell: "spell that stays", find: "landcycling that stays" } as const;
  const left = (e: CyclingEvent): void => {
    const g = raw(), hand = [...g.hand], ks = [...new Set(hand)].flatMap((n) => { const k = of(n); return k?.way === undefined || (k.r.held && k.way.finds === undefined) ? [] : [k]; });
    if (due !== undefined) { bad("left", `${due} is left as the turn opens, with no land in hand and none played, and spells come first`); due = undefined; }
    landsTold(g);
    turnPays(e.late ? "at the end step" : "at the end of the main phase");
    if (ks.length === 0 || g.library.length === 0) return;
    const out = g.field.filter((p) => p.land).length, lands = landsIn(hand), m = told(e);
    let b: Board | undefined;
    const board = (): Board => (b ??= boardOf(g));
    for (const k of ks) {
      const way = k.way!, kind = way.finds !== undefined ? "find" as const : k.land ? "land" as const : "spell" as const, rule = goes(k, g, hand, lands, board);
      if (rule === undefined) continue;
      const was = gaps, can = m !== undefined && mayPay(m, way.pips, m.holds);
      // Without the mana that is left nothing is said but of a card that stays by its rule.
      if (m === undefined || gaps !== was) { share(kind, rule === "no"); continue; }
      if (!can) continue;
      asked[LEFT[kind]]++;
      share(kind, rule === "yes" || rule === "no");
      if (rule === "yes") bad("left", `${k.r.name} is left at the ${e.late ? "end step" : "end of the main phase"} with ${out} lands out and ${lands.length} in hand, and the mana left cycles it`); else if (rule !== "no") list("unread", rule);
    }
  };
  /** AS THE TURN OPENS: no land in hand, none played, and few out: a landcycling that finds one goes before the spells. */
  const open = (e: CyclingEvent): void => {
    const g = raw(), hand = [...g.hand], out = g.field.filter((p) => p.land).length;
    if (g.played > 0 || landsIn(hand).length > 0) return;
    asked["turn that opens without a land to play"]++;
    if (out >= FEW) return;
    const ks = [...new Set(hand)].flatMap((n) => { const k = of(n); return k?.way?.finds === undefined ? [] : [k]; });
    if (ks.length === 0) return;
    const m = told(e), board = boardOf(g);
    if (m === undefined) { share("opens", false); return; }
    for (const k of ks) if (mayPay(m, k.way!.pips, []) && g.library.some((n) => k.way!.finds!(of(n)!.type))) { const n = k.land ? "no" : noUse(k, board, [], ritualIn(g)); share("opens", n === "yes" || n === "no"); if (n === "yes") { due = k.r.name; return; } if (n !== "no") list("unread", `could a spell be cast soon: ${n}`); }
  };
  /** Something of ours is used in the same main phase after a card was cycled, and it was there before, with more mana. */
  const after = (what: string, was: boolean, waits: string | undefined): void => {
    if (since === undefined) return;
    asked["spell or ability after a cycling"]++;
    share("after", !was || (!since.freed && waits === undefined));
    if (!was) return;
    if (since.freed) list("waits", "a card cast after a cycling that drew a cheaper answer to hold");
    else if (waits !== undefined) list("waits", `${what}, after a cycling: ${waits}`); else bad("first", `${what} comes after ${since.card} is cycled, and it was there before, with more mana`);
  };
  return {
    faults, asked, allowed, judged,
    cycling(e): void {
      at(e);
      if (e.when === "cycle") begin(e); else if (e.when === "cycled") end(e); else if (e.when === "open") open(e); else { left(e); since = undefined; }
    },
    spend(e): void { at(e); runs = undefined; if (e.pips.length > 0) paid.push([...e.pips]); // A trigger of the discard or of the draw may ask for a payment of its own (Nadir Kraken): the cycling is paid for before the discard.
      if (cur !== undefined && cur.discards === 0) cur.spends.push([...e.pips]); },
    act(e): void {
      at(e);
      runs = undefined;
      const k = of(e.card), line = (k?.words ?? "").split("\n").find((l) => /^[^:"]*:/.test(l)) ?? "", price = line.slice(0, line.indexOf(":"));
      if (k === undefined || k.source.most === undefined) odd ??= `${e.card} is used`;
      after(e.card, since?.field.includes(e.card) === true, /\b(?:discard|sacrifice|hand|exile|tap an?)\b/i.test(price) ? "it asks for more than mana" : undefined);
    },
    sight(e): void { if (e.turn === 0 && e.how === "seven") { if (e.trial !== game) taxes.clear(); return; } if (cur !== undefined && e.how === "found-hand") cur.found.push(e.card); },
    clause(e): void {
      if (e.trial !== game) taxes.clear();
      at(e);
      const c = cur;
      if (e.kind === "step") { runs = e.card === "sacrifice" ? e.clause!.slice(0, e.clause!.lastIndexOf("#")) : undefined; if (runs !== undefined) stood = [...raw().field]; } else if (e.kind === "fire" || e.kind === "resolve-end" || (e.kind === "emit" && e.event === EV_CAST)) runs = undefined;
      else if (e.kind === "emit" && e.event === EV_SACRIFICE && runs !== undefined) givenUp(e.card);
      if (e.kind === "discard" && e.event === 8 && c !== undefined && e.card === c.k.r.name && c.discards === 0) {
        c.discards++;
        const now = raw().tokens.reduce((n, t) => n + (isMana(t.name) ? t.n : 0), 0);
        asked["life before and after the payment"]++;
        const life = raw().life;
        if (life !== c.life) bad("life", `${e.card} is cycled, and our life goes from ${c.life} to ${life} as it is paid for`);
        c.life = life;
        if (now !== c.treasures) bad("treasure", `${c.treasures - now} Treasures are gone as ${e.card} is cycled`);
        return;
      }
      if (c !== undefined && c.discards > 0) lifeTold(c, e.kind === "emit" ? e.event : undefined);
      if (e.kind === "discard" && c !== undefined && e.card === c.k.r.name) c.discards++;
      if (e.kind === "fire") {
        if (c === undefined) return;
        c.any++;
        if (e.event === EV_DISCARD && c.discards === 1) c.fires.set(e.clause!, (c.fires.get(e.clause!) ?? 0) + 1);
      }
      if ((e.kind === "fire" || e.kind === "step") && c !== undefined && e.clause!.startsWith(`${c.k.r.name}#`) && !e.clause!.endsWith("#cycling") && !c.field.includes(c.k.r.name)) bad("own", `${e.clause} runs as ${c.k.r.name} is cycled`);
      if (e.kind !== "emit") return;
      if (e.event === EV_DRAW && c !== undefined) c.draws.push(e.card);
      else if (e.event === EV_SHUFFLE && c !== undefined) c.shuffles++;
      else if (e.event === EV_SACRIFICE && isMana(e.card)) gold++;
      else if (e.event === EV_CAST) {
        cast = true;
        const k = of(e.card), g = raw();
        after(e.card, since?.hand.includes(e.card) === true || (k?.r.commander === true && since !== undefined), k?.r.held === true ? "a held card" : k?.r.waits ?? (k?.plain === true ? undefined : "a cost with {X} or of two halves"));
        if (k !== undefined && !/\b(?:Artifact|Creature|Enchantment|Planeswalker|Battle|Land)\b/.test(k.type)) spells.push(k);
        if (k?.r.waits === "a ritual") odd ??= "a ritual is cast";
        if (/\badds?\b|\buntap\b/i.test(k?.words ?? "") && !/\bLand\b/.test(k?.type ?? "") && !g.field.some((p) => p.card === e.card)) { if (!/\b(?:Artifact|Creature|Enchantment|Planeswalker|Battle)\b/.test(k?.type ?? "")) odd ??= `${e.card} is cast`; }
        if (k?.r.commander === true) taxes.set(e.card, (taxes.get(e.card) ?? 0) + 2);
      } else if (e.event === EV_ENTERS || e.event === EV_LAND_PLAY || e.event === EV_CREATE_TOKEN) { since = undefined; if (e.event === EV_LAND_PLAY) landPlayed(e.card); }
      else if (e.event === EV_LEAVES) { since = undefined; const k = of(e.card); if (k !== undefined) gone.push(k); else if (/Spawn|Scion|Powerstone/.test(e.card)) odd ??= `${e.card} leaves`; }
    },
  };
}
