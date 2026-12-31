/** A CARD OF THE LIBRARY INTO THE HAND, WITH NO DRAW (#1993): the top N looked at, revealed or milled, and which of them go where; and a search we may make. Real rows from Mongo (`__fixtures__/library-take-cards.json`) with the reading of `derive/library-take.ts`; some with another cost, so that a small deck casts them. */
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, test, vi } from "vitest";
import type { DeckCard } from "../../types.js";
import { unrunnable } from "./clause-exec.js";
import { planCard } from "./clause-plan.js";
import type { ClauseDef } from "./clauses.js";
import { tell } from "./counts.js";
import { EV_CAST, EV_DRAW, EV_ENTERS } from "./events.js";
import { NOTHING_DIES } from "./half-card.js";
import { boardCheck, extraCheck, simulateLegacy, zoneCheck, type LegacyOptions } from "./legacy.js";
import { readCard } from "./more-triggers.js";
import { makeChoicePolicy, PLAIN_FX, type SlotFx, type TakeAsk } from "./policy.js";

vi.setConfig({ testTimeout: 30_000 });
const fx = JSON.parse(readFileSync(new URL("./__fixtures__/library-take-cards.json", import.meta.url), "utf8")) as Record<string, unknown>;
const real = (n: string, over: Record<string, unknown> = {}): DeckCard => { const d = structuredClone(fx[n]) as DeckCard; d.card = { ...d.card, ...over } as never; return d; };
const times = (n: number, f: () => DeckCard): DeckCard[] => Array.from({ length: n }, f);
const COLOR: Record<string, string> = { Forest: "G", Island: "U", Swamp: "B" };
const basic = (n: string) => (): DeckCard => ({ card: { name: n, typeLine: `Basic Land — ${n}`, oracleText: `({T}: Add {${COLOR[n]}}.)`, keywords: [], colors: [], colorIdentity: [], producedMana: [COLOR[n]], manaValue: 0, manaCost: "", layout: "normal" }, tags: null }) as unknown as DeckCard;
const blank = (mv: number, type = "Creature — Bear") => (): DeckCard => ({ card: { name: `${type.split(" ")[0]} ${mv}`, typeLine: type, oracleText: "", keywords: [], colors: [], colorIdentity: [], manaValue: mv, manaCost: `{${mv}}`, ...(type.startsWith("Creature") ? { power: "1", toughness: "1" } : {}), layout: "normal" }, tags: null }) as unknown as DeckCard;
type Trace = Parameters<NonNullable<LegacyOptions["clauseTrace"]>>[0];
const play = (deck: DeckCard[], extra: Partial<LegacyOptions> = {}): Trace[] => {
  const ev: Trace[] = [];
  simulateLegacy(deck, { answers: new Set<string>(), protection: new Set<string>(), trials: 60, turns: 7, seed: 5, holdUp: 0, mulligan: false, memoCheck: true, clauseTrace: (e) => ev.push(e), ...extra });
  return ev;
};
interface Look { seen: string[]; taken: string[]; lib: number; gy: number; hand: number; during: Trace[]; after: Trace[]; turn: number }
/** Each look: the cards seen, those taken (with where to), what the library, the graveyard and the hand gained, and the events while it was made. */
const looks = (ev: Trace[]): Look[] => ev.flatMap((e, i) => {
  if (e.kind !== "look" || e.event < 0) return [];
  const j = ev.findIndex((x, k) => k > i && x.kind === "look" && x.event < 0), end = ev[j]!, cut = (s: string): string[] => (s === "" ? [] : s.split(" | "));
  return [{ seen: cut(e.card), taken: cut(end.card), lib: end.lib - e.lib, gy: end.gy - e.gy, hand: end.hand - e.hand, during: ev.slice(i + 1, j), after: ev.slice(j + 1, j + 40).filter((x) => x.trial === e.trial), turn: e.turn }];
});
const plan = (n: string) => planCard(readCard(real(n)), false, undefined, NOTHING_DIES);

