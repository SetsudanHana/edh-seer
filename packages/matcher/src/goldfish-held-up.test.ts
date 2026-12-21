import { describe, expect, test } from "vitest";
import type { CardTags } from "@edh-seer/tagger";
import type { DeckCard } from "./types.js";
import { answerNames } from "./sim/held-answers.js";
import { exactDoNothing, heldUpCellsOver, heldUpClosedForm } from "./goldfish-plain-dp.js";
import { noOpponentsOptions } from "./sim/entry.js";
import { manaTags, ritualLine, withLines } from "./mana-test-support.js";
import goldfishCards from "./fixtures/goldfish-cards.json" with { type: "json" };
import { simulate } from "./goldfish.js";
import { heldUpCheck } from "./sim/engine/legacy-support.js";
import { simulateLegacy, type LegacyOptions, type LegacyResult } from "./sim/engine/legacy.js";

/** REBUILD UNIT 4.5 (#1975; spec D1 3.5): interaction held with mana up at the end of your own turn. F1 is a closed form and F2 an exact dynamic programme (spec D1 1.2, 1.3); every `simulate` call of F1 and F2 is ONE call per test, 20,000 trials, T1-T8. */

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
const SYN_A = [...forests(37), ...many(10, answer), ...many(52, blank16)];
const SYN_VA = [...forests(37), ...many(10, answer), ...many(52, vanilla)];
/** H1: the hold-up arm is `"held"` (the cheapest held instant the untapped board can pay), no longer a fixed 2. */
const ARMS: { arm: string; holdUp: number | "held" }[] = [{ arm: "greedy", holdUp: 0 }, { arm: "hold-up", holdUp: "held" }];
const CONFIRM = "run `npx tsx packages/instruments/src/sim-dp-confirm.ts` (S2 at 80,000) before reading this as a failure";

/** The no-opponents preset the entry turns on, with the held-with-mana-up counter; the answer kinds are read from the deck as the entry's caller reads them. */
const sim = (deck: DeckCard[], o: Partial<LegacyOptions> & { commanders?: DeckCard[] }): LegacyResult => {
  const { commanders, ...rest } = o;
  const h = answerNames([...(commanders ?? []), ...deck]);
  return simulateLegacy(deck, { ...noOpponentsOptions({ answers: h.answers, protection: h.protection, clauses: false }), ...(commanders ? { alsoPrice: commanders } : {}), ...rest } as LegacyOptions);
};

// D1 3.5 F1 (SYN-A), H1: KEPT UNCHANGED, re-run against "held". Nothing but an Answer 2 is payable (a Blank 16 never is) and answers are never cast, so no non-held payment is made and both arms still agree with the closed form.
describe.each(ARMS)("F1: SYN-A against the closed form, $arm", ({ holdUp }) => {
  test("mulligan off, T1..T8, within 1 pp at 20,000 on S1", () => {
    const exact = heldUpClosedForm(8);
    const r = sim(SYN_A, { trials: 20_000, turns: 8, seed: S1, holdUp, mulligan: false });
    expect(heldUpCellsOver(r.heldManaUp!.answer, 20_000, exact, LINE), `over 1 pp on S1 at 20,000: ${CONFIRM}`).toEqual([]);
    expect(exact[0]).toBe(0);
    expect(exact[7]!).toBeGreaterThan(0.5);
    expect(r.heldManaUp!.answer[0]).toBe(0);
    expect(r.heldManaUp!.protection.every((n) => n === 0)).toBe(true);
  }, 60_000);
});

