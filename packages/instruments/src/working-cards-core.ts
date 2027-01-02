/** WORKING CARDS (the "cards first" yardstick, #1993): how many of a deck's draw, card-to-hand, ramp, Treasure and token cards the sim makes DO their job. No Mongo, no I/O: `working-cards.ts` measures, this file reads cards, counts and compares.
 *
 *  WHICH CARD HAS A JOB. The card form says so for a clause that reads completely (`formJobs`: a draw of ours; a card of the library put into the hand, or searched for to the top (`toHand`); a search or a hand put of a land onto the battlefield; a create whose token is a Treasure, a creature, a Clue or a Food; a token that is a COPY is a row of its own, `copies`, and no such clause reads yet). A clause that does not read completely is decided by the REVIEWED LIST (`working-cards-list.json`), whose rows carry the class too:
 *  once such a clause reads, the form decides and its row is an error (`listProblems`), and an unread clause whose half-read form names a job must have a row (class `none` when the job is somebody else's: "its controller draws a card"). Cycling and typecycling are read off the printed keywords.
 *  HOW THE LIST WAS REVIEWED (2026-12-23, 2,232 rows): seeded by a text classifier that agreed with the form on every job of every clause that reads. Read by eye: the rows where only the half-read form saw a job (about 90), the rows seeded `b1`, `b2` or `d` (323), and the `a` rows whose text names an attack, a death, a sacrifice, an opponent or another player (355); 129 rows were corrected, and 10 more after a review: a job made from an object we do not control is `d`, one that waits for the monarch only combat gives us is `c`, and a spell or ability whose pay-off goes to the controller of the creature it kills or damages, and grows with or copies that creature or an X, is `b1` (Nin, Saw in Half); a fixed consolation for a removed permanent (Path to Exile, Pongify) stays `none`. NOT read one by one: the ordinary attack and combat-damage rows (about 340) and the other `a` rows (about 1,100), which stand as the classifier left them.
 *  THE REDUCERS (2027-01-01, 123 rows): every clause of the decks' cards whose form holds such a reduction or whose text says "less to cast" of other spells than the card itself, all read by eye; 5 are none (an ability made cheaper, a cost paid otherwise).
 *  TO PLAY (2027-01-01, 119 rows): a card of our own library exiled that we may play or cast, for its cost or for nothing; every clause of the decks' cards that exiles from it read by eye. A card of an opponent's library is none, a Junk token (its ability is the token's) has no row, and the two modes of Jeska's Will are one row, of its header.
 *  THE CLASS (`JobClass`) says what the clause waits for in a game with inert opponents: `a` nothing, it can fire; `b1` a creature of ours to sacrifice; `b2` a death or a leave caused elsewhere; `c` combat; `d` an opponent's action, permanent or target. A card's class for a job is the best of its clauses' (a, b1, b2, c, d).
 *  THE STATES of a can-fire card, one of: held (an answer or a protection spell is never cast), declined (the engine can run it, a ruling says the pilot does not), working (the clause runs), refused (a job clause reads, the engine does not run it) or unread. `readable` counts the can-fire cards with a job clause that reads, whatever became of them. */
import { cyclerOf } from "@edh-seer/matcher/sim-cycling";
import { segment } from "@edh-seer/tagger/segment";
import type { SubjectFilter } from "@edh-seer/tagger";
import type { Step, Unit } from "@edh-seer/tagger/schema";
import type { DeckCard } from "@edh-seer/matcher/types";
import { fnv1a32Utf8 } from "@edh-seer/matcher/sim-entry";
import { opponentHeader } from "@edh-seer/matcher/sim-clause-plan";

