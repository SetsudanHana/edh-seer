import { describe, expect, test } from "vitest";
import type { CardTags } from "@edh-seer/tagger";
import type { DeckCard } from "./types.js";
import { answerNames } from "./sim/held-answers.js";
import { exactDoNothing, doNothingCellsOver } from "./goldfish-plain-dp.js";
import { holdIdentityViolations } from "./sim/hold-identity.js";
import { noOpponentsOptions } from "./sim/entry.js";
import { parseGate } from "@edh-seer/tagger/gate";
import { manaTags, ritualLine, tapFor, withLines, withTap } from "./mana-test-support.js";
import goldfishCards from "./fixtures/goldfish-cards.json" with { type: "json" };
import { simulateLegacy, type LegacyOptions, type LegacyResult } from "./sim/engine/legacy.js";

/** REBUILD UNIT 4.4 (#1971; spec D1 3.4 and 3.7 F3): the do-nothing turns, in three disjoint series. F1 and F2 are exact dynamic programmes (spec D1 1.2, 1.3); every `simulate` call is ONE call per test, 20,000 trials at most, T1-T8. */

const card = (name: string, typeLine: string, manaValue: number, manaCost?: string, extra: Partial<DeckCard> = {}, oracleText = ""): DeckCard => ({
  card: { name, typeLine, oracleText, keywords: [], colors: [], manaValue, ...(manaCost ? { manaCost } : {}), ...(typeLine.startsWith("Basic Land") ? { producedMana: ["G"] } : {}) } as never,
  tags: null,
  ...extra,
});
const forests = (n: number): DeckCard[] => Array.from({ length: n }, (_, i) => card(`Forest ${i}`, "Basic Land — Forest", 0));
const many = (n: number, make: (i: number) => DeckCard): DeckCard[] => Array.from({ length: n }, (_, i) => make(i));
const vanilla = (i: number): DeckCard => card(`Vanilla 3 ${i}`, "Sorcery", 3, "{3}");
const blank16 = (i: number): DeckCard => card(`Blank 16 ${i}`, "Sorcery", 16, "{16}");
const REMOVAL: CardTags = { abilities: [{ kind: "on-cast", effect: { kind: "" }, emits: [{ verb: "leaves", subject: { control: "opp", token: null, type: "creature", scope: "target" } }], repeats: "once" }] } as never;
const answer = (i: number): DeckCard => card(`Answer 2 ${i}`, "Instant", 2, "{2}", { tags: REMOVAL }, "Exile target creature.");

const S1 = 20261129;
const LINE = 0.01;
const SYN_V = [...forests(37), ...many(62, vanilla)];
const SYN_L = [...forests(37), ...many(62, (i) => card(`Blank 3 ${i}`, "Sorcery", 3, "{3}"))];
const SYN_VA = [...forests(37), ...many(10, answer), ...many(52, vanilla)];

/** The no-opponents preset the entry turns on (`noOpponentsOptions`), with the do-nothing counter; the answer kinds are read from the deck as the entry's caller reads them. */
const sim = (deck: DeckCard[], o: Partial<LegacyOptions> & { commanders?: DeckCard[] }): LegacyResult => {
  const { commanders, ...rest } = o;
  const h = answerNames([...(commanders ?? []), ...deck]);
  const { doNothing: _d, ...preset } = noOpponentsOptions({ answers: h.answers, protection: h.protection, clauses: false });
  return simulateLegacy(deck, { ...preset, doNothing: "histogram", ...(commanders ? { alsoPrice: commanders } : {}), ...rest } as LegacyOptions);
};

// ---- F1 and F2: the exact DP ----------------------------------------------------------------------------------------------------------------------------

const CONFIRM = "run `npx tsx packages/instruments/src/sim-dp-confirm.ts` (S2 at 80,000) before reading this as a failure";
// D1 3.4 F1, H1 (spec 2.7 and 6.1; owner r4 F11): the HOLD-UP ARM OF F1 IS RETIRED. SYN-V holds no instant, so under `holdUp: "held"` the reserve is 0 at every decision and the arm's game is greedy's game: its DP is the greedy DP, which F1 below already checks. In its place, a stronger check:
// the per-game identity. The two arms' per-game records are EQUAL on every turn before the first turn a held instant is in hand, zero tolerance; on a deck with no held instant that is the whole record. Run here on SYN-V, SYN-L and SYN-CMD; `sim-do-nothing.ts` runs it on all 277 decks.
describe("F1: SYN-V series (a) against the exact DP, greedy", () => {
  test.each([{ mulligan: false }, { mulligan: true }])("do-nothing share T1..T8, mulligan $mulligan, within 1 pp at 20,000 on S1", ({ mulligan }) => {
    const exact = exactDoNothing({ holdUp: 0, turns: 8, answers: false, mulligan });
    const r = sim(SYN_V, { trials: 20_000, turns: 8, seed: S1, holdUp: 0, ...(mulligan ? {} : { mulligan: false }) });
    expect(r.doNothing).toBeDefined();
    expect(doNothingCellsOver(r.doNothing!, 20_000, exact, LINE), `over 1 pp on S1 at 20,000: ${CONFIRM}`).toEqual([]);
    // SYN-V has nothing held: series (b) is empty and nothing is residual.
    expect(r.doNothing!.onlyHeldPayable.every((n) => n === 0)).toBe(true);
    expect(r.doNothing!.residual.every((n) => n === 0)).toBe(true);
    // The DP has something to say: T1 is a do-nothing turn in every game, and T8 in a fair share.
    expect(exact.nothingPayable[0]).toBeCloseTo(1, 10);
    expect(exact.nothingPayable[7]!).toBeGreaterThan(0.05);
  }, 60_000);
  test("the hold-up arm's DP is the greedy DP on SYN-V, and the sim agrees (the retired arm, as an identity of the DP)", () => {
    for (const mulligan of [false, true]) expect(exactDoNothing({ holdUp: "held", turns: 8, answers: false, mulligan })).toEqual(exactDoNothing({ holdUp: 0, turns: 8, answers: false, mulligan }));
  });
});