// D1 3.5 F2 (SYN-VA), H1: RE-DERIVED as the 3.4 F2 programme (spec 6.1: "by D1's own definition it is the 3.4 programme"). The programme is written out in `goldfish-do-nothing.test.ts` above F2 and is `exactDoNothing({ holdUp: "held", ... }).heldManaUp`:
// answers IN HAND are tracked, spendable = lands - 2 * [an Answer in hand and two lands untapped], and held with mana up is read at the end of the turn after the cleanup: an Answer still in hand and lp - 3 * (Vanillas cast) >= 2. History differs from hold-up 2: on turns with reserve 0 the arm cast more, which changes the cleanup's discards.
describe.each(ARMS)("F2: SYN-VA against the exact DP, $arm", ({ holdUp }) => {
  test("mulligan off, T1..T8, within 1 pp at 20,000 on S1", () => {
    const exact = exactDoNothing({ holdUp, turns: 8, answers: true, mulligan: false }).heldManaUp;
    const r = sim(SYN_VA, { trials: 20_000, turns: 8, seed: S1, holdUp, mulligan: false });
    expect(heldUpCellsOver(r.heldManaUp!.answer, 20_000, exact, LINE), `over 1 pp on S1 at 20,000: ${CONFIRM}`).toEqual([]);
    expect(Math.max(...exact)).toBeGreaterThan(0.1);
  }, 60_000);
  test("the two arms have different exact curves", () => {
    const g = exactDoNothing({ holdUp: 0, turns: 8, answers: true, mulligan: false }).heldManaUp;
    const h = exactDoNothing({ holdUp, turns: 8, answers: true, mulligan: false }).heldManaUp;
    if (holdUp === 0) { expect(h).toEqual(g); return; }
    expect(Math.max(...g.map((x, i) => Math.abs(x - h[i]!)))).toBeGreaterThan(0.02);
  });
});

describe("F2 (H1): what the re-derived DP can and cannot tell apart", () => {
  // FINDING (H1, task 3): 3.5 F2's QUANTITY does not tell hold-up 2 from "held" on SYN-VA. Held with mana up at the end of the turn is P(an Answer is in hand AND lp - 3 * cast >= 2). With an Answer in hand and lp >= 2 both arms keep {2} (held: the Answer's cost; hold-up 2: always), so
  // cast <= floor((lp - 2) / 3) in both and lp - 3 * cast >= 2 holds in every such game; the quantity reduces to P(an Answer in hand after the cleanup AND lp >= 2), which the earlier turns' extra casts under reserve 0 do not move (the DP's two curves agree to 1e-15 on both mulligan arms).
  // The history effect the spec expected (revision 3's "its reserve was 2 under both rules does not hold") is real for 3.4 F2's series (a) and (b), which DO tell the arms apart (goldfish-do-nothing.test.ts), and absent here. This test pins the fact, so a change in either DP that breaks it is seen, and checks that the curve still discriminates against GREEDY.
  test("the held DP and the hold-up 2 DP give the same held-with-mana-up curve, mulligan off and on; greedy's differs", () => {
    for (const mulligan of [false, true]) {
      const h = exactDoNothing({ holdUp: "held", turns: 8, answers: true, mulligan }).heldManaUp, t = exactDoNothing({ holdUp: 2, turns: 8, answers: true, mulligan }).heldManaUp, g = exactDoNothing({ holdUp: 0, turns: 8, answers: true, mulligan }).heldManaUp;
      h.forEach((x, i) => expect(x).toBeCloseTo(t[i]!, 12));
      expect(Math.max(...g.map((x, i) => Math.abs(x - h[i]!)))).toBeGreaterThan(0.2);
    }
  });
  test("the held DP is over 1 pp from a GREEDY sim at some turn (it discriminates against greedy), and within 1 pp of the held sim", () => {
    const held = exactDoNothing({ holdUp: "held", turns: 8, answers: true, mulligan: false }).heldManaUp;
    const simGreedy = sim(SYN_VA, { trials: 20_000, turns: 8, seed: S1, holdUp: 0, mulligan: false }), simTwo = sim(SYN_VA, { trials: 20_000, turns: 8, seed: S1, holdUp: 2, mulligan: false });
    expect(heldUpCellsOver(simGreedy.heldManaUp!.answer, 20_000, held, LINE).length).toBeGreaterThan(0);
    // the numeric arm agrees with the same curve (the pin above, seen through the sim)
    expect(heldUpCellsOver(simTwo.heldManaUp!.answer, 20_000, held, LINE)).toEqual([]);
  }, 60_000);
});

