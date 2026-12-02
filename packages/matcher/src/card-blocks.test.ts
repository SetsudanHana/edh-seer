import { describe, expect, test } from "vitest";
import { loadHierarchy } from "./hierarchy.js";
import { buildPartnerArtifact, partnerShardOf, PI_KEEP, type CardPageRecord } from "./partners-core.js";
import { assembleMatrix, attachMatrix, decodeMxcFor, matrixScope, rowsInThread } from "./matrix-store.js";
import { COMMANDER_ROWS, commandersOf, tableOf } from "./card-commanders.js";
import { StaticLookup } from "./static-lookup.js";
import fixture from "./fixtures/matrix-union.fixture.json" with { type: "json" };
import type { DeckCard } from "./types.js";

/** BLOCKS 2 AND 3 AS THE BUILD WRITES THEM (#1910), over the union-row fixture (real stored rows, 2026-12-01). */
const POOL = fixture.cards as unknown as DeckCard[];
const H = loadHierarchy();

function build(cards: DeckCard[]) {
  const art = buildPartnerArtifact(cards, H);
  const scope = matrixScope(cards);
  const at = new Map(art.index.map((e, i) => [e.name, i] as const));
  const store = assembleMatrix(rowsInThread(scope.commanders, scope.columns, H, (n) => at.get(n)!), art.pairTagNames);
  const get = (e: { slug: string }): CardPageRecord | undefined => art.shards.get(partnerShardOf(e.slug))?.[e.slug];
  attachMatrix(store, art.index, get);
  const table = tableOf(art.index, store.tagCells);
  /** Block 2 as the edge and the browser compute it: from the record's own `mxc`. */
  const cmd = (name: string) => { const e = art.index[at.get(name)!]!; return commandersOf(get(e)!.mxc, e, table); };
  return { art, store, at, get, table, cmd };
}
const built = build(POOL);
const { art, store, at, get, cmd: cmdOf } = built;
const idOf = (n: string): string[] => POOL.find((d) => d.card.name === n)!.card.colorIdentity ?? [];

/** THE ORACLE: each commander's cells re-read from `mxc` by `decodeMxcFor`, kept to the cards its own identity holds. Independent of `commanderBlock`. */
const mxcMap = new Map(art.index.flatMap((e, i) => (get(e)!.mxc ? [[i, get(e)!.mxc!] as const] : [])));
const commanderPositions = art.index.flatMap((e, i) => (e.commander ? [i] : []));
const oracle = (card: string): { name: string; edges: number; spec: number }[] => commanderPositions.flatMap((c) => {
  const cell = decodeMxcFor(c, mxcMap, store.tags, (p) => art.index[p]!.name).find(([n]) => n === card);
  const e = art.index[c]!;
  if (!cell || e.name === card || !idOf(card).every((x) => idOf(e.name).includes(x))) return [];
  const tags = new Set([...cell[1], ...cell[2]]);
  const spec = Math.max(...[...tags].map((t) => 1 / Math.log(Math.max(store.tagCells[store.tags.indexOf(t)] ?? 1, 1) + 1)));
  return [{ name: e.name, edges: tags.size, spec }];
});

