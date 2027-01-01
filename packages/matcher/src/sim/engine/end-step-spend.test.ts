/** THE END-STEP SPEND (H2, #1993; owner rulings 2026-12-22): `holdUp: "held"`. While an answer instant is in hand the arm cracks no ramp in its main phase that can wait for the end step before its next turn, and keeps the mana of the ramp that gives up no mana source; at that end step it uses its abilities and casts its instants and cards with flash.
 *  Real rows from Mongo at DERIVE 637 (`__fixtures__/activation-cards.json`: Wayfarer's Bauble "{2}, {T}, Sacrifice this artifact: Search your library for a basic land card, put that card onto the battlefield tapped, then shuffle."; Naya Panorama "{1}, {T}, Sacrifice this land: ..."); the basics, the vanilla creatures, the answer and the edited cards are hand-made and say so. The engine's own checks are on in every game: zones, boards, memos. */
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, test, vi } from "vitest";
import type { DeckCard } from "../../types.js";
import { manaTags, triggerLine } from "../../mana-test-support.js";
import { holdIdentityViolations } from "../hold-identity.js";
import goldfishCards from "../../fixtures/goldfish-cards.json" with { type: "json" };
import { EV_CAST, EV_DISCARD, EV_END_STEP, EV_LAND_PLAY } from "./events.js";
import { boardCheck, simulateLegacy, zoneCheck, type HoldTurn, type LegacyOptions } from "./legacy.js";

const fx = JSON.parse(readFileSync(new URL("./__fixtures__/activation-cards.json", import.meta.url), "utf8")) as Record<string, unknown>;
const real = (n: string): DeckCard => structuredClone(fx[n]) as DeckCard;
const pool = (n: string): DeckCard => structuredClone((goldfishCards as unknown as DeckCard[]).find((c) => c.card.name === n)!);
const runFx = JSON.parse(readFileSync(new URL("./__fixtures__/clause-run-cards.json", import.meta.url), "utf8")) as Record<string, unknown>;
const basic = (name: string, c: string): DeckCard => ({ card: { name, typeLine: `Basic Land — ${name}`, oracleText: `({T}: Add {${c}}.)`, keywords: [], colors: [], colorIdentity: [c], producedMana: [c], manaValue: 0, manaCost: "", layout: "normal" }, tags: null }) as unknown as DeckCard;
const castFx = { ...JSON.parse(readFileSync(new URL("./__fixtures__/end-step-cast-cards.json", import.meta.url), "utf8")), ...JSON.parse(readFileSync(new URL("./__fixtures__/clause-hand-put-cards.json", import.meta.url), "utf8")) } as Record<string, unknown>;
/** Real rows from Mongo at DERIVE 637: Misleading Signpost ("Flash", "{T}: Add {U}."), Opt ("Scry 1. Draw a card."); Growth Spiral ("Draw a card. You may put a land card from your hand onto the battlefield."). */
const spell = (n: string): DeckCard => structuredClone(castFx[n]) as DeckCard;
const times = (n: number, f: () => DeckCard): DeckCard[] => Array.from({ length: n }, f);
const forests = (n: number): DeckCard[] => times(n, () => basic("Forest", "G"));
const vanilla = (mv: number): DeckCard => ({ card: { name: `Vanilla ${mv}`, typeLine: "Creature — Bear", oracleText: "", keywords: [], colors: [], colorIdentity: [], manaValue: mv, manaCost: `{${mv}}`, power: "1", toughness: "1", layout: "normal" }, tags: null }) as unknown as DeckCard;
const answer = (cost = "{1}", mv = 1): DeckCard => ({ card: { name: "Answer", typeLine: "Instant", oracleText: "", keywords: [], colors: [], colorIdentity: [], manaValue: mv, manaCost: cost, layout: "normal" }, tags: manaTags([]) }) as unknown as DeckCard;
/** Wayfarer's Bauble with a timing limit on its crack (hand-made: no card of the corpus that runs prints one). */
const timed = (timing: string): DeckCard => { const b = real("Wayfarer's Bauble"); b.tags!.units = b.tags!.units!.map((u) => ({ ...u, limits: { timing } })) as never; return b; };

