/** THE CARD AN EFFECT MAKES US DISCARD (#2147; owner ruling 2026-12-24): an extra land first, then what cannot be cast soonest, a held answer only when nothing else is left; and an ability that loots waits for a card to spare before the spells. Faithless Looting and Merfolk Looter are real rows; every other card is hand-made. */
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import type { DeckCard } from "../../types.js";
import { countCheck } from "./counts.js";
import { EV_CAST, EV_DISCARD, EV_LAND_PLAY } from "./events.js";
import { heldUpCheck } from "./legacy-support.js";
import { extraCheck, simulateLegacy, zoneCheck, type LegacyOptions } from "./legacy.js";

const load = (f: string): Record<string, DeckCard> => JSON.parse(readFileSync(new URL(`./__fixtures__/${f}.json`, import.meta.url), "utf8")) as Record<string, DeckCard>;
const runs = load("clause-run-cards"), acts = load("activation-cards"), paid = load("extra-cost-cards");
const of = (c: DeckCard, over: Record<string, unknown> = {}): DeckCard => { const d = structuredClone({ card: c.card, tags: c.tags }) as DeckCard; d.card = { ...d.card, ...over } as never; return d; };
const plain = (name: string, mv: number, typeLine = "Creature — Giant"): DeckCard => ({ card: { name, typeLine, oracleText: "", keywords: [], colors: [], colorIdentity: [], manaValue: mv, manaCost: `{${mv}}`, power: "2", toughness: "2", layout: "normal" }, tags: { abilities: [], units: [] } }) as unknown as DeckCard;
const land = (name: string, c: string): DeckCard => ({ card: { name, typeLine: `Basic Land — ${name}`, oracleText: `({T}: Add {${c}}.)`, keywords: [], colors: [], colorIdentity: [c], producedMana: [c], manaValue: 0, manaCost: "", layout: "normal" }, tags: null }) as unknown as DeckCard;
const times = (n: number, c: () => DeckCard): DeckCard[] => Array.from({ length: n }, c);
const looting = (): DeckCard => of(runs["Faithless Looting"]!), mountain = (): DeckCard => land("Mountain", "R"), island = (): DeckCard => land("Island", "U");

type Trace = Parameters<NonNullable<LegacyOptions["clauseTrace"]>>[0];
const play = (deck: DeckCard[], extra: Partial<LegacyOptions> = {}): Trace[] => {
  const out: Trace[] = [];
  simulateLegacy(deck, { answers: new Set(["Answer"]), protection: new Set<string>(), trials: 60, turns: 5, seed: 5, mulligan: false, clauseTrace: (e: Trace) => { out.push(e); }, ...extra } as LegacyOptions);
  return out;
};
/** How many of each card the effects took. */
const taken = (ev: readonly Trace[]): Record<string, number> => { const n = new Map<string, number>(); for (const e of ev) if (e.kind === "discard" && e.card !== "") n.set(e.card, (n.get(e.card) ?? 0) + 1); return Object.fromEntries(n); };

beforeAll(() => { zoneCheck.on = true; countCheck.on = true; extraCheck.on = true; });
afterAll(() => { zoneCheck.on = false; countCheck.on = false; extraCheck.on = false; });

describe("a spell that draws and then discards (Faithless Looting)", () => {
  test("never a held answer while another card is there, and an extra land before it", () => {
    const n = taken(play([...times(10, looting), ...times(14, () => plain("Answer", 2, "Instant")), ...times(4, () => plain("Nine", 9)), ...times(22, mountain)], { holdUp: "held" }));
    expect(n.Mountain!).toBeGreaterThan(40);
    // Hands of answers alone; `countCheck` throws on any other.
    expect(n.Answer ?? 0).toBeLessThan(n.Mountain! / 2);
  });
  test("with few lands out too, the third land of the hand goes and not a spell", () => {
    const n = taken(play([...times(10, looting), ...times(8, () => plain("Three", 3)), ...times(32, mountain)], { turns: 3 }));
    expect(n.Mountain!).toBeGreaterThan(40);
    expect(n.Three ?? 0).toBeLessThan(n.Mountain! / 10);
  });
  test("with no land to spare, what cannot be cast goes before the dearer card that can", () => {
    // {B} is never made; the three-drop is free, so it can always be cast. The spell discards one card here (edited), not two.
    const dead = (): DeckCard => of(plain("Dead", 2), { manaCost: "{1}{B}" });
    const one = (): DeckCard => { const d = looting(); d.tags!.units![0]!.steps.find((x) => x.op === "discard")!.amount = { fixed: 1 } as never; return d; };
    const n = taken(play([...times(10, one), ...times(12, () => of(plain("Three", 3), { manaCost: "{0}" })), ...times(12, dead), ...times(16, mountain)], { turns: 7 }));
    expect(n.Dead!).toBeGreaterThan(5 * (n.Three ?? 0));
  });
});

