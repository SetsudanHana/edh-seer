/** THE ENGINE CENSUS'S POPULATION STATISTICS (sim event-engine redesign, unit E0 = CF0; #1995). No Mongo, no file I/O: `engine-census.ts` reads, this file counts.
 *  The clause classifier (the definitions: inputs, vocabularies, `classifyClause`, `classifyCard`) moved to `@edh-seer/matcher/sim-clause-census` (unit E5c), so the product sim can
 *  classify a card from a `DeckCard`; it is re-exported here, so every importer keeps working. REPORT-ONLY: nothing here is read by the engine, the matcher or derive. */
import {
  LEVELS, LINK_NAMES, STEP_RANK, isStepOp,
  type AbilityLike, type CardCensus, type ClauseCensus, type Level, type LinkName, type Step, type StoredClause, type Verdict,
} from "@edh-seer/matcher/sim-clause-census";
export * from "@edh-seer/matcher/sim-clause-census";

// ---------------------------------------------------------------------------------------------------------------------------------------------------------
// Population statistics.

/** The advisor's quantile (floor index), so a per-deck figure compares with theirs. */
export function quantile(sorted: readonly number[], p: number): number {
  if (sorted.length === 0) return NaN;
  return sorted[Math.floor((sorted.length - 1) * p)]!;
}
export interface Spread { min: number; p25: number; median: number; p75: number; max: number }
export function spread(values: readonly number[]): Spread {
  const s = [...values].sort((a, b) => a - b);
  return { min: s[0] ?? NaN, p25: quantile(s, 0.25), median: quantile(s, 0.5), p75: quantile(s, 0.75), max: s[s.length - 1] ?? NaN };
}

export interface PopCard { id: string; name: string; isLand: boolean; decks: number; census: CardCensus }
export interface PopDeck { id: string; cardIds: string[] }

export interface WorklistRow { id: string; name: string; decks: number; step: Step; class: Verdict; reasons: string[] }

/** Per deck: the share of its distinct nonland cards with rules text that are executable at each level; the drawback-unhandled share beside it. */
export function deckShares(decks: readonly PopDeck[], byId: ReadonlyMap<string, PopCard>): { perDeck: { id: string; n: number; now: number; cf1: number; cf12: number; drawbackUnhandled: number; linkUncarried: number }[]; spreads: Record<"now" | "cf1" | "cf12" | "drawbackUnhandled" | "linkUncarried", Spread> } {
  const perDeck = decks.map((d) => {
    const cards = [...new Set(d.cardIds)].map((id) => byId.get(id)).filter((c): c is PopCard => c !== undefined && !c.isLand && c.census.hasRules);
    const n = cards.length;
    const share = (f: (c: PopCard) => boolean): number => (n === 0 ? 0 : cards.filter(f).length / n);
    return {
      id: d.id, n,
      now: share((c) => c.census.executable.now), cf1: share((c) => c.census.executable.cf1), cf12: share((c) => c.census.executable.cf12),
      drawbackUnhandled: share((c) => c.census.clauses.some((k) => k.rules && !k.executable.now && k.holdsDrawback)),
      linkUncarried: share((c) => c.census.clauses.some((k) => k.links.some((l) => l.carriedBy !== "derive"))),
    };
  });
  const sp = (k: "now" | "cf1" | "cf12" | "drawbackUnhandled" | "linkUncarried"): Spread => spread(perDeck.map((p) => p[k]));
  return { perDeck, spreads: { now: sp("now"), cf1: sp("cf1"), cf12: sp("cf12"), drawbackUnhandled: sp("drawbackUnhandled"), linkUncarried: sp("linkUncarried") } };
}

/** Every card not executable now, by deck weight (then name). `step` is when it first becomes executable. */
export function worklist(cards: readonly PopCard[]): WorklistRow[] {
  return cards
    .filter((c) => c.census.hasRules && !c.census.executable.now)
    .map((c): WorklistRow => ({ id: c.id, name: c.name, decks: c.decks, step: c.census.step as Step, class: c.census.class === "none" ? "unknown" : c.census.class, reasons: c.census.reasons }))
    .sort((a, b) => b.decks - a.decks || (a.name < b.name ? -1 : 1));
}

export interface LinkTableRow { link: LinkName; printed: number; derive: number; stored: number; grammar: number; grammarReads: number; uncarried: number }
export interface Counts { [k: string]: number }

