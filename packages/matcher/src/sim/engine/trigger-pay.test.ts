/** TRIGGERS THAT ASK FOR A PAYMENT AS THEY RESOLVE (#1993, T2): "you may pay {1}. If you do, ..." and "you may discard a card. If you do, ...". Real rows from Mongo at DERIVE 640 (`__fixtures__/trigger-pay-cards.json`), some with their cost changed so the games reach them. Every game runs with the engine's checks on. */
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, test, vi } from "vitest";
import type { DeckCard } from "../../types.js";
import { manaTags } from "../../mana-test-support.js";
import { planCard } from "./clause-plan.js";
import { EV_CAST, EV_DISCARD, EV_DRAW, EV_ENTERS, EV_LAND_PLAY, EV_SACRIFICE } from "./events.js";
import { NOTHING_DIES } from "./half-card.js";
import { boardCheck, extraCheck, simulateLegacy, zoneCheck, type HoldTurn, type LegacyOptions } from "./legacy.js";
import { growsItself, raisesOthers, trustedCard } from "./more-triggers.js";
import { FX_CLAUSE, FX_CLAUSE_PAID, newStack, priority, queueTrigger } from "./stack.js";

vi.setConfig({ testTimeout: 30_000 });
const fx = JSON.parse(readFileSync(new URL("./__fixtures__/trigger-pay-cards.json", import.meta.url), "utf8")) as Record<string, unknown>;
const real = (n: string, over: Record<string, unknown> = {}): DeckCard => { const d = structuredClone(fx[n]) as DeckCard; d.card = { ...d.card, ...over } as never; return d; };
const cheap = (n: string, over: Record<string, unknown> = {}): DeckCard => real(n, { manaCost: "{1}", manaValue: 1, ...over });
const times = (n: number, f: (i: number) => DeckCard): DeckCard[] => Array.from({ length: n }, (_, i) => f(i));
const land = (name: string, color: string): DeckCard => ({ card: { name, typeLine: `Basic Land — ${name}`, oracleText: `({T}: Add {${color}}.)`, keywords: [], colors: [], colorIdentity: [color], producedMana: [color], manaValue: 0, manaCost: "", layout: "normal" }, tags: null }) as unknown as DeckCard;
const forest = (): DeckCard => land("Forest", "G"), island = (): DeckCard => land("Island", "U");
const vanilla = (name: string, typeLine: string, mv: number, power: string | null = null): DeckCard => ({ card: { name, typeLine, oracleText: "", keywords: [], colors: [], colorIdentity: [], manaValue: mv, manaCost: `{${mv}}`, power, toughness: power, layout: "normal" }, tags: manaTags([]) }) as unknown as DeckCard;
const small = (mv = 1): DeckCard => vanilla("Small", "Creature — Bear", mv, "2"), big = (mv = 3): DeckCard => vanilla("Big", "Creature — Bear", mv, "3");

type Trace = Parameters<NonNullable<LegacyOptions["clauseTrace"]>>[0];
const play = (deck: DeckCard[], extra: Partial<LegacyOptions> = {}): { ev: Trace[]; phases: HoldTurn[]; res: ReturnType<typeof simulateLegacy> } => {
  const ev: Trace[] = [], phases: HoldTurn[] = [];
  const res = simulateLegacy(deck, { answers: new Set<string>(), protection: new Set<string>(), trials: 60, turns: 8, seed: 5, holdUp: 0, mulligan: false, memoCheck: true, reportUnhandled: true, clauseTrace: (e) => ev.push(e), holdTrace: (h) => phases.push(h), ...extra } as LegacyOptions);
  return { ev, phases, res };
};
const plan = (dc: DeckCard, on = true) => planCard(on ? trustedCard(dc) : dc, false, undefined, NOTHING_DIES);
const pays = (ev: Trace[], id: string): Trace[] => ev.filter((e) => e.kind === "pay" && e.clause === id);
const made = (ev: Trace[], id: string): number => pays(ev, id).filter((e) => e.event === 1).length;
const why = (ev: Trace[], id: string): Set<string> => new Set(pays(ev, id).filter((e) => e.event === 0).map((e) => e.card));
const stepsRun = (ev: Trace[], id: string): number => ev.filter((e) => e.kind === "step" && e.clause === id).length;
const turnOf = (x: { trial: number; turn: number }): string => `${x.trial}|${x.turn}`;
/** The mana every turn paid, by its own steps, and what its casts and its triggers cost: they must be the same. `asks`: the mana one payment of a clause takes. */
const manaBalances = (r: ReturnType<typeof play>, deck: readonly DeckCard[], asks: Record<string, number>): number => {
  const mv = new Map(deck.map((d) => [d.card.name, d.card.manaValue ?? 0])), want = new Map<string, number>();
  let turns = 0;
  for (const e of r.ev) {
    const n = e.kind === "emit" && e.event === EV_CAST ? mv.get(e.card)! : e.kind === "pay" && e.event === 1 ? asks[e.clause!] ?? 0 : 0;
    if (n > 0) want.set(turnOf(e), (want.get(turnOf(e)) ?? 0) + n);
  }
  for (const h of r.phases) {
    const paid = h.steps.reduce((n, s) => n + s.pips.length, 0);
    expect(paid, turnOf(h)).toBe(want.get(turnOf(h)) ?? 0);
    expect(paid, turnOf(h)).toBeLessThanOrEqual(h.landsOnBoard);
    if (paid > 0) turns++;
  }
  return turns;
};
/** What the plan still had to cast as a payment was made is cast in the rest of that turn: as much mana value of it (a card drawn may take a planned one's place, for more), or, with `same`, each of the spells. */
const planKept = (ev: Trace[], deck: readonly DeckCard[], same = false): number => {
  const mv = new Map(deck.map((d) => [d.card.name, d.card.manaValue ?? 0])), total = (xs: readonly string[]): number => xs.reduce((k, x) => k + mv.get(x)!, 0);
  let n = 0;
  ev.forEach((e, k) => {
    if (e.kind !== "pay" || e.event !== 1 || e.card === "") return;
    const plan = e.card.split(" | "), left = plan.slice(), after: string[] = [];
    for (let j = k + 1; j < ev.length && turnOf(ev[j]!) === turnOf(e); j++) { const x = ev[j]!; if (x.kind === "emit" && x.event === EV_CAST) { after.push(x.card); const at = left.indexOf(x.card); if (at >= 0) left.splice(at, 1); } }
    if (same) expect(left, `${turnOf(e)} ${e.clause}`).toEqual([]);
    expect(total(after), `${turnOf(e)} ${e.clause}: ${e.card}`).toBeGreaterThanOrEqual(total(plan));
    n++;
  });
  return n;
};
const MENTOR = "Mentor of the Meek#1", SUNDIAL = "Seer's Sundial#1", BESTIARY = "Lifecrafter's Bestiary#2", MONUMENT = "Hazoret's Monument#2", REUNION = "Bitter Reunion#1";

beforeAll(() => { extraCheck.on = true; boardCheck.on = true; zoneCheck.on = true; });
afterAll(() => { extraCheck.on = false; boardCheck.on = false; zoneCheck.on = false; });

