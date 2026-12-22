/** THE END-STEP SPEND (H2, #1993; owner rulings 2026-12-22): `LegacyOptions.endStepSpend` under `holdUp: "held"`. While an answer instant is in hand the arm cracks no ramp in its main phase that can wait for the end step before its next turn, and keeps the mana of the ramp that gives up no mana source.
 *  Real rows from Mongo at DERIVE 637 (`__fixtures__/activation-cards.json`: Wayfarer's Bauble "{2}, {T}, Sacrifice this artifact: Search your library for a basic land card, put that card onto the battlefield tapped, then shuffle."; Naya Panorama "{1}, {T}, Sacrifice this land: ..."); the basics, the vanilla creatures, the answer and the edited cards are hand-made and say so. The engine's own checks are on in every game: zones, boards, memos. */
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import type { DeckCard } from "../../types.js";
import { manaTags } from "../../mana-test-support.js";
import { holdIdentityViolations } from "../hold-identity.js";
import { EV_CAST } from "./events.js";
import { boardCheck, simulateLegacy, zoneCheck, type HoldTurn, type LegacyOptions } from "./legacy.js";

const fx = JSON.parse(readFileSync(new URL("./__fixtures__/activation-cards.json", import.meta.url), "utf8")) as Record<string, unknown>;
const real = (n: string): DeckCard => structuredClone(fx[n]) as DeckCard;
const basic = (name: string, c: string): DeckCard => ({ card: { name, typeLine: `Basic Land — ${name}`, oracleText: `({T}: Add {${c}}.)`, keywords: [], colors: [], colorIdentity: [c], producedMana: [c], manaValue: 0, manaCost: "", layout: "normal" }, tags: null }) as unknown as DeckCard;
const times = (n: number, f: () => DeckCard): DeckCard[] => Array.from({ length: n }, f);
const forests = (n: number): DeckCard[] => times(n, () => basic("Forest", "G"));
const vanilla = (mv: number): DeckCard => ({ card: { name: `Vanilla ${mv}`, typeLine: "Creature — Bear", oracleText: "", keywords: [], colors: [], colorIdentity: [], manaValue: mv, manaCost: `{${mv}}`, power: "1", toughness: "1", layout: "normal" }, tags: null }) as unknown as DeckCard;
const answer = (cost = "{1}", mv = 1): DeckCard => ({ card: { name: "Answer", typeLine: "Instant", oracleText: "", keywords: [], colors: [], colorIdentity: [], manaValue: mv, manaCost: cost, layout: "normal" }, tags: manaTags([]) }) as unknown as DeckCard;
/** Wayfarer's Bauble with a timing limit on its crack (hand-made: no card of the corpus that runs prints one). */
const timed = (timing: string): DeckCard => { const b = real("Wayfarer's Bauble"); b.tags!.units = b.tags!.units!.map((u) => ({ ...u, limits: { timing } })) as never; return b; };

