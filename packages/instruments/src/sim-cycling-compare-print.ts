/** WHAT A CARD PRINTS ABOUT CYCLING AND MANA, for `sim-cycling-compare.ts` (#1993): read here from its words alone, and not by derive or by the engine, so the two can be held against each other. A phrase that is not read says so (`sure`, undefined); it is never guessed. Pure. */
import type { DeckCard } from "@edh-seer/matcher/types";

/** A pip as the payments of the hooks write it: the bits of its colours, colourless 32, or any. */
export type Pip = number | "any";
const BIT: Readonly<Record<string, number>> = { W: 1, U: 2, B: 4, R: 8, G: 16, C: 32 }, FIVE = 31, ALL = 63;
export const symbolsOf = (cost: string): string[] => [...cost.matchAll(/\{([^}]+)\}/g)].map((m) => m[1]!);
/** The pips of a cost. A symbol of two colours is either; one that two generic mana or 2 life would pay too asks for its colour, as the engine has it. An {X} is one mana, the least such a spell is cast for. */
export function pipsOf(symbols: readonly string[]): Pip[] {
  return symbols.flatMap((s): Pip[] => { if (s === "X") return ["any"]; if (/^\d+$/.test(s)) return Array<Pip>(Number(s)).fill("any"); const c = s.split("/").reduce((n, p) => n | (BIT[p] ?? 0), 0); return c === 0 ? ["any"] : [c]; });
}
export const samePips = (a: readonly Pip[], b: readonly Pip[]): boolean => a.map(String).sort().join() === b.map(String).sort().join();
/** The front face: what a card in a hand is. */
const front = (s: string | undefined, by: string): string => (s ?? "").split(by)[0]!;
export const wordsOf = (dc: DeckCard): string => front(dc.card.oracleText, "\n//\n").replace(/\([^()]*\)/g, "");
export const typeOf = (dc: DeckCard): string => front(dc.card.typeLine, " // ");
export const isLand = (dc: DeckCard): boolean => /\bLand\b/.test(typeOf(dc));
/** A card whose back is a land is a land to the engine, in the hand and in play, and is never cast (its front is then not read). That land, or undefined. */
export function landBehind(dc: DeckCard): DeckCard | undefined {
  const type = (dc.card.typeLine ?? "").split(" // ")[1], text = (dc.card.oracleText ?? "").split("\n//\n")[1];
  return dc.card.layout === "modal_dfc" && type !== undefined && /\bLand\b/.test(type) ? { ...dc, card: { ...dc.card, typeLine: type, oracleText: text ?? "", manaCost: "" } } : undefined;
}

