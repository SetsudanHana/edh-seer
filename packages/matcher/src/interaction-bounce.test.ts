import { readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, test } from "vitest";
import { countBannedWords } from "@edh-seer/data/banned-words";
import fixtures from "./interaction-bounce.fixtures.json" with { type: "json" };
import { bounceRead, bounceWire, interactionKinds } from "./interaction-kind.js";
import { bounceSentence } from "./interaction-sentence.js";
import { BUILD_CATEGORIES, detectBuildCategories } from "./build.js";
import type { DeckCard } from "./types.js";

/** BOUNCE (#1888, owner 2026-11-30). Real cards, as the corpus derives them (DERIVE_VERSION in the fixture rows; the oracle text is quoted beside each test). */
type Name = keyof typeof fixtures;
const card = (name: Name) => fixtures[name] as unknown as DeckCard;
const bounce = (name: Name) => bounceRead(card(name)).bounce;
const said = (name: Name) => { const b = bounce(name); return b ? bounceSentence(name, bounceWire(b)) : null; };
const not = (name: Name, why: string) => {
  expect(bounce(name), `${name} is no bounce`).toBeNull();
  expect(bounceRead(card(name)).refused, name).toContain(why);
};

describe("bounce: one permanent, as printed", () => {
  test("Into the Roil (Return target nonland permanent to its owner's hand. If this spell was kicked, draw a card.) is the owner's example", () => {
    expect(bounce("Into the Roil")).toMatchObject({ kind: "bounce", who: "anyone", scale: "one", repeatable: false });
    expect(said("Into the Roil")).toBe("Into the Roil returns a nonland permanent to its owner's hand.");
  });
  test("Snap (Return target creature to its owner's hand. Untap up to two lands.) says only the return", () => {
    expect(said("Snap")).toBe("Snap returns a creature to its owner's hand.");
  });
  test("Cyclonic Rift (Return target nonland permanent you don't control ... Overload {6}{U}) is theirs, and says what an overloaded cast returns as the reminder prints it: each", () => {
    expect(bounce("Cyclonic Rift")).toMatchObject({ who: "theirs", scale: "one" });
    expect(said("Cyclonic Rift")).toBe("Cyclonic Rift returns a nonland permanent you don't control to its owner's hand; cast with overload (6U), it returns each nonland permanent you don't control.");
  });
  test("an article is chosen by the next word and 'target' is dropped after a count: Hoodwink (target artifact, enchantment, or land), Roiling Waters (up to two target creatures your opponents control)", () => {
    expect(said("Hoodwink")).toBe("Hoodwink returns an artifact, enchantment, or land to its owner's hand.");
    expect(said("Roiling Waters")).toBe("Roiling Waters returns up to two creatures your opponents control to their owners' hands.");
    expect(bounce("Roiling Waters")).toMatchObject({ who: "theirs", scale: "several" });
  });
  test("two named objects: Peel from Reality (a creature you control and a creature you don't control) is both, and keeps both as printed", () => {
    expect(bounce("Peel from Reality")).toMatchObject({ who: "both", scale: "several" });
    expect(said("Peel from Reality")).toBe("Peel from Reality returns a creature you control and a creature you don't control to their owners' hands.");
  });
  test("a printed 'target player controls' stays as printed: River's Rebuke", () => {
    expect(said("River's Rebuke")).toBe("River's Rebuke returns all nonland permanents target player controls to their owner's hand.");
  });
  test("a spell or permanent is both, as printed: Venser, Shaper Savant (return target spell or permanent), Sink into Stupor (a spell or nonland permanent an opponent controls)", () => {
    expect(said("Venser, Shaper Savant")).toBe("Venser, Shaper Savant returns a spell or permanent to its owner's hand, when Venser enters.");
    expect(said("Sink into Stupor // Soporific Springs")).toBe("Sink into Stupor // Soporific Springs returns a spell or nonland permanent an opponent controls to its owner's hand.");
  });
  test("a printed tax is carried: Erratic Portal (... unless its controller pays {1}.)", () => {
    expect(said("Erratic Portal")).toBe("Erratic Portal returns a creature to its owner's hand unless its controller pays 1, each time you activate it (cost: 1, tap).");
  });
});

