/** THE CREATURE TYPE WE CHOOSE (#1993): the deck's most common one, and what every "of the chosen type" then does. Real rows from Mongo (`__fixtures__/chosen-type-cards.json`), some with another cost, so that a small deck casts them. */
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, test, vi } from "vitest";
import type { SubjectFilter } from "@edh-seer/tagger/schema";
import type { DeckCard } from "../../types.js";
import { planCard } from "./clause-plan.js";
import { countCheck } from "./counts.js";
import { deckType, readDeck, withDeckType } from "./deck-type.js";
import { EV_CAST, EV_DISCARD, EV_DRAW, EV_ENTERS } from "./events.js";
import { NOTHING_DIES } from "./half-card.js";
import { boardCheck, extraCheck, simulateLegacy, zoneCheck, type LegacyOptions } from "./legacy.js";
import { cardFacts, permanentFacts, readCard, spellFacts } from "./more-triggers.js";

vi.setConfig({ testTimeout: 30_000 });
const load = (f: string): Record<string, unknown> => JSON.parse(readFileSync(new URL(`./__fixtures__/${f}.json`, import.meta.url), "utf8")) as Record<string, unknown>;
const fx = { ...load("graveyard-take-cards"), ...load("chosen-type-cards") };
const real = (n: string, over: Record<string, unknown> = {}): DeckCard => { const d = structuredClone(fx[n]) as DeckCard; d.card = { ...d.card, ...over } as never; return d; };
const of = (n: number, name: string, over: Record<string, unknown> = {}): DeckCard[] => Array.from({ length: n }, () => real(name, over));
/** So many of the card for one mana of any kind. */
const cheap = (n: number, name: string, mv = 1): DeckCard[] => of(n, name, { manaCost: `{${mv}}`, manaValue: mv });
const COLOR: Record<string, string> = { Forest: "G", Swamp: "B" };
const lands = (n: number, name = "Forest"): DeckCard[] => Array.from({ length: n }, () => ({ card: { name, typeLine: `Basic Land — ${name}`, oracleText: `({T}: Add {${COLOR[name]}}.)`, keywords: [], colors: [], colorIdentity: [], producedMana: [COLOR[name]], manaValue: 0, manaCost: "", layout: "normal" }, tags: null }) as unknown as DeckCard);
type Trace = Parameters<NonNullable<LegacyOptions["clauseTrace"]>>[0];
const play = (deck: DeckCard[], extra: Partial<LegacyOptions> = {}): Trace[] => {
  const ev: Trace[] = [];
  simulateLegacy(deck, { answers: new Set<string>(), protection: new Set<string>(), trials: 30, turns: 7, seed: 5, holdUp: 0, mulligan: false, memoCheck: true, clauseTrace: (e) => ev.push(e), ...extra });
  return ev;
};
const plan = (deck: DeckCard[], n = 0) => planCard(readDeck(deck)[n]!, false, undefined, NOTHING_DIES);
/** With `source` out (one a game is asked of), each later event of the kind by its card, and whether the clause fired on it. */
function heard(ev: Trace[], source: string, event: number): Map<string, { all: number; fired: number }> {
  const out = new Map<string, { all: number; fired: number }>();
  for (let t = 0; t <= Math.max(...ev.map((e) => e.trial)); t++) {
    const g = ev.filter((e) => e.trial === t);
    let there = 0;
    g.forEach((e, i) => {
      if (there > 0 && e.kind === "emit" && e.event === event) {
        // It fires as the event is heard: before another of the kind.
        let n = 0;
        for (let k = i + 1; k < g.length && !(g[k]!.kind === "emit" && g[k]!.event === event); k++) if (g[k]!.kind === "fire" && g[k]!.clause?.startsWith(`${source}#`) === true) n++;
        const row = out.get(e.card) ?? { all: 0, fired: 0 };
        row.all += there; row.fired += n; out.set(e.card, row);
      }
      if (e.kind === "emit" && e.event === EV_ENTERS && e.card === source) there++;
    });
  }
  return out;
}

