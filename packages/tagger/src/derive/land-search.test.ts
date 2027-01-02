import { describe, expect, test } from "vitest";
import { deriveAsCorpus } from "../derive-worker.js";
import type { ClauseRecord } from "../canonicalize.js";
import type { Unit } from "../schema.js";
import { landSearchOf } from "./land-search.js";
import fixtures from "./land-search.fixtures.json" with { type: "json" };

/** `Unit.counted` of a search for up to N basic lands (#1993). The cards are the corpus's own: printed text and stored clause record, dumped from Mongo 2026-12-25. */
type Fx = { source: Record<string, unknown> & { oracleText: string }; canonical: ClauseRecord[]; segmentHash?: string };
const F = fixtures as unknown as Record<string, Fx>;
const units = (name: string, f: Fx = F[name]!): Unit[] => deriveAsCorpus({ doc: { oracleId: name, name, canonical: f.canonical, segmentHash: f.segmentHash } as never, source: f.source, isToken: false }).tags.units!;
const BASIC = { control: "you", token: null, type: "land", basic: true };
const found = (share?: "land-type") => [{ op: "search", upTo: true, amount: { fixed: 2 }, object: BASIC, ...(share === undefined ? {} : { share }) }, { op: "put", state: { tapped: true } }, { op: "shuffle" }];

describe("a search for up to N basic lands", () => {
  test.each<[string, number, unknown, string]>([
    ["Myriad Landscape", 3, { steps: found("land-type") }, "later: counted amount"],
    ["Springbloom Druid", 1, { steps: found(), cost: { sacrifice: [{ amount: "1", subject: { control: "you", token: null, type: "land" } }] } }, "link: if-did"],
    ["Circuitous Route", 1, { steps: found() }, "filter: anyOf"],
    ["Map the Frontier", 1, { steps: found() }, "filter: anyOf"],
  ])("%s #%i", (name, clause, want, why) => {
    const u = units(name).find((x) => x.clause === clause)!;
    expect(u.counted).toEqual(want);
    expect(u.read).toMatchObject({ complete: false, unread: expect.arrayContaining([why]) });
  });
  test("as many as the greatest power among our creatures (Traverse the Outlands)", () => {
    const u = units("Traverse the Outlands").find((x) => x.clause === 1)!;
    expect(u.counted).toEqual({ steps: [{ op: "search", upTo: true, amount: { count: "greatest-power" }, object: BASIC }, { op: "put", state: { tapped: true } }, { op: "shuffle" }] });
    expect(u.read).toMatchObject({ complete: false, unread: ["later: counted amount"] });
    for (const t of ["Search your library for up to X basic land cards, where X is the number of lands you control. Put those cards onto the battlefield tapped, then shuffle.", "Search your library for up to X basic land cards, where X is the greatest power among creatures you control. Reveal those cards, put them into your hand, then shuffle."]) expect(landSearchOf(t, "spell")).toBeUndefined();
  });
  test("up to X, the X the spell was cast for: of a spell, or as the creature it became enters (Sporocyst)", () => {
    const want = [{ op: "search", upTo: true, amount: { x: true }, object: BASIC }, { op: "put", state: { tapped: true } }, { op: "shuffle" }];
    const u = units("Sporocyst").find((x) => x.clause === 3)!;
    expect(u.counted).toEqual({ steps: want });
    expect(u.read).toMatchObject({ complete: false, unread: ["later: counted amount"] });
    const text = "Search your library for up to X basic land cards, put them onto the battlefield tapped, then shuffle.", low = text.charAt(0).toLowerCase() + text.slice(1);
    expect(landSearchOf(text, "spell")?.steps).toEqual(want);
    expect(landSearchOf(text, "activated")).toBeUndefined();
    for (const h of ["When this creature dies, ", "Whenever this creature attacks, ", "Whenever another creature you control enters, "]) expect(landSearchOf(h + low, "triggered")).toBeUndefined();
    expect(units("New Frontiers").filter((x) => x.counted !== undefined)).toEqual([]);
  });
  test("one land of each of two kinds (Krosan Verge)", () => {
    const of = (subtype: unknown) => ({ control: "you", token: null, type: "land", subtype }), u = units("Krosan Verge").find((x) => x.counted !== undefined)!;
    expect(u.counted).toEqual({ steps: [{ op: "search", upTo: true, amount: { fixed: 2 }, object: of(["forest", "plains"]), each: [of("forest"), of("plains")] }, { op: "put", state: { tapped: true } }, { op: "shuffle" }] });
    expect(u.cost).toEqual({ mana: "{2}", tap: true, sacrifice: [{ amount: "1", subject: { self: true } }] });
    const text = "Search your library for a Forest card and a Plains card, put them onto the battlefield tapped, then shuffle.", say = (s: string) => landSearchOf(s, "activated");
    expect(say(text)).toBeDefined();
    for (const s of [text.replace(" and a", " or a"), text.replace(" and a", " and/or a"), text.replace("a Plains", "a Shrine"), text.replace("a Forest", "a Zombie"), text.replace("a Plains", "a Forest"), text.replace("a Plains", "a basic Plains"), text.replace("onto the battlefield tapped", "into your hand"), text.replace("a Plains card,", "a Plains card and an Island card,"), `${text} You gain 2 life.`]) expect(say(s), s).toBeUndefined();
  });
  const onto = (object: object, n?: number, tapped = true) => [{ op: "search", ...(n === undefined ? { amount: { fixed: 1 } } : { upTo: true, amount: { fixed: n } }), object }, { op: "put", ...(tapped ? { state: { tapped: true } } : {}) }, { op: "shuffle" }], LANDS = { control: "you", token: null, type: "land" };
  test.each<[string, number, unknown]>([
    ["Hour of Promise", 1, { steps: onto(LANDS, 2), beside: ["two Zombies with three Deserts"] }],
    ["Vastwood Surge", 2, { steps: onto(BASIC, 2), beside: ["the kicker, which is never paid"] }],
    ["Primal Growth", 2, { steps: onto(BASIC, undefined, false), beside: ["the kicker, which is never paid"] }],
    ["Growth Spasm", 1, { steps: onto(BASIC), beside: ["an Eldrazi Spawn"] }],
    ["Attune with Aether", 1, { steps: [{ op: "search", object: BASIC, to: "hand" }, { op: "reveal" }, { op: "put", to: "hand" }, { op: "shuffle" }], beside: ["energy"] }],
    ["Hunting Wilds", 2, { steps: onto({ ...LANDS, subtype: "forest" }, 2) }],
    ["Nissa's Pilgrimage", 1, { steps: [{ op: "search", upTo: true, amount: { fixed: 2 }, object: { ...BASIC, subtype: "forest" } }, { op: "reveal" }, { op: "put", state: { tapped: true } }, { op: "put", to: "hand" }, { op: "shuffle" }] }],
  ])("a spell's search and one more sentence: %s #%i", (name, clause, want) => expect(units(name).find((x) => x.clause === clause)!.counted).toEqual(want));
  test("what follows the search is one of the list, word for word, and of a spell", () => {
    const base = "Search your library for a basic land card, put it onto the battlefield tapped, then shuffle.", energy = `${base} You get {E}{E}.`;
    expect(landSearchOf(energy, "spell")).toMatchObject({ beside: ["energy"] });
    expect(landSearchOf(energy, "activated")).toBeUndefined();
    for (const more of ["The player to your right gains control of this artifact.", "Then discard a card.", "Sacrifice a creature.", "Each player draws a card.", "Each opponent gets {E}{E}.", "You get {E}{E}. Discard a card.", "If this spell was kicked, instead search your library for a basic land card, put it into your hand, then shuffle.", "If you control a Forest, instead search your library for up to two basic land cards, put them onto the battlefield, then shuffle.", "You lose 2 life."]) expect(landSearchOf(`${base} ${more}`, "spell"), more).toBeUndefined();
    for (const s of [base, energy.replace("your library", "target player's library"), energy.replace("basic land card", "creature card"), energy.replace("Search", "Sacrifice a land. Search")]) expect(landSearchOf(s, "spell"), s).toBeUndefined();
  });
  test("Myriad Landscape's cost is the unit's own: two mana, its tap and the land itself", () => {
    expect(units("Myriad Landscape").find((x) => x.clause === 3)!.cost).toEqual({ mana: "{2}", tap: true, sacrifice: [{ amount: "1", subject: { self: true } }] });
  });
});

