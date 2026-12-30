/** `sim-cycling-compare-watch.ts` (#1993) told one moment of a game by hand: the moments of the first full dry pass where the watch and the engine read a card otherwise, each beside one like it that must still be a fault. Texts and costs are the corpus's. */
import { describe, expect, test } from "vitest";
import type { CardReading, CyclingEvent, ManaTold, RawGame } from "@edh-seer/matcher/sim-engine-legacy";

import { EV_CAST, EV_LEAVES, EV_SACRIFICE } from "@edh-seer/matcher/sim-events";
import type { DeckCard } from "@edh-seer/matcher/types";
import { makeWatch, type Trace, type Watch } from "./sim-cycling-compare-watch.js";

/** Name: [type, cost, text, keywords]. */
const CARDS: Record<string, [string, string, string, string[]?]> = {
  Plains: ["Basic Land — Plains", "", "({T}: Add {W}.)"], Island: ["Basic Land — Island", "", "({T}: Add {U}.)"], Swamp: ["Basic Land — Swamp", "", "({T}: Add {B}.)"], Mountain: ["Basic Land — Mountain", "", "({T}: Add {R}.)"], Forest: ["Basic Land — Forest", "", "({T}: Add {G}.)"],
  "Command Tower": ["Land", "", "{T}: Add one mana of any color in your commander's color identity."],
  "Secluded Steppe": ["Land", "", "This land enters tapped.\n{T}: Add {W}.\nCycling {W} ({W}, Discard this card: Draw a card.)"],
  "Lonely Sandbar": ["Land", "", "This land enters tapped.\n{T}: Add {U}.\nCycling {U} ({U}, Discard this card: Draw a card.)"],
  "Sheltered Thicket": ["Land — Mountain Forest", "", "({T}: Add {R} or {G}.)\nThis land enters tapped.\nCycling {2} ({2}, Discard this card: Draw a card.)"],
  "Clifftop Retreat": ["Land", "", "This land enters tapped unless you control a Mountain or a Plains.\n{T}: Add {R} or {W}."],
  "Bountiful Landscape": ["Land", "", "{T}: Add {C}.\n{T}, Sacrifice this land: Search your library for a basic Forest, Island, or Mountain card, put it onto the battlefield tapped, then shuffle.\nCycling {G}{U}{R} ({G}{U}{R}, Discard this card: Draw a card.)"],
  "Perilous Landscape": ["Land", "", "{T}: Add {C}.\n{T}, Sacrifice this land: Search your library for a basic Island, Mountain, or Plains card, put it onto the battlefield tapped, then shuffle.\nCycling {U}{R}{W} ({U}{R}{W}, Discard this card: Draw a card.)"],
  "Sol Ring": ["Artifact", "{1}", "{T}: Add {C}{C}."],
  "Obsidian Obelisk": ["Artifact", "{2}", "This artifact enters tapped.\n{T}: Add {C}.\n{T}: Add one mana of any color. Spend this mana only to cast a multicolored spell."],
  "Prophetic Prism": ["Artifact", "{2}", "When this artifact enters, draw a card.\n{1}, {T}: Add one mana of any color."],
  "Skarrgan Hellkite": ["Creature — Dragon", "{3}{R}{R}", "Flying"], "Lier, Disciple of the Drowned": ["Legendary Creature — Human Wizard", "{3}{U}{U}", "Spells can't be countered."],
  "Migration Path": ["Sorcery", "{3}{G}", "Search your library for up to two basic land cards, put them onto the battlefield tapped, then shuffle.\nCycling {2} ({2}, Discard this card: Draw a card.)"],
  "Generous Gift": ["Instant", "{2}{W}", "Destroy target permanent."], "Rapid Hybridization": ["Instant", "{U}", "Destroy target creature."],
  "Response // Resurgence": ["Instant // Sorcery", "{R/W}{R/W} // {3}{R}{W}", "Response deals 5 damage to target attacking or blocking creature.\n//\nCreatures you control gain first strike and vigilance until end of turn."],
  "Incubation // Incongruity": ["Sorcery // Instant", "{G/U} // {1}{G}{U}", "Look at the top five cards of your library.\n//\nExile target creature."],
  "Late // Later": ["Sorcery // Instant", "{G/U} // {U}", "x\n//\ny", ["Aftermath"]],
  "Perilous Research": ["Instant", "{1}{U}", "Draw two cards, then sacrifice a permanent."], "Curse of Opulence": ["Enchantment — Aura Curse", "{R}", "Enchant player"],
};
const HELD = new Set(["Generous Gift", "Rapid Hybridization", "Response // Resurgence", "Incubation // Incongruity", "Late // Later"]);
const cardOf = (name: string): DeckCard => { const [typeLine, manaCost, oracleText, keywords = []] = CARDS[name]!; return { card: { name, typeLine, manaCost, oracleText, keywords, layout: name.includes(" // ") ? "split" : "normal" } } as unknown as DeckCard; };
const u = (...colors: number[]): ManaTold["from"] => colors.map((c) => ({ mana: c > 99 ? 2 : 1, colors: c > 99 ? c - 100 : c, pay: true, hold: true }));
interface Moment { field: string[]; hand: string[]; mana?: ManaTold; played?: number }
const told = (m: Moment): { w: Watch; g: RawGame; at: (when: CyclingEvent["when"], card?: string) => void; faults: () => string[]; listed: () => string[] } => {
  const g = { field: m.field.map((card) => ({ card, land: /\bLand\b/.test(CARDS[card]![0]), entered: 1, counters: {} })), tokens: [], hand: m.hand, command: [], library: ["Plains", "Forest"], graveyard: [], exile: [], life: 40, played: m.played ?? 1, allowed: 1 } as unknown as RawGame;
  const readings = Object.keys(CARDS).map((name) => ({ name, commander: false, land: /\bLand\b/.test(CARDS[name]![0]), held: HELD.has(name) }) as CardReading);
  const w = makeWatch(readings, new Map(Object.keys(CARDS).map((n) => [n, cardOf(n)])), 31, () => g);
  return { w, g, at: (when, card = "") => w.cycling({ trial: 0, turn: 3, when, card, early: false, late: false, mana: () => m.mana }), faults: () => Object.entries(w.faults).filter(([, v]) => v.n > 0).map(([k]) => k), listed: () => Object.entries(w.allowed).flatMap(([k, v]) => Object.keys(v).map((of) => `${k}: ${of}`)) };
};
const cycled = (card: string, m: Moment): ReturnType<typeof told> => { const x = told(m); x.at("cycle", card); return x; };

