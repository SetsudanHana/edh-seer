/** CREATURE TOKENS (#1993; owner rulings 2026-12-26; the option `tokens`): seen by what hears, asks and counts creatures, and given up before cards. Real rows from Mongo at DERIVE 647 (`__fixtures__/creature-token-cards.json` and the older ones), some with another cost so that a small deck casts them. The engine's checks are on in every game. */
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, test, vi } from "vitest";
import type { DeckCard } from "../../types.js";
import { sharedCheck, simulatePair } from "../entry.js";
import { planCard } from "./clause-plan.js";
import { countCheck } from "./counts.js";
import { EV_CAST, EV_COUNTER_ADDED, EV_CREATE_TOKEN, EV_DIES, EV_DRAW, EV_ENTERS, EV_LEAVES, EV_SACRIFICE } from "./events.js";
import { NOTHING_DIES, SKIPPED_DEATH, deathsOf, type Deaths } from "./half-card.js";
import { boardCheck, extraCheck, simulateLegacy, tokenCheck, zoneCheck, type LegacyOptions } from "./legacy.js";
import { heldUpCheck } from "./legacy-support.js";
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
  simulateLegacy(deck, { answers: new Set<string>(), protection: new Set<string>(), trials: 60, turns: 8, seed: 5, holdUp: 0, mulligan: false, memoCheck: true, reportUnhandled: true, tokens: true, clauseTrace: (e) => ev.push(e), ...extra });
  return ev;
};
const of = (ev: Trace[], event: number, card?: string): Trace[] => ev.filter((e) => e.kind === "emit" && e.event === event && (card === undefined || e.card === card));
const fired = (ev: Trace[], clause: string, card: string): number => ev.filter((e) => e.kind === "fire" && e.clause === clause && e.card === card).length;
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
const plan = (dc: DeckCard, beside: DeckCard[] = [], deaths: Deaths = NOTHING_DIES): ReturnType<typeof planCard> => planCard(withTokens([dc, ...beside].map(readCard))[0]!, false, undefined, deaths);
const THOPTER = "Thopter Token";

beforeAll(() => { countCheck.on = true; extraCheck.on = true; boardCheck.on = true; zoneCheck.on = true; heldUpCheck.on = true; tokenCheck.on = true; });
afterAll(() => { countCheck.on = false; extraCheck.on = false; boardCheck.on = false; zoneCheck.on = false; heldUpCheck.on = false; tokenCheck.on = false; });

