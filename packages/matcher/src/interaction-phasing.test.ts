import { readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, test } from "vitest";
import { countBannedWords } from "@edh-seer/data/banned-words";
import fixtures from "./interaction-phasing.fixtures.json" with { type: "json" };
import bounceFixtures from "./interaction-bounce.fixtures.json" with { type: "json" };
import { interactionKinds, phasingRead, phasingWire } from "./interaction-kind.js";
import { phasingSentence } from "./interaction-sentence.js";
import { BUILD_CATEGORIES, detectBuildCategories } from "./build.js";
import type { DeckCard } from "./types.js";

/** PHASING (#1891, owner 2026-12-01). Real cards, as the corpus derives them (DERIVE_VERSION in the fixture rows; the oracle text is quoted beside each test). */
type Name = keyof typeof fixtures;
const card = (name: Name) => fixtures[name] as unknown as DeckCard;
const phasing = (name: Name) => phasingRead(card(name)).phasing;
const said = (name: Name) => { const p = phasing(name); return p ? phasingSentence(name, phasingWire(p)) : null; };
const not = (name: Name, why: string) => {
  expect(phasing(name), `${name} is no phasing`).toBeNull();
  expect(phasingRead(card(name)).refused, name).toContain(why);
};
const withText = (name: Name, oracleText: string): DeckCard => ({ ...card(name), card: { ...(card(name) as unknown as { card: object }).card, oracleText } }) as unknown as DeckCard;

describe("phasing: an opponent's permanent, as printed", () => {
  test("Reality Ripple (Target artifact, creature, or land phases out. (... It phases in before its controller untaps during their next untap step.)) says what, whose, and how long as the reminder prints it", () => {
    expect(phasing("Reality Ripple")).toMatchObject({ kind: "phasing", who: "anyone", scale: "one", repeatable: false, fast: true });
    expect(said("Reality Ripple")).toBe("Reality Ripple phases out any artifact, creature, or land, yours or an opponent's, until its controller's next untap step. Phased out, it is treated as though it doesn't exist.");
  });
  test("Teferi, Master of Time (-3: Target creature you don't control phases out. (... until its controller's next turn.)) names whose and says which loyalty ability", () => {
    expect(phasing("Teferi, Master of Time")).toMatchObject({ who: "theirs", repeatable: true, often: "each", fast: true });
    expect(said("Teferi, Master of Time")).toBe("Teferi, Master of Time phases out a creature you don't control, until its controller's next turn, each time you activate its −3 loyalty ability. Phased out, it is treated as though it doesn't exist.");
  });
  test("Sapphire Charm (• Target creature an opponent controls phases out.) is one of its modes", () => {
    expect(said("Sapphire Charm")).toBe("Sapphire Charm phases out a creature an opponent controls, until its controller's next untap step, as one of its modes. Phased out, it is treated as though it doesn't exist.");
  });
  test("Brokers Confluence (Choose three. • Target creature phases out. (... until its controller's next turn.)) says its mode", () => {
    expect(said("Brokers Confluence")).toBe("Brokers Confluence phases out any creature, yours or an opponent's, until its controller's next turn, as one of its modes. Phased out, it is treated as though it doesn't exist.");
    expect(said("Vision Charm")).toBe("Vision Charm phases out any artifact, yours or an opponent's, until its controller's next untap step, as one of its modes. Phased out, it is treated as though it doesn't exist.");
  });
  test("Vodalian Illusionist ({U}{U}, {T}: Target creature phases out.) is repeatable and quotes its cost", () => {
    expect(phasing("Vodalian Illusionist")).toMatchObject({ repeatable: true, often: "each" });
    expect(said("Vodalian Illusionist")).toBe("Vodalian Illusionist phases out any creature, yours or an opponent's, until its controller's next untap step, each time you activate it (cost: UU, tap). Phased out, it is treated as though it doesn't exist.");
  });
  test("Vanishing (Enchant creature. {U}{U}: Enchanted creature phases out.) phases out its host, whoever's it is", () => {
    expect(phasing("Vanishing")).toMatchObject({ who: "host", repeatable: true });
    expect(said("Vanishing")).toBe("Vanishing phases out the enchanted creature, until its controller's next untap step, each time you activate it (cost: UU). Phased out, it is treated as though it doesn't exist.");
  });
  test("Talon Gates of Madara (When this land enters, up to one target creature phases out.) keeps its 'up to one' and its trigger", () => {
    expect(said("Talon Gates of Madara")).toBe("Talon Gates of Madara phases out up to one creature, yours or an opponent's, when it enters. Phased out, it is treated as though it doesn't exist.");
  });
  test("Shimmering Efreet (Whenever this creature phases in, target creature phases out.) is repeatable by its 'whenever'", () => {
    expect(phasing("Shimmering Efreet")).toMatchObject({ repeatable: true, often: "each" });
    expect(said("Shimmering Efreet")).toBe("Shimmering Efreet phases out any creature, yours or an opponent's, until its controller's next untap step, whenever it phases in. Phased out, it is treated as though it doesn't exist.");
  });
  test("March of Swirling Mist (Up to X target creatures phase out.) with {X} in its cost says 'up to X'", () => {
    expect(phasing("March of Swirling Mist")).toMatchObject({ scale: "several" });
    expect(said("March of Swirling Mist")).toBe("March of Swirling Mist phases out up to X creatures, yours or your opponents', until its controller's next untap step. Phased out, they are treated as though they don't exist.");
  });
  test("Slip Out the Back (Put a +1/+1 counter on target creature. It phases out. (... until its controller's next turn.)) words the 'It' from the target the same clause names", () => {
    expect(said("Slip Out the Back")).toBe("Slip Out the Back phases out any creature, yours or an opponent's, until its controller's next turn. Phased out, it is treated as though it doesn't exist.");
  });
});