export const JOBS = ["draw", "toHand", "ramp", "treasure", "tokens", "clueFood", "copies", "cycling", "typecycling", "reducer", "toPlay"] as const;
export type Job = (typeof JOBS)[number];
export const CLASSES = ["a", "b1", "b2", "c", "d"] as const;
export type JobClass = (typeof CLASSES)[number];
/** One reviewed row: card, clause id, job, class (`none`: the half-read form names the job and the card does not do it for us), and the hash of the clause's cost and text (of the whole card for a spell, whose other lines are part of its class), so a changed printing or a moved clause id is seen. */
export type ListRow = [card: string, clause: number, job: Job, cls: JobClass | "none", text: string];
export const textHash = (text: string): string => fnv1a32Utf8(text).toString(16).padStart(8, "0");

const BASIC_TYPES: ReadonlySet<string> = new Set(["plains", "island", "swamp", "mountain", "forest", "gate", "desert"]);
const list = (x: unknown): string[] => (x === undefined ? [] : Array.isArray(x) ? x : [x]).map((t) => String(t).toLowerCase());
const isLand = (f: SubjectFilter | undefined): boolean => f !== undefined && (list(f.type).includes("land") || list(f.allTypes).includes("land") || list(f.subtype).some((t) => BASIC_TYPES.has(t)));
const filterOf = (o: Step["object"]): SubjectFilter | undefined => (typeof o === "object" && o !== null && !("index" in o) && o.ref === undefined ? (o as SubjectFilter) : undefined);
const stepsIn = (u: Unit): Step[] => [...u.steps, ...(u.modes?.modes.flat() ?? [])];

/** A CARD OF OUR LIBRARY OR OUR GRAVEYARD INTO THE HAND WITH NO DRAW (`toHand`): a look, a reveal or a mill that takes one, a search for one to the hand or to the top, a card of the graveyard returned to the one or put on the other (`Step.back`). A half-read form names no zone, and its reviewed row says which it is. */
const takesToHand = (s: Step, steps: readonly Step[]): boolean => {
  if (s.look !== undefined) return s.look.split !== undefined || s.look.takes.some((t) => t.to === undefined);
  if (s.back !== undefined) return true;
  if (s.op === "put") return s.to === "hand" && (s.from === undefined || s.from === "library");
  return s.op === "search" && steps.some((x) => x.op === "put" && x.to === "library" && x.position === "top");
};
/** The jobs the form's steps name, whether or not the unit reads completely. */
export function formJobs(dc: DeckCard, u: Unit, steps: readonly Step[] = stepsIn(u)): Set<Job> {
  const out = new Set<Job>();
  // A PERMANENT THAT MAKES OUR SPELLS COST LESS (`reducer`), not the card's own cost. What makes an ability cheaper has the same form, and its row says it is none.
  for (const s of steps) for (const i of s.abilities ?? []) { const a = dc.tags!.abilities[i]; if (a?.effect?.kind === "cost-reduction" && a.reduces?.self !== true && (a.effect.subject?.control === "you" || a.effect.subject?.control === "any")) out.add("reducer"); }
  const abilities = (s: Step) => (s.abilities ?? []).map((i) => dc.tags!.abilities[i]).filter((a) => a !== undefined);
  const toBoard = (s: Step): boolean => (s.op === "put" && (s.to === undefined || s.to === "battlefield")) || (s.op === "return" && s.to === "battlefield");
  for (const s of steps) {
    if (s.op === "draw" && (s.who === undefined || s.who === "you" || s.who === "each-player")) out.add("draw");
    if ((s.who === undefined || s.who === "you" || s.who === "each-player") && takesToHand(s, steps)) out.add("toHand");
    if (s.exile !== undefined) out.add("toPlay");
    if (s.look?.takes.some((t) => t.to === "battlefield" && t.of?.every(isLand) === true)) out.add("ramp");
    const f = filterOf(s.object);
    if (s.op === "search" && (isLand(f) || abilities(s).some((a) => isLand(a.effect?.subject))) && steps.some(toBoard)) out.add("ramp");
    if (toBoard(s) && s.from === "hand" && isLand(f)) out.add("ramp");
    if (s.op !== "create" || (s.who !== undefined && s.who !== "you" && s.who !== "each-player")) continue;
    for (const a of abilities(s)) for (const e of a.emits ?? []) {
      if (e.verb !== "create-token" || e.subject === undefined) continue;
      const sub = list(e.subject.subtype);
      if (sub.includes("treasure")) out.add("treasure");
      if (sub.includes("clue") || sub.includes("food")) out.add("clueFood");
      if (list(e.subject.type).includes("creature")) out.add("tokens");
    }
  }
  return out;
}

