/** `--mode activations` and `--mode activations-exposure` (#1993, T6): the attribution, the caps, the pre-registration and the gates on hand-made rows, and the worker on small SYNTHETIC decks (basics and a few real cards). No deck of the 277 is read here. */
import { readFileSync } from "node:fs";
import { describe, expect, test, vi } from "vitest";
import { createHash } from "node:crypto";
import { simulateCanonical } from "@edh-seer/matcher/sim-entry";
import type { DeckCard } from "@edh-seer/matcher/types";
import { portDeck, type PortDeck } from "./sim-engine-port-core.js";
import { ACTIVATION_DIRECTIONS, activationsMarkdown, approvedActivations, attributionOf, CELLS_REG, evaluateActivations, exposureMarkdown, exposureRow, isTouched, pairedSumsOf, playOf, preregDraft, SeenTracker, type ActRow, type ExposureRow, type Prereg, type TouchedLike } from "./sim-engine-move-activations-core.js";
import { actArm, actOptions, run, setDecks, touchedOf, type Reply } from "./sim-engine-move-worker.js";

/** Every engine call the worker makes, by the options that decide whether a flag-on game is played. */
const calls = vi.hoisted((): { trials?: number; activations: boolean }[] => []);
vi.mock("@edh-seer/matcher/sim-engine-legacy", async (original) => {
  const real = await original<typeof import("@edh-seer/matcher/sim-engine-legacy")>();
  return { ...real, simulateLegacy: ((library, options) => { calls.push({ trials: options?.trials, activations: options?.activations === true }); return real.simulateLegacy(library, options); }) as typeof real.simulateLegacy };
});

const card = (over: Partial<TouchedLike> = {}): TouchedLike => ({ name: "Bauble", commander: false, uses: ["ramp"], declined: 0, sibling: false, ...over });
const stone = card({ name: "Mind Stone", uses: [], declined: 1 });
const flat = { old: 1, now: 1, paired: { n: 100, sumD: 0, sumD2: 0 } };
const row = (over: Partial<ActRow> = {}): ActRow => ({ deck: "a", arm: "greedy", games: 100, touched: ["Bauble"], moved: 10, strict: 7, loose: 3, unattributed: 0, firstUnattributed: [], digestEqual: false, play: { changed: 6, strict: 5, loose: 1, unattributed: 0, firstUnattributed: [] }, uses: { games: 100, ramp: 5, draw: 0, tutor: 0, minor: 2, declined: 1, minorOnly: 1, gamesUsed: 5, firstTurnSum: 20 }, cells: Object.fromEntries(CELLS_REG.map((id) => [id, flat])), oldMs: 1, newMs: 1, ...over });
const reg = (over: Partial<Prereg> = {}): Prereg => ({ approved: "the owner, a test", cells: ACTIVATION_DIRECTIONS, capTotal: 0.5, capByDeckArm: { "a|greedy": 0.2 }, ...over });
const gate = (rows: ActRow[], p: Prereg = reg()): boolean[] => evaluateActivations(rows, p).gates.map((g) => g.pass);