describe("bounce: many", () => {
  test("Evacuation (Return all creatures to their owners' hands.) is a mass bounce of everyone's, worded without a 'target'", () => {
    expect(bounce("Evacuation")).toMatchObject({ who: "anyone", scale: "all" });
    expect(said("Evacuation")).toBe("Evacuation returns all creatures to their owners' hands.");
  });
  test("Aetherize (Return all attacking creatures to their owner's hand.) keeps its singular 'owner's hand'", () => {
    expect(said("Aetherize")).toBe("Aetherize returns all attacking creatures to their owner's hand.");
  });
  test("Upheaval, Wave Goodbye (each creature without a +1/+1 counter on it), Wash Out (the color of your choice) say what they print", () => {
    expect(said("Upheaval")).toBe("Upheaval returns all permanents to their owners' hands.");
    expect(said("Wave Goodbye")).toBe("Wave Goodbye returns each creature without a +1/+1 counter on it to its owner's hand.");
    expect(said("Wash Out")).toBe("Wash Out returns all permanents of the color of your choice to their owners' hands.");
  });
  test("never 'every': a mass bounce's words are the printed all/each", () => {
    for (const n of Object.keys(fixtures) as Name[]) expect(said(n) ?? "", n).not.toMatch(/\bevery\b/i);
  });
});

describe("bounce: how often", () => {
  test("Karakas ({T}: Return target legendary creature to its owner's hand.) is repeatable, and says what it costs", () => {
    expect(bounce("Karakas")).toMatchObject({ repeatable: true, often: "each" });
    expect(said("Karakas")).toBe("Karakas returns a legendary creature to its owner's hand, each time you activate it by tapping it.");
  });
  test("Jace, the Mind Sculptor (−1: Return target creature to its owner's hand.) says which loyalty ability", () => {
    expect(said("Jace, the Mind Sculptor")).toBe("Jace, the Mind Sculptor returns a creature to its owner's hand, each time you activate its −1 loyalty ability.");
  });
  test("Flooded Shoreline ({U}{U}, Return two Islands you control to their owner's hand: ...) quotes its cost in plain words", () => {
    expect(said("Flooded Shoreline")).toBe("Flooded Shoreline returns a creature to its owner's hand, each time you activate it (cost: UU, Return two Islands you control to their owner's hand).");
  });
  test("Aether Spellbomb ({U}, Sacrifice this artifact: ...) is a ONE-SHOT: it uses itself up", () => {
    expect(bounce("Aether Spellbomb")).toMatchObject({ repeatable: false, often: "once" });
    expect(said("Aether Spellbomb")).toBe("Aether Spellbomb returns a creature to its owner's hand, once, by sacrificing itself.");
  });
  test("Otawara, Soaring City (Channel — {3}{U}, Discard this card: Return target artifact, creature, enchantment, or planeswalker ...) is used once, from the hand", () => {
    expect(said("Otawara, Soaring City")).toBe("Otawara, Soaring City returns an artifact, creature, enchantment, or planeswalker to its owner's hand, once, by discarding itself.");
    expect(said("Colossal Skyturtle")).toBe("Colossal Skyturtle returns a creature to its owner's hand, once, by discarding itself.");
  });
  test("a trigger says so: Man-o'-War (When this creature enters, ...) once, Tidespout Tyrant (Whenever you cast a spell, ...) repeatable, Spellweaver Duo (you may) keeps its 'may'", () => {
    expect(said("Man-o'-War")).toBe("Man-o'-War returns a creature to its owner's hand, when it enters.");
    expect(bounce("Man-o'-War")).toMatchObject({ repeatable: false });
    expect(said("Tidespout Tyrant")).toBe("Tidespout Tyrant returns a permanent to its owner's hand, whenever you cast a spell.");
    expect(bounce("Tidespout Tyrant")).toMatchObject({ repeatable: true });
    expect(said("Spellweaver Duo")).toBe("Spellweaver Duo may return a tapped creature to its owner's hand, when it enters.");
  });
  test("a trigger with two parts is repeatable by its 'whenever': Brinelin (When Brinelin enters and whenever you cast a spell with mana value 6 or greater, you may ...)", () => {
    expect(bounce("Brinelin, the Moon Kraken")).toMatchObject({ repeatable: true });
    expect(said("Brinelin, the Moon Kraken")).toBe("Brinelin, the Moon Kraken may return a nonland permanent to its owner's hand, when Brinelin enters and whenever you cast a spell with mana value 6 or greater.");
  });
  test("Capsize (Buyback {3}) and Silent Departure (Flashback {4}{U}) can be cast again, and say the printed cost", () => {
    expect(bounce("Capsize")).toMatchObject({ repeatable: true, buyback: "3" });
    expect(said("Capsize")).toBe("Capsize returns a permanent to its owner's hand. It has buyback (3), so it can be cast again.");
    expect(said("Silent Departure")).toBe("Silent Departure returns a creature to its owner's hand. It has flashback (4U), so it can be cast a second time from the graveyard.");
  });
});

