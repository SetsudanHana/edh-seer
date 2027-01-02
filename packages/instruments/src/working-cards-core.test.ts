import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";
import type { DeckCard } from "@edh-seer/matcher/types";
import { handUseOf } from "@edh-seer/matcher/sim-cycling";
import { COUNT_KEYS, JOBS, clausesOf, compareToSnapshot, count, cyclingRun, emptyDeck, firedSummary, indexList, jobClauses, listProblems, noCounts, snapshotProblems, stateOf, stepsDo, sumDecks, textHash, unlisted, type CardRun, type JobClause, type ListRow, type WorkingSnapshot } from "./working-cards-core.js";
import { movedChange } from "./sim-engine-move-core.js";

const snap = JSON.parse(readFileSync(new URL("../working-cards.json", import.meta.url), "utf8")) as WorkingSnapshot;
const banked = JSON.parse(readFileSync(new URL("../working-cards-list.json", import.meta.url), "utf8")) as ListRow[];

/** A made-up card: one unit per line of text. */
const card = (name: string, text: string, units: object[], abilities: object[] = [], typeLine = "Artifact", keywords: string[] = []): DeckCard =>
  ({ card: { name, oracleText: text, typeLine, keywords }, tags: { abilities, units } }) as unknown as DeckCard;
const read = { complete: true, unread: [] }, unread = (...why: string[]): object => ({ complete: false, unread: why });
const draw = (extra: object = {}): object => ({ op: "draw", amount: { fixed: 1 }, ...extra });
const jobsOf = (dc: DeckCard, rows: ListRow[] = []): [string, number, string, boolean][] => jobClauses(dc, indexList(rows)).map((c) => [c.job, c.clause, c.cls, c.read]);
const drawer = card("Test Tome", "{2}, {T}: Draw a card.", [{ clause: 1, kind: "activated", cost: { mana: "{2}", tap: true }, steps: [draw()], read }]);

