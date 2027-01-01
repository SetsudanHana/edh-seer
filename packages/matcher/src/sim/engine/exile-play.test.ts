/** THE TOP OF OUR LIBRARY EXILED, AND WE MAY PLAY IT (#1993): a land by the land drop, a spell for its mana, until the window the card prints ends, and then it stays in exile. Real rows from Mongo (`__fixtures__/exile-play-cards.json`) with the reading of `derive/exile-play.ts`; some with another cost, so that a small deck casts them. */
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, test, vi } from "vitest";
import type { DeckCard } from "../../types.js";
import { unrunnable } from "./clause-exec.js";
import { OTHER_WORD } from "./clauses.js";
import { planCard } from "./clause-plan.js";
import { countCheck, tell } from "./counts.js";
import { EV_CAST, EV_DISCARD, EV_LAND_PLAY } from "./events.js";
import { NOTHING_DIES } from "./half-card.js";
import { boardCheck, extraCheck, simulateLegacy, tokenCheck, zoneCheck, type LegacyOptions } from "./legacy.js";
import { readCard } from "./more-triggers.js";
import { NO_COMMANDER } from "./unhandled.js";

vi.setConfig({ testTimeout: 30_000 });
const fx = JSON.parse(readFileSync(new URL("./__fixtures__/exile-play-cards.json", import.meta.url), "utf8")) as Record<string, unknown>;
const real = (n: string, over: Record<string, unknown> = {}): DeckCard => { const d = structuredClone(fx[n]) as DeckCard; d.card = { ...d.card, ...over } as never; return d; };
const times = (n: number, f: () => DeckCard): DeckCard[] => Array.from({ length: n }, f);
const land = (n: string, c: string) => (): DeckCard => ({ card: { name: n, typeLine: `Basic Land — ${n}`, oracleText: `({T}: Add {${c}}.)`, keywords: [], colors: [], colorIdentity: [], producedMana: [c], manaValue: 0, manaCost: "", layout: "normal" }, tags: null }) as unknown as DeckCard;
const mountain = land("Mountain", "R"), swamp = land("Swamp", "B");
const blank = (mv: number, cost = `{${mv}}`, name = `Bear ${mv}`) => (): DeckCard => ({ card: { name, typeLine: "Creature — Bear", oracleText: "", keywords: [], colors: [], colorIdentity: [], manaValue: mv, manaCost: cost, power: "1", toughness: "1", layout: "normal" }, tags: null }) as unknown as DeckCard;
type Trace = Parameters<NonNullable<LegacyOptions["clauseTrace"]>>[0];
const run = (deck: DeckCard[], extra: Partial<LegacyOptions> = {}): { ev: Trace[]; r: ReturnType<typeof simulateLegacy> } => {
  const ev: Trace[] = [];
  const r = simulateLegacy(deck, { answers: new Set<string>(), protection: new Set<string>(), trials: 60, turns: 7, seed: 5, holdUp: 0, mulligan: false, memoCheck: true, cardsAvailable: "perGame", clauseTrace: (e) => ev.push(e), ...extra });
  return { ev, r };
};
interface Lent { card: string; trial: number; turn: number; span: number; played?: number; gone?: number }
/** Each card exiled to be played: the turn, how many turns of ours more it may be played on (-1: no end), the turn it was played on, or the turn it was lost. */
const lentOf = (ev: Trace[]): Lent[] => {
  const out: Lent[] = [];
  for (const e of ev) {
    if (e.kind === "lend") out.push({ card: e.card, trial: e.trial, turn: e.turn, span: e.event });
    const open = (): Lent | undefined => out.find((x) => x.trial === e.trial && x.card === e.card && x.played === undefined && x.gone === undefined);
    if (e.kind === "spoil") { const x = open(); if (x !== undefined) x.gone = e.turn; }
    if (e.kind === "emit" && (e.event === EV_CAST || e.event === EV_LAND_PLAY)) { const x = open(); if (x !== undefined) x.played = e.turn; }
  }
  return out;
};
/** A deck in which no two cards share a name, so that a card played is known to be the one exiled. */
const named = (cards: DeckCard[]): DeckCard[] => cards.map((c, i) => ({ ...c, card: { ...c.card, name: `${c.card.name} no. ${i}` } }));
/** The cards discarded in turns that then play a land of the hand, with the lands out as it is played. */
const earlyOf = (ev: Trace[]): { card: string; turn: number; lands: number }[] => {
  const out: { card: string; turn: number; lands: number }[] = [], lands = new Map<number, number>();
  let now: string[] = [], lent = new Set<string>(), at = "";
  for (const e of ev) {
    if (`${e.trial}.${e.turn}` !== at) { at = `${e.trial}.${e.turn}`; now = []; lent = new Set(); }
    if (e.kind === "lend") lent.add(e.card);
    if (e.kind !== "emit") continue;
    if (e.event === EV_DISCARD) now.push(e.card);
    if (e.event !== EV_LAND_PLAY) continue;
    const n = (lands.get(e.trial) ?? 0) + 1;
    lands.set(e.trial, n);
    if (!lent.has(e.card)) out.push(...now.map((card) => ({ card, turn: e.turn, lands: n })));
    now = [];
  }
  return out;
};
const plan = (n: string) => planCard(readCard(real(n)), false, undefined, NOTHING_DIES);

