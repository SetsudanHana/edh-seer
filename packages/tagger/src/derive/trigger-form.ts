/** THE TRIGGER A HEADER STATES WHERE `Unit.trigger` CANNOT HOLD IT (#1993, "more triggers" T4 and T5; `Unit.header`): a step of our turn ("At the beginning of your first main phase"), a count ("your second spell each turn", "your third card each turn"), a batch ("one or more other creatures you control enter"), +1/+1 counters put on the card, a limit beside a class ("Whenever you sacrifice a creature, ... This ability triggers only once each turn"), and the condition right after any of them ("..., if you control a creature with power 4 or greater, ...": the intervening if, CR 603.4).
 *  THE SAME TWO READERS as `trigger-header.ts`, and the header is written in its plain form first: "your second noncreature spell each turn" is "a noncreature spell" and a count, "one or more artifacts you control enter" is "an artifact you control enters" and a batch. The word check (`eventOf`) and the trigger grammar (`parseTrigger`) must both read the plain form as one subject, and the grammar must read the printed one as that subject and the words taken out. A trigger the unit stores already must be the same.
 *  FAIL CLOSED: undefined for every other header. Only OUR events and steps ("your", "you control"): "each player's upkeep", "each combat" and "one or more creatures die" are no `header`, because the engine plays our seat alone and would run them as ours only. `buildUnits` writes the form only when nothing else of the clause is unread, and the old reasons stay beside it, so a reader that does not ask for `header` refuses the unit as before. */
import type { HeaderIf, SubjectFilter, TriggerHeader, Unit } from "../schema.js";
import { printedPreamble, withoutAbilityWord } from "../grammar/preamble.js";
import { parseTrigger, type TriggerReading } from "../grammar/trigger.js";
import { withoutFirstEachTurn } from "./limits.js";
import { conditionOf } from "./condition.js";
import { parseGate } from "./gate.js";
import { interveningIfOf } from "./intervening-if.js";
import { SUBTYPES } from "./subtypes.js";
import { canonical, eventOf, TYPE_WORDS } from "./trigger-header.js";

type Stored = { verbs: readonly string[]; subject: SubjectFilter };
type VerbOf = (event: string) => string | null;
type Base = Omit<TriggerHeader, "if"> & { plain: string };

const ORDINAL: Readonly<Record<string, number>> = { first: 1, second: 2, third: 3, fourth: 4, fifth: 5 };
const COUNT: Readonly<Record<string, number>> = { a: 1, an: 1, two: 2, three: 3, four: 4, five: 5 };
/** CR 505.1a: the first main phase of a turn is its precombat main phase, every other one is a postcombat main phase. */
const MAIN = /^at the beginning of (?:your (first|precombat|second|postcombat) main phase|each of your (postcombat )?main phases)$/i;
const SELF_EVENT = /^when(?:ever)? (?:~|this [a-z]+) (?:enters|dies|leaves the battlefield)$/i;
const COUNTERS = /^whenever (?:you put one or more (\S+) counters on|one or more (\S+) counters are put on) (?:~|this [a-z]+)$/i;
const NTH = /^whenever you (cast|draw) your ([a-z]+) (.{0,60}?)(spell|card) (?:each|in a) turn$/i;
const BATCH = /^whenever (?:you (discard|sacrifice) )?one or more (.+)$/i;
const VERB_ONE: readonly [string, string][] = [[" enter", " enters"], [" enter the battlefield", " enters the battlefield"], [" enter under your control", " enters under your control"], [" die", " dies"], [" leave the battlefield", " leaves the battlefield"]];

const BARE: SubjectFilter = { control: "you", token: null };
const same = (a: SubjectFilter | undefined, b: SubjectFilter): boolean => a !== undefined && canonical(a) === canonical(b);
const article = (kind: string): string => `${/^[aeiou]/i.test(kind) ? "an" : "a"} ${kind}`;
/** One reading of ours with no field beside its event and its subject but, where it is one we took out, the narrowing. */
function readOf(header: string, narrowing?: string): { event: string; subject: SubjectFilter } | undefined {
  const r = parseTrigger(header, null);
  if (r === null || Array.isArray(r)) return undefined;
  const { event, subject, control, narrowing: n, ...more } = r as TriggerReading;
  return control !== "you" || subject === undefined || (n ?? "") !== (narrowing ?? "") || Object.values(more).some((v) => v !== undefined) ? undefined : { event, subject };
}
/** A plain header of ours read by both readers: its stored verb and its subject. */
function plainRead(header: string, verbOf: VerbOf): { event: string; subject: SubjectFilter } | undefined {
  const r = readOf(header), event = r === undefined ? null : verbOf(r.event);
  if (r === undefined || event === null) return undefined;
  const w = eventOf(header, r.subject);
  return w !== undefined && w.whose === "you" && w.event === event ? { event, subject: r.subject } : undefined;
}
const KNOWN = (w: string): boolean => TYPE_WORDS.has(w.toLowerCase()) || SUBTYPES.has(w.toLowerCase()) || w === "token" || w === "card" || w === "spell";
/** The singular of a plural noun this file knows; any other word as it is ("other", "nontoken", "power"). */
function singular(w: string): string {
  if (!w.endsWith("s") || KNOWN(w)) return w;
  return [w.slice(0, -1), w.replace(/ies$/, "y"), w.replace(/ves$/, "f")].find((x) => x !== w && KNOWN(x)) ?? w;
}

