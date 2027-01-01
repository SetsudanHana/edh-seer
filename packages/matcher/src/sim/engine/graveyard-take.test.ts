/** A CARD OF OUR GRAVEYARD BACK TO OUR HAND (#1993), or to the top of our library: which one, when its target is chosen, when a card that does it is held, and that no turn runs without end. Real rows from Mongo (`__fixtures__/graveyard-take-cards.json`) with the reading of `derive/graveyard-take.ts`; some with another cost, so that a small deck casts them. */
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, test, vi } from "vitest";
import type { DeckCard } from "../../types.js";
import { classifyLand } from "../../land-conditions.js";
import { unrunnable } from "./clause-exec.js";
import { planCard } from "./clause-plan.js";
import { countCheck } from "./counts.js";
import { EV_CAST, EV_DRAW, EV_LAND_PLAY } from "./events.js";
import { NOTHING_DIES } from "./half-card.js";
import { boardCheck, extraCheck, simulateLegacy, zoneCheck, type LegacyOptions } from "./legacy.js";
import { boardMemoCheck } from "./legacy-support.js";
import { readCard } from "./more-triggers.js";

vi.setConfig({ testTimeout: 30_000 });
const fx = JSON.parse(readFileSync(new URL("./__fixtures__/graveyard-take-cards.json", import.meta.url), "utf8")) as Record<string, unknown>;
const real = (n: string, over: Record<string, unknown> = {}): DeckCard => { const d = structuredClone(fx[n]) as DeckCard; d.card = { ...d.card, ...over } as never; return d; };
const times = (n: number, f: () => DeckCard): DeckCard[] => Array.from({ length: n }, f);
const COLOR: Record<string, string> = { Forest: "G", Island: "U", Swamp: "B" };
const basic = (n: string) => (): DeckCard => ({ card: { name: n, typeLine: `Basic Land — ${n}`, oracleText: `({T}: Add {${COLOR[n]}}.)`, keywords: [], colors: [], colorIdentity: [], producedMana: [COLOR[n]], manaValue: 0, manaCost: "", layout: "normal" }, tags: null }) as unknown as DeckCard;
const blank = (mv: number, type = "Creature — Bear") => (): DeckCard => ({ card: { name: `${type.split(" ")[0]} ${mv}`, typeLine: type, oracleText: "", keywords: [], colors: [], colorIdentity: [], manaValue: mv, manaCost: `{${mv}}`, ...(type.startsWith("Creature") ? { power: "1", toughness: "1" } : {}), layout: "normal" }, tags: null }) as unknown as DeckCard;
type Trace = Parameters<NonNullable<LegacyOptions["clauseTrace"]>>[0];
const play = (deck: DeckCard[], extra: Partial<LegacyOptions> = {}): Trace[] => {
  const ev: Trace[] = [];
  simulateLegacy(deck, { answers: new Set<string>(), protection: new Set<string>(), trials: 40, turns: 7, seed: 5, holdUp: 0, mulligan: false, memoCheck: true, clauseTrace: (e) => ev.push(e), ...extra });
  return ev;
};
const cut = (s: string): string[] => (s === "" ? [] : s.split(" | "));
/** Each card that came back, with the events before it in its game; `of`: the clause that did it. */
const backs = (ev: Trace[]): (Trace & { cards: string[]; before: Trace[]; after: Trace[] })[] => ev.flatMap((e, i) => (e.kind !== "back" ? [] : [{ ...e, cards: cut(e.card), before: ev.slice(0, i).filter((x) => x.trial === e.trial), after: ev.slice(i + 1).filter((x) => x.trial === e.trial) }]));
const casts = (ev: Trace[], n: string): Trace[] => ev.filter((e) => e.kind === "emit" && e.event === EV_CAST && e.card === n);
const plan = (n: string) => { const c = readCard(real(n)); return planCard(c, false, c.card.typeLine.includes("Land") ? classifyLand(c.card, c.tags).template : undefined, NOTHING_DIES); };

