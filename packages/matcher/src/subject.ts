import type { StatPredicate, SubjectFilter } from "@edh-seer/tagger";
import type { Hierarchy } from "./types.js";
import { SUBTYPE_TYPES } from "@edh-seer/tagger/subtypes";
import { expandTypes, PSEUDO_TYPE_SETS } from "./hierarchy.js";
import { evalStatPredicate } from "./stats.js";

const arr = (v: string | string[] | undefined): string[] =>
  v === undefined ? [] : Array.isArray(v) ? v : [v];

/** Does a CLASS subject guarantee historic, without any card being named? (CR 700.6: artifact,
 *  legendary or Saga.)
 *
 *  `historic` is stamped by `selfSubject` off a card's own type line, so until 2026-08-20 only a
 *  SELF event could satisfy a historic demand: a card putting ITSELF into the graveyard matched,
 *  while "whenever an ARTIFACT you control dies" -- which is historic supply by definition -- did
 *  not. Measured on the one deck that reads a historic subject, `the-capitoline-triad`: 13 claims
 *  without this, 21 with.
 *
 *  EVERY MEMBER OF AN OR-LIST MUST QUALIFY, which is the whole subtlety. `type` is an OR
 *  (`expandTypes` unions it), so `{type: ["artifact", "creature"]}` is satisfied by a plain creature
 *  and guarantees nothing; `allTypes` is an AND, so one qualifying member is enough. Same reading
 *  the `notType`/`umbrella` fields already force elsewhere: a list that means OR cannot be tested
 *  member-by-member as though it meant AND. */
function impliesHistoric(s: SubjectFilter): boolean {
  const qualifies = (t: string): boolean => t === "artifact" || t === "legendary";
  if (s.legendary === true) return true;
  if (arr(s.allTypes).some(qualifies)) return true;
  const types = arr(s.type);
  if (types.length > 0 && types.every(qualifies)) return true;
  const subtypes = arr(s.subtype);
  if (types.length === 0 && subtypes.length > 0 && subtypes.every((t) => t === "saga")) return true;
  return false;
}

/** Does the concrete producer subject satisfy the consumer filter? Every field the consumer
 *  leaves unset is a wildcard; a field it sets must be satisfied by the producer. */
/** A GRANT TO SPELLS (`zone: "stack"`, #1708: "Artifact spells you cast have convoke") IS A GRANT TO THE CARDS THAT BECOME THEM, and never to a token (CR 111.1: a token represents a permanent that is not represented by a card, so no card is cast to make it).
 *  A GRANT TO CARDS IN A GRAVEYARD OR HAND IS STILL A CLASS OF THE DECK'S CARDS (#1542; owner ruling 2026-09-10, "a type is a class too"): Solemn Doomguide's unearth, Dregscape Sliver's unearth, Master of Keys' escape,
 *  Aminatou's miracle and Tectonic Reformation's cycling are earned by every printed card of the class, whichever zone it will be in. Derive keeps the zone (it is what the grant says), so the zone is ignored for the MATCH
 *  against a printed card. A token is never a card in either zone, so the callers refuse token consumers. Only a `keyword-grant` (Homing Sliver's slivercycling stores no `grants`): a zoned recursion (Lurrus) stays zone-scoped. */
export const isZonedCardGrant = (a: { effect: { kind: string; subject?: SubjectFilter } }): boolean =>
  a.effect.kind === "keyword-grant" && (a.effect.subject?.zone === "graveyard" || a.effect.subject?.zone === "hand" || a.effect.subject?.zone === "stack");

/** ALL PERMANENTS PROVES EVERY PERMANENT SUBTYPE (#1577). "Destroy all permanents other than this Equipment" (Worldslayer), "exile all permanents" (Apocalypse) take an Equipment, a Goblin, a Saga and a Forest with them, and a consumer
 *  demanding one of those subtypes (`graveyard-recursion:equipment`, "whenever an Equipment dies") is fed. Only a sweep of the whole class: the single type `permanent`, a mass scope (`all` / `each`), and no other narrowing
 *  than the control, the token flag, "other than this" (`other`), the zone it is read in (the battlefield, or the graveyard it arrives in), a battlefield origin and a negated TYPE (the subtype's own types must not all be negated: "nonland permanents" take no Forest). A target, a single object, a colour,
 *  a keyword, a stat, a count, a pile / chosen / all-but selection or a negated subtype narrows the class by something the subtype list cannot read, so it proves nothing here. */
const WHOLE_CLASS_FIELDS: ReadonlySet<string> = new Set(["control", "token", "type", "scope", "other", "notType", "fromZone", "zone"]);
/** THE SAME SWEEP WRITTEN AS A TYPE LIST (#1582): "all permanents except for artifacts and lands" (Scourglass), "all nonland permanents" derive `type` as every permanent type the sweep leaves, with the spared ones in `notType`. The list must be EXACTLY the six permanent types minus
 *  `notType`, and a spared subtype (`notSubtype`: Norn spares Phyrexians) and the all-but marker (`selection`) are the only narrowings added to the whole-class fields above.
 *  A CONDITION DERIVE CARRIES REFUSES THE REACH (#1586): the sweep's `shares` ("each other nonland permanent with the same mana value as that permanent": Mists of Lorien), `history` ("that entered this turn": Renet), `nameRelation` ("with the same name": Deputy of Detention),
 *  a constant mana value and an `except` this file cannot read narrow the class by a fact of the permanents themselves, so the sweep proves no subtype. Two are read and keep the reach, because they leave a subtype's own reading intact:
 *  - an OPEN NUMBER (`openManaValue`): "mana value X or less" (Karn's Sylex, Gaze of Granite), "equal to the number of charge / time / oil counters" (Ratchet Bomb, Engineered Explosives, Blast Zone, The Moment, The Filigree Sylex). The player picks the number, so a Plant of any mana value is reachable; the pairs stay. Decided in #1586 from the oracle text.
 *  - a SPARE (`spareOf`): "that's not historic" (Desynchronization) spares artifacts and Sagas; "Artifacts and planeswalkers you control gain indestructible. Destroy all nonland permanents" (Urza, Planeswalker) spares your own artifacts and planeswalkers, so a consumer of YOUR artifacts is not fed and an opponent's is.
 *  CEILING: a legendary Plant is spared by "not historic" and the spare is not consulted per card (a subtype that has a nonlegendary member is reached); the "equal to the number of counters" sweeps reach only the mana value the counters name, which the matcher cannot read (the number is the player's to grow). */