describe("F1 (H1): the two arms' per-game records are equal before the first turn a held instant is in hand", () => {
  const cmd = card("Cmd 4", "Legendary Creature — Cat", 4, "{4}");
  const cases: { name: string; deck: DeckCard[]; commanders?: DeckCard[] }[] = [
    { name: "SYN-V", deck: SYN_V },
    { name: "SYN-L", deck: SYN_L },
    { name: "SYN-CMD", deck: [...forests(37), ...many(62, blank16)], commanders: [cmd] },
  ];
  const run = (deck: DeckCard[], commanders: DeckCard[] | undefined, holdUp: number | "held", mulligan: boolean): LegacyResult =>
    sim(deck, { trials: 1000, turns: 15, seed: 13, holdUp, ...(mulligan ? {} : { mulligan: false }), doNothing: "perGame", cardsAvailable: "perGame", heldManaUp: "perGame", landsInHand: "perGame", ...(commanders ? { commanders } : {}) });
  test.each(cases.flatMap((c) => [true, false].map((mulligan) => ({ ...c, mulligan }))))("$name, mulligan $mulligan: no held instant in the deck, so the WHOLE record of 1,000 games x 15 turns is equal", ({ deck, commanders, mulligan }) => {
    const g = run(deck, commanders, 0, mulligan), h = run(deck, commanders, "held", mulligan);
    const r = holdIdentityViolations(g, h, 1000, 15);
    expect(r.first).toBeUndefined();
    expect(r.violations).toBe(0);
    expect(r.wholeRecordGames).toBe(1000);
    expect(r.fields.length).toBeGreaterThan(10);
    expect(r.compared).toBeGreaterThan(1000 * 15 * 10);
    expect(h.underReserved!.every((n) => n === 0)).toBe(true);
  }, 60_000);
  test("NOT VACUOUS: on a deck that holds instants the games are equal before the first one and the arms do differ after it; a tampered record is caught", () => {
    const deck = [...forests(37), ...many(10, answer), ...many(52, vanilla)];
    const g = run(deck, undefined, 0, false), h = run(deck, undefined, "held", false);
    const r = holdIdentityViolations(g, h, 1000, 15);
    expect(r.violations).toBe(0);
    expect(r.wholeRecordGames).toBeLessThan(100);
    expect(r.compared).toBeGreaterThan(1000);
    // after the first held turn the arms differ somewhere (the identity is not "the arms always agree")
    let after = 0;
    for (let T = 1; T <= 15; T++) for (let k = 0; k < 1000; k++) if (h.firstHeldTurn![k]! !== 0 && T >= h.firstHeldTurn![k]! && g.doNothingGames![T - 1]![k] !== h.doNothingGames![T - 1]![k]) after++;
    expect(after).toBeGreaterThan(100);
    // a record changed on a turn before the first held turn is a violation
    const bent = structuredClone(h) as LegacyResult;
    let done = false;
    for (let k = 0; k < 1000 && !done; k++) if (bent.firstHeldTurn![k]! > 2) { bent.manaAt[0]![k]!++; done = true; }
    expect(done).toBe(true);
    expect(holdIdentityViolations(g, bent, 1000, 15).violations).toBe(1);
  }, 60_000);
});

