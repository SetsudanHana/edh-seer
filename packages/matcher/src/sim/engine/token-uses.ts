/** HAS A DECK A USE OF THE TOKENS IT MAKES (#1993)? For the instruments, and for the one choice the engine makes by it: whether the life for a creature token is paid (`ClauseDef.creature`), asked of the deck before the first game and of each card at hand as the clause resolves. For the rest the engine asks each clause its own question as it plays. Pure. */
import type { SubjectFilter } from "@edh-seer/tagger";
import { permOf } from "../../gate.js";
import type { DeckCard } from "../../types.js";
import type { ClauseDef } from "./clauses.js";
import { ofBoard } from "./counts.js";
import { EV_CREATE_TOKEN, EV_ENTERS } from "./events.js";
import type { ExtraCost, SpellCost } from "./extra-cost.js";
import { askedOf, countsBy, hearing, worthOf } from "./more-triggers.js";
import { objectSatisfies } from "./object.js";
import { contributes, factsOf, readScaling } from "./scaling.js";
import { MANA_KINDS, tokenCardOf, tokenFacts, type TokenKind } from "./tokens.js";

/** What is asked: the additional costs of the spells, the clauses, and the counts of the mana sources. */
export interface Users { costs: readonly (ExtraCost | undefined)[]; run: readonly ClauseDef[]; rules: readonly Parameters<typeof contributes>[0][] }
/** THE EVENTS A CREATURE TOKEN BRINGS ABOUT AS IT COMES. Those of its going (dies, leaves, sacrificed) are no use of it by themselves: nobody attacks here and nothing of an opponent's is played, so a token goes only where something of ours gives it up, and that is the use, for as many as it takes (owner ruling 2026-12-26, a good player). Of the others (`EVENT_OF_VERB`, events.ts): a token is never cast, discarded, drawn or played as a land; none but a mana token is tapped; a step, life, a shuffle, a scry or a surveil is about no permanent; and a counter is put on one by a clause that is itself the use. */
const COMING: ReadonlySet<number> = new Set([EV_ENTERS, EV_CREATE_TOKEN]);
/** What a card has a use for of one kind of token. `n`: how many of them, 0 for none, Infinity where each one more counts. `power`: it looks at the greatest power among our creatures, and this is the token's, printed. */
export interface TokenUse { n: number; power?: number }
export const used = (u: TokenUse): boolean => u.n > 0 || u.power !== undefined;
/** WHAT THE PERMANENTS OUT DO TO THE SIZE OF OUR CREATURES: one may make them bigger, and what is left of a power and of a toughness beside those that make them smaller (`Lowered`, own-text.ts). */
export interface Sizes { raised: boolean; power: number; toughness: number }
export const AS_PRINTED: Sizes = { raised: false, power: Infinity, toughness: Infinity };
/** A trigger or an ability that does nothing but put +1/+1 (or -1/-1) counters. */
export const onlyGrows = (d: ClauseDef): boolean => d.steps.length > 0 && d.steps.every((s) => s.op === "add-counter" && (s.counter === "+1/+1" || s.counter === "-1/-1"));
/** Each time the clause runs with its card still there, so what it does to one token it can do to the next: a trigger of more than the card itself ("this creature or another" is one), an ability that does not give the card up. */
const again = (d: ClauseDef): boolean => (d.kind === "triggered" ? !d.self || d.filter !== undefined : d.activation !== undefined && !d.activation.sacrificeSelf);
/** The token as the readers of cards ask it, made once a kind. */
const tokenRead = new Map<TokenKind, { dc: DeckCard; pair: readonly (readonly [TokenKind, DeckCard])[]; perm: NonNullable<ReturnType<typeof permOf>>; facts: ReturnType<typeof factsOf> }>();
const readToken = (kind: TokenKind): NonNullable<ReturnType<typeof tokenRead.get>> => { let r = tokenRead.get(kind); if (r === undefined) { const dc = tokenCardOf(kind); tokenRead.set(kind, (r = { dc, pair: [[kind, dc]], perm: permOf(dc)!, facts: factsOf(dc) })); } return r; };
/** HOW MANY TOKENS OF A KIND `of` HAS A USE FOR: 0 for none; as many as it gives up, for a cost or an effect that is there once; one for a condition ("if you control"); Infinity where each one more counts: a clause hears one enter, counts one as it is made (a count of creatures with a counter is no use of one: what puts the counter there is), or gives one up each time it is used, or a mana source counts one.
 *  A +1/+1 counter for it is none (2026-12-28: `onlyGrows`): the token gives nothing back, and nobody attacks here.
 *  CEILING: what such a counter feeds is not seen: a card that counts the greatest power, or the creatures with a counter, has more of either for the token; nor is the counter a card puts on itself as another creature enters, where its own mana is its power (Marwyn, the Nurturer). Which token goes first is asked of the board itself (`placeOf`), counters and all.
 *  `power`: what a permanent of ours leaves of the power of our creatures (`Sizes`).
 *  `unborn`: `of` is not on the battlefield yet, so it hears no token enter that is made now. */
