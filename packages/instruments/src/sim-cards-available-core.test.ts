import { describe, expect, test } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { simulateLegacy } from "@edh-seer/matcher/sim-engine-legacy";
import { planCard } from "@edh-seer/matcher/sim-clause-plan";
import { NOTHING_DIES } from "@edh-seer/matcher/sim-half-card";
import { readCard } from "@edh-seer/matcher/sim-more-triggers";
import { answerNames } from "@edh-seer/matcher/sim-held-answers";
import type { DeckCard } from "@edh-seer/matcher/types";
import { ARMS, bonferroniBound, entryRun, f1Check, f2Cells, failsF2, isMover, moverIndexes, swapViolations, normalQuantileUpper, normalSf, pairedStats, summariseF2, vanillaDeck, vanillaOf, type DeckInputs, type F2Cell } from "./sim-cards-available-core.js";
import { F1_TURNS as HORIZON } from "./sim-cards-available-core.js";

/** Real rows from Mongo (`packages/matcher/src/sim/engine/__fixtures__`, as `clause-run.test.ts` reads them): Divination "Draw two cards.", Elvish Visionary "When this creature enters, draw a card.", Farseek, Cultivate "Search your library for up to two basic land cards, reveal those cards, put one onto the battlefield tapped and the other into your hand, then shuffle.". */
const fixture = (f: string): Record<string, { card: Record<string, unknown>; tags: Record<string, any> }> => JSON.parse(readFileSync(new URL(`../../matcher/src/sim/engine/__fixtures__/${f}`, import.meta.url), "utf8"));
const run = fixture("clause-run-cards.json"), search = fixture("clause-search-cards.json");
const real = (src: typeof run, n: string, name: string, cost = "{1}"): DeckCard => { const f = src[n]!; return structuredClone({ card: { ...f.card, name, manaCost: cost, manaValue: 1 }, tags: f.tags }) as unknown as DeckCard; };
const plain = (name: string, typeLine: string, manaCost: string, manaValue: number): DeckCard => ({ card: { name, typeLine, oracleText: "", manaCost, keywords: [], colors: [], manaValue } as never, tags: null });
const forest = (i: number): DeckCard => ({ card: { name: `Forest ${i % 3}`, typeLine: "Basic Land — Forest", oracleText: "", keywords: [], colors: [], manaValue: 0, producedMana: ["G"] } as never, tags: null });
const many = (n: number, f: (i: number) => DeckCard): DeckCard[] => Array.from({ length: n }, (_, i) => f(i));
const draw = (i: number) => real(run, "Divination", `Divination ${i}`);
/** Cultivate's row (a split fetch: one land onto the battlefield, one into the hand). */
const cultivate = (name = "Cultivate"): DeckCard => real(search, "Cultivate", name, "{2}{G}");
/** A PURE TUTOR: Cultivate's row with its second put cut, one land for the hand ("Search your library for a basic land card, put it into your hand, then shuffle"; the units are Cultivate's, the put says `to: hand`). */
const tutor = (name = "Land Tutor"): DeckCard => { const dc = cultivate(name); const u = dc.tags!.units![0]!; u.steps = [{ ...u.steps[0], upTo: undefined, amount: { fixed: 1 } }, { op: "put", to: "hand" }, u.steps[4]] as never; dc.tags!.abilities[0].toZone = "hand"; return dc; };
const deck: DeckInputs = {
  id: "syn", commanders: [plain("Atlas", "Legendary Creature — Cat", "{3}", 3)],
  library: [...many(36, forest), ...many(30, (i) => plain(`Bear ${i}`, "Creature — Bear", "{1}{G}", 2)), draw(0), draw(1), draw(2), ...many(30, (i) => plain(`Blank ${i}`, "Sorcery", "{16}", 16))],
};