// D1 3.4 F2, H1 (spec 2.7 and 6.1; owner r4 F11): RE-DERIVED. THE PROGRAMME, FIXED BEFORE THE RUN (it is `exactDoNothing({ holdUp: "held", ... })` in `goldfish-plain-dp.ts`; it goes in the PR):
//   deck SYN-VA: 37 Forest, 10 `Answer 2` (an Instant costing {2}, held, any Forest pays it; answers are never cast), 52 `Vanilla 3` (Sorcery {3}).
//   state per turn after the draw: (lands seen, answers seen, lands played lp, lands in hand, Vanillas in hand vh, ANSWERS IN HAND ah). Answers in hand are NOT answers seen: the cleanup cuts to seven in `bottomingIndex`'s order (a land if five or more are in hand, else the costliest nonland: a Vanilla (3)
//   before an Answer (2)), so an `Answer 2` is discarded once the hand holds no Vanilla 3. The programme therefore TRACKS ah.
//   one land is played a turn if one is in hand. SPENDABLE = lp - 2 * [ah >= 1 and lp >= 2]: with an Answer in hand and two lands untapped the reserve is {2} (the cheapest payable held instant); with no Answer in hand, or fewer than two lands (nothing is payable: the reserve is 0 and the turn is under-reserved), the arm plays as greedy.
//   cast floor(spendable / 3) Vanillas, as many as vh. A turn that casts nothing is series (b) if ah >= 1 and lp >= 2 (the Answer is payable), else series (a). Same threshold as D1: 1 pp, T1-T8, 20,000 games on S1 (then S2 at 80,000 in `sim-dp-confirm.ts`).
//   held with mana up (3.5 F2): at the end of the turn, after the cleanup, ah >= 1 and lp - 3 * cast >= 2.
//   HISTORY MATTERS: on turns whose reserve is 0 the arm casts more than hold-up 2 did, which empties the hand and changes the cleanup's discards; revision 3's "the reserve was 2 under both rules" does not hold, and the DP does not assume it.
// The mulligan-on arm is NEW: retiring 3.4 F1's hold-up arm removed the only mulligan-on check of a non-zero reserve (SYN-V has none), so 3.4 F2 now also runs mulligan on. Its DP is `exactDoNothing`'s mulligan enumeration extended to answers (`keepsHand` keeps 2-4 lands; a third seven bottoms a land from five or more, else a Vanilla, else an Answer).
describe.each([{ arm: "greedy", holdUp: 0 as number | "held" }, { arm: "hold-up", holdUp: "held" as number | "held" }])("F2: SYN-VA series (a) and (b) against the exact DP, $arm", ({ holdUp }) => {
  test.each([{ mulligan: false }, { mulligan: true }])("mulligan $mulligan, T1..T8, within 1 pp at 20,000 on S1", ({ mulligan }) => {
    const exact = exactDoNothing({ holdUp, turns: 8, answers: true, mulligan });
    const r = sim(SYN_VA, { trials: 20_000, turns: 8, seed: S1, holdUp, ...(mulligan ? {} : { mulligan: false }) });
    expect(doNothingCellsOver(r.doNothing!, 20_000, exact, LINE), `over 1 pp on S1 at 20,000: ${CONFIRM}`).toEqual([]);
    expect(r.doNothing!.residual.every((n) => n === 0)).toBe(true);
    expect(Math.max(...exact.onlyHeldPayable)).toBeGreaterThan(0.05);
  }, 60_000);
});

describe("F2 (H1) DISCRIMINATES: the re-derived DP fails against the old fixed hold-up 2, and the old DP fails against the new arm", () => {
  test.each([{ mulligan: false }, { mulligan: true }])("mulligan $mulligan: the hold-up DP is over 1 pp from a sim at holdUp 2 somewhere, and the hold-up 2 DP is over 1 pp from the \"held\" sim", ({ mulligan }) => {
    const held = exactDoNothing({ holdUp: "held", turns: 8, answers: true, mulligan });
    const two = exactDoNothing({ holdUp: 2, turns: 8, answers: true, mulligan });
    const opts = { trials: 20_000, turns: 8, seed: S1, ...(mulligan ? {} : { mulligan: false }) };
    const simTwo = sim(SYN_VA, { ...opts, holdUp: 2 }), simHeld = sim(SYN_VA, { ...opts, holdUp: "held" });
    expect(doNothingCellsOver(simTwo.doNothing!, 20_000, held, LINE).length, "the held DP against the holdUp 2 sim").toBeGreaterThan(0);
    expect(doNothingCellsOver(simHeld.doNothing!, 20_000, two, LINE).length, "the holdUp 2 DP against the held sim").toBeGreaterThan(0);
    // and the old pairing still holds: the numeric DP is the numeric arm's
    expect(doNothingCellsOver(simTwo.doNothing!, 20_000, two, LINE)).toEqual([]);
  }, 60_000);
});

describe("the DP is a distribution", () => {
  test("a + b never exceeds 1, and the series are monotone where they must be", () => {
    for (const holdUp of [0, 2, "held" as const]) for (const answers of [false, true]) for (const mulligan of [false, true]) {
      const e = exactDoNothing({ holdUp, turns: 8, answers, mulligan });
      e.nothingPayable.forEach((a, i) => { expect(a).toBeGreaterThanOrEqual(0); expect(a + e.onlyHeldPayable[i]!).toBeLessThanOrEqual(1 + 1e-9); });
      if (!answers) expect(e.onlyHeldPayable.every((p) => p === 0)).toBe(true);
    }
  });
});

// ---- F3: identity, per game ---------------------------------------------------------------------------------------------------------------------------------

/** The identity checks of D1 3.4 F3, on one result with per-game codes. Returns the violations. */
function identity(r: LegacyResult, trials: number, turns: number): string[] {
  const out: string[] = [];
  const dn = r.doNothing!, codes = r.doNothingGames!, pay = r.doNothingPayable!;
  for (let T = 1; T <= turns; T++) {
    let a = 0, b = 0, c = 0, played = 0, anyPay = 0;
    for (let k = 0; k < trials; k++) {
      const code = codes[T - 1]![k]!, p = pay[T - 1]![k]!;
      if (![0, 1, 2, 3].includes(code)) out.push(`T${T} game ${k}: code ${code}`);
      if (p === 0 && code === 0) out.push(`T${T} game ${k}: nothing payable but a play was made`);
      if (p === 0 && code !== 1 && code !== 0) out.push(`T${T} game ${k}: nothing payable but code ${code}`);
      if (p === 1 && code === 1) out.push(`T${T} game ${k}: something payable but code 1`);
      if (code === 1) a++; else if (code === 2) b++; else if (code === 3) c++; else played++;
      anyPay += p;
    }
    if (a !== dn.nothingPayable[T - 1] || b !== dn.onlyHeldPayable[T - 1] || c !== dn.residual[T - 1]) out.push(`T${T}: histogram ${dn.nothingPayable[T - 1]}/${dn.onlyHeldPayable[T - 1]}/${dn.residual[T - 1]} against the codes ${a}/${b}/${c}`);
    if (a + b + c !== trials - played) out.push(`T${T}: a+b+c ${a + b + c} is not the do-nothing count ${trials - played}`);
    if ((trials - played) / trials < 1 - anyPay / trials - 1e-12) out.push(`T${T}: do-nothing ${trials - played} below 1 - P(any payable)`);
  }
  return out;
}