const PERMANENT_TYPE_SET: readonly string[] = ["creature", "artifact", "enchantment", "planeswalker", "land", "battle"];
const LIST_SWEEP_FIELDS: ReadonlySet<string> = new Set([...WHOLE_CLASS_FIELDS, "notSubtype", "selection"]);
/** A mana value the player opens (`variable`: X, or a counter count): the only stat that leaves the reach whole. */
const openManaValue = (stats: SubjectFilter["stats"]): boolean => (stats?.length ?? 0) > 0 && stats!.every((x) => x.metric === "mana-value" && x.variable === true);
/** An `except` entry this file reads: "not historic" alone, or a type (list) of YOURS alone. Anything else is a narrowing it cannot apply. */
type Spare = { historic: true } | { type: string | string[]; control: "you" };
function spareOf(x: Partial<SubjectFilter>): Spare | undefined {
  const keys = Object.keys(x).filter((k) => (x as Record<string, unknown>)[k] !== undefined);
  if (keys.length === 1 && x.historic === true) return { historic: true };
  if (keys.length === 2 && x.type !== undefined && x.control === "you") return { type: x.type, control: "you" };
  return undefined;
}
function narrowingReadable(p: SubjectFilter, fields: ReadonlySet<string>): boolean {
  return Object.entries(p).every(([k, v]) => v === undefined || fields.has(k)
    || (k === "stats" && openManaValue(p.stats)) || (k === "except" && p.except!.every((x) => spareOf(x) !== undefined)));
}
/** A card's OWN trigger (`self`) is tested against the sweep as the self-trigger gate in edges.ts tests it: "the same mana value as the target" (Mists of Lorien) and "that entered this turn" (Renet) are relations of the board, not of the card, and both take YOUR permanents, so a Hovership cast this turn
 *  or an Aura Mists is aimed at is reached. The name relation stays (Deputy of Detention takes only "that player controls", an opponent's). */
const ownTrigger = (p: SubjectFilter): SubjectFilter => {
  const { shares: _shares, history: _history, ...rest } = p;
  return rest;
};
/** Does the sweep's spare leave NOTHING of what the consumer asks for? "Whenever an artifact you control is put into a graveyard" (Marionette Master) against "Artifacts and planeswalkers you control gain indestructible. Destroy all nonland permanents": every type asked is spared and the control is yours.
 *  A conjunction ("artifact creature") is spared when any member is. "Not historic" spares an artifact whoever controls it. */
function sparedWhole(except: readonly Partial<SubjectFilter>[], consumer: SubjectFilter): boolean {
  const spared = (t: string): boolean => except.some((x) => {
    const spare = spareOf(x);
    if (spare === undefined) return false;
    return "historic" in spare ? t === "artifact" : consumer.control === "you" && [spare.type].flat().map((y) => y.toLowerCase()).includes(t);
  });
  const all = arr(consumer.allTypes).map((t) => t.toLowerCase());
  if (all.some(spared)) return true;
  const types = arr(consumer.type).map((t) => t.toLowerCase());
  return types.length > 0 && types.every(spared);
}
function sweepsEveryPermanent(p: SubjectFilter): boolean {
  if (p.scope !== "all" && p.scope !== "each") return false;
  // A SET TAKEN FROM A ZONE THE CARD DID NOT SWEEP (the graveyard "all permanent cards in your graveyard that were put there this turn", a library dig, "exiled with this") is a set the engine cannot read.
  if (p.fromZone !== undefined && p.fromZone !== "battlefield") return false;
  const types = arr(p.type).map((t) => t.toLowerCase());
  if (types.length === 1 && types[0] === "permanent") return narrowingReadable(p, WHOLE_CLASS_FIELDS);
  const out = (p.notType ?? []).map((t) => t.toLowerCase());
  const left = PERMANENT_TYPE_SET.filter((t) => !out.includes(t));
  if (left.length === 0 || types.length !== left.length || !left.every((t) => types.includes(t))) return false;
  if (p.selection !== undefined && p.selection !== "all-but") return false;
  return narrowingReadable(p, LIST_SWEEP_FIELDS);
}
/** Is this subtype one a permanent can carry that the sweep's negated types leave? (Instant and sorcery subtypes: no.) A consumer of `consumerControl` loses the types an `except` spares of that control. */
function permanentSubtypeSurvives(subtype: string, notType: readonly string[] | undefined, notSubtype?: readonly string[], except?: readonly Partial<SubjectFilter>[], consumerControl?: SubjectFilter["control"]): boolean {
  if ((notSubtype ?? []).some((x) => x.toLowerCase() === subtype.toLowerCase())) return false;
  const types = SUBTYPE_TYPES[subtype.toLowerCase()];
  if (types === undefined) return false;
  const out = (notType ?? []).map((t) => t.toLowerCase());
  for (const x of except ?? []) {
    const spare = spareOf(x);
    if (spare === undefined) return false;
    // Historic is artifact, legendary or Saga (CR 700.6): a subtype of artifacts or the Saga subtype is spared whole; a legendary member of another subtype is not the subtype.
    if ("historic" in spare) { out.push("artifact"); if (subtype.toLowerCase() === "saga") return false; }
    else if (consumerControl === "you") out.push(...[spare.type].flat().map((t) => t.toLowerCase()));
  }
  return types.some((t) => t !== "instant" && t !== "sorcery" && !out.includes(t));
}

/** A CLASS PRODUCER CAN BE AN OBJECT OF ALL THE TYPES A CONJUNCTION DEMANDS (#1577). "Destroy target artifact" (Shatter, Shower of Arrows) can destroy an artifact creature, so it feeds "whenever an artifact creature dies" (Dross Scorpion), and "destroy target creature"
 *  can destroy one too. A producer EVENT, a class with a scope (target / all / each) that is not itself a conjunction, satisfies the consumer's `allTypes` when its types meet the conjunction and its `notType` excludes none of it. A printed type line (no scope: a card's
 *  own characteristics) stays strict, as does a producer conjunction and a producer that names a subtype ("destroy all Auras" is never a creature; "return Human creature cards" is a guess). The merged "artifact, enchantment, or creature with flying" filter used to pass only because its type list held both words.
 *  CEILING: any one shared type is taken as enough for the rest to be possible; a subtype that rules a type out (a Spirit is never an artifact) is not consulted. */
function classCanBeAll(producer: SubjectFilter, all: readonly string[], has: ReadonlySet<string>): boolean {
  if (producer.scope === undefined || producer.scope === null || (producer.allTypes?.length ?? 0) > 0 || arr(producer.subtype).length > 0) return false;
  if (!all.some((t) => has.has(t.toLowerCase()))) return false;
  const out = (producer.notType ?? []).map((t) => t.toLowerCase());
  return !all.some((t) => out.includes(t.toLowerCase()));
}

/** AN EDICT ON EVERYONE (#1579, owner ruling 2026-11-09): "each player sacrifices a creature" (Innocent Blood, Fleshbag Marauder) is stored with no scope, "each player sacrifices two / X creatures" (Barter in Blood, Pox, Meathook Massacre II) as `counted`, "each opponent" as control opp; derive marks them `edictAll`. A
 *  "target player / opponent" edict carries `edict: true` (it can be aimed at one player) and is not one; nor is a sacrifice of your own (control you). Read on a sacrifice or dies producer only (edges.ts eventMatches). */
