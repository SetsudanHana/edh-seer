import { describe, expect, test } from "vitest";
import { permOf } from "../../gate.js";
import { manaTags, triggerLine } from "../../mana-test-support.js";
import type { DeckCard } from "../../types.js";
import fixture from "../../fixtures/scaling-literal-cards.json" with { type: "json" };
import { boardCheck, simulateLegacy, zoneCheck, type LegacyOptions } from "./legacy.js";
import { boardMemoCheck, heldUpCheck } from "./legacy-support.js";
import { countRule, factsOf, parseReferent, readScaling, unitsOn } from "./scaling.js";

/** L2 (#1993): a scaling mana tap is read literally on the sim's battlefield. The cards below are the REAL cards (`fixtures/scaling-literal-cards.json`: the card document and its derived tags as the corpus holds them, fetched from Mongo); the spells they pay for are invented fillers.
 *  The mana ability resolves at once (CR 605.3b), so the count is the board's at the payment; devotion is the mana symbols of the permanents' costs (CR 700.5); an object's colours are those of its mana cost (CR 202.2). */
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
    for (const [name, why] of [["Mage-Ring Network", /storage counter|counters/], ["Everflowing Chalice", /counters are not on the board/], ["Marwyn, the Nurturer", /\+1\/\+1 counters it puts on itself/], ["Arbor Adherent", /does not carry/]] as const) {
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
    for (const t of ["for each creature you control with defender", "for each +1/+1 counter on this creature", "for each card you've drawn this turn", "for each card in target opponent's hand", "the sacrificed creature's mana value", "your life total", "equal to your devotion to that color", "for each black creature you control", "for each creature token you control"]) expect(parseReferent(t, "X"), t).toHaveProperty("why");
  });
});

describe("the facts of a permanent", () => {
  test("mana symbols per colour; a hybrid or Phyrexian symbol counts for each colour it names (CR 202.2d, 700.5); a land has none", () => {
    const f = (manaCost?: string) => factsOf({ card: { name: "X", typeLine: "Creature", oracleText: "", keywords: [], colors: [], manaValue: 0, ...(manaCost ? { manaCost } : {}) } as never, tags: null });
    expect(f("{1}{G}{G}")).toEqual({ colours: 16, pips: [0, 0, 0, 0, 2] });
    expect(f("{W/U}{G/P}{2/B}")).toEqual({ colours: 1 | 2 | 4 | 16, pips: [1, 1, 1, 0, 1] });
    expect(f()).toEqual({ colours: 0, pips: [0, 0, 0, 0, 0] });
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
    simulateLegacy([real("Gaea's Cradle"), real("Memnite"), real("Memnite"), real("Memnite"), sprout("{G}{G}{G}"), ...fillers(2)], base({ scalingTrace: (e) => seen.push(e) }));
    expect(seen.length).toBeGreaterThan(0);
    expect(seen.every((e) => e.source === "Gaea's Cradle" && e.old === 1 && e.units === 3 && e.turn === 1)).toBe(true);
  });
});

describe("an Elf lord on a real board", () => {
  test("two Elves out: each is worth 2 at a payment, itself counted (never 0), over many games", () => {
    // Three turns, a nine-card deck: every card is drawn by turn 3.
    const deck = [real("Priest of Titania"), real("Elvish Archdruid"), ...many(3, (i) => card(`Forest ${i}`, "Basic Land — Forest", 0)), card("Grow", "Sorcery", 2, "{G}{G}"), ...fillers(2)];
    const seen: { source: string; units: number; old: number; turn: number }[] = [];
    simulateLegacy(deck, base({ turns: 4, trials: 200, scalingTrace: (e) => seen.push(e) }));
    expect(seen.some((e) => e.units === 2)).toBe(true);
    expect(seen.every((e) => e.units >= 1)).toBe(true);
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