describe("normal bound", () => {
  test("the upper tail and its inverse", () => {
    expect(normalSf(0)).toBeCloseTo(0.5, 6);
    expect(normalSf(1.959964)).toBeCloseTo(0.025, 6);
    expect(normalQuantileUpper(0.05)).toBeCloseTo(1.6449, 3);
  });
  test("spec D1 3.1: about 6,600 cells give 4.33, and the bound grows with the cell count", () => {
    expect(bonferroniBound(6600)).toBeCloseTo(4.33, 2);
    expect(bonferroniBound(1000)).toBeLessThan(bonferroniBound(6600));
    expect(bonferroniBound(1)).toBeCloseTo(1.6449, 3);
  });
});

describe("paired statistics", () => {
  test("delta, SE of the per-game differences and z", () => {
    const p = pairedStats([1, 2, 3, 4], [2, 2, 5, 4]); // differences 1, 0, 2, 0
    expect(p.delta).toBeCloseTo(0.75, 10);
    expect(p.se).toBeCloseTo(Math.sqrt(((0.25 ** 2) + (0.75 ** 2) + (1.25 ** 2) + (0.75 ** 2)) / 3 / 4), 10);
    expect(p.z).toBeCloseTo(p.delta / p.se, 10);
  });
  test("a constant difference has no SE: +Infinity up, 0 at zero", () => {
    expect(pairedStats([1, 2], [2, 3]).z).toBe(Infinity);
    expect(pairedStats([1, 2], [1, 2]).z).toBe(0);
    expect(pairedStats([2, 3], [1, 2]).z).toBe(0);
  });
});

describe("the F2 verdict", () => {
  const cell = (delta: number, z: number): F2Cell => ({ deck: "d", arm: "greedy", index: 0, name: "X", meanOriginal: 15, violations: [], n: 2000, delta, se: delta / z, z });
  test("only a rise at or past the bound fails", () => {
    expect(failsF2({ delta: 0.1, z: 5 }, 4.33)).toBe(true);
    expect(failsF2({ delta: 0.1, z: 4.33 }, 4.33)).toBe(true);
    expect(failsF2({ delta: 0.1, z: 4 }, 4.33)).toBe(false);
    expect(failsF2({ delta: -0.5, z: 9 }, 4.33)).toBe(false);
  });
  test("the summary recomputes the bound from the cell count, ranks by z and fails on a planted cell", () => {
    const cells = [cell(-0.3, -10), cell(0.2, 6), cell(0.01, 1)];
    const s = summariseF2(cells);
    expect(s.cells).toBe(3);
    expect(s.bound).toBeCloseTo(bonferroniBound(3), 10);
    expect(s.top.map((c) => c.z)).toEqual([6, 1, -10]);
    expect(s.failures).toHaveLength(1);
    expect(s.ok).toBe(false);
    expect(summariseF2([cell(-0.3, -10)]).ok).toBe(true);
    expect(summariseF2([]).ok).toBe(false);
  });
});

/** The cards the hand holds at each turn, mulligan off: 7 + T plus whatever moved a card to the hand. The clause engine, as the product runs it. */
const avail = (d: DeckInputs, turns = 8): number[][] => simulateLegacy(d.library, { ...answerNames([...d.commanders, ...d.library]), trials: 60, turns, seed: 7, holdUp: 0, mulligan: false, cardsAvailable: "perGame", commanders: d.commanders } as never).cardsAvailableGames!;
const withLib = (extra: DeckCard[]): DeckInputs => ({ ...deck, library: [...extra, ...deck.library.filter((c) => !c.card.name.startsWith("Divination")), ...many(3 - extra.length > 0 ? 3 - extra.length : 0, (i) => plain(`Blank x${i}`, "Sorcery", "{16}", 16))] });

