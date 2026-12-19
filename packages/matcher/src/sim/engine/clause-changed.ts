/** THE CARDS THE CLAUSE FLIP CHANGES (E5b T5, #1993; spec section 5 "G-move": a game's record may change only if its trace holds an event of the unit's kind). Pure; the instrument (`sim-engine-move.ts --mode clauses`) reads it once per deck through `LegacyOptions.clauseChanged`, which hands it the SAME plan (`planCard`), the SAME marks (`markDeck`, before and after the T4 mark drop) and the SAME slot records (`slotFxOf`) the engine runs on,
 *  so the instrument re-implements none of the marking.
 *
 *  A card is CHANGED when its flag-off behaviour differs from flag-on's with no clause firing needed to show it. Decided per deck, before the run, from the plans alone. Any of:
 *   - "lost": a flag-off extractor acts on it (`drawOf`, `landToHandOf`, `tutorFilter`, the fetch branch of a land-fetch accelerant, a nonland's `searchNames`) and the flag-on plan does not run it whole (`ClausePlan.run` is empty): flag on it does nothing of the kind;
 *   - "class": its cast class differs (a draw, a tutor, or neither: `SlotFx.draw`, `.tutor`, `.plain`);
 *   - "mark": its accelerant mark differs (the T4 mark drop of a land-fetch accelerant the plan does not run);
 *   - "gained": flag on runs a clause of it that flag off did not handle (the flag-off report lists it as unhandled and the plan runs it).
 *  A card the flag-off report handles and the plan runs whole is not changed by this: the games it moves hold the clause's firing (`clauseTrace`). */
import type { DeckCard } from "../../types.js";
import type { CardDef } from "./compile.js";
import type { SlotFx } from "./policy.js";
import type { ClausePlan } from "./clause-plan.js";
import type { UnhandledRow } from "./unhandled.js";

export type ChangeReason = "lost" | "class" | "mark" | "gained";
export interface ChangedCard {
  name: string;
  reasons: ChangeReason[];
  /** The clause ids the flag-on plan runs that the flag-off report did not handle ("gained" only). */
  gained: number[];
  commander: boolean;
}
export interface ChangedIn<S> {
  slot: S;
  dc: DeckCard;
  commander: boolean;
  isLand: boolean;
  /** The def compiled with the flag off (the extractors on). */
  offDef: CardDef<S>;
  /** The flag-off slot record (its marks as `markDeck` made them) and the flag-on one (after the plan's mark drop and draw / tutor markers). */
  offFx: SlotFx<S>;
  onFx: SlotFx<S>;
  /** `planCard` of the card, as the engine took it. */
  plan: ClausePlan | undefined;
}

/** Do today's extractors act on this card (flag off)? */
export function extractorsAct<S>(offDef: CardDef<S>, offFx: SlotFx<S>, isLand: boolean): boolean {
  return offFx.draw !== undefined || offFx.tutor !== undefined || offDef.onResolve.some((e) => e.kind === "search-hand") || (offFx.accel !== null && offFx.accel.kind === "land-fetch") || (!isLand && offDef.searchNames !== undefined);
}

/** The changed cards of a deck, one per card name (the copies of a name are one card; reasons merged). `offUnhandled`: the flag-off report's rows (`joinUnhandled(.., false).unhandled`). Order: first seen. */
export function changedCards<S>(items: readonly ChangedIn<S>[], offUnhandled: readonly UnhandledRow[]): ChangedCard[] {
  const offOpen = new Set(offUnhandled.filter((u) => u.clause >= 0).map((u) => `${u.card}\u0000${u.clause}`));
  const out = new Map<string, ChangedCard>();
  for (const it of items) {
    const name = it.dc.card.name;
    const reasons: ChangeReason[] = [];
    const ran = it.plan?.run.length ?? 0;
    // O1: a card whose old fetch branch the engine keeps (`ClausePlan.legacyFetch`) does what flag off does, so it is not lost.
    if (ran === 0 && it.plan?.legacyFetch !== true && extractorsAct(it.offDef, it.offFx, it.isLand)) reasons.push("lost");
    if ((it.offFx.draw !== undefined) !== (it.onFx.draw !== undefined) || (it.offFx.tutor !== undefined) !== (it.onFx.tutor !== undefined) || it.offFx.plain !== it.onFx.plain) reasons.push("class");
    if ((it.offFx.accel?.kind ?? null) !== (it.onFx.accel?.kind ?? null)) reasons.push("mark");
    const gained = it.plan === undefined ? [] : [...it.plan.ran].filter((c) => offOpen.has(`${name}\u0000${c}`)).sort((a, b) => a - b);
    if (gained.length > 0) reasons.push("gained");
    if (reasons.length === 0) continue;
    const e = out.get(name);
    if (e === undefined) out.set(name, { name, reasons, gained, commander: it.commander });
    else { for (const r of reasons) if (!e.reasons.includes(r)) e.reasons.push(r); for (const c of gained) if (!e.gained.includes(c)) e.gained.push(c); }
  }
  return [...out.values()];
}