describe("each gate can fail, and alone", () => {
  test("a clean table passes all five", () => { expect(gate([row()])).toEqual([true, true, true, true, true]); expect(evaluateActivations([row()], reg()).pass).toBe(true); });
  test("one unattributed game fails the attribution gate, and is named", () => {
    const v = evaluateActivations([row({ loose: 2, unattributed: 1, firstUnattributed: [{ trial: 3, turn: 5, check: "hand" }] })], reg());
    expect(v.gates.map((g) => g.pass)).toEqual([false, true, true, true, true]);
    expect(v.lines.join("\n")).toContain("UNATTRIBUTED a [greedy] trial 3 first turn 5 (hand)");
  });
  test("one moved game of a deck with no touched card fails the identity gate, and its cap, which is 0", () => {
    const p = reg({ capByDeckArm: { "a|greedy": 0.2, "b|greedy": 0 } });
    expect(gate([row(), row({ deck: "b", touched: [], moved: 0, strict: 0, loose: 0, digestEqual: true })], p)).toEqual([true, true, true, true, true]);
    expect(gate([row(), row({ deck: "b", touched: [], moved: 1, strict: 1, loose: 0 })], p)).toEqual([true, false, false, true, true]);
  });
  test("a deck with no touched card whose full result differs fails the identity gate though no per-game record moved, and is named", () => {
    const v = evaluateActivations([row(), row({ deck: "b", touched: [], moved: 0, strict: 0, loose: 0, digestEqual: false })], reg({ capByDeckArm: { "a|greedy": 0.2, "b|greedy": 0 } }));
    expect(v.gates.map((g) => g.pass)).toEqual([true, false, true, true, true]);
    expect(v.gates[1]!.detail).toContain("b [greedy] 0, full result differs");
  });
  test("the play-changed share is printed beside the moved share, and an unattributed one is named but gates nothing", () => {
    const rows = [row({ play: { changed: 6, strict: 4, loose: 1, unattributed: 1, firstUnattributed: [{ trial: 8, turn: 6, check: "plainCast" }] } })], v = evaluateActivations(rows, reg());
    expect(v.pass).toBe(true);
    expect(v.lines).toContain("moved 10 of 100 games (10.00%); play changed in 6 (6.00%): strict 4, loose 1, unattributed 1 (reported, not gated)");
    expect(v.lines.join("\n")).toContain("PLAY UNATTRIBUTED a [greedy] trial 8 first turn 6 (plainCast)");
    expect(activationsMarkdown(v, "abc", rows, reg()).join("\n")).toContain("play changed in 6 (6.00%)");
  });
  test("a deck-arm over its own cap, one with no cap and a cap whose deck-arm was not run each fail the cap gate", () => {
    expect(gate([row({ moved: 21, strict: 21, loose: 0 })])).toEqual([true, true, false, true, true]);
    expect(gate([row(), row({ arm: "held" })])).toEqual([true, true, false, true, true]);
    expect(gate([row()], reg({ capByDeckArm: { "a|greedy": 0.2, "a|held": 0.2 } }))).toEqual([true, true, false, true, true]);
  });
  test("the total over its cap fails the total gate", () => { expect(gate([row()], reg({ capTotal: 0.09 }))).toEqual([true, true, true, false, true]); });
  test("a pooled cell against its direction by more than 2 se fails the direction gate; within 2 se, with it, or either way it does not", () => {
    const moved = (id: string, d: number, share: number): ActRow => row({ cells: { ...row().cells, [id]: { old: 0.5, now: 0.5 + (d * share), paired: { n: 100, sumD: d * 100 * share, sumD2: 100 * share } } } });
    expect(gate([moved("mana>=6@T6", -1, 0.1)])[4]).toBe(false);
    expect(gate([moved("mana>=6@T6", 1, 0.1)])[4]).toBe(true);
    expect(gate([moved("mana>=6@T6", -1, 0.02)])[4]).toBe(true);
    expect(gate([moved("doNothing(a)@T8", 1, 0.1)])[4]).toBe(false);
    expect(gate([moved("casts/game T1-T10", -1, 0.3)])[4]).toBe(true);
  });
  test("the paired sums are NEW - OLD, and the table names the approval", () => {
    expect(pairedSumsOf([1, 2, 3], [2, 2, 1])).toEqual({ n: 3, sumD: -1, sumD2: 5 });
    expect(activationsMarkdown(evaluateActivations([row()], reg()), "abc", [row()], reg()).join("\n")).toContain("approved: the owner, a test");
  });
});

describe("attribution", () => {
  test("the play columns are all but the payable-activations count and the do-nothing classes", () => {
    const rec = { hand: [1], mana: [2], doNothing: [0], doNothingPayable: [1], doNothingHeld: [0], plainCast: [1], "landsInHand.lands": [2], "landsInHand.activations": [1], "heldManaUp.answer": [0] };
    expect(Object.keys(playOf(rec))).toEqual(["hand", "mana", "plainCast", "landsInHand.lands", "heldManaUp.answer"]);
  });
  test("strict: a use or a touched card's clause by the turn; loose: a touched card seen by the turn after it; else unattributed; turn 0 reads the whole game", () => {
    const e = { used: 0, ran: 0, seen: 0 };
    expect(attributionOf({ ...e, used: 4 }, 4)).toBe("strict");
    expect(attributionOf({ ...e, ran: 3 }, 4)).toBe("strict");
    expect(attributionOf({ ...e, used: 5, seen: 5 }, 4)).toBe("loose");
    expect(attributionOf({ ...e, used: 6, seen: 6 }, 4)).toBe("unattributed");
    expect(attributionOf(e, 4)).toBe("unattributed");
    expect(attributionOf({ ...e, seen: 9 }, 0)).toBe("loose");
    expect(attributionOf(e, 0)).toBe("unattributed");
  });
});