describe("which clauses run", () => {
  test.each([["Mentor of the Meek", 1, { mana: "{1}" }], ["Seer's Sundial", 1, { mana: "{2}" }], ["Lifecrafter's Bestiary", 2, { mana: "{G}" }], ["Nihil Spellbomb", 2, { mana: "{B}" }], ["Dawn of Hope", 1, { mana: "{2}" }], ["Lunar Mystic", 1, { mana: "{1}" }], ["Hazoret's Monument", 2, { discard: 1 }], ["Quicksmith Genius", 1, { discard: 1 }], ["Bitter Reunion", 1, { discard: 1 }]])("%s asks for its payment, and its stored row alone is refused by its own reason", (name, clause, pay) => {
    const def = plan(real(name)).run.find((d) => d.clause === clause)!;
    expect(def.pay).toEqual(pay);
    expect(def.steps.map((s) => [s.op, s.may])).toEqual([["draw", undefined]]);
    const stored = plan(real(name), false);
    expect(stored.run.some((d) => d.clause === clause)).toBe(false);
    expect(stored.reasons.get(clause)).toMatch(/^(?:link: if-did|skipped, )/);
  });
  test("Lifecrafter's Bestiary: its scry runs beside it", () => {
    expect(plan(real("Lifecrafter's Bestiary")).run.map((d) => [d.clause, d.steps[0]!.op])).toEqual([[1, "scry"], [2, "draw"]]);
  });
  test("Bitter Reunion: two cards for one, and its other ability stays in the list of what is not used", () => {
    const p = plan(real("Bitter Reunion"));
    expect(p.run.map((d) => [d.clause, d.steps])).toEqual([[1, [{ op: "draw", amount: { fixed: 2 } }]]]);
    expect(p.reasons.get(2)).toBe("op: grant-ability");
  });
  test.each([["Banon, the Returners' Leader", 2, "two parts"], ["Elenda and Azor", 2, "{X}"], ["Crossway Troublemakers", 2, "life"], ["Aetherstorm Roc", 3, "energy"], ["Well of Lost Dreams", 1, "{X}"], ["Mind's Eye", 1, "an opponent's draw"], ["Ashling, Rekindled // Ashling, Rimebound", 1, "a header that is not read"], ["Ashling, Rekindled // Ashling, Rimebound", 2, "transform"]])("%s #%i stays refused: %s", (name, clause) => {
    expect(plan(real(name)).run.some((d) => d.clause === clause)).toBe(false);
  });
  const reworded = (from: string, to: string): DeckCard => { const d = real("Seer's Sundial"); expect(d.card.oracleText).toContain(from); d.card = { ...d.card, oracleText: d.card.oracleText!.replace(from, to) } as never; return d; };
  test.each([["you may pay {2}", "you may pay {X}"], ["you may pay {2}", "you may pay {0}"], ["you may pay {2}", "you may pay 2 life"], ["you may pay {2}", "you may pay {E}{E}"], ["you may pay {2}", "you may pay {2} and sacrifice a land"], ["you may pay {2}", "that player may pay {2}"], ["you may pay {2}", "you may pay {2} rather than untap it"], ["If you do", "When you do"], ["draw a card.", "draw a card. Do this only once each turn."], ["draw a card.", "you may draw a card."], ["draw a card.", "draw a card if you control a Forest."], ["draw a card.", "draw a card unless an opponent pays {1}."]])("%s read as %s is no payment the engine knows", (from, to) => {
    expect(plan(reworded(from, to)).run).toEqual([]);
  });
  test("a discard that says more than \"a card\" is refused", () => {
    const d = real("Hazoret's Monument");
    (d.tags!.units as unknown as { steps: Record<string, unknown>[] }[])[1]!.steps[0]!.random = true;
    // (Its first line makes red creatures cheaper, and runs.)
    expect(plan(d).run.filter((x) => x.kind !== "static")).toEqual([]);
  });
});

describe("mana", () => {
  test("Mentor of the Meek: a card for {1}, which is gone, and nothing without it", () => {
    const deck = [...times(10, () => cheap("Mentor of the Meek")), ...times(18, () => small()), ...times(22, forest)], r = play(deck);
    expect(made(r.ev, MENTOR)).toBeGreaterThan(40);
    expect(why(r.ev, MENTOR)).toContain("no mana for it");
    expect(stepsRun(r.ev, MENTOR)).toBe(made(r.ev, MENTOR));
    expect(manaBalances(r, deck, { [MENTOR]: 1 })).toBeGreaterThan(200);
  });
  test("a payment never stops a planned spell", () => {
    const deck = [...times(8, () => cheap("Mentor of the Meek")), ...times(10, () => small()), ...times(12, () => big(4)), ...times(22, forest)], r = play(deck);
    expect(why(r.ev, MENTOR)).toContain("a planned spell needs the mana");
    expect(planKept(r.ev, deck, true)).toBeGreaterThan(5);
    manaBalances(r, deck, { [MENTOR]: 1 });
  });
  test("Mentor of the Meek: another creature that is small on the battlefield", () => {
    const { ev } = play([...times(8, () => cheap("Mentor of the Meek")), ...times(6, () => small()), ...times(6, () => big(1)), ...times(6, () => cheap("Walking Ballista")), ...times(24, forest)]);
    expect(ev.some((e) => e.kind === "emit" && e.event === EV_ENTERS && e.card === "Walking Ballista")).toBe(true);
    expect(new Set(ev.filter((e) => e.kind === "fire" && e.clause === MENTOR).map((e) => e.card))).toEqual(new Set(["Small", "Mentor of the Meek"]));
  });
  test("Mentor of the Meek: silent while something of ours makes creatures bigger", () => {
    const { ev } = play([...times(8, () => cheap("Mentor of the Meek")), ...times(10, () => small()), ...times(8, () => cheap("Glorious Anthem")), ...times(24, forest)]);
    let out = false, at = -1, silent = 0, heard = 0;
    for (const e of ev) {
      if (e.trial !== at) { at = e.trial; out = false; }
      if (e.kind === "emit" && e.event === EV_ENTERS && e.card === "Glorious Anthem") out = true;
      if (e.kind === "emit" && e.event === EV_ENTERS && e.card === "Small" && out) silent++;
      if (e.kind === "fire" && e.clause === MENTOR) { heard++; expect(out, `trial ${e.trial} turn ${e.turn}`).toBe(false); }
    }
    expect([silent > 20, heard > 20]).toEqual([true, true]);
  });
  test("what may be bigger than it prints, and what makes others so", () => {
    const says = (oracleText: string, keywords: string[] = []): DeckCard["card"] => ({ ...small().card, oracleText, keywords }) as never;
    for (const x of [says("This creature enters with two +1/+1 counters on it."), says("Riot (This creature enters with your choice of a +1/+1 counter or haste.)"), says("This creature gets +1/+1 for each artifact you control."), says("Modular 1", ["Modular"])]) expect(growsItself(x), x.oracleText!).toBe(true);
    for (const x of [says("Whenever another creature you control enters, put a +1/+1 counter on this creature."), says("{1}: This creature gets +1/+1 until end of turn."), says("Flying")]) expect(growsItself(x), x.oracleText!).toBe(false);
    for (const x of [says("Creatures you control get +1/+1."), says("Other Elves you control get +1/+1."), says("Each other creature you control gets +2/+2."), says("Each other creature you control enters with an additional +1/+1 counter on it.")]) expect(raisesOthers(x), x.oracleText!).toBe(true);
    for (const x of [says("Enchanted creature gets +2/+2."), says("Creatures you control get +1/+1 until end of turn."), says("This creature gets +1/+1 for each artifact you control.")]) expect(raisesOthers(x), x.oracleText!).toBe(false);
  });
  test("Seer's Sundial: {2} for each land, a fetched one too", () => {
    const deck = [...times(8, () => cheap("Seer's Sundial")), ...times(10, () => big(5)), ...times(12, () => real("Evolving Wilds")), ...times(20, forest)], r = play(deck);
    expect(made(r.ev, SUNDIAL)).toBeGreaterThan(40);
    manaBalances(r, deck, { [SUNDIAL]: 2 });
    planKept(r.ev, deck);
    // The payment follows the entry of the land it is for, a searched one too: after a fetchland's own trigger, another.
    let fetched = 0;
    r.ev.forEach((e, k) => { if (e.kind === "pay" && e.event === 1 && e.clause === SUNDIAL && r.ev.slice(0, k).some((x) => turnOf(x) === turnOf(e) && x.kind === "emit" && x.event === EV_ENTERS && x.card === "Evolving Wilds") && r.ev.slice(Math.max(0, k - 12), k).some((x) => x.kind === "fire" && x.clause === SUNDIAL && x.card === "Forest" && turnOf(x) === turnOf(e))) fetched++; });
    expect(fetched).toBeGreaterThan(5);
    // A fetchland's own trigger resolves before the land it finds is there: what the turn can cast is not known.
    expect(why(r.ev, SUNDIAL)).toContain("the turn's mana is not known yet");
  });
  test("the land drop's payment is the turn's: what it took pays nothing more", () => {
    const deck = [...times(12, () => cheap("Seer's Sundial")), ...times(14, () => big(2)), ...times(24, forest)], r = play(deck, { doNothing: "perGame", landsInHand: "perGame" });
    expect(made(r.ev, SUNDIAL)).toBeGreaterThan(20);
    manaBalances(r, deck, { [SUNDIAL]: 2 });
    planKept(r.ev, deck);
    // The turn's count of castable cards is taken after the land drop: with both lands tapped for it, the two-drop it drew is not one of them.
    const late = [...times(14, () => cheap("Seer's Sundial")), ...times(8, () => big(2)), ...times(10, () => vanilla("Huge", "Creature — Bear", 9, "9")), ...times(4, () => vanilla("Hold", "Instant", 9)), ...times(20, forest)];
    for (const arm of [{ holdUp: 0 }, { holdUp: "held", answers: new Set(["Hold"]) }] as const) {
      const l = play(late, { trials: 400, turns: 4, landsInHand: "perGame", ...arm });
      const lateTurns = perTurn(l.ev);
      let drewOne = 0;
      for (const h of l.phases) {
        const now = lateTurns.get(turnOf(h)) ?? [], at = now.findIndex((e) => e.kind === "pay" && e.event === 1);
        if (h.landsOnBoard !== 2 || at < 0 || now.slice(0, at).some((e) => e.kind === "emit" && e.event === EV_CAST)) continue;
        expect(l.res.landsInHandGames!.castable[h.turn - 1]![h.trial], turnOf(h)).toBe(0);
        if (now.slice(at).some((e) => e.kind === "emit" && e.event === EV_DRAW && e.card === "Big")) drewOne++;
      }
      expect(drewOne, String(arm.holdUp)).toBeGreaterThan(0);
    }
  });
  test("Lifecrafter's Bestiary: {G}, and no other mana", () => {
    const deck = (l: () => DeckCard): DeckCard[] => [...times(8, () => cheap("Lifecrafter's Bestiary")), ...times(18, () => small()), ...times(24, l)];
    const blue = play(deck(island)), green = play(deck(forest));
    expect([made(blue.ev, BESTIARY), [...why(blue.ev, BESTIARY)]]).toEqual([0, ["no mana for it"]]);
    expect(blue.phases.some((h) => h.landsOnBoard > h.steps.reduce((n, s) => n + s.pips.length, 0) + 1)).toBe(true);
    expect(made(green.ev, BESTIARY)).toBeGreaterThan(40);
    manaBalances(green, deck(forest), { [BESTIARY]: 1 });
    // One Forest among Islands: the green mana is asked for by colour.
    const mixed = [...times(8, () => cheap("Lifecrafter's Bestiary")), ...times(18, () => small()), ...times(6, forest), ...times(18, island)], m = play(mixed);
    const forests = (h: HoldTurn): number => m.ev.filter((e) => e.kind === "emit" && e.event === EV_ENTERS && e.card === "Forest" && e.trial === h.trial && e.turn <= h.turn).length;
    for (const h of m.phases) expect(m.ev.filter((e) => e.kind === "pay" && e.event === 1 && turnOf(e) === turnOf(h)).length).toBeLessThanOrEqual(forests(h));
    expect(made(m.ev, BESTIARY)).toBeGreaterThan(10);
  });
  test("two that resolve together: each is paid from what the one before it left", () => {
    const deck = [...times(14, () => cheap("Mentor of the Meek")), ...times(14, () => small()), ...times(22, forest)], r = play(deck);
    manaBalances(r, deck, { [MENTOR]: 1 });
    let both = 0, one = 0;
    for (let k = 1; k < r.ev.length; k++) {
      const a = pays([r.ev[k]!], MENTOR)[0];
      if (a === undefined) continue;
      const before = r.ev.slice(Math.max(0, k - 5), k).filter((x) => x.kind === "pay" && turnOf(x) === turnOf(a)).at(-1);
      if (before?.event === 1) { if (a.event === 1) both++; else one++; }
    }
    expect([both > 5, one > 0]).toEqual([true, true]);
  });
  test("a trigger of the upkeep is not paid for: no ledger is open", () => {
    const d = cheap("Dawn of Hope"), t = d.tags as unknown as { units: { trigger?: unknown }[]; abilities: { trigger?: unknown }[] };
    t.units[0]!.trigger = { events: ["upkeep"], actor: "you" }; t.abilities.forEach((a) => { if (a.trigger !== undefined) a.trigger = { verbs: ["upkeep"], subject: { control: "you", token: null } }; });
    const { ev } = play([...times(10, () => d), ...times(24, forest)]);
    expect([made(ev, "Dawn of Hope#1"), [...why(ev, "Dawn of Hope#1")], stepsRun(ev, "Dawn of Hope#1")]).toEqual([0, ["not in our main phase"], 0]);
  });
});

