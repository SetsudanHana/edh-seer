import { describe, expect, test } from "vitest";
import type { Card } from "@edh-seer/engine";
import { pAtLeast, seen } from "@edh-seer/engine";
import * as curves from "./colour-curves.js";
import { colourCurves, TURNS } from "./colour-curves.js";
import { manaAudit } from "./mana-audit.js";
import { pCanPayByTurn } from "./mulligan.js";
import { FREE_TAP, manaTags, mkLine, tapFor } from "./mana-test-support.js";
import type { DeckCard } from "./types.js";

const spell = (name: string, manaCost: string, manaValue: number, extra: Partial<Card> = {}): DeckCard => ({
  card: { name, manaCost, manaValue, typeLine: "Sorcery", oracleText: "", keywords: [], colors: [], ...extra } as Card,
  tags: null,
});
const land = (name: string, produces: string[], extraTags = {}): DeckCard => ({
  card: { name, typeLine: "Basic Land", oracleText: "", keywords: [], colors: [], manaValue: 0, producedMana: produces } as Card,
  tags: manaTags([tapFor(produces)], extraTags),
});
const rock = (name: string, produces: string[], manaValue: number): DeckCard => ({
  card: { name, typeLine: "Artifact", oracleText: "", keywords: [], colors: [], manaValue, producedMana: produces } as Card,
  tags: manaTags([tapFor(produces)]),
});
const fill = (n: number, deck: DeckCard[]): DeckCard[] => [...deck, ...Array.from({ length: n - deck.length }, (_, i) => spell(`filler-${i}`, "{1}", 1))];
const mixed = (): DeckCard[] => fill(100, [
  ...Array.from({ length: 12 }, (_, i) => land(`Forest-${i}`, ["G"])),
  ...Array.from({ length: 10 }, (_, i) => land(`Island-${i}`, ["U"])),
  rock("Sol Ring", ["C"], 1), rock("Green Rock", ["G"], 2), rock("Blue Rock", ["U"], 4),
  spell("Growth", "{1}{G}{G}", 3), spell("Counter", "{U}{U}", 2), spell("Big Blue", "{4}{U}{U}", 6),
]);
const colour = (d: DeckCard[], c: string) => colourCurves(d, []).colours.find((x) => x.colour === c)!;

describe("C1: sources online by turn", () => {
  test("S(t) is non-decreasing, and S(15) is at most supplied", () => {
    for (const c of ["W", "U", "B", "R", "G"]) {
      const cc = colour(mixed(), c);
      expect(cc.online).toHaveLength(TURNS.length);
      cc.online.forEach((n, i) => { if (i > 0) expect(n).toBeGreaterThanOrEqual(cc.online[i - 1]!); });
      expect(cc.online[cc.online.length - 1]!).toBeLessThanOrEqual(cc.supplied);
    }
  });

  test("a rock is online the turn after its mana value, a land at once", () => {
    const g = colour(mixed(), "G");
    expect(g.supplied).toBe(13);
    expect(g.online[0]).toBe(12);
    expect(g.online[1]).toBe(12);
    expect(g.online[2]).toBe(13);
    const u = colour(mixed(), "U");
    expect(u.online[3]).toBe(10);
    expect(u.online[4]).toBe(11);
  });

  test("matches manaAudit: supplied, and the available count of an unfixed demand on its due turn", () => {
    const deck = mixed();
    for (const row of manaAudit(deck)) {
      const cc = colour(deck, row.color);
      expect(cc.supplied).toBe(row.supplied);
      for (const d of row.demands) if (!d.fixedBy) expect(cc.online[d.turn - 1]).toBe(d.available);
    }
  });

  test("commanders are not in the library", () => {
    const deck = [...mixed(), land("Commander Land", ["W"])];
    expect(colourCurves(deck, ["Commander Land"]).colours.find((c) => c.colour === "W")!.supplied).toBe(0);
    expect(colourCurves(deck, []).colours.find((c) => c.colour === "W")!.supplied).toBe(1);
  });
});

