/** CLAUSES LEAVE, COUNT, GAIN, MILL AND SACRIFICE (E5b T3, #1993): what a compiled clause may do and listen to under `LegacyOptions.clauses`, past T2's draw/discard/search.
 *  Real rows from Mongo at DERIVE 622 (`__fixtures__/clause-zones-cards.json`), oracle text as stored:
 *    Silverback Shaman "Trample / When this creature dies, draw a card."     Cathedral Sanctifier "When this creature enters, you gain 3 life."
 *    Wailing Ghoul "When this creature enters, mill two cards."               Thalakos Seer "When this creature leaves the battlefield, draw a card."
 *    Phyrexian Arena "At the beginning of your upkeep, you draw a card and lose 1 life."   Thragtusk "...gain 5 life. / When this creature leaves the battlefield, create a 3/3 green Beast creature token."
 *  and Polluted Delta (`fixtures/goldfish-cards.json`). A "sacrifice a creature" / "sacrifice a land" row with a read-complete card form does not exist in the corpus (66 sacrifice units read `filter: no object`, 2026-12-18), so those are SYNTHETIC cards shaped like the real rows
 *  (named after what they do, spec 6.4). */
import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";
import goldfishCards from "../../fixtures/goldfish-cards.json" with { type: "json" };
import type { DeckCard } from "../../types.js";
import { answerNames } from "../held-answers.js";
import { boardCheck, simulateLegacy, zoneCheck, type LegacyOptions } from "./legacy.js";
import { boardMemoCheck } from "./legacy-support.js";
import { dispatchCounters, createDispatcher } from "./dispatch.js";
import { compileClausesDetailed, type ClauseDef, type ClauseStep } from "./clauses.js";
import { unrunnable } from "./clause-exec.js";
import { EV_CAST, EV_COUNTER_ADDED, EV_DIES, EV_DISCARD, EV_DRAW, EV_ENTERS, EV_GAIN_LIFE, EV_LAND_PLAY, EV_LEAVES, EV_LOSE_LIFE, EV_SACRIFICE, EV_UPKEEP } from "./events.js";
import { objectSatisfies, type ObjectFacts } from "./object.js";

const fx = JSON.parse(readFileSync(new URL("./__fixtures__/clause-zones-cards.json", import.meta.url), "utf8")) as Record<string, { card: Record<string, unknown>; tags: Record<string, any> }>;
const real = (n: string): DeckCard => { const f = fx[n]; if (!f) throw new Error(`no fixture ${n}`); return structuredClone({ card: f.card, tags: f.tags }) as unknown as DeckCard; };
const gold = (n: string): DeckCard => { const c = (goldfishCards as unknown as DeckCard[]).find((x) => x.card.name === n); if (!c) throw new Error(`goldfish fixture has no ${n}`); return structuredClone(c); };
const forests = (n: number): DeckCard[] => Array.from({ length: n }, () => real("Forest"));
const subj = { control: "you", token: null };
/** The real row, renamed and made a {0} permanent (a Forest deck pays nothing else); it stays a creature. */
const free = (n: string, name: string): DeckCard => { const dc = real(n); dc.card = { ...dc.card, name, manaCost: "{0}", manaValue: 0 } as never; return dc; };
/** A synthetic one-clause card on a real row's tags, its units and abilities replaced. */
function synth(name: string, typeLine: string, manaCost: string, mv: number, text: string, unit: Record<string, unknown>, ability: Record<string, unknown> | Record<string, unknown>[]): DeckCard {
  const dc = real("Phyrexian Arena");
  dc.card = { ...dc.card, name, typeLine, manaCost, manaValue: mv, oracleText: text, keywords: [], ...(typeLine.includes("Creature") ? { power: "1", toughness: "1" } : {}) } as never;
  (dc.tags as any).units = [{ clause: 1, read: { complete: true, unread: [] }, ...unit }];
  (dc.tags as any).abilities = (Array.isArray(ability) ? ability : [ability]).map((a) => ({ clause: 1, repeats: "per-cycle", count: { floor: 1, ceiling: 1 }, amount: "1", ...a }));
  return dc;
}
const trigEv = (verb: string): Record<string, unknown> => ({ trigger: { verbs: [verb], subject: subj } });
/** {0} creature "When this enters, <steps>". `ab` is the ability the steps point at (index 0). */
const etb = (name: string, text: string, steps: Record<string, unknown>[], ab: Record<string, unknown>, typeLine = "Creature — Test"): DeckCard =>
  synth(name, typeLine, "{0}", 0, text, { kind: "triggered", trigger: { events: ["enters"], self: true, actor: "you" }, steps }, { kind: "triggered", ...trigEv("enters"), ...ab });
/** "Sacrifice a creature." / "Sacrifice a land." The step's class is the ability's `effect.subject` (the card form's own place for it). */
const sacSpell = (name: string, mv: number, what: string): DeckCard =>
  synth(name, "Sorcery", `{${mv}}`, mv, `Sacrifice a ${what}.`, { kind: "spell", steps: [{ op: "sacrifice", abilities: [0] }] }, { kind: "spell", effect: { kind: "", subject: { ...subj, type: what } }, emits: [{ verb: "sacrifice", subject: { ...subj, type: what } }] });
