/** WHAT AN ACTIVATION COSTS, STRUCTURED (#806). `Ability.cost` stays the verbatim string; this is
 *  its reading, so a loop can check that each iteration is paid by what the loop itself makes
 *  (owner's rules for #726, 2026-09-05). The #726 research parsed every one of these out of the raw
 *  string, and holding loops to "costs paid, mana and life balanced" is what took false loops in
 *  combo-free decks from about 1,000,000 to 17.
 *
 *  The cost is everything before the colon (CR 602.1a); its parts are split on the commas. A part this
 *  cannot read goes to `other` VERBATIM: a cost with an unread part is not free, and dropping it
 *  would say it was.
 *
 *  A SACRIFICE, A TAP AND A COUNTER REMOVAL IN A COST ARE ALWAYS YOUR OWN (CR 701.21a: you sacrifice
 *  only permanents you control), so a class there is `control: "you"`. The count rides beside the
 *  subject as `amount` ("1", "2", "X", "any", "all"), never as the subject's `scope`. */
import type { CostObject, Payment, SubjectFilter } from "../schema.js";
import { parseSubject, singulars } from "./subject.js";
import { SUBTYPES } from "./subtypes.js";
import { isSelfSubject, selfAndTail } from "./self-reference.js";

const WORDS: Record<string, string> = { a: "1", an: "1", another: "1", one: "1", two: "2", three: "3", four: "4", five: "5", six: "6", seven: "7", eight: "8", nine: "9", ten: "10", eleven: "11", twelve: "12", thirteen: "13", x: "X" };
/** The count a cost object opens with, and the rest of it. */
function counted(text: string): { amount: string; rest: string } {
  const t = text.trim();
  if (/^any number of\b/i.test(t)) return { amount: "any", rest: t.replace(/^any number of\s+/i, "") };
  const m = /^(\d+|a|an|another|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|x)\b\s*/i.exec(t);
  if (!m) return { amount: "1", rest: t };
  // "another" is a count AND a narrowing: keep it on the subject.
  return { amount: /^\d+$/.test(m[1]!) ? m[1]! : WORDS[m[1]!.toLowerCase()]!, rest: m[1]!.toLowerCase() === "another" ? t : t.slice(m[0].length) };
}
const SELF_OBJECT = /^(?:this|~|it)\b|^this (?:card|creature|artifact|enchantment|land|permanent|planeswalker|equipment|vehicle|aura)\b/i;
/** "remove <head> counter(s) from <tail>" split as `/^remove (.+?) counters? from (.+)$/i` would split it, without the
 *  regex: two quantifiers around a literal are what CodeQL's js/polynomial-redos flags (#1303), so the FIRST
 *  " counter(s) from " after a non-empty head is found by a fixed, quantifier-free search. `.` never matched a
 *  newline, so a part holding one never matched; an empty tail never matched either. Shaped like a RegExp
 *  match ([whole, head, tail]) so the caller reads it unchanged. */
function removeCounterParts(part: string): [string, string, string] | null {
  if (part.slice(0, 7).toLowerCase() !== "remove " || part.includes("\n")) return null;
  const sep = / counters? from /gi;
  sep.lastIndex = 8;
  const hit = sep.exec(part);
  if (!hit) return null;
  const tail = part.slice(hit.index + hit[0].length);
  return tail ? [part, part.slice(7, hit.index), tail] : null;
}
function objectOf(text: string, cardName: string | undefined, zone?: string): CostObject {
  const { amount, rest } = counted(text);
  const body = rest.replace(/ from your (graveyard|hand)\b/i, "").trim();
  if (SELF_OBJECT.test(body) || isSelfSubject(body, cardName)) return { amount, subject: zone ? { self: true, zone } : { self: true } };
  const { scope: _s, fromZone: _f, ...subject } = parseSubject(body);
  return { amount, subject: { ...subject, control: "you", ...(zone ? { zone } : {}) } };
}
const push = <K extends keyof Payment>(p: Payment, k: K, v: NonNullable<Payment[K]> extends (infer T)[] ? T : never) =>
  { ((p[k] as unknown[] | undefined) ?? ((p as Record<string, unknown[]>)[k] = [])).push(v); };

/** The cost's parts, split on the commas, each with its verb.
 *  A LIST INSIDE ONE PART: "Sacrifice a white creature, a blue creature, and a black creature" splits into three pieces, and the second and third carry no verb. They take the previous one's. */