describe("bounce: one mode of several, said so", () => {
  test("Hullbreaker Horror (Whenever you cast a spell, choose up to one — • Return target spell you don't control ... • Return target nonland permanent ...) words the PERMANENT mode; the spell mode is stack interaction", () => {
    expect(said("Hullbreaker Horror")).toBe("Hullbreaker Horror returns a nonland permanent to its owner's hand, as one of the modes you can choose whenever you cast a spell.");
    expect(bounceRead(card("Hullbreaker Horror")).refused).toContain("spell");
  });
  test("a modal spell is one of its modes: Cryptic Command (Choose two — ...), Wail of the Forgotten", () => {
    expect(said("Cryptic Command")).toBe("Cryptic Command returns a permanent to its owner's hand, as one of its modes.");
    expect(said("Wail of the Forgotten")).toBe("Wail of the Forgotten returns a nonland permanent to its owner's hand, as one of its modes.");
  });
  test("a trigger's mode keeps the trigger: Aven Surveyor (When this creature enters, choose one — ...), Depth Defiler (When you cast this spell, choose one. ...)", () => {
    expect(said("Aven Surveyor")).toBe("Aven Surveyor returns a creature to its owner's hand, as one of the modes you can choose when it enters.");
    expect(said("Depth Defiler")).toBe("Depth Defiler returns a creature to its owner's hand, as one of the modes you can choose when you cast it.");
  });
  test("modes that are used up are not worded as a plain choice: Kobayashi Maru Scenario (choose one that hasn't been chosen)", () => not("Kobayashi Maru Scenario", "head"));
});

