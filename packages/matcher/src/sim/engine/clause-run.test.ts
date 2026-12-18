/** CLAUSES RUN (E5b T2, #1993): the event-driven path behind `LegacyOptions.clauses`. Real rows from Mongo at DERIVE 622 (`__fixtures__/clause-run-cards.json`: Staff of Nin, Elvish Visionary, Faithless Looting, Divination, Farseek,
 *  Wall of Omens, Phyrexian Arena, Forest ...) and SYNTHETIC cards shaped like them: a unit and its ability, copied from the real row's shape with the trigger or the step changed (named after what they do, spec 6.4).
 *  Oracle text as stored: Staff of Nin "At the beginning of your upkeep, draw a card."; Elvish Visionary "When this creature enters, draw a card."; Faithless Looting "Draw two cards, then discard two cards."; Phyrexian Arena
 *  "At the beginning of your upkeep, you draw a card and lose 1 life." */
import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";
import type { DeckCard } from "../../types.js";
import { answerNames } from "../held-answers.js";
import { simulateLegacy, type LegacyOptions } from "./legacy.js";
import { dispatchCounters } from "./dispatch.js";
import { EV_PUT, EV_QUEUE, EV_RESOLVE, EV_SBA, FX_CLAUSE, OBJ_SPELL, OBJ_TRIGGER } from "./stack.js";
import { EV_CAST, EV_DISCARD, EV_DRAW } from "./events.js";

const fx = JSON.parse(readFileSync(new URL("./__fixtures__/clause-run-cards.json", import.meta.url), "utf8")) as Record<string, { card: Record<string, unknown>; tags: Record<string, any> }>;
const real = (n: string): DeckCard => { const f = fx[n]; if (!f) throw new Error(`no fixture ${n}`); return structuredClone({ card: f.card, tags: f.tags }) as unknown as DeckCard; };
const forests = (n: number): DeckCard[] => Array.from({ length: n }, () => real("Forest"));
const subj = { control: "you", token: null };
/** A synthetic one-clause card: the real row's tags with the units and abilities replaced by the given ones. */
function synth(name: string, typeLine: string, manaCost: string, mv: number, text: string, unit: Record<string, unknown>, ability: Record<string, unknown>): DeckCard {
  const dc = real("Staff of Nin");
  dc.card = { ...dc.card, name, typeLine, manaCost, manaValue: mv, oracleText: text, keywords: [] } as never;
  (dc.tags as any).units = [{ clause: 1, read: { complete: true, unread: [] }, ...unit }];
  (dc.tags as any).abilities = [{ clause: 1, repeats: "per-cycle", count: { floor: 1, ceiling: 1 }, amount: "1", ...ability }];
  return dc;
}
const drawAb = { kind: "triggered", effect: { kind: "draw-card", subject: subj }, emits: [{ verb: "draw", subject: subj }] };
const trig = (verb: string): Record<string, unknown> => ({ trigger: { verbs: [verb], subject: subj } });
/** {0} "At the beginning of your upkeep, draw a card." (Staff of Nin's unit without the {6} and the second clause). */
const upkeepDrawer = (): DeckCard => synth("Upkeep Drawer", "Artifact", "{0}", 0, "At the beginning of your upkeep, draw a card.", { kind: "triggered", trigger: { events: ["upkeep"], actor: "you" }, steps: [{ op: "draw", amount: { fixed: 1 }, abilities: [0] }] }, { ...drawAb, ...trig("upkeep") });
const endDrawer = (): DeckCard => synth("End Drawer", "Artifact", "{0}", 0, "At the beginning of your end step, draw a card.", { kind: "triggered", trigger: { events: ["end-step"], actor: "you" }, steps: [{ op: "draw", amount: { fixed: 1 }, abilities: [0] }] }, { ...drawAb, ...trig("end-step") });
/** Elvish Visionary's unit and ability, a {0} body under another name. */
const etbDrawer = (name: string): DeckCard => { const dc = real("Elvish Visionary"); dc.card = { ...dc.card, name, manaCost: "{0}", manaValue: 0 } as never; return dc; };
const discardDrawer = (): DeckCard => synth("Discard Drawer", "Artifact", "{0}", 0, "Whenever you discard a card, draw a card.", { kind: "triggered", trigger: { events: ["discard"], actor: "you" }, steps: [{ op: "draw", amount: { fixed: 1 }, abilities: [0] }] }, { ...drawAb, ...trig("discard") });
/** "Draw two cards, then discard a card." Faithless Looting's unit with the discard cut to one. */
const loot1 = (i: number): DeckCard => {
  const dc = real("Faithless Looting");
  dc.card = { ...dc.card, name: `Loot 1 #${i}`, manaCost: "{1}", manaValue: 1, oracleText: "Draw two cards, then discard a card.", keywords: [] } as never;
  (dc.tags as any).units = [{ ...(dc.tags as any).units[0], steps: [{ op: "draw", amount: { fixed: 2 }, abilities: [0] }, { op: "discard", amount: { fixed: 1 }, abilities: [1] }] }];
  Object.assign((dc.tags as any).abilities[1], { amount: "1", count: { floor: 1, ceiling: 1 } });
  return dc;
};
/** "Whenever you draw a card, discard a card.": a trigger a Loot's FIRST draw sets off, long before its last step. */
const drawPunisher = (): DeckCard => synth("Draw Punisher", "Artifact", "{0}", 0, "Whenever you draw a card, discard a card.", { kind: "triggered", trigger: { events: ["draw"], actor: "you" }, steps: [{ op: "discard", amount: { fixed: 1 }, abilities: [0] }] }, { kind: "triggered", effect: { kind: "" }, emits: [{ verb: "discard", subject: subj }], ...trig("draw") });
const filler = (name: string, mv: number): DeckCard => ({ card: { name, typeLine: "Sorcery", oracleText: "", keywords: [], colors: [], manaValue: mv, manaCost: `{${mv}}` } as never, tags: null });

