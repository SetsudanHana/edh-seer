import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";
import { loadHierarchy } from "./hierarchy.js";
import { buildPartnerArtifact, partnerShardOf, type CardPageRecord } from "./partners-core.js";
import { assembleMatrix, attachMatrix, matrixScope, readRows, rowsInThread } from "./matrix-store.js";
import { commanderPlan, planFromTags, tagSummary } from "./on-plan.js";
import { ROLE_PARENTS } from "./role-parents.js";
import { ROLE_CODES } from "./role-facts.js";
import { KIND_KEYS, ROLE_GROUP_CAP, commanderRoles, hasRoleGroups, planWords, kindsOfRecords, type CommanderRolesWire, type KindKey, type RoleInputs } from "./commander-roles.js";
import { commandersOf, tableOf } from "./card-commanders.js";
import fixture from "./fixtures/matrix-union.fixture.json" with { type: "json" };
import type { DeckCard } from "./types.js";

/** THE COMMANDER PAGE'S ROLE GROUPS (#1913), over the union-row fixture (real stored rows). The ORACLE is `readRows` (the #1907 reader, tag strings) plus a brute-force
 *  count over the name index; the code under test reads group codes and positions directly. */
const POOL = fixture.cards as unknown as DeckCard[];
const H = loadHierarchy();

function build(cards: DeckCard[]) {
  const art = buildPartnerArtifact(cards, H);
  const scope = matrixScope(cards);
  const at = new Map(art.index.map((e, i) => [e.name, i] as const));
  const store = assembleMatrix(rowsInThread(scope.commanders, scope.columns, H, (n) => at.get(n)!), art.pairTagNames);
  const get = (e: { slug: string }): CardPageRecord | undefined => art.shards.get(partnerShardOf(e.slug))?.[e.slug];
  attachMatrix(store, art.index, get);
  return { art, store, at, get };
}
const built = build(POOL);
const { art, store, at, get } = built;
const idOf = (n: string): string[] => POOL.find((d) => d.card.name === n)!.card.colorIdentity ?? [];
const commanders = art.index.flatMap((e, i) => (e.commander ? [i] : []));

/** A plan per commander: every other tag of its own row, so some edges are on-plan and some are not. */
const planTagsOf = (pos: number): string[] => {
  const tags = new Set<string>();
  for (const g of get(art.index[pos]!)!.mx ?? []) for (const c of [...g[0], ...g[1]]) tags.add(store.tags[c]!);
  return [...tags].sort().filter((_, i) => i % 2 === 0);
};
const inputsOf = (kinds: ReadonlyMap<number, readonly KindKey[]> = new Map()): RoleInputs => ({ index: art.index, kinds, tags: store.tags, tagCells: store.tagCells });
const onPlanFor = (plan: ReadonlyMap<string, number>) => (codes: readonly number[]): number => tagSummary(codes.map((c) => store.tags[c]!), plan).onPlan;

const parentsOf = (pos: number): string[] => ROLE_PARENTS.filter((p) => (art.index[pos]!.r ?? []).some((i) => (p.leaves as readonly string[]).includes(ROLE_CODES[i]!))).map((p) => p.key);
const within = (card: readonly string[], id: readonly string[]): boolean => card.every((c) => id.includes(c));

interface OracleRow { pos: number; edges: number; onPlan: number; spec: number }
/** The rows of a deck read through `readRows`: each part's distinct tags, summed over the commanders asked. */
function oracleRows(sides: number[], identity: string[], plan: ReadonlyMap<string, number>): OracleRow[] {
  const rows = readRows(sides.map((pos) => ({ pos, mx: get(art.index[pos]!)!.mx })), store.tags, art.index, identity);
  return rows.map((row) => {
    let edges = 0, onPlan = 0, spec = 0;
    for (const part of row.parts) {
      if (!part) continue;
      const tags = [...new Set([...part.f, ...part.r])];
      edges += tags.length;
      onPlan += tagSummary(tags, plan).onPlan;
      for (const t of tags) spec = Math.max(spec, 1 / Math.log(Math.max(store.tagCells[store.tags.indexOf(t)] ?? 1, 1) + 1));
    }
    return { pos: at.get(row.card)!, edges, onPlan, spec };
  });
}
const tieBreak = (a: OracleRow, b: OracleRow): number => b.edges - a.edges || b.spec - a.spec || a.pos - b.pos;
const wireOf = (sides: number[], identity: string[], kinds?: ReadonlyMap<number, readonly KindKey[]>): { wire: CommanderRolesWire; plan: ReadonlyMap<string, number> } => {
  const plan = commanderPlan(sides.map(planTagsOf));
  return { plan, wire: commanderRoles(sides.map((pos) => ({ pos, mx: get(art.index[pos]!)!.mx })), identity, inputsOf(kinds), onPlanFor(plan)) };
};
const ownIdentity = (pos: number): string[] => art.index[pos]!.identity;

