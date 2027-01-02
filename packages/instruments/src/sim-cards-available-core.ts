/** THE CARDS-AVAILABLE FALSIFIERS' PURE HALF (rebuild unit 4.3, #1968; spec D1 3.1 F1 and F2). No Mongo, no Node import except in the instrument itself.
 *
 *  F1 (exact): with every mover swapped for its vanilla (library AND commanders), the cards that have come to the hand by the end of turn T, one that came twice counted twice (`cardsAvailableAgain`: a swapped Brainstorm still puts two back), are 7 + T - b in EVERY game, b = 1 when the game took the second mulligan. b is not observable from outside, so a game
 *  is read as ONE offset, taken from its turn-1 value, that must be 0 or 1 and hold on every turn T1-T10; a stripped counter that went wrong in the same way on every turn of a game would hide there, and the unit tests close that
 *  hole with `mulligan: false`, where the value is exactly 7 + T.
 *  F2 (metamorphic): replace a card that draws or tutors by a vanilla of the same cost and type, same index, same seed; the cards available at T8 must not rise. The test is paired, per game, with a one-sided Bonferroni bound over every cell. */
import { handMovers, slotReadings } from "@edh-seer/matcher/goldfish";
import { classifyLand } from "@edh-seer/matcher/land-conditions";
import { countsAsLand } from "@edh-seer/matcher/typeline";
import { planCard } from "@edh-seer/matcher/sim-clause-plan";
import type { ClauseDef } from "@edh-seer/matcher/sim-clauses";
import { cyclerOf } from "@edh-seer/matcher/sim-cycling";
import { NOTHING_DIES } from "@edh-seer/matcher/sim-half-card";
import { readDeck } from "@edh-seer/matcher/sim-deck-type";
import { readCard } from "@edh-seer/matcher/sim-more-triggers";
import { oursOf } from "@edh-seer/matcher/sim-our-half";
import { TOKEN_ABILITY, type TokenStep } from "@edh-seer/matcher/sim-tokens";
import type { Step, Unit } from "@edh-seer/tagger/schema";
import { noOpponentsOptions, simulateCanonical, canonicalDeck, type SimEntryResult } from "@edh-seer/matcher/sim-entry";
import { answerNames, type HeldKinds } from "@edh-seer/matcher/sim-held-answers";
import type { DeckCard } from "@edh-seer/matcher/types";
import type { DeckInputs } from "./sim-frozen-equality-core.js";

export type { DeckInputs };
export const ARMS = [{ name: "greedy", holdUp: 0 }, { name: "holdUp", holdUp: "held" }] as const;
export type Arm = (typeof ARMS)[number];
export const F1_TURNS = 10;
export const F1_TRIALS = 2000;
export const F2_TURN = 8;
export const F2_TRIALS = 2000;
/** The family-wise error rate of the F2 sweep (spec D1 3.1). */
export const FAMILY_ALPHA = 0.05;

/** The entry's own call: `simulateCanonical` with the entry's options (`noOpponentsOptions`), the answers and protection read from the whole deck as `sim-byte-identity.ts` reads them. `perGame` for the paired test. */
export function entryRun(deck: DeckInputs, library: readonly DeckCard[], arm: Arm, o: { trials: number; turns: number; held?: HeldKinds }): SimEntryResult {
  const held = o.held ?? answerNames([...deck.commanders, ...library]);
  return simulateCanonical(deck.commanders, library, {
    trials: o.trials, turns: o.turns, holdUp: arm.holdUp, answers: held.answers, protection: held.protection,
    cardsAvailable: "perGame", cardsAgain: true,
  });
}
/** The options the entry passes, for a reader of the instrument's output. */
export const presetFor = (deck: DeckInputs): ReturnType<typeof noOpponentsOptions> => { const h = answerNames([...deck.commanders, ...deck.library]); return noOpponentsOptions({ answers: h.answers, protection: h.protection }); };

// ---- F1 ------------------------------------------------------------------------------------------------------------------------------------------------

export interface F1Result { games: number; gameTurns: number; mismatches: number; firstMismatch?: string }