describe("the swap", () => {
  const lib = deck.library;
  test("movers are the cards whose plan runs a draw or a search to the hand: the draw spells", () => {
    expect(moverIndexes(lib)).toEqual([66, 67, 68]);
    expect(isMover(cultivate())).toBe(true);
    expect(isMover(tutor())).toBe(true);
    expect(isMover(plain("Bear", "Creature", "{1}", 1))).toBe(false);
  });
  test("a swapped draw mover adds no card: 7 + T in every game with mulligan off, and the unswapped deck is above it", () => {
    const o = avail(deck), s = avail(vanillaDeck(deck));
    s.forEach((g, t) => g.forEach((n) => expect(n).toBe(7 + t + 1)));
    expect(o[7]!.every((n) => n >= 15)).toBe(true);
    expect(o[7]!.reduce((a, b) => a + b, 0)).toBeGreaterThan(s[7]!.reduce((a, b) => a + b, 0));
    expect(vanillaOf(lib[66]!).tags!.units![0]!.steps).toEqual([{ op: "draw", amount: { fixed: 0 }, abilities: [0] }]);
    expect(isMover(vanillaOf(lib[66]!))).toBe(false);
  });
  test("a split fetch keeps its land on the battlefield and puts none into the hand", () => {
    const c = cultivate(), v = vanillaOf(c);
    expect(v.tags!.units![0]!.steps.map((x: any) => [x.op, x.to, x.amount?.fixed])).toEqual([["search", undefined, 1], ["reveal", undefined, undefined], ["put", undefined, undefined], ["shuffle", undefined, undefined]]);
    expect(isMover(v)).toBe(false);
    expect(planCard(v, false, undefined, NOTHING_DIES).run).toHaveLength(1);
    const d = withLib([cultivate("Cultivate A"), cultivate("Cultivate B"), cultivate("Cultivate C")]);
    avail(vanillaDeck(d)).forEach((g, t) => g.forEach((n) => expect(n).toBe(7 + t + 1)));
    expect(avail(d)[7]!.some((n) => n > 15)).toBe(true);
  });
  test("a pure tutor finds nothing: its search, put and shuffle become a draw of nothing, and it still runs", () => {
    const t = tutor(), v = vanillaOf(t);
    expect(v.tags!.units![0]!.steps.map((x: any) => x.op)).toEqual(["draw"]);
    expect(planCard(v, false, undefined, NOTHING_DIES).run).toHaveLength(1);
    const d = withLib([tutor("Tutor A"), tutor("Tutor B"), tutor("Tutor C")]);
    avail(vanillaDeck(d)).forEach((g, t2) => g.forEach((n) => expect(n).toBe(7 + t2 + 1)));
    expect(avail(d)[7]!.some((n) => n > 15)).toBe(true);
  });
  test("a card of the graveyard does not come back to the hand", () => {
    const d = draw(0);
    d.tags!.units![0] = { clause: d.tags!.units![0]!.clause, kind: "spell", steps: [{ op: "return", from: "graveyard", to: "hand", back: { n: 2 } }], read: { complete: true, unread: [] } } as never;
    expect(isMover(d)).toBe(true);
    const v = vanillaOf(d);
    expect(v.tags!.units![0]!.steps).toEqual([{ op: "draw", amount: { fixed: 0 } }]);
    expect(isMover(v)).toBe(false);
  });
  test("of two piles none goes into the hand", () => {
    const d = draw(0), look = { n: 5, how: "reveal", split: "theirs", takes: [], rest: "graveyard" };
    d.tags!.units![0] = { clause: d.tags!.units![0]!.clause, kind: "spell", steps: [{ op: "put", from: "library", to: "hand", look }], read: { complete: true, unread: [] } } as never;
    expect(isMover(d)).toBe(true);
    const { split: _s, ...left } = look;
    expect(vanillaOf(d).tags!.units![0]!.steps).toEqual([{ op: "put", from: "library", to: "hand", look: left }]);
  });
  test("a look at the library takes no card into the hand, and a land of it still goes onto the battlefield", () => {
    const d = draw(0), look = { n: 4, how: "look", takes: [{ of: [{ type: "land" }], n: 1, to: "battlefield", tapped: true }, { n: 1, orElse: true }], rest: "bottom" };
    d.tags!.units![0] = { clause: d.tags!.units![0]!.clause, kind: "spell", steps: [{ op: "put", from: "library", to: "hand", look }], read: { complete: true, unread: [] } } as never;
    expect(isMover(d)).toBe(true);
    const v = vanillaOf(d);
    expect(v.tags!.units![0]!.steps).toEqual([{ op: "put", from: "library", to: "hand", look: { ...look, takes: look.takes.slice(0, 1) } }]);
    expect(isMover(v)).toBe(false);
  });
  test("cards exiled for us to play are cards at hand: the swap exiles none, and the mana beside them stays", () => {
    const rows = JSON.parse(readFileSync(new URL("../../matcher/src/sim/engine/__fixtures__/exile-play-cards.json", import.meta.url), "utf8")) as Record<string, DeckCard>;
    for (const n of ["Light Up the Stage", "Expressive Iteration", "Outpost Siege", "Professional Face-Breaker", "Jeska's Will", "Commune with Lava"]) {
      const d = rows[n]!, v = vanillaOf(d);
      expect(isMover(d), n).toBe(true);
      expect(swapViolations(d, v, [d], [v], answerNames([d]), answerNames([v])), n).toEqual([]);
    }
  });
  /** A removal ability on a draw spell, as the derive writes one: an answer by the report's own rule, and a draw. */
  const removal = { kind: "on-cast", effect: { kind: "" }, emits: [{ verb: "leaves", subject: { control: "opp", token: null, type: "creature", scope: "target" } }], repeats: "once" };
  const both = (): DeckCard => { const dc = draw(0); dc.card = { ...dc.card, name: "Dig Out" } as never; dc.tags!.abilities.push(removal as never); return dc; };
  test("a draw spell that is also an answer: the swap strips the draw and nothing else, abilities untouched", () => {
    const b = both(), full = [...lib.slice(0, 66), b, ...lib.slice(67)];
    const swapped = full.map((c) => (c === b ? vanillaOf(c) : c));
    const heldO = answerNames([...deck.commanders, ...full]), heldS = answerNames([...deck.commanders, ...swapped]);
    expect(heldO.answers.has("Dig Out")).toBe(true);
    expect(swapped[66]!.tags!.abilities).toEqual(b.tags!.abilities);
    expect(swapViolations(b, swapped[66]!, [...full, ...deck.commanders], [...swapped, ...deck.commanders], heldO, heldS)).toEqual([]);
  });
  test("a swap that dropped the tags would be caught: `tags: null` loses the answer and the plan", () => {
    const b = both(), full = [...lib.slice(0, 66), b, ...lib.slice(67)];
    const crude = full.map((c) => (c === b ? { ...c, tags: null } : c));
    const v = swapViolations(b, crude[66]!, [...full, ...deck.commanders], [...crude, ...deck.commanders], answerNames([...deck.commanders, ...full]), answerNames([...deck.commanders, ...crude]));
    expect(v.join(" | ")).toMatch(/answer or protection membership changed/);
  });
  test("a swap that would make the plan refuse is a violation, and a swap that leaves the card a mover is one", () => {
    const d0 = draw(0), v = vanillaOf(d0);
    const refused = { ...v, tags: { ...v.tags!, units: [{ ...v.tags!.units![0]!, read: { complete: false, unread: ["op: x"] } }] } } as DeckCard;
    const g = [d0, ...lib.slice(1)], held = answerNames(g);
    expect(swapViolations(d0, refused, g, [refused, ...lib.slice(1)], held, held).join(" | ")).toMatch(/the plan changed/);
    expect(swapViolations(d0, d0, g, g, held, held).join(" | ")).toMatch(/still moves a card to the hand/);
  });
  test("a tutor swapped keeps its characteristics, so it stays a target of other tutors", () => {
    const t = tutor(); t.tags!.characteristics = { types: ["sorcery"], subtypes: [], colors: [], identity: [], cmc: 3, power: null, toughness: null, token: false, keywords: [] } as never;
    expect(vanillaOf(t).tags!.characteristics).toEqual(t.tags!.characteristics);
  });
  test("a Cultivate swap is no violation: the same accelerant, the same readings, a mover before and not after", () => {
    const cult = cultivate(), full = [cult, ...lib], sw = vanillaOf(cult), sFull = [sw, ...lib];
    expect(moverIndexes(full)).toContain(0);
    expect(swapViolations(cult, sw, full, sFull, answerNames(full), answerNames(sFull))).toEqual([]);
  });
});