beforeAll(() => { for (const c of [countCheck, extraCheck, boardCheck, zoneCheck]) c.on = true; });
afterAll(() => { for (const c of [countCheck, extraCheck, boardCheck, zoneCheck]) c.on = false; });

describe("the type chosen", () => {
  test("the most common among the creature cards, every copy, whatever their order", () => {
    const deck = [...of(4, "Goblin Piker"), ...of(2, "Goblin Instigator"), ...of(5, "Grizzly Bears"), ...lands(10)];
    expect(deckType(deck, [])).toBe("goblin");
    expect(deckType([...deck].reverse(), [])).toBe("goblin");
    expect(deckType([...deck, ...of(2, "Grizzly Bears")], [])).toBe("bear");
  });
  test("a tie goes to the type more cards of the deck name, then to a commander's own, then to the alphabet", () => {
    // Bear, goblin and warrior, four each.
    const tied = [...of(4, "Goblin Piker"), ...of(4, "Grizzly Bears")];
    expect(deckType(tied, [])).toBe("bear");
    expect(deckType([...tied, real("Goblin War Strike")], [])).toBe("goblin");
    // The commander is a creature card of the deck, and its types are its own.
    expect(deckType(of(1, "Goblin Piker"), of(1, "Elvish Mystic"))).toBe("druid");
    expect(deckType(of(2, "Grizzly Bears"), of(1, "Elvish Mystic"))).toBe("bear");
  });
  test("a changeling has every type, so it decides nothing; a deck with no type at all has one the same", () => {
    expect(deckType([...of(9, "Woodland Changeling"), ...of(1, "Grizzly Bears")], [])).toBe("bear");
    expect(deckType([...of(9, "Woodland Changeling"), ...lands(3)], [])).toBe(deckType(lands(3), []));
    expect(deckType(lands(3), [])).not.toBe("");
  });
  test("only the cards that ask are made anew, and once", () => {
    const deck = [...of(1, "Vanquisher's Banner"), ...of(3, "Grizzly Bears")], a = withDeckType(deck, []), b = withDeckType(deck, []);
    expect(a.slice(1)).toEqual(deck.slice(1));
    expect(a.every((dc, i) => (dc === deck[i]) === (i > 0) && dc === b[i])).toBe(true);
    expect(JSON.stringify(a[0]!.tags!.units)).not.toContain('"chosenType":true');
    // An anthem's subject is no clause that runs, and stays as it is.
    expect(JSON.stringify(a[0]!.tags!.abilities)).toContain('"chosenType":true');
    const elves = withDeckType([deck[0]!, ...of(3, "Elvish Mystic")], [])[0]!;
    expect(elves.tags!.units!.find((u) => u.clause === 3)!.header?.subject).toMatchObject({ subtype: "druid" });
  });
  test("the type NOT chosen, a land type and an opponent's choice keep their words, and are refused", () => {
    for (const more of [{ chosenNegated: true }, { chosenKind: "land-type" }, { chosenBy: "opponent" }] as Partial<SubjectFilter>[]) {
      const d = real("Vanquisher's Banner"), u = d.tags!.units!.find((x) => x.clause === 3)!;
      Object.assign(u.header!.subject!, more);
      expect(plan([d, ...of(3, "Grizzly Bears")]).run, JSON.stringify(more)).toEqual([]);
    }
  });
});

