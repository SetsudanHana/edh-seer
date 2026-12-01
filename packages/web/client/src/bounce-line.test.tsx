import { cleanup, render, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router";
import { afterEach, expect, test } from "vitest";
import { bounceSentence, type BounceWire } from "@edh-seer/matcher/interaction-sentence";
import { cardPageHtml, type InjectableCard } from "./lib/inject.js";
import type { CardPageData } from "./lib/partners.js";
import { CardPage } from "./components/CardPage.js";

/** BOUNCE, ONE PLAIN SENTENCE ON A CARD PAGE (#1888, owner 2026-11-30): beside the job lines, served and rendered the same, from the record's `bounce`. */
afterEach(cleanup);
const card = (name: string, over: Record<string, unknown> = {}): InjectableCard & CardPageData => ({
  name, typeLine: "Instant", commander: false, emits: [], demands: [], partners: [], roles: [], identity: [], abilities: [], ...over,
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

const CASES: [string, string, BounceWire][] = [
  ["Into the Roil", "Into the Roil returns a nonland permanent to its owner's hand.", { what: "a nonland permanent", dest: "its owner's hand", who: "anyone", scale: "one" }],
  ["Cyclonic Rift", "Cyclonic Rift returns a nonland permanent you don't control to its owner's hand; cast with overload (6U), it returns each nonland permanent you don't control.", { what: "a nonland permanent you don't control", dest: "its owner's hand", over: "each nonland permanent you don't control", overCost: "6U", who: "theirs", scale: "one" }],
  ["Evacuation", "Evacuation returns all creatures to their owners' hands.", { what: "all creatures", dest: "their owners' hands", who: "anyone", scale: "all" }],
  ["Karakas", "Karakas returns a legendary creature to its owner's hand, each time you activate it by tapping it.", { what: "a legendary creature", dest: "its owner's hand", how: ", each time you activate it by tapping it", who: "anyone", scale: "one", often: "each" }],
  ["Spellweaver Duo", "Spellweaver Duo may return a tapped creature to its owner's hand, when it enters.", { what: "a tapped creature", dest: "its owner's hand", may: true, how: ", when it enters", who: "anyone", scale: "one" }],
  ["Erratic Portal", "Erratic Portal returns a creature to its owner's hand unless its controller pays 1, each time you activate it (cost: 1, tap).", { what: "a creature", dest: "its owner's hand", unless: "its controller pays 1", how: ", each time you activate it (cost: 1, tap)", who: "anyone", scale: "one", often: "each" }],
  ["Capsize", "Capsize returns a permanent to its owner's hand. It has buyback (3), so it can be cast again.", { what: "a permanent", dest: "its owner's hand", buyback: "3", who: "anyone", scale: "one" }],
  ["Silent Departure", "Silent Departure returns a creature to its owner's hand. It has flashback (4U), so it can be cast a second time from the graveyard.", { what: "a creature", dest: "its owner's hand", flashback: "4U", who: "anyone", scale: "one" }],
];

test.each(CASES)("%s: the page says one sentence, served and rendered alike, under What it does in a deck", async (name, sentence, bounce) => {
  expect(bounceSentence(name, bounce)).toBe(sentence);
  const d = served(card(name, { bounce }));
  expect(d.querySelectorAll("h2")[0]!.textContent).toBe("What it does in a deck");
  expect(paragraphs(d).filter((t) => t === sentence), "served once").toHaveLength(1);
  const c = await react(card(name, { bounce }) as CardPageData);
  expect(paragraphs(c).filter((t) => t === sentence), "rendered once").toHaveLength(1);
  expect([...c.querySelectorAll("h2")].map((h) => h.textContent)).toContain("What it does in a deck");
});

test("a bounce-only card shows no job glossary and no role link: it is not a job", async () => {
  const bounce = CASES[0]![2];
  const c = await react(card("Into the Roil", { bounce }) as CardPageData);
  expect(c.textContent).not.toMatch(/How often it can happen|cheapest first/);
  expect(served(card("Into the Roil", { bounce })).body.textContent).not.toMatch(/How often it can happen|cheapest first/);
});

test("beside a job line it follows it, and beside theft and fog it comes last: removal sentence, then bounce", async () => {
  const bounce = CASES[0]![2];
  const html = cardPageHtml(card("Mind Stone", { roles: ["ramp"], f: [null], bounce, fog: { says: "prevents all combat damage that would be dealt", when: "this turn", sym: true, who: "all", scale: "combat" }, theft: { what: "a creature" } }), "x", "card");
  const at = (t: string) => html.indexOf(t);
  expect(at("Mind Stone returns a nonland permanent")).toBeGreaterThan(at("Mind Stone prevents all combat damage"));
  expect(at("Mind Stone prevents all combat damage")).toBeGreaterThan(at("Mind Stone takes control of a creature."));
  expect(at("Mind Stone takes control of a creature.")).toBeGreaterThan(at("Mind Stone is ramp"));
  const c = await react(card("Mind Stone", { roles: ["ramp"], f: [null], bounce }) as CardPageData);
  const ps = paragraphs(c);
  expect(ps.indexOf("Mind Stone returns a nonland permanent to its owner's hand.")).toBeGreaterThan(ps.findIndex((t) => t.startsWith("Mind Stone is ramp")));
});

test("a card that is no bounce says nothing of it, served or rendered (Counterspell: no `bounce` on the record)", async () => {
  const d = served(card("Counterspell"));
  expect(d.body.textContent).not.toMatch(/owner's hand/);
  const c = await react(card("Counterspell") as CardPageData);
  expect(c.textContent).not.toMatch(/owner's hand/);
});

test("a commander page says nothing of bounce (commander pages need nothing in this unit)", () => {
  const html = cardPageHtml(card("Karakas", { commander: true, bounce: CASES[3]![2] }), "x", "commander");
  expect(html).not.toMatch(/returns a legendary/);
});
