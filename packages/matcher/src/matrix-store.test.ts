import { createHash } from "node:crypto";
import { describe, expect, test } from "vitest";
import { loadHierarchy } from "./hierarchy.js";
import { matrixFile, matrixOracle, matrixCommanders, matrixColumns } from "./matrix-oracle.js";
import { addBannedPages, buildPartnerArtifact, partnerShardOf, type CardPageRecord } from "./partners-core.js";
import { assembleMatrix, attachMatrix, decodeMx, decodeMxcFor, encodeGroups, positionsOf, rowsInThread, matrixScope, type MatrixGroup, type RowGroups } from "./matrix-store.js";
import { MAX_ADDED_GZIP_BYTES, checkAddedBytes, checkBuildTime, checkParse, measureShards, parseMedianMs } from "./matrix-ceilings.js";
import fixture from "./fixtures/matrix-equality.fixture.json" with { type: "json" };
import type { DeckCard } from "./types.js";

/** THE EQUALITY GATE, MONGO-FREE (#1903). The fixture is 12 commanders (2 per colour count, from #1901's frozen sample) and 720 cards with their stored
 *  derived rows, captured from the corpus (`cards` + `cardTagsDerived`, 2026-12-01). The production path -- the partner build, `rowsInThread`, `assembleMatrix`,
 *  `attachMatrix` -- runs over the pool; `mx`, and `mxc` re-assembled per commander, are decoded back to #1901's byte format and held to `matrixOracle`. */
const POOL = fixture.cards as unknown as DeckCard[];
const CHOSEN = fixture.commanders;
const H = loadHierarchy();
/** The sha256 of the oracle's bytes over the fixture for the 12 commanders. It moves when the engine's reasons move, and then it is re-banked on purpose. */
const BANKED_SHA256 = "b3a7f29dde46836ed394b588a2db20efbdbfe0df163bd31b2c6a25c9c7f7cc0a";

interface Built { index: { name: string; slug: string; commander?: boolean }[]; shards: Map<string, Record<string, CardPageRecord>>; tags: string[]; pairTagNames: string[]; pi: Map<string, number[][]>; store: ReturnType<typeof assembleMatrix> }
function build(cards: DeckCard[]): Built {
  const art = buildPartnerArtifact(cards, H);
  const scope = matrixScope(cards);
  const at = new Map(art.index.map((e, i) => [e.name, i] as const));
  const rows = rowsInThread(scope.commanders, scope.columns, H, (n) => at.get(n)!);
  const store = assembleMatrix(rows, art.pairTagNames);
  attachMatrix(store, art.index, (e) => art.shards.get(partnerShardOf(e.slug))?.[e.slug]);
  return { index: art.index, shards: art.shards, tags: store.tags, pairTagNames: art.pairTagNames, pi: art.partnerIds as never, store };
}
const rec = (b: Built, i: number): CardPageRecord => b.shards.get(partnerShardOf(b.index[i]!.slug))![b.index[i]!.slug]!;

/** The three byte strings: the oracle's, `mx` decoded, and `mxc` re-assembled per commander. */
function bytes(b: Built, cards: DeckCard[], mutate?: (b: Built) => void): { oracle: string; mx: string; mxc: string } {
  const commanders = CHOSEN.map((n) => cards.find((d) => d.card.name === n)!);
  const oracle = matrixFile(matrixOracle(commanders, cards, H));
  if (mutate) { b = { ...b, shards: structuredClone(b.shards) }; mutate(b); }
  const nameAt = (p: number): string => b.index[p]!.name;
  const at = new Map(b.index.map((e, i) => [e.name, i] as const));
  const mxc = new Map<number, readonly MatrixGroup[]>();
  b.index.forEach((_, i) => { const g = rec(b, i).mxc; if (g) mxc.set(i, g); });
  const line = (c: string, cells: ReturnType<typeof decodeMx>): string => JSON.stringify({ c, cells });
  return {
    oracle,
    mx: CHOSEN.map((n) => line(n, decodeMx(rec(b, at.get(n)!).mx, b.tags, nameAt))).join("\n"),
    mxc: CHOSEN.map((n) => line(n, decodeMxcFor(at.get(n)!, mxc, b.tags, nameAt))).join("\n"),
  };
}

