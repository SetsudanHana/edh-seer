/** CYCLING (#1993; CR 702.29). The cards are real rows from Mongo (`__fixtures__/cycling-cards.json`), their tags derived in memory with the cycling records of DERIVE 649. The engine's checks are on in every game. */
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, test, vi } from "vitest";
import type { DeckCard } from "../../types.js";
import { manaTags, withTap } from "../../mana-test-support.js";
import { holdIdentityViolations } from "../hold-identity.js";
import { countCheck } from "./counts.js";
import { cyclerOf } from "./cycling.js";
import { EV_CAST, EV_CREATE_TOKEN, EV_DISCARD, EV_DRAW, EV_LAND_PLAY } from "./events.js";
import { boardCheck, cycleCheck, extraCheck, simulateLegacy, tokenCheck, zoneCheck, type Cycled, type LegacyOptions } from "./legacy.js";
import { heldUpCheck } from "./legacy-support.js";

vi.setConfig({ testTimeout: 60_000 });
const fx = JSON.parse(readFileSync(new URL("./__fixtures__/cycling-cards.json", import.meta.url), "utf8")) as Record<string, unknown>;
const tokenFx = JSON.parse(readFileSync(new URL("./__fixtures__/creature-token-cards.json", import.meta.url), "utf8")) as Record<string, unknown>;
const real = (n: string, over: Record<string, unknown> = {}): DeckCard => { const d = structuredClone(fx[n]) as DeckCard; d.card = { ...d.card, ...over } as never; return d; };
const times = (n: number, f: (i: number) => DeckCard): DeckCard[] => Array.from({ length: n }, (_, i) => f(i));
const land = (name: string, color: string): DeckCard => ({ card: { name, typeLine: `Basic Land — ${name}`, oracleText: `({T}: Add {${color}}.)`, keywords: [], colors: [], colorIdentity: [color], producedMana: [color], manaValue: 0, manaCost: "", layout: "normal" }, tags: null }) as unknown as DeckCard;
/** The card with no record of its cycling, so the pilot never cycles it. */
const noCycling = (d: DeckCard): DeckCard => (d.tags === null ? d : { ...d, tags: { ...d.tags, faces: undefined } });
const swamps = (n: number): DeckCard[] => times(n, () => land("Swamp", "B"));
const spell = (mv: number, name = `Spell ${mv}`, typeLine = "Creature — Bear", manaCost = `{${mv}}`): DeckCard => ({ card: { name, typeLine, oracleText: "", keywords: [], colors: [], colorIdentity: [], manaValue: mv, manaCost, power: "1", toughness: "1", layout: "normal" }, tags: null }) as unknown as DeckCard;
const dear = (n: number): DeckCard[] => times(n, (i) => spell(12, `Dear ${i}`));

type Trace = Parameters<NonNullable<LegacyOptions["clauseTrace"]>>[0];
const play = (deck: DeckCard[], extra: Partial<LegacyOptions> = {}): { ev: Trace[]; cycles: Cycled[]; res: ReturnType<typeof simulateLegacy> } => {
  const ev: Trace[] = [], cycles: Cycled[] = [];
  cycleCheck.seen = (c) => cycles.push(c);
  let res: ReturnType<typeof simulateLegacy>;
  try { res = simulateLegacy(deck, { answers: new Set<string>(), protection: new Set<string>(), trials: 80, turns: 8, seed: 5, holdUp: 0, mulligan: false, memoCheck: true, reportUnhandled: true, clauseTrace: (e) => ev.push(e), ...extra }); } finally { cycleCheck.seen = null; }
  return { ev, cycles, res };
};
const paidWith = (ev: Trace[], card: string): Trace[] => ev.filter((e) => e.kind === "discard" && e.event === 8 && e.card === card);

beforeAll(() => { countCheck.on = true; extraCheck.on = true; boardCheck.on = true; zoneCheck.on = true; heldUpCheck.on = true; tokenCheck.on = true; cycleCheck.on = true; });
afterAll(() => { countCheck.on = false; extraCheck.on = false; boardCheck.on = false; zoneCheck.on = false; heldUpCheck.on = false; tokenCheck.on = false; cycleCheck.on = false; });

