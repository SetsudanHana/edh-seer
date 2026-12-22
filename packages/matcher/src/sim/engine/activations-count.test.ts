/** WHAT THE COUNTERS AND THE REPORT SEE OF THE ACTIVATIONS (the "activations run" unit, T5, #1993), all of it with `activations` on. Real rows from Mongo at DERIVE 637 (`__fixtures__/activation-cards.json`); the basics, the vanilla creature, the answer and the sacrifice spell are hand-made. */
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { manaTags, ritualLine, withLines, withTap } from "../../mana-test-support.js";
import type { DeckCard } from "../../types.js";
import { EV_ENTERS, EV_LEAVES, EV_SACRIFICE } from "./events.js";
import { heldUpCheck } from "./legacy-support.js";
import { boardCheck, simulateLegacy, zoneCheck, type ActivationCard, type LegacyOptions } from "./legacy.js";

const fx = JSON.parse(readFileSync(new URL("./__fixtures__/activation-cards.json", import.meta.url), "utf8")) as Record<string, unknown>;
const real = (n: string): DeckCard => structuredClone(fx[n]) as DeckCard;
const basic = (name: string, c: string): DeckCard => ({ card: { name, typeLine: `Basic Land — ${name}`, oracleText: `({T}: Add {${c}}.)`, keywords: [], colors: [], colorIdentity: [c], producedMana: [c], manaValue: 0, manaCost: "", layout: "normal" }, tags: null }) as unknown as DeckCard;
const times = (n: number, f: () => DeckCard): DeckCard[] => Array.from({ length: n }, f);
const forests = (n: number): DeckCard[] => times(n, () => basic("Forest", "G"));
const islands = (n: number): DeckCard[] => times(n, () => basic("Island", "U"));
type Trace = Parameters<NonNullable<LegacyOptions["clauseTrace"]>>[0];
type View = { trial: number; turn: number; landsOnBoard: number; landNames: readonly string[] };
const play = (deck: DeckCard[], extra: Partial<LegacyOptions> = {}): { r: ReturnType<typeof simulateLegacy>; events: Trace[]; views: View[] } => {
  const events: Trace[] = [], views: View[] = [];
  const r = simulateLegacy(deck, {
    answers: new Set<string>(), protection: new Set<string>(), trials: 40, turns: 7, seed: 5, mulligan: false, memoCheck: true, activations: true, forceTurn: 1, doNothing: "perGame", landsInHand: "perGame",
    clauseTrace: (e: Trace) => { events.push(e); }, observe: (g: View) => { views.push({ trial: g.trial, turn: g.turn, landsOnBoard: g.landsOnBoard, landNames: g.landNames.slice() }); }, ...extra,
  } as LegacyOptions);
  return { r, events, views };
};
/** The distinct values of a per-game series on a turn. */
const on = (rows: readonly (readonly number[])[], turn: number): number[] => [...new Set(rows[turn - 1]!)].sort((a, b) => a - b);

beforeAll(() => { zoneCheck.on = true; boardCheck.on = true; });
afterAll(() => { zoneCheck.on = false; boardCheck.on = false; });

