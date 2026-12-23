import { describe, expect, test, vi } from "vitest";
import { permOf } from "../../gate.js";
import { manaTags, triggerLine, withTap } from "../../mana-test-support.js";
import type { DeckCard } from "../../types.js";
import fixture from "../../fixtures/scaling-literal-cards.json" with { type: "json" };
import { choosePlain, type ChoiceSpell } from "../plain-choice.js";
import { boardCheck, simulateLegacy, zoneCheck, type LegacyOptions } from "./legacy.js";
import { boardMemoCheck, heldUpCheck } from "./legacy-support.js";
import { accAdd, accCount, contributes, countKey, countRule, factsOf, parseReferent, raises, readScaling, unitsOn, type PermFacts, type Rule } from "./scaling.js";

// Games played with the engine's checks on make every kept answer again: seconds on a shared CI machine, near the 5 s default (#1993).
vi.setConfig({ testTimeout: 30_000 });

/** L2 (#1993): a scaling mana tap is read literally on the sim's battlefield. The cards below are the REAL cards (`fixtures/scaling-literal-cards.json`: the card document and its derived tags as the corpus holds them, fetched from Mongo); the spells they pay for are invented fillers.
 *  The mana ability resolves at once (CR 605.3b), so the count is the board's at the payment; devotion is the mana symbols of the permanents' costs (CR 700.5); an object's colours are those of its card (CR 202.2 for the mana cost, 202.2e for a colour indicator, 604.3 for "is all colors"); a changeling is every creature type (CR 702.73a). */
const REAL = fixture as unknown as DeckCard[];
const real = (name: string): DeckCard => {
  const dc = REAL.find((c) => c.card.name === name);
  if (dc === undefined) throw new Error(`no fixture card ${name}`);
  return dc;
};
const card = (name: string, typeLine: string, manaValue: number, manaCost?: string): DeckCard => ({ card: { name, typeLine, oracleText: "", keywords: [], colors: [], manaValue, ...(manaCost ? { manaCost } : {}) } as never, tags: null });
const many = (n: number, f: (i: number) => DeckCard): DeckCard[] => Array.from({ length: n }, (_, i) => f(i));
const fillers = (n: number): DeckCard[] => many(n, (i) => card(`Filler ${i}`, "Creature — Wall", 9, "{9}"));
const base = (extra: Partial<LegacyOptions> = {}): LegacyOptions => ({ answers: new Set<string>(), protection: new Set<string>(), trials: 16, turns: 1, seed: 7, mulligan: false, scalingLiteral: true, ...extra } as LegacyOptions);
/** The plain spells cast by the end of turn `turn`, per game. */
const castBy = (r: ReturnType<typeof simulateLegacy>, turn = 1): number[] => (r.plainCast![turn - 1] ?? []).flatMap((n, k) => Array<number>(n).fill(k));
const units = (names: string[]): { perms: NonNullable<ReturnType<typeof permOf>>[]; facts: (p: unknown) => ReturnType<typeof factsOf> | undefined } => {
  const dcs = names.map(real);
  const perms = dcs.map((d) => permOf(d)!);
  const map = new Map(perms.map((p, i) => [p, factsOf(dcs[i]!)] as const));
  return { perms, facts: (p) => map.get(p as never) };
};
const defOf = (name: string) => {
  const r = readScaling(real(name), REAL);
  if (r.def === undefined) throw new Error(`${name} is unread: ${r.unread.join("; ")}`);
  return r.def;
};

describe("the reading of real cards", () => {
  test("Gaea's Cradle counts creatures, with no fixed part", () => {
    expect(readScaling(real("Gaea's Cradle"), REAL).def).toMatchObject({ rule: { k: "match", types: ["creature"] }, fixed: 0, base: 0 });
  });
  test("an Elf lord counts the Elves, itself among them: the floor's own contribution is not a fixed part", () => {
    expect(defOf("Elvish Archdruid")).toMatchObject({ rule: { k: "match", subtypes: ["elf"] }, fixed: 0 });
    expect(defOf("Priest of Titania")).toMatchObject({ rule: { k: "match", subtypes: ["elf"] }, fixed: 0 });
    expect(defOf("Cloudpost")).toMatchObject({ rule: { k: "match", subtypes: ["locus"] }, fixed: 0 });
  });
  test("devotion, the greatest power, the colours among permanents and a source's own power are read", () => {
    expect(defOf("Karametra's Acolyte")).toMatchObject({ rule: { k: "devotion", mask: 16 }, fixed: 0 });
    expect(defOf("Bighorner Rancher")).toMatchObject({ rule: { k: "greatest-power" }, fixed: 0 });
    expect(defOf("Faeburrow Elder")).toMatchObject({ rule: { k: "colours" }, fixed: 0 });
    expect(defOf("Mona Lisa, Science Geek")).toMatchObject({ rule: { k: "own-power", power: 1 }, fixed: 0 });
  });
  test("counters, a cost beyond the tap, toughness, a counter the card puts on itself: unread, with the reason", () => {
    for (const [name, why] of [["Mage-Ring Network", /storage counter|counters/], ["Everflowing Chalice", /counters are not on the board/], ["Marwyn, the Nurturer", /\+1\/\+1 counters it puts on itself/]]  as const) {
      const r = readScaling(real(name), REAL);
      expect(r.def, name).toBeUndefined();
      expect(r.unread.join(";"), name).toMatch(why);
    }
  });
  test("a card with no scaling line reads nothing and says nothing", () => {
    expect(readScaling(real("Mox Sapphire"), REAL)).toEqual({ def: undefined, unread: [] });
  });
  test("the referents: kinds on our side, and the ones the board does not carry", () => {
    expect(parseReferent("the number of Allies you control", "X")).toMatchObject({ rule: { k: "match", subtypes: ["ally"] } });
    expect(parseReferent("the number of enchantments you control", "X")).toMatchObject({ rule: { k: "match", types: ["enchantment"] } });
    expect(parseReferent("for each basic Swamp you control", "X")).toMatchObject({ rule: { k: "match", subtypes: ["swamp"], basic: true } });
    expect(parseReferent("the number of basic land types among lands you control", "X")).toEqual({ rule: { k: "domain" } });
    expect(parseReferent("your devotion to black and red", "X")).toEqual({ rule: { k: "devotion", mask: 12 } });
    for (const t of ["for each +1/+1 counter on this creature", "for each card you've drawn this turn", "for each card in target opponent's hand", "the sacrificed creature's mana value", "your life total", "equal to your devotion to that color", "for each black creature you control", "for each creature token you control"]) expect(parseReferent(t, "X"), t).toHaveProperty("why");
  });
});

