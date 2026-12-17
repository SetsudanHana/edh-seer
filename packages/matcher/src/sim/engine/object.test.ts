/** THE OBJECT FILTER (E5b T1): every key of `SubjectFilter` is classed, and the evaluated ones are read. */
import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";
import { FILTER_CLASS, filterGaps, objectSatisfies, type ObjectFacts } from "./object.js";

/** The keys of `interface SubjectFilter` in the tagger's schema, read off its source: an interface has no runtime keys, and a key added there must fail HERE until it is classed. */
function schemaKeys(): string[] {
  const src = readFileSync(new URL("../../../../tagger/src/schema.ts", import.meta.url), "utf8");
  const start = src.indexOf("export interface SubjectFilter {");
  const end = src.indexOf("\n}\n", start);
  const body = src.slice(start, end).split("\n");
  return body.filter((l) => /^ {2}[a-zA-Z]+\??:/.test(l)).map((l) => /^ {2}([a-zA-Z]+)/.exec(l)![1]!);
}

const obj = (o: Partial<ObjectFacts> = {}): ObjectFacts => ({ isSelf: false, controller: "you", types: ["creature"], subtypes: ["elf", "druid"], supertypes: [], token: false, manaValue: 2, power: 1, toughness: 1, colors: ["g"], tapped: false, ...o });

describe("the SubjectFilter key census", () => {
  test("every key of the schema is classed, and every classed key is in the schema", () => {
    const keys = schemaKeys();
    expect(keys.length).toBeGreaterThan(70);
    expect(keys.filter((k) => !(k in FILTER_CLASS))).toEqual([]);
    expect(Object.keys(FILTER_CLASS).filter((k) => !keys.includes(k))).toEqual([]);
  });
  test("each key is `evaluated` or is named `filter: <key>` when used", () => {
    for (const k of schemaKeys()) {
      const cls = FILTER_CLASS[k as keyof typeof FILTER_CLASS];
      expect(["evaluated", "unhandled"]).toContain(cls);
      const probe = { [k]: k === "stats" ? [{ metric: "power", op: "gte", value: 1 }] : k === "control" ? "you" : k === "ref" ? "trigger" : k === "type" ? "creature" : k === "notType" || k === "allTypes" ? ["creature"] : true } as never;
      if (cls === "unhandled") expect(filterGaps(probe)).toEqual([`filter: ${k}`]);
      else expect(filterGaps(probe)).toEqual([]);
    }
  });
  test("the closed evaluated list is the brief's", () => {
    const ev = Object.entries(FILTER_CLASS).filter(([, c]) => c === "evaluated").map(([k]) => k).sort();
    expect(ev).toEqual(["allTypes", "basic", "colors", "control", "legendary", "notColors", "notSubtype", "notType", "other", "scope", "self", "snow", "stats", "subtype", "tapped", "token", "type"]);
  });
});

