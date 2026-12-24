/** THE MOVE INSTRUMENT OF THE OPTION `moreTriggers`, pure half (`sim-engine-move.ts --mode triggers`; #1993). No Mongo, no Node import. Two arms, the product call as it ships (OFF) and the same with `moreTriggers` (ON), each greedy and hold-up, paired per game on the entry's seed and per-game streams.
 *
 *  NO MEASURE WITHOUT THE RULES: the rules are the owner's and are frozen before any run. `RULES_SHA` is the sha256 of that file; until it is set here, and unless the file is given, the mode compares nothing. `--dry` plays the same games and says only what is below: the touched cards, the trace, the faults and whether every moved game is explained.
 *  A GAME MOVED when anything of it differs: its log (every card seen, drawn, cast, played, found, discarded, put into or taken off the battlefield, every trigger, ability, payment and mana spent, with the hand, life, library and graveyard at each) or a counter the entry reads per game.
 *  THE TOUCHED CARDS are read off the engine (`CardReading`), deck by deck: `touchedOf`. */
import type { CardReading, TriggerReading } from "@edh-seer/matcher/sim-engine-legacy";

/** The sha256 of the frozen rules. Undefined: no rules are frozen, and nothing is compared. */
export const RULES_SHA: string | undefined = undefined;
/** The size the rules are written for. */
export const REGISTERED = { decks: 277, trials: 2000, turns: 10 } as const;
/** Why the run may not be made, or undefined. `sha`: of the rules file given, absent when none was; `short`: what makes the run less than the registered one (`shortOf`). Asked before a deck is loaded: the decks are compared once, whole, and never in part to look first. A dry run takes no rules, for it measures nothing. */
export function refusal(dry: boolean, sha: string | undefined, short: readonly string[], frozen: string | undefined = RULES_SHA): string | undefined {
  if (dry) return sha === undefined ? undefined : "--dry measures nothing and takes no --prereg";
  if (frozen === undefined) return "no rules are frozen (RULES_SHA is not set): only --dry may be run";
  if (sha === undefined) return "no --prereg <the frozen rules>, and without them only --dry may be run";
  if (sha !== frozen) return `the rules given have sha256 ${sha}, the frozen ones ${frozen}`;
  return short.length > 0 ? `the decks are compared only in the registered run (${REGISTERED.decks} decks, ${REGISTERED.trials} games): ${short.join(", ")}` : undefined;
}
/** What makes a run less than the registered one. */
export function shortOf(r: { realDecks: number; trials: number; only: readonly string[]; skip: readonly string[]; dirty: boolean }): string[] {
  return [r.only.length > 0 && `--only ${r.only.join(",")}`, r.skip.length > 0 && `--skip ${r.skip.join(",")}`, r.trials !== REGISTERED.trials && `--trials ${r.trials}`, r.dirty && "a dirty tree", r.realDecks !== REGISTERED.decks && `${r.realDecks} real decks`].filter((x) => x !== false);
}

// --- the touched cards
export const KINDS = ["header", "paid", "filter", "step or Nth", "condition", "limit", "batch", "another card"] as const;
export type Kind = (typeof KINDS)[number];
export interface Touched { name: string; kinds: Kind[]; /** The kinds of each clause of it that the option starts, stops or changes. */ clauses: { clause: number; kinds: Kind[]; why: string }[] }
const STEPS: ReadonlySet<string> = new Set(["first-main", "second-main", "draw-step", "begin-combat"]);
type Asks = NonNullable<TriggerReading["asks"]>;
/** The kinds of a clause, by what the engine says it asks: none of the others is a plain header, trusted now. */
export function kindsOf(x: { events: readonly string[]; paid: boolean; asks?: Asks; filter: boolean }): Kind[] {
  const a = x.asks ?? {}, out: Kind[] = [];
  if (x.paid) out.push("paid");
  if (x.filter || a.counter !== undefined) out.push("filter");
  if (a.nth !== undefined || x.events.some((e) => STEPS.has(e))) out.push("step or Nth");
  if (a.if !== undefined) out.push("condition");
  if (a.oncePerTurn === true || a.doOnce === true) out.push("limit");
  if (a.batch === true) out.push("batch");
  return out.length > 0 ? out : ["header"];
}
const some = (xs: readonly string[], n = 6): string => `${xs.slice(0, n).join(", ")}${xs.length > n ? `, and ${xs.length - n} more` : ""}`;
/** THE TOUCHED CARDS OF A DECK: every card with a clause that runs in one arm alone, and every card with a trigger that runs in both and is not the same trigger: it hears other cards, something of ours can silence it, or it asks for something.
 *  A clause takes its kinds from what the engine read otherwise of it (`CardReading.trusted`). One that is stored as it was and runs now takes those of its card's other clauses, which had kept it back; where the card has none, another card of the deck did (what can die in it), and the kind says so.
 *  `blind` (tests): one kind is not read. `outside`: the cards the engine reads differently in the two arms and none of this names, which should be none. */