/** One deck, one arm: every mover swapped (`vanillaDeck`), T1-T10; every game-turn is checked against the game's OWN b (`cardsAvailableBottomed`), never one inferred from its values. `run` is the simulation call, replaceable by a test. */
export function f1Check(deck: DeckInputs, arm: Arm, trials = F1_TRIALS, turns = F1_TURNS, run: (d: DeckInputs, a: Arm, o: { trials: number; turns: number }) => SimEntryResult["result"] = (d, a, o) => entryRun(d, d.library, a, o).result): F1Result {
  const r = run(vanillaDeck(deck), arm, { trials, turns });
  const g = r.cardsAvailableGames?.map((row, t) => row.map((n, k) => n + (r.cardsAvailableAgain?.[t]![k] ?? 0))), b = r.cardsAvailableBottomed;
  if (!g || g.length !== turns || !b || b.length !== trials) throw new Error(`${deck.id}: the entry returned no per-game cards available and bottomed flags`);
  let mismatches = 0;
  let firstMismatch: string | undefined;
  for (let k = 0; k < trials; k++) {
    for (let T = 1; T <= turns; T++) {
      if (g[T - 1]![k] !== 7 + T - b[k]!) { mismatches++; firstMismatch ??= `game ${k} T${T}: ${g[T - 1]![k]}, expected ${7 + T - b[k]!} (b ${b[k]})`; }
    }
  }
  return { games: trials, gameTurns: trials * turns, mismatches, ...(firstMismatch ? { firstMismatch } : {}) };
}

// ---- F2 ------------------------------------------------------------------------------------------------------------------------------------------------

/** THE CLAUSE ENGINE'S OWN READING OF A MOVER (E5b T8-2). The card is what the engine's reader makes of the stored one (`readCard`: the clauses that count or name several players, the X that is paid, the triggers read whole; #2110), with the creature type its deck chooses and marked for the tokens it makes and hears there (`readDeck`; `deck`, where a trigger may hear another card's), and the plan is `planCard` as `legacy.ts` calls it: the land template is the one of the compiled enters-tapped replacement (a land only, `compile.ts`), the commander flag says its spell clauses do not apply. A half card is read as in a deck where nothing dies, which runs every clause any deck runs of it: a mover that this deck does not run is swapped as well, and its swap changes nothing. */
const readIn = (dc: DeckCard, deck: readonly DeckCard[]): DeckCard => readDeck([dc, ...deck])[0]!;
const planOf = (dc: DeckCard, commander: boolean, deck: readonly DeckCard[]): ReturnType<typeof planCard> => planCard(readIn(dc, deck), commander, countsAsLand(dc.card) ? classifyLand(dc.card, dc.tags).template : undefined, NOTHING_DIES);
const stepsOf = (d: ClauseDef): ClauseDef["steps"] => [...d.steps, ...(d.modes?.modes.flat() ?? [])];
/** The token is given up to draw a card: a Clue, a Blood. */
const drawingToken = (s: TokenStep | ClauseDef["steps"][number]): boolean => s.token !== undefined && TOKEN_ABILITY.get(s.token)?.def.steps.some((x) => x.op === "draw") === true;
/** A step that draws more than nothing: any amount but a fixed 0, so a counted number and an X too. Making a token that is given up to draw is one: the card is the token's, and without the token there is none. */
const drawsSome = (s: TokenStep | ClauseDef["steps"][number]): boolean => (s.op === "draw" || (s.op === "create" && drawingToken(s))) && s.amount !== undefined && !("fixed" in s.amount && s.amount.fixed <= 0);
/** A clause the engine runs MOVES A CARD TO THE HAND when it has a draw step of more than nothing (`drawsSome`), a look at the library that takes one, or one of two piles (`Step.look`), a card of the graveyard that comes back to it (`Step.back`), or a search whose card (or one of its cards: the split fetch) is put into the hand. The same reading `legacy.ts` takes for `MARK_DRAW` and `MARK_TUTOR`, less its net-of-discard rule: a loot is a mover here too. */
/** It exiles a card of the library we may play, which is a card at hand as one drawn is. */
const exilesSome = (s: ClauseDef["steps"][number]): boolean => s.exile !== undefined && !(s.amount !== undefined && "fixed" in s.amount && s.amount.fixed === 0);
const movesHand = (d: ClauseDef): boolean => {
  const steps = stepsOf(d);
  return steps.some((s) => drawsSome(s) || (s.op === "search" && s.to === "hand") || (s.back !== undefined && s.to === "hand") || exilesSome(s) || s.look?.split !== undefined || s.look?.takes.some((t) => t.to === undefined) === true) || (steps.some((s) => s.op === "search") && steps.some((s) => (s.op === "put" || s.op === "return") && s.to === "hand"));
};
/** The clause ids the plan runs and that move a card to the hand. Empty for a card the plan does not run (a card refused whole draws nothing, so it needs no swap). */
export function moverClauses(dc: DeckCard, commander = false, deck: readonly DeckCard[] = []): ReadonlySet<number> {
  return dc.tags === null ? new Set() : new Set(planOf(dc, commander, deck).run.filter(movesHand).map((d) => d.clause));
}
/** The pilot may cycle the card, or use it from the hand in another way that moves a card there (`cyclerOf`, as `legacy.ts` asks it: a card of the library, never a commander), which moves a card to the hand: the one drawn, or the land found. A held answer that draws is never cycled, and its swap changes nothing. */
const cycles = (dc: DeckCard, commander: boolean): boolean => { const x = commander ? undefined : cyclerOf(dc); return x !== undefined && (x.hand === undefined || movesHand(x.def)); };
/** Without the ability used from the hand, which the engine then does not read. */
const lessHand = (units: readonly Unit[]): Unit[] => units.map((u) => { if (u.counted?.from !== "hand") return u; const { counted: _was, ...rest } = u; return rest; });
/** What the faces print, less cycling. */
const lessCycling = (dc: DeckCard): NonNullable<DeckCard["tags"]>["faces"] => dc.tags?.faces?.map((f) => ({ ...f, keywords: f.keywords.filter((k) => k.name !== "cycling") }));
export const isMover = (dc: DeckCard, commander = false, deck: readonly DeckCard[] = []): boolean => moverClauses(dc, commander, deck).size > 0 || cycles(dc, commander);
/** The canonical-library indexes of the cards whose plan has a mover clause, or that are cycled. `commanders`: what else of the deck may make a token. */
export function moverIndexes(library: readonly DeckCard[], commanders: readonly DeckCard[] = []): number[] {
  const deck = [...library, ...commanders];
  return library.flatMap((dc, i) => (isMover(dc, false, deck) ? [i] : []));
}

