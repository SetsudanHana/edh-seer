/** A CARD OF OUR LIBRARY INTO OUR HAND, WITH NO DRAW, in words the residue check cannot place (#1993; `Unit.counted`, beside the reasons the unit keeps). Two families:
 *   - THE TOP OF THE LIBRARY: "look at / reveal the top four cards", "mill three cards", "reveal cards from the top of your library until you reveal a creature card", then which of them go where: "you may put a land card from among them into your hand", "put two of them into your hand", "put all land cards revealed this way into your hand", and what becomes of the rest. One step holds all of it (`Step.look`).
 *     A land card of them may go onto the battlefield, and only a land: what else the words let us put there or cast is named as left out (`beside`), where it can only help us (Aminatou's Augury, Genesis Ultimatum).
 *   - A SEARCH WE MAY MAKE, or one whose words the filter does not hold: "you may search your library for a basic land card, reveal it, put it into your hand, then shuffle", or "then shuffle and put that card on top".
 *  THE EFFECT IS READ WHOLE OR NOT AT ALL: each sentence is one of this file, and so is each word that says which card (`cardClass`). "Of the chosen type" is a creature type we chose (`chosenType`), which the reader that plays the game settles. A card that shares something, another player's choice, a number that is counted, a card that is cast, a payment, a card out of the graveyard: the clause stays as it was.
 *  "You may" and "up to" are a most (`LibraryTake.n`): whoever plays it takes a card that is of use. */
import type { CountedReading, LibraryLook, LibraryTake, Step, SubjectFilter } from "../schema.js";
import { singulars } from "./subject.js";
import { SUBTYPES } from "./subtypes.js";

export const NUMBER: Readonly<Record<string, number>> = { a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10 };
const TYPES: ReadonlySet<string> = new Set(["artifact", "battle", "creature", "enchantment", "instant", "land", "planeswalker", "sorcery", "permanent"]);
const COLOUR: Readonly<Record<string, string>> = { white: "W", blue: "U", black: "B", red: "R", green: "G" };
const SUPERTYPE: ReadonlySet<string> = new Set(["legendary", "basic", "snow"]);

/** The words before "card" as one filter: each of them a type, a subtype, a supertype, a colour or a "non-" of a type. */
function oneKind(words: readonly string[]): SubjectFilter | undefined {
  const f: SubjectFilter = { control: "you", token: null }, types: string[] = [], not: string[] = [];
  for (const word of words) {
    const w = word.toLowerCase(), no = /^non-?([a-z]+)$/.exec(w)?.[1];
    if (TYPES.has(w)) types.push(w);
    else if (no !== undefined && TYPES.has(no) && no !== "permanent") not.push(no);
    else if (SUPERTYPE.has(w)) f[w as "legendary" | "basic" | "snow"] = true;
    else if (COLOUR[w] !== undefined && f.colors === undefined && f.notColors === undefined) f.colors = [COLOUR[w]!];
    else if (w === "colorless" && f.colors === undefined && f.notColors === undefined) f.notColors = Object.values(COLOUR);
    // A subtype is a name, so it is printed with a capital: the word is no other.
    else if (/^[A-Z]/.test(word) && f.subtype === undefined && singulars(w).some((x) => SUBTYPES.has(x))) f.subtype = singulars(w).find((x) => SUBTYPES.has(x))!;
    else return undefined;
  }
  if (types.includes("permanent") && types.length > 1) return undefined;
  if (types.length === 1) f.type = types[0]!; else if (types.length > 1) f.allTypes = types;
  if (not.length > 0) f.notType = not;
  return f;
}
/** "Of the chosen type" after the card: of the creature type we chose before (`chosen`), as the permanent entered or in the sentence before; or the one we choose with these words. */
const TYPE = / of (?:(the chosen|that) type|the creature type of your choice)$/;
/** The sentence that chooses it. */
export const CHOOSES = /^choose a creature type$/i;
const HUE = (w: string): boolean => COLOUR[w.toLowerCase()] !== undefined || w.toLowerCase() === "colorless";
const VALUE = / with (mana value|power|toughness) (\d{1,2})( or less| or greater)?$/;
/** CR 700.6: historic is legendary, an artifact or a Saga. */
const HISTORIC: readonly SubjectFilter[] = [{ control: "you", token: null, legendary: true }, { control: "you", token: null, type: "artifact" }, { control: "you", token: null, subtype: "saga" }];
const only = (f: SubjectFilter, key: "type" | "subtype"): string | undefined => (typeof f[key] === "string" && Object.keys(f).length === 3 ? (f[key] as string) : undefined);
/** WHICH CARDS THE WORDS NAME ("creature or land card", "artifact card with mana value 1 or less", "Knight, Aura, Equipment, or legendary artifact card", "card"): a card that satisfies one of the filters, or undefined. Empty: any card.
 *  Joined kinds are one word each ("creature or land"), for a word before the first of them could be meant for all: "legendary creature or planeswalker card" is not read. The last may have more, and so may each that says "card" itself; "basic" stands for every one after it, as only a land is basic. */