export function touchedOf(off: readonly CardReading[], on: readonly CardReading[], blind?: Kind): { touched: Map<string, Touched>; outside: string[] } {
  const touched = new Map<string, Touched>(), outside = new Set<string>(), id = (r: CardReading): string => `${r.commander ? 1 : 0}${r.name}`, ON = new Map(on.map((r) => [id(r), r]));
  if (ON.size !== off.length) throw new Error("triggers: the two arms do not read the same cards");
  for (const o of off) {
    const n = ON.get(id(o));
    if (n === undefined) throw new Error(`triggers: ${o.name} is read in one arm and not in the other`);
    const runs = (r: CardReading): number[] => [...r.run, ...r.acts.map((x) => x.clause)], was = runs(o), now = runs(n), clauses: Touched["clauses"] = [];
    const own = (c: number): Kind[] | undefined => { const t = n.trusted.find((x) => x.clause === c); return t === undefined ? undefined : t.tokens ? ["filter"] : kindsOf(t); };
    const kept = [...new Set(n.trusted.flatMap((t) => own(t.clause)!))];
    for (const c of new Set([...was, ...now])) {
      if (was.includes(c) !== now.includes(c)) {
        const starts = now.includes(c), mine = own(c), kinds: Kind[] = mine ?? (kept.length > 0 ? kept : ["another card"]);
        clauses.push({ clause: c, kinds, why: `${starts ? "runs only with the option on" : "runs only with the option off"}${mine !== undefined ? "" : kept.length > 0 ? ", with the card's other clauses read" : ", by another card of the deck"}` });
        continue;
      }
      const a = o.triggers.find((x) => x.clause === c), b = n.triggers.find((x) => x.clause === c);
      if (a === undefined || b === undefined) continue;
      const lost = a.hears.filter((x) => !b.hears.includes(x)), more = b.hears.filter((x) => !a.hears.includes(x)), asks = JSON.stringify([a.pay, a.asks]) !== JSON.stringify([b.pay, b.asks]);
      if (lost.length + more.length + b.silencedBy.length === 0 && !asks) continue;
      const kinds = new Set<Kind>(lost.length + more.length + b.silencedBy.length > 0 ? ["filter"] : []);
      if (asks) for (const k of kindsOf({ events: b.events, paid: b.pay !== undefined, ...(b.asks === undefined ? {} : { asks: b.asks }), filter: false })) kinds.add(k);
      clauses.push({ clause: c, kinds: [...kinds], why: `runs in both arms, and ${[lost.length > 0 && `no longer hears ${some(lost)}`, more.length > 0 && `also hears ${some(more)}`, b.silencedBy.length > 0 && `is silent beside ${some(b.silencedBy)}`, asks && "asks for more"].filter((x) => x !== false).join("; ")}` });
    }
    const read = clauses.map((x) => ({ ...x, kinds: x.kinds.filter((k) => k !== blind) })).filter((x) => x.kinds.length > 0).sort((x, y) => x.clause - y.clause);
    if (read.length > 0) { const t = touched.get(o.name); touched.set(o.name, { name: o.name, kinds: KINDS.filter((k) => read.some((x) => x.kinds.includes(k)) || t?.kinds.includes(k) === true), clauses: t === undefined ? read : [...t.clauses, ...read] }); }
    else { const plain = (r: CardReading): string => JSON.stringify({ ...r, trusted: [] }); if (plain(o) !== plain(n)) outside.add(o.name); }
  }
  return { touched, outside: [...outside].filter((x) => !touched.has(x)).sort() };
}

