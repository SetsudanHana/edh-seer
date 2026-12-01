import { readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, test } from "vitest";
import { countBannedWords } from "@edh-seer/data/banned-words";
import fixtures from "./interaction-fog.fixtures.json" with { type: "json" };
import { fogRead, fogWire, interactionKinds } from "./interaction-kind.js";
import { fogSentence } from "./interaction-sentence.js";
import { BUILD_CATEGORIES } from "./build.js";
import type { DeckCard } from "./types.js";

/** FOG (#1886, owner 2026-11-30). Real cards, as the corpus derives them (DERIVE_VERSION in the fixture rows; the oracle text is quoted beside each test). */
type Name = keyof typeof fixtures;
const card = (name: Name) => fixtures[name] as unknown as DeckCard;
const fog = (name: Name) => fogRead(card(name)).fog;
const said = (name: Name) => { const f = fog(name); return f ? fogSentence(name, fogWire(f)) : null; };
const not = (name: Name, why: string) => {
  expect(fog(name), `${name} is no fog`).toBeNull();
  expect(fogRead(card(name)).refused, name).toContain(why);
};

const SYM = ", for every player and creature, opponents included";

describe("fog: symmetric", () => {
  test("Fog (Prevent all combat damage that would be dealt this turn.) protects everyone, this turn only", () => {
    expect(fog("Fog")).toMatchObject({ kind: "fog", who: "all", scale: "combat", sym: true, lasting: false, repeatable: false });
    expect(said("Fog")).toBe("Fog prevents all combat damage that would be dealt this turn, for every player and creature, opponents included.");
  });
  test("Holy Day (same text) reads the same as Fog", () => {
    expect(said("Holy Day")).toBe(said("Fog")!.replace("Fog", "Holy Day"));
  });
  test("Moment's Peace (Prevent all combat damage that would be dealt this turn. / Flashback {2}{G}) is symmetric, and says it can be cast a second time", () => {
    expect(fog("Moment's Peace")).toMatchObject({ who: "all", sym: true, flashback: "2G", repeatable: true });
    expect(said("Moment's Peace")).toBe("Moment's Peace prevents all combat damage that would be dealt this turn"+SYM+". It has flashback (2G), so it can be cast a second time from the graveyard.");
  });
  test("symmetric wording says opponents are protected too: Fog", () => {
    expect(said("Fog")).toBe("Fog prevents all combat damage that would be dealt this turn, for every player and creature, opponents included.");
  });
});

describe("fog: one-sided", () => {
  test("Inkshield (Prevent all combat damage that would be dealt to you this turn. For each 1 damage prevented this way, create …) is one-sided: you", () => {
    expect(fog("Inkshield")).toMatchObject({ who: "you", scale: "combat" });
    expect(fog("Inkshield")!.sym).toBeUndefined();
    expect(said("Inkshield")).toBe("Inkshield prevents all combat damage that would be dealt to you this turn.");
  });
  test("Safe Passage (Prevent all damage that would be dealt to you and creatures you control this turn.) names who is protected", () => {
    expect(fog("Safe Passage")).toMatchObject({ who: "you+", scale: "damage" });
    expect(said("Safe Passage")).toBe("Safe Passage prevents all damage that would be dealt to you and creatures you control this turn.");
  });
  test("Heavy Fog (Prevent all damage that would be dealt to you this turn by attacking creatures.) is one-sided", () => {
    expect(said("Heavy Fog")).toBe("Heavy Fog prevents all damage that would be dealt to you by attacking creatures this turn.");
  });
  test("Harmless Assault (… dealt this turn by attacking creatures.) names no recipient: it protects whoever the attackers hit", () => {
    expect(fog("Harmless Assault")).toMatchObject({ who: "all", sym: true });
  });
});

