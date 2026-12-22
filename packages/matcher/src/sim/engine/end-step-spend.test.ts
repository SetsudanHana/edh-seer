/** THE END-STEP SPEND (H2, #1993; owner rulings 2026-12-22): `LegacyOptions.endStepSpend` under `holdUp: "held"`. While an answer instant is in hand the arm cracks no ramp in its main phase that can wait for the end step before its next turn, and keeps the mana of the ramp that gives up no mana source.
 *  Real rows from Mongo at DERIVE 637 (`__fixtures__/activation-cards.json`: Wayfarer's Bauble "{2}, {T}, Sacrifice this artifact: Search your library for a basic land card, put that card onto the battlefield tapped, then shuffle."; Naya Panorama "{1}, {T}, Sacrifice this land: ..."); the basics, the vanilla creatures, the answer and the edited cards are hand-made and say so. The engine's own checks are on in every game: zones, boards, memos. */
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import type { DeckCard } from "../../types.js";
import { manaTags } from "../../mana-test-support.js";
import { holdIdentityViolations } from "../hold-identity.js";
import goldfishCards from "../../fixtures/goldfish-cards.json" with { type: "json" };
import { EV_CAST, EV_DISCARD, EV_END_STEP } from "./events.js";
import { boardCheck, simulateLegacy, zoneCheck, type HoldTurn, type LegacyOptions } from "./legacy.js";