describe("do-nothing turns", () => {
  test("Spectral Sailor out, four Islands and no spell in hand: the turn is played, its draw was payable, and it is counted as an activation; on three Islands nothing was payable", () => {
    const { r } = play([real("Spectral Sailor"), ...islands(39)], { forceName: "Spectral Sailor" });
    for (const t of [4, 5, 6, 7]) { expect(on(r.doNothingGames!, t), `T${t}`).toEqual([0]); expect(on(r.doNothingPayable!, t)).toEqual([1]); expect(on(r.landsInHandGames!.activations, t)).toEqual([1]); }
    for (const t of [2, 3]) { expect(on(r.doNothingGames!, t), `T${t}`).toEqual([1]); expect(on(r.doNothingPayable!, t)).toEqual([0]); expect(on(r.landsInHandGames!.activations, t)).toEqual([0]); }
  });
  test("a board of Mind Stone alone is a do-nothing turn: a use the pilot always declines is neither a play nor payable", () => {
    const { r } = play([real("Mind Stone"), ...forests(39)], { forceName: "Mind Stone" });
    for (const t of [3, 4, 5, 6, 7]) { expect(on(r.doNothingGames!, t), `T${t}`).toEqual([1]); expect(on(r.landsInHandGames!.activations, t)).toEqual([0]); }
  });
  test("what cannot be used yet is not payable: Merfolk Looter on the turn after it enters is, Bonders' Enclave on three lands is not (its own mana does not pay for it)", () => {
    const loot = play([real("Merfolk Looter"), ...islands(39)], { forceName: "Merfolk Looter" }).r;
    for (const t of [3, 4, 5]) { expect(on(loot.doNothingGames!, t)).toEqual([0]); expect(on(loot.landsInHandGames!.activations, t)).toEqual([1]); }
    const ogre = { card: { name: "Ogre", typeLine: "Creature — Ogre", oracleText: "", keywords: [], colors: [], colorIdentity: [], manaValue: 0, manaCost: "{0}", power: "4", toughness: "4", layout: "normal" }, tags: null } as unknown as DeckCard;
    const s = play([real("Bonders' Enclave"), ...times(20, () => structuredClone(ogre)), ...forests(19)], { forceName: "Bonders' Enclave", trials: 80 });
    let three = 0, four = 0;
    for (const v of s.views) {
      if (!v.landNames.includes("Bonders' Enclave") || v.turn < 3) continue;
      const n = s.r.landsInHandGames!.activations[v.turn - 1]![v.trial]!;
      if (v.landsOnBoard <= 3) { three++; expect(n, `trial ${v.trial} T${v.turn}`).toBe(0); }
      else if (s.events.some((e) => e.trial === v.trial && e.turn < v.turn && e.kind === "emit" && e.event === EV_ENTERS && e.card === "Ogre")) { four++; expect(n, `trial ${v.trial} T${v.turn}`).toBe(1); }
    }
    expect(three).toBeGreaterThan(10);
    expect(four).toBeGreaterThan(10);
  });
  test("an activation only a ritual would pay is a named gap; the ability's own tap is made first, so an Enclave that paid for the ritual cannot also draw", () => {
    const rite = (): DeckCard => withLines({ card: { name: "Rite", typeLine: "Instant", oracleText: "", keywords: [], colors: [], colorIdentity: [], manaValue: 1, manaCost: "{1}", layout: "normal" }, tags: null } as unknown as DeckCard, [ritualLine(["G"], 3)]);
    const ogre = (): DeckCard => ({ card: { name: "Ogre", typeLine: "Creature — Ogre", oracleText: "", keywords: [], colors: [], colorIdentity: [], manaValue: 0, manaCost: "{0}", power: "4", toughness: "4", layout: "normal" }, tags: null }) as unknown as DeckCard;
    const s = play([real("Bonders' Enclave"), ...times(12, rite), ...times(12, ogre), ...forests(15)], { forceName: "Bonders' Enclave", trials: 150, turns: 4 });
    const named = s.r.doNothingOther!.filter((o) => o.cards.includes("Rite -> Bonders' Enclave (activation)"));
    expect(named.length).toBeGreaterThan(3);
    for (const o of named) expect(s.views.find((v) => v.trial === o.trial && v.turn === o.turn)!.landsOnBoard, `trial ${o.trial} T${o.turn}`).toBeGreaterThanOrEqual(2);
    // The Enclave as the only land, an Ogre out and a Rite in hand happens too, and names nothing.
    const lone = s.views.filter((v) => v.landsOnBoard === 1 && v.landNames[0] === "Bonders' Enclave" && v.turn > 1);
    expect(lone.length).toBeGreaterThan(3);
  });
  test("a turn whose only play was a minor effect is a play, and is counted apart: Crystal Ball among Islands from turn 2", () => {
    const games: { trial: number; minorOnly: number }[] = [];
    const { r } = play([real("Crystal Ball"), ...islands(39)], { forceName: "Crystal Ball", turns: 6, activationTrace: (g) => { games.push(g); } });
    // Cast on turn 3 ({3}), it scries on that turn from what is left only when a mana is: turn 4 is the first turn with nothing but the scry.
    for (const t of [4, 5, 6]) expect(on(r.doNothingGames!, t)).toEqual([0]);
    expect(games).toHaveLength(40);
    expect(new Set(games.map((g) => g.minorOnly))).toEqual(new Set([3]));
    const draws: number[] = [];
    play([real("Spectral Sailor"), ...islands(39)], { forceName: "Spectral Sailor", activationTrace: (g) => { draws.push(g.minorOnly); } });
    expect(new Set(draws)).toEqual(new Set([0]));
  });
});

