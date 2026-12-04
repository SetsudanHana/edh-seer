import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { focusView, verifiedEdges } from "@edh-seer/matcher/orbit-data";
import { hostedOrbitData } from "./hosted-orbit.js";
import { page, rows, row, SLUG } from "./hosted-orbit-fixture.js";

const edgeOf = (d: ReturnType<typeof hostedOrbitData>, slug: string) => d.pairs.find((p) => p.a === slug || p.b === slug)!.edges[0]!;
const order = (d: ReturnType<typeof hostedOrbitData>) => focusView(d, SLUG).groups.map((g) => g.partners.map((p) => p.id));

describe("edges and marks", () => {
  it("an unread row between two grammar-read cards is an unread edge", () => {
    const d = hostedOrbitData(page({}, [row(1, { unread: true }), row(2)]), SLUG, [row(1, { unread: true }), row(2)], { commander: false });
    expect(edgeOf(d, "partner-01").read).toBe("unread");
    expect(edgeOf(d, "partner-02").read).toBe("grammar");
  });
  it("the edge is the least-read of the page card, the partner and the row", () => {
    const r = [row(1, { read: "model" }), row(2), row(3, { read: "unread" })];
    const d = hostedOrbitData(page({ read: { state: "model-read", clausesRead: 1, clausesTotal: 1 } }, r), SLUG, r, { commander: false });
    expect(edgeOf(d, "partner-01").read).toBe("model");
    expect(edgeOf(d, "partner-02").read).toBe("model");
    expect(edgeOf(d, "partner-03").read).toBe("unread");
    expect(d.cards[SLUG]!.read).toBe("model");
    expect(d.cards["partner-03"]!.read).toBe("unread");
  });
  it("an old record (no read, no onPlan) is all grammar-read with no plan", () => {
    const r = rows(6);
    const d = hostedOrbitData(page({ commander: true, planTags: undefined }, r), SLUG, r, { commander: true });
    expect(d.pairs.flatMap((p) => p.edges).every((e) => e.read === "grammar")).toBe(true);
    expect(d.totals.onPlan).toBeUndefined();
    expect(d.capabilities.plan).toBe(false);
    expect(d.pairs.flatMap((p) => p.edges).some((e) => e.onPlan !== undefined)).toBe(false);
  });
  it("the edge runs from the card that causes the event to the card that waits for it", () => {
    const r = [row(1, { producer: true }), row(2)];
    const d = hostedOrbitData(page({}, r), SLUG, r, { commander: false });
    expect(edgeOf(d, "partner-01")).toMatchObject({ from: "partner-01", to: SLUG });
    expect(edgeOf(d, "partner-02")).toMatchObject({ from: SLUG, to: "partner-02" });
  });
});

describe("plan and capabilities", () => {
  it("a card page carries no on-plan fact, even where a row says so", () => {
    const r = rows(4, () => ({ onPlan: true as const }));
    const d = hostedOrbitData(page({ planTags: ["token"] }, r), SLUG, r, { commander: false });
    expect(d.totals.onPlan).toBeUndefined();
    expect(d.pairs.flatMap((p) => p.edges).some((e) => e.onPlan !== undefined)).toBe(false);
    expect(d.capabilities).toEqual({ walk: "navigate", plan: false, deck: false, repeat: false });
  });
  it("a commander page with planTags has an on-plan flag per edge and a total", () => {
    const r = rows(6, (n) => (n % 2 === 0 ? { onPlan: true as const } : {}));
    const d = hostedOrbitData(page({ commander: true, planTags: ["token"] }, r), SLUG, r, { commander: true });
    expect(d.totals.onPlan).toBe(3);
    expect(d.totals.edges).toBe(6);
    expect(d.pairs.flatMap((p) => p.edges).filter((e) => e.onPlan === true)).toHaveLength(3);
    expect(d.capabilities).toEqual({ walk: "in-place", plan: true, deck: false, repeat: false });
  });
  it("has no deck parts", () => {
    const d = hostedOrbitData(page(), SLUG, rows(3), { commander: false });
    expect(d.threeGroup).toBeUndefined();
    expect(d.readShare).toBeUndefined();
  });
  it("withheld is a card page's own more, absent without one, on a commander page, and for rows that are not the page's own", () => {
    const own = rows(3);
    expect(hostedOrbitData(page({ more: 25 }, own), SLUG, own, { commander: false }).totals.withheld).toBe(25);
    expect(hostedOrbitData(page({}, own), SLUG, own, { commander: false }).totals.withheld).toBeUndefined();
    expect(hostedOrbitData(page({ more: 25, commander: true }, own), SLUG, own, { commander: true }).totals.withheld).toBeUndefined();
    expect(hostedOrbitData(page({ more: 25 }, own), SLUG, rows(3), { commander: false }).totals.withheld).toBeUndefined();
  });
  it("a commander pair's page has no plan: no chip, no second count, whatever the halves said", () => {
    const r = rows(6, () => ({ onPlan: true as const }));
    const d = hostedOrbitData(page({ commander: true, planTags: ["token"] }, r), SLUG, r, { commander: true, pair: { slug: "tymna", name: "Tymna", artCrop: null } });
    expect(d.totals.onPlan).toBeUndefined();
    expect(d.capabilities.plan).toBe(false);
    expect(d.pairs.flatMap((p) => p.edges).some((e) => e.onPlan !== undefined)).toBe(false);
  });
});