/** Ravos made to return every creature card when we cast a spell. */
const every = (): DeckCard => { const d = real("Ravos, Soultender", { manaCost: "{B}", typeLine: "Creature — Human" }); const u = (d.tags as unknown as { units: { clause: number; trigger: { events: string[] }; counted: { steps: { target?: true; may?: true; back: { n: number | "all"; of?: object[] } }[] } }[] }).units.find((x) => x.clause === 3)!; u.trigger.events = ["cast"]; const s = u.counted.steps[0]!; delete s.target; delete s.may; s.back = { n: "all", of: [{ type: "creature" }] }; return d; };

beforeAll(() => { extraCheck.on = true; boardCheck.on = true; zoneCheck.on = true; countCheck.on = true; boardMemoCheck.on = true; });
afterAll(() => { extraCheck.on = false; boardCheck.on = false; zoneCheck.on = false; countCheck.on = false; boardMemoCheck.on = false; });

describe("which clauses run", () => {
  test.each<[string, number]>([["Eternal Witness", 1], ["Regrowth", 1], ["Life from the Loam", 1], ["Myr Retriever", 1], ["Grapple with the Past", 1], ["Crystal Chimes", 1], ["Hanna, Ship's Navigator", 1], ["Phyrexian Reclamation", 1], ["Codex Shredder", 2], ["Mortuary Mire", 2], ["Volrath's Stronghold", 2], ["Trading Post", 3], ["Ravos, Soultender", 3], ["Wrenn and Six", 1]])("%s #%i", (n, clause) => {
    expect(plan(n).ran.has(clause)).toBe(true);
  });
  test("a card played as the land on its back does nothing of its front (CR 712.9)", () => { expect(plan("Pinnacle Monk // Mystic Peak").ran.size).toBe(0); });
  test("two choices of cards in one clause, and a filter the engine cannot ask, are refused", () => {
    const d = plan("Regrowth").run[0]!;
    expect(unrunnable(d)).toBeUndefined();
    expect(unrunnable({ ...d, steps: [d.steps[0]!, { ...d.steps[0]! }] })).toBe("step: two choices of cards");
    const bad = real("Call to Mind"), u = (bad.tags as unknown as { units: { counted?: { steps: { back: { of: object[] } }[] } }[] }).units.find((x) => x.counted !== undefined)!;
    u.counted!.steps[0]!.back.of = [{ type: "creature", chosenType: true }];
    expect(planCard(readCard(bad), false, undefined, NOTHING_DIES).reasons.get(1)).toBe("filter: chosenType");
  });
  test("at random, a lesser mana value and any player's graveyard stay refused", () => { for (const n of ["Charmbreaker Devils", "Scrap Trawler", "Pulse of Murasa"]) expect(plan(n).run.flatMap((d) => d.steps).filter((s) => s.op === "return"), n).toEqual([]); });
});