beforeAll(() => { extraCheck.on = true; boardCheck.on = true; zoneCheck.on = true; });
afterAll(() => { extraCheck.on = false; boardCheck.on = false; zoneCheck.on = false; });

describe("which clauses run", () => {
  test.each<[string, number]>([["Satyr Wayfinder", 1], ["Sea Gate Oracle", 1], ["Dig Through Time", 2], ["Coiling Oracle", 1], ["Yuna's Whistle", 1], ["Treasure Hunt", 1], ["Mulch", 1], ["T'Chaka, Venerable King", 1], ["Planar Genesis", 1], ["Telling Time", 1], ["Diabolic Vision", 1], ["Professor Onyx", 2], ["Skyward Eye Prophets", 2], ["Avengers Tower", 3], ["Raven Familiar", 3], ["Pilgrim's Eye", 2], ["Flamekin Harbinger", 1], ["Spellseeker", 1]])("%s #%i", (n, clause) => {
    expect(plan(n).run.some((d) => d.clause === clause) || plan(n).reasons.get(clause)?.startsWith("whole-card")).toBe(true);
  });
  test("a chosen type, an opponent's piles and a skipped draw step stay refused", () => {
    for (const n of ["Herald's Horn", "Icon of Ancestry", "Fact or Fiction", "Taigam, Sidisi's Hand"]) expect(plan(n).run, n).toEqual([]);
  });
  test("nothing but a land is put onto the battlefield, and a filter the engine cannot ask is refused", () => {
    const d = plan("Coiling Oracle").run[0]!, at = d.steps[0]!.look!;
    const as = (of: unknown): ClauseDef => ({ ...d, steps: [{ ...d.steps[0]!, look: { ...at, takes: [{ of: of as never, n: 1, to: "battlefield" }] } }] });
    expect(unrunnable(as([{ type: "land" }]))).toBeUndefined();
    expect(unrunnable(as([{ type: "creature" }]))).toBe("look: battlefield, not land-only");
    expect(unrunnable(as(undefined))).toBe("look: battlefield, not land-only");
    const bad = real("Satyr Wayfinder"), u = (bad.tags as unknown as { units: { counted?: { steps: { look: { takes: { of: object[] }[] } }[] } }[] }).units.find((x) => x.counted !== undefined)!;
    u.counted!.steps[0]!.look.takes[0]!.of = [{ type: "land", chosenType: true }];
    expect(planCard(readCard(bad), false, undefined, NOTHING_DIES).reasons.get(1)).toBe("filter: chosenType");
  });
});