describe("the closed form and the DP are distributions", () => {
  test("H is in [0, 1] and rises with T; the DP's curve is in [0, 1]", () => {
    const h = heldUpClosedForm(15);
    h.forEach((p, i) => { expect(p).toBeGreaterThanOrEqual(0); expect(p).toBeLessThanOrEqual(1); if (i > 1) expect(p).toBeGreaterThanOrEqual(h[i - 1]! - 1e-12); });
    for (const holdUp of [0, 2, "held" as const]) for (const p of exactDoNothing({ holdUp, turns: 8, answers: true, mulligan: false }).heldManaUp) { expect(p).toBeGreaterThanOrEqual(0); expect(p).toBeLessThanOrEqual(1); }
    expect(exactDoNothing({ holdUp: 0, turns: 8, answers: false, mulligan: false }).heldManaUp.every((p) => p === 0)).toBe(true);
  });
});

// ---- the identity, per game -----------------------------------------------------------------------------------------------------------------------------------

/** The identity checks of D1 3.5, on one result with per-game values. Returns the violations. */
function identity(r: LegacyResult, trials: number, turns: number): string[] {
  const out: string[] = [];
  const hm = r.heldManaUp!, g = r.heldManaUpGames!, codes = r.doNothingGames!, bits = r.doNothingHeld!;
  for (let T = 1; T <= turns; T++) {
    let a = 0, p = 0;
    const ac: number[] = [], pc: number[] = [];
    for (let k = 0; k < trials; k++) {
      const fa = g.answer[T - 1]![k]!, fp = g.protection[T - 1]![k]!, na = g.answerCount[T - 1]![k]!, np = g.protectionCount[T - 1]![k]!;
      const ia = g.answerInHand[T - 1]![k]!, ip = g.protectionInHand[T - 1]![k]!;
      if ((na >= 1) !== (fa === 1)) out.push(`T${T} game ${k}: answer count ${na} and flag ${fa}`);
      if ((np >= 1) !== (fp === 1)) out.push(`T${T} game ${k}: protection count ${np} and flag ${fp}`);
      if (fa === 1 && ia === 0) out.push(`T${T} game ${k}: held with mana up with no answer in hand`);
      if (fp === 1 && ip === 0) out.push(`T${T} game ${k}: held with mana up with no protection in hand`);
      if (na > ia || np > ip) out.push(`T${T} game ${k}: payable ${na}/${np} above in hand ${ia}/${ip}`);
      const code = codes[T - 1]![k]!, b = bits[T - 1]![k]!;
      if (code === 2) {
        if (b === 0) out.push(`T${T} game ${k}: series (b) with nothing held payable at open`);
        // bits 4 and 8: payable at open on the untapped permanents alone (landfall mana floats and is gone by the end); bits 1 and 2 count it
        // PER CARD: a card payable at open on standing mana that is still in hand after the cleanup (`standingKept`) must be counted, whatever else the cut took
        if ((g.standingKept[T - 1]![k]! & 1) !== 0 && fa !== 1) out.push(`T${T} game ${k}: series (b), an answer payable at open on standing mana survived the cleanup, not held with mana up`);
        if ((g.standingKept[T - 1]![k]! & 2) !== 0 && fp !== 1) out.push(`T${T} game ${k}: series (b), protection payable at open on standing mana survived the cleanup, not held with mana up`);
      }
      a += fa; p += fp;
      ac[na] = (ac[na] ?? 0) + 1; pc[np] = (pc[np] ?? 0) + 1;
    }
    if (a !== hm.answer[T - 1] || p !== hm.protection[T - 1]) out.push(`T${T}: histogram ${hm.answer[T - 1]}/${hm.protection[T - 1]} against the games ${a}/${p}`);
    if (JSON.stringify(Array.from(ac, (n) => n ?? 0)) !== JSON.stringify(hm.answerCount[T - 1])) out.push(`T${T}: answerCount ${JSON.stringify(hm.answerCount[T - 1])} against the games`);
    if (JSON.stringify(Array.from(pc, (n) => n ?? 0)) !== JSON.stringify(hm.protectionCount[T - 1])) out.push(`T${T}: protectionCount ${JSON.stringify(hm.protectionCount[T - 1])} against the games`);
    if (hm.answerCount[T - 1]!.reduce((x, y) => x + y, 0) !== trials) out.push(`T${T}: answerCount does not sum to the trials`);
    if (hm.answerCount[T - 1]!.slice(1).reduce((x, y) => x + y, 0) !== hm.answer[T - 1]) out.push(`T${T}: answerCount[1..] is not the answer count`);
  }
  return out;
}