describe("F3: identity per game on small decks", () => {
  const cmd = card("Cmd 4", "Legendary Creature — Cat", 4, "{4}");
  const prot = card("Ward 1", "Instant", 1, "{1}");
  const decks: { name: string; deck: DeckCard[]; commanders?: DeckCard[]; extra?: Partial<LegacyOptions> }[] = [
    { name: "SYN-V", deck: SYN_V },
    { name: "SYN-VA", deck: SYN_VA },
    { name: "SYN-CMD", deck: [...forests(37), ...many(62, blank16)], commanders: [cmd] },
    { name: "protection", deck: [...forests(37), ...many(4, (i) => ({ ...prot, card: { ...prot.card, name: `Ward 1 ${i}` } })), ...many(58, vanilla)], extra: { protection: new Set(Array.from({ length: 4 }, (_, i) => `Ward 1 ${i}`)) } },
  ];
  test.each(decks.flatMap((d) => [0, 2, "held" as const].flatMap((holdUp) => [true, false].map((mulligan) => ({ ...d, holdUp, mulligan })))))("$name holdUp $holdUp mulligan $mulligan: 600 games, T1-T15", ({ deck, commanders, extra, holdUp, mulligan }) => {
    const h = answerNames([...(commanders ?? []), ...deck]);
    const r = sim(deck, { trials: 600, turns: 15, seed: 5, holdUp, ...(mulligan ? {} : { mulligan: false }), doNothing: "perGame", ...(commanders ? { commanders } : {}), ...(extra ?? {}), ...(extra?.protection ? { answers: h.answers } : {}) });
    expect(identity(r, 600, 15)).toEqual([]);
  });
});

describe("what a turn is, read from the game's own hand", () => {
  /** After the land drop and the accelerants, `observe` sees the hand and the untapped mana; with no accelerant in these decks that is the board the turn opened with, and a turn that casts nothing leaves it alone. */
  const codesOf = (deck: DeckCard[], holdUp: number | "held", expected: (v: { made: number; hand: readonly { name: string; isLand: boolean }[] }, T: number) => number, o: { commanders?: DeckCard[]; extra?: Partial<LegacyOptions> } = {}): { wrong: string[]; seen: number[] } => {
    const views: { trial: number; turn: number; made: number; hand: { name: string; isLand: boolean }[] }[] = [];
    const r = sim(deck, {
      trials: 800, turns: 10, seed: 41, holdUp, mulligan: false, doNothing: "perGame", ...(o.commanders ? { commanders: o.commanders } : {}), ...(o.extra ?? {}),
      observe: (v) => views.push({ trial: v.trial, turn: v.turn, made: v.made, hand: v.hand.map((c) => ({ name: c.name, isLand: c.isLand })) }),
    });
    const wrong: string[] = [];
    const seen = [0, 0, 0, 0];
    for (const v of views) {
      const code = r.doNothingGames![v.turn - 1]![v.trial]!;
      seen[code]!++;
      const want = expected(v, v.turn);
      if (code !== want) wrong.push(`game ${v.trial} T${v.turn}: code ${code}, expected ${want}`);
    }
    return { wrong, seen };
  };
  const count = (v: { hand: readonly { name: string }[] }, prefix: string): number => v.hand.filter((c) => c.name.startsWith(prefix)).length;

  test.each([0, 2, "held" as const])("hold-up reading (owner 2026-11-29): a Vanilla 3 payable only by spending the reserve is NOT payable, the turn is series (a); an Answer 2 is payable from the reserve (holdUp %s; \"held\": the reserve is 2 while an Answer is in hand and two sources are untapped, else 0)", (holdUp) => {
    const { wrong, seen } = codesOf(SYN_VA, holdUp, (v) => {
      const reserve = holdUp === "held" ? (count(v, "Answer 2") > 0 && v.made >= 2 ? 2 : 0) : holdUp;
      if (count(v, "Vanilla 3") > 0 && v.made - reserve >= 3) return 0;
      if (count(v, "Answer 2") > 0 && v.made >= 2) return 2;
      return 1;
    });
    expect(wrong).toEqual([]);
    // the cases that tell the readings apart are in the sample
    expect(seen[1]).toBeGreaterThan(0); expect(seen[2]).toBeGreaterThan(0); expect(seen[0]).toBeGreaterThan(0);
  });

  test("the commander alone payable is CAST by the plain step (unit 4.5e): the first turn with 4 mana is a play, every other turn has nothing payable, and the residual is empty", () => {
    // Until unit 4.5e this was residual (c), "the commander's own": a payable commander that nothing cast. The plain step now casts it, and a cast commander is on the battlefield, no longer a thing the turn could pay for.
    const cmd = card("Cmd 4", "Legendary Creature — Cat", 4, "{4}");
    const deck = [...forests(37), ...many(62, blank16)];
    const firstFour = new Map<number, number>();
    const r = sim(deck, { trials: 500, turns: 10, seed: 3, mulligan: false, commanders: [cmd], doNothing: "perGame", observe: (v) => { if (v.made >= 4 && !firstFour.has(v.trial)) firstFour.set(v.trial, v.turn); } });
    for (let k = 0; k < 500; k++) for (let T = 1; T <= 10; T++) expect(r.doNothingGames![T - 1]![k], `game ${k} T${T}`).toBe(firstFour.get(k) === T ? 0 : 1);
    expect(firstFour.size).toBeGreaterThan(300);
    expect(r.doNothing!.residual.every((n) => n === 0)).toBe(true);
    expect(r.doNothing!.residualCommander.every((n) => n === 0)).toBe(true);
  });

  test("protection is held whatever its type, and counted with the answers", () => {
    const equip = (i: number): DeckCard => card(`Ward 1 ${i}`, "Artifact — Equipment", 1, "{1}", { tags: manaTags([]) });
    const deck = [...forests(37), ...many(4, equip), ...many(58, blank16)];
    const names = new Set(Array.from({ length: 4 }, (_, i) => `Ward 1 ${i}`));
    const { wrong, seen } = codesOf(deck, 2, (v) => (count(v, "Ward 1") > 0 && v.made >= 1 ? 2 : 1), { extra: { protection: names, answers: new Set() } });
    expect(wrong).toEqual([]);
    expect(seen[2]).toBeGreaterThan(0);
  });

  test("a card whose cost is null is not payable", () => {
    const noCost = (i: number): DeckCard => card(`Nocost ${i}`, "Sorcery", 0);
    const { wrong, seen } = codesOf([...forests(37), ...many(62, noCost)], 0, () => 1);
    expect(wrong).toEqual([]);
    expect(seen[1]).toBeGreaterThan(0);
  });
});

