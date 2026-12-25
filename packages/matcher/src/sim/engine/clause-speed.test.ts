/** THE SPEED UNIT OF THE CLAUSE PATH (E5b T7, #1993): what was changed to make the clause engine cost no more than the flag-off game changes no result. The results themselves are held elsewhere (the port digests flag off, the move table flag on);
 *  this file holds the two pieces that are new logic: the plan kept per card object (`legacy.ts` `planKept`) and the dispatcher's reset.
 *  Real rows from `__fixtures__/clause-run-cards.json` (Staff of Nin, Forest) and the synthetic one-clause cards `clause-run.test.ts` uses: "At the beginning of your upkeep, draw a card." and "At the beginning of your end step, draw a card." */
import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";
import type { DeckCard } from "../../types.js";
import { answerNames } from "../held-answers.js";
import { simulateLegacy, type LegacyOptions } from "./legacy.js";
import { createDispatcher } from "./dispatch.js";
import { hearing } from "./more-triggers.js";
import type { ClauseDef } from "./clauses.js";
import { EV_DIES, EV_DRAW, EV_UPKEEP } from "./events.js";

const fx = JSON.parse(readFileSync(new URL("./__fixtures__/clause-run-cards.json", import.meta.url), "utf8")) as Record<string, { card: Record<string, unknown>; tags: Record<string, any> }>;
const real = (n: string): DeckCard => { const f = fx[n]; if (!f) throw new Error(`no fixture ${n}`); return structuredClone({ card: f.card, tags: f.tags }) as unknown as DeckCard; };
const forests = (n: number): DeckCard[] => Array.from({ length: n }, () => real("Forest"));
const subj = { control: "you", token: null };
/** A synthetic {0} artifact with one triggered draw clause on `event` (Staff of Nin's row with the units and abilities replaced; the ability is no `draw-card` effect, so only the clause can draw). */
function drawer(name: string, event: "upkeep" | "end-step", text: string): DeckCard {
  const dc = real("Staff of Nin");
  dc.card = { ...dc.card, name, typeLine: "Artifact", manaCost: "{0}", manaValue: 0, oracleText: text, keywords: [] } as never;
  (dc.tags as any).units = [{ clause: 1, read: { complete: true, unread: [] }, kind: "triggered", trigger: { events: [event], actor: "you" }, steps: [{ op: "draw", amount: { fixed: 1 }, abilities: [0] }] }];
  (dc.tags as any).abilities = [{ clause: 1, repeats: "per-cycle", count: { floor: 1, ceiling: 1 }, amount: "1", kind: "triggered", effect: { kind: "" }, emits: [{ verb: "draw", subject: subj }], trigger: { verbs: [event], subject: subj } }];
  return dc;
}
const upkeepDrawer = (): DeckCard => drawer("Drawer", "upkeep", "At the beginning of your upkeep, draw a card.");
const endDrawer = (): DeckCard => drawer("Drawer", "end-step", "At the beginning of your end step, draw a card.");

const run = (d: DeckCard[]): { fires: string[]; avail: number[][] } => {
  const fires: string[] = [];
  const res = simulateLegacy(d, { ...answerNames(d), trials: 20, turns: 5, seed: 5, holdUp: 0, mulligan: false, forceName: "Drawer", forceTurn: 1, cardsAvailable: "perGame",
    clauseTrace: (e: { kind: string; event: number }) => { if (e.kind === "fire") fires.push(String(e.event)); },
  } as LegacyOptions);
  return { fires, avail: res.cardsAvailableGames! };
};

describe("the plan of a card is kept per card object (`planKept`)", () => {
  test("a second run on the same deck objects plays the game a run on fresh copies plays", () => {
    const d = [upkeepDrawer(), ...forests(59)];
    const first = run(d);
    const again = run(d);
    const fresh = run(structuredClone(d));
    expect(first.fires.length).toBe(20 * 4);
    expect(again).toEqual(first);
    expect(fresh).toEqual(first);
  });
  test("a card whose tags were replaced between two runs is planned anew: the second run plays the new clause, not the kept plan", () => {
    const d = [upkeepDrawer(), ...forests(59)];
    const before = run(d);
    expect(new Set(before.fires)).toEqual(new Set([String(EV_UPKEEP)]));
    // The same card OBJECT, with another card's tags and text: an end-step draw in place of the upkeep draw.
    const other = endDrawer();
    d[0]!.tags = other.tags;
    d[0]!.card = other.card;
    const after = run(d);
    const want = run([endDrawer(), ...forests(59)]);
    expect(new Set(after.fires)).not.toEqual(new Set(before.fires));
    expect(after).toEqual(want);
    // The end-step draw lands a turn's worth earlier than the upkeep draw: 7 + T + T against 7 + T + (T - 1).
    expect(new Set(after.avail[2])).toEqual(new Set([7 + 3 + 3]));
    expect(new Set(before.avail[2])).toEqual(new Set([7 + 3 + 2]));
  });
});

