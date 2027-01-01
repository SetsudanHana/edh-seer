import { expect, test } from "vitest";
import { deriveCardTags, deriveInputOf } from "@edh-seer/tagger";
import type { CardTags, ClauseRecord } from "@edh-seer/tagger";
import type { CardLookup } from "@edh-seer/data/resolve";
import { normalizeName } from "@edh-seer/data/names";
import { analyzeDecklist } from "./orchestrate.js";
import { loadHierarchy, pairReasons } from "./index.js";
import { caresAboutCreatureType, refuseUnresolvedChosenTypes, resolveChosenTypes } from "./chosen-type.js";
import type { DeckCard } from "./types.js";
import fixtures from "./fixtures/chosen-type-deck.json" with { type: "json" };

/** #1526 part 2, owner ruling 2026-11-07: "creatures of the chosen type" (Metallic Mimic, the chosen-type lords) is the DECK'S MAIN creature type -- its most common creature type -- and the card pairs
 *  only with creatures of that type. Neither an anthem over every creature (Mimic paired with 547 creature consumers) nor a refusal.
 *  Source documents and stored `cardClauses.canonical` dumped from Mongo 2026-11-07. */
const F = fixtures as unknown as Record<string, { source: Record<string, unknown> & { _id: string }; canonical: ClauseRecord[] }>;
// Derived once per fixture: `mimicConsumers` maps EVERY fixture to its tags on each call, so each of its tests re-derived all of them (#1398, #1449). The tests only read the result.
const derivedTags = new Map<string, CardTags>();
const tagsOf = (name: string): CardTags => {
  const hit = derivedTags.get(name);
  if (hit) return hit;
  const tags = deriveCardTags(deriveInputOf(F[name]!.source as never, name, name, F[name]!.canonical)) as CardTags;
  derivedTags.set(name, tags);
  return tags;
};
const dc = (name: string): DeckCard => ({ card: F[name]!.source as unknown as DeckCard["card"], tags: tagsOf(name) });

/** The REAL orchestrate path (`analyzeDecklist` -> `analyzeResolvedDeck` -> `analyzeDeckStructured`), fed stored documents and the tags derived from their stored clauses. */
async function mimicConsumers(decklist: string): Promise<string[]> {
  const byName = new Map(Object.entries(F).map(([n, f]) => [normalizeName(n), { ...f.source, searchNames: [normalizeName(n)], tags: { produces: [], cares: [] } }]));
  const tagsById = new Map(Object.entries(F).map(([n, f]) => [f.source._id, tagsOf(n)]));
  const lookup: CardLookup = { async findByName(n: string) { return (byName.get(n) ?? null) as never; }, async allCombos() { return []; } };
  const sources = { lookup, tagsLookup: { findOne: async (id: string) => tagsById.get(id) ?? null }, tokenTags: () => null, tokenArt: async () => new Map<string, string>() } as never;
  const { report } = await analyzeDecklist(decklist, undefined, async () => sources);
  return report.edges.flatMap((e) => e.reasons)
    .filter((r) => r.producer === "Metallic Mimic" && r.tag === "static:enters-with-counters")
    .map((r) => r.consumer!).sort();
}

const ELF_DECK = ["Metallic Mimic", "Llanowar Elves", "Elvish Mystic", "Elvish Archdruid", "Generous Patron", "Grizzly Bears", "Serra Angel", "Kros, Defense Contractor"].map((n) => `1 ${n}`).join("\n");

test("in a deck whose main creature type is Elf, Metallic Mimic pairs with the Elves and with no other creature", async () => {
  // Generous Patron is an Elf Advisor (stored type line), so it belongs on the paired side; the non-Elves are Bear, Angel and Cat Advisor.
  expect(await mimicConsumers(ELF_DECK)).toEqual(["Elvish Archdruid", "Elvish Mystic", "Generous Patron", "Llanowar Elves"]);
});

