/** ABILITIES USED FROM THE HAND THAT ARE NO CYCLING (#1993; CR 113.6j): Takenuma, Sokenzan, Greater Tanuki, Visionary's Dance. Real rows, derived in memory from Mongo's text and clauses (`__fixtures__/from-hand-cards.json`), some with another cost. The engine's checks are on in every game. */
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import type { DeckCard } from "../../types.js";
import { countCheck } from "./counts.js";
import { EV_CREATE_TOKEN, EV_LAND_PLAY } from "./events.js";
import { cyclerOf, handUseOf } from "./cycling.js";
import { boardCheck, cycleCheck, extraCheck, simulateLegacy, tokenCheck, zoneCheck, type Cycled, type LegacyOptions } from "./legacy.js";
import { withTokens } from "./tokens.js";

const fx = JSON.parse(readFileSync(new URL("./__fixtures__/from-hand-cards.json", import.meta.url), "utf8")) as Record<string, DeckCard>;
const TAKENUMA = "Takenuma, Abandoned Mire", SOKENZAN = "Sokenzan, Crucible of Defiance", TANUKI = "Greater Tanuki", DANCE = "Visionary's Dance";
const real = (n: string, over: Record<string, unknown> = {}): DeckCard => { const d = structuredClone(fx[n]!); d.card = { ...d.card, ...over } as never; return d; };
const times = (n: number, f: (i: number) => DeckCard): DeckCard[] => Array.from({ length: n }, (_, i) => f(i));
const LETTER: Record<string, string> = { Swamp: "B", Mountain: "R", Forest: "G", Island: "U" };
const land = (name: string) => (): DeckCard => ({ card: { name, typeLine: `Basic Land — ${name}`, oracleText: `({T}: Add {${LETTER[name]}}.)`, keywords: [], colors: [], colorIdentity: [], producedMana: [LETTER[name]], manaValue: 0, manaCost: "", layout: "normal" }, tags: null }) as unknown as DeckCard;
const spell = (mv: number, name = `Spell ${mv}`, typeLine = "Creature — Bear") => (): DeckCard => ({ card: { name, typeLine, oracleText: "", keywords: [], colors: [], colorIdentity: [], manaValue: mv, manaCost: `{${mv}}`, power: "1", toughness: "1", layout: "normal" }, tags: null }) as unknown as DeckCard;
/** Cards no game casts: one a creature card, one not. */
const far = spell(14, "Far Bear"), idle = spell(14, "Far Rite", "Sorcery");
type Trace = Parameters<NonNullable<LegacyOptions["clauseTrace"]>>[0];
const play = (deck: DeckCard[], extra: Partial<LegacyOptions> = {}): { ev: Trace[]; used: Cycled[]; res: ReturnType<typeof simulateLegacy> } => {
  const ev: Trace[] = [], used: Cycled[] = [];
  cycleCheck.seen = (c) => used.push(c);
  try { return { ev, used, res: simulateLegacy(deck, { answers: new Set<string>(), protection: new Set<string>(), trials: 40, turns: 8, seed: 5, holdUp: 0, mulligan: false, memoCheck: true, reportUnhandled: true, clauseTrace: (e) => ev.push(e), ...extra }) }; } finally { cycleCheck.seen = null; }
};
/** What a use changed: from the card discarded for it to the next use, or the end of the turn. */
const first = (ev: Trace[], from: Trace, kind: string): Trace | undefined => ev.slice(ev.indexOf(from) + 1).find((e) => e.kind === kind);
const gone = (ev: Trace[], card: string): Trace[] => ev.filter((e) => e.kind === "discard" && e.event === 8 && e.card === card);

beforeAll(() => { for (const c of [countCheck, extraCheck, boardCheck, zoneCheck, tokenCheck, cycleCheck]) c.on = true; });
afterAll(() => { for (const c of [countCheck, extraCheck, boardCheck, zoneCheck, tokenCheck, cycleCheck]) c.on = false; });

describe("what a card is used for", () => {
  test.each<[string, number, number[], string[]]>([[TAKENUMA, 2, [4, 3, 2, 1], ["mill", "return"]], [SOKENZAN, 2, [4, 3, 2, 1], ["create"]], [TANUKI, 2, [3], ["search", "put", "shuffle"]], [DANCE, 2, [2], ["put"]], ["Mnemonic Sphere", 2, [1], ["draw"]]])("%s #%i for %j mana", (n, clause, costs, ops) => {
    const x = cyclerOf(withTokens([real(n)])[0]!)!;
    expect([x.def.clause, x.finds, x.hand!.costs.map((c) => c.total), x.def.steps.map((s) => s.op)]).toEqual([clause, false, costs, ops]);
    // Only the generic mana falls (CR 118.7a).
    for (const c of x.hand!.costs) expect(c.pips).toEqual(x.cost.pips);
  });
  test("a target on another permanent, and plain cycling, are none", () => {
    expect(handUseOf(real("Otawara, Soaring City"))).toBeUndefined();
    expect(handUseOf(real("Barren Moor"))).toBeUndefined();
    expect(cyclerOf(real("Barren Moor"))!.hand).toBeUndefined();
  });
});

