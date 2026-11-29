// @vitest-environment node
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "vitest";
import { decodeAbilityRows } from "./lib/search/ability-rows.js";
import { decodeGroup, type Catalogue } from "./lib/search/catalogue.js";
import { evaluate, type EvalContext } from "./lib/search/evaluate.js";
import { buildIdentityView, buildNumberViews, buildTypeViews } from "./lib/search/type-views.js";
import type { Column } from "./lib/search/walk.js";

const SCRIPT = join(import.meta.dirname, "../../scripts/build-search.mts");
const REGISTRY = join(import.meta.dirname, "../../scripts/search-registry.json");

/** A tiny static-out: 6 cards. Row 0 changeling, 1 Borg, 2 three-type WUG, 3 two-type (null tags), 4 a land with no record,
 *  5 a DFC whose t is creature+land but whose FRONT is only a creature. */
function fakeStatic(): string {
  const root = mkdtempSync(join(tmpdir(), "search-build-"));
  const v = join(root, "v-t");
  mkdirSync(join(v, "cards"), { recursive: true });
  writeFileSync(join(root, "manifest.json"), JSON.stringify({ version: "v-t", deriveVersion: 9, precons: "p-keep" }));
  const row = (name: string, t: number[], s: number[], extra: object = {}) => ({ slug: name.toLowerCase(), name, identity: ["W", "U"], t, s, ...extra });
  writeFileSync(join(v, "name-index.json"), JSON.stringify({
    types: ["creature", "land"], subtypes: ["borg", "elf", "human", "wizard", "forest"], keywords: ["changeling"],
    cards: [
      row("Shifty", [0], [0, 1, 2, 3], { k: [0], pow: 1, tou: 1 }),
      row("Cube", [0], [0, 1]),
      row("Trio", [0], [1, 2, 3], { identity: ["W", "U", "G"], pow: 2, tou: 2 }),
      row("Duo", [0], [1, 2]),
      row("Wood", [1], [4], { identity: [] }),
      row("Umara", [0, 1], []),
    ],
  }));
  const entry = (name: string, tags: unknown) => ({ card: { name, edhrecRank: 1 }, tags });
  writeFileSync(join(v, "cards", "0000.json"), JSON.stringify({
    shifty: entry("Shifty", { clauseSource: "grammar", characteristics: { faces: [{ types: ["creature"] }] } }),
    cube: entry("Cube", { clauseSource: "model" }),
    trio: entry("Trio", { clauseSource: "grammar" }),
    "trio alias": entry("Trio", { clauseSource: "grammar" }),
    duo: entry("Duo", null),
    umara: entry("Umara", { clauseSource: "grammar", characteristics: { faces: [{ types: ["creature"] }, { types: ["land"] }] } }),
  }));
  return root;
}
// `node --import tsx`, not `npx tsx`: npx resolves the bin and tsx then re-spawns node, so every build paid two process starts (#1398, #1449).
const run = (args: string[]) => spawnSync(process.execPath, ["--import", "tsx", SCRIPT, ...args], { encoding: "utf8", cwd: join(import.meta.dirname, "../../../..") });
const manifest = (root: string) => JSON.parse(readFileSync(join(root, "manifest.json"), "utf8"));

test("build promotes search/s-<hash>, keeps the other manifest keys, and --verify answers the acceptance query", () => {
  const root = fakeStatic();
  const r = run(["--static", root, "--creatures", "borg,elf,human,wizard", "--lands", "forest"]);
  expect(r.status, r.stderr + r.stdout).toBe(0);
  const m = manifest(root);
  expect(m.precons).toBe("p-keep");
  expect(m.search).toMatch(/^s-[0-9a-f]{12}$/);
  const dir = join(root, "v-t", "search", m.search);
  expect(readdirSync(dir).sort()).toEqual(["abilityRows.json", "catalogue.json", "faces.json", "read.json"]);
  const cat = JSON.parse(readFileSync(join(dir, "catalogue.json"), "utf8"));
  expect(cat).toMatchObject({ formatVersion: 1, version: "v-t", deriveVersion: 9 });
  expect(cat.groups.read.bytes).toBeGreaterThan(0);
  expect(cat.groups.read.gzipBytes).toBeGreaterThan(0);
  expect(cat.groups.types.file).toBeNull();
  expect(cat.namedLists.creature.values).toEqual(["borg", "elf", "human", "wizard"]);
  const read = cat.groups.read.fields.find((f: { id: string }) => f.id === "read");
  expect(read.values).toEqual([{ v: "grammar", n: 3 }, { v: "model", n: 1 }, { v: "no-record", n: 1 }, { v: "unread", n: 1 }]);
  expect(r.stdout).toMatch(/no record: Wood/);
  expect(cat.groups.faces.gzipBytes).toBeGreaterThan(0);
  const v = run(["--static", root, "--verify"]);
  expect(v.status, v.stderr + v.stdout).toBe(0);
  expect(v.stdout).toMatch(/results: 1\b/);
  expect(v.stdout).toMatch(/Trio/);
  expect(v.stdout).toMatch(/changelings in result: 0/);
  expect(v.stdout).toMatch(/everyCreatureType: 1 \(keyword changeling: 1\)/);
});

