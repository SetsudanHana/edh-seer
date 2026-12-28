/** `heldUpCheck` counts what a tap bonus adds ("whenever you tap a Swamp for mana, add an additional {B}"), read from the permanents, and not one mana more (#2107). Real rows for the bonuses. */
import { readFileSync } from "node:fs";
import { afterEach, describe, expect, test } from "vitest";
import type { DeckCard } from "../../types.js";
import { PAY_COLORLESS as COLORLESS } from "../pay-ledger.js";
import { legacyCallOf, pairArmOptions } from "../entry.js";
import { heldUpCheck, tapBonusMana } from "./legacy-support.js";
import { simulateLegacy } from "./legacy.js";

const real = (name: string): DeckCard => (JSON.parse(readFileSync(new URL("../../fixtures/goldfish-cards.json", import.meta.url), "utf8")) as DeckCard[]).find((c) => c.card.name === name)!;
const plain = (name: string, typeLine: string, manaCost: string, manaValue: number, oracleText = "", producedMana?: string[]): DeckCard => ({ card: { name, typeLine, oracleText, keywords: [], colors: [], colorIdentity: ["B"], manaValue, manaCost, ...(producedMana ? { producedMana } : {}), power: "4", toughness: "4", layout: "normal" }, tags: null }) as unknown as DeckCard;
const basic = (name: string, c: string): DeckCard => plain(name, `Basic Land — ${name}`, "", 0, `({T}: Add {${c}}.)`, [c]);
const times = (n: number, d: DeckCard): DeckCard[] => Array.from({ length: n }, () => d);
const chief = plain("Chief", "Legendary Creature — Bear", "{9}", 9);
const REMOVAL = { abilities: [{ kind: "on-cast", effect: { kind: "" }, emits: [{ verb: "leaves", subject: { control: "opp", token: null, type: "creature", scope: "target" } }], repeats: "once" }] } as unknown as DeckCard["tags"];
const answer = (generic: number): DeckCard => ({ ...plain("Answer", "Instant", `{${generic}}{B}`, generic + 1, "Destroy target creature."), tags: REMOVAL });
/** Many games with the check on, of five turns: no six lands, so a six-mana answer that is payable is paid with a bonus. `over`: the check sees every card cost that much more. */
const play = (bonus: DeckCard, lands: DeckCard[], over = 0, turns = 5, cost = 6): string => {
  heldUpCheck.on = true; heldUpCheck.over = over; heldUpCheck.checked = 0; heldUpCheck.bonus = 0;
  const c = legacyCallOf([chief], [...times(12, bonus), ...times(24, answer(cost - 1)), ...times(24, plain("Vanilla", "Creature — Bear", "{15}", 15)), ...lands], pairArmOptions({ trials: 600, turns, answers: new Set(["Answer"]), protection: new Set<string>(), heldManaUp: "perGame" }, 0));
  try { simulateLegacy(c.library, c.options); return `passed ${heldUpCheck.checked > 20}, bonus ${heldUpCheck.bonus > 0}`; } catch (e) { return (e as Error).message; }
};
afterEach(() => { heldUpCheck.on = false; heldUpCheck.over = 0; });

describe("the mana a tap bonus adds", () => {
  test("a held card paid with the bonus passes, and one mana above the true sum throws", () => {
    const swamps = times(38, basic("Swamp", "B"));
    expect(play(real("Crypt Ghast"), swamps)).toBe("passed true, bonus true");
    // Crypt Ghast costs four, so four Swamps are there with it: eight mana.
    expect(play(real("Crypt Ghast"), swamps, 0, 5, 8)).toBe("passed true, bonus true");
    expect(play(real("Crypt Ghast"), swamps, 1, 5, 8)).toMatch(/^goldfish: Answer \(cost 9\) counted payable with 8 mana of untapped permanents at turn [45]$/);
  });
  test("a land that is no Swamp adds nothing: with Islands beside them, too, one mana above throws", () => {
    const mixed = [...times(19, basic("Swamp", "B")), ...times(19, basic("Island", "U"))];
    expect(play(real("Crypt Ghast"), mixed)).toBe("passed true, bonus true");
    expect(play(real("Crypt Ghast"), mixed, 1)).toMatch(/^goldfish: Answer \(cost 7\) counted payable with 6 mana/);
    // No source meets the condition: nothing is added, and six lands are six mana.
    // (Forsaken Monument asks for a permanent tapped for {C}.)
    const swamps = times(38, basic("Swamp", "B"));
    expect(play(real("Forsaken Monument"), swamps, 0, 8)).toBe("passed true, bonus false");
    expect(play(real("Forsaken Monument"), swamps, 1, 8)).toMatch(/^goldfish: Answer \(cost 7\) counted payable with 6 mana/);
  });
  test("each source asks each bonus once, whatever it makes", () => {
    const swamp = { kind: "land" as const, mana: 1, colors: 4, typeLine: "Basic Land — Swamp" }, island = { ...swamp, colors: 2, typeLine: "Basic Land — Island" }, ring = { kind: "rock" as const, mana: 2, colors: COLORLESS }, dork = { kind: "dork" as const, mana: 1, colors: 16 };
    const all = [swamp, island, ring, dork];
    expect([tapBonusMana(all, ["land:swamp"]), tapBonusMana(all, ["creature"]), tapBonusMana(all, ["colorless"]), tapBonusMana(all, [])]).toEqual([1, 1, 1, 0]);
    expect(tapBonusMana(all, ["land:swamp", "land:swamp", "colorless"])).toBe(3);
    expect(tapBonusMana([{ ...island, everyLandType: true }, { ...swamp, typeLine: "Land — Swampland" }, { ...ring, mana: 0 }], ["land:swamp", "colorless"])).toBe(1);
  });
});

test("mana a keeper keeps as another colour is counted, and one mana above the sum throws (Birgi's {R} beside Omnath, Locus of the Void, #2121)", () => {
  const cheap = (n: string): DeckCard => { const d = structuredClone(real(n)); d.card = { ...d.card, manaCost: "{1}", manaValue: 1 } as never; return d; };
  const kept = (over: number): string => {
    heldUpCheck.on = true; heldUpCheck.over = over; heldUpCheck.checked = 0;
    const c = legacyCallOf([], [...times(10, cheap("Birgi, God of Storytelling // Harnfel, Horn of Bounty")), ...times(10, cheap("Omnath, Locus of the Void")), ...times(12, answer(3)), ...times(24, plain("Small", "Sorcery", "{1}", 1)), ...times(34, basic("Swamp", "B"))], pairArmOptions({ trials: 300, turns: 7, answers: new Set(["Answer"]), protection: new Set<string>(), heldManaUp: "perGame" }, 0));
    try { simulateLegacy(c.library, c.options); return `passed ${heldUpCheck.checked > 20}`; } catch (e) { return (e as Error).message; }
  };
  expect(kept(0)).toBe("passed true");
  expect(kept(1)).toMatch(/^goldfish: Answer \(cost 5\) counted payable with 4 mana/);
});
