/** A CARD OF THE LIBRARY INTO THE HAND, WITH NO DRAW (#1993): the top N looked at, revealed or milled, and which of them go where; and a search we may make. Real rows from Mongo (`__fixtures__/library-take-cards.json`) with the reading of `derive/library-take.ts`; some with another cost, so that a small deck casts them. */
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, test, vi } from "vitest";
import type { DeckCard } from "../../types.js";
import { unrunnable } from "./clause-exec.js";
import { planCard } from "./clause-plan.js";
import type { ClauseDef } from "./clauses.js";
import { countCheck, tell } from "./counts.js";
import { EV_CAST, EV_DRAW, EV_ENTERS, EV_LAND_PLAY, EV_SACRIFICE } from "./events.js";
import { NOTHING_DIES } from "./half-card.js";
import { boardCheck, extraCheck, gameStreams, simulateLegacy, zoneCheck, type LegacyOptions } from "./legacy.js";
import { readCard } from "./more-triggers.js";
import { makeChoicePolicy, PLAIN_FX, type SlotFx, type TakeAsk } from "./policy.js";

vi.setConfig({ testTimeout: 30_000 });
const fx = JSON.parse(readFileSync(new URL("./__fixtures__/library-take-cards.json", import.meta.url), "utf8")) as Record<string, unknown>;
const real = (n: string, over: Record<string, unknown> = {}): DeckCard => { const d = structuredClone(fx[n]) as DeckCard; d.card = { ...d.card, ...over } as never; return d; };
const times = (n: number, f: () => DeckCard): DeckCard[] => Array.from({ length: n }, f);
const COLOR: Record<string, string> = { Forest: "G", Island: "U", Swamp: "B" };
const basic = (n: string) => (): DeckCard => ({ card: { name: n, typeLine: `Basic Land — ${n}`, oracleText: `({T}: Add {${COLOR[n]}}.)`, keywords: [], colors: [], colorIdentity: [], producedMana: [COLOR[n]], manaValue: 0, manaCost: "", layout: "normal" }, tags: null }) as unknown as DeckCard;
const blank = (mv: number, type = "Creature — Bear") => (): DeckCard => ({ card: { name: `${type.split(" ")[0]} ${mv}`, typeLine: type, oracleText: "", keywords: [], colors: [], colorIdentity: [], manaValue: mv, manaCost: `{${mv}}`, ...(type.startsWith("Creature") ? { power: "1", toughness: "1" } : {}), layout: "normal" }, tags: null }) as unknown as DeckCard;
type Trace = Parameters<NonNullable<LegacyOptions["clauseTrace"]>>[0];
const play = (deck: DeckCard[], extra: Partial<LegacyOptions> = {}): Trace[] => {
  const ev: Trace[] = [];
  simulateLegacy(deck, { answers: new Set<string>(), protection: new Set<string>(), trials: 60, turns: 7, seed: 5, holdUp: 0, mulligan: false, memoCheck: true, clauseTrace: (e) => ev.push(e), ...extra });
  return ev;
};
interface Look { seen: string[]; taken: string[]; lib: number; gy: number; hand: number; during: Trace[]; after: Trace[]; turn: number }
/** Each look: the cards seen, those taken (with where to), what the library, the graveyard and the hand gained, and the events while it was made. */
const looks = (ev: Trace[]): Look[] => ev.flatMap((e, i) => {
  if (e.kind !== "look" || e.event < 0) return [];
  const j = ev.findIndex((x, k) => k > i && x.kind === "look" && x.event < 0), end = ev[j]!, cut = (s: string): string[] => (s === "" ? [] : s.split(" | "));
  return [{ seen: cut(e.card), taken: cut(end.card), lib: end.lib - e.lib, gy: end.gy - e.gy, hand: end.hand - e.hand, during: ev.slice(i + 1, j), after: ev.slice(j + 1, j + 40).filter((x) => x.trial === e.trial), turn: e.turn }];
});
const plan = (n: string) => planCard(readCard(real(n)), false, undefined, NOTHING_DIES);

beforeAll(() => { extraCheck.on = true; boardCheck.on = true; zoneCheck.on = true; });
afterAll(() => { extraCheck.on = false; boardCheck.on = false; zoneCheck.on = false; });

describe("which clauses run", () => {
  test.each<[string, number]>([["Satyr Wayfinder", 1], ["Sea Gate Oracle", 1], ["Dig Through Time", 2], ["Coiling Oracle", 1], ["Yuna's Whistle", 1], ["Treasure Hunt", 1], ["Mulch", 1], ["T'Chaka, Venerable King", 1], ["Planar Genesis", 1], ["Telling Time", 1], ["Diabolic Vision", 1], ["Professor Onyx", 2], ["Skyward Eye Prophets", 2], ["Avengers Tower", 3], ["Raven Familiar", 3], ["Pilgrim's Eye", 2], ["Flamekin Harbinger", 1], ["Spellseeker", 1], ["Elvish Rejuvenator", 1], ["Cavalier of Thorns", 2], ["Aminatou's Augury", 1], ["Genesis Ultimatum", 1], ["Into the Wilds", 1], ["Hit It!", 2]])("%s #%i", (n, clause) => {
    expect(plan(n).run.some((d) => d.clause === clause) || plan(n).reasons.get(clause)?.startsWith("whole-card")).toBe(true);
  });
  test("a skipped draw step stays refused, and a land or a creature by the number of her counters (Nissa)", () => {
    for (const n of ["Taigam, Sidisi's Hand", "Nissa, Steward of Elements"]) expect(plan(n).run, n).toEqual([]);
  });
  test("nothing but a land is put onto the battlefield, and a filter the engine cannot ask is refused", () => {
    const d = plan("Coiling Oracle").run[0]!, at = d.steps[0]!.look!;
    const as = (of: unknown): ClauseDef => ({ ...d, steps: [{ ...d.steps[0]!, look: { ...at, takes: [{ of: of as never, n: 1, to: "battlefield" }] } }] });
    expect(unrunnable(as([{ type: "land" }]))).toBeUndefined();
    expect(unrunnable(as([{ type: "creature" }]))).toBe("look: battlefield, not land-only");
    expect(unrunnable(as(undefined))).toBe("look: battlefield, not land-only");
    const bad = real("Satyr Wayfinder"), u = (bad.tags as unknown as { units: { counted?: { steps: { look: { takes: { of: object[] }[] } }[] } }[] }).units.find((x) => x.counted !== undefined)!;
    u.counted!.steps[0]!.look.takes[0]!.of = [{ type: "land", chosenType: true }];
    expect(planCard(readCard(bad), false, undefined, NOTHING_DIES).reasons.get(1)).toBe("filter: chosenType");
  });
});