describe("exposure and the pre-registration", () => {
  test("a card is touched by a use or a clause it gains; one whose activations are all declined is not", () => { expect([card(), stone, card({ uses: [], declined: 1, sibling: true })].map(isTouched)).toEqual([true, false, true]); });
  const seen = (cards: TouchedLike[]): SeenTracker => { const t = new SeenTracker(cards); t.observe(0, 1, new Set(["Forest"]), []); t.observe(0, 4, new Set(["Forest", "Bauble"]), []); t.observe(1, 9, new Set(["Mind Stone"]), []); t.observe(1, 10, new Set(), ["Panorama"]); return t; };
  test("seen in the hand's history, or on the battlefield as a land; a touched commander from the first turn; a declined card never", () => {
    const cards = [card(), stone, card({ name: "Panorama" })];
    expect(exposureRow("a", "greedy", 3, seen(cards), cards)).toMatchObject({ t4: 1, t8: 1, t10: 2, byKind: { any: 2, ramp: 2, draw: 0 }, touched: ["Bauble", "Panorama"], declinedOnly: ["Mind Stone"], commanderTouched: false });
    const cmd = [card({ name: "Shalai", commander: true, uses: ["minor"] })], t = new SeenTracker(cmd);
    t.observe(0, 1, new Set(), []);
    expect(exposureRow("a", "held", 1, t, cmd)).toMatchObject({ t4: 1, commanderTouched: true });
  });
  const ex = (over: Partial<ExposureRow>): ExposureRow => ({ deck: "a", arm: "greedy", games: 1000, t4: 100, t8: 200, t10: 333, byKind: { any: 333, ramp: 333, draw: 0, tutor: 0, minor: 0, sibling: 0 }, touched: ["Bauble"], declinedOnly: [], commanderTouched: false, ...over });
  const rows = [ex({}), ex({ deck: "b", t10: 0, touched: [], declinedOnly: ["Mind Stone"] }), ex({ deck: "c", t10: 1000 })];
  test("a cap is the share plus the margin, at most 1; a deck with no touched card gets 0; the draft is not approved and the mode refuses it", () => {
    const d = preregDraft(rows, ACTIVATION_DIRECTIONS, 1, "abc", 1000);
    expect(d.capByDeckArm).toEqual({ "a|greedy": 0.343, "b|greedy": 0, "c|greedy": 1 });
    expect(d.capTotal).toBeCloseTo(1333 / 3000 + 0.01, 5);
    expect(() => approvedActivations(JSON.stringify(d))).toThrow(/not approved/);
    expect(approvedActivations(JSON.stringify({ ...d, approved: "the owner, 2026-12-22" })).capTotal).toBe(d.capTotal);
  });
  test("both do-nothing classes are registered down", () => { for (const id of CELLS_REG.filter((c) => c.startsWith("doNothing"))) expect(ACTIVATION_DIRECTIONS[id], id).toBe("down"); });
  test("an approved file with a cell missing, an unknown cell or a cap that is no share throws", () => {
    const ok = { ...preregDraft(rows, ACTIVATION_DIRECTIONS, 1, "abc", 1000), approved: "x" };
    const { "mana>=6@T6": _m, ...less } = ok.cells;
    expect(() => approvedActivations(JSON.stringify({ ...ok, cells: less }))).toThrow(/mana>=6@T6/);
    expect(() => approvedActivations(JSON.stringify({ ...ok, cells: { ...ok.cells, other: "up" } }))).toThrow(/unknown cell/);
    expect(() => approvedActivations(JSON.stringify({ ...ok, capByDeckArm: { "a|both": 0.1 } }))).toThrow(/a\|both/);
  });
  test("the table counts the decks with a touched card and those with declined ones only", () => {
    const md = exposureMarkdown(rows, "abc", 1000).join("\n");
    expect(md).toContain("Decks 3; with a touched card 2; with none 1, of which 1 hold only activations the pilot always declines");
    expect(md).not.toContain("| b |");
  });
});