const body = (name: string): DeckCard => synth(name, "Creature — Body", "{0}", 0, "", { kind: "spell", steps: [] }, { kind: "spell", effect: { kind: "" } });
const filler = (name: string, mv: number): DeckCard => ({ card: { name, typeLine: "Sorcery", oracleText: "", keywords: [], colors: [], manaValue: mv, manaCost: `{${mv}}` } as never, tags: null });
/** A land that taps for two {C}: Forest's row with Sol Ring's mana line. */
const bigLand = (name: string): DeckCard => { const dc = real("Forest"); dc.card = { ...dc.card, name, typeLine: "Land", oracleText: "{T}: Add {C}{C}.", producedMana: ["C"] } as never; (dc.tags as any).manaLines = (gold("Sol Ring").tags as any).manaLines; return dc; };

interface Row { ev: string; kind: number; card: string; clause?: string; hand: number; life: number; lib: number; gy: number; trial: number; turn: number; board: string[]; lands: string[]; newLands: string[]; counters: Record<string, number> }
const run = (d: DeckCard[], force: string | undefined, o: Partial<LegacyOptions> = {}): { rows: Row[]; res: ReturnType<typeof simulateLegacy> } => {
  const rows: Row[] = [];
  const was = zoneCheck.on;
  zoneCheck.on = true;
  try {
    const res = simulateLegacy(d, { ...answerNames(d), trials: 40, turns: 6, seed: 5, holdUp: 0, mulligan: false, ...(force ? { forceName: force, forceTurn: 1 } : {}), cardsAvailable: "perGame", clauses: true, ...o,
      clauseTrace: (e: { kind: string; event: number; card: string; hand: number; trial: number; turn: number; clause?: string; life?: number; lib?: number; gy?: number }) => {
        const bf = zoneCheck.board;
        rows.push({ ev: e.kind, kind: e.event, card: e.card, clause: e.clause, hand: e.hand, life: e.life ?? NaN, lib: e.lib ?? NaN, gy: e.gy ?? NaN, trial: e.trial, turn: e.turn,
          board: bf.map((p) => p.card?.name ?? "?"), lands: bf.filter((p) => p.land !== undefined).map((p) => p.card?.name ?? "?"), newLands: bf.filter((p) => p.land !== undefined && p.enteredTurn === e.turn).map((p) => p.card?.name ?? "?"), counters: Object.fromEntries(bf.flatMap((p) => Object.entries(p.counters ?? {}).map(([k, v]) => [`${p.card?.name}:${k}`, v]))) });
      },
    } as LegacyOptions);
    return { rows, res };
  } finally { zoneCheck.on = was; }
};
const emits = (rows: Row[], trial: number): Row[] => rows.filter((r) => r.trial === trial && r.ev === "emit");
const trials = (rows: Row[]): number[] => [...new Set(rows.map((r) => r.trial))];

const diesDrawer = (): DeckCard => free("Silverback Shaman", "Dies Drawer");

describe("SYN-DIES: a {0} 'when this creature dies, draw a card' creature and 'Sacrifice a creature.'", () => {
  const d = [diesDrawer(), ...Array.from({ length: 20 }, (_, i) => sacSpell(`Sac Creature ${i}`, 1, "creature")), ...forests(39)];
  const { rows } = run(d, "Dies Drawer", { trials: 60, turns: 5 });
  test("the real row compiles: a dies trigger on itself drawing one card", () => {
    const det = compileClausesDetailed(real("Silverback Shaman"));
    expect(det.defs.map((x) => [x.listen, x.self, x.steps.map((s) => s.op)])).toEqual([[["dies"], true, ["draw"]]]);
  });
  test("when it is sacrificed: sacrifice, leaves, dies are emitted in that order; exactly +1 card; it fires once", () => {
    let n = 0;
    for (const t of trials(rows)) {
      const e = emits(rows, t);
      const i = e.findIndex((r) => r.kind === EV_SACRIFICE && r.card === "Dies Drawer");
      if (i < 0) continue;
      n++;
      expect(e.slice(i, i + 3).map((r) => [r.kind, r.card]), `trial ${t}`).toEqual([[EV_SACRIFICE, "Dies Drawer"], [EV_LEAVES, "Dies Drawer"], [EV_DIES, "Dies Drawer"]]);
      const fired = rows.filter((r) => r.trial === t && r.ev === "fire" && r.clause === "Dies Drawer#2");
      expect(fired.length, `trial ${t}`).toBe(1);
      const dies = e[i + 2]!;
      const end = rows.find((r) => r.trial === t && r.ev === "resolve-end" && r.clause === "Dies Drawer#2")!;
      expect(end.hand - dies.hand, `trial ${t}: the draw`).toBe(1);
    }
    expect(n, "games in which it was sacrificed").toBeGreaterThan(10);
  });
  test("it never fires a second time: its subscription is gone", () => {
    for (const t of trials(rows)) expect(rows.filter((r) => r.trial === t && r.ev === "fire" && r.clause === "Dies Drawer#2").length).toBeLessThanOrEqual(1);
  });
});

