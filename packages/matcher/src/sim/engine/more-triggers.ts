/** MORE TRIGGERS (#1993, T1; behind `LegacyOptions.moreTriggers`, off by default): a trigger header the residue could not call plain, but whose every word is in the unit's own trigger (`HEADER_READ`, derive's `trigger-header.ts`: the trigger grammar reads the same thing), is taken as read.
 *  With the option off a card is read as before: `engineUnits` calls the reason `cond: trigger`. With it on `simulateLegacy` reads `trustedCard`, a copy without that reason, so the plan, the deaths and the report all see one card. What the header asks is then the engine's own to answer: an actor other than us and a filter key it cannot test are refused by name in `clauses.ts`.
 *  FAIL CLOSED: a header of a face that is not in play is not trusted (`faceInPlay`; CR 712.6c: a permanent with its front face up has only that face's characteristics). A header that a card's PRINTED numbers could satisfy when the object on the battlefield does not is not trusted (`misjudged`), nor is a card that a keyword ends or charges for at our upkeep.
 *  Pure and browser-safe.
 *  THE FILTER (T3): what the header asks for is rewritten in words the object test reads (`askable`: "a historic spell", "an Aura, Equipment, or Vehicle spell", "a colorless spell"), a few more headers are read here (`headerPrinted`), and which cards each clause hears is worked out once per run (`hearing`): a cast asks the spell, a discard the card, any other event the permanent.
 *  THE PAYMENT (T2): a trigger that says "you may pay {1}. If you do, ..." or "you may discard a card. If you do, ..." is read by `paidUnit`; when it is paid is the turn's to answer (`payFor`, `legacy.ts`). */
