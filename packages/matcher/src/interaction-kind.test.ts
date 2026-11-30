import { readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, test } from "vitest";
import { countBannedWords } from "@edh-seer/data/banned-words";
import fixtures from "./interaction-kind.fixtures.json" with { type: "json" };
import { interactionKinds, theftRead, theftWire } from "./interaction-kind.js";
import { theftSentence } from "./interaction-sentence.js";
import { BUILD_CATEGORIES } from "./build.js";
import type { DeckCard } from "./types.js";

/** Real cards, as the corpus derives them (DERIVE_VERSION in the fixture rows; oracle text quoted beside each test). */
const card = (name: keyof typeof fixtures) => fixtures[name] as unknown as DeckCard;
const theft = (name: keyof typeof fixtures) => interactionKinds(card(name)).find((k) => k.kind === "theft");
const said = (name: keyof typeof fixtures) => { const t = theft(name); return t ? theftSentence(name, theftWire(t)) : null; };

describe("theft: a card that takes control of a permanent that is not yours (#1884)", () => {
  test("Control Magic (Enchant creature / You control enchanted creature.) is a lasting theft", () => {
    expect(theft("Control Magic")).toMatchObject({ kind: "theft", lasting: true, exchange: false, what: "a creature" });
    expect(said("Control Magic")).toBe("Control Magic takes control of a creature.");
  });
  test("Treachery (… untap up to five lands. You control enchanted creature.) is a lasting theft", () => {
    expect(theft("Treachery")).toMatchObject({ lasting: true, exchange: false });
  });
  test("Agent of Treachery (When this creature enters, gain control of target permanent.)", () => {
    expect(said("Agent of Treachery")).toBe("Agent of Treachery takes control of a permanent.");
  });
  test("Sower of Temptation (gain control of target creature for as long as this creature remains on the battlefield) lasts, 'for as long as' is no end", () => {
    expect(theft("Sower of Temptation")).toMatchObject({ lasting: true, exchange: false });
    expect(said("Sower of Temptation")).toBe("Sower of Temptation takes control of a creature.");
  });
  test("Act of Treason (Gain control of target creature until end of turn.) says how long", () => {
    expect(theft("Act of Treason")).toMatchObject({ lasting: false, until: "end of turn" });
    expect(said("Act of Treason")).toBe("Act of Treason takes control of a creature until end of turn.");
  });
  test("Threaten (Untap target creature and gain control of it until end of turn.) says how long", () => {
    expect(said("Threaten")).toBe("Threaten takes control of a creature until end of turn.");
  });
  test("Insurrection (Untap all creatures and gain control of them until end of turn.) takes every one", () => {
    expect(said("Insurrection")).toBe("Insurrection takes control of every creature until end of turn.");
  });
  test("the two wordings differ by exactly the duration: Control Magic against Act of Treason", () => {
    expect(said("Act of Treason")).toBe(said("Control Magic")!.replace("Control Magic", "Act of Treason").replace(/\.$/, " until end of turn."));
  });
  test("the target's own type wins over a subject that kept the 'Island' of 'target creature whose controller controls an Island' (Seasinger)", () => {
    expect(theft("Seasinger")).toMatchObject({ what: "a creature" });
  });
});

describe("theft: an exchange says what the opponent gets back", () => {
  test("Gilded Drake (exchange control of this creature and up to one target creature an opponent controls)", () => {
    expect(theft("Gilded Drake")).toMatchObject({ lasting: true, exchange: true, what: "a creature an opponent controls", back: "Gilded Drake" });
    expect(said("Gilded Drake")).toBe("Gilded Drake takes control of a creature an opponent controls, and the opponent gets Gilded Drake.");
  });
  test("Oko, Thief of Crowns (−5: Exchange control of target artifact or creature you control and target creature an opponent controls with power 3 or less.)", () => {
    expect(said("Oko, Thief of Crowns")).toBe("Oko, Thief of Crowns takes control of a creature an opponent controls, and the opponent gets an artifact or creature you control.");
  });
  test("Switcheroo (Exchange control of two target creatures.) names no side: the two trade places", () => {
    expect(theft("Switcheroo")).toMatchObject({ exchange: true, what: "two creatures" });
    expect(theft("Switcheroo")!.back).toBeUndefined();
    expect(said("Switcheroo")).toBe("Switcheroo trades control of two creatures.");
  });
  test("Juxtapose (You and target player exchange control of the creature you each control with the greatest mana value.) derives a gains-control, but its clause says exchange", () => {
    expect(theft("Juxtapose")).toMatchObject({ exchange: true, what: "two creatures" });
    expect(said("Juxtapose")).toBe("Juxtapose trades control of two creatures.");
  });
  test("Eyes Everywhere ({5}{U}: Exchange control of this enchantment and target nonland permanent.) is typed by its target, not by its own half", () => {
    expect(said("Eyes Everywhere")).toBe("Eyes Everywhere takes control of a nonland permanent, and the opponent gets Eyes Everywhere.");
  });
  test("Visions of Duplicity (Exchange control of two target creatures you don't control.)", () => {
    expect(said("Visions of Duplicity")).toBe("Visions of Duplicity trades control of two creatures an opponent controls.");
  });
  test("a trade of a permanent for a SPELL on the stack is the redirect, not theft: Perplexing Chimera (exchange control of this creature and that spell)", () => {
    expect(theft("Perplexing Chimera")).toBeUndefined();
    expect(theftRead(card("Perplexing Chimera")).refused).toContain("spell");
  });
  test("a life-total exchange is not a control exchange: Tree of Redemption ({T}: Exchange your life total with this creature's toughness.)", () => {
    expect(theft("Tree of Redemption")).toBeUndefined();
    expect(theftRead(card("Tree of Redemption")).refused).toEqual(["other-exchange"]);
  });
});

