/** A CONDITION INSIDE AN EFFECT, AND "YOU MAY ... IF YOU DO, ..." (#1993; `Unit.counted`, beside the reasons the unit keeps). Each form is the whole effect of a clause, first word to last, and each number, type and name in it is one of a closed list; any other clause stays as it was.
 *   - "DRAW A CARD. IF ..., DRAW TWO CARDS INSTEAD", "Otherwise, ...": the condition is asked as the step is reached and not before (CR 608.2c, 608.2h), so it is the step's own (`Step.on`), and the other branch is a second step with its opposite.
 *   - "IF" THAT CHANGES NOTHING FOR US: cast from the hand, never from the graveyard; no gift; nobody attacks. The branch that is true is read, and what the other one does is named (`beside`).
 *   - A PAYMENT AS IT RESOLVES (CR 118.12: "if you do" asks whether it was made): {X} up to the life gained, that much life, mana and life together for one of the cards milled, cards discarded, an artifact or a card.
 *   - THE TOP CARD, IF IT IS A ...: what each kind of card does is a step of its own (`shown`).
 *  "When you do" (a second ability, CR 603.12), a card that comes back from the graveyard, a token that is a copy, and a condition of another player's are in none of the forms. */
import type { CountedReading, HeaderIf, Step, SubjectFilter } from "../schema.js";
import { conditionOf, type Conditioned } from "./condition.js";
import { graveyardTakeOf } from "./graveyard-take.js";
import { cardClass, N, NUMBER, re } from "./library-take.js";

const num = (s: string): number => NUMBER[s.toLowerCase()]!;
const COUNT = "(one|two|three|four|five|six|seven|eight|nine|ten|twenty)", many = (s: string): number => (s.toLowerCase() === "twenty" ? 20 : num(s));
const NOUNS: Readonly<Record<string, string>> = { artifact: "artifact", artifacts: "artifact", enchantment: "enchantment", lands: "land" };
const CONTROL = re(`you control (?:an (artifact|enchantment)|${COUNT} or more (artifacts|lands))`), YARD = re(`a graveyard has ${COUNT} or more cards in it`), COUNTERS = re(`this enchantment has ${COUNT} or more ([a-z]+) counters on it`);
/** The conditions only a step has, and the ones that `parseGate` holds for a trigger. 
 *  CEILING: "a graveyard" is ours alone: what lies in another is not known, so that says it too seldom and never too often, and a deck that mills its opponents draws one card where it would draw three. Measured 2027-01-02 over the 277 decks: Visions of Beyond in 2 of them, both mill decks. */
function asked(text: string): HeaderIf | undefined {
  let m = CONTROL.exec(text);
  if (m !== null) return { kind: "control", need: m[2] === undefined ? 1 : many(m[2]), nouns: [NOUNS[(m[1] ?? m[3]!).toLowerCase()]!], text };
  if ((m = YARD.exec(text)) !== null) return { kind: "yard", need: many(m[1]!), text };
  if ((m = COUNTERS.exec(text)) !== null) return { kind: "counters", need: many(m[1]!), counter: m[2]!.toLowerCase(), text };
  return conditionOf(text);
}
const DID: HeaderIf = { kind: "did", text: "you do" };
const fixed = (n: number): { fixed: number } => ({ fixed: n });
const draw = (n: number, on?: Step["on"]): Step => ({ op: "draw", amount: fixed(n), ...(on === undefined ? {} : { on }) });
const DISCARDED: Step = { op: "draw", amount: { count: "discarded" } };
const LOOK = (look: NonNullable<Step["look"]>): Step => ({ op: "put", from: "library", to: "hand", look });
const shown = (said: string): HeaderIf | undefined => { const of = cardClass(said); return of === undefined || of.length === 0 ? undefined : { kind: "shown", of, text: `it's ${/^[aeiou]/i.test(said) ? "an" : "a"} ${said}` }; };
/** A card put into the hand or drawn, in words the residue check reads. */
const A_CARD = { plain: "draw a card", as: [draw(1)] };

