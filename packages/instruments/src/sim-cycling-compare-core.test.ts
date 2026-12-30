/** `sim-cycling-compare-core.ts` (#1993): who may measure, what a verdict asks, how the pieces of a deck are joined, and that no figure is written where none may be. Made-up rows only. */
import { spawnSync } from "node:child_process";
import { transformSync } from "esbuild";
import { describe, expect, test, vi } from "vitest";
import { about, addGame, ASKS, broke, changeOf, digestKeys, dryMarkdown, dryProblem, EXPECTED, expectedLines, expectedProblem, expectedText, FAULTS, fell, GROUPS, joinDeck, measuresMarkdown, MEASURES, mostMoved, noAllowed, noAsked, noFaults, noJudged, noReasons, NOT_COVERED, openProblem, pass, piecesOf, PLAY, portProblem, refusal, REGISTERED, ranLines, ranOf, reportOf, rose, rulesGates, shareOf, SHARES, shortOf, soundness, type Ask, type CyclingDeck, type Figures, type Group, type Kind, type Measure, type PieceRow, type WholeRow } from "./sim-cycling-compare-core.js";
import { bareFrozen, codeLine, codeOf, filesRun, FROZEN, readRun } from "./sim-cycling-compare-code.js";
import { PORT_MAIN, RULES_SHA } from "./sim-cycling-compare-frozen.js";

// It reads and digests every file that runs, twice for each: slow beside other work.
vi.setConfig({ testTimeout: 60_000 });
const SHA = "a".repeat(64), COMMIT = "b".repeat(40), CODE = "c".repeat(64), now = { code: CODE, derive: 647 };
type Change = Partial<Record<Measure, number>>;
/** A deck with the kinds given, whose games each change by `by`; every check asked. */
const row = (deck: string, kinds: Kind[] = ["land"], by?: Change, over: Partial<CyclingDeck> = {}): CyclingDeck => {
  const figures: Figures = {}, asked = noAsked();
  for (const k of Object.keys(asked) as Ask[]) asked[k] = 1;
  if (by !== undefined) for (const g of ["pooled", "moved", ...kinds] as Group[]) for (let i = 0; i < 40; i++) addGame(figures, g, Object.fromEntries(MEASURES.map((m) => [m, 5 + (i % 3)])) as never, Object.fromEntries(MEASURES.map((m) => [m, 5 + (i % 3) + (by[m] ?? 0) + (i % 2 === 0 ? 0.1 : -0.1)])) as never);
  return { deck, seed: 1, touched: kinds.length === 0 ? [] : [{ name: "Card", kinds }], out: [], rows: PLAY.map((play) => ({ deck, play, games: 40, moved: 10, reasons: { ...noReasons(), "a card is cycled there": 10 }, unexplained: 0, firstUnexplained: [], identical: false, ...(by === undefined ? {} : { figures }) })), faults: noFaults(), asked, allowed: noAllowed(), judged: noJudged(), digests: Object.fromEntries(digestKeys(REGISTERED.trials).map((k) => [k, k])), ms: 1, longest: 1, ...over };
};
const all = (): CyclingDeck[] => [row("precon/A", ["land", "spell", "typed land", "typed spell", "own trigger"]), row("precon/B")];