describe("not theft", () => {
  const not = (name: keyof typeof fixtures, why: string) => {
    expect(theft(name), name).toBeUndefined();
    expect(theftRead(card(name)).refused, name).toContain(why);
  };
  test("goad is not control: Disrupt Decorum (Goad all creatures you don't control.)", () => {
    expect(theft("Disrupt Decorum")).toBeUndefined();
    expect(theftRead(card("Disrupt Decorum")).refused).toEqual([]);
  });
  test("giving yours away is not theft: Donate (Target player gains control of target permanent you control.)", () => not("Donate", "donation"));
  test("Humble Defector (Target opponent gains control of this creature.) is a gift (its exchange emit is no exchange of control)", () => not("Humble Defector", "other-exchange"));
  test("a spell on the stack is redirect: Commandeer (Gain control of target noncreature spell.)", () => not("Commandeer", "spell"));
  test("a player is not a permanent: Mindslaver (You control target player during that player's next turn.)", () => not("Mindslaver", "player"));
  test("a player is not a permanent: Opposition Agent (You control your opponents while they're searching their libraries.)", () => not("Opposition Agent", "player"));
  test("regaining your own: Brand (Gain control of all permanents you own.), Coveted Falcon (gain control of target permanent you own but don't control)", () => {
    not("Brand", "own");
    expect(theftRead(card("Coveted Falcon")).refused).toContain("own");
  });
  test("the card itself changing hands takes nothing: Contested War Zone (that creature's controller gains control of this land)", () => not("Contested War Zone", "self"));
  test("a card put onto the battlefield under your control is not a steal of a permanent: Visions of Dread (Target opponent puts a creature card of their choice from their graveyard onto the battlefield under your control.)", () => not("Visions of Dread", "from-zone"));
  test("a card with no control change reads nothing: Sol Ring", () => {
    expect(interactionKinds(card("Sol Ring"))).toEqual([]);
    expect(theftRead(card("Sol Ring"))).toEqual({ theft: null, refused: [] });
  });
});

describe("the words", () => {
  const all = Object.keys(fixtures) as (keyof typeof fixtures)[];
  test("no sentence carries a verdict word (the card pages' one list)", () => {
    for (const n of all) { const s = said(n); if (s) expect(countBannedWords(s.replace(n, " ")), s).toEqual({}); }
  });
  test("no engine word on a page: every sentence is the card's name plus plain English", () => {
    for (const n of all) { const s = said(n); if (s) expect(s, n).not.toMatch(/gains-control|exchange verb|emit|subject|scope|derived/i); }
  });
});

describe("outside the deck report (owner 2026-11-30)", () => {
  test("theft is not a build category", () => {
    expect([...BUILD_CATEGORIES].map(String).join(" ")).not.toMatch(/theft|steal|interaction-kind/i);
  });
  test("nothing the report runs imports interaction-kind or interaction-sentence", () => {
    const here = dirname(fileURLToPath(import.meta.url));
    const importers = readdirSync(here).filter((f) => f.endsWith(".ts") && !f.endsWith(".test.ts"))
      .filter((f) => /interaction-(kind|sentence)/.test(readFileSync(join(here, f), "utf8").split("\n").filter((l) => /^\s*(import|export)\b.*from\b/.test(l)).join("\n")));
    // The detector imports the sentence's wire type; nothing else under src/ (orchestrate, build, quality, analyze, deck-rules, ...) may.
    expect(importers.sort()).toEqual(["interaction-kind.ts", "partners-core.ts"]);
  });
});