function costParts(cost: string): string[] {
  const out: string[] = [];
  let verb = "";
  for (const raw of cost.split(/,\s*/)) {
    let part = raw.trim();
    if (!part) continue;
    const bare = /^(?:and |or )?(?:a|an|another|\d+|this)\b/i.test(part) && !/^\d+$/.test(part);
    if (bare && verb) part = `${verb} ${part.replace(/^(?:and|or) /i, "")}`;
    verb = /^(sacrifice|discard|exile|tap)\b/i.exec(part)?.[1] ?? "";
    out.push(part);
  }
  return out;
}

export function paymentOf(cost: string | undefined, cardName?: string): Payment | undefined {
  if (!cost?.trim()) return undefined;
  const p: Payment = {};
  for (const part of costParts(cost)) {
    let m: RegExpExecArray | null;
    let rc: [string, string, string] | null;
    if (/^(?:\{[^{}]+\})+$/.test(part)) {
      const symbols = part.match(/\{[^{}]+\}/g)!;
      if (symbols.some((s) => /^\{E\}$/i.test(s))) { push(p, "other", part); continue; }
      if (symbols.some((s) => /^\{T\}$/i.test(s))) p.tap = true;
      if (symbols.some((s) => /^\{Q\}$/i.test(s))) p.untap = true;
      const mana = symbols.filter((s) => !/^\{[TQ]\}$/i.test(s)).join("");
      if (mana) p.mana = (p.mana ?? "") + mana;
    } else if ((m = /^([+−-])\s*(\d+|X)$/i.exec(part))) p.loyalty = `${m[1] === "+" ? "+" : "-"}${m[2]!.toUpperCase()}`;
    else if (/^0$/.test(part)) p.loyalty = "0";
    else if ((m = /^pay (\d+|X) life$/i.exec(part))) p.life = m[1]!.toUpperCase();
    else if ((m = /^sacrifice (.+)$/i.exec(part))) {
      // "Sacrifice this artifact and thirteen Blood tokens" (#1523 part 2): the card, and the tail as a cost object of its own. `SELF_OBJECT` reads a part that OPENS with "this", so the tail was swallowed.
      const split = selfAndTail(m[1]!, cardName);
      if (split) { push(p, "sacrifice", objectOf(split.self, cardName)); push(p, "sacrifice", objectOf(split.tail, cardName)); }
      else push(p, "sacrifice", objectOf(m[1]!, cardName));
    }
    else if ((m = /^discard (.+)$/i.exec(part))) {
      const what = m[1]!;
      if (/^your hand$/i.test(what)) push(p, "discard", { amount: "all", subject: { control: "you", token: null } });
      else if (SELF_OBJECT.test(what)) push(p, "discard", { amount: "1", subject: { self: true, zone: "hand" } });
      else {
        const { amount, rest } = counted(what);
        const { scope: _s, ...subject } = /^cards?(?: at random)?$/i.test(rest) ? { control: "you" as const, token: null } : parseSubject(rest.replace(/ at random$/i, ""));
        push(p, "discard", { amount, subject: { ...subject, control: "you" } });
      }
    } else if ((m = /^exile (.+?)(?: from your (graveyard|hand))?$/i.exec(part))) push(p, "exile", objectOf(m[1]!, cardName, m[2]?.toLowerCase()));
    else if ((m = /^tap (.+)$/i.exec(part))) push(p, "tapOther", objectOf(m[1]!.replace(/\buntapped\s+/i, ""), cardName));
    else if ((m = /^return (.+?) to (?:its|their) owner'?s'? hands?$/i.exec(part))) push(p, "returnToHand", objectOf(m[1]!, cardName));
    else if ((rc = removeCounterParts(part))) {
      // The optional kind ("+1/+1", "oil") is the LAST token of group 1 when it has two or more; split
      // in code, not in the regex, so the lazy group cannot overlap an optional one (polynomial-redos).
      const head = rc[1];
      const cut = head.lastIndexOf(" ");
      const kind = cut > 0 ? head.slice(cut + 1) : "";
      const isKind = /^(?:[+-]\d+\/[+-]\d+|\w+)$/.test(kind);
      const { amount } = counted(isKind ? head.slice(0, cut) : head);
      const obj = objectOf(`a ${rc[2]}`, cardName);
      push(p, "removeCounter", { amount, ...(isKind ? { counter: kind.toLowerCase() } : {}), subject: obj.subject });
    } else push(p, "other", part);
  }
  return Object.keys(p).length ? p : undefined;
}