const COMBAT_EVENTS: ReadonlySet<string> = new Set(["attacks", "blocks", "becomes-blocked", "combat-damage", "damaged", "non-combat-damage"]);
const LEAVE_EVENTS: ReadonlySet<string> = new Set(["dies", "leaves", "sacrifice", "exiled", "enters-graveyard"]);
/** The printed words of an effect aimed at one object somebody else must own ("destroy target creature", "counter target spell"): at an empty table a spell with one has no legal target and is not cast (CR 601.2c). A player, "any target", a card in a graveyard, an object of ours and "up to" can always be chosen or left out. */
const AIMED = /\b(?:destroy|exile|counter|fights?|gain control of|tap|return|deals? \S+ damage to|gets? -\S+)\b([^.]*?)\btarget ([^.]*)/i;
const aimedAtOpponent = (text: string): boolean => { const m = AIMED.exec(text); return m !== null && !/\bup to\b|\bany\b/i.test(m[1]!) && !/^(?:players?|opponents?)\b|\byou (?:control|own)\b|\bgraveyards?\b/i.test(m[2]!); };

/** THE CLASS OF A CLAUSE THAT READS, off the form alone. */
export function classOfForm(dc: DeckCard, u: Unit, texts: ReadonlyMap<number, string>): JobClass {
  const text = texts.get(u.clause) ?? "";
  if (u.kind === "triggered") {
    if (u.trigger?.actor === "each-opponent" || opponentHeader(text)) return "d";
    const ev = u.trigger?.events ?? [];
    if (ev.length > 0 && ev.every((e) => COMBAT_EVENTS.has(e) || LEAVE_EVENTS.has(e))) return ev.some((e) => LEAVE_EVENTS.has(e)) ? "b2" : "c";
  }
  // "Sacrifice an artifact or creature" can be paid without a creature; a card that sacrifices itself needs none.
  const creature = (f: SubjectFilter | undefined): boolean => f !== undefined && f.self !== true && list(f.type).length > 0 && list(f.type).every((t) => t === "creature" || t === "planeswalker");
  const sacrificesOne = (x: Unit): boolean => x.steps.some((s) => s.op === "sacrifice" && s.may !== true && s.object !== "self" && [filterOf(s.object), ...(s.abilities ?? []).flatMap((i) => (dc.tags!.abilities[i]?.emits ?? []).filter((e) => e.verb === "sacrifice").map((e) => e.subject))].some(creature));
  if (u.cost?.sacrifice?.some((o) => creature(o.subject.self === true ? undefined : (o.subject as SubjectFilter))) === true || sacrificesOne(u)) return "b1";
  if (/\bif (?:a|another) creature died this turn\b/i.test(text)) return "b2";
  if (u.modes === undefined && aimedAtOpponent(text)) return "d";
  // A spell is cast whole: what a sibling line of it costs or aims at, the job line needs too.
  if (u.kind === "spell") for (const o of dc.tags!.units as readonly Unit[]) {
    if (o === u || o.kind !== "spell" || o.modes !== undefined || (o.face ?? 0) !== (u.face ?? 0)) continue;
    if (o.additional?.sacrifice?.some((x) => creature(x.subject.self === true ? undefined : (x.subject as SubjectFilter))) === true || (o.read.unread.includes("later: additional-cost") && sacrificesOne(o))) return "b1";
    if (aimedAtOpponent(texts.get(o.clause) ?? "")) return "d";
  }
  return "a";
}

