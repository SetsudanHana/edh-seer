import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, test } from "vitest";
import bounceFx from "./interaction-bounce.fixtures.json" with { type: "json" };
import fogFx from "./interaction-fog.fixtures.json" with { type: "json" };
import theftFx from "./interaction-kind.fixtures.json" with { type: "json" };
import phasingFx from "./interaction-phasing.fixtures.json" with { type: "json" };
import { bounceWire, fogWire, interactionKinds, phasingWire, theftWire } from "./interaction-kind.js";
import { BOUNCE_KEYS, FOG_KEYS, PHASING_KEYS, THEFT_KEYS, compareBounce, compareBy, compareFog, comparePhasing, compareTheft, type OrderKey } from "./interaction-order.js";
import type { DeckCard } from "./types.js";

/** THE ORDER INSIDE EACH KIND (#1891, owner 2026-12-01). Real cards, read by the engine as the build reads them; the expected order is pinned as a literal list, and a test swaps each pair of neighbouring keys and
 *  checks the fixture notices (a fixture that every key order passes pins nothing). Nothing here is visible on a page yet. */
const row = (fx: Record<string, unknown>, name: string, kind: "theft" | "fog" | "bounce" | "phasing") => {
  const d = fx[name] as unknown as DeckCard;
  const k = interactionKinds(d).find((x) => x.kind === kind);
  if (!k) throw new Error(`${name} is no ${kind}`);
  const mv = (d.card as unknown as { manaValue: number }).manaValue;
  return { name, mv, k };
};
const bounce = (names: string[]) => names.map((n) => { const r = row(bounceFx, n, "bounce"); return { name: r.name, mv: r.mv, bounce: bounceWire(r.k as never) }; });
const phasing = (names: string[]) => names.map((n) => { const r = row(phasingFx, n, "phasing"); return { name: r.name, mv: r.mv, phasing: phasingWire(r.k as never) }; });
const fog = (names: string[]) => names.map((n) => { const r = row(fogFx, n, "fog"); return { name: r.name, mv: r.mv, fog: fogWire(r.k as never) }; });
const theft = (names: string[]) => names.map((n) => { const r = row(theftFx, n, "theft"); return { name: r.name, mv: r.mv, theft: theftWire(r.k as never) }; });
/** A fixed shuffle, so the sort has work to do and the test does not depend on the input order. */
const shuffled = <T>(xs: T[]): T[] => xs.map((x, i) => [(i * 7 + 3) % xs.length, x] as const).sort((a, b) => a[0] - b[0] || 0).map((p) => p[1]).reverse();
const names = (rows: { name: string }[]) => rows.map((r) => r.name);

/** The pinned orders. Each comment says which key decides between neighbours. */
const BOUNCE_ORDER = [
  "Karakas",                  // mv 0, instant speed, repeatable
  "Otawara, Soaring City",    // mv 0, instant speed, one-shot: repeatable before one-shot
  "Aether Spellbomb",         // mv 1, instant speed, one-shot
  "Silent Departure",         // mv 1, sorcery speed, repeatable: faster beats repeatable
  "Flooded Shoreline",        // mv 2, instant, repeatable
  "Into the Roil",            // mv 2, instant, one-shot: the name decides against Snap
  "Snap",
  "Wail of the Forgotten",    // mv 2, sorcery speed: after the instants of its mana value
  "Erratic Portal",           // mv 4, instant, repeatable
  "Aetherize",                // mv 4, instant, one-shot: the name decides among the three
  "Cryptic Command",
  "Venser, Shaper Savant",
  "Jace, the Mind Sculptor",  // mv 4, sorcery speed (a loyalty ability), repeatable
  "Aven Surveyor",            // mv 5
  "Brinelin, the Moon Kraken", // mv 8
];
const PHASING_ORDER = [
  "Talon Gates of Madara",    // mv 0, instant speed (its {4}: put this card from your hand onto the battlefield enters it at any time, CR 117.1b): cheaper first
  "Vanishing",                // mv 1, instant speed, repeatable
  "Galadriel's Dismissal",    // mv 1, instant, one-shot: by name
  "March of Swirling Mist",
  "Sapphire Charm",
  "Reality Ripple",           // mv 2
  "Dream Fighter",            // mv 3, instant speed, repeatable
  "Vodalian Illusionist",
  "Teferi's Reproach",        // mv 3, instant, one-shot: repeatable before one-shot, and it is before the slow ones
  "Shimmering Efreet",        // mv 3, sorcery speed (it phases in at the untap step), repeatable
  "Out of Time",              // mv 3, sorcery speed, one-shot
  "Teferi, Master of Time",   // mv 4
  "Brokers Confluence",       // mv 5
];
const FOG_ORDER = [
  "Heavy Fog",                // you, all damage
  "Morningtide's Light",
  "Teferi's Protection",      // you, protection from everything (all damage)
  "Inkshield",                // you, combat damage: after all damage
  "Kor Haven",                // one creature: after combat
  "Chameleon Blur",           // players
  "Fog",                      // everyone, combat
  "Holy Day",
];
const THEFT_ORDER = [
  "Gilded Drake",             // lasting, mv 2
  "Control Magic",            // lasting, mv 4
  "Treachery",                // lasting, mv 5
  "Agent of Treachery",       // lasting, mv 7
  "Act of Treason",           // temporary, mv 3
  "Threaten",                 // temporary, mv 3: by name
  "Reins of Power",           // temporary, mv 4
  "Mob Rule",                 // temporary, mv 6
  "Insurrection",             // temporary, mv 8
];

