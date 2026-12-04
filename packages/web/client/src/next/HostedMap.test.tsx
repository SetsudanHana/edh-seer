import { afterEach, expect, test, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { OrbitMap } from "./OrbitMap.js";
import { hostedOrbitData } from "./hosted-orbit.js";
import { page, row, rows, SLUG } from "./hosted-orbit-fixture.js";

afterEach(cleanup);
const card = (r = rows(20), extra = {}) => hostedOrbitData(page(extra, r), SLUG, r, { commander: false });
const commander = (r = rows(20, (n) => (n % 2 ? { onPlan: true as const } : {})), extra = {}) => hostedOrbitData(page({ commander: true, planTags: ["token"], ...extra }, r), SLUG, r, { commander: true });
const disc = (c: HTMLElement, id: string) => c.querySelector<SVGElement>(`.constellation-node[data-id="${id}"]`)!;
const summary = () => screen.getByTestId("summary").textContent;
/** The partner the picker names first in the first group, so a tap on it is on the map. */
const FIRST = "partner-00";

test("a card page: no on-plan chip and no second count, and nothing about two steps or a farther ring", () => {
  render(<OrbitMap data={card()} initialFocus={SLUG} still />);
  expect(screen.queryByRole("button", { name: /On plan/ })).toBeNull();
  expect(screen.queryByTestId("on-plan-count")).toBeNull();
  expect(screen.queryByText(/steps away/)).toBeNull();
  expect(summary()).toBe("Krenko, Mob Boss: 20 edges with 20 cards.");
});

test("a commander page with plan tags shows the chip, off when the map opens, with both counts", () => {
  render(<OrbitMap data={commander()} initialFocus={SLUG} still />);
  expect(screen.getByRole("button", { name: /On plan: 10 of 20 edges/ }).getAttribute("aria-pressed")).toBe("false");
  expect(summary()).toBe("Krenko, Mob Boss: 20 edges with 20 cards. 10 on plan.");
});

test("an old record shows only grammar-read marks and no chip", () => {
  const { container } = render(<OrbitMap data={commander(rows(20), { planTags: undefined })} initialFocus={SLUG} still />);
  expect(screen.queryByRole("button", { name: /On plan/ })).toBeNull();
  const marks = [...container.querySelectorAll("svg[role=group] g[data-read]")].map((g) => g.getAttribute("data-read"));
  expect(marks.length).toBeGreaterThan(0);
  expect(new Set(marks)).toEqual(new Set(["grammar"]));
});

test("a record with more verified pairs than it lists says so beside the named count; without, the deck wording", () => {
  render(<OrbitMap data={card(rows(20), { more: 25 })} initialFocus={SLUG} still />);
  expect(screen.getByTestId("named-count").parentElement!.textContent).toMatch(/^\d+ named of 20 verified, 25 more verified$/);
  cleanup();
  render(<OrbitMap data={card()} initialFocus={SLUG} still />);
  expect(screen.queryByText(/verified/)).toBeNull();
  expect(screen.getByTestId("named-count").parentElement!.textContent).toMatch(/^\d+ named of 20$/);
});

test("no line is drawn dashed and the key has no solid/dashed row, whatever the rows say", () => {
  const { container } = render(<OrbitMap data={card()} initialFocus={SLUG} still />);
  for (const l of container.querySelectorAll("svg[role=group] line")) {
    if (l.hasAttribute("data-testid")) continue;
    expect(l.getAttribute("stroke-dasharray")).toBe("none");
  }
  expect(screen.queryByText(/dashed|solid|one-shot|only once/i)).toBeNull();
});

test("on a card page the second tap goes to the card's page; the first only reads it", () => {
  const onNavigate = vi.fn();
  const { container } = render(<OrbitMap data={card()} initialFocus={SLUG} onNavigate={onNavigate} still />);
  fireEvent.click(disc(container, FIRST));
  expect(onNavigate).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Open Partner 00's page" }));
  expect(onNavigate).toHaveBeenCalledWith(FIRST);
  expect(screen.queryByRole("button", { name: /in the middle/ })).toBeNull();
  onNavigate.mockClear();
  fireEvent.click(disc(container, FIRST));
  expect(onNavigate).not.toHaveBeenCalled();
  fireEvent.click(disc(container, FIRST));
  expect(onNavigate).toHaveBeenCalledWith(FIRST);
  expect(summary()).toMatch(/^Krenko, Mob Boss: /);
});

test("on a commander page the second tap loads that card's partners and walks to it; Back returns", async () => {
  const away = hostedOrbitData(page({ name: "Partner 00" }, [row(1), row(2), row(3)]), FIRST, [row(1), row(2), row(3)], { commander: false });
  const loadData = vi.fn(async () => away);
  const { container } = render(<OrbitMap data={commander()} initialFocus={SLUG} loadData={loadData} still />);
  expect(screen.queryByRole("button", { name: /^Back to/ })).toBeNull();
  fireEvent.click(disc(container, FIRST));
  expect(loadData).not.toHaveBeenCalled();
  fireEvent.click(disc(container, FIRST));
  await waitFor(() => expect(summary()).toMatch(/^Partner 00: 3 edges with 3 cards\.$/));
  expect(loadData).toHaveBeenCalledWith(FIRST);
  await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Back to Krenko, Mob Boss" })); });
  expect(summary()).toMatch(/^Krenko, Mob Boss: 20 edges/);
  expect(screen.queryByRole("button", { name: /^Back to/ })).toBeNull();
});

test("the named partners do not depend on the rows' order or scores", () => {
  const named = (r: ReturnType<typeof rows>) => {
    const { container, unmount } = render(<OrbitMap data={card(r)} initialFocus={SLUG} still />);
    const ids = [...container.querySelectorAll<SVGElement>(".constellation-node")].filter((n) => n.style.display !== "none").map((n) => n.getAttribute("data-id")).sort();
    unmount();
    return ids;
  };
  const base = rows(30);
  const events = [...new Set(base.map((r) => r.event))];
  const other = events.flatMap((e) => base.filter((r) => r.event === e).reverse()).map((r, i) => ({ ...r, score: (i * 13) % 7 }));
  expect(named(other)).toEqual(named(base));
});