export function isEveryoneEdict(s: SubjectFilter): boolean {
  return s.edictAll === true && s.edict !== true && s.control !== "you" && s.self !== true && s.type !== undefined;
}

/** A MASS PRODUCER NOT RESTRICTED TO NONTOKENS CAN BE A TOKEN (#1579 part 3, owner ruling 2026-11-09). Only scope all / each qualifies (a wipe, "for each Spirit, return it", an edict on everyone); a single target does not. Refused: a nontoken class, a class read
 *  outside the battlefield, a land-only class (Ravages of War, Gush), every `selection` but all-but (a pile: Expose the Culprit; a numbered pick: counted; a vote: Vault 11; the Auras attached to a creature: Treefolk Mystic) and a named class (Sheltered Valley). */
function massCouldBeToken(p: SubjectFilter, h: Hierarchy, edict = false): boolean {
  if (p.token !== null && p.token !== undefined) return false;
  if (p.edict === true) return false;
  if (edict ? !isEveryoneEdict(p) : p.scope !== "all" && p.scope !== "each") return false;
  if (p.zone !== undefined && p.zone !== "battlefield") return false;
  if (p.fromZone !== undefined && p.fromZone !== "battlefield") return false;
  if ((p.selection !== undefined && p.selection !== "all-but" && !(edict && p.selection === "counted")) || p.named !== undefined) return false;
  const types = expandTypes(arr(p.type), arr(p.subtype), h);
  return !(types.size > 0 && [...types].every((x) => x === "land"));
}

