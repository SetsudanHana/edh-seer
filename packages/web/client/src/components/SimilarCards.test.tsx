import { render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { expect, test } from "vitest";
import type { SimilarItem } from "@edh-seer/matcher/similar-shard";
import { countBannedWords } from "@edh-seer/data/banned-words";
import { SimilarCards, type SimilarRow } from "./SimilarCards.js";

const ITEMS: SimilarItem[] = [
  { name: "Gamble", slug: "gamble", tier: "output", chips: [{ dim: "trigger", label: "when it dies" }] },
  { name: "Ghalta", slug: "ghalta", tier: "same", chips: [] },
  { name: "Beta", slug: "beta", tier: "close", chips: [{ dim: "extra", label: "+ protection" }, { dim: "missing", label: "no haste" }] },
];

const show = (items: SimilarItem[], note?: string) =>
  render(<MemoryRouter><SimilarCards items={items} note={note} /></MemoryRouter>);

test("groups render in tier order under plain-English headings", () => {
  show(ITEMS);
  const heads = screen.getAllByRole("heading", { level: 3 }).map((h) => h.textContent);
  expect(heads).toEqual(["Same effect", "Close variants", "Same result, different trigger"]);
  expect(screen.getByRole("heading", { level: 2, name: "Similar cards" })).toBeInTheDocument();
});

test("an empty group is hidden", () => {
  show(ITEMS.filter((i) => i.tier !== "close"));
  expect(screen.queryByRole("heading", { name: "Close variants" })).toBeNull();
  expect(screen.getByRole("heading", { name: "Same effect" })).toBeInTheDocument();
});

test("rows link to the card page and carry their differs-by chips", () => {
  show(ITEMS);
  expect(screen.getByRole("link", { name: "Beta" })).toHaveAttribute("href", "/cards/beta");
  const row = screen.getByRole("link", { name: "Beta" }).closest("li")!;
  expect(within(row).getByText("+ protection")).toBeInTheDocument();
  expect(within(row).getByText("no haste")).toBeInTheDocument();
  expect(within(row).getByText(/differs by/i)).toBeInTheDocument();
  expect(within(screen.getByRole("link", { name: "Ghalta" }).closest("li")!).queryByText(/differs by/i)).toBeNull();
});

test("a cost chip and an opponent-gift chip render beside the row's other chips (#1879)", () => {
  show([{ name: "Path to Exile", slug: "path-to-exile", tier: "close", chips: [{ dim: "cost", label: "2 mana cheaper" }, { dim: "extra", label: "opponent gets a land" }, { dim: "missing", label: "opponent gains no life" }] }]);
  const row = screen.getByRole("link", { name: "Path to Exile" }).closest("li")!;
  for (const t of ["2 mana cheaper", "opponent gets a land", "opponent gains no life"]) expect(within(row).getByText(t)).toBeInTheDocument();
  expect(countBannedWords(row.textContent ?? "")).toEqual({});
});

test("a job chip renders beside the cost chip, and says no banned word (#1882)", () => {
  show([{ name: "Harmonize", slug: "harmonize", tier: "close", chips: [{ dim: "cost", label: "1 mana more" }, { dim: "job", label: "1 more card to hand" }, { dim: "job", label: "repeats each turn" }] }]);
  const row = screen.getByRole("link", { name: "Harmonize" }).closest("li")!;
  for (const t of ["1 mana more", "1 more card to hand", "repeats each turn"]) expect(within(row).getByText(t)).toBeInTheDocument();
  expect(countBannedWords(row.textContent ?? "")).toEqual({});
});

test("the intro names the page's card, so a cost chip has a baseline (#1879)", () => {
  render(<MemoryRouter><SimilarCards items={ITEMS} seed="Swords to Plowshares" /></MemoryRouter>);
  expect(screen.getByText(/Each card says where it differs from Swords to Plowshares\./)).toBeInTheDocument();
});

test("without a seed the intro is the old sentence", () => {
  show(ITEMS);
  expect(screen.getByText(/Each card says where it differs\./)).toBeInTheDocument();
});

test("an empty list renders nothing", () => {
  const { container } = show([]);
  expect(container).toBeEmptyDOMElement();
});

test("the optional note is printed", () => {
  show(ITEMS, "Only cards within this commander's colours.");
  expect(screen.getByText(/within this commander's colours/)).toBeInTheDocument();
});

test("a linked row opens the card menu: it carries the name and the slug", () => {
  show(ITEMS);
  const a = screen.getByRole("link", { name: "Beta" });
  expect(a).toHaveAttribute("data-card", "Beta");
  expect(a).toHaveAttribute("data-card-slug", "beta");
});

test("the menu hint shows once when any row is linked, and survives a custom intro", () => {
  const { unmount } = render(<MemoryRouter><SimilarCards items={ITEMS} intro="Custom." /></MemoryRouter>);
  expect(screen.getAllByText(/Right-click or long-press a linked name/)).toHaveLength(1);
  unmount();
  show([{ name: "Plain", tier: "same", chips: [] } as SimilarRow as SimilarItem]);
  expect(screen.queryByText(/Right-click or long-press/)).toBeNull();
});

test("an outcome row renders under its heading with its chip (#1876)", () => {
  show([...ITEMS, { name: "Corpse Knight", slug: "corpse-knight", tier: "outcome", chips: [{ dim: "outcome", label: "life loss, not damage" }] }]);
  expect(screen.getAllByRole("heading", { level: 3 }).map((h) => h.textContent)).toEqual(["Same effect", "Close variants", "Same result, different trigger", "Damage instead of life loss, or the reverse"]);
  const row = screen.getByRole("link", { name: "Corpse Knight" }).closest("li")!;
  expect(within(row).getByText("life loss, not damage")).toBeInTheDocument();
  expect(screen.getByText(/The last group does the same job, but deals damage where this card makes players lose life/)).toBeInTheDocument();
});

test("the intro says nothing about damage and life loss when there is no outcome row", () => {
  show(ITEMS);
  expect(screen.queryByText(/The last group does the same job/)).toBeNull();
});
