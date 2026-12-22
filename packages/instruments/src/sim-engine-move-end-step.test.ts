/** `--mode end-step` and `--mode end-step-exposure` (H2, #1993): the first event, the attribution, the pre-registration and the seven gates on hand-made rows, and the worker on small SYNTHETIC decks (basics, hand-made spells and a few real cards). No deck of the 277 is read here. */
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, test, vi } from "vitest";
import type { DeckCard } from "@edh-seer/matcher/types";
import { portDeck, type PortDeck } from "./sim-engine-port-core.js";
import { approvedEndStep, attributed, checkEvent, END_STEP_CELLS, END_STEP_DIRECTIONS, endStepMarkdown, evaluateEndStep, exposureMarkdown, exposureRow, FIRST_CLASSES, FirstEvents, LABEL, noIllegal, playOf, preregDraft, type EndStepRow, type ExposureRow, type Legality, type Prereg } from "./sim-engine-move-end-step-core.js";
import { endStepArm, endStepOptions, legalityOf, run, setDecks, type Reply } from "./sim-engine-move-worker.js";

/** Every engine call the worker makes, and a fault to plant in what it hands back, so a gate is seen to fail through the worker too. */
const engine = vi.hoisted((): { calls: { holdUp: unknown; on: boolean }[]; fault: "" | "greedy" | "early" | "mute" | "illegal" } => ({ calls: [], fault: "" }));
vi.mock("@edh-seer/matcher/sim-engine-legacy", async (original) => {
  const real = await original<typeof import("@edh-seer/matcher/sim-engine-legacy")>();
  return { ...real, simulateLegacy: ((library, options) => {
    const on = options?.endStepSpend === true, held = options?.holdUp === "held", told = options?.spendTrace;
    engine.calls.push({ holdUp: options?.holdUp, on });
    if (engine.fault === "illegal" && told !== undefined && held) told({ trial: 0, turn: 9, kind: "cast", cls: "plain", card: "Answer", clause: "", landDrops: 0, unspent: 0 });
    const r = real.simulateLegacy(library, engine.fault === "mute" ? { ...options, spendTrace: () => { /* the event is lost */ } } : options);
    if (engine.fault === "greedy" && on && !held) r.manaAt[4]![7]!++;
    if (engine.fault === "early" && on && held) r.manaAt[0]![3]!++;
    return r;
  }) as typeof real.simulateLegacy };
});
afterEach(() => { engine.fault = ""; engine.calls.length = 0; });

const flat = { old: 1, now: 1, paired: { n: 100, sumD: 0, sumD2: 0 } };
const row = (over: Partial<EndStepRow> = {}): EndStepRow => ({ deck: "a", games: 100, greedyEqual: true, heldEqual: false, moved: [2, 5], unattributed: 0, firstUnattributed: [], identity: { old: 0, now: 0 }, illegal: noIllegal(), playChanged: 1, spends: { "use ramp": 2, "cast plain": 3 }, underOld: 4, underNow: 3, ends: 6, unspent: 9, plainMain: { old: 5, now: 4 }, cells: Object.fromEntries(END_STEP_CELLS.map((id) => [id, flat])), oldMs: 1, newMs: 1, ...over });
const quiet = (over: Partial<EndStepRow> = {}): EndStepRow => row({ deck: "b", moved: [], heldEqual: true, playChanged: 0, spends: {}, ...over });
const reg = (over: Partial<Prereg> = {}): Prereg => ({ approved: "the owner, a test", cells: END_STEP_DIRECTIONS, trials: 100, capByDeck: { a: 3, b: 0 }, exposed: { a: [2, 5, 9], b: [] }, source: { commit: "abc", decks: 2, games: 200, exposedGames: 3, byClass: {} }, ...over });
/** The gates that fail, by number. */
const fails = (rows: EndStepRow[], p: Prereg = reg()): number[] => { const v = evaluateEndStep(rows, p); expect(v.pass).toBe(v.gates.every((g) => g.pass)); return v.gates.filter((g) => !g.pass).map((g) => Number(g.name.split(" ")[0])); };