describe("the top of the library", () => {
  test("Satyr Wayfinder: one land of the four, the rest into the graveyard; none where there is none; nobody draws (CR 121.5)", () => {
    const l = looks(play([...times(14, () => real("Satyr Wayfinder")), ...times(14, basic("Forest")), ...times(12, blank(9))]));
    expect(l.length).toBeGreaterThan(100);
    let missed = 0;
    for (const x of l) {
      const land = x.seen.includes("Forest");
      if (!land) missed++;
      expect(x).toMatchObject({ taken: land ? ["hand: Forest"] : [], lib: 0 - x.seen.length, gy: x.seen.length - (land ? 1 : 0), hand: land ? 1 : 0, during: [] });
      expect(x.seen.length).toBeLessThanOrEqual(4);
    }
    expect(missed).toBeGreaterThan(5);
  });
  test("a look takes one and leaves the other on the bottom, and emits no draw beside a card that draws", () => {
    const deck = [...times(12, () => real("Sea Gate Oracle")), ...times(6, () => real("Phyrexian Arena", { manaCost: "{1}{U}{U}" })), ...times(16, basic("Island"))];
    const ev = play(deck), took = looks(ev);
    expect(took.length).toBeGreaterThan(60);

    for (const x of took) { expect(x.during.filter((e) => e.kind === "emit" && e.event === EV_DRAW)).toEqual([]); expect(x).toMatchObject({ lib: x.seen.length < 2 ? -x.seen.length : -1, gy: 0, hand: 1 }); }
  });
  test("Mulch: every land of the four", () => {
    const l = looks(play([...times(14, () => real("Mulch")), ...times(16, basic("Forest")), ...times(10, blank(9))]));
    expect(l.length).toBeGreaterThan(60);
    for (const x of l) { const n = x.seen.filter((c) => c === "Forest").length; expect(x).toMatchObject({ hand: n, gy: x.seen.length - n, lib: 0 - x.seen.length }); }
    expect(Math.max(...l.map((x) => x.hand))).toBeGreaterThan(2);
  });
  test("Yuna's Whistle digs to the first creature and leaves the rest on the bottom; Treasure Hunt takes all it turned up", () => {
    const l = looks(play([...times(12, () => real("Yuna's Whistle")), ...times(20, basic("Forest")), ...times(5, blank(2))]));
    expect(l.length).toBeGreaterThan(40);
    for (const x of l) { const hit = x.seen.at(-1) === "Creature 2"; expect(x.seen.slice(0, -1)).not.toContain("Creature 2"); expect(x).toMatchObject({ hand: hit ? 1 : 0, taken: hit ? ["hand: Creature 2"] : [], gy: 0, lib: hit ? -1 : 0 }); }
    expect(l.some((x) => x.seen.length > 4)).toBe(true);
    expect(l.filter((x) => x.hand === 1).length).toBeGreaterThan(l.length / 2);
    const h = looks(play([...times(10, () => real("Treasure Hunt")), ...times(26, basic("Island"))]));
    expect(h.length).toBeGreaterThan(40);
    for (const x of h) expect(x).toMatchObject({ hand: x.seen.length, gy: 0, lib: 0 - x.seen.length });
  });
  test("Coiling Oracle: a land on top enters the battlefield, untapped; anything else goes to the hand", () => {
    const l = looks(play([...times(12, () => real("Coiling Oracle", { manaCost: "{G}{G}" })), ...times(16, basic("Forest")), ...times(10, blank(9))]));
    expect(l.length).toBeGreaterThan(80);
    for (const x of l) {
      const land = x.seen[0] === "Forest";
      expect(x).toMatchObject({ taken: [`${land ? "battlefield" : "hand"}: ${x.seen[0]}`], lib: -1, gy: 0, hand: land ? 0 : 1 });
      expect(x.during.filter((e) => e.kind === "emit").map((e) => e.event)).toEqual(land ? [EV_ENTERS] : []);
    }
  });
  test("a fetchland it turns up goes for its land when the look is done", () => {
    const l = looks(play([...times(12, () => real("Coiling Oracle", { manaCost: "{G}{G}" })), ...times(16, basic("Forest")), ...times(10, () => real("Evolving Wilds"))])).filter((x) => x.seen[0] === "Evolving Wilds");
    expect(l.length).toBeGreaterThan(15);
    for (const x of l) { const forest = x.after.findIndex((e) => e.kind === "emit" && e.event === EV_ENTERS); expect(x.after[forest]).toMatchObject({ card: "Forest" }); expect(x.after[forest]!.gy).toBeGreaterThan(0); }
  });
  test("Planar Genesis: a land onto the battlefield, or else a card to the hand, never both", () => {
    const l = looks(play([...times(12, () => real("Planar Genesis", { manaCost: "{G}{G}" })), ...times(12, basic("Forest")), ...times(14, blank(3))]));
    expect(l.length).toBeGreaterThan(60);
    for (const x of l) expect(x.taken).toEqual(x.seen.includes("Forest") ? ["battlefield: Forest"] : [expect.stringMatching(/^hand: /)]);
    expect(l.some((x) => !x.seen.includes("Forest"))).toBe(true);
  });
  test("Elvish Rejuvenator and Cavalier of Thorns: one land of the five onto the battlefield and no card for the hand", () => {
    for (const [n, rest, ready] of [["Elvish Rejuvenator", "lib", false], ["Cavalier of Thorns", "gy", true]] as const) {
      const pool = new Map<string, number>(), ev = play([...times(12, () => real(n, { manaCost: "{G}{G}", manaValue: 2 })), ...times(14, basic("Forest")), ...times(16, blank(9))], { trials: 40, turns: 4, observe: (g) => { pool.set(`${g.trial} ${g.turn}`, g.pool); } }), l = looks(ev);
      expect(l.length, n).toBeGreaterThan(20);
      for (const x of l) {
        const put = x.seen.includes("Forest") ? 1 : 0;
        expect(x.taken, n).toEqual(put === 1 ? ["battlefield: Forest"] : []);
        expect(x, n).toMatchObject({ hand: 0, lib: 0 - (rest === "lib" ? put : x.seen.length), gy: rest === "gy" ? x.seen.length - put : 0 });
      }
      // The Rejuvenator's comes tapped; the Cavalier's makes mana at once: two Forests paid and a third left over.
      const first = ev.filter((e) => e.kind === "look" && e.event === -1 && e.turn === 2 && e.card !== "").map((e) => pool.get(`${e.trial} 2`));
      expect(first.length, n).toBeGreaterThan(0);
      expect(new Set(first), n).toEqual(new Set([ready ? 1 : 0]));
    }
  });
  test("Into the Wilds: a land on top enters; any other card stays there and is the next draw", () => {
    const ev = play([...times(8, () => real("Into the Wilds", { manaCost: "{G}" })), ...times(14, basic("Forest")), ...times(16, blank(9))], { trials: 30, turns: 5 }), l = looks(ev);
    expect(l.length).toBeGreaterThan(40);
    for (const x of l) { const put = x.seen[0] === "Forest"; expect(x).toMatchObject({ taken: put ? ["battlefield: Forest"] : [], lib: put ? -1 : 0, gy: 0, hand: 0 }); }
    expect(l.some((x) => x.taken.length === 0)).toBe(true);
  });
  test("Aminatou's Augury: a land of the eight, and the other seven stay in exile; the free casts are a row of the not-run list", () => {
    const deck = [...times(12, () => real("Aminatou's Augury", { manaCost: "{1}" })), ...times(16, basic("Island")), ...times(12, blank(9))], l = looks(play(deck, { trials: 30, turns: 4 }));
    expect(l.length).toBeGreaterThan(30);
    for (const x of l) {
      const put = x.seen.includes("Island") ? 1 : 0;
      expect(x).toMatchObject({ taken: put === 1 ? ["battlefield: Island"] : [], lib: 0 - x.seen.length, gy: 0, hand: 0 });
      expect(x.during.filter((e) => e.kind === "spoil")).toHaveLength(x.seen.length - put);
    }
    expect(simulateLegacy(deck, { answers: new Set<string>(), protection: new Set<string>(), trials: 1, turns: 1, seed: 5, holdUp: 0, mulligan: false, reportUnhandled: true }).unhandled!.filter((u) => u.card === "Aminatou's Augury").map((u) => [u.clause, u.reason])).toEqual([[1, "unit: free casts of the exiled cards"]]);
  });
  test("Genesis Ultimatum: every land of the five onto the battlefield, the others into the hand, and the spell into exile", () => {
    const ev = play([...times(12, () => real("Genesis Ultimatum", { manaCost: "{1}" })), ...times(16, basic("Forest")), ...times(12, blank(9))], { trials: 40, turns: 4 }), l = looks(ev);
    expect(l.length).toBeGreaterThan(30);
    for (const x of l) { const n = x.seen.filter((c) => c === "Forest").length; expect(x).toMatchObject({ lib: 0 - x.seen.length, gy: 0, hand: x.seen.length - n }); expect(x.taken.filter((c) => c === "battlefield: Forest")).toHaveLength(n); }
    expect(Math.max(...l.map((x) => x.taken.filter((c) => c === "battlefield: Forest").length))).toBeGreaterThan(1);
    // The first one of a game is cast before anything was discarded: it is not in the graveyard.
    const first = new Map<number, number>();
    for (const e of ev) if (e.kind === "look" && !first.has(e.trial)) first.set(e.trial, e.gy);
    expect(new Set(first.values())).toEqual(new Set([0]));
  });
  test("Genesis Ultimatum's lands come at the same time: a trigger on one or more lands hears them once (CR 603.2c)", () => {
    // No card of ours that the engine runs prints this trigger: a made-up one, with the header Marneus Calgar's "one or more tokens you control enter" is read with.
    const hearer = (): DeckCard => ({
      card: { name: "Hearer", typeLine: "Enchantment", oracleText: "Whenever one or more lands you control enter, draw a card.", keywords: [], colors: [], colorIdentity: [], manaValue: 1, manaCost: "{1}", layout: "normal" },
      tags: { ...real("Genesis Ultimatum").tags, characteristics: { types: ["enchantment"], subtypes: [], colors: [], identity: [], cmc: 1, token: false, keywords: [] },
        units: [{ clause: 1, kind: "triggered", trigger: { events: ["enters"], actor: "you" }, header: { events: ["enters"], subject: { control: "you", token: null, type: "land" }, batch: true }, steps: [{ op: "draw", amount: { fixed: 1 }, abilities: [0] }], read: { complete: false, unread: ["cond: trigger", "later: counted amount"] } }],
        abilities: [{ kind: "triggered", effect: { kind: "draw-card", subject: { control: "you", token: null } }, trigger: { verbs: ["enters"], subject: { control: "you", token: null, type: "land", scope: "all" }, batched: true }, amount: "1", emits: [{ verb: "draw", subject: { control: "you", token: null } }], clause: 1, repeats: "repeatable", count: { floor: 1, ceiling: 1 } }] },
    }) as unknown as DeckCard;
    // One Hearer alone, so that what fires is not several of them.
    const l = looks(play([hearer(), ...times(14, () => real("Genesis Ultimatum", { manaCost: "{3}", manaValue: 3 })), ...times(20, basic("Forest"))], { trials: 60, turns: 5 }));
    const heard = l.map((x) => [x.taken.filter((c) => c === "battlefield: Forest").length, x.during.filter((e) => e.kind === "fire" && e.clause === "Hearer#1").length] as const).filter(([n, f]) => n > 1 && f > 0);
    expect(heard.length).toBeGreaterThan(5);
    for (const [, fired] of heard) expect(fired).toBe(1);
  });
  test("Telling Time and Diabolic Vision leave the next best card on top", () => {
    const l = looks(play([...times(12, () => real("Telling Time")), ...times(16, basic("Island")), ...times(12, blank(2))]));
    expect(l.length).toBeGreaterThan(50);
    for (const x of l.filter((y) => y.seen.length === 3)) { expect(x.taken.map((c) => c.split(":")[0])).toEqual(["hand", "library"]); expect(x).toMatchObject({ lib: -1, hand: 1, gy: 0 }); }
    const d = looks(play([...times(10, () => real("Diabolic Vision", { manaCost: "{U}{U}" })), ...times(16, basic("Island")), ...times(14, blank(3))]));
    expect(d.length).toBeGreaterThan(40);
    for (const x of d) expect(x).toMatchObject({ lib: -1, hand: 1, gy: 0 });
  });
  test("the cards that go back on top are in the library while their order is chosen (`countCheck`)", () => {
    // Castle Locthwain's ability counts the hand, and is asked about when a land is among the cards.
    const castle = (JSON.parse(readFileSync(new URL("./__fixtures__/wheel-cards.json", import.meta.url), "utf8")) as Record<string, DeckCard>)["Castle Locthwain"]!;
    countCheck.on = true;
    try { expect(looks(play([...times(10, () => real("Diabolic Vision", { manaCost: "{1}" })), ...times(6, () => structuredClone(castle)), ...times(16, basic("Swamp")), ...times(8, blank(3))], { trials: 20 })).length).toBeGreaterThan(20); } finally { countCheck.on = false; }
  });
  test("a fetchland put down tapped finds a land that comes tapped: no mana of it this turn", () => {
    const deck = [...times(12, () => real("Planar Genesis", { manaCost: "{G}{G}" })), ...times(14, basic("Forest")), ...times(12, () => real("Prismatic Vista"))], pool = new Map<number, number>();
    const l = play(deck, { turns: 2, trials: 150, observe: (g) => { if (g.turn === 2) pool.set(g.trial, g.pool); } }).filter((e) => e.kind === "look" && e.turn === 2 && e.card === "battlefield: Prismatic Vista");
    expect(l.length).toBeGreaterThan(5);
    expect(new Set(l.map((e) => pool.get(e.trial)))).toEqual(new Set([0]));
  });
  test("what is left goes to the bottom: it is not drawn again", () => {
    const ev = play([...times(8, () => real("Sea Gate Oracle")), ...times(16, basic("Island")), ...Array.from({ length: 30 }, (_, i) => blank(20 + i)())]);
    let left = 0;
    ev.forEach((e, i) => {
      if (e.kind !== "look" || e.event !== 2) return;
      const end = ev.slice(i + 1).find((x) => x.kind === "look")!, rest = e.card.split(" | ").filter((c) => c.startsWith("Creature") && !end.card.includes(c));
      for (const c of rest) { left++; expect(ev.slice(i).some((x) => x.trial === e.trial && x.kind === "emit" && x.event === EV_DRAW && x.card === c)).toBe(false); }
    });
    expect(left).toBeGreaterThan(20);
  });
  test("a land put down untapped pays for a spell this turn, one put down tapped does not", () => {
    // Turn 2, both lands spent on the look: only the land it found could pay for the one-drop.
    const after = (n: string): number => looks(play([...times(12, () => real(n, { manaCost: "{G}{G}" })), ...times(18, basic("Forest")), ...times(14, blank(1))], { turns: 2, trials: 150 })).filter((x) => x.turn === 2 && x.taken[0] === "battlefield: Forest" && x.after.some((e) => e.kind === "emit" && e.event === EV_CAST && e.turn === 2 && e.card === "Creature 1")).length;
    expect(after("Coiling Oracle")).toBeGreaterThan(5);
    expect(after("Planar Genesis")).toBe(0);
  });
  test("the mana it gives is counted in what is left of the turn", () => {
    const pool = new Map<number, number>(), deck = [...times(12, () => real("Coiling Oracle", { manaCost: "{G}{G}" })), ...times(18, basic("Forest")), ...times(10, blank(9))];
    const l = play(deck, { turns: 2, observe: (g) => { if (g.turn === 2) pool.set(g.trial, g.pool); } }).filter((e) => e.kind === "look" && e.turn === 2 && e.event < 0);
    const left = (to: string): Set<number | undefined> => new Set(l.filter((e) => e.card === to).map((e) => pool.get(e.trial)));
    expect([left("battlefield: Forest"), left("hand: Creature 9")]).toEqual([new Set([1]), new Set([0])]);
  });
  test("the cards it takes are told apart from the cards it draws, and it is played as a card that draws: before the other spells", () => {
    const told = (n: string, c: number) => { const t = tell(plan(n).run.find((d) => d.clause === c)!.steps); return [t.draws, t.takes]; };
    expect([told("Dig Through Time", 2), told("Planar Genesis", 1), told("Telling Time", 1), told("Mulch", 1)]).toEqual([[0, 2], [0, 1], [0, 1], [0, 1]]);
    const order = (deck: DeckCard[], first: (e: Trace) => boolean): [number, number] => {
      const ev = play(deck), by = new Map<string, Trace[]>(); let before = 0, all = 0;
      for (const e of ev) { const k = `${e.trial} ${e.turn}`; by.set(k, [...(by.get(k) ?? []), e]); }
      for (const t of by.values()) { const a = t.findIndex(first), b = t.findIndex((e) => e.kind === "emit" && e.event === EV_CAST && e.card === "Creature 2"); if (a >= 0 && b >= 0) { all++; if (a < b) before++; } }
      return [before, all];
    };
    const spell = order([...times(12, () => real("Mulch")), ...times(20, basic("Forest")), ...times(12, blank(2))], (e) => e.kind === "emit" && e.event === EV_CAST && e.card === "Mulch");
    expect(spell[1]).toBeGreaterThan(20);
    expect(spell[0]).toBe(spell[1]);
    const free = order([...times(8, () => real("Skyward Eye Prophets", { manaCost: "{2}{G}" })), ...times(18, basic("Forest")), ...times(12, blank(2))], (e) => e.kind === "look");
    expect(free[1]).toBeGreaterThan(20);
    expect(free[0]).toBe(free[1]);
  });
  test("at the upkeep, before any payment is open, it asks what the coming main phase could cast", () => {
    // Taigam without the two lines that keep it off ("Skip your draw step" and the last one).
    const whole = real("Taigam, Sidisi's Hand"), taigam = (): DeckCard => { const d = real("Taigam, Sidisi's Hand", { manaCost: "{1}{U}", oracleText: whole.card.oracleText!.split("\n")[1] }), t = d.tags as unknown as { units: { clause: number }[] }; t.units = t.units.filter((u) => u.clause === 2).map((u) => ({ ...u, clause: 1 })); return d; };
    const l = looks(play([...times(8, taigam), ...times(18, basic("Island")), ...times(8, blank(3)), ...times(8, blank(2))], { turns: 8 })).filter((x) => x.turn > 4 && !x.seen.includes("Taigam, Sidisi's Hand") && ["Creature 3", "Creature 2"].every((c) => x.seen.includes(c)) && x.taken[0] !== "hand: Island");
    expect(l.length).toBeGreaterThan(8);
    for (const x of l) expect(x.taken).toEqual(["hand: Creature 3"]);
  });
  test("an ability is not used with no card in the library", () => {
    const at = looks(play([...times(4, () => real("Skyward Eye Prophets", { manaCost: "{2}{G}" })), ...times(12, basic("Forest"))], { turns: 9 }));
    expect(at.length).toBeGreaterThan(30);
    expect(at.every((x) => x.seen.length === 1)).toBe(true);
  });
  test("Skyward Eye Prophets is used, and never the turn it comes (CR 302.6)", () => {
    const ev = play([...times(8, () => real("Skyward Eye Prophets", { manaCost: "{2}{G}" })), ...times(18, basic("Forest")), ...times(10, blank(2))]);
    const cast = new Map<string, number>();
    for (const e of ev) if (e.kind === "emit" && e.event === EV_ENTERS && e.card === "Skyward Eye Prophets" && !cast.has(`${e.trial}`)) cast.set(`${e.trial}`, e.turn);
    const at = ev.filter((e) => e.kind === "look" && e.event >= 0);
    expect(at.length).toBeGreaterThan(80);
    for (const e of at) expect(e.turn).toBeGreaterThan(cast.get(`${e.trial}`)!);
  });
});