describe("what a card's cycling is", () => {
  test.each<[string, unknown]>([["Barren Moor", { total: 1, pips: [4] }], ["Irrigated Farmland", { total: 2 }], ["Reconnaissance Mission", { total: 2 }], ["Slice and Dice", { total: 3 }]])("%s draws a card for its cost", (n, cost) => {
    expect(cyclerOf(real(n))).toMatchObject({ cost, def: { card: n, steps: [{ op: "draw", amount: { fixed: 1 } }] } });
  });
  test.each<[string, number, object]>([
    ["Ash Barrens", 1, { type: "land", basic: true }], ["Angel of the Ruins", 2, { subtype: "plains" }], ["Sojourner's Companion", 2, { allTypes: ["artifact", "land"] }],
    // Two abilities for the same cost are one search for either.
    ["Valley Rannet", 2, { subtype: ["mountain", "forest"] }],
  ])("%s finds a land for its cost, and draws nothing", (n, total, finds) => {
    const x = cyclerOf(real(n))!;
    expect(x.cost.total).toBe(total);
    expect(x.def.steps).toEqual([{ op: "search", amount: { fixed: 1 }, object: { control: "you", token: null, ...finds } }, { op: "reveal" }, { op: "put", to: "hand" }, { op: "shuffle" }]);
  });
  test("one that finds no land, one with an {X}, and a card that only hears a discard have none", () => {
    for (const n of ["Step Through", "Shark Typhoon", "Drake Haven", "Glint-Horn Buccaneer"]) expect(cyclerOf(real(n)), n).toBeUndefined();
  });
  test("one whose own trigger must happen and hits our board has none; one that says we may is cycled", () => {
    for (const n of ["Decree of Pain", "Decree of Annihilation", "Dismantling Wave"]) expect(cyclerOf(real(n)), n).toBeUndefined();
    expect(cyclerOf(real("Slice and Dice"))).toBeDefined();
  });
  test("only the face the card shows in the hand", () => {
    const d = real("Barren Moor"); d.tags = { ...d.tags!, faces: [{ face: 1, keywords: d.tags!.faces![0]!.keywords }] };
    expect(cyclerOf(d)).toBeUndefined();
  });
});

describe("what the next turn's mana is read off", () => {
  test("a tap bonus counts for each source it rides (Forsaken Monument), as the list of the sources has it (`boardCheck` throws)", () => {
    // Six lands that tap for {C} make twelve next turn with one Monument out: a card of twelve waits for them, one of fourteen goes.
    const row = (JSON.parse(readFileSync(new URL("../../fixtures/goldfish-cards.json", import.meta.url), "utf8")) as DeckCard[]).find((c) => c.card.name === "Forsaken Monument")!, monument = { ...row, card: { ...row.card, manaCost: "{2}", manaValue: 2 } } as DeckCard;
    const cycled = (n: number): number => {
      // Two Monuments out ride the same lands: each bonus is a source of its own (`memoCheck` throws where two of one land are taken for one).
      const { ev, cycles } = play([...times(14, () => real("Reconnaissance Mission", { manaCost: `{${n}}`, manaValue: n })), ...times(18, () => withTap(land("Wastes", "C"), ["C"], 1)), ...times(5, () => monument), ...times(12, (i) => spell(1, `Bear ${i}`))], { trials: 600, turns: 9 });
      const out = ev.filter((e) => e.kind === "emit" && e.event === EV_CAST && e.card === "Forsaken Monument"), by = (c: Cycled, turn: number): number => out.filter((e) => e.trial === c.trial && e.turn <= turn).length;
      return cycles.filter((c) => c.board.length === 6 && c.lands.length === 0 && by(c, c.turn - 1) === 1 && by(c, c.turn) === 1).length;
    };
    expect(cycled(14)).toBeGreaterThan(20);
    expect(cycled(12)).toBe(0);
  });
});