describe("the top of the library", () => {
  test("Satyr Wayfinder: one land of the four, the rest into the graveyard; none where there is none; nobody draws (CR 121.5)", () => {
    const l = looks(play([...times(14, () => real("Satyr Wayfinder")), ...times(14, basic("Forest")), ...times(12, blank(9))]));
    expect(l.length).toBeGreaterThan(100);
    let missed = 0;
    for (const x of l) {
      const land = x.seen.includes("Forest");
      if (!land) missed++;
      expect(x).toMatchObject({ taken: land ? ["hand: Forest"] : [], lib: 0 - x.seen.length, gy: x.seen.length - (land ? 1 : 0), hand: land ? 1 : 0, during: [] });
      expect(x.seen.length).toBeLessThanOrEqual(4);
    }
    expect(missed).toBeGreaterThan(5);
  });
  test("a look takes one and leaves the other on the bottom, and emits no draw beside a card that draws", () => {
    const deck = [...times(12, () => real("Sea Gate Oracle")), ...times(6, () => real("Phyrexian Arena", { manaCost: "{1}{U}{U}" })), ...times(16, basic("Island"))];
    const ev = play(deck), took = looks(ev);
    expect(took.length).toBeGreaterThan(60);

    for (const x of took) { expect(x.during.filter((e) => e.kind === "emit" && e.event === EV_DRAW)).toEqual([]); expect(x).toMatchObject({ lib: x.seen.length < 2 ? -x.seen.length : -1, gy: 0, hand: 1 }); }
  });
  test("Mulch: every land of the four", () => {
    const l = looks(play([...times(14, () => real("Mulch")), ...times(16, basic("Forest")), ...times(10, blank(9))]));
    expect(l.length).toBeGreaterThan(60);
    for (const x of l) { const n = x.seen.filter((c) => c === "Forest").length; expect(x).toMatchObject({ hand: n, gy: x.seen.length - n, lib: 0 - x.seen.length }); }
    expect(Math.max(...l.map((x) => x.hand))).toBeGreaterThan(2);
  });
  test("Yuna's Whistle digs to the first creature and leaves the rest on the bottom; Treasure Hunt takes all it turned up", () => {
    const l = looks(play([...times(12, () => real("Yuna's Whistle")), ...times(20, basic("Forest")), ...times(5, blank(2))]));
    expect(l.length).toBeGreaterThan(40);
    for (const x of l) { const hit = x.seen.at(-1) === "Creature 2"; expect(x.seen.slice(0, -1)).not.toContain("Creature 2"); expect(x).toMatchObject({ hand: hit ? 1 : 0, taken: hit ? ["hand: Creature 2"] : [], gy: 0, lib: hit ? -1 : 0 }); }
    expect(l.some((x) => x.seen.length > 4)).toBe(true);
    expect(l.filter((x) => x.hand === 1).length).toBeGreaterThan(l.length / 2);
    const h = looks(play([...times(10, () => real("Treasure Hunt")), ...times(26, basic("Island"))]));
    expect(h.length).toBeGreaterThan(40);
    for (const x of h) expect(x).toMatchObject({ hand: x.seen.length, gy: 0, lib: 0 - x.seen.length });
  });
  test("Coiling Oracle: a land on top enters the battlefield, untapped; anything else goes to the hand", () => {
    const l = looks(play([...times(12, () => real("Coiling Oracle", { manaCost: "{G}{G}" })), ...times(16, basic("Forest")), ...times(10, blank(9))]));
    expect(l.length).toBeGreaterThan(80);
    for (const x of l) {
      const land = x.seen[0] === "Forest";
      expect(x).toMatchObject({ taken: [`${land ? "battlefield" : "hand"}: ${x.seen[0]}`], lib: -1, gy: 0, hand: land ? 0 : 1 });
      expect(x.during.filter((e) => e.kind === "emit").map((e) => e.event)).toEqual(land ? [EV_ENTERS] : []);
    }
  });
  test("a fetchland it turns up goes for its land when the look is done", () => {
    const l = looks(play([...times(12, () => real("Coiling Oracle", { manaCost: "{G}{G}" })), ...times(16, basic("Forest")), ...times(10, () => real("Evolving Wilds"))])).filter((x) => x.seen[0] === "Evolving Wilds");
    expect(l.length).toBeGreaterThan(15);
    for (const x of l) { const forest = x.after.findIndex((e) => e.kind === "emit" && e.event === EV_ENTERS); expect(x.after[forest]).toMatchObject({ card: "Forest" }); expect(x.after[forest]!.gy).toBeGreaterThan(0); }
  });
  test("Planar Genesis: a land onto the battlefield, or else a card to the hand, never both", () => {
    const l = looks(play([...times(12, () => real("Planar Genesis", { manaCost: "{G}{G}" })), ...times(12, basic("Forest")), ...times(14, blank(3))]));
    expect(l.length).toBeGreaterThan(60);
    for (const x of l) expect(x.taken).toEqual(x.seen.includes("Forest") ? ["battlefield: Forest"] : [expect.stringMatching(/^hand: /)]);
    expect(l.some((x) => !x.seen.includes("Forest"))).toBe(true);
  });
  test("Telling Time and Diabolic Vision leave the next best card on top", () => {
    const l = looks(play([...times(12, () => real("Telling Time")), ...times(16, basic("Island")), ...times(12, blank(2))]));
    expect(l.length).toBeGreaterThan(50);
    for (const x of l.filter((y) => y.seen.length === 3)) { expect(x.taken.map((c) => c.split(":")[0])).toEqual(["hand", "library"]); expect(x).toMatchObject({ lib: -1, hand: 1, gy: 0 }); }
    const d = looks(play([...times(10, () => real("Diabolic Vision", { manaCost: "{U}{U}" })), ...times(16, basic("Island")), ...times(14, blank(3))]));
    expect(d.length).toBeGreaterThan(40);
    for (const x of d) expect(x).toMatchObject({ lib: -1, hand: 1, gy: 0 });
  });
  test("what is left goes to the bottom: it is not drawn again", () => {
    const ev = play([...times(8, () => real("Sea Gate Oracle")), ...times(16, basic("Island")), ...Array.from({ length: 30 }, (_, i) => blank(20 + i)())]);
    let left = 0;
    ev.forEach((e, i) => {
      if (e.kind !== "look" || e.event !== 2) return;
      const end = ev.slice(i + 1).find((x) => x.kind === "look")!, rest = e.card.split(" | ").filter((c) => c.startsWith("Creature") && !end.card.includes(c));
      for (const c of rest) { left++; expect(ev.slice(i).some((x) => x.trial === e.trial && x.kind === "emit" && x.event === EV_DRAW && x.card === c)).toBe(false); }
    });
    expect(left).toBeGreaterThan(20);
  });
  test("a land put down untapped pays for a spell this turn, one put down tapped does not", () => {
    // Turn 2, both lands spent on the look: only the land it found could pay for the one-drop.
    const after = (n: string): number => looks(play([...times(12, () => real(n, { manaCost: "{G}{G}" })), ...times(18, basic("Forest")), ...times(14, blank(1))], { turns: 2, trials: 150 })).filter((x) => x.turn === 2 && x.taken[0] === "battlefield: Forest" && x.after.some((e) => e.kind === "emit" && e.event === EV_CAST && e.turn === 2 && e.card === "Creature 1")).length;
    expect(after("Coiling Oracle")).toBeGreaterThan(5);
    expect(after("Planar Genesis")).toBe(0);
  });
  test("the cards it takes are told apart from the cards it draws, and it is played as a card that draws: before the other spells", () => {
    const told = (n: string, c: number) => { const t = tell(plan(n).run.find((d) => d.clause === c)!.steps); return [t.draws, t.takes]; };
    expect([told("Dig Through Time", 2), told("Planar Genesis", 1), told("Telling Time", 1), told("Mulch", 1)]).toEqual([[0, 2], [0, 1], [0, 1], [0, 1]]);
    const order = (deck: DeckCard[], first: (e: Trace) => boolean): [number, number] => {
      const ev = play(deck), by = new Map<string, Trace[]>(); let before = 0, all = 0;
      for (const e of ev) { const k = `${e.trial} ${e.turn}`; by.set(k, [...(by.get(k) ?? []), e]); }
      for (const t of by.values()) { const a = t.findIndex(first), b = t.findIndex((e) => e.kind === "emit" && e.event === EV_CAST && e.card === "Creature 2"); if (a >= 0 && b >= 0) { all++; if (a < b) before++; } }
      return [before, all];
    };
    const spell = order([...times(12, () => real("Mulch")), ...times(20, basic("Forest")), ...times(12, blank(2))], (e) => e.kind === "emit" && e.event === EV_CAST && e.card === "Mulch");
    expect(spell[1]).toBeGreaterThan(20);
    expect(spell[0]).toBe(spell[1]);
    const free = order([...times(8, () => real("Skyward Eye Prophets", { manaCost: "{2}{G}" })), ...times(18, basic("Forest")), ...times(12, blank(2))], (e) => e.kind === "look");
    expect(free[1]).toBeGreaterThan(20);
    expect(free[0]).toBe(free[1]);
  });
  test("at the upkeep, before any payment is open, it asks what the coming main phase could cast", () => {
    // Taigam without the two lines that keep it off ("Skip your draw step" and the last one).
    const whole = real("Taigam, Sidisi's Hand"), taigam = (): DeckCard => { const d = real("Taigam, Sidisi's Hand", { manaCost: "{1}{U}", oracleText: whole.card.oracleText!.split("\n")[1] }), t = d.tags as unknown as { units: { clause: number }[] }; t.units = t.units.filter((u) => u.clause === 2).map((u) => ({ ...u, clause: 1 })); return d; };
    const l = looks(play([...times(8, taigam), ...times(18, basic("Island")), ...times(8, blank(3)), ...times(8, blank(2))], { turns: 8 })).filter((x) => x.turn > 4 && !x.seen.includes("Taigam, Sidisi's Hand") && ["Creature 3", "Creature 2"].every((c) => x.seen.includes(c)) && x.taken[0] !== "hand: Island");
    expect(l.length).toBeGreaterThan(8);
    for (const x of l) expect(x.taken).toEqual(["hand: Creature 3"]);
  });
  test("an ability is not used with no card in the library", () => {
    const at = looks(play([...times(4, () => real("Skyward Eye Prophets", { manaCost: "{2}{G}" })), ...times(12, basic("Forest"))], { turns: 9 }));
    expect(at.length).toBeGreaterThan(30);
    expect(at.every((x) => x.seen.length === 1)).toBe(true);
  });
  test("Skyward Eye Prophets is used, and never the turn it comes (CR 302.6)", () => {
    const ev = play([...times(8, () => real("Skyward Eye Prophets", { manaCost: "{2}{G}" })), ...times(18, basic("Forest")), ...times(10, blank(2))]);
    const cast = new Map<string, number>();
    for (const e of ev) if (e.kind === "emit" && e.event === EV_ENTERS && e.card === "Skyward Eye Prophets" && !cast.has(`${e.trial}`)) cast.set(`${e.trial}`, e.turn);
    const at = ev.filter((e) => e.kind === "look" && e.event >= 0);
    expect(at.length).toBeGreaterThan(80);
    for (const e of at) expect(e.turn).toBeGreaterThan(cast.get(`${e.trial}`)!);
  });
});

