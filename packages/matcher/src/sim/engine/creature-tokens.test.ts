/** CREATURE TOKENS (#1993; owner rulings 2026-12-26): seen by what hears, asks and counts creatures, and given up before cards. Real rows from Mongo at DERIVE 647 (`__fixtures__/creature-token-cards.json` and the older ones), some with another cost so that a small deck casts them. The engine's checks are on in every game. */
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, test, vi } from "vitest";
import type { DeckCard } from "../../types.js";
import { sharedCheck, simulatePair } from "../entry.js";
import { planCard } from "./clause-plan.js";
import { countCheck } from "./counts.js";
import { EV_CAST, EV_COUNTER_ADDED, EV_CREATE_TOKEN, EV_DIES, EV_DRAW, EV_ENTERS, EV_LEAVES, EV_SACRIFICE } from "./events.js";
import { NOTHING_DIES, SKIPPED_DEATH, deathsOf, type Deaths } from "./half-card.js";
import { LATE_TOKEN, TOKEN_BOARD, TOKEN_RUN, TOKEN_STACK, boardCheck, extraCheck, simulateLegacy, tokenCheck, zoneCheck, type LegacyOptions } from "./legacy.js";
import { boardMemoCheck, heldUpCheck } from "./legacy-support.js";
import { readCard } from "./more-triggers.js";
import { tokenUses } from "./token-uses.js";
import { kindsMade, tokenCardOf, tokenFacts, withTokens } from "./tokens.js";

vi.setConfig({ testTimeout: 60_000 });
const rows = (f: string): Record<string, unknown> => JSON.parse(readFileSync(new URL(`./__fixtures__/${f}.json`, import.meta.url), "utf8")) as Record<string, unknown>;
const fx = { ...rows("half-cards"), ...rows("clause-run-cards"), ...rows("clause-may-cards"), ...rows("board-count-cards"), ...rows("trigger-asks-cards"), ...rows("more-triggers-cards"), ...rows("extra-cost-cards"), ...rows("trigger-pay-cards"), ...rows("token-cards"), ...rows("creature-token-cards") };
const real = (n: string, over: Record<string, unknown> = {}): DeckCard => { const d = structuredClone(fx[n]) as DeckCard; d.card = { ...d.card, ...over } as never; return d; };
const cheap = (n: string, mv = 1): DeckCard => real(n, { manaCost: `{${mv}}`, manaValue: mv });
const times = (n: number, f: (i: number) => DeckCard): DeckCard[] => Array.from({ length: n }, (_, i) => f(i));
const land = (name: string, color: string): DeckCard => ({ card: { name, typeLine: `Basic Land — ${name}`, oracleText: `({T}: Add {${color}}.)`, keywords: [], colors: [], colorIdentity: [color], producedMana: [color], manaValue: 0, manaCost: "", layout: "normal" }, tags: null }) as unknown as DeckCard;
const swamps = (n: number): DeckCard[] => times(n, () => land("Swamp", "B"));
const forests = (n: number): DeckCard[] => times(n, () => land("Forest", "G"));
const spell = (mv: number, name = `Spell ${mv}`, typeLine = "Creature — Bear"): DeckCard => ({ card: { name, typeLine, oracleText: "", keywords: [], colors: [], colorIdentity: [], manaValue: mv, manaCost: `{${mv}}`, power: "1", toughness: "1", layout: "normal" }, tags: null }) as unknown as DeckCard;
const dear = (n: number): DeckCard[] => times(n, (i) => spell(9, `Dear ${i}`));