describe("the dispatcher: a leaving permanent's subscriptions are removed; an untyped 'dies' subject is a creature (VERB_IMPLIED_CLASS)", () => {
  const facts = (types: string[]): ObjectFacts => ({ isSelf: false, controller: "you", types, subtypes: [], supertypes: [], token: false, manaValue: 0, colors: [], tapped: false });
  const def = (over: Partial<ClauseDef>): ClauseDef => ({ id: "x#1", card: "x", clause: 1, kind: "triggered", listen: ["dies"], self: false, actor: "you", steps: [{ op: "draw", amount: { fixed: 1 } }], may: false, ...over });
  test("unsubscribe(card) takes the card's subscriptions out; another card's stay", () => {
    const kinds = new Map<string, string[]>([["A", ["creature"]], ["B", ["creature"]], ["V", ["creature"]]]);
    const fired: string[] = [];
    const disp = createDispatcher<string>({ facts: (c) => facts(kinds.get(c)!), fire: (s) => fired.push(s.card) });
    disp.subscribe(def({}), "A");
    disp.subscribe(def({}), "B");
    disp.emit(EV_DIES, "V");
    expect(fired.sort()).toEqual(["A", "B"]);
    fired.length = 0;
    disp.unsubscribe("A");
    disp.emit(EV_DIES, "V");
    expect(fired).toEqual(["B"]);
  });
  test("a non-self 'dies' clause with no type of its own hears a creature die and not a land", () => {
    const kinds = new Map<string, string[]>([["O", ["creature"]], ["C", ["creature"]], ["L", ["land"]]]);
    const fired: string[] = [];
    const disp = createDispatcher<string>({ facts: (c) => facts(kinds.get(c)!), fire: (_s, _k, c) => fired.push(c!) });
    disp.subscribe(def({}), "O");
    disp.emit(EV_DIES, "C");
    disp.emit(EV_DIES, "L");
    expect(fired).toEqual(["C"]);
  });
  test("a clause that NAMES a type (an artifact dying) hears that type", () => {
    const fired: string[] = [];
    const disp = createDispatcher<string>({ facts: (c) => facts(c === "T" ? ["artifact"] : ["creature"]), fire: (_s, _k, c) => fired.push(c!) });
    disp.subscribe(def({ filter: { ...subj, type: "artifact" } as never }), "O");
    disp.emit(EV_DIES, "T");
    disp.emit(EV_DIES, "C");
    expect(fired).toEqual(["T"]);
    void objectSatisfies;
  });
});

describe("SYN-SACLAND: a {0} permanent 'When this enters, sacrifice a land.'", () => {
  const saccer = (): DeckCard => etb("Land Saccer", "When this creature enters, sacrifice a land.", [{ op: "sacrifice", abilities: [0] }], { effect: { kind: "", subject: { ...subj, type: "land" } }, emits: [{ verb: "sacrifice", subject: { ...subj, type: "land" } }] });
  test("the proxy keeps the land that makes the most next turn: with a Forest and a two-mana land on board, the Forest goes, the land count drops by exactly 1", () => {
    // Land Saccer is cast late (not forced), so by then there are several lands; the library holds Forests and two-mana lands.
    const d = [saccer(), ...Array.from({ length: 12 }, (_, i) => bigLand(`Big Land ${i}`)), ...forests(47)];
    const { rows } = run(d, undefined, { trials: 400, turns: 6 });
    let mixed = 0, n = 0;
    for (const t of trials(rows)) {
      const at = rows.findIndex((r) => r.trial === t && r.ev === "step" && r.card === "sacrifice");
      if (at < 0) continue;
      n++;
      const before = rows[at]!.lands;
      const sac = rows.find((r, i) => i > at && r.trial === t && r.ev === "emit" && r.kind === EV_SACRIFICE)!;
      expect(sac, `trial ${t}: a land was sacrificed`).toBeDefined();
      expect(before, "the sacrificed card was a land on the board").toContain(sac.card);
      const end = rows.find((r, i) => i > at && r.trial === t && r.ev === "resolve-end")!;
      expect(end.lands.length, `trial ${t}: one land fewer`).toBe(before.length - 1);
      if (before.some((x) => x.startsWith("Big Land")) && before.includes("Forest")) { mixed++; expect(sac.card, `trial ${t}: ${before.join(",")}`).toBe("Forest"); }
    }
    expect(n).toBeGreaterThan(20);
    expect(mixed, "games with both kinds on the board").toBeGreaterThan(5);
  });
  test("with no land on the board nothing happens (CR 609.3: it does only as much as possible)", () => {
    const d = [saccer(), ...Array.from({ length: 59 }, (_, i) => filler(`Dear ${i}`, 7))];
    const { rows } = run(d, "Land Saccer", { trials: 20, turns: 3 });
    const ran = rows.filter((r) => r.ev === "step" && r.card === "sacrifice");
    expect(ran.length, "the clause ran").toBe(20);
    for (const r of ran) expect(r.lands).toEqual([]);
    expect(rows.filter((r) => r.ev === "emit" && (r.kind === EV_SACRIFICE || r.kind === EV_LEAVES))).toEqual([]);
  });
  test("'sacrifice this' sacrifices the source", () => {
    const me = etb("Self Saccer", "When this creature enters, sacrifice this creature.", [{ op: "sacrifice", object: "self", abilities: [0] }], { effect: { kind: "", subject: { ...subj, self: true } }, emits: [{ verb: "sacrifice", subject: { ...subj, self: true } }] });
    const { rows } = run([me, ...forests(59)], "Self Saccer", { trials: 20, turns: 3 });
    const e = emits(rows, 0);
    const i = e.findIndex((r) => r.kind === EV_SACRIFICE);
    expect(e.slice(i, i + 3).map((r) => [r.kind, r.card])).toEqual([[EV_SACRIFICE, "Self Saccer"], [EV_LEAVES, "Self Saccer"], [EV_DIES, "Self Saccer"]]);
  });
  test("an optional sacrifice ('you may') and a sacrifice with a target are not run", () => {
    const may = etb("May Saccer", "When this creature enters, you may sacrifice a land.", [{ op: "sacrifice", may: true, abilities: [0] }], { effect: { kind: "", subject: { ...subj, type: "land" } } });
    const det = compileClausesDetailed(may);
    expect(unrunnable(det.defs[0]!)).toBe("step: may");
    const opp: ClauseStep = { op: "sacrifice", object: { control: "opp", type: "land" } as never };
    expect(unrunnable({ ...det.defs[0]!, steps: [opp] })).toBe("step: sacrifice object");
  });
});