describe("block 2: the commanders a card has an edge with", () => {
  test("`commandersOf` over a record's `mxc`: n counts the commanders whose OWN identity holds the card, and the rows are the tie-break's first 20", () => {
    let withRows = 0;
    for (const e of art.index) {
      const want = oracle(e.name).sort((a, b) => b.edges - a.edges || b.spec - a.spec || at.get(a.name)! - at.get(b.name)!);
      const got = cmdOf(e.name);
            expect(got!.n, e.name).toBe(want.length);
      expect(got!.r.map((r) => [r[0], r[2]]), e.name).toEqual(want.slice(0, COMMANDER_ROWS).map((w) => [w.name, w.edges]));
      expect(got!.r.map((r) => r[1]), e.name).toEqual(want.slice(0, COMMANDER_ROWS).map((w) => art.index[at.get(w.name)!]!.slug));
      if (want.length > 0) withRows++;
    }
    expect(withRows).toBeGreaterThan(0);
  });

  test("a commander outside the card's own identity is absent, even where a partner or a chosen colour reaches the card", () => {
    // Alisaie (W) and Alphinaud (U) are partners: a blue card has a cell with Alisaie in the union row, and Alisaie is no home for it.
    const alisaie = at.get("Alisaie Leveilleur")!;
    const blue = art.index.filter((e) => idOf(e.name).join("") === "U").map((e) => e.name);
    const via = blue.filter((n) => decodeMxcFor(alisaie, mxcMap, store.tags, (p) => art.index[p]!.name).some(([c]) => c === n));
    expect(via.length).toBeGreaterThan(0);
    for (const n of via) expect(cmdOf(n).r.map((r) => r[0]), n).not.toContain("Alisaie Leveilleur");
  });

  test("a card with no cell has n 0 and no rows, not a missing field", () => {
    const none = art.index.filter((e) => !store.mxc.get(at.get(e.name)!));
    expect(none.length).toBeGreaterThan(0);
    for (const e of none) expect(cmdOf(e.name)).toEqual({ n: 0, r: [] });
  });

  test("at most 20 rows, and n stays the true total", () => {
    for (const e of art.index) { const c = cmdOf(e.name); expect(c.r.length).toBe(Math.min(c.n, COMMANDER_ROWS)); }
  });

  test("nothing is stored on the record: the block is read, so a shard carries no block-2 bytes", () => {
    for (const e of art.index) expect(get(e)!.cmd).toBeUndefined();
  });

  test("the table lists every commander once, with its own identity, and nothing else", () => {
    expect(built.table.commanders.map((c) => c[2])).toEqual(art.index.filter((e) => e.commander).map((e) => e.slug));
    for (const [pos, name, , identity] of built.table.commanders) { expect(art.index[pos]!.name).toBe(name); expect(identity).toBe(art.index[pos]!.identity.join("")); }
    expect(built.table.tagCells).toEqual(store.tagCells);
  });

  test("a commander is never listed on its own page", () => {
    for (const e of art.index.filter((x) => x.commander)) expect(cmdOf(e.name).r.map((r) => r[1]), e.name).not.toContain(e.slug);
  });
});

describe("block 3: each listed row's verified edges, and the verified rows the page does not list", () => {
  test("a row's `edges` is the length of its `pi` tag list", () => {
    let seen = 0;
    for (const e of art.index) {
      const pi = art.partnerIds.get(e.name) ?? [];
      const byPos = new Map(pi.map((p) => [p[0], p.length - 2] as const));
      for (const row of get(e)!.partners) {
        const at2 = art.index.findIndex((x) => x.slug === row.slug);
        expect(row.edges, `${e.name} -> ${row.name}`).toBe(byPos.get(at2));
        seen++;
      }
    }
    expect(seen).toBeGreaterThan(0);
  });

  test("a row's `pos` is its card's name-index position, the tie-break's last step", () => {
    let seen = 0;
    for (const e of art.index) for (const row of get(e)!.partners) { expect(row.pos, `${e.name} -> ${row.name}`).toBe(art.index.findIndex((x) => x.slug === row.slug)); seen++; }
    expect(seen).toBeGreaterThan(0);
  });

  test("`more` is the verified pairs `pi` holds beyond the listed rows, and absent at zero", () => {
    for (const e of art.index) {
      const r = get(e)!;
      const pi = art.partnerIds.get(e.name) ?? [];
      const more = pi.length - r.partners.filter((p) => art.index.some((x) => x.slug === p.slug)).length;
      if (pi.length < PI_KEEP) expect(r.more ?? 0, e.name).toBe(more);
      else expect(r.more ?? 0, e.name).toBeGreaterThanOrEqual(more);
      if (r.more !== undefined) expect(r.more).toBeGreaterThan(0);
    }
  });
});

describe("determinism: three shuffled card orders", () => {
  const rotate = <T,>(xs: T[], k: number): T[] => [...xs.slice(k), ...xs.slice(0, k)];
  const orders = [POOL, [...POOL].reverse(), rotate(POOL, 7)];
  const builds = orders.map(build);
  /** pi and `mx` carry tag CODES, which follow corpus order (CEILING, #1904): decoded to names they are order-independent. */
  const decoded = (b: ReturnType<typeof build>) => ({
    index: b.art.index.map((e) => [e.slug, e.name, e.partners]),
    shards: [...b.art.shards].sort(([x], [y]) => (x < y ? -1 : 1)).map(([n, s]) => [n, JSON.parse(JSON.stringify(s, (k, v) => (k === "mx" || k === "mxc" ? undefined : v)))]),
    pi: [...b.art.partnerIds].sort(([x], [y]) => (x < y ? -1 : 1)).map(([n, ids]) => [n, ids.map(([p, s, ...c]) => [p, s, c.map((x) => b.art.pairTagNames[x]!).sort()])]),
    cmd: b.art.index.map((e) => b.cmd(e.name)),
  });

  test("the same rows, `pi`, name index and block fields from each order", () => {
    const [a, b, c] = builds.map(decoded);
    expect(JSON.stringify(b)).toBe(JSON.stringify(a));
    expect(JSON.stringify(c)).toBe(JSON.stringify(a));
  });
});