describe("a spell", () => {
  const deck = (): DeckCard[] => [...times(10, () => real("Regrowth")), ...times(8, blank(1, "Sorcery")), ...times(4, blank(2, "Sorcery")), ...times(18, basic("Forest"))];
  test("Regrowth takes the dearest card we can cast, which is a move and no draw, and never itself", () => {
    const b = backs(play(deck()));
    expect(b.length).toBeGreaterThan(40);
    for (const x of b) {
      expect(x.cards).toHaveLength(1);
      const since = x.before.map((e) => e.kind === "emit" && e.event === EV_CAST).lastIndexOf(true);
      expect(x.before.slice(since).filter((e) => e.kind === "emit" && e.event === EV_DRAW)).toEqual([]);
    }
    expect(b.filter((x) => x.cards[0] === "Sorcery 2").length).toBeGreaterThan(5);
    expect(b.filter((x) => x.cards[0] === "Regrowth")).toEqual([]);
  });
  test("with no target it is not cast (CR 601.2c)", () => {
    const ev = play([...times(20, () => real("Regrowth")), ...times(20, basic("Forest"))]);
    expect(casts(ev, "Regrowth")).toEqual([]);
  });
  test("a spell whose only targets are spells that do the same is not cast for them", () => {
    const ev = play([...times(10, () => real("Call to Mind", { manaCost: "{U}" })), ...times(6, () => real("Call to Mind", { name: "Recall to Mind", manaCost: "{U}" })), ...times(4, () => real("Divination", { manaCost: "{U}" })), ...times(20, basic("Island"))]), b = backs(ev);
    expect(b.length).toBeGreaterThan(10);
    for (const x of b) expect(x.cards).toEqual(["Divination"]);
  });
  test("a spell that may have no target and does more is cast for the rest of it once nothing else can be (CR 115.6)", () => {
    // No creature card in the deck: nothing it could take is ever there.
    for (const [n, land, mana] of [["Footbottom Feast", "Swamp", "{B}"], ["True Ancestry", "Forest", "{G}"]] as const) {
      const ev = play([...times(10, () => real(n, { manaCost: mana, typeLine: "Sorcery" })), ...times(12, blank(1, "Sorcery")), ...times(18, basic(land))], { trials: 25, turns: 6 }), own = casts(ev, n);
      expect(own.length, n).toBeGreaterThan(20);
      // The plain spells of the hand first: one cast after it in its turn is the card it drew.
      for (const e of own) {
        const turn = ev.slice(ev.indexOf(e) + 1).filter((x) => x.trial === e.trial && x.turn === e.turn && x.kind === "emit" && x.card === "Sorcery 1");
        if (turn.some((x) => x.event === EV_CAST)) expect(turn[0]!.event, n).toBe(EV_DRAW);
      }
      if (n === "Footbottom Feast") expect(own.every((e) => ev.slice(ev.indexOf(e)).find((x) => x.kind === "emit" && x.event === EV_DRAW)?.turn === e.turn)).toBe(true);
    }
    // Two life are not worth a card: such a spell stays in the hand.
    const life = (): DeckCard => { const d = real("Life from the Loam", { manaCost: "{G}" }); (d.tags as unknown as { units: { counted?: { steps: object[] } }[] }).units.find((u) => u.counted !== undefined)!.counted!.steps.push({ op: "gain-life", amount: { fixed: 2 } }); return d; };
    expect(readCard(life()).tags!.units!.some((u) => u.steps.some((x) => x.op === "gain-life"))).toBe(true);
    expect(casts(play([...times(10, life), ...times(12, blank(1, "Artifact")), ...times(18, basic("Forest"))], { trials: 12, turns: 6 }), "Life from the Loam")).toEqual([]);
  });
  test("Life from the Loam: up to three lands, and no other card", () => {
    const b = backs(play([...times(10, () => real("Life from the Loam")), ...times(14, () => real("Evolving Wilds")), ...times(14, basic("Forest")), ...times(6, blank(1, "Sorcery"))]));
    expect(b.length).toBeGreaterThan(20);
    for (const x of b) { expect(x.cards.filter((c) => c !== "Evolving Wilds" && c !== "Forest")).toEqual([]); expect(x.cards.length).toBeLessThanOrEqual(3); }
    expect(b.some((x) => x.cards.length > 1)).toBe(true);
  });
  test("Grapple with the Past mills first, and may take what it milled; it has no target, so it is cast into an empty graveyard", () => {
    const b = backs(play([...times(12, () => real("Grapple with the Past")), ...times(16, basic("Forest")), ...times(12, blank(2))], { turns: 4 }));
    expect(b.length).toBeGreaterThan(30);
    for (const x of b) for (const c of x.cards) expect(["Forest", "Creature 2"]).toContain(c);
    expect(b.filter((x) => x.cards.length === 1).length).toBeGreaterThan(b.length / 2);
  });
});