describe("a card", () => {
  // The bigs are never cast in the turns played and everything else is free, so what the hand can spare is its bigs, and its lands once the turn's land is down.
  describe.each([["Bitter Reunion", REUNION, 14], ["Hazoret's Monument", MONUMENT, 5]] as const)("%s gives up (owner 2026-12-24)", (name, id, copies) => {
    const run = (bigs: number, lands: number): Map<string, number> => {
      const hands = new Map<number, string[]>(), seen = new Map<string, number>(), free = times(12, () => vanilla("Free", "Creature — Bear", 0, "1"));
      const deck = [...times(copies, () => cheap(name, { manaCost: "{0}", manaValue: 0 })), ...free, ...times(bigs, () => vanilla("Eight", "Creature — Bear", 8, "8")), ...times(bigs, () => vanilla("Nine", "Creature — Bear", 9, "9")), ...times(lands, forest)];
      const take = (h: string[], c: string): void => { const i = h.indexOf(c); if (i >= 0) h.splice(i, 1); };
      let out = "";
      play(deck, { trials: 200, turns: 7,
        sightTrace: (e) => { if (e.how === "seven") hands.set(e.trial, [...(hands.get(e.trial) ?? []), e.card]); },
        clauseTrace: (e) => {
          const h = hands.get(e.trial)!, L = h.filter((c) => c === "Forest").length, big = h.includes("Nine") ? "Nine" : h.includes("Eight") ? "Eight" : "none";
          if (e.kind === "emit" && e.event === EV_DRAW) h.push(e.card);
          if (e.kind === "emit" && (e.event === EV_CAST || e.event === EV_LAND_PLAY || e.event === EV_DISCARD)) take(h, e.card);
          if (e.kind === "discard") { out = `${Math.min(L, 2)} lands, dearest ${big}: ${e.card}`; }
          if (e.kind !== "pay" || e.clause !== id) return;
          const at = e.event === 1 ? out : `${Math.min(L, 2)} lands, dearest ${big}: ${e.card}`;
          seen.set(at, (seen.get(at) ?? 0) + 1);
        } });
      return seen;
    };
    const of = (seen: Map<string, number>, hand: string): string[] => [...seen.keys()].filter((k) => k.startsWith(hand) && !k.endsWith("not known yet")).map((k) => k.slice(hand.length + 2));
    test("with two lands or more a land, whatever else it holds", () => { const s = run(8, 24); expect([of(s, "2 lands, dearest Nine"), of(s, "2 lands, dearest Eight")]).toEqual([["Forest"], ["Forest"]]); });
    test("with one land, or none, the dearest card we do not cast", () => { const s = run(10, 14); for (const l of [0, 1]) expect([of(s, `${l} lands, dearest Nine`), of(s, `${l} lands, dearest Eight`)]).toEqual([["Nine"], ["Eight"]]); });
    test("with one land and nothing else to spare, nothing", () => { expect(of(run(0, 24), "1 lands, dearest none")).toEqual(["the last land of the hand is kept"]); });
  });
  test("Hazoret's Monument: a card we do not cast this turn, one for one; an empty hand gives nothing", () => {
    const deck = [...times(8, () => cheap("Hazoret's Monument", { manaCost: "{0}", manaValue: 0 })), ...times(20, () => small()), ...times(6, () => big(6)), ...times(16, forest)], r = play(deck, { trials: 120 });
    const n = made(r.ev, MONUMENT);
    expect(n).toBeGreaterThan(40);
    expect(r.ev.filter((e) => e.kind === "discard").length).toBe(n);
    expect(stepsRun(r.ev, MONUMENT)).toBe(n);
    expect(why(r.ev, MONUMENT)).toContain("no card in the hand");
    expect(new Set(r.ev.filter((e) => e.kind === "discard").map((e) => e.card)).size).toBeGreaterThan(1);
    planKept(r.ev, deck);
    // What was given up could not have been cast with the mana the turn left over (where no land came after it).
    const landAfter = (e: Trace): boolean => r.ev.slice(r.ev.indexOf(e)).some((x) => x.kind === "emit" && x.event === EV_LAND_PLAY && turnOf(x) === turnOf(e));
    const mv = new Map(deck.map((d) => [d.card.name, d.card.manaValue ?? 0]));
    for (const h of r.phases) for (const e of r.ev) if (e.kind === "discard" && turnOf(e) === turnOf(h) && e.card !== "Forest" && !landAfter(e)) expect(mv.get(e.card)!, `${turnOf(h)} ${e.card}`).toBeGreaterThan(h.landsOnBoard - h.steps.reduce((k, s) => k + s.pips.length, 0));
  });
  test("a hand of cards the turn casts is kept whole", () => {
    // Every spell is free or cheap: with lands enough all of the hand is cast, and no trigger takes one of them.
    const deck = [...times(6, () => cheap("Hazoret's Monument", { manaCost: "{0}", manaValue: 0 })), ...times(30, () => small()), ...times(14, forest)], { ev } = play(deck);
    expect(why(ev, MONUMENT)).toContain("every card of the hand is wanted");
    planKept(ev, deck, true);
  });
  test("Bitter Reunion: a card for two", () => {
    const deck = [...times(12, () => cheap("Bitter Reunion")), ...times(14, () => big(6)), ...times(24, forest)], r = play(deck);
    const n = made(r.ev, REUNION);
    expect(n).toBeGreaterThan(40);
    expect(r.ev.filter((e) => e.kind === "discard").length).toBe(n);
    // Both draws of a payment, and nothing where there was none.
    r.ev.forEach((e, k) => {
      if (e.kind !== "pay") return;
      const end = r.ev.findIndex((x, j) => j > k && x.kind === "resolve-end");
      expect(r.ev[end]!.hand - e.hand).toBe(e.event === 1 ? 2 : 0);
    });
  });
});

