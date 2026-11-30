/** #1866: the name index carries each role's SHOWN facts, and the client reads them back as `ingredients()` and
 *  `spanOf` compute them. The test decodes the way the client does: through JSON, with `decodeRoleFacts`. */
import { expect, test } from "vitest";
import fixtures from "./quality.fixtures.json" with { type: "json" };
import { ingredients, roleFacts, rolesOfCard, type Role } from "./quality.js";
import { bestPerFamily, ratesOf, spanOf } from "./rate.js";
import { decodeRoleFacts, NOT_READ, type RoleFactsWire } from "./role-facts.js";
import { BUILD_CATEGORIES } from "./build.js";
import type { DeckCard } from "./types.js";

const YIELD_FAMILIES: Partial<Record<Role, string[]>> = { ramp: ["mana", "search"], draw: ["cards"], tutor: ["search"], burn: ["damage"] };
const entryOf = (d: DeckCard) => {
  const roles = rolesOfCard(d);
  const row = { r: roles.map((r) => BUILD_CATEGORIES.indexOf(r)), f: roles.map((r) => roleFacts(d, r)) };
  return { roles, wire: JSON.parse(JSON.stringify(row)) as { r: number[]; f: RoleFactsWire[] } };
};

test("round trip: every fixture card's decoded facts equal what ingredients() and spanOf compute", () => {
  let checked = 0, rated = 0;
  for (const name of Object.keys(fixtures)) {
    const d = fixtures[name as keyof typeof fixtures] as unknown as DeckCard;
    const { roles, wire } = entryOf(d);
    const decoded = decodeRoleFacts(wire);
    for (const role of roles) {
      const got = decoded.get(BUILD_CATEGORIES.indexOf(role))!;
      const ing = ingredients(d, role);
      expect(got.repeats, `${name} ${role} repeats`).toBe(ing.frequency ?? NOT_READ);
      expect(got.cost, `${name} ${role} cost`).toBe(ing.manaValue ?? NOT_READ);
      expect(got.timing, `${name} ${role} timing`).toBe(ing.timing ?? NOT_READ);
      const families = YIELD_FAMILIES[role];
      if (!families) { expect("rate" in got, `${name} ${role} defines no rate`).toBe(false); }
      else if (got.rate === NOT_READ) { expect(Object.keys(ing).length === 0 || bestPerFamily(ratesOf(d)).every((r) => !families.includes(r.family))).toBe(true); }
      else {
        const want = bestPerFamily(ratesOf(d)).filter((r) => families.includes(r.family)).map((r) => ({ family: r.family, span: spanOf(r) }));
        expect(got.rate).toEqual(want);
        rated++;
      }
      checked++;
    }
  }
  expect(checked).toBeGreaterThan(20);
  expect(rated).toBeGreaterThan(3); // the fixture really exercises a rate
});

test("never a percentile: the index stores no rateFloor/rateCeiling number", () => {
  const d = fixtures["Mind Stone"] as unknown as DeckCard;
  const f = roleFacts(d, "ramp");
  expect(f[3]).toBeTruthy();
  expect(JSON.stringify(f)).not.toMatch(/rate(Floor|Ceiling)/);
});

test("defined but unread is 'not read'; a role the card does not fill has no facts", () => {
  const ballista = fixtures["Walking Ballista"] as unknown as DeckCard; // {X}{X}: cost not read
  const roles = rolesOfCard(ballista);
  const { wire } = entryOf(ballista);
  const decoded = decodeRoleFacts(wire);
  for (const r of roles) if (ingredients(ballista, r).manaValue === undefined) expect(decoded.get(BUILD_CATEGORIES.indexOf(r))!.cost).toBe(NOT_READ);
  expect(decodeRoleFacts({ r: [0] })).toEqual(new Map()); // an old cached index: no facts, no guess
});

test("the row the index builder emits: a land's `lands` slot is skipped, not 'not read'; a dual-role land keeps its real role", async () => {
  const { buildPartnerArtifact } = await import("./partners-core.js");
  const { default: goldfish } = await import("./fixtures/goldfish-cards.json", { with: { type: "json" } });
  const tower = (goldfish as unknown as DeckCard[]).find((c) => c.card.name === "Command Tower")!;
  const cards = [tower, fixtures["Boseiju, Who Endures"], fixtures["Swords to Plowshares"], fixtures["Mind Stone"]] as unknown as DeckCard[];
  const { index } = buildPartnerArtifact(cards, {});
  const row = (n: string) => index.find((e) => e.name === n)!;
  const landCode = BUILD_CATEGORIES.indexOf("lands");
  for (const n of ["Command Tower", "Boseiju, Who Endures"]) {
    const e = row(n);
    expect(e.r, n).toContain(landCode);
    expect(e.f![e.r!.indexOf(landCode)], `${n} lands slot`).toBeNull();
    expect(decodeRoleFacts(e).has(landCode)).toBe(false);
  }
  const bos = row("Boseiju, Who Endures");
  expect(bos.r!.length, "Boseiju is a dual-role land").toBeGreaterThan(1);
  expect(bos.f!.filter((s) => s !== null).length).toBe(bos.r!.length - 1);
  expect(row("Command Tower").f!.every((s) => s === null)).toBe(true);
  // a role slot of a card that fills it is still written, and still equals roleFacts
  const mind = row("Mind Stone");
  const rampAt = mind.r!.indexOf(BUILD_CATEGORIES.indexOf("ramp"));
  expect(mind.f![rampAt]).toEqual(JSON.parse(JSON.stringify(roleFacts(fixtures["Mind Stone"] as unknown as DeckCard, "ramp"))));
});
