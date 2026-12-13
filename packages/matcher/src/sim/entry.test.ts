import { describe, expect, test } from "vitest";
import type { DeckCard } from "../types.js";
import { manaTags, tapFor, triggerLine } from "../mana-test-support.js";
import { canonicalDeck, fnv1a32Utf8, seedOfText, simulateCanonical, simulatePair } from "./entry.js";

const mk = (name: string, typeLine = "Land", manaValue = 0, extra: Partial<DeckCard> = {}): DeckCard => ({
  card: { name, typeLine, oracleText: "", keywords: [], colors: [], manaValue, ...(typeLine === "Land" ? { producedMana: ["G"] } : {}) } as never,
  tags: null,
  ...extra,
});
const names = (d: readonly DeckCard[]): string[] => d.map((dc) => dc.card.name);

describe("canonical decklist", () => {
  test("text form: commanders first (C), then counts, copies adjacent, no trailing newline", () => {
    const c = canonicalDeck([mk("Zed", "Creature", 3), mk("Atlas", "Creature", 3)], [mk("Forest"), mk("Bolt", "Instant", 1), mk("Forest"), mk("Forest")]);
    expect(c.text).toBe("C Atlas\nC Zed\n1 Bolt\n3 Forest");
    expect(c.text.endsWith("\n")).toBe(false);
  });
  test("sorting is by UTF-16 code unit, not locale: uppercase before lowercase, accents after z", () => {
    const c = canonicalDeck([], [mk("apple"), mk("Zebra"), mk("éclair"), mk("Banana")]);
    expect(c.text).toBe("1 Banana\n1 Zebra\n1 apple\n1 éclair");
  });
  test("commander order does not depend on input order", () => {
    const a = canonicalDeck([mk("Zed"), mk("Atlas")], [mk("Forest")]);
    const b = canonicalDeck([mk("Atlas"), mk("Zed")], [mk("Forest")]);
    expect(a.text).toBe(b.text);
    expect(names(a.commanders)).toEqual(["Atlas", "Zed"]);
  });
  test("a face node resolves to its physical card's name: one name, one count", () => {
    const front = mk("Delver of Secrets", "Creature", 1, { parentName: "Delver of Secrets // Insectile Aberration", face: 0 });
    const whole = mk("Delver of Secrets // Insectile Aberration", "Creature", 1);
    const c = canonicalDeck([], [front, whole]);
    expect(c.text).toBe("2 Delver of Secrets // Insectile Aberration");
  });
  test("array order equals the canonical order: commanders (priced extras), then library with copies adjacent", () => {
    const c = canonicalDeck([mk("Zed"), mk("Atlas")], [mk("Mountain"), mk("Forest"), mk("Mountain"), mk("Forest")]);
    expect(names(c.commanders)).toEqual(["Atlas", "Zed"]);
    expect(names(c.library)).toEqual(["Forest", "Forest", "Mountain", "Mountain"]);
  });
});

describe("seed: FNV-1a 32-bit over UTF-8 bytes", () => {
  const byteLoop = (bytes: number[]): number => { let h = 0x811c9dc5; for (const b of bytes) { h = (h ^ b) >>> 0; h = Math.imul(h, 0x01000193) >>> 0; } return h; };
  test("empty and ASCII reference values", () => {
    expect(fnv1a32Utf8("")).toBe(0x811c9dc5);
    expect(fnv1a32Utf8("a")).toBe(0xe40c292c);
  });
  test("a non-ASCII name hashes its UTF-8 bytes (C3 A9), not its UTF-16 unit (E9)", () => {
    expect(fnv1a32Utf8("é")).toBe(0x1e9de8c1);
    expect(fnv1a32Utf8("é")).toBe(byteLoop([0xc3, 0xa9]));
    expect(fnv1a32Utf8("é")).not.toBe(byteLoop([0xe9]));
  });
  test("astral characters hash as four UTF-8 bytes", () => {
    expect(fnv1a32Utf8("\u{1F600}")).toBe(byteLoop([0xf0, 0x9f, 0x98, 0x80]));
  });
  test("an unsigned 32-bit integer", () => {
    for (const s of ["", "a", "C Atlas\n1 Forest", "é"]) { const h = seedOfText(s); expect(Number.isInteger(h) && h >= 0 && h <= 0xffffffff).toBe(true); }
  });
});