describe("the facts of a permanent", () => {
  test("mana symbols per colour; a hybrid or Phyrexian symbol counts for each colour it names (CR 202.2d, 700.5); a land has none", () => {
    const f = (manaCost?: string, colors: string[] = []) => factsOf({ card: { name: "X", typeLine: "Creature", oracleText: "", keywords: [], colors, manaValue: 0, ...(manaCost ? { manaCost } : {}) } as never, tags: null });
    expect(f("{1}{G}{G}", ["G"])).toMatchObject({ colours: 16, pips: [0, 0, 0, 0, 2] });
    expect(f("{W/U}{G/P}{2/B}", ["W", "U", "B", "G"])).toMatchObject({ colours: 1 | 2 | 4 | 16, pips: [1, 1, 1, 0, 1] });
    expect(f()).toMatchObject({ colours: 0, pips: [0, 0, 0, 0, 0] });
  });
  test("the colours are the card's own (a colour indicator, \"is all colors\"), the pips the mana cost's: devotion is not moved by a colour with no symbol", () => {
    const f = (colors: string[], manaCost?: string) => factsOf({ card: { name: "X", typeLine: "Creature", oracleText: "", keywords: [], colors, manaValue: 0, ...(manaCost ? { manaCost } : {}) } as never, tags: null });
    expect(f(["B", "G", "R", "U", "W"], "{4}")).toMatchObject({ colours: 31, pips: [0, 0, 0, 0, 0] });
    expect(f(["U"])).toMatchObject({ colours: 2, pips: [0, 0, 0, 0, 0] });
  });
});

describe("the count on a board", () => {
  test("Gaea's Cradle: 0 with no creature, 3 with three; it is no creature itself", () => {
    const d = defOf("Gaea's Cradle");
    const none = units(["Gaea's Cradle"]);
    expect(unitsOn(d, none.perms, none.facts)).toBe(0);
    const three = units(["Gaea's Cradle", "Memnite", "Memnite", "Memnite"]);
    expect(unitsOn(d, three.perms, three.facts)).toBe(3);
  });
  test("an Elf lord counts itself: one Elf is 1, never 0; another Elf makes 2 for each", () => {
    const d = defOf("Priest of Titania");
    expect(unitsOn(d, units(["Priest of Titania"]).perms, () => undefined)).toBe(1);
    const two = units(["Priest of Titania", "Elvish Archdruid"]);
    expect(unitsOn(d, two.perms, two.facts)).toBe(2);
    expect(unitsOn(defOf("Elvish Archdruid"), two.perms, two.facts)).toBe(2);
  });
  test("devotion to green: the green mana symbols of the permanents' costs ({3}{G} 1, {1}{G}{G} 2, {1}{G} 1)", () => {
    const d = defOf("Karametra's Acolyte");
    const one = units(["Karametra's Acolyte"]);
    expect(unitsOn(d, one.perms, one.facts)).toBe(1);
    const more = units(["Karametra's Acolyte", "Elvish Archdruid", "Priest of Titania", "Gaea's Cradle", "Memnite"]);
    expect(unitsOn(d, more.perms, more.facts)).toBe(4);
  });
  test("the greatest power: the biggest printed power among creatures, never below the source's own; a non-creature has none", () => {
    const d = defOf("Bighorner Rancher");
    expect(unitsOn(d, units(["Bighorner Rancher"]).perms, () => undefined)).toBe(2);
    expect(unitsOn(d, units(["Bighorner Rancher", "Craw Wurm", "Memnite"]).perms, () => undefined)).toBe(6);
  });
  test("the colours among permanents: the colours of the mana costs, a land and a colourless artifact have none", () => {
    const d = defOf("Faeburrow Elder");
    const a = units(["Faeburrow Elder"]);
    expect(unitsOn(d, a.perms, a.facts)).toBe(2);
    const b = units(["Faeburrow Elder", "Forest", "Memnite", "Pteramander"]);
    expect(unitsOn(d, b.perms, b.facts)).toBe(3);
  });
  test("a source's own power is its printed power, on any board", () => {
    const d = defOf("Mona Lisa, Science Geek");
    expect(unitsOn(d, units(["Mona Lisa, Science Geek", "Craw Wurm"]).perms, () => undefined)).toBe(1);
  });
  test("the count is monotone: a permanent entering never lowers it", () => {
    for (const name of ["Gaea's Cradle", "Priest of Titania", "Karametra's Acolyte", "Bighorner Rancher", "Faeburrow Elder", "Cloudpost"]) {
      const d = defOf(name);
      const names = [name];
      let last = -1;
      for (const add of ["Memnite", "Craw Wurm", "Priest of Titania", "Forest", "Pteramander", "Cloudpost", "Elvish Archdruid"]) {
        names.push(add);
        const u = units(names);
        const n = countRule(d.rule, u.perms, u.facts);
        expect(n, `${name} + ${add}`).toBeGreaterThanOrEqual(last);
        last = n;
      }
    }
  });
});

