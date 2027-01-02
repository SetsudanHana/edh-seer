/** TRIGGER HEADERS READ WHOLE (#1993, T1): a trigger header the residue could not call plain, but whose every word is in the unit's own trigger (`HEADER_READ`, derive's `trigger-header.ts`: the trigger grammar reads the same thing), is taken as read.
 *  `simulateLegacy` reads every card as `trustedCard`, a copy without that reason (a header that is not trusted keeps it, and `engineUnits` calls it `cond: trigger`), so the plan, the deaths and the report all see one card. What the header asks is then the engine's own to answer: an actor other than us and a filter key it cannot test are refused by name in `clauses.ts`.
 *  FAIL CLOSED: a header of a face that is not in play is not trusted (`faceInPlay`; CR 712.6c: a permanent with its front face up has only that face's characteristics). A header that a card's PRINTED numbers could satisfy when the object on the battlefield does not is not trusted (`misjudged`), nor is a card that a keyword ends or charges for at our upkeep.
 *  Pure and browser-safe.
 *  THE FILTER (T3): what the header asks for is rewritten in words the object test reads (`askable`: "a historic spell", "an Aura, Equipment, or Vehicle spell", "a colorless spell"), and which cards each clause hears is worked out once per run (`hearing`): a cast asks the spell, a discard the card, any other event the permanent.
 *  THE PAYMENT (T2): a trigger that says "you may pay {1}. If you do, ..." or "you may discard a card. If you do, ..." is read by `paidUnit`; when it is paid is the turn's to answer (`payFor`, `legacy.ts`).
 *  THE STEPS, COUNTS, BATCHES, CONDITIONS AND LIMITS (T4, T5): a header derive reads whole but `Unit.trigger` cannot hold (`Unit.header`) is made the unit's trigger, and what it asks beside its event is on the unit as `asks` (`TriggerAsks`), answered as it triggers and as it resolves (`legacy.ts`). */
import { CARD_TYPES } from "./conditions.js";
import type { Ability, SubjectFilter } from "@edh-seer/tagger";
import { HEADER_READ } from "@edh-seer/tagger/census-shared";
import type { BoardCount, HeaderIf, Step, Unit } from "@edh-seer/tagger/schema";
import type { DeckCard } from "../../types.js";
import { countsAsLand } from "../../typeline.js";
import { castableManaCost } from "../../split-cost.js";
import { CREATURE_SUBTYPES } from "@edh-seer/tagger/subtypes";
import { isEveryCreatureType } from "@edh-seer/tagger/characteristics";
import { parseCost } from "../../goldfish.js";
import { UPKEEP_KEYWORDS } from "./clause-plan.js";
import { TOKENS_ONLY } from "./half-card.js";
import type { ClauseDef } from "./clauses.js";
import { asksCard, factsOfCard, namesType, type Heard } from "./dispatch.js";
import { oursOf } from "./our-half.js";
import { perCard } from "./per-card.js";
import { EVENT_OF_VERB, EV_CAST, EV_DIES, EV_DISCARD, TURN_STEPS } from "./events.js";
import { kindOnly, type BoardNumber, type TypeCount } from "./counts.js";
import { filterGaps, objectSatisfies, type EngineFilter, type ObjectFacts } from "./object.js";
import { parseReferent } from "./scaling.js";
import { PAYABLE_SYMBOL, dropParens, type AskingUnit, type SharedUnit, type TriggerAsks } from "./unit-gaps.js";
import { segment } from "@edh-seer/tagger/segment";

/** CAN THE PRINTED CARD PASS A TEST THE OBJECT FAILS, and the engine not tell? "Power 2 or less" of a creature that dies (its counters are not read; of one that ENTERS the run asks `growsItself` and `raisesOthers`), and a permanent that is no creature (a printed creature may be none, `permanentFacts`). */
function misjudged(events: readonly string[], f: SubjectFilter): boolean {
  const size = (f.stats ?? []).filter((p) => p.metric !== "mana-value" && p.op !== "gte");
  const asked = size.every((p) => p.op === "lte") && events.every((e) => e === "enters") && [f.type].flat().includes("creature");
  return (size.length > 0 && !asked) || (!events.every((e) => e === "cast" || e === "discard") && [f.notType ?? []].flat().includes("creature"));
}

/** CR 700.6: historic is legendary, an artifact or a Saga. */
const HISTORIC: readonly Partial<SubjectFilter>[] = [{ legendary: true }, { type: "artifact" }, { subtype: "saga" }];
const COLOURS = ["W", "U", "B", "R", "G"];
const PART_KEYS: ReadonlySet<string> = new Set(["type", "allTypes", "subtype", "legendary"]);
/** A TRIGGER'S SUBJECT IN WORDS THE OBJECT TEST READS (`object.ts`), itself where nothing changes. A spell is what a cast is of, so the word goes ("spell" is no card type); colourless is none of the five colours (CR 105.2c); historic, and a list that mixes types with subtypes, become `among`. A key that is not rewritten keeps its own refusal (`filterGaps`), and "when you cast this spell" is no trigger of a permanent. */
export function askable(events: readonly string[], f: SubjectFilter): SubjectFilter {
  if (f.self === true) return f;
  const cast = events.every((e) => e === "cast"), out: EngineFilter = { ...f };
  if (cast && f.type === "spell") delete out.type;
  // "A blue permanent spell": the types beside it say the same.
  if (cast && f.umbrella === "permanent" && Array.isArray(f.type)) delete out.umbrella;
  if (f.colors?.length === 1 && f.colors[0] === "C") { delete out.colors; out.notColors = [...(f.notColors ?? []), ...COLOURS]; }
  if (f.historic === true && f.anyOf === undefined) { delete out.historic; out.among = HISTORIC; }
  const parts = f.historic === true ? undefined : f.anyOf?.map(({ type, ...x }): Partial<SubjectFilter> => (type === undefined || (cast && type === "spell") ? x : { ...x, type }));
  if (parts?.every((x) => Object.keys(x).length > 0 && Object.keys(x).every((k) => PART_KEYS.has(k)))) { delete out.anyOf; out.among = parts; }
  return JSON.stringify(out) === JSON.stringify(f) ? f : out;
}

/** The land face a card is played as, when that is not its front (`countsAsLand`; CR 712.9); 0 is the front. */
const faceInPlay = (card: DeckCard["card"]): number => { const faces = (card.typeLine ?? "").split("//"); return countsAsLand(card) && !/\bLand\b/.test(faces[0]!) ? Math.max(1, faces.findIndex((x) => /\bLand\b/.test(x))) : 0; };