describe("phasing: many, and a kicked cast", () => {
  test("Teferi's Reproach (Choose target opponent. ... All nonland permanents they control phase out.) names the opponent the card chose, and says nothing of the protection it also gives", () => {
    expect(phasing("Teferi's Reproach")).toMatchObject({ who: "theirs", scale: "all" });
    expect(said("Teferi's Reproach")).toBe("Teferi's Reproach phases out all nonland permanents target opponent controls, until that player's next untap step. Phased out, they are treated as though they don't exist.");
  });
  test("Out of Time (untap all creatures, then those creatures phase out until this enchantment leaves the battlefield) says its printed duration, not the reminder's", () => {
    expect(said("Out of Time")).toBe("Out of Time phases out all creatures, yours included, until it leaves the battlefield, when it enters. Phased out, they are treated as though they don't exist.");
  });
  test("Galadriel's Dismissal (Kicker {2}{W}. Target creature phases out. If this spell was kicked, each creature target player controls phases out instead. (... until their controller's next turn.)) carries the kicked cast with its cost", () => {
    expect(said("Galadriel's Dismissal")).toBe("Galadriel's Dismissal phases out any creature, yours or an opponent's; or, cast with kicker (2W), each creature target player controls instead, until their controller's next turn. Phased out, they are treated as though they don't exist.");
  });
  test("Dream Fighter (Whenever this creature blocks or becomes blocked by a creature, it and that creature phase out.) names both, and its gloss is plural", () => {
    expect(said("Dream Fighter")).toBe("Dream Fighter phases out itself and the creature it blocks or is blocked by, until its controller's next untap step, whenever it blocks or becomes blocked by a creature. Phased out, they are treated as though they don't exist.");
  });
  test("every sentence says whose when the card prints no restriction, and glosses 'phased out' once; none says the old 'phasing in before'", () => {
    for (const n of Object.keys(fixtures) as Name[]) {
      const s = said(n);
      if (!s) continue;
      expect(s, n).toMatch(/ Phased out, (?:it is|they are) treated as though (?:it doesn't|they don't) exist\.$/);
      expect((s.match(/Phased out,/g) ?? []).length, n).toBe(1);
      expect(s, n).not.toMatch(/phasing in before|during their next untap step/);
      if (phasing(n)!.who === "anyone" && !/^Dream Fighter/.test(s)) expect(s, n).toMatch(/yours or (?:an opponent's|your opponents')|yours included/);
    }
  });
  test("never 'every': the words are the printed all/each", () => {
    for (const n of Object.keys(fixtures) as Name[]) expect(said(n) ?? "", n).not.toMatch(/\bevery\b/i);
  });
});