/** `massRemoval`: the caller compares a REMOVAL event (the consumer hears a creature die / leave / be exiled / sacrificed). Only then does a mass class that does not say nontoken meet a token demand (#1579 part 3); an "enters" event never does, since a mass "put all permanent cards onto the battlefield" puts cards, not tokens. */
export function subjectMatches(producer: SubjectFilter, consumer: SubjectFilter, h: Hierarchy, massRemoval: boolean | "edict" = false): boolean {
  // A DISJUNCTION: satisfied by any branch, with the shared fields outside still binding. Checked
  // first so the outer subject is tested without its branches, then each branch on its own.
  if (consumer.anyOf !== undefined && consumer.anyOf.length > 0) {
    const { anyOf, ...shared } = consumer;
    // Shared fields are merged INTO each branch rather than checked separately: a branch carries
    // only its type/subtype, and an absent `control` is not a wildcard here — it would fail the
    // equality check below against a producer that states one.
    return anyOf.some((b) => subjectMatches(producer, { ...shared, ...b }, h, massRemoval));
  }
  // AND ON THE PRODUCER SIDE (recall v6 #125, 2026-09-10): an emit over "another creature or a
  // Treasure" has no outer type, and an untyped producer fails every typed demand. Any branch
  // satisfying the consumer is a supply, with the shared fields binding each.
  if (producer.anyOf !== undefined && producer.anyOf.length > 0) {
    const { anyOf, ...shared } = producer;
    return anyOf.some((b) => subjectMatches({ ...shared, ...b }, consumer, h, massRemoval));
  }
  // RELATIONS NO PRODUCER STATES (#896): what a spell targets (stated on a spell's cast and checked
  // in `eventMatches` since #713, which removes it before asking here), whose ability it is, what it shares
  // with another object, what happened to it this turn, a name relation. A demand nothing can check
  // claims nothing -- here, so a branch of an `anyOf` carrying one is refused too.
  if (consumer.targets !== undefined || consumer.abilityOf !== undefined || consumer.shares !== undefined
    || consumer.history?.length || consumer.nameRelation !== undefined || consumer.combatWith !== undefined || consumer.condition !== undefined || consumer.printedIn !== undefined
    || consumer.relation !== undefined || consumer.ref === "sentence") return false;
  // "a card not on the battlefield": a producer with no zone is on the battlefield.
  if (consumer.notZone === "battlefield" && producer.zone === undefined) return false;
  // "from anywhere other than your hand": an unstated origin is the hand (a card's own cast).
  // ...YOUR hand: a card another player owns is never in it (CR 400.3: an object that would go to a hand other than its owner's goes to its owner's), so a cast of an opponent's card (`owner: "opp"`), out of that
  // opponent's hand (Extract Brain, Mindleech Mass) or with no origin stated, is from somewhere other than your hand (#1596: Osgood, Operation Double's Paradox).
  // ...and so is a cast COPY of an opponent's card (`copyOf.owner: "opp"`, #1608): the copy is created in the zone the copied card is in (CR 707.12), an opponent's hand or graveyard, or exile (Reversal of Fortune).
  const theirCard = consumer.notFromZone === "hand" && (producer.owner === "opp" || producer.copyOf?.owner === "opp");
  if (consumer.notFromZone !== undefined && !theirCard && (producer.fromZone ?? "hand") === consumer.notFromZone) return false;
  // A TOKEN IS OWNED BY WHOEVER MADE IT, the player who controls it (#1831): "a creature YOU OWN but don't control" (Jon Irenicus, Shattered One) is never an opponent's token. A producer that states no owner and is a token takes its controller's; a card's owner is not read off its control (it may be yours, taken).
  if ((consumer.owner === "you" || consumer.owner === "opp") && producer.token === true && producer.owner === undefined && (producer.control === "you" || producer.control === "opp") && producer.control !== consumer.owner) return false;
  // A PLAYER BRANCH ("target player or planeswalker"): met by a player-shaped producer, one that
  // names no type and no subtype.
  if (consumer.player === true && (producer.type !== undefined || producer.subtype !== undefined || producer.anyOf !== undefined)) return false;
  // EXCLUSIONS ("all creatures except for Merfolk"): a producer that matches one fails.
  if (consumer.except?.some((x) => subjectMatches(producer, { control: "any", token: null, ...x }, h, massRemoval))) return false;
  // STATUSES and designations (face-down, enchanted, goaded, kicked ...): only a producer whose text
  // states them supplies them, as with `modified`; a negated one fails a producer that states it.
  if (consumer.status?.length && !consumer.status.every((x) => producer.status?.includes(x))) return false;
  if (consumer.notStatus?.some((x) => producer.status?.includes(x) || producer.combat === x)) return false;
  if (consumer.notNamed !== undefined && consumer.notNamed.toLowerCase() === (producer.named ?? "").toLowerCase()) return false;
  // A NAME THE DECK HOLDS ONCE (CR 903.5b): a printed card, not a token and not one of the
  // any-number family.
  if (consumer.uniqueName === true && (producer.token !== false || producer.multiples === true)) return false;
  // "Historic" is artifact, legendary or Saga -- a printed fact the matcher stamps on the producer
  // from its type line. Opt-in like every other field: a consumer that does not ask is unaffected,
  // and a consumer that DOES ask is satisfied only by a card that is one.
  if (consumer.historic === true && producer.historic !== true && !impliesHistoric(producer)) return false;
  // CR 700.12. An outlaw is five creature types wearing one noun, so this reads off the type line
  // exactly as `historic` does — `isOutlaw` in implied.ts stamps the producer side.
  if (consumer.outlaw === true && producer.outlaw !== true) return false;
  // CR 722.3d: "whenever you cast a prepared spell" is satisfied only by a prepare spell's copy.
  if (consumer.prepared === true && producer.prepared !== true) return false;
  // CR 700.9. A BOARD STATE, so the only producer that can state it is one whose printed text says
  // it arrives modified — a permanent that enters with counters on itself. Everything else fails,
  // which UNDER-claims deliberately: "whenever a modified creature you control deals combat damage"
  // is false about an unmodified creature, and a missing answer beats a wrong one.
  if (consumer.modified === true && producer.modified !== true) return false;
  // A COMBAT STATE, the same class: only a producer whose printed text names an attacking or a
  // blocking creature can supply one. "Whenever an attacking creature dies" (Kardur) is false about
  // a creature that died to a sorcery-speed edict, and under-claiming to 0 is the right answer.
  // "attacking or blocking" (`in-combat`) is met by a producer stating either state.
  if (consumer.combat !== undefined && producer.combat !== consumer.combat
    && !(consumer.combat === "in-combat" && producer.combat !== undefined)) return false;
  // TAPPED IS A STATE EVERY PERMANENT REACHES (#896 task 3): attacking taps a creature, an untap step
  // untaps it, so "tapped creatures you control get +1/+0" (Sword of the Paruns, Augusta) reaches every
  // creature, as `combat` does. Required only where the producer states the opposite.
  if (consumer.tapped !== undefined && producer.tapped !== undefined && producer.tapped !== consumer.tapped) return false;
  // Same shape as historic: a legendary-matters anthem reaches only legendary permanents.
  if (consumer.legendary === true && producer.legendary !== true) return false;
  // ...and the negations, "nonlegendary" and "nonbasic": the printed supertype fails them. A producer
  // that states neither is taken as without, as an absent keyword list is.
  if (consumer.legendary === false && producer.legendary === true) return false;
  if (consumer.basic === false && producer.basic === true) return false;
  if (consumer.snow === true && producer.snow !== true) return false;
  if (consumer.snow === false && producer.snow === true) return false;
  // A DECK fact, not a printed one — see commander.ts. Same asymmetry as the two supertypes above:
  // a consumer that does not ask is unaffected, one that does is satisfied only by a designated
  // commander. Kediss, Emberclaw Familiar is why: its "a commander you control" derived untyped and
  // matched anything its controller had.
  if (consumer.commander === true && producer.commander !== true) return false;
  // A SHARED TYPE THE DECK NEVER RESOLVED MATCHES NOTHING (#559): on a card page there is no
  // commander to share a type with, and "any creature" was the wrong answer it used to give.
  if (sharedTypeRefuses(producer, consumer)) return false;
  // And the second supertype. This one matters most where the emit is the FILTER (the authored-emit
  // identity check in edges.ts): "search for a basic land card" was satisfied by every nonbasic land.
  if (consumer.basic === true && producer.basic !== true) return false;
  // A CARD NAME. Same asymmetry as every qualifier above: a consumer that does not ask is unaffected,
  // one that DOES ask is satisfied only by the card bearing that name. Compared lowercased, because
  // the demand is parsed from lowercased clause text while the supply is the printed name.
  if (consumer.named !== undefined
    && consumer.named.toLowerCase() !== (producer.named ?? "").toLowerCase()) return false;
  // Printed keyword abilities, ALL of them — "creatures you control with flying". Not a type, so no
  // other field could hold it and the narrowing used to vanish: Favorable Winds anthemed every
  // creature. The producer side is its printed `keywords` array, stamped by `characteristicsSubject`
  // and `selfSubject`, so a Bird token with flying satisfies it and a Llanowar Elf does not.
  if (consumer.keyword !== undefined && consumer.keyword.length > 0) {
    const has = new Set(arr(producer.keyword).map((k) => k.toLowerCase()));
    if (!consumer.keyword.every((k) => has.has(k.toLowerCase()))) return false;
  }
  // And the negation — "a creature you control WITHOUT flying". An absent producer keyword list
  // satisfies it: printed keywords arrive free on every card, so "none recorded" really is "has
  // none". Luminous Broodmoth returns what dies, and a flying creature is not what it returns.
  if (consumer.notKeyword !== undefined && consumer.notKeyword.length > 0) {
    const has = new Set(arr(producer.keyword).map((k) => k.toLowerCase()));
    if (consumer.notKeyword.some((k) => has.has(k.toLowerCase()))) return false;
  }
  // control: equal, or `any` on either side.
  if (consumer.control !== "any" && producer.control !== "any" && consumer.control !== producer.control) {
    return false;
  }
  // token tri-state, ASYMMETRIC on purpose.
  //
  // A consumer demanding token:true is a token-matters payoff, and `null` on the producer means
  // UNSPECIFIED, not "yes". Imskir Iron-Eater's "Sacrifice an artifact" emits token:null, and
  // reading that as a wildcard made sacrificing a Sol Ring satisfy Nadier's Nightblade's "whenever
  // a TOKEN you control leaves the battlefield". Demand a real token.
  //
  // The other direction stays a wildcard: token:false means "nontoken", which nearly every
  // permanent already is, and treating it as a condition once let 14 triggers draw edges from the
  // whole creature pool.
  // A MASS PRODUCER (scope all / each) that does not say nontoken can be a token (#1579 part 3, owner 2026-11-09): "For each Spirit, return it" (Cut the Tethers) feeds Nadier's Nightblade's "a token you control leaves", "destroy all creatures" feeds Grismold.
  // A single target does not, nor a nontoken, a land-only, a pile or a counted class, nor an ENTERS event (`massRemoval`).
  // CEILING: a mass class is taken to hold a token whenever the card does not say nontoken, with no check that the deck makes one. An "except for" list drops its spared TYPES ("except for artifacts, lands, and Phyrexians": Elesh Norn's back face; Scourglass), so an artifact token (Munitions) is swept wrongly, and a meld's "exile them" (Graf Rats) is stored as a mass. Measured over the 76 cards with a token trigger x the whole corpus: +4,245 pair keys (3,355 mass, 890 edicts on everyone), 38 of 40 mass gains and 40 of 40 edict gains read at an even stride true.
  if (consumer.token === true && producer.token !== true && !(massRemoval && massCouldBeToken(producer, h, massRemoval === "edict"))) return false;
  if (consumer.token !== null && producer.token !== null && consumer.token !== producer.token) {
    return false;
  }
  // counter / zone: if the consumer names one, the producer must equal it.
  if (consumer.counter !== undefined && consumer.counter !== producer.counter) return false;
  if (consumer.hasCounter === true && producer.counter === undefined && producer.hasCounter !== true) return false;
  if (consumer.hasCounter === false && (producer.counter !== undefined || producer.hasCounter === true)) return false;
  if (consumer.zone !== undefined && consumer.zone !== producer.zone) return false;
  // colours: an INTERSECTION, not an equality, because both sides are OR-lists — a Dimir card
  // satisfies "blue spells", and a filter naming two colours accepts a card in either. Unset on
  // the consumer means the filter says nothing about colour and every card passes; a producer with
  // no colours at all (a land, a colourless artifact) satisfies no coloured filter, which is the
  // correct reading of "blue permanent spells".
  const wanted = consumer.colors ?? [];
  if (wanted.length > 0) {
    const has = new Set(producer.colors ?? []);
    // COLORLESS is spelled differently on the two sides: a colourless card carries `colors: []`
    // (Scryfall gives it none), while a filter saying "colorless spell" parses to ["C"]. An
    // intersection of those is empty, so Echoes of Eternity's "whenever you cast a colorless spell"
    // matched nothing at all. C is satisfied by having NO colour, and by nothing else. 83 corpus
    // subjects demand it. A producer parsed from a filter ("target colorless creature", Ruins of
    // Oran-Rief) spells it ["C"] as well, and that is colourless too.
    // ...UNLESS THE PRODUCER SAYS IT HAS A COLOUR WITHOUT NAMING IT (#1612): a cast of "a card of that color" (`colorCount: colored`, Sanar, Innovative First-Year) or of "monocolored cards" (`mono`, Emergent Ultimatum)
    // records no colour list, and an empty list read as colourless: both met Forsaken Monument's "whenever you cast a colorless spell". Every `colorCount` value counts at least one colour.
    // CEILING: the mirror (a producer known to be colourless against a coloured demand) needs no line: `colorCount` has no colourless value, and a producer with no colour already fails a coloured demand below.
    const statesAColour = producer.colorCount !== undefined && !has.has("C");
    const satisfied = (wanted.includes("C") && !statesAColour && (has.size === 0 || has.has("C")))
      || wanted.some((c) => c !== "C" && has.has(c));
    if (!satisfied) return false;
  }
  // NEGATED colours ("nonblack"): a producer with any of them fails. No recorded colours abstains,
  // the `notKeyword` rule, because a parsed producer ("target creature") never states them.
  if (consumer.notColors?.length && producer.colors?.some((c) => consumer.notColors!.includes(c))) return false;
  // Multicolored / monocolored count the five colours; an unrecorded producer fails, since the
  // demand is positive and a guess would be a wrong answer.
  if (consumer.colorCount !== undefined) {
    const n = (producer.colors ?? []).filter((c) => c !== "C").length;
    const ok = { multi: n >= 2, mono: n === 1, all: n === 5, "exactly-two": n === 2, colored: n >= 1 }[consumer.colorCount];
    if (producer.colors === undefined || !ok) return false;
  }
  // A CHOSEN COLOUR no deck has resolved (#1360) is still one of the five colours: a colourless producer is never in it. An
  // unrecorded producer abstains, as the colour filters above do.
  if (consumer.chosenColor === true && producer.colors !== undefined && producer.colors.filter((c) => c !== "C").length === 0) return false;
  if (consumer.allColors?.length && !consumer.allColors.every((x) => producer.colors?.includes(x))) return false;
  // type: expand both sides' type tokens (concrete, pseudo, or subtype-implied) to concrete
  // card-type sets and require they intersect. Reduces to exact/subtype-implied matching for
  // concrete types; lets pseudo-types (permanent/spell/noncreature/nonland) match their members.
  if (producer.except !== undefined && producer.except.length > 0 && sparedWhole(producer.except, consumer)) return false;
  const consumerTypes = arr(consumer.type);
  if (consumerTypes.length > 0) {
    const consumerSet = expandTypes(consumerTypes, [], h);
    const producerSet = expandTypes(arr(producer.type), arr(producer.subtype), h);
    let ok = false;
    for (const t of consumerSet) {
      if (producerSet.has(t)) { ok = true; break; }
    }
    if (!ok) return false;
  }
  // ...and then the EXCLUSION, which the positive list cannot express. "Noncreature spell" resolves
  // to six types INCLUDING artifact, and an artifact creature spell carries both, so intersection
  // alone matched a card the text plainly excludes -- Valley Floodcaller does not trigger on casting
  // Solemn Simulacrum. The positive list says what MAY satisfy the subject; `notType` says what may
  // not, and both have to be tested.
  //
  // Abstains when the producer's own type is an UMBRELLA ("a spell", "a permanent"): we genuinely do
  // not know whether the thing cast was a creature, and rejecting on a guess would delete real edges
  // (Bolas's Citadel casts "a spell"). Supertypes in a type line are not umbrellas -- "Legendary
  // Artifact Creature" is fully known -- so they must not trigger the abstention.
  // A CONJUNCTION the type array cannot express: "artifact creature" demands both, while
  // `type: ["creature","artifact"]` means either. Strict rather than abstaining, unlike `notType`
  // below: the producer side of a static edge is `characteristicsSubject`, built from a printed type
  // line and therefore always concrete, so there is no unknowable case to protect.
  const all = consumer.allTypes ?? [];
  if (all.length > 0) {
    const has = expandTypes(arr(producer.type), arr(producer.subtype), h);
    if (!all.every((t) => has.has(t.toLowerCase())) && !classCanBeAll(producer, all, has)) return false;
  }
  // A NEGATED SUBTYPE, the same test one rung down the type line. No abstention clause is needed:
  // unlike a card type, a subtype is never expressed by an umbrella — "a spell" says nothing about
  // Dragons either way, and a producer that lists no subtype simply cannot carry a negated one.
  // HOW THE OBJECT ARRIVED — the one intervening-if shape that is a property of the EVENT and so
  // narrows the producer instead of needing to be evaluated (owner's framing, 2026-08-20).
  //
  // Inferred rather than stamped: a TOKEN was never cast, and an entry FROM A STATED ZONE (put or
  // returned from a graveyard, exile, library or hand) was put there rather than cast. A card's own
  // implied entry is the cast, and carries neither mark. 644 of 748 derived `enters` emits qualify,
  // so this refuses the ordinary cast entry and keeps every blink, token and reanimation.
  if (consumer.notCast === true
    && !(producer.token === true || producer.fromZone !== undefined)) return false;
  if (consumer.entersTapped === true && producer.entersTapped !== true) return false;
  const negatedSubtypes = consumer.notSubtype ?? [];
  if (negatedSubtypes.length > 0) {
    const subs = arr(producer.subtype).map((x) => x.toLowerCase());
    if (negatedSubtypes.some((t) => subs.includes(t.toLowerCase()))) return false;
  }
  const negated = consumer.notType ?? [];
  if (negated.length > 0) {
    const producerTokens = arr(producer.type);
    const unknowable = producerTokens.some((t) => PSEUDO_TYPE_SETS[t.toLowerCase()] !== undefined);
    if (!unknowable) {
      const excluded = (tokens: string[]): boolean => {
        const has = expandTypes(tokens, arr(producer.subtype), h);
        return negated.some((t) => has.has(t.toLowerCase()));
      };
      // THE PRODUCER'S LIST IS AN OR UNLESS DERIVE MARKED IT AN AND (#1385). `allTypes` is the conjunction: a printed
      // "Artifact Creature" (`printedAllTypes`), a copy token that gained a type (Urza, Prince of Kroog), "artifact creature
      // token". It is refused when ANY of its types is excluded. Every other multi-type list is alternatives -- "sacrifice an
      // artifact or creature" (Reactor Raid), "target nonland permanent" (Stroke of Midnight), "a copy of target artifact or
      // creature" (Stolen Identity) -- and is refused only when EVERY alternative is excluded: a noncreature artifact is a
      // legal sacrifice, so Jaws hears Reactor Raid. A single type is its own list and is refused when excluded.
      // CEILING: an unmarked conjunction reads as an OR, which admits a false edge against a negating consumer. Derive marks the conjunctions it can see
      // and the matcher stamps every printed type line it builds (`printedAllTypes`: selfSubject, selfLeavesTypes, selfFillTypes, faceClass,
      // characteristicsSubject). An independent hunt (22,711 unmarked multi-type producer events x 592 notType consumers, this rule vs the strict one on
      // the same tags) added 4,600 pairs, removed none; every family was a real OR restored except Mirror Match's swept [creature, planeswalker] and Ultimate
      // Magic: Meteor's `control: any`, both fixed in derive. What can still slip through is a list that is a SWEEP of type words rather than alternatives
      // and that derive does not mark: Rise and Shine's counter-added `[creature, artifact]` ("each artifact that became a creature", no consumer reads
      // it), Goblin Kaboomist's "Land Mine" token name `[artifact, land]`, and the "becomes an artifact creature" results (Earthrumbler, Suit Up). None
      // formed an edge in the probes; a new one would be a false edge, not a missing one.
      const andList = (producer.allTypes?.length ?? 0) > 0;
      if (producerTokens.length > 1 && !andList ? producerTokens.every((t) => excluded([t])) : excluded(producerTokens)) return false;
    }
  }
  // subtype: an array on the consumer means OR — at least one named subtype must be a
  // producer subtype (exact, case-insensitive).
  const consumerSubtypes = arr(consumer.subtype);
  if (consumerSubtypes.length > 0) {
    const ok = consumerSubtypes.some((cs) =>
      arr(producer.subtype).some((ps) => ps.toLowerCase() === cs.toLowerCase())
      || (sweepsEveryPermanent(consumer.self === true ? ownTrigger(producer) : producer) && permanentSubtypeSurvives(cs, producer.notType, producer.notSubtype, producer.except, consumer.control)),
    );
    if (!ok) return false;
  }
  // stats: every predicate the consumer sets must hold against the producer's concrete stats
  // (missing producer stat → 0, per the non-numeric rule).
  if (consumer.stats && consumer.stats.length > 0) {
    const s = { power: producer.power ?? 0, toughness: producer.toughness ?? 0, manaValue: producer.manaValue ?? 0 };
    // PARITY OF AN UNKNOWN MANA VALUE IS UNKNOWN, not the parity of 0: All Is Dust's sacrificed
    // permanents are a class holding both, and "missing -> 0" failed every odd demand (#713,
    // Desecrate Reality's adamant return).
    const unknownParity = (p: StatPredicate) => (p.op === "odd" || p.op === "even") && producer.manaValue === undefined;
    if (!consumer.stats.every((p) => unknownParity(p) || evalStatPredicate(p, s))) return false;
  }
  return true;
}