describe("a creature token is made as its clause says it", () => {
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
    ["a keyword the engine does not know", (s) => { s.keyword = ["flying", "decayed"]; }], ["a token of an opponent", (s) => { s.control = "opp"; }], ["no power said", (s) => { s.stats = [{ metric: "toughness", op: "eq", value: 1 }]; }],
    ["a legendary one", (s) => { s.supertypes = ["legendary"]; }], ["one of two types", (s) => { delete s.allTypes; s.type = ["artifact", "creature"]; }],
  ])("not where its record says %s", (_what, change) => {
    const dc = real("Whirler Rogue");
    for (const a of dc.tags!.abilities as never as { emits?: { verb: string; subject?: Record<string, unknown> }[] }[]) for (const e of a.emits ?? []) if (e.verb === "create-token" && e.subject !== undefined) change(e.subject);
    expect(plan(dc).reasons.get(1)).toBe("action: create (E7a)");
  });
  test("Whirler Rogue enters: two Thopters, each made and each entering; none without the option", () => {
    const deck = (): DeckCard[] => [...times(8, () => cheap("Whirler Rogue", 2)), ...dear(20), ...swamps(22)], ev = play(deck()), n = of(ev, EV_ENTERS, "Whirler Rogue").length;
    expect(n).toBeGreaterThan(40);
    expect([of(ev, EV_CREATE_TOKEN, THOPTER).length, of(ev, EV_ENTERS, THOPTER).length]).toEqual([2 * n, 2 * n]);
    expect(of(play(deck(), { tokens: false }), EV_CREATE_TOKEN)).toHaveLength(0);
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
    simulateLegacy(deck, { answers: new Set(), protection: new Set(), trials: 60, turns: 8, seed: 5, holdUp: 0, mulligan: false, memoCheck: true, tokens: true, scalingLiteral: true,
      clauseTrace: (e) => { ev.push(e); if (e.trial !== t) { t = e.trial; names.clear(); } if (e.kind === "emit" && e.event === EV_ENTERS) names.set(e.card, (names.get(e.card) ?? 0) + 1); },
      scalingTrace: (e) => { if (e.kind === "board" && e.source === "Elvish Archdruid" && e.trial === t) at.push({ trial: e.trial, turn: e.turn, units: e.units, elves: ["Elvish Archdruid", "Imperious Perfect", "Elf Warrior Token"].reduce((n, k) => n + (names.get(k) ?? 0), 0), others: names.get(THOPTER) ?? 0 }); } });
    expect(at.filter((x) => x.elves > 3 && x.others > 0).length).toBeGreaterThan(20);
    for (const x of at) expect(x.units, `${x.trial}|${x.turn}`).toBe(x.elves);
  });
  test("a changeling token is an Elf: Maskwood Nexus's Shapeshifter counts for Elvish Archdruid (CR 702.73a)", () => {
    const names = new Map<string, number>(), at: { units: number; elves: number; born: number }[] = [];
    let t = -1;
    simulateLegacy([...times(6, () => cheap("Elvish Archdruid", 1)), ...times(8, () => cheap("Maskwood Nexus", 1)), ...dear(10), ...forests(24)], { answers: new Set(), protection: new Set(), trials: 60, turns: 8, seed: 5, holdUp: 0, mulligan: false, memoCheck: true, tokens: true, scalingLiteral: true,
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
      const rest = ev.slice(at + 1), end = rest.findIndex((x) => x.trial !== e.trial || x.turn !== e.turn || (x.kind === "emit" && x.event !== EV_DRAW)), drew = rest.slice(0, end).filter((x) => x.kind === "emit" && x.event === EV_DRAW).length;
      if (out("Beast Token") > 0) { n++; expect(drew).toBe(4); }
    });
    expect(n).toBeGreaterThan(5);
  });
  test("a counter for each creature is put on each token too: Cathars' Crusade", () => {
    const ev = play([...times(8, () => cheap("Whirler Rogue", 2)), ...times(6, () => cheap("Cathars' Crusade")), ...dear(14), ...swamps(22)]);
    let n = 0;
    walk(ev, (e, out, at) => {
      if (e.kind !== "step" || e.clause !== "Cathars' Crusade#1") return;
      const put = ev.slice(at + 1).findIndex((x) => x.kind !== "emit" || x.event !== EV_COUNTER_ADDED);
      expect(ev.slice(at + 1, at + 1 + put).filter((x) => x.card === THOPTER)).toHaveLength(out(THOPTER));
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
    const ev = play(dispute([...times(6, (i) => spell(1, `Bear ${i}`)), ...times(4, (i) => spell(9, `Dear ${i}`))]), { trials: 200 });
    const seen = { thopter: 0, treasure: 0, card: 0 };
    walk(ev, (e, out, at) => {
      if (e.kind !== "emit" || e.event !== EV_SACRIFICE) return;
      // The cost is paid as the spell is cast: its cast event is the next one but the death's own.
      if (ev.slice(at + 1).find((x) => x.kind === "emit" && x.event !== EV_LEAVES && x.event !== EV_DIES)?.card !== "Deadly Dispute") return;
      const best = out(THOPTER) > 0 ? THOPTER : out("Treasure Token") > 0 ? "Treasure Token" : undefined;
      if (best === undefined) { expect(e.card).not.toMatch(/Token$/); seen.card++; } else { expect(e.card).toBe(best); if (best === THOPTER) seen.thopter++; else seen.treasure++; }
    });
    expect(Math.min(seen.thopter, seen.treasure, seen.card), JSON.stringify(seen)).toBeGreaterThan(5);
  });
  test("a cost no card of the deck can pay is no longer hopeless when a token can: Dockside Chef and Village Rites with no fodder", () => {
    const lib = (): DeckCard[] => [...times(8, () => real("Whirler Rogue", { manaCost: "{4}", manaValue: 4 })), ...times(6, () => real("Dockside Chef", { typeLine: "Enchantment" })), ...times(8, () => real("Village Rites")), ...dear(6), ...swamps(24)];
    const ev = play(lib());
    expect(of(ev, EV_CAST, "Village Rites").length).toBeGreaterThan(10);
    expect(ev.some((e) => e.kind === "step" && e.clause === "Dockside Chef#1")).toBe(true);
    const off = play(lib(), { tokens: false });
    expect(of(off, EV_CAST, "Village Rites")).toHaveLength(0);
  });
  test("a held Counterspell stays payable: the token that feeds its mana and the Treasure that is its mana are not given up", () => {
    // `extraCheck` throws where a cost took the answer's mana; here the cost has to be left unpaid at times and paid at others.
    const deck = [...times(5, () => cheap("Whirler Rogue")), ...times(6, () => cheap("Rapacious Dragon")), ...times(8, () => cheap("Deadly Dispute")), ...times(8, () => real("Counterspell")), ...times(4, () => cheap("Elvish Archdruid", 2)), ...times(4, () => cheap("Imperious Perfect", 2)), ...swamps(20)];
    const at = new Map<string, boolean>(), ev = play(deck, { holdUp: "held", answers: new Set(["Counterspell"]), trials: 200, holdTrace: (g) => at.set(`${g.trial}|${g.turn}`, g.under) });
    expect(of(ev, EV_CAST, "Deadly Dispute").length).toBeGreaterThan(20);
    expect([...at.values()].filter((x) => !x).length).toBeGreaterThan(20);
  });
  test("a Treasure offered for the mana is not also the mana kept: none is cracked for nothing beside a held answer only it can pay", () => {
    const deck = [...times(8, () => cheap("Greedy Freebooter")), ...times(4, () => cheap("Rapacious Dragon", 2)), ...times(10, () => cheap("Deadly Dispute")), ...times(10, () => real("Counterspell", { manaCost: "{U}", manaValue: 1 })), ...times(6, (i) => spell(1, `Bear ${i}`)), ...swamps(22)];
    const was = tokenCheck.idle, ev = play(deck, { holdUp: "held", answers: new Set(["Counterspell"]), trials: 200 });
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
    const ev = play(deck, { holdUp: "held", answers: new Set(["Counterspell"]), trials: 200, scalingLiteral: true });
    expect(of(ev, EV_SACRIFICE, "Elf Warrior Token").length).toBeGreaterThan(20);
  });
});