const OF_TYPE = " of the chosen type", ATTACKS = / or attacks$/i;
/** "Whenever you cast a creature spell OF THE CHOSEN TYPE", "Whenever a creature you control of the chosen type enters or attacks": the header without those words, read as any other, and the type on its subject. The stored triggers must each say the type chosen is a creature type, of our choice. An attack beside the event is a second event of the one trigger. */
function chosenOf(header: string, trigger: Unit["trigger"], stored: readonly Stored[], verbOf: VerbOf): Base | undefined {
  const at = header.indexOf(OF_TYPE), attacks = ATTACKS.test(header);
  if (at < 0 || trigger === undefined || trigger.self === true || stored.length !== trigger.events.length || stored.some((t) => t.subject.chosenType !== true || t.subject.chosenKind !== "creature-type" || t.subject.chosenBy !== undefined)) return undefined;
  const plain = `${header.slice(0, at)}${header.slice(at + OF_TYPE.length)}`.replace(ATTACKS, ""), p = plainRead(plain, verbOf);
  return p === undefined ? undefined : { events: [p.event, ...(attacks ? ["attacks"] : [])], subject: { ...p.subject, chosenType: true, chosenKind: "creature-type" }, plain };
}
/** The header without its condition. */
function baseOf(header: string, trigger: Unit["trigger"], stored: readonly Stored[], verbOf: VerbOf, chosen: boolean): Base | undefined {
  if (header.includes(OF_TYPE)) return chosen ? chosenOf(header, trigger, stored, verbOf) : undefined;
  const main = MAIN.exec(header);
  if (main !== null) {
    const which = main[1]?.toLowerCase(), r = readOf(header, which === "first" ? "first" : undefined);
    if (r?.event !== "main-phase" || !same(r.subject, BARE)) return undefined;
    return { events: which === "first" || which === "precombat" ? ["first-main"] : which !== undefined || main[2] !== undefined ? ["second-main"] : ["first-main", "second-main"], plain: "At the beginning of your upkeep" };
  }
  for (const [words, event] of [["at the beginning of your draw step", "draw-step"], ["at the beginning of combat on your turn", "begin-combat"]] as const) {
    if (header.toLowerCase() !== words) continue;
    const r = readOf(header);
    return r?.event === event && same(r.subject, BARE) ? { events: [event], plain: "At the beginning of your upkeep" } : undefined;
  }
  if (SELF_EVENT.test(header)) {
    const r = readOf(header), event = r === undefined ? null : verbOf(r.event);
    return r?.subject.self === true && event !== null ? { events: [event], self: true, plain: header } : undefined;
  }
  // Counters are only ever put on the card here, and each time some are is one event, however many.
  const counters = COUNTERS.exec(header);
  if (counters !== null) {
    const counter = (counters[1] ?? counters[2])!, r = readOf(header), { type: _t, ...said } = r?.subject ?? {};
    if (r === undefined || verbOf(r.event) !== "counter-added" || !same(said as SubjectFilter, { ...BARE, self: true, counter }) || trigger?.self !== true || stored.some((t) => t.subject.self !== true || t.subject.counter !== counter)) return undefined;
    return { events: ["counter-added"], self: true, counter, batch: true, plain: header };
  }
  const nth = NTH.exec(header);
  if (nth !== null) {
    const n = ORDINAL[nth[2]!.toLowerCase()], kind = nth[3]!, verb = nth[1]!.toLowerCase(), noun = nth[4]!.toLowerCase();
    if (n === undefined || (verb === "cast") !== (noun === "spell") || (verb === "draw" && kind !== "")) return undefined;
    const plain = `Whenever you ${verb} ${article(`${kind}${noun}`)}`, p = plainRead(plain, verbOf), printed = readOf(header, header.slice(header.toLowerCase().indexOf(" your ") + 1));
    if (p === undefined || printed === undefined || verbOf(printed.event) !== p.event || !same(printed.subject, p.subject)) return undefined;
    return { events: [p.event], subject: p.subject, nth: n, plain };
  }
  const many = BATCH.exec(header);
  if (many !== null) {
    // The verb is the end of the header, the longest first.
    const verb = many[1] === undefined ? [...VERB_ONE].reverse().find(([v]) => many[2]!.endsWith(v)) : (["", ""] as const);
    if (verb === undefined) return undefined;
    const phrase = many[2]!.slice(0, many[2]!.length - verb[0].length), one = phrase.split(" ").map((w) => (w.endsWith(",") ? `${singular(w.slice(0, -1))},` : singular(w))).join(" ");
    const p = plainRead(`Whenever ${many[1] === undefined ? "" : `you ${many[1].toLowerCase()} `}${one.startsWith("other ") ? `another ${one.slice(6)}` : article(one)}${verb[1]}`, verbOf), printed = readOf(header);
    const { scope: _s, ...group } = printed?.subject ?? {};
    if (p === undefined || printed === undefined || verbOf(printed.event) !== p.event || !same(group as SubjectFilter, p.subject)) return undefined;
    return { events: [p.event], subject: p.subject, batch: true, plain: "Whenever you cast a spell" };
  }
  const p = plainRead(header, verbOf);
  return p === undefined ? undefined : { events: [p.event], subject: p.subject, plain: header };
}

