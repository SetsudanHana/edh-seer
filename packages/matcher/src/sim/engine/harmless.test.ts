/** THE PARTS THAT CANNOT COST US ANYTHING (#1993, owner ruling 2026-12-31; `harmless.ts`) AND OUR HALF OF A CLAUSE IN WHICH OPPONENTS ACT TOO (`our-half.ts`): one real card for each form, what must stay refused, and what our half does in a game.
 *  Real rows from Mongo at DERIVE 649 (`__fixtures__/harmless-cards.json`), oracle text as stored; a synthetic line stands beside a real card only where it says so. */
import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";
import type { Unit } from "@edh-seer/tagger/schema";
import type { DeckCard } from "../../types.js";
import { planCard, STATION_SYMBOL, type ClausePlan } from "./clause-plan.js";
import { EV_CAST, EV_DRAW } from "./events.js";
import { NOTHING_DIES } from "./half-card.js";
import { readCard } from "./more-triggers.js";
import { ourHalf } from "./our-half.js";
import { simulateLegacy } from "./legacy.js";
import { withTokens } from "./tokens.js";

const fx = JSON.parse(readFileSync(new URL("./__fixtures__/harmless-cards.json", import.meta.url), "utf8")) as Record<string, unknown>;
const real = (n: string): DeckCard => { if (fx[n] === undefined) throw new Error(n); return structuredClone(fx[n]) as DeckCard; };
const plan = (dc: DeckCard): ClausePlan => planCard(withTokens([readCard(dc)])[0]!, false, undefined, NOTHING_DIES);
const ran = (p: ClausePlan): number[] => [...p.ran].sort((a, b) => a - b);
const skips = (p: ClausePlan): string[] => [...(p.skipped ?? new Map<number, string>()).values()].map((r) => r.replace(/^skipped, /, ""));
const ACTIVATED = "optional: an activated ability", HELPS = "only helps us or hits opponents", DECLINE = "optional: we may decline";
const OPP = "harmless: it is aimed at an opponent", HITS = "harmless: it only hits opponents", NONE = "harmless: it may choose nothing", COMBAT = "harmless: nobody attacks", GAIN = "harmless: it only helps us", NOT_USED = "harmless: an option we do not take";

describe("a harmless part does not refuse the card", () => {
  test.each<[string, number[], string[]]>([
    // Opponents.
    ["Leadership Vacuum", [2], [OPP]],
    ["Peek", [2], [OPP]],
    ["Flick a Coin", [2], [OPP]],
    ["Ayara, First of Locthwain", [2], [HITS]],
    ["Joyful Stormsculptor", [1], [HITS]],
    ["Sphinx's Tutelage", [2], [HITS]],
    ["Soul-Guide Lantern", [3], ["harmless: it takes a card nothing of ours uses", ACTIVATED]],
    // Combat, and the size of our creatures.
    ["Champion of Lambholt", [2], [COMBAT]],
    ["Topiary Stomper", [2], [COMBAT]],
    ["Losheel, Clockwork Scholar", [2], [COMBAT]],
    ["Crackling Drake", [3], ["harmless: a creature's power, which is asked of no attack"]],
    ["Class-4 Tactical Cube", [1], ["harmless: keywords of a station, and nobody attacks"]],
    ["Thassa, God of the Sea", [3], ["harmless: it only says when it is a creature"]],
    // What we may do.
    ["Hunting Triad", [1], [NOT_USED]],
    ["Sam, Loyal Attendant", [2], [NOT_USED, HELPS]],
    ["Wibbly-wobbly, Timey-wimey", [2], [NOT_USED]],
    ["Borne Upon a Wind", [2], [NOT_USED]],
    ["Rites of Flourishing", [1], [NOT_USED]],
    ["Heroes Remembered", [1], [NOT_USED]],
    ["Abundant Growth", [2], ["harmless: an ability we do not use"]],
    // No target need be chosen.
    ["Illusionist's Stratagem", [2], [NONE]],
    ["Footbottom Feast", [2], [NONE]],
    ["Jean-Luc Picard, Luminary", [1], [NONE]],
    ["Barret, Avalanche Leader", [2], [NONE]],
    ["Gimli, Mournful Avenger", [2], [NONE]],
    ["Forum Filibuster", [1], [NONE]],
    // Gains.
    ["Magda, the Hoardmaster", [2], ["harmless: it only makes tokens for us"]],
    ["Writhing Chrysalis", [4], ["harmless: it only makes tokens for us"]],
    ["Forensic Gadgeteer", [1], ["harmless: it only makes ours cheaper"]],
    ["Rain of Riches", [1], [GAIN]],
    ["Oath of Gideon", [1], [GAIN]],
    ["Treebeard, Gracious Host", [2], [GAIN]],
    ["Endbringer", [4], [GAIN, ACTIVATED]],
    ["Atla Palani, Nest Tender", [1], [GAIN]],
    ["The Second Doctor", [2], [GAIN]],
    ["Benevolent Offering", [1], ["harmless: both gain"]],
    ["Intellectual Offering", [1], ["harmless: both gain"]],
    ["Trostani Discordant", [2], ["harmless: we own all we control"]],
    // What has nothing left to do, or nothing to do it with.
    ["Path of the Animist", [1], ["harmless: it asks for a planar deck"]],
    ["Trial of Knowledge", [1], ["harmless: the card comes back to our hand"]],
    ["Sage of Ancient Lore // Werewolf of Ancient Hunger", [2], ["harmless: it has done all it does", "harmless: it has done all it does"]],
    ["The Everflowing Well // The Myriad Pools", [1], ["harmless: it has done all it does", NONE]],
    ["Herbology Instructor // Malady Invoker", [1], [ACTIVATED, "harmless: a face it is never turned to"]],
    // The ruling of 2026-12-18 (R1), with a colour.
    ["Crimson Wisps", [2], ["harmless: a creature's colour and keyword for a turn"]],
  ])("%s", (n, clauses, why) => {
    const p = plan(real(n));
    expect(p.refusal).toBeUndefined();
    expect(ran(p)).toEqual(clauses);
    expect(skips(p)).toEqual(why);
  });
  test.each<[string, number[], string[]]>([
    ["Triskaidekaphile", [3], [HELPS, HELPS]],
    ["Undead Butler", [1], [DECLINE, HELPS]],
    ["Anje Falkenrath", [2], [HELPS]],
    ["Hidden Stockpile", [2], [HELPS]],
  ])("%s: the row that says a trigger is not known says nothing where every clause that has one is proven", (n, clauses, why) => {
    const p = plan(real(n));
    expect(ran(p)).toEqual(clauses);
    expect(skips(p)).toEqual(why);
    expect(p.unknownTriggersExplained).toBe(true);
  });
});