type Made = Pick<CountedReading, "steps" | "beside" | "cost" | "header" | "gained" | "needs"> & { plain: string; as?: Step[]; own?: true; like?: Conditioned["like"] };
type Kind = "spell" | "activated" | "triggered";
interface Form { re: RegExp; kind: Kind; /** The header it is read under, where that is part of the form. */ at?: string; read: (m: RegExpExecArray, own: readonly Step[], chosen: boolean) => Made | undefined }
/** The steps of the unit with these actions, in this order and no other of them; the rest of the unit is words this file reads itself. */
const ownOf = (own: readonly Step[], ...ops: Step["op"][]): Step[] | undefined => { const l = own.filter((s) => ops.includes(s.op)); return l.length === ops.length && l.every((s, i) => s.op === ops[i]) ? l.map(({ unread: _u, when: _w, may: _m, ...s }) => s) : undefined; };
const was = (own: readonly Step[], op: Step["op"], k = 0): Step => own.filter((s) => s.op === op)[k]!;

const FORMS: readonly Form[] = [
  // "IF" THAT CHANGES NOTHING FOR US.
  // Transpose has rebound: cast from the hand it is exiled as it resolves, and we may cast it again at our next upkeep for nothing (CR 702.88a). The engine plays that cast by the words beside it here (`CAST_AGAIN`, clauses.ts).
  { kind: "spell", re: re(`draw ${N} cards?, then discard ${N} cards?\\. you lose (\\d) life\\. if this spell was cast from your hand, create a \\d/\\d [a-z]+ [A-Z][a-z]+ creature token with "whenever you cast a noncreature spell, this token deals \\d damage to each opponent`), read: (m) => { const steps: Step[] = [draw(num(m[1]!)), { op: "discard", amount: fixed(num(m[2]!)) }, { op: "lose-life", amount: fixed(Number(m[3])) }]; return { steps, as: steps, plain: m[0].split(". ").slice(0, 2).join(". "), beside: ["a token that only hits opponents", "the second cast out of exile"] }; } },
  { kind: "spell", re: re(`regenerate target creature\\. draw ${N} cards?`), read: (m) => ({ steps: [draw(num(m[1]!))], as: [draw(num(m[1]!))], plain: m[0].split(". ")[1]!, needs: "creature", beside: ["regeneration, and nothing is destroyed"] }) },
  { kind: "spell", re: re(`draw ${N} cards\\. then discard ${N} cards? unless you attacked this turn`), read: (m) => { const steps: Step[] = [draw(num(m[1]!)), { op: "discard", amount: fixed(num(m[2]!)) }]; return { steps, as: steps, plain: m[0].slice(0, -" unless you attacked this turn".length).replace(". Then", ", then") }; } },
  { kind: "spell", re: re(`target player draws ${N} cards\\. if the gift was promised, target creature you control gets \\+\\d/\\+\\d until end of turn`), read: (m) => ({ steps: [draw(num(m[1]!))], as: [draw(num(m[1]!))], plain: `draw ${m[1]} cards`, beside: ["a gift, which is never promised"] }) },
  // The unit's own first token, with what a cast from the graveyard, or an X of ten, would make beside or instead.
  { kind: "spell", re: re(`create ${N} \\d/\\d [a-z]+ [A-Z][a-z]+ creature tokens\\. if this spell was cast from a graveyard, create ${N} of those tokens instead`), read: (m, own) => firstMade(m, own, "more of them for a cast from the graveyard") },
  { kind: "spell", re: re("create X \\d/\\d [a-z]+ [A-Z][a-z]+ creature tokens with [a-z]+\\. if X is (?:10|ten) or more, also create X \\d/\\d [a-z]+ [A-Z][a-z]+ creature tokens with [a-z]+ and [a-z]+"), read: (m, own) => firstMade(m, own, "more for an X of ten") },
  // TWO BRANCHES OF ONE CONDITION.
  ...(["spell", "activated"] as const).map((kind): Form => ({ kind, re: re(`draw ${N} cards?\\. if ([^.,]+), draw ${N} cards? instead`), read: (m) => { const on = asked(m[2]!); return on === undefined ? undefined : { steps: [draw(num(m[1]!), { if: on, not: true }), draw(num(m[3]!), { if: on })], as: [draw(num(m[3]!))], plain: `draw ${m[3]} cards` }; } })),
  // An opponent is the player who mills: a card of our library is worth no less there.
  { kind: "activated", re: re(`target player mills ${N} cards\\. then if ([^.,]+), you draw ${N} cards\\. otherwise, you draw ${N} cards?`), read: (m) => { const on = asked(m[2]!); return on === undefined ? undefined : { steps: [draw(num(m[3]!), { if: on }), draw(num(m[4]!), { if: on, not: true })], as: [draw(num(m[3]!))], plain: `draw ${m[3]} cards`, beside: ["cards an opponent mills"] }; } },
  { kind: "activated", re: re("draw a card if ([^.,]+)\\. draw a card if ([^.,]+)"), read: (m) => { const a = asked(m[1]!), b = asked(m[2]!); return a === undefined || b === undefined ? undefined : { steps: [draw(1, { if: a }), draw(1, { if: b })], as: [draw(2)], plain: "draw two cards" }; } },
  // CEILING: the counter is left out, and an Elemental is there to aim at: the permanent that says this is one. Measured 2027-01-02 over the corpus: 1 card (Omnath, Locus of the Roil).
  { kind: "triggered", re: re(`put a \\+1/\\+1 counter on target elemental you control\\. if ([^.,]+), draw ${N} cards?`), read: (m) => { const on = asked(m[1]!); return on === undefined ? undefined : { steps: [draw(num(m[2]!), { if: on })], as: [draw(num(m[2]!))], plain: `draw ${num(m[2]!) === 1 ? "a card" : `${m[2]} cards`}`, beside: ["a +1/+1 counter on one creature, and nobody attacks"] }; } },
  { kind: "triggered", re: re(`put a ([a-z]+) counter on this enchantment\\. create a (\\d/\\d [a-z]+ [A-Z][a-z]+ artifact creature token)\\. if ([^.,]+), create ${N} of those tokens instead`), read: (m, own) => {
    const on = asked(m[3]!), put = own.find((s) => s.op === "add-counter"), make = own.find((s) => s.op === "create");
    if (on?.kind !== "counters" || on.counter !== m[1]!.toLowerCase() || put === undefined || make === undefined) return undefined;
    const { unread: _u, when: _w, ...one } = make;
    return { steps: [put, { ...one, amount: fixed(1), on: { if: on, not: true } }, { ...one, amount: fixed(num(m[4]!)), on: { if: on } }], own: true, like: [[put, put], [make, one]], plain: m[0].split(". ").slice(0, 2).join(". ") };
  } },
  { kind: "spell", re: re(`(return target [a-z]+ card from your graveyard to your hand)\\. if it's an? (.+? card), draw ${N} cards?`), read: (m) => { const back = graveyardTakeOf(`${m[1]}.`, "spell"), on = shown(m[2]!); return back === undefined || on === undefined ? undefined : { steps: [...back.steps, draw(num(m[3]!), { if: on })], as: [draw(2)], plain: "draw two cards" }; } },
  // THE TOP CARD.
  ...(["activated", "triggered"] as const).map((kind): Form => ({ kind, re: re("(look at|reveal) the top card of your library\\. if it's an? (.+?), (?:you may reveal it and )?put it into your hand\\. (?:if you don't put the card into your hand|otherwise), you may put it into your graveyard"), read: (m, _own, chosen) => { const of = cardClass(m[2]!, chosen); return of === undefined || of.length === 0 ? undefined : { steps: [LOOK({ n: 1, how: /^look/i.test(m[1]!) ? "look" : "reveal", takes: [{ of, n: 1 }], rest: "graveyard", may: true })], ...A_CARD }; } })),
  { kind: "activated", re: re(`scry (\\d), then reveal the top card of your library\\. if it's a (land card), put it onto the battlefield( tapped)?\\. otherwise, draw ${N} cards?`), read: (m) => { const on = shown(m[2]!)!, of = (on as { of: SubjectFilter[] }).of; return { steps: [{ op: "scry", amount: fixed(Number(m[1])) }, { op: "reveal" }, LOOK({ n: 1, how: "reveal", takes: [{ of, n: 1, to: "battlefield", ...(m[3] === undefined ? {} : { tapped: true as const }) }], rest: "top" }), draw(num(m[4]!), { if: on, not: true })], ...A_CARD }; } },
  { kind: "spell", re: re(`scry (\\d), then you may reveal the top card of your library\\. if an? (.+? card) is revealed this way, draw ${N} cards?`), read: (m) => { const on = shown(m[2]!); return on === undefined ? undefined : { steps: [{ op: "scry", amount: fixed(Number(m[1])) }, { op: "reveal" }, draw(num(m[3]!), { if: on })], ...A_CARD }; } },
  { kind: "activated", re: re(`surveil (\\d), then you may reveal the top card of your library\\. draw a card if it's an? (.+? card)\\. if you don't draw a card this way, put ${N} \\+1/\\+1 counters on [^.]+`), read: (m, own) => {
    const on = shown(m[2]!), l = ownOf(own, "add-counter"), put = was(own, "add-counter");
    return on === undefined || l === undefined ? undefined : { steps: [{ op: "surveil", amount: fixed(Number(m[1])) }, { op: "reveal" }, draw(1, { if: on }), { ...l[0]!, on: { if: on, not: true } }], own: true, like: [[put, l[0]!]], plain: m[0].slice(m[0].lastIndexOf(", ") + 2) };
  } },
  { kind: "activated", re: re(`reveal the top card of your library\\. if it's a (creature card), (create a \\d/\\d [a-z]+ [A-Z][a-z]+ creature token)\\. if it's a (land card), put that card onto the battlefield under your control\\. if it's a (noncreature, nonland card), (you gain (\\d) life)`), read: (m, own) => {
    const l = ownOf(own, "create", "gain-life"), a = shown(m[1]!), b = shown(m[3]!), c = shown(m[4]!);
    if (l === undefined || a === undefined || b?.kind !== "shown" || c === undefined) return undefined;
    return { steps: [{ op: "reveal" }, { ...l[0]!, on: { if: a } }, LOOK({ n: 1, how: "reveal", takes: [{ of: b.of, n: 1, to: "battlefield" }], rest: "top" }), { ...l[1]!, on: { if: c } }], own: true, like: [[was(own, "create"), l[0]!], [was(own, "gain-life"), l[1]!]], plain: `${m[2]}. ${m[5]}` };
  } },
  // A PAYMENT AS IT RESOLVES.
  { kind: "triggered", re: re("you may pay \\{X\\}, where X is less than or equal to the amount of life you gained\\. if you do, draw X cards"), read: () => ({ steps: [{ op: "draw", amount: { count: "paid" } }], gained: "mana", ...A_CARD }) },
  { kind: "triggered", re: re("you may pay that much life\\. if you do, draw that many cards"), read: () => ({ steps: [{ op: "draw", amount: { count: "paid" } }], gained: "life", ...A_CARD }) },
  { kind: "triggered", re: re(`mill ${N} cards\\. then you may pay (\\{\\d\\}) and (\\d) life\\. if you do, put a card from among those cards into your hand`), read: (m) => ({ steps: [LOOK({ n: num(m[1]!), how: "mill", takes: [{ n: 1, pay: { mana: m[2]!, life: Number(m[3]) } }], rest: "graveyard" })], ...A_CARD, header: { events: ["first-main"] } }), at: "At the beginning of your first main phase, " },
  // A loot of as many cards as others of our creatures share a type with it. CEILING: of the type it chose alone, so an Illusion of another type is not counted (Titan of Littjara): a card drawn too few, never too many.
  { kind: "triggered", re: re("you may draw a card for each other creature you control that shares a creature type with it\\. if you do, discard a card"), read: (_m, _own, chosen) => (!chosen ? undefined : { steps: [{ op: "draw", amount: { count: { control: "you", token: null, type: "creature", other: true, chosenType: true, chosenKind: "creature-type" } } }, { op: "discard", amount: fixed(1), on: { if: DID } }], as: [draw(1), { op: "discard", amount: fixed(1) }], plain: "draw a card, then discard a card", header: { events: ["enters", "attacks"], self: true } }) },
  { kind: "spell", re: re(`you gain (\\d) life\\. then you may discard (two|three) cards\\. if you do, draw ${N} cards`), read: (m) => ({ steps: [{ op: "gain-life", amount: fixed(Number(m[1])) }, { op: "discard", upTo: true, whole: true, amount: fixed(num(m[2]!)) }, draw(num(m[3]!), { if: DID })], ...A_CARD }) },
  { kind: "activated", re: re("you may sacrifice an (artifact) or discard a card\\. if you do, draw a card"), read: (m) => ({ steps: [{ op: "discard", upTo: true, amount: fixed(1), or: { control: "you", token: null, type: m[1]!.toLowerCase() } }, DISCARDED], ...A_CARD }) },
  { kind: "activated", re: re(`you may discard a card\\. if you do, draw (two|three) cards, then mill (a|two|three) cards?`), read: (m) => ({ steps: [{ op: "discard", upTo: true, amount: fixed(1) }, { op: "draw", amount: { count: "discarded", times: num(m[1]!) } }, { op: "mill", amount: fixed(num(m[2]!)), on: { if: DID } }], ...A_CARD }) },
];
/** The clause's own first token alone. */
function firstMade(m: RegExpExecArray, own: readonly Step[], left: string): Made | undefined {
  const make = own.find((s) => s.op === "create");
  if (make === undefined) return undefined;
  const { unread: _u, when: _w, ...one } = make;
  return { steps: [one], own: true, like: [[make, one]], plain: m[0].split(". ")[0]!, beside: [left] };
}

