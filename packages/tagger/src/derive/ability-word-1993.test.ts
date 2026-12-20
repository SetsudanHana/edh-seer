import { existsSync, readFileSync } from "node:fs";
import { markerIsFree, RULES_TERMS } from "./residue.js";
import { describe, expect, test } from "vitest";
import { deriveAsCorpus } from "../derive-worker.js";
import type { ClauseRecord } from "../canonicalize.js";
import type { Unit } from "../schema.js";
import fixtures from "./ability-word-1993.fixtures.json" with { type: "json" };

/** The stored clause records (`cardClauses.canonical`) and the oracle text of the cards, dumped from Mongo 2026-12-20 (DERIVE 633). */
type Fx = { source: Record<string, unknown> & { oracleText: string }; canonical: ClauseRecord[]; segmentHash?: string };
const F = fixtures as unknown as Record<string, Fx>;
const unitsOfCard = (name: string): Unit[] => { const f = F[name]!; return deriveAsCorpus({ doc: { oracleId: name, name, canonical: f.canonical, segmentHash: f.segmentHash } as never, source: f.source, isToken: false }).tags.units!; };
const unread = (name: string): string[] => unitsOfCard(name).flatMap((u) => u.read.unread);

/** E5b-F6 T12: an ability word has no rules meaning (CR 207.2c: it appears in italics at the beginning of some abilities, ties together cards with similar functionality, and has no special rules meaning), so the text after the dash prints the whole condition and the marker alone is no reason to leave a unit unread. The 207.2c list names the words; a word not on it (a flavor word, CR 207.2d) and a keyword that is no ability word (Max speed) may gate the text, and a word whose ability works from another zone (channel, renew, eminence, bloodrush) is read by the zone, so those stay unread. */
describe("an ability word the Comprehensive Rules list is no reason to leave a unit unread", () => {
  test.each([["Devoted Duelist", "Flurry"], ["Bloom Tender", "Vivid"], ["Akoum Flameseeker", "Cohort"], ["Aerial Formation", "Strive"], ["Barrel Down Sokenzan", "Sweep"], ["Colorstorm Stallion", "Opus"], ["Conciliator's Duelist", "Repartee"], ["Círdan the Shipwright", "Secret council"], ["Efflorescence", "Infusion"]])("%s (%s): no `cond: marker`", (name, word) => {
    expect(F[name]!.source.oracleText, name).toMatch(new RegExp(`(^|\\n)${word} —`, "i"));
    expect(unread(name), name).not.toContain("cond: marker");
  });
  test.each([["Arashi, the Sky Asunder", "Channel"], ["Adorned Crocodile", "Renew"], ["Edgar Markov", "Eminence"]])("%s (%s): an ability that works from another zone keeps the marker unread", (name, word) => {
    expect(F[name]!.source.oracleText, name).toMatch(new RegExp(`(^|\\n)${word} —`, "i"));
    expect(unread(name), name).toContain("cond: marker");
  });
  test.each([["Lord of Change", "Architect of Deception"], ["Canoptek Wraith", "Wraith Form"], ["Sporocyst", "Spore Chimney"]])("%s (%s): a flavor word has no rules meaning (CR 207.2d), so it is no reason to leave the unit unread", (name, word) => {
    expect(F[name]!.source.oracleText, name).toContain(`${word} —`);
    expect(unread(name), name).not.toContain("cond: marker");
  });
  test("Racers' Scoreboard (Max speed): a keyword the rules list (CR 702.178) may gate the text, so it stays unread", () => {
    expect(unread("Racers' Scoreboard")).toContain("cond: marker");
  });
  test("Lord of Change: the draw under the flavor word reads complete; only the flying line is unread", () => {
    const us = unitsOfCard("Lord of Change");
    expect(us.filter((u) => u.read.unread.length === 0).length).toBeGreaterThan(0);
    expect(unread("Lord of Change")).toEqual(["keyword: flying"]);
  });
  test("the baked keyword list is the Comprehensive Rules' 702 titles", () => {
    if (!existsSync("rules/MagicCompRules.txt")) return;
    const cr = readFileSync("rules/MagicCompRules.txt", "utf8");
    const titles = [...cr.matchAll(/^702\.\d+\. (.{2,45})$/gm)].map((m) => m[1]!.trim()).filter((t) => !/[.,;:]$/.test(t) && !/^most /i.test(t));
    expect([...RULES_TERMS.abilities].sort()).toEqual([...new Set(titles.map((t) => t.toLowerCase().replace(/’/g, "'")))].sort());
  });
  test("a word that is no rules term is free, a rules term, chapter or level label is not", () => {
    expect(markerIsFree("Architect of Deception")).toBe(true);
    expect(markerIsFree("Allons-y")).toBe(false);
    expect(markerIsFree("Protection Fighting Style")).toBe(true);
    expect(markerIsFree("Create Undead")).toBe(true);
    for (const w of ["Max speed", "Boast", "Visit", "Channel", "Renew", "Eminence", "Bloodrush", "I", "III", "2", "Ward", "Tap and Untap", "Reinforce X", "Suspend X", "Splice onto Arcane", "To solve", "An opponent chooses one"]) expect(markerIsFree(w), w).toBe(false);
  });
  test("Shinestriker (Vivid): the marker clears and the counted amount it prints stays the reason", () => {
    expect(unread("Shinestriker")).not.toContain("cond: marker");
    expect(unread("Shinestriker")).toContain("later: counted amount");
  });
});