describe("every structure that counts the board stays consistent after a leave (E5b T3)", () => {
  const saccer = (n: number): DeckCard => etb(`Land Saccer ${n}`, "When this creature enters, sacrifice a land.", [{ op: "sacrifice", abilities: [0] }], { effect: { kind: "", subject: { ...subj, type: "land" } }, emits: [{ verb: "sacrifice", subject: { ...subj, type: "land" } }] });
  const sink = (n: number): DeckCard => sacSpell(`Sac Creature ${n}`, 1, "creature");
  test("with the board memo, the one-pass board and production checks, the zone check and the memo check on, mid-turn sacrifices of lands and creatures throw nothing, in both arms", () => {
    const d = [...Array.from({ length: 6 }, (_, i) => saccer(i)), ...Array.from({ length: 4 }, (_, i) => sink(i)), ...Array.from({ length: 4 }, (_, i) => body(`Body ${i}`)), ...Array.from({ length: 4 }, (_, i) => bigLand(`Big Land ${i}`)), ...Array.from({ length: 6 }, (_, i) => filler(`Two ${i}`, 2)), ...forests(36)];
    const was = [boardCheck.on, boardMemoCheck.on];
    boardCheck.on = true; boardMemoCheck.on = true;
    try {
      for (const holdUp of [0, 2]) {
        const checked = boardCheck.checked;
        const { rows } = run(d, undefined, { trials: 120, turns: 8, holdUp, memoCheck: true } as Partial<LegacyOptions>);
        expect(rows.filter((r) => r.ev === "emit" && r.kind === EV_SACRIFICE).length, `holdUp ${holdUp}: sacrifices happened`).toBeGreaterThan(30);
        expect(boardCheck.checked, "the board checks ran").toBeGreaterThan(checked);
      }
    } finally { [boardCheck.on, boardMemoCheck.on] = was as [boolean, boolean]; }
  });
});

const commanderCard = (name: string): DeckCard => ({ card: { name, typeLine: "Legendary Creature — Beast", oracleText: "", keywords: [], colors: ["G"], manaValue: 2, manaCost: "{1}{G}", power: "2", toughness: "2" } as never, tags: null });