describe("what one permanent adds to a count (`countKey`, #2027): the count is a function of the permanents' keys alone", () => {
  // The count again, from the keys and nothing else: if this equals `countRule` on every board, two permanents with the same key are interchangeable on every board, whatever else is out.
  const fromKeys = (rule: Rule, keys: readonly number[]): number => {
    const bits = (m: number): number => { let n = 0; for (; m !== 0; m &= m - 1) n++; return n; };
    switch (rule.k) {
      case "match": case "devotion": return keys.reduce((n, k) => n + k, 0);
      case "colours": case "domain": return bits(keys.reduce((m, k) => m | k, 0));
      case "greatest-power": case "greatest-toughness": return keys.reduce((g, k) => Math.max(g, k - 1), 0);
      case "different-powers": return new Set(keys.filter((k) => k > 0)).size;
      case "own-power": return rule.power;
    }
  };
  const RULES: Rule[] = [
    { k: "match", types: ["creature"], subtypes: [], basic: false }, { k: "match", types: [], subtypes: ["elf"], basic: false }, { k: "match", types: ["land"], subtypes: [], basic: true },
    { k: "match", types: ["creature"], subtypes: [], basic: false, keyword: "defender" }, { k: "match", types: ["artifact", "creature"], subtypes: [], basic: false }, { k: "match", types: ["permanent"], subtypes: ["locus"], basic: false },
    { k: "devotion", mask: 16 }, { k: "devotion", mask: 3 }, { k: "colours" }, { k: "greatest-power" }, { k: "greatest-toughness", others: false }, { k: "greatest-toughness", others: true },
    { k: "different-powers" }, { k: "domain" }, { k: "own-power", power: 3 },
  ];
  // A seeded generator (mulberry32): the test is the same on every run.
  const rng = (seed: number) => (): number => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  const TYPES = [["creature"], ["artifact"], ["artifact", "creature"], ["land"], ["enchantment"], ["creature", "land"]];
  const SUBS = [[], ["elf"], ["elf", "warrior"], ["wall"], ["forest"], ["forest", "island"], ["locus"], ["plains", "swamp", "mountain"]];
  const randomPerm = (r: () => number, i: number): { perm: NonNullable<ReturnType<typeof permOf>>; facts: PermFacts } => {
    const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(r() * xs.length)]!;
    const types = pick(TYPES);
    const perm = { name: r() < 0.15 ? "Source" : `P${i}`, types: new Set(types), subtypes: new Set(pick(SUBS)), land: types.includes("land"), manaValue: Math.floor(r() * 5), basic: r() < 0.3, power: r() < 0.3 ? null : Math.floor(r() * 4) };
    const facts: PermFacts = { colours: Math.floor(r() * 32), pips: [0, 1, 2, 3, 4].map(() => Math.floor(r() * 3)), changeling: r() < 0.1, keywords: new Set(r() < 0.3 ? ["defender"] : []), toughness: r() < 0.3 ? null : Math.floor(r() * 5) };
    return { perm, facts };
  };
  test("on 4,000 random boards, every rule: the count from the keys is the count", () => {
    const r = rng(2027);
    for (let n = 0; n < 4000; n++) {
      const made = Array.from({ length: Math.floor(r() * 7) }, (_, i) => randomPerm(r, i));
      const perms = made.map((x) => x.perm);
      const map = new Map(made.map((x) => [x.perm, r() < 0.1 ? undefined : x.facts] as const));
      const facts = (p: unknown): PermFacts | undefined => map.get(p as never);
      for (const rule of RULES) expect(fromKeys(rule, perms.map((p) => countKey(rule, p, facts, "Source"))), `${JSON.stringify(rule)} on board ${n}`).toBe(countRule(rule, perms, facts, "Source"));
    }
  });
  test("a count kept as the board grows (`accAdd`, `accCount`): after every permanent of 4,000 random boards it is the count from scratch, or it says it cannot be kept", () => {
    const r = rng(20270);
    let kept = 0, refused = 0;
    for (let n = 0; n < 4000; n++) {
      const made = Array.from({ length: Math.floor(r() * 7) }, (_, i) => randomPerm(r, i));
      // One board in ten holds a creature too big to keep in the set of powers: the count must then say so, and never give a number.
      if (r() < 0.1) made.push({ perm: { ...randomPerm(r, 99).perm, types: new Set(["creature"]), power: 31 + Math.floor(r() * 5) }, facts: randomPerm(r, 99).facts });
      const map = new Map(made.map((x) => [x.perm, x.facts] as const));
      const facts = (p: unknown): PermFacts | undefined => map.get(p as never);
      for (const rule of RULES) {
        let acc = 0;
        const out: NonNullable<ReturnType<typeof permOf>>[] = [];
        for (const x of made) {
          out.push(x.perm);
          acc = accAdd(rule, acc, countKey(rule, x.perm, facts, "Source"));
          if (acc < 0) { refused++; expect(rule.k, "only the set of powers is refused").toBe("different-powers"); expect(out.some((p) => p.power !== null && p.power > 30)).toBe(true); continue; }
          kept++;
          expect(accCount(rule, acc), `${JSON.stringify(rule)} after ${out.length} of board ${n}`).toBe(countRule(rule, out, facts, "Source"));
        }
      }
    }
    expect(kept).toBeGreaterThan(100000);
    expect(refused).toBeGreaterThan(50);
  });
  test("real cards: two vanilla Elves have one key for an Elf count, an Elf and a Wall do not; devotion tells {G} from {G}{G}", () => {
    const u = units(["Priest of Titania", "Elvish Archdruid", "Memnite", "Karametra's Acolyte"]);
    const [priest, archdruid, memnite, acolyte] = u.perms;
    const elf = defOf("Priest of Titania").rule, devotion = defOf("Karametra's Acolyte").rule;
    expect(countKey(elf, priest!, u.facts)).toBe(countKey(elf, archdruid!, u.facts));
    expect(countKey(elf, priest!, u.facts)).not.toBe(countKey(elf, memnite!, u.facts));
    // Priest of Titania {1}{G}, Elvish Archdruid {1}{G}{G}, Karametra's Acolyte {3}{G}.
    expect(countKey(devotion, priest!, u.facts)).toBe(countKey(devotion, acolyte!, u.facts));
    expect(countKey(devotion, priest!, u.facts)).not.toBe(countKey(devotion, archdruid!, u.facts));
  });
});

