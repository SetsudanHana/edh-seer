import { cleanup, render, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router";
import { afterEach, expect, test } from "vitest";
import { cardPageHtml, type InjectableCard } from "./lib/inject.js";
import type { CardPageData } from "./lib/partners.js";
import { CardPage } from "./components/CardPage.js";

/** "WHAT IT DOES IN A DECK" IS A COUNT-ONLY SENTENCE (#1868): the card's role and its shown facts, no target. The words that judged a deck against one -- over, under, total, target -- may not come back,
 *  and the sentence is not itself a link to deck analysis. ("turn" is fine: "once each turn" says how often.) */
afterEach(cleanup);
const JUDGES = /\b(over|under|total|target)\b/i;
const card = (f: unknown): InjectableCard & CardPageData => ({
  name: "Mind Stone", typeLine: "Artifact", commander: false, emits: [], demands: [], partners: [], roles: ["ramp"], f, identity: [], abilities: [],
} as unknown as InjectableCard & CardPageData);

const FACTS: Record<string, { f: unknown; says: string[] }> = {
  "read": { f: [[2, 2, 2, [[2, 1, 2, 1, 0]]]], says: ["Mind Stone is ramp, as our rules read it.", "Repeats: once each turn.", "Costs 2 mana to cast and use once.", "Makes 1 mana for the 2 mana spent casting and using it; after that up to 1 mana each time, for no mana."] },
  "not read": { f: [[null, null, null, null]], says: ["Repeats: not read.", "Cost: not read.", "Amount made: not read."] },
  "no f on the record": { f: undefined, says: ["Repeats: not read.", "Cost: not read."] },
  "role defines none": { f: [null], says: ["Mind Stone is ramp, as our rules read it."] },
};

function servedSentence(c: InjectableCard): string {
  const doc = new DOMParser().parseFromString(cardPageHtml(c, "mind-stone", "card"), "text/html");
  const h = [...doc.querySelectorAll("h2")].find((x) => x.textContent === "What it does in a deck")!;
  expect(h, "the section is served").toBeDefined();
  const ps = [...doc.querySelectorAll("p")].filter((p) => h.compareDocumentPosition(p) & Node.DOCUMENT_POSITION_FOLLOWING);
  const p = ps.find((x) => x.textContent!.startsWith("Mind Stone is"))!;
  expect(p.querySelector("a"), "the sentence links nowhere").toBeNull();
  return p.textContent!;
}
async function reactSentence(c: CardPageData): Promise<string> {
  const { container } = render(<MemoryRouter initialEntries={["/cards/mind-stone"]}><Routes><Route path="/cards/:slug" element={<CardPage load={async () => c} />} /></Routes></MemoryRouter>);
  await waitFor(() => expect(container.querySelector("h1")).not.toBeNull());
  const p = [...container.querySelectorAll("p")].find((x) => x.textContent!.startsWith("Mind Stone is"))!;
  expect(p, "the sentence renders").toBeDefined();
  expect(p.querySelector("a"), "the sentence links nowhere").toBeNull();
  return p.textContent!;
}

test.each(Object.keys(FACTS))("what it does, facts %s: served and React say the same, with no judging word", async (name) => {
  const { f, says } = FACTS[name]!;
  const a = servedSentence(card(f));
  const b = await reactSentence(card(f));
  expect(b).toBe(a);
  expect(a).not.toMatch(JUDGES);
  for (const s of says) expect(a, name).toContain(s);
});

test("the old over/under paragraph is gone from both pages", async () => {
  const html = cardPageHtml(card([[2, 2, 2]]), "mind-stone", "card");
  expect(html).not.toMatch(/over or under|Paste your deck/i);
  await reactSentence(card([[2, 2, 2]]));
  expect(document.body.textContent).not.toMatch(/over or under|Paste your deck/i);
});

/** EVERY ROLE CARD SHOWS IT (owner, 2026-11-30): the old floor (fewer than 3 partners) rendered it on no page of the real build, since every one of
 *  the 15,091 role cards had 3 or more. A card with partners shows the section too, before "Cards it shares an edge with". The React half is in
 *  `section-glossary.test.tsx`, which mounts a page with partners. */
test("a role card with partners shows the section, before Cards it shares an edge with (served)", () => {
  const partners = ["Thran Dynamo", "Gilded Lotus", "Basalt Monolith"].map((name) => ({
    name, slug: name.toLowerCase().replace(/ /g, "-"), score: 0.1, event: "add-mana|-|-|t", reason: `${name} makes mana`,
  }));
  const c = { ...card([[1, 2, 2, [[2, 1, 2, 1, 0]]]]), partners } as unknown as InjectableCard & CardPageData;
  const doc = new DOMParser().parseFromString(cardPageHtml(c, "mind-stone", "card"), "text/html");
  const heads = [...doc.querySelectorAll("h2")].map((h) => h.textContent);
  expect(heads.indexOf("What it does in a deck")).toBeGreaterThanOrEqual(0);
  expect(heads.indexOf("What it does in a deck")).toBeLessThan(heads.indexOf("Cards it shares an edge with"));
  expect(servedSentence(c)).toContain("Repeats: once each time it untaps.");
});

test("a card with no job shows no section", () => {
  const html = cardPageHtml({ ...card(undefined), roles: undefined } as unknown as InjectableCard, "mind-stone", "card");
  expect(html).not.toContain("What it does in a deck");
});

/** A CARD WITH TWO JOBS SAYS BOTH (#1868 phone review: Mind Stone's draw was missing), one sentence each, served and React alike. */
test("a card with two jobs gets a sentence for each", async () => {
  const c = { ...card([[1, 2, 2, [[2, 1, 2, 1, 0]]], [0, 3, 2, [[0, 1, 3, 1, 3]]]]), roles: ["ramp", "draw"] } as unknown as InjectableCard & CardPageData;
  const doc = new DOMParser().parseFromString(cardPageHtml(c, "mind-stone", "card"), "text/html");
  const served = [...doc.querySelectorAll("p")].map((p) => p.textContent!).filter((t) => t.startsWith("Mind Stone is"));
  expect(served).toEqual([
    "Mind Stone is ramp, as our rules read it. Repeats: once each time it untaps. Costs 2 mana to cast and use once. Makes 1 mana for the 2 mana spent casting and using it; after that up to 1 mana each time, for no mana.",
    "Mind Stone is card draw, as our rules read it. Repeats: once. Costs 3 mana to cast and use once. Adds 1 card to your hand for 3 mana.",
  ]);
  const { container } = render(<MemoryRouter initialEntries={["/cards/mind-stone"]}><Routes><Route path="/cards/:slug" element={<CardPage load={async () => c} />} /></Routes></MemoryRouter>);
  await waitFor(() => expect(container.querySelector("h1")).not.toBeNull());
  expect([...container.querySelectorAll("p")].map((p) => p.textContent!).filter((t) => t.startsWith("Mind Stone is"))).toEqual(served);
});

/** THE ROLE LINK (#1873): after each job's sentence, outside it, served as a plain <a> and by React as a <Link>, with the same href and words. */
test("each job has a role link outside its sentence: served and React agree, and it opens search on the role, sorted by cost", async () => {
  const c = { ...card([[1, 2, 2, [[2, 1, 2, 1, 0]]], [0, 3, 2, [[0, 1, 3, 1, 3]]]]), roles: ["ramp", "draw"] } as unknown as InjectableCard & CardPageData;
  const doc = new DOMParser().parseFromString(cardPageHtml(c, "mind-stone", "card"), "text/html");
  const served = [...doc.querySelectorAll("a")].filter((a) => /cheapest first/.test(a.textContent!)).map((a) => [a.getAttribute("href"), a.textContent]);
  expect(served).toEqual([
    ["/cards?f=r:ramp&sort=cost", "More ramp cards, cheapest first"],
    ["/cards?f=r:draw&sort=cost", "More draw cards, cheapest first"],
  ]);
  const { container } = render(<MemoryRouter initialEntries={["/cards/mind-stone"]}><Routes><Route path="/cards/:slug" element={<CardPage load={async () => c} />} /></Routes></MemoryRouter>);
  await waitFor(() => expect(container.querySelector("h1")).not.toBeNull());
  const react = [...container.querySelectorAll("a")].filter((a) => /cheapest first/.test(a.textContent!)).map((a) => [a.getAttribute("href"), a.textContent]);
  expect(react).toEqual(served);
  expect(JUDGES.test(served.map((s) => s[1]).join(" "))).toBe(false);
});

test("a card with no job has no role link", () => {
  const html = cardPageHtml({ ...card(undefined), roles: undefined } as unknown as InjectableCard, "mind-stone", "card");
  expect(html).not.toContain("cheapest first");
});
