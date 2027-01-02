/** CARDS OF OUR LIBRARY THAT SOMEBODY ELSE HAS A SAY IN (#1993): two piles (CR 700.3). Real rows, derived in memory from Mongo's text and clauses (`__fixtures__/library-pile-cards.json`), some with another cost, so that a small deck casts them. */
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, test, vi } from "vitest";
import type { DeckCard } from "../../types.js";
import { planCard } from "./clause-plan.js";
import { ASSUMES_PILES, ASSUMES_TOP, countCheck, pileOf, tell } from "./counts.js";
import { EV_DRAW } from "./events.js";
import { NOTHING_DIES } from "./half-card.js";
import { boardCheck, extraCheck, simulateLegacy, zoneCheck, type LegacyOptions } from "./legacy.js";
import { readCard } from "./more-triggers.js";

vi.setConfig({ testTimeout: 30_000 });
const fx = JSON.parse(readFileSync(new URL("./__fixtures__/library-pile-cards.json", import.meta.url), "utf8")) as Record<string, unknown>;
const real = (n: string, over: Record<string, unknown> = {}): DeckCard => { const d = structuredClone(fx[n]) as DeckCard; d.card = { ...d.card, ...over } as never; return d; };
const times = (n: number, f: () => DeckCard): DeckCard[] => Array.from({ length: n }, f);
const island = (): DeckCard => ({ card: { name: "Island", typeLine: "Basic Land — Island", oracleText: "({T}: Add {U}.)", keywords: [], colors: [], colorIdentity: [], producedMana: ["U"], manaValue: 0, manaCost: "", layout: "normal" }, tags: null }) as unknown as DeckCard;
const body = (mv: number) => (): DeckCard => ({ card: { name: `Body ${mv}`, typeLine: "Creature — Bear", oracleText: "", keywords: [], colors: [], colorIdentity: [], manaValue: mv, manaCost: `{${mv}}`, power: "1", toughness: "1", layout: "normal" }, tags: null }) as unknown as DeckCard;
type Trace = Parameters<NonNullable<LegacyOptions["clauseTrace"]>>[0];
const play = (deck: DeckCard[], extra: Partial<LegacyOptions> = {}): Trace[] => {
  const ev: Trace[] = [];
  simulateLegacy(deck, { answers: new Set<string>(), protection: new Set<string>(), trials: 40, turns: 8, seed: 5, holdUp: 0, mulligan: false, memoCheck: true, clauseTrace: (e) => ev.push(e), ...extra });
  return ev;
};
interface Look { seen: string[]; taken: string[]; lib: number; gy: number; hand: number; drew: number; life: number }
/** Each look: the cards seen and taken, what each zone gained, and the life when it began. */
const looks = (ev: Trace[]): Look[] => ev.flatMap((e, i) => {
  if (e.kind !== "look" || e.event < 0) return [];
  const j = ev.findIndex((x, k) => k > i && x.kind === "look" && x.event < 0), end = ev[j]!, cut = (s: string): string[] => (s === "" ? [] : s.split(" | "));
  return [{ seen: cut(e.card), taken: cut(end.card), lib: end.lib - e.lib, gy: end.gy - e.gy, hand: end.hand - e.hand, drew: ev.slice(i, j).filter((x) => x.kind === "emit" && x.event === EV_DRAW).length, life: e.life }];
});
const plan = (n: string) => planCard(readCard(real(n)), false, undefined, NOTHING_DIES);

beforeAll(() => { extraCheck.on = true; boardCheck.on = true; zoneCheck.on = true; countCheck.on = true; });
afterAll(() => { extraCheck.on = false; boardCheck.on = false; zoneCheck.on = false; countCheck.on = false; });