describe("what the card carries: changeling, all colours, defender, toughness (the Opus review of L2)", () => {
  test("a changeling is every creature type (CR 702.73a): Priest of Titania with four changelings out counts 5", () => {
    const d = defOf("Priest of Titania");
    const u = units(["Priest of Titania", "Changeling Outcast", "Changeling Outcast", "Changeling Outcast", "Changeling Outcast"]);
    expect(unitsOn(d, u.perms, u.facts)).toBe(5);
    expect(u.perms.slice(1).every((p) => contributes(d.rule, p, u.facts))).toBe(true);
    // a land type or a non-creature subtype is no creature type: a changeling is no Locus
    const l = units(["Cloudpost", "Changeling Outcast"]);
    expect(unitsOn(defOf("Cloudpost"), l.perms, l.facts)).toBe(1);
  });
  test("a card that is all colours is each colour (CR 604.3): Faeburrow Elder with Transguild Courier counts 5", () => {
    const u = units(["Faeburrow Elder", "Transguild Courier"]);
    expect(unitsOn(defOf("Faeburrow Elder"), u.perms, u.facts)).toBe(5);
  });
  test("the creatures with defender: Overgrown Battlement and Axebane Guardian count themselves and each other", () => {
    const u = units(["Overgrown Battlement", "Axebane Guardian", "Memnite"]);
    expect(unitsOn(defOf("Overgrown Battlement"), u.perms, u.facts)).toBe(2);
    expect(unitsOn(defOf("Axebane Guardian"), u.perms, u.facts)).toBe(2);
    const one = units(["Overgrown Battlement"]);
    expect(unitsOn(defOf("Overgrown Battlement"), one.perms, one.facts)).toBe(1);
  });
  test("the greatest toughness among OTHER creatures: Arbor Adherent never counts its own 4, and taps for 1 of any colour with no other", () => {
    const d = defOf("Arbor Adherent");
    expect(d).toMatchObject({ rule: { k: "greatest-toughness" }, fixed: 0, base: 1 });
    const alone = units(["Arbor Adherent"]);
    expect(unitsOn(d, alone.perms, alone.facts)).toBe(1);
    const one = units(["Arbor Adherent", "Memnite"]);
    expect(unitsOn(d, one.perms, one.facts)).toBe(1);
    const big = units(["Arbor Adherent", "Memnite", "Craw Wurm", "Mox Sapphire"]);
    expect(unitsOn(d, big.perms, big.facts)).toBe(4);
    const bigger = units(["Arbor Adherent", "Overgrown Battlement"]);
    expect(unitsOn(d, bigger.perms, bigger.facts)).toBe(4);
  });
});

/** The choice level of the held-smoke crash (Opus review of L2, bank of the repro). `choosePlain` prunes a chosen set that is not payable unless a LATER candidate `helps`; with a scaling source a permanent's cast can make a set payable that was not (the joint runs), so a payable set may have an unpayable subset. `legacy.ts` marks every candidate a helper (`scaleMix`) where a read scaling source that can still tap makes payability non-monotone (a helper under the joint runs, or separate steps and a source of two or more units); these pin both what the frozen search does without the mark and what it does with it. Mana is 10 throughout, so only payability decides. */
describe("choosePlain over a payability that is not monotone (scaleMix)", () => {
  const PAYABLE = new Set(["", "0", "1", "2", "0,2", "1,2", "0,1,2"]);
  const payable = (_r: readonly number[], sp: readonly number[]): boolean => PAYABLE.has([...sp].sort((a, b) => a - b).join(","));
  const make = (mvs: [number, number, number], all: boolean): ChoiceSpell[] => mvs.map((mv, i) => ({ i, mv, helps: all || i === 0 }));
  test("(a) Z=1 (helps), B=2, A=3, {Z,B} unpayable: without the mark the search finds no set at all (the crash: null); with it {Z,B,A}, total 6", () => {
    expect(choosePlain(make([1, 2, 3], false), [], 10, payable)).toBeNull();
    expect(choosePlain(make([1, 2, 3], true), [], 10, payable)).toEqual({ rituals: [], spells: [0, 1, 2], total: 6 });
  });
  test("(b) the silent variant, Z=3, B=2, A=1: without the mark the answer is {Z,A}, total 4, while {Z,B,A} = 6 is payable; with it the 6", () => {
    expect(choosePlain(make([3, 2, 1], false), [], 10, payable)).toEqual({ rituals: [], spells: [0, 2], total: 4 });
    expect(choosePlain(make([3, 2, 1], true), [], 10, payable)).toEqual({ rituals: [], spells: [0, 1, 2], total: 6 });
  });
});

describe("the engine reads the count on its own battlefield (RED FIRST: with the flag off each of these fails)", () => {
  // One turn on a seven-card deck: the hand is the whole deck whatever the shuffle.
  const sprout = (cost: string): DeckCard => card("Sprout", "Sorcery", cost.replace(/[{}]/g, "").length, cost);
  test("Gaea's Cradle with no creature adds 0: a {G} sorcery is not cast (the old model gave 1 and cast it)", () => {
    const deck = [real("Gaea's Cradle"), sprout("{G}"), ...fillers(5)];
    expect(new Set(castBy(simulateLegacy(deck, base())))).toEqual(new Set([0]));
    expect(new Set(castBy(simulateLegacy(deck, base({ scalingLiteral: false }))))).toEqual(new Set([1]));
  });
  test("with three creatures out Gaea's Cradle adds 3: a {G}{G}{G} sorcery is cast, a {G}{G}{G}{G} one is not", () => {
    const three = [real("Gaea's Cradle"), real("Memnite"), real("Memnite"), real("Memnite")];
    const cast3 = castBy(simulateLegacy([...three, sprout("{G}{G}{G}"), ...fillers(3)], base()));
    const cast4 = castBy(simulateLegacy([...three, sprout("{G}{G}{G}{G}"), ...fillers(3)], base()));
    // The three Memnites cost nothing and are cast first; they are plain casts too.
    expect(new Set(cast3)).toEqual(new Set([4]));
    expect(new Set(cast4)).toEqual(new Set([3]));
    expect(new Set(castBy(simulateLegacy([...three, sprout("{G}{G}{G}"), ...fillers(3)], base({ scalingLiteral: false }))))).toEqual(new Set([3]));
  });
  test("a creature that entered earlier in the same turn raises the count for a later payment", () => {
    // Mox Sapphire (free) pays the {U} creature; Memnite is out for free. Gaea's Cradle then counts Memnite and Pteramander: {G}{G} is payable only because Pteramander entered before it.
    const common = [real("Gaea's Cradle"), real("Mox Sapphire"), real("Memnite"), sprout("{G}{G}"), ...fillers(2)];
    const withCreature = [...common, real("Pteramander")];
    const withSorcery = [...common, card("Zap", "Sorcery", 1, "{U}")];
    const a = castBy(simulateLegacy(withCreature, base()));
    const b = castBy(simulateLegacy(withSorcery, base()));
    // Memnite, Pteramander and Sprout against Memnite, Zap: the sorcery does not raise the count, so Sprout is not cast.
    expect(new Set(a)).toEqual(new Set([3]));
    expect(new Set(b)).toEqual(new Set([2]));
    expect(new Set(castBy(simulateLegacy(withCreature, base({ scalingLiteral: false }))))).toEqual(new Set([2]));
  });
  test("an unread source (storage counters) keeps the old value: the game is the flag-off game, to the byte", () => {
    const deck = [real("Mage-Ring Network"), sprout("{C}"), real("Everflowing Chalice"), ...fillers(4)];
    const on = JSON.stringify([...simulateLegacy(deck, base({ trials: 40 })).plainCast!]);
    const off = JSON.stringify([...simulateLegacy(deck, base({ trials: 40, scalingLiteral: false })).plainCast!]);
    expect(on).toBe(off);
  });
  test("the trace names a payment by a literally read source whose units differ from the old value", () => {
    const seen: { source: string; units: number; old: number; turn: number }[] = [];
    simulateLegacy([real("Gaea's Cradle"), real("Memnite"), real("Memnite"), real("Memnite"), sprout("{G}{G}{G}"), ...fillers(2)], base({ scalingTrace: (e) => { if (e.kind === "pay") seen.push(e); } }));
    expect(seen.length).toBeGreaterThan(0);
    expect(seen.every((e) => e.source === "Gaea's Cradle" && e.old === 1 && e.units === 3 && e.turn === 1)).toBe(true);
  });
});