describe("which card has a job, and what it waits for", () => {
  test("a clause that reads: the form decides", () => {
    expect(jobsOf(drawer)).toEqual([["draw", 1, "a", true]]);
    expect(jobsOf(card("Gift", "Draw a card.", [{ clause: 1, kind: "spell", steps: [draw({ who: "each-opponent" })], read }]))).toEqual([]);
    const maker = (subject: object) => card("Maker", "Create a token.", [{ clause: 1, kind: "spell", steps: [{ op: "create", abilities: [0] }], read }], [{ emits: [{ verb: "create-token", subject }] }]);
    expect(jobsOf(maker({ type: "artifact", subtype: "treasure" }))).toEqual([["treasure", 1, "a", true]]);
    expect(jobsOf(maker({ type: ["artifact", "creature"], subtype: "thopter" }))).toEqual([["tokens", 1, "a", true]]);
    expect(jobsOf(maker({ type: "artifact", subtype: "food" }))).toEqual([["clueFood", 1, "a", true]]);
    const fetch = (to: string | undefined) => card("Fetch", "Search.", [{ clause: 1, kind: "spell", steps: [{ op: "search", abilities: [0] }, { op: "put", ...(to ? { to } : {}) }], read }], [{ effect: { subject: { type: "land" } } }]);
    expect(jobsOf(fetch(undefined))).toEqual([["ramp", 1, "a", true]]);
    expect(jobsOf(fetch("hand")), "a land tutor is no ramp, and puts a card into the hand").toEqual([["toHand", 1, "a", true]]);
  });
  test("a half the reading leaves out keeps the job its row names, and no step of the other half does it", () => {
    const land = { type: "land" }, look = { op: "put", from: "library", to: "hand", look: { n: 8, how: "exile", takes: [{ n: 1, of: [land], to: "battlefield" }], rest: "exile" } };
    const augury = (beside: object) => card("Augury", "Exile them.", [{ clause: 1, kind: "spell", steps: [look], read, ...beside }]), rows: ListRow[] = [["Augury", 1, "ramp", "a", ""], ["Augury", 1, "toPlay", "a", ""]];
    expect(jobsOf(augury({ beside: ["free casts"] }), rows)).toEqual([["ramp", 1, "a", true], ["toPlay", 1, "a", false]]);
    expect(jobsOf(augury({}), rows)).toEqual([["ramp", 1, "a", true]]);
    expect(JOBS.filter((j) => stepsDo([look], j))).toEqual(["ramp"]);
    expect(JOBS.filter((j) => stepsDo([{ op: "search" }, { op: "put", to: "battlefield" }], j))).toEqual(["ramp"]);
    expect(JOBS.filter((j) => stepsDo([{ op: "exile", exile: {} }], j))).toEqual(["toPlay"]);
  });
  test("a card of the library into the hand with no draw: a look that takes one, a search to the hand or to the top", () => {
    const one = (steps: object[]) => jobsOf(card("One", "Something.", [{ clause: 1, kind: "spell", steps, read }]));
    const look = (takes: object[]) => one([{ op: "put", from: "library", to: "hand", look: { n: 4, how: "look", takes, rest: "bottom" } }]);
    const hand = [["toHand", 1, "a", true]], ramp = ["ramp", 1, "a", true], land = [{ type: "land" }];
    expect(look([{ n: 1 }])).toEqual(hand);
    expect(look([{ n: 1, of: land }]), "a land to the hand is no ramp").toEqual(hand);
    expect(look([{ n: 1, of: land, to: "battlefield" }, { n: 1, orElse: true }]), "a land onto the battlefield is").toEqual([...hand, ramp]);
    expect(look([{ n: 1, to: "library" }]), "one kept on top").toEqual([]);
    expect(one([{ op: "put", from: "library", to: "hand", look: { n: 5, how: "reveal", split: "theirs", takes: [], rest: "graveyard" } }]), "one of two piles").toEqual(hand);
    expect(one([{ op: "search" }, { op: "shuffle" }, { op: "put", to: "library", position: "top" }])).toEqual(hand);
    expect(one([{ op: "put", from: "graveyard", to: "hand" }]), "a half-read form that names no card").toEqual([]);
    expect(one([{ op: "return", from: "graveyard", to: "hand", target: true, back: { n: 1 } }]), "a card of the graveyard").toEqual(hand);
    expect(one([{ op: "put", from: "graveyard", to: "library", position: "top", back: { n: 1 } }]), "and one put on top, as one searched for").toEqual(hand);
    expect(one([{ op: "search", who: "each-opponent" }, { op: "put", who: "each-opponent", to: "hand" }])).toEqual([]);
    const play = { how: "play", until: "turn" };
    expect(one([{ op: "exile", from: "library", amount: { fixed: 2 }, exile: play }]), "cards exiled for us to play are a job of their own").toEqual([["toPlay", 1, "a", true]]);
    expect(one([{ op: "put", from: "library", to: "hand", look: { n: 3, how: "look", takes: [{ n: 1, to: "exile" }, { n: 1 }], rest: "bottom" }, exile: play }])).toEqual([...hand, ["toPlay", 1, "a", true]]);
    expect(one([{ op: "exile", from: "library" }]), "and one exiled for good is none").toEqual([]);
  });
  test("the class: combat, a death, an opponent, a creature of ours, an aimed sibling of a spell", () => {
    const on = (events: string[], actor: string, text = "Whenever something, draw a card.") => jobsOf(card("On", text, [{ clause: 1, kind: "triggered", trigger: { events, actor }, steps: [draw()], read }]))[0]![2];
    expect(on(["enters"], "you")).toBe("a");
    expect(on(["enters", "attacks"], "you"), "enters or attacks can fire").toBe("a");
    expect(on(["attacks"], "you")).toBe("c");
    expect(on(["dies"], "you")).toBe("b2");
    expect(on(["cast"], "each-opponent")).toBe("d");
    const cost = (subject: object) => jobsOf(card("Altar", "Sacrifice: draw.", [{ clause: 1, kind: "activated", cost: { sacrifice: [{ amount: "1", subject }] }, steps: [draw()], read }]))[0]![2];
    expect(cost({ type: "creature" })).toBe("b1");
    expect(cost({ self: true, type: "creature" }), "a card may sacrifice itself").toBe("a");
    expect(cost({ type: ["artifact", "creature"] }), "an artifact pays").toBe("a");
    const spell = (first: string) => jobsOf(card("Two Lines", `${first}\nDraw a card.`, [{ clause: 1, kind: "spell", steps: [], read: unread("op: other") }, { clause: 2, kind: "spell", steps: [draw()], read }], [], "Instant"))[0]![2];
    expect(spell("Counter target spell.")).toBe("d");
    expect(spell("Exile target card from a graveyard.")).toBe("a");
    expect(spell("Tap target creature you control.")).toBe("a");
    expect(spell("Target player loses 2 life.")).toBe("a");
  });
  test("a clause that does not read: the list decides, and 'none' is no job", () => {
    const dc = card("Riddle", "When you feel like it, draw a card.", [{ clause: 1, kind: "triggered", steps: [draw()], read: unread("cond: trigger") }]);
    const h = textHash(clausesOf(dc)[0]!.key);
    expect(jobsOf(dc)).toEqual([]);
    expect(jobsOf(dc, [["Riddle", 1, "draw", "c", h]])).toEqual([["draw", 1, "c", false]]);
    expect(jobsOf(dc, [["Riddle", 1, "draw", "none", h]])).toEqual([]);
  });
  test("cycling and typecycling are read off the printed keyword line", () => {
    expect(jobsOf(card("Dune", "Cycling {2}", [], [], "Land", ["Cycling"]))).toEqual([["cycling", 1, "a", false]]);
    expect(jobsOf(card("Isle", "Islandcycling {2}", [], [], "Creature", ["Islandcycling", "Typecycling"]))).toEqual([["typecycling", 1, "a", false]]);
    // The segmenter takes "Artifact landcycling" for a rules line (Sojourner's Companion): it is counted all the same.
    expect(jobsOf(card("Companion", "Artifact landcycling {2} ({2}, Discard this card: Search your library for an artifact land card, reveal it, put it into your hand, then shuffle.)", [], [], "Artifact Creature", ["Landcycling", "Typecycling"]))).toEqual([["typecycling", 1, "a", false]]);
    // One that gives cycling to other cards is not cycled itself.
    expect(jobsOf(card("Giver", "Each land card in your hand has cycling {R}.", [], [], "Enchantment"))).toEqual([]);
  });
});