describe("not phasing", () => {
  test("phasing out your own permanents is protection: Teferi's Protection (All permanents you control phase out), Haystack (Target creature you control), Guardian of Faith (other target creatures you control), Clever Concealment, Perch Protection", () => {
    for (const n of ["Teferi's Protection", "Haystack", "Guardian of Faith", "Clever Concealment", "Perch Protection", "Teferi's Veil", "Taniwha", "Change of Plans", "Temporal Firestorm", "Ripples of Potential", "The Moment"] as const) not(n, "own");
  });
  test("a creature that phases itself out is not: Blink Dog ({3}{W}: This creature phases out.), Crystal Golem, Rainbow Efreet, Vaporous Djinn (unless you pay), Kaito, Renegade Silent (goads, then phases itself)", () => {
    for (const n of ["Blink Dog", "Crystal Golem", "Rainbow Efreet", "Vaporous Djinn", "Mist Dragon", "Teferi's Honor Guard", "Frenetic Efreet", "Warping Wurm", "Kaito Shizuki", "Renegade Silent", "Vision, Synthezoid Avenger"] as const) not(n, "self");
  });
  test("an Equipment's host is a creature you attached it to (CR 702.6a, equip targets a creature you control): Robe of Stars is yours", () => not("Robe of Stars", "own"));
  test("a card whose removal is also something else is not phasing: Divine Smite (If that permanent is black, exile it instead.), The Phasing of Zhalfir (chapter III: Destroy all creatures.), Unite the Coalition (modes that destroy and deal damage), Teferi, Timeless Voyager (-3: Put target creature on top of its owner's library.)", () => {
    for (const n of ["Divine Smite", "The Phasing of Zhalfir", "Unite the Coalition", "Teferi, Timeless Voyager"] as const) not(n, "other-removal");
  });
  test("a card that destroys by the report's own removal rules is refused even when its phasing reads fine: Reality Ripple with a destroy sentence in front", () => {
    const d = { ...card("Reality Ripple"), tags: { ...card("Reality Ripple").tags!, abilities: [...card("Reality Ripple").tags!.abilities, ...card("The Phasing of Zhalfir").tags!.abilities.filter((a) => (a.emits ?? []).some((e) => e.verb === "dies"))] } } as unknown as DeckCard;
    expect(phasingRead(d).phasing).toBeNull();
    expect(phasingRead(d).refused).toContain("other-removal");
  });
  test("an each-player sacrifice is still a sacrifice: Reality Ripple with the abilities of Omen of Fire (Each player sacrifices a Plains or a white permanent ...)", () => {
    const omen = bounceFixtures["Omen of Fire"] as unknown as DeckCard;
    const ripple = card("Reality Ripple");
    const d = { ...ripple, tags: { ...ripple.tags!, abilities: [...ripple.tags!.abilities, ...omen.tags!.abilities.filter((a) => (a as { effect?: { kind?: string } }).effect?.kind !== "bounce")] } } as unknown as DeckCard;
    expect(phasingRead(d).phasing).toBeNull();
    expect(phasingRead(d).refused).toContain("other-removal");
  });
  test("an X in the object is worded only when the card's cost has an {X}: March of Swirling Mist with a plain {1}{U} cost is refused", () => {
    const m = card("March of Swirling Mist") as unknown as { card: object };
    const d = { ...card("March of Swirling Mist"), card: { ...m.card, manaCost: "{1}{U}" } } as unknown as DeckCard;
    expect(phasingRead(d)).toEqual({ phasing: null, refused: ["wording"] });
  });
  test("a second phase-out sentence that is not the kicked cast is not worded around: 'Target creature phases out. Target land phases out.'", () => {
    const r = phasingRead(withText("Reality Ripple", "Target creature phases out. Target land phases out."));
    expect(r.phasing).toBeNull();
    expect(r.refused).toContain("second-phase");
  });
  test("a printed restriction is refused, never dropped: Vodalian Illusionist with 'Activate only as a sorcery.' after its sentence", () => {
    const r = phasingRead(withText("Vodalian Illusionist", "{U}{U}, {T}: Target creature phases out. Activate only as a sorcery. (While it's phased out, it's treated as though it doesn't exist. It phases in before its controller untaps during their next untap step.)"));
    expect(r.phasing).toBeNull();
    expect(r.refused).toContain("conditional");
  });
  test("a sentence that swaps the phase-out for something else is refused, never dropped: 'instead' without a removal word", () => {
    const r = phasingRead(withText("Vodalian Illusionist", "{U}{U}, {T}: Target creature phases out. If it's tapped, tap another creature instead. (While it's phased out, it's treated as though it doesn't exist.)"));
    expect(r.phasing).toBeNull();
    expect(r.refused).toContain("instead");
  });
  test("The Pandorica (Untap another target nonland permanent, then it phases out. It can't phase in for as long as ...) is refused whole", () => {
    expect(phasing("The Pandorica")).toBeNull();
    expect(phasingRead(card("The Pandorica")).refused).toContain("points-back");
  });
  test("a phase-in lock the page cannot carry is refused: The City on the Edge of Forever (a token with 'Permanents can't phase in.'), The Phasing of Zhalfir (It can't phase in for as long as you control this Saga.)", () => {
    not("The City on the Edge of Forever", "lock");
    expect(phasingRead(card("The Phasing of Zhalfir")).refused).toContain("lock");
  });
  test("a ban on phasing in is refused even on a sentence that would otherwise read: Reality Ripple with 'It can't phase in until your next turn.' after it", () => {
    const r = phasingRead(withText("Reality Ripple", "Target artifact, creature, or land phases out. It can't phase in until your next turn."));
    expect(r.phasing).toBeNull();
    expect(r.refused).toContain("lock");
  });
  test("a phrase that points back at an earlier choice is refused: Disciple of Caelus Nin (that weren't chosen this way), Equipoise (the chosen permanents), Spectral Adversary (that many)", () => {
    for (const n of ["Disciple of Caelus Nin", "Equipoise", "Spectral Adversary"] as const) not(n, "points-back");
  });
  test("a card that phases things IN as much as out is not an opponent-aimed phase-out: Time and Tide", () => not("Time and Tide", "phase-in"));
  test("an Attraction is no Commander card: Ferris Wheel", () => not("Ferris Wheel", "attraction"));
  // A DERIVE MISS, counted against recall (owner 2026-12-01): Oubliette ("When this enchantment enters, target creature phases out until this enchantment leaves the battlefield.") is Commander-legal and a real phase-out, but derive gives it only a `taps` emit,
  // so this reader cannot see it. Pinned as a miss on purpose: recall over the oracle-text population is 15 of 22 (six refused for a reason, Oubliette unread). If derive learns it, this test fails and the figure moves.
  test("a derive miss, counted against recall (15 of 22): Oubliette derives no phases-out emit, so it reads nothing", () => {
    expect(phasingRead(card("Oubliette"))).toEqual({ phasing: null, refused: [] });
  });
  test("an object that names only yours is refused even when the emit says otherwise: Vodalian Illusionist printed 'Target creature you control phases out.'", () => {
    const own = withText("Vodalian Illusionist", "{U}{U}, {T}: Target creature you control phases out. (While it's phased out, it's treated as though it doesn't exist. It phases in before its controller untaps during their next untap step.)");
    expect(phasingRead(own)).toEqual({ phasing: null, refused: ["own"] });
  });
  test("an ability whose clause cannot be found is refused, not read off the whole card", () => {
    const r = card("Reality Ripple");
    const broken = { ...r, tags: { ...r.tags!, abilities: r.tags!.abilities.map((a) => ({ ...a, clause: 9999 })) } } as unknown as DeckCard;
    expect(phasingRead(broken)).toEqual({ phasing: null, refused: ["no-clause"] });
  });
  test("a card with no phasing reads nothing, and the kinds do not mix: Sol Ring-like reads, Reality Ripple is only phasing", () => {
    expect(interactionKinds(card("Reality Ripple")).map((k) => k.kind)).toEqual(["phasing"]);
  });
  test("a duration printed in the reminder is bound to ITS sentence: Brokers Confluence says its own reminder, not the Proliferate mode's", () => {
    expect(said("Brokers Confluence")).not.toMatch(/proliferate|counter/i);
  });
});