describe("the trace names a use, not a presence (Opus review of L2)", () => {
  const sprout = (cost: string): DeckCard => card("Sprout", "Sorcery", cost.replace(/[{}]/g, "").length, cost);
  // Gaea's Cradle makes {G} only: a {U} spell is paid by the Island and never by the Cradle, however many creatures stand beside it.
  const deck = (): DeckCard[] => [real("Gaea's Cradle"), card("Island", "Basic Land — Island", 0), real("Memnite"), real("Memnite"), real("Memnite"), card("Blue 1", "Sorcery", 1, "{U}"), card("Blue 2", "Sorcery", 1, "{U}"), card("Filler", "Creature — Wall", 9, "{9}")];
  test("a payment taps the read source or it does not: a {U} spell never traces the Cradle as a payer, and the Cradle on the board is traced where the turn's mana is counted", () => {
    for (const holdUp of [0, "held"] as const) {
      const pay: string[] = [], board: { units: number; old: number; turn: number }[] = [];
      simulateLegacy(deck(), base({ turns: 2, trials: 80, holdUp, scalingTrace: (e) => { if (e.kind === "pay") pay.push(e.source); else if (e.source === "Gaea's Cradle") board.push(e); } }));
      expect(pay, `holdUp ${holdUp}`).toEqual([]);
      expect(board.some((e) => e.units === 3 && e.old === 1), `holdUp ${holdUp}`).toBe(true);
    }
  });
  test("a payment that taps the Cradle is traced with the units the step's own board gave it", () => {
    for (const holdUp of [0, "held"] as const) {
      const pay: { units: number; old: number }[] = [];
      simulateLegacy([real("Gaea's Cradle"), real("Memnite"), real("Memnite"), real("Memnite"), sprout("{G}{G}{G}"), ...fillers(2)], base({ holdUp, scalingTrace: (e) => { if (e.kind === "pay") pay.push(e); } }));
      expect(pay.length, `holdUp ${holdUp}`).toBeGreaterThan(0);
      expect(pay.every((e) => e.units === 3 && e.old === 1), `holdUp ${holdUp}`).toBe(true);
    }
  });
});

describe("an Elf lord on a real board", () => {
  test("two Elves out: each is worth 2 at a payment, itself counted (never 0), over many games", () => {
    // Three turns, a nine-card deck: every card is drawn by turn 3.
    const deck = [real("Priest of Titania"), real("Elvish Archdruid"), ...many(3, (i) => card(`Forest ${i}`, "Basic Land — Forest", 0)), card("Grow", "Sorcery", 2, "{G}{G}"), ...fillers(2)];
    const seen: { source: string; units: number; old: number; turn: number }[] = [];
    simulateLegacy(deck, base({ turns: 4, trials: 200, scalingTrace: (e) => { if (e.kind === "pay") seen.push(e); } }));
    expect(seen.some((e) => e.units === 2)).toBe(true);
    expect(seen.every((e) => e.units >= 1)).toBe(true);
  });
});

describe("the held arm's choice over a count that a permanent raises (the engine level of scaleMix)", () => {
  /** Found by a scan of random small decks (seed 14 below) for a game whose choice returns no set while a scaling source stands: Elvish Archdruid, Priest of Titania and Arbor Adherent (X mana of any one colour, X the greatest toughness among the others) are the sources. At T5 trial 53 the hand holds a Counter ({B}{any}) and two {U}{any} sorceries: paid in turn {sorcery, sorcery} fails (Arbor's units are tapped whole by the first step and wait in the pool) where {Counter, sorcery, sorcery} is paid, so the choice's prune for want of a later helper loses the set phase 1 found and phase 2 finds none. With `scaleMix` (every candidate a helper: the steps are separate and Arbor Adherent, which can still tap, makes two units) the game is played. The ElvenEmpire_KHC crash (a helper Elf splitting the joint runs) has no small synthetic deck: its choice-level shape is the two tests above. */
  test("a held arm with scaling sources out and a counterspell in hand: no game finds no choice (a null choice crashed the game before scaleMix)", () => {
    const deck: DeckCard[] = [
      real("Elvish Archdruid"), real("Priest of Titania"), real("Arbor Adherent"),
      ...many(3, (i) => card(`Land ${i}`, "Basic Land — Forest", 0)), ...many(2, (i) => card(`Land ${i + 3}`, "Basic Land — Swamp", 0)), card("Land 5", "Basic Land — Forest", 0),
      withTap(card("Dual 0", "Land", 0), ["G"]), withTap(card("Dual 1", "Land", 0), ["G"]), withTap(card("Dual 2", "Land", 0), ["G", "B"]),
      card("S0", "Creature — Elf", 2, "{U}{R}"), card("S1", "Creature — Elf Shaman", 2, "{1}{G}"), card("S2", "Sorcery", 2, "{1}{U}"), card("S3", "Sorcery", 5, "{B}{G}{2}{G}"),
      card("S4", "Creature — Elf", 3, "{2}{G}"), card("S5", "Creature — Bear", 2, "{1}{U}"), card("S6", "Artifact", 1, "{G}"), card("Counter 0", "Instant", 2, "{1}{B}"),
    ];
    const r = simulateLegacy(deck, base({ answers: new Set(["Counter 0"]), trials: 150, turns: 12, seed: 14, holdUp: "held", heldManaUp: "histogram", doNothing: "histogram" }));
    expect(r.plainCast).toBeDefined();
  });
});