const NO_ANSWERS: ReadonlySet<string> = new Set();
const NO_PROTECTION: ReadonlySet<string> = new Set();

describe("simulateCanonical", () => {
  // The lands and the answer are READ (they carry tags): an unread card is vanilla under the preset (unit 4.5d), and an unread land of no basic type makes no mana.
  const readLand = (name: string): DeckCard => mk(name, "Land", 0, { tags: manaTags([tapFor(["G"])]) });
  const forests = (n: number): DeckCard[] => Array.from({ length: n }, () => readLand("Forest"));
  const lib = (): DeckCard[] => [...forests(30), ...Array.from({ length: 20 }, () => readLand("Island")), ...Array.from({ length: 5 }, () => mk("Bolt", "Instant", 1, { tags: manaTags([]) })), mk("Ogre", "Creature", 3), mk("Wurm", "Creature", 5), mk("Drake", "Creature", 4)];
  const shuffled = (d: DeckCard[]): DeckCard[] => [...d].reverse().sort((a, b) => (a.card.name.length * 7919) % 13 - (b.card.name.length * 7919) % 13);
  test("the same cards in a shuffled order give the same seed and the same bytes", () => {
    const cmd = [mk("Atlas", "Creature", 4), mk("Zed", "Creature", 3)];
    const a = simulateCanonical(cmd, lib(), { trials: 40, turns: 6, answers: NO_ANSWERS, protection: NO_PROTECTION });
    const b = simulateCanonical([...cmd].reverse(), shuffled(lib()), { trials: 40, turns: 6, answers: NO_ANSWERS, protection: NO_PROTECTION });
    expect(b.seed).toBe(a.seed);
    expect(JSON.stringify(b)).toBe(JSON.stringify(a));
    expect(JSON.parse(JSON.stringify(a))).toEqual(a);
  });
  test("both arms share one seed; hold-up changes the figures but not the seed", () => {
    const g = simulateCanonical([mk("Atlas", "Creature", 4)], lib(), { trials: 40, turns: 6, answers: NO_ANSWERS, protection: NO_PROTECTION });
    const h = simulateCanonical([mk("Atlas", "Creature", 4)], lib(), { trials: 40, turns: 6, holdUp: 2, answers: NO_ANSWERS, protection: NO_PROTECTION });
    expect(h.seed).toBe(g.seed);
  });
  test("a different deck gets a different seed", () => {
    const a = simulateCanonical([], lib(), { trials: 5, turns: 3, answers: NO_ANSWERS, protection: NO_PROTECTION });
    const b = simulateCanonical([], [...lib(), mk("Extra")], { trials: 5, turns: 3, answers: NO_ANSWERS, protection: NO_PROTECTION });
    expect(b.seed).not.toBe(a.seed);
  });
  test("the no-opponents preset is on: plain spells are cast and counted, and a held answer is not", () => {
    const priced = (d: DeckCard[]): DeckCard[] => d.map((dc) => (dc.card.manaValue ? { ...dc, card: { ...dc.card, manaCost: `{${dc.card.manaValue}}` } } : dc));
    const r = simulateCanonical([], priced(lib()), { trials: 200, turns: 6, answers: new Set(["Bolt"]), protection: NO_PROTECTION });
    expect(r.result.plainCast).toBeDefined();
    expect(r.result.plainCast).toHaveLength(6);
    expect(r.result.plainCast![5]!.length).toBeGreaterThan(1);
    const noBolt = simulateCanonical([], priced(lib()), { trials: 200, turns: 6, answers: NO_ANSWERS, protection: NO_PROTECTION });
    expect(JSON.stringify(noBolt.result.plainCast)).not.toBe(JSON.stringify(r.result.plainCast));
  });
});