describe("a ritual is not payable by itself (owner 2026-12-05: a ritual is used only when its mana is used)", () => {
  const ritual = (i: number): DeckCard => withLines(card(`Dark Ritual ${i}`, "Instant", 1, "{G}"), [ritualLine(["G"], 3)]);
  test("Dark Ritual alone in hand with lands on the board: series (a), never (c), and no policy gap named", () => {
    const deck = [...forests(37), ...many(62, ritual)];
    const r = sim(deck, { trials: 400, turns: 8, seed: 9, mulligan: false, doNothing: "perGame" });
    expect(identity(r, 400, 8)).toEqual([]);
    expect(r.doNothing!.residual.every((n) => n === 0)).toBe(true);
    expect(r.doNothingOther).toEqual([]);
    expect(r.doNothing!.nothingPayable[7]!).toBeGreaterThan(300);
  });
  test("a ritual that IS cast (it makes a spell payable) is a play, and the turn is not a violation", () => {
    // {G} for GGG, then a {3} spell with one land: payable only through the ritual
    const deck = [...forests(37), ...many(20, ritual), ...many(42, (i) => card(`Vanilla 4 ${i}`, "Sorcery", 4, "{4}"))];
    const r = sim(deck, { trials: 600, turns: 8, seed: 9, mulligan: false, doNothing: "perGame" });
    expect(identity(r, 600, 8)).toEqual([]);
    expect(r.plainCast![7]!.length).toBeGreaterThan(1);
  });
});