/** THE HELPER MARK IS THE RULE'S (CR 605.3b: a mana ability resolves at once, so a count is read on the battlefield as it stands at the payment). A spell helps a scaling count only if a read source ON THE BATTLEFIELD that CAN STILL TAP this turn counts more with the spell's permanent out. Each test below failed before the fix (the mark was: some read source stands, and some rule of the DECK could count the permanent). */
describe("a spell helps a scaling count only if a source on the battlefield that can still tap counts more with it (RED FIRST)", () => {
  const forests = (n: number): DeckCard[] => many(n, (i) => card(`Forest ${i}`, "Basic Land — Forest", 0));
  /** A real card that is never cast in the test (its cost is out of reach): its rule is in the deck and never on the battlefield. */
  const unreachable = (name: string): DeckCard => { const dc = real(name); return { ...dc, card: { ...dc.card, manaCost: "{15}{G}", manaValue: 16 } as never }; };
  const creature = (name: string, sub: string, cost: string, over: { colors?: string[]; power?: string } = {}): DeckCard => { const dc = card(name, `Creature — ${sub}`, cost.replace(/[{}]/g, "").length, cost); return { ...dc, card: { ...dc.card, colors: over.colors ?? [], ...(over.power !== undefined ? { power: over.power, toughness: "1" } : {}) } as never }; };
  type Help = { trial: number; turn: number; card: string; sources: readonly string[] };
  const helps = (deck: DeckCard[], extra: Partial<LegacyOptions> = {}): Help[] => {
    const seen: Help[] = [];
    simulateLegacy(deck, base({ trials: 60, turns: 6, scalingHelp: (e) => seen.push(e), ...extra }));
    return seen;
  };
  test("a source that counts only its own power is helped by no spell, and a rule whose source is not on the battlefield marks none: Mona Lisa out, Priest of Titania never cast, Elves in hand", () => {
    const deck = [real("Mona Lisa, Science Geek"), unreachable("Priest of Titania"), ...forests(4), ...many(3, (i) => creature(`Elf ${i}`, "Elf", "{1}{G}"))];
    expect(helps(deck)).toEqual([]);
  });
  test("a rule of the deck whose source is not on the battlefield marks none: Gaea's Cradle out (creatures), Karametra's Acolyte never cast (devotion), green enchantments in hand", () => {
    const deck = [real("Gaea's Cradle"), unreachable("Karametra's Acolyte"), ...forests(3), ...many(4, (i) => card(`Growth ${i}`, "Enchantment", 1, "{G}"))];
    expect(helps(deck)).toEqual([]);
    // and a creature does raise the Cradle
    const withBear = helps([...deck.slice(0, 5), creature("Bear", "Bear", "{1}{G}"), ...deck.slice(5, 8)]);
    expect(withBear.length).toBeGreaterThan(0);
    expect(withBear.every((e) => e.card === "Bear" && e.sources.join() === "Gaea's Cradle")).toBe(true);
  });
  test("the colours among permanents: a green creature adds no colour to Faeburrow Elder (green and white itself); a blue one does", () => {
    const lands = [...forests(2), card("Plains 0", "Basic Land — Plains", 0), card("Plains 1", "Basic Land — Plains", 0)];
    const green = many(3, (i) => creature(`Green ${i}`, "Bear", "{1}{G}", { colors: ["G"] }));
    expect(helps([real("Faeburrow Elder"), ...lands, ...green])).toEqual([]);
    const blue = helps([real("Faeburrow Elder"), ...lands, ...green.slice(0, 2), creature("Blue", "Drake", "{1}{G}", { colors: ["U"] })]);
    expect(blue.length).toBeGreaterThan(0);
    expect(blue.every((e) => e.card === "Blue" && e.sources.join() === "Faeburrow Elder")).toBe(true);
  });
  test("the greatest power: a 1-power creature does not raise Bighorner Rancher (2 itself); a 6-power one does", () => {
    // Six-drops: they are still in hand once the Rancher ({4}{G}) is out and may tap.
    const small = many(3, (i) => creature(`Small ${i}`, "Bear", "{5}{G}", { power: "1" }));
    expect(helps([real("Bighorner Rancher"), ...forests(6), ...small], { turns: 9 })).toEqual([]);
    const big = helps([real("Bighorner Rancher"), ...forests(6), ...small.slice(0, 2), creature("Big", "Wurm", "{5}{G}", { power: "6" })], { turns: 9 });
    expect(big.length).toBeGreaterThan(0);
    expect(big.every((e) => e.card === "Big" && e.sources.join() === "Bighorner Rancher")).toBe(true);
  });
  test("the count rises or it does not, on the board as it stands (the pure predicate): domain, colours, powers, toughness, own power", () => {
    const land = (name: string, sub: string) => permOf(card(name, `Basic Land — ${sub}`, 0))!;
    const [forest, island, forest2] = [land("Forest", "Forest"), land("Island", "Island"), land("Forest b", "Forest")];
    expect(raises({ k: "domain" }, [forest], island, () => undefined)).toBe(true);
    expect(raises({ k: "domain" }, [forest, island], forest2, () => undefined)).toBe(false);
    const u = units(["Faeburrow Elder", "Pteramander", "Craw Wurm", "Memnite", "Transguild Courier", "Mona Lisa, Science Geek", "Arbor Adherent"]);
    const [elder, drake, wurm, memnite, courier, mona, arbor] = u.perms;
    expect(raises({ k: "colours" }, [elder!], wurm!, u.facts)).toBe(false);
    expect(raises({ k: "colours" }, [elder!], drake!, u.facts)).toBe(true);
    expect(raises({ k: "colours" }, [elder!, courier!], drake!, u.facts)).toBe(false);
    expect(raises({ k: "greatest-power" }, [wurm!], courier!, u.facts)).toBe(false);
    expect(raises({ k: "greatest-power" }, [memnite!], courier!, u.facts)).toBe(true);
    expect(raises({ k: "different-powers" }, [memnite!], drake!, u.facts)).toBe(false);
    expect(raises({ k: "different-powers" }, [memnite!], courier!, u.facts)).toBe(true);
    expect(raises({ k: "greatest-toughness", others: true }, [arbor!, courier!], memnite!, u.facts, "Arbor Adherent")).toBe(false);
    expect(raises({ k: "greatest-toughness", others: true }, [arbor!, memnite!], courier!, u.facts, "Arbor Adherent")).toBe(true);
    expect(raises({ k: "own-power", power: 1 }, [mona!], wurm!, u.facts)).toBe(false);
    expect(raises(defOf("Priest of Titania").rule, [mona!], units(["Elvish Archdruid"]).perms[0]!, u.facts)).toBe(true);
  });
  // Priest of Titania and Elvish Archdruid count the Elves; the Elf dorks are cast before the plain choice and may tap a lord for it.
  const elfDeck = (): DeckCard[] => [real("Priest of Titania"), real("Elvish Archdruid"), ...forests(3), ...many(2, (i) => withTap(creature(`Dork ${i}`, "Elf", "{G}"), ["G"])), ...many(4, (i) => creature(`Elf ${i}`, "Elf", "{2}{G}"))];
  for (const holdUp of [0, "held"] as const) {
    test(`a source that cannot tap this turn is raised by no spell: summoning sick, or tapped by an earlier payment of the turn (holdUp ${holdUp})`, () => {
      // In order of the turn: the sources that can tap ("board", where the turn's mana is counted), the payments that tap one ("pay"), then the choice's marks.
      const ready = new Map<string, Set<string>>(), tapped = new Map<string, Set<string>>();
      const at = (m: Map<string, Set<string>>, k: string): Set<string> => { let v = m.get(k); if (v === undefined) { v = new Set(); m.set(k, v); } return v; };
      const sick: string[] = [], spent: string[] = [];
      let marks = 0;
      simulateLegacy(elfDeck(), base({ trials: 300, turns: 8, holdUp,
        scalingTrace: (e) => at(e.kind === "board" ? ready : tapped, `${e.trial}.${e.turn}`).add(e.source),
        scalingHelp: (e) => { marks++; const k = `${e.trial}.${e.turn}`; for (const s of e.sources) { if (!at(ready, k).has(s)) sick.push(`${k} ${s}`); if (at(tapped, k).has(s)) spent.push(`${k} ${s}`); } } }));
      expect(marks).toBeGreaterThan(0);
      expect({ sick: sick.length, spent: spent.length }).toEqual({ sick: 0, spent: 0 });
    });
  }
});