describe("StaticLookup.commandersFor: the browser's read of block 2", () => {
  const files = new Map<string, unknown>();
  files.set("/name-index.json", { types: [], subtypes: [], keywords: [], pairTags: store.tags, pairTagCells: store.tagCells, similarChips: [], cards: art.index });
  const fakeOver = (map: Map<string, unknown>) => (async (url: string) => {
    const path = url.replace("https://x.test", "");
    return map.has(path) ? { ok: true, json: async () => map.get(path) } : { ok: false, json: async () => null };
  }) as unknown as typeof fetch;

  test("is the same block the edge derives, for every card", async () => {
    const lookup = new StaticLookup("https://x.test", fakeOver(files));
    for (const e of art.index) expect(await lookup.commandersFor(get(e)!, e.slug), e.name).toEqual(cmdOf(e.name));
  });

  test("an artifact built before the matrix, a banned record and a slug the index lacks answer null, never an empty block", async () => {
    const old = new Map(files);
    old.set("/name-index.json", { ...(files.get("/name-index.json") as object), pairTagCells: undefined });
    const e = art.index[0]!;
    expect(await new StaticLookup("https://x.test", fakeOver(old)).commandersFor(get(e)!, e.slug)).toBeNull();
    const lookup = new StaticLookup("https://x.test", fakeOver(files));
    expect(await lookup.commandersFor({ banned: true }, e.slug)).toBeNull();
    expect(await lookup.commandersFor({}, "no-such-slug")).toBeNull();
  });
});

describe("on-plan, from the card's own `pi` and the commander's plan", () => {
  const files = new Map<string, unknown>();
  files.set("/name-index.json", { types: [], subtypes: [], keywords: [], pairTags: store.tags, pairTagCells: store.tagCells, similarChips: [], cards: art.index });
  for (const [name, shard] of art.shards) files.set(`/partners/${name}.json`, shard);
  // the cards shards hold `pi` under the normalised name
  const normalise = (n: string): string => n.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9 ]+/g, "").replace(/\s+/g, " ").trim();
  const fake = (async (url: string) => {
    const path = url.replace("https://x.test", "");
    if (path.startsWith("/cards/")) {
      const body: Record<string, unknown> = {};
      for (const e of art.index) body[normalise(e.name)] = { card: { name: e.name, _id: e.slug }, tags: null, combos: [], pi: art.partnerIds.get(e.name) };
      return { ok: true, json: async () => body };
    }
    return files.has(path) ? { ok: true, json: async () => files.get(path) } : { ok: false, json: async () => null };
  }) as unknown as typeof fetch;
  const slugOf = (n: string): string => art.index[at.get(n)!]!.slug;

  test("counts, per listed card, the pi tags on the commander's plan, never more than its edge count", async () => {
    // Give a commander a plan of every tag its cards' pi holds, so every pair is on-plan; then an empty plan, so none is.
    const subject = art.index.find((e) => get(e)!.partners.length > 0 && art.partnerIds.get(e.name)!.some((p) => p.length > 2))!;
    const commander = art.index.find((e) => e.commander)!;
    const r = get(commander)!;
    const all = [...new Set([...art.partnerIds.values()].flatMap((ids) => ids.flatMap((p) => p.slice(2).map((c) => art.pairTagNames[c]!))))];
    r.planTags = all;
    const lookup = new StaticLookup("https://x.test", fake);
    const full = await lookup.onPlanOf(subject.slug, [commander.slug]);
    expect(full).not.toBeNull();
    for (const row of get(subject)!.partners) expect(full!.get(row.slug), row.slug).toBe(row.edges);
    r.planTags = [];
    const none = await new StaticLookup("https://x.test", fake).onPlanOf(subject.slug, [commander.slug]);
    for (const row of get(subject)!.partners) expect(none!.get(row.slug), row.slug).toBe(0);
    delete r.planTags;
    expect(await new StaticLookup("https://x.test", fake).onPlanOf(subject.slug, [commander.slug])).toBeNull(); // no plan stored: no column
  });

  test("a context the artifact refuses answers null", async () => {
    const lookup = new StaticLookup("https://x.test", fake);
    expect(await lookup.onPlanOf(slugOf("Alisaie Leveilleur"), ["no-such-commander"])).toBeNull();
    expect(await lookup.onPlanOf(slugOf("Alisaie Leveilleur"), [slugOf("Alisaie Leveilleur")], "G")).toBeNull();
  });
});

