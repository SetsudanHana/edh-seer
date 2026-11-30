import { cleanup, render, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router";
import { afterEach, expect, test } from "vitest";
import { fogSentence, type FogWire } from "@edh-seer/matcher/interaction-sentence";
import { cardPageHtml, type InjectableCard } from "./lib/inject.js";
import type { CardPageData } from "./lib/partners.js";
import { CardPage } from "./components/CardPage.js";

/** FOG, ONE PLAIN SENTENCE ON A CARD PAGE (#1886, owner 2026-11-30): beside the job lines, served and rendered the same, from the record's `fog`. */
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

const S = ", for every player and creature, opponents included";
const CASES: [string, string, FogWire][] = [
  ["Fog", "Fog prevents all combat damage that would be dealt this turn, for every player and creature, opponents included.", { says: "prevents all combat damage that would be dealt", when: "this turn", sym: true, who: "all", scale: "combat" }],
  ["Safe Passage", "Safe Passage prevents all damage that would be dealt to you and creatures you control this turn.", { says: "prevents all damage that would be dealt to you and creatures you control", when: "this turn", who: "you+", scale: "damage" }],
  ["Maze of Ith", "Maze of Ith prevents all combat damage that would be dealt to and by target attacking creature this turn, each time you activate it by tapping it.", { says: "prevents all combat damage that would be dealt to and by target attacking creature", when: "this turn", how: ", each time you activate it by tapping it", who: "creature", scale: "creature", often: "each" }],
  ["Spore Frog", "Spore Frog prevents all combat damage that would be dealt this turn, for every player and creature, opponents included, once, by sacrificing itself.", { says: "prevents all combat damage that would be dealt", when: "this turn", sym: true, how: ", once, by sacrificing itself", who: "all", scale: "combat", often: "once" }],
  ["Constant Mists", "Constant Mists prevents all combat damage that would be dealt this turn, for every player and creature, opponents included. It has buyback (sacrifice a land), so it can be cast again.", { says: "prevents all combat damage that would be dealt", when: "this turn", sym: true, buyback: "sacrifice a land", who: "all", scale: "combat" }],
  ["Teferi's Protection", "Teferi's Protection gives you protection from everything until your next turn, so all damage to you is prevented.", { says: "gives you protection from everything", when: "until your next turn", note: ", so all damage to you is prevented", who: "you", scale: "everything" }],
  ["Moment's Peace", "Moment's Peace prevents all combat damage that would be dealt this turn"+S+". It has flashback (2G), so it can be cast a second time from the graveyard.", { says: "prevents all combat damage that would be dealt", when: "this turn", sym: true, flashback: "2G", who: "all", scale: "combat" }],
];

test.each(CASES)("%s: the page says one sentence, served and rendered alike, under What it does in a deck", async (name, sentence, fog) => {
  expect(fogSentence(name, fog)).toBe(sentence);
  const d = served(card(name, { fog }));
  expect(d.querySelectorAll("h2")[0]!.textContent).toBe("What it does in a deck");
  expect(paragraphs(d).filter((t) => t === sentence), "served once").toHaveLength(1);
  const c = await react(card(name, { fog }) as CardPageData);
  expect(paragraphs(c).filter((t) => t === sentence), "rendered once").toHaveLength(1);
  expect([...c.querySelectorAll("h2")].map((h) => h.textContent)).toContain("What it does in a deck");
});

test("a fog-only card shows no job glossary and no role link: it is not a job", async () => {
  const fog = CASES[0]![2];
  const c = await react(card("Fog", { fog }) as CardPageData);
  expect(c.textContent).not.toMatch(/How often it can happen|cheapest first/);
  expect(served(card("Fog", { fog })).body.textContent).not.toMatch(/How often it can happen|cheapest first/);
});

test("beside a job line it follows it: Mind Stone's ramp sentence, then the fog sentence; beside theft, after it", async () => {
  const fog = CASES[0]![2];
  const html = cardPageHtml(card("Mind Stone", { roles: ["ramp"], f: [null], fog, theft: { what: "a creature" } }), "x", "card");
  expect(html.indexOf("Mind Stone prevents all combat damage")).toBeGreaterThan(html.indexOf("Mind Stone takes control of a creature."));
  expect(html.indexOf("Mind Stone takes control of a creature.")).toBeGreaterThan(html.indexOf("Mind Stone is ramp"));
  const c = await react(card("Mind Stone", { roles: ["ramp"], f: [null], fog }) as CardPageData);
  const ps = paragraphs(c);
  expect(ps.indexOf("Mind Stone prevents all combat damage that would be dealt this turn, for every player and creature, opponents included.")).toBeGreaterThan(ps.findIndex((t) => t.startsWith("Mind Stone is ramp")));
});

test("a card that is no fog says nothing of it, served or rendered (Healing Salve: no `fog` on the record)", async () => {
  const d = served(card("Healing Salve"));
  expect(d.body.textContent).not.toMatch(/prevents all|protection from everything/);
  const c = await react(card("Healing Salve") as CardPageData);
  expect(c.textContent).not.toMatch(/prevents all|protection from everything/);
});

test("a commander page says nothing of fog (commander pages need nothing in this unit)", () => {
  const html = cardPageHtml(card("Maze of Ith", { commander: true, fog: CASES[0]![2] }), "x", "commander");
  expect(html).not.toMatch(/prevents all/);
});
