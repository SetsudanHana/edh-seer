/** HAS A DECK A USE OF THE TOKENS IT MAKES (#1993)? For the instruments, and for the one choice the engine makes by it before the first game: whether the life for a creature token is paid (`ClauseDef.creature`). As it plays, the engine asks each clause its own question. Pure. */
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

/** THE EVENTS A CREATURE TOKEN BRINGS ABOUT, as it comes and as it goes. Of the others (`EVENT_OF_VERB`, events.ts): a token is never cast, discarded, drawn or played as a land; none but a mana token is tapped; a step, life, a shuffle, a scry or a surveil is about no permanent; and a counter is put on one by a clause that is itself the use. */
const BROUGHT: ReadonlySet<number> = new Set([EV_ENTERS, EV_CREATE_TOKEN, EV_DIES, EV_LEAVES, EV_SACRIFICE]);
/** `cards`: the deck as it was read; `run`: its clauses that run. The answer, of one kind of token: does a clause hear one enter or go, ask whether we control one, count one as it is made (a count of creatures with a counter is no use of one: what puts the counter there is), put a counter on one or give one up, or does a mana source count one? A Treasure is a use of its own. */
export function tokenUses(cards: readonly DeckCard[], run: readonly ClauseDef[]): (kind: TokenKind) => boolean {
  const takes: SubjectFilter[] = [];
  const cost = (x: ExtraCost | undefined): void => { if (x?.sacrifice !== undefined) takes.push(x.sacrifice.filter); };
  for (const dc of cards) if (dc.tags?.units !== undefined) cost(compileClausesDetailed(dc).cost?.extra);
  for (const d of run) { cost(d.activation?.extra); for (const s of d.steps) if ((s.op === "sacrifice" || s.op === "add-counter") && s.object !== undefined && s.object !== "self") takes.push(s.object); }
  const rules = cards.flatMap((dc) => readScaling(dc, cards).def?.rule ?? []);
  const known = new Map<TokenKind, boolean>();
  const uses = (kind: TokenKind): boolean => {
    if (MANA_KINDS.has(kind)) return true;
    const dc = tokenCardOf(kind), pair = [[kind, dc]] as const, perm = permOf(dc)!, facts = factsOf(dc);
    return takes.some((f) => objectSatisfies(f, tokenFacts(kind)))
      || [...hearing(run, pair).values()].some((sets) => sets.some((s, event) => s !== undefined && s.has(kind) && BROUGHT.has(event)))
      || run.some((d) => (d.asks?.if?.kind === "control" && (askedOf(d, pair, new Set<TokenKind>()).cond!.get(kind) ?? -Infinity) >= (d.asks.if.minPower ?? 0)) || d.steps.some((s) => { const n = s.amount !== undefined && "count" in s.amount ? s.amount.count : undefined; return n !== undefined && ofBoard(n) && (typeof n === "string" || n.counter === undefined) && (worthOf(n, dc) ?? 0) >= (typeof n === "string" ? 1 : n.stats?.[0]?.value ?? 1); }))
      || rules.some((r) => contributes(r, perm, () => facts));
  };
  return (kind) => { let u = known.get(kind); if (u === undefined) known.set(kind, (u = uses(kind))); return u; };
}