describe("a ritual that pays for something the plain step does not buy (spec D1 3.4, review of c88a1a8f)", () => {
  const you = { control: "you", token: null };
  const ritual = (i: number): DeckCard => withLines(card(`Dark Ritual ${i}`, "Instant", 1, "{G}"), [ritualLine(["G"], 3)]);
  const draw3 = (i: number): DeckCard => ({
    card: { name: `Draw3 ${i}`, typeLine: "Sorcery", oracleText: "", manaCost: "{3}", keywords: [], colors: [], manaValue: 3 } as never,
    tags: { abilities: [{ kind: "on-cast", effect: { kind: "draw-card", subject: you }, amount: "2", repeats: "once" }], characteristics: { types: ["sorcery"], subtypes: [], colors: [], identity: [], cmc: 3, power: null, toughness: null, token: false, keywords: [] } } as never,
  });
  const views = (deck: DeckCard[], commanders?: DeckCard[], seed = 7) => {
    const seen: { trial: number; turn: number; made: number; hand: string[]; cast: string[] }[] = [];
    const r = sim(deck, { trials: 600, turns: 4, seed, mulligan: false, doNothing: "perGame", ...(commanders ? { commanders } : {}), observe: (v) => seen.push({ trial: v.trial, turn: v.turn, made: v.made, hand: v.hand.map((c) => c.name), cast: v.commandersCast }) });
    return { r, seen };
  };
  test("Dark Ritual and a {3} draw spell with one land: nothing is cast, the draw step does not use ritual mana, so the turn is (c) and names the pair", () => {
    const { r, seen } = views([...forests(37), ...many(31, ritual), ...many(31, draw3)]);
    let n = 0;
    for (const v of seen) {
      if (v.made < 1 || v.made >= 3 || !v.hand.some((x) => x.startsWith("Dark Ritual")) || !v.hand.some((x) => x.startsWith("Draw3"))) continue;
      n++;
      expect(r.doNothingGames![v.turn - 1]![v.trial], `game ${v.trial} T${v.turn}`).toBe(3);
      expect(r.doNothingOther!.find((o) => o.trial === v.trial && o.turn === v.turn)!.cards.some((c) => /^Dark Ritual \d+ -> Draw3 \d+$/.test(c))).toBe(true);
    }
    expect(n).toBeGreaterThan(30);
    expect(identity(r, 600, 4)).toEqual([]);
  });
  test("Dark Ritual and a {4} commander with two lands: the ritual pays for it, the commander is cast (a play, code 0; unit 4.5e), and nothing is left in the residual", () => {
    const cmd = card("Cmd 4", "Legendary Creature — Cat", 4, "{4}");
    const { r, seen } = views([...forests(37), ...many(31, ritual), ...many(31, blank16)], [cmd], 11);
    let withR = 0, without = 0;
    for (const v of seen) {
      if (v.turn !== 2 || v.made !== 2) continue;
      // two rituals in hand pay the commander on turn 1 already (one Forest, two rituals: 1 + 2 + 2 mana), after which turn 2 has nothing payable
      if (seen.some((u) => u.trial === v.trial && u.turn === 1 && u.cast.length > 0)) continue;
      const code = r.doNothingGames![1]![v.trial]!;
      if (v.hand.some((x) => x.startsWith("Dark Ritual"))) { withR++; expect(code).toBe(0); } else { without++; expect(code).toBe(1); }
    }
    expect(withR).toBeGreaterThan(20);
    expect(without).toBeGreaterThan(5);
    expect(r.doNothing!.residualCommander[1]).toBe(0);
    expect(r.doNothing!.residual[1]).toBe(0);
    expect(r.doNothingOther!.filter((o) => o.turn === 2)).toEqual([]);
    expect(identity(r, 600, 4)).toEqual([]);
    // Seed 11, not the describe's 7 (E1b, per-game streams): a 31-ritual deck sometimes deals a game whose cast-set search alone takes seconds (the exponential hot spot of #1990's family; the event-engine spec's unit E2 closes #1990 as superseded). Measured on PR #2000: over 30 seeds x 600 games both stream schemes deal 38 games over 200 ms, so it is luck, not E1b; under per-game streams seed 7 deals one (7.5 s locally, a CI timeout on PR #2000) and seed 11 none (0.7 s locally). The 30 s timeout is the backstop if a later stream change deals such a game again. This test is about the ritual paying the commander, not about that search.
  }, 30_000);
});

describe("a creature that turns a gated source on is payable under the hold-up (calibration/draguns, game 295 T3)", () => {
  /** Deceptive Frostkite shape: {U}{U}, a creature. Under hold-up 2 and three Islands it is cast, because the hold-up is asked of the board AFTER it enters, where two sources gated on "a creature" make their mana. */
  const island = (i: number): DeckCard => card(`Island ${i}`, "Basic Land — Island", 0, undefined, {}, "");
  const gateRock = (i: number): DeckCard => withLines(card(`Gate Rock ${i}`, "Artifact", 0, "{0}"), [tapFor(["C"], { gate: parseGate("you control a creature") })]);
  const kite = (i: number): DeckCard => card(`Frostkite ${i}`, "Creature — Bird", 2, "{U}{U}");
  test("the plain step casts it with the hold-up met only by the gated sources it turns on, and the counter reads it payable: no violation", () => {
    const deck = [...many(24, (i) => ({ ...island(i), card: { ...island(i).card, producedMana: ["U"] } as never })), ...many(2, gateRock), ...many(8, kite), ...many(65, blank16)];
    const seen: { trial: number; turn: number; made: number; hand: string[] }[] = [];
    const r = sim(deck, { trials: 1500, turns: 6, seed: 12, mulligan: false, holdUp: 2, doNothing: "perGame", observe: (v) => seen.push({ trial: v.trial, turn: v.turn, made: v.made, hand: v.hand.map((c) => c.name) }) });
    expect(identity(r, 1500, 6)).toEqual([]);
    // the case itself: a Frostkite in hand with only the Islands' two or three mana, cast anyway
    let n = 0;
    for (const v of seen) if (v.made >= 2 && v.made <= 3 && v.hand.some((x) => x.startsWith("Frostkite")) && r.doNothingGames![v.turn - 1]![v.trial] === 0) n++;
    expect(n, "a game where hold-up 2 was met by the gate the creature opens").toBeGreaterThan(0);
  });
});

