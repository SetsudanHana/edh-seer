import { describe, expect, test } from "vitest";
import { loadHierarchy } from "./hierarchy.js";
import { matrixFile, matrixOracle, matrixCommanders, matrixRow } from "./matrix-oracle.js";
import { buildPartnerArtifact, partnerShardOf, reachKeysOf, unionIdentityOf, type CardPageRecord } from "./partners-core.js";
import { StaticLookup } from "./static-lookup.js";
import { actualIdentity, assembleMatrix, attachMatrix, decodeMx, decodeMxcFor, matrixScope, readCardCells, readRows, rowsInThread, type MatrixGroup } from "./matrix-store.js";
import fixture from "./fixtures/matrix-union.fixture.json" with { type: "json" };
import type { DeckCard } from "./types.js";

/** THE UNION ROW (#1906). The fixture is stored rows (`cards` + `cardTagsDerived`, 2026-12-01): Alisaie Leveilleur (W) and Alphinaud Leveilleur (U), each
 *  printing "Partner with <the other>"; Clara Oswald (colourless) printing "Doctor's companion" and "choose a color before the game begins"; The Tenth Doctor
 *  (R,U), a Time Lord Doctor; and, per commander, the first four cards of each single colour (and colourless) that have a reason with it. */
const POOL = fixture.cards as unknown as DeckCard[];
const H = loadHierarchy();
const idOf = (n: string): string[] => POOL.find((d) => d.card.name === n)!.card.colorIdentity ?? [];
const withColour = (c: string): string[] => POOL.filter((d) => idOf(d.card.name).join("") === c).map((d) => d.card.name);

const art = buildPartnerArtifact(POOL, H);
const scope = matrixScope(POOL);
const at = new Map(art.index.map((e, i) => [e.name, i] as const));
const store = assembleMatrix(rowsInThread(scope.commanders, scope.columns, H, (n) => at.get(n)!), art.pairTagNames);
attachMatrix(store, art.index, (e) => art.shards.get(partnerShardOf(e.slug))?.[e.slug]);
const rec = (name: string): CardPageRecord => art.shards.get(partnerShardOf(art.index[at.get(name)!]!.slug))![art.index[at.get(name)!]!.slug]!;
const nameAt = (p: number): string => art.index[p]!.name;
const cellsOf = (name: string): string[] => decodeMx(rec(name).mx, store.tags, nameAt).map((c) => c[0]);
const mxc = (): Map<number, readonly MatrixGroup[]> => {
  const m = new Map<number, readonly MatrixGroup[]>();
  art.index.forEach((_, i) => { const g = rec(nameAt(i)).mxc; if (g) m.set(i, g); });
  return m;
};
const ALISAIE = "Alisaie Leveilleur", ALPHINAUD = "Alphinaud Leveilleur", CLARA = "Clara Oswald";

