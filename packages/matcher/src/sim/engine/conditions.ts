/** THE CONDITIONS "IF ..." AND "ACTIVATE ONLY IF ..." (#1993; derive `condition.ts`, `HeaderIf`): which of them a run answers, what a deck must keep for them, and the same questions worked out again from the printed cards (`byThePrint`), for the tests.
 *  ONE QUESTION FOR BOTH: `condHolds` (legacy.ts) is asked of a trigger as it triggers and as it resolves (CR 603.4), and of an ability before it is used (CR 602.5). What the turn has seen (`NOTES`) is kept only in a deck that asks for it.
 *  Pure and browser-safe. */
import { CREATURE_SUBTYPES } from "@edh-seer/tagger/subtypes";
import type { HeaderIf, UnitLimits } from "@edh-seer/tagger/schema";
import type { DeckCard } from "../../types.js";

/** WE START WITH 40 LIFE (CR 903.7). */
export const START_LIFE = 40;
/** The condition of an activated ability that is no count of our board: derive's own field, or the one of its two gates that this file answers (lands with one name). */
export const limitOn = (l: UnitLimits | undefined): HeaderIf | undefined => l?.on ?? (l?.if?.kind === "same-name" ? { kind: "same-name", need: l.if.need, text: l.if.text } : undefined);
/** What the game must write down as it happens, as bits: 0 in every deck that asks nothing of the kind. */
export const NOTES = { entered: 1, died: 2, counter: 4, blessing: 8 } as const;
export const notesOf = (on: HeaderIf): number => (on.kind === "blessing" ? NOTES.blessing : on.kind === "happened" && (on.what === "entered" || on.what === "died" || on.what === "counter") ? NOTES[on.what] : 0);
/** Does it ask our permanents, so that one which may be gone by its own text has to be known (`leavers`)? */
export const asksBoard = (on: HeaderIf): boolean => on.kind === "control" || on.kind === "commander";
/** A card that gives us the city's blessing while it is a permanent of ours (CR 702.131b). */
export const ascends = (dc: DeckCard): boolean => (dc.card.keywords ?? []).some((k) => k.toLowerCase() === "ascend") && !/\b(?:Instant|Sorcery)\b/.test((dc.card.typeLine ?? "").split("//")[0]!);
/** CR 702.131b. */
export const BLESSED_AT = 10;

type Printed = DeckCard["card"];
/** What `byThePrint` is told of the game: printed cards and plain numbers. */
export interface Seen {
  /** Each permanent of ours, a token once for each, with its counters; `own`: the one whose ability asks. */
  out: readonly { card: Printed; counters: Readonly<Record<string, number>> | undefined; own: boolean; fresh: boolean; token: boolean }[];
  /** The names of our commanders, and whether we ever had ten permanents with one that prints ascend among them, looked at as each event is sent out (`countCheck`). */
  commanders: ReadonlySet<string>; ten: boolean;
  yard: readonly Printed[]; hand: number; life: number;
  /** The life we had as the turn began, and all we have lost since. */
  from: number; lost: number;
  /** The card the clause has shown or taken back, for what it is. */
  shown?: Printed | undefined;
  /** The creature that entered, for a name. */
  about: string | undefined;
}
const wordsOf = (c: Printed, out = false): string[] => {
  const [front, back] = (c.typeLine ?? "").split("//") as [string, string?];
  // A split card is its halves combined (CR 709.4).
  if (c.layout === "split") return `${front} ${back ?? ""}`.toLowerCase().split(/[\s—]+/);
  // A modal card with a land on its back is played as that land (CR 712.9), and is its front face in every other zone.
  return (out && c.layout === "modal_dfc" && back !== undefined && /\bLand\b/.test(back) ? back : front).toLowerCase().split(/[\s—]+/);
};
/** Ten permanents, one of them with ascend printed (CR 702.131b), for `Seen.ten`. */
export const tenWithAscend = (out: readonly Printed[]): boolean => out.length >= 10 && out.some((c) => (c.keywords ?? []).includes("Ascend"));
/** THE CONDITION FROM THE PRINT: the number of things it counts, by the type lines and the zones alone, and whether the engine's answer must be the same one (`exact`), or may only be the more careful: false here means false there (`most`), or true here true there (`least`). Undefined: nothing in the zones says it.
 *  WHAT IT CHECKS. Both ways: the counters on the permanent, the card shown, names, one name, the hand, our life, life gained, the graveyard, the city's blessing, a creature's name. One way: what we control, its power and toughness with the +1/+1 and -1/-1 counters, and our commander (an answer "true" must be true here; for "none" too); a creature that entered and a token that was made this turn (only while it is still out, and then "false" is wrong). NOT CHECKED AT ALL: the spells cast, "is untapped", and a creature that died, a counter put or a card that left the graveyard this turn; the tests ask those of the trace. */