// --- what a run is held to
/** THE FAULTS, each its own check, all of them 0 in a sound run. The first five are read off the trace by `makeWatch`, with nothing taken from the engine but what it did and what the card asks. */
export const FAULTS = {
  limit: "a limit broken",
  unpaid: "a paid effect without its payment",
  planned: "a payment that a planned spell needed",
  spare: "a card discarded for a card that was not spare",
  bound: "a bound reached",
  same: "a deck without a touched card that is not the same, byte for byte",
  check: "a check of the engine that threw",
  product: "a run that is not the product's",
  outside: "a card read otherwise that is not named",
} as const;
export type Fault = keyof typeof FAULTS;
export type Broken = Record<Fault, { n: number; first: string[] }>;
export const noFaults = (): Broken => Object.fromEntries(Object.keys(FAULTS).map((k) => [k, { n: 0, first: [] }])) as unknown as Broken;
export function broke(b: Broken, k: Fault, what: string): void { b[k].n++; if (b[k].first.length < 5) b[k].first.push(what); }

/** What one clause of a touched card did in the ON arm. `uses`: of an activated one. */
export interface Did { card: string; clause: number; kinds: Kind[]; fires: number; resolved: number; offered: number; made: number; refused: Record<string, number>; /** The condition was false as it resolved. */ falseThen: number; /** Done already this turn as it resolved. */ already: number; uses: number }

// --- the figures
export const MEASURES = ["cards seen by T8", "cards seen by T10", "spells cast by T10", "lands on the battlefield at T8", "mana spent by T10", "turns with nothing to do", "hand at T8", "hand at T10", "life at T10", "mulligans"] as const;
export type Measure = (typeof MEASURES)[number];
/** The paired sums of one figure over some games: n, OFF, ON, the differences ON - OFF and their squares. */
export interface Sums { n: number; old: number; now: number; d: number; d2: number }
export const noSums = (): Sums => ({ n: 0, old: 0, now: 0, d: 0, d2: 0 });
export function addTo(s: Sums, old: number, now: number): void { const d = now - old; s.n++; s.old += old; s.now += now; s.d += d; s.d2 += d * d; }
export interface Change { n: number; old: number; now: number; mean: number; se: number; clustered: number }
/** The change over the games of every deck: the plain standard error (each game its own draw, as `pairedStats`) and the one that takes the games of a deck together (a ratio estimate over decks), which the games of one deck, sharing its cards, ask for. */
export function changeOf(decks: readonly Sums[]): Change {
  let n = 0, old = 0, now = 0, d = 0, d2 = 0;
  for (const s of decks) { n += s.n; old += s.old; now += s.now; d += s.d; d2 += s.d2; }
  const mean = n === 0 ? 0 : d / n, held = decks.filter((s) => s.n > 0);
  let q = 0;
  for (const s of held) q += (s.d - mean * s.n) ** 2;
  return { n, old: n === 0 ? 0 : old / n, now: n === 0 ? 0 : now / n, mean, se: n < 2 ? 0 : Math.sqrt(Math.max(0, d2 - n * mean * mean) / (n - 1) / n), clustered: held.length < 2 ? 0 : Math.sqrt((q * held.length) / (held.length - 1)) / n };
}
/** The games a figure is taken over: all; those that moved; those in which the ON arm made a payment; those that moved with a touched card of a kind seen at or before the first difference; and those with no other kind seen. */
export const GROUPS = ["pooled", "moved", "a payment made", ...KINDS.flatMap((k) => [`${k}` as const, `${k}, alone` as const])] as const;
export type Group = (typeof GROUPS)[number];
export type Figures = Partial<Record<Group, Record<Measure, Sums>>>;
export function addGame(f: Figures, g: Group, old: Record<Measure, number>, now: Record<Measure, number>): void {
  const row = (f[g] ??= Object.fromEntries(MEASURES.map((m) => [m, noSums()])) as Record<Measure, Sums>);
  for (const m of MEASURES) addTo(row[m], old[m], now[m]);
}