type Trace = Parameters<NonNullable<LegacyOptions["clauseTrace"]>>[0];
const play = (deck: DeckCard[], extra: Partial<LegacyOptions> = {}): Trace[] => {
  const ev: Trace[] = [];
  simulateLegacy(deck, { answers: new Set<string>(), protection: new Set<string>(), trials: 60, turns: 8, seed: 5, holdUp: 0, mulligan: false, memoCheck: true, reportUnhandled: true, clauseTrace: (e) => ev.push(e), ...extra });
  return ev;
};
const of = (ev: Trace[], event: number, card?: string): Trace[] => ev.filter((e) => e.kind === "emit" && e.event === event && (card === undefined || e.card === card));
const fired = (ev: Trace[], clause: string, card: string): number => ev.filter((e) => e.kind === "fire" && e.clause === clause && e.card === card).length;
/** The first event after place `at` that `is` says, or none. (Not `ev.slice(at + 1).find`: that copies the rest of all the games at every event asked.) */
const after = (ev: readonly Trace[], at: number, is: (x: Trace) => boolean): Trace | undefined => { for (let k = at + 1; k < ev.length; k++) if (is(ev[k]!)) return ev[k]; return undefined; };
/** The events after place `at` up to the first that `is` says, and that one. */
const upTo = (ev: readonly Trace[], at: number, is: (x: Trace) => boolean): { rest: Trace[]; end: Trace | undefined } => { let k = at + 1; while (k < ev.length && !is(ev[k]!)) k++; return { rest: ev.slice(at + 1, k), end: ev[k] }; };
/** What the events say is out: each event with the number of each name on the battlefield before it, per game. */
const walk = (ev: Trace[], see: (e: Trace, out: (name: string) => number, at: number) => void): void => {
  let t = -1;
  const out = new Map<string, number>();
  for (const [i, e] of ev.entries()) {
    if (e.trial !== t) { t = e.trial; out.clear(); }
    see(e, (n) => out.get(n) ?? 0, i);
    if (e.kind === "emit" && e.event === EV_ENTERS) out.set(e.card, (out.get(e.card) ?? 0) + 1);
    if (e.kind === "emit" && e.event === EV_LEAVES) out.set(e.card, (out.get(e.card) ?? 0) - 1);
  }
};
/** Did the token whose sacrifice is the event at `at` go for its own ability (a Clue's draw), and not for a card's cost? A spell is cast, or an ability of a card does its step, before any token's own. */
const cracked = (ev: Trace[], at: number): boolean => after(ev, at, (x) => (x.kind === "emit" && x.event === EV_CAST) || (x.kind === "step" && / Token#1$/.test(x.clause!)))?.kind === "step";
const plan = (dc: DeckCard, beside: DeckCard[] = [], deaths: Deaths = NOTHING_DIES): ReturnType<typeof planCard> => planCard(withTokens([dc, ...beside].map(readCard))[0]!, false, undefined, deaths);
const THOPTER = "Thopter Token";

beforeAll(() => { countCheck.on = true; extraCheck.on = true; boardCheck.on = true; zoneCheck.on = true; heldUpCheck.on = true; tokenCheck.on = true; });
afterAll(() => { countCheck.on = false; extraCheck.on = false; boardCheck.on = false; zoneCheck.on = false; heldUpCheck.on = false; tokenCheck.on = false; });

describe("a creature token is made as its clause says it", () => {
  /** The second record of the token the test below adds to the step, the same as the first. */
  const twice = new Set<object>();
  const made = (name: string, clause: number): { n: unknown; card: DeckCard["card"] } => { const s = plan(real(name)).run.find((d) => d.clause === clause)?.steps.find((x) => x.op === "create"); return { n: s?.amount, card: tokenCardOf(s!.token!).card }; };
  test.each<[string, number, unknown, Partial<DeckCard["card"]>]>([
    ["Whirler Rogue", 1, { fixed: 2 }, { name: THOPTER, typeLine: "Artifact Creature — Thopter", colors: [], power: "1", toughness: "1", keywords: ["flying"] }],
    ["Imperious Perfect", 2, { fixed: 1 }, { name: "Elf Warrior Token", typeLine: "Creature — Elf Warrior", colors: ["G"], power: "1", toughness: "1", keywords: [] }],
    ["Rampaging Baloths", 2, { fixed: 1 }, { name: "Beast Token", typeLine: "Creature — Beast", colors: ["G"], power: "4", toughness: "4" }],
    ["Maskwood Nexus", 2, { fixed: 1 }, { name: "Shapeshifter Token", colors: ["U"], power: "2", toughness: "2", keywords: ["changeling"] }],
  ])("%s #%i", (name, clause, n, card) => { const m = made(name, clause); expect(m.n).toEqual(n); expect(m.card).toMatchObject(card); });
  test("a changeling is every creature type to what hears it (CR 702.73a)", () => {
    const kind = (name: string): readonly string[] => tokenFacts([...kindsMade(plan(real(name)).run)][0]!).subtypes;
    expect(kind("Maskwood Nexus")).toEqual(expect.arrayContaining(["elf", "goblin"]));
    expect(kind("Whirler Rogue")).toEqual(["thopter"]);
  });
  test.each<[string, (s: Record<string, unknown>) => void]>([
    ["a keyword the engine does not know", (s) => { s.keyword = ["flying", "horsemanship"]; }], ["a token of an opponent", (s) => { s.control = "opp"; }], ["no power said", (s) => { s.stats = [{ metric: "toughness", op: "eq", value: 1 }]; }],
    ["two different tokens for one step", (s) => { if ((s.subtype as string) === "thopter" && twice.has(s)) s.colors = ["U"]; }],
    ["a legendary one", (s) => { s.supertypes = ["legendary"]; }], ["one of two types", (s) => { delete s.allTypes; s.type = ["artifact", "creature"]; }],
  ])("not where its record says %s", (_what, change) => {
    const dc = real("Whirler Rogue");
    for (const a of dc.tags!.abilities as never as { emits?: { verb: string; subject?: Record<string, unknown> }[] }[]) for (const e of [...(a.emits ?? [])]) if (e.verb === "create-token" && e.subject !== undefined) { const other = structuredClone(e); twice.add(other.subject!); a.emits!.push(other); change(e.subject); change(other.subject!); }
    expect(plan(dc).reasons.get(1)).toBe("action: create (E7a)");
  });
  test("Whirler Rogue enters: two Thopters, each made and each entering", () => {
    const deck = (): DeckCard[] => [...times(8, () => cheap("Whirler Rogue", 2)), ...dear(20), ...swamps(22)], ev = play(deck()), n = of(ev, EV_ENTERS, "Whirler Rogue").length;
    expect(n).toBeGreaterThan(40);
    expect([of(ev, EV_CREATE_TOKEN, THOPTER).length, of(ev, EV_ENTERS, THOPTER).length]).toEqual([2 * n, 2 * n]);
  });
});

describe("what hears a creature hears a token", () => {
  test("Whirler Rogue beside Mentor of the Meek: two triggers", () => {
    const ev = play([...times(8, () => cheap("Whirler Rogue", 2)), ...times(8, () => cheap("Mentor of the Meek")), ...dear(12), ...swamps(22)]);
    let want = 0;
    walk(ev, (e, out) => { if (e.kind === "emit" && e.event === EV_CREATE_TOKEN) want += out("Mentor of the Meek"); });
    expect(want).toBeGreaterThan(40);
    expect(fired(ev, "Mentor of the Meek#1", THOPTER)).toBe(want);
  });
  test("a power limit is asked of the token: Elemental Bond hears a 4/4 Beast and no Thopter", () => {
    const ev = play([...times(6, () => cheap("Whirler Rogue", 2)), ...times(6, () => cheap("Rampaging Baloths", 2)), ...times(6, () => cheap("Elemental Bond")), ...dear(8), ...forests(24)]);
    let want = 0;
    walk(ev, (e, out) => { if (e.kind === "emit" && e.event === EV_CREATE_TOKEN && e.card === "Beast Token") want += out("Elemental Bond"); });
    expect(want).toBeGreaterThan(20);
    expect([fired(ev, "Elemental Bond#1", "Beast Token"), fired(ev, "Elemental Bond#1", THOPTER)]).toEqual([want, 0]);
  });
  test("one or more: Marneus Calgar draws once for two Thopters made together", () => {
    const ev = play([...times(8, () => cheap("Whirler Rogue", 2)), ...times(8, () => cheap("Marneus Calgar")), ...dear(12), ...swamps(22)]);
    let want = 0;
    walk(ev, (e, out) => { if (e.kind === "step" && e.card === "create") want += out("Marneus Calgar"); });
    expect(want).toBeGreaterThan(40);
    expect(fired(ev, "Marneus Calgar#2", THOPTER) + fired(ev, "Marneus Calgar#2", "Astartes Warrior Token")).toBe(want);
  });
  test("a condition counts it, with its power: Colossal Majesty draws beside a 4/4 Beast token, and not beside Thopters", () => {
    const beasts = [...times(8, () => real("Rampaging Baloths", { manaCost: "{2}", manaValue: 2, power: "1" })), ...times(8, () => cheap("Colossal Majesty")), ...times(8, () => cheap("Whirler Rogue")), ...times(4, (i) => spell(9, `Dear ${i}`)), ...forests(22)], ev = play(beasts);
    // Each upkeep with a Majesty out: it draws exactly where a Beast token is.
    const seen = [0, 0];
    let up = false;
    walk(ev, (e, out, at) => {
      if (e.kind === "emit" && e.event === EV_ENTERS) up = false;
      if (e.kind !== "emit" || e.card !== "" || out("Colossal Majesty") === 0 || ev[at + 1] === undefined) return;
      const next = ev[at + 1]!;
      up = next.kind === "fire" && next.clause === "Colossal Majesty#1";
      if (up) { expect(out("Beast Token")).toBeGreaterThan(0); seen[1]!++; } else if (out("Beast Token") === 0 && out(THOPTER) > 0) seen[0]!++;
    });
    expect(Math.min(...seen)).toBeGreaterThan(10);
  });
});

describe("the numbers of our board count it", () => {
  test("Elvish Archdruid makes mana for each Elf token; a token that is no Elf counts for nothing", () => {
    const at: { trial: number; turn: number; units: number; elves: number; others: number }[] = [], ev: Trace[] = [], names = new Map<string, number>();
    const deck = [...times(6, () => cheap("Elvish Archdruid", 2)), ...times(6, () => cheap("Imperious Perfect", 2)), ...times(6, () => cheap("Whirler Rogue")), ...dear(10), ...forests(22)];
    let t = -1;
    simulateLegacy(deck, { answers: new Set(), protection: new Set(), trials: 60, turns: 8, seed: 5, holdUp: 0, mulligan: false, memoCheck: true, scalingLiteral: true,
      clauseTrace: (e) => { ev.push(e); if (e.trial !== t) { t = e.trial; names.clear(); } if (e.kind === "emit" && e.event === EV_ENTERS) names.set(e.card, (names.get(e.card) ?? 0) + 1); },
      scalingTrace: (e) => { if (e.kind === "board" && e.source === "Elvish Archdruid" && e.trial === t) at.push({ trial: e.trial, turn: e.turn, units: e.units, elves: ["Elvish Archdruid", "Imperious Perfect", "Elf Warrior Token"].reduce((n, k) => n + (names.get(k) ?? 0), 0), others: names.get(THOPTER) ?? 0 }); } });
    expect(at.filter((x) => x.elves > 3 && x.others > 0).length).toBeGreaterThan(20);
    for (const x of at) expect(x.units, `${x.trial}|${x.turn}`).toBe(x.elves);
  });
  test("a changeling token is an Elf: Maskwood Nexus's Shapeshifter counts for Elvish Archdruid (CR 702.73a)", () => {
    const names = new Map<string, number>(), at: { units: number; elves: number; born: number }[] = [];
    let t = -1;
    simulateLegacy([...times(6, () => cheap("Elvish Archdruid", 1)), ...times(8, () => cheap("Maskwood Nexus", 1)), ...dear(10), ...forests(24)], { answers: new Set(), protection: new Set(), trials: 60, turns: 8, seed: 5, holdUp: 0, mulligan: false, memoCheck: true, scalingLiteral: true,
      clauseTrace: (e) => { if (e.trial !== t) { t = e.trial; names.clear(); } if (e.kind === "emit" && e.event === EV_ENTERS) names.set(e.card, (names.get(e.card) ?? 0) + 1); },
      scalingTrace: (e) => { const born = names.get("Shapeshifter Token") ?? 0; if (e.kind === "board" && e.source === "Elvish Archdruid" && e.trial === t) at.push({ units: e.units, elves: (names.get("Elvish Archdruid") ?? 0) + born, born }); } });
    expect(at.filter((x) => x.born > 0).length).toBeGreaterThan(20);
    for (const x of at) expect(x.units).toBe(x.elves);
  });
  test("the greatest power is a token's: Rishkar's Expertise draws four with a 4/4 Beast out", () => {
    const ev = play([...times(8, () => real("Rampaging Baloths", { manaCost: "{2}", manaValue: 2, power: "1" })), ...times(8, () => cheap("Rishkar's Expertise", 4)), ...dear(10), ...forests(24)]);
    let n = 0;
    walk(ev, (e, out, at) => {
      if (e.kind !== "emit" || e.event !== EV_CAST || e.card !== "Rishkar's Expertise") return;
      const drew = upTo(ev, at, (x) => x.trial !== e.trial || x.turn !== e.turn || (x.kind === "emit" && x.event !== EV_DRAW)).rest.filter((x) => x.kind === "emit" && x.event === EV_DRAW).length;
      if (out("Beast Token") > 0) { n++; expect(drew).toBe(4); }
    });
    expect(n).toBeGreaterThan(5);
  });
  test("a counter for each creature is put on each token too: Cathars' Crusade", () => {
    const ev = play([...times(8, () => cheap("Whirler Rogue", 2)), ...times(6, () => cheap("Cathars' Crusade")), ...dear(14), ...swamps(22)]);
    let n = 0;
    walk(ev, (e, out, at) => {
      if (e.kind !== "step" || e.clause !== "Cathars' Crusade#1") return;
      expect(upTo(ev, at, (x) => x.kind !== "emit" || x.event !== EV_COUNTER_ADDED).rest.filter((x) => x.card === THOPTER)).toHaveLength(out(THOPTER));
      if (out(THOPTER) > 0) n++;
    });
    expect(n).toBeGreaterThan(20);
  });
});

describe("a token is given up before a card", () => {
  const chef = (more: DeckCard[]): DeckCard[] => [...times(8, () => cheap("Whirler Rogue", 2)), ...times(6, () => real("Dockside Chef")), ...more, ...swamps(24)];
  test("Dockside Chef eats a Thopter and no card of the deck; the graveyard is unchanged", () => {
    const ev = play(chef(dear(12))), gone = of(ev, EV_SACRIFICE);
    expect(gone.length).toBeGreaterThan(40);
    walk(ev, (e, out) => { if (e.kind === "emit" && e.event === EV_SACRIFICE && out(THOPTER) > 0) expect(e.card).toBe(THOPTER); });
    for (const g of gone.filter((e) => e.card === THOPTER)) {
      const next = ev.slice(ev.indexOf(g)).filter((e) => e.kind === "emit").slice(0, 3);
      expect(next.map((e) => [e.event, e.card])).toEqual([[EV_SACRIFICE, THOPTER], [EV_LEAVES, THOPTER], [EV_DIES, THOPTER]]);
      expect(new Set([...next.map((e) => e.gy), ev[ev.indexOf(g) - 1]!.gy]).size).toBe(1);
    }
    // With cards in the hand too, where a real card would be kept.
    expect(gone.filter((e) => e.card === THOPTER && e.hand > 2).length).toBeGreaterThan(10);
  });
  test("a creature dies: Moldervine Reclamation hears the token, Grim Haruspex (nontoken) does not", () => {
    const ev = play(chef([...times(5, () => cheap("Moldervine Reclamation")), ...times(5, () => cheap("Grim Haruspex")), ...times(2, (i) => spell(9, `Dear ${i}`))]));
    let want = 0, near = 0;
    walk(ev, (e, out) => { if (e.kind === "emit" && e.event === EV_DIES && e.card === THOPTER) { want += out("Moldervine Reclamation"); near += out("Grim Haruspex"); } });
    expect(Math.min(want, near)).toBeGreaterThan(20);
    expect([fired(ev, "Moldervine Reclamation#1", THOPTER), fired(ev, "Grim Haruspex#2", THOPTER)]).toEqual([want, 0]);
  });
  const dispute = (more: DeckCard[]): DeckCard[] => [...times(5, () => cheap("Whirler Rogue")), ...times(5, () => cheap("Rapacious Dragon")), ...times(10, () => cheap("Deadly Dispute")), ...more, ...swamps(20)];
  test("Deadly Dispute: another token first, then a Treasure, then a card by the old rules", () => {
    const ev = play(dispute([...times(6, (i) => spell(1, `Bear ${i}`)), ...times(4, (i) => spell(9, `Dear ${i}`))]), { trials: 100 });
    const seen = { thopter: 0, treasure: 0, card: 0 };
    walk(ev, (e, out, at) => {
      if (e.kind !== "emit" || e.event !== EV_SACRIFICE) return;
      // The cost is paid as the spell is cast: its cast event is the next one but the death's own.
      if (after(ev, at, (x) => x.kind === "emit" && x.event !== EV_LEAVES && x.event !== EV_DIES)?.card !== "Deadly Dispute") return;
      const best = out(THOPTER) > 0 ? THOPTER : out("Treasure Token") > 0 ? "Treasure Token" : undefined;
      if (best === undefined) { expect(e.card).not.toMatch(/Token$/); seen.card++; } else { expect(e.card).toBe(best); if (best === THOPTER) seen.thopter++; else seen.treasure++; }
    });
    expect(Math.min(seen.thopter, seen.treasure, seen.card), JSON.stringify(seen)).toBeGreaterThan(5);
  });
  test("a cost no card of the deck can pay is no longer hopeless when a token can: Dockside Chef and Village Rites with no fodder", () => {
    const lib = (four: () => DeckCard): DeckCard[] => [...times(8, four), ...times(6, () => real("Dockside Chef", { typeLine: "Enchantment" })), ...times(8, () => real("Village Rites")), ...dear(6), ...swamps(24)];
    const ev = play(lib(() => real("Whirler Rogue", { manaCost: "{4}", manaValue: 4 })));
    expect(of(ev, EV_CAST, "Village Rites").length).toBeGreaterThan(10);
    expect(ev.some((e) => e.kind === "step" && e.clause === "Dockside Chef#1")).toBe(true);
    // A Rogue that makes no Thopter in its place.
    const none = play(lib(() => ({ ...real("Whirler Rogue", { manaCost: "{4}", manaValue: 4, oracleText: "" }), tags: null })));
    expect(of(none, EV_CAST, "Village Rites")).toHaveLength(0);
  });
  test("a held Counterspell stays payable: the token that feeds its mana and the Treasure that is its mana are not given up", () => {
    // `extraCheck` throws where a cost took the answer's mana; here the cost has to be left unpaid at times and paid at others.
    const deck = [...times(5, () => cheap("Whirler Rogue")), ...times(6, () => cheap("Rapacious Dragon")), ...times(8, () => cheap("Deadly Dispute")), ...times(8, () => real("Counterspell")), ...times(4, () => cheap("Elvish Archdruid", 2)), ...times(4, () => cheap("Imperious Perfect", 2)), ...swamps(20)];
    const at = new Map<string, boolean>(), ev = play(deck, { holdUp: "held", answers: new Set(["Counterspell"]), trials: 100, holdTrace: (g) => at.set(`${g.trial}|${g.turn}`, g.under) });
    expect(of(ev, EV_CAST, "Deadly Dispute").length).toBeGreaterThan(20);
    expect([...at.values()].filter((x) => !x).length).toBeGreaterThan(20);
  });
  test("a Treasure offered for the mana is not also the mana kept: none is cracked for nothing beside a held answer only it can pay", () => {
    const deck = [...times(8, () => cheap("Greedy Freebooter")), ...times(4, () => cheap("Rapacious Dragon", 2)), ...times(10, () => cheap("Deadly Dispute")), ...times(10, () => real("Counterspell", { manaCost: "{U}", manaValue: 1 })), ...times(6, (i) => spell(1, `Bear ${i}`)), ...swamps(22)];
    const was = tokenCheck.idle, ev = play(deck, { holdUp: "held", answers: new Set(["Counterspell"]), trials: 100 });
    expect(of(ev, EV_SACRIFICE, "Treasure Token").length).toBeGreaterThan(20);
    expect(tokenCheck.idle - was).toBe(0);
  });
  test("a Treasure pays for the mana and another is given up: with all of them offered nothing would be left for that", () => {
    const deck = [...times(10, () => real("Rapacious Dragon", { typeLine: "Enchantment", manaCost: "{2}", manaValue: 2 })), ...times(12, () => cheap("Deadly Dispute")), ...times(16, (i) => spell(9, `Dear ${i}`, "Enchantment")), ...swamps(20)], was = tokenCheck.waiting, ev = play(deck);
    let both = 0;
    for (const [i, e] of ev.entries()) if (e.kind === "emit" && e.event === EV_CAST && e.card === "Deadly Dispute" && ev.slice(Math.max(0, i - 6), i).filter((x) => x.kind === "emit" && x.event === EV_SACRIFICE && x.card === "Treasure Token").length === 2) both++;
    expect(both).toBeGreaterThan(5);
    expect(tokenCheck.waiting - was).toBe(0);
  });
  test("an Elf token whose mana the held answer needs is not given up: Elvish Archdruid", () => {
    const deck = [...times(8, () => cheap("Elvish Archdruid")), ...times(8, () => cheap("Imperious Perfect")), ...times(8, () => cheap("Deadly Dispute")), ...times(8, () => real("Counterspell", { manaCost: "{5}{G}", manaValue: 6 })), ...forests(16)];
    // `extraCheck` throws where the cost took it.
    const ev = play(deck, { holdUp: "held", answers: new Set(["Counterspell"]), trials: 100, scalingLiteral: true });
    expect(of(ev, EV_SACRIFICE, "Elf Warrior Token").length).toBeGreaterThan(20);
  });
});

test("a keeper of mana that enters as a token leaves makes a new board, though as many permanents are out as before", () => {
  // The board a deck with a keeper asks is known by its number of permanents; `boardMemoCheck` throws where one made without the keeper is asked again. Upwelling, made to sacrifice a creature as it enters.
  const upwelling = (): DeckCard => {
    const d = cheap("Smothering Abomination"), u = structuredClone(d.tags!.units![0]!) as unknown as { clause: number; trigger: unknown };
    u.clause = 1;
    u.trigger = { events: ["enters"], self: true, actor: "you" };
    d.card = { ...d.card, name: "Upwelling", typeLine: "Enchantment", keywords: [], oracleText: "Players don't lose unspent mana as steps and phases end." } as never;
    d.tags = { ...d.tags!, units: [u] } as never;
    return d;
  };
  boardMemoCheck.on = true;
  try {
    const ev = play([...times(8, upwelling), ...times(10, () => cheap("Raise the Alarm")), ...times(6, (i) => spell(1, `Bear ${i}`)), ...dear(4), ...swamps(22)], { trials: 100 });
    expect(of(ev, EV_SACRIFICE, "Soldier Token").length).toBeGreaterThan(20);
  } finally { boardMemoCheck.on = false; }
});

test("two creatures are two, also where a Treasure pays: the look beside a held answer names a Thopter and the Elf that feeds its mana, not one Thopter twice", () => {
  // `extraCheck` throws where the look took one token for both and the payment the Elf.
  const deck = [...times(8, () => cheap("Bankrupt in Blood")), ...times(5, () => cheap("Thopter Shop")), ...times(6, () => cheap("Elvish Archdruid")), ...times(6, () => cheap("Imperious Perfect")), ...times(6, () => cheap("Rapacious Dragon")), ...times(8, () => real("Counterspell", { manaCost: "{4}{G}", manaValue: 5 })), ...forests(16)];
  const ev = play(deck, { holdUp: "held", answers: new Set(["Counterspell"]), trials: 200, turns: 9, scalingLiteral: true });
  expect(of(ev, EV_CAST, "Bankrupt in Blood").length).toBeGreaterThan(20);
});

describe("the order tokens are given up in", () => {
  /** What each Deadly Dispute was paid with (an artifact or a creature), and what was out before. */
  const sacs = (deck: DeckCard[], see: (took: string, out: (n: string) => number) => void, trials = 100): void => {
    const ev = play([...deck, ...times(10, () => cheap("Deadly Dispute")), ...swamps(20)], { trials, scalingLiteral: true });
    // The cost is paid as the spell is cast: its cast event is the next one but the death's own. A Treasure that pays mana is none of them.
    walk(ev, (e, out, at) => { if (e.kind === "emit" && e.event === EV_SACRIFICE && !cracked(ev, at) && after(ev, at, (x) => x.kind === "emit" && x.event !== EV_LEAVES && x.event !== EV_DIES)?.card === "Deadly Dispute") see(e.card, out); });
  };
  test("where no payoff reads or hears them: Food, then a creature token, then a Clue, then a Treasure, then a card", () => {
    const order = ["Food Token", THOPTER, "Clue Token", "Treasure Token"], seen = new Map<string, number>();
    sacs([...times(2, () => cheap("Killer Service")), ...times(3, () => cheap("Whirler Rogue")), ...times(8, () => cheap("Thraben Inspector")), ...times(8, () => cheap("Rapacious Dragon"))], (took, out) => {
      const first = order.find((n) => out(n) > 0);
      if (first !== undefined) expect(took).toBe(first); else expect(took).not.toMatch(/Token$/);
      // The next in the order was there to be taken: each step of it is seen.
      for (const [i, n] of order.entries()) if (took === n && order.slice(i + 1).some((k) => out(k) > 0)) seen.set(n, (seen.get(n) ?? 0) + 1);
      if (first === undefined) seen.set("card", (seen.get("card") ?? 0) + 1);
    }, 400);
    for (const n of ["Food Token", THOPTER, "Clue Token", "card"]) expect(seen.get(n) ?? 0, n).toBeGreaterThan(5);
  });
  test("of creature tokens the smallest, though it is the younger; its counters count", () => {
    let small = 0;
    const big = (): DeckCard[] => [...times(8, () => real("Rampaging Baloths", { manaCost: "{1}", manaValue: 1, typeLine: "Enchantment" })), ...times(8, () => real("Whirler Rogue", { manaCost: "{1}", manaValue: 1, typeLine: "Enchantment" }))];
    sacs(big(), (took, out) => { if (out(THOPTER) > 0 && out("Beast Token") > 0) { small++; expect(took).toBe(THOPTER); } });
    expect(small).toBeGreaterThan(20);
    // With Cathars' Crusade a Thopter can outgrow a Beast that came later, and then the Beast goes; `extraCheck` holds each choice to the powers of that moment.
    let grown = 0;
    sacs([...big(), ...times(6, () => cheap("Cathars' Crusade"))], (took, out) => { if (out(THOPTER) > 0 && out("Beast Token") > 0 && took === "Beast Token") grown++; });
    expect(grown).toBeGreaterThan(5);
  });
  const food = (): DeckCard[] => times(5, () => cheap("Killer Service")), thopters = (): DeckCard[] => times(6, () => cheap("Whirler Rogue"));
  test("a payoff first: with Moldervine Reclamation out (a creature dies) a Thopter goes before a Food, and without it the Food", () => {
    const seen = { payoff: 0, none: 0 };
    sacs([...food(), ...thopters(), ...times(4, () => cheap("Moldervine Reclamation"))], (took, out) => {
      if (out("Food Token") === 0 || out(THOPTER) === 0) return;
      const pays = out("Moldervine Reclamation") > 0;
      expect(took).toBe(pays ? THOPTER : "Food Token");
      seen[pays ? "payoff" : "none"]++;
    });
    expect(Math.min(seen.payoff, seen.none), JSON.stringify(seen)).toBeGreaterThan(5);
  });
  test("a payoff that is spent for the turn is none: Thopter Shop (once each turn)", () => {
    const seen = { open: 0, spent: 0 };
    let turn = "", fires = 0;
    const ev = play([...food(), ...thopters(), ...times(4, () => cheap("Thopter Shop")), ...times(12, () => cheap("Deadly Dispute")), ...swamps(20)], { trials: 100 });
    walk(ev, (e, out, at) => {
      if (`${e.trial}|${e.turn}` !== turn) { turn = `${e.trial}|${e.turn}`; fires = 0; }
      if (e.kind === "fire" && e.clause!.startsWith("Thopter Shop#")) fires++;
      if (e.kind !== "emit" || e.event !== EV_SACRIFICE || after(ev, at, (x) => x.kind === "emit" && x.event !== EV_LEAVES && x.event !== EV_DIES)?.card !== "Deadly Dispute" || out("Food Token") === 0 || out(THOPTER) === 0 || out("Thopter Shop") !== 1) return;
      expect(e.card).toBe(fires === 0 ? THOPTER : "Food Token");
      seen[fires === 0 ? "open" : "spent"]++;
    });
    expect(Math.min(seen.open, seen.spent), JSON.stringify(seen)).toBeGreaterThan(5);
  });
  const quietly = (n: string): DeckCard => real(n, { manaCost: "{1}", manaValue: 1, typeLine: "Enchantment" });
  /** With both kinds out, what each Deadly Dispute took, by whether `payoffs` were all out. */
  const either = (a: string, b: string, payoffs: string[], deck: DeckCard[], take: string | RegExp, without: string): void => {
    const seen = { payoff: 0, none: 0 };
    sacs(deck, (took, out) => {
      if (out(a) === 0 || out(b) === 0) return;
      const all = payoffs.every((p) => out(p) > 0);
      if (!all && payoffs.length > 1) return;
      expect(took).toMatch(all ? take : without);
      seen[all ? "payoff" : "none"]++;
    });
    expect(seen.payoff, JSON.stringify(seen)).toBeGreaterThan(5);
    if (payoffs.length === 1) expect(seen.none, JSON.stringify(seen)).toBeGreaterThan(5);
  };
  const soldiers = (): DeckCard[] => times(6, () => cheap("Raise the Alarm"));
  test("a sacrifice is heard as one: Smothering Abomination draws for a creature and for no Food", () => either("Food Token", THOPTER, ["Smothering Abomination"], [...food(), ...thopters(), ...times(4, () => cheap("Smothering Abomination"))], THOPTER, "Food Token"));
  test("and a creature that leaves: Flaming Fist Officer", () => either("Food Token", THOPTER, ["Flaming Fist Officer"], [...food(), ...thopters(), ...times(4, () => cheap("Flaming Fist Officer"))], THOPTER, "Food Token"));
  test("a card is worth more than a counter and a life: Moldervine Reclamation (a creature dies) over Moonstone Eulogist (an artifact is sacrificed), though there are two of these", () => {
    either("Food Token", "Soldier Token", ["Moldervine Reclamation", "Moonstone Eulogist"], [...food(), ...soldiers(), ...times(3, () => cheap("Moldervine Reclamation")), ...times(6, () => cheap("Moonstone Eulogist"))], "Soldier Token", "");
  });
  test("a look that takes a card is worth as much as a draw: Moldervine Reclamation with its draw a look, over Moonstone Eulogist", () => {
    const looks = (): DeckCard => { const d = cheap("Moldervine Reclamation"); for (const u of d.tags!.units as never as { steps: object[] }[]) u.steps = u.steps.map((x) => ((x as { op: string }).op === "draw" ? { op: "put", from: "library", to: "hand", look: { n: 2, how: "look", takes: [{ n: 1 }], rest: "bottom" } } : x)); return d; };
    let seen = 0;
    sacs([...food(), ...soldiers(), ...times(4, looks), ...times(6, () => cheap("Moonstone Eulogist"))], (took, out) => { if (["Food Token", "Soldier Token", "Moldervine Reclamation", "Moonstone Eulogist"].every((x) => out(x) > 0)) { seen++; expect(took).toBe("Soldier Token"); } }, 15);
    expect(seen).toBeGreaterThan(5);
  });
  test("a token is worth a card, and two cards are worth more: Camellia, the Seedmiser (a Squirrel for a Food) and Moldervine Reclamation", () => {
    const camellia = (vine: () => DeckCard): DeckCard[] => [...food(), ...soldiers(), ...times(1, () => cheap("Camellia, the Seedmiser")), ...times(1, vine)];
    const two = (): DeckCard => { const d = cheap("Moldervine Reclamation"); for (const u of d.tags!.units as never as { steps: { op: string; amount?: unknown }[] }[]) for (const s of u.steps) if (s.op === "draw") s.amount = { fixed: 2 }; return d; };
    // One card against one token is a tie (the life of the same trigger adds nothing), so the Food goes, as it would with neither.
    either("Food Token", "Soldier Token", ["Camellia, the Seedmiser", "Moldervine Reclamation"], camellia(() => cheap("Moldervine Reclamation")), "Food Token", "");
    either("Food Token", "Soldier Token", ["Camellia, the Seedmiser", "Moldervine Reclamation"], camellia(two), /^(Soldier|Squirrel) Token$/, "");
  });
  test("a sacrifice that is an effect keeps the order: Smothering Abomination's upkeep takes the 1/1 and not the older 4/4", () => {
    const ev = play([...times(8, () => quietly("Rampaging Baloths")), ...times(6, () => quietly("Whirler Rogue")), ...times(6, () => cheap("Smothering Abomination")), ...forests(20)], { trials: 100 });
    let both = 0;
    walk(ev, (e, out, at) => {
      if (e.kind !== "step" || !e.clause!.startsWith("Smothering Abomination#3") || out(THOPTER) === 0 || out("Beast Token") === 0) return;
      expect(ev[at + 1]).toMatchObject({ kind: "emit", event: EV_SACRIFICE, card: THOPTER });
      both++;
    });
    expect(both).toBeGreaterThan(5);
  });
  /** The two tokens each use of Sai's "{1}{U}, Sacrifice two artifacts" took, with what was out before. */
  const pairs = (deck: DeckCard[], see: (took: string[], before: (n: string) => number, e: Trace) => void): void => {
    let last: { card: string; out: Map<string, number> }[] = [];
    walk(play([...deck, ...times(6, () => cheap("Sai, Master Thopterist")), ...times(20, () => land("Island", "U"))], { trials: 100 }), (e, out) => {
      if (e.kind === "emit" && e.event === EV_SACRIFICE) last.push({ card: e.card, out: new Map(["Food Token", "Clue Token", THOPTER, "Thopter Shop", "Vengeful Townsfolk", "Dina, Essence Brewer"].map((n) => [n, out(n)])) });
      if (e.kind !== "step" || !e.clause!.startsWith("Sai, Master Thopterist#2")) return;
      const two = last.slice(-2);
      last = [];
      see(two.map((x) => x.card), (n) => two[0]!.out.get(n)!, e);
    });
  };
  test("one cost of two takes two tokens and not one twice: Sai and the Clues of two Inspectors", () => {
    let n = 0;
    pairs(times(8, () => cheap("Thraben Inspector")), (took, before) => { if (before("Clue Token") >= 2) { n++; expect(took).toEqual(["Clue Token", "Clue Token"]); } });
    expect(n).toBeGreaterThan(5);
  });
  test("and a payoff that comes once is counted once: beside Thopter Shop (once each turn) one Thopter goes, and then a Food", () => {
    let n = 0, turn = "";
    pairs([...food(), ...thopters(), ...times(5, () => cheap("Thopter Shop"))], (took, before, e) => {
      const first = turn !== `${e.trial}|${e.turn}`;
      turn = `${e.trial}|${e.turn}`;
      if (!first || before("Thopter Shop") === 0 || before(THOPTER) < 2 || before("Food Token") === 0) return;
      n++;
      expect(took).toEqual([THOPTER, "Food Token"]);
    });
    expect(n).toBeGreaterThan(5);
  });
  test("a trigger of the whole batch alone, and one that is once a turn alone: Vengeful Townsfolk, and Dina, Essence Brewer", () => {
    let folk = 0, dina = 0;
    pairs([...food(), ...thopters(), ...times(5, () => cheap("Vengeful Townsfolk"))], (took, before) => {
      if (before("Vengeful Townsfolk") === 0 || before(THOPTER) < 2 || before("Food Token") === 0) return;
      folk++;
      expect(took).toEqual([THOPTER, "Food Token"]);
    });
    let turn = "";
    pairs([...food(), ...thopters(), ...times(5, () => cheap("Dina, Essence Brewer"))], (took, before, e) => {
      const first = turn !== `${e.trial}|${e.turn}`;
      turn = `${e.trial}|${e.turn}`;
      if (!first || before("Dina, Essence Brewer") === 0 || before(THOPTER) < 2 || before("Food Token") === 0) return;
      dina++;
      expect(took).toEqual([THOPTER, "Food Token"]);
    });
    expect(Math.min(folk, dina), `${folk} ${dina}`).toBeGreaterThan(5);
  });
  /** Decks with Kels, Fight Fixer ("whenever you sacrifice a creature, you may pay {U/B}. If you do, draw a card"), Foods and Soldiers: each sacrifice with a Kels and both kinds out, and whether a Kels was paid for it, by the cost `by` that asked. */
  const kels = (more: DeckCard[], by: RegExp, see: (took: string, paid: number, asked: number, out: (n: string) => number) => void): void => {
    const ev = play([...times(4, () => cheap("Kels, Fight Fixer")), ...food(), ...soldiers(), ...more, ...dear(4), ...swamps(22)], { trials: 150, turns: 9 });
    walk(ev, (e, out, at) => {
      if (e.kind !== "emit" || e.event !== EV_SACRIFICE || out("Kels, Fight Fixer") === 0 || out("Food Token") === 0 || out("Soldier Token") === 0) return;
      // Up to the draw of the spell or the ability that asked: the triggers resolve above it.
      const { rest, end } = upTo(ev, at, (x) => x.trial !== e.trial || (x.kind === "emit" && x.event === EV_SACRIFICE) || (x.kind === "step" && by.test(x.clause!)));
      if (end?.kind !== "step") return;
      const pays = rest.filter((x) => x.kind === "pay" && x.clause === "Kels, Fight Fixer#2");
      see(e.card, pays.filter((x) => x.event === 1).length, pays.length, out);
    });
  };
  test("a payoff that costs mana counts only where the mana is there: Kels, Fight Fixer and Deadly Dispute", () => {
    const seen = { paid: 0, not: 0 };
    kels(times(8, () => cheap("Deadly Dispute")), /^Deadly Dispute#/, (took, paid, asked) => {
      if (took === "Soldier Token") { expect(asked).toBeGreaterThan(0); expect(paid).toBeGreaterThan(0); seen.paid++; } else { expect(took).toBe("Food Token"); expect(paid).toBe(0); seen.not++; }
    });
    expect(Math.min(seen.paid, seen.not), JSON.stringify(seen)).toBeGreaterThan(5);
  });
  test("payoffs that ask for the same mana count as far as it goes: Tablets of Epityr (an artifact, {1}: a life) for a Food against Flaming Fist Officers (a creature: a counter) for a Soldier", () => {
    const seen = { food: 0, short: 0 };
    let asked: { food: boolean; officers: number; tablets: number; paid: number } | undefined;
    // A Food goes only where at least as many Tablets are then paid as there are Officers.
    const close = (): void => {
      if (asked === undefined) return;
      if (asked.food) { expect(asked.paid).toBeGreaterThanOrEqual(asked.officers); seen.food++; } else if (asked.tablets >= asked.officers) seen.short++;
      asked = undefined;
    };
    const ev = play([...food(), ...soldiers(), ...times(8, () => cheap("Tablet of Epityr")), ...times(5, () => cheap("Flaming Fist Officer")), ...times(8, () => cheap("Deadly Dispute")), ...dear(4), ...swamps(22)], { trials: 150, turns: 9 });
    walk(ev, (e, out, at) => {
      if (e.kind === "emit" && e.event === EV_SACRIFICE) {
        close();
        if (cracked(ev, at)) return;
        if (out("Food Token") > 0 && out("Soldier Token") > 0 && out("Flaming Fist Officer") > 1 && out("Tablet of Epityr") > 1) asked = { food: e.card === "Food Token", officers: out("Flaming Fist Officer"), tablets: out("Tablet of Epityr"), paid: 0 };
      } else if (e.kind === "pay" && e.event === 1 && asked !== undefined) asked.paid++;
      else if (e.kind === "step" && /^Deadly Dispute#/.test(e.clause!)) close();
    });
    expect(Math.min(seen.food, seen.short), JSON.stringify(seen)).toBeGreaterThan(3);
  });
  test("a payment that sets off another is the last one counted on: the life of a Tablet has Dawn of Hope ask for {2}, so two Tablets are worth no more than one", () => {
    // `extraCheck` throws where a payment that was counted on is not made.
    let one = 0;
    const ev = play([...food(), ...soldiers(), ...times(8, () => cheap("Tablet of Epityr")), ...times(5, () => cheap("Flaming Fist Officer")), ...times(4, () => cheap("Dawn of Hope")), ...times(8, () => cheap("Deadly Dispute")), ...dear(4), ...swamps(22)], { trials: 150, turns: 9 });
    walk(ev, (e, out, at) => {
      if (cracked(ev, at) || e.kind !== "emit" || e.event !== EV_SACRIFICE || out("Food Token") === 0 || out("Soldier Token") === 0 || out("Dawn of Hope") === 0 || out("Flaming Fist Officer") < 2 || out("Tablet of Epityr") < 2) return;
      expect(e.card).not.toBe("Food Token");
      if (e.card === "Soldier Token") one++;
    });
    expect(one).toBeGreaterThan(5);
  });
  test("while mana is kept for an answer a payoff that costs mana is not counted on: the payment takes the Food the look before it named", () => {
    // A Counterspell in hand and payable as the turn before ended, and as this one did, was kept for all through this one. A deck with no answer keeps nothing.
    const run = (answers: string[]): { food: number; soldier: number } => {
      const kept = new Set<string>(), seen = { food: 0, soldier: 0 };
      const deck = [...times(4, () => cheap("Kels, Fight Fixer")), ...food(), ...soldiers(), ...times(8, () => cheap("Deadly Dispute")), ...times(8, () => real("Counterspell", { manaCost: "{B}", manaValue: 1 })), ...dear(4), ...swamps(22)];
      const ev = play(deck, { holdUp: "held", answers: new Set(answers), trials: 150, turns: 9, holdTrace: (g) => { if (!g.under && g.heldInstants.length > 0) kept.add(`${g.trial}|${g.turn}`); } });
      walk(ev, (e, out) => {
        if (e.kind !== "emit" || e.event !== EV_SACRIFICE || out("Kels, Fight Fixer") === 0 || out("Food Token") === 0 || out("Soldier Token") === 0 || (answers.length > 0 && ![e.turn - 1, e.turn].every((n) => kept.has(`${e.trial}|${n}`)))) return;
        if (e.card === "Food Token") seen.food++; else if (e.card === "Soldier Token") seen.soldier++;
      });
      return seen;
    };
    const kept = run(["Counterspell"]);
    expect(kept.food, JSON.stringify(kept)).toBeGreaterThan(5);
    expect(kept.soldier, JSON.stringify(kept)).toBe(0);
    expect(run([]).soldier).toBeGreaterThan(5);
  });
  test("then what is read stays: the 4/4 Beast goes before the 1/1 Elf beside Elvish Archdruid, and after it without", () => {
    const seen = { druid: 0, none: 0 };
    sacs([...times(6, () => quietly("Rampaging Baloths")), ...times(6, () => cheap("Imperious Perfect")), ...times(3, () => cheap("Elvish Archdruid")), ...forests(10)], (took, out) => {
      if (out("Beast Token") === 0 || out("Elf Warrior Token") === 0) return;
      const druid = out("Elvish Archdruid") > 0;
      expect(took).toBe(druid ? "Beast Token" : "Elf Warrior Token");
      seen[druid ? "druid" : "none"]++;
    });
    expect(Math.min(seen.druid, seen.none), JSON.stringify(seen)).toBeGreaterThan(5);
  });
  test("the one token a condition needs stays: Colossal Majesty keeps the only 4/4, and not one of two", () => {
    const seen = { only: 0, spare: 0, none: 0 };
    sacs([...times(4, () => quietly("Rampaging Baloths")), ...times(8, () => cheap("Thraben Inspector")), ...times(4, () => cheap("Colossal Majesty"))], (took, out) => {
      const beasts = out("Beast Token");
      if (beasts === 0 || out("Clue Token") === 0) return;
      const which = out("Colossal Majesty") === 0 ? "none" : beasts === 1 ? "only" : "spare";
      expect(took).toBe(which === "only" ? "Clue Token" : "Beast Token");
      seen[which]++;
    });
    expect(Math.min(seen.only, seen.spare, seen.none), JSON.stringify(seen)).toBeGreaterThan(5);
  });
  test("and the greatest power, while a card in the hand counts it: Rishkar's Expertise", () => {
    const drawn = { held: 0 };
    let t = -1, held = false;
    const ev = play([...times(4, () => quietly("Rampaging Baloths")), ...times(8, () => cheap("Thraben Inspector")), ...times(4, () => cheap("Rishkar's Expertise", 9)), ...times(10, () => cheap("Deadly Dispute")), ...swamps(20)], { trials: 100, turns: 7 });
    walk(ev, (e, out, at) => {
      if (e.trial !== t) { t = e.trial; held = false; }
      if (e.kind === "emit" && e.event === EV_DRAW && e.card === "Rishkar's Expertise") held = true;
      if (e.card === "Rishkar's Expertise" && (e.kind === "discard" || (e.kind === "emit" && e.event !== EV_DRAW))) held = false;
      if (!held || e.kind !== "emit" || e.event !== EV_SACRIFICE || after(ev, at, (x) => x.kind === "emit" && x.event !== EV_LEAVES && x.event !== EV_DIES)?.card !== "Deadly Dispute" || out("Beast Token") !== 1 || out("Clue Token") === 0) return;
      drawn.held++;
      expect(e.card).toBe("Clue Token");
    });
    expect(drawn.held).toBeGreaterThan(5);
  });
});

test("among tokens of one power the oldest goes, whatever its name: Thopters and Soldiers", () => {
  const queue: string[] = [], seen = new Map<string, number>();
  let t = -1;
  const ev = play([...times(6, () => real("Whirler Rogue", { manaCost: "{1}", manaValue: 1, typeLine: "Enchantment" })), ...times(6, () => cheap("Raise the Alarm")), ...times(10, () => cheap("Deadly Dispute")), ...swamps(20)], { trials: 100 });
  walk(ev, (e) => {
    if (e.trial !== t) { t = e.trial; queue.length = 0; }
    if (e.kind !== "emit" || (e.card !== THOPTER && e.card !== "Soldier Token")) return;
    if (e.event === EV_ENTERS) queue.push(e.card);
    if (e.event !== EV_SACRIFICE) return;
    if (new Set(queue).size === 2) seen.set(e.card, (seen.get(e.card) ?? 0) + 1);
    expect(e.card).toBe(queue.shift());
  });
  expect(Math.min(seen.get(THOPTER) ?? 0, seen.get("Soldier Token") ?? 0)).toBeGreaterThan(5);
});

describe("a loop ends", () => {
  const alarm = (more: DeckCard[]): DeckCard[] => [...more, ...times(8, () => cheap("Raise the Alarm")), ...dear(8), ...forests(24)];
  const loop = (more: DeckCard[]): { ev: Trace[]; declined: number } => { const was = tokenCheck.declined; Object.assign(tokenCheck.most, { run: 0, board: 0 }); const ev = play(alarm(more)); return { ev, declined: tokenCheck.declined - was }; };
  test.each<[string, () => DeckCard[]]>([
    ["Cathars' Crusade and Scurry Oak", () => [...times(6, () => cheap("Cathars' Crusade")), ...times(6, () => cheap("Scurry Oak"))]],
    ["Cathars' Crusade and Herd Baloth", () => [...times(6, () => cheap("Cathars' Crusade")), ...times(6, () => cheap("Herd Baloth"))]],
    ["both, one of each", () => [cheap("Cathars' Crusade"), cheap("Scurry Oak"), cheap("Herd Baloth")]],
    ["through life: Ajani's Welcome, Archangel of Thune and Scurry Oak", () => [...times(6, () => cheap("Ajani's Welcome")), ...times(6, () => cheap("Archangel of Thune")), ...times(6, () => cheap("Scurry Oak"))]],
  ])("%s", (_what, more) => {
    const { ev, declined } = loop(more());
    expect(declined).toBeGreaterThan(5);
    expect(tokenCheck.most.run).toBeLessThan(TOKEN_RUN + 5);
    expect(tokenCheck.most.board).toBeLessThan(TOKEN_BOARD + 5);
    // It ran for a while before it was stopped, and the game went on after.
    const by = new Map<string, number>();
    for (const e of of(ev, EV_CREATE_TOKEN)) by.set(`${e.trial}|${e.turn}`, (by.get(`${e.trial}|${e.turn}`) ?? 0) + 1);
    const [at] = [...by].find(([, n]) => n > 20)!, [trial, turn] = at.split("|").map(Number);
    expect(turn === 8 || ev.some((e) => e.trial === trial && e.turn > turn!)).toBe(true);
  });
  test("an ordinary turn is not stopped: many makers and no loop", () => {
    const { ev, declined } = loop([...times(8, () => cheap("Whirler Rogue")), ...times(6, () => cheap("Cathars' Crusade"))]);
    expect(of(ev, EV_CREATE_TOKEN).length).toBeGreaterThan(200);
    expect(declined).toBe(0);
  });
  test("and the count begins again with each priority: a game may make more than one priority may", () => {
    const was = tokenCheck.declined, ev = play([...times(5, () => cheap("Kinbinding")), ...dear(8), ...forests(34)], { turns: 34, trials: 20 });
    const made = new Map<number, number>();
    for (const e of of(ev, EV_CREATE_TOKEN)) made.set(e.trial, (made.get(e.trial) ?? 0) + 1);
    expect([...made.values()].filter((n) => n > TOKEN_RUN).length).toBeGreaterThan(3);
    expect(tokenCheck.declined).toBe(was);
  });
  test("a hundred tokens may die together: each sets a trigger off, more than the 64 a deck without tokens has room for", () => {
    const deck = alarm([...times(4, () => cheap("Cathars' Crusade")), ...times(4, () => cheap("Scurry Oak")), ...times(8, () => cheap("Moldervine Reclamation")), ...times(4, shrink)]);
    expect(TOKEN_STACK).toBeGreaterThan(5 * TOKEN_RUN);
    expect(() => play(deck, { trials: 60 })).not.toThrow();
  });
});

/** Cathars' Crusade with the other counter. */
function shrink(): DeckCard { const d = cheap("Cathars' Crusade"); for (const a of d.tags!.abilities as never as { emits: { subject: { counter: string } }[] }[]) for (const e of a.emits) e.subject.counter = "-1/-1"; d.card = { ...d.card, name: "Shrinking Crusade" } as never; return d; }

describe("the numbers of a token move with its counters", () => {
  /** The Majesties that drew at an upkeep and those that did not, with a token out and its counters. */
  const upkeeps = (deck: DeckCard[], name: string, see: (drew: boolean, plus: number, n: number) => void): void => {
    const ev = play(deck, { trials: 100 });
    let t = -1, plus = 0;
    walk(ev, (e, out, at) => {
      if (e.trial !== t) { t = e.trial; plus = 0; }
      if (e.kind === "emit" && e.event === EV_COUNTER_ADDED && e.card === name) plus++;
      if (e.kind === "emit" && e.card === "" && out("Colossal Majesty") > 0 && ev[at + 1] !== undefined && ev[at - 1]?.turn !== e.turn) see(ev[at + 1]!.kind === "fire" && ev[at + 1]!.clause === "Colossal Majesty#1", plus, out(name));
    });
  };
  const quiet = (n: string): DeckCard => real(n, { manaCost: "{1}", manaValue: 1, typeLine: "Enchantment" });
  test("+1/+1: a Thopter that has grown to 4 meets Colossal Majesty's power 4", () => {
    let grew = 0, none = 0;
    upkeeps([...times(8, () => quiet("Whirler Rogue")), ...times(8, () => cheap("Colossal Majesty")), ...times(6, () => cheap("Cathars' Crusade")), ...dear(8), ...swamps(22)], THOPTER, (drew, plus, n) => { if (drew) { expect(plus).toBeGreaterThan(2); grew++; } else if (n > 0 && plus === 0) none++; });
    expect(Math.min(grew, none)).toBeGreaterThan(5);
  });
  test("-1/-1: a 4/4 Beast that has shrunk does not", () => {
    let whole = 0, less = 0;
    upkeeps([...times(3, () => quiet("Rampaging Baloths")), ...times(8, () => cheap("Colossal Majesty")), ...times(5, shrink), ...dear(12), ...forests(24)], "Beast Token", (drew, minus, n) => { if (n === 0) return; if (n === 1 && minus > 0 && minus < 4) { less++; expect(drew).toBe(false); } if (minus === 0) { whole++; expect(drew).toBe(true); } });
    expect(Math.min(whole, less)).toBeGreaterThan(3);
  });
  test("and Rishkar's Expertise draws what is left of the greatest power", () => {
    let less = 0;
    const ev = play([...times(3, () => quiet("Rampaging Baloths")), ...times(8, () => cheap("Rishkar's Expertise", 2)), ...times(5, shrink), ...dear(12), ...forests(24)], { trials: 100 });
    let t = -1, minus = 0;
    walk(ev, (e, out, at) => {
      if (e.trial !== t) { t = e.trial; minus = 0; }
      if (e.kind === "emit" && e.event === EV_COUNTER_ADDED) minus++;
      if (e.kind !== "emit" || e.event !== EV_CAST || e.card !== "Rishkar's Expertise" || out("Beast Token") !== 1 || minus === 0 || minus > 3) return;
      const { rest } = upTo(ev, at, (x) => x.trial !== e.trial || (x.kind === "emit" && x.event !== EV_DRAW));
      less++;
      expect(rest.filter((x) => x.kind === "emit" && x.event === EV_DRAW)).toHaveLength(4 - minus);
    });
    expect(less).toBeGreaterThan(3);
  });
  test("proliferate gives each token with a counter one more, and an ability that does is used with counters on tokens alone: Karn's Bastion, Gavony Township", () => {
    const ev = play([...times(10, () => cheap("Raise the Alarm")), ...times(8, () => cheap("Cathars' Crusade")), ...times(8, () => real("Karn's Bastion")), ...dear(8), ...forests(22)], { turns: 9 });
    let used = 0;
    walk(ev, (e, out, at) => {
      if (e.kind !== "step" || e.clause !== "Karn's Bastion#2") return;
      const got = upTo(ev, at, (x) => x.kind !== "emit" || x.event !== EV_COUNTER_ADDED).rest.filter((x) => x.card === "Soldier Token").length;
      used++;
      expect(got).toBeGreaterThan(0);
      expect(got).toBeLessThanOrEqual(out("Soldier Token"));
    });
    expect(used).toBeGreaterThan(5);
    const town = play([...times(12, () => cheap("Raise the Alarm")), ...times(8, () => real("Gavony Township")), ...dear(8), ...times(12, () => land("Plains", "W")), ...forests(12)], { turns: 9 });
    let grown = 0;
    walk(town, (e, out, at) => { if (e.kind === "step" && e.clause === "Gavony Township#2") { grown++; expect(town.slice(at + 1, at + 1 + out("Soldier Token")).every((x) => x.kind === "emit" && x.event === EV_COUNTER_ADDED && x.card === "Soldier Token")).toBe(true); expect(out("Soldier Token")).toBeGreaterThan(0); } });
    expect(grown).toBeGreaterThan(5);
  });
});

describe("\"each other\" leaves out the permanent that says it", () => {
  const plains = (n: number): DeckCard[] => times(n, () => land("Plains", "W"));
  test("Victory's Envoy puts a counter on each other creature, another Envoy and the tokens among them, and none on itself", () => {
    const ev = play([...times(10, () => cheap("Victory's Envoy", 2)), ...times(10, () => cheap("Raise the Alarm")), ...dear(8), ...plains(32)]);
    let alone = 0, more = 0;
    walk(ev, (e, out, at) => {
      if (e.kind !== "step" || e.clause !== "Victory's Envoy#1") return;
      const got = upTo(ev, at, (x) => x.kind !== "emit" || x.event !== EV_COUNTER_ADDED).rest, envoys = out("Victory's Envoy"), soldiers = out("Soldier Token");
      expect(got.filter((x) => x.card === "Victory's Envoy")).toHaveLength(envoys - 1);
      expect(got.filter((x) => x.card === "Soldier Token")).toHaveLength(soldiers);
      if (envoys === 1 && soldiers === 0) alone++;
      if (envoys > 1 && soldiers > 0) more++;
    });
    expect(Math.min(alone, more)).toBeGreaterThan(5);
  });
  test("Agent Phil Coulson's ability is not used while he is the only Hero out, and is with another", () => {
    /** His uses, and the turns left to him once he was out. */
    const uses = (heroes: number): { used: number; could: number } => {
      const ev = play([real("Agent Phil Coulson"), ...times(heroes, () => spell(1, "Hero", "Creature — Human Hero")), ...dear(20 - heroes), ...plains(20)], { trials: 100 });
      let used = 0, could = 0;
      walk(ev, (e, out) => {
        if (e.kind === "step" && e.clause === "Agent Phil Coulson#2") { used++; expect(out("Hero")).toBeGreaterThan(0); }
        if (e.kind === "emit" && e.event === EV_ENTERS && e.card === "Agent Phil Coulson") could += 8 - e.turn;
      });
      return { used, could };
    };
    const alone = uses(0);
    expect(alone.could).toBeGreaterThan(50);
    expect(alone.used).toBe(0);
    expect(uses(12).used).toBeGreaterThan(50);
  });
});

test("a card that leaves takes no token out of the counts: Elvish Archdruid counts the Elf tokens after Mind Stone is gone", () => {
  const out = new Map<string, number>(), at: { units: number; elves: number; born: number; gone: boolean }[] = [];
  let t = -1, gone = false;
  simulateLegacy([...times(6, () => cheap("Elvish Archdruid", 1)), ...times(6, () => cheap("Imperious Perfect", 1)), ...times(12, () => cheap("Mind Stone", 1)), ...forests(24)], { answers: new Set(), protection: new Set(), trials: 100, turns: 9, seed: 5, holdUp: 0, mulligan: false, memoCheck: true, scalingLiteral: true,
    clauseTrace: (e) => { if (e.trial !== t) { t = e.trial; out.clear(); gone = false; } if (e.kind !== "emit") return; if (e.event === EV_ENTERS) out.set(e.card, (out.get(e.card) ?? 0) + 1); if (e.event === EV_LEAVES) { out.set(e.card, (out.get(e.card) ?? 0) - 1); gone = true; } },
    scalingTrace: (e) => { const of = (n: string): number => out.get(n) ?? 0, born = of("Elf Warrior Token"); if (e.kind === "board" && e.source === "Elvish Archdruid" && e.trial === t) at.push({ units: e.units, elves: of("Elvish Archdruid") + of("Imperious Perfect") + born, born, gone }); } });
  expect(at.filter((x) => x.gone && x.born > 0).length).toBeGreaterThan(20);
  for (const x of at) expect(x.units).toBe(x.elves);
});

test("Deadly Dispute's own Treasure does not pay for it: where nothing else can, it is named and never cast", () => {
  const seen: string[] = [], r = simulateLegacy([...times(10, () => cheap("Deadly Dispute")), ...times(10, (i) => spell(9, `Dear ${i}`, "Enchantment")), ...swamps(20)], { answers: new Set(), protection: new Set(), trials: 40, turns: 6, seed: 5, holdUp: 0, mulligan: false, reportUnhandled: true, clauseTrace: (e) => { if (e.kind === "emit" && e.event === EV_CAST) seen.push(e.card); } });
  expect(seen).not.toContain("Deadly Dispute");
  expect(r.unhandled!.filter((u) => u.card === "Deadly Dispute").map((u) => u.reason)).toContain("whole-card: declined: the deck holds nothing the pilot would sacrifice for it");
});

describe("a token made after the main phase that would draw", () => {
  const lib = (more: DeckCard[]): DeckCard[] => [...times(6, () => cheap("Kinbinding")), ...more, ...dear(14), ...swamps(22)];
  const reasons = (deck: DeckCard[]): string[] => simulateLegacy(deck, { answers: new Set(), protection: new Set(), trials: 1, turns: 1, seed: 5, holdUp: 0, mulligan: false, reportUnhandled: true }).unhandled!.filter((u) => u.card === "Kinbinding" && u.clause === 2).map((u) => u.reason);
  test("Kinbinding is named beside Mister Fantastic, and makes its token beside a card that hears none", () => {
    expect(reasons(lib([cheap("Mister Fantastic, Reed Richards")]))).toEqual([LATE_TOKEN]);
    expect(reasons(lib([cheap("Elemental Bond")]))).toEqual([]);
    expect(of(play(lib(times(4, () => cheap("Elemental Bond")))), EV_CREATE_TOKEN).length).toBeGreaterThan(40);
  });
  test("through other triggers: its counter draws, or the life it gains puts the counter", () => {
    expect(reasons(lib([cheap("Cathars' Crusade"), cheap("Exemplar of Light")]))).toEqual([LATE_TOKEN]);
    expect(reasons(lib([cheap("Ajani's Welcome"), cheap("Archangel of Thune"), cheap("Exemplar of Light")]))).toEqual([LATE_TOKEN]);
    expect(reasons(lib([cheap("Cathars' Crusade"), cheap("Ajani's Welcome"), cheap("Archangel of Thune")]))).toEqual([]);
  });
  test("a card that hears \"this creature or another\" enter hears the token too (synthetic: Eidolon of Blossoms, of creatures)", () => {
    const eidolon = (type: string): DeckCard => JSON.parse(JSON.stringify({ ...rows("clause-union-cards")["Eidolon of Blossoms"] as object }).replaceAll('"type":"enchantment"', `"type":"${type}"`)) as DeckCard;
    expect(planCard(withTokens([readCard(eidolon("creature"))])[0]!, false, undefined, NOTHING_DIES).run.map((d) => [d.self, d.filter?.type])).toEqual([[true, "creature"]]);
    expect([reasons(lib([eidolon("creature")])), reasons(lib([eidolon("enchantment")]))]).toEqual([[LATE_TOKEN], []]);
  });
  const not = (deck: DeckCard[]): string[] => simulateLegacy(deck, { answers: new Set(), protection: new Set(), trials: 1, turns: 1, seed: 5, holdUp: 0, mulligan: false, reportUnhandled: true }).unhandled!.filter((u) => u.reason === LATE_TOKEN).map((u) => u.card);
  /** The tokens of this name made before and after the first step of `clause` in a turn, and how often `by` fires after it. */
  const around = (ev: Trace[], clause: string, token: string, by: string): { before: number; after: number; fires: number } => {
    const n = { before: 0, after: 0, fires: 0 };
    let at = "", past = false;
    for (const e of ev) {
      if (at !== `${e.trial} ${e.turn}`) { at = `${e.trial} ${e.turn}`; past = false; }
      if (e.kind === "step" && e.clause === clause) past = true;
      if (e.kind === "emit" && e.event === EV_CREATE_TOKEN && e.card === token) n[past ? "after" : "before"]++;
      if (past && e.kind === "fire" && e.clause === by) n.fires++;
    }
    return n;
  };
  test("a clause a later step only reaches makes its token in the main phase, and none after it (Alandra's second draw of the turn; Drumhunter draws at the end step)", () => {
    const deck = [...times(8, () => cheap("Alandra, Sky Dreamer")), ...times(8, () => cheap("Drumhunter")), ...times(6, () => cheap("Mister Fantastic, Reed Richards")), ...times(8, () => { const d = structuredClone(rows("graveyard-take-cards")["Divination"]) as DeckCard; d.card = { ...d.card, manaCost: "{1}", manaValue: 1 }; return d; }), ...times(8, (i) => ({ ...spell(1, `Big ${i}`), card: { ...spell(1, `Big ${i}`).card, power: "5", toughness: "5" } })), ...forests(20)];
    expect(not(deck)).toEqual([]);
    const n = around(play(deck, { heldManaUp: "histogram", cardsAvailable: "histogram", answers: new Set(["Big 1"]) }), "Drumhunter#1", "Drake Token", "Alandra, Sky Dreamer#1");
    expect([n.before > 10, n.after, n.fires > 20]).toEqual([true, 0, true]);
  });
  test("so a later step's own token that only such a clause hears is made (Sam's Food, Merry's Soldier, and a draw for a creature)", () => {
    const eidolon = JSON.parse(JSON.stringify({ ...rows("clause-union-cards")["Eidolon of Blossoms"] as object }).replaceAll('"type":"enchantment"', '"type":"creature"')) as DeckCard; eidolon.card = { ...eidolon.card, manaCost: "{2}", manaValue: 2 };
    const deck = [...times(8, () => cheap("Sam, Loyal Attendant")), ...times(8, () => cheap("Merry, Warden of Isengard")), ...times(6, () => structuredClone(eidolon)), ...times(8, (i) => spell(1, `Thing ${i}`, "Artifact")), ...swamps(20)];
    expect(not(deck)).toEqual([]);
    const ev = play(deck, { heldManaUp: "histogram", cardsAvailable: "histogram", answers: new Set(["Thing 1"]) }), n = around(ev, "Sam, Loyal Attendant#2", "Soldier Token", "Merry, Warden of Isengard#2");
    expect([n.before > 10, n.after, n.fires > 5, of(ev, EV_CREATE_TOKEN, "Food Token").length > 40]).toEqual([true, 0, true, true]);
  });
  test("or where a draw of a later step asks for a creature: Drumhunter (end step), not Colossal Majesty (upkeep)", () => {
    expect(reasons(lib([cheap("Drumhunter")]))).toEqual([LATE_TOKEN]);
    expect(reasons(lib([cheap("Colossal Majesty")]))).toEqual([]);
  });
  test("so the hand counted as the main phase ends is the hand of the cleanup", () => {
    expect(() => play(lib(times(8, () => cheap("Mister Fantastic, Reed Richards"))), { heldManaUp: "histogram", answers: new Set(["Dear 1"]) })).not.toThrow();
  });
});

describe("a token dies", () => {
  /** Biomathematician without its counter: "create a 0/0 green and blue Fractal creature token." */
  const bare = (): DeckCard => { const d = cheap("Biomathematician"); for (const u of d.tags!.units as never as { clause: number; steps: { op: string }[] }[]) u.steps = u.steps.filter((s) => s.op === "create"); return d; };
  const lib = (maker: () => DeckCard): DeckCard[] => [...times(8, maker), ...times(6, () => cheap("Moldervine Reclamation")), ...dear(12), ...swamps(22)];
  test("a -1/-1 counter on each creature kills the 1/1 tokens, all of them, with no sacrifice", () => {
    const ev = play([...times(8, () => cheap("Whirler Rogue", 2)), ...times(6, shrink), ...dear(14), ...swamps(22)]);
    let n = 0;
    walk(ev, (e, out, at) => {
      if (e.kind !== "step" || e.clause !== "Shrinking Crusade#1" || out(THOPTER) === 0) return;
      n++;
      expect(upTo(ev, at, (x) => x.trial !== e.trial || x.turn !== e.turn).rest.filter((x) => x.kind === "emit" && x.event === EV_DIES && x.card === THOPTER).length).toBeGreaterThanOrEqual(out(THOPTER));
    });
    expect(n).toBeGreaterThan(20);
    expect(of(ev, EV_SACRIFICE)).toHaveLength(0);
  });
  test("they die together: Vengeful Townsfolk (one or more other creatures die) hears two Thopters once", () => {
    const ev = play([...times(8, () => cheap("Whirler Rogue", 2)), ...times(4, shrink), ...times(6, () => cheap("Vengeful Townsfolk")), ...dear(10), ...swamps(22)]);
    // The deaths of one step are one batch.
    let want = 0, open = true;
    walk(ev, (e, out) => { if (e.kind === "step") open = true; if (e.kind === "emit" && e.event === EV_DIES && open) { open = false; want += out("Vengeful Townsfolk"); } });
    expect(want).toBeGreaterThan(10);
    expect(ev.filter((e) => e.kind === "fire" && e.clause === "Vengeful Townsfolk#1")).toHaveLength(want);
  });
  test("a 0/0 dies at once and is heard; one that got a counter as it was made stays", () => {
    const ev = play(lib(bare)), n = of(ev, EV_ENTERS, "Fractal Token").length;
    expect(n).toBeGreaterThan(20);
    expect([of(ev, EV_DIES, "Fractal Token").length, of(ev, EV_SACRIFICE, "Fractal Token").length]).toEqual([n, 0]);
    expect(fired(ev, "Moldervine Reclamation#1", "Fractal Token")).toBeGreaterThan(5);
    const kept = play(lib(() => cheap("Biomathematician")));
    expect(of(kept, EV_ENTERS, "Fractal Token").length).toBeGreaterThan(20);
    expect(of(kept, EV_DIES, "Fractal Token")).toHaveLength(0);
  });
  test("nothing of ours can die: a token a sacrifice eats and one with toughness 0 both end the proof", () => {
    const skips = (cards: DeckCard[]): Deaths => deathsOf(withTokens(cards.map(readCard)));
    expect(skips([real("Whirler Rogue"), real("Moldervine Reclamation")])).toEqual({ any: false, creature: false });
    expect(skips([real("Whirler Rogue"), real("Dockside Chef")]).any).toBe(true);
    expect(skips([bare(), real("Whirler Rogue")])).toEqual({ any: false, creature: true });
    // Once the token breaks that proof the clause is judged by what it does: The Locust God comes back to our hand, and that costs nothing (`harmless.ts`). One that costs is refused (half-card.test.ts, "a death, only while nothing it watches can die").
    const watcher = (deaths: Deaths): string | undefined => plan(real("The Locust God"), [], deaths).reasons.get(4);
    expect(watcher(NOTHING_DIES)).toBe(SKIPPED_DEATH);
    expect(watcher(skips([real("Dockside Chef"), real("Whirler Rogue")]))).toBe("skipped, harmless: the card comes back to our hand");
    // -1/-1 counters on our creatures kill tokens, whichever card puts them.
    expect(skips([shrink(), real("Whirler Rogue")])).toEqual({ any: false, creature: true });
    expect(skips([shrink()])).toEqual({ any: false, creature: false });
    // The Locust God watches its own death alone, and a token's toughness is not its own.
    expect(watcher(skips([bare()]))).toBe(SKIPPED_DEATH);
  });
});

describe("what is not made is named in the not-run list", () => {
  const CREATE = "action: create (E7a)";
  test.each<[string, string, number, string]>([
    ["a token with text of its own", "Awakening Zone", 1, "op: grant-ability"],
    ["a token with a name of its own", "Kher Keep", 2, "self: unplaced"],
    ["tapped", "Army of the Damned", 1, "later: entry-state"],
    ["tapped and attacking, exiled at the end of combat", "Kari Zev, Skyship Raider", 2, "later: entry-state"],
    ["one for each land", "Avenger of Zendikar", 1, "skipped, only helps us or hits opponents"],
    ["a copy", "Rite of Replication", 2, "link: instead"],
    ["a copy exiled at the end of the turn", "Flameshadow Conjuring", 1, "link: if-did"],
    ["a token of an opponent", "Beast Within", 1, "who: another player performs"],
    ["populate", "Growing Ranks", 1, "op: populate"],
    ["a doubler", "Anointed Procession", 1, "link: instead"],
    ["one more kind instead", "Academy Manufactor", 1, "kind: static-effect"],
    ["amass", "Dreadhorde Invasion", 1, "op: amass"],
    ["a token that is no creature and is not of the table (Junk)", "Junktown", 2, CREATE],
    ["a token of the back face", "Clay-Fired Bricks // Cosmium Kiln", 3, "skipped, only helps us or hits opponents"],
    ["a land creature", "Awaken the Woods", 1, CREATE],
    ["a colour the record does not say (all colours)", "The Wandering Minstrel", 2, CREATE],
    ["a counter for the token alone, which the record gives to every permanent", "Recon Craft Theta", 2, CREATE],
  ])("%s: %s", (_what, name, clause, reason) => {
    const p = plan(real(name), [real("Whirler Rogue")]);
    expect(p.run.map((d) => d.clause)).not.toContain(clause);
    expect(p.reasons.get(clause)).toBe(reason);
  });
  test("and so in the list of a run", () => {
    const un = simulateLegacy([real("Anointed Procession"), real("Growing Ranks"), real("Junktown"), real("Whirler Rogue"), ...swamps(20)], { answers: new Set(), protection: new Set(), trials: 1, turns: 1, seed: 5, holdUp: 0, mulligan: false, reportUnhandled: true }).unhandled!;
    for (const [card, clause] of [["Anointed Procession", 1], ["Growing Ranks", 1], ["Junktown", 2]] as const) expect(un.some((u) => u.card === card && u.clause === clause), card).toBe(true);
    // The Rogue's own ability is still not played, its tokens are; a plain creature token has no ability to name.
    expect(un.filter((u) => u.card === "Whirler Rogue").map((u) => u.clause)).toEqual([2]);
    expect(un.some((u) => u.card === THOPTER)).toBe(false);
  });
});

test.each<[string, string, boolean]>([
  ["Mentor of the Meek hears it", "Mentor of the Meek", true], ["Dockside Chef eats it", "Dockside Chef", true], ["Deadly Dispute's cost takes it", "Deadly Dispute", true], ["Cathars' Crusade puts a counter on it, and that is no use", "Cathars' Crusade", false],
  ["Rishkar's Expertise counts its power", "Rishkar's Expertise", true], ["Colossal Majesty asks for power 4", "Colossal Majesty", false], ["Elvish Archdruid counts Elves", "Elvish Archdruid", false], ["Grim Haruspex: nontoken", "Grim Haruspex", false],
])("has a deck a use of a Thopter (`tokenUses`)? %s", (_what, name, want) => {
  const cards = withTokens([real("Whirler Rogue"), real(name)].map(readCard)), plans = cards.map((dc) => planCard(dc, false, undefined, deathsOf(cards))), run = plans.flatMap((p) => p.run);
  expect([...kindsMade(run.filter((d) => d.card === "Whirler Rogue"))].map(tokenUses(cards, plans.map((p) => p.cost), run))).toEqual([want]);
});

test("and of an Elf Warrior, Elvish Archdruid is one", () => {
  const cards = withTokens([real("Imperious Perfect"), real("Elvish Archdruid")].map(readCard)), run = cards.flatMap((dc) => planCard(dc, false, undefined, NOTHING_DIES).run);
  expect([...kindsMade(run)].map(tokenUses(cards, [], run))).toEqual([true]);
});

test("the pair's arms may share their games", () => {
  sharedCheck.on = true;
  try { expect(() => simulatePair([], [...times(8, () => cheap("Whirler Rogue", 2)), ...times(6, () => real("Dockside Chef")), ...times(6, () => real("Counterspell")), ...times(6, () => cheap("Deadly Dispute")), ...swamps(24)], { trials: 40, turns: 8, answers: new Set(["Counterspell"]), protection: new Set() })).not.toThrow(); } finally { sharedCheck.on = false; }
});