describe("a land is cycled with the mana that is left", () => {
  const deck = (moors = 14): DeckCard[] => [...times(moors, () => real("Barren Moor")), ...swamps(16), ...dear(20)];
  test("it is discarded for its cost and one card is drawn, each time; one with no cycling record stays", () => {
    const { ev, cycles } = play(deck());
    expect(cycles.length).toBeGreaterThan(100);
    expect(paidWith(ev, "Barren Moor")).toHaveLength(cycles.length);
    for (const d of paidWith(ev, "Barren Moor")) {
      const next = ev.slice(ev.indexOf(d) + 1).filter((e) => e.kind === "emit").slice(0, 2);
      expect(next.map((e) => [e.event, e.trial, e.turn])).toEqual([[EV_DISCARD, d.trial, d.turn], [EV_DRAW, d.trial, d.turn]]);
    }
    const off = play(deck().map(noCycling));
    expect([off.cycles.length, paidWith(off.ev, "Barren Moor").length]).toEqual([0, 0]);
  });
  test("three lands stay in hand until two are out, two until four, one until six, then the last one goes", () => {
    const { cycles } = play(deck(), { turns: 10 });
    const at = (from: number, to: number): number[] => cycles.filter((c) => c.board.length >= from && c.board.length < to).map((c) => c.lands.length);
    // The lands of the hand, the one that goes among them.
    expect([at(0, 2), at(2, 4), at(4, 6), at(6, 99)].map((n) => n.length > 5)).toEqual([true, true, true, true]);
    expect([at(0, 2), at(2, 4), at(4, 6), at(6, 99)].map((n) => Math.min(...n))).toEqual([4, 3, 2, 1]);
  });
  test("with others in hand, the only land that casts a card next turn stays too, whatever the lands out", () => {
    // Only Canyon Slough makes red, and the commander asks for it with five lands.
    const boss = spell(5, "Boss", "Legendary Creature — Bear", "{4}{R}"), deck = [...times(10, () => real("Canyon Slough")), ...times(10, () => real("Fetid Pools")), ...swamps(14), ...dear(16)];
    const needs = (c: Cycled): boolean => c.board.length === 4 && !c.board.includes("Canyon Slough") && c.card === "Canyon Slough" && c.lands.filter((n) => n === "Canyon Slough").length === 1;
    const at = (extra: Partial<LegacyOptions>): Cycled[] => play(deck, { trials: 400, ...extra }).cycles;
    expect(at({}).filter(needs).length).toBeGreaterThan(3);
    const kept = at({ alsoPrice: [boss] });
    expect(kept.filter(needs)).toEqual([]);
    // One of two goes, for the other casts it.
    expect(kept.some((c) => c.board.length === 4 && c.card === "Canyon Slough" && c.lands.filter((n) => n === "Canyon Slough").length > 1)).toBe(true);
  });
  describe("the last land stays while it is what casts a card next turn", () => {
    const eight = (n: number): DeckCard[] => times(n, (i) => spell(8, `Eight ${i}`)), moors = (rest: DeckCard[], extra: Partial<LegacyOptions> = {}): Cycled[] => play([...times(12, () => real("Barren Moor")), ...swamps(18), ...rest], { turns: 11, ...extra }).cycles.filter((c) => c.lands.length === 1);
    test("a card of the hand", () => {
      const last = moors([...eight(4), ...dear(16)]);
      expect(last.length).toBeGreaterThan(20);
      // With seven out the eighth casts it; with six it does not, and with eight it is not needed.
      for (const c of last) expect(c.board.length === 7 && c.spells.some((n) => n.startsWith("Eight")), JSON.stringify(c)).toBe(false);
      expect(last.some((c) => c.board.length === 7)).toBe(true);
      expect(last.some((c) => c.board.length === 6 && c.spells.some((n) => n.startsWith("Eight")))).toBe(true);
    });
    test("not for a card the lands out cast without it", () => {
      const last = moors([...times(16, (i) => spell(4, `Four ${i}`)), ...dear(4)]).filter((c) => c.spells.some((n) => n.startsWith("Four")));
      expect(last.length).toBeGreaterThan(5);
    });
    test("a commander", () => {
      expect(moors(dear(20)).filter((c) => c.board.length === 7).length).toBeGreaterThan(3);
      const boss = moors(dear(20), { alsoPrice: [spell(8, "Boss", "Legendary Creature — Bear")] });
      expect(boss.filter((c) => c.board.length === 7)).toEqual([]);
      expect(boss.some((c) => c.board.length > 7)).toBe(true);
    });
  });
  test("of two for the same cost, the land the pilot would play next stays", () => {
    // Every spell asks for red, and only Canyon Slough makes it: while none is out, a Fetid Pools beside it goes.
    const { cycles } = play([...times(9, () => real("Canyon Slough")), ...times(9, () => real("Fetid Pools")), ...swamps(14), ...times(18, (i) => spell(12, `Red ${i}`, "Creature — Bear", "{10}{R}{R}"))]);
    const both = cycles.filter((c) => c.lands.includes("Canyon Slough") && c.lands.includes("Fetid Pools") && !c.board.includes("Canyon Slough"));
    expect(both.length).toBeGreaterThan(5);
    for (const c of both) if (c.lands.filter((n) => n === "Canyon Slough").length === 1) expect(c.card, JSON.stringify(c)).toBe("Fetid Pools");
  });
  test("what is out already is not asked of the land that stays", () => {
    // Every spell asks for red and for blue: with a Slough out and no Pools, the Pools stays and a Slough goes.
    const { cycles } = play([...times(9, () => real("Canyon Slough")), ...times(9, () => real("Fetid Pools")), ...swamps(14), ...times(18, (i) => spell(12, `Two ${i}`, "Creature — Bear", "{10}{R}{U}"))]);
    for (const [has, wants] of [["Canyon Slough", "Fetid Pools"], ["Fetid Pools", "Canyon Slough"]] as const) {
      const both = cycles.filter((c) => c.lands.includes(has) && c.lands.filter((n) => n === wants).length === 1 && c.board.includes(has) && !c.board.includes(wants));
      expect(both.length).toBeGreaterThan(5);
      for (const c of both) expect(c.card, JSON.stringify(c)).toBe(has);
    }
  });
  test("the cheaper cycling first", () => {
    const { cycles } = play([...times(9, () => real("Canyon Slough")), ...times(9, () => real("Barren Moor")), ...swamps(14), ...dear(18)]);
    const both = cycles.filter((c) => c.lands.includes("Canyon Slough") && c.lands.includes("Barren Moor"));
    expect(both.length).toBeGreaterThan(20);
    for (const c of both) expect(c.card, JSON.stringify(c)).toBe("Barren Moor");
    expect(cycles.some((c) => c.card === "Canyon Slough")).toBe(true);
  });
  test("a turn that only cycles is a turn that did something", () => {
    const { cycles, res } = play(deck(), { doNothing: "perGame", landsInHand: "perGame" });
    const code = (c: Cycled): number => res.doNothingGames![c.turn - 1]![c.trial]!;
    expect(cycles.map(code).every((n) => n === 0)).toBe(true);
    // ... and one that had something to pay for: each card cycled is an activation (no spell here is ever payable, and no permanent has an ability).
    const turns = new Set(cycles.map((c) => `${c.trial}|${c.turn}`));
    res.doNothingPayable!.forEach((row, k) => row.forEach((n, t) => {
      expect(n, `${t}|${k + 1}`).toBe(turns.has(`${t}|${k + 1}`) ? 1 : 0);
      expect(res.landsInHandGames!.activations[k]![t], `${t}|${k + 1}`).toBe(cycles.filter((c) => c.trial === t && c.turn === k + 1).length);
    }));
  });
  test("after a spell of X tokens, which takes all the mana (`cycleCheck` throws)", () => {
    const wastes = tokenFx["Secure the Wastes"] as DeckCard;
    const { ev, cycles } = play([...times(12, () => real("Irrigated Farmland")), ...times(18, () => land("Plains", "W")), ...times(10, () => structuredClone(wastes)), ...dear(10)]);
    expect(cycles.length).toBeGreaterThan(10);
    expect(ev.some((e) => e.kind === "emit" && e.event === EV_CAST && e.card === "Secure the Wastes")).toBe(true);
  });
  test("a spell the mana would cast comes first (`cycleCheck` throws)", () => {
    const { cycles } = play([...times(14, () => real("Barren Moor")), ...swamps(16), ...times(20, (i) => spell(2, `Bear ${i}`))]);
    expect(cycles.length).toBeGreaterThan(20);
  });
  test("a card it draws is cast, and a drawn land that can still be played is", () => {
    // No other land than these: a hand of one Moor plays it, and what a later one draws is seen by the turn's steps.
    const { ev, cycles } = play([...times(14, () => real("Barren Moor")), ...swamps(16), ...times(20, (i) => spell(1, `Bear ${i}`))]);
    const same = cycles.filter((c) => ev.some((e) => e.kind === "emit" && e.trial === c.trial && e.turn === c.turn && e.card.startsWith("Bear") && ev.indexOf(e) > ev.findIndex((d) => d.kind === "discard" && d.trial === c.trial && d.turn === c.turn)));
    expect(same.length).toBeGreaterThan(5);
  });
  test("not from an empty library", () => {
    const { cycles } = play([...times(6, () => real("Barren Moor")), ...swamps(6)], { turns: 10 });
    expect(cycles.length).toBeGreaterThan(20);
    for (const c of cycles) expect(c.library).toBeGreaterThan(0);
  });
});

