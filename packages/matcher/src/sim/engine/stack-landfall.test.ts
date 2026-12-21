import { createHash } from "node:crypto";
import { describe, expect, test } from "vitest";
import stackCards from "../../fixtures/stack-cards.json" with { type: "json" };
import type { DeckCard } from "../../types.js";
import { answerNames } from "../held-answers.js";
import { boardCheck, simulateLegacy, type LegacyOptions } from "./legacy.js";
import { EV_PUT, EV_QUEUE, EV_RESOLVE, EV_SBA, FX_CAST_MANA, FX_LANDFALL, OBJ_ABILITY, OBJ_SPELL, OBJ_TRIGGER } from "./stack.js";

/** LANDFALL AND CAST TRIGGERS ARE TRIGGERS ON THE STACK (E5a, commit 4), on stored rows of the corpus (`fixtures/stack-cards.json`, 2026-12-15). Oracle text as stored:
 *  Lotus Cobra "Landfall — Whenever a land you control enters, add one mana of any color."; Birgi, God of Storytelling "Whenever you cast a spell, add {R}. Until end of turn, you don't lose this mana as steps and phases end.";
 *  Polluted Delta "{T}, Pay 1 life, Sacrifice this land: Search your library for an Island or Swamp card, put it onto the battlefield, then shuffle."; Elvish Visionary "When this creature enters, draw a card.".
 *  Neither mana is a mana ability (CR 605.1b covers a trigger from a mana ability's activation or from mana being added), so both use the stack (CR 603.3). A tap bonus is the one that does not (CR 605.3b) and is untouched. */
const fixture = stackCards as unknown as DeckCard[];
const real = (n: string): DeckCard => { const c = fixture.find((x) => x.card.name === n); if (!c) throw new Error(`fixture has no ${n}`); return structuredClone(c); };
const filler = (name: string, typeLine: string, manaValue: number, manaCost: string): DeckCard => ({ card: { name, typeLine, oracleText: "", keywords: [], colors: [], manaValue, manaCost } as never, tags: null });
const deck = (): DeckCard[] => [
  ...Array.from({ length: 8 }, () => real("Forest")), ...Array.from({ length: 8 }, () => real("Mountain")), real("Swamp"), real("Swamp"), real("Polluted Delta"),
  ...["Lotus Cobra", "Birgi, God of Storytelling // Harnfel, Horn of Bounty", "Sol Ring", "Llanowar Elves", "Elvish Visionary"].map(real),
  ...Array.from({ length: 10 }, (_, i) => filler(`Beast ${i}`, "Creature — Beast", 3, "{2}{G}")),
  ...Array.from({ length: 8 }, (_, i) => filler(`Five ${i}`, "Sorcery", 5, "{4}{R}")),
];
interface Ev { ev: number; kind: number; fx: number; name: string }
const trace = (extra: Partial<LegacyOptions> = {}): Ev[] => {
  const d = deck();
  const events: Ev[] = [];
  simulateLegacy(d, { ...answerNames(d), trials: 300, turns: 12, seed: 13, holdUp: 0, castTriggerMana: true, ...extra, stackTrace: (ev: number, kind: number, fx: number, src: unknown) => {
    if (ev === EV_SBA) return;
    const s = src as { name?: string; card?: { name: string } } | null;
    events.push({ ev, kind, fx, name: s?.name ?? s?.card?.name ?? "?" });
  } } as LegacyOptions);
  return events;
};