type Trace = Parameters<NonNullable<LegacyOptions["clauseTrace"]>>[0];
/** One turn of one game: what the main phase did, in order ("cast X", "search X#1"), and what stood as it ended (`holdTrace`). */
interface Turn { trial: number; turn: number; lands: number; held: boolean; openHeld: boolean; untapped: number; main: string[]; stub: string[]; stubLands: string[] }
const BAUBLE = "search Wayfarer's Bauble#1", PANORAMA = "search Naya Panorama#2";
const arm = (deck: DeckCard[], extra: Partial<LegacyOptions> = {}): { turns: Turn[]; events: Trace[]; res: ReturnType<typeof simulateLegacy> } => {
  const turns: Turn[] = [], events: Trace[] = [];
  let main: string[] = [], late: string[] = [], lateLands: string[] = [], at = "";
  const note = (e: Trace): void => {
    events.push(e);
    const k = `${e.trial}/${e.turn}`;
    if (k !== at) { at = k; main = []; late = []; lateLands = []; }
    const x = e.kind === "step" ? `${e.card} ${e.clause}` : e.kind === "emit" && e.event === EV_CAST ? `cast ${e.card}` : undefined;
    if (x !== undefined) late.push(x);
    if (e.kind === "emit" && e.event === EV_LAND_PLAY) lateLands.push(e.card);
  };
  const res = simulateLegacy(deck, {
    answers: new Set(["Answer"]), protection: new Set<string>(), trials: 60, turns: 7, seed: 5, mulligan: false, memoCheck: true, holdUp: "held", doNothing: "perGame",
    clauseTrace: note,
    // Called as the main phase ends: what was traced so far this turn is the main phase's, what comes after is the stub's.
    holdTrace: (g: HoldTurn) => {
      if (`${g.trial}/${g.turn}` !== at) { at = `${g.trial}/${g.turn}`; late = []; }
      main = late; late = []; lateLands = [];
      const tapped = new Set(g.steps.flatMap((s) => (s as { taps?: { tapped: readonly string[] } }).taps?.tapped ?? []));
      turns.push({ trial: g.trial, turn: g.turn, lands: g.landsOnBoard, held: g.heldInstants.length > 0, openHeld: g.openHeld > 0, untapped: g.hold.board.filter((x) => !tapped.has(x.key)).reduce((n, x) => n + x.mana, 0), main, stub: late, stubLands: lateLands });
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

// Thousands of games with every check on: a few tests take four seconds here, and CI is slower.
vi.setConfig({ testTimeout: 60_000 });
beforeAll(() => { zoneCheck.on = true; boardCheck.on = true; });
afterAll(() => { zoneCheck.on = false; boardCheck.on = false; });

describe("the main phase, while an answer instant is in hand", () => {
  const deck = (): DeckCard[] => [real("Wayfarer's Bauble"), ...times(12, () => answer()), ...times(9, () => vanilla(2)), ...forests(18)];
  test("Wayfarer's Bauble is never cracked in the main phase with an answer in hand; greedy and a numeric hold-up still crack it there", () => {
    const mains = (extra: Partial<LegacyOptions>): Turn[] => arm(deck(), { forceName: "Wayfarer's Bauble", forceTurn: 1, ...extra }).turns.filter((t) => t.main.includes(BAUBLE));
    const on = mains({});
    // With no answer in hand it is cracked on our own turn, as greedy does.
    expect(on.length).toBeGreaterThan(0);
    expect(on.filter((t) => t.held && t.openHeld)).toEqual([]);
    for (const holdUp of [0, 1]) expect(arm(deck(), { forceName: "Wayfarer's Bauble", forceTurn: 1, holdUp }).events.filter((e) => e.kind === "step" && e.card === "search").length, `holdUp ${holdUp}`).toBeGreaterThan(20);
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
    // Not for want of one in hand: with the Bauble cracked or not yet out, four lands beside an answer at {1} cast it.
    expect(s.turns.some((t) => t.openHeld && t.lands === 4 && !out.includes(t) && t.main.includes("cast Vanilla 3"))).toBe(true);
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
    // It is cracked at the end step instead.
    expect(s.turns.some((t) => t.held && t.openHeld && t.stub.includes(PANORAMA))).toBe(true);
  });
  test("SYNTHETIC: ramp limited to sorcery timing, or to our turn, is still cracked in the main phase with an answer in hand", () => {
    for (const timing of ["sorcery", "your-turn"]) {
      const d = [timed(timing), ...times(12, () => answer()), ...times(9, () => vanilla(2)), ...forests(18)];
      const s = arm(d, { forceName: "Wayfarer's Bauble", forceTurn: 1 });
      expect(s.turns.filter((t) => t.held && t.openHeld && t.main.includes(BAUBLE)).length, timing).toBeGreaterThan(20);
      expect(s.turns.filter((t) => t.stub.length > 0), timing).toEqual([]);
    }
  });
  test("no answer in the deck: the hold-up arm is greedy, in the whole result", () => {
    const d = [...times(6, () => real("Wayfarer's Bauble")), ...times(4, () => real("Naya Panorama")), ...times(12, () => vanilla(2)), ...forests(18)];
    const at = (extra: Partial<LegacyOptions>): string => { const { underReserved: _u, underReservedGames: _g, firstHeldTurn: _f, firstHeldSeen: _s, ...r } = arm(d, { landsInHand: "perGame", heldManaUp: "perGame", cardsAvailable: "perGame", ...extra }).res as Record<string, any>; return JSON.stringify(r, (_k, v) => (v instanceof Map ? [...v] : v)); };
    expect(at({ holdUp: 0 })).toBe(at({}));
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
  test("an answer in hand at a decision and gone before the phase ends counts: a discard at random takes the only answer, and no turn before the first that had one differs from greedy's or is under-reserved", () => {
    // "Draw two cards, then discard two cards", at random here (edited: a chosen discard never takes the answer while another card is there). The answer costs {4}: in hand on turn 1 it is never payable, so the turn is under-reserved.
    const atRandom = (): DeckCard => { const c = structuredClone(runFx["Faithless Looting"]) as DeckCard; (c.tags!.units![0]!.steps.find((x) => x.op === "discard") as { random?: boolean }).random = true; return c; };
    const d = [...times(8, atRandom), answer("{4}", 4), ...times(6, () => vanilla(1)), ...times(25, () => basic("Mountain", "R"))];
    const o: Partial<LegacyOptions> = { trials: 400, turns: 6, forceName: "Answer", forceTurn: 1, landsInHand: "perGame", heldManaUp: "perGame", cardsAvailable: "perGame" };
    const greedy = arm(d, { ...o, holdUp: 0 }).res;
    const s = arm(d, o);
    const gone = s.turns.filter((t) => t.openHeld && !t.held && t.turn < 4);
    expect(gone.length).toBeGreaterThan(20);
    const r = holdIdentityViolations(greedy, s.res, 400, 6);
    expect([r.violations, r.first]).toEqual([0, undefined]);
    // The turn the marker names is the one the answer was there on, not a later one or none.
    for (const t of gone) expect(s.res.firstHeldSeen![t.trial], `trial ${t.trial} T${t.turn}`).toBeLessThanOrEqual(t.turn);
    expect(s.res.firstHeldSeen!.every((f, k) => { const e = s.res.firstHeldTurn![k]!; return e === 0 || (f > 0 && f <= e); })).toBe(true);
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
    const d = [...["Wayfarer's Bauble", "Burnished Hart", "Naya Panorama", "Spectral Sailor", "Expedition Map", "Crystal Ball"].flatMap((n) => times(3, () => (n === "Spectral Sailor" ? flashed(costing(real(n), "{2}"), false) : real(n)))), ...times(5, () => answer("{4}", 4)), ...forests(9), ...times(9, () => basic("Island", "U"))];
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

/** Hand-made: a card with this name, type and generic cost that nothing of is read; `flash` prints Flash (`CardTags.faces`). */
const made = (name: string, typeLine: string, mv: number, flash = false): DeckCard => ({ card: { name, typeLine, oracleText: flash ? "Flash" : "", keywords: flash ? ["Flash"] : [], colors: [], colorIdentity: [], manaValue: mv, manaCost: `{${mv}}`, ...(typeLine.startsWith("Creature") ? { power: "1", toughness: "1" } : {}), layout: "normal" }, tags: manaTags([], flash ? { faces: [{ face: 0, keywords: [{ name: "flash" }] }] } : {}) }) as unknown as DeckCard;
const bear = (mv: number): DeckCard => made(`Flash Bear ${mv}`, "Creature — Bear", mv, true);
/** The card with Flash printed on it, or taken off (hand-made). */
const flashed = (dc: DeckCard, on = true): DeckCard => { const { faces: _f, ...tags } = dc.tags!; dc.tags = (on ? { ...tags, faces: [{ face: 0, keywords: [{ name: "flash" }] }] } : tags) as never; return dc; };
const priced = (dc: DeckCard, manaCost: string, manaValue: number): DeckCard => { dc.card = { ...dc.card, manaCost, manaValue } as never; return dc; };
const islands = (n: number): DeckCard[] => times(n, () => basic("Island", "U"));

describe("instants and cards with flash are cast at that end step", () => {
  interface Late extends Turn { hand: string[]; made: number; landsPlayed: number; code: number }
  /** What the phase casts before the hand is noted (ramp and draws): not taken off it again. */
  const EARLY = new Set(["cast Opt", "cast Growth Spiral", "cast Misleading Signpost", "cast Flash Elf", "cast Wayfarer's Bauble", "cast Sol Ring"]);
  /** `arm`, with the hand each turn takes to its end step (what the phase held after its draws, less what it cast after them and discarded), the mana the turn could make, the lands played so far and the do-nothing code. */
  const run = (deck: DeckCard[], extra: Partial<LegacyOptions> = {}): Late[] => {
    const seen = new Map<string, { hand: string[]; made: number }>();
    const s = arm(deck, { landsInHand: "perGame", ...extra, observe: ((g: { trial: number; turn: number; hand: readonly { name: string }[]; made: number }) => { seen.set(`${g.trial}/${g.turn}`, { hand: g.hand.map((c) => c.name), made: g.made }); }) as never });
    const gone = new Map<string, string[]>();
    for (const e of s.events) if (e.kind === "emit" && e.event === EV_DISCARD) { const k = `${e.trial}/${e.turn}`; gone.set(k, [...(gone.get(k) ?? []), e.card]); }
    return s.turns.map((t) => {
      const k = `${t.trial}/${t.turn}`, o = seen.get(k)!, hand = o.hand.slice();
      for (const n of [...t.main.filter((x) => x.startsWith("cast ") && !EARLY.has(x)).map((x) => x.slice(5)), ...(gone.get(k) ?? [])]) hand.splice(hand.indexOf(n), 1);
      return { ...t, hand, made: o.made, landsPlayed: s.res.landsInHandGames!.played[t.turn - 1]![t.trial]!, code: s.res.doNothingGames![t.turn - 1]![t.trial]! };
    });
  };
  const next = (ts: readonly Late[], t: Late): Late => ts.find((x) => x.trial === t.trial && x.turn === t.turn + 1)!;
  const spendable = (t: Late): boolean => t.held && t.turn < 7;

  test("RESERVE: two lands, an answer at {2} and a {2} creature with flash: it is not cast in the main phase and is cast at the end step; one without flash waits", () => {
    const d = [...times(10, () => answer("{2}", 2)), ...times(6, () => bear(2)), ...times(6, () => vanilla(2)), ...forests(18)];
    const at = run(d, { trials: 200 }).filter((t) => spendable(t) && t.openHeld && t.lands === 2);
    const flash = at.filter((t) => t.hand.includes("Flash Bear 2"));
    expect(flash.length).toBeGreaterThan(50);
    for (const t of flash) expect([t.main, t.stub], `trial ${t.trial} T${t.turn}`).toEqual([[], ["cast Flash Bear 2"]]);
    const slow = at.filter((t) => !t.hand.includes("Flash Bear 2") && t.hand.includes("Vanilla 2"));
    expect(slow.length).toBeGreaterThan(20);
    for (const t of slow) expect(t.stub).toEqual([]);
  });
  test("a creature cast there was ours when our next turn began: its {T} ability is used in that main phase (Merfolk Looter with flash, hand-made), and a mana creature's mana is there", () => {
    const LOOT = `draw Merfolk Looter#${real("Merfolk Looter").tags!.units![0]!.clause}`;
    const d = [flashed(real("Merfolk Looter")), ...times(14, () => answer("{2}", 2)), ...islands(25)];
    const ts = run(d, { forceName: "Merfolk Looter", forceTurn: 1, trials: 200 });
    const late = ts.filter((t) => t.stub.includes("cast Merfolk Looter"));
    expect(late.length).toBeGreaterThan(20);
    for (const t of late) { expect(t.stub.filter((x) => x === LOOT)).toEqual([]); expect(next(ts, t).main, `trial ${t.trial} T${t.turn}`).toContain(LOOT); }
    const elf = (): DeckCard => { const c = flashed(pool("Llanowar Elves")); c.card = { ...c.card, name: "Flash Elf" } as never; return c; };
    const es = run([elf(), ...times(14, () => answer("{1}", 1)), ...forests(25)], { forceName: "Flash Elf", forceTurn: 1, trials: 200 });
    const born = es.filter((t) => t.stub.includes("cast Flash Elf"));
    expect(born.length).toBeGreaterThan(20);
    for (const t of born) expect(next(es, t).made, `trial ${t.trial} T${t.turn}`).toBe(next(es, t).lands + 1);
  });
  test("Misleading Signpost cast there makes {U} on our next turn, and, for it enters untapped and is no creature, for the next spell of that end step", () => {
    const ts = run([spell("Misleading Signpost"), ...times(14, () => answer("{2}{U}", 3)), bear(1), ...islands(24)], { forceName: "Misleading Signpost", forceTurn: 1, trials: 300 });
    const late = ts.filter((t) => t.stub.includes("cast Misleading Signpost"));
    expect(late.length).toBeGreaterThan(20);
    for (const t of late) expect(next(ts, t).made, `trial ${t.trial} T${t.turn}`).toBe(next(ts, t).lands + 1);
    const both = late.filter((t) => t.untapped === 3 && t.hand.includes("Flash Bear 1"));
    expect(both.length).toBeGreaterThan(5);
    for (const t of both) expect(t.stub).toEqual(["cast Misleading Signpost", "cast Flash Bear 1"]);
  });
  test("what stays in the hand: an answer, a protection creature with flash, a sorcery, a creature without flash, an artifact that makes mana, Dark Ritual and a land, each with the mana for it there", () => {
    const ward = (): DeckCard => made("Ward Bear", "Creature — Bear", 1, true);
    const d = [...times(6, () => answer("{1}", 1)), ...times(4, ward), ...times(4, () => made("Slow Trick", "Sorcery", 1)), ...times(4, () => vanilla(1)), ...times(4, () => pool("Dark Ritual")), ...times(3, () => pool("Sol Ring")), ...times(4, () => made("Trick", "Instant", 1)), ...times(18, () => basic("Swamp", "B"))];
    const ts = run(d, { trials: 400, protection: new Set(["Ward Bear"]) });
    expect([...new Set(ts.flatMap((t) => t.stub))]).toEqual(["cast Trick"]);
    for (const n of ["Answer", "Ward Bear", "Slow Trick", "Vanilla 1", "Sol Ring", "Dark Ritual", "Swamp"]) expect(ts.filter((t) => spendable(t) && t.untapped > 0 && t.hand.includes(n)).length, n).toBeGreaterThan(20);
    // Every Trick the untapped lands pay is cast.
    for (const t of ts.filter(spendable)) expect(t.stub.length, `trial ${t.trial} T${t.turn}`).toBe(Math.min(t.untapped, count(t.hand, "Trick")));
  });
  test("no land is played there: Opt draws one on a turn that had none to play, and it is played on our next turn", () => {
    const d = [...times(5, () => spell("Opt")), ...times(24, () => answer("{U}", 1)), ...islands(12)];
    const ts = run(d, { trials: 600 });
    let drew = 0;
    for (const t of ts) {
      expect(t.stubLands, `trial ${t.trial} T${t.turn}`).toEqual([]);
      const before = ts.find((x) => x.trial === t.trial && x.turn === t.turn - 1);
      if (!t.stub.includes("cast Opt") || t.hand.includes("Island") || t.lands !== (before?.lands ?? 0)) continue;
      if (next(ts, t).lands > t.lands && !next(ts, t).main.includes("cast Opt")) drew++;
    }
    expect(drew).toBeGreaterThan(20);
  });
  test("Growth Spiral puts its land onto the battlefield there: a land more than the lands played", () => {
    const d = [...times(6, () => spell("Growth Spiral")), ...times(10, () => answer("{G}{U}", 2)), ...forests(12), ...islands(12)];
    const ts = run(d, { trials: 300 });
    let put = 0;
    for (const t of ts) {
      if (!spendable(t)) continue;
      const n = next(ts, t), more = n.lands - t.lands - (n.landsPlayed - t.landsPlayed), casts = count(t.stub, "cast Growth Spiral");
      // A Spiral of the next main phase may put one too; it is not in `made` of this turn, so only turns with none are read.
      if (n.main.includes("cast Growth Spiral")) continue;
      if (casts === 0) expect(more).toBe(0); else { expect(more, `trial ${t.trial} T${t.turn}`).toBeLessThanOrEqual(casts); put += more; if (t.hand.some((x) => x === "Forest" || x === "Island")) expect(more).toBeGreaterThan(0); }
      expect(t.stubLands).toEqual([]);
    }
    expect(put).toBeGreaterThan(50);
  });
  test("THE ORDER, each where the board pays for one thing only: a ramp ability, a ramp spell, a draw spell, a flash creature, a draw ability", () => {
    const elf = priced(flashed(pool("Llanowar Elves")), "{2}", 2); elf.card = { ...elf.card, name: "Flash Elf" } as never;
    const sailor = costing(flashed(real("Spectral Sailor"), false), "{2}");
    // Everything costs {2}, and the answer too, so a turn ends with the two or three sources of the reserve and the saving.
    const d = [...times(2, () => real("Wayfarer's Bauble")), ...times(2, () => structuredClone(elf)), ...times(4, () => priced(spell("Opt"), "{2}", 2)), ...times(3, () => bear(2)), ...times(4, () => structuredClone(sailor)), ...times(9, () => answer("{2}", 2)), ...islands(18)];
    const ts = run(d, { trials: 2000 });
    const DRAW = "draw Spectral Sailor#3", ORDER = [BAUBLE, "cast Flash Elf", "cast Opt", "cast Flash Bear 2", DRAW];
    const won = new Map<string, number>();
    for (const t of ts) {
      // A draw ability of the main phase comes after the hand was noted.
      if (!spendable(t) || t.untapped < 2 || t.untapped > 3 || t.main.includes(DRAW)) continue;
      const out = (n: string, used: string): number => ts.slice(t.trial * 7, t.trial * 7 + t.turn).reduce((k, x) => k + count([...x.main, ...(x.turn < t.turn ? x.stub : [])], `cast ${n}`) - count([...x.main, ...(x.turn < t.turn ? x.stub : [])], used), 0);
      const can = [out("Wayfarer's Bauble", BAUBLE) > 0, t.hand.includes("Flash Elf"), t.hand.includes("Opt"), t.hand.includes("Flash Bear 2"), out("Spectral Sailor", "") > 0];
      const first = can.indexOf(true);
      const did = t.stub.filter((x) => ORDER.includes(x));
      expect(did, `trial ${t.trial} T${t.turn}: ${t.untapped} untapped, ${can.join()}`).toEqual(first < 0 ? [] : [ORDER[first]!]);
      for (let k = first + 1; first >= 0 && k < can.length; k++) if (can[k]) won.set(`${first}${k}`, (won.get(`${first}${k}`) ?? 0) + 1);
    }
    for (const k of ["01", "02", "03", "04", "12", "13", "14", "23", "24", "34"]) expect(won.get(k) ?? 0, k).toBeGreaterThan(5);
  });
  test("THE MOST MANA VALUE: the flash creatures cast there are a set whose total is the most the untapped lands pay, whatever the hand", () => {
    const d = [...[1, 2, 3, 4].flatMap((mv) => times(5, () => bear(mv))), ...times(6, () => answer("{4}", 4)), ...forests(18)];
    let many = 0, notCheapest = 0;
    for (const t of run(d, { trials: 400 })) {
      if (!spendable(t)) continue;
      const mvs = t.hand.filter((x) => x.startsWith("Flash Bear")).map((x) => Number(x.at(-1)));
      let best = 0;
      for (let m = 0; m < 1 << mvs.length; m++) { const n = mvs.reduce((k, v, i) => k + ((m >> i) & 1 ? v : 0), 0); if (n <= t.untapped && n > best) best = n; }
      const got = t.stub.map((x) => Number(x.at(-1)));
      expect(got.reduce((a, b) => a + b, 0), `trial ${t.trial} T${t.turn}: ${mvs.join()} on ${t.untapped}`).toBe(best);
      if (got.length > 1) many++;
      if (got.length > 0 && !got.includes(Math.min(...mvs))) notCheapest++;
    }
    expect(many).toBeGreaterThan(20);
    expect(notCheapest).toBeGreaterThan(20);
  });
  test("a turn whose only cast is made there out of the reserve is still a turn that did nothing (every payable card held)", () => {
    const d = [...times(12, () => answer("{2}", 2)), ...times(6, () => bear(2)), ...forests(20)];
    const at = run(d, { trials: 300 }).filter((t) => spendable(t) && t.openHeld && t.lands >= 2 && t.lands < 4 && t.main.length === 0 && t.stub.length > 0);
    expect(at.length).toBeGreaterThan(50);
    expect([...new Set(at.map((t) => t.code))]).toEqual([2]);
  });
  test("the plain spells cast by a turn (`plainCast`) count those of the end step after it, and a draw or ramp spell is in the count of neither", () => {
    const d = [...times(8, () => answer("{2}", 2)), ...times(5, () => bear(2)), ...times(4, () => vanilla(2)), ...times(4, () => spell("Opt")), ...times(2, () => spell("Misleading Signpost")), ...islands(17)];
    const s = arm(d, { trials: 300 }), plainly = (l: readonly string[]): number => l.filter((x) => /^cast (?:Flash Bear|Vanilla)/.test(x)).length;
    expect(s.turns.filter((t) => plainly(t.stub) > 0).length).toBeGreaterThan(100);
    expect(s.turns.some((t) => t.stub.includes("cast Opt"))).toBe(true);
    const by = Array.from({ length: 300 }, () => 0);
    for (let T = 1; T <= 7; T++) {
      for (const t of s.turns) if (t.turn === T) by[t.trial]! += plainly(t.main) + plainly(t.stub);
      const want: number[] = [];
      for (const n of by) want[n] = (want[n] ?? 0) + 1;
      expect(s.res.plainCast![T - 1], `T${T}`).toEqual(Array.from(want, (x) => x ?? 0));
    }
    // The last turn has no end step before another of ours: nothing is cast there, so its row is its main phase's.
    expect(s.turns.filter((t) => t.turn === 7 && t.stub.length > 0)).toEqual([]);
  });
  test("greedy and the numeric hold-up do nothing at that end step, in a deck of flash cards, abilities and ramp", () => {
    const d = [...times(6, () => answer()), ...times(4, () => bear(2)), ...times(4, () => spell("Opt")), ...times(3, () => real("Spectral Sailor")), spell("Misleading Signpost"), ...times(2, () => real("Wayfarer's Bauble")), ...islands(18)];
    for (const holdUp of [0, 2]) expect(arm(d, { holdUp }).turns.filter((t) => t.stub.length > 0 || t.stubLands.length > 0), `holdUp ${holdUp}`).toEqual([]);
    expect(arm(d).turns.some((t) => t.stub.length > 0)).toBe(true);
  });
  // Hand-made cast triggers ("Whenever you cast a spell, add {C}." and its "first spell each turn" kind), out for nothing on turn 1.
  const engine = (text: string, subject: string, amount: number, over: Parameters<typeof triggerLine>[4] = {}): DeckCard => { const c = made("Engine", "Enchantment", 0); c.card = { ...c.card, oracleText: text } as never; c.tags = manaTags([triggerLine("cast", subject, ["C"], amount, over)]); return c; };
  test("cast triggers trigger there and their mana pays for the next spell there: a {1} instant on one source, then every other in hand", () => {
    const d = [engine("Whenever you cast a spell, add {C}.", "a spell", 1), ...times(14, () => made("Trick", "Instant", 1)), ...times(8, () => answer("{1}", 1)), ...forests(16)];
    const ts = run(d, { forceName: "Engine", forceTurn: 1, trials: 200, castTriggerMana: true }).filter((t) => spendable(t) && t.untapped > 0 && t.hand.includes("Trick"));
    const chain = ts.filter((t) => t.hand.filter((x) => x === "Trick").length > t.untapped);
    expect(chain.length).toBeGreaterThan(10);
    for (const t of ts) expect(t.stub.length, `trial ${t.trial} T${t.turn}`).toBe(count(t.hand, "Trick"));
  });
  test("'your first spell each turn' starts again there: a spell was cast in the main phase, and the first at the end step still makes its mana", () => {
    const d = [engine("Whenever you cast your first spell each turn, add {C}{C}.", "your first spell each turn", 2), ...times(8, () => made("Trick", "Instant", 1)), ...times(10, () => vanilla(1)), ...times(8, () => answer("{1}", 1)), ...forests(16)];
    const ts = run(d, { forceName: "Engine", forceTurn: 1, trials: 1000, castTriggerMana: true });
    let more = 0;
    for (const t of ts) {
      if (!spendable(t) || t.untapped === 0) continue;
      const n = count(t.hand, "Trick");
      expect(t.stub.length, `trial ${t.trial} T${t.turn}`).toBe(Math.min(n, t.untapped + 2));
      if (t.main.length > 0 && n > t.untapped) more++;
    }
    expect(more).toBeGreaterThan(20);
  });
  test("so does a count of spells: one spell of the main phase does not make the first of the end step the turn's second", () => {
    const d = [engine("second", "a spell", 4, { gate: { kind: "unknown", text: "it's the second time" } as never }), ...times(18, () => made("Trick", "Instant", 1)), ...times(8, () => vanilla(1)), ...times(5, () => answer("{1}", 1)), ...forests(10)];
    const ts = run(d, { forceName: "Engine", forceTurn: 1, trials: 1000, castTriggerMana: true });
    let near = 0;
    for (const t of ts) {
      if (!spendable(t) || t.untapped === 0 || t.main.includes("cast Engine")) continue;
      const n = count(t.hand, "Trick");
      expect(t.stub.length, `trial ${t.trial} T${t.turn}`).toBe(Math.min(n, t.untapped < 2 ? t.untapped : t.untapped + 4));
      if (t.main.length === 1 && t.untapped === 1 && n > t.untapped) near++;
    }
    expect(near).toBeGreaterThan(5);
  });
  test("a spell that costs nothing, drawn there, is cast", () => {
    const ts = run([...times(8, () => spell("Opt")), ...times(8, () => made("Free Trick", "Instant", 0)), ...times(10, () => answer("{U}", 1)), ...islands(14)], { trials: 300 });
    expect(ts.filter((t) => t.stub.includes("cast Free Trick")).length).toBeGreaterThan(20);
  });
  test("nothing payable there draws no random number: a game with dear flash cards in hand is the game in which they have no flash, ties and all", () => {
    const deckOf = (flash: boolean): DeckCard[] => [...times(3, () => made("Bear 9", "Creature — Bear", 9, flash)), ...times(3, () => made("Wall 9", "Creature — Wall", 9, flash)), ...times(8, () => answer()), ...times(8, () => vanilla(2)), ...times(8, () => made("Other 2", "Creature — Wall", 2)), ...forests(14)];
    const at = (flash: boolean): unknown => { const s = arm(deckOf(flash), { trials: 200, cardsAvailable: "perGame", heldManaUp: "perGame" }); return s.turns.map((t) => [t.main, t.stub]); };
    expect(at(true)).toEqual(at(false));
  });
  test("SPEED (#1993): a cost of more pips than the end step's untapped sources make is refused by the count, and the game is the one in which every such cost is asked of the payment check (`memoCheck` asks it and throws on a yes)", () => {
    const d = [...times(6, () => made("Flash Wall 5", "Creature — Wall", 5, true)), ...times(6, () => made("Flash Wall 2", "Creature — Wall", 2, true)), ...times(6, () => spell("Opt")), ...times(4, () => real("Wayfarer's Bauble")), ...times(8, () => answer("{U}", 1)), ...islands(14)];
    const at = (memoCheck: boolean): unknown => { const s = arm(d, { memoCheck, trials: 300, turns: 8, cardsAvailable: "perGame", heldManaUp: "perGame" }); return [s.turns.map((t) => [t.main, t.stub]), s.res.manaAt, s.res.plainCast]; };
    const fast = at(false) as [string[][][], unknown, unknown];
    expect(fast).toEqual(at(true));
    // Both are drawn: end steps that cast a wall, and end steps with a dear wall in hand that cast none of them.
    expect(fast[0].filter(([, stub]) => stub!.includes("cast Flash Wall 2")).length).toBeGreaterThan(20);
    expect(fast[0].filter(([, stub]) => stub!.includes("cast Flash Wall 5")).length).toBeGreaterThan(5);
  });
  test("a cast there is a real cast: enters triggers draw (Elvish Visionary with flash, hand-made), landfall pays (Lotus Cobra and Growth Spiral), and ten turns of such a deck pass the zone, board and memo checks", () => {
    const vis = (): DeckCard => flashed(structuredClone(runFx["Elvish Visionary"]) as DeckCard);
    const d = [...times(4, vis), ...times(6, () => pool("Lotus Cobra")), ...times(6, () => spell("Growth Spiral")), ...times(3, () => spell("Opt")), ...times(2, () => spell("Misleading Signpost")), ...times(3, () => bear(1)), ...times(2, () => bear(3)), ...times(2, () => real("Naya Panorama")), ...times(2, () => real("Wayfarer's Bauble")), ...times(2, () => real("Spectral Sailor")), engine("Whenever you cast a spell, add {C}.", "a spell", 1), ...times(6, () => answer("{G}{U}", 2)), ...forests(12), ...islands(12)];
    const ts = run(d, { trials: 400, turns: 10, castTriggerMana: true, scalingLiteral: true, heldManaUp: "histogram" });
    const at = ts.filter((t) => t.stub.includes("cast Elvish Visionary"));
    expect(at.length).toBeGreaterThan(20);
    for (const t of at) expect(t.stub.some((x) => x.startsWith("draw Elvish Visionary"))).toBe(true);
    expect(new Set(ts.flatMap((t) => t.stub.filter((x) => x.startsWith("cast ")))).size).toBeGreaterThanOrEqual(7);
    for (const t of ts) if (t.turn === 10 || !ts.some((x) => x.trial === t.trial && x.turn <= t.turn && x.held)) expect(t.stub).toEqual([]);
    // Landfall: with no cast trigger, a Growth Spiral on two untapped sources and a Cobra out is followed by a {1} spell its land paid for.
    const cobra = run([...times(8, () => pool("Lotus Cobra")), ...times(6, () => spell("Growth Spiral")), ...times(6, () => bear(1)), ...times(8, () => answer("{G}{U}", 2)), ...forests(12), ...islands(12)], { trials: 600 });
    expect(cobra.filter((t) => t.untapped === 2 && t.stub.includes("cast Growth Spiral") && t.stub.includes("cast Flash Bear 1")).length).toBeGreaterThan(3);
  });
});
