import { describe, expect, test } from "vitest";
import { ROLE_CODES } from "./role-facts.js";
import { jobsOfCard, type KindKey } from "./commander-roles.js";
import { SUGGEST_CAP, rowsByPosition, suggest, suggestAll, type SuggestCard, type SuggestInputs } from "./suggestions.js";

/** A tiny index. Roles by name; every card is read, legal and colourless unless a case says otherwise. */
const code = (role: string): number => ROLE_CODES.indexOf(role);
const card = (name: string, roles: string[], extra: Partial<SuggestCard> = {}): SuggestCard =>
  ({ name, slug: name.toLowerCase(), identity: [], r: roles.map(code), read: true, legal: true, ...extra });

interface World { cards: SuggestCard[]; cells: Record<string, string[][]>; deck: string[]; commanders?: string[]; plan?: string[]; kinds?: Record<string, KindKey[]>; keys?: Record<string, string | string[]>; identity?: string[] }
/** `cells[name]` is one tag list per asked commander (F and R together); an empty list is "no cell for that commander". */
function inputs(w: World): SuggestInputs {
  const at = new Map(w.cards.map((c, i) => [c.name, i] as const));
  const rows = new Map<number, ({ f: string[]; r: string[] } | null)[]>();
  for (const [n, parts] of Object.entries(w.cells)) rows.set(at.get(n)!, parts.map((t) => (t.length === 0 ? null : { f: t.slice(0, 1), r: t.slice(1) })));
  const plan = new Set(w.plan ?? []);
  return {
    index: w.cards, rows, deck: w.deck.map((n) => at.get(n)!), commanders: (w.commanders ?? ["Cmdr"]).map((n) => at.get(n)!), identity: w.identity ?? [],
    kinds: new Map(Object.entries(w.kinds ?? {}).map(([n, k]) => [at.get(n)!, k] as const)),
    onPlan: (t) => plan.has(t), specificity: (t) => 1 / (1 + t.length),
    ...(w.keys ? { sameKey: (pos: number) => [w.keys![w.cards[pos]!.name] ?? []].flat() } : {}),
  };
}
const names = (w: World, ps: readonly number[]): string[] => ps.map((p) => w.cards[p]!.name);
const base = (extra: SuggestCard[]): SuggestCard[] => [card("Cmdr", []), ...extra];