const CAST = /^you(?:['’]ve| have)? cast (an?|[a-z]+ or more) (.{0,60}?)spells? this turn$/i;
/** THE CONDITION AFTER THE EVENT, or undefined. A count of our own permanents by `parseGate` (each noun a card type or a subtype), a commander of ours, the spells of a kind we have cast this turn, and the list of `condition.ts`. */
export function ifOf(text: string, verbOf: VerbOf): HeaderIf | undefined {
  const t = text.trim(), on = conditionOf(t);
  if (on !== undefined) return on;
  // CR 903.3d: to control a commander is to control a permanent that is one.
  if (/^you control (?:your|a) commander$/i.test(t)) return { kind: "commander", text: t };
  const cast = CAST.exec(t);
  if (cast !== null) {
    const need = COUNT[cast[1]!.toLowerCase().replace(/ or more$/, "")];
    // "Instant and/or sorcery spells" are counted together: each is one or the other.
    const p = need === undefined ? undefined : plainRead(`Whenever you cast ${article(`${need > 1 ? cast[2]!.replace(/ and\/or /g, " or ") : cast[2]!}spell`)}`, verbOf);
    return p === undefined ? undefined : { kind: "cast", need: need!, subject: p.subject, text: t };
  }
  const g = parseGate(t);
  if (g.kind !== "control" || g.basic === true || !g.nouns.every((n) => TYPE_WORDS.has(n) || SUBTYPES.has(n))) return undefined;
  return { kind: "control", need: g.need, nouns: g.nouns, ...(g.minPower === undefined ? {} : { minPower: g.minPower }), text: t };
}

const HEADER = /^(?:when|whenever|at)\b[^,]*/i;
const NEXT_IF = /^, if ([^,.]+), /i;
/** The form of a triggered clause's header, and the clause with a header the residue check reads as plain (`plain`), or undefined. `text`: the clause without its consumed riders (`readLimits`). `trigger`, `stored`: what the unit and its abilities hold, if anything. `chosen`: the card has us choose a creature type, any one. */
export function triggerFormOf(text: string, cardName: string, trigger: Unit["trigger"], stored: readonly Stored[], verbOf: VerbOf, chosen = false): { form: TriggerHeader; plain: string } | undefined {
  if (trigger !== undefined && ((trigger.events.length !== 1 && !text.includes(OF_TYPE)) || trigger.actor !== "you" || trigger.union === true)) return undefined;
  const bare = withoutAbilityWord(text), raw = HEADER.exec(bare)?.[0];
  if (raw === undefined) return undefined;
  const rest = bare.slice(raw.length), cond = NEXT_IF.exec(rest);
  // A header with a comma of its own is cut short here, and is not the one the grammar's preamble reads.
  const header = printedPreamble(`${raw},`, cardName);
  if (header === null || printedPreamble(text, cardName) !== header) return undefined;
  if (cond === null ? /^, if /i.test(rest) : interveningIfOf(bare) !== cond[1]!.trim()) return undefined;
  // A condition that is a list ("if you control an artifact, a creature, or a land, ...") is cut at its first comma: what comes next is more of it and no effect.
  if (cond !== null) { const next = rest.slice(cond[0].length).split(/[ ,]/)[0]!.toLowerCase(); if (/^(?:or|and|an?|another)$/.test(next) || KNOWN(singular(next)) || COUNT[next] !== undefined) return undefined; }
  const base = baseOf(trigger?.firstEachTurn === true ? withoutFirstEachTurn(header) : header, trigger, stored, verbOf, chosen);
  if (base === undefined) return undefined;
  const { plain, ...form } = base;
  // WHAT THE UNIT STORES ALREADY is the same trigger: its event, and its subject but for the "all" of a batch.
  if (trigger !== undefined && (trigger.events.join() !== form.events.join() || (form.events.length !== 1 && form.subject?.chosenType !== true) || (trigger.self === true) !== (form.self === true))) return undefined;
  if (form.self !== true) for (const t of stored) {
    const { scope: _s, ...subject } = t.subject;
    if (t.verbs.length !== 1 || !form.events.includes(t.verbs[0]!) || !same((form.batch === true ? subject : t.subject) as SubjectFilter, form.subject ?? BARE) || Object.entries(t).some(([k, v]) => k !== "verbs" && k !== "subject" && v !== undefined && !(k === "batched" && form.batch === true))) return undefined;
  }
  const on = cond === null ? undefined : ifOf(cond[1]!, verbOf);
  if (cond !== null && on === undefined) return undefined;
  if (form.subject !== undefined && same(form.subject, BARE)) delete form.subject;
  return { form: on === undefined ? form : { ...form, if: on }, plain: `${plain}, ${rest.slice(cond === null ? 2 : cond[0].length)}` };
}