describe("a card with a land on its back", () => {
  test("Bala Ged Recovery is cast for a card worth taking, and is played as the land where there is none", () => {
    const n = "Bala Ged Recovery // Bala Ged Sanctuary", ev = play([...times(12, () => real(n, { manaCost: "{G}" })), ...times(12, blank(1, "Sorcery")), ...times(14, basic("Forest"))], { turns: 6 }), b = backs(ev);
    expect(b.length).toBeGreaterThan(20);
    for (const x of b) expect(["Sorcery 1", "Forest"]).toContain(x.cards[0]);
    expect(casts(ev, n).length).toBe(b.length);
    expect(ev.filter((e) => e.kind === "emit" && e.event === EV_LAND_PLAY && e.card === n).length).toBeGreaterThan(10);
  });
});

describe("a permanent", () => {
  const witness = (more: DeckCard[]): DeckCard[] => [...times(10, () => real("Eternal Witness", { manaCost: "{G}{G}" })), ...more, ...times(18, basic("Forest"))];
  test("Eternal Witness waits while another spell can be cast and nothing in the graveyard is worth taking, and is cast once nothing else can", () => {
    const ev = play(witness(times(12, blank(2))), { turns: 6 });
    const own = casts(ev, "Eternal Witness");
    expect(own.length).toBeGreaterThan(20);
    for (const e of own) expect(e.turn).toBeGreaterThan(1);
    // Two lands: the bear goes first.
    const both = new Set(ev.filter((e) => e.turn === 2 && e.kind === "emit" && e.event === EV_CAST).map((e) => `${e.trial}:${e.card}`));
    expect([...both].filter((x) => x.endsWith("Creature 2")).length).toBeGreaterThan(10);
  });
  test("Dundoolin Weaver returns a card only beside two more creatures (CR 603.4)", () => {
    const weaver = (): DeckCard => real("Dundoolin Weaver", { manaCost: "{G}" }), alone = backs(play([weaver(), ...times(14, () => real("Evolving Wilds")), ...times(18, basic("Forest")), ...times(8, blank(9, "Sorcery"))], { trials: 60 }));
    expect(alone).toEqual([]);
    const ev = play([...times(12, weaver), ...times(12, () => real("Evolving Wilds")), ...times(14, basic("Forest"))], { trials: 25 }), b = backs(ev);
    expect(b.length).toBeGreaterThan(10);
    for (const x of b) expect(x.before.filter((e) => e.kind === "emit" && e.event === EV_CAST && e.card === "Dundoolin Weaver").length).toBeGreaterThan(2);
  });
  test("with a card worth taking it comes first", () => {
    const b = backs(play(witness(times(12, blank(1, "Sorcery")))));
    expect(b.length).toBeGreaterThan(40);
    // The dearest it can cast, which is another Witness where one was discarded.
    for (const x of b) expect(["Sorcery 1", "Eternal Witness"]).toContain(x.cards[0]);
    expect(b.filter((x) => x.cards[0] === "Sorcery 1").length).toBeGreaterThan(30);
  });
  test("Phyrexian Reclamation: two mana and two life for a creature, as often as it is paid", () => {
    const deck = [...times(8, () => real("Phyrexian Reclamation")), ...times(10, () => real("Stitcher's Supplier")), ...times(12, blank(2)), ...times(18, basic("Swamp"))], b = backs(play(deck, { turns: 6 }));
    expect(b.length).toBeGreaterThan(20);
    for (const x of b) { expect(["Stitcher's Supplier", "Creature 2"]).toContain(x.cards[0]); expect(x.life).toBe(40 - 2 * (1 + x.before.filter((e) => e.kind === "back").length)); }
  });
  /** Stitcher's Supplier fills the graveyard; the cards it mills that are of use to `c` are of the type `type`. */
  const milled = (n: number, c: () => DeckCard, type: string): DeckCard[] => [...times(n, c), ...times(12, () => real("Stitcher's Supplier")), ...times(16, blank(2, type)), ...times(20, basic("Swamp"))];
  test("Crystal Chimes takes every enchantment there is, and has no target", () => {
    const b = backs(play(milled(10, () => real("Crystal Chimes", { manaCost: "{1}" }), "Enchantment"), { turns: 8 }));
    expect(b.length).toBeGreaterThan(20);
    for (const x of b) { expect(new Set(x.cards)).toEqual(new Set(["Enchantment 2"])); expect(x.before.filter((e) => e.kind === "aim")).toEqual([]); }
    expect(b.some((x) => x.cards.length > 1)).toBe(true);
  });
  test("Hanna, Ship's Navigator: {T} and mana, an artifact or an enchantment each turn", () => {
    const b = backs(play(milled(6, () => JSON.parse(JSON.stringify(real("Hanna, Ship's Navigator", { manaCost: "{B}" })).replaceAll("{1}{W}{U}", "{1}")) as DeckCard, "Artifact"), { turns: 8 }));
    expect(b.length).toBeGreaterThan(20);
    for (const x of b) expect(x.cards).toEqual(["Artifact 2"]);
  });
  test("an ability takes a card of no use only when nothing else can be cast", () => {
    const hanna = (): DeckCard => JSON.parse(JSON.stringify(real("Hanna, Ship's Navigator", { manaCost: "{B}" })).replaceAll("{1}{W}{U}", "{1}")) as DeckCard;
    const ev = play([...times(6, hanna), ...times(12, () => real("Stitcher's Supplier")), ...times(12, blank(14, "Artifact")), ...times(10, blank(1)), ...times(18, basic("Swamp"))], { turns: 8 }), b = backs(ev);
    expect(b.length).toBeGreaterThan(20);
    for (const x of b) expect(x.after.filter((e) => e.turn === x.turn && e.kind === "emit" && e.event === EV_CAST)).toEqual([]);
  });
  test("a creature that returns another as it dies is no target of its own ability", () => {
    const free = real("Vampiric Rites"); delete (free.tags as unknown as { units: { cost: { mana?: string } }[] }).units[0]!.cost.mana;
    const ev = play([...times(10, () => real("Myr Retriever", { manaCost: "{0}", manaValue: 0 })), ...times(8, () => structuredClone(free)), ...times(28, basic("Swamp"))], { turns: 5 }).filter((e) => e.kind === "aim");
    expect(ev.length).toBeGreaterThan(20);
    for (const e of ev) expect(e.event).toBeLessThan(e.gy);
  });
  test("a card that comes back is in the hand for a count of it (`countCheck`), and one that was discarded as the turn's spells are cast is there once", () => {
    const castle = (JSON.parse(readFileSync(new URL("./__fixtures__/wheel-cards.json", import.meta.url), "utf8")) as Record<string, DeckCard>)["Castle Locthwain"]!;
    expect(backs(play([...times(10, () => real("Regrowth", { manaCost: "{B}" })), ...times(6, () => structuredClone(castle)), ...times(12, blank(1, "Sorcery")), ...times(14, basic("Swamp"))], { trials: 20 })).length).toBeGreaterThan(20);
    // The spell itself is in no zone while it takes a land, which is chosen by what each could pay for: a count of the hand among it.
    expect(backs(play([...times(10, () => real("Regrowth", { manaCost: "{B}" })), ...times(6, () => structuredClone(castle)), ...times(10, () => real("Evolving Wilds")), ...times(8, basic("Swamp")), ...times(6, () => real("Stitcher's Supplier")), ...times(6, blank(6))], { trials: 12 })).filter((x) => ["Swamp", "Evolving Wilds", "Castle Locthwain"].includes(x.cards[0]!)).length).toBeGreaterThan(5);
    const looting = (JSON.parse(readFileSync(new URL("./__fixtures__/clause-run-cards.json", import.meta.url), "utf8")) as Record<string, DeckCard>)["Faithless Looting"]!;
    const ev = play([...times(10, every), ...times(12, () => ({ ...structuredClone(looting), card: { ...looting.card, manaCost: "{B}" } }) as DeckCard), ...times(14, blank(11)), ...times(18, basic("Swamp"))], { trials: 20, turns: 8 });
    expect(backs(ev).filter((x) => x.cards.includes("Creature 11")).length).toBeGreaterThan(5);
  });
  test("a card that came back on a turn of one game comes back on the same turn of the next", () => {
    const b = backs(play([...times(14, () => real("Regrowth")), blank(1, "Sorcery")(), ...times(22, basic("Forest"))], { trials: 200, turns: 5 }));
    expect(b.filter((x, i) => i > 0 && b[i - 1]!.turn === x.turn && b[i - 1]!.trial !== x.trial).length).toBeGreaterThan(2);
  });
  test("a permanent given up for its own ability is no target of it: it is chosen before the cost is paid (CR 602.2b)", () => {
    const b = backs(play([...times(12, () => real("Codex Shredder", { manaCost: "{1}" })), ...times(8, blank(1, "Sorcery")), ...times(20, basic("Forest"))], { turns: 9 }));
    expect(b.length).toBeGreaterThan(10);
    // One left the graveyard and the Shredder came: as many as there were when the target was chosen.
    for (const x of b) expect(x.gy).toBe(x.before.filter((e) => e.kind === "aim").at(-1)!.gy);
  });
  test("Buried Ruin stays: a land is not given up for a card (owner 2026-12-23)", () => {
    expect(backs(play([...times(16, () => real("Buried Ruin")), ...times(12, () => real("Codex Shredder", { manaCost: "{1}" })), ...times(12, basic("Forest"))], { turns: 9 })).filter((x) => x.clause === "Buried Ruin")).toEqual([]);
  });
});