describe("the order of triggers that wait together", () => {
  test("the free ones resolve first, whichever was queued first", () => {
    const s = newStack(), done: unknown[] = [];
    queueTrigger(s, FX_CLAUSE_PAID, "paid 1"); queueTrigger(s, FX_CLAUSE, "free 1"); queueTrigger(s, FX_CLAUSE_PAID, "paid 2"); queueTrigger(s, FX_CLAUSE, "free 2");
    s.paying = true;
    priority(s, { trigger: (_f, src) => done.push(src), sba: () => {} });
    expect([done, s.paying]).toEqual([["free 1", "free 2", "paid 1", "paid 2"], false]);
  });
  test("the card a free trigger drew can be the one that is given up", () => {
    const { ev } = play([...times(8, () => cheap("Hazoret's Monument")), ...times(8, () => cheap("Beast Whisperer")), ...times(12, () => small()), ...times(22, forest)]);
    let seen = 0;
    ev.forEach((e, k) => {
      if (e.kind !== "fire" || e.clause !== MONUMENT) return;
      const next = ev[k + 1]!;
      if (next.kind !== "fire" || next.clause !== "Beast Whisperer#1") return;
      seen++;
      const after = ev.slice(k + 1).filter((x) => x.kind === "pay" || (x.kind === "step" && x.clause === "Beast Whisperer#1"));
      expect(after[0]!.kind).toBe("step");
    });
    expect(seen).toBeGreaterThan(5);
  });
});

describe("the arm that holds mana for an instant", () => {
  const hold = (): DeckCard => vanilla("Hold", "Instant", 2);
  test("it still pays, never with the mana kept, and never gives up the instant", () => {
    const opts = { holdUp: "held" as const, answers: new Set(["Hold"]) } as Partial<LegacyOptions>;
    const mana = [...times(10, () => cheap("Mentor of the Meek")), ...times(14, () => small()), ...times(6, hold), ...times(22, forest)], a = play(mana, opts);
    expect(made(a.ev, MENTOR)).toBeGreaterThan(20);
    planKept(a.ev, mana, true);
    // With Hold in the hand and mana for it, the turn's payments leave {2}: the phase is never short of it.
    const open = a.phases.filter((h) => h.heldInstants.length > 0 && a.ev.some((e) => e.kind === "pay" && e.event === 1 && turnOf(e) === turnOf(h)) && !a.ev.some((e) => e.kind === "emit" && turnOf(e) === turnOf(h) && e.card === "Hold"));
    expect(open.length).toBeGreaterThan(5);
    for (const h of open) expect(h.landsOnBoard - h.steps.reduce((n, s) => n + s.pips.length, 0), turnOf(h)).toBeGreaterThanOrEqual(2);
    const cards = play([...times(10, () => cheap("Hazoret's Monument")), ...times(14, () => small()), ...times(8, hold), ...times(22, forest)], opts);
    expect(made(cards.ev, MONUMENT)).toBeGreaterThan(20);
    expect(new Set(cards.ev.filter((e) => e.kind === "discard" && e.event === 0).map((e) => e.card))).not.toContain("Hold");
  });
});

/** The events of each turn. */
const perTurn = (ev: Trace[]): Map<string, Trace[]> => { const m = new Map<string, Trace[]>(); for (const e of ev) { const k = turnOf(e), l = m.get(k); if (l === undefined) m.set(k, [e]); else l.push(e); } return m; };
/** The clause `n`#`clause` of a real card with other printed words and, with `unit`, other parts of its unit. */
const altered = (n: string, clause: number, words: string, unit: Record<string, unknown>, over: Record<string, unknown> = {}): DeckCard => {
  const d = cheap(n, { oracleText: words, ...over }), t = d.tags as unknown as { units: Record<string, unknown>[]; abilities: { clause: number }[] };
  t.units = t.units.filter((u) => u.clause === clause).map((u) => ({ ...u, clause: 1, ...unit })); t.abilities = t.abilities.filter((a) => a.clause === clause).map((a) => ({ ...a, clause: 1 }));
  return d;
};
const DRAW_ONE = { op: "draw", amount: { fixed: 1 } };
const more = (n: string): DeckCard => (JSON.parse(readFileSync(new URL("./__fixtures__/more-triggers-cards.json", import.meta.url), "utf8")) as Record<string, DeckCard>)[n]!;
const swamp = (): DeckCard => land("Swamp", "B"), mountain = (): DeckCard => land("Mountain", "R");
const hold = (mv = 2): DeckCard => vanilla("Hold", "Instant", mv), HELD = { holdUp: "held" as const, answers: new Set(["Hold"]) };
const castsOf = (ev: Trace[]): Trace[] => ev.filter((e) => e.kind === "emit" && e.event === EV_CAST);
const nth = (f: (i: number) => DeckCard) => (i: number): DeckCard => { const d = f(i); d.card = { ...d.card, name: `${d.card.name} ${i}` } as never; return d; };

describe("a card that left the hand", () => {
  test("a card given up while the free spells are cast is in no later pick of the turn, nor of a plan", () => {
    const deck = [...times(8, () => cheap("Hazoret's Monument")), ...times(10, nth(() => vanilla("Free", "Creature — Bear", 0, "1"))), ...times(12, nth(() => big(4))), ...times(4, nth(() => vanilla("Seven", "Creature — Bear", 7, "7"))), ...times(20, forest)];
    for (const arm of [{}, HELD]) {
      // Without the engine's own check of it (`extraCheck` throws at such a cast).
      extraCheck.on = false;
      const { ev } = play(deck, { trials: 300, ...arm });
      extraCheck.on = true;
      const gone = new Set<string>();
      let free = 0;
      for (const e of ev) {
        const at = `${turnOf(e)}|${e.card}`;
        if (e.kind === "discard" && e.card !== "Forest" && e.card !== "Hazoret's Monument") { gone.add(at); if (e.event === 1) free++; }
        if (e.kind === "emit" && e.event === EV_CAST) expect(gone.has(at), at).toBe(false);
      }
      expect(free).toBeGreaterThan(20);
    }
  });
  test("a ritual given up there makes no mana after it: of two alike the plan wants one, and the other is spare", () => {
    // `extraCheck` throws at a card cast after it left the hand.
    const { ev } = play([...times(8, () => cheap("Hazoret's Monument", { manaCost: "{0}", manaValue: 0 })), ...times(12, nth(() => vanilla("Free", "Creature — Bear", 0, "1"))), ...times(14, nth(() => real("Dark Ritual"))), ...times(8, nth(() => big(5))), ...times(16, swamp)], { trials: 600 });
    expect(ev.filter((e) => e.kind === "discard" && e.event === 1 && e.card.startsWith("Dark Ritual")).length).toBeGreaterThan(20);
  });
});