describe("a graveyard-scaling reason keeps its ~gy in `pi`, so on-plan weighs it as a graveyard count (#1910 review)", () => {
  const tags = (types: string[], abilities: unknown[], extra: Record<string, unknown> = {}) => ({
    oracleId: "x", schemaVersion: 1, promptVersion: 0, model: "t",
    characteristics: { types, subtypes: [], colors: [], identity: [], cmc: 2, power: null, toughness: null, token: false, keywords: [], ...extra },
    abilities,
  });
  const mk = (name: string, typeLine: string, t: ReturnType<typeof tags>): DeckCard => ({
    card: { name, typeLine, oracleText: "", keywords: [], colors: [], colorIdentity: [], manaValue: 2, legalities: { commander: "legal" } } as unknown as DeckCard["card"],
    tags: t as never,
  });
  // Filler mills creature cards into the graveyard; Payoff grows with the creature cards in it (the edges.test.ts fixtures, one per channel).
  const filler = mk("Gy Filler", "Sorcery", tags(["sorcery"], [{ kind: "on-cast", effect: { kind: "mill" }, emits: [{ verb: "dies", subject: { control: "you", token: null, type: "creature" } }] }]));
  const payoff = mk("Gy Payoff", "Artifact", tags(["artifact"], [{ kind: "static", effect: { kind: "pump", scaling: "per-graveyard", scalingSubject: { control: "you", token: null, type: "creature", zone: "graveyard" } } }]));
  const cmdr = mk("Gy Commander", "Legendary Creature — Human", tags(["legendary", "creature"], []));
  const b = build([filler, payoff, cmdr]);
  const files = new Map<string, unknown>();
  files.set("/name-index.json", { types: [], subtypes: [], keywords: [], pairTags: b.store.tags, pairTagCells: b.store.tagCells, similarChips: [], cards: b.art.index });
  for (const [name, shard] of b.art.shards) files.set(`/partners/${name}.json`, shard);
  const norm = (n: string): string => n.toLowerCase().replace(/[^a-z0-9 ]+/g, "");
  const fake = (async (url: string) => {
    const path = url.replace("https://x.test", "");
    if (path.startsWith("/cards/")) {
      const body: Record<string, unknown> = {};
      for (const e of b.art.index) body[norm(e.name)] = { card: { name: e.name, _id: e.slug }, tags: null, combos: [], pi: b.art.partnerIds.get(e.name) };
      return { ok: true, json: async () => body };
    }
    return files.has(path) ? { ok: true, json: async () => files.get(path) } : { ok: false, json: async () => null };
  }) as unknown as typeof fetch;
  const slug = (n: string): string => b.art.index[b.at.get(n)!]!.slug;
  const planned = async (planTags: string[]) => {
    const rec = b.get(b.art.index[b.at.get("Gy Commander")!]!)!;
    rec.planTags = planTags;
    return new StaticLookup("https://x.test", fake).onPlanOf(slug("Gy Filler"), [slug("Gy Commander")]);
  };

  test("the table spells the reason as the matrix does, and never the bare tag", () => {
    expect(b.art.pairTagNames).toContain("scales:creature~gy");
    expect(b.art.pairTagNames).not.toContain("scales:creature");
    const row = b.get(b.art.index[b.at.get("Gy Filler")!]!)!.partners.find((p) => p.name === "Gy Payoff")!;
    expect(row.edges).toBeGreaterThan(0);
  });

  test("a graveyard plan counts the edge on-plan; a board (token) plan does not", async () => {
    expect((await planned(["enters-graveyard:creature"]))!.get(slug("Gy Payoff"))).toBe(1);
    expect((await planned(["enters:creature", "create-token:creature"]))!.get(slug("Gy Payoff"))).toBe(0);
    expect((await planned(["dies:creature"]))!.get(slug("Gy Payoff"))).toBe(1);
  });
});