describe("one card object at two slots of a deck is planned once per slot (`planKept`)", () => {
  // A search's pool is per slot: every card of the deck its filter admits except the searching card itself. Two slots sharing one plan would share one pool, keyed on the plan's step object.
  // Vampiric Tutor, "Search your library for a card, then shuffle and put that card on top. You lose 2 life." (row of `__fixtures__/clause-library-top-cards.json`): its filter admits the other copy, so the pools differ by slot.
  const top = JSON.parse(readFileSync(new URL("./__fixtures__/clause-library-top-cards.json", import.meta.url), "utf8")) as Record<string, unknown>;
  const tutor = (): DeckCard => { const dc = structuredClone(top["Vampiric Tutor"]) as unknown as DeckCard; dc.card = { ...dc.card, manaCost: "{0}", manaValue: 0 } as never; return dc; };
  const play = (d: DeckCard[]): { trace: string[]; avail: number[][] } => {
    const trace: string[] = [];
    const res = simulateLegacy(d, { ...answerNames(d), trials: 60, turns: 3, seed: 7, holdUp: 0, mulligan: false, cardsAvailable: "perGame",
      clauseTrace: (e: { kind: string; event: number; card: string; trial: number; turn: number }) => { trace.push(`${e.trial}:${e.turn}:${e.kind}:${e.event}:${e.card}`); },
    } as LegacyOptions);
    return { trace, avail: res.cardsAvailableGames! };
  };
  test("the same object twice plays the game two separate copies play", () => {
    const one = tutor();
    const shared = play([one, one, ...forests(58)]);
    const apart = play([tutor(), tutor(), ...forests(58)]);
    expect(apart.trace.filter((x) => x.endsWith(":step:0:lose-life")).length, "the tutor resolves in the games").toBeGreaterThan(20);
    expect(shared).toEqual(apart);
  });
});

describe("the dispatcher's reset (a new game): nothing is subscribed, whichever lists were in use", () => {
  const creature = { card: { name: "V", typeLine: "Creature", oracleText: "", keywords: [], colors: [], manaValue: 0, manaCost: "" }, tags: null } as unknown as DeckCard;
  const def = (listen: string[]): ClauseDef => ({ id: "x#1", card: "x", clause: 1, kind: "triggered", listen, self: false, actor: "you", steps: [{ op: "draw", amount: { fixed: 1 } }], may: false });
  test("after reset no subscription of the game before fires, and a new one does", () => {
    const fired: string[] = [];
    const disp = createDispatcher<string>({ heard: (d) => hearing([d], ["A", "B", "C", "V"].map((c) => [c, creature] as const)).get(d), fire: (s, k) => fired.push(`${s.card}:${k}`) });
    disp.subscribe(def(["dies"]), "A");
    disp.subscribe(def(["draw", "upkeep"]), "B");
    disp.emit(EV_DIES, "V"); disp.emit(EV_DRAW, "V"); disp.emit(EV_UPKEEP, null);
    expect(fired).toEqual([`A:${EV_DIES}`, `B:${EV_DRAW}`, `B:${EV_UPKEEP}`]);
    fired.length = 0;
    disp.reset();
    disp.emit(EV_DIES, "V"); disp.emit(EV_DRAW, "V"); disp.emit(EV_UPKEEP, null);
    expect(fired).toEqual([]);
    // A reset of an empty table is a reset too, and the table still takes subscriptions.
    disp.reset();
    disp.subscribe(def(["draw"]), "C");
    disp.emit(EV_DRAW, "V");
    expect(fired).toEqual([`C:${EV_DRAW}`]);
  });
});