/** Match a graveyard-fill producer event against a graveyard consumer (an enters@graveyard
 *  trigger, or a graveyard-recursion effect subject). Like subjectMatches, but an UNTYPED fill
 *  (a generic mill/discard with no type and no subtype) is a wildcard on type/subtype because the
 *  filled cards' types are unknown; control/token/zone stay strict. */
/** The #559 guards, shared by `subjectMatches` and the two untyped fast paths below, which skip it. */
function sharedTypeRefuses(producer: SubjectFilter, consumer: SubjectFilter): boolean {
  return consumer.sharesTypeWith !== undefined || (consumer.notCommander === true && producer.commander === true);
}

/** A subject that names NO class: no type, no subtype, and no `anyOf` alternative with either (#1577). "Destroy target artifact, enchantment, or creature with flying" has no top-level type and three typed alternatives; read as untyped, a graveyard fill wildcarded every
 *  recursion demand (Atraxa's Fall "puts cards into the graveyard that Mysterious Stranger can bring back": an instant). */
function namesNoClass(s: SubjectFilter): boolean {
  return arr(s.type).length === 0 && arr(s.subtype).length === 0 && !(s.anyOf ?? []).some((b) => arr(b.type).length > 0 || arr(b.subtype).length > 0);
}

/** Keywords the corpus prints on NO creature card (every card with the keyword, 2026-11-21: "creature" absent from each type line): Awaken 15 cards, Entwine 33, Overload 27, Escalate, Strive, Cipher, Casualty, Epic and so on. A chosen creature cannot carry
 *  one, so a recursion that asks for it ("target card with awaken": Halimar Tidecaller) is outside a creature fill's class. The CR keyword abilities only; the Un-set and Universes Beyond one-offs are not listed.
 *  CEILING: a hand-kept list, not read from the corpus at run time; a keyword printed on creatures later, or a new spell-only one, is judged as a creature keyword until it is added. */