describe("the same list elsewhere", () => {
  const sac = (i: number): DeckCard => ({ card: { name: `Sac ${i}`, typeLine: "Sorcery", oracleText: "Sacrifice a creature.", keywords: [], colors: [], colorIdentity: [], manaValue: 1, manaCost: "{1}", layout: "normal" },
    tags: { ...real("Spectral Sailor").tags!, abilities: [{ kind: "spell", clause: 1, repeats: "once", count: { floor: 1, ceiling: 1 }, amount: "1", effect: { kind: "", subject: { control: "you", token: null, type: "creature" } }, emits: [{ verb: "sacrifice", subject: { control: "you", token: null, type: "creature" } }] }],
      units: [{ clause: 1, kind: "spell", steps: [{ op: "sacrifice", abilities: [0] }], read: { complete: true, unread: [] } }] } }) as unknown as DeckCard;
  test("a card whose only activation is always declined is played as if it had none: Mind Stone is no engine worth keeping over another rock, so the first of two equal rocks is sacrificed", () => {
    const rock = (): DeckCard => withTap({ card: { name: "Plain Rock", typeLine: "Artifact", oracleText: "{T}: Add {C}.", keywords: [], colors: [], colorIdentity: [], producedMana: ["C"], manaValue: 2, manaCost: "{2}", layout: "normal" }, tags: null } as unknown as DeckCard, ["C"]);
    const cut = (i: number): DeckCard => JSON.parse(JSON.stringify(sac(i)).replaceAll('"creature"', '"artifact"').replace("Sacrifice a creature.", "Sacrifice an artifact.")) as DeckCard;
    const { events } = play([...times(8, () => real("Mind Stone")), ...times(8, rock), ...Array.from({ length: 8 }, (_, i) => cut(i)), ...forests(20)], { trials: 150, turns: 6 });
    let n = 0;
    for (let t = 0; t < 150; t++) {
      const mine = events.filter((e) => e.trial === t && e.kind === "emit"), at = mine.findIndex((e) => e.event === EV_SACRIFICE);
      const rocks = mine.slice(0, Math.max(0, at)).filter((e) => e.event === EV_ENTERS && (e.card === "Mind Stone" || e.card === "Plain Rock")).map((e) => e.card);
      if (at < 0 || rocks[0] !== "Mind Stone" || !rocks.includes("Plain Rock")) continue;
      n++;
      expect(mine[at]!.card, `trial ${t}`).toBe("Mind Stone");
    }
    expect(n).toBeGreaterThan(5);
  });
  test("a commander's activation (Shalai, Voice of Plenty: {4}{G}{G}) is used while it is out and gone when it leaves", () => {
    const { events } = play([...forests(26), ...times(8, () => basic("Plains", "W")), ...Array.from({ length: 8 }, (_, i) => sac(i))], { alsoPrice: [real("Shalai, Voice of Plenty")], turns: 11, trials: 60 });
    const puts = events.filter((e) => e.kind === "step" && e.clause === "Shalai, Voice of Plenty#3" && e.card === "add-counter");
    expect(puts.length).toBeGreaterThan(10);
    let left = 0;
    for (let t = 0; t < 60; t++) {
      let out = false;
      for (const e of events) {
        if (e.trial !== t) continue;
        if (e.kind === "emit" && e.card === "Shalai, Voice of Plenty") { if (e.event === EV_ENTERS) out = true; else if (e.event === EV_LEAVES) { out = false; left++; } }
        if (e.kind === "step" && e.clause === "Shalai, Voice of Plenty#3") expect(out, `trial ${t} T${e.turn}`).toBe(true);
      }
    }
    expect(left).toBeGreaterThan(5);
  });
  test("what an activation needs is what a fetch looks for: with Shalai out and no Forest in play, a Bauble finds a Forest", () => {
    const { events } = play([...times(24, () => basic("Plains", "W")), ...forests(4), ...times(12, () => real("Wayfarer's Bauble"))], { alsoPrice: [real("Shalai, Voice of Plenty")], turns: 9, trials: 80 });
    let n = 0;
    for (let t = 0; t < 80; t++) {
      const mine = events.filter((e) => e.trial === t), entered = (name: string) => (e: Trace): boolean => e.kind === "emit" && e.event === EV_ENTERS && e.card === name;
      const shalai = mine.findIndex(entered("Shalai, Voice of Plenty"));
      const search = mine.findIndex((e, k) => k > shalai && e.kind === "step" && e.card === "search");
      // Games where the first search with Shalai out comes before any Forest.
      if (shalai < 0 || search < 0 || mine.slice(0, search).some(entered("Forest"))) continue;
      n++;
      expect(mine.slice(search).find((e) => e.kind === "emit" && e.event === EV_ENTERS)!.card, `trial ${t}`).toBe("Forest");
    }
    expect(n).toBeGreaterThan(5);
  });
  test("the held-up hook leaves out a source an ability tapped", () => {
    const answer = (): DeckCard => ({ card: { name: "Answer", typeLine: "Instant", oracleText: "", keywords: [], colors: [], colorIdentity: [], manaValue: 1, manaCost: "{1}", layout: "normal" }, tags: manaTags([]) }) as unknown as DeckCard;
    const ogre = (): DeckCard => ({ card: { name: "Ogre", typeLine: "Creature — Ogre", oracleText: "", keywords: [], colors: [], colorIdentity: [], manaValue: 0, manaCost: "{0}", power: "4", toughness: "4", layout: "normal" }, tags: null }) as unknown as DeckCard;
    heldUpCheck.on = true; heldUpCheck.checked = 0; heldUpCheck.tapped = 0;
    try {
      play([real("Bonders' Enclave"), ...times(4, answer), ...times(8, ogre), ...forests(27)], { forceName: "Bonders' Enclave", answers: new Set(["Answer"]), holdUp: "held", heldManaUp: "histogram", turns: 9, trials: 80 } as Partial<LegacyOptions>);
      expect(heldUpCheck.checked).toBeGreaterThan(50);
      expect(heldUpCheck.tapped, "payable answers beside an Enclave tapped for its draw").toBeGreaterThan(5);
    } finally { heldUpCheck.on = false; }
  });
  test("the report reads the plan the game plays: the clauses that run are no rows, the refused ones keep their reasons, a fetchland's crack stays handled", () => {
    const names = ["Wayfarer's Bauble", "Sakura-Tribe Elder", "Spectral Sailor", "Bonders' Enclave", "Evolving Wilds", "War Room", "Greed", "Endless Atlas", "Augur il-Vec", "Urza's Blueprints"];
    const { r } = play([...names.map(real), ...forests(30)], { reportUnhandled: true, trials: 1, turns: 1 });
    const rows = r.unhandled!.map((u) => [u.card, u.reason]);
    for (const n of names.slice(0, 5)) expect(rows.filter((x) => x[0] === n), n).toEqual([]);
    expect(rows.filter((x) => names.includes(x[0]!))).toEqual(expect.arrayContaining([["War Room", "action: pay other"], ["Greed", "action: pay life"], ["Endless Atlas", "limits: if same-name (engine)"], ["Augur il-Vec", "limits: timing upkeep (engine)"]]));
    expect(rows.some((x) => x[0] === "Urza's Blueprints")).toBe(true);
  });
  test("the trace per game: uses by class, the first turn of one, and the declines", () => {
    const got = (deck: DeckCard[], forceName: string): { used: Record<string, number>; firstTurn: number; declined: number }[] => { const out: { used: Record<string, number>; firstTurn: number; declined: number }[] = []; play(deck, { forceName, turns: 6, activationTrace: (g) => { out.push(g); } }); return out; };
    for (const g of got([real("Wayfarer's Bauble"), ...forests(39)], "Wayfarer's Bauble")) expect(g).toMatchObject({ used: { ramp: 1, draw: 0, tutor: 0, minor: 0 }, firstTurn: 2, declined: 0 });
    for (const g of got([real("Expedition Map"), ...forests(39)], "Expedition Map")) expect(g).toMatchObject({ used: { ramp: 0, draw: 0, tutor: 1, minor: 0 }, firstTurn: 2 });
    // Mind Stone, cast on turn 2: out at the end of five main phases, never used.
    for (const g of got([real("Mind Stone"), ...forests(39)], "Mind Stone")) expect(g).toMatchObject({ used: { ramp: 0, draw: 0, tutor: 0, minor: 0 }, firstTurn: 0, declined: 5 });
  });
  test("the cards the activations change: their uses, what is declined, and a clause that runs only because the activation beside it can; no game is played for it", () => {
    let cards: ActivationCard[] = [];
    // SYNTHETIC: Mind Stone with an enters trigger, refused whole without the option.
    const stone = real("Mind Stone"); stone.card = { ...stone.card, name: "Stone That Gains", oracleText: `${stone.card.oracleText}\nWhen this artifact enters, you gain 1 life.` } as never;
    stone.tags!.units = [...stone.tags!.units!, { clause: 3, kind: "triggered", trigger: { events: ["enters"], self: true, actor: "you" }, steps: [{ op: "gain-life", amount: { fixed: 1 } }], read: { complete: true, unread: [] } }] as never;
    stone.tags!.abilities = [...stone.tags!.abilities, { kind: "triggered", clause: 3, repeats: "once", count: { floor: 1, ceiling: 1 }, amount: "1", trigger: { verbs: ["enters"], subject: { control: "you", token: null, self: true } }, effect: { kind: "" }, emits: [] }] as never;
    const { events } = play([...["Wayfarer's Bauble", "Mind Stone", "Merfolk Looter", "Greed", "Evolving Wilds", "Sakura-Tribe Elder"].map(real), stone, ...forests(30)], { alsoPrice: [real("Shalai, Voice of Plenty")], trials: 0, activationCards: (c) => { cards = c; } });
    expect(events).toEqual([]);
    expect(cards).toEqual([
      { name: "Merfolk Looter", commander: false, uses: ["draw"], declined: 0, sibling: false },
      { name: "Mind Stone", commander: false, uses: [], declined: 1, sibling: false },
      { name: "Sakura-Tribe Elder", commander: false, uses: ["ramp"], declined: 0, sibling: false },
      { name: "Shalai, Voice of Plenty", commander: true, uses: ["minor"], declined: 0, sibling: false },
      { name: "Stone That Gains", commander: false, uses: [], declined: 1, sibling: true },
      { name: "Wayfarer's Bauble", commander: false, uses: ["ramp"], declined: 0, sibling: false },
    ]);
  });
});
