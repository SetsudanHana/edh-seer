/** A CARD WHOSE OWN EFFECT COSTS LIFE IS NOT CAST UNDER THE FLOOR (#1993; the 10 of a payment of life): once for what it takes as it resolves or enters, three turns of it for what it takes each turn, with what our permanents already take. Real rows, some with another cost (`__fixtures__/life-floor-cards.json`, derived from Mongo's text and clauses). The engine's checks are on in every game. */
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import type { DeckCard } from "../../types.js";
import { countCheck } from "./counts.js";
import { EV_CAST, EV_DISCARD, EV_END_STEP, EV_LAND_PLAY } from "./events.js";
import { heldUpCheck } from "./legacy-support.js";
import { boardCheck, extraCheck, simulateLegacy, tokenCheck, zoneCheck, type LegacyOptions } from "./legacy.js";

const fx = JSON.parse(readFileSync(new URL("./__fixtures__/life-floor-cards.json", import.meta.url), "utf8")) as Record<string, DeckCard>;
const given = JSON.parse(readFileSync(new URL("./__fixtures__/counted-draw-cards.json", import.meta.url), "utf8")) as Record<string, DeckCard>;
const WHISPER = "Night's Whisper", ARENA = "Phyrexian Arena", DUELIST = "Keen Duelist", BLOSSOM = "Bitterblossom", BEARER = "Bitterbloom Bearer", BMC = "Black Market Connections", PRIEST = "Priest of the Blood Rite";
const cheap = (n: string, mana = "{B}"): DeckCard => { const d = structuredClone(fx[n]!); d.card = { ...d.card, manaCost: mana, manaValue: 1 } as never; return d; };
const times = (n: number, f: (i: number) => DeckCard): DeckCard[] => Array.from({ length: n }, (_, i) => f(i));
const swamp = (): DeckCard => ({ card: { name: "Swamp", typeLine: "Basic Land — Swamp", oracleText: "({T}: Add {B}.)", keywords: [], colors: [], colorIdentity: [], producedMana: ["B"], manaValue: 0, manaCost: "", layout: "normal" }, tags: null }) as unknown as DeckCard;
const spell = (mv: number, name = `Spell ${mv}`, typeLine = "Creature — Bear") => (): DeckCard => ({ card: { name, typeLine, oracleText: "", keywords: [], colors: [], colorIdentity: [], manaValue: mv, manaCost: `{${mv}}`, power: "1", toughness: "1", layout: "normal" }, tags: null }) as unknown as DeckCard;
/** A held answer: a card with nothing read is none. */
const answer = (): DeckCard => ({ ...spell(2, "Answer", "Instant")(), tags: { abilities: [], units: [], faces: [], roles: [], characteristics: [] } }) as unknown as DeckCard;
type Trace = Parameters<NonNullable<LegacyOptions["clauseTrace"]>>[0];
const play = (deck: DeckCard[], extra: Partial<LegacyOptions> = {}): Trace[] => { const ev: Trace[] = []; simulateLegacy(deck, { answers: new Set<string>(), protection: new Set<string>(), trials: 20, turns: 12, seed: 3, holdUp: 0, mulligan: false, memoCheck: true, clauseTrace: (e) => ev.push(e), ...extra }); return ev; };
/** Each cast of `card`: the life then, and how many of `of` are out, by the casts of the game before it (nothing here leaves the battlefield). */
const casts = (ev: Trace[], card: string, of: readonly string[] = [card]): { life: number; out: string[]; turn: number }[] => { const all = ev.filter((e) => e.kind === "emit" && e.event === EV_CAST); return all.flatMap((e, i) => (e.card !== card ? [] : [{ life: e.life, turn: e.turn, out: all.slice(0, i).filter((x) => x.trial === e.trial && of.includes(x.card)).map((x) => x.card) }])); };
const least = (l: readonly { life: number }[]): number => Math.min(...l.map((x) => x.life));
const checks = [countCheck, extraCheck, boardCheck, zoneCheck, tokenCheck, heldUpCheck];
beforeAll(() => { for (const c of checks) c.on = true; });
afterAll(() => { for (const c of checks) c.on = false; });