describe("a held answer of two halves", () => {
  const arm = (kept: string): string[] => cycled("Secluded Steppe", { field: ["Plains", "Mountain", "Command Tower"], hand: ["Generous Gift", kept, "Secluded Steppe"], mana: { from: u(1, 8, 31), holds: [[9, 9]] } }).faults();
  test("is kept at the price of its instant half", () => { expect(arm("Response // Resurgence")).not.toContain("kept"); expect(arm("Plains")).toContain("kept"); });
  const sandbar = (other: string, holds: ManaTold["holds"]): ReturnType<typeof told> => cycled("Lonely Sandbar", { field: ["Forest", "Island"], hand: ["Rapid Hybridization", other, "Lonely Sandbar"], mana: { from: u(16, 2), holds } });
  const HALF = "half: Incubation // Incongruity";
  test("is none at the price of its other half: the engine keeps that and gives up the answer that could be paid for, and it is set beside", () => { const x = sandbar("Incubation // Incongruity", [[2], [18]]); expect([x.faults().includes("kept"), x.listed().includes(HALF), x.w.judged.kept]).toEqual([false, true, { asked: 1, judged: 0 }]); });
  test("so only where that price is kept, and is still paid for, and no instant half has it", () => {
    for (const x of [sandbar("Incubation // Incongruity", [[2]]), sandbar("Incubation // Incongruity", [[2], [1]]), sandbar("Forest", [[2], [18]])]) expect([x.faults().includes("kept"), x.listed().some((l) => l.startsWith("half"))]).toEqual([true, false]);
  });
  test("its second half is no answer from the hand where it is cast from the graveyard", () => { const x = sandbar("Late // Later", [[2], [18]]); expect([x.faults().includes("kept"), x.listed().includes("half: Late // Later")]).toEqual([false, true]); });
});

