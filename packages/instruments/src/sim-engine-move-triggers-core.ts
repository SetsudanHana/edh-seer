/** THE MOVE INSTRUMENT OF THE OPTION `moreTriggers`, pure half (`sim-engine-move.ts --mode triggers`; #1993). No Mongo, no Node import. Two arms, the product call as it ships (OFF) and the same with `moreTriggers` (ON), each greedy and hold-up, paired per game on the entry's seed and per-game streams.
 *
 *  NO MEASURE WITHOUT THE RULES: the rules are the owner's and are frozen before any run. `RULES_SHA` is the sha256 of that file; unless that very file is given, the mode compares nothing. `--dry` plays the same games and says only what is below: the touched cards, the trace, the faults and whether every moved game is explained.
 *  A GAME MOVED when anything of it differs: its log (every card seen, drawn, cast, played, found, discarded, put into or taken off the battlefield, every trigger, ability, payment and mana spent, with the hand, life, library and graveyard at each) or a counter the entry reads per game.
 *  THE TOUCHED CARDS are read off the engine (`CardReading`), deck by deck: `touchedOf`. */
import type { CardReading, TriggerReading } from "@edh-seer/matcher/sim-engine-legacy";

/** The sha256 of the rules the owner approved on 2026-12-24, before any figure was worked out. */
export const RULES_SHA: string = "39fa3c0e5e1a0b8e65844a5caa9d3bc7a3671ccffcd79efdb3286e2fe4e0f29b";
/** The size the rules are written for. */
export const REGISTERED = { decks: 277, trials: 2000, turns: 10 } as const;
/** Why the run may not be made, or undefined. `sha`: of the rules file given, absent when none was; `short`: what makes the run less than the registered one (`shortOf`). Asked before a deck is loaded: the decks are compared once, whole, and never in part to look first. A dry run takes no rules, for it measures nothing. */
export function refusal(dry: boolean, sha: string | undefined, short: readonly string[], frozen: string = RULES_SHA): string | undefined {
  if (dry) return sha === undefined ? undefined : "--dry measures nothing and takes no --prereg";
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
/** THE FAULTS, each its own check, all of them 0 in a sound run. The first six are read off the trace by `makeWatch`. WHAT A CARD ASKS IS THE ENGINE'S OWN READING OF IT (which cards it hears, its limits, uses a turn, condition and payment: `CardReading`), so a card read wrongly is not found here: these hold what the engine did to what it read. */
export const FAULTS = {
  limit: "a limit broken",
  unpaid: "a paid effect without its payment",
  planned: "a payment that a planned spell needed",
  spare: "a card discarded for a card that was not spare, or not the one to give up",
  condition: "a trigger whose condition was false",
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

/** How much of the ON arm two of the checks could judge. `planned`: the payments made with nothing planned after them, those not judged (a card drawn since was cast or held up), and those judged. `condition`: the times a trigger with a condition triggered or did what it says, judged or not. `spare`: the cards given up for a draw, by whether the watch could say that it was the right one (`makeWatch`). */
export interface Checked { planned: { nothing: number; exempt: number; judged: number }; condition: { judged: number; unknown: number }; spare: { judged: number; unknown: number } }
export const noChecked = (): Checked => ({ planned: { nothing: 0, exempt: 0, judged: 0 }, condition: { judged: 0, unknown: 0 }, spare: { judged: 0, unknown: 0 } });

/** What one clause of a touched card did in the ON arm. `uses`: of an activated one. */
export interface Did { card: string; clause: number; kinds: Kind[]; fires: number; resolved: number; offered: number; made: number; refused: Record<string, number>; /** The condition was false as it resolved. */ falseThen: number; /** Done already this turn as it resolved. */ already: number; uses: number }

// --- the figures
export const MEASURES = ["cards seen by T8", "cards seen by T10", "spells cast by T10", "lands on the battlefield at T8", "mana spent by T10", "turns with nothing to do", "hand at T8", "hand at T10", "life at T10", "mulligans"] as const;
export type Measure = (typeof MEASURES)[number];
/** The paired sums of one figure over some games: n, OFF, ON, the differences ON - OFF and their squares. */
export interface Sums { n: number; old: number; now: number; d: number; d2: number }
export const noSums = (): Sums => ({ n: 0, old: 0, now: 0, d: 0, d2: 0 });
export function addTo(s: Sums, old: number, now: number): void { const d = now - old; s.n++; s.old += old; s.now += now; s.d += d; s.d2 += d * d; }
export interface Change { /** Those that have a game. */ decks: number; n: number; old: number; now: number; mean: number; se: number; clustered: number }
/** The change over the games of every deck: the plain standard error (each game its own draw, as `pairedStats`) and the one that takes the games of a deck together (a ratio estimate over decks), which the games of one deck, sharing its cards, ask for. */
export function changeOf(decks: readonly Sums[]): Change {
  let n = 0, old = 0, now = 0, d = 0, d2 = 0;
  for (const s of decks) { n += s.n; old += s.old; now += s.now; d += s.d; d2 += s.d2; }
  const mean = n === 0 ? 0 : d / n, held = decks.filter((s) => s.n > 0);
  let q = 0;
  for (const s of held) q += (s.d - mean * s.n) ** 2;
  return { decks: held.length, n, old: n === 0 ? 0 : old / n, now: n === 0 ? 0 : now / n, mean, se: n < 2 ? 0 : Math.sqrt(Math.max(0, d2 - n * mean * mean) / (n - 1) / n), clustered: held.length < 2 ? 0 : Math.sqrt((q * held.length) / (held.length - 1)) / n };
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
export interface TriggersDeck { deck: string; seed: number; touched: Touched[]; commanders: string[]; rows: TriggersRow[]; did: (Did & { play: Play })[]; faults: Broken; checked: Checked; ms: number }

// --- the verdict
export interface Gate { rule: string; pass: boolean; detail: string }
const sg = (x: number, k = 4): string => (x >= 0 ? "+" : "") + x.toFixed(k);
const say = (c: Change): string => `${sg(c.mean)} (se ${c.se.toFixed(4)}, by deck ${c.clustered.toFixed(4)}, ${c.n} games)`;
/** The standard error that decides a fall is the smaller of the two, so one is caught sooner, and the one that decides a rise the larger; with games of fewer than two decks there is only the plain one. */
export const fell = (c: Change): boolean => -c.mean > 2 * (c.decks < 2 ? c.se : Math.min(c.se, c.clustered));
export const rose = (c: Change): boolean => c.mean > 2 * (c.decks < 2 ? c.se : Math.max(c.se, c.clustered));
export const overDecks = (decks: readonly TriggersDeck[], p: Play, g: Group, m: Measure): Change => changeOf(decks.flatMap((d) => d.rows.filter((r) => r.play === p).map((r) => r.figures?.[g]?.[m] ?? noSums())));
/** The faults and the attribution, which a dry run asks too; `full`: every deck of the registered run was played, so every kind must be found in some deck (the engine names none "another card" today, so that one need not be). */
export function soundness(decks: readonly TriggersDeck[], full: boolean): Gate[] {
  const sum = (f: (c: Checked) => number): number => decks.reduce((n, d) => n + f(d.checked), 0), nothing = sum((c) => c.planned.nothing), exempt = sum((c) => c.planned.exempt), of = sum((c) => c.planned.judged), asked = sum((c) => c.condition.judged), unknown = sum((c) => c.condition.unknown), given = sum((c) => c.spare.judged), open = sum((c) => c.spare.unknown);
  const judged: Partial<Record<Fault, string>> = { planned: ` (payments made ${nothing + exempt + of}: nothing planned ${nothing}, not judged ${exempt}, judged ${of})`, condition: ` (times asked ${asked + unknown}: judged ${asked}, not judged ${unknown})`, spare: ` (cards given up ${given + open}: judged ${given}, not judged ${open})` };
  const gates = (Object.keys(FAULTS) as Fault[]).map((k): Gate => { const n = decks.reduce((x, d) => x + d.faults[k].n, 0); return { rule: `none: ${FAULTS[k]}`, pass: n === 0, detail: `${n}${judged[k] ?? ""}${n === 0 ? "" : `: ${decks.flatMap((d) => d.faults[k].first.map((x) => `${d.deck} ${x}`)).slice(0, 10).join("; ")}`}` }; });
  const un = decks.flatMap((d) => d.rows).reduce((n, r) => n + r.unexplained, 0), missing = decks.filter((d) => d.faults.check.n + d.faults.bound.n === 0 && d.rows.length !== PLAY.length).map((d) => d.deck);
  const none = KINDS.filter((k) => k !== "another card" && !decks.some((d) => d.touched.some((t) => t.kinds.includes(k))));
  gates.push({ rule: "every moved game is explained", pass: un === 0 && missing.length === 0, detail: `${un} unexplained${missing.length === 0 ? "" : `; no games of ${missing.join(", ")}`}` });
  if (full) gates.push({ rule: "every kind of touched card is in some deck", pass: none.length === 0, detail: none.length === 0 ? "yes" : `NO CARD READ as ${none.join(", ")}` });
  return gates;
}
export const paidDeck = (d: TriggersDeck): boolean => d.touched.some((t) => t.kinds.includes("paid"));
/** Every touched card of the deck is a paid one and nothing else. */
export const paidOnly = (d: TriggersDeck): boolean => d.touched.length > 0 && d.touched.every((t) => t.kinds.length === 1 && t.kinds[0] === "paid");
/** THE RULES THAT ASK A FIGURE (R4, R5a, R5b of the rules file), each in both plays; R1 to R3 are `soundness`. A rule with no game to ask it of fails: it was not kept, it was not asked. */
export function rulesGates(decks: readonly TriggersDeck[]): Gate[] {
  const ask = (rule: string, of: (p: Play) => Change[], holds: (c: Change[]) => boolean): Gate => { const c = PLAY.map((p) => ({ p, c: of(p) })); return { rule, pass: c.every((x) => x.c[0]!.n > 0 && holds(x.c)), detail: c.map((x) => `${x.p} ${x.c[0]!.n === 0 ? "NO GAME TO ASK IT OF" : x.c.map(say).join(", cards seen ")}`).join("; ") }; };
  const paid = decks.filter(paidDeck);
  return [
    ask("R4 cards seen by T8, within the moved games: not down by more than 2 standard errors", (p) => [overDecks(decks, p, "moved", "cards seen by T8")], ([c]) => !fell(c!)),
    ask(`R5a spells cast by T10, over all games of the ${paid.length} decks with a paid card: not down by more than 2 standard errors`, (p) => [overDecks(paid, p, "pooled", "spells cast by T10")], ([c]) => !fell(c!)),
    ask("R5b hand at T8, within the moved games: a fall of more than 2 standard errors only with cards seen by T8 up by more than 2", (p) => [overDecks(decks, p, "moved", "hand at T8"), overDecks(decks, p, "moved", "cards seen by T8")], ([h, c]) => !fell(h!) || rose(c!)),
  ];
}
export const MOST = 10;
/** The decks that move a figure most each way, by the mean change over all their games. */
export function mostMoved(decks: readonly TriggersDeck[], play: Play, m: Measure): Record<"up" | "down", { deck: string; change: Change }[]> {
  const all = decks.map((d) => ({ deck: d.deck, change: overDecks([d], play, "pooled", m) })).sort((a, b) => b.change.mean - a.change.mean || (a.deck < b.deck ? -1 : 1));
  return { up: all.filter((x) => x.change.mean > 0).slice(0, MOST), down: all.filter((x) => x.change.mean < 0).reverse().slice(0, MOST) };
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
/** With fewer moved games than this no share is written. */
export const SHARES_MOVED = 200;
/** HOW THE MOVED GAMES ARE EXPLAINED, as whole percents of the explained ones. How many games moved is a measure, and must not be got back from these: exact shares of one count give the count, and so does a share of all moved games beside an exact number of unexplained ones.
 *  Rounded, a share allows a hundredth of the count, so above 200 moved games every share leaves two or more whole numbers open and nearly every count from there on gives the same percents (tested); below it few do. A share that is written says that much: at least 200 of the 554,000 games of a play moved.
 *  ONLY THE REGISTERED RUN writes them (`registered`: every deck, none picked or skipped, and exactly its games): in any other, decks without a touched card or more games could be added until the shares appear, which would count the moved games of the rest. */
export function attribution(decks: readonly TriggersDeck[], registered: boolean): { play: Play; /** In percent. Absent but in the registered run. */ shares?: Record<Reason, number>; unexplained: number }[] {
  return PLAY.map((play) => {
    const rows = decks.flatMap((d) => d.rows.filter((r) => r.play === play)), sum = (f: (r: TriggersRow) => number): number => rows.reduce((n, r) => n + f(r), 0), told = REASONS.map((x) => sum((r) => r.reasons[x])), all = told.reduce((a, b) => a + b, 0);
    return { play, ...(!registered || all < SHARES_MOVED ? {} : { shares: Object.fromEntries(REASONS.map((x, i) => [x, Math.round((100 * told[i]!) / all)])) as Record<Reason, number> }), unexplained: sum((r) => r.unexplained) };
  });
}
/** Everything that may be written without the rules. No figure, and no count of moved games. */
export function dryData(decks: readonly TriggersDeck[], full: boolean, registered: boolean): { gates: Gate[]; touched: ReturnType<typeof touchedList>; trace: ReturnType<typeof traceOf>; attribution: ReturnType<typeof attribution>; commanders: { deck: string; cards: string[] }[]; unexplained: Unexplained[]; decks: { deck: string; seed: number; touched: Touched[]; ms: number }[] } {
  return { gates: soundness(decks, full), touched: touchedList(decks), trace: traceOf(decks), attribution: attribution(decks, registered), commanders: decks.filter((d) => d.commanders.length > 0).map((d) => ({ deck: d.deck, cards: d.commanders })), unexplained: decks.flatMap((d) => d.rows.flatMap((r) => r.firstUnexplained)), decks: decks.map(({ deck, seed, touched, ms }) => ({ deck, seed, touched, ms })) };
}
export function dryMarkdown(decks: readonly TriggersDeck[], full: boolean, registered: boolean): string[] {
  const d = dryData(decks, full, registered), byKind = KINDS.map((k) => { const t = d.touched.filter((x) => x.kinds.includes(k)); return { k, cards: t.length, slots: t.reduce((n, x) => n + x.decks, 0), decks: decks.filter((x) => x.touched.some((y) => y.kinds.includes(k))).length }; });
  return ["## Faults and attribution", "", ...d.gates.map((g) => `- ${g.pass ? "PASS" : "FAIL"} ${g.rule}: ${g.detail}`), "",
    "Limits, payments and conditions are held to the engine's own reading of the card, not to its printed text. A condition is judged on the watch's own board, with printed types and powers, and only for a trigger that did happen, not for one that should have. Headers and filters have no check of their own: a trigger that hears the wrong card is not found here.", "",
    registered ? `The explained games by the first thing that explains them, in whole percents (none with fewer than ${SHARES_MOVED} to round):` : `No shares: they are written only for the registered run (${REGISTERED.decks} decks, no --only or --skip, ${REGISTERED.trials} games an arm).`, "", ...heads(["play", ...REASONS, "unexplained games"]), ...d.attribution.map((a) => `| ${a.play} | ${REASONS.map((r) => (a.shares === undefined ? "-" : `${a.shares[r]}%`)).join(" | ")} | ${a.unexplained} |`), "",
    `Decks with a touched commander, where no game can be unexplained (${d.commanders.length}): ${d.commanders.map((x) => `${x.deck} (${x.cards.join(", ")})`).join("; ") || "none"}.`,
    ...(d.unexplained.length === 0 ? [] : ["", "## Unexplained games (the first of each deck)", "", ...heads(["deck", "play", "seed", "game", "turn", "off", "on"]), ...d.unexplained.map((u) => `| ${u.deck} | ${u.play} | ${u.seed} | ${u.trial} | ${u.turn} | ${u.off} | ${u.on} |`)]), "",
    `## Touched cards: ${d.touched.length} in ${decks.filter((x) => x.touched.length > 0).length} of ${decks.length} decks`, "", `Decks with a paid card: ${decks.filter(paidDeck).length}, of them with no touched card of another kind: ${decks.filter(paidOnly).length}.`, "", ...heads(["kind", "cards", "slots", "decks"]), ...byKind.map((x) => `| ${x.k} | ${x.cards} | ${x.slots} | ${x.decks} |`), "",
    "## The trace of the ON arm, both plays", "", ...heads(["kind", ...DID]), ...d.trace.kinds.map((x) => didRow(x, x.card)), didRow(d.trace.all, "all, each clause once"), "",
    ...heads(["clause", "kinds", ...DID]), ...d.trace.cards.map((x) => didRow(x, `${x.card} #${x.clause} | ${x.kinds.join(", ")}`)), "",
    ...heads(["card", "decks", "why"]), ...d.touched.map((t) => `| ${t.name} | ${t.decks} | ${t.why.join("; ")} |`), ""];
}
export interface Figure { play: Play; group: Group; measure: Measure; change: Change }
export function figuresOf(decks: readonly TriggersDeck[]): Figure[] { return PLAY.flatMap((play) => GROUPS.flatMap((group) => MEASURES.map((measure) => ({ play, group, measure, change: overDecks(decks, play, group, measure) })))).filter((f) => f.change.n > 0); }
/** The measures. `rules`: the sha256 of the rules file the run was given, which is asked again here: no figure is written without it. */
export function measuresMarkdown(decks: readonly TriggersDeck[], gates: readonly Gate[], rules: string | undefined, frozen: string = RULES_SHA): string[] {
  if (rules !== frozen) throw new Error("triggers: a measure was asked for without the frozen rules");
  const share = PLAY.map((p) => { const r = decks.flatMap((d) => d.rows.filter((x) => x.play === p)), n = r.reduce((k, x) => k + x.games, 0), m = r.reduce((k, x) => k + x.moved, 0); return `${p} ${m} of ${n} (${((100 * m) / Math.max(1, n)).toFixed(2)}%), ${r.reduce((k, x) => k + x.counterOnly, 0)} by a counter alone`; });
  const row = (c: Change): string => `${c.n} | ${c.old.toFixed(4)} | ${c.now.toFixed(4)} | ${sg(c.mean)} | ${c.se.toFixed(4)} | ${c.clustered.toFixed(4)} |`, only = decks.filter(paidOnly);
  return ["## Rules", "", ...gates.map((g) => `- ${g.pass ? "PASS" : "FAIL"} ${g.rule}: ${g.detail}`), "", "R1, R2 and R3 are under \"Faults and attribution\".", "",
    `R5a again, over the ${only.length} decks whose touched cards are all paid ones (no pass or fail): ${PLAY.map((p) => `${p} ${say(overDecks(only, p, "pooled", "spells cast by T10"))}`).join("; ")}.`, "", `Games moved: ${share.join("; ")}.`, "",
    "\"se\" takes every game as its own draw, \"by deck\" the games of a deck together. A game counts for every kind seen in it at or before its first difference; \"alone\": no other kind was. The games \"a payment made\" are picked by what only the ON arm does, so they are no neutral sample. A payment counts as a play, so \"turns with nothing to do\" falls by definition when one is made. Mana and spells by T10 take in the end step before our next turn; the hand is read at our end step, before the discard to seven.", "",
    ...heads(["play", "games", "figure", "n", "off", "on", "change", "se", "by deck"]), ...figuresOf(decks).map(({ play, group, measure, change: c }) => `| ${play} | ${group} | ${measure} | ${row(c)}`), "",
    `## The decks that move it most (${MOST} each way, by the mean change over all their games)`, "", ...heads(["play", "figure", "way", "deck", "n", "off", "on", "change", "se", "by deck"]), ...PLAY.flatMap((p) => MEASURES.flatMap((m) => Object.entries(mostMoved(decks, p, m)).flatMap(([way, xs]) => xs.map((x) => `| ${p} | ${m} | ${way} | ${x.deck} | ${row(x.change)}`)))), ""];
}
export interface Run { decks: readonly TriggersDeck[]; trials: number; dry: boolean; /** Every registered deck was played. */ full: boolean; /** ... none of them picked, and at exactly the registered games. */ registered: boolean; /** The sha256 of the rules file given. */ rules: string | undefined; commit: string; derive: number }
/** ALL A RUN WRITES. A run whose faults or attribution fail (R1, R2, R3) writes what a dry one does and says why there is no figure, so the run after the repair is still blind. */
export function reportOf(run: Run, frozen: string = RULES_SHA): { markdown: string[]; json: object; pass: boolean } {
  const { decks, dry, full, registered, rules, commit, derive, trials } = run, unsound = soundness(decks, full).filter((g) => !g.pass), measured = !dry && unsound.length === 0;
  if (!dry && rules !== frozen) throw new Error("triggers: a comparison was asked for without the frozen rules");
  const withheld = dry || measured ? undefined : unsound.map((g) => g.rule).join("; "), gates = measured ? rulesGates(decks) : [];
  const head = [`# More triggers, ${dry ? "a dry run: nothing is compared" : "on against off"} (commit ${commit}, DERIVE ${derive})`, "", `${decks.length} decks, ${trials} games an arm, T10, paired by game.${dry ? "" : ` Rules sha256 ${rules}.`}`, "",
    ...(dry ? [] : ["R6 (option off against the bank) and R7 (speed) come from other tools: a PASS here is of R1 to R5b, and not the whole verdict. A failed R6 also means that no figure may be written, and this tool can not see it: R6 is run first.", ""]),
    ...(withheld === undefined ? [] : [`NO FIGURE WAS WRITTEN. What failed: ${withheld}. The run after the repair is still blind.`, ""])];
  return { pass: unsound.length === 0 && gates.every((g) => g.pass), markdown: [...head, ...(measured ? measuresMarkdown(decks, gates, rules, frozen) : []), ...dryMarkdown(decks, full, registered)],
    json: { derive, commit, trials, dry, ...(dry ? {} : { rules }), ...(withheld === undefined ? {} : { withheld }), ...dryData(decks, full, registered), ...(measured ? { measured: gates, figures: figuresOf(decks), paidOnly: decks.filter(paidOnly).map((d) => d.deck), most: PLAY.flatMap((play) => MEASURES.map((measure) => ({ play, measure, ...mostMoved(decks, play, measure) }))), rows: decks } : {}) } };
}
