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
import { EV_CAST, EV_DISCARD, EV_DRAW, EV_END_STEP, EV_SHUFFLE, EV_UPKEEP } from "./events.js";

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
/** The ability the unit's step points at. It is NOT a `draw-card` effect (the real row's is): today's `drawOf` reads only a `draw-card` ability, so with it stripped nothing but the clause can draw, and a pass through `drawOf` cannot make these fixtures green. */
const drawAb = { kind: "triggered", effect: { kind: "" }, emits: [{ verb: "draw", subject: subj }] };
const trig = (verb: string): Record<string, unknown> => ({ trigger: { verbs: [verb], subject: subj } });
/** {0} "At the beginning of your upkeep, draw a card." (Staff of Nin's unit without the {6} and the second clause). */
const upkeepDrawer = (name = "Upkeep Drawer"): DeckCard => synth(name, "Artifact", "{0}", 0, "At the beginning of your upkeep, draw a card.", { kind: "triggered", trigger: { events: ["upkeep"], actor: "you" }, steps: [{ op: "draw", amount: { fixed: 1 }, abilities: [0] }] }, { ...drawAb, ...trig("upkeep") });
const endDrawer = (): DeckCard => synth("End Drawer", "Artifact", "{0}", 0, "At the beginning of your end step, draw a card.", { kind: "triggered", trigger: { events: ["end-step"], actor: "you" }, steps: [{ op: "draw", amount: { fixed: 1 }, abilities: [0] }] }, { ...drawAb, ...trig("end-step") });
/** Elvish Visionary's unit and ability, a {0} body under another name. */
const etbDrawer = (name: string): DeckCard => { const dc = real("Elvish Visionary"); dc.card = { ...dc.card, name, manaCost: "{0}", manaValue: 0 } as never; for (const a of (dc.tags as any).abilities) if (a.effect?.kind === "draw-card") a.effect.kind = ""; return dc; };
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
  const res = simulateLegacy(d, { ...answerNames(d), trials: 40, turns: 6, seed: 5, holdUp: 0, mulligan: false, ...(force ? { forceName: force, forceTurn: 1 } : {}), cardsAvailable: "perGame", ...o,
    stackTrace: (ev: number, kind: number, f: number, src: unknown) => { if (ev === EV_SBA) return; const s = src as { name?: string; card?: { name: string }; def?: { card: string } } | null; rows.push({ src: "stack", ev: ["put", "resolve", "queue"][ev] ?? String(ev), kind, fx: f, name: s?.name ?? s?.card?.name ?? s?.def?.card }); },
    clauseTrace: (e: { kind: string; event: number; card: string; hand: number; trial: number; clause?: string }) => { rows.push({ src: "clause", ev: e.kind, kind: e.event, card: e.card, hand: e.hand, trial: e.trial, clause: e.clause }); },
  } as LegacyOptions);
  return { rows, res };
};
const fires = (rows: Row[], clause: string): Row[] => rows.filter((r) => r.src === "clause" && r.ev === "fire" && r.clause === clause);
const avail = (res: ReturnType<typeof simulateLegacy>, turn: number): number[] => res.cardsAvailableGames![turn - 1]!;