test("an ability that loots (Merfolk Looter) takes no card the turn still casts: before the spells it waits for one to spare", () => {
  const ev = play([of(acts["Merfolk Looter"]!, { manaCost: "{0}", manaValue: 0 }), ...times(22, () => plain("Free", 0)), ...times(17, island)], { forceTurn: 1, forceName: "Merfolk Looter", turns: 7 });
  let uses = 0;
  ev.forEach((e, i) => {
    if (e.kind !== "discard") return;
    uses++;
    if (e.card === "Free") expect(ev.slice(i).some((x) => x.trial === e.trial && x.turn === e.turn && x.kind === "emit" && x.event === EV_CAST), `game ${e.trial} turn ${e.turn}`).toBe(false);
  });
  expect(uses).toBeGreaterThan(200);
});

describe("a discard that is the cost of a draw spell takes the same card (Thrill of Possibility, Cathartic Reunion, Magmatic Insight)", () => {
  const answer = (): DeckCard => plain("Answer", 9, "Instant"), nine = (): DeckCard => plain("Eight", 8);
  test("one card: an extra land, then the other card, and the dearest card of the hand, a held answer, only from a hand of nothing else", () => {
    const n = taken(play([...times(12, () => of(paid["Thrill of Possibility"]!)), ...times(12, answer), ...times(6, nine), ...times(20, mountain)], { holdUp: "held" }));
    expect(n.Mountain!).toBeGreaterThan(40);
    // `extraCheck` throws on an answer given up beside another card, so what is left are hands of answers alone.
    expect(n.Answer ?? 0).toBeLessThan(n.Mountain! / 4);
  });
  test("two cards: each is chosen as it goes, so the last land stays and the answer is not the second", () => {
    const n = taken(play([...times(12, () => of(paid["Cathartic Reunion"]!)), ...times(10, answer), ...times(8, nine), ...times(20, mountain)], { holdUp: "held" }));
    expect(n.Mountain!).toBeGreaterThan(20);
    expect(n.Answer ?? 0).toBeLessThan((n.Mountain! + (n.Eight ?? 0)) / 4);
  });
  test("where only a land pays, a land goes and no answer", () => {
    const n = taken(play([...times(12, () => of(paid["Magmatic Insight"]!)), ...times(14, answer), ...times(24, mountain)], { holdUp: "held" }));
    expect(Object.keys(n)).toEqual(["Mountain"]);
  });
  test("a card the turn can still cast stays while one that cannot be cast is there", () => {
    const dead = (): DeckCard => of(plain("Dead", 2), { manaCost: "{1}{B}" });
    const n = taken(play([...times(12, () => of(paid["Thrill of Possibility"]!)), ...times(12, () => of(plain("Three", 3), { manaCost: "{0}" })), ...times(12, dead), ...times(14, mountain)]));
    expect(n.Dead!).toBeGreaterThan(20);
    expect(n.Three ?? 0).toBeLessThan(n.Dead! / 5);
  });
});