describe("identity per game on small decks", () => {
  const cmd = card("Cmd 4", "Legendary Creature — Cat", 4, "{4}");
  const ward = (i: number): DeckCard => card(`Ward 1 ${i}`, "Instant", 1, "{1}", { tags: manaTags([]) });
  const decks: { name: string; deck: DeckCard[]; commanders?: DeckCard[]; extra?: Partial<LegacyOptions> }[] = [
    { name: "SYN-A", deck: SYN_A },
    { name: "SYN-VA", deck: SYN_VA },
    { name: "SYN-CMD", deck: [...forests(37), ...many(62, blank16)], commanders: [cmd] },
    { name: "protection and answers", deck: [...forests(37), ...many(5, answer), ...many(4, ward), ...many(53, vanilla)], extra: { protection: new Set(Array.from({ length: 4 }, (_, i) => `Ward 1 ${i}`)), answers: new Set(Array.from({ length: 5 }, (_, i) => `Answer 2 ${i}`)) } },
  ];
  test.each(decks.flatMap((d) => [0, 2, "held" as const].flatMap((holdUp) => [true, false].map((mulligan) => ({ ...d, holdUp, mulligan })))))("$name holdUp $holdUp mulligan $mulligan: 600 games, T1-T15", ({ deck, commanders, extra, holdUp, mulligan }) => {
    const r = sim(deck, { trials: 600, turns: 15, seed: 5, holdUp, ...(mulligan ? {} : { mulligan: false }), heldManaUp: "perGame", doNothing: "perGame", ...(commanders ? { commanders } : {}), ...(extra ?? {}) });
    expect(identity(r, 600, 15)).toEqual([]);
    // the deck has something to say
    if (deck !== decks[2]!.deck) expect(r.heldManaUp!.answer.some((n) => n > 0) || r.heldManaUp!.protection.some((n) => n > 0)).toBe(true);
  });
  test("a held answer the cleanup cuts is gone: an answer that is the costliest nonland is cut first, series (b) is not a violation, and the cut is counted", () => {
    const a3 = (i: number): DeckCard => card(`Answer 3 ${i}`, "Instant", 3, "{3}", { tags: REMOVAL }, "Exile target creature.");
    const white = (i: number): DeckCard => card(`White 2 ${i}`, "Sorcery", 2, "{1}{W}");
    const deck = [...forests(12), ...many(14, a3), ...many(73, white)];
    const r = sim(deck, { trials: 600, turns: 14, seed: 5, holdUp: 0, mulligan: false, heldManaUp: "perGame", doNothing: "perGame" });
    expect(identity(r, 600, 14)).toEqual([]);
    // a game-turn where an answer was payable at open on standing mana, the turn did nothing, and the answer did not survive the cut: the case the per-card rule excuses
    let cutAway = 0;
    for (let T = 1; T <= 14; T++) for (let k = 0; k < 600; k++) if (r.doNothingGames![T - 1]![k] === 2 && (r.doNothingHeld![T - 1]![k]! & 4) !== 0 && r.heldManaUp!.answer[T - 1] !== undefined && r.heldManaUpGames!.answer[T - 1]![k] === 0) cutAway++;
    expect(cutAway, "the cleanup cut a payable answer").toBeGreaterThan(0);
    for (let T = 1; T <= 14; T++) for (const n of r.heldManaUpGames!.answerInHand[T - 1]!) expect(n).toBeLessThanOrEqual(7);
  });
  test("the protection series is separate: a protection-only deck has answer 0 everywhere", () => {
    const d = decks[3]!;
    const r = sim(d.deck, { trials: 400, turns: 8, seed: 5, mulligan: false, ...d.extra!, answers: new Set() });
    expect(r.heldManaUp!.answer.every((n) => n === 0)).toBe(true);
    expect(r.heldManaUp!.protection.some((n) => n > 0)).toBe(true);
  });
});

// ---- what a turn ends with, read from the game's own hand ---------------------------------------------------------------------------------------------------------