const HEADER = /^(?:when|whenever|at) [^,]*, /i;
/** Two headers no reader of a header holds: the enters beside a step of our turn, and the enters beside a turning over that never comes (the back face is not played). */
const ENTERS_AND: readonly { re: RegExp; header: NonNullable<CountedReading["header"]>; beside?: string }[] = [
  { re: /^When this [a-z]+ enters and at the beginning of your upkeep, /, header: { events: ["enters", "upkeep"], self: true } },
  { re: /^Whenever this [a-z]+ enters or transforms into [^.]*?, [A-Z][a-z]+, /, header: { events: ["enters"], self: true }, beside: "the turning over, which is never made" },
];
const MAY_DISCARD = "you may discard a card. If you do, draw a card.";
/** The reading of the clause `text`, whose steps are `own`, or undefined: as `libraryTakeOf` and `conditionedOf` give theirs. `chosen`: a creature type was chosen as the permanent entered; `granted`: the one ability in quotation marks the clause gives to what it makes, whose words are in a clause of their own. */
export function effectIfOf(text: string, kind: Kind, own: readonly Step[], chosen = false, granted?: string): (Made & { plain: string }) | undefined {
  const whole = (granted === undefined ? text : text.replace(/ with that ability$/, () => ` with "${granted}"`)).trim(), both = kind === "triggered" ? ENTERS_AND.find((x) => x.re.test(whole)) : undefined;
  const t = whole.replace(/^Landfall — /, ""), printed = kind !== "triggered" ? "" : both !== undefined ? both.re.exec(t)?.[0] : HEADER.exec(t)?.[0];
  if (printed === undefined || !/\.(?:")?$/.test(t)) return undefined;
  const effect = t.slice(printed.length), head = both === undefined ? printed : "When this creature enters, ";
  const more = both === undefined ? {} : { header: both.header, ...(both.beside === undefined ? {} : { beside: [both.beside] }) };
  if (both !== undefined && effect === MAY_DISCARD) return { steps: [draw(1)], as: [draw(1)], plain: `${head}draw a card.`, cost: { discard: [{ amount: "1", subject: { control: "you", token: null } }] }, ...more };
  const body = effect.replace(/\.?"?$/, "");
  for (const f of FORMS) {
    const m = f.kind === kind && (f.at === undefined || f.at === printed) ? f.re.exec(body) : null, made = m === null ? undefined : f.read(m, own, chosen);
    if (made !== undefined) return { ...made, plain: `${head}${made.plain}.`, ...more };
  }
  return undefined;
}
