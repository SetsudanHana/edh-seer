/** THE ATTRIBUTION HOOKS (`sightTrace`, `clauseTrace`; #1993): they tell what a game did and change nothing of it. Real rows (`__fixtures__`), no model call. */
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { describe, expect, test, vi } from "vitest";
import type { DeckCard } from "../../types.js";
import { legacyCallOf, pairArmOptions, simResultJson } from "../entry.js";
import { EV_CAST, EV_DRAW } from "./events.js";
import { simulateLegacy, type LegacyOptions } from "./legacy.js";

vi.setConfig({ testTimeout: 30_000 });
const file = (n: string): Record<string, DeckCard> => JSON.parse(readFileSync(new URL(`./__fixtures__/${n}-cards.json`, import.meta.url), "utf8")) as Record<string, DeckCard>;
const extra = file("extra-cost"), acts = file("activation"), more = file("more-triggers"), pay = file("trigger-pay"), asks = file("trigger-asks"), filter = file("trigger-filter");
const cheap = (d: DeckCard): DeckCard => ({ ...d, card: { ...d.card, manaCost: "{1}", manaValue: 1 } }) as DeckCard;
const basic = (name: string, c: string): DeckCard => ({ card: { name, typeLine: `Basic Land — ${name}`, oracleText: `({T}: Add {${c}}.)`, keywords: [], colors: [], colorIdentity: [c], producedMana: [c], manaValue: 0, manaCost: "", layout: "normal" }, tags: null }) as unknown as DeckCard;
const chief = { card: { name: "Chief", typeLine: "Legendary Creature — Bear", oracleText: "", keywords: [], colors: [], colorIdentity: ["B", "R", "G"], manaValue: 4, manaCost: "{4}", power: "4", toughness: "4", layout: "normal" }, tags: null } as unknown as DeckCard;
const spells = [...["Thrill of Possibility", "Village Rites", "Harrow", "Crop Rotation", "Skyshroud Claim", "Diabolic Intent", "Toxic Deluge", "War Room", "Mind Stone", "Windswept Heath", "Sol Ring"].map((n) => extra[n]!), ...["Expedition Map", "Wayfarer's Bauble"].map((n) => acts[n]!),
  ...[more["Beast Whisperer"]!, more["Elemental Bond"]!, more["Welcoming Vampire"]!, pay["Mentor of the Meek"]!, pay["Seer's Sundial"]!, pay["Hazoret's Monument"]!, asks["Colossal Majesty"]!, asks["Sultai Flayer"]!, asks["Heartless Summoning"]!, filter["Sram, Senior Edificer"]!, pay["Glorious Anthem"]!].map(cheap)];
const library = [...spells, ...spells.slice(0, 14), cheap(pay["Seer's Sundial"]!), cheap(pay["Seer's Sundial"]!), ...Array.from({ length: 36 }, (_, i) => [basic("Forest", "G"), basic("Swamp", "B"), basic("Mountain", "R")][i % 3]!)];
const TRIALS = 80;
type Sight = Parameters<NonNullable<LegacyOptions["sightTrace"]>>[0];
const run = (holdUp: 0 | "held", hooks: Partial<LegacyOptions> = {}): { sha: string } => {
  const c = legacyCallOf([chief], library, { ...pairArmOptions({ trials: TRIALS, turns: 8, answers: new Set<string>(), protection: new Set<string>(), cardsAvailable: "perGame", doNothing: "perGame", heldManaUp: "perGame", landsInHand: "perGame", neverCastable: "perGame" }, holdUp) });
  return { sha: createHash("sha256").update(JSON.stringify(simResultJson(simulateLegacy(c.library, { ...c.options, ...hooks })))).digest("hex") };
};

describe("the attribution hooks", () => {
  for (const holdUp of [0, "held"] as const) test(`change nothing of the full result: ${holdUp === 0 ? "greedy" : "hold-up"}`, () => {
    const told = new Set<string>(), tell = (k: string) => (): void => { told.add(k); };
    const on = run(holdUp, { sightTrace: tell("sight"), clauseTrace: tell("clause") });
    expect([...told].sort()).toEqual(["clause", "sight"]);
    expect(on.sha).toBe(run(holdUp).sha);
  });
  test("every hand of seven is told whole, one to three a game", () => {
    const seen: Sight[] = [];
    run(0, { sightTrace: (e) => seen.push(e) });
    for (let t = 0; t < TRIALS; t++) expect([7, 14, 21]).toContain(seen.filter((e) => e.trial === t && e.how === "seven").length);
    expect(new Set(seen.map((e) => e.how))).toEqual(new Set(["seven", "found-hand", "found-battlefield"]));
    expect(seen.filter((e) => e.how !== "seven").every((e) => e.turn > 0)).toBe(true);
  });
  test("a card that reaches the hand is told: what is cast was in a hand of seven, drawn, found for the hand, or in the command zone", () => {
    const had = new Set<string>();
    let casts = 0;
    run(0, {
      sightTrace: (e) => had.add(`${e.trial} ${e.card}`),
      clauseTrace: (e) => { if (e.kind !== "emit") return; if (e.event === EV_DRAW) had.add(`${e.trial} ${e.card}`); if (e.event === EV_CAST && e.card !== "Chief") { casts++; expect(had.has(`${e.trial} ${e.card}`), e.card).toBe(true); } },
    });
    expect(casts).toBeGreaterThan(300);
  });
});