/** The clause-level tables over the whole population (each distinct card once). */
export function clauseTables(cards: readonly PopCard[]): {
  segKinds: Counts; clauses: number; rulesClauses: number; multiAbility: number; abilitiesInMulti: number; multiSentence: number;
  linkTable: LinkTableRow[]; clausesWithLink: number; clausesLinkUncarried: number; cardsLinkUncarried: number;
  byClass: Record<Verdict, number>; holdsDrawbackUnhandled: number; unhandledNow: number; reasonCounts: Counts; actionOutsideCounts: Counts; stepCounts: Counts;
  order: { comparable: number; differs: number; grammar: { comparable: number; differs: number }; words: { comparable: number; differs: number }; examples: string[] };
  levels: Record<Level, { clauses: number; cards: number }>; laterNeeds: Counts;
  /** Clauses whose stored action is `other`, by the first 46 characters of their text (clauses, deck slots). */
  otherByText: Record<string, { clauses: number; slots: number }>;
} {
  const segKinds: Counts = {};
  let clauses = 0, rulesClauses = 0, multiAbility = 0, abilitiesInMulti = 0, multiSentence = 0, clausesWithLink = 0, clausesLinkUncarried = 0, cardsLinkUncarried = 0, unhandledNow = 0;
  const lt = new Map<LinkName, LinkTableRow>(LINK_NAMES.map((l) => [l, { link: l, printed: 0, derive: 0, stored: 0, grammar: 0, grammarReads: 0, uncarried: 0 }]));
  const byClass: Record<Verdict, number> = { benefit: 0, drawback: 0, unknown: 0 };
  let holdsDrawbackUnhandled = 0;
  const reasonCounts: Counts = {}, actionOutsideCounts: Counts = {}, stepCounts: Counts = {}, laterNeeds: Counts = {};
  const order = { comparable: 0, differs: 0, grammar: { comparable: 0, differs: 0 }, words: { comparable: 0, differs: 0 }, examples: [] as string[] };
  const levels: Record<Level, { clauses: number; cards: number }> = { now: { clauses: 0, cards: 0 }, cf1: { clauses: 0, cards: 0 }, cf12: { clauses: 0, cards: 0 } };
  const otherByText: Record<string, { clauses: number; slots: number }> = {};
  const bump = (o: Counts, k: string): void => { o[k] = (o[k] ?? 0) + 1; };
  for (const c of cards) {
    let cardUncarried = false;
    for (const lv of Object.keys(LEVELS) as Level[]) if (c.census.hasRules && c.census.executable[lv]) levels[lv].cards++;
    for (const k of c.census.clauses) {
      bump(segKinds, k.kind);
      if (k.kind === "ability" || k.kind === "mode" || k.kind === "chapter" || k.kind === "granted") clauses++;
      if (!k.rules) continue;
      rulesClauses++;
      for (const lv of Object.keys(LEVELS) as Level[]) if (k.executable[lv]) levels[lv].clauses++;
      if (k.nAbilities >= 2) { multiAbility++; abilitiesInMulti += k.nAbilities; }
      if (k.sentences >= 2) multiSentence++;
      let anyLink = false, anyUncarried = false;
      for (const l of k.links) {
        anyLink = true;
        const row = lt.get(l.name)!;
        row.printed++; if (l.derive && l.name !== "then") row.derive++; if (l.stored) row.stored++; if (l.grammar) row.grammar++; if (k.grammar.clauseRead) row.grammarReads++;
        if (l.name !== "then" && !l.derive) { row.uncarried++; anyUncarried = true; }
      }
      if (anyLink) clausesWithLink++;
      if (anyUncarried) { clausesLinkUncarried++; cardUncarried = true; }
      if (!k.executable.now) {
        unhandledNow++; byClass[k.class]++; if (k.holdsDrawback) holdsDrawbackUnhandled++; bump(stepCounts, k.step);
        for (const r of k.reasons) bump(reasonCounts, r.text.split(":")[0]!);
        for (const v of k.actionsOutside) bump(actionOutsideCounts, k.emitActions.includes(v) ? `${v} (event)` : v);
      }
      for (const n of k.laterNeeds) bump(laterNeeds, n);
      if (k.actions.includes("other")) { const t = k.text.toLowerCase().replace(/\d+/g, "N").slice(0, 46); const e = (otherByText[t] ??= { clauses: 0, slots: 0 }); e.clauses++; e.slots += c.decks; }
      if (k.order.comparable) {
        order.comparable++; const src = k.order.source!; order[src].comparable++;
        if (!k.order.same) { order.differs++; order[src].differs++; if (order.examples.length < 15) order.examples.push(`${c.name}: stored ${k.order.stored!.join(">")} | printed ${k.order.printed!.join(">")} (${src})`); }
      }
    }
    if (cardUncarried) cardsLinkUncarried++;
  }
  return { segKinds, clauses, rulesClauses, multiAbility, abilitiesInMulti, multiSentence, linkTable: [...lt.values()], clausesWithLink, clausesLinkUncarried, cardsLinkUncarried, byClass, holdsDrawbackUnhandled, unhandledNow, reasonCounts, actionOutsideCounts, stepCounts, order, levels, laterNeeds, otherByText };
}

