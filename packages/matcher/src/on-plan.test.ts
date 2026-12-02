import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";
import {
  ON_PLAN_MIN, cardPagePlan, commanderPlan, encodePlanPin, isOnPlan, onPlanWeight, pairSummary, parsePlanPin, planKey, reportPlan, tagSummary,
} from "./on-plan.js";
import { reasonAxisWeight } from "./axis.js";
import { reasonTag } from "./matrix-oracle.js";

const plan = (o: Record<string, number>) => new Map(Object.entries(o));
const r = (tag: string, scaling?: string) => ({ tag, ...(scaling ? { scaling } : {}) });

describe("isOnPlan", () => {
  test("the threshold is the module's own 0.25, in at 0.25 and out at 0.2499", () => {
    expect(ON_PLAN_MIN).toBe(0.25);
    expect(isOnPlan(r("dies:creature"), plan({ "dies:creature": 0.25 }))).toBe(true);
    expect(isOnPlan(r("dies:creature"), plan({ "dies:creature": 0.2499 }))).toBe(false);
  });
  test("onPlanWeight is reasonAxisWeight", () => {
    const p = plan({ "dies:creature": 0.7, "enters-graveyard:creature": 0.3 });
    for (const x of [r("dies:creature"), r("fodder:creature"), r("scales:creature", "per-graveyard"), r("ramp-target:land")]) expect(onPlanWeight(x, p)).toBe(reasonAxisWeight(x, p));
  });
  test("a relation family inherits its parent theme's weight", () => {
    expect(onPlanWeight(r("fodder:creature"), plan({ "sacrifice:creature": 0.6 }))).toBe(0.6);
    expect(isOnPlan(r("fodder:creature"), plan({ "enters:creature": 1 }))).toBe(false);
  });
  test("a graveyard-counting scales: reads the graveyard themes, a board count reads the board's", () => {
    const gy = plan({ "enters-graveyard:creature": 0.5 });
    expect(isOnPlan(r("scales:creature", "per-graveyard"), gy)).toBe(true);
    expect(isOnPlan(r("scales:creature"), gy)).toBe(false);
    const board = plan({ "enters:creature": 0.5 });
    expect(isOnPlan(r("scales:creature"), board)).toBe(true);
    expect(isOnPlan(r("scales:creature", "per-graveyard"), board)).toBe(false);
  });
  test("ramp-target, land-condition and prowess stay at 0 whatever the plan holds", () => {
    for (const tag of ["ramp-target:land", "land-condition:land", "prowess:creature"]) expect(isOnPlan(r(tag), plan({ [tag]: 1 }))).toBe(false);
  });
});

describe("pairSummary", () => {
  const p = plan({ "dies:creature": 1, "enters:creature": 0.1 });
  test("edges are the distinct tags, onPlan the on-plan ones, onPlanWeight the max", () => {
    const s = pairSummary([r("dies:creature"), r("dies:creature"), r("enters:creature"), r("tutor:x")], p);
    expect(s).toEqual({ edges: 3, onPlan: 1, onPlanWeight: 1 });
  });
  test("a board and a graveyard scales: on the same class are two tags, and are counted once each", () => {
    const s = pairSummary([r("scales:creature"), r("scales:creature", "per-graveyard")], plan({ "enters-graveyard:creature": 1 }));
    expect(s).toEqual({ edges: 2, onPlan: 1, onPlanWeight: 1 });
  });
  test("tagSummary reads the matrix's spelling and equals the reasons' answer", () => {
    const rs = [r("scales:creature", "per-graveyard"), r("dies:creature")];
    const q = plan({ "dies:creature": 0.4, "enters-graveyard:creature": 0.3 });
    expect(tagSummary(rs.map(planKey), q)).toEqual(pairSummary(rs, q));
    expect(tagSummary(["scales:creature~gy", "dies:creature"], q).onPlan).toBe(2);
  });
  test("onPlan never exceeds edges, and no reasons is 0 of 0", () => {
    expect(pairSummary([], p)).toEqual({ edges: 0, onPlan: 0, onPlanWeight: 0 });
  });
});

describe("the plan, by context", () => {
  const axis = [{ tag: "dies:creature", weight: 0.9 }, { tag: "enters:creature", weight: 0.2 }];
  test("report, no pin: the inferred axis as inferred", () => {
    expect(reportPlan(axis, null)).toEqual(plan({ "dies:creature": 0.9, "enters:creature": 0.2 }));
  });
  test("report, owner pin: exactly the pinned tags at 1, the inferred axis dropped", () => {
    expect(reportPlan(axis, ["enters:creature"])).toEqual(plan({ "enters:creature": 1 }));
  });
  test("report, empty pin: no plan", () => { expect(reportPlan(axis, [])).toBeNull(); });
  test("commander page: its theme tags at 1; ?with= is the union", () => {
    expect(commanderPlan([["a", "b"]])).toEqual(plan({ a: 1, b: 1 }));
    expect(commanderPlan([["a", "b"], ["b", "c"]])).toEqual(plan({ a: 1, b: 1, c: 1 }));
  });
  test("card page: the named commander's plan, none without one", () => {
    expect(cardPagePlan([["a"], ["z"]])).toEqual(plan({ a: 1, z: 1 }));
    expect(cardPagePlan(undefined)).toBeNull();
  });
  test("an own-theme family is never on-plan on a commander page (fixture: a commander's real shape, theme tags with no relation tag; 0 of 3,791 carry one)", () => {
    const p = commanderPlan([["dies:creature", "enters:creature"]]);
    for (const tag of ["tutor:creature", "copies:creature", "doubles:tokens", "meld"]) expect(isOnPlan(r(tag), p)).toBe(false);
  });
});

describe("the pin", () => {
  const known = (t: string) => ["a", "b,c", "d:e,f", "g"].includes(t);
  test("two tags", () => { expect(parsePlanPin("?plan=a,g", known)).toEqual({ pin: ["a", "g"], unknown: [] }); });
  test("a comma inside an encoded tag stays inside it", () => {
    const q = `x=1&${encodePlanPin(["b,c", "d:e,f", "a"])}`;
    expect(q).toContain("b%2Cc");
    expect(parsePlanPin(q, known)).toEqual({ pin: ["b,c", "d:e,f", "a"], unknown: [] });
  });
  test("an unknown tag is ignored and listed", () => {
    expect(parsePlanPin("plan=a,nope,g", known)).toEqual({ pin: ["a", "g"], unknown: ["nope"] });
  });
  test("an empty plan= is a pin of nothing, no plan= at all is no pin", () => {
    expect(parsePlanPin("?plan=", known)).toEqual({ pin: [], unknown: [] });
    expect(parsePlanPin("?commander=x", known)).toEqual({ pin: null, unknown: [] });
  });
  test("a duplicate is kept once; a malformed escape is unknown, not a throw", () => {
    expect(parsePlanPin("plan=a,a", known).pin).toEqual(["a"]);
    expect(parsePlanPin("plan=%E0%A4%A", known)).toEqual({ pin: [], unknown: ["%E0%A4%A"] });
  });
});

test("planKey spells a reason as the matrix does", () => {
  for (const x of [r("scales:creature", "per-graveyard"), r("scales:creature"), r("dies:creature", "per-graveyard"), r("meld")]) expect(planKey(x)).toBe(reasonTag(x));
});

test("on-plan.ts does not import card-strength.ts (nor re-export AXIS_BOOST)", () => {
  const src = readFileSync(new URL("./on-plan.ts", import.meta.url), "utf8");
  expect(src).not.toMatch(/card-strength/);
  expect(src).not.toMatch(/AXIS_BOOST/);
});
