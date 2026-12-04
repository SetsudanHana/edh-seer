import { expect, test } from "vitest";
import type { CardDoc, ComboDoc } from "@edh-seer/data/docs";
import { normalizeName } from "@edh-seer/data/names";
import { resolveNames } from "@edh-seer/data/resolve";
import { comboDeckNamesOf, comboCompleteOf, comboLinesOf, comboOneAwayOf, type ComboSource } from "./combos-one-short.js";

const combo = (cards: string[], result = "Infinite mana", requires?: string[]): ComboDoc => ({ _id: cards.join("+"), cards, result, ...(requires ? { requires } : {}) });
const doc = (name: string, over: Partial<CardDoc> = {}): CardDoc => ({ _id: name, name, colorIdentity: [], legalities: { commander: "legal" }, ...over } as unknown as CardDoc);

/** A source over plain objects. `calls` counts prefetches and the names they asked for. */
function source(combos: ComboDoc[], records: Record<string, CardDoc | null>) {
  const calls: string[][] = [];
  const s: ComboSource = {
    allCombos: async () => combos,
    prefetch: async (names) => { calls.push(names); },
    findByName: async (n) => records[n] ?? null,
  };
  return { s, calls };
}
const deck = (...n: string[]) => new Set(n);

test("complete lines are the combos whose every card is in the deck, in the order resolveNames gives report.combos", async () => {
  const combos = [combo(["B", "A"], "z"), combo(["A", "C"]), combo(["A", "D"], "b"), combo(["A", "D"], "a")];
  const { s } = source(combos, {});
  const names = deck("A", "B", "D");
  const r = await comboLinesOf(s, names, []);
  const present = await resolveNames(["A", "B", "D"], { findByName: async (n) => doc(n.toUpperCase()), allCombos: async () => combos });
  expect(r.complete.map((c) => [c.cards, c.result])).toEqual(present.combos.map((c) => [c.cards, c.result]));
  expect(r.complete).toHaveLength(3);
});

test("a combo the lookup holds twice (a two-faced card fetched under both faces) is one complete line, and the extra row is counted", async () => {
  const dup = combo(["A", "B"]);
  const { s } = source([dup, { ...dup }, combo(["A", "C"], "other")], {});
  const r = await comboLinesOf(s, deck("A", "B", "C"), []);
  expect(r.complete.map((c) => c.result)).toEqual(["Infinite mana", "other"]);
  expect(r.duplicates).toBe(1);
});

test("every one-short line holds exactly n-1 of its cards, and names the one that is not in the deck", async () => {
  const combos = [combo(["A", "X"]), combo(["A", "B", "Y"]), combo(["A", "B", "C"]), combo(["A", "X", "Y"])];
  const { s } = source(combos, { x: doc("X"), y: doc("Y") });
  const r = await comboLinesOf(s, deck("A", "B"), []);
  const lines = r.oneShort.flatMap((g) => g.lines.map((l) => ({ g: g.missing, l })));
  expect(lines).toHaveLength(2);
  for (const { g, l } of lines) {
    expect(l.held).toHaveLength(l.cards.length - 1);
    expect(l.held.every((n) => ["A", "B"].includes(n))).toBe(true);
    expect(["A", "B"]).not.toContain(g);
    expect(l.cards).toContain(g);
  }
});

test("a template piece (requires) is shown and never counts as present or missing", async () => {
  const { s } = source([combo(["A", "X"], "Infinite", ["Creature with undying"])], { x: doc("X") });
  const r = await comboLinesOf(s, deck("A"), []);
  expect(r.oneShort[0]!.lines[0]!.requires).toEqual(["Creature with undying"]);
  expect(r.oneShort[0]!.lines[0]!.held).toEqual(["A"]);
  const full = await comboLinesOf(s, deck("A", "X"), []);
  expect(full.complete).toHaveLength(1);
  expect(full.complete[0]!.requires).toEqual(["Creature with undying"]);
});

test("no listed missing card is off-identity or banned; each exclusion is counted under its own reason, once per line", async () => {
  const combos = [combo(["A", "Green"]), combo(["A", "Banned"]), combo(["A", "NotLegal"]), combo(["A", "Unknown"]), combo(["A", "NoLegalities"]), combo(["A", "BannedAndGreen"]), combo(["A", "Fine"]), combo(["A", "Soon"]), combo(["A", "Gold"])];
  const { s } = source(combos, {
    green: doc("Green", { colorIdentity: ["G"] }),
    banned: doc("Banned", { legalities: { commander: "banned" } }),
    notlegal: doc("NotLegal", { legalities: { commander: "not_legal" } }),
    nolegalities: doc("NoLegalities", { legalities: undefined }),
    bannedandgreen: doc("BannedAndGreen", { colorIdentity: ["G"], legalities: { commander: "banned" } }),
    fine: doc("Fine", { colorIdentity: ["R"] }),
    soon: doc("Soon", { legalities: { commander: "not_legal" }, upcoming: "2027-01-01" } as never),
    gold: doc("Gold", { colorIdentity: ["R", "G"] }),
  });
  const r = await comboLinesOf(s, deck("A"), ["R", "U"]);
  expect(r.oneShort.map((g) => g.missing).sort()).toEqual(["Fine", "Soon"]);
  expect(r.excluded).toEqual({ offIdentity: 2, banned: 2, notLegal: 1, notChecked: 2 });
  // Unknown has no record at all, NoLegalities has a record with no legality: neither is shown.
});