describe("the cycling jobs, as the engine cycles", () => {
  const rows = (dc: DeckCard, faces: object[] = [], extra: object = {}): DeckCard => ({ ...dc, tags: { ...dc.tags, faces, ...extra } }) as unknown as DeckCard;
  const cycler = (text: string, keywords: string[], record: object | undefined, more = ""): DeckCard => rows(card("Dune", `${more}${text}`, [], [], "Creature", keywords), record === undefined ? [] : [{ face: 0, keywords: [record] }]);
  const stateFor = (dc: DeckCard, job: "cycling" | "typecycling", held = false): string | undefined => {
    const x = cyclingRun(dc, jobClauses(dc, indexList([])), { held, runs: () => false, declined: () => false });
    const s = stateOf(x.clauses, job, x.run(job));
    return s === undefined ? undefined : `${s.state}${s.readable ? "" : ", not read"}`;
  };
  test("a card the engine cycles works; one it reads and never cycles is declined; one with no record is not read", () => {
    expect(stateFor(cycler("Cycling {2}", ["Cycling"], { name: "cycling", cost: "{2}" }), "cycling")).toBe("working");
    expect(stateFor(cycler("Cycling {X}{1}{U}", ["Cycling"], { name: "cycling", cost: "{X}{1}{U}" }), "cycling")).toBe("declined");
    expect(stateFor(cycler("Wizardcycling {2}", ["Wizardcycling", "Typecycling"], { name: "cycling", cost: "{2}", finds: { control: "you", token: null, subtype: "wizard" } }), "typecycling")).toBe("declined");
    expect(stateFor(cycler("Cycling {2}", ["Cycling"], undefined), "cycling")).toBe("unread, not read");
  });
  test("another ability used from the hand is no cycling", () => {
    const dc = JSON.parse(readFileSync(new URL("../../matcher/src/sim/engine/__fixtures__/from-hand-cards.json", import.meta.url), "utf8"))["Mnemonic Sphere"] as DeckCard, was = { held: false, runs: () => false, declined: () => false };
    expect(handUseOf(dc)).toBeDefined();
    expect(cyclingRun(dc, [], was).run("cycling").runs(2, "cycling")).toBe(false);
  });
  test("a held answer is cycled only when it finds a land", () => {
    const island = { name: "cycling", cost: "{2}", finds: { control: "you", token: null, subtype: "island" } };
    expect(stateFor(cycler("Islandcycling {2}", ["Islandcycling", "Typecycling"], island), "typecycling", true)).toBe("working");
    expect(stateFor(cycler("Cycling {2}", ["Cycling"], { name: "cycling", cost: "{2}" }), "cycling", true)).toBe("held");
  });
  test("the card's other jobs are as they were, held too", () => {
    const dc = rows(card("Tome", "{2}, {T}: Draw a card.\nIslandcycling {2}", [{ clause: 1, kind: "activated", cost: { mana: "{2}", tap: true }, steps: [draw()], read }], [], "Instant", ["Islandcycling"]), [{ face: 0, keywords: [{ name: "cycling", cost: "{2}", finds: { control: "you", token: null, subtype: "island" } }] }]);
    const x = cyclingRun(dc, jobClauses(dc, indexList([])), { held: true, runs: () => true, declined: () => false });
    expect(x.clauses.find((c) => c.job === "draw")).toEqual({ job: "draw", clause: 1, cls: "a", read: true });
    expect(stateOf(x.clauses, "draw", x.run("draw"))!.state).toBe("held");
  });
});