/** Reasons that say no more than "you may pay ..., if you do": what `paidUnit` reads itself. */
const PAID_UNREAD: ReadonlySet<string> = new Set(["link: if-did", "op: pay", HEADER_READ]);
/** Words after "If you do," that ask for something the steps do not say. */
const MORE_ASKED = /\b(?:may|pays?|unless|instead|otherwise|if|when|whenever|only)\b/i;
/** A TRIGGER THAT ASKS FOR A PAYMENT AS IT RESOLVES (T2, #1993; CR 603.5, CR 608.2d, CR 118.12: the "if you do" asks whether the choice was made and the cost paid): "<header>, you may pay {1}. If you do, <effect>." or "... you may discard a card. If you do, <effect>.", those words and no other. The unit with the payment as its `cost`, and the steps the payment buys with no "may" of their own; undefined for any other clause.
 *  Derive stores no amount for a payment (`op: pay` in `read.unread`, no step), so the mana is read off the printed clause, as a card's own costs are. FAIL CLOSED: {X}, energy, life, a sacrifice, two parts ("pay {1} and discard a card"), "when you do" and any limit after it keep the clause unread. So does a card given up for anything but a card, drawn or found (Scarlet Spider, Kaine: a counter): the ruling is about one card for another. */
function paidUnit(u: Unit, text: string): Unit | undefined {
  if (u.kind !== "triggered" || u.cost !== undefined || u.modes !== undefined || !u.read.unread.includes("link: if-did") || u.read.unread.some((r) => !PAID_UNREAD.has(r))) return undefined;
  // "Do this only once each turn" is the unit's own field (`limits.doOnce`): the sentence is read, and only that one, the last.
  const whole = dropParens(text).trim(), t = u.limits?.doOnce === true ? whole.replace(/ Do this only once each turn\.$/, "") : whole, at = t.indexOf(", you may "), rest = t.slice(at + 10), end = rest.indexOf(". If you do, ");
  if (at < 0 || end < 0 || t.slice(0, at).includes(".")) return undefined;
  const asks = rest.slice(0, end), effect = rest.slice(end + 13);
  if (effect.indexOf(".") !== effect.length - 1 || MORE_ASKED.test(effect)) return undefined;
  const bare = (steps: Unit["steps"]): Unit["steps"] => steps.map(({ may: _m, ...s }) => s);
  const read = { ...u.read, unread: u.read.unread.filter((r) => r === HEADER_READ) };
  if (asks === "discard a card") {
    const [first, ...buys] = u.steps;
    if (first === undefined || first.op !== "discard" || first.may !== true || Object.keys(first).some((k) => k !== "op" && k !== "may" && k !== "amount" && k !== "abilities") || JSON.stringify(first.amount) !== '{"fixed":1}' || !buys.some((x) => x.op === "draw" || (x.op === "search" && x.to === "hand")) || u.read.unread.includes("op: pay")) return undefined;
    return { ...u, steps: bare(buys), cost: { discard: [{ amount: "1", subject: {} }] } as unknown as NonNullable<Unit["cost"]>, read };
  }
  if (!asks.startsWith("pay {") || !u.read.unread.includes("op: pay") || u.steps.length === 0 || u.steps[0]!.may !== true) return undefined;
  const mana = asks.slice(4), symbols = mana.match(/\{[^{}]*\}/g) ?? [];
  if (symbols.join("") !== mana || symbols.some((x) => !PAYABLE_SYMBOL.test(x)) || symbols.every((x) => x === "{0}")) return undefined;
  return { ...u, steps: bare(u.steps), cost: { mana }, read };
}

/** The events that may be counted over a turn: ours, about no object the count would have to know but a spell. Life lost is not one: a fetch land or a painland costs life the engine does not take, so its first loss of a turn may be a later one. */
const COUNTED_EVENTS: ReadonlySet<string> = new Set(["cast", "draw", "gain-life"]);
/** THE UNIT AS THE HEADER DERIVE READ WHOLE (`Unit.header`, T4 and T5), or as it stands when only a limit or the step of combat kept it out: its trigger, the subject its abilities are to hold (`undefined`: the stored one), and what it asks beside them. Undefined: nothing of the kind, or something the engine cannot answer.
 *  "For the first time each turn" is the first such event of the turn, so it is `nth: 1`; it is run only for an event that can be counted, never for one about a permanent ("dies for the first time each turn"). */
function askingUnit(u: Unit): { unit: AskingUnit & SharedUnit; subject?: SubjectFilter } | undefined {
  const h = u.header, first = u.trigger?.firstEachTurn === true;
  const events = h?.events ?? u.trigger?.events ?? [];
  const complete = u.read.unread.every((r) => r === HEADER_READ);
  if (h === undefined && (!complete || u.trigger?.actor !== "you" || !(first || u.trigger.oncePerTurn === true || u.limits?.doOnce === true || events.includes("begin-combat")))) return undefined;
  if (first && (h?.nth !== undefined || h?.batch === true)) return undefined;
  const asks: TriggerAsks = {}, nth = first ? 1 : h?.nth;
  if (nth !== undefined) { if (events.length !== 1 || !COUNTED_EVENTS.has(events[0]!)) return undefined; asks.nth = nth; }
  if (h?.batch === true) asks.batch = true;
  if (h?.counter !== undefined) asks.counter = h.counter;
  // Our untap step has untapped it before our upkeep and our draw step, and nothing taps it in between; later in the turn the engine does not know (a mana source is not marked tapped by a payment).
  if (h?.if?.kind === "untapped" && !events.every((e) => e === "upkeep" || e === "draw-step")) return undefined;
  if (h?.if !== undefined) {
    const on: HeaderIf = h.if.kind === "cast" ? { ...h.if, subject: askable(["cast"], h.if.subject) } : h.if;
    if (on.kind === "cast" && filterGaps(on.subject).length > 0) return undefined;
    asks.if = on;
  }
  if (u.trigger?.oncePerTurn === true) asks.oncePerTurn = true;
  if (u.limits?.doOnce === true) asks.doOnce = true;
  if (h === undefined) return { unit: { ...u, asks } };
  // A MODAL TRIGGER'S SUBJECT HAS NOWHERE TO STAND: the filter is read off the abilities of the header's own clause (`triggerOf`, clauses.ts), and a header has none, its modes do. A step of our turn has no subject.
  // CEILING: any other header of a modal trigger stays unread. Measured 2026-12-27 over the corpus: 1 card (Cosmogrand Zenith, "your second spell each turn, choose one").
  if (u.modes !== undefined && !events.every((e) => TURN_STEPS.has(e))) return undefined;
  const subject: SubjectFilter = h.self === true ? { control: "you", token: null, self: true } : h.subject ?? { control: "you", token: null };
  // "Enters or attacks" (CR 603.2): either sets it off, and nobody attacks here, so the other is heard alone and the attack is a row of the not-run list.
  const heard = events.length > 1 ? events.filter((e) => e !== "attacks") : events;
  return { unit: { ...u, ...(heard.length === events.length ? {} : { beside: ["attacks, and nobody attacks"] }), trigger: { events: heard, ...(h.self === true ? { self: true as const } : {}), actor: "you" }, asks, read: { complete: true, unread: [] } }, subject };
}
/** The names derive lists a refused trigger of these events under (`CardTags.unknownTriggers`). */
const refusedAs = (events: readonly string[]): string[] => events.flatMap((e) => (e === "first-main" || e === "second-main" ? ["main-phase"] : [e])).flatMap((e) => [e, `if:${e}`, `narrowing:${e}`]);

