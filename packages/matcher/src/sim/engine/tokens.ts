/** ARTIFACT TOKENS (#1993; the option `tokens`, off by default): the predefined tokens of CR 111.10 the engine makes, how a card's `create` steps are read for them, and what each is to the rest of the engine.
 *  ONE KIND, MADE ONCE A RUN; THE GAME HOLDS ROWS (`Game.tokens`): one row for each `create` that resolved, so thirteen tokens are one row. They stand BESIDE the battlefield list, never in it: the engine walks that list for cards of the deck in many places.
 *  A token is in no other zone: one that leaves sends its sacrifice, leave and die events and is gone (CR 111.7, 704.5d), so it is in no graveyard and no count of cards.
 *  THE READING IS A MARK ON THE CARD (`withTokens`): the step carries the kind it makes, and everything that reads a clause (the plan, the deaths, the not-run list) follows the mark. With the option off nobody makes it, and `create` is held back as it always was.
 *  WHAT THE CARDS MAKE (Mongo at DERIVE 647, every clause that runs): Treasure, Clue, Food, Blood, and Map in no deck of the 277; no clause that runs makes Gold or a Powerstone, which stand here because the same words would. A token an opponent makes is on no board of ours and is not modelled: no clause that makes one runs, and the not-run list names it (Generous Plunderer: "target opponent creates a tapped Treasure token", for which the whole card is not run).
 *  Only what the words say whole is marked: one of the kinds below, for us, untapped, with no text of its own, a printed number or a count of `counts.ts`. A `create` of X is refused by `unrunnable` (no ruling on when to cast one).
 *  CEILING: a token is not counted by what counts permanents for mana (a scaling tap, `scaling.ts`; "activate only if you control three artifacts", `BoardGate`), so such a source makes too little beside tokens, never too much.
 *  Pure and browser-safe. */
import type { SubjectFilter } from "@edh-seer/tagger";
import type { Step, Unit } from "@edh-seer/tagger/schema";
import type { DeckCard } from "../../types.js";
import type { ClauseDef } from "./clauses.js";
import { compileClauses } from "./clauses.js";
import { unrunnable } from "./clause-exec.js";
import { factsOfCard } from "./dispatch.js";
import { TOKENS_ONLY } from "./half-card.js";
import { objectSatisfies, type ObjectFacts } from "./object.js";
import { perCard } from "./per-card.js";

/** The kinds: each a colourless artifact with one subtype (CR 111.10a-c, f-h, s). Treasure and Gold are sacrificed for one mana of any colour (`MANA_KINDS`; when, is `withTreasure` in legacy.ts); what the others do is not played yet, nor is a Powerstone's mana, which no nonartifact spell may use. */
export const TOKEN_KINDS = ["treasure", "gold", "clue", "food", "blood", "map", "powerstone"] as const;
export type TokenKind = (typeof TOKEN_KINDS)[number];
export const MANA_KINDS: ReadonlySet<TokenKind> = new Set<TokenKind>(["treasure", "gold"]);
/** `n` tokens one effect made. Each token of a game has a number of its own, `first` to `first + n - 1`; the last goes first. */
export interface TokenRow { kind: TokenKind; n: number; first: number }
/** A step of a card read for tokens: the kind it makes. */
export type TokenStep = Step & { token?: TokenKind };

/** What each says (CR 111.10a-c, f-h, s), for the not-run list. */
export const TOKEN_TEXT: Readonly<Record<TokenKind, string>> = {
  treasure: "{T}, Sacrifice this token: Add one mana of any color.", gold: "Sacrifice this token: Add one mana of any color.",
  clue: "{2}, Sacrifice this token: Draw a card.", food: "{2}, {T}, Sacrifice this token: You gain 3 life.", blood: "{1}, {T}, Discard a card, Sacrifice this token: Draw a card.",
  map: "{1}, {T}, Sacrifice this token: Target creature you control explores. Activate only as a sorcery.", powerstone: "{T}: Add {C}. This mana can't be spent to cast a nonartifact spell.",
};
/** Why the ability of a made token is in that list. */
export const TOKEN_IDLE = "token: ability not played";

/** The token as a card the readers of cards can ask (CR 111.4: its name is its subtype and the word "Token"). It is in no zone of cards. */
export const tokenCardOf = (kind: TokenKind): DeckCard => {
  const name = kind[0]!.toUpperCase() + kind.slice(1);
  return { card: { name: `${name} Token`, typeLine: `Artifact — ${name}`, oracleText: "", keywords: [], colors: [], colorIdentity: [], manaValue: 0, manaCost: "", layout: "token" }, tags: null } as unknown as DeckCard;
};
const FACTS = new Map<TokenKind, ObjectFacts>(TOKEN_KINDS.map((k) => [k, factsOfCard(tokenCardOf(k))]));