beforeAll(() => { extraCheck.on = true; boardCheck.on = true; zoneCheck.on = true; countCheck.on = true; });
afterAll(() => { extraCheck.on = false; boardCheck.on = false; zoneCheck.on = false; countCheck.on = false; });

describe("which clauses run", () => {
  test.each<[string, number[]]>([["Light Up the Stage", [2]], ["Escape to the Wilds", [1, 2]], ["Professional Face-Breaker", [3]], ["Expressive Iteration", [1]], ["Outpost Siege", [2]], ["Jeska's Will", [1]], ["Glimpse the Impossible", [1]], ["Rassilon, the War President", [1]], ["Prosper, Tome-Bound", [2]], ["Commune with Lava", [1]], ["Yasmin Khan", [1]], ["Chandra, Fire Artisan", [2, 3]]])("%s %j", (n, clauses) => { expect(plan(n).run.map((d) => d.clause)).toEqual(clauses); });
  test.each<[string, string]>([
    // The cards left go to the graveyard at our end step, so "as long as it remains exiled" is this turn: no part of it may be left out.
    ["Valakut Exploration", "cond: if"],
    // It skips our draw step.
    ["Wild Wasteland", "op: cant"],
    // "Play that card this turn", at the beginning of combat: the engine has no main phase after it.
    ["Cait Sith, Fortune Teller", "exile: no second main phase to play it in"],
  ])("%s is refused: %s", (n, why) => { expect(plan(n)).toMatchObject({ run: [], refusal: why }); });
  test("the not-run list: both modes of Jeska's Will run, and of Outpost Siege the ability of the other word is the only row", () => {
    const deck = [real("Jeska's Will"), real("Outpost Siege"), real("Count on Luck"), ...times(6, mountain)], rows = (commanders: DeckCard[]) => run(deck, { trials: 1, turns: 1, reportUnhandled: true, alsoPrice: commanders }).r.unhandled!.map((u) => [u.card, u.clause, u.reason]);
    expect(rows([blank(2)()])).toEqual([["Outpost Siege", 3, OTHER_WORD]]);
    // With no commander its second mode is never chosen.
    expect(rows([])).toEqual([["Jeska's Will", 3, NO_COMMANDER], ["Outpost Siege", 3, OTHER_WORD]]);
  });
  test("a counted number is none, and a card that lasts may come at any step", () => {
    const d = plan("Yasmin Khan").run[0]!, s = d.steps[0]!;
    expect(unrunnable({ ...d, steps: [{ ...s, amount: { count: { type: "land" } as never } }] })).toBeUndefined();
    expect(unrunnable({ ...d, steps: [{ ...s, amount: undefined as never }] })).toBe("amount: exile");
    expect(unrunnable({ ...plan("Prosper, Tome-Bound").run[0]!, steps: [s] })).toBe("exile: no second main phase to play it in");
  });
  test("it is told as a card for each, and one where one of them is chosen", () => {
    const s = plan("Glimpse the Impossible").run[0]!.steps[0]!;
    expect([tell([s]).takes, tell([{ ...s, exile: { ...s.exile!, choose: 1 } }]).takes, tell([s]).draws]).toEqual([3, 1, 0]);
  });
});

