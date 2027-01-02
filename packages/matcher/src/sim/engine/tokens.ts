/** TOKENS (#1993): the predefined artifact tokens of CR 111.10 and the creature tokens the engine makes, how a card's `create` steps are read for them, and what each is to the rest of the engine.
 *  ONE KIND, MADE ONCE A RUN; THE GAME HOLDS ROWS (`Game.tokens`): one row for each `create` that resolved, so thirteen tokens are one row. They stand BESIDE the battlefield list, never in it: the engine walks that list for cards of the deck in many places.
 *  A token is in no other zone: one that leaves sends its sacrifice, leave and die events and is gone (CR 111.7, 704.5d), so it is in no graveyard and no count of cards.
 *  THE READING IS A MARK ON THE CARD (`withTokens`): the step carries the kind it makes, and everything that reads a clause (the plan, the deaths, the not-run list) follows the mark.
 *  WHAT THE CARDS MAKE (Mongo at DERIVE 647, every clause that runs): Treasure, Clue, Food, Blood, and Map in no deck of the 277; no clause that runs makes Gold or a Powerstone, which stand here because the same words would. A token an opponent makes is on no board of ours and is not modelled: no clause that makes one runs, and the not-run list names it (Generous Plunderer: "target opponent creates a tapped Treasure token", for which the whole card is not run).
 *  Only what the words say whole is marked: one of the kinds below or a creature (`creatureOf`), for us, untapped, with no text of its own, a printed number or a count of `counts.ts`. A `create` of X runs where X is paid with the spell (`SharedUnit.x`): the spell is cast last in the turn (`SlotFx.after`, "made"). What is not marked is held back ("action: create (E7a)"), so the not-run list names it.
 *  A CREATURE TOKEN IS A KIND OF ITS OWN for each set of types, subtypes, colours, power, toughness and keywords; the kind says them all, and nothing else is kept of it. To the triggers, the conditions, the numbers of our board and the sacrifices it is a creature like a card's, which is given up before any card (owner ruling 2026-12-26). Nobody attacks, so its keywords do nothing but be asked for.
 *  CEILING: a Treasure or a Gold is not counted by what counts permanents for mana (a scaling tap, `scaling.ts`; "activate only if you control three artifacts", `BoardGate`), every other token is: such a source makes too little beside Treasures, never too much. The Treasure that pays leaves in the payment the count is read for.
 *  WHAT ANOTHER FACE MAKES is not marked (`Unit.face`): the card is played as its front, and Clay-Fired Bricks makes no Gnomes until it is Cosmium Kiln.
 *  THE ORDER THEY ARE GIVEN UP IN, at every sacrifice (`spareToken` in legacy.ts): by the payoffs (owner ruling 2026-12-26), a Treasure or a Gold after every other token and a card after them all. First the token whose going gives the most: the cards drawn and the tokens made by the triggers of ours it sets off, then how many others it sets off (life, counters), each once where one cost takes several and the trigger comes once; among equals one that a permanent of ours makes again for nothing once none is left (Ophiomancer's Snake, Jadar's Zombie), the last of its kind; then one that nothing we have reads (a scaling mana source, an "if you control", a number our cards count); then Food, a creature by its power, the smallest first and counters counted, a Clue or another artifact, the oldest among equals.
 *  CEILING: a payoff is weighed by its kind alone (`payoffOf`): a card counts as much as a token, whichever it is, two tokens of one step as one, and a trigger that costs life as much as one that gains it. One that asks for mana counts only where that is surely paid once the cost is (`paidOf`), and not at all where that cannot be told: while mana is kept for a held answer, where a card is drawn, a token made or another trigger set off first (by another trigger, or by the one before it), where the cost takes more than what is sacrificed, where a token given up feeds a source, and at an effect.
 *  CEILING: where giving up the first of them would leave the held answer unpayable, the next kind is not tried and the cost is not paid (`holdAfter`): the choice is made again where it is paid, and would have to be handed on.
 *  Pure and browser-safe. */