export const PLAY = ["greedy", "hold-up"] as const;
export type Play = (typeof PLAY)[number];
/** WHAT EXPLAINS A MOVED GAME, the first that holds: at or before its first difference a touched clause triggered or was used; a touched card was cast or entered; one was in a hand of seven, drawn or found; one was in the command zone (true of every game of its deck, so nothing can fail there); or the arms part first at a tutor's choice whose pool holds a touched card that moves it (amendment 1 of the last comparison). */
export const REASONS = ["it triggered", "it was in play", "it was in hand", "it was in the command zone", "a tutor's choice"] as const;
export type Reason = (typeof REASONS)[number];
export const noReasons = (): Record<Reason, number> => Object.fromEntries(REASONS.map((r) => [r, 0])) as Record<Reason, number>;
export interface Unexplained { deck: string; play: Play; seed: number; trial: number; turn: number; off: string; on: string }
/** One deck, greedy or hold-up, ON against OFF. `moved` and `reasons` are for the attribution; a dry run writes neither count. */
export interface TriggersRow { deck: string; play: Play; games: number; moved: number; counterOnly: number; reasons: Record<Reason, number>; unexplained: number; firstUnexplained: Unexplained[]; identical: boolean; /** Absent in a dry run: it is not worked out. */ figures?: Figures }
export interface TriggersDeck { deck: string; seed: number; touched: Touched[]; commanders: string[]; rows: TriggersRow[]; did: (Did & { play: Play })[]; faults: Broken; ms: number }

// --- the verdict
export interface Gate { rule: string; pass: boolean; detail: string }
const sg = (x: number, k = 4): string => (x >= 0 ? "+" : "") + x.toFixed(k);
const say = (c: Change): string => `${sg(c.mean)} (se ${c.se.toFixed(4)}, by deck ${c.clustered.toFixed(4)}, ${c.n} games)`;
export const down = (c: Pick<Change, "mean" | "se">): boolean => c.mean < 0 && -c.mean > 2 * c.se;
export const overDecks = (decks: readonly TriggersDeck[], p: Play, g: Group, m: Measure): Change => changeOf(decks.flatMap((d) => d.rows.filter((r) => r.play === p).map((r) => r.figures?.[g]?.[m] ?? noSums())));
/** The faults and the attribution, which a dry run asks too; `full`: every deck of the registered run was played, so every kind must be found in some deck (the engine names none "another card" today, so that one need not be). */
export function soundness(decks: readonly TriggersDeck[], full: boolean): Gate[] {
  const gates = (Object.keys(FAULTS) as Fault[]).map((k): Gate => { const n = decks.reduce((x, d) => x + d.faults[k].n, 0); return { rule: `none: ${FAULTS[k]}`, pass: n === 0, detail: `${n}${n === 0 ? "" : `: ${decks.flatMap((d) => d.faults[k].first.map((x) => `${d.deck} ${x}`)).slice(0, 10).join("; ")}`}` }; });
  const un = decks.flatMap((d) => d.rows).reduce((n, r) => n + r.unexplained, 0), missing = decks.filter((d) => d.faults.check.n + d.faults.bound.n === 0 && d.rows.length !== PLAY.length).map((d) => d.deck);
  const none = KINDS.filter((k) => k !== "another card" && !decks.some((d) => d.touched.some((t) => t.kinds.includes(k))));
  gates.push({ rule: "every moved game is explained", pass: un === 0 && missing.length === 0, detail: `${un} unexplained${missing.length === 0 ? "" : `; no games of ${missing.join(", ")}`}` });
  if (full) gates.push({ rule: "every kind of touched card is in some deck", pass: none.length === 0, detail: none.length === 0 ? "yes" : `NO CARD READ as ${none.join(", ")}` });
  return gates;
}
/** THE DRAFT RULES of the plan (section 7), to be made the frozen ones or replaced by them as `RULES_SHA` is set. */
export function draftRules(decks: readonly TriggersDeck[]): Gate[] {
  const ask = (rule: string, g: Group, m: Measure): Gate => { const c = PLAY.map((p) => ({ p, c: overDecks(decks, p, g, m) })); return { rule, pass: c.every((x) => !down(x.c)), detail: c.map((x) => `${x.p} ${say(x.c)}`).join("; ") }; };
  return [
    ask("DRAFT cards seen by T8, within the moved games, not down by more than 2 standard errors", "moved", "cards seen by T8"),
    ask("DRAFT spells cast by T10, in the games in which a payment was made, not down by more than 2 standard errors", "a payment made", "spells cast by T10"),
  ];
}