describe("fits better", () => {
  test("more edges and fewer on-plan edges than a deck card is not listed against it", () => {
    const w: World = {
      cards: base([card("Deck Rock", ["ramp"]), card("Cand Rock", ["ramp"])]),
      cells: { "Deck Rock": [["a", "b"]], "Cand Rock": [["c", "d", "e"]] },
      deck: ["Deck Rock"], plan: ["a", "b"],
    };
    // Cand: e 3, p 0. Deck: e 2, p 2. One count higher and one lower: nothing is claimed.
    const [g] = suggest(inputs(w));
    expect(g!.deck).toEqual([[1, 2, 2]]);
    expect(g!.total).toBe(0);
    expect(g!.candidates).toEqual([]);
  });

  test("a card equal on both counts is not listed (one must be strictly greater)", () => {
    const w: World = { cards: base([card("Deck Rock", ["ramp"]), card("Cand Rock", ["ramp"])]), cells: { "Deck Rock": [["a", "b"]], "Cand Rock": [["c", "d"]] }, deck: ["Deck Rock"] };
    expect(suggest(inputs(w))[0]!.total).toBe(0);
  });

  test("one count strictly greater and the other equal is listed, with the deck card it beats", () => {
    const w: World = { cards: base([card("Deck Rock", ["ramp"]), card("Cand Rock", ["ramp"])]), cells: { "Deck Rock": [["a", "b"]], "Cand Rock": [["c", "d", "e"]] }, deck: ["Deck Rock"] };
    const [g] = suggest(inputs(w));
    expect(g!.total).toBe(1);
    expect(g!.candidates[0]).toEqual([2, 3, 0, [1], false, false]);
  });

  test("a candidate with 0 edges is never listed, even against a deck card with 0 edges", () => {
    const w: World = { cards: base([card("Deck Rock", ["ramp"]), card("Blank Rock", ["ramp"])]), cells: {}, deck: ["Deck Rock"] };
    const [g] = suggest(inputs(w));
    expect(g!.deck).toEqual([[1, 0, 0]]);
    expect(g!.total).toBe(0);
  });

  test("a 0-edge deck card is never beaten: it is in no `beats`", () => {
    const w: World = {
      cards: base([card("Sol Ring", ["ramp"]), card("Edged Deck", ["ramp"]), card("Cand", ["ramp"])]),
      cells: { "Edged Deck": [["a"]], Cand: [["a", "b"]] }, deck: ["Sol Ring", "Edged Deck"],
    };
    const [g] = suggest(inputs(w));
    expect(g!.claim).toBe("better");
    expect(g!.deck.map((r) => r[0]).sort()).toEqual([1, 2]);
    expect(g!.candidates[0]![3]).toEqual([2]);
  });

  test("a job whose deck cards all have 0 edges makes no claim: edged candidates are listed as `fits`, with no beats", () => {
    const w: World = {
      cards: base([card("Sol Ring", ["ramp"]), card("Signet", ["ramp"]), card("Weak", ["ramp"]), card("Strong", ["ramp"]), card("Blank", ["ramp"])]),
      cells: { Weak: [["a"]], Strong: [["a", "b"]] }, deck: ["Sol Ring", "Signet"],
    };
    const [g] = suggest(inputs(w));
    expect(g!.claim).toBe("fits");
    expect(g!.deck).toEqual([[1, 0, 0], [2, 0, 0]]);
    expect(g!.total).toBe(2);
    expect(g!.candidates.map((c) => [c[0], c[3], c[4]])).toEqual([[4, [], false], [3, [], false]]);
  });

  test("a mixed job counts M as the edged deck cards only, and lists every deck row", () => {
    const w: World = {
      cards: base([card("Sol Ring", ["ramp"]), card("Edged", ["ramp"]), card("Cand", ["ramp"])]),
      cells: { Edged: [["a"]], Cand: [["a", "b"]] }, deck: ["Sol Ring", "Edged"],
    };
    const [g] = suggest(inputs(w));
    expect(g!.deck).toHaveLength(2);
    expect(g!.m).toBe(1);
    expect(g!.candidates[0]![3]).toHaveLength(1);
  });

  test("a `fits` candidate obeys the same filters and cap", () => {
    const w: World = {
      cards: base([card("Sol Ring", ["ramp"]), card("Unread", ["ramp"], { read: false }), card("Illegal", ["ramp"], { legal: false }), card("Ok", ["ramp"])]),
      cells: { Unread: [["a"]], Illegal: [["a"]], Ok: [["a"]] }, deck: ["Sol Ring"],
    };
    expect(suggest(inputs(w))[0]!.candidates.map((c) => c[0])).toEqual([4]);
  });

  test("a candidate lists every deck card it beats, and only those", () => {
    const w: World = {
      cards: base([card("Weak", ["ramp"]), card("Strong", ["ramp"]), card("Cand", ["ramp"])]),
      cells: { Weak: [["a"]], Strong: [["a", "b", "c", "d"]], Cand: [["a", "b"]] }, deck: ["Weak", "Strong"],
    };
    const c = suggest(inputs(w))[0]!.candidates[0]!;
    expect(names(w, c[3])).toEqual(["Weak"]);
  });
});

describe("who can be a candidate", () => {
  const eligible = (extra: Partial<SuggestCard>, identity: string[] = []): number => {
    const w: World = { cards: base([card("Deck Rock", ["ramp"]), card("Cand", ["ramp"], extra)]), cells: { "Cand": [["x", "y"]] }, deck: ["Deck Rock"], identity };
    return suggest(inputs(w))[0]!.total;
  };
  test("a read, legal, in-identity card is", () => expect(eligible({})).toBe(1));
  test("an unread card is not", () => expect(eligible({ read: false })).toBe(0));
  test("an illegal card is not", () => expect(eligible({ legal: false })).toBe(0));
  test("a card off the deck's identity is not", () => expect(eligible({ identity: ["R"] }, ["G"])).toBe(0));
  test("a card inside the identity is", () => expect(eligible({ identity: ["G"] }, ["G", "U"])).toBe(1));
  test("a Game Changer is kept and flagged", () => {
    const w: World = { cards: base([card("Deck Rock", ["ramp"]), card("Cand", ["ramp"], { gameChanger: true })]), cells: { Cand: [["x"]] }, deck: ["Deck Rock"] };
    expect(suggest(inputs(w))[0]!.candidates[0]![5]).toBe(true);
  });
  test("a card already in the deck, or a commander, is not", () => {
    const w: World = { cards: base([card("A", ["ramp"]), card("B", ["ramp"]), card("Cmdr2", ["ramp"])]), cells: { A: [["x"]], B: [["x", "y"]], Cmdr2: [["x", "y", "z"]] }, deck: ["A", "B"], commanders: ["Cmdr", "Cmdr2"] };
    expect(suggest(inputs(w))[0]!.total).toBe(0);
  });
});