const PLAIN_KEYS: ReadonlySet<string> = new Set(["control", "token", "subtype", "scope", "type"]);
/** The kind a `create` step makes, or undefined: more, or less, than the words of the table. */
function kindOf(dc: DeckCard, s: Step): TokenKind | undefined {
  if (s.op !== "create" || s.who !== undefined || s.state !== undefined || s.object !== undefined || s.target === true || s.amount === undefined) return undefined;
  const made = (s.abilities ?? []).flatMap((i) => (dc.tags!.abilities[i]?.emits ?? []).filter((e) => e.verb === "create-token").map((e) => e.subject));
  const kind = made[0]?.subtype as TokenKind | undefined;
  const plain = (f: SubjectFilter | undefined): boolean => f !== undefined && f.subtype === kind && f.token === true && f.control !== "opp" && (f.type === undefined || f.type === "artifact") && Object.keys(f).every((k) => PLAIN_KEYS.has(k));
  return kind !== undefined && (TOKEN_KINDS as readonly unknown[]).includes(kind) && made.every(plain) ? kind : undefined;
}
/** The card with the kind written on each `create` step that has one; itself where none does. */
const marked = perCard((dc): DeckCard => {
  const units = dc.tags?.units as readonly Unit[] | undefined;
  if (units === undefined) return dc;
  let any = false;
  const mark = (s: Step): Step => { const token = kindOf(dc, s); if (token === undefined) return s; any = true; return { ...s, token } as TokenStep; };
  const next = units.map((u): Unit => ({ ...u, steps: u.steps.map(mark), ...(u.modes === undefined ? {} : { modes: { ...u.modes, modes: u.modes.modes.map((m) => m.map(mark)) } }) }));
  return any ? { ...dc, tags: { ...dc.tags!, units: next } } : dc;
});
/** The kinds the clauses make. */
export const kindsMade = (defs: Iterable<ClauseDef>): Set<TokenKind> => { const out = new Set<TokenKind>(); for (const d of defs) for (const s of d.steps) if (s.token !== undefined) out.add(s.token); return out; };
/** The kinds a clause of the card could make, asked of each clause alone (its card may still be refused for another). */
const makes = perCard((dc): ReadonlySet<TokenKind> => (marked(dc) === dc ? new Set<TokenKind>() : kindsMade(compileClauses(marked(dc)).filter((d) => unrunnable(d) === undefined))));

/** The card with `TOKENS_ONLY` taken off each trigger that hears a token of `kinds`. Kept per card and kinds, for a plan is kept by the card it is made of. */
const heardMemo = new WeakMap<DeckCard, Map<string, DeckCard>>();
function hears(dc: DeckCard, kinds: readonly TokenKind[]): DeckCard {
  const units = dc.tags?.units as readonly Unit[] | undefined;
  if (units === undefined || !units.some((u) => u.read.unread.includes(TOKENS_ONLY))) return dc;
  let by = heardMemo.get(dc);
  if (by === undefined) heardMemo.set(dc, (by = new Map<string, DeckCard>()));
  const key = kinds.join(), kept = by.get(key);
  if (kept !== undefined) return kept;
  const heard = (u: Unit): boolean => dc.tags!.abilities.some((a) => a.clause === u.clause && a.kind === "triggered" && a.trigger !== undefined && kinds.some((k) => objectSatisfies(a.trigger!.subject, FACTS.get(k)!)));
  const next = units.map((u): Unit => {
    if (!u.read.unread.includes(TOKENS_ONLY) || !heard(u)) return u;
    const unread = u.read.unread.filter((r) => r !== TOKENS_ONLY);
    return { ...u, read: { ...u.read, complete: unread.length === 0, unread } };
  });
  const out = { ...dc, tags: { ...dc.tags!, units: next } };
  by.set(key, out);
  return out;
}
/** THE CARDS OF A DECK READ FOR TOKENS, the ones of `readCard`: their `create` steps marked, and a trigger that hears only tokens read as one that can fire where the deck makes a token it hears. A deck that makes none is what it was. */
export function withTokens(cards: readonly DeckCard[]): DeckCard[] {
  const made = new Set(cards.flatMap((dc) => [...makes(dc)])), kinds = TOKEN_KINDS.filter((k) => made.has(k));
  return kinds.length === 0 ? [...cards] : cards.map((dc) => hears(marked(dc), kinds));
}

/** Mana one source gives in `payableExactly`: `mana` units, each of any colour of `colors`; the first payment it may be tapped for (`Infinity`: none), and whether it may be held back. */
export interface ExactSource { mana: number; colors: number; pay: number; hold: boolean }
/** CAN `payments` BE MADE, in their order and from one pool, AND ONE OF `holds` BE KEPT (`[]`: nothing is), no source doing both? THE TESTS' OWN ANSWER, by matching pips to units with nothing of the engine's payment code: it says whether a Treasure less would have done, and whether one would cast a card. A source of several units is given to one side or the other in every way there is; past ten of them it does not say (undefined). */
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