test("one-short lines group by missing card, the card that completes most lines first, then by name; the count is the lines listed", async () => {
  const combos = [combo(["A", "Zed"], "1"), combo(["A", "Zed", "B"], "2"), combo(["A", "Amy"], "3"), combo(["B", "Mid"], "4"), combo(["A", "Mid"], "5"), combo(["A", "B", "Mid", "Q"], "x")];
  const recs = Object.fromEntries(["Zed", "Amy", "Mid"].map((n) => [normalizeName(n), doc(n)]));
  const { s } = source(combos, recs);
  const r = await comboLinesOf(s, deck("A", "B"), []);
  expect(r.oneShort.map((g) => [g.missing, g.lines.length])).toEqual([["Mid", 2], ["Zed", 2], ["Amy", 1]]);
});

test("a combo whose alphabetically first card is not in the deck is not listed, so a later fetch cannot change the list", async () => {
  // build-static files a combo under its first card only (`anchorOf`): the lookup holds the combo only when that card was fetched.
  const combos = [combo(["B", "X"]), combo(["A", "B"])];
  const { s } = source(combos, { x: doc("X"), a: doc("A") });
  const first = await comboLinesOf(s, deck("B"), []);
  expect(first.oneShort.map((g) => g.missing)).toEqual(["X"]);
  const again = await comboLinesOf(s, deck("B"), []);
  expect(again).toEqual(first);
});

test("one batched prefetch of the missing cards' normalized names, none when no line is one short", async () => {
  const { s, calls } = source([combo(["A", "Two Words"]), combo(["A", "B", "C"]), combo(["A", "Two Words", "Other"])], {});
  await comboLinesOf(s, deck("A"), []);
  expect(calls).toEqual([[normalizeName("Two Words")]]);
  const none = source([combo(["A", "B"])], {});
  await comboLinesOf(none.s, deck("A", "B"), []);
  expect(none.calls).toEqual([]);
});

test("a missing card read through a real StaticLookup costs one request per shard of the missing names, and no more", async () => {
  const { StaticLookup } = await import("@edh-seer/matcher/static-lookup");
  const { shardOf } = await import("./bin/build-static-core.js");
  const urls: string[] = [];
  const x = doc("Xyzzy"), y = doc("Yodel", { colorIdentity: ["G"] });
  const files: Record<string, unknown> = {
    [`/cards/${shardOf("a")}.json`]: { a: { card: doc("A"), tags: null, combos: [combo(["A", "Xyzzy"]), combo(["A", "Yodel"]), combo(["A", "Xyzzy", "Yodel"])] } },
    [`/cards/${shardOf("xyzzy")}.json`]: { xyzzy: { card: x, tags: null, combos: [] } },
    [`/cards/${shardOf("yodel")}.json`]: { yodel: { card: y, tags: null, combos: [] } },
  };
  const fetchImpl = (async (u: string) => {
    urls.push(String(u));
    const path = new URL(String(u), "http://x").pathname;
    return path in files ? new Response(JSON.stringify(files[path])) : new Response("no", { status: 404 });
  }) as unknown as typeof fetch;
  const lookup = new StaticLookup("http://x", fetchImpl);
  await lookup.prefetch(["a"]);
  const before = urls.length;
  const r = await comboLinesOf(lookup, deck("A"), ["R"]);
  const cardUrls = urls.slice(before).filter((u) => u.includes("/cards/"));
  expect(new Set(cardUrls).size).toBe(cardUrls.length);
  expect(cardUrls.length).toBeLessThanOrEqual(2);
  expect(r.oneShort.map((g) => g.missing)).toEqual(["Xyzzy"]);
  expect(r.excluded.offIdentity).toBe(1);
});

test("the complete list is read with no prefetch; the one-away read after it makes the one batched read and equals comboLinesOf", async () => {
  const { s, calls } = source([combo(["A", "B"]), combo(["A", "Two Words"]), combo(["A", "C", "Two Words"])], { "two words": doc("Two Words") });
  const first = await comboCompleteOf(s, deck("A", "B"));
  expect(first.complete.map((c) => c.cards)).toEqual([["A", "B"]]);
  expect(calls).toEqual([]);
  const away = await comboOneAwayOf(s, first.candidates, deck("A", "B"), []);
  expect(calls).toEqual([[normalizeName("Two Words")]]);
  const whole = await comboLinesOf(source([combo(["A", "B"]), combo(["A", "Two Words"]), combo(["A", "C", "Two Words"])], { "two words": doc("Two Words") }).s, deck("A", "B"), []);
  expect(away).toEqual({ oneShort: whole.oneShort, excluded: whole.excluded });
});

test("deck names are physical names only: a face row's bare name is not a card, and the companion's row is left out", () => {
  const names = comboDeckNamesOf({ cards: [
    { name: "Approach of the Second Sun" },
    { name: "Demonic Tutor", cardName: "Emeritus of Woe // Demonic Tutor" },
    { name: "Zirda, the Dawnwaker", isCompanion: true },
  ] });
  expect([...names].sort()).toEqual(["Approach of the Second Sun", "Emeritus of Woe // Demonic Tutor"]);
});