test("the chosen type follows the deck: with two Advisors as the most common type Mimic pairs with the Advisors only, not the lone Elf", async () => {
  // Kros (Cat Advisor) and Generous Patron (Elf Advisor) make Advisor the deck's main type; Patron is paired as an Advisor, and Bear and Angel are not.
  const deck = ["Metallic Mimic", "Kros, Defense Contractor", "Generous Patron", "Grizzly Bears", "Serra Angel"].map((n) => `1 ${n}`).join("\n");
  expect(await mimicConsumers(deck)).toEqual(["Generous Patron", "Kros, Defense Contractor"]);
});

// No deck, no main type (a card page, a partner suggestion, the compass's pair isolation): `pairReasons` is handed two cards and the chosen type is unresolved.
// OWNER RULING 2026-11-07 (#1526 part 2, no-deck view): an unresolved chosen-type creature subject pairs ONLY with creatures that themselves care about a creature type -- other lords and kindred
// payoffs. Not every creature (Mimic paired with 547), and not nothing.
const mimicStatic = (c: string) => pairReasons(dc("Metallic Mimic"), dc(c), loadHierarchy()).filter((r) => r.producer === "Metallic Mimic" && r.consumer === c && r.tag === "static:enters-with-counters");

test("with no deck, Metallic Mimic pairs with a creature that cares about a creature type (a lord) and with no other creature", () => {
  expect(mimicStatic("Elvish Archdruid")).not.toEqual([]);
  for (const plain of ["Grizzly Bears", "Serra Angel", "Llanowar Elves", "Elvish Mystic"]) expect(mimicStatic(plain), plain).toEqual([]);
});

// The same ruling for the other readers of an unresolved chosen creature type: a trigger that watches it (Kindred Discovery, the consumer side), a recursion that reaches it (Haunting Voyage), a cost reduction (Herald's Horn).
const pairOf = (a: string, b: string, tag: RegExp) => pairReasons(dc(a), dc(b), loadHierarchy()).filter((r) => tag.test(r.tag));

test("with no deck, a trigger on 'a creature of the chosen type' (Kindred Discovery) hears a creature that cares about a creature type and no other", () => {
  expect(pairOf("Kindred Discovery", "Elvish Archdruid", /^enters:creature/)).not.toEqual([]);
  for (const plain of ["Grizzly Bears", "Serra Angel", "Llanowar Elves"]) expect(pairOf("Kindred Discovery", plain, /^enters:creature/), plain).toEqual([]);
});

test("with no deck, Herald's Horn (cost reduction) and Haunting Voyage (recursion) pair with no creature that ignores creature types, and leave no tag behind that names no type", () => {
  for (const plain of ["Grizzly Bears", "Serra Angel", "Llanowar Elves"]) {
    expect(pairOf("Herald's Horn", plain, /cost-reduction/), plain).toEqual([]);
    expect(pairReasons(dc("Haunting Voyage"), dc(plain), loadHierarchy()).filter((r) => /recursion|__none__/.test(r.tag)), plain).toEqual([]);
  }
  expect(pairOf("Herald's Horn", "Elvish Archdruid", /cost-reduction/)).not.toEqual([]);
});

test("'odd or even' is not a creature-type choice: Extinction Event's tags are left exactly as they were, Haunting Voyage's are not", () => {
  // A COPY of the tags: the refusal is memoised on the tags object, and `tagsOf` hands out one shared object per card.
  const ee = dc("Extinction Event"), hv = dc("Haunting Voyage");
  const [eeTags, hvTags] = [{ ...ee.tags! }, { ...hv.tags! }];
  expect(refuseUnresolvedChosenTypes(eeTags, ee.card.oracleText)).toBe(eeTags);
  expect(refuseUnresolvedChosenTypes(hvTags, hv.card.oracleText)).not.toBe(hvTags);
});

