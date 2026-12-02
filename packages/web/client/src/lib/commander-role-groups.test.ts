import { describe, expect, test } from "vitest";
import { countBannedWords } from "@edh-seer/data/banned-words";
import type { CommanderRolesWire } from "@edh-seer/matcher/commander-roles";
import { cardPageHtml, type InjectableCard } from "./inject.js";
import { roleGroupViews, rolesGlossary, strategyGlossary as STRATEGY_GLOSSARY_FOR, ROLES_HEADING, STRATEGY_HEADING } from "./commander-role-groups.js";

/** THE COMMANDER PAGE'S ROLE GROUPS (#1913), as the edge serves them: one view-model, printed by `rolesHtml` here and by `CommanderRoles.tsx` in the app. */
const rows = (k: number, edges = 5): [string, string, number][] => Array.from({ length: k }, (_, i) => [`Card ${i}`, `card-${i}`, edges - (i % 3)]);
const RG: CommanderRolesWire = {
  g: [
    { id: "consistency", total: 812, n: 0, rows: [] },
    { id: "ramp", total: 204, n: 143, rows: rows(10) },
    { id: "interaction", total: 1500, n: 2, rows: [["Swords", "swords", 3], ["Path", "path", 1]] },
    { id: "theft", total: null, n: 1, rows: [["Control Magic", "control-magic", 2]] },
    { id: "bounce", total: null, n: 1, rows: [["Into the Roil", "into-the-roil", 1]] },
    { id: "boardWipes", total: 60, n: 0, rows: [] },
  ],
  s: { n: 12, r: [["Sol Ring", "sol-ring", 4, 3], ["Arcane Signet", "arcane-signet", 1, 1]] },
  // A plan tag its themes list lacks: Alisaie's plan is [enters:elf, enters:legendary, enters:wizard, static:cost-reduction] and she lists no themes.
  plan: ["Cost reducers", "Elf ETBs", "Legends matter", "Wizard ETBs"],
};
const commander = (rg: CommanderRolesWire | undefined, identity = ["R", "G"]): InjectableCard => ({
  name: "Krenko", typeLine: "Legendary Creature", commander: true, emits: [], demands: [], partners: [], identity, ...(rg ? { rg } : {}),
} as InjectableCard);
const html = (rg: CommanderRolesWire | undefined, kind: "card" | "commander" = "commander") => cardPageHtml(commander(rg), "krenko", kind);
/** One group's HTML: from its `<h3 id>` to the next one. */
const sectionOf = (h: string, id: string): string => { const at = h.indexOf(`id="roles-${id}"`); const next = h.indexOf("<h3", at + 1); return h.slice(at, next < 0 ? undefined : next); };

describe("the served block", () => {
  test("a heading, one glossary line, a row of chips to every group, then the groups in the wire's order", () => {
    const h = html(RG);
    expect(h).toContain(`<h2>${ROLES_HEADING}</h2>`);
    expect(h).toContain('<nav aria-label="Jump to a group">');
    for (const id of ["consistency", "ramp", "interaction", "theft", "bounce", "boardWipes", "plan"]) {
      expect(h).toContain(`<a href="#roles-${id}">`);
      expect(h).toContain(`id="roles-${id}"`);
    }
    const order = ["consistency", "ramp", "interaction", "theft", "bounce", "boardWipes", "plan"].map((id) => h.indexOf(`<h3 id="roles-${id}"`));
    expect(order).toEqual([...order].sort((a, b) => a - b));
    expect(h).toContain(`<h3 id="roles-plan">${STRATEGY_HEADING}</h3>`);
  });

  test("a group lists its rows with their counts, says 10 of M when the cap cut it, and links the whole role in these colours", () => {
    const ramp = sectionOf(html(RG), "ramp");
    expect(ramp).toContain("10 of 143 cards with an edge, most edges first");
    expect(ramp).toContain('<a href="/cards/card-0">Card 0</a> — 5 edges');
    expect(ramp).toContain("— 4 edges</li>");
    expect(ramp).toContain("204 cards fill this role in these colours");
    expect(ramp).toContain('<a href="/cards?f=r%3Aramp&amp;colors=RG">Search 204 ramp cards in these colours</a>');
    expect(ramp.match(/<li>/g)!.length).toBe(10);
  });

  test("a whole list says its count without 'of', singular where it is one", () => {
    const wipes = sectionOf(html({ ...RG, g: [{ id: "boardWipes", total: 1, n: 1, rows: [["Wrath", "wrath", 1]] }] }), "boardWipes");
    expect(wipes).toContain("1 card with an edge, most edges first");
    expect(wipes).toContain("1 card fills this role in these colours");
    expect(wipes).toContain("— 1 edge</li>");
    expect(sectionOf(html(RG), "interaction")).toContain("2 cards with an edge, most edges first");
  });

  test("a role with several leaves links any of them", () => {
    const adv = sectionOf(html(RG), "consistency");
    expect(adv).toContain('href="/cards?fany=r%3Adraw&amp;fany=r%3AcardSelection&amp;fany=r%3AimpulseDraw&amp;fany=r%3AhandFill&amp;fany=r%3Atutor&amp;colors=RG"');
  });

  test("EMPTY GROUP: a role with no edged card prints its count and its link, never an empty list or a 'none' sentence", () => {
    for (const id of ["consistency", "boardWipes"]) {
      const g = sectionOf(html(RG), id);
      expect(g).toContain("cards fill this role in these colours");
      expect(g).toContain("<a href=\"/cards?");
      expect(g).not.toMatch(/<ol|<ul|<li/);
      expect(g).not.toMatch(/\bno\b|\bnone\b|\bnothing\b|\bnot\b|\bzero\b|\b0 cards\b|\bempty\b/i);
      expect(g).not.toContain("with an edge");
    }
  });

  test("a colourless deck links the colourless search, not every colour", () => {
    const h = cardPageHtml(commander(RG, []), "krenko", "commander");
    expect(h).toContain("colors=C");
  });

  test("interaction kinds are their own groups, titled by kind and carrying no total or link", () => {
    const h = html(RG);
    const theft = sectionOf(h, "theft");
    expect(theft).toContain("Interaction: theft");
    expect(theft).toContain('<a href="/cards/control-magic">Control Magic</a> — 2 edges');
    expect(theft).not.toContain("fill this role");
    expect(theft).not.toContain('href="/cards?');
    expect(sectionOf(h, "bounce")).toContain("Interaction: bounce");
    expect(sectionOf(h, "interaction")).not.toContain("Control Magic");
  });

  test("strategy: each row says its edges and how many are on plan, and on-plan is never alone", () => {
    const h = html(RG);
    expect(h).toContain("2 of 12");
    const plan = sectionOf(h, "plan");
    expect(plan).toContain("— 4 edges, 3 on plan</li>");
    expect(plan).toContain("— 1 edge, 1 on plan</li>");
    expect(plan.match(/on plan/g)!.length).toBeGreaterThanOrEqual(2);
    for (const m of plan.matchAll(/(\d+) edges?, (\d+) on plan/g)) expect(Number(m[2])).toBeLessThanOrEqual(Number(m[1]));
  });

  test("a strategy group with no on-plan card prints nothing, and neither does its chip", () => {
    const h = html({ ...RG, s: { n: 0, r: [] } });
    expect(h).not.toContain(`>${STRATEGY_HEADING}<`);
    expect(h).not.toContain('href="#roles-plan"');
  });

  test("an unread commander (no abilities) prints no block even if its record carries `rg`", () => {
    expect(cardPageHtml({ ...commander(RG), abilities: [] } as InjectableCard, "krenko", "commander")).not.toContain(ROLES_HEADING);
  });

  test("no `rg` (an artifact before #1913), or a card page, prints no block", () => {
    expect(html(undefined)).not.toContain(ROLES_HEADING);
    expect(html(RG, "card")).not.toContain(ROLES_HEADING);
  });

  test("the words carry no verdict", () => {
    const text = new DOMParser().parseFromString(html(RG), "text/html").body.textContent ?? "";
    expect(countBannedWords(text)).toEqual({});
    expect(text).not.toMatch(/\b(best|must-have|top|great|perfect)\b/i);
  });
});