describe("what a plan asks is not the turn's", () => {
  test("with a keeper of mana the turn is the same whether the checks ask again or not, and no answer is stale", () => {
    const deck = [...times(4, () => real("Omnath, Locus of the Void")), ...times(8, () => cheap("Seer's Sundial")), ...times(6, () => cheap("Hazoret's Monument")), ...times(8, nth(() => small(2))), ...times(6, nth(() => big(3))), ...times(4, () => vanilla("Free", "Creature — Bear", 0, "1")), ...times(22, forest)];
    for (const arm of [{}, HELD]) { const a = play(deck, { trials: 150, turns: 10, ...arm }), b = play(deck, { trials: 150, turns: 10, memoCheck: false, ...arm }); expect(b.ev).toEqual(a.ev); expect(made(a.ev, SUNDIAL)).toBeGreaterThan(50); }
  });
  test("a colour the plan spent is not spent for the turn", () => {
    // Forest, Island, Island: the plan casts one Elves and finds no {G} for another. The Sundial takes both Islands, and the Elves is cast.
    const deck = [...times(10, () => cheap("Seer's Sundial")), ...times(14, () => real("Llanowar Elves")), ...times(18, island), ...times(8, forest)];
    for (const memoCheck of [true, false]) {
      const { ev } = play(deck, { trials: 300, memoCheck }), byTurn = perTurn(ev), elves = pays(ev, SUNDIAL).filter((e) => e.event === 1 && e.card.includes("Llanowar Elves"));
      expect(elves.length).toBeGreaterThan(20);
      for (const e of elves) { const now = byTurn.get(turnOf(e))!; expect(castsOf(now.slice(now.indexOf(e))).some((x) => x.card === "Llanowar Elves"), turnOf(e)).toBe(true); }
    }
    const kept = [...deck, ...times(4, () => cheap("Omnath, Locus of the Void", { manaCost: "{0}", manaValue: 0 }))], a = play(kept, { trials: 300 }), b = play(kept, { trials: 300, memoCheck: false });
    expect(b.ev).toEqual(a.ev);
  });
  test("a payment asked for and not made leaves the turn's counts as they were", () => {
    // {9} is never spare. The same games with the clause taken off the card are the same to the last count: a held instant drawn between two casts, and discarded by a third, is seen by no decision but the refused one's. At random, for the Mentor that draws is a payoff and one without its clause is not, so a discard we choose would differ (`keptPayoff`); and the Mentor costs nothing, so that none is in the hand when it is cut to seven.
    const dear = (asks: boolean) => (): DeckCard => { const d = cheap("Mentor of the Meek", { manaCost: "{0}", manaValue: 0 }); d.card = { ...d.card, oracleText: d.card.oracleText!.replace("{1}", "{9}") } as never; if (!asks) d.tags = manaTags([]) as never; return d; };
    const purge = (): DeckCard => { const d = real("Dark Ritual", { name: "Purge", typeLine: "Sorcery", oracleText: "Discard a card at random.", manaCost: "{1}", manaValue: 1, producedMana: undefined }); d.tags = { ...manaTags([])!, units: [{ clause: 1, kind: "spell", steps: [{ op: "discard", amount: { fixed: 1 }, random: true }], read: { complete: true, unread: [] } }] } as never; return d; };
    const deck = (asks: boolean): DeckCard[] => [...times(8, dear(asks)), ...times(10, () => { const d = more("Beast Whisperer"); d.card = { ...d.card, manaCost: "{1}", manaValue: 1 } as never; return d; }), ...times(16, () => small()), ...times(6, purge), ...times(8, () => hold(3)), ...times(18, forest)], opts = { ...HELD, trials: 600, doNothing: "perGame", landsInHand: "perGame", reportUnhandled: false } as const;
    const on = play(deck(true), opts), off = play(deck(false), opts);
    expect([pays(on.ev, MENTOR).length > 50, made(on.ev, MENTOR), on.ev.some((e) => e.kind === "discard" && e.card === "Hold")]).toEqual([true, 0, true]);
    expect(on.res).toEqual(off.res);
  });
  test("nor does a card given up: an instant drawn after the turn's last decision was not found short of its mana", () => {
    const { ev, res, phases } = play([...times(8, () => cheap("Hazoret's Monument")), ...times(8, () => { const d = more("Beast Whisperer"); d.card = { ...d.card, manaCost: "{1}", manaValue: 1 } as never; return d; }), ...times(16, () => vanilla("Free", "Creature — Bear", 0, "1")), ...times(8, () => hold(3)), ...times(6, () => big(8)), ...times(16, forest)], { ...HELD, trials: 2000, doNothing: "perGame" }), byTurn = perTurn(ev);
    let short = 0;
    for (const h of phases) {
      const now = byTurn.get(turnOf(h)) ?? [], first = now.findIndex((e) => e.kind === "emit" && e.event === EV_DRAW && e.card === "Hold");
      if (h.openHeld > 0 || first < 0 || h.landsOnBoard - h.steps.reduce((n, x) => n + x.pips.length, 0) >= 3 || made(now.slice(first), MONUMENT) === 0) continue;
      // Where a card that came late was played, the turn's steps were made again, and that is a decision, which finds the instant.
      const spells = now.findIndex((e) => e.kind === "emit" && e.event === EV_CAST), used = (e: Trace): boolean => e.kind === "emit" && (e.event === EV_CAST || e.event === EV_LAND_PLAY);
      if (now.some((e, k) => k > spells && e.kind === "emit" && e.event === EV_DRAW && now.slice(k).some((x) => used(x) && x.card === e.card))) continue;
      expect(res.underReservedGames![h.turn - 1]![h.trial], turnOf(h)).toBe(0); short++;
    }
    expect(short).toBeGreaterThan(5);
  });
  test("nor does a payment refused for the plan's sake", () => {
    const deck = [...times(8, () => cheap("Mentor of the Meek")), ...times(12, () => small()), ...times(8, () => hold(3)), ...times(8, () => big(5)), ...times(18, forest)];
    const { ev, res, phases } = play(deck, { ...HELD, trials: 300, doNothing: "perGame" });
    expect(why(ev, MENTOR)).toContain("a planned spell needs the mana");
    // Under-reserved: a held instant in the hand at some decision and none payable. With three lands and nothing cast, it is payable.
    for (const h of phases) if (h.landsOnBoard >= 3 && h.steps.length === 0) expect(res.underReservedGames![h.turn - 1]![h.trial], turnOf(h)).toBe(0);
  });
});

