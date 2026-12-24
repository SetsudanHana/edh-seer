/** THE MOVE INSTRUMENT OF HALF CARDS AND EXTRA COSTS, pure half (`sim-engine-move.ts --mode costs`; #1993). No Mongo, no Node import. Arm 0 = the product call as it ships, A = the same with `halfCards`, AB = with `halfCards` and `extraCosts`; each greedy and hold-up, paired per game on the entry's seed and per-game streams. The decision is AB against 0; A stands beside it.
 *
 *  THE RULES are the owner's, frozen before any run: R1 to R8 of the pre-registration whose sha256 is `PREREG_SHA`. The mode refuses a real deck without that file. R7 and R8 are measured by other tools and named, not decided, here.
 *  A GAME MOVED when anything of it differs: its log (every card seen, drawn, cast, played, found, discarded, put into or taken off the battlefield, every ability used, with the hand, life, library and graveyard at each) or a counter the entry reads per game. This is wider than the counters alone, so the attribution has more to explain.
 *  THE TOUCHED CARDS (T) are read off the engine (`CardReading`), deck by deck: `touchedOf`. */
import type { CardReading } from "@edh-seer/matcher/sim-engine-legacy";

export const PREREG_SHA = "24f3d778c3c543e7d3d46a330a4f7a17617614439323c1f0c1c1df0c7b4a488d";
/** The size the rules were written for. */
export const REGISTERED = { decks: 277, trials: 2000, turns: 10 } as const;
/** Why the comparison may not be run, or undefined. `sha`: of the file given, absent when none was; `short`: what makes the run less than the registered one (`shortOf`). Asked before a deck is loaded: a real deck is played once, whole, and never in part to look first. */
export function refusal(realDecks: number, sha: string | undefined, short: readonly string[] = []): string | undefined {
  if (sha !== undefined && sha !== PREREG_SHA) return `the pre-registration given has sha256 ${sha}, the frozen one ${PREREG_SHA}`;
  if (realDecks === 0) return undefined;
  if (sha === undefined) return `${realDecks} real deck(s) picked and no --prereg <the frozen pre-registration>`;
  return short.length > 0 ? `real decks are played only in the registered run (${REGISTERED.decks} decks, ${REGISTERED.trials} games): ${short.join(", ")}` : undefined;
}
/** What makes a run less than the registered one. */
export function shortOf(r: { realDecks: number; trials: number; only: readonly string[]; skip: readonly string[]; dirty: boolean }): string[] {
  return [r.only.length > 0 && `--only ${r.only.join(",")}`, r.skip.length > 0 && `--skip ${r.skip.join(",")}`, r.trials !== REGISTERED.trials && `--trials ${r.trials}`, r.dirty && "a dirty tree", r.realDecks !== REGISTERED.decks && `${r.realDecks} real decks`].filter((x) => x !== false);
}

// --- the comparisons
export const VERSUS = ["A", "AB"] as const;
export type Versus = (typeof VERSUS)[number];

// --- T
export const KINDS = ["half card", "extra cost of a spell", "ability with a cost", "DERIVE 639"] as const;
export type Kind = (typeof KINDS)[number];
export interface Touched { name: string; kinds: Kind[]; why: string[] }
export const arrayEq = (a: readonly number[], b: readonly number[]): boolean => a.length === b.length && a.every((x, i) => x === b[i]);
const newIn = (now: readonly number[], old: readonly number[]): number[] => now.filter((c) => !old.includes(c));
const costText = (x: NonNullable<CardReading["extra"]>): string => [x.discard && `discard ${x.discard.n}${x.discard.land ? " land" : ""}`, x.sacrifice && `sacrifice ${x.sacrifice.n}`, x.life !== undefined && `pay ${x.life} life`].filter(Boolean).join(", ");
/** THE TOUCHED CARDS OF ONE COMPARISON, `versus` against 0 (the pre-registration's list), each with every kind that holds and the reason. A card that only the other arm changes is none of this one's (The Locust God in HeadsIWinTailsYouLose is read otherwise with half cards alone, and as in arm 0 with both).
 *   - half card: a clause runs that did not, in an arm where the card runs only a part of what it prints, or it runs so with half cards alone;
 *   - extra cost of a spell: `SlotFx.extra` is set (paid) or null (the card waits);
 *   - ability with a cost: an activated ability the pilot may use only with extra costs on, whose cost beside mana is life, a discard, a permanent, or itself;
 *   - DERIVE 639: a clause whose "put" is the searched cards runs, and did not.
 *  `blind` (tests): one kind is not read. `outside`: the cards the engine reads differently between the two arms and none of these names, which should be none. */