describe("landfall mana is a trigger that waits for priority (CR 603.2, 603.3, 116.3)", () => {
  const events = trace();
  const queued = events.map((e, i) => (e.ev === EV_QUEUE && e.fx === FX_LANDFALL ? i : -1)).filter((i) => i >= 0);
  test("a land enters, the trigger waits, and it goes on the stack and resolves at the priority after the land play or the activation", () => {
    expect(queued.length, "landfall triggers happened").toBeGreaterThan(50);
    for (const i of queued) {
      // The trigger goes on the stack and resolves at once, after any other waiting landfall of the same land.
      let j = i;
      while (events[j + 1]?.ev === EV_QUEUE && events[j + 1]!.fx === FX_LANDFALL) j++;
      const n = j - i + 1;
      expect(events.slice(j + 1, j + 1 + n).every((e) => e.ev === EV_PUT && e.kind === OBJ_TRIGGER && e.fx === FX_LANDFALL)).toBe(true);
      expect(events.slice(j + 1 + n, j + 1 + 2 * n).every((e) => e.ev === EV_RESOLVE && e.kind === OBJ_TRIGGER && e.fx === FX_LANDFALL)).toBe(true);
    }
  });
  test("a fetched land triggers it too, after the fetchland's own ability has resolved (CR 117.3b)", () => {
    const afterFetch = queued.filter((i) => events[i - 1]!.ev === EV_RESOLVE && events[i - 1]!.kind === OBJ_ABILITY && events[i - 1]!.name === "Polluted Delta");
    expect(afterFetch.length, "Cobra out, Delta cracked").toBeGreaterThan(0);
    // A land play is no stack object, so a played land's trigger follows whatever resolved before: a spell, an ability, or nothing at all.
    const afterPlay = queued.filter((i) => !(events[i - 1]!.ev === EV_RESOLVE && events[i - 1]!.kind === OBJ_ABILITY) && !(events[i - 1]!.ev === EV_QUEUE) && !(events[i - 1]!.ev === EV_RESOLVE && events[i - 1]!.kind === OBJ_SPELL));
    expect(afterPlay.length).toBeGreaterThan(0);
  });
  test("under boardCheck the triggers resolved each turn are the lands the ledger counts after a landfall permanent entered", () => {
    boardCheck.on = true;
    const before = boardCheck.checked;
    try { trace(); } finally { boardCheck.on = false; }
    expect(boardCheck.checked - before).toBeGreaterThan(300 * 12);
  });
});

describe("a cast trigger goes on the stack above its spell and its mana is born as it resolves (CR 601.2i, 603.3)", () => {
  const events = trace();
  test("spell on the stack, the trigger queued, put above it, resolved, then the spell resolves", () => {
    const at = events.map((e, i) => (e.ev === EV_QUEUE && e.fx === FX_CAST_MANA ? i : -1)).filter((i) => i >= 0);
    expect(at.length, "Birgi fired").toBeGreaterThan(50);
    for (const i of at) {
      let j = i;
      while (events[j + 1]?.ev === EV_QUEUE) j++;
      const n = j - i + 1;
      expect([events[i - 1]!.ev, events[i - 1]!.kind]).toEqual([EV_PUT, OBJ_SPELL]);
      expect(events.slice(j + 1, j + 1 + n).every((e) => e.ev === EV_PUT && e.kind === OBJ_TRIGGER && e.fx === FX_CAST_MANA)).toBe(true);
      expect(events.slice(j + 1 + n, j + 1 + 2 * n).every((e) => e.ev === EV_RESOLVE && e.kind === OBJ_TRIGGER && e.fx === FX_CAST_MANA)).toBe(true);
      const spell = events[j + 1 + 2 * n]!;
      expect([spell.ev, spell.kind, spell.name]).toEqual([EV_RESOLVE, OBJ_SPELL, events[i - 1]!.name]);
    }
  });
  test("the trace of firings (castTriggerTrace) is one per trigger resolved", () => {
    let fired = 0;
    const ev = trace({ castTriggerTrace: () => { fired++; } });
    expect(fired).toBe(ev.filter((e) => e.ev === EV_RESOLVE && e.fx === FX_CAST_MANA).length);
    expect(fired).toBeGreaterThan(50);
  });
});

describe("the result is the banked digest", () => {
  test("landfall and cast-trigger mana with a fetchland, held and greedy", () => {
    const d = deck();
    const json = (r: unknown): string => JSON.stringify(r, (_k, v) => (v instanceof Map ? [...v] : v instanceof Set ? [...v] : v));
    const out = json(simulateLegacy(d, { ...answerNames(d), trials: 400, turns: 12, seed: 4, holdUp: 1, castTriggerMana: true, cardsAvailable: "perGame", doNothing: "perGame", heldManaUp: "perGame" } as LegacyOptions));
    const h = createHash("sha256").update(out).digest("hex");
    if (process.env.PRINT_DIGEST) console.log("DIGEST landfall", h);
    // REBANKED at E5b T8-3 (#1993) on the default path (was 0f35f95c71610335925b79044fcbc8ab33d2502ba8ec6ef81299694a447c9821 on main, flag off): the fetchland's sacrifice is a real leave on the clause path. Regenerate with PRINT_DIGEST=1.
    expect(h).toBe("9dcda94d09c1b1279ce34e8a0159b3fe04c0fa9ec501d4fae9e6868fdf8bc958");
  });
});
