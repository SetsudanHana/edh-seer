import { describe, expect, test } from "vitest";
import { cardPageHtml, commandersHtml, groupPartnerRows, type InjectableCard } from "./inject.js";
import {
  COMMANDERS_EMPTY, COMMANDERS_HEADING, PARTNERS_HEADING, commanderEdges, commandersCountLine, moreVerifiedLine, onPlanEdges, verifiedEdges,
} from "./card-edges.js";

/** BLOCKS 2 AND 3 OF A CARD PAGE (#1910), as the edge serves them. */
const EV = "enters|creature|-|-";
const row = (n: number, over: Record<string, unknown> = {}) => ({
  name: `Partner ${n}`, slug: `partner-${n}`, score: 0.1, event: EV, reason: `When a goblin enters thanks to Sol Ring, Partner ${n} deals 1 damage`, ...over,
});
const card = (over: Partial<InjectableCard> = {}): InjectableCard => ({
  name: "Sol Ring", typeLine: "Artifact", commander: false, emits: [], demands: [], partners: [row(1), row(2)], ...over,
});
const cmdRows = (k: number): [string, string, number][] => Array.from({ length: k }, (_, i) => [`Cmdr ${i}`, `cmdr-${i}`, 20 - i]);

describe("block 2, in the served HTML", () => {
  test("lists the commanders in the artifact's order, each with its edge count, and says 20 of N", () => {
    const html = cardPageHtml(card({ cmd: { n: 143, r: cmdRows(20) } }), "sol-ring", "card");
    expect(html).toContain(`<h2>${COMMANDERS_HEADING}</h2>`);
    expect(html).toContain("<p>20 of 143 commanders, most edges first</p>");
    const at = (s: string) => html.indexOf(s);
    expect(at(">Cmdr 0<")).toBeGreaterThan(-1);
    expect(at(">Cmdr 0<")).toBeLessThan(at(">Cmdr 1<"));
    expect(html).toContain('<a href="/commanders/cmdr-0">Cmdr 0</a> — 20 edges');
    expect(html).toContain("— 1 edge</li>");
  });

  test("a whole list says its count without 'of'", () => {
    expect(commandersCountLine(7, 7)).toBe("7 commanders, most edges first");
    expect(commandersCountLine(1, 1)).toBe("1 commander, most edges first");
    expect(commandersCountLine(143, 20)).toBe("20 of 143 commanders, most edges first");
  });

  test("a card with no cell says so in one line, and the block is not hidden", () => {
    const html = cardPageHtml(card({ cmd: { n: 0, r: [] } }), "sol-ring", "card");
    expect(html).toContain(`<h2>${COMMANDERS_HEADING}</h2>`);
    expect(html).toContain(`<p>${COMMANDERS_EMPTY}</p>`);
    expect(html).not.toContain("<ol>\n      <li><a href=\"/commanders/");
  });

  test("an artifact without the matrix prints no block at all (no claim)", () => {
    expect(cardPageHtml(card(), "sol-ring", "card")).not.toContain(COMMANDERS_HEADING);
  });

  test("block 2 is a card page's: the commander page does not print it", () => {
    expect(cardPageHtml(card({ cmd: { n: 3, r: cmdRows(3) } }), "krenko", "commander")).not.toContain(COMMANDERS_HEADING);
  });

  test("it comes before block 3", () => {
    const html = cardPageHtml(card({ cmd: { n: 3, r: cmdRows(3) } }), "sol-ring", "card");
    expect(html.indexOf(COMMANDERS_HEADING)).toBeLessThan(html.indexOf(PARTNERS_HEADING));
  });

  test("commandersHtml escapes a name", () => {
    expect(commandersHtml({ n: 1, r: [["A <b> & B", "a-b", 2]] })).toContain("A &lt;b&gt; &amp; B");
  });
});