const cases = [
  { kind: "bounce", order: BOUNCE_ORDER, rows: bounce(BOUNCE_ORDER), cmp: compareBounce, keys: BOUNCE_KEYS as readonly OrderKey<never>[] },
  { kind: "phasing", order: PHASING_ORDER, rows: phasing(PHASING_ORDER), cmp: comparePhasing, keys: PHASING_KEYS as readonly OrderKey<never>[] },
  { kind: "fog", order: FOG_ORDER, rows: fog(FOG_ORDER), cmp: compareFog, keys: FOG_KEYS as readonly OrderKey<never>[] },
  { kind: "theft", order: THEFT_ORDER, rows: theft(THEFT_ORDER), cmp: compareTheft, keys: THEFT_KEYS as readonly OrderKey<never>[] },
] as const;

describe.each(cases)("order fixture: $kind", ({ kind, order, rows, cmp, keys }) => {
  test("the pinned list is the order, whatever order the cards arrive in", () => {
    for (const input of [rows, [...rows].reverse(), shuffled([...rows])]) expect(names([...input as { name: string }[]].sort(cmp as never))).toEqual(order);
  });
  test("a comparator with two neighbouring keys swapped puts at least one card elsewhere (the fixture pins every key)", () => {
    for (let i = 0; i + 1 < keys.length; i++) {
      const swapped = [...keys];
      [swapped[i], swapped[i + 1]] = [swapped[i + 1]!, swapped[i]!];
      const got = names([...rows as { name: string }[]].sort(compareBy(swapped as never) as never));
      expect(got, `${kind}: keys ${i} and ${i + 1} swapped`).not.toEqual(order);
    }
  });
  test("the reverse comparator gives the reverse list, and no two neighbouring rows tie", () => {
    const flipped = names([...rows as { name: string }[]].sort((a, b) => (cmp as (x: unknown, y: unknown) => number)(b, a)));
    expect(flipped).toEqual([...order].reverse());
    for (let i = 0; i + 1 < rows.length; i++) expect((cmp as (x: unknown, y: unknown) => number)(rows[i], rows[i + 1]), `${order[i]} vs ${order[i + 1]}`).not.toBe(0);
  });
});