describe("SYN-UPKEEP: a {0} upkeep draw, forced T1: cards available(T) = 7 + T + (T - 1)", () => {
  test("every game, every turn", () => {
    const { res, rows } = run([upkeepDrawer(), ...forests(59)], "Upkeep Drawer");
    // One fire per upkeep from T2: the clause drew, not today's extractor (its `draw-card` ability is stripped).
    expect(fires(rows, "Upkeep Drawer#1").length).toBe(40 * 5);
    for (let T = 1; T <= 6; T++) expect(new Set(avail(res, T)), `T${T}`).toEqual(new Set([7 + T + (T - 1)]));
  });
  // CR 503.1a (grepped in rules/MagicCompRules.txt: "Any abilities that triggered ... at the beginning of the upkeep are put onto the stack before the active player gets priority"): the upkeep trigger is queued, goes on the stack and resolves before anything else is drawn; the draw happens in the trigger's resolution, never before it is on the stack. Ported from the deleted stack-triggers.test.ts (E5b T8-3).
  test("the trigger is queued, put on the stack and resolved before the upkeep's draw: no card is drawn between the queue and the put", () => {
    const { rows } = run([upkeepDrawer(), ...forests(59)], "Upkeep Drawer", { trials: 20, turns: 4 });
    const draws = (a: number, b: number): number => rows.slice(a + 1, b).filter((r) => r.src === "clause" && r.ev === "emit" && r.kind === EV_DRAW).length;
    let seen = 0;
    rows.forEach((r, i) => {
      if (!(r.src === "stack" && r.ev === "queue" && r.kind === OBJ_TRIGGER && r.fx === FX_CLAUSE)) return;
      const put = rows.findIndex((x, j) => j > i && x.src === "stack"), res = rows.findIndex((x, j) => j > put && x.src === "stack");
      expect([rows[put]!.ev, rows[put]!.kind, rows[put]!.fx], "the next stack event is the trigger going on the stack").toEqual(["put", OBJ_TRIGGER, FX_CLAUSE]);
      expect([rows[res]!.ev, rows[res]!.kind, rows[res]!.fx], "then it resolves").toEqual(["resolve", OBJ_TRIGGER, FX_CLAUSE]);
      expect(draws(i, put), "nothing is drawn before the trigger is on the stack").toBe(0);
      // the resolve row is logged as the resolution begins: the trigger's draw follows it, and the draw step's own draw after that (more cards by the next stack event)
      const after = rows.findIndex((x, j) => j > res && x.src === "stack");
      expect(draws(put, res), "nothing is drawn between the put and the resolution").toBe(0);
      expect(draws(res, after < 0 ? rows.length : after), "the trigger's draw follows its resolution").toBeGreaterThanOrEqual(1);
      seen++;
    });
    expect(seen, "upkeep triggers happened").toBeGreaterThan(30);
  });
});
describe("SYN-SIMULTANEOUS: triggers that fire together are all queued, then put on the stack last-first, and resolve first-queued first (CR 603.3b)", () => {
  // CR 603.3b (checked against rules/MagicCompRules.txt: "If multiple abilities have triggered since the last time a player received priority, the abilities are placed on the stack ..."): one player controls all of them, so the APNAP order is theirs to choose; the engine's rule is queue order. Ported from stack-triggers.test.ts (E5b T8-3, #1993), which pinned it on the flag-off draw engines.
  const names = ["Upkeep Drawer A", "Upkeep Drawer B", "Upkeep Drawer C", "Upkeep Drawer D"];
  const { rows } = run([...names.map((n) => upkeepDrawer(n)), ...forests(56)], undefined, { trials: 300, turns: 6 });
  const st = rows.filter((r) => r.src === "stack");
  const groups: Row[][] = [];
  st.forEach((e, i) => { if (e.ev === "queue" && (i === 0 || st[i - 1]!.ev !== "queue")) { const g: Row[] = []; for (let j = i; st[j]?.ev === "queue"; j++) g.push(st[j]!); groups.push(g); } });
  test("all are queued before any goes on the stack, put on last-first, and resolve first-queued first", () => {
    const several = groups.filter((g) => g.length >= 2 && g.every((e) => e.kind === OBJ_TRIGGER && e.fx === FX_CLAUSE));
    expect(several.length, "an upkeep with two drawers triggering").toBeGreaterThan(5);
    for (const g of several) {
      const start = st.indexOf(g[0]!);
      const puts = st.slice(start + g.length, start + 2 * g.length);
      expect(puts.map((e) => e.ev), "put after all are queued").toEqual(g.map(() => "put"));
      expect(puts.map((e) => e.name)).toEqual(g.map((e) => e.name).reverse());
      const resolves = st.slice(start + 2 * g.length, start + 3 * g.length);
      expect(resolves.map((e) => [e.ev, e.name])).toEqual(g.map((e) => ["resolve", e.name]));
    }
  });
});
describe("SYN-ETB: a {0} enters draw, forced T1: 7 + T + 1", () => {
  test("every game, every turn", () => {
    const { res, rows } = run([etbDrawer("Enter Drawer"), ...forests(59)], "Enter Drawer");
    expect(fires(rows, "Enter Drawer#1").length).toBe(40);
    for (let T = 1; T <= 6; T++) expect(new Set(avail(res, T)), `T${T}`).toEqual(new Set([7 + T + 1]));
  });
  // CR 603.6a (grepped: "Enters-the-battlefield abilities trigger when a permanent enters the battlefield") with CR 603.3 (a trigger waits for priority): the permanent resolves first, then its draw triggers and waits, then goes on the stack and resolves, with nothing between. A draw inside the spell's own resolution would fail this. Ported from the deleted stack-triggers.test.ts (E5b T8-3).
  test("the permanent resolves, then its draw triggers (queue), goes on the stack (put) and resolves, with no stack event between and no draw before the trigger resolves", () => {
    const { rows } = run([etbDrawer("Enter Drawer"), ...forests(59)], "Enter Drawer", { trials: 40, turns: 3 });
    const st = rows.map((r, i) => ({ r, i })).filter((x) => x.r.src === "stack");
    let seen = 0;
    st.forEach((x, k) => {
      if (!(x.r.ev === "queue" && x.r.kind === OBJ_TRIGGER && x.r.fx === FX_CLAUSE)) return;
      seen++;
      const prev = st[k - 1]!.r, put = st[k + 1]!.r, res = st[k + 2]!.r;
      expect([prev.ev, prev.kind, prev.name], "the spell resolved just before").toEqual(["resolve", OBJ_SPELL, "Enter Drawer"]);
      expect([put.ev, put.kind, put.fx]).toEqual(["put", OBJ_TRIGGER, FX_CLAUSE]);
      expect([res.ev, res.kind, res.fx]).toEqual(["resolve", OBJ_TRIGGER, FX_CLAUSE]);
      const drawn = (a: number, b: number): number => rows.slice(a + 1, b).filter((q) => q.src === "clause" && q.ev === "emit" && q.kind === EV_DRAW).length;
      expect(drawn(st[k - 1]!.i, x.i), "no draw in the spell's own resolution").toBe(0);
      expect(drawn(x.i, st[k + 1]!.i), "no draw while the trigger waits").toBe(0);
    });
    expect(seen).toBe(40);
  });
});
describe("SYN-ENDSTEP: a {0} end-step draw, forced T1: 7 + T + T, drawn before the cleanup discard", () => {
  test("every game, every turn", () => {
    const { res, rows } = run([endDrawer(), ...forests(59)], "End Drawer");
    expect(fires(rows, "End Drawer#1").length).toBe(40 * 6);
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
      const after = rows.slice(i + 1).filter((r) => !(r.src === "clause" && (r.ev === "step" || r.ev === "discard"))).slice(0, 7).map((r) => (r.src === "clause" ? `${r.ev}:${r.kind}` : `${r.ev}:${r.kind}:${r.fx}`));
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
describe("CR 514.3a: a trigger a cleanup discard sets off gets priority, and the cleanup repeats", () => {
  test("after the end step: discard, the trigger resolves and draws, and a second discard follows", () => {
    const d = [discardDrawer(), ...Array.from({ length: 30 }, (_, i) => loot1(i)), ...forests(29)];
    const { rows } = run(d, "Discard Drawer", { trials: 150, turns: 2 });
    let repeated = 0;
    const byTrial = new Map<number, Row[]>();
    for (const r of rows) if (r.src === "clause") (byTrial.get(r.trial!) ?? byTrial.set(r.trial!, []).get(r.trial!)!).push(r);
    for (const rs of byTrial.values()) {
      rs.forEach((r0, e) => {
        if (!(r0.ev === "emit" && r0.kind === EV_END_STEP)) return;
        const rest = rs.slice(e + 1).filter((r) => r.ev !== "step").map((r) => `${r.ev}:${r.kind}`);
        const up = rest.indexOf(`emit:${EV_UPKEEP}`);
        const seq = up < 0 ? rest : rest.slice(0, up); // the cleanup of this turn only
        const i = seq.indexOf(`emit:${EV_DISCARD}`);
        const j = i < 0 ? -1 : seq.indexOf("resolve-end:0", i), k = j < 0 ? -1 : seq.indexOf(`emit:${EV_DISCARD}`, j);
        if (i >= 0 && j > i && k > j) repeated++;
      });
    }
    expect(repeated, "games whose cleanup discarded, resolved the trigger and discarded again").toBeGreaterThan(0);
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
  test("Phyrexian Arena (draw, then lose 1 life): no clause is subscribed or fired, and it draws nothing: cards available are 7 + T", () => {
    const d = [real("Phyrexian Arena"), ...forests(59)];
    const { rows } = run(d, "Phyrexian Arena");
    expect(rows.filter((r) => r.src === "clause" && r.ev === "fire")).toEqual([]);
    // was `on == off` (the flag-off extractor drew its upkeep card); the clause engine, which runs none of a card with a clause it cannot run, draws none: the plain 7 + T of a deck that moves no card
    const { res } = run(d, "Phyrexian Arena");
    for (let T = 1; T <= 6; T++) expect(new Set(avail(res, T)), `T${T}`).toEqual(new Set([7 + T]));
  });
});
describe("real cards run: a spell's clause (Divination, Faithless Looting) and a search (Farseek)", () => {
  test("Divination draws exactly two as it resolves, with no trigger", () => {
    // {2}{U} in a Forest deck is never paid: the real row with a {1} cost.
    const dv = real("Divination"); dv.card = { ...dv.card, manaCost: "{1}", manaValue: 1 } as never;
    const { rows } = run([dv, ...forests(59)], "Divination", { trials: 20, turns: 4 });
    let n = 0;
    rows.forEach((r, i) => {
      if (!(r.src === "stack" && r.ev === "resolve" && r.kind === OBJ_SPELL && r.name === "Divination")) return;
      const next = rows.slice(i + 1), stop = next.findIndex((x) => x.src === "stack" || (x.ev === "emit" && x.kind === EV_END_STEP));
      const mine = next.slice(0, stop < 0 ? undefined : stop);
      expect(mine.filter((x) => x.ev === "emit" && x.kind === EV_DRAW).length).toBe(2);
      n++;
    });
    expect(n, "Divination was cast").toBeGreaterThan(10);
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
    // CR 701.24: the search ends with a shuffle, which emits its own event.
    const after = rows.filter((r) => r.src === "clause" && r.trial === 0).map((r) => `${r.ev}:${r.kind}:${r.card}`);
    const sAt = after.indexOf("step:0:put");
    expect(after.slice(sAt).findIndex((x, i) => i > 0 && x.startsWith("step:0:shuffle")), "a shuffle step after the put").toBeGreaterThan(-1);
    expect(after.slice(sAt).includes(`emit:${EV_SHUFFLE}:`), "EV_SHUFFLE was emitted").toBe(true);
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
describe("the clause engine is the default", () => {
  test("a whole game makes a dispatcher and emits events (E5b T7, #1993)", () => {
    const d = [upkeepDrawer(), etbDrawer("Enter Drawer"), ...forests(58)];
    const before = { ...dispatchCounters };
    simulateLegacy(d, { ...answerNames(d), trials: 30, turns: 6, seed: 2, holdUp: 0 } as LegacyOptions);
    expect(dispatchCounters.created).toBe(before.created + 1);
    expect(dispatchCounters.emitted).toBeGreaterThan(before.emitted);
  });
});
const commander = (name: string, typeLine = "Legendary Creature — Beast"): DeckCard => ({ card: { name, typeLine, oracleText: "", keywords: [], colors: ["G"], manaValue: 2, manaCost: "{1}{G}" } as never, tags: null });
describe("the plain step's commander test reads the hand length as the step opened (handN)", () => {
  // Net-zero loots (the real Faithless Looting row at {0}) are cast FIRST in the plain step (a spell that costs nothing is cast whatever else happens): each draws two, and the hand grows while the step still holds the commander's index (handN + k).
  const loots = (n: number): DeckCard[] => Array.from({ length: n }, (_, i) => { const fl = real("Faithless Looting"); fl.card = { ...fl.card, name: `Net Zero Loot ${i}`, manaCost: "{0}", manaValue: 0 } as never; return fl; });
  const d = [...loots(12), ...forests(48)];
  const seen = new Map<number, Map<number, number>>(); // trial -> turn -> loots cast
  const names = new Set<string>();
  const beast = new Map<number, number>(); // trial -> times the commander was cast
  const o = { ...answerNames(d), trials: 60, turns: 6, seed: 4, holdUp: 0, mulligan: false, cardsAvailable: "perGame", alsoPrice: [commander("Big Beast")],
    observe: (v: { commandersCast: string[] }) => { void v; },
    clauseTrace: (e: { kind: string; event: number; card: string; trial: number; turn: number }) => { if (e.kind === "emit" && e.event === EV_CAST) { names.add(e.card); if (e.card === "Big Beast") beast.set(e.trial, (beast.get(e.trial) ?? 0) + 1); if (e.card.startsWith("Net Zero")) { const m = seen.get(e.trial) ?? seen.set(e.trial, new Map()).get(e.trial)!; m.set(e.turn, (m.get(e.turn) ?? 0) + 1); } } } } as unknown as LegacyOptions;
  const res = simulateLegacy(d, o);
  test("the commander is cast from the command zone, and only hand cards are counted as plain spells (plainCast)", () => {
    expect(names.has("Big Beast"), "the commander was cast").toBe(true);
    expect(names.has("Forest"), "no land was cast as the commander's index").toBe(false);
    // It leaves the command zone when cast (`leaveCommand`): once a game, never again.
    expect(Math.max(...beast.values())).toBe(1);
    expect(beast.size, "the commander was cast in many games").toBeGreaterThan(20);
    // plainCast[T-1][k] = games with exactly k plain spells cast by T: here the loots, cumulative.
    for (let T = 1; T <= 6; T++) {
      const hist: number[] = [];
      for (let t = 0; t < 60; t++) { let n = 0; for (const [turn, c] of seen.get(t) ?? []) if (turn <= T) n += c; hist[n] = (hist[n] ?? 0) + 1; }
      expect(res.plainCast![T - 1], `T${T}`).toEqual(Array.from(hist, (x) => x ?? 0));
    }
  });
});
describe("a filtered non-self clause meets a commander's events (facts exist for the commanders too)", () => {
  /** "Whenever you cast a creature spell, draw a card." */
  const creatureCaster = (): DeckCard => synth("Creature Caster", "Artifact", "{0}", 0, "Whenever you cast a creature spell, draw a card.", { kind: "triggered", trigger: { events: ["cast"], actor: "you" }, steps: [{ op: "draw", amount: { fixed: 1 }, abilities: [0] }] }, { ...drawAb, trigger: { verbs: ["cast"], subject: { ...subj, type: "creature" } } });
  test("a creature commander cast fires it, a sorcery does not, and nothing throws", () => {
    const d = [creatureCaster(), ...Array.from({ length: 6 }, (_, i) => filler(`Cheap Sorcery ${i}`, 1)), ...forests(53)];
    const { rows } = run(d, "Creature Caster", { trials: 60, turns: 6, alsoPrice: [commander("Big Beast")] });
    const f = fires(rows, "Creature Caster#1");
    expect(f.some((r) => r.card === "Big Beast"), "fired on the commander").toBe(true);
    expect(f.some((r) => r.card?.startsWith("Cheap Sorcery"))).toBe(false);
  });
});
describe("a card with any clause that is not run runs NONE of them through the clause engine, and today's extractors are off (E5b T4: strict)", () => {
  test("SYNTHETIC, Staff of Nin ({0}) with a drawback that does not read for its second line: its upkeep draw compiles, it draws nothing and no clause fires", () => {
    const staff = real("Staff of Nin"); staff.card = { ...staff.card, manaCost: "{0}", manaValue: 0 } as never;
    Object.assign(staff.card, { oracleText: "At the beginning of your upkeep, draw a card.\nAt the beginning of your end step, sacrifice a creature." }); (staff.tags as any).units.find((u: { clause: number }) => u.clause === 2).kind = "triggered";
    const d = [staff, ...forests(59)];
    const on = run(d, "Staff of Nin");
    expect(on.rows.filter((r) => r.src === "clause" && r.ev === "fire")).toEqual([]);
    for (let T = 1; T <= 6; T++) expect(new Set(avail(on.res, T)), `on T${T}`).toEqual(new Set([7 + T]));
  });
  test("Song of Creation (real row): no clause of it compiles; it runs nothing", () => {
    const d = [real("Song of Creation"), ...forests(59)];
    const on = run(d, "Song of Creation");
    expect(on.rows.filter((r) => r.src === "clause" && r.ev === "fire")).toEqual([]);
  });
});
void EV_QUEUE; void EV_PUT; void EV_RESOLVE;