describe("the target", () => {
  test("Wrenn and Six goes up each turn, with a land to take or with none (CR 115.6), and takes one where there is", () => {
    const ev = play([...times(6, () => real("Wrenn and Six", { manaCost: "{G}{G}" })), ...times(14, () => real("Evolving Wilds")), ...times(16, basic("Forest")), ...times(6, blank(6))], { trials: 25 }), b = backs(ev), aims = ev.filter((e) => e.kind === "aim");
    expect(b.length).toBeGreaterThan(40);
    expect(aims.filter((e) => e.card === "").length).toBeGreaterThan(5);
    for (const x of b) if (x.cards.length > 0) expect(["Evolving Wilds", "Forest"]).toContain(x.cards[0]);
  });
  test("two abilities that wait together are aimed at two cards", () => {
    // Each Supplier that is given up mills three; what is asked is that no card is the target of two abilities at once.
    const ev = play([...times(12, () => real("Ravos, Soultender", { manaCost: "{B}", typeLine: "Creature — Human" })), ...times(12, () => real("Stitcher's Supplier")), ...times(18, basic("Swamp")), ...times(10, blank(2))], { trials: 25, turns: 6 }), at = new Map<string, number>();
    for (const e of ev) if (e.kind === "aim" && e.card !== "") at.set(`${e.trial}:${e.turn}`, (at.get(`${e.trial}:${e.turn}`) ?? 0) + 1);
    expect(Math.max(...at.values())).toBeGreaterThan(1);
    // Each of them gets its card: none finds its target gone.
    expect(backs(ev).filter((x) => x.cards.length === 0)).toEqual([]);
    expect(backs(ev).length).toBe([...at.values()].reduce((x, y) => x + y, 0));
  });
  test("a spell whose target has left the graveyard does nothing (CR 608.2b)", () => {
    // What the cast of Regrowth sets off resolves before it.
    const ev = play([...times(8, every), ...times(8, () => real("Regrowth", { manaCost: "{B}" })), ...times(10, () => real("Stitcher's Supplier")), ...times(18, basic("Swamp"))], { trials: 25, turns: 6 });
    expect(ev.filter((e) => e.kind === "back" && e.clause === "Ravos, Soultender").length).toBeGreaterThan(10);
    const aimed = ev.filter((e) => e.kind === "aim" && e.clause === "Regrowth#1").length, done = ev.filter((e) => e.kind === "back" && e.clause === "Regrowth").length;
    expect(aimed).toBeGreaterThan(done);
  });
});