describe("which clauses run", () => {
  const WITH = of(5, "Grizzly Bears");
  test.each<[string, number]>([["Kindred Discovery", 2], ["Vanquisher's Banner", 3], ["Chronicle of Victory", 3], ["Door of Destinies", 2], ["Bloodline Pretender", 3], ["Icon of Ancestry", 3], ["For the Ancestors", 1], ["Grave Sifter", 1], ["Pact of the Serpent", 1], ["Distant Melody", 1]])("%s #%i", (n, clause) => {
    expect(plan([real(n), ...WITH]).run.map((d) => d.clause)).toEqual([clause]);
    // With no deck around it nothing says which type is chosen, but where the game does.
    expect(planCard(readCard(real(n)), false, undefined, NOTHING_DIES).run.map((d) => d.clause)).toEqual(["Grave Sifter", "Pact of the Serpent", "Distant Melody"].includes(n) ? [clause] : []);
  });
  test("Herald's Horn: its cost line and its look both run, and the choice needs no clause; of Urza's Incubator the cost line", () => {
    const p = plan([real("Herald's Horn"), ...WITH]);
    expect([p.run.map((d) => d.clause), p.reasons.get(1)]).toEqual([[2, 3], "skipped, harmless: the type is the deck's most common creature type"]);
    expect(plan([real("Urza's Incubator"), ...WITH]).run.map((d) => d.clause)).toEqual([2]);
    // With no deck around it nothing says which type is chosen.
    for (const n of ["Herald's Horn", "Urza's Incubator"]) expect(planCard(readCard(real(n)), false, undefined, NOTHING_DIES).run).toEqual([]);
  });
  test("a choice from a list is not any type (Dawn-Blessed Pennant)", () => { expect(plan([real("Dawn-Blessed Pennant"), ...of(5, "Elvish Mystic")]).run).toEqual([]); });
  test("the attack beside the event is a row of the not-run list", () => {
    const d = plan([real("Kindred Discovery"), ...WITH]).run[0]!;
    expect([d.listen, d.leftOut]).toEqual([["enters"], [{ clause: 2, reason: "unit: attacks, and nobody attacks" }]]);
  });
});