describe("C2: the distribution", () => {
  const twenty = () => fill(99, Array.from({ length: 20 }, (_, i) => land(`Swamp-${i}`, ["B"])));

  test("no-mulligan P(>=1 by T1) over 20 untapped basics is pAtLeast(1, 20, seen(1), 99)", () => {
    const b = colour(twenty(), "B");
    expect(b.atLeast[0]!.k).toBe(1);
    expect(Math.abs(b.atLeast[0]!.noMulligan[0]! - pAtLeast(1, 20, seen(1), 99))).toBeLessThan(1e-9);
  });

  test("the mulligan end is pCanPayByTurn with one colour class", () => {
    const b = colour(twenty(), "B");
    for (const k of [1, 2, 3] as const) for (const t of [1, 4, 9]) {
      expect(b.atLeast[k - 1]!.mulligan![t - 1]).toBeCloseTo(pCanPayByTurn([79, 20], [k], t), 12);
    }
  });

  test("non-increasing in k, non-decreasing in t, low end at most high end", () => {
    for (const c of ["U", "G", "W"]) {
      const cc = colour(mixed(), c);
      for (let t = 0; t < TURNS.length; t++) {
        for (const end of ["noMulligan", "mulligan"] as const) {
          expect(cc.atLeast[1]![end]![t]!).toBeLessThanOrEqual(cc.atLeast[0]![end]![t]! + 1e-12);
          expect(cc.atLeast[2]![end]![t]!).toBeLessThanOrEqual(cc.atLeast[1]![end]![t]! + 1e-12);
          if (t > 0) expect(cc.atLeast[0]![end]![t]!).toBeGreaterThanOrEqual(cc.atLeast[0]![end]![t - 1]! - 1e-12);
        }
        // NOT an invariant in general: the keep band {2,3,4} read against ONE colour's sources mulligans hands with five or more of them, so from S >= 57 of 99 the
        // mulligan end can sit below the raw draw (141 cells over the frozen decks, max S = 64, k = 3, t = 1: 0.9782 against 0.9719). Asserted only on these small fixtures (S <= 51).
        for (const a of cc.atLeast) expect(a.noMulligan[t]!).toBeLessThanOrEqual(a.mulligan![t]! + 1e-9);
      }
    }
  });

  test("a colour with no source has probability 0 throughout", () => {
    const w = colour(mixed(), "W");
    for (const a of w.atLeast) { expect(a.noMulligan.every((p) => p === 0)).toBe(true); expect(a.mulligan!.every((p) => p === 0)).toBe(true); }
  });
});

describe("a source online on an earlier turn stays online (owner 2026-12-05)", () => {
  // A fast land taps on turns 1 to 3 and enters tapped from turn 4 on the audit's optimistic board; the clock alone dips there, S(t) does not.
  const fastLand = (name: string, colours: string[]): DeckCard => ({
    card: { name, typeLine: "Land", oracleText: "This land enters tapped unless you control two or fewer other lands.", keywords: [], colors: [], manaValue: 0, producedMana: colours } as Card,
    tags: manaTags([tapFor(colours)]),
  });
  test("S never falls when a fast land goes tapped, and the raw clock count is kept beside it", () => {
    const deck = fill(100, [fastLand("Seachrome Coast", ["W", "U"]), land("Plains", ["W"])]);
    const w = colour(deck, "W");
    expect(w.rawOnline.some((n, i) => i > 0 && n < w.rawOnline[i - 1]!)).toBe(true);
    w.online.forEach((n, i) => { if (i > 0) expect(n).toBeGreaterThanOrEqual(w.online[i - 1]!); });
    expect(w.online[3]).toBe(2);
    expect(w.rawOnline[3]).toBe(1);
    for (let t = 0; t < TURNS.length; t++) for (const a of w.atLeast) if (t > 0) expect(a.noMulligan[t]!).toBeGreaterThanOrEqual(a.noMulligan[t - 1]! - 1e-12);
  });

  // The ruling is per SOURCE: a source online on any turn up to t counts at t. A running maximum of the per-turn COUNT loses the fast land
  // when a later source arrives on the very turn it drops (turn 4: Seachrome Coast goes tapped, a 3-mana-value rock comes online).
  test("a drop and an arrival on the same turn: the dropped source still counts", () => {
    const deck = fill(100, [fastLand("Seachrome Coast", ["W", "U"]), rock("Talisman", ["W"], 3)]);
    const w = colour(deck, "W");
    expect(w.rawOnline.slice(0, 5)).toEqual([1, 1, 1, 1, 1]);
    expect(w.online.slice(0, 6)).toEqual([1, 1, 1, 2, 2, 2]);
    expect(w.supplied).toBe(2);
  });
});