type Trace = Parameters<NonNullable<LegacyOptions["clauseTrace"]>>[0];
/** One turn of one game: what the main phase did, in order ("cast X", "search X#1"), and what stood as it ended (`holdTrace`). */
interface Turn { trial: number; turn: number; lands: number; held: boolean; openHeld: boolean; untapped: number; main: string[]; stub: string[] }
const BAUBLE = "search Wayfarer's Bauble#1", PANORAMA = "search Naya Panorama#2";
const arm = (deck: DeckCard[], extra: Partial<LegacyOptions> = {}): { turns: Turn[]; events: Trace[]; res: ReturnType<typeof simulateLegacy> } => {
  const turns: Turn[] = [], events: Trace[] = [];
  let main: string[] = [], late: string[] = [], at = "";
  const note = (e: Trace): void => {
    events.push(e);
    const k = `${e.trial}/${e.turn}`;
    if (k !== at) { at = k; main = []; late = []; }
    const x = e.kind === "step" ? `${e.card} ${e.clause}` : e.kind === "emit" && e.event === EV_CAST ? `cast ${e.card}` : undefined;
    if (x !== undefined) late.push(x);
  };
  const res = simulateLegacy(deck, {
    answers: new Set(["Answer"]), protection: new Set<string>(), trials: 60, turns: 7, seed: 5, mulligan: false, memoCheck: true, holdUp: "held", endStepSpend: true, doNothing: "perGame",
    clauseTrace: note,
    // Called as the main phase ends: what was traced so far this turn is the main phase's, what comes after is the stub's.
    holdTrace: (g: HoldTurn) => {
      if (`${g.trial}/${g.turn}` !== at) { at = `${g.trial}/${g.turn}`; late = []; }
      main = late; late = [];
      const tapped = new Set(g.steps.flatMap((s) => (s as { taps?: { tapped: readonly string[] } }).taps?.tapped ?? []));
      turns.push({ trial: g.trial, turn: g.turn, lands: g.landsOnBoard, held: g.heldInstants.length > 0, openHeld: g.openHeld > 0, untapped: g.hold.board.filter((x) => !tapped.has(x.key)).reduce((n, x) => n + x.mana, 0), main, stub: late });
    },
    ...extra,
  } as LegacyOptions);
  return { turns, events, res };
};
const count = (l: readonly string[], x: string): number => l.filter((y) => y === x).length;
/** Is `name` on the battlefield as the main phase of this turn ends: cast (or, a land, played) by then and not cracked before? */
const cracked = (ts: readonly Turn[], t: Turn, crack: string): boolean => ts.some((x) => x.trial === t.trial && x.turn < t.turn && [...x.main, ...x.stub].includes(crack));
const castBy = (ts: readonly Turn[], t: Turn, name: string, before = false): boolean => ts.some((x) => x.trial === t.trial && (before ? x.turn < t.turn : x.turn <= t.turn) && x.main.includes(`cast ${name}`));

beforeAll(() => { zoneCheck.on = true; boardCheck.on = true; });
afterAll(() => { zoneCheck.on = false; boardCheck.on = false; });

