import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { afterEach, expect, test } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { focusView, type OrbitData } from "@edh-seer/matcher/orbit-data";
import { Constellation } from "../components/Constellation.js";
import { OrbitMap } from "./OrbitMap.js";
import { mapFixture } from "./orbit-map-fixture.js";
import { engineCardsOf, orbitMapModel, pickRoundRobin, WIDTH_STEPS } from "./orbit-map-model.js";
import { specifiersOf } from "./fence.test.js";

afterEach(cleanup);
const DIR = import.meta.dirname;
const strip = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
const shuffled = (d: OrbitData): OrbitData => ({
  ...d, pairs: [...d.pairs].reverse().map((p) => ({ ...p, edges: [...p.edges].reverse() })),
  cards: Object.fromEntries(Object.entries(d.cards).reverse()),
});
const mount = (d: OrbitData, focus = "Cmdr") => render(<OrbitMap data={d} initialFocus={focus} still />);
const text = (id: string) => Number(screen.getByTestId(id).textContent);

test("every drawn line has one glyph, and a model-read plus grammar-read pair is model", () => {
  const { container } = mount(mapFixture());
  const glyphs = [...container.querySelectorAll("[data-read]")].filter((g) => g.closest("svg")?.getAttribute("role") === "group");
  // 18 partners, the picker names at most the map's cap (14 wide, 10 phone)
  const named = text("named-count");
  expect(glyphs).toHaveLength(named);
  expect(container.querySelector('[data-read="model"]')).not.toBeNull();
  expect(container.querySelector('[data-read="unread"]')).not.toBeNull();
});

test("the key's three counts are the focus's edges by mark, and match a DOM count of the drawn lines when every partner is drawn and no pair mixes marks", () => {
  mount(mapFixture());
  expect([text("key-count-grammar"), text("key-count-model"), text("key-count-unread")]).toEqual([32, 1, 1]);
  expect(text("key-count-grammar") + text("key-count-model") + text("key-count-unread")).toBe(text("edge-count"));
  expect(text("edge-count")).toBe(focusView(mapFixture(), "Cmdr").edges);
  cleanup();
  // 7 partners, none of them a mixed pair (a mixed pair's glyph is its least-read edge, while the key counts every edge by its own mark), under the phone's cap: every one is drawn
  const small = mapFixture();
  small.pairs = small.pairs.filter((p) => !/^(Mixed|P(0[5-9]|1\d))$/.test(p.b));
  const { container } = mount(small);
  const edgesOf = (id: string) => small.pairs.find((p) => p.a === "Cmdr" && p.b === id)!.edges.length;
  const glyphs = [...container.querySelectorAll<SVGElement>("svg[role=group] g[data-read]")].filter((g) => g.style.display !== "none");
  expect(glyphs).toHaveLength(text("partner-total"));
  for (const read of ["grammar", "model", "unread"] as const) {
    const dom = glyphs.filter((g) => g.getAttribute("data-read") === read).reduce((n, g) => n + edgesOf(g.getAttribute("data-partner")!), 0);
    expect(dom, read).toBe(text(`key-count-${read}`));
  }
});

test("a count opens the sentences of its edges", () => {
  mount(mapFixture());
  fireEvent.click(screen.getByTestId("key-count-model").closest("button")!);
  expect(screen.getByText("Cmdr token Mixed (model)")).toBeTruthy();
});

test("width depends on the pair's edge count only: a commander pair of 1 is not thicker than another pair of 3", () => {
  const d = mapFixture();
  const m = orbitMapModel(d, "Solo")!;
  expect(m.look.widthOf!("Cmdr")).toBeLessThanOrEqual(m.look.widthOf!("Wide"));
  expect(m.look.widthOf!("Cmdr")).toBe(WIDTH_STEPS[0]);
  expect(m.look.widthOf!("Wide")).toBe(WIDTH_STEPS[2]);
  // the same on the drawn lines
  const { container } = mount(d, "Solo");
  const widths = [...container.querySelectorAll("svg[role=group] line[stroke-width]")].filter((l) => !l.hasAttribute("data-testid")).map((l) => Number(l.getAttribute("stroke-width")));
  expect(widths.sort()).toEqual([WIDTH_STEPS[0], WIDTH_STEPS[2]]);
});