describe("a library under 7 cards", () => {
  test("has no mulligan end (no seven-card hand exists), and the raw end still reads", () => {
    const deck = [land("Forest 1", ["G"]), land("Forest 2", ["G"]), spell("G1", "{G}", 1), spell("G2", "{G}", 1), spell("G3", "{G}", 1)];
    const g = colourCurves(deck, []).colours.find((c) => c.colour === "G")!;
    for (const a of g.atLeast) expect(a.mulligan).toBeUndefined();
    expect(g.atLeast[0]!.noMulligan[0]).toBe(1);
    expect(g.demand).toEqual([{ pips: 1, turn: 1, cards: 3, names: ["G1", "G2", "G3"] }]);
  });
});

describe("C3: demand", () => {
  test("groups by (pips, due turn) with names and counts", () => {
    const g = colour(mixed(), "U").demand;
    expect(g).toContainEqual({ pips: 2, turn: 2, cards: 1, names: ["Counter"] });
    expect(g).toContainEqual({ pips: 2, turn: 6, cards: 1, names: ["Big Blue"] });
  });

  test("the cards across a colour's groups are the library cards with that pip, and the groups carry no verdict fields", () => {
    const deck = mixed();
    const names = colour(deck, "G").demand.flatMap((d) => d.names);
    expect(names.sort()).toEqual(["Growth"]);
    for (const d of colour(deck, "G").demand) expect(Object.keys(d).sort()).toEqual(["cards", "names", "pips", "turn"]);
  });

  test("a split card counts on its castable cost, not the joined cost", () => {
    const dusk = spell("Dusk // Dawn", "{2}{W}{W} // {3}{W}{W}", 9, { layout: "split", keywords: ["Aftermath"], typeLine: "Sorcery // Sorcery" });
    const w = colour(fill(100, [dusk]), "W").demand;
    expect(w).toEqual([{ pips: 2, turn: 9, cards: 1, names: ["Dusk // Dawn"] }]);
  });

  test("X counts as 1 and the assumption is carried as data", () => {
    const x = spell("Blue Sun", "{X}{U}{U}{U}", 3);
    expect(colour(fill(100, [x]), "U").demand).toEqual([{ pips: 3, turn: 4, cards: 1, names: ["Blue Sun"] }]);
    expect(colourCurves(fill(100, []), []).demandAssumption).toBe("due turn = mana value; X counted as 1");
  });
});

describe("C6: read share", () => {
  test("an unread land is named and counted as no colour", () => {
    const unread: DeckCard = {
      card: { name: "Strange Land", typeLine: "Land", oracleText: "", keywords: [], colors: [], manaValue: 0 } as Card,
      tags: manaTags([mkLine({ unread: true, cost: FREE_TAP })]),
    };
    const out = colourCurves(fill(100, [unread, land("Forest", ["G"])]), []);
    expect(out.unreadSources).toEqual(["Strange Land"]);
    expect(out.colours.every((c) => !c.demand.some((d) => d.names.includes("Strange Land")))).toBe(true);
  });

  test("the colour sources are named once each, across colours, whole-card names", () => {
    const deck = fill(100, [land("Forest", ["G"]), land("Forest", ["G"]), land("Island", ["U"]), land("Murmuring Bosk", ["G", "U"])]);
    expect(colourCurves(deck, []).sourceNames).toEqual(["Forest", "Island", "Murmuring Bosk"]);
  });
});

test("the module exports no target, verdict or confidence", () => {
  const banned = /^(required|requiredRaw|met|worst|shortfall|SOURCE_CONFIDENCE|GOLD_CONFIDENCE)$/;
  expect(Object.keys(curves).filter((k) => banned.test(k))).toEqual([]);
});
