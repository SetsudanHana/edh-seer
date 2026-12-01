import { describe, expect, test } from "vitest";
import { loadHierarchy } from "./hierarchy.js";
import { matrixFile, matrixOracle, matrixCommanders, matrixRow } from "./matrix-oracle.js";
import { buildPartnerArtifact, partnerShardOf, reachIdentitiesOf, type CardPageRecord } from "./partners-core.js";
import { StaticLookup } from "./static-lookup.js";
import { actualIdentity, assembleMatrix, type CommanderSide, attachMatrix, decodeMx, decodeMxcFor, matrixScope, readCardCells, readRows, rowsInThread, type MatrixGroup } from "./matrix-store.js";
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
    const blue = withColour("U").filter((n) => n !== ALPHINAUD && cellsOf(ALISAIE).includes(n));
    expect(blue.length).toBeGreaterThan(0);
    const cell = readCardCells(rec(blue[0]!).mxc, at.get(blue[0]!)!, idOf(blue[0]!), ["W", "U"], [at.get(ALISAIE)!, at.get(ALPHINAUD)!], store.tags);
    expect(cell[0]).not.toBeNull();
    // the card is outside own W alone, so the own-identity view of the same card is empty
    expect(readCardCells(rec(blue[0]!).mxc, at.get(blue[0]!)!, idOf(blue[0]!), ["W"], [at.get(ALISAIE)!], store.tags)).toEqual([null]);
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
      const ownRow = matrixRow(d, scope.columns, H, [d.card.colorIdentity ?? []]);
      const union = matrixRow(d, scope.columns, H, reachIdentitiesOf(d, scope.commanders));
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

/** Identities as sorted-letter strings, so a test names them in the order a human reads. */
const norm = (ids: readonly (readonly string[])[]): string[] => ids.map((i) => [...i].sort().join("")).sort();
const cmdOf = (n: string): DeckCard => matrixCommanders(POOL).find((x) => x.card.name === n)!;
const identitiesOfName = (n: string): string[] => norm(reachIdentitiesOf(cmdOf(n), matrixCommanders(POOL)));

