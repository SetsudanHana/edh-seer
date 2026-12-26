/** THE HOOKS OF THE COUNTED-AMOUNTS COMPARISON (`readTrace`, `rawTrace`, `runTrace`, `afterTrace`, `actTrace`, `policyTrace`, `tutorTrace`, `spendTrace`; #1993): they tell what a game did and change nothing of it. Real rows (`__fixtures__`), no model call. */
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { describe, expect, test, vi } from "vitest";
import type { DeckCard } from "../../types.js";
import { legacyCallOf, pairArmOptions, simResultJson } from "../entry.js";
import { countCheck } from "./counts.js";
import { whyLeft } from "./legacy-support.js";
import { EV_CAST, EV_DRAW } from "./events.js";
import { simulateLegacy, type AfterPlay, type CardReading, type LegacyOptions, type RawGame } from "./legacy.js";

vi.setConfig({ testTimeout: 60_000 });
const file = (n: string): Record<string, DeckCard> => JSON.parse(readFileSync(new URL(`./__fixtures__/${n}-cards.json`, import.meta.url), "utf8")) as Record<string, DeckCard>;
const at = (d: DeckCard, manaCost = "{1}", manaValue = 1): DeckCard => ({ ...d, card: { ...d.card, manaCost, manaValue } }) as DeckCard;
const basic = (name: string, c: string): DeckCard => ({ card: { name, typeLine: `Basic Land — ${name}`, oracleText: `({T}: Add {${c}}.)`, keywords: [], colors: [], colorIdentity: [c], producedMana: [c], manaValue: 0, manaCost: "", layout: "normal" }, tags: null }) as unknown as DeckCard;
const chief = { card: { name: "Chief", typeLine: "Legendary Creature — Bear", oracleText: "", keywords: [], colors: [], colorIdentity: ["U", "B", "G"], manaValue: 4, manaCost: "{4}", power: "4", toughness: "4", layout: "normal" }, tags: null } as unknown as DeckCard;
const counted = file("counted"), wheel = file("wheel"), board = file("board-count"), x = file("x-paid"), land = file("land-search"), extra = file("extra-cost"), acts = file("activation"), top = file("clause-library-top");
const own = [at(counted["Temple Bell"]!), counted["Faerie Mastermind"]!, at(counted["Sign in Blood"]!), at(counted["Syphon Mind"]!), at(wheel["Windfall"]!, "{2}", 2), at(wheel["Jace's Archivist"]!), at(wheel["Ancient Excavation"]!, "{2}", 2), at(board["Rishkar's Expertise"]!, "{2}", 2), board["Colossal Dreadmaw"]!, at(x["Stroke of Genius"]!, "{X}{1}", 1), at(x["Pull from Tomorrow"]!, "{X}{1}", 1), land["Myriad Landscape"]!, at(top["Mystical Tutor"]!), at(extra["Diabolic Intent"]!, "{2}", 2), acts["Wayfarer's Bauble"]!, at(wheel["Murder"]!, "{2}", 2)];
const library = [...own, ...own, ...Array.from({ length: 30 }, (_, i) => [basic("Forest", "G"), basic("Swamp", "B"), basic("Island", "U")][i % 3]!)];
const TRIALS = 80, TURNS = 9;
const run = (on: boolean, holdUp: 0 | "held", hooks: Partial<LegacyOptions> = {}): string => {
  const c = legacyCallOf([chief], library, pairArmOptions({ trials: TRIALS, turns: TURNS, answers: new Set(["Murder"]), protection: new Set<string>(), cardsAvailable: "perGame", doNothing: "perGame", heldManaUp: "perGame", landsInHand: "perGame", neverCastable: "perGame", countedAmounts: on }, holdUp));
  return createHash("sha256").update(JSON.stringify(simResultJson(simulateLegacy(c.library, { ...c.options, ...hooks })))).digest("hex");
};
type Trace = Parameters<NonNullable<LegacyOptions["clauseTrace"]>>[0];