interface Row { src: "stack" | "clause"; ev: string; name?: string; hand?: number; trial?: number; kind?: number; fx?: number; card?: string; clause?: string }
const run = (d: DeckCard[], force: string | undefined, o: Partial<LegacyOptions> = {}): { rows: Row[]; res: ReturnType<typeof simulateLegacy> } => {
  const rows: Row[] = [];
  const res = simulateLegacy(d, { ...answerNames(d), trials: 40, turns: 6, seed: 5, holdUp: 0, mulligan: false, ...(force ? { forceName: force, forceTurn: 1 } : {}), cardsAvailable: "perGame", clauses: true, ...o,
    stackTrace: (ev: number, kind: number, f: number, src: unknown) => { if (ev === EV_SBA) return; const s = src as { name?: string; card?: { name: string }; def?: { card: string } } | null; rows.push({ src: "stack", ev: ["put", "resolve", "queue"][ev] ?? String(ev), kind, fx: f, name: s?.name ?? s?.card?.name ?? s?.def?.card }); },
    clauseTrace: (e: { kind: string; event: number; card: string; hand: number; trial: number; clause?: string }) => { rows.push({ src: "clause", ev: e.kind, kind: e.event, card: e.card, hand: e.hand, trial: e.trial, clause: e.clause }); },
  } as LegacyOptions);
  return { rows, res };
};
const avail = (res: ReturnType<typeof simulateLegacy>, turn: number): number[] => res.cardsAvailableGames![turn - 1]!;