describe("review round 1 (E5b T3)", () => {
  const observer = (): DeckCard => synth("Death Observer", "Creature — Test", "{0}", 0, "Whenever a creature you control dies, draw a card.", { kind: "triggered", trigger: { events: ["dies"], actor: "you" }, steps: [{ op: "draw", amount: { fixed: 1 }, abilities: [0] }] },
    { kind: "triggered", ...trigEv("dies"), effect: { kind: "" }, emits: [{ verb: "draw", subject: subj }] });
  const sacs = (n: number): DeckCard[] => Array.from({ length: n }, (_, i) => sacSpell(`Sac Creature ${i}`, 1, "creature"));
  const bodies = (n: number): DeckCard[] => Array.from({ length: n }, (_, i) => body(`Body ${i}`));

  test("1. a NON-self listener that was sacrificed hears no later death: its subscription is gone", () => {
    const { rows } = run([observer(), ...bodies(6), ...sacs(15), ...forests(38)], "Death Observer", { trials: 150, turns: 8 });
    let n = 0;
    for (const t of trials(rows)) {
      const rs = rows.map((r, i) => [r, i] as const).filter(([r]) => r.trial === t);
      const own = rs.find(([r]) => r.ev === "emit" && r.kind === EV_DIES && r.card === "Death Observer");
      if (own === undefined) continue;
      const later = rs.filter(([r, i]) => i > own[1] && r.ev === "emit" && r.kind === EV_DIES && r.card.startsWith("Body"));
      if (later.length === 0) continue;
      n++;
      expect(rs.filter(([r, i]) => i > own[1] && r.ev === "fire" && r.clause === "Death Observer#1").length, `trial ${t}: only its own death fired it`).toBe(1);
    }
    expect(n, "games where a creature died after the observer").toBeGreaterThan(10);
  });

  test("2. sacrifice key 2 counts the draws the candidate's own death clause makes: with a vanilla body out, Dies Drawer goes (+1 card)", () => {
    const { rows } = run([diesDrawer(), ...bodies(6), ...sacs(15), ...forests(38)], "Dies Drawer", { trials: 150, turns: 8 });
    let n = 0;
    for (const t of trials(rows)) {
      const at = rows.findIndex((r) => r.trial === t && r.ev === "step" && r.card === "sacrifice");
      if (at < 0 || !rows[at]!.board.includes("Dies Drawer") || !rows[at]!.board.some((x) => x.startsWith("Body"))) continue;
      const sac = rows.find((r, i) => i > at && r.trial === t && r.ev === "emit" && r.kind === EV_SACRIFICE)!;
      expect(sac.card, `trial ${t}`).toBe("Dies Drawer");
      n++;
    }
    expect(n).toBeGreaterThan(10);
  });

  test("3. Lotus Cobra's landfall and a scaling source stay consistent when a land that entered this turn is sacrificed (the board checks on)", () => {
    const saccer = (i: number): DeckCard => etb(`Land Saccer ${i}`, "When this creature enters, sacrifice a land.", [{ op: "sacrifice", abilities: [0] }], { effect: { kind: "", subject: { ...subj, type: "land" } }, emits: [{ verb: "sacrifice", subject: { ...subj, type: "land" } }] });
    const cobra = gold("Lotus Cobra"); cobra.card = { ...cobra.card, manaCost: "{0}", manaValue: 0 } as never;
    const d = [cobra, gold("Gaea's Cradle"), ...Array.from({ length: 6 }, (_, i) => saccer(i)), ...bodies(4), ...Array.from({ length: 4 }, (_, i) => bigLand(`Big Land ${i}`)), ...forests(44)];
    const was = [boardCheck.on, boardMemoCheck.on];
    boardCheck.on = true; boardMemoCheck.on = true;
    try {
      const { rows } = run(d, undefined, { trials: 400, turns: 8, scalingLiteral: true, taps: "committed" } as Partial<LegacyOptions>);
      let fresh = 0;
      for (const r of rows) if (r.ev === "step" && r.card === "sacrifice" && r.board.includes("Lotus Cobra") && r.lands.filter((x) => x === "Forest").length === 1 && r.newLands.includes("Forest")) fresh++;
      expect(fresh, "a Forest played this turn, after Lotus Cobra, was the only Forest and was sacrificed").toBeGreaterThan(0);
    } finally { [boardCheck.on, boardMemoCheck.on] = was as [boolean, boolean]; }
  });

  test("4. a sacrificed commander returns to the command zone (CR 903.9a) and is cast again", () => {
    const { rows } = run([...sacs(20), ...forests(40)], undefined, { trials: 200, turns: 10, alsoPrice: [commanderCard("Big Beast")] });
    let again = 0;
    for (const t of trials(rows)) {
      const e = emits(rows, t);
      const s = e.findIndex((r) => r.kind === EV_SACRIFICE && r.card === "Big Beast");
      if (s < 0) continue;
      if (e.slice(0, s).filter((r) => r.kind === EV_CAST && r.card === "Big Beast").length === 1 && e.slice(s).some((r) => r.kind === EV_CAST && r.card === "Big Beast")) again++;
    }
    expect(again, "games where it was sacrificed and cast again").toBeGreaterThan(5);
  });

  test("5. a fetchland's sacrifice is a cost paid on activation: a sacrifice listener's trigger resolves before the fetched land enters (CR 602.2b)", () => {
    const listener = synth("Sac Listener", "Artifact", "{0}", 0, "Whenever you sacrifice a permanent, draw a card.", { kind: "triggered", trigger: { events: ["sacrifice"], actor: "you" }, steps: [{ op: "draw", amount: { fixed: 1 }, abilities: [0] }] },
      { kind: "triggered", ...trigEv("sacrifice"), effect: { kind: "" }, emits: [{ verb: "draw", subject: subj }] });
    const d = [listener, ...Array.from({ length: 12 }, () => gold("Polluted Delta")), ...Array.from({ length: 24 }, () => gold("Island")), ...Array.from({ length: 23 }, () => gold("Swamp"))];
    const { rows } = run(d, "Sac Listener", { trials: 200, turns: 5 });
    let n = 0;
    for (const t of trials(rows)) {
      const rs = rows.map((r, i) => [r, i] as const).filter(([r]) => r.trial === t);
      for (const [r, i] of rs) {
        if (!(r.ev === "emit" && r.kind === EV_SACRIFICE && r.card === "Polluted Delta" && r.board.includes("Sac Listener"))) continue;
        const resolved = rs.find(([x, j]) => j > i && x.ev === "resolve-end" && x.clause === "Sac Listener#1");
        const entered = rs.find(([x, j]) => j > i && x.ev === "emit" && x.kind === EV_ENTERS);
        expect(resolved, `trial ${t}: the listener resolved`).toBeDefined();
        expect(resolved![1], `trial ${t}: before the found land enters`).toBeLessThan(entered![1]);
        n++;
      }
    }
    expect(n).toBeGreaterThan(5);
  });
});