describe("the main phase, while an answer instant is in hand", () => {
  const deck = (): DeckCard[] => [real("Wayfarer's Bauble"), ...times(12, () => answer()), ...times(9, () => vanilla(2)), ...forests(18)];
  test("Wayfarer's Bauble is never cracked in the main phase with an answer in hand; greedy, and the hold-up arm without the option, still crack it there", () => {
    const mains = (extra: Partial<LegacyOptions>): Turn[] => arm(deck(), { forceName: "Wayfarer's Bauble", forceTurn: 1, ...extra }).turns.filter((t) => t.main.includes(BAUBLE));
    const on = mains({});
    // With no answer in hand it is cracked on our own turn, as greedy does.
    expect(on.length).toBeGreaterThan(0);
    expect(on.filter((t) => t.held && t.openHeld)).toEqual([]);
    expect(mains({ endStepSpend: false }).filter((t) => t.held && t.openHeld).length).toBeGreaterThan(20);
    expect(arm(deck(), { holdUp: 0 }).events.filter((e) => e.kind === "step" && e.card === "search").length).toBeGreaterThan(20);
  });
  test("the reserve and the saving overlap: an answer at {1} and a Bauble ({2}) keep two lands of the turn's, not three and not one", () => {
    // Vanilla 1 to 4 fill whatever is allowed, so what the phase leaves untapped is what it kept.
    const d = [real("Wayfarer's Bauble"), ...times(10, () => answer()), ...times(4, () => vanilla(1)), ...times(8, () => vanilla(2)), ...times(4, () => vanilla(3)), ...forests(18)];
    const s = arm(d, { forceName: "Wayfarer's Bauble", forceTurn: 1, trials: 200 });
    const out = s.turns.filter((t) => t.openHeld && t.lands >= 2 && castBy(s.turns, t, "Wayfarer's Bauble", true) && !cracked(s.turns, t, BAUBLE));
    expect(out.length).toBeGreaterThan(50);
    for (const t of out) expect(t.untapped, `trial ${t.trial} T${t.turn}: ${t.main.join(", ")}`).toBeGreaterThanOrEqual(2);
    expect(out.some((t) => t.untapped === 2 && t.main.some((x) => x.startsWith("cast Vanilla")))).toBe(true);
    // Four lands: a two-drop is cast, a three-drop never.
    const four = out.filter((t) => t.lands === 4);
    expect(four.filter((t) => t.main.includes("cast Vanilla 3"))).toEqual([]);
    expect(four.some((t) => t.main.includes("cast Vanilla 2"))).toBe(true);
    const off = arm(d, { forceName: "Wayfarer's Bauble", forceTurn: 1, trials: 200, endStepSpend: false });
    expect(off.turns.some((t) => t.openHeld && t.lands === 4 && t.main.includes("cast Vanilla 3"))).toBe(true);
  });
  test("two Baubles are saved for together where the untapped lands pay both, one where they pay only one", () => {
    const d = [...times(8, () => real("Wayfarer's Bauble")), ...times(8, () => answer()), ...times(6, () => vanilla(1)), ...times(4, () => vanilla(2)), ...forests(20)];
    const s = arm(d, { trials: 300 });
    let both = 0, one = 0;
    for (const t of s.turns) {
      const prior = s.turns.filter((x) => x.trial === t.trial && x.turn < t.turn);
      const out = prior.reduce((n, x) => n + count(x.main, "cast Wayfarer's Bauble") - count([...x.main, ...x.stub], BAUBLE), 0);
      if (!t.openHeld || out < 2) continue;
      // Every payment of the turn is made with the two of them out.
      if (t.lands >= 4) { both++; expect(t.untapped, `trial ${t.trial} T${t.turn}: ${t.main.join(", ")}`).toBeGreaterThanOrEqual(4); }
      else if (t.lands >= 2) { one++; expect(t.untapped, `trial ${t.trial} T${t.turn}: ${t.main.join(", ")}`).toBeGreaterThanOrEqual(2); }
    }
    expect(both).toBeGreaterThan(20);
    expect(one).toBeGreaterThan(20);
  });
  test("the colour of a saved cost is kept too, by the same sources: Bauble's crack edited to {G} beside an answer at {1} keeps a Forest and not only an Island", () => {
    const green = real("Wayfarer's Bauble");
    green.tags!.units = green.tags!.units!.map((u) => ({ ...u, cost: { ...u.cost, mana: "{G}" } })) as never;
    const d = [green, ...times(10, () => answer()), ...times(10, () => vanilla(1)), ...times(10, () => basic("Forest", "G")), ...times(10, () => basic("Island", "U"))];
    const s = arm(d, { forceName: "Wayfarer's Bauble", forceTurn: 1, trials: 200, holdTrace: undefined });
    const kept: boolean[] = [];
    arm(d, { forceName: "Wayfarer's Bauble", forceTurn: 1, trials: 200, holdTrace: (g: HoldTurn) => {
      if (g.openHeld === 0 || !g.steps.some((x) => x.pips.length > 0)) return;
      const names = s.events.filter((e) => e.trial === g.trial && e.turn < g.turn);
      if (!names.some((e) => e.kind === "emit" && e.event === EV_CAST && e.card === "Wayfarer's Bauble") || names.some((e) => e.kind === "step")) return;
      const tapped = new Set(g.steps.flatMap((x) => (x as { taps?: { tapped: readonly string[] } }).taps?.tapped ?? []));
      if (!g.hold.board.some((x) => (x.colors & 16) !== 0)) return;
      kept.push(g.hold.board.some((x) => (x.colors & 16) !== 0 && !tapped.has(x.key)));
    } });
    expect(kept.length).toBeGreaterThan(50);
    expect(kept.every((x) => x)).toBe(true);
  });
  test("a Naya Panorama is withheld and nothing is saved for it: two lands, one the Panorama, an answer at {1}: the other land's spell is still cast", () => {
    const d = [...times(6, () => real("Naya Panorama")), ...times(12, () => answer()), ...times(12, () => vanilla(1)), ...forests(16)];
    const s = arm(d, { forceName: "Naya Panorama", forceTurn: 1, trials: 200 });
    expect(s.turns.filter((t) => t.held && t.openHeld && t.main.includes(PANORAMA))).toEqual([]);
    expect(s.turns.some((t) => t.openHeld && t.lands === 2 && t.main.includes("cast Vanilla 1"))).toBe(true);
    // Only the reserve is kept: some turn ends with one untapped source.
    expect(s.turns.some((t) => t.openHeld && t.untapped === 1)).toBe(true);
    const off = arm(d, { forceName: "Naya Panorama", forceTurn: 1, trials: 200, endStepSpend: false });
    expect(off.turns.some((t) => t.held && t.openHeld && t.main.includes(PANORAMA))).toBe(true);
  });
  test("SYNTHETIC: ramp limited to sorcery timing, or to our turn, is still cracked in the main phase with an answer in hand", () => {
    for (const timing of ["sorcery", "your-turn"]) {
      const d = [timed(timing), ...times(12, () => answer()), ...times(9, () => vanilla(2)), ...forests(18)];
      const s = arm(d, { forceName: "Wayfarer's Bauble", forceTurn: 1 });
      expect(s.turns.filter((t) => t.held && t.openHeld && t.main.includes(BAUBLE)).length, timing).toBeGreaterThan(20);
      expect(s.turns.filter((t) => t.stub.length > 0), timing).toEqual([]);
    }
  });
  test("no answer in the deck: the hold-up arm with the option is the one without it, and both are greedy, in the whole result", () => {
    const d = [...times(6, () => real("Wayfarer's Bauble")), ...times(4, () => real("Naya Panorama")), ...times(12, () => vanilla(2)), ...forests(18)];
    const at = (extra: Partial<LegacyOptions>): string => { const { underReserved: _u, underReservedGames: _g, firstHeldTurn: _f, ...r } = arm(d, { landsInHand: "perGame", heldManaUp: "perGame", cardsAvailable: "perGame", ...extra }).res as Record<string, any>; return JSON.stringify(r, (_k, v) => (v instanceof Map ? [...v] : v)); };
    const on = at({});
    expect(at({ endStepSpend: false })).toBe(on);
    expect(at({ holdUp: 0 })).toBe(on);
  });
  test("the option without `held` changes nothing: greedy and the numeric hold-up", () => {
    for (const holdUp of [0, 2]) {
      const at = (endStepSpend: boolean): string => JSON.stringify(arm(deck(), { holdUp, endStepSpend }).res, (_k, v) => (v instanceof Map ? [...v] : v));
      expect(at(true)).toBe(at(false));
    }
  });
});

