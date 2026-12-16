/** THE CONFIRM RUN'S PURE HALF (rebuild unit 4.2 review; spec D1 1.2 and 1.3). The DP test in `npm test` checks one seed at 20,000 trials and names this instrument when a cell is over the line; the confirm rule runs here:
 *  a cell fails only if it is over 1 pp on S1 at 20,000 AND over 1 pp on S2 at 80,000. No other seed is ever tried. */
import { cellsOver, doNothingCellsOver, exactDoNothing, exactPlain, heldUpCellsOver, heldUpClosedForm, type DoNothingExact } from "@edh-seer/matcher/goldfish-plain-dp";
import { noOpponentsOptions } from "@edh-seer/matcher/sim-entry";
import { answerNames } from "@edh-seer/matcher/sim-held-answers";
import { simulateLegacy, type LegacyOptions } from "@edh-seer/matcher/sim-engine-legacy";
import type { DeckCard } from "@edh-seer/matcher/types";

export const S1 = 20261129, S2 = 20261130, LINE = 0.01, FIRST_TRIALS = 20_000, CONFIRM_TRIALS = 80_000, TURNS = 8;

/** SYN-V: 37 Forest and 62 `Vanilla 3` (Sorcery, cost {3}, no text, not an answer). */
export function synV(): DeckCard[] {
  const card = (name: string, typeLine: string, manaValue: number, manaCost?: string): DeckCard => ({
    card: { name, typeLine, oracleText: "", keywords: [], colors: [], manaValue, ...(manaCost ? { manaCost } : {}), ...(typeLine.startsWith("Basic Land") ? { producedMana: ["G"] } : {}) } as never, tags: null,
  });
  return [...Array.from({ length: 37 }, (_, i) => card(`Forest ${i}`, "Basic Land — Forest", 0)), ...Array.from({ length: 62 }, (_, i) => card(`Vanilla 3 ${i}`, "Sorcery", 3, "{3}"))];
}

/** `plainCast` of one run: the no-opponents preset on, mulligan off, T1..T8. */
export type RunFn = (trials: number, seed: number) => readonly (readonly number[])[];
export const runSynV = (holdUp: number): RunFn => (trials, seed) => {
  const opts: LegacyOptions = { trials, turns: TURNS, seed, mulligan: false, holdUp, answers: new Set(), protection: new Set() };
  return simulateLegacy(synV(), opts).plainCast!;
};

export interface ArmResult { holdUp: number | "held"; label?: string; overFirst: string[]; overConfirm: string[]; failing: string[]; ranConfirm: boolean }

const keyOf = (cell: string): string => cell.split(":")[0]!;

/** One arm: the S1 run, and the S2 run only if a cell is over. */
export function confirmArm(holdUp: number, run: RunFn, exact: readonly (readonly number[])[] = exactPlain(holdUp, TURNS)): ArmResult {
  const overFirst = cellsOver(run(FIRST_TRIALS, S1), FIRST_TRIALS, exact, LINE);
  if (overFirst.length === 0) return { holdUp, overFirst, overConfirm: [], failing: [], ranConfirm: false };
  const overConfirm = cellsOver(run(CONFIRM_TRIALS, S2), CONFIRM_TRIALS, exact, LINE);
  const again = new Set(overConfirm.map(keyOf));
  return { holdUp, overFirst, overConfirm, failing: overFirst.filter((c) => again.has(keyOf(c))), ranConfirm: true };
}

export function summarise(arms: readonly ArmResult[]): { ok: boolean; lines: string[] } {
  const lines = arms.map((a) => `${a.label ?? `hold-up ${a.holdUp}`}: ${a.overFirst.length} cell(s) over 1 pp on S1 at 20,000${a.ranConfirm ? `; ${a.overConfirm.length} over on S2 at 80,000; ${a.failing.length} over both` : " (no confirm run needed)"}${a.failing.length > 0 ? `\n  FAIL ${a.failing.join("\n  FAIL ")}` : ""}`);
  return { ok: arms.length > 0 && arms.every((a) => a.failing.length === 0), lines };
}

// ---- DO-NOTHING TURNS (rebuild unit 4.4, #1971; spec D1 3.4 F1 and F2) ---------------------------------------------------------------------------------------------

/** SYN-VA: 37 Forest, 10 `Answer 2` (Instant, {2}, removal kind, so in `answers`) and 52 `Vanilla 3`. */
export function synVA(): DeckCard[] {
  const card = (name: string, typeLine: string, manaValue: number, manaCost?: string, tags: unknown = null, oracleText = ""): DeckCard => ({
    card: { name, typeLine, oracleText, keywords: [], colors: [], manaValue, ...(manaCost ? { manaCost } : {}), ...(typeLine.startsWith("Basic Land") ? { producedMana: ["G"] } : {}) } as never, tags: tags as never,
  });
  const removal = { abilities: [{ kind: "on-cast", effect: { kind: "" }, emits: [{ verb: "leaves", subject: { control: "opp", token: null, type: "creature", scope: "target" } }], repeats: "once" }] };
  return [
    ...Array.from({ length: 37 }, (_, i) => card(`Forest ${i}`, "Basic Land — Forest", 0)),
    ...Array.from({ length: 10 }, (_, i) => card(`Answer 2 ${i}`, "Instant", 2, "{2}", removal, "Exile target creature.")),
    ...Array.from({ length: 52 }, (_, i) => card(`Vanilla 3 ${i}`, "Sorcery", 3, "{3}")),
  ];
}