describe("jobs", () => {
  test("a multi-role card counts in each of its roles", () => {
    const w: World = {
      cards: base([card("Mind Stone", ["ramp", "draw"]), card("Rock", ["ramp"]), card("Cantrip", ["draw"]), card("Better", ["ramp", "draw"])]),
      cells: { "Mind Stone": [["a"]], Rock: [["a"]], Cantrip: [["a"]], Better: [["a", "b"]] }, deck: ["Mind Stone", "Rock", "Cantrip"],
    };
    const groups = suggest(inputs(w));
    expect(groups.map((g) => g.job)).toEqual(["consistency", "ramp"]);
    const byJob = Object.fromEntries(groups.map((g) => [g.job, g]));
    expect(byJob.ramp!.deck.map((r) => r[0]).sort()).toEqual([1, 2]);
    expect(byJob.consistency!.deck.map((r) => r[0]).sort()).toEqual([1, 3]);
    expect(byJob.ramp!.candidates.map((c) => c[0])).toEqual([4]);
    expect(byJob.consistency!.candidates.map((c) => c[0])).toEqual([4]);
  });

  test("burn and stax are no job", () => {
    const w: World = { cards: base([card("Bolt", ["burn"]), card("Stasis", ["stax"]), card("Other Bolt", ["burn"])]), cells: { "Other Bolt": [["a"]] }, deck: ["Bolt", "Stasis"] };
    expect(suggest(inputs(w))).toEqual([]);
  });

  test("interaction is split by kind, and a card with a kind is not under plain interaction", () => {
    const w: World = {
      cards: base([card("Doom Blade", ["targetedRemoval"]), card("Control Magic", ["targetedRemoval"]), card("Threaten", ["targetedRemoval"]), card("Steal Better", ["targetedRemoval"]), card("Kill Better", ["targetedRemoval"])]),
      cells: { "Doom Blade": [["a"]], "Control Magic": [["a"]], Threaten: [["a"]], "Steal Better": [["a", "b"]], "Kill Better": [["a", "b"]] },
      deck: ["Doom Blade", "Control Magic"], kinds: { "Control Magic": ["theft"], Threaten: ["theft"], "Steal Better": ["theft"] },
    };
    const groups = suggest(inputs(w));
    expect(groups.map((g) => g.job)).toEqual(["interaction", "theft"]);
    expect(groups[0]!.deck.map((r) => r[0])).toEqual([1]);
    expect(groups[0]!.candidates.map((c) => c[0])).toEqual([5]);
    expect(groups[1]!.deck.map((r) => r[0])).toEqual([2]);
    expect(groups[1]!.candidates.map((c) => c[0])).toEqual([4]);
  });

  test("the grouping is commander-roles' own (jobsOfCard)", () => {
    expect(jobsOfCard(card("x", ["targetedRemoval", "ramp"]), ["theft", "fog"])).toEqual(["ramp", "theft", "fog"]);
    expect(jobsOfCard(card("x", ["burn", "stax", "lands"]))).toEqual([]);
    expect(jobsOfCard(card("x", []), ["theft"])).toEqual([]);
  });
});

describe("a pair", () => {
  test("counts are summed over both commanders, each cell read on its own", () => {
    const w: World = {
      cards: base([card("Cmdr B", []), card("Deck Rock", ["ramp"]), card("Cand", ["ramp"])]),
      cells: { "Deck Rock": [["a", "b"], []], Cand: [["a"], ["a", "c"]] }, deck: ["Deck Rock"], commanders: ["Cmdr", "Cmdr B"], plan: ["a"],
    };
    const [g] = suggest(inputs(w));
    // Cand: 1 + 2 = 3 edges, "a" on plan in both cells = 2. Deck Rock: 2 edges, 1 on plan.
    expect(g!.deck).toEqual([[2, 2, 1]]);
    expect(g!.candidates[0]!.slice(0, 3)).toEqual([3, 3, 2]);
  });
});