const NONCREATURE_KEYWORDS: ReadonlySet<string> = new Set([
  "entwine", "awaken", "spree", "compleated", "harmonize", "overload", "station", "aftermath", "fuse", "living weapon", "conspire", "retrace", "cleave", "hidden agenda", "double agenda", "demonstrate",
  "read ahead", "casualty", "epic", "cipher", "strive", "escalate", "umbra armor", "gravestorm", "jump-start", "fortify", "undaunted", "tiered", "solved", "job select", "for mirrodin!",
]);
const BASIC_LAND_TYPES = ["plains", "island", "swamp", "mountain", "forest"];
const PERMANENT_TYPES = ["creature", "artifact", "enchantment", "land", "planeswalker", "battle"];

/** A CHOSEN FILL MEETS EVERY NARROWING INSIDE ITS CLASS (#1726). A tutor put into a graveyard ("search your library for up to three creature cards, put them into your graveyard": Buried Alive, Jarad's Orders, Fork in the Road, Realms
 *  Uncharted) is a card the player PICKED, so any card of its class can be the one: a Lhurgoyf, a legendary creature, a mana value 1, a creature with infect, a green card. The untyped Entomb already meets all of them (`graveyardFillMatches`
 *  wildcards a fill that names no class); this gives the typed fill the same reach INSIDE its class and no further. Subtype, colour, mana value, keyword, legendary/historic/snow/basic and "different names" are dropped from the demand when the
 *  class can carry them; a demand outside the class still goes to `subjectMatches` and fails.
 *  What marks the fill chosen is `fromZone: library` on a non-self `enters-graveyard` (derive stamps it on every searched put): a mill is a `mill` verb, and `impliedGraveyardEvents` gives it no origin on the subject and no type.
 *  A SECOND TYPE beside a creature fill's own (#1731): a bare "artifact card" / "enchantment card" demand (Ultron's Auxiliary, Trading Post) is met by a chosen creature only if the deck holds a creature of that type, so it is reached
 *  only for a type in `coTypes` (`creatureCoTypes`, per deck); with none given (a card page, the compass) it is not reached, since reading it for every creature fill was 52% of each fill's gains (107 of 316 consumers for Buried Alive, 2026-11-21).
 *  CEILING: a fill that already names a subtype keeps strict subtype matching (a chosen Spirit is not offered to a Zombie demand); a subtype of a type beside the fill's (an Equipment for a creature fill) is not reached; a land fill's colour and
 *  mana value demands stay strict; keywords are reached only on a creature class; a land is never offered to a creature or artifact demand (Dryad Arbor, the artifact lands). */