/** ITS OWN POWER, FOR THE CREATURE THAT ENTERS, is a number of the card: the printed one. Undefined where that is not what it enters with: a star, counters it enters with (Prime Speaker Zegana), a creature its own text makes smaller. */
const ownPower = (dc: DeckCard): number | undefined => (growsItself(dc.card) ? undefined : (permanentFacts(dc) ?? cardFacts(dc)).power);
/** The steps with that number in place of its name, or as they are. "You may draw cards equal to its power. If you do, discard two cards" is an offer we take where it does not cost a card (Champion of Wits, two for two), and then it is no choice any more; any other stays one, which nothing runs. */
function withOwnPower(dc: DeckCard, steps: readonly Step[]): Step[] {
  const own = (s: Step): boolean => s.amount !== undefined && "count" in s.amount && s.amount.count === "own-power", power = steps.some(own) ? ownPower(dc) : undefined;
  if (power === undefined) return [...steps];
  const out = steps.map((s): Step => (own(s) ? { ...s, amount: { fixed: power } } : s)), of = (op: string): number => out.reduce((n, s) => n + (s.op === op ? (s.amount as { fixed: number }).fixed : 0), 0);
  return of("draw") < of("discard") ? out : out.map(({ may: _m, ...s }) => s);
}
/** A NUMBER OF OUR BOARD (`BoardCount`): which permanents it looks at, and what it takes of each: the most of a power or a mana value, or one for each. The power of the creature itself and a commander's mana value are numbers of a card, not of the board. */
const LOOKS_AT: Readonly<Partial<Record<BoardCount, { of: Partial<EngineFilter>; by: "power" | "mana-value" | "one" }>>> = {
  "greatest-power": { of: { type: "creature" }, by: "power" }, "greatest-power-nonhuman": { of: { type: "creature", notSubtype: ["human"] }, by: "power" }, "target-power": { of: { type: "creature" }, by: "power" },
  "greatest-mana-value": { of: {}, by: "mana-value" }, "greatest-mana-value-artifact": { of: { type: "artifact" }, by: "mana-value" }, "greatest-mana-value-historic": { of: { among: HISTORIC }, by: "mana-value" },
  islands: { of: { type: "land", subtype: "island" }, by: "one" },
};
/** How the number is made of what each permanent is worth to it. */
export const countsBy = (n: BoardNumber): "power" | "mana-value" | "one" | undefined => (typeof n === "string" ? LOOKS_AT[n]?.by : "one");
/** What the card is worth to the count as a permanent of ours; undefined: it is not looked at. A creature nobody may target is no target of ours either (CR 702.18a; a protection is taken for one, whatever it is from). */
export function worthOf(n: BoardNumber, dc: DeckCard): number | undefined {
  // Permanents of a kind, cards and tokens alike: one each, or the power it prints where the count asks for one (the run asks whether that is enough, with its counters and what shrinks it). "Other" is the run's to ask.
  if (typeof n !== "string") { const as = asPermanent(dc), of = kindOnly(n); return !as.every((f) => objectSatisfies(of, f)) ? undefined : n.stats === undefined ? 1 : as.some((f) => f.power === undefined) ? undefined : Math.min(...as.map((f) => f.power!)); }
  const at = LOOKS_AT[n], f = permanentFacts(dc) ?? cardFacts(dc);
  if (at === undefined || !objectSatisfies(at.of as SubjectFilter, f)) return undefined;
  if (n === "target-power" && (dc.card.keywords ?? []).some((k) => /^(?:shroud|protection)\b/i.test(k))) return undefined;
  return at.by === "one" ? 1 : at.by === "power" ? f.power ?? 0 : f.manaValue;
}

/** The creature types among the subtypes of an object ("all": every one, CR 702.73a). */
export function creatureTypesIn(f: ObjectFacts): readonly string[] | "all" { const l = f.subtypes.filter((t) => CREATURE_TYPES.has(t)); return l.length === CREATURE_TYPES.size ? "all" : l; }
/** The creature types of the card as a permanent of ours ("all": every one, CR 702.73a), for a count of the type chosen and for the type a deck chooses (`deck-type.ts`). */
export function creatureTypesOf(dc: DeckCard): readonly string[] | "all" {
  const types = asPermanent(dc).map(creatureTypesIn), lists = types.filter((l) => l !== "all");
  return lists.length === 0 ? "all" : lists[0]!.filter((t) => lists.every((l) => l.includes(t)));
}

/** The types a card says it has beside those of its line: "Burakos is also a Cleric, Rogue, Warrior, and Wizard." Only of itself by name, so an Army that "is also an Orc" is another object's.
 *  Read over the corpus 2026-12-27: 4 cards say it (Burakos, Stonework Packbeast, Tajuru Paragon, Veteran Adventurer), and with "is every creature type" they are all whose stored row has a type the line does not. One that "is the chosen type in addition to its other types" (Adaptive Automaton, Metallic Mimic, Roaming Throne, Titan of Littjara) has the type its deck chooses, which the card does not say: `printedMost` lets it be any one. Not read: a land's chosen type (Thran Portal), and one that holds "as long as" something does (Weatherlight Compleated, Ezio). */
function alsoIs(card: DeckCard["card"]): string {
  const text = card.oracleText ?? "";
  for (const name of [card.name, card.name.split(",")[0]!]) {
    const at = text.indexOf(`${name} is also a`);
    if (at >= 0) return text.slice(at + name.length + " is also ".length).split(".")[0]!.replace(/,/g, " ").toLowerCase();
  }
  return "";
}
/** TESTS (`countCheck`): the most permanents of the kind there can be among `cards`, counted again from the printed cards alone and from none of the lists above: the words of the type line, both faces of it, the types its text adds (`alsoIs`), and every creature type for a card that says it has them or that has one it chose. What else the count asks (a colour, a power) can only take away. */
export function printedMost(f: TypeCount, cards: readonly DeckCard["card"][]): number {
  const said = cards.map((c) => { const line = ` ${(c.typeLine ?? "").toLowerCase()} ${alsoIs(c)} `; return (t: string): boolean => line.includes(` ${t} `); }), any = cards.map((c) => /\bchangeling\b|\bevery creature type\b|\bchoose a creature type\.\n[^\n.]* is the chosen type in addition to its other types\./i.test(`${(c.keywords ?? []).join()} ${c.oracleText ?? ""}`));
  const list = (x: string | string[] | undefined): string[] => (x === undefined ? [] : [x].flat()), types = [...list(f.type), ...list(f.allTypes)].filter((t) => t !== "permanent"), sub = list(f.subtype);
  const kind = cards.map((_, i) => i).filter((i) => types.every((t) => said[i]!(t)) && (sub.length === 0 || sub.some((t) => said[i]!(t) || (any[i]! && CREATURE_TYPES.has(t)))));
  if (f.chosenType !== true) return kind.length;
  const best = new Map<string, number>();
  for (const i of kind) if (!any[i]!) for (const t of CREATURE_TYPES) if (said[i]!(t)) best.set(t, (best.get(t) ?? 0) + 1);
  return kind.filter((i) => any[i]!).length + Math.max(0, ...best.values());
}