// ---------------------------------------------------------------------------------------------------------------------------------------------------------
// Ability-level figures (the advisor's r3 and revision 1's), over the distinct cards of the population.

export interface AbilityFigures {
  abilities: number; emptyKind: number; cardsWithEmptyKind: number; emitsOfEmpty: Counts;
  optionalAbilities: number; storedOptionalActions: number; mayClauses: number; mayStored: number; mayDerive: number;
  oppTriggerVerbs: Counts; oppTriggerCards: number; anyControlCards: number; selfCastTriggers: number; selfCastTriggerCards: number;
  ownDrawClauses: number; ownDrawWithOutsideSibling: number; selfLoss: number; manaRider: number; refusedTrigger: number;
  cardsUnknownTriggers: number; cardsUnclaimed: number;
}
/** Effect kinds E5b's revision-1 list names (draw, mana, tutor, tokens, counters, life, mill, recursion): a sibling outside it is "out of list". Revision 1's measure was by Effect.kind; this is the one place that is. */
const REV1_EFFECT_LIST: ReadonlySet<string> = new Set(["draw-card", "mana-generation", "search", "token-generation", "counter-placement", "life-gain", "player-life-loss", "mill", "graveyard-recursion", "untap", "enters-with-counters"]);
const ANY_CONTROL_VERBS: ReadonlySet<string> = new Set(["cast", "draw", "upkeep", "end-step", "begin-combat", "land-play"]);

export interface FigureCard { id: string; abilities: readonly AbilityLike[]; stored?: readonly StoredClause[]; census: CardCensus }
export function abilityFigures(cards: readonly FigureCard[]): AbilityFigures {
  const f: AbilityFigures = {
    abilities: 0, emptyKind: 0, cardsWithEmptyKind: 0, emitsOfEmpty: {}, optionalAbilities: 0, storedOptionalActions: 0, mayClauses: 0, mayStored: 0, mayDerive: 0,
    oppTriggerVerbs: {}, oppTriggerCards: 0, anyControlCards: 0, selfCastTriggers: 0, selfCastTriggerCards: 0,
    ownDrawClauses: 0, ownDrawWithOutsideSibling: 0, selfLoss: 0, manaRider: 0, refusedTrigger: 0, cardsUnknownTriggers: 0, cardsUnclaimed: 0,
  };
  for (const c of cards) {
    let empty = false, opp = false, anyCtl = false, selfCast = false;
    for (const a of c.abilities) {
      f.abilities++;
      if (a.optional === true) f.optionalAbilities++;
      if (a.claimsNothing === "self-loss") f.selfLoss++;
      if (a.claimsNothing === "mana-rider") f.manaRider++;
      if (a.claimsNothing === "refused-trigger") f.refusedTrigger++;
      if (a.effect?.kind === "") { f.emptyKind++; empty = true; for (const e of a.emits ?? []) f.emitsOfEmpty[e.verb] = (f.emitsOfEmpty[e.verb] ?? 0) + 1; }
      if (a.kind === "triggered") {
        const verbs = a.trigger?.verbs ?? [];
        if (a.trigger?.subject?.control === "opp") { opp = true; for (const v of verbs) f.oppTriggerVerbs[v] = (f.oppTriggerVerbs[v] ?? 0) + 1; }
        if (a.trigger?.subject?.control === "any" && verbs.some((v) => ANY_CONTROL_VERBS.has(v))) anyCtl = true;
        if (verbs.includes("cast") && a.trigger?.subject?.self === true) { f.selfCastTriggers++; selfCast = true; }
      }
    }
    for (const s of c.stored ?? []) for (const a of s.actions ?? []) if (a.optional === true) f.storedOptionalActions++;
    if (empty) f.cardsWithEmptyKind++;
    if (opp) f.oppTriggerCards++;
    if (anyCtl) f.anyControlCards++;
    if (selfCast) f.selfCastTriggerCards++;
    if (c.census.unknownTriggers) f.cardsUnknownTriggers++;
    if (c.census.unclaimed) f.cardsUnclaimed++;
    // Own-draw clauses: a clause with a draw-card ability of ours; its siblings are the clause's other abilities.
    const byClause = new Map<number, AbilityLike[]>();
    for (const a of c.abilities) if (a.clause !== undefined) byClause.set(a.clause, [...(byClause.get(a.clause) ?? []), a]);
    for (const abs of byClause.values()) {
      if (!abs.some((a) => a.effect?.kind === "draw-card" && a.effect.subject?.control !== "opp")) continue;
      f.ownDrawClauses++;
      if (abs.some((a) => !REV1_EFFECT_LIST.has(a.effect?.kind ?? ""))) f.ownDrawWithOutsideSibling++;
    }
    for (const k of c.census.clauses) {
      const may = k.links.find((l) => l.name === "may");
      if (!may || !k.rules) continue;
      f.mayClauses++; if (may.stored) f.mayStored++; if (may.derive) f.mayDerive++;
    }
  }
  return f;
}