describe("a search we may make", () => {
  test("Pilgrim's Eye finds a basic for the hand, Spellseeker a cheap spell, Flamekin Harbinger puts an Elemental on top", () => {
    const seen: { how: string; card: string }[] = [], see = { sightTrace: (e: { how: string; card: string }): void => { if (e.how !== "seven") seen.push(e); } } as Partial<LegacyOptions>;
    play([...times(12, () => real("Pilgrim's Eye")), ...times(14, basic("Forest")), ...times(10, blank(9))], see);
    expect(seen.length).toBeGreaterThan(60);
    expect(new Set(seen.map((e) => `${e.how} ${e.card}`))).toEqual(new Set(["found-hand Forest"]));
    seen.length = 0;
    play([...times(12, () => real("Spellseeker")), ...times(16, basic("Island")), ...times(6, blank(2, "Instant")), ...times(6, blank(3, "Instant"))], see);
    expect(new Set(seen.map((e) => `${e.how} ${e.card}`))).toEqual(new Set(["found-hand Instant 2"]));
    seen.length = 0;
    play([...times(12, () => real("Flamekin Harbinger", { manaCost: "{G}" })), ...times(16, basic("Forest")), ...times(6, blank(3, "Creature — Elemental")), ...times(6, blank(4))], see);
    expect(new Set(seen.map((e) => `${e.how} ${e.card}`))).toEqual(new Set(["found-library Creature 3", "found-library Flamekin Harbinger"]));
  });
});