describe("planted faults in the list", () => {
  const riddle = card("Riddle", "Whenever it rains, draw a card.", [{ clause: 1, kind: "triggered", steps: [draw()], read: unread("cond: trigger") }]);
  const cards = new Map([["Test Tome", drawer], ["Riddle", riddle]]);
  const hash = (dc: DeckCard): string => textHash(clausesOf(dc)[0]!.key);
  const good: ListRow = ["Riddle", 1, "draw", "a", hash(riddle)];
  test("a good list has no problem", () => { expect(listProblems(cards, [good])).toEqual([]); });
  test.each<[string, ListRow[], string]>([
    ["a row for a clause that reads now", [good, ["Test Tome", 1, "draw", "a", hash(drawer)]], "reads now"],
    ["an unread clause with a job and no row", [], "no row says"],
    ["a row whose text changed", [["Riddle", 1, "draw", "a", "00000000"]], "text changed"],
    ["a row for a clause the card has not", [good, ["Riddle", 7, "draw", "a", hash(riddle)]], "no such rules clause"],
    ["a row for a card in no deck", [good, ["Nobody", 1, "draw", "a", "00000000"]], "no deck holds"],
    ["a row twice", [good, good], "listed twice"],
  ])("%s", (_n, rows, say) => { const p = listProblems(cards, rows); expect(p).toHaveLength(1); expect(p[0]).toContain(say); });
  test("the hash covers the cost, and a spell's other lines: either change makes the row stale", () => {
    const act = (cost: string) => card("Engine", `${cost}: Draw a card.`, [{ clause: 1, kind: "activated", steps: [draw()], read: unread("later: counted amount") }]);
    const row: ListRow = ["Engine", 1, "draw", "a", hash(act("{2}"))];
    expect(listProblems(new Map([["Engine", act("{2}")]]), [row])).toEqual([]);
    expect(listProblems(new Map([["Engine", act("Sacrifice a creature")]]), [row])[0]).toContain("text changed");
    const spell = (first: string) => card("Lines", `${first}\nDraw a card.`, [{ clause: 1, kind: "spell", steps: [], read: unread("op: other") }, { clause: 2, kind: "spell", steps: [draw()], read: unread("later: counted amount") }], [], "Instant");
    const second: ListRow = ["Lines", 2, "draw", "a", textHash(clausesOf(spell("You gain 1 life."))[1]!.key)];
    expect(listProblems(new Map([["Lines", spell("You gain 1 life.")]]), [second])).toEqual([]);
    expect(listProblems(new Map([["Lines", spell("Counter target spell.")]]), [second])[0]).toContain("text changed");
  });
  test("an unread clause with no row and no job is named, not hidden", () => {
    const dull = card("Dull", "Whenever it snows, wave.", [{ clause: 1, kind: "triggered", steps: [], read: unread("unit: no step") }]);
    expect(unlisted(new Map([...cards, ["Dull", dull]]), [good])).toEqual([{ card: "Dull", clause: 1, text: "Whenever it snows, wave." }]);
  });
  test("the banked list: sorted, no doubles, known jobs and classes", () => {
    const keys = banked.map((r) => `${r[0]}#${r[1]} ${r[2]}`);
    expect(new Set(keys).size).toBe(keys.length);
    expect(banked.every((r) => (JOBS as readonly string[]).includes(r[2]) && ["a", "b1", "b2", "c", "d", "none"].includes(r[3]) && /^[0-9a-f]{8}$/.test(r[4]))).toBe(true);
    expect(banked.map((r) => r[0])).toEqual(banked.map((r) => r[0]).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0)));
  });
});

