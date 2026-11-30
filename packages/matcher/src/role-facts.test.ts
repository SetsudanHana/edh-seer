/** #1866: the name index carries each role's SHOWN facts, and the client reads them back as `ingredients()` and
 *  `spanOf` compute them. The test decodes the way the client does: through JSON, with `decodeRoleFacts`. */
import { expect, test } from "vitest";
import fixtures from "./quality.fixtures.json" with { type: "json" };
import { ingredients, roleFacts, rolesOfCard, type Role } from "./quality.js";
import { bestPerFamily, ratesOf, spanOf } from "./rate.js";
import { decodeRoleFacts, factsOfJob, NOT_READ, ratePhrase, roleFactsSentence, type RoleFactsWire } from "./role-facts.js";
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

/** #1868: the count-only sentence. Plain words, attributed to our rules, and never a word that judged a deck against a target. */
test("the sentence reads repeats, cost as charged and the rate span in plain words", () => {
  const sentence = (f: RoleFactsWire | null) => roleFactsSentence("Mind Stone", "ramp", f && decodeRoleFacts({ r: [0], f: [f] }).get(0)!);
  expect(sentence([4, 0, 2, [[2, 1, 0, 1, 0]]])).toBe("Mind Stone is ramp, as our rules read it. Repeats: as often as you can pay. Costs no mana to cast and use once. Makes 1 mana for no mana.");
  // THE COST IS CAST PLUS ONE USE, PAID ONCE (review): never "each time".
  expect(sentence([1, 2, 2, [[2, 1, 2, 1, 0]]])).toBe("Mind Stone is ramp, as our rules read it. Repeats: once each time it untaps. Costs 2 mana to cast and use once. Makes 1 mana for the 2 mana spent casting and using it; after that up to 1 mana each time, for no mana.");
  expect(sentence([0, 1, 2])).toBe("Mind Stone is ramp, as our rules read it. Repeats: once. Costs 1 mana to cast and use once.");
  // CLASS 3 IS A TRIGGER OR A LASTING EFFECT (Lightning Greaves is static): never "every time it triggers".
  expect(sentence([3, 2, 1])).toBe("Mind Stone is ramp, as our rules read it. Repeats: no set limit (a trigger or a lasting effect). Costs 2 mana to cast and use once.");
  expect(sentence([null, null, null, null])).toBe("Mind Stone is ramp, as our rules read it. Repeats: not read. Cost: not read. Amount made: not read.");
  expect(sentence(null)).toBe("Mind Stone is ramp, as our rules read it.");
  for (const f of [[0, 2, 2], [1, 2, 2], [2, 2, 2], [3, 2, 2], [4, 2, 2], [null, 0, 0], [4, 5, 1, [[0, 1, 2, 2, 2]]]] as RoleFactsWire[]) expect(sentence(f)).not.toMatch(/\b(over|under|total|target|cycle|triggers)\b|each time, for \d|to use\./i);
});

test("a rate row says its span per family", () => {
  expect(ratePhrase("mana", [1, 2, 2, 2])).toBe("makes 1–2 mana for 2 mana");
  // CARDS ARE NET OF WHAT IS GIVEN BACK (rate.ts), so the verb is what reaches the hand, not "draws" (Big Score draws 2).
  expect(ratePhrase("cards", [1, 3, 1, 3])).toBe("adds 1 card to your hand for 3 mana");
  expect(ratePhrase("cards", [0, 4, 1, 4])).toBe("adds 0–1 cards to your hand for 4 mana");
  expect(ratePhrase("search", [2, 3, 2, 3])).toBe("finds 2 cards for 3 mana");
  expect(ratePhrase("damage", [3, 1, 3, 1])).toBe("deals 3 damage for 1 mana");
  expect(ratePhrase("mana", [1, 2, null, 2])).toBe("makes at least 1 mana for 2 mana");
  // AN OPEN CEILING ON A ZERO FLOOR IS NOT "at least 0": the amount is the game's.
  expect(ratePhrase("cards", [0, 4, null, 4])).toBe("adds cards to your hand for 4 mana; how many depends on the game");
  // A SUMMONING-SICK DORK (Llanowar Elves): the delay belongs to the first use, so it is said there.
  expect(ratePhrase("mana", [1, 1, 1, 0, 1])).toBe("makes 1 mana, the turn after it is cast, for the 1 mana spent casting and using it; after that up to 1 mana each time, for no mana");
  expect(ratePhrase("cards", [1, 3, 1, 3, 1])).toBe("adds 1 card to your hand for 3 mana, the turn after");
});

test("a job's facts come off the record's roles and f; no f at all reads not read", () => {
  expect(factsOfJob(["draw", "ramp"], [null, [2, 2, 2, [[2, 1, 2, 1, 0]]]], "ramp")).toMatchObject({ repeats: 2, cost: 2 });
  expect(factsOfJob(["lands"], [null], "lands")).toBeNull();
  expect(factsOfJob(["ramp"], undefined, "ramp")).toEqual({ repeats: NOT_READ, cost: NOT_READ, timing: NOT_READ });
  expect(factsOfJob(["draw"], [[0, 1, 2]], "ramp")).toBeNull();
});