describe("what a card is in the library", () => {
  const SPLIT = "Silundi Vision // Silundi Isle", see = (deck: DeckCard[], extra: Partial<LegacyOptions> = {}): Set<string> => { const found = new Set<string>(); play(deck, { sightTrace: (e) => { if (e.how !== "seven") found.add(e.card); }, ...extra }); return found; };
  // With its own look unread, so that only the card asked about takes one.
  const SPLITS = (): DeckCard => ({ ...real(SPLIT), tags: null });
  test("a changeling is every creature type (CR 702.73a), for a look and for a search", () => {
    const l = looks(play([...times(12, () => real("Karumonix, the Rat King", { manaCost: "{G}{G}" })), ...times(16, basic("Forest")), ...times(6, () => real("Graveshifter")), ...times(6, blank(9))]));
    const beside = l.filter((x) => x.seen.includes("Graveshifter"));
    expect(beside.length).toBeGreaterThan(15);
    for (const x of beside) expect(x.taken.filter((c) => c === "hand: Graveshifter")).toHaveLength(x.seen.filter((c) => c === "Graveshifter").length);
    expect(l.some((x) => x.taken.includes("hand: Creature 9"))).toBe(false);
    expect(see([...times(12, () => real("Flamekin Harbinger", { manaCost: "{G}" })), ...times(16, basic("Forest")), ...times(6, () => real("Graveshifter")), ...times(6, blank(4))], { trials: 20 })).toEqual(new Set(["Graveshifter", "Flamekin Harbinger"]));
  });
  test("cast, it is its front alone (CR 712.8c): an instant goes to the graveyard and is no permanent", () => {
    const ev = play([...times(10, () => real(SPLIT, { manaCost: "{U}" })), ...times(20, basic("Island"))], { turns: 4 }), of = (event: number): number => ev.filter((e) => e.kind === "emit" && e.event === event && e.card === SPLIT).length;
    expect(of(EV_CAST)).toBeGreaterThan(5);
    expect(of(EV_ENTERS)).toBe(of(EV_LAND_PLAY));
  });
  test("a card with a land on its back is no land card there (CR 712.6a), and is played from the hand as one", () => {
    const l = looks(play([...times(12, () => real("Satyr Wayfinder", { manaCost: "{G}" })), ...times(12, basic("Forest")), ...times(16, SPLITS)]));
    expect(l.filter((x) => x.seen.includes(SPLIT) && !x.seen.includes("Forest")).length).toBeGreaterThan(5);
    for (const x of l) expect(x.taken).toEqual(x.seen.includes("Forest") ? ["hand: Forest"] : []);
    const deck = [...times(12, () => real("Sylvan Scrying", { manaCost: "{G}" })), ...times(12, basic("Forest")), ...times(16, SPLITS)];
    expect(see(deck)).toEqual(new Set(["Forest"]));
    expect(play(deck, { trials: 20 }).some((e) => e.kind === "emit" && e.event === EV_ENTERS && e.card === SPLIT)).toBe(true);
  });
});