describe("a loss as it resolves or enters", () => {
  test("Night's Whisper is cast at 12 life, and never at less", () => {
    const l = casts(play([...times(24, () => cheap(WHISPER)), ...times(24, swamp)]), WHISPER);
    expect(l.length).toBeGreaterThan(50);
    expect(least(l)).toBe(12);
  });
  test("Champion of Dusk counts itself and the Vampires it will stand beside", () => {
    const l = casts(play([...times(14, () => cheap("Champion of Dusk")), ...times(4, () => cheap(ARENA)), ...times(20, swamp)], { turns: 9, trials: 25 }), "Champion of Dusk");
    expect(l.some((x) => x.out.length >= 5)).toBe(true);
    for (const x of l) expect(x.life - (x.out.length + 1), JSON.stringify(x)).toBeGreaterThanOrEqual(10);
  });
});

describe("a loss each turn, counted for three of them", () => {
  test("Phyrexian Arena, with those already out", () => {
    const l = casts(play([...times(20, () => cheap(ARENA)), ...times(24, swamp)]), ARENA), left = l.map((x) => x.life - 3 * (x.out.length + 1));
    expect(l.length).toBeGreaterThan(50);
    expect(Math.min(...left)).toBe(10);
  });
  test("Keen Duelist at 19 life, by the three the sim takes for an opponent's card", () => {
    const l = casts(play([...times(20, () => cheap(DUELIST)), ...times(24, swamp)]), DUELIST), left = l.map((x) => x.life - 9 * (x.out.length + 1));
    expect(l.length).toBeGreaterThan(20);
    expect(Math.min(...left)).toBeGreaterThanOrEqual(10);
    expect(Math.min(...left)).toBeLessThan(13);
  });
  test("two in one turn, and another kind beside them", () => {
    const l = casts(play([...times(14, () => cheap(BLOSSOM)), ...times(10, () => cheap(ARENA)), ...times(6, () => cheap(DUELIST)), ...times(24, swamp)]), BLOSSOM, [BLOSSOM, ARENA, DUELIST]);
    expect(l.length).toBeGreaterThan(20);
    const left = l.map((x) => x.life - 3 - x.out.reduce((n, c) => n + (c === DUELIST ? 9 : 3), 0));
    expect(Math.min(...left)).toBe(10);
  });
  test("Black Market Connections by its cheapest mode; once out it still takes that one under 10 life", () => {
    const ev = play([...times(12, () => cheap(BMC)), ...times(8, () => cheap(WHISPER)), ...times(24, swamp)], { turns: 14 }), l = casts(ev, BMC);
    // Its dearest modes would ask six a turn.
    expect(Math.min(...l.map((x) => x.life - 3 * (x.out.length + 1)))).toBe(10);
    expect(ev.filter((e) => e.kind === "step" && e.clause?.startsWith(BMC) === true && e.life < 10).every((e) => e.card === "create" || e.card === "lose-life")).toBe(true);
    expect(ev.some((e) => e.kind === "step" && e.clause?.startsWith(BMC) === true && e.life < 10)).toBe(true);
  });
  test("Vislor Turlough by the cards we hold then, itself no more one of them", () => {
    const ev = play([...times(8, () => cheap("Vislor Turlough")), ...times(12, () => cheap(WHISPER)), ...times(24, swamp)], { trials: 40 }), first = new Map<number, number>();
    // At our end step it draws one and then counts the hand.
    for (const e of ev) if (e.kind === "emit" && e.event === EV_CAST && e.card === "Vislor Turlough" && !first.has(e.trial)) first.set(e.trial, e.life - 3 * (e.hand + 1));
    expect(Math.min(...first.values())).toBeGreaterThanOrEqual(10);
    expect(Math.min(...first.values())).toBeLessThan(13);
  });
  test("Eye of Vecna: what we may pay for each turn is no loss we must take, so only the 2 of its coming count", () => {
    const l = casts(play([...times(12, () => cheap("Eye of Vecna")), ...times(14, () => cheap(WHISPER)), ...times(24, swamp)]), "Eye of Vecna");
    expect(l.length).toBeGreaterThan(50);
    expect(least(l)).toBe(12);
  });
  test("an instant waits at the end step too", () => {
    const quick = (): DeckCard => { const d = cheap(WHISPER); d.card = { ...d.card, typeLine: "Instant" }; return d; }, l = casts(play([...times(20, quick), ...times(6, answer), ...times(24, swamp)], { holdUp: "held", answers: new Set(["Answer"]) } as Partial<LegacyOptions>), WHISPER);
    expect(l.length).toBeGreaterThan(50);
    expect(least(l)).toBe(12);
  });
  test("one with flash waits at the end step too", () => {
    const l = casts(play([...times(14, () => cheap(BEARER)), ...times(6, () => cheap(ARENA)), ...times(6, answer), ...times(24, swamp)], { holdUp: "held", answers: new Set(["Answer"]) } as Partial<LegacyOptions>), BEARER, [BEARER, ARENA]);
    expect(l.length).toBeGreaterThan(20);
    expect(Math.min(...l.map((x) => x.life - 3 * (x.out.length + 1)))).toBe(10);
  });
  test("and so does one with flash that costs nothing", () => {
    const l = casts(play([...times(20, () => cheap(BEARER, "{0}")), ...times(8, () => cheap(ARENA)), ...times(6, answer), ...times(20, swamp)], { holdUp: "held", answers: new Set(["Answer"]) } as Partial<LegacyOptions>), BEARER, [BEARER, ARENA]);
    expect(l.length).toBeGreaterThan(50);
    expect(Math.min(...l.map((x) => x.life - 3 * (x.out.length + 1)))).toBe(10);
  });
});