// DERIVE DOES NOT RECORD A TYPE NAMED ONLY IN A CONDITION, A COST OR A COUNT, so the printed text is read too (owner decision 2026-11-07, #1526 part 2): a kindred payoff the derived path misses still pairs.
test("with no deck, a kindred payoff derive does not see (type named in a trigger, a condition, a count or a reveal cost) still pairs with Metallic Mimic", () => {
  for (const payoff of ["Akki Ronin", "Academy Journeymage", "Goldmeadow Stalwart", "Sunderflock"]) expect(mimicStatic(payoff), payoff).not.toEqual([]);
});

test("with no deck, a card that only MAKES a creature of a type (Ambassador Oak's Elf Warrior token, Rhovanion Rampager's amass Goblins) is not a type-caring card", () => {
  for (const maker of ["Ambassador Oak", "Rhovanion Rampager"]) expect(mimicStatic(maker), maker).toEqual([]);
});

// REVIEW OF #1526 (Opus, BLOCK): the ruling is about CREATURE partners. A non-creature partner is paired exactly as it was.
test("with no deck, Metallic Mimic still pairs with a non-creature that cares about its counters (Hardened Scales, Doubling Season)", () => {
  expect(pairOf("Metallic Mimic", "Hardened Scales", /counter-added/)).not.toEqual([]);
  expect(pairReasons(dc("Metallic Mimic"), dc("Doubling Season"), loadHierarchy())).not.toEqual([]);
});

test("with no deck, a chosen-type card's SELF trigger survives (Elvish Soultiller's 'when this creature dies' still hears Viscera Seer's sacrifice)", () => {
  expect(pairOf("Elvish Soultiller", "Viscera Seer", /^dies:/)).not.toEqual([]);
});

test("'Heroes' is the plural of 'Hero': Captain America's 'other Heroes you control' is a creature-type payoff", () => {
  expect(mimicStatic("Captain America, Super-Soldier")).not.toEqual([]);
});

// #1568: THE DERIVED SUBJECT SAYS WHAT WAS CHOSEN (`chosenKind`), so neither the deck resolution nor the no-deck refusal reads the printed words.
const subjectsOfTags = (t: CardTags) => t.abilities.flatMap((a) => [a.trigger?.subject, a.effect.subject, a.doublesOf, ...(a.emits ?? []).map((e) => e.subject)]).filter((s) => s?.chosenType === true);

test("derive stamps the kind: Cloud Key chose a card type, Gathering Stone a creature type, Extinction Event odd or even", () => {
  expect(subjectsOfTags(tagsOf("Cloud Key")).map((s) => s!.chosenKind)).toEqual(["card-type"]);
  expect(subjectsOfTags(tagsOf("Stenn, Paranoid Partisan")).map((s) => s!.chosenKind)).toEqual(["card-type"]);
  expect(new Set(subjectsOfTags(tagsOf("Gathering Stone")).map((s) => s!.chosenKind))).toEqual(new Set(["creature-type"]));
  expect(new Set(subjectsOfTags(tagsOf("Extinction Event")).map((s) => s!.chosenKind))).toEqual(new Set(["parity"]));
  expect(new Set(subjectsOfTags(tagsOf("Kindred Discovery")).map((s) => s!.chosenKind))).toEqual(new Set(["creature-type"]));
});

test("in a deck of Elves, Cloud Key's card-type choice is NOT resolved to the Elf subtype; Kindred Discovery's creature-type choice is", () => {
  const counts = new Map([["elf", 9], ["goblin", 1]]);
  const key = resolveChosenTypes(tagsOf("Cloud Key"), counts, loadHierarchy());
  expect(JSON.stringify(key.abilities)).not.toContain('"subtype":"elf"');
  expect(subjectsOfTags(key).map((s) => s!.chosenKind)).toEqual(["card-type"]);
  const kd = resolveChosenTypes(tagsOf("Kindred Discovery"), counts, loadHierarchy());
  expect(JSON.stringify(kd.abilities)).toContain('"subtype":"elf"');
});

