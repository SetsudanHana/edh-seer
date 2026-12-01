import type { Reason } from "@edh-seer/engine";
import type { Ability, CardTags, GameEvent, SubjectFilter } from "@edh-seer/tagger";
import { conjunctionKey, countedClassesOf, makesConjunction, tapCostClassesOf } from "./counted-classes.js";
import { ownSacrificeCost, sacrificesOnlyItsOwnTokens } from "./own-sacrifice.js";
export { conjunctionKey, countedClassesOf, makesConjunction, tapCostClassesOf };
import { CREATURE_SUBTYPES, LAND_SUBTYPES } from "@edh-seer/tagger/subtypes";
import { isEveryCreatureType } from "@edh-seer/tagger/characteristics";
import { tokenKindsWith } from "@edh-seer/tagger/token-kinds";
import crKeywords from "@edh-seer/tagger/cr-keywords" with { type: "json" };
/** The closed six, per CR 205.4a plus the un-set `host`/`elite`. A supertype is not a card type and
 *  must never be keyed as one -- see `impliedEntryThemeTags`. */
import type { DeckCard, Hierarchy } from "./types.js";
import { isEveryoneEdict, isZonedCardGrant, subjectMatches, graveyardFillMatches, counterAddMatches } from "./subject.js";
import { conditionalMark } from "./conditional-fill.js";
import { enterAsCopyAbilities, impliedEvents, preparedAbilities, impliedGraveyardEvents, impliedCounterEvents, isHistoric, isOutlaw, keywordAbilities, printedAllTypes, proliferateAbilities, selfFillTypes, selfLeavesTypes } from "./implied.js";
import { normalizeZoneEvent, tagKey, zoneEventKey } from "./zones.js";
import { parseStat } from "./stats.js";
import { joinMillScopes, millScopeOf } from "./mill-scope.js";
import { baseSetStrength, nodePower, pairsAsUpgrade, powerNeeds, raisedToken, readsPower } from "./base-pt-set.js";
import { hasMediatingToken } from "./tokens.js";
import { auraReachContext, eventReachesAura, namesAClass, removalReachesAura } from "./aura-reach.js";
import {
  copySentence, costReductionSentence, temporaryCopySentence, counterPresenceSentence, createsSentence,
  enterAsCopySentence, entersAsCopyOfSentence, fetchSentence, proliferateSentence, counterCostSentence, effectPhrase, phraseKindOf, creatureConditionSentence,
  boardCountFeedsScaling,
  type CountUse,
  lifeLostFeedsScaling,
  effectTargetNoun,
  emitSubjectNoun, graveyardEnablesRecursion, graveyardFeedsScaling, meldSentence, reasonSentence,
  staticGrantSentence, animatedKindredSentence, animatedCountSentence, typeGrantNoun, recursionTargetSentence, playFromTopSentence, extraLoyaltySentence, imprintSentence, tutorSentence, digsRatherThanSearches, winconSentence, thresholdSentence, countedNounPlural, graveyardThresholdSentence, auraHostSentence, processorSentence, doublesClassSentence, doublesSentence, landConditionSentence, delveSentence,
} from "./sentence.js";
import { basicTypeDemand, classifyLand, creatureTypeDemand } from "./land-conditions.js";
import { animatedKindreds, kindredReaching, namesKindred } from "./becomes-kindred.js";
import { SHARES_A_LAND_TYPE, hasBasicLandType } from "./fetch-land.js";
import { BASIC_LAND_TYPE_SET, SUPERTYPES, parseTypeLineAllFaces } from "./typeline.js";
import { enteringFaceName, faceDeckCards, graveyardFaceName, graveyardIdentity } from "./faces.js";
import { claimsNothing, isManaRider, isReflexiveTrigger, isRefusedTrigger, isSelfLoss } from "./claims.js";
import { magnitudeOf, mergeMagnitude } from "./edge-magnitude.js";
import type { LandTypes } from "./chosen-type.js";
import { caresAboutCreatureType, printedCreatureTypes, refuseUnresolvedChosenTypes } from "./chosen-type.js";

const list = (v: string | string[] | undefined): string[] =>
  v === undefined ? [] : Array.isArray(v) ? v : [v];

/** The four creature types a party is made of (CR 700.8). */
const PARTY = ["cleric", "rogue", "warrior", "wizard"];
/** Keywords whose second instance on one object adds nothing (CR 702, generated: `cr-keywords.json`). */
const REDUNDANT_KEYWORDS: ReadonlySet<string> = new Set(crKeywords.redundant);

/** Subjects `keyedOn` cut from a negated type list down to one member: they still key as the negation. */
const NARROWED_FROM_NEGATION = new WeakSet<object>();

/** A short human/grouping key for a subject: its subtype, else its type, else "any". */
export function themeSubjectKey(s: Partial<SubjectFilter>): string {
  return foldInstantSorcery(rawSubjectKey(s));
}

/** INSTANTS AND SORCERIES ARE ONE KEY (owner ruling 2026-09-27, #543; moved from the web to the key in
 *  #1170 PR 3). The engine keyed a reason on the type that matched (#507) and the client folded the two
 *  into one tag after the fact, in the Plan and in the main-theme match, but never in the headline, which
 *  read "instants" over six of the 71 decks. Folded here every reader sees one key.
 *
 *  A LABEL, NOT A MATCH. A reason's tag names its edge; what makes the edge is `subjectMatches` on the
 *  subject's own type list, which this does not touch. A recursion card that returns a sorcery still joins
 *  sorceries and refuses instants. What the fold does change is grouping: the two tags dedupe to one. */
const foldInstantSorcery = (key: string): string => (key === "instant" || key === "sorcery" ? "instant-sorcery" : key);

function rawSubjectKey(s: Partial<SubjectFilter>): string {
  // A NEGATION outranks the list it resolves to. `type` holds the six types "noncreature spell"
  // leaves, and taking the first of them keyed Valley Floodcaller as `cast:artifact` -- a wrong tag
  // for a card that excludes creatures, not one that names artifacts -- and cardThemeTags grouped
  // it with artifact-cast decks on the theme axis. A subtype is more specific still, so it keeps
  // priority over both.
  // A NAME outranks everything below it — it identifies ONE card, which is as specific as a subject
  // gets. Only 10 clauses in the derived corpus carry one, so the theme fragmentation this could
  // cause is bounded, and a name really is its own theme where it appears.
  if (s.named !== undefined) return s.named;
  // ...except a subject that NAMES one concrete type beside its negation ("nonartifact creature",
  // "noncreature artifact", #1383): its `type` is the class, and `notType` only narrows it, so it keys
  // as the type. A subject `keyedOn` cut from a negated LIST is not that (the single type is one
  // leftover of the negation), and `NARROWED_FROM_NEGATION` marks it.
  const negated = (s.notType?.length ?? 0) > 0 && list(s.type).length === 1 && !NARROWED_FROM_NEGATION.has(s) ? [] : s.notType ?? [];
  // A DISJUNCTION holds its type/subtype in the branches, so a subject with `anyOf` has neither on
  // the outside and would key as "any" — turning Prowl's `enters:creature` into `enters:any` and
  // regrouping it with every untyped trigger. The first branch is the one the text names first.
  // ...but a branch that names no class ("from your hand or graveyard") keys as the subject outside it.
  const first = s.anyOf?.[0];
  if (first !== undefined) { const k = themeSubjectKey(first); if (k !== "any") return k; }
  // An UMBRELLA outranks the list it resolves to, for the same reason a negation does: "permanent
  // spell" resolves to five concrete types, and taking the first keyed Hylda's Crown of Winter --
  // an Artifact -- as `cast:creature`, a wrong tag naming a class the card is not. It ranks BELOW
  // the negation, because "nonland permanent" is more precisely named by what it excludes, and that
  // is the key the panel's verdicts already carry.
  // THE PARTY IS ONE SUBJECT (overview persona rounds 2026-09-25, item 5): "each creature in your
  // party" derives as the four party types, and the first of them keyed a Wizard as `scales:cleric`.
  const subs = list(s.subtype);
  if (subs.length === PARTY.length && PARTY.every((t) => subs.includes(t))) return "party";
  return subs[0]
    ?? (negated.length ? `-${negated[0]}` : undefined)
    ?? s.umbrella
    ?? list(s.type)[0]
    ?? "any";
}

/** A MANA ROCK: a noncreature, nonland ARTIFACT with an ACTIVATED mana ability. Its own entry is
 *  the mana base, never a theme (#966, owner 2026-10-02: "Mana rocks are not a theme ... A mana
 *  source must not count toward cohesion or the theme"). MEASURED: the precon Multiverse Reforged,
 *  11 rocks, headlined "Artifacts (artifacts entering)" because each Signet implied `enters:artifact`.
 *  Only the card's OWN implied entry is dropped; its other theme tags and every edge are untouched
 *  (`impliedEntryThemeTags` is read by `cardThemeTags` and, for SUPPLY, `cardSupplyTags`, which keeps
 *  the rock's entry: the ruling covers theme and cohesion, not whether an artifact entered). A mana DORK is a creature and stays its tribe.
 *
 *  NARROWED after review: the bare "activated mana-generation" test matched 420 corpus cards --
 *  planeswalkers (Chandra's "+1: Add {R}{R}"), Equipment whose GRANTED "{T}: Add" is attributed to
 *  them (Paradise Mantle), Vehicles, 46 enchantments, an instant. Wakanda Forever's theme flipped
 *  equipments -> artifacts. An Equipment's or Vehicle's job is not mana, and an Equipment/Vehicle
 *  deck needs their entry, so both are excluded.
 *  CEILING: a rock whose derive has no mana-generation ability (Jeweled Lotus derives none) still
 *  themes; a Treasure MAKER (Smothering Tithe) has no activated mana ability and keeps its entry,
 *  deliberately. Enchantment mana sources (Utopia Sprawl, Cryptolith Rite, Gift of Paradise) are
 *  deliberately NOT rocks pending an owner call; Cultivator's Caravan (a Vehicle that is also a
 *  rock) keeps its entry, deliberately. */
export function isManaRock(tags: CardTags): boolean {
  const c = tags.characteristics;
  const types = (c?.types ?? []).map((t) => t.toLowerCase());
  const subtypes = (c?.subtypes ?? []).map((t) => t.toLowerCase());
  if (!types.includes("artifact")) return false;
  if (["land", "creature", "planeswalker"].some((t) => types.includes(t))) return false;
  if (subtypes.includes("equipment") || subtypes.includes("vehicle")) return false;
  // AN ACTIVATED MANA LINE THE CARD ITSELF USES (#1169 task 2b-2; it was an activated ability labelled `mana-generation`): Lotus Petal and the Eggs
  // (a sacrifice), a Signet, Sol Ring, The Golden Throne. A static grant (Resonating Lute gives the LANDS the ability), a trigger and a token maker are not one,
  // and Doubling Cube ("Double the amount of each type of unspent mana") adds nothing, so it has no line. Measured over the 32,065 derived cards: 340 rocks
  // before, 339 after (-Doubling Cube, -Resonating Lute, +The Golden Throne, whose derive had no mana-generation ability).
  return (tags.manaLines ?? []).some((l) => l.source === "activated");
}

/** The theme tags a card earns just by BEING a permanent that enters the battlefield.
 *
 *  `cardThemeTags` read a card's ABILITIES only, so a permanent's own entry contributed nothing:
 *  measured on `braids-mono-black-enchantress`, 36 of 75 nonlands ARE enchantments and only 8
 *  carried `enters:enchantment`, which is why that deck's cohesion read 0.14 once the fold stopped
 *  summing unrelated families into it.
 *
 *  Built off `impliedEvents` rather than re-derived, so the tag says exactly what the matcher
 *  claims -- one face at a time, no `cast` for a token (CR 111.7), a transform card's back face
 *  excluded. ENTRY ONLY: `impliedEvents` also pushes `cast` for every nonland and
 *  `attacks`/`combat-damage` for every creature, and adding those would make every nonland a
 *  `cast:` theme card and every creature an `attacks:` one -- a different and much larger claim.
 *
 *  Supply, never demand, so `cardCaresTags` does NOT get these and they enter `rankFreq` at
 *  `PRODUCER_SHARE` rather than at full weight.
 *
 *  KEYED AT THE SUBTYPE, not the card type, and the alternative was BUILT AND MEASURED rather than
 *  argued (spec §3). A type-level key LOST two subtype-level primaries -- `magar-spellslinger`
 *  `enters:treasure` and `rocket-the-mechanist` `enters:vehicle` both collapsing into
 *  `enters:artifact`, which is the exact collapse the family-ranking design was refused for -- and
 *  took distinct headlines to 20, under the incumbent 21. The subtype key loses none and takes
 *  distinct headlines to 29. Fragmentation is not a hazard here because `computeCohesion` FOLDS
 *  (`theme-fold.ts`), so a deck's Dragons are counted inside the creature family regardless. */
/** Whether a card's own SELF TRIGGER may be skipped from the theme: it is a (union) land, or, unless
 *  `keepRockEntry`, a mana rock (#966). `impliedEntryThemeTags` applies the land half per FACE (#1101)
 *  and the trigger skip refines it by the trigger's subject (`selfSubjectIsLand`), which names the face. */
function ownEntryExcluded(tags: CardTags, keepRockEntry: boolean): boolean {
  if ((tags.characteristics?.types ?? []).some((t) => t.toLowerCase() === "land")) return true;
  return !keepRockEntry && isManaRock(tags);
}

/** Does a SELF trigger's subject name the land face? A nonland TYPE or a nonland SUBTYPE ("When this
 *  Equipment enters" on Dowsing Dagger // Lost Vale says only `subtype: equipment`) names the front
 *  face, whose entry is a theme; an untyped subject on a land card is the land itself. */
const selfSubjectIsLand = (subject: SubjectFilter): boolean => {
  const list = (v: string | string[] | undefined): string[] => (v === undefined ? [] : Array.isArray(v) ? v : [v]).map((x) => x.toLowerCase());
  const types = list((subject as { type?: string | string[] }).type);
  const subtypes = list((subject as { subtype?: string | string[] }).subtype);
  if (types.length > 0) return types.includes("land");
  if (subtypes.length > 0) return subtypes.every((x) => LAND_SUBTYPES.has(x));
  return true;
};

function impliedEntryThemeTags(tags: CardTags, keepRockEntry = false): string[] {
  // Absent characteristics (partial fixtures, and any caller holding a hand-built CardTags) yield
  // NO entry tags rather than throwing -- a missing answer, never a crash.
  if (!tags.characteristics) return [];
  // A LAND'S OWN ENTRY IS THE MANA BASE, NEVER A THEME -- the same ruling that keeps a fetchland
  // naming Swamp out of synergy, and that puts ramp and tax in `ROLE_NOT_SYNERGY`. MEASURED, not
  // assumed: without this the first cut of this function themed **38 of 71 decks** on a basic land
  // type -- "islands entering" on 13, "swamps entering" on 8, "mountains entering" on 5 -- because
  // ~35 basics per deck out-count every real theme. A landfall deck still themes `enters:land`
  // through the payoffs that TRIGGER on it and the ramp that AUTHORS it; what is excluded is a
  // Island claiming to be a theme by existing.
  // PER FACE (#1101): `impliedEvents` already emits one entry per playable face, so the land
  // exclusion is applied to each ENTRY (below) rather than to the union `types` -- a creature // land
  // MDFC keeps its creature face's entry and drops only the land face's. The mana rock stays a
  // whole-card test.
  if (!keepRockEntry && isManaRock(tags)) return [];
  return impliedEvents(tags.characteristics)
    .filter((e) => e.verb === "enters")
    .filter((e) => ![e.subject.type ?? []].flat().some((t) => String(t).toLowerCase() === "land"))
    .flatMap((e) => {
      const n = normalizeZoneEvent(e);
      // ONE TAG PER SUBTYPE, not one keyed on the first (roadmap A9). `themeSubjectKey` returns a
      // single key and resolves subtypes with `list(subtype)[0]` -- the first as PRINTED -- so a
      // "Human Wizard" keyed `enters:human` and never `enters:wizard`, and printed order decided
      // which. Measured: `inalla`, a WIZARD deck, counted `enters:human` 15 against `enters:wizard`
      // 9, and `marchesa-legends-matter`, a LEGENDS deck, read the headline "humans entering".
      //
      // `themeSubjectKey` ITSELF IS NOT TOUCHED and must not be: it keys REASON tags, and the frozen
      // panel keys its cached verdicts on `producer|consumer|tag` -- the last attempt to compose
      // extra facts into that key cost 22 judging debt while changing no theme. Only the IMPLIED
      // entry fans out, and it has no Reason of its own. A card's AUTHORED emits keep first-subtype
      // keying above, so they stay consistent with the reason tags their edges carry.
      // A CHANGELING IS EVERY CREATURE TYPE, and fanning out over that is ~350 tags for one card.
      // `extractCharacteristics` replaces a changeling's subtypes with the whole CREATURE_SUBTYPES
      // list (printed ones FIRST), which is right for MATCHING -- a changeling really does satisfy
      // every typal payoff -- and nonsense as a THEME: measured, `tribal-tribal` went
      // "shapeshifters entering" -> "bears entering" and the corpus census nearly doubled,
      // 4,500 deck-tags -> 8,706. A changeling advertises its PRINTED type, which is subtypes[0].
      const changeling = isEveryCreatureType(tags.characteristics);
      const subtypes = changeling
        ? [n.subject.subtype ?? []].flat().slice(0, 1).map((x) => String(x).toLowerCase())
        : [n.subject.subtype ?? []].flat().map((x) => String(x).toLowerCase());
      // A SUPERTYPE IS NOT A CARD TYPE, and `splitTypeLine` does not separate them -- so
      // `Characteristics.types` for "Legendary Creature -- Human Rogue" is ["legendary","creature"]
      // and `themeSubjectKey`'s `list(type)[0]` fallback named a subtypeless legendary permanent
      // `legendary` INSTEAD OF its card type. Stripping them here makes a Legendary Artifact key
      // `enters:artifact`, which is what it is (roadmap A11).
      const typed = { ...n.subject, type: [n.subject.type ?? []].flat().map((t) => String(t).toLowerCase()).filter((t) => !SUPERTYPES.has(t)) };
      const keys = subtypes.length > 0
        ? subtypes.map((sub) => themeSubjectKey({ ...typed, subtype: sub }))
        : [themeSubjectKey(typed)];
      // LEGENDS MATTER IS A THEME AND HAD NO KEY. `SubjectFilter.legendary` already carries the fact
      // (09ce98d sets it on `selfSubject`); only the theme key was missing, so a legends deck read
      // its most common creature type instead -- `marchesa-legends-matter` headlined "humans
      // entering" on `enters:human` 28 against `enters:legendary` 10. `basic` is the other supertype
      // `selfSubject` carries and is out of scope by construction: it appears only on LANDS, whose
      // own entry is already excluded above.
      if (n.subject.legendary === true) keys.push("legendary");
      // A PLANESWALKER'S SUBTYPE IS A CHARACTER NAME, AND THE DECK'S IDENTITY IS THE CARD TYPE
      // (roadmap M2, owner-reported 2026-08-23). The A9 fan-out above emits one key per subtype and
      // the card-type key only when there is NO subtype, which is right for a creature — a Wizard
      // deck wants `enters:wizard`, not `enters:creature` — and wrong for a planeswalker, whose
      // subtype is Chandra or Jace. MEASURED: `mono-blue-plainswalker-control` runs EIGHTEEN
      // walkers and split them `enters:jace` 7 / `enters:teferi` 3, headlining "jaces entering" at
      // cohesion 0.11 — a 7-card theme named over an 18-card deck.
      //
      // ADDITIVE, NEVER A REPLACEMENT. Planeswalker subtypes are real typal identities (the
      // vocabulary work emits them separately for exactly that reason, and Chandra tribal exists),
      // so `enters:chandra` survives beside `enters:planeswalker` and a payoff that names one still
      // finds it. What changes is that a deck of MIXED walkers now has one tag to count.
      //
      // PLANESWALKER-ONLY, and the restraint is the whole design. Pushing every card's type here
      // would give every creature `enters:creature`, which is the universal-bucket failure three
      // theme designs have already died on.
      if ((tags.characteristics.types ?? []).some((t) => t.toLowerCase() === "planeswalker")) {
        keys.push("planeswalker");
      }
      return [...new Set(keys)].map((k) => zoneEventKey(n.verb, n.subject.zone, k));
    });
}

/** WHAT A SELF-ETB TRIGGER ACTUALLY WANTS (roadmap G1, owner's ruling 2026-08-21).
 *
 *  "When THIS creature enters, draw a card" and "whenever ANOTHER Wizard you control enters" were
 *  keyed to the same tag, and they are two different facts: the second is a demand for Wizards, the
 *  first is a demand for something that makes this card enter AGAIN -- flicker, a copy, a
 *  Panharmonicon. Keyed as `enters:<class>` demand, the self trigger claimed the deck wanted its own
 *  card type, at FULL weight against `PRODUCER_SHARE` 0.35 for supply.
 *
 *  THE DEMAND IS ON THE RE-FIRER, NOT ON THE ETB CARD, and that is what makes the tag discriminate.
 *  Flickering a vanilla creature does nothing, so the flicker card is the one that WATCHES for ETB
 *  abilities; the ETB card SUPPLIES them. Measured over the 71 decks before it was written: keyed
 *  the other way round (ETB card cares) it headlines 11 decks including one with a single flicker
 *  effect, which is the universal-bucket failure three theme designs have already died on; keyed
 *  this way it headlines 5, every one carrying 7 or more re-firers. Corpus: 369 self-ETB cards and
 *  109 re-firers of 2,745, so the tag's idf is 1.75 -- it cannot win by rarity either.
 *
 *  Ceilings, both recorded rather than built: the tag carries no TYPE, so an enchantment's ETB and a
 *  creature-only flicker read as the same demand; and self-bounce (Whitemane Lion) and reanimation
 *  re-fire an ETB too, but they are not in the owner's three and reanimation has its own theme. */
export const ETB_REFIRE = "etb-refire";

/** Effect kinds that make a permanent's entry trigger fire again.
 *
 *  `trigger-doubling` USED TO OVER-CLAIM HERE and the ceiling was recorded in this comment: Isshin
 *  doubles ATTACK triggers and Tekuthal proliferate, and both counted as ETB re-firers, so a deck
 *  could headline `etb-refire` on a card that doubles no entry at all. `Ability.doubles` now records
 *  WHICH triggers a doubler doubles, so the kind is no longer consulted bare — a doubler qualifies
 *  only when it names `enters`.
 *
 *  A DOUBLER WHOSE QUALIFIER THE CLOSED MAP CANNOT READ (Veyran, Wayta, Harmonic Prodigy) records no
 *  `doubles` and therefore no longer counts. A deliberate narrowing in the under-claiming direction:
 *  it was counting them on no evidence before.
 *
 *  The copy family remains wider than the `clone` kind (C4 matches copies on a printed cue, because
 *  a copy derives `token-generation` byte-identically to a token maker) — still a ceiling on a
 *  109-card population, not a reason to widen the predicate here. */
const REFIRE_KINDS: ReadonlySet<string> = new Set(["flicker", "clone"]);

const refiresEntries = (tags: CardTags): boolean =>
  tags.abilities.some((a) =>
    (a.effect?.kind !== undefined && REFIRE_KINDS.has(a.effect.kind))
    || (a.effect?.kind === "trigger-doubling" && (a.doubles ?? []).includes("enters")));

const hasSelfEntryTrigger = (tags: CardTags): boolean =>
  tags.abilities.some((a) => a.trigger?.subject?.self === true && a.trigger.verbs.includes("enters"));

/** AN EVENT ON THE OPPONENT'S PERMANENT IS NOT THIS DECK'S THEME (roadmap K3a, owner-judged
 *  2026-08-23). Beast Within gives the destroyed permanent's controller a 3/3, and Archon of Cruelty
 *  makes an OPPONENT sacrifice — both were counted toward "creatures entering" and "creatures dying"
 *  in decks whose payoffs say "you control", and both were judged FALSE. They were 2 of the 2 falses
 *  in the whole draw.
 *
 *  THE FILTER IS AT THE READ, NEVER IN THE KEY. Composing control into `themeSubjectKey` was tried
 *  on 2026-08-14 and cost **22 judging debt while changing no theme** — the frozen panel keys its
 *  verdicts on `producer|consumer|tag`, so re-keying detaches them. `theme-fold.ts` set the
 *  precedent: read-time, never a re-key.
 *
 *  **IT MUST NAME A PERMANENT, AND A BLANKET CONTROL TEST WOULD BE A WORSE DEFECT THAN THE ONE IT
 *  CLOSES.** Measured over the 71 decks, 454 emits carry `control: "opp"` and they split 239 naming
 *  a permanent against 215 naming the PLAYER — lose-life 90, damage-to-a-player 74. **Draining an
 *  opponent IS the deck doing its thing**: Gray Merchant of Asphodel is in that second group, and
 *  excluding it would delete the drain theme from every aristocrats deck in the corpus.
 *
 *  Only the EMIT side is filtered. 107 triggers carry `control: "opp"` and no judged claim names
 *  one — a card that WATCHES an opponent's board may well be an opponent-facing theme in its own
 *  right, and there is no measurement yet either way. */
function opponentsPermanent(subject: SubjectFilter | undefined): boolean {
  if (!subject || subject.control !== "opp") return false;
  return subject.type !== undefined || subject.subtype !== undefined || (subject.anyOf ?? []).some((b) => b.type !== undefined || b.subtype !== undefined);
}

/** A card's set of theme tags (for deck-frequency ranking): one per trigger verb, emit, and
 *  static effect. Mirrors the flat engine's produces∪cares membership. */
export function cardThemeTags(tags: CardTags): Set<string> {
  return themeTags(tags, false);
}

/** WHAT THE CARD'S OWN TEXT IS ABOUT (#1896), for a page that says it of ONE card: `cardThemeTags` without the two tags the deck
 *  count adds for a card merely EXISTING. A permanent's implied entry (`impliedEntryThemeTags`: an Angel is "Angel ETBs", every
 *  legendary is "Legends matter") counts the card as one of the many that enter, and a self entry trigger counts as `ETB_REFIRE`; both
 *  are right for a deck's census and false of a card read alone. Every authored trigger, emit and static is kept. */
export function authoredThemeTags(tags: CardTags): Set<string> {
  return themeTags(tags, false, true);
}

/** WHAT A CARD SUPPLIES, as opposed to what it THEMES (#966). Identical to `cardThemeTags` except a
 *  mana rock keeps its own implied entry: a Signet really IS an artifact entering, so it satisfies
 *  Akal Pakal's "if an artifact entered the battlefield under your control this turn" even though
 *  the owner ruling keeps it out of the deck's theme. Used by the deck-fit supply map only. */
export function cardSupplyTags(tags: CardTags): Set<string> {
  return themeTags(tags, true);
}

/** THE TAG KEY OF ONE TRIGGER OR EMIT, with the verb's implied class filled in (`zoneEventKey`) EXCEPT
 *  where the fill would be a lie (#1166 review). An untyped `dies` that is the card ITSELF (`self`, or
 *  the `trigger` ref -- The Falcon's "sacrifice it", Cabaretti Courtyard) keys on the card's OWN type:
 *  `dies:creature`, `dies:planeswalker`, else the first of its other types (`dies:land` for a fetch
 *  land or Flagstones of Trokair). Never the creature fill: a land is not a creature. Another ref
 *  (`sentence`: Turn Inside Out's "when IT dies" about a target creature) names some other object and
 *  keeps the fill. A class-less TOKEN an emit makes dies as the token's type, which is unknown here,
 *  so as SUPPLY it keys nothing; as a trigger it is the creature the ruling names. The other verbs'
 *  fill needs no card type and is unchanged. */
export function eventTagKey(e: GameEvent, ownTypes: readonly string[] | undefined): string {
  return eventTagKeys(e, ownTypes)[0]!;
}
/** Every key of the event: a card's own death is one per qualifying OWN type (Treasure Vault, an
 *  artifact land, is `dies:artifact` and `dies:land`), so the theme sets carry both. A reason keeps
 *  the single `eventTagKey`. */
export function eventTagKeys(e: GameEvent, ownTypes: readonly string[] | undefined): string[] {
  const key = themeSubjectKey(e.subject);
  if (e.verb === "dies" && key === "any" && (e.subject.self === true || e.subject.ref === "trigger")) {
    const own = [...new Set((ownTypes ?? []).map((t) => t.toLowerCase()).filter((t) => (CARD_TYPES_DIES as readonly string[]).includes(t)))];
    const ks = own.includes("creature") ? ["creature"] : own.includes("planeswalker") ? ["planeswalker"] : own;
    if (ks.length > 0) return ks.map((k) => zoneEventKey(e.verb, e.subject.zone, k));
  }
  return [zoneEventKey(e.verb, e.subject.zone, key)];
}
const CARD_TYPES_DIES = ["creature", "planeswalker", "land", "artifact", "enchantment", "battle"] as const;

/** `eventTagKeys` as SUPPLY drops a class-less token's death (see above). */
export function supplyTagKeys(e: GameEvent, ownTypes: readonly string[] | undefined): string[] {
  if (e.verb === "dies" && themeSubjectKey(e.subject) === "any" && e.subject.self !== true && e.subject.ref === undefined && e.subject.token === true) return [];
  return eventTagKeys(e, ownTypes);
}

/** The card itself: `self`, or the `trigger` ref a self trigger's own "it" resolves to (see `eventTagKeys`). */
function isSelfSubject(s: SubjectFilter | undefined): boolean {
  return s?.self === true || s?.ref === "trigger";
}

function themeTags(tags: CardTags, keepRockEntry: boolean, authoredOnly = false): Set<string> {
  const out = new Set<string>();
  if (!authoredOnly) for (const t of impliedEntryThemeTags(tags, keepRockEntry)) out.add(t);
  // BOTH SIDES carry the tag, because `rankFreq` is only computed for tags present in `deckFreq`,
  // which this function feeds. The demand half is added to `cardCaresTags` as well; the supply half
  // is not, so it rides at `PRODUCER_SHARE` like any other supply.
  if (refiresEntries(tags) || (!authoredOnly && hasSelfEntryTrigger(tags))) out.add(ETB_REFIRE);
  for (const a of tags.abilities) {
    // KEYED THE WAY A REASON TAG IS (zones.ts), so the theme axis and the edge agree on the string.
    // Byte-identical for every verb but one: `enters` was already `enters:`, `enters-graveyard` and
    // `dies` key on their own names, and a battlefield `leaves` stays `leaves:`. The exception is a
    // leave from a GRAVEYARD, which keys `leaves-graveyard:` -- and until 2026-09-05 (roadmap Y1b)
    // nothing emitted one, so this read `leaves:any` for 1,786 corpus recursion cards the moment
    // they did, and two of the 71 decks took "leaves the battlefield" as their headline theme on
    // the strength of their reanimation.
    if (a.trigger) for (const v of a.trigger.verbs) {
      // THE SELF TRIGGER MAY NOT RE-ADD AN ENTRY THE IMPLIED-ENTRY RULE DELIBERATELY EXCLUDES (#1097):
      // a Temple's "when this land enters" put `enters:land` on every Temple and fetch land. Creatures
      // keep it: their implied entry is keyed by SUBTYPE, so the self trigger is today's only source of
      // `enters:creature` (measured 4,007 -> 1,336 when skipped broadly -- not ruled). Supply keeps
      // it (`keepRockEntry`): a Temple really IS a land entering.
      // A modal DFC is a union-land card (creature // land), but its creature-face trigger names the
      // FRONT type: that one stays. A land skip therefore needs a subject that is untyped or "land".
      if (!keepRockEntry && v === "enters" && a.trigger.subject?.self === true && ownEntryExcluded(tags, false)
        && (isManaRock(tags) || selfSubjectIsLand(a.trigger.subject))) continue;
      // THE CARD'S OWN TRIGGER IS NOT A THEME OF ITS OWN CLASS (G1, owner 2026-08-21; `cardCaresTags`): "When Kairi dies" is not
      // Aristocrats, "Whenever Korvold attacks" is not Attack triggers. Only the one-card page asks (#1896); the deck count keeps it.
      if (authoredOnly && isSelfSubject(a.trigger.subject)) continue;
      const t = normalizeZoneEvent({ verb: v, subject: a.trigger.subject });
      for (const k of eventTagKeys(t, tags.characteristics?.types)) out.add(k);
    }
    for (const e of a.emits ?? []) {
      if (opponentsPermanent(e.subject)) continue;
      // A DEATH DAMAGE MAY CAUSE (#1734, `GameEvent.conditional`) CREDITS NO THEME: a burn spell or a damage sweep is not an aristocrats card, and its `dies:creature` key moved a deck's theme count.
      if (e.conditional === true) continue;
      // AN ORIGIN-ONLY CAST CREDITS NO THEME (#1665 review): its key `cast:spell` is the plain cast triggers' key, and they do not hear it, so counting it moved 25 decks' `cast:spell` theme count.
      if (e.originOnly === true) continue;
      // WHAT THE CARD DOES TO ITSELF IS NO THEME OF A ONE-CARD PAGE (#1896, owner 2026-12-01): its own sacrifice as a cost, a counter on itself, a
      // cast from its own graveyard. Themes come from what it does to OTHER cards. Under a self trigger, "it" (`ref: "trigger"`) is the card.
      // A CAST IT CAUSES IS NOT "Cast triggers" either: Data's discover has no cast trigger, and the tag's name says it does.
      // Nor is a modal header's supplied dilemma (#1349) "Facing a dilemma": Kairi's "choose one" does not trigger on one.
      if (authoredOnly && (e.subject.self === true || (e.subject.ref === "trigger" && isSelfSubject(a.trigger?.subject)) || e.verb === "cast" || e.verb === "face-a-dilemma")) continue;
      const t = normalizeZoneEvent(e);
      for (const k of supplyTagKeys(t, tags.characteristics?.types)) out.add(k);
    }
    // No subject requirement here, unlike the static EDGE below. Membership asks "is this card a
    // <kind> card?", which does not depend on knowing WHICH permanents it applies to. Requiring a
    // subject silenced every static whose recipient is unrecoverable -- Rage Reflection's
    // grant-ability records "double strike", the thing granted, not who receives it -- and across
    // the 71 calibration decks that stripped derived decks of their static themes, letting whatever
    // tag had the most raw volume win the axis instead.
    // An intercepted graveyard fill is exile-processing, not recursion (owner 2026-10-08, #1083).
    // A WATERBEND COUNT (#1815) is a payment for the card's OWN cost, not a discount on spells: it is no `cost-reduction` theme.
    if (a.kind === "static" && a.effect.kind && a.effect.costOf !== "waterbend") {
      out.add(`static:${a.effect.kind === "graveyard-recursion" && a.effect.intercepted === true ? "exile-processing" : a.effect.kind}`);
    }
  }
  return out;
}

/** The subset of `cardThemeTags` a card CARES about — its triggers, and nothing it merely does.
 *
 *  A deck's theme is what its payoffs watch for, not what its cards happen to emit. Measured on the
 *  owner's Sorin list: 20 cards emit life loss (mostly removal spells that drain incidentally)
 *  against 7 that trigger on casting a noncreature spell, so `cardThemeTags` — which counts triggers,
 *  emits and static effects indistinguishably — ranked the deck "lose life" while Charitable Levy,
 *  Sedgemoor Witch and Primal Amulet were the actual engine.
 *
 *  Deliberately a SEPARATE function rather than a flag on `cardThemeTags`: membership ("is this a
 *  lifegain card?") and identity ("is this a lifegain DECK?") are different questions, and the
 *  edge/theme-membership callers want the union. */
export function cardCaresTags(tags: CardTags): Set<string> {
  const out = new Set<string>();
  for (const a of tags.abilities) {
    // A SELF TRIGGER IS NOT A DEMAND FOR ITS OWN CLASS -- see `ETB_REFIRE` above. The `enters` case
    // has somewhere to go (the deck's re-firers); the others simply say nothing about what the deck
    // wants, so they are dropped rather than re-keyed. Left deliberately narrow: an extra combat is
    // the analogous supply for a self `attacks` trigger and is its own item.
    if (a.trigger && a.trigger.subject?.self !== true && !isReflexiveTrigger(a)) {
      for (const v of a.trigger.verbs) {
        // The zone is passed only so a graveyard leave/enter (a CARD, not a permanent) is not given
        // the permanent class; the key keeps its legacy spelling (`leaves:`, no `-graveyard`) here.
        const key = eventTagKey({ verb: v, subject: a.trigger.subject } as GameEvent, tags.characteristics?.types);
        out.add(key.startsWith(`${v}-graveyard:`) ? tagKey(v, key.slice(key.indexOf(":") + 1)) : key);
      }
    }
    // AN INTERVENING-IF CONDITION IS A DEMAND EVEN WHEN NO SINGLE CARD SATISFIES IT (owner,
    // 2026-08-20). "Whenever a permanent you control is put into a graveyard, IF IT HAD COUNTERS ON
    // IT" makes Yuna, Grand Summoner a counters payoff; "if a creature died this turn" makes Warlock
    // Class an aristocrats one. Neither fact reached the axis, because `cardCaresTags` read the
    // trigger's own verb and subject and nothing else — Yuna carried `counter-added:any` only as
    // SUPPLY (she places counters), never as demand.
    //
    // A cares tag forms NO edge, so this can only move the ranking layer: the acceptance test is
    // that population and panel stay byte-identical while themes and ratings move.
    for (const tag of a.conditionCares ?? []) out.add(tag);
  }
  // A PRINTED KEYWORD CAN CARRY A DEMAND TOO: delve's graveyard (`keywordAbilities`). Only the
  // condition tags are read here -- a keyword's TRIGGER (prowess, extort) still does not reach the
  // theme layer, the ceiling `keywordAbilities` states.
  for (const a of keywordAbilities(tags.characteristics)) for (const tag of a.conditionCares ?? []) out.add(tag);
  // THE RE-FIRER IS THE PAYOFF THAT WATCHES: a flicker, a copy or a trigger doubler is worth nothing
  // beside vanilla creatures and everything beside a deck full of entry triggers.
  if (refiresEntries(tags)) out.add(ETB_REFIRE);
  return out;
}

/** The card's characteristics expressed as a concrete subject, for static-edge matching. */
const FACE_DOWN_KEYWORDS = new Set(["morph", "megamorph", "disguise"]);
const faceDownable = (keywords: readonly string[] | undefined): boolean => (keywords ?? []).some((k) => FACE_DOWN_KEYWORDS.has(k.toLowerCase()));

export function characteristicsSubject(tags: CardTags, name?: string): SubjectFilter {
  const c = tags.characteristics;
  const types = c.types.map((t) => t.toLowerCase());
  const subtypes = c.subtypes.map((t) => t.toLowerCase());
  return {
    // The deck fact, on BOTH sides. `characteristicsSubject` is the CONSUMER argument in the
    // self-trigger identity gate below, so a commander's own emit — which carries `commander` after
    // markCommander — was tested against a printed subject that lacked it and failed, dropping the
    // card's self-triggers. The same both-sides lesson `legendary` records at 09ce98d: a one-sided
    // stamp deletes real edges instead of narrowing false ones.
    ...(c.commander === true ? { commander: true as const } : {}),
    // The card's own NAME, so a subject demanding one can be satisfied. Threaded from the DeckCard
    // rather than read off the tags, because `CardTags` carries an oracleId and characteristics and
    // has never carried the printed name. Only the callers that judge a card's identity pass it.
    ...(name !== undefined ? { named: name } : {}),
    ...(isHistoric(types, subtypes) ? { historic: true as const } : {}),
    // AND OUTLAW, as `selfSubject` stamps it on the implied events (#647): without it a Rogue could
    // not be its own implied attack, and the sentence read "When a Human attacks thanks to Nalia".
    ...(isOutlaw(subtypes) ? { outlaw: true as const } : {}),
    // The supertype is already in `types`, but `type` is an OR list on a consumer subject, so a
    // legendary demand cannot be expressed there. Lifted to its own flag, as historic is.
    ...(types.includes("legendary") ? { legendary: true as const } : {}),
    ...(types.includes("basic") ? { basic: true as const } : {}),
    ...(types.includes("snow") ? { snow: true as const } : {}),
    // PRINTED STATUSES a consumer can ask for (#896 task 3): a card with morph, megamorph or disguise
    // can be cast face down (CR 702.37, CR 702.168), and a card with no rules text has no abilities.
    // Without these, "a face-down creature you control" and "creatures you control with no abilities"
    // were met by nothing once the filter grammar stopped reading them as every creature.
    ...(faceDownable(c.keywords) || c.noAbilities ? { status: [...(faceDownable(c.keywords) ? ["face-down"] : []), ...(c.noAbilities ? ["no-abilities"] : [])] } : {}),
    // Printed keywords, for the static pass — this is the side a "creatures you control with flying"
    // anthem is matched AGAINST, so without it every such anthem either reaches everything (before
    // the filter existed) or nothing (after, if only one side were done).
    ...(c.keywords?.length ? { keyword: c.keywords.map((k) => k.toLowerCase()) } : {}),
    type: c.types.length ? c.types.map((t) => t.toLowerCase()) : undefined,
    // A printed two-type line is both (#1385): an unmarked multi-type producer list reads as an OR in `subjectMatches`.
    ...(printedAllTypes(types) ? { allTypes: printedAllTypes(types)! } : {}),
    subtype: c.subtypes.length ? c.subtypes.map((t) => t.toLowerCase()) : undefined,
    // The PRINTED colours are known, and none is a fact: `[]` says "colourless" where `undefined` would say "unrecorded", which
    // `subjectMatches` abstains on (#1360). Every colour reader there treats `[]` as it treated `undefined`.
    colors: c.colors,
    control: c.heldByOpponent === true ? "opp" : "you",
    token: c.token,
    power: parseStat(c.power),
    toughness: parseStat(c.toughness),
    manaValue: c.cmc,
  };
}

/** "its power", "that creature's toughness": the size is a stat of the creature that deals the damage, which is not the card unless the card is that creature. */
const OTHER_CREATURE_AMOUNT = /\b(?:its|their|that creature'?s?|enchanted creature'?s?|equipped creature'?s?) (?:power|toughness)\b/i;
function selfDealer(d: SubjectFilter): boolean {
  return d.colors === undefined && d.type === undefined && d.subtype === undefined && d.anyOf === undefined;
}

/** One authored emit as the matcher reads it: a damage emit carries its ability's `amount`, and a bare dealer the card's colours (#1344). Shared by `baseEvents` and
 *  `producerEventOrigins`, whose map is keyed on the event's JSON.
 *
 *  DERIVE NAMES THE DEALER (#1462). It reads the damage sentence's printed subject: a dealer typed from it ("each creature deals", "that creature deals", "enchanted creature deals", "target land deals", "it" after a
 *  trigger about a Beast you control) is another object and never the card; `self: true` ("this creature", the card's name, "it" after a trigger about the card) is the card. A SELF dealer gets the card's colours whatever the
 *  amount reads ("its power", "that creature's power": Terror of the Peaks, Murderous Redcap, Heartfire Hero), and a typed dealer stays unstamped, which `selfDealer` refuses. A BARE dealer (no type, no `self`) is a
 *  sentence derive could not read: it is the card ONLY WHEN NOTHING SAYS OTHERWISE, the old #1344 rule. Torbran's "a red source you control would deal damage" asks for the dealer's colour, and an authored damage emit's
 *  `dealer` was `{control: you}` with no colour, so Impact Tremors (a red enchantment) never met it. Refused for a bare dealer, where the stamp only abstains (the old behaviour): a granted ability (`grantedBy`: Barbed Field's
 *  enchanted land deals the damage) and an amount read off another creature ("equal to its power": Self-Destruct, Pain for All, Domri's Ambush). `[]` is colourless, a fact, and fails a coloured demand as it should.
 *  CEILING: `OTHER_CREATURE_AMOUNT` stays for the bare dealers derive cannot name. Measured 2026-11-02 after the dealer typing (derive-impact + guard census over every derived ability): about 20 derived damage abilities still
 *  carry a bare dealer with such an amount, each a pronoun whose antecedent the clause text does not hold: an activated "Sacrifice this creature: It deals damage equal to its power" whose cost is not in the clause text (Aerie Ouphes,
 *  Blazing Bomb, Hellhole Flailer, Cinder Shade, Flame Elemental, Voldaren Thrillseeker), "Choose a Giant creature you control. It deals" (Crush Underfoot), a reflexive "that creature's controller may have it deal" (Pandemonium).
 *  Before the typing the guard refused about 57 true self dealers (Terror of the Peaks, Murderous Redcap, Cacophony Scamp, Heartfire Hero, Spikeshot Elder, Gleeful Arsonist, Ziatora, Rupture) and admitted about 15 false ones
 *  (Rakdos Charm, Missy, Sarkhan the Mad, Saskia the Unyielding, Enchanter's Bane, Beastie Beatdown, Goblin Tinkerer, Aura Barbs, Stalking Yeti, Form of the Dinosaur, Dizzying Gaze, Rage Forger, Ingris Stingerquill,
 *  Swooping Pteranodon, the second half of Pain for All): both families are now read off the sentence. Deleting the regex would stamp the card's colour on those ~20 and on any future unread pronoun. */
function authoredEmit(a: CardTags["abilities"][number], e: GameEvent, tags: CardTags): GameEvent {
  return authoredEmitSized(a, opponentOwnedCounter(a, e, tags), tags);
}

/** A COUNTER THAT LANDS ON A PERMANENT AN OPPONENT CONTROLS (#1522 fix round), told from the card's own text where the emit's controller is unstated ("any"):
 *  - Yes Man's "Target opponent gains control of Yes Man. When they do, put a quest counter on Yes Man": a SELF counter in an ability whose trigger is a self `gains-control` by an opponent.
 *  - Jon Irenicus's "target opponent gains control of up to one target creature you control. Put two +1/+1 counters on it": an untyped +1/+1 counter beside, under the SAME trigger, an opponent's `gains-control` of a target (not Alexios's own handover, whose counter lands on yours as well; not Iroh's, whose counter is on your token).
 *  Without it `selfLeavesTypes` stamps a self counter `you` and `counterAddMatches` refuses an untyped +1/+1 one to an opponent consumer, losing Generous Patron and Kros. */
function opponentOwnedCounter(a: CardTags["abilities"][number], e: GameEvent, tags: CardTags): GameEvent {
  if (e.verb !== "counter-added" || e.subject.control !== "any") return e;
  const selfHandover = e.subject.self === true && a.trigger?.verbs.includes("gains-control") === true && a.trigger.subject.control === "opp" && a.trigger.subject.self === true;
  const untypedPlusOne = e.subject.self !== true && e.subject.counter === "+1/+1" && list(e.subject.type).length === 0 && list(e.subject.subtype).length === 0
    && tags.abilities.some((b) => JSON.stringify(b.trigger) === JSON.stringify(a.trigger) && (b.emits ?? []).some((x) => x.verb === "gains-control" && x.subject.control === "opp" && x.subject.scope === "target" && x.subject.self !== true));
  return selfHandover || untypedPlusOne ? { ...e, subject: { ...e.subject, control: "opp" } } : e;
}

function authoredEmitSized(a: CardTags["abilities"][number], e: GameEvent, tags: CardTags): GameEvent {
  const sized = a.amount !== undefined && DAMAGE_VERBS.has(e.verb) ? { ...e, amount: a.amount } : e;
  if (!(sized.dealer !== undefined && selfDealer(sized.dealer) && a.grantedBy === undefined && (sized.dealer.self === true || !OTHER_CREATURE_AMOUNT.test(a.amount ?? "")))) return sized;
  // A SPELL IS THE SOURCE OF ITS OWN DAMAGE (#1465): an instant's or sorcery's on-cast damage is dealt by that spell, so the dealer carries the card's spell types and a trigger on "an instant or sorcery spell you control
  // deals damage" (Syr Carah, Pyromancer's Swath, Rem Karolus, Flame Channeler) hears it. It used to reach her only through an untyped recipient, which a player-only recipient closes.
  // Not when the spell is not the dealer: a delayed trigger it sets up (Harsh Justice, Gaze of Pain: the attacking creature deals it), damage your creature deals ("target creature you control deals damage
  // equal to its power": Friendly Rivalry, Chocobo Kick; Ram Through's trample "excess damage"), or a REDIRECT (Harm's Way, Kor Chant, Shining Shoal: the original source deals it) -- those keep the bare
  // dealer, which no spell-typed trigger hears. "Equal to the power of the sacrificed creatures" (Soulblast, Morgue Burst, Olórin's Searing Light) is the spell's own damage, sized by a creature.
  // CEILING: only an `on-cast` ability of an instant or sorcery card is typed; a permanent's ability damage stays a bare dealer, and a split card's other half shares the card's types. Beastie Beatdown and
  // Compel Brutality are typed dealers since #1462 and never reach this line; Season of the Bold's "whenever you cast a spell, Season of the Bold deals 2 damage" mode
  // carries a trigger and is left bare, a missing answer (#1465 final review, 2026-11-02).
  const creatureDealt = a.trigger !== undefined || e.redirect === true || (sized.dealer.self !== true && /\bpower of (?:up to \w+ )?(?:other )?target creature\b|\bexcess damage\b/i.test(a.amount ?? ""));
  const spellTypes = a.kind === "on-cast" && !creatureDealt ? tags.characteristics.types.map((t) => t.toLowerCase()).filter((t) => t === "instant" || t === "sorcery") : [];
  return { ...sized, dealer: { ...sized.dealer, colors: tags.characteristics.colors, ...(spellTypes.length > 0 ? { type: spellTypes.length === 1 ? spellTypes[0]! : spellTypes } : {}) } };
}

/** A producer's events BEFORE anything is derived from them -- authored emits plus the card's own
 *  implied cast/enters, zone-normalized. Split out of `producerEvents` so the proliferate demand
 *  below can ask `impliedCounterEvents` the same question over the same input, rather than rebuilding
 *  the list and drifting from it. */
function baseEvents(tags: CardTags): GameEvent[] {
  const targeting = spellTargeting(tags);
  return [
    // A DAMAGE EMIT CARRIES ITS SIZE, the ability's own `amount`, so a trigger that requires one
    // ("exactly 1 damage", Ghyrson Starn) can tell Impact Tremors from Eidolon of the Great Revel.
    // A REFUSED TRIGGER'S ABILITY SUPPLIES NOTHING (#1253): see `Ability.claimsNothing`.
    ...tags.abilities.filter((a) => !isRefusedTrigger(a)).flatMap((a) => (a.emits ?? []).map((e) => authoredEmit(a, e, tags))),
    ...impliedEvents(tags.characteristics).filter((e) => !selfBarredCombat(tags, e)).map((e) => targeting.length && e.verb === "cast" ? { ...e, targeting } : e),
  ].map(normalizeZoneEvent);
}

/** A CREATURE THAT CANNOT ATTACK OR BLOCK SUPPLIES NEITHER (#1685; CR 508.1c, 509.1b, 510.1a): Grakk the Pacifist ("Grakk can't attack or block"), Vigean Hydropon, Gravecrawler ("This creature can't block"). The card's own unconditional
 *  restriction is `selfRestricts` (derive 577, `selfRestrictionOf`); it silences the card's IMPLIED `attacks` / `blocks` (and `combat-damage`, when both are barred: CR 510.1a) only, the baseline "a creature on the battlefield can attack" that `impliedEvents` supplies. A conditional
 *  restriction ("can't attack unless ...", "alone") is not stored as a restriction at all, so such a card still supplies it.
 *  `defender` (CR 702.3b) is read in `impliedEvents` (#1753). CEILING: a KEYWORD that forbids it is NOT read here -- decayed's reminder (Rot-Curse Rakshasa: "This creature can't block") -- and a whole-card node of a double-faced card (the report splits faces) would let one face's restriction bar the other's events. */
function selfBarredCombat(tags: CardTags, e: GameEvent): boolean {
  if (e.verb !== "attacks" && e.verb !== "blocks" && e.verb !== "combat-damage") return false;
  const barred = new Set(tags.abilities.filter((a) => a.selfRestricts === true).flatMap((a) => a.restricts ?? []));
  // CR 510.1a: only an attacking or a blocking creature assigns combat damage, so it is barred only when BOTH actions are (a can't-block creature still attacks and connects).
  if (e.verb === "combat-damage") return barred.has("attack") && barred.has("block");
  return barred.has(e.verb === "attacks" ? "attack" : "block");
}

/** Effects a player aims at their OWN creature when the text lets them pick any (owner, 2026-10-03). */
const HELPS_ITS_TARGET: ReadonlySet<string> = new Set(["pump", "counter-placement", "keyword-grant", "untap"]);

/** WHAT AN INSTANT OR SORCERY IS AIMED AT FOR ITS CASTER (#713, owner 2026-10-03). Each spell effect
 *  with a `target` subject that is a creature you control, or any creature when the effect helps it
 *  (a -1/-1 counter does not). Origin of Metalbending's second mode puts a +1/+1 counter on "target
 *  creature you control", so Leyline of Resonance copies it; its first mode destroys an opponent's
 *  artifact and states nothing. CEILING: an Aura spell also targets as it is cast and is not read
 *  here (its "enchant creature" is no `target` subject); heroic Aura decks are the upgrade path.
 *  CEILING: "targets ONLY a single" is not checked against a spell's OTHER targets, because the
 *  derived abilities do not carry a player target: Quick Draw ("target creature you control ...
 *  creatures target opponent controls ...") meets Leyline of Resonance and is the one false edge of
 *  27 on the 71 decks (2026-10-03). Upgrade path: count the mandatory targets per mode in derive. */
function spellTargeting(tags: CardTags): Partial<SubjectFilter>[] {
  const types = tags.characteristics.types.map((t) => t.toLowerCase());
  if (!types.includes("instant") && !types.includes("sorcery")) return [];
  const out: Partial<SubjectFilter>[] = [];
  for (const a of tags.abilities) {
    if (a.kind !== "on-cast") continue;
    const s = a.effect?.subject;
    if (!s || s.scope !== "target") continue;
    const kinds = [s.type].flat();
    if (!kinds.includes("creature")) continue;
    const harmful = (a.emits ?? []).some((e) => e.subject.counter === "-1/-1");
    const helps = HELPS_ITS_TARGET.has(a.effect.kind) && !harmful;
    if (s.control === "you" || ((s.control === "any" || s.control === undefined) && helps)) {
      out.push({ control: "you", type: "creature", ...(s.subtype !== undefined ? { subtype: s.subtype } : {}) });
    }
  }
  return out;
}

/** Does one of the spell's stated targets meet what the consumer's `targets` asks? Only the shapes
 *  the producer can state are checked -- a creature you control, by type and subtype -- and any other
 *  narrowing on the demand claims nothing, as an unstated relation always has. */
function targetingMeets(stated: readonly Partial<SubjectFilter>[] | undefined, want: Partial<SubjectFilter>): boolean {
  if (!stated?.length) return false;
  const { self, type, subtype, control, token, ...rest } = want;
  if (Object.keys(rest).length > 0) return false;
  if (control !== undefined && control !== "you" && control !== "any") return false;
  if (token === true) return false;
  const types = type === undefined ? undefined : [type].flat();
  if (types && !types.includes("creature") && !types.includes("permanent")) return false;
  return stated.some((t) => subtype === undefined || [subtype].flat().some((x) => [t.subtype].flat().includes(x)) || (self === true && t.subtype === undefined));
}

/** A producer card's canonical events: authored emits + self-implied cast/enters, all zone-
 *  normalized and deduped, then unioned with the graveyard-fill events those emits imply. */
// ONE CARD'S EVENTS ARE COMPUTED ONCE (build-static profile 2026-09-29): every pair re-derived both
// sides' events, 32k cards against their candidates. Keyed by the tags object, which nothing mutates
// after derivation; every caller only reads the list.
// STALE-SAFE the same way as `keywordAbilities`: the entry remembers the ability list, the
// characteristics and their keyword list it was read from. CEILING: an in-place edit of one ability is not seen.
const producerEventsCache = new WeakMap<CardTags, { from: [unknown, unknown, unknown]; out: GameEvent[] }>();
export function producerEvents(tags: CardTags): GameEvent[] {
  const hit = producerEventsCache.get(tags);
  const from: [unknown, unknown, unknown] = [tags.abilities, tags.characteristics, tags.characteristics.keywords];
  if (hit && hit.from.every((x, i) => x === from[i])) return hit.out;
  const out = Object.freeze(producerEventsUncached(tags)) as GameEvent[];
  producerEventsCache.set(tags, { from, out });
  return out;
}
function producerEventsUncached(tags: CardTags): GameEvent[] {
  const base = selfLeavesTypes(baseEvents(tags), tags.characteristics);
  const derived = [
    ...selfFillTypes(impliedGraveyardEvents(base), tags.characteristics),
    ...impliedCounterEvents(base),
  ];
  // A CONDITIONAL EVENT COMES AFTER THE CERTAIN ONES (#1734): the graveyard channels say one reason per tag and keep the first fill that meets it, so a card with a destroy and a damage fill reads as the sure one.
  const withDerived = [...base, ...derived].sort((x, y) => Number(x.conditional === true) - Number(y.conditional === true));
  const seen = new Set<string>();
  const out: GameEvent[] = [];
  for (const e of withDerived) {
    const k = JSON.stringify(e);
    if (!seen.has(k)) { seen.add(k); out.push(e); }
  }
  return out;
}

/** WHICH ABILITY SUPPLIES EACH OF THE PRODUCER'S EVENTS (ability routes, spec 2026-09-25): the same
 *  normalization `producerEvents` applies, one ability at a time. Key = `JSON.stringify(event)`,
 *  value = the lowest ability index that emits it. Implied events (cast, enters, dies) and the
 *  derived graveyard/counter events have no entry: nothing CAUSES them except the card existing.
 *  CEILING: two abilities emitting one event keep the lower index, so a route through the other one
 *  is not found. */
export function producerEventOrigins(tags: CardTags): Map<string, number> {
  const out = new Map<string, number>();
  tags.abilities.forEach((a, i) => {
    if (isRefusedTrigger(a)) return;
    // THE SAME EVENT `baseEvents` BUILDS, or the origin lookup (keyed on its JSON) misses.
    const own = (a.emits ?? []).map((e) => normalizeZoneEvent(authoredEmit(a, e, tags)));
    for (const e of selfLeavesTypes(own, tags.characteristics)) {
      const k = JSON.stringify(e);
      if (!out.has(k)) out.set(k, i);
    }
  });
  return out;
}

/** Does a combat consumer subject filter on anything beyond "is a creature" -- i.e. does it
 *  narrow which creature satisfies it, rather than accepting any of them? A bare subject, or one
 *  whose only type is `creature` (every attacker is one, so that narrows nothing), does not
 *  narrow. Anything else -- a subtype, a stats predicate ("power 4 or greater"), a counter, a
 *  chosenType or chosenColor, or a colors filter, or a token filter that isn't wildcarded -- is a real typal or
 *  statistical condition and narrows. */
function combatConsumerNarrows(subject: SubjectFilter): boolean {
  return combatNarrowsByType(subject) || combatNarrowsOffType(subject);
}

/** Does a recursion's subject name a CLASS of the deck the way a typed tutor does? The same bar
 *  the tutor pass sets -- a subtype (in the subject or an `anyOf` branch) or a stats predicate --
 *  plus a legendary supertype (Lara Croft), a conjunction of types, and a lone type outside the
 *  whole board (`loneTypeNarrows`). */
function recursionClassNarrows(s: SubjectFilter): boolean {
  // ALTERNATIVES NARROW WHEN EACH DOES (#896 task 3): "artifact spells and colorless spells" (Mystic
  // Forge) is an artifact OR a colourless spell, and each picks out cards; a colour counts inside a
  // branch, where it is the whole of what that alternative says.
  // A subtype in any alternative still narrows, as it always did ("target Plant, Treefolk, or land card").
  const subs = [...list(s.subtype), ...(s.anyOf ?? []).flatMap((b) => list(b.subtype))];
  if (subs.length > 0) return true;
  if (s.anyOf?.length) {
    const { anyOf, ...shared } = s;
    if (recursionClassNarrowsOne(shared)) return true;
    return anyOf.every((b) => recursionClassNarrowsOne({ ...shared, ...b } as SubjectFilter) || (b.colors?.length ?? 0) > 0);
  }
  return recursionClassNarrowsOne(s);
}

function recursionClassNarrowsOne(s: SubjectFilter): boolean {
  if (list(s.subtype).length > 0 || constantStats(s) || s.legendary === true) return true;
  return (s.allTypes?.length ?? 0) >= 2 || loneTypeNarrows(s);
}

/** A stat that NAMES a class: a constant bound. "Mana value X or less" (Profane Command) and a sum
 *  over several cards name none -- X is chosen as it resolves (#896 task 3). */
const constantStats = (s: Partial<SubjectFilter>): boolean => (s.stats ?? []).some((p) => p.variable !== true && p.total !== true);

/** A LONE TYPE OUTSIDE THE WHOLE BOARD NARROWS (owner ruling 2026-09-16, asked three times on
 *  Buried Ruin -> Scrap Trawler): "an artifact card", "an instant or sorcery card" pick out the
 *  cards of that type, and the 09-07 tutor ruling's own witness -- Mystical Tutor finding the
 *  combo's instant -- was refused by the subtype bar until this. The owner's word on the refusal:
 *  it was the dies-mesh reflex ("previously everything dying had this edge"), not a judgement on
 *  the relation. The fan-out was measured before it was taken: lone types admitted took the mesh
 *  census 449 -> 990 on 2026-09-10 (Buried Ruin, Myr Retriever, Trading Post, Scrap Trawler at 62
 *  cards each in the artifact decks). Every type in the subject and its branches must sit outside
 *  `WHOLE_DECK_TYPES`: "a creature card" (Worldly Tutor, Animate Dead) and "a land card" are still
 *  the board itself, the same line the board-count pass draws with `typedCount`. */
function loneTypeNarrows(s: SubjectFilter): boolean {
  // A NEGATION NAMES NO CLASS. "A noncreature, nonland card" (Narset, Parter of Veils) resolves to
  // the six remaining types, every one outside the whole board, and read as a type list it reached
  // 63 cards in a spellslinger deck on the first derive-143 measurement. Same rank
  // `themeSubjectKey` gives it: the negation outranks the list it resolves to.
  // ...but a negation beside ONE type ("a noncreature artifact card", #1383) names that type.
  if ((s.notType?.length ?? 0) > 0 && list(s.type).length !== 1) return false;
  const types = [...list(s.type), ...(s.anyOf ?? []).flatMap((b) => list(b.type))];
  return types.length > 0 && types.every((t) => !WHOLE_DECK_TYPES.has(t));
}

/** The member of a subtype or type LIST that the found card actually carries, for the tag key. "An
 *  Elemental, Island, or Mountain card" (Eclipsed Flamekin) reaching Smoldering Marsh is
 *  `tutor:mountain`; `themeSubjectKey` alone takes the first of the list and reported the Marsh
 *  as an Elemental -- the same wrong-class key the negation and `anyOf` cases already guard. */
function keyedOn(subject: SubjectFilter, found: SubjectFilter): SubjectFilter {
  const subs = list(subject.subtype);
  if (subs.length >= 2) {
    const hit = subs.find((s) => list(found.subtype).includes(s));
    return hit === undefined ? subject : { ...subject, subtype: hit };
  }
  // And one rung up, the TYPE list (issue #507): "an instant or sorcery card" reaching Reanimate is
  // `tutor:sorcery`, where the first of the list filed it under "Searching for instants".
  const types = list(subject.type);
  if (subs.length > 0 || types.length < 2) return subject;
  const hit = types.find((t) => list(found.type).includes(t));
  if (hit === undefined) return subject;
  const narrowed = { ...subject, type: hit };
  if ((subject.notType?.length ?? 0) > 0) NARROWED_FROM_NEGATION.add(narrowed);
  return narrowed;
}

/** THE BRANCH OF AN `anyOf` TRIGGER THE PRODUCER MEETS, for the REASON'S TAG (#1764). Canoptek Spyder hears "another nontoken artifact creature or Vehicle": `themeSubjectKey` keys an `anyOf` by its FIRST
 *  branch, so a Vehicle's own entering (Esika's Chariot) was tagged `enters:creature`, though the sentence ("When Esika's Chariot enters") is about the Vehicle branch. The key is taken from the first
 *  branch the producer's emit satisfies, tested on the TYPE LINE alone (as `producerCanBeHeard` does): the producer's own characteristics for its own event, else the emit's type and subtype.
 *  CEILING: when no branch is identifiable (an untyped emit meets every branch, or none is met), or the first branch is the one met, the subject is returned as it was and keys by its first branch, as before. */
function keyedOnBranch(heard: SubjectFilter, emit: SubjectFilter, p: DeckCard, h: Hierarchy): SubjectFilter {
  const { anyOf, ...shared } = heard;
  if (anyOf === undefined || anyOf.length < 2) return heard;
  const line = (x: Partial<SubjectFilter>): SubjectFilter => ({
    control: "any", token: null,
    ...(x.type !== undefined ? { type: x.type } : {}), ...(x.subtype !== undefined ? { subtype: x.subtype } : {}),
    ...(x.notType !== undefined ? { notType: x.notType } : {}), ...(x.allTypes !== undefined ? { allTypes: x.allTypes } : {}),
  });
  let mine: SubjectFilter;
  if (emit.self === true) { if (!p.tags) return heard; mine = characteristicsSubject(p.tags, p.card.name); }
  else if (list(emit.type).length > 0 || list(emit.subtype).length > 0) mine = line(emit);
  else return heard;
  const hit = anyOf.findIndex((b) => subjectMatches(mine, line({ ...shared, ...b }), h));
  if (hit <= 0) return heard;
  // The branch must name a class of its own: one that keys as "any" keeps the first branch's key.
  const branch = { ...shared, ...anyOf[hit]! } as SubjectFilter;
  return themeSubjectKey(branch) === "any" ? heard : branch;
}

/** THE BRANCH OF AN `anyOf` THE CONSUMER ASKED FOR, for the sentence only (#750): Bloodstained Mire's
 *  "a Swamp or Mountain" reaching Valakut is the Mountain. When the consumer names none of them
 *  ("a land"), every branch stays and the noun names them all. `keyedOn` is not widened instead: it
 *  also builds tags, and a tag is the panel's join key. */
function nounSubject(subject: SubjectFilter, found: SubjectFilter): SubjectFilter {
  const keyed = keyedOn(subject, found);
  const { anyOf, ...shared } = keyed;
  if (!anyOf?.length) return keyed;
  const wantSubs = [...list(found.subtype), ...(found.anyOf ?? []).flatMap((b) => list(b.subtype))];
  const wantTypes = [...list(found.type), ...(found.anyOf ?? []).flatMap((b) => list(b.type))];
  const hits = anyOf.filter((b) => list(b.subtype).some((x) => wantSubs.includes(x))
    || (list(b.subtype).length === 0 && list(b.type).some((x) => wantTypes.includes(x))));
  return hits.length === 1 ? { ...shared, ...hits[0] } : hits.length > 1 ? { ...shared, anyOf: hits } : keyed;
}

/** Does this combat consumer narrow via its type line -- a non-creature type, or any subtype?
 *  Exported because the census keys rows on type and subtype, so a shape narrowing THIS way already
 *  lands in its own row and needs no further marking. */
export function combatNarrowsByType(subject: SubjectFilter): boolean {
  const types = list(subject.type);
  if (types.length > 0 && !types.every((t) => t === "creature")) return true;
  return list(subject.subtype).length > 0;
}

/** Does it narrow via a dimension OUTSIDE the type line -- a stats predicate ("power 4 or greater"),
 *  a counter, a chosenType, a chosenColor, a colors filter, or a token filter? These are invisible to a
 *  type/subtype key, so two shapes can share a key and disagree about being self-supplied.
 *
 *  `token` narrows only when it demands a TOKEN. `token: false` means "nontoken", which nearly every
 *  creature already is -- treating it as a real condition let 14 triggers draw implied edges from the
 *  whole creature pool, a small copy of the mesh this gate exists to prevent. `token: true` is a
 *  genuine condition (Neyali, Temmet): a deck with no token makers never triggers it, and since
 *  `selfSubject` stamps `token: false` on every implied event, such a consumer correctly ends up with
 *  zero implied supply and surfaces in the census as a real hole -- we do not model a token attacking. */
function combatNarrowsOffType(subject: SubjectFilter): boolean {
  if (constantStats(subject)) return true;
  // A COMMANDER IS ONE OR TWO CARDS, so a combat consumer naming one is the narrowest shape there
  // is — the opposite of the deck-level state condition this gate exists to refuse. Without it
  // Kediss, Emberclaw Familiar's "whenever a commander you control deals combat damage" read as
  // generic combat, was judged self-supplied, and formed no edge at all — even to the commander.
  if (subject.commander === true) return true;
  if (subject.counter) return true;
  if (subject.chosenType || subject.chosenColor) return true;
  if ((subject.colors?.length ?? 0) > 0) return true;
  return subject.token === true;
}

/** Is this combat producer/consumer pair satisfied by the game itself rather than by any card?
 *
 *  **REVERSED FOR `attacks` (owner ruling 2026-09-27, #561) AND `blocks` (2026-10-27)**: every creature attacking now feeds an
 *  attack payoff -- measured +3,810 reasons on the 71 decks, panel and compass unchanged. What
 *  follows is the original argument, and it still governs `combat-damage`.
 *
 *  Attacking and dealing combat damage are normal game actions -- every creature does them, for
 *  free, in any deck that runs creatures. "Whenever a creature you control attacks" therefore
 *  needs no supplier: it is a deck-level state condition, not an event some other card provides.
 *  Supplying those consumers from every creature in the corpus would be a multi-million-edge mesh
 *  carrying no information -- the same failure `bea8dcd` removed for `cast:any`.
 *
 *  That only holds for the IMPLIED combat events `impliedEvents` synthesizes ("any creature can
 *  attack"), never for an AUTHORED attacks/combat-damage emit -- goad, Mage Slayer, Saskia and
 *  similar cards genuinely force or supply combat, and that is real information a generic combat
 *  consumer should receive. So the gate is keyed on the PRODUCER's `implied` flag, not just the
 *  consumer's shape.
 *
 *  A consumer that filters on WHICH creature attacks is a different thing: "whenever a Samurai or
 *  Warrior you control attacks" is a real typal payoff, and the creatures satisfying it are a real
 *  edge -- so is "whenever a creature with power 4 or greater attacks" (Garruk's Uprising). Note
 *  `type: creature` does NOT count as a filter here -- only creatures attack, so on a combat
 *  trigger it narrows nothing. */
export function combatSelfSupplied(producer: GameEvent, consumer: GameEvent): boolean {
  if (!COMBAT_VERBS.has(consumer.verb)) return false;
  // A CREATURE ATTACKING FEEDS AN ATTACK PAYOFF (owner ruling 2026-09-27, #561): Hellrider and
  // Shared Animosity sat under "nothing argues for keeping these" in a go-wide Goblin deck. The
  // ruling above is reversed for `attacks`; combat damage keeps it.
  if (consumer.verb === "attacks") return false;
  // `blocks` FOLLOWS `attacks` (owner ruling 2026-10-27, extending #561): every creature blocking feeds a block payoff, a keyword-narrowed one ("with defender", Perimeter
  // Captain) is fed by creatures with that keyword and a typal one by that type. A SELF consumer ("this creature blocks") stays unfed through `selfEtbSelfSupplied`.
  if (consumer.verb === "blocks") return false;
  if (!producer.implied) return false;
  return !combatConsumerNarrows(consumer.subject);
}

/** A consumer trigger that watches the card ITSELF, against a producer event that is only the
 *  producer existing. Sol Ring entering does not trigger "when Urza enters"; Lightning Bolt being
 *  cast does not trigger Nulldrifter's "when you cast THIS spell". Before this gate every permanent
 *  in the deck supplied every self-ETB and every spell supplied every self-cast -- 74% of all false
 *  edges in the 2026-08-05 precision measurement, in both tag populations.
 *
 *  Two producer events can never be the consumer entering:
 *    - an IMPLIED one — the producer merely being a permanent that entered. Same scoping as
 *      `combatSelfSupplied`, and for the same reason: an AUTHORED emit is a card that actually puts
 *      something onto the battlefield, and a blink or a reanimation genuinely does make the consumer
 *      re-enter and fire its own ETB, so dropping self-triggers outright would delete real edges.
 *    - a TOKEN one — `create` emits `enters`, but the thing that entered is a new object. However
 *      many tokens are made, none of them is the card watching its own entry. Authored, so the
 *      implied rule alone left 25 of these standing in the measured sample.
 *  Tokens remain real supply for every OTHER consumer: go-wide is the point of them. */
/** Effect kinds that describe what the DECK does rather than how two cards relate. A pairwise edge
 *  makes the same claim in every deck, which is exactly wrong for these: Sapphire Medallion in
 *  mono-red does nothing, and Ghostly Prison protects you the same however the other 99 are chosen.
 *  See the applies-to pass for the measured cost of leaving them in. */
// `win-game`, `extra-turn` and `extra-phase` join cost-reduction and tax for the same reason those
// two are here: they are deck ROLES, not pairwise claims. "This card wins the game" says the
// identical thing next to every other card in the deck, and an extra turn helps all 99 equally.
export const ROLE_NOT_SYNERGY: ReadonlySet<string> = new Set([
  "tax", "win-game", "extra-turn", "extra-phase",
]);

/** A SELF cost reduction reduces the card ITSELF, and its subject is the MEASURING STICK.
 *
 *  THE REVERSE EDGE WAS PROPOSED AND IS REFUSED, MEASURED 2026-08-19 (roadmap C2). "Big creatures
 *  make The Great Henge cheaper, so it is a `scales:`-family CONSUMER of power" is TRUE and it does
 *  not survive being counted: "greatest power among creatures you control" restricts NOTHING, so
 *  every creature satisfies the subject and the reverse edge reaches **33, 31 and 46 creatures** in
 *  the three calibration decks that run it — the IDENTICAL fan-out as the defect this guard was
 *  written to fix, where the Henge claimed to discount 45 creatures and became its deck's top card
 *  (129 false reasons). Reversing the arrow does not change the count, only the sentence.
 *
 *  The population is 10 self-reducers by the printed cue, and they share no shape: a board count
 *  including the OPPONENT's creatures (Blasphemous Act), a max-power (Great Henge) or max-mana-value
 *  (Sunderflock) reading, a stat THRESHOLD (Bolt Bend), event counts within a turn (Rowdy Research,
 *  Blood for the Blood God!), graveyard counts (Furygale Flocking, The Capitoline Triad) and a
 *  creature-TYPE-diversity count (Valiant Changeling). Three of the ten derive no subject at all.
 *
 *  WHAT WOULD DISCRIMINATE is a STAT-GATED reading — Bolt Bend's "if you control a creature with
 *  power 4 or greater" is a real claim about big creatures specifically, and `SubjectFilter.stats`
 *  already exists to say it. It is ONE card in 3 of the 71 decks and its threshold derives nowhere,
 *  so it is a roadmap item and not a line of code here.
 *
 *  The graveyard subset already has its channel and uses it: the scaling loop below forms
 *  `scales:` edges for any cost reducer whose count names a type.
 *
 *  The Great Henge reads "This spell costs {X} less to cast, where X is the greatest power among
 *  creatures you control" and derives `cost-reduction` with subject `{type: creature, control:
 *  you}` — the creatures whose power sets X, NOT a set of cards it makes cheaper. Read as an
 *  ordinary reducer it claimed to discount 45 creatures in one deck and became that deck's
 *  top-rated card. Owner caught it the day the family was admitted; measured at **129 false
 *  reasons across the 71 decks, all of them The Great Henge**, out of 5,596 cost-reduction reasons.
 *
 *  Corpus-wide the family is **11 of 64 cards deriving a cost reduction (17%)** — Blasphemous Act,
 *  Bolt Bend, Sunderflock, Rowdy Research, Valiant Changeling, Excalibur, Furygale Flocking, Blood
 *  for the Blood God!, The Capitoline Triad, Mutated Cultist and the Henge. Ten of the eleven match
 *  this cue; the eleventh (Mutated Cultist, "the NEXT SPELL you cast this turn costs {1} less") is
 *  genuinely other-reducing and must keep its edges, which is why the looser "costs {1} less to
 *  cast for each" phrasing is NOT a cue — it appears on both shapes.
 *
 *  THE RELATION IS REAL IN REVERSE and this guard does not capture it: big creatures make the Henge
 *  cheaper, so the Henge is a `scales:`-family CONSUMER of power, not a producer of discounts.
 *  Refusing the wrong direction beats stating it backwards; the reverse edge is its own item.
 *
 *  CEILING: card-scoped cue, so a card printing BOTH a self reduction and a real other-reduction
 *  loses the real one. None of the 64 does today. Clause scoping would need the clause text at
 *  match time, which the matcher does not carry. */
const reducesItself = (oracleText: string | undefined): boolean =>
  /\bthis spell costs\b|\bthis ability costs\b/i.test(oracleText ?? "");

/** A reduction on ACTIVATING an ability discounts a card that HAS one, and nothing else.
 *
 *  Forensic Gadgeteer's "activated abilities of artifacts you control cost {1} less to ACTIVATE"
 *  derives an ordinary `cost-reduction` over "artifacts you control", so it claimed to discount every
 *  artifact in the deck — including Servo Schematic, whose abilities are all TRIGGERED, and
 *  Stridehangar Automaton, whose abilities are all STATIC. Both judged FALSE.
 *
 *  **REFUSING THE WHOLE CARD WAS BUILT FIRST AND IS WRONG — measured, it deletes THREE REAL CLAIMS**
 *  (Thought Vessel, Transmutation Font, Dross Skullbomb, each judged real with the note "X is an
 *  artifact with activated abilities"). The discount is perfectly real; what it cannot reach is a
 *  consumer with no activated ability to pay for. So the printed cue selects the PRODUCER and the
 *  CONSUMER's own ability list decides, which is a fact the engine already carries.
 *
 *  Card-scoped cue, same ceiling as `reducesItself`: 2 in the derived corpus (Forensic Gadgeteer,
 *  Training Grounds) against **83 corpus cards** printing "less to activate". */
const reducesAnAbility = (oracleText: string | undefined): boolean =>
  /\bless to activate\b|\bactivated abilities .{0,40}\bcost\b/i.test(oracleText ?? "");

/** THE KIND OF ABILITY A REDUCER NAMES (#1500 review): "EXHAUST abilities of other permanents you control cost {2} less" (Boom Scholar), "EQUIP abilities you activate cost {1} less" (Bureau Headmaster, Nahiri, Bladehold
 *  War-Whip), Boast, Ninjutsu, Cycling, Power-up. It discounts only a card that HAS that keyword ability, and the craft ability every craft card now carries is none of them. Read off the line that carries the cue; a reducer naming
 *  no keyword ("activated abilities of artifacts you control") returns undefined and the consumer's own ability list decides, as before.
 *  CEILING: card-scoped like `reducesAnAbility`; the consumer's ability is found by Scryfall keyword or a line opening with the word, so a granted or quoted ability of that kind is not seen. */
const ABILITY_KIND = ["equip", "exhaust", "boast", "ninjutsu", "cycling", "power-up"] as const;
function reducedAbilityKind(oracleText: string | undefined): string | undefined {
  for (const line of (oracleText ?? "").split("\n")) {
    const l = line.toLowerCase();
    if (!reducesAnAbility(l)) continue;
    for (const kind of ABILITY_KIND) if (l.includes(`${kind} abilities`)) return kind;
  }
  return undefined;
}
/** The card prints that kind of ability: Scryfall lists it as a keyword, OR a line of the text opens with it ("Equip worthy {1}", Mjölnir, is no keyword; "Exhaust — {2}{R}: ..."). */
const hasAbilityKind = (card: { keywords?: readonly string[]; oracleText?: string }, kind: string): boolean =>
  (card.keywords ?? []).some((k) => k.toLowerCase().endsWith(kind))
  || (card.oracleText ?? "").split("\n").some((line) => line.toLowerCase().startsWith(kind));

/** A cost reduction cannot take generic mana below zero (CR 118.7), so "spells you cast cost {1}
 *  less" does NOTHING to a card costing exactly `{U}`.
 *
 *  FOUND BY THE OWNER, from two `uncertain` verdicts on the panel debt (2026-08-19) and not by any
 *  instrument here: Serah Farron -> K-9, Mark I `{U}` and The Water Crystal -> Nashi. Measured
 *  across the 71 decks, **740 of 5,482 cost-reduction reasons** target a consumer with no generic
 *  mana, over 208 distinct cards -- Baleful Strix `{U}{B}`, Birds of Paradise `{G}`, Archmage's
 *  Charm `{U}{U}{U}`.
 *
 *  `X` COUNTS AS GENERIC: it is chosen, so there is something to reduce. A consumer with no recorded
 *  mana cost is not refused -- a missing answer, never a wrong one.
 *
 *  IT IS PAIRWISE, and that is the answer to the owner's own caveat: a TAX effect on the table adds
 *  generic and the reduction then bites, which is exactly why both witnesses are `uncertain` rather
 *  than `false`. But that is a THREE-card statement, and every claim this engine makes is about two.
 *  In the two-card case there is nothing to reduce. */
const hasGenericMana = (manaCost: string | undefined): boolean => {
  if (!manaCost) return true; // not recorded — refuse nothing
  for (const m of manaCost.matchAll(/\{([^{}]+)\}/g)) {
    // THE AMOUNT, NOT THE SHAPE. `{0}` is a numeric symbol carrying ZERO generic mana, and a
    // reduction cannot take it below zero either — the first cut tested for a digit and kept
    // Mishra's Bauble, Urza's Bauble and Everflowing Chalice, 19 claims the guard exists to refuse.
    if (/^\d+$/.test(m[1]) && Number(m[1]) > 0) return true;
    if (/^[XYZ]$/i.test(m[1])) return true; // chosen, so there is something to reduce
  }
  return false;
};

/** The distinct activation costs a consumer's abilities print, for the CR 118.7 check on the
 *  activated side. `Ability.cost` is the real string `segment.ts`'s `classify()` split out (1,494 of
 *  1,501 activated abilities carry one), and its absence is the schema's own "not activated" marker
 *  — so an activated ability with an EMPTY cost falls through `hasGenericMana`'s "not recorded,
 *  refuse nothing" branch, which is the right direction for a guard. */
const activationCosts = (tags: CardTags | undefined): (string | undefined)[] =>
  [...new Set((tags?.abilities ?? []).filter((a) => a.kind === "activated").map((a) => a.cost))];

/** Mana in an activation cost, for the printed floor below. Non-mana components ("Sacrifice this
 *  artifact", "{T}") contribute nothing, which is the point: the floor is stated about the MANA in
 *  that cost. A symbol this cannot read counts as one mana, so an unparsed cost reads BIGGER and
 *  survives the floor — a wrong refusal deletes a real claim, a wrong keep costs one. */
const manaInCost = (cost: string | undefined): number => {
  let n = 0;
  for (const m of cost?.matchAll(/\{([^{}]+)\}/g) ?? []) {
    if (/^\d+$/.test(m[1])) n += Number(m[1]);
    else if (m[1].toUpperCase() !== "T" && m[1].toUpperCase() !== "Q") n += 1;
  }
  return n;
};

/** Does the reducer print the one-mana floor? Both derived ability-reducers do — Forensic Gadgeteer
 *  and Training Grounds carry the identical sentence — but it is NOT part of "costs less to
 *  activate", so a future reducer without one must not inherit it. 90 corpus cards match the
 *  ability-reducer cue; this is the narrower question asked separately. */
const reducesToAFloor = (oracleText: string | undefined): boolean =>
  /can't reduce the mana in that cost to less than one mana/i.test(oracleText ?? "");

/** Does the reduction take a COLOURED pip rather than generic mana? A BLANKET GUARD WOULD BE WRONG
 *  and measuring is what showed it: Defiler of Flesh ("costs {B} less"), Defiler of Dreams, Eluge
 *  and Morophon ("costs {W}{U}{B}{R}{G} less") really do reduce a `{U}` spell — Morophon makes it
 *  free. Of the 740 zero-generic claims, **17 have a reducer of this shape and must be KEPT**. */
const reducesColouredMana = (oracleText: string | undefined): boolean =>
  /costs?\s+\{[WUBRGC]\}[^.]{0,40}?less/i.test(oracleText ?? "");

/** AN ADDITIONAL COST IS ADDED BEFORE A REDUCTION IS SUBTRACTED, so a card with one is not safe to
 *  refuse however small its printed cost (owner's correction, 2026-08-19). CR 601.2f: "The total
 *  cost is the mana cost or alternative cost …, PLUS all additional costs and cost increases, AND
 *  MINUS all cost reductions." Everflowing Chalice is `{0}` with **Multikicker {2}** — kicked twice
 *  it totals {4}, and a reducer takes it to {3}. The first cut refused it.
 *
 *  THE LIST IS THE 17 KEYWORDS CR 702.x DEFINES WITH AN ADDITIONAL COST, plus `offspring` and
 *  `tiered`, which the owner named and which postdate the rules file entirely. **Deliberately NOT
 *  split into mana and non-mana additional costs**: the CR states most of them with a `[cost]`
 *  placeholder, so the split is not verifiable from the rules text, and being lenient here costs a
 *  handful of claims that should go while being strict would DELETE REAL ONES. A wrong refusal is
 *  the worse error for a guard.
 *
 *  Measured: **120 of the 4,304 corpus cards with zero generic mana (2.8%)** carry one — led by
 *  spree 17, buyback 15, splice 7, gift 6, multikicker 5. */
const ADDITIONAL_COST_KEYWORDS: ReadonlySet<string> = new Set([
  "buyback", "kicker", "multikicker", "entwine", "splice", "offering", "replicate", "conspire",
  "retrace", "escalate", "jump-start", "casualty", "squad", "bargain", "spree", "gift", "tiered",
  "offspring",
]);

const hasAdditionalCost = (tags: CardTags | undefined): boolean =>
  (tags?.characteristics.keywords ?? []).some((k) => ADDITIONAL_COST_KEYWORDS.has(k.toLowerCase()));

/** Card types that are PLAYED, never cast (CR 305.1) — a land can never be the consumer of a cost
 *  reduction, however broadly the reducer is worded. Checked against the card's whole type union so
 *  an Instant // Land modal DFC, which really is castable as its instant face, keeps its edge. */
const isLandOnly = (tags: CardTags): boolean =>
  tags.characteristics.types.length > 0 && tags.characteristics.types.every((t) => t === "land");

/** FLASH GIVEN TO AN INSTANT GIVES IT NOTHING (CR 702.8a: "You may play this card any time you could cast an instant"; #1708). Drops `flash` from a grant when the receiving card's types are
 *  instant only; a split, modal or Adventure card with any other face type keeps it (the union lists every face's types). */
const withoutNoopFlash = (grants: readonly string[] | undefined, tags: CardTags | undefined): string[] | undefined => {
  const types = tags?.characteristics?.types ?? [];
  const instantOnly = types.length > 0 && types.every((t) => t.toLowerCase() === "instant");
  return instantOnly ? grants?.filter((k) => k !== "flash") : grants?.slice();
};

/** Does this card return only cards IT exiled, and only ever exile an opponent's?
 *
 *  Two printed facts, both needed. "Exiled with <name>" says the returned set is one the engine
 *  cannot enumerate; "an opponent controls" says your own cards can never be in it. Either alone is
 *  not enough — Ghost Vacuum has the first and returns your graveyard's cards happily. */
const exilesOnlyOpponents = (oracleText: string | undefined): boolean =>
  /\bexiled with\b/i.test(oracleText ?? "") && (/\ban opponent controls\b/i.test(oracleText ?? "") || exilesOnlyBlockCounterparts(oracleText));
/** ...or whose only exile is of a creature BLOCKING OR BLOCKED BY it (Sisters of Stone Death's "Exile target creature blocking or blocked by Sisters of Stone Death", Wall of Nets' "exile all creatures blocked by this creature", #1570 review): only an opponent's creature blocks
 *  or is blocked by yours. Read by sentence, string tests only. CEILING: a combat counterpart other than blocking (a creature "dealt combat damage by" the card) is not read: no corpus card pairs it with "exiled with". */
function exilesOnlyBlockCounterparts(oracleText: string | undefined): boolean {
  const exiles = (oracleText ?? "").toLowerCase().split(/[.\n]/).filter((x) => x.includes("exile ") && !x.includes("exiled with"));
  return exiles.length > 0 && exiles.every((x) => x.includes("blocking or blocked by") || x.includes("blocked by"));
}

/** A recursion that returns only what the card ITSELF milled (#1732): "Mill four cards. Then put an instant, sorcery, or Faerie card from among the milled cards into your hand" (Free the Fae), "puts each Goblin card milled this way into their hand" (Grub's Command),
 *  "return a creature or planeswalker card milled this way to your hand" (Garruk's Lost Wolf). The verb must be a return / put in the same sentence as the self-set cue: a bare "milled this way" also counts ("gain 1 life for each creature card milled this way",
 *  Gorging Vulture) or triggers ("exile target ... from an opponent's graveyard", Saruman), and those are not a recursion from that set.
 *  Only when no OTHER sentence returns / casts from a graveyard: Wrenn and Realmbreaker mills for -2 and plays permanents from the graveyard under -7, so an outside fill still feeds it.
 *  CEILING: read per card, not per ability (the card-scoped shape of the cues below): a card whose self-milled return and whose graveyard return are two abilities is left paired, never refused, and a card that returns the milled set AND a card of its own choosing in one sentence is not read. The destination (hand, battlefield, library) separates a return from a counter put per milled card (The Wise Mothman). */
function recursionReadsOnlyItsOwnMill(oracleText: string | undefined): boolean {
  const sentences = (oracleText ?? "").replace(/\([^()]*\)/g, "").split(/[.\n]/);
  const own = (x: string): boolean => /\b(?:returns?|puts?)\b[^.]{0,200}\b(?:milled this way|from among the milled cards)\b/i.test(x) && /\b(?:hand|battlefield|library)\b/i.test(x);
  if (!sentences.some(own)) return false;
  return !sentences.some((x) => !own(x) && /\b(?:returns?|puts?|cast|play)\b[^.]{0,80}\b(?:from|in) [^.]{0,30}\bgraveyard/i.test(x));
}

/** A recursion restricted to cards the consumer's OWN earlier action put in the graveyard. "From among the cards milled this way" (Szarekh, the Silent King: it takes an artifact creature card of ITS mill; 10 corpus cards print that shape, #1577) is the same set.
 *  So is "For each creature that died this way, put a creature card from the graveyard of the player who controlled that creature ... onto the battlefield" (Glyph of Reincarnation, #1586): its "target Wall" is the BLOCKER that names the creatures it destroys, never a Wall it recurs, so derive's `graveyard-recursion:wall` was a demand no fill can meet (2,628 producers paired with it, census at 486).
 *  CEILING: the oracle returns "a creature card" from that graveyard, which any fill of it could supply, not only the destroyed creature; the cue refuses every fill, as for the other "this way" shapes, and the missing `graveyard-recursion:creature` demand is the derive defect behind it (not fixed here). */
const recursionIsSelfSupplied = (oracleText: string | undefined): boolean =>
  recursionReadsOnlyItsOwnMill(oracleText) || /\bfrom among (?:those|them)\b|\bfrom among the cards [a-z ]{0,20}this way\b|\bamong (?:the )?cards? (?:milled|discarded|revealed|exiled) this way\b|\bput into (?:a|your|their|its owner's) graveyard this way\b|\bput there [^.]{0,30}this turn\b|\bfrom the battlefield this turn\b|\bfor each creatures? (?:that )?(?:died|was destroyed) this way\b/i
    .test(oracleText ?? "");

/** An UNTYPED recursion on an ability that carries its own graveyard-entry trigger: it returns the
 *  object that trigger saw, never an arbitrary card someone else put there. Reached only AFTER the
 *  trigger-match skip above, so by here the fill is one the trigger does NOT see. */
/** A fill whose printed text names only opponents -- "target opponent", "each opponent", "an
 *  opponent" and never "each player" / "target player" -- lands in their graveyard. Card-scoped
 *  printed cue for the delve pass, the `recursionIsSelfSupplied` shape. */
function fillsOnlyOpponents(oracle: string | undefined): boolean {
  const t = oracle ?? "";
  // THE OPPONENT MUST BE THE ONE FILLING (2026-09-16, AF7c): Looter il-Kor "deals damage to an
  // opponent, draw a card, then discard a card" names an opponent and the discard is yours; the
  // bare word refused it from every delve spell. The verb after the player word is the test.
  return /\b(?:target|each|an) opponents?\s+(?:each\s+)?(?:mills?|discards?|sacrifices?|puts?|reveals?|exiles?)\b/i.test(t)
    && !/\b(?:each|target) player\b/i.test(t);
}

/** The printed text has another player DO the filling -- "each opponent sacrifices", "target
 *  player mills", "target players each mill", "that player puts" -- so a fill at `any` can land in
 *  an OPPONENT's graveyard. The player word must be the verb's subject: Looter il-Kor "deals damage
 *  to an opponent, draw a card, then discard a card" names an opponent and the discard is still
 *  yours. The mirror of `fillsOnlyOpponents`, for the opponent-count pass. */
function namesAnotherPlayer(oracle: string | undefined): boolean {
  return /\b(?:opponents?|players?)\s+(?:each\s+)?(?:mills?|discards?|sacrifices?|puts?)\b/i.test(oracle ?? "");
}

/** The mana value at or below which a real card counts as sacrifice fodder. See the fodder pass. */
const EXPENDABLE_MV = 2;

/** "Each player sacrifices a creature" -- a SYMMETRIC edict, which your own token answers on your
 *  side (owner ruling 2026-09-16; recall v6 #30 Bitterbloom Bearer -> Fleshbag Marauder). The
 *  emit's `control: "any"` alone cannot say so: "target player sacrifices" (Twisted Justice) and
 *  "each opponent sacrifices" (Vona's Hunger, Perilous Predicament) derive the same `any`, and your
 *  token feeds neither. Card-scoped printed cue, the shape of `recursionIsSelfSupplied`; the second
 *  branch is the per-player phase template ("at the beginning of each player's upkeep, that player
 *  sacrifices" -- Mana Vortex, Molder Slug, Stoneshaker Shaman). 131 corpus creature edicts carry
 *  `any`; the cue is what separates Innocent Blood from Wing Shards. */
const EACH_PLAYER_SACRIFICES = /\beach player(?:'s [\w ]{1,30}, that player)? sacrifices\b/i;
const GRAVEYARD_ENTRY_VERBS = new Set(["dies", "milled", "discarded", "sacrificed", "enters-graveyard"]);
function returnsWhatItsOwnTriggerSaw(a: CardTags["abilities"][number]): boolean {
  const s = a.effect.subject;
  if (!s || s.type !== undefined || s.subtype !== undefined) return false;
  return (a.trigger?.verbs ?? []).some((v) => GRAVEYARD_ENTRY_VERBS.has(v));
}

export function selfEtbSelfSupplied(producer: GameEvent, consumer: GameEvent): boolean {
  // AND COMBAT (#561 review): with attacks no longer self-supplied, the self twin of "this creature
  // or another creature you control attacks" matched every other creature's implied attack -- two
  // reasons per attacker, one reading "When <payoff> attacks thanks to <bear>". Another creature
  // attacking is never THIS one attacking; an authored combat emit (goad) still passes.
  if (consumer.verb !== "enters" && consumer.verb !== "cast" && !COMBAT_VERBS.has(consumer.verb)) return false;
  // Only the GRAVEYARD variant is excluded (it has its own matcher). `normalizeZoneEvent` stamps
  // zone "battlefield" on every enters event, so testing for an unset zone here would exclude
  // everything and make the gate dead code.
  if (consumer.subject.zone === "graveyard") return false;
  if (consumer.subject.self !== true) return false;
  // A FACE-DOWN PUT (manifest, cloak, "put ... onto the battlefield face down", #1682) has no abilities when it enters (CR 708.3), so it supplies no "When this creature enters" either.
  return producer.implied === true || producer.subject.token === true || producer.subject.status?.includes("face-down") === true;
}

/** Does a cast consumer filter on WHICH spell, or does every card in the deck satisfy it?
 *
 *  Only the bare umbrella counts as unconstrained. `spell` expands (PSEUDO_TYPE_SETS) to every
 *  nonland type, so it narrows nothing — but `permanent` excludes instants and sorceries, a named
 *  type excludes the rest, and a subtype/colour/stat/counter/token filter all narrow for real. */
function castConsumerNarrows(subject: SubjectFilter): boolean {
  // A DISJUNCTION NARROWS WHEN EVERY BRANCH DOES (Alania's "the first instant spell, the first
  // sorcery spell, or the first Otter spell", DERIVE 145, 2026-09-16): the outer subject carries
  // no type at all, and reading only it refused the trigger as the bare umbrella.
  if (subject.anyOf !== undefined && subject.anyOf.length > 0) {
    const { anyOf, ...shared } = subject;
    return anyOf.every((b) => castConsumerNarrows({ ...shared, ...b }));
  }
  if (subject.subtype !== undefined || subject.colors !== undefined) return true;
  if (subject.stats !== undefined || subject.chosenType === true || subject.chosenColor === true) return true;
  if (subject.historic === true) return true;
  // "Whenever you cast a LEGENDARY spell" (Rona, Herald of Invasion, #713) names which spell as
  // surely as "historic" does; read as the bare umbrella, no legend in the deck could untap Rona.
  if (subject.legendary === true) return true;
  // "a prepared spell" (Codie, Ravenous Codex) names which spell: only a prepare spell's cast meets it (CR 722.3d).
  if (subject.prepared === true) return true;
  // "a spell that targets this creature" (heroic) names which spell: one aimed at it (#713).
  if (subject.targets !== undefined) return true;
  if (subject.token !== null && subject.token !== undefined) return true;
  const types = Array.isArray(subject.type) ? subject.type : subject.type ? [subject.type] : [];
  return types.length > 0 && !(types.length === 1 && types[0] === "spell");
}

/** Is this cast pair satisfied by playing Magic rather than by any card?
 *
 *  Casting spells is what a deck does. "Whenever you cast a spell" (Aetherflux Reservoir, Birgi,
 *  Arjun, Managorger Hydra, Liberator) and "whenever you cast your SECOND spell each turn" (Ledger
 *  Shredder, Taigam, Tomb of Horrors Adventurer, Dreamtide Whale, Rammas Echor) are deck-level state
 *  conditions, not events another card supplies — every nonland card in the deck answers them, so
 *  the claim excludes nothing and carries no information. It is the registered rubric rule ("a claim
 *  that applies to a card merely for being an ordinary card is false") and 27 of the frozen panel's
 *  33 `generic` false claims are this one shape.
 *
 *  The same rule `combatSelfSupplied` applies to attacking, and keyed the same way: on the PRODUCER's
 *  `implied` flag. An AUTHORED cast emit is a card genuinely putting spells on the stack — Bolas's
 *  Citadel, Abstract Performance, Impulsivity — and that is real supply a spell-count payoff should
 *  receive.
 *
 *  A consumer that names WHICH spell keeps every supplier it has: magecraft, storm, a creature-spell
 *  or artifact-spell watcher. Note this also gates Glóin's "historic spell" — the engine cannot
 *  express historic, so its subject really is unconstrained today, and forming an edge with every
 *  spell in the deck was a wrong answer rather than a partial one. */
export function castSelfSupplied(producer: GameEvent, consumer: GameEvent): boolean {
  if (consumer.verb !== "cast") return false;
  if (!producer.implied) return false;
  return !castConsumerNarrows(consumer.subject);
}

/** The verbs `combatSelfSupplied` governs -- the ones a creature performs for free. Exported so the
 *  census can ask "is this row one of the ones that gate applies to" without restating the list. */
export const COMBAT_VERBS: ReadonlySet<string> = new Set(["attacks", "blocks", "combat-damage"]);

/** YOUR CAST OF A CARD AN OPPONENT OWNS ENTERS UNDER YOUR CONTROL, OWNED BY THEM (#1750; CR 400.3, CR 108.3, CR 608.3: a permanent spell becomes a permanent as it resolves). "Whenever a nonland permanent an opponent owns enters under your
 *  control" (Brainstealer Dragon, `owner: opp`) is heard by Gonti, Thief of Sanity, Opposition Agent, Nightveil Specter, which cast a card their cast emit says is theirs (`owner: opp`). Derive emits no enter beside such a cast, and one would meet every
 *  "whenever a creature enters under your control" consumer on a card that may be an instant, so the bridge is read HERE and only for a demand that STATES `owner: opp` (`eventMatches` drops the demand's `zone`: the cast is on the stack).
 *  The cast's TYPE is judged by the ordinary subject match after this (an `instant` / `sorcery` cast is no "nonland permanent": Memory Plunder, Taster of Wares, Tasha's -3 are refused there, pinned in enters-owner-1737.test.ts; removing a type clause here changed no pair, so none is kept).
 *  CEILING: a cast of "a spell" (type `spell`) or an untyped one could be an instant and is still read as possibly a permanent. A cast that states no owner (Hostage Taker's
 *  "another target creature or artifact": the card can be yours) is not read, and no enter is stated to a consumer that names no owner ("whenever a creature enters under your control" does not hear Gonti's stolen creature). */
function castEntersOpponentsCard(producer: GameEvent, consumer: GameEvent): boolean {
  if (consumer.verb !== "enters" || producer.verb !== "cast" || consumer.subject.owner !== "opp" || producer.subject.owner !== "opp" || producer.subject.control !== "you" || producer.implied === true) return false;
  return true;
}
/** Does the producer's event come from where the consumer's trigger demands?
 *
 *  ONE-DIRECTIONAL on purpose. A trigger that names no origin means "however it got there" and must
 *  keep matching everything it matches today — that is most triggers, so stamping origins onto
 *  producer emits costs nothing. A trigger that DOES name one ("enters from a graveyard",
 *  "casts a spell from your hand") is only satisfied by a producer that states the same origin: a
 *  producer that states none is not proof of anything, and admitting it is how River Kelpie ended up
 *  claiming Phantasmal Image and Omni-Changeling, which enter from hand, plus Trade Routes, which
 *  puts nothing onto the battlefield at all. Three of the frozen panel's false claims, one card.
 *
 *  The cost of the strictness is real and accepted: a genuine reanimation whose clause never recorded
 *  a `fromZone` loses its edge to these consumers. A missing answer beats a wrong one. */
/** CR 700.4: dies means "is put into a graveyard from the battlefield", so a death IS a leave and a
 *  `leaves` demand is met by a `dies` supply. Not the reverse -- a flicker, a bounce or an exile
 *  leaves without dying, and Ephemerate feeding Blood Artist is the wrong claim this exists to
 *  refuse. Two demands refuse the subsumption too: "leaves the battlefield WITHOUT DYING" (Dour
 *  Port-Mage, Taeko's "if it didn't die") and a leave from a GRAVEYARD (Desecrated Tomb, Fang), which
 *  shares no zone with a death. Measured 2026-09-05: 32 of the 71 corpus leaves-payoffs are the
 *  graveyard kind, and every death in their decks fed them. */
function verbSatisfies(producer: GameEvent, consumer: GameEvent): boolean {
  if (producer.verb === consumer.verb) return true;
  if (castEntersOpponentsCard(producer, consumer)) return true;
  if (consumer.verb === "leaves" && producer.verb === "dies"
    && consumer.subject.zone !== "graveyard" && consumer.subject.withoutDying !== true) return true;
  // DAMAGE TO A PLAYER IS LIFE LOSS (CR 120.3). A damage emit naming NO type is aimed at a player --
  // "each opponent" (220 corpus emits), "target opponent" (55), "any target" (451) -- and it feeds
  // a life-loss trigger the way a drain does; one aimed at a creature or planeswalker does not.
  // Found by Start your engines! (W9): every "whenever an opponent loses life" payoff saw drain
  // and nothing else. CEILING: COMBAT DAMAGE STAYS OUT. Every creature attacks, so a payoff that
  // accepted it would claim the whole deck -- a mesh, not a synergy. The upgrade path is a gate on
  // evasion, so an unblockable body feeds a life-loss payoff and a vanilla bear does not (W15).
  if (consumer.verb === "lose-life" && producer.verb === "non-combat-damage"
    && list(producer.subject.type).length === 0 && list(producer.subject.subtype).length === 0) return true;
  // THE RECEIVING SIDE (AF7d): "whenever this creature is dealt damage" is supplied by a damage emit
  // whose VICTIM it could be. Only an AUTHORED emit carries a `dealer`; an implied combat event's
  // victim is whoever blocks, unknown, and every creature attacks -- the same mesh the life-loss
  // bridge refuses. The victim's shape is judged in `damagedMatches`.
  return consumer.verb === "damaged" && (producer.verb === "non-combat-damage" || producer.verb === "combat-damage")
    && producer.dealer !== undefined;
}

/** The demands a stack origin is refused for: a spell does not leave the BATTLEFIELD, is not a creature exiled, and is not a permanent whose control changes. Its `enters` is another matter
 *  (Desertion puts the countered card onto the battlefield under your control), and a `enters-graveyard` of a spell card is a card entering a graveyard. */
const STACK_REFUSED: ReadonlySet<string> = new Set(["leaves", "exiled", "gains-control"]);
function originMatches(producer: SubjectFilter, consumer: SubjectFilter, verb: string): boolean {
  // A SPELL ON THE STACK IS NOT ON THE BATTLEFIELD (#1266): a leave, an exile or a steal whose subject comes from the stack (Reprieve, Defabricate, Commandeer) satisfies only a demand
  // that says so. Without this a consumer stating no origin ("whenever a creature leaves the battlefield", "when this leaves the battlefield") took it, since a spell subject matches any
  // card type. ONE EXCEPTION, NAMED BY ITS VERB: "whenever one or more other cards are put into exile from anywhere" (The War Doctor) is an `exiled` demand with no type, no origin and no
  // self, and a spell exiled from the stack IS a card put into exile (Spell Queller, Taigam, Torrential Gearhulk). A `leaves` demand is the battlefield in this engine and is never met from the stack.
  // CEILING: an untyped `exiled` demand is read as "from anywhere", so a card that means only permanents exiled and states no type would take a stack exile too; the War Doctor is the only one.
  if (producer.fromZone === "stack" && consumer.fromZone !== "stack" && STACK_REFUSED.has(verb)) {
    const fromAnywhere = verb === "exiled" && consumer.type === undefined && consumer.self !== true;
    if (!fromAnywhere) return false;
  }
  // "WHENEVER YOU CAST A SPELL YOU DON'T OWN" NEVER HEARS A CARD THE WORDS MAKE YOURS (#1608): a discover digs your own library (CR 701.57a), "Exile the top card of your library. You may cast that card" (Chandra, Torch of
  // Defiance) casts a card you own; such a cast says `owner: you`. The demand's `owner: opp` (Nita, Forum Conciliator; Vaan, Street Thief; Don Andres, the Renegade; Tasha, the Witch Queen) was read by nothing here.
  // CEILING: only a producer that STATES `owner: you`. A cast that states no owner (Future Sight, Galvanoth, a pile every player feeds: Etali, Primal Storm) still meets "a spell you don't own", as before.
  if ((verb === "cast" || verb === "land-play") && consumer.owner === "opp" && producer.owner === "you") return false;
  // ..."WHENEVER A NONLAND PERMANENT AN OPPONENT OWNS ENTERS UNDER YOUR CONTROL" NEVER HEARS A CARD YOU OWN (#1737; CR 400.3): a put out of your library, hand or graveyard (Primal Surge, Stitch Together, Revivify, a tutor to the battlefield) says
  // `owner: you` (derive, `putsOwnCard`) and met Brainstealer Dragon's `owner: opp`. A steal (`owner: opp`: Gruesome Encore, Edea) and a put that states no owner (Bribery, Animate Dead's and Reanimate's "a graveyard") are still heard.
  // CEILING: only a producer that STATES `owner: you`, or an implied enter / token you create (#1746, `castFrom` in `eventMatches`). "Return that card under its owner's control" (Long Road Home: `control: any`) states none and still meets it.
  if (verb === "enters" && consumer.owner === "opp" && producer.owner === "you") return false;
  if (consumer.fromZone === undefined) return true;
  // "WHENEVER YOU CAST A SPELL FROM YOUR LIBRARY / HAND / GRAVEYARD" NEVER HEARS A CARD AN OPPONENT OWNS (#1596 review; CR 400.3: an object that would go to a library, graveyard or hand other than its owner's goes to its
  // owner's, so each of those zones holds only its owner's cards). A stolen cast states the zone it left (`fromZone: library, owner: opp`, Xanathar, Guild Kingpin) and that zone is the OPPONENT's: it met Melek, Izzet Paragon's
  // "from your library", Mindleech Mass met Harness the Storm's "from your hand", Memory Plunder met Secrets of the Dead's "from your graveyard". The twin of the `notFromZone: hand` reading in subject.ts.
  // Only a `control: you` demand: "whenever A PLAYER casts a spell from a graveyard" (River Kelpie, Ash Zealot) is met by any player's graveyard. ("From their hand", Possibility Storm, is the next line.)
  // CEILING: the cast and land-play verbs only. An `enters` demand's `control` is who the permanent enters under, and its graveyard can be anyone's ("under your control from a graveyard"), so a PRODUCER's owner is not read against a `fromZone` there (#1737 reads only `owner: opp` on the demand, above).
  if ((verb === "cast" || verb === "land-play") && consumer.control === "you" && producer.owner === "opp" && (consumer.fromZone === "hand" || consumer.fromZone === "library" || consumer.fromZone === "graveyard")) return false;
  // ...AND "WHENEVER A PLAYER CASTS A SPELL FROM THEIR HAND" IS THE CASTER'S OWN HAND (#1608 review; CR 400.3 again: a hand holds only its owner's cards). YOUR cast of a card an opponent owns, out of that opponent's hand
  // (`control: you, owner: opp`: Sen Triplets, Extract Brain, Mindleech Mass, Silent-Blade Oni), is from a hand that is not the caster's, so Possibility Storm, Knowledge Pool and River Song's Diary do not hear it.
  // Hand only: "from a graveyard" (River Kelpie) and "from a library" name no one's zone and stay met by any player's. A producer whose caster is not you (`control: any / opp`) casts from its own hand and is not refused.
  if ((verb === "cast" || verb === "land-play") && consumer.control === "any" && consumer.fromZone === "hand" && producer.control === "you" && producer.owner === "opp") return false;
  // "Is put into exile FROM THE BATTLEFIELD" (God-Eternal Bontu, Urza's Sylex; #1495) is refused only by an exile that STATES another zone (Necropotence's "from your graveyard"). An exile stating none
  // is the common authored shape ("exile target creature you control") and stays allowed.
  // CEILING: an exile whose clause recorded no zone but is really from a graveyard or library is still admitted (Sauron, Teachings of the Kirin, Koh, Azula's second emit, #1495).
  if (verb === "exiled" && consumer.fromZone === "battlefield" && producer.fromZone === undefined) return true;
  return producer.fromZone === consumer.fromZone;
}

/** The verbs a consumer hears when something leaves: a mass class that may hold a token meets a token demand only here (#1579 part 3). */
const REMOVAL_VERBS: ReadonlySet<string> = new Set(["dies", "leaves", "exiled", "sacrifice"]);

/** Does a normalized producer event satisfy a normalized consumer trigger event? Verb equality
 *  plus the subject test the verb calls for -- graveyard fills and counter adds have their own
 *  matchers, everything else is plain subsumption. Shared by `directedReasons` and the event
 *  census so the two cannot drift: a census that counted supply differently from the matcher
 *  would report holes the engine does not actually have.
 *  CEILING: the census (`buildCensus`) and lines (`detectLines`) call it without `coTypes` (#1731), so a chosen creature fill's deck-gated reach to a bare artifact / enchantment card demand is drawn as an edge but not
 *  counted as that demand's supply; the evidence creature itself usually supplies it, so no hole is reported for it in practice. */
export function eventMatches(producer: GameEvent, consumer: GameEvent, h: Hierarchy, coTypes?: readonly string[]): boolean {
  if (!verbSatisfies(producer, consumer)) return false;
  // "A SPELL OR ABILITY AN OPPONENT CONTROLS CAUSES ..." (Sacred Ground, #1277, `Trigger.cause`): every producer the deck supplies is YOURS (your Strip Mine, a fetchland's sacrifice, your own Armageddon), and none is the opponent's spell or ability the
  // trigger waits on. A missing edge, never a wrong one. CEILING: an opponent's own Armageddon or Wasteland is no card of the deck, so a deck-mode analysis pairs nothing with such a trigger; an opponent-held token's event (`opponentHeld`) is refused with the rest.
  if (consumer.causeIs === "opp") return false;
  if (castEntersOpponentsCard(producer, consumer)) {
    const { zone: _stack, ...onStack } = consumer.subject;
    consumer = { ...consumer, subject: onStack };
  }
  // A TRIGGER ON THE MILL ACTION HEARS ONLY A MILL (#1444, CR 701.17a; owner 2026-11-06): "whenever a player mills" (Zellix, Glowing One) is not met by "look at the top card ... put it into your graveyard"
  // or manifest dread, which move the same cards without the keyword action. Derive stamps those `notMillAction`; they still feed every graveyard consumer (an `enters-graveyard` demand, recursion, delirium, a count).
  if (consumer.verb === "mill" && producer.verb === "mill" && producer.subject.notMillAction === true) return false;
  // "EXILED WHILE YOU'RE ACTIVATING A CRAFT ABILITY" (Market Gnome, #1500) hears only the exile a craft cost makes (`viaCraft`, stamped by derive on the craft ability's material exiles): an ordinary exile
  // or flicker is no craft cost. Read HERE and not in `subjectMatches`, where the identity gates compare an emit against a card's printed characteristics and would demand the card BE exiled by a craft.
  // The reverse is open on purpose: a craft exile is a real exile (CR 702.167a) and feeds an ordinary "whenever a permanent you control is exiled".
  if (consumer.subject.viaCraft === true && producer.subject.viaCraft !== true) return false;
  // THE MATERIAL IS NOT THE GNOME'S "creature": "this creature" types the self trigger `creature`, but the card is an ARTIFACT creature and a craft with artifact exiles it (702.167b), so an artifact emit failed the
  // type intersection below. The class is dropped for this one comparison; `directedReasons`' self gate then asks the real question, whether the emit's class (artifact, a Dinosaur, an Island) could BE this card.
  if (consumer.subject.viaCraft === true && consumer.subject.self === true && consumer.subject.type !== undefined) {
    const { type: _classOfThis, ...classless } = consumer.subject;
    consumer = { ...consumer, subject: classless };
  }
  // The trigger as printed, for the gates that ask whether it names WHICH spell: a `targets` met
  // below is stripped from `consumer`, and "a spell that targets this creature" must still narrow.
  const asked = consumer;
  // WHAT A SPELL TARGETS (`SubjectFilter.targets`, #896): checked against what the cast spell states
  // it is aimed at (`GameEvent.targeting`, #713). A spell that states nothing claims nothing, so "a
  // spell that targets this creature" is never read as every spell in the deck.
  if (consumer.subject.targets !== undefined) {
    if (!targetingMeets(producer.targeting, consumer.subject.targets)) return false;
    // Met here, so the class test below sees the spell's own class only (`subjectMatches` refuses
    // an unchecked `targets`, as every relation no producer states).
    const { targets: _met, ...subject } = consumer.subject;
    consumer = { ...consumer, subject };
  }
  // The same for the other relations no producer states (#896): whose ability it is, a
  // characteristic shared with another object, what happened to it this turn, and a name relation.
  const cs = consumer.subject;
  if (cs.abilityOf !== undefined || cs.shares !== undefined || cs.history?.length || cs.nameRelation !== undefined || cs.combatWith !== undefined || cs.condition !== undefined || cs.printedIn !== undefined || cs.relation !== undefined || cs.ref === "sentence") return false;
  // THE EVENT'S SIZE (2026-09-25): a trigger that requires one meets only a producer that states a
  // size satisfying it. An unknown size ("X", or none recorded) is refused -- a missing edge, never
  // a wrong one. Measured on the corpus: seven cards print such a trigger; Ghyrson Starn had been
  // joined to every pinger (Eidolon of the Great Revel's 2, Flame-Kin War Scout's 4).
  if (consumer.amountIs !== undefined && !sizeSatisfies(producer.amount, consumer.amountIs)) return false;
  // THE RECIPIENT GATE (#1458) READS ONLY AN AUTHORED EMIT (one with a `dealer`): an implied combat event's subject is the attacker itself and its recipient is unknown (whoever it hits or is blocked by), so it passes. Measured: without this line Rem Karolus lost 20,597 combat reasons.
  // DAMAGE TO A CREATURE (#1465): a trigger that needs the damage dealt to a creature (Soul-Scar Mage) is met only by an emit that CAN be a creature: its type list names creature, or it is untyped, targeted and not a player
  // ("any target": Lightning Bolt), or an anyOf branch is. Refused: a `player` subject, a planeswalker / battle-typed one (Lava Spike's second emit), and an untyped one that is not targeted (every painland, "each opponent":
  // Guttersnipe, Impact Tremors, Purphoros, "that land's controller").
  // CEILING: a creature-typed emit with control `any` passes for the opponent-creature trigger (a "target creature" removal can be aimed at an opponent's), and a FIGHT's damage (Wayta, Ulvenwald Tracker: the emit names your own
  // creature as the victim) is lost, as are three cards with their own derive defects (Satyr Firedancer, Flame Sweep, Ajani Unrelenting): 5 cards (the fight pair and the three) that can damage an opponent's creature stay unpaired.
  // The untyped recipients still passing as "could be a creature" were censused at 42 producers: 'a permanent or player' / 'that permanent or player' (Ghyrson Starn, Kelermorph: really can be creatures), and a player-only "them" (Razorkin Needlehead, Adrenaline Jockey, Scytheclaw Raptor,
  // Roiling Vortex; left untyped because stamping it flipped Davriel and Invasion of Eldraine to a reading that lost their opponent control) and a few unread objects (Hans Eriksson, Ojer Axonil, Gargantos, Batroc the Leaper).
  if (consumer.victimIs !== undefined && DAMAGE_VERBS.has(producer.verb) && producer.dealer !== undefined && !canReachRecipient(producer.subject, consumer.victimIs)) return false;
  // A TARGETING RESTRICTION IS A DEMAND NOTHING HERE CAN CHECK, so the trigger claims no producer.
  // `replacement.restricted` one layer over: keep the ability and its kind, claim no cards. Read on
  // the CONSUMER only — a producer's emit never states how a spell was targeted, so the field can
  // only ever be a demand, and reading it on the producer would be the `entersTapped` mistake (a
  // field describing the event, used to identify a card, silently deleting 29 real claims).
  //
  // MEASURED: 108 reasons across the 71 decks, from 3 cards — Leyline of Resonance 59 `cast:creature`
  // (it triggers on instants and sorceries; the `creature` is LEAKED out of the relative clause),
  // Vesuvan Duplimancy 36 `cast:creature` (head noun "a spell", so its whole type list is leaked),
  // Exterminator Magmarch 13 `cast:instant` (right noun, unchecked restriction). Seven cached panel
  // verdicts on these cards are FALSE against one REAL, and the REAL one is knowingly lost — see
  // `SubjectFilter.restricted`.
  if (consumer.subject.restricted === true) return false;
  // AN INSTANT-SPEED PRODUCER MEETS A COMBAT-STATE DEMAND WITHOUT NAMING IT -- when ITS CONTROLLER
  // PICKS THE VICTIM. Ayara's sac outlet eats your attacking creature in combat (owner ruling,
  // upheld 2026-08-22); a targeted kill at instant speed aims at the attacker. An edict at instant
  // speed does neither: "each opponent sacrifices a creature of their choice" lets the opponent
  // spare their attacker, and the owner judged Liliana's Triumph and Szat's Will -> Death Tyrant
  // FALSE on exactly that. So: your own permanent, or a target. The demand is dropped for this
  // comparison only; `subjectMatches` itself stays strict.
  const producerChooses = producer.subject.control === "you" || producer.subject.scope === "target";
  if (producer.instantSpeed === true && producerChooses && consumer.subject.combat !== undefined) {
    const { combat: _c, ...rest } = consumer.subject;
    consumer = { ...consumer, subject: rest };
  }
  // A CARD'S OWN CAST IS FROM YOUR HAND (#931): the implied cast states no origin, and "an instant
  // spell from your hand" (Ojer Pakpatiq, Jodah, Kiora, Gale; 26 corpus cast triggers) met none of
  // them. `subjectMatches` already reads an unstated origin as the hand for "from anywhere other
  // than your hand"; this is the same reading for the positive demand. An AUTHORED cast states its
  // own zone (Bolas's Citadel's library, an impulse draw's exile) and keeps it.
  const fromHand = producer.implied === true && producer.verb === "cast" && producer.subject.fromZone === undefined
    ? { ...producer.subject, fromZone: "hand" as const } : producer.subject;
  // ...AND A CARD OF YOUR DECK IS A SPELL YOU OWN (#1609; CR 108.3: a card's owner is the player who started the game with it in their deck). The implied cast of the card, and an authored cast of the card ITSELF
  // ("You may cast this card from your graveyard", Demilich: `self`), state no owner because the text has no reason to; "whenever you cast a spell you don't own" (Don Andres, the Renegade; Nita; Vaan; Tasha) heard
  // Lightning Bolt. This is a fact about the deck, not about the words, so it is read here and not in derive; a cast of ANOTHER card says whose it is in its emit (`owner: you / opp`, derive).
  const castFromOwned = (producer.verb === "cast" || producer.verb === "land-play") && (producer.implied === true || producer.subject.self === true) && fromHand.owner === undefined
    ? { ...fromHand, owner: "you" as const } : fromHand;
  // ...AND THE IMPLIED ENTER OF A CARD OF YOUR DECK, AND A TOKEN YOU CREATE, ARE PERMANENTS YOU OWN (#1746; CR 108.3, and CR 111.2: the player who creates a token owns it). "Whenever a nonland permanent an opponent owns enters under
  // your control" (Brainstealer Dragon, `owner: opp`) heard Wall of Omens' own entry and every token YOU create: 22,392 Dragon pairs at DERIVE 575 (19,388 cards, 2,581 token makers, 423 token rows). Read here, on the copy only `originMatches` sees, so
  // nothing else that reads `owner` (subject.ts, `notOwnedByYou`, `eventKey`, the producer dedupe) moves. Only `control: you`: an opponent's token (Forbidden Orchard) and `control: any` stay heard.
  // CEILING: an authored put that states no owner (Bribery, Animate Dead, Long Road Home's `control: any`) is still heard; and a token with no stated `control: you` (a maker whose clause lost its creator) is not read as yours.
  // REAL PARTNERS LOST WITH THEM (#1750): a card whose opponent-owned entry derive does not state, so only its own implied enter met the Dragon: a put out of an opponent's graveyard stored `control: opp` (Puppeteer Clique, Rakshasa Debaser,
  // Tariel, Bone Dancer, Agadeem Occultist) and a cast of an opponent's card that emits no enter (Gonti, Thief of Sanity, Hostage Taker, Opposition Agent).
  const castFrom = producer.verb === "enters" && castFromOwned.owner === undefined && producer.subject.control === "you"
    && (producer.implied === true || producer.subject.token === true)
    ? { ...castFromOwned, owner: "you" as const } : castFromOwned;
  // AN IMPULSE DRAW'S CAST IS HEARD ONLY BY A PAYOFF THAT ASKS WHERE IT CAME FROM (#1665, owner ruling 2026-11-17): "whenever you cast a spell from exile" and "from anywhere other than your hand" state an origin; a plain "whenever you cast
  // a spell", prowess or a class trigger states none and does not hear a cast derived only so those payoffs can (`GameEvent.originOnly`). The cast of the card itself (the implied event) is a different event and is heard as ever.
  if (producer.originOnly === true && consumer.subject.fromZone === undefined && consumer.subject.notFromZone === undefined) return false;
  if (!originMatches(castFrom, consumer.subject, consumer.verb)) return false;
  if (combatSelfSupplied(producer, consumer)) return false;
  if (castSelfSupplied(producer, asked)) return false;
  if (selfEtbSelfSupplied(producer, consumer)) return false;
  if (producer.verb === "enters" && producer.subject.zone === "graveyard") {
    // CEILING: this is the event channel and a back face's SELF fill keeps the BACK face's type here, which is right for a
    // leaves-the-battlefield trigger ("dies", "put into a graveyard from the battlefield": it looks back in time) and wrong for
    // "whenever an artifact card is put into your graveyard from anywhere", which sees the front face in the graveyard (712.8a).
    // Stored consumers of that shape typed artifact/enchantment/battle: 4 abilities on 2 cards (Ultron the Annihilator, Ultron's
    // Auxiliary); Overloaded Mage-Ring -> Ultron still claims "hits the graveyard". Not retyped: it needs the consumer's `fromZone`.
    // A MILL DOES NOT PROMISE A NONCREATURE, NONLAND CARD (#716), for a trigger ("whenever an
    // artifact card is put into your graveyard") exactly as for a recursion (`reanimatorEdges`).
    if (producer.milled === true && namesNoncreatureClass(consumer.subject)) return false;
    return graveyardFillMatches(producer.subject, consumer.subject, h, coTypes);
  }
  // SELF ON BOTH SIDES: a card adapting ITSELF cannot put the counter on another card's "this
  // creature" (Incubation Druid -> Evolution Witness, owner-judged FALSE 2026-08-22). The same
  // shape `selfEtbSelfSupplied` refuses for entries.
  // SELF ON BOTH SIDES IS TWO DIFFERENT CARDS: a producer doing X to ITSELF can never be the
  // consumer's "when THIS does X". Ulrich's "whenever this creature transforms" is not fed by
  // another werewolf transforming. Applied to the object events of AC11 batch 2 as it was to
  // counters (Incubation Druid -> Evolution Witness, owner-judged FALSE 2026-08-22); entries and
  // combat have their own gates above.
  if (SELF_BOTH_REFUSED.has(producer.verb) && producer.subject.self === true && consumer.subject.self === true) return false;
  // DAMAGE PREVENTED FROM A PERMANENT IS NOT DAMAGE PREVENTED FROM A PLAYER (#1403): Khârn the Betrayer's "If damage would be dealt to Khârn, prevent that damage" is a self reference, and
  // Selfless Squire's "whenever damage that would be dealt to YOU is prevented" is an untyped `you` subject (the trigger subject has no player flag). A self producer never feeds it.
  // CEILING: an untyped `you` consumer is read as the player; the one corpus consumer shaped so (2026-10-29) is Selfless Squire's.
  // CEILING: a TYPED prevented producer is not refused: about 30 keep one subject for "you and creatures you control" (Safe Passage, Endure, Heavy Fog), which really feed it, so the granted "this creature" prevention
  // of Torrent of Lava and Caduceus still does too -- a prevented emit carries no player-vs-permanent flag. Telling them apart needs `player: true` on prevented subjects, as damage has (derive 381).
  if (producer.verb === "prevented" && producer.subject.self === true && consumer.subject.control === "you" && consumer.subject.type === undefined && consumer.subject.self !== true) return false;
  // A removal is compared the way a placement is: by the counter KIND first (AC11 batch 1).
  if (producer.verb === "counter-added" || producer.verb === "counter-removed") return counterAddMatches(producer.subject, consumer.subject, h);
  // A DAMAGE EVENT HAS TWO PARTICIPANTS, AND A DEALER MUST BE COMPARED AGAINST A DEALER.
  //
  // A damage TRIGGER always names the source — "whenever another source you control deals exactly 1
  // damage" — because the receiving direction ("is dealt damage") is routed to `unknownTriggers` in
  // derive and never reaches here. The emit side was inconsistent: the IMPLIED combat event's
  // subject is the creature (the dealer), while an AUTHORED damage emit's subject is
  // `parseSubject(action.object)` — the victim, "each opponent". So the authored half was checking a
  // victim against a dealer and could never match.
  //
  // MEASURED WITNESS (owner's own case, 2026-08-27): Impact Tremors "deals 1 damage to each
  // opponent" takes 10 incoming `enters:creature` edges and formed ZERO outgoing ones in a deck
  // holding six cards that trigger on damage, Ghyrson Starn among them.
  //
  // `dealer ?? subject` is what makes this additive: only an authored damage emit sets `dealer`, so
  // the implied combat case falls back to exactly the comparison it makes today.
  // A DAMAGE TRIGGER WATCHES THE DEALER; A LIFE-LOSS TRIGGER WATCHES THE VICTIM. "Whenever a
  // source you control deals damage" is about who dealt it, so a damage producer is compared on
  // its `dealer`. The CR 120.3 bridge above lets a life-loss trigger accept a damage emit, and that
  // trigger names the player who LOSES the life -- the emit's subject -- never the dealer. Without
  // this line Impact Tremors (dealer: you) met Samut's "an opponent loses life" on the dealer and
  // was refused on the real corpus while the fixture passed (2026-09-05).
  if (producer.verb === "non-combat-damage" || producer.verb === "combat-damage") {
    if (consumer.verb === "damaged") return damagedMatches(producer.subject, consumer.subject, h);
    const side = consumer.verb === "lose-life" ? producer.subject : producer.dealer ?? producer.subject;
    // "A SPELL" IS NOT A PERMANENT'S DAMAGE (#1462). The type `spell` is the umbrella over every nonland card, so a creature dealer satisfied Rem Karolus' "if a spell would deal damage"; a creature's ability (a granted pinger) or combat damage is dealt by the permanent, never by a spell.
    // CEILING: only the bare `spell` consumer is refused a dealer typed by permanent types or subtypes; a dealer typed `spell`/`instant`/`sorcery`, or typed by nothing (a bare burn dealer), is unchanged.
    if (consumer.verb !== "lose-life" && list(consumer.subject.type).length === 1 && list(consumer.subject.type)[0] === "spell" && !consumer.subject.anyOf?.length
      && (list(side.type).length > 0 || list(side.subtype).length > 0) && !list(side.type).some((t) => t === "spell" || t === "instant" || t === "sorcery" || t === "card")) return false;
    return subjectMatches(side, consumer.subject, h);
  }
  // A MASS REMOVAL MEETS A TOKEN DEMAND (#1579 part 3, owner 2026-11-09): only when the consumer hears something LEAVE (a death, a leave, an exile, a sacrifice).
  // ...and an edict on everyone ("each player / each opponent sacrifices ...") is mass too (owner ruling 2026-11-09): read on a sacrifice or dies emit that the card authored.
  const removal = REMOVAL_VERBS.has(consumer.verb);
  const edict = removal && producer.implied !== true && (producer.verb === "sacrifice" || producer.verb === "dies") && isEveryoneEdict(producer.subject);
  return subjectMatches(producer.subject, consumer.subject, h, edict ? "edict" : removal);
}

/** The producer's stated size against the consumer's required one. Numbers only: "X" and anything
 *  unparsed answer no.
 *
 *  CEILING: implied COMBAT damage carries no size -- it is the creature's power -- so Dragonborn
 *  Champion's "5 or more damage to a player" refuses a 5-power attacker. Upgrade path: stamp
 *  `amount` from printed power on the implied combat event (`implied.ts`). */
function sizeSatisfies(amount: string | undefined, want: { op: "eq" | "gte"; value: number }): boolean {
  if (amount === undefined || !/^\d+$/.test(amount.trim())) return false;
  return sizeMeets(Number(amount), want);
}

/** A stated size against a trigger's required one. Exported so the suggestion shortlist
 *  (`suggest-static.ts`) filters on the same comparison the engine gates on. */
export function sizeMeets(n: number, want: { op: "eq" | "gte"; value: number }): boolean {
  return want.op === "eq" ? n === want.value : n >= want.value;
}

const DAMAGE_VERBS: ReadonlySet<string> = new Set(["non-combat-damage", "combat-damage"]);

/** A `damaged` trigger against a damage emit's VICTIM. A PLAYER AND A PERMANENT NEVER MEET: by the
 *  CR 120.3 convention above, an untyped victim ("each opponent", "any target") is a player, so it
 *  feeds "whenever you are dealt damage" (Darien) and "an opponent is dealt damage" (Chandra's
 *  Phoenix) and never Stuffy Doll -- Impact Tremors does not hurt the Doll. A typed victim ("each
 *  creature", Blasphemous Act; "target creature", a fight) feeds a permanent's trigger and never a
 *  player's. CEILING: "any target" (836 corpus emits) really can hit a creature and reads as a
 *  player here, so Lightning Bolt -> Stuffy Doll is a missing answer, not a wrong one. */
function damagedMatches(victim: SubjectFilter, consumer: SubjectFilter, h: Hierarchy): boolean {
  const victimIsPermanent = list(victim.type).length > 0 || list(victim.subtype).length > 0;
  const consumerIsPermanent = consumer.self === true || list(consumer.type).length > 0 || list(consumer.subtype).length > 0;
  if (victimIsPermanent !== consumerIsPermanent) return false;
  return subjectMatches(victim, consumer, h);
}

/** Can this damage DEALER be another card's self (or host)? A typed dealer whose type, subtype and control the card satisfies; for a host, a typed creature you control. A bare dealer (`{control: you}`) is the producer itself, a `self` dealer is the producer, an opponent's
 *  creature is never your card (#1471).
 *  CEILING: a dealer typed only by colour or keyword reads as bare. The largest real loss is 40 producers that GRANT a pinger ("Equipped / Enchanted creature has '{T}: This creature deals 1 damage to any target'": Hankyu, Fire Whip, Lightning Prowess,
 *  Heavy Arbalest, Viridian Longbow, Power of Fire, Psionic Gift): their dealer was bare, so they lost 253 reasons. Since #1462 derive types a granted "This creature deals" as the GRANTEE, read from the granting clause ("Equipped creature has" /
 *  "Enchanted creature has": a creature of any control; "Creatures you control have": a creature you control), so a typed dealer reaches Lu Xun and Kiyomaro as a host or self trigger judged on a creature; a grantee that is not a creature (Barbed Field's land) stays bare.
 *  Bare-dealer bites (Chocobo Kick, Tandem Takedown) never paired with a recipient-free self trigger (the old gate compared the victim), so nothing was lost there; #1462 types their dealer (a creature you control), which `dealerCanBe` reads.
 *  CEILING: Delirium ("target creature that player controls ... deals damage to the player") derives a control-`any` recipient and feeds every self trigger that names a player (#1474, recipient misreads). A modal trigger's mode (Bejeweled Warg) loses the word "combat", so its verb is non-combat-damage (pre-existing).
 */
function dealerCanBe(dealer: SubjectFilter, card: SubjectFilter | undefined, h: Hierarchy, trueHost = false): boolean {
  // A `self` dealer is the producer: never ANOTHER card's own trigger, never a granted one, but it can be the creature an Aura or Equipment's own host trigger watches (the Giant that fights can wear the Cloak).
  if ((dealer.self === true && !trueHost) || dealer.control === "opp") return false;
  const typed = list(dealer.type).length > 0 || list(dealer.subtype).length > 0 || (dealer.anyOf?.length ?? 0) > 0;
  if (!typed) return false;
  if (card === undefined) {
    const creature = (d: SubjectFilter): boolean => list(d.type).includes("creature") || list(d.type).includes("permanent") || list(d.subtype).length > 0 || (d.anyOf ?? []).some((b) => creature({ ...d, anyOf: undefined, ...b }));
    return creature(dealer);
  }
  const { zone: _zone, ...printed } = dealer;
  return subjectMatches(card, printed, h);
}

/** Can a damage emit's recipient be the one a consumer's trigger names (`GameEvent.victimIs`)? See the victim gate in `eventMatches`. One gate for every named recipient (#1465 creature forms, #1458 multiplier forms). */
function canReachRecipient(v: SubjectFilter, want: NonNullable<GameEvent["victimIs"]>): boolean {
  const mine = want === "opponent-creature" || want === "opponent" || want === "opponent-or-permanent";
  // The card itself is always YOUR permanent, and a thing you control is not an opponent's (Soul-Scar Mage, Torbran). A player may be you ("a player"), so `control: you` refuses only the opponent forms and a creature.
  if (v.self === true || (mine && v.control === "you")) return false;
  if (v.anyOf !== undefined && v.anyOf.length > 0) return v.anyOf.some((b) => canReachRecipient({ ...v, anyOf: undefined, ...b }, want));
  const typed = list(v.type).length > 0 || list(v.subtype).length > 0;
  switch (want) {
    case "opponent-or-permanent": return true;
    // An opponent / a player is not a permanent: a typed recipient (creature, planeswalker, battle, "permanent") cannot be one. "A player or battle" keeps a battle-typed (or "permanent"-typed) one.
    case "opponent": case "player": return !typed;
    case "player-or-battle": return !typed || list(v.type).includes("battle") || list(v.type).includes("permanent");
    case "creature": case "opponent-creature": break;
  }
  // A permanent can be a creature ("any target ... that permanent or player": Riddle of Lightning, Erratic Explosion); a planeswalker or battle cannot.
  if (list(v.type).length > 0) return list(v.type).includes("creature") || list(v.type).includes("permanent");
  if (list(v.subtype).length > 0) return true;
  if (v.player === true || v.control === "you") return false;
  // UNTYPED and not a player: the recipient could be a creature ("any target", "divided among any number of targets", an untargeted "each"). Derive types a player-only recipient (`player: true`).
  return true;
}

/** A counter-placing ability whose every counter goes on its own source: its self emit, else undefined. */
function ownCounters(a: CardTags["abilities"][number]): GameEvent | undefined {
  if (a.effect.kind !== "counter-placement") return undefined;
  const counters = (a.emits ?? []).filter((e) => e.verb === "counter-added");
  return counters.length > 0 && counters.every((e) => e.subject.self === true) ? counters[0] : undefined;
}

/** Repeatability of a triggered CONSUMER: a bare self-ETB ("when this enters": the card's OWN
 *  trigger, naming neither a type nor a subtype) is satisfied by its own single entry, so it is
 *  one-time; any other trigger fires each time its event recurs. ONLY THE CARD'S OWN (#1077): an
 *  untyped trigger that is not -- "whenever a source you control deals noncombat damage" (Chandra's
 *  Pyreling), "whenever you gain life" -- was read as this and every such link as one-time. */
function triggerRepeatability(subject: SubjectFilter): "triggered" | "oneshot" {
  const bare = list(subject.type).length === 0 && list(subject.subtype).length === 0;
  return subject.self === true && bare ? "oneshot" : "triggered";
}

/** A PRODUCER THAT SUPPLIES ITS EVENT ONCE (overview persona rounds 2026-09-25, item 6a): an instant
 *  or a sorcery, or the ability that supplied it is a cast trigger or sacrifices its own card (a
 *  fetchland). "Farseek -> Hedge Maze" read EVERY TIME because only the consumer was asked. */
/*  Beside it at the call site (issue #500): a card's OWN cast (the implied baseline event) happens
 *  once -- "When Kindred Discovery is cast, Harmonic Prodigy gets +1/+1" is one spell, not an
 *  engine. A delayed trigger (`delayedBy`) fires once per creation: a chapter's or a spell's is
 *  one-shot whatever feeds it, and one an activation creates is paid for, not free. NOT the
 *  consumer's `repeats: once` in general: Gray Merchant's self-ETB is once per ENTRY, and a
 *  repeatable flicker re-supplies the entry, so that link really is every time. The same holds on
 *  the cast side for a card that recasts ITSELF (`recastsItself`). An ACTIVATED ability carrying a
 *  trigger (Chandra, the Firebrand's "−2: When you next cast...") fires when paid for -- once, if
 *  paying spends the card itself (Thunderclap Drake: "Sacrifice this creature"). */
/** A TRIGGER THAT SACRIFICES ITS OWN SOURCE FIRES ONCE (issue #530): Mogg Bombers' "When another
 *  creature enters, sacrifice this creature and it deals 3 damage" is gone after the first creature.
 *  Derive splits the clause into a sacrifice-self ability and the effect, so the check reads every
 *  ability of the same clause, not only the one the link came through. */
function sacrificesItself(c: DeckCard, a: CardTags["abilities"][number]): boolean {
  const siblings = a.clause === undefined ? [a] : (c.tags?.abilities ?? []).filter((b) => b.clause === a.clause && b.kind === a.kind);
  return siblings.some((b) => (b.emits ?? []).some((e) => e.verb === "sacrifice" && e.subject.self === true));
}

/** A PROWESS-SHAPED TRIGGER IS A HELPER, NOT A SYNERGY (owner ruling 2026-09-27, #517): "whenever you
 *  cast a noncreature spell, this creature gets +1/+1 until end of turn" is not a reason Sol Ring or
 *  a Talisman is in the deck, yet it linked every one of them to Harmonic Prodigy and made it the hub
 *  of 29 of Inalla's 31 orbit routes. The link is kept -- the trigger is real -- under `prowess:`,
 *  which the page folds as a helper. Shared with `partners-core`, which confirms a demand by matching
 *  the engine's tag exactly. */
export function eventReasonTag(key: string, verb: string, a: Pick<CardTags["abilities"][number], "effect">): string {
  return verb === "cast" && a.effect.kind === "pump" && a.effect.subject?.self === true && key.startsWith("cast:")
    ? `prowess:${key.slice("cast:".length)}` : key;
}

/** A card whose own printing lets it be cast again: escape, retrace, or "you may cast <this card>
 *  from your graveyard" (Gravecrawler). Its single implied cast is really a repeatable one. */
function recastsItself(p: DeckCard): boolean {
  if ((p.tags?.characteristics.keywords ?? []).some((k) => /^(?:escape|retrace)$/i.test(k))) return true;
  const text = (p.card.oracleText ?? "").toLowerCase();
  const name = p.card.name.toLowerCase().split(" // ")[0];
  return text.includes("cast this card from your graveyard") || text.includes(`cast ${name} from your graveyard`)
    || text.includes(`cast ${name.split(",")[0]} from your graveyard`);
}

/** WHAT LEAVES IS A TOKEN (#1818 review): the token node's OWN leave (`self`, or the trigger's own object: Dragon Spirit's `ref: trigger`), or an emit whose subject is a TOKEN and nothing else a nontoken could be: "sacrifice a token", "destroy target creature token". A subject that also names another creature
 *  ("another creature or a token": Old Man Willow `other`, Anje, Maid of Dishonor `anyOf`; a token node whose ability sacrifices "another creature": the Demon, Heart-Piercer Manticore) can be a nontoken creature, so it is not gated: those keep their pair. */
function tokenLeaves(p: DeckCard, e: GameEvent): boolean {
  const s = e.subject;
  const tokenProducer = p.isToken === true || p.tags?.characteristics.token === true;
  if (tokenProducer && (s.self === true || s.ref === "trigger")) return true;
  return s.token === true && s.other !== true && (s.anyOf?.length ?? 0) === 0;
}

/** A GRANT WHOSE WHOLE PAYOFF IS RETURNING THE DYING CREATURE ITSELF HEARS NO TOKEN'S DEATH (#1818; CR 704.5d: "If a token is in a zone other than the battlefield, it ceases to exist"). "When this creature dies, return it to the battlefield tapped under its owner's control" (Not Dead After All,
 *  Malakir Rebirth, Infuse with Vitality, Undying Malice ... 19 cards) does nothing when the creature is a token, so a token's death (an Eldrazi Spawn or Scion its maker sacrifices: ~69 makers) is no trigger of it. Read off the granted clause's own words in the consumer's text: every quoted death
 *  grant of the card must be the bare return (with what only acts on the returned creature: its arrival state, a counter on it, "suspect it", a Role "attached to it"). A grant that pays anything else on death keeps its token pairs through that part: Fake Your Own Death ("and you create a Treasure token"),
 *  Kaya the Inexorable ("and create a 1/1 white Spirit creature token"). CEILING: the printed words of the quoted grant, a card with two quoted death grants is judged by all of them; Kaya's grant is aimed at a NONTOKEN creature, so a token death can never trigger it either, which is not read here. */
const RETURN_ONLY_GRANT = /^when this creature dies(?: or is put into exile(?: from the battlefield)?)?, (?:you may pay [^.]{0,40}\. if you do, |you may )?return (?:it|this card) (?:to the battlefield|to its owner's hand)(?: tapped)?(?: under (?:its owner's|your) control)?(?: with an? [+\-\d/]{1,8} counter on it)?(?: at the beginning of your next upkeep)?(?:,? (?:and|then) (?:suspect it|create an? [a-z ]{1,24} token attached to it))?\.?$/i;
function grantReturnsOnlyItself(c: DeckCard, a: Ability): boolean {
  if (a.grantedBy === undefined) return false;
  const quotes = [...(c.card.oracleText ?? "").matchAll(/["\u201c]([^"\u201d]{0,300})["\u201d]/g)].map((m) => m[1]!.trim()).filter((q) => /^when this creature dies\b/i.test(q));
  return quotes.length > 0 && quotes.every((q) => RETURN_ONLY_GRANT.test(q));
}

/** A CARD WHOSE OWN ENTRY BOUNCES IT ENTERS AGAIN AND AGAIN (owner ruling 2026-11-26, #1811): "When Acererak enters, if you haven't completed Tomb of Annihilation, return Acererak to its owner's hand and venture into the dungeon." The next cast enters it once more, so its single implied entry is
 *  a repeatable one, as a card that recasts itself is (`recastsItself`). Only the card's OWN enters trigger returning ITSELF to its owner's hand counts: a trigger of another permanent's entry ("When a Dragon you control enters, return this enchantment": the Dragonstorms), a bounce at another time (Cactuar's end
 *  step), and "return a creature you control" (Whitemane Lion), which names no card, do not. A condition that does not run out by itself does not stop it (Acererak's dungeon, Wild Wurm's coin flip). A condition the bounce itself defeats does (owner 2026-11-27): Glitch Interpreter's bounce manifests a face-down permanent,
 *  so "if you control no face-down permanents" fails on the next cast; Greenbelt Rampager's gives the energy it could not pay. Those two stay oneshot. No stored card has an unconditional one, or a "may".
 *  The text is the cue, with a derived own-leaves emit beside it (the effect kind is blanked on a producer, bounce being no payoff kind, so the emit is what is read).
 *  CEILING: read from the printed text (the enters line, the card's own name or "this <type>", no quoted ability), as `recastsItself` is. */
function bouncesItselfOnEntry(p: DeckCard): boolean {
  if (!(p.tags?.abilities ?? []).some((a) => (a.emits ?? []).some((e) => e.verb === "leaves" && e.subject.self === true))) return false;
  const face = (p.card.name.split(" // ")[0] ?? "").toLowerCase();
  const names = [...new Set([face, face.split(",")[0]!, face.replace(/ the .*/, "")])].filter((n) => n.length > 2).map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  const self = `(?:this [a-z]+|${names.join("|")})`;
  const line = new RegExp(`^(?:when|whenever) ${self} enters(?: the battlefield)?\\b[^"\\n]*\\breturn ${self} to (?:its|his|her|their) owner's hand`, "i");
  // The bounce feeds its own condition: it makes the face-down permanent or the energy whose absence returned it.
  const selfDefeating = /\breturn [^"\n]*owner's hand and (?:manifest|you get \{E\})/i;
  return (p.card.oracleText ?? "").split("\n").some((l) => line.test(l) && !selfDefeating.test(l));
}

/** WHAT A SAC OUTLET'S COST TAKES, when this event is the one that cost pays (#799): Carrion Feeder's
 *  "Sacrifice a creature: Put a +1/+1 counter on this creature" emits a death of YOUR creature from
 *  its cost, and the sentence read "When Carrion Feeder dies" -- about the outlet, which never died.
 *  Read off the cost text, not the emit's type, so an outlet taking "an artifact or creature" writes
 *  one sentence for both its emits and `claimCount` still sees one claim. An effect's own death (a
 *  "destroy target creature" behind the same cost) names any creature, not yours, and is left alone. */
function sacrificedTo(p: DeckCard, origin: number | undefined, e: { verb: string; subject: SubjectFilter }): string | undefined {
  if (origin === undefined || e.subject.self === true || e.subject.control !== "you") return undefined;
  if (e.verb !== "dies" && e.verb !== "sacrifice" && e.verb !== "leaves") return undefined;
  const a = p.tags?.abilities[origin];
  if (a?.kind !== "activated") return undefined;
  const m = /\bsacrifice (an?|another) ([^,:.]+)/i.exec(a.cost ?? "");
  return m ? `${m[1].toLowerCase()} ${m[2].trim()}` : undefined;
}

function oneShotProducer(p: DeckCard, ability: number | undefined): boolean {
  const types = p.tags?.characteristics.types ?? [];
  if (types.length > 0 && types.every((t) => t === "instant" || t === "sorcery")) return true;
  const a = ability === undefined ? undefined : p.tags?.abilities[ability];
  if (!a) return false;
  if (a.kind === "on-cast") return true;
  return /\bsacrifice (?:this|~)\b/i.test(a.cost ?? "") || (a.cost ?? "").toLowerCase().includes(`sacrifice ${p.card.name.toLowerCase()}`);
}

/** Drop reasons identical in every field a reader or a score can see. `impliedProducer` is excluded
 *  from the key because it is provenance rather than content — two reasons that say the same thing
 *  are one reason whether or not one of them came from an implied event.
 *
 *  Needed in BOTH entry points, not just `pairReasons`: the card-synergy view calls
 *  `directedReasons` directly, so a producer with two graveyard-fill events feeding a consumer with
 *  two recursion abilities printed the same line four times. It also stops those repeats inflating
 *  `reasons.length`, which is the edge score. */
export function dedupeReasons(reasons: Reason[]): Reason[] {
  const seen = new Set<string>();
  const out: Reason[] = [];
  // SAME CLAIM, TWO REPEAT TAGS: a card whose own entry is implied (once, #560) and ALSO authored by
  // its own text ("return this card to the battlefield") says one thing twice. The repeatable one
  // wins -- the text re-supplies the entry -- and the claim stays one row, as before the split.
  const byClaim = new Map<string, number>();
  for (const r of reasons) {
    // `magnitude` is display data on a claim, never a claim of its own (edge magnitude, 2026-09-29):
    // two readings of one claim collapse as before and keep the larger magnitude.
    const claim = JSON.stringify({ ...r, repeatability: undefined, impliedProducer: undefined, producerAbility: undefined, consumerAbility: undefined, magnitude: undefined, millScope: undefined, millOptional: undefined });
    // `millScope` is routing too (#721): it is stamped from the ability a reason points at, so two reasons
    // that differ only in it are one claim. They collapse and the kept row's scope is the join of both.
    const k = JSON.stringify({ ...r, impliedProducer: undefined, producerAbility: undefined, consumerAbility: undefined, magnitude: undefined, millScope: undefined, millOptional: undefined });
    const at = byClaim.get(claim);
    // Only a ONCE against a repeatable tag is this split; two repeatable tags (triggered and
    // activated) were two rows before and stay two. The merged row's key is recorded, so a later
    // exact duplicate of it (another ability index) still collapses.
    if (at !== undefined && (out[at]!.repeatability === "oneshot") !== (r.repeatability === "oneshot")) {
      if (r.repeatability !== "oneshot") out[at] = { ...out[at]!, repeatability: r.repeatability };
      const m = mergeMagnitude(out[at]!.magnitude, r.magnitude);
      if (m) out[at] = { ...out[at]!, magnitude: m };
      joinScopeInto(out, at, r);
      seen.add(k);
      continue;
    }
    // The ability indices are routing facts, never a distinct claim: two reasons that differ only in
    // which ability supplied them collapse exactly as before, and the first (lowest index) is kept.
    // CEILING: on the CONSUMER side too -- one event firing the consumer's abilities 0 and 2 keeps 0,
    // so a route continuing through ability 2 is not found. Split per ability only with a measured
    // before/after, since it would change the reason list the panel reads.
    if (!seen.has(k)) { seen.add(k); byClaim.set(claim, out.length); out.push(r); continue; }
    const at2 = byClaim.get(claim);
    const m = at2 !== undefined ? mergeMagnitude(out[at2]!.magnitude, r.magnitude) : undefined;
    if (m && at2 !== undefined) out[at2] = { ...out[at2]!, magnitude: m };
    if (at2 !== undefined) joinScopeInto(out, at2, r);
  }
  // A CONDITIONAL REASON IS THE SAME CLAIM AS A SURE ONE WITH ITS TAG AND TEXT (#1734): a card whose damage and destroy both fill the graveyard (Silver Bolt) says "a creature dies thanks to it" once, as the sure one.
  const sure = new Set(out.filter((r) => r.conditional !== true).map((r) => `${r.tag}\u0000${r.text}`));
  return out.filter((r) => r.conditional !== true || !sure.has(`${r.tag}\u0000${r.text}`));
}

/** A collapsed reason keeps the sides both readings hit (#721): `you` + `opp` is `any`. */
function joinScopeInto(out: Reason[], at: number, r: Reason): void {
  const scope = joinMillScopes([out[at]!.millScope, r.millScope]);
  if (scope !== undefined && scope !== out[at]!.millScope) out[at] = { ...out[at]!, millScope: scope };
  // `millOptional` is routing too (#1662): the merged reason is optional only if both readings are.
  if (out[at]!.millOptional && !r.millOptional) { const { millOptional: _o, ...rest } = out[at]!; out[at] = rest; }
}

/** How many DISTINCT CLAIMS a reason set makes — the edge score, and not `reasons.length`.
 *
 *  ONE TRIGGER WITH A CHAIN OF EFFECTS IS ONE CLAIM. Archon of Cruelty's single entry trigger
 *  ("target opponent sacrifices a creature, discards a card and loses 3 life; you draw a card and
 *  gain 3 life") derives SIX reasons that are byte-identical in tag and text and differ only in
 *  `effectKind` — forced-sacrifice, (none), player-life-loss, draw-card, lifegain, drain — so every
 *  reanimation spell in the deck scored 6 against it while a one-payoff creature off the identical
 *  trigger scored 1. Measured across the 71 decks: **9,268 of 40,563 reasons (22.8%) sit in a
 *  duplicate (tag, text) group**, 4,010 groups over 3,985 edges (12.4%), sized 2x 3,012 · 3x 808 ·
 *  4x 160 · 6x 30 — and **64 of 71 decks re-order their top ten edges** when the duplicates stop
 *  counting. That is chain LENGTH driving the ranking, which is the magnitude axis wearing a
 *  disguise; magnitude belongs to `impactEdgeWeight` (max per distinct tag, already immune to this)
 *  and to the open edge-magnitude work, not to how many sentences one trigger generates.
 *
 *  THE REASONS THEMSELVES ARE NOT COLLAPSED, deliberately — `dedupeReasons` cannot merge them
 *  because `effectKind` is LOAD-BEARING for archetype detection: `mechanisms.ts` matches an
 *  archetype on a reason's kind, and Archon's six carry aristocrats' `forced-sacrifice`, `drain` and
 *  `player-life-loss` alongside `draw-card` and `lifegain`. Dropping five of six would silently
 *  narrow every detector that reads them. So the objects stay and only the COUNT collapses. */
export function claimCount(reasons: Reason[]): number {
  return new Set(reasons.map((r) => `${r.tag}\u0000${r.text}`)).size;
}

/** Records which SIDE of a reason is a token node. A NAME IS NOT AN IDENTITY: 92 of the corpus's
 *  661 distinct token names are also a real card (Llanowar Elves, Mutavault, Sacred Cat), and a card
 *  that makes a token copy of itself puts both names in one deck. Every downstream reader keys on
 *  `producer`/`consumer` strings, so without this the two collapse into a single node and the
 *  token's relations are attributed to the card.
 *
 *  Stamped at the three CHOKE POINTS where the sides are still known objects -- this function's
 *  callers are `directedReasons`, `createsReasons` and `meldReason` -- rather than at each of the
 *  fifteen places a reason literal is built. Doing it later, off the names alone, is exactly the
 *  ambiguity this exists to remove.
 *
 *  The strings themselves are deliberately UNCHANGED: `pairs.json` keys the whole judged panel on
 *  `producer|consumer|tag`, so decorating a name would invalidate every cached verdict. */
function stampSides(r: Reason, producer: DeckCard, consumer: DeckCard): Reason {
  return {
    ...r,
    ...(producer.isToken ? { producerIsToken: true } : {}),
    ...(consumer.isToken ? { consumerIsToken: true } : {}),
    ...(producer.tags?.characteristics.emblem === true ? { producerIsEmblem: true } : {}),
    ...(consumer.tags?.characteristics.emblem === true ? { consumerIsEmblem: true } : {}),
    // A FACE NODE CARRIES THE FACE'S NAME so the by-name maps in `analyze.ts` stay collision-free —
    // two faces of one card would otherwise share a `dir` key. The REASON carries the physical
    // card's name, because the panel keys on it. Rewritten here, in the one place every reason
    // literal already passes through, rather than at the fifteen sites that build one.
    ...(producer.parentName ? { producer: producer.parentName } : {}),
    ...(consumer.parentName ? { consumer: consumer.parentName } : {}),
    // `producer.face` rather than `!== undefined`: face 0 is the front and stamps nothing, which
    // keeps a front-face reason byte-identical to what this engine produced before faces were nodes.
    ...(producer.face ? { producerFace: producer.face } : {}),
    ...(consumer.face ? { consumerFace: consumer.face } : {}),
    // EDGE MAGNITUDE (spec 2026-09-29), read off the nodes the reason was made between, whose
    // ability lists the reason's indices point into. Absent = the 1–1 default or a relation.
    ...((m) => (m ? { magnitude: m } : {}))(magnitudeOf(r, producer, consumer)),
  };
}

/** Directional reasons from producer P to consumer C: event edges (P.emits ↔ C.triggers) and
 *  static edges (P.static effect ↔ C.characteristics). */
/** THE PRINTED TEMPLATES OF THE COPY FAMILY. `enters` is the subset that puts a NEW object onto the
 *  battlefield; "becomes a copy" changes one already there. */
const COPY_ENTERS_CUE = /tokens? that(?:'s| is| are) (?:a )?cop(?:y|ies) of|enters? as a copy of/i;
const COPY_BECOMES_CUE = /becomes? a copy of/i;
/** "Except it's a 3/3 Dragon", "except it loses all other card types" -- a copy whose CARD TYPES are
 *  rewritten, where the derived subject describes what the token BECOMES and not what it copies.
 *  Astral Dragon copies a NONCREATURE permanent and derives `{type: creature, subtype: dragon}`;
 *  reading that as its target made it claim every Dragon in a Dragon deck. Additive wording is left
 *  alone on purpose -- Phantasmal Image's "except it's an Illusion IN ADDITION TO its other types"
 *  is still a copy of the creature -- as is a stat-only change (Saw in Half's halved power). */
// THE STAT BRANCH NAMES A TYPE AFTER THE NUMBERS ("3/3 Dragon"), since 2026-09-16. It used to
// refuse any "except it's N/N", which is 20 corpus cards and every one of them keeps its types:
// Nightmare Shepherd's "except it's 1/1 and it's a Nightmare in addition to its other types",
// Coiling Rebirth's bare "except it's 1/1", the four Guts. A stat-only change is the copy the
// comment above already says it is (recall v7 #160).
const COPY_REPLACES_TYPE_CUE = /loses all other card types|except (?:it|they)(?:'s|'re| is| are) (?:an? )?\d+\/\d+ [A-Z]/;
/** A populate effect copies a TOKEN, never the commander -- refused rather than claimed, on the
 *  same rule as everything else here: a wrong claim costs more than a missing one. */
const COPY_OF_TOKEN_CUE = /copy of (?:a |an |another |target |that )*(?:\w+ )?token/i;
/** "Another target NONLEGENDARY creature you control" -- a copy ability that explicitly excludes
 *  legendary permanents from what it copies. CR gives no way around a printed restriction, so a
 *  legendary consumer can never be the thing this ability copies.
 *
 *  This is the reopening condition `copySubject`'s own CEILING comment named on 2026-08-19
 *  (`8831688d`): "gate on control only if a measurement finds the family bigger than that." It just
 *  did -- Reflection of Kiki-Jiki's back-face copy ability reaching Kardur, Doomscourge (a
 *  legendary creature) once face-scoping (2026-08-27) let `typed[0]` resolve to the RIGHT ability
 *  instead of an unrelated earlier one. MEASURED 2026-08-27: 12 corpus cards print a copy cue
 *  alongside the literal word "nonlegendary", 3 in the derived corpus.
 *
 *  Read off the printed cue, not a derived field -- none records it, and adding one is a schema and
 *  re-derive question this fix does not need to answer for three cards. */
const COPY_EXCLUDES_LEGENDARY_CUE = /\bnonlegendary\b/i;
/** A token's own departures: its node implies its entry and never these (#714). Discard and mill
 *  are absent -- a token is never in a hand or a library (CR 111.7, 704.5d). */
const TOKEN_DEPARTURES: ReadonlySet<string> = new Set(["leaves", "dies", "sacrificed"]);
/** "…a copy of that creature, except it's 1/1": the stats belong to the copy, not the target.
 *  CEILING: stripped card-wide, so a card printing BOTH a target stat narrowing and an N/N exception
 *  loses the narrowing too; none is known in the corpus (review). */
const COPY_PT_EXCEPTION_CUE = /\bexcept (?:it|they)(?:'s|'re| is| are) \d+\/\d+\b/i;

/** Board state and provenance a copy claim must not carry into the type test: `token` means opposite
 *  things on the two shapes of the family, and `control`/`zone`/`counter` describe the object being
 *  copied, not the card whose printed characteristics this is matched against. */
const strip = (s: Partial<SubjectFilter>): Partial<SubjectFilter> => {
  const { token: _t, zone: _z, counter: _c, control: _ctl, ...rest } = s;
  return rest;
};

/** What a copy effect can copy, or undefined when the card copies no permanent.
 *
 *  The TYPE comes from the derived effect subject, which is the half the printed cue cannot give:
 *  Relm's Sketching copies an artifact, creature or land, Replication Technique a permanent, and a
 *  `clone` static that derived no subject defaults to creature -- every member of the family copies
 *  a creature at minimum. `token` is DROPPED because the field means opposite things on the two
 *  shapes: on "create a token that's a copy of target creature" it describes what is CREATED, on a
 *  populate effect what is COPIED, and only the printed cue tells them apart.
 *
 *  `control` is stripped from the subject (it describes the copied object, not the consumer), but a copy that can ONLY copy an OPPONENT's creature ("creatures your opponents control", Dominion Infiltration)
 *  is refused for the self-trigger pass: a deck-mate's own enters / dies / leaves trigger is never re-fired by it (`opponentsOnly`; #1675 review measured 3,539 such pairs on that one card, the family the
 *  earlier CEILING said to gate "if a measurement finds it bigger").
 *
 *  CEILING (`CEILING:` -- read before trusting a claim): Coiling Rebirth's copy is conditioned on "that creature
 *  isn't legendary" -- an intervening-if the engine has refused generally, not the literal word
 *  `notLegendary` catches. A single card.
 *  The clone-permanent pass reads `opponentsOnly` too (#1689): "enters as a copy of a creature an opponent controls" (Malleable Impostor, Mocking Doppelganger) links to no deck-mate.
 *  CEILING: `opponentsOnly` is read off the FIRST typed branch only; a card whose opponent-only branch is not first (a modal copy) keeps the deck-mate link. */
function copySubject(
  p: DeckCard,
): { subject: SubjectFilter; enters: boolean; notLegendary: boolean; opponentsOnly: boolean } | undefined {
  const oracle = p.card.oracleText ?? "";
  if (COPY_OF_TOKEN_CUE.test(oracle)) return undefined;
  const enters = COPY_ENTERS_CUE.test(oracle);
  if (!enters && !COPY_BECOMES_CUE.test(oracle)) return undefined;
  if (COPY_REPLACES_TYPE_CUE.test(oracle)) return undefined;
  // A TYPED subject first, and a `clone` static only as the fallback. Court of Vantress derives TWO
  // token-generation abilities -- an untyped one and the real `["artifact","enchantment"]` one --
  // and taking the first made it claim to copy a creature. A `clone` static (Stunt Double) derives
  // no subject at all, and creature is the honest default there: every printed member of that
  // family copies a creature at minimum. Anything else untyped is REFUSED, not widened.
  const abilities = p.tags?.abilities ?? [];
  const hasClass = (s?: Partial<SubjectFilter>) => s?.type !== undefined || s?.subtype !== undefined;
  const typed = [
    ...abilities
      .filter((a) => (a.effect.kind === "clone" || a.effect.kind === "token-generation") && hasClass(a.effect.subject?.copyOf ?? a.effect.subject))
      // What a copy COPIES, where the grammar recorded it apart from what the copy becomes (#896 task 3).
      .map((a) => (a.effect.subject?.copyOf ?? a.effect.subject) as Partial<SubjectFilter>),
    // A CLONE STATIC CARRIES WHAT IT COPIES ON ITS `copy` EMIT, not its effect subject (#712):
    // Estrid's Invocation's "enter as a copy of an enchantment you control" derived the enchantment
    // there, and the creature fallback below made it claim creatures instead.
    ...abilities
      .filter((a) => a.effect.kind === "clone")
      .flatMap((a) => (a.emits ?? []).filter((e) => e.verb === "copy" && hasClass(e.subject)).map((e) => e.subject as Partial<SubjectFilter>)),
  ];
  // WHO OWNS WHAT THE FIRST TYPED BRANCH COPIES (#1675 review): only a `copyOf` or a clone's `copy` emit says it ("create a token that's a copy of ... creatures your opponents control"); the effect subject's own
  // control is the TOKEN's ("its controller creates two tokens that are copies of that creature", Saw in Half) and says nothing about what is copied.
  const typedOpp: boolean[] = [
    ...abilities
      .filter((a) => (a.effect.kind === "clone" || a.effect.kind === "token-generation") && hasClass(a.effect.subject?.copyOf ?? a.effect.subject))
      .map((a) => a.effect.subject?.copyOf?.control === "opp"),
    ...abilities
      .filter((a) => a.effect.kind === "clone")
      .flatMap((a) => (a.emits ?? []).filter((e) => e.verb === "copy" && hasClass(e.subject)).map((e) => e.subject.control === "opp")),
  ];
  // THE FIRST typed branch, not all of them. Merging every branch into an `anyOf` was built and
  // MEASURED: it recovers Saheeli's Artistry's creature mode (its artifact mode derives first) and
  // costs a FALSE claim on the frozen panel -- 86.4% -> 86.2%, false 63 -> 64. Under-claiming is the
  // correct failure direction, so the wider read is refused, not tuned.
  // A COPY OF "THAT CREATURE" COPIES THE TRIGGER'S SUBJECT (recall v7 #160, 2026-09-16). Nightmare
  // Shepherd's "whenever another nontoken creature you control dies ... create a token that's a copy
  // of that creature, except it's 1/1 and it's a Nightmare in addition to its other types" derives a
  // token-generation whose subject is the token's EXCEPTIONS -- a 1/1 Nightmare -- and Baleful
  // Strix is neither, so its entry trigger was never claimed where Helm of the Host's plain copy
  // claimed it. The class of what is copied is the trigger's own subject: every creature for
  // Shepherd, every legendary creature for Ratadrabik, the chosen type for Molten Echoes (resolved
  // in the deck pass; refused unresolved), and an opponent's creatures for Faerie Artisans, which
  // names no deck-mate and is refused on control. 73 corpus "copy of that/it" clauses; a self
  // trigger (Ochre Jelly copying itself) keeps the old path.
  // CEILING: the plural "copies of that creature" takes the trigger's class only WITH an exception (Uugguu: "..., except they're 2/2 and they aren't legendary", #1678); a plain plural ("two tokens that are copies of that creature") still reads the broad copy class.
  const copiesThatCreature = /copy of that creature\b|copies of that creature, except\b/i.test(oracle)
    ? abilities.find((a) => a.effect.kind === "token-generation" && a.trigger !== undefined
      && a.trigger.subject.self !== true && a.trigger.subject.chosenType !== true && a.trigger.subject.chosenColor !== true && a.trigger.subject.control !== "opp"
      && (a.trigger.subject.type !== undefined || a.trigger.subject.subtype !== undefined))?.trigger?.subject
    : undefined;
  const raw: Partial<SubjectFilter> | undefined = copiesThatCreature
    ? (({ self: _s, other: _o, fromZone: _f, ...cls }) => cls)(copiesThatCreature)
    : typed[0]
    ?? (abilities.some((a) => a.effect.kind === "clone") ? { type: "creature" } : undefined);
  if (raw === undefined) return undefined;
  // SCOPED TO THE EXPLICIT TYPED ABILITY ONLY (`typed.length > 0`), never the untyped `clone`-static
  // fallback -- Naga Fleshcrafter is why. Its "nonlegendary" sits on a SEPARATE ability (Renew, kind
  // `copy-spell`, never a `typed` candidate) from the one that actually supplies this card's copy
  // subject ("may have this creature enter as a copy of ANY creature", genuinely unrestricted, read
  // through the fallback). A card-wide test with no such scoping would have refused that real claim.
  const notLegendary = typed.length > 0 && COPY_EXCLUDES_LEGENDARY_CUE.test(oracle);
  // A P/T EXCEPTION DESCRIBES THE COPY, NOT WHAT IS COPIED (#714): Echoing Assault's "create a token
  // that's a copy of that creature, except it's 1/1" derives `power = 1, toughness = 1`, and reading
  // that as the target left Disciple of Freyalise's own entry trigger unclaimed. A printed stat
  // narrowing on the TARGET ("with power 2 or less") has no "except" and keeps its stats.
  const { stats: _stats, ...unstatted } = strip(raw);
  const target = COPY_PT_EXCEPTION_CUE.test(oracle) ? unstatted : strip(raw);
  return { subject: { ...target, control: "any", token: null } as SubjectFilter, enters, notLegendary, opponentsOnly: copiesThatCreature === undefined && typed.length > 0 && typedOpp[0] === true };
}

/** Could the producer ITSELF be the object its own emit describes?
 *
 *  A creature emitting `dies: {type: creature}` might well be the creature that dies, so
 *  "When <producer> dies" is true and stays. A Sorcery emitting the same thing is describing the
 *  creatures it destroys, and that sentence becomes a claim that a sorcery dies.
 *
 *  Reuses `characteristicsSubject` + `subjectMatches` — the same pair the self-trigger gate uses —
 *  and strips the same event-only fields for the same reason: `zone`, `counter` and `entersTapped`
 *  describe the EVENT, not the card, and comparing them against a type line is the mistake this file
 *  has now recorded four times. An UNTYPED subject matches anything and therefore keeps the old
 *  wording, which is the conservative direction: no noun is invented for an emit naming no class. */
/** The noun for a graveyard-fill event that is not the card itself: its emitted type, or "a card"
 *  for an untyped mill/discard -- never "a permanent", which a milled card need not be. Undefined
 *  for anything that is not a non-self fill, so every other sentence is untouched. */
function fillNoun(e: GameEvent): string | undefined {
  if (!(e.verb === "enters" && e.subject.zone === "graveyard") || e.subject.self === true) return undefined;
  return emitSubjectNoun(e.subject) === "a permanent" && list(e.subject.type).length === 0 ? "a card" : emitSubjectNoun(e.subject);
}

/** COULD THIS PERMANENT EVER HAVE A COUNTER ON IT WHEN IT DIES?
 *
 *  The question an intervening if asks — Yuna, Grand Summoner's "whenever another permanent you
 *  control is put into a graveyard from the battlefield, IF IT HAD ONE OR MORE COUNTERS ON IT".
 *  `intervening-if.ts` has recorded since 2026-08-15 that the engine drops the condition and is
 *  "right BY COINCIDENCE": every producer in her own deck happened to be a Saga, and the first
 *  counterless sacrifice outlet turns those claims false with nothing watching. Measured on the 71
 *  decks 2026-09-20, that outlet had arrived — three fetchlands, four noncreature tokens and two
 *  counterless lands, all claiming to feed a counters payoff.
 *
 *  A CLOSED LIST, NOT AN EVALUATOR, and the distinction is the same one `conditionCares` draws: it
 *  is not asked whether a counter IS there, which is board state no card can answer, but whether
 *  this permanent is the KIND of thing counters live on.
 *
 *  - a CREATURE, always. +1/+1 counters are what a counters deck puts on creatures, and Yuna's own
 *    other ability puts two on the next creature cast each turn. Refusing creatures would delete the
 *    claims the card is actually about, which is why the rule is the type line and never tokenhood:
 *    a Treasure has no counters, a Zombie token can carry five.
 *  - a PLANESWALKER (CR 306.5b, loyalty) or a BATTLE (CR 310.6, defence). The counter IS the
 *    permanent's life total.
 *  - a SAGA (CR 714.3, "Sagas use lore counters to track their progress"): it enters with one,
 *    gains one each precombat main phase, and is sacrificed on the last chapter, so it always has
 *    counters when it dies. Urza's Saga is `Enchantment Land`, which is why the rule cannot be
 *    "a land never carries counters".
 *  - CUMULATIVE UPKEEP (CR 702.24), VANISHING (CR 702.63), FADING (CR 702.32), SUSPEND (CR
 *    702.62): each puts a counter on the permanent and removes one on a clock.
 *  - anything whose own abilities put a counter ON ITSELF -- 1,696 cards, and the branch that
 *    carries a noncreature entering with its own (Astral Cornucopia, Everflowing Chalice).
 *
 *  NOT `effect.kind === "enters-with-counters"`, and the measurement is why: 564 cards carry
 *  that effect and NOT ONE of them sets `subject.self`, so the kind alone cannot say whose entry
 *  it is about. Yuna's own second ability is the counterexample -- "that creature enters with two
 *  additional +1/+1 counters" is about the creature you cast, not about Yuna. Reading the kind as
 *  a self-signal passed all 564 blindly, 98 of them noncreatures qualifying on nothing else. The
 *  `counter-added` emit naming `self` is the honest version of the question and already catches
 *  the real cards.
 *
 *  Every rule number above was checked against `rules/MagicCompRules.txt` rather than recalled --
 *  see `research/rules/fetch-comprehensive-rules.ts` for why that file now exists.
 *
 *  Everything else is false: a fetchland, a Treasure, a Clue, a plain land. Corpus counts at the
 *  time of writing: saga 223, planeswalker 303, battle 36, cumulative upkeep 80, suspend 70,
 *  vanishing 21, fading 17. */
export function canCarryCounters(tags: CardTags): boolean {
  const c = tags.characteristics;
  const types = c.types.map((t) => t.toLowerCase());
  if (types.includes("creature") || types.includes("planeswalker") || types.includes("battle")) return true;
  if (c.subtypes.some((t) => t.toLowerCase() === "saga")) return true;
  const kw = new Set((c.keywords ?? []).map((k) => k.toLowerCase()));
  if (COUNTER_CLOCK_KEYWORDS.some((k) => kw.has(k))) return true;
  return tags.abilities.some((a) => (a.emits ?? [])
    .some((e) => e.verb === "counter-added" && e.subject?.self === true));
}

/** Keywords whose printed reminder text puts a counter on the permanent itself.
 *
 *  MATCHED EXACTLY, not as a prefix. The printed ability carries a number ("Vanishing 3", "Suspend
 *  4"), but `characteristics.keywords` does not: it is Scryfall's `keywords` array lowercased
 *  verbatim, and measured over the corpus only 3 cards carry a digit in ANY keyword value -- these
 *  four arrive as the bare words. A prefix match was dead weight dressed up as care. */
const COUNTER_CLOCK_KEYWORDS = ["cumulative upkeep", "vanishing", "fading", "suspend"];

function producerCanBeSubject(p: DeckCard, subject: SubjectFilter, h: Hierarchy): boolean {
  // No derived tags means no characteristics to compare, so nothing can be ruled out — keep the
  // old wording rather than invent a noun on a card the engine has not read.
  if (!p.tags) return true;
  // "Sacrifice two OTHER creatures": the emit says so itself. Priest of Forgotten Gods is a creature
  // and would otherwise read as the one dying (2026-09-09).
  if (subject.other === true) return false;
  // A CARD PUT FROM THE LIBRARY OR A HAND IS NOT THE PRODUCER (#963): the producer's ability resolves
  // with it on the battlefield or the stack. Nissa, Leyline Tamer is a creature and puts one from her
  // library; the drawer read "When Nissa, Leyline Tamer enters". A self put says `self` and never asks.
  if (subject.self !== true && (subject.fromZone === "library" || subject.fromZone === "hand")) return false;
  // `prepared` describes how the spell was CAST (CR 722.3d), not what the card is: a prepare face is
  // still its own subject ("When Have a Bite is cast", not "When a sorcery is cast thanks to it").
  const { zone: _z, counter: _c, entersTapped: _t, self: _s, other: _o, prepared: _p, ...printed } = subject;
  return subjectMatches(characteristicsSubject(p.tags, p.card.name), printed, h);
}

/** `producerCanBeSubject`, asked only of the members of a TYPE LIST the trigger heard (#1224). A list
 *  emit is one event per member, and the trigger matched some of them: Displacer Kitten's
 *  [creature, artifact, enchantment, ...] against a Constellation payoff is the enchantment, which the
 *  Kitten can never be, though it is a creature. The producer can be the subject when it can be ANY
 *  member the trigger accepts -- Mizzix's Mastery's [instant, sorcery] against a noncreature-cast
 *  trigger hears both, and the Mastery is a sorcery.
 *
 *  Each member is matched against the heard filter CUT TO ITS TYPE LINE (type, subtype, notType),
 *  with the outer filter merged into each `anyOf` branch first, the way `subjectMatches` merges them:
 *  "an instant, sorcery, or Wizard spell" (Windrider Wizard) has no `type` of its own, and "a creature
 *  with power or toughness 1 or less" (Arnyn) has a type only on the outside. A branch demanding a
 *  SUBTYPE cannot be hit by a bare type member, so it never makes the producer "heard"; that is
 *  conservative, the class is named. Where the question cannot be split -- a lone-type emit, a trigger
 *  naming no type and no branch, or no member accepted -- it asks `producerCanBeSubject` of
 *  `nounSubject(emit, heard)`, the subject the noun names, so the check and the noun agree. */
/** WHICH PARTICIPANT THE SENTENCE NAMES (#1266, burn). A damage trigger ("when a source deals damage") and a life-loss trigger ("makes a player lose life") name the DEALER, so a damage emit's per-half
 *  victims (a player, a planeswalker) all read as one sentence and score one claim; a `damaged` trigger names the victim, and a player victim is "a player" / "an opponent", never the card. */
function nounSide(e: GameEvent, triggerVerb: string): SubjectFilter {
  return (triggerVerb === "non-combat-damage" || triggerVerb === "combat-damage" || triggerVerb === "lose-life") && e.dealer !== undefined ? e.dealer : e.subject;
}

/** THE TYPE THE REASON'S TAG KEYS ON (#1235). `enters:creature` claims a CREATURE entering, so the sentence may name the producer only when
 *  the producer can be that creature. The emit's own type cannot say it: "put a permanent card onto the battlefield" (Mole Module, a Vehicle; Karn
 *  Liberated) and a list the trigger heard two members of ("artifact or creature") both let any artifact "be" the creature. The key is the one
 *  `eventTagKey` gives the trigger keyed on the emit, so the tag and the noun agree. A trigger with a branch or a subtype names more than a type
 *  and is left to the paths below, as is the producer's own entering (`self`: the producer is that object, whatever it is). */
const HEARD_KEY_TYPES: ReadonlySet<string> = new Set(["creature", "artifact", "enchantment", "planeswalker", "battle", "land"]);
function refusedHeardKeyType(p: DeckCard, emit: SubjectFilter, heard: SubjectFilter, h: Hierarchy): string | undefined {
  if (!p.tags || emit.self === true || (heard.anyOf?.length ?? 0) > 0 || list(heard.subtype).length > 0) return undefined;
  const key = themeSubjectKey(keyedOn(heard, emit));
  if (!HEARD_KEY_TYPES.has(key)) return undefined;
  return subjectMatches(characteristicsSubject(p.tags, p.card.name), { control: "any", token: null, type: key as SubjectFilter["type"] }, h) ? undefined : key;
}

function refusedKeyNoun(p: DeckCard, emit: SubjectFilter, heard: SubjectFilter, h: Hierarchy): string | undefined {
  // An emit that names a subtype ("a Treasure") or branches ("a creature or Spacecraft") is already more specific than the heard type, and keeps its own noun.
  const key = list(emit.subtype).length > 0 || (emit.anyOf?.length ?? 0) > 0 || emit.token === true ? undefined : refusedHeardKeyType(p, emit, heard, h);
  return key === undefined ? undefined : emitSubjectNoun({ control: emit.control, type: key as SubjectFilter["type"] });
}

function producerCanBeHeard(p: DeckCard, emit: SubjectFilter, heard: SubjectFilter, h: Hierarchy): boolean {
  if (refusedHeardKeyType(p, emit, heard, h) !== undefined) return false;
  // A CONJUNCTION OF TYPES the trigger demands ("this creature or another ARTIFACT CREATURE dies", `allTypes`) is a fact about the object
  // that dies, and the emit's umbrella type ("target permanent you own") cannot say it: a plain Artifact is never the artifact creature (#1295).
  if (p.tags && (heard.allTypes?.length ?? 0) > 0
    && !subjectMatches(characteristicsSubject(p.tags, p.card.name), { control: "any", token: null, allTypes: heard.allTypes }, h)) return false;
  // ...and the same inside an `anyOf` branch: Canoptek Spyder's "another nontoken artifact creature or Vehicle" is two branches, the first
  // with `allTypes`. The producer can be the subject if ANY branch admits it, each tested against the producer's own type line.
  if (p.tags && heard.anyOf?.some((b) => (b.allTypes?.length ?? 0) > 0)) {
    const mine = characteristicsSubject(p.tags, p.card.name);
    const { anyOf, ...shared } = heard;
    // Only the TYPE LINE decides (as in the member path below): zone, control, token and the event flags describe the event, not the card.
    const line = (x: Partial<SubjectFilter>): SubjectFilter => ({
      control: "any", token: null,
      ...(x.type !== undefined ? { type: x.type } : {}), ...(x.subtype !== undefined ? { subtype: x.subtype } : {}),
      ...(x.notType !== undefined ? { notType: x.notType } : {}), ...(x.allTypes !== undefined ? { allTypes: x.allTypes } : {}),
    });
    if (!anyOf!.some((b) => subjectMatches(mine, line({ ...shared, ...b }), h))) return false;
  }
  const members = list(emit.type);
  const names = list(heard.type).length > 0 || (heard.anyOf?.length ?? 0) > 0;
  if (members.length < 2 || !names) return producerCanBeSubject(p, nounSubject(emit, heard), h);
  // Only the TYPE LINE decides here: control and token are neutralised to the emit's own, and the
  // heard filter is cut to type, notType and its branches' type and subtype. A bare member stub can
  // never satisfy "historic" or "legendary" (Basim Ibn Ishaq's historic spell), and carrying those
  // over emptied the hit list and moved Jodah, the Unifier's row.
  // Defined keys only: `subjectMatches` merges a branch over its outer filter as `{...shared, ...b}`,
  // and an explicit `type: undefined` on a branch would erase the outer type.
  const line = (s: Partial<SubjectFilter>): SubjectFilter => ({
    control: emit.control, token: emit.token,
    ...(s.type !== undefined ? { type: s.type } : {}),
    ...(s.subtype !== undefined ? { subtype: s.subtype } : {}),
    ...(s.notType !== undefined ? { notType: s.notType } : {}),
  });
  const heardLine: SubjectFilter = { ...line(heard), ...(heard.anyOf?.length ? { anyOf: heard.anyOf.map((b) => line({ ...heard, ...b })) } : {}) };
  const hit = members.filter((m) => subjectMatches({ control: emit.control, token: emit.token, type: m }, heardLine, h));
  if (hit.length === 0) return producerCanBeSubject(p, nounSubject(emit, heard), h);
  return hit.some((m) => producerCanBeSubject(p, { ...emit, type: m }, h));
}

/** WHO IS ASKING. The default is the deck report, and every field here has to leave it unchanged.
 *
 *  `tokensMediate` is the token suppression below: a maker's own "a Treasure enters" event and the
 *  Treasure NODE's implied "it enters" state the same fact twice, so the direct edge is dropped in
 *  favour of the two-hop path through the token. THAT PATH ONLY EXISTS WHERE TOKEN NODES DO. A card
 *  page has one card on it, so suppression there deletes the relation and receives nothing back --
 *  which is the trade `hasMediatingToken` already refuses to make when a card has no token to
 *  mediate with. Same argument, one step further out. */
export interface ReasonOptions {
  /** False where no token node will exist to carry the second hop. Default true (the deck report,
   *  the graph, the compass -- everything that builds token nodes). */
  tokensMediate?: boolean;
  /** The deck's land subtypes, for `landPutFor`. Absent on a card page and in the compass. */
  landTypes?: LandTypes;
  /** The deck's TYPED "whenever a <type> enters" triggers, for `reuseEdges` (#571): which card
   *  watches what entering. Absent on a card page and in the compass. */
  enterWatchers?: { name: string; subject: SubjectFilter }[];
  /** The lowest printed toughness among the deck's creatures that come back by themselves, set only
   *  when the deck also has a death payoff -- see `revenantToughness`. Absent on a card page and in
   *  the compass, where an own-board static -N/-N kills nothing. */
  revenantToughness?: number;
  /** The second types the deck's own creature cards carry beside "creature" (artifact, enchantment, land), for a chosen creature fill's reach (#1731, `chosenFillMatches`). Absent on a card page and in the compass:
   *  no deck, no reach. */
  creatureCoTypes?: ReadonlyMap<string, readonly string[]>;
}

/** The card a deck row is, across the faces `faceDeckCards` splits it into (they spread the same tags). */
const cardKey = (dc: DeckCard): string => dc.tags?.oracleId ?? dc.card.name;

/** THE SECOND TYPES A DECK'S CREATURES CARRY (#1731): an artifact creature, an enchantment creature, a land creature. A tutor that puts "a creature card" into the graveyard may pick one only if the deck holds it.
 *  Each type maps to the oracle ids of the deck cards that provide it, so a pair can leave out its own two cards (`coTypesFor`).
 *  CEILING: the type alone, not the card's colour, mana value or subtype: a demand that narrows the co-typed card further ("a legendary artifact card") is read as met by any creature of that co-type in the deck. */
export function creatureCoTypes(deck: DeckCard[]): Map<string, string[]> {
  const out = new Map<string, string[]>();
  for (const dc of deck) {
    const ch = dc.tags?.characteristics;
    if (!ch || ch.token || !ch.types.some((t) => t.toLowerCase() === "creature")) continue;
    for (const t of ch.types) {
      const k = t.toLowerCase();
      if (k !== "creature") out.set(k, [...(out.get(k) ?? []), cardKey(dc)]);
    }
  }
  return out;
}

/** THE CO-TYPES A PAIR MAY USE (#1731): the types some deck creature OTHER than the pair's own two cards carries. A singleton deck's only artifact creature being the consumer itself is no evidence: Ultron's Auxiliary watches
 *  from the battlefield, so the artifact card a tutor puts into the graveyard is never Ultron's Auxiliary. Undefined when the options carry no deck (no reach). */
function coTypesFor(opts: ReasonOptions, p: DeckCard, c: DeckCard): string[] | undefined {
  const all = opts.creatureCoTypes;
  if (!all) return undefined;
  const own = new Set([cardKey(p), cardKey(c)]);
  return [...all].filter(([, ids]) => ids.some((id) => !own.has(id))).map(([t]) => t);
}

/** A STATIC -N/-N ON YOUR OWN CREATURES IS A DOWNSIDE (owner ruling 2026-09-30, #805 b). The sweep
 *  ruling (2026-09-10) makes every "creatures get -N/-N" emit `dies`, which is right for Toxic Deluge
 *  and wrong for Heartless Summoning: it was claiming "Blood Artist dies thanks to Heartless
 *  Summoning" in any deck. Its kill counts only when the victim COMES BACK by itself -- a printed
 *  self-recursion (Gravecrawler, Reassembling Skeleton), undying or persist -- AND the deck has a
 *  death payoff: the Spellbook line Gravecrawler + Pitiless Plunderer + Heartless Summoning.
 *  Returns the lowest such toughness, so a -N/-N reaches the deck when N meets it.
 *  CEILING: printed toughness only; a -N/-N stacked with another, or a pump, is not added up. */
export function revenantToughness(deck: DeckCard[]): number | undefined {
  const payoff = deck.some((dc) => (dc.tags?.abilities ?? []).some((a) =>
    a.trigger?.verbs.includes("dies") === true && a.trigger.subject.self !== true));
  if (!payoff) return undefined;
  const toughness = deck.flatMap((dc) => {
    const ch = dc.tags?.characteristics;
    if (!ch || ch.token || !ch.types.includes("creature")) return [];
    const back = (ch.keywords ?? []).some((k) => /^(?:undying|persist)$/i.test(k))
      || dc.tags!.abilities.some((a) => a.effect.kind === "graveyard-recursion" && a.effect.subject?.self === true);
    const t = Number(ch.toughness);
    return back && ch.toughness !== null && Number.isFinite(t) ? [t] : [];
  });
  return toughness.length ? Math.min(...toughness) : undefined;
}

/** How much toughness an own-board static -N/-N takes off, or undefined when the ability is not one. */
function ownBoardKill(a: Ability): number | undefined {
  if (a.kind !== "static" || a.effect.kind !== "debuff" || a.effect.subject?.control !== "you") return undefined;
  if (!(a.emits ?? []).some((e) => e.verb === "dies")) return undefined;
  const n = /\/\s*-(\d+)\s*$/.exec(a.amount ?? "");
  return n ? Number(n[1]) : 0;
}

/** The card as the pair channels read it: every own-board -N/-N death this deck does not support
 *  taken off its emits, and a FACT kind (a bounce, #802) read as the blank effect it derived before. A bounce
 *  makes a card castable again and the recast is paid in full (owner, 2026-09-30), so its kind is
 *  a fact for loop economics and claims nothing here; relabelling it moved 12 reasons (Reanimate
 *  "re-firing" Acererak's return-to-hand, Arid Archway's sentence losing its surveil). The same
 *  object back when nothing changes, so the per-tags caches downstream still hit. */
/** Kinds that record a fact for loop economics and claim nothing pairwise: `bounce` (#802),
 *  `play-from-top` (#856), `extra-loyalty` (#859), `retarget` (#1266), `evasion` and `restriction` (#1315), `targeting-ban`, `trigger-suppression` and `untap-denial` (#1423), `graveyard-lock`, `counter-immunity` and `player-lock` (#1266), `life-total-set` (#1333), `to-hand` (#1302), `prevention` and `damage-change` (#1469). Each derived blank before its kind existed, so reading it blank keeps
 *  every edge where it was. */
// play-from-top and extra-loyalty are read raw by `playFromTopEdges` and `extraLoyaltyEdges`.
export const FACT_KINDS: ReadonlySet<string> = new Set(["bounce", "play-from-top", "extra-loyalty", "retarget", "evasion", "restriction", "targeting-ban", "graveyard-lock", "counter-immunity", "player-lock", "trigger-suppression", "untap-denial", "life-total-set", "to-hand", "prevention", "damage-change"]);
/** A fact kind's `static:<kind>` theme tag. No reason ever carries it, so it can only count in a deck's tag frequency and never score an edge. */
export function isFactStaticTag(tag: string): boolean {
  return tag.startsWith("static:") && FACT_KINDS.has(tag.slice("static:".length));
}
/** `cardThemeTags` for the deck's THEME AXIS and tag frequency (#1315): without the fact kinds' own `static:` tags. `buildAxis` divides by the
 *  strongest tf*idf, so a tag no reason carries (316 evasion cards) can only deflate the boost of every real edge in a heavy-evasion deck. */
export function axisThemeTags(tags: CardTags): Set<string> {
  const out = cardThemeTags(tags);
  for (const t of out) if (isFactStaticTag(t)) out.delete(t);
  return out;
}
/** A SELF "YOU LOSE THE GAME" ABILITY IS NEVER A PAYOFF (owner ruling 2026-10-16, #1252; ALL ability
 *  kinds, ruling 2026-10-17: Forbidden Crypt, Nefarious Lich and Out of the Tombs are static or
 *  replacement-shaped). An ability whose ONLY effect is that its controller loses the game (Phage the Untouchable's "When Phage
 *  enters, if you didn't cast it from your hand, you lose the game", the Pacts' upkeep payment, Lich's
 *  Mastery's leaves trigger) is a drawback nobody builds toward: no `enters`, `cheat`, `doubles` or
 *  `copies` edge reaches it. Not an anti-synergy warning, no new edge kind. The card's other abilities
 *  keep theirs. `withLiveKills` blanks it for every channel; `abilityIsKind` and `cheatEdges` read the
 *  stored field on the unblanked tags.
 *  ONE SUPPLY SURVIVES: the loss stays an EMIT, but only a RESCUE consumer may hear it -- an ability
 *  whose trigger is `loses-game` of `control: "you"` (Stunning Reversal: "the next time you would lose
 *  the game ... instead"; the only such row in the corpus). A payoff that profits from a loss (Blood
 *  Tyrant `any`, Sengir/Curse of Vengeance/Share the Spoils `opp`) never hears it. Stored by derive as
 *  `Ability.claimsNothing: "self-loss"` (#1264), read through `claims.ts`.
 *
 *  The producer's events as the consumer may hear them: a self-loss ability's emits reach ONLY a rescue
 *  consumer (`isSelfLoss`, #1252). */
function pEventsFor(p: CardTags, c: CardTags): GameEvent[] {
  if (!p.abilities.some(isSelfLoss)) return producerEvents(p);
  const rescue = c.abilities.some((a) => a.trigger?.verbs.includes("loses-game") && a.trigger.subject?.control === "you");
  return rescue ? producerEvents(p) : producerEvents({ ...p, abilities: p.abilities.map((a) => isSelfLoss(a) ? { ...a, emits: [] } : a) });
}
const forPairs = new WeakMap<CardTags, Map<number | undefined, CardTags>>();
function withLiveKills<T extends DeckCard>(dc: T, opts: ReasonOptions): T {
  const tags = dc.tags;
  if (!tags) return dc;
  const floor = opts.revenantToughness;
  const dead = (a: Ability) => { const n = ownBoardKill(a); return n !== undefined && !(floor !== undefined && n >= floor); };
  if (!tags.abilities.some((a) => dead(a) || FACT_KINDS.has(a.effect.kind) || claimsNothing(a) !== undefined)) return dc;
  const byFloor = forPairs.get(tags) ?? forPairs.set(tags, new Map()).get(tags)!;
  let out = byFloor.get(floor);
  if (!out) {
    out = { ...tags, abilities: tags.abilities.map((a) => {
      // A REFUSED TRIGGER CLAIMS NOTHING (#1253): the ability stays in its slot (the ability indices
      // other readers hold are positions) and reads as the blank effect a fact kind does, with no emits
      // and no trigger. Its kind survives in `tags`, which the role/theme/count readers see, not this copy.
      const why = claimsNothing(a);
      if (why === "refused-trigger") { const { emits: _emits, ...rest } = a; return { ...rest, effect: { kind: "" as const } }; }
      // A SELF "YOU LOSE THE GAME" TRIGGER IS NEVER A PAYOFF: it reads as a blank static with no trigger (its emits stay for a rescue consumer, see `pEventsFor`).
      if (why === "self-loss") { const { trigger: _trigger, ...rest } = a; return { ...rest, kind: "static" as const, effect: { kind: "" as const } }; }
      // A `prevention` / `damage-change` that SCALES ("prevent X damage, where X is the number of creatures you control": Shield of the Avatar, Battlefield Medic) keeps the scaling it derived with as a blank (#1469), or the `scales` edges it always formed (20,681 on Shield of the Avatar) go with the kind.
      const blank = (e: Ability["effect"]) => (e.kind === "prevention" || e.kind === "damage-change") && (e.scaling || e.scalingSubject)
        ? { kind: "" as const, ...(e.scaling ? { scaling: e.scaling } : {}), ...(e.scalingSubject ? { scalingSubject: e.scalingSubject } : {}), ...(e.scalingAlso ? { scalingAlso: e.scalingAlso } : {}) } : { kind: "" as const };
      const b = FACT_KINDS.has(a.effect.kind) ? { ...a, effect: blank(a.effect) } : a;
      return dead(b) ? { ...b, emits: (b.emits ?? []).filter((e) => e.verb !== "dies") } : b;
    }) };
    byFloor.set(floor, out);
  }
  return { ...dc, tags: out };
}

/** AN AURA DIES WITH ITS HOST (CR 704.5m -- an Aura attached to nothing is put into its owner's graveyard; recall v6 #57, Chime of Night <- Dockside Chef). "When
 *  this Aura is put into a graveyard from the battlefield" is a self trigger on an ENCHANTMENT, and
 *  no sacrifice outlet eats an enchantment -- but every one that eats the creature it is attached
 *  to sends the Aura to the graveyard by rule, and that is what the card is for. So a producer
 *  whose event removes the class the Aura's printed Enchant line names (a death, or a leave from the
 *  battlefield -- a bounce or a flicker unattaches it just the same) supplies the Aura's own `dies`
 *  or `leaves` trigger. The host is matched against the Enchant line as a subject, so "Enchant
 *  creature card in a graveyard" (Animate Dead, zone graveyard) is never fed by a battlefield death,
 *  and a producer removing ITSELF is not removing a host. 42 corpus Auras carry the shape, 4 in the
 *  71 decks; the other 109 Aura dies-triggers say "when enchanted creature dies" and already read as
 *  a `dies:creature` demand. */
function auraHostLeaves(chars: CardTags["characteristics"], a: CardTags["abilities"][number], e: GameEvent, t: GameEvent, h: Hierarchy, abilities: CardTags["abilities"], producer: readonly GameEvent[], producerText: string): boolean {
  const host = chars.enchants;
  if (!host || t.subject.self !== true || (t.verb !== "dies" && t.verb !== "leaves")) return false;
  if (e.verb !== "dies" && e.verb !== "leaves") return false;
  // WHOSE TRIGGER IT IS (#1417). The translation is for the AURA's own trigger. A creature-typed self
  // subject is not the Aura: either a GRANTED ability ("Enchanted creature has 'When this creature dies'",
  // Infernal Scarring; `grantedBy`) whose "this creature" is the HOST, or a creature face's own trigger on
  // a card whose other face is the Aura (Vengeful Strangler). The first fires on the host's own event only
  // (an exile does not kill it); the second has no host route at all.
  if (list(t.subject.type).includes("creature")) {
    if (a.grantedBy === undefined) return false;
    if (e.verb === "leaves" && t.verb === "dies") return false;
  }
  if (e.subject.self === true) return false;
  // A SPELL LEAVING THE STACK REMOVES NO HOST (#1310). A spell cast from a graveyard and exiled instead of going there (Impulsivity, Invoke Calamity) leaves the STACK, and an Aura only goes to the
  // graveyard when its host leaves the BATTLEFIELD (CR 704.5m). Below, `fromZone` is stripped so a stated graveyard or battlefield origin reads as the class alone; the stack origin is refused first.
  if (e.subject.fromZone === "stack") return false;
  // A TRIGGER THAT ACTS ON THE HOST FINDS IT GONE (#1513). "When this Aura leaves the battlefield, destroy enchanted creature" (Parallax Dementia), "enchanted permanent's controller sacrifices it" (Reality Acid): when the Aura
  // leaves BECAUSE its host did, the host is already off the battlefield and the trigger has nothing to act on. So a producer that can only take the HOST (a creature-only death, exile or bounce: Murder, Wrath of God, a
  // reanimator's end-step exile) feeds nothing. A producer that can ALSO take the Aura itself keeps its pair: Farewell's "Exile all enchantments" can exile Parallax Dementia, and its trigger then does act.
  // "Can take the Aura" is read over the producer's WHOLE card (`producer`, its events): the modes of one spell are separate abilities in the store (Farewell, Austere Command), so the same ability would miss them. An
  // event counts by `removalReachesAura` (aura-reach.ts): from the battlefield, no token, a target unless the card prints only opponent targets, a mass event of control you or any, no opponent's edict, not the Aura taken with its host.
  // CEILING: the pair is kept with the host reading's reason text ("removes the creature ... enchants") although the removal that makes the trigger count is the producer's other event; the card, not the mode, is the unit
  // (a creature-kill and an unrelated enchantment removal on one card keep each other's pair); the direct route's own gates are untouched.
  if (a.actsOnHost === true) {
    const aura = characteristicsSubject({ characteristics: chars } as CardTags);
    const reachesAura = removalReachesAura(producer, producerText, aura, h);
    if (!reachesAura) return false;
  }
  // WHOSE CREATURE (#1513). An Aura you put on an OPPONENT's creature is never sent to the graveyard by your own creature's departure.
  const side = e.subject.control === "you" || e.subject.control === "opp" ? auraHostSide(host, abilities) : undefined;
  if ((e.subject.control === "you" && side === "opp") || (e.subject.control === "opp" && side === "own")) return false;
  const { zone: _z, fromZone: _f, ...printed } = e.subject;
  return subjectMatches({ ...printed, zone: e.subject.zone ?? "battlefield" }, host.zone === undefined ? { ...host, zone: "battlefield" } : host, h);
}

/** The printed line of a host-death trigger ("When / Whenever enchanted|equipped creature dies ...") names the dead creature's controller. Plain string tests over one line, no backtracking. */
function hostDeathLineActsOnController(oracleText: string): boolean {
  for (const raw of oracleText.split("\n")) {
    const line = raw.toLowerCase();
    if (!(line.startsWith("when enchanted ") || line.startsWith("whenever enchanted ") || line.startsWith("when equipped ") || line.startsWith("whenever equipped "))) continue;
    if (line.includes(" its controller") || line.includes(" that creature's controller") || line.includes(" that creature\u2019s controller")) return true;
  }
  return false;
}

/** The printed host-death line returns the Aura "at random" (Infectious Rage: "choose a creature at random this Aura can enchant"). Plain string tests over one line. */
function hostDeathLineReattachesAtRandom(oracleText: string): boolean {
  for (const raw of oracleText.split("\n")) {
    const line = raw.toLowerCase();
    if ((line.startsWith("when enchanted ") || line.startsWith("whenever enchanted ") || line.startsWith("when equipped ") || line.startsWith("whenever equipped ")) && line.includes(" at random")) return true;
  }
  return false;
}

/** "WHEN ENCHANTED / EQUIPPED CREATURE DIES" IS A CREATURE YOU CONTROL (#736, owner 2026-11-16). Derive stores the host's death as a plain `creature` of `control: any` (the printed words name no player), so
 *  Massacre Wurm's "creatures your opponents control get -2/-2" and "Destroy target creature an opponent controls" satisfied it. An Aura or Equipment you put on your own creature is fed by whatever can kill YOURS: a
 *  sacrifice outlet, a self-sacrifice, a board wipe (control `any` reaches yours, and still does). So the trigger is judged with `control: you`, and a producer that can only kill an opponent's creature fails it.
 *  An unrestricted TARGET ("Destroy target creature", Murder) is stored `control: opp` but can be aimed at your own, so an event stored `opp` that `eventReachesAura` says a creature of yours can be (the one reading the Aura
 *  routes use: a target counts unless every printed targeting sentence says "an opponent controls", a mass `opp` event and an opponent's edict do not) is judged with `any`.
 *  An Aura that goes on an OPPONENT's creature (`auraHostSide`, #1513: a debuff Aura such as Pacifism with a death trigger) keeps the side it printed. `trigger.host` is derive's mark (DERIVE 537).
 *  CEILING: an Aura whose side `auraHostSide` cannot read (a plain "Enchant creature" that gives and takes nothing: Creature Bond, Funeral March, Minion's Return, the steal Auras, Fool's Demise) keeps the pre-#736 reading, so an opponent-only
 *  kill still feeds it; so does an Aura on an opponent's creature, and an Aura whose host-death line names the dead creature's controller (`hostDeathLineActsOnController`, a printed-words read: a line that merely mentions it keeps main's reading too). "Its controller sacrifices" is read by the printed phrase over the whole producer card, so a card with that phrase and a separate opponent-only edict keeps both.
*/
function hostDiesAsYours(t: GameEvent, a: CardTags["abilities"][number], chars: CardTags["characteristics"], abilities: CardTags["abilities"], e0: GameEvent, producer: readonly GameEvent[], producerText: string, h: Hierarchy, consumerText: string): GameEvent {
  if (a.trigger?.host !== true || a.grantedBy !== undefined || (t.verb !== "dies" && t.verb !== "leaves") || t.subject.control !== "any") return t;
  // ONLY A HOST KNOWN TO BE YOURS IS NARROWED: Equipment (no Enchant line) or an Aura `auraHostSide` reads as own-side (Fungal Fortitude, Demonic Vigor, Necrosynthesis give a pump or grant). An Aura of unknown side (Creature Bond,
  // Funeral March, Minion's Return, the steal Auras, Fool's Demise: `undefined`) and an opponent-side one keep main's reading, as `aura-host-control.test.ts` pins.
  const enchants = chars.enchants;
  if (enchants !== undefined && auraHostSide(enchants, abilities) !== "own") return t;
  // A TRIGGER THAT ACTS ON THE DEAD CREATURE'S CONTROLLER is the opponent side's ("this Aura deals 3 damage to that creature's controller", Impending Doom; "its controller loses 2 life", Decomposition; "its controller chooses target creature one of their opponents controls", Necrotic Plague), whatever the pump says: main's reading. Read from the trigger's own printed line, not the whole card.
  if (hostDeathLineActsOnController(consumerText)) return t;
  // A GOAD AURA is made for an opponent's creature (Ghoulish Impetus: on your own creature goad is only a drawback), and an Aura that re-attaches "at random" (Infectious Rage) moves to a host that can be anyone's: main's reading. Local to this
  // function; `auraHostSide` still reads both as own-side for its other callers. Reins of the Vinesteed re-attaches to a creature YOU choose and stays own-side.
  if (abilities.some((x) => (x.emits ?? []).some((m) => m.verb === "goad")) || hostDeathLineReattachesAtRandom(consumerText)) return t;
  // A creature the producer itself sacrifices or loses is the producer's: yours ("Its controller sacrifices it", Goblin Ski Patrol).
  if (e0.subject.self === true) return t;
  if (e0.subject.control === "opp") {
    // "Its controller sacrifices" names whoever controls the thing, not an opponent (Cauldron Dance's put creature, Killing Wave and Fade Away's "for each creature, its controller sacrifices"); derive stores them `opp`.
    if (/\bits controller sacrifices\b/i.test(producerText)) return t;
    // The question here is WHOSE creature the event can take, not which: the host is a creature of yours (a token, a coloured one), so the colour, count, subtype and token the event names ("Destroy target black creature", "target monocolored
    // creature", "creature token", "if it's blue") are no bar. `eventMatches` below still judges the class itself.
    const { colors: _c, colorCount: _cc, subtype: _st, notSubtype: _nst, anyOf: _any, historic: _hi, token: _tk, ...kind } = e0.subject;
    const yours: SubjectFilter = { control: "you", token: null, ...(kind.type !== undefined ? { type: kind.type } : {}) };
    const probe: GameEvent = { ...e0, subject: { ...kind, token: null } };
    if (eventReachesAura(probe, auraReachContext(producer, producerText, { ...yours, colors: ["W", "U", "B", "R", "G"] }), yours, h)) return t;
  }
  return { ...t, subject: { ...t.subject, control: "you" } };
}

/** THE DIRECT ROUTE: A REMOVAL THAT TAKES THE AURA ITSELF (#1575). An Aura's own "when this Aura leaves the battlefield" trigger is stored with the subtype `aura`, and a removal event typed `enchantment` or `permanent` ("Destroy all enchantments":
 *  Cleanfall; "destroy all permanents other than this Equipment": Worldslayer; "sacrifice a permanent": Saw) states no subtype, so `eventMatches` could not show it is an Aura and refused it. Here the event is compared with the Aura
 *  itself: it counts when `eventReachesAura` says it could take the Aura off the battlefield (the rules of the host route, aura-reach.ts), and the trigger is then judged without its subtype and control. The self-identity gate
 *  (`subjectMatches` on the Aura's printed characteristics) and every other `eventMatches` gate still run on it. Returns the event to use, or null.
 *  CEILING: only an Aura's own trigger (not a granted one) with the subtype `aura` and a leave or death verb; an event that already matches as printed (a "destroy target Aura") is not touched; a stated subtype on the event is held against the Aura;
 *  the printed opponent-only cue list is the host route's ("defending player controls" and a "that player controls" the sentence itself ties to an opponent or to our own dealer are on it since #1577: Aberrant, Dawning Purist; Kogla keeps its pair through the whole-card cue reading, its "Return target Human you control" is a target of yours; a dealer named by the card's name is not read); an untyped removal pairs nothing here, and since #1577 nothing on the host route either (`namesAClass`). */
function auraOwnLeaves(chars: CardTags["characteristics"], a: CardTags["abilities"][number], e: GameEvent, t: GameEvent, h: Hierarchy, producer: readonly GameEvent[], producerText: string): boolean {
  if (chars.enchants === undefined || a.grantedBy !== undefined || t.subject.self !== true || (t.verb !== "dies" && t.verb !== "leaves")) return false;
  if (!list(t.subject.subtype).includes("aura") || list(t.subject.type).length > 0) return false;
  // THE EVENT NAMES A CLASS. An untyped removal (a bare "it": Bomb Squad's destroy, Cut the Tethers' return of a Spirit) states no class that could be an Aura, and a `selection` is read by `selectionCanIncludeAura` (aura-reach.ts,
  // inside `eventReachesAura`): the one rule both routes use (#1579).
  const s = e.subject;
  if (!namesAClass(s)) return false;
  const aura = characteristicsSubject({ characteristics: chars } as CardTags);
  if (!eventReachesAura(e, auraReachContext(producer, producerText, aura), aura, h)) return false;
  const { subtype: _aura, ...rest } = t.subject;
  return eventMatches(e, { ...t, subject: { ...rest, control: "any" } }, h);
}

/** WHOSE CREATURE AN AURA GOES ON, in both directions (#1513). A printed "Enchant creature an opponent controls" is `control: opp` and a printed "you control"
 *  is `you`; `subjectMatches` honours both. A plain "Enchant creature" is stored `control: any` for Rancor and Bitter Chill alike, so the side is read off what the Aura
 *  does to its host. OPPONENT'S: it only takes from it (an `untap-denial`, `restriction` or `debuff` static, or "that player sacrifices that creature unless they
 *  pay", the controller as payer -- Slow Motion) and gives it nothing (`pump`, `keyword-grant`). YOURS: it gives (`pump` or `keyword-grant`), and does not rewrite the
 *  host (`animate`: Eye of Nidhogg gives flying and deathtouch but also goads, and is put on an opponent's creature) and does not kill it from its own trigger
 *  (Parallax Dementia's +3/+2 comes with "destroy enchanted creature"). Anything else (Chime of Night, Fool's Demise, Krovikan Whispers, Reality Acid) is
 *  `undefined`: unknown, and the pair is kept as it was.
 *  CEILING: a heuristic over the stored effect kinds, not a printed fact. Of the 32 corpus Auras with an Enchant line and a self dies/leaves trigger, 5 read opponent-side
 *  (Bitter Chill, Cessation, Despondency, Sluggishness, Slow Motion); a debuff Aura someone puts on their own creature (a Pacifism on a creature they mean to sacrifice) is the
 *  cost there, and a gift put on an opponent's creature (a Rancor on a creature you are about to hand over) is the cost on the other side. */
const HOST_TAKES = new Set(["untap-denial", "restriction", "debuff"]);
const HOST_GIVES = new Set(["pump", "keyword-grant"]);
// Read from the ORIGINAL abilities: `withLiveKills` blanks the fact kinds (`restriction`, `untap-denial`) in the copy the pair loop walks.
function auraHostSide(host: NonNullable<CardTags["characteristics"]["enchants"]>, abilities: CardTags["abilities"]): "opp" | "own" | undefined {
  if (host.control === "opp") return "opp";
  if (host.control === "you") return "own";
  const gives = abilities.some((x) => HOST_GIVES.has(x.effect.kind));
  const takes = abilities.some((x) => HOST_TAKES.has(x.effect.kind) || (x.unless?.payer === "controller" && (x.emits ?? []).some((m) => m.verb === "sacrifice")));
  if (takes && !gives) return "opp";
  const rewrites = abilities.some((x) => x.effect.kind === "animate" || (x.trigger?.subject?.self === true && (x.emits ?? []).some((m) => m.verb === "dies")));
  // Only a creature host: "Enchant Mountain" (Goblin Shrine) and "Enchant creature or artifact" (Gift of Wrath) name no side.
  return gives && !rewrites && list(host.type).join() === "creature" ? "own" : undefined;
}

/** AN UNTYPED LAND PUT RESOLVES AGAINST THE DECK'S OWN LANDS (owner ruling 2026-09-16, recall v6
 *  #197 PuPu UFO -> Valakut). "Put a land card from your hand onto the battlefield" promises no
 *  Mountain in isolation -- the #140 line, a fill that cannot promise the class -- but in a deck
 *  whose lands ARE Mountains it puts one, and the owner chose the deck reading over the refusal.
 *  Resolved at MATCH time, against the subtype the consumer's trigger names, and never written
 *  back to the tags: the reason's key comes from the CONSUMER's trigger (`enters:mountain`), and
 *  `themeSubjectKey` reads a subject's first `anyOf` branch, so a rewritten emit would have
 *  re-keyed every ramp spell's landfall supply from `enters:land` to `enters:forest`. A "basic
 *  land card" put reaches only the basics' types, so Rampant Growth finds Valakut a basic Mountain
 *  and never a Smoldering Marsh. Corpus: 87 basic-from-library puts, 49 untyped from hand, 34 from
 *  a graveyard; 25 `enters` triggers name a land subtype (Mountain 8, Forest 7, Swamp 3, Gate 3). */
function landPutFor(e: GameEvent, t: GameEvent, landTypes: LandTypes | undefined, own: ReadonlySet<string>, h: Hierarchy, coTypes?: readonly string[]): GameEvent | null {
  if (eventMatches(e, t, h, coTypes)) return e;
  if (!landTypes || t.verb !== "enters") return null;
  const s = e.subject;
  if (e.verb !== "enters" || (s.zone !== undefined && s.zone !== "battlefield") || s.self === true) return null;
  if (s.subtype !== undefined || s.anyOf !== undefined || !list(s.type).includes("land")) return null;
  // ONLY AN AUTHORED PUT IS RESOLVED. A subtype-less land's own implied "it enters" is the same
  // untyped land event, and resolving it read Bloodstained Mire ENTERING as a Mountain entering
  // (rakdos-landfall, caught on the second measurement). The card's own events are excluded by the
  // identity `producerEvents` dedupes on.
  if (own.has(JSON.stringify(e))) return null;
  const pool = s.basic === true ? landTypes.basic : landTypes.any;
  // Resolved to the subtype the CONSUMER asks for, one at a time, so the sentence names the land
  // that was actually put ("When a Mountain enters thanks to PuPu UFO") and `producerCanBeSubject`
  // cannot mistake the put for the producer's own entry. Two earlier shapes failed exactly there:
  // an `anyOf` over every deck subtype dropped the plain reading and lost 89 edges (subtype-less
  // lands' own ETBs), and an empty first branch to restore it read as the producer itself
  // entering ("When Gerrard's Hourglass Pendant enters, Valakut deals 3 damage").
  const wanted = [...list(t.subject.subtype), ...(t.subject.anyOf ?? []).flatMap((b) => list(b.subtype))];
  for (const subtype of wanted) {
    if (!pool.includes(subtype)) continue;
    const typed = { ...e, subject: { ...s, subtype } };
    if (eventMatches(typed, t, h)) return typed;
  }
  return null;
}


/** The five basic land types, which a board count may name and which never form an edge -- see the
 *  board-count channel for why. */
/** A board count over one of these is a count of the deck itself. See the board-count edge. */
export const WHOLE_DECK_TYPES: ReadonlySet<string> = new Set(["creature", "permanent", "card", "spell", "land"]);

/** DOES A BOARD COUNT SAY SOMETHING ABOUT A DECK, OR ABOUT MAGIC? The one gate the two count passes
 *  share -- a payoff that GROWS with the count (`scalingSubject`) and one that is GATED on it
 *  (`thresholdSubject`).
 *
 *  **"CREATURES YOU CONTROL" NOW COUNTS (owner ruling 2026-09-27, #561)**: Massive Raid in a go-wide
 *  deck. +1,271 scaling and +206 threshold reasons on the 71 decks, panel and compass unchanged,
 *  one judged-REAL panel pair and one quarantined calibration pair recovered. `permanent` and `land`
 *  stay the whole board, per the argument below.
 *
 *  A BARE CARD TYPE IS A MESH, NOT A SYNERGY, and this is the gate that keeps the channel honest.
 *  "Creatures you control" is satisfied by every creature in the deck: forty edges saying the same
 *  nothing, which is the engine's own "playing Magic is not a synergy" rule. MEASURED 2026-09-04:
 *  685 battlefield counts are derived and 248 name a subtype -- those are the ones that say
 *  something about a DECK rather than about Magic.
 *
 *  A NON-CREATURE CARD TYPE COUNTS TOO (owner's ruling, 2026-09-09, on the recall v4 scaling
 *  family): "this creature gets +1/+0 for each ARTIFACT you control" (Storm-Kiln Artist) relates to
 *  every artifact in the deck, Sol Ring included, and refusing it was wrong -- "at some point we
 *  have to have magnitude of specific edges, cause some are stronger than others". So the
 *  subtype-only gate is relaxed to any single type except the three that ARE the deck: `creature`
 *  (313 corpus counts; a creature deck) and `permanent` (71) are the whole board, and `land` (129)
 *  is the mana base, which the standing ruling keeps out of synergy. Those wait for magnitude, not
 *  for a rule. Measured on the 71 decks: edges 36,596 -> 38,238, reasons 47,737 -> 50,416, MESHED
 *  289 unchanged, panel precision unchanged, 10 new claims to judge.
 *
 *  A DISJUNCTION OF NARROW TYPES IS NARROWER THAN EITHER WHOLE BOARD (recall v6 #161, 2026-09-10):
 *  Nettlecyst counts "each artifact and/or enchantment", and demanding exactly ONE type refused it.
 *  Every branch must be outside the whole deck; "artifact or creature" is still the board. AND A
 *  KEYWORD NARROWS THE WAY A SUBTYPE DOES (v6 #106): Blight Pile counts "creatures with defender",
 *  which is `creature` plus `keyword` -- the type alone is the whole board, and the keyword is what
 *  makes it a minority of it.
 *
 *  A BASIC LAND TYPE IS THE MANA BASE. 20 corpus cards count Swamps and 13 count Mountains; a
 *  mono-black deck runs thirty Swamps, and thirty edges into one payoff is the same mesh wearing a
 *  different costume. The partial reversal for fetchlands and Urza's Saga is about a land that FINDS
 *  something, not about a basic being counted.
 *
 *  AN OPPONENT'S BOARD IS NOT FED BY YOUR CARD. */
export function boardCountNarrows(counted: SubjectFilter): boolean {
  // A CONJUNCTION ("artifact creatures you control", #1813, owner ruling 2026-11-26) is a minority of the deck whatever its parts: it narrows. An opponent's board is still no count of yours.
  if (conjunctionKey(counted) !== undefined) return counted.control !== "opp";
  const subtype = Array.isArray(counted.subtype) ? counted.subtype[0] : counted.subtype;
  const types = Array.isArray(counted.type) ? counted.type : counted.type ? [counted.type] : [];
  // A TOKEN count narrows even a whole-deck type (issue #502): "creature tokens you control" is fed
  // by what MAKES creature tokens, not by every creature in the deck.
  // AND A CREATURE COUNT OF YOUR OWN (owner ruling 2026-09-27, #561): Massive Raid's "the number of
  // creatures you control" is fed by every creature, as the go-wide deck means it to be.
  const creatureCount = types.length === 1 && types[0] === "creature" && counted.control === "you";
  const typedCount = subtype === undefined && types.length > 0
    && (counted.token === true || creatureCount || types.every((ty) => !WHOLE_DECK_TYPES.has(ty)));
  const keywordCount = subtype === undefined && (counted.keyword?.length ?? 0) > 0;
  if (subtype === undefined && !typedCount && !keywordCount) return false;
  if (subtype !== undefined && BASIC_LAND_TYPE_SET.has(subtype)) return false;
  return counted.control !== "opp";
}

/** A CARD THAT TURNS THE BOARD OFF FEEDS NOTHING ON IT. Dress Down's "creatures lose all abilities"
 *  is a layer-6 effect (CR 613.1f) that applies the moment it is on the battlefield, so when the
 *  game checks Grim Guardian's constellation the Guardian has no abilities and nothing triggers;
 *  every claim from P to a creature runs through an ability the creature no longer has. A
 *  noncreature payoff is untouched, and P's own triggers are its own.
 *
 *  CEILINGS, per CR 613. Layer 4 runs first, so an animated land is a creature here at the table
 *  and a printed noncreature to this test (characteristics are printed). Within layer 6 a later
 *  grant survives by timestamp; the engine has no timestamps and refuses the pair anyway.
 *  Dependency loops (613.8, Humility + Opalescence) are not modelled. And a silence is a THREE-card
 *  fact -- Humility on the board mutes Grim Guardian against every other enchantment -- which a
 *  pairwise edge cannot see; that is a deck-level report, not an edge. Owner, 2026-09-05. */
function silencedBy(p: DeckCard, c: DeckCard, h: Hierarchy): boolean {
  if (!p.tags || !c.tags) return false;
  return p.tags.abilities.some((a) => a.kind === "static" && a.effect.kind === "ability-loss"
    && a.effect.subject !== undefined && a.effect.subject.self !== true && a.effect.subject.scope !== "target"
    // A CLASS, OR NOTHING. An Aura's "enchanted creature loses all abilities" keeps no class through
    // the narrowing gate and arrives typeless -- and a typeless subject matches every card. Darksteel
    // Mutation silences its host, not the deck.
    && (list(a.effect.subject.type).length > 0 || list(a.effect.subject.subtype).length > 0)
    // ...and a HOST is one permanent even when its type survives (#1435): Flood the Engine / Stop Cold's "enchanted permanent" keeps `permanent`, which matches every card.
    && a.host !== true
    // ONLY THE ACTIVATED ABILITIES (#1424): Cursed Totem / Stony Silence / Linvala stop activation and leave every triggered ability of the class working, so the
    // class's triggers are not silenced. CEILING: a pair whose channel is the class's ACTIVATED ability (a sacrifice outlet under Cursed Totem) keeps its claim.
    && (a.effect.subject.abilityKind === undefined || a.effect.subject.abilityKind.includes("triggered"))
    && subjectMatches(characteristicsSubject(c.tags!, c.card.name), a.effect.subject, h));
}

export function directedReasons(p0: DeckCard, c0: DeckCard, h: Hierarchy, opts: ReasonOptions = {}): Reason[] {
  const p1 = withLiveKills(p0, opts);
  const c1 = p0 === c0 ? p1 : withLiveKills(c0, opts);
  if (!p1.tags || !c1.tags) return [];
  // AN UNRESOLVED CHOSEN CREATURE TYPE (no deck: a card page, a partner suggestion, pair isolation) pairs only with a creature that itself cares about a creature type (owner ruling 2026-11-07, #1526 part 2;
  // `refuseUnresolvedChosenTypes`). In a deck `resolveChosenTypes` has run and there is nothing left to refuse. A card paired with itself keeps its own.
  const refusedFor = <T extends DeckCard>(x: T, other: DeckCard): T => {
    // THE RULING IS ABOUT CREATURE PARTNERS (review of #1526): a non-creature partner (Hardened Scales, Doubling Season, a draw payoff) is paired as it always was, with or without a deck.
    if (!other.tags || p0 === c0 || !other.tags.characteristics.types.some((t) => t.toLowerCase() === "creature")) return x;
    const t = refuseUnresolvedChosenTypes(x.tags!, x.card.oracleText);
    return t === x.tags || caresAboutCreatureType(other.tags, other.card) ? x : { ...x, tags: t };
  };
  const p = refusedFor(p1, c1);
  const c = p0 === c0 ? p : refusedFor(c1, p1);
  if (!p.tags || !c.tags) return [];
  if (silencedBy(p, c, h)) return [];
  // Both sides carry tags from here on, which is what `TaggedCard` records for the channels.
  const cLosesOnEnter = (c0.tags?.abilities ?? []).some((a) => isSelfLoss(a) && a.trigger?.subject?.self === true && a.trigger.verbs.includes("enters"));
  const s: PairScope = { p: p as TaggedCard, c: c as TaggedCard, h, opts, pEvents: pEventsFor(p.tags, c.tags), reasons: [], cLosesOnEnter, cAbilitiesRaw: c0.tags?.abilities };
  // THE ORDER IS PART OF THE OUTPUT. Each channel appends to one list, and `dedupeReasons` keeps the
  // first of two identical claims, so reordering these calls can change which one survives.
  eventEdges(s);
  // A REPLACEMENT MAKES THE EFFECT BETTER, NOT THE OTHER WAY AROUND (owner, 2026-09-29): Alhammarret's
  // Archive doubles Loyal Drake's draw, so the edge is Archive -> Drake. The multiplier's trigger
  // still HEARS the other card's event, so the match runs with the sides swapped, over P's
  // replacements only; the reason is then written P -> C (its sentence already says what the
  // replacement does -- "puts one more +1/+1 counter on it", pinned by the compass), the direction `stampSides`, the
  // face names and the card-scoring loop in `analyze.ts` all read. (A swap done inside the event
  // pass, the first cut, was re-stamped from the wrong side by `stampSides`.)
  if (p.tags.abilities.some((a) => a.replacement === true)) {
    const heard: PairScope = { p: c as TaggedCard, c: p as TaggedCard, h, opts, pEvents: producerEvents(c.tags), reasons: [], replacementOnly: true };
    eventEdges(heard);
    for (const { producerAbility: pa, consumerAbility: ca, impliedProducer: _implied, ...r } of heard.reasons) {
      s.reasons.push({
        ...r, producer: p.card.name, consumer: c.card.name,
        ...(ca !== undefined ? { producerAbility: ca } : {}),
        ...(pa !== undefined ? { consumerAbility: pa } : {}),
      });
    }
  }
  reanimatorEdges(s);
  exileProcessingEdges(s);
  graveyardScalingEdges(s);
  boardCountEdges(s);
  lifeLostEdges(s);
  donatedCountEdges(s);
  countGateEdges(s);
  staticEdges(s);
  triggerDoublingEdges(s);
  copyAbilityEdges(s);
  fodderEdges(s);
  cheatEdges(s);
  reuseEdges(s);
  flashTimingEdges(s);
  delveEdges(s);
  // The channels that read a FACT kind raw: see `playFromTopEdges`.
  const raw: PairScope = { ...s, p: p0 as TaggedCard, c: c0 as TaggedCard };
  playFromTopEdges(raw);
  extraLoyaltyEdges(raw);
  imprintEdges(s);
  // NO "RECURSION RE-FIRES A DEATH TRIGGER" PASS. One existed for a day (PR #295, recall v4 #145:
  // Sheoldred returning Vindictive Lich "so it can die again") and the owner judged all three of its
  // panel claims FALSE on 2026-09-09: "the edge should be just reanimation -- sure it can die again,
  // but that is the point of reanimation in the first place." A death trigger firing after a
  // reanimation is what reanimating a creature IS, not a second relation between the two cards, so
  // the recursion channel (`graveyard-recursion:*`, the entry gate above) carries the whole claim.
  tutorEdges(s);
  typedRecursionEdges(s);
  counterPresenceEdges(s);
  counterCostEdges(s);
  copyFamilyEdges(s);
  landConditionEdges(s);
  creatureConditionEdges(s);
  return dedupeReasons(s.reasons.map((r) => withMillScope(stampSides(r, p, c), c.tags!.abilities)));
}

/** WHOSE LIBRARY THE CONSUMER MILLS, stamped on a `mill` reason (#721) so the category table, which sees only the reason, can tell a self-mill from an opponent mill.
 *  Read from the ability the reason points at (`consumerAbility`) when it is a mill; otherwise from every mill ability the consumer prints.
 *  CEILING: a reason that names no ability (a channel other than the event pass) on a card with a self-mill AND an opponent-mill ability reads `any`, so it joins graveyard-matters and win-condition both. */
export function withMillScope(r: Reason, consumerAbilities: CardTags["abilities"]): Reason {
  if (r.effectKind !== "mill") return r;
  const named = r.consumerAbility !== undefined ? consumerAbilities[r.consumerAbility] : undefined;
  const scope = joinMillScopes((named?.effect.kind === "mill" ? [named] : consumerAbilities).map(millScopeOf));
  if (scope === undefined) return r;
  const mills = (named?.effect.kind === "mill" ? [named] : consumerAbilities).filter((a) => a.effect.kind === "mill");
  const optional = mills.length > 0 && mills.every((a) => a.optional === true);
  return optional ? { ...r, millScope: scope, millOptional: true } : { ...r, millScope: scope };
}

/** A card whose tags are known. `directedReasons` checks both sides before any channel runs. */
type TaggedCard = DeckCard & { tags: CardTags };

/** What every channel reads: the directed pair, the type hierarchy, the options, the producer's
 *  events (built once, read by most channels), and the one list every channel appends its claims
 *  to. Each channel below is one relation between the two cards, in the order they run. */
interface PairScope {
  p: TaggedCard;
  c: TaggedCard;
  h: Hierarchy;
  opts: ReasonOptions;
  pEvents: GameEvent[];
  reasons: Reason[];
  /** The event pass run with the sides SWAPPED, over the consumer's CR 614 replacements only. */
  replacementOnly?: boolean;
  /** The consumer's own enters trigger loses its controller the game: nobody puts it into play except by casting. */
  cLosesOnEnter?: boolean;
  /** The consumer's abilities as derived: `c.tags` is the copy `withLiveKills` blanked (fact kinds, refused triggers). */
  cAbilitiesRaw?: CardTags["abilities"];
}

/** A SYMMETRIC PUNISHER IS NOT A PAYOFF FOR YOUR OWN ACTION (#1591). "Whenever a player gains life, that player loses 2 life for each 1 life they gained" (False Cure), "whenever a player casts a spell with mana value 3 or
 *  less, this creature deals 2 damage to that player" (Eidolon of the Great Revel), "that player discards a card" (Oppression), "that player sacrifices a permanent" (Aether Barrier): the trigger hears ANY player do the thing
 *  and the effect lands on whoever did it. When that is you, the card costs you, so a producer whose event is only YOURS forms no edge into it; one that makes an opponent or any player act still does.
 *  Read off stored fields plus one printed cue, no new field: the trigger's subject is `any` on a verb a PLAYER performs (there the subject's control is the actor), the ability emits a loss -- life, damage to a player, a
 *  discard, a sacrifice -- whose subject is `any` with no scope and is not the card itself, and the card prints "that player" / "they" / "them" after its "a player" trigger. The cue is needed because an unscoped `any` is also
 *  what derive leaves when it could not tell who acts: "Whenever a player casts a spell, sacrifice a creature" (Desecration Elemental) is YOUR sacrifice whoever cast, stored `any`.
 *  A player PUTTING a permanent onto the battlefield is that player's action as well ("Whenever a player puts an Island or blue permanent onto the battlefield, that player sacrifices ...": Nature's Wrath; Tourach's Chant,
 *  Thelon's Chant): an `enters` trigger is admitted, and only the printed "a player ... that player" tells it from "whenever a land enters" (Zo-Zu). The Chants' "unless they put a -1/-1 counter on a creature they control" is
 *  stored as an ability of its own and counts as the same price.
 *  CEILING: for `enters` the gate reads the permanent's CONTROLLER as the player who put it. The putter is the player the effect instructs (CR 110.2a), and the two part where the effect names another controller: "you may search
 *  your library for a Forest card, put it onto the battlefield tapped under target player's control" (Yavimaya Dryad) is YOUR put of a Forest someone else may control, stored `enters` `any`, so Dryad -> Tourach's Chant is kept
 *  though the Chant would hit you; and a permanent another player puts under your control is stored `you` and refused. The stored emit carries who controls the permanent, not who put it.
 *  Measured on the commander-legal corpus at DERIVE 494: 28 ability-verb rows on 25 cards (cast 19, enters 6, draw 2, gain-life 1).
 *  CEILING: the pair is refused, and the deck census with it (`buildCensus` given `oracleTexts`, #1598); `lines.ts` builds its demand from the trigger alone and still counts your own producers as supply for it. The cue is read on the whole card, not the ability's clause.
 *  CEILING: a PERMANENT's event with "that land's controller" / "its controller" and no "a player" trigger (Zo-Zu the Punisher, Ankh of Mishra, Rampaging Ferocidon, Poisonbelly Ogre; Liability's "put into a player's graveyard") is the same drawback and is not read: there the `any`
 *  subject is also how an Aura's "enchanted creature" is stored (Insolence, Psychic Venom), where you pick whose permanent it is. A loss that comes with a gift (none on these verbs today) would be refused whole.
 *  CEILING: a mill of "that player" (The Master of Lake-town) is not counted as a loss -- a deck may want its own mill -- and a spell countered "unless that player pays" (Nether Void) is not either. */
const PLAYER_ACTION_VERBS: ReadonlySet<string> = new Set(["cast", "draw", "gain-life", "lose-life", "discard", "sacrifice", "land-play", "mill", "enters"]);
const ACTOR_LOSS_VERBS: ReadonlySet<string> = new Set(["lose-life", "non-combat-damage", "discard", "sacrifice"]);
/** "Whenever a player <does it>, ... that player / they / them ...": scanned a sentence at a time with string search, so no pattern backtracks over the text. */
function printsItsActor(oracleText: string | undefined): boolean {
  for (const sentence of (oracleText ?? "").toLowerCase().split(/[.\n]/)) {
    const at = sentence.search(/\bwhen(?:ever)? a player\b/);
    const comma = at < 0 ? -1 : sentence.indexOf(",", at);
    if (comma >= 0 && /\b(?:that player|they|them)\b/.test(sentence.slice(comma))) return true;
  }
  return false;
}
export function punishesItsActor(a: Pick<CardTags["abilities"][number], "trigger" | "emits">, verb: string, oracleText: string | undefined): boolean {
  if (a.trigger?.subject?.control !== "any" || !PLAYER_ACTION_VERBS.has(verb)) return false;
  const loses = (a.emits ?? []).some((e) => {
    const s = e.subject;
    if (s.control !== "any" || s.scope !== undefined || s.self === true) return false;
    // "...unless they put a -1/-1 counter on a creature they control" (Tourach's Chant, Thelon's Chant): the other half of the same price, stored as an ability of its own.
    if (e.verb === "counter-added") return s.counter === "-1/-1";
    if (!ACTOR_LOSS_VERBS.has(e.verb)) return false;
    // Damage to a PLAYER: an emit typed by a permanent ("deals 2 damage to that creature"), or split over several recipients, is not the actor's loss.
    return e.verb !== "non-combat-damage" || (s.anyOf === undefined && list(s.type).length === 0 && list(s.subtype).length === 0);
  });
  return loses && printsItsActor(oracleText);
}

// EVENT EDGES: a producer event against a consumer trigger. The main channel; every other
// channel below is a relation this one cannot express.
function eventEdges({ p, c, h, opts, pEvents, reasons, replacementOnly, cAbilitiesRaw }: PairScope): void {
  const co = coTypesFor(opts, p, c);
  // The producer's own implied events, for `landPutFor`; built only where a deck is known.
  const ownEvents: ReadonlySet<string> = opts.landTypes
    ? new Set(impliedEvents(p.tags.characteristics).map((x) => JSON.stringify(normalizeZoneEvent(x))))
    : new Set();

  // Event edges: normalized producer event ↔ normalized consumer trigger.
  // A printed KEYWORD can be a triggered ability too, and its reminder text is inert at the clause
  // layer, so `tags.abilities` never holds it — see `keywordAbilities`. The demand half of the same
  // channel `keywordEvents` supplies.
  // A PROLIFERATE HAS A DEMAND AS WELL AS A SUPPLY. `impliedCounterEvents` has made a proliferate
  // SUPPLY an untyped counter-added since it shipped, and nothing made it ASK for one -- so Radstorm
  // and Virulent Silencer were two producers with no edge between them. Same channel shape as the
  // keyword line above: a synthetic consumer ability this loop already knows how to read.
  // AN ENTER-AS-A-COPY REPLACEMENT IS A REASON TO BE BLINKED. Read off the FACE's own printed text
  // (`faceDeckCards` gives each face its own `oracleText`), so a modal DFC's land back is not handed
  // a clone demand. See `enterAsCopyAbilities`.
  const cAbilities = [
    ...c.tags.abilities,
    ...keywordAbilities(c.tags.characteristics),
    ...proliferateAbilities(c.tags),
    ...enterAsCopyAbilities(c.card.oracleText, c.tags.characteristics),
    ...preparedAbilities(c.tags.characteristics),
  ];
  // A PROLIFERATE MULTIPLIES A COUNTER THAT IS ALREADY THERE (CR 701.34); IT CANNOT BE THE ORIGIN OF
  // ONE. Without this, the producer's own proliferate-implied counter-added satisfies the consumer's
  // proliferate demand and two proliferate cards edge to each other over a counter neither of them
  // made. Computed only when the consumer actually asks, so an ordinary pair pays nothing.
  //
  // IMPLIED MINUS AUTHORED, not implied alone: 6 of the 24 proliferate cards ALSO author a real
  // counter-added (Sword of Truth and Justice, Yawgmoth, Lulu, Tidus, Tromell, Patrolling
  // Peacemaker), and those are genuine origins another proliferate should reach. No authored emit
  // collides with its own card's implied one in today's corpus (measured: 0 of 24) -- but the shape
  // is printable, `producerEvents` dedupes identical events, and a rule that is right only by luck
  // would delete a real origin the first time one is printed.
  const asksToProliferate = cAbilities.some(
    (a) => a.effect.kind === "proliferate" && (a.trigger?.verbs ?? []).includes("counter-added"),
  );
  const notAnOrigin = new Set<string>();
  if (asksToProliferate) {
    const base = baseEvents(p.tags);
    const authored = new Set(base.filter((e) => e.verb === "counter-added").map((e) => JSON.stringify(e)));
    for (const e of impliedCounterEvents(base)) {
      const k = JSON.stringify(e);
      if (!authored.has(k)) notAnOrigin.add(k);
    }
  }
  // ABILITY ROUTES: which of the producer's abilities supplied each event (spec 2026-09-25).
  const origins = producerEventOrigins(p.tags);
  const rekeyed: { at: number; was: string }[] = [];
  const realAbilities = c.tags.abilities.length;
  for (const e0 of pEvents) {
    for (const [ai, a] of cAbilities.entries()) {
      // A REPLACEMENT'S TRIGGER IS MATCHED FROM ITS OWN SIDE (owner, 2026-09-29): see `directedReasons`.
      if ((a.replacement === true) !== (replacementOnly === true)) continue;
      if (!a.trigger) continue;
      if (isReflexiveTrigger(a)) continue;
      // A TOKEN'S DEATH HEARS NO GRANT THAT ONLY RETURNS THE DYING CREATURE (#1818, CR 704.5d): the token node itself, or a maker's emit of its token's death on the card page.
      if ((e0.verb === "dies" || e0.verb === "leaves" || e0.verb === "exiled") && tokenLeaves(p, e0) && grantReturnsOnlyItself(c, a)) continue;
      if (a.effect.kind === "proliferate" && notAnOrigin.has(JSON.stringify(e0))) continue;
      for (const rawVerb of a.trigger.verbs) {
        // YOUR OWN ACTION INTO A PUNISHER OF "THAT PLAYER" IS A COST, NOT A PAYOFF (#1591): see `punishesItsActor`.
        if (e0.subject.control === "you" && punishesItsActor(a, rawVerb, c.card.oracleText)) continue;
        const t = hostDiesAsYours(normalizeZoneEvent({ verb: rawVerb, subject: a.trigger.subject, ...(a.trigger.amount ? { amountIs: a.trigger.amount } : {}), ...(a.trigger.victim ? { victimIs: a.trigger.victim } : {}), ...(a.trigger.cause ? { causeIs: a.trigger.cause } : {}) }), a, c.tags.characteristics, cAbilitiesRaw ?? c.tags.abilities, e0, pEvents, p.card.oracleText ?? "", h, c.card.oracleText ?? "");
        // `e` is `e0` when it matches as authored, or an untyped land put resolved against the
        // deck's lands to the subtype this trigger names (`landPutFor`); null is no match.
        const viaHost = auraHostLeaves(c.tags.characteristics, a, e0, t, h, cAbilitiesRaw ?? c.tags.abilities, pEvents, p.card.oracleText ?? "");
        const viaAura = !viaHost && !eventMatches(e0, t, h, co) && auraOwnLeaves(c.tags.characteristics, a, e0, t, h, pEvents, p.card.oracleText ?? "");
        const e = viaHost || viaAura ? e0 : landPutFor(e0, t, opts.landTypes, ownEvents, h, co);
        if (!e) continue;
        // TOKENS MEDIATE (Task 7, tokens-as-nodes, 2026-08-16). A maker's own "a Treasure enters"
        // event and the Treasure NODE's own implied "it enters" event (Task 6 -- `selfSubject` in
        // implied.ts now reads `chars.token` instead of hardcoding false) state the identical fact
        // twice: once as a direct maker->payoff edge, once as the two-hop maker->token->payoff path
        // the token node already supplies on its own (it rides the same `pairPool` every other card
        // does, per `analyze.ts`). Drop the shortcut; the two-hop path stands.
        //
        // TWO EXEMPTIONS, both required for the design to hold together and both PROVEN by a test in
        // edges.test.ts rather than assumed:
        //  - the PRODUCER must not itself be a token node. A token's own implied `enters` ALSO
        //    carries `subject.token === true` -- that is exactly what lets it supply the second hop --
        //    so a token-blind rule would delete that hop along with the first and leave no path at
        //    all between the maker and its payoffs.
        //  - `create-token` is never suppressed. It is not a legal TRIGGERS member the clause layer
        //    can produce (normalize-prompt.ts's TRIGGERS has no such event), so the only ability in
        //    the corpus with `trigger.verbs` including it is a CR 614 multiplier
        //    (derive/replacement.ts) -- and a token never "creates a token" by existing, so there is
        //    no second hop for that verb to duplicate. The owner's ruling: a multiplier consumes the
        //    MAKER's action, never the token's, and this is why the generic rule needs no special case
        //    for it once the verb is excluded.
        //  - the producer must actually HAVE a token a node can be built from. Suppression trades a
        //    direct edge for a two-hop path; if the trade receives nothing, the relation is simply
        //    deleted. Second Harvest's only token part is the placeholder "Copy" (type line
        //    `Token`, no card type, its own oracle text calling itself a stand-in), so its
        //    "for each token you control, create a copy" claimed NOTHING -- 0.3 rating, one
        //    partner, invisible to a Caretaker's Talent in the same deck. See
        //    `hasMediatingToken` in tokens.ts.
        //  - and the CALLER must be somewhere the second hop can exist. MEASURED 2026-09-04 on the
        //    partner artifact, which has no token nodes: the gate deleted 7,266 of 117,946 sampled
        //    token-only candidate pairs outright, and left 6,407 more rows describing the maker's
        //    own BODY entering, because the body was the only supply left to write a sentence from
        //    ("When Krenko, Mob Boss enters, Quest for the Goblin Lord puts counters on it" -- the
        //    one-shot reading of a repeatable engine). See `ReasonOptions.tokensMediate`.
        //  - and a DEPARTURE is never traded (#714). A token node implies its own ENTRY, never its
        //    own death: Urabrask's Forge's "sacrifice that token at the beginning of the next end
        //    step" was dropped for a Horror-token hop that states no departure, so Nadier's
        //    Nightblade drained off nothing the Forge makes.
        if (
          e.subject.token === true && t.verb !== "create-token" && !TOKEN_DEPARTURES.has(t.verb)
          && !p.isToken && !c.isToken
          && (opts.tokensMediate ?? true) && hasMediatingToken(p.card)
        ) continue;
        // A SELF trigger watches ONE permanent — its own. `selfEtbSelfSupplied` excludes implied and
        // token producers, but an AUTHORED emit that puts some OTHER object onto the battlefield
        // survived it, because a self subject names no type and so checks nothing: Windswept Heath
        // fetching a Forest "triggered" The Grey Havens' own ETB.
        //
        // The test is whether the producer's event could BE this card, not whether it was authored —
        // Bloodstained Mire really does fetch Raucous Theater (Land — Swamp Mountain) and fire its
        // ETB, and a rule that deleted that would be the mistake the taps work already caught once.
        // `zone` is dropped for the same reason as in the reanimator gate below: printed
        // characteristics sit in no zone.
        // A DAMAGE TRIGGER ON THE CARD ITSELF OR ON ITS HOST (#1471) IS JUDGED ON THE DEALER, NEVER ON THE VICTIM. An authored damage emit's `subject` is the one hit ("any target"), so the identity gate below compared the
        // wrong participant: Lightning Bolt (victim untyped) passed for Syr Carah, Atemsis and Nicol Bolas, and a bite (victim an opponent's creature) was refused for Exalted Angel. The recipient is judged in `eventMatches`
        // (`victimIs`); here the question is whether the DEALER can be this card (a typed dealer: a bite's "target creature you control", a grant) or its host (a creature you control).
        // A bare dealer is the producer itself; it can never be another card's self trigger. An implied combat event has no `dealer` and keeps the identity gate (its subject is the attacker).
        // A GRANTED self trigger ("Enchanted creature has 'Whenever this creature deals damage...'", Snake Umbra) is the HOST's, not the grantor's: it is judged as a host (a typed creature you control), as `auraHostLeaves` does.
        // A creature granting the trigger to ITSELF ("it enters with 'Whenever this creature deals damage...'", Rakavolver) is a plain self trigger, judged on the card; an Aura / Equipment / spell grant is the host's.
        const grantedToHost = a.grantedBy !== undefined && t.subject.self === true && !c.tags.characteristics.types.some((x) => x.toLowerCase() === "creature");
        const hostLike = a.trigger.host === true || grantedToHost;
        const ownDamage = DAMAGE_VERBS.has(t.verb) && DAMAGE_VERBS.has(e.verb) && e.dealer !== undefined && (t.subject.self === true || hostLike);
        if (ownDamage) {
          // A dealer that has LEFT the battlefield (a dies / leaves trigger's "it", `dealerGone`) is no creature a self or host trigger can watch: its own and its Aura's abilities do not function there (CR 113.6).
          // A "source you control" trigger is not `ownDamage` and still hears it (Tamanoa, Torbran).
          if (e.dealerGone === true) continue;
          if (!dealerCanBe(e.dealer!, hostLike ? undefined : characteristicsSubject(c.tags, c.card.name), h, a.trigger.host === true)) continue;
          // "Its controller" is the dealer's controller, and this dealer is YOUR creature: the player hit is you, never the opponent the trigger names (Backlash on your Atemsis).
          if (e.toDealerController === true && (t.victimIs === "opponent" || t.victimIs === "opponent-creature" || t.victimIs === "opponent-or-permanent")) continue;
        } else if (t.subject.self === true && !viaHost) {
          // "EXILED WITH THIS CARD" IS A SET ONLY THE PRODUCER CAN ENUMERATE, and the emit drops the
          // restriction: Gisa, Glorious Resurrector and The Darkness Crystal both emit a bare
          // `enters: creature` for "put all creature cards exiled with <me> onto the battlefield",
          // so they claimed to fire the self-ETB of every creature in the deck. Both judged FALSE.
          //
          // GATED ON THE OPPONENT CUE, and measuring is what forced it: **185 corpus cards say
          // "exiled with", 10 of them derive an enters/cast emit**, and refusing all ten would delete
          // real claims — Ghost Vacuum exiles from ANY graveyard and Colfenor's Urn exiles YOUR OWN
          // dying creatures, so both really can return a deck-mate and fire its trigger. Gisa and
          // The Darkness Crystal are replacement effects on a creature AN OPPONENT CONTROLS dying,
          // so the set can never hold a card of yours. Card-scoped printed cue, the same shape and
          // the same ceiling as `reducesItself`.
          if (exilesOnlyOpponents(p.card.oracleText)) continue;
          // A SWEEP'S CONDITION IS NOT A PRINTED CHARACTERISTIC EITHER (#1586): "the same mana value as that permanent" (Mists of Lorien), "that entered this turn" (Renet), "with the same name" (Deputy of Detention) are relations of the swept permanents to the board, which no type
          // line carries, and the consumer-side refusal of `subjectMatches` ("a demand nothing can check claims nothing") would drop every self trigger the sweep can reach. Stripped as `zone`, `counter` and `entersTapped` are, for the same reason.
          // A trigger GRANTED to another creature (Kaya the Inexorable's +1: "It gains 'When this creature dies ...'") is the HOST's: the sweep's spare ("Artifacts and planeswalkers you control", Urza, Planeswalker) is read against the grantor's printed type, a planeswalker of yours, and refused a real pair (#1586 review).
          const { zone: _eventZone, shares: _shares, history: _history, nameRelation: _nameRelation, ...unspared } = e.subject;
          const { except: _spared, ...identity } = unspared;
          if (!grantedToHost && _spared !== undefined) (identity as SubjectFilter).except = _spared;
          // The producer re-entering ITSELF (Reassembling Skeleton, Drownyard Temple) is a real
          // entry for anything watching creatures, but it is never the CONSUMER entering, which is
          // the only event a self trigger watches.
          if (identity.self === true) continue;
          // WHAT A PRODUCER PUT ONTO THE BATTLEFIELD WAS NOT CAST (#1513). Its own removal of that permanent ("Exile it at the beginning of the next end step", Dawn of the Dead; "Sacrifice that creature", Footsteps of the Goryo) is
          // never the leave of a card that exists, or has this trigger, only if it was cast: a put Primeval Spawn is exiled instead of entering, a put Thief of Existence was never granted its trigger. Removal of a creature already on
          // the battlefield (Murder, a flicker) is not marked and can be a cast one.
          if (a.castOnly === true && e.ofPut === true) continue;
          // A CARD AN OPPONENT OWNS IS NEVER A CARD OF THIS DECK (#1502, owner ruling #729): Gruesome Encore's put from "an opponent's graveyard" (CR 400.3: the card is its owner's) emits `owner: opp`, and a
          // deck-mate's own "when this creature enters" is never fired by it. The class triggers ("a creature you control enters") still hear it.
          if (identity.owner === "opp") continue;
          // ...NOR IS A COPY OF ONE (#1594): "Copy that card. You may cast the copy" of a card from an opponent's graveyard or hand (Flawless Forgery, Reversal of Fortune) is a spell you own (CR 112.2) that
          // copies a card of theirs, `copyOf.owner: opp` on the cast emit. The copy's own "when you cast this spell" fires; a deck-mate's never does. The class triggers still hear the cast.
          if (identity.copyOf?.owner === "opp") continue;
          // A CARD RETURNED FROM A GRAVEYARD IS A CARD, AND ITS FRONT FACE (#1497). A token that left the battlefield
          // ceases to exist (CR 111.7), so it is never in a graveyard to be returned (Outlaws' Merriment's Human Rogue); and
          // a card in a graveyard has only its front face's characteristics (CR 712.8a; a daybound card is the exception, 702.145b), so a back face's own "when this
          // enters" / enter-as-a-copy (Lazotep Convert) is never what a return fires. Only a self ENTRY: a self trigger of
          // another verb is no return.
          // CEILING: only a return from a GRAVEYARD; a token exiled and "returned" (a flicker) is the exile channel's own question.
          if (t.verb === "enters" && e.subject.fromZone === "graveyard"
            && (c.isToken === true || c.tags.characteristics.token === true
              // ...except a DAYBOUND card: at night it enters transformed (CR 702.145b), so a return CAN put its back face onto the battlefield.
              || ((c.face ?? 0) !== 0 && !c.tags.characteristics.keywords.includes("daybound")))) continue;
          // An UNTYPED producer subject is left alone deliberately, and it is the residual this gate
          // cannot close. Refusing it looks right -- "something entered" is not evidence that THIS
          // card entered -- but the suite already holds the counterexample: Bolas's Citadel's
          // authored cast emit names nothing and genuinely does cast Nulldrifter off the top. The
          // same argument holds for enters. An untyped emit is a DERIVATION gap to fix upstream
          // (see the pronoun antecedent in tagger's derive.ts), not something to paper over here.
          // `counter` is dropped for the same reason `zone` is dropped in the self-recursion gate
          // below: this compares against a card's PRINTED characteristics, and a counter is a board
          // state no type line carries. Keeping it made The Great Henge unable to put a +1/+1
          // counter on Dusk Legion Duelist, whose trigger watches exactly that.
          // ARRIVAL STATE IS NOT A PRINTED CHARACTERISTIC, and this gate compares against a type
          // line. `entersTapped` rides on an emit as SUPPLY ("put it onto the battlefield tapped"),
          // but here the emit is the FILTER, so keeping it demanded that the consumer card BE
          // tapped — which no card is — and silently deleted 29 real self-ETB claims the moment the
          // field existed: Eldrazi Confluence blinking Solemn Simulacrum, Fungal Fortitude returning
          // Gray Merchant of Asphodel. The fourth time this exact shape has bitten (`zone`,
          // `counter`, `commander`): **a field that describes the EVENT must be stripped wherever an
          // emit is used to identify a CARD.**
          const { counter: _stateOnly, entersTapped: _arrival, ...printedMatchable } = identity;
          // ...except the direct route to an Aura's own trigger (#1575): `eventReachesAura` has already judged whose permanent a target or mass removal can take (a target is aimed at whatever control it is stored with), so the
          // stored control is not held against the Aura.
          if (!subjectMatches(characteristicsSubject(c.tags, c.card.name), viaAura ? { ...printedMatchable, control: "any" } : printedMatchable, h)) continue;
        }
        // AN INTERVENING IF ABOUT THE DYING THING'S COUNTERS IS A REFUSAL, NOT AN EDGE (AL4).
        //
        // The owner's 2026-08-20 ruling that an intervening if forms NO edge is untouched: nothing
        // here forms one. This removes one, and only in the case the condition can actually be read
        // against a printed type line -- the producer IS the object the condition is about, and that
        // object is not the kind of thing a counter lives on. Same predicate as the sentence's own
        // `subjectNoun` FOR A LONE-TYPE EMIT, so a row that reads "When Misty Rainforest dies" is exactly a row this can
        // refuse, and a row that reads "thanks to" is exactly one it leaves alone: the engine cannot
        // know what the sacrificed creature had on it, and guessing either way is the second rules
        // engine the 2026-08-15 refusal already declined to build.
        //
        // WHOSE COUNTERS, AND THE FIRST CUT OF THIS GOT IT WRONG ON THREE CARDS OUT OF FOUR.
        // `conditionCares` records the DEMAND and not the noun it attaches to, so the condition is
        // provably about the producer in exactly one shape: the trigger watches something LEAVE THE
        // BATTLEFIELD and that something is not the consumer itself. Everywhere else "it" is the
        // card's own counters -- Runaway Steam-Kin's "if this has fewer than three counters on it"
        // on a CAST trigger, Nine-Lives Familiar's "when THIS creature dies", The Ozolith's
        // begin-combat check -- and gating on the condition alone took 26, 2 and 1 rows off them
        // respectively, measured on the 71 decks.
        // CEILING: `conditionCares` is a TAG and not the condition's text, and `intervening-if.ts`
        // sets `counter-added:any` off a bare /counters?/ match anywhere in the condition -- so a
        // card worded "whenever a permanent you control dies, if you control a permanent with a
        // counter on it" would trip this guard about the WRONG permanent. Censused before shipping:
        // 24 corpus cards pair a dies trigger with a counter condition and ALL 24 are the "if it had
        // counters on IT" shape, so the misread has no witness today. The upgrade path is a
        // derive-side field naming which noun the condition is about, not a wider guess here.
        // CEILING: for a LIST emit this asks `producerCanBeSubject` of the whole union, while the
        // sentence's `subjectNoun` asks `producerCanBeHeard` (the members the trigger heard, #1224), so
        // the two can now disagree. No corpus witness: of 113 counter-added `conditionCares` only
        // Ochre Jelly's is on a dies trigger, and that one is `self`, which this guard excludes.
        const objectLeftTheBattlefield = (t.verb === "dies" || t.verb === "leaves")
          && (t.subject.zone ?? "battlefield") === "battlefield" && t.subject.self !== true;
        if (objectLeftTheBattlefield && (a.conditionCares ?? []).some((tag) => tag.startsWith("counter-added:"))
          && fillNoun(e) === undefined && producerCanBeSubject(p, e.subject, h)
          && p.tags && !canCarryCounters(p.tags)) continue;
        // Keyed on the type the producer's event HAS (issue #507): "an instant or sorcery spell" cast
        // as Mizzix's Mastery is `cast:sorcery`, not the first of the list.
        const anyOfSeen = (t.subject.anyOf?.length ?? 0) > 1;
        const firstKey = eventTagKey({ ...t, subject: keyedOn(t.subject, e.subject) }, c.tags?.characteristics?.types);
        const key = eventTagKey({ ...t, subject: keyedOnBranch(keyedOn(t.subject, e.subject), e.subject, p, h) }, c.tags?.characteristics?.types);
        // A PROLIFERATE DEMAND NEEDS ITS OWN PROSE. The generic grammar below would render this as
        // "When <producer> gets a counter, <consumer> triggers" — the producer does not get the
        // counter, it MAKES one, and a sorcery that proliferates never triggers. See
        // `proliferateSentence`.
        const proliferateDemand = a.effect.kind === "proliferate" && t.verb === "counter-added";
        // A CLONE DOES NOT TRIGGER ON ENTERING, IT REPLACES ITS OWN ENTRY (CR 614.1c). The generic
        // self grammar would say "it triggers", which is the wrong mechanism for the one thing this
        // demand exists to state. See `enterAsCopySentence`.
        const clonesOnEntry = a.effect.kind === "clone" && t.verb === "enters" && t.subject.self === true;
        const origin = origins.get(JSON.stringify(e0));
        // A GRANT TO THE TRIGGERING OBJECT GIVES THE PRODUCER NOTHING IT ALREADY HAS (owner
        // 2026-10-02, the static rule in `staticEdges`): Stonehoof Chieftain's "it gains trample" on a
        // trampler's own attack. Only when the object IS the producer -- its own event, implied or
        // self-marked; a token it makes is its own node.
        const toProducer = a.effect.kind === "keyword-grant" && a.effect.subject?.ref === "trigger"
          && (origin === undefined || e.subject.self === true);
        const has = p.tags?.characteristics.keywords ?? [];
        const keywords = toProducer ? withoutNoopFlash(a.grants, p.tags)?.filter((k) => !(REDUNDANT_KEYWORDS.has(k) && has.includes(k))) : a.grants;
        if (a.grants?.length && !keywords?.length) continue;
        const branchRekey = reasons.length;
        reasons.push({
          tag: eventReasonTag(key, t.verb, a),
          ...conditionalMark(e0),
          ...(origin !== undefined ? { producerAbility: origin } : {}),
          ...(ai < realAbilities ? { consumerAbility: ai } : {}),
          text: viaHost ? auraHostSentence(p.card.name, c.card.name, (emitSubjectNoun(c.tags.characteristics.enchants) ?? "a permanent").replace(/^an? /, ""))
            : proliferateDemand ? proliferateSentence(p.card.name, c.card.name)
            : clonesOnEntry ? enterAsCopySentence(p.card.name, c.card.name)
            : reasonSentence({
            producer: enteringFaceName(p, e0) ?? p.card.name, consumer: c.card.name, eventKey: key,
            effectKind: phraseKindOf(a.effect, a.change), amount: a.amount, self: t.subject.self === true, keywords,
            ...(t.subject.self !== true && sacrificedTo(p, origin, e0) ? { sacrificedTo: sacrificedTo(p, origin, e0) } : {}),
            // THE PRODUCER IS THE THING SACRIFICED (#729 f): Treasure's "Sacrifice this artifact", an
            // evoke creature. The player sacrifices it; the card does not sacrifice anything. A card
            // sacrificing ITSELF is sacrificed by its controller, so `any` (Canoptek Wraith's "sacrifice
            // it") is you too; only an opponent-controlled self is not.
            ...(t.subject.self !== true && e0.verb === "sacrifice" && e0.subject.self === true && e0.subject.control !== "opp"
              ? { sacrificedSelf: p.tags?.characteristics.token === true
                ? `${/^[aeiou]/i.test(p.card.name) ? "an" : "a"} ${p.card.name}` : p.card.name } : {}),
            // A BLANK EFFECT IS READ OFF ITS EMITS (#647 item 5), its clause siblings' too: Displacer
            // Kitten's return is its own ability, and without it the flicker read as an exile.
            ...(a.effect.kind ? {} : { emits: [a, ...c.tags.abilities.filter((x) => x !== a && a.clause !== undefined && x.clause === a.clause && x.face === a.face)].flatMap((x) => x.emits ?? []) }),
            // WHERE THE COUNTERS GO. "puts counters on it" had two live antecedents in every row --
            // the entering creature the sentence opens with, and the enchantment the counters
            // actually land on. The consumer's own effect subject knows which.
            // A multiplier with no effect subject of its own puts its counters where the event put
            // them: "it", not "something" (issue #503, The Earth Crystal).
            // COUNTERS ON ITS OWN SOURCE SAY SO (issue #560): Simic Ascendancy puts "that many growth
            // counters on this enchantment", and its emit knows it -- the effect subject did not, so the
            // page read "puts that many counters on a permanent". The kind is the emit's, not the
            // trigger's: the +1/+1 counters it heard are not the growth counters it adds.
            effectTarget: ownCounters(a) ? "itself"
              : a.effect.subject === undefined && t.verb === "counter-added" ? "it" : effectTargetNoun(a.effect.subject),
            effectRecipient: a.effect.subject?.control,
            counterKind: ownCounters(a)?.subject.counter
              ?? (a.effect.subject === undefined && t.verb === "counter-added" ? t.subject.counter : undefined),
            // CAN THE PRODUCER BE THE THING THIS HAPPENS TO? That is the whole question, and
            // naming the class unconditionally was the wrong answer to it.
            //
            // "When Austere Command dies" is a sentence about a `{4}{W}{W}` SORCERY, printed on the
            // deck's four highest-rated rows and flagged independently by three personas on
            // 2026-08-27. Austere Command emits four `dies` events whose subjects are classes it
            // DESTROYS; it is not, and can never be, the thing that dies.
            //
            // BUT NAMING THE CLASS EVERY TIME BREAKS A DELIBERATE INVARIANT. `sentence.ts` drops the
            // subject on purpose so Scrap Trawler's `dies:creature` and `dies:artifact` rows read as
            // one line, and so a producer satisfying one trigger by BOTH its baseline and an
            // authored emit collapses to a single claim — `claimCount` keys on (tag, text), so prose
            // that varies by type silently double-counts and inflates the score. Both are covered by
            // tests, and both failed the first cut of this fix.
            //
            // So the noun appears only when the producer's own printed characteristics CANNOT
            // satisfy its own emit. A Reanimator creature whose emit is `{type: creature}` really
            // might be the creature entering, and keeps the old wording; a Sorcery whose emit is
            // `{type: creature}` cannot, and gets the class named instead. Same predicate the
            // self-trigger gate above uses, so the two cannot disagree about what a card can be.
            //
            // A GRAVEYARD FILL IS NEVER THE PRODUCER ITSELF unless the emit says `self`. "Each
            // player mills a card" (Syr Konrad) is an UNTYPED fill, so `producerCanBeSubject` was
            // satisfied by anything and the drawer read "When Syr Konrad, the Grim hits the
            // graveyard" -- a sentence about the wrong card, seen live on Bloodchief Ascension's
            // whole producer list (owner, 2026-09-05). The producer is the SOURCE of a fill; the
            // thing filled is a card of the emitted type, or just "a card" when the type is unknown.
            //
            // A COUNTER THE PRODUCER PUTS IS ON ITSELF ONLY WHEN THE EMIT SAYS SO (issue #503): "When
            // Sphere Grid gets a counter" -- Sphere Grid puts a +1/+1 counter on the creature that
            // connected. An untyped counter emit names what gets it, or "a permanent". A LIST names the
            // member the trigger watches: Yuna's Decision puts "a creature card and/or a land card"
            // onto the battlefield, and a landfall trigger heard "When a creature enters".
            subjectNoun: fillNoun(e)
              // A SACRIFICE THE PRODUCER CAUSES IS THE EVENT OF THE THING SACRIFICED (#729 f): Gaius van
              // Baelsar makes each player sacrifice, and "When Gaius sacrifices something" had the card
              // doing it. The sentence names the thing, in the passive; its own sacrifice (`self`) is
              // `sacrificedSelf` above.
              ?? (e0.verb === "sacrifice" && e.subject.self !== true ? emitSubjectNoun(nounSubject(e.subject, t.subject)) ?? "a permanent"
              : undefined)
              ?? (t.verb === "counter-added" && e.subject.self !== true ? emitSubjectNoun(e.subject) ?? "a permanent"
              // A COMMANDER IS NEVER WHAT A `notCommander` TRIGGER HEARD (#559): Nalia is a Rogue, but
              // the Rogue Folk Hero's commander ability draws for is one Nalia lets you cast.
              //
              // ASKED OF THE MEMBERS THE TRIGGER HEARD, NOT THE WHOLE LIST (#1224): Displacer Kitten
              // flickers "a nonland permanent", a creature among five types, so the union always
              // "could be" the Kitten and a Constellation payoff read "When Displacer Kitten enters"
              // for an ENCHANTMENT entering. See `producerCanBeHeard`.
              : producerCanBeHeard(p, nounSide(e, t.verb), t.subject, h) && nounSide(e, t.verb).player !== true && !(t.subject.notCommander === true && p.tags?.characteristics.commander === true)
                ? undefined
                // THE TAG CLAIMS THE HEARD TYPE (#1235): when the producer could not be it, the noun is that type, not the emit's wider class
                // ("a permanent" for Mole Module's put, where the tag is enters:creature).
                : refusedKeyNoun(p, nounSide(e, t.verb), t.subject, h) ?? emitSubjectNoun(nounSubject(nounSide(e, t.verb), t.subject))),
          }),
          effectKind: a.effect.kind,
          repeatability: a.delayedBy === "chapter" || a.delayedBy === "spell" ? "oneshot"
            : a.delayedBy !== undefined || a.kind === "activated" ? (a.repeats === "once" ? "oneshot" : "activated")
            // A CARD'S OWN ENTRY HAPPENS ONCE, like its own cast (issue #560): "When Simic Ascendancy
            // enters, Setessan Champion puts a counter" read EVERY TIME. What re-supplies the entry
            // -- a flicker, a reanimation -- is its own producer with its own link, and stays repeatable.
            // NOT A TOKEN NODE'S: a maker re-supplies its tokens (Krenko, Bitterblossom), so the token
            // "entering" is every time the maker makes one.
            : oneShotProducer(p, origin) || (e.implied === true && !recastsItself(p)
              && (t.verb === "cast" || (t.verb === "enters" && p.tags?.characteristics.token !== true && !bouncesItselfOnEntry(p))))
              || sacrificesItself(c, a) ? "oneshot"
            : triggerRepeatability(t.subject),
          scaling: a.effect.scaling,
          // "Do this only once each turn" (Terrasymbiosis; issue #518). A display mark read only on a
          // repeating link; the repeatability, and so the score, is unchanged.
          perTurn: a.repeats === "per-turn" || undefined,
          hasStatPredicate: (t.subject.stats?.length ?? 0) > 0 || undefined,
          consumer: c.card.name,
          producer: p.card.name,
          impliedProducer: e.implied || undefined,
        });
        if (key !== firstKey || anyOfSeen) rekeyed.push({ at: branchRekey, was: eventReasonTag(firstKey, t.verb, a) });
      }
    }
  }
  // ONE CLAIM STAYS ONE ROW (#1764): two emits meeting DIFFERENT branches of one anyOf trigger (Mizzix's Mastery's sorcery and its instant-or-sorcery cast) used to share the first branch's tag and
  // merge in `dedupeReasons`. Rows that differ only by the branch-derived tag take the first such row's tag, so they merge as before. A row that differs in anything else stays.
  const firstOf = new Map<string, string>();
  for (const { at, was } of rekeyed) {
    const claim = JSON.stringify({ ...reasons[at]!, tag: was, repeatability: undefined, impliedProducer: undefined, producerAbility: undefined, consumerAbility: undefined, magnitude: undefined, millScope: undefined, millOptional: undefined });
    const keep = firstOf.get(claim);
    if (keep === undefined) firstOf.set(claim, reasons[at]!.tag);
    else reasons[at] = { ...reasons[at]!, tag: keep };
  }
}

/** The producer's own graveyard fills before its fills of other cards (#558), order otherwise kept. */
const selfFillsFirst = (events: GameEvent[]): GameEvent[] =>
  [...events.filter((e) => e.subject.self === true), ...events.filter((e) => e.subject.self !== true)];

/** A recursion subject whose card TYPE is named and is neither a creature nor a land ("target
 *  artifact card"). A subtype alone (Elemental) or "permanent"/"card" is not one. */
function namesNoncreatureClass(s: SubjectFilter): boolean {
  const types = Array.isArray(s.type) ? s.type : s.type ? [s.type] : [];
  return types.length > 0 && !types.some((t) => t === "creature" || t === "land" || t === "permanent" || t === "card");
}
// Reanimator-consumer edge: a producer graveyard fill enables C's graveyard-recursion effect.
function reanimatorEdges({ p, c, h, opts, pEvents, reasons }: PairScope): void {
  const co = coTypesFor(opts, p, c);
  // ONE REASON PER TAG, as before #558: the sentence used to be the same whichever fill enabled the
  // recursion, so a producer that fills with ITSELF and with other cards (Summon: Anima) collapsed to
  // one reason downstream. Now the two read differently; the card's OWN fill speaks for the pair when
  // it has one -- sorted first, because `producerEvents` lists authored emits before the implied
  // self deaths -- and the count does not move.
  const said = new Set<string>();
  for (const raw of selfFillsFirst(pEvents)) {
    if (!(raw.verb === "enters" && raw.subject.zone === "graveyard")) continue;
    const e = graveyardIdentity(p, raw);
    for (const a of c.tags.abilities) {
      if (a.effect.kind !== "graveyard-recursion" || a.effect.subject?.zone !== "graveyard") continue;
      // A DEATH YOU INFLICT ON THE OTHER SIDE FILLS THEIR GRAVEYARD, NOT YOURS. Liliana's Triumph
      // (each opponent sacrifices) "enabled" Death Tyrant returning ITSELF from YOUR graveyard
      // (owner-judged FALSE 2026-08-07). The recursion's own subject says which graveyard it reads:
      // `you` is yours and an opponent-controlled fill never reaches it; `any` is any graveyard, and
      // Feed the Swarm -> Animate Dead / Reanimate and Withering Torment -> Necromancy are three
      // owner-judged REAL claims of exactly that shape (kill theirs, take it), which a blanket skip
      // deleted on the first measurement. Noxious Gearhulk -> Junji (any graveyard, judged FALSE) is
      // the one verdict this rule keeps claiming against; it is flagged for re-judging, not encoded.
      if (e.subject.control === "opp" && a.effect.subject.control === "you") continue;
      // A RECURSION OVER AN OPPONENT'S GRAVEYARD ONLY (#729, owner ruling 2026-10-09): a card that
      // takes a card from THEIR graveyard and uses it (Espers to Magicite, Gruesome Encore) joins
      // only cards that explicitly MILL opponents. Not "dies", discard or removal: every deck kills
      // creatures and the edge would be noise. `any` and `you` are untouched, and so is an
      // INTERCEPTED one (Dauthi Voidwalker, Valgavoth), which takes whatever would reach their yard.
      // CEILING: a mill that is not the opponent's (`you`) never fills their graveyard. A TYPED
      // NONCREATURE opponent recursion (Flawless Forgery, Saruman of Many Colors, Spelltwine's opponent
      // half: instant/sorcery cards) therefore joins NOTHING: this gate needs a mill and the #716 rule
      // below says an untyped mill does not promise a noncreature class. The two rulings meet here, and
      // they are joinable in tags only. An owner call could open them to opponent mills.
      if (a.effect.subject.control === "opp" && a.effect.intercepted !== true
        && !(e.milled === true && e.subject.control !== "you")) continue;
      // Skip if the event-edge loop already credited this fill via a graveyard-entry trigger on the same ability.
      // (The RAW fill, as the event channel below reads it: it does not retype, see the CEILING there.)
      if (a.trigger && a.trigger.verbs.some((v) => {
        const t = normalizeZoneEvent({ verb: v, subject: a.trigger!.subject });
        return t.verb === "enters" && t.subject.zone === "graveyard" && graveyardFillMatches(raw.subject, t.subject, h, co);
      })) continue;
      // THE SET IS DEFINED BY THE CONSUMER'S OWN EARLIER ACTION, so no other card's fill can put
      // anything in it. Three printed templates, each measured over the whole corpus:
      // "from among those" (Ripples of Undeath mills three and returns one OF THOSE; Nashi the
      // same), "put into a graveyard this way" (Necromantic Selection destroys all creatures and
      // returns one IT killed — 24 corpus cards) and "put there this turn" (Gerrard's Hourglass
      // Pendant returns what hit your graveyard FROM THE BATTLEFIELD this turn — 49 corpus cards).
      // Card-scoped printed cue, the same shape and ceiling as `reducesItself`.
      if (recursionIsSelfSupplied(c.card.oracleText)) continue;
      // AN UNTYPED RECURSION ON AN ABILITY WITH ITS OWN GRAVEYARD-ENTRY TRIGGER RETURNS WHAT THAT
      // TRIGGER SAW — "whenever a creature you control with a +1/+1 counter on it dies, return THAT
      // CARD" — so a fill that does NOT satisfy the trigger enables nothing. **21 derived cards share
      // the shape**: Marchesa, Kaya's Ghostform, Feign Death, Luminous Broodmoth, Optimus Prime,
      // Shirei. The skip above already drops the fills that DO satisfy the trigger, because the
      // event-edge loop states them; this drops the rest, which is the wildcard an untyped recursion
      // subject would otherwise wave through — Kefka milling a creature for Marchesa, whose trigger
      // needs a +1/+1 counter.
      //
      // A BLANKET VERSION OF THIS WAS BUILT FIRST AND WAS WRONG, and the correction is worth keeping:
      // it also refused fills that DO satisfy the trigger, costing 3 REAL claims on Meathook Massacre
      // II, whose trigger is UNRESTRICTED ("whenever a creature you control dies, return that card")
      // so a sacrifice outlet really does enable it. The first diagnosis of that cost — "a gap in the
      // `dies` channel" — was ALSO wrong: it compared pairs against decks that do not contain the
      // producer at all. `smooth-criminal` is the only deck holding those three pairs and the
      // `dies:creature` edge carries every one of them. **Check that a deck contains both cards
      // before reading a missing claim as a missing channel.**
      if (returnsWhatItsOwnTriggerSaw(a)) continue;
      // A MILL IS RANDOM, A DISCARD IS CHOSEN (#716). Owner verdicts: an untyped discard enabling an
      // instant or artifact recursion is REAL every time (Frantic Search -> Torrential Gearhulk,
      // Geier Reach -> Trading Post: you pick what you discard); Takenuma's "mill three" enabling
      // Emry's artifact recursion is FALSE. So an untyped MILL no longer promises a card of a class
      // other than CREATURE or LAND -- the compass holds Ark of Hunger's mill feeding Life from the
      // Loam as real, and self-mill into reanimation is unruled.
      // CEILING: this is class DENSITY dressed as a type list -- lands and creatures fill most of a
      // Commander deck, so a random card is often one. An owner ruling on density would replace it.
      if (e.milled === true && namesNoncreatureClass(a.effect.subject)) continue;
      // A FILL THE SAME ABILITY EXILES AT ONCE leaves no card to return (Sword of the Ages' "exile ... those creature cards", #1523 part 2); its death still feeds the death triggers.
      if (e.exiledAtOnce === true) continue;
      if (!graveyardFillMatches(e.subject, a.effect.subject, h, co)) continue;
      // A SELF-scoped recursion returns the card ITSELF ("return this card from your graveyard"), so
      // a fill enables it only if that fill could contain THAT card. Reassembling Skeleton is a real
      // payoff for a sacrifice outlet that can eat it; Metalwork Colossus is not a payoff for Buried
      // Ruin sacrificing itself, because a land in the graveyard is not the Colossus.
      //
      // Without this, every one of the 160 graveyard-recursion effects in the corpus was enabled by
      // every graveyard fill in the deck: the recursion subject of a self-recursion names no type,
      // and `graveyardFillMatches` wildcards an untyped subject on purpose.
      //
      // `zone` is dropped from the fill before the test: a card's printed characteristics sit in no
      // zone, so keeping it would fail every card and silently delete the whole family.
      // A RECURSION OF A CARD PUT INTO THE GRAVEYARD FROM THE BATTLEFIELD (Sacred Ground, #1253) is not
      // enabled by a random mill or a discard, which take the card from the library or the hand, nor by a tutor put (#1726: Entomb, Buried Alive -> Yomiji, "put into a graveyard from the battlefield"), whose authored fill says `fromZone: library`.
      if (a.effect.subject.fromZone === "battlefield" && (e.origin !== undefined || e.subject.fromZone === "hand" || e.subject.fromZone === "library")) continue;
      if (a.effect.subject.self === true) {
        // ONLY A DEATH FROM THE BATTLEFIELD ENABLES IT (owner-judged FALSE 2026-10-16: Tomb Fortress,
        // Tablet of Discovery, The Warring Triad -> a mill; Prismari Command -> a discard). A mill is
        // random out of the library and a discard is the hand's: that the card COULD be among them is
        // not a way to put it in the graveyard on purpose. Every REAL self-recursion verdict (Ayara ->
        // Death Tyrant, Cultist of the Absolute -> Bloodsoaked Champion) is a sacrifice or a death.
        // OWNER RULING 2026-10-16 (#1250): CHOSEN fills still enable it -- a tutor that puts a card into
        // the graveyard (Entomb, Buried Alive, Unmarked Grave) and a surveil. Only the random MILL and
        // the DISCARD are refused; both are marked `origin` by `impliedGraveyardEvents`, a surveil is not,
        // and a tutor's authored fill carries `fromZone: "library"` without it.
        // CEILING: an authored put "from your hand" is refused as a discard; a fill with no stated
        // origin is taken as a battlefield death.
        if (e.origin !== undefined || e.subject.fromZone === "hand") continue;
        // A fill that is ITSELF self-scoped puts the PRODUCER into the graveyard, and the producer is
        // never the consumer in a pair. `self` rode along in fillIdentity below, where subjectMatches
        // does not read it, so the fill looked untyped and wildcarded through the very check that
        // exists to demand proof: Necromancy sacrificing itself "enabled" Eye of Nidhogg returning
        // itself.
        if (e.subject.self === true) continue;
        // ...and a sweep's relation to the board ("the same name as another permanent": Eye of Singularity) is no printed characteristic of the card either (#1586; the self-trigger gate strips it too).
        const { zone: _fillZone, entersTapped: _fillArrival, shares: _fillShares, history: _fillHistory, nameRelation: _fillName, ...fillIdentity } = e.subject;
        if (!subjectMatches(characteristicsSubject(c.tags, c.card.name), fillIdentity, h)) continue;
      }
      const repeatability =
        a.kind === "static" ? "static" : a.kind === "activated" ? "activated" : a.kind === "on-cast" ? "oneshot" : "triggered";
      // AN INTERCEPTED FILL IS NOT REANIMATION (owner 2026-10-08, #1083: "Dauthi shouldn't count
      // toward reanimator"): the card is exiled on its way to a graveyard and played from exile, so
      // it is exile-processing by effect kind. Its TAG is its own family, `graveyard-intercept:`,
      // because `exile-processing:` runs the other way (producer exiles, consumer processes) and one
      // tag for both folded Nullifier -> Dauthi's two opposite reasons into a single row.
      const intercepted = a.effect.intercepted === true;
      const tag = tagKey(intercepted ? "graveyard-intercept" : "graveyard-recursion", themeSubjectKey(keyedOn(a.effect.subject, e.subject)));
      if (said.has(tag)) continue;
      said.add(tag);
      reasons.push({
        tag,
        ...conditionalMark(e),
        text: graveyardEnablesRecursion(graveyardFaceName(p, raw) ?? p.card.name, c.card.name, {
          producerItself: e.subject.self === true, returnsItself: a.effect.subject.self === true,
          intercepted,
        }),
        effectKind: intercepted ? "exile-processing" : a.effect.kind,
        repeatability,
        scaling: a.effect.scaling,
        consumer: c.card.name,
        producer: p.card.name,
      });
    }
  }
}

// A PROCESSOR EATS WHAT YOU EXILED OF THEIRS (AF7b, 2026-09-16; recall v5 #160 Oblivion Sower ->
// Ulamog's Nullifier). The same shape as the recursion pass one zone over: an `exiled` emit
// aimed at an opponent's cards -- a removal, their top cards, their graveyard -- is the supply,
// and `exile-processing` (a from-exile move whose object names an opponent as owner) is the
// demand. Your OWN exiles (an impulse draw, a self-exile cost, a flicker) feed nothing here:
// the processor wants a card an opponent owns. `any` is kept -- "exile target card from a
// graveyard" reaches theirs as readily as yours.
function exileProcessingEdges({ p, c, pEvents, reasons }: PairScope): void {
  for (const e of pEvents) {
    // `owner` first: a creature you put onto the battlefield from an opponent's graveyard is yours to control and theirs to own (#1502).
    if (e.verb !== "exiled" || (e.subject.owner ?? e.subject.control) === "you" || e.subject.self === true) continue;
    for (const a of c.tags.abilities) {
      if (a.effect.kind !== "exile-processing") continue;
      reasons.push({
        tag: `exile-processing:${themeSubjectKey(e.subject)}`,
        text: processorSentence(p.card.name, c.card.name),
        effectKind: a.effect.kind,
        repeatability: a.kind === "static" ? "static" : a.kind === "activated" ? "activated" : a.kind === "on-cast" ? "oneshot" : "triggered",
        consumer: c.card.name,
        producer: p.card.name,
      });
    }
  }
}

// Scaling edge: a producer graveyard fill makes C's per-graveyard payoff BIGGER. Not a trigger —
// nothing fires — which is why the channel had no edge despite `effect.scaling` being derived,
// copied onto every Reason and read by impact.ts, buckets.ts and wincon.ts. Bonehoard is a 0/0
// Germ until something dies.
//
// GATED ON WHAT IS COUNTED, never on the basis alone. `per-graveyard` covers Cavalier of Flame's
// LAND cards, Glamdring's instants and sorceries and Bonehoard's creatures alike, and the basis
// would claim all three are fed by milling anything — 676 candidate pairs across the 71 decks.
// `effect.scalingSubject` carries the counted type and whose graveyard, so the fill goes through
// `graveyardFillMatches` exactly as a reanimator demand does. A payoff whose count derived no
// subject forms nothing rather than everything.
function graveyardScalingEdges({ p, c, h, opts, pEvents, reasons }: PairScope): void {
  const co = coTypesFor(opts, p, c);
  // One reason per tag, as `reanimatorEdges` keeps (#558).
  const said = new Set<string>();
  for (const raw of selfFillsFirst(pEvents)) {
    if (!(raw.verb === "enters" && raw.subject.zone === "graveyard")) continue;
    const e = graveyardIdentity(p, raw);
    for (const a of c.tags.abilities) for (const [i, counted] of countedClassesOf(a.effect).entries()) {
      // The FIRST class is read under the basis, as before; a later class of a summed count (#811) is a graveyard count by its own zone, under whatever basis the first sets.
      if (i === 0 ? a.effect.scaling !== "per-graveyard" : counted.zone !== "graveyard") continue;
      // AN UNTYPED COUNT IS A WILDCARD, and `graveyardFillMatches` passes an untyped demand on
      // purpose, so this is where it has to be refused. Rite of Flame counts "cards NAMED Rite of
      // Flame in each graveyard" — a name, which no SubjectFilter can express — and it parsed to
      // nothing and claimed all 61 fills in its decks. Riverchurn Monument's "cards in their
      // graveyard" is honestly untyped and goes the same way: 49 claims the engine cannot justify.
      // A missing answer beats a wrong one, and the two are 110 of the 273 this loop first made.
      //
      // For RITE OF FLAME the refusal is the whole answer, not a stopgap: EDH is singleton, so a
      // card counting its own name finds at most one other copy, in an opponent's graveyard.
      // BUT THE `named` GAP ITSELF IS REAL HERE, and singleton is not the argument against it
      // (owner, 2026-08-15): **13 corpus cards say "a deck can have any number of cards named …"
      // and all 13 count their own name** — Dragon's Approach, Slime Against Humanity, Shadowborn
      // Apostle, Rat Colony, Hare Apparent, Persistent Petitioners. A Dragon's Approach deck runs 30
      // copies and the engine cannot see the archetype at all. 35 cards count a name anywhere, 19 of
      // them in a graveyard. That is a roadmap item, not a line of code here.
      // HISTORIC IS A NARROWING, and refusing it was the one wrong refusal here (roadmap C2b,
      // measured 2026-08-20). Artifact-legendary-or-Saga is a printed class, not a wildcard, so a
      // count restricted to it is not the Riverchurn shape. The population is EXACTLY THREE untyped
      // scaling subjects in the whole derived corpus: Riverchurn Monument (honestly untyped, still
      // refused), Rite of Flame (`named`, refused on purpose — the `named` gap is its own item) and
      // The Capitoline Triad, which is a calibration deck's own COMMANDER and could state nothing
      // about the graveyard its cost reduction reads.
      //
      // KEYED `scales:any`, deliberately. `themeSubjectKey` has no `historic` branch and adding one
      // would re-key two OTHER live subjects (Abstergo Entertainment, Samwise Gamgee), risking
      // frozen-panel debt for a cosmetic gain. The guard above is what refuses a wildcard; the key
      // is a grouping label and the reason text names both cards.
      if (list(counted.type).length === 0 && list(counted.subtype).length === 0 && counted.historic !== true) continue;
      // A deck ROLE is not a pairwise synergy. CORRECTED 2026-08-19: this comment used to say
      // "cost-reduction is the rule's own first member" and cite The Capitoline Triad — both parts
      // are now false. `cost-reduction` LEFT `ROLE_NOT_SYNERGY` on 2026-08-18 (the owner overturned
      // the 2026-08-06 ruling: "your cost reducing card is as good as many cards it can reduce"),
      // so this gate has not excluded it since, and a scaling cost reducer whose count names a type
      // DOES form edges today — Furygale Flocking earns 11 `scales:instant` reasons in
      // `izzet-big-mana`. The Capitoline Triad is refused by the untyped-count guard ABOVE, not by
      // this one: its `scalingSubject` is `{historic: true, zone: graveyard}` with no type or
      // subtype. The set is now {tax, win-game, extra-turn, extra-phase}.
      if (ROLE_NOT_SYNERGY.has(a.effect.kind)) continue;
      if (e.exiledAtOnce === true) continue; // exiled by the same ability: no card is left to count (#1523 part 2)
      if (!graveyardFillMatches(e.subject, counted, h, co)) continue;
      const tag = `scales:${themeSubjectKey(keyedOn(counted, e.subject))}`;
      if (said.has(tag)) continue;
      said.add(tag);
      reasons.push({
        tag,
        ...conditionalMark(e),
        text: graveyardFeedsScaling(graveyardFaceName(p, raw) ?? p.card.name, c.card.name, e.subject.self === true),
        effectKind: a.effect.kind,
        // AN ON-CAST COUNT HAPPENS ONCE (overview item 6c): this ternary had no `on-cast` branch, so
        // Thwart the Grave's cost reduction -- a sorcery's, applied as it is cast -- read `triggered`
        // ("every time"). The other repeatability sites already map it to `oneshot`.
        repeatability: a.kind === "static" ? "static" : a.kind === "activated" ? "activated" : a.kind === "on-cast" ? "oneshot" : "triggered",
        scaling: a.effect.scaling,
        consumer: c.card.name,
        producer: p.card.name,
      });
    }
  }
}

// LIFE-LOST EDGE (owner 2026-10-02: "paying life is actually synergistic with ... Rowan, which then
// makes things cheaper by how much you have lost during this turn"). A payoff whose amount grows with
// a player's life loss this turn (`per-life-lost`) is fed by every card that makes THAT player lose
// life: a life payment or a drain of you for Rowan, Scion of War and Greven; a drain of the opponents
// for Rakdos, Lord of Riots and Neheb. Same gate as the other scaling channels.
function lifeLostEdges({ p, c, pEvents, reasons }: PairScope): void {
  for (const a of c.tags.abilities) {
    if (a.effect.scaling !== "per-life-lost" || !a.effect.scalingSubject) continue;
    if (ROLE_NOT_SYNERGY.has(a.effect.kind)) continue;
    const whose = a.effect.scalingSubject.control === "you" ? "you" : "opp";
    const feeds = pEvents.some((e) => e.verb === "lose-life" && (whose === "you" ? e.subject.control === "you" : e.subject.control === "opp"));
    if (!feeds) continue;
    reasons.push({
      tag: `scales:life-lost`,
      text: lifeLostFeedsScaling(p.card.name, c.card.name, a.effect.kind, whose),
      effectKind: a.effect.kind,
      repeatability: a.kind === "on-cast" ? "oneshot" : a.kind === "static" ? "static" : a.kind === "activated" ? "activated" : "triggered",
      scaling: a.effect.scaling,
      consumer: c.card.name,
      producer: p.card.name,
    });
    return;
  }
}

// BOARD-COUNT EDGE: the producer IS one of the things the consumer counts. Krenko, Mob Boss makes
// a Goblin token per Goblin you control, so every other Goblin in the deck makes him bigger --
// and no event says so. Nothing fires, nothing enters, nothing dies; the relation is that the
// producer's PRINTED CHARACTERISTICS are inside the consumer's count. Owner-reported 2026-09-04
// as the fourth case a Krenko page should answer, after goblin-entering, token-entering and
// creature-entering, and the only one with no channel at all.
//
// THE SAME SHAPE AS THE GRAVEYARD SCALING EDGE ABOVE, one zone over: same `effect.scaling`, same
// `scalingSubject`, same `ROLE_NOT_SYNERGY` gate. What differs is what it compares the count
// against -- a fill there, a type line here.
function boardCountEdges({ p, c, h, pEvents, reasons }: PairScope): void {
  // AN EMBLEM IS NO PERMANENT AND HAS NO TYPES (CR 114.3, 114.5): its printed characteristics (the Ajani emblem's subtype) meet no board count. What it MAKES still does: an emblem that creates creature tokens feeds a creature-token count (#811 review).
  const emblem = p.tags?.characteristics.emblem === true;
  for (const a of c.tags.abilities) for (const [counted0, use] of [
    ...countedClassesOf(a.effect).map((k) => [k, a.effect.costOf === "spell" ? "spell-cost" : a.effect.costOf === "ability" ? "ability-cost" : a.effect.costOf === "waterbend" ? "waterbend" : undefined] as const),
    ...tapCostClassesOf(a, c.tags.abilities).map((k) => [k, "tap"] as const),
  ] as (readonly [SubjectFilter, CountUse | undefined])[]) {
    if (counted0.zone !== "battlefield") continue;
    if (ROLE_NOT_SYNERGY.has(a.effect.kind)) continue;
    // WATERBEND TAPS CREATURES TOO, AS A CREATURE OUTLET EATS THEM (#1815, owner ruling 2026-11-26): the creature half is fed by creature TOKENS and what makes them, never by every creature (a bare creature count is the go-wide board, #561, and would pair all of them).
    const counted = use === "waterbend" && counted0.token !== true && counted0.type === "creature" && counted0.subtype === undefined && conjunctionKey(counted0) === undefined ? { ...counted0, token: true } : counted0;
    if (!boardCountNarrows(counted)) continue;
    // `zone` IS DROPPED BEFORE THE COMPARISON and `control` IS KEPT, which is the opposite of what
    // the first cut did. A type line sits in no zone -- the fifth time this file records that
    // lesson -- but an ABSENT `control` on the consumer side is not a wildcard: `subjectMatches`
    // fails it against a producer that states one, so stripping it made every board count match
    // nothing at all and the channel silently produced zero edges.
    const { zone: _z, ...printed } = counted;
    // A TOKEN COUNT IS FED BY WHAT MAKES THE TOKENS (issue #502), not only by a token node's type
    // line: Inalla's copies are Scryfall's typeless "Copy" placeholder, so Redoubled Stormsinger's
    // "for each creature token you control" never heard of her. Her own create-token emit is typed.
    // Refused where the copy's types are rewritten (Espers to Magicite: "loses all other card types"),
    // the same cue `copySubject` refuses: the emit then names what was copied, not what was made.
    // A ROLE IS AN AURA, NOT A CREATURE (CR 303.7: "Some Aura enchantments also have the subtype Role."): its create-token emit names no type and its subtype is the Role's own name ("sorcerer", "hero": also creature types), so `subjectMatches` let it stand in for a creature token (Unassuming Sage, Cut In, Gylwain ... fed Magnus the Red's count). A typeless COPY (Loki, the Deceiver: a copy of a Villain) is still a creature token; only the Role subtype is refused.
    // CEILING: only the Role subtype is refused; another typeless emit whose subtype is a creature type would still pass.
    const creatureTokenCount = counted.token === true && (Array.isArray(counted.type) ? counted.type : counted.type ? [counted.type] : []).includes("creature");
    const makes = (counted.token === true || conjunctionKey(counted) !== undefined) && !COPY_REPLACES_TYPE_CUE.test(p.card.oracleText ?? "") && pEvents.some((e) => e.verb === "create-token" && e.subject.token === true
      && (conjunctionKey(counted) === undefined || makesConjunction(e.subject, counted))
      && !(creatureTokenCount && (Array.isArray(e.subject.subtype) ? e.subject.subtype : e.subject.subtype ? [e.subject.subtype] : []).includes("role"))
      && subjectMatches((({ zone: _ez, scope: _sc, ...s }) => s)(e.subject) as SubjectFilter, printed, h));
    const pPrinted = characteristicsSubject(p.tags, p.card.name);
    const printedMeets = !emblem && subjectMatches(pPrinted, printed, h);
    // WHAT P BECOMES (#1364 part 2): "for each Elemental you control" counts a land that P animates into an Elemental (Brave the Wilds, Omnath's count). A KINDRED count only (a bare type is the whole board),
    // of your own board, never a token count, and never a card counting itself.
    let animatedKind: string | undefined;
    if (!makes && !printedMeets) {
      if (emblem || counted.token === true || counted.control !== "you" || !namesKindred(printed) || p.card.name === c.card.name) continue;
      for (const k of animatedKindreds(p.tags, pPrinted)) animatedKind ??= kindredReaching(k, printed, (shape, want) => subjectMatches(shape, want, h));
      if (animatedKind === undefined) continue;
    }
    // A SPELL COUNTS AS IT IS CAST (issue #506): an on-cast count, or any count on an instant or a
    // sorcery, happens once -- Thwart the Grave's "costs {1} less for each creature in your party".
    const cTypes = c.tags.characteristics.types ?? [];
    const whenCast = a.kind === "on-cast" || (cTypes.length > 0 && cTypes.every((t) => t === "instant" || t === "sorcery"));
    reasons.push({
      tag: `scales:${conjunctionKey(counted) ?? themeSubjectKey(counted)}`,
      text: animatedKind !== undefined
        ? animatedCountSentence(p.card.name, c.card.name, animatedKind, a.effect.kind, whenCast)
        : boardCountFeedsScaling(p.card.name, c.card.name, a.effect.kind, makes && !printedMeets, whenCast, use),
      // A waterbend count names no growth and is no cost reducer of other spells (#1815): the reason carries no kind, so the Ramp Payoff archetype does not take it.
      effectKind: a.effect.costOf === "waterbend" ? undefined : a.effect.kind,
      // An on-cast count happens once (overview item 6c, see the sibling above).
      repeatability: whenCast ? "oneshot" : a.kind === "static" ? "static" : a.kind === "activated" ? "activated" : "triggered",
      scaling: a.effect.scaling,
      consumer: c.card.name,
      producer: p.card.name,
    });
  }
}

// A DONATION FEEDS A COUNT OF WHAT YOU GAVE AWAY (#681). Zedruu the Greathearted counts "permanents
// you own that your opponents control" (`scalingSubject.owner`), and `boardCountNarrows` rightly
// refuses every count of an opponent's board -- so this is the one opponent-board count that IS the
// deck's theme, and it is fed not by a type line but by the act of handing a permanent over: a
// `gains-control` emit whose GAINER is an opponent (derive reads "target opponent gains control of",
// Donate, Harmless Offering, Goblin Cadets). A steal (Threaten: you gain it) grows nothing he counts.
// AN EXCHANGE OF CONTROL gives one of yours away too (Vedalken Plotter, 32 corpus cards); derive
// types only the permanent you RECEIVE, so the printed "exchange control" is what says it.
// CEILING: the exchange test reads the whole card's text, so a card with an "exchange control"
// ability AND an unrelated exchange (life totals) would credit both; none in the corpus 2026-09-28.
const EXCHANGES_CONTROL = /\bexchange control\b/i;
// A LOAN IS NOT A DONATION (#1395): "you and target opponent each gain control of all creatures the other controls UNTIL END OF TURN" (Twist Allegiance), Assault Suit, Tahngarth: the permanent comes
// back, so Zedruu's "permanents you own that your opponents control" does not grow. "For as long as ..." (Infernal Denizen) is not excluded.
// CEILING: read off the card's text (the emit carries no duration), so a card that both loans and donates reads as a loan.
const LENDS_TEMPORARILY = /\bgains? control of\b[^.]*\buntil (?:(?:the )?end of (?:turn|combat)|your next turn)\b/i;
/** Does this card hand one of your permanents to an opponent? Shared with the card page's supply
 *  keys (`supplyKeysOf`), so the deck edge and the page ask the same question. */
export const givesAPermanentAway = (events: readonly GameEvent[], oracleText: string | undefined): boolean =>
  events.some((e) => (e.verb === "gains-control" && e.subject.control === "opp" && !LENDS_TEMPORARILY.test(oracleText ?? ""))
    || (e.verb === "exchange" && EXCHANGES_CONTROL.test(oracleText ?? "")));
function donatedCountEdges({ p, c, pEvents, reasons }: PairScope): void {
  if (!givesAPermanentAway(pEvents, p.card.oracleText)) return;
  for (const a of c.tags.abilities) {
    const counted = a.effect.scalingSubject;
    if (!counted || counted.owner !== "you" || counted.control !== "opp") continue;
    reasons.push({
      tag: "scales:donated",
      text: `${p.card.name} gives an opponent a permanent you own, and ${c.card.name} counts it`,
      effectKind: a.effect.kind,
      repeatability: a.kind === "static" ? "static" : a.kind === "activated" ? "activated" : a.kind === "on-cast" ? "oneshot" : "triggered",
      scaling: a.effect.scaling,
      consumer: c.card.name,
      producer: p.card.name,
    });
    return; // ONE COUNT PER CARD, however many abilities state it (see `countGateEdges`).
  }
}

// A COUNT THE ABILITY IS GATED ON IS THE SAME RELATION, one step before scaling: the producer is
// one of the things the consumer counts, and below the count the consumer does nothing at all.
// Started as the win-condition pass -- `win-game` sits in ROLE_NOT_SYNERGY because "this card
// wins the game" says the identical thing next to every card, true of Laboratory Maniac and false
// of Revel in Riches, which wins on ten TREASURES and is therefore a claim about Treasure
// producers -- and the same argument holds for every kind (2026-09-16, recall v6 #77 Gadrak, v7
// #79 Urza's Workshop): Gadrak "can't attack unless you control four or more artifacts" is a
// claim about artifacts, whatever `cant` maps to, so `ROLE_NOT_SYNERGY` is deliberately NOT
// consulted here. The board-count gate is: a whole-deck type, a basic land type or an opponent's
// board forms nothing, as above. An untyped count stays a role, exactly as before.
//
// ONE COUNT PER CARD, HOWEVER MANY ABILITIES STATE IT. Inventors' Fair prints "three or more
// artifacts" on its upkeep trigger AND on its activated ability, and the activation derives two
// abilities -- so every artifact in its deck earned the same sentence three times (195 rows for
// 65 artifacts in the-capitoline-triad, measured 2026-09-16). The relation is between two cards,
// not between a card and each of the other's abilities.
function countGateEdges({ p, c, h, opts, pEvents, reasons }: PairScope): void {
  const co = coTypesFor(opts, p, c);
  const countsSeen = new Set<string>();
  // A GRAVEYARD COUNT IS A FILL DEMAND (AF7c, 2026-09-16; recall v5 #154 In Garruk's Wake -> See
  // Double): "seven or more cards in your graveyard" is fed by what puts YOUR cards there, "an
  // opponent has eight or more cards in their graveyard" by what puts THEIRS there -- the delve
  // shape with a number, judged by `graveyardFillMatches` like every other graveyard demand. An
  // untyped count is fed by any fill of that graveyard, which is the truth of "cards"; a typed one
  // ("instant and/or sorcery cards") by fills that promise the class. Implied fills (a spell's own
  // resolution into the graveyard) are left out as the delve pass leaves them out: every instant
  // in the deck would otherwise feed Cabal Ritual, and a token never fills a graveyard.
  for (const a of c.tags.abilities) {
    const counted = a.thresholdSubject;
    if (!counted || !a.threshold || counted.zone !== "graveyard") continue;
    const tag = `threshold:${themeSubjectKey(counted)}`;
    if (countsSeen.has(`${tag}|${a.threshold.atLeast}|gy`)) continue;
    // WHOSE GRAVEYARD, read as the delve pass reads it: `any` on a fill is YOURS unless the printed
    // text names only opponents (Mind Funeral fills theirs, not Cabal Ritual's) -- and it is THEIRS
    // only when the text names another player ("each player discards", "target player mills") or
    // the fill is a typed death, which is a wrath or an edict killing theirs too (Toxic Deluge).
    // Measured on the first derive-151 dump: Looter il-Kor's "draw a card, then discard a card"
    // (`any`, and yours) fed Merfolk Windrobber's opponent count, as did Ledger Shredder's connive.
    const reaches = (e: GameEvent): boolean => {
      const ctl = e.subject.control;
      if (counted.control === "you") return ctl !== "opp" && !(ctl === "any" && fillsOnlyOpponents(p.card.oracleText));
      // A SELF fill is the producer's own card into YOUR graveyard (a cycling, a channel, a connive's
      // discard stamped with its printed types by `selfFillTypes`), never a death of theirs.
      if (counted.control === "opp") return ctl === "opp" || (ctl === "any" && e.subject.self !== true
        && (list(e.subject.type).length > 0 || (e.subject.anyOf ?? []).some((b) => b.type !== undefined || b.subtype !== undefined) || namesAnotherPlayer(p.card.oracleText)));
      return true;
    };
    // THE PRODUCER'S OWN CARD IN THE GRAVEYARD IS ITS FRONT FACE (`graveyardIdentity`, #1505).
    const seen = pEvents.map((raw) => ({ raw, e: graveyardIdentity(p, raw) }));
    const fill = seen.find(({ e }) => e.verb === "enters" && e.subject.zone === "graveyard" && !e.implied
      && e.subject.token !== true && e.exiledAtOnce !== true && reaches(e) && graveyardFillMatches(e.subject, counted, h, co));
    if (!fill) continue;
    countsSeen.add(`${tag}|${a.threshold.atLeast}|gy`);
    reasons.push({
      tag,
      ...conditionalMark(fill.raw),
      text: graveyardThresholdSentence(graveyardFaceName(p, fill.raw) ?? p.card.name, c.card.name, a.threshold.atLeast, counted),
      effectKind: a.effect.kind,
      repeatability: a.kind === "static" ? "static" : a.kind === "activated" ? "activated" : a.kind === "on-cast" ? "oneshot" : "triggered",
      consumer: c.card.name,
      producer: p.card.name,
    });
  }
  for (const a of c.tags.abilities) {
    const counted = a.thresholdSubject;
    if (!counted || !a.threshold || counted.zone === "graveyard" || !boardCountNarrows(counted)) continue;
    const win = a.effect.kind === "win-game";
    const tag = tagKey(win ? "wincon" : "threshold", themeSubjectKey(counted));
    if (countsSeen.has(`${tag}|${a.threshold.atLeast}`)) continue;
    const { zone: _z, ...printed } = counted;
    if (!subjectMatches(characteristicsSubject(p.tags, p.card.name), printed, h)) continue;
    countsSeen.add(`${tag}|${a.threshold.atLeast}`);
    reasons.push({
      tag,
      text: win ? winconSentence(p.card.name, c.card.name)
        : thresholdSentence(p.card.name, c.card.name, a.threshold.atLeast, countedNounPlural(counted)),
      effectKind: a.effect.kind,
      repeatability: a.kind === "static" ? "static" : a.kind === "activated" ? "activated" : "triggered",
      consumer: c.card.name,
      producer: p.card.name,
    });
  }
}

// Static edges: P is a lord whose effect subject C's characteristics satisfy. (UNCHANGED)
//
// Plus one non-static kind. A `clone` states WHICH permanent becomes the copy — "target
// Shapeshifter becomes a copy of target creature" — and derive keeps that subject only when it
// names a SUBTYPE, so the shape is typal by construction and cannot mesh the way an untyped lord
// does. Shapesharer is an ACTIVATED ability, so this pass never saw it and Universal Automaton, a
// Shapeshifter in the same deck, got no edge. Nothing else is widened: `token-generation` and the
// other 500-odd non-static subjects with a subtype name what the card MAKES, not what it applies
// to, and they are already carried by their emit.
//
// The subtype test lives HERE and not only in derive because both tag sources reach this pass:
// measured, admitting every clone subject added 7,622 derived edges, a `clone:any` mesh 99 cards
// wide on Mizzix's Mastery and Lithoform Engine. "Copy target instant" names no permanent it
// applies to, and an untyped subject matches the whole deck.
// ONE CLAIM PER PHYSICAL CARD, AND THE FIRST FACE THAT SATISFIES KEEPS IT. A permanent shows one
// face at a time (CR 712.8d-f), so a card-wide static relates to it ONCE -- but faces-as-nodes
// (2026-08-27) pairs the producer with each printed face separately, and `stampSides` rewrites
// both rows back to the same physical name. Measured on the 71 decks: 217 duplicate rows
// (cost-reduction 154, pump 60, type-grant 3), and MESHED 287 -> 332 sat ENTIRELY inside five
// (deck, producer, tag) groups whose FAN-OUT never moved -- the extra rows were one claim said
// twice, not a wider claim.
//
// NEITHER ROW IS FALSE, which is why this is a collapse and not a refusal: each is true of the
// face it names. What is wrong is counting them as two claims about one card.
//
// KEPT ON THE FIRST SATISFYING FACE, never on face 0 unconditionally -- a modal DFC with a
// Sorcery front and a Creature back is reached only by its back face, and anchoring on the front
// would DELETE that claim rather than collapse it.
//
// THE CONSUMER SIDE ONLY. Two producer faces printing their own statics are two distinct printed
// abilities, and collapsing those would be an under-claim of a different kind. Measured after this
// fix, that residue is 75 rows, ALL `static:cost-reduction` and ALL one card (Serah Farron //
// Crystallized Serah, which prints a reducer on each face) -- and cost-reduction is exempt from
// the mesh census, so it moves no gate. Left alone deliberately.
//
// CEILING: re-splits the parent per claim rather than caching the faces. Only runs for a
// multi-face consumer past face 0 that already formed a claim, which is 217 rows in 45,246.
// The parameter SHADOWS the pair's own `c` on purpose: every guard below must judge the FACE it
// is asked about, and a body that reached past it to the pair's consumer would answer the
// sibling-face question with the original face's answer.
const SPELL_CLASS: ReadonlySet<string> = new Set(["spell", "instant", "sorcery"]);
function grantsToSpellsYouCast(s: SubjectFilter | undefined): boolean {
  const types = Array.isArray(s?.type) ? s.type : s?.type ? [s.type] : [];
  // A GRANT TO ONE TARGET IS NOT A CLASS (review): Recoup's "target sorcery card in your graveyard
  // gains flashback" is one card, and admitting it linked Recoup to every sorcery in the deck.
  return s?.control === "you" && s.scope !== "target" && types.length > 0 && types.every((t) => SPELL_CLASS.has(t));
}
/** The static kinds that reach a PERMANENT as a lord does, and so reach a card that animates into the lord's kindred (#1364 part 2). Not `cost-reduction` (it reduces SPELLS cast: a land animated into an
 *  Elemental is no Elemental spell), `type-grant`, `damage-multiplier` or any other. */
const ANIMATED_LORD_KINDS: ReadonlySet<string> = new Set(["pump", "keyword-grant"]);
/** Keywords a card has only as a SPELL or in another zone, never as a permanent on the battlefield: a grant of one reaches no animated permanent (Solemn Doomguide's unearth, Ashling's evoke). */
const OFF_BATTLEFIELD_GRANTS: ReadonlySet<string> = new Set([
  "evoke", "unearth", "flashback", "escape", "embalm", "eternalize", "disturb", "jump-start", "retrace", "madness", "miracle", "foretell", "plot", "dash", "cascade", "storm", "convoke", "delve", "improvise",
  "emerge", "replicate", "rebound", "casualty", "cleave", "overload", "bestow", "prowl", "spectacle", "suspend", "surge", "kicker", "multikicker", "entwine", "buyback", "splice", "flash", "aftermath",
]);

/** A TYPE-GRANT OVER A WHOLE NON-CREATURE CLASS (owner ruling 2026-11-08, #1568): "artifacts you control are Foods / Clues / Equipment in addition to their other types" (Gourmand's Talent, Ragost, Senator Peacock, Dan Lewis).
 *  The recipient is a class of artifacts, lands or enchantments with no subtype and no single host. */
function wholeNonCreatureClass(s: SubjectFilter): boolean {
  const types = Array.isArray(s.type) ? s.type : s.type ? [s.type] : [];
  // "All permanents" / "nonland permanents you control" is the whole board, not a creature class: a creature in a permanent umbrella's expansion does not make it one.
  const umbrella = types.includes("permanent") || (types.includes("creature") && types.length >= 4);
  return (s.scope === "all" || s.scope === "each") && s.subtype === undefined && types.length > 0 && (umbrella || !types.includes("creature")) && s.self !== true;
}
/** A TYPE-GRANT OVER THE WHOLE CREATURE CLASS (owner ruling 2026-11-08, extending the class ruling to creatures): "creatures you control are Slivers / every creature type / the chosen type / artifacts in addition to their other types"
 *  (Hivestone, Roshan, Laughing Jasper Flint, March of the World Ooze, Graaz, Ashaya, The Flesh Is Weak, Maskwood Nexus, Arcane Adaptation, Leyline of Transformation, Xenograft). The recipient is every creature of a side, with no
 *  subtype and no single host; a state narrowing (a +1/+1 counter) leaves it a class.
 *  CEILING: a user derive stores no subject for is not read, so it loses the pair (Bladeback Sliver's hellbent Sliver grant, At Knifepoint's and Hellspur Posse Boss's "outlaws", which are Assassins and Mercenaries by CR 700.12, Quick Sliver's
 *  Sliver spells); recall is read from derived data, as for the non-creature classes.
 *  The BASE POWER AND TOUGHNESS a class grant sets in the same sentence (Graaz's 5/3, March of the World Ooze's 6/6, Kudo's 2/2, Raised by Giants' 10/10) is its own `base-pt-set` ability (#1572, `baseSetReason`). */
function wholeCreatureClass(s: SubjectFilter): boolean {
  const types = Array.isArray(s.type) ? s.type : s.type ? [s.type] : [];
  // ...of the BATTLEFIELD: a grant to the cards of a graveyard or hand (Ashes of the Fallen) is no creature on the board and claims no pair (#1570).
  return (s.scope === "all" || s.scope === "each") && s.subtype === undefined && types.length === 1 && types[0] === "creature" && s.self !== true && (s.zone === undefined || s.zone === "battlefield");
}
const CREATURE_SUBTYPE_LOWER: ReadonlySet<string> = new Set(CREATURE_SUBTYPES.map((x) => x.toLowerCase()));
const CARD_TYPES: ReadonlySet<string> = new Set(["artifact", "enchantment", "land", "planeswalker", "battle"]);
const BASIC_LAND_TYPES: readonly string[] = ["plains", "island", "swamp", "mountain", "forest"];
/** Effects that are not a BATTLEFIELD reader of the type: a grant of "artifacts you control are Foods" reaches permanents, which have a controller (CR 108.4), so a library search (Stoneforge Mystic), a graveyard return (Auriok Survivors),
 *  a play-from-top (Galea) and a spell cost reducer (Danitha) read the type where the grant does not reach. A token maker is read through its trigger and cost, never through the token it creates. `type-grant` and `animate` are another granter. */
const NOT_A_BATTLEFIELD_READER: ReadonlySet<string> = new Set(["search", "graveyard-recursion", "play-from-top", "cost-reduction", "type-grant", "animate", "token-generation", "create-token", "token-doubling"]);
/** Trigger events about a card in a HAND, LIBRARY or GRAVEYARD, which a type granted to permanents does not reach (#1570 review: Realmwright x Mary Read and Anne Bonny's "whenever you discard an Island"). */
const OFF_BATTLEFIELD_EVENTS: ReadonlySet<string> = new Set(["discard", "draw", "mill", "search", "reveal", "enters-graveyard", "leaves-graveyard"]);
/** THE CLASS A COUNT READS FOR A TYPE GRANT: a count that grows with its class (`scalingSubject`), or the class a colour / name / card-type count ranges over (`Effect.distinctCount`, #1680), which no `scales` edge reads.
 *  A granted CARD TYPE adds a type to a card-type count only when the class lacks it, and the granter is a member of the class (Loot counts "other nonland permanents you control": Enchanted Evening, an Enchantment, adds no type to its own count),
 *  so a card-type count is not fed by a granter that already is the type. */
const countedClassOf = (a: Ability, granted: string, granter?: CardTags): SubjectFilter[] => {
  // EVERY CLASS OF A SUMMED COUNT (#811): Dauntless Dourbark's Treefolk and War Report's artifacts are counted too.
  if (a.effect.scalingSubject) return countedClassesOf(a.effect);
  const d = a.effect.distinctCount;
  if (d === undefined) return [];
  if (d.counts === "type" && granter !== undefined && (granter.characteristics.types ?? []).includes(granted)) return [];
  return [d.class];
};

/** Does the card USE the type `granted` ON THE BATTLEFIELD (derived data only; owner ruling 2026-11-08, #1568 review 2): a trigger on it ("Whenever you sacrifice a Clue", "Whenever an Equipment enters"), a cost or an effect that sacrifices
 *  or attaches it ("Sacrifice a Food", "attach target Equipment"), forage, a count of it, or a lord over it ("Foods you control have ...").
 *  Not a card that only MAKES the type, merely is one, grants the same type, or reads it in the library, a graveyard, on the stack or in a spell's cost.
 *  CEILING: an attach that derive stores as no emit (an Equipment attacher read from a keyword-grant, a reconfigure) is not read; recall is measured per type in the #1568 review. A subtype that comes from the card's own name (`named`: Food Fight) is skipped.
 *  CEILING: Bludgeon Brawl ("Each noncreature, non-Equipment artifact is an Equipment with equip {X}") derives as `animate`, not a type-grant, so it is no class grant. */
export function usesGrantedType(tags: CardTags, granted: string, granter?: CardTags): boolean {
  // A CARD TYPE GRANTED (Enchanted Evening's enchantments, Toph's lands) is used by what counts, triggers on, or sacrifices that type; "destroy target artifact" or an enchantress lord names it without using the grant.
  if (CARD_TYPES.has(granted)) {
    const typed = (s: Partial<SubjectFilter> | undefined): boolean => s !== undefined && s.self !== true && s.named === undefined && (s.zone === undefined || s.zone === "battlefield")
      && (Array.isArray(s.type) ? s.type : s.type ? [s.type] : []).includes(granted) && !(Array.isArray(s.type) ? s.type : [s.type]).includes("spell");
    return tags.abilities.some((a) => (a.trigger !== undefined && !a.trigger.verbs.includes("create-token") && !a.trigger.verbs.includes("cast") && typed(a.trigger.subject))
      || countedClassOf(a, granted, granter).some(typed) || typed(a.thresholdSubject) || a.payment?.sacrifice?.some((x) => typed(x.subject)) === true);
  }
  const names = (s: Partial<SubjectFilter> | undefined): boolean => s !== undefined && s.self !== true && s.named === undefined
    && !(Array.isArray(s.type) ? s.type : [s.type]).includes("spell") && (s.zone === undefined || s.zone === "battlefield") && (s.fromZone === undefined || s.fromZone === "battlefield") && (Array.isArray(s.subtype) ? s.subtype : s.subtype ? [s.subtype] : []).includes(granted);
  // The clauses that hand the same type out: a sibling keyword-grant on that sentence is the granter again, not a user.
  const granting = new Set(tags.abilities.filter((a) => a.effect.kind === "type-grant" && a.grantsType === granted).map((a) => a.clause));
  // A card that IS the type (an Equipment's own "attach it to target creature", "this Equipment gains ...") reads itself, which derive does not always mark `self`.
  // A CREATURE type is the exception: a Sliver lord is a Sliver and still a lord (Muscle Sliver "All Sliver creatures get +1/+1" is a Hivestone user).
  const isGranted = tags.characteristics.subtypes?.includes(granted) === true && !CREATURE_SUBTYPE_LOWER.has(granted);
  return tags.abilities.some((a) => {
    const maker = NOT_A_BATTLEFIELD_READER.has(a.effect.kind) || a.emits?.some((e) => e.verb === "create-token") === true;
    const events = a.trigger !== undefined && !a.trigger.verbs.includes("create-token") && !a.trigger.verbs.includes("cast") && !a.trigger.verbs.some((v) => OFF_BATTLEFIELD_EVENTS.has(v)) && names(a.trigger.subject);
    const lord = !maker && !granting.has(a.clause) && !isGranted && names(a.effect.subject);
    const emitted = !granting.has(a.clause) && !isGranted && a.effect.kind !== "search" && a.effect.kind !== "graveyard-recursion" && a.effect.kind !== "play-from-top" && a.emits?.some((e) => (e.verb === "sacrifice" || e.verb === "attached") && names(e.subject)) === true;
    return events || lord || emitted || countedClassOf(a, granted, granter).some(names) || names(a.thresholdSubject)
      || a.payment?.sacrifice?.some((x) => names(x.subject)) === true
      // Forage (exile three cards from your graveyard or sacrifice a Food) is read from its derived verb, in a trigger ("Whenever you forage") or an effect ("you may forage").
      || (granted === "food" && (a.trigger?.verbs.includes("forage") === true || a.emits?.some((e) => e.verb === "forage") === true || /\bforage\b/i.test(a.cost ?? "")));
  });
}

/** Does the card USE A CREATURE TYPE, so that a grant of "every creature type" or "the chosen type" to creatures (Maskwood Nexus, Arcane Adaptation, Leyline of Transformation, Xenograft, Omo) gives it something (#1568 final review)?
 *  `caresAboutCreatureType` is the chosen-type DEMAND test and is wider: a changeling "cares" because it is in whatever type is chosen, but a grant gives a changeling nothing, so it does not count here; nor does a type that is only EXCLUDED ("non-Spirit": Rend Flesh),
 *  an enemy (Scorch the Fields' damage to each Human), the type of a token or a body the card makes or becomes (Rusted Relic's Golem), or a card name quoted in the text (Garth One-Eye's Shivan Dragon).
 *  `offBattlefield` is whether the GRANT reaches more than creatures on the battlefield. Maskwood Nexus, Arcane Adaptation and Leyline say "the same is true for creature spells you control and creature cards you own that aren't on the battlefield", so a Goblin
 *  tutor, a Goblin cost reducer or a Goblin cast trigger reads it; Xenograft and Omo reach only the battlefield, where those do not (Taigam's Dragon spells), as `usesGrantedType` has it.
 *  Derived data decides WHICH ability reads a type (a trigger on it, a lord over it, a sacrifice or tap of it, a count of it, a doubled class, a chosen creature type); the printed words decide whether the type it names survives the clause rules of
 *  `printedCreatureTypes` (negation, enemies, tokens, names, becomes).
 *  CEILING: a payoff derive stores no type subject for (Akki Ronin's "a Samurai or Warrior attacks alone", Academy Journeymage's "if you control a Wizard") is not read, and a type that also appears in an excluded clause of the same card (a lord that is also "protection from Elves") is kept.
 *  CEILING: whether the grant reaches off the battlefield is read off the producer's printed words ("creature cards you own that aren't on the battlefield"), not from derive. */
export function usesCreatureType(tags: CardTags, card: { name: string; oracleText?: string }, offBattlefield: boolean): boolean {
  const cache = usesCreatureTypeCache.get(tags) ?? [undefined, undefined];
  const cached = cache[offBattlefield ? 1 : 0];
  if (cached !== undefined) return cached;
  let printed: Set<string> | undefined;
  const isType = (sub: string): boolean => CREATURE_SUBTYPE_LOWER.has(sub.toLowerCase());
  const names = (s: Partial<SubjectFilter> | undefined): boolean => {
    if (s === undefined || s.self === true || s.named !== undefined || s.control === "opp") return false;
    if (!offBattlefield) {
      if ((Array.isArray(s.type) ? s.type : [s.type]).includes("spell")) return false;
      if ((s.zone !== undefined && s.zone !== "battlefield") || (s.fromZone !== undefined && s.fromZone !== "battlefield")) return false;
    }
    if (s.chosenType === true && s.chosenBy !== "opponent" && (s.chosenKind === undefined || s.chosenKind === "creature-type")) return true;
    const subs = [...(Array.isArray(s.subtype) ? s.subtype : s.subtype ? [s.subtype] : []), ...(s.anyOf ?? []).flatMap((b) => Array.isArray(b.subtype) ? b.subtype : b.subtype ? [b.subtype] : [])].filter(isType);
    if (subs.length === 0) return false;
    printed ??= printedCreatureTypes(card.name, card.oracleText, true);
    return subs.some((x) => printed!.has(x.toLowerCase()));
  };
  const out = tags.abilities.some((a) => {
    const maker = (offBattlefield ? OTHER_GRANTER_OR_MAKER : NOT_A_BATTLEFIELD_READER).has(a.effect.kind) || a.emits?.some((e) => e.verb === "create-token") === true;
    return (a.trigger !== undefined && !a.trigger.verbs.includes("create-token") && (offBattlefield || !a.trigger.verbs.includes("cast")) && names(a.trigger.subject))
      || names(a.doublesOf) || (a.effect.scalingSubject ? countedClassesOf(a.effect) : a.effect.distinctCount ? [a.effect.distinctCount.class] : []).some(names) || names(a.thresholdSubject)
      || (!maker && names(a.effect.subject))
      || (!maker && (a.emits ?? []).some((e) => e.verb !== "create-token" && e.subject.token !== true && names(e.subject)))
      || a.payment?.sacrifice?.some((x) => names(x.subject)) === true;
  });
  cache[offBattlefield ? 1 : 0] = out;
  usesCreatureTypeCache.set(tags, cache);
  return out;
}
const OTHER_GRANTER_OR_MAKER: ReadonlySet<string> = new Set(["type-grant", "animate", "token-generation", "create-token", "token-doubling"]);
const usesCreatureTypeCache = new WeakMap<CardTags, [boolean | undefined, boolean | undefined]>();
const GRANT_REACHES_OFF_BATTLEFIELD = /creature cards you own that aren't on the battlefield/i;

/** Can a creature of the set's class be one the reader looks at? The identity fields only (type, subtype, control, token), either way round: Raised by Giants' commander creature is among "creatures you control with power 4 or greater",
 *  and March's creatures include a "Zombie token you control", but a commander is no Zombie token (Dreadhorde Invasion). */
function classesOverlap(read: SubjectFilter, cls: SubjectFilter, h: Hierarchy): boolean {
  const ids = (x: SubjectFilter): SubjectFilter => ({ ...(x.type !== undefined ? { type: x.type } : {}), ...(x.subtype !== undefined ? { subtype: x.subtype } : {}), ...(x.control !== undefined ? { control: x.control } : {}), ...(x.token !== undefined ? { token: x.token } : {}) }) as SubjectFilter;
  // A commander is never a token (Raised by Giants' class): a reader of tokens only cannot be reading it.
  if (cls.commander === true) return read.token !== true;
  const r = ids(read), k = ids(cls);
  return subjectMatches(r, k, h) || subjectMatches(k, r, h);
}

/** A base-P/T set over a class (see base-pt-set.ts) claims C when it upgrades C (a maker of smaller tokens, a creature of smaller power) or when C reads power (`powerNeeds`). The class is the set's own subject. */
function baseSetReason(p: PairScope["p"], c: DeckCard, a: Ability, h: Hierarchy): Reason | undefined {
  const s = a.effect.subject;
  if (!c.tags || !p.tags || s === undefined || s.control === "opp" || (s.other === true && p.card.name === c.card.name)) return undefined;
  const v = pairsAsUpgrade(p.tags, a);
  if (v === undefined) return undefined;
  // CEILING: a set over a class that a board STATE narrows ("creatures you control with a +1/+1 counter": Sigarda's Summons; "enchanted by Auras you control": Archon of the Wild Rose) pairs with nothing: whether C is in the class is not printed on C,
  // and the owner's ruling pairs a set with what it upgrades, which a state we cannot read does not say.
  if (s.counter !== undefined || (s.status?.length ?? 0) > 0) return undefined;
  const { counter: _stateOnly, ...cls } = s;
  const reason = (why: string, strength?: number): Reason => ({
    tag: "static:base-pt-set",
    text: `${p.card.name} sets the base power and toughness of your creatures to ${v.power}/${v.toughness}, and ${why}`,
    effectKind: "base-pt-set",
    repeatability: "static",
    consumer: c.card.name,
    producer: p.card.name,
    // Owner ruling 2026-11-09: the pair of a creature or a token maker falls as its own power rises; a power reader stays at 1 (absent).
    ...(strength !== undefined ? { strength } : {}),
  });
  const power = nodePower(c);
  const token = raisedToken(c.tags, v, (shape) => subjectMatches(shape, cls, h));
  const reads = readsPower(powerNeeds(c.card, c.tags, (read) => classesOverlap(read, cls, h)), v.power);
  // A card that READS power stays at strength 1 whatever else it is (a 5/5 Molten Monstrosity); a creature that also makes smaller tokens takes the better of the two.
  if (power !== undefined && power < v.power && subjectMatches(characteristicsSubject(c.tags, c.card.name), cls, h)) return reason(`${c.card.name} is smaller than that`, reads ? undefined : Math.max(baseSetStrength(v.power, power), token?.strength ?? 0));
  if (token !== undefined) return reason(`${c.card.name} makes tokens smaller than that`, reads ? undefined : token.strength);
  if (reads) return reason(`${c.card.name} reads the power of your creatures`);
  return undefined;
}

function staticEdges({ p, c, h, reasons }: PairScope): void {
  const staticClaim = (c: DeckCard, a: CardTags["abilities"][number]): Reason | undefined => {
    if (!c.tags) return undefined;

    const appliesTo = a.kind === "static"
      || (a.effect.kind === "clone" && a.effect.subject?.subtype !== undefined)
      // A GRANT TO THE SPELLS YOU CAST, however it is switched on (owner ruling 2026-09-28, #681):
      // Yidris hands cascade to your spells from a combat-damage trigger, and the grant applies to
      // each spell exactly as Anhelo's static casualty does. Derive admits only a spell class you
      // cast (`spellsYouCast`), so this is never a whole-board anthem.
      || (a.effect.kind === "keyword-grant" && grantsToSpellsYouCast(a.effect.subject))
      // A PUMP OVER YOUR CREATURES EVERY COMBAT IS AN ANTHEM THAT BLINKS (owner ruling 2026-09-28,
      // #711): Unnatural Growth doubles each creature you control at the beginning of each combat,
      // and links to each of them as a static anthem would. Per-cycle or per-turn -- a one-shot Overrun is
      // not -- and over a class, never a target.
      || (a.kind === "triggered" && (a.repeats === "per-cycle" || a.repeats === "per-turn") && a.effect.kind === "pump"
        && a.effect.subject?.control === "you" && (a.effect.subject.scope === "each" || a.effect.subject.scope === "all"));
    if (!appliesTo || !a.effect.subject) return undefined;
    // A STATIC MILL (a replacement: "if an opponent would mill ... twice that many", #1663) keeps WHOSE mill it changes, a player and no class: it applies to no card of the deck.
    if (a.effect.kind === "mill") return undefined;
    // DECK ROLES ARE NOT PAIRWISE SYNERGIES (user rulings, 2026-08-06) — WITH `cost-reduction`
    // REMOVED FROM THAT SET BY THE OWNER, 2026-08-18: "your cost reducing card is as good as many
    // cards it can reduce."
    //
    // The 2026-08-06 argument was that a Medallion makes the identical claim in every deck, since
    // Sapphire Medallion in mono-red does nothing. The overturning argument is that it does nothing
    // there BECAUSE there is nothing to reduce, which a pairwise edge states correctly by forming
    // zero edges in that deck and forty in a mono-blue one. The colour and type restrictions are
    // already on the subject, so `subjectMatches` does that work for free.
    //
    // The measured cost is fan-out, and it is real: admitting this family takes edges 32,220 ->
    // 36,607, reasons 40,612 -> 46,219 and MESHED 288 -> 3,420, with Ugin, the Ineffable reaching
    // 74 cards in one deck. Fan-out is the POINT here (the count is the value), so `mesh.ts` exempts
    // this one tag from the mesh census rather than letting a deliberate width drown the instrument
    // that exists to catch accidental ones.
    //
    // `tax` is INTERACTION / PROTECTION. Propaganda and Ghostly Prison make opponents attack you
    // less. That is a role the deck plays against the table, not a relation to a card you chose to
    // run — Ghostly Prison protects you exactly as much whatever else is in the 99.
    //
    // Both still DERIVE: the kinds remain on the card and stay available as role signals for
    // `build.ts`. They simply stop claiming an edge.
    if (ROLE_NOT_SYNERGY.has(a.effect.kind)) return undefined;
    // A DEBUFF IS NOT AN ANTHEM, and this pass says "P's static applies to C" — a sentence that
    // claims C is IMPROVED. A negative modifier never improves the card it reaches, so relabelling
    // `pump` -> `debuff` at derive is only half the fix: measured, it left Curse of Death's Hold ->
    // Entity Tracker standing with a new tag and turned a judged FALSE into judging debt. The claim
    // has to go, not get renamed. What these cards really relate to is the OPPONENT'S board, which
    // is not in the deck and has no node.
    if (a.effect.kind === "debuff") return undefined;
    // AN ABILITY LOSS IS A SILENCE, NOT A CLAIM: "Dress Down's ability loss applies to Grim
    // Guardian" is the opposite of a synergy. `silencedBy` already emptied this pair.
    if (a.effect.kind === "ability-loss") return undefined;
    // A STATIC THAT DESCRIBES THE CARD ITSELF CLAIMS NO OTHER CARD. Planar Nexus prints "This land
    // is every nonbasic land type", derives `{type: land, scope: each, self: true}` -- the
    // self-reference recorded CORRECTLY -- and this pass rendered "Planar Nexus's type grant applies
    // to Swamp" 21 TIMES IN ONE DECK. Derive was innocent; `printedMatchable` strips `counter` and
    // `self` rides through into `subjectMatches`, WHICH DOES NOT READ `self` AT ALL (a fact this
    // repo first recorded on 2026-08-06, when a self-marked fill rode through the same way).
    //
    // FOUND BY THE SKEPTIC PERSONA FROM THE FAN-OUT ALONE, without reading the card: "the same claim
    // shape repeated on ~13 lands is the signature of a claim earned by being a land rather than by
    // anything about this deck." No gate in this repo could see it -- population, panel and mesh all
    // read normal.
    //
    // MEASURED AT ONE CARD: 1 of 172 derived statics carrying a subject has `self: true`. The gate
    // is worth one line and no more -- but it IS worth that line, because self-reference is the
    // largest defect family this engine has had (74% of all false edges at its peak) and the next
    // printed "this permanent is ..." walks straight into it.
    //
    // DO NOT TEACH `subjectMatches` ABOUT `self` INSTEAD. It is the identity predicate the
    // self-trigger gate depends on, and widening it there is exactly how the `entersTapped` strip
    // silently deleted 29 real claims.
    if (a.effect.subject.self === true) return undefined;
    // A TOKEN IS NO CARD AND NO SPELL (#1831, CR 111.6: a token isn't a card, so it is never cast): a static over the SPELLS or CARDS an opponent owns in exile (Draugr Necromancer's "cards in exile your opponents own with ice counters") applies to no token node, which is a permanent that ceases to exist in exile (CR 111.7, 704.5d).
    if (c.tags.characteristics.token === true && a.effect.subject.token !== true && [a.effect.subject.type].flat().some((t) => t === "spell" || t === "card")) return undefined;
    // A WHOLE-CLASS BASE POWER AND TOUGHNESS SET IS NOT AN ANTHEM (owner ruling 2026-11-08, #1572): it pairs with the token makers and small creatures it upgrades and with the power payoffs, below.
    if (a.effect.kind === "base-pt-set") return baseSetReason(p, c, a, h);
    // A TYPE HANDED TO A WHOLE NON-CREATURE CLASS PAIRS WITH THE CARDS THAT USE THAT TYPE, NOT WITH EVERY RECIPIENT (owner ruling 2026-11-08, #1568): Gourmand's Talent pairs with Food payoffs, not with Sol Ring.
    // A grant over the whole CREATURE class follows the same rule, below.
    // ...and so does the ability handed out in the same sentence ("... and have '{2}, {T}, Sacrifice this artifact: You gain 3 life'"), whose recipient is the same class.
    const wholeClass = (x: SubjectFilter): boolean => wholeNonCreatureClass(x) || wholeCreatureClass(x);
    const classGrant = wholeClass(a.effect.subject)
      ? (a.effect.kind === "type-grant" ? a : a.kind === "static" ? p.tags.abilities.find((x) => x.effect.kind === "type-grant" && x.clause === a.clause && x.effect.subject !== undefined && wholeClass(x.effect.subject)) : undefined)
      : undefined;
    // A grant over the whole CREATURE class (owner ruling 2026-11-08) pairs with the cards that use the granted type: a named creature subtype (Slivers, Oozes) is used by a battlefield demand that names it; a card type
    // (The Flesh Is Weak's artifacts) the same way; "every creature type" or "the chosen type" (no `grantsType`: Maskwood Nexus, Arcane Adaptation, Xenograft, Leyline) by a card that uses a creature type on the battlefield (`usesCreatureType`: not a changeling, a negation, an enemy or a token, and not a spell or a library read when the grant reaches the battlefield only).
    const creatureGrant = classGrant !== undefined && classGrant.effect.subject !== undefined && wholeCreatureClass(classGrant.effect.subject);
    if (classGrant !== undefined && creatureGrant && classGrant.grantsType === undefined) {
      if (!usesCreatureType(c.tags, c.card, GRANT_REACHES_OFF_BATTLEFIELD.test(p.card.oracleText ?? ""))) return undefined;
      return {
        tag: `static:${a.effect.kind}`,
        text: `${p.card.name} gives your creatures a creature type, and ${c.card.name} uses a creature type`,
        effectKind: a.effect.kind,
        repeatability: "static",
        consumer: c.card.name,
        producer: p.card.name,
      };
    }
    // A CHOSEN BASIC LAND TYPE handed to a whole land class (Realmwright, #1570) is used by a card that uses any basic land type on the battlefield (Cabal Coffers' Swamps, a Forest lord).
    // CEILING: with a deck the chosen land type could be narrowed to the deck's main land type, as a chosen creature type is; any of the five counts here.
    if (classGrant !== undefined && !creatureGrant && classGrant.grantsType === undefined && classGrant.grantsChosen === "land-type") {
      const consumerTags = c.tags;
      if (!BASIC_LAND_TYPES.some((t) => usesGrantedType(consumerTags, t))) return undefined;
      return {
        tag: `static:${a.effect.kind}`,
        text: `${p.card.name} gives your lands a basic land type, and ${c.card.name} uses a land type`,
        effectKind: a.effect.kind,
        repeatability: "static",
        consumer: c.card.name,
        producer: p.card.name,
      };
    }
    if (classGrant?.grantsType !== undefined) {
      if (!usesGrantedType(c.tags, classGrant.grantsType, p.tags)) return undefined;
      const gt = classGrant.grantsType;
      if (creatureGrant) {
        return {
          tag: `static:${a.effect.kind}`,
          text: `${p.card.name} makes your creatures ${gt[0]!.toUpperCase()}${gt.slice(1)}${CARD_TYPES.has(gt) ? "s" : ""}, and ${c.card.name} uses that type`,
          effectKind: a.effect.kind,
          repeatability: "static",
          consumer: c.card.name,
          producer: p.card.name,
        };
      }
      return {
        tag: `static:${a.effect.kind}`,
        text: `${p.card.name} makes your permanents ${gt === "equipment" ? "Equipment" : `${gt[0]!.toUpperCase()}${gt.slice(1)}s`}, and ${c.card.name} uses that type`,
        effectKind: a.effect.kind,
        repeatability: "static",
        consumer: c.card.name,
        producer: p.card.name,
      };
    }
    // A CHOSEN TYPE HANDED TO A BOUNDED CLASS claims no pair (#1570): Lifecraft Engine's Vehicles, Rukarumel's Slivers and nontoken creatures. What it gives them is only worth something to a card that uses the chosen type, and which type that is is the deck's, so the
    // pair is not "applies to every Vehicle" (the generic reading below).
    // CEILING: such a grant is not paired with the payoffs of the type it gives, as a whole-class grant is; the two cards (Lifecraft Engine, Rukarumel) read the lords and the pump of their other abilities only.
    if (a.effect.kind === "type-grant" && a.grantsChosen !== undefined) return undefined;
    // A counter-presence condition ("creatures you control WITH a +1/+1 counter") is a BOARD STATE,
    // not a printed characteristic, and this pass matches against the type line. Demanding it here
    // deletes the edge outright -- Sludge Monster's anthem stopped reaching anything. The dedicated
    // counter-presence pass below is what supplies that state.
    const { counter: _stateOnly, ...printedMatchable0 } = a.effect.subject;
    // A GRANT TO CARDS IN A GRAVEYARD OR HAND reaches the printed card of its class (see `isZonedCardGrant`), never a token.
    const zoneGrant = isZonedCardGrant(a);
    if (zoneGrant && c.isToken) return undefined;
    const { zone: _grantZone, ...unzoned } = printedMatchable0;
    const printedMatchable = zoneGrant ? unzoned : printedMatchable0;
    const printed = characteristicsSubject(c.tags, c.card.name);
    let animated: { kind: string; self: boolean } | undefined;
    if (!subjectMatches(printed, printedMatchable, h)) {
      // WHAT C BECOMES (#1364 part 2): a lord that names a kindred also reaches a permanent C animates into that kindred (Field Marshal's Soldiers pump Boros Keyrune's Soldier). Only an anthem / lord
      // of a PERMANENT (`pump`, `keyword-grant`) that C's printed shape does not already meet, named by a kindred and never by a bare type, and never a card with itself.
      if (a.kind !== "static" || !ANIMATED_LORD_KINDS.has(a.effect.kind) || !namesKindred(printedMatchable) || p.card.name === c.card.name) return undefined;
      // ...and only a lord whose stored subject can be trusted to be a class of PERMANENTS on the battlefield (Opus review): not a grant scoped to a zone (Ashling's "spells you cast from your hand"), not
      // one that works off the battlefield (unearth, evoke), not an attachment's host, not a threshold static (a self reading stored as a class), and not a granted ENTERS trigger.
      if (printedMatchable.fromZone !== undefined || a.effect.subject.zone !== undefined || a.host === true || a.threshold !== undefined) return undefined;
      if (a.grants?.some((k) => OFF_BATTLEFIELD_GRANTS.has(k))) return undefined;
      if (p.tags.abilities.some((x) => x.grantedBy !== undefined && x.grantedBy === a.clause && x.trigger?.verbs.includes("enters") === true)) return undefined;
      for (const k of animatedKindreds(c.tags, printed)) {
        const hit = kindredReaching(k, printedMatchable, (shape, want) => subjectMatches(shape, want, h));
        if (hit !== undefined) { animated = { kind: hit, self: k.self }; break; }
      }
      if (animated === undefined) return undefined;
    }
    // A KEYWORD THE CARD ALREADY PRINTS IS NOT GIVEN TO IT AGAIN when a second instance is redundant
    // (CR 702.9c and its siblings). Owner 2026-10-02: "flying flying gives you nothing additional,
    // but dethrone dethrone works". The claim keeps only the keywords that are new to the card, and
    // goes when none are -- Archetype of Imagination gives Serra Angel nothing.
    // `speed-increase` carries no `grants`: it is haste, or flash for a cast-as-flash static.
    // CEILING: read off the producer's text, so a card printing both reads as flash.
    const granted = a.grants ?? (a.effect.kind === "speed-increase"
      ? [/as though (?:it|they) had flash/i.test(p.card.oracleText ?? "") ? "flash" : "haste"] : undefined);
    const has = c.tags.characteristics.keywords;
    const grants = withoutNoopFlash(granted, c.tags)?.filter((k) => !(REDUNDANT_KEYWORDS.has(k) && has.includes(k)));
    if (granted?.length && !grants?.length) return undefined;
    if (a.effect.kind === "cost-reduction") {
      // A SELF REDUCTION'S SUBJECT IS WHAT MEASURES IT, NOT WHAT IT DISCOUNTS — see `reducesItself`.
      if (reducesItself(p.card.oracleText)) return undefined;
      // A LAND IS PLAYED, NOT CAST (CR 305.1). "Spells you cast cost {1} less" reaches no land, and
      // the type union keeps a modal DFC's castable face.
      if (isLandOnly(c.tags)) return undefined;
      // AND A TOKEN IS PUT ONTO THE BATTLEFIELD, NEVER CAST (CR 111.1) — the same rule as the land
      // one above, one object over. Found on the Jodah deck 2026-08-27: Serah Farron prints "the
      // first legendary creature SPELL you cast each turn costs {2} less", and the engine claimed it
      // discounted **Ravage**, a `Token Legendary Artifact Creature — Robot` that Soundwave creates.
      //
      // IT SURVIVES BECAUSE `hasGenericMana`'s LENIENT DEFAULT MEETS A CASE WHERE ABSENCE IS A FACT.
      // That guard answers `true` for a missing cost on purpose — "not recorded, refuse nothing",
      // which is right for a card whose cost the corpus failed to store. A token has no mana cost
      // because it is never cast, so the same silence means the opposite thing and the lenient
      // branch turns a missing answer into a wrong one. Gated HERE rather than in `hasGenericMana`,
      // which is also read by the ACTIVATED side, where a token's abilities really can be discounted.
      //
      // THE PAIR OFTEN SURVIVES, AND ONLY THIS REASON GOES. Serah Farron also prints "Legendary
      // creatures you control get +2/+2", and Ravage is one — so the edge keeps its `static:pump`
      // and loses only the claim that was false.
      if (c.isToken) return undefined;
      // "Spells your OPPONENTS cast cost less" is not a relation to a card you chose to run — it is
      // the tax family pointing the other way, and tax stays in ROLE_NOT_SYNERGY.
      if (a.effect.subject.control === "opp") return undefined;
      if (reducesAnAbility(p.card.oracleText)) {
        // AN ABILITY DISCOUNT IS ABOUT THE ABILITY'S COST AND NEVER THE CARD'S. The two are
        // different strings and reading the wrong one is wrong in BOTH directions: Thought Vessel
        // costs `{2}` and its only ability is `{T}: Add {C}`, so the card looks discountable and the
        // ability is not; Executioner's Capsule costs `{B}` and its ability costs `{1}{B}, {T},
        // Sacrifice this artifact`, so the card looks undiscountable and the ability is not.
        const costs = activationCosts(c.tags);
        // An ability discount needs an ability to discount — see `reducesAnAbility`.
        if (!costs.length) return undefined;
        // "Exhaust abilities" / "Equip abilities ...": only a card with that kind of ability (see `reducedAbilityKind`).
        const kind = reducedAbilityKind(p.card.oracleText);
        if (kind !== undefined && !hasAbilityKind(c.card, kind)) return undefined;
        // CR 118.7 ON THE ACTIVATED SIDE. Owner's ruling 2026-08-23, OVERTURNING a cached REAL:
        // "the consumer has activated abilities" is necessary and not sufficient. `{T}: Add {C}` has
        // no mana in its cost at all, so `{1} less to activate` removes nothing.
        if (!costs.some(hasGenericMana) && !reducesColouredMana(p.card.oracleText)) return undefined;
        // AND THE PRINTED FLOOR, which BOTH derived reducers carry: "can't reduce the mana in that
        // cost to less than one mana". An ability costing one mana cannot be reduced at all, so a
        // Signet (`{1}, {T}: Add …`) is not discounted however much generic it prints. Gated on the
        // producer's own cue, because a reducer WITHOUT a floor really would take that ability to
        // zero. Read as "some ability survives the floor", so Executioner's Capsule (`{1}{B}` = two
        // mana, reduced to one) keeps its claim and its owner-era verdict with it.
        if (reducesToAFloor(p.card.oracleText)
          && !costs.some((cost) => hasGenericMana(cost) && manaInCost(cost) >= 2)) return undefined;
      } else if (!hasGenericMana(c.card.manaCost)
        // A REDUCTION CANNOT TAKE GENERIC MANA BELOW ZERO (CR 118.7) — see `hasGenericMana`. Both
        // exemptions are checked because both are real: a coloured-pip reduction discounts a `{U}`
        // spell, and an ADDITIONAL COST adds to the total before reductions subtract from it.
        && !reducesColouredMana(p.card.oracleText)
        && !hasAdditionalCost(c.tags)) return undefined;
    }
    return {
      // A non-static ability keeps the `${kind}:${subject}` shape the graveyard-recursion and
      // counter-presence passes use; `static:` stays reserved for what cardThemeTags calls static.
      tag: a.kind === "static"
        ? `static:${a.effect.kind}`
        : tagKey(a.effect.kind, themeSubjectKey(a.effect.subject)),
      text: animated !== undefined
        ? animatedKindredSentence(p.card.name, c.card.name, animated.kind, animated.self, a.effect.kind, a.grants && grants)
        : a.effect.kind === "cost-reduction"
        ? costReductionSentence(p.card.name, c.card.name)
        : staticGrantSentence(p.card.name, c.card.name, a.effect.kind === "damage-multiplier" ? phraseKindOf(a.effect, a.change) : a.effect.kind,
          typeGrantNoun(a.effect.subject?.type, c.tags.characteristics.types), a.grants && grants),
      effectKind: a.effect.kind,
      repeatability:
        a.kind === "static" ? "static" : a.kind === "activated" ? "activated" : a.kind === "on-cast" ? "oneshot" : "triggered",
      scaling: a.effect.scaling,
      hasStatPredicate: (a.effect.subject?.stats?.length ?? 0) > 0 || undefined,
      consumer: c.card.name,
      producer: p.card.name,
    };
  };
  for (const a of p.tags.abilities) {
    const claim = staticClaim(c, a);
    if (!claim) continue;
    const earlier = c.face && c.parent ? faceDeckCards(c.parent).slice(0, c.face) : [];
    if (earlier.some((f) => staticClaim(f, a))) continue;
    reasons.push(claim);
  }
}

// TRIGGER-DOUBLING edges: P makes C's triggered ability fire twice. Panharmonicon + Solemn
// Simulacrum is the relation; Panharmonicon + a vanilla creature is not.
//
// THIS IS A TRIGGER-TO-TRIGGER PASS AND IT IS THE FIRST ONE. Every other pass here runs a
// producer's EVENT against a consumer's TRIGGER. A doubler emits no event -- it modifies an
// ability -- so the consumer side is matched on what it TRIGGERS ON, and nothing is synthesized on
// the producer side. (Fable's review, 2026-08-22, refuted the two obvious alternatives: applying
// the CR 614 precedent mechanically would synthesize `trigger: enters` and pair Panharmonicon with
// every artifact's and creature's IMPLIED ENTRY -- every vanilla body in the deck; and pairing with
// a TOKEN MAKER is a three-card claim, since tokens entering fire nothing unless some third card
// carries the ability, which is the shape B3 refused for the tax interaction.)
//
// `a.doubles` IS READ, NEVER `a.effect.subject` -- a subject stamped for this family would flow
// into the static applies-to pass above, which matches against TYPE LINES, and claim
// "Panharmonicon's static applies to Arcane Signet" about every vanilla artifact in the deck.
//
// A SELF TRIGGER COUNTS, and it is the headline case: Solemn Simulacrum's own ETB is exactly what
// Panharmonicon doubles. This pass therefore does NOT apply the self-reference gates the event
// passes need -- there is no class-vs-self ambiguity when the consumer's own printed trigger is
// the thing being doubled.
function triggerDoublingEdges({ p, c, h, reasons }: PairScope): void {
  for (const a of p.tags?.abilities ?? []) {
    if (a.effect?.kind !== "trigger-doubling") continue;
    // THE WHOSE AXIS (recall v5 #196, 2026-09-10): "a triggered ability of another Elemental you
    // control" doubles EVERY trigger of every Elemental, so the consumer is matched on what it IS
    // (its printed characteristics against the class) and on having any triggered ability of its
    // own, whatever the event, and whoever's object that trigger watches. The claim is
    // one per consumer. `doublesOf` is matched here and nowhere else, for the same reason
    // `a.doubles` is: a subject on `effect.subject` would reach the static applies-to pass.
    if (a.doublesOf && c.tags) {
      // A CHOSEN TYPE IS A DECK FACT. `resolveChosenTypes` rewrites it to the deck's top subtype
      // before this runs in the product; in pair isolation (the compass, the probe) it is still
      // `chosenType: true`, which `subjectMatches` does not read -- so Roaming Throne would have
      // doubled every creature with a trigger. Unresolved is a refusal, not a wildcard.
      if (a.doublesOf.chosenType === true || a.doublesOf.chosenColor === true) continue;
      const member = subjectMatches(characteristicsSubject(c.tags, c.card.name), a.doublesOf, h);
      // Any trigger of the member counts, whoever's object it watches -- the same reading as below.
      const hasTrigger = c.tags.abilities.some((ca) => (ca.trigger?.verbs.length ?? 0) > 0 && ca.replacementResult !== true);
      if (member && hasTrigger) {
        reasons.push({
          tag: `doubles:${themeSubjectKey(a.doublesOf)}`,
          text: doublesClassSentence(p.card.name, c.card.name),
          effectKind: "trigger-doubling",
          repeatability: "static",
          consumer: c.card.name,
          producer: p.card.name,
        });
      }
      continue;
    }
    if (!a.doubles?.length) continue;
    for (const ca of c.tags?.abilities ?? []) {
      if (ca.replacementResult === true) continue; // a replacement is no triggered ability to double (CR 614.1a, #1465)
      const verb = (ca.trigger?.verbs ?? []).find((v) => a.doubles!.includes(v));
      if (!verb) continue;
      // "A triggered ability of a permanent YOU CONTROL" is the ABILITY's side, and the consumer is
      // in your deck, so it always is. The event's object is anyone's -- "a creature dying" (Teysa),
      // "an artifact or creature entering" (Panharmonicon) -- so a trigger watching an opponent's
      // board IS doubled (Nurgle's Rot, AN7). This used to skip it, reading the clause as the
      // creature's side.
      reasons.push({
        tag: `doubles:${verb}`,
        text: doublesSentence(p.card.name, c.card.name, verb),
        effectKind: "trigger-doubling",
        repeatability: "static",
        consumer: c.card.name,
        producer: p.card.name,
      });
      break; // one claim per consumer ability, not one per matching verb
    }
  }
}

// COPY-ABILITY edges: P copies C's ABILITY (roadmap AC12, 2026-09-09). A trigger-to-ability pass
// in the `doubles` shape above: the copier emits no event, and the consumer side is matched on
// what the other card HAS -- an authored ability of the kind the copier names (CR 113.3), read
// straight off `abilities[].kind`. Gogo and Strionic Resonator say "activated or triggered
// ability you control"; Rings of Brighthearth says "an ability, if it isn't a mana ability";
// Tawnos says "from an artifact source", which `subject.type` carries and the other card's
// characteristics answer.
//
// "activated" EXCLUDES MANA ABILITIES, as the cards mean it: a mana ability does not use the
// stack (CR 605.3b) and cannot be targeted, so "copy target activated ability" never reaches
// one; `mana` must be named. A LOYALTY ability is an activated ability whose cost is a loyalty
// symbol. IMPLIED events are not abilities and never count. No self-gates: the other card's own
// printed ability is exactly the thing copied, and P never copies itself (Gogo prints "this
// ability can't be copied").
//
// WIDE BY NATURE, AND SAID SO: Strionic Resonator really does relate to every triggered ability
// in the deck. The spec's ruling is that specificity is the matcher's problem and not a reason to
// refuse the subject; the width is measured, not hidden.
// THE COPIER IS THE CONSUMER, like the outlet in the fodder pass and the counter in the
// board-count pass: P has the ability, C copies it. Written copier-as-producer at first; the
// deck report computes both directions and never noticed, the commander page verifies feeder ->
// subject and Strionic Resonator's page had no rows until this was turned round.
function copyAbilityEdges({ p, c, h, reasons }: PairScope): void {
  for (const a of c.tags?.abilities ?? []) {
    if (a.effect?.kind !== "copy-ability" || p === c) continue;
    // WHOSE ABILITY. `subject.control` is the seat the copied ability sits in, and the deck being
    // read is yours -- so a copier that names an OPPONENT'S has no feeder here at all. Aboleth
    // Spawn ("a creature entering under an opponent's control causes a triggered ability of that
    // creature to trigger") is the only `opp` copier in the corpus, and until 2026-09-20 it claimed
    // a `copies:triggered` edge to every triggered-ability card in the deck. `any` is not `opp`:
    // Rings of Brighthearth derives `any` and really does copy yours.
    if (a.effect.subject?.control === "opp") continue;
    // AN OPPONENT'S TOKEN'S ABILITY IS NOT ONE YOU ACTIVATE OR CONTROL (#1666). Its node is read from their seat (`heldByOpponent`), and a copier that triggers off "you activate" (Rings of Brighthearth, Kurkesh, Ashnod: stored `any`)
    // or targets one "you control" (Gogo, Adric: `you`) never meets it. Only a copier that aims at any ability of any controller (Return the Favor) does.
    if (p.tags?.characteristics.heldByOpponent === true && !(a.effect.subject?.control === "any" && a.effect.subject.scope === "target")) continue;
    const kinds = a.effect.subject?.abilityKind ?? ["activated", "triggered"];
    const wanted = a.effect.subject?.type;
    if (wanted !== undefined && !typeMatchesCharacteristics(wanted, p.tags?.characteristics, h)) continue;
    if (a.effect.subject?.abilityOf !== undefined && !copySourceAdmits(p, a.effect.subject.abilityOf, h)) continue;
    const demand = a.effect.subject;
    // A KEYWORD ABILITY (#1648): "a backup ability" (Mirror-Shield Hoplite) is the producer's printed keyword; no derived ability stands for it.
    const keywords = demand?.keyword?.length ? new Set((p.tags?.characteristics.keywords ?? []).map((k) => k.toLowerCase())) : undefined;
    if (keywords && !demand!.keyword!.every((k) => keywords.has(k.toLowerCase()))) continue;
    const kind = keywords ? kinds[0]
      : kinds.find((k) => (p.tags?.abilities ?? []).some((pa) => abilityIsKind(pa, k) && pa.uncopiable !== true && copyTargetsAdmit(pa, demand, c, h) && copyPaidAdmit(pa, demand?.paidWith, demand?.paidColors)));
    if (!kind) continue;
    reasons.push({
      tag: `copies:${kind}`,
      text: `${c.card.name} copies ${p.card.name}'s ${kind} ability`,
      effectKind: "copy-ability",
      repeatability: a.kind === "activated" ? "activated" : a.kind === "triggered" ? "triggered" : "static",
      consumer: c.card.name,
      producer: p.card.name,
    });
  }
}

/** HOW THE COPIED ABILITY WAS PAID (#1650): Verrak copies an ability "if life was paid to activate it", Ashnod one that sacrificed, Unbound Flourishing and Magus Lucea Kane one with {X} in its activation cost, Sunken
 *  Palace and Dynaheir one paid with mana. Answered from the producer's own derived cost (`Ability.payment`: `life`, `sacrifice`, `mana`, whose {X} is a symbol of it), the way `copyTargetsAdmit` reads `targets`;
 *  an ability with no `payment` pays nothing the copier asks for. No demand: any ability.
 *  CEILING: `Payment` leaves a life payment it cannot read in `other` ("Pay half your life", "Pay 3 life for each ...", "Pay life equal to ...": 4 costs on 8 of 16,383 activated abilities; a Phyrexian mana symbol IS read as a life payment, CR 107.4f: 38 distinct abilities, Birthing Pod) and a sacrifice joined to a counter removal
 *  ("Remove three quest counters from this enchantment and sacrifice it": 47 abilities of 4,286 that print a sacrifice); those abilities are read as not paid that way, so Verrak and Ashnod miss them (under-claim).
 *  `mana` with `paidColors` (Sunken Palace's blue mana) admits an ability only if one symbol of its cost that mana can pay: a generic symbol ({0} takes no mana), {X}, a symbol of a named colour, a hybrid or Phyrexian symbol containing one
 *  ({2/U} through its U part); {S}, a symbol not read, or a cost with no symbol is refused. A copier naming no colour (Dynaheir) takes any mana in the cost. */
const manaSymbolPayable = (symbol: string, colours: readonly string[]): boolean =>
  /^(?:[1-9]\d*|X)$/i.test(symbol) || symbol.split("/").some((part) => colours.includes(part.toUpperCase()));
function copyPaidAdmit(pa: CardTags["abilities"][number], paidWith: SubjectFilter["paidWith"], paidColors?: SubjectFilter["paidColors"]): boolean {
  if (paidWith === undefined) return true;
  const pay = pa.payment;
  if (!pay) return false;
  if (paidWith === "life") return pay.life !== undefined || /\/P\}/.test(pay.mana ?? ""); // a Phyrexian symbol is paid with 2 life (CR 107.4f)
  if (paidWith === "sacrifice") return (pay.sacrifice?.length ?? 0) > 0;
  if (paidWith === "x") return /\{X\}/i.test(pay.mana ?? "");
  const symbols = (pay.mana ?? "").match(/\{[^{}]+\}/g)?.map((x) => x.slice(1, -1));
  if (!symbols?.length) return false;
  return paidColors === undefined || symbols.some((x) => manaSymbolPayable(x, paidColors));
}

/** WHOSE ABILITY A COPIER MAY COPY (#1648): the copier's source restriction, `subject.abilityOf` -- "from an artifact source" (Tawnos, Scientist Supreme),
 *  "an ability of an artifact" (Kurkesh), "of a Chandra planeswalker" (Chandra's Regulator), "from another legendary source that's not a commander" (The Peregrine
 *  Dynamo), "from a colorless source" (Abstruse Archaic). The source is the producer card itself, so its own characteristics answer the filter, through the same
 *  `subjectMatches` every other subject goes through; `characteristicsSubject` states the producer's types, supertypes, subtypes and colours (`[]` is colourless).
 *  Dropped before asking: `control` (the copier's own control field says whose ability, handled above), `other` (the copier never copies itself: `p === c` is refused
 *  by the caller), and the CHOICE a copier makes at resolution (Leori's "a planeswalker of the chosen type": any planeswalker can be the one chosen).
 *  A HOST RESTRICTION (the Bracers, Rowan's Talent) is derived as `status: ["equipped" | "enchanted"]` and is not demanded of the producer (see below).
 *  CEILING: a copier whose source is the controller's ("you control") is not checked for control against the producer; the deck holds the copier's own cards only. */
/** WHAT THE COPIED ABILITY TARGETS (#1648): "an ability that targets a creature or player" (Ertha Jo), "that targets only a single permanent or player" (Radiant Performer), "that targets only ~" (Agrus Kos, Bill
 *  Potts). The producer side is `Ability.targets`, the classes its clause aims at (one entry per target, `control: opp` when the clause says so); an UNTYPED entry ("any target", "target player", derive keeps neither apart) could be anything
 *  and meets every demand. A demand on `self` (the copier is the one targeted) is met by a target class the copier belongs to. An ability that aims at nothing never meets a targets demand.
 *  CEILING: an untyped target admits "target player" for a "targets only ~" copier; the target's controller is not read,
 *  an opponent's target is read only when the clause says "an opponent controls"; no demand, no check. */
function copyTargetsAdmit(pa: CardTags["abilities"][number], demand: SubjectFilter | undefined, copier: DeckCard, h: Hierarchy): boolean {
  const want = demand?.targets;
  if (want === undefined) return true;
  const slots = pa.targets ?? [];
  if (slots.length === 0 || (demand!.targetsOnly === true && slots.length !== 1)) return false;
  if (Object.keys(want).length === 0) return true; // "with one or more targets" (Wyll's Reversal, #1650): any target at all, a spell or a card included
  const self = want.self === true && copier.tags ? characteristicsSubject(copier.tags, copier.card.name) : undefined;
  return slots.some((cls) => {
    if (self !== undefined && cls.unread === true) return false; // a qualifier the slot dropped ("with flying", "attacking", "Vehicle"): not known to be the copier (#1650)
    if (self !== undefined && cls.control === "opp") return false; // an opponent's permanent is never the copier
    if (cls.type === undefined && cls.subtype === undefined && cls.player === undefined && cls.anyOf === undefined) return true;
    // A SPELL, ABILITY OR CARD (in a graveyard) is aimed at as such, never a permanent or a player, which `subjectMatches` would let a "spell" be ("a creature spell"). It meets only a demand that names the same word.
    if (cls.type !== undefined && [cls.type].flat().every((x) => x === "spell" || x === "ability" || x === "card")) return [cls.type].flat().some((x) => JSON.stringify(want).includes(`"${x}"`));
    if (self !== undefined) return cls.control !== "opp" && subjectMatches(self, { control: "any", token: null, ...cls, ...(cls.control ? { control: "any" as const } : {}) }, h);
    const { control: _c, token: _t, ...wanted } = want;
    return subjectMatches({ control: "any", token: null, ...cls }, { control: "any", token: null, ...wanted }, h);
  });
}

function copySourceAdmits(p: DeckCard, abilityOf: Partial<SubjectFilter>, h: Hierarchy): boolean {
  if (!p.tags) return false;
  const { control: _c, other: _o, chosenType: _ct, chosenKind: _ck, chosenNegated: _cn, status, ...source } = abilityOf;
  // A HOST (`status: ["equipped"]` / `["enchanted"]`: the Bracers, Rowan's Talent) is not asked of the producer (owner ruling 2026-11-15): an Equipment or an Aura is a normal deck plan, so the copier
  // pairs with every creature or planeswalker whose ability it could copy. The status stays derived, as the fact the card prints; the TYPE beside it is still demanded.
  const rest = (status ?? []).filter((x) => x !== "equipped" && x !== "enchanted");
  return subjectMatches(characteristicsSubject(p.tags, p.card.name), { control: "any", token: null, ...source, ...(rest.length ? { status: rest } : {}) }, h);
}

/** The tokens a card is MEANT to be sacrificed as (ARTIFACT_TOKEN_KINDS `fodder`: exactly Food, Treasure, Clue, Blood, Gold). */
const FODDER_TOKENS = tokenKindsWith("fodder");

/** Does `p` have its own activated "Sacrifice this" ability whose payoff is the same KIND as the
 *  outlet ability `outlet`'s? Any one of several self-sacrifice abilities matching counts.
 *  A self-sacrifice GRANTED to the host's target (Compulsory Rest, an Aura/Class/Equipment) is not
 *  the host's own: the thing sacrificed is the enchanted or equipped permanent.
 *  OWNER DEFINITION (2026-10-16): fodder is a card meant to be sacrificed -- a Food/Treasure/Clue, or
 *  one whose own sacrifice is overcosted or minor. A card played FOR its own sacrifice (Wayfarer's
 *  Bauble for ramp, a draw Spellbomb) is not fodder when the outlet pays the same.
 *  CEILING: "overcosted or not impactful" is not modelled beyond the Food/Treasure/Clue/Blood/Gold
 *  subtype and a self death trigger.
 *  CEILING: equal `effect.kind` stands in for "the same effect" (draw-card vs draw-card); it does
 *  not compare amounts or targets. Derive carries no granted-ability marker, so the host's
 *  Aura/Class/Equipment subtype is the exclusion. */
function sacrificesForSamePayoff(p: PairScope["p"], c: PairScope["c"], outlet: { cost?: string }): boolean {
  // Derive splits "{1}, Sacrifice an artifact: Draw a card" into a cost ability (effect kind "") and
  // a payoff ability sharing the same cost string, so the outlet's payoff is read off the siblings.
  const kinds = new Set((c.tags?.abilities ?? [])
    .filter((ca) => ca.kind === "activated" && ca.cost === outlet.cost && ca.effect.kind)
    .map((ca) => ca.effect.kind));
  if (kinds.size === 0) return false;
  const subs = (p.tags?.characteristics.subtypes ?? []).map((t) => t.toLowerCase());
  if (subs.some((t) => t === "aura" || t === "class" || t === "equipment")) return false;
  // A card MEANT to be sacrificed stays fodder (owner 2026-10-16): a Food, Treasure, Clue, Blood or
  // Gold, or one with its own "when this dies / is put into a graveyard from the battlefield" trigger
  // (Nutrient Block's draw), whose sacrifice is not the point of playing it.
  if (subs.some((t) => FODDER_TOKENS.has(t))) return false;
  if ((p.tags?.abilities ?? []).some((pa) => pa.kind === "triggered" && pa.trigger?.subject?.self === true
    && (pa.trigger.verbs ?? []).includes("dies"))) return false;
  return (p.tags?.abilities ?? []).some((pa) => pa.kind === "activated" && kinds.has(pa.effect.kind)
    && (pa.payment?.sacrifice ?? []).some((sc) => sc.subject?.self === true));
}

// FODDER edges: P is what C's sacrifice EATS (recall v4 token family, 2026-09-09). A sacrifice
// outlet -- "{R}, {T}, Sacrifice an artifact" (Goblin Engineer), "you may sacrifice a creature"
// (Disciple of Freyalise) -- derives a `sacrifice` emit whose subject is what it eats, and until
// now that emit was only ever a SUPPLY of dies events for aristocrats payoffs; nothing said that
// the outlet WANTS something to feed it. Read off the emit rather than the cost string: an
// effect sacrifice of your own permanent is the same demand, and a self-sacrifice is not. A
// SYMMETRIC edict ("each player sacrifices", control any) IS one since 2026-09-16: the owner's
// answer to recall v6 #30 was that Bitterbloom Bearer's Faerie is what Fleshbag Marauder eats on
// your side, and the printed cue `EACH_PLAYER_SACRIFICES` keeps the targeted and opponents-only
// shapes out, which derive the same `any`.
//
// A TOKEN IS FODDER WHATEVER ITS TYPE: a Construct, a Saproling, a Treasure is a free body, which
// is the whole aristocrats shape. A real card is fodder only when the outlet names a non-whole-
// deck type ("sacrifice an artifact" reaches Solemn; "sacrifice a creature" does NOT reach every
// creature in the deck -- that is the whole board, and waits for magnitude like the creature
// board count). The type-count ruling of the same day is the precedent.
function fodderEdges({ p, c, h, opts, reasons }: PairScope): void {
  // A POLYMORPH'S EXILE EATS LIKE A SACRIFICE (#964); any other exile of your own creature is a
  // flicker and wants nothing.
  const polymorph = isPolymorph(c);
  for (const a of c.tags?.abilities ?? []) {
    if (p === c) break;
    const eats = (a.emits ?? []).find((e) => (e.verb === "sacrifice" || (polymorph && REMOVES_OWN.has(e.verb))) && e.subject.self !== true
      && (e.subject.control === "you" || (polymorph && isPolymorphSwap(e.subject)) || (e.subject.control === "any" && EACH_PLAYER_SACRIFICES.test(c.card.oracleText ?? ""))));
    if (!eats) continue;
    const { zone: _z, scope: _s, ...wanted } = eats.subject;
    // A POLYMORPH SWAP EATS YOUR OWN PERMANENT (#962: read by primary use). Its derived `control: any` is the printed target, not what feeds it: an opponent's token (Beast Within's Beast) is no fodder (#1808 re-review).
    if (eats.subject.control !== "you" && polymorph && isPolymorphSwap(eats.subject)) wanted.control = "you";
    const isToken = p.tags?.characteristics.token === true;
    const subtype = Array.isArray(wanted.subtype) ? wanted.subtype[0] : wanted.subtype;
    const types = Array.isArray(wanted.type) ? wanted.type : wanted.type ? [wanted.type] : [];
    // A SACRIFICE OF ONLY THE TOKENS THE CARD MADE ITSELF IS NO OUTLET (#1821, the sibling of #1805's list guard below: the copies that are an artifact AND a creature, a lone creature): "Sacrifice it at the beginning of the next end step" (Saheeli, the Sun's Brilliance; Kiki-Jiki).
    if (eats.verb === "sacrifice" && sacrificesOnlyItsOwnTokens(a, eats, c.card.oracleText)) continue;
    // A POWER LINE NARROWS "a creature" THE WAY A SUBTYPE DOES (owner 2026-09-28, casualty): "in
    // deck like anhelo you need to have fodder with 2 power". `subjectMatches` checks the stat.
    // A DISJUNCTION OF TYPES IN YOUR OWN COST IS EACH TYPE'S FODDER (owner ruling 2026-11-24, #1805: "it is not an answer it is part of the cost of the spell"): "sacrifice an artifact or creature" (Deadly Dispute) takes what a lone
    // "sacrifice an artifact" takes and what a lone "sacrifice a creature" takes, and nothing wider. So a card is narrowed by a type of the list that is NOT the whole deck AND that it is itself (an artifact is fodder, a creature card is not: a token or a
    // card that comes back still is, below). A conjunction ("artifact creature", `allTypes`) is not this: not ruled, still refused. An edict (control not `you`) is an answer, not your cost, and stays out.
    const pTypes = p.tags.characteristics.types ?? [];
    // YOUR OWN COST ONLY, read from the derive's payment and the printed words (see `ownSacrificeCost`): the derive's `control: "you"` also files an edict ("each foe sacrifices"), a victim's option and your own tokens. A "nonland permanent" (`notType`) is no named list.
    const ownList = types.length > 1 && wanted.allTypes === undefined && ownSacrificeCost(a, eats, c.card.oracleText);
    // "SACRIFICE (ANOTHER) NONLAND PERMANENT" IS A PERMANENT OUTLET (owner ruling 2026-11-26, #1814): derive expands it into five types with `notType: [land]`, but it is whole-deck as Claws of Gix's "Sacrifice a permanent" is. No type narrows it (`narrowType` stays false), only a token or a
    // recursive card is fodder, and the reason carries the key a lone permanent outlet's does (`fodder:permanent`). The nonland match itself is kept: a land token is no fodder for it.
    // AN OUTLET OVER A CONJUNCTION ("sacrifice an artifact creature", #1813) narrows by what the producer IS or MAKES (`subjectMatches` holds the conjunction), and keys on the conjunction.
    const conj = conjunctionKey(wanted) !== undefined && ownSacrificeCost(a, eats, c.card.oracleText) ? conjunctionKey(wanted) : undefined;
    const nonlandPermanent = wanted.notType !== undefined && types.length > 1 && wanted.allTypes === undefined && ownSacrificeCost(a, eats, c.card.oracleText, true);
    const disjunct = ownList ? types.filter((t) => !WHOLE_DECK_TYPES.has(t) && pTypes.includes(t)) : [];
    const narrowType = (types.length === 1 && !WHOLE_DECK_TYPES.has(types[0]!)) || disjunct.length > 0 || conj !== undefined
      || (wanted.stats ?? []).some((st) => st.metric === "power");
    // ON A CARD PAGE NO TOKEN NODE EXISTS (`tokensMediate: false`), so the MAKER stands in for the
    // token it makes: Krenko's Goblins are fodder for Viscera Seer, said on Krenko's row. The deck
    // report keeps the two-hop path through the node, exactly as the entry channel does.
    const made = (opts.tokensMediate ?? true) ? [] : (p.tags?.abilities ?? []).flatMap((pa) =>
      (pa.emits ?? []).filter((e) => e.verb === "create-token" && e.subject.token === true).map((e) => e.subject));
    const madeMatch = made.filter((s) => (conj === undefined || makesConjunction(s, wanted)) && subjectMatches({ ...s, token: null }, { ...wanted, token: null }, h));
    const makes = madeMatch.length > 0;
    const madeTypes = madeMatch.flatMap((s) => (Array.isArray(s.type) ? s.type : s.type ? [s.type] : []));
    // FODDER IS WHAT YOU MAKE IN QUANTITY OR WOULD NOT MIND LOSING (owner ruling 2026-09-09, off
    // the debt sheet): "sacrifice fodder is something you can easily create in high quantity, like
    // a token, or something that is cheap and expendable; a 7-mana artifact that has an effect is
    // not fodder, those are things you typically would like to keep around." Four verdicts set the
    // line: Surgehacker Mech (mv 4, an ETB) and Midnight Crusader Shuttle (mv 4, an attack trigger)
    // are not fodder for Threefold Thunderhulk / Daretti; Syr Ginger (mv 2, LEGENDARY, a payoff) is
    // not fodder for Trading Post; Aether Spellbomb (mv 1) was UNCERTAIN that day and judged FALSE on
    // the 2026-10-16 re-judge (see the self-sacrifice line below). So a real card is fodder only
    // when it is cheap and not legendary; a token always is. Measured before the rule: 1,702 of the 2,694
    // fodder reasons on the 71 decks were real cards, 956 of them above mana value 2.
    // CEILING: "cheap" is a mana-value line, set at 2 on those four verdicts; a rate model (Y9 /
    // AE4) would compare the card against what the outlet pays out instead.
    // A CREATURE THAT COMES BACK IS FODDER TOO (owner ruling 2026-09-27, #509): "creatures that can
    // come back can be considered fodder, you just have to remember how many times they can come
    // back." Undying and persist each return it once, so it is fodder even for a whole-board
    // "sacrifice a creature" outlet, and the sentence says how often. Another card returning it
    // (Daretti) still does not make it fodder -- the property is the card's own.
    // CEILING: the two keywords only; a printed "return this card to the battlefield" (Reassembling
    // Skeleton) is not read yet.
    // Undying and persist return it from the graveyard; an exile or a tuck never puts it there.
    const comesBack = eats.verb === "exiled" || eats.verb === "leaves" ? undefined : (p.tags.characteristics.keywords ?? []).find((k) => /^(?:undying|persist)$/i.test(k))?.toLowerCase();
    const expendable = isToken || comesBack !== undefined || (p.card.manaValue <= EXPENDABLE_MV
      && !p.tags.characteristics.types.some((t) => t.toLowerCase() === "legendary"));
    // A REAL CARD SPENT THROUGH ITS OWN "SACRIFICE THIS" ABILITY IS NOT FODDER FOR AN OUTLET THAT PAYS
    // THE SAME (owner verdict 2026-10-16, Aether Spellbomb -> Sai, FALSE: "you can just pay 1,
    // sacrifice Spellbomb to its own ability and have the same effect"; narrowed the same day: the
    // refusal holds only when the outlet's payoff is the card's own, so Mind Stone stays fodder for
    // Krark-Clan Ironworks' mana). A token (Treasure, Clue) is made in quantity, and a card that
    // comes back (persist, undying, #509) is fodder whatever it can do on its own.
    const spentOnItsOwn = !isToken && comesBack === undefined && sacrificesForSamePayoff(p, c, a);
    const is = expendable && !spentOnItsOwn && (isToken || comesBack !== undefined || subtype !== undefined || narrowType)
      && subjectMatches(characteristicsSubject(p.tags, p.card.name), { ...wanted, token: null }, h);
    if (!is && !makes) continue;
    reasons.push({
      // The tag names the type of the list this card IS (the one each demand key of the outlet names), so an artifact is `fodder:artifact` for "artifact or creature" as for a lone artifact outlet.
      // A maker (`!is`) stands in for the token it makes, so its tag is that TOKEN's type: a Treasure maker is `fodder:artifact`, not the maker's own `creature`.
      tag: conj !== undefined ? `fodder:${conj}` : `fodder:${themeSubjectKey(nonlandPermanent ? { type: "permanent" } : ownList ? { ...wanted, type: disjunct[0] ?? (is ? types.find((t) => pTypes.includes(t)) : types.find((t) => madeTypes.includes(t))) ?? types[0]! } : wanted)}`,
      text: !is ? `${p.card.name} makes fodder for ${c.card.name}`
        : comesBack && !isToken ? `${p.card.name} is fodder for ${c.card.name}, and ${comesBack} brings it back once`
        : `${p.card.name} is fodder for ${c.card.name}`,
      effectKind: a.effect.kind || "sacrifice",
      repeatability: a.kind === "activated" ? "activated" : a.kind === "triggered" ? "triggered" : "static",
      consumer: c.card.name,
      producer: p.card.name,
    });
    break; // one fodder claim per pair
  }
}

/** The class words of "you may cast [class] spells as though they had flash" ("" for all spells), or
 *  undefined. A card's own flash ("cast THIS spell as though it had flash") grants the deck nothing
 *  and says "it had", so it never matches. String operations, not a regex: a repeated word group
 *  before a literal is the polynomial shape CodeQL fails the required check on. */
function flashGrantClass(oracle: string | undefined): string | undefined {
  const text = (oracle ?? "").toLowerCase();
  const at = text.indexOf(" as though they had flash");
  if (at < 0) return undefined;
  const head = text.slice(Math.max(0, at - 80), at).replace(/ this turn$/, "");
  const from = head.lastIndexOf("may cast ");
  if (from < 0 || !head.endsWith("spells")) return undefined;
  return head.slice(from + "may cast ".length, head.length - "spells".length).trim();
}

// FLASH GIVES A TEMPORARY TOKEN A FULL TURN (issue #510). Inalla's copy is exiled "at the beginning
// of the next end step": cast the Wizard at an opponent's end step, with High Fae Trickster's "you may
// cast spells as though they had flash", and the copy lives through your whole turn -- the tuner's
// reason to keep the Trickster, which had no link at all (DERIVE 173 made a flash grant a permission,
// not a cast). Narrow on purpose: the payoff must make a TEMPORARY token off a creature entering or
// being cast, and the grant must reach that creature ("spells", "creature spells", or its subtype).
function flashTimingEdges({ p, c, reasons }: PairScope): void {
  if (p === c) return;
  const words = flashGrantClass(p.card.oracleText);
  if (words === undefined) return;
  const named = words.split(/[ ,]+/);
  for (const a of c.tags.abilities) {
    if (a.kind !== "triggered" || a.temporary !== true || !a.trigger) continue;
    if (!a.trigger.verbs.some((v) => v === "enters" || v === "cast")) continue;
    const subject = a.trigger.subject;
    const subs = list(subject.subtype).map((x) => x.toLowerCase());
    const creature = list(subject.type).some((t) => t === "creature") || subs.length > 0;
    if (!creature) continue;
    const reaches = words === "" || named.includes("creature") || subs.some((x) => named.includes(x));
    if (!reaches) continue;
    reasons.push({
      tag: `flash:${themeSubjectKey(subject)}`,
      text: `${p.card.name} lets you cast at an opponent's end step, so ${c.card.name}'s temporary token stays a full turn`,
      effectKind: a.effect.kind || "token-generation",
      repeatability: "static",
      consumer: c.card.name,
      producer: p.card.name,
    });
    return; // one claim per pair
  }
}

/** The mana value at or above which a creature is what a polymorph is played to hit (#964). */
export const POLYMORPH_HIT_MV = 6;
// Polymorph destroys (`dies`), Proteus Staff tucks (`leaves`), Mass Polymorph exiles (#962).
const REMOVES_OWN = new Set(["exiled", "sacrifice", "dies", "leaves"]);

/** A POLYMORPH (owner ruling 2026-10-02, #964): it removes a creature of yours and puts a creature
 *  from your library onto the battlefield in its place -- Mass Polymorph, Jace, Multiverse Architect's
 *  -3, Fireflux Squad. Card-wide, since Synthetic Destiny returns them from a delayed trigger. A
 *  printed SEARCH makes it a tutor (Natural Order, Birthing Pod): the card is chosen, not revealed.
 *  CEILING: a mana-value bound on the reveal (Lukka's "greater mana value") is not read. */
export function isPolymorph(t: { card: { oracleText?: string }; tags?: CardTags | null }): boolean {
  if (/\bsearch/i.test(t.card.oracleText ?? "")) return false;
  const emits = (t.tags?.abilities ?? []).flatMap((a) => a.emits ?? []);
  const creature = (e: (typeof emits)[number]) => e.subject.self !== true && (list(e.subject.type).includes("creature") && e.subject.control === "you" || isPolymorphSwap(e.subject));
  return emits.some((e) => e.verb === "enters" && e.subject.fromZone === "library" && creature(e))
    && emits.some((e) => REMOVES_OWN.has(e.verb) && creature(e));
}

/** THE SWAP OF A TARGETED PERMANENT OF ANY CONTROLLER (owner ruling #962 item 4, "a target-any card is read by its PRIMARY use"; #1808 review): Reweave's "Target permanent's controller sacrifices it. If the player does, they reveal cards ... put that card onto the battlefield". Derive reads
 *  that controller as `any` (it may be you), so the sacrifice and the card put down are `permanent` / `any` / `target`. It is the polymorph shape widened to any permanent, played to upgrade your own permanent, so it reads as one (fodder, no removal role): Proteus Staff, the owner's own example.
 *  Exactly that subject: `permanent`, `any`, `target`. Not Reality Scramble ("you") nor Chaos Warp (no card put down by a reveal). */
export function isPolymorphSwap(s: { control?: string; scope?: string; type?: string | string[]; self?: boolean }): boolean {
  return s.self !== true && s.control === "any" && s.scope === "target" && list(s.type as never).includes("permanent");
}

/** "If that card is an enchantment card, it enters tapped and attacking" (Summoner's Grimoire): the
 *  type a cheat rewards beyond putting the card down. String search, no regex over the text. */
function cheatBonusType(oracle: string | undefined): string | undefined {
  const text = (oracle ?? "").toLowerCase();
  const at = text.indexOf(" card, it enters tapped and attacking");
  if (at < 0) return undefined;
  const head = text.slice(Math.max(0, at - 40), at);
  const m = head.match(/is an? ([a-z]+)$/);
  return m?.[1];
}

// A CHEAT INTO PLAY LINKS TO THE CREATURES IT CAN PUT DOWN (owner ruling 2026-09-27, #505): "Summoner's
// Grimoire has an edge with creatures cause you can cheat them into play, but it has a stronger edge
// with enchantment creatures cause they come in tapped and attacking." Any ability that puts a
// creature card from your hand onto the battlefield (Sneak Attack, Quicksilver Amulet, Kaalia) joins
// each creature card its subject admits; a printed bonus for a type is a second reason, which is what
// "stronger" means to the score. A token is never in a hand.
//
// A POLYMORPH CHEATS FROM THE LIBRARY (owner ruling 2026-10-02, #964): "with polymorph you want to cheat
// out big things into play". The card it reveals is random, so it links only to the deck's big
// creatures -- mana value 6 or more, the owner's line -- which are what it is played to hit.
function cheatEdges({ p, c, h, reasons, cLosesOnEnter }: PairScope): void {
  if (cLosesOnEnter === true) return; // a self lose-the-game enters trigger (owner 2026-10-16, #1252): see `isSelfLoss`
  if (p === c || c.isToken || c.tags.characteristics.token === true || !c.tags.characteristics.types.includes("creature")) return;
  const fromLibrary = c.card.manaValue >= POLYMORPH_HIT_MV && isPolymorph(p);
  for (const a of p.tags.abilities) {
    const put = (a.emits ?? []).find((e) => e.verb === "enters" && (e.subject.fromZone === "hand" || (fromLibrary && e.subject.fromZone === "library")) && e.subject.self !== true
      && (list(e.subject.type).includes("creature") || (list(e.subject.type).length === 0 && list(e.subject.subtype).length > 0)));
    if (!put) continue;
    const { zone: _z, fromZone: _f, scope: _s, entersTapped: _t, ...wanted } = put.subject;
    if (!subjectMatches(characteristicsSubject(c.tags, c.card.name), { ...wanted, type: "creature", token: null }, h)) continue;
    const repeatability = a.kind === "static" ? "static" : a.kind === "activated" ? "activated" : a.kind === "on-cast" ? "oneshot" : "triggered";
    reasons.push({
      tag: `cheat:${themeSubjectKey({ ...wanted, type: "creature" })}`,
      text: `${p.card.name} can put ${c.card.name} onto the battlefield from your ${put.subject.fromZone}`,
      effectKind: a.effect.kind || "cheat",
      repeatability,
      consumer: c.card.name,
      producer: p.card.name,
    });
    const bonus = cheatBonusType(p.card.oracleText);
    if (bonus && c.tags.characteristics.types.includes(bonus)) {
      reasons.push({
        tag: `cheat:${bonus}`,
        text: `${p.card.name} puts ${c.card.name} onto the battlefield tapped and attacking, because it is ${/^[aeiou]/.test(bonus) ? "an" : "a"} ${bonus}`,
        effectKind: a.effect.kind || "cheat",
        repeatability,
        consumer: c.card.name,
        producer: p.card.name,
      });
    }
    return; // one cheat per pair
  }
}

// A CREATURE A SPELL CAN RE-USE SCORES FOR IT (owner ruling 2026-09-27, #504 -> #571). Ghostly
// Flicker and Reanimate are not tribal pieces, so they get no edge to Inalla; what they do is let
// the deck put its Wizards onto the battlefield AGAIN, where Inalla copies them. So the edge is the
// spell -> the Wizard, named by the card that watches it enter. Only a TYPED watcher counts: "a
// creature enters" (Impact Tremors) would make every creature re-usable.
// CEILING: the watcher must be a trigger naming a subtype (a resolved chosen type counts); a
// class-wide enters payoff is left to the ordinary enters edge.
function reuseEdges({ p, c, h, opts, reasons }: PairScope): void {
  const watchers = opts.enterWatchers ?? [];
  if (p === c || c.isToken || watchers.length === 0 || !c.tags.characteristics.types.includes("creature")) return;
  const printed = characteristicsSubject(c.tags, c.card.name);
  for (const a of p.tags.abilities) {
    const back = (a.emits ?? []).find((e) => e.verb === "enters" && (e.subject.fromZone === "exile" || e.subject.fromZone === "graveyard")
      && e.subject.self !== true && list(e.subject.type).includes("creature"));
    if (!back) continue;
    const { zone: _z, fromZone: _f, scope: _s, entersTapped: _t, ...returns } = back.subject;
    if (!subjectMatches(printed, { ...returns, type: "creature", token: null }, h)) continue;
    const w = watchers.find((x) => x.name !== c.card.name && x.name !== p.card.name
      && subjectMatches(printed, (({ zone: _wz, scope: _ws, other: _wo, ...rest }) => rest)(x.subject) as SubjectFilter, h));
    if (!w) continue;
    reasons.push({
      tag: `reuse:${themeSubjectKey(w.subject)}`,
      text: `${p.card.name} can put ${c.card.name} onto the battlefield again, and ${w.name} sees it enter`,
      effectKind: a.effect.kind || "flicker",
      repeatability: a.kind === "activated" ? "activated" : a.kind === "on-cast" ? "oneshot" : a.kind === "static" ? "static" : "triggered",
      consumer: c.card.name,
      producer: p.card.name,
    });
    return; // one claim per pair
  }
}

// DELVE edges: P fills the graveyard C delves from (owner ruling 2026-09-16, recall v7 #114:
// "delve is an edge, fill feeds the delve spell"). CR 702.66: each card exiled from YOUR
// graveyard pays {1}, so a self-mill, a discard, a death or a direct put into your graveyard is
// the mana. An opponent's fill lands in their graveyard and pays nothing; a TOKEN's death pays
// nothing either (CR 704.5d, it ceases to exist there), so a token node and a token-only emit
// are refused. One claim per pair, keyed on the fill's own verb so it sits on the aristocrats /
// mill / discard axis the theme layer already speaks (the four cares tags `keywordAbilities`
// gives the same keyword). 30 commander-legal delve cards; 3 of the 71 decks run one.
function delveEdges({ p, c, pEvents, reasons }: PairScope): void {
  if (!p.isToken && (c.tags.characteristics.keywords ?? []).some((k) => String(k).toLowerCase().trim() === "delve")) {
    for (const e of pEvents) {
      const s = e.subject;
      if (s.token === true) continue;
      // WHOSE GRAVEYARD. `opp` never pays. `any` is the parser's "could not tell", and on fills it
      // is mostly YOURS -- measured 2026-09-16 over the 924 corpus fill emits at `any`: 498 say
      // "each/target player" (Thought Scour, Windfall), 308 name nobody (Entomb, Unmarked Grave),
      // 118 name only opponents (Mind Funeral's "target opponent ... that player puts", Archon of
      // Cruelty). The last are read off the printed cue below until derive's WHO marks them `opp`;
      // a death at `any` ("each player sacrifices", a wrath) kills yours too and always counts.
      const yours = s.control === "you" || (s.control === "any" && !fillsOnlyOpponents(p.card.oracleText));
      const key = e.verb === "mill" && yours ? tagKey("mill", "any") : e.verb === "discard" && yours ? tagKey("discard", "any")
        : e.verb === "dies" && s.control !== "opp" ? tagKey("dies", "permanent")
        : (e.verb === "enters-graveyard" || (e.verb === "enters" && s.zone === "graveyard" && !e.implied)) && yours ? tagKey("enters-graveyard", "any")
        : undefined;
      if (!key) continue;
      reasons.push({
        tag: key,
        ...conditionalMark(e),
        text: delveSentence(p.card.name, c.card.name),
        effectKind: "",
        repeatability: "oneshot",
        consumer: c.card.name,
        producer: p.card.name,
      });
      break;
    }
  }
}

// TUTOR edges: P can SEARCH UP C. "My search can find you" is not a producer-event to
// consumer-trigger relation, which is why the recall measurement filed the family as
// `miss-inexpressible` — wrongly, Commander Salt models it. Flamekin Harbinger searching for an
// Elemental card genuinely relates to every Elemental in the deck.
//
// GATED ON A CLASS, for exactly the reason the clone gate is. Of 115 corpus search actions,
// "a card" (Demonic Tutor, Grim Tutor, Gamble) reaches all 99 others and "a creature card" (Worldly
// Tutor) the whole creature base. A SUBTYPE narrows, and since 2026-09-16 so does a lone type
// outside the whole board -- "an artifact card" (Fabricate), "an instant or sorcery card"
// (Mystical Tutor) -- see `loneTypeNarrows` for the ruling and the measured fan-out.
//
// LAND subtypes are excluded on top of that: a fetchland naming Swamp is the MANA BASE, and the
// cost-reduction and tax rulings already settled that a deck property is not a pairwise synergy.
// 60 of the 115 search actions are land fetches, and every one would edge to every dual.
//
// THE GATE READS `search` DIRECTLY SINCE 2026-09-07. It used to read `top-manipulation` — which
// also meant scry, surveil, mill and the top-set rows — and lean on the subject-narrowing test
// below to keep those out "without needing to know the verb". That was an APPROXIMATION: a scry or
// a mill carrying a narrowing subject was reported as a tutor, and nothing in those four kinds
// finds a card. CR 701.23a is the whole justification — only a search looks through a zone for a
// card that matches a description.
// A PRINTED KEYWORD CAN SEARCH TOO: typecycling (`keywordAbilities`, recall v7 #199).
function tutorEdges({ p, c, h, reasons }: PairScope): void {
  for (const a of [...p.tags.abilities, ...keywordAbilities(p.tags.characteristics)]) {
    if (a.effect.kind !== "search" || !a.effect.subject) continue;
    // A TOKEN IS NEVER IN A LIBRARY. It exists only on the battlefield (CR 111.7), so no search can
    // find one: Magda "searched up" the Shapeshifter token a changeling card makes.
    if (c.isToken) continue;
    // A SUBTYPE, a STAT PREDICATE or a lone off-board type narrows; a whole-board type does not.
    // `combatNarrowsOffType` has said the same about stats all along — Imperial Recruiter's "power
    // 2 or less" and Spellseeker's "mana value 2 or less" pick out particular cards, not a whole type.
    // A disjunction keeps its subtypes in the branches: Magda's "an artifact or Dragon card" is
    // `anyOf: [{type: artifact}, {subtype: dragon}]`, and reading only the outer subject would miss
    // the Dragon half that makes her a typal tutor at all.
    const subs = [
      ...list(a.effect.subject.subtype),
      ...(a.effect.subject.anyOf ?? []).flatMap((b) => list(b.subtype)),
    ];
    // A NAME narrows harder than any subtype: it picks out one card. The First Doctor searches for
    // "a card named TARDIS" and derived a bare `search` the gate refused as unnarrowed, so
    // the most specific tutor in the corpus was the one that formed nothing.
    const narrows = subs.length > 0 || constantStats(a.effect.subject)
      || a.effect.subject.named !== undefined || loneTypeNarrows(a.effect.subject);
    // A LAND FINDER IS ITS OWN RELATION, and it is the one the ramp diagnostic is built on (owner's
    // ruling, 2026-08-15, reversing the blanket land exclusion above). Farseek relates to the Plains,
    // Islands, Swamps and Mountains it can actually fetch — including every dual carrying one of
    // those basic types — and Rampant Growth to the basics. That relation is what lets a report say
    // "your ramp finds 4 targets for this colour and 11 for that one", which is a deckbuilding fact
    // no other channel in the engine can state. `bin/ramp-coverage.ts` is its consumer.
    //
    // TWO SHAPES, because the cards say it two ways: a BASIC LAND TYPE list (Farseek, the fetchlands)
    // and the `basic` supertype (Rampant Growth, Cultivate, Evolving Wilds). A bare "a land card"
    // (Expedition Map, Sowing Mycospawn — 2 cards) stays refused: every land answers it, so it names
    // no particular card, which is the same bar the typal tutors clear.
    //
    // CONTROL IS LOAD-BEARING HERE. Path to Exile and Assassin's Trophy search for a basic land too —
    // for the OPPONENT, as compensation for removal — and derive `control: "opp"`. Claiming they ramp
    // YOUR mana base is a wrong sentence. `any` is kept: it is the parser's "could not tell", and
    // Cultivate and Evolving Wilds both land there.
    const landSubtypes = subs.length > 0 && subs.every((s) => LAND_SUBTYPES.has(s));
    const basicLand = a.effect.subject.basic === true && list(a.effect.subject.type).includes("land");
    const found = characteristicsSubject(c.tags, c.card.name);
    if (landSubtypes || basicLand) {
      if (a.effect.subject.control === "opp") continue;
      if (!subjectMatches(found, a.effect.subject, h)) continue;
      // WASTES HAS NO LAND TYPE TO SHARE. Myriad Landscape's "basic land cards that share a land
      // type" derives as a plain basic-land subject, which Wastes answers -- and two Wastes do not
      // (owner, 2026-09-06). Same predicate the mana model reads, see `fetch-land.ts`.
      if (SHARES_A_LAND_TYPE.test(p.card.oracleText ?? "") && !hasBasicLandType(c.card.typeLine)) continue;
      // KEYED ON THE TYPE THAT MATCHED (overview persona rounds 2026-09-25, item 7): Scalding Tarn
      // finds an Island OR a Mountain, and Blood Crypt is the Mountain -- `themeSubjectKey` takes the
      // first listed type and filed a Swamp Mountain under "Fetching Islands".
      const hit = subs.find((s) => list(found.subtype).includes(s));
      reasons.push({
        tag: `ramp-target:${landSubtypes ? (hit ?? themeSubjectKey(a.effect.subject)) : "basic"}`,
        text: fetchSentence(p.card.name, c.card.name),
        effectKind: a.effect.kind,
        repeatability:
          a.kind === "static" ? "static" : a.kind === "activated" ? "activated" : a.kind === "on-cast" ? "oneshot" : "triggered",
        scaling: a.effect.scaling,
        consumer: c.card.name,
        producer: p.card.name,
      });
      continue;
    }
    if (!narrows) continue;
    if (!subjectMatches(found, a.effect.subject, h)) continue;
    // Key on the branch that MATCHED. "An artifact or Dragon card" keyed as `tutor:artifact` would
    // report a Dragon as an artifact — the same defect themeSubjectKey documents for negations.
    const { anyOf, ...shared } = a.effect.subject;
    const matched = anyOf?.find((b) => subjectMatches(found, { ...shared, ...b }, h));
    reasons.push({
      tag: `tutor:${themeSubjectKey(matched ? { ...shared, ...matched } : keyedOn(a.effect.subject, found))}`,
      text: tutorSentence(p.card.name, c.card.name, digsRatherThanSearches(p.card.oracleText)),
      effectKind: a.effect.kind,
      repeatability:
        a.kind === "static" ? "static" : a.kind === "activated" ? "activated" : a.kind === "on-cast" ? "oneshot" : "triggered",
      consumer: c.card.name,
      producer: p.card.name,
    });
  }
}

// TYPED RECURSION -> THE CARDS OF ITS CLASS (owner ruling 2026-09-10; recall v5 #140, #166). A
// tutor limited to a type is a real edge to every card of that type (2026-09-07), and the owner
// extended that to recursion: Bloodline Necromancer relates to each Vampire and Wizard in the
// deck, Lara Croft to each legendary artifact and land. Same shape as the tutor pass above: the
// recursion is the producer, the card it can return the consumer, matched on printed
// characteristics. The FILL side is untouched -- the entry gate above still refuses a fill that
// cannot promise the class, so a creature edict does not become a Vampire supplier.
//
// WHAT NARROWS, and what does not. A subtype (in the subject or an `anyOf` branch), a stats
// predicate, a legendary supertype, a conjunction of types, or a lone type outside the whole
// board. "Target creature card" (835 corpus recursions) is every creature in the deck -- the
// ordinary-card claim -- and so is a lone artifact, instant or land in a deck built of them
// (`recursionClassNarrows` records the measurement). An opponent's graveyard names cards that
// are not in this deck; a self recursion names one card, handled by the entry gate. Corpus,
// admitted shapes: subtype 119, stats 124, legendary 8, allTypes 6.
function typedRecursionEdges({ p, c, h, reasons }: PairScope): void {
  for (const a of p.tags.abilities) {
    if (a.effect.kind !== "graveyard-recursion" || !a.effect.subject) continue;
    // NOR IN A GRAVEYARD. A token that leaves the battlefield ceases to exist and cannot come back
    // (CR 111.7, 111.8): Lively Dirge and Rivaz "brought back" a Shapeshifter token.
    if (c.isToken) continue;
    const s = a.effect.subject;
    if (s.zone !== "graveyard" || s.self === true || s.control === "opp" || s.named !== undefined) continue;
    if (!recursionClassNarrows(s)) continue;
    const found = characteristicsSubject(c.tags, c.card.name);
    // A card's printed characteristics sit in no zone and have no scope; only the class is tested.
    const { zone: _z, scope: _sc, fromZone: _fz, anyOf, ...shared } = s;
    const matched = anyOf?.find((b) => subjectMatches(found, { ...shared, ...b }, h));
    if (anyOf?.length ? !matched : !subjectMatches(found, shared, h)) continue;
    reasons.push({
      // Key on the subject WITH the matched alternative: a zone alternative alone names no class.
      tag: `recursion-target:${themeSubjectKey(matched ? { ...shared, ...matched } : keyedOn(shared, found))}`,
      text: recursionTargetSentence(p.card.name, c.card.name),
      effectKind: a.effect.kind,
      repeatability:
        a.kind === "static" ? "static" : a.kind === "activated" ? "activated" : a.kind === "on-cast" ? "oneshot" : "triggered",
      scaling: a.effect.scaling,
      consumer: c.card.name,
      producer: p.card.name,
    });
  }
}

// PLAY-FROM-TOP -> THE CARDS OF ITS CLASS (owner ruling 2026-09-30, after #856). Mystic Forge lets
// you cast artifacts from the top of your library, and that relates it to each artifact in the deck
// the way a typed tutor or a typed recursion relates to its class. Same bar as the recursion pass:
// a subtype, stats, legendary, historic, a conjunction of types, or a lone type outside the whole
// board. "Lands and spells" (Future Sight, Experimental Frenzy), "lands" (Courser of Kruphix) and
// an untyped permission (Bolas's Citadel) are the whole deck and link nothing. The kind is a FACT
// kind for every other channel (`FACT_KINDS`), so this pass reads the card as derived.
// CEILING: "artifact spells and colorless spells" (Mystic Forge) parses as colorless artifacts, so a
// coloured artifact or a colourless non-artifact is not linked.
function playFromTopEdges({ p, c, h, reasons }: PairScope): void {
  for (const a of p.tags.abilities) {
    if (a.effect.kind !== "play-from-top" || !a.effect.subject) continue;
    // A token is never in a library (CR 111.7), and a card does not play itself from the top here.
    if (c.isToken || p === c) continue;
    const s = a.effect.subject;
    if (s.control === "opp" || !(recursionClassNarrows(s) || s.historic === true)) continue;
    const found = characteristicsSubject(c.tags, c.card.name);
    // A card's printed characteristics sit in no zone; "spell" is every nonland card, so a class
    // narrowed by a subtype or history is tested without it.
    const { zone: _z, scope: _sc, fromZone: _fz, anyOf, ...rest } = s;
    const spellOnly = list(rest.type).length === 1 && list(rest.type)[0] === "spell";
    if (spellOnly && isLandOnly(c.tags)) continue; // a land is played, never a spell (CR 305.1)
    const { type: _t, ...untyped } = rest;
    const shared: SubjectFilter = spellOnly ? untyped as SubjectFilter : rest;
    const matched = anyOf?.find((b) => subjectMatches(found, { ...shared, ...b }, h));
    if (anyOf?.length ? !matched : !subjectMatches(found, shared, h)) continue;
    reasons.push({
      tag: `play-from-top:${themeSubjectKey(matched ? { ...shared, ...matched } : keyedOn(shared, found))}`,
      text: playFromTopSentence(p.card.name, c.card.name, isLandOnly(c.tags)),
      effectKind: a.effect.kind,
      repeatability: "static",
      consumer: c.card.name,
      producer: p.card.name,
    });
    return; // one claim per pair
  }
}

// EXTRA LOYALTY -> YOUR PLANESWALKERS (owner ruling 2026-09-30, after #859). Oath of Teferi and The
// Chain Veil let each planeswalker you control activate again, which is the whole of what they do for
// a superfriends deck. A self one (Urza, Planeswalker; Teferi, Master of Time) improves only itself.
// Read raw, like `playFromTopEdges`: the kind is a FACT kind for every other channel.
function extraLoyaltyEdges({ p, c, h, reasons }: PairScope): void {
  if (p === c || c.isToken) return;
  for (const a of p.tags.abilities) {
    if (a.effect.kind !== "extra-loyalty" || !a.effect.subject || a.effect.subject.self === true) continue;
    const { scope: _s, ...wanted } = a.effect.subject;
    if (!subjectMatches(characteristicsSubject(c.tags, c.card.name), wanted, h)) continue;
    reasons.push({
      tag: `extra-loyalty:${themeSubjectKey(wanted)}`,
      text: extraLoyaltySentence(p.card.name, c.card.name),
      effectKind: a.effect.kind,
      repeatability:
        a.kind === "static" ? "static" : a.kind === "activated" ? "activated" : a.kind === "on-cast" ? "oneshot" : "triggered",
      consumer: c.card.name,
      producer: p.card.name,
    });
    return; // one claim per pair
  }
}

// IMPRINT -> THE CARDS OF ITS CLASS (owner ruling 2026-09-30, after #860). Isochron Scepter exiles an
// instant with mana value 2 or less from your hand and casts copies of it; Spellbinder, Elite Arcanist
// and Panoptic Mirror are the same shape. It relates to each card of that class the way a typed tutor
// does, on the same bar (`recursionClassNarrows`). An imprint is an `exiled` emit from your hand on a
// card that also COPIES: a card exiling ITSELF from hand (Rakish Revelers), or one that casts the card
// itself (a plot, Jace Reawakened), is not one.
function imprintEdges({ p, c, h, reasons }: PairScope): void {
  if (p === c || c.isToken) return;
  // IT COPIES WHAT IT EXILED: a copy of the SAME class (#860 resolves "copy the exiled card" to it).
  // Jace Reawakened exiles a cheap nonland card from hand to PLOT it -- the card itself is cast later,
  // once -- and its -6 copies "a spell"; read as an imprint it claimed 42 cards of a deck.
  const classOf = (x: SubjectFilter) => JSON.stringify([list(x.type), list(x.subtype), x.stats ?? []]);
  const copied = new Set(p.tags.abilities.flatMap((a) => (a.emits ?? []).filter((e) => e.verb === "copy").map((e) => classOf(e.subject))));
  if (copied.size === 0) return;
  for (const a of p.tags.abilities) {
    for (const e of a.emits ?? []) {
      if (e.verb !== "exiled" || e.subject.fromZone !== "hand" || e.subject.self === true) continue;
      if (!copied.has(classOf(e.subject))) continue;
      const { fromZone: _f, zone: _z, scope: _s, ...wanted } = e.subject;
      if (!recursionClassNarrows(wanted)) continue;
      const found = characteristicsSubject(c.tags, c.card.name);
      if (!subjectMatches(found, wanted, h)) continue;
      reasons.push({
        tag: `imprint:${themeSubjectKey(keyedOn(wanted, found))}`,
        text: imprintSentence(p.card.name, c.card.name),
        effectKind: a.effect.kind || "copy-spell",
        repeatability: "activated",
        consumer: c.card.name,
        producer: p.card.name,
      });
      return; // one claim per pair
    }
  }
}

// Counter-presence edges: C has an ability whose effect subject is filtered on a counter kind
// ("creatures you control WITH a +1/+1 counter"), which is a cares-signal with no emit behind
// it — the card benefits from a board state rather than reacting to an event. P supplies that
// state. Tagged into the existing counter-added family so the tag pays off where it's actually
// read: buildAxis/maxAxisWeight (axis.ts) do exact-tag lookup against the deck's axis, so a
// `counter-added:*` Reason here counts on-axis alongside the event-edge ones. It does NOT
// change deckFreq/themes/rankThemes/cohesion — those come from cardThemeTags (analyze.ts),
// which reads triggers/emits/static kinds and never sees a Reason tag.
//
// Walks producerEvents(p.tags), not raw pa.emits: producerEvents adds proliferate-derived
// counter events on top of authored ones, and its dedup means two abilities that emit the
// identical event don't each spawn their own (byte-identical) Reason here.
function counterPresenceEdges({ p, c, h, pEvents, reasons }: PairScope): void {
  for (const emit of pEvents) {
    // CR 701.10e: "To double the number of a kind of counters on a player or permanent, give that player or permanent as many of those counters as that player or permanent already has" -- a doubling of ANOTHER
    // permanent's counters (Kalonian Hydra's "each creature you control") is a placement of that kind on it. `triple` is read the same BY ANALOGY (CR 701.11 has no counters subrule). The card's own doubling supplies no one (#1438).
    const placesCounters = emit.verb === "counter-added" || ((emit.verb === "double" || emit.verb === "triple") && emit.subject.self !== true);
    if (!placesCounters || !emit.subject.counter) continue;
    for (const ca of c.tags.abilities) {
      const want = ca.effect.subject;
      if (!want?.counter || want.counter !== emit.subject.counter) continue;
      // an ability that emits the same event is already covered by the event-edge pass above
      if ((ca.emits ?? []).some((e) => e.verb === "counter-added")) continue;
      if (ca.trigger?.verbs.includes("counter-added")) continue;
      // SELF ON BOTH SIDES IS TWO DIFFERENT CARDS (#1421), as `SELF_BOTH_REFUSED` has it for events: Walking Ballista's counters land on Ballista, and
      // Mossborn Hydra doubles only its own, so the one never feeds the other. A producer that can reach ANOTHER creature (a target, a class) still does.
      if (emit.subject.self === true && want.self === true) continue;
      // CEILING: a self consumer is fed only through typed / target / class emits. A producer's UNTYPED non-self emit beside a self one cannot be told from an unmarked self placement (Big Bertha's "her", Grimgrin's "it" after an untap,
      // Hooded Hydra's morph), so it does not feed; derive types the real ones (#1438). The doubling above is read here only: producerEvents and the event pass still see a `double` as no counter-added event, so a payoff that
      // waits for "whenever you put counters on a creature" is not fed by Kalonian Hydra.
      if (!subjectMatches(emit.subject, want, h)) continue;
      reasons.push({
        tag: `counter-added:${themeSubjectKey(want)}`,
        text: counterPresenceSentence(p.card.name, c.card.name, want.counter),
        effectKind: ca.effect.kind,
        repeatability: ca.kind === "static" ? "static" : ca.kind === "activated" ? "activated" : ca.kind === "on-cast" ? "oneshot" : "triggered",
        scaling: ca.effect.scaling,
        consumer: c.card.name,
        producer: p.card.name,
      });
    }
  }
}

// A COST THAT REMOVES A COUNTER FROM YOUR PERMANENT IS FED BY WHAT PUTS COUNTERS THERE (issue #511).
// O'aka, Traveling Merchant: "{T}, Remove a counter from a nonland permanent you control: Draw a
// card." In a deck of Sagas and +1/+1 counters it had no link using its ability. The cost derives as a
// `counter-removed` emit; the supply is any counter-added event on a permanent it can reach, plus a
// Saga's own lore counter (CR 714.3a: it enters with one), which no ability states.
// Only a COST: "remove a counter" as an effect aimed at an opponent is interaction, not a demand.
function counterCostEdges({ p, c, h, pEvents, reasons }: PairScope): void {
  if (p === c) return;
  for (const ca of c.tags.abilities) {
    const cost = (ca.cost ?? "").toLowerCase();
    if (ca.kind !== "activated" || !cost.includes("remove ") || !cost.includes(" from ") || !/\bcounters?\b/.test(cost)) continue;
    const removal = (ca.emits ?? []).find((e) => e.verb === "counter-removed" && e.subject.control === "you");
    if (!removal) continue;
    const { self: _s, ...want } = removal.subject;
    if (removal.subject.self === true) continue; // removes from ITSELF: nothing else can feed it
    const saga = p.tags.characteristics.subtypes.some((t) => t.toLowerCase() === "saga");
    const lore = saga && subjectMatches(characteristicsSubject(p.tags, p.card.name), want, h);
    // "Remove a time counter from a permanent you control or SUSPENDED CARD you own" (Rift Elemental): the second half is a card in exile, which `counterAddMatches` refuses to a zoneless demand (#1523) and the filter does not carry.
    const orSuspended = cost.includes("suspended card");
    const supply = lore ? undefined : pEvents.find((e) => e.verb === "counter-added" && e.subject.control !== "opp"
      && counterAddMatches({ ...e.subject, self: undefined, ...(orSuspended && e.subject.zone === "exile" ? { zone: undefined } : {}) }, want, h));
    if (!lore && !supply) continue;
    // The effect the cost pays for sits on a sibling ability of the same clause when derive split it.
    const paid = ca.effect.kind ? ca : c.tags.abilities.find((b) => b.clause === ca.clause && b.kind === ca.kind && b.effect.kind);
    reasons.push({
      tag: `counter-removed:${themeSubjectKey(want)}`,
      text: counterCostSentence(p.card.name, c.card.name, lore || supply?.subject.self === true,
        paid ? effectPhrase(paid.effect.kind, paid.amount) : null),
      effectKind: paid?.effect.kind ?? "",
      repeatability: "activated",
      consumer: c.card.name,
      producer: p.card.name,
    });
    return; // one claim per pair
  }
}

// THE COPY FAMILY, AND THE RULE NOBODY PRINTS (CR 707.2 + CR 704.5j).
//
// A copy effect puts a second Hidetsugu and Kairi onto the battlefield. Two facts follow, and the
// engine could state neither. The copy has the copied card's abilities (CR 707.2), so the copied
// card's OWN entry trigger fires again -- and if it is LEGENDARY, CR 704.5j immediately puts one
// of the two into its owner's graveyard, firing its own death trigger. The legend rule is a
// STATE-BASED ACTION printed on no card, so no clause layer can ever reach it: the same shape as
// a Saga's own sacrifice (`sagaEvents` in implied.ts), except a Saga at least prints a reminder.
//
// Measured on `hidetsugu-and-kairi-like-to-multiply`, the deck built to abuse exactly this: 28
// cards carry a permanent-copy cue and 18 of them had degree <= 1, their only edge a medallion.
//
// WHY THE PRINTED CUE AND NOT AN EFFECT KIND. The derived kinds do not separate the family. Rite
// of Replication derives `token-generation` byte-identically to a 1/1 Soldier maker, and the one
// structural marker (`scope: "target"` with `token: true`) reads 38 corpus cards of which 4 are
// Role/Aura tokens ATTACHED to a target, not copies of it. The three templates are printed and
// nothing else uses them.
//
// A TEMPORARY COPY LEAVES AGAIN (issue #501). Inalla, Archmage Ritualist and Mirror March exile the
// copy at the next end step, Kiki-Jiki sacrifices it: the copy has the copied card's own "leaves"
// or "dies" ability, so Watcher for Tomorrow's copy returns its hideaway card. Read off the copying
// ability's own `temporary` departure (DERIVE 173), not guessed; it repeats as that ability does.
/** "Enter(s) as a copy of" -- a clone permanent, never a token copy or a "becomes a copy". */
const ENTERS_AS_COPY_CUE = /\benters? as a copy of\b/i;
/** A RENAMED COPY IS NOT A SECOND LEGEND (#1577, CR 704.5j: the legend rule is about two legendary permanents with the same NAME). "..., except its name is Sakashima the Impostor" / "except its name is Olag, Ludevic's Hubris" gives the copy another name, so a copied
 *  Child of Alara and the original are two different names and nothing goes to the graveyard.
 *  CEILING: read off the printed text of the whole card, and only the legend-rule death is withheld (an entry trigger, a temporary copy's departure, the clone's own edge keep their claims). */
const RENAMED_COPY_CUE = /\bexcept (?:its|their) name is\b/i;
function copyFamilyEdges({ p, c, h, reasons }: PairScope): void {
  const copy = copySubject(p);
  // A CLONE LINKS TO WHAT IT CAN COPY (owner ruling 2026-09-28, #712): "a weak but real edge" --
  // Machine God's Effigy makes a more resilient copy of a creature, Estrid's Invocation one of an
  // enchantment you control. For a permanent that ENTERS as a copy only; the 7,622-edge mesh the
  // static gate records came from SPELL copies. Not onto another clone ("you would not typically
  // put a clone on a clone", judged uncertain) and not onto a token node.
  // Not a card with itself (a creature clone is a creature), and not twice: a TYPAL clone static is
  // already claimed by `staticEdges` under the same tag (review).
  const typalClone = (p.tags?.abilities ?? []).some((a) => a.kind === "static" && a.effect.kind === "clone" && a.effect.subject?.subtype !== undefined);
  if (copy?.enters && !copy.opponentsOnly && !typalClone && p.card.name !== c.card.name
    && ENTERS_AS_COPY_CUE.test(p.card.oracleText ?? "") && !c.isToken
    && !ENTERS_AS_COPY_CUE.test(c.card.oracleText ?? "")
    && !(copy.notLegendary && c.tags.characteristics.types.includes("legendary"))
    && subjectMatches(characteristicsSubject(c.tags, c.card.name), copy.subject, h)) {
    reasons.push({
      tag: "static:clone",
      text: entersAsCopyOfSentence(p.card.name, c.card.name),
      effectKind: "clone",
      repeatability: "static",
      consumer: c.card.name,
      producer: p.card.name,
    });
  }
  const temp = (p.tags?.abilities ?? []).find((a) => a.temporary === true && a.effect.kind === "token-generation");
  const exits = new Set((temp?.emits ?? []).map((e) => e.verb).filter((v) => v === "leaves" || v === "dies"));
  if (copy && !c.isToken) {
    const legendary = c.tags.characteristics.types.includes("legendary");
    // A copy ability that prints "nonlegendary" cannot ever copy a legendary consumer, by ANY verb
    // -- CR gives no way around a printed restriction. See `COPY_EXCLUDES_LEGENDARY_CUE`.
    if (!(copy.notLegendary && legendary) && !copy.opponentsOnly) {
      for (const a of c.tags.abilities) {
        if (!a.trigger?.subject.self) continue;
        for (const rawVerb of a.trigger.verbs) {
          // The RAW verb, not the normalized one: `normalizeZoneEvent` rewrites `dies` to
          // `leaves`@battlefield, which a plain "when this leaves the battlefield" trigger also
          // becomes -- and a bounce is not a death the legend rule causes.
          if (rawVerb !== "enters" && rawVerb !== "dies" && rawVerb !== "leaves") continue;
          // A dying copy leaves the battlefield too, so either departure fires a "leaves" trigger.
          const departs = rawVerb === "leaves" ? exits.size > 0 : rawVerb === "dies" && exits.has("dies");
          if (rawVerb === "leaves" && !departs) continue;
          // ENTERS is claimed only by the cues that put a NEW object onto the battlefield. "Becomes
          // a copy" (Sakashima's Will) rewrites a permanent already in play -- no entry, still two
          // legends. DIES needs the legend rule, so it needs a legendary consumer and nothing else.
          if (rawVerb === "enters" && !copy.enters) continue;
          // A COPY ENTERS FROM THE STACK OR THE HAND, NEVER FROM A GRAVEYARD. River Kelpie's own
          // entry trigger is "enters from a graveyard" (the self twin of a self-or-class trigger
          // keeps the class half's origin, 2026-09-09), and a clone of Kelpie cast from hand does
          // not fire it. Phantasmal Image -> Kelpie, owner-judged FALSE, came back through this
          // pass the day the twin existed.
          if (rawVerb === "enters" && a.trigger.subject.fromZone !== undefined) continue;
          if (rawVerb === "dies" && !legendary && !departs) continue;
          if (rawVerb === "dies" && !departs && RENAMED_COPY_CUE.test(p.card.oracleText ?? "")) continue;
          const t = normalizeZoneEvent({ verb: rawVerb, subject: a.trigger.subject });
          const byLegendRule = rawVerb === "dies" && legendary;
          if (!subjectMatches(characteristicsSubject(c.tags, c.card.name), copy.subject, h)) continue;
          const key = eventTagKey(t, c.tags?.characteristics?.types);
          reasons.push({
            tag: key,
            text: departs && !byLegendRule
              ? temporaryCopySentence(p.card.name, c.card.name, rawVerb === "dies" || !exits.has("leaves") ? "sacrificed" : "exiled", rawVerb === "dies" ? "death" : "leave")
              : copySentence(p.card.name, c.card.name, key, byLegendRule),
            effectKind: a.effect.kind,
            repeatability: departs && !byLegendRule
              ? (temp?.kind === "activated" ? "activated" : temp?.repeats === "once" ? "oneshot" : "triggered")
              : triggerRepeatability(t.subject),
            scaling: a.effect.scaling,
            consumer: c.card.name,
            producer: p.card.name,
          });
        }
      }
    }
  }
}

// A CONDITIONAL LAND IS A DEPENDENCY ON YOUR MANA BASE'S SHAPE (roadmap I9, owner's ruling
// 2026-08-22: "Cinder Glade will never come in untapped if you do not have any basics in the
// deck"). Rootbound Crag enters untapped only while you control a Mountain or a Forest, and
// Thornspire Verge's second mana ability is switched off without one. That is a pairwise relation
// the engine had no channel for, and it is PRINTED — so it is read here rather than derived,
// free, the `sagaEvents` shape.
//
// THE CONSUMER IS THE LAND. It demands; the card carrying the type supplies. Reading it the other
// way round would say a Mountain "does something" to the Crag, which is backwards — the Crag is
// the card whose value moves.
//
// ONLY `check` AND `verge`, both of which name a basic land SUBTYPE. `bfz` demands the SUPERTYPE
// `basic` as a COUNT ("two or more basic lands"), so every basic contributes equally and it names
// no member — the registered "a claim that applies to a card merely for being an ordinary card is
// false". It is a deck-level fact, the `deckSlack` shape, and forms nothing here. Everything the
// classifier could not read is `unclassified` and forms nothing either.
// A CARD SWITCHED ON BY A CREATURE TYPE IS FED BY THAT TYPE (issue #514). Multiclass Baldric grants
// lifelink "if you control a Cleric", deathtouch for a Rogue, haste for a Warrior, flying for a Wizard,
// and had one link in a party deck. Read off the printed text as the land-type demand is: derive splits
// the clause into four keyword grants and keeps none of the conditions. A list naming the whole party
// keys as `party` (themeSubjectKey), so the Baldric joins the party group.
function creatureConditionEdges({ p, c, reasons }: PairScope): void {
  if (p.card.name === c.card.name) return;
  const wanted = creatureTypeDemand(c.card);
  if (wanted.length === 0) return;
  const supplied = new Set(parseTypeLineAllFaces(p.card.typeLine).subtypes);
  const match = wanted.find((t) => supplied.has(t));
  if (match === undefined) return;
  reasons.push({
    tag: `condition:${themeSubjectKey({ subtype: wanted }) === "party" ? "party" : match}`,
    text: creatureConditionSentence(p.card.name, c.card.name, match),
    repeatability: "static",
    consumer: c.card.name,
    producer: p.card.name,
  });
}

function landConditionEdges({ p, c, reasons }: PairScope): void {
  const landCond = classifyLand(c.card, c.tags);
  // THE G FAMILY IS THE SAME DEMAND ON A CARD THAT IS NOT A LAND (roadmap I9): Summit Apes wants a
  // Mountain exactly as Rootbound Crag does, so it takes the same SUBTYPE edge. A land's own
  // condition is asked first, so a card can never claim both.
  const wantedSubtypes = landCond.template === "check" || landCond.template === "verge"
    ? landCond.subtypes
    : basicTypeDemand(c.card);
  if (wantedSubtypes.length > 0 && p.card.name !== c.card.name) {
    // The PRINTED type line, every face — an "Instant // Land — Mountain" really is a Mountain when
    // you play its land half. Basics and nonbasics alike: Steam Vents carries Mountain, and 233
    // nonbasic land slots across the 71 decks do the same.
    const supplied = new Set(parseTypeLineAllFaces(p.card.typeLine).subtypes);
    const match = wantedSubtypes.find((t) => supplied.has(t));
    if (match !== undefined) {
      reasons.push({
        tag: `land-condition:${match}`,
        text: landConditionSentence(p.card.name, c.card.name, match,
          landCond.template === "check" || landCond.template === "verge" ? landCond.template : "basic-type-demand"),
        repeatability: "static",
        consumer: c.card.name,
        producer: p.card.name,
      });
    }
  }
}

/** All reasons for the unordered pair {a,b}: union of a→b and b→a directional reasons, deduped
 *  by byte-identical shape modulo `impliedProducer` (e.g. an authored counter-added emit and a
 *  proliferate-derived counter-added emit can independently satisfy the same consumer trigger,
 *  producing two Reason objects that differ only in provenance — collapse those since dedup must
 *  not change edge score). `impliedProducer` is excluded from the key so a baseline-supplied match
 *  of the same tag/producer/consumer collapses into its authored counterpart instead of doubling
 *  the score. This relies on `producerEvents` (edges.ts) ordering authored emits before implied
 *  ones: keep-first here means the surviving copy has `impliedProducer: undefined`, which is also
 *  the copy `themeMembership` (themes.ts) wants for surplus credit. If that ordering ever changes,
 *  this dedup silently starts keeping the implied copy instead. */
/** MELD: the one relation here that is card NAME to card NAME.
 *
 *  Mishra, Claimed by Gix names "a creature named Phyrexian Dragon Engine" outright. Everything else
 *  in this file matches a producer EVENT to a consumer TRIGGER, so that shape had nowhere to land —
 *  the recall measurement filed the pair `miss-inexpressible`, which was wrong: Commander Salt
 *  models it as a `named` qualifier, MTGJSON as `cardParts`, and `docToCard` (data/docs.ts) derives
 *  `meldPartner` from Scryfall's `allParts` on every read -- a stored field was erased by the first
 *  full re-ingest after it was written, and this edge drew nothing for a month.
 *
 *  Emitted from `pairReasons` rather than `directedReasons` because the relation is SYMMETRIC and the
 *  pair is one fact: both halves must be on the battlefield, so neither is the producer. Emitting it
 *  per direction would double every meld pair in the report.
 *
 *  There is no `effectKind`: the closed 30 are payoff kinds, and melding is not one of them. The
 *  field is optional for exactly this sort of case. */
export function meldReason(a: DeckCard, b: DeckCard): Reason[] {
  const partnered = a.card.meldPartner === b.card.name || b.card.meldPartner === a.card.name;
  if (!partnered) return [];
  return [stampSides({
    tag: "meld",
    text: meldSentence(a.card.name, b.card.name),
    repeatability: "oneshot",
    producer: a.card.name,
    consumer: b.card.name,
  }, a, b)];
}

/** Token creation edges: a producer's own AUTHORED create-token emit, matched against the token
 *  NODE's characteristics (Task 6, tokens-as-nodes). A dedicated pass because every other reason in
 *  this file requires the CONSUMER to carry an ability (a trigger, an effect subject) -- a token
 *  node commonly has none: 59 of the 94 derived tokens are vanilla (a plain Flying Bird), and
 *  without this a maker card and its own token would form no edge at all despite the token sitting
 *  on the node set.
 *
 *  RESTRICTED TO AUTHORED emits (`ability.emits`), never `producerEvents`'s keyword-implied ones
 *  (Amass, Fabricate, Embalm, ...). A keyword-implied create-token event carries no type filter --
 *  `KEYWORD_EMITS` records `{verb:"create-token", token:true}` and nothing else -- so matching it
 *  through `subjectMatches` would claim a Fabricate creature makes every OTHER token type in the
 *  deck too, since every token satisfies a filter that only checks control and token-ness.
 *
 *  Callers must gate this to pairs where `p` is structurally known to create `c`
 *  (`createdTokenRefs`, matcher/tokens.ts -- the exact printingId join Task 3/4a built) before
 *  calling: that is what stops an untyped authored emit (rare, but present) from wildcarding onto a
 *  token this card never actually makes. `subjectMatches`/`themeSubjectKey` here only pick the best
 *  reason tag/text among the card's own emits, never decide the relationship itself. */
/** Does `p` create token `c` UNDER OUR CONTROL? Beast Within and Generous Gift make their Beast/
 *  Elephant for the permanent's controller -- "Its controller creates a 3/3 green Beast" -- and the
 *  clause layer already records that, `control: "opp"` on the `create-token` emit.
 *
 *  Separate from `createsReasons` on purpose, and the graph edge deliberately keeps ignoring it: "this
 *  card makes that token exist" is TRUE for Beast Within, which is why the token is on its board at
 *  all. What is false is the RATINGS claim built on top of it -- that Beast Within supports your
 *  token payoff -- because a payoff says "tokens YOU control". So the traversal gates, the edge does
 *  not. `control: "any"` counts as ours: a card that says only "create a 4/4 Dragon" (Elemental
 *  Eruption) creates it under its own controller, and refusing those would delete nearly every real
 *  token maker in the corpus. */
export function createsForYou(p: DeckCard, c: DeckCard, h: Hierarchy): boolean {
  if (!p.tags || !c.tags) return false;
  // AN EMBLEM IS OURS WHEN THE GRANT SAYS SO (CR 114.2). An opponent's emblem is on the board but
  // never credits its granter with supporting our payoffs.
  if (c.tags.characteristics.emblem === true) {
    return p.tags.abilities.some((pa) => !isRefusedTrigger(pa) && pa.effect.kind === "emblem" && pa.effect.subject?.control !== "opp");
  }
  if (c.tags.characteristics.token !== true) return false;
  // THE NODE SAYS WHOSE SEAT IT IS READ FROM (#1666): an opponent's token (`heldByOpponent`) is made by an emit that gives it to an opponent, ours by one that does not (or by the printed-text reading `tokenSeats` makes of a maker whose second sentence derive did not
  // store). The hop through an opponent's node is kept, because its own events already read `opp` and a "you control" payoff cannot hear them.
  const seats = tokenSeats(p, c, h);
  return c.tags.characteristics.heldByOpponent === true ? seats.opp : seats.ours && seats.matched;
}

/** WHICH SEATS `p` MAKES TOKEN `c` FOR (#1666): `opp` when an emit of it that makes the token gives it to an opponent ("Its controller creates a 3/3 green Beast", "enchanted opponent creates a Clue token"), `ours` when another does not
 *  (any, you, or nothing stated). `c` is the token as printed, read from our seat. `collectTokenNodes` builds one node per seat, so a maker that splits ("you and target opponent each create a Treasure", "Eiganjo Uprising") is the creator of both.
 *  A SEAT DERIVE DID NOT STORE IS READ OFF THE PRINTED TEXT: a card whose text has YOU creating or investigating (Tempting Contract: "each opponent may create a Treasure token. For each opponent who does, you create a Treasure token") while derive stored only the opponent's
 *  emit makes the token for both seats.
 *  CEILING: that read is a regex on the maker's printed text (`you create` / `you investigate`), not a parse; one card needs it today (Tempting Contract, whose second sentence derive does not store), and a card that says it of another token loses its `#opp` node.
 *  CEILING: a maker that takes its tokens BACK ("gain control of all Rat tokens", Tribute to Horobi // Echo of Death's Wail; "gain control of all Survivors", Varchild, Betrayer of Kjeldor) still reads as opponent-only: its tokens have no plain node and none
 *  of the edges they would have in your hands. Not a regression, pairs it never had. */
export function tokenSeats(p: DeckCard, c: DeckCard, h: Hierarchy): { opp: boolean; ours: boolean; matched: boolean } {
  if (!p.tags || !c.tags) return { opp: false, ours: true, matched: false };
  const { allTypes: _printedAll, ...consumerSubject } = characteristicsSubject(c.tags, c.card.name);
  const made = p.tags.abilities.filter((pa) => !isRefusedTrigger(pa))
    .flatMap((pa) => pa.emits ?? [])
    .filter((e) => e.verb === "create-token" && subjectMatches({ ...consumerSubject, control: "any" }, (({ combat: _combat, tapped: _tapped, ...m }) => m)(e.subject), h));
  const opp = made.some((e) => e.subject.control === "opp");
  const ours = made.some((e) => e.subject.control !== "opp") || made.length === 0;
  // The opponent's emit is right ("each opponent may create a Treasure token") and the printed "you create" is the other seat, which derive did not store: both seats, so the maker is the creator of both nodes.
  if (opp && !ours && /\byou (?:may )?(?:create|investigate)\b/i.test(p.card.oracleText ?? "")) return { opp: true, ours: true, matched: true };
  return { opp, ours, matched: made.length > 0 };
}

/** THE EMBLEM MAKER EDGE (spec 2026-09-08). Keyed on the producer's `emblem` ability rather than an
 *  emit, because an emblem grant puts no event into the game -- nothing "enters". The caller has
 *  already gated on the structural ref (`producerTokenOracles`), exactly as for a token, so this
 *  only says HOW the relation reads. `creates:` is the prefix the panel's re-attribution keys on,
 *  which is why the tag shares it. The sentence names the producer and says who gets it. */
function emblemReasons(p: DeckCard, c: DeckCard): Reason[] {
  if (!p.tags || !c.tags || c.tags.characteristics.emblem !== true) return [];
  const reasons: Reason[] = [];
  for (const pa of p.tags.abilities) {
    if (pa.effect.kind !== "emblem" || isRefusedTrigger(pa)) continue;
    const control = pa.effect.subject?.control;
    reasons.push({
      tag: "creates:emblem",
      text: `${p.card.name} ${control === "opp" ? "gives each opponent an emblem" : "gives you an emblem"}`,
      effectKind: "emblem",
      repeatability: pa.kind === "static" ? "static" : pa.kind === "activated" ? "activated" : pa.kind === "on-cast" ? "oneshot" : "triggered",
      consumer: c.card.name,
      producer: p.card.name,
    });
  }
  return dedupeReasons(reasons.map((r) => stampSides(r, p, c)));
}

export function createsReasons(p: DeckCard, c: DeckCard, h: Hierarchy): Reason[] {
  if (!p.tags || !c.tags) return [];
  if (c.tags.characteristics.emblem === true) return emblemReasons(p, c);
  if (c.tags.characteristics.token !== true) return [];
  // The token card is the CONSUMER argument here: the creator's emit may state one of its types only (#1385), so its printed conjunction is not demanded.
  const { allTypes: _printedAll, ...consumerSubject } = characteristicsSubject(c.tags, c.card.name);
  const reasons: Reason[] = [];
  for (const [pi, pa] of p.tags.abilities.entries()) {
    if (isRefusedTrigger(pa)) continue;
    for (const e of pa.emits ?? []) {
      if (e.verb !== "create-token") continue;
      if (!subjectMatches(consumerSubject, e.subject, h)) continue;
      reasons.push({
        tag: `creates:${themeSubjectKey(e.subject)}`,
        // THE ABILITY THAT MADE IT (ability routes): a route crosses a token made mid-chain only when
        // this hop leaves the ability the previous hop triggered.
        producerAbility: pi,
        text: createsSentence(p.card.name, c.card.name),
        effectKind: "token-generation",
        repeatability:
          pa.kind === "static" ? "static" : pa.kind === "activated" ? "activated" : pa.kind === "on-cast" ? "oneshot" : "triggered",
        consumer: c.card.name,
        producer: p.card.name,
      });
    }
  }
  return dedupeReasons(reasons.map((r) => stampSides(r, p, c)));
}

/** Does an authored ability count as the kind a copier names? See the copy-ability pass. Shared with
 *  `partners-core.ts`, which keys a card page's `copies|` supply on the same reading. */
export function abilityIsKind(ca: CardTags["abilities"][number], kind: string): boolean {
  if (isSelfLoss(ca) || isManaRider(ca)) return false; // #1252: a self lose-the-game ability is no ability to copy; #1423, #1426: nor is any rider of an activated mana ability (CR 605.1a, 605.3b: part of a mana ability, never on the stack)
  const loyalty = ca.kind === "activated" && ca.payment?.loyalty !== undefined;
  const mana = ca.kind === "activated" && ca.effect?.kind === "mana-generation";
  if (kind === "triggered") return ca.kind === "triggered" && ca.replacementResult !== true; // CR 614.1a: a damage replacement whose result is a mill / counters is no triggered ability (#1465)
  if (kind === "loyalty") return loyalty;
  if (kind === "mana") return mana;
  if (kind === "activated") return ca.kind === "activated" && !mana;
  return false;
}
/** Does a card's type line satisfy a type the copier names ("from an artifact source")? */
function typeMatchesCharacteristics(wanted: string | string[], chars: CardTags["characteristics"] | undefined, h: Hierarchy): boolean {
  if (!chars) return false;
  const types = new Set([...(chars.types ?? []), ...(chars.subtypes ?? [])].map((t) => t.toLowerCase()));
  return (Array.isArray(wanted) ? wanted : [wanted]).some((w) => types.has(w.toLowerCase()) || (h[w.toLowerCase()] ?? []).some((t) => types.has(t)));
}

const SELF_BOTH_REFUSED: ReadonlySet<string> = new Set([
  "counter-added", "counter-removed", "transform", "turned-face-up", "attached", "unattached", "gains-control",
  "phases-out", "regenerate", "copy", "reveal", "exchange", "double", "triple", "shuffle", "prevented", "exiled",
  // AC11 batch 3, the keyword actions done TO a creature.
  "goad", "exert", "detain", "suspect", "harness", "explore", "endure", "convert", "heal", "airbend", "foretell",
]);

export function pairReasons(a: DeckCard, b: DeckCard, h: Hierarchy, opts: ReasonOptions = {}): Reason[] {
  return dedupeReasons([
    ...directedReasons(a, b, h, opts),
    ...directedReasons(b, a, h, opts),
    ...meldReason(a, b),
  ]);
}

/** TWO CARDS AS THE SHIPPED ENGINE SEES THEM: every printed FACE of one against every printed face
 *  of the other.
 *
 *  `pairReasons` takes two `DeckCard`s and reads whatever type line, text and ability list they
 *  carry -- which for a multi-face card is the COMBINED card. `analyzeDeckStructured` has not asked
 *  it that question since faces-as-nodes (2026-08-27): it splits every card with `faceDeckCards`
 *  first, so each face is matched with only the abilities IT prints and its own type line. The
 *  difference is not cosmetic -- CLAUDE.md records `copySubject`'s `typed[0]` picking a different
 *  ability once the list is face-scoped, which changed a real claim.
 *
 *  So any caller asking "what does the engine say about these two cards" must ask through here, or
 *  it describes an engine that no longer ships. Both such callers do: the pair-judging tool, and the
 *  offline ratchet that gates its verdicts -- and those two disagreeing is the specific failure this
 *  exists to prevent, since one writes the fixture the other reads.
 *
 *  A pair of single-faced cards takes the plain path, so the overwhelmingly common case is exactly
 *  `pairReasons` and nothing here can change it. Reasons are deduped on (tag, text): two faces of
 *  one card can produce the same sentence, and `stampSides` has already rewritten both endpoints to
 *  the PHYSICAL card name (`parentName`), so such rows really are one claim said twice. */
export function pairReasonsAcrossFaces(a: DeckCard, b: DeckCard, h: Hierarchy, opts: ReasonOptions = {}): Reason[] {
  const fa = faceDeckCards(a);
  const fb = faceDeckCards(b);
  if (fa.length === 1 && fb.length === 1) return pairReasons(a, b, h, opts);
  const out: Reason[] = [];
  const seen = new Set<string>();
  for (const x of fa) {
    for (const y of fb) {
      for (const r of pairReasons(x, y, h, opts)) {
        const key = `${r.tag}\0${r.text}`;
        if (seen.has(key)) continue;
        seen.add(key);
        out.push(r);
      }
    }
  }
  return out;
}