describe("what is not read", () => {
  // Different names, a cost with counters, a header no reader holds, another class to give up, a chosen name, a card for the hand, a card drawn for the land, a basic and a Shrine, a Zombie and a Swamp, two kinds for the hand, an artifact another player gets, a land given up and an "instead" for a creature, tokens of a kicker that no list has, a draw step skipped; and a search that is read already.
  test.each(["Reach the Horizon", "Khalni Heart Expedition", "Ordeal of Nylea", "Larval Scoutlander", "Canoptek Wraith", "Peregrination", "Yuma, Proud Protector", "Blighted Woodland", "Aang's Journey", "Corpse Harvester", "Yasharn, Implacable Earth", "Hithlain Rope", "Entish Restoration", "Scout the Wilderness", "Elfhame Sanctuary"])("%s", (name) => {
    expect(units(name).filter((u) => u.counted !== undefined)).toEqual([]);
  });
  // Synthetic: Khalni Heart Expedition's cost, which derive does not settle (counters AND the card itself), over an effect that is on the closed list of `our-share.ts`.
  test("a cost derive does not settle keeps the clause unread, whatever its effect says", () => {
    const f = structuredClone(F["Khalni Heart Expedition"]!);
    f.source.oracleText = f.source.oracleText.replace(/Search your library.*$/, "Target player draws three cards.");
    delete f.segmentHash;
    const r = f.canonical[1]!;
    r.actions = [...r.actions!.slice(0, 2), { ...r.actions![2]!, verb: "draw", object: "cards", fromZone: null, amount: "three" }];
    const u = units("Khalni Heart Expedition", f).find((x) => x.clause === 2)!;
    expect(u.read.unread).toEqual(expect.arrayContaining(["cost: unsettled", "who: another player performs"]));
    expect(u.counted).toBeUndefined();
  });
  test("a word more, or a number that is not printed", () => {
    const say = (s: string) => landSearchOf(s, "spell"), base = "Search your library for up to two basic land cards that share a land type, put them onto the battlefield tapped, then shuffle.";
    expect(say(base)).toBeDefined();
    for (const s of [base.replace("two", "X"), base.replace("basic ", ""), base.replace(" tapped", ""), `${base} You gain 2 life.`, base.replace("onto the battlefield tapped", "into your hand"), base.replace(" that share a land type", " with different names"), `You may sacrifice a land. If you do, ${base[0]!.toLowerCase()}${base.slice(1)}`]) expect(say(s), s).toBeUndefined();
  });
});