describe("Takenuma", () => {
  const deck = (rest: DeckCard[]): DeckCard[] => [...times(8, () => real(TAKENUMA)), ...times(20, land("Swamp")), ...rest];
  test("only when we flood, for its cost; three milled, and a creature card comes back: one of those three too", () => {
    const { ev, used } = play(deck([...times(12, far), ...times(8, idle)]));
    expect(used.length).toBeGreaterThan(15);
    // No card comes for it that may be a land, so the lands out and those that stay make six, with one for each turn to the sixth.
    for (const c of used) expect(Math.min(c.turn, c.board.length) + c.lands.length - 1, JSON.stringify(c)).toBeGreaterThanOrEqual(6);
    expect(used.some((c) => c.board.length < 5)).toBe(true);
    const own = gone(ev, TAKENUMA).map((d) => { const back = first(ev, d, "back")!; return { empty: d.gy, back: back.card, lib: d.lib - back.lib }; });
    expect(own.every((x) => x.lib === 3)).toBe(true);
    expect(own.filter((x) => x.back === "Far Bear").length).toBeGreaterThan(10);
    // The graveyard was empty: what came back was milled by it.
    expect(own.some((x) => x.empty === 0 && x.back === "Far Bear")).toBe(true);
  });
  test("not where neither the graveyard nor the library holds a card it can bring back", () => {
    expect(play(deck(times(20, idle))).used).toEqual([]);
  });
  test("nor with three cards in the library, which the mill would empty", () => {
    const { used } = play([...times(6, () => real(TAKENUMA)), ...times(10, land("Swamp")), ...times(6, far)], { turns: 14 });
    expect(Math.min(...used.map((c) => c.library))).toBeGreaterThan(3);
  });
  test("one mana less for each legendary creature out", () => {
    // Three lands pay {2}{B} with one out, and not {3}{B}.
    const at = (typeLine: string): number => play([...deck([...times(10, far), ...times(4, idle)]), ...times(10, (i) => spell(1, `Boss ${i}`, typeLine)())], { turns: 5 }).used.filter((c) => c.board.length === 3).length, boss = "Legendary Creature — Bear", plain = "Creature — Bear";
    expect(at(boss)).toBeGreaterThan(0);
    expect(at(plain)).toBe(0);
  });
  test("played after a Swamp where either would do", () => {
    const { ev } = play(deck(times(20, idle)), { turns: 1, trials: 200 }), opened = ev.filter((e) => e.kind === "emit" && e.event === EV_LAND_PLAY && e.card === TAKENUMA).length;
    expect(opened).toBeLessThan(10);
  });
  test("its row of the not-run list is gone", () => {
    expect(play(deck([...times(12, far), ...times(8, idle)]), { trials: 1, turns: 1 }).res.unhandled!.filter((u) => u.card === TAKENUMA)).toEqual([]);
  });
});

test("Sokenzan makes two Spirits; the haste is the row that stays", () => {
  const { ev, used, res } = play([...times(8, () => real(SOKENZAN)), ...times(20, land("Mountain")), ...times(20, idle)]);
  expect(used.length).toBeGreaterThan(15);
  expect(ev.filter((e) => e.kind === "emit" && e.event === EV_CREATE_TOKEN && e.card === "Spirit Token").length).toBe(2 * used.length);
  expect(res.unhandled!.filter((u) => u.card === SOKENZAN).map((u) => [u.clause, u.reason])).toEqual([[2, "unit: haste"]]);
});

test("Greater Tanuki: a basic onto the battlefield tapped, where the Dog cannot be cast this turn or the next", () => {
  const { used, ev } = play([...times(12, () => real(TANUKI)), ...times(17, land("Forest")), ...times(20, idle)]);
  expect(used.length).toBeGreaterThan(10);
  for (const c of used) expect(c.board.length + Math.min(1, c.lands.length)).toBeLessThan(6);
  expect(gone(ev, TANUKI)).toHaveLength(used.length);
  // No basic in the library: nothing to find, and it stays.
  const grove = (): DeckCard => { const d = land("Forest")(); d.card = { ...d.card, name: "Grove", typeLine: "Land — Forest" }; return d; };
  expect(play([...times(12, () => real(TANUKI)), ...times(17, grove), ...times(20, idle)]).used).toEqual([]);
});

test("Visionary's Dance: one of two into the hand, the other into the graveyard", () => {
  const { used, ev } = play([...times(12, () => real(DANCE)), ...times(17, land("Island")), ...times(20, idle)], { turns: 5 });
  expect(used.length).toBeGreaterThan(15);
  for (const d of gone(ev, DANCE)) { const look = ev.slice(ev.indexOf(d)).filter((e) => e.kind === "look").slice(0, 2); expect([look[0]!.event, look[1]!.hand - look[0]!.hand, look[1]!.lib - look[0]!.lib, look[1]!.gy - look[0]!.gy]).toEqual([2, 1, -2, 1]); }
});

test("of a card cycled and one used so for the same mana, the one cycled goes first, a land or not", () => {
  const moor = (): DeckCard => { const d = real("Barren Moor", { name: "Far Moor", typeLine: "Sorcery", manaCost: "{14}", manaValue: 14, producedMana: undefined }); d.tags = { ...d.tags!, faces: d.tags!.faces!.map((f) => ({ ...f, keywords: f.keywords.map((k) => ({ ...k, cost: "{3}{B}" }) as never) })) }; return d; };
  const both = play([...times(10, () => real(TAKENUMA)), ...times(10, moor), ...times(16, land("Swamp")), ...times(12, far)]).used.filter((c) => c.spells.includes("Far Moor") && c.lands.includes(TAKENUMA) && c.lands.length > (c.board.length < 6 ? 1 : 0));
  expect(both.length).toBeGreaterThan(5);
  expect(both.filter((c) => c.card === TAKENUMA)).toEqual([]);
});