function chosenFillMatches(producer: SubjectFilter, consumer: SubjectFilter, h: Hierarchy, coTypes?: readonly string[]): boolean {
  // "this card" is the card itself, which another card's fill is not
  if (consumer.self === true) return subjectMatches(producer, consumer, h);
  if (consumer.anyOf !== undefined && consumer.anyOf.length > 0) {
    const { anyOf, ...shared } = consumer;
    return anyOf.some((b) => chosenFillMatches(producer, { ...shared, ...b }, h, coTypes));
  }
  // A FILL THAT NAMES A SUBTYPE IS THAT SUBTYPE'S TYPE: Scion's "Dragon permanent card" is a creature (SUBTYPE_TYPES), not the permanent umbrella that includes a land
  const named = arr(producer.subtype).flatMap((st) => SUBTYPE_TYPES[st.toLowerCase()] ?? []);
  const cls = named.length > 0 ? new Set(named) : expandTypes(arr(producer.type), arr(producer.subtype), h);
  const landOnly = cls.has("land") && !cls.has("creature");
  const c: SubjectFilter = { ...consumer };
  const p: SubjectFilter = { ...producer };
  if (named.length > 0) p.type = [...cls];
  // a recursion of "different names" is a count across the cards it returns, not a card property; "the same name as" names a card the fill is not
  if (c.nameRelation === "different") delete c.nameRelation;
  if (!landOnly) { delete c.colors; delete c.colorCount; delete c.allColors; delete c.chosenColor; delete c.stats; }
  if (cls.has("creature")) {
    if (!arr(c.keyword).some((k) => NONCREATURE_KEYWORDS.has(k.toLowerCase()))) delete c.keyword;
    delete c.outlaw;
  }
  // a BASIC land is never legendary or historic and holds only the five basic land types; it can be snow
  if (PERMANENT_TYPES.some((t) => cls.has(t))) {
    if (c.legendary === true && producer.basic !== true) delete c.legendary;
    if (c.historic === true && producer.basic !== true) delete c.historic;
    if (c.snow === true) delete c.snow;
  }
  if (cls.has("land") && c.basic === true) delete c.basic;
  // a subtype of the fill's own type: the chosen card can be one
  if (arr(c.subtype).length > 0 && arr(producer.subtype).length === 0) {
    const reachable = arr(c.subtype).filter((st) => (SUBTYPE_TYPES[st.toLowerCase()] ?? []).some((t) => cls.has(t)) && (producer.basic !== true || BASIC_LAND_TYPES.includes(st.toLowerCase())));
    if (reachable.length > 0) p.subtype = reachable;
  }
  if (subjectMatches(p, c, h)) return true;
  // the chosen creature may also be an artifact / enchantment / land card the deck holds: a bare demand for that type alone (no subtype: an Equipment is not reached) is met as that type
  const own = arr(c.type);
  if (coTypes === undefined || !cls.has("creature") || named.length > 0 || arr(producer.subtype).length > 0 || own.length !== 1 || arr(c.subtype).length > 0 || !coTypes.includes(own[0]!.toLowerCase())
    // ...and the card stays a creature: a NONCREATURE artifact demand (Salvaging Station: "target noncreature artifact card") is never a chosen creature (#1731 review)
    || (c.notType ?? []).some((t) => t.toLowerCase() === "creature")) return false;
  return subjectMatches({ ...p, type: [own[0]!] }, c, h);
}

export function graveyardFillMatches(producer: SubjectFilter, consumer: SubjectFilter, h: Hierarchy, coTypes?: readonly string[]): boolean {
  const untyped = namesNoClass(producer);
  if (!untyped) return producer.fromZone === "library" && producer.self !== true ? chosenFillMatches(producer, consumer, h, coTypes) : subjectMatches(producer, consumer, h);
  if (sharedTypeRefuses(producer, consumer)) return false;
  if (consumer.control !== "any" && producer.control !== "any" && consumer.control !== producer.control) return false;
  if (consumer.token !== null && producer.token !== null && consumer.token !== producer.token) return false;
  if (consumer.zone !== undefined && consumer.zone !== producer.zone) return false;
  return true;
}

/** Match a counter-added producer event against a counter-matters consumer trigger. An UNTYPED
 *  counter-added (no type, no subtype, no counter kind — the board-state-dependent counter a
 *  proliferate adds) wildcards type/subtype/counter because the kind is unknown; control/token
 *  stay strict. A counter-TYPED producer (a normal counter placer) delegates to subjectMatches so
 *  its kind must match. */
/** Counters that sit on a PLAYER, never on a permanent: energy (CR 107.14), ticket (107.17), poison (122.1f), rad
 *  (122.1i) and experience. */
const PLAYER_COUNTERS: ReadonlySet<string> = new Set(["energy", "experience", "poison", "rad", "ticket"]);

/** A TARGET REACHES ANY PERMANENT OF ITS STATED TYPE (#1421): "put a +1/+1 counter on target creature" can land on a Goblin, so it satisfies "a Goblin you control with a counter"
 *  (The Great Goblin). Only for `scope: "target"` (or a mass at a targeted player's board), and only the SUBTYPE narrowing the producer leaves unstated is dropped, and only when that subtype can be of the producer's type
 *  (the hierarchy says goblin is a creature). A type the producer cannot be still refuses.
 *  CEILING: a type the producer does not state ("target creature" may be an artifact creature: Iron Spider's "artifacts you control") is not reached; supertype/colour narrowings likewise. */