// --- what is written
/** The touched cards over every deck: the card, its kinds, its reasons (they may differ by deck) and the decks it is in. */
export function touchedList(decks: readonly TriggersDeck[]): { name: string; kinds: Kind[]; why: string[]; decks: number }[] {
  const out = new Map<string, { name: string; kinds: Kind[]; why: string[]; decks: number }>();
  for (const d of decks) for (const t of d.touched) {
    const x = out.get(t.name) ?? { name: t.name, kinds: [], why: [], decks: 0 };
    x.decks++;
    x.kinds = KINDS.filter((k) => x.kinds.includes(k) || t.kinds.includes(k));
    for (const c of t.clauses) { const w = `clause ${c.clause} (${c.kinds.join(", ")}) ${c.why}`; if (!x.why.includes(w)) x.why.push(w); }
    out.set(t.name, x);
  }
  return [...out.values()].sort((a, b) => b.decks - a.decks || (a.name < b.name ? -1 : 1));
}
const emptyDid = (card: string, clause: number, kinds: Kind[]): Did => ({ card, clause, kinds, fires: 0, resolved: 0, offered: 0, made: 0, refused: {}, falseThen: 0, already: 0, uses: 0 });
function addDid(to: Did, x: Did): void { for (const k of ["fires", "resolved", "offered", "made", "falseThen", "already", "uses"] as const) to[k] += x[k]; for (const [w, n] of Object.entries(x.refused)) to.refused[w] = (to.refused[w] ?? 0) + n; }
/** The trace of the ON arm, by clause and by kind. A clause of several kinds counts for each. */
export function traceOf(decks: readonly TriggersDeck[]): { cards: Did[]; kinds: Did[]; all: Did } {
  const cards = new Map<string, Did>(), kinds = new Map(KINDS.map((k) => [k, emptyDid(k, 0, [k])])), all = emptyDid("all", 0, []);
  for (const x of decks.flatMap((d) => d.did)) {
    const id = `${x.card}#${x.clause}`, c = cards.get(id) ?? emptyDid(x.card, x.clause, []);
    c.kinds = KINDS.filter((k) => c.kinds.includes(k) || x.kinds.includes(k));
    addDid(c, x); addDid(all, x); cards.set(id, c);
    for (const k of x.kinds) addDid(kinds.get(k)!, x);
  }
  return { cards: [...cards.values()].sort((a, b) => b.fires + b.uses - a.fires - a.uses || (a.card < b.card ? -1 : 1)), kinds: [...kinds.values()], all };
}
const refusals = (r: Record<string, number>): string => Object.entries(r).sort((a, b) => b[1] - a[1]).map(([w, n]) => `${w} ${n}`).join("; ") || "-";
const didRow = (x: Did, first: string): string => `| ${first} | ${x.fires} | ${x.resolved} | ${x.falseThen} | ${x.already} | ${x.offered} | ${x.made} | ${refusals(x.refused)} | ${x.uses} |`;
const DID = ["fires", "resolved", "condition false then", "done already", "payments asked for", "made", "refused, and why", "uses"], heads = (xs: readonly string[]): string[] => [`| ${xs.join(" | ")} |`, `|${"---|".repeat(xs.length)}`];
/** How the moved games are explained, as shares of them: how many moved is a measure and stands with the figures. */
export function attribution(decks: readonly TriggersDeck[]): { play: Play; shares: Record<Reason, number>; unexplained: number }[] {
  return PLAY.map((play) => { const rows = decks.flatMap((d) => d.rows.filter((r) => r.play === play)), moved = Math.max(1, rows.reduce((n, r) => n + r.moved, 0)); return { play, shares: Object.fromEntries(REASONS.map((x) => [x, rows.reduce((n, r) => n + r.reasons[x], 0) / moved])) as Record<Reason, number>, unexplained: rows.reduce((n, r) => n + r.unexplained, 0) }; });
}
/** Everything that may be written without the rules. No figure, and no count of moved games. */
export function dryData(decks: readonly TriggersDeck[], full: boolean): { gates: Gate[]; touched: ReturnType<typeof touchedList>; trace: ReturnType<typeof traceOf>; attribution: ReturnType<typeof attribution>; commanders: { deck: string; cards: string[] }[]; unexplained: Unexplained[]; decks: { deck: string; seed: number; touched: Touched[]; ms: number }[] } {
  return { gates: soundness(decks, full), touched: touchedList(decks), trace: traceOf(decks), attribution: attribution(decks), commanders: decks.filter((d) => d.commanders.length > 0).map((d) => ({ deck: d.deck, cards: d.commanders })), unexplained: decks.flatMap((d) => d.rows.flatMap((r) => r.firstUnexplained)), decks: decks.map(({ deck, seed, touched, ms }) => ({ deck, seed, touched, ms })) };
}
export function dryMarkdown(decks: readonly TriggersDeck[], full: boolean): string[] {
  const d = dryData(decks, full), byKind = KINDS.map((k) => { const t = d.touched.filter((x) => x.kinds.includes(k)); return { k, cards: t.length, slots: t.reduce((n, x) => n + x.decks, 0), decks: decks.filter((x) => x.touched.some((y) => y.kinds.includes(k))).length }; });
  return ["## Faults and attribution", "", ...d.gates.map((g) => `- ${g.pass ? "PASS" : "FAIL"} ${g.rule}: ${g.detail}`), "",
    "The moved games by the first thing that explains them:", "", ...heads(["play", ...REASONS, "unexplained games"]), ...d.attribution.map((a) => `| ${a.play} | ${REASONS.map((r) => `${(100 * a.shares[r]).toFixed(2)}%`).join(" | ")} | ${a.unexplained} |`), "",
    `Decks with a touched commander, where no game can be unexplained (${d.commanders.length}): ${d.commanders.map((x) => `${x.deck} (${x.cards.join(", ")})`).join("; ") || "none"}.`,
    ...(d.unexplained.length === 0 ? [] : ["", "## Unexplained games (the first of each deck)", "", ...heads(["deck", "play", "seed", "game", "turn", "off", "on"]), ...d.unexplained.map((u) => `| ${u.deck} | ${u.play} | ${u.seed} | ${u.trial} | ${u.turn} | ${u.off} | ${u.on} |`)]), "",
    `## Touched cards: ${d.touched.length} in ${decks.filter((x) => x.touched.length > 0).length} of ${decks.length} decks`, "", ...heads(["kind", "cards", "slots", "decks"]), ...byKind.map((x) => `| ${x.k} | ${x.cards} | ${x.slots} | ${x.decks} |`), "",
    "## The trace of the ON arm, both plays", "", ...heads(["kind", ...DID]), ...d.trace.kinds.map((x) => didRow(x, x.card)), didRow(d.trace.all, "all, each clause once"), "",
    ...heads(["clause", "kinds", ...DID]), ...d.trace.cards.map((x) => didRow(x, `${x.card} #${x.clause} | ${x.kinds.join(", ")}`)), "",
    ...heads(["card", "decks", "why"]), ...d.touched.map((t) => `| ${t.name} | ${t.decks} | ${t.why.join("; ")} |`), ""];
}
export interface Figure { play: Play; group: Group; measure: Measure; change: Change }
export function figuresOf(decks: readonly TriggersDeck[]): Figure[] { return PLAY.flatMap((play) => GROUPS.flatMap((group) => MEASURES.map((measure) => ({ play, group, measure, change: overDecks(decks, play, group, measure) })))).filter((f) => f.change.n > 0); }
/** The measures. `rules`: the sha256 of the rules file the run was given, which is asked again here: no figure is written without it. */
export function measuresMarkdown(decks: readonly TriggersDeck[], gates: readonly Gate[], rules: string | undefined, frozen: string | undefined = RULES_SHA): string[] {
  if (frozen === undefined || rules !== frozen) throw new Error("triggers: a measure was asked for without the frozen rules");
  const share = PLAY.map((p) => { const r = decks.flatMap((d) => d.rows.filter((x) => x.play === p)), n = r.reduce((k, x) => k + x.games, 0), m = r.reduce((k, x) => k + x.moved, 0); return `${p} ${m} of ${n} (${((100 * m) / Math.max(1, n)).toFixed(2)}%), ${r.reduce((k, x) => k + x.counterOnly, 0)} by a counter alone`; });
  return ["## Rules", "", ...gates.map((g) => `- ${g.pass ? "PASS" : "FAIL"} ${g.rule}: ${g.detail}`), "", `Games moved: ${share.join("; ")}.`, "",
    "\"se\" takes every game as its own draw, \"by deck\" the games of a deck together. A game counts for every kind seen in it at or before its first difference; \"alone\": no other kind was.", "",
    ...heads(["play", "games", "figure", "n", "off", "on", "change", "se", "by deck"]), ...figuresOf(decks).map(({ play, group, measure, change: c }) => `| ${play} | ${group} | ${measure} | ${c.n} | ${c.old.toFixed(4)} | ${c.now.toFixed(4)} | ${sg(c.mean)} | ${c.se.toFixed(4)} | ${c.clustered.toFixed(4)} |`), ""];
}