describe("the order of the library", () => {
  /** After each look that leaves cards on top: how many of them the next draws take in a row. */
  const kept = (deck: DeckCard[], past: (e: Trace) => boolean, trials = 80): { kept: number; all: number } => {
    const ev = play(deck, { trials, turns: 6 }), n = { kept: 0, all: 0 };
    ev.forEach((e, i) => {
      if (e.kind !== "look" || e.event !== 5) return;
      const own = ev.slice(i + 1).filter((x) => x.trial === e.trial), end = own.findIndex((x) => x.kind === "look"), next = own.findIndex((x, k) => k > end && x.kind === "look"), till = next < 0 ? own : own.slice(0, next), left = e.card.split(" | ");
      left.splice(left.indexOf(own[end]!.card.replace("hand: ", "")), 1);
      const from = till.findIndex((x, k) => k > end && past(x)), draws = (xs: Trace[]): string[] => xs.filter((x) => x.kind === "emit" && x.event === EV_DRAW).map((x) => x.card);
      if (from < 0) return;
      for (const c of draws(till.slice(0, from))) left.splice(left.indexOf(c), 1);
      const then = draws(till.slice(from))[0];
      if (then === undefined || left.length === 0) return;
      n.all++;
      if (left.includes(then)) n.kept++;
    });
    return n;
  };
  const vision = (): DeckCard => real("Diabolic Vision", { manaCost: "{U}", manaValue: 1 }), other = Array.from({ length: 14 }, (_, i) => blank(20 + i)());
  test.each([["Evolving Wilds", {}], ["Sylvan Scrying", { manaCost: "{U}" }]])("a search shuffles away what a look left on top (CR 701.24a): %s", (n, over) => {
    const k = kept([...times(8, vision), ...times(8, () => real(n, over)), ...times(14, basic("Island")), ...other], (e) => (e.kind === "step" && e.card === "shuffle") || (e.kind === "emit" && e.event === EV_ENTERS && e.card === n));
    expect(k.all).toBeGreaterThan(20);
    expect(k.kept / k.all).toBeLessThan(0.5);
  });
  const fixture = (file: string, n: string): DeckCard => { const d = structuredClone((JSON.parse(readFileSync(new URL(`./__fixtures__/${file}-cards.json`, import.meta.url), "utf8")) as Record<string, DeckCard>)[n]!); d.card = { ...d.card, manaCost: "{1}", manaValue: 1 } as never; return d; };
  /** The random numbers the game stream gave in each game after the first shuffle, and those a shuffle of each library whose order was known takes: one that a card of `arranges` was played in, until it is shuffled. */
  const numbers = (arranges: DeckCard | null): { asked: number[]; due: number[] } => {
    const deck = [...(arranges === null ? [] : times(10, () => structuredClone(arranges))), ...times(10, () => real("Evolving Wilds")), ...times(20, basic("Forest")), ...times(4, blank(12, "Sorcery"))], asked: number[] = [], due: number[] = [];
    const ev = play(deck, { trials: 30, streamsFor: (s, t) => { const g = gameStreams(s, t); asked[t] = 1 - deck.length; due[t] = 0; return { ...g, game: () => { asked[t]!++; return g.game(); } }; } });
    let trial = -1, known = false, fetch = false;
    for (const e of ev) {
      if (e.trial !== trial) { trial = e.trial; known = false; fetch = false; }
      if (e.kind === "look" ? e.event > 1 : e.kind === "to-library" || (e.kind === "back" && e.event === 2 && e.card !== "")) known = true;
      if (e.kind === "emit" && e.event === EV_SACRIFICE && e.card === "Evolving Wilds") fetch = true;
      if (e.kind === "step" && e.card === "shuffle" && known) { due[trial]! += e.lib - 1; known = false; }
      if (e.kind === "step" && e.card === "put" && e.clause?.startsWith("Mystical Tutor") === true) known = true;
      if (fetch && e.kind === "emit" && e.event === EV_ENTERS) { fetch = false; if (known) { due[trial]! += e.lib - 1; known = false; } }
    }
    return { asked, due };
  };
  test.each<[string, () => DeckCard | null, boolean]>([["nothing", () => null, false], ["a look with the rest on the bottom", () => real("Sea Gate Oracle", { manaCost: "{1}" }), true], ["cards of the hand put on top", () => fixture("clause-library-put", "Brainstorm"), true], ["a tutor to the top", () => fixture("clause-library-top", "Mystical Tutor"), true], ["a card of the graveyard put on top", () => { const d = fixture("graveyard-take", "Regrowth"); return JSON.parse(JSON.stringify(d).replaceAll('"op":"return","from":"graveyard","to":"hand"', '"op":"put","from":"graveyard","to":"library","position":"top"')) as DeckCard; }, true]])("a shuffle draws random numbers only for a library whose order is known: %s", (_, card, some) => {
    const { asked, due } = numbers(card());
    expect(asked).toEqual(due);
    expect(due.some((n) => n > 0)).toBe(some);
  });
});