describe("what is not on the list refuses its card", () => {
  test.each([
    ["Dress Down", "it sacrifices itself and takes the abilities of our creatures"],
    ["Fiery Encore", "storm"], ["Weather the Storm", "storm"],
    ["Slice in Twain", "a target it must have (CR 601.2c)"], ["Repulse", "the same"], ["Snakeform", "the same"], ["Psychotic Fury", "the same"], ["Kenrith's Transformation", "it takes the abilities of a creature of ours"],
    ["Rile", "it damages a creature of ours"], ["Biotransference", "it changes the clause that would run"], ["Korvold, Fae-Cursed King", "a sacrifice of ours"], ["The Immortal Sun", "it stops our planeswalkers too"], ["Ancestral Vision", "no mana cost, so it is not cast from the hand (CR 202.1b)"],
  ])("%s: %s", (n) => {
    const p = plan(real(n));
    expect(p.run).toEqual([]);
    expect(p.refusal).toBeDefined();
  });
  /** Triskaidekaphile's kind of change to a real card: one line of it printed otherwise, its unit as stored. */
  const printed = (n: string, from: string, to: string): DeckCard => { const dc = real(n); expect(dc.card.oracleText).toContain(from); dc.card = { ...dc.card, oracleText: dc.card.oracleText!.replace(from, to) } as never; return dc; };
  test.each<[string, string, string, string]>([
    ["a word more, and it is another clause", "Topiary Stomper", "can't attack or block unless", "can't attack, block, or be sacrificed unless"],
    ["a loss of ours at the end", "Ayara, First of Locthwain", "each opponent loses 1 life and you gain 1 life", "each opponent loses 1 life and you lose 1 life"],
    ["an order to us at the end", "Ayara, First of Locthwain", "each opponent loses 1 life and you gain 1 life", "each opponent loses 1 life, then sacrifice a creature"],
    ["damage to each player", "Joyful Stormsculptor", "each opponent", "each player"],
    ["our own hand", "Peek", "Look at target player's hand.", "Discard your hand."],
    ["a target that must be there", "Barret, Avalanche Leader", "up to one target", "target"],
    ["a permanent of ours changes hands", "Trostani Discordant", "each player gains control of all creatures they own", "target opponent gains control of target creature you control"],
  ])("%s (synthetic)", (_n, card, from, to) => { expect(plan(real(card)).run.length).toBeGreaterThan(0); expect(plan(printed(card, from, to)).run).toEqual([]); });
  test("an unknown trigger no clause of the card answers for", () => {
    const dc = real("Triskaidekaphile"), t = dc.tags as unknown as { unknownTriggers: string[] };
    t.unknownTriggers = [...t.unknownTriggers, "another", "a third"];
    expect(plan(dc).run).toEqual([]);
    // The row without the list says nothing of what is not known.
    delete (dc.tags as { unknownTriggers?: string[] }).unknownTriggers;
    expect(plan(dc).run).toEqual([]);
  });
});