describe("F1 on the entry", () => {
  test.each(ARMS)("a synthetic deck with draws passes against each game's own b, $name, T1-T10", (arm) => {
    const r = f1Check(deck, arm, 300, 10);
    expect(r).toMatchObject({ games: 300, gameTurns: 3000, mismatches: 0 });
  });
  test("a COMMANDER that draws is swapped too: F1 passes with it, and the unswapped deck does not read 7 + T", () => {
    const cmd = real(run, "Elvish Visionary", "Atlas Visionary", "{1}");
    const d: DeckInputs = { ...deck, commanders: [cmd] };
    expect(isMover(cmd, true)).toBe(true);
    expect(f1Check(d, ARMS[0], 200, 10)).toMatchObject({ mismatches: 0 });
    expect(isMover(vanillaDeck(d).commanders[0]!, true)).toBe(false);
  });
  test("a counter off by one in the bottomed games fails: a fabricated run with 7 + T in every game", () => {
    const fake = () => ({ cardsAvailableGames: Array.from({ length: 4 }, (_, i) => [8 + i, 8 + i, 8 + i]), cardsAvailableBottomed: [0, 1, 0] }) as never;
    const r = f1Check(deck, ARMS[0], 3, 4, fake);
    expect(r.mismatches).toBe(4);
    expect(r.firstMismatch).toMatch(/game 1 T1/);
  });
  test("a run without the bottomed flags is refused, not inferred", () => {
    expect(() => f1Check(deck, ARMS[0], 3, 4, () => ({ cardsAvailableGames: [[8], [9], [10], [11]] }) as never)).toThrow(/bottomed/);
  });
});