describe("role groups: one per role parent, only edged cards, in the tie-break's order", () => {
  test("the groups are the role parents', in their order, by key; kind groups come after interaction and only when they hold a card", () => {
    for (const c of commanders) {
      const { wire } = wireOf([c], ownIdentity(c));
      expect(wire.g.filter((g) => !(KIND_KEYS as readonly string[]).includes(g.id)).map((g) => g.id), art.index[c]!.name).toEqual(ROLE_PARENTS.map((p) => p.key));
    }
  });

  test("a group lists exactly the commander's edged cards that fill the role inside its identity, most edges first, ten at most, with the true count beside", () => {
    let listed = 0, capped = 0;
    for (const c of commanders) {
      const id = ownIdentity(c);
      const { wire, plan } = wireOf([c], id);
      const rows = oracleRows([c], id, plan);
      for (const p of ROLE_PARENTS) {
        const want = rows.filter((r) => parentsOf(r.pos).includes(p.key)).sort(tieBreak);
        const g = wire.g.find((x) => x.id === p.key)!;
        expect(g.n, `${art.index[c]!.name} ${p.key}`).toBe(want.length);
        expect(g.rows.map((r) => [r[0], r[2]]), `${art.index[c]!.name} ${p.key}`).toEqual(want.slice(0, ROLE_GROUP_CAP).map((w) => [art.index[w.pos]!.name, w.edges]));
        expect(g.rows.map((r) => r[1])).toEqual(want.slice(0, ROLE_GROUP_CAP).map((w) => art.index[w.pos]!.slug));
        expect(g.rows.length).toBeLessThanOrEqual(ROLE_GROUP_CAP);
        listed += g.rows.length;
        if (want.length > ROLE_GROUP_CAP) capped++;
        // THE TOTAL: every card in the identity that fills the role, edged or not.
        expect(g.total, `${art.index[c]!.name} ${p.key} total`).toBe(art.index.filter((_, i) => within(art.index[i]!.identity, id) && parentsOf(i).includes(p.key)).length);
        expect(g.total!).toBeGreaterThanOrEqual(g.n);
      }
    }
    expect(listed).toBeGreaterThan(0);
    void capped;
  });

  test("the cap cuts a long group to ten and `n` stays the true count, ties told apart by name-index position", () => {
    // 25 ramp cards (role code 0) with one tag each: equal edges and equal specificity, so only the position orders them.
    const index = Array.from({ length: 27 }, (_, i) => ({ name: `Card ${i}`, slug: `card-${i}`, identity: [] as string[], r: [0] }));
    const at25 = Array.from({ length: 25 }, (_, i) => i + 2);
    const mx: [number[], number[], number, ...number[]][] = [[[0], [], at25[0]!, ...at25.slice(1).map(() => 1)]];
    const wire = commanderRoles([{ pos: 0, mx }], [], { index, kinds: new Map(), tags: ["t"], tagCells: [3] }, () => 0);
    const ramp = wire.g.find((g) => g.id === "ramp")!;
    expect(ramp.n).toBe(25);
    expect(ramp.total).toBe(27);
    expect(ramp.rows.map((r) => r[1])).toEqual(at25.slice(0, 10).map((i) => `card-${i}`));
  });

  test("a commander is never listed in its own groups", () => {
    for (const c of commanders) {
      const { wire } = wireOf([c], ownIdentity(c));
      for (const g of wire.g) expect(g.rows.map((r) => r[1]), art.index[c]!.name).not.toContain(art.index[c]!.slug);
    }
  });

  test("a group with no edged card carries its total and no rows: n 0, an empty list on the wire", () => {
    let empty = 0;
    for (const c of commanders) {
      const { wire } = wireOf([c], ownIdentity(c));
      for (const g of wire.g.filter((x) => x.n === 0)) { empty++; expect(g.rows).toEqual([]); expect(typeof g.total === "number" || g.total === null).toBe(true); }
    }
    expect(empty, "the fixture has an empty group").toBeGreaterThan(0);
  });
});