/** A clause whose X is the one the card is cast for. */
export const ofItsCast = (u: Unit): boolean => (u.face ?? 0) === 0 && (u.kind === "spell" || (u.kind === "triggered" && (u.header ?? u.trigger)?.self === true && (u.header ?? u.trigger)!.events.join() === "enters"));
/** X PAID (#1993, owner ruling 2026-12-25): the unit draws as many cards, or finds as many lands, as the X its spell is cast for: a clause of the spell itself, or what the creature it becomes does as it enters (CR 107.3m). The front face alone: a cost is read off that one. An activated ability's X is its own cost's, which the pilot does not choose, and a tutor for "mana value X or less" is not this. */
const paidX = (u: Unit): boolean => ofItsCast(u) && u.steps.some((s) => (s.op === "draw" || s.exile !== undefined || (s.op === "search" && typeof s.object === "object" && "type" in s.object && s.object.type === "land")) && s.amount !== undefined && "x" in s.amount);
/** How many {X} the card's cost has. */
export const xInCost = (dc: DeckCard): number => (castableManaCost(dc.card) ?? "").split("{X}").length - 1;
const ALTERNATIVE = "later: alternative-cost", FREE_SPELL = /^You may cast an? [^.]*\bfrom your hand without paying its mana cost\.$/;
type Kept = WeakMap<DeckCard, { tags: DeckCard["tags"]; card: DeckCard["card"]; out: DeckCard }>;
const countedMemo: Kept = new WeakMap();
/** Some number of the reading is a count of what we control (`TypeCount`). */
const countsKind = (u: Unit): boolean => u.counted!.steps.some((s) => s.amount !== undefined && "count" in s.amount && typeof s.amount.count !== "string");
/** THE CARD WITH ITS CLAUSES READ FOR ONE SEAT (#1993): each clause derive read for one seat (`Unit.counted`: "each player draws two cards", "target player draws two cards and loses 2 life"; CR 121.2c: each player performs their own draws) and each search for up to N basic lands in words of its own ("that share a land type"), with that reading in place of its steps and of its reasons, made once per card. The stored unit keeps the reasons it had, for any reader that does not ask this. The result still has to go through `trustedCard`: a header is its to read. */
export function countedCard(dc: DeckCard): DeckCard {
  const units = dc.tags?.units as readonly Unit[] | undefined;
  // A face that is not the card's own to cast is left as it was: a prepare spell is only ever a copy's (CR 723.3), a back face is what the permanent turns into. The halves of a split card are cast. Nor does a creature do anything as it enters whose card is played as the land on its back (Pinnacle Monk; CR 712.9); an instant or a sorcery of such a card can be cast (Silundi Vision).
  // An ability used from the hand is none of the permanent's: it stays unread here, and `cyclerOf` has it.
  const ours = (u: Unit): boolean => u.counted !== undefined && u.counted.from === undefined && (dc.card.layout === "split" || ((u.face ?? 0) === 0 && (u.kind === "spell" || faceInPlay(dc.card) === 0)));
  if (units === undefined || !units.some((u) => ours(u) || paidX(u))) return dc;
  const kept = countedMemo.get(dc);
  if (kept !== undefined && kept.tags === dc.tags && kept.card === dc.card) return kept.out;
  // The cost nobody pays is another spell's, not this one's: such a sibling is no additional or alternative cost of the card, and stays unread for what it does (Rishkar's Expertise: the draw runs, the free spell is left out).
  const free = !units.some((u) => u.read.unread.includes(ALTERNATIVE)) ? undefined : new Set(segment(dc.card.oracleText ?? "", [...(dc.card.keywords ?? [])], dc.card.typeLine ?? "").filter((g) => FREE_SPELL.test(g.text.trim())).map((g) => g.id));
  const readOne = (u: Unit): Unit => {
    if (!ours(u)) return free?.has(u.clause) !== true ? u : { ...u, read: { ...u.read, unread: u.read.unread.filter((r) => r !== ALTERNATIVE) } };
    const { counted, header: _was, ...kept } = u, { steps, header, cost, each, mode, both, beside: more, exiled, skips, gained, needs } = counted!, unread = u.read.unread.filter((r) => r === HEADER_READ);
    const { modes: _modes, ...one } = kept, rest = mode === undefined ? kept : one, beside = more !== undefined ? more : countsKind(u) ? u.steps.flatMap((s) => (s.op === "other" && s.verb !== undefined ? [s.verb] : [])) : [];
    return { ...rest, ...(beside.length === 0 ? {} : { beside }), ...(header === undefined ? {} : { header }), ...(cost === undefined ? {} : { cost }), ...(each === undefined ? {} : { each }), ...(mode === undefined ? {} : { mode }), ...(both === undefined ? {} : { both: true }), ...(exiled === undefined ? {} : { exiled }), ...(skips === undefined ? {} : { skips }), ...(gained === undefined ? {} : { gained }), ...(needs === undefined ? {} : { needs }), steps: withOwnPower(dc, both === undefined ? steps : steps.slice(both)), read: { complete: unread.length === 0, unread } } as Unit;
  };
  // THE RECORD KEEPS AN ABILITY OF NO PRINTED CLAUSE where the normalizer cut one clause in two ("When this artifact enters and at the beginning of your upkeep, ..."; Gathering Stone): one that says again what an ability of a clause read whole says is no other part of the card.
  const split = new Set(units.filter((u) => ours(u) && (u.counted!.header?.events.length ?? 0) > 1).map((u) => u.clause)), said = (a: Ability): string => JSON.stringify([a.trigger?.verbs, a.effect?.kind, a.emits]), at = new Set(units.map((u) => u.clause));
  const twice = split.size > 0 && dc.tags!.abilities.every((a) => a.clause === undefined || at.has(a.clause) || dc.tags!.abilities.some((b) => b.clause !== undefined && split.has(b.clause) && said(a) === said(b)));
  const k = xInCost(dc), next = units.map((was): Unit => { const u = twice && was.clause === 0 ? { ...was, read: { ...was.read, unread: was.read.unread.filter((r) => r !== "derive: unclaimed") } } : readOne(was); return k > 0 && u.read.complete && paidX(u) ? { ...u, x: k } as Unit : u; });
  const out = { ...dc, tags: { ...dc.tags!, units: next } };
  countedMemo.set(dc, { tags: dc.tags, card: dc.card, out });
  return out;
}
/** The card as a run reads it: first its clauses read for one seat, by derive (`Unit.counted`) or by our half of their words (`our-half.ts`), then its trusted headers. The cards of a deck are read together: `readDeck` (`deck-type.ts`). */
export const readCard = (dc: DeckCard): DeckCard => trustedCard(countedCard(oursOf(dc)));