describe("until the window ends", () => {
  test("Light Up the Stage: this turn or the next, lands and spells, and then they stay in exile", () => {
    const l = lentOf(run(named([...times(12, () => real("Light Up the Stage")), ...times(18, mountain), ...times(20, blank(4))])).ev);
    expect(l.length).toBeGreaterThan(80);
    for (const x of l) { expect(x.span).toBe(1); if (x.played !== undefined) expect(x.played - x.turn).toBeLessThanOrEqual(1); if (x.gone !== undefined) expect(x.gone).toBe(x.turn + 1); }
    expect(l.some((x) => x.played === x.turn + 1)).toBe(true);
    expect(l.some((x) => /^Mountain/.test(x.card) && x.played !== undefined)).toBe(true);
    expect(l.some((x) => /^Bear/.test(x.card) && x.played !== undefined)).toBe(true);
    expect(l.some((x) => x.gone !== undefined)).toBe(true);
  });
  test("Glimpse the Impossible: this turn alone", () => {
    const l = lentOf(run(named([...times(12, () => real("Glimpse the Impossible")), ...times(18, mountain), ...times(20, blank(2))])).ev);
    expect(l.length).toBeGreaterThan(80);
    for (const x of l) { expect(x.span).toBe(0); expect(x.played ?? x.gone).toBe(x.turn); }
    expect(l.some((x) => x.played !== undefined) && l.some((x) => x.gone !== undefined)).toBe(true);
  });
  test("Rassilon: as long as it stays there", () => {
    const l = lentOf(run(named([...times(10, () => real("Rassilon, the War President", { manaCost: "{2}" , manaValue: 2 })), ...times(14, mountain), ...times(20, blank(5))]), { turns: 9, trials: 24 }).ev);
    expect(l.length).toBeGreaterThan(50);
    for (const x of l) expect([x.span, x.gone]).toEqual([-1, undefined]);
    expect(l.some((x) => x.played !== undefined && x.played > x.turn + 1)).toBe(true);
  });
  test("Prosper: exiled at our end step, until the end of our next turn", () => {
    const l = lentOf(run(named([...times(10, () => real("Prosper, Tome-Bound", { manaCost: "{2}", manaValue: 2 })), ...times(16, mountain), ...times(20, blank(3))])).ev).filter((x) => x.turn < 7);
    expect(l.length).toBeGreaterThan(80);
    for (const x of l) { expect(x.span).toBe(1); expect(x.played ?? x.gone).toBe(x.turn + 1); }
  });
  test("Commune with Lava: X is the mana left, and as many cards, never more than the library holds", () => {
    const { ev } = run(named([...times(12, () => real("Commune with Lava")), ...times(24, mountain), ...times(4, blank(3))]), { turns: 9 });
    const n = new Map<string, number>();
    for (const e of ev) if (e.kind === "lend") { const k = `${e.trial}.${e.turn}`; n.set(k, (n.get(k) ?? 0) + 1); }
    expect(Math.max(...n.values())).toBeGreaterThanOrEqual(5);
    expect(lentOf(ev).some((x) => x.played === x.turn + 1)).toBe(true);
  });
  test("\"cast\" allows no land: Apex of Power", () => {
    const { ev, r } = run(named([...times(10, () => real("Apex of Power", { manaCost: "{R}", manaValue: 1 })), ...times(20, mountain), ...times(20, blank(1))]), { turns: 6 });
    const l = lentOf(ev);
    expect(l.length).toBeGreaterThan(60);
    expect(l.some((x) => /^Mountain/.test(x.card))).toBe(false);
    expect(ev.some((e) => e.kind === "spoil" && /^Mountain/.test(e.card))).toBe(true);
    // A card it may not play is none we have seen.
    const seen = new Map<number, number>();
    for (const e of ev) if (e.kind === "lend") seen.set(e.trial, (seen.get(e.trial) ?? 0) + 1);
    const empty = new Set(ev.filter((e) => e.lib === 0).map((e) => e.trial));
    expect(empty.size).toBeLessThan(40);
    r.cardsAvailableGames![5]!.forEach((n, t) => { if (!empty.has(t)) expect(n).toBe(7 + 6 + (seen.get(t) ?? 0)); });
  });
});