describe("order", () => {
  const mk = (deckCells: string[][], cand: Record<string, string[]>, plan: string[] = [], keys?: Record<string, string | string[]>): World => ({
    cards: base([card("Deck", ["ramp"]), ...Object.keys(cand).map((n) => card(n, ["ramp"]))]),
    cells: { Deck: [deckCells[0]!], ...Object.fromEntries(Object.entries(cand).map(([n, t]) => [n, [t]])) }, deck: ["Deck"], plan, ...(keys ? { keys } : {}),
  });
  const listed = (w: World): string[] => names(w, suggestAll(inputs(w))[0]!.candidates.map((c) => c[0]));

  test("p descending first, then e descending", () => {
    const w = mk([["d"]], { Many: ["x", "y", "z"], OnPlan: ["a", "b"], Mid: ["x", "y"] }, ["a", "b"]);
    expect(listed(w)).toEqual(["OnPlan", "Many", "Mid"]);
  });

  test("a shared full key with a beaten deck card comes before the tie-break", () => {
    // Equal p and e; "Plain" would win on specificity (shorter tag = more specific here) and position.
    const w = mk([["d"]], { Plain: ["xx", "yy"], Keyed: ["xxxxxxxx", "yyyyyyyy"] }, [], { Deck: "k1", Keyed: "k1", Plain: "k2" });
    expect(listed(w)).toEqual(["Keyed", "Plain"]);
  });

  test("a key shared on ANY leaf counts, not only the first", () => {
    const w = mk([["d"]], { Plain: ["xx", "yy"], Multi: ["xxxxxxxx", "yyyyyyyy"] }, [], { Deck: ["consistency:cardSelection:k"], Multi: ["consistency:draw:z", "consistency:cardSelection:k"], Plain: ["consistency:draw:z"] });
    expect(listed(w)).toEqual(["Multi", "Plain"]);
  });

  test("with no key the tie-break decides: specificity, then name-index position", () => {
    const w = mk([["d"]], { Late: ["xxxx", "yyyy"], Sharp: ["x", "y"], Early: ["xxxx", "yyyy"] }, []);
    // Late and Early tie on both counts and specificity: the lower position (Late, listed first in the index) comes first.
    expect(listed(w)).toEqual(["Sharp", "Late", "Early"]);
  });

  test("deck rows are p descending, then e descending, never lowest first", () => {
    const w: World = { cards: base([card("Low", ["ramp"]), card("High", ["ramp"]), card("Mid", ["ramp"])]), cells: { Low: [["x"]], High: [["a", "b"]], Mid: [["a", "x", "y"]] }, deck: ["Low", "High", "Mid"], plan: ["a", "b"] };
    expect(names(w, suggest(inputs(w))[0]!.deck.map((r) => r[0]))).toEqual(["High", "Mid", "Low"]);
  });

  test("shuffling the inputs changes nothing", () => {
    const w = mk([["d"]], { A: ["a", "b"], B: ["x", "y", "z"], C: ["x", "y"], D: ["q", "r"], E: ["a"], F: ["x", "y", "z", "w"], G: ["m", "n"] }, ["a", "b", "q"]);
    const base1 = JSON.stringify(suggestAll(inputs(w)));
    const i = inputs(w);
    const rev: SuggestInputs = { ...i, deck: [...i.deck].reverse(), commanders: [...i.commanders].reverse(), rows: new Map([...i.rows].reverse()), kinds: new Map([...i.kinds].reverse()) };
    expect(JSON.stringify(suggestAll(rev))).toBe(base1);
    // A deck listed twice is one deck.
    expect(JSON.stringify(suggestAll({ ...i, deck: [...i.deck, ...i.deck] }))).toBe(base1);
  });
});

describe("cap and counts", () => {
  test("the first five plus the uncapped total; p is never above e", () => {
    const cand: Record<string, string[]> = {};
    for (let i = 0; i < 12; i++) cand[`C${String(i).padStart(2, "0")}`] = Array.from({ length: 2 + (i % 4) }, (_, k) => `t${k}`);
    const w: World = { cards: base([card("Deck", ["ramp"]), ...Object.keys(cand).map((n) => card(n, ["ramp"]))]), cells: { Deck: [["t0"]], ...Object.fromEntries(Object.entries(cand).map(([n, t]) => [n, [t]])) }, deck: ["Deck"], plan: ["t0", "t1"] };
    const [g] = suggest(inputs(w));
    expect(g!.total).toBe(12);
    expect(g!.candidates).toHaveLength(SUGGEST_CAP);
    expect(suggestAll(inputs(w))[0]!.candidates).toHaveLength(12);
    for (const grp of suggestAll(inputs(w))) for (const r of [...grp.deck, ...grp.candidates]) expect(r[2]).toBeLessThanOrEqual(r[1]);
  });
});

describe("readRows' shape", () => {
  test("rowsByPosition keys readRows' name-keyed cells by name-index position", () => {
    const index = [{ name: "A" }, { name: "B" }];
    const part = { f: ["x"], r: ["y"] };
    expect([...rowsByPosition([{ card: "B", parts: [part, null] }, { card: "Nope", parts: [part] }], index)]).toEqual([[1, [part, null]]]);
  });
});
