/** THE PILOT USES ACTIVATED ABILITIES (the "activations run" unit, T3 and T4, #1993; owner rulings 2026-12-21). Real rows from Mongo at DERIVE 637 (`__fixtures__/activation-cards.json`); the basics, the vanilla creatures and the edited cards are hand-made and say so. Every game runs with the engine's own checks on: the zones (`zoneCheck`), the boards (`boardCheck`), the memos (`memoCheck`). */
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import type { DeckCard } from "../../types.js";
import { manaTags } from "../../mana-test-support.js";
import goldfishCards from "../../fixtures/goldfish-cards.json" with { type: "json" };
import { EV_CAST, EV_DIES, EV_ENTERS, EV_SACRIFICE } from "./events.js";
import { boardCheck, simulateLegacy, zoneCheck, type LegacyOptions } from "./legacy.js";

const fx = JSON.parse(readFileSync(new URL("./__fixtures__/activation-cards.json", import.meta.url), "utf8")) as Record<string, unknown>;
const real = (n: string): DeckCard => structuredClone(fx[n]) as DeckCard;
const basic = (name: string, c: string): DeckCard => ({ card: { name, typeLine: `Basic Land — ${name}`, oracleText: `({T}: Add {${c}}.)`, keywords: [], colors: [], colorIdentity: [c], producedMana: [c], manaValue: 0, manaCost: "", layout: "normal" }, tags: null }) as unknown as DeckCard;
const forests = (n: number): DeckCard[] => Array.from({ length: n }, () => basic("Forest", "G"));
const islands = (n: number): DeckCard[] => Array.from({ length: n }, () => basic("Island", "U"));

type Trace = Parameters<NonNullable<LegacyOptions["clauseTrace"]>>[0];
interface Seen { turns: { trial: number; turn: number; lands: number; made: number; tappedNow: number; names: readonly string[] }[]; events: Trace[] }
/** Plays `deck` with one named card drawn by turn 1. */
const play = (deck: DeckCard[], extra: Partial<LegacyOptions> = {}): Seen => {
  const out: Seen = { turns: [], events: [] };
  simulateLegacy(deck, {
    answers: new Set<string>(), protection: new Set<string>(), trials: 30, turns: 6, seed: 5, mulligan: false, memoCheck: true, forceTurn: 1,
    observe: (g: { trial: number; turn: number; landsOnBoard: number; made: number; tappedNow: number; landNames: readonly string[] }) => { out.turns.push({ trial: g.trial, turn: g.turn, lands: g.landsOnBoard, made: g.made, tappedNow: g.tappedNow, names: g.landNames }); },
    clauseTrace: (e: Trace) => { out.events.push(e); },
    ...extra,
  } as LegacyOptions);
  return out;
};
/** The distinct values of a turn over the games. */
const at = (s: Seen, turn: number, f: "lands" | "made" | "tappedNow"): number[] => [...new Set(s.turns.filter((x) => x.turn === turn).map((x) => x[f]))].sort((a, b) => a - b);
/** How often a clause's step ran, per game, on a turn. */
const steps = (s: Seen, clause: string, op: string, turn: number, trial: number): number => s.events.filter((e) => e.kind === "step" && e.clause === clause && e.card === op && e.turn === turn && e.trial === trial).length;
const TRIALS = Array.from({ length: 30 }, (_, i) => i);

beforeAll(() => { zoneCheck.on = true; boardCheck.on = true; });
afterAll(() => { zoneCheck.on = false; boardCheck.on = false; });