describe("objectSatisfies", () => {
  test("self, other, control", () => {
    expect(objectSatisfies({ self: true, control: "you", token: null }, obj({ isSelf: true }))).toBe(true);
    expect(objectSatisfies({ self: true, control: "you", token: null }, obj())).toBe(false);
    expect(objectSatisfies({ other: true, control: "you", token: null }, obj({ isSelf: true }))).toBe(false);
    expect(objectSatisfies({ control: "opp", token: null }, obj())).toBe(false);
    expect(objectSatisfies({ control: "any", token: null }, obj({ controller: "opp" }))).toBe(true);
  });
  test("card types: type is an OR, allTypes an AND, notType excludes", () => {
    expect(objectSatisfies({ type: ["instant", "creature"], control: "any", token: null }, obj())).toBe(true);
    expect(objectSatisfies({ type: "land", control: "any", token: null }, obj())).toBe(false);
    expect(objectSatisfies({ allTypes: ["artifact", "creature"], control: "any", token: null }, obj({ types: ["artifact", "creature"] }))).toBe(true);
    expect(objectSatisfies({ allTypes: ["artifact", "creature"], control: "any", token: null }, obj())).toBe(false);
    expect(objectSatisfies({ notType: ["land"], control: "any", token: null }, obj({ types: ["land"] }))).toBe(false);
  });
  test("subtypes and supertypes", () => {
    expect(objectSatisfies({ subtype: "Elf", control: "any", token: null }, obj())).toBe(true);
    expect(objectSatisfies({ notSubtype: ["elf"], control: "any", token: null }, obj())).toBe(false);
    expect(objectSatisfies({ basic: true, control: "any", token: null }, obj({ types: ["land"], supertypes: ["basic"] }))).toBe(true);
    expect(objectSatisfies({ basic: true, control: "any", token: null }, obj({ types: ["land"] }))).toBe(false);
    expect(objectSatisfies({ legendary: false, control: "any", token: null }, obj({ supertypes: ["legendary"] }))).toBe(false);
  });
  test("token and nontoken, tapped and untapped", () => {
    expect(objectSatisfies({ token: true, control: "any" }, obj({ token: true }))).toBe(true);
    expect(objectSatisfies({ token: false, control: "any" }, obj({ token: true }))).toBe(false);
    expect(objectSatisfies({ token: null, control: "any" }, obj({ token: true }))).toBe(true);
    expect(objectSatisfies({ tapped: false, control: "any", token: null }, obj({ tapped: true }))).toBe(false);
    expect(objectSatisfies({ tapped: true, control: "any", token: null }, obj({ tapped: true }))).toBe(true);
  });
  test("mana value, power and toughness against a number", () => {
    const f = (metric: "power" | "toughness" | "mana-value", op: "lte" | "gte" | "eq" | "odd", value?: number) => ({ stats: [{ metric, op, ...(value === undefined ? {} : { value }) }], control: "any" as const, token: null });
    expect(objectSatisfies(f("mana-value", "lte", 3), obj())).toBe(true);
    expect(objectSatisfies(f("mana-value", "gte", 3), obj())).toBe(false);
    expect(objectSatisfies(f("power", "eq", 1), obj())).toBe(true);
    expect(objectSatisfies(f("toughness", "gte", 2), obj())).toBe(false);
    expect(objectSatisfies(f("mana-value", "odd"), obj({ manaValue: 3 }))).toBe(true);
    expect(objectSatisfies(f("power", "gte", 0), obj({ power: undefined }))).toBe(false);
  });
  test("a stats predicate against another object, a variable or a total is a gap, never met", () => {
    const vs = { stats: [{ metric: "power", op: "lte", vs: "power" }], control: "any", token: null } as never;
    expect(filterGaps(vs)).toEqual(["filter: stats"]);
    expect(objectSatisfies(vs, obj())).toBe(false);
    expect(filterGaps({ stats: [{ metric: "mana-value", op: "lte", variable: true }], control: "any", token: null } as never)).toEqual(["filter: stats"]);
  });
  test("colour: colors is an OR, notColors excludes; letters or names", () => {
    expect(objectSatisfies({ colors: ["green", "red"], control: "any", token: null }, obj())).toBe(true);
    expect(objectSatisfies({ colors: ["red"], control: "any", token: null }, obj())).toBe(false);
    expect(objectSatisfies({ notColors: ["G"], control: "any", token: null }, obj())).toBe(false);
  });
  test("a filter with an unhandled key satisfies nothing", () => {
    expect(objectSatisfies({ keyword: ["flying"], control: "any", token: null }, obj())).toBe(false);
    expect(filterGaps({ keyword: ["flying"], zone: "graveyard", control: "any", token: null })).toEqual(["filter: keyword", "filter: zone"]);
  });

  test("`permanent` is any permanent type; `spell` is no card type and is a gap, never a silent never-match", () => {
    const f = { type: "permanent", control: "any", token: null } as never;
    for (const t of ["land", "creature", "artifact", "enchantment", "planeswalker", "battle"]) expect(objectSatisfies(f, obj({ types: [t] }))).toBe(true);
    expect(objectSatisfies(f, obj({ types: ["instant"] }))).toBe(false);
    expect(objectSatisfies({ notType: ["permanent"], control: "any", token: null }, obj({ types: ["instant"] }))).toBe(true);
    expect(objectSatisfies({ notType: ["permanent"], control: "any", token: null }, obj({ types: ["land"] }))).toBe(false);
    expect(filterGaps(f)).toEqual([]);
    expect(filterGaps({ type: "spell", control: "any", token: null })).toEqual(["filter: type spell"]);
    expect(filterGaps({ type: ["instant", "spell"], control: "any", token: null })).toEqual(["filter: type spell"]);
    expect(objectSatisfies({ type: "spell", control: "any", token: null }, obj({ types: ["instant"] }))).toBe(false);
  });
});