describe("the worker, on synthetic decks only", () => {
  const fx = JSON.parse(readFileSync(new URL("../../matcher/src/sim/engine/__fixtures__/activation-cards.json", import.meta.url), "utf8")) as Record<string, DeckCard>;
  const basic = (name: string, c: string): DeckCard => ({ card: { name, typeLine: `Basic Land — ${name}`, oracleText: `({T}: Add {${c}}.)`, keywords: [], colors: [], colorIdentity: [c], producedMana: [c], manaValue: 0, manaCost: "", layout: "normal" }, tags: null }) as unknown as DeckCard;
  const bear = (i: number): DeckCard => ({ card: { name: `Bear ${i}`, typeLine: "Creature — Bear", oracleText: "", keywords: [], colors: ["G"], colorIdentity: ["G"], manaValue: 2 + (i % 4), manaCost: `{${1 + (i % 4)}}{G}`, power: "2", toughness: "2", layout: "normal" }, tags: null }) as unknown as DeckCard;
  const deckOf = (id: string, names: string[]): PortDeck => portDeck({ id, commanders: [], library: [...names.map((n) => structuredClone(fx[n]!)), ...Array.from({ length: 30 }, () => basic("Forest", "G")), ...Array.from({ length: 10 }, () => basic("Island", "U")), ...Array.from({ length: 20 }, (_, i) => bear(i))] });
  const busy = deckOf("synthetic/busy", ["Wayfarer's Bauble", "Burnished Hart", "Sakura-Tribe Elder", "Expedition Map", "Spectral Sailor", "Crystal Ball", "Naya Panorama", "Mind Stone", "Bonders' Enclave"]);
  const quiet = deckOf("synthetic/quiet", ["Mind Stone", "Commander's Sphere", "Greed", "Evolving Wilds"]);
  setDecks([busy, quiet]);
  const move = (deck: number): Extract<Reply, { kind: "activations" }> => run({ deck, arm: 0, kind: "activations", trials: 120 }) as Extract<Reply, { kind: "activations" }>;
  const exposure = (deck: number): Extract<Reply, { kind: "activations-exposure" }> => run({ deck, arm: 0, kind: "activations-exposure", trials: 120 }) as Extract<Reply, { kind: "activations-exposure" }>;
  test("a deck that uses them moves games, every one attributed and none beyond the exposure; every class is used", () => {
    const m = move(0), e = exposure(0);
    expect(m.rows.map((r) => r.arm)).toEqual(["greedy", "held"]);
    m.rows.forEach((r, i) => {
      expect(r.moved).toBeGreaterThan(20);
      expect(r.moved).toBe(r.strict + r.loose);
      expect(r.unattributed).toBe(0);
      expect(r.moved).toBeLessThanOrEqual(e.rows[i]!.t10 + 1.2);
      for (const k of ["ramp", "draw", "tutor", "minor", "declined"] as const) expect(r.uses[k], k).toBeGreaterThan(0);
      expect(Object.keys(r.cells).sort()).toEqual([...CELLS_REG].sort());
      // Some moved games differ only in a counter, and each changed play is attributed at its own first turn.
      expect(r.play.changed).toBeGreaterThan(0);
      expect(r.play.changed).toBeLessThan(r.moved);
      expect(r.play.strict + r.play.loose).toBe(r.play.changed);
      expect(r.digestEqual).toBe(false);
    });
  }, 120_000);
  test("a deck whose activations are all declined, refused or a fetchland's moves no game and is exposed in none", () => {
    for (const r of move(1).rows) { expect(r.moved).toBe(0); expect(r.play.changed).toBe(0); expect(r.digestEqual).toBe(true); expect(r.touched).toEqual([]); expect(r.uses.declined).toBeGreaterThan(0); }
    for (const r of exposure(1).rows) { expect(r.t10).toBe(0); expect(r.declinedOnly).toEqual(["Commander's Sphere", "Mind Stone"]); }
  }, 120_000);
  test("the exposure mode plays every game with the option OFF; the one flag-on call reads the plans and plays none", () => {
    calls.length = 0;
    exposure(0);
    expect(calls).toEqual([{ trials: 0, activations: true }, { trials: 120, activations: false }, { trials: 120, activations: false }]);
  }, 120_000);
  test("the trace hooks change nothing, and two runs of the exposure are one", () => {
    const cards = touchedOf(busy);
    for (const holdUp of [0, "held"] as const) expect(actArm(busy, 60, holdUp, true, cards).digest).toBe(createHash("sha256").update(JSON.stringify(simulateCanonical(busy.commanders, busy.library, actOptions(busy, 60, holdUp, true)).result)).digest("hex"));
    expect(JSON.stringify(exposure(0))).toBe(JSON.stringify(exposure(0)));
  }, 120_000);
});