export function cardClass(said: string, chosen = false): SubjectFilter[] | undefined {
  const type = TYPE.exec(said);
  if (type === null) return classOf(said);
  const kinds = type[1] !== undefined && !chosen ? undefined : classOf(said.slice(0, type.index)), of = { chosenType: true as const, chosenKind: "creature-type" as const };
  return kinds === undefined ? undefined : kinds.length === 0 ? [{ control: "you", token: null, ...of }] : kinds.map((f) => ({ ...f, ...of }));
}
function classOf(said: string): SubjectFilter[] | undefined {
  const value = VALUE.exec(said), t = value === null ? said : said.slice(0, value.index);
  const noun = /(?:^| )cards?$/.exec(t);
  if (noun === null) return undefined;
  const words = t.slice(0, noun.index), stats = value === null ? undefined : { stats: [{ metric: value[1] === "mana value" ? "mana-value" as const : (value[1] as "power" | "toughness"), op: value[3] === undefined ? "eq" as const : value[3] === " or less" ? "lte" as const : "gte" as const, value: Number(value[2]) }] };
  if (words === "") return stats === undefined ? [] : [{ control: "you", token: null, ...stats }];
  if (words === "historic" && stats === undefined) return [...HISTORIC];
  let parts = words.split(/, (?:and\/or |or )?| (?:and\/or|or) /);
  const told = parts.slice(0, -1).every((p) => p.endsWith(" card"));
  // "A Cleric card, a Rogue card, and/or a Wizard card" is a card of each kind, and a value after the last of such a list is that one's alone.
  if (parts.length > 1 && told && (words.includes("and/or") || stats !== undefined)) return undefined;
  // "A noncreature, nonland card" is one kind.
  if (parts.length > 1 && parts.every((p) => /^non-?[a-z]+$/.test(p)) && !/ or | and\/or /.test(words)) parts = [parts.join(" ")];
  else if (parts.length > 1 && told) parts = parts.map((p, i) => (i === 0 ? p : p.replace(/^an? /, "")).replace(/ card$/, ""));
  else if (parts.length > 1 && parts[0]!.startsWith("basic ")) parts = parts.map((p, i) => (i === 0 ? p : `basic ${p}`));
  if (parts.length > 1 && !told && !parts.slice(0, -1).every((p) => /^(?:basic )?[^ ]+$/.test(p))) return undefined;
  // "A blue or red creature card" is a creature card of either colour: a colour shares what stands after the last one. Beside a longer kind with no colour first, a lone colour or supertype is not read.
  const last = parts.at(-1)!.split(" ");
  if (!told && last.length > 1 && parts.slice(0, -1).some((p) => HUE(p) || SUPERTYPE.has(p.toLowerCase()))) {
    if (!HUE(last[0]!) || !parts.slice(0, -1).every(HUE)) return undefined;
    parts = parts.map((p, i) => (i === parts.length - 1 ? p : [p, ...last.slice(1)].join(" ")));
  }
  const kinds = parts.map((p) => oneKind(p.split(" ")));
  if (!kinds.every((f) => f !== undefined) || kinds.some((f) => parts.length > 1 && f.notType !== undefined)) return undefined;
  // A list of types, or of subtypes, is one filter.
  let out: SubjectFilter[] = kinds;
  if (kinds.length > 1) for (const key of ["type", "subtype"] as const) if (kinds.every((f) => only(f, key) !== undefined)) out = [{ control: "you", token: null, [key]: kinds.map((f) => only(f, key)!) }];
  return stats === undefined ? out : out.map((f) => ({ ...f, ...stats }));
}