describe("a card in exile is no card of the hand", () => {
  const LOOT = (): DeckCard => real("Faithless Looting");
  test("no discard takes it, and the hand is cut to seven without it", () => {
    const { ev } = run(named([...times(8, () => real("Inspired Tinkering", { manaCost: "{R}", manaValue: 1 })), ...times(6, LOOT), ...times(10, mountain), ...times(26, blank(7))]), { trials: 8 });
    const waits = new Map<number, Set<string>>();
    let thrown = 0;
    for (const e of ev) {
      const w = waits.get(e.trial) ?? new Set<string>(); waits.set(e.trial, w);
      if (e.kind === "lend") w.add(e.card); else if (e.kind === "spoil" || (e.kind === "emit" && (e.event === EV_CAST || e.event === EV_LAND_PLAY))) w.delete(e.card);
      if (e.kind === "emit" && e.event === EV_DISCARD) { thrown++; expect(w.has(e.card), e.card).toBe(false); }
    }
    expect(thrown).toBeGreaterThan(8);
  });
  test("an ability that discards gives up a card of the hand, with a land of exile beside two of the hand", () => {
    const deck = named([...times(10, () => real("Faldorn, Dread Wolf Herald", { manaCost: "{1}", manaValue: 1 })), ...times(28, mountain), ...times(12, blank(9))]), waits = new Set<string>();
    let thrown = 0;
    // Glimpse the Impossible is cast before the land drop, and Faldorn is used with the land play open.
    const more = named([...deck.slice(0, 34), ...times(8, () => real("Glimpse the Impossible", { manaCost: "{R}", manaValue: 1 })), ...times(8, blank(9))]);
    for (const e of [...run(deck, { trials: 20 }).ev, ...run(more, { trials: 20 }).ev.map((x) => ({ ...x, trial: x.trial + 1000 }))]) {
      const k = `${e.trial} ${e.card}`;
      if (e.kind === "lend") waits.add(k); else if (e.kind === "spoil" || (e.kind === "emit" && (e.event === EV_CAST || e.event === EV_LAND_PLAY))) waits.delete(k);
      if (e.kind === "emit" && e.event === EV_DISCARD) { thrown++; expect(waits.has(k), k).toBe(false); }
    }
    expect(thrown).toBeGreaterThan(15);
  });
  test("what an ability gives up is asked of the whole turn while a spell waits in exile that could play a land more", () => {
    // `memoCheck` compares the answer with the turn's plan, and throws where they part.
    const explore = (JSON.parse(readFileSync(new URL("./__fixtures__/clause-lands-cards.json", import.meta.url), "utf8")) as Record<string, DeckCard>)["Explore"]!;
    const deck = named([...times(8, () => real("Faldorn, Dread Wolf Herald", { manaCost: "{1}", manaValue: 1 })), ...times(8, () => real("Outpost Siege", { manaCost: "{1}", manaValue: 1 })), ...times(26, mountain), ...times(8, () => { const c = structuredClone(explore); c.card.manaCost = "{2}"; return c; })]);
    expect(lentOf(run(deck, { trials: 25 }).ev).filter((x) => x.card.startsWith("Explore") && x.played !== undefined).length).toBeGreaterThan(8);
  });
  test("no card of exile is cycled", () => {
    const cave = (JSON.parse(readFileSync(new URL("./__fixtures__/cycling-cards.json", import.meta.url), "utf8")) as Record<string, DeckCard>)["Forgotten Cave"]!, waits = new Set<string>();
    let cycled = 0;
    for (const e of run(named([...times(12, () => real("Glimpse the Impossible", { manaCost: "{R}", manaValue: 1 })), ...times(34, () => structuredClone(cave)), ...times(4, blank(3))]), { turns: 8, trials: 36 }).ev) {
      const k = `${e.trial} ${e.card}`;
      if (e.kind === "lend") waits.add(k); else if (e.kind === "spoil" || (e.kind === "emit" && e.event === EV_LAND_PLAY)) waits.delete(k);
      if (e.kind === "emit" && e.event === EV_DISCARD && e.card.startsWith("Forgotten")) { cycled++; expect(waits.has(k), k).toBe(false); }
    }
    expect(cycled).toBeGreaterThan(8);
  });
  test("a card seen: each one we may play counts once, drawn or not", () => {
    const { ev, r } = run(named([...times(10, () => real("Light Up the Stage")), ...times(20, mountain), ...times(20, blank(3))]));
    const n = new Map<number, number>();
    for (const e of ev) if (e.kind === "lend") n.set(e.trial, (n.get(e.trial) ?? 0) + 1);
    r.cardsAvailableGames![6]!.forEach((seen, t) => { expect(seen).toBe(7 + 7 + (n.get(t) ?? 0)); });
    expect(n.size).toBeGreaterThan(20);
  });
  test("an answer we hold is kept while the opponents' turns are still to come, and is gone as the last turn begins", () => {
    const answer = blank(2, "{1}{R}", "Bolt"), deck = named([...times(10, () => real("Light Up the Stage")), ...times(8, () => real("Glimpse the Impossible", { manaCost: "{R}", manaValue: 1 })), ...times(14, mountain), ...times(18, () => { const c = answer(); return { card: { ...c.card, typeLine: "Instant" }, tags: { abilities: [], units: [], keywords: [] } } as unknown as DeckCard; })]);
    const { ev } = run(deck, { holdUp: "held", answers: new Set(deck.filter((c) => c.card.name.startsWith("Bolt")).map((c) => c.card.name)) });
    const l = lentOf(ev).filter((x) => x.card.startsWith("Bolt"));
    expect(l.length).toBeGreaterThan(20);
    for (const x of l) { expect(x.span).toBe(1); expect(x.played).toBeUndefined(); }
    expect(l.filter((x) => x.gone !== undefined).every((x) => x.gone === x.turn + 1)).toBe(true);
    // No mana of its last turn is kept for it: it is gone before the first spell.
    const gone = ev.map((e, i) => ({ e, i })).filter(({ e }) => e.kind === "spoil" && e.card.startsWith("Bolt") && l.some((x) => x.trial === e.trial && x.card === e.card && x.turn < e.turn));
    expect(gone.length).toBeGreaterThan(5);
    for (const { e, i } of gone) expect(ev.slice(0, i).some((y) => y.trial === e.trial && y.turn === e.turn && y.kind === "emit" && (y.event === EV_CAST || y.event === EV_LAND_PLAY)), `${e.trial} T${e.turn}`).toBe(false);
  });
});