const unitOf = (n: string, clause: number): Unit => (readCard(real(n)).tags!.units as readonly Unit[]).find((u) => u.clause === clause)!;
const does = (u: Unit): (string | number)[][] => u.steps.map((s) => [s.op, ...(s.amount !== undefined && "fixed" in s.amount ? [s.amount.fixed as number] : [])]);
describe("a station symbol (CR 722.2): what is printed below it is had with its charge counters only, and we never station", () => {
  test("Type-03 Borg Vessel: its cast trigger is below \"7+ | Flying\", and above it is its reduction alone", () => {
    const p = plan(real("Type-03 Borg Vessel"));
    expect(p.run.map((d) => [d.clause, d.kind])).toEqual([[1, "static"]]);
    expect(p.reasons.get(4)).toBe(STATION_SYMBOL);
  });
  test.each([["Shuttlecraft Galileo", 1], ["Class-4 Tactical Cube", 1]])("%s: the line above it runs (CR 722.4)", (n, clause) => {
    expect(ran(plan(real(n)))).toEqual([clause]);
  });
  // Hand-made: the Vessel without its station line, both static lines read as grants, so that no clause of it refuses the card and no half card is asked for.
  const whole = (keywords: string[]): DeckCard => {
    const d = real("Type-03 Borg Vessel"), l = d.card.oracleText!.split("\n"), at = new Map([[1, 1], [3, 2], [4, 3]]);
    d.card = { ...d.card, keywords, oracleText: ["Creatures you control have flying.", l[2], l[3]].join("\n") } as never;
    d.tags!.units = d.tags!.units!.map((u) => ({ ...u, clause: at.get(u.clause)!, ...(u.kind === "static" ? { steps: [{ op: "other", verb: "grant-ability", object: "self" }], read: { complete: false, unread: ["op: grant-ability"] } } : {}) })) as never;
    d.tags!.abilities = d.tags!.abilities.map((a) => ({ ...a, clause: at.get(a.clause!)! })) as never;
    return d;
  };
  test("a card of which every other clause is read does not run it either", () => {
    expect(ran(plan(whole([])))).toEqual([3]);
    expect(plan(whole([])).skipped).toBeUndefined();
    expect(plan(whole(["Station"])).run).toEqual([]);
    expect(plan(whole(["Station"])).reasons.get(3)).toBe(STATION_SYMBOL);
  });
  test("a line above it goes on where one below it would run too", () => {
    const d = real("Class-4 Tactical Cube"), below = real("Type-03 Borg Vessel");
    d.card = { ...d.card, oracleText: d.card.oracleText!.replace(/^Artifact creatures.*$/m, below.card.oracleText!.split("\n")[3]!) } as never;
    d.tags!.units = [...d.tags!.units!.filter((u) => u.clause !== 4), below.tags!.units!.find((u) => u.clause === 4)!];
    d.tags!.units!.at(-1)!.steps[0]!.abilities = [d.tags!.abilities.length + below.tags!.units!.find((u) => u.clause === 4)!.steps[0]!.abilities![0]!];
    d.tags!.abilities = [...d.tags!.abilities, ...below.tags!.abilities];
    const p = plan(d);
    expect(ran(p)).toEqual([1]);
    expect(p.skipped?.get(4)).toBe(STATION_SYMBOL);
  });
});