describe("who may measure", () => {
  test("without the approved rules nothing but a dry run is made", () => {
    expect(RULES_SHA).toMatch(/^[0-9a-f]{64}$/);
    expect(refusal(true, undefined, [], "x", "y")).toBeUndefined();
    expect(refusal(true, SHA, [], undefined, undefined)).toMatch(/measures nothing/);
    expect(refusal(false, undefined, [], undefined, undefined)).toMatch(/no --prereg/);
    expect(refusal(false, SHA, [], undefined, undefined, "")).toMatch(/no rules are approved yet/);
    expect(refusal(false, SHA, [], undefined, undefined)).toMatch(/the rules given have sha256/);
  });
  test("with rules: that very file, the whole run, the port check and the dry pass", () => {
    expect(refusal(false, "d".repeat(64), [], undefined, undefined, SHA)).toMatch(/the rules given have sha256 d/);
    expect(refusal(false, SHA, ["--trials 5"], undefined, undefined, SHA)).toMatch(/only in the registered run .*--trials 5/);
    expect(refusal(false, SHA, [], "why", undefined, SHA)).toBe("R6 does not hold: why");
    expect(refusal(false, SHA, [], undefined, "why", SHA)).toBe("there is no sound dry pass: why");
    expect(refusal(false, SHA, [], undefined, undefined, SHA)).toBeUndefined();
    expect(shortOf({ realDecks: 277, trials: 2000, only: [], skip: [], dirty: false })).toEqual([]);
    expect(shortOf({ realDecks: 3, trials: 5, only: ["a"], skip: ["b"], dirty: true })).toEqual(["--only a", "--skip b", "--trials 5", "a dirty tree", "3 real decks"]);
  });
  const dry = (over: object = {}): string => {
    const decks = Array.from({ length: REGISTERED.decks }, (_, i) => (i === 0 ? { ...all()[0]!, deck: "d0" } : row(`d${i}`)));
    return JSON.stringify({ ...reportOf({ decks, trials: REGISTERED.trials, dry: true, full: true, rules: undefined, port: undefined, commit: COMMIT, code: CODE, derive: 647, rows: "" }).json, ...over });
  };
  test("the dry pass is of this code and DERIVE, whole, passed, and holds four digests a deck", () => {
    expect(dryProblem(dry(), now)).toBeUndefined();
    expect(dryProblem(undefined, now)).toMatch(/no --dry-pass/);
    for (const text of ["{", "{}", "null", dry({ dry: false })]) expect(dryProblem(text, now)).toMatch(/is not the result of a dry run/);
    expect(dryProblem(dry({ commit: "e".repeat(40) }), now)).toBeUndefined();
    expect(dryProblem(dry({ commit: `${COMMIT}-dirty` }), now)).toMatch(/dirty tree/);
    expect(dryProblem(dry({ code: "f" }), now)).toMatch(/other code/);
    expect(dryProblem(dry({ derive: 600 }), now)).toMatch(/DERIVE 600/);
    expect(dryProblem(dry({ trials: 200 }), now)).toMatch(/of 200 games/);
    expect(dryProblem(dry({ decks: [{ deck: "d0" }] }), now)).toMatch(/of 1 decks/);
    expect(dryProblem(dry({ digests: {} }), now)).toMatch(/does not say what the games of 277 decks were/);
    expect(dryProblem(dry({ gates: [{ rule: "R1", pass: false, detail: "" }] }), now)).toBe("it failed: R1");
    expect(dryProblem(dry({ gates: [{ rule: "R1", pass: true, detail: "" }] }), now)).toMatch(/it was not asked/);
  });
  const log = (o: { commit?: string; dirty?: string; code?: string; bank?: string; size?: string; differ?: number; says?: string } = {}): string => [`sim-engine-port: DERIVE_VERSION 647; commit ${o.commit ?? COMMIT.slice(0, 8)}`, `code: git x${o.dirty ?? ""}; sim/engine/legacy.ts sha256 ${"9".repeat(64)}`, codeLine(["a", "b"], o.code ?? CODE), `port: 278 decks resolved (71 OWN, 206 PRE, S-FIX); trials ${o.size ?? "2000"}; workers 4`, `deck-arms same (product and fork): 556; differing: ${o.differ ?? 0}; in the bank but not run: 0; bank commit ${o.bank ?? PORT_MAIN}`, `x; PORT: ${o.says ?? "SAME"}`].join("\n");
  test("the port check is the whole run of this engine against main", () => {
    const at = { code: CODE, derive: 647 };
    expect(portProblem(log(), at)).toBeUndefined();
    expect(portProblem(log({ commit: "1111111" }), at)).toBeUndefined();
    expect([undefined, "x", log({ bank: "1".repeat(40) }), log({ dirty: "-dirty" }), log({ code: "0".repeat(64) }), log({ size: "20" }), log({ differ: 1 }), log({ says: "DIFFERS" })].map((l) => portProblem(l, at) === undefined)).toEqual(Array(8).fill(false));
    expect(portProblem(log(), { ...at, derive: 648 })).toMatch(/DERIVE 647/);
  });
  test("the rules and the port bank may be written after the dry pass and the port check, and a change of any other file refuses both", async () => {
    const files = await filesRun(), held = new Map(files.map((f) => [f, readRun(f)])), of = (file?: string, text?: string): string => codeOf(files, (f) => (f === file ? text! : held.get(f)!)), was = of();
    const asked = (code: string): (string | undefined)[] => [dryProblem(dry({ code: was }), { code, derive: 647 }), portProblem(log({ code: was }), { code, derive: 647 })];
    expect(asked(was)).toEqual([undefined, undefined]);
    // The tool, its port check, the engine, the derive code, and what they read by name.
    for (const f of ["instruments/src/sim-cycling-compare.ts", "instruments/src/sim-cycling-compare-core.ts", "instruments/src/sim-cycling-compare-watch.ts", "instruments/src/sim-cycling-compare-code.ts", "instruments/src/sim-engine-port.ts", "instruments/src/sim-engine-port-worker.ts", "matcher/src/sim/engine/legacy.ts", "matcher/src/sim/engine/tokens.ts", "tagger/src/derive/derive.ts", "data/precons.json"]) expect(files).toContain(`packages/${f}`);
    const others = files.filter((f) => f !== FROZEN);
    expect(others.length).toBeGreaterThan(300);
    expect(others.filter((f) => of(f, `${String(held.get(f))} `) === was)).toEqual([]);
    for (const no of asked(of("packages/matcher/src/sim/engine/legacy.ts", `${String(held.get("packages/matcher/src/sim/engine/legacy.ts"))}// more\n`))) expect(no).toMatch(/^it ran other code/);
    // The two constants, and no other line beside them.
    const frozen = String(held.get(FROZEN)), approved = frozen.replace(RULES_SHA, SHA).replace(PORT_MAIN, "e".repeat(40));
    expect(approved).toContain(SHA);
    expect(asked(of(FROZEN, approved))).toEqual([undefined, undefined]);
    for (const more of [`${frozen}export const X = 1;\n`, `import "./x.js";\n${frozen}`, frozen.replace(`"${RULES_SHA}";`, `"${RULES_SHA}" + "a";`), frozen.replace("*/\nexport", "*/ globalThis.x = 1; /** */\nexport"), frozen.replace("*/\nexport", "*/ globalThis.x = 1;\nexport")]) { expect(more).not.toBe(frozen); expect(bareFrozen(more)).toBe(false); expect(() => of(FROZEN, more)).toThrow(/holds more/); }
  });
  // Of the code without its comments. A name put together at run time is not seen, nor one by which a file of the same name elsewhere is meant.
  test("no module that runs writes out the name of a data file the fingerprint leaves out", async () => {
    const files = await filesRun(), names = (code: string): string[] => [...transformSync(code, { loader: "ts" }).code.matchAll(/["'`](?!https:)([^"'`\n]*[^"'`\n/.][^"'`\n/]*\.(?:json|jsonl|gz|txt|csv|tsv|md))["'`]/g)].map((m) => m[1]!.split("/").at(-1)!);
    expect(names('// "a.json"\nread("./b.json"); f(".txt"); g(`x/c.json.gz`); h("https://d.e/f.json");')).toEqual(["b.json", "c.json.gz"]);
    const held = new Set(files.map((f) => f.split("/").at(-1)!)), found = files.filter((f) => f.endsWith(".ts")).flatMap((f) => names(String(readRun(f)))), left = new Set(found.filter((n) => !held.has(n)));
    expect(found).toEqual(expect.arrayContaining(["precons.json", "otag-semantics.json"]));
    // The frozen report snapshot's own, read by two functions the tool does not call. `.part.json` ends the parts of a run, `decks.json` beside them keeps its cards and says the code they are of, `.ran.json` ends the record of a measured run.
    expect([...left].sort()).toEqual([".part.json", ".ran.json", "decks.json", "frozen-snapshot-fixture.json", "frozen-snapshot-inputs.json.gz"]);
  });
});

test("the sizes of the rules file are the tool's own, all of them and no other", () => {
  const file = ["# Rules", "", ...expectedText(), "", "R7."].join("\n");
  expect(expectedText()).toEqual(["- cards seen by T10, over all games: +0.04 to +0.08", "- lands on the battlefield at T10, over all games: -0.03 to +0.01", "- cards seen by T10, within the moved games: about +1"]);
  expect(expectedProblem(file)).toBeUndefined();
  expect(expectedProblem(file.replace("+0.08", "+0.18"))).toMatch(/^the rules file and the tool state other sizes: the tool alone says .*\+0\.08"; the file alone says .*\+0\.18"$/);
  expect(expectedProblem("# Rules")).toMatch(/the tool alone says "cards seen by T10, within/);
  expect(openProblem(file)).toBeUndefined();
  for (const [text, says] of [["[to be measured]", "[to be measured]"], ["about [N]% of games", "[N]"], ["it is [ to be\nmeasured ] here", "[ to be"], ["it takes TBD more", "TBD"], ["tbd", "tbd"], ["open [ and no end", "[ and no end"]] as const) expect(openProblem(`${file} ${text}`)).toContain(says);
});
test("a measured run that finished is said again by the next, with whether it played the same games", () => {
  const one = { date: "2026-12-30", commit: COMMIT, rules: SHA, digests: "1".repeat(64) };
  expect([ranOf(undefined), ranOf(JSON.stringify([one]))]).toEqual([[], [one]]);
  expect(ranLines([one, { ...one, date: "2026-12-31", digests: "2".repeat(64) }], one.digests)).toEqual([expect.stringMatching(/^already run on 2026-12-30, same digests/), expect.stringMatching(/^already run on 2026-12-31, OTHER digests/)]);
});
test("a check says how much of its questions it answers, in whole percents, in a dry and in a measured report", () => {
  expect([[0, 0], [7, 7], [100, 54], [1000, 999], [1000, 1]].map(([asked, judged]) => shareOf({ asked: asked!, judged: judged! }))).toEqual(["not asked", "all", "54%", "over 99%", "under 1%"]);
  const d = all(); d[0]!.judged.turn = { asked: 60, judged: 30 }; d[1]!.judged.turn = { asked: 40, judged: 24 };
  const dry = reportOf({ decks: d, trials: 40, dry: true, full: false, rules: undefined, port: undefined, commit: COMMIT, code: CODE, derive: 647, rows: "" }), { shares } = dry.json as { shares: Record<keyof typeof SHARES, string> };
  expect(shares.turn).toBe("54%");
  expect(dry.markdown).toContain(`| ${SHARES.turn} | 54% |`);
  const by = { "cards cycled": 1 }, m = reportOf({ decks: [row("precon/A", ["land"], by), row("precon/B", ["land"], by)], trials: 40, dry: false, full: false, rules: SHA, port: undefined, commit: COMMIT, code: CODE, derive: 647, rows: "", shares }, SHA);
  expect([m.markdown, (m.json as { shares: object }).shares]).toEqual([expect.arrayContaining([`| ${SHARES.turn} | 54% |`]), shares]);
});
test("a deck is cut in pieces with none left out, and its faults, counts and figures add up", () => {
  expect(piecesOf(600)).toEqual([{ from: 0, n: 250 }, { from: 250, n: 250 }, { from: 500, n: 100 }]);
  const base = row("precon/A", ["land"], { "cards cycled": 1 }), piece = (from: number, over: Partial<PieceRow> = {}): PieceRow => ({ ...structuredClone(base), from, records: { "greedy on": `r${from}` }, digests: { "greedy on": "x" }, ms: 5, ...over });
  const whole: WholeRow = { deck: "precon/A", digests: { "greedy on": "w" }, records: { "greedy on": ["r0", "r250"] }, faults: noFaults(), ms: 7 }, r = joinDeck(whole, [piece(0), piece(250)]);
  expect([r.rows[0]!.games, r.rows[0]!.moved, r.ms, r.longest, r.faults.product.n, r.digests["greedy on"], r.digests["greedy on from 250"], r.rows[0]!.figures!.pooled!["cards cycled"].n]).toEqual([80, 20, 17, 7, 0, "w", "x", 80]);
  expect(joinDeck(whole, [piece(0), piece(250, { records: { "greedy on": "other" } })]).faults.product.n).toBe(1);
  expect(joinDeck(whole, [piece(0), piece(250, { touched: [] })]).faults.product.n).toBe(1);
});
test("a count that goes by the card cycled is said by its size alone", () => { expect([0, 1, 9, 10, 999, 1000, 54321].map(about)).toEqual(["0", "1 or more", "1 or more", "10 or more", "100 or more", "1,000 or more", "10,000 or more"]); });

describe("the verdict", () => {
  test("each fault fails its own line, and an unexplained game R2", () => {
    expect(soundness(all(), true).filter((g) => !g.pass)).toEqual([]);
    for (const k of Object.keys(FAULTS) as (keyof typeof FAULTS)[]) { const d = all(); broke(d[1]!.faults, k, "here"); expect(soundness(d, true).filter((g) => !g.pass).map((g) => [g.rule.endsWith(FAULTS[k]), g.detail.includes("precon/B (seed 1) here")])).toEqual([[true, true]]); }
    const d = all(); d[0]!.rows[1]!.unexplained = 1;
    expect(soundness(d, true).filter((g) => !g.pass).map((g) => g.rule)).toEqual(["R2 every moved game is explained"]);
  });
  test("every kind is found and every check asked, in a full run alone", () => {
    const d = [row("precon/B")]; d[0]!.asked["spell cycled"] = 0;
    expect(soundness(d, false).every((g) => g.pass)).toBe(true);
    expect(soundness(d, true).filter((g) => !g.pass).map((g) => g.rule)).toEqual(["R3 every kind is in some deck", "R3 every check was asked"]);
    expect(Object.values(ASKS).every((f) => f in FAULTS)).toBe(true);
  });
  const failed = (decks: CyclingDeck[]): string[] => rulesGates(decks).filter((g) => !g.pass).map((g) => g.rule.slice(0, 3));
  test("R4 to R5c", () => {
    const two = (by: Change): CyclingDeck[] => [row("precon/A", ["land"], by), row("precon/B", ["land"], by)];
    expect(failed(two({}))).toEqual([]);
    expect(failed(two({ "cards seen by T8": -1 }))).toEqual(["R4 "]);
    expect(failed(two({ "spells cast by T10": -1 }))).toEqual(["R5a"]);
    expect(failed(two({ "hand at T8": -1 }))).toEqual(["R5b"]);
    expect(failed(two({ "hand at T8": -1, "cards seen by T8": 1 }))).toEqual([]);
    expect(failed(two({ "lands on the battlefield at T8": -1 }))).toEqual(["R5c"]);
    expect(failed([])).toEqual(["R4 ", "R5a", "R5b", "R5c"]);
  });
  test("the smaller error decides a fall and the larger a rise", () => {
    const c = { decks: 5, n: 10, old: 0, now: 0, mean: 0, se: 1, clustered: 3 };
    expect([fell({ ...c, mean: -2.1 }), fell({ ...c, mean: -1.9 }), rose({ ...c, mean: 5.9 }), rose({ ...c, mean: 6.1 })]).toEqual([true, false, false, true]);
    expect(changeOf([{ n: 2, old: 2, now: 4, d: 2, d2: 2 }, { n: 2, old: 0, now: 0, d: 0, d2: 0 }])).toMatchObject({ decks: 2, n: 4, old: 0.5, now: 1, mean: 0.5 });
  });
});

describe("what is written", () => {
  const run = (decks: CyclingDeck[], over: object = {}): Parameters<typeof reportOf>[0] => ({ decks, trials: 40, dry: false, full: false, rules: SHA, port: undefined, commit: COMMIT, code: CODE, derive: 647, rows: "", ...over });
  const FIGURE = /\bhand at|\blife at T10|cards seen by T10|lands on the battlefield at|"figures"|\bse \d/;
  test("a dry run says no figure of play, whatever it was given", () => {
    const { markdown, json } = reportOf(run([row("precon/A", ["land"], { "life at T10": 1 })], { dry: true, rules: undefined, port: "why" }));
    expect(`${markdown.join("\n")}${JSON.stringify(json)}`).not.toMatch(FIGURE);
    expect(markdown.join("\n")).toContain("NOT ASKED R6");
    for (const x of ["when you cycle this card", "whenever you cycle", "{X}"]) expect(NOT_COVERED).toContain(x);
    expect(dryMarkdown(all(), true).join("\n")).toContain(NOT_COVERED);
  });
  test("a measured run whose checks fail says why and no figure; one that holds says them", () => {
    const by = { "cards cycled": 1 }, bad = [row("precon/A", ["land"], by)]; broke(bad[0]!.faults, "replay", "greedy on");
    const r = reportOf(run(bad), SHA);
    expect(r.pass).toBe(false);
    expect(`${r.markdown.join("\n")}${JSON.stringify(r.json)}`).not.toMatch(FIGURE);
    expect(r.markdown.join("\n")).toMatch(/NO FIGURE WAS WRITTEN\. What failed: the instrument none: a measured game/);
    expect(reportOf(run([row("precon/A", ["land"], by)], { port: "why" }), SHA).markdown.join("\n")).toMatch(/NO FIGURE WAS WRITTEN\. What failed: R6/);
    const ok = reportOf(run([row("precon/A", ["land"], by), row("precon/B", ["spell"], {})]), SHA);
    expect([ok.pass, ok.markdown.join("\n")]).toEqual([true, expect.stringMatching(FIGURE)]);
    expect(ok.markdown.join("\n")).toContain("| greedy | pooled | cards cycled | 80 |");
  });
  test("without the frozen rules nothing is written", () => {
    expect(() => reportOf(run([row("precon/A", ["land"], {})]))).toThrow(/without the frozen rules/);
    expect(() => measuresMarkdown([], [], undefined)).toThrow(/without the frozen rules/);
  });
  test("the stated size, the decks that move it most, the cards added, and what is listed", () => {
    const d = [row("precon/A", ["land"], { "cards cycled": 1 }), row("precon/B", ["land"], { "cards cycled": -1 }), row("precon/C", ["land"], { "cards cycled": 2 })];
    expect(mostMoved(d, "greedy", "cards cycled")).toMatchObject({ up: [{ deck: "precon/C" }, { deck: "precon/A" }], down: [{ deck: "precon/B" }] });
    expect(expectedLines(d)).toHaveLength(2 * EXPECTED.length);
    expect(expectedLines(d)[0]).toBe("- greedy, cards seen by T10, over all games: +0.0000, stated +0.04 to +0.08, OUTSIDE");
    pass(d[0]!.allowed, "own", "Card#1", 3);
    expect(dryMarkdown(d, false).join("\n")).toContain("Card#1 (1 or more, 1 decks)");
    expect(GROUPS).toContain("land, alone");
  });
});

test("the tool refuses before anything is read: a figure without rules, --join without --parts, a run of no size", () => {
  const run = (...args: string[]): [number | null, string] => { const r = spawnSync("npx", ["tsx", "packages/instruments/src/sim-cycling-compare.ts", ...args], { cwd: new URL("../../..", import.meta.url), encoding: "utf8" }); return [r.status, `${r.stdout}${r.stderr}`]; };
  expect(run("--dry", "--join")).toEqual([2, expect.stringContaining("--join reads the parts of --parts DIR")]);
  expect(run("--dry", "--trials", "0")).toEqual([2, expect.stringContaining("whole numbers over 0")]);
  // A tree that is not committed is refused for that first.
  expect(run("--allow-dirty", "--only", "calibration/")).toEqual([2, expect.stringContaining("no --prereg")]);
}, 120_000);