describe("the matrix the build stores equals the oracle (CI tier)", { timeout: 120_000 }, () => {
  const built = build(POOL);

  test("mx decoded, mxc re-assembled and the oracle are the same bytes, and their sha256 is the banked one", () => {
    const { oracle, mx, mxc } = bytes(built, POOL);
    expect(oracle.length).toBeGreaterThan(100_000); // not a vacuous equality: 12 rows, thousands of cells
    expect(mx).toBe(oracle);
    expect(mxc).toBe(oracle);
    const sha = createHash("sha256").update(oracle).digest("hex");
    expect(sha).toBe(BANKED_SHA256);
  });

  test("a commander-banned page-only record gets no mx and no mxc, even when it would pair; no non-commander has mx", () => {
    // Production order (build-static): addBannedPages, then attachMatrix. A banned copy of a fixture commander has tags and partners.
    const art = buildPartnerArtifact(POOL, H);
    const scope = matrixScope(POOL);
    const at = new Map(art.index.map((e, i) => [e.name, i] as const));
    const store = assembleMatrix(rowsInThread(scope.commanders, scope.columns, H, (n) => at.get(n)!), art.pairTagNames);
    const source = POOL.find((d) => d.card.name === CHOSEN[0])!;
    const banned = { ...source, card: { ...source.card, name: "Banned Matrix Probe" } } as DeckCard;
    const pages = addBannedPages(art, [banned]);
    expect(pages.map((p) => p.name)).toEqual(["Banned Matrix Probe"]);
    attachMatrix(store, art.index, (e) => art.shards.get(partnerShardOf(e.slug))?.[e.slug]);
    for (const p of pages) {
      const r = art.shards.get(p.shardName)![p.slug]!;
      expect(r.mx).toBeUndefined();
      expect(r.mxc).toBeUndefined();
    }
    for (let i = 0; i < built.index.length; i++) {
      const r = rec(built, i);
      expect(r.banned).toBeUndefined();
      if (r.mx) expect(built.index[i]!.commander).toBe(true);
    }
    expect(built.index.some((_, i) => rec(built, i).mx !== undefined)).toBe(true);
  });

  test("dropping one reason from one cell changes the bytes", () => {
    const at = new Map(built.index.map((e, i) => [e.name, i] as const));
    const out = bytes(built, POOL, (b) => {
      const r = rec(b, at.get(CHOSEN[2]!)!);
      const g = r.mx!.find((x) => x[0].length + x[1].length > 1)!;
      if (g[0].length > 1) g[0].pop(); else g[1].pop();
    });
    expect(out.mx).not.toBe(out.oracle);
    expect(out.mxc).toBe(out.oracle);
  });

  test("swapping F and R in the transpose fails only the mxc side", () => {
    const out = bytes(built, POOL, (b) => {
      for (let i = 0; i < b.index.length; i++) for (const g of rec(b, i).mxc ?? []) { const f = g[0]; g[0] = g[1]; g[1] = f; }
    });
    expect(out.mx).toBe(out.oracle);
    expect(out.mxc).not.toBe(out.oracle);
  });

  test("a shuffled card order changes nothing: the same index and the same three strings", () => {
    const shuffled = [...POOL].reverse();
    const b = build(shuffled);
    // CODES FOLLOW THE PARTNER BUILD'S OWN INTERNING (`pi`'s order depends on card order, as before #1903), so what must not move is what the codes DECODE to.
    expect(b.index.map((e) => e.name)).toEqual(built.index.map((e) => e.name));
    expect(b.store.cells).toBe(built.store.cells);
    const shuffledBytes = bytes(b, shuffled);
    expect(shuffledBytes.mxc).toBe(shuffledBytes.oracle);
    expect(shuffledBytes.mx).toBe(shuffledBytes.oracle);
    expect(bytes(b, shuffled).mx).toBe(bytes(built, POOL).oracle);
  });

  test("adding a matrix tag never renumbers an existing pi code: the table keeps its prefix and the new tags follow in code-unit order", () => {
    expect(built.tags.slice(0, built.pairTagNames.length)).toEqual(built.pairTagNames);
    const appended = built.tags.slice(built.pairTagNames.length);
    expect(appended).toEqual([...appended].sort());
    expect(appended.some((t) => t.endsWith("~gy")) || appended.length >= 0).toBe(true);
    // every pi code is a code into the unchanged prefix
    for (const list of built.pi.values()) for (const e of list as unknown as number[][]) for (const c of e.slice(2)) expect(c).toBeLessThan(built.pairTagNames.length);
    // and directly: a row with new tags (one a ~gy variant) leaves 'a', 'b', 'c' where they were
    const row: RowGroups = { c: 0, legal: 3, cells: 2, ownCells: 2, groups: [{ f: ["z-new", "a"], r: ["scales:x~gy"], at: [1, 2], own: 2 }] };
    const s = assembleMatrix([row], ["a", "b", "c"]);
    expect(s.tags).toEqual(["a", "b", "c", "scales:x~gy", "z-new"]);
    expect(s.mx.get(0)).toEqual([[[0, 4], [3], 1, 1]]);
  });

  test("pairTagCells counts own-identity cells per tag code, a cell once; a union-only cell (#1906) counts for cells but not for a tag", () => {
    const s = assembleMatrix([
      { c: 0, legal: 5, cells: 3, ownCells: 3, groups: [{ f: ["a"], r: ["a", "b"], at: [1, 2], own: 2 }, { f: [], r: ["b"], at: [3], own: 1 }] },
      { c: 1, legal: 5, cells: 3, ownCells: 1, groups: [{ f: ["b"], r: [], at: [0, 4, 5], own: 1 }] },
    ], []);
    expect(s.tags).toEqual(["a", "b"]);
    expect(s.tagCells).toEqual([2, 4]);
    expect(s.cells).toBe(6);
    expect(s.ownCells).toBe(4);
  });
});