describe("the one union row per commander", () => {
  test("the fixture means what the tests lean on: Alisaie is W and Alphinaud is U, each printing Partner with the other", () => {
    expect(idOf(ALISAIE)).toEqual(["W"]);
    expect(idOf(ALPHINAUD)).toEqual(["U"]);
    expect(withColour("U").length).toBeGreaterThan(4);
    expect(withColour("B").length).toBeGreaterThan(4);
  });

  test("a card inside the partner's colours but outside the commander's own appears in the row, and the own-identity filter removes it", () => {
    const blue = withColour("U").filter((n) => n !== ALPHINAUD);
    const inRow = cellsOf(ALISAIE).filter((n) => blue.includes(n));
    expect(inRow.length).toBeGreaterThan(0); // red before #1906: the row stopped at W
    const table = art.index.map((e) => ({ name: e.name, identity: e.identity }));
    const own = readRows([{ pos: at.get(ALISAIE)!, mx: rec(ALISAIE).mx }], store.tags, table, ["W"]).map((r) => r.card);
    for (const n of inRow) expect(own).not.toContain(n);
    const withPartner = readRows([{ pos: at.get(ALISAIE)!, mx: rec(ALISAIE).mx }], store.tags, table, ["W", "U"]).map((r) => r.card);
    for (const n of inRow) expect(withPartner).toContain(n);
  });

  test("a card outside the union is absent in every view: the row, and the card's own mxc", () => {
    const outside = [...withColour("B"), ...withColour("R"), ...withColour("G")];
    expect(outside.length).toBeGreaterThan(12);
    for (const who of [ALISAIE, ALPHINAUD]) {
      for (const n of cellsOf(who)) expect(outside).not.toContain(n);
      for (const n of outside) {
        const groups = rec(n).mxc ?? [];
        expect(decodeMxcFor(at.get(who)!, new Map([[at.get(n)!, groups]]), store.tags, nameAt)).toEqual([]);
      }
    }
  });

  test("the mxc view keeps the commander's point of view and covers the union: a blue card's mxc names Alisaie, and the re-assembled row equals mx", () => {
    const table = art.index.map((e) => ({ name: e.name, identity: e.identity }));
    const blue = withColour("U").filter((n) => cellsOf(ALISAIE).includes(n));
    expect(blue.length).toBeGreaterThan(0);
    const cell = readCardCells(rec(blue[0]!).mxc, idOf(blue[0]!), ["W", "U"], [at.get(ALISAIE)!, at.get(ALPHINAUD)!], store.tags);
    expect(cell[0]).not.toBeNull();
    // the card is outside own W alone, so the own-identity view of the same card is empty
    expect(readCardCells(rec(blue[0]!).mxc, idOf(blue[0]!), ["W"], [at.get(ALISAIE)!], store.tags)).toEqual([null]);
    for (const who of [ALISAIE, ALPHINAUD, CLARA]) {
      expect(decodeMxcFor(at.get(who)!, mxc(), store.tags, nameAt)).toEqual(decodeMx(rec(who).mx, store.tags, nameAt));
    }
    expect(table.length).toBe(art.index.length);
  });

  test("a ?with= pair returns both cells, not a merged list: count(A, x) and count(B, x) are separate parts", () => {
    const table = art.index.map((e) => ({ name: e.name, identity: e.identity }));
    const sides = [{ pos: at.get(ALISAIE)!, mx: rec(ALISAIE).mx }, { pos: at.get(ALPHINAUD)!, mx: rec(ALPHINAUD).mx }];
    const rows = readRows(sides, store.tags, table, ["W", "U"]);
    expect(rows.every((r) => r.parts.length === 2)).toBe(true);
    expect(rows.every((r) => idOf(r.card).every((c) => c === "W" || c === "U"))).toBe(true);
    // neither commander is a card of the pair's deck
    expect(rows.map((r) => r.card)).not.toContain(ALISAIE);
    expect(rows.map((r) => r.card)).not.toContain(ALPHINAUD);
    const both = rows.filter((r) => r.parts[0] && r.parts[1]);
    const onlyA = rows.filter((r) => r.parts[0] && !r.parts[1]);
    expect(both.length + onlyA.length).toBeGreaterThan(0);
    const aOnly = decodeMx(rec(ALISAIE).mx, store.tags, nameAt).filter((c) => idOf(c[0]).every((x) => x === "W" || x === "U") && c[0] !== ALPHINAUD);
    expect(rows.filter((r) => r.parts[0]).map((r) => [r.card, r.parts[0]!.f, r.parts[0]!.r])).toEqual(aOnly);
  });
});

describe("own-identity cells are unchanged", () => {
  test("the union row filtered to own identity is the row #1901 built from the commander's own identity, and ownCells counts exactly those", () => {
    const rows = rowsInThread(scope.commanders, scope.columns, H, (n) => at.get(n)!);
    for (const n of [ALISAIE, ALPHINAUD, CLARA, "The Tenth Doctor"]) {
      const d = scope.commanders.find((x) => x.card.name === n)!;
      const ownRow = matrixRow(d, scope.columns, H, d.card.colorIdentity ?? []);
      const union = matrixRow(d, scope.columns, H, unionIdentityOf(d, scope.commanders));
      expect(union.cells.filter((_, i) => union.inOwn[i])).toEqual(ownRow.cells);
      expect(union.cells.length).toBeGreaterThanOrEqual(ownRow.cells.length);
      expect(rows.find((r) => r.c === at.get(n))!.ownCells).toBe(ownRow.cells.length);
    }
  });
});

describe("a &color= commander: the chosen colour's card appears only under that colour", () => {
  test("Clara's row holds every colour; the reader keeps one", () => {
    const table = art.index.map((e) => ({ name: e.name, identity: e.identity }));
    const all = cellsOf(CLARA);
    for (const c of ["W", "U", "B", "R", "G"]) expect(all.some((n) => idOf(n).join("") === c)).toBe(true);
    for (const c of ["W", "U", "B", "R", "G"]) {
      const view = readRows([{ pos: at.get(CLARA)!, mx: rec(CLARA).mx }], store.tags, table, [c]).map((r) => r.card);
      expect(view.some((n) => idOf(n).join("") === c)).toBe(true);
      for (const n of view) expect(idOf(n).every((x) => x === c)).toBe(true);
      for (const other of ["W", "U", "B", "R", "G"].filter((x) => x !== c)) expect(view.some((n) => idOf(n).join("") === other)).toBe(false);
    }
    // no choice at all: colourless cards only
    for (const n of readRows([{ pos: at.get(CLARA)!, mx: rec(CLARA).mx }], store.tags, table, []).map((r) => r.card)) expect(idOf(n)).toEqual([]);
  });
});