describe("a COMMANDER whose permanent turns a gated source on is payable under the hold-up, like a plain spell (unit 4.5e review)", () => {
  const island = (i: number): DeckCard => ({ ...card(`Island ${i}`, "Basic Land — Island", 0, undefined, {}, ""), card: { ...card(`Island ${i}`, "Basic Land — Island", 0).card, producedMana: ["U"] } as never });
  const gateRock = (i: number): DeckCard => withLines(card(`Gate Rock ${i}`, "Artifact", 0, "{0}"), [tapFor(["C"], { gate: parseGate("you control a creature") })]);
  const cmd = card("Kite Cmd", "Legendary Creature — Bird", 2, "{U}{U}");
  const ritual = (i: number): DeckCard => withLines(card(`Dark Ritual ${i}`, "Instant", 1, "{U}"), [ritualLine(["U"], 3)]);
  /** The gated source as a LAND, so it is no card of C(T): the accelerant step casts a gated rock before the hand is observed, and that would make the count of cards at the open unreadable. */
  const gateLand = (i: number): DeckCard => withLines(card(`Gate Land ${i}`, "Land", 0), [tapFor(["C"], { gate: parseGate("you control a creature") })]);
  const deckOf = (rituals: number, gate: (i: number) => DeckCard = gateRock): DeckCard[] => [...many(24, island), ...many(2, gate), ...many(rituals, ritual), ...many(73 - rituals, blank16)];
  test("hold-up 2: the plain step casts it with the hold-up met by the gate it opens, and the turn is a play, never residual (c): reverting the commander's perm in `payableAtOpen` fails this", () => {
    const seen: { trial: number; turn: number; made: number }[] = [];
    const r = sim(deckOf(0), { trials: 1500, turns: 6, seed: 12, mulligan: false, holdUp: 2, doNothing: "perGame", commanders: [cmd], observe: (v) => seen.push({ trial: v.trial, turn: v.turn, made: v.made }) });
    expect(identity(r, 1500, 6)).toEqual([]);
    expect(r.doNothing!.residual.every((n) => n === 0)).toBe(true);
    expect(r.doNothing!.residualCommander.every((n) => n === 0)).toBe(true);
    // the case itself: only the Islands' two or three mana, and the commander cast anyway
    let n = 0;
    for (const v of seen) if (v.made >= 2 && v.made <= 3 && r.doNothingGames![v.turn - 1]![v.trial] === 0) n++;
    expect(n, "a game where hold-up 2 was met by the gate the commander opens").toBeGreaterThan(0);
  });
  test("with a ritual that reaches it, the commander is one card of C(T), not two (the ritual branch asks the same perm as the first)", () => {
    const seen: { trial: number; turn: number; made: number; rocks: number; ritual: boolean; cast: string[] }[] = [];
    const r = sim(deckOf(12, gateLand), { trials: 1500, turns: 6, seed: 12, mulligan: false, holdUp: 2, doNothing: "perGame", landsInHand: "perGame", commanders: [cmd],
      observe: (v) => { seen.push({ trial: v.trial, turn: v.turn, made: v.made, rocks: v.hand.filter((c) => c.name.startsWith("Gate Rock")).length, ritual: v.hand.some((c) => c.name.startsWith("Dark Ritual")), cast: v.commandersCast }); } });
    let withRitual = 0;
    for (const v of seen) {
      if (seen.some((u) => u.trial === v.trial && u.turn < v.turn && u.cast.length > 0)) continue;
      const c = r.landsInHandGames!.castable[v.turn - 1]![v.trial]!;
      expect(c, `game ${v.trial} T${v.turn}`).toBeLessThanOrEqual(1);
      if (v.ritual && c === 1) withRitual++;
    }
    expect(withRitual).toBeGreaterThan(0);
  });
});

describe("a ritual's mana for an investment, and chains of rituals (review of 73b2ccf5)", () => {
  const ritual = (i: number): DeckCard => withLines(card(`Dark Ritual ${i}`, "Instant", 1, "{G}"), [ritualLine(["G"], 3)]);
  const you = { control: "you", token: null };
  const drawN = (i: number): DeckCard => ({
    card: { name: `Draw5 ${i}`, typeLine: "Sorcery", oracleText: "", manaCost: "{5}", keywords: [], colors: [], manaValue: 5 } as never,
    tags: { abilities: [{ kind: "on-cast", effect: { kind: "draw-card", subject: you }, amount: "2", repeats: "once" }], characteristics: { types: ["sorcery"], subtypes: [], colors: [], identity: [], cmc: 5, power: null, toughness: null, token: false, keywords: [] } } as never,
  });
  test("Incubation Druid's Adapt ({3}{G}{G}) is one mana short on a board of three Forests and the Druid; a net-gain ritual of the right colour would pay it, the investment step pays from the board alone: (c), named", () => {
    const hit = (goldfishCards as unknown as DeckCard[]).find((c) => c.card.name === "Incubation Druid");
    expect(hit).toBeDefined();
    const druid = (i: number): DeckCard => { const d = structuredClone(hit!); d.card.name = `Incubation Druid ${i}`; return d; };
    const deck = [...forests(40), ...many(12, druid), ...many(10, ritual), ...many(37, blank16)];
    const r = sim(deck, { trials: 2500, turns: 8, seed: 21, mulligan: false, doNothing: "perGame" });
    expect(identity(r, 2500, 8)).toEqual([]);
    const named = r.doNothingOther!.flatMap((o) => o.cards).filter((c) => /^Dark Ritual \d+ -> Incubation Druid \d+ \(investment\)$/.test(c));
    expect(named.length).toBeGreaterThan(0);
    // 30 s: 2,500 games take ~2 s locally and 5.9 s on a loaded CI runner (PR #2000), over the 5 s default.
  }, 30_000);
  test("two Dark Rituals and a {5} draw spell with one Swamp: neither ritual alone pays {5}, the two together do (a chain the plain step would also search): (c), both named", () => {
    const swamp = (i: number): DeckCard => card(`Forest ${i}`, "Basic Land — Forest", 0);
    const deck = [...many(37, swamp), ...many(31, ritual), ...many(31, drawN)];
    const seen: { trial: number; turn: number; made: number; rit: number; draw: number }[] = [];
    const r = sim(deck, { trials: 1500, turns: 2, seed: 7, mulligan: false, doNothing: "perGame", observe: (v) => seen.push({ trial: v.trial, turn: v.turn, made: v.made, rit: v.hand.filter((c) => c.name.startsWith("Dark Ritual")).length, draw: v.hand.filter((c) => c.name.startsWith("Draw5")).length }) });
    let two = 0;
    for (const v of seen) {
      if (v.turn !== 1 || v.made !== 1 || v.rit < 2 || v.draw < 1) continue;
      two++;
      expect(r.doNothingGames![0]![v.trial], `game ${v.trial}`).toBe(3);
      expect(r.doNothingOther!.find((o) => o.trial === v.trial && o.turn === 1)!.cards.some((c) => /^Dark Ritual \d+ \+ Dark Ritual \d+ -> Draw5 \d+$/.test(c))).toBe(true);
    }
    expect(two).toBeGreaterThan(3);
    expect(identity(r, 1500, 2)).toEqual([]);
  });
});