describe("agreement with the card page's block 2 (#1910): the same pair reads the same on both sides", () => {
  const table = tableOf(art.index, store.tagCells);
  const blockOf = (pos: number) => commandersOf(get(art.index[pos]!)!.mxc, art.index[pos]!, table, Infinity);

  test("every (commander, card) pair the commander's groups list is in the card's full block with the same count", () => {
    let pairs = 0;
    for (const c of commanders) {
      const { wire } = wireOf([c], ownIdentity(c));
      const listed = [...wire.g.flatMap((g) => g.rows), ...wire.s.r];
      for (const [name, slug, edges] of listed) {
        const block = blockOf(at.get(name)!);
        const hit = block.r.find((r) => r[1] === art.index[c]!.slug);
        expect(hit, `${art.index[c]!.name} -> ${name}: presence`).toBeDefined();
        expect(hit![2], `${art.index[c]!.name} -> ${slug}: edges`).toBe(edges);
        pairs++;
      }
    }
    expect(pairs).toBeGreaterThan(50);
  });

  test("and the other way: every commander in a card's full block has that card in its row, with the same count", () => {
    let pairs = 0;
    for (const e of art.index) {
      const pos = at.get(e.name)!;
      for (const [, slug, edges] of blockOf(pos).r) {
        const c = art.index.findIndex((x) => x.slug === slug);
        const row = oracleRows([c], ownIdentity(c), planFromTags([])).find((r) => r.pos === pos);
        expect(row, `${slug} <- ${e.name}`).toBeDefined();
        expect(row!.edges).toBe(edges);
        pairs++;
      }
    }
    expect(pairs).toBeGreaterThan(50);
  });
});

describe("interaction groups by kind (page facts: theft, fog, bounce, phasing)", () => {
  /** A commander whose interaction group lists at least two cards: the first is given theft, the second bounce. */
  const subject = commanders.find((c) => {
    const { wire } = wireOf([c], ownIdentity(c));
    return (wire.g.find((g) => g.id === "interaction")?.n ?? 0) >= 2;
  });

  test("the fixture has a commander with two edged interaction cards", () => { expect(subject).toBeDefined(); });

  test("a theft card and a bounce card in its row are listed each under its kind, and not under the parent's own label", () => {
    const c = subject!;
    const base = wireOf([c], ownIdentity(c)).wire.g.find((g) => g.id === "interaction")!;
    const [stolen, bounced] = [at.get(base.rows[0]![0])!, at.get(base.rows[1]![0])!];
    const kinds = new Map<number, readonly KindKey[]>([[stolen, ["theft"]], [bounced, ["bounce"]]]);
    const { wire } = wireOf([c], ownIdentity(c), kinds);
    const by = (id: string) => wire.g.find((g) => g.id === id)!;
    expect(by("theft").rows.map((r) => r[0])).toEqual([base.rows[0]![0]]);
    expect(by("bounce").rows.map((r) => r[0])).toEqual([base.rows[1]![0]]);
    expect(by("interaction").rows.map((r) => r[0])).not.toContain(base.rows[0]![0]);
    expect(by("interaction").rows.map((r) => r[0])).not.toContain(base.rows[1]![0]);
    expect(by("interaction").n).toBe(base.n - 2);
    // The parent's total still counts every card that fills the role; a kind group carries none.
    expect(by("interaction").total).toBe(base.total);
    expect(by("theft").total).toBeNull();
    // Order: the kind groups follow interaction directly, before board wipes.
    const ids = wire.g.map((g) => g.id);
    expect(ids.indexOf("theft")).toBe(ids.indexOf("interaction") + 1);
    expect(ids.indexOf("boardWipes")).toBeGreaterThan(ids.indexOf("bounce"));
  });

  test("a kind group with no edged card is absent: kinds are listed only where they hold a row", () => {
    const { wire } = wireOf([subject!], ownIdentity(subject!));
    for (const k of KIND_KEYS) expect(wire.g.some((g) => g.id === k)).toBe(false);
  });

  test("a card with a kind but no interaction role is NOT listed under a kind: kinds split only the interaction parent's own edged rows", () => {
    const c = commanders.find((x) => wireOf([x], ownIdentity(x)).wire.g.some((g) => g.id === "ramp" && g.n > 0))!;
    const ramp = wireOf([c], ownIdentity(c)).wire.g.find((g) => g.id === "ramp")!;
    const pos = at.get(ramp.rows[0]![0])!;
    expect(parentsOf(pos)).not.toContain("interaction");
    const { wire } = wireOf([c], ownIdentity(c), new Map([[pos, ["fog"]]]));
    expect(wire.g.some((g) => g.id === "fog")).toBe(false);
    expect(wire.g.find((g) => g.id === "ramp")!.rows.map((r) => r[0])).toContain(ramp.rows[0]![0]);
  });

  test("`kindsOfRecords` reads the four page fields the build writes, in a fixed order", () => {
    const m = kindsOfRecords([{ theft: {} }, {}, { fog: {}, bounce: {} }, { phasing: {}, theft: {} }] as never);
    expect([...m]).toEqual([[0, ["theft"]], [2, ["fog", "bounce"]], [3, ["theft", "phasing"]]]);
  });
});

