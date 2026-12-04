import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { PeekContext, type PeekApi } from "../components/peek.js";
import { HostedMap } from "./HostedMap.js";
import { OrbitMap } from "./OrbitMap.js";
import { hostedOrbitData } from "./hosted-orbit.js";
import { page, row, rows, SLUG } from "./hosted-orbit-fixture.js";

beforeEach(() => { localStorage.clear(); });
afterEach(() => { cleanup(); localStorage.clear(); });
const disc = (c: HTMLElement, id: string) => c.querySelector<SVGElement>(`.constellation-node[data-id="${id}"]`)!;
const summary = () => screen.getByTestId("summary").textContent;
const still = () => { window.matchMedia = ((q: string) => ({ matches: q.includes("reduced-motion"), media: q, addEventListener() {}, removeEventListener() {} })) as never; };
const normal = () => { window.matchMedia = ((q: string) => ({ matches: false, media: q, addEventListener() {}, removeEventListener() {} })) as never; };
const card = (slug: string, name: string, partners: ReturnType<typeof rows>, extra = {}) => page({ name, ...extra }, partners);
const mount = (slug: string, p: ReturnType<typeof page>, extra: Partial<React.ComponentProps<typeof HostedMap>> = {}) => (
  <MemoryRouter><HostedMap key="m" page={p} slug={slug} rows={p.partners} base="/cards" commander={false} loadPage={async () => null} {...extra} /></MemoryRouter>
);
const named = (slug: string, count: number, tag = slug) => Array.from({ length: count }, (_, i) => row(i, { name: `${tag} ${i}`, slug: `${tag}-${i}` }));

test("a commander page that carries `more` prints no 'more verified'; a card page does", () => {
  const r = rows(8);
  render(<OrbitMap data={hostedOrbitData(page({ more: 9, commander: true }, r), SLUG, r, { commander: true })} initialFocus={SLUG} still />);
  expect(screen.queryByText(/more verified/)).toBeNull();
  cleanup();
  const own = rows(8);
  render(<OrbitMap data={hostedOrbitData(page({ more: 9 }, own), SLUG, own, { commander: false })} initialFocus={SLUG} still />);
  expect(screen.getByTestId("named-count").parentElement!.textContent).toMatch(/9 more verified/);
});

test("a commander page on a pair has no on-plan chip", () => {
  const r = rows(6, () => ({ onPlan: true as const }));
  render(<MemoryRouter><HostedMap page={page({ commander: true, planTags: ["token"] }, r)} slug={SLUG} rows={r} base="/commanders" commander pair={{ slug: "tymna", name: "Tymna", artCrop: null }} /></MemoryRouter>);
  expect(screen.queryByRole("button", { name: /On plan/ })).toBeNull();
  expect(screen.queryByTestId("on-plan-count")).toBeNull();
});

test("the pair panel lists the one sentence and says how many more verified edges the page has no sentence for", () => {
  const r = [row(1, { edges: 3 }), row(2), row(4)];
  const { container } = render(<OrbitMap data={hostedOrbitData(page({}, r), SLUG, r, { commander: false })} initialFocus={SLUG} still />);
  fireEvent.click(disc(container, "partner-01"));
  fireEvent.click(screen.getByRole("button", { name: "How it works with Krenko, Mob Boss" }));
  const pair = within(screen.getByRole("region", { name: "Edges between Krenko, Mob Boss and Partner 01" }));
  expect(pair.getAllByRole("listitem")).toHaveLength(1);
  expect(pair.getByText("2 more verified edges between these two cards; this page carries the sentence for one.")).toBeTruthy();
  expect(summary()).toBe("Krenko, Mob Boss: 5 edges with 3 cards.");
});

test("the picked pair is not counted in the verified total, the named count or the key", () => {
  const r = rows(6);
  const d = hostedOrbitData(page({ commander: true }, r), SLUG, r, { commander: true, pair: { slug: "tymna", name: "Tymna", artCrop: null } });
  const { container } = render(<OrbitMap data={d} initialFocus={SLUG} still />);
  expect(screen.getByTestId("partner-total").textContent).toBe("6");
  expect(Number(screen.getByTestId("named-count").textContent)).toBeLessThanOrEqual(6);
  expect(summary()).toBe("Krenko, Mob Boss: 6 edges with 6 cards.");
  expect(["grammar", "model", "unread"].reduce((n, k) => n + Number(screen.getByTestId(`key-count-${k}`).textContent), 0)).toBe(6);
  expect(disc(container, "tymna")).not.toBeNull();
});