import type { SubjectFilter } from "@edh-seer/tagger";
import type { Step, Unit } from "@edh-seer/tagger/schema";
import type { DeckCard } from "../../types.js";
import type { SharedUnit } from "./unit-gaps.js";
import type { ClauseDef } from "./clauses.js";
import { compileClauses } from "./clauses.js";
import { handUseOf } from "./cycling.js";
import { unrunnable } from "./clause-exec.js";
import { TOKENS_ONLY } from "./half-card.js";
import { cardFacts, ofItsCast, xInCost } from "./more-triggers.js";
import { objectSatisfies, type ObjectFacts } from "./object.js";
import { perCard } from "./per-card.js";
import { CREATURE, TOKEN_KINDS, specOf, type ArtifactKind, type CreatureSpec, type TokenKind } from "./token-kinds.js";

export { MANA_KINDS, TOKEN_KINDS, diesAsMade, isArtifactKind, type ArtifactKind, type TokenKind, type TokenRow } from "./token-kinds.js";

/** A step of a card read for tokens: the kind it makes. */
export type TokenStep = Step & { token?: TokenKind };

/** What each says (CR 111.10a-c, f-h, s), for the not-run list. */
export const TOKEN_TEXT: Readonly<Record<ArtifactKind, string>> = {
  treasure: "{T}, Sacrifice this token: Add one mana of any color.", gold: "Sacrifice this token: Add one mana of any color.",
  clue: "{2}, Sacrifice this token: Draw a card.", food: "{2}, {T}, Sacrifice this token: You gain 3 life.", blood: "{1}, {T}, Discard a card, Sacrifice this token: Draw a card.",
  map: "{1}, {T}, Sacrifice this token: Target creature you control explores. Activate only as a sorcery.", powerstone: "{T}: Add {C}. This mana can't be spent to cast a nonartifact spell.",
};
/** Why the ability of a made token is in that list. */
export const TOKEN_IDLE = "token: ability not played";
/** ... and of a Food in a deck where nothing hears the sacrifice or the life: 3 life is not worth the token (owner ruling 2026-12-26). */
export const TOKEN_KEPT = "skipped, optional: 3 life alone is not worth the token";

const titled = (words: readonly string[]): string => words.map((w) => w[0]!.toUpperCase() + w.slice(1)).join(" ");
/** The token as a card the readers of cards can ask (CR 111.4: its name is its subtypes and the word "Token"). It is in no zone of cards. */
export const tokenCardOf = (kind: TokenKind): DeckCard => {
  const [types, subtypes, colors, power, toughness, keywords] = specOf(kind) ?? [["artifact"], [kind], [], undefined, undefined, []], name = titled(subtypes);
  return { card: { name: `${name} Token`, typeLine: `${titled(types)} — ${name}`, oracleText: "", keywords, colors, colorIdentity: [], manaValue: 0, manaCost: "", ...(power === undefined ? {} : { power: String(power), toughness: String(toughness) }), layout: "token" }, tags: null } as unknown as DeckCard;
};
const facts = new Map<TokenKind, ObjectFacts>();
/** What an object test asks of it (a changeling is every creature type, CR 702.73a). */
export const tokenFacts = (kind: TokenKind): ObjectFacts => { let f = facts.get(kind); if (f === undefined) facts.set(kind, (f = cardFacts(tokenCardOf(kind)))); return f; };

/** WHAT A CLUE, A FOOD AND A BLOOD DO, as a clause of the token (CR 111.10b, f, g), and the mana it costs; its {T} asks nothing, for nothing taps one. When each is used is `crackNow` in legacy.ts. A Map is not here: the engine runs no explore (`op: explore`). */
const does = (kind: ArtifactKind, step: ClauseDef["steps"][number]): ClauseDef => { const card = tokenCardOf(kind).card.name; return { id: `${card}#1`, card, clause: 1, kind: "activated", listen: [], self: false, actor: undefined, steps: [step], may: false }; };
export const TOKEN_ABILITY: ReadonlyMap<TokenKind, { mana: string; def: ClauseDef; discard?: true }> = new Map<TokenKind, { mana: string; def: ClauseDef; discard?: true }>([
  ["clue", { mana: "{2}", def: does("clue", { op: "draw", amount: { fixed: 1 } }) }],
  ["blood", { mana: "{1}", def: does("blood", { op: "draw", amount: { fixed: 1 } }), discard: true }],
  ["food", { mana: "{2}", def: does("food", { op: "gain-life", amount: { fixed: 3 } }) }],
]);