describe("fog: how often", () => {
  test("Maze of Ith ({T}: Untap target attacking creature. Prevent all combat damage that would be dealt to and dealt by that creature this turn.) is repeatable, one creature's damage, and says what it costs", () => {
    expect(fog("Maze of Ith")).toMatchObject({ who: "creature", scale: "creature", repeatable: true, often: "each", lasting: false });
    expect(said("Maze of Ith")).toBe("Maze of Ith prevents all combat damage that would be dealt to and by target attacking creature this turn, each time you activate it by tapping it.");
  });
  test("Maze of Shadows ({T}: Untap target attacking creature with shadow. …) keeps 'with shadow': the 'that creature' is worded from its printed antecedent, never shortened", () => {
    expect(said("Maze of Shadows")).toBe("Maze of Shadows prevents all combat damage that would be dealt to and by target attacking creature with shadow this turn, each time you activate it by tapping it.");
  });
  test("Kor Haven ({1}{W}, {T}: Prevent all combat damage that would be dealt by target attacking creature this turn.) is repeatable", () => {
    expect(fog("Kor Haven")).toMatchObject({ repeatable: true });
    expect(said("Kor Haven")).toBe("Kor Haven prevents all combat damage that would be dealt by target attacking creature this turn, each time you activate it (cost: 1W, tap).");
  });
  test("Constant Mists (Buyback—Sacrifice a land. / Prevent all combat damage …) is repeatable by its buyback, as printed", () => {
    expect(fog("Constant Mists")).toMatchObject({ repeatable: true, buyback: "sacrifice a land", who: "all" });
    expect(said("Constant Mists")).toBe("Constant Mists prevents all combat damage that would be dealt this turn, for every player and creature, opponents included. It has buyback (sacrifice a land), so it can be cast again.");
  });
  test("Spore Frog (Sacrifice this creature: Prevent all combat damage that would be dealt this turn.) is a ONE-SHOT: it sacrifices itself, so it is not repeatable", () => {
    expect(fog("Spore Frog")).toMatchObject({ repeatable: false, often: "once" });
    expect(said("Spore Frog")).toBe("Spore Frog prevents all combat damage that would be dealt this turn, for every player and creature, opponents included, once, by sacrificing itself.");
  });
  test("a trigger says so: Selfless Squire (When this creature enters, prevent all damage that would be dealt to you this turn.)", () => {
    expect(said("Selfless Squire")).toBe("Selfless Squire prevents all damage that would be dealt to you this turn, when it enters.");
  });
});

describe("fog: lasting lock-outs say how long", () => {
  test("Solitary Confinement (… Prevent all damage that would be dealt to you.) is a static ability: it lasts while it is on the battlefield", () => {
    expect(fog("Solitary Confinement")).toMatchObject({ lasting: true, who: "you", scale: "damage" });
    expect(said("Solitary Confinement")).toBe("Solitary Confinement prevents all damage that would be dealt to you for as long as it is on the battlefield.");
  });
  test("Morningtide's Light (Until your next turn, prevent all damage that would be dealt to you.) keeps the printed duration", () => {
    expect(said("Morningtide's Light")).toBe("Morningtide's Light prevents all damage that would be dealt to you until your next turn.");
  });
  test("Teferi's Protection (Until your next turn, your life total can't change and you gain protection from everything.) derives no `prevented` emit at all: read from its grant and its own sentence", () => {
    const verbs = (card("Teferi's Protection").tags!.abilities as { emits?: { verb: string }[] }[]).flatMap((a) => (a.emits ?? []).map((e) => e.verb));
    expect(verbs).not.toContain("prevented");
    expect(fog("Teferi's Protection")).toMatchObject({ lasting: true, who: "you", scale: "everything" });
    expect(said("Teferi's Protection")).toBe("Teferi's Protection gives you protection from everything until your next turn, so all damage to you is prevented.");
  });
  test("The Stasis Coffin ({2}, {T}, Exile The Stasis Coffin: You gain protection from everything until your next turn.) is used up once", () => {
    expect(said("The Stasis Coffin")).toBe("The Stasis Coffin gives you protection from everything until your next turn, so all damage to you is prevented, once, by exiling itself.");
  });
  test("a duration is bound to the sentence that carries the prevention: Fog's 'this turn' is not 'until your next turn'", () => {
    expect(fog("Fog")!.when).toBe("this turn");
    expect(fog("Morningtide's Light")!.when).toBe("until your next turn");
  });
});