// ---- The route -----------------------------------------------------------------------------------------------------------------------------------
const route = (c: HTMLElement) => c.querySelector("[data-testid=constellation-route]")?.getAttribute("points")?.trim().split(" ").length ?? 0;
const pages = {
  x: card("x", "Page X", named("x", 4)), a: card("a", "Page A", named("a", 4)), y: card("y", "Page Y", named("y", 4)), z: card("z", "Page Z", named("z", 4)),
};

test("coming back to a card the route already passed through cuts the route there: no line from X to Y", async () => {
  still();
  const { container, rerender } = render(mount("x", pages.x));
  for (const k of ["a", "y", "z"] as const) rerender(mount(k, pages[k]));
  rerender(mount("a", pages.a));
  expect(summary()).toMatch(/^Page A: /);
  // the route is X then A: two points, and Y is not on it
  await waitFor(() => expect(route(container)).toBe(2));
  fireEvent.click(screen.getByRole("button", { name: "Back to Page X" }));
  expect(summary()).toMatch(/^Page X: /);
});

test("walking in place to a card the route already holds does not duplicate it", async () => {
  still();
  const loadPage = vi.fn(async () => null);
  const { rerender } = render(mount("x", pages.x, { loadPage }));
  rerender(mount("a", { ...pages.a, partners: [row(1, { name: "Page X", slug: "x" }), ...pages.a.partners] }, { loadPage }));
  const { container } = { container: document.body };
  fireEvent.click(disc(container, "x"));
  fireEvent.click(disc(container, "x"));
  await waitFor(() => expect(summary()).toMatch(/^Page X: /));
  expect(loadPage).not.toHaveBeenCalled();
  // X is where the route began: nothing is behind it, and the page card A, left of it, is not on the route.
  expect(route(container)).toBeLessThanOrEqual(1);
  expect(screen.queryByRole("button", { name: /^Back to/ })).toBeNull();
  normal();
});

test("a double tap on a card the map left, with two pages behind it, walks back along the route: Y is off it and Back goes to X", async () => {
  still();
  const loadPage = vi.fn(async () => null);
  const { container, rerender } = render(mount("x", pages.x, { loadPage }));
  rerender(mount("a", pages.a, { loadPage }));
  rerender(mount("y", { ...pages.y, partners: [row(1, { name: "Page A", slug: "a" }), ...pages.y.partners] }, { loadPage }));
  await waitFor(() => expect(route(container)).toBe(3));
  fireEvent.click(disc(container, "a"));
  fireEvent.click(disc(container, "a"));
  await waitFor(() => expect(summary()).toMatch(/^Page A: /));
  // the route is X then A: no Y on it and no X to Y line
  expect(route(container)).toBe(2);
  expect(loadPage).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Back to Page X" }));
  expect(summary()).toMatch(/^Page X: /);
  normal();
});

const withPartner = (p: ReturnType<typeof page>, slug: string, name: string) => ({ ...p, partners: [row(1, { name, slug }), ...p.partners] });

test("after walking back, a double tap on the page card keeps the whole route: X, A, then Y in the middle, and no X to Y line", async () => {
  still();
  const loadPage = vi.fn(async () => null);
  const { container, rerender } = render(mount("x", pages.x, { loadPage }));
  rerender(mount("a", withPartner(pages.a, "y", "Page Y"), { loadPage }));
  rerender(mount("y", withPartner(pages.y, "a", "Page A"), { loadPage }));
  fireEvent.click(disc(container, "a")); fireEvent.click(disc(container, "a"));
  await waitFor(() => expect(summary()).toMatch(/^Page A: /));
  expect(route(container)).toBe(2);
  fireEvent.click(disc(container, "y")); fireEvent.click(disc(container, "y"));
  await waitFor(() => expect(summary()).toMatch(/^Page Y: /));
  expect(route(container)).toBe(3);
  expect(screen.getByRole("button", { name: "Back to Page A" })).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Back to Page A" }));
  expect(screen.getByRole("button", { name: "Back to Page X" })).toBeTruthy();
  normal();
});