describe("not bounce", () => {
  test("a tuck into the library is not a bounce: Chaos Warp (shuffles it into their library) and Spin into Myth (on top of its owner's library) carry no bounce at all", () => {
    for (const n of ["Chaos Warp", "Spin into Myth"] as const) { expect(bounce(n), n).toBeNull(); expect(bounceRead(card(n)).refused, n).toEqual([]); }
  });
  test("a card that also kills is not a bounce, by the report's own removal rules: Silumgar's Command (Destroy target planeswalker; -3/-3), Witch Hunter (damage), Jeskai Revelation (deals 4 damage), Swirling Torrent (a tuck mode), Rona's Vortex", () => {
    for (const n of ["Silumgar's Command", "Witch Hunter", "Jeskai Revelation", "Swirling Torrent", "Rona's Vortex"] as const) not(n, "other-removal");
  });
  test("a flicker is no bounce: Ephemerate (Exile target creature you control, then return it ...)", () => expect(bounceRead(card("Ephemerate"))).toEqual({ bounce: null, refused: [] }));
  test("a self-bounce is not: Arcanis the Omnipotent ({2}{U}{U}: Return Arcanis to its owner's hand.)", () => not("Arcanis the Omnipotent", "self"));
  test("your own permanent is not: Selesnya Sanctuary (return a land you control), Lady Sun (returns itself and another)", () => {
    not("Selesnya Sanctuary", "own");
    not("Lady Sun", "self");
  });
  test("an object that names only yours is refused even when the engine's emit says otherwise: Into the Roil's row with the printed sentence 'Return target nonland permanent you control ...'", () => {
    const roil = card("Into the Roil") as unknown as { card: object };
    const own = { ...card("Into the Roil"), card: { ...roil.card, oracleText: "Kicker {1}{U} (You may pay an additional {1}{U} as you cast this spell.)\nReturn target nonland permanent you control to its owner's hand. If this spell was kicked, draw a card." } } as unknown as DeckCard;
    expect(bounceRead(own)).toEqual({ bounce: null, refused: ["own"] });
  });
  test("a spell on the stack is stack interaction: Remand (put it into its owner's hand instead of into that player's graveyard)", () => not("Remand", "spell"));
  test("a card in a graveyard is not: Regrowth reads no bounce; Soulquake (all creatures ... and all creature cards in graveyards) is refused", () => {
    expect(bounceRead(card("Regrowth"))).toEqual({ bounce: null, refused: [] });
    not("Soulquake", "graveyard");
  });
  test("a condition between the trigger and the return is carried as printed, bound to the trigger: Lumengrid Drake (When this creature enters, if you control three or more artifacts, return ...), Cunning Geysermage (if it was kicked)", () => {
    expect(said("Lumengrid Drake")).toBe("Lumengrid Drake returns a creature to its owner's hand, when it enters, if you control three or more artifacts.");
    expect(said("Cunning Geysermage")).toBe("Cunning Geysermage returns up to one other creature to its owner's hand, when it enters, if it was kicked.");
    expect(said("Sedraxis Alchemist")).toBe("Sedraxis Alchemist returns a nonland permanent to its owner's hand, when it enters, if you control a blue permanent.");
  });
  test("a condition the page cannot carry is refused, never dropped: Ogre Savant (if {U} was spent to cast it: a page draws no mana symbols), Surgespanner (you may pay {1}{U}. If you do, return ...), Sage-Eye Avengers (... if its power is less than ...)", () => {
    not("Ogre Savant", "conditional");
    not("Surgespanner", "conditional");
    not("Sage-Eye Avengers", "conditional");
  });
  test("a pronoun in a condition is allowed only when the trigger is the card's own entering: a condition whose 'it' has another antecedent is refused", () => {
    const duo = card("Cunning Geysermage") as unknown as { card: { oracleText: string } };
    const other = { ...card("Cunning Geysermage"), card: { ...duo.card, oracleText: duo.card.oracleText.replace("When this creature enters, if it was kicked", "Whenever you cast a spell, if it was kicked") } } as unknown as DeckCard;
    expect(bounceRead(other).refused).toContain("conditional");
  });
  test("a restriction on when the ability can be used is refused, never dropped: Heidar (Activate only if you control four or more snow permanents), Aven Augur (Activate only during your upkeep), Surgical Skullbomb (Activate only as a sorcery)", () => {
    for (const n of ["Heidar, Rimewind Master", "Aven Augur", "Surgical Skullbomb"] as const) not(n, "conditional");
  });
  test("'Activate only' in ANOTHER ability or in reminder text is not this one's: Jill (the transform ability), Brackish Blunder (the Map token's reminder text) still read", () => {
    expect(bounce("Jill, Shiva's Dominant // Shiva, Warden of Ice")).not.toBeNull();
    expect(bounce("Brackish Blunder")).not.toBeNull();
  });
  test("a sacrifice by every player is a sacrifice, though the report's rules do not count it as removal: Omen of Fire (Each player sacrifices a Plains or a white permanent ...)", () => not("Omen of Fire", "other-removal"));
  test("a second return in the clause is not worded around: Withdraw (Then return another target creature ... unless its controller pays {1})", () => not("Withdraw", "second-return"));
  test("'instead' takes the return back: Sweep Away (If that creature is attacking, you may put it on top of its owner's library instead.)", () => not("Sweep Away", "instead"));
  test("a player who returns their OWN permanent is not aimed at yours: Mana Breach (that player returns a land they control)", () => not("Mana Breach", "chooser"));
  test("a granted ability is not the card's: Retraction Helix (target creature gains \"{T}: Return target nonland permanent ...\")", () => not("Retraction Helix", "granted"));
  test("a phrase that points back is refused: Hammerhead Tyrant (... less than or equal to that spell's mana value), Trial // Error ('blocked by target creature')", () => {
    not("Hammerhead Tyrant", "points-back");
    not("Trial // Error", "wording");
  });
  test("a bracketed object (cleave) is refused: Lunar Rejection ([Wolf or Werewolf] creature)", () => not("Lunar Rejection", "wording"));
  test("an own-only object in brackets is still refused, not guessed: Alchemist's Retrieval", () => expect(bounce("Alchemist's Retrieval")).toBeNull());
  test("a card with no bounce reads nothing: Sol Ring, Fog (fog is its own kind), Control Magic (theft is its own kind)", () => {
    expect(bounceRead(card("Sol Ring"))).toEqual({ bounce: null, refused: [] });
    expect(interactionKinds(card("Fog")).map((k) => k.kind)).toEqual(["fog"]);
    expect(interactionKinds(card("Control Magic")).map((k) => k.kind)).toEqual(["theft"]);
    expect(interactionKinds(card("Into the Roil")).map((k) => k.kind)).toEqual(["bounce"]);
  });
  test("an ability whose clause cannot be found is refused, not read off the whole card", () => {
    const roil = card("Into the Roil");
    const broken = { ...roil, tags: { ...roil.tags!, abilities: roil.tags!.abilities.map((a) => ({ ...a, clause: 9999 })) } } as unknown as DeckCard;
    expect(bounceRead(broken)).toEqual({ bounce: null, refused: ["no-clause"] });
  });
  test("an activated ability with no cost to quote is refused, not worded as a spell", () => {
    const k = card("Karakas");
    const broken = { ...k, tags: { ...k.tags!, abilities: k.tags!.abilities.map((a) => ((a as { effect?: { kind?: string } }).effect?.kind === "bounce" ? { ...a, cost: undefined } : a)) } } as unknown as DeckCard;
    expect(bounceRead(broken)).toEqual({ bounce: null, refused: ["wording"] });
  });
});