describe("simulatePair (unit 4.6: greedy and hold-up always go out together; H1: the hold-up arm is holdUp \"held\")", () => {
  const readLand = (name: string): DeckCard => mk(name, "Land", 0, { tags: manaTags([tapFor(["G"])]) });
  const rock = mk("Sol Ring", "Artifact", 1, { tags: manaTags([tapFor(["C", "C"])]) });
  const lib = (): DeckCard[] => [...Array.from({ length: 30 }, () => readLand("Forest")), rock, rock, ...Array.from({ length: 12 }, () => mk("Ogre", "Creature", 3))];
  const cmd = [mk("Atlas", "Creature", 4)];
  const base = { trials: 60, turns: 6, answers: NO_ANSWERS, protection: NO_PROTECTION };
  test("one seed for both arms, the deck's canonical seed, and the canonical text", () => {
    const p = simulatePair(cmd, lib(), base);
    const g = simulateCanonical(cmd, lib(), base);
    expect(p.seed).toBe(g.seed);
    expect(p.seed).toBe(seedOfText(p.text));
    expect(p.text).toBe(g.text);
  });
  test("each arm equals simulateCanonical with that holdUp, byte for byte: greedy is 0, the hold-up arm is \"held\" (H1)", () => {
    const p = simulatePair(cmd, lib(), base);
    expect(JSON.stringify(p.greedy)).toBe(JSON.stringify(simulateCanonical(cmd, lib(), { ...base, holdUp: 0, castTriggerMana: true }).result));
    expect(JSON.stringify(p.holdUp)).toBe(JSON.stringify(simulateCanonical(cmd, lib(), { ...base, holdUp: "held", castTriggerMana: true }).result));
  });
  test("the hold-up arm carries the under-reserved counter, the greedy arm does not; the numeric arm of the entry is unchanged and has none", () => {
    const p = simulatePair(cmd, lib(), base);
    expect(p.holdUp.underReserved).toBeDefined();
    expect("underReserved" in p.greedy).toBe(false);
    expect("underReserved" in simulateCanonical(cmd, lib(), { ...base, holdUp: 2 }).result).toBe(false);
  });
  test("with no held instant in the deck the hold-up arm is the greedy arm, every field but the counter (spec 2.7)", () => {
    const p = simulatePair(cmd, lib(), base);
    const { underReserved: _u, ...rest } = p.holdUp;
    expect(JSON.stringify(rest)).toBe(JSON.stringify(p.greedy));
  });
  test("L1: the pair reads cast-trigger mana as mana; the canonical entry does not unless asked; the pair can opt out", () => {
    const costed = (dc: DeckCard): DeckCard => ({ ...dc, card: { ...dc.card, manaCost: "{G}" } as never });
    const birgi = costed(mk("Birgi", "Creature", 1, { tags: manaTags([triggerLine("cast", "a spell", ["G"], 1)]) }));
    const deck = [...lib(), birgi, ...Array.from({ length: 8 }, (_, i) => costed(mk(`Imp ${i}`, "Creature", 1)))];
    const o = { ...base, trials: 150, turns: 8 };
    const j = (x: unknown): string => JSON.stringify(x);
    const on = simulatePair(cmd, deck, o), off = simulatePair(cmd, deck, { ...o, castTriggerMana: false });
    expect(j(on.greedy)).toBe(j(simulateCanonical(cmd, deck, { ...o, holdUp: 0, castTriggerMana: true }).result));
    expect(j(off.greedy)).toBe(j(simulateCanonical(cmd, deck, { ...o, holdUp: 0 }).result));
    expect(j(on.greedy)).not.toBe(j(off.greedy));
  });
  test("the arms come in a fixed order: greedy, then holdUp", () => {
    expect(Object.keys(simulatePair(cmd, lib(), base))).toEqual(["seed", "text", "greedy", "holdUp"]);
  });
  test("a single arm is refused at the type and at run time", () => {
    // @ts-expect-error holdUp is not an option of the pair
    expect(() => simulatePair(cmd, lib(), { ...base, holdUp: 2 })).toThrow(/pair/);
  });
});