/** The reasons `trustedCard` may take away. */
const ASKED_FOR: ReadonlySet<string> = new Set([HEADER_READ, "link: if-did"]);
const UNKNOWN = "derive: unknownTriggers";
const memo = new WeakMap<DeckCard, { tags: DeckCard["tags"]; card: DeckCard["card"]; out: DeckCard }>();
/** The card with its trusted headers read, made once per card: the plans are kept by the card they are made of (`planKept`). A card with none is itself. */
export function trustedCard(dc: DeckCard): DeckCard {
  const units = dc.tags?.units as readonly Unit[] | undefined;
  if (units === undefined || !units.some((u) => u.kind === "triggered" && (u.header !== undefined || u.read.unread.length === 0 || u.read.unread.some((r) => ASKED_FOR.has(r))))) return dc;
  const kept = memo.get(dc);
  if (kept !== undefined && kept.tags === dc.tags && kept.card === dc.card) return kept.out;
  let out = dc;
  const face = faceInPlay(dc.card);
  // CEILING: refused, not run, as for an activation (`planOf`): the upkeep payment and the counters are not played, so the permanent would stay and trigger for ever. Measured 2026-12-24 at DERIVE 640: 5 cards of the corpus (Soultether Golem, Cold Snap, Mystic Remora, Tangle Wire, Dystopia); of them Mystic Remora is in the 277 decks, and it waits for opponents anyway. The headers of DERIVE 641 add one, Four Knocks (1 deck).
  if (!(dc.card.keywords ?? []).some((k) => UPKEEP_KEYWORDS.has(k.toLowerCase()))) {
    // The printed clauses are asked only of a card with an "if you do".
    const texts = units.some((u) => u.read.unread.includes("link: if-did")) ? new Map(segment(dc.card.oracleText ?? "", [...(dc.card.keywords ?? [])], dc.card.typeLine ?? "").map((g) => [g.id, g.text] as const)) : undefined;
    let changed = false;
    const abilities = [...dc.tags!.abilities], unknown = [...(dc.tags!.unknownTriggers ?? [])];
    const next = units.map((u): Unit => {
      if ((u.face ?? 0) !== face || u.kind !== "triggered") return u;
      // A modal header's abilities are its modes', each on the clause of its mode.
      const ofModes = u.modes === undefined || u.header === undefined ? undefined : new Set(u.modes.modes.flat().flatMap((s) => s.abilities ?? []));
      const mine = abilities.flatMap((a, i) => ((ofModes === undefined ? a.clause === u.clause : ofModes.has(i)) && a.kind === "triggered" ? [i] : [])), own = mine.filter((i) => abilities[i]!.trigger !== undefined);
      const paid = paidUnit(u, texts?.get(u.clause) ?? ""), asking = askingUnit(paid ?? u), read = asking?.unit ?? paid ?? u;
      // A plain header ("whenever you cast a spell") asks for a rewritten subject too.
      if (read === u && !u.read.complete && !u.read.unread.includes(HEADER_READ)) return u;
      const events = read.trigger?.events ?? [], says = asking?.subject;
      // The subject of a header derive read is written on the abilities of the clause, which is where the filter is read (`clauses.ts`).
      if (says !== undefined ? mine.length === 0 || misjudged(events, says) : (read !== u || !u.read.complete) && own.some((i) => misjudged(events, abilities[i]!.trigger!.subject))) return u;
      let asks = false;
      for (const i of says !== undefined ? mine : own) {
        const a = abilities[i]!, was = a.trigger?.subject, subject = askable(events, says ?? was!);
        if (subject !== was) { abilities[i] = { ...a, trigger: says !== undefined ? { verbs: events, subject } as typeof a.trigger & object : { ...a.trigger!, subject } }; asks = true; }
      }
      const unread = read.read.unread.filter((r) => r !== HEADER_READ), tokens = !events.includes("cast") && mine.length > 0 && (says !== undefined ? says.token === true : own.length > 0 && own.every((i) => abilities[i]!.trigger!.subject.token === true));
      if (tokens && unread.length === 0) unread.push(TOKENS_ONLY);
      if (read === u && unread.length === u.read.unread.length && !asks && !tokens) return u;
      changed = true;
      // Derive lists a refused header once, a modal one again for each of its modes: those go together where no other clause of the card could have given them.
      const again = u.modes !== undefined && !units.some((x) => x !== u && x.kind === "triggered" && x.trigger === undefined);
      if (u.trigger === undefined) for (let at = unknown.findIndex((x) => refusedAs(events).includes(x)); at >= 0; at = again ? unknown.findIndex((x) => refusedAs(events).includes(x)) : -1) unknown.splice(at, 1);
      return { ...read, read: { ...read.read, complete: unread.length === 0, unread } };
    });
    // THE CARD'S OWN ROW says that some trigger of it is refused: with every one of them read, it says nothing.
    const all = unknown.length > 0 || (dc.tags!.unknownTriggers?.length ?? 0) === 0 ? next : next.map((u) => { if (u.clause !== 0 || !u.read.unread.includes(UNKNOWN)) return u; const unread = u.read.unread.filter((r) => r !== UNKNOWN); return { ...u, read: { ...u.read, complete: unread.length === 0, unread } }; });
    if (changed) { const { unknownTriggers: _was, ...tags } = dc.tags!; out = { ...dc, tags: { ...tags, ...(unknown.length > 0 ? { unknownTriggers: unknown } : {}), abilities, units: all } }; }
  }
  memo.set(dc, { tags: dc.tags, card: dc.card, out });
  return out;
}

