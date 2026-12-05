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
      expect(b.atLeast[k - 1]!.mulligan[t - 1]).toBeCloseTo(pCanPayByTurn([79, 20], [k], t), 12);
    }
  });

  test("non-increasing in k, non-decreasing in t, low end at most high end", () => {
    for (const c of ["U", "G", "W"]) {
      const cc = colour(mixed(), c);
      for (let t = 0; t < TURNS.length; t++) {
        for (const end of ["noMulligan", "mulligan"] as const) {
          expect(cc.atLeast[1]![end][t]!).toBeLessThanOrEqual(cc.atLeast[0]![end][t]! + 1e-12);
          expect(cc.atLeast[2]![end][t]!).toBeLessThanOrEqual(cc.atLeast[1]![end][t]! + 1e-12);
          if (t > 0) expect(cc.atLeast[0]![end][t]!).toBeGreaterThanOrEqual(cc.atLeast[0]![end][t - 1]! - 1e-12);
        }
        for (const a of cc.atLeast) expect(a.noMulligan[t]!).toBeLessThanOrEqual(a.mulligan[t]! + 1e-9);
      }
    }
  });

  test("a colour with no source has probability 0 throughout", () => {
    const w = colour(mixed(), "W");
    for (const a of w.atLeast) { expect(a.noMulligan.every((p) => p === 0)).toBe(true); expect(a.mulligan.every((p) => p === 0)).toBe(true); }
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

  test("a model-read source is named, a grammar-read one is not", () => {
    const deck = fill(100, [land("Model Forest", ["G"], { clauseSource: "model" }), land("Grammar Forest", ["G"], { clauseSource: "grammar" })]);
    expect(colourCurves(deck, []).modelReadSources).toEqual(["Model Forest"]);
  });
});

test("the module exports no target, verdict or confidence", () => {
  const banned = /^(required|requiredRaw|met|worst|shortfall|SOURCE_CONFIDENCE|GOLD_CONFIDENCE)$/;
  expect(Object.keys(curves).filter((k) => banned.test(k))).toEqual([]);
});