export function usesOf(of: Users, unborn = false, low = Infinity): (kind: TokenKind) => TokenUse {
  const takes: { filter: SubjectFilter; n: number }[] = [];
  const cost = (x: ExtraCost | undefined, each = false): void => { if (x?.sacrifice !== undefined) takes.push({ filter: x.sacrifice.filter, n: each ? Infinity : x.sacrifice.n }); };
  for (const x of of.costs) cost(x);
  for (const d of of.run) {
    cost(d.activation?.extra, again(d));
    for (const s of d.steps) if (s.op === "sacrifice" && s.object !== undefined && s.object !== "self") takes.push({ filter: s.object, n: again(d) ? Infinity : s.amount !== undefined && "fixed" in s.amount ? s.amount.fixed : 1 });
  }
  const known = new Map<TokenKind, TokenUse>();
  const uses = (kind: TokenKind): TokenUse => {
    const { dc, pair, perm, facts } = readToken(kind);
    if ([...hearing(of.run.filter((d) => !onlyGrows(d)), pair).values()].some((sets) => sets.some((s, event) => s !== undefined && s.has(kind) && !unborn && COMING.has(event))) || of.rules.some((r) => contributes(r, perm, () => facts))) return { n: Infinity };
    let most = 0, power: number | undefined;
    for (const x of takes) if (x.n > most && objectSatisfies(x.filter, tokenFacts(kind))) most = x.n;
    for (const d of of.run) {
      if (d.asks?.if?.kind === "control" && d.asks.if.none !== true && (askedOf(d, pair, new Set<TokenKind>()).cond!.get(kind) ?? -Infinity) >= (d.asks.if.minPower ?? d.asks.if.minToughness ?? 0) && low >= (d.asks.if.minPower ?? -Infinity)) most = Math.max(most, 1);
      for (const s of d.steps) {
        const n = s.amount !== undefined && "count" in s.amount ? s.amount.count : undefined;
        if (n === undefined || !ofBoard(n)) continue;
        const by = countsBy(n), sized = by === "power" || (typeof n !== "string" && n.stats !== undefined), worth = Math.min(worthOf(n, dc) ?? 0, sized ? low : Infinity);
        if (typeof n === "string") { if (worth > 0 && by === "power") power = Math.max(power ?? 0, worth); else if (worth > 0) most = Math.max(most, 1); } else if (n.counter === undefined && worth >= (n.stats?.[0]?.value ?? 1)) return { n: Infinity };
      }
    }
    return power === undefined ? { n: most } : { n: most, power };
  };
  return (kind) => { let u = known.get(kind); if (u === undefined) known.set(kind, (u = uses(kind))); return u; };
}
/** HAS THE CARD WITH THESE USES ONE FOR ONE MORE TOKEN OF THE KIND, beside those that are `out` (`power`: as they are, counters and all)? One that takes so many has none while as many it could take are out; one that looks at a greatest power has none while one out has as much. */
export function moreUsed(uses: (kind: TokenKind) => TokenUse, kind: TokenKind, out: readonly { kind: TokenKind; n: number; power: number }[]): boolean {
  const u = uses(kind);
  return (u.n > 0 && out.reduce((n, r) => n + (uses(r.kind).n > 0 ? r.n : 0), 0) < u.n) || (u.power !== undefined && !out.some((r) => uses(r.kind).power !== undefined && r.power >= u.power!));
}
/** HAS THE DECK A USE FOR ONE TOKEN OF THE KIND (`usesOf`)? A Treasure is a use of its own. `cards`: the deck as it was read; `costs`: what its spells cost beside mana, as planned (`ClausePlan.cost`); `run`: its clauses that run. The caller leaves out the costs and clauses of a card the engine never casts; the cost of one that waits for good is left out here. */
export function tokenUses(cards: readonly DeckCard[], costs: readonly (SpellCost | undefined)[], run: readonly ClauseDef[]): (kind: TokenKind) => boolean {
  const uses = usesOf({ costs: costs.map((c) => (c?.waits === undefined ? c?.extra : undefined)), run, rules: cards.flatMap((dc) => readScaling(dc, cards).def?.rule ?? []) });
  return (kind) => MANA_KINDS.has(kind) || used(uses(kind));
}