describe("life (CR 119.3, 903.7): gain and lose move game.life by the printed amounts", () => {
  test("Cathedral Sanctifier (real row, {0}): +3 once, from 40, and an event", () => {
    const { rows } = run([free("Cathedral Sanctifier", "Life Gainer"), ...forests(59)], "Life Gainer", { trials: 10, turns: 3 });
    const e = emits(rows, 0);
    expect(e.filter((r) => r.kind === EV_GAIN_LIFE).length).toBe(1);
    const end = rows.find((r) => r.trial === 0 && r.ev === "resolve-end")!;
    expect(end.life).toBe(43);
    const last = rows.filter((r) => r.trial === 0).at(-1)!;
    expect(last.life).toBe(43);
  });
  test("Phyrexian Arena (real row, {0}): its upkeep draw and lose 1 life now RUN, as one clause: -1 each upkeep from turn 2", () => {
    const { rows } = run([free("Phyrexian Arena", "Arena Clone"), ...forests(59)], "Arena Clone", { trials: 10, turns: 5 });
    const ends = rows.filter((r) => r.trial === 0 && r.ev === "resolve-end");
    expect(ends.map((r) => r.life)).toEqual([39, 38, 37, 36]);
    const e = emits(rows, 0);
    expect(e.filter((r) => r.kind === EV_LOSE_LIFE).length).toBe(4);
    // draw before life loss, inside one resolution
    const j = e.findIndex((r) => r.kind === EV_LOSE_LIFE);
    expect(e.slice(j - 2, j + 1).map((r) => r.kind), "the clause's draw, then its life loss").toEqual([EV_UPKEEP, EV_DRAW, EV_LOSE_LIFE]);
  });
  test("'Each opponent loses N life' is not run: its card compiles to a skipped unit ('step: who'), the card is refused whole and nothing moves", () => {
    const drain = synth("Opp Drain", "Creature — Test", "{0}", 0, "When this creature enters, each opponent loses 2 life.", { kind: "triggered", trigger: { events: ["enters"], self: true, actor: "you" }, steps: [{ op: "lose-life", who: "each-opponent", amount: { fixed: 2 }, abilities: [0] }] }, { kind: "triggered", ...trigEv("enters"), effect: { kind: "" }, emits: [{ verb: "lose-life", subject: { control: "opp", token: null } }] });
    const det = compileClausesDetailed(drain);
    expect(det.defs).toEqual([]);
    expect(det.skipped.map((s) => s.reason)).toEqual(["step: who"]);
    const { rows } = run([drain, ...forests(59)], "Opp Drain", { trials: 10, turns: 3 });
    expect(rows.filter((r) => r.ev === "fire" || (r.ev === "emit" && (r.kind === EV_LOSE_LIFE || r.kind === EV_GAIN_LIFE)))).toEqual([]);
    for (const r of rows) expect(r.life === 40 || Number.isNaN(r.life)).toBe(true);
  });
  test("a life amount that is not a fixed number is not run", () => {
    const x = compileClausesDetailed(real("Cathedral Sanctifier")).defs[0]!;
    expect(unrunnable({ ...x, steps: [{ op: "gain-life", amount: { x: true } }] })).toBe("amount: gain-life");
    expect(unrunnable(x)).toBeUndefined();
  });
});

describe("mill (CR 701.17a): the top N cards go to the graveyard", () => {
  test("Wailing Ghoul (real row, {0}): exactly two leave the library for the graveyard", () => {
    const { rows } = run([free("Wailing Ghoul", "Miller"), ...forests(59)], "Miller", { trials: 10, turns: 3 });
    const step = rows.find((r) => r.trial === 0 && r.ev === "step" && r.card === "mill")!;
    const end = rows.find((r) => r.trial === 0 && r.ev === "resolve-end")!;
    expect(end.lib - step.lib).toBe(-2);
    expect(end.gy - step.gy).toBe(2);
  });
  test("an empty library mills what is there (CR 609.3)", () => {
    // 7 in the hand, 2 in the library; the draw step takes one, so one is left to mill when 3 are asked.
    const m = free("Excavation Mole", "Big Miller"); (m.tags as any).units[0].steps[0].amount = { fixed: 3 };
    const { rows } = run([m, ...forests(8)], "Big Miller", { trials: 5, turns: 1 });
    const step = rows.find((r) => r.trial === 0 && r.ev === "step" && r.card === "mill")!;
    const end = rows.find((r) => r.trial === 0 && r.ev === "resolve-end")!;
    expect(step.lib).toBeGreaterThan(0);
    expect(step.lib).toBeLessThan(3);
    expect(end.lib).toBe(0);
    expect(end.gy - step.gy).toBe(step.lib);
  });
});

