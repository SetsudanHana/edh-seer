/** THE EXTRA COSTS THE ENGINE PAYS (#1993; owner rulings 2026-12-21, 2026-12-22, 2026-12-23): what a spell's additional cost (`Unit.additional`, CR 118.8), or an activation's cost beside its mana, its {T} and its own permanent (`activationExtra`), asks for, as the pilot pays it, and why a card whose cost cannot be paid stays in the hand.
 *  THE RULE: a spell is cast only with its whole cost paid (CR 601.2h: partial payments are not allowed), so a mandatory additional cost that is not read, or that the engine has no payment for yet, keeps the card in the hand, a permanent too. Pure and browser-safe. */
import { segment } from "@edh-seer/tagger/segment";
import type { SubjectFilter } from "@edh-seer/tagger";
import { HEADER_READ } from "@edh-seer/tagger/census-shared";
import type { Payment, Unit } from "@edh-seer/tagger/schema";
import type { DeckCard } from "../../types.js";
import { landOnly } from "./clause-exec.js";
import { filterGaps } from "./object.js";
import { counterCostOf, unpaidUnit } from "./unit-gaps.js";

export interface ExtraCost {
  /** `land`: only a land card pays it (Magmatic Insight). */
  discard?: { n: number; land?: true };
  sacrifice?: { n: number; filter: SubjectFilter };
  /** Life, or as much as there are colours in the commanders' colour identity (War Room). */
  life?: number | "commander-colors";
}
/** The mandatory additional cost of the card's front face. */
export interface SpellCost {
  /** The clause that prints it. */
  clause: number;
  /** What it asks for, when it is read. */
  extra?: ExtraCost;
  /** Why the card is never cast: the cost is not read, or a part of it has no payment yet. */
  waits?: string;
}

const COUNT = /^\d+$/;
/** The payment as the pilot pays it, or undefined when it asks for something no field holds (an X, a class of discard other than a land, a part of another kind). */
export function extraCostOf(p: Payment): ExtraCost | undefined {
  const { sacrifice, discard, life, ...rest } = p, out: ExtraCost = {};
  if (Object.keys(rest).length > 0 || (sacrifice?.length ?? 0) > 1 || (discard?.length ?? 0) > 1) return undefined;
  if (life !== undefined) { if (!COUNT.test(life)) return undefined; out.life = Number(life); }
  const s = sacrifice?.[0], d = discard?.[0];
  if (s !== undefined) { if (!COUNT.test(s.amount) || s.subject.self === true) return undefined; out.sacrifice = { n: Number(s.amount), filter: s.subject as SubjectFilter }; }
  if (d !== undefined) {
    const { control: _c, token: _t, type, ...more } = d.subject as SubjectFilter;
    if (!COUNT.test(d.amount) || Object.keys(more).length > 0 || (type !== undefined && type !== "land")) return undefined;
    out.discard = { n: Number(d.amount), ...(type === undefined ? {} : { land: true as const }) };
  }
  return Object.keys(out).length === 0 ? undefined : out;
}
/** Does the cost ask for a land? */
export const landCost = (c: ExtraCost): boolean => c.sacrifice !== undefined && landOnly(c.sacrifice.filter);
/** Why the pilot cannot give up what an ability's sacrifice cost asks for: a land (it gives up no mana source; the one exception is a spell's, below), or a class the engine cannot test. */
const unpaidSacrifice = (c: ExtraCost): string | undefined => (c.sacrifice === undefined ? undefined : landOnly(c.sacrifice.filter) ? "action: pay sacrifice (a land)" : filterGaps(c.sacrifice.filter)[0]);
/** The first part of a spell's read cost the engine has no payment for, as the not-run list says it. A LAND is paid by a spell that brings at least as many back (owner ruling 2026-12-23, item 1), which the plan asks of its clauses (`withCost`). CEILING: a discard and a sacrifice are paid; a spell's life payment (no deck card asks for one) keeps the card in the hand. */
export const unpayable = (c: ExtraCost): string | undefined => (landCost(c) ? undefined : unpaidSacrifice(c)) ?? (c.life !== undefined ? "action: pay life" : undefined);