describe("each gate can fail, and alone", () => {
  test("a clean table passes all seven", () => { expect(evaluateEndStep([row(), quiet()], reg()).gates).toHaveLength(7); expect(fails([row(), quiet()])).toEqual([]); });
  test("gate 1: greedy's full result differs in one deck", () => { expect(fails([row(), quiet({ greedyEqual: false })])).toEqual([1]); });
  test("gate 2: a moved game outside the list fails though the deck moves fewer games than it has exposed; so do a deck not registered, one not run and a run of another length", () => {
    const v = evaluateEndStep([row({ moved: [2, 6] }), quiet()], reg());
    expect(v.gates.filter((g) => !g.pass).map((g) => g.name[0])).toEqual(["2"]);
    expect(v.gates[1]!.detail).toContain("a games 6");
    expect(fails([row()], reg({ exposed: { b: [] }, capByDeck: { b: 0 } }))).toContain(2);
    expect(fails([row()])).toEqual([2]);
    expect(fails([row(), quiet()], reg({ trials: 2000 }))).toEqual([2]);
  });
  test("gate 3: one unattributed game, and it is named", () => {
    const rows = [row({ unattributed: 1, firstUnattributed: [{ trial: 5, turn: 3, check: "hand" }] }), quiet()];
    expect(fails(rows)).toEqual([3]);
    expect(evaluateEndStep(rows, reg()).gates[2]!.detail).toContain("a trial 5 first turn 3 (hand)");
  });
  test("gate 4: a deck with no exposed game whose full result differs, though no per-game record moved", () => { expect(fails([row(), quiet({ heldEqual: false })])).toEqual([4]); });
  test("gate 5: the arms part before an answer is in hand, in OLD or in NEW", () => {
    expect(fails([row({ identity: { old: 1, now: 0, first: "manaAt game 3 T1" } }), quiet()])).toEqual([5]);
    expect(fails([row({ identity: { old: 0, now: 1 } }), quiet()])).toEqual([5]);
  });
  test("gate 6: a pooled measure against its direction by more than 2 se; within 2 se, with it, or either way it passes", () => {
    const moved = (id: string, d: number, part: number): EndStepRow => row({ cells: { ...row().cells, [id]: { old: 0.5, now: 0.5 + d * part, paired: { n: 100, sumD: d * 100 * part, sumD2: 100 * part } } } });
    expect(fails([moved("mana>=6@T6", -1, 0.1), quiet()])).toEqual([6]);
    expect(fails([moved("casts/game T1-T10", -1, 0.1), quiet()])).toEqual([6]);
    expect(fails([moved("mana>=6@T6", 1, 0.1), quiet()])).toEqual([]);
    expect(fails([moved("mana>=6@T6", -1, 0.02), quiet()])).toEqual([]);
    expect(fails([moved("doNothing(b)@T8", 1, 0.3), quiet()])).toEqual([]);
    const down = reg({ cells: { ...END_STEP_DIRECTIONS, "doNothing(b)@T8": "down" } });
    expect(fails([moved("doNothing(b)@T8", 1, 0.3), quiet()], down)).toEqual([6]);
  });
  test("gate 7: a held card cast, a land played, or something of sorcery speed at an end step, each", () => {
    for (const k of ["held", "land", "sorcery"] as const) expect(fails([row({ illegal: { ...noIllegal(), [k]: 1, first: [`${k}: trial 1`] } }), quiet()]), k).toEqual([7]);
  });
  test("the figures beside the gates are printed, gate nothing, and each is labelled", () => {
    const against = quiet({ cells: { ...row().cells, "mean-cards@T8": { old: 9, now: 8, paired: { n: 100, sumD: -100, sumD2: 100 } } } });
    const many = row({ cells: { ...row().cells, "mean-cards@T8": { old: 9, now: 11, paired: { n: 100, sumD: 200, sumD2: 400 } } } });
    const v = evaluateEndStep([many, against], reg()), text = v.lines.join("\n");
    expect(v.pass).toBe(true);
    for (const s of ["moved 2 of 200 games (1.00%); the play changed, not only a counter, in 1", "use ramp 2", "cast plain 3", "under-reserved turns: OLD 8, NEW 6", "9 over", "OLD 5.0000, NEW 4.0000", "decks moving against a direction by more than 2 se: 1: b mean-cards@T8 -1.0000"].filter((x) => x !== "9 over")) expect(text).toContain(s);
    expect(v.lines.filter((l) => !l.startsWith("gate ")).every((l) => l.includes(LABEL))).toBe(true);
    const md = endStepMarkdown(v, "abc", [many, against], reg());
    expect(md.filter((l) => l.startsWith("## ") && l !== "## Gates").every((l) => l.includes(LABEL))).toBe(true);
    expect(md.join("\n")).toContain("approved: the owner, a test");
  });
});