test("with no deck the refusal keys on the kind: a creature-type choice is refused whatever the subject's type or the printed words, a card-type or parity choice never is", () => {
  // Copies, not the shared tags: the refusal is memoised on the tags object, and another test has already called it on these with the card's own words (cue false), so a shared object would answer
  // `toBe(ee)` from that cache and the "creature type" cue below would never be read.
  const [gs, ck, ee] = [tagsOf("Gathering Stone"), tagsOf("Cloud Key"), tagsOf("Extinction Event")].map((t) => ({ ...t }));
  // Gathering Stone's chosen subjects are spells and untyped cards, not creatures: the old creature-subject scope left them the wildcard they were.
  expect(refuseUnresolvedChosenTypes(gs, "")).not.toBe(gs);
  // the words say "creature type" but the derived kind says what was chosen
  expect(refuseUnresolvedChosenTypes(ck, "creature type")).toBe(ck);
  expect(refuseUnresolvedChosenTypes(ee, "creature type")).toBe(ee);
});

test("a subject with NO kind falls back to the printed cue: 'creature type' in the words refuses it, other words do not", () => {
  const strip = (t: CardTags): CardTags => ({ ...t, abilities: JSON.parse(JSON.stringify(t.abilities).replaceAll(/"chosenKind":"[a-z-]+",?/g, "").replaceAll(",}", "}")) });
  // (the refusal is memoised on the tags object, so each reading gets its own copy)
  const [a, b] = [strip(tagsOf("Kindred Discovery")), strip(tagsOf("Kindred Discovery"))];
  expect(JSON.stringify(a.abilities)).not.toContain("chosenKind");
  expect(refuseUnresolvedChosenTypes(a, "choose a creature type")).not.toBe(a);
  expect(refuseUnresolvedChosenTypes(b, "choose a card type")).toBe(b);
});

test("Leyline of Transformation 'creatures you control are the chosen type in addition to their other types' is a type-grant, not a keyword-grant", () => {
  const kinds = tagsOf("Leyline of Transformation").abilities.map((a) => a.effect.kind);
  expect(kinds).toContain("type-grant");
  expect(kinds).not.toContain("keyword-grant");
});

test("a card whose own chosen type is a card type, a land type or odd or even does not CARE about a creature type; a creature-type choice does", () => {
  const cares = (n: string) => caresAboutCreatureType(tagsOf(n), F[n]!.source as never);
  for (const n of ["Cloud Key", "Stenn, Paranoid Partisan", "Shimmer", "Extinction Event"]) expect(cares(n), n).toBe(false);
  for (const n of ["Kindred Discovery", "Gathering Stone", "Herald's Horn"]) expect(cares(n), n).toBe(true);
});

test("an UNTYPED creature-type subject (Gathering Stone's 'put it into your graveyard', a graveyard fill of any card) is left the wildcard it was; a typed one is refused", () => {
  const gs = tagsOf("Gathering Stone");
  const untyped = (t: CardTags): CardTags => ({ ...t, abilities: t.abilities.filter((a) => a.effect.subject?.type === undefined && a.trigger?.subject?.type !== "spell") });
  const fills = untyped(gs);
  expect(fills.abilities.length).toBeGreaterThan(0);
  expect(refuseUnresolvedChosenTypes(fills, "")).toBe(fills);
  expect(JSON.stringify(refuseUnresolvedChosenTypes(gs, "").abilities)).toContain('"mill"');
});