describe("order: what each key means, on real cards", () => {
  const b = (n: string) => bounce([n])[0]!;
  test("bounce: cheaper beats faster (Silent Departure, mv 1, sorcery speed, before Into the Roil, mv 2, instant)", () => expect(compareBounce(b("Silent Departure"), b("Into the Roil"))).toBeLessThan(0));
  test("bounce: faster beats repeatable (Aetherize, instant one-shot, before Jace, the Mind Sculptor, sorcery speed repeatable, same mv 4)", () => expect(compareBounce(b("Aetherize"), b("Jace, the Mind Sculptor"))).toBeLessThan(0));
  test("bounce: repeatable beats the name (Erratic Portal before Aetherize, same mv and speed)", () => expect(compareBounce(b("Erratic Portal"), b("Aetherize"))).toBeLessThan(0));
  test("bounce: a loyalty ability is sorcery speed unless the card says otherwise; a creature that enters is sorcery speed unless it has flash (Venser)", () => {
    expect(b("Jace, the Mind Sculptor").bounce.fast).toBeUndefined();
    expect(b("Man-o'-War").bounce.fast).toBeUndefined();
    expect(b("Venser, Shaper Savant").bounce.fast).toBe(true);
    expect(b("Karakas").bounce.fast).toBe(true);
    expect(b("Upheaval").bounce.fast).toBeUndefined();
  });
  test("phasing: Teferi, Master of Time's -3 is instant speed because the card says 'any time you could cast an instant'; Shimmering Efreet's trigger fires in the untap step and is not", () => {
    expect(phasing(["Teferi, Master of Time"])[0]!.phasing.fast).toBe(true);
    expect(phasing(["Shimmering Efreet"])[0]!.phasing.fast).toBeUndefined();
  });
  test("speed is positive knowledge: a non-flash creature's 'When you cast this spell' (CR 117.1a), a level (CR 716.2a), an unlock (CR 709.5e) and an exploit are sorcery speed, never guessed fast", () => {
    for (const n of ["Depth Defiler", "Monk Class", "Bottomless Pool // Locker Room", "Sidisi's Faithful"]) expect(b(n).bounce.fast, n).toBeUndefined();
  });
  test("speed: an enters that the card can make at instant speed is fast: Moonsnare Specialist (Ninjutsu, CR 702.49a), Talon Gates of Madara ({4}: Put this card from your hand onto the battlefield, CR 117.1b); Man-o'-War still is not", () => {
    expect(b("Moonsnare Specialist").bounce.fast).toBe(true);
    expect(phasing(["Talon Gates of Madara"])[0]!.phasing.fast).toBe(true);
    expect(b("Man-o'-War").bounce.fast).toBeUndefined();
  });
  test("speed: turning a face-down creature face up is a special action at any time (CR 116.2b), so Echo Tracer and Exit Specialist (disguise) are fast; a mutate cast is the card's own speed (Pouncing Shoreshark has flash); 'When Kairi dies' and a transform are not shown fast", () => {
    for (const n of ["Echo Tracer", "Exit Specialist", "Pouncing Shoreshark"]) expect(b(n).bounce.fast, n).toBe(true);
    for (const n of ["Kairi, the Swirling Sky", "Thing in the Ice // Awoken Horror"]) expect(b(n).bounce.fast, n).toBeUndefined();
  });
  test("speed: a cast trigger is fast when the spell is (Depth Defiler with flash), and a 'whenever' block or attack stays fast (Dream Fighter)", () => {
    const dd = bounceFx["Depth Defiler"] as unknown as { card: { keywords: string[] } };
    const flashed = { ...dd, card: { ...dd.card, keywords: [...dd.card.keywords, "Flash"] } } as unknown as DeckCard;
    expect((interactionKinds(flashed).find((k) => k.kind === "bounce") as { fast?: boolean }).fast).toBe(true);
    expect(phasing(["Dream Fighter"])[0]!.phasing.fast).toBe(true);
  });
  test("a record with no mana value (an old artifact) sorts after every record that has one", () => {
    const old = { ...b("Karakas"), mv: undefined };
    expect(compareBounce(old, b("Brinelin, the Moon Kraken"))).toBeGreaterThan(0);
  });
  test("fog: the word order is you, then players, then everyone; a one-sided Inkshield (you, combat) before a symmetric Fog (everyone, combat)", () => {
    const f = (n: string) => fog([n])[0]!;
    expect(compareFog(f("Inkshield"), f("Chameleon Blur"))).toBeLessThan(0);
    expect(compareFog(f("Chameleon Blur"), f("Fog"))).toBeLessThan(0);
    expect(compareFog(f("Inkshield"), f("Fog"))).toBeLessThan(0);
  });
  test("theft: lasting before temporary even when dearer (Agent of Treachery, mv 7, before Act of Treason, mv 3)", () => {
    const t = (n: string) => theft([n])[0]!;
    expect(compareTheft(t("Agent of Treachery"), t("Act of Treason"))).toBeLessThan(0);
  });
});

describe("interaction-order.ts has no engine imports (the browser loads it)", () => {
  test("its only import is a type-only import of the wire types", () => {
    const src = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "interaction-order.ts"), "utf8");
    const imports = src.split("\n").filter((l) => /^\s*import\b/.test(l));
    expect(imports).toEqual(['import type { BounceWire, FogWire, PhasingWire, TheftWire } from "./interaction-sentence.js";']);
  });
});