export function byThePrint(on: HeaderIf, w: Seen): { holds: boolean; how: "exact" | "most" | "least" } | undefined {
  const is = (c: Printed, nouns: readonly string[], out = false): boolean => { const l = wordsOf(c, out), all = (c.keywords ?? []).some((k) => k.toLowerCase() === "changeling"); return nouns.some((n) => l.includes(n) || n === "permanent" || (all && CREATURES.has(n))); };
  const lands = (): string[] => w.out.filter((p) => is(p.card, ["land"], true)).map((p) => p.card.name);
  switch (on.kind) {
    case "control": {
      const net = (cs: Readonly<Record<string, number>> | undefined): number => (cs?.["+1/+1"] ?? 0) - (cs?.["-1/-1"] ?? 0);
      const n = w.out.filter((p) => is(p.card, on.nouns, true) && !(on.other === true && p.own) && (on.counter === undefined || (on.counter === "+1/+1" ? net(p.counters) : p.counters?.[on.counter] ?? 0) > 0) && (on.keyword === undefined || (p.card.keywords ?? []).some((k) => k.toLowerCase() === on.keyword))
        && (on.minPower === undefined || Number(p.card.power) + net(p.counters) >= on.minPower) && (on.minToughness === undefined || Number(p.card.toughness) + net(p.counters) >= on.minToughness)).length;
      // A changeling card, or one that is a creature only at times, is asked with care: for "none" it is there, for "one or more" it may not be.
      return { holds: on.none === true ? n === 0 : n >= on.need, how: "most" };
    }
    // One that may leave by its own text is not counted on there.
    case "commander": return { holds: w.out.some((p) => w.commanders.has(p.card.name)), how: "most" };
    case "same-name": { const l = lands(); return { holds: l.some((x) => l.filter((y) => y === x).length >= on.need), how: "exact" }; }
    case "names": return { holds: new Set(lands()).size >= on.need, how: "exact" };
    case "hand": return { holds: (on.need === undefined || w.hand >= on.need) && (on.most === undefined || w.hand <= on.most), how: "exact" };
    case "life": return { holds: w.life >= START_LIFE + on.over, how: "exact" };
    case "gained": return { holds: w.life - w.from + w.lost >= on.need, how: "exact" };
    case "yard": {
      if (on.kinds !== true) return { holds: w.yard.filter((c) => on.types === undefined || is(c, on.types)).length >= on.need, how: "exact" };
      const types = new Set(w.yard.flatMap((c) => wordsOf(c).filter((x) => CARD_TYPES.has(x))));
      return { holds: types.size >= on.need, how: "exact" };
    }
    case "blessing": return { holds: w.ten, how: "exact" };
    case "happened":
      if (on.what === "token") return w.out.some((p) => p.fresh && p.token) ? { holds: true, how: "least" } : undefined;
      return on.what === "entered" && w.out.some((p) => p.fresh && !/\bcreature unless|n.t a creature\b/i.test(p.card.oracleText ?? "") && is(p.card, on.nouns ?? [], true) && !(on.other === true && p.own)) ? { holds: true, how: "least" } : undefined;
    case "counters": return { holds: w.out.some((p) => p.own && (p.counters?.[on.counter] ?? 0) >= on.need), how: "exact" };
    case "shown": {
      const c = w.shown, words = (x: string | string[] | undefined): string[] => (x === undefined ? [] : [x].flat());
      // The type a card chose is the run's alone.
      if (on.of.some((f) => f.chosenType === true)) return undefined;
      return { holds: c !== undefined && on.of.some((f) => (f.type === undefined || is(c, words(f.type))) && words(f.allTypes).every((t) => is(c, [t])) && (f.subtype === undefined || is(c, words(f.subtype))) && !words(f.notType).some((t) => is(c, [t]))), how: "exact" };
    }
    case "unique": return { holds: w.about === undefined || (w.out.filter((p) => p.card.name === w.about && is(p.card, ["creature"], true)).length <= 1 && !w.yard.some((c) => c.name === w.about && is(c, ["creature"]))), how: "exact" };
    default: return undefined;
  }
}
/** CR 205.2a, of the cards a deck of ours can hold. */
export const CARD_TYPES: ReadonlySet<string> = new Set(["artifact", "battle", "creature", "enchantment", "instant", "kindred", "land", "planeswalker", "sorcery"]);
const CREATURES: ReadonlySet<string> = new Set(CREATURE_SUBTYPES);
