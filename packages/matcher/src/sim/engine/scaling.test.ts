import { describe, expect, test } from "vitest";
import { permOf } from "../../gate.js";
import { manaTags, triggerLine, withTap } from "../../mana-test-support.js";
import type { DeckCard } from "../../types.js";
import fixture from "../../fixtures/scaling-literal-cards.json" with { type: "json" };
import { choosePlain, type ChoiceSpell } from "../plain-choice.js";
import { boardCheck, simulateLegacy, zoneCheck, type LegacyOptions } from "./legacy.js";
import { boardMemoCheck, heldUpCheck } from "./legacy-support.js";
import { contributes, countRule, factsOf, parseReferent, readScaling, unitsOn } from "./scaling.js";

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

/** The choice level of the held-smoke crash (Opus review of L2, bank of the repro). `choosePlain` prunes a chosen set that is not payable unless a LATER candidate `helps`; with a scaling source a permanent's cast can make a set payable that was not (the joint runs), so a payable set may have an unpayable subset. `legacy.ts` marks every candidate a helper (`scaleMix`) when a scaling source and the joint runs are on; these pin both what the frozen search does without the mark and what it does with it. Mana is 10 throughout, so only payability decides. */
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
  /** Found by a scan of random small decks (seed 14 below) for a game whose choice returns no set while a scaling source stands: Elvish Archdruid, Priest of Titania and Arbor Adherent (X mana of any one colour, X the greatest toughness among the others) are the sources. At T5 trial 53 the hand holds a Counter ({B}{any}) and two {U}{any} sorceries: paid in turn {sorcery, sorcery} fails (Arbor's units are tapped whole by the first step and wait in the pool) where {Counter, sorcery, sorcery} is paid, so the choice's prune for want of a later helper loses the set phase 1 found and phase 2 finds none. With `scaleMix` (every candidate a helper while a scaling source stands) the game is played. The ElvenEmpire_KHC crash (a helper Elf splitting the joint runs) has no small synthetic deck: its choice-level shape is the two tests above. */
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