describe("F2 on the entry", () => {
  test("a draw spell swapped for a vanilla lowers the mean cards available: negative delta, no failure, no violation, same seed", () => {
    const cells = f2Cells(deck, ARMS[0], 600);
    expect(cells).toHaveLength(3);
    for (const c of cells) { expect(c.delta).toBeLessThan(0); expect(c.violations).toEqual([]); }
    expect(summariseF2(cells).failures).toEqual([]);
  });
  test("a deck with nothing to swap has no cells", () => {
    expect(f2Cells({ ...deck, library: deck.library.filter((c) => !c.card.name.startsWith("Divination")) }, ARMS[0], 50)).toEqual([]);
  });
});

/** THE TOOL READS A CARD AS THE ENGINE DOES (#2110). The rows are the engine's own fixtures; the cost is cut so that a small deck plays the card ({X} is kept, and the cost of a card with cycling or another use in the hand, which is so used while it cannot be cast), and the deck holds something of each kind a trigger may hear. The games are the entry's, so the card goes through the engine's reader and not through this file's idea of it. */
describe("the card as the engine reads it", () => {
  const DIR = new URL("../../matcher/src/sim/engine/__fixtures__/", import.meta.url);
  const quick = (dc: DeckCard, name = dc.card.name): DeckCard => { const land = /\bLand\b/.test(dc.card.typeLine ?? ""), x = (dc.card.manaCost ?? "").includes("{X}"), cycles = dc.tags?.faces?.some((f) => f.keywords.some((k) => k.name === "cycling")) === true || dc.tags?.units?.some((u) => u.counted?.from === "hand") === true; return { ...dc, card: { ...dc.card, name, ...(land || cycles ? {} : { manaCost: x ? "{X}" : "{1}", manaValue: x ? 0 : 1 }) } as never }; };
  const basics = ["Plains:W", "Island:U", "Swamp:B", "Mountain:R", "Forest:G"].map((b) => b.split(":") as [string, string]);
  const basic = (i: number): DeckCard => { const [n, c] = basics[i % 5]!; return { card: { name: n, typeLine: `Basic Land — ${n}`, oracleText: "", keywords: [], colors: [], manaValue: 0, producedMana: [c] } as never, tags: null }; };
  /** What a trigger may hear or a cost may take: an artifact that is cheap to give up and one with a mana value worth counting, an Aura, a Hero with power 5, an instant, and Cathedral Sanctifier ("When this creature enters, you gain 3 life."). None of them draws. */
  const heard = [...([["Artifact", 1], ["Artifact", 3], ["Enchantment — Aura", 1], ["Legendary Creature — Elf Hero", 1], ["Instant", 1]] as const).map(([t, mv], i) => { const c = plain(`Heard ${i}`, t, `{${mv}}`, mv); return { ...c, card: { ...c.card, power: "5", toughness: "5" } as never }; }), quick(fixture("clause-zones-cards.json")["Cathedral Sanctifier"] as unknown as DeckCard)];
  const deckOf = (dc: DeckCard, commander = false): DeckInputs => ({
    id: dc.card.name, commanders: [commander ? quick(dc) : plain("Atlas", "Legendary Creature — Cat", "{6}", 6)],
    library: [...many(38, basic), ...many(commander ? 0 : 6, () => quick(dc)), ...many(36, (i) => heard[i % 6]!), ...many(8, (i) => plain(`Blank ${i}`, "Sorcery", "{16}", 16))],
  });
  const above = (d: DeckInputs, trials = 60): number => f1Check(d, ARMS[0], trials, 10, (_swapped, arm, o) => entryRun(d, d.library, arm, o).result).mismatches;

  test.each<[string, string, string]>([
    ["a fixed draw", "clause-run-cards.json", "Divination"],
    ["a draw for a target player", "counted-cards.json", "Deep Analysis"],
    ["each player draws", "counted-cards.json", "Howling Mine"],
    ["a counted draw", "board-count-cards.json", "Rishkar's Expertise"],
    ["a draw of its own power, and a discard", "board-count-cards.json", "Champion of Wits"],
    ["a draw of the hand that discards as many", "wheel-cards.json", "Ancient Excavation"],
    ["a wheel", "wheel-cards.json", "Windfall"],
    ["a wheel of a fixed number", "wheel-cards.json", "Reforge the Soul"],
    ["an X draw", "x-paid-cards.json", "Stroke of Genius"],
    ["an X draw that costs X life", "x-paid-cards.json", "Damnable Pact"],
    ["a permanent that enters with an X draw", "x-paid-cards.json", "Gadwick, the Wizened"],
    ["a trigger read whole", "more-triggers-cards.json", "Beast Whisperer"],
    ["a trigger with a limit beside its event", "more-triggers-cards.json", "Welcoming Vampire"],
    ["a trigger that is paid for", "trigger-pay-cards.json", "Mentor of the Meek"],
    ["a draw beside a token", "token-cards.json", "Big Score"],
    ["a token that is given up to draw", "creature-token-cards.json", "Thraben Inspector"],
    ["a land that is cycled", "cycling-cards.json", "Barren Moor"],
    ["a spell that is cycled for a land", "cycling-cards.json", "Angel of the Ruins"],
    ["a spell that is cycled", "cycling-cards.json", "Reconnaissance Mission"],
    ["a land used from the hand for a card of the graveyard", "from-hand-cards.json", "Takenuma, Abandoned Mire"],
    ["a spell used from the hand for a card of the top two", "from-hand-cards.json", "Visionary's Dance"],
  ])("%s: %s, %s is a mover, its deck draws past 7 + T, and swapped it draws nothing", (_what, file, name) => {
    const dc = fixture(file)[name] as unknown as DeckCard, d = deckOf(dc), all = [...d.library, ...d.commanders];
    expect(above(d)).toBeGreaterThan(0);
    expect(isMover(dc)).toBe(true);
    const c = d.library.find((x) => x.card.name === name)!, v = vanillaOf(c), sw = all.map((x) => (x === c ? v : x));
    expect(isMover(v)).toBe(false);
    expect(swapViolations(c, v, all, sw, answerNames(all), answerNames(sw))).toEqual([]);
    for (const arm of ARMS) expect(f1Check(d, arm, 60, 10).mismatches).toBe(0);
  });

  test("a card that is cycled loses its cycling and nothing else: a swap that drops another keyword of a face is a violation, and a commander is never cycled", () => {
    const stored = fixture("cycling-cards.json")["Barren Moor"] as unknown as DeckCard, moor = { ...stored, tags: { ...stored.tags!, faces: stored.tags!.faces!.map((f) => ({ ...f, keywords: [...f.keywords, { name: "flash" as const }] })) } } as DeckCard;
    const v = vanillaOf(moor), crude = { ...moor, tags: { ...moor.tags!, faces: undefined } } as DeckCard, held = answerNames([moor]);
    expect(v.tags!.faces!.map((f) => f.keywords)).toEqual([[{ name: "flash" }]]);
    expect(swapViolations(moor, v, [moor], [v], held, held)).toEqual([]);
    expect(swapViolations(moor, crude, [moor], [crude], held, held)).toEqual(["a keyword of a face, cycling aside, changed"]);
    expect([isMover(moor), isMover(moor, true)]).toEqual([true, false]);
  });

  /** A counted number of lands for the hand: Traverse the Outlands' row ("the greatest power"), its lands put into the hand. */
  const landsToHand = (): DeckCard => { const dc = structuredClone(fixture("board-count-cards.json")["Traverse the Outlands"]) as any; for (const s of dc.tags.units[0].counted.steps) if (s.op === "search" || s.op === "put") { s.to = "hand"; delete s.state; } return dc; };
  test("a counted search for lands: to the battlefield it moves nothing to the hand and is left as it is; to the hand it is swapped out", () => {
    const field = fixture("board-count-cards.json")["Traverse the Outlands"] as unknown as DeckCard;
    expect(planCard(readCard(field), false, undefined, NOTHING_DIES).run.map((d) => d.steps[0])).toMatchObject([{ op: "search", amount: { count: "greatest-power" } }]);
    expect(vanillaOf(field)).toBe(field);
    expect(f1Check(deckOf(field), ARMS[0], 60, 10).mismatches).toBe(0);
    const hand = landsToHand();
    expect(isMover(hand)).toBe(true);
    expect(above(deckOf(hand))).toBeGreaterThan(0);
    expect(planCard(readCard(vanillaOf(hand)), false, undefined, NOTHING_DIES).run.map((d) => d.steps.map((s) => [s.op, s.amount]))).toEqual([[["draw", { fixed: 0 }]]]);
    expect(f1Check(deckOf(hand), ARMS[0], 60, 10).mismatches).toBe(0);
  });

  /** THE FENCE: every row of the engine's fixtures that holds a card and its tags, in the library and as the commander. F1 finds a card this tool misses only where the card draws in the fence's games, so it says nothing of a row that never does: those the tool sees are `SILENT`, by name, and each is asked of the tool itself. A clause that does not draw here, on a card whose other clause does, is not told apart. */
  const rows = readdirSync(DIR).filter((f) => f.endsWith(".json")).flatMap((f) => Object.entries(fixture(f)).flatMap(([n, r]) => (r.card !== undefined && r.tags != null && Array.isArray(r.tags.units) ? [[`${f} ${n}`, r as unknown as DeckCard] as const] : [])));
  const GAMES = 30, seats = [false, true];
  test("F1 holds for every card of the engine's fixtures", () => {
    expect(rows.length).toBeGreaterThan(400);
    const bad: string[] = [];
    for (const [id, dc] of rows) for (const commander of seats) {
      const r = f1Check(deckOf(dc, commander), ARMS[0], GAMES, 10);
      if (r.mismatches > 0) bad.push(`${id}${commander ? " (commander)" : ""}: ${r.firstMismatch}`);
    }
    expect(bad).toEqual([]);
  }, 120_000);

  /** THE MOVERS THAT NEVER DRAW IN THE FENCE'S GAMES, in either seat. A row that joins or leaves the list fails. */
  const SILENT = [
    // They take creature cards of one type out of the graveyard, where the fence's games have none.
    "chosen-type-cards.json Aphetto Dredging", "chosen-type-cards.json Grave Sifter",
    // They wait for a creature of ours, or for themselves, to die, to leave or to be sacrificed, which nothing in these games brings about.
    "clause-may-cards.json Solemn Simulacrum", "clause-zones-cards.json Silverback Shaman", "clause-zones-cards.json Thalakos Seer",
    "creature-token-cards.json Grim Haruspex", "creature-token-cards.json Kels, Fight Fixer", "creature-token-cards.json Thopter Shop", "more-triggers-cards.json Eloise, Nephalia Sleuth", "more-triggers-cards.json Moldervine Reclamation", "token-ability-cards.json Ulvenwald Mysteries", "token-cards.json Undead Augur", "trigger-asks-cards.json Dina, Essence Brewer", "trigger-pay-cards.json Nihil Spellbomb",
    // The pilot does not use them: a protection it holds, a land it does not give up, a wheel that draws one card fewer than it throws away.
    "clause-rulings-cards.json Overmaster", "extra-cost-cards.json Fiery Islet", "wheel-cards.json Dark Deal",
    // Cycled in no game here: an answer it holds, a land that would find a colour no card here asks for, a search for an artifact land where there is none.
    "cycling-cards.json Slice and Dice", "cycling-cards.json Ash Barrens", "cycling-cards.json Sojourner's Companion",
    // Its draw asks for a token made this turn, and what makes one here is its own ability of {8}.
    "token-ability-cards.json Idol of Oblivion",
    // It draws for a Zombie card, and there is none here.
    "if-you-do-cards.json Cemetery Recruitment",
    // A held answer and a held protection, a cost of {C}{C} that no land here pays, and a wait for an artifact creature to enter.
    "harmless-cards.json Flick a Coin", "harmless-cards.json Illusionist's Stratagem", "harmless-cards.json Endbringer", "harmless-cards.json Losheel, Clockwork Scholar",
    // They count what is not there, or too few of it for the pilot: creatures of ours with a +1/+1 counter, Bobbleheads.
    "type-count-cards.json Armorcraft Judge", "type-count-cards.json Inspiring Call", "type-count-cards.json Intelligence Bobblehead",
    // It draws for a gold counter, which a Dragon entering puts there, and the fence has none.
    "counter-cost-cards.json Dragon's Hoard",
    // It gives up a Treasure, which a creature of ours brings by combat damage: the fence has neither.
    "exile-play-cards.json Professional Face-Breaker",
    // She draws for each green creature: the fence has none, and the Elf she makes, a source of mana, is no token the engine makes.
    "counter-cost-cards.json Freyalise, Llanowar's Fury",
    // They take a card of our graveyard of a kind there is none of here, or as they die, or beside creatures there are none of, or for a land the pilot does not give up.
    "graveyard-take-cards.json Buried Ruin", "graveyard-take-cards.json Crystal Chimes", "graveyard-take-cards.json Dundoolin Weaver", "graveyard-take-cards.json Hanna, Ship's Navigator", "graveyard-take-cards.json Life from the Loam", "graveyard-take-cards.json Myr Retriever", "graveyard-take-cards.json Phyrexian Reclamation", "graveyard-take-cards.json Ravos, Soultender", "graveyard-take-cards.json Wrenn and Six",
    // They count the creature cards of our graveyard, where none goes here, and the one draws as it dies.
    "counted-draw-cards.json Corpse Augur", "counted-draw-cards.json Grim Flowering",
    // Their conditions are never true here: a token made this turn, a counter put on a creature, a card that left the graveyard, four creature cards in it, another creature with a +1/+1 counter, a creature card to return beside four artifacts.
    "condition-cards.json Bennie Bracks, Zoologist", "condition-cards.json Lord Jyscal Guado", "condition-cards.json Primary Research", "condition-cards.json Oversold Cemetery", "condition-cards.json Zegana, Utopian Speaker", "condition-cards.json Golbez, Crystal Collector",
  ];
  test("the tool sees the movers that never draw in the fence", () => {
    const of = new Map<string, DeckCard>(rows);
    expect(SILENT.filter((id) => !isMover(of.get(id)!))).toEqual([]);
  });
  test("no other mover of the fixtures is silent, and none of these draws", () => {
    const silent = rows.filter(([, dc]) => { const as = seats.filter((k) => isMover(dc, k)); return as.length > 0 && as.every((k) => above(deckOf(dc, k), GAMES) === 0); }).map(([id]) => id);
    expect(silent.sort()).toEqual([...SILENT].sort());
  }, 120_000);
});

/** #2034, owner ruling 2026-12-15 "Everything to T10": this check runs the product horizon. */
test("sim-cards-available F1 runs T1-T10", () => { expect(HORIZON).toBe(10); });