describe("a token dies", () => {
  /** Biomathematician without its counter: "create a 0/0 green and blue Fractal creature token." */
  const bare = (): DeckCard => { const d = cheap("Biomathematician"); for (const u of d.tags!.units as never as { clause: number; steps: { op: string }[] }[]) u.steps = u.steps.filter((s) => s.op === "create"); return d; };
  const lib = (maker: () => DeckCard): DeckCard[] => [...times(8, maker), ...times(6, () => cheap("Moldervine Reclamation")), ...dear(12), ...swamps(22)];
  /** Cathars' Crusade with the other counter. */
  const shrink = (): DeckCard => { const d = cheap("Cathars' Crusade"); for (const a of d.tags!.abilities as never as { emits: { subject: { counter: string } }[] }[]) for (const e of a.emits) e.subject.counter = "-1/-1"; return d; };
  test("a -1/-1 counter on each creature kills the 1/1 tokens, all of them, with no sacrifice", () => {
    const ev = play([...times(8, () => cheap("Whirler Rogue", 2)), ...times(6, shrink), ...dear(14), ...swamps(22)]);
    let n = 0;
    walk(ev, (e, out, at) => {
      if (e.kind !== "step" || e.clause !== "Cathars' Crusade#1" || out(THOPTER) === 0) return;
      n++;
      const rest = ev.slice(at + 1), end = rest.findIndex((x) => x.trial !== e.trial || x.turn !== e.turn);
      expect(rest.slice(0, end < 0 ? undefined : end).filter((x) => x.kind === "emit" && x.event === EV_DIES && x.card === THOPTER).length).toBeGreaterThanOrEqual(out(THOPTER));
    });
    expect(n).toBeGreaterThan(20);
    expect(of(ev, EV_SACRIFICE)).toHaveLength(0);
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
    // A card kept in the game by that proof is refused once the token breaks it.
    const watcher = (deaths: Deaths): string | undefined => plan(real("The Locust God"), [], deaths).reasons.get(4);
    expect(watcher(NOTHING_DIES)).toBe(SKIPPED_DEATH);
    expect(watcher(skips([real("Dockside Chef"), real("Whirler Rogue")]))).toBe("self: unplaced");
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
    ["X", "Secure the Wastes", 1, "amount: create"],
    ["a copy", "Rite of Replication", 2, "link: instead"],
    ["a copy exiled at the end of the turn", "Flameshadow Conjuring", 1, "link: if-did"],
    ["a token of an opponent", "Beast Within", 1, "who: another player performs"],
    ["populate", "Growing Ranks", 1, "op: populate"],
    ["a doubler", "Anointed Procession", 1, "link: instead"],
    ["one more kind instead", "Academy Manufactor", 1, "kind: static-effect"],
    ["amass", "Dreadhorde Invasion", 1, "op: amass"],
    ["a token that is no creature and is not of the table (Junk)", "Junktown", 2, CREATE],
    ["a land creature", "Awaken the Woods", 1, CREATE],
    ["a colour the record does not say (all colours)", "The Wandering Minstrel", 2, CREATE],
    ["a counter for the token alone, which the record gives to every permanent", "Recon Craft Theta", 2, CREATE],
  ])("%s: %s", (_what, name, clause, reason) => {
    const p = plan(real(name), [real("Whirler Rogue")]);
    expect(p.run.map((d) => d.clause)).not.toContain(clause);
    expect(p.reasons.get(clause)).toBe(reason);
  });
  test("and so in the list of a run", () => {
    const un = simulateLegacy([real("Anointed Procession"), real("Growing Ranks"), real("Junktown"), real("Whirler Rogue"), ...swamps(20)], { answers: new Set(), protection: new Set(), trials: 1, turns: 1, seed: 5, holdUp: 0, mulligan: false, tokens: true, reportUnhandled: true }).unhandled!;
    for (const [card, clause] of [["Anointed Procession", 1], ["Growing Ranks", 1], ["Junktown", 2]] as const) expect(un.some((u) => u.card === card && u.clause === clause), card).toBe(true);
    // The Rogue's own ability is still not played, its tokens are; a plain creature token has no ability to name.
    expect(un.filter((u) => u.card === "Whirler Rogue").map((u) => u.clause)).toEqual([2]);
    expect(un.some((u) => u.card === THOPTER)).toBe(false);
  });
});