describe("a payoff that a few turns will cast is no card to spare (#2147)", () => {
  // Outpost Siege goes on giving: at a cost of 7 it is kept from five sources of mana on, before that it is a dear card like any.
  const exiles = load("exile-play-cards"), siege = (mv: number) => (): DeckCard => of(exiles["Outpost Siege"]!, { manaCost: `{${mv}}`, manaValue: mv });
  /** Each card given up, the cut to seven aside, with the lands out at the time (no other source is in these decks). */
  const gone = (ev: readonly Trace[]): { card: string; lands: number }[] => {
    const lands = new Map<number, number>(), out: { card: string; lands: number }[] = [];
    for (const e of ev) { if (e.kind === "emit" && e.event === EV_LAND_PLAY) lands.set(e.trial, (lands.get(e.trial) ?? 0) + 1); if (e.kind === "discard" && e.card !== "") out.push({ card: e.card, lands: lands.get(e.trial) ?? 0 }); }
    return out;
  };
  const sieges = (l: { card: string; lands: number }[]): number[] => l.filter((x) => x.card === "Outpost Siege").map((x) => x.lands);
  test("an ability we may use: it goes only while it is far off, and the dearer card that gives nothing goes in its place", () => {
    const ev = play([...times(8, () => of(exiles["Faldorn, Dread Wolf Herald"]!, { manaCost: "{1}", manaValue: 1 })), ...times(20, mountain), ...times(14, siege(7)), ...times(8, () => plain("Six", 6))], { turns: 8, trials: 40, holdUp: 0, memoCheck: true });
    const l = gone(ev);
    expect(Math.max(...sieges(l))).toBe(4);
    expect(l.filter((x) => x.card === "Six" && x.lands >= 5).length).toBeGreaterThan(5);
  });
  test("the cut to seven as the turn ends: such a payoff stays while another card can go, and the hand counted for the opponents' turns is cut the same way", () => {
    const deck = (mv: number): DeckCard[] => [...times(14, mountain), ...times(20, siege(mv)), ...times(26, () => plain("Six", 6))], cut = (mv: number): { card: string; lands: number }[] => {
      const lands = new Map<number, number>(), out: { card: string; lands: number }[] = [];
      for (const e of play(deck(mv), { turns: 7, trials: 40, holdUp: "held" })) if (e.kind === "emit") { if (e.event === EV_LAND_PLAY) lands.set(e.trial, (lands.get(e.trial) ?? 0) + 1); if (e.event === EV_DISCARD) out.push({ card: e.card, lands: lands.get(e.trial) ?? 0 }); }
      return out;
    };
    // At 7 it is the dearest card of the hand, and is cut until five lands are out.
    const l = cut(7);
    expect(Math.max(...sieges(l))).toBe(4);
    expect(l.filter((x) => x.card === "Six" && x.lands >= 5).length).toBeGreaterThan(5);
    heldUpCheck.on = true; heldUpCheck.discarded = 0;
    try { simulateLegacy([...deck(7), ...times(10, () => plain("Answer", 2, "Instant"))], { answers: new Set(["Answer"]), protection: new Set<string>(), trials: 60, turns: 7, seed: 5, mulligan: false, holdUp: "held", heldManaUp: "histogram" } as LegacyOptions); } finally { heldUpCheck.on = false; }
    expect(heldUpCheck.discarded).toBeGreaterThan(50);
  });
  test("a discard that must be made: after every other card, and before a held answer", () => {
    // {B} is never made, so the two-drop is never cast: it is cheaper than the Siege and goes before it all the same, and at a cost of 12 the Siege goes first.
    const dead = (): DeckCard => of(plain("Dead", 2), { manaCost: "{1}{B}" }), first = (mv: number): number[] => {
      const l = gone(play([...times(8, looting), ...times(18, mountain), ...times(10, siege(mv)), ...times(14, dead)], { turns: 7, trials: 40 })).filter((x) => x.lands >= 2);
      return [sieges(l).length, l.filter((x) => x.card === "Dead").length];
    };
    const [near, dead4] = first(4), [far, dead12] = first(12);
    expect([dead4! > 2 * near!, far! > 2 * dead12!], `${near} ${dead4} ${far} ${dead12}`).toEqual([true, true]);
    const held = gone(play([...times(10, looting), ...times(18, mountain), ...times(10, siege(4)), ...times(12, () => plain("Answer", 2, "Instant"))], { turns: 7, trials: 40, holdUp: "held" }));
    expect(held.filter((x) => x.card === "Outpost Siege").length).toBeGreaterThan(5);
  });
});
