/** Free text from a canonical clause into the structured SubjectFilter the engine matches on.
 *
 *  This is the load-bearing part of derivation: if `control` and `type` cannot be recovered, no
 *  edge forms and the compass suite goes red for reasons unrelated to the rest of the layer. */
import type { Control, StatPredicate, SubjectFilter } from "../schema.js";
import { KEYWORD_ABILITIES, SPELL_SUBTYPES, SUBTYPES } from "./subtypes.js";

/** Card types the engine reasons about, plus the pseudo-types the matcher expands set-wise. */
export const TYPES = [
  "creature", "artifact", "enchantment", "land", "instant", "sorcery", "planeswalker",
  "battle", "permanent", "spell", "token", "card",
] as const;

/** Where a COUNT begins. Everything after it describes HOW MANY, not who acts.
 *
 *  "Create a Junk token FOR EACH OPPONENT you attacked" makes the tokens YOURS; the opponents are
 *  the multiplier. `parseControl` matched the nearest player and handed the tokens to the opponent,
 *  so the card supplied nothing to its own deck's token payoffs — the opposite of what it does.
 *  Same family as C6, one layer along, and it is the second half of roadmap I2. */
export const COUNT_PHRASE = /\b(?:for each\b|where [xyz] is\b|equal to the (?:number|total)\b|times the (?:number|total)\b|than (?:or equal to )?the (?:number|total) of\b|than target [a-z]+'s (?:power|toughness|mana value)\b)/i;

/** "YOU" / "YOUR" IN A CONDITION ON THE OBJECT IS NOT WHO CONTROLS IT (#1295). Premature Burial's "target nonblack creature
 *  that entered SINCE YOUR LAST TURN ENDED" and Blazing Hope's "power greater than or equal to YOUR LIFE TOTAL" are
 *  opponent-facing removal, and the possessive read `you`. A time or a number named in a relative clause says nothing
 *  about the target's controller. Cut before `parseControl` looks for a possessive.
 *  CEILING: only these two shapes. "during your main phase" / "until your next turn" are the same defect (Reckless Velocitaur's
 *  Vehicle, Wrenn and Realmbreaker's speed gain read `you` off them) but removing them moved 10 cards no removal reads, with no
 *  consumer to measure them against; left as they were. */
const NOT_A_CONTROLLER = /\bsince\s+your\s+(?:(?:last|previous|most recent)\s+)?turn(?:\s+(?:ended|began))?\b|\b(?:to|than)\s+your\s+life total\b/gi;
/** "OF YOUR CHOICE" NAMES THE CHOOSER, NOT THE CONTROLLER (#1549): Extinction's "all creatures of the creature type of your choice" and Wash Out's "all permanents of the color of your choice" read control `you` and the derived boardWipe rule (a mass of your own never counts) missed them. A literal-space pattern: oracle text is single-spaced. */
const OF_YOUR_CHOICE = /\bof your choice\b/gi;
/** ...but only when a PERMANENT class heads the phrase: "a color of your choice" (Nyx Lotus' mana) and "the pile of your choice" (Boneyard Parley's "put all cards from the pile ... under your control") name a choice that is not a permanent, and their `you` was right.
 *  CEILING: those two stay `you`, as before; a choice of cards ("a card of your choice") is not stripped either. */
const PERMANENT_NOUN = /\b(?:creature|permanent|artifact|enchantment|land|planeswalker|battle)s?\b/;
/** WHAT THE OBJECT'S OWN WORDS SAY ABOUT WHO CONTROLS IT, when the control words are absent (#1295): a creature "attacking you" is an
 *  opponent's (nothing attacks its own controller), and a creature "that crewed it" or "that saddled it" is yours (only you tap your own
 *  creatures to crew your Vehicle). Not in `parseControl`: the filter grammar reads these phrases as `control: any` beside a `combatWith`
 *  or `history` it models, and agreement with it is what `phrase-diff-triage` ratchets -- so this is read by the EMIT path alone
 *  (`actionEmits`), where `any` would otherwise become the targeted-removal default `opp` (Getaway Car's creature, yours) or stay a wildcard.
 *  NOT when the object is a TOKEN or a copy that merely names the attacker ("create a token that's blocking target creature attacking
 *  you", Flash Foliage, Mirror Match): the head noun is the thing created, and it is yours. */
const ATTACKS_YOU_HERE = /\b(?:attacking|attacked|attacks)\s+you\b/;
const MAKES_A_TOKEN = /\btokens?\b|\bcop(?:y|ies)\b/;
const CREWED_IT = /\b(?:crewed|saddled)\s+(?:it|this)\b/;
export function controlFromRelation(object: string): Control | undefined {
  const t = object.toLowerCase();
  if (MAKES_A_TOKEN.test(t)) return undefined;
  if (ATTACKS_YOU_HERE.test(t)) return "opp";
  if (CREWED_IT.test(t)) return "you";
  return undefined;
}

/** WHO OWNS IT, "you own" (#1295). Become Anonymous's "target nontoken creature you own" has no "you control", so its control
 *  read `any` and the targeted-removal default then said `opp`: an opponent's permanent, which it is not. This records the
 *  OWNER and leaves `control` as parsed -- a card you own may be controlled by anyone, and a count ("cards you own in exile") is
 *  not a control claim -- except where the words say it: "you own and control" and "you own or control" are yours, "you own but
 *  don't control" is an opponent's. `derive.ts` reads the owner where it defaults a removal's control. */
function parseOwnership(t: string): { owner?: "you" | "opp"; control?: Control } | undefined {
  if (/\byou own but (?:don'?t|do not) control\b/.test(t)) return { owner: "you", control: "opp" };
  if (/\byou control but (?:don'?t|do not) own\b/.test(t)) return { owner: "opp", control: "you" };
  if (/\byou (?:both )?own and control\b/.test(t)) return { owner: "you", control: "you" };
  if (/\byou own or control\b/.test(t)) return { control: "you" };
  if (/\byou own\b/.test(t)) return { owner: "you" };
  return undefined;
}

/** THE OPPONENT AN ATTACKER ATTACKS IS THE DEFENDER, NOT ITS CONTROLLER (#1427 review): "creatures attacking one of your opponents" (Garruk, Curse Breaker; 6 stored
 *  subjects) are any player's attackers. Cut before `parseControl` reads "your opponents" as the controller. CEILING: only "attacking" + an opponent phrase. */
const ATTACKED_OPPONENT = /\battacking\s+(?:(?:one|each|any|a|an) of )?(?:your opponents?|an opponent|each opponent|target opponent)\b/gi;

/** A CHOOSER NAMED IN THE OBJECT IS NOT THE CONTROLLER OF WHAT IT CHOOSES (#1713): "the two cards chosen by an opponent" (Realms Uncharted, put into YOUR graveyard), "one of those cards chosen by an opponent" (Emergent Ultimatum, Ecological
 *  Appreciation: shuffled into YOUR library), "the pile an opponent chose" (Hostile Negotiations). The player picks; the card keeps whoever has it. Cut before `parseControl` reads "opponent" as the
 *  controller. "chosen by" takes a player phrase only: "chosen by you", "chosen by their controller" never matched. CEILING: the two phrase shapes ("chosen/picked/selected by <player>" and "<player> chose/picked/selected") only; a chooser worded any other way still reads as the controller. */
const CHOOSER_PLAYER = String.raw`(?:(?:an?|each|any|target|that|the|your|their)\s+)?(?:other\s+)?(?:opponents?|players?)`;
const CHOSEN_BY_PLAYER = new RegExp(String.raw`\b(?:chosen|picked|selected) by ${CHOOSER_PLAYER}\b|(?<=\b(?:card|cards|creature|creatures|permanent|permanents|pile|piles|land|lands|spell|spells|one|ones|them|those) )${CHOOSER_PLAYER} (?:chose|picked|selected)\b`, "g");

function parseControl(t: string): Control {
  // A PLAYER NAMED ONLY INSIDE A COUNT IS NOT THE ACTOR. Cut there first, so the branches below read
  // the sentence's HEAD. A subject that really is opponent-facing keeps its cue, because that cue
  // sits BEFORE the count: "each opponent loses 1 life for each creature you control" still reads
  // `opp`, and "creatures your opponents control" has no count at all.
  //
  // WHAT IS LEFT WHEN THE HEAD NAMES NOBODY IS `any`, NOT `you` — this function does not get to
  // guess. `CONTROLLER_DEFAULT` in `emits.ts` then settles the verbs the rules pin to the
  // controller, which is where "you draw" and "you create" (CR 111.2) actually come from.
  const head = t.split(COUNT_PHRASE)[0];
  if (head.trim().length > 0) t = head;
  // Negation first: "you don't control" must not fall through to the "you control" branch below.
  if (/\byou (?:don'?t|do not|don’t) control\b/.test(t)) return "opp";
  if (PERMANENT_NOUN.test(t)) t = t.replace(OF_YOUR_CHOICE, " ");
  t = t.replace(NOT_A_CONTROLLER, " ").replace(ATTACKED_OPPONENT, "attacking").replace(CHOSEN_BY_PLAYER, " ");
  // COMBAT NAMES THE OPPONENT WITHOUT SAYING "OPPONENT". Measured over the derived corpus: 12 clause
  // actions say "defending player" and all 12 mean an opponent (11 sit on an `attacks` trigger the
  // card's controller owns; the 12th, Elturel Survivors, is a characteristic-defining "+X/+0 where X
  // is the number of lands defending player controls" on an attacker). "attacking player" appears
  // once, on an opponent's `attacks` trigger, and also means an opponent.
  //
  // This is ORDERED BEFORE the "your" branch on purpose: Midnight Crusader Shuttle's "creature of
  // your choice that defending player controls" carries both words, and the creature is the
  // DEFENDING player's. Falling through to "you" there would invert the fact rather than lose it.
  //
  // Unrecognised control is not neutral. `matcher/subject.ts:39` skips the control check whenever
  // either side is `any`, so a phrase this function cannot read becomes a PERMISSION: Mjölnir, Storm
  // Hammer's "tap target creature defending player controls" satisfied Hawkeye, Master Marksman's
  // "whenever Hawkeye becomes tapped". "that player controls" is deliberately NOT here -- it names an
  // antecedent, not a role, and 12 corpus actions carry it across five different trigger shapes.
  if (/\bdefending player\b|\battacking player\b/.test(t)) return "opp";
  if (/\byour opponents?\b|\bopponent'?s?\b|\beach opponent\b|\btarget opponent\b/.test(t)) return "opp";
  if (/\byou control\b|\byour\b|^you$/.test(t)) return "you";
  return "any";
}

/** "a card or token", "a creature card or creature token", "tokens or cards": CARDS joined to TOKENS by "or" is either (#1499). One adjective/noun word is allowed before the second noun. */
// CEILING: only "card(s) or|and/or [one word] token(s)" and its mirror are read here. A comma list ("a land card, creature card, or token"),
// two words before the second noun ("a creature token or a creature card"), plain "and" ("each token and card") and "a nontoken creature card
// or token" still read token true (or false), while grammar/filter.ts reads them per alternative as null -- none is in the corpus today (#1499).
const CARD_OR_TOKEN = /\bcards? (?:or|and\/or) (?:\w+ )?tokens?\b|\btokens? (?:or|and\/or) (?:\w+ )?cards?\b/;

function parseToken(t: string): boolean | null {
  if (/\bnontoken\b|\b(?:isn'?t|is not|isn’t) a token\b/.test(t)) return false;
  if (CARD_OR_TOKEN.test(t)) return null;
  if (/\btokens?\b/.test(t)) return true;
  return null;
}

/** The eight real card types, and what the two umbrella nouns denote. These MIRROR matcher's
 *  `ALL_CARD_TYPES` and `PSEUDO_TYPE_SETS`; they are restated rather than imported because matcher
 *  depends on tagger and not the other way round. `hierarchy.test.ts` asserts the two agree, so the
 *  copy cannot rot silently. */
export const CARD_TYPES = [
  "creature", "artifact", "enchantment", "instant", "sorcery", "planeswalker", "land", "battle",
] as const;
export const UMBRELLA_TYPES: Record<string, readonly string[]> = {
  permanent: ["creature", "artifact", "enchantment", "planeswalker", "land", "battle"],
  spell: ["creature", "artifact", "enchantment", "planeswalker", "instant", "sorcery", "battle"],
};

/** Card types the text NEGATES ("noncreature spell", "nonland permanent"). Only real card types
 *  count: "nontoken" is a token state that `parseToken` already carries, and "nonbasic"/"nonlegendary"
 *  are supertypes the engine has no filter for. */
function negatedTypes(t: string): { negated: string[]; plural: boolean } {
  const negated: string[] = [];
  let plural = false;
  for (const ty of CARD_TYPES) {
    if (new RegExp(`\\bnon-?${ty}s\\b`).test(t)) { negated.push(ty); plural = true; }
    else if (new RegExp(`\\bnon-?${ty}\\b`).test(t)) negated.push(ty);
  }
  return { negated, plural };
}

/** Two real card types written as a COMPOUND NOUN — "artifact creature", "enchantment creature",
 *  "artifact land". The card must be BOTH.
 *
 *  `type` cannot say this: an array there means OR, because that is what "target artifact or
 *  enchantment" needs. So "other artifact creatures you control" derived `["creature","artifact"]`
 *  and Sol Ring satisfied Master of Etherium's anthem, while Goreclaw — a plain Bear — satisfied
 *  Weaver of Harmony's ENCHANTMENT-creature anthem. Exactly the gap `notType` fills for negation,
 *  seen from the other side.
 *
 *  Only the eight real card types take part. The umbrellas are excluded deliberately: "creature
 *  spell" is a creature, and requiring a card to be both a creature AND a `spell` would fail every
 *  producer, since a creature's expanded type set contains `creature` and not `spell`. */
// A RUN OF TWO OR THREE card types ("enchantment artifact creature": Hammer of Purphoros's Golem, #1822); the third is optional so the match stays linear.
const COMPOUND_TYPE = new RegExp(
  `\\b(${CARD_TYPES.join("|")})\\s+(${CARD_TYPES.join("|")})(?:\\s+(${CARD_TYPES.join("|")}))?s?\\b`,
  "i",
);

/** A COPY TOKEN THAT GAINS A TYPE IS BOTH (#1385). "create a token that's a copy of target artifact you control, except it's a 1/1
 *  Soldier creature IN ADDITION TO ITS OTHER TYPES" (Urza, Prince of Kroog) is an artifact AND a creature, and "...a copy of target
 *  artifact or creature, except it's an artifact in addition" (Molten Duplication) is at least the listed types together: the list
 *  `type` carries is a sweep of the words, which reads as either. Stamped on the TOKEN only -- on a target ("target land becomes an
 *  artifact in addition to its other types") the list is the OR of what may be chosen, and a result that "loses all other card types"
 *  (Espers to Magicite) is not an addition. The strict reading never forms a false edge against a negating consumer. CEILING: the copy
 *  of "artifact or creature" is stamped as both although only the added type is certain -- a missing edge, never a false one. */
function conferredTypes(t: string, out: SubjectFilter): string[] | undefined {
  if (out.token !== true || !Array.isArray(out.type) || !/\bin addition to (?:its|their) other types\b/.test(t)) return undefined;
  const cards = out.type.filter((x) => (CARD_TYPES as readonly string[]).includes(x)).sort();
  return cards.length >= 2 ? cards : undefined;
}

/** A COPY TOKEN THAT "LOSES ALL OTHER CARD TYPES" IS ONLY WHAT IT GAINS (#1385 review). "...a copy of that card, except it's an artifact and it
 *  loses all other card types" (Espers to Magicite) and "...it's a Food artifact ... and it loses all other card types" (Shelob) are artifacts and
 *  nothing else; the sweep also read the copied creature. The conferred types are the card types between "except" and "loses". */
function lostOtherTypes(t: string, out: SubjectFilter): string | string[] | undefined {
  if (out.token !== true || !Array.isArray(out.type)) return undefined;
  const m = /\bexcept\s+(?:it|they)(?:'s|'re|\s+is|\s+are)\b(.*?)\bloses?\s+all\s+other\s+card\s+types\b/.exec(t);
  if (!m) return undefined;
  const kept = out.type.filter((x) => (CARD_TYPES as readonly string[]).includes(x) && new RegExp(`\\b${x}s?\\b`).test(m[1]!));
  return kept.length === 0 ? undefined : kept.length === 1 ? kept[0] : kept;
}

/** A COPY OF A CREATURE IS A CREATURE (#1385 review). "a token that's a copy of each creature attacking you or a planeswalker you control" (Mirror Match) is swept to
 *  [creature, planeswalker], and read as an OR the token is a planeswalker. The copied thing is the head noun phrase after "copy of", up to what qualifies it
 *  ("attacking", "you control", "that", "except"); when that names the type `creature` and no other, the token is a creature. An added type is `allTypes`
 *  (left alone), and "an artifact or creature" names two, so it stays the OR it is. */
function copiedHeadTypes(t: string): string[] | undefined {
  return copiedHead(t)?.types;
}

/** The copied head's card types, the head itself and whether the words after "copy of" say "you control". */
function copiedHead(t: string): { types: string[]; head: string; yours: boolean; excludesCreature: boolean } | undefined {
  const m = /\bcop(?:y|ies)\s+of\b/.exec(t);
  if (!m) return undefined;
  const rest = t.slice(m.index + m[0].length);
  // The head ends at a QUALIFIER or a following clause, never at a list separator: "a copy of target creature, artifact, or planeswalker" and "creature and/or
  // artifact" are lists of what may be copied. "and" ends it only when a clause follows ("and that's blocking"), a comma only before a clause word.
  const head = rest.split(/\b(?:attacking|blocking|you|your|an?\s+opponent|with|from|exiled|except|which|who)\b|\band\s+(?:that|it|they|those|attach)\b|\bthat(?:'s|\s+(?:is|are|was|were|has|have|can|would))|,\s*(?:except|tapped|that|which|who|with|then|and\s+(?:that|it|they))\b/i)[0]!;
  // "non-creature" / "noncreature" EXCLUDES creature: the hyphen would otherwise leave a word boundary before "creature" and name it.
  const excludesCreature = /\bnon-?creature\b/.test(head);
  const named = head.replace(/\bnon-?creature\b/g, " ");
  const types = [...CARD_TYPES, "permanent"].filter((x) => new RegExp(`\\b${x}s?\\b`).test(named));
  return { types, head, excludesCreature, yours: /\byou control\b/.test(rest.split(/\bexcept\b/)[0]!) };
}

function copiedCreature(t: string, out: SubjectFilter): string | undefined {
  if (out.token !== true || !Array.isArray(out.type) || (out.allTypes?.length ?? 0) > 0) return undefined;
  const named = copiedHeadTypes(t)?.filter((x) => x !== "permanent");
  return named?.length === 1 && named[0] === "creature" ? "creature" : undefined;
}

/** A TOKEN COPY OF A TARGET IS AIMED AT WHAT IT COPIES, NOT AT WHAT IT BECOMES (#1365). The subject describes the TOKEN, so "a token that's a copy of target land, except it's a 3/3 creature in addition"
 *  (Rebuild the City) is a creature that is `scope: target`, and `spellTargeting` read a creature target off the token's own type. The target is judged from the COPIED HEAD: the scope stays when
 *  the head can be a creature you control (#713) -- it names creature (Ember Island Production, Aggressive Biomancy, Saheeli's Artistry, Molten Duplication), or names permanent with no creature
 *  exclusion AND says "you control" (Applied Geometry: "target non-Aura permanent you control") -- and is left off otherwise: only non-creature types ("target land", "target artifact" Schema Thief,
 *  "target noncreature artifact" Mishra, "target noncreature permanent" Astral Dragon) or a bare "target permanent" with no "you control" (Will of the Temur: #713 counts a target that is not
 *  yours only when the effect helps it, and a token-generation does not). A head naming no type at all ("that card", "target token": `token` is not a card type) is not judged and keeps the scope.
 *  CEILING: `parseSubject` sets no `copyOf` (the grammar's rows carry it: Replication Technique, Mythos of Illuna), so a copy of a target land no longer states what it targets; nothing reads a
 *  token-generation's target but `spellTargeting`. Upgrade path: set `copyOf` here and have `spellTargeting` read it instead of the token's own type. */
function copiesNonCreatureTarget(t: string, out: SubjectFilter): boolean {
  if (out.token !== true) return false;
  const h = copiedHead(t);
  if (h === undefined || h.types.length === 0) return false;
  if (h.types.includes("creature")) return false;
  return !(h.types.includes("permanent") && !h.excludesCreature && h.yours);
}

function compoundTypes(t: string): string[] | undefined {
  const m = t.match(COMPOUND_TYPE);
  if (!m) return undefined;
  const run = [...new Set([m[1], m[2], m[3]].filter((x): x is string => x !== undefined).map((x) => x.toLowerCase()))];
  return run.length < 2 ? undefined : run;
}

/** The concrete card types a group of umbrella nouns denotes TOGETHER — their intersection.
 *
 *  "Permanent spell" is a spell that is ALSO a permanent, so the two words narrow one another. They
 *  did not: neither is concrete, so the umbrella-dropping rule below left both in place, and a
 *  `type` array is an OR downstream. `expandTypes(["permanent","spell"])` is therefore the UNION of
 *  the two member sets — every card type there is — and Defiler of Flesh's "whenever you cast a
 *  black permanent spell" was fed by every black instant in its deck.
 *
 *  Resolved to concrete types for exactly the reason the negation path resolves to them: the tokens
 *  are ORed downstream, so the intersection has to be computed here or not at all. Undefined when no
 *  umbrella is present; a SINGLE umbrella is left to the caller, which keeps the word itself. */
function umbrellaIntersection(found: readonly string[]): string[] | undefined {
  const [first, ...rest] = found.filter((f) => UMBRELLA_TYPES[f]);
  if (first === undefined) return undefined;
  // Filtered from the FIRST umbrella's own list rather than from CARD_TYPES, so a single umbrella
  // returns its member set in exactly the order it already had. The types are a set and order means
  // nothing to matching, but it means something to `themeSubjectKey`, which joins them into a tag —
  // reordering would churn theme keys and panel claim identities for no gain.
  return [...UMBRELLA_TYPES[first]!].filter((ty) => rest.every((u) => UMBRELLA_TYPES[u]!.includes(ty)));
}

function parseTypes(
  t: string, spared: readonly string[] = [],
): { type?: string | string[]; notType?: string[]; umbrella?: string; plural: boolean } {
  const found: string[] = [];
  let plural = false;
  // A GRANTED ABILITY IS NOT THE SUBJECT'S CLASS (#1385). Type words inside the quoted ability of a TOKEN description
  // ("a 2/2 Human Knight creature token with \"... as long as an ARTIFACT entered ...\"", "an Equipment artifact token with
  // \"EQUIPPED CREATURE gets +1/+0\"") were swept into `type`, so the Prydwen's Knight read as an artifact creature and every
  // Equipment token as a creature. Quoted text is cut before any sweep -- only after the word "token", since an emblem's quoted text IS its subject (Kaito's
  // Ninjas); a quoted NAME stays.
  // `parseSubject` cuts the quoted ability before ANY field is read (#1387); this one stays for direct callers and the clause-less shape.
  // "cards exiled WITH THIS ARTIFACT" names the card that exiled them (Dino DNA, Death in Heaven), not a class of the subject.
  // ...but only when another type word is left to name the subject: "land cards exiled with this enchantment" is a land, while a phrase with
  // nothing else ("the cards exiled with this artifact") keeps its sweep rather than become typeless and match everything.
  const sweep = (head: string): void => {
    found.length = 0;
    for (const ty of TYPES) {
      // "token" and "card" are not card types on their own; they only qualify another noun.
      if (ty === "token" || ty === "card") continue;
      if (new RegExp(`\\b${ty}s\\b`).test(t)) plural = true;
      if (new RegExp(`\\b${ty}s\\b`).test(head) || new RegExp(`\\b${ty}\\b`).test(head)) found.push(ty);
    }
  };
  const quoteCut = stripTokenAbility(t);
  sweep(quoteCut.replace(EXILED_WITH_SELF, " "));
  if (found.length === 0) sweep(quoteCut);

  const { negated: written, plural: negPlural } = negatedTypes(t);
  // The types an "except for" list spares (#1582) are negated the same way "nonartifact, nonland" would be.
  const negated = spared.length ? [...written, ...spared.filter((x) => !written.includes(x))] : written;
  const { negationApplied, ...r } = resolveTypes(found, negated);
  if (negationApplied) return { ...r, plural: plural || negPlural };
  if (r.type === undefined) return { plural: /\bopponents\b|\bplayers\b/.test(t) };
  return { ...r, plural };
}

/** THE TYPE WORDS A SUBJECT NAMED, RESOLVED TO WHAT THE MATCHER TESTS. `found` is in `TYPES` order,
 *  `negated` in `CARD_TYPES` order. Shared with the filter grammar (#896 task 2), which finds the
 *  words by parsing rather than by sweeping the string, so the two cannot drift on what the words
 *  MEAN. `negationApplied` says the negation branch answered, which decides the plural rule above. */
export function resolveTypes(
  found: readonly string[], negated: readonly string[],
): { type?: string | string[]; notType?: string[]; umbrella?: string; negationApplied: boolean } {
  // A negation is resolved to the concrete types it LEAVES, rather than emitted as a `noncreature`
  // token, because matcher's `expandTypes` UNIONS a subject's type tokens: ["permanent","nonland"]
  // would union to every card type and read wider than either word alone. Subtraction here gives the
  // intersection the text actually states.
  //
  // Without it "noncreature spell" collapsed to the bare umbrella `spell`, which expands to every
  // nonland type INCLUDING creature -- so Mystic Remora and Saruman drew an edge from every creature
  // spell in the deck, the exact opposite of what they say. 197 mentions across 185 corpus cards.
  if (negated.length > 0) {
    const concrete = found.filter((f) => !UMBRELLA_TYPES[f]);
    // Every umbrella present narrows the base, not just the first one found: "nonland permanent
    // spell" is the permanents that are spells, minus lands.
    const base = concrete.length > 0 ? concrete : [...(umbrellaIntersection(found) ?? CARD_TYPES)];
    const kept = base.filter((ty) => !negated.includes(ty));
    if (kept.length > 0) {
      // The negation is recorded even when it REMOVED nothing from the base: "nonartifact creature"
      // is `{type: creature, notType: [artifact]}`. It was dropped on the reasoning that the matcher
      // could not apply it, and that went stale five hours after it was written: 8cdb0d7b made the
      // matcher treat a `notType` as an EXCLUSION (matcher/subject.ts, abstaining only for an
      // umbrella producer type), so an artifact creature no longer feeds "destroy all nonartifact
      // creatures" (Phyrexian Scriptures). Dropping it read wider than the text (#1383).
      return {
        type: kept.length === 1 ? kept[0] : kept,
        notType: [...negated],
        negationApplied: true,
      };
    }
  }

  if (found.length === 0) return { negationApplied: false };
  // "spell" and "permanent" are umbrella nouns, not constraints -- matcher's PSEUDO_TYPE_SETS
  // expands "spell" to every non-land type, so "instant or sorcery spell" collecting all three
  // words made every nonland card match. Drop the umbrella word once a concrete type narrows it,
  // the same move already made for "token"/"card" above; keep it only when it's all there is.
  const concrete = found.filter((f) => f !== "spell" && f !== "permanent");
  if (concrete.length === 0 && found.length > 1) {
    // Only umbrellas, and more than one of them: they narrow each other. Intersected here because
    // the tokens are ORed downstream, and the umbrella recorded alongside so the tag keeps its name
    // instead of reading as one arbitrary member of the resolved list.
    const kept = umbrellaIntersection(found);
    if (kept && kept.length > 0) {
      return { type: kept.length === 1 ? kept[0] : kept, umbrella: found.find((f) => UMBRELLA_TYPES[f]), negationApplied: false };
    }
  }
  // A lone umbrella stands for itself: "target spell" really is every nonland type.
  const kept = concrete.length > 0 ? concrete : found;
  return { type: kept.length === 1 ? kept[0] : [...kept], negationApplied: false };
}

/** The singular forms to try for a word as written. The vocabulary is closed, so the first hit is
 *  the answer and no ambiguity survives: "elves" reaches "elf" only via the -ves rule, "zombies"
 *  reaches "zombie" by dropping the s before -ies is ever tried, and "merfolk" is its own plural. */
export function singulars(w: string): string[] {
  const out = [w];
  if (w.endsWith("s")) out.push(w.slice(0, -1));
  if (w.endsWith("ies")) out.push(`${w.slice(0, -3)}y`);
  if (w.endsWith("ves")) out.push(`${w.slice(0, -3)}f`, `${w.slice(0, -3)}fe`);
  if (w.endsWith("es")) out.push(w.slice(0, -2));
  return out;
}

const SPELL_NOUN = /\b(?:spells?|instants?|sorcer(?:y|ies)|cards?)\b/;

/** Subtypes named in the object text. `namesItsTargets` (derive.ts) accepts a static effect only
 *  when it names a type OR a subtype, and this half was dead — a kindred anthem ("Zombies you
 *  control get +1/+1") named neither, so its subject was dropped and it formed no edge with any
 *  Zombie in the deck. Matching is against the closed SUBTYPES list rather than a head-noun guess,
 *  because edges.ts matches this value against another card's real type line: a wrong subtype does
 *  not widen the edge, it deletes it. */
function parseSubtypes(t: string): { subtype?: string | string[]; plural: boolean } {
  const found: string[] = [];
  let plural = false;
  // A SPELL SUBTYPE COUNTS ONLY BESIDE A SPELL NOUN. "an Adventure instant or sorcery spell"
  // (Lucky Clover), "a Spirit or Arcane spell", "a Lesson card" are typal; "lesson", "trap" and
  // "omen" anywhere else are English. Without this Clover derived a bare `cast:instant` and claimed
  // every instant in the deck (2026-09-05).
  const spellNoun = SPELL_NOUN.test(t);
  for (const w of t.match(/[a-z'-]+/g) ?? []) {
    for (const s of singulars(w)) {
      if (!SUBTYPES.has(s) && !(spellNoun && SPELL_SUBTYPES.has(s))) continue;
      if (!found.includes(s)) found.push(s);
      if (s !== w) plural = true;
      break;
    }
  }
  return { subtype: found.length === 1 ? found[0] : found.length ? found : undefined, plural };
}

/** SUBTYPES the text NEGATED — "target non-Dragon creature card", "each non-Zombie creature".
 *
 *  Safe to read off the same word list because `parseSubtypes` tokenises on `[a-z'-]+`, so
 *  "non-dragon" arrives as ONE token and never joins the positive list: there is no risk of a card
 *  demanding a Dragon and excluding one at the same time.
 *
 *  Measured 2026-08-20: **65 distinct subtypes are negated across 247 corpus cards**, 14 in the
 *  derived corpus. Both spellings appear, so the hyphen is optional, and the word is singularised
 *  exactly as the positive parse does ("non-Zombies"). */
function parseNotSubtypes(t: string): string[] | undefined {
  const found: string[] = [];
  for (const m of t.matchAll(/\bnon-?([a-z']+)\b/g)) {
    for (const s of singulars(m[1])) {
      if (!SUBTYPES.has(s)) continue;
      if (!found.includes(s)) found.push(s);
      break;
    }
  }
  return found.length ? found : undefined;
}

/** "the chosen creatures", "chosen artifacts or lands": a determiner "chosen" before the noun, not "chosen type" / "chosen color"; "each creature chosen this way" (Call to the Void, Druid of Purification, Grenzo's Rebuttal, The Horus Heresy).
 *  NOT "all land cards chosen this way" (Hew the Entwood: any number of the cards), "permanents chosen this way" (Mist of Stagnation) or "a type chosen this way" (Patriarch's Bidding), which keep the mass they read before. */
const CHOSEN_SET = /^(?:the |each of the )?chosen\s+(?!type\b|colou?r\b|target\b|name\b|player\b|opponent\b|card name\b)|^each [a-z ]{1,40}? chosen this way\b/;
/** ...but a COMPLEMENT of a choice is the mass, not the choice: "creatures not chosen this way" (Consuming Tide, The Eternal Wanderer), "creatures not chosen by their controller" (Divine Reckoning), "all creatures except creatures chosen this way" (Unstable Glyphbridge),
 *  "creatures that aren't of a type chosen this way" (Harsh Mercy), "creatures other than Zenos and the chosen creature". Read as the chosen set they lost their board wipe (#1557 first measure: 12 true wipes).
 *  NOT a class narrowed by a choice ("creatures that aren't of the chosen type": `chosenType`), nor "the chosen direction". */
const NOT_WORD = /\b(?:not|aren'?t|isn'?t|don'?t|weren'?t|except|other than|besides|but)\b/g;
/** Linear: find each negation word, then the first "chosen" within 80 characters of it (no full stop between), and read what follows it by string tests. */
function notChosen(t: string): boolean {
  for (const m of t.matchAll(NOT_WORD)) {
    const from = m.index! + m[0].length;
    const dot = t.indexOf(".", from);
    const window = t.slice(from, Math.min(t.length, from + 80, dot < 0 ? t.length : dot));
    let at = window.indexOf("chosen");
    while (at >= 0) {
      const before = at === 0 ? " " : window[at - 1]!;
      const after = window.slice(at + 6);
      if (!/\w/.test(before) && (after === "" || !/\w/.test(after[0]!))) {
        let rest = after.trimStart();
        if (rest.startsWith("creature ")) rest = rest.slice(9).trimStart();
        if (!/^(?:type|colou?r|direction)\b/.test(rest)) return true;
      }
      at = window.indexOf("chosen", at + 1);
    }
  }
  return false;
}

/** "all but" / "other than (up to) the three chosen": everything except a number the players keep (#1557: Razia's Purification, Mount Doom). */
const ALL_BUT = /\ball but that many\b|\bother than (?:up to )?(?:the |one |a )?(?:\w+ )?chosen\b/;
/** "a permanent of each permanent type each opponent controls, and the rest" (Liliana, Dreadhorde General): the spared are named, the rest is the class.
 *  ("each permanent unless it's colorless ..." (Selective Obliteration) is cut off the object before it gets here; `selectionFromText` reads it off the clause.) */
const SPARED = /\band the rest\b/;
/** A NUMBER OF THEM, PICKED BY A PLAYER, not the class: "two permanents of their choice" (Earth-Cult Elemental, Greater Harvester, Nicol Bolas), "half the permanents they control of their choice" (Pox Plague, Curse of the Cabal),
 *  "that many permanents of their choice" (Archfiend of Spite), "permanents they control equal to the number of ..." (Balancing Act). Not "the creature type / color / name of your choice" (a class narrowed by a choice).
 */
const PLAYER_PICKS = /(?<!\b(?:type|colou?r|name|kind) )\bof (?:their|your|his or her|each player's) choice\b/;
const COUNTED = /\bequal to the number of\b/;
/** ...but not a stat compared to a count ("each permanent with mana value equal to the number of charge counters") or a number of tokens made ("Food tokens equal to the number of opponents"): those name a class or a quantity, not a pick. */
const COUNT_OF_STAT = /\bwith\b|\btokens?\b/;
/** ...and a NUMBER LEADS the plural: "two permanents they control" (Bane of Bala Ged) is two of them, not all: `counted` (a number picked from the whole class), not `chosen` (#1579; "two permanents of their choice" too: Greater Harvester). So is every pick of a number from the class a player makes: "half the permanents they control of their choice" (Pox Plague), "equal to the number of" (Balancing Act). An untyped pick ("damage from a source of your choice": Auriok Replica) keeps `chosen`; `chosen` is otherwise a set the CARD defined.
 *  Every class, not only `permanent` (#1579 part 3): "Sacrifice two artifacts" (Breya), "any number of creatures" (Plunge into Darkness), "up to three Zombies" (Ravenous Rotbelly), "five Illusions" (Preston). The matcher reads `counted` as no sweep (massCouldBeToken, sweepsEveryPermanent, the Aura routes). */
const NUMBERED = /^(?:any number of |one or more (?:other )?|(?:up to )?(?:two|three|four|five|six|seven|eight|nine|ten|x|\d+) )/;
const MOST_VOTES = /\bmost votes\b/;
const A_PILE = /\bpiles?\b/;
/** "all nontoken permanents with a name originally printed in the Homelands expansion" (Apocalypse Chime): a set picked out by its names. */
const NAME_SET = /\bwith a name originally printed\b|\bpermanents with that name\b/;

/** "target player controls" / "target opponent owns": the relative clause that names whose board a mass effect reaches. */
const TARGET_PLAYER_BOARD = /\btarget (?:player|opponent) (?:controls|owns)\b/g;
const MASS_OF_TARGET_PLAYER = /^(?:all|each|every)\b[^,.;]*\btarget (?:player|opponent) (?:controls|owns)\b/;

/** The quantifier the text used. An explicit word wins; otherwise a plural noun is a mass effect
 *  ("creatures you control" is an anthem) and a bare singular says nothing, so it stays unset. */
function parseScope(t: string, pluralType: boolean): SubjectFilter["scope"] {
  // THE PLAYER IS THE TARGET, NOT THE CLASS (#1266): "all creatures target player controls" (Mogg Infestation), "each creature target player controls" (Contagion Engine) are a mass effect on one player's board, the same
  // reach as "all creatures your opponents control". Only when the quantifier leads and no OTHER target is named ("destroy target creature target player controls" stays a target).
  if (/\btarget\b/.test(t) && !(MASS_OF_TARGET_PLAYER.test(t) && !/\btarget\b/.test(t.replace(TARGET_PLAYER_BOARD, " ")))) return "target";
  // "EACH OF THE CHOSEN creatures" (Mega Flare: one chosen creature per opponent; Oracle en-Vec) is a set the card picked earlier, not every creature of the class.
  if (/\b(?:each|all) of the chosen\b/.test(t)) return undefined;
  // "THE CHOSEN CREATURES" / "CHOSEN ARTIFACTS OR LANDS" (#1557: Ultimate Magic: Meteor, "for each opponent, choose an artifact or land that player controls. Destroy the chosen permanents"; Sadistic Shell Game, Tunnel of Love) are the things the card picked
  // earlier, one per chooser, not every permanent of the class. Not "of the chosen type / color" (a class narrowed by a choice) and not a target ("chosen target Vehicle").
  if (CHOSEN_SET.test(t) && !notChosen(t) && !/\bof the chosen\b/.test(t)) return undefined;
  if (/\beach\b|\bevery\b/.test(t)) return "each";
  if (/\ball\b/.test(t)) return "all";
  // "OTHER Merfolk you control", "other artifact creatures you control" -- a class minus this card,
  // which is a mass effect however the noun pluralises. Needed because several creature types are
  // their own plural ("Merfolk"), so the plural test below cannot see them and Svyelun's ward grant
  // was dropped by `namesItsTargets` for want of a scope. Checked AFTER `target`, so "another target
  // creature" stays spot-scoped. NOT "a creature OTHER THAN this creature" (Xathrid Demon's sacrifice): one object that is not the card, a singular noun with an exclusion.
  if (/\bother\b(?!\s+than\b)/.test(t)) return "all";
  // "ONE OF THOSE Dragons" (Zurgo and Ojutai's "return one of those Dragons") is one of an antecedent's set, not the class: the plural noun is the antecedent's.
  if (/\bone of (?:those|these)\b/.test(t)) return undefined;
  return pluralType ? "all" : undefined;
}

/** Numeric conditions written in the object text ("creatures you control with power 2 or less").
 *  These are what separates a conditional payoff from an unconditional one — the compass's
 *  power-matters and toughness-matters categories accept a reason ONLY when the subject carries a
 *  StatPredicate, because the linking tag alone is shared with every unconditional producer of the
 *  same event. */
const STAT_RE = /\b(power|toughness|mana value)\s+(\d+)\s+or\s+(less|greater|more|fewer|higher|lower|greater than or equal to)\b/g;
const STAT_METRIC: Record<string, StatPredicate["metric"]> = {
  power: "power", toughness: "toughness", "mana value": "mana-value",
};

/** A LITERAL PRINTED SIZE — "whenever a 1/1 creature you control enters".
 *
 *  `STAT_RE` above reads only the COMPARATIVE form ("power 2 or less"), so a printed size was
 *  dropped entirely and the trigger derived as a bare `creature`. Sword of the Meek's whole
 *  restriction is that the creature is a 1/1: without it the engine believed ANY creature entering
 *  returns it, which is right for a Krenko token by luck and wrong for every deck making bigger
 *  ones. Reported by a deck tuner reading the row against the card, 2026-09-04.
 *
 *  MEASURED over the clause corpus: 4 triggers across 4 cards name a literal size -- Sword of the
 *  Meek, Bess Soul Nourisher, Duskana the Rage Mother, Forum Filibuster. Small, and each one is an
 *  OVER-claim, which is the direction that costs.
 *
 *  BOTH HALVES OR NEITHER. "1/1" is two conditions and dropping either widens the claim, so this
 *  emits power eq N AND toughness eq M. A `*` or an X in a printed size is not a number and is not
 *  matched here -- the matcher stores those as 0, and reading "0/0" as a literal would claim every
 *  such creature. */
const LITERAL_SIZE = /\b(\d+)\s*\/\s*(\d+)\b/;

function literalSize(t: string): StatPredicate[] {
  const m = LITERAL_SIZE.exec(t);
  if (!m) return [];
  return [
    { metric: "power", op: "eq", value: Number(m[1]) },
    { metric: "toughness", op: "eq", value: Number(m[2]) },
  ];
}

/** An ENUMERATED mana cost — Urza's Saga's "artifact card with mana cost {0} or {1}". Not a
 *  comparison, so STAT_RE never saw it, and the card derived as a bare artifact tutor
 *  indistinguishable from Fabricate.
 *
 *  Read as `mana value <= max` ONLY when the run starts at zero, where the two are exactly equal.
 *  "{1} or {2}" is NOT "2 or less" — that would admit a 0-cost card the text excludes — so it is
 *  refused instead of widened. A silent wrong answer is worse than a missing one. */
const ENUMERATED_COST = /\bmana cost\s*(\{(?:\d)\}(?:\s*or\s*\{(?:\d)\})+)/i;

function enumeratedCost(t: string): StatPredicate | undefined {
  const m = t.match(ENUMERATED_COST);
  if (!m) return undefined;
  const values = [...m[1].matchAll(/\{(\d)\}/g)].map((x) => Number(x[1])).sort((a, b) => a - b);
  if (values.length === 0 || values[0] !== 0) return undefined;
  // A gap would also widen: "{0} or {2}" is not "2 or less".
  if (values.some((v, i) => v !== i)) return undefined;
  return { metric: "mana-value", op: "lte", value: values[values.length - 1] };
}

function parseStats(t: string): StatPredicate[] {
  const out: StatPredicate[] = [];
  const enumerated = enumeratedCost(t);
  if (enumerated) out.push(enumerated);
  for (const m of t.matchAll(STAT_RE)) {
    const metric = STAT_METRIC[m[1]];
    const op = /less|fewer|lower/.test(m[3]) ? "lte" : "gte";
    out.push({ metric, op, value: Number(m[2]) });
  }
  // "a spell with an odd mana value" (Soundwave, Superior Captain, #713): parity, no rhs. Plural too:
  // "spells with even mana values" (Void Winnower).
  const parity = /\b(odd|even) mana values?\b/.exec(t);
  if (parity) out.push({ metric: "mana-value", op: parity[1] as "odd" | "even" });
  return out;
}

/** Colour words to the letters `characteristics.colors` carries (Scryfall's own encoding).
 *  "colorless" is a constraint in its own right — C is not a colour, but a subject that says
 *  "colorless artifacts" excludes every coloured card and must not read as unconstrained. */
const COLORS: ReadonlyArray<readonly [RegExp, string]> = [
  [/\bwhite\b/, "W"], [/\bblue\b/, "U"], [/\bblack\b/, "B"],
  [/\bred\b/, "R"], [/\bgreen\b/, "G"], [/\bcolorless\b|\bcolourless\b/, "C"],
];

/** Colours named in the object text, in WUBRG order. Unset when the text names none: an absent
 *  filter means "any colour", and claiming all five instead would make every subject a constraint
 *  that nothing outside those colours satisfies. */
function parseColors(t: string): string[] | undefined {
  const found = COLORS.filter(([re]) => re.test(t)).map(([, c]) => c);
  return found.length ? found : undefined;
}

/** "of the chosen type", "of the chosen colour" — a subject referring back to a choice made as the
 *  permanent entered (Chronicle of Victory, Morophon, Herald's Horn, Kindred Discovery,
 *  Dawn-Blessed Pennant).
 *
 *  `chosenType` has been in the schema since the flat tagger: `matcher/src/chosen-type.ts` resolves
 *  it against the deck's dominant subtype and `edges.ts` counts it as a real narrowing filter.
 *  parseSubject never set it, so the derived path dropped the constraint and the subject matched
 *  every spell — Chronicle of Victory "triggered" on Stroke of Midnight, Fellwar Stone and Banner of
 *  Kinship, none of which has a creature type at all.
 *
 *  ONLY A TYPE OR A QUALITY (#1568): "of the chosen kind" (Ichormoon Gauntlet's counter), "of the chosen creatures" (Mega Flare, Oracle en-Vec), "of the chosen cards" (Selective Adaptation) and "of the chosen players" (Bitter Feud)
 *  are a chosen OBJECT, and the bare "of the chosen" read all of them as a chosen type, which `resolveChosenTypes` then turned into the deck's top subtype. "Of the chosen quality" is odd-or-even (Extinction Event). */
const CHOSEN = /\bof the chosen(?: (?:creature|card|land|permanent|basic land|planeswalker))? (?:type|quality)\b|\bof the chosen colou?rs?\b|\bthe chosen (?:type|color|colour)\b/i;
/** ...NEGATED (#1570): "creatures that aren't of the chosen type" (Kindred Dominance, Crippling Fear, Raise the Palisade, Kindred Judgment), "target creature that isn't of the chosen type" (Callous Oppressor). Census over every card that prints "chosen type" /
 *  "chosen creature type" beside a negation word: those five and no other (An-Zerrin Ruins' "don't untap" negates the verb, not the type). */
const NOT_OF_CHOSEN = /\b(?:aren'?t|isn'?t|not) of the chosen\b/;
/** ...and the COLOUR case (#1360): a chosen colour is `chosenColor`, never `chosenType` (which the matcher resolves to a subtype). "color and type" is both words and stays a type. */
const CHOSEN_COLOR = /\bof the chosen colou?r\b|\bthe chosen colou?r\b|\bof the colou?r of your choice\b/i;
/** ...but the colour of a damage SOURCE is not the colour of what is protected: "by sources of the color of your choice" (Avacyn, Guardian Angel; Prismatic Strands). */
const SOURCE_COLOR = /\bsources? of the colou?r of your choice\b/;
const CHOSEN_COLOR_AND_TYPE = /\bchosen colou?r and (?:creature )?type\b/i;

/** The ORIGIN zone the text names: "casts a spell from a graveyard" (River Kelpie), "casts a
 *  legendary spell from your hand" (Jodah), "a Dragon creature spell from your graveyard" (Rivaz).
 *
 *  "from anywhere" is deliberately absent. It WIDENS rather than narrows — Bloodchief Ascension and
 *  Syr Konrad want the event however it happened — and an unset `fromZone` already means "any
 *  origin", so recording it would add a token nothing reads.
 *
 *  "from the battlefield" is absent for a sharper reason: "is put into a graveyard from the
 *  battlefield" ALREADY normalizes to the `dies` event on all 20 corpus cards that say it, so the
 *  phrase carries no information the verb has not got — and recording it would demand a matching
 *  origin from every `dies` producer, none of which states one, deleting real edges to buy nothing. */
/** "Historic spell", "another nontoken historic permanent you control". A NEGATED mention
 *  ("each nonland permanent that's NOT historic", Desynchronization) is not the constraint, and the
 *  schema has no `historic: false`, so the negation is left unset — better unset than inverted
 *  (legendary, basic and snow DO have a `false`, and read it). */
const HISTORIC = /\bhistoric\b/i;

/** CR 700.12 outlaws and CR 700.9 modified permanents, both with their negation.
 *
 *  "Destroy target NON-OUTLAW creature" (Shoot the Sheriff) and "protection from modified creatures"
 *  (Louvaq, the Aberrant) are the inverse constraint. The schema has no `outlaw: false` / `modified: false`, so they stay
 *  unset — better unset than inverted, the same call `NOT_HISTORIC` makes (`NON_LEGENDARY` is different:
 *  `legendary: false` exists).
 *
 *  Anchored on the whole word: "outlaws" appears in reminder text listing the five types, and
 *  `modified` must not match "unmodified" or the "modifications" of a reminder line. */
const OUTLAW = /\boutlaws?\b/i;
const PREPARED_SPELL = /\bprepared spells?\b/i;
const NOT_OUTLAW = /\bnon-?outlaws?\b/i;
const MODIFIED = /\bmodified\b/i;
/** A combat state, CR 506.4/509.1. "attacking" and "blocking" are participles of the state, never
 *  of evasion: "aren't blocked" and "can't be blocked" say nothing about a blocker and match neither. */
const ATTACKING = /\battacking\b/i;
const BLOCKING = /\bblocking\b/i;
const NOT_MODIFIED = /\b(?:un|non-?)modified\b|\bprotection from modified\b/i;

/** The LEGENDARY supertype, and its negation, which is `legendary: false`. Helm of the Host, Quantum
 *  Misalignment and Vesuvan Duplimancy all copy something "except it isn't legendary" — reading that
 *  as a legendary constraint would invert the card, the same trap `nontoken` and `notType` exist for.
 *
 *  Two spellings, two meanings. "nonlegendary creature" restricts the OBJECT (`NON_LEGENDARY`).
 *  "except it isn't legendary" describes the RESULT of a copy: on a created token (Helm of the Host,
 *  Miirym) the token IS the result, so `legendary: false` is right; on a non-token subject (Shuri,
 *  Wakandan Inventor: "target artifact … becomes a copy of a second target artifact, except it isn't
 *  legendary") it would refuse a legendary artifact as the copied object, so it stays unset. */
const LEGENDARY = /\blegendary\b/i;
const NON_LEGENDARY = /\bnon-?legendary\b/i;
const ISNT_LEGENDARY = /\b(?:isn'?t|is not|isn’t|aren'?t|are not|aren’t)\s*legendary\b/i;
/** "nonland permanents THAT aren't legendary" (Urza's Ruinous Blast, #1678) is a relative clause on the object, the same restriction as "nonlegendary permanents", unlike "except it isn't legendary". */
const THAT_ISNT_LEGENDARY = /\bthat (?:isn'?t|is not|isn’t|aren'?t|are not|aren’t)\s*legendary\b/i;
const NOT_HISTORIC = /\b(?:not|non-?)\s*historic\b/i;

/** The BASIC supertype, and the two ways of not meaning it.
 *
 *  `NOT_BASIC` is the Blood Moon family — "nonbasic lands you control" — where reading it as a basic
 *  constraint would invert the card, exactly as a negated legendary would; it is `basic: false`.
 *
 *  `BASIC_LAND_TYPE` is the subtler one and has nothing to do with the supertype: a "basic land
 *  TYPE" is Forest, Island, Swamp, Mountain or Plains, the SUBTYPE. Prismatic Omen's "lands you
 *  control have every basic land type" would otherwise be read as demanding basic lands, which is
 *  the opposite of what it does. 3 corpus actions against 65 in the supertype sense. */
const BASIC = /\bbasic\b/i;
const NOT_BASIC = /\b(?:isn'?t|is not|isn’t|non-?)\s*basic\b/i;
const BASIC_LAND_TYPE = /\bbasic\s+land\s+types?\b/i;

/** SNOW supertype and its negation (the grammar's `snow: true | false`). "Snow-Covered Forest" is a card
 *  NAME, not the supertype, so "snow" followed by a hyphen is refused. */
const SNOW = /\bsnow\b(?!-)/i;
const NOT_SNOW = /\bnon-?snow\b/i;

/** CR 110.5 status, only as an ADJECTIVE before the subject's noun: "a tapped creature", "untapped lands
 *  you control", "target tapped artifact", "an untapped Forest", "a tapped and attacking Zombie".
 *  "enters tapped", "onto the battlefield tapped", "becomes tapped" and "untap target creature" have no
 *  noun right behind the word (or are the verb "untap"), so they never match.
 *
 *  The regex finds the word and up to THREE words after it (one `\s{1,4}` between each, word class and
 *  whitespace class disjoint, so nothing backtracks polynomially); `tappedStatus` then asks whether any
 *  of them is a type noun or a SUBTYPE from the closed list, in code rather than in one big alternation.
 *  CEILING: the window cannot tell the adjective from the verb, so a verb "tapped" with a noun within
 *  three words still sets it: Desolation's "each player who tapped a land for mana" reads `tapped: true`
 *  (as the old two-word pattern did), and "a Forest enters tapped and an Elf ..." would too. */
const TAPPED_WORD = /\b(un)?tapped\b((?:\s{1,4}[\w'-]{1,20}){1,3})/gi;
const TAPPED_NOUNS = new Set(["creature", "land", "artifact", "enchantment", "planeswalker", "permanent", "battle", "token", "nonland", "noncreature", "nonartifact"]);

/** `false` for untapped, `true` for tapped, undefined when no noun follows the word. */
function tappedStatus(t: string): boolean | undefined {
  for (const m of t.matchAll(TAPPED_WORD)) {
    const words = m[2]!.toLowerCase().match(/[\w'-]+/g) ?? [];
    if (words.some((w) => singulars(w).some((x) => TAPPED_NOUNS.has(x) || SUBTYPES.has(x)))) return m[1] === undefined;
  }
  return undefined;
}

/** Colour COUNT (the grammar's `colorCount`), not a colour: "multicolored creature", "monocolored permanent". */
const COLORED = /\bone or more colou?rs\b|(?<![-\w])colou?red\s+(?:permanent|creature|artifact|land)s?\b/i;
const COLORLESS_ONLY = /\bnon-?colou?red\b|\bcolou?rless\b/i;
const MULTICOLORED = /\bmulti-?colou?red\b/i;
const MONOCOLORED = /\bmono-?colou?red\b/i;

/** Counter kinds, a CLOSED dictionary — the printed keyword counters plus the two power/toughness
 *  ones. Cards either PRODUCE a counter or CARE about one, exactly as they do with tokens, and the
 *  matcher has read `SubjectFilter.counter` since the flat tagger while the derived path never wrote
 *  it: a +1/+1 producer wildcarded onto a poison or time payoff. Commander Salt models the same
 *  thing as a `counter_type` qualifier.
 *
 *  Matched against the closed list rather than "the word before 'counter'", because that phrasing
 *  also catches "those counters" and "twice that many of each of those kinds of counters" — the
 *  proliferate shape, whose kind is board-state dependent and genuinely unknowable. Unset is the
 *  right answer there: an invented kind is consumed as if it were true. */
const COUNTER_KINDS = [
  "+1/+1", "-1/-1", "-0/-1", "-1/-0", "+1/+0", "+0/+1",
  "charge", "loyalty", "poison", "stun", "time", "oil", "experience", "everything", "void",
  "discovery", "lore", "finality", "shield", "energy", "quest", "rad", "blood", "ki", "verse",
  "fade", "age", "spore", "level", "gold", "muster", "page", "brick", "chorus", "incubation",
  "bounty", "corruption", "credit", "death", "delay", "depletion", "despair", "devotion", "divinity",
  "doom", "echo", "egg", "eon", "fate", "feather", "filibuster", "flood", "fungus", "fuse", "gem",
  "glyph", "growth", "hatchling", "healing", "hit", "hoofprint", "hone", "hour", "hourglass",
  "hunger", "ice", "infection", "intervention", "isolation", "javelin", "journey", "judgment",
  "knowledge", "landmark", "lantern", "leaf", "lightning", "luck", "magnet", "manifestation",
  "mannequin", "mask", "matrix", "memory", "mine", "mining", "mire", "music", "nest", "net", "night",
  "omen", "ore", "pain", "petal", "phylactery", "pin", "plague", "plot", "point", "polyp",
  "pressure", "prey", "pupa", "rally", "ribbon", "ritual", "rope", "rust", "scream", "scroll",
  "shell", "shred", "silver", "sleep", "slime", "slumber", "soot", "soul", "spark", "spite",
  "storage", "strife", "study", "task", "theft", "tide", "training", "trap", "treasure", "valor",
  "velocity", "vitality", "vortex", "vow", "voyage", "wage", "wind", "wish", "intel",
  // Named counters the corpus prints and this list lacked, from a census of "<word> counter(s)" over
  // every oracle text (2026-09-17; plan 18 cards, dream 10, the rest 2-6 each). Vocabulary is sized
  // to the corpus, not to demand: a kind absent here is a kindless emit that wildcards.
  "plan", "dream", "corpse", "dread", "stash", "coin", "cage", "acorn", "aim", "blaze", "fire", "blight",
  "flame", "collection", "ingenuity", "phyresis", "pause", "knickknack", "eyeball", "hope", "burden",
  "component", "revival", "eruption", "arrowhead", "refine", "sleight", "elixir", "ticket", "book",
  "ingredient", "curse", "eyestalk", "paralyzation", "odor", "contract", "supply", "story", "film",
  "descent", "husk", "suspect", "incarnation", "invitation", "unity", "chip", "bait", "cube", "fury",
  "rev", "release", "midway", "traffic", "croak", "aegis", "foreshadow", "carrion", "fetch", "day",
  "ember", "globe", "blessing", "influence", "brain", "bribery", "invasion", "exposure", "resonance",
  "unlock",
  // ...and the commander-legal kinds a second census found missing (2026-10-02, #896: the action
  // grammar reads "put a loot counter on this artifact" only for a kind it knows).
  "ghostform", "petrification", "necrodermis", "rejection", "loot", "crystal", "winch", "fellowship",
  "contested", "currency", "conqueror", "bloodline", "tower", "awakening", "bloodstain", "kick", "arrow",
  "bore", "duty", "palliation", "feeding", "hatching", "cell", "possession", "harmony", "skewer",
  "takeover", "reprieve", "saurian", "impostor", "enlightened",
  // ...and two more a self-reference census found (#1349): The Darkhold's sin, Beckett Mariner's promotion.
  "sin", "promotion",
  // ...and Peace in Our Time's (#1676): the one card in the corpus that prints a peace counter (census over every oracle text, 2026-11-19).
  "peace",
  // KEYWORD counters, verbatim from Comprehensive Rules 122.1b — "flying, first strike, double
  // strike, deathtouch, decayed, exalted, haste, hexproof, indestructible, lifelink, menace, reach,
  // shadow, trample, and vigilance". The hand-written version of this list invented a `ward` counter,
  // which does not exist, and omitted decayed, exalted and shadow.
  "flying", "first strike", "double strike", "deathtouch", "decayed", "exalted", "haste",
  "hexproof", "indestructible", "lifelink", "menace", "reach", "shadow", "trample", "vigilance",
  // ...and the counters with rules of their own: 122.1c shield, 122.1d stun, 122.1e loyalty,
  // 122.1f poison, 122.1g defense. The rest of this dictionary is NAMED counters, which the rules
  // do not enumerate because a card may name any counter it likes — those come from the corpus.
  "defense",
] as const;

/** The counter kind a subject names, or undefined. Anchored on the word "counter" so a subject that
 *  merely mentions flying or a Blood token is not read as a counter filter. */
export function parseCounter(t: string): string | undefined {
  // CR 107.14: {E} is the energy symbol, one energy counter. The word "counter" is only in the reminder
  // text, which the segmenter strips ("whenever you get one or more {E}", Territorial Gorger).
  if (/\{e\}/i.test(t)) return "energy";
  if (!/\bcounters?\b/.test(t)) return undefined;
  const found = new Set<string>();
  for (const k of COUNTER_KINDS) {
    // The kinds contain regex metacharacters (+, /), so match on plain text against the words that
    // precede "counter". The kind must START a word: without the left boundary "one or mORE
    // counters" read as an ore counter on Shadow Urchin, Magma Pummeler and Goldberry (2026-09-17),
    // a kind that refuses every real producer. Orcish Mine's "ore counter" still reads.
    let i = -1;
    while ((i = t.indexOf(k, i + 1)) >= 0) {
      if (i > 0 && /[a-z0-9]/i.test(t[i - 1]!)) continue;
      if (/^\s+counters?\b/.test(t.slice(i + k.length))) { found.add(k); break; }
    }
  }
  // ONE KIND OR NONE. "a menace counter, trample counter, or lifelink counter" used to answer whichever
  // came first in this list (lifelink), a narrowing the card never printed (DERIVE 158).
  return found.size === 1 ? [...found][0] : undefined;
}

/** The counter kind an `add-counter` action names in its OBJECT, where the object IS the kind
 *  ("everything" on Omo, "+1/+1" on Prowl) rather than a subject describing a permanent. The model
 *  writes the noun both ways, so a trailing "counter"/"counters" is stripped first. Unknown text
 *  ("those counters", "target creature") yields undefined, leaving the untyped counter-added the
 *  matcher already wildcards on purpose. */
export function counterKindOf(object: string): string | undefined {
  const t = object.trim().toLowerCase().replace(/\s{1,4}counters?$/, "").trim();
  if ((COUNTER_KINDS as readonly string[]).includes(t)) return t;
  // "THIS, OIL" / "TARGET CREATURE, +1/+1": the model also writes the object as recipient-comma-kind
  // (25 corpus actions, 15 naming a kind). The ONE kind among the parts is taken; "menace counter,
  // trample counter, or lifelink counter" names three and stays unknown (DERIVE 158; Argent Dais's
  // removed oil counters fed Chandra's loyalty and Riftmarked Knight's time).
  if (!t.includes(",")) return undefined;
  const kinds = new Set(t.split(",").map((p) => counterKindOf(p.replace(/^\s*or\s+/, ""))).filter((k): k is string => k !== undefined));
  return kinds.size === 1 ? [...kinds][0] : undefined;
}

/** Keyword abilities a subject narrows by: "creatures you control with flying".
 *
 *  Anchored on a preceding "with", never matched loose, because several keywords are ordinary
 *  English words — fear, shadow, storm, echo, flash — and a bare match would narrow any sentence
 *  containing one. That is the planeswalker-subtype trap `subtypes.ts` documents.
 *
 *  Longest-first so "first strike" wins over "strike" and "basic landcycling" over "landcycling".
 *
 *  Two shapes deliberately refused, both measured on the corpus:
 *  - **"with flashback COST equal to its mana cost"** (Snapcaster Mage, Will of the Jeskai) is the
 *    cost of a GRANT, not a subject demanding flashback. Same idea as `BASIC_LAND_TYPE`.
 *  - **"with a flying counter on it"** — 15 keyword abilities are also KEYWORD COUNTERS (CR 122.1b),
 *    and `parseCounter` already owns that sense. The article usually separates them anyway; the
 *    lookahead covers the article-less phrasing.
 *
 *  "and" joins are consumed into one list because that is what the corpus prints (17 cases, against
 *  0 that say "or"): "a 1/1 Bird with flying and vigilance" has both, so the list is ALL-of. */
const KEYWORD_ALT = [...KEYWORD_ABILITIES]
  .sort((a, b) => b.length - a.length)
  .map((k) => k.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
  .join("|");
const KEYWORD_PHRASE = new RegExp(
  `\\bwith ((?:${KEYWORD_ALT})(?:\\s{1,4}and\\s{1,4}(?:${KEYWORD_ALT}))*)\\b(?!\\s{1,4}(?:cost|counters?))`, "gi");
/** The negated form — "a creature you control without flying". Distinct from KEYWORD_PHRASE by the
 *  space: `with ` cannot match inside "without", so the two never fight over the same words. Only
 *  the "without X" spelling exists in the corpus; "non-flying" is an older template that survives on
 *  no current oracle text (0 of 238 matches). */
const NOT_KEYWORD_PHRASE = new RegExp(
  `\\bwithout ((?:${KEYWORD_ALT})(?:\\s{1,4}and\\s{1,4}(?:${KEYWORD_ALT}))*)\\b(?!\\s{1,4}(?:cost|counters?))`, "gi");

function keywordsFrom(t: string, re: RegExp): string[] | undefined {
  const found = new Set<string>();
  for (const m of t.matchAll(re)) {
    for (const k of m[1].split(/\s{1,4}and\s{1,4}/)) found.add(k.trim().toLowerCase());
  }
  // Sorted so the same demand written in either order is the same filter, and so a tag key built
  // from it is stable across cards.
  return found.size ? [...found].sort() : undefined;
}

function parseKeywords(t: string): string[] | undefined {
  return keywordsFrom(t, KEYWORD_PHRASE);
}

function parseNotKeywords(t: string): string[] | undefined {
  return keywordsFrom(t, NOT_KEYWORD_PHRASE);
}

/** "a commander you control", "your commander", "another commander". Not "commander damage", which
 *  names the 21-damage alternate loss rule rather than a permanent. */
const COMMANDER = /\b(?:a|your|another|each|target)?\s*commanders?\b/i;

const ORIGIN_ZONE = /\bfrom (?:a|an|your|their|the)?\s*(graveyard|exile|library|hand)\b/i;

/** "a card named TARDIS", "creatures named Rat Colony", "cards named Dragon's Approach in your
 *  graveyard". The name runs to a comma, a preposition, or the end — never past one, or the zone
 *  ends up inside the name. */
/** "…creature token named X" — the name belongs to the token being created, not to a card. */
const TOKEN_CREATION = /\btokens?\s+named\b/i;
/** BOUNDED, not because a name is short but because `\s+` and a lazy `[^,.]+?` overlap: the class
 *  matches the space the lookahead also wants, so each space was a fork. Measured over the corpus,
 *  every one of 993,681 whitespace runs in printed oracle text is a SINGLE character, and the
 *  longest capture this pattern takes corpus-wide is 61 — Grandeur's "Tarox Bladewing: Tarox
 *  Bladewing gets +X/+X until end of turn", which is a name swallowing a whole ability and is a
 *  DEFECT this change deliberately preserves rather than quietly fixes. 60 was tried first and
 *  moved that card, which is why the bound is measured and not guessed. Same reasoning for every
 *  other `\s{1,4}` in this file. */
/** A mana ability the phrase EXCLUDES (#1650): "that isn't a mana ability", "that aren't mana abilities", "other than mana abilities", "except (for) mana abilities", "without mana abilities", "non-mana abilities", AND THE TAIL OF THE NEGATION ("aren't mana abilities or loyalty abilities", Overwhelming Splendor: neither is a kind it names). */
const NOT_MANA_ABILITY = /\b(?:(?:isn['’]t|aren['’]t|is not|are not|not)(?: an?)?|other than|except(?: for)?|without|non-?)\s*mana abilit(?:y|ies)\b/gi;
/** What follows a cut negation, still inside it: "... mana abilities OR LOYALTY ABILITIES" (the cut leaves \uE000 where it stood). */
const NEGATION_TAIL = /\uE000(?:,? (?:or|and|nor) (?:an? )?(?:loyalty|triggered|activated) abilit(?:y|ies))+/gi;
const withoutNegatedAbilities = (t: string): string => t.replace(NOT_MANA_ABILITY, "\uE000").replace(NEGATION_TAIL, " ").replace(/\uE000/g, " ");
const NAMED = /(?<!\bdifferently\s)\bnamed\s{1,4}([^,.]{1,80}?)(?=\s{1,4}(?:in|on|from|under|with|that|you|an?\b|to)\s|[,.]|$)/i;

/** A TARGETING RESTRICTION, WHICH NOTHING HERE MODELS. "an instant or sorcery spell that targets
 *  only a single creature you control". Anchored on "targets only", the printed template — 24 corpus
 *  cards carry it, 3 of them on a trigger subject. `that targets` WITHOUT "only" is a different and
 *  looser sentence (135 corpus cards, mostly "target spell that targets a creature" removal) and is
 *  deliberately out. */
const TARGETS_ONLY = /\btargets? only\b/i;

/** What comes after "attached to" is what the subject is attached TO, never the subject.
 *
 *  "Create a red Aura enchantment token named Mark of the Rani ATTACHED TO ANOTHER TARGET CREATURE"
 *  read both halves and derived `type: [creature, enchantment]` for a token whose printed line is
 *  `Token Enchantment — Aura`. A token that claims to be a creature is a creature entering: it
 *  satisfied every "whenever a creature you control enters" in the deck. Owner-reported off the
 *  board, on the same card as the investigate defect.
 *
 *  THE CUT IS SAFE IN BOTH DIRECTIONS THE CORPUS USES IT. 61 objects say "attached to", and the
 *  head is the subject in all of them -- the token being created ("a Monster Role token attached to
 *  target creature"), or the Equipment being described ("all Equipment attached to that creature").
 *  33 of the 61 carry a type word in the tail that the head does not. */
const ATTACHED_TO = /\battached to\b/i;
/** "create a token that's a copy of the card Armadillo Cloak AND ATTACH IT TO that creature": the host is not the token (#1387). */
const AND_ATTACH = /\band attach(?:es)? (?:it|them|that token|those tokens)\b/i;
/** "a copy of the card Armadillo Cloak": a card's NAME, whose words are not the token's subtypes (#1387). Up to a comma or "and". */
const COPY_OF_NAMED_CARD = /\b(copy of the card)\s+(?:(?!\band\b)[^,])+/i;
/** "exiled with this artifact": the type word is the card's own, not the subject's. */
const EXILED_WITH_SELF = /\bexiled\s+(?:with|by)\s+this\s+[a-z]+\b/gi;

/** Cut the quoted ability off a token description; any other text is returned untouched. */
export function stripTokenAbility(text: string): string {
  // The first DOUBLE quote or `with '`, never a bare apostrophe: "Volo's Journal, a ... token" has one before the word "token".
  const q = text.search(/"|\bwith\s+'/i);
  if (q < 0 || !/\btokens?\b/i.test(text.slice(0, q))) return text;
  return text.replace(QUOTED_ABILITY, " ");
}
/** The qualities a TOKEN's keyword "protection from X [and from Y]" names (#1671) are what it is protected from, not its colours or subtypes: "a 5/5 white Angel creature token with ... protection from Demons and from Dragons"
 *  (Baneslayer Angel's token) is an Angel, not a Demon or a Dragon. Cut only AFTER the word "token" (a filter's own "creature with protection from red" is read as before). One `\S+` word per parameter, no nesting. */
export function stripTokenProtection(text: string): string {
  const at = text.search(/\btokens?\b/i);
  if (at < 0) return text;
  return text.slice(0, at) + text.slice(at).replace(/\bprotection from \S+(?: and from \S+)*/gi, "protection");
}
/** A double-quoted span not introduced by "named", or a single-quoted ability after "with" (nested inside a quote). An UNCLOSED quote runs
 *  to the end: `COUNT_PHRASE` cuts "for each quest counter" out of Moira Brown's ability before the sweep sees it. */
const QUOTED_ABILITY = /(?<!\bnamed\s)"[^"]*(?:"|$)|\bwith\s+'[^']*(?:'|$)/gi;

/** Does the subject name a CLASS -- a type or a subtype, itself or in every one of its alternatives
 *  ("artifact spells and colorless spells" is `anyOf` [artifact, colorless spell] since the filter
 *  grammar, #896)? The gates that ask "is this a class or the whole board" must see through `anyOf`. */
export function namesAClass(s: Partial<SubjectFilter>): boolean {
  if (s.type !== undefined || s.subtype !== undefined) return true;
  return (s.anyOf?.length ?? 0) > 0 && s.anyOf!.every((b) => b.type !== undefined || b.subtype !== undefined || namesAClass(b));
}

const EXCEPT_FOR = / except for /;

/** WHAT AN "except for" LIST SPARES (#1582): "all permanents except for artifacts and lands" (Scourglass), "all other permanents except for artifacts, lands, and Phyrexians" (Elesh Norn // The Argent Etchings), "except for Giants, Wizards, and lands" (Cyclone Summoner),
 *  "all creatures except for Merfolk". An item is carried only when it is ONE word that is a card type (`types`, which become `notType`) or a creature/other subtype (`subtypes`, `notSubtype`); "tokens" is read separately (the class is nontoken). An item with a qualifier ("a basic land",
 *  "creatures you control", "artifact creatures") spares less than its type word, so it is not carried and the sweep stays as wide as before. Split on the separators by string tests, never a regex over card text.
 *  CEILING: a producer's `notSubtype` is read by ONE matcher rule, the subtype reach of a whole-permanent sweep (`sweepsEveryPermanent`: Norn x a Phyrexian demand is refused); a typed class producer ("all creatures except for Merfolk") is not narrowed by it, so a consumer demanding the spared subtype is still fed by that class, as before. */
export function sparedClasses(tail: string): { types: string[]; subtypes: string[] } {
  const types: string[] = [];
  const subtypes: string[] = [];
  for (const piece of tail.split(",").flatMap((x) => x.split(" and ")).flatMap((x) => x.split(" or "))) {
    const word = piece.trim();
    if (word === "" || word.includes(" ")) continue;
    for (const s of singulars(word)) {
      if ((CARD_TYPES as readonly string[]).includes(s)) { if (!types.includes(s)) types.push(s); break; }
      if (SUBTYPES.has(s)) { if (!subtypes.includes(s)) subtypes.push(s); break; }
    }
  }
  return { types, subtypes };
}

const ATTACKING_YOU_OR_PLANESWALKER = /\battacking you or (?:a|another) planeswalkers? you control\b/g;
/** `role` says what the phrase IS. A "pick" (the default) is an effect or cost object, where a number led class is a count a player picks; an "event" is a trigger or replacement subject ("one or more creatures you control", "two or more creatures"), the set the event batches, never a pick (#1585). */
export function parseSubject(text: string, role: "pick" | "event" = "pick"): SubjectFilter {
  // EVERY FIELD IS READ FROM THE TOKEN, NOT FROM THE ABILITY IT IS GRANTED (#1387; #1385 cut the types alone). Cut first, so the counter in Zabu's
  // landfall ability, the "creatures with flying" a Drone can block, the "each opponent" an Imp damages and the Mounts a Pilot crews are not the
  // token's counter, scope, control or subtype. A quoted NAME stays; an emblem's quoted text IS its subject and stays (see `stripTokenAbility`).
  // The tail after "and attach it to ..." is the Aura's host, not the token; and "a copy of the card Armadillo Cloak" names a card, whose
  // words are not subtypes (The Dogronmaster).
  // WHAT AN "except for" LIST SPARES IS NOT THE CLASS (#1549): Elspeth Tirel's "all other permanents except for lands and tokens" read `token: true`, type `land`, and Scourglass's "all permanents except for a ..." the spared types. Cut at the list, as the damage path does (`cutExceptTail`).
  // The spared card types and subtypes are carried as `notType` / `notSubtype` (#1582, `sparedClasses`); only the "except for" form (a bare "except creatures chosen this way" or "except it's" keeps its words).
  const lowered = stripTokenProtection(stripTokenAbility(text.toLowerCase().trim()));
  const whole = lowered.split(ATTACHED_TO)[0].split(AND_ATTACH)[0].split(EXCEPT_FOR)[0]
    .replace(COPY_OF_NAMED_CARD, "$1").trim();
  // A COUNT IS A MAGNITUDE, NOT A CLASS (recall v6 #77, 2026-09-10). "a Treasure token for each
  // nontoken creature that died this turn" (Gadrak) read `type: creature` off the count, so the
  // Treasure was a creature and no Treasure payoff met it. `parseControl` has cut at the cue since
  // roadmap I2; the class words cut there too. A subject that IS only a count ("equal to the number
  // of creatures you control", "X, where X is the number of Elves") names NO class: the head is
  // what is left, empty or a bare variable, and the count stays a magnitude for `scaling.ts` to read.
  const t = whole.split(COUNT_PHRASE)[0].trim();
  const spared = sparedClasses(lowered.split(EXCEPT_FOR).slice(1).join(" "));
  // THE PLANESWALKER A CREATURE ATTACKS IS NOT THE CLASS (#1629): "target creature that's attacking you or a planeswalker you control" (Soul Snare) names the DEFENDER. The types are read with the phrase cut to "attacking you"; control and combat still read the whole text.
  const { type, notType, umbrella, plural } = parseTypes(t.replace(ATTACKING_YOU_OR_PLANESWALKER, "attacking you"), spared.types);
  const { subtype, plural: subtypePlural } = parseSubtypes(t);
  // "creature TOKENS you control": the plural sits on the word `tokens`, which is neither a type nor
  // a subtype, so neither parser saw it and the phrase read as a bare singular (AC13, 2026-09-09).
  const scope = parseScope(t, plural || subtypePlural || /\btokens\b/.test(t));
  const stats = [...parseStats(t), ...literalSize(t)];
  const colors = parseColors(t);
  // Control reads the WHOLE text: `parseControl` makes the same cut and keeps its own empty-head
  // fallback ("equal to the number of creatures your opponents control" still names them).
  const out: SubjectFilter = { control: parseControl(whole), token: parseToken(t) };
  // A SWEEP THAT SPARES TOKENS IS NONTOKEN (#1579 part 3): "destroy all other permanents except for lands and tokens" (Elspeth Tirel). The list is cut off the class above; only its token word is kept.
  if (out.token === null && /\btokens?\b/.test(lowered.split(EXCEPT_FOR).slice(1).join(" "))) out.token = false;
  const ownership = parseOwnership(whole.split(COUNT_PHRASE)[0]!.trim() || whole);
  if (ownership) {
    if (ownership.owner) out.owner = ownership.owner;
    if (ownership.control && out.control === "any") out.control = ownership.control;
  }
  if (CHOSEN_COLOR.test(t.replace(SOURCE_COLOR, "")) && !CHOSEN_COLOR_AND_TYPE.test(t)) out.chosenColor = true;
  else if (CHOSEN.test(t)) {
    out.chosenType = true;
    // "creatures that aren't of the chosen type" (#1570): the complement of the choice, not the choice.
    if (NOT_OF_CHOSEN.test(t)) out.chosenNegated = true;
  }
  const counter = parseCounter(t);
  if (counter) out.counter = counter;
  if (HISTORIC.test(t) && !NOT_HISTORIC.test(t)) out.historic = true;
  if (OUTLAW.test(t) && !NOT_OUTLAW.test(t)) out.outlaw = true;
  // "a prepared spell" (Codie, Ravenous Codex). Only the SPELL: "a prepared creature" is the
  // permanent's designation, which no card watches yet.
  if (PREPARED_SPELL.test(t)) out.prepared = true;
  if (MODIFIED.test(t) && !NOT_MODIFIED.test(t)) out.modified = true;
  if (ATTACKING.test(t)) out.combat = "attacking";
  else if (BLOCKING.test(t)) out.combat = "blocking";
  // Set BEFORE anything reads the parsed types, because the two defects are independent: the type
  // list is ALSO wrong here (`parseTypes` sweeps the relative clause, so Vesuvan Duplimancy's "a
  // spell that targets only a single artifact or creature you control" derives `[creature,
  // artifact]` — the thing targeted, not the spell cast). Refusing the subject outright makes the
  // leak unreachable rather than fixing it, which is the smaller change AND the right answer: a
  // corrected noun would still claim every instant in the deck. See `SubjectFilter.restricted`.
  if (TARGETS_ONLY.test(t)) out.restricted = true;
  // CEILING: in an OR list these qualifiers (legendary/basic/snow/tapped/colorCount) hang on the WHOLE
  // subject, not the branch they were written on: Nahiri's "enchantment, tapped artifact, or tapped
  // creature", "tapped or blocking creature", Break the Ice's "snow or could produce {C}", Narfi's "snow
  // and Zombie creatures". That NARROWS the claim and never widens it. The grammar keeps them per branch;
  // the disagreements are banked in grammar-triage.json (groups anyOf,tapped,type; anyOf,basic,type;
  // anyOf,combat,tapped; anyOf,snow; anyOf,snow,subtype).
  if (NON_LEGENDARY.test(t) || THAT_ISNT_LEGENDARY.test(t) || (ISNT_LEGENDARY.test(t) && out.token === true)) out.legendary = false;
  else if (LEGENDARY.test(t) && !ISNT_LEGENDARY.test(t)) out.legendary = true;
  if (NOT_BASIC.test(t)) { if (!BASIC_LAND_TYPE.test(t)) out.basic = false; }
  else if (BASIC.test(t) && !BASIC_LAND_TYPE.test(t)) out.basic = true;
  if (NOT_SNOW.test(t)) out.snow = false;
  else if (SNOW.test(t)) out.snow = true;
  const tapped = tappedStatus(t);
  if (tapped !== undefined) out.tapped = tapped;
  if (MULTICOLORED.test(t)) out.colorCount = "multi";
  // "permanents that are one or more colors" (All Is Dust), "colored permanents": every colour but colourless. Not "noncolored" / "colorless".
  else if (COLORED.test(t) && !COLORLESS_ONLY.test(t)) out.colorCount = "colored";
  else if (MONOCOLORED.test(t)) out.colorCount = "mono";
  // A keyword counter is a counter, so the counter reading wins where both could fire.
  const keywords = counter ? undefined : parseKeywords(t);
  if (keywords) out.keyword = keywords;
  // The negation is NOT gated on `counter`: "without flying" has no keyword-counter reading, since a
  // permanent either has a flying counter or has no counter at all — there is no "without a flying
  // counter" subject in the corpus.
  const notKeywords = parseNotKeywords(t);
  if (notKeywords) out.notKeyword = notKeywords;
  // CR 903. "a commander you control", "your commander", "commander creatures you control". A DECK
  // fact, so only the demand is readable here; the supply is stamped per deck by the matcher.
  // Anchored to avoid "commander damage" (a different concept) and the Commander format's own name.
  if (COMMANDER.test(t) && !/commander damage/i.test(t)) out.commander = true;
  // A CARD NAME, which no other slot can hold. EDH is singleton, so a name mostly identifies ONE
  // card — but 13 corpus cards say "a deck can have any number of cards named ..." and every one of
  // them counts its own name, which is a whole archetype (Dragon's Approach, Shadowborn Apostle, Rat
  // Colony, Persistent Petitioners). 170 corpus cards say "card(s) named" at all, and the named TUTOR
  // is the shape the calibration corpus can actually witness: The First Doctor searches for "a card
  // named TARDIS" and both are in `it-is-time`.
  //
  // Stops at a comma, a preposition or end of clause — "cards named Rite of Flame IN EACH GRAVEYARD"
  // names the card, not the zone, and the zone is already `fromZone`'s job.
  // A TOKEN'S OWN NAME IS NOT A CARD TO LOOK FOR (roadmap G2b, 2026-08-21). "Create a 1/1 red
  // Kobold creature token named Kobolds of Kher Keep" names the TOKEN; there is no such card in any
  // deck, and `themeSubjectKey` ranks `named` above everything else, so the theme key became
  // `create-token:kobolds of kher keep`. MEASURED across the 71 decks: 6 tags key on a token's
  // printed name -- banana (Kibo), cordyceps infected (Ellie), mark of the rani attached (The Rani),
  // kobolds of kher keep, lightning rager, mishra's warform -- every one of which has a real subtype
  // the key should have used, so it both names the wrong noun and fragments the family six more
  // ways. The `named` slot keeps doing its real job (Dragon's Approach, a named tutor's target);
  // it just stops firing on the one text where the name belongs to something being CREATED.
  const named = TOKEN_CREATION.test(t) ? null : t.match(NAMED);
  if (named) out.named = named[1].trim();
  // "another creature", "two other creatures", "each other creature": not this card (see `other`).
  // Not when the phrase ALSO names this card ("this creature or another creature you control",
  // Zulaport): that subject includes the card, so it is neither self nor other.
  if (!/\bthis\b/.test(t) && (/^(?:(?:\w+\s+)?(?:another|other)\b)/.test(t) || /\b(?:each|all|any|two|three|X)\s+other\b/.test(t))) out.other = true;
  // AN ABILITY AS THE OBJECT (AC12): "target activated or triggered ability you control", "a
  // loyalty ability of a Chandra planeswalker", "a mana ability". The kinds named, in the order
  // named; nothing when the text does not say "ability".
  // THE KIND WORDS ARE READ OFF THE ABILITY NOUN (#1650). A NEGATED mana ability is no `mana` kind ("an activated ability that isn't a mana ability", "abilities other than mana abilities"):
  // it is cut before the words are read, so the kind is what is left ("activated", or none: the copier's own trigger names it). And "mana" names the kind only as "mana ability" ("a spell with {X} in
  // its mana cost or an ability with {X} in its activation cost" is no mana ability). The other three words keep the reading they had.
  // CEILING: a negation that does not START at the mana ability ("activated abilities, but not mana abilities"; "abilities that aren't loyalty abilities or mana abilities") is not read.
  if (/\babilit(?:y|ies)\b/.test(t)) {
    const kinds = [...withoutNegatedAbilities(t).matchAll(/\b(activated|triggered|loyalty|mana(?= abilit))\b/g)].map((m) => m[1] as SubjectFilter["abilityKind"] extends (infer K)[] | undefined ? K : never);
    if (kinds.length) out.abilityKind = [...new Set(kinds)];
  }
  const origin = t.match(ORIGIN_ZONE);
  // "that wasn't cast from your hand" (Venser, Visionary Traveler) is the NEGATION of an origin: read as `fromZone: hand` the emit claimed creatures that WERE cast from the hand (#1677).
  // CEILING: only "wasn't / weren't cast" ahead of the zone; `notFromZone` is a consumer-side narrowing (subject.ts in the matcher), so on a producer it records the words and narrows nothing.
  if (origin) out[/\b(?:wasn't|weren't) cast\s*$/i.test(t.slice(0, origin.index)) ? "notFromZone" : "fromZone"] = origin[1].toLowerCase();
  if (colors) out.colors = colors;
  // A SET NARROWED BY A RULE NO OTHER FIELD CARRIES (#1557): the subject is not "every <class>", and a bare `permanent` must not read as Apocalypse's.
  // CEILING: a marker, not a filter -- nothing matches on it, and the all-but number, the vote and the pile are not modelled.
  // (Not a target: the card picks it, no rule narrows it.)
  const selection = scope === "target" ? undefined
    : ALL_BUT.test(t) || notChosen(t) || EXCEPT_FOR.test(lowered) || SPARED.test(t) ? "all-but" as const
    : MOST_VOTES.test(t) ? "votes" as const
    : NAME_SET.test(t) ? "named-set" as const
    : A_PILE.test(t) && type !== undefined ? "pile" as const
    : scope === undefined && CHOSEN_SET.test(t) && !/\bof the chosen\b/.test(t) ? "chosen" as const
    : (scope === "all" || scope === "each") && ((role === "pick" && NUMBERED.test(t) && out.token !== true) || (type !== undefined && (PLAYER_PICKS.test(t) || (COUNTED.test(lowered) && !COUNT_OF_STAT.test(lowered))))) ? "counted" as const
    : (scope === "all" || scope === "each") && (PLAYER_PICKS.test(t) || (COUNTED.test(lowered) && !COUNT_OF_STAT.test(lowered))) ? "chosen" as const
    : (scope === "all" || scope === "each") && out.token !== true && ATTACHED_TO.test(text.toLowerCase()) && !/\btokens?\b/.test(text.toLowerCase()) ? "attached-to" as const
    : undefined;
  if (selection) out.selection = selection;
  if (type) out.type = type;
  if (notType?.length) out.notType = notType;
  const writtenNotSubtype = parseNotSubtypes(t);
  const notSubtype = spared.subtypes.length ? [...(writtenNotSubtype ?? []), ...spared.subtypes.filter((x) => !(writtenNotSubtype ?? []).includes(x))] : writtenNotSubtype;
  if (notSubtype) out.notSubtype = notSubtype;
  if (umbrella) out.umbrella = umbrella;
  const lost = lostOtherTypes(t, out);
  if (lost !== undefined) out.type = lost;
  const all = compoundTypes(t) ?? conferredTypes(t, out);
  if (all) out.allTypes = all;
  // After the conjunctions are stamped: a copy that gains a type, or loses its others, is not "a copy of a creature" and keeps what those rules set.
  const copied = lost === undefined ? copiedCreature(t, out) : undefined;
  if (copied !== undefined) out.type = copied;
  if (subtype) out.subtype = subtype;
  if (scope && !(scope === "target" && copiesNonCreatureTarget(t, out))) out.scope = scope;
  if (scope !== undefined && scope !== "target" && MASS_OF_TARGET_PLAYER.test(t)) out.targetPlayer = true;
  if (stats.length) out.stats = stats;
  // A CROSS-SLOT OR IS A DISJUNCTION, NOT AN AND. "another creature or Vehicle you control" (Prowl),
  // "an artifact or Dragon card" (Magda): one half fills `type`, the other `subtype`, and the matcher
  // ANDs the two fields. Both halves move into `anyOf` and the outer subject keeps only what is
  // shared, which is what "you control" governs. HERE, in the parser, since recall v6 (2026-09-10):
  // it used to live on the trigger path alone, so Skullport Merchant's "sacrifice another creature
  // or a Treasure" -- an EMIT -- derived a creature with subtype Treasure, which nothing is; and
  // even there the outer kept `allTypes` while the branch lost it, so Canoptek Spyder's "another
  // nontoken artifact creature or Vehicle" demanded an artifact creature of every Vehicle.
  if (out.type !== undefined && out.subtype !== undefined && crossSlotOr(t)) {
    const branches = orBranches(t);
    if (branches.length >= 2) {
      delete out.type;
      delete out.subtype;
      delete out.allTypes;
      out.anyOf = branches;
    } else {
      // The OR sits where the head noun phrase cannot be split (inside a relative clause), so the
      // AND was never asserted either: a missing branch is a missing edge, an invented AND is a
      // wrong one. The fallback the trigger path always had.
      delete out.subtype;
    }
  }
  return out;
}

/** Does an OR anywhere in the text put a type on one side and a subtype on the other? The test
 *  that says "this type+subtype pair was never an AND", read on the WHOLE text so a relative clause
 *  cannot hide it. */
function crossSlotOr(text: string): boolean {
  const parts = text.split(/\bor\b/i).map((p) => p.trim()).filter((p) => p !== "");
  if (parts.length < 2) return false;
  const parsed = parts.map((p) => parseSubject(p));
  return parsed.some((s) => s.type !== undefined && s.subtype === undefined)
    && parsed.some((s) => s.subtype !== undefined && s.type === undefined);
}

/** The type/subtype alternatives of a cross-slot OR, in text order; empty unless one half names a
 *  type and no subtype and another a subtype and no type. Only the differing halves are kept -- a
 *  branch carrying neither says nothing and is dropped, and everything else (control, scope,
 *  colours, `other`, `token`) belongs on the outer subject where it binds every alternative. A
 *  compound type ("artifact creature") keeps its `allTypes` IN the branch: it is that half's AND. */
function orBranches(text: string): Partial<SubjectFilter>[] {
  // THE HEAD NOUN PHRASE ENDS AT A RELATIVE PRONOUN. "target creature that blocked or was blocked by
  // a Zombie" (Time to Reflect) names one class; the "or" inside the clause joins two things it did.
  const head = text.split(/\b(?:that|which|who)\b/i)[0];
  if (!crossSlotOr(head)) return [];
  const parsed = head.split(/\bor\b/i).map((p) => p.trim()).filter((p) => p !== "").map((p) => parseSubject(p));
  const out: Partial<SubjectFilter>[] = [];
  for (const p of parsed) {
    const branch: Partial<SubjectFilter> = {
      ...(p.type !== undefined ? { type: p.type } : {}),
      ...(p.allTypes !== undefined ? { allTypes: p.allTypes } : {}),
      ...(p.subtype !== undefined ? { subtype: p.subtype } : {}),
    };
    if (Object.keys(branch).length > 0) out.push(branch);
  }
  return out;
}

/** Words before "spell" that show the phrase is not naming a spell on the stack: "this spell" is the card itself ("... as you cast this spell"), and a spell that comes after
 *  one of these belongs to a clause about casting or counting, not to the thing moved. */
const NOT_A_STACK_OBJECT: ReadonlySet<string> = new Set(["this", "where", "as", "cast", "casts", "when", "if", "for", "from", "whenever"]);

/** Does a moved phrase name a SPELL: "only" (target spell, noncreature spell, instant or sorcery spell, spell or ability) or "mixed" (spell or permanent, creature or spell)?
 *  A spell has a determiner before it ("target spell", "that spell", "each spell"), so a card whose NAME holds the word ("Spell Crumple") is none. A word scan, not a regex. */
export function spellMove(phrase: string): "only" | "mixed" | undefined {
  const words = phrase.toLowerCase().split(" ");
  const at = words.findIndex((w) => w === "spell" || w === "spells");
  if (at < 1 || words[at + 1]?.startsWith("card") || words.slice(0, at).some((w) => NOT_A_STACK_OBJECT.has(w))) return undefined;
  const joins = (w: string | undefined): boolean => w === "or" || w === "and/or";
  const after = words[at + 2];
  // "target creature spell or planeswalker spell": the second half is a spell too.
  if (joins(words[at + 1]) && after !== undefined && !after.startsWith("abilit") && !words.slice(at + 2).some((w) => w === "spell" || w === "spells")) return "mixed";
  return joins(words[at - 1]) ? "mixed" : "only";
}