describe("the state of a card", () => {
  const run = (o: Partial<{ held: boolean; runs: number[]; declined: number[] }> = {}): CardRun => ({ held: o.held ?? false, runs: (c) => (o.runs ?? []).includes(c), declined: (c) => (o.declined ?? []).includes(c) });
  const cl = (clause: number, cls: JobClause["cls"], read = true): JobClause => ({ job: "draw", clause, cls, read });
  const state = (cs: JobClause[], r: CardRun) => stateOf(cs, "draw", r)?.state;
  test("one state each, held before declined", () => {
    expect(state([], run())).toBeUndefined();
    expect(state([cl(1, "a")], run({ runs: [1] }))).toBe("working");
    expect(state([cl(1, "a")], run({ runs: [1], held: true }))).toBe("held");
    expect(state([cl(1, "a")], run({ declined: [1] }))).toBe("declined");
    expect(state([cl(1, "a")], run())).toBe("refused");
    expect(state([cl(1, "a", false)], run())).toBe("unread");
    expect(state([cl(1, "c")], run({ runs: [1] }))).toBe("combat");
  });
  test("a death trigger that runs and never fires does not make the card work", () => {
    expect(state([cl(1, "b2")], run({ runs: [1] }))).toBe("gone");
    expect(state([cl(1, "a"), cl(2, "b2")], run({ runs: [2] }))).toBe("refused");
  });
  test("a card that gives up a creature of ours works when that cost is paid and its clause runs, and only then", () => {
    expect(stateOf([cl(1, "b1")], "draw", run({ runs: [1] }))).toEqual({ state: "working", readable: true, by: [1] });
    expect(state([cl(1, "b1")], run())).toBe("gone");
    expect(state([cl(1, "b1")], run({ declined: [1] })), "the deck has nothing to give up").toBe("gone");
    expect(state([cl(1, "b2")], run({ runs: [1] })), "a death is still not counted on").toBe("gone");
    expect(state([cl(1, "b1")], run({ runs: [1], held: true }))).toBe("held");
    // Village Rites as the form gives it: the cost on one line, the draw on the other.
    const rites = card("Rites", "As an additional cost to cast this spell, sacrifice a creature.\nDraw two cards.", [{ clause: 1, kind: "spell", additional: { sacrifice: [{ amount: "1", subject: { type: "creature" } }] }, steps: [], read }, { clause: 2, kind: "spell", steps: [draw()], read }], [], "Instant");
    expect(stateOf(jobClauses(rites, indexList([])), "draw", run({ runs: [2] }))).toEqual({ state: "working", readable: true, by: [2] });
  });
  test("counts add up", () => {
    const c = noCounts();
    for (const s of ["working", "declined", "held", "refused", "unread", "gone", "combat", "opponents"] as const) count(c, { state: s, readable: s === "working" });
    expect(c).toEqual({ all: 8, canFire: 5, readable: 1, working: 1, declined: 1, held: 1, gone: 1, combat: 1, opponents: 1 });
  });
});