// --- cycling
/** One cycling ability as printed (CR 702.29a, 702.29e). `kind`: the words before "cycling", "" where it draws. */
export interface Printed { kind: string; cost: string }
/** An item of a keyword line: at its start or after a comma. A card that gives cycling to others ("Each land card in your hand has cycling {R}") has none of it itself. */
const CYCLES = /(?:^|\n|, )((?:basic |artifact )?[a-z]*?) ?cycling ((?:\{[^{}\n]+\})+)/gi;
export const cyclingsOf = (words: string): Printed[] => [...words.matchAll(CYCLES)].map((m) => ({ kind: m[1]!.toLowerCase(), cost: m[2]! }));
/** Is a card of this type line of the kind? Only lands are looked for (`KINDS`). */
const KINDS: Readonly<Record<string, (type: string) => boolean>> = { land: (t) => /\bLand\b/.test(t), "basic land": (t) => /\bBasic\b/.test(t) && /\bLand\b/.test(t), "artifact land": (t) => /\bArtifact\b/.test(t) && /\bLand\b/.test(t), plains: (t) => /\bPlains\b/.test(t), island: (t) => /\bIsland\b/.test(t), swamp: (t) => /\bSwamp\b/.test(t), mountain: (t) => /\bMountain\b/.test(t), forest: (t) => /\bForest\b/.test(t) };
/** THE THREE CARDS THAT ARE NEVER CYCLED: what their own "when you cycle this card" does hits our board with the others', and we may not decline it. */
export const REFUSED: ReadonlySet<string> = new Set(["Decree of Pain", "Decree of Annihilation", "Dismantling Wave"]);
/** Words of an own trigger that must happen and is not aimed: a card with them that is not among `REFUSED` is a new one, to be asked about. */
const HITS = /\bwhen you cycle this card, (?!you may\b)[^.]*\b(?:all|each player|each creature|each permanent)\b/i;
export interface Way { cost: string[]; pips: Pip[]; /** What it looks for; undefined where it draws. */ finds: ((type: string) => boolean) | undefined; kinds: string[] }
/** THE CYCLING OF A CARD THAT IS USED, by the rules of the comparison: the first ability it prints that is not left out; two that look for a land at the same cost are one that finds either. `why`: the reason none is, for a card that prints one. */
export function wayOf(name: string, words: string): { way?: Way; why?: string } {
  const all = cyclingsOf(words);
  if (all.length === 0) return {};
  if (REFUSED.has(name)) return { why: "its own trigger hits our board" };
  if (HITS.test(words)) return { why: "its own trigger may hit our board, and it is not among the cards the rules name" };
  const lands = all.filter((c) => c.kind === "" || c.kind in KINDS);
  if (lands.length === 0) return { why: "it finds a card that is no land" };
  const c = lands.find((x) => !symbolsOf(x.cost).includes("X"));
  if (c === undefined) return { why: "an {X} in the cost" };
  const kinds = c.kind === "" ? [] : lands.filter((x) => x.cost === c.cost && x.kind !== "").map((x) => x.kind), cost = symbolsOf(c.cost);
  return { way: { cost, pips: pipsOf(cost), kinds, finds: kinds.length === 0 ? undefined : (t) => kinds.some((k) => KINDS[k]!(t)) } };
}
export const ownTrigger = (words: string): boolean => /\bwhen(?:ever)? you (?:cast or )?cycle\b(?! or discard)/i.test(words) && /\bcycling \{/i.test(words);
/** How a sentence hears a card go to the graveyard by cycling: `discard`, by any discard of ours; `cycle`, by the cycling alone; undefined, not at all. */
export function hears(sentence: string): "discard" | "cycle" | undefined {
  if (/\bwhenever (?:you|a player) (?:cycle or )?discards? (?:a|another|one or more)\b[^.]*\bcards?\b/i.test(sentence)) return "discard";
  return /\bwhenever (?:you|a player) cycles? (?:a|another) card\b|\bor cycle another card\b/i.test(sentence) ? "cycle" : undefined;
}
/** Is a card of this type line of the kind that such a sentence names: "a land card", "a noncreature, nonland card"? */
export function heardAs(sentence: string, type: string): boolean {
  const named = /\bdiscards? (?:a|another|one or more)\b([^.]*?)\bcards?\b/i.exec(sentence)?.[1] ?? "";
  return [...named.matchAll(/\b(non)?(land|creature|artifact|enchantment|instant|sorcery)\b/gi)].every((m) => new RegExp(`\\b${m[2]!}\\b`, "i").test(type) === (m[1] === undefined));
}

// --- mana
export interface Units { mana: number; colors: number }
/** What a permanent makes with its {T}. `units`: at the least; `most`: what it cannot go over, undefined where that is not read; `sure`: the two are one. */
export interface Source { units: Units[]; most: Units[] | undefined; sure: boolean; /** So many lands must be out, or it makes nothing (Temple of the False God). */ gate?: number; /** In the place of that it may give mana for other mana: `price` and {T}, for `out` (Dimir Signet). `free`: the price is any mana. */ filter?: Filter; /** Some of its mana is for some spells only: in the most and not in the least. */ some?: true; /** It makes mana, and gives itself up for a land of these kinds: a word of its type line each, or none for any basic. */ looks?: { basic: boolean; types: string[] } }
export interface Filter { price: Pip[]; out: Units[]; free: boolean }
const BASICS: Readonly<Record<string, number>> = { Plains: 1, Island: 2, Swamp: 4, Mountain: 8, Forest: 16 }, NUMBERS: Readonly<Record<string, number>> = { a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8 };
/** Words that change what OTHER permanents make: with one in play no board is read whole. A land that asks how many opponents we have changes nothing. */
const CHANGES = /\blands?\b[^.\n]*\b(?:is|are|have|has|becomes?)\b|\bin addition to (?:its|their) other\b/i, OPPONENTS = / unless you have two or more opponents\b/gi;
/** Mana named in words: {R}{W}, {R} or {W}, one mana of any color. Undefined: not one of these. */
function named(what: string, ours: number): Units[] | undefined {
  const syms = symbolsOf(what).map((x) => BIT[x] ?? 0), or = syms.reduce((x, y) => x | y, 0);
  if (syms.includes(0)) return undefined;
  if (/^(?:\{[WUBRGC]\})+$/.test(what)) return new Set(syms).size === 1 ? [{ mana: syms.length, colors: syms[0]! }] : syms.map((colors) => ({ mana: 1, colors }));
  if (/^\{[WUBRGC]\}(?:(?:, or |, | or )\{[WUBRGC]\})+$/.test(what)) return [{ mana: 1, colors: or }];
  if (/^(\{[WUBRG]\})(\{[WUBRG]\}), \1(\{[WUBRG]\}), or \3\3$/.test(what)) return [{ mana: 2, colors: or }];
  if (/^one mana of any color$/i.test(what)) return [{ mana: 1, colors: FIVE }];
  return /^one mana of any color in your commander's color identity$/i.test(what) ? (ours === 0 ? [] : [{ mana: 1, colors: ours }]) : undefined;
}
const total = (u: readonly Units[]): number => u.reduce((n, x) => n + x.mana, 0);
/** The land a line finds for {T} and the land itself, with no mana to pay (Bountiful Landscape); undefined: another line, or a kind that is not read. */
function findsOf(line: string): Source["looks"] {
  const what = /^\{T\}, (?:Pay 1 life, )?Sacrifice [^:]*: Search your library for an? ([^.]*?) card,/i.exec(line)?.[1];
  if (what === undefined) return undefined;
  const words = what.split(/,? or |, | /).filter((x) => x !== ""), types = words.filter((x) => BASICS[x] !== undefined), basic = words[0] === "basic";
  return types.length + (basic ? 1 : 0) + (words.at(-1) === "land" ? 1 : 0) === words.length && (basic || types.length > 0) ? { basic, types } : undefined;
}
/** Is a land of this type line one of them? */
export const isFound = ({ basic, types }: NonNullable<Source["looks"]>, type: string): boolean => /\bLand\b/.test(type) && (!basic || /\bBasic\b/.test(type)) && (types.length === 0 || types.some((t) => new RegExp(`\\b${t}\\b`).test(type)));
/** THE HALVES OF A CARD that has two costs, each with its own: is it an instant, and can it be cast from the hand (not the second of an aftermath or a prepare card: from the graveyard, or as a copy)? A card of one cost is its own one half. */
export function halvesOf(dc: DeckCard): { pips: Pip[]; instant: boolean; hand: boolean }[] {
  const costs = (dc.card.manaCost ?? "").split(" // "), types = (dc.card.typeLine ?? "").split(" // "), first = dc.card.layout === "prepare" || (dc.card.keywords ?? []).some((k) => k.toLowerCase() === "aftermath");
  return costs.map((c, i) => ({ pips: pipsOf(symbolsOf(c)), instant: /\bInstant\b/.test(types[i] ?? ""), hand: i === 0 || !first }));
}
/** THE MANA OF A CARD ONCE IT STANDS UNTAPPED: its basic land types and its lines "{T}: Add ...". `ours`: the colours of our commanders. Mana with a condition, or for some things only, is in the most and not in the least; a line that adds in another way leaves the most unread. */
export function sourceOf(dc: DeckCard, ours: number): Source {
  const type = typeOf(dc), words = wordsOf(dc), land = isLand(dc);
  let units: Units[] = [], most: Units[] | undefined = [], sure = true, gate: number | undefined, filter: Filter | undefined, looks = false, some = false, finds: Source["looks"];
  const open = (): void => { most = undefined; sure = false; };
  // Several abilities of as many mana each: any of their colours. Of more or fewer: the least is the smaller, and the most the larger in any of the colours of both.
  const also = (u: Units[]): void => {
    if (units.length === 0) units = u;
    else if (units.length === 1 && u.length === 1 && units[0]!.mana === u[0]!.mana) units = [{ mana: u[0]!.mana, colors: units[0]!.colors | u[0]!.colors }];
    else { sure = false; if (total(u) < total(units)) units = u; }
  };
  const upTo = (u: Units[]): void => { if (most === undefined || u.length === 0) return; most = most.length === 0 ? u : [{ mana: Math.max(total(most), total(u)), colors: [...most, ...u].reduce((n, x) => n | x.colors, 0) }]; };
  if (/\bdoesn't untap\b|\bdon't untap\b/i.test(words)) return { units: [], most: undefined, sure: false };
  if (CHANGES.test(words.replace(OPPONENTS, ""))) open();
  for (const [b, c] of Object.entries(BASICS)) if (new RegExp(`\\b${b}\\b`).test(type)) { also([{ mana: 1, colors: c }]); upTo([{ mana: 1, colors: c }]); }
  for (const line of words.split("\n").map((l) => l.trim())) {
    // The land it finds is a permanent of its own, and gives nothing before it is there.
    if (/\bsearch (?:your|their) library for\b/i.test(line)) { looks = true; finds = findsOf(line) ?? finds; continue; }
    if (/\buntap\b/i.test(line)) { open(); continue; }
    // Urza's Saga.
    if (/^I — This Saga gains "\{T\}: Add \{C\}\."$/.test(line)) { sure = false; upTo([{ mana: 1, colors: 32 }]); continue; }
    if (!/\badds?\b/i.test(line)) continue;
    const m = /^((?:\{[^{}]+\})*)(?:, )?\{T\}(?:, Pay 1 life)?: Add ([^.\n]+)\.(.*)$/i.exec(line), price = symbolsOf(m?.[1] ?? "");
    if (m === null || /\binstead\b/i.test(m[3]!) || price.includes("X")) { open(); continue; }
    const what = m[2]!.trim(), rest = m[3]!;
    // As many mana as a land of someone gives, of a colour that is not said: that opponents have a land is taken for granted, that we have another is not.
    if (/^one mana of any (?:color|type) that a land (?:an opponent controls|you control) could produce$/i.test(what)) { sure = false; if (/opponent/i.test(what)) also([{ mana: 1, colors: 0 }]); upTo([{ mana: 1, colors: /type/i.test(what) ? ALL : FIVE }]); continue; }
    const chosen = /^(\{[WUBRG]\}) or one mana of the chosen color$/i.exec(what);
    if (chosen !== null) { sure = false; also([{ mana: 1, colors: BIT[symbolsOf(chosen[1]!)[0]!]! }]); upTo([{ mana: 1, colors: FIVE }]); continue; }
    const u = named(what, ours);
    if (u === undefined) { open(); continue; }
    if (price.length > 0) {
      if (filter !== undefined || pipsOf(price).length > 2 || /\bspend this mana only\b|\bactivate only\b/i.test(rest)) { open(); continue; }
      if (u.length > 0) filter = { price: pipsOf(price), out: u, free: pipsOf(price).every((p) => p === "any") };
      continue;
    }
    const lands = /\bactivate only if you control (\w+) or more lands\b/i.exec(rest)?.[1];
    if (lands !== undefined && NUMBERS[lands] !== undefined && units.length === 0) { gate = NUMBERS[lands]; also(u); upTo(u); continue; }
    if (/\bspend this mana only\b|\bactivate only\b/i.test(rest)) { sure = false; some ||= /\bspend this mana only\b/i.test(rest); upTo(u); continue; }
    also(u); upTo(u);
  }
  // A land that is given up for another is one mana next turn; of which colour is not said.
  if (looks && land && units.length === 0 && most?.length === 0) { sure = false; units = [{ mana: 1, colors: 0 }]; most = [{ mana: 1, colors: ALL }]; }
  // Both faces are lands: which is played is chosen then.
  if (/\bLand\b.* \/\/ .*\bLand\b/.test(dc.card.typeLine ?? "")) { sure = false; most = most === undefined ? undefined : [{ mana: Math.max(1, total(most)), colors: ALL }]; }
  return { units, most, sure, ...(gate === undefined ? {} : { gate }), ...(filter === undefined ? {} : { filter }), ...(some ? { some } : {}), ...(finds !== undefined && land && units.length > 0 && units[0]!.colors !== 0 ? { looks: finds } : {}) };
}
/** The colours a source gives, at the least and at the most (undefined: not read); what it makes of other mana among them. */
export const coloursOf = (s: Source): { least: number; most: number | undefined } => { const of = (u: readonly Units[]): number => u.reduce((n, x) => n | x.colors, 0), more = s.filter === undefined ? 0 : of(s.filter.out); return { least: of(s.units) | (s.filter !== undefined && s.units.length === 0 ? more : 0), most: s.most === undefined ? undefined : of(s.most) | more }; };
/** THE LANDS MORE THAN ONE A TURN that a card lets us play, as it prints: a number, 0 for most cards; undefined where it names none. */
export function moreLands(words: string): number | undefined {
  let n = 0;
  for (const m of words.matchAll(/\bplay (any number of |up to )?(\w+ )?additional lands?\b/gi)) { const k = NUMBERS[(m[2] ?? "").trim().toLowerCase()]; if (m[1]?.toLowerCase() === "any number of " || k === undefined) return undefined; n += k; }
  return n;
}
/** Such words in a line that may be used more than once in a turn: a trigger, or an ability with a price. */
export const moreLandsAgain = (words: string): boolean => words.split("\n").some((l) => /\badditional lands?\b/i.test(l) && /\bwhen(?:ever)?\b|:/i.test(l));
/** Words that let the card itself be cast for less than it prints. */
export const cheaper = (words: string): boolean => /\b(?:affinity|convoke|delve|improvise|undaunted|emerge|evoke|costs? \{[^}]+\} less|without paying|rather than pay)\b/i.test(words) || /\bcosts? \{/i.test(words);
/** Does a permanent enter tapped, by its words: always ("This land enters tapped."), never, or only where something is not there or not done. */
export const slow = (words: string): "yes" | "no" | "maybe" => (!/\btapped\b/i.test(words.replace(/\buntapped\b/gi, "")) ? "no" : /(?:^|\n|\. )[^.\n,]* enters (?:the battlefield )?tapped\./i.test(words) && !/\bif you don't, [^.]*tapped\./i.test(words) ? "yes" : "maybe");
export const tapped = (words: string): boolean => /\benters (?:the battlefield )?tapped\b/i.test(words);

// --- can it be paid
const WAYS = 50_000;
/** Hall's theorem: these pips can each have a unit of its own when, for every set of colours, no more of them ask for just those than there are units that make one of them. */
export function suits(units: readonly Units[], pips: readonly Pip[], all = ALL): boolean {
  if (pips.length > units.reduce((k, u) => k + u.mana, 0)) return false;
  for (let c = 1; c < all; c++) {
    let want = 0, have = 0;
    for (const p of pips) if (p !== "any" && (p & ~c) === 0) want++;
    if (want === 0) continue;
    for (const u of units) if ((u.colors & c) !== 0) have += u.mana;
    if (want > have) return false;
  }
  return true;
}
/** What a permanent of a board gives: its own mana, or in the place of that its filter's. */
export interface Tap { units: readonly Units[]; filter?: Filter | undefined }
/** The same with every mana of any colour it makes: the engine keeps no colour by the unit for a source of {C}{B}, so it lets it pay {B}{B}. */
export const mixed = (t: Tap): Tap => ({ ...t, units: t.units.length < 2 ? t.units : [{ mana: t.units.reduce((n, u) => n + u.mana, 0), colors: t.units.reduce((n, u) => n | u.colors, 0) }] });
const OWN = 64, FILTERS = 6;
/** CAN A BOARD PAY `pips`, filters used or not? `sure`: a yes is one whatever is tapped first (a price is paid by a source that is no filter, and a filter whose price has a colour is not used); without it a no is one. Undefined: too many filters to say. */
export function pays(board: readonly Tap[], pips: readonly Pip[], sure: boolean): boolean | undefined {
  const plain = board.flatMap((t) => t.units), with_ = board.filter((t) => t.filter !== undefined && (!sure || t.filter.free));
  if (suits(plain, pips)) return true;
  if (with_.length === 0) return false;
  if (!suits([...plain, ...with_.flatMap((t) => t.filter!.out)], pips)) return false;
  if (with_.length > FILTERS) return undefined;
  const others = board.filter((t) => !with_.includes(t)).flatMap((t) => t.units);
  for (let set = 1; set < 2 ** with_.length; set++) {
    const used = with_.filter((_, i) => (set >> i) % 2 === 1), own = [...others, ...with_.filter((_, i) => (set >> i) % 2 === 0).flatMap((t) => t.units)], prices = used.flatMap((t) => t.filter!.price);
    if (sure ? suits([...own.map((u) => ({ mana: u.mana, colors: u.colors | OWN })), ...used.flatMap((t) => t.filter!.out)], [...pips, ...prices.map((): Pip => OWN)], OWN | ALL) : suits([...own, ...used.flatMap((t) => t.filter!.out)], [...pips, ...prices])) return true;
  }
  return false;
}
/** CAN `pips` BE PAID and one of `holds` be kept with the rest? A source taps for one side or the other. Undefined where there are too many ways to say. */
export function canPay(from: readonly (Units & { pay: boolean; hold: boolean })[], pips: readonly Pip[], holds: readonly (readonly Pip[])[]): boolean | undefined {
  if (holds.length === 0) return suits(from.filter((s) => s.pay), pips);
  const both = new Map<string, { s: Units; n: number }>(), pay: Units[] = [], hold: Units[] = [];
  for (const s of from) { if (s.pay && s.hold) { const key = `${s.mana} ${s.colors}`, g = both.get(key); if (g === undefined) both.set(key, { s, n: 1 }); else g.n++; } else if (s.pay) pay.push(s); else if (s.hold) hold.push(s); }
  const groups = [...both.values()];
  if (groups.reduce((n, g) => n * (g.n + 1), 1) > WAYS) return undefined;
  const go = (i: number, a: Units[], b: Units[]): boolean => {
    if (i === groups.length) return suits([...pay, ...a], pips) && holds.some((h) => suits([...hold, ...b], h));
    const { s, n } = groups[i]!;
    for (let x = 0; x <= n; x++) if (go(i + 1, x === 0 ? a : [...a, { mana: s.mana * x, colors: s.colors }], x === n ? b : [...b, { mana: s.mana * (n - x), colors: s.colors }])) return true;
    return false;
  };
  return go(0, [], []);
}