test("a rebuild removes the older s-* directory and a second identical build keeps the same hash", () => {
  const root = fakeStatic();
  const args = ["--static", root, "--creatures", "borg,elf,human,wizard", "--lands", "forest"];
  run(args);
  const first = manifest(root).search;
  mkdirSync(join(root, "v-t", "search", "s-old"), { recursive: true });
  run(args);
  expect(manifest(root).search).toBe(first);
  expect(readdirSync(join(root, "v-t", "search"))).toEqual([first]);
});

test("a budget breach exits non-zero and promotes nothing", () => {
  const root = fakeStatic();
  const reg = JSON.parse(readFileSync(REGISTRY, "utf8"));
  reg.budgets.read = 1;
  const regPath = join(root, "tight.json");
  writeFileSync(regPath, JSON.stringify(reg));
  const r = run(["--static", root, "--registry", regPath, "--creatures", "borg", "--lands", "forest"]);
  expect(r.status).not.toBe(0);
  expect(r.stderr).toMatch(/budget/i);
  expect(manifest(root).search).toBeUndefined();
  expect(existsSync(join(root, "v-t", "search", ".staging"))).toBe(false);
});

/** What a client does: the name-index views plus the fetched group files, through the catalogue. */
function clientColumns(root: string): EvalContext {
  const m = manifest(root);
  const dir = join(root, "v-t", "search", m.search);
  const cat = JSON.parse(readFileSync(join(dir, "catalogue.json"), "utf8")) as Catalogue;
  const index = JSON.parse(readFileSync(join(root, "v-t", "name-index.json"), "utf8"));
  const columns = new Map<string, Column>();
  for (const c of [...buildTypeViews(index, { creatureList: cat.namedLists["creature"]!.values }), ...buildNumberViews(index.cards), buildIdentityView(index.cards)]) columns.set(c.path, c);
  columns.delete("tFront"); // the index carries no face data: tFront comes only from the faces group
  for (const g of Object.values(cat.groups)) {
    if (!g.file) continue;
    for (const c of decodeGroup(g, JSON.parse(readFileSync(join(dir, g.file), "utf8")))) columns.set(c.path, c);
  }
  return { rowCount: index.cards.length, columns, namedLists: cat.namedLists };
}

test("tFront from the BUILT artifact: a DFC whose front lacks a type in t does not match it", () => {
  const root = fakeStatic();
  expect(run(["--static", root, "--creatures", "borg,elf,human,wizard", "--lands", "forest"]).status).toBe(0);
  const ctx = clientColumns(root);
  expect(evaluate({ field: "tFront", op: "has", value: "land" }, ctx)).toEqual({ ok: true, rows: [4] });
  expect(evaluate({ field: "t", op: "has", value: "land" }, ctx)).toEqual({ ok: true, rows: [4, 5] });
  expect(evaluate({ field: "tFront", op: "has", value: "creature" }, ctx)).toEqual({ ok: true, rows: [0, 1, 2, 3, 5] });
  const cat = JSON.parse(readFileSync(join(root, "v-t", "search", manifest(root).search, "catalogue.json"), "utf8")) as Catalogue;
  const f = cat.groups["faces"]!.fields.find((x) => x.id === "tFront")!;
  expect(f.fallback).toBe("t");
  expect(f.values).toEqual([{ v: "creature", n: 5 }, { v: "land", n: 1 }]);
});

function withRegistry(root: string, edit: (reg: any) => void): string[] {
  const reg = JSON.parse(readFileSync(REGISTRY, "utf8"));
  edit(reg);
  const p = join(root, "edited.json");
  writeFileSync(p, JSON.stringify(reg));
  return ["--registry", p, "--creatures", "borg", "--lands", "forest"];
}

test("a budget that names no group fails the build, and promotes nothing", () => {
  const root = fakeStatic();
  const r = run(["--static", root, ...withRegistry(root, (g) => { g.budgets.nonesuch = 10_000; })]);
  expect(r.status).not.toBe(0);
  expect(r.stderr).toMatch(/budget.*nonesuch.*no group/i);
  expect(manifest(root).search).toBeUndefined();
});

test("a group with a file and no budget fails the build, and promotes nothing", () => {
  const root = fakeStatic();
  const r = run(["--static", root, ...withRegistry(root, (g) => { delete g.budgets.faces; })]);
  expect(r.status).not.toBe(0);
  expect(r.stderr).toMatch(/faces.*no budget/i);
  expect(manifest(root).search).toBeUndefined();
});