describe("the edge cases", () => {
  const countOf = (deck: DeckCard[], o: Partial<LegacyOptions> = {}): LegacyResult => sim(deck, { trials: 300, turns: 6, seed: 9, mulligan: false, holdUp: 0, heldManaUp: "perGame", ...o });

  test("an answer whose cost is null (no mana cost) is never payable, though it is in hand", () => {
    const free = (i: number): DeckCard => card(`Answer NoCost ${i}`, "Instant", 0, undefined, { tags: REMOVAL });
    const deck = [...forests(37), ...many(10, free), ...many(52, blank16)];
    const r = countOf(deck);
    expect(r.heldManaUp!.answer.every((n) => n === 0)).toBe(true);
    expect(r.heldManaUpGames!.answerInHand[6 - 1]!.some((n) => n > 0)).toBe(true);
  });
  test("an {X} answer is priced (the fork folds xAsOne in) at X = 1, in colour: {X}{G} is payable from two Forests, {X}{U} from none", () => {
    const xg = (i: number): DeckCard => card(`Answer XG ${i}`, "Instant", 1, "{X}{G}", { tags: REMOVAL });
    const xu = (i: number): DeckCard => card(`Answer XU ${i}`, "Instant", 1, "{X}{U}", { tags: REMOVAL });
    const g = countOf([...forests(37), ...many(10, xg), ...many(52, blank16)]);
    const u = countOf([...forests(37), ...many(10, xu), ...many(52, blank16)]);
    const shares = g.heldManaUp!.answer.map((n) => n / 300);
    expect(g.heldManaUp!.answer[0]).toBe(0);
    expect(shares[5]!).toBeGreaterThan(0.3);
    expect(u.heldManaUp!.answer.every((n) => n === 0)).toBe(true);
  });
  test("a permanent in `answers` is cast as a permanent: it is never held, never counted", () => {
    const creature = (i: number): DeckCard => card(`Answer Creature ${i}`, "Creature — Bear", 2, "{2}", { tags: REMOVAL });
    const deck = [...forests(37), ...many(10, creature), ...many(52, blank16)];
    const r = countOf(deck, { answers: new Set(deck.filter((c) => c.card.name.startsWith("Answer")).map((c) => c.card.name)), protection: new Set() });
    expect(r.heldManaUp!.answer.every((n) => n === 0)).toBe(true);
    expect(r.heldManaUpGames!.answerInHand.every((row) => row.every((n) => n === 0))).toBe(true);
  });
  test("the commander is in the command zone: not in hand, not counted", () => {
    const cmdAnswer = card("Cmd Answer", "Legendary Instant", 2, "{2}", { tags: REMOVAL });
    const r = sim([...forests(37), ...many(62, blank16)], { trials: 200, turns: 6, seed: 9, mulligan: false, heldManaUp: "perGame", commanders: [cmdAnswer], answers: new Set(["Cmd Answer"]) });
    expect(r.heldManaUp!.answer.every((n) => n === 0)).toBe(true);
    expect(r.heldManaUpGames!.answerInHand.every((row) => row.every((n) => n === 0))).toBe(true);
  });
  test("a free answer ({0}) is payable on any board, from T1", () => {
    const free = (i: number): DeckCard => card(`Answer 0 ${i}`, "Instant", 0, "{0}", { tags: REMOVAL });
    const r = countOf([...forests(37), ...many(30, free), ...many(32, blank16)]);
    const g = r.heldManaUpGames!;
    for (let k = 0; k < 300; k++) expect(g.answer[0]![k]).toBe(g.answerInHand[0]![k]! > 0 ? 1 : 0);
    expect(r.heldManaUp!.answer[0]).toBeGreaterThan(200);
  });
});

// ---- byte identity ------------------------------------------------------------------------------------------------------------------------------------------------