describe("a spell is cycled when it is of no use this turn or next", () => {
  // Reconnaissance Mission costs {2}{U}{U} and cycles for {2}.
  const mission = (n: number): DeckCard[] => times(n, () => real("Reconnaissance Mission"));
  const islands = (n: number): DeckCard[] => times(n, () => land("Island", "U"));
  test("kept while the lands out and those of the hand, one a turn, would cast it; cycled where they would not", () => {
    const { cycles } = play([...mission(14), ...islands(20), ...dear(16)]);
    const of = cycles.filter((c) => c.card === "Reconnaissance Mission");
    expect(of.length).toBeGreaterThan(20);
    for (const c of of) expect(c.board.length + c.lands.length, JSON.stringify(c)).toBeLessThan(4);
    // Three out and none in hand: it goes. Two out and two in hand: never.
    expect(of.some((c) => c.board.length === 3 && c.lands.length === 0)).toBe(true);
  });
  test("cycled however many lands are out when its colour is not there", () => {
    const { cycles } = play([...mission(14), ...swamps(20), ...dear(16)]);
    expect(cycles.filter((c) => c.board.length >= 4).length).toBeGreaterThan(20);
  });
  test("a land of the hand that gives the colour next turn keeps it", () => {
    const { cycles } = play([...mission(12), ...swamps(12), ...islands(12), ...dear(14)]);
    const blue = (c: Cycled): number => c.board.filter((n) => n === "Island").length;
    expect(cycles.length).toBeGreaterThan(20);
    for (const c of cycles) expect(c.board.length + 1 >= 4 && blue(c) + 1 >= 2 && c.lands.includes("Island"), JSON.stringify(c)).toBe(false);
  });
  test("of two for the same cost the dearer spell first", () => {
    // With fewer than nine lands, those of the hand among them, no Titanoth Rex ({7}{G}{G}) comes. It cycles for {1}{G}, the Mission for {2}: two mana each.
    const { cycles } = play([...times(12, () => real("Titanoth Rex")), ...mission(12), ...times(18, () => land("Forest", "G")), ...dear(8)]);
    const both = cycles.filter((c) => c.spells.includes("Titanoth Rex") && c.spells.includes("Reconnaissance Mission") && c.board.length + c.lands.length < 9);
    expect(both.length).toBeGreaterThan(20);
    for (const c of both) expect(c.card, JSON.stringify(c)).toBe("Titanoth Rex");
  });
  test("... and a land before a spell, when we flood", () => {
    const { cycles } = play([...mission(12), ...times(12, () => real("Canyon Slough")), ...swamps(14), ...dear(12)]);
    const flood = cycles.filter((c) => c.lands.includes("Canyon Slough") && c.spells.includes("Reconnaissance Mission") && c.lands.length > (c.board.length < 2 ? 3 : c.board.length < 4 ? 2 : c.board.length < 6 ? 1 : 0));
    expect(flood.length).toBeGreaterThan(5);
    for (const c of flood) expect(c.card, JSON.stringify(c)).toBe("Canyon Slough");
  });
  test("a held answer is never cycled", () => {
    const d = [...mission(14), ...swamps(20), ...dear(16)];
    for (const c of d) if (c.card.name === "Reconnaissance Mission") c.card = { ...c.card, typeLine: "Instant" };
    expect(play(d).cycles.length).toBeGreaterThan(20);
    for (const holdUp of [0, "held"] as const) expect(play(d, { holdUp, answers: new Set(["Reconnaissance Mission"]) }).cycles).toEqual([]);
  });
});