test("--check passes on a clean registry and names a stale per-path entry; it promotes nothing", () => {
  const root = fakeStatic();
  // the tiny fixture builds no grammar, roles or answers, so the labels that name those are not stale here, just absent from it
  const ok = run(["--static", root, "--check", ...withRegistry(root, (g) => { for (const k of Object.keys(g.fields)) if (k.startsWith("tags.abilities.") || ["r", "a", "n", "unknownTriggers", "is", "partner"].includes(k)) delete g.fields[k]; })]);
  expect(ok.status, ok.stderr + ok.stdout).toBe(0);
  const bad = run(["--static", root, "--check", ...withRegistry(root, (g) => { g.fields["tags.gone"] = { label: "Gone" }; })]);
  expect(bad.status).not.toBe(0);
  expect(bad.stderr).toMatch(/stale.*tags\.gone/i);
  expect(manifest(root).search).toBeUndefined();
});

// #1785: the payoff field `cares`, built from the grammar's distinct-type fields. Production documents and stored clauses (DERIVE 593 tree, 2026-11-24), derived HERE with the real engine so the fixture cannot go stale.
import fx from "./fixtures/payoff-1785.fixtures.json" with { type: "json" };
import { deriveCardTags, deriveInputOf, grammarClauseRecords, type ClauseRecord } from "@edh-seer/tagger";

type Fx = { source: Record<string, unknown>; canonical?: ClauseRecord[] };
const PAYOFF_NAMES = Object.keys(fx);
function payoffStatic(withDerived: boolean): string {
  const root = mkdtempSync(join(tmpdir(), "search-payoff-"));
  const v = join(root, "v-t");
  mkdirSync(join(v, "cards"), { recursive: true });
  writeFileSync(join(root, "manifest.json"), JSON.stringify({ version: "v-t", deriveVersion: 594 }));
  writeFileSync(join(v, "name-index.json"), JSON.stringify({
    types: ["creature"], subtypes: ["elf"], keywords: [],
    cards: PAYOFF_NAMES.map((name) => ({ slug: name.toLowerCase(), name, identity: [], t: [0], s: [0] })),
  }));
  const shard: Record<string, unknown> = {};
  for (const name of PAYOFF_NAMES) {
    const f = (fx as unknown as Record<string, Fx>)[name]!;
    const g = f.canonical === undefined ? grammarClauseRecords(f.source as never) : undefined;
    const tags = deriveCardTags(deriveInputOf(f.source as never, name, name, g ? g.records : f.canonical!, undefined, g?.readings));
    // `withDerived: false` is a corpus derived before #1785: the grammar's own fields are not in its rows.
    const stripped = JSON.parse(JSON.stringify(tags, (k, val) => (k === "distinctCount" || k === "thresholdDistinct" ? undefined : val)));
    shard[name.toLowerCase()] = { card: { name }, tags: withDerived ? tags : stripped };
  }
  writeFileSync(join(v, "cards", "0000.json"), JSON.stringify(shard));
  return root;
}
const cares = (ctx: EvalContext, value: string): string[] => {
  const r = evaluate({ field: "cares", op: "has", value }, ctx);
  if (!r.ok) throw new Error(r.cannotAnswer.join("; "));
  return r.rows.map((i) => PAYOFF_NAMES[i]!).sort();
};

test("cares:card-types and cares:creature-types come back from the BUILT artifact, over the grammar's fields (#1785)", () => {
  const root = payoffStatic(true);
  const built = run(["--static", root]);
  expect(built.status, built.stderr + built.stdout).toBe(0);
  const ctx = clientColumns(root);
  const cardTypes = cares(ctx, "card-types");
  // a graveyard scaling count, a delirium threshold, a battlefield card-type count; and none of the cards that count nothing
  expect(cardTypes).toEqual(["Dragon's Rage Channeler", "Emrakul, the Promised End", "Loot, the Key to Everything", "Tarmogoyf", "Traverse the Ulvenwald"]);
  expect(cares(ctx, "creature-types")).toEqual(["Infinite Diversity", "Valiant Changeling"]);
  for (const bad of ["Grizzly Bears", "Mistform Ultimus", "Maskwood Nexus", "Keen-Eyed Curator", "Nael, Avizoa Aeronaut", "Subgoyf"]) {
    expect(cardTypes, bad).not.toContain(bad);
    expect(cares(ctx, "creature-types"), bad).not.toContain(bad);
  }
  const cat = JSON.parse(readFileSync(join(root, "v-t", "search", manifest(root).search, "catalogue.json"), "utf8")) as Catalogue;
  const f = cat.groups["payoffs"]!.fields.find((x) => x.id === "cares")!;
  expect(f.valueLabels).toMatchObject({ "card-types": "how many card types" });
  expect(f.values).toEqual([{ v: "card-types", n: 5 }, { v: "creature-types", n: 2 }]);
  expect(cat.groups["payoffs"]!.gzipBytes).toBeLessThan(JSON.parse(readFileSync(REGISTRY, "utf8")).budgets.payoffs);
});