describe("the words", () => {
  const all = Object.keys(fixtures) as Name[];
  test("no sentence carries a verdict word (the card pages' one list)", () => {
    for (const n of all) { const s = said(n); if (s) expect(countBannedWords(s.replace(n, " ")), s).toEqual({}); }
  });
  test("no engine word and no braces on a page: every sentence is the card's name plus plain English", () => {
    for (const n of all) { const s = said(n); if (s) { expect(s, n).not.toMatch(/emit|subject|scope|derived|carrier|[{}]/i); } }
  });
  test("every detected fixture says its name first and ends in one full stop", () => {
    for (const n of all) { const s = said(n); if (s) { expect(s.startsWith(`${n} `), n).toBe(true); expect(/\.$/.test(s), n).toBe(true); } }
  });
  test("every detected sentence says where the permanent goes, as printed", () => {
    for (const n of all) { const s = said(n); if (s) expect(s, n).toMatch(/ to (?:its|their) owner(?:'s|s') hands?\b/); }
  });
});

describe("a run of whitespace cannot stall the reader (CodeQL: every new pattern timed on 100k characters)", () => {
  test("Into the Roil with 100,000 spaces inside its sentence, in its trigger and in a quoted part reads in well under a second", () => {
    const roil = card("Into the Roil") as unknown as { card: { oracleText: string } };
    const pad = " ".repeat(100_000);
    // The Kicker paragraph stays in front so the bounce keeps its clause id (2): without it every variant returns "no-clause" before a pattern runs.
    const kicker = "Kicker {1}{U} (You may pay an additional {1}{U} as you cast this spell.)\n";
    for (const body of [`Return target nonland permanent${pad}to its owner's hand.`, `Return target nonland permanent to its owner's hand${pad}.`, `When this creature enters,${pad}return target creature to its owner's hand.`, `Return target creature to its owner's hand.${pad}If this spell was kicked, draw a card.`]) {
      const c = { ...card("Into the Roil"), card: { ...roil.card, oracleText: kicker + body } } as unknown as DeckCard;
      const t = Date.now();
      const r = bounceRead(c);
      expect(Date.now() - t, body.slice(0, 40)).toBeLessThan(1000);
      expect(r.refused, `${body.slice(0, 40)} reached the patterns`).not.toEqual(["no-clause"]);
    }
  });
});

describe("outside the deck report (owner 2026-11-30)", () => {
  test("bounce is not a build category", () => {
    expect([...BUILD_CATEGORIES].map(String).join(" ")).not.toMatch(/bounce|interaction-kind/i);
  });
  test("the card keeps its removal role: Into the Roil is still targetedRemoval, Evacuation still a boardWipe", () => {
    expect(detectBuildCategories([card("Into the Roil")]).get("targetedRemoval")?.has("Into the Roil")).toBe(true);
    expect(detectBuildCategories([card("Evacuation")]).get("boardWipe")?.has("Evacuation")).toBe(true);
  });
  test("nothing the report runs imports interaction-kind or interaction-sentence", () => {
    const here = dirname(fileURLToPath(import.meta.url));
    const importers = readdirSync(here).filter((f) => f.endsWith(".ts") && !f.endsWith(".test.ts") && !f.startsWith("zz-"))
      .filter((f) => /interaction-(kind|sentence)/.test(readFileSync(join(here, f), "utf8").split("\n").filter((l) => /^\s*(import|export)\b.*from\b/.test(l)).join("\n")));
    expect(importers.sort()).toEqual(["interaction-kind.ts", "interaction-order.ts", "partners-core.ts"]);
  });
});