describe("a card that costs nothing", () => {
  test("a free plain spell is payable whatever the reserve (it spends nothing) and is cast: no violation under hold-up 2", () => {
    const free = (i: number): DeckCard => card(`Free 0 ${i}`, "Artifact", 0, "{0}");
    const r = sim([...forests(37), ...many(62, free)], { trials: 300, turns: 6, seed: 4, mulligan: false, holdUp: 2, doNothing: "perGame" });
    expect(identity(r, 300, 6)).toEqual([]);
    expect(r.doNothing!.nothingPayable[5]!, "a game that drew a land and holds no free spell has nothing to pay, the rest cast one").toBeLessThan(200);
  });
  test("a free ACCELERANT is cast under hold-up 2 on turn 1, like the plain step's free spell: the reserve cannot stop a cost of nothing", () => {
    const mox = (i: number): DeckCard => withTap(card(`Mox ${i}`, "Artifact", 0, "{0}"), ["G"]);
    const deck = [...forests(37), ...many(62, mox)];
    const r = sim(deck, { trials: 300, turns: 4, seed: 4, mulligan: false, holdUp: 2, doNothing: "perGame" });
    expect(identity(r, 300, 4)).toEqual([]);
    expect(r.doNothingOther).toEqual([]);
    // a Mox in hand on T1 is cast: its mana is in T1's board (a land and at least one Mox), and the turn is a play
    expect(r.manaAt[0]!.filter((m) => m >= 2).length).toBeGreaterThan(100);
    for (let k = 0; k < 300; k++) if (r.manaAt[0]![k]! >= 2) expect(r.doNothingGames![0]![k]).toBe(0);
  });
});

// ---- byte identity ------------------------------------------------------------------------------------------------------------------------------------------------

describe("byte identity: the option only counts", () => {
  const cmd = card("Atlas", "Legendary Creature — Cat", 3, "{3}");
  const DECK = [...forests(36), ...many(20, (i) => card(`Bear ${i}`, "Creature — Bear", 2, "{1}{G}")), ...many(5, answer), ...many(20, blank16)];
  const flat = (r: LegacyResult): string => JSON.stringify(Object.entries(r).map(([k, v]) => [k, v instanceof Map ? [...v] : v]));
  const strip = (r: LegacyResult): LegacyResult => { const { doNothing: _a, doNothingGames: _b, doNothingPayable: _c, doNothingHeld: _e, doNothingOther: _d, ...rest } = r; return rest as LegacyResult; };
  test.each([{ name: "the no-opponents preset", preset: true }, { name: "the preset's own options plus holdUp 2", preset: true, holdUp: 2 }])("$name: on against off, every other field identical", ({ holdUp }) => {
    const h = answerNames(DECK);
    const { doNothing: _d, ...preset } = noOpponentsOptions({ answers: h.answers, protection: h.protection, clauses: false });
    const call = (extra: Partial<LegacyOptions>) => simulateLegacy(DECK, { trials: 400, turns: 10, seed: 99, alsoPrice: [cmd], ...(holdUp ? { holdUp } : {}), ...preset, ...extra });
    const off = call({});
    expect("doNothing" in off).toBe(false);
    for (const mode of ["histogram", "perGame"] as const) {
      const on = call({ doNothing: mode });
      expect(on.doNothing).toBeDefined();
      expect(("doNothingGames" in on)).toBe(mode === "perGame");
      expect(flat(strip(on))).toBe(flat(off));
    }
  });
  test("the entry turns it on with the preset", () => {
    const h = answerNames(DECK);
    expect(noOpponentsOptions({ answers: h.answers, protection: h.protection })).toMatchObject({ doNothing: "histogram" });
    expect(noOpponentsOptions({ answers: h.answers, protection: h.protection, doNothing: "perGame" })).toMatchObject({ doNothing: "perGame" });
  });
});