describe("the plan, in words, and which commanders get role groups", () => {
  test("`planWords` names the union of the commanders' plan tags through the given namer, deduplicated, in code-unit order", () => {
    const nameOf = (t: string): string => ({ "enters:elf": "Elf ETBs", "static:cost-reduction": "Cost reducers", "enters:wizard": "Wizard ETBs" }[t] ?? t);
    expect(planWords([["static:cost-reduction", "enters:elf"], ["enters:elf", "enters:wizard"]], nameOf)).toEqual(["Cost reducers", "Elf ETBs", "Wizard ETBs"]);
    expect(planWords([[]], nameOf)).toEqual([]);
  });

  test("the wire carries the plan's words, so the edge can say what the plan is", () => {
    const c = commanders[0]!;
    const wire = commanderRoles([{ pos: c, mx: get(art.index[c]!)!.mx }], ownIdentity(c), inputsOf(), () => 0, ["Cost reducers", "Elf ETBs"]);
    expect(wire.plan).toEqual(["Cost reducers", "Elf ETBs"]);
    expect(commanderRoles([{ pos: c, mx: get(art.index[c]!)!.mx }], ownIdentity(c), inputsOf(), () => 0).plan).toEqual([]);
  });

  test("a commander gets role groups only when it has a matrix row, a plan list and read abilities", () => {
    const mx = [[[0], [], 1]] as never;
    expect(hasRoleGroups({ mx, planTags: [], abilities: [{}] as never })).toBe(true);
    expect(hasRoleGroups({ mx, planTags: [], abilities: [] })).toBe(false); // unread
    expect(hasRoleGroups({ planTags: [], abilities: [{}] as never })).toBe(false); // no matrix row
    expect(hasRoleGroups({ mx, abilities: [{}] as never })).toBe(false); // a pre-#1908 artifact
  });
});

describe("strategy: the edged cards that are on the commander's plan", () => {
  test("every row is `[name, slug, edges, onPlan]` with 1 <= onPlan <= edges, in the tie-break's order, and `n` is the true count", () => {
    let rows = 0;
    for (const c of commanders) {
      const id = ownIdentity(c);
      const { wire, plan } = wireOf([c], id);
      const want = oracleRows([c], id, plan).filter((r) => r.onPlan > 0).sort(tieBreak);
      expect(wire.s.n, art.index[c]!.name).toBe(want.length);
      expect(wire.s.r.map((r) => [r[0], r[2], r[3]]), art.index[c]!.name).toEqual(want.slice(0, ROLE_GROUP_CAP).map((w) => [art.index[w.pos]!.name, w.edges, w.onPlan]));
      for (const r of wire.s.r) { expect(r[3]).toBeGreaterThanOrEqual(1); expect(r[3]).toBeLessThanOrEqual(r[2]); rows++; }
    }
    expect(rows).toBeGreaterThan(0);
  });

  test("an empty plan puts nothing on it, and the edge counts do not move", () => {
    const c = commanders.find((x) => wireOf([x], ownIdentity(x)).wire.s.n > 0)!;
    const full = wireOf([c], ownIdentity(c)).wire;
    const none = commanderRoles([{ pos: c, mx: get(art.index[c]!)!.mx }], ownIdentity(c), inputsOf(), onPlanFor(planFromTags([])));
    expect(none.s).toEqual({ n: 0, r: [] });
    expect(none.g).toEqual(full.g);
  });
});