describe("the card taken (`ChoicePolicy.taken`)", () => {
  interface S { name: string; isLand: boolean; manaValue: number; cost: { total: number; pips: number[] } | null }
  const s = (name: string, manaValue: number, isLand = false): S => ({ name, isLand, manaValue, cost: null });
  const LAND = s("land", 0, true), LAND2 = s("land two", 0, true), ENGINE = s("engine", 3), DEAR = s("dear", 4), CHEAP = s("cheap", 1), ROCK = s("rock", 2), HELD = s("held", 1), FAR = s("far", 7), FARTHER = s("farther", 9), WAITS = s("waits", 1), BOSS = s("boss", 6), FRONT: S = { ...s("spell with a land on its back", 3, true), cost: { total: 3, pips: [] } };
  const FX = new Map<S, SlotFx<S>>([[ROCK, { ...PLAIN_FX, accel: { kind: "rock" } as never }], [HELD, { ...PLAIN_FX, held: "answer" }], [WAITS, { ...PLAIN_FX, extra: null }]]);
  const policy = makeChoicePolicy<S>({ game: { hand: [], library: [] }, defs: new Map(), fxOf: (c: S) => FX.get(c) ?? PLAIN_FX, commanders: [BOSS], any: { accel: true, fixer: false, drawOrTutor: true }, runStream: false, rand: () => 0.5, shuffled: (x: S[]) => [...x], tiePick: (x: S[]) => x[0]! } as never);
  const ask = (over: Partial<TakeAsk<S>> = {}): TakeAsk<S> => ({ short: false, landOf: (l) => l[0], soon: (c) => c.manaValue <= 4, payoff: (c) => c === ENGINE, mana: 7, useful: (l) => l, missing: () => [], gives: (c) => c === ENGINE || c === ROCK, ...over });
  test.each<[string, S[], Partial<TakeAsk<S>>, boolean]>([
    ["a card we could cast this turn or next", [FAR, CHEAP], {}, true],
    ["none we could, and no land", [FAR, FARTHER], {}, false],
    ["one whose cost we cannot pay", [WAITS], {}, false],
    ["a land where a drop would be missed", [FAR, LAND], { short: true }, true],
    ["a land that is of no use", [FAR, LAND], { short: true, useful: () => [] }, false],
    ["a land with no drop missed", [LAND], {}, false],
    ["a land that is a spell we could cast", [FRONT], {}, true],
    ["a land of a colour nothing makes", [LAND, LAND2], { missing: (l) => l.filter((x) => x === LAND2) }, true],
  ])("is one of them worth taking (`ChoicePolicy.worth`): %s", (_, from, over, is) => { expect(policy.worth(from, ask(over))).toBe(is); });
  test.each<[string, S[], Partial<TakeAsk<S>>, S]>([
    ["a land where a drop would be missed", [DEAR, ENGINE, LAND], { short: true }, LAND],
    ["the card where no land is of use any more", [DEAR, LAND], { short: true, useful: () => [] }, DEAR],
    ["of the lands the one that is", [DEAR, LAND, LAND2], { short: true, useful: (l) => l.filter((x) => x === LAND2) }, LAND2],
    ["a land that is a spell on its front, before a cheaper one", [CHEAP, FRONT], {}, FRONT],
    ["a land all the same with no card beside it", [LAND], { short: true, useful: () => [] }, LAND],
    ["a land of a colour nothing makes, though no drop is missed", [DEAR, LAND, LAND2], { missing: (l) => l.filter((x) => x === LAND2) }, LAND2],
    ["but not before a card to cast that gives cards", [DEAR, ENGINE, LAND], { missing: (l) => l }, ENGINE],
    ["nor before one that gives mana", [ROCK, LAND], { missing: (l) => l }, ROCK],
    ["and before one that gives cards and cannot be cast", [ENGINE, LAND], { missing: (l) => l, soon: () => false }, LAND],
    ["no land there: the best card all the same", [CHEAP, DEAR], { short: true }, DEAR],
    ["a payoff before a dearer card", [DEAR, ENGINE, LAND, ROCK], {}, ENGINE],
    ["an accelerant while the commander costs more than there is", [DEAR, ROCK], { mana: 5 }, ROCK],
    ["and not once there is enough", [DEAR, ROCK], { mana: 6 }, DEAR],
    ["the dearest that can be cast, not one that cannot", [CHEAP, FAR, DEAR], {}, DEAR],
    ["a card to play before an answer to hold", [HELD, CHEAP], {}, CHEAP],
    ["an answer before what cannot be cast", [FAR, HELD], {}, HELD],
    ["with nothing to cast, what the hand gives up last: the cheapest", [FARTHER, FAR, LAND], {}, FAR],
    ["a land before a card that waits for its cost", [WAITS, LAND], {}, LAND],
    ["and that one when it is all there is", [WAITS], {}, WAITS],
  ])("%s", (_, from, over, want) => { expect(policy.taken(from, ask(over))?.name).toBe(want.name); });
  test("of none, none", () => expect(policy.taken([], ask())).toBeUndefined());
  test.each([["Phyrexian Arena", "{1}{U}{U}"], ["Risen Reef", "{1}{U}{U}"]])("in a game: %s goes on giving cards, and is taken before another card of its cost", (n, manaCost) => {
    const l = looks(play([...times(10, () => real("Sea Gate Oracle")), ...times(18, basic("Island")), ...times(8, () => real(n, { manaCost })), ...times(8, blank(3))])).filter((x) => x.seen.includes(n) && x.seen.includes("Creature 3"));
    expect(l.length).toBeGreaterThan(8);
    expect(new Set(l.map((x) => x.taken.join()))).toEqual(new Set([`hand: ${n}`]));
  });
  describe("in a game: is a land still of use", () => {
    const ORACLE = (): DeckCard => real("Sea Gate Oracle");
    /** What the looks at a `land` beside a `card` took, by whether the lands out are fewer than `n`. */
    const took = (deck: DeckCard[], land: string, card: string, n: number, extra: Partial<LegacyOptions> = {}): { early: string[]; late: string[] } => {
      const ev = play(deck, { turns: 10, trials: 40, ...extra }), out = { early: [] as string[], late: [] as string[] };
      let trial = -1, lands = 0;
      ev.forEach((e, i) => {
        if (e.trial !== trial) { trial = e.trial; lands = 0; }
        if (e.kind === "emit" && e.event === EV_ENTERS && ["Island", "Swamp"].includes(e.card)) lands++;
        if (e.kind !== "look" || !e.card.includes(land) || !e.card.includes(card)) return;
        out[lands < n ? "early" : "late"].push(ev.slice(i + 1).find((x) => x.kind === "look")!.card);
      });
      return out;
    };
    const deck = [...times(12, ORACLE), ...times(18, basic("Island")), ...times(12, blank(4))];
    test("early a missed drop takes it; with mana for all we have, the card is taken", () => {
      const t = took(deck, "Island", "Creature 4", 4);
      expect(t.early).toContain("hand: Island");
      expect(t.late.length).toBeGreaterThan(15);
      expect(new Set(t.late)).toEqual(new Set(["hand: Creature 4"]));
    });
    const islands = times(18, basic("Island"));
    test.each<[string, DeckCard[], string, Partial<LegacyOptions>]>([
      ["the commander", deck, "Creature 4", { trials: 20, alsoPrice: [blank(14, "Legendary Creature — Bear")()] }],
      ["a spell of the hand", [...times(12, ORACLE), ...islands, ...times(6, blank(2)), ...times(8, blank(14))], "Creature 2", { trials: 20 }],
      ["the card beside it", [...times(12, ORACLE), ...islands, ...times(12, blank(2)), ...times(1, blank(14))], "Creature 14", { trials: 50 }],
    ])("while %s costs more than there is, a missed drop takes it still", (_, d, card, extra) => { expect(took(d, "Island", card, 4, extra).late).toContain("hand: Island"); });
    // The commander costs {1}{B}{B}: with three lands and more there is mana for all we have, and no black.
    const boss = (): DeckCard => { const b = blank(3, "Legendary Creature — Bear")(); return { ...b, card: { ...b.card, manaCost: "{1}{B}{B}" } } as DeckCard; };
    const few = [...times(12, ORACLE), ...times(11, basic("Island")), ...times(12, blank(2))];
    test("a colour the commander wants and nothing makes is a use, and the second of it too", () => {
      const ev = play([...few, ...times(7, basic("Swamp"))], { turns: 8, trials: 60, alsoPrice: [boss()] }), seen = [0, 0];
      let trial = -1, lands: string[] = [];
      ev.forEach((e, i) => {
        if (e.trial !== trial) { trial = e.trial; lands = []; }
        if (e.kind === "emit" && e.event === EV_ENTERS && ["Island", "Swamp"].includes(e.card)) lands.push(e.card);
        const black = lands.filter((x) => x === "Swamp").length;
        if (e.kind === "look" && e.card.includes("Swamp") && e.card.includes("Creature 2") && lands.length > 2 && black < 2 && ev.slice(i + 1).find((x) => x.kind === "look")!.card === "hand: Swamp") seen[black]!++;
      });
      expect(Math.min(...seen), seen.join()).toBeGreaterThan(0);
    });
    const ROCK_OF_BLACK = "Talisman of Dominance";
    /** What the looks at a Swamp beside `card` took, before we had black (`first`) and after: a Swamp seen in the hand or in play, or a card of `also`; `spare` with a Swamp and two lands more in the hand, `rock` with a card of `also` and a land more there and no black in play; from turn `least` on. */
    const black = (rest: DeckCard[], card: string, also: string[] = [], trials = 40, least = 1): { first: string[]; later: string[]; spare: string[]; rock: string[] } => {
      const out = { first: [] as string[], later: [] as string[], spare: [] as string[], rock: [] as string[] }, inHand = new Map<string, number>(), count = (t: number, c: string, d: number): void => void inHand.set(`${t} ${c}`, (inHand.get(`${t} ${c}`) ?? 0) + d), has = new Set<number>(), made = new Set<number>(), gives = (c: string): boolean => c === "Swamp" || also.includes(c);
      let now = -1;
      const ev: (Trace | { trial: number; card: string; kind: "seven" })[] = [];
      play([...times(12, () => real("Sea Gate Oracle", { manaCost: "{U}", manaValue: 1 })), ...times(26, basic("Island")), ...times(8, basic("Swamp")), ...rest], { trials, turns: 5, alsoPrice: [boss()], sightTrace: (e) => void (e.how === "seven" && ev.push({ trial: e.trial, card: e.card, kind: "seven" })), clauseTrace: (e) => void ev.push(e) });
      ev.forEach((e) => {
        if (e.kind === "seven" || (e.kind === "emit" && (e.event === EV_DRAW || e.event === EV_ENTERS))) { if (gives(e.card)) { has.add(e.trial); if (e.kind === "emit" && e.event === EV_ENTERS) made.add(e.trial); } count(e.trial, e.card, e.kind === "emit" && e.event === EV_ENTERS ? -1 : 1); return; }
        if (e.kind !== "look") return;
        if (e.event >= 0) { now = e.turn >= least && e.card.includes("Swamp") && e.card.includes(card) ? e.trial : -1; return; }
        if (now === e.trial && inHand.get(`${e.trial} Swamp`)! > 0 && (inHand.get(`${e.trial} Island`) ?? 0) > 1) out.spare.push(e.card);
        if (now === e.trial && !made.has(e.trial) && also.some((c) => inHand.get(`${e.trial} ${c}`)! > 0) && (inHand.get(`${e.trial} Island`) ?? 0) > 0) out.rock.push(e.card);
        if (now === e.trial) out[has.has(e.trial) ? "later" : "first"].push(e.card);
        if (gives(e.card.replace("hand: ", ""))) has.add(e.trial);
        count(e.trial, e.card.replace("hand: ", ""), 1);
      });
      return out;
    };
    test("a colour the commander wants and nothing makes is taken though no drop is missed, until we have it", () => {
      const t = black(times(16, blank(4)), "Creature 4");
      expect(t.first.length, "with no black yet").toBeGreaterThan(1);
      expect(new Set(t.first)).toEqual(new Set(["hand: Swamp"]));
      expect(t.spare.length, "with one in the hand").toBeGreaterThan(0);
      expect(new Set(t.spare)).toEqual(new Set(["hand: Creature 4"]));
    });
    test.each([["a rock that makes it", ROCK_OF_BLACK], ["a land that finds one that does", "Grixis Panorama"]])("%s will do", (_, n) => {
      const t = black([...times(12, blank(4)), ...times(14, () => real(n))], "Creature 4", [n]);
      expect(t.later.length).toBeGreaterThan(2);
      expect(new Set(t.later)).toEqual(new Set(["hand: Creature 4"]));
    });
    test("a rock that makes it will do while it waits in the hand for next turn's mana", () => {
      const t = black([...times(8, blank(4)), ...times(8, () => real(ROCK_OF_BLACK, { manaCost: "{3}", manaValue: 3 }))], "Creature 4", [ROCK_OF_BLACK], 200, 2);
      expect(t.rock.length).toBeGreaterThan(2);
      expect(new Set(t.rock)).toEqual(new Set(["hand: Creature 4"]));
    });
    test.each([["cards", "Phyrexian Arena", { manaCost: "{1}{U}{U}" }], ["mana", "Talisman of Curiosity", {}]])("but a card to cast that gives %s goes first: %s", (_, n, over) => {
      const t = black(times(16, () => real(n, over)), n);
      expect(t.first.length).toBeGreaterThan(1);
      expect(new Set(t.first)).toEqual(new Set([`hand: ${n}`]));
    });
    test("and no use of a land that does not make it", () => {
      const t = took(few, "Island", "Creature 2", 4, { alsoPrice: [boss()] });
      expect(t.late.length).toBeGreaterThan(5);
      expect(new Set(t.late)).toEqual(new Set(["hand: Creature 2"]));
    });
    test("and a card of ours in play that gives a card for each land is a use (Tatyova)", () => {
      const t = took(deck, "Island", "Creature 4", 5, { trials: 20, alsoPrice: [real("Tatyova, Benthic Druid", { manaCost: "{1}{U}", manaValue: 2 })] });
      expect(t.late).toContain("hand: Island");
    });
  });
});
