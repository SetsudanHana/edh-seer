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
  expect(route(container)).toBeLessThanOrEqual(2);
  expect(screen.getByRole("button", { name: "Back to Page A" })).toBeTruthy();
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