describe("the cards of one payment", () => {
  // `countCheck` throws where a card is left with the mana, and the life, to cast it; and where one is cast through the floor.
  const real = (n: string) => (): DeckCard => structuredClone(fx[n]!);
  test("a card we cannot pay for keeps no life from one we can: Priest of the Blood Rite and Bitterblossom", () => {
    const l = casts(play([...times(12, real(WHISPER)), ...times(4, real("Ancient Craving")), ...times(6, real(PRIEST)), ...times(6, real(BLOSSOM)), ...times(30, swamp)], { trials: 10, seed: 8 }), BLOSSOM);
    expect(l.length).toBeGreaterThan(10);
  });
  test("of two the life is there for one of, one is cast and not none", () => {
    const l = casts(play([...times(10, () => cheap(WHISPER)), ...times(18, () => cheap(BLOSSOM, "{1}{B}")), ...times(24, swamp)]), BLOSSOM);
    expect(Math.min(...l.map((x) => x.life - 3 * (x.out.length + 1)))).toBe(10);
  });
  test("cards that cost nothing go one by one, each with the life that is left", () => {
    const l = casts(play([...times(34, () => cheap(PRIEST, "{0}")), ...times(8, swamp)]), PRIEST);
    expect(l.length).toBeGreaterThan(20);
    expect(Math.min(...l.map((x) => x.life - 6 * (x.out.length + 1)))).toBeGreaterThanOrEqual(10);
  });
  test("under 10 life a card that takes none is cast as ever", () => {
    const l = casts(play([...times(14, () => cheap(DUELIST)), ...times(14, spell(1, "Bear")), ...times(24, swamp)]), "Bear").filter((x) => x.life < 10);
    expect(l.length).toBeGreaterThan(20);
  });
  test("where every spell makes mana for the next one too: creatures beside Gaea's Cradle", () => {
    const rows = JSON.parse(readFileSync(new URL("./__fixtures__/extra-cost-cards.json", import.meta.url), "utf8")) as Record<string, DeckCard>;
    const l = casts(play([...times(18, () => cheap(PRIEST, "{2}")), ...times(8, () => structuredClone(rows["Gaea's Cradle"]!)), ...times(16, swamp)], { scalingLiteral: true }), PRIEST);
    expect(l.length).toBeGreaterThan(20);
    expect(Math.min(...l.map((x) => x.life - 6 * (x.out.length + 1)))).toBeGreaterThanOrEqual(10);
  });
});