describe("block 3, in the served HTML", () => {
  test("is headed 'Cards it shares an edge with' and counts each row's verified edges", () => {
    const html = cardPageHtml(card({ partners: [row(1, { edges: 3 }), row(2, { edges: 1 })] }), "sol-ring", "card");
    expect(html).toContain(`<h2>${PARTNERS_HEADING}</h2>`);
    expect(html).not.toContain("Works well with");
    expect(html).toContain(verifiedEdges(3));
    expect(html).toContain(verifiedEdges(1));
  });

  test("'N more verified' is the withheld count, and absent at zero", () => {
    expect(cardPageHtml(card({ more: 12 }), "sol-ring", "card")).toContain(moreVerifiedLine(12));
    expect(moreVerifiedLine(12)).toMatch(/^12 more verified/);
    expect(cardPageHtml(card({ more: 0 }), "sol-ring", "card")).not.toContain("more verified");
    expect(cardPageHtml(card(), "sol-ring", "card")).not.toContain("more verified");
  });

  test("the commander page keeps its own heading and shows no edge counts", () => {
    const html = cardPageHtml(card({ commander: true, partners: [row(1, { edges: 3 })], more: 4 }), "sol-ring", "commander");
    expect(html).toContain("<h2>Works well with</h2>");
    expect(html).not.toContain("verified edge");
    expect(html).not.toContain("more verified");
  });

  test("on-plan is absent from the served page: it needs a commander context, which only the app has", () => {
    expect(cardPageHtml(card({ partners: [row(1, { edges: 3 })] }), "sol-ring", "card")).not.toContain("on-plan");
  });
});

describe("the tie-break in a group", () => {
  test("edge count first, then specificity, then name-index position", () => {
    const rows = [row(1, { edges: 1, score: 0.9, pos: 40 }), row(2, { edges: 3, score: 0.1, pos: 5 }), row(3, { edges: 3, score: 0.5, pos: 30 }), row(4, { edges: 3, score: 0.5, pos: 20 }), row(5, { edges: 1, score: 0.9, pos: 10 })];
    expect(groupPartnerRows(rows)[0]!.rows.map((r) => r.slug)).toEqual(["partner-4", "partner-3", "partner-2", "partner-5", "partner-1"]);
  });

  /** THE REVIEWER'S CASE. The build chooses rows by score, then width (a payoff for exactly this card's kind before one for any of six kinds), then degree. The artifact therefore stores the
   *  width-1 card ahead of the width-2 card even where the width-2 card sits at the LOWER name-index position. With equal edges and equal specificity the page must list the lower position
   *  first, whatever order the shard holds them in. */
  test("two payoffs with equal edges and score list by position, not by the width that ordered the artifact", () => {
    const narrow = row(1, { edges: 2, score: 0.2, pos: 90 }); // width 1: first in the artifact
    const wide = row(2, { edges: 2, score: 0.2, pos: 7 }); // width 2, lower position
    expect(groupPartnerRows([narrow, wide])[0]!.rows.map((r) => r.slug)).toEqual(["partner-2", "partner-1"]);
    expect(groupPartnerRows([wide, narrow])[0]!.rows.map((r) => r.slug)).toEqual(["partner-2", "partner-1"]);
  });

  test("an unread row stays after the read ones, ordered the same way", () => {
    const rows = [row(1, { edges: 9, unread: true, pos: 1 }), row(2, { edges: 1, pos: 2 }), row(3, { edges: 2, pos: 3 }), row(4, { edges: 5, unread: true, pos: 4 })];
    expect(groupPartnerRows(rows)[0]!.rows.map((r) => r.slug)).toEqual(["partner-3", "partner-2", "partner-1", "partner-4"]);
  });

  test("rows with no count or position (an older artifact) keep their order", () => {
    const rows = [row(3), row(1), row(2)];
    expect(groupPartnerRows(rows)[0]!.rows.map((r) => r.slug)).toEqual(["partner-3", "partner-1", "partner-2"]);
  });
});

describe("wording", () => {
  test("counts agree in number", () => {
    expect(commanderEdges(1)).toBe("1 edge");
    expect(commanderEdges(2)).toBe("2 edges");
    expect(onPlanEdges(1)).toBe("1 on-plan edge");
    expect(onPlanEdges(1234)).toBe("1,234 on-plan edges");
    expect(verifiedEdges(1)).toBe("1 verified edge");
  });
});