describe("the spells of the end step are planned spells", () => {
  const trick = (): DeckCard => vanilla("Trick", "Instant", 3);
  test("a payment leaves the mana for an instant the end step casts", () => {
    const deck = [...times(5, () => cheap("Seer's Sundial")), ...times(14, trick), ...times(12, () => hold(2)), ...times(26, forest)], r = play(deck, { ...HELD, trials: 400 });
    expect(planKept(r.ev, deck)).toBeGreaterThan(5);
    // Four lands and Hold in the hand: the Trick is no spell of the main phase ({2} is kept), and the end step casts it unless a payment took {2}. So where one did, no Trick was there: one cast in the next turn was drawn since.
    let paidAt4 = 0, kept4 = 0;
    for (const h of r.phases) {
      if (h.landsOnBoard !== 4 || h.openHeld === 0) continue;
      const from = r.ev.findIndex((e) => turnOf(e) === turnOf(h) && e.kind === "pay");
      if (from < 0) continue;
      if (r.ev[from]!.event === 0) { kept4++; continue; }
      paidAt4++;
      const after = r.ev.slice(from).filter((e) => e.trial === h.trial && e.turn <= h.turn + 1 && e.kind === "emit" && e.card === "Trick");
      expect(after.filter((e) => e.event === EV_CAST).length, turnOf(h)).toBeLessThanOrEqual(after.filter((e) => e.event === EV_DRAW).length);
    }
    expect([paidAt4 > 5, kept4 > 5]).toEqual([true, true]);
    expect(why(r.ev, SUNDIAL)).toContain("a planned spell needs the mana");
  });
  test("a spell that draws there is one too, and none is planned for the last turn", () => {
    const deck = [...times(12, () => cheap("Seer's Sundial")), ...times(10, () => { const d = real("Village Rites", { name: "Opt", oracleText: "Draw two cards.", manaCost: "{3}", manaValue: 3 }); d.tags = { ...d.tags!, units: d.tags!.units!.filter((u) => u.kind === "spell" && u.cost === undefined).map((u) => ({ ...u, clause: 1 })) } as never; return d; }), ...times(10, () => hold(2)), ...times(6, () => vanilla("Huge", "Creature — Bear", 9, "9")), ...times(24, forest)], r = play(deck, { ...HELD, trials: 300 });
    expect(pays(r.ev, SUNDIAL).filter((e) => e.event === 1 && e.card.includes("Opt")).length).toBeGreaterThan(5);
    planKept(r.ev, deck);
    // The same games one turn longer: only then is the Trick of turn 4 a spell to come.
    const four = [...times(8, () => cheap("Seer's Sundial")), ...times(14, trick), ...times(12, () => hold(2)), ...times(26, forest)], at4 = (turns: number): number => made(play(four, { ...HELD, trials: 300, turns }).ev.filter((e) => e.turn === 4), SUNDIAL);
    expect(at4(4)).toBeGreaterThan(at4(5));
  });
  test("asked for while the free spells are cast, it leaves the turn's own choice as it was", () => {
    // Hold ({2}) is kept for: of three lands the main phase has one, for a Relic or a Monument, and the two left pay the Trick at the end step.
    const deck = [...times(8, () => cheap("Hazoret's Monument")), ...times(12, () => vanilla("Free", "Creature — Bear", 0, "1")), ...times(12, () => vanilla("Relic", "Artifact", 1)), ...times(10, () => vanilla("Trick", "Instant", 2)), ...times(10, () => hold(2)), ...times(12, () => big(9)), ...times(22, forest)], r = play(deck, { ...HELD, trials: 800 }), byTurn = perTurn(r.ev);
    expect(planKept(r.ev, deck)).toBeGreaterThan(20);
    expect(pays(r.ev, MONUMENT).filter((e) => e.event === 1 && /Relic|Monument/.test(e.card) && e.card.includes("Trick")).length).toBeGreaterThan(2);
    let open = 0;
    for (const h of r.phases) {
      const now = byTurn.get(turnOf(h)) ?? [];
      // The lands the turn chose with: one drawn since and played last is not among them.
      const first = now.findIndex((e) => e.kind === "emit" && e.event === EV_CAST), since = first < 0 ? 0 : now.slice(first).filter((e) => e.kind === "emit" && e.event === EV_LAND_PLAY).length;
      if (h.openHeld === 0 || h.landsOnBoard - since < 2 || made(now, MONUMENT) === 0) continue;
      open++;
      expect(h.landsOnBoard - h.steps.reduce((n, x) => n + x.pips.length, 0), turnOf(h)).toBeGreaterThanOrEqual(2);
    }
    expect(open).toBeGreaterThan(20);
  });
  test("what the turn was asked is no answer for the end step: one mana left, and a planned spell that takes it", () => {
    // The Trick is drawn between two casts. {1} for the Mentor is there; {1} for the Trick after the next creature is not, at the same number of steps. `memoCheck` throws at a kept answer that is not the one asked.
    const whisperer = (): DeckCard => { const d = more("Beast Whisperer"); d.card = { ...d.card, manaCost: "{1}", manaValue: 1 } as never; return d; };
    const deck = [...times(8, () => cheap("Mentor of the Meek")), ...times(8, whisperer), ...times(16, () => small()), ...times(10, () => vanilla("Trick", "Instant", 1)), ...times(8, () => hold(1)), ...times(18, forest)], r = play(deck, { ...HELD, trials: 500 });
    expect(pays(r.ev, MENTOR).filter((e) => e.event === 1 && e.card.includes("Trick")).length).toBeGreaterThan(5);
    // The plain step's own reserve comes back too: with a dearer instant kept for since the step opened, a cheap one drawn in it does not free the mana.
    const two = [...deck.filter((d) => d.card.name !== "Hold" && d.card.name !== "Trick"), ...times(8, () => hold(3)), ...times(8, () => vanilla("Cheap", "Instant", 1)), ...times(10, trick)], q = play(two, { ...HELD, answers: new Set(["Hold", "Cheap"]), trials: 500 });
    expect(made(q.ev, MENTOR)).toBeGreaterThan(50);
  });
  test.each([
    ["with a keeper of mana, what is left at the end step is not known", (): DeckCard[] => [...times(4, () => cheap("Omnath, Locus of the Void", { manaCost: "{0}", manaValue: 0 })), ...times(12, trick)]],
    ["nor with a land search the end step would cast first", (): DeckCard[] => times(12, () => { const d = (JSON.parse(readFileSync(new URL("./__fixtures__/land-fetch-cards.json", import.meta.url), "utf8")) as Record<string, DeckCard>)["Rampant Growth"]!; d.card = { ...d.card, typeLine: "Instant", manaCost: "{2}", manaValue: 2 } as never; return d; })],
  ] as const)("%s", (_n, cards) => {
    // Three lands and Hold kept for: {1} is left, so none of the main phase's own reasons for "not known" is there.
    const r = play([...times(8, () => cheap("Mentor of the Meek")), ...times(12, () => vanilla("Free", "Creature — Bear", 0, "1")), ...cards(), ...times(12, () => hold(2)), ...times(22, forest)], { ...HELD, trials: 300 }), byTurn = perTurn(r.ev);
    const at3 = r.phases.filter((h) => h.landsOnBoard === 3 && h.openHeld > 0).flatMap((h) => byTurn.get(turnOf(h)) ?? []);
    expect(why(at3, MENTOR)).toContain("the turn's mana is not known yet");
  });
});

describe("when the engine cannot tell, it does not pay", () => {
  const TELL = "the turn's mana is not known yet";
  // Each deck has one cause and no other: its land drop is made, no fetchland, no other ramp.
  test.each([
    ["a mana rock that can be cast", (): DeckCard => real("Arcane Signet"), SUNDIAL, () => cheap("Seer's Sundial")],
    ["a fixer that can be cast", (): DeckCard => real("Prismatic Omen"), SUNDIAL, () => cheap("Seer's Sundial")],
  ] as const)("%s", (_n, card, id, payer) => {
    const { ev } = play([...times(8, payer), ...times(8, card), ...times(12, () => vanilla("Huge", "Creature — Bear", 9, "9")), ...times(24, forest)]);
    expect(why(ev, id)).toContain(TELL);
    expect(why(play([...times(8, payer), ...times(20, () => vanilla("Huge", "Creature — Bear", 9, "9")), ...times(24, forest)]).ev, id)).not.toContain(TELL);
  });
  test("a land drawn before the land drop is made (Beast Whisperer draws it, a creature that makes mana is what enters)", () => {
    const { ev } = play([...times(10, () => cheap("Mentor of the Meek")), ...times(10, () => { const d = more("Beast Whisperer"); d.card = { ...d.card, manaCost: "{1}", manaValue: 1 } as never; return d; }), ...times(12, () => real("Llanowar Elves")), ...times(14, forest)], { trials: 60 });
    expect(why(ev, MENTOR)).toContain(TELL);
  });
  test("a ramp ability that can be used: a Wayfarer's Bauble is used first, and the payment is asked for with the land it found", () => {
    const { ev } = play([...times(8, () => cheap("Mentor of the Meek")), ...times(10, () => real("Llanowar Elves")), ...times(8, () => real("Wayfarer's Bauble")), ...times(22, forest)], { trials: 400 });
    // One that was out as the turn began: one cast in the plain step waits for the abilities after it.
    let used = 0, paid = false, cast = false, at = "";
    for (const e of ev) {
      if (turnOf(e) !== at) { at = turnOf(e); paid = false; cast = false; }
      if (e.kind === "pay" && e.event === 1) paid = true;
      if (e.kind === "emit" && e.event === EV_ENTERS && e.card === "Wayfarer's Bauble") cast = true;
      if (e.kind === "emit" && e.event === EV_SACRIFICE && e.card === "Wayfarer's Bauble" && !cast) { used++; expect(paid, at).toBe(false); }
    }
    expect([used > 50, made(ev, MENTOR) > 50]).toEqual([true, true]);
  });
});