/** #1873: THE FACT ORDERS. A raw ladder, never a score; a fact that is not read sorts last in either direction. */
import { compareFact, FACT_NATURAL_DIR, FACT_ROLES, factTuple, perMana, RATE_FAMILY_OF, RATE_ROLES, ROLE_CODES } from "./role-facts.js";
import { ROLES, YIELD } from "./quality.js";

test("ROLE_CODES is the wire order of BUILD_CATEGORIES; RATE_ROLES and their families are quality.ts YIELD's; FACT_ROLES are quality.ts ROLES (every role but lands)", () => {
  expect([...ROLE_CODES]).toEqual([...BUILD_CATEGORIES]);
  expect(new Set(RATE_ROLES)).toEqual(new Set(Object.keys(YIELD)));
  for (const [role, families] of Object.entries(YIELD)) expect(RATE_FAMILY_OF[role], role).toBe(families![0]);
  expect(new Set(FACT_ROLES)).toEqual(new Set(ROLES));
  // and the wire agrees: a role carries a rate slot iff it is a rate role
  for (const name of Object.keys(fixtures)) {
    const d = fixtures[name as keyof typeof fixtures] as unknown as DeckCard;
    for (const role of rolesOfCard(d)) expect(roleFacts(d, role).length > 3, `${name} ${role}`).toBe(RATE_ROLES.includes(role));
  }
});

test("perMana: n per mana; a yield for no mana is the best there is (Infinity), nothing for nothing is 0, an open ceiling is Infinity", () => {
  expect(perMana(4, 2)).toBe(2);
  expect(perMana(1, 4)).toBe(0.25);
  expect(perMana(2, 0)).toBe(Infinity);
  expect(perMana(0, 0)).toBe(0);
  expect(perMana(0, 3)).toBe(0);
  expect(perMana(null, 3)).toBe(Infinity);
  expect(perMana(null, 0)).toBe(Infinity);
});

test("factTuple: rate reads ONE family, the role's own (ramp: mana); a card with no row in it is not read, never ranked on another family's row", () => {
  type Row = { family: "mana" | "search"; span: [number, number, number | null, number] };
  const mana: Row = { family: "mana", span: [2, 2, 4, 1] };
  const search: Row = { family: "search", span: [2, 3, 2, 3] };
  const facts = { repeats: 2, cost: 3, timing: 1, rate: [search, mana] };
  expect(factTuple(facts, "repeats", "ramp")).toEqual([2]);
  expect(factTuple(facts, "cost", "ramp")).toEqual([3]);
  expect(factTuple(facts, "timing", "ramp")).toEqual([1]);
  // the mana row although the search row is listed first: ceiling per mana 4/1, floor per mana 2/2
  expect(factTuple(facts, "rate", "ramp")).toEqual([4, 1]);
  // a search-only ramp card (Cultivate) has no mana row: not read
  expect(factTuple({ ...facts, rate: [search] }, "rate", "ramp")).toBeNull();
  // tutor's own family is search
  expect(factTuple({ ...facts, rate: [mana, search] }, "rate", "tutor")).toEqual([2 / 3, 2 / 3]);
  expect(factTuple({ ...facts, rate: [mana] }, "rate", "draw")).toBeNull();
  expect(factTuple({ ...facts, repeats: NOT_READ }, "repeats", "ramp")).toBeNull();
  expect(factTuple({ ...facts, rate: NOT_READ }, "rate", "ramp")).toBeNull();
  expect(factTuple({ ...facts, rate: [] }, "rate", "ramp")).toBeNull();
  expect(factTuple({ repeats: 1, cost: 1, timing: 1 }, "rate", "ramp")).toBeNull();
  expect(factTuple({ ...facts, rate: [mana] }, "rate", "targetedRemoval")).toBeNull();
  expect(factTuple(null, "cost", "ramp")).toBeNull();
});

test("compareFact: sign turns the order round, but a null is last either way and two nulls tie", () => {
  expect(compareFact([1], [2], 1)).toBeLessThan(0);
  expect(compareFact([1], [2], -1)).toBeGreaterThan(0);
  expect(compareFact([1, 5], [1, 2], 1)).toBeGreaterThan(0);
  expect(compareFact([Infinity], [Infinity], -1)).toBe(0);
  expect(compareFact([Infinity], [3], -1)).toBeLessThan(0);
  for (const sign of [1, -1] as const) {
    expect(compareFact(null, [0], sign)).toBeGreaterThan(0);
    expect(compareFact([0], null, sign)).toBeLessThan(0);
    expect(compareFact(null, null, sign)).toBe(0);
  }
  expect(FACT_NATURAL_DIR).toEqual({ repeats: "desc", cost: "asc", timing: "desc", rate: "desc" });
});