/** THE ORDER SEARCH OF A SET WITH MANY HELPERS (`scaleOrdered`, legacy.ts): step by step from the taps the turn has made, a dead state searched once. `memoCheck` asks the frozen `orderedPayable` (every order, each a whole check) of the same set and throws unless both find the same order or none. */
describe("a set of many Elves is searched step by step, and finds what every order asked in turn finds", () => {
  const elves = (): DeckCard[] => [
    real("Priest of Titania"), real("Elvish Archdruid"), real("Arbor Adherent"),
    ...many(5, (i) => card(`Forest ${i}`, "Basic Land — Forest", 0)), card("Island 0", "Basic Land — Island", 0), card("Island 1", "Basic Land — Island", 0),
    ...many(4, (i) => card(`Elf A${i}`, "Creature — Elf", 2, "{1}{G}")), ...many(3, (i) => card(`Elf B${i}`, "Creature — Elf Warrior", 3, "{1}{G}{G}")), ...many(2, (i) => card(`Elf C${i}`, "Creature — Elf", 4, "{2}{U}{G}")),
    // The sorceries help no count and are joint runs between the Elves; the counterspells carry tags, so they are held (a card with none is played as printed and is no reserve) and the held arm keeps a reserve: the joint runs are on.
    ...many(3, (i) => card(`Sorcery ${i}`, "Sorcery", 2, "{1}{G}")), ...many(2, (i) => ({ ...card(`Counter ${i}`, "Instant", 2, "{1}{U}"), tags: manaTags([]) })),
  ];
  // Counted once with a probe on this deck (seed 11, 200 games): the held arm reaches the step-by-step search 509 times under the joint runs and 540 times with nothing to keep.
  for (const holdUp of [0, "held"] as const) {
    test(`holdUp ${holdUp}: memoCheck is silent over 200 games of 10 turns`, () => {
      zoneCheck.on = true; boardCheck.on = true;
      try {
        const r = simulateLegacy(elves(), base({ answers: new Set(["Counter 0", "Counter 1"]), trials: 200, turns: 10, seed: 11, holdUp, memoCheck: true, heldManaUp: "histogram", doNothing: "histogram" }));
        expect(r.plainCast).toBeDefined();
      } finally { zoneCheck.on = false; boardCheck.on = false; }
    });
  }
});

describe("a source an ability's {T} tapped is tapped for the order search too (the activations unit, #1993)", () => {
  const elves = (): DeckCard[] => [real("Priest of Titania"), real("Elvish Archdruid"), ...many(6, (i) => card(`Forest ${i}`, "Basic Land — Forest", 0)), ...many(8, (i) => card(`Elf A${i}`, "Creature — Elf", 2, "{1}{G}")), ...many(4, (i) => card(`Elf B${i}`, "Creature — Elf Warrior", 3, "{1}{G}{G}"))];
  for (const holdUp of [0, "held"] as const) test(`a Forest tapped by a tap step as the phase opens (holdUp ${holdUp}): the step-by-step search finds what the whole checks find, and fewer spells are cast than with the Forest free`, () => {
    const run = (tapAtOpen: boolean): number => castBy(simulateLegacy(elves(), base({ trials: 100, turns: 8, seed: 11, holdUp, memoCheck: true, tapAtOpen })), 8).reduce((n, x) => n + x, 0);
    const tapped = run(true), free = run(false);
    expect(tapped).toBeGreaterThan(0);
    expect(tapped).toBeLessThan(free);
  });
});