test("after walking back to the first card, a double tap on the page card puts that card on the route and Back returns to it", async () => {
  still();
  const loadPage = vi.fn(async () => null);
  const { container, rerender } = render(mount("x", withPartner(pages.x, "a", "Page A"), { loadPage }));
  rerender(mount("a", withPartner(pages.a, "x", "Page X"), { loadPage }));
  fireEvent.click(disc(container, "x")); fireEvent.click(disc(container, "x"));
  await waitFor(() => expect(summary()).toMatch(/^Page X: /));
  expect(route(container)).toBeLessThanOrEqual(1);
  fireEvent.click(disc(container, "a")); fireEvent.click(disc(container, "a"));
  await waitFor(() => expect(summary()).toMatch(/^Page A: /));
  expect(route(container)).toBe(2);
  fireEvent.click(screen.getByRole("button", { name: "Back to Page X" }));
  expect(summary()).toMatch(/^Page X: /);
  normal();
});

test("following to another page after a walk back puts the card actually in the middle on the route, not the page card", async () => {
  still();
  const loadPage = vi.fn(async () => null);
  const { container, rerender } = render(mount("x", pages.x, { loadPage }));
  rerender(mount("a", withPartner(pages.a, "x", "Page X"), { loadPage }));
  fireEvent.click(disc(container, "x")); fireEvent.click(disc(container, "x"));
  await waitFor(() => expect(summary()).toMatch(/^Page X: /));
  rerender(mount("z", pages.z, { loadPage }));
  expect(summary()).toMatch(/^Page Z: /);
  expect(route(container)).toBe(2);
  expect(screen.getByRole("button", { name: "Back to Page X" })).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Back to Page A" })).toBeNull();
  normal();
});

test("a thin page keeps the map while it holds a route; a fresh thin page draws none", () => {
  still();
  const { container, rerender } = render(mount("x", pages.x));
  rerender(mount("t", card("t", "Thin Page", named("t", 2))));
  expect(container.querySelector("svg[role=group]")).not.toBeNull();
  expect(screen.getByRole("button", { name: "Back to Page X" })).toBeTruthy();
  cleanup();
  const fresh = render(mount("t", card("t", "Thin Page", named("t", 2))));
  expect(fresh.container.querySelector("svg")).toBeNull();
});

// ---- A load that comes back too late -------------------------------------------------------------------------------------------------------------
const fakePeek = () => {
  const calls: string[] = [];
  const api: PeekApi = { stack: [], push: (s) => { calls.push(`push ${s}`); }, back: () => { calls.push("back"); }, close: () => { calls.push("close"); } };
  return { api, calls };
};
const slowMount = (p: ReturnType<typeof page>, slug: string, api: PeekApi, loadPage: () => Promise<ReturnType<typeof page> | null>) => (
  <MemoryRouter><PeekContext.Provider value={api}><HostedMap page={p} slug={slug} rows={p.partners} base="/cards" commander={false} loadPage={loadPage as never} /></PeekContext.Provider></MemoryRouter>
);

test("a load that resolves after the page changed neither walks nor shows the card", async () => {
  still();
  const { api, calls } = fakePeek();
  let arrive!: (p: ReturnType<typeof page>) => void;
  const later = new Promise<ReturnType<typeof page>>((r) => { arrive = r; });
  const { container, rerender } = render(slowMount(pages.x, "x", api, () => later));
  fireEvent.click(disc(container, "x-0"));
  fireEvent.click(disc(container, "x-0"));
  rerender(slowMount(pages.y, "y", api, () => later));
  calls.length = 0;
  arrive(card("x-0", "X Zero", named("q", 3)));
  await new Promise((r) => setTimeout(r, 20));
  expect(summary()).toMatch(/^Page Y: /);
  expect(calls).toEqual([]);
});

test("a load that resolves after the map unmounted shows nothing", async () => {
  still();
  const { api, calls } = fakePeek();
  let arrive!: (p: ReturnType<typeof page>) => void;
  const later = new Promise<ReturnType<typeof page>>((r) => { arrive = r; });
  const { container, unmount } = render(slowMount(pages.x, "x", api, () => later));
  fireEvent.click(disc(container, "x-0"));
  fireEvent.click(disc(container, "x-0"));
  unmount();
  calls.length = 0;
  arrive(card("x-0", "X Zero", named("q", 3)));
  await new Promise((r) => setTimeout(r, 20));
  expect(calls).toEqual([]);
});

// ---- The menu ------------------------------------------------------------------------------------------------------------------------------------
test("on a hosted map that walks in place the card's menu offers a link to its card page", () => {
  still();
  const { container } = render(mount("x", pages.x));
  fireEvent.contextMenu(disc(container, "x-0"));
  expect(screen.getByRole("menuitem", { name: "Open its card page" }).getAttribute("href")).toBe("/cards/x-0");
});

