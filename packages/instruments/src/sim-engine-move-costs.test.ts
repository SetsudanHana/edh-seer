/** `sim-engine-move.ts --mode costs` (#1993): each gate holds on decks played here, and fails on a fault planted for it. The cards are the engine's own fixtures (real rows); no decklist is read. */
import { readFileSync } from "node:fs";
import { describe, expect, test, vi } from "vitest";
import type { DeckCard } from "@edh-seer/matcher/types";
import { movedChange } from "./sim-engine-move-core.js";
import { portDeck, type PortDeck } from "./sim-engine-port-core.js";
import { addTo, changeOf, evaluateCosts, KINDS, noCauses, noKinds, noNotes, noSums, PREREG_SHA, printedSize, refusal, shortOf, touchedList, touchedOf, landDeck, costsMarkdown, type CostsDeck, type CostsRow, type Kind } from "./sim-engine-move-costs-core.js";
import { costsRun, isTutor, keepUnexplained, playArm, tutorMovers, type Faults } from "./sim-engine-move-costs-run.js";

vi.setConfig({ testTimeout: 60_000 });
const file = (n: string): Record<string, DeckCard> => JSON.parse(readFileSync(new URL(`../../matcher/src/sim/engine/__fixtures__/${n}.json`, import.meta.url), "utf8")) as Record<string, DeckCard>;
const extra = file("extra-cost-cards"), half = file("half-cards"), top = file("clause-library-top-cards");
const basic = (name: string, c: string): DeckCard => ({ card: { name, typeLine: `Basic Land — ${name}`, oracleText: `({T}: Add {${c}}.)`, keywords: [], colors: [], colorIdentity: [c], producedMana: [c], manaValue: 0, manaCost: "", layout: "normal" }, tags: null }) as unknown as DeckCard;
const vanilla = (mv: number, name = `Vanilla ${mv}`, typeLine = "Creature — Bear"): DeckCard => ({ card: { name, typeLine, oracleText: "", keywords: [], colors: [], colorIdentity: [], manaValue: mv, manaCost: `{${mv}}`, power: "1", toughness: "1", layout: "normal" }, tags: null }) as unknown as DeckCard;
const lands = [basic("Forest", "G"), basic("Swamp", "B"), basic("Mountain", "R")];
/** Sixty cards: four of each name, the vanillas, and lands of three colours. */
const deck = (id: string, names: string[], from = extra): PortDeck => {
  const cards = names.flatMap((n) => Array.from({ length: 4 }, () => from[n]!)), bears = Array.from({ length: 36 - cards.length }, (_, i) => vanilla(1 + (i % 6)));
  return portDeck({ id, commanders: [vanilla(4, "Chief", "Legendary Creature — Bear")], library: [...cards, ...bears, ...Array.from({ length: 24 }, (_, i) => lands[i % 3]!)] });
};
const GAMES = 60;
const runOf = (d: PortDeck, f?: Faults): CostsDeck => ({ deck: d.id, ...costsRun(d, GAMES, f) });
const gate = (d: CostsDeck[], rule: string, full = false): { pass: boolean; detail: string } => evaluateCosts(d, full).gates.find((g) => g.rule.startsWith(rule))!;
/** A deck that holds touched cards of one kind alone. */
const OF_KIND: Record<Kind, PortDeck> = {
  "half card": deck("half", ["Staff of Nin", "Thragtusk"], half),
  "extra cost of a spell": deck("spell", ["Thrill of Possibility", "Culling the Weak", "Village Rites"]),
  "ability with a cost": deck("ability", ["Vampiric Rites", "War Room", "Mind Stone"]),
  "DERIVE 639": deck("found", ["Skyshroud Claim"]),
};
const none = deck("none", ["Sol Ring", "Night's Whisper"]);
const mixed = deck("mixed", ["Thrill of Possibility", "Harrow", "Crop Rotation", "Culling the Weak", "War Room", "Mind Stone"]);

