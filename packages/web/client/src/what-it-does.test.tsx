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
  "read": { f: [[2, 2, 2, [[2, 1, 2, 1, 0]]]], says: ["Mind Stone is ramp, as our rules read it.", "Repeats: once each turn.", "Costs 2 mana to cast and use once.", "Makes 1 mana the first time, for 2 mana counting the cast; after that up to 1 mana each time, for no mana."] },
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