function targetReachesSubtype(producer: SubjectFilter, consumer: SubjectFilter, h: Hierarchy): boolean {
  // ...AND SO DOES A MASS AT A TARGETED PLAYER'S BOARD (`targetPlayer`, #1266: "a +1/+1 counter on each creature target player controls" was scope `target` before derive 522 and kept this reach).
  if ((producer.scope !== "target" && producer.targetPlayer !== true) || arr(producer.type).length === 0 || arr(producer.subtype).length > 0) return false;
  if (consumer.anyOf?.length) {
    const { anyOf, ...shared } = consumer;
    return anyOf.some((b) => counterAddMatches(producer, { ...shared, ...b }, h));
  }
  const subs = arr(consumer.subtype);
  if (subs.length === 0) return false;
  const ptypes = arr(producer.type).map((t) => t.toLowerCase());
  // The CR's own assignment of subtype to type (`SUBTYPE_TYPES`), NOT the scraped hierarchy: that is a union over type lines (saga lists creature, from one Enchantment Creature - Saga), so creature -> Saga passed it (Sigurd).
  const reachable = subs.filter((st) => (SUBTYPE_TYPES[st.toLowerCase()] ?? []).some((t) => ptypes.includes(t)));
  if (reachable.length === 0) return false;
  return subjectMatches({ ...producer, subtype: reachable }, consumer, h);
}

export function counterAddMatches(producer: SubjectFilter, consumer: SubjectFilter, h: Hierarchy): boolean {
  // A COUNTER ON A CARD IN EXILE is on no battlefield permanent (#1523: Rayami's blood counter on an exiled creature card): a demand that names no zone is a battlefield one.
  if (producer.zone === "exile" && consumer.zone === undefined) return false;
  // A kind MISMATCH is real information on either path: a +1/+1 placer is not a poison enabler.
  if (consumer.counter !== undefined && producer.counter !== undefined
    && consumer.counter !== producer.counter) return false;
  // A PLAYER'S COUNTER IS NEVER ON A PERMANENT (#1526). An energy, experience, poison, rad or ticket emit goes on a player, so it never feeds a demand that names a creature or permanent to receive it
  // (Generous Patron's "a creature you don't control"): 93 such producers fed three payoffs 279 false reasons through the untyped wildcard below. A demand with no recipient type ("a permanent or player":
  // All Will Be One, Vorinclex) and a proliferate (which also chooses players) still take it.
  if (producer.counter !== undefined && PLAYER_COUNTERS.has(producer.counter) && consumer.counter === undefined
    && (arr(consumer.type).length > 0 || arr(consumer.subtype).length > 0)) return false;
  // ...NOR ON THE CONSUMER ITSELF (#1772): "whenever you put one or more counters on Aragorn" is `self` with no type stamped (the card is named, not typed), and the type test above let every energy producer through (13 more
  // since #1323). The consumer is a permanent, so a player's counter is never one put on it.
  if (producer.counter !== undefined && PLAYER_COUNTERS.has(producer.counter) && consumer.counter === undefined && consumer.self === true) return false;
  // A COUNTER ON A PERMANENT IS NEVER A PLAYER'S COUNTER. A kindless emit that names the permanent it
  // lands on (a card's own counters, "a counter on target creature") cannot be the energy Territorial
  // Gorger's "whenever you get one or more {E}" waits for, so the unknown-kind wildcard below must not
  // reach a player-counter demand. A proliferate stays untyped and still can (2026-09-17).
  if (consumer.counter !== undefined && PLAYER_COUNTERS.has(consumer.counter) && producer.counter === undefined
    && (producer.self === true || arr(producer.type).length > 0 || arr(producer.subtype).length > 0)) return false;
  // `counter` is deliberately NOT part of this test. An add-counter's subject is parsed from its
  // object -- "+1/+1" -- which describes the COUNTER, never the permanent receiving it, so knowing
  // the kind tells us nothing about the recipient's type. Including it flipped every counter placer
  // into the strict path it cannot satisfy, and The Great Henge stopped feeding its own +1/+1
  // payoffs the moment the kind was recorded.
  const untyped = namesNoClass(producer);
  // A KNOWN PERMANENT WITH AN UNKNOWN KIND (DERIVE 153): a self counter emit is stamped with the
  // card's own types, which puts it on the strict path -- where a consumer's `counter: "+1/+1"`
  // against a producer that recorded no kind read as a mismatch and Shelinda, Yevon Acolyte
  // stopped feeding Simic Ascendancy. The kind is compared only when BOTH sides state one (above).
  if (!untyped) {
    const strict = subjectMatches(producer, producer.counter === undefined ? { ...consumer, counter: undefined } : consumer, h);
    return strict || targetReachesSubtype(producer, producer.counter === undefined ? { ...consumer, counter: undefined } : consumer, h);
  }
  if (sharedTypeRefuses(producer, consumer)) return false;
  if (consumer.control !== "any" && producer.control !== "any" && consumer.control !== producer.control) return false;
  // A +1/+1 COUNTER WITH NO STATED RECIPIENT IS ONE YOU PUT ON YOUR OWN PERMANENT (#1522): "put a +1/+1 counter on it" (a persist or undying return, a kicker's "enters with", "her") never lands on a creature an opponent
  // controls, and the wildcard fed Generous Patron's and Kros's "a creature you don't control" and Bold Plagiarist's "an opponent puts counters" from 441 such producers (measured). Only this kind: an untyped stun, -1/-1 or shield
  // counter is aimed at an opponent's creature as often as not ("tap target creature an opponent controls and put a stun counter on it"), and a KINDLESS untyped emit (a proliferate) picks any permanent.
  // A card that also emits an opponent's `gains-control` is stamped `opp` before it gets here (`opponentOwnedCounter`, edges.ts: Jon Irenicus's counters on the creature he hands over), so it is not refused.
  // CEILING: a +1/+1 placer whose unstated recipient CAN be an opponent's creature is refused too. About 13 of the 1,323 pairs the first round refused were true, read by hand: Agitator Ant, Orzhov Advokist, Noble Heritage,
  // Oversimplify and Alexios -> Bold Plagiarist ("each player may put counters on a creature they control"); Invoke Justice and Stumpsquall Hydra ("among it and any number of commanders") -> Generous Patron and Kros;
  // Gluntch, the Bestower and Mikey & Mona -> Bold Plagiarist; arguably Unity of Purpose and Nissa's Judgment -> Generous Patron and Kros ("each of up to two target creatures", stored untyped). The theoretical tail
  // (target creature or Vehicle, named an opponent's in theory only) is Lathiel, Rhino, Willowdusk, Jared Carthalion, Agonasaur Rex, Light the Way and Nakia.
  if (producer.counter === "+1/+1" && producer.control === "any" && consumer.control === "opp") return false;
  if (consumer.token !== null && producer.token !== null && consumer.token !== producer.token) return false;
  return true;
}
