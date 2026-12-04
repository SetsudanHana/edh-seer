import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { PeekContext, type PeekApi } from "../components/peek.js";
import { HostedMap } from "./HostedMap.js";
import { hostedOrbitData } from "./hosted-orbit.js";
import { OrbitMap } from "./OrbitMap.js";
import { mapFixture } from "./orbit-map-fixture.js";
import { page, row, rows, SLUG } from "./hosted-orbit-fixture.js";

beforeEach(() => { localStorage.clear(); });
afterEach(() => { cleanup(); localStorage.clear(); });
const disc = (c: HTMLElement, id: string) => c.querySelector<SVGElement>(`.constellation-node[data-id="${id}"]`)!;
const shown = (c: HTMLElement, id: string) => [...c.querySelectorAll<SVGElement>(`[data-testid=${id}]`)].filter((e) => e.style.display !== "none").length;
const reduced = (on: boolean) => { window.matchMedia = ((q: string) => ({ matches: on && q.includes("reduced-motion"), media: q, addEventListener() {}, removeEventListener() {} })) as never; };

// ---- Pause ---------------------------------------------------------------------------------------------------------------------------------------
test("the map has a Pause the motion control, 44 px, and tapping it stills the map: arrows replace the running ticks", () => {
  const { container } = render(<OrbitMap data={mapFixture()} initialFocus="Cmdr" />);
  const pause = screen.getByRole("button", { name: "Pause the motion" });
  expect(pause.className).toMatch(/min-h-11/);
  expect(pause.getAttribute("aria-pressed")).toBe("false");
  fireEvent.click(pause);
  expect(screen.getByRole("button", { name: "Play the motion" }).getAttribute("aria-pressed")).toBe("true");
  expect(shown(container, "constellation-tick")).toBe(0);
  expect(shown(container, "constellation-arrow")).toBeGreaterThan(0);
  fireEvent.click(screen.getByRole("button", { name: "Play the motion" }));
  expect(screen.getByRole("button", { name: "Pause the motion" })).toBeTruthy();
});

test("reduced motion forces the map still and offers no pause", () => {
  reduced(true);
  const { container } = render(<OrbitMap data={mapFixture()} initialFocus="Cmdr" />);
  expect(screen.queryByRole("button", { name: /the motion/ })).toBeNull();
  expect(shown(container, "constellation-tick")).toBe(0);
  reduced(false);
});

test("a hosted map has the control too", () => {
  render(<MemoryRouter><HostedMap page={page()} slug={SLUG} rows={rows(8)} base="/cards" commander={false} /></MemoryRouter>);
  expect(screen.getByRole("button", { name: "Pause the motion" })).toBeTruthy();
});

// ---- Read the card -------------------------------------------------------------------------------------------------------------------------------
test("with onPeek, a tap shows the card beside the list, the panel has Read the card, and an empty tap closes it", () => {
  const onPeek = vi.fn();
  const { container } = render(<OrbitMap data={mapFixture()} initialFocus="Cmdr" onPeek={onPeek} still />);
  fireEvent.click(disc(container, "Mixed"));
  expect(onPeek).toHaveBeenLastCalledWith("Mixed");
  onPeek.mockClear();
  fireEvent.click(screen.getByRole("button", { name: "Read the card" }));
  expect(onPeek).toHaveBeenCalledWith("Mixed");
  fireEvent.click(container.querySelector("svg[role=group]")!);
  expect(onPeek).toHaveBeenLastCalledWith(null);
});

test("without onPeek there is no Read the card button", () => {
  const { container } = render(<OrbitMap data={mapFixture()} initialFocus="Cmdr" still />);
  fireEvent.click(disc(container, "Mixed"));
  expect(screen.queryByRole("button", { name: "Read the card" })).toBeNull();
});

const fakePeek = () => {
  const calls: string[] = [];
  const api: PeekApi = { stack: [], push: (s) => { calls.push(`push ${s}`); }, back: () => { calls.push("back"); }, close: () => { calls.push("close"); } };
  return { api, calls };
};

test("a hosted map pushes the tapped card into the page's peek, closes it on a walk, and shows the card walked to", async () => {
  const { api, calls } = fakePeek();
  const away = hostedOrbitData(page({ name: "Partner 00" }, [row(1), row(2), row(3)]), "partner-00", [row(1), row(2), row(3)], { commander: false, walk: "in-place" });
  const { container } = render(
    <MemoryRouter><PeekContext.Provider value={api}>
      <HostedMap page={page({ commander: true })} slug={SLUG} rows={rows(8)} base="/commanders" commander loadPage={async () => ({ ...page(), name: "Partner 00", partners: [row(1), row(2), row(3)] })} />
    </PeekContext.Provider></MemoryRouter>,
  );
  void away;
  fireEvent.click(disc(container, "partner-00"));
  expect(calls).toEqual(["push partner-00"]);
  calls.length = 0;
  fireEvent.click(disc(container, "partner-00"));
  await waitFor(() => expect(calls).toContain("push partner-00"));
  expect(calls[0]).toBe("close");
  calls.length = 0;
  fireEvent.click(screen.getByRole("button", { name: /^Back to/ }));
  expect(calls).toEqual(["close"]);
});

// ---- The map comes along -------------------------------------------------------------------------------------------------------------------------
test("when the page's own card changes, the map stays: the card left is on the route, and Back returns to it", async () => {
  reduced(true);
  const mountAt = (slug: string, name: string, partners: ReturnType<typeof rows>) => (
    <MemoryRouter><HostedMap page={page({ name }, partners)} slug={slug} rows={partners} base="/cards" commander={false} loadPage={async () => null} /></MemoryRouter>
  );
  const first = rows(6);
  const { container, rerender } = render(mountAt("krenko", "Krenko, Mob Boss", first));
  const svgBefore = container.querySelector("svg[role=group]");
  rerender(mountAt("sol-ring", "Sol Ring", [row(10, { name: "Mind Stone", slug: "mind-stone" }), row(11, { name: "Arcane Signet", slug: "arcane-signet" }), row(12, { name: "Talisman", slug: "talisman" })]));
  expect(container.querySelector("svg[role=group]")).toBe(svgBefore);
  expect(screen.getByTestId("summary").textContent).toMatch(/^Sol Ring: 3 edges/);
  await waitFor(() => expect(container.querySelector("[data-testid=constellation-route]")).not.toBeNull());
  expect(container.querySelector(".constellation-node[data-id='krenko']")).not.toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Back to Krenko, Mob Boss" }));
  expect(screen.getByTestId("summary").textContent).toMatch(/^Krenko, Mob Boss: 6 edges/);
  reduced(false);
});