// ---- THE STRICT READER (#1993, extra costs). `paymentOf` is the edges' and the loops' reading and drops the words it has no field for ("at random", "nonblack", "with different names"). A cost somebody PAYS must be the printed one, so
// below every word of a sacrifice, a discard or a life payment has to be accounted for by a field of the reading; anything left over is said, never dropped.

const COLOURS: Readonly<Record<string, string>> = { white: "W", blue: "U", black: "B", red: "R", green: "G" };
const HEAD_TYPES: ReadonlySet<string> = new Set(["creature", "artifact", "enchantment", "land", "planeswalker", "battle", "permanent", "instant", "sorcery"]);
/** What one side of an "or" says: the qualifiers and its head nouns. */
interface Words { types: string[]; subtypes: string[]; colors: string[]; notType: string[]; notSubtype: string[]; keyword: string[]; token?: boolean; legendary?: true; other?: true }
/** The noun phrase word by word, or undefined at the first word no field holds. */
function wordsOf(tokens: readonly string[]): Words | undefined {
  const w: Words = { types: [], subtypes: [], colors: [], notType: [], notSubtype: [], keyword: [] };
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i]!, forms = singulars(t);
    const type = forms.find((x) => HEAD_TYPES.has(x)), sub = forms.find((x) => SUBTYPES.has(x));
    if (t === "other" || t === "another") w.other = true;
    else if (t === "legendary") w.legendary = true;
    else if (t === "nontoken") w.token = false;
    else if (t === "token" || t === "tokens") w.token = true;
    else if (COLOURS[t] !== undefined) w.colors.push(COLOURS[t]);
    else if (type !== undefined) w.types.push(type);
    else if (sub !== undefined) w.subtypes.push(sub);
    else if (t.startsWith("non-") && SUBTYPES.has(t.slice(4))) w.notSubtype.push(t.slice(4));
    else if (t.startsWith("non") && HEAD_TYPES.has(t.slice(3))) w.notType.push(t.slice(3));
    else if (t === "with" && i > 0 && i + 2 === tokens.length) { w.keyword.push(tokens[i + 1]!); break; }
    else return undefined;
  }
  return w;
}
const flat = (x: string | readonly string[] | undefined): string => [...(x === undefined ? [] : typeof x === "string" ? [x] : x)].sort().join(",");
/** Does the reading `got` hold every word of `phrase` (the object of a sacrifice or, `cards`, of a discard), and nothing else? The words are read on their own and the two compared.
 *  CEILING: a short list of exact forms (a count, one or more plain nouns of one sort joined by "or", the qualifiers of `wordsOf`), not a grammar of costs. "nonland permanent", "Swamp and a Forest", "any number of", "Eldrazi Scion" (both subtypes, stored like either of them) and an "another" that belongs to the first of two articles stay unread. */
function phraseHeld(phrase: string, got: CostObject, cards: boolean, cardName: string | undefined): boolean {
  const own = /^(?:this(?: [a-z]+)?|~|it)$/i.test(phrase) || (!/^this\b/i.test(phrase) && isSelfSubject(phrase, cardName));
  const subject = got.subject as SubjectFilter & { self?: true };
  if (own) return subject.self === true && got.amount === "1";
  if (subject.self === true) return false;
  if (cards && /^your hand$/i.test(phrase)) return got.amount === "all";
  const all = phrase.toLowerCase().replace(/ you control$/, "").split(" "), count = all[0]!;
  const amount = /^\d+$/.test(count) ? count : WORDS[count];
  if (amount === undefined || amount !== got.amount) return false;
  const rest = count === "another" ? all : all.slice(1);
  if (cards && !/^cards?$/.test(rest.pop() ?? "")) return false;
  const sides = rest.length === 0 ? [] : rest.join(" ").split(" or ").map((s) => s.split(" "));
  const read = sides.map((s, i) => { const article = i > 0 && /^an?$/.test(s[0]!); return article && count === "another" ? undefined : wordsOf(article ? s.slice(1) : s); });
  if (read.some((r) => r === undefined)) return false;
  const words = read as Words[];
  if (sides.length > 1 && words.some((x) => x.types.length + x.subtypes.length !== 1)) return false;
  const types = words.flatMap((x) => x.types), subtypes = words.flatMap((x) => x.subtypes);
  // One noun phrase with two subtypes names one object that is both; the stored list means either. Types and subtypes on two sides of an "or" are stored apart.
  if (sides.length > 1 ? types.length > 0 && subtypes.length > 0 : subtypes.length > 1) return false;
  const want: SubjectFilter = {
    type: types, subtype: subtypes, colors: words.flatMap((x) => x.colors), notType: words.flatMap((x) => x.notType), notSubtype: words.flatMap((x) => x.notSubtype), keyword: words.flatMap((x) => x.keyword),
    ...(sides.length <= 1 && types.length > 1 ? { allTypes: types } : {}),
  } as SubjectFilter;
  const said = (k: "token" | "legendary" | "other"): unknown => words.map((x) => x[k]).find((v) => v !== undefined);
  const HELD: ReadonlySet<string> = new Set(["control", "token", "legendary", "other", "type", "allTypes", "subtype", "colors", "notType", "notSubtype", "keyword"]);
  return Object.keys(subject).every((k) => HELD.has(k)) && (["type", "allTypes", "subtype", "colors", "notType", "notSubtype", "keyword"] as const).every((k) => flat(subject[k] as string[] | undefined) === flat(want[k] as string[] | undefined))
    && (subject.token ?? undefined) === said("token") && (subject.legendary ?? undefined) === said("legendary") && (subject.other ?? undefined) === said("other");
}
/** Is this one part of a cost held whole? Only the parts the engine is to pay are asked: a sacrifice, a discard, a life payment, and what `paymentOf` could not read at all.
 *  CEILING: a part of another kind (an exile, a tap of another permanent, a return to hand, a counter removed) is not asked: `paymentOf` may have dropped words of it. The engine refuses each by its key (`costResources`), so nothing pays a misread one; whoever pays one must ask it here first. */