describe("edge counts and the picked pair", () => {
  it("a card-page row's `edges` is the pair's verified edge count: the row's own sentence is shown, the others are counted and unseen, with no read", () => {
    const r = [row(1, { edges: 3, unread: true, read: "model" }), row(2)];
    const d = hostedOrbitData(page({}, r), SLUG, r, { commander: false });
    const pair = d.pairs.find((p) => p.b === "partner-01" || p.a === "partner-01")!;
    expect(pair.edges).toHaveLength(1);
    expect(pair.edges[0]).toMatchObject({ text: r[0]!.reason, read: "unread" });
    expect(pair.unseen).toBe(2);
    expect(verifiedEdges(pair)).toBe(3);
    expect(d.pairs.find((p) => p.b === "partner-02" || p.a === "partner-02")!.unseen).toBeUndefined();
    expect(d.totals.edges).toBe(4);
    expect(focusView(d, SLUG).edges).toBe(4);
  });
  it("a commander-list row has no `edges`: one edge per row", () => {
    const r = rows(4);
    const d = hostedOrbitData(page({ commander: true }, r), SLUG, r, { commander: true });
    expect(d.pairs.every((p) => p.edges.length === 1)).toBe(true);
  });
  it("the picked pair's line is drawn but counted in no edge total, verified total or card count", () => {
    const r = rows(6);
    const d = hostedOrbitData(page({ commander: true }, r), SLUG, r, { commander: true, pair: { slug: "tymna", name: "Tymna", artCrop: null } });
    const lead = d.pairs.find((p) => p.a === "tymna" || p.b === "tymna")!;
    expect(lead.edges.map((e) => e.lead)).toEqual([true]);
    expect(d.totals.edges).toBe(6);
    const fv = focusView(d, SLUG);
    expect(fv.edges).toBe(6);
    expect(fv.partners.cards).toBe(6);
    expect(fv.groups[0]!.partners.map((p) => p.id)).toEqual(["tymna"]);
  });
  it("a picked partner who also has verified rows keeps them: only the pairing edge is left out of the counts", () => {
    const r = [...rows(4), row(9, { name: "Tymna", slug: "tymna", event: "dies|creature|-|-" })];
    const d = hostedOrbitData(page({ commander: true }, r), SLUG, r, { commander: true, pair: { slug: "tymna", name: "Tymna", artCrop: null } });
    const t = d.pairs.find((p) => p.a === "tymna" || p.b === "tymna")!;
    expect(t.edges.map((e) => e.lead === true)).toEqual([true, false]);
    expect(d.totals.edges).toBe(5);
    const fv = focusView(d, SLUG);
    expect(fv.edges).toBe(5);
    expect(fv.partners.cards).toBe(5);
  });
  it("inside a group, equal edge counts take the name-index position, not the alphabet", () => {
    const r = [row(0, { pos: 30 }), row(3, { pos: 10 }), row(6, { pos: 20 })];
    const d = hostedOrbitData(page({}, r), SLUG, r, { commander: false });
    expect(focusView(d, SLUG).groups[0]!.partners.map((p) => p.id)).toEqual(["partner-03", "partner-06", "partner-00"]);
  });
});

describe("groups and the picker's order", () => {
  it("groups are the events in the page's order, with the pair first and in its own colour", () => {
    const d = hostedOrbitData(page(), SLUG, rows(6), { commander: true, pair: { slug: "tymna", name: "Tymna", artCrop: null } });
    expect(d.groups.map((g) => g.key)).toEqual(["pair", "enters|creature|-|-", "dies|creature|-|-", "create-token|creature|goblin|t"]);
    expect(d.groups[0]!.hue).toBe("var(--accent)");
    expect(new Set(d.groups.slice(1).map((g) => g.hue)).size).toBe(3);
    expect(d.cards["tymna"]).toBeDefined();
    expect(focusView(d, SLUG).groups[0]!.key).toBe("pair");
  });
  it("the order inside a group does not depend on the rows' order or their score", () => {
    const base = rows(20);
    const d1 = hostedOrbitData(page({}, base), SLUG, base, { commander: false });
    // the rows of each event reversed and re-scored; the events keep the order they first appear in, which is the page's order of groups
    const events = [...new Set(base.map((r) => r.event))];
    const shuffled = events.flatMap((e) => base.filter((r) => r.event === e).reverse()).map((r, i) => ({ ...r, score: i * 7 % 5 }));
    const d2 = hostedOrbitData(page({}, shuffled), SLUG, shuffled, { commander: false });
    expect(order(d2)).toEqual(order(d1));
    // names break the tie, as the deck map's tie-break does
    for (const g of order(d1)) expect(g).toEqual([...g].sort());
  });
});

it("reads no score and no pairStrength (comments stripped)", () => {
  const src = readFileSync(join(import.meta.dirname, "hosted-orbit.ts"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
  expect(src).not.toMatch(/\bscore\b/);
  expect(src).not.toMatch(/pairStrength/);
});