const RULES: ReadonlySet<string> = new Set(["ability", "mode", "modal", "chapter", "granted", "level"]);
export interface ClauseText { clause: number; /** The clause's own text, a parsed modal header's with its modes'. */ text: string; /** What a list row's hash covers: the cost and the text, the whole oracle text of an instant or sorcery. */ key: string; keyword: boolean }
/** The card's rules and keyword clauses; a mode with no unit of its own is its header's. */
export function clausesOf(dc: DeckCard): ClauseText[] {
  const units = (dc.tags?.units ?? []) as readonly Unit[];
  const out: ClauseText[] = [], whole = /\b(?:Instant|Sorcery)\b/.test(dc.card.typeLine ?? "") ? dc.card.oracleText ?? "" : undefined;
  for (const g of segment(dc.card.oracleText ?? "", [...(dc.card.keywords ?? [])], dc.card.typeLine ?? "")) {
    if (g.kind === "keyword") { out.push({ clause: g.id, text: g.text, key: g.text, keyword: true }); continue; }
    if (!RULES.has(g.kind)) continue;
    const head = g.kind === "mode" && !units.some((u) => u.clause === g.id) ? out.find((x) => x.clause === g.parentId) : undefined;
    if (head !== undefined) { head.text += `\n${g.text}`; if (whole === undefined) head.key += `\n${g.text}`; }
    else out.push({ clause: g.id, text: g.text, key: whole ?? (g.cost === undefined ? g.text : `${g.cost}: ${g.text}`), keyword: false });
  }
  return out;
}

export interface JobClause { job: Job; clause: number; cls: JobClass; read: boolean }
/** THE LIST BY CARD, and its use. */
export type ListIndex = ReadonlyMap<string, readonly ListRow[]>;
export function indexList(rows: readonly ListRow[]): ListIndex { const m = new Map<string, ListRow[]>(); for (const r of rows) { const e = m.get(r[0]); if (e === undefined) m.set(r[0], [r]); else e.push(r); } return m; }