// ---- Lead is an edge; unseen edges carry no mark ---------------------------------------------------------------------------------------------------
const TYMNA = { slug: "tymna", name: "Tymna", artCrop: null };
test("a picked partner with no verified rows has no edge line in the panel and no glyph on its edge", () => {
  const r = rows(6);
  const d = hostedOrbitData(page({ commander: true }, r), SLUG, r, { commander: true, pair: TYMNA });
  const { container } = render(<OrbitMap data={d} initialFocus={SLUG} still />);
  fireEvent.click(disc(container, "tymna"));
  const panel = within(screen.getByRole("region", { name: "Selected card" }));
  expect(panel.queryByText(/\d+ edges? with/)).toBeNull();
  fireEvent.click(panel.getByRole("button", { name: "How it works with Krenko, Mob Boss" }));
  const pair = screen.getByRole("region", { name: "Edges between Krenko, Mob Boss and Tymna" });
  expect(within(pair).getByText("Krenko, Mob Boss and Tymna lead the deck together")).toBeTruthy();
  expect(pair.querySelector("[data-read]")).toBeNull();
});

test("a picked partner who also has verified rows is counted by those rows alone", () => {
  const r = [...rows(4), row(9, { name: "Tymna", slug: "tymna", event: "dies|creature|-|-" })];
  const d = hostedOrbitData(page({ commander: true }, r), SLUG, r, { commander: true, pair: TYMNA });
  const { container } = render(<OrbitMap data={d} initialFocus={SLUG} still />);
  expect(summary()).toBe("Krenko, Mob Boss: 5 edges with 5 cards.");
  expect(screen.getByTestId("partner-total").textContent).toBe("5");
  fireEvent.click(disc(container, "tymna"));
  expect(screen.getByText("1 edge with Krenko, Mob Boss.")).toBeTruthy();
});

test("the key's three counts cover the edges with a sentence; the others are said apart, and the three plus the others are the edge total", () => {
  const r = [row(1, { edges: 3 }), row(2, { edges: 2, read: "model" }), row(4, { unread: true })];
  render(<OrbitMap data={hostedOrbitData(page({}, r), SLUG, r, { commander: false })} initialFocus={SLUG} still />);
  const k = (x: string) => Number(screen.getByTestId(`key-count-${x}`).textContent);
  const total = k("grammar") + k("model") + k("unread");
  expect(total).toBe(3);
  expect(screen.getByTestId("key-unseen").textContent).toBe("3 more verified edges carry no sentence on this page, so how they were read is not shown here.");
  expect(total + 3).toBe(Number(screen.getByTestId("edge-count").textContent));
  expect(summary()).toBe("Krenko, Mob Boss: 6 edges with 3 cards.");
});

test("a pair with one shown grammar edge and two unseen has the grammar glyph, and no mark count includes the unseen", () => {
  const r = [row(1, { edges: 3 })];
  const d = hostedOrbitData(page({}, r), SLUG, r, { commander: false });
  const { container } = render(<OrbitMap data={d} initialFocus={SLUG} still />);
  expect(container.querySelector("[data-partner=partner-01]")?.getAttribute("data-read")).toBe("grammar");
  expect(screen.getByTestId("key-count-grammar").textContent).toBe("1");
  expect(screen.getByTestId("key-count-model").textContent).toBe("0");
  expect(screen.getByTestId("key-count-unread").textContent).toBe("0");
  fireEvent.click(screen.getByRole("button", { name: /1 edge$/ }));
  expect(screen.getAllByRole("listitem").filter((li) => li.closest("ul[id^=orbit-read]")).length).toBe(1);
});

test("new data for the same page after an in-place walk puts the page card back in the middle with no route through itself", async () => {
  still();
  const loadPage = vi.fn(async () => pages.a);
  const px = withPartner(pages.x, "a", "Page A");
  const { container, rerender } = render(mount("x", px, { loadPage }));
  fireEvent.click(disc(container, "a")); fireEvent.click(disc(container, "a"));
  await waitFor(() => expect(summary()).toMatch(/^Page A: /));
  rerender(mount("x", { ...px }, { loadPage }));
  expect(summary()).toMatch(/^Page X: /);
  expect(route(container)).toBe(0);
  expect(screen.queryByRole("button", { name: "Back to Page X" })).toBeNull();
  normal();
});