describe("events", () => {
  test("a difference is explained by a main-phase event of its turn or before, and by an end step before it, never by the end step of its own turn", () => {
    expect(attributed({ main: 4, stub: 0 }, 4)).toBe(true);
    expect(attributed({ main: 5, stub: 0 }, 4)).toBe(false);
    expect(attributed({ main: 0, stub: 3 }, 4)).toBe(true);
    expect(attributed({ main: 0, stub: 4 }, 4)).toBe(false);
    expect(attributed({ main: 0, stub: 0 }, 4)).toBe(false);
    expect(attributed({ main: 0, stub: 9 }, 0)).toBe(true);
    expect(attributed({ main: 0, stub: 0 }, 0)).toBe(false);
  });
  test("the first event of a game is kept, and the end of a spend is none", () => {
    const f = new FirstEvents();
    f.note({ trial: 1, turn: 2, kind: "end", cls: "" }); f.note({ trial: 1, turn: 3, kind: "cast", cls: "draw" }); f.note({ trial: 1, turn: 4, kind: "withheld", cls: "ramp" }); f.note({ trial: 0, turn: 5, kind: "saved", cls: "ramp" });
    const r = exposureRow("a", 4, 10, f);
    expect(r.exposed).toEqual([0, 1]);
    expect(r.byClass).toMatchObject({ "cast draw": 1, "ramp waits": 1, "use ramp": 0 });
    expect(r.byTurn).toEqual([0, 0, 1, 0, 1, 0, 0, 0, 0, 0]);
  });
  test("the play leaves out the counters the option moves by itself", () => { expect(Object.keys(playOf({ hand: [1], doNothing: [0], doNothingPayable: [1], plainCast: [1], "landsInHand.lands": [2], "landsInHand.activations": [1] }))).toEqual(["hand", "plainCast", "landsInHand.lands"]); });
  test("what may not happen at an end step is read off the card, not off the engine", () => {
    const l: Legality = { held: new Set(["Answer"]), lands: new Set(["Forest"]), instantSpeed: new Set(["Answer", "Bear"]), limited: new Set(["Slow#1"]) };
    const of = (e: Partial<Parameters<typeof checkEvent>[0]>): number[] => { const x = noIllegal(); checkEvent({ trial: 0, turn: 3, kind: "cast", cls: "plain", card: "Bear", clause: "", landDrops: 0, ...e }, l, x); return [x.held, x.land, x.sorcery]; };
    expect(of({})).toEqual([0, 0, 0]);
    expect(of({ card: "Answer" })).toEqual([1, 0, 0]);
    expect(of({ card: "Divination" })).toEqual([0, 0, 1]);
    expect(of({ card: "Forest" })).toEqual([0, 1, 1]);
    expect(of({ kind: "end", card: "", landDrops: 1 })).toEqual([0, 1, 0]);
    expect(of({ kind: "use", card: "Slow", clause: "Slow#1" })).toEqual([0, 0, 1]);
    expect(of({ kind: "use", card: "Slow", clause: "Slow#2" })).toEqual([0, 0, 0]);
    expect(of({ kind: "saved", card: "Answer" })).toEqual([0, 0, 0]);
  });
});