describe("a card that waits", () => {
  test("asks for no land: of two colours we lack, the one that casts something comes first", () => {
    const land = (name: string, colour: string) => (): DeckCard => { const d = swamp(); d.card = { ...d.card, name, typeLine: `Basic Land — ${name}`, oracleText: `({T}: Add {${colour}}.)`, producedMana: [colour] } as never; return d; };
    const bear = (): DeckCard => { const d = spell(1, "Green Bear")(); d.card = { ...d.card, manaCost: "{G}" }; return d; };
    const hands = new Map<string, string[]>(), ev = play([...times(26, () => cheap(DUELIST, "{1}")), ...times(10, () => cheap(DUELIST, "{U}{U}{U}")), ...times(10, bear), ...times(16, land("Mountain", "R")), ...times(7, land("Island", "U")), ...times(7, land("Forest", "G"))], { turns: 6, trials: 80, observe: (v) => { hands.set(`${v.trial}/${v.turn}`, v.hand.map((c) => c.name)); } });
    // The first Island or Forest of each game where the other stays in the hand, with three Duelists out by then: the life is there for no fourth.
    const out = new Map<number, number>(), had = new Set<number>(), chosen: string[] = [];
    for (const e of ev) {
      if (e.kind !== "emit") continue;
      if (e.event === EV_CAST && e.card === DUELIST) out.set(e.trial, (out.get(e.trial) ?? 0) + 1);
      if (e.event !== EV_LAND_PLAY || e.card === "Mountain" || had.has(e.trial)) continue;
      had.add(e.trial);
      if ((out.get(e.trial) ?? 0) > 2 && hands.get(`${e.trial}/${e.turn}`)?.includes(e.card === "Forest" ? "Island" : "Forest") === true) chosen.push(e.card!);
    }
    expect(chosen.length).toBeGreaterThan(1);
    expect(new Set(chosen)).toEqual(new Set(["Forest"]));
  });
  test("is a commander too, and stays in the command zone", () => {
    const boss = (): DeckCard => { const d = cheap(DUELIST, "{5}{B}"); d.card = { ...d.card, name: "Boss", typeLine: "Legendary Creature — Human" }; return d; }, deck = [...times(20, () => cheap(WHISPER)), ...times(24, swamp)];
    const ev = play(deck, { alsoPrice: [boss()], turns: 14, trials: 40 }), l = casts(ev, "Boss");
    for (const x of l) expect(x.life).toBeGreaterThanOrEqual(19);
    expect(l.length).toBeGreaterThan(0);
  });
  test("is cast once the life is back", () => {
    // The whispers bring us to 10 or 11; each Bear that gains four lets the next one go.
    const gain = (): DeckCard => { const d = structuredClone(fx["Night's Whisper"]!) as unknown as { card: Record<string, unknown>; tags: { units: { steps: { op: string; amount: unknown }[] }[] } }; d.card = { ...d.card, name: "Rest", oracleText: "You gain 4 life.", manaCost: "{B}", manaValue: 1 }; for (const u of d.tags.units) u.steps = [{ op: "gain-life", amount: { fixed: 4 } }]; return d as unknown as DeckCard; };
    const ev = play([...times(24, () => cheap(WHISPER)), ...times(6, gain), ...times(24, swamp)], { turns: 14 }), l = casts(ev, WHISPER);
    expect(least(l)).toBe(12);
    const low = ev.findIndex((e) => e.life < 12), back = ev.findIndex((e, i) => i > low && e.trial === ev[low]!.trial && e.kind === "emit" && e.event === EV_CAST && e.card === WHISPER);
    expect(low).toBeGreaterThan(0);
    expect(back).toBeGreaterThan(low);
  });
  test("is not the card the cleanup discards first: a dearer one goes before it", () => {
    const ev = play([...times(26, () => cheap(WHISPER)), ...times(14, spell(14, "Far Bear")), ...times(14, swamp)], { turns: 14 });
    const out = ev.filter((e) => e.kind === "emit" && e.event === EV_DISCARD && e.life < 12).map((e) => e.card);
    expect(out.length).toBeGreaterThan(10);
    expect(out.filter((c) => c === "Far Bear").length).toBeGreaterThan(out.filter((c) => c === WHISPER).length);
  });
});