describe("a search we may make", () => {
  test("Pilgrim's Eye finds a basic for the hand, Spellseeker a cheap spell, Flamekin Harbinger puts an Elemental on top", () => {
    const seen: { how: string; card: string }[] = [], see = { sightTrace: (e: { how: string; card: string }): void => { if (e.how !== "seven") seen.push(e); } } as Partial<LegacyOptions>;
    play([...times(12, () => real("Pilgrim's Eye")), ...times(14, basic("Forest")), ...times(10, blank(9))], see);
    expect(seen.length).toBeGreaterThan(60);
    expect(new Set(seen.map((e) => `${e.how} ${e.card}`))).toEqual(new Set(["found-hand Forest"]));
    seen.length = 0;
    play([...times(12, () => real("Spellseeker")), ...times(16, basic("Island")), ...times(6, blank(2, "Instant")), ...times(6, blank(3, "Instant"))], see);
    expect(new Set(seen.map((e) => `${e.how} ${e.card}`))).toEqual(new Set(["found-hand Instant 2"]));
    seen.length = 0;
    play([...times(12, () => real("Flamekin Harbinger", { manaCost: "{G}" })), ...times(16, basic("Forest")), ...times(6, blank(3, "Creature — Elemental")), ...times(6, blank(4))], see);
    expect(new Set(seen.map((e) => `${e.how} ${e.card}`))).toEqual(new Set(["found-library Creature 3", "found-library Flamekin Harbinger"]));
  });
});