describe("it ends", () => {
  /** An outlet that asks for no mana, which no such deck has: each creature given up is a card. */
  const free = (): DeckCard => { const d = real("Vampiric Rites"), u = (d.tags as unknown as { units: { cost?: { mana?: string } }[] }).units[0]!; delete u.cost!.mana; return d; };
  test("two creatures that cost nothing and bring each other back as they die: each comes back once a turn", () => {
    const ev = play([...times(12, () => real("Myr Retriever", { manaCost: "{0}", manaValue: 0 })), ...times(8, free), ...times(30, basic("Swamp"))], { trials: 15, turns: 6 }), b = backs(ev);
    expect(b.length).toBeGreaterThan(30);
    for (const x of b) expect(x.cards).toEqual(["Myr Retriever"]);
    const perTurn = new Map<string, number>();
    for (const x of b) perTurn.set(`${x.trial}:${x.turn}`, (perTurn.get(`${x.trial}:${x.turn}`) ?? 0) + 1);
    expect(Math.max(...perTurn.values())).toBeLessThanOrEqual(12);
    expect(Math.max(...perTurn.values())).toBeGreaterThan(1);
  });
});

describe("the top of the library", () => {
  test("Volrath's Stronghold puts a creature we can cast on top, and it is the next card drawn", () => {
    const deck = [...times(14, () => real("Volrath's Stronghold")), ...times(14, basic("Swamp")), ...times(10, () => real("Stitcher's Supplier")), ...times(20, blank(1))];
    const b = backs(play(deck, { turns: 9 })).filter((x) => x.clause === "Volrath's Stronghold");
    expect(b.length).toBeGreaterThan(5);
    let met = 0;
    for (const x of b) { expect(["Creature 1", "Stitcher's Supplier"]).toContain(x.cards[0]); const at = x.after.findIndex((e) => e.kind === "emit" && e.event === EV_DRAW), next = x.after[at]; if (next === undefined || x.after.slice(0, at).some((e) => e.kind === "step")) continue; met++; expect(next.card).toBe(x.cards[0]); }
    expect(met).toBeGreaterThan(3);
  });
  test("not a card that costs less than the average of the library: it is drawn instead of another", () => {
    const deck = [...times(14, () => real("Volrath's Stronghold")), ...times(14, basic("Swamp")), ...times(10, () => real("Stitcher's Supplier")), ...times(8, blank(1)), ...times(8, blank(4)), ...times(14, blank(15))], b = backs(play(deck, { turns: 9 }));
    expect(b.length).toBeGreaterThan(3);
    for (const x of b) expect(x.cards).toEqual(["Creature 4"]);
  });
  test("nor while another card can be cast", () => {
    const b = backs(play([...times(14, () => real("Volrath's Stronghold")), ...times(14, basic("Swamp")), ...times(10, () => real("Stitcher's Supplier")), ...times(20, blank(1))], { turns: 9 }));
    // Nothing is cast after it in its turn.
    for (const x of b) expect(x.after.filter((e) => e.turn === x.turn && e.kind === "emit" && e.event === EV_CAST)).toEqual([]);
  });
  test("what can be cast is not asked in the middle of a land play (`boardMemoCheck`)", () => {
    const b = backs(play([...times(10, () => real("Volrath's Stronghold")), ...times(12, () => real("Evolving Wilds")), ...times(12, basic("Swamp")), ...times(10, () => real("Stitcher's Supplier")), ...times(12, blank(3))], { turns: 9 }));
    expect(b.length).toBeGreaterThan(5);
  });
  test("Mortuary Mire leaves the library alone when nothing is worth drawing again", () => {
    const ev = play([...times(14, () => real("Mortuary Mire")), ...times(10, basic("Swamp")), ...times(8, () => real("Stitcher's Supplier")), ...times(20, blank(12))], { turns: 7 }), b = backs(ev);
    expect(b.flatMap((x) => x.cards).filter((c) => c === "Creature 12")).toEqual([]);
    // It is a land: it is played, and never cast for the card it takes.
    expect(casts(ev, "Mortuary Mire")).toEqual([]);
  });
});