export function touchedOf(off: readonly CardReading[], half: readonly CardReading[], both: readonly CardReading[], versus: Versus, blind?: Kind): { touched: Map<string, Touched>; outside: string[] } {
  const touched = new Map<string, Touched>(), outside = new Set<string>();
  const id = (r: CardReading): string => `${r.commander ? 1 : 0}${r.name}`;
  const A = new Map(half.map((r) => [id(r), r])), AB = new Map(both.map((r) => [id(r), r]));
  for (const o of off) {
    const a = A.get(id(o)), b = AB.get(id(o));
    if (a === undefined || b === undefined) throw new Error(`costs: ${o.name} is read in one arm and not in another`);
    const now = versus === "A" ? a : b, runs = (r: CardReading): number[] => [...r.run, ...r.acts.map((x) => x.clause)], fresh = newIn(runs(now), runs(o));
    const why: [Kind, string][] = [];
    const paidActs = versus === "A" ? [] : b.acts.filter((x) => (x.extra !== undefined || x.sacrificeSelf) && !runs(a).includes(x.clause));
    const found = fresh.filter((c) => now.foundPut.includes(c));
    const halfNew = fresh.filter((c) => (now.half || runs(a).includes(c)) && !found.includes(c) && !paidActs.some((x) => x.clause === c)).sort((x, y) => x - y);
    if (halfNew.length > 0) why.push(["half card", `clause ${halfNew.join(", ")} runs beside clauses that are left out`]);
    if (now.extra !== undefined) why.push(["extra cost of a spell", now.extra === null ? `waits in the hand: ${now.waits ?? "?"}` : `paid as it is cast: ${costText(now.extra)}`]);
    for (const x of paidActs) why.push(["ability with a cost", `clause ${x.clause} (${x.cls}): ${[x.extra === undefined ? "" : costText(x.extra), x.sacrificeSelf ? (x.source ? "gives itself up, a source of mana" : "gives itself up") : ""].filter((s) => s !== "").join(", ")}`]);
    if (found.length > 0) why.push(["DERIVE 639", `clause ${found.join(", ")} puts the searched cards`]);
    const read = why.filter(([k]) => k !== blind);
    if (read.length > 0) {
      const t = touched.get(o.name) ?? { name: o.name, kinds: [], why: [] };
      for (const [k, w] of read) { if (!t.kinds.includes(k)) t.kinds.push(k); if (!t.why.includes(`${k}: ${w}`)) t.why.push(`${k}: ${w}`); }
      touched.set(o.name, t);
    } else if (!(arrayEq(now.run, o.run) && arrayEq(now.acts.map((x) => x.clause), o.acts.map((x) => x.clause)) && now.marks === o.marks && now.extra === o.extra)) outside.add(o.name);
  }
  return { touched, outside: [...outside].filter((n) => !touched.has(n)).sort() };
}
/** R6 is asked of the decks that hold a DERIVE 639 card (one whose put of the searched cards RUNS now, `touched` of AB against 0) or Crop Rotation, by the rule's own words. A card with such a clause that does not run (Demolition Field) changes no land. */
export const landDeck = (touched: Iterable<Touched>, cards: readonly CardReading[]): boolean => [...touched].some((t) => t.kinds.includes("DERIVE 639")) || cards.some((c) => c.name === "Crop Rotation");
/** A spell that did nothing and now waits: no permanent, no clause of it ran, no mark of the pilot's gave it anything (mana, cards, a search), and it is never cast with extra costs on. */
export const isBlank = (off: CardReading, both: CardReading): boolean => both.extra === null && !off.permanent && off.run.length === 0 && (off.marks === "" || off.marks === "plain");