describe("the hooks of the comparison", () => {
  for (const on of [false, true]) for (const holdUp of [0, "held"] as const) test(`change nothing of the full result: option ${on ? "on" : "off"}, ${holdUp === 0 ? "greedy" : "hold-up"}`, () => {
    const told = new Set<string>(), tell = (k: string) => (): void => { told.add(k); };
    let read: (() => RawGame) | undefined;
    const sha = run(on, holdUp, { readTrace: tell("read"), rawTrace: (r) => { read = r; }, runTrace: () => { told.add("run"); read!(); }, afterTrace: tell("after"), actTrace: tell("act"), policyTrace: tell("policy"), tutorTrace: tell("tutor"), spendTrace: tell("spend") });
    expect([...told].sort()).toEqual(["act", "after", "policy", "read", "run", "spend", "tutor"]);
    expect(sha).toBe(run(on, holdUp));
  });
  test("the reading says what the option turns on, and which cards wait", () => {
    const read = (on: boolean): Map<string, CardReading> => { let m = new Map<string, CardReading>(), n = 0; run(on, 0, { readTrace: (r) => { n++; m = new Map(r.map((c) => [c.name, c])); } }); expect(n).toBe(1); return m; };
    const off = read(false), on = read(true), of = (m: Map<string, CardReading>, n: string) => m.get(n)!.clauses;
    expect([of(off, "Sign in Blood"), of(on, "Sign in Blood").map((c) => c.steps.map((s) => s.op))]).toEqual([[], [["draw", "lose-life"]]]);
    expect(of(on, "Windfall")[0]).toMatchObject({ kind: "spell", wheel: true, each: true, counts: ["hand", "most-discarded"] });
    expect(of(on, "Rishkar's Expertise")[0]).toMatchObject({ least: true, counts: ["greatest-power"] });
    expect(of(on, "Jace's Archivist")[0]).toMatchObject({ kind: "activated", use: "draw", wheel: true });
    expect(of(on, "Pull from Tomorrow")[0]).toMatchObject({ x: 1 });
    expect(["Windfall", "Ancient Excavation", "Pull from Tomorrow", "Sign in Blood"].map((n) => on.get(n)!.after)).toEqual(["wheel", "loot", "x", undefined]);
    expect(on.get("Rishkar's Expertise")!.least).toBe(true);
    expect([...off.values()].every((r) => r.after === undefined && r.least === undefined)).toBe(true);
    expect([on.get("Chief")!.commander, on.get("Murder")!.held, on.get("Myriad Landscape")!.land]).toEqual([true, true, true]);
    // A clause both arms run the same reads the same.
    expect(of(on, "Diabolic Intent")).toEqual(of(off, "Diabolic Intent"));
  });
  test("a clause is told as it begins and ends, with its steps between, and the zones are the game's", () => {
    let read: (() => RawGame) | undefined, open: string[] = [], runs = 0, last: Trace | undefined;
    run(true, 0, {
      rawTrace: (r) => { read = r; },
      runTrace: (e) => { if (e.when === "begin") open.push(e.clause); else expect(open.pop()).toBe(e.clause); runs++; },
      clauseTrace: (e) => { last = e; if (e.kind === "step") { expect(open.at(-1)).toBe(e.clause); const g = read!(); expect([g.library.length, g.life]).toEqual([e.lib, e.life]); } },
    });
    expect([open, runs > 400, last !== undefined]).toEqual([[], true, true]);
  });
  test("what waited for the turn's other plays is told before it is paid: nothing the turn would cast is payable then", () => {
    const told: AfterPlay[] = [];
    countCheck.on = true;
    try { run(true, 0, { afterTrace: (e) => told.push(e) }); } finally { countCheck.on = false; }
    expect(new Set(told.map((e) => e.how))).toEqual(new Set(["x", "wheel", "loot", "act"]));
    expect(told.some((e) => e.clause !== undefined)).toBe(true);
    for (const e of told) {
      if (e.how !== "act") expect(e.hand.filter((c) => c.kept === undefined && c.now)).toEqual([]);
      expect([e.why !== undefined, e.next.length > 0]).toEqual([e.how === "wheel", e.how === "wheel"]);
    }
    expect(told.flatMap((e) => e.hand).some((c) => c.kept === "held")).toBe(true);
    expect(told.flatMap((e) => e.hand).every((c) => (c.kept === undefined) === (c.left !== undefined))).toBe(true);
  });
  test("a spell the turn could pay for and left says why: refused beside the chosen one in one order of the casts and paid in another, or drawn after the choice", () => {
    // Two Islands among the lands; the blank with no colour is paid first and may take an Island, and then {1}{U}{U} is refused (the board of Mindcrank and Grazilaxx, #1993).
    const blank = (name: string, manaCost: string, manaValue: number): DeckCard => ({ ...chief, card: { ...chief.card, name, typeLine: "Creature — Bear", manaCost, manaValue } }) as DeckCard;
    const times = (n: number, d: DeckCard): DeckCard[] => Array.from({ length: n }, () => d);
    const lib = [...times(18, blank("Plain", "{2}", 2)), ...times(18, blank("Blue", "{1}{U}{U}", 3)), ...times(12, acts["Mind Stone"] ?? at(counted["Temple Bell"]!)), ...times(12, counted["Faerie Mastermind"]!), ...times(14, basic("Island", "U")), ...times(26, basic("Swamp", "B"))];
    const left = new Map<string, number>(), told: AfterPlay[] = [];
    const c = legacyCallOf([chief], lib, pairArmOptions({ trials: 300, turns: 9, answers: new Set<string>(), protection: new Set<string>(), countedAmounts: true }, 0));
    simulateLegacy(c.library, { ...c.options, afterTrace: (e) => told.push(e) });
    for (const e of told) for (const x of e.hand) if (x.now && x.left !== undefined) left.set(`${x.left} ${x.card}`, (left.get(`${x.left} ${x.card}`) ?? 0) + 1);
    expect([left.get("order Plain")! > 0, [...left.keys()].some((k) => k.startsWith("drawn")), [...left.keys()].some((k) => k.startsWith("planned"))]).toEqual([true, true, false]);
  });
  test("with the option off too: a spell is payable after the choice because the turn made more mana, or because the held instant its reserve was for is gone", () => {
    const blank = (name: string, manaCost: string, manaValue: number): DeckCard => ({ ...chief, card: { ...chief.card, name, typeLine: "Creature — Bear", manaCost, manaValue } }) as DeckCard;
    const times = (n: number, d: DeckCard): DeckCard[] => Array.from({ length: n }, () => d), murder = wheel["Murder"]!;
    const left = (lib: DeckCard[], holdUp: 0 | "held"): Record<string, string[]> => {
      const by: Record<string, string[]> = {}, c = legacyCallOf([chief], lib, pairArmOptions({ trials: 300, turns: 9, answers: new Set(["Murder", "Quick"]), protection: new Set<string>() }, holdUp));
      simulateLegacy(c.library, { ...c.options, afterTrace: (e) => { if (!e.late) for (const x of e.hand) if (x.now && x.left !== undefined) (by[x.left] ??= []).push(x.card); } });
      return by;
    };
    // Greed ({B}, pay 2 life: draw a card) finds the Island that {1}{U} wanted, and is asked again.
    const more = left([...times(22, at(acts["Greed"]!)), ...times(30, blank("Blue", "{1}{U}", 2)), ...times(12, blank("Mid", "{3}", 3)), ...times(8, blank("Big", "{7}", 7)), ...times(18, basic("Swamp", "B")), ...times(10, basic("Island", "U"))], 0);
    expect([more["mana"]!.length > 10, more["reserve"], more["planned"], more["refused"]]).toEqual([true, undefined, undefined, undefined]);
    // Nivix Guildmage ({1}{U}{R}: draw a card, then discard a card) throws the held instant away, and the mana kept for it is free.
    const held = [...times(20, at(file("amounts")["Nivix Guildmage"]!, "{2}", 2)), ...times(6, { ...murder, card: { ...murder.card, manaCost: "{3}{B}{B}", manaValue: 5 } } as DeckCard), ...times(28, blank("Mid", "{4}", 4)), ...times(14, basic("Swamp", "B")), ...times(16, basic("Island", "U")), ...times(10, basic("Mountain", "R"))];
    expect([left(held, "held")["reserve"]!.length > 5, left(held, 0)["reserve"]]).toEqual([true, undefined]);
    // Greed finds a cheaper instant: less mana is kept, and the first one never left the hand. That is another cause, and it is told as one.
    const instant = (name: string, manaCost: string, manaValue: number): DeckCard => ({ ...murder, card: { ...murder.card, name, manaCost, manaValue } }) as DeckCard;
    const cheaper = left([...times(20, at(acts["Greed"]!)), ...times(10, instant("Murder", "{3}{B}{B}", 5)), ...times(12, instant("Quick", "{B}", 1)), ...times(24, blank("Mid", "{4}", 4)), ...times(34, basic("Swamp", "B"))], "held");
    expect([cheaper["cheaper"]!.length > 0, cheaper["reserve"], cheaper["refused"]]).toEqual([true, undefined, undefined]);
  });
  test("a spell whose other cost cannot be given up beside the turn's payments is not payable, and an accelerant that wanted a later land says so", () => {
    const blank = (name: string, manaCost: string, manaValue: number): DeckCard => ({ ...chief, card: { ...chief.card, name, typeLine: "Creature — Bear", manaCost, manaValue } }) as DeckCard;
    const times = (n: number, d: DeckCard): DeckCard[] => Array.from({ length: n }, () => d);
    const c = legacyCallOf([chief], [...times(20, at(acts["Greed"]!)), ...times(16, { ...extra["Harrow"]!, card: { ...extra["Harrow"]!.card, manaCost: "{1}{G}", manaValue: 2 } } as DeckCard), ...times(14, { ...extra["Mind Stone"]!, card: { ...extra["Mind Stone"]!.card, manaCost: "{1}{U}", manaValue: 2 } } as DeckCard), ...times(20, blank("Big", "{7}", 7)), ...times(16, basic("Swamp", "B")), ...times(7, basic("Forest", "G")), ...times(6, basic("Island", "U"))], pairArmOptions({ trials: 400, turns: 8, answers: new Set<string>(), protection: new Set<string>() }, 0));
    const left: Record<string, number> = {};
    simulateLegacy(c.library, { ...c.options, afterTrace: (e) => { if (!e.late) for (const x of e.hand) if (x.now) left[`${x.left ?? x.kept} ${x.card}`] = (left[`${x.left ?? x.kept} ${x.card}`] ?? 0) + 1; } });
    expect([left["mana Mind Stone"]! > 0, Object.keys(left).filter((k) => /^(unasked|refused|planned)/.test(k))]).toEqual([true, []]);
  });
  test("a card that was payable at the choice and not cast is told as one, though the turn makes more mana after it", () => {
    // Every card told as "mana" could not be paid for then (`couldPay` says what the check answered).
    const seen: { left: string; couldPay: boolean | undefined }[] = [];
    const greed = Array.from({ length: 22 }, () => at(acts["Greed"]!)), blue = Array.from({ length: 30 }, () => ({ ...chief, card: { ...chief.card, name: "Blue", typeLine: "Creature — Bear", manaCost: "{1}{U}", manaValue: 2 } }) as DeckCard);
    const lib = [...greed, ...blue, ...Array.from({ length: 20 }, () => at(extra["Mind Stone"]!, "{1}{U}", 2)), ...Array.from({ length: 18 }, () => basic("Swamp", "B")), ...Array.from({ length: 10 }, () => basic("Island", "U"))];
    const c = legacyCallOf([chief], lib, pairArmOptions({ trials: 300, turns: 9, answers: new Set<string>(), protection: new Set<string>() }, 0));
    simulateLegacy(c.library, { ...c.options, afterTrace: (e) => { if (!e.late) for (const x of e.hand) if (x.now && x.left !== undefined) seen.push({ left: x.left, couldPay: x.couldPay }); } });
    expect(seen.filter((x) => x.left === "mana").length).toBeGreaterThan(10);
    expect(seen.filter((x) => x.left === "mana" && x.couldPay !== false)).toEqual([]);
    expect(seen.filter((x) => x.left === "drawn" && x.couldPay !== undefined)).toEqual([]);
    const why = (x: Partial<Parameters<typeof whyLeft>[0]>): string => whyLeft({ had: true, said: undefined, couldPay: false, keptLess: false, heldGone: false, moreMana: true, ...x });
    expect([why({}), why({ couldPay: true }), why({ said: "refused" }), why({ said: "refused", couldPay: true }), why({ said: "refused", couldPay: undefined }), why({ moreMana: false }), why({ had: false, couldPay: undefined })]).toEqual(["mana", "payable", "mana", "payable", "refused", "unasked", "drawn"]);
    expect([why({ said: "reserve", keptLess: true, heldGone: true }), why({ said: "reserve", keptLess: true, moreMana: false }), why({ said: "reserve" }), why({ said: "reserve", moreMana: false }), why({ said: "order" }), why({ said: "planned" })]).toEqual(["reserve", "cheaper", "mana", "refused", "order", "planned"]);
  });
  test("a tutor's choice is told with its pool and what it finds, and the draws between are the policy stream's", () => {
    type Tutor = Parameters<NonNullable<LegacyOptions["tutorTrace"]>>[0];
    const told: (Tutor & { at: number })[] = [];
    let draws = 0;
    run(true, 0, { policyTrace: () => { draws++; }, tutorTrace: (e) => told.push({ ...e, at: draws }) });
    expect(told.length).toBeGreaterThan(20);
    for (let i = 0; i < told.length; i += 2) {
      const asked = told[i]!, found = told[i + 1]!;
      if (asked.when !== "asked" || found.when !== "found") throw new Error("out of order");
      if (asked.pool.length > 0) expect(asked.pool).toContain(found.card); else expect(found.card).toBeUndefined();
      expect(found.at - asked.at).toBeLessThanOrEqual(1);
    }
    expect(draws).toBeGreaterThan(0);
  });
  test("the mana told is the mana of the steps the turn's ledger holds, and an X spell's payment comes right before its cast", () => {
    const spent = new Map<string, number>();
    let last = 0, x = 0;
    run(true, 0, {
      spendTrace: (e) => { const k = `${e.trial} ${e.turn}`; spent.set(k, (spent.get(k) ?? 0) + e.mana); last = e.mana; },
      clauseTrace: (e) => { if (e.kind === "emit" && e.event === EV_CAST && e.card === "Stroke of Genius") { x++; expect(last).toBeGreaterThanOrEqual(4); } if (e.kind === "emit" && e.event === EV_DRAW) last = 0; },
      holdTrace: (h) => { expect(spent.get(`${h.trial} ${h.turn}`) ?? 0).toBe(h.steps.reduce((k, s) => k + s.pips.length, 0)); },
    });
    expect(x).toBeGreaterThan(5);
  });
});