const toHand = (s: Step): boolean => s.to === "hand" || (s.op === "return" && s.to === undefined);
const isPut = (s: Step): boolean => s.op === "put" || s.op === "return";
/** One step list of a mover's unit, swapped. A step that makes a token to draw with (`draws`) makes none, a look takes none of the cards into the hand, as a pile neither, and exiles none to play, cards exiled to be played are none, a return of a card of the graveyard is a draw of nothing, and a draw step draws nothing (`{fixed: 0}`: compiles, `unrunnable` reads only that the amount is fixed). A search whose put goes to the hand: a SPLIT FETCH (one of its puts to the battlefield) keeps the search at one card and the battlefield put and drops the hand put;
 *  a PURE TUTOR loses its search, its put and its shuffle and keeps one `draw` of nothing in their place (an empty unit is refused "unit: no step", which would make the card unrunnable), a choice if the search was one (the reader asks it of "you may pay {1}. If you do, ...").
 *  CEILING: the dropped shuffle of a pure tutor no longer takes a draw from the game's random stream, so the swapped game's stream runs from there on shifted: the pairing is by seed and the deck, not by the stream, after a tutor's cast. Nor does the engine play a card that draws nothing just when it played the draw: a spell held until its count of our board is `LEAST` goes with the plain spells, and a wheel is not used at all. A step between the search and its put (a reveal) stays, and so does any other step of the clause (Gamble's discard). */