describe("a land that makes {C} and finds another", () => {
  const FINDS = "unread: is a land needed next turn: a land that finds another, which the engine counts for the colours it can find (a Landscape)";
  const thicket = (other: string): ReturnType<typeof told> => cycled("Sheltered Thicket", { field: ["Mountain", "Sol Ring", "Forest"], hand: ["Forest", other, "Skarrgan Hellkite", "Sheltered Thicket"], mana: { from: u(8, 16, 132), holds: [] } });
  test("may be the land another is spared for, and it is not said", () => { expect([thicket("Bountiful Landscape").faults().includes("needed"), thicket("Bountiful Landscape").listed().includes(FINDS)]).toEqual([false, true]); expect(thicket("Forest").faults()).toContain("needed"); });
  const stays = (...spells: string[]): ReturnType<typeof told> => { const x = told({ field: ["Mountain", "Plains", "Island", "Forest"], hand: [...spells, "Clifftop Retreat", "Perilous Landscape"], mana: { from: u(8, 1, 2, 16), holds: [] } }); x.at("close"); return x; };
  test("may be needed itself, and it is not said", () => { expect([stays("Lier, Disciple of the Drowned").faults().includes("left"), stays("Lier, Disciple of the Drowned").listed().includes(FINDS)]).toEqual([false, true]); expect(stays("Curse of Opulence").faults()).toContain("left"); });
});

describe("mana for some spells only", () => {
  const path = (land: string): ReturnType<typeof told> => cycled("Migration Path", { field: [land, "Island", "Plains", "Obsidian Obelisk", "Prophetic Prism"], hand: ["Migration Path"], mana: { from: u(2, 1), holds: [] } });
  test("is no colour the engine is sure to count", () => { const x = path("Mountain"); expect([x.faults().includes("useful"), x.listed().some((l) => /^unread: could a spell be cast soon: a card that prints other mana than the engine counts it for .*Prophetic Prism.*Obsidian Obelisk/.test(l))]).toEqual([false, true]); expect(path("Forest").faults()).toContain("useful"); });
});

describe("a mana source given up by a clause after the turn has paid", () => {
  /** Swamp, Swamp, Command Tower: Perilous Research is paid for, gives up `gone`, and then `then` is paid. */
  const turn = (gone: string | undefined, then: (number | "any")[], op = "sacrifice", field = ["Swamp", "Swamp", "Command Tower"]): ReturnType<typeof told> => {
    const x = told({ field, hand: [], mana: { from: [], holds: [] } }), say = (kind: Trace["kind"], card: string, event = 0, clause?: string): void => x.w.clause({ trial: 0, turn: 3, kind, event, card, ...(clause === undefined ? {} : { clause }), hand: 0, life: 40, lib: 2, gy: 0 });
    x.w.spend({ trial: 0, turn: 3, pips: [2, "any"] });
    say("emit", "Perilous Research", EV_CAST);
    say("step", op, 0, "Perilous Research#1");
    if (gone !== undefined) { const f = x.g.field as unknown as { card: string }[]; f.splice(f.findIndex((p) => p.card === gone), 1); say("emit", gone, EV_SACRIFICE); say("emit", gone, EV_LEAVES); }
    x.w.spend({ trial: 0, turn: 3, pips: then });
    x.at("close");
    return x;
  };
  const seen = (x: ReturnType<typeof told>): [boolean, string[]] => [x.faults().includes("mana"), x.listed().filter((l) => l.startsWith("twice"))];
  test("a source that stood after it may be tapped twice, which is set beside", () => { const x = turn("Swamp", [8]); expect(seen(x)).toEqual([false, ["twice: a source has paid twice (Perilous Research)"]]); expect(x.w.judged.turn).toEqual({ asked: 1, judged: 0 }); });
  test("where the turn is paid all the same, it is judged, and counted", () => { const x = turn("Swamp", ["any"]); expect(seen(x)).toEqual([false, ["twice: the payments stand (Perilous Research)"]]); expect(x.w.judged.turn).toEqual({ asked: 1, judged: 1 }); });
  test("and nothing else is excused: no source given up, one that stood last, one given up as a cost, and more than what is left makes", () => {
    expect(seen(turn(undefined, [8]))).toEqual([true, []]);
    expect(seen(turn("Swamp", ["any", 4], "sacrifice", ["Command Tower", "Swamp"]))).toEqual([true, []]);
    expect(seen(turn("Swamp", [8], "draw"))).toEqual([true, []]);
    expect(seen(turn("Swamp", [8, 8]))[0]).toBe(true);
  });
});