describe("the cards and the mana the plan keeps", () => {
  test("a planned spell that costs a card keeps its mana, and every card with it", () => {
    const outrider = (): DeckCard => cheap("Mardu Outrider", { manaCost: "{2}", manaValue: 2 });
    const mana = [...times(10, () => cheap("Mentor of the Meek")), ...times(12, () => small()), ...times(10, outrider), ...times(20, forest)], a = play(mana, { trials: 200 });
    // One of them at least: a second in the hand can be the card the first costs.
    const kept = pays(a.ev, MENTOR).filter((e) => e.event === 1 && e.card.includes("Mardu Outrider"));
    expect(kept.length).toBeGreaterThan(5);
    for (const e of kept) expect(castsOf(a.ev.slice(a.ev.indexOf(e))).some((x) => x.card === "Mardu Outrider" && turnOf(x) === turnOf(e)), turnOf(e)).toBe(true);
    const cards = [...times(10, () => cheap("Hazoret's Monument", { manaCost: "{0}", manaValue: 0 })), ...times(12, () => small()), ...times(10, outrider), ...times(20, forest)], b = play(cards, { trials: 300 });
    planKept(b.ev, cards, true);
    const last = b.ev.filter((e) => e.kind === "pay" && e.event === 1 && e.card.includes("Mardu Outrider"));
    expect(last).toEqual([]);
  });
  test("after the turn's spells nothing is planned: a spell drawn then waits for the next turn, and stops no payment", () => {
    // A Bauble cast this turn is used with the abilities, after every spell; its land is what the Sundial hears.
    const { ev } = play([...times(12, () => cheap("Seer's Sundial")), ...times(12, () => real("Wayfarer's Bauble")), ...times(12, () => cheap("Mardu Outrider", { manaCost: "{2}", manaValue: 2 })), ...times(30, forest)], { trials: 400 });
    let asked = 0;
    for (const now of perTurn(ev).values()) {
      const at = now.findIndex((e) => e.kind === "emit" && e.event === EV_SACRIFICE && e.card === "Wayfarer's Bauble");
      if (at < 0 || castsOf(now.slice(at)).length > 0 || !castsOf(now).some((e) => e.card === "Wayfarer's Bauble")) continue;
      for (const e of pays(now.slice(at), SUNDIAL)) { asked++; expect(e.event === 1 || e.card === "no mana for it", `${turnOf(e)} ${e.card}`).toBe(true); }
    }
    expect(asked).toBeGreaterThan(20);
  });
  test("a land drawn with the land drop open is not given up", () => {
    const deck = [...times(8, () => cheap("Hazoret's Monument")), ...times(8, () => cheap("Beast Whisperer")), ...times(20, nth(() => small())), ...times(6, () => big(8)), ...times(12, forest)], { ev } = play(deck, { trials: 400, turns: 7 });
    let turns = 0;
    const land1 = new Set(ev.filter((e) => e.kind === "emit" && e.event === EV_ENTERS && e.card === "Forest").map(turnOf));
    for (const e of ev) if (e.kind === "discard" && e.event === 1) { turns++; if (e.card === "Forest") expect(land1.has(turnOf(e)), turnOf(e)).toBe(true); }
    expect(turns).toBeGreaterThan(20);
  });
  test("an instant to hold that is drawn between two casts is kept for from then on", () => {
    const deck = [...times(12, () => cheap("Mentor of the Meek")), ...times(18, () => small()), ...times(12, () => hold(2)), ...times(22, forest)], r = play(deck, { ...HELD, trials: 400 });
    const byTurn = perTurn(r.ev);
    let seen = 0;
    for (const h of r.phases) {
      const now = byTurn.get(turnOf(h)) ?? [], first = now.findIndex((e) => e.kind === "emit" && e.event === EV_DRAW && e.card === "Hold" && now.slice(0, now.indexOf(e)).some((x) => x.kind === "emit" && x.event === EV_CAST));
      if (first < 0 || h.heldInstants.length === 0) continue;
      const later = now.slice(first).filter((e) => e.kind === "pay" && e.event === 1).length, left = h.landsOnBoard - h.steps.reduce((n, s) => n + s.pips.length, 0);
      if (later === 0) continue;
      seen++;
      // Short of it only where it was short without those payments.
      expect(left >= 2 || left + later < 2, turnOf(h)).toBe(true);
    }
    expect(seen).toBeGreaterThan(0);
  });
  test("no card is given up for more cards than the library has", () => {
    const { ev } = play([...times(4, () => cheap("Bitter Reunion", { manaCost: "{0}", manaValue: 0 })), ...times(5, () => big(9)), ...times(5, forest)], { trials: 200, turns: 8 });
    expect(why(ev, REUNION)).toContain("the library is too small");
    for (const e of pays(ev, REUNION)) if (e.event === 1) expect(e.lib).toBeGreaterThanOrEqual(2);
  });
});

describe("what the counts of a turn say after a payment", () => {
  const TITANIA = (): DeckCard[] => [...times(4, () => real("Priest of Titania")), ...times(6, () => { const d = vanilla("Blue", "Creature — Elf", 1, "2"); d.card = { ...d.card, manaCost: "{U}" } as never; return d; }), ...times(12, () => cheap("Seer's Sundial")), ...times(4, () => { const d = vanilla("Green", "Creature — Elf", 1, "2"); d.card = { ...d.card, manaCost: "{G}" } as never; return d; }), ...times(10, () => { const d = vanilla("Hold", "Instant", 1); d.card = { ...d.card, manaCost: "{U}" } as never; return d; }), ...times(10, () => vanilla("Huge", "Creature — Bear", 9, "9")), ...times(12, island), ...times(12, forest)];
  test("a source that counts creatures: the cards castable after the payment are asked with it made", () => {
    // Game 119, turn 3: Forest, Island, Forest and a Priest that makes one {G}. The Sundial took the Island and a Forest, so of the hand only the second Priest ({1}{G}) can be cast, and no {U} spell. `memoCheck` asks another way, so it is off here.
    for (const arm of [{}, HELD]) {
      const r = play(TITANIA(), { trials: 120, turns: 3, memoCheck: false, scalingLiteral: true, landsInHand: "perGame", doNothing: "perGame", ...arm });
      const now = r.ev.filter((e) => turnOf(e) === "119|3");
      expect([made(now, SUNDIAL), castsOf(now).map((e) => e.card)]).toEqual([1, ["Priest of Titania"]]);
      expect(r.res.landsInHandGames!.castable[2]![119]).toBe(1);
    }
  });
  test("a ritual pays from what the payment left", () => {
    const deck = [...times(14, () => cheap("Seer's Sundial")), ...times(8, () => real("Dark Ritual")), ...times(8, () => big(4)), ...times(10, () => vanilla("Huge", "Creature — Bear", 9, "9")), ...times(20, swamp)], r = play(deck, { trials: 600, turns: 5, landsInHand: "perGame" });
    const byTurn = perTurn(r.ev);
    let both = 0;
    for (const h of r.phases) {
      const now = byTurn.get(turnOf(h)) ?? [];
      if (h.landsOnBoard !== 3 || castsOf(now).length > 0 || !now.some((e) => e.kind === "pay" && e.event === 1)) continue;
      // One Swamp is left: {B}{B}{B} and nothing beside it for a four-drop.
      expect(r.res.landsInHandGames!.castable[h.turn - 1]![h.trial], turnOf(h)).toBe(0);
      if (now.some((e) => e.kind === "emit" && e.event === EV_DRAW && (e.card === "Big" || e.card === "Dark Ritual"))) both++;
    }
    expect(both).toBeGreaterThan(3);
  });
  test("a turn that paid for a trigger had something to pay for", () => {
    const r = play([...times(14, () => cheap("Seer's Sundial")), ...times(16, () => vanilla("Huge", "Creature — Bear", 9, "9")), ...times(20, forest)], { trials: 200, turns: 5, doNothing: "perGame" });
    const byTurn = perTurn(r.ev);
    let only = 0;
    for (const h of r.phases) {
      const now = byTurn.get(turnOf(h)) ?? [];
      if (castsOf(now).length > 0 || !now.some((e) => e.kind === "pay" && e.event === 1)) continue;
      expect(r.res.doNothingPayable![h.turn - 1]![h.trial], turnOf(h)).toBe(1); only++;
    }
    expect(only).toBeGreaterThan(20);
  });
});