describe("the snapshot and the verdict", () => {
  const mk = (working: number, all = 10, dv = 1): WorkingSnapshot => { const d = emptyDeck(); d.draw = { ...noCounts(), all, canFire: all, readable: all, working }; return { format: 1, deriveVersion: dv, decks: { x: d }, overall: sumDecks([d]) }; };
  test("the banked snapshot is self-consistent over 277 decks", () => {
    expect(snapshotProblems(snap)).toEqual([]);
    expect(Object.keys(snap.decks)).toHaveLength(277);
    expect(JOBS.every((j) => COUNT_KEYS.every((k) => Number.isInteger(snap.overall[j][k])))).toBe(true);
  });
  test("equal 0; a fall 1; an unbanked rise 1; another moved count 1; a version drift 1; a fall is not hidden by a rise", () => {
    expect(compareToSnapshot(mk(5), mk(5)).exit).toBe(0);
    expect(compareToSnapshot(mk(4), mk(5))).toMatchObject({ exit: 1, message: expect.stringContaining("FELL: draw 5 -> 4") });
    expect(compareToSnapshot(mk(6), mk(5))).toMatchObject({ exit: 1, message: expect.stringContaining("ROSE") });
    expect(compareToSnapshot(mk(5, 11), mk(5))).toMatchObject({ exit: 1, message: expect.stringContaining("moved") });
    expect(compareToSnapshot(mk(5, 10, 2), mk(5)).exit).toBe(1);
    const both = mk(4); both.decks.x!.ramp = { ...noCounts(), all: 9, canFire: 9, working: 9 }; both.overall = sumDecks([both.decks.x!]);
    expect(compareToSnapshot(both, mk(5)).message).toContain("FELL");
  });
  test("a row that does not add up is reported", () => {
    const bad = mk(5); bad.decks.x!.draw.canFire = 3;
    expect(snapshotProblems(bad).length).toBeGreaterThanOrEqual(2);
  });
});

test("the fired share names the working cards that never did their job", () => {
  expect(firedSummary(new Map([["A", { seen: 30, did: 15 }], ["B", { seen: 30, did: 0 }], ["C", { seen: 5, did: 0 }]]))).toEqual({ seen: 65, did: 15, share: 15 / 65, never: ["B"] });
});

describe("the change within the moved games", () => {
  test("a unit that moves one game in four by two: +0.5 pooled, +2 within", () => {
    const r = movedChange([5, 5, 5, 5], [5, 7, 5, 5]);
    expect(r).toMatchObject({ games: 4, moved: 1, share: 0.25, pooled: { mean: 0.5 }, within: { mean: 2 } });
    expect(movedChange([5, 5, 5, 5], [5, 7, 5, 5], [true, true, false, false]).within.mean, "a game that moved elsewhere counts").toBe(1);
  });
  test("a difference in a game not marked moved is refused, and so are unpaired lengths", () => {
    expect(() => movedChange([1, 2], [1, 3], [true, false])).toThrow("game 1");
    expect(() => movedChange([1], [1, 2])).toThrow();
  });
  test("nothing moved: zeros, no NaN", () => { expect(movedChange([1, 2], [1, 2])).toEqual({ games: 2, moved: 0, share: 0, pooled: { mean: 0, se: 0 }, within: { mean: 0, se: 0 } }); });
});