describe("decks played", () => {
  test("a deck that holds none is the same in every arm, and every gate holds", () => {
    const r = runOf(none), v = evaluateCosts([r], false);
    expect([r.touched, r.outside, r.rows.length]).toEqual([{ A: [], AB: [] }, [], 4]);
    expect(r.rows.every((x) => x.identical && x.moved === 0)).toBe(true);
    expect(v.gates.filter((g) => !g.pass)).toEqual([]);
  });
  for (const k of KINDS) test(`${k}: its deck is read, moves and is explained; with that kind not read, R1 and R2 fail`, () => {
    const r = runOf(OF_KIND[k]);
    expect(new Set(r.touched.AB.flatMap((t) => t.kinds))).toEqual(new Set([k]));
    expect([r.threw, r.outside]).toEqual([undefined, []]);
    expect(r.rows.find((x) => x.play === "greedy" && x.versus === "AB")!.moved).toBeGreaterThan(5);
    expect([gate([r], "R1").pass, gate([r], "R2").pass, gate([r], "R3").pass]).toEqual([true, true, true]);
    const blind = runOf(OF_KIND[k], { blind: k });
    expect(blind.touched.AB).toEqual([]);
    expect([gate([blind], "R1").pass, gate([blind], "R2").pass]).toEqual([false, false]);
    expect(blind.outside.length).toBeGreaterThan(0);
  });
  test("arm A alone moves the deck of half cards, and only extra costs the others", () => {
    const moved = (k: Kind): number => runOf(OF_KIND[k]).rows.find((x) => x.play === "greedy" && x.versus === "A")!.moved;
    expect(moved("half card")).toBeGreaterThan(5);
    expect(KINDS.slice(1).map(moved)).toEqual([0, 0, 0]);
  });
  test("a kind that no deck of the registered run holds fails R1: its reader is broken or the database is older than it", () => {
    expect(gate([runOf(OF_KIND["half card"])], "R1", true)).toMatchObject({ pass: false, detail: expect.stringContaining("NO CARD READ as extra cost of a spell, ability with a cost, DERIVE 639") as string });
  });
  test("a game is explained by a sighting: with none recorded R2 fails", () => {
    const r = runOf(mixed), un = runOf(mixed, { unseen: true });
    expect(gate([r], "R2").pass).toBe(true);
    expect(gate([un], "R2").pass).toBe(false);
    expect(un.rows[1]!.firstUnexplained[0]).toMatchObject({ deck: "mixed", versus: "AB" });
  });
  test("a fetched land weighed without the waiting cards is explained by the rule's second half, and by nothing without a card that waits", () => {
    // One card that waits, of a colour of its own, in a deck of fetchlands: the weight of that colour is what moves.
    const d = portDeck({ id: "weight", commanders: [vanilla(4, "Chief", "Legendary Creature — Bear")], library: [...Array.from({ length: 12 }, () => extra["Windswept Heath"]!), extra["Culling the Weak"]!, ...Array.from({ length: 30 }, (_, i) => vanilla(2 + (i % 5))), ...Array.from({ length: 24 }, (_, i) => ({ card: { ...lands[i % 2]!.card, typeLine: i % 2 === 0 ? "Basic Land — Forest" : "Land — Swamp Forest" }, tags: null }) as unknown as DeckCard)] });
    const r = { deck: d.id, ...costsRun(d, 400) }, ab = r.rows.find((x) => x.play === "greedy" && x.versus === "AB")!;
    expect(r.waits).toEqual(["Culling the Weak"]);
    expect(ab.weighed).toBeGreaterThan(0);
    expect(gate([r], "R2").pass).toBe(true);
    // The same games with the card that waits not read as one.
    expect(gate([{ deck: d.id, ...costsRun(d, 400, { ready: true }) }], "R2").pass).toBe(false);
  });
  test("the touched cards are those of the comparison: one that only arm A reads otherwise explains no game of AB, and the other way round", () => {
    const reading = (over: object) => ({ name: "Locust", commander: false, land: false, basic: false, permanent: true, held: false, run: [1], acts: [], half: false, foundPut: [], marks: "plain", ...over }) as unknown as Parameters<typeof touchedOf>[0][number];
    const off = [reading({})], a = [reading({ run: [1, 2], half: true })], both = [reading({})];
    expect([[...touchedOf(off, a, both, "A").touched.keys()], [...touchedOf(off, a, both, "AB").touched.keys()]]).toEqual([["Locust"], []]);
    // Thrill of Possibility is paid for in AB alone: A against 0 has no card of T, and is the same, where AB is not.
    const r = runOf(OF_KIND["extra cost of a spell"]);
    expect([r.touched.A, r.touched.AB.length > 0]).toEqual([[], true]);
    expect(r.rows.map((x) => [x.versus, x.cardsOfT > 0])).toEqual([["A", false], ["AB", true], ["A", false], ["AB", true]]);
    // A comparison with none that moved fails R1, though the deck's other comparison holds some.
    expect(gate([r], "R1").pass).toBe(true);
    expect(gate([{ ...r, rows: r.rows.map((x) => (x.versus === "A" ? { ...x, moved: 1, identical: false } : x)) }], "R1").pass).toBe(false);
  });
  test("a second kind of land given up is seen beside one that both arms use: Blighted Woodland beside Naya Panorama", () => {
    const panorama = file("activation-cards")["Naya Panorama"]!;
    const of = (n: number): CostsRow => { const d = portDeck({ id: "both", commanders: [vanilla(7, "Chief", "Legendary Creature — Bear")], library: [...Array.from({ length: 10 }, () => extra["Blighted Woodland"]!), ...Array.from({ length: n }, () => panorama), ...Array.from({ length: 26 }, () => vanilla(8)), ...Array.from({ length: 24 - n }, () => lands[0]!)] }); return costsRun(d, 600).rows.find((r) => r.play === "greedy" && r.versus === "AB")!; };
    const p6 = of(8).p6;
    expect(p6["a nonbasic land given up"].won + p6["a nonbasic land given up"].lost).toBeGreaterThan(0);
    expect(p6["none of these"]).toEqual({ lost: 0, won: 0 });
  });
  test("a nonbasic land that gives itself up for lands is a nonbasic land given up", () => {
    // Nothing to cast before turn 7: the mana goes into the land's ability, which puts two lands for the one given up.
    const d = portDeck({ id: "woodland", commanders: [vanilla(7, "Chief", "Legendary Creature — Bear")], library: [...Array.from({ length: 10 }, () => extra["Blighted Woodland"]!), ...Array.from({ length: 26 }, () => vanilla(8)), ...Array.from({ length: 24 }, () => lands[0]!)] });
    const row = runOf(d).rows.find((x) => x.play === "greedy" && x.versus === "AB")!;
    expect(row.p6["a nonbasic land given up"].won).toBeGreaterThan(0);
    expect(row.p6["none of these"].won).toBe(0);
  });
  test("a touched commander is named beside R2, and a card seen only at the first difference is counted", () => {
    const d = OF_KIND["half card"], staff = structuredClone(half["Staff of Nin"]!), r = runOf({ ...d, id: "head", commanders: [staff], library: d.library.filter((x) => x.card.name !== "Staff of Nin") });
    expect(r.rows.every((x) => x.commandersOfT.includes("Staff of Nin") && x.unexplained === 0)).toBe(true);
    expect(gate([r], "R2").detail).toContain("head (Staff of Nin; A)");
    expect(runOf(d).rows.every((x) => x.atFirst < x.moved)).toBe(true);
  });
  test("R3: every payment is counted against the casts and the printed words, and one lost, doubled, of another size or below the floor fails", () => {
    const r = runOf(mixed);
    expect([r.paid.spells > 20, r.paid.abilities > 5, r.paid.bad, r.paid.unread]).toEqual([true, true, [], []]);
    for (const pay of ["drop", "twice", "size", "floor"] as const) expect(gate([runOf(mixed, { pay })], "R3"), pay).toMatchObject({ pass: false });
  });
  test("R3: a check of the engine that throws fails the deck and names it; the other decks are still read", () => {
    const r = runOf(mixed, { throws: "extra costs: Harrow was cast and its cost was not paid" });
    expect(r.rows).toEqual([]);
    expect(gate([r, runOf(none)], "R3")).toMatchObject({ pass: false, detail: expect.stringContaining("mixed: greedy AB: extra costs: Harrow") as string });
  });
  test("the hooks change nothing: an arm whose result is not the product call's fails", () => {
    expect(gate([runOf(mixed)], "the run is what the product plays").pass).toBe(true);
    expect(gate([runOf(mixed, { deaf: true })], "the run is what the product plays").pass).toBe(false);
    expect(gate([], "the run is what the product plays").pass).toBe(false);
  });
  test("two runs of one deck are the same rows", () => {
    const strip = (r: CostsDeck): string => JSON.stringify({ ...r, ms: 0 });
    expect(strip(runOf(mixed))).toBe(strip(runOf(mixed)));
  });
  test("the figures are the engine's: cards seen, lands and life of a game as the run says them", () => {
    const p = playArm(mixed, GAMES, "greedy", "AB"), r = runOf(mixed).rows[1]!.pooled;
    const mean = (f: (g: number) => number): number => Array.from({ length: GAMES }, (_, g) => f(g)).reduce((a, b) => a + b, 0);
    expect(r["cards seen by T8"]!.now).toBe(mean((g) => p.r.cardsAvailableGames[7]![g]!));
    expect(r["lands on the battlefield at T8"]!.now).toBe(mean((g) => p.lands[g]![7]!));
    expect(r["P(6 or more mana at T6)"]!.now).toBe(mean((g) => (p.r.manaAt[5]![g]! >= 6 ? 1 : 0)));
    expect(r["do-nothing turns"]!.now).toBe(mean((g) => p.r.doNothingGames.filter((t) => t[g]! > 0).length));
    expect(r["life at T10"]!.now / GAMES).toBeLessThanOrEqual(40);
  });
});