describe("the reach is a list of IDENTITIES, with literal expectations", () => {
  test("fixture texts the expectations lean on (read from the corpus)", () => {
    const text = (n: string): string => POOL.find((d) => d.card.name === n)!.card.oracleText ?? "";
    expect(text("Clara Oswald")).toContain("Doctor's companion");
    expect(text("Clara Oswald")).toContain("choose a color before the game begins");
    expect(text("The Prismatic Piper")).toContain("choose a color before the game begins");
    expect(text("The Prismatic Piper")).toContain("Partner (");
    expect(text("Karlach, Fury of Avernus")).toContain("Choose a Background");
    expect(POOL.find((d) => d.card.name === "Dungeon Delver")!.card.typeLine).toContain("Background");
    expect(POOL.find((d) => d.card.name === "Noble Heritage")!.card.typeLine).toContain("Background");
    expect(text("Faceless One")).toContain("choose a color before the game begins");
  });

  test("The Tenth Doctor (R,U) reaches RU, and RU plus ONE chosen colour (Clara): never a 4- or 5-colour identity", () => {
    expect(identitiesOfName("The Tenth Doctor")).toEqual(["BRU", "GRU", "RU", "RUW"]);
  });

  test("Clara Oswald chooses a colour, alone or beside the Tenth Doctor", () => {
    expect(identitiesOfName(CLARA)).toEqual(["", "B", "BRU", "G", "GRU", "R", "RU", "RUW", "U", "W"]);
  });

  test("a Background pair: Karlach (R, Choose a Background) reaches R, a Background's colour, or Faceless One's chosen colour", () => {
    expect(identitiesOfName("Karlach, Fury of Avernus")).toEqual(["BR", "GR", "R", "RU", "RW"]);
  });

  test("a chooser: The Prismatic Piper (colourless, chooses, Partner) reaches each single colour and colourless", () => {
    expect(identitiesOfName("The Prismatic Piper")).toEqual(["", "B", "G", "R", "U", "W"]);
  });

  test("The Tenth Doctor's row has no cell for a 4- or 5-colour card, nor for a 3-colour card outside RU plus one colour; a 3-colour RU+X card is kept", () => {
    const d = cmdOf("The Tenth Doctor");
    const row = matrixRow(d, scope.columns, H, reachIdentitiesOf(d, matrixCommanders(POOL)));
    const names = row.cells.map((c) => c[0]);
    expect(names).toContain("Abaddon the Despoiler"); // B,R,U
    expect(names).toContain("Avalanche Tusker"); // G,R,U
    for (const n of ["Breya, Etherium Shaper", "Ashling, the Limitless", "Abzan Devotee"]) expect(names).not.toContain(n);
    // the pair-wide check on every cell: inside RU plus at most one colour
    for (const n of names) expect(idOf(n).filter((c) => c !== "R" && c !== "U").length).toBeLessThanOrEqual(1);
    // the same holds for what the build stored
    expect(cellsOf("The Tenth Doctor")).toEqual(names);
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
  files.set("/name-index.json", { types: [], subtypes: [], keywords: [], pairTags: store.tags, pairTagCells: store.tagCells, similarChips: [], cards: art.index });
  for (const [name, shard] of art.shards) files.set(`/partners/${name}.json`, shard);
  // a commander-banned PAGE-ONLY record: in a shard, never in the name index
  const bannedSlug = "banned-page-only";
  const bannedShard = partnerShardOf(bannedSlug);
  files.set(`/partners/${bannedShard}.json`, { ...((files.get(`/partners/${bannedShard}.json`) as object | undefined) ?? {}), [bannedSlug]: { banned: true, identity: [], commander: false } });
  const fake = (async (url: string) => {
    const path = url.replace("https://x.test", "");
    return files.has(path) ? { ok: true, json: async () => files.get(path) } : { ok: false, json: async () => null };
  }) as unknown as typeof fetch;
  const lookup = new StaticLookup("https://x.test", fake);
  const slugOf = (n: string): string => art.index[at.get(n)!]!.slug;
  const TENTH = "The Tenth Doctor";

  test("matrixRows reads one commander under its own identity and a pair under the pair's, parts kept apart", async () => {
    const own = await lookup.matrixRows([slugOf(ALISAIE)]);
    const pair = await lookup.matrixRows([slugOf(ALISAIE), slugOf(ALPHINAUD)]);
    expect(own!.every((r) => idOf(r.card).every((c) => c === "W"))).toBe(true);
    expect(pair!.some((r) => idOf(r.card).includes("U"))).toBe(true);
    expect(pair!.every((r) => r.parts.length === 2)).toBe(true);
    expect(own!.map((r) => [r.card, r.parts[0]])).toEqual(pair!.filter((r) => r.parts[0] && idOf(r.card).every((c) => c === "W")).map((r) => [r.card, r.parts[0]]));
  });

  test("a chosen colour is read when a commander chooses, and the pair's identity then holds it", async () => {
    const g = await lookup.matrixRows([slugOf(CLARA)], "G");
    expect(g!.length).toBeGreaterThan(0);
    for (const r of g!) expect(idOf(r.card).every((c) => c === "G")).toBe(true);
    const doctor = await lookup.matrixRows([slugOf(TENTH), slugOf(CLARA)], "G");
    expect(doctor!.some((r) => idOf(r.card).includes("G"))).toBe(true);
    for (const r of doctor!) expect(idOf(r.card).every((c) => ["R", "U", "G"].includes(c))).toBe(true);
    // EITHER ORDER: the chooser may be asked first or second, and the colour still lands.
    const reversed = await lookup.matrixRows([slugOf(CLARA), slugOf(TENTH)], "G");
    expect(reversed!.map((r) => [r.card, r.parts[1], r.parts[0]])).toEqual(doctor!.map((r) => [r.card, r.parts[0], r.parts[1]]));
    const green = doctor!.find((r) => idOf(r.card).includes("G") && r.parts[0])!.card;
    const a = await lookup.cardMatrix(slugOf(green), [slugOf(TENTH), slugOf(CLARA)], "G");
    const b = await lookup.cardMatrix(slugOf(green), [slugOf(CLARA), slugOf(TENTH)], "G");
    expect(a![0]).not.toBeNull();
    expect(b).toEqual([a![1], a![0]]);
  });

  test("an artifact built before the matrix answers null, not \"no cell\"", async () => {
    const old = new Map(files);
    const body = old.get("/name-index.json") as Record<string, unknown>;
    old.set("/name-index.json", { ...body, pairTagCells: undefined });
    const f = (async (url: string) => {
      const path = url.replace("https://x.test", "");
      return old.has(path) ? { ok: true, json: async () => old.get(path) } : { ok: false, json: async () => null };
    }) as unknown as typeof fetch;
    const pre = new StaticLookup("https://x.test", f);
    expect(await pre.matrixRows([slugOf(ALISAIE)])).toBeNull();
    const blue = withColour("U").find((n) => n !== ALPHINAUD && cellsOf(ALISAIE).includes(n))!;
    expect(await pre.cardMatrix(slugOf(blue), [slugOf(ALISAIE), slugOf(ALPHINAUD)])).toBeNull();
  });

  test("matrixRows REJECTS rather than widens", async () => {
    expect(await lookup.matrixRows([slugOf(ALISAIE)], "U")).toBeNull(); // neither commander chooses a colour
    expect(await lookup.matrixRows([slugOf(ALISAIE), slugOf(TENTH)])).toBeNull(); // not a licensed pair
    expect(await lookup.matrixRows([slugOf(CLARA)], "g")).toBeNull(); // not one of WUBRG
    expect(await lookup.matrixRows([slugOf(CLARA)], "X")).toBeNull();
    expect(await lookup.matrixRows(["no-such-slug"])).toBeNull();
    const plain = withColour("W").find((n) => !cmdOf2(n))!;
    expect(await lookup.matrixRows([slugOf(plain)])).toBeNull(); // a card, not a commander
    expect(await lookup.matrixRows([slugOf(ALISAIE), slugOf(ALPHINAUD), slugOf(CLARA)])).toBeNull(); // three commanders
    expect(await lookup.matrixRows([])).toBeNull();
  });

  test("cardMatrix reads a card's mxc for the commanders asked, and nothing for a card outside the identity", async () => {
    const blue = withColour("U").find((n) => n !== ALPHINAUD && cellsOf(ALISAIE).includes(n))!;
    const parts = await lookup.cardMatrix(slugOf(blue), [slugOf(ALISAIE), slugOf(ALPHINAUD)]);
    expect(parts![0]).not.toBeNull();
    expect(await lookup.cardMatrix(slugOf(blue), [slugOf(ALISAIE)])).toEqual([null]);
  });

  test("cardMatrix REJECTS: the same illegal asks as matrixRows, a non-commander among the commanders, and a card with no mxc column", async () => {
    const blue = withColour("U").find((n) => n !== ALPHINAUD && cellsOf(ALISAIE).includes(n))!;
    expect(await lookup.cardMatrix(slugOf(blue), [slugOf(ALISAIE)], "U")).toBeNull();
    expect(await lookup.cardMatrix(slugOf(blue), [slugOf(ALISAIE), slugOf(TENTH)])).toBeNull();
    expect(await lookup.cardMatrix(slugOf(blue), [slugOf(CLARA)], "g")).toBeNull();
    expect(await lookup.cardMatrix(slugOf(blue), ["no-such-slug"])).toBeNull();
    const plain = withColour("W").find((n) => !cmdOf2(n))!;
    expect(await lookup.cardMatrix(slugOf(blue), [slugOf(plain)])).toBeNull(); // asked commander is no commander
    expect(await lookup.cardMatrix("no-such-slug", [slugOf(ALISAIE)])).toBeNull(); // not substantive
    expect(await lookup.cardMatrix(bannedSlug, [slugOf(ALISAIE)])).toBeNull(); // commander-banned page-only record
  });

  test("a commander that is itself the asked card gets no part, and the card is dropped for the pair as readRows drops it", () => {
    const g: MatrixGroup[] = [[[0], [], 1, 1]]; // positions 1 and 2 hold the cell
    expect(readCardCells(g, 1, ["W"], ["W", "U"], [1, 2], ["x"])).toEqual([null, null]);
    expect(readCardCells(g, 3, ["W"], ["W", "U"], [1, 2], ["x"])).toEqual([{ f: ["x"], r: [] }, { f: ["x"], r: [] }]);
  });

  test("actualIdentity: own, plus a licensed partner's, plus a colour only a chooser may take; null otherwise", () => {
    const side = (name: string): CommanderSide => {
      const r = rec(name);
      return { slug: slugOf(name), identity: idOf(name), commander: true, ...(r.choosesColour ? { choosesColour: true } : {}), pairsWith: (r.pairsWith ?? []).map((p) => ({ slug: p.slug, ...(p.choosesColour ? { choosesColour: true } : {}) })) };
    };
    expect(actualIdentity([side(ALISAIE), side(ALPHINAUD)])).toEqual(["W", "U"]);
    expect(actualIdentity([side(CLARA)], "G")).toEqual(["G"]);
    expect(actualIdentity([side(TENTH), side(CLARA)], "B")).toEqual(["U", "B", "R"]);
    expect(actualIdentity([side(CLARA), side(TENTH)], "B")?.slice().sort()).toEqual(["B", "R", "U"]);
    expect(actualIdentity([side(TENTH)], "B")).toBeNull();
    expect(actualIdentity([side(ALISAIE), side(TENTH)])).toBeNull();
    expect(actualIdentity([{ ...side(ALISAIE), commander: false }])).toBeNull();
    expect(actualIdentity([side(CLARA)], "g")).toBeNull();
    expect(actualIdentity([])).toBeNull();
  });
});
const cmdOf2 = (n: string): boolean => art.index[at.get(n)!]!.commander;