describe("what we give up while it waits", () => {
  test("an Arena that waits is no payoff to keep: the cleanup takes it before a cheaper card that no land casts", () => {
    const green = (): DeckCard => { const d = spell(1, "Green Bear")(); d.card = { ...d.card, manaCost: "{G}" }; return d; };
    const ev = play([...times(22, () => { const d = cheap(ARENA); d.card = { ...d.card, manaCost: "{B}{B}", manaValue: 3 } as never; return d; }), ...times(20, green), ...times(14, swamp)], { turns: 14 }), out = ev.filter((e) => e.kind === "emit" && e.event === EV_DISCARD);
    // Two cards of one cleanup, in their order.
    const pairs = out.flatMap((e, k) => { const n = out[k + 1]; return e.life < 13 && n?.trial === e.trial && n.turn === e.turn && n.card !== e.card ? [e.card] : []; });
    expect(pairs.filter((c) => c === ARENA).length).toBeGreaterThan(5);
    expect(pairs.filter((c) => c === "Green Bear")).toEqual([]);
  });
  test("cards that wait are given for new ones together; of cards we can cast the Grinder takes one at the most", () => {
    const grinder = (): DeckCard => { const d = structuredClone(given["Brass's Tunnel-Grinder // Tecutlan, the Searing Rift"]!); d.card = { ...d.card, manaCost: "{3}{B}", manaValue: 4 } as never; return d; };
    const uses: { life: number; n: number }[] = [];
    let at: { life: number; n: number } | undefined;
    for (const e of play([...times(24, () => cheap(WHISPER)), ...times(8, grinder), ...times(20, swamp)], { trials: 40 })) {
      if (e.kind === "step") { if (e.clause?.startsWith("Brass") !== true) at = undefined; else if (at === undefined) uses.push((at = { life: e.life, n: 0 })); }
      else if (e.kind === "emit" && (e.event === EV_CAST || e.event === EV_END_STEP)) at = undefined;
      else if (at !== undefined && e.kind === "emit" && e.event === EV_DISCARD && e.card === WHISPER) at.n++;
    }
    expect(uses.some((u) => u.n > 1)).toBe(true);
    for (const u of uses) if (u.n > 1) expect(u.life).toBeLessThan(12);
  });
});

test("the hand told for the opponents' turns is the one the cleanup leaves, which comes after the life our end step takes", () => {
  // `heldUpCheck` compares the two. Vislor Turlough draws and takes life at our end step, and waits by the cards we hold.
  const vislor = (n: number): DeckCard[] => times(n, () => cheap("Vislor Turlough")), told = { trials: 30, heldManaUp: "perGame" } as const, was = heldUpCheck.cleanups;
  const arena = (): DeckCard => { const d = cheap(ARENA, "{B}{B}{B}"); d.card = { ...d.card, manaValue: 4 }; return d; };
  play([...vislor(16), ...times(14, () => cheap(WHISPER)), ...times(20, swamp)], told);
  play([...vislor(12), ...times(14, arena), ...times(16, spell(3)), ...times(22, swamp)], { ...told, seed: 4 });
  expect(heldUpCheck.cleanups - was).toBeGreaterThan(100);
});

test("a hand of cards that wait for life is a bad one: the wheel throws it away", () => {
  const wheel = (): DeckCard => { const d = structuredClone((JSON.parse(readFileSync(new URL("./__fixtures__/wheel-cards.json", import.meta.url), "utf8")) as Record<string, DeckCard>)["Reforge the Soul"]!); d.card = { ...d.card, manaCost: "{B}", manaValue: 1 } as never; return d; }, thrown: string[][] = [];
  countCheck.seen = (w) => thrown.push(w.thrown.filter((c) => c !== "Swamp"));
  try { play([...times(24, () => cheap(WHISPER)), ...times(6, wheel), ...times(24, swamp)], { trials: 40 }); } finally { countCheck.seen = null; }
  expect(thrown.filter((l) => l.filter((c) => c === WHISPER).length > 1).length).toBeGreaterThan(3);
});

test("an ability that costs life by its effect is not used under the floor: Infernal Idol", () => {
  const ev = play([...times(10, () => cheap("Infernal Idol")), ...times(12, () => cheap(WHISPER)), ...times(24, swamp)], { turns: 14 }), used = ev.filter((e) => e.kind === "step" && e.card === "lose-life" && e.clause?.startsWith("Infernal Idol") === true);
  expect(used.length).toBeGreaterThan(10);
  expect(Math.min(...used.map((e) => e.life))).toBe(12);
});
