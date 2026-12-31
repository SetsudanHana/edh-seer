/** OUR HALF OF A CLAUSE IN WHICH OPPONENTS ACT TOO (#1993; owner ruling 2026-12-31): "You and target opponent each draw three cards" is three cards for us, played freely: no wheel, for no hand of ours is thrown away, so nothing that punishes a draw is asked for. The counts are ours alone (CR 121.2c: each player performs their own draws, the active player first).
 *  THE READING is of the PRINTED EFFECT, whole: a closed list of forms (`FORMS`), each of which says which words are ours and what the rest is, and the rest is always one of: the same done by an opponent, a gain or a loss of theirs, an offer they may take, a gain of ours that is left out. Words outside a form leave the clause unread, as it was.
 *  THE STEPS are the stored ones: our words say how many there are and what each is, and where they stand the stored steps must agree (`placed`). What the header asks, an unread token and an unread cost keep their reasons, so the rest of the engine still refuses those.
 *  CEILING: the form is matched here, in the engine, and the stored unit keeps its reasons; an opponent's offer ("each opponent may ... for each opponent who does, ...") is never taken, so what it would bring us is left out. Measured 2026-12-31 over the 277 decks: 27 cards start with such a clause, in 66 slots.
 *  Pure and browser-safe. */
import { segment } from "@edh-seer/tagger/segment";
import type { Step, Unit } from "@edh-seer/tagger/schema";
import type { DeckCard } from "../../types.js";
import { plainWords } from "./half-card.js";
import { perCard } from "./per-card.js";
import type { SharedUnit } from "./unit-gaps.js";

const NUMBERS: Readonly<Record<string, number | "x">> = { a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, x: "x" };
const N = "(?:an?|one|two|three|four|five|six|seven|x|\\d+)";
const REVEALS = "each player reveals the top card of their library";
/** Where our steps stand among the clause's: at the front, at the end, or alone of their kind. */
type Place = "first" | "last" | "only";
/** Each form: the whole effect, what is ours in the group `ours`, where, and what else would be a gain of ours and is left out (a row each of the not-run list, `SharedUnit.beside`). "~" is the card. */
const FORMS: readonly (readonly [RegExp, Place, (readonly string[])?])[] = ([
  // Both do the same.
  ["(?:choose an opponent\\. )?you and (?:target opponent|that player) each (?<ours>[^.]+)", "first"],
  [`each player (?<ours>creates ${N} [^.]+)`, "first"],
  // We do ours and an opponent does theirs.
  ["(?<ours>you draw [^.,]+) and (?:target|each) opponent (?:may )?(?:draws?|discards?|gains?|loses?|creates?|mills?) [^.,]+", "first"],
  [`target opponent (?:may )?draws? ${N} cards? and (?<ours>you draw [^.,]+)`, "last"],
  [`(?<ours>draw ${N} cards?), then each other player may draw a card`, "first"],
  ["(?<ours>you draw [^.]+)\\. each opponent (?:gets|loses|discards|mills) [^.,]+", "first"],
  [`(?:exile target player's graveyard|target player mills ${N} cards?)\\. (?<ours>draw ${N} cards?)`, "last"],
  [`(?<ours>(?:draw|create) ${N} [^.,]+)\\. (?:then )?if [^.,]*, ~ deals ${N} damage to each opponent(?:, where x is [^.]*)?`, "first"],
  // The player chosen is us, where all of it helps the one who does it.
  ["target player (?<ours>searches their library for a basic land card, puts it onto the battlefield tapped), then shuffles", "first"],
  // An offer that only helps us when it is taken, and is not taken.
  ["(?<ours>[^.]+)\\. (?:then )?each opponent may [^.]*\\. for each opponent who [^.]*(?:\\. then each player who searched a library this way shuffles)?", "first", ["an opponent's offer"]],
  // A land from the hand is ours to put or not, and here we do not.
  [`(?<ours>draw ${N} cards?)\\. each player may put a land card from their hand onto the battlefield, then each opponent who didn't draws a card`, "first", ["put"]],
  // Either they discard, or we may do something.
  [`(?<ours>draw ${N} cards?)\\. then (?:each|target) opponent faces a villainous choice — (?:that player discards|they discard) [^.,]*, or you may [^.]*`, "first", ["what an opponent lets us do"]],
  [`(?<ours>draw ${N} cards?), then you may exile a nonland card from your hand with [^.]*\\. then target opponent does the same\\. cards exiled this way that don't have suspend gain suspend`, "first", ["exile"]],
  // What the revealed cards bring (mana, life, tokens, damage) is left out; the draw is certain.
  [`${REVEALS}\\. for each nonland card revealed this way, add \\{g\\} and you gain 1 life\\. then each player (?<ours>draws a card)`, "only", ["add-mana", "gain-life"]],
  [`${REVEALS}\\. for each (?:nonland|land) card revealed this way, you create [^.]*(?:\\. then creatures you control get \\+1/\\+1 until end of turn for each nonland card revealed this way)?\\. then each player (?<ours>draws a card)`, "only", ["create"]],
  [`${REVEALS}, then (?<ours>draws a card)\\. ~ deals x damage to a random opponent, where x is [^.]*`, "only"],
] as readonly (readonly [string, Place, (readonly string[])?])[]).map(([re, at, left]) => [new RegExp(`^${re}\\.$`), at, left] as const);