// OWNER RULING 2026-11-07 (#1568): the no-deck refusal is of the chosen-type DEMAND (which creatures a card reaches), not of a side effect that does not depend on the chosen type. A counter a card puts on itself,
// life, a draw, a copy of the spell still pairs with any creature that uses it. (The brief named "Doc Samson, Soul Diviner"; the corpus card that uses counters is Doc Samson, Super Psychiatrist.)
test("with no deck, a chosen-type card's side effect still pairs with a creature that uses it (counters on itself, life gain), and its chosen-type demand still does not", () => {
  expect(pairOf("Door of Destinies", "Doc Samson, Super Psychiatrist", /counter-added/)).not.toEqual([]);
  expect(pairOf("Rimefire Torque", "Doc Samson, Super Psychiatrist", /counter-added/)).not.toEqual([]);
  expect(pairOf("Dawn-Blessed Pennant", "Oloro, Ageless Ascetic", /gain-life/)).not.toEqual([]);
  expect(mimicStatic("Grizzly Bears")).toEqual([]);
  expect(pairReasons(dc("Door of Destinies"), dc("Grizzly Bears"), loadHierarchy())).toEqual([]);
});

// #1568 review: "Each creature with a gold counter on it is a Wall in addition to its other creature types and has defender" read its recipient up to "have/has", the GRANTED type included, so the new type-grant was a class of Walls and
// Aurification paired `static:type-grant` with every Wall. The recipient is what gets the type, never the type.
test("a type-grant's recipient leaves the granted type out: Aurification does not pair with Wall of Mist; Armed with Proof's Clues are not Equipment", () => {
  expect(pairReasons(dc("Aurification"), dc("Wall of Mist"), loadHierarchy()).filter((r) => r.tag === "static:type-grant")).toEqual([]);
  for (const n of ["Aurification", "Armed with Proof"]) {
    const g = tagsOf(n).abilities.find((a) => a.effect.kind === "type-grant")!;
    expect(JSON.stringify(g.effect.subject), n).not.toMatch(/"(?:wall|equipment)"/);
  }
});

// #1568 review: a COUNT of the chosen class is the demand too. Banner of Kinship's "for each creature you control of the chosen type" kept its `scalingSubject` without the choice (the split threw the tail away), and with no deck
// it paired `scales:creature` with every creature that ignores creature types.
test("with no deck, Banner of Kinship and Kindred Charge do not pair `scales` with a creature that ignores creature types, and Banner still pairs with a lord", () => {
  for (const c of ["Banner of Kinship", "Kindred Charge"]) {
    if (!F[c]) continue;
    expect(pairOf(c, "Grizzly Bears", /^scales/), c).toEqual([]);
  }
  expect(pairOf("Banner of Kinship", "Grizzly Bears", /^scales/)).toEqual([]);
  expect(pairOf("Banner of Kinship", "Elvish Archdruid", /^scales/)).not.toEqual([]);
});

// #1570 PART 1: A NEGATED OR OPPONENT-CHOSEN CREATURE TYPE. "Creatures that aren't of the chosen type" (Kindred Dominance, Crippling Fear, Raise the Palisade, Kindred Judgment) is the creatures that are NOT the deck's type;
// the deck resolution used to rewrite it to the deck's own type, which pointed the sweep at the deck's own creatures. An opponent's choice (Callous Oppressor) is not the deck's type at all.
const negatedOrOpp = (t: CardTags) => subjectsOfTags(t);

test("derive carries the negation and the chooser on the chosen subject", () => {
  for (const n of ["Kindred Dominance", "Raise the Palisade", "Kindred Judgment"]) {
    const s = negatedOrOpp(tagsOf(n));
    expect(s.length, n).toBeGreaterThan(0);
    expect(s.every((x) => x!.chosenNegated === true && x!.chosenBy === undefined), n).toBe(true);
  }
  expect(negatedOrOpp(tagsOf("Crippling Fear")).every((x) => x!.chosenNegated === true), "Crippling Fear").toBe(true);
  const co = negatedOrOpp(tagsOf("Callous Oppressor"));
  expect(co.length).toBeGreaterThan(0);
  expect(co.every((x) => x!.chosenBy === "opponent" && x!.chosenNegated === true)).toBe(true);
  // a plain choice carries neither
  for (const x of negatedOrOpp(tagsOf("Kindred Discovery"))) expect(x!.chosenNegated).toBeUndefined();
});