/** The headline over a set of classified cards: clauses (of rules clauses) and cards (with rules text) executable at each level. */
export interface Headline { rulesClauses: number; rulesCards: number; now: { clauses: number; cards: number }; cf1: { clauses: number; cards: number }; cf12: { clauses: number; cards: number } }
export function headline(cards: readonly CardCensus[]): Headline {
  const h: Headline = { rulesClauses: 0, rulesCards: 0, now: { clauses: 0, cards: 0 }, cf1: { clauses: 0, cards: 0 }, cf12: { clauses: 0, cards: 0 } };
  for (const c of cards) {
    if (c.hasRules) { h.rulesCards++; for (const l of ["now", "cf1", "cf12"] as const) if (c.executable[l]) h[l].cards++; }
    for (const k of c.clauses) if (k.rules) { h.rulesClauses++; for (const l of ["now", "cf1", "cf12"] as const) if (k.executable[l]) h[l].clauses++; }
  }
  return h;
}

// ---------------------------------------------------------------------------------------------------------------------------------------------------------
// Which outside verb buys what (E5b's verb list is the owner's decision), CF2's composition, and CF3-CF5 sizing.

interface ClauseInfo { w: number; hard: boolean; out: readonly string[]; trig: readonly string[] }
function infoOf(k: ClauseCensus): ClauseInfo {
  let w = 0, hard = false;
  for (const r of k.reasons) {
    const rank = STEP_RANK[r.step];
    if (rank <= STEP_RANK.grammar) w = Math.max(w, rank);
    else if (r.step === "kind" || r.text === "unit: none read" || r.text === "unit: no clause record" || r.text === "trigger: none derived") hard = true;
  }
  return { w, hard, out: k.e4aLand ? [] : k.actionsOutside, trig: k.triggerOutside };
}
export interface Gain { clauses: number; cards: number; slots: number }
export interface GainRow extends Gain { verb: string }
export interface MarginalLevel { base: Gain; totals: Gain; rows: GainRow[]; greedy: GainRow[]; all: Gain; triggerRows: GainRow[]; groups: { action: Gain; unit: Gain; both: Gain } }

/** For each level: what is executable with no outside verb added (base), what each outside action verb adds ALONE (rows, by deck-slot gain), a greedy cumulative order by deck slots, and everything added.
 *  `triggerRows` is the same for one trigger verb outside E5b's trigger list. A clause with a hard reason (a unit nobody builds, no clause record, no derived trigger) is never cleared. */