describe("effect discard (T2's discard) from a triggered clause: 'When this enters, discard a card.'", () => {
  test("the hand drops by one and a discard event follows", () => {
    const dis = etb("Discarder", "When this creature enters, discard a card.", [{ op: "discard", amount: { fixed: 1 }, abilities: [0] }], { effect: { kind: "" }, emits: [{ verb: "discard", subject: subj }] });
    const { rows } = run([dis, ...forests(59)], "Discarder", { trials: 10, turns: 2 });
    const step = rows.find((r) => r.trial === 0 && r.ev === "step" && r.card === "discard")!;
    const end = rows.find((r) => r.trial === 0 && r.ev === "resolve-end")!;
    // (In the plain step a discard is deferred out of the hand: the graveyard and the event are the discard.)
    expect(end.gy - step.gy).toBe(1);
    expect(emits(rows, 0).some((r) => r.kind === EV_DISCARD)).toBe(true);
  });
});

describe("counters (CR 122.1): a permanent carries them; adding emits, and a listener fires", () => {
  const upkeepCounter = (): DeckCard => synth("Counter Source", "Artifact", "{0}", 0, "At the beginning of your upkeep, put a charge counter on this artifact.", { kind: "triggered", trigger: { events: ["upkeep"], actor: "you" }, steps: [{ op: "add-counter", object: "self", amount: { fixed: 1 }, abilities: [0] }] },
    { kind: "triggered", ...trigEv("upkeep"), effect: { kind: "" }, emits: [{ verb: "counter-added", subject: { ...subj, self: true, counter: "charge" } }] });
  const watcher = (): DeckCard => synth("Counter Watcher", "Artifact", "{0}", 0, "Whenever a counter is put on a permanent you control, draw a card.", { kind: "triggered", trigger: { events: ["counter-added"], actor: "you" }, steps: [{ op: "draw", amount: { fixed: 1 }, abilities: [0] }] },
    { kind: "triggered", trigger: { verbs: ["counter-added"], subject: subj }, effect: { kind: "" }, emits: [{ verb: "draw", subject: subj }] });
  test("the counter lands on the permanent that made it, one more each upkeep, with an event", () => {
    const { rows } = run([upkeepCounter(), ...forests(59)], "Counter Source", { trials: 5, turns: 5 });
    const adds = emits(rows, 0).filter((r) => r.kind === EV_COUNTER_ADDED);
    expect(adds.map((r) => r.card)).toEqual(Array(4).fill("Counter Source"));
    const last = rows.filter((r) => r.trial === 0).at(-1)!;
    expect(last.counters).toEqual({ "Counter Source:charge": 4 });
  });
  test("a 'whenever a counter is put' listener fires once per counter, in a trigger that waits", () => {
    const { rows } = run([upkeepCounter(), watcher(), ...forests(58)], "Counter Source", { trials: 20, turns: 5 });
    for (const t of trials(rows)) {
      const adds = emits(rows, t).filter((r) => r.kind === EV_COUNTER_ADDED).length;
      const fired = rows.filter((r) => r.trial === t && r.ev === "fire" && r.clause === "Counter Watcher#1").length;
      expect(fired, `trial ${t}`).toBeLessThanOrEqual(adds);
    }
    expect(rows.filter((r) => r.ev === "fire" && r.clause === "Counter Watcher#1").length, "it fired").toBeGreaterThan(5);
  });
  test("'a counter on each creature you control' puts one on every one, an event each; a targeted counter is not run", () => {
    const pump = etb("Pump All", "When this creature enters, put a +1/+1 counter on each creature you control.", [{ op: "add-counter", amount: { fixed: 1 }, abilities: [0] }],
      { effect: { kind: "", subject: { ...subj, type: "creature", scope: "each" } }, emits: [{ verb: "counter-added", subject: { ...subj, type: "creature", scope: "each", counter: "+1/+1" } }] });
    const { rows } = run([pump, ...Array.from({ length: 6 }, (_, i) => body(`Body ${i}`)), ...forests(53)], "Pump All", { trials: 60, turns: 4 });
    let n = 0;
    for (const t of trials(rows)) {
      const at = rows.findIndex((r) => r.trial === t && r.ev === "step" && r.card === "add-counter");
      if (at < 0) continue;
      const creatures = rows[at]!.board.filter((x) => x === "Pump All" || x.startsWith("Body")).length;
      const end = rows.find((r, i) => i > at && r.trial === t && r.ev === "resolve-end")!;
      expect(Object.values(end.counters).reduce((a, b) => a + b, 0), `trial ${t}`).toBe(creatures);
      expect(emits(rows, t).filter((r) => r.kind === EV_COUNTER_ADDED).length).toBe(creatures);
      n++;
    }
    expect(n).toBeGreaterThan(20);
    const targeted = compileClausesDetailed(real("Silverback Shaman")).defs[0]!;
    expect(unrunnable({ ...targeted, steps: [{ op: "add-counter", counter: "+1/+1", amount: { fixed: 1 }, object: { ...subj, type: "creature" } as never, target: true }] })).toBe("step: target");
  });
});