describe("our half of a clause in which opponents act too", () => {
  test.each<[string, number, (string | number)[][]]>([
    ["Secret Rendezvous", 1, [["draw", 3]]],
    ["Tataru Taru", 1, [["draw", 1]]],
    ["Sphinx of Enlightenment", 2, [["draw", 3]]],
    ["Pilfered Plans", 1, [["draw", 2]]],
    ["Infectious Inquiry", 1, [["draw", 2], ["lose-life", 2]]],
    ["Kynaios and Tiro of Meletis", 1, [["draw", 1]]],
    ["Selvala, Explorer Returned", 1, [["draw", 1]]],
    ["Dr. Eggman", 2, [["draw", 1]]],
    ["The Wedding of River Song", 1, [["draw", 2]]],
    ["Grab the Prize", 2, [["draw", 2]]],
    ["Explosion of Riches", 1, [["draw", 1]]],
    ["Grismold, the Dreadsower", 2, [["create", 1]]],
    ["Tempt with Discovery", 1, [["search", 1], ["put"], ["shuffle"]]],
  ])("%s", (n, clause, steps) => {
    expect(does(unitOf(n, clause))).toEqual(steps);
    expect(ran(plan(real(n)))).toContain(clause);
  });
  test.each<[string, number, string[]]>([
    ["Selvala, Explorer Returned", 1, ["unit: add-mana", "unit: gain-life"]],
    ["Kynaios and Tiro of Meletis", 1, ["unit: put"]],
    ["Tempt with Discovery", 1, ["unit: an opponent's offer"]],
    ["Dr. Eggman", 2, ["unit: what an opponent lets us do"]],
    ["The Wedding of River Song", 1, ["unit: exile"]],
    ["Secret Rendezvous", 1, []],
  ])("a gain of ours that is left out is named in the not-run list: %s", (n, clause, rows) => {
    const r = simulateLegacy([real(n)], { trials: 1, turns: 1, seed: 1, mulligan: false, reportUnhandled: true, answers: new Set<string>(), protection: new Set<string>() });
    expect(plan(real(n)).run.find((d) => d.clause === clause)!.leftOut?.map((x) => x.reason) ?? []).toEqual(rows);
    expect(r.unhandled!.filter((u) => u.card === n && u.clause === clause).map((u) => u.reason).filter((x) => x.startsWith("unit: "))).toEqual(rows);
  });
  test("a clause that is no such form keeps its reading: a wheel, and Kwain's offer to each player", () => {
    for (const n of ["Windfall", "Kwain, Itinerant Meddler"]) { const dc = real(n); for (const u of dc.tags!.units as readonly Unit[]) expect(ourHalf(dc.card, u, dc.card.oracleText!), n).toBeUndefined(); expect(ran(plan(dc)), n).toEqual([1]); }
  });
  test("where the stored steps are not what the words say, the clause stays unread", () => {
    const dc = real("Secret Rendezvous"), u = (dc.tags!.units as readonly Unit[])[0]!, text = dc.card.oracleText!;
    expect(ourHalf(dc.card, u, text)?.read.complete).toBe(true);
    expect(ourHalf(dc.card, { ...u, steps: [{ op: "draw", amount: { fixed: 2 } }] } as Unit, text)).toBeUndefined();
    expect(ourHalf(dc.card, { ...u, steps: [] } as Unit, text)).toBeUndefined();
  });
  test("a reason no form speaks of stands", () => {
    const dc = real("Secret Rendezvous"), u = (dc.tags!.units as readonly Unit[])[0]!;
    expect(ourHalf(dc.card, { ...u, read: { complete: false, unread: [...u.read.unread, "cond: trigger"] } } as Unit, dc.card.oracleText!)?.read).toMatchObject({ complete: false, unread: ["cond: trigger"] });
  });
});

describe("in a game", () => {
  const plains = (n: number): DeckCard[] => Array.from({ length: n }, () => ({ card: { name: "Plains", typeLine: "Basic Land — Plains", oracleText: "({T}: Add {W}.)", keywords: [], colors: [], colorIdentity: ["W"], producedMana: ["W"], manaValue: 0, manaCost: "", layout: "normal" }, tags: null }) as unknown as DeckCard);
  test.each([0, "held"] as const)("hold-up %s: Secret Rendezvous is cast freely and is three cards for us", (holdUp) => {
    let casts = 0, draws = 0;
    const turns = 5, trials = 40, of = { trials, turns, seed: 11, mulligan: false, holdUp, answers: new Set<string>(), protection: new Set<string>(), reportUnhandled: true } as const;
    const deck = [...Array.from({ length: 12 }, () => real("Secret Rendezvous")), ...plains(48)];
    const drawn: Record<string, number> = {};
    simulateLegacy(deck, { ...of, clauseTrace: (e) => {
      if (e.kind !== "emit") return;
      const k = `${e.trial}|${e.turn}`;
      if (e.event === EV_CAST) casts++;
      if (e.event === EV_DRAW) { draws++; drawn[k] = (drawn[k] ?? 0) + 1; }
    } });
    expect(casts).toBeGreaterThan(30);
    // One card for the turn (none on the first of the play is not asked here), three for each cast.
    for (const n of Object.values(drawn)) expect((n - 1) % 3).toBe(0);
    expect(draws - Object.keys(drawn).length).toBe(3 * casts);
  });
});