export const N = "(an?|one|two|three|four|five|six|seven|eight|nine|ten)", IT = "(?:it|them|that card|those cards|the revealed cards)";
const AMONG = "(?:from among (?:them|those cards|the milled cards|the revealed cards|(?:the )?cards (?:milled|revealed) this way)|(?:milled|revealed) this way)";
const TYPED = "(?: of (?:the chosen|that) type| of the creature type of your choice)?";
export const WITH = `${TYPED}(?: with (?:mana value|power|toughness) \\d+(?: or less| or greater)?)?`;
export const PLACE = "(on the bottom of your library(?: in any order| in a random order)?|into your graveyard|on top of your library in any order)";
const REST = `(?:,? and (?:put )?(?:the (?:rest|others?)(?: of the revealed cards)?|all other cards revealed this way) ${PLACE})?`;
export const re = (s: string): RegExp => new RegExp(`^${s}$`, "i");
const LOOK = re(`(look at|reveal|exile) the top (?:${N} cards|(card)) of your library(?:(?:,| and) (?:then )?(put .+))?`), MILL = re(`mill ${N} cards?(?:, then (.+))?`), UNTIL = re("reveal cards from the top of your library until you reveal an? (.+? cards?)(?:, then (put .+))?");
const TAKE = re(`(?:then )?(?:you may )?(?:put ((?:up to )?${N}|any number of|all) (.*?cards?${WITH}) ${AMONG}|reveal ((?:up to )?${N}|any number of) (.*?cards?${WITH}) ${AMONG} and put ${IT}) into your hand${REST}`);
const SOME = re(`put ${N} of (?:them|those cards) into your hand${REST}`), ALL = re("put all cards revealed this way into your hand"), THAT = re(`put (?:it|that card) into your hand${REST}`);
const SPREAD = re("put one of (?:them|those cards) into your hand, one on top of your library, and one on the bottom of your library");
const FIELD = re(`(?:you may )?put (?:an?|up to one) (land card|basic land card) ${AMONG} onto the battlefield( tapped)?(?: and up to one (.+? card) ${AMONG} into your hand)?${REST}`), ELSE_HAND = re(`if you don't, put a card ${AMONG} into your hand${REST}`);
/** Every land of them onto the battlefield and every other card into the hand, which "any number" allows. */
const ANY = re(`put any number of permanent cards ${AMONG} onto the battlefield and the rest into your hand`);
/** What is left out after cards exiled: they are cast for nothing. */
const FREE_CASTS = re("until end of turn, for each nonland card type, you may cast a spell of that type from among the exiled cards without paying its mana cost");
const REMAINS = re(`(?:then )?put the (?:rest|others?) ${PLACE}`);
/** Of the one card on top. */
const IF_IT = re(`if (?:it's|that card is) an? (.+? card${TYPED}), (?:you may )?(?:(reveal it and put|put) (?:it|that card) into your hand|put it onto the battlefield( tapped)?)`);
const OTHERWISE = re("(?:otherwise|if you don't put (?:it|the card|that card) onto the battlefield), put (?:it|that card) (into your hand|into your graveyard|on the bottom of your library)");
export const placeOf = (s: string | undefined): LibraryLook["rest"] | undefined => (s === undefined ? undefined : /graveyard/i.test(s) ? "graveyard" : /top/i.test(s) ? "top" : "bottom");
const most = (s: string): number | "all" => (/^(?:all|any number of)$/i.test(s) ? "all" : NUMBER[s.toLowerCase().replace("up to ", "")]!);
const BASIC_TYPES: ReadonlySet<string> = new Set(["plains", "island", "swamp", "mountain", "forest"]);
const land = (f: readonly SubjectFilter[]): boolean => f.length > 0 && f.every((x) => x.type === "land" || (typeof x.subtype === "string" && BASIC_TYPES.has(x.subtype)));
/** What stands beside it: ours alone, each its own sentence. */
const BESIDE: readonly (readonly [RegExp, (n: number) => Step])[] = [
  [/^proliferate$/i, () => ({ op: "proliferate" })], [/^you lose (\d+) life$/i, (n) => ({ op: "lose-life", amount: { fixed: n } })], [/^you gain (\d+) life$/i, (n) => ({ op: "gain-life", amount: { fixed: n } })], [/^scry (\d+)$/i, (n) => ({ op: "scry", amount: { fixed: n } })],
];
export const beside = (s: string): Step | undefined => { for (const [r, of] of BESIDE) { const m = r.exec(s); if (m !== null) return of(Number(m[1] ?? 0)); } return undefined; };