// --- what a payment is asked, apart from the engine's own checks (R3)
const NUMBER: Readonly<Record<string, number>> = { a: 1, an: 1, another: 1, one: 1, two: 2, three: 3, four: 4, five: 5 };
/** THE SIZE OF A COST BESIDE MANA AS THE CARD PRINTS IT, read from the words and not from the card form: null when they are none of the plain ones (then the payment is counted as not read here). `cost`: an ability's words before the colon (`ClauseSegment.cost`), or a spell's after "As an additional cost to cast this spell,". */
export function printedSize(cost: string, name: string): { discard: number; land: boolean; sacrifice: number; life: number | "colours" } | null {
  const out = { discard: 0, land: false, sacrifice: 0, life: 0 as number | "colours" };
  let words = cost;
  for (const n of [name, name.split(" // ")[0]!, name.split(",")[0]!]) words = words.split(n).join("~");
  if (words.trim() === "") return null;
  for (const part of words.split(/,| and /).map((s) => s.trim().toLowerCase()).filter((s) => s !== "" && !/^(?:\{[^{}]+\})+$/.test(s))) {
    const p = part.replace(/^[a-z' ]+ — /, "");
    const d = /^discard (\w+) (land )?cards?$/.exec(p), s = /^sacrifice (\w+) [^~]+$/.exec(p), l = /^pay (\d+) life$/.exec(p);
    if (/^sacrifice (?:~|this \w+)$/.test(p) || p === "") continue;
    if (d !== null && NUMBER[d[1]!] !== undefined) { out.discard += NUMBER[d[1]!]!; out.land = d[2] !== undefined; }
    else if (s !== null && NUMBER[s[1]!] !== undefined) out.sacrifice += NUMBER[s[1]!]!;
    else if (l !== null) out.life = Number(l[1]);
    else if (/^pay life equal to the number of colors in your commanders?['’]s? color identity$/.test(p)) out.life = "colours";
    else return null;
  }
  return out;
}

// --- the figures of a comparison
export const MEASURES = ["cards seen by T8", "hand at T8", "lands on the battlefield at T8", "spells cast by T10", "spells cast by T10, blanks left out", "do-nothing turns", "do-nothing turns, minor uses counted as nothing", "P(6 or more mana at T6)", "held with mana up at T8", "life at T10", "mulligans"] as const;
export type Measure = (typeof MEASURES)[number];
/** The paired sums of one figure over some games: n, OLD, NEW, the differences NEW - OLD and their squares. */
export interface Sums { n: number; old: number; now: number; d: number; d2: number }
export const noSums = (): Sums => ({ n: 0, old: 0, now: 0, d: 0, d2: 0 });
export function addTo(s: Sums, old: number, now: number): void { const d = now - old; s.n++; s.old += old; s.now += now; s.d += d; s.d2 += d * d; }
/** The change over the games of every deck: the plain standard error (each game its own draw, as `pairedStats`) and the one that takes the games of a deck together (a ratio estimate over decks), which the games of one deck, sharing its cards, ask for. The gates read the plain one, as every earlier unit's did. */
export function changeOf(decks: readonly Sums[]): { n: number; old: number; now: number; mean: number; se: number; clustered: number } {
  let n = 0, old = 0, now = 0, d = 0, d2 = 0;
  for (const s of decks) { n += s.n; old += s.old; now += s.now; d += s.d; d2 += s.d2; }
  const mean = n === 0 ? 0 : d / n, held = decks.filter((s) => s.n > 0);
  let q = 0;
  for (const s of held) q += (s.d - mean * s.n) ** 2;
  return { n, old: n === 0 ? 0 : old / n, now: n === 0 ? 0 : now / n, mean, se: n < 2 ? 0 : Math.sqrt(Math.max(0, d2 - n * mean * mean) / (n - 1) / n), clustered: held.length < 2 ? 0 : Math.sqrt((q * held.length) / (held.length - 1)) / n };
}
export const PLAY = ["greedy", "hold-up"] as const;
export type Play = (typeof PLAY)[number];
/** Why a game with 6 mana at T6 in one arm has not in the other: what the game of the new arm gave up by T6, or a hand kept in one and not in the other. */
export const CAUSES = ["a rock cracked", "a nonbasic land given up", "another mulligan", "more than one of these", "none of these"] as const;
export type Cause = (typeof CAUSES)[number];
/** THE TUTOR CASE. A tutor picks among the cards of its pool that can be used, so a card of the LIBRARY that waits, or that is marked otherwise, moves the pick, or how many numbers the pick draws from the policy's stream and with it a later choice, before any touched card is seen. R2 as it is written does not name it, so such a game fails R2 under its own label.
 *  The owner's ruling is this one line: true takes the TUTOR games as explained. */
// Ruled yes by the owner 2026-12-24, before the run (amendment 1 to the pre-registration).
export const TUTOR_EXPLAINED: boolean = true;
/** What stands at the first difference of a game no rule explains: a help to whoever reads it. TUTOR is proven game by game (`isTutor`); the others excuse nothing. */
export const NOTES = ["TUTOR", "a search found another card, and it is not the tutor case", "a search was made before it, and it is not the tutor case", "no search before it"] as const;
export type Note = (typeof NOTES)[number];
export const noNotes = (): Record<Note, number> => Object.fromEntries(NOTES.map((n) => [n, 0])) as Record<Note, number>;
export interface Unexplained { deck: string; play: Play; versus: Versus; trial: number; turn: number; old: string; now: string; note: Note }
export interface KindRow { /** Moved games with a card of the kind seen at or before the first difference. */ games: number; /** ...and no card of another kind. */ alone: number; cards: Sums; cardsAlone: Sums }
/** One deck, one of greedy and hold-up, one arm against 0. */
export interface CostsRow {
  deck: string; play: Play; versus: Versus; games: number; moved: number;
  /** Moved games whose log is the same and only a counter differs. */ counterOnly: number;
  /** Moved games in which a figure the entry reads per game differs. */ countersMoved: number;
  /** Moved games with no card of T seen, whose first difference is a land a search found, in a deck that holds a card that waits: found onto the battlefield, and found for the hand. */ weighed: number; weighedToHand: number;
  unexplained: number; firstUnexplained: Unexplained[]; notes: Record<Note, number>;
  /** Explained games whose only touched card was seen AT the first difference and not before it: the sighting itself is what differs. */ atFirst: number;
  /** Cards of T in this comparison, and those of them in the command zone: with one there every game is explained, so R2 cannot fail in the deck. */ cardsOfT: number; commandersOfT: string[];
  /** The full result (every per-game column) and the log are the same, byte for byte. */ identical: boolean;
  pooled: Partial<Record<Measure, Sums>>; within: Partial<Record<Measure, Sums>>;
  kinds: Record<Kind, KindRow>;
  p6: Record<Cause, { lost: number; won: number }>;
}
/** What R3 counts of one deck. */
export interface CostsPaid { spells: number; abilities: number; rocks: number; /** Payments whose printed words `printedSize` does not read. */ unread: string[]; bad: string[] }
export interface CostsDeck {
  deck: string; touched: Record<Versus, Touched[]>; outside: string[]; waits: string[]; blanks: string[]; landDeck: boolean;
  rows: CostsRow[]; paid: CostsPaid;
  /** What threw, by arm: the engine's checks among it. The deck has no rows then. */ threw?: string;
  /** The runs whose result is not the product call's (hooks off, `simulatePair`, the shared games played once). */ notProduct: string[];
  ms: number;
}
export const noKinds = (): Record<Kind, KindRow> => Object.fromEntries(KINDS.map((k) => [k, { games: 0, alone: 0, cards: noSums(), cardsAlone: noSums() }])) as Record<Kind, KindRow>;
export const noCauses = (): Record<Cause, { lost: number; won: number }> => Object.fromEntries(CAUSES.map((c) => [c, { lost: 0, won: 0 }])) as Record<Cause, { lost: number; won: number }>;

// --- the verdict
export interface Gate { rule: string; pass: boolean; detail: string }
export interface CostsVerdict { pass: boolean; gates: Gate[]; elsewhere: string[] }
const sg = (x: number, k = 4): string => (x >= 0 ? "+" : "") + x.toFixed(k);
const pc = (n: number, of: number): string => `${(of === 0 ? 0 : (100 * n) / of).toFixed(2)}%`;
const some = (xs: readonly string[]): string => (xs.length === 0 ? "" : `: ${xs.slice(0, 10).join("; ")}${xs.length > 10 ? "; ..." : ""}`);
const say = (c: ReturnType<typeof changeOf>, k = 4): string => `${sg(c.mean, k)} (se ${c.se.toFixed(k)}, by deck ${c.clustered.toFixed(k)}, ${c.n} games)`;
const down = (c: { mean: number; se: number }): boolean => c.mean < 0 && -c.mean > 2 * c.se;
const within = (rows: readonly CostsRow[], m: Measure): ReturnType<typeof changeOf> => changeOf(rows.map((r) => r.within[m] ?? noSums()));
/** `full`: the registered decks and games were run, so every kind of touched card must be found somewhere: one that is not means the reader is broken or the database is older than the reading. R5 is read by the sign of the two means, as it is written, with no allowance on either side. */
export function evaluateCosts(decks: readonly CostsDeck[], full: boolean, tutorExplained: boolean = TUTOR_EXPLAINED): CostsVerdict {
  const rows = decks.flatMap((d) => d.rows), of = (p: Play, v: Versus): CostsRow[] => rows.filter((r) => r.play === p && r.versus === v);
  const missing = decks.filter((d) => d.threw === undefined && d.rows.length !== PLAY.length * VERSUS.length);
  const plain = rows.filter((r) => r.cardsOfT === 0), leaked = plain.filter((r) => !r.identical || r.moved > 0), noneOf = (v: Versus): number => decks.filter((d) => d.touched[v].length === 0).length;
  const noKind = full ? KINDS.filter((k) => !decks.some((d) => d.touched.AB.some((t) => t.kinds.includes(k)))) : [];
  const total = (f: (r: CostsRow) => number): number => rows.reduce((n, r) => n + f(r), 0), un = total((r) => r.unexplained), tutor = total((r) => r.notes.TUTOR), failing = tutorExplained ? un - tutor : un, heads = [...new Set(rows.filter((r) => r.commandersOfT.length > 0).map((r) => `${r.deck} (${r.commandersOfT.join(", ")}; ${r.versus})`))];
  const silent = rows.filter((r) => !r.identical && r.moved === 0);
  const threw = decks.filter((d) => d.threw !== undefined), bad = decks.flatMap((d) => d.paid.bad.map((b) => `${d.deck} ${b}`)), notProduct = decks.flatMap((d) => d.notProduct.map((b) => `${d.deck} ${b}`));
  const ab = PLAY.map((p) => ({ p, cards: within(of(p, "AB"), "cards seen by T8"), hand: within(of(p, "AB"), "hand at T8"), lands: within(of(p, "AB").filter((r) => decks.some((d) => d.deck === r.deck && d.landDeck)), "lands on the battlefield at T8") }));
  const each = (f: (x: (typeof ab)[number]) => string): string => ab.map((x) => `${x.p} ${f(x)}`).join("; ");
  const paid = (k: "spells" | "abilities" | "rocks"): number => decks.reduce((n, d) => n + d.paid[k], 0), unread = [...new Set(decks.flatMap((d) => d.paid.unread))];
  const gates: Gate[] = [
    { rule: "the run is what the product plays: every arm's result is the product call's without the hooks", pass: notProduct.length === 0 && missing.length === 0 && decks.length > 0, detail: `${decks.length} decks; ${notProduct.length} arm(s) differ${some(notProduct)}${missing.length > 0 ? `; no rows for ${missing.map((d) => d.deck).join(", ")}` : ""}` },
    { rule: "R1 a deck that holds no card of T is identical, byte for byte, in all arms", pass: leaked.length === 0 && noKind.length === 0, detail: `of ${decks.length} decks ${noneOf("A")} hold none against A, ${noneOf("AB")} against AB; ${leaked.length} comparison(s) of them differ${some(leaked.map((r) => `${r.deck} ${r.play} ${r.versus}`))}${noKind.length > 0 ? `; NO CARD READ as ${noKind.join(", ")} in any deck` : ""}` },
    { rule: "R2 attribution: no unexplained game", pass: failing === 0 && silent.length === 0, detail: `moved ${rows.reduce((n, r) => n + r.moved, 0)}, unexplained ${un}, of them TUTOR ${tutor}${tutorExplained ? " (taken as explained by the owner's ruling)" : ""} and other ${un - tutor}${some(rows.flatMap((r) => r.firstUnexplained.slice(0, 2)).sort((a, b) => Number(a.note === "TUTOR") - Number(b.note === "TUTOR")).map((u) => `${u.deck} ${u.play} ${u.versus} game ${u.trial} T${u.turn} (${u.old} | ${u.now})`))}; a fetched land weighed without the waiting cards ${rows.reduce((n, r) => n + r.weighed, 0)} onto the battlefield, ${rows.reduce((n, r) => n + r.weighedToHand, 0)} for the hand${silent.length > 0 ? `; ${silent.length} result(s) differ with no moved game${some(silent.map((r) => `${r.deck} ${r.play} ${r.versus}`))}` : ""}. Beside it, no gate: explained only by a card seen at the first difference itself ${total((r) => r.atFirst)}; a touched commander, so R2 cannot fail there: ${heads.length === 0 ? "none" : heads.join(", ")}` },
    { rule: "R3 costs: one payment of the printed size and object a cast or use, life never below 10, no death a skipped trigger watches", pass: threw.length === 0 && bad.length === 0, detail: `${paid("spells")} spells, ${paid("abilities")} abilities and ${paid("rocks")} rocks paid for; ${threw.length} deck(s) threw${some(threw.map((d) => `${d.deck}: ${d.threw}`))}; ${bad.length} payment(s) wrong${some(bad)}${unread.length > 0 ? `; printed words not read apart from the engine's checks: ${unread.join(", ")}` : ""}` },
    { rule: "R4 cards seen by T8, within the moved games, not down by more than 2 standard errors", pass: ab.every((x) => !down(x.cards)), detail: each((x) => say(x.cards)) },
    { rule: "R5 a fall of the hand within the moved games only with cards seen up there", pass: ab.every((x) => !(x.hand.mean < 0) || x.cards.mean > 0), detail: each((x) => `hand at T8 ${say(x.hand)}, cards seen ${say(x.cards)}: ${x.hand.mean < 0 ? (x.cards.mean > 0 ? "a fall, and cards seen rise" : "A FALL, AND CARDS SEEN DO NOT RISE") : "no fall"}`) },
    { rule: "R6 lands on the battlefield at T8, within the moved games of decks with a DERIVE 639 card or Crop Rotation, not down by more than 2 standard errors", pass: ab.every((x) => !down(x.lands)), detail: `${decks.filter((d) => d.landDeck).length} decks; ${each((x) => say(x.lands))}` },
  ];
  return { pass: gates.every((g) => g.pass), gates, elsewhere: [
    "R7 option off: `sim-engine-port.ts --against <bank of the base> --no-time` must say PORT: SAME (not measured here)",
    "R8 speed: measured before this run and written in the pre-registration (12 decks 0.693, six cost-heavy 0.725); not measured here",
  ] };
}

// --- what is written
/** Every reported figure of every arm, greedy and hold-up, pooled and within the moved games. */
export interface Figure { play: Play; versus: Versus; measure: Measure; pooled: ReturnType<typeof changeOf>; within: ReturnType<typeof changeOf> }
export function figuresOf(decks: readonly CostsDeck[]): Figure[] {
  const rows = decks.flatMap((d) => d.rows);
  return PLAY.flatMap((play) => MEASURES.filter((m) => play === "hold-up" || m !== "held with mana up at T8").flatMap((measure) => VERSUS.map((versus): Figure => {
    const r = rows.filter((x) => x.play === play && x.versus === versus);
    return { play, versus, measure, pooled: changeOf(r.map((x) => x.pooled[measure] ?? noSums())), within: within(r, measure) };
  })));
}
/** T over every deck: the card, its reasons (they may differ by deck) and the decks it is in. */
export function touchedList(decks: readonly CostsDeck[]): { name: string; kinds: Kind[]; why: string[]; arms: Versus[]; decks: number }[] {
  const out = new Map<string, { name: string; kinds: Kind[]; why: string[]; arms: Versus[]; decks: number }>();
  for (const d of decks) for (const v of VERSUS) for (const t of d.touched[v]) {
    const x = out.get(t.name) ?? { name: t.name, kinds: [], why: [], arms: [], decks: 0 };
    if (v === "A" || !d.touched.A.some((o) => o.name === t.name)) x.decks++;
    if (!x.arms.includes(v)) x.arms.push(v);
    for (const k of t.kinds) if (!x.kinds.includes(k)) x.kinds.push(k);
    for (const w of t.why) if (!x.why.includes(w)) x.why.push(w);
    out.set(t.name, x);
  }
  return [...out.values()].sort((a, b) => KINDS.indexOf(a.kinds[0]!) - KINDS.indexOf(b.kinds[0]!) || (a.name < b.name ? -1 : 1));
}
export function costsMarkdown(decks: readonly CostsDeck[], v: CostsVerdict, meta: { commit: string; trials: number; full: boolean; derive: number }): string[] {
  const rows = decks.flatMap((d) => d.rows), T = touchedList(decks), sum = (rs: readonly CostsRow[], f: (r: CostsRow) => number): number => rs.reduce((n, r) => n + f(r), 0);
  const out = [`# Half cards and extra costs against neither (commit ${meta.commit}, DERIVE ${meta.derive})`, "", `${decks.length} decks, ${meta.trials} games an arm, T10, paired by game.${meta.full ? "" : " NOT THE REGISTERED RUN: other decks or fewer games."} Arm A = half cards, AB = both, each against 0 = neither. Pre-registration sha256 ${PREREG_SHA}.`, "",
    `## Rules: ${v.pass ? "R1 to R6 hold" : "A RULE FAILS"}`, "", ...v.gates.map((g) => `- ${g.pass ? "PASS" : "FAIL"} ${g.rule}. ${g.detail}`), ...v.elsewhere.map((e) => `- ${e}`), "",
    "Standard errors: \"se\" takes every game as its own draw, the games of one deck too, and is the one the rules read; \"by deck\" takes the games of a deck together.", "",
    "## Moved games", "", "| play | arm | games | moved | a counter only | first difference a weighed fetch | touched card seen only at the first difference | unexplained: TUTOR | unexplained: other |", "|---|---|---|---|---|---|---|---|---|"];
  for (const play of PLAY) for (const versus of VERSUS) {
    const r = rows.filter((x) => x.play === play && x.versus === versus), n = sum(r, (x) => x.games), m = sum(r, (x) => x.moved);
    out.push(`| ${play} | ${versus} | ${n} | ${m} (${pc(m, n)}) | ${sum(r, (x) => x.counterOnly)} | ${sum(r, (x) => x.weighed + x.weighedToHand)} | ${sum(r, (x) => x.atFirst)} | ${sum(r, (x) => x.notes.TUTOR)} | ${sum(r, (x) => x.unexplained - x.notes.TUTOR)} |`);
  }
  out.push("", "## Figures (reported; the rules read three of them)", "", "| play | figure | arm | 0 | arm | pooled (se; by deck) | within moved (se; by deck) |", "|---|---|---|---|---|---|---|");
  for (const f of figuresOf(decks)) out.push(`| ${f.play} | ${f.measure} | ${f.versus} | ${f.pooled.old.toFixed(4)} | ${f.pooled.now.toFixed(4)} | ${sg(f.pooled.mean)} (${f.pooled.se.toFixed(4)}; ${f.pooled.clustered.toFixed(4)}) | ${sg(f.within.mean)} (${f.within.se.toFixed(4)}; ${f.within.clustered.toFixed(4)}) |`);
  out.push("", "## By kind of touched card", "", "A moved game counts for every kind seen in it at or before its first difference; \"alone\": no other kind was.", "", "| play | arm | kind | moved games | cards seen by T8 (se; by deck) | alone | cards seen by T8, alone |", "|---|---|---|---|---|---|---|");
  for (const play of PLAY) for (const versus of VERSUS) for (const k of KINDS) {
    const r = rows.filter((x) => x.play === play && x.versus === versus), c = changeOf(r.map((x) => x.kinds[k].cards)), a = changeOf(r.map((x) => x.kinds[k].cardsAlone));
    if (c.n > 0 || versus === "AB") out.push(`| ${play} | ${versus} | ${k} | ${c.n} | ${sg(c.mean)} (${c.se.toFixed(4)}; ${c.clustered.toFixed(4)}) | ${a.n} | ${sg(a.mean)} (${a.se.toFixed(4)}; ${a.clustered.toFixed(4)}) |`);
  }
  out.push("", "## P(6 or more mana at T6), by cause", "", "Games with 6 mana in one arm and not in the other, by what the new arm's game gave up by T6 or a mulligan one arm took.", "", "| play | arm | cause | lost | won | net, all games |", "|---|---|---|---|---|---|");
  for (const play of PLAY) for (const versus of VERSUS) for (const c of CAUSES) {
    const r = rows.filter((x) => x.play === play && x.versus === versus), lost = sum(r, (x) => x.p6[c].lost), won = sum(r, (x) => x.p6[c].won);
    if (lost + won > 0) out.push(`| ${play} | ${versus} | ${c} | ${lost} | ${won} | ${sg((100 * (won - lost)) / Math.max(1, sum(r, (x) => x.games)), 3)} points |`);
  }
  const un = rows.flatMap((r) => r.firstUnexplained);
  if (un.length > 0) out.push("", `## Unexplained games (the first ${un.length})`, "", ...NOTES.map((n) => `- ${n}: ${sum(rows, (r) => r.notes[n])} (AB ${sum(rows.filter((r) => r.versus === "AB"), (r) => r.notes[n])})`), "", "| deck | play | arm | game | turn | 0 | arm | note |", "|---|---|---|---|---|---|---|---|", ...un.map((u) => `| ${u.deck} | ${u.play} | ${u.versus} | ${u.trial} | ${u.turn} | ${u.old} | ${u.now} | ${u.note} |`));
  out.push("", `## Touched cards (${T.length})`, "", "| card | kinds | reason | against 0 in | decks |", "|---|---|---|---|---|", ...T.map((t) => `| ${t.name} | ${t.kinds.join(", ")} | ${t.why.join("; ")} | ${t.arms.join(", ")} | ${t.decks} |`));
  const outside = [...new Set(decks.flatMap((d) => d.outside))], blanks = [...new Set(decks.flatMap((d) => d.blanks))].sort();
  out.push("", `Read differently and not in T: ${outside.length === 0 ? "none" : outside.join(", ")}.`, `Blanks (spells that did nothing and now wait): ${blanks.length === 0 ? "none" : blanks.join(", ")}.`, "",
    "## Decks", "", "| deck | cards of T A / AB | moved greedy A / AB | moved hold-up A / AB |", "|---|---|---|---|", ...decks.map((d) => { const m = (p: Play, w: Versus): string => String(d.rows.find((r) => r.play === p && r.versus === w)?.moved ?? "-"); return `| ${d.deck} | ${d.touched.A.length} / ${d.touched.AB.length} | ${m("greedy", "A")} / ${m("greedy", "AB")} | ${m("hold-up", "A")} / ${m("hold-up", "AB")} |`; }), "");
  return out;
}
