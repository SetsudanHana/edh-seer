import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, test } from "vitest";
import goldfishCards from "../../fixtures/goldfish-cards.json" with { type: "json" };
import { manaTags, withTap } from "../../mana-test-support.js";
import drawCards from "../../fixtures/board-draw-cards.json" with { type: "json" };
import type { DeckCard } from "../../types.js";
import { answerNames } from "../held-answers.js";
import { deriveViews, simulateLegacy, zoneCheck, type Bf, type LegacyOptions } from "./legacy.js";

/** THE BOARD IS THE BATTLEFIELD (E3, spec 2.2): `lands`, `rocks`, `dorks`, `perms`, `bonuses`, `landfalls` and `statics` are views `enter()` keeps; `zoneCheck` derives them again from `game.battlefield` at every step event of every game and throws on a
 *  difference, and checks that no card is in two zones and none comes back once it has left (legacy keeps no graveyard, so what has gone is counted, not located). */
const real = (n: string): DeckCard => { const c = (goldfishCards as unknown as DeckCard[]).find((x) => x.card.name === n); if (!c) throw new Error(`fixture has no ${n}`); return structuredClone(c); };
const filler = (name: string, typeLine: string, manaValue: number, manaCost: string): DeckCard => ({ card: { name, typeLine, oracleText: "", keywords: [], colors: [], manaValue, manaCost } as never, tags: null });
const many = (n: number, f: (i: number) => DeckCard): DeckCard[] => Array.from({ length: n }, (_, i) => f(i));
const basics = (n: number, name: string): DeckCard[] => many(n, () => real(name));

/** A deck that reaches every kind of entry: a rock, a dork, a ritual, landfall, a tap bonus, a static fixer, a fetchland, a fetch spell that puts a land in hand, a gated rock, a gate-counted permanent, and spells that resolve and leave. */
const RAMP = ["Sol Ring", "Llanowar Elves", "Wall of Roots", "Nature's Lore", "Kodama's Reach", "Lotus Cobra", "Forsaken Monument", "Chromatic Lantern", "Prismatic Lens", "Fellwar Stone", "Mox Jasper", "Dark Ritual", "Evolving Wilds", "Polluted Delta", "Fabled Passage", "Command Tower", "Temple of the False God", "Thornspire Verge", "Prophetic Prism", "Sakura-Tribe Elder"];
/** Two non-permanent draw and tutor cards read from the corpus (Demonic Tutor, Thoughtcast): the draw/tutor step casts them and they resolve to the graveyard. */
const ramp = (): DeckCard[] => [...RAMP.map(real), ...(drawCards as unknown as DeckCard[]).map((c) => structuredClone(c)), ...basics(8, "Forest"), ...basics(4, "Island"), ...basics(4, "Swamp"), ...basics(4, "Mountain"),
  ...many(20, (i) => filler(`Dragon ${i}`, "Creature — Dragon", 3 + (i % 4), `{${2 + (i % 4)}}{R}`)), ...many(12, (i) => filler(`Charm ${i}`, "Sorcery", 2, "{1}{G}")), ...many(8, (i) => filler(`Big ${i}`, "Sorcery", 7, "{6}{G}"))];
const tapDork = (i: number): DeckCard => withTap({ card: { name: `Tap Dork ${i}`, typeLine: "Creature — Elf", oracleText: "", keywords: [], colors: [], manaValue: 1, manaCost: "{1}" } as never, tags: manaTags([]) }, ["C"], 2);
const dorks = (): DeckCard[] => [...many(6, tapDork), ...basics(18, "Forest"), ...many(10, (i) => filler(`Elf ${i}`, "Creature — Elf", 1, "{G}")), ...many(30, (i) => filler(`Spell ${i}`, "Sorcery", 3 + (i % 3), `{${2 + (i % 3)}}{G}`)), real("Sol Ring")];
const COMMANDERS = (): DeckCard[] => ["Omnath, Locus of the Void", "Jegantha, the Wellspring"].map(real);

const base = { trials: 300, turns: 15, seed: 7, holdUp: 1 } as const;
const json = (r: unknown): string => JSON.stringify(r, (_k, v) => (v instanceof Map ? [...v] : v instanceof Set ? [...v] : v));