const PLAIN_KEYS: ReadonlySet<string> = new Set(["control", "token", "subtype", "scope", "type"]);
const CREATURE_KEYS: ReadonlySet<string> = new Set(["control", "token", "scope", "type", "allTypes", "subtype", "colors", "stats", "keyword"]);
/** The types a creature token may have beside its own, in the order a type line has them. A LAND CREATURE is refused: it would tap for mana (Awaken the Woods). */
const CREATURE_TYPES = ["enchantment", "artifact", "creature"];
/** The keywords that do nothing here, or only are asked for: the engine never attacks, blocks, targets or is dealt damage (a decayed creature dies of its own attack alone, CR 702.147a). Any other refuses the token. */
const KEYWORDS: ReadonlySet<string> = new Set(["flying", "first strike", "double strike", "vigilance", "lifelink", "haste", "trample", "defender", "changeling", "reach", "menace", "deathtouch", "prowess", "infect", "hexproof", "indestructible", "ward", "decayed"]);
const listOf = (x: unknown): readonly string[] => (typeof x === "string" ? [x] : Array.isArray(x) ? (x as string[]) : []);
/** The creature token a stored subject describes whole, or undefined. FAIL CLOSED: no colour said is not colourless (the record of "a 2/2 Elemental creature token that's all colors" has none; colourless is "C"), two types with no word that it has both is a choice, and a key that is not read refuses it. */
function creatureOf(f: SubjectFilter): TokenKind | undefined {
  const types = f.allTypes === undefined ? listOf(f.type) : listOf(f.allTypes), subtypes = listOf(f.subtype), colors = listOf(f.colors), keywords = listOf(f.keyword);
  if (!Object.keys(f).every((k) => CREATURE_KEYS.has(k)) || (f.allTypes === undefined && types.length !== 1) || !types.includes("creature") || !types.every((t) => CREATURE_TYPES.includes(t))) return undefined;
  if (subtypes.length === 0 || colors.length === 0 || !keywords.every((k) => KEYWORDS.has(k))) return undefined;
  const size = (m: string): number | undefined => { const of = (f.stats ?? []).filter((p) => p.metric === m); return of.length === 1 && of[0]!.op === "eq" && Number.isInteger(of[0]!.value) ? of[0]!.value : undefined; };
  const power = size("power"), toughness = size("toughness");
  if (power === undefined || toughness === undefined || f.stats!.length !== 2) return undefined;
  const spec: CreatureSpec = [CREATURE_TYPES.filter((t) => types.includes(t)), subtypes, colors.filter((c) => c !== "C").sort(), power, toughness, [...keywords].sort()];
  return `${CREATURE}${JSON.stringify(spec)}`;
}
/** The kind a `create` step makes, or undefined: more, or less, than the words of the table, or no creature the engine knows whole. */
function kindOf(dc: DeckCard, s: Step): TokenKind | undefined {
  if (s.op !== "create" || s.who !== undefined || s.state !== undefined || s.object !== undefined || s.target === true || s.amount === undefined) return undefined;
  const made = (s.abilities ?? []).flatMap((i) => (dc.tags!.abilities[i]?.emits ?? []).filter((e) => e.verb === "create-token").map((e) => e.subject));
  if (made[0] === undefined || made.some((f) => f === undefined || f.token !== true || f.control === "opp")) return undefined;
  if (listOf(made[0].type).includes("creature")) { const born = creatureOf(made[0]); return born !== undefined && made.every((f) => creatureOf(f!) === born) ? born : undefined; }
  const kind = made[0].subtype as ArtifactKind | undefined;
  const plain = (f: SubjectFilter | undefined): boolean => f !== undefined && f.subtype === kind && f.token === true && f.control !== "opp" && (f.type === undefined || f.type === "artifact") && Object.keys(f).every((k) => PLAIN_KEYS.has(k));
  return kind !== undefined && (TOKEN_KINDS as readonly unknown[]).includes(kind) && made.every(plain) ? kind : undefined;
}
/** "CREATE A 0/0 ... PUT A +1/+1 COUNTER ON IT": the record gives the counter to any permanent at all (Recon Craft Theta), so beside a `create` such a step cannot be played, and nothing of its clause is marked. One that names a class can ("on each Fractal you control"). */
const putsOnIt = (dc: DeckCard, s: Step): boolean => s.op === "add-counter" && s.object !== "self" && (s.abilities ?? []).some((i) => { const f = dc.tags!.abilities[i]?.effect?.subject; return f !== undefined && f.self !== true && f.type === undefined && f.allTypes === undefined && f.subtype === undefined; });
/** A "CHOOSE ONE OR MORE" THE PILOT TAKES SEVERAL MODES OF (`SharedUnit.many`; Black Market Connections, owner ruling 2026-12-26): a trigger of our first main phase, any number of its modes from one up (CR 700.2b, CR 700.2d), of a card that makes a token. Which are taken is `ClauseDef.fewer`.
 *  CEILING: every other "choose one or more" stays `kind: modal`: a spell's modes would have to be weighed as it is cast, and what a trigger of a later step draws is told in advance (`laterDraws`, legacy.ts), which a choice made by our life is not. Measured 2026-12-27 over the 71 cards of the corpus with such a header: Black Market Connections is the one card this holds. */
