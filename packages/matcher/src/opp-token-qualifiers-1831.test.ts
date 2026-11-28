import { expect, test } from "vitest";
import { deriveCardTags, deriveInputOf } from "@edh-seer/tagger";
import type { CardTags, ClauseRecord } from "@edh-seer/tagger";
import { loadHierarchy, pairReasons } from "./index.js";
import { opponentHeld } from "./perspective.js";
import type { DeckCard } from "./types.js";
import fixtures from "./fixtures/opp-token-qualifiers-1831.json" with { type: "json" };

/** #1831: a token made for an opponent (Rapid Hybridization's Frog Lizard, Skyclave Apparition's Illusion: the opponent's, #1824) paired with two cards whose condition it can never meet. Jon Irenicus, Shattered One: "Whenever a creature YOU OWN BUT DON'T CONTROL attacks" (derive keeps `owner: you`;
 *  the subject match ignored it, and a token is owned by whoever made it: the opponent). Draugr Necromancer: its exile-processing static is about SPELLS in exile an opponent owns ("cards in exile your opponents own with ice counters"; "a NONTOKEN creature an opponent controls would die"), and a token is no card and no spell
 *  (CR 111.6: a token isn't a card, so it is never cast), yet the opponent-held token node satisfied the static's "spell" subject. Stored documents and clauses of the production corpus, 2026-11-29. */
type Fx = { source: Record<string, unknown> & { _id: string }; canonical: ClauseRecord[] };
const F = fixtures as unknown as Record<string, Fx>;
const tokens = (F as unknown as Record<string, Record<string, { ref: { typeLine: string }; tags: CardTags }>>)["__tokens"]!;
const dc = (name: string): DeckCard => ({ card: F[name]!.source as unknown as DeckCard["card"], tags: deriveCardTags(deriveInputOf(F[name]!.source as never, name, name, F[name]!.canonical, undefined, undefined)) as CardTags });
const oppToken = (k: string): DeckCard => ({ card: { name: `Token ${k}`, typeLine: tokens[k]!.ref.typeLine, oracleText: "", keywords: [], colors: [], manaValue: 0 }, tags: opponentHeld(tokens[k]!.tags), isToken: true });
const tagsOf = (p: DeckCard, c: DeckCard) => pairReasons(p, c, loadHierarchy(), {}).filter((r) => r.producer === p.card.name && r.consumer === c.card.name).map((r) => r.tag);

test("the cards print the qualifiers", () => {
  expect(String(F["Jon Irenicus, Shattered One"]!.source.oracleText)).toContain("Whenever a creature you own but don't control attacks, you draw a card.");
  expect(String(F["Draugr Necromancer"]!.source.oracleText)).toContain("If a nontoken creature an opponent controls would die, exile that card with an ice counter on it instead.");
});

test.each(["Rapid Hybridization", "Skyclave Apparition"])("the opponent's token from %s is no creature Jon Irenicus owns (the `owner: you` of its attack trigger)", (k) => {
  expect(tagsOf(oppToken(k), dc("Jon Irenicus, Shattered One")).filter((t) => t.startsWith("attacks:"))).toEqual([]);
});

test.each(["Rapid Hybridization", "Skyclave Apparition"])("Draugr Necromancer's static (spells in exile an opponent owns) is no processing of the opponent's token from %s: a token is no card and no spell", (k) => {
  expect(tagsOf(dc("Draugr Necromancer"), oppToken(k)).filter((t) => t.startsWith("static:exile-processing"))).toEqual([]);
});

test("what pairs stays: Skyclave Apparition's real exile of an opponent's nontoken permanent feeds Draugr Necromancer; Jon Irenicus's goaded creature feeds Winota's attack trigger and Phial of Galadriel's draw feeds Jon", () => {
  expect(tagsOf(dc("Skyclave Apparition"), dc("Draugr Necromancer")).some((t) => t.startsWith("exile-processing:"))).toBe(true);
  expect(tagsOf(dc("Jon Irenicus, Shattered One"), dc("Winota, Joiner of Forces")).some((t) => t.startsWith("attacks:"))).toBe(true);
  expect(tagsOf(dc("Phial of Galadriel"), dc("Jon Irenicus, Shattered One")).length).toBeGreaterThan(0);
});

// REVIEW: the OTHER side of the owner rule. A consumer that wants `owner: opp` ("a creature you control but don't own": Edea, Thieving Amalgam; "a creature an opponent owns": Nihiloor) is not met by a plain token YOU made (you own it); a consumer of `owner: opp` that does not say who controls
// it ("a permanent owned by another player": Kothophed, Soul Hoarder) IS met by an opponent-held token, whose owner and controller are the opponent.
const plainToken = (k: string): DeckCard => ({ card: { name: `Token ${k}`, typeLine: tokens[k]!.ref.typeLine, oracleText: "", keywords: [], colors: [], manaValue: 0 }, tags: tokens[k]!.tags, isToken: true });
test.each([["Nihiloor", "Rapid Hybridization", "attacks:", /a creature an opponent owns/], ["Edea, Possessed Sorceress", "Eldrazi Scion", "dies:", /you control but don't own/], ["Thieving Amalgam", "Eldrazi Scion", "dies:", /you control but don't own/]])(
  "a plain token you made is a creature you own: no pair with %s", (c, k, tag, text) => {
    expect(String(F[c]!.source.oracleText)).toMatch(text);
    expect(tagsOf(plainToken(k), dc(c)).filter((t) => t.startsWith(tag)), c).toEqual([]);
  });
test("an opponent-held token still pairs with Kothophed, Soul Hoarder ('a permanent owned by another player is put into a graveyard'): the opponent owns it", () => {
  expect(String(F["Kothophed, Soul Hoarder"]!.source.oracleText)).toContain("Whenever a permanent owned by another player is put into a graveyard from the battlefield");
  expect(tagsOf(oppToken("Treasure"), dc("Kothophed, Soul Hoarder")).some((t) => t.startsWith("dies:"))).toBe(true);
});