describe("the reach is one function", () => {
  test("reachKeysOf is what commanderPartnersBy is keyed by, and unionIdentityOf is its union", () => {
    const cmd = matrixCommanders(POOL);
    for (const n of [ALISAIE, ALPHINAUD, CLARA, "The Tenth Doctor"]) {
      const d = cmd.find((x) => x.card.name === n)!;
      const by = Object.keys(rec(n).commanderPartnersBy ?? {}).sort();
      const pairs = (rec(n).pairsWith ?? []).map((p) => ({ identity: p.identity, choosesColour: p.choosesColour === true }));
      const self = /choose a colou?r before the game begins/i.test(d.card.oracleText ?? "");
      expect([...reachKeysOf(d.card.colorIdentity ?? [], self, pairs)].sort()).toEqual(by);
      const u = unionIdentityOf(d, cmd);
      for (const k of by) for (const c of k === "C" ? "" : k) expect(u).toContain(c);
      for (const c of d.card.colorIdentity ?? []) expect(u).toContain(c);
    }
    expect(unionIdentityOf(cmd.find((d) => d.card.name === ALISAIE)!, cmd)).toEqual(["W", "U"].sort((a, b) => "WUBRG".indexOf(a) - "WUBRG".indexOf(b)));
    expect(unionIdentityOf(cmd.find((d) => d.card.name === CLARA)!, cmd)).toEqual(["W", "U", "B", "R", "G"]);
  });

  test("the oracle takes the union too: matrixOracle for Alisaie equals the decoded mx, byte for byte", () => {
    const cmd = matrixCommanders(POOL).filter((d) => [ALISAIE, ALPHINAUD, CLARA].includes(d.card.name));
    const oracle = matrixFile(matrixOracle(cmd, POOL, H));
    const built = cmd.map((d) => JSON.stringify({ c: d.card.name, cells: decodeMx(rec(d.card.name).mx, store.tags, nameAt) })).join("\n");
    expect(built).toBe(oracle);
  });
});

describe("StaticLookup loads the shards and calls the readers", () => {
  const files = new Map<string, unknown>();
  files.set("/name-index.json", { types: [], subtypes: [], keywords: [], pairTags: store.tags, similarChips: [], cards: art.index });
  for (const [name, shard] of art.shards) files.set(`/partners/${name}.json`, shard);
  const fake = (async (url: string) => {
    const path = url.replace("https://x.test", "");
    return files.has(path) ? { ok: true, json: async () => files.get(path) } : { ok: false, json: async () => null };
  }) as unknown as typeof fetch;
  const lookup = new StaticLookup("https://x.test", fake);
  const slugOf = (n: string): string => art.index[at.get(n)!]!.slug;

  test("matrixRows reads one commander under its own identity and a pair under the pair's, parts kept apart", async () => {
    const own = await lookup.matrixRows([slugOf(ALISAIE)], actualIdentity([idOf(ALISAIE)]));
    const pair = await lookup.matrixRows([slugOf(ALISAIE), slugOf(ALPHINAUD)], actualIdentity([idOf(ALISAIE), idOf(ALPHINAUD)]));
    expect(own!.every((r) => idOf(r.card).every((c) => c === "W"))).toBe(true);
    expect(pair!.some((r) => idOf(r.card).includes("U"))).toBe(true);
    expect(pair!.every((r) => r.parts.length === 2)).toBe(true);
    // the own-identity cells are the same cells inside the pair's answer
    expect(own!.map((r) => [r.card, r.parts[0]])).toEqual(pair!.filter((r) => r.parts[0] && idOf(r.card).every((c) => c === "W")).map((r) => [r.card, r.parts[0]]));
  });

  test("cardMatrix reads a card's mxc for the commanders asked, and nothing for a card outside the identity", async () => {
    const blue = withColour("U").find((n) => cellsOf(ALISAIE).includes(n))!;
    const pairIdentity = actualIdentity([idOf(ALISAIE), idOf(ALPHINAUD)]);
    const asked = [slugOf(ALISAIE), slugOf(ALPHINAUD)];
    const parts = await lookup.cardMatrix(slugOf(blue), asked, pairIdentity);
    expect(parts![0]).not.toBeNull();
    expect(await lookup.cardMatrix(slugOf(blue), [slugOf(ALISAIE)], actualIdentity([idOf(ALISAIE)]))).toEqual([null]);
    expect(await lookup.matrixRows(["no-such-slug"], ["W"])).toBeNull();
  });

  test("actualIdentity: own, own plus a partner, plus the chosen colour, in WUBRG order", () => {
    expect(actualIdentity([["U"], ["W"]])).toEqual(["W", "U"]);
    expect(actualIdentity([[]], "G")).toEqual(["G"]);
    expect(actualIdentity([["R", "U"], []], "B")).toEqual(["U", "B", "R"]);
  });
});
