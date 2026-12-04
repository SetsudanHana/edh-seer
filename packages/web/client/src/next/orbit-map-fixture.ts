import type { ThreeGroups } from "@edh-seer/matcher/three-groups";
import type { DeckOrbitData, OrbitData, OrbitEdge, OrbitPair, OrbitRead } from "@edh-seer/matcher/orbit-data";

/** A HAND-BUILT `OrbitData` FOR THE MAP TESTS (#1931): a commander with 18 partners over two groups and "other", edge counts 1 to 3, all three read marks. */
const edge = (from: string, to: string, tag: string, read: OrbitRead, onPlan?: boolean): OrbitEdge => ({
  from, to, tag, text: `${from} ${tag} ${to} (${read})`, read, ...(onPlan === undefined ? {} : { onPlan }),
});
const pair = (a: string, b: string, group: string, edges: OrbitEdge[]): OrbitPair => ({ a, b, group, edges });
const card = (name: string, extra: object = {}) => ({ name, typeLine: "Creature", isToken: false, isLand: false, isCommander: false, read: "grammar" as OrbitRead, ...extra });

export function mapFixture(withPlan = true): DeckOrbitData {
  const cards: OrbitData["cards"] = { Cmdr: card("Cmdr", { isCommander: true }), Solo: card("Solo") };
  const pairs: OrbitPair[] = [];
  const plan = (on: boolean) => (withPlan ? on : undefined);
  // Cmdr - Solo: ONE edge (the commander pair); Solo - Wide: THREE edges (not the commander).
  cards["Wide"] = card("Wide");
  pairs.push(pair("Cmdr", "Solo", "token", [edge("Cmdr", "Solo", "token", "grammar", plan(true))]));
  pairs.push(pair("Solo", "Wide", "token", [edge("Solo", "Wide", "token", "grammar", plan(true)), edge("Wide", "Solo", "dies", "grammar", plan(false)), edge("Solo", "Wide", "sac", "grammar", plan(false))]));
  // Cmdr - Mixed: one model-read and one grammar-read edge.
  cards["Mixed"] = card("Mixed", { read: "model" });
  pairs.push(pair("Cmdr", "Mixed", "token", [edge("Cmdr", "Mixed", "token", "model", plan(false)), edge("Mixed", "Cmdr", "dies", "grammar", plan(false))]));
  cards["Unr"] = card("Unr", { read: "unread" });
  pairs.push(pair("Cmdr", "Unr", "dies", [edge("Cmdr", "Unr", "dies", "unread", plan(false))]));
  for (let i = 0; i < 15; i++) {
    const id = `P${String(i).padStart(2, "0")}`;
    cards[id] = card(id);
    const group = i % 3 === 0 ? "dies" : i % 3 === 1 ? "token" : "other";
    pairs.push(pair("Cmdr", id, group, Array.from({ length: 1 + (i % 3) }, (_, k) => edge("Cmdr", id, `t${k}`, "grammar", plan(k === 0)))));
  }
  // Three cards with no edge at all, one in each of the three groups, and none within two steps of the commander.
  cards["Tax0"] = card("Tax0");
  cards["Unread0"] = card("Unread0", { read: "unread" });
  cards["Read0"] = card("Read0");
  const edges = pairs.reduce((n, p) => n + p.edges.length, 0);
  const onPlan = pairs.reduce((n, p) => n + p.edges.filter((e) => e.onPlan === true).length, 0);
  return {
    cards, pairs,
    groups: [{ key: "token", name: "Tokens", hue: "#3a7bd5", helper: false }, { key: "dies", name: "Dies", hue: "#c0703a", helper: false }],
    totals: { edges, ...(withPlan ? { onPlan } : {}) },
    threeGroup: threeGroupOf(cards, pairs, withPlan), readShare: { grammar: [], model: [], unread: [] },
    capabilities: { walk: "in-place", plan: withPlan, deck: true, repeat: true }, dropped: { reasons: 0, examples: [] },
  };
}

/** The partition `threeGroups` would make for this fixture: Tax0 is role by design (tax), Unread0 and Unr are unread, the rest are read cards. */
function threeGroupOf(cards: OrbitData["cards"], pairs: OrbitPair[], hasPlan: boolean): ThreeGroups {
  const edgesOf = (id: string) => pairs.filter((p) => p.a === id || p.b === id).reduce((n, p) => n + p.edges.length, 0);
  const all = Object.keys(cards).map((name) => ({ name, copies: 1, edges: edgesOf(name), onPlan: hasPlan ? 0 : null }));
  const unread = all.filter((c) => cards[c.name]!.read === "unread");
  const role = all.filter((c) => c.name === "Tax0");
  const read = all.filter((c) => !unread.includes(c) && !role.includes(c));
  return {
    total: all.length, hasPlan, all,
    unread: { count: unread.length, cards: unread, noState: 0, noStateCards: [], noKinds: 0, noKindsCards: [] },
    role: { count: role.length, cards: role, roles: [{ role: "tax", count: role.length, cards: role }] },
    read: { count: read.length, cards: read, bins: [] },
  };
}