/** The look the sentences from `at` on say, and the place after it. */
function lookAt(said: readonly string[], at: number, chosen: boolean): { look: LibraryLook; end: number; left?: string } | undefined {
  const l = LOOK.exec(said[at]!), m = l === null ? MILL.exec(said[at]!) : null, u = l === null && m === null ? UNTIL.exec(said[at]!) : null;
  const until = u === null ? undefined : cardClass(u[1]!, chosen);
  if ((l === null && m === null && u === null) || (u !== null && (until === undefined || until.length === 0))) return undefined;
  const n = l !== null ? NUMBER[(l[2] ?? "one").toLowerCase()]! : m !== null ? NUMBER[m[1]!.toLowerCase()]! : undefined, tail = l?.[4] ?? m?.[2] ?? u?.[2];
  const queue = [...(tail === undefined ? [] : [tail]), ...said.slice(at + 1)], takes: LibraryTake[] = [], one = l !== null && n === 1, exiled = l !== null && /^exile/i.test(l[1]!);
  let rest: LibraryLook["rest"] | undefined = m !== null ? "graveyard" : exiled ? "exile" : undefined, k = 0, left: string | undefined;
  const take = (t: LibraryTake): void => { takes.push(t); };
  const of = (f: readonly SubjectFilter[]): Pick<LibraryTake, "of"> => (f.length === 0 ? {} : { of: [...f] });
  for (; k < queue.length; k++) {
    const s = queue[k]!;
    let x: RegExpExecArray | null;
    if (takes.length === 0 && !one && u === null && (x = FIELD.exec(s)) !== null) {
      const f = cardClass(x[1]!), also = x[3] === undefined ? undefined : cardClass(x[3], chosen);
      if (f === undefined || (x[3] !== undefined && also === undefined)) return undefined;
      take({ ...of(f), n: 1, to: "battlefield", ...(x[2] === undefined ? {} : { tapped: true as const }) });
      rest ??= placeOf(x[4]);
      const y = also === undefined ? ELSE_HAND.exec(queue[k + 1] ?? "") : null;
      if (also !== undefined) take({ ...of(also), n: 1 }); else if (y !== null) { take({ n: 1, orElse: true }); rest ??= placeOf(y[1]); k++; }
    } else if (takes.length === 0 && !one && u === null && ANY.test(s)) { take({ of: [{ control: "you", token: null, type: "land" }], n: "all", to: "battlefield" }); take({ n: "all" }); rest = "bottom"; left = "other permanents put onto the battlefield"; } else if (takes.length === 0 && !one && u === null && (x = TAKE.exec(s)) !== null) {
      const f = cardClass(x[3] ?? x[6]!, chosen);
      if (f === undefined) return undefined;
      take({ ...of(f), n: most(x[1] ?? x[4]!) });
      rest ??= placeOf(x[7]);
    } else if (takes.length === 0 && !one && u === null && (x = SOME.exec(s)) !== null) { take({ n: NUMBER[x[1]!.toLowerCase()]! }); rest ??= placeOf(x[2]); }
    else if (takes.length === 0 && n === 3 && l !== null && SPREAD.test(s)) { take({ n: 1 }); take({ n: 1, to: "library" }); rest = "bottom"; }
    else if (takes.length === 0 && (one || u !== null) && (x = THAT.exec(s)) !== null) { take(u === null ? { n: 1 } : { ...of(until!), n: 1 }); rest ??= placeOf(x[1]) ?? (one ? "top" : undefined); }
    else if (takes.length === 0 && u !== null && ALL.test(s)) { take({ n: "all" }); rest = "graveyard"; }
    else if (takes.length === 0 && one && (x = IF_IT.exec(s)) !== null) {
      const f = cardClass(x[1]!, chosen), hand = x[2] !== undefined, y = OTHERWISE.exec(queue[k + 1] ?? "");
      if (f === undefined || f.length === 0 || (!hand && !land(f))) return undefined;
      take({ ...of(f), n: 1, ...(hand ? {} : { to: "battlefield" as const, ...(x[3] === undefined ? {} : { tapped: true as const }) }) });
      rest = "top";
      if (y !== null) { k++; if (/hand/i.test(y[1]!)) { if (hand) return undefined; take({ n: 1, orElse: true }); } else rest = placeOf(y[1]); }
    } else if (takes.length > 0 && rest === undefined && (x = REMAINS.exec(s)) !== null) rest = placeOf(x[1]);
    else break;
  }
  // Of cards exiled none but a land for the battlefield is read: one for the hand or to be played is another reader's.
  if (takes.length === 0 || rest === undefined || (exiled && (takes.length > 1 || takes[0]!.to !== "battlefield"))) return undefined;
  if (exiled && FREE_CASTS.test(queue[k] ?? "")) { left = "free casts of the exiled cards"; k++; }
  return { ...(left === undefined ? {} : { left }), look: { ...(until === undefined ? { n: n! } : { until }), how: m !== null ? "mill" : exiled ? "exile" : l !== null && /^look/i.test(l[1]!) ? "look" : "reveal", takes, rest }, end: at + 1 + k - (tail === undefined ? 0 : 1) };
}