describe("window 1: before the spells, ramp that gives up no mana source, then free draws", () => {
  test("Wayfarer's Bauble among Forests: cast turn 1, cracked turn 2, four lands on turn 3; the land it finds enters tapped", () => {
    const s = play([real("Wayfarer's Bauble"), ...forests(39)], { forceName: "Wayfarer's Bauble" });
    expect([at(s, 1, "lands"), at(s, 2, "lands"), at(s, 3, "lands")]).toEqual([[1], [3], [4]]);
    expect(at(s, 2, "tappedNow")).toEqual([1]);
    expect([at(s, 2, "made"), at(s, 3, "made")]).toEqual([[2], [4]]);
    for (const t of TRIALS) expect(steps(s, "Wayfarer's Bauble#1", "search", 2, t)).toBe(1);
  });
  test("Burnished Hart: cast turn 3, two lands on turn 4", () => {
    const s = play([real("Burnished Hart"), ...forests(39)], { forceName: "Burnished Hart" });
    expect([at(s, 3, "lands"), at(s, 4, "lands"), at(s, 5, "lands")]).toEqual([[3], [6], [7]]);
  });
  test("Sakura-Tribe Elder: cast and cracked on turn 2, sacrificed and dead (its events fire before the land enters), out of play afterwards; one land and not two", () => {
    const s = play([real("Sakura-Tribe Elder"), ...forests(39)], { forceName: "Sakura-Tribe Elder" });
    expect([at(s, 2, "lands"), at(s, 3, "lands")]).toEqual([[3], [4]]);
    expect(at(s, 2, "tappedNow")).toEqual([1]);
    const game = s.events.filter((e) => e.trial === 0 && e.turn === 2 && e.kind === "emit" && [EV_SACRIFICE, EV_DIES, EV_ENTERS].includes(e.event)).map((e) => [e.event, e.card]);
    expect(game).toEqual([[EV_ENTERS, "Forest"], [EV_ENTERS, "Sakura-Tribe Elder"], [EV_SACRIFICE, "Sakura-Tribe Elder"], [EV_DIES, "Sakura-Tribe Elder"], [EV_ENTERS, "Forest"]]);
    expect(zoneCheck.board.some((p) => p.card?.name === "Sakura-Tribe Elder")).toBe(false);
  });
  test("Merfolk Looter: nothing on the turn it enters (summoning sick), then one loot a turn", () => {
    const s = play([real("Merfolk Looter"), ...islands(39)], { forceName: "Merfolk Looter" });
    for (const t of TRIALS) expect([1, 2, 3, 4, 5].map((n) => [steps(s, "Merfolk Looter#1", "draw", n, t), steps(s, "Merfolk Looter#1", "discard", n, t)])).toEqual([[0, 0], [0, 0], [1, 1], [1, 1], [1, 1]]);
  });
  test("ramp is before the free draw: with a Hart and a Looter out, the search is resolved first", () => {
    const s = play([real("Burnished Hart"), ...Array.from({ length: 12 }, () => real("Merfolk Looter")), ...islands(27)], { forceName: "Burnished Hart", trials: 60 });
    let both = 0;
    for (let t = 0; t < 60; t++) for (let n = 1; n <= 6; n++) {
      const ops = s.events.filter((e) => e.trial === t && e.turn === n && e.kind === "step").map((e) => e.card);
      if (!ops.includes("search") || !ops.includes("draw")) continue;
      both++;
      expect(ops.indexOf("search")).toBeLessThan(ops.indexOf("draw"));
    }
    expect(both).toBeGreaterThan(5);
  });
  test("a reference arm uses no activated ability (its payments know no {T} of an ability): hindsight taps, the ledger, the E2 trace, the commit checks; the Bauble stays and the Elder is cast as a plain creature", () => {
    const arms: Partial<LegacyOptions>[] = [{ taps: "hindsight" }, { pay: "ledger" }, { e2Trace: () => {} }, { taps: "hindsight", commitChecks: true, commitTrace: () => {} }];
    for (const arm of arms) for (const name of ["Wayfarer's Bauble", "Sakura-Tribe Elder"]) {
      const s = play([real(name), ...forests(39)], { forceName: name, ...arm });
      expect([at(s, 3, "lands"), at(s, 5, "lands")], `${name} ${Object.keys(arm)}`).toEqual([[3], [5]]);
      expect(s.events.filter((e) => e.kind === "emit" && e.event === EV_ENTERS && e.card === name).length).toBe(30);
      expect(s.events.some((e) => e.kind === "step")).toBe(false);
    }
  });
});