test("the picker names the same cards under shuffled input, within the cap, from the partners, and the unnamed are the rest", () => {
  const d = mapFixture();
  const partnerIds = new Set(focusView(d, "Cmdr").groups.flatMap((g) => g.partners.map((p) => p.id)));
  for (const cap of [10, 14]) {
    const a = orbitMapModel(d, "Cmdr")!.named(cap);
    const b = orbitMapModel(shuffled(d), "Cmdr")!.named(cap);
    expect(b.named).toEqual(a.named);
    expect(new Set(a.named).size).toBe(a.named.length);
    expect(a.named.length).toBeLessThanOrEqual(cap);
    expect(a.named.every((id) => partnerIds.has(id))).toBe(true);
    expect(a.total).toBe(partnerIds.size);
    expect(a.total - a.named.length).toBe([...partnerIds].filter((id) => !a.named.includes(id)).length);
  }
  // round-robin: the first picks are one per group before any group's second
  const groups = focusView(d, "Cmdr").groups;
  expect(pickRoundRobin(groups, 3)).toEqual(groups.map((g) => g.partners[0]!.id));
});

test("the picker's output is the Constellation's pick, at the cap", () => {
  const m = orbitMapModel(mapFixture(), "Cmdr")!;
  expect(m.pick(m.orbit, 10).map(({ p }) => p.card.id)).toEqual(m.named(10).named);
});

test("on plan: absent with no plan; present and off with one; separate numbers; on-plan <= edges", () => {
  mount(mapFixture(false));
  expect(screen.queryByText(/On plan/)).toBeNull();
  expect(screen.queryByTestId("on-plan-count")).toBeNull();
  cleanup();
  mount(mapFixture());
  const chip = screen.getByRole("button", { name: /On plan:/ });
  expect(chip.getAttribute("aria-pressed")).toBe("false");
  expect(screen.getByTestId("chip-on-plan")).not.toBe(screen.getByTestId("chip-edges"));
  expect(text("on-plan-count")).toBeLessThanOrEqual(text("edge-count"));
  fireEvent.click(chip);
  expect(chip.getAttribute("aria-pressed")).toBe("true");
});

test("controls are at least 44 px tall by class and none has a title attribute", () => {
  const { container } = mount(mapFixture());
  expect(container.querySelectorAll("[title]")).toHaveLength(0);
  for (const b of container.querySelectorAll("button")) expect(b.className).toMatch(/min-h-11/);
});

test("the map reads OrbitData only: no score and no pairStrength in the adapter or the renderer", () => {
  for (const f of ["orbit-map-model.ts", "OrbitMap.tsx"]) {
    const src = strip(readFileSync(join(DIR, f), "utf8"));
    expect(src, f).not.toMatch(/\bscore\b/);
    expect(src, f).not.toMatch(/pairStrength/);
  }
});

test("only OrbitMap imports Constellation, within next/", () => {
  const files = readdirSync(DIR).filter((f) => /\.tsx?$/.test(f) && !f.endsWith(".test.ts") && !f.endsWith(".test.tsx"));
  const importers = files.filter((f) => specifiersOf(readFileSync(join(DIR, f), "utf8")).some((s) => /(^|\/)Constellation(\.js)?$/.test(s)));
  // the adapter imports types only
  expect(importers.filter((f) => !/^(OrbitMap\.tsx|orbit-map-model\.ts)$/.test(f))).toEqual([]);
  const value = files.filter((f) => /import\s+(?!type)[^;]*from\s*["'][^"']*\/Constellation(\.js)?["']/.test(readFileSync(join(DIR, f), "utf8")));
  expect(value).toEqual(["OrbitMap.tsx"]);
});

test("the on-plan chip casts a casing on the on-plan lines only once tapped", () => {
  const { container } = mount(mapFixture());
  const shown = () => [...container.querySelectorAll<SVGElement>("[data-testid=constellation-casing]")].filter((c) => c.style.display !== "none").length;
  expect(shown()).toBe(0);
  fireEvent.click(screen.getByRole("button", { name: /On plan:/ }));
  expect(shown()).toBeGreaterThan(0);
});