export interface DnCurve { name: string; holdUp: number | "held"; answers: boolean; mulligan: boolean }
/** H1 (spec 6.1): F1 (SYN-V, both mulligan arms) is GREEDY ONLY, its hold-up arm retired for the per-game identity (`sim-do-nothing.ts`); F2 (SYN-VA, re-derived with answers in hand: `exactDoNothing`'s \`"held"\`) is greedy and hold-up, mulligan off AND on (the on arm is new). */
export const DN_CURVES: readonly DnCurve[] = [false, true].flatMap((answers) => [false, true].flatMap((mulligan) => ([0, ...(answers ? ["held" as const] : [])] as const).map((holdUp) => ({ answers, mulligan, holdUp }))))
  .map((c) => ({ ...c, name: `${c.answers ? "SYN-VA" : "SYN-V"} mulligan ${c.mulligan ? "on" : "off"} ${c.holdUp === "held" ? "hold-up" : `hold-up ${c.holdUp}`}` }));

export type DnRunFn = (trials: number, seed: number) => { nothingPayable: readonly number[]; onlyHeldPayable: readonly number[] };
/** The entry's own options (`noOpponentsOptions`), the do-nothing counter on. */
export const runDn = (c: DnCurve): DnRunFn => (trials, seed) => {
  const deck = c.answers ? synVA() : synV();
  const h = answerNames(deck);
  const opts: LegacyOptions = { trials, turns: TURNS, seed, holdUp: c.holdUp, ...(c.mulligan ? {} : { mulligan: false }), ...noOpponentsOptions({ answers: h.answers, protection: h.protection }) };
  return simulateLegacy(deck, opts).doNothing!;
};

/** One curve: the S1 run, and the S2 run only if a cell is over; a cell fails only if it is over on both. */
export function confirmDn(c: DnCurve, run: DnRunFn, exact: DoNothingExact = exactDoNothing({ holdUp: c.holdUp, turns: TURNS, answers: c.answers, mulligan: c.mulligan })): ArmResult {
  const overFirst = doNothingCellsOver(run(FIRST_TRIALS, S1), FIRST_TRIALS, exact, LINE);
  if (overFirst.length === 0) return { holdUp: c.holdUp, label: c.name, overFirst, overConfirm: [], failing: [], ranConfirm: false };
  const overConfirm = doNothingCellsOver(run(CONFIRM_TRIALS, S2), CONFIRM_TRIALS, exact, LINE);
  const again = new Set(overConfirm.map(keyOf2));
  return { holdUp: c.holdUp, label: c.name, overFirst, overConfirm, failing: overFirst.filter((x) => again.has(keyOf2(x))), ranConfirm: true };
}
/** `T4 a: sim ...` names its cell by the part before the colon. */
const keyOf2 = (cell: string): string => cell.split(":")[0]!;

// ---- INTERACTION HELD WITH MANA UP (rebuild unit 4.5, #1975; spec D1 3.5 F1 and F2) ------------------------------------------------------------------------------

/** SYN-A: 37 Forest, 10 `Answer 2` (Instant, {2}, removal kind, so in `answers`) and 52 `Blank 16` (Sorcery, {16}, never payable through T8 or T10). */
export function synA(): DeckCard[] {
  const synva = synVA();
  const blank = (i: number): DeckCard => ({ card: { name: `Blank 16 ${i}`, typeLine: "Sorcery", oracleText: "", keywords: [], colors: [], manaValue: 16, manaCost: "{16}" } as never, tags: null });
  return [...synva.slice(0, 47), ...Array.from({ length: 52 }, (_, i) => blank(i))];
}

/** F1 is its own curve (the closed form, SYN-A), F2 the DP's `heldManaUp` (SYN-VA, re-derived in H1); each for greedy and hold-up (`"held"`), mulligan off. */
export interface HuCurve { name: string; holdUp: number | "held"; closedForm: boolean }
export const HU_CURVES: readonly HuCurve[] = [true, false].flatMap((closedForm) => ([0, "held"] as const).map((holdUp) => ({ closedForm, holdUp, name: `${closedForm ? "SYN-A closed form" : "SYN-VA DP"} held with mana up, mulligan off, ${holdUp === "held" ? "hold-up" : `hold-up ${holdUp}`}` })));

export type HuRunFn = (trials: number, seed: number) => readonly number[];
/** The entry's own options (`noOpponentsOptions`), the held-with-mana-up counter on: the games with an answer payable from the mana left, per turn. */
export const runHu = (c: HuCurve): HuRunFn => (trials, seed) => {
  const deck = c.closedForm ? synA() : synVA();
  const h = answerNames(deck);
  const opts: LegacyOptions = { trials, turns: TURNS, seed, holdUp: c.holdUp, mulligan: false, ...noOpponentsOptions({ answers: h.answers, protection: h.protection }) };
  return simulateLegacy(deck, opts).heldManaUp!.answer;
};

export const huExact = (c: HuCurve): number[] => c.closedForm ? heldUpClosedForm(TURNS) : exactDoNothing({ holdUp: c.holdUp, turns: TURNS, answers: true, mulligan: false }).heldManaUp;

/** One curve: the S1 run, and the S2 run only if a cell is over; a cell fails only if it is over on both. */
export function confirmHu(c: HuCurve, run: HuRunFn, exact: readonly number[] = huExact(c)): ArmResult {
  const overFirst = heldUpCellsOver(run(FIRST_TRIALS, S1), FIRST_TRIALS, exact, LINE);
  if (overFirst.length === 0) return { holdUp: c.holdUp, label: c.name, overFirst, overConfirm: [], failing: [], ranConfirm: false };
  const overConfirm = heldUpCellsOver(run(CONFIRM_TRIALS, S2), CONFIRM_TRIALS, exact, LINE);
  const again = new Set(overConfirm.map(keyOf2));
  return { holdUp: c.holdUp, label: c.name, overFirst, overConfirm, failing: overFirst.filter((x) => again.has(keyOf2(x))), ranConfirm: true };
}