describe("the tutor case", () => {
  const island = basic("Island", "U"), instant = (i: number): DeckCard => ({ card: { ...vanilla(1, `Trick ${i}`, "Instant").card }, tags: null }) as unknown as DeckCard;
  /** Mystical Tutor among instants of one mana value, one of which waits. */
  const tutors = portDeck({ id: "tutors", commanders: [vanilla(4, "Chief", "Legendary Creature — Bear")], library: [...Array.from({ length: 8 }, () => top["Mystical Tutor"]!), extra["Culling the Weak"]!, ...Array.from({ length: 4 }, (_, i) => instant(i)), ...Array.from({ length: 30 }, (_, i) => vanilla(2 + (i % 5))), ...Array.from({ length: 30 }, () => island)] });
  const played = { deck: "tutors", ...costsRun(tutors, 400) };
  test("a pick moved by a card that waits in the library is labelled, and fails R2 or not as the owner rules", () => {
    const ab = played.rows.filter((r) => r.versus === "AB"), n = ab.reduce((k, r) => k + r.notes.TUTOR, 0);
    expect(n).toBeGreaterThan(0);
    expect(ab.every((r) => r.unexplained === r.notes.TUTOR)).toBe(true);
    // Both answers to the ruling are asked by name, so the constant can be set to either.
    const strict = (d: CostsDeck[]) => evaluateCosts(d, false, false).gates.find((g) => g.rule.startsWith("R2"))!;
    expect(strict([played])).toMatchObject({ pass: false, detail: expect.stringContaining(`of them TUTOR ${n} and other 0`) as string });
    const ruled = (d: CostsDeck[]): boolean => evaluateCosts(d, false, true).gates.find((g) => g.rule.startsWith("R2"))!.pass;
    expect(ruled([played])).toBe(true);
    expect(ruled([{ ...played, rows: played.rows.map((r, i) => (i === 1 ? { ...r, unexplained: r.unexplained + 1 } : r)) }])).toBe(false);
  });
  test("a game that is not the tutor case is named before one that is", () => {
    const u = (note: "TUTOR" | "other", trial: number) => ({ ...played.rows.flatMap((r) => r.firstUnexplained)[0]!, note, trial }) as CostsRow["firstUnexplained"][number];
    const kept: CostsRow["firstUnexplained"] = [];
    for (let i = 0; i < 9; i++) keepUnexplained(kept, u("TUTOR", i));
    keepUnexplained(kept, u("other", 77));
    expect([kept.length, kept[0]!.trial]).toEqual([5, 77]);
  });
  test("with the pool's waiting card not read as one that moves the choice, the same games are not the tutor case", () => {
    const r = costsRun(tutors, 400, { still: true });
    expect(r.rows.reduce((n, x) => n + x.notes.TUTOR, 0)).toBe(0);
    expect(r.rows.reduce((n, x) => n + x.unexplained, 0)).toBe(played.rows.reduce((n, x) => n + x.unexplained, 0));
  });
  test("only the FIRST place the arms part counts, and only a choice whose pool holds a mover", () => {
    type P = Parameters<typeof isTutor>[0];
    const p = (drawn: number[], ...tutors: P["tutors"][number]): P => ({ drawn: [drawn], tutors: [tutors] }), c = (over: object = {}): P["tutors"][number][number] => ({ at: 2, before: 1, after: 2, pool: ["w", "x"], card: "x", ...over }), movers = new Set(["w"]);
    const a = p([0, 1, 2, 2], c());
    expect(isTutor(a, p([0, 1, 2, 2], c({ card: "w" })), 0, 2, movers)).toBe(true);
    // The same card found after another number of draws: a later tie is where the logs part.
    expect(isTutor(a, p([0, 1, 1, 1], c({ after: 1 })), 0, 3, movers)).toBe(true);
    expect(isTutor(a, p([0, 1, 1, 1], c({ after: 1 })), 0, 3, new Set(["z"]))).toBe(false);
    // The streams had parted before the tutor was cast.
    expect(isTutor(a, p([0, 2, 3, 3], c({ before: 2, after: 3, card: "w" })), 0, 3, movers)).toBe(false);
    expect(isTutor(a, p([1, 1, 2, 2], c({ card: "w" })), 0, 3, movers)).toBe(false);
    // A tutor was cast and did the same in both; one that parts after the first difference; one that only one arm casts.
    expect(isTutor(a, p([0, 1, 2, 2], c()), 0, 3, movers)).toBe(false);
    expect(isTutor(a, p([0, 1, 2, 2], c({ card: "w" })), 0, 1, movers)).toBe(false);
    expect(isTutor(a, p([0, 1, 2, 2]), 0, 3, movers)).toBe(false);
    // The first of two is the one that counts.
    expect(isTutor(p([0, 1, 2, 2], c({ pool: ["x"] }), c({ at: 3 })), p([0, 1, 2, 2], c({ pool: ["x"], card: "y" }), c({ at: 3, card: "w" })), 0, 3, movers)).toBe(false);
  });
  test("the cards that move a choice: one that waits, one whose ramp mark differs, and no other", () => {
    const r = (name: string, over: object) => ({ name, held: false, marks: "plain", ...over }) as unknown as Parameters<typeof tutorMovers>[0][number];
    expect([...tutorMovers([r("waits", {}), r("ramp", {}), r("draws", {}), r("held", {})], [r("waits", { extra: null }), r("ramp", { marks: "land-fetch plain" }), r("draws", { marks: "draw" }), r("held", { extra: null, held: true })])]).toEqual(["waits", "ramp"]);
  });
});