// ---- Task 2: summary, panels, the drawn count -------------------------------------------------------------------------------------------------------
const phone = (on: boolean) => { window.matchMedia = ((q: string) => ({ matches: on && q.includes("max-width"), media: q, addEventListener() {}, removeEventListener() {} })) as never; };
const longNames = (d: OrbitData): OrbitData => ({ ...d, cards: Object.fromEntries(Object.entries(d.cards).map(([k, c]) => [k, { ...c, name: `${c.name} ${"Long ".repeat(60)}` }])) });
const disc = (container: HTMLElement, id: string) => container.querySelector<SVGElement>(`.constellation-node[data-id="${id}"]`)!;
const summary = () => screen.getByTestId("summary").textContent;

const shownLabels = (container: HTMLElement, focusName: string) =>
  [...container.querySelectorAll<SVGElement>("text.constellation-label")].filter((l) => l.style.display !== "none" && !(l.textContent ?? "").startsWith(focusName)).length;

test("the printed named count is the number of partner names shown, on a phone and on a wide screen", () => {
  for (const narrow of [true, false]) {
    phone(narrow);
    const { container, unmount } = mount(longNames(mapFixture()));
    const named = shownLabels(container, "Cmdr");
    expect(text("named-count"), narrow ? "phone" : "wide").toBe(named);
    expect(named, narrow ? "phone" : "wide").toBeLessThan(narrow ? 10 : 14);
    expect(text("partner-total") - text("named-count")).toBe(18 - named);
    unmount();
  }
  phone(false);
});

test("the middle card's summary is printed above the map, with the two-steps and farther counts", () => {
  mount(mapFixture(false));
  expect(summary()).toBe("Cmdr: 34 edges with 18 cards.");
  expect(screen.getByRole("button", { name: "1 card is two steps away." })).toBeTruthy();
  expect(screen.getByText("3 cards are more than two steps away.")).toBeTruthy();
});

test("a card with no edges says so, and its group", () => {
  mount(mapFixture(false), "Tax0");
  expect(summary()).toBe("Tax0: 0 edges with the other cards in this deck. Role by design: tax");
});

test("the farther cards are listed in their three groups, not as one list", () => {
  mount(mapFixture(false));
  const far = within(screen.getByRole("group", { name: "Cards more than two steps away" }));
  expect(far.getAllByRole("group").map((g) => g.getAttribute("aria-label"))).toEqual(["Unread", "Role by design", "Read cards"]);
  for (const [heading, name] of [["Role by design", "Tax0"], ["Unread", "Unread0"], ["Read cards", "Read0"]] as const) {
    expect(within(far.getByRole("group", { name: heading })).getByText(name)).toBeTruthy();
  }
});

test("a name in the two-steps list puts that card in the middle", () => {
  mount(mapFixture(false));
  fireEvent.click(screen.getByRole("button", { name: "1 card is two steps away." }));
  fireEvent.click(screen.getByRole("button", { name: "Wide" }));
  expect(summary()).toMatch(/^Wide: /);
});

test("a tap on a partner selects it and does not move; a second tap moves", () => {
  const { container } = mount(mapFixture());
  fireEvent.click(disc(container, "Mixed"));
  const panel = screen.getByRole("region", { name: "Selected card" });
  expect(within(panel).getByRole("heading", { name: "Mixed" })).toBeTruthy();
  expect(summary()).toMatch(/^Cmdr: /);
  fireEvent.click(disc(container, "Mixed"));
  expect(summary()).toMatch(/^Mixed: /);
});

test("the card panel's two buttons: how it works with the middle card, and put it in the middle", () => {
  const { container } = mount(mapFixture());
  fireEvent.click(disc(container, "Mixed"));
  fireEvent.click(screen.getByRole("button", { name: "How it works with Cmdr" }));
  const pair = within(screen.getByRole("region", { name: "Edges between Cmdr and Mixed" }));
  const rows = pair.getAllByRole("listitem");
  expect(rows).toHaveLength(2);
  // each edge: its sentence with its mark beside it, and "on plan" where it is
  expect(rows.map((r) => r.querySelector("[data-read]")!.getAttribute("data-read")).sort()).toEqual(["grammar", "model"]);
  expect(pair.getByText("Cmdr token Mixed (model)")).toBeTruthy();
  expect(pair.queryAllByText("on plan").length).toBeLessThanOrEqual(2);
  fireEvent.click(screen.getByRole("button", { name: "Put Mixed in the middle" }));
  expect(summary()).toMatch(/^Mixed: /);
  expect(screen.queryByRole("region", { name: "Selected card" })).toBeNull();
});