describe("what a good player does with them", () => {
  test("a spell that exiles for this turn alone waits until three mana, or a land play, are left for the cards", () => {
    const deck = named([...times(16, () => real("Glimpse the Impossible", { manaCost: "{R}{R}", manaValue: 2 })), ...times(20, mountain), ...times(14, blank(2))]), at: number[] = [], open: number[] = [];
    const lands = new Map<number, number>(), dropped = new Map<number, number>();
    for (const e of run(deck, { trials: 80 }).ev) {
      if (e.kind !== "emit") continue;
      if (e.event === EV_LAND_PLAY) { lands.set(e.trial, (lands.get(e.trial) ?? 0) + 1); dropped.set(e.trial, e.turn); }
      if (e.event === EV_CAST && e.card.startsWith("Glimpse")) (dropped.get(e.trial) === e.turn ? at : open).push(lands.get(e.trial) ?? 0);
    }
    expect([at.length > 30, open.length > 5]).toEqual([true, true]);
    expect([Math.min(...at), Math.min(...open)]).toEqual([5, 3]);
  });
  test("an ability that discards is used before the land drop too, for a land where the hand has two or a spell too dear: a land it exiles is the one played", () => {
    const fal = (): DeckCard => real("Faldorn, Dread Wolf Herald", { manaCost: "{1}", manaValue: 1 });
    const { ev } = run(named([...times(10, fal), ...times(30, mountain), ...times(10, blank(9))]), { trials: 24, turns: 8 });
    const turns = new Map<string, Trace[]>(), waits = new Set<string>();
    for (const e of ev) { const k = `${e.trial}.${e.turn}`; turns.set(k, [...(turns.get(k) ?? []), e]); }
    let first = 0, land = 0, dear = 0;
    for (const g of turns.values()) {
      waits.clear();
      const drop = g.findIndex((e) => e.kind === "emit" && e.event === EV_LAND_PLAY), before = g.slice(0, Math.max(0, drop)), got = before.filter((e) => e.kind === "lend" && e.card.startsWith("Mountain"));
      for (const e of before) if (e.kind === "emit" && e.event === EV_DISCARD) { if (e.card.startsWith("Mountain")) land++; else { expect(e.card).toMatch(/^Bear 9/); dear++; } }
      if (got.length === 0) continue;
      first++;
      expect(got.map((e) => e.card)).toContain(g[drop]!.card);
    }
    expect([first > 20, land > 25, dear > 15]).toEqual([true, true, true]);
  });
  test("before the land drop no spell is given up that the land would pay for, nor the last land, nor a held answer", () => {
    const fal = (): DeckCard => real("Faldorn, Dread Wolf Herald", { manaCost: "{1}", manaValue: 1 });
    const deck = named([...times(10, fal), ...times(20, mountain), ...[4, 5, 6, 7, 9].flatMap((n) => times(3, blank(n))), ...times(5, () => ({ card: { ...blank(8)().card, name: "Answer", typeLine: "Instant" }, tags: { abilities: [], units: [], keywords: [] } }) as unknown as DeckCard)]);
    let early = 0;
    for (const e of earlyOf(run(deck, { trials: 24, turns: 9, holdUp: "held", answers: new Set(deck.filter((c) => c.card.name.startsWith("Answer")).map((c) => c.card.name)) }).ev)) {
      early++;
      const mv = Number(/^Bear (\d)/.exec(e.card)?.[1] ?? 99);
      expect(e.card, e.card).not.toMatch(/^Answer/);
      expect(mv, `T${e.turn} ${e.card} with ${e.lands} lands out, the land of the turn among them`).toBeGreaterThan(e.lands);
    }
    expect(early).toBeGreaterThan(5);
  });
  test("a Treasure pays for the spell or for the cards, and none is spent to make the count of what is left", () => {
    const dog = (JSON.parse(readFileSync(new URL("./__fixtures__/token-cards.json", import.meta.url), "utf8")) as Record<string, DeckCard>)["Prosperous Innkeeper"]!;
    // `tokenCheck` throws where one Treasure fewer pays as well.
    tokenCheck.on = true; tokenCheck.checked = 0;
    try {
      const l = lentOf(run(named([...times(12, () => real("Glimpse the Impossible", { manaCost: "{R}", manaValue: 1 })), ...times(20, mountain), ...times(10, () => { const c = structuredClone(dog); c.card.manaCost = "{1}"; return c; }), ...times(8, blank(3))]), { trials: 30, turns: 8 }).ev);
      expect(l.length).toBeGreaterThan(30); expect(tokenCheck.checked).toBeGreaterThan(5);
    } finally { tokenCheck.on = false; }
  });
  test("it is cast before the land drop where the mana without the land is enough, and the land of exile is the one played", () => {
    const { ev } = run(named([...times(14, () => real("Glimpse the Impossible", { manaCost: "{R}", manaValue: 1 })), ...times(26, mountain), ...times(10, blank(9))]), { trials: 80 });
    let first = 0, fromExile = 0;
    const games = new Map<string, Trace[]>();
    for (const e of ev) { const k = `${e.trial}.${e.turn}`; games.set(k, [...(games.get(k) ?? []), e]); }
    for (const g of games.values()) {
      const cast = g.findIndex((e) => e.kind === "emit" && e.event === EV_CAST && e.card.startsWith("Glimpse")), drop = g.findIndex((e) => e.kind === "emit" && e.event === EV_LAND_PLAY);
      if (cast < 0 || drop < cast) continue;
      const lent = g.slice(0, drop).filter((e) => e.kind === "lend" && e.card.startsWith("Mountain")).map((e) => e.card);
      first++;
      if (lent.length > 0) { expect(lent).toContain(g[drop]!.card); fromExile++; }
    }
    expect(first).toBeGreaterThan(40); expect(fromExile).toBeGreaterThan(20);
  });
  test("a land of the hand that gives a colour we need and do not have goes first", () => {
    // Exile gives a Mountain and the hand a Swamp, and every spell but the exile asks for {B}.
    const { ev } = run(named([...times(12, () => real("Outpost Siege", { manaCost: "{R}", manaValue: 1 })), ...times(14, mountain), ...times(8, swamp), ...times(16, blank(2, "{B}{B}", "Rat"))]), { trials: 80 });
    const out = new Map<number, Set<string>>();
    let swampFirst = 0, exileFirst = 0;
    const waits = new Map<number, Set<string>>();
    for (const e of ev) {
      const w = waits.get(e.trial) ?? new Set<string>(); waits.set(e.trial, w);
      if (e.kind === "lend") w.add(e.card); if (e.kind === "spoil") w.delete(e.card);
      if (e.kind !== "emit" || e.event !== EV_LAND_PLAY) continue;
      const have = out.get(e.trial) ?? new Set<string>(); out.set(e.trial, have);
      const mine = [...w].some((c) => c.startsWith("Mountain"));
      if (mine && !have.has("Swamp") && e.card.startsWith("Swamp") && !w.has(e.card)) swampFirst++;
      if (w.has(e.card)) exileFirst++;
      have.add(e.card.split(" ")[0]!); w.delete(e.card);
    }
    expect(swampFirst).toBeGreaterThan(0); expect(exileFirst).toBeGreaterThan(20);
  });
  test("of two spells that cost the same, the one of exile that is gone tomorrow is cast first", () => {
    const { ev } = run(named([...times(12, () => real("Outpost Siege", { manaCost: "{R}", manaValue: 1 })), ...times(18, mountain), ...times(20, blank(3))]), { trials: 40 });
    let same = 0, lost = 0;
    const turns = new Map<string, Trace[]>();
    for (const e of ev) { const k = `${e.trial}.${e.turn}`; turns.set(k, [...(turns.get(k) ?? []), e]); }
    for (const g of turns.values()) {
      const lent = new Set(g.filter((e) => e.kind === "lend" && e.card.startsWith("Bear")).map((e) => e.card)), cast = g.filter((e) => e.kind === "emit" && e.event === EV_CAST && e.card.startsWith("Bear")).map((e) => e.card);
      if (lent.size === 0 || cast.length === 0) continue;
      same++;
      // None of them is lost on a turn that casts one of the hand.
      if (cast.some((c) => !lent.has(c)) && [...lent].some((c) => !cast.includes(c))) lost++;
    }
    expect(lost).toBe(0);
    expect(same).toBeGreaterThan(20);
  });
  test("a permanent that exiles a card each turn goes on giving: of two cards shown it is taken before a dearer creature", () => {
    const oracle = (JSON.parse(readFileSync(new URL("./__fixtures__/library-take-cards.json", import.meta.url), "utf8")) as Record<string, DeckCard>)["Sea Gate Oracle"]!;
    const { ev } = run(named([...times(12, () => { const c = structuredClone(oracle); c.card.manaCost = "{1}"; return c; }), ...times(12, () => real("Count on Luck", { manaCost: "{2}", manaValue: 2 })), ...times(18, mountain), ...times(8, blank(3))]), { trials: 40 });
    let both = 0;
    for (const [i, e] of ev.entries()) {
      if (e.kind !== "look" || e.event !== 2 || !/Count on Luck/.test(e.card) || !/Bear 3/.test(e.card)) continue;
      both++;
      expect(ev[i + 1]!.card, e.card).toMatch(/^hand: Count on Luck/);
    }
    expect(both).toBeGreaterThan(3);
  });
  test("Expressive Iteration: the card exiled is one the turn can play where there is one", () => {
    const { ev } = run(named([...times(14, () => real("Expressive Iteration", { manaCost: "{R}", manaValue: 1 })), ...times(18, mountain), ...times(18, blank(2))]));
    const looks = ev.filter((e) => e.kind === "look" && e.event < 0 && e.card.split(" | ").length === 2);
    expect(looks.length).toBeGreaterThan(60);
    for (const e of looks) expect(e.card.split(" | ").map((x) => x.split(":")[0])).toEqual(["exile", "hand"]);
    const l = lentOf(ev);
    expect(l.filter((x) => x.played !== undefined).length).toBeGreaterThan(l.length * 0.75);
  });
});