describe("a turn that waits to crack ramp, in the do-nothing series", () => {
  // Nothing but answers, lands and one Bauble: with an answer in hand a turn after the Bauble is cast plays nothing in its main phase.
  test("the crack counts as a play when it was payable above the reserve as the turn opened, and not when only the reserve could pay it", () => {
    const d = [real("Wayfarer's Bauble"), ...times(18, () => answer("{2}", 2)), ...forests(21)];
    const s = arm(d, { forceName: "Wayfarer's Bauble", forceTurn: 1, trials: 200 });
    let above = 0, reserveOnly = 0;
    for (const t of s.turns) {
      if (!t.openHeld || !castBy(s.turns, t, "Wayfarer's Bauble", true) || cracked(s.turns, t, BAUBLE) || t.main.length > 0) continue;
      // The Bauble needs two and so does the answer: four untapped sources pay it above the reserve, two or three only out of it.
      const code = s.res.doNothingGames![t.turn - 1]![t.trial];
      if (t.untapped >= 4) { above++; expect(code, `trial ${t.trial} T${t.turn}`).toBe(0); }
      else if (t.untapped >= 2) { reserveOnly++; expect(code, `trial ${t.trial} T${t.turn}`).toBe(2); }
    }
    expect(above).toBeGreaterThan(10);
    expect(reserveOnly).toBeGreaterThan(10);
  });
  test("every turn before a game holds an answer is greedy's (`holdIdentityViolations`)", () => {
    const d = [...times(5, () => real("Wayfarer's Bauble")), ...times(3, () => real("Naya Panorama")), ...times(4, () => real("Burnished Hart")), ...times(4, () => answer()), ...times(8, () => vanilla(2)), ...forests(16)];
    const o: Partial<LegacyOptions> = { trials: 300, turns: 8, landsInHand: "perGame", heldManaUp: "perGame", cardsAvailable: "perGame" };
    const held = arm(d, o).res, greedy = arm(d, { ...o, holdUp: 0 }).res;
    const r = holdIdentityViolations(greedy, held, 300, 8);
    expect(r.first).toBeUndefined();
    expect(r.violations).toBe(0);
    expect(r.wholeRecordGames).toBeGreaterThan(5);
  });
});