describe("fog: widened shapes (owner 2026-11-30), each sentence read against its oracle", () => {
  test("Chameleon Blur (Prevent all damage that creatures would deal to players this turn.) has Defend the Hearth's scope", () => {
    expect(fog("Chameleon Blur")).toMatchObject({ who: "players", scale: "damage" });
    expect(said("Chameleon Blur")).toBe("Chameleon Blur prevents all damage that creatures would deal to players this turn.");
  });
  test("Haze Frog (When this creature enters, prevent all combat damage that other creatures would deal this turn.) keeps 'other creatures'", () => {
    expect(said("Haze Frog")).toBe("Haze Frog prevents all combat damage that other creatures would deal this turn, when it enters.");
  });
  test("Leery Fogbeast (Whenever this creature becomes blocked, prevent all combat damage that would be dealt this turn.) says when", () => {
    expect(said("Leery Fogbeast")).toBe("Leery Fogbeast prevents all combat damage that would be dealt this turn"+SYM+", whenever it becomes blocked.");
  });
  test("Inquisitor's Snare (Prevent all damage target attacking or blocking creature would deal this turn. If that creature is black or red, destroy it.)", () => {
    expect(said("Inquisitor's Snare")).toBe("Inquisitor's Snare prevents all damage that would be dealt by target attacking or blocking creature this turn.");
  });
  test("Benalish Missionary ({1}{W}, {T}: … by target blocked creature this turn.) and Songstitcher ({1}{W}: … this turn by target attacking creature with flying.)", () => {
    expect(said("Benalish Missionary")).toBe("Benalish Missionary prevents all combat damage that would be dealt by target blocked creature this turn, each time you activate it (cost: 1W, tap).");
    expect(said("Songstitcher")).toBe("Songstitcher prevents all combat damage that would be dealt by target attacking creature with flying this turn, each time you activate it (cost: 1W).");
  });
  test("Kiora, the Crashing Wave (+1: Until your next turn, prevent all damage that would be dealt to and dealt by target permanent an opponent controls.) and Dovin (−1: same)", () => {
    expect(fog("Kiora, the Crashing Wave")).toMatchObject({ who: "permanent", scale: "permanent", lasting: true, repeatable: true });
    expect(said("Kiora, the Crashing Wave")).toBe("Kiora, the Crashing Wave prevents all damage that would be dealt to and by target permanent an opponent controls until your next turn, each time you activate its +1 loyalty ability.");
    expect(said("Dovin, Hand of Control")).toBe("Dovin, Hand of Control prevents all damage that would be dealt to and by target permanent an opponent controls until your next turn, each time you activate its −1 loyalty ability.");
  });
  test("Gideon of the Trials (+1: Until your next turn, prevent all damage target permanent would deal.) reads its +1 only; the 0 that protects Gideon himself is refused", () => {
    expect(said("Gideon of the Trials")).toBe("Gideon of the Trials prevents all damage target permanent would deal until your next turn, each time you activate its +1 loyalty ability.");
    expect(fogRead(card("Gideon of the Trials")).refused).toContain("self");
  });
  test("Old Fat Spider Can't See Me (II — Prevent all damage that would be dealt by up to one target creature for as long as this Saga remains on the battlefield.)", () => {
    expect(said("Old Fat Spider Can't See Me")).toBe("Old Fat Spider Can't See Me prevents all damage that would be dealt by up to one target creature for as long as the Saga remains on the battlefield.");
  });
});