describe("two piles", () => {
  test.each<[string, number, number]>([["Fact or Fiction", 1, 3], ["Sphinx of Uthuun", 2, 3], ["Jace, Architect of Thought", 2, 2], ["Steam Augury", 1, 2], ["Hostile Negotiations", 1, 3]])("%s #%i runs and is told to bring %i; the clause says what it assumes", (n, clause, takes) => {
    const d = plan(n).run.find((x) => x.clause === clause)!;
    expect(d.assumes).toBe(ASSUMES_PILES);
    expect(tell(d.steps).takes).toBe(takes);
  });
  test("a card cast out of a pile, and a pile with something more after it, run nothing", () => { for (const n of ["Abstract Performance", "Intrude on the Mind"]) expect(plan(n).run, n).toEqual([]); });
  test("which cards, best first: they lay the best with the worst and we take the other pile; of ours they give the lesser; face down they lie as they come", () => {
    expect([5, 4, 3, 2, 1, 0].map((n) => pileOf("theirs", n))).toEqual([[1, 2, 3], [1, 2], [1, 2], [0], [0], []]);
    expect([5, 4, 3, 2, 1, 0].map((n) => pileOf("ours", n))).toEqual([[0, 4], [0, 3], [0], [1], [], []]);
    expect([6, 5, 4, 3, 0].map((n) => pileOf("blind", n, 6))).toEqual([[0, 1, 2], [0, 1], [0], [], []]);
  });
  // Bodies of 1 to 9 mana: the dearest we can cast soon is the best card, and one far off the worst.
  const deck = (n: string, over: Record<string, unknown>): DeckCard[] => [...times(12, () => real(n, over)), ...times(16, island), ...[1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((m) => body(m)())];
  test("Fact or Fiction: three of five, no draw (CR 121.5), and not the card we want most; the other two into the graveyard", () => {
    const l = looks(play(deck("Fact or Fiction", { manaCost: "{U}" })));
    expect(l.length).toBeGreaterThan(25);
    for (const x of l) { const n = pileOf("theirs", x.seen.length).length; expect(x).toMatchObject({ hand: n, gy: x.seen.length - n, lib: 0 - x.seen.length, drew: 0 }); }
    expect(l.filter((x) => x.seen.length === 5).length).toBeGreaterThan(25);
    // One body among spells that only cost more of the same: never the single best.
    const one = looks(play([...times(4, () => real("Fact or Fiction", { manaCost: "{U}" })), ...times(16, island), ...times(6, body(2)), ...times(14, body(12))])).filter((x) => x.seen.length === 5 && x.seen.filter((c) => c === "Body 2").length === 1 && !x.seen.includes("Island") && !x.seen.includes("Fact or Fiction"));
    expect(one.length).toBeGreaterThan(0);
    for (const x of one) expect(x.taken).not.toContain("hand: Body 2");
  });
  test("Jace's three: two into the hand, the third on the bottom; Steam Augury's five: two, the best among them", () => {
    const j = looks(play(deck("Jace, Architect of Thought", { manaCost: "{U}" })));
    expect(j.length).toBeGreaterThan(25);
    for (const x of j) { const n = pileOf("theirs", x.seen.length).length; expect(x).toMatchObject({ hand: n, gy: 0, lib: 0 - n, drew: 0 }); }
    const a = looks(play(deck("Steam Augury", { manaCost: "{U}" }))).filter((x) => x.seen.length === 5);
    expect(a.length).toBeGreaterThan(25);
    for (const x of a) expect(x).toMatchObject({ hand: 2, gy: 3, lib: -5, drew: 0 });
    const one = looks(play([...times(4, () => real("Steam Augury", { manaCost: "{U}" })), ...times(16, island), ...times(6, body(2)), ...times(14, body(12))])).filter((x) => x.seen.length === 5 && x.seen.filter((c) => c === "Body 2").length === 1 && !x.seen.includes("Island") && !x.seen.includes("Steam Augury"));
    expect(one.length).toBeGreaterThan(0);
    for (const x of one) expect(x.taken).toContain("hand: Body 2");
  });
  test("Hostile Negotiations: the top three as they lie, the next three into the graveyard, and 3 life", () => {
    const ev = play(deck("Hostile Negotiations", { manaCost: "{U}" })), l = looks(ev);
    expect(l.length).toBeGreaterThan(25);
    for (const x of l.filter((y) => y.seen.length === 6)) expect(x).toMatchObject({ taken: x.seen.slice(0, 3).map((c) => `hand: ${c}`), hand: 3, gy: 3, lib: -6, drew: 0 });
    const end = ev.findIndex((e) => e.kind === "look" && e.event < 0), was = ev[end]!;
    expect(ev.slice(end).find((e) => e.trial === was.trial && e.life !== was.life)?.life).toBe(was.life - 3);
  });
  test.each([[5, 2], [4, 1]])("Hostile Negotiations with %i cards left: a pile of three and a smaller one of %i, which they give us", (left, ours) => {
    // Seven in hand and one drawn on turn 1: the library then holds `left`.
    const l = looks(play([...times(5, () => real("Hostile Negotiations", { manaCost: "{U}", manaValue: 1 })), ...times(left + 3, island)], { turns: 1 }));
    expect(l.length).toBeGreaterThan(25);
    for (const x of l) { expect(x.seen).toHaveLength(left); expect(x).toMatchObject({ hand: ours, gy: left - ours, lib: 0 - left, drew: 0 }); }
  });
});

describe("Keen Duelist", () => {
  test("her upkeep trigger runs, and says what it assumes; Duskmantle Seer stays refused", () => {
    const d = plan("Keen Duelist").run[0]!;
    expect(d).toMatchObject({ clause: 1, listen: ["upkeep"], assumes: ASSUMES_TOP });
    expect(tell(d.steps)).toMatchObject({ draws: 0, takes: 1, loses: 3 });
    expect(plan("Duskmantle Seer").run).toEqual([]);
  });
  test("our top card into the hand with no draw (CR 121.5), and 3 life", () => {
    const ev = play([...times(10, () => real("Keen Duelist", { manaCost: "{U}", manaValue: 1 })), ...times(20, island), ...times(10, body(9))], { trials: 30, turns: 4 }), l = looks(ev);
    expect(l.length).toBeGreaterThan(30);
    for (const x of l) expect(x).toMatchObject({ taken: [`hand: ${x.seen[0]}`], hand: 1, lib: -1, gy: 0, drew: 0 });
    const at = ev.findIndex((e) => e.kind === "look"), fire = ev.slice(0, at).reverse().find((e) => e.kind === "fire")!;
    expect(fire.life - ev[at]!.life).toBe(3);
  });
});
