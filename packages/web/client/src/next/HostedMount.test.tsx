import { afterEach, expect, test } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router";
import { HostedMap } from "./HostedMap.js";
import { page, rows, SLUG } from "./hosted-orbit-fixture.js";

afterEach(cleanup);
const Where = () => <p data-testid="where">{useLocation().pathname}</p>;
const disc = (c: HTMLElement, id: string) => c.querySelector<SVGElement>(`.constellation-node[data-id="${id}"]`)!;
const mount = (el: React.ReactElement) => render(<MemoryRouter initialEntries={["/cards/x"]}><Where /><Routes><Route path="*" element={el} /></Routes></MemoryRouter>);

test("a card page's mount has no on-plan chip, even on a record carrying plan tags", () => {
  mount(<HostedMap page={page({ planTags: ["token"] })} slug={SLUG} rows={rows(8, () => ({ onPlan: true as const }))} base="/cards" commander={false} />);
  expect(screen.getByRole("group", { name: "Key to the map" })).toBeTruthy();
  expect(screen.queryByRole("button", { name: /On plan/ })).toBeNull();
});

test("a commander page's mount with plan tags shows the chip, off", () => {
  mount(<HostedMap page={page({ commander: true, planTags: ["token"] })} slug={SLUG} rows={rows(8, (n) => (n < 3 ? { onPlan: true as const } : {}))} base="/commanders" commander />);
  expect(screen.getByRole("button", { name: /On plan: 3 of 8 edges/ }).getAttribute("aria-pressed")).toBe("false");
});

test("with no loader, a second tap goes to the card's page", () => {
  const { container } = mount(<HostedMap page={page()} slug={SLUG} rows={rows(8)} base="/cards" commander={false} />);
  fireEvent.click(disc(container, "partner-00"));
  expect(screen.getByTestId("where").textContent).toBe("/cards/x");
  fireEvent.click(disc(container, "partner-00"));
  expect(screen.getByTestId("where").textContent).toBe("/cards/partner-00");
});

test("a card the page's hrefOf sends elsewhere is left for, not walked to, even with a loader", () => {
  const { container } = mount(<HostedMap page={page({ commander: true })} slug={SLUG} rows={rows(8)} base="/commanders" commander loadPage={async () => null}
    hrefOf={(id) => (id === "partner-00" ? "/commanders/partner-00" : `/cards/${id}`)} />);
  fireEvent.click(disc(container, "partner-00"));
  fireEvent.click(disc(container, "partner-00"));
  expect(screen.getByTestId("where").textContent).toBe("/commanders/partner-00");
});

test("a page with fewer than three partners draws no map", () => {
  const { container } = mount(<HostedMap page={page()} slug={SLUG} rows={rows(2)} base="/cards" commander={false} />);
  expect(container.querySelector("svg")).toBeNull();
});

test("the count note says what the count counts", () => {
  mount(<HostedMap page={page({ commander: true })} slug={SLUG} rows={rows(8)} base="/commanders" commander countNote="that a deck led by Krenko can play" />);
  expect(screen.getByText(/that a deck led by Krenko can play/)).toBeTruthy();
});

test("the mount has no title attribute and every button is 44 px by class", () => {
  const { container } = mount(<HostedMap page={page()} slug={SLUG} rows={rows(8)} base="/cards" commander={false} />);
  fireEvent.click(disc(container, "partner-00"));
  expect(container.querySelectorAll("[title]")).toHaveLength(0);
  for (const b of container.querySelectorAll("button")) expect(b.className, b.textContent ?? "").toMatch(/min-h-11/);
});