import type { SubjectFilter } from "@edh-seer/tagger";
import { HEADER_READ } from "@edh-seer/tagger/census-shared";
import type { Unit } from "@edh-seer/tagger/schema";
import type { DeckCard } from "../../types.js";
import { countsAsLand } from "../../typeline.js";
import { CREATURE_SUBTYPES } from "@edh-seer/tagger/subtypes";
import { isEveryCreatureType } from "@edh-seer/tagger/characteristics";
import { parseCost } from "../../goldfish.js";
import { UPKEEP_KEYWORDS } from "./clause-plan.js";
import type { ClauseDef } from "./clauses.js";
import { factsOfCard, namesType, type Heard } from "./dispatch.js";
import { EVENT_OF_VERB, EV_CAST, EV_DIES, EV_DISCARD } from "./events.js";
import { objectSatisfies, type EngineFilter, type ObjectFacts } from "./object.js";
import { PAYABLE_SYMBOL, dropParens } from "./unit-gaps.js";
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
function askable(events: readonly string[], f: SubjectFilter): SubjectFilter {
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

const COLOUR_WORD: Readonly<Record<string, string>> = { W: "white", U: "blue", B: "black", R: "red", G: "green", C: "colorless" };
/** The kinds a subject lists, as printed; undefined when a field beside them would go unsaid. */
function nounsOf(f: Partial<SubjectFilter>): string[] | undefined {
  const types = [f.type ?? []].flat().filter((t) => t !== "spell");
  if (f.anyOf !== undefined) {
    const parts = f.anyOf.map((x) => (Object.keys(x).every((k) => PART_KEYS.has(k) && k !== "legendary") ? nounsOf(x) : undefined));
    return types.length > 0 || f.subtype !== undefined || f.allTypes !== undefined || parts.some((x) => x === undefined || x.length === 0) ? undefined : parts.flatMap((x) => x!);
  }
  if (f.subtype !== undefined) return types.length > 0 || f.allTypes !== undefined ? undefined : [f.subtype].flat();
  if (f.allTypes !== undefined) return types.some((t) => !f.allTypes!.includes(t)) ? undefined : [f.allTypes.join(" ")];
  return f.umbrella !== undefined ? [f.umbrella] : types;
}
/** A HEADER THAT DERIVE LEAVES UNREAD, READ BY PRINTING THE STORED SUBJECT: "Whenever you cast a colorless spell", "Whenever another nontoken artifact creature or Vehicle you control enters". The words the unit's subject makes must be the words of the card, letter for letter but for the capitals, so nothing the card says is dropped and nothing is added.
 *  Only a cast of ours and a permanent of ours that enters, named by at most one colour and one list of kinds; any other field of the subject, of the trigger or of the clause, and a second trigger in the text, leave it unread. */
function headerPrinted(u: Unit, stored: readonly { verbs: readonly string[]; subject: SubjectFilter }[], text: string): boolean {
  const t = u.trigger, event = t?.events[0], f = stored[0]?.subject;
  if (t === undefined || f === undefined || t.events.length !== 1 || t.actor !== "you" || (event !== "cast" && event !== "enters") || Object.entries(t).some(([k, v]) => k !== "events" && k !== "actor" && v !== undefined)) return false;
  if (stored.some((x) => Object.entries(x).some(([k, v]) => k !== "verbs" && k !== "subject" && v !== undefined) || x.verbs.join() !== event || JSON.stringify(x.subject) !== JSON.stringify(f))) return false;
  const { control, token, other, colors, type: _t, allTypes: _a, subtype: _s, umbrella: _u, anyOf: _o, ...more } = f;
  if (control !== "you" || token === true || (colors?.length ?? 0) > 1 || Object.values(more).some((v) => v !== undefined && v !== null)) return false;
  const nouns = nounsOf(f);
  if (nouns === undefined) return false;
  const list = nouns.length < 3 ? nouns.join(" or ") : `${nouns.slice(0, -1).join(", ")}, or ${nouns[nouns.length - 1]!}`;
  const said = [token === false ? "nontoken" : "", ...(colors ?? []).map((c) => COLOUR_WORD[c] ?? "?"), list, event === "cast" ? "spell" : "you control enters"].filter((w) => w !== "").join(" ").toLowerCase();
  const low = text.toLowerCase(), head = (other === true ? ["another"] : ["a", "an"]).map((d) => `whenever ${event === "cast" ? "you cast " : ""}${d} ${said}, `).find((h) => low.startsWith(h));
  return head !== undefined && !/\b(?:when|whenever|at the beginning)\b/.test(low.slice(head.length));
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
  const t = dropParens(text).trim(), at = t.indexOf(", you may "), rest = t.slice(at + 10), end = rest.indexOf(". If you do, ");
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

/** The reasons `trustedCard` may take away. */
const ASKED_FOR: ReadonlySet<string> = new Set([HEADER_READ, "cond: trigger", "link: if-did"]);
const memo = new WeakMap<DeckCard, { tags: DeckCard["tags"]; card: DeckCard["card"]; out: DeckCard }>();
/** The card with its trusted headers read, made once per card: the plans are kept by the card they are made of (`planKept`). A card with none is itself. */
export function trustedCard(dc: DeckCard): DeckCard {
  const units = dc.tags?.units as readonly Unit[] | undefined;
  if (units === undefined || !units.some((u) => u.kind === "triggered" && (u.read.unread.length === 0 || u.read.unread.some((r) => ASKED_FOR.has(r))))) return dc;
  const kept = memo.get(dc);
  if (kept !== undefined && kept.tags === dc.tags && kept.card === dc.card) return kept.out;
  let out = dc;
  const face = faceInPlay(dc.card);
  // CEILING: refused, not run, as for an activation (`planOf`): the upkeep payment and the counters are not played, so the permanent would stay and trigger for ever. Measured 2026-12-24 at DERIVE 640: 5 cards of the corpus (Soultether Golem, Cold Snap, Mystic Remora, Tangle Wire, Dystopia); of them Mystic Remora is in the 277 decks, and it waits for opponents anyway.
  if (!(dc.card.keywords ?? []).some((k) => UPKEEP_KEYWORDS.has(k.toLowerCase()))) {
    // The printed clauses are asked only of a card with an "if you do" or an unread header.
    const texts = units.some((u) => u.read.unread.includes("link: if-did") || u.read.unread.includes("cond: trigger")) ? new Map(segment(dc.card.oracleText ?? "", [...(dc.card.keywords ?? [])], dc.card.typeLine ?? "").map((g) => [g.id, g.text] as const)) : undefined;
    let changed = false;
    const abilities = [...dc.tags!.abilities];
    const next = units.map((u): Unit => {
      if ((u.face ?? 0) !== face || u.kind !== "triggered") return u;
      const own = abilities.flatMap((a, i) => (a.clause === u.clause && a.kind === "triggered" && a.trigger !== undefined ? [i] : [])), text = texts?.get(u.clause) ?? "";
      const read = paidUnit(u, text) ?? u;
      const trusted = read.read.unread.includes(HEADER_READ) || (read.read.unread.includes("cond: trigger") && headerPrinted(u, own.map((i) => abilities[i]!.trigger!), text));
      // A plain header ("whenever you cast a spell") asks for a rewritten subject too.
      if (!trusted && read === u && !u.read.complete) return u;
      if (trusted && own.some((i) => misjudged(u.trigger!.events, abilities[i]!.trigger!.subject))) return u;
      let asks = false;
      for (const i of own) { const a = abilities[i]!, subject = askable(u.trigger?.events ?? [], a.trigger!.subject); if (subject !== a.trigger!.subject) { abilities[i] = { ...a, trigger: { ...a.trigger!, subject } }; asks = true; } }
      if (!trusted && read === u && !asks) return u;
      changed = true;
      const unread = read.read.unread.filter((r) => r !== HEADER_READ && !(trusted && r === "cond: trigger"));
      return { ...read, read: { ...read.read, complete: unread.length === 0, unread } };
    });
    if (changed) out = { ...dc, tags: { ...dc.tags!, abilities, units: next } };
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
  const subtypes = every ? [...f.subtypes, ...CREATURE_SUBTYPES] : faces.length > 1 ? f.subtypes : [...f.subtypes, ...(own?.subtypes ?? [])];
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
/** WHICH CARDS EACH CLAUSE HEARS, by event kind: the filter asked once of every card of the run (`cards`, the commanders too), of the spell for a cast, of the card for a discard, of the permanent for any other event. A death a clause names no type for is a creature's (`dispatch.ts`). The clause's own card is judged as another would be; `self` and `other` are the dispatcher's. */
export function hearing<S>(defs: Iterable<ClauseDef>, cards: readonly (readonly [S, DeckCard])[]): Map<ClauseDef, Heard<S>> {
  const out = new Map<ClauseDef, Heard<S>>();
  const kept: (ObjectFacts[][] | undefined)[] = [];
  const factsAt = (kind: number): ObjectFacts[][] => (kept[kind === EV_CAST ? 0 : kind === EV_DISCARD ? 1 : 2] ??= cards.map(([, dc]) => (kind === EV_CAST ? spellFacts(dc) : kind === EV_DISCARD ? [cardFacts(dc)] : dc.card.layout === "split" ? spellFacts(dc, false) : [permanentFacts(dc) ?? cardFacts(dc)])));
  for (const d of defs) {
    const sets: (ReadonlySet<S> | undefined)[] = [];
    for (const verb of d.listen) {
      const kind = EVENT_OF_VERB[verb], implied = kind === EV_DIES && !namesType(d.filter);
      if (kind === undefined || (d.filter === undefined && (!implied || d.self))) continue;
      sets[kind] = new Set(cards.filter((_, i) => factsAt(kind)[i]!.every((f) => (d.filter === undefined || objectSatisfies(d.filter, f)) && (!implied || f.types.includes("creature")))).map(([s]) => s));
    }
    if (sets.length > 0) out.set(d, sets);
  }
  return out;
}
/** THE CARD AS A PERMANENT, where that is not the card as it is elsewhere (`cardFacts`); undefined when it is. A card with a land on its back is played as that land (`countsAsLand`; CR 712.9), that face up, so it is no creature. A creature that is one only while something holds (a devotion) is asked as none. One that its own text makes smaller than it prints (`shrinksItself`) has no power or toughness to test; its mana value stays the printed one (CR 202.3).
 *  CEILING: power and toughness are the printed ones, so "with power 4 or greater" misses a 3 that a counter, an anthem or a pump raises (a missing card), and hears a printed 4 that ANOTHER permanent's effect shrinks as it enters ("Creatures you control get -1/-1", Heartless Summoning), which is a wrong draw. Measured 2026-12-24 over the corpus: 43 trusted clauses test a number, 17 of them on cards of the 277 decks; 51 creatures shrink themselves and are refused (34 enter with -1/-1 counters, 3 of those in the decks; 17 by a static, none in them); a text search finds 31 cards at most whose effect could shrink another creature of ours, none in them. */
export function permanentFacts(dc: DeckCard): ObjectFacts | undefined {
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

/** Keywords with which a creature may enter with +1/+1 counters, for a card that prints one without its reminder text. */
const ENTERS_BIGGER: ReadonlySet<string> = new Set(["amplify", "bloodthirst", "devour", "graft", "modular", "ravenous", "riot", "sunburst", "tribute", "unleash"]);
/** The sentences of a card that hold as it stands on the battlefield: no reminder text taken away (it says what the keyword does), what lasts "until" something left out. */
const standing = (card: DeckCard["card"]): string[] => (card.oracleText ?? "").split(/\n|\. /).filter((s) => !/\buntil\b/i.test(s));
/** MAY A CREATURE BE BIGGER THAN IT PRINTS as it enters, by its own text: counters it enters with, "gets +1/+1 for each ...", a base power it sets? Asked for "with power 2 or less" (`misjudged`). Wide on purpose: a creature this names is not heard by such a trigger, which costs a card and never gives one. */
export const growsItself = (card: DeckCard["card"]): boolean => (card.keywords ?? []).some((k) => ENTERS_BIGGER.has(k.toLowerCase())) || standing(card).some((s) => /^as\b.*\benters?\b|\benters? (?:the battlefield )?(?:tapped )?(?:and )?with\b|\bgets? \+|\bbase power\b/i.test(s));
/** MAY A PERMANENT MAKE ANOTHER CREATURE OF OURS BIGGER AS IT ENTERS: "creatures you control get +1/+1", "each other Elf you control gets +1/+1", "enters with an additional +1/+1 counter on it"? What an Aura or an Equipment does to its one creature is none: nothing is attached to a creature that has just entered. */
export const raisesOthers = (card: DeckCard["card"]): boolean => standing(card).some((s) => /\bget \+|\b(?:each|other|another)\b.*\bgets \+|\benters? (?:the battlefield )?with (?:an|\w+) additional\b|\bcreatures?\b.*\bbase power\b|\byou control enters? (?:the battlefield )?with\b/i.test(s));