describe("a turn that cycles many times", () => {
  test("ends: each spends mana the turn has, with thirty of them in the deck", () => {
    const deck = [...times(30, () => real("Titanoth Rex", { manaCost: "{30}{G}", manaValue: 31 })), ...times(40, () => land("Forest", "G")), ...times(29, (i) => spell(1 + (i % 6), `Bear ${i}`))];
    const { cycles } = play(deck, { turns: 16, trials: 40 });
    const turnsOf = new Map<string, Cycled[]>();
    for (const c of cycles) turnsOf.set(`${c.trial}|${c.turn}`, [...(turnsOf.get(`${c.trial}|${c.turn}`) ?? []), c]);
    expect(Math.max(...[...turnsOf.values()].map((l) => l.length))).toBeGreaterThanOrEqual(4);
    // A land drawn by one is played, so the last cycling of the turn has seen every land but one it may draw itself.
    for (const l of turnsOf.values()) expect(l.length * 2, JSON.stringify(l)).toBeLessThanOrEqual(l.at(-1)!.board.length);
  });
});

describe("a card that finds a land", () => {
  const plains = (n: number): DeckCard[] => times(n, () => land("Plains", "W"));
  const angels = (n: number, over: Record<string, unknown> = {}): DeckCard[] => times(n, () => real("Angel of the Ruins", over));
  const found = (deck: DeckCard[], extra: Partial<LegacyOptions> = {}): ReturnType<typeof play> & { found: { trial: number; turn: number; card: string }[] } => {
    const got: { trial: number; turn: number; card: string }[] = [];
    return { ...play(deck, { sightTrace: (e) => { if (e.how === "found-hand") got.push(e); }, ...extra }), found: got };
  };
  test("goes for one when the hand has no land, before the turn's spells, and the land is played", () => {
    const { ev, cycles, res, found: got } = found([...angels(14), ...plains(14), ...times(22, (i) => spell(2, `Bear ${i}`))], { landsInHand: "perGame" });
    const early = cycles.filter((c) => c.early);
    expect(early.length).toBeGreaterThan(30);
    expect(got.filter((g) => g.card === "Plains")).toHaveLength(cycles.length);
    for (const c of cycles) expect(c.lands, JSON.stringify(c)).toEqual([]);
    for (const c of early) {
      const of = ev.filter((e) => e.trial === c.trial && e.turn === c.turn && (e.kind === "discard" || (e.kind === "emit" && (e.event === EV_CAST || e.event === EV_LAND_PLAY || e.event === EV_DRAW)))), at = of.findIndex((e) => e.kind === "discard" && e.card === c.card);
      // The turn's draw is the only thing before it, and the land drop the next thing after it.
      expect(of.slice(0, at).every((e) => e.kind === "emit" && e.event === EV_DRAW), JSON.stringify(of)).toBe(true);
      expect([of[at + 1]!.event, of[at + 1]!.card]).toEqual([EV_LAND_PLAY, "Plains"]);
      // The hand is counted after the drop.
      expect(res.landsInHandGames!.lands[c.turn - 1]![c.trial]).toBe(0);
    }
  });
  test("with a land in hand it stays; with none after the drop it goes for the next turn's, last", () => {
    const { ev, cycles } = found([...angels(12), ...plains(20), ...times(18, (i) => spell(2, `Bear ${i}`))]);
    const late = cycles.filter((c) => !c.early);
    expect(late.length).toBeGreaterThan(20);
    for (const c of late) expect(c.lands, JSON.stringify(c)).toEqual([]);
    expect(ev.some((e) => e.kind === "emit" && e.event === EV_CAST)).toBe(true);
  });
  test("with four lands out or more the turn's spells come first, then it goes, and the land it finds is played", () => {
    const { ev, cycles } = found([...angels(12), ...plains(17), ...times(21, (i) => spell(4, `Four ${i}`))], { turns: 10, trials: 400 });
    expect(cycles.filter((c) => c.early).length).toBeGreaterThan(10);
    for (const c of cycles) if (c.early) expect(c.board.length, JSON.stringify(c)).toBeLessThan(4);
    const open = cycles.filter((c) => !c.early && c.drop && c.board.length >= 4);
    expect(open.length).toBeGreaterThan(10);
    let cast = 0;
    for (const c of open) {
      const of = ev.filter((e) => e.trial === c.trial && e.turn === c.turn && (e.kind === "discard" || (e.kind === "emit" && (e.event === EV_CAST || e.event === EV_LAND_PLAY)))), at = of.findIndex((e) => e.kind === "discard" && e.card === c.card);
      expect(of[at + 1]?.event, JSON.stringify(of)).toBe(EV_LAND_PLAY);
      if (of.slice(0, at).some((e) => e.event === EV_CAST)) cast++;
    }
    expect(cast).toBeGreaterThan(2);
  });
  test("under the held play the land comes before the answer's mana with fewer than four lands out, and after it from four on", () => {
    const { cycles } = play([...angels(14), ...plains(16), ...times(12, () => ({ ...spell(2, "Answer", "Instant", "{1}{W}"), tags: manaTags([]) }) as DeckCard), ...dear(8)], { holdUp: "held", answers: new Set(["Answer"]), turns: 10, trials: 800 });
    const open = cycles.filter((c) => c.drop && !c.late && c.spells.includes("Answer"));
    // Two or three lands never pay for both.
    expect(open.filter((c) => c.early && c.board.length < 4).length).toBeGreaterThan(5);
    for (const c of open) expect(c.early, JSON.stringify(c)).toBe(c.board.length < 4);
    // From four on the {2} of an answer stays whole (`cycleCheck` throws).
    expect(open.some((c) => c.board.length >= 4)).toBe(true);
  });
  test.each([0, "held"] as const)("hold-up %s: no Treasure pays for it: two lands and one make three mana for a spell, not for a cycling of three (`cycleCheck` throws)", (holdUp) => {
    const rich = JSON.parse(readFileSync(new URL("./__fixtures__/token-cards.json", import.meta.url), "utf8")) as Record<string, DeckCard>, three = angels(14).map((d) => { d.tags = { ...d.tags!, faces: d.tags!.faces!.map((f) => ({ ...f, keywords: f.keywords.map((k) => (k.name === "cycling" ? { ...k, cost: "{3}" } : k)) })) }; return d; });
    const inn = times(12, () => structuredClone(rich["Prosperous Innkeeper"]!)), answer = times(12, () => ({ ...spell(5, "Answer", "Instant", "{4}{W}"), tags: manaTags([]) }) as DeckCard);
    const { ev, cycles } = play([...three, ...inn, ...answer, ...times(9, () => land("Forest", "G")), ...plains(9)], { holdUp, answers: new Set(["Answer"]), trials: 400 });
    expect(ev.some((e) => e.kind === "emit" && e.event === EV_CREATE_TOKEN)).toBe(true);
    expect(cycles.length).toBeGreaterThan(20);
    for (const c of cycles) expect(c.board.length, JSON.stringify(c)).toBeGreaterThanOrEqual(3);
  });
  test("not when the library holds none", () => {
    expect(play([...angels(14), ...swamps(16), ...dear(20)]).cycles).toEqual([]);
  });
  test("a spell the lands out would cast stays", () => {
    // No land in hand: next turn has what is out. The cost is lowered so that small boards cast it.
    const { cycles } = play([...angels(14, { manaCost: "{3}", manaValue: 3 }), ...plains(16), ...dear(20)]);
    expect(cycles.length).toBeGreaterThan(20);
    for (const c of cycles) expect(c.board.length, JSON.stringify(c)).toBeLessThan(3);
  });
  test("before a card that only draws", () => {
    const { cycles } = play([...angels(12), ...times(12, () => real("Titanoth Rex")), ...plains(9), ...times(9, () => land("Forest", "G")), ...dear(8)]);
    const both = cycles.filter((c) => c.lands.length === 0 && c.spells.includes("Titanoth Rex") && c.spells.includes("Angel of the Ruins"));
    expect(both.length).toBeGreaterThan(5);
    for (const c of both) expect(c.card, JSON.stringify(c)).toBe("Angel of the Ruins");
  });
  test("Ash Barrens for a colour that is missing", () => {
    const blue = times(16, (i) => spell(12, `Blue ${i}`, "Creature — Bear", "{11}{U}"));
    const { cycles, found: got } = found([...times(10, () => real("Ash Barrens")), ...swamps(16), ...times(8, () => land("Island", "U")), ...blue]);
    expect(cycles.length).toBeGreaterThan(8);
    for (const c of cycles) expect([...c.board, ...c.lands].includes("Island"), JSON.stringify(c)).toBe(false);
    expect(got.map((g) => g.card)).toEqual(cycles.map(() => "Island"));
  });
  test("Ash Barrens stays where no colour is missing, or no land of the library gives it", () => {
    const deck = (cost: string): DeckCard[] => [...times(10, () => real("Ash Barrens")), ...swamps(24), ...times(16, (i) => spell(12, `Dear ${i}`, "Creature — Bear", cost))];
    // Turn one apart: a hand of Barrens alone has no black out yet.
    for (const c of play(deck("{11}{B}")).cycles) expect(c.board.includes("Swamp") || c.lands.includes("Swamp"), JSON.stringify(c)).toBe(false);
    expect(play(deck("{11}{U}")).cycles).toEqual([]);
  });
  // The lands a cycling could find, by the colours they give, and what the hand and the board give already.
  const GIVES: Record<string, string> = { Swamp: "B", Island: "U", Plains: "W", Mountain: "R", Forest: "G", "Canyon Slough": "BR" };
  const missing = (c: Cycled, asks: string): string[] => [...asks].filter((x) => ![...c.board, ...c.lands].some((l) => (GIVES[l] ?? "").includes(x)));
  test("it finds a colour that no land of the board or of the hand gives, however often the cards ask for another", () => {
    // Every card asks for {U} three times, for {B} twice and for {W} once. With an Island out a Swamp waiting in the hand is black enough.
    const both = times(16, (i) => spell(12, `All ${i}`, "Creature — Bear", "{6}{U}{U}{U}{B}{B}{W}"));
    const { cycles, found: got } = found([...times(10, () => real("Ash Barrens")), ...swamps(8), ...times(10, () => land("Island", "U")), ...times(10, () => land("Plains", "W")), ...both], { trials: 400 });
    let waits = 0;
    expect(got).toHaveLength(cycles.length);
    cycles.forEach((c, k) => {
      const want = missing(c, "UBW");
      expect(want.some((x) => GIVES[got[k]!.card]!.includes(x)), `${JSON.stringify(c)} finds ${got[k]!.card}`).toBe(true);
      if (c.lands.includes("Swamp") && !c.board.includes("Swamp") && want.join() === "W") waits++;
    });
    expect(waits).toBeGreaterThan(5);
  });
  test("a card that can find a land of two types takes the one that gives both colours we miss, and of two that give the one we miss the one that enters untapped (Valley Rannet)", () => {
    const deck = (cost: string): DeckCard[] => [...times(14, () => real("Valley Rannet", { manaCost: "{11}", manaValue: 11 })), ...plains(14), ...times(4, () => land("Forest", "G")), ...times(4, () => land("Mountain", "R")), ...times(4, () => real("Canyon Slough")), ...times(8, (i) => spell(12, `Dear ${i}`, "Creature — Bear", cost)), ...times(16, (i) => spell(1 + (i % 3), `Bear ${i}`))];
    for (const [asks, cost, take] of [["BR", "{10}{B}{R}", "Canyon Slough"], ["GBR", "{7}{G}{G}{G}{B}{R}", "Canyon Slough"], ["R", "{11}{R}", "Mountain"]] as const) {
      const { cycles, found: got } = found(deck(cost), { trials: 1000 }), finders = cycles.filter((c) => c.card === "Valley Rannet");
      let n = 0;
      expect(got).toHaveLength(finders.length);
      // Early on, so that the library still holds both; a Dear in the hand is what asks for the colours.
      finders.forEach((c, k) => { if (c.turn <= 5 && c.spells.some((x) => x.startsWith("Dear")) && (c.drop || asks !== "R") && missing(c, asks).length === asks.length) { n++; expect(got[k]!.card, JSON.stringify(c)).toBe(take); } });
      expect(n, asks).toBeGreaterThan(20);
    }
  });
  test.each([["no colour is missing", "{12}"], ["a colour is missing that no land gives", "{11}{G}"]])("where %s it finds a land that enters untapped while a land can still be played, and with the land play made the land policy's choice (Angel of the Ruins)", (_, cost) => {
    // Plains, and Irrigated Farmland, which is a Plains too and enters tapped. The library holds Plains to the end.
    const { cycles, found: got } = found([...angels(14, { manaCost: "{12}", manaValue: 12 }), ...plains(18), ...times(6, () => real("Irrigated Farmland")), ...times(6, (i) => spell(12, `Dear ${i}`, "Creature — Bear", cost)), ...times(16, (i) => spell(1 + (i % 3), `Bear ${i}`))], { trials: 600 });
    const finders = cycles.filter((c) => c.card === "Angel of the Ruins"), closed: string[] = [];
    let open = 0;
    expect(got).toHaveLength(finders.length);
    finders.forEach((c, k) => { if (c.drop && !c.late) { open++; expect(got[k]!.card, JSON.stringify(c)).toBe("Plains"); } else closed.push(got[k]!.card); });
    expect(open).toBeGreaterThan(20);
    expect(closed.filter((x) => x === "Irrigated Farmland").length).toBeGreaterThan(10);
  });
  test("at the end step before our turn the land play of the turn is over: the land policy's choice", () => {
    const answer = (): DeckCard => ({ ...spell(3, "Answer", "Instant", "{2}{W}"), tags: manaTags([]) }) as DeckCard;
    const { cycles, found: got } = found([...angels(14, { manaCost: "{12}", manaValue: 12 }), ...plains(11), ...times(13, () => real("Irrigated Farmland")), ...times(12, answer), ...dear(8)], { holdUp: "held", answers: new Set(["Answer"]), trials: 2500, turns: 9 });
    const late = cycles.filter((c) => c.card === "Angel of the Ruins").flatMap((c, k) => (c.late && c.drop ? [got[k]!.card] : []));
    expect(late.length).toBeGreaterThan(5);
    expect(late).toContain("Irrigated Farmland");
  });
  test("under the held play it goes at the end step when the answer needs the mana", () => {
    const { cycles } = play([...angels(14), ...plains(18), ...times(8, () => ({ ...spell(2, "Answer", "Instant", "{1}{W}"), tags: manaTags([]) }) as DeckCard), ...dear(10)], { holdUp: "held", answers: new Set(["Answer"]) });
    expect(cycles.filter((c) => c.late).length).toBeGreaterThan(10);
    for (const c of cycles) expect(c.lands).toEqual([]);
  });
});