function swapSteps(steps: readonly Step[], draws: (s: Step) => boolean): Step[] {
  const drawn: Step[] = steps.map((s) => (drawsSome(s) || draws(s) ? { ...s, amount: { fixed: 0 } } : s.back !== undefined && s.to === "hand" ? { op: "draw", amount: { fixed: 0 } } as Step : s.look !== undefined ? { ...s, exile: undefined, look: { ...s.look, split: undefined, takes: s.look.takes.filter((t) => t.to !== undefined && t.to !== "exile") } } : s.exile !== undefined ? { ...s, amount: { fixed: 0 } } : s));
  const si = drawn.findIndex((s) => s.op === "search");
  if (si < 0) return drawn;
  const puts = drawn.slice(si + 1).filter(isPut);
  if (!puts.some(toHand)) return drawn;
  if (puts.some((p) => !toHand(p))) return drawn.flatMap((s, i) => (i === si ? [{ ...s, amount: { fixed: 1 } }] : i > si && isPut(s) && toHand(s) ? [] : [s]));
  return drawn.flatMap((s, i) => (i === si ? [{ op: "draw", amount: { fixed: 0 }, ...(s.may === true ? { may: true } : {}) } as Step] : i > si && (isPut(s) || s.op === "shuffle") ? [] : [s]));
}
/** A SWAP THAT REMOVES ONLY WHAT MOVES A CARD TO THE HAND, in the units the clause engine runs: `tags.units` of the clauses the plan runs and that move a card (`moverClauses`). `tags.abilities` stay as they are (a unit step's `abilities` indices are right only on the full tags), so the card is still a
 *  target of other tutors, still an answer, fixer or ritual if it was, and still the same accelerant. Cost, type line, text and characteristics stay. `swapViolations` checks that.
 *  A card that is cycled loses its cycling record (`CardTags.faces`) beside them, and the other keywords of its faces stay.
 *  WHAT IS SWAPPED IS THE STORED CARD, for the engine reads the swapped one again and its reader is made to read a card once (a limit it moved off the trigger is not found a second time). A clause the reader takes from `Unit.counted` is swapped there, with the steps the reader made of it: its own power is a number by then. The X its spell is cast for (`x`, written by the reader where a step moves X cards) is written here, as no step says it any more: the spell is cast when it was and for as much, and draws nothing. */
export function vanillaOf(dc: DeckCard, commander = false, deck: readonly DeckCard[] = []): DeckCard {
  const clauses = moverClauses(dc, commander, deck), cycled = cycles(dc, commander);
  if (dc.tags === null || (clauses.size === 0 && !cycled)) return dc;
  const faces = cycled ? { faces: lessCycling(dc) } : {};
  if (clauses.size === 0) return { ...dc, tags: { ...dc.tags, ...(cycled ? { units: lessHand(dc.tags.units as readonly Unit[]) } : {}), ...faces } };
  const read = readIn(dc, deck).tags!.units as readonly (Unit & { x?: number })[];
  // Our half of a clause in which opponents act too is read by its printed words, which a step that draws nothing would not agree with: the steps swapped are those that half has.
  const units = (oursOf(dc).tags!.units as readonly Unit[]).map((u, i): Unit => {
    if (!clauses.has(u.clause)) return u;
    const as = read[i]!, paid = as.x === undefined ? {} : { x: as.x };
    // The stored step carries no mark: it is known by all else it says.
    const bare = (s: Step): string => JSON.stringify({ ...s, token: undefined }), made = new Set([...as.steps, ...(as.modes?.modes.flat() ?? [])].filter(drawsSome).map(bare)), swap = (l: readonly Step[]): Step[] => swapSteps(l, (s) => made.has(bare(s)));
    // The reader takes `counted` off a unit it has read by it.
    if (u.counted !== undefined && as.counted === undefined) return { ...u, ...paid, counted: { ...u.counted, steps: [...u.counted.steps.slice(0, u.counted.both ?? 0), ...swap(as.steps)] } };
    return { ...u, ...paid, steps: swap(u.steps), ...(u.modes !== undefined ? { modes: { ...u.modes, modes: u.modes.modes.map(swap) } } : {}) };
  });
  return { ...dc, tags: { ...dc.tags, units: cycled ? lessHand(units) : units, ...faces } };
}
/** F1's deck: every mover, library and commanders, swapped. */
export const vanillaDeck = (deck: DeckInputs): DeckInputs => { const all = [...deck.library, ...deck.commanders]; return { ...deck, commanders: deck.commanders.map((c) => vanillaOf(c, true, all)), library: deck.library.map((c) => vanillaOf(c, false, all)) }; };