describe("a pair (`?with=`) and a chosen colour read the union identity, as #1907's readers do", () => {
  const A = at.get("Alisaie Leveilleur")!, B = at.get("Alphinaud Leveilleur")!;
  const id = ["W", "U"];

  test("a card's count is the sum of its two commanders' counts, every group agrees with `readRows`", () => {
    const { wire, plan } = wireOf([A, B], id);
    const rows = oracleRows([A, B], id, plan);
    expect(rows.some((r) => within(art.index[r.pos]!.identity, ["U"]) && !within(art.index[r.pos]!.identity, ["W"]))).toBe(true);
    for (const p of ROLE_PARENTS) {
      const want = rows.filter((r) => parentsOf(r.pos).includes(p.key)).sort(tieBreak);
      const g = wire.g.find((x) => x.id === p.key)!;
      expect(g.n, p.key).toBe(want.length);
      expect(g.rows.map((r) => [r[0], r[2]]), p.key).toEqual(want.slice(0, ROLE_GROUP_CAP).map((w) => [art.index[w.pos]!.name, w.edges]));
      expect(g.total, p.key).toBe(art.index.filter((_, i) => within(art.index[i]!.identity, id) && parentsOf(i).includes(p.key)).length);
    }
    const want = rows.filter((r) => r.onPlan > 0).sort(tieBreak);
    expect(wire.s.n).toBe(want.length);
  });

  test("the two commanders are never listed as each other's cards", () => {
    const { wire } = wireOf([A, B], id);
    for (const g of wire.g) for (const r of g.rows) expect([art.index[A]!.slug, art.index[B]!.slug]).not.toContain(r[1]);
  });
});

describe("determinism: three card orders give the same commander wires", () => {
  const rotate = <T,>(xs: T[], k: number): T[] => [...xs.slice(k), ...xs.slice(0, k)];
  const orders = [POOL, [...POOL].reverse(), rotate(POOL, 7)];
  const wires = (b: ReturnType<typeof build>): string => {
    const pos = b.art.index.flatMap((e, i) => (e.commander ? [i] : []));
    return JSON.stringify(pos.map((c) => {
      const mx = b.get(b.art.index[c]!)!.mx;
      // tag CODES follow corpus order (CEILING #1904): the plan is spelled in names, so every order weighs the same tags.
      const tags = new Set<string>();
      for (const g of mx ?? []) for (const code of [...g[0], ...g[1]]) tags.add(b.store.tags[code]!);
      const plan = planFromTags([...tags].sort().filter((_, i) => i % 2 === 0));
      return [b.art.index[c]!.slug, commanderRoles([{ pos: c, mx }], b.art.index[c]!.identity, { index: b.art.index, kinds: new Map(), tags: b.store.tags, tagCells: b.store.tagCells },
        (codes) => tagSummary(codes.map((x) => b.store.tags[x]!), plan).onPlan)];
    }));
  };
  test("byte-equal", () => {
    const [a, b, c] = orders.map((o) => wires(build(o)));
    expect(b).toBe(a);
    expect(c).toBe(a);
    expect(a.length).toBeGreaterThan(100);
  });
});

describe("the module is a leaf the Pages Function can bundle", () => {
  test("it imports only types and the leaves `card-commanders`, `role-parents` and `role-facts`", () => {
    const src = readFileSync(new URL("./commander-roles.ts", import.meta.url), "utf8");
    const values = [...src.matchAll(/^import\s+(?!type\b)[^;]*?from\s+"([^"]+)"/gm)].map((m) => m[1]);
    expect(values.sort()).toEqual(["./card-commanders.js", "./role-facts.js", "./role-parents.js"]);
    void idOf;
  });
});