const severalOf = (u: Unit): boolean => u.kind === "triggered" && u.modes?.min === 1 && u.modes.choose === u.modes.modes.length && u.trigger?.events.join() === "first-main";
/** The card with the kind written on each `create` step that has one; itself where none does. */
const marked = perCard((dc): DeckCard => {
  const units = dc.tags?.units as readonly Unit[] | undefined;
  if (units === undefined) return dc;
  let any = false;
  const mark = (s: Step): Step => { const token = kindOf(dc, s); if (token === undefined) return s; any = true; return { ...s, token } as TokenStep; };
  const kinds = units.map((u): Unit => ((u.face ?? 0) > 0 || u.steps.some((s) => putsOnIt(dc, s)) ? u : { ...u, steps: u.steps.map(mark), ...(u.counted?.from === "hand" ? { counted: { ...u.counted, steps: u.counted.steps.map(mark) } } : {}), ...(u.modes === undefined ? {} : { modes: { ...u.modes, modes: u.modes.modes.map((m) => m.map(mark)) } }) }));
  // X TOKENS (owner ruling 2026-12-26): the X is the one the card is cast for, as of a draw of X (`paidX`).
  const xs = xInCost(dc), pays = (u: Unit): boolean => xs > 0 && ofItsCast(u) && u.steps.some((s) => (s as TokenStep).token !== undefined && s.amount !== undefined && "x" in s.amount);
  const next = kinds.map((u): Unit => (severalOf(u) ? { ...u, many: true } as SharedUnit : pays(u) ? { ...u, x: xs } as SharedUnit : u));
  return any ? { ...dc, tags: { ...dc.tags!, units: next } } : dc;
});
/** The kinds the clauses make. */
export const kindsMade = (defs: Iterable<ClauseDef>): Set<TokenKind> => { const out = new Set<TokenKind>(); for (const d of defs) for (const s of d.steps) if (s.token !== undefined) out.add(s.token); return out; };
/** The kinds a clause of the card could make, asked of each clause alone (its card may still be refused for another). */
const makes = perCard((dc): ReadonlySet<TokenKind> => (marked(dc) === dc ? new Set<TokenKind>() : kindsMade([...compileClauses(marked(dc)).filter((d) => unrunnable(d) === undefined), ...[handUseOf(marked(dc))?.def ?? []].flat()])));