describe("what it does", () => {
  const TEAM = (): DeckCard[] => [...cheap(9, "Grizzly Bears"), ...cheap(4, "Elvish Warrior"), ...cheap(3, "Woodland Changeling")];
  test("Vanquisher's Banner: a creature spell of the type draws, a changeling is of it, another is not, nor is the Banner", () => {
    const h = heard(play([...cheap(6, "Vanquisher's Banner", 2), ...TEAM(), ...lands(18)]), "Vanquisher's Banner", EV_CAST);
    expect(h.get("Grizzly Bears")!.all).toBeGreaterThan(20);
    for (const n of ["Grizzly Bears", "Woodland Changeling"]) expect(h.get(n)!.fired, n).toBe(h.get(n)!.all);
    for (const n of ["Elvish Warrior", "Vanquisher's Banner"]) expect([n, h.get(n)!.all > 0, h.get(n)!.fired]).toEqual([n, true, 0]);
  });
  test("the commander's own type: cast from the command zone, it is heard as any other", () => {
    const h = heard(play([...cheap(8, "Vanquisher's Banner", 1), ...cheap(6, "Grizzly Bears"), ...lands(22)], { alsoPrice: of(1, "Elvish Warrior", { manaCost: "{3}", manaValue: 3 }) }), "Vanquisher's Banner", EV_CAST);
    expect(h.get("Elvish Warrior")).toMatchObject({ fired: 0 });
    const own = heard(play([...cheap(8, "Vanquisher's Banner", 1), ...cheap(6, "Goblin Piker"), ...lands(22)], { alsoPrice: of(1, "Goblin Instigator", { manaCost: "{3}", manaValue: 3 }) }), "Vanquisher's Banner", EV_CAST).get("Goblin Instigator")!;
    expect(own.all).toBeGreaterThan(10);
    expect(own.fired).toBe(own.all);
  });
  test("Kindred Discovery: a creature of the type that enters, and a token of it", () => {
    const h = heard(play([...cheap(6, "Kindred Discovery", 2), ...cheap(10, "Goblin Instigator"), ...cheap(5, "Grizzly Bears"), ...lands(18)]), "Kindred Discovery", EV_ENTERS);
    for (const n of ["Goblin Instigator", "Goblin Token"]) expect([n, h.get(n)!.all > 20, h.get(n)!.fired]).toEqual([n, true, h.get(n)!.all]);
    for (const n of ["Grizzly Bears", "Kindred Discovery", "Forest"]) expect([n, h.get(n)!.all > 0, h.get(n)!.fired]).toEqual([n, true, 0]);
  });
  test.each(["Metallic Mimic", "Adaptive Automaton", "Roaming Throne", "Titan of Littjara"])("%s is the chosen type too as it enters (CR 614.12a), and not yet as the spell", (name) => {
    const TYPED = (more: DeckCard[]): DeckCard[] => [...more, ...cheap(6, name), ...cheap(9, "Goblin Piker"), ...lands(16)];
    const enters = heard(play(TYPED(cheap(6, "Kindred Discovery", 2))), "Kindred Discovery", EV_ENTERS).get(name)!, cast = heard(play(TYPED(cheap(6, "Vanquisher's Banner", 2))), "Vanquisher's Banner", EV_CAST).get(name)!;
    expect([enters.all > 10, enters.fired, cast.all > 10, cast.fired]).toEqual([true, enters.all, true, 0]);
    // It decides nothing of the choice: its own types are its line's alone.
    expect(deckType(of(3, name), [])).toBe(deckType(of(3, name, { oracleText: "" }), []));
  });
  test("so a count of what is out has it beside them (Distant Melody), and a card of the graveyard or the library is not of the type", () => {
    const deck = [...cheap(6, "Distant Melody", 2), ...cheap(6, "Metallic Mimic"), ...cheap(10, "Goblin Piker"), ...lands(16)], ev = play(deck, { trials: 40 });
    let t = -1, out = 0, asked = 0;
    ev.forEach((e, i) => {
      if (e.trial !== t) { t = e.trial; out = 0; }
      if (e.kind === "emit" && e.event === EV_ENTERS && ["Metallic Mimic", "Goblin Piker"].includes(e.card)) out++;
      if (e.kind !== "emit" || e.event !== EV_CAST || e.card !== "Distant Melody") return;
      const g = ev.slice(i + 1), end = g.findIndex((x) => x.trial !== t || x.turn !== e.turn || (x.kind === "emit" && [EV_CAST, EV_ENTERS].includes(x.event)));
      asked++;
      expect(g.slice(0, end < 0 ? undefined : end).filter((x) => x.kind === "emit" && x.event === EV_DRAW).length).toBe(out);
    });
    expect(asked).toBeGreaterThan(20);
    const mimic = readDeck(deck)[6]!, sub = (f: readonly { subtypes: readonly string[] }[]): boolean[] => f.map((x) => x.subtypes.includes("goblin"));
    expect([sub([permanentFacts(mimic)!]), sub(spellFacts(mimic)), sub([cardFacts(mimic)])]).toEqual([[true], [false], [false]]);
  });
  test("\"nontoken\" and \"another\": a token is not heard, nor is the card itself (Bloodline Pretender)", () => {
    const only = (): DeckCard => { const d = real("Kindred Discovery", { manaCost: "{2}", manaValue: 2 }); d.tags!.units!.find((u) => u.clause === 2)!.header!.subject!.token = false; return d; };
    const h = heard(play([...Array.from({ length: 6 }, only), ...cheap(12, "Goblin Instigator"), ...lands(18)]), "Kindred Discovery", EV_ENTERS);
    expect([h.get("Goblin Instigator")!.fired, h.get("Goblin Token")!.fired]).toEqual([h.get("Goblin Instigator")!.all, 0]);
    const ev = play([...cheap(1, "Bloodline Pretender"), ...cheap(12, "Grizzly Bears"), ...cheap(5, "Elvish Warrior"), ...lands(18)], { trials: 60 }), p = heard(ev, "Bloodline Pretender", EV_ENTERS);
    expect([p.get("Grizzly Bears")!.fired > 20, p.get("Grizzly Bears")!.fired, p.get("Elvish Warrior")!.fired]).toEqual([true, p.get("Grizzly Bears")!.all, 0]);
    // As it enters itself nothing is heard.
    ev.forEach((e, i) => { if (e.kind === "emit" && e.event === EV_ENTERS && e.card === "Bloodline Pretender") expect(ev[i + 1]!.kind === "fire").toBe(false); });
  });
  test("Herald's Horn takes the top card where it is a creature of the type, and leaves any other there", () => {
    const ev = play([...cheap(6, "Herald's Horn"), ...TEAM(), ...lands(18)]), l = ev.flatMap((e, i) => (e.kind === "look" && e.event >= 0 ? [{ seen: e.card, end: ev.slice(i + 1).find((x) => x.kind === "look" && x.event < 0)!, lib: e.lib }] : []));
    expect(l.length).toBeGreaterThan(60);
    for (const x of l) { const hit = ["Grizzly Bears", "Woodland Changeling"].includes(x.seen); expect([x.seen, x.end.card, x.end.lib - x.lib]).toEqual([x.seen, hit ? `hand: ${x.seen}` : "", hit ? -1 : 0]); }
    expect(new Set(l.map((x) => x.seen)).size).toBeGreaterThan(3);
  });
  test("For the Ancestors chooses as it resolves: every card of the type among the six", () => {
    const ev = play([...cheap(8, "For the Ancestors"), ...TEAM(), ...lands(16)]), l = ev.flatMap((e, i) => (e.kind === "look" && e.event >= 0 ? [{ seen: e.card.split(" | "), took: ev.slice(i + 1).find((x) => x.kind === "look" && x.event < 0)!.card }] : []));
    expect(l.length).toBeGreaterThan(30);
    for (const x of l) expect(x.took === "" ? 0 : x.took.split(" | ").length).toBe(x.seen.filter((c) => c === "Grizzly Bears" || c === "Woodland Changeling").length);
  });
  test("a choice for one effect: Distant Melody and Pact of the Serpent take the type most of what is out has, whatever the deck's is, and the Pact as much life as it draws", () => {
    const draws = (name: string, land: string): { n: number; bears: number; elves: number; life: number }[] => {
      const ev = play([...cheap(6, name, 2), ...TEAM(), ...lands(18, land)], { trials: 40 }), out: { n: number; bears: number; elves: number; life: number }[] = [];
      let board: string[] = [], t = -1;
      ev.forEach((e, i) => {
        if (e.trial !== t) { t = e.trial; board = []; }
        if (e.kind === "emit" && e.event === EV_ENTERS) board.push(e.card);
        if (e.kind !== "emit" || e.event !== EV_CAST || e.card !== name) return;
        const g = ev.slice(i + 1), end = g.findIndex((x) => x.trial !== t || x.turn !== e.turn || x.kind === "resolve-end" || (x.kind === "emit" && x.event !== EV_DRAW && ["Grizzly Bears", "Elvish Warrior", "Woodland Changeling", "Forest", "Swamp", name].includes(x.card) && x.event !== 8)), now = g.slice(0, end < 0 ? undefined : end);
        const count = (n: string): number => board.filter((x) => x === n).length;
        out.push({ n: now.filter((x) => x.kind === "emit" && x.event === EV_DRAW).length, bears: count("Grizzly Bears") + count("Woodland Changeling"), elves: count("Elvish Warrior") + count("Woodland Changeling"), life: e.life - (g[end]?.trial === t ? g[end]! : now.at(-1) ?? e).life });
      });
      return out;
    };
    const melody = draws("Distant Melody", "Forest"), pact = draws("Pact of the Serpent", "Swamp");
    expect([melody.length > 30, pact.length > 30, melody.some((x) => x.elves > x.bears), pact.some((x) => x.elves > x.bears)]).toEqual([true, true, true, true]);
    for (const x of melody) expect(x).toMatchObject({ n: Math.max(x.bears, x.elves), life: 0 });
    for (const x of pact) expect(x).toMatchObject({ n: Math.max(x.bears, x.elves), life: Math.max(x.bears, x.elves) });
  });
  /** Each time the clause takes cards: the graveyard it finds, and what it takes. Creatures get there by the discard of a full hand, which Divination fills. */
  const KIN: Record<string, readonly string[]> = { "Grizzly Bears": ["bear"], "Elvish Warrior": ["elf", "warrior"], "Goblin Piker": ["goblin", "warrior"], "Woodland Changeling": ["bear", "elf", "warrior", "goblin"] };
  const taken = (deck: DeckCard[], name: string): { from: string[]; took: string[] }[] => {
    const out: { from: string[]; took: string[] }[] = [];
    const ev = play(deck, { trials: 30, turns: 8 });
    let t = -1, yard: string[] = [];
    for (const e of ev) {
      if (e.trial !== t) { t = e.trial; yard = []; }
      if (e.kind === "emit" && e.event === EV_DISCARD) yard.push(e.card);
      if (e.kind !== "back") continue;
      const took = e.card === "" ? [] : e.card.split(" | ");
      if (e.clause?.startsWith(name) === true) out.push({ from: [...yard], took });
      for (const c of took) yard.splice(yard.indexOf(c), 1);
    }
    return out;
  };
  test("Grave Sifter returns the type with most cards there, which need not be the deck's, a changeling with it", () => {
    const deck = [...of(5, "Grave Sifter", { manaCost: "{2}", manaValue: 2 }), ...cheap(9, "Grizzly Bears", 6), ...cheap(6, "Elvish Warrior", 6), ...cheap(6, "Goblin Piker", 6), ...cheap(3, "Woodland Changeling", 6), ...cheap(12, "Divination"), ...lands(14)];
    const all = taken(deck, "Grave Sifter").filter((x) => x.from.length > 1), best = (x: string[]): number => Math.max(...["bear", "elf", "warrior", "goblin"].map((k) => x.filter((c) => KIN[c]?.includes(k)).length));
    expect([deckType(deck, []), all.length > 20]).toEqual(["warrior", true]);
    for (const x of all) { expect(x.took.length, JSON.stringify(x)).toBe(best(x.from)); expect(["bear", "elf", "warrior", "goblin"].some((k) => x.took.every((c) => KIN[c]!.includes(k)))).toBe(true); }
    expect(all.some((x) => x.took.length > 1 && x.took.every((c) => KIN[c]!.includes("bear")))).toBe(true);
    expect(all.some((x) => x.took.length < x.from.filter((c) => KIN[c] !== undefined).length)).toBe(true);
  });
  test("a type with a card we can cast soon goes before one with more cards, and no more than it takes are counted (Aphetto Dredging)", () => {
    // Bears of nine mana, which no turn here casts, and Goblins of two.
    const deck = [...of(5, "Aphetto Dredging", { manaCost: "{1}", manaValue: 1 }), ...cheap(14, "Grizzly Bears", 9), ...cheap(5, "Goblin Piker", 2), ...cheap(12, "Divination"), ...lands(14)];
    const all = taken(deck, "Aphetto Dredging").filter((x) => x.from.includes("Goblin Piker") && x.from.filter((c) => c === "Grizzly Bears").length > 1);
    expect(all.length).toBeGreaterThan(5);
    for (const x of all) expect(new Set(x.took)).toEqual(new Set(["Goblin Piker"]));
    for (const x of taken(deck, "Aphetto Dredging")) expect(x.took.length).toBeLessThanOrEqual(3);
  });
  test("a type the deck has none of: the Banner waits for a creature that never comes", () => {
    const ev = play([...cheap(6, "Vanquisher's Banner"), ...cheap(12, "Goblin War Strike"), ...lands(18)]);
    expect(ev.filter((e) => e.kind === "emit" && e.event === EV_ENTERS && e.card === "Vanquisher's Banner").length).toBeGreaterThan(20);
    expect(ev.filter((e) => e.kind === "fire")).toEqual([]);
  });
});