test("the pair panel says on plan only where a plan exists", () => {
  for (const withPlan of [true, false]) {
    const { container, unmount } = mount(mapFixture(withPlan));
    fireEvent.click(disc(container, "P02"));
    fireEvent.click(screen.getByRole("button", { name: "How it works with Cmdr" }));
    const pair = within(screen.getByRole("region", { name: "Edges between Cmdr and P02" }));
    expect(pair.queryAllByText("on plan").length).toBe(withPlan ? 1 : 0);
    unmount();
  }
});

// ---- Review fixes ------------------------------------------------------------------------------------------------------------------------------------
const mainLines = (c: HTMLElement) => [...c.querySelectorAll<SVGLineElement>("svg[role=group] line")].filter((l) => !l.hasAttribute("data-testid") && l.style.display !== "none");

test("the on-plan highlight does not outlive the plan: no dimmed line and no casing once the plan is gone", () => {
  const { container, rerender } = render(<OrbitMap data={mapFixture()} initialFocus="Cmdr" still />);
  fireEvent.click(screen.getByRole("button", { name: /On plan:/ }));
  expect(mainLines(container).some((l) => l.getAttribute("opacity") !== "0.800")).toBe(true);
  rerender(<OrbitMap data={mapFixture(false)} initialFocus="Cmdr" still />);
  expect(screen.queryByRole("button", { name: /On plan:/ })).toBeNull();
  expect(mainLines(container).every((l) => l.getAttribute("opacity") === "0.800")).toBe(true);
  expect([...container.querySelectorAll<SVGElement>("[data-testid=constellation-casing]")].filter((c) => c.style.display !== "none")).toHaveLength(0);
  // and a plan coming back starts with the highlight off
  rerender(<OrbitMap data={mapFixture()} initialFocus="Cmdr" still />);
  expect(screen.getByRole("button", { name: /On plan:/ }).getAttribute("aria-pressed")).toBe("false");
  expect(mainLines(container).every((l) => l.getAttribute("opacity") === "0.800")).toBe(true);
});

test("selecting a card does not change a line's width: a selected 2-edge line is no thicker than a 3-edge one", () => {
  const { container } = mount(mapFixture());
  fireEvent.click(disc(container, "Mixed"));
  const widths = mainLines(container).map((l) => Number(l.getAttribute("stroke-width")));
  expect(widths.length).toBeGreaterThan(3);
  for (const w of widths) expect(WIDTH_STEPS as readonly number[]).toContain(w);
});

test("after a walk, only the lines that touch the new middle card carry a visible glyph", () => {
  const { container } = mount(mapFixture());
  expect([...container.querySelectorAll<SVGElement>("svg[role=group] g[data-read]")].filter((g) => g.style.display !== "none").length).toBeGreaterThan(5);
  fireEvent.click(disc(container, "Mixed"));
  fireEvent.click(disc(container, "Mixed"));
  const shown = [...container.querySelectorAll<SVGElement>("svg[role=group] g[data-read]")].filter((g) => g.style.display !== "none");
  // Mixed's one partner is Cmdr
  expect(shown.map((g) => g.getAttribute("data-partner"))).toEqual(["Cmdr"]);
});

test("a walk to a card with no drawn partners still tells the caller", () => {
  const d = mapFixture();
  const engine = { cards: engineCardsOf(d) };
  const seen: string[][] = [];
  const draw = (focus: string) => {
    const m = orbitMapModel(d, focus)!;
    return <Constellation model={engine} orbit={m.orbit} trail={[]} lit={null} still narrow={false} onTap={() => {}} onHover={() => {}} pick={m.pick} look={m.look} onDrawn={(ids) => seen.push(ids)} />;
  };
  const { rerender } = render(draw("Cmdr"));
  expect(seen.at(-1)!.length).toBeGreaterThan(0);
  rerender(draw("Tax0"));
  expect(seen.at(-1)).toEqual([]);
});