test("in a deck of Elves a negated chosen type is 'not the main type': the subject excludes Elf and names no subtype", () => {
  const counts = new Map([["elf", 9], ["goblin", 1]]);
  const kd = resolveChosenTypes(tagsOf("Kindred Dominance"), counts, loadHierarchy());
  const subs = kd.abilities.flatMap((a) => (a.emits ?? []).map((e) => e.subject));
  expect(subs.length).toBeGreaterThan(0);
  for (const s of subs) { expect(s.subtype).toBeUndefined(); expect(s.notSubtype).toEqual(["elf"]); expect(s.chosenType).toBeUndefined(); }
});

test("an opponent-chosen type is not the deck's: Callous Oppressor stays unresolved in a deck of Elves", () => {
  const counts = new Map([["elf", 9], ["goblin", 1]]);
  const co = resolveChosenTypes(tagsOf("Callous Oppressor"), counts, loadHierarchy());
  expect(JSON.stringify(co.abilities)).not.toContain('"elf"');
  expect(subjectsOfTags(co).length).toBeGreaterThan(0);
});

const deathEdges = async (decklist: string): Promise<string[]> => {
  const byName = new Map(Object.entries(F).map(([n, f]) => [normalizeName(n), { ...f.source, searchNames: [normalizeName(n)], tags: { produces: [], cares: [] } }]));
  const tagsById = new Map(Object.entries(F).map(([n, f]) => [f.source._id, tagsOf(n)]));
  const lookup: CardLookup = { async findByName(n: string) { return (byName.get(n) ?? null) as never; }, async allCombos() { return []; } };
  const sources = { lookup, tagsLookup: { findOne: async (id: string) => tagsById.get(id) ?? null }, tokenTags: () => null, tokenArt: async () => new Map<string, string>() } as never;
  const { report } = await analyzeDecklist(decklist, undefined, async () => sources);
  return report.edges.flatMap((e) => e.reasons).filter((r) => r.producer === "Kindred Dominance" && r.consumer === "Skemfar Avenger").map((r) => r.tag).sort();
};
const ELF_DEATH_DECK = ["Kindred Dominance", "Skemfar Avenger", "Llanowar Elves", "Elvish Mystic", "Elvish Archdruid", "Generous Patron", "Miara, Thorn of the Glade"].map((n) => `1 ${n}`).join("\n");

test("in an Elf deck Kindred Dominance does not count as killing your Elves: no death edge to an 'Elf you control dies' payoff", async () => {
  expect(await deathEdges(ELF_DEATH_DECK)).toEqual([]);
});

// #1570 PART 2: "IS / ARE THE CHOSEN TYPE" IS A TYPE-GRANT. Thirteen cards print it and twelve derived no type-grant (Thran Portal's had no kind of choice): a self grant (Metallic Mimic, Roaming Throne, Adaptive Automaton, Titan of Littjara, Multiversal
// Passage, Thran Portal), a class grant (Conspiracy, Rukarumel, Lifecraft Engine's Vehicles, Ashes of the Fallen's graveyard, Realmwright's lands) and a host's (Convincing Mirage, Phantasmal Terrain).
const grantsOf = (n: string) => tagsOf(n).abilities.filter((a) => a.effect.kind === "type-grant");

test("a SELF grant of the chosen type is a type-grant that names no class (Metallic Mimic, Roaming Throne, Adaptive Automaton, Titan of Littjara)", () => {
  for (const n of ["Metallic Mimic", "Roaming Throne", "Adaptive Automaton", "Titan of Littjara"]) {
    const g = grantsOf(n);
    expect(g.length, n).toBe(1);
    expect(g[0]!.grantsChosen, n).toBe("creature-type");
    expect(g[0]!.effect.subject === undefined || g[0]!.effect.subject.self === true, n).toBe(true);
  }
  // the card's other abilities are untouched
  expect(tagsOf("Metallic Mimic").abilities.map((a) => a.effect.kind)).toContain("enters-with-counters");
  expect(tagsOf("Roaming Throne").abilities.map((a) => a.effect.kind)).toContain("trigger-doubling");
});