/** The card with `TOKENS_ONLY` taken off each trigger that hears a token of `kinds`. Kept per card and kinds, for a plan is kept by the card it is made of. */
const heardMemo = new WeakMap<DeckCard, Map<string, DeckCard>>();
function hears(dc: DeckCard, kinds: readonly TokenKind[]): DeckCard {
  const units = dc.tags?.units as readonly Unit[] | undefined;
  if (units === undefined || !units.some((u) => u.read.unread.includes(TOKENS_ONLY))) return dc;
  let by = heardMemo.get(dc);
  if (by === undefined) heardMemo.set(dc, (by = new Map<string, DeckCard>()));
  const key = kinds.join(), kept = by.get(key);
  if (kept !== undefined) return kept;
  const heard = (u: Unit): boolean => dc.tags!.abilities.some((a) => a.clause === u.clause && a.kind === "triggered" && a.trigger !== undefined && kinds.some((k) => objectSatisfies(a.trigger!.subject, tokenFacts(k))));
  const next = units.map((u): Unit => {
    if (!u.read.unread.includes(TOKENS_ONLY) || !heard(u)) return u;
    const unread = u.read.unread.filter((r) => r !== TOKENS_ONLY);
    return { ...u, read: { ...u.read, complete: unread.length === 0, unread } };
  });
  const out = { ...dc, tags: { ...dc.tags!, units: next } };
  by.set(key, out);
  return out;
}
/** "Activate only if you created a token this turn" (Idol of Oblivion) can be told in a deck that makes tokens. */
const told = perCard((dc): DeckCard => { const units = dc.tags?.units as readonly Unit[] | undefined; return units?.some((u) => u.limits?.tokenMade === true) === true ? { ...dc, tags: { ...dc.tags!, units: units.map((u): Unit => (u.limits?.tokenMade === true ? { ...u, tokens: true } as SharedUnit : u)) } } : dc; });
/** THE CARDS OF A DECK READ FOR TOKENS, the ones of `readCard`: their `create` steps marked, and a trigger that hears only tokens read as one that can fire where the deck makes a token it hears. A deck that makes none is what it was. */
export function withTokens(cards: readonly DeckCard[]): DeckCard[] {
  const kinds = [...new Set(cards.flatMap((dc) => [...makes(dc)]))].sort();
  return kinds.length === 0 ? [...cards] : cards.map((dc) => told(hears(marked(dc), kinds)));
}

/** Mana one source gives in `payableExactly`: `mana` units, each of any colour of `colors`; the first payment it may be tapped for (`Infinity`: none), and whether it may be held back. */
export interface ExactSource { mana: number; colors: number; pay: number; hold: boolean }
/** CAN `payments` BE MADE, in their order and from one pool, AND ONE OF `holds` BE KEPT (`[]`: nothing is), no source doing both? It matches pips to units with nothing of the engine's payment code. In play it says whether a card a loot would give up could be cast beside the turn's planned spells (`fitsBeside`, legacy.ts); for the tests' checks, whether a Treasure less would have done, and whether one would cast a card. A source of several units is given to one side or the other in every way there is; past ten of them it does not say (undefined). */
export function payableExactly(from: readonly ExactSource[], payments: readonly (readonly (number | "any")[])[], holds: readonly (readonly (number | "any")[])[]): boolean | undefined {
  const wide = holds.length === 0 ? [] : from.filter((x) => x.mana > 1 && x.pay !== Infinity && x.hold);
  if (wide.length > 10) return undefined;
  const asks = holds.length === 0 ? [[]] : holds;
  for (let side = 0; side < 1 << wide.length; side++) {
    const units = from.flatMap((x) => {
      const w = wide.indexOf(x), pays = w < 0 || (side & (1 << w)) !== 0;
      return Array.from({ length: x.mana }, () => ({ colors: x.colors, pay: pays ? x.pay : Infinity, hold: x.hold && (w < 0 || !pays) }));
    });
    for (const held of asks) {
      // `at`: the payment a pip belongs to; -1, what is held back.
      const want = [...payments.flatMap((ps, at) => ps.map((p) => ({ p, at }))), ...held.map((p) => ({ p, at: -1 }))];
      if (want.length > units.length) continue;
      const taken = new Array<number>(units.length).fill(-1);
      const place = (i: number, seen: Set<number>): boolean => units.some((u, j) => {
        const w = want[i]!;
        if (seen.has(j) || !(w.at < 0 ? u.hold : u.pay <= w.at) || (w.p !== "any" && (u.colors & w.p) === 0)) return false;
        seen.add(j);
        if (taken[j]! >= 0 && !place(taken[j]!, seen)) return false;
        taken[j] = i;
        return true;
      });
      if (want.every((_, i) => place(i, new Set()))) return true;
    }
  }
  return false;
}