describe("a held answer that finds a land", () => {
  // Angel of the Ruins ({5}{W}{W}, Plainscycling {2}) made an instant the pilot holds.
  const held = (over: Record<string, unknown> = {}): DeckCard[] => times(12, () => ({ ...real("Angel of the Ruins", { typeLine: "Instant", ...over }), tags: { ...real("Angel of the Ruins").tags!, units: [], abilities: [] } }) as DeckCard);
  const plains = (n: number): DeckCard[] => times(n, () => land("Plains", "W"));
  const answers = new Set(["Angel of the Ruins"]);
  const per = { doNothing: "perGame", heldManaUp: "perGame", landsInHand: "perGame" } as const;
  test.each([0, "held"] as const)("hold-up %s: goes for one when the drop would be missed and neither this turn nor next casts it", (holdUp) => {
    const { cycles } = play([...held(), ...plains(16), ...dear(22)], { holdUp, answers });
    expect(cycles.length).toBeGreaterThan(20);
    for (const c of cycles) expect([c.lands, c.drop, c.board.length < 7], JSON.stringify(c)).toEqual([[], true, true]);
    // The same card, not held, also goes with the drop made.
    expect(play([...held(), ...plains(16), ...dear(22)], { holdUp }).cycles.some((c) => !c.drop)).toBe(true);
  });
  test("one the lands out would cast stays", () => {
    const { cycles } = play([...held({ manaCost: "{3}", manaValue: 3 }), ...plains(16), ...dear(22)], { answers });
    expect(cycles.length).toBeGreaterThan(5);
    for (const c of cycles) expect(c.board.length, JSON.stringify(c)).toBeLessThan(3);
  });
  test("the counts of held answers say it was cycled: a turn that did something, no answer in hand or kept, none short of mana", () => {
    const deck = [...held(), ...plains(16), ...dear(22)], { cycles, res } = play(deck, { holdUp: "held", answers, ...per });
    const last = cycles.filter((c) => c.early && c.spells.filter((n) => n === "Angel of the Ruins").length === 1);
    expect(last.length).toBeGreaterThan(5);
    for (const c of last) {
      const at = <T>(g: T[][]): T => g[c.turn - 1]![c.trial]!, up = res.heldManaUpGames!;
      expect([at(res.doNothingGames!), at(up.answerInHand), at(up.answer), at(up.standingKept), at(res.underReservedGames!)], JSON.stringify(c)).toEqual([0, 0, 0, 0, 0]);
    }
    // With another left in hand the turn is one that could not keep its answer, as before.
    const more = cycles.filter((c) => c.early && c.spells.filter((n) => n === "Angel of the Ruins").length > 1);
    expect(more.some((c) => res.underReservedGames![c.turn - 1]![c.trial] === 1)).toBe(true);
    // The arms are one game until a held instant is seen.
    expect(holdIdentityViolations(play(deck, { answers, ...per }).res, res, 80, 8).violations).toBe(0);
  });
});

