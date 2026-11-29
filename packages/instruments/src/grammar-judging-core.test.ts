import { expect, test } from "vitest";
import { allocateSlots, drawSample, grammarBar, isDispute, summariseAbility, type Verdict } from "./grammar-judging-core.js";

const counts = (gr: number, mr: number, bw: number, br: number) => ({ "grammar-right": gr, "model-right": mr, "both-wrong": bw, "both-right": br });

// THE BAR (#1856): (grammar-right + both-right) / judged, with the 95% Wilson interval; passes at >= 95% with a lower bound >= 90%.
test("285 of 300 passes the bar: 95.0%, lower bound above 90", () => {
  const b = grammarBar(counts(250, 10, 5, 35));
  expect(b).toMatchObject({ judged: 300, correct: 285, pass: true });
  expect(b.rate).toBeCloseTo(95, 5);
  expect(b.lower).toBeGreaterThan(90);
});

test("270 of 300 fails: 90.0%, lower bound below 90", () => {
  const b = grammarBar(counts(240, 20, 10, 30));
  expect(b).toMatchObject({ judged: 300, correct: 270, pass: false });
  expect(b.lower).toBeLessThan(90);
});

test("a high rate with a wide interval still fails, and nothing judged is not a pass", () => {
  expect(grammarBar(counts(19, 1, 0, 0)).pass).toBe(false); // 95% of 20: lower bound far below 90
  expect(grammarBar(counts(0, 0, 0, 0))).toMatchObject({ judged: 0, pass: false });
});

test("a dispute is an uncertain pre-judgement, or any model-right or both-wrong verdict", () => {
  const v = (verdict: Verdict, uncertain = false) => ({ verdict, reason: "r", ...(uncertain ? { uncertain: true } : {}) });
  expect(isDispute(v("grammar-right"))).toBe(false);
  expect(isDispute(v("both-right"))).toBe(false);
  expect(isDispute(v("grammar-right", true))).toBe(true);
  expect(isDispute(v("model-right"))).toBe(true);
  expect(isDispute(v("both-wrong"))).toBe(true);
  expect(isDispute(undefined)).toBe(false);
});

// THE SAMPLE (#1856): large groups take proportional slots, every group of 5 or more at least one.
test("allocateSlots: every group of 5 or more gets a slot, the total is exact, proportions hold", () => {
  const strata = [
    { key: "big", size: 100, min: 1 }, { key: "mid", size: 20, min: 1 }, { key: "tiny5", size: 5, min: 1 },
    { key: "small-pool", size: 75, min: 0 },
  ];
  const slots = allocateSlots(strata, 40);
  expect([...slots.values()].reduce((a, b) => a + b, 0)).toBe(40);
  expect(slots.get("tiny5")).toBeGreaterThanOrEqual(1);
  expect(slots.get("big")!).toBeGreaterThan(slots.get("mid")!);
  expect(slots.get("small-pool")!).toBeGreaterThan(0);
  for (const s of strata) expect(slots.get(s.key)!).toBeLessThanOrEqual(s.size);
});

test("allocateSlots: a pinned minimum is kept even when its share rounds below one", () => {
  const strata = [{ key: "a", size: 1000, min: 0 }, ...Array.from({ length: 10 }, (_, i) => ({ key: `g${i}`, size: 5, min: 1 }))];
  const slots = allocateSlots(strata, 30);
  expect([...slots.values()].reduce((a, b) => a + b, 0)).toBe(30);
  for (let i = 0; i < 10; i++) expect(slots.get(`g${i}`)).toBeGreaterThanOrEqual(1);
});

test("drawSample is reproducible and independent of input order", () => {
  const pool = Array.from({ length: 50 }, (_, i) => ({ id: `c${String(i).padStart(2, "0")}`, group: `g${i % 5}` }));
  const strata = (rows: typeof pool) => {
    const by = new Map<string, typeof pool>();
    for (const r of rows) by.set(r.group, [...(by.get(r.group) ?? []), r]);
    return [...by].map(([key, items]) => ({ key, items, min: 1 }));
  };
  const a = drawSample(strata(pool), 12, 1856, (r) => r.id);
  const b = drawSample(strata([...pool].reverse()), 12, 1856, (r) => r.id);
  expect(a.map((r) => r.id)).toEqual(b.map((r) => r.id));
  expect(a).toHaveLength(12);
  expect(new Set(a.map((r) => r.id)).size).toBe(12);
  expect(drawSample(strata(pool), 12, 1857, (r) => r.id).map((r) => r.id)).not.toEqual(a.map((r) => r.id));
});

test("summariseAbility reads a trigger, its effect and what it emits as one line", () => {
  const line = summariseAbility({
    kind: "triggered",
    trigger: { verbs: ["enters"], subject: { type: "creature", control: "you", token: null } },
    effect: { kind: "draw-card", subject: { control: "you", token: null } },
    amount: "1",
    emits: [{ verb: "draw", subject: { control: "you", token: null } }],
  } as never);
  expect(line).toContain("triggered");
  expect(line).toContain("enters");
  expect(line).toContain("creature");
  expect(line).toContain("draw-card");
  expect(line).toContain("emits draw");
});