describe("the card taken (`ChoicePolicy.taken`)", () => {
  interface S { name: string; isLand: boolean; manaValue: number; cost: null }
  const s = (name: string, manaValue: number, isLand = false): S => ({ name, isLand, manaValue, cost: null });
  const LAND = s("land", 0, true), ENGINE = s("engine", 3), DEAR = s("dear", 4), CHEAP = s("cheap", 1), ROCK = s("rock", 2), HELD = s("held", 1), FAR = s("far", 7), FARTHER = s("farther", 9), WAITS = s("waits", 1), BOSS = s("boss", 6);
  const FX = new Map<S, SlotFx<S>>([[ROCK, { ...PLAIN_FX, accel: { kind: "rock" } as never }], [HELD, { ...PLAIN_FX, held: "answer" }], [WAITS, { ...PLAIN_FX, extra: null }]]);
  const policy = makeChoicePolicy<S>({ game: { hand: [], library: [] }, defs: new Map(), fxOf: (c: S) => FX.get(c) ?? PLAIN_FX, commanders: [BOSS], any: { accel: true, fixer: false, drawOrTutor: true }, runStream: false, rand: () => 0.5, shuffled: (x: S[]) => [...x], tiePick: (x: S[]) => x[0]! } as never);
  const ask = (over: Partial<TakeAsk<S>> = {}): TakeAsk<S> => ({ short: false, landOf: (l) => l[0], soon: (c) => c.manaValue <= 4, payoff: (c) => c === ENGINE, mana: 7, ...over });
  test.each<[string, S[], Partial<TakeAsk<S>>, S]>([
    ["a land where a drop would be missed", [DEAR, ENGINE, LAND], { short: true }, LAND],
    ["no land there: the best card all the same", [CHEAP, DEAR], { short: true }, DEAR],
    ["a payoff before a dearer card", [DEAR, ENGINE, LAND, ROCK], {}, ENGINE],
    ["an accelerant while the commander costs more than there is", [DEAR, ROCK], { mana: 5 }, ROCK],
    ["and not once there is enough", [DEAR, ROCK], { mana: 6 }, DEAR],
    ["the dearest that can be cast, not one that cannot", [CHEAP, FAR, DEAR], {}, DEAR],
    ["a card to play before an answer to hold", [HELD, CHEAP], {}, CHEAP],
    ["an answer before what cannot be cast", [FAR, HELD], {}, HELD],
    ["with nothing to cast, what the hand gives up last: the cheapest", [FARTHER, FAR, LAND], {}, FAR],
    ["a land before a card that waits for its cost", [WAITS, LAND], {}, LAND],
    ["and that one when it is all there is", [WAITS], {}, WAITS],
  ])("%s", (_, from, over, want) => { expect(policy.taken(from, ask(over))?.name).toBe(want.name); });
  test("of none, none", () => expect(policy.taken([], ask())).toBeUndefined());
  test.each([["Phyrexian Arena", "{1}{U}{U}"], ["Risen Reef", "{1}{U}{U}"]])("in a game: %s goes on giving cards, and is taken before another card of its cost", (n, manaCost) => {
    const l = looks(play([...times(10, () => real("Sea Gate Oracle")), ...times(18, basic("Island")), ...times(8, () => real(n, { manaCost })), ...times(8, blank(3))])).filter((x) => x.seen.includes(n) && x.seen.includes("Creature 3"));
    expect(l.length).toBeGreaterThan(8);
    expect(new Set(l.map((x) => x.taken.join()))).toEqual(new Set([`hand: ${n}`]));
  });
  test("in a game: Sea Gate Oracle takes now the land, now the spell, by what the hand needs", () => {
    const ev = play([...times(10, () => real("Sea Gate Oracle")), ...times(20, basic("Island")), ...times(8, blank(3))]), l = looks(ev).filter((x) => x.seen.length === 2 && x.seen.includes("Island") && x.seen.some((c) => c !== "Island"));
    expect(l.length).toBeGreaterThan(20);
    expect(new Set(l.map((x) => x.taken[0] === "hand: Island"))).toEqual(new Set([true, false]));
  });
});