const answer = (): DeckCard => ({ ...spell(2, "Answer", "Instant", "{1}{B}"), tags: manaTags([]) }) as DeckCard;
describe("the arm that holds an answer up", () => {
  const deck = (): DeckCard[] => [...times(20, () => real("Barren Moor")), ...swamps(16), ...times(8, answer), ...dear(6)];
  const answers = new Set(["Answer"]);
  test("cycles in its turn only with mana the answer does not need, and with the rest at the end step before ours", () => {
    const { ev, cycles } = play(deck(), { holdUp: "held", answers });
    const late = cycles.filter((c) => c.late), main = cycles.filter((c) => !c.late);
    expect([late.length > 20, main.length > 20]).toEqual([true, true]);
    expect(paidWith(ev, "Barren Moor")).toHaveLength(cycles.length);
    for (const c of late) if (c.board.length < 6) expect(c.lands.length).toBeGreaterThanOrEqual(c.board.length < 4 ? 3 : 2);
    // Every land here makes one mana, and it pays once: in our turn or at the end step after it.
    for (const c of cycles) expect(cycles.filter((d) => d.trial === c.trial && d.turn === c.turn).length).toBeLessThanOrEqual(c.board.length);
    // The payment is asked again, the answer kept, by code that shares nothing with the engine's (`cycleCheck.paid`).
    expect(cycleCheck.paid).toBeGreaterThan(0);
    expect(ev.some((e) => e.kind === "discard" && e.event === 8 && e.card === "Answer")).toBe(false);
  });
});