const fx = JSON.parse(readFileSync(new URL("./__fixtures__/activation-cards.json", import.meta.url), "utf8")) as Record<string, unknown>;
const real = (n: string): DeckCard => structuredClone(fx[n]) as DeckCard;
const pool = (n: string): DeckCard => structuredClone((goldfishCards as unknown as DeckCard[]).find((c) => c.card.name === n)!);
const runFx = JSON.parse(readFileSync(new URL("./__fixtures__/clause-run-cards.json", import.meta.url), "utf8")) as Record<string, unknown>;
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
/** The same card with its last activated ability's mana cost changed (hand-made). */
const costing = (dc: DeckCard, mana: string): DeckCard => { const us = dc.tags!.units!; dc.tags!.units = us.map((u, i) => (i === us.length - 1 ? { ...u, cost: { ...u.cost, mana } } : u)) as never; return dc; };
/** `Crack 2` of the spec (hand-made: Naya Panorama's land with Burnished Hart's search): "{2}, {T}, Sacrifice this land: search your library for up to two basic land cards, put them onto the battlefield tapped, then shuffle." */
const crack2 = (): DeckCard => {
  const p = costing(real("Naya Panorama"), "{2}"), h = real("Burnished Hart"), base = p.tags!.abilities.length, hu = h.tags!.units![0]!;
  p.card = { ...p.card, name: "Crack 2" } as never;
  p.tags!.abilities = [...p.tags!.abilities, ...h.tags!.abilities.map((a) => ({ ...a, clause: 2 }))];
  p.tags!.units = p.tags!.units!.map((u) => (u.clause === 2 ? { ...u, steps: hu.steps.map((x) => ({ ...x, abilities: x.abilities?.map((i) => i + base) })) } : u)) as never;
  return p;
};
/** {0} "At the beginning of your end step, draw a card." (hand-made: Staff of Nin's row with the trigger changed). */
const endDrawer = (): DeckCard => {
  const dc = structuredClone(runFx["Staff of Nin"]) as DeckCard;
  dc.card = { ...dc.card, name: "End Drawer", typeLine: "Artifact", manaCost: "{0}", manaValue: 0, oracleText: "At the beginning of your end step, draw a card.", keywords: [] } as never;
  const subject = { control: "you", token: null };
  dc.tags!.units = [{ clause: 1, read: { complete: true, unread: [] }, kind: "triggered", trigger: { events: ["end-step"], actor: "you" }, steps: [{ op: "draw", amount: { fixed: 1 }, abilities: [0] }] }] as never;
  dc.tags!.abilities = [{ clause: 1, kind: "triggered", repeats: "per-cycle", count: { floor: 1, ceiling: 1 }, amount: "1", effect: { kind: "" }, emits: [{ verb: "draw", subject }], trigger: { verbs: ["end-step"], subject } }] as never;
  return dc;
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
    const d = [...times(12, () => real("Wayfarer's Bauble")), ...times(6, () => answer()), ...times(6, () => vanilla(1)), ...times(2, () => vanilla(2)), ...forests(20)];
    const s = arm(d, { trials: 2000 });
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
    // `need`: what the ramp and the answer cost together. A Hart ({3}) beside an answer at {1}; a Bauble ({2}) beside one at {2}.
    const codes = (name: string, ramp: number, ans: number): { above: number; reserveOnly: number } => {
      const d = [real(name), ...times(18, () => answer(`{${ans}}`, ans)), ...forests(21)];
      const s = arm(d, { forceName: name, forceTurn: 1, trials: 300 });
      const out = { above: 0, reserveOnly: 0 };
      for (const t of s.turns) {
        if (!t.openHeld || !castBy(s.turns, t, name, true) || s.turns.some((x) => x.trial === t.trial && x.turn < t.turn && [...x.main, ...x.stub].some((y) => y.startsWith("search"))) || t.main.length > 0) continue;
        const code = s.res.doNothingGames![t.turn - 1]![t.trial];
        if (t.untapped >= ramp + ans) { out.above++; expect(code, `${name} trial ${t.trial} T${t.turn}`).toBe(0); }
        else if (t.untapped >= ramp) { out.reserveOnly++; expect(code, `${name} trial ${t.trial} T${t.turn}`).toBe(2); }
      }
      return out;
    };
    expect(codes("Burnished Hart", 3, 1).above).toBeGreaterThan(50);
    expect(codes("Wayfarer's Bauble", 2, 2).reserveOnly).toBeGreaterThan(50);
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

describe("the end step before our turn (seat 3's): the unused mana is spent there", () => {
  test("SYN-STUB: in every round in which an untapped `Crack 2` and two other sources are left, it is cracked at that end step and never in a main phase with an answer in hand; the land count at the next untap is exactly one higher", () => {
    const d = [crack2(), ...times(10, () => answer("{2}", 2)), ...times(51, () => vanilla(3)), ...forests(37)];
    const names = new Map<string, readonly string[]>(), left = new Map<string, Set<string>>();
    const s = arm(d, { forceName: "Crack 2", forceTurn: 1, trials: 300, turns: 8, landsInHand: "perGame", observe: ((g: { trial: number; turn: number; landNames: readonly string[] }) => { names.set(`${g.trial}/${g.turn}`, g.landNames); }) as never });
    arm(d, { forceName: "Crack 2", forceTurn: 1, trials: 300, turns: 8, holdTrace: (g: HoldTurn) => { const t = new Set(g.steps.flatMap((x) => (x as { taps?: { tapped: readonly string[] } }).taps?.tapped ?? [])); left.set(`${g.trial}/${g.turn}`, new Set(g.hold.board.filter((x) => !t.has(x.key)).map((x) => x.key))); } });
    const played = s.res.landsInHandGames!.played;
    const CRACK = "search Crack 2#2";
    let n = 0;
    expect(s.turns.filter((t) => t.held && t.openHeld && t.main.includes(CRACK))).toEqual([]);
    for (const t of s.turns) {
      const k = `${t.trial}/${t.turn}`, at = names.get(k)!.indexOf("Crack 2"), next = s.turns.find((x) => x.trial === t.trial && x.turn === t.turn + 1);
      const can = t.held && next !== undefined && at >= 0 && left.get(k)!.has(`l${at}`) && t.untapped >= 3;
      expect(count(t.stub, CRACK), `trial ${k}: ${t.untapped} untapped`).toBe(can ? 1 : 0);
      if (!can) continue;
      n++;
      expect(next!.lands - t.lands - (played[t.turn]![t.trial]! - played[t.turn - 1]![t.trial]!), `trial ${k}`).toBe(1);
    }
    expect(n).toBeGreaterThan(100);
  });
  test("four lands, an answer at {1} and a Bauble: the two-drop is cast in the main phase and the Bauble goes at the end step, out of what the reserve did not use", () => {
    const d = [real("Wayfarer's Bauble"), ...times(12, () => answer()), ...times(9, () => vanilla(2)), ...times(6, () => vanilla(3)), ...forests(18)];
    const s = arm(d, { forceName: "Wayfarer's Bauble", forceTurn: 6, trials: 400 });
    const four = s.turns.filter((t) => t.openHeld && t.turn < 7 && t.lands === 4 && t.main[0] !== undefined && castBy(s.turns, t, "Wayfarer's Bauble", true) && !cracked(s.turns, t, BAUBLE));
    expect(four.length).toBeGreaterThan(5);
    for (const t of four) expect([t.main, t.stub.slice(0, 1)], `trial ${t.trial} T${t.turn}`).toEqual([["cast Vanilla 2"], [BAUBLE]]);
  });
  test("a source tapped in the main phase cannot pay there: the cracks of a turn need no more than what it left untapped, and take all they can", () => {
    const d = [...times(12, () => real("Wayfarer's Bauble")), ...times(6, () => answer()), ...times(8, () => vanilla(1)), ...times(6, () => vanilla(2)), ...forests(18)];
    const s = arm(d, { trials: 300 });
    let exact = 0, tight = 0;
    for (const t of s.turns) {
      if (!t.held || t.turn === 7) continue;
      const out = s.turns.filter((x) => x.trial === t.trial && x.turn <= t.turn).reduce((n, x) => n + count(x.main, "cast Wayfarer's Bauble") - count(x.main, BAUBLE) - (x.turn < t.turn ? count(x.stub, BAUBLE) : 0), 0);
      const n = count(t.stub, BAUBLE);
      expect(n, `trial ${t.trial} T${t.turn}: ${t.untapped} untapped, ${out} out`).toBe(Math.min(out, Math.floor(t.untapped / 2)));
      if (n > 0) exact++;
      if (out > n && t.untapped < t.lands) tight++;
    }
    expect(exact).toBeGreaterThan(100);
    expect(tight).toBeGreaterThan(50);
  });
  // A Naya Panorama needs itself and one more. Sol Ring pays a {1} spell and leaves a unit in the pool, which is gone by the end step; an answer at {9} is never payable, so nothing is reserved.
  const leftover = (keeper: DeckCard[]): { alone: number; cracked: number; other: number } => {
    const d = [...keeper, pool("Sol Ring"), ...times(10, () => real("Naya Panorama")), ...times(6, () => answer("{9}", 9)), ...times(12, () => vanilla(1)), ...times(6, () => vanilla(2)), ...forests(6)];
    const marks = new Map<string, number>();
    arm(d, { forceName: "Sol Ring", forceTurn: 3, trials: 600, holdTrace: (g: HoldTurn) => { const paid = g.steps.filter((x) => x.pips.length > 0); marks.set(`${g.trial}/${g.turn}`, (paid.at(-1) as { taps?: { pool: readonly number[] } } | undefined)?.taps?.pool.length ?? 0); } });
    const seen = new Map<string, readonly string[]>(), keys = new Map<string, readonly string[]>();
    const s = arm(d, { forceName: "Sol Ring", forceTurn: 3, trials: 600, observe: ((g: { trial: number; turn: number; landNames: readonly string[] }) => { seen.set(`${g.trial}/${g.turn}`, g.landNames); }) as never });
    arm(d, { forceName: "Sol Ring", forceTurn: 3, trials: 600, holdTrace: (g: HoldTurn) => { const t = new Set(g.steps.flatMap((x) => (x as { taps?: { tapped: readonly string[] } }).taps?.tapped ?? [])); keys.set(`${g.trial}/${g.turn}`, g.hold.board.filter((x) => !t.has(x.key)).map((x) => x.key)); } });
    let alone = 0, got = 0, other = 0;
    for (const t of s.turns) {
      const k = `${t.trial}/${t.turn}`, ks = keys.get(k)!;
      if (!t.held || t.turn === 7) continue;
      const pan = ks.filter((x) => x[0] === "l" && seen.get(k)![Number(x.slice(1))] === "Naya Panorama").length;
      if (pan === 1 && ks.length === 1 && marks.get(k)! > 0) { alone++; got += count(t.stub, PANORAMA); }
      if (pan >= 1 && ks.length === 2) other += count(t.stub, PANORAMA);
    }
    return { alone, cracked: got, other };
  };
  test("a unit Sol Ring left in the pool cannot pay there, and an untapped source can", () => {
    const r = leftover([]);
    expect(r.alone).toBeGreaterThan(5);
    expect(r.cracked).toBe(0);
    expect(r.other).toBeGreaterThan(20);
  });
  test("SYNTHETIC: with a keeper of mana out ('Players don't lose unspent mana as steps and phases end.') the unit is still there", () => {
    const keeper = (): DeckCard => { const x = vanilla(0); x.card = { ...x.card, name: "Keeper", typeLine: "Enchantment", manaCost: "{0}", oracleText: "Players don't lose unspent mana as steps and phases end.", power: undefined, toughness: undefined } as never; x.tags = manaTags([]); return x; };
    const r = leftover(times(8, keeper));
    expect(r.alone).toBeGreaterThan(5);
    expect(r.cracked).toBeGreaterThan(0);
  });
  test("a creature cast this turn cannot use its {T} there, and a noncreature can (Bauble made a creature by hand)", () => {
    const golem = (): DeckCard => { const b = real("Wayfarer's Bauble"); b.card = { ...b.card, typeLine: "Artifact Creature — Golem", power: "1", toughness: "1" } as never; b.tags!.characteristics = { ...b.tags!.characteristics, types: ["artifact", "creature"], subtypes: ["golem"], power: "1", toughness: "1" } as never; return b; };
    const same = (f: () => DeckCard): { fresh: number; later: number } => {
      const s = arm([f(), ...times(12, () => answer()), ...forests(27)], { forceName: "Wayfarer's Bauble", forceTurn: 6, trials: 200 });
      const on = s.turns.filter((t) => t.stub.includes(BAUBLE));
      return { fresh: on.filter((t) => t.main.includes("cast Wayfarer's Bauble")).length, later: on.filter((t) => !t.main.includes("cast Wayfarer's Bauble")).length };
    };
    const c = same(golem), a = same(() => real("Wayfarer's Bauble"));
    expect(c.fresh).toBe(0);
    expect(c.later).toBeGreaterThan(20);
    expect(a.fresh).toBeGreaterThan(20);
  });
  test("SYN-YOUR-END: 'at the beginning of your end step' fires once a round, on our end step and never there", () => {
    const d = [endDrawer(), ...times(8, () => real("Wayfarer's Bauble")), ...times(10, () => answer()), ...forests(20)];
    const s = arm(d, { forceName: "End Drawer", forceTurn: 1, trials: 100 });
    let spends = 0;
    for (const t of s.turns) {
      expect(count(t.stub, "draw End Drawer#1"), `trial ${t.trial} T${t.turn}`).toBe(1);
      // It is the first thing after the main phase: the cracks come after it.
      expect(t.stub[0]).toBe("draw End Drawer#1");
      if (t.stub.includes(BAUBLE)) spends++;
      expect(s.events.filter((e) => e.trial === t.trial && e.turn === t.turn && e.kind === "emit" && e.event === EV_END_STEP).length).toBe(1);
    }
    expect(spends).toBeGreaterThan(50);
  });
  test("landfall there: Lotus Cobra's mana for a land that enters at the end step pays the next crack, no key of it collides with one tapped in the main phase, and the board, zone and memo checks are silent", () => {
    const d = (cobra: number): DeckCard[] => [...times(cobra, () => pool("Lotus Cobra")), ...times(10, () => real("Naya Panorama")), ...times(4, () => real("Wayfarer's Bauble")), ...times(4, () => real("Burnished Hart")), ...times(8, () => answer()), ...times(6 - cobra, () => vanilla(2)), ...forests(14)];
    const most = (cobra: number): number => {
      const s = arm(d(cobra), { trials: 400, turns: 9, castTriggerMana: true, scalingLiteral: true, heldManaUp: "histogram" });
      let more = 0;
      for (const t of s.turns) {
        const p = count(t.stub, PANORAMA), b = count(t.stub, BAUBLE), h = count(t.stub, "search Burnished Hart#1");
        const cost = 2 * p + 2 * b + 3 * h;
        if (cost === 0) continue;
        // With no Cobra the untapped sources pay it all; with one, each land that entered before the last crack may have paid one more (two Cobras: two).
        const cobras = s.turns.filter((x) => x.trial === t.trial && x.turn <= t.turn).reduce((n, x) => n + count(x.main, "cast Lotus Cobra"), 0);
        expect(cost, `trial ${t.trial} T${t.turn}: ${t.untapped} untapped, ${cobras} Cobras, ${t.stub.join(", ")}`).toBeLessThanOrEqual(t.untapped + cobras * (p + b + 2 * h - 1));
        if (cost > t.untapped) more++;
      }
      return more;
    };
    expect(most(0)).toBe(0);
    expect(most(6)).toBeGreaterThan(20);
  });
  test("after a land is sacrificed there the sources behind it keep their taps: a turn's Panorama cracks are exactly what its untapped lands pay, one land at a time", () => {
    // The answer at {9} is never payable, so the main phase spends what it likes; the lands left untapped differ from game to game.
    const d = [...times(16, () => real("Naya Panorama")), ...times(6, () => answer("{9}", 9)), ...times(6, () => vanilla(1)), ...times(6, () => vanilla(2)), ...times(6, () => vanilla(3)), ...forests(14)];
    const names = new Map<string, readonly string[]>(), left = new Map<string, readonly string[]>();
    const o: Partial<LegacyOptions> = { trials: 600, turns: 9 };
    const s = arm(d, { ...o, observe: ((g: { trial: number; turn: number; landNames: readonly string[] }) => { names.set(`${g.trial}/${g.turn}`, g.landNames); }) as never });
    arm(d, { ...o, holdTrace: (g: HoldTurn) => { const t = new Set(g.steps.flatMap((x) => (x as { taps?: { tapped: readonly string[] } }).taps?.tapped ?? [])); left.set(`${g.trial}/${g.turn}`, g.hold.board.filter((x) => !t.has(x.key)).map((x) => x.key)); } });
    let some = 0, two = 0;
    for (const t of s.turns) {
      if (!t.held || t.turn === 9) continue;
      const k = `${t.trial}/${t.turn}`;
      const row = left.get(k)!.map((x) => names.get(k)![Number(x.slice(1))]!);
      let want = 0;
      // Each crack takes the first Panorama and one more land: every land makes one mana of one kind, so the first to have entered pays.
      for (let at = row.indexOf("Naya Panorama"); at >= 0 && row.length >= 2; at = row.indexOf("Naya Panorama")) { want++; row.splice(at, 1); row.shift(); }
      expect(count(t.stub, PANORAMA), `trial ${k}: ${left.get(k)!.join(",")} of ${names.get(k)!.join(",")}`).toBe(want);
      if (want > 0 && t.untapped < t.lands) some++;
      if (want > 1) two++;
    }
    expect(some).toBeGreaterThan(100);
    expect(two).toBeGreaterThan(20);
  });
  test("an answer the cleanup discards does not stop the spend: a turn that ends with none in hand uses what is untapped", () => {
    const d = [answer("{9}", 9), ...times(5, () => real("Naya Panorama")), ...times(26, () => vanilla(8)), ...forests(8)];
    const s = arm(d, { forceName: "Answer", forceTurn: 2, trials: 300, turns: 8 });
    const gone = s.turns.filter((t) => t.held && t.stub.includes(PANORAMA) && s.events.some((e) => e.trial === t.trial && e.turn === t.turn && e.kind === "emit" && e.event === EV_DISCARD && e.card === "Answer"));
    expect(gone.length).toBeGreaterThan(5);
  });
  test("SYNTHETIC: 'only once each turn' is counted apart there, for it is another player's turn: Spectral Sailor draws once in the main phase and once at the end step", () => {
    const sailor = real("Spectral Sailor");
    sailor.tags!.units = sailor.tags!.units!.map((u) => (u.clause === 3 ? { ...u, limits: { perTurn: 1 } } : u)) as never;
    const s = arm([sailor, ...times(8, () => answer("{4}", 4)), ...times(31, () => basic("Island", "U"))], { forceName: "Spectral Sailor", forceTurn: 1, turns: 10, trials: 100 });
    const DRAW = "draw Spectral Sailor#3";
    let both = 0;
    for (const t of s.turns) { expect([count(t.main, DRAW), count(t.stub, DRAW)].every((n) => n <= 1), `trial ${t.trial} T${t.turn}`).toBe(true); if (t.main.includes(DRAW) && t.stub.includes(DRAW)) both++; }
    expect(both).toBeGreaterThan(20);
  });
  test("the order there is ramp, draws, tutors, minor effects; nothing happens after the last turn or before the game's first answer; ten turns of a deck of many activations pass every check of the engine", () => {
    const cls: Record<string, number> = { "Wayfarer's Bauble#1": 0, "Burnished Hart#1": 0, "Naya Panorama#2": 0, "Spectral Sailor#3": 1, "Expedition Map#1": 2, "Crystal Ball#1": 3 };
    const d = [...["Wayfarer's Bauble", "Burnished Hart", "Naya Panorama", "Spectral Sailor", "Expedition Map", "Crystal Ball"].flatMap((n) => times(3, () => (n === "Spectral Sailor" ? costing(real(n), "{2}") : real(n)))), ...times(5, () => answer("{4}", 4)), ...forests(9), ...times(9, () => basic("Island", "U"))];
    const s = arm(d, { trials: 400, turns: 10 });
    const pairs = new Set<string>();
    for (const t of s.turns) {
      if (t.turn === 10 || !s.turns.some((x) => x.trial === t.trial && x.turn <= t.turn && x.held)) expect(t.stub).toEqual([]);
      const seq = t.stub.map((x) => cls[x.slice(x.indexOf(" ") + 1)]!);
      for (let i = 1; i < seq.length; i++) { expect(seq[i], `trial ${t.trial} T${t.turn}: ${t.stub.join(", ")}`).toBeGreaterThanOrEqual(seq[i - 1]!); if (seq[i] !== seq[i - 1]) pairs.add(`${seq[i - 1]}${seq[i]}`); }
    }
    for (const p of ["01", "02", "03", "23"]) expect([...pairs]).toContain(p);
    expect(pairs.has("12") || pairs.has("13")).toBe(true);
    const many = [...times(4, () => answer("{1}{U}", 2)), ...Object.keys(fx).filter((n) => n !== "Forest").flatMap((n) => [real(n), real(n)]), ...times(4, () => pool("Lotus Cobra")), ...forests(18), ...times(18, () => basic("Island", "U"))];
    const m = arm(many, { trials: 80, turns: 10, scalingLiteral: true, castTriggerMana: true, heldManaUp: "histogram" });
    expect(new Set(m.turns.flatMap((t) => t.stub)).size).toBeGreaterThan(12);
  });
});