export function marginalGains(cards: readonly PopCard[], greedySteps = 14): Record<Level, MarginalLevel> {
  const rc = cards.filter((c) => c.census.hasRules).map((c) => ({ decks: c.decks, cl: c.census.clauses.filter((k) => k.rules).map(infoOf) }));
  const totals: Gain = { clauses: rc.reduce((n, c) => n + c.cl.length, 0), cards: rc.length, slots: rc.reduce((n, c) => n + c.decks, 0) };
  const actionVerbs = new Set<string>(), trigVerbs = new Set<string>();
  for (const c of rc) for (const k of c.cl) { for (const v of k.out) actionVerbs.add(v); for (const v of k.trig) trigVerbs.add(v); }
  const score = (L: number, addA: ReadonlySet<string>, addT: ReadonlySet<string>): Gain => {
    let clauses = 0, nCards = 0, slots = 0;
    for (const c of rc) {
      let all = true;
      for (const k of c.cl) {
        if (!k.hard && k.w <= L && k.out.every((v) => addA.has(v)) && k.trig.every((v) => addT.has(v))) clauses++; else all = false;
      }
      if (all) { nCards++; slots += c.decks; }
    }
    return { clauses, cards: nCards, slots };
  };
  const none = new Set<string>();
  const out = {} as Record<Level, MarginalLevel>;
  for (const lv of Object.keys(LEVELS) as Level[]) {
    const L = LEVELS[lv];
    const base = score(L, none, none);
    const gain = (g: Gain): Gain => ({ clauses: g.clauses - base.clauses, cards: g.cards - base.cards, slots: g.slots - base.slots });
    const rows = [...actionVerbs].map((v): GainRow => ({ verb: v, ...gain(score(L, new Set([v]), none)) })).filter((r) => r.clauses > 0).sort((a, b) => b.slots - a.slots || b.clauses - a.clauses || (a.verb < b.verb ? -1 : 1));
    const triggerRows = [...trigVerbs].map((v): GainRow => ({ verb: v, ...gain(score(L, none, new Set([v]))) })).filter((r) => r.clauses > 0).sort((a, b) => b.slots - a.slots || (a.verb < b.verb ? -1 : 1));
    const added = new Set<string>();
    const greedy: GainRow[] = [];
    for (let i = 0; i < greedySteps; i++) {
      let best: { v: string; g: Gain } | undefined;
      for (const v of actionVerbs) { if (added.has(v)) continue; const g = score(L, new Set([...added, v]), none); if (!best || g.slots > best.g.slots || (g.slots === best.g.slots && g.clauses > best.g.clauses)) best = { v, g }; }
      if (!best) break;
      added.add(best.v);
      greedy.push({ verb: best.v, ...best.g });
    }
    const act = new Set([...actionVerbs].filter((v) => isStepOp(v))), uni = new Set([...actionVerbs].filter((v) => !isStepOp(v)));
    out[lv] = { base, totals, rows, greedy, all: score(L, actionVerbs, trigVerbs), triggerRows, groups: { action: score(L, act, none), unit: score(L, uni, none), both: score(L, actionVerbs, none) } };
  }
  return out;
}

/** What holds the cards whose first step is CF2: who alone, an own link by word, or both. */
export function cf2Composition(cards: readonly PopCard[]): { key: string; cards: number; slots: number; examples: string[] }[] {
  const g = new Map<string, { cards: number; slots: number; examples: string[] }>();
  for (const c of cards) {
    if (c.census.step !== "CF2") continue;
    const keys = new Set<string>();
    for (const k of c.census.clauses) {
      if (!k.rules || k.executable.cf1) continue;
      for (const r of k.reasons) {
        if (r.step !== "CF2") continue;
        if (r.text.startsWith("who")) keys.add("who");
        else keys.add(`link: ${k.links.filter((l) => l.carriedBy === "CF2").map((l) => l.name).join("+")}`);
      }
    }
    const key = [...keys].sort().join(" & ");
    const e = g.get(key) ?? { cards: 0, slots: 0, examples: [] };
    e.cards++; e.slots += c.decks; if (e.examples.length < 4) e.examples.push(c.name);
    g.set(key, e);
  }
  return [...g].map(([key, v]) => ({ key, ...v })).sort((a, b) => b.slots - a.slots);
}

/** CF3-CF5 are not sized by this census. Reported only, among the clauses (and cards) executable at each level: printed counted amounts with no scaling record, printed durations, cards holding a parameterised keyword. */
export function laterSizing(cards: readonly PopCard[]): Record<Level, { countedNoScaling: number; duration: number; keywordCards: number }> {
  const out = {} as Record<Level, { countedNoScaling: number; duration: number; keywordCards: number }>;
  for (const lv of Object.keys(LEVELS) as Level[]) {
    let countedNoScaling = 0, duration = 0, keywordCards = 0;
    for (const c of cards) {
      if (!c.census.hasRules) continue;
      for (const k of c.census.clauses) if (k.rules && k.executable[lv]) { if (k.countedNoScaling) countedNoScaling++; if (k.duration) duration++; }
      if (c.census.executable[lv] && c.census.keywordParams) keywordCards++;
    }
    out[lv] = { countedNoScaling, duration, keywordCards };
  }
  return out;
}