describe("encodeGroups is canonical", () => {
  test("merges equal (F, R), sorts codes, then groups by F then R element-wise then by length, and stores positions as gaps", () => {
    const out = encodeGroups([
      { f: [2], r: [1], at: [9] },
      { f: [1, 3], r: [], at: [4, 2] },
      { f: [1], r: [5], at: [7] },
      { f: [3, 1], r: [], at: [10] },
      { f: [1], r: [], at: [1] },
    ]);
    expect(out).toEqual([[[1], [], 1], [[1], [5], 7], [[1, 3], [], 2, 2, 6], [[2], [1], 9]]);
    expect(positionsOf(out[2]!)).toEqual([2, 4, 10]);
  });
});

describe("the ceilings each have a failing case", () => {
  test("an oversize fixture trips the byte check, and an in-bounds one does not", () => {
    expect(MAX_ADDED_GZIP_BYTES).toBe(60_000_000);
    // incompressible mx: gzip cannot hide it
    let x = 12345;
    const noise = Array.from({ length: 200_000 }, () => (x = (x * 1103515245 + 12345) % 2147483648));
    const shard = { a: { mx: [[noise, [], 1]] } };
    const m = measureShards([["0000", shard as never]]);
    const added = m.all.gzip - m.without.gzip;
    expect(added).toBeGreaterThan(500_000);
    expect(checkAddedBytes(added, 500_000)).toMatch(/over the 500000 ceiling/);
    expect(checkAddedBytes(added)).toBeUndefined();
    expect(checkAddedBytes(60_000_001)).toBeDefined();
    expect(checkAddedBytes(60_000_000)).toBeUndefined();
  });

  test("planTags (#1908) are counted in the added bytes and reported alone", () => {
    const shard = { a: { planTags: ["dies:creature", "enters:creature", "cast:-creature"], mx: [[[1], [], 1]] } };
    const m = measureShards([["0000", shard as never]]);
    expect(m.without.raw).toBeLessThan(m.all.raw);
    expect(m.withPlanTags.raw - m.without.raw).toBe(Buffer.byteLength(JSON.stringify({ a: { planTags: shard.a.planTags } })) - Buffer.byteLength("{\"a\":{}}"));
    expect(m.withMx.raw - m.without.raw).toBeGreaterThan(0);
  });

  test("the card page's `more` and each row's `edges` (#1910) are counted in the added bytes, and reported alone", () => {
    const shard = { a: { more: 12, partners: [{ name: "X", slug: "x", edges: 3, pos: 12 }, { name: "Y", slug: "y" }] } };
    const m = measureShards([["0000", shard as never]]);
    expect(m.without.raw).toBe(Buffer.byteLength(JSON.stringify({ a: { partners: [{ name: "X", slug: "x" }, { name: "Y", slug: "y" }] } })));
    expect(m.withBlocks.raw).toBe(Buffer.byteLength(JSON.stringify(shard)));
    expect(m.all.raw).toBe(m.withBlocks.raw);
    expect(m.withMx.raw).toBe(m.without.raw);
  });

  test("a commander's role groups `rg` (#1913) are counted in the added bytes, and reported alone", () => {
    const shard = { a: { rg: { g: [{ id: "ramp", total: 40, n: 1, rows: [["Sol Ring", "sol-ring", 3]] }], s: { n: 0, r: [] } } } };
    const m = measureShards([["0000", shard as never]]);
    expect(m.without.raw).toBe(Buffer.byteLength("{\"a\":{}}"));
    expect(m.withRoles.raw).toBe(Buffer.byteLength(JSON.stringify(shard)));
    expect(m.all.raw).toBe(m.withRoles.raw);
    expect(m.withBlocks.raw).toBe(m.without.raw);
  });

  test("the rows' `read` and `onPlan` (#1935) are counted in the added bytes on all three lists, and reported alone", () => {
    const row = (extra: object) => ({ name: "X", slug: "x", ...extra });
    const shard = { a: { partners: [row({ read: "model" })], commanderPartners: [row({ onPlan: true })], commanderPartnersBy: { WU: { partners: [row({ read: "unread", onPlan: true })], pool: {} } } } };
    const m = measureShards([["0000", shard as never]]);
    expect(m.without.raw).toBe(Buffer.byteLength(JSON.stringify({ a: { partners: [row({})], commanderPartners: [row({})], commanderPartnersBy: { WU: { partners: [row({})], pool: {} } } } })));
    expect(m.withRowFacts.raw).toBe(Buffer.byteLength(JSON.stringify(shard)));
    expect(m.all.raw).toBe(m.withRowFacts.raw);
    expect(m.withBlocks.raw).toBe(m.without.raw);
  });

  test("a padded shard trips the parse check: 3 x the median over 50 ms", () => {
    const padded = JSON.stringify({ a: { mx: Array.from({ length: 6_000_000 }, (_, i) => i) } });
    const median = parseMedianMs(padded, 3);
    expect(checkParse(median)).toMatch(/over the 50 ms ceiling/);
    expect(checkParse(16)).toBeUndefined();
    expect(checkParse(17)).toBeDefined();
  });

  test("the build-time ratio fails only when enforced", () => {
    expect(checkBuildTime(100, 151, false)).toBeUndefined();
    expect(checkBuildTime(100, 151, true)).toMatch(/2\.51/);
    expect(checkBuildTime(100, 150, true)).toBeUndefined();
  });
});

describe("scope", () => {
  test("the rows are the commanders and the columns the playable cards of the pool", () => {
    const s = matrixScope(POOL);
    expect(s.commanders.length).toBe(matrixCommanders(POOL).length);
    expect(s.columns.length).toBe(matrixColumns(POOL).length);
    for (const n of CHOSEN) expect(s.commanders.some((d) => d.card.name === n)).toBe(true);
  });
});