/** A row of planted games: each `[old, new]` of one figure, all of them moved. */
const planted = (over: Partial<Record<"cards seen by T8" | "hand at T8" | "lands on the battlefield at T8", [number, number][]>>, play: "greedy" | "hold-up" = "greedy"): CostsRow => {
  const within: CostsRow["within"] = {};
  for (const [m, gs] of Object.entries(over)) { const s = noSums(); for (const [o, n] of gs) addTo(s, o, n); within[m as keyof typeof over] = s; }
  return { deck: "p", play, versus: "AB", games: 100, moved: 50, counterOnly: 0, countersMoved: 50, weighed: 0, weighedToHand: 0, unexplained: 0, firstUnexplained: [], notes: noNotes(), atFirst: 0, cardsOfT: 1, commandersOfT: [], identical: false, pooled: within, within, kinds: noKinds(), p6: noCauses() };
};
const flat = (n: number, d: number): [number, number][] => Array.from({ length: n }, (_, i) => [10, 10 + d + (i % 2 === 0 ? 1 : -1)]);
const plantedDeck = (rows: CostsRow[], over: Partial<CostsDeck> = {}): CostsDeck => ({ deck: "p", touched: { A: [], AB: [{ name: "x", kinds: ["half card"], why: ["half card: planted"] }] }, outside: [], waits: [], blanks: [], landDeck: true, rows, paid: { spells: 0, abilities: 0, rocks: 0, unread: [], bad: [] }, notProduct: [], ms: 0, ...over });
describe("the gates on planted figures", () => {
  const of = (cards: number, hand: number, landsAt: number, play: "greedy" | "hold-up" = "greedy"): CostsDeck => plantedDeck([planted({ "cards seen by T8": flat(400, cards), "hand at T8": flat(400, hand), "lands on the battlefield at T8": flat(400, landsAt) }, play)]);
  const passes = (d: CostsDeck): boolean[] => ["R4", "R5", "R6"].map((r) => gate([d], r).pass);
  test("cards seen down by more than two standard errors fails R4, in either arm; a fall inside them does not", () => {
    expect(passes(of(-0.5, 0, 0))).toEqual([false, true, true]);
    expect(passes(of(-0.5, 0, 0, "hold-up"))[0]).toBe(false);
    expect(passes(of(-0.05, 0, 0))[0]).toBe(true);
    expect(passes(of(0.5, 0, 0))[0]).toBe(true);
  });
  test("R5 is read by the sign of the two means: any fall of the hand needs any rise of the cards seen", () => {
    expect(passes(of(0.5, -0.5, 0))[1]).toBe(true);
    expect(passes(of(0, -0.5, 0))[1]).toBe(false);
    expect(passes(of(-0.5, -0.5, 0))[1]).toBe(false);
    // Both far inside two standard errors (0.05 each).
    expect(passes(of(0, -0.01, 0))[1]).toBe(false);
    expect(passes(of(0.01, -0.5, 0))[1]).toBe(true);
    expect(passes(of(-0.5, 0.01, 0))[1]).toBe(true);
    expect(gate([of(0.01, -0.5, 0)], "R5").detail).toMatch(/hand at T8 -0\.5000 \(se .*cards seen \+0\.0100 \(se /);
  });
  test("R6: a loss in the decks the rule names is not hidden by the decks that only print such a clause", () => {
    const named = Array.from({ length: 20 }, (_, i) => ({ ...of(0, 0, -0.2), deck: `n${i}`, rows: of(0, 0, -0.2).rows.map((r) => ({ ...r, deck: `n${i}` })) }));
    const others = (landDeckToo: boolean): CostsDeck[] => Array.from({ length: 43 }, (_, i) => ({ ...of(0, 0, 0.1), deck: `o${i}`, landDeck: landDeckToo, rows: of(0, 0, 0.1).rows.map((r) => ({ ...r, deck: `o${i}` })) }));
    expect(gate([...named, ...others(false)], "R6")).toMatchObject({ pass: false, detail: expect.stringMatching(/^20 decks/) as string });
    // Asked of all 63, the same loss passes.
    expect(gate([...named, ...others(true)], "R6").pass).toBe(true);
    const t = (kinds: Kind[]): Parameters<typeof landDeck>[0] => [{ name: "x", kinds, why: [] }], card = (name: string, foundPut: number[]) => ({ name, foundPut }) as unknown as Parameters<typeof landDeck>[1][number];
    expect([landDeck(t(["DERIVE 639"]), []), landDeck(t(["half card"]), [card("Demolition Field", [2])]), landDeck([], [card("Crop Rotation", [])])]).toEqual([true, false, true]);
  });
  test("lands down fails R6, and is asked only of the decks that hold such a card", () => {
    expect(passes(of(0, 0, -0.5))[2]).toBe(false);
    expect(gate([{ ...of(0, 0, -0.5), landDeck: false }], "R6").pass).toBe(true);
  });
  test("a deck of no touched card that moved, or whose result differs, fails R1; a result that differs with no moved game fails R2", () => {
    const row = planted({ "cards seen by T8": flat(10, 0) });
    expect(gate([plantedDeck([{ ...row, cardsOfT: 0 }])], "R1").pass).toBe(false);
    expect(gate([plantedDeck([{ ...row, cardsOfT: 0, moved: 0, identical: true }])], "R1").pass).toBe(true);
    expect(gate([plantedDeck([{ ...row, moved: 0 }])], "R2").pass).toBe(false);
    expect(gate([plantedDeck([{ ...row, unexplained: 1 }])], "R2").pass).toBe(false);
  });
});

describe("the arithmetic", () => {
  test("the change is `movedChange`'s, pooled and within the moved games, over decks of different sizes", () => {
    const old = [[1, 2, 3, 4, 5], [9, 9, 9]], now = [[1, 3, 3, 7, 5], [9, 8, 10]], sums = old.map(() => noSums()), pool = old.map(() => noSums());
    old.forEach((d, i) => d.forEach((o, g) => { addTo(pool[i]!, o, now[i]![g]!); if (o !== now[i]![g]!) addTo(sums[i]!, o, now[i]![g]!); }));
    const m = movedChange(old.flat(), now.flat()), w = changeOf(sums), p = changeOf(pool);
    expect(w.n).toBe(m.moved);
    expect([w.mean, w.se, p.mean, p.se].map((x) => x.toFixed(12))).toEqual([m.within.mean, m.within.se, m.pooled.mean, m.pooled.se].map((x) => x.toFixed(12)));
  });
  test("games of one deck that move together have a wider error by deck than each on its own", () => {
    const s = [1, 1, -1, -1].map((d) => { const x = noSums(); for (let i = 0; i < 100; i++) addTo(x, 0, d); return x; }), c = changeOf(s);
    expect(c.clustered).toBeGreaterThan(5 * c.se);
  });
  test("the printed size of a cost", () => {
    expect(printedSize("discard a card", "x")).toEqual({ discard: 1, land: false, sacrifice: 0, life: 0 });
    expect(printedSize("discard two cards", "x")).toMatchObject({ discard: 2 });
    expect(printedSize("discard a land card", "x")).toMatchObject({ discard: 1, land: true });
    expect(printedSize("{2}, {T}, Pay 2 life, Sacrifice two artifacts", "x")).toEqual({ discard: 0, land: false, sacrifice: 2, life: 2 });
    expect(printedSize("Discard a card, Sacrifice this creature", "x")).toEqual({ discard: 1, land: false, sacrifice: 0, life: 0 });
    expect(printedSize("{3}, {T}, Pay life equal to the number of colors in your commanders' color identity", "War Room")).toMatchObject({ life: "colours" });
    expect(printedSize("pay X life", "x")).toBeNull();
    expect(printedSize("", "x")).toBeNull();
  });
});

describe("the frozen rules", () => {
  test("a real deck is refused without them or with another file; S-FIX alone is not", () => {
    expect(refusal(277, undefined)).toContain("no --prereg");
    expect(refusal(1, undefined)).toBeDefined();
    expect(refusal(277, "0".repeat(64))).toContain(PREREG_SHA);
    expect(refusal(0, "0".repeat(64))).toBeDefined();
    expect([refusal(277, PREREG_SHA), refusal(0, undefined), refusal(0, undefined, ["--only S-FIX"])]).toEqual([undefined, undefined, undefined]);
  });
  test("a part of the registered run on real decks is refused, the file given or not", () => {
    const whole = { realDecks: 277, trials: 2000, only: [], skip: [], dirty: false };
    expect(shortOf(whole)).toEqual([]);
    for (const over of [{ only: ["precon/"] }, { realDecks: 1, only: ["x"] }, { trials: 10 }, { trials: 4000 }, { skip: ["Eldrazi"] }, { dirty: true }, { realDecks: 276 }]) expect(refusal(277, PREREG_SHA, shortOf({ ...whole, ...over })), JSON.stringify(over)).toContain("only in the registered run");
  });
  test("what is written: every rule, every touched card with its reason, and R7 and R8 as measured elsewhere", () => {
    const r = runOf(mixed), v = evaluateCosts([r], false), text = costsMarkdown([r], v, { commit: "x", trials: GAMES, full: false, derive: 0 }).join("\n");
    expect(v.gates.map((g) => g.rule.slice(0, 2))).toEqual(["th", "R1", "R2", "R3", "R4", "R5", "R6"]);
    expect(text).toContain("NOT THE REGISTERED RUN");
    expect(v.elsewhere).toHaveLength(2);
    expect(touchedList([r]).map((t) => t.name).sort()).toEqual(["Crop Rotation", "Culling the Weak", "Harrow", "Mind Stone", "Thrill of Possibility", "War Room"]);
    for (const t of [...r.touched.A, ...r.touched.AB]) for (const w of t.why) expect(text).toContain(w);
  });
});