/** A vanilla creature of `power` (hand-made: no tags, so it is played as printed). */
const bear = (power: number, manaCost: string, manaValue: number): DeckCard => ({ card: { name: `Bear ${power}`, typeLine: "Creature — Bear", oracleText: "", keywords: [], colors: ["G"], colorIdentity: ["G"], manaValue, manaCost, power: String(power), toughness: "3", layout: "normal" }, tags: null }) as unknown as DeckCard;
const times = (n: number, f: () => DeckCard): DeckCard[] => Array.from({ length: n }, f);
/** The events of one turn of one game, in order: a cast ("cast X"), an activation's or a spell's step ("draw Card#1"). */
const line = (s: Seen, trial: number, turn: number): string[] => s.events.filter((e) => e.trial === trial && e.turn === turn && (e.kind === "step" || (e.kind === "emit" && e.event === EV_CAST))).map((e) => (e.kind === "step" ? `${e.card} ${e.clause}` : `cast ${e.card}`));
const everyTurn = (s: Seen): { trial: number; turn: number; lands: number; names: readonly string[]; l: string[] }[] => s.turns.map((x) => ({ trial: x.trial, turn: x.turn, lands: x.lands, names: x.names, l: line(s, x.trial, x.turn) }));
const count = (l: readonly string[], x: string): number => l.filter((y) => y === x).length;
/** The turn a card was cast, or Infinity. */
const castTurn = (s: Seen, trial: number, name: string): number => Math.min(Infinity, ...s.events.filter((e) => e.trial === trial && e.kind === "emit" && e.event === EV_CAST && e.card === name).map((e) => e.turn));