describe("byte identity: the option only counts", () => {
  const cmd = card("Atlas", "Legendary Creature — Cat", 3, "{3}");
  const DECK = [...forests(36), ...many(20, (i) => card(`Bear ${i}`, "Creature — Bear", 2, "{1}{G}")), ...many(5, answer), ...many(20, blank16)];
  const flat = (r: LegacyResult): string => JSON.stringify(Object.entries(r).map(([k, v]) => [k, v instanceof Map ? [...v] : v]));
  const strip = (r: LegacyResult): LegacyResult => { const { heldManaUp: _a, heldManaUpGames: _b, ...rest } = r; return rest as LegacyResult; };
  test.each([{ name: "the preset, holdUp 0", holdUp: 0 }, { name: "the preset, holdUp 2", holdUp: 2 }])("$name: on against off, every other field identical", ({ holdUp }) => {
    const h = answerNames(DECK);
    const { heldManaUp: _h, ...preset } = noOpponentsOptions({ answers: h.answers, protection: h.protection, clauses: false });
    const call = (extra: Partial<LegacyOptions>) => simulateLegacy(DECK, { trials: 400, turns: 10, seed: 99, alsoPrice: [cmd], holdUp, ...preset, ...extra });
    const off = call({});
    expect("heldManaUp" in off).toBe(false);
    for (const mode of ["histogram", "perGame"] as const) {
      const on = call({ heldManaUp: mode });
      expect(on.heldManaUp).toBeDefined();
      expect("heldManaUpGames" in on).toBe(mode === "perGame");
      expect(flat(strip(on))).toBe(flat(off));
    }
  });
  test("every option off with combatTo: the frozen call carries no heldManaUp field, and is the same as ever", () => {
    const a = simulate(DECK, { trials: 100, turns: 6, seed: 4, combatTo: 12, alsoPrice: [cmd] });
    const b = simulate(DECK, { trials: 100, turns: 6, seed: 4, combatTo: 12, alsoPrice: [cmd] });
    expect(flat(a)).toBe(flat(b));
    expect("heldManaUp" in a).toBe(false);
  });
  test("the entry turns it on with the preset", () => {
    const h = answerNames(DECK);
    expect(noOpponentsOptions({ answers: h.answers, protection: h.protection })).toMatchObject({ heldManaUp: "histogram" });
    expect(noOpponentsOptions({ answers: h.answers, protection: h.protection, heldManaUp: "perGame" })).toMatchObject({ heldManaUp: "perGame" });
  });
});

// ---- the hand the turn ends with: the end-step draw, then the cleanup discard ------------------------------------------------------------------------------------

describe("the hand counted is the hand the next cleanup makes (CR 513, 514.1)", () => {
  const you = { control: "you", token: null };
  const endEngine = (i: number): DeckCard => card(`End Engine ${i}`, "Enchantment", 0, "{0}", { tags: { abilities: [{ kind: "triggered", trigger: { verbs: ["end-step"], subject: you }, effect: { kind: "draw-card", subject: you }, amount: "1", repeats: "per-cycle" }], characteristics: { types: ["enchantment"], subtypes: [], colors: [], identity: [], cmc: 0, power: null, toughness: null, token: false, keywords: [] } } as never });
  /** Few lands and many cards that are never cast, so the hand outgrows seven; end-step engines, so cards arrive in the end step. The hook compares, in the game itself, the counted hand with the one the next cleanup leaves, and throws on any difference. */
  const DECK = [...forests(16), ...many(3, endEngine), ...many(10, answer), ...many(71, blank16)];
  const run = (): { cleanups: number; peeked: number; discarded: number } => {
    heldUpCheck.on = true; heldUpCheck.cleanups = 0; heldUpCheck.peeked = 0; heldUpCheck.discarded = 0;
    try { sim(DECK, { trials: 400, turns: 12, seed: 8, mulligan: false, holdUp: 0, heldManaUp: "perGame" }); return { cleanups: heldUpCheck.cleanups, peeked: heldUpCheck.peeked, discarded: heldUpCheck.discarded }; } finally { heldUpCheck.on = false; }
  };
  test("the counted hand is, card for card, the real hand after the next cleanup, in games that draw in the end step and discard", () => {
    const r = run();
    expect(r.cleanups).toBeGreaterThan(1000);
    expect(r.peeked, "end-step cards were counted").toBeGreaterThan(300);
    expect(r.discarded, "the cut to seven removed cards the count must not see").toBeGreaterThan(300);
  });
  test("the count reads the hand after the cut to seven: never more than seven held cards in a hand of answers and vanillas", () => {
    const deck = [...forests(8), ...many(40, answer), ...many(51, vanilla)];
    const r = sim(deck, { trials: 300, turns: 10, seed: 2, mulligan: false, holdUp: 0, heldManaUp: "perGame" });
    for (let T = 1; T <= 10; T++) for (const n of r.heldManaUpGames!.answerInHand[T - 1]!) expect(n).toBeLessThanOrEqual(7);
  });
});


