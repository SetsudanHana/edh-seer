/** HAS A DECK A USE OF THE TOKENS IT MAKES (#1993)? For the instruments, and for the one choice the engine makes by it: whether the life for a creature token is paid (`ClauseDef.creature`), asked of the deck before the first game and of each card at hand as the clause resolves. For the rest the engine asks each clause its own question as it plays. Pure. */
import type { SubjectFilter } from "@edh-seer/tagger";
import { permOf } from "../../gate.js";
import type { DeckCard } from "../../types.js";
import { compileClausesDetailed, type ClauseDef } from "./clauses.js";
import { ofBoard } from "./counts.js";
import { EV_CREATE_TOKEN, EV_DIES, EV_ENTERS, EV_LEAVES, EV_SACRIFICE } from "./events.js";
import type { ExtraCost } from "./extra-cost.js";
import { askedOf, hearing, worthOf } from "./more-triggers.js";
import { objectSatisfies } from "./object.js";
import { contributes, factsOf, readScaling } from "./scaling.js";
import { MANA_KINDS, tokenCardOf, tokenFacts, type TokenKind } from "./tokens.js";

/** What is asked: the additional costs of the spells, the clauses, and the counts of the mana sources. */
export interface Users { costs: readonly (ExtraCost | undefined)[]; run: readonly ClauseDef[]; rules: readonly Parameters<typeof contributes>[0][] }
/** THE EVENTS A CREATURE TOKEN BRINGS ABOUT, as it comes and as it goes. Of the others (`EVENT_OF_VERB`, events.ts): a token is never cast, discarded, drawn or played as a land; none but a mana token is tapped; a step, life, a shuffle, a scry or a surveil is about no permanent; and a counter is put on one by a clause that is itself the use. */
const COMING: ReadonlySet<number> = new Set([EV_ENTERS, EV_CREATE_TOKEN]), GOING: ReadonlySet<number> = new Set([EV_DIES, EV_LEAVES, EV_SACRIFICE]);
/** Each time the clause runs with its card still there, so what it does to one token it can do to the next: a trigger of more than the card itself ("this creature or another" is one), an ability that does not give the card up. */
const again = (d: ClauseDef): boolean => (d.kind === "triggered" ? !d.self || d.filter !== undefined : d.activation !== undefined && !d.activation.sacrificeSelf);
/** HOW MANY TOKENS OF A KIND `of` HAS A USE FOR: 0 for none; as many as it gives up, for a cost or an effect that is there once; one for a condition ("if you control") and for a greatest power, which a second like it does not move; Infinity where each one more counts: a clause hears one enter or go, counts one as it is made (a count of creatures with a counter is no use of one: what puts the counter there is), puts a counter on each, or gives one up each time it is used, or a mana source counts one.
 *  `unborn`: `of` is not on the battlefield yet, so it hears no token enter that is made now. */
export function usesOf(of: Users, unborn = false): (kind: TokenKind) => number {
  const takes: { filter: SubjectFilter; n: number }[] = [];
  const cost = (x: ExtraCost | undefined, each = false): void => { if (x?.sacrifice !== undefined) takes.push({ filter: x.sacrifice.filter, n: each ? Infinity : x.sacrifice.n }); };
  for (const x of of.costs) cost(x);
  for (const d of of.run) {
    cost(d.activation?.extra, again(d));
    for (const s of d.steps) if ((s.op === "sacrifice" || s.op === "add-counter") && s.object !== undefined && s.object !== "self") takes.push({ filter: s.object, n: s.op === "add-counter" || again(d) ? Infinity : s.amount !== undefined && "fixed" in s.amount ? s.amount.fixed : 1 });
  }
  const known = new Map<TokenKind, number>();
  const uses = (kind: TokenKind): number => {
    const dc = tokenCardOf(kind), pair = [[kind, dc]] as const, perm = permOf(dc)!, facts = factsOf(dc);
    if ([...hearing(of.run, pair).values()].some((sets) => sets.some((s, event) => s !== undefined && s.has(kind) && (GOING.has(event) || (!unborn && COMING.has(event))))) || of.rules.some((r) => contributes(r, perm, () => facts))) return Infinity;
    let most = 0;
    for (const x of takes) if (x.n > most && objectSatisfies(x.filter, tokenFacts(kind))) most = x.n;
    for (const d of of.run) {
      if (d.asks?.if?.kind === "control" && (askedOf(d, pair, new Set<TokenKind>()).cond!.get(kind) ?? -Infinity) >= (d.asks.if.minPower ?? 0)) most = Math.max(most, 1);
      for (const s of d.steps) {
        const n = s.amount !== undefined && "count" in s.amount ? s.amount.count : undefined;
        if (n === undefined || !ofBoard(n)) continue;
        if (typeof n === "string") { if ((worthOf(n, dc) ?? 0) > 0) most = Math.max(most, 1); } else if (n.counter === undefined && (worthOf(n, dc) ?? 0) >= (n.stats?.[0]?.value ?? 1)) return Infinity;
      }
    }
    return most;
  };
  return (kind) => { let u = known.get(kind); if (u === undefined) known.set(kind, (u = uses(kind))); return u; };
}
/** `cards`: the deck as it was read; `run`: its clauses that run. Has any card of it a use for one token of the kind (`usesOf`)? A Treasure is a use of its own. */
export function tokenUses(cards: readonly DeckCard[], run: readonly ClauseDef[]): (kind: TokenKind) => boolean {
  const uses = usesOf({ costs: cards.map((dc) => (dc.tags?.units === undefined ? undefined : compileClausesDetailed(dc).cost?.extra)), run, rules: cards.flatMap((dc) => readScaling(dc, cards).def?.rule ?? []) });
  return (kind) => MANA_KINDS.has(kind) || uses(kind) > 0;
}