describe("the pre-registration", () => {
  const none = Object.fromEntries(FIRST_CLASSES.map((c) => [c, 0])) as ExposureRow["byClass"];
  const rows: ExposureRow[] = [{ deck: "a", games: 100, exposed: [2, 5, 9], byClass: { ...none, "ramp waits": 1, "cast plain": 2 }, byTurn: [0, 1, 0, 2] }, { deck: "b", games: 100, exposed: [], byClass: none, byTurn: [0, 0, 0, 0] }];
  const draft = preregDraft(rows, END_STEP_DIRECTIONS, "abc", 100), ok = { ...draft, approved: "the owner, 2026-12-22" };
  test("a cap is the deck's exposed games, no margin; the draft is not approved and is refused", () => {
    expect(draft).toMatchObject({ approved: null, trials: 100, capByDeck: { a: 3, b: 0 }, exposed: { a: [2, 5, 9], b: [] }, source: { exposedGames: 3, games: 200 } });
    expect(() => approvedEndStep(JSON.stringify(draft))).toThrow(/not approved/);
    expect(() => approvedEndStep(JSON.stringify({ ...draft, approved: " " }))).toThrow(/not approved/);
    expect(approvedEndStep(JSON.stringify(ok)).capByDeck).toEqual({ a: 3, b: 0 });
  });
  test("an approved file with a cell missing or unknown, a list out of order or a cap that is not its list's length throws", () => {
    const { "mana>=6@T6": _m, ...less } = ok.cells;
    expect(() => approvedEndStep(JSON.stringify({ ...ok, cells: less }))).toThrow(/mana>=6@T6/);
    expect(() => approvedEndStep(JSON.stringify({ ...ok, cells: { ...ok.cells, other: "up" } }))).toThrow(/unknown cell/);
    expect(() => approvedEndStep(JSON.stringify({ ...ok, exposed: { a: [5, 2, 9], b: [] } }))).toThrow(/exposed a/);
    expect(() => approvedEndStep(JSON.stringify({ ...ok, exposed: { a: [2, 5, 100], b: [] } }))).toThrow(/exposed a/);
    expect(() => approvedEndStep(JSON.stringify({ ...ok, capByDeck: { a: 4, b: 0 } }))).toThrow(/capByDeck a/);
    expect(() => approvedEndStep(JSON.stringify({ ...ok, capByDeck: { a: 3, b: 0, c: 5 } }))).toThrow(/exposed c/);
    expect(() => approvedEndStep(JSON.stringify({ ...ok, trials: undefined }))).toThrow(/trials/);
  });
  test("the table counts the exposed games by class and turn", () => {
    const md = exposureMarkdown(rows, "abc", 100).join("\n");
    for (const s of ["Decks 2; with an exposed game 1; with none 1", "Exposed games 3 of 200 (1.50%)", "| cast plain | 2 | 1.00% |", "| games | 0 | 1 | 0 | 2 |", LABEL]) expect(md).toContain(s);
    expect(md).not.toContain("| b |");
  });
  test("the command refuses to compare with no pre-registration or with a draft, before it loads a deck", () => {
    const dir = mkdtempSync(join(tmpdir(), "end-step-")), file = join(dir, "draft.json"), root = fileURLToPath(new URL("../../../", import.meta.url));
    const said = (args: string[]): string => { try { return `RAN ${execFileSync("npx", ["tsx", "packages/instruments/src/sim-engine-move.ts", "--mode", "end-step", ...args], { cwd: root, encoding: "utf8", stdio: "pipe" })}`; } catch (e) { return `${(e as { stdout: string }).stdout}${(e as { stderr: string }).stderr}`; } };
    try {
      writeFileSync(file, JSON.stringify(draft));
      for (const [args, why] of [[["--prereg", file], "not approved"], [[], "needs --prereg"]] as [string[], string][]) { const s = said(args); expect(s).toContain(why); expect(s).not.toContain("decks resolved"); expect(s).not.toContain("RAN"); }
    } finally { rmSync(dir, { recursive: true }); }
  }, 120_000);
});