function partHeld(part: string, cardName: string | undefined): boolean {
  const p = paymentOf(part, cardName);
  if (p === undefined) return true;
  if (p.other !== undefined) return LIFE_BY_COLOURS.test(part);
  const m = /^(sacrifice|discard) (.+)$/i.exec(part);
  if (m === null) return true;
  const cards = m[1]!.toLowerCase() === "discard", got = (cards ? p.discard : p.sacrifice) ?? [];
  const split = cards ? null : selfAndTail(m[2]!, cardName);
  const phrases = split === null ? [m[2]!] : [split.self, split.tail];
  return got.length === phrases.length && phrases.every((x, i) => phraseHeld(x, got[i]!, cards, cardName));
}
/** Does the printed cost say more than `paymentOf` holds of its sacrifices, discards and life (the residue's `cost: words left over`)? */
export const costWordsLeftOver = (cost: string, cardName?: string): boolean => costParts(cost).some((p) => !partHeld(p, cardName));

/** War Room. "Commanders'" is every commander of the deck, one count. */
const LIFE_BY_COLOURS = /^pay life equal to the number of colors in your commanders?['’]s? color identity$/i;
/** The payment as the card form carries it (`Unit.cost`): War Room's life, which `Ability.payment` keeps as words in `other`, gets its field. Every other payment is returned as it is. */
export function unitCostOf(p: Payment): Payment {
  if (p.other === undefined || !p.other.some((x) => LIFE_BY_COLOURS.test(x))) return p;
  const { other, ...rest } = p, left = other.filter((x) => !LIFE_BY_COLOURS.test(x));
  return { ...rest, ...(left.length > 0 ? { other: left } : {}), lifeCount: "commander-colors" };
}

const ADDITIONAL = /^As an additional cost to cast this spell, ([^.]+)\.$/;
/** THE ADDITIONAL COST A SPELL PRINTS (CR 118.8), when the clause is exactly that sentence and its cost is ONE mandatory sacrifice, discard or life payment held whole. Undefined otherwise: the unit keeps `later: additional-cost`.
 *  CEILING: one part only: a comma or an "and" is a list whose joining word this does not judge ("sacrifice a creature, discard a card, or pay 4 life"). An X ("sacrifice X creatures") is not taken either: nobody chooses it. */
export function additionalCostOf(text: string, cardName?: string): Payment | undefined {
  const cost = ADDITIONAL.exec(text)?.[1];
  if (cost === undefined || cost.includes(",") || !/^(?:sacrifice|discard|pay) /.test(cost) || costWordsLeftOver(cost, cardName)) return undefined;
  const p = paymentOf(cost, cardName);
  if (p === undefined || p.other !== undefined || p.mana !== undefined) return undefined;
  return p.life === "X" || [...(p.sacrifice ?? []), ...(p.discard ?? [])].some((o) => o.amount === "X") ? undefined : p;
}