interface Atom { op: Step["op"]; n?: number | "x" }
const ATOMS: readonly (readonly [RegExp, Step["op"]])[] = [
  [new RegExp(`^draws? (?<n>${N}) cards?$`), "draw"], [/^loses? (?<n>x|\d+) life$/, "lose-life"], [/^gains? (?<n>x|\d+) life$/, "gain-life"], [new RegExp(`^creates? (?<n>${N}) .*\\btokens?\\b.*$`), "create"],
  [/^search(?:es)? (?:your|their) library for (?<n>a) [a-z ]*\bland card$/, "search"], [/^puts? it onto the battlefield(?: tapped)?$/, "put"],
];
/** Our words as what each does, or undefined when one of them is something else. */
function atomsOf(ours: string): Atom[] | undefined {
  const out: Atom[] = [];
  for (const part of ours.replace(/^you /, "").split(/,? and (?:you )?(?=draws?\b|creates?\b|loses?\b|gains?\b|put\b)|, (?=puts it\b)/)) {
    const hit = ATOMS.flatMap(([re, op]) => { const m = re.exec(part); return m === null ? [] : [{ op, w: m.groups?.n }]; })[0];
    if (hit === undefined) return undefined;
    out.push(hit.w === undefined ? { op: hit.op } : { op: hit.op, n: NUMBERS[hit.w] ?? Number(hit.w) });
  }
  return out;
}
/** "Draw two cards" beside a count of something else in the same clause: the record holds no number for the draw, the words do. */
const counted = (s: Step, a: Atom): Step => { if (s.op !== "draw" || s.amount !== undefined || typeof a.n !== "number" || s.unread?.join() !== "counted amount") return s; const { unread: _u, ...rest } = s; return { ...rest, amount: { fixed: a.n } }; };
const agrees = (s: Step | undefined, a: Atom): boolean => s !== undefined && s.op === a.op && s.may !== true && (a.n === undefined || (s.amount !== undefined && (a.n === "x" ? "x" in s.amount : "fixed" in s.amount && s.amount.fixed === a.n)));
/** The stored steps that are ours, or undefined where the clause's steps are not the ones its words say. */
function placed(stored: readonly Step[], atoms: readonly Atom[], at: Place): Step[] | undefined {
  const steps = at === "first" ? stored.map((s, i) => (atoms[i] === undefined ? s : counted(s, atoms[i]!))) : stored;
  const fits = (i: number): boolean => i >= 0 && atoms.every((a, k) => agrees(steps[i + k], a));
  const starts = at === "first" ? [0] : at === "last" ? [steps.length - atoms.length] : steps.map((_, i) => i).filter(fits);
  if (starts.length !== 1 || !fits(starts[0]!)) return undefined;
  const own = steps.slice(starts[0]!, starts[0]! + atoms.length), end = steps.at(-1);
  // A search ends in a shuffle, printed once for everybody who searched.
  return own.some((s) => s.op === "search") ? (end?.op === "shuffle" ? [...own, end] : undefined) : own;
}
/** The effect of a clause in plain words: no ability word, no trigger header. */
export function effectWords(name: string, text: string, triggered: boolean): string {
  const t = plainWords(name, text).replace(/’/g, "'").replace(/^[^—.:]{1,30} — /, "").replace(/\bthis (?:creature|artifact|enchantment|aura|land|permanent|equipment|vehicle|spacecraft)\b(?!')/g, "~");
  return triggered ? t.slice(t.indexOf(",") + 1).trim() : t;
}
/** The reasons that speak of the effect's words, all of which a form has read. Any other (a header, a token's own text, how it enters, a limit) stands. */
const READ_HERE: ReadonlySet<string> = new Set(["who: another player performs", "bundle: duplicate step", "order: unverified", "link: may", "link: for-each", "link: if-did", "cond: if", "self: unplaced", "later: choice", "later: counted amount", "later: duration", "filter: no object", "filter: player", "filter: target unread", "zone: graveyard", "zone: hand", "op: reveal", "op: modify-pt", "op: grant-ability", "op: face-a-villainous-choice", "op: cast", "later: random", "later: alternative-cost"]);
/** Our half of the unit's clause: the unit with our steps alone; undefined where its words are no form. */
export function ourHalf(card: DeckCard["card"], u: Unit, text: string): Unit | undefined {
  if (u.read.complete || u.counted !== undefined || u.modes !== undefined || u.mana === true || (u.face ?? 0) !== 0 || (u.kind !== "spell" && u.kind !== "triggered" && u.kind !== "activated")) return undefined;
  const effect = effectWords(card.name, text, u.kind === "triggered");
  for (const [re, at, left] of FORMS) {
    const ours = re.exec(effect)?.groups!.ours;
    if (ours === undefined) continue;
    const atoms = atomsOf(ours), steps = atoms === undefined ? undefined : placed(u.steps, atoms, at);
    if (steps === undefined) return undefined;
    const unread = u.read.unread.filter((r) => !READ_HERE.has(r));
    return { ...u, ...(left === undefined ? {} : { beside: [...left] }), steps, read: { ...u.read, complete: unread.length === 0, unread } } as SharedUnit;
  }
  return undefined;
}
const OTHERS = /\b(?:opponents?|each player|target player|each other player)\b/i;
/** The card with each such clause read for us; itself where it has none. */
export const oursOf = perCard((dc): DeckCard => {
  const units = dc.tags?.units as readonly Unit[] | undefined;
  if (units === undefined || !OTHERS.test(dc.card.oracleText ?? "")) return dc;
  const texts = new Map(segment(dc.card.oracleText ?? "", [...(dc.card.keywords ?? [])], dc.card.typeLine ?? "").filter((g) => g.kind === "ability").map((g) => [g.id, g.text] as const));
  const next = units.map((u): Unit => { const t = texts.get(u.clause); return t === undefined ? u : ourHalf(dc.card, u, t) ?? u; });
  return next.some((u, i) => u !== units[i]) ? { ...dc, tags: { ...dc.tags!, units: next } } : dc;
});
