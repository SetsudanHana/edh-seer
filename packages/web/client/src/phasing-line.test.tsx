import { cleanup, render, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router";
import { afterEach, expect, test } from "vitest";
import { phasingSentence, type PhasingWire } from "@edh-seer/matcher/interaction-sentence";
import { cardPageHtml, type InjectableCard } from "./lib/inject.js";
import type { CardPageData } from "./lib/partners.js";
import { CardPage } from "./components/CardPage.js";

/** PHASING, ONE PLAIN SENTENCE ON A CARD PAGE (#1891, owner 2026-12-01): beside the job lines, served and rendered the same, from the record's `phasing`. */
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

const CASES: [string, string, PhasingWire][] = [
  ["Reality Ripple", "Reality Ripple phases out an artifact, creature, or land, phasing in before its controller untaps during their next untap step.", { what: "an artifact, creature, or land", dur: "phasing in before its controller untaps during their next untap step", who: "anyone", scale: "one", fast: true }],
  ["Teferi, Master of Time", "Teferi, Master of Time phases out a creature you don't control, until its controller's next turn, each time you activate its −3 loyalty ability.", { what: "a creature you don't control", dur: "until its controller's next turn", how: ", each time you activate its −3 loyalty ability", who: "theirs", scale: "one", often: "each", fast: true }],
  ["Vanishing", "Vanishing phases out the enchanted creature, phasing in before its controller untaps during their next untap step, each time you activate it (cost: UU).", { what: "the enchanted creature", dur: "phasing in before its controller untaps during their next untap step", how: ", each time you activate it (cost: UU)", who: "host", scale: "one", often: "each", fast: true }],
  ["Brokers Confluence", "Brokers Confluence phases out a creature, until its controller's next turn, as one of its modes.", { what: "a creature", dur: "until its controller's next turn", how: ", as one of its modes", who: "anyone", scale: "one", fast: true }],
  ["Talon Gates of Madara", "Talon Gates of Madara phases out up to one creature, when it enters.", { what: "up to one creature", how: ", when it enters", who: "anyone", scale: "one" }],
  ["Galadriel's Dismissal", "Galadriel's Dismissal phases out a creature or, cast with kicker (2W), each creature target player controls instead, until their controller's next turn.", { what: "a creature", dur: "until their controller's next turn", kick: "each creature target player controls", kickCost: "2W", who: "anyone", scale: "one", fast: true }],
  ["Out of Time", "Out of Time phases out all creatures, until it leaves the battlefield, when it enters.", { what: "all creatures", dur: "until it leaves the battlefield", how: ", when it enters", who: "anyone", scale: "all" }],
];

test.each(CASES)("%s: the page says one sentence, served and rendered alike, under What it does in a deck", async (name, sentence, phasing) => {
  expect(phasingSentence(name, phasing)).toBe(sentence);
  const d = served(card(name, { phasing }));
  expect(d.querySelectorAll("h2")[0]!.textContent).toBe("What it does in a deck");
  expect(paragraphs(d).filter((t) => t === sentence), "served once").toHaveLength(1);
  const c = await react(card(name, { phasing }) as CardPageData);
  expect(paragraphs(c).filter((t) => t === sentence), "rendered once").toHaveLength(1);
  expect([...c.querySelectorAll("h2")].map((h) => h.textContent)).toContain("What it does in a deck");
});

test("the order's own fields (`fast`, `mv`) are never on the page", async () => {
  const phasing = CASES[0]![2];
  const html = cardPageHtml(card("Reality Ripple", { phasing, mv: 2 }), "x", "card");
  expect(html).not.toMatch(/\bfast\b|"mv"|\bmv\b/i);
  const c = await react(card("Reality Ripple", { phasing, mv: 2 }) as CardPageData);
  expect(c.textContent).not.toMatch(/\bfast\b|\bmv\b/i);
});

test("a phasing-only card shows no job glossary and no role link: it is not a job", async () => {
  const phasing = CASES[0]![2];
  const c = await react(card("Reality Ripple", { phasing }) as CardPageData);
  expect(c.textContent).not.toMatch(/How often it can happen|cheapest first/);
  expect(served(card("Reality Ripple", { phasing })).body.textContent).not.toMatch(/How often it can happen|cheapest first/);
});

test("beside a job line it follows it, and beside theft, fog and bounce it comes last: removal sentence, then phasing", async () => {
  const phasing = CASES[0]![2];
  const html = cardPageHtml(card("Mind Stone", { roles: ["ramp"], f: [null], phasing, bounce: { what: "a creature", dest: "its owner's hand", who: "anyone", scale: "one" }, fog: { says: "prevents all combat damage that would be dealt", when: "this turn", sym: true, who: "all", scale: "combat" }, theft: { what: "a creature" } }), "x", "card");
  const at = (t: string) => html.indexOf(t);
  expect(at("Mind Stone phases out an artifact")).toBeGreaterThan(at("Mind Stone returns a creature"));
  expect(at("Mind Stone returns a creature")).toBeGreaterThan(at("Mind Stone prevents all combat damage"));
  expect(at("Mind Stone prevents all combat damage")).toBeGreaterThan(at("Mind Stone takes control of a creature."));
  expect(at("Mind Stone takes control of a creature.")).toBeGreaterThan(at("Mind Stone is ramp"));
  const c = await react(card("Mind Stone", { roles: ["ramp"], f: [null], phasing, bounce: { what: "a creature", dest: "its owner's hand", who: "anyone", scale: "one" } }) as CardPageData);
  const ps = paragraphs(c);
  expect(ps.findIndex((t) => t.startsWith("Mind Stone phases out an artifact"))).toBeGreaterThan(ps.findIndex((t) => t.startsWith("Mind Stone returns a creature")));
  expect(ps.findIndex((t) => t.startsWith("Mind Stone returns a creature"))).toBeGreaterThan(ps.findIndex((t) => t.startsWith("Mind Stone is ramp")));
});

test("a card that is no phasing says nothing of it, served or rendered (Counterspell: no `phasing` on the record)", async () => {
  const d = served(card("Counterspell"));
  expect(d.body.textContent).not.toMatch(/phases out/);
  const c = await react(card("Counterspell") as CardPageData);
  expect(c.textContent).not.toMatch(/phases out/);
});

test("a commander page says nothing of phasing (commander pages need nothing in this unit)", () => {
  const html = cardPageHtml(card("Teferi, Master of Time", { commander: true, phasing: CASES[1]![2] }), "x", "commander");
  expect(html).not.toMatch(/phases out a creature/);
});