test("a land's grant of the chosen BASIC LAND type is a land-type grant (Multiversal Passage, Thran Portal)", () => {
  for (const n of ["Multiversal Passage", "Thran Portal"]) {
    const g = grantsOf(n);
    expect(g.length, n).toBe(1);
    expect(g[0]!.grantsChosen, n).toBe("land-type");
    expect(g[0]!.effect.subject === undefined || g[0]!.effect.subject.self === true, n).toBe(true);
  }
});

test("a CLASS grant of the chosen type names its class: Conspiracy's creatures, Realmwright's lands", () => {
  const c = grantsOf("Conspiracy");
  expect(c.length).toBe(1);
  expect(c[0]!.grantsChosen).toBe("creature-type");
  expect(c[0]!.effect.subject).toMatchObject({ type: "creature", control: "you" });
  const r = grantsOf("Realmwright");
  expect(r.length).toBe(1);
  expect(r[0]!.grantsChosen).toBe("land-type");
  expect(r[0]!.effect.subject).toMatchObject({ type: "land", control: "you" });
  expect(tagsOf("Conspiracy").abilities.map((a) => a.effect.kind)).not.toContain("keyword-grant");
});

test("Lifecraft Engine, Rukarumel and Ashes of the Fallen grant the chosen creature type to a class; an Aura's host is no class (Convincing Mirage, Phantasmal Terrain)", () => {
  for (const n of ["Lifecraft Engine", "Rukarumel, Biologist", "Ashes of the Fallen"]) {
    const g = grantsOf(n);
    expect(g.length, n).toBeGreaterThan(0);
    expect(g.every((x) => x.grantsChosen === "creature-type"), n).toBe(true);
  }
  for (const n of ["Convincing Mirage", "Phantasmal Terrain"]) {
    const g = grantsOf(n);
    expect(g.length, n).toBe(1);
    expect(g[0]!.grantsChosen, n).toBe("land-type");
    expect(g[0]!.effect.subject, n).toBeUndefined();
  }
});

const grantPairs = (a: string, b: string) => pairReasons(dc(a), dc(b), loadHierarchy()).filter((r) => r.producer === a && r.tag === "static:type-grant");

test("a class grant pairs with the cards that USE the granted kind of type, and a self grant with none (#1568 class-grant rule)", () => {
  // creature type: Conspiracy gives every creature of yours a type; a lord of a type uses it, a plain creature and a rock do not
  expect(grantPairs("Conspiracy", "Elvish Archdruid")).not.toEqual([]);
  for (const plain of ["Grizzly Bears", "Serra Angel", "Sol Ring"]) expect(grantPairs("Conspiracy", plain), plain).toEqual([]);
  // land type: Realmwright gives every land of yours a basic land type; a card that counts Swamps uses it, a Forest and a creature type lord do not
  expect(grantPairs("Realmwright", "Cabal Coffers")).not.toEqual([]);
  for (const plain of ["Forest", "Elvish Archdruid", "Sol Ring"]) expect(grantPairs("Realmwright", plain), plain).toEqual([]);
  // a SELF grant claims no class
  for (const self of ["Metallic Mimic", "Roaming Throne", "Titan of Littjara", "Thran Portal", "Multiversal Passage"]) expect(grantPairs(self, "Elvish Archdruid"), self).toEqual([]);
});

test("a chosen type handed to a BOUNDED class claims no pair (Lifecraft Engine's Vehicles, Rukarumel's Slivers and nontoken creatures)", () => {
  for (const n of ["Lifecraft Engine", "Rukarumel, Biologist"]) for (const c of ["Elvish Archdruid", "Grizzly Bears", "Sol Ring", "Conspiracy"]) expect(grantPairs(n, c), `${n} x ${c}`).toEqual([]);
});