describe("a draw that is paid for is no draw the engine counts on", () => {
  const words = "When this artifact is put into a graveyard from the battlefield, you may pay {B}. If you do, draw a card.";
  test("the end step: one that waits there adds nothing to the cards to come", () => {
    const d = (): DeckCard => altered("Dawn of Hope", 1, "Whenever you gain life, you may pay {2}. If you do, draw a card.", { trigger: { events: ["end-step"], actor: "you" } }), deck = [...times(12, () => { const x = d(); (x.tags as unknown as { abilities: { trigger: unknown }[] }).abilities.forEach((a) => { a.trigger = { verbs: ["end-step"], subject: { control: "you", token: null } }; }); return x; }), ...times(20, forest)];
    // The same deck with the trigger's effect unread: it never triggers, so it is what "no card to come" is.
    const silent = deck.map((x) => { const c = structuredClone(x); for (const u of (c.tags?.units ?? []) as unknown as { read: { unread: string[] } }[]) u.read.unread.push("op: other"); return c; });
    const asks = play(deck, { cardsAvailable: "perGame" }), none = play(silent, { cardsAvailable: "perGame" });
    expect([...why(asks.ev, "Dawn of Hope#1")]).toEqual(["not in our main phase"]);
    expect(none.ev.some((e) => e.kind === "fire")).toBe(false);
    expect(asks.res.cardsAvailable).toEqual(none.res.cardsAvailable);
  });
  test("Nihil Spellbomb is not given up for its own draw", () => {
    const { ev } = play([...times(12, () => real("Nihil Spellbomb")), ...times(20, swamp)]);
    expect(castsOf(ev).length).toBeGreaterThan(50);
    expect(pays(ev, "Nihil Spellbomb#2")).toEqual([]);
  });
  test("a permanent whose ability gives little is not given up for it: Bottle Gnomes with Nihil Spellbomb's trigger", () => {
    const gnomes = (JSON.parse(readFileSync(new URL("./__fixtures__/activation-cards.json", import.meta.url), "utf8")) as Record<string, DeckCard>)["Bottle Gnomes"]!, own = altered("Nihil Spellbomb", 2, words, {});
    const with2 = (free: boolean): DeckCard => { const d = structuredClone(gnomes), u = structuredClone(own.tags!.units![0]!) as unknown as Record<string, unknown>; u.clause = 2; if (free) { u.steps = [DRAW_ONE]; u.read = { complete: true, unread: [] }; } d.card = { ...d.card, manaCost: "{1}", manaValue: 1, oracleText: `${d.card.oracleText}\n${free ? words.replace("you may pay {B}. If you do, draw", "draw") : words}` } as never; d.tags = { ...d.tags!, units: [...d.tags!.units!, u], abilities: [...d.tags!.abilities, ...own.tags!.abilities.map((a) => ({ ...a, clause: 2 }))] } as never; return d; };
    const gone = (free: boolean): number => play([...times(14, () => with2(free)), ...times(20, swamp)]).ev.filter((e) => e.kind === "emit" && e.event === EV_SACRIFICE).length;
    expect(plan(with2(false)).run.some((d) => d.pay !== undefined)).toBe(true);
    expect([gone(true) > 20, gone(false)]).toEqual([true, 0]);
  });
  test("of equals to sacrifice the first is taken, not the one whose draw is paid for", () => {
    const martyr = (): DeckCard => altered("Nihil Spellbomb", 2, words, {}, { name: "Martyr", typeLine: "Artifact Creature — Bear", power: "1", toughness: "1" }), other = (): DeckCard => vanilla("Trinket", "Artifact Creature — Bear", 1, "1");
    const { ev } = play([...times(12, () => real("Village Rites", { manaCost: "{0}", manaValue: 0 })), ...times(8, martyr), ...times(8, other), ...times(12, swamp)], { trials: 300 });
    const field: string[] = []; let trial = -1, first = 0;
    for (const e of ev) {
      if (e.trial !== trial) { trial = e.trial; field.length = 0; }
      if (e.kind === "emit" && e.event === EV_ENTERS && (e.card === "Martyr" || e.card === "Trinket")) field.push(e.card);
      if (e.kind === "emit" && e.event === EV_SACRIFICE) { const i = field.indexOf(e.card); if (field.includes("Martyr") && field[0] === "Trinket") { expect(e.card, turnOf(e)).toBe("Trinket"); first++; } field.splice(i, 1); }
    }
    expect(first).toBeGreaterThan(10);
  });
  test.each([
    ["a card for a card", (): DeckCard => altered("Bitter Reunion", 1, "When this enchantment enters, you may discard a card. If you do, draw a card.", { steps: [{ op: "discard", may: true, amount: { fixed: 1 } }, DRAW_ONE] }), false],
    ["mana for two cards", (): DeckCard => { const d = altered("Bitter Reunion", 1, "When this enchantment enters, you may pay {1}. If you do, draw two cards.", { steps: [{ op: "draw", may: true, amount: { fixed: 2 } }] }); d.tags!.units![0]!.read.unread.push("op: pay"); return d; }, false],
    ["a card for two cards", (): DeckCard => cheap("Bitter Reunion"), true],
  ] as const)("cast ahead of the other spells as a draw spell or not: %s", (_n, card, ahead) => {
    expect(plan(card()).run.filter((d) => d.pay !== undefined).length).toBe(1);
    const { ev } = play([...times(16, card), ...times(16, () => big(2)), ...times(24, mountain)], { trials: 200, turns: 4 });
    // Two lands: the two-drop is worth more, unless a draw spell goes first.
    const byTurn = new Map<string, string>();
    for (const e of castsOf(ev)) if (!byTurn.has(turnOf(e))) byTurn.set(turnOf(e), e.card);
    const twos = [...byTurn].filter(([k]) => k.endsWith("|2")).map(([, c]) => c);
    expect(twos.length).toBeGreaterThan(50);
    const hands = twos.filter((c) => c === "Bitter Reunion").length / twos.length;
    if (ahead) expect(hands).toBeGreaterThan(0.75); else expect(hands).toBeLessThan(0.5);
  });
  test("a card is given up for a card and for nothing else: Scarlet Spider, Kaine", () => {
    expect(plan(real("Scarlet Spider, Kaine")).run).toEqual([]);
  });
  test("a clause with a limit of its own is not read as one to pay for", () => {
    const d = real("Seer's Sundial");
    (d.tags!.units as unknown as Record<string, unknown>[])[0]!.limits = { perTurn: 1 };
    expect(plan(d).run).toEqual([]);
  });
});

/** RANDOM DECKS: what the decks people play never put together. Each game with every engine check on: the payments of each turn replay, the plan is paid after each payment, no card is cast that left the hand, every kept answer is asked again. */
describe("random decks", () => {
  test("rituals, one-shot mana, a keeper of mana, {0} spells and mana held up", () => {
    let seed = 20261224, paid = 0;
    const rnd = (): number => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
    const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(rnd() * xs.length)]!;
    const payers = ["Mentor of the Meek", "Mentor of the Meek", "Seer's Sundial", "Lifecrafter's Bestiary", "Hazoret's Monument", "Quicksmith Genius", "Bitter Reunion", "Lunar Mystic", "Nihil Spellbomb"], ramp = ["Dark Ritual", "Priest of Titania", "Llanowar Elves", "Arcane Signet", "Prismatic Omen", "Wayfarer's Bauble", "Evolving Wilds", "Village Rites", "Mardu Outrider", "Beast Whisperer"], basics = [["Plains", "W"], ["Island", "U"], ["Swamp", "B"], ["Mountain", "R"], ["Forest", "G"]] as const;
    for (let q = 0; q < 24; q++) {
      const deck: DeckCard[] = [];
      for (const n of new Set([pick(payers), pick(payers), pick(payers)])) { const mv = Math.floor(rnd() * 3); deck.push(...times(5, () => real(n, { manaCost: `{${mv}}`, manaValue: mv }))); }
      deck.push(...times(12, () => real(pick(ramp))), ...times(3, () => hold(1 + Math.floor(rnd() * 3))));
      deck.push(...times(14, (i) => { const mv = Math.floor(rnd() * 6), c = pick(basics)[1], d = vanilla(`V${i}`, pick(["Creature — Elf", "Artifact", "Artifact Creature — Construct", "Enchantment", "Instant"]), mv, pick(["1", "2", "3"])); if (mv > 0 && rnd() < 0.5) d.card = { ...d.card, manaCost: mv === 1 ? `{${c}}` : `{${mv - 1}}{${c}}` } as never; return d; }));
      if (q % 2 === 0) deck.push(...times(3, () => cheap("Omnath, Locus of the Void", { manaCost: "{3}", manaValue: 3 })));
      const two = [pick(basics), pick(basics)];
      deck.push(...times(20, () => { const [n, c] = pick(two); return land(n, c); }));
      for (const arm of [{}, HELD]) {
        const r = play(deck, { trials: 12, turns: 9, seed: q + 1, castTriggerMana: true, scalingLiteral: true, doNothing: "perGame", landsInHand: "perGame", heldManaUp: "perGame", ...arm });
        paid += r.ev.filter((e) => e.kind === "pay" && e.event === 1).length;
      }
    }
    expect(paid).toBeGreaterThan(300);
  });
});