describe("Jeska's Will", () => {
  const boss = blank(2, "{2}", "Boss"), deck = (): DeckCard[] => named([...times(14, () => real("Jeska's Will")), ...times(22, mountain), ...times(14, blank(3))]);
  const uses = (commanders: DeckCard[]): { casts: number; lent: number; ev: Trace[] } => {
    const { ev } = run(deck(), { alsoPrice: commanders, trials: 8 });
    return { casts: ev.filter((e) => e.kind === "emit" && e.event === EV_CAST && e.card.startsWith("Jeska")).length, lent: ev.filter((e) => e.kind === "lend").length, ev };
  };
  test("with a commander of ours, the mana and the cards; with none, the mana alone", () => {
    const both = uses([boss()]), mana = uses([]);
    expect(mana.lent).toBe(0);
    // The mana alone is made to cast something with.
    mana.ev.forEach((e, i) => { if (e.kind === "emit" && e.event === EV_CAST && e.card.startsWith("Jeska")) expect(mana.ev.slice(i + 1).some((y) => y.trial === e.trial && y.turn === e.turn && y.kind === "emit" && y.event === EV_CAST && !y.card.startsWith("Jeska")), `${e.trial} T${e.turn}`).toBe(true); });
    expect(both.casts).toBeGreaterThan(10);
    expect(both.lent).toBeGreaterThan(20);
    // Never before the commander is out.
    const out = new Set<number>();
    for (const e of both.ev) { if (e.kind === "emit" && e.event === EV_CAST && e.card === "Boss") out.add(e.trial); if (e.kind === "lend") expect(out.has(e.trial)).toBe(true); }
  });
  test("its mana pays for the cards it exiled", () => {
    const l = lentOf(uses([boss()]).ev).filter((x) => x.card.startsWith("Bear"));
    expect(l.filter((x) => x.played !== undefined).length).toBeGreaterThan(l.length / 2);
  });
});