describe("window 2: after the spells, everything else, cheapest first, the minor effects last", () => {
  test("Naya Panorama is cracked only after the turn's spells, and its sacrifice is real: one land for another, and it is gone", () => {
    const s = play([real("Naya Panorama"), ...forests(21), ...times(18, () => bear(2, "{1}{G}", 2))], { forceName: "Naya Panorama", turns: 8, trials: 60 });
    let cracked = 0, withCast = 0;
    for (const x of everyTurn(s)) {
      const at = x.l.indexOf("search Naya Panorama#2");
      if (at < 0) continue;
      cracked++;
      const last = Math.max(-1, ...x.l.map((y, i) => (y.startsWith("cast") ? i : -1)));
      if (last >= 0) { withCast++; expect(last).toBeLessThan(at); }
      const next = s.turns.find((y) => y.trial === x.trial && y.turn === x.turn + 1);
      expect(x.names).toContain("Naya Panorama");
      if (next !== undefined) expect(next.names).not.toContain("Naya Panorama");
    }
    expect(cracked).toBeGreaterThan(30);
    expect(withCast).toBeGreaterThan(5);
  });
  test("two Panoramas on four lands are both cracked in one turn: the first to leave does not make the ledger read its tap against another land", () => {
    const s = play([...times(24, () => real("Naya Panorama")), ...forests(16)], { trials: 120 });
    const both = everyTurn(s).filter((x) => x.lands === 4 && x.names.filter((n) => n === "Naya Panorama").length === 2);
    expect(both.length).toBeGreaterThan(5);
    for (const x of both) expect(count(x.l, "search Naya Panorama#2"), `trial ${x.trial} T${x.turn}`).toBe(2);
    // One Panorama and one other land: its own mana does not pay for it, the other land's does.
    for (const x of everyTurn(s).filter((y) => y.lands === 1)) expect(count(x.l, "search Naya Panorama#2")).toBe(0);
  });
  test("Expedition Map: cast turn 1, on turn 2 it puts a land card in the hand", () => {
    const s = play([real("Expedition Map"), ...forests(39)], { forceName: "Expedition Map" });
    for (const t of TRIALS) {
      const ev = s.events.filter((e) => e.trial === t && e.turn === 2 && e.kind === "step" && e.clause === "Expedition Map#1");
      expect(ev.map((e) => e.card)).toEqual(["search", "reveal", "put", "shuffle"]);
      expect(ev[3]!.hand).toBe(ev[0]!.hand + 1);
    }
  });
  test("Spectral Sailor draws for {3}{U} as often as the turn can pay: twice on eight lands with two Islands, never more than the Islands or the lands allow, never less than once when both allow it", () => {
    const s = play([real("Spectral Sailor"), ...islands(9), ...forests(40)], { forceName: "Spectral Sailor", turns: 9, trials: 120 });
    const seen = new Set<string>();
    for (const x of everyTurn(s)) {
      if (castTurn(s, x.trial, "Spectral Sailor") >= x.turn) continue;
      const blue = x.names.filter((n) => n === "Island").length, want = Math.min(Math.floor(x.lands / 4), blue);
      const n = count(x.l, "draw Spectral Sailor#3");
      // The first payment may tap both Islands (equally flexible sources go in the order they entered), so a second is not always left: `canUse`'s CEILING.
      expect(n, `trial ${x.trial} T${x.turn}: ${x.lands} lands, ${blue} Islands`).toBeLessThanOrEqual(want);
      if (want > 0) expect(n).toBeGreaterThan(0);
      seen.add(`${x.lands}/${Math.min(blue, 2)}/${n}`);
    }
    for (const k of ["8/2/2", "8/1/1", "7/2/1"]) expect(seen).toContain(k);
  });
  test("Bonders' Enclave draws only with a creature of power 4 or greater out, and only on three other lands; with power 3 it never does", () => {
    const deck = (power: number): DeckCard[] => [real("Bonders' Enclave"), ...forests(27), ...times(12, () => bear(power, "{3}{G}", 4))];
    const s = play(deck(4), { forceName: "Bonders' Enclave", turns: 9, trials: 60 });
    let drew = 0;
    for (const x of everyTurn(s)) {
      const n = count(x.l, "draw Bonders' Enclave#2");
      if (n === 0) continue;
      drew++;
      expect(n).toBe(1);
      expect(castTurn(s, x.trial, "Bear 4")).toBeLessThanOrEqual(x.turn);
      expect(x.lands).toBeGreaterThanOrEqual(4);
    }
    expect(drew).toBeGreaterThan(20);
    expect(play(deck(3), { forceName: "Bonders' Enclave", turns: 9, trials: 60 }).events.some((e) => e.clause === "Bonders' Enclave#2")).toBe(false);
  });
  test("Mind Stone and Commander's Sphere are kept while a card is in the hand, and given up for one when it is empty", () => {
    const titan = { card: { name: "Titan", typeLine: "Creature — Giant", oracleText: "", keywords: [], colors: [], colorIdentity: [], manaValue: 20, manaCost: "{20}", power: "9", toughness: "9", layout: "normal" }, tags: null } as unknown as DeckCard;
    const rocks = [...times(6, () => real("Mind Stone")), ...times(6, () => real("Commander's Sphere"))];
    const gone = (s: ReturnType<typeof play>): boolean => s.events.some((e) => e.kind === "emit" && e.event === EV_SACRIFICE);
    const s = play([titan, ...rocks, ...forests(27)], { forceName: "Titan", turns: 8 });
    // A hand of eight discards the Titan at the cleanup: those games hold no card from then on.
    const lost = new Set(s.events.filter((e) => e.card === "Titan").map((e) => e.trial));
    s.events = s.events.filter((e) => !lost.has(e.trial));
    expect(lost.size).toBeLessThan(20);
    expect(s.events.some((e) => e.kind === "emit" && e.event === EV_CAST && e.card === "Mind Stone")).toBe(true);
    expect(s.events.some((e) => e.kind === "step") || gone(s)).toBe(false);
    expect(gone(play([...rocks, ...forests(28)], { turns: 8 }))).toBe(true);
  });
  test("a scry runs, and last: Crystal Ball ({1}) waits for the dearer draw of a Spectral Sailor", () => {
    const s = play([real("Crystal Ball"), ...times(12, () => real("Spectral Sailor")), ...islands(27)], { forceName: "Crystal Ball", turns: 9 });
    let both = 0, alone = 0;
    for (const x of everyTurn(s)) {
      const scry = x.l.indexOf("scry Crystal Ball#1"), draw = x.l.lastIndexOf("draw Spectral Sailor#3");
      if (scry < 0) continue;
      if (draw < 0) { alone++; continue; }
      both++;
      expect(draw).toBeLessThan(scry);
    }
    expect(both).toBeGreaterThan(5);
    expect(alone).toBeGreaterThan(5);
  });
  test("Intrepid Tenderfoot (sorcery timing) runs; Augur il-Vec (its upkeep) never does", () => {
    const s = play([real("Intrepid Tenderfoot"), ...forests(39)], { forceName: "Intrepid Tenderfoot", turns: 7 });
    expect(s.events.some((e) => e.kind === "step" && e.clause === "Intrepid Tenderfoot#1" && e.card === "add-counter")).toBe(true);
    const plains = times(39, () => basic("Plains", "W"));
    const a = play([real("Augur il-Vec"), ...plains], { forceName: "Augur il-Vec", turns: 7 });
    expect(a.events.some((e) => e.kind === "emit" && e.event === EV_CAST && e.card === "Augur il-Vec")).toBe(true);
    expect(a.events.some((e) => e.kind === "step")).toBe(false);
  });
  test("ramp window 1 could not use gets another look: a Bauble cast from turn 3 on is cracked the turn it is cast", () => {
    const s = play([real("Wayfarer's Bauble"), ...forests(39)], { forceName: "Wayfarer's Bauble", forceTurn: 6, trials: 60 });
    let late = 0;
    for (let t = 0; t < 60; t++) {
      const n = castTurn(s, t, "Wayfarer's Bauble");
      if (n < 3 || n > 6) continue;
      late++;
      expect(line(s, t, n)).toEqual(["cast Wayfarer's Bauble", "search Wayfarer's Bauble#1", "put Wayfarer's Bauble#1", "shuffle Wayfarer's Bauble#1"]);
    }
    expect(late).toBeGreaterThan(5);
  });
  // The ramp is limited to sorcery timing (hand-made), so the hold-up arm uses it in the main phase; ramp with no such limit waits for the end step before our turn, where nothing is kept back (`end-step-spend.test.ts`).
  test("the hold-up arm pays only from above its reserve: a {1} instant in hand keeps a land up through a Bauble and a Panorama, and greedy keeps none", () => {
    const answer = { card: { name: "Answer", typeLine: "Instant", oracleText: "", keywords: [], colors: [], colorIdentity: [], manaValue: 1, manaCost: "{1}", layout: "normal" }, tags: manaTags([]) } as unknown as DeckCard;
    const first = (name: string, clause: string, holdUp: 0 | "held"): number[] => {
      const slow = (): DeckCard => { const c = real(name); c.tags!.units = c.tags!.units!.map((u) => (`${name}#${u.clause}` === clause ? { ...u, limits: { timing: "sorcery" } } : u)) as never; return c; };
      const s = play([answer, ...times(20, slow), ...forests(19)], { forceName: "Answer", answers: new Set(["Answer"]), holdUp, trials: 80 } as Partial<LegacyOptions>);
      return [...new Set(everyTurn(s).filter((x) => x.l.includes(`search ${clause}`)).map((x) => x.lands))].sort((a, b) => a - b);
    };
    // The lands in play as the window opens. A Bauble needs two and keeps one more; a Panorama's crack takes itself and one other, and keeps one more. (Window 1's Bauble is counted after its land has entered.)
    const greedy = first("Naya Panorama", "Naya Panorama#2", 0), held = first("Naya Panorama", "Naya Panorama#2", "held");
    expect([greedy[0], held[0]]).toEqual([2, 3]);
    const g2 = first("Wayfarer's Bauble", "Wayfarer's Bauble#1", 0), h2 = first("Wayfarer's Bauble", "Wayfarer's Bauble#1", "held");
    expect([g2[0], h2[0]]).toEqual([3, 4]);
  });
  test("SYNTHETIC: 'only once each turn' is counted on the permanent and starts again each turn (no card of the corpus that runs prints one)", () => {
    const sailor = real("Spectral Sailor");
    sailor.tags!.units = sailor.tags!.units!.map((u) => (u.clause === 3 ? { ...u, limits: { perTurn: 1 } } : u));
    const s = play([sailor, ...islands(39)], { forceName: "Spectral Sailor", turns: 9 });
    for (const x of everyTurn(s)) if (x.turn > 1) expect(count(x.l, "draw Spectral Sailor#3"), `T${x.turn}`).toBe(x.lands >= 4 ? 1 : 0);
  });
  test("SYNTHETIC: a source the investment step pays for never registers its put as well: Incubation Druid with a put it can pay as an activation", () => {
    const druid = structuredClone((goldfishCards as unknown as DeckCard[]).find((c) => c.card.name === "Incubation Druid")!), foot = real("Intrepid Tenderfoot");
    const base = druid.tags!.abilities.length;
    const put = foot.tags!.units![0]!;
    const deck = (lines: boolean): DeckCard[] => [{ card: { ...druid.card, oracleText: `{T}: Add {G}.\n${foot.card.oracleText}`, keywords: [] }, tags: { ...druid.tags!, ...(lines ? {} : { manaLines: undefined }), abilities: [...druid.tags!.abilities, ...foot.tags!.abilities.map((a) => ({ ...a, clause: 2 }))], units: [{ clause: 1, kind: "activated", mana: true, cost: { tap: true }, steps: [{ op: "add-mana" }], read: { complete: true, unread: [] } }, { ...put, clause: 2, steps: put.steps.map((x) => ({ ...x, abilities: x.abilities?.map((i) => i + base) })) }] } } as unknown as DeckCard, ...forests(39)];
    const puts = (lines: boolean): number => play(deck(lines), { forceName: "Incubation Druid", turns: 8 }).events.filter((e) => e.kind === "step" && e.card === "add-counter").length;
    expect(puts(false), "the control: the same card with no investment uses the put").toBeGreaterThan(0);
    expect(puts(true)).toBe(0);
  });
  for (const holdUp of [0, "held"] as const) test(`a deck of many activations, with a gate, scaling and a hold-up (${holdUp}): the engine's own checks are silent over 10 turns`, () => {
    const answer = { card: { name: "Answer", typeLine: "Instant", oracleText: "", keywords: [], colors: ["U"], colorIdentity: ["U"], manaValue: 2, manaCost: "{1}{U}", layout: "normal" }, tags: manaTags([]) } as unknown as DeckCard;
    const deck = [answer, answer, ...Object.keys(fx).filter((n) => n !== "Forest").flatMap((n) => [real(n), real(n)]), ...forests(16), ...islands(16), ...times(6, () => bear(4, "{2}{G}", 3))].map((x) => ({ ...x }));
    const s = play(deck, { holdUp, turns: 10, trials: 60, answers: new Set(["Answer"]), scalingLiteral: true, castTriggerMana: true, heldManaUp: "histogram", doNothing: "histogram" } as Partial<LegacyOptions>);
    expect(new Set(s.events.filter((e) => e.kind === "step").map((e) => e.clause)).size).toBeGreaterThan(12);
  });
});