/** What a clause is beside its steps: when it runs, what it asks and what it costs. */
const frameOf = (d: ClauseDef): unknown[] => [d.clause, d.kind, d.listen, d.self, d.filter, d.functionsIn, d.actor, d.pay, d.asks, d.x, d.activation];
/** Every way the swap changed more than the hand movers, both cards as the engine reads them; empty when it did not. `gateOriginal`/`gateSwapped` are the deck each card is read in. `commander`: the card is read as a commander. */
export function swapViolations(original: DeckCard, swapped: DeckCard, gateOriginal: readonly DeckCard[], gateSwapped: readonly DeckCard[], heldOriginal: HeldKinds, heldSwapped: HeldKinds, commander = false): string[] {
  const out: string[] = [];
  if (isMover(swapped, commander, gateSwapped)) out.push("still moves a card to the hand");
  const po = original.tags === null ? undefined : planOf(original, commander, gateOriginal), ps = swapped.tags === null ? undefined : planOf(swapped, commander, gateSwapped);
  if (po?.refusal !== ps?.refusal || JSON.stringify([...(po?.ran ?? [])]) !== JSON.stringify([...(ps?.ran ?? [])])) out.push(`the plan changed (refusal ${po?.refusal}, ran ${[...(po?.ran ?? [])]} -> refusal ${ps?.refusal}, ran ${[...(ps?.ran ?? [])]})`);
  if (JSON.stringify(po?.run.map(frameOf)) !== JSON.stringify(ps?.run.map(frameOf))) out.push("a clause runs at another time, asks something else or has another cost");
  const movers = moverClauses(original, commander, gateOriginal), used = cycles(original, commander);
  const keep = (stored: DeckCard, deck: readonly DeckCard[]): string => { const dc = readIn(stored, deck), units = (dc.tags?.units ?? []) as readonly Unit[]; return JSON.stringify([(used ? lessHand(units) : units).filter((u) => !movers.has(u.clause)), dc.tags?.abilities]); };
  if (keep(original, gateOriginal) !== keep(swapped, gateSwapped)) out.push("a clause that is no mover, or the abilities, changed");
  const faces = (dc: DeckCard): string => JSON.stringify(cycles(original, commander) ? lessCycling(dc) : dc.tags?.faces);
  if (faces(original) !== faces(swapped)) out.push("a keyword of a face, cycling aside, changed");
  const wasRead = readCard(original), nowRead = readCard(swapped), deckWas = gateOriginal.map(readCard), deckNow = gateSwapped.map(readCard);
  const before = handMovers(wasRead, deckWas), after = handMovers(nowRead, deckNow);
  if (after.accelerant !== before.accelerant) out.push("accelerant changed");
  if (JSON.stringify(slotReadings(wasRead, deckWas)) !== JSON.stringify(slotReadings(nowRead, deckNow))) out.push("mana, ritual, fixer, landfall, permanent, attack or tutor-target reading changed");
  if (swapped.card !== original.card || swapped.tags === null || JSON.stringify(swapped.tags.characteristics) !== JSON.stringify(original.tags?.characteristics)) out.push("card or characteristics changed");
  const name = original.card.name;
  if (heldOriginal.answers.has(name) !== heldSwapped.answers.has(name) || heldOriginal.protection.has(name) !== heldSwapped.protection.has(name)) out.push("answer or protection membership changed");
  if (JSON.stringify([...heldOriginal.answers].sort()) !== JSON.stringify([...heldSwapped.answers].sort()) || JSON.stringify([...heldOriginal.protection].sort()) !== JSON.stringify([...heldSwapped.protection].sort())) out.push("the deck's answer or protection set changed");
  return out;
}

export interface Paired { n: number; delta: number; se: number; z: number }
/** Mean of (swapped - original) per game, its standard error from the per-game differences, and z = delta / se. A zero SE reads z = +Infinity for a positive delta and 0 otherwise. */
export function pairedStats(original: readonly number[], swapped: readonly number[]): Paired {
  const n = original.length;
  if (n !== swapped.length || n < 2) throw new Error("pairedStats: need two equal samples of at least two games");
  let sum = 0;
  for (let k = 0; k < n; k++) sum += swapped[k]! - original[k]!;
  const delta = sum / n;
  let ss = 0;
  for (let k = 0; k < n; k++) { const d = swapped[k]! - original[k]! - delta; ss += d * d; }
  const se = Math.sqrt(ss / (n - 1) / n);
  return { n, delta, se, z: se > 0 ? delta / se : delta > 0 ? Infinity : 0 };
}

export interface F2Cell extends Paired { deck: string; arm: string; index: number; name: string; meanOriginal: number; violations: string[] }