describe("not fog", () => {
  test("census reasons: 'this turn' after 'would deal' is not a self (Hallow: Prevent all damage target spell would deal this turn.), and an Aura's host is a host, not your creature (Muzzle, Candletrap)", () => {
    expect(fogRead(card("Hallow")).refused).not.toContain("self");
    expect(fogRead(card("Soul Parry")).refused).not.toContain("self");
    for (const n of ["Muzzle", "Candletrap"] as const) { expect(fog(n)).toBeNull(); expect(fogRead(card(n)).refused, n).toEqual(["host"]); }
  });
  test("a prevention for ALL creatures and no player is a creature shield, not yours and not a fog: Forfend (Prevent all damage that would be dealt to creatures this turn.)", () => not("Forfend", "creatures-only"));
  test("what is still outside the shapes stays refused: Scarecrow ({6}, {T}: … to you this turn by creatures with flying.)", () => {
    expect(fog("Scarecrow")).toBeNull();
    expect(fogRead(card("Scarecrow")).refused).toContain("shape");
  });
  test("partial prevention is a shield: Healing Salve (Prevent the next 3 damage that would be dealt to any target this turn.), Elvish Healer", () => {
    not("Healing Salve", "partial");
    expect(fog("Elvish Healer")).toBeNull();
  });
  test("a shield on one of your own creatures is protection: Shielded Passage (Prevent all damage that would be dealt to target creature this turn.)", () => not("Shielded Passage", "own-shield"));
  test("Ebony Horse (Untap target attacking creature you control. Prevent all combat damage … that creature) is a trick on your own creature", () => not("Ebony Horse", "own-shield"));
  test("a creature's own damage is no fog: Fog Bank (Prevent all combat damage that would be dealt to and dealt by this creature.)", () => not("Fog Bank", "self"));
  test("damage to attacking creatures you control is a creature shield: Dolmen Gate", () => not("Dolmen Gate", "own-shield"));
  test("tapping attackers is not fog: Icy Blast carries no prevention", () => {
    expect(interactionKinds(card("Icy Blast"))).toEqual([]);
    expect(fogRead(card("Icy Blast"))).toEqual({ fog: null, refused: [] });
  });
  test("'can't attack' is not fog: Orim's Chant, Peace Talks", () => {
    expect(fog("Orim's Chant")).toBeNull();
    expect(fog("Peace Talks")).toBeNull();
  });
  test("a card with no prevention reads nothing: Sol Ring, Control Magic (theft is its own kind)", () => {
    expect(fogRead(card("Sol Ring"))).toEqual({ fog: null, refused: [] });
    expect(interactionKinds(card("Control Magic")).map((k) => k.kind)).toEqual(["theft"]);
  });
  test("a damage replacement is no fog: Phantom Nishoba (If damage would be dealt to this creature, prevent that damage.)", () => expect(fog("Phantom Nishoba")).toBeNull());
  test("noncombat prevention is not a fog: Blessed Sanctuary (Prevent all noncombat damage that would be dealt to you and creatures you control.)", () => not("Blessed Sanctuary", "noncombat"));
  test("a condition in front is refused, never dropped: Batwing Brume (… if {W} was spent to cast this spell), Personal Sanctuary (During your turn, …)", () => {
    not("Batwing Brume", "conditional");
    not("Personal Sanctuary", "conditional");
  });
  test("a chosen source is one source's damage: Prismatic Strands (… sources of the color of your choice …)", () => not("Prismatic Strands", "chosen-source"));
  test("a fog-shaped emit whose neighbour sentence takes it back is refused whole: Winds of Qal Sisma (Ferocious — … instead prevent …), Undergrowth (… this effect doesn't affect …)", () => {
    expect(fog("Winds of Qal Sisma")).toBeNull();
    expect(fogRead(card("Winds of Qal Sisma")).refused).toContain("wording");
    not("Undergrowth", "wording");
  });
  test("a second prevention in the clause is not worded around: Falling Timber (… If this spell was kicked, prevent all combat damage another target creature would deal)", () => not("Falling Timber", "wording"));
  test("a phrase that points back at something the sentence does not carry is refused: Energy Arc (… dealt to and dealt by those creatures)", () => not("Energy Arc", "points-back"));
  test("protection from everything behind a condition is refused: The One Ring (When The One Ring enters, if you cast it, …), Perch Protection (If the gift was promised, …)", () => {
    expect(fog("The One Ring")).toBeNull();
    expect(fog("Perch Protection")).toBeNull();
  });
  test("no printed duration is worded only for a STATIC ability of a permanent: Solitary Confinement's row, with its type line made Instant (constructed), is refused", () => {
    const sc = card("Solitary Confinement");
    const spell = { ...sc, card: { ...(sc.card as object), typeLine: "Instant" } } as unknown as DeckCard;
    expect(fogRead(spell)).toEqual({ fog: null, refused: ["wording"] });
    expect(fogRead(sc).fog).not.toBeNull();
  });
  test("an ability whose clause cannot be found is refused, not read off the whole card: Noble Heritage (a granted ability)", () => {
    expect(fog("Noble Heritage")).toBeNull();
  });
});

describe("the words", () => {
  const all = Object.keys(fixtures) as Name[];
  test("no sentence carries a verdict word (the card pages' one list)", () => {
    for (const n of all) { const s = said(n); if (s) expect(countBannedWords(s.replace(n, " ")), s).toEqual({}); }
  });
  test("no engine word on a page: every sentence is the card's name plus plain English", () => {
    for (const n of all) { const s = said(n); if (s) { expect(s, n).not.toMatch(/emit|subject|scope|derived|carrier/i); expect(s.replace("all damage to you is prevented", ""), n).not.toMatch(/prevented/i); } }
  });
  test("every detected fixture says its name first and ends in one full stop", () => {
    for (const n of all) { const s = said(n); if (s) { expect(s.startsWith(`${n} `), n).toBe(true); expect(s.split(/\.(?: |$)/).length - 1, n).toBeGreaterThanOrEqual(1); } }
  });
});

describe("outside the deck report (owner 2026-11-30)", () => {
  test("fog is not a build category", () => {
    expect([...BUILD_CATEGORIES].map(String).join(" ")).not.toMatch(/fog|prevent|interaction-kind/i);
  });
  test("nothing the report runs imports interaction-kind or interaction-sentence", () => {
    const here = dirname(fileURLToPath(import.meta.url));
    const importers = readdirSync(here).filter((f) => f.endsWith(".ts") && !f.endsWith(".test.ts") && !f.startsWith("zz-"))
      .filter((f) => /interaction-(kind|sentence)/.test(readFileSync(join(here, f), "utf8").split("\n").filter((l) => /^\s*(import|export)\b.*from\b/.test(l)).join("\n")));
    expect(importers.sort()).toEqual(["interaction-kind.ts", "interaction-order.ts", "partners-core.ts"]);
  });
});