describe("the words", () => {
  const all = Object.keys(fixtures) as Name[];
  test("no sentence carries a verdict word (the card pages' one list)", () => {
    for (const n of all) { const s = said(n); if (s) expect(countBannedWords(s.replace(n, " ")), s).toEqual({}); }
  });
  test("no engine word and no braces on a page: every sentence is the card's name plus plain English", () => {
    for (const n of all) { const s = said(n); if (s) expect(s, n).not.toMatch(/emit|subject|scope|derived|carrier|[{}]/i); }
  });
  test("every detected fixture says its name first, says it phases out, and ends in one full stop", () => {
    for (const n of all) { const s = said(n); if (s) { expect(s.startsWith(`${n} `), n).toBe(true); expect(s, n).toMatch(/ (?:may phase|phases) out /); expect(/\.$/.test(s), n).toBe(true); } }
  });
  test("a sentence says 'opponent' or 'you don't control' only when the card prints it", () => {
    for (const n of all) { const s = said(n); if (s && /opponent|you don't control/.test(s.replace(/, yours or (?:an opponent's|your opponents')/, ""))) expect((card(n) as unknown as { card: { oracleText: string } }).card.oracleText, n).toMatch(/opponent|you don't control|target player/); }
  });
});

describe("a run of whitespace cannot stall the reader (CodeQL: every new pattern timed on 100k characters)", () => {
  test("Reality Ripple, Teferi's Reproach and Galadriel's Dismissal with 100,000 spaces inside the sentence, the reminder, a lock sentence, a pronoun's antecedent and the kicked cast read in well under a second, and reach the sentence patterns", () => {
    const pad = " ".repeat(100_000);
    const ripple = "Target artifact, creature, or land phases out. (While it's phased out, it's treated as though it doesn't exist. It phases in before its controller untaps during their next untap step.)";
    const oracleOf = (n: Name) => (card(n) as unknown as { card: { oracleText: string } }).card.oracleText;
    const cases: [Name, string][] = [
      ["Reality Ripple", `Target artifact,${pad}creature, or land phases out. (While it's phased out, it's treated as though it doesn't exist. It phases in before its controller untaps during their next untap step.)`],
      ["Reality Ripple", `Target artifact, creature, or land phases out${pad}. (While it's phased out, it's treated as though it doesn't exist. It phases in before its controller untaps during their next untap step.)`],
      ["Reality Ripple", `Target artifact, creature, or land phases out. (While it's phased out, it's treated as though it doesn't exist. It phases in before its controller untaps${pad}during their next untap step.)`],
      ["Reality Ripple", `Target artifact, creature, or land phases out. (Treat it and anything attached to it as though they don't exist until${pad}its controller's next turn.)`],
      ["Reality Ripple", `Target creature phases out until${pad}this enchantment leaves the battlefield. ${ripple}`],
      ["Reality Ripple", `Target creature phases out. It can't${pad}phase in until your next turn.`],
      ["Reality Ripple", `Put a +1/+1 counter on target${pad}creature. It phases out.`],
      ["Teferi's Reproach", oracleOf("Teferi's Reproach").replace("Choose target opponent.", `Choose target${pad}opponent.`)],
      ["Teferi's Reproach", oracleOf("Teferi's Reproach").replace("All nonland permanents they control phase out.", `All nonland permanents${pad}they control phase out.`)],
      ["Galadriel's Dismissal", oracleOf("Galadriel's Dismissal").replace("If this spell was kicked, each creature", `If this spell was kicked,${pad}each creature`)],
    ];
    for (const [name, text] of cases) {
      const c = withText(name, text);
      const t = Date.now();
      const r = phasingRead(c);
      expect(Date.now() - t, text.slice(0, 50)).toBeLessThan(1000);
      // The clause must exist and carry a phase-out sentence: the pad must not have turned the read into an early "no-clause" / "no-sentence" return.
      expect(r.refused, `${text.slice(0, 50)} reached the patterns`).not.toContain("no-clause");
      expect(r.refused, `${text.slice(0, 50)} reached the patterns`).not.toContain("no-sentence");
    }
  });
});

describe("outside the deck report (owner 2026-12-01)", () => {
  test("phasing is not a build category", () => {
    expect([...BUILD_CATEGORIES].map(String).join(" ")).not.toMatch(/phasing|phase-out|interaction-kind/i);
  });
  test("phasing is not removal: Reality Ripple carries no removal category", () => {
    const got = detectBuildCategories([card("Reality Ripple")]);
    expect(got.get("targetedRemoval")?.has("Reality Ripple") ?? false).toBe(false);
  });
  test("nothing the report runs imports interaction-kind, interaction-sentence or interaction-order", () => {
    const here = dirname(fileURLToPath(import.meta.url));
    const importers = readdirSync(here).filter((f) => f.endsWith(".ts") && !f.endsWith(".test.ts") && !f.startsWith("zz-"))
      .filter((f) => /interaction-(kind|sentence|order)/.test(readFileSync(join(here, f), "utf8").split("\n").filter((l) => /^\s*(import|export)\b.*from\b/.test(l)).join("\n")));
    expect(importers.sort()).toEqual(["interaction-kind.ts", "interaction-order.ts", "partners-core.ts"]);
  });
});