/** WHAT AN ACTIVATED ABILITY COSTS BESIDE MANA, {T}, ITS OWN PERMANENT AND THE COUNTERS ON THAT (`counterCostOf`; CR 602.1a), when the engine pays all of it: undefined when there is no such part, or when one of them has no payment, and then `activationReasons` names the parts and the ability is refused whole. A string is the reason of a sacrifice the pilot cannot make (`unpaidSacrifice`). */
export function activationExtra(u: Unit): ExtraCost | string | undefined {
  if (u.kind !== "activated" || u.mana === true || u.cost === undefined) return undefined;
  const { mana: _m, tap: _t, sacrifice, lifeCount, ...more } = u.cost, { removeCounter: _r, loyalty: _l, ...bare } = more, rest = counterCostOf(u.cost) === undefined ? more : bare, others = (sacrifice ?? []).filter((o) => o.subject.self !== true);
  const asked: Payment = { ...rest, ...(others.length > 0 ? { sacrifice: others } : {}) };
  if (lifeCount !== undefined) return Object.keys(asked).length === 0 ? { life: lifeCount } : undefined;
  const x = extraCostOf(asked);
  return x === undefined ? undefined : unpaidSacrifice(x) ?? x;
}

const MANDATORY = /^as an additional cost to cast this spell, (?!you may\b)/i;
/** The mandatory additional cost the card's front face prints, or undefined when it prints none. An optional one ("you may ...") is never paid, which the rules allow (CR 118.8b), so it holds nothing back.
 *  CEILING: read by its printed opening words, so the costs a keyword or a mode adds (kicker, escalate, spree's "+ {1}") are not seen here: such a card is cast as before. Another face's cost is not asked: the engine casts the front. */
export function spellCostOf(dc: DeckCard): SpellCost | undefined {
  const units = (dc.tags?.units ?? []) as readonly Unit[];
  if (!/\badditional cost\b/i.test(dc.card.oracleText ?? "")) return undefined;
  let out: SpellCost | undefined;
  for (const g of segment(dc.card.oracleText ?? "", [...(dc.card.keywords ?? [])], dc.card.typeLine ?? "")) {
    if (g.kind !== "ability" || !MANDATORY.test(g.text)) continue;
    const u = units.find((x) => x.clause === g.id);
    // A card with no card form at all (no tags row) has a cost nobody read.
    if (u === undefined ? units.length > 0 : (u.face ?? 0) !== 0) continue;
    const extra = out !== undefined || u?.additional === undefined ? undefined : extraCostOf(u.additional);
    const waits = extra === undefined ? UNREAD_COST : unpayable(extra);
    out = { clause: g.id, ...(extra === undefined ? {} : { extra }), ...(waits === undefined ? {} : { waits }) };
  }
  return out;
}
export const UNREAD_COST = "later: additional-cost";

/** A trigger header that is read but not trusted (`more-triggers.ts` takes the reason away where it is) is an unread one, by the name it always had. */
const plainHeader = (u: Unit): Unit => (u.read.unread.includes(HEADER_READ) ? { ...u, read: { ...u.read, unread: u.read.unread.map((r) => (r === HEADER_READ ? "cond: trigger" : r)) } } : u);
/** The card's units as the engine reads them: only the front face's own read cost is kept as a cost, any other additional cost is an unread clause (`unpaidUnit`). */
export function engineUnits(dc: DeckCard): readonly Unit[] {
  const units = ((dc.tags?.units ?? []) as readonly Unit[]).map(plainHeader);
  const keep = spellCostOf(dc);
  return units.map((u) => (keep?.extra !== undefined && u.clause === keep.clause ? u : unpaidUnit(u)));
}