test.each<[string, string, boolean]>([
  ["Mentor of the Meek hears it", "Mentor of the Meek", true], ["Dockside Chef eats it", "Dockside Chef", true], ["Deadly Dispute's cost takes it", "Deadly Dispute", true], ["Cathars' Crusade puts a counter on it", "Cathars' Crusade", true],
  ["Rishkar's Expertise counts its power", "Rishkar's Expertise", true], ["Colossal Majesty asks for power 4", "Colossal Majesty", false], ["Elvish Archdruid counts Elves", "Elvish Archdruid", false], ["Grim Haruspex: nontoken", "Grim Haruspex", false],
])("has a deck a use of a Thopter (`tokenUses`)? %s", (_what, name, want) => {
  const cards = withTokens([real("Whirler Rogue"), real(name)].map(readCard)), run = cards.flatMap((dc) => planCard(dc, false, undefined, deathsOf(cards)).run);
  expect([...kindsMade(run.filter((d) => d.card === "Whirler Rogue"))].map(tokenUses(cards, run))).toEqual([want]);
});

test("and of an Elf Warrior, Elvish Archdruid is one", () => {
  const cards = withTokens([real("Imperious Perfect"), real("Elvish Archdruid")].map(readCard)), run = cards.flatMap((dc) => planCard(dc, false, undefined, NOTHING_DIES).run);
  expect([...kindsMade(run)].map(tokenUses(cards, run))).toEqual([true]);
});

test("the pair's arms may share their games", () => {
  sharedCheck.on = true;
  try { expect(() => simulatePair([], [...times(8, () => cheap("Whirler Rogue", 2)), ...times(6, () => real("Dockside Chef")), ...times(6, () => real("Counterspell")), ...times(6, () => cheap("Deadly Dispute")), ...swamps(24)], { trials: 40, turns: 8, answers: new Set(["Counterspell"]), protection: new Set(), tokens: true })).not.toThrow(); } finally { sharedCheck.on = false; }
});