describe("the strategy group names its plan itself (the plan is `planTags`, not the themes list)", () => {
  test("the plan's words are printed, and the sentence no longer points at the themes list", () => {
    const h = html(RG);
    expect(h).toContain("Its plan: Cost reducers, Elf ETBs, Legends matter, Wizard ETBs.");
    expect(h).not.toContain("themes listed above");
    expect(STRATEGY_GLOSSARY_FOR(["A"], 1)).not.toMatch(/themes listed/);
  });

  test("under two commanders it is the union of both plans, and says so", () => {
    expect(STRATEGY_GLOSSARY_FOR(["Cost reducers", "Elf ETBs"], 2)).toContain("Their plan, both commanders' plans together: Cost reducers, Elf ETBs.");
  });
});

describe("two commanders (`?with=`): the wording says whose edges, and that the count adds them", () => {
  const v = roleGroupViews(RG, ["R", "G"], 2);
  test("the glossary says 'these commanders' and that a kind of edge both share counts twice", () => {
    expect(rolesGlossary(2)).toContain("with these commanders");
    expect(rolesGlossary(2)).toMatch(/adds the edges it has with each commander, so a kind of edge both share counts twice/);
    expect(rolesGlossary(1)).not.toContain("these commanders");
  });
  test("each group's list line says 'with an edge to these commanders'; one commander keeps 'with an edge'", () => {
    expect(v.groups.find((g) => g.id === "ramp")!.listLine).toBe("10 of 143 cards with an edge to these commanders, most edges first");
    expect(roleGroupViews(RG, ["R", "G"], 1).groups.find((g) => g.id === "ramp")!.listLine).toBe("10 of 143 cards with an edge, most edges first");
    expect(v.strategy!.listLine).toContain("these commanders");
  });
});

describe("a kind group says what it is a part of", () => {
  test("a short note, no search link, and the words carry no verdict", () => {
    const theft = sectionOf(html(RG), "theft");
    expect(theft).toContain("Interaction cards of this kind, not repeated in Interaction above.");
    expect(theft).not.toContain('href="/cards?');
    expect(countBannedWords(theft)).toEqual({});
  });
});

describe("the view-model", () => {
  test("is what both readers print: one group per wire group, chips for each, the strategy last", () => {
    const v = roleGroupViews(RG, ["R", "G"]);
    expect(v.groups.map((g) => g.id)).toEqual(["consistency", "ramp", "interaction", "theft", "bounce", "boardWipes"]);
    expect(v.chips.map((c) => c.anchor)).toEqual(["roles-consistency", "roles-ramp", "roles-interaction", "roles-theft", "roles-bounce", "roles-boardWipes", "roles-plan"]);
    expect(v.strategy?.rows.map((r) => r.text)).toEqual(["4 edges, 3 on plan", "1 edge, 1 on plan"]);
  });
});