/** Every cell of one deck and arm: the original is run once, each mover swapped in turn. */
export function f2Cells(deck: DeckInputs, arm: Arm, trials = F2_TRIALS): F2Cell[] {
  const c = canonicalDeck(deck.commanders, deck.library);
  const movers = moverIndexes(c.library, c.commanders);
  if (movers.length === 0) return [];
  const gateDeck = [...c.library, ...c.commanders];
  const heldOriginal = answerNames([...c.commanders, ...c.library]);
  const orig = entryRun(deck, c.library, arm, { trials, turns: F2_TURN, held: heldOriginal });
  const base = orig.result.cardsAvailableGames![F2_TURN - 1]!;
  const meanOriginal = base.reduce((a, b) => a + b, 0) / base.length;
  return movers.map((index) => {
    const swapped = c.library.map((dc, i) => (i === index ? vanillaOf(dc, false, gateDeck) : dc));
    const heldSwapped = answerNames([...c.commanders, ...swapped]);
    const violations = swapViolations(c.library[index]!, swapped[index]!, gateDeck, [...swapped, ...c.commanders], heldOriginal, heldSwapped);
    const run = entryRun(deck, swapped, arm, { trials, turns: F2_TURN, held: heldSwapped });
    // The same seed is the pairing: the canonical text carries names only, and a vanilla keeps its name.
    if (run.seed !== orig.seed) throw new Error(`${deck.id}: the swapped deck changed the seed`);
    return { deck: deck.id, arm: arm.name, index, name: c.library[index]!.card.name, meanOriginal, violations, ...pairedStats(base, run.result.cardsAvailableGames![F2_TURN - 1]!) };
  });
}

/** Upper tail of the standard normal, Numerical Recipes' `erfcc` (relative error under 1.2e-7: ample for a bound quoted to two decimals). */
export function normalSf(x: number): number {
  const z = Math.abs(x) / Math.SQRT2;
  const t = 1 / (1 + 0.5 * z);
  const erfc = t * Math.exp(-z * z - 1.26551223 + t * (1.00002368 + t * (0.37409196 + t * (0.09678418 + t * (-0.18628806 + t * (0.27886807 + t * (-1.13520398 + t * (1.48851587 + t * (-0.82215223 + t * 0.17087277)))))))));
  const sf = erfc / 2;
  return x >= 0 ? sf : 1 - sf;
}
/** The z with an upper tail of `p`, by bisection on `normalSf`. */
export function normalQuantileUpper(p: number): number {
  if (!(p > 0 && p < 1)) throw new Error(`normalQuantileUpper: ${p} is not a probability`);
  let lo = -10, hi = 10;
  for (let i = 0; i < 80; i++) { const mid = (lo + hi) / 2; if (normalSf(mid) > p) lo = mid; else hi = mid; }
  return (lo + hi) / 2;
}
/** The one-sided Bonferroni bound at family `alpha` over `cells`: the (1 - alpha / cells) quantile. */
export const bonferroniBound = (cells: number, alpha = FAMILY_ALPHA): number => normalQuantileUpper(alpha / cells);

/** A cell fails when it moved UP (a vanilla gives MORE cards than the draw spell) at z at or past the bound. */
export const failsF2 = (c: Pick<F2Cell, "delta" | "z">, bound: number): boolean => c.delta > 0 && c.z >= bound;

export interface F2Summary { cells: number; bound: number; top: F2Cell[]; failures: F2Cell[]; violated: F2Cell[]; ok: boolean; lines: string[] }
export function summariseF2(cells: readonly F2Cell[], top = 10): F2Summary {
  const bound = cells.length > 0 ? bonferroniBound(cells.length) : Infinity;
  const ranked = [...cells].sort((a, b) => b.z - a.z);
  const failures = cells.filter((c) => failsF2(c, bound));
  const violated = cells.filter((c) => c.violations.length > 0);
  const fmt = (c: F2Cell): string => `${c.deck} [${c.arm}] #${c.index} ${c.name}: mean ${c.meanOriginal.toFixed(3)}, delta ${c.delta.toFixed(4)}, se ${c.se.toFixed(4)}, z ${c.z.toFixed(2)}`;
  const lines = [
    `cells: ${cells.length}; one-sided Bonferroni bound at family ${FAMILY_ALPHA}: z >= ${bound.toFixed(3)}`,
    `top ${Math.min(top, ranked.length)} cells by z:`, ...ranked.slice(0, top).map((c) => `  ${fmt(c)}`),
    `swaps that changed more than the hand movers: ${violated.length}`, ...violated.map((c) => `  VIOLATION ${c.deck} [${c.arm}] #${c.index} ${c.name}: ${c.violations.join("; ")}`),
    `failures (delta > 0, z >= bound): ${failures.length}`, ...failures.map((c) => `  FAIL ${fmt(c)}`),
  ];
  return { cells: cells.length, bound, top: ranked.slice(0, top), failures, violated, ok: failures.length === 0 && cells.length > 0 && violated.length === 0, lines };
}