test("shards derived before #1785 build no `cares` field: a question about it is cannot-answer, never an empty list", () => {
  const root = payoffStatic(false);
  const built = run(["--static", root]);
  expect(built.status, built.stderr + built.stdout).toBe(0);
  expect(built.stdout).toMatch(/computed fields not built: cares \(no card holds .*tags\.abilities\.effect\.distinctCount\.counts.*tags\.abilities\.thresholdDistinct\.counts/);
  const ctx = clientColumns(root);
  expect(evaluate({ field: "cares", op: "has", value: "card-types" }, ctx)).toEqual({ ok: false, cannotAnswer: ["unknown field cares"] });
});

// #1785: the every-creature-type flag may name Mistform Ultimus beside the changelings, and nothing else.
// Two tests, not one: five node starts in one test sat near 4 s in a loaded full run (#1398, #1449).
const withExtra = (name: string): string => {
  const root = fakeStatic();
  const file = join(root, "v-t", "name-index.json");
  const idx = JSON.parse(readFileSync(file, "utf8"));
  idx.cards.push({ slug: name.toLowerCase(), name, identity: ["W"], t: [0], s: [0, 1, 2, 3] });
  writeFileSync(file, JSON.stringify(idx));
  expect(run(["--static", root, "--creatures", "borg,elf,human,wizard", "--lands", "forest"]).status).toBe(0);
  return root;
};
test("--verify passes with Mistform among the every-type cards (#1785)", () => {
  const ok = run(["--static", withExtra("Mistform Ultimus"), "--creatures", "borg,elf,human,wizard", "--verify"]);
  expect(ok.status, ok.stderr + ok.stdout).toBe(0);
  expect(ok.stdout).toMatch(/without the keyword \(the card says so\): 1 \(Mistform Ultimus\)/);
});
test("--verify FAILS on a granter such as Omo among the every-type cards (#1785)", () => {
  const bad = run(["--static", withExtra("Omo, Queen of Vesuva"), "--creatures", "borg,elf,human,wizard", "--verify"]);
  expect(bad.status).toBe(1);
  expect(bad.stderr).toMatch(/neither a changeling nor on the by-text list.*Omo, Queen of Vesuva/);
});

// #1784: the grammar's own paths, the read state, roles and answers, from production cards (DERIVE 594 tree, 2026-11-24), derived HERE with the real engine. Every card is one our grammar reads completely (a source document and nothing else) but Dragon's Rage Channeler, which carries its stored clauses.
import abilityFx from "./fixtures/abilities-1784.fixtures.json" with { type: "json" };
import { buildSchema } from "./lib/search/schema.js";
import { parse, toNode } from "./lib/search/query.js";

const ABILITY_NAMES = Object.keys(abilityFx);
// the name-index rows' own codes: roles index BUILD_CATEGORIES (ramp 0, draw 1, ...), answers POOL_CLASSES (creature 0, ...)
const ROW_CODES: Record<string, object> = { "Priest of Titania": { r: [0] }, "Blast Zone": { r: [12], a: [4], n: [4] }, "Valkyrie's Call": { r: [9], a: [5] }, "Necromancy": { r: [1] } };
function abilityStatic(): string {
  const root = mkdtempSync(join(tmpdir(), "search-abilities-"));
  const v = join(root, "v-t");
  mkdirSync(join(v, "cards"), { recursive: true });
  writeFileSync(join(root, "manifest.json"), JSON.stringify({ version: "v-t", deriveVersion: 594 }));
  // one row with no shard record at all, as the real artifact has
  const rows = [...ABILITY_NAMES, "Ghost"].map((name) => ({ slug: name.toLowerCase(), name, identity: [], t: [0], s: [0], ...ROW_CODES[name] }));
  writeFileSync(join(v, "name-index.json"), JSON.stringify({ types: ["creature"], subtypes: ["elf"], keywords: [], cards: rows }));
  const shard: Record<string, unknown> = {};
  for (const name of ABILITY_NAMES) {
    const { source: src, canonical } = (abilityFx as unknown as Record<string, { source: Record<string, unknown>; canonical?: ClauseRecord[] }>)[name]!;
    const g = canonical === undefined ? grammarClauseRecords(src as never) : undefined;
    const tags = deriveCardTags(deriveInputOf(src as never, name, name, g ? g.records : canonical!, undefined, g?.readings));
    // `clauseSource` is written by derive-corpus, not by the derivation: a card with stored clauses was read by the model
    shard[name.toLowerCase()] = { card: { name }, tags: { ...tags, clauseSource: g ? "grammar" : "model" } };
  }
  writeFileSync(join(v, "cards", "0000.json"), JSON.stringify(shard));
  return root;
}
const catalogueOf = (root: string): Catalogue => JSON.parse(readFileSync(join(root, "v-t", "search", manifest(root).search, "catalogue.json"), "utf8")) as Catalogue;
const rowsOf = (ctx: EvalContext, node: Parameters<typeof evaluate>[0]): string[] => {
  const r = evaluate(node, ctx);
  if (!r.ok) throw new Error(r.cannotAnswer.join("; "));
  return r.rows.map((i) => (i < ABILITY_NAMES.length ? ABILITY_NAMES[i]! : "Ghost")).sort();
};

test("the acceptance query, typed as `ab.count.scalesWith.notSubtype:borg`, returns Infinite Diversity from the BUILT artifact (#1784)", () => {
  const root = abilityStatic();
  const built = run(["--static", root]);
  expect(built.status, built.stderr + built.stdout).toBe(0);
  const cat = catalogueOf(root);
  const f = cat.groups["abilities"]!.fields.find((x) => x.id === "tags.abilities.count.scalesWith.notSubtype")!;
  expect(f.alias).toBe("ab.count.scalesWith.notSubtype");
  expect(f).toMatchObject({ ability: true, advanced: true, label: "Grows with, leaving out a creature type" });
  const schema = buildSchema({ vocabulary: { types: ["creature"], subtypes: ["elf"], keywords: [] }, catalogue: cat, hasCardColours: false, events: null });
  const parsed = parse("ab.count.scalesWith.notSubtype:borg", schema);
  expect(parsed.ok, JSON.stringify(parsed)).toBe(true);
  if (!parsed.ok) return;
  expect(rowsOf(clientColumns(root), toNode(parsed.ast!, () => [])!)).toEqual(["Infinite Diversity"]);
  // the id spelled in full is the same field
  expect(parse("tags.abilities.count.scalesWith.notSubtype:borg", schema).ok).toBe(true);
  // an unknown path is a refusal that names it, never an empty list
  const nope = parse("ab.count.scalesWith.nonesuch:borg", schema);
  expect(nope.ok).toBe(false);
  expect(evaluate({ field: "tags.abilities.nonesuch", op: "has", value: "x" }, clientColumns(root))).toEqual({ ok: false, cannotAnswer: ["unknown field tags.abilities.nonesuch"] });
});

test("the `read` values sum to the indexed total, and a row with no record is counted, not dropped (#1784)", () => {
  const root = abilityStatic();
  expect(run(["--static", root]).status).toBe(0);
  const read = catalogueOf(root).groups["read"]!.fields.find((x) => x.id === "read")!;
  const total = ABILITY_NAMES.length + 1;
  expect(read.values!.reduce((n, v) => n + v.n, 0)).toBe(total);
  expect(read.values).toEqual([{ v: "grammar", n: ABILITY_NAMES.length - 1 }, { v: "model", n: 1 }, { v: "no-record", n: 1 }]);
  const ctx = clientColumns(root);
  expect(rowsOf(ctx, { field: "read", op: "has", value: "no-record" })).toEqual(["Ghost"]);
  // `unknownTriggers`: the cards whose trigger wording our rules did not read
  expect(rowsOf(ctx, { field: "unknownTriggers", op: "has", value: "present" })).toEqual(["Betor, Kin to All", "Necromancy", "Path of Ancestry", "Witch's Cottage"]);
});

test("grants:creature-types, counts:excluding-a-type and cares:one-type-count each name a known card and leave a known non-member out (#1784)", () => {
  const root = abilityStatic();
  const built = run(["--static", root]);
  expect(built.status, built.stderr + built.stdout).toBe(0);
  const ctx = clientColumns(root);
  const has = (field: string, value: string) => rowsOf(ctx, { field, op: "has", value });
  // a chosen creature type, and a named one
  expect(has("grants", "creature-types")).toEqual(["Valkyrie's Call", "Xenograft"]);
  // a count that leaves a type out: non-Borg creatures, noncreature permanents; and not a TRIGGER that leaves one out (Valkyrie's Call)
  // Only the sources that always carry a counting phrase: Blast Zone ("destroy each nonland permanent") records its SET in count.scalesWith and is NOT a member; Infinite Diversity's count is recorded only there, so it is not either (CEILING in build-search.mts)
  expect(has("counts", "excluding-a-type")).toEqual(["Glorious Protector", "Hour of Revelation", "The Third Doctor"]);
  // how many of ONE creature type; the distinct-type counters stay in `creature-types`, not here
  // (Witch's Cottage counts Swamps: a land type, not a creature type)
  // (Zombie Apocalypse and Tivadar's Crusade name a tribe they destroy or cast, which count.scalesWith records, so they are NOT members)
  expect(has("cares", "one-type-count")).toEqual(["Krenko, Mob Boss", "Priest of Titania", "Soulless One"]); // Soulless One: Zombies on the battlefield plus Zombie cards in all graveyards, a summed count (#811)
  expect(has("cares", "creature-types")).toEqual(["Infinite Diversity", "Valiant Changeling"]);
  const cat = catalogueOf(root);
  expect(cat.groups["abilities"]!.fields.find((x) => x.id === "grants")).toMatchObject({ label: "Gives something a type", ability: true });
  expect(cat.groups["abilities"]!.fields.find((x) => x.id === "grants")!.advanced).toBeUndefined();
});

test("roles and answer classes are ordinary fields over the name-index row codes (#1784)", () => {
  const root = abilityStatic();
  expect(run(["--static", root]).status).toBe(0);
  const ctx = clientColumns(root);
  const has = (field: string, value: string) => rowsOf(ctx, { field, op: "has", value });
  expect(has("r", "ramp")).toEqual(["Priest of Titania"]);
  expect(has("r", "lands")).toEqual(["Blast Zone"]);
  expect(has("a", "graveyard")).toEqual(["Valkyrie's Call"]);
  expect(has("n", "land")).toEqual(["Blast Zone"]);
  const cat = catalogueOf(root);
  const r = cat.groups["roles"]!.fields.find((x) => x.id === "r")!;
  expect(r).toMatchObject({ label: "Build role", alias: "role" });
  expect(r.valueLabels!["targetedRemoval"]).toBe("targeted removal");
});

test("a group over its budget fails the build, exits non-zero and promotes nothing (#1784)", () => {
  const root = abilityStatic();
  const okRun = run(["--static", root]);
  expect(okRun.status, okRun.stderr).toBe(0);
  const sizes = Object.entries(catalogueOf(root).groups).filter(([, g]) => g.file).map(([n, g]) => [n, g.gzipBytes!] as const);
  const regPath = join(root, "tight.json");
  const reg = JSON.parse(readFileSync(REGISTRY, "utf8"));
  const root2 = abilityStatic();
  // every group under its real budget (the fixture is far smaller), then the abilities group given less than the fixture needs
  for (const [n, bytes] of sizes) expect(bytes, n).toBeLessThan(reg.budgets[n]);
  reg.budgets.abilities = Math.floor(sizes.find(([n]) => n === "abilities")![1] / 2);
  writeFileSync(regPath, JSON.stringify(reg));
  const r = run(["--static", root2, "--registry", regPath]);
  expect(r.status).not.toBe(0);
  expect(r.stderr).toMatch(/budget breach: abilities is \d+ gzip bytes, budget \d+/);
  expect(manifest(root2).search).toBeUndefined();
});

/** The same fixture with one grammar value edited, for the printed-text check. */
function withGrammarValue(value: string): string {
  const root = abilityStatic();
  const file = join(root, "v-t", "cards", "0000.json");
  const shard = JSON.parse(readFileSync(file, "utf8"));
  shard["grizzly bears"].tags.abilities = [{ kind: "static", repeats: value }];
  writeFileSync(file, JSON.stringify(shard));
  return root;
}

test("a string enum that holds printed text fails the build and names the path and the value (#1784)", () => {
  for (const leak of ["{T}, Exile this artifact", "a choice you didn't vote for", "Whenever this creature attacks, draw"]) {
    const root = withGrammarValue(leak);
    const r = run(["--static", root]);
    expect(r.status, leak).not.toBe(0);
    expect(r.stderr, leak).toMatch(/printed text in an enum: tags\.abilities\.repeats = /);
    expect(manifest(root).search).toBeUndefined();
  }
  // short hyphenated and colon-joined engine words are the normal shape
  for (const ok of ["per-turn", "dies:creature:59", "creature-type", "mana-spent"]) expect(run(["--static", withGrammarValue(ok)]).status, ok).toBe(0);
}, 60_000);

test("NOT on `unknownTriggers` keeps out the rows with no record or no tags: they are not 'all triggers read' (#1784)", () => {
  const root = abilityStatic();
  expect(run(["--static", root]).status).toBe(0);
  const ctx = clientColumns(root);
  const present = { field: "unknownTriggers", op: "has", value: "present" } as const;
  const without = rowsOf(ctx, { not: present });
  expect(without).not.toContain("Ghost");
  expect(without).toContain("Grizzly Bears");
  expect(without).not.toContain("Betor, Kin to All");
  // the unjudged row still answers the positive question as before (no), and a NOT beside other terms stays per column
  expect(rowsOf(ctx, { and: [{ not: present }, { field: "read", op: "has", value: "no-record" }] })).toEqual([]);
  expect(rowsOf(ctx, { not: { field: "read", op: "has", value: "grammar" } })).toContain("Ghost");
});

// #1786: the ability rows of the BUILT artifact, over the production cards above.
test("the ability rows are a file of their own, outside every group, and `ability( … )` is never wider than the card-level and (#1786)", () => {
  const root = abilityStatic();
  const built = run(["--static", root]);
  expect(built.status, built.stderr + built.stdout).toBe(0);
  const cat = catalogueOf(root);
  const meta = cat.abilityRows!;
  expect(meta.file).toBe("abilityRows.json");
  // no group names the file, so a question that does not say `ability(` never fetches it
  expect(Object.values(cat.groups).some((g) => g.file === meta.file)).toBe(false);
  expect(built.stdout).toMatch(/abilityRows\s+\d+ bytes\s+\d+ gzip/);
  const dir = join(root, "v-t", "search", manifest(root).search);
  const rows = decodeAbilityRows(JSON.parse(readFileSync(join(dir, meta.file), "utf8")));
  const ctx = { ...clientColumns(root), abilities: rows };
  // one id per ability of every card the shards hold
  const abilityCount = Object.values(JSON.parse(readFileSync(join(root, "v-t", "cards", "0000.json"), "utf8")) as Record<string, { tags: { abilities?: unknown[] } }>)
    .reduce((n, e) => n + (e.tags.abilities?.length ?? 0), 0);
  expect(rows.count).toBe(abilityCount);
  // every pair of values of two ability fields: the same-ability answer is a subset of the across-abilities one, and some pair is strictly narrower
  const KIND = "tags.abilities.kind", VERB = "tags.abilities.emits.verb";
  const kinds = cat.groups["abilities"]!.fields.find((f) => f.id === KIND)!.values!.map((v) => v.v);
  const verbs = cat.groups["abilities"]!.fields.find((f) => f.id === VERB)!.values!.map((v) => v.v);
  let narrower = 0;
  for (const k of kinds) for (const v of verbs) {
    const terms = [{ field: KIND, op: "has", value: k }, { field: VERB, op: "has", value: v }] as const;
    const across = evaluate({ and: [...terms] }, ctx);
    const same = evaluate({ ability: { and: [...terms] } }, ctx);
    if (!across.ok || !same.ok) throw new Error("cannot answer");
    expect(same.rows.every((r) => across.rows.includes(r)), `${k} ${v}`).toBe(true);
    if (same.rows.length < across.rows.length) narrower++;
  }
  expect(narrower).toBeGreaterThan(0);
  // a field outside the abilities is no ability field: refused by name
  expect(evaluate({ ability: { field: "read", op: "has", value: "grammar" } }, ctx)).toEqual({ ok: false, cannotAnswer: ["read is not an ability field, so it cannot be inside ability( )"] });
});

test("a NOT over an ability field leaves out the row with no record, at card level and inside ability( ) (#1786 review)", () => {
  const root = abilityStatic();
  expect(run(["--static", root]).status).toBe(0);
  const cat = catalogueOf(root);
  const dir = join(root, "v-t", "search", manifest(root).search);
  const ctx = { ...clientColumns(root), abilities: decodeAbilityRows(JSON.parse(readFileSync(join(dir, cat.abilityRows!.file), "utf8"))) };
  const KIND = "tags.abilities.kind";
  const notTriggered = { field: KIND, op: "has", value: "triggered" } as const;
  for (const node of [{ not: notTriggered }, { not: { ability: notTriggered } }] as const) {
    const r = evaluate(node, ctx);
    if (!r.ok) throw new Error("cannot answer");
    expect(r.rows.includes(ABILITY_NAMES.length), JSON.stringify(node)).toBe(false);
    expect(r.rows.length).toBeGreaterThan(0);
  }
});

// #1787: `is:commander` and `partner`. Real oracle text and type lines from the corpus (Mongo `cards`, 2026-11-24).
const REAL_PARTNERS: { name: string; typeLine: string; oracleText: string; commander: boolean }[] = [
  { name: "Thrasios, Triton Hero", typeLine: "Legendary Creature — Merfolk Wizard", oracleText: "{4}: Scry 1.\nPartner (You can have two commanders if both have partner.)", commander: true },
  { name: "Pako, Arcane Retriever", typeLine: "Legendary Creature — Elemental Dog", oracleText: "Partner with Haldan, Avid Arcanist\nHaste", commander: true },
  { name: "Sophina, Spearsage Deserter", typeLine: "Legendary Creature — Human Soldier", oracleText: "Menace\nPartner—Friends forever (You can have two commanders if both have this ability.)", commander: true },
  { name: "Wilson, Refined Grizzly", typeLine: "Legendary Creature — Bear Warrior", oracleText: "Ward {2}\nChoose a Background (You can have a Background as a second commander.)", commander: true },
  { name: "Dungeon Delver", typeLine: "Legendary Enchantment — Background", oracleText: "Commander creatures you own have \"Room abilities of dungeons you own trigger an additional time.\"", commander: true },
  { name: "Clara Oswald", typeLine: "Legendary Creature — Human Advisor", oracleText: "Doctor's companion (You can have two commanders if the other is the Doctor.)", commander: true },
  { name: "The Fourth Doctor", typeLine: "Legendary Creature — Time Lord Doctor", oracleText: "You may look at the top card of your library any time.", commander: true },
  { name: "Susan Foreman", typeLine: "Legendary Creature — Time Lord", oracleText: "", commander: true },
  { name: "River Song", typeLine: "Legendary Creature — Human Time Lord Rogue", oracleText: "", commander: true },
  { name: "Jeska, Thrice Reborn", typeLine: "Legendary Planeswalker — Jeska", oracleText: "Jeska, Thrice Reborn can be your commander.\nPartner", commander: true },
  { name: "Gisa, Glorious Resurrector", typeLine: "Legendary Creature — Human Wizard", oracleText: "If a creature an opponent controls would die, exile it instead.", commander: true },
  { name: "Plain Bear", typeLine: "Creature — Bear", oracleText: "Partner (You can have two commanders if both have partner.)", commander: false },
  { name: "Norecord", typeLine: "Legendary Creature — Elf", oracleText: "", commander: true },
];
function commanderStatic(): string {
  const root = mkdtempSync(join(tmpdir(), "search-commander-"));
  const v = join(root, "v-t");
  mkdirSync(join(v, "cards"), { recursive: true });
  writeFileSync(join(root, "manifest.json"), JSON.stringify({ version: "v-t", deriveVersion: 9 }));
  writeFileSync(join(v, "name-index.json"), JSON.stringify({
    types: ["creature"], subtypes: [], keywords: [],
    cards: REAL_PARTNERS.map((c) => ({ slug: c.name.toLowerCase(), name: c.name, identity: [], commander: c.commander })),
  }));
  writeFileSync(join(v, "cards", "0000.json"), JSON.stringify(Object.fromEntries(REAL_PARTNERS.filter((c) => c.name !== "Norecord")
    .map((c) => [c.name.toLowerCase(), { card: { name: c.name, typeLine: c.typeLine, oracleText: c.oracleText }, tags: { clauseSource: "grammar" } }]))));
  return root;
}
const cmdRowsOf = (root: string, field: string, value: string): number[] => {
  const r = evaluate({ field, op: "has", value }, clientColumns(root));
  if (!r.ok) throw new Error("cannot answer");
  return r.rows;
};

test("is:commander is exactly the commander rows of the name index, the Commanders page's own population", () => {
  const root = commanderStatic();
  const b = run(["--static", root]);
  expect(b.status, b.stderr + b.stdout).toBe(0);
  const index = JSON.parse(readFileSync(join(root, "v-t", "name-index.json"), "utf8")) as { cards: { commander: boolean }[] };
  const page = index.cards.flatMap((c, i) => (c.commander ? [i] : []));
  expect(page.length).toBe(12);
  expect(cmdRowsOf(root, "is", "commander")).toEqual(page);
});

test("each partner kind finds its real card; a card with no record is not judged by NOT; a non-commander still prints its kind", () => {
  const root = commanderStatic();
  expect(run(["--static", root]).status).toBe(0);
  const at = (n: string) => REAL_PARTNERS.findIndex((c) => c.name === n);
  expect(cmdRowsOf(root, "partner", "partner")).toEqual([at("Thrasios, Triton Hero"), at("Jeska, Thrice Reborn"), at("Plain Bear")]);
  // `doctor` is the card Doctor's companion allows (legality.ts's own test): a Time Lord Doctor with no other creature type, not any Time Lord
  expect(cmdRowsOf(root, "partner", "doctor")).toEqual([at("The Fourth Doctor")]);
  expect(cmdRowsOf(root, "partner", "partner-with")).toEqual([at("Pako, Arcane Retriever")]);
  expect(cmdRowsOf(root, "partner", "friends-forever")).toEqual([at("Sophina, Spearsage Deserter")]);
  expect(cmdRowsOf(root, "partner", "chooses-background")).toEqual([at("Wilson, Refined Grizzly")]);
  expect(cmdRowsOf(root, "partner", "background")).toEqual([at("Dungeon Delver")]);
  expect(cmdRowsOf(root, "partner", "doctors-companion")).toEqual([at("Clara Oswald")]);
  const notBg = evaluate({ not: { field: "partner", op: "has", value: "background" } }, clientColumns(root));
  if (!notBg.ok) throw new Error("cannot answer");
  expect(notBg.rows.includes(at("Norecord"))).toBe(false);
  expect(notBg.rows.includes(at("Gisa, Glorious Resurrector"))).toBe(true);
});

const REAL_OUT = join(import.meta.dirname, "../../../../static-out");
test.skipIf(!existsSync(join(REAL_OUT, "manifest.json")))("on the local static-out, is:commander has as many rows as /commanders lists", () => {
  const m = JSON.parse(readFileSync(join(REAL_OUT, "manifest.json"), "utf8")) as { version: string; search?: string };
  if (!m.search) return;
  const cat = JSON.parse(readFileSync(join(REAL_OUT, m.version, "search", m.search, "catalogue.json"), "utf8")) as Catalogue;
  const index = JSON.parse(readFileSync(join(REAL_OUT, m.version, "name-index.json"), "utf8")) as { cards: { commander: boolean }[] };
  const field = cat.groups["commander"]?.fields.find((f) => f.id === "is");
  expect(field?.values).toEqual([{ v: "commander", n: index.cards.filter((c) => c.commander).length }]);
});