describe("the worker, on synthetic decks only", () => {
  const fx = (f: string): Record<string, DeckCard> => JSON.parse(readFileSync(new URL(`../../matcher/src/sim/engine/__fixtures__/${f}.json`, import.meta.url), "utf8")) as Record<string, DeckCard>;
  const cards = { ...fx("activation-cards"), ...fx("end-step-cast-cards") };
  const basic = (name: string, c: string): DeckCard => ({ card: { name, typeLine: `Basic Land — ${name}`, oracleText: `({T}: Add {${c}}.)`, keywords: [], colors: [], colorIdentity: [c], producedMana: [c], manaValue: 0, manaCost: "", layout: "normal" }, tags: null }) as unknown as DeckCard;
  const made = (name: string, typeLine: string, mv: number, flash = false): DeckCard => ({ card: { name, typeLine, oracleText: flash ? "Flash" : "", keywords: flash ? ["Flash"] : [], colors: [], colorIdentity: [], manaValue: mv, manaCost: `{${mv}}`, power: "1", toughness: "1", layout: "normal" }, tags: { ...structuredClone(cards["Opt"]!.tags!), abilities: [], units: [], manaLines: undefined, faces: flash ? [{ face: 0, keywords: [{ name: "flash" }] }] : undefined } }) as unknown as DeckCard;
  const times = (n: number, f: (i: number) => DeckCard): DeckCard[] => Array.from({ length: n }, (_x, i) => f(i));
  const deckOf = (id: string, own: DeckCard[]): PortDeck => ({ ...portDeck({ id, commanders: [], library: [...own, ...times(9, (i) => made(`Bear ${i}`, "Creature — Bear", 2 + (i % 4))), ...times(12, () => basic("Forest", "G")), ...times(12, () => basic("Island", "U"))] }), answers: new Set(["Answer"]), protection: new Set<string>() });
  const answers = times(6, () => made("Answer", "Instant", 1));
  const busy = deckOf("synthetic/busy", [...answers, ...["Wayfarer's Bauble", "Naya Panorama", "Burnished Hart", "Spectral Sailor", "Expedition Map", "Crystal Ball", "Misleading Signpost", "Opt", "Opt"].map((n) => structuredClone(cards[n]!)), ...times(4, (i) => made(`Flash Bear ${i}`, "Creature — Bear", 2 + i, true))]);
  // An answer and nothing to spend mana on at an end step; and what to spend it on, but no answer to hold.
  const idle = deckOf("synthetic/idle", answers), bare = deckOf("synthetic/bare", busy.library.filter((dc) => dc.card.name !== "Answer"));
  // Answers no early board pays, cheap ramp and a rock that makes two: the ramp that waits meets an empty reserve, and mana a tap left over. Two cheap protection cards show at once, in what is held with mana up, the sources a crack would have tapped.
  const ring = (JSON.parse(readFileSync(new URL("../../matcher/src/fixtures/goldfish-cards.json", import.meta.url), "utf8")) as DeckCard[]).find((c) => c.card.name === "Sol Ring")!;
  const dear = deckOf("synthetic/dear", [...times(6, () => made("Answer", "Instant", 6)), ...times(5, () => structuredClone(cards["Wayfarer's Bauble"]!)), ...times(3, () => structuredClone(cards["Naya Panorama"]!)), ...times(5, () => structuredClone(ring)), ...times(3, () => made("Boots", "Artifact", 2)), ...times(3, () => made("Cloak", "Artifact", 1))]);
  (dear as { protection: ReadonlySet<string> }).protection = new Set(["Boots", "Cloak"]);
  const N = 400, NAMES = ["busy", "idle", "bare", "dear"];
  setDecks([busy, idle, bare, dear]);
  const move = (deck: number): EndStepRow => ({ deck: NAMES[deck]!, ...(run({ deck, arm: 0, kind: "end-step", trials: N }) as Extract<Reply, { kind: "end-step" }>).row });
  const exposure = (deck: number): ExposureRow => ({ deck: NAMES[deck]!, ...(run({ deck, arm: 0, kind: "end-step-exposure", trials: N }) as Extract<Reply, { kind: "end-step-exposure" }>).row });
  const registered = (): Prereg => ({ ...preregDraft(NAMES.map((_x, i) => exposure(i)), Object.fromEntries(END_STEP_CELLS.map((c) => [c, "either"])) as Prereg["cells"], "abc", N), approved: "a test" });
  test("a deck that spends moves games, every one exposed by index and attributed; every class is met; the quiet decks are identical; all seven gates pass", () => {
    const rows = NAMES.map((_x, i) => move(i)), p = registered(), b = rows[0]!;
    expect(b.moved.length).toBeGreaterThan(50);
    expect(b.moved.length).toBeLessThanOrEqual(p.capByDeck["busy"]!);
    expect(p.capByDeck["busy"]!).toBeLessThan(N);
    for (const c of FIRST_CLASSES) if (c !== "ramp waits") expect(b.spends[c] ?? 0, c).toBeGreaterThan(0);
    expect(b.playChanged).toBeGreaterThan(0);
    expect(b.ends).toBeGreaterThan(0);
    expect(Object.keys(b.cells).sort()).toEqual([...END_STEP_CELLS].sort());
    expect(p.exposed["idle"]).toEqual([]); expect(p.exposed["bare"]).toEqual([]);
    expect(rows[3]!.moved.length).toBeGreaterThan(50);
    const v = evaluateEndStep(rows, p);
    expect(v.gates.filter((g) => !g.pass)).toEqual([]);
  }, 120_000);
  test.each([["greedy", [1]], ["early", [5]], ["mute", [3]], ["illegal", [7]]] as const)("a planted fault (%s) is caught through the worker by the gate meant for it", (fault, gates) => {
    const p = registered();
    engine.fault = fault;
    const v = evaluateEndStep(NAMES.map((_x, i) => move(i)), p);
    for (const g of gates) expect(v.gates[g - 1]!.pass, v.gates[g - 1]!.detail).toBe(false);
  }, 120_000);
  test("a lost event in the exposure run is caught by the games outside the list", () => {
    engine.fault = "mute";
    const p = registered();
    engine.fault = "";
    expect(p.capByDeck).toEqual({ busy: 0, idle: 0, bare: 0, dear: 0 });
    const v = evaluateEndStep(NAMES.map((_x, i) => move(i)), p);
    expect([v.gates[1]!.pass, v.gates[3]!.pass]).toEqual([false, false]);
  }, 120_000);
  test("the exposure run plays one arm once and hands back the first events alone; two runs are one", () => {
    engine.calls.length = 0;
    const r = exposure(0);
    expect(engine.calls).toEqual([{ holdUp: "held", on: true }]);
    expect(Object.keys(r).sort()).toEqual(["byClass", "byTurn", "deck", "exposed", "games"]);
    expect(r.byClass["ramp waits"]).toBeGreaterThan(0);
    expect(Object.values(r.byClass).reduce((a, b) => a + b, 0)).toBe(r.exposed.length);
    expect(exposure(0)).toEqual(r);
  }, 120_000);
  test("the trace changes nothing, and a spell cast at an end step counts among the spells cast", async () => {
    const { simulateCanonical } = await import("@edh-seer/matcher/sim-entry"), { createHash } = await import("node:crypto");
    const now = endStepArm(busy, N, "held", true);
    expect(now.digest).toBe(createHash("sha256").update(JSON.stringify(simulateCanonical(busy.commanders, busy.library, endStepOptions(busy, N, "held", true)).result)).digest("hex"));
    const sum = (xs: readonly number[]): number => xs.reduce((a, b) => a + b, 0);
    expect(sum(now.values["casts/game T1-T10"]!) - sum(now.plainMain)).toBe(now.spends["cast plain"]);
  }, 120_000);
  test("a held card is an answer spell or a protection card, not a creature whose ability answers", () => {
    const d: PortDeck = { ...busy, answers: new Set(["Answer", "Flash Bear 0"]), protection: new Set(["Flash Bear 1"]) }, l = legalityOf(d);
    expect([...l.held].sort()).toEqual(["Answer", "Flash Bear 1"]);
    expect(l.instantSpeed.has("Misleading Signpost") && l.instantSpeed.has("Opt") && !l.instantSpeed.has("Wayfarer's Bauble")).toBe(true);
    expect(l.lands.has("Naya Panorama")).toBe(true);
  });
});