const SEARCH = re(`(you may )?search your library for (?:an?|up to (two|three)) ((?:.+? )?cards?${WITH})(?:, reveal ${IT})?, (?:put ${IT} into your hand, then shuffle|(then shuffle and put that card on top))`);
/** The search, and its steps each optional where it is ours to make. */
function searchOf(said: string, chosen: boolean): Step[] | undefined {
  const m = SEARCH.exec(said);
  if (m === null) return undefined;
  const f = cardClass(m[3]!, chosen), n = m[2] === undefined ? undefined : NUMBER[m[2].toLowerCase()]!, may = m[1] === undefined ? {} : { may: true as const }, top = m[4] !== undefined;
  // One filter, for a search has one; and several cards only of the lands. CEILING: "a Knight or legendary artifact card", two filters, is not read as a search. Measured 2026-12-31 over the 277 decks: 2 slots (Moonsilver Key, Search for Glory), and both have other words that are not read.
  if (f === undefined || f.length > 1 || (n !== undefined && (top || !land(f)))) return undefined;
  const object = f[0] ?? { control: "you" as const, token: null };
  const find: Step = { op: "search", ...may, object, to: top ? "library" : "hand", ...(n === undefined ? {} : { upTo: true as const, amount: { fixed: n } }) }, reveal: Step[] = /, reveal /i.test(said) ? [{ op: "reveal", ...may }] : [], shuffle: Step = { op: "shuffle", ...may };
  return top ? [find, ...reveal, shuffle, { op: "put", ...may, to: "library", position: "top" }] : [find, ...reveal, { op: "put", ...may, to: "hand" }, shuffle];
}

/** A type chosen for nothing that is read here is asked for by something that is not. */
export const usesType = (steps: readonly Step[]): boolean => JSON.stringify(steps).includes('"chosenType":true');
const HEADER = /^(?:when|whenever|at) [^,]*, /i;
/** The reading of the clause `text`, or undefined. `plain`: the clause in words the residue check reads, under the header it printed, with a card drawn in place of what is read here; `as`: the steps those words are. `chosen`: a creature type was chosen as the permanent entered; `names`: the card's own, for a spell that exiles itself. */
export function libraryTakeOf(text: string, kind: "spell" | "activated" | "triggered", chosen = false, names: readonly string[] = []): (Pick<CountedReading, "steps" | "beside" | "exiled"> & { plain: string; as: Step[] }) | undefined {
  const t = text.trim(), head = kind === "triggered" ? HEADER.exec(t)?.[0] : "";
  if (head === undefined || !t.endsWith(".")) return undefined;
  const said = t.slice(head.length, -1).split(". "), steps: Step[] = [], as: Step[] = [], words: string[] = [];
  let read = false, left: string | undefined, exiled = false;
  const now = CHOOSES.test(said[0]!), typed = chosen || now;
  for (let i = now ? 1 : 0; i < said.length;) {
    const other = beside(said[i]!), found = other === undefined && !read ? searchOf(said[i]!, typed) : undefined, look = other === undefined && !read && found === undefined ? lookAt(said, i, typed) : undefined;
    if (other !== undefined) { steps.push(other); as.push(other); words.push(said[i]!); i++; continue; }
    if (kind === "spell" && read && i === said.length - 1 && names.some((n) => n !== "" && said[i] === `Exile ${n}`)) { exiled = true; break; }
    if (found === undefined && look === undefined) return undefined;
    read = true;
    steps.push(...(found ?? [{ op: "put" as const, from: "library" as const, to: "hand" as const, look: look!.look }]));
    as.push({ op: "draw", amount: { fixed: 1 } });
    words.push("draw a card");
    i = look === undefined ? i + 1 : look.end;
    left = look?.left;
  }
  return read && (!now || usesType(steps)) ? { steps, ...(left === undefined ? {} : { beside: [left] }), ...(exiled ? { exiled: true as const } : {}), plain: `${head}${words.join(". ")}.`, as } : undefined;
}
