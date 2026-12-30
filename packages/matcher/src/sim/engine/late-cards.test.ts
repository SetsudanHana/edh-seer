/** A CARD DRAWN LATE IN THE TURN IS PLAYED THE SAME TURN (#1993): what a spell of the plain step draws is looked at again, a land with the drop open and a spell the mana left pays for. The cards are real rows (`__fixtures__/late-cards.json`); Primordial Sage draws when a creature spell is cast. */
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, test, vi } from "vitest";
import type { DeckCard } from "../../types.js";
import { manaTags } from "../../mana-test-support.js";
import { countCheck } from "./counts.js";
import { EV_CAST, EV_DRAW, EV_LAND_PLAY } from "./events.js";
import { boardCheck, cycleCheck, extraCheck, simulateLegacy, tokenCheck, zoneCheck, type LegacyOptions } from "./legacy.js";
import { heldUpCheck } from "./legacy-support.js";

vi.setConfig({ testTimeout: 60_000 });
const fx = JSON.parse(readFileSync(new URL("./__fixtures__/late-cards.json", import.meta.url), "utf8")) as Record<string, unknown>;
const real = (n: string, over: Record<string, unknown> = {}): DeckCard => { const d = structuredClone(fx[n]) as DeckCard; d.card = { ...d.card, ...over } as never; return d; };
const other = (file: string, n: string, over: Record<string, unknown> = {}): DeckCard => { const d = structuredClone((JSON.parse(readFileSync(new URL(`./__fixtures__/${file}.json`, import.meta.url), "utf8")) as Record<string, unknown>)[n]) as DeckCard; d.card = { ...d.card, ...over } as never; return d; };
const times = (n: number, f: (i: number) => DeckCard): DeckCard[] => Array.from({ length: n }, (_, i) => f(i));
const forests = (n: number): DeckCard[] => times(n, () => ({ card: { name: "Forest", typeLine: "Basic Land — Forest", oracleText: "({T}: Add {G}.)", keywords: [], colors: [], colorIdentity: ["G"], producedMana: ["G"], manaValue: 0, manaCost: "", layout: "normal" }, tags: null }) as unknown as DeckCard);
const spell = (mv: number, name: string, typeLine = "Creature — Bear"): DeckCard => ({ card: { name, typeLine, oracleText: "", keywords: [], colors: [], colorIdentity: [], manaValue: mv, manaCost: `{${mv}}`, power: "1", toughness: "1", layout: "normal" }, tags: null }) as unknown as DeckCard;
const sages = (n: number): DeckCard[] => times(n, () => real("Primordial Sage", { manaCost: "{1}", manaValue: 1 }));

type Trace = Parameters<NonNullable<LegacyOptions["clauseTrace"]>>[0];
/** The events of each turn of ours from the draw step on. */
const turnsOf = (deck: DeckCard[], extra: Partial<LegacyOptions> = {}): { at: string; ev: Trace[] }[] => {
  const by = new Map<string, Trace[]>();
  simulateLegacy(deck, { answers: new Set<string>(), protection: new Set<string>(), trials: 60, turns: 7, seed: 5, holdUp: 0, mulligan: false, memoCheck: true, reportUnhandled: true, ...extra,
    clauseTrace: (e) => { if (e.kind !== "emit") return; const k = `${e.trial}|${e.turn}`; const l = by.get(k); if (l === undefined) by.set(k, [e]); else l.push(e); } });
  return [...by].map(([at, ev]) => ({ at, ev }));
};
/** What was drawn after the turn's first spell. */
const lateOf = (ev: Trace[]): Trace[] => { const first = ev.findIndex((e) => e.event === EV_CAST); return first < 0 ? [] : ev.slice(first).filter((e) => e.event === EV_DRAW); };
const count = (ev: Trace[], event: number): number => ev.filter((e) => e.event === event).length;

const checks = [countCheck, extraCheck, boardCheck, zoneCheck, heldUpCheck, tokenCheck, cycleCheck];
beforeAll(() => { for (const c of checks) c.on = true; });
afterAll(() => { for (const c of checks) c.on = false; });

describe("a card drawn as the turn's spells are cast is played this turn", () => {
  test.each([0, "held"] as const)("hold-up %s: a land, with the land play still to be made", (holdUp) => {
    let late = 0;
    for (const { at, ev } of turnsOf([...sages(14), ...forests(16), ...times(20, (i) => spell(1 + (i % 3), `Bear ${i}`))], { holdUp })) {
      if (!lateOf(ev).some((e) => e.card === "Forest")) continue;
      late++;
      expect(count(ev, EV_LAND_PLAY), at).toBe(1);
    }
    expect(late).toBeGreaterThan(30);
  });
  test.each([0, "held"] as const)("hold-up %s: a spell, while the mana left pays for it", (holdUp) => {
    let late = 0, left = 0;
    const lands = new Map<string, number>();
    for (const { at, ev } of turnsOf([...sages(14), ...forests(22), ...times(18, (i) => spell(1, `Bear ${i}`))], { holdUp })) {
      const trial = at.split("|")[0]!, out = (lands.get(trial) ?? 0) + count(ev, EV_LAND_PLAY);
      lands.set(trial, out);
      const cast = ev.filter((e) => e.event === EV_CAST).map((e) => e.card);
      for (const c of lateOf(ev)) if (c.card !== "Forest") { late++; const k = cast.indexOf(c.card); if (k >= 0) cast.splice(k, 1); else { left++; expect(count(ev, EV_CAST), `${at} ${c.card}`).toBe(out); } }
    }
    expect(late).toBeGreaterThan(100);
    expect(left).toBeGreaterThan(5);
  });
  test("the mana of a held answer is kept, and a held answer that comes late is not cast", () => {
    const answer = (i: number): DeckCard => ({ ...spell(2, `Answer ${i}`, "Instant"), tags: manaTags([]) }) as DeckCard, names = new Set(times(12, answer).map((c) => c.card.name));
    const turns = turnsOf([...sages(12), ...forests(18), ...times(12, answer), ...times(12, (i) => spell(1, `Bear ${i}`))], { holdUp: "held", answers: names });
    expect(turns.some(({ ev }) => lateOf(ev).some((e) => names.has(e.card)))).toBe(true);
    expect(turns.some(({ ev }) => ev.some((e) => e.event === EV_CAST && names.has(e.card)))).toBe(false);
  });
});

