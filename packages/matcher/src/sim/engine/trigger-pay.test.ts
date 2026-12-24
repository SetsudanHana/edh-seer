/** TRIGGERS THAT ASK FOR A PAYMENT AS THEY RESOLVE (#1993, T2; `moreTriggers`, off by default): "you may pay {1}. If you do, ..." and "you may discard a card. If you do, ...". Real rows from Mongo at DERIVE 640 (`__fixtures__/trigger-pay-cards.json`), some with their cost changed so the games reach them. Every game runs with the engine's checks on. */
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, test, vi } from "vitest";
import type { DeckCard } from "../../types.js";
import { manaTags } from "../../mana-test-support.js";
import { planCard } from "./clause-plan.js";
import { EV_CAST, EV_DRAW, EV_ENTERS } from "./events.js";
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
  const res = simulateLegacy(deck, { answers: new Set<string>(), protection: new Set<string>(), trials: 60, turns: 8, seed: 5, holdUp: 0, mulligan: false, memoCheck: true, moreTriggers: true, reportUnhandled: true, clauseTrace: (e) => ev.push(e), holdTrace: (h) => phases.push(h), ...extra } as LegacyOptions);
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
  test.each([["Mentor of the Meek", 1, { mana: "{1}" }], ["Seer's Sundial", 1, { mana: "{2}" }], ["Lifecrafter's Bestiary", 2, { mana: "{G}" }], ["Nihil Spellbomb", 2, { mana: "{B}" }], ["Dawn of Hope", 1, { mana: "{2}" }], ["Lunar Mystic", 1, { mana: "{1}" }], ["Hazoret's Monument", 2, { discard: 1 }], ["Quicksmith Genius", 1, { discard: 1 }], ["Bitter Reunion", 1, { discard: 1 }]])("%s asks for its payment, and is refused by its own reason with the option off", (name, clause, pay) => {
    const on = plan(real(name)).run.find((d) => d.clause === clause)!;
    expect(on.pay).toEqual(pay);
    expect(on.steps.map((s) => [s.op, s.may])).toEqual([["draw", undefined]]);
    const off = plan(real(name), false);
    expect(off.run.some((d) => d.clause === clause)).toBe(false);
    expect(off.reasons.get(clause)).toMatch(/^(?:link: if-did|skipped, )/);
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
    expect(plan(d).run).toEqual([]);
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
      let drewOne = 0;
      for (const h of l.phases) {
        const now = l.ev.filter((e) => turnOf(e) === turnOf(h)), at = now.findIndex((e) => e.kind === "pay" && e.event === 1);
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
  test("Hazoret's Monument: a card we do not cast this turn, one for one; an empty hand gives nothing", () => {
    const deck = [...times(8, () => cheap("Hazoret's Monument", { manaCost: "{0}", manaValue: 0 })), ...times(20, () => small()), ...times(6, () => big(6)), ...times(16, forest)], r = play(deck, { trials: 120 });
    const n = made(r.ev, MONUMENT);
    expect(n).toBeGreaterThan(40);
    expect(r.ev.filter((e) => e.kind === "discard").length).toBe(n);
    expect(stepsRun(r.ev, MONUMENT)).toBe(n);
    expect(why(r.ev, MONUMENT)).toContain("no card in the hand");
    expect(new Set(r.ev.filter((e) => e.kind === "discard").map((e) => e.card)).size).toBeGreaterThan(1);
    planKept(r.ev, deck);
    // What was given up could not have been cast with the mana the turn left over.
    const mv = new Map(deck.map((d) => [d.card.name, d.card.manaValue ?? 0]));
    for (const h of r.phases) for (const e of r.ev) if (e.kind === "discard" && turnOf(e) === turnOf(h) && e.card !== "Forest") expect(mv.get(e.card)!, `${turnOf(h)} ${e.card}`).toBeGreaterThan(h.landsOnBoard - h.steps.reduce((k, s) => k + s.pips.length, 0));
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

test("off, a deck of them plays as it did and names each as not run", () => {
  const { ev, res } = play([...times(6, () => cheap("Mentor of the Meek")), ...times(6, () => cheap("Hazoret's Monument")), ...times(10, () => small()), ...times(24, forest)], { moreTriggers: false });
  expect(ev.filter((e) => e.kind === "pay")).toEqual([]);
  expect(res.unhandled!.map((u) => u.card)).toEqual(expect.arrayContaining(["Mentor of the Meek", "Hazoret's Monument"]));
});
