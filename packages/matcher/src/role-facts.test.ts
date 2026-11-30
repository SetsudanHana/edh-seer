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
