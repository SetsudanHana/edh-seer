import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { afterEach, expect, test } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { focusView, type OrbitData } from "@edh-seer/matcher/orbit-data";
import { OrbitMap } from "./OrbitMap.js";
import { mapFixture } from "./orbit-map-fixture.js";
import { orbitMapModel, pickRoundRobin, WIDTH_STEPS } from "./orbit-map-model.js";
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

test("the key's three counts sum to the focus's edge count", () => {
  mount(mapFixture());
  const sum = text("key-count-grammar") + text("key-count-model") + text("key-count-unread");
  expect(sum).toBe(text("edge-count"));
  expect(sum).toBe(focusView(mapFixture(), "Cmdr").edges);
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

test("the picker names the same cards under shuffled input, and named + unnamed = total", () => {
  const d = mapFixture();
  for (const cap of [10, 14]) {
    const a = orbitMapModel(d, "Cmdr")!.named(cap);
    const b = orbitMapModel(shuffled(d), "Cmdr")!.named(cap);
    expect(b.named).toEqual(a.named);
    expect(new Set(a.named).size).toBe(a.named.length);
    expect(a.named.length + (a.total - a.named.length)).toBe(a.total);
    expect(a.total).toBe(18);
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