describe("the board arrays are views of the battlefield", () => {
  for (const [name, deck] of [["ramp", ramp()], ["tap dorks", dorks()]] as const) for (const pay of ["pool", "ledger"] as const) {
    test(`${name}; pay ${pay}: every view equals a fresh derivation, every step, and no card is in two zones`, () => {
      const o = { ...answerNames(deck), answers: new Set(["Charm 0"]), ...base, pay, alsoPrice: COMMANDERS(), cardsAvailable: "perGame", doNothing: "perGame", heldManaUp: "perGame", landsInHand: "perGame" } as LegacyOptions;
      zoneCheck.on = true; zoneCheck.checked = 0; zoneCheck.graveyard = 0; zoneCheck.opening = 0;
      let checked: unknown;
      try { checked = simulateLegacy(deck, o); } finally { zoneCheck.on = false; }
      // 12 steps and the stub, 15 turns, 300 games; every game's opening event was checked.
      expect(zoneCheck.checked).toBeGreaterThanOrEqual(300 * 15 * 12);
      expect(zoneCheck.opening).toBe(300);
      // Cards DO leave play (a resolved spell, a discard, a sacrificed fetchland): the graveyard fills, and the check (every card in exactly one zone, at every event) held throughout.
      expect(zoneCheck.graveyard).toBeGreaterThan(0);
      expect(zoneCheck.graveyard).toBeLessThanOrEqual(deck.length);
      // The check changes nothing.
      expect(json(checked)).toBe(json(simulateLegacy(deck, o)));
    }, 300_000);
  }

  test("the battlefield holds one permanent per land, rock and dork, in the order they entered", () => {
    const deck = [...many(12, (i) => ({ ...real("Forest"), card: { ...real("Forest").card, name: `Forest ${i}` } })), ...many(4, () => real("Rakdos Carnarium")), real("Sol Ring"), real("Llanowar Elves"), real("Llanowar Elves"), ...many(40, (i) => filler(`Big ${i}`, "Sorcery", 8, "{7}{G}"))];
    zoneCheck.on = true;
    let turnsSeen = 0, rocks = 0, dorks = 0, tappedEntries = 0;
    try {
      simulateLegacy(deck, { ...answerNames(deck), ...base, trials: 40, turns: 8, mulligan: false, pay: "ledger", observe: (v) => {
        turnsSeen++;
        const bf = zoneCheck.board;
        // `landsOnBoard` is the lands view's length at this point of the turn: one permanent each.
        expect(bf.filter((p) => p.land !== undefined).length).toBe(v.landsOnBoard);
        for (const p of bf) {
          if (p.land !== undefined) { expect(p.card!.name).toBe(p.land.name); expect(p.enteredTurn).toBe(p.land.enteredTurn); 
            // UNTAP (CR 502.3): it is tapped only as it entered, and only on the turn it entered; every later turn it has untapped.
            expect(p.tapped).toBe(p.enteredTurn === v.turn ? p.land.enteredTapped : false);
            if (p.tapped) tappedEntries++;
          }
          if (p.rock !== undefined) { rocks++; expect(p.card!.name).toBe(p.rock.name); expect(p.enteredTurn).toBe(p.rock.turn); }
          if (p.dork !== undefined) { dorks++; expect(p.card!.name).toBe(p.dork.name); }
        }
        // Entered in turn order: a permanent never enters before an earlier one.
        for (let i = 1; i < bf.length; i++) expect(bf[i]!.enteredTurn).toBeGreaterThanOrEqual(bf[i - 1]!.enteredTurn);
      } } as LegacyOptions);
    } finally { zoneCheck.on = false; }
    expect(turnsSeen).toBe(40 * 8);
    // Rocks and dorks entered in some games, and a game ends with lands on the battlefield, each card exactly once.
    expect(tappedEntries).toBeGreaterThan(0);
    expect(rocks).toBeGreaterThan(0);
    expect(dorks).toBeGreaterThan(0);
    const final = zoneCheck.board;
    expect(final.filter((p) => p.land !== undefined).length).toBeGreaterThan(3);
    expect(new Set(final.map((p) => p.card)).size).toBe(final.length);
  });

  test("deriveViews lists each view in battlefield order and skips what a permanent did not bring", () => {
    const mk = (n: string, f: Partial<Bf>): Bf => ({ card: { name: n } as never, tapped: false, enteredTurn: 1, land: undefined, perm: undefined, stat: undefined, landfall: undefined, bonus: undefined, rock: undefined, dork: undefined, ...f });
    const l1 = { name: "l1" } as never, l2 = { name: "l2" } as never, r1 = { name: "r1" } as never, d1 = { name: "d1" } as never, pa = { name: "pa" } as never, pb = { name: "pb" } as never;
    const v = deriveViews([mk("a", { land: l1, perm: pa }), mk("b", { rock: r1 }), mk("c", { land: l2, perm: pb }), mk("d", { dork: d1 })]);
    expect(v.lands).toEqual([l1, l2]);
    expect(v.perms).toEqual([pa, pb]);
    expect(v.rocks).toEqual([r1]);
    expect(v.dorks).toEqual([d1]);
    expect(v.statics).toEqual([]);
  });

  test("every slot that fetches has fetchNames, so the `takeLand` branches in legacy.ts stay unreachable (as their comments say)", () => {
    const src = readFileSync(fileURLToPath(new URL("./legacy.ts", import.meta.url)), "utf8");
    // The slot builder sets `fetchNames` under the same condition as `fetches`, with no other guard.
    expect(src).toMatch(/\.\.\.\(fetches \? \{ fetchNames: new Set\(/);
    // Nothing else deletes it or builds a slot with `fetches` another way.
    expect(src.match(/\bfetches\s*[:,]/g)?.length).toBeGreaterThan(0);
    expect(src).not.toMatch(/delete \w+\.fetchNames/);
  });
});