describe("a card with a cost beside its mana", () => {
  test("that comes late is cast while its cost can be paid (Village Rites: sacrifice a creature)", () => {
    let cast = 0;
    const lands = new Map<string, number>(), sagesOut = new Map<string, number>();
    for (const { at, ev } of turnsOf([...sages(26), ...forests(22), ...times(6, () => other("extra-cost-cards", "Village Rites", { manaCost: "{1}" }))], { turns: 6, trials: 600 })) {
      const trial = at.split("|")[0]!, out = (lands.get(trial) ?? 0) + count(ev, EV_LAND_PLAY), rites = (e: Trace): boolean => e.event === EV_CAST && e.card === "Village Rites";
      const there = (sagesOut.get(trial) ?? 0) + ev.reduce((n, e) => n + (e.event === EV_CAST ? (rites(e) ? -1 : 1) : 0), 0);
      lands.set(trial, out); sagesOut.set(trial, there);
      const late = lateOf(ev).at(-1);
      // Drawn by the turn's last Sage as it was cast, so after the last look of the plain step.
      if (late === undefined || late.card !== "Village Rites" || ev.slice(ev.lastIndexOf(late)).some((e) => e.event === EV_CAST && !rites(e)) || ev[ev.lastIndexOf(late) - 1]!.card !== "Primordial Sage") continue;
      if (ev.slice(ev.lastIndexOf(late)).some(rites)) { cast++; continue; }
      // Every spell here costs one mana, and each Rites gives up a Sage.
      expect(there === 0 || count(ev, EV_CAST) === out, `${at}: ${there} Sages, ${out} lands`).toBe(true);
    }
    expect(cast).toBeGreaterThan(2);
  });
});

describe("the option `cycling` brings no look of its own", () => {
  test.each([0, "held"] as const)("hold-up %s: a game in which no card is cycled is the game without the option, event for event", (holdUp) => {
    const deck = [...sages(8), ...forests(13), ...times(5, () => real("Tranquil Thicket")), ...times(28, (i) => spell(1 + (i % 4), `Bear ${i}`, i % 7 === 0 ? "Instant" : "Creature — Bear"))];
    for (const d of deck) if (d.card.typeLine === "Instant") d.tags = manaTags([]);
    const answers = new Set(deck.filter((d) => d.card.typeLine === "Instant").map((d) => d.card.name));
    const cycled = new Set<number>(), games = (cycling: boolean): Map<string, string> => {
      const by = new Map<string, string>();
      for (const { at, ev } of turnsOf(deck, { holdUp, answers, cycling, trials: 200, turns: 5 })) { const t = at.split("|")[0]!; by.set(t, (by.get(t) ?? "") + JSON.stringify(ev)); }
      return by;
    };
    const off = games(false);
    cycleCheck.seen = (c) => cycled.add(c.trial);
    let on: Map<string, string>;
    try { on = games(true); } finally { cycleCheck.seen = null; }
    const same = [...off.keys()].filter((t) => !cycled.has(Number(t)));
    expect(same.length).toBeGreaterThan(10);
    expect(cycled.size).toBeGreaterThan(10);
    for (const t of same) expect(on.get(t), `game ${t}`).toBe(off.get(t));
  });
  test("a spell the turn's choice left while the mana for it was there is cast before a card is cycled", () => {
    // Paid one by one, {2} can tap the Forests {G}{G} needs, so the choice takes one of them and leaves the other (greedy arm). `cycleCheck` throws where a card is cycled while a spell can be cast.
    const wastes = times(12, () => ({ card: { name: "Wastes", typeLine: "Basic Land", oracleText: "{T}: Add {C}.", keywords: [], colors: [], colorIdentity: [], producedMana: ["C"], manaValue: 0, manaCost: "", layout: "normal" }, tags: null }) as unknown as DeckCard);
    const green = times(10, (i) => { const d = spell(2, `Green ${i}`); d.card = { ...d.card, manaCost: "{G}{G}" } as never; return d; });
    let cycled = 0;
    cycleCheck.seen = () => { cycled++; };
    try { turnsOf([...wastes, ...forests(14), ...green, ...times(10, (i) => spell(2, `Grey ${i}`)), ...times(14, () => other("cycling-cards", "Canyon Slough"))], { cycling: true, trials: 300, turns: 9 }); } finally { cycleCheck.seen = null; }
    expect(cycled).toBeGreaterThan(20);
  });
});