// ---- floating mana is gone at the end of the turn (CR 106.4) -----------------------------------------------------------------------------------------------------

describe("floating mana pays no answer at the end of the turn", () => {
  const real = (name: string): DeckCard => (goldfishCards as unknown as DeckCard[]).find((c) => c.card.name === name)!;
  const answerN = (cost: number) => (i: number): DeckCard => card(`Answer ${cost} ${i}`, "Instant", cost, `{${cost}}`, { tags: REMOVAL }, "Exile target creature.");
  const named = (c: DeckCard, n: number): DeckCard[] => many(n, (i) => ({ ...structuredClone(c), card: { ...c.card, name: `${c.card.name} ${i}` } }));
  interface Row { lands: number; pool: number; made: number }
  type Watched = { r: LegacyResult; rows: Map<string, Row> };
  /** One call with the independent hook on (`heldUpCheck` sums the standing mana from the game's own lands, rocks and dorks, never from the ledger's board or `isFloating`, and throws if a flagged card costs more), and the per-turn rows `observe` sees, so each test below also asserts directly from them. */
  const watch = (deck: DeckCard[], o: Partial<LegacyOptions> = {}): Watched => {
    const rows = new Map<string, Row>();
    heldUpCheck.on = true;
    try {
      const r = sim(deck, { trials: 1500, turns: 8, seed: 5, mulligan: false, holdUp: 0, heldManaUp: "perGame", doNothing: "perGame", ...o, observe: (v) => rows.set(`${v.turn}:${v.trial}`, { lands: v.landsOnBoard, pool: v.pool, made: v.made }) });
      return { r, rows };
    } finally { heldUpCheck.on = false; }
  };
  const turnsOf = (w: Watched, turns = 8, trials = 1500): { T: number; k: number; flag: number; inHand: number; row: Row }[] => {
    const out: { T: number; k: number; flag: number; inHand: number; row: Row }[] = [];
    for (let T = 1; T <= turns; T++) for (let k = 0; k < trials; k++) out.push({ T, k, flag: w.r.heldManaUpGames!.answer[T - 1]![k]!, inHand: w.r.heldManaUpGames!.answerInHand[T - 1]![k]!, row: w.rows.get(`${T}:${k}`)! });
    return out;
  };

  test("landfall mana (Lotus Cobra) pays no {4} answer: no game flags one with fewer than 4 lands", () => {
    const deck = [...forests(37), ...named(real("Lotus Cobra"), 12), ...many(10, answerN(4)), ...many(40, blank16)];
    const w = watch(deck), ts = turnsOf(w);
    expect(ts.filter((x) => x.flag === 1 && x.row.lands < 4)).toEqual([]);
    expect(ts.filter((x) => x.inHand > 0 && x.row.lands < 4 && x.row.made >= 4).length, "landfall made the pool reach 4 with fewer than 4 lands").toBeGreaterThan(30);
    expect(ts.filter((x) => x.flag === 1).length).toBeGreaterThan(100);
    expect(identity(w.r, 1500, 8)).toEqual([]);
  });

  test("a planeswalker's loyalty mana pays no {6} answer: no game flags one with fewer than 6 lands (Chandra, Torch of Defiance: +1 adds {R}{R})", () => {
    const mountain = (i: number): DeckCard => ({ card: { name: `Mountain ${i}`, typeLine: "Basic Land — Mountain", oracleText: "", keywords: [], colors: [], manaValue: 0, producedMana: ["R"] } as never, tags: null });
    const deck = [...many(37, mountain), ...named(real("Chandra, Torch of Defiance"), 12), ...many(10, answerN(6)), ...many(40, blank16)];
    const w = watch(deck), ts = turnsOf(w);
    expect(ts.filter((x) => x.flag === 1 && x.row.lands < 6)).toEqual([]);
    expect(ts.filter((x) => x.inHand > 0 && x.row.lands < 6 && x.row.made >= 6).length, "the walker made the pool reach 6 with fewer than 6 lands").toBeGreaterThan(30);
    expect(ts.filter((x) => x.flag === 1).length).toBeGreaterThan(50);
    expect(identity(w.r, 1500, 8)).toEqual([]);
  });

  test("a phase trigger's mana pays no {6} answer: no game flags one with fewer than 6 lands (Hulking Raptor: at the beginning of your first main phase, add {G}{G})", () => {
    const deck = [...forests(37), ...named(real("Hulking Raptor"), 12), ...many(10, answerN(6)), ...many(40, blank16)];
    const w = watch(deck), ts = turnsOf(w);
    expect(ts.filter((x) => x.flag === 1 && x.row.lands < 6)).toEqual([]);
    expect(ts.filter((x) => x.inHand > 0 && x.row.lands < 6 && x.row.made >= 6).length, "the Raptor made the pool reach 6 with fewer than 6 lands").toBeGreaterThan(30);
    expect(ts.filter((x) => x.flag === 1).length).toBeGreaterThan(50);
    expect(identity(w.r, 1500, 8)).toEqual([]);
  });

  test("a phase line beside a tap line does not hide the tap: Coalition Relic prices at its {T} mana (1), which stands; its charge line is not what sets the amount", () => {
    const deck = [...forests(37), ...named(real("Coalition Relic"), 12), ...many(10, answerN(4)), ...many(40, blank16)];
    const w = watch(deck), ts = turnsOf(w);
    // a flag with fewer than 4 lands needs the Relic's tap mana (one Relic on three lands makes four): it must be counted
    expect(ts.filter((x) => x.flag === 1 && x.row.lands < 4).length, "the Relic's tap mana pays an answer").toBeGreaterThan(30);
    expect(ts.filter((x) => x.flag === 1 && x.row.lands < 3)).toEqual([]);
    expect(identity(w.r, 1500, 8)).toEqual([]);
  });

  test("a ritual's leftover mana pays no {1} answer: on turn 1 one land, a Ritual ({G}: GGG) and a {2} plain spell leave one mana floating, which is gone", () => {
    const ritual = (i: number): DeckCard => withLines(card(`Dark Ritual ${i}`, "Instant", 1, "{G}"), [ritualLine(["G"], 3)]);
    const two = (i: number): DeckCard => card(`Vanilla 2 ${i}`, "Sorcery", 2, "{2}");
    const deck = [...forests(30), ...many(8, ritual), ...many(14, two), ...many(8, answerN(1)), ...many(39, blank16)];
    const w = watch(deck, { turns: 1 });
    // turn 1 has one land at most: a turn that played (code 0: the ritual and the plain spell were cast) spent it, so no answer can be held with mana up
    const t1 = turnsOf(w, 1);
    expect(t1.filter((x) => x.flag === 1 && w.r.doNothingGames![0]![x.k] === 0)).toEqual([]);
    expect(t1.filter((x) => w.r.doNothingGames![0]![x.k] === 0 && x.inHand > 0).length, "turn 1 casts the ritual and the plain spell with an answer in hand").toBeGreaterThan(5);
    expect(identity(w.r, 1500, 1)).toEqual([]);
  });

  test("an investment's refund pays no answer (Pyramid of the Pantheon: pay {2}, get {1} back)", () => {
    const deck = [...forests(37), ...named(real("Pyramid of the Pantheon"), 6), ...many(10, answerN(3)), ...many(46, blank16)];
    const w = watch(deck), ts = turnsOf(w);
    // Nothing else spends, so a turn with `made > pool` either only cast the Pyramid ({1}: the pool is then under 2 and it cannot activate) or activated it, which leaves exactly one refund floating in `pool`.
    // A flagged {3} answer has pool >= 3, so it is the second kind, and the pool less that refund must still cover it.
    expect(ts.filter((x) => x.flag === 1 && x.row.pool - (x.row.made > x.row.pool ? 1 : 0) < 3)).toEqual([]);
    expect(ts.filter((x) => x.inHand > 0 && x.row.made > x.row.pool && x.row.pool === 3).length, "an activation left a pool of 3 with the refund in it").toBeGreaterThan(5);
    expect(identity(w.r, 1500, 8)).toEqual([]);
  });
});