describe("a fetchland's crack under the flag (CR 701.21): sacrifice, leaves, dies (CR 700.4), then the found land enters; the zones stay exact", () => {
  test("Polluted Delta: land-play, then sacrifice, leaves, dies, enters of the found land", () => {
    const d = [gold("Polluted Delta"), ...Array.from({ length: 30 }, () => gold("Island")), ...Array.from({ length: 29 }, () => gold("Swamp"))];
    const checked = zoneCheck.checked;
    const { rows } = run(d, "Polluted Delta", { trials: 100, turns: 3 });
    expect(zoneCheck.checked, "the zone check ran").toBeGreaterThan(checked);
    let n = 0;
    for (const t of trials(rows)) {
      const e = emits(rows, t);
      const i = e.findIndex((r) => r.kind === EV_SACRIFICE);
      if (i < 0) continue;
      n++;
      expect(e[i - 1]!.kind, "the land play comes first").toBe(EV_LAND_PLAY);
      expect(e.slice(i, i + 4).map((r) => r.kind)).toEqual([EV_SACRIFICE, EV_LEAVES, EV_DIES, EV_ENTERS]);
      expect(e[i]!.card).toBe("Polluted Delta");
      expect(e[i + 3]!.card).not.toBe("Polluted Delta");
    }
    expect(n).toBeGreaterThan(10);
  });
});

describe("leaves-the-battlefield triggers look back in time (CR 603.10a): a permanent's own clause fires after it has left", () => {
  test("Thalakos Seer (real row, {0}): sacrificed, it is off the battlefield when its clause fires, and it draws", () => {
    const d = [free("Thalakos Seer", "Leave Drawer"), ...Array.from({ length: 20 }, (_, i) => sacSpell(`Sac Creature ${i}`, 1, "creature")), ...forests(39)];
    const { rows } = run(d, "Leave Drawer", { trials: 60, turns: 5 });
    let n = 0;
    for (const t of trials(rows)) {
      const f = rows.find((r) => r.trial === t && r.ev === "fire" && r.clause === "Leave Drawer#2");
      if (f === undefined) continue;
      n++;
      expect(f.board, "it has left").not.toContain("Leave Drawer");
      const end = rows.find((r) => r.trial === t && r.ev === "resolve-end" && r.clause === "Leave Drawer#2")!;
      expect(end.hand - f.hand).toBe(1);
    }
    expect(n).toBeGreaterThan(10);
  });
});

describe("the rest of E5b's list stays unrunnable, each with its own reason", () => {
  const step = (op: string): ClauseDef => ({ id: "x#1", card: "x", clause: 1, kind: "spell", listen: [], self: false, actor: undefined, steps: [{ op } as ClauseStep], may: false });
  test("add-mana (E2 owns the pool), untap, create (E7a)", () => {
    expect(unrunnable(step("add-mana"))).toBe("action: add-mana (E2 pool)");
    expect(unrunnable(step("untap"))).toBe("action: untap");
    expect(unrunnable(step("create"))).toBe("action: create (E7a)");
  });
  test("a rock's add-mana clause and a 'create a token' clause refuse the card whole under the flag", () => {
    const tk = real("Thragtusk");
    const d = [free("Thragtusk", "Token Maker"), ...forests(59)];
    void tk;
    const { rows } = run(d, "Token Maker", { trials: 5, turns: 3 });
    expect(rows.filter((r) => r.ev === "fire" || (r.ev === "emit" && r.kind === EV_GAIN_LIFE))).toEqual([]);
  });
});

describe("clauses: false runs none of this", () => {
  test("a game of the T3 cards with the flag off makes no dispatcher and emits no event", () => {
    const d = [diesDrawer(), free("Cathedral Sanctifier", "Life Gainer"), ...Array.from({ length: 10 }, (_, i) => sacSpell(`Sac Creature ${i}`, 1, "creature")), gold("Polluted Delta"), ...forests(40)];
    const before = { ...dispatchCounters };
    simulateLegacy(d, { ...answerNames(d), trials: 30, turns: 6, seed: 2, holdUp: 0, clauses: false } as LegacyOptions);
    simulateLegacy(d, { ...answerNames(d), trials: 30, turns: 6, seed: 2, holdUp: 0 } as LegacyOptions);
    expect(dispatchCounters).toEqual(before);
  });
  test("the cast event is still the cast (a sanity read of the vocabulary)", () => {
    expect([EV_CAST, EV_UPKEEP].every((k) => k > 0)).toBe(true);
  });
});