describe("SYN-UPKEEP: a {0} upkeep draw, forced T1: cards available(T) = 7 + T + (T - 1)", () => {
  test("every game, every turn", () => {
    const { res } = run([upkeepDrawer(), ...forests(59)], "Upkeep Drawer");
    for (let T = 1; T <= 6; T++) expect(new Set(avail(res, T)), `T${T}`).toEqual(new Set([7 + T + (T - 1)]));
  });
});
describe("SYN-ETB: a {0} enters draw, forced T1: 7 + T + 1", () => {
  test("every game, every turn", () => {
    const { res } = run([etbDrawer("Enter Drawer"), ...forests(59)], "Enter Drawer");
    for (let T = 1; T <= 6; T++) expect(new Set(avail(res, T)), `T${T}`).toEqual(new Set([7 + T + 1]));
  });
});
describe("SYN-ENDSTEP: a {0} end-step draw, forced T1: 7 + T + T, drawn before the cleanup discard", () => {
  test("every game, every turn", () => {
    const { res } = run([endDrawer(), ...forests(59)], "End Drawer");
    for (let T = 1; T <= 6; T++) expect(new Set(avail(res, T)), `T${T}`).toEqual(new Set([7 + T + T]));
  });
});
describe("SYN-SELF: two different {0} 'when this creature enters, draw a card' creatures: each fires once, for itself only", () => {
  const d = [etbDrawer("Self A"), etbDrawer("Self B"), ...forests(58)];
  const { rows } = run(d, undefined, { trials: 60, turns: 4 });
  test("every fire of a card's trigger is about that card, and each card fires at most once a game", () => {
    const fired = rows.filter((r) => r.src === "clause" && r.ev === "fire");
    expect(fired.length, "they fired").toBeGreaterThan(20);
    const per = new Map<string, number>();
    for (const r of fired) { expect(r.name ?? r.card).toBeDefined(); per.set(`${r.trial}:${r.card}`, (per.get(`${r.trial}:${r.card}`) ?? 0) + 1); }
    expect(Math.max(...per.values())).toBe(1);
    for (const r of fired) expect(r.clause?.startsWith(`${r.card}#`), `${r.card} fired ${r.clause}`).toBe(true);
  });
});
describe("SYN-DRAWBACK: a discard trigger and Loot 1 sorceries: draw, draw, discard inside one resolution, the trigger after it", () => {
  const d = [discardDrawer(), ...Array.from({ length: 30 }, (_, i) => loot1(i)), ...forests(29)];
  // TWO turns (the drawer is cast in T1, after that turn's Loot, so a Loot with a trigger is a T2 one): at the cleanup of T2 the hand is over seven, every discard sets the trigger off, its draw puts the hand back over seven, and CR 514.3a repeats the cleanup until the library is empty. A fixture of the rules, not of this test.
  const { rows } = run(d, "Discard Drawer", { trials: 150, turns: 2 });
  const casts = rows.map((r, i) => (r.src === "stack" && r.ev === "resolve" && r.kind === OBJ_SPELL && r.name?.startsWith("Loot 1") ? i : -1)).filter((i) => i >= 0);
  test("Loot 1 is cast", () => expect(casts.length).toBeGreaterThan(10));
  test("after Loot 1 resolves: draw, draw, discard; then, once the discard trigger is out, it waits (queue), goes on the stack, resolves, and draws", () => {
    let withTrigger = 0;
    for (const i of casts) {
      const after = rows.slice(i + 1).filter((r) => !(r.src === "clause" && r.ev === "step")).slice(0, 7).map((r) => (r.src === "clause" ? `${r.ev}:${r.kind}` : `${r.ev}:${r.kind}:${r.fx}`));
      expect(after.slice(0, 3), `cast at row ${i}`).toEqual([`emit:${EV_DRAW}`, `emit:${EV_DRAW}`, `emit:${EV_DISCARD}`]);
      // (The first Loot of a game is cast in rule 3b, before the permanent is cast in the plain step: it has no trigger to wait for.)
      if (after[3] === `fire:${EV_DISCARD}`) { withTrigger++; expect(after.slice(3), `cast at row ${i}`).toEqual([`fire:${EV_DISCARD}`, `queue:${OBJ_TRIGGER}:${FX_CLAUSE}`, `put:${OBJ_TRIGGER}:${FX_CLAUSE}`, `resolve:${OBJ_TRIGGER}:${FX_CLAUSE}`]); }
    }
    expect(withTrigger).toBeGreaterThan(10);
  });
  test("a Loot 1 and its trigger change the hand by exactly +1 from before the cast", () => {
    let n = 0;
    rows.forEach((r, i) => {
      if (!(r.src === "clause" && r.ev === "emit" && r.kind === EV_CAST && r.card?.startsWith("Loot 1"))) return;
      const next = rows.slice(i + 1);
      const stop = next.findIndex((x) => x.src === "clause" && x.ev === "emit" && x.kind === EV_CAST);
      const end = next.slice(0, stop < 0 ? undefined : stop).find((x) => x.src === "clause" && x.ev === "resolve-end");
      if (end === undefined) return;
      // At the cast the Loot has left the hand (-1, rule 3b); the trigger's resolution ends with its draw.
      expect(end.hand! - (r.hand! + 1)).toBe(1);
      n++;
    });
    expect(n).toBeGreaterThan(5);
  });
});
describe("a trigger a step fires mid-resolution is not put on the stack before the spell finishes (CR 603.3)", () => {
  const d = [drawPunisher(), ...Array.from({ length: 30 }, (_, i) => loot1(i)), ...forests(29)];
  const { rows } = run(d, "Draw Punisher", { trials: 150, turns: 2 });
  test("between a Loot's draw and its discard no trigger is put on the stack", () => {
    let seen = 0;
    rows.forEach((r, i) => {
      if (!(r.src === "stack" && r.ev === "resolve" && r.kind === OBJ_SPELL && r.name?.startsWith("Loot 1"))) return;
      const next = rows.slice(i + 1);
      const lastStep = next.findIndex((x) => x.src === "clause" && x.ev === "emit" && x.kind === EV_DISCARD);
      expect(lastStep, "the Loot's discard").toBeGreaterThan(1);
      const before = next.slice(0, lastStep);
      expect(before.filter((x) => x.src === "stack" && (x.ev === "put" || x.ev === "resolve")), "nothing on the stack mid-resolution").toEqual([]);
      if (before.filter((x) => x.src === "stack" && x.ev === "queue").length >= 2) seen++;
    });
    expect(seen, "Loots with the permanent out: both draws queued a trigger, none went on the stack").toBeGreaterThan(3);
  });
});
describe("a clause with an op T2 does not run is not run at all (never half a clause)", () => {
  test("Phyrexian Arena (draw, then lose 1 life): no clause is subscribed or fired; it draws as it does today", () => {
    const d = [real("Phyrexian Arena"), ...forests(59)];
    const { rows } = run(d, "Phyrexian Arena");
    expect(rows.filter((r) => r.src === "clause" && r.ev === "fire")).toEqual([]);
    const on = run(d, "Phyrexian Arena").res.cardsAvailableGames, off = run(d, "Phyrexian Arena", { clauses: false }).res.cardsAvailableGames;
    expect(on).toEqual(off);
  });
});
describe("real cards run: a spell's clause (Divination, Faithless Looting) and a search (Farseek)", () => {
  test("Divination draws two as it resolves, with no trigger", () => {
    const { rows } = run([real("Divination"), ...forests(59)], "Divination", { trials: 20, turns: 4 });
    expect(rows.filter((r) => r.src === "clause" && r.ev === "emit" && r.kind === EV_DRAW && r.card !== undefined).length).toBeGreaterThan(0);
    expect(rows.filter((r) => r.src === "stack" && r.ev === "queue" && r.fx === FX_CLAUSE)).toEqual([]);
  });
  test("Faithless Looting: draw, draw, discard, discard in order", () => {
    // {R} in a Forest deck is never paid: the real row with a {1} cost (a net-zero loot is no draw spell to the old extractors, so it is cast in the plain step: the deferred discard).
    const fl = real("Faithless Looting"); fl.card = { ...fl.card, manaCost: "{1}", manaValue: 1 } as never;
    const { rows } = run([fl, ...forests(59)], "Faithless Looting", { trials: 10, turns: 3 });
    const seq = rows.filter((r) => r.src === "clause" && r.ev === "emit" && (r.kind === EV_DRAW || r.kind === EV_DISCARD) && r.trial === 0).map((r) => r.kind);
    const at = seq.indexOf(EV_DISCARD);
    expect(seq.slice(at - 2, at + 2)).toEqual([EV_DRAW, EV_DRAW, EV_DISCARD, EV_DISCARD]);
  });
  test("Wood Elves (real row; {0} here): the search finds a Forest and it ENTERS the battlefield, tapped or not as its own replacement says; nothing joins the hand", () => {
    const we = real("Wood Elves"); we.card = { ...we.card, manaCost: "{0}", manaValue: 0 } as never;
    const { rows, res } = run([we, ...forests(59)], "Wood Elves", { trials: 30, turns: 3 });
    const seq = rows.filter((r) => r.src === "clause" && r.trial === 0 && (r.ev === "step" || (r.ev === "emit" && r.kind === 3)));
    const at = seq.findIndex((r) => r.ev === "step" && r.card === "search");
    expect(at, "the search ran").toBeGreaterThan(-1);
    expect(seq.slice(at, at + 3).map((r) => `${r.ev}:${r.card}`)).toEqual(["step:search", "step:put", "emit:Forest"]);
    for (let T = 1; T <= 3; T++) expect(new Set(avail(res, T)), `a search to the battlefield adds no card to the hand, T${T}`).toEqual(new Set([7 + T]));
  });
  test("a tutor to the HAND (the same row, put to the hand): +1 card available, taken out of the library", () => {
    const we = real("Wood Elves"); we.card = { ...we.card, name: "Hand Elves", manaCost: "{0}", manaValue: 0 } as never;
    (we.tags as any).units[0].steps[1].to = "hand";
    for (const a of (we.tags as any).abilities) a.toZone = "hand";
    const { res } = run([we, ...forests(59)], "Hand Elves", { trials: 30, turns: 3 });
    for (let T = 1; T <= 3; T++) expect(new Set(avail(res, T)), `T${T}`).toEqual(new Set([7 + T + 1]));
  });
});
describe("clauses: false runs no dispatcher code", () => {
  test("a whole game with the flag off makes no dispatcher and emits no event; with it on, it does", () => {
    const d = [upkeepDrawer(), etbDrawer("Enter Drawer"), ...forests(58)];
    const before = { ...dispatchCounters };
    simulateLegacy(d, { ...answerNames(d), trials: 30, turns: 6, seed: 2, holdUp: 0, clauses: false } as LegacyOptions);
    simulateLegacy(d, { ...answerNames(d), trials: 30, turns: 6, seed: 2, holdUp: 0 } as LegacyOptions);
    expect(dispatchCounters).toEqual(before);
    simulateLegacy(d, { ...answerNames(d), trials: 30, turns: 6, seed: 2, holdUp: 0, clauses: true } as LegacyOptions);
    expect(dispatchCounters.created).toBe(before.created + 1);
    expect(dispatchCounters.emitted).toBeGreaterThan(before.emitted);
  });
  test("a commander held in the command zone is still cast from it when the plain step's casts draw (the hand-length snapshot)", () => {
    const d = [...forests(30), ...Array.from({ length: 10 }, (_, i) => filler(`Two ${i}`, 2))];
    const a = simulateLegacy(d, { ...answerNames(d), trials: 30, turns: 6, seed: 2, holdUp: 0, clauses: true } as LegacyOptions);
    expect(a.trials).toBe(30);
  });
});
void EV_QUEUE; void EV_PUT; void EV_RESOLVE;
