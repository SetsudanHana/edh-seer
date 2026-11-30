import { cleanup, render, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router";
import { afterEach, expect, test } from "vitest";
import { theftSentence, type TheftWire } from "@edh-seer/matcher/interaction-sentence";
import { cardPageHtml, type InjectableCard } from "./lib/inject.js";
import type { CardPageData } from "./lib/partners.js";
import { CardPage } from "./components/CardPage.js";

/** THEFT, ONE PLAIN SENTENCE ON A CARD PAGE (#1884, owner 2026-11-30): beside the job lines, served and rendered the same, from the record's `theft`. */
afterEach(cleanup);
const card = (name: string, over: Record<string, unknown> = {}): InjectableCard & CardPageData => ({
  name, typeLine: "Enchantment — Aura", commander: false, emits: [], demands: [], partners: [], roles: [], identity: [], abilities: [], ...over,
} as unknown as InjectableCard & CardPageData);

function served(c: InjectableCard): Document {
  return new DOMParser().parseFromString(cardPageHtml(c, "x", "card"), "text/html");
}
async function react(c: CardPageData): Promise<HTMLElement> {
  const { container } = render(<MemoryRouter initialEntries={["/cards/x"]}><Routes><Route path="/cards/:slug" element={<CardPage load={async () => c} />} /></Routes></MemoryRouter>);
  await waitFor(() => expect(container.querySelector("h1")).not.toBeNull());
  return container;
}
const paragraphs = (root: ParentNode) => [...root.querySelectorAll("p")].map((p) => p.textContent!);

const CASES: [string, string, TheftWire][] = [
  ["Control Magic", "Control Magic takes control of a creature.", { what: "a creature" }],
  ["Act of Treason", "Act of Treason takes control of a creature until end of turn.", { what: "a creature", until: "end of turn" }],
  ["Gilded Drake", "Gilded Drake takes control of a creature an opponent controls, and the opponent gets Gilded Drake.", { what: "a creature an opponent controls", swap: true, back: "Gilded Drake" }],
  ["Switcheroo", "Switcheroo trades control of two creatures.", { what: "two creatures", swap: true }],
];

test.each(CASES)("%s: the page says one sentence, served and rendered alike, under What it does in a deck", async (name, sentence, theft) => {
  expect(theftSentence(name, theft)).toBe(sentence);
  const d = served(card(name, { theft }));
  expect(d.querySelectorAll("h2")[0]!.textContent).toBe("What it does in a deck");
  expect(paragraphs(d).filter((t) => t === sentence), "served once").toHaveLength(1);
  const c = await react(card(name, { theft }) as CardPageData);
  expect(paragraphs(c).filter((t) => t === sentence), "rendered once").toHaveLength(1);
  expect([...c.querySelectorAll("h2")].map((h) => h.textContent)).toContain("What it does in a deck");
});

test("a theft-only card shows no job glossary and no role link: it is not a job", async () => {
  const theft = { what: "a creature" };
  const c = await react(card("Control Magic", { theft }) as CardPageData);
  expect(c.textContent).not.toMatch(/How often it can happen/);
  expect(c.textContent).not.toMatch(/cheapest first/);
  expect(served(card("Control Magic", { theft })).body.textContent).not.toMatch(/How often it can happen|cheapest first/);
});

test("beside a job line it follows it: Mind Stone's ramp sentence, then the theft sentence", async () => {
  const theft = { what: "a creature" };
  const html = cardPageHtml(card("Mind Stone", { roles: ["ramp"], f: [null], theft }), "x", "card");
  expect(html.indexOf("Mind Stone is ramp")).toBeGreaterThan(-1);
  expect(html.indexOf("Mind Stone takes control of a creature.")).toBeGreaterThan(html.indexOf("Mind Stone is ramp"));
  const c = await react(card("Mind Stone", { roles: ["ramp"], f: [null], theft }) as CardPageData);
  const ps = paragraphs(c);
  expect(ps.indexOf("Mind Stone takes control of a creature.")).toBeGreaterThan(ps.findIndex((t) => t.startsWith("Mind Stone is ramp")));
});

test("a card that does not steal says nothing of it, served or rendered (a goad card)", async () => {
  const d = served(card("Disrupt Decorum", { typeLine: "Sorcery" }));
  expect(d.body.textContent).not.toMatch(/takes control|trades control/);
  const c = await react(card("Disrupt Decorum", { typeLine: "Sorcery" }) as CardPageData);
  expect(c.textContent).not.toMatch(/takes control|trades control/);
});

test("a commander page says nothing of theft (owner: commander pages need nothing in this unit)", () => {
  const d = served(card("Sakashima's Will", { commander: true, theft: { what: "a creature" } }));
  const html = cardPageHtml(card("Sakashima's Will", { commander: true, theft: { what: "a creature" } }), "x", "commander");
  expect(html).not.toMatch(/takes control of/);
  expect(d).toBeDefined();
});
