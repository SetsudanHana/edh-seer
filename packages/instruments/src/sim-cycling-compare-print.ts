/** WHAT A CARD PRINTS ABOUT CYCLING AND MANA, for `sim-cycling-compare.ts` (#1993): read here from its words alone, and not by derive or by the engine, so the two can be held against each other. A phrase that is not read says so (`sure`, undefined); it is never guessed. Pure. */
import type { DeckCard } from "@edh-seer/matcher/types";

/** A pip as the payments of the hooks write it: the bits of its colours, colourless 32, or any. */
export type Pip = number | "any";
const BIT: Readonly<Record<string, number>> = { W: 1, U: 2, B: 4, R: 8, G: 16, C: 32 }, FIVE = 31;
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
/** What a permanent makes with its {T}: every unit of it, at the least; `sure`: and never more. */
export interface Source { units: Units[]; sure: boolean }
const BASICS: Readonly<Record<string, number>> = { Plains: 1, Island: 2, Swamp: 4, Mountain: 8, Forest: 16 };
/** Words that change what OTHER permanents make: with one in play no board is read whole. */
const CHANGES = /\blands?\b[^.\n]*\b(?:is|are|have|has|becomes?)\b|\bin addition to (?:its|their) other\b/i;
/** THE MANA OF A CARD ONCE IT STANDS UNTAPPED: its basic land types and its lines "{T}: Add ...". `ours`: the colours of our commanders. A condition, a price in mana, mana that may be spent on some things only or a line that adds in another way is not read: then what is read is the least it makes. */
export function sourceOf(dc: DeckCard, ours: number): Source {
  const type = typeOf(dc), words = wordsOf(dc);
  // Both faces are lands: which is played is chosen then.
  let units: Units[] = [], sure = !CHANGES.test(words) && !/\bLand\b.* \/\/ .*\bLand\b/.test(dc.card.typeLine ?? "");
  // Several abilities of as many mana each: any of their colours.
  const also = (u: Units[]): void => {
    if (units.length === 0) units = u;
    else if (units.length === 1 && u.length === 1 && units[0]!.mana === u[0]!.mana) units = [{ mana: u[0]!.mana, colors: units[0]!.colors | u[0]!.colors }];
    else { sure = false; if (u.reduce((n, x) => n + x.mana, 0) < units.reduce((n, x) => n + x.mana, 0)) units = u; }
  };
  if (/\bdoesn't untap\b|\bdon't untap\b/i.test(words)) return { units: [], sure: false };
  for (const [b, c] of Object.entries(BASICS)) if (new RegExp(`\\b${b}\\b`).test(type)) also([{ mana: 1, colors: c }]);
  for (const line of words.split("\n")) {
    // A land that is given up for another is one mana next turn; of which colour is not said.
    if (/\bSearch your library for\b/i.test(line)) { sure = false; if (units.length === 0 && isLand(dc)) units = [{ mana: 1, colors: 0 }]; continue; }
    if (/\buntap\b/i.test(line)) { sure = false; continue; }
    if (!/\badds?\b/i.test(line)) continue;
    const m = /^\{T\}(?:, Pay 1 life)?: Add ([^.\n]+)\.(.*)$/i.exec(line.trim());
    if (m === null || /\bspend this mana\b|\bactivate only\b|\binstead\b/i.test(m[2]!)) { sure = false; continue; }
    const what = m[1]!.trim(), syms = symbolsOf(what).map((x) => BIT[x] ?? 0);
    if (syms.includes(0)) sure = false;
    else if (/^(?:\{[WUBRGC]\})+$/.test(what)) also(new Set(syms).size === 1 ? [{ mana: syms.length, colors: syms[0]! }] : syms.map((colors) => ({ mana: 1, colors })));
    else if (/^\{[WUBRGC]\}(?:(?:, or |, | or )\{[WUBRGC]\})+$/.test(what)) also([{ mana: 1, colors: syms.reduce((x, y) => x | y, 0) }]);
    else if (/^one mana of any color$/i.test(what)) also([{ mana: 1, colors: FIVE }]);
    else if (/^one mana of any color in your commander's color identity$/i.test(what)) { if (ours !== 0) also([{ mana: 1, colors: ours }]); }
    else sure = false;
  }
  return { units, sure };
}
/** Words that let the card itself be cast for less than it prints. */
export const cheaper = (words: string): boolean => /\b(?:affinity|convoke|delve|improvise|undaunted|emerge|evoke|costs? \{[^}]+\} less|without paying|rather than pay)\b/i.test(words) || /\bcosts? \{/i.test(words);
/** Does a permanent enter tapped, by its words: always ("This land enters tapped."), never, or only where something is not there or not done. */
export const slow = (words: string): "yes" | "no" | "maybe" => (!/\btapped\b/i.test(words.replace(/\buntapped\b/gi, "")) ? "no" : /(?:^|\n|\. )[^.\n,]* enters (?:the battlefield )?tapped\./i.test(words) && !/\bif you don't, [^.]*tapped\./i.test(words) ? "yes" : "maybe");
export const tapped = (words: string): boolean => /\benters (?:the battlefield )?tapped\b/i.test(words);

// --- can it be paid
const ALL = 63, WAYS = 50_000;
/** Hall's theorem: these pips can each have a unit of its own when, for every set of colours, no more of them ask for just those than there are units that make one of them. */
export function suits(units: readonly Units[], pips: readonly Pip[]): boolean {
  if (pips.length > units.reduce((k, u) => k + u.mana, 0)) return false;
  for (let c = 1; c < ALL; c++) {
    let want = 0, have = 0;
    for (const p of pips) if (((p === "any" ? ALL : p) & ~c) === 0) want++;
    if (want === 0) continue;
    for (const u of units) if ((u.colors & c) !== 0) have += u.mana;
    if (want > have) return false;
  }
  return true;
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