describe("the Opus re-review of the helper mark (RED FIRST)", () => {
  const elves = (): DeckCard[] => [real("Priest of Titania"), real("Elvish Archdruid"), ...many(5, (i) => card(`Forest ${i}`, "Basic Land — Forest", 0)), ...many(6, (i) => card(`Elf ${i}`, "Creature — Elf", 2, "{1}{G}"))];
  test("hindsight taps are refused with the flag: the taps the turn made, and the step-by-step order search, are committed taps'", () => {
    expect(() => simulateLegacy(elves(), base({ taps: "hindsight", pay: "pool" } as Partial<LegacyOptions>))).toThrow(/scalingLiteral/);
    expect(() => simulateLegacy(elves(), base({ taps: "hindsight", pay: "pool", scalingLiteral: false } as Partial<LegacyOptions>))).not.toThrow();
  });
  test("cast-trigger mana in the deck: a set that fires nothing is still paid in joint runs, so a helper under the joint runs marks every candidate (Gaea's Cradle 0 -> 1)", () => {
    // Birgi (a mana trigger on every cast: the deck reads cast-trigger mana; an enchantment here, so no creature for the Cradle) is never cast; Gaea's Cradle has no creature until the Bear, which raises it to one unit; the tagged counterspell is held, so the held arm keeps a reserve.
    const birgi = { ...withBirgi(), card: { ...withBirgi().card, typeLine: "Legendary Enchantment", manaCost: "{15}", manaValue: 15 } as never };
    const deck: DeckCard[] = [birgi, real("Gaea's Cradle"), ...many(3, (i) => card(`Island ${i}`, "Basic Land — Island", 0)), card("Bear", "Creature — Bear", 2, "{1}{U}"), card("Rune 0", "Enchantment", 2, "{1}{U}"), card("Rune 1", "Enchantment", 2, "{1}{U}"), { ...card("Counter", "Instant", 1, "{U}"), tags: manaTags([]) }];
    const seen: { joint: boolean; mix: boolean; sources: readonly string[] }[] = [];
    simulateLegacy(deck, base({ answers: new Set(["Counter"]), trials: 120, turns: 6, holdUp: "held", castTriggerMana: true, scalingHelp: (e) => seen.push(e) }));
    const joint = seen.filter((e) => e.joint);
    expect(joint.length).toBeGreaterThan(0);
    expect(joint.every((e) => e.sources.join() === "Gaea's Cradle")).toBe(true);
    expect(joint.filter((e) => !e.mix)).toEqual([]);
  });
  test("a card that names itself as every creature type is a changeling (CR 702.73a): Mistform Ultimus is an Elf for Priest of Titania", () => {
    expect(real("Mistform Ultimus").card.oracleText).toMatch(/^Mistform Ultimus is every creature type/);
    expect(factsOf(real("Mistform Ultimus")).changeling).toBe(true);
    const u = units(["Priest of Titania", "Mistform Ultimus"]);
    expect(unitsOn(defOf("Priest of Titania"), u.perms, u.facts)).toBe(2);
    // the first part of a name with a comma, as the text prints it
    const short = { ...real("Mistform Ultimus"), card: { ...real("Mistform Ultimus").card, name: "Ultimus, the Mistform", oracleText: "Ultimus is every creature type." } as never };
    expect(factsOf(short).changeling).toBe(true);
    // another card's name is no self-reference
    const other = { ...real("Memnite"), card: { ...real("Memnite").card, oracleText: "Mistform Ultimus is every creature type." } as never };
    expect(factsOf(other).changeling).toBe(false);
  });
});

describe("the whole engine with the flag on", () => {
  const realDeck = (): DeckCard[] => [
    real("Gaea's Cradle"), real("Cloudpost"), real("Mox Sapphire"), real("Memnite"), real("Priest of Titania"), real("Elvish Archdruid"), real("Bighorner Rancher"), real("Karametra's Acolyte"), real("Faeburrow Elder"), real("Mona Lisa, Science Geek"), real("Craw Wurm"), real("Pteramander"),
    ...many(14, (i) => card(`Forest ${i}`, "Basic Land — Forest", 0)),
    ...many(3, (i) => card(`Counter ${i}`, "Instant", 2, "{1}{U}")),
    ...many(8, (i) => card(`Bear ${i}`, "Creature — Bear", 2, "{1}{G}")),
    ...many(8, (i) => card(`Ogre ${i}`, "Creature — Ogre", 4, "{3}{G}")),
    ...many(5, (i) => card(`Sprout ${i}`, "Sorcery", 3, "{2}{G}")),
  ];
  test("memoCheck is silent and the boards and zones agree, greedy and held arms; a payment by a read source is traced", () => {
    for (const holdUp of [0, "held"] as const) {
      const events: string[] = [];
      zoneCheck.on = true; boardCheck.on = true; boardMemoCheck.on = true; heldUpCheck.on = true;
      try {
        const r = simulateLegacy(realDeck(), base({ answers: new Set(["Counter 0", "Counter 1", "Counter 2"]), trials: 150, turns: 10, holdUp, memoCheck: true, heldManaUp: "histogram", doNothing: "histogram", scalingTrace: (e) => events.push(e.source) }));
        expect(r.plainCast).toBeDefined();
      } finally { zoneCheck.on = false; boardCheck.on = false; boardMemoCheck.on = false; heldUpCheck.on = false; }
      expect(events.length, `holdUp ${holdUp}`).toBeGreaterThan(0);
    }
  });
  test("with cast-trigger mana on too (a count must not refuse a set whose permanent raises a scaling source), held arm, memoCheck silent", () => {
    const birgi = withBirgi();
    zoneCheck.on = true; boardCheck.on = true; boardMemoCheck.on = true; heldUpCheck.on = true;
    try {
      const r = simulateLegacy([birgi, ...realDeck()], base({ answers: new Set(["Counter 0"]), trials: 120, turns: 10, holdUp: "held", memoCheck: true, castTriggerMana: true }));
      expect(r.plainCast).toBeDefined();
    } finally { zoneCheck.on = false; boardCheck.on = false; boardMemoCheck.on = false; heldUpCheck.on = false; }
  });
});

function withBirgi(): DeckCard {
  const tags = manaTags([triggerLine("cast", "a spell", ["R"], 1)]);
  return { card: { name: "Birgi", typeLine: "Legendary Creature — Test", oracleText: "Whenever you cast a spell, add {R}.", keywords: [], colors: [], manaValue: 0, manaCost: "{0}" } as never, tags };
}