const isBasic = (dc: DeckCard): boolean => /\bBasic\b/.test(dc.card.typeLine ?? "") && /\bLand\b/.test(dc.card.typeLine ?? "");
/** Every job clause of a card: the form's for a clause that reads, the list's for one that does not. An untagged card has none. */
export function jobClauses(dc: DeckCard, rows: ListIndex): JobClause[] {
  if (dc.tags === null || isBasic(dc)) return [];
  const units = (dc.tags.units ?? []) as readonly Unit[], out: JobClause[] = [];
  const listed = rows.get(dc.card.name) ?? [], clauses = clausesOf(dc), texts = new Map(clauses.map((c) => [c.clause, c.text]));
  for (const c of clauses) {
    // "Artifact landcycling {2}" is no keyword line to the segmenter.
    if (c.keyword || /^[\w ]*\wcycling \{/i.test(c.text)) { const k = /^(\w[\w ]*)?cycling\b/i.exec(c.text); if (k !== null) out.push({ job: k[1] === undefined ? "cycling" : "typecycling", clause: c.clause, cls: "a", read: false }); continue; }
    const u = units.find((x) => x.clause === c.clause);
    if (u?.read.complete === true) {
      const cls = classOfForm(dc, u, texts), named = formJobs(dc, u);
      for (const job of named) out.push({ job, clause: c.clause, cls, read: true });
      // A half the reading leaves out (`CountedReading.beside`) is no job done: its reviewed row still says there is one.
      if ((u as { beside?: unknown }).beside !== undefined) for (const [, clause, job, was] of listed) if (clause === c.clause && was !== "none" && !named.has(job)) out.push({ job, clause, cls: was, read: false });
      continue;
    }
    for (const [, clause, job, cls] of listed) if (clause === c.clause && cls !== "none") out.push({ job, clause, cls, read: false });
  }
  return out;
}

/** WHAT IS WRONG WITH THE LIST, over the distinct cards of the decks. Empty when nothing is. */
export function listProblems(cards: ReadonlyMap<string, DeckCard>, rows: readonly ListRow[]): string[] {
  const out: string[] = [], seen = new Set<string>();
  const texts = new Map<string, ClauseText[]>();
  for (const [card, clause, job, , hash] of rows) {
    const key = `${card}#${clause} ${job}`;
    if (seen.has(key)) { out.push(`${key}: listed twice`); continue; }
    seen.add(key);
    const dc = cards.get(card);
    if (dc === undefined || dc.tags === null) { out.push(`${key}: no deck holds the card: delete the row`); continue; }
    let t = texts.get(card); if (t === undefined) { t = clausesOf(dc); texts.set(card, t); }
    const c = t.find((x) => x.clause === clause);
    if (c === undefined || c.keyword) { out.push(`${key}: the card has no such rules clause`); continue; }
    if (textHash(c.key) !== hash) { out.push(`${key}: the clause's text changed (${textHash(c.key)}): review the row again`); continue; }
    if (((dc.tags.units ?? []) as readonly Unit[]).find((x) => x.clause === clause)?.read.complete === true) out.push(`${key}: the clause reads now, so the form decides: delete the row`);
  }
  for (const [name, dc] of cards) {
    if (dc.tags === null || isBasic(dc)) continue;
    for (const u of (dc.tags.units ?? []) as readonly Unit[]) if (u.clause > 0 && !u.read.complete) for (const job of formJobs(dc, u)) if (!seen.has(`${name}#${u.clause} ${job}`) && !(job === "tokens" && seen.has(`${name}#${u.clause} copies`))) out.push(`${name}#${u.clause} ${job}: the half-read form names the job and no row says whether it is one: add a row`);
  }
  return out;
}

/** One deck's counts for one job, in card slots (copies counted). `canFire` = working + declined + held + refused + unread. */
/** The rules clauses that do not read, that no row lists and whose half-read form names no job: the instrument takes them for clauses without a job, on the word of the classifier that seeded the list. Counted at every run, so what was never looked at is no silent zero. */
export function unlisted(cards: ReadonlyMap<string, DeckCard>, rows: readonly ListRow[]): { card: string; clause: number; text: string }[] {
  const listed = new Set(rows.map((r) => `${r[0]}#${r[1]}`)), out: { card: string; clause: number; text: string }[] = [];
  for (const [name, dc] of cards) {
    if (dc.tags === null || isBasic(dc)) continue;
    const units = (dc.tags.units ?? []) as readonly Unit[];
    for (const c of clausesOf(dc)) {
      const u = units.find((x) => x.clause === c.clause);
      if (!c.keyword && u?.read.complete !== true && !listed.has(`${name}#${c.clause}`) && (u === undefined || formJobs(dc, u).size === 0)) out.push({ card: name, clause: c.clause, text: c.text });
    }
  }
  return out;
}

export interface JobCounts { all: number; canFire: number; readable: number; working: number; declined: number; held: number; gone: number; combat: number; opponents: number }
export const COUNT_KEYS = ["all", "canFire", "readable", "working", "declined", "held", "gone", "combat", "opponents"] as const;
export const noCounts = (): JobCounts => ({ all: 0, canFire: 0, readable: 0, working: 0, declined: 0, held: 0, gone: 0, combat: 0, opponents: 0 });
export type DeckCounts = Record<Job, JobCounts>;
export const emptyDeck = (): DeckCounts => Object.fromEntries(JOBS.map((j) => [j, noCounts()])) as DeckCounts;

/** What the run said of the card's clauses: `runs` the clauses that run and whose run steps name the job, `declined` those the pilot never uses. */
export interface CardRun { held: boolean; runs(clause: number, job: Job): boolean; declined(clause: number): boolean }
export type State = "working" | "declined" | "held" | "refused" | "unread" | "gone" | "combat" | "opponents";
/** THE STATE OF ONE CARD FOR ONE JOB, or undefined when it does not have the job. A clause outside class `a` never makes a card work: a death trigger that is read and never fires is not a working draw. A clause that gives up a creature of ours (class `b1`) and runs is one of class `a`: its cost is paid. */
export function stateOf(clauses: readonly JobClause[], job: Job, run: CardRun): { state: State; readable: boolean; /** The clauses that make it work. */ by: number[] } | undefined {
  const own = clauses.filter((c) => c.job === job).map((c) => (c.cls === "b1" && run.runs(c.clause, job) ? { ...c, cls: "a" as const } : c));
  if (own.length === 0) return undefined;
  const best = CLASSES.find((k) => own.some((c) => c.cls === k))!;
  if (best !== "a") return { state: best === "c" ? "combat" : best === "d" ? "opponents" : "gone", readable: false, by: [] };
  const fires = own.filter((c) => c.cls === "a"), readable = fires.some((c) => c.read);
  if (run.held) return { state: "held", readable, by: [] };
  const by = fires.filter((c) => run.runs(c.clause, job)).map((c) => c.clause);
  if (by.length > 0) return { state: "working", readable, by };
  return { state: fires.some((c) => run.declined(c.clause)) ? "declined" : readable ? "refused" : "unread", readable, by };
}
/** The step that does the job, by the op of the run step. */
export const DOES: Readonly<Record<string, readonly Job[]>> = { draw: ["draw"], put: ["ramp", "toHand", "toPlay"], exile: ["toPlay"], return: ["ramp", "toHand"], create: ["treasure", "tokens", "clueFood", "copies"] };
/** DO THE STEPS THAT RUN DO THE JOB? Asked of a "choose one", which runs one mode of it, and of a clause that leaves a part of itself out. */
export const stepsDo = (steps: readonly { op: string; to?: string; exile?: unknown; look?: { split?: unknown; takes: readonly { to?: string }[] } }[], job: Job): boolean => steps.some((x) => {
  if (DOES[x.op]?.includes(job) !== true) return false;
  const puts = (to: string | undefined): boolean => x.look?.takes.some((t) => t.to === to) === true;
  if (job === "ramp") return x.look === undefined ? x.to === "battlefield" : puts("battlefield");
  if (job === "toHand") return x.look === undefined ? x.to !== "battlefield" : x.look.split !== undefined || puts(undefined);
  return job !== "toPlay" || x.exile !== undefined;
});
/** THE CYCLING JOBS: the engine's own reading of the card (`cyclerOf`) says whether the pilot cycles it, to draw (`cycling`) or for a land (`typecycling`). The card's cycling clause reads when its row holds a record for it (`CardTags.faces`); one that reads and is never cycled is declined (an {X} in the cost, a trigger that hits us, a search for another kind).
 *  A held answer is cycled for a land and never to draw, as in the run. Every other job is as it was. */
export function cyclingRun(dc: DeckCard, clauses: readonly JobClause[], was: CardRun): { clauses: readonly JobClause[]; run(job: Job): CardRun } {
  // A use from the hand that is no cycling is a clause of the card (`runOf`, working-cards.ts).
  const found = cyclerOf(dc), uses = found?.hand === undefined ? found : undefined, read = dc.tags?.faces?.some((f) => f.keywords.some((k) => k.name === "cycling")) === true, does: Job | undefined = uses === undefined ? undefined : uses.finds ? "typecycling" : "cycling";
  return {
    clauses: clauses.map((c) => (c.job === "cycling" || c.job === "typecycling" ? { ...c, read } : c)),
    run: (job) => (job !== "cycling" && job !== "typecycling" ? was : { held: was.held && !(does === job && uses!.finds), runs: () => does === job, declined: () => read && does !== job }),
  };
}
export function count(into: JobCounts, s: { state: State; readable: boolean }): void {
  into.all++;
  if (s.state === "gone" || s.state === "combat" || s.state === "opponents") { into[s.state]++; return; }
  into.canFire++;
  if (s.readable) into.readable++;
  if (s.state === "working" || s.state === "declined" || s.state === "held") into[s.state]++;
}

export interface WorkingSnapshot { format: 1; deriveVersion: number; decks: Record<string, DeckCounts>; overall: DeckCounts }
export function sumDecks(decks: readonly DeckCounts[]): DeckCounts {
  const o = emptyDeck();
  for (const d of decks) for (const j of JOBS) for (const k of COUNT_KEYS) o[j][k] += d[j][k];
  return o;
}
/** Per row: the classes add up to `all`, no state is more than the can-fire cards; the decks add up to the overall. Empty when consistent. */
export function snapshotProblems(s: WorkingSnapshot): string[] {
  const out: string[] = [];
  for (const [id, d] of Object.entries(s.decks)) for (const j of JOBS) {
    const c = d[j];
    if (c.canFire + c.gone + c.combat + c.opponents !== c.all) out.push(`${id} ${j}: the classes do not add up to ${c.all}`);
    if (c.working + c.declined + c.held > c.canFire || c.readable > c.canFire) out.push(`${id} ${j}: more states than can-fire cards`);
  }
  if (JSON.stringify(sumDecks(Object.values(s.decks))) !== JSON.stringify(s.overall)) out.push("overall is not the sum of the decks");
  return out;
}

export type Verdict = { exit: 0 | 1; message: string };
/** Both directions fail, per job: a fall of the working count is a regression, a rise (or any other moved count) must be banked. */
export function compareToSnapshot(now: WorkingSnapshot, banked: WorkingSnapshot): Verdict {
  if (now.deriveVersion !== banked.deriveVersion) return { exit: 1, message: `snapshot is at DERIVE_VERSION ${banked.deriveVersion}, this run at ${now.deriveVersion}: re-run with --bank after re-deriving` };
  const moved = JOBS.map((j) => ({ j, a: banked.overall[j].working, b: now.overall[j].working }));
  const say = (x: typeof moved): string => x.map(({ j, a, b }) => `${j} ${a} -> ${b}`).join(", ");
  const fell = moved.filter((x) => x.b < x.a), rose = moved.filter((x) => x.b > x.a);
  if (fell.length > 0) return { exit: 1, message: `working cards FELL: ${say(fell)}` };
  if (rose.length > 0) return { exit: 1, message: `working cards ROSE and are not banked: ${say(rose)}: re-run with --bank and quote the numbers` };
  if (JSON.stringify(now) !== JSON.stringify(banked)) return { exit: 1, message: "counts moved with the working totals unchanged (a deck row or another column moved): re-run with --bank and say why" };
  return { exit: 0, message: "equals the snapshot" };
}

// CEILING: "did its job" is that the step RAN: a search that found no land and a draw from an empty library count as done. Measured 2026-12-23: 98.6% of the seen working ramp cards ran their step, and a library without a land to find is not told apart.
/** THE FIRED SHARE: of the games that saw a working card, how many it did its job in. `never`: working cards seen in at least `min` games that did it in none ("reads but never happens"). */
export interface Fired { seen: number; did: number }
export function firedSummary(rows: ReadonlyMap<string, Fired>, min = 20): { seen: number; did: number; share: number; never: string[] } {
  let seen = 0, did = 0;
  const never: string[] = [];
  for (const [card, f] of rows) { seen += f.seen; did += f.did; if (f.did === 0 && f.seen >= min) never.push(card); }
  return { seen, did, share: seen === 0 ? 0 : did / seen, never: never.sort() };
}
