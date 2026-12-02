import { render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router";
import { expect, test, vi } from "vitest";
import { CommanderPage } from "./CommanderPage.js";
import type { CardPageData } from "../lib/partners.js";
import type { SimilarItem } from "@edh-seer/matcher/similar-shard";

/** THE SIMILAR PANEL FOLLOWS THE DECK ON SCREEN (#1917). The bare commander prints its record's `commanderSimilar` (the edge's own list); a pair or a chosen colour is asked of the lookup,
 *  which answers null for an ask the page does not offer: no panel then, never an empty one, and never the lone commander's list under a pair. */
const item = (name: string): SimilarItem => ({ name, slug: name.toLowerCase().replace(/ /g, "-"), tier: "same", chips: [] });
const BASE: CardPageData = {
  name: "Wilson, Refined Grizzly", typeLine: "Legendary Creature", manaCost: "{1}{G}", artCrop: "", backArtCrop: null, abilities: [], identity: ["G"], commander: true,
  emits: [], demands: [], partners: [], pool: {}, rarity: {}, commanderPartners: [],
  commanderSimilar: [item("Lone Card")],
  pairsWith: [{ slug: "haunted-one", name: "Haunted One", identity: ["B"], licence: "choose a background" }],
} as unknown as CardPageData;
const HAUNTED = { ...BASE, name: "Haunted One", identity: ["B"], pairingOnly: true, commanderSimilar: [item("Haunted Own")],
  pairsWith: [{ slug: "wilson-refined-grizzly", name: "Wilson, Refined Grizzly", identity: ["G"], licence: "choose a background" }] } as unknown as CardPageData;
const CLARA = { ...BASE, name: "Clara Oswald", identity: [], choosesColour: true, pairsWith: undefined, commanderSimilar: [item("Clara Own")] } as unknown as CardPageData;
const BY: Record<string, CardPageData> = { "wilson-refined-grizzly": BASE, "haunted-one": HAUNTED, "clara-oswald": CLARA };
const at = (url: string, loadSimilar: (slugs: string[], colour?: string) => Promise<SimilarItem[] | null>) =>
  render(<MemoryRouter initialEntries={[url]}><Routes><Route path="/commanders/:slug"
    element={<CommanderPage load={async (s) => BY[s] ?? null} loadRoles={async () => null} loadSimilar={loadSimilar} />} /></Routes></MemoryRouter>);

test("the lone commander prints its own record's list and asks nobody", async () => {
  const ask = vi.fn(async () => null);
  at("/commanders/wilson-refined-grizzly", ask);
  expect(await screen.findByRole("link", { name: "Lone Card" })).toBeInTheDocument();
  expect(document.body).toHaveTextContent("Only cards within this commander's color identity are listed.");
  expect(ask).not.toHaveBeenCalled();
});

test("a pair asks for the pair's list, shows it instead of the lone list, and says the colours are the commanders'", async () => {
  const ask = vi.fn(async () => [item("Pair Only Card")]);
  at("/commanders/wilson-refined-grizzly?with=haunted-one", ask);
  expect(await screen.findByRole("link", { name: "Pair Only Card" })).toBeInTheDocument();
  expect(screen.queryByRole("link", { name: "Lone Card" })).toBeNull();
  expect(document.body).toHaveTextContent("Only cards within these commanders' colors (black and green) are listed.");
  expect(ask).toHaveBeenCalledWith(["wilson-refined-grizzly", "haunted-one"], undefined);
});

test("a chosen colour asks with the colour and names it in the note", async () => {
  const ask = vi.fn(async () => [item("Chosen Card")]);
  at("/commanders/clara-oswald?color=U", ask);
  expect(await screen.findByRole("link", { name: "Chosen Card" })).toBeInTheDocument();
  expect(screen.queryByRole("link", { name: "Clara Own" })).toBeNull();
  expect(document.body).toHaveTextContent("Only cards within this commander's colors and the one chosen (blue) are listed.");
  expect(ask).toHaveBeenCalledWith(["clara-oswald"], "U");
});

test("an ask the lookup refuses shows no panel, not the lone list and not an empty one", async () => {
  const ask = vi.fn(async () => null);
  at("/commanders/wilson-refined-grizzly?with=haunted-one", ask);
  await waitFor(() => expect(ask).toHaveBeenCalled());
  await screen.findAllByText(/Haunted One/);
  expect(screen.queryByRole("heading", { name: "Similar cards" })).toBeNull();
  expect(screen.queryByRole("link", { name: "Lone Card" })).toBeNull();
});

test("while the pair's list loads nothing is shown, never the lone commander's", async () => {
  at("/commanders/wilson-refined-grizzly?with=haunted-one", () => new Promise(() => {}));
  await screen.findAllByText(/Haunted One/);
  expect(screen.queryByRole("link", { name: "Lone Card" })).toBeNull();
});