const NUM = "(?:\\d+|X)", COUNTED = /\benters with .*-\d+\/-\d+ counters?\b/i;
const SMALLER = new RegExp(`\\bgets (?:-${NUM}/|[+-]${NUM}/-${NUM}\\b)`), BASED = /\bbase power and toughness (\d+)\/(\d+)/;
/** DOES A CREATURE'S OWN TEXT MAKE IT SMALLER THAN IT PRINTS as it stands on the battlefield: "enters with two -1/-1 counters on it", "this creature gets -1/-1 for each card in your hand", "during your turn, this creature has base power and toughness 5/2" (toughness 5 printed)? A gate ("as long as ...") is taken as met. What others get, what lasts until a turn ends and what an activation does are not its own size. */
function shrinksItself(card: DeckCard["card"]): boolean {
  const name = card.name.split("//")[0]!.trim(), selves = ["this creature", name, name.split(",")[0]!, "it", "he", "she"].map((x) => x.toLowerCase());
  const own = (before: string): boolean => { const b = before.trimEnd().toLowerCase(); return selves.some((x) => b === x || b.endsWith(` ${x}`)); };
  for (const s of (card.oracleText ?? "").replace(/\([^()]*\)|"[^"]*"/g, " ").split(/\n|\. /)) {
    if (COUNTED.test(s)) return true;
    if (/\buntil\b/i.test(s)) continue;
    const gets = SMALLER.exec(s), base = BASED.exec(s);
    if (gets !== null && own(s.slice(0, gets.index))) return true;
    if (base !== null && (Number(base[1]) < Number(card.power) || Number(base[2]) < Number(card.toughness)) && own(s.slice(0, s.search(/ (?:has base|is an?) /)))) return true;
  }
  return false;
}
/** The ones derive's `creatureOnlyIf` does not mark: "isn't a creature unless ..." and a land's "(It's not a creature.)" (Arvinox; Arixmethes). A Reconfigure or an Impending card is a creature as it enters: the engine attaches nothing and casts it for its own cost. */
const NOT_ALWAYS_CREATURE = /\bisn(?:'|’)t a creature unless\b|\bit(?:'|’)s a land\. \(It(?:'|’)s not a creature\b/i;
const CREATURE_TYPES: ReadonlySet<string> = new Set(CREATURE_SUBTYPES);
/** The colours of a printed cost (CR 202.2), lowercase. */
const coloursOf = (cost: string): string[] => COLOURS.filter((c) => new RegExp(`\\{[^{}]*${c}[^{}]*\\}`).test(cost)).map((c) => c.toLowerCase());
const costParts = (card: DeckCard["card"]): string[] => (card.manaCost ?? card.faces?.[0]?.manaCost ?? "").split("//").map((x) => x.trim());
/** THE CARD AS IT IS ANYWHERE BUT THE BATTLEFIELD: of a double-faced or an adventurer card the front alone (CR 712.6a, 716.4), of a split card the two halves combined (CR 709.4). `factsOfCard` reads both faces' types as one line, and the stored colours of such a card are both faces' together: here they are its front cost's, and none for a front that is a land (CR 202.2: the colours are those of the mana cost; Westvale Abbey). Every creature type for a card that says so (CR 702.73a), and the types its text adds to its own line.
 *  CEILING: what ANOTHER permanent does to its types or colours is not read. One that adds a type costs a draw (Maskwood Nexus, Arcane Adaptation); one that takes some away, or replaces them, can give a wrong one, and so can one that adds a colour where the trigger asks for a colourless object. Measured 2026-12-24 by a text search of the corpus: 8 cards replace them on what we cast or control (Conspiracy, Darkest Hour, Shifting Sky, Thran Lens, Celestial Dawn, Mycosynth Lattice, Ghostflame Sliver, Dralnu's Crusade) and 2 more add a colour (Painter's Servant, Leyline of the Guildpact). Of the 10 Conspiracy alone is in the 277 decks, in one, which runs no trigger that asks for a type or a colour, colourless included. */
export function cardFacts(dc: DeckCard): ObjectFacts {
  const { card } = dc, faces = (card.typeLine ?? "").split("//"), front = faces.length > 1 && card.layout !== "split";
  const f = factsOfCard(front ? { ...dc, card: { ...card, typeLine: faces[0]!.trim() } as DeckCard["card"] } : dc);
  const own = dc.tags?.characteristics, every = isEveryCreatureType(own ?? card);
  // Each type once: derive's row has those of the type line too, and a reader may count them (`creatureTypesOf`).
  const subtypes = [...new Set(every ? [...f.subtypes, ...CREATURE_SUBTYPES] : faces.length > 1 ? f.subtypes : [...f.subtypes, ...(own?.subtypes ?? [])])];
  return { ...f, subtypes, ...(front && (card.colors ?? []).length > 0 && (costParts(card)[0] !== "" || /\bLand\b/.test(faces[0]!)) ? { colors: coloursOf(costParts(card)[0]!) } : {}) };
}
/** THE CARD AS THE SPELL IT IS CAST AS, or as the permanent that spell becomes: every object it may be, and a filter must hold for each of them.
 *  A split card is one of its halves (CR 709.3b), and the engine does not say which. A mana cost with {X} counts the X chosen (CR 202.3e), which is not read here: any number from none up, so "mana value 3 or less" is never met by it and "4 or greater" by its printed part alone. */
export function spellFacts(dc: DeckCard, onStack = true): ObjectFacts[] {
  const { card } = dc, f = cardFacts(dc), costs = costParts(card);
  const halves = card.layout !== "split" ? [f] : (card.typeLine ?? "").split("//").map((line, i): ObjectFacts => {
    const c = costs[i] ?? "", mv = parseCost(c)?.total;
    return { ...factsOfCard({ ...dc, card: { ...card, layout: "normal", typeLine: line.trim() } as DeckCard["card"] }), colors: coloursOf(c), manaValue: mv ?? (parseCost(c, true)?.total ?? 0) - (c.match(/\{X\}/g) ?? []).length };
  });
  // A fused spell is both halves (CR 709.4d).
  const all = (card.keywords ?? []).some((k) => k.toLowerCase() === "fuse") ? [...halves, f] : halves;
  // A cost nobody can read ("" of a nonland) may hold an X as well.
  const x = onStack && (costs.join("").includes("X") || (costs.join("") === "" && f.manaValue > 0));
  return x ? [...all, ...all.map((h) => ({ ...h, manaValue: Infinity }))] : all;
}
/** The objects a card may be on the battlefield; what is asked must hold for each. */
const standsAs = (dc: DeckCard): ObjectFacts[] => (dc.card.layout === "split" ? spellFacts(dc, false) : [permanentFacts(dc) ?? cardFacts(dc)]);
/** The three readings a clause's filter is asked of, each made once per card: the spell, the card, the permanent. */
const asSpell = perCard((dc) => spellFacts(dc)), asCard = perCard((dc) => [cardFacts(dc)]), asPermanent = perCard(standsAs);
/** WHAT A CLAUSE'S COUNT AND CONDITION ASK OF EACH CARD, worked out once per run like `hearing`.
 *  `unsure`: the spells that may or may not be of the kind a clause counts ("your first instant spell": a split card of an instant and a sorcery half). With one of them cast the count of that turn is not known, and the clause triggers no more in it.
 *  `cond`: for "you control ...", the permanents that count (none of `leavers`: they may be gone by their own text, `own-text.ts`) and the power or the toughness each prints (`Infinity` where neither is asked); for "you control no ..." every permanent that may count, a leaver too; for "you've cast ... this turn", the spells that surely are of the kind; the lands, for their names; the cards of a graveyard of the types asked for; the permanents of what happened this turn; the creatures, for a name.
 *  `types`: the card types each card has in a graveyard, where those are counted; the creature cards, for a name. */
export interface Asked<S> { unsure?: ReadonlySet<S>; cond?: ReadonlyMap<S, number>; types?: ReadonlyMap<S, readonly string[]> }
export function askedOf<S>(d: ClauseDef, cards: readonly (readonly [S, DeckCard])[], leavers: ReadonlySet<S>): Asked<S> {
  const out = condOf(d.asks?.if ?? d.activation?.on, cards, leavers);
  if (d.asks?.nth !== undefined && d.filter !== undefined && d.listen[0] === "cast") {
    const f = d.filter;
    out.unsure = new Set(cards.filter(([, dc]) => { const is = asSpell(dc).map((x) => objectSatisfies(f, x)); return is.includes(true) && is.includes(false); }).map(([s]) => s));
  }
  return out;
}
/** ... the same of a condition alone: a clause's own, or one of its steps (`ClauseStep.on`). */
export function condOf<S>(on: HeaderIf | undefined, cards: readonly (readonly [S, DeckCard])[], leavers: ReadonlySet<S>): Asked<S> {
  const out: Asked<S> = {};
  const each = (is: (dc: DeckCard) => boolean): ReadonlyMap<S, number> => new Map(cards.filter(([, dc]) => is(dc)).map(([s]) => [s, Infinity]));
  const noun = (f: ObjectFacts, nouns: readonly string[]): boolean => nouns.some((n) => n === "permanent" || f.types.includes(n) || f.subtypes.includes(n));
  if (on?.kind === "cast") out.cond = new Map(cards.filter(([, dc]) => asSpell(dc).every((f) => objectSatisfies(on.subject, f))).map(([s]) => [s, Infinity]));
  if (on?.kind === "control") {
    const size = (f: ObjectFacts): number | undefined => (on.minPower !== undefined ? f.power : on.minToughness !== undefined ? f.toughness : Infinity), is = (f: ObjectFacts): boolean => noun(f, on.nouns) && size(f) !== undefined;
    const word = (dc: DeckCard): boolean => on.keyword === undefined || (dc.card.keywords ?? []).some((k) => k.toLowerCase() === on.keyword);
    // "You control no Snakes": one that may be a Snake, or that may be gone by its own text, is one.
    if (on.none === true) out.cond = each((dc) => word(dc) && [...asPermanent(dc), ...asCard(dc)].some(is));
    else out.cond = new Map(cards.filter(([s, dc]) => !leavers.has(s) && word(dc)).flatMap(([s, dc]) => { const fs = asPermanent(dc); return fs.every(is) ? [[s, Math.min(...fs.map((f) => size(f)!))] as const] : []; }));
  }
  if (on?.kind === "same-name" || on?.kind === "names") out.cond = each((dc) => asPermanent(dc).every((f) => f.types.includes("land")));
  if (on?.kind === "happened" && on.nouns !== undefined) { const nouns = on.nouns; out.cond = each((dc) => asPermanent(dc).every((f) => noun(f, nouns))); }
  if (on?.kind === "unique") out.cond = each((dc) => asPermanent(dc).some((f) => f.types.includes("creature")));
  if (on?.kind === "yard" && on.types !== undefined) { const types = on.types; out.cond = each((dc) => asCard(dc).every((f) => types.some((t) => f.types.includes(t)))); }
  if ((on?.kind === "yard" && on.kinds === true) || on?.kind === "unique") out.types = new Map(cards.flatMap(([s, dc]) => { const types = asCard(dc)[0]!.types.filter((t) => CARD_TYPES.has(t)); return on.kind === "unique" && !types.includes("creature") ? [] : [[s, types] as const]; }));
  return out;
}
/** Does a filter that names no type leave it a creature: it names no subtype, or one a creature has? */
const saysCreature = (f: SubjectFilter | undefined): boolean => f?.subtype === undefined || [f.subtype].flat().some((t) => CREATURE_TYPES.has(t));
/** WHICH CARDS EACH CLAUSE HEARS, by event kind: the filter asked once of every card of the run (`cards`, the commanders too), of the spell for a cast, of the card for a discard, of the permanent for any other event. A clause that says "dies" and names no type asks for a creature; one that names a subtype no creature has ("a Clue you control is put into a graveyard", which the record gives the same verb) asks for that alone (#2122). The dispatcher throws where it needs an answer and has none (`asksCard`). The clause's own card is judged as another would be; `self` and `other` are the dispatcher's. */
export function hearing<S>(defs: Iterable<ClauseDef>, cards: readonly (readonly [S, DeckCard])[]): Map<ClauseDef, Heard<S>> {
  const out = new Map<ClauseDef, Heard<S>>();
  const kept: (ObjectFacts[][] | undefined)[] = [];
  const factsAt = (kind: number): ObjectFacts[][] => (kept[kind === EV_CAST ? 0 : kind === EV_DISCARD ? 1 : 2] ??= cards.map(([, dc]) => (kind === EV_CAST ? asSpell(dc) : kind === EV_DISCARD ? asCard(dc) : asPermanent(dc))));
  for (const d of defs) {
    const sets: (ReadonlySet<S> | undefined)[] = [];
    for (const verb of d.listen) {
      const kind = EVENT_OF_VERB[verb], implied = kind === EV_DIES && !namesType(d.filter) && saysCreature(d.filter);
      if (kind === undefined || !asksCard(d, kind)) continue;
      sets[kind] = new Set(cards.filter((_, i) => factsAt(kind)[i]!.every((f) => (d.filter === undefined || objectSatisfies(d.filter, f)) && (!implied || f.types.includes("creature")))).map(([s]) => s));
    }
    if (sets.length > 0) out.set(d, sets);
  }
  return out;
}
/** THE CARD AS A PERMANENT, where that is not the card as it is elsewhere (`cardFacts`); undefined when it is. A card with a land on its back is played as that land (`countsAsLand`; CR 712.9), that face up, so it is no creature. A creature that is one only while something holds (a devotion) is asked as none. One that its own text makes smaller than it prints (`shrinksItself`) has no power or toughness to test; its mana value stays the printed one (CR 202.3).
 *  CEILING: power and toughness are the printed ones, so "with power 4 or greater" misses a 3 that a counter, an anthem or a pump raises (a missing card). ANOTHER permanent of ours that makes creatures smaller ("Creatures you control get -1/-1", Heartless Summoning) is no matter of the card's: the engine keeps every such trigger silent while one is out (`lowersOurs`, `bigOnly` in `legacy.ts`). Measured 2026-12-24 over the corpus: 43 trusted clauses test a number, 17 of them on cards of the 277 decks; 51 creatures shrink themselves and are refused (34 enter with -1/-1 counters, 3 of those in the decks; 17 by a static, none in them); 46 permanents make others smaller, 12 of them in the decks (Heartless Summoning and Bello, Bard of the Brambles in three each). */
export function permanentFacts(dc: DeckCard): ObjectFacts | undefined {
  const own = ownPermanentFacts(dc), type = (dc as TypedCard).chosen, f = type === undefined ? undefined : own ?? cardFacts(dc);
  return f === undefined || !f.types.includes("creature") || f.subtypes.includes(type!) ? own : { ...f, subtypes: [...f.subtypes, type!] };
}
/** A card that is, while it is out, of the creature type its deck chooses beside its own types (`deck-type.ts`; CR 614.12a: chosen before it enters, so as it enters too). */
export type TypedCard = DeckCard & { chosen?: string };
function ownPermanentFacts(dc: DeckCard): ObjectFacts | undefined {
  const text = dc.card.oracleText ?? "", line = dc.card.typeLine ?? "";
  const face = faceInPlay(dc.card);
  if (face > 0) {
    const back = line.split("//")[face]!;
    return { ...factsOfCard({ ...dc, card: { ...dc.card, typeLine: back.trim(), power: undefined, toughness: undefined } as DeckCard["card"] }), manaValue: dc.card.manaValue ?? 0, colors: [] };
  }
  const f = cardFacts(dc);
  const never = dc.tags?.characteristics?.creatureOnlyIf === true || NOT_ALWAYS_CREATURE.test(text), shrunk = shrinksItself(dc.card);
  if (!f.types.includes("creature") || (!never && !shrunk)) return undefined;
  const { power: _p, toughness: _t, ...rest } = f;
  // What is no creature has no creature type either (CR 205.1a).
  return never ? { ...rest, types: f.types.filter((t) => t !== "creature"), subtypes: f.subtypes.filter((t) => !CREATURE_TYPES.has(t)) } : rest;
}

/** WHAT A CREATURE THAT IS ONE ONLY WHILE SOMETHING HOLDS ASKS OF OUR BOARD: a devotion of `least` to the colours of `mask` (WUBRG bits, CR 700.5), that many cards in our graveyard, or that many spells of ours cast since it entered, each taking one of its counters off (Arixmethes; that we may leave it on is never taken). Any other such word is one the engine never meets (Arvinox: three permanents we do not own), and the card is then no creature, as `permanentFacts` has it. */
export type CreatureWhile = { mask: number; least: number } | { graveyard: number } | { casts: number };
/** Written here: `lines.ts` has the same words, and a logarithm the sim may not import. */
const NUMERALS: Readonly<Record<string, number>> = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10 };
export function creatureWhile({ card }: DeckCard): CreatureWhile | undefined {
  for (const line of (card.oracleText ?? "").split("\n")) {
    if (!line.startsWith("As long as ")) continue;
    const kind = / has an? (\w+) counter on it, it(?:'|’)s a land\. /.exec(line)?.[1];
    if (kind !== undefined) {
      const text = card.oracleText ?? "", n = NUMERALS[new RegExp(` with (\\w+) ${kind} counters on it`).exec(text)?.[1] ?? ""];
      return n !== undefined && text.includes(`Whenever you cast a spell, you may remove a ${kind} counter from `) ? { casts: n } : undefined;
    }
    if (!/ isn(?:'|’)t a creature\b/.test(line)) continue;
    const asks = line.slice("As long as ".length, line.indexOf(",")), few = "there are fewer than ", cards = " cards in your graveyard", [what, word] = asks.split(" is less than ");
    if (asks.startsWith(few) && asks.endsWith(cards)) { const n = NUMERALS[asks.slice(few.length, -cards.length)]; return n === undefined ? undefined : { graveyard: n }; }
    const of = parseReferent(what!, card.name), least = NUMERALS[word ?? ""];
    return "rule" in of && of.rule.k === "devotion" && least !== undefined ? { mask: of.rule.mask, least } : undefined;
  }
  return undefined;
}
/** THE CARD AS IT STANDS ON OUR BOARD, for a clause that gives something to "each creature" or "each other Plant" of ours (#2127): its types as the counts ask them (`permanentFacts`: a changeling is every creature type, a card played as the land on its back is no creature), and where it is a creature only while something holds, what that is and the types it then has. The rest is `printed`, but for `isSelf`, which its owner sets for each question. `symbols`: the colours (WUBRG bits) of each mana symbol of its cost, so that one of two colours counts once for a devotion to both (CR 700.5); none for a land face. */
export function standing(dc: DeckCard, printed: ObjectFacts): { facts: ObjectFacts; whilst: CreatureWhile | undefined; met: ObjectFacts; symbols: readonly number[] } {
  const as = ({ types, subtypes }: ObjectFacts): ObjectFacts => ({ ...printed, isSelf: false, types, subtypes }), full = cardFacts(dc);
  return { facts: as(permanentFacts(dc) ?? full), whilst: creatureWhile(dc), met: as(full), symbols: faceInPlay(dc.card) > 0 ? [] : ((dc.card.manaCost ?? "").split(" // ")[0]!.match(/\{[^{}]+\}/g) ?? []).map((s) => [..."WUBRG"].reduce((m, c, i) => (s.includes(c) ? m | (1 << i) : m), 0)) };
}

/** Keywords with which a creature may enter with +1/+1 counters, for a card that prints one without its reminder text. */
const ENTERS_BIGGER: ReadonlySet<string> = new Set(["amplify", "bloodthirst", "devour", "graft", "modular", "ravenous", "riot", "sunburst", "tribute", "unleash"]);
/** The sentences of a card that hold as it stands on the battlefield: no reminder text taken away (it says what the keyword does), what lasts "until" something left out. */
const lasting = (card: DeckCard["card"]): string[] => (card.oracleText ?? "").split(/\n|\. /).filter((s) => !/\buntil\b/i.test(s));
/** MAY A CREATURE BE BIGGER THAN IT PRINTS as it enters, by its own text: counters it enters with, "gets +1/+1 for each ...", a base power it sets? Asked for "with power 2 or less" (`misjudged`). Wide on purpose: a creature this names is not heard by such a trigger, which costs a card and never gives one. */
export const growsItself = (card: DeckCard["card"]): boolean => (card.keywords ?? []).some((k) => ENTERS_BIGGER.has(k.toLowerCase())) || lasting(card).some((s) => /^as\b.*\benters?\b|\benters? (?:the battlefield )?(?:tapped )?(?:and )?with\b|\bgets? \+|\bbase power\b/i.test(s));
/** MAY A PERMANENT MAKE ANOTHER CREATURE OF OURS BIGGER AS IT ENTERS: "creatures you control get +1/+1", "each other Elf you control gets +1/+1", "enters with an additional +1/+1 counter on it"? What an Aura or an Equipment does to its one creature is none: nothing is attached to a creature that has just entered. */
export const raisesOthers = (card: DeckCard["card"]): boolean => lasting(card).some((s) => /\bget \+|\b(?:each|other|another)\b.*\bgets \+|\benters? (?:the battlefield )?with (?:an|\w+) additional\b|\bcreatures?\b.*\bbase power\b|\byou control enters? (?:the battlefield )?with\b/i.test(s));