test("an opponent-chosen type is no type the card uses or cares about: Callous Oppressor is paired by neither a creature-type grant nor a chosen-type lord with no deck; Kindred Dominance is (#1570)", () => {
  expect(grantPairs("Conspiracy", "Callous Oppressor")).toEqual([]);
  expect(grantPairs("Conspiracy", "Kindred Dominance")).not.toEqual([]);
  expect(caresAboutCreatureType(tagsOf("Callous Oppressor"), F["Callous Oppressor"]!.source as never)).toBe(false);
  expect(caresAboutCreatureType(tagsOf("Kindred Dominance"), F["Kindred Dominance"]!.source as never)).toBe(true);
  expect(mimicStatic("Callous Oppressor")).toEqual([]);
});

// #1570 FIX ROUND: AN ANAPHORIC "THAT PERMANENT" / "A PERMANENT DEALT DAMAGE BY ~" IS THE EARLIER TARGET. Torch the Tower targets "a creature or planeswalker" and then exiles "a permanent dealt damage by Torch the Tower": the exile read as any permanent and paired with
// sorceries, artifacts and enchantments (37 of 176 pairs once the name-derived 'tower' subtype stopped hiding it).
const torchPairs = (c: string) => pairReasons(dc("Torch the Tower"), dc(c), loadHierarchy()).filter((r) => r.producer === "Torch the Tower" && /^(?:exiled|leaves|exile-processing)/.test(r.tag));

test("Torch the Tower's exile is of a creature or planeswalker: it pairs with a creature's exile trigger and with no enchantment or artifact", () => {
  expect(torchPairs("God-Eternal Bontu")).not.toEqual([]);
  for (const n of ["Baffling End", "Urza's Sylex", "Detention Sphere"]) expect(torchPairs(n), n).toEqual([]);
  const subjects = tagsOf("Torch the Tower").abilities.flatMap((a) => [a.effect.subject, ...(a.emits ?? []).map((e) => e.subject)]).filter((s) => s !== undefined);
  expect(subjects.some((s) => s!.type === "permanent")).toBe(false);
});

// #1570 REVIEW ROUND.
// 1. "EXILED WITH THIS CARD" WHERE THE ONLY EXILE IS OF A CREATURE BLOCKING OR BLOCKED BY THE CARD: only an opponent's creature can block or be blocked by yours, so what it returns is never a deck-mate (Gisa's and The Darkness Crystal's shape).
const entersOf = (p: string, c: string) => pairReasons(dc(p), dc(c), loadHierarchy()).filter((r) => r.producer === p && /^enters:/.test(r.tag));
test("Sisters of Stone Death returns only creatures that blocked or were blocked by it, so it fires no deck-mate's enters trigger (Gisa unchanged, Wall of Nets alike)", () => {
  for (const c of ["Mulldrifter", "Thragtusk"]) {
    expect(entersOf("Sisters of Stone Death", c), c).toEqual([]);
    expect(entersOf("Gisa, Glorious Resurrector", c), `Gisa ${c}`).toEqual([]);
  }
});

// 2. Ashes of the Fallen's grant has a recipient: the creature cards in your graveyard.
test("Ashes of the Fallen's type-grant is to the creature cards in your graveyard, not to itself", () => {
  const g = grantsOf("Ashes of the Fallen");
  expect(g.length).toBe(1);
  expect(g[0]!.effect.subject).toMatchObject({ type: "creature", zone: "graveyard", control: "you" });
  expect(g[0]!.effect.subject!.self).toBeUndefined();
});

// 3. Realmwright's land type is used on the battlefield: a card that discards an Island, reveals one from hand or searches for one is not a user.
test("Realmwright pairs with a card that counts Islands on the battlefield and not with one that discards an Island", () => {
  expect(grantPairs("Realmwright", "Cabal Coffers")).not.toEqual([]);
  expect(grantPairs("Realmwright", "Mary Read and Anne Bonny")).toEqual([]);
});
