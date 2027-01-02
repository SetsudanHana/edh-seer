export const SCHEMA_VERSION = 1;

export type Control = "you" | "opp" | "any";

export const STAT_METRICS = ["power", "toughness", "mana-value"] as const;
/** `odd` / `even` take no rhs: "a spell with an odd mana value" (Soundwave, Superior Captain, #713). */
export const STAT_OPS = ["lte", "gte", "lt", "gt", "eq", "odd", "even"] as const;
export type StatMetric = (typeof STAT_METRICS)[number];
export type StatOp = (typeof STAT_OPS)[number];

/** A numeric condition on a subject's stat. Exactly one of `value` (constant rhs, e.g. power ≤ 2)
 *  or `vs` (another metric rhs, e.g. toughness ≥ power) is set -- neither for a parity op. */
export interface StatPredicate {
  metric: StatMetric;
  op: StatOp;
  value?: number;
  vs?: "power" | "toughness";
  /** THE RHS IS NOT A CONSTANT THE TEXT STATES: "mana value X or less", "power less than this
   *  creature's power", "mana value less than the result". Set by the filter grammar (#896) in place
   *  of `value`. CEILING: the matcher abstains (the predicate holds), which is what dropping the
   *  words did before; X is chosen as the spell resolves, and the other rhs need a value from
   *  outside the subject. */
  variable?: true;
  /** A SUM OVER THE CHOSEN OBJECTS, not each one's: "creatures with total power 12 or greater". Set by
   *  the filter grammar (#896). CEILING: the matcher abstains, as for `variable` -- no single object
   *  carries the sum. ("total ... N or less" bounds each object by N, and is said without it.) */
  total?: true;
}

/** A characteristic filter: what a trigger cares about, or what an effect targets/produces. */
/** See `SubjectFilter.relation`. */
export type SubjectRelation =
  | { kind: "would-destroy"; what: Partial<SubjectFilter> }
  | { kind: "could-enchant"; with: "ref" }
  | { kind: "targeted-by"; by: Partial<SubjectFilter>; negated?: true }
  | { kind: "has-ability"; abilityKind: "activated"; tapCost: true }
  | { kind: "could-produce"; mana: string[] }
  | { kind: "protected-by"; control: Control }
  | { kind: "card-type-count"; op: StatOp; value: number };

/** See `SubjectFilter.condition`. `vs` compares with you, with the most of any player, or with
 *  the maximum (speed). */
export type PlayerCondition = { of?: "controller" | "owner" } & (
  | { kind: "controls"; what: Partial<SubjectFilter>; negated?: true; most?: true }
  | { kind: "count"; what: "life" | "life-lost" | "poison" | "hand" | "lands" | "speed"; op: "lt" | "lte" | "eq" | "gte" | "gt"; value?: number; vs?: "you" | "most" | "max" | "ref" }
  // What happened to the player this turn, and by what: "who was dealt combat damage by three or
  // more Pirates this turn".
  | { kind: "history"; event: string; by?: "self" | Partial<SubjectFilter> }
  // The player chosen earlier in the effect: "if it's controlled by the chosen player".
  | { kind: "chosen" }
  | { kind: "did"; verb: string; negated?: true; can?: true; what?: Partial<SubjectFilter> }
  | { kind: "chose"; choice: string }
  | { kind: "coin" }
);

/** What a "the chosen type" subject refers back to (#1568, `SubjectFilter.chosenKind`). */
export type ChosenKind = "creature-type" | "card-type" | "land-type" | "planeswalker-type" | "parity";

export interface SubjectFilter {
  /** THE OBJECT IS THE ONE THE TRIGGER IS ABOUT, not another of its class (#896 task 4, #823): Mari,
   *  the Killing Quill's "whenever a creature an opponent controls dies, exile IT". The other fields
   *  still say its class; this says it is that same object, so a sentence reads "exiles it". */
  ref?: "trigger" | "sentence";
  /** A card type, or an array of types meaning OR (e.g. ["instant","sorcery"]). */
  type?: string | string[];
  /** Card types the text NEGATED ("noncreature spell", "nonland permanent"), as the card says it.
   *
   *  `type` carries the RESOLVED list this negation leaves, and that is what the matcher tests —
   *  `expandTypes` unions a subject's type tokens, so a `noncreature` token living in `type` would
   *  read wider than either word. This field is the authored fact alongside it: the tag key and the
   *  reason prose come from here, because "an artifact being cast" is a false sentence about an
   *  instant, and grouping noncreature-spell payoffs under `cast:artifact` puts them on the wrong
   *  theme axis. Set only when the negation actually narrowed something. */
  notType?: string[];
  /** SUBTYPES the text negated — "target **non-Dragon** creature card", "each non-Zombie creature".
   *
   *  `notType` cannot carry these: it holds CARD TYPES and is tested through `expandTypes`, so a
   *  negated Dragon would either be dropped or read as a negated card type. Measured 2026-08-20:
   *  **65 distinct subtypes are negated across 247 corpus cards, 14 of them in the derived corpus**
   *  — non-Human, non-Zombie, non-Dragon, non-Angel, non-Sliver and 60 more.
   *
   *  The witness is Junji, the Midnight Sky returning "target non-Dragon creature card": without
   *  this it claimed to reanimate **Hidetsugu and Kairi, a Legendary Creature — Ogre Demon Dragon**,
   *  which is precisely the card the text excludes. It is also the slot CR 700.16 `worthy` needs
   *  ("legendary, ISN'T A VILLAIN, and is red and/or white"), so one field serves both. */
  notSubtype?: string[];
  /** THE OBJECT ARRIVED WITHOUT BEING CAST OR PLAYED — a blink, a token, a reanimation.
   *
   *  CR 603.4's intervening if is refused as a general slot (241 distinct conditions), but this one
   *  shape is a PROPERTY OF THE EVENT the producer supplies, so it narrows which producer satisfies
   *  the trigger rather than needing to be evaluated. Satoru, the Infiltrator — "whenever Satoru
   *  and/or one or more other nontoken creatures you control enter, IF NONE OF THEM WERE CAST OR NO
   *  MANA WAS SPENT to cast them" — claimed every creature in the deck without it, and Deep Gnome
   *  Terramancer wants lands entering "WITHOUT BEING PLAYED".
   *
   *  Answered on the producer side by INFERENCE, never a second field: a token creation or an entry
   *  from a stated zone (put/return from a graveyard, exile, library or hand) arrived without being
   *  cast, while a card's own implied entry is the cast. Measured: 644 of 748 derived `enters` emits
   *  are one of the two. */
  notCast?: true;
  /** THE OBJECT ARRIVED TAPPED. Two cards demand it — Amulet of Vigor and Tiller Engine — and both
   *  read "whenever a permanent you control ENTERS TAPPED". Set on both sides from the same printed
   *  cue `ARRIVES_TAPPED` already uses to suppress a phantom `taps` event. */
  entersTapped?: true;
  /** THE SUBJECT IS NARROWED BY A TARGETING RESTRICTION, AND NOTHING HERE MODELS TARGETING. "an
   *  instant or sorcery spell THAT TARGETS ONLY A SINGLE CREATURE YOU CONTROL" (Leyline of
   *  Resonance), "a spell THAT TARGETS ONLY A SINGLE ARTIFACT OR CREATURE YOU CONTROL" (Vesuvan
   *  Duplimancy). A demand only the consumer side can carry, and `eventMatches` refuses it — the
   *  `replacement.restricted` rule one layer over: keep the ability and its kind, claim no cards.
   *
   *  IT COST TWO SEPARATE DEFECTS, and the first is why the honest fix is refusal rather than a
   *  better parse. (1) The type LEAKED out of the relative clause: `parseTypes` sweeps the whole
   *  string, so Leyline derived `[creature, instant, sorcery]` and Vesuvan — whose head noun is
   *  merely "a spell" — derived `[creature, artifact]`, naming the thing being TARGETED instead of
   *  the spell being cast. (2) Even with the head noun right, the restriction cannot be checked:
   *  Leyline would claim every instant in the deck, and only the ones that happen to target your own
   *  creature are real. That is the registered "a claim that applies to a card merely for being an
   *  ordinary card is false".
   *
   *  MEASURED: 24 corpus cards print "that targets only", 3 carry it on a trigger subject in the
   *  derived corpus, and those 3 made 108 reasons across the 71 decks — 59 Leyline `cast:creature`,
   *  36 Vesuvan `cast:creature`, 13 Exterminator Magmarch `cast:instant`. Seven of the frozen
   *  panel's cached verdicts on these cards are FALSE against one REAL.
   *
   *  THE ONE REAL CLAIM IS KNOWINGLY LOST AND IS THE PRICE: Origin of Metalbending is an Instant
   *  whose mode puts a counter on "target creature you control", so Leyline really does copy it —
   *  but the engine cannot tell it from the instants that target an opponent, and under-claiming is
   *  the direction this repo refuses to trade away. The Hidetsugu top-of-library refusal, again. */
  restricted?: true;
  /** THE CARD COMES BACK AS ITS BACK FACE: "exile Jill, then return it to the battlefield
   *  TRANSFORMED" (CR 712.14a). A double-faced card put onto the battlefield is otherwise front face
   *  up (CR 712.14), so a self re-entry says which face enters and the matcher -- the one layer that
   *  holds each face's type line -- types it with that face (#715). Set on a self `enters` emit only. */
  transformed?: true;
  /** The umbrella noun a multi-umbrella `type` list was resolved FROM — "permanent" for
   *  "permanent spell".
   *
   *  The same fact `notType` records, for the same reason. Two umbrella nouns narrow one another
   *  ("a permanent spell" is a spell that is also a permanent), so `type` carries their concrete
   *  INTERSECTION — a token list would be ORed by `expandTypes` back into every card type. But then
   *  keying on the first of those five types renders "cast:creature" to a user about Hylda's Crown
   *  of Winter, an Artifact. This keeps the tag reading `cast:permanent`. Set only where an
   *  intersection actually happened: a lone umbrella is already its own name. */
  umbrella?: string;
  /** Card types the subject demands ALL of — a compound noun, "artifact creature".
   *
   *  `type` cannot carry this: an array there means OR, which is what "target artifact or
   *  enchantment" needs. Without a separate field "other artifact creatures you control" derived
   *  `["creature","artifact"]` and Sol Ring satisfied Master of Etherium's anthem. The mirror of
   *  `notType`: `type` says what MAY satisfy the subject, `allTypes` and `notType` refine it. */
  allTypes?: string[];
  /** A subtype, or an array meaning OR (e.g. ["faerie","wizard"]). */
  subtype?: string | string[];
  colors?: string[];
  /** The subject IS the card whose ability this is ("when THIS creature enters", or the card named
   *  by its own name). Set by derivation from the clause text, which is the only layer that can see
   *  it: parseSubject reduces "this creature" and "another creature you control" to the same
   *  {type: creature}, so without this the matcher cannot tell a self-ETB from a real payoff -- the
   *  defect behind 74% of the false edges in the 2026-08-05 precision measurement. */
  self?: true;
  /** THE SUBJECT IS EXPLICITLY NOT THE CARD ITSELF: "another creature", "two other creatures".
   *  The opposite fact to `self`, and a prose fact more than a matching one: `subjectMatches`
   *  never reads it (the producer is never the consumer), but the sentence does -- Priest of
   *  Forgotten Gods' "Sacrifice two other creatures" printed as "When Priest of Forgotten Gods
   *  dies" because a creature producer could otherwise BE the creature its emit names. Set by
   *  `parseSubject` (2026-09-09, recall v4 sacrifice family). */
  other?: true;
  control: Control;
  /** WHO OWNS IT, when the text says so and it differs from who controls it (CR 110.2): Zedruu's
   *  "permanents you OWN that your opponents CONTROL" (#681). Absent means the text named no owner,
   *  which is every other subject. */
  owner?: "you" | "opp";
  /** AN EDICT: THE OBJECT IS CHOSEN AND GIVEN UP BY A PLAYER THE ABILITY TARGETS (#1295). "Target player
   *  sacrifices a creature of their choice" (Diabolic Edict) targets the PLAYER, not the creature, so
   *  `scope: "target"` would be a lie -- a reader asking what this ability aims at would find a creature it
   *  never targets, and `scope` is what the `targets` and hexproof readers key on. This marks the one fact
   *  the role needs and nothing else could carry: that the sacrifice is FORCED ON a targeted player, which
   *  separates it from "each player sacrifices" (a sweep), an upkeep self-sacrifice and "sacrifice unless
   *  they pay". Set by derive on the `sacrifice` and `dies` emits of a sacrifice whose actor phrase is
   *  "target player" or "target opponent". `control` still says whose creature it is (opp for "target
   *  opponent", any for "target player"). Never set by the LLM. */
  edict?: true;
  /** AN EDICT ON EVERYONE (#1579, owner ruling 2026-11-09): "each player / each opponent sacrifices a creature of their choice" (Innocent Blood, Fleshbag Marauder, Liliana's Triumph), "each player sacrifices X creatures" (Pox, Meathook Massacre II), "at the beginning of each player's upkeep, that player sacrifices" (Call to
   *  the Grave). Set by derive on the `sacrifice` and `dies` emits of such a sacrifice (not a cost, not "each opponent may", not "unless"). The mass-removal reading of a token payoff (matcher `isEveryoneEdict`) takes it; a `target player` edict carries `edict` instead. Never set by the LLM. */
  edictAll?: true;
  /** false = nontoken only, true = token only, null = any. */
  token: boolean | null;
  /** Marks "the chosen type" (Kindred Discovery); resolved deck-aware in Stage 2. */
  chosenType?: boolean;
  /** WHAT `chosenType` chose (#1568), stamped beside it by derive (`chosen-kind.ts`) from the printed words. `chosenType` alone cannot tell "choose a creature type" (Kindred Discovery) from "choose artifact, creature, enchantment, instant, or sorcery" (Cloud Key),
   *  "odd or even" (Extinction Event), a land type (Shimmer) or a planeswalker type (Leori), and the matcher resolves it to the deck's top creature subtype whatever it was. Only `creature-type` is resolved that way and refused without a deck. Absent = unknown (the
   *  text names no choice, or two kinds): the matcher falls back to the old text cue. Never set by the LLM. */
  chosenKind?: ChosenKind;
  /** THE CHOICE IS NEGATED (#1570): "creatures that aren't of the chosen type" (Kindred Dominance, Crippling Fear, Raise the Palisade, Kindred Judgment, Callous Oppressor's target). The subject is everything BUT the chosen type. A sibling of `chosenKind`, not a
   *  member of it: WHAT was chosen and whether the subject is the choice or its complement are two facts, and a `creature-type` choice is negated or not independently. Set by `parseSubject`, beside `chosenType`; never by the LLM. */
  chosenNegated?: true;
  /** WHO MADE THE CHOICE, when it is not the card's controller (#1570): "an opponent chooses a creature type" (Callous Oppressor). The choice is then no fact of the controller's deck, so the matcher leaves it unresolved. Absent = the controller chose. Stamped
   *  beside `chosenKind` by derive (`chosen-kind.ts`); never by the LLM. */
  chosenBy?: "opponent";
  /** Marks "of the chosen color" / "of that color" / "of a color of your choice" (Heraldic Banner, Prism Ring, Crossroads Village): the subject is narrowed by a colour the player chose, which is a fact of the game and not of the deck (#1360). It is NOT `chosenType`: the matcher resolves `chosenType` to a deck SUBTYPE, and a colour is not one. Counted as a narrowing wherever `chosenType` is, resolved by nothing: the unresolved subject claims no more than its class. "of the chosen color and type" (a token) is `chosenType`. */
  chosenColor?: boolean;
  /** THE SET IS NARROWED BY A RULE DERIVE DOES NOT MODEL (#1557). "All permanents" read off "all permanents of the color of your choice" (`chosenColor`, `colorCount`) says what it is; these four have
   *  no field of their own, and the bare `permanent` they left behind was indistinguishable from a real "destroy all permanents" (Apocalypse), so a rule keyed on the class could not tell them apart.
   *  `all-but`: everything EXCEPT a number the players keep ("sacrifices the rest": Razia's Purification, "creatures other than up to two chosen creatures": Mount Doom). `votes`: the permanent(s) with
   *  the most votes (Council's Judgment). `pile`: the pile a player picks (Liliana of the Veil, "all permanents in the pile of their choice"). `attached-to`: only those attached to something ("all
   *  permanents attached to creatures": End Hostilities). `counted`: a number of them the player picks from the whole class ("sacrifice any number of permanents": Renounce; "that many": Lich; "two permanents they control": Bane of Bala Ged; "half the permanents they control of their choice": Pox Plague), which can be anything of the class but is not every one of it (#1577, #1579). `named-set`: only the cards whose NAME is in a printed set (Apocalypse Chime: \"a name originally printed in the Homelands expansion\"). `chosen`: the things the card picked earlier, one per chooser ("for each opponent, choose an artifact or land ... destroy the chosen
   *  permanents": Ultimate Magic: Meteor; Sadistic Shell Game, Tunnel of Love, Teferi's "the chosen permanents"), which carries NO mass `scope`. A marker only: no matcher reads it as a filter, and a consumer with it matches as it did. Set by `parseSubject`; never by the LLM. */
  selection?: "all-but" | "votes" | "pile" | "attached-to" | "chosen" | "named-set" | "counted";
  /** WHAT AN `all-but` MASS LEAVES STANDING, when the card names it (#1266, owner 2026-11-13): `land` for "Each player chooses six lands they control. Destroy all other permanents." (Urza's Sylex), whose survivors are lands, which makes it
   *  weak stax. Written only beside `selection: "all-but"` by `selectionFromText`; a marker no other reader consults. Razia's Purification (the three chosen are permanents) and End Hostilities carry none. */
  keeps?: "land";
  /** "A spell that SHARES A CREATURE TYPE WITH this creature" (issue #559). `self`: the card's own
   *  creature types, pinned to `subtype` by `deriveCardTags` and never stored. `commander`: the
   *  ability is granted to commander creatures (Folk Hero), so the class is the COMMANDER'S types --
   *  a deck fact, resolved by the matcher's `resolveSharedTypes`. Unresolved, it matches nothing. */
  sharesTypeWith?: "self" | "commander";
  /** Not a designated commander: the resolved shared-type class above excludes the commander's own
   *  spell, since the ability sits on the commander on the battlefield (#559). */
  notCommander?: true;
  /** "Historic" — artifact, legendary, or Saga. A printed fact, not a judgment, and the only way the
   *  engine can hear Jhoira, Basim Ibn Ishaq, Glóin, Rona and The Sixth Doctor narrow their cast
   *  trigger. Without it their subject is the bare umbrella `spell` and every card in the deck
   *  satisfies it. Set on a CONSUMER by `parseSubject`, and on a PRODUCER by the matcher, which reads
   *  it off the printed type line. */
  historic?: true;
  /** The subject demands an OUTLAW — CR 700.12, an object with the Assassin, Mercenary, Pirate,
   *  Rogue and/or Warlock creature type. A printed fact read off the type line, exactly like
   *  `historic`, and set on BOTH sides for the reason 09ce98d records: a consumer demand a producer
   *  cannot state is a demand nothing satisfies.
   *
   *  20 corpus cards, ZERO of them in the derived corpus today. Added as VOCABULARY insurance rather
   *  than for current demand — the subject is parsed at derive time and derivation is free, but a
   *  subject the parser cannot see reads WIDER than printed, and "other outlaws you control have
   *  haste" (Vihaan, Hellspur Posse Boss) would anthem every creature the way Favorable Winds did
   *  before `keyword` existed. */
  outlaw?: true;
  /** CR 722.3d: a spell cast as a PREPARE SPELL -- the copy a prepared permanent lets you cast. Codie,
   *  Ravenous Codex watches "whenever you cast a prepared spell"; its only producer is a card's own
   *  implied prepare ability (matcher implied.ts). Asymmetric like `commander`: a consumer that does
   *  not ask is unaffected. */
  prepared?: true;
  /** The subject demands a MODIFIED permanent — CR 700.9: it has a counter on it, is equipped, or is
   *  enchanted by an Aura its controller controls.
   *
   *  A BOARD STATE, NEVER A PRINTED CHARACTERISTIC — the same class as `counter`, whose arrival broke
   *  three identity gates that were comparing it against a type line. So this is set on a CONSUMER by
   *  `parseSubject` and on a PRODUCER only where the printed card really does say it: a permanent
   *  that ENTERS WITH COUNTERS ON ITSELF is modified from the moment it arrives, and nothing else on
   *  a type line can tell.
   *
   *  44 corpus cards, 40 with a "modified <noun>" subject, 2 in the derived corpus. It NARROWS:
   *  Kodama of the West Tree says "whenever a MODIFIED creature you control deals combat damage" and
   *  derives a subject of every creature you control. */
  modified?: true;
  /** The subject demands a COMBAT STATE — an attacking or a blocking creature. A board state like
   *  `modified`, so it is set on a CONSUMER by `parseSubject` ("whenever an attacking creature
   *  dies", Kardur, Doomscourge) and on a PRODUCER only where the printed text names it ("exile
   *  all attacking creatures", Settle the Wreckage). Without it Kardur derived a bare
   *  `dies:creature` and Blasphemous Edict at sorcery speed fed it (owner, 2026-09-05).
   *
   *  Dropped on an `attacks` trigger, where the state IS the event. Corpus: 12 trigger subjects
   *  name an attacking creature, 1 a blocking one; 272 action objects attacking, 34 blocking.
   *
   *  `in-combat` is "attacking or blocking" (CR 506.4 calls both "in combat"): 13 corpus phrases,
   *  about 90 card uses ("target attacking or blocking creature"). A producer that states either
   *  state, or this one, satisfies it. Set by the filter grammar (#896). */
  combat?: "attacking" | "blocking" | "in-combat";
  /** A STATUS, CR 110.5: true is "target TAPPED creature", false "an UNTAPPED creature you control".
   *  A board state like `combat` and `modified`, so only a producer whose printed text states it
   *  satisfies a demand. 145 corpus phrases, about 320 card uses. Set by the filter grammar (#896). */
  tapped?: boolean;
  /** COLOURS THE TEXT NEGATED: "target nonblack creature", "a nonwhite, nonblue creature". A producer
   *  that has none of them satisfies it; one that records no colours abstains, as `notKeyword` does.
   *  Set by the filter grammar (#896). */
  notColors?: string[];
  /** "a MULTICOLORED spell" (two or more colours, CR 105.2b), "a MONOCOLORED creature" (exactly
   *  one, CR 105.2a). Counted over the five colours, so colourless is neither. Also `all` ("that's all
   *  colors"), `exactly-two`, and `colored` ("one or more colors"). Set by the filter grammar (#896). */
  colorCount?: "multi" | "mono" | "all" | "exactly-two" | "colored";
  /** EVERY colour listed, not any: "a spell that's both black and green". `colors` is an OR-list. */
  allColors?: string[];
  /** The SNOW supertype, CR 205.4g: "target snow land". Shaped like `legendary`; `false` is "nonsnow".
   *  Set by the filter grammar (#896). */
  snow?: boolean;
  /** A `leaves` demand that REFUSES a death. "Whenever one or more other creatures you control leave
   *  the battlefield without dying" (Dour Port-Mage) and Taeko's "if it didn't die" are `leaves`
   *  minus `dies` (CR 700.4). Demand only -- read by `eventMatches`, never stamped on a producer, so
   *  a consumer that does not ask is unaffected. 5 corpus cards. */
  withoutDying?: true;
  /** THE EXILE IS THE COST OF A CRAFT ABILITY (CR 702.167a: "[Cost], Exile this permanent, Exile [materials] from among permanents you control and/or cards in your graveyard"; #1500, owner
   *  ruling 2026-11-06). STAMPED on the `exiled` and `leaves` emits a craft ability's materials make, from the battlefield and from a graveyard, and DEMANDED by a trigger whose printed
   *  words say so: Market Gnome's "exiled from the battlefield while you're activating a craft ability". A trigger carrying it hears ONLY an emit carrying it, so an ordinary exile or
   *  a flicker (Swords to Plowshares, Ephemerate) never reaches it; an emit carrying it still feeds an ordinary "whenever a permanent you control is exiled", the exile being a real one.
   *  A MARKER AND NOT A `cost` FIELD ON PURPOSE: no SubjectFilter field names how an event came about, and `entersTapped`, `notCast` and `withoutDying` are the shape for that (a boolean
   *  the matcher reads in `eventMatches`, never in `subjectMatches`, where it would demand the card BE exiled by a craft; the `entersTapped` mistake). */
  viaCraft?: true;
  /** A LIBRARY-TO-GRAVEYARD MOVE THE CLAUSE DOES NOT WORD AS MILL (#1444, owner ruling 2026-11-06). CR 701.17a defines MILL as a keyword action ("put that many cards from the top of their library into
   *  their graveyard"); "look at the top card ... put it into your graveyard" (Archghoul of Thraben), manifest dread, "put the bottom card of its library into its graveyard" and "reveal until X,
   *  put them into your graveyard" move the same cards without the action. STAMPED on the `mill` emit whose clause text never says mill/mills/milled. The emit keeps the verb `mill` so every
   *  graveyard consumer (reanimation, delirium, "put into your graveyard from anywhere", graveyard counts) still reads the move; a TRIGGER ON THE MILL ACTION (Zellix, Glowing One, Mirelurk Queen,
   *  The Wise Mothman, Screeching Scorchbeast, Infesting Radroach, Lo and Li) refuses an emit carrying it, in `eventMatches`. The INVERSE of "worded as mill" on purpose: an emit with no clause text,
   *  or one of a path this stamp never reaches, fails OPEN (today's reading) instead of silently losing a real mill's edges.
   *  CEILING: read from the clause's own words, and a record with NO text of its own (the model split one printed clause in two) reads the card's whole printed text, so it is stamped only when the WHOLE card never says mill.
   *  The residual is that last case: a text-less record on a card that mills elsewhere is never stamped, even if the record itself is a look-at-top put. Measured 2026-11-07 at DERIVE 471: 3 text-less mill
   *  abilities are left unstamped (Visage of Dread, the Moloid token, the Jace, Telepath Unbound emblem token), all three read as real mills by the #1444 review, so 0 known false instances. */
  notMillAction?: true;
  /** The subject demands the LEGENDARY supertype. "Legendary creatures you control get +2/+2"
   *  (Serah Farron) and Jodah's +X/+X derived a subject of EVERY creature without it, which were the
   *  two widest meshes in the derived population at x53 and x51. Shaped exactly like `historic`:
   *  matched against the card's printed characteristics, which already carry supertypes.
   *
   *  `false` is the NEGATION, "target nonlegendary creature": a legendary producer fails it. Set by
   *  the filter grammar (#896); parseSubject drops the word. */
  legendary?: boolean;
  /** The subject demands the BASIC supertype. "Search your library for a basic land card" emitted
   *  `{type: land}` and nothing else, so at the authored-emit identity check — the one place an emit
   *  sits on the FILTER side — every NONBASIC land satisfied it, which was about half the false
   *  edges the 2026-08-13 board fixtures showed on self-ETB lands. 65 actions across 50 corpus docs.
   *  Same shape as `legendary`, and set on BOTH sides for the reason 09ce98d records.
   *
   *  `false` is NONBASIC (CR 205.4c), the Blood Moon family: a basic producer fails it. Set by the
   *  filter grammar (#896). */
  basic?: boolean;
  /** Printed KEYWORD ABILITIES the subject demands, ALL of them — "creatures you control with
   *  flying", "a creature with defender", "spells with flash you cast".
   *
   *  A keyword is not a type, a subtype or a supertype, so nothing else here could carry it and the
   *  narrowing was simply DROPPED: Favorable Winds' "creatures you control with flying get +1/+1"
   *  derived `{type: creature, scope: all}` and anthemed every creature in the deck, exactly the
   *  over-wide subject `legendary` had before 09ce98d. Measured on the corpus: 1,836 cards print a
   *  keyword-narrowed subject, 108 of them inside the derived corpus.
   *
   *  ALL-of rather than OR because that is what the corpus prints: of the keyword-narrowed subjects
   *  in the derived corpus, 97 name one keyword and 17 join two with "and" — "a 1/1 Bird with flying
   *  and vigilance" has both. NOT ONE says "or", so a disjunction would be machinery for a shape no
   *  card uses; `anyOf` is there if one ever prints.
   *
   *  Set on BOTH sides — `characteristicsSubject` and `selfSubject` read the printed `keywords`
   *  array — for the reason 09ce98d records: a one-sided cut leaves consumers demanding something no
   *  producer can advertise, which deletes real edges instead of narrowing false ones. */
  keyword?: string[];
  /** Keyword abilities the subject demands the card does NOT have — "a creature you control without
   *  flying". The `notType` shape, for keywords: `keyword` says what must be there, this says what
   *  must not, and a subject can carry both.
   *
   *  Without it the narrowing vanished and the subject derived WIDER than printed: Luminous
   *  Broodmoth's "whenever a creature you control without flying dies, return it to the battlefield"
   *  derived as bare `{type: creature, control: you}` and claimed every FLYING creature in the deck
   *  too — 7 false reasons the moment a named producer arrived (Saga deaths, 2026-08-15).
   *
   *  SMALL AND REAL, measured before the slot was added: 238 corpus matches over 233 cards, but 69
   *  are a keyword's OWN reminder text ("deals combat damage before creatures without first strike"),
   *  67 removal/target and 25 "can't" restrictions. **18 are trigger subjects and exactly 1 is in the
   *  derived corpus.** Ranked by printed cards this looks like a 233-card family; counting consumers
   *  it is Broodmoth plus Crimson Roc, Circle of Flame and Barbed Foliage.
   *
   *  An ABSENT producer `keyword` list satisfies it, which is correct rather than lenient: printed
   *  keywords arrive free on every card, so "no keywords recorded" really is "has no keywords". */
  notKeyword?: string[];
  /** The subject demands a COMMANDER — "a commander you control", "your commander".
   *
   *  UNLIKE every other qualifier here, this is a DECK fact and not a printed one. The same card is
   *  a commander in one list and an ordinary creature in another, so `parseSubject` sets it on the
   *  CONSUMER side from the clause text, and the PRODUCER side is stamped per deck by
   *  `markCommanders` (matcher/commander.ts) — the shape `resolveChosenTypes` already uses for the
   *  other deck-aware fact.
   *
   *  Found by sweeping CR 903 in an engine that analyses the Commander format and had never read it.
   *  206 corpus cards / 35 derived name a commander as a subject. Kediss, Emberclaw Familiar prints
   *  "Whenever a commander you control deals combat damage to an opponent" and derived
   *  `{control: "you", token: null}` — no type at all, so it matched ANY combat damage from anything
   *  you control.
   *
   *  NO `type: creature` alongside: CR 903.3 lets a commander be a legendary creature, a VEHICLE, or
   *  a Spacecraft with power/toughness, so stamping `creature` would narrow past what the rules say.
   *  `commander` is the tighter filter anyway — it reaches one or two cards in a deck. */
  commander?: true;
  /** A real DISJUNCTION: the subject is satisfied by ANY of these branches.
   *
   *  `type` is an OR-list and `subtype` is an OR-list, but the two are ANDed with each other, so
   *  "another creature or Vehicle you control" (Prowl) and "an artifact or Dragon card" (Magda)
   *  could not be said at all — they cross the slot boundary. Branches hold only the DIFFERING
   *  type/subtype; everything shared ("you control") stays on the outer subject and binds all of
   *  them. Match = the outer subject matches AND some branch matches.
   *
   *  PARTIAL by construction: a branch carries only what DIFFERS. The matcher merges the outer
   *  subject into each branch before testing, so `control` and `token` arrive from there. */
  anyOf?: Partial<SubjectFilter>[];
  /** A CARD NAME the subject demands, lowercased — "a card named TARDIS", "creatures named Rat
   *  Colony". No other slot can hold it: a name is not a type, a subtype or a supertype. Mostly a
   *  singleton pointer in EDH, but 13 corpus cards say "a deck can have any number of cards named
   *  ..." and all 13 count their own name, which is an archetype the engine could not see at all. */
  /** "IT DOESN'T HAVE THE SAME NAME as another creature you control or a creature card in your
   *  graveyard" (Guardian Project): a name the deck holds ONCE. In a Commander deck every nontoken
   *  card but basics and the `multiples` family is singleton (CR 903.5b; owner, 2026-10-01), so the
   *  condition holds for those and fails for a token (generic tokens repeat) or a `multiples` card. */
  uniqueName?: true;
  /** On a PRODUCER: the card is one a deck may hold several of (`Characteristics.anyNumber`). */
  multiples?: true;
  named?: string;
  /** AN ABILITY AS AN OBJECT (roadmap AC12, owner's note 2026-09-08: "hard time recognizing
   *  trigger vs activated abilities, and cards like Gogo that can copy those"). CR 113.3 names the
   *  kinds; CR 707.10 lets a spell or ability be copied; 316 commander-legal cards name an
   *  activated, triggered, loyalty or mana ability as the THING they act on -- copy it (Gogo,
   *  Strionic Resonator, Rings of Brighthearth), counter it (Stifle), trigger on activating one
   *  (Harsh Mentor). Set by `parseSubject` when the object names one; the matcher answers it from
   *  the other card's own `abilities[].kind`. "activated" here means a NON-mana activated ability,
   *  as the cards mean it (mana abilities do not use the stack, CR 605.3b, and cannot be targeted);
   *  `mana` and `loyalty` are named only when the card names them. */
  abilityKind?: AbilityObjectKind[];
  /** HOW THE ABILITY WAS PAID, when the copier copies only an ability paid that way (#1650): Verrak "if life was paid to activate it" (`life`), Ashnod "if one or more permanents were sacrificed to activate it"
   *  (`sacrifice`), Unbound Flourishing and Magus Lucea Kane "an ability with {X} in its activation cost" (`x`), Sunken Palace "when you spend this mana to ... activate an ability" and Dynaheir "by spending four or more
   *  mana" (`mana`). The matcher answers it from the producer's `Ability.payment` (`life`, `sacrifice`, `mana` holding {X}, `mana`), never from printed text. CEILING: Dynaheir's "four or more" is not
   *  carried, `mana` is any mana in the cost; a loyalty cost "-X" is not an {X} cost. */
  paidWith?: "life" | "sacrifice" | "x" | "mana";
  /** With `paidWith: "mana"`: the colours of the mana the copier names, when it names its own ("Add {U}. When you spend this mana to ... activate an ability", Sunken Palace: `["U"]`; `C` is colourless). The copied
   *  ability's cost must be one that mana can pay (a generic symbol, {X}, a symbol of one of these colours, a hybrid or Phyrexian symbol containing one). Absent: any mana (Dynaheir). */
  paidColors?: string[];
  /** A TARGET SLOT (`Ability.targets`) whose phrase carries a word the slot does not capture (a keyword, a state, a number, a supertype, a head the grammar missed): the slot is partial and a demand that must know the target is the copier refuses it (#1650). */
  unread?: true;
  /** Counter kind for `counter-added` events, e.g. "+1/+1", "-1/-1", "loyalty". */
  counter?: string;
  /** "a creature you control with A COUNTER on it": some counter, of no stated kind. A producer that
   *  names a kind, or states this, satisfies it. `false` is "with no counters on it": a producer that
   *  states a counter fails. Set by the filter grammar (#896). */
  hasCounter?: boolean;
  /** A STATUS OR DESIGNATION the object has (CR 110.5; goad CR 701.15, suspect CR 701.60, kicker CR 702.33
   *  ...): "a face-down creature you control", "an enchanted creature", "a goaded creature", "a kicked
   *  spell", "target blocked creature". ALL must hold. Closed vocabulary (`STATUSES` in the filter
   *  grammar). Like `modified`, only a producer whose printed text states one supplies it. Set by the
   *  filter grammar (#896). */
  status?: string[];
  /** A status the text NEGATES: "target nonattacking creature" (`attacking`), "nonblocking". */
  notStatus?: string[];
  /** THE SUBJECT IS A PLAYER. Only inside an `anyOf` branch, where a phrase names a player beside an
   *  object ("target player or planeswalker", "you or a permanent you control"): a bare player phrase
   *  keeps its old control-only shape. A producer with no type and no subtype is player-shaped and
   *  meets it. Set by the filter grammar (#896). */
  player?: true;
  /** WHOSE ABILITY: "a loyalty ability of a Chandra planeswalker", "target activated ability from
   *  an artifact source". CEILING: no producer states the source of an ability it activates, so
   *  `eventMatches` refuses a consumer carrying it. Set by the filter grammar (#896). */
  abilityOf?: Partial<SubjectFilter>;
  /** A CHARACTERISTIC SHARED WITH ANOTHER OBJECT: "a spell that shares a creature type with this
   *  creature", "a creature that doesn't share a color with ...". `with` is "self", "ref" (an object
   *  named elsewhere in the sentence) or a filter. CEILING: `eventMatches` refuses a consumer carrying
   *  it. Set by the filter grammar (#896). */
  shares?: { what: "creature-type" | "color" | "card-type" | "name" | "mana-value" | "type" | "controller" | "power" | "toughness" | "total-power-toughness"; with: "self" | "ref" | Partial<SubjectFilter>; negated?: true };
  /** WHAT HAPPENED TO IT THIS TURN: "a creature that was dealt damage this turn", "all creatures that
   *  attacked this turn", "a creature card put into your graveyard from the battlefield this turn".
   *  Closed vocabulary. CEILING: `eventMatches` refuses a consumer carrying it. Set by the filter
   *  grammar (#896). */
  history?: string[];
  /** A NAME RELATION instead of a printed name: "with the chosen name" (`chosen`), "with the same
   *  name as ..." (`same`), "with different names" (`different`). CEILING: refused by `eventMatches`.
   *  Set by the filter grammar (#896). */
  nameRelation?: "chosen" | "same" | "different";
  /** A NAME THE SUBJECT DOES NOT HAVE: "target permanent not named ~". Lowercased, "~" for the card. */
  notNamed?: string;
  /** AN ORIGIN THE SUBJECT DID NOT COME FROM: "a spell from anywhere other than your hand". A producer
   *  that states no origin was cast from hand (a card's own cast), so it fails a `hand` exclusion.
   *  Set by the filter grammar (#896). */
  notFromZone?: string;
  /** A COMBAT RELATION to another object: "a creature blocking this creature" (`blocking`, self),
   *  "target creature blocking or blocked by ~", "target creature that's attacking you". CEILING:
   *  refused by the matcher, as the other relations no producer states. Set by the filter grammar. */
  combatWith?: { role: "blocking" | "blocked-by" | "blocking-or-blocked-by" | "attacking"; with: "self" | "ref" | "you" | Partial<SubjectFilter> };
  /** EXCLUSIONS: "all creatures except for Merfolk, Krakens ...", "each creature except for tokens
   *  you control". A producer matching any of them fails. Set by the filter grammar (#896). */
  except?: Partial<SubjectFilter>[];
  /** WHAT A SPELL TARGETS, CR 115.1 (#896, owner 2026-10-01): "a spell that targets this creature"
   *  is `{ type: spell, targets: { self: true, type: creature } }`, the heroic / "becomes the target
   *  of a spell" condition. Checked against the producer's `GameEvent.targeting` since #713: an
   *  instant or sorcery's cast states the creatures it is aimed at for its caster. Set by the filter
   *  grammar. */
  targets?: Partial<SubjectFilter>;
  /** "THAT TARGETS ONLY ...": the ability or spell has no other target (CR 115.1), beside `targets` (#1648: Radiant Performer's "only a single permanent or player", Agrus Kos's and Bill Potts's "only it").
   *  Set by derive on a copy-ability subject only; the matcher's copy pass counts the producer ability's targets. */
  targetsOnly?: true;
  /** A CONDITION ON A PLAYER, or on an object's CONTROLLER (`of: "controller"`), that no producer
   *  states (#896): "each opponent who doesn't control an Elf" (`controls`, negated), "each player
   *  with exactly 13 life" (`count`), "each opponent who doesn't sacrifice a permanent" (`did`, the
   *  effect's own punisher choice), "creatures controlled by players who chose peace" (`chose`),
   *  "each player whose coin comes up tails" (`coin`). CEILING: refused by the matcher, as the other
   *  relations -- a demand nothing can check claims no cards. Set by the filter grammar. */
  condition?: PlayerCondition;
  /** THE SET A NAME WAS FIRST PRINTED IN: "a permanent with a name originally printed in the Arabian
   *  Nights expansion", lowercased. CEILING: no producer states it; refused by the matcher. Set by the
   *  filter grammar (#896). */
  printedIn?: string;
  /** NOT THE OBJECT THE CARD NAMES: "target creature other than enchanted creature". CEILING: the
   *  matcher abstains (the one object excluded is not known here), as it does for a variable rhs.
   *  Set by the filter grammar (#896). */
  otherThanRef?: true;
  /** NOT IN A ZONE: "a card not on the battlefield" (Sanctifier en-Vec, Anafenza). A producer with no
   *  `zone` is on the battlefield and fails. Set by the filter grammar (#896). */
  notZone?: "battlefield";
  /** A RELATION OR CAPABILITY one card's text states and no producer does (#896), each read from that
   *  card: what a spell would destroy (Equinox), what an Aura could enchant (Bruna), what targets it
   *  (Goblin Artisans), a tap ability (Magewright's Stone), mana it could produce (Break the Ice), who
   *  protects a battle (Joyful Stormsculptor), how many card types (Rendmaw). CEILING: refused by the
   *  matcher, as the other relations -- a demand nothing can check claims no cards. */
  relation?: SubjectRelation;
  /** WHAT A COPY COPIES, beside what it is (#896 task 3). "A token that's a copy of target creature
   *  you control, except it has haste" CREATES a creature with haste and COPIES any creature you
   *  control: the subject says the first, `copyOf` the second, and the matcher's copy pass reads
   *  `copyOf` -- a Baleful Strix has no haste, and Kiki-Jiki still copies it. Set by the filter
   *  grammar on copies whose original names a class.
   *  ON A `cast` EMIT (#1594): `{ owner: "opp" }` says the spell cast is a COPY of a card another player owns ("Exile target instant or sorcery card from an opponent's graveyard. Copy that card. You may cast the
   *  copy", Flawless Forgery). You own the copy (CR 112.2), so `owner` stays absent; the matcher's self-cast join refuses it, since a copy of an opponent's card is never a card of this deck. Set by derive. */
  copyOf?: Partial<SubjectFilter>;
  /** Which phase or step an `extra-phase` effect grants, over a closed CR vocabulary: `untap`,
   *  `upkeep`, `draw`, `main`, `combat`, `beginning`, `end`. Same shape as `counter` above, and for
   *  the same reason: a coarse `extra-phase` conflated units the game itself keeps apart -- an
   *  additional BEGINNING phase brings an untap step and is activation supply, while an additional
   *  UPKEEP or END step brings none, and only recording which one lets a downstream weighting layer
   *  tell them apart. Owner's ruling, 2026-08-14 (threshold-lines spec §4.3). Unset when the card's
   *  text names no phase from the closed list -- refused, never defaulted. `combat` is listed for
   *  the vocabulary's completeness but never actually appears here: a card whose text names a combat
   *  phase derives the separate `extra-combat` kind instead, which carries no `phase` field at all. */
  phase?: string;
  /** Zone the subject lives in; omitted means battlefield. E.g. "graveyard", "hand", "exile". */
  zone?: string;
  /** Zone the subject came FROM, when the text names one: "casts a spell from a graveyard" (River
   *  Kelpie), "casts a legendary spell from your hand" (Jodah), "enters from a graveyard".
   *
   *  Separate from `zone`, which says where the subject LIVES. The two cannot share a field:
   *  `normalizeZoneEvent` stamps zone "battlefield" onto every `enters` event, so an origin stored
   *  there would be overwritten — and on the producer side `zone: "graveyard"` on an `enters` means
   *  a graveyard FILL, which `graveyardFillMatches` reads. Unset means any origin, so the constraint
   *  is opt-in and a producer that never records one keeps every edge it has today. */
  fromZone?: string;
  /** Quantifier the text used for this subject. "target creature" is spot removal, "each creature
   *  your opponents control" is a board wipe, and "creatures you control" is an anthem rather than
   *  a pump — a distinction `SubjectFilter` could not previously express at all. Optional and
   *  additive: no consumer reads it yet (the wipe-vs-spot call still happens in matcher's
   *  `build.ts` via BOARD_WIPE_RE against raw oracle text). Derived now because the clause text is
   *  in hand, so asking the question later costs a re-derive rather than a re-grind. */
  scope?: "target" | "each" | "all";
  /** THE MASS REACHES THE BOARD OF A PLAYER THE ABILITY TARGETS (#1266): "Destroy all creatures target player controls" (Mogg Infestation), "each creature target opponent controls" (Contagion Engine). The subject is the CLASS (`scope`
   *  all or each, so it is a mass effect and no targeted kill), and the PLAYER is what is targeted: this marker says so, the one fact `scope: all` alone would lose (a Wrath has none). Read by the answer rules (owner 2026-11-13: a
   *  one-sided mass kill at a player is an answer), never by `removal.targeted` or `boardWipe`. */
  targetPlayer?: true;
  /** Authored numeric conditions; ALL must hold (ANDed with the rest of the subject). */
  stats?: StatPredicate[];
  /** Concrete stat values the MATCHER attaches to a producer subject (never authored by the LLM).
   *  Non-numeric printed stats (*, X, null) are stored as 0. */
  power?: number;
  toughness?: number;
  manaValue?: number;
}

export type Verb =
  | "enters"
  | "enters-graveyard"
  | "dies"
  | "leaves"
  | "cast"
  | "attacks"
  /** A creature blocks (CR 509.1a: only creatures block). The defending side of `attacks`; "attacks or blocks" (Elder Gargaroth) is two triggers. Owner ruling 2026-10-27, #1373. */
  | "blocks"
  /** An attacking creature becomes blocked (CR 509.1h: only an attacking creature does). Consumed from card text only: the game makes a creature blocked, so NO card supplies it (verb-accounting NO_PRODUCER). "Blocks or becomes blocked" is two triggers. Owner ruling 2026-10-27, #1375. */
  | "becomes-blocked"
  | "taps"
  | "non-combat-damage"
  | "combat-damage"
  /** THE RECEIVING SIDE OF DAMAGE (CR 120.1). "Whenever this creature is dealt damage" (Stuffy Doll,
   *  Brash Taunter, every enrage Dinosaur) is the opposite fact from dealing it, so it is its own
   *  verb rather than a near-miss on `combat-damage`. Consumer only: nothing emits it -- a damage
   *  emit's VICTIM subject is what supplies it (matcher `damagedMatches`). 120 corpus triggers,
   *  34 in the 71 decks (recall v5 #116, v7 #82; AF7d). */
  | "damaged"
  /** A CARD PUT INTO EXILE (CR 406.2), emitted by every `exile` action whatever the origin -- a
   *  removal, an impulse draw off the top, a graveyard exile, a self-exile cost. Consumed by
   *  "whenever one or more cards are put into exile" (39 corpus triggers) and, through the
   *  `exile-processing` kind, by the processors that eat an opponent's exiled cards (AF7b,
   *  recall v5 #160 Oblivion Sower -> Ulamog's Nullifier). */
  | "exiled"
  | "draw"
  | "discard"
  | "mill"
  | "gain-life"
  | "lose-life"
  | "sacrifice"
  | "create-token"
  | "counter-added"
  | "land-play"
  | "untaps"
  | "proliferate"
  /** A Room is fully unlocked (CR 709.5i). Consumer: "whenever you fully unlock a Room" (the eerie
   *  half). Producer: every Room, implied from its type line -- see `impliedEvents`. */
  | "unlock"
  | "upkeep"
  | "begin-combat"
  | "end-step"
  | "dice-rolled"
  /** CR 701.22a: "look at the top N cards of your library, then put any number of them on the
   *  BOTTOM of your library in any order and the rest on top". A scry never touches a graveyard,
   *  so there is no fill half to consider. 328 corpus cards scry, 15 trigger on one. */
  | "scry"
  /** CR 701.25a: "look at the top N cards of your library, then put any number of them into your
   *  GRAVEYARD and the rest on top". The graveyard half is ANY NUMBER, including zero — see the
   *  `EMITS` row for why that half is deliberately not emitted. 169 cards surveil, 10 trigger. */
  | "surveil"
  /** CR 701.23a: "look at all cards in that zone ... and find a card that matches the given
   *  description". 701.23b makes the FINDING optional, so this event means a search HAPPENED and
   *  never that anything was found — the distinction PR #240 settled when it un-tutored digging.
   *  799 cards search, 4 trigger on one, and three of those four watch an OPPONENT. */
  | "search"
  /** CR 701.5: a spell or ability is countered. THE BARAL WITNESS (roadmap AC7, 2026-09-09):
   *  `countered` has been a legal CLAUSE event since 2026-08-29 and was never an ENGINE event, so
   *  the 3 consumers (Baral, Lullmage Mentor, Ambiguity) derived no trigger and the 361 cards
   *  that counter a spell emitted nothing. Baral, bought before the word existed, was stored as
   *  `counter-added` and joined to every +1/+1 counter placer instead of to any counterspell. */
  | "counter-spell"
  /** CR 122: a counter taken OFF. AC11 batch 1 (2026-09-09): 590 producers, 18 consumers
   *  ("whenever one or more counters are removed from", "when you remove the last"). The word
   *  arrived 2026-09-09 morning; before it, Chandra, Fire Artisan's removal trigger was stored as
   *  `counter-added` and refused by derive reading its subject. Mirrors `counter-added`: the emit
   *  carries the counter KIND so a +1/+1 removal never feeds a loyalty-removal payoff. */
  | "counter-removed"
  /** CR 104.3: a player loses the game. 42 producers ("target player loses the game"), 10
   *  consumers (Ramses, Assassin Lord; Zenos). Was refused as `loses-the-game` by derive reading
   *  the text of a lose-life trigger; now the event the card means. */
  | "loses-game"
  /** AC11 BATCH 2 (2026-09-09), the OPEN verbs of CR 4xx/7xx — objects and what happens to them.
   *  Each is the event the same-named clause action performs and the same-named (or passive)
   *  clause trigger watches; the owner's every-event ruling gives each an emit whatever today's
   *  consumer count. Per event, corpus producers / consumers: shuffle 1,157 / 15 (CR 701.24;
   *  every consumer watches an OPPONENT, so no in-deck edge forms, by design); transform 286 / 36
   *  (CR 712); turned-face-up 0 authored + every morph, megamorph and disguise card implied / 114
   *  (CR 708); copy 18 / 3 (CR 707); reveal ~1,000 / 8 (CR 701.20); attached 296 / 11 and
   *  unattached 4 / 4 (CR 701.3); gains-control 369 / 13 (CR 611, the emit's control is the
   *  GAINER); phases-out 50 / 3 (CR 702.26); regenerate 268 / 1 (CR 701.19); prevented 570 / 16
   *  (CR 615.13); exchange 67, double 58, triple 2 (CR 701.12, CR 701.10, CR 701.11) with no consumer yet. */
  | "shuffle"
  | "transform"
  | "turned-face-up"
  | "copy"
  | "reveal"
  | "attached"
  | "unattached"
  | "gains-control"
  | "phases-out"
  | "regenerate"
  | "prevented"
  | "exchange"
  | "double"
  | "triple"
  /** AC11 BATCH 3 (2026-09-09): the CR 701 keyword actions the rules give no primitive — a status
   *  (goad, exert, detain, suspect, harness), a player procedure (vote, clash, fateseal, behold,
   *  heal, convert, time travel, collect evidence, venture, a villainous choice, waterbend), a
   *  conditional outcome (explore, endure, learn, forage), airbend (exiles, and exile carries no
   *  emit) and foretell (702.143, the one keyword ABILITY a card instructs). Each is an event a
   *  card can watch ("whenever a creature you control explores" — 24 consumers; "whenever you
   *  clash" — 12; "whenever players finish voting" — 3), so each emits under its own name. The
   *  clause records the card's word and the emit says the same word; no primitive is invented. */
  | "goad"
  | "exert"
  | "detain"
  | "suspect"
  | "harness"
  | "vote"
  | "clash"
  | "fateseal"
  | "behold"
  | "heal"
  | "convert"
  | "explore"
  | "endure"
  | "learn"
  | "forage"
  | "time-travel"
  | "collect-evidence"
  | "venture-into-the-dungeon"
  | "face-a-villainous-choice"
  | "airbend"
  | "waterbend"
  | "foretell"
  /** AC11 BATCH 4 (2026-09-09): the designations and the coin. A coin flipped (CR 705; 65
   *  producers, 27 consumers "whenever you flip a coin" plus 6 "win a flip"), becoming the monarch
   *  (CR 725; 55 / 27), taking the initiative (CR 726; 23 / 20), the city's blessing (CR 702.131;
   *  2 / 2) and the Ring tempting you (CR 701.54; 49 / 19). The object of every one is the
   *  PLAYER, so the emit's subject is the player (RECIPIENT_VERBS) and a flip is the flipper's. */
  | "flip-coin"
  | "monarch"
  | "initiative"
  | "city-blessing"
  | "ring-tempts"
  /** CR 722.3a, Reality Fracture (owner ruling 2026-09-27): a permanent with a prepare spell gains
   *  the prepared designation -- "enters prepared", "becomes prepared". Its consumers are the card's
   *  own implied self-trigger (a preparer joins every prepare card) and nothing else; see implied.ts. */
  | "prepared"
  /** "You face a dilemma as you choose one or more modes for a spell or ability" (Star Trek; owner ruling 2026-10-26, #1349). Not in the Comprehensive Rules copy of
   *  2026-09-25: the reminder text of Seven of Nine, Elim Garak, Obsidian Order Operative and Tinkerer is its only definition. The EVENT is every modal spell or ability
   *  (CR 700.2: a bulleted list preceded by an instruction to choose a number of options, Spree and Tiered included), emitted once from the header by derive's modal
   *  pass (`derive/modal.ts`), never from a clause verb: it is nothing a card instructs. The actor is you, as `face-a-villainous-choice`'s is. */
  | "face-a-dilemma";

export const VERB_VOCAB: readonly Verb[] = [
  "enters",
  "enters-graveyard",
  "dies",
  "leaves",
  "cast",
  "attacks",
  "blocks",
  "becomes-blocked",
  "taps",
  "non-combat-damage",
  "combat-damage",
  "damaged",
  "exiled",
  "draw",
  "discard",
  "mill",
  "gain-life",
  "lose-life",
  "sacrifice",
  "create-token",
  "counter-added",
  "land-play",
  "untaps",
  "proliferate",
  "unlock",
  // Phase/step triggers. Without these the vocabulary had nowhere to put "at the beginning of your
  // upkeep", so those abilities were tagged with the nearest available verb — a 46-card audit found
  // Nut Collector, Sen Triplets and Crystalline Giant all recorded as `enters`, which does not just
  // lose the timing, it forms FALSE edges with every ETB payoff in the deck. Nothing ever EMITS
  // these (no card supplies your upkeep), so they correctly form no edges; their value is that the
  // ability's own emits survive with honest timing, and a phase trigger marks a repeatable engine.
  "upkeep",
  "begin-combat",
  "end-step",
  // CR 706. Only 7 corpus cards trigger on a roll, but 162 instruct one — the supply was there and
  // had no verb to arrive as, so the consumers starved. Coin flips (CR 705) get NO engine verb: 81
  // cards flip and ZERO trigger on someone else flipping, because a flip is self-contained
  // ("flip a coin. If you win the flip, ..."), and Okaun/Zndrsplt flip and pay off on one card.
  "dice-rolled",
  // CR 701.22 / 701.25 / 701.23. These have been legal CLAUSE events since 2026-08-15 —
  // `normalize-prompt.ts` names Matoya and Archivist of Oghma in its own comment — and were never
  // ENGINE events, so `normalizeTriggerVerb` returned null and every one of the 27 consumers
  // derived a triggered ability with NO TRIGGER AT ALL. Matoya, Archon Elder is the whole card
  // "whenever you scry, draw a card; whenever you surveil, draw a card" and it triggered on
  // nothing. The corpus already stores the words, so this costs a DERIVE_VERSION bump and no
  // model call.
  "scry",
  "surveil",
  "search",
  // CR 701.5, 2026-09-09 (AC7). 361 commander-legal producers, 3 consumers; see the union comment.
  "counter-spell",
  // AC11 batch 1, CR 1xx (2026-09-09): see the union comments.
  "counter-removed",
  "loses-game",
  // AC11 batch 2, CR 4xx/7xx objects (2026-09-09): see the union comment.
  "shuffle",
  "transform",
  "turned-face-up",
  "copy",
  "reveal",
  "attached",
  "unattached",
  "gains-control",
  "phases-out",
  "regenerate",
  "prevented",
  "exchange",
  "double",
  "triple",
  // AC11 batch 3, CR 701 keyword actions (2026-09-09): see the union comment.
  "goad",
  "exert",
  "detain",
  "suspect",
  "harness",
  "vote",
  "clash",
  "fateseal",
  "behold",
  "heal",
  "convert",
  "explore",
  "endure",
  "learn",
  "forage",
  "time-travel",
  "collect-evidence",
  "venture-into-the-dungeon",
  "face-a-villainous-choice",
  "airbend",
  "waterbend",
  "foretell",
  // AC11 batch 4, designations (2026-09-09): see the union comment.
  "flip-coin",
  "monarch",
  "initiative",
  "city-blessing",
  "ring-tempts",
  "prepared",
  "face-a-dilemma",
];

/** THE CLASS A VERB IMPLIES (owner ruling 2026-10-10, #1166). A trigger or condition subject that
 *  names no class is not "anything": the verb already says what can do it.
 *   - cast -> spell (CR 601: a spell is cast);
 *   - enters, leaves, sacrifice -> permanent (CR 603.6a, 701.21a: only a permanent enters, leaves or
 *     is sacrificed);
 *   - combat-damage -> creature, the DEALER (CR 510.1a);
 *   - attacks -> creature (CR 508.1a; folds in #1088's special case);
 *   - blocks -> creature (CR 509.1a: only creatures block);
 *   - becomes-blocked -> creature (CR 509.1h: only an attacking creature becomes blocked);
 *   - dies -> creature (owner: only a creature dies; the CR glossary says "a creature or planeswalker
 *     dies", so a subject TYPED planeswalker keeps planeswalker -- this fills the untyped one only).
 *  A subject that does name a class keeps it, and a token is the class plus the token flag. `any` is
 *  therefore never a stored subject key for these verbs. */
export const VERB_IMPLIED_CLASS: Readonly<Partial<Record<Verb, string>>> = {
  cast: "spell",
  enters: "permanent",
  leaves: "permanent",
  sacrifice: "permanent",
  "combat-damage": "creature",
  dies: "creature",
  attacks: "creature",
  blocks: "creature",
  "becomes-blocked": "creature",
};

/** THE GENERAL CLASS OF A VERB'S TAG FAMILY: the widest subject its tags are ranked under, which a
 *  narrower tag of the family is subsumed by (`rankThemes`). It is NOT the implied class: what an
 *  UNTYPED subject means (`dies` -> creature) is not the hierarchy's general case (`dies` also takes
 *  lands, artifacts: `dies:permanent`). Same as `VERB_IMPLIED_CLASS` except where those differ. */
export const VERB_GENERAL_CLASS: Readonly<Partial<Record<Verb, string>>> = {
  ...VERB_IMPLIED_CLASS,
  dies: "permanent",
};

/** A subject key with the verb's implied class filled in when it is the untyped `any`. */
export function impliedSubjectKey(verb: string, subjectKey: string): string {
  return subjectKey === "any" ? (VERB_IMPLIED_CLASS as Readonly<Record<string, string>>)[verb] ?? "any" : subjectKey;
}

/** Common near-miss verb spellings the LLM emits, mapped to the canonical VERB_VOCAB member. */
export const VERB_ALIASES: Readonly<Record<string, Verb>> = {
  die: "dies",
  dying: "dies",
  death: "dies",
  enter: "enters",
  "enters-the-battlefield": "enters",
  etb: "enters",
  attack: "attacks",
  block: "blocks",
  "become-blocked": "becomes-blocked",
  tap: "taps",
  "add-counter": "counter-added",
  "counter-add": "counter-added",
  "beginning-of-upkeep": "upkeep",
  "your-upkeep": "upkeep",
  "upkeep-step": "upkeep",
  "beginning-of-combat": "begin-combat",
  "combat-begins": "begin-combat",
  "beginning-of-end-step": "end-step",
  "end-of-turn": "end-step",
  "play-land": "land-play",
  "create-tokens": "create-token",
  untap: "untaps",
  untapped: "untaps",
};

/** An event an ability puts out for OTHER cards to trigger on. Subject is concrete. */
/** The recipient a damage trigger or multiplier names (`Ability.trigger.victim`), a small closed set the matcher's `recipientGate` reads (#1465, #1458): a creature; a creature an opponent controls; an opponent (player only); an opponent or a permanent an opponent controls; a player; a player or battle. */
export type DamageVictim = "creature" | "opponent-creature" | "opponent" | "opponent-or-permanent" | "player" | "player-or-battle";

export interface GameEvent {
  verb: Verb;
  subject: SubjectFilter;
  /** Marks an event `impliedEvents` synthesized (e.g. "any creature can attack"), rather than one
   *  the tagger authored from oracle text. Never set by the LLM/extraction pipeline -- matcher-only,
   *  written solely by `packages/matcher/src/implied.ts`. Used to scope `combatSelfSupplied` to
   *  implied combat only, so authored combat emits (goad, Mage Slayer, Saskia) still form edges. */
  implied?: true;
  /** WHAT A CAST SPELL CAN BE AIMED AT FOR ITS CASTER (#713; owner 2026-10-03): on a spell's implied
   *  cast only, one entry per targeted effect that names a creature YOU control, or that targets any
   *  creature to help it (pump, +1/+1 counters, a keyword such as protection, untap). Removal aimed
   *  at "target creature" is left out: nobody aims it at their own. Read against a consumer's
   *  `SubjectFilter.targets` -- Leyline of Resonance, heroic. Matcher-only, set in `edges.ts`. */
  targeting?: Partial<SubjectFilter>[];
  /** A graveyard fill that came from a MILL: the card is random, where a discard is chosen (#716).
   *  Matcher-only, written by `impliedGraveyardEvents`. Read by the recursion pass: a random fill
   *  does not promise a card of a noncreature class (Takenuma -> Emry, owner FALSE 2026-09-28). */
  milled?: true;
  /** THE CARDS THIS DEATH PUTS IN THE GRAVEYARD ARE EXILED BY THE SAME ABILITY (#1523 part 2): Sword of the Ages' "then exile this artifact and THOSE CREATURE CARDS". The death is real (a death
   *  trigger hears it) but no card stays, so `impliedGraveyardEvents` carries the mark to the implied graveyard fill and the recursion, graveyard-count and threshold readers refuse it.
   *  Matcher-read; STAMPED by derive on the sacrifice and dies emits of a non-self sacrifice whose clause exiles "those ... cards" / "the sacrificed ... cards". */
  exiledAtOnce?: true;
  /** WHERE AN IMPLIED GRAVEYARD FILL CAME FROM when it was not the battlefield: a RANDOM mill
   *  takes it off the library, a discard out of the hand. A surveil or a tutor is chosen and carries none. Matcher-only, written by
   *  `impliedGraveyardEvents` beside `milled` (which stays, because the noncreature-class gate reads
   *  it). Read by the SELF-scoped recursion pass: a card that returns ITSELF is not enabled by a card
   *  that might be milled or discarded (owner FALSE 2026-10-16: Tomb Fortress, Tablet of Discovery,
   *  The Warring Triad, Prismari Command). */
  origin?: "library" | "hand";
  /** The producer acts at INSTANT SPEED: an activated ability (loyalty and "activate only as a
   *  sorcery" excepted), an instant, or a spell with flash. The smallest timing model that holds
   *  the owner's ruling (2026-08-22, upheld): Ayara -> Death Tyrant is REAL because a sac outlet
   *  can eat an ATTACKING creature in combat, while Blasphemous Edict at sorcery speed cannot. Read
   *  by the matcher only where a consumer demands a combat state (`SubjectFilter.combat`). Set on
   *  authored emits alone -- an implied event carries no ability to be fast. */
  instantSpeed?: true;
  /** THE PLAYER WHOSE PERMANENT THIS IS MAY DECLINE IT (#1295): "its controller may sacrifice it" (Star
   *  Athlete, Livio), "unless that player sacrifices it" (Enchanter's Bane), "unless they sacrifice a
   *  nonland permanent" (Thornplate Intimidator). The event happens only if the victim chooses it, in
   *  exchange for not taking the alternative, so it is a real event for a payoff to hear and NOT removal:
   *  the role's `notVictimMay` refuses it. Set by derive on the emits of an action whose own verb the
   *  clause hands to the victim (`victimDeclines`); never set by the LLM. */
  victimMay?: true;
  /** THIS CAST IS HEARD ONLY BY A PAYOFF THAT ASKS WHERE THE SPELL WAS CAST FROM (#1665, owner ruling 2026-11-17): an own-library impulse draw ("Exile the top card of your library. You may play it this turn", Light Up the Stage) is a cast from
   *  exile (`fromZone: exile`, `owner: you`), and "whenever you cast a spell from exile" / "from anywhere other than your hand" hear it; a cast trigger that states no origin ("whenever you cast a spell", prowess, "a creature spell") does not,
   *  or every own-cast payoff would hear every impulse draw. Set by derive (`impulseCast`); the matcher reads it in `eventSatisfies` (an origin-less consumer refuses the event). */
  originOnly?: true;
  /** THIS DAMAGE IS A REDIRECT (#1294): "the next 2 damage that would be dealt to you is dealt to any target instead" (Harm's Way, Glarecaster). The card deals no damage of its own; it hands damage that was coming at you to a target, so the
   *  removal role refuses it (`notRedirect`). Set by derive on the `non-combat-damage` emits of an action whose clause says "is dealt to ... instead"; never by the LLM. "Prevent ... then this card deals that much" (Refraction Trap) is not one. */
  redirect?: true;
  /** THIS DAMAGE HITS THE PLAYER WHO CONTROLS ITS DEALER (#1471): "that creature deals damage equal to its power to ITS CONTROLLER" (Backlash, Bomb Squad). Set by derive on a damage emit whose printed recipient is "its controller" /
   *  "their controller"; the recipient is then a plain `{control: any, player: true}`, which says nothing of whose. When the dealer is YOUR creature the player is you, so a trigger that needs an opponent hit refuses it (`directedReasons`). */
  toDealerController?: true;
  /** TRANSIENT (#1474), never stored: `actionEmits` marks the fight half whose recipient is the CARD ITSELF (`subject.self`); `deriveAbilities` removes the mark and, unless the ability is the card's own
   *  (not granted, not an instant/sorcery face, not a non-creature Saga chapter), the `self` with it. */
  fightHitSelf?: true;
  /** THIS `leaves` IS A TUCK: a permanent put into its owner's library (Condemn, Oust, Teferi, Hero of Dominaria -3). It left the battlefield, so a leaves payoff hears it, but the
   *  owner's quality ladder puts it BELOW a bounce (exile > destroy / sacrifice > bounce > tuck), which `quality.ts` `permanenceOf` reads. Set by derive (`actionEmits`); never by the LLM. */
  tuck?: true;
  /** THIS DEATH IS ONLY SOMETIMES (#1734, owner ruling 2026-11-22: "marked conditional"): the `dies` a non-combat damage emit records for the creatures it hits. Damage kills only what its amount allows (CR 704.5g: lethal damage is damage
   *  at least equal to toughness), so unlike a destroy the card does not promise the death. The matcher weighs a reason built on it below a certain one (`Reason.strength`, `Reason.conditional`), the way a gated effect it cannot read weighs
   *  `UNREAD_WEIGHT`. Set by derive (`damageDeathFill`); never by the LLM. Carried to the graveyard fill the death implies. */
  conditional?: true;
  /** THIS REMOVAL IS OF THE PERMANENT THE SAME CLAUSE PUT ONTO THE BATTLEFIELD (#1513): "Return target creature card from your graveyard to the battlefield. ... Exile it at the beginning of the next end step" (Dawn of the Dead, Whip of Erebos),
   *  "... Sacrifice that creature ..." (Footsteps of the Goryo), "... Return that creature to its owner's hand ..." (Zara, Ilharg). That permanent was not cast, so a card whose leave trigger exists only when it was cast
   *  (`Ability.castOnly`) is never what the removal takes. Set by derive on the `exiled` / `leaves` / `sacrifice` / `dies` emits of the pronoun's action; never by the LLM. */
  ofPut?: true;
  /** WHO DEALT THE DAMAGE — damage verbs only, and only on an AUTHORED emit.
   *
   *  A damage event has two participants and `subject` can only hold one of them. The engine had
   *  been using it for BOTH, inconsistently, and the mismatch cost the whole authored-damage
   *  channel its consumers:
   *
   *    implied `combat-damage` (implied.ts)  subject = the creature   -> the DEALER
   *    authored `deal-damage`  (emits.ts)    subject = "each opponent" -> the VICTIM
   *    a `damage-dealt` TRIGGER (derive.ts)  subject = "a source you control" -> the DEALER
   *
   *  So combat damage matched dealer-to-dealer and worked, while an authored damage emit was
   *  compared against a trigger naming the dealer and could never match. **Owner's witness: Impact
   *  Tremors deals 1 damage to each opponent and Ghyrson Starn triggers on "another source you
   *  control deals exactly 1 damage" — measured, Impact Tremors takes 10 incoming edges and forms
   *  ZERO outgoing ones in a deck holding six cards that trigger on damage.**
   *
   *  RECORDED IN THIS REPO ALREADY, one layer over: the CR 614 multiplier work states that
   *  "capturing 'a creature you control would deal damage' compares a dealer against an emit
   *  describing its VICTIM, and no edge would ever form". It was written there as a reason to refuse
   *  a multiplier's subject; nobody noticed the ordinary damage channel had the same hole.
   *
   *  ADDITIVE ON PURPOSE. `subject` keeps exactly the meaning it has today on every event, so no
   *  stored doc changes meaning and no existing edge moves; an emit that does not set this falls
   *  back to `subject`, which is the dealer for the implied combat case. */
  dealer?: SubjectFilter;
  /** The dealer named by a dies / leaves / sacrificed / exiled trigger's "it" (Stalking Vengeance: "Whenever another creature you control dies, it deals damage equal to its power") is no longer on the battlefield
   *  when it deals, so no self or host damage trigger (its own, or its Aura's) can hear it (CR 113.6: abilities of a permanent function only while it is on the battlefield). Stamped by derive (#1462); the
   *  matcher refuses the dealer as another card's self / host, and a "source you control" trigger still hears it. */
  dealerGone?: boolean;
  /** HOW MUCH DAMAGE -- a damage producer's `Ability.amount` ("1", "2", "X"), stamped by the matcher
   *  on an authored damage emit (`edges.ts` `baseEvents`). Never set by derive. Read only against a
   *  consumer's `amountIs`. */
  amount?: string;
  /** HOW MUCH DAMAGE THE CONSUMER REQUIRES -- its trigger's `amount` ("exactly 1", "5 or more"),
   *  carried onto the event the matcher builds from the trigger. A demand only: never on an emit. */
  amountIs?: { op: "eq" | "gte"; value: number };
  /** The consumer's trigger requires the damage to be dealt to a creature (`Ability.trigger.victim`). A demand only: never on an emit. */
  victimIs?: DamageVictim;
  /** The consumer's trigger names an OPPONENT's spell or ability as the cause (`Ability.trigger.cause`, #1277). A demand only: never on an emit. Every producer in a deck is yours, so none meets it (`eventMatches`). */
  causeIs?: "opp";
}

/** The closed set of recognized effect.kind labels. Extraction output is normalized to this
 *  set (via EFFECT_ALIASES); abilities whose kind is unknown after aliasing are dropped, since
 *  they are almost always a keyword the model mistook for an ability (e.g. "trample") or the
 *  emit-verb name pasted into effect.kind (e.g. "counter-added"). */
export const EFFECT_KINDS = [
  "token-generation",
  "damage",
  "player-life-loss",
  "lifegain",
  "drain",
  "draw-card",
  "forced-sacrifice",
  "pump",
  /** A NEGATIVE power/toughness modifier. Shaped like `pump` and meaning the opposite: Massacre Wurm,
   *  Toxic Deluge and Doomwake Giant are removal, not anthems, and reading them as anthems put a
   *  false claim on every creature in the deck. Measured 2026-08-20: **30 of 301 derived pump
   *  abilities (10%) carry a negative amount**, 186 corpus cards print "get -N/-N". Its own kind
   *  rather than a matcher-side gate because five readers consult this field — `mechanisms.ts` uses
   *  `pump` for four archetypes and `wincon.ts` for the go-wide finisher — and every one of them was
   *  wrong about these cards. */
  "debuff",
  // CR 613.1f: an ability-removing effect ("creatures lose all abilities"). A silence, never a claim.
  "ability-loss",
  "cost-reduction",
  "trigger-doubling",
  "graveyard-recursion",
  "clone",
  "token-doubling",
  "damage-multiplier",
  "tax",
  // ONE KIND MEANT FIVE THINGS UNTIL 2026-09-07. `top-manipulation` collected scry, surveil, mill,
  // search and (from PR #241) the two library-reordering rows -- 2,097 derived abilities on one
  // name, so a tutor, a self-mill engine and Sensei's Divining Top were indistinguishable to the
  // five readers that consult this field. The codebase said so twice in its own comments:
  // `edges.ts` kept scry and mill out of the tutor family with a subject test "without needing to
  // know the verb", and `mechanisms.ts` refused milling the Graveyard Matters category because
  // "the KIND cannot separate it from a fetchland".
  //
  // The name is RETIRED rather than kept for one of the five, so no reader can carry an old
  // assumption by accident. `search` and not `tutor`: PR #240 reverted a change that took the
  // community term's looseness seriously, and this vocabulary must not reintroduce it.
  "scry",        // CR 701.22 -- top N, any number to the BOTTOM. Never touches a graveyard.
  "surveil",     // CR 701.25 -- top N, any number to the GRAVEYARD. That half is conditional.
  "mill",        // CR 701.17 -- from the TOP of a library into a graveyard.
  "search",      // CR 701.23 -- look at a zone and find. 701.23b: the finding is optional.
  "top-set",     // No CR verb names it. Setting or reordering what you draw next.
  "counter-placement",
  "enters-with-counters",
  "mana-generation",
  "fast-mana",
  "ritual",
  "copy-spell",
  // CR 707.10: a spell, a permanent and an ABILITY are three copyable objects, and this is the third
  // (roadmap AC12, 2026-09-09). Gogo, Strionic Resonator, Lithoform Engine, Rings of Brighthearth
  // derived as `copy-spell` with no subject that said which abilities. `effect.subject.abilityKind`
  // says which; the matcher pairs the copier with every card in the deck that HAS one.
  "copy-ability",
  "speed-increase",
  // SPEED, the Start your engines! resource (CR 702.179) -- not `speed-increase`, which is the flat
  // tagger's old name for a haste grant and stays what it is.
  "speed",
  "flicker",
  "animate",
  "untap",
  "proliferate",
  "graveyard-hate",
  // A PROCESSOR (Battle for Zendikar's Eldrazi, 22 corpus cards): "put a card an opponent owns from
  // exile into that player's graveyard" (Ulamog's Nullifier, Ruin Processor, Blight Herder). The
  // demand is on cards an OPPONENT owns in exile, so the kind is keyed on the owner phrase in the
  // action's object, not on the zone move alone -- Oblivion Sower's lands "that player owns from
  // exile" are the same demand aimed at the battlefield, and a flicker returning YOUR exiled
  // creature is not. Fed by an `exiled` emit aimed at an opponent's cards (AF7b, 2026-09-16).
  "exile-processing",
  "extra-combat",
  // A keyword handed to OTHER permanents. Deliberately not attempted for a long time -- see
  // effect-kind.ts -- because hexproof/indestructible/ward are the `protection` deck ROLE and
  // flying/trample are evasion, and a near-miss kind is worse than silence. This is not a near-miss:
  // it says exactly what the card does. It earns edges only when the recipient names a SUBTYPE, so
  // "other Merfolk you control have ward" is a typal payoff and "creatures you control gain haste"
  // stays the ordinary-card claim it is.
  "keyword-grant",
  "type-grant",
  // The TERMINAL. 49 corpus cards say "you win the game" and the vocabulary could not express it:
  // 12 of the 38 derived thresholds gate a blank effect kind, 4 of them alt-win cards (Simic
  // Ascendancy, Revel in Riches, Hellkite Tyrant, Twenty-Toed Toad). Excluded from edges in
  // `ROLE_NOT_SYNERGY` -- winning makes the identical claim next to all 99 other cards, which is
  // the deck-role argument that took cost-reduction and tax out.
  "win-game",
  // ACTIVATION SUPPLY. An extra turn or a non-combat extra phase brings another untap step, which
  // is what a `{T}` ability needs to fire again. Kept apart from `extra-combat` because
  // `pressure.ts` reads that kind and an extra combat is not an extra untap.
  "extra-turn",
  "extra-phase",
  // AN EMBLEM GRANT (CR 114.2). Its own kind since 2026-09-08 -- it was `token-generation` for the
  // table's whole life, and an emblem is not a token (CR 111.1 vs 114.1). Forms an edge only to the
  // emblem NODE the card structurally creates (`createsReasons`, matcher), never to a token payoff.
  "emblem",
  // RETURNING A PERMANENT OR A SPELL TO ITS OWNER'S HAND (#802): Boomerang, Hullbreaker Horror,
  // Narset's Reversal, Remand. The subject's `zone` says which -- battlefield or stack. It makes the
  // card castable again and NOTHING MORE (owner, 2026-09-30): the recast still costs its mana, so a
  // bounce is a loop only when producers or discounts pay for it. A fact for loop economics, not a
  // free-recast synergy; until 2026-09-30 it derived an empty kind and the return was invisible.
  "bounce",
  // PLAYING FROM THE TOP OF YOUR LIBRARY (#856): Mystic Forge, Crystal Skull, Bolas's Citadel, Future
  // Sight, Experimental Frenzy. A static permission, parallel to casting from the graveyard
  // (`graveyard-recursion`), with the class it lets you play as its subject and `zone: library`. With
  // Sensei's Divining Top putting itself back on top, it is a recast loop. A fact for loop economics;
  // whether it links to its class is not ruled, so the pair channels read it as blank.
  "play-from-top",
  // ANOTHER LOYALTY ACTIVATION (#859): The Chain Veil, Oath of Teferi, Urza Assembles the Titans --
  // "activate ... twice", "as though none ... have been activated" -- and instant-speed activation
  // (Teferi, Master of Time; The Wandering Emperor), which is more activations per round. Subject:
  // your planeswalkers, or the card itself. The model answers `other` for every one, so it is read
  // off the printed sentence. A fact for loop economics (Teferi, Temporal Archmage's untap + The Chain
  // Veil); the pair channels read it blank.
  "extra-loyalty",
  // CHANGING THE TARGET OF A SPELL OR ABILITY (CR 115.7; #1266): Misdirection, Redirect, Bolt Bend, Willbender, Reroute,
  // Deflecting Swat. The subject is the spell and/or ability it redirects (`scope: "target"`, `type: "spell"`, `abilityKind`).
  // Your own COPY's new targets are not it (#491). The model answers `other` (or a misfiled `cost-modify`), so it is read off
  // the action's object. A fact kind like `bounce`: the pair channels read it blank; `stackInteraction` reads it raw.
  "retarget",
  // EVASION (CR 509.1b: a blocking restriction "may be created by an evasion ability"; #1315): "can't be blocked", "can't be blocked
  // except by Walls / creatures with flying or reach", "... by creatures with power 3 or greater", "... this turn", "... as long as ...".
  // The model stores `cant | be blocked ...`. NOT "can't block" (a drawback on the other side), NOT "must be blocked", and a payable
  // "unless defending player pays" stays `tax`. The subject is whoever cannot be blocked ("this creature" is `self`; a static keeps one
  // only when it names a class, so an Aura's host stays unnamed). A fact kind like `bounce`: the pair channels read it blank.
  "evasion",
  // RESTRICTION (CR 508.1c "effects that say a creature can't attack", CR 509.1b "effects that say a creature can't block"; #1315): "Enchanted creature can't attack
  // or block" (Pacifism, Arrest, Utopia Vow), "can't block" (Mishra's Domination's "Otherwise", Gravecrawler, Bedlam), "can't attack" (Moat). WHICH actions are on
  // `Ability.restricts`. A fact kind like `evasion`: the pair channels read it blank. NOT "can't be blocked" (evasion), NOT "can't attack you" (a tax, Propaganda), NOT
  // a requirement ("attacks each combat if able"), and a block narrowed to a class ("can't block creatures without flying") is left unread.
  "restriction",
  // TARGETING-BAN (CR 115.1 targets; CR 702.11 hexproof and CR 702.18 shroud are its keyword forms; #1423, owner ruling 2026-10-30): a SCOPED "can't be the target of ..." -- Shielding Plax and Canopy Cover
  // ("spells or abilities your opponents control"), Vines of Vastwood (this turn), Thrun and Gaea's Revenge ("nongreen spells or abilities from nongreen sources"), Spellbane Centaur, Artifact Ward ("abilities
  // from artifact sources"), Bartel Runeaxe ("Aura spells"), Ground Seal, Peace Talks. `effect.subject` is who is protected, `Ability.targetingBan` is by what and from whom. A fact kind like `restriction`: the
  // pair channels read it blank. NOT the keyword (hexproof / shroud is `keyword-grant`), NOT a narrowed or conditional ban (Wall of Shadows, Lurker), NOT Kaya's permission to target through hexproof.
  "targeting-ban",
  // GRAVEYARD-LOCK (CR 101.2: a continuous effect that says an event "can't" happen; #1266, owner ruling 2026-11-14): a STATIC prohibition on the cards in graveyards -- "Creature cards in graveyards
  // and libraries can't enter the battlefield" (Grafdigger's Cage, Soulless Jailer, Weathered Runestone, Kunoros), "Players can't cast spells from graveyards" (the same cards), "... or activate abilities of
  // cards in graveyards" (Ashes of the Abhorrent), "Your opponents can't play land cards from graveyards" (Tomik). The recurring graveyard hate that exiles nothing. A fact kind like `targeting-ban`: the
  // pair channels read it blank and no graveyardHate build category reads it (`answers.graveyard.recurring` does). NOT "Cards in graveyards can't be the targets of ..." (Ground Seal: protection,
  // `targeting-ban`), NOT a ban on casting from YOUR graveyard or a graveyard-count condition on attacking (Deep-Sea Terror).
  "graveyard-lock",
  // COUNTER-IMMUNITY (CR 701.6a: to counter a spell or ability is to cancel it; #1266, `protection.text`): "can't be countered" handed to spells OTHER than the card itself -- a class ("Creature spells you control can't be
  // countered": Rhythm of the Wild, Destiny Spinner; "Spells can't be countered": Lier, Leyline of Lifeforce, Root Sliver), the next spell ("The next spell you cast this turn": Mistrise Village, Insist, Overmaster), the spell a
  // mana pays for (Cavern of Souls, Boseiju, Delighted Halfling), a target spell (Vexing Shusher), abilities too (Spider-Punk) and only some counterspells ("by blue or black spells": Autumn's Veil). `effect.subject` is which
  // spells; `Ability.counterImmunity` is the rest. A fact kind like `targeting-ban`: the pair channels read it blank. NOT the card's own line ("This spell can't be countered", "Kevin can't be countered": a card that protects
  // only itself is not Protection, owner 2026-11-12) and NOT a conditional one (As long as ..., unless you pay).
  "counter-immunity",
  // PLAYER-LOCK (CR 101.2: a "can't" effect takes precedence; #1266, owner ruling 2026-11-14): a LASTING prohibition or limit on what PLAYERS can do -- "Players can't cast more than one spell each turn" (Rule of Law), "Your opponents
  // can't cast spells with the chosen name" (Alhammarret), "... during your turn" (Grand Abolisher, Kutzil), "Your opponents can't gain life" (Erebos), "can't search libraries" (Stranglehold), "Players can't untap more than one
  // land during their untap steps" (Winter Orb). `effect.subject.control` is whose players (`opp` or `any`), `Ability.playerLock` what is locked and whether it holds only on your turn. The stax pieces that were printed words
  // (`stax.text`). A fact kind like `graveyard-lock`. NOT a one-shot ("this turn", "until your next turn", "during that player's next turn": Orim's Chant, Silence), NOT a drawback on yourself ("You can't cast more than one
  // spell each turn"), NOT "can't lose the game" or "can't gain control", NOT a quoted grant or an emblem's line (CEILING).
  "player-lock",
  // TRIGGER-SUPPRESSION (CR 603.2: an ability triggers when its event happens; CR 603.6a enters, CR 603.6c leaves and dies; #1423, owner ruling 2026-10-30): "Creatures entering don't cause abilities to
  // trigger" -- Torpor Orb, Hushwing Gryff, Tocatli Honor Guard; "Creatures entering or dying" (Hushbringer); "Artifacts and creatures entering the battlefield" (Karn, Argent Defender, Doorkeeper Thrull);
  // "Permanents entering don't cause abilities of permanents your opponents control to trigger" (Elesh Norn, Mother of Machines; her other half DOUBLES your triggers and stays `trigger-doubling`).
  // `effect.subject` is the class whose event is muted, `Ability.suppresses` is which events and whose abilities. A fact kind like `restriction`: the pair channels read it blank (a Torpor Orb
  // is no more a payoff than an enters trigger is a producer of it). NOT a narrowed class ("backup abilities", "ward abilities"), NOT a condition, NOT "trigger an additional time".
  "trigger-suppression",
  // UNTAP-DENIAL (CR 502.3: "effects can keep one or more of a player's permanents from untapping"; #1423, owner ruling 2026-10-30): "Enchanted creature doesn't untap during its controller's untap step"
  // (Waterknot, Hold for Questioning, Encrust, Claustrophobia), "Islands don't untap during their controllers' untap steps" (Choke), "That creature doesn't untap during its controller's next untap
  // step" (Frost Trickster), "... for as long as you control this creature" (Icefall Regent). `effect.subject` is what stays tapped (the host of an Aura is `host`), `Ability.untapDenial` is
  // for how long. A fact kind like `restriction`: the pair channels read it blank. NOT the positive `untap`, NOT "you may choose not to untap" (a permission, Amber Prison), and a CONDITIONAL denial
  // ("if it has a depletion counter on it": Veldt; "As long as enchanted creature isn't legendary": Stunning Strike) is left unread.
  "untap-denial",
  // PREVENTION (CR 615.1a: "effects that use the word 'prevent' are prevention effects"; #1469): Fog, Circle of Protection: Red, Healing Salve, Kor Haven. `effect.subject` is who or what the damage would hurt (absent
  // for "all combat damage that would be dealt this turn" and for a list or an Aura's host: `host`), `Ability.prevention` is which damage, how much, for how long and from which source. A fact kind like
  // `restriction`: the pair channels read it blank, and the `prevented` emit it always carried (a payoff that hears damage being prevented) is unchanged. NOT "can't be prevented" (Lava Burst, Isengard
  // Unleashed: a prohibition of a replacement, left unread), and a redirect ("is dealt to any target instead", CR 614.9) is `damage-change`.
  "prevention",
  // DAMAGE-CHANGE (CR 614 replacement of damage that does NOT multiply it; #1469): `Effect.damageChange` says how: `reduced` (Benevolent Unicorn, Lashknife Barrier), `halved` (Ghosts of the Innocent), `capped`
  // (Divine Presence, Forethought Amulet), `fixed` (Equal Treatment), `increased` (Mijo, Ojer Axonil: a floor or an exact-amount raise, not the multipliers' "plus N"), `redirected` (CR 614.9: Harsh Judgment, Jade Monolith,
  // Goblin Psychopath, Shield Dancer). The multipliers (double, triple, plus) stay `damage-multiplier`. A fact kind like `restriction`: no burn demand, no damage trigger. Owner ruling 2026-10-22: a redirect is not removal.
  "damage-change",
  // LIFE-TOTAL-SET (CR 119.5: "If an effect sets a player's life total to a specific number, the player gains or loses the necessary amount of life to end up with the new total"; #1333, owner ruling
  // 2026-11-01): "Your life total becomes 26" (Providence), "each player's life total becomes the highest" (Arbiter of Knollridge), Worldfire, Biorhythm, Blessed Wind's 20, Torgaar's "half their starting
  // life total", Lich's Mirror and The Golden Throne's replacement. `effect.subject` is whose life total (you / each player / target player). No direction: the change is a gain or a loss as the total
  // demands, so NO emit and no role. A fact kind like `restriction`: the pair channels read it blank. NOT a set at an opponent or a target player to a printed number of 10 or less (Sorin Markov,
  // Vraska, Magister Sphinx: that is a `player-life-loss` and a `lose-life` emit), NOT "you lose all but 1 life" (Soulgorger Orgg: a loss), NOT a damage floor ("damage that would reduce your life
  // total to less than 1 reduces it to 1 instead": Ali from Cairo, Angel's Grace; no set happens, unclaimed).
  "life-total-set",
  // TO-HAND (CR 121.5: "If an effect moves cards from a player's library to that player's hand without using the word 'draw,' the player has not drawn those cards"; #1302,
  // owner ruling 2026-10-22): cards put from the TOP of your own library into your hand with no search -- Dark Confidant ("reveal the top card of your library and put that
  // card into your hand"), Ad Nauseam, Fact or Fiction (one pile), Impulse / Dig Through Time ("look at the top N ... put one / two of them into your hand"), Coiling
  // Oracle's hand branch. Card advantage, not a draw (a draw payoff does not see it) and not a tutor (no library search). `Ability.amount` is how many reach the hand
  // ("1", "2", "X", `pile`, `all`) and `Ability.chooses` marks a pick from a larger look. NOT a search (that is `search`), NOT a return from the graveyard or exile, NOT a
  // put into another player's hand, NOT a bounce. A fact kind like `bounce`: the pair channels read it blank.
  "to-hand",
  // BASE-PT-SET (CR 613.4b: layer 7b, "effects that set power and/or toughness to a specific number or value"; #1572, owner ruling 2026-11-08): a STATIC set of the BASE power and toughness of a whole class of creatures --
  // Graaz ("other creatures you control have base power and toughness 5/3"), March of the World Ooze (6/6), Kudo (2/2), Raised by Giants (10/10), Harmonious Archon (3/3), Sigarda's Summons, Humility (1/1).
  // `Ability.amount` is the set value ("5/3"), `effect.subject` the class. NOT a pump (it sets, it does not add: an anthem pairs with every creature, this pairs with the ones it raises) and NOT a debuff.
  // Single-target and until-end-of-turn sets, an Aura's host and a value that is a count or a mana value stay unread, as they were.
  "base-pt-set",
] as const;

export type EffectKind = (typeof EFFECT_KINDS)[number];

/** Common near-miss labels the LLM emits, mapped to the canonical EFFECT_KINDS member. These
 *  mirror the label merges baked into the gold set, so model output lands on the same target. */
export const EFFECT_ALIASES: Readonly<Record<string, EffectKind>> = {
  "counter-added": "counter-placement",
  "counter-placed": "counter-placement",
  "player-damage": "damage",
  "noncombat-damage": "damage",
  "non-combat-damage": "damage",
  "life-loss": "player-life-loss",
  lord: "pump",
  anthem: "pump",
  // `scry` and `surveil` were aliased onto `top-manipulation` here because they were not kinds.
  // They are kinds as of 2026-09-07, so an alias from each to itself would say nothing -- deleted
  // rather than left as a self-reference for a reader to puzzle over.
  blink: "flicker",
  flickering: "flicker",
  "exile-and-return": "flicker",
};

/** The closed set of recognized effect.scaling bases — how a payoff's amount scales. Extraction
 *  output is normalized to this set (via SCALING_ALIASES); unknown → "fixed" (no scaling). */
export const SCALING_BASES = [
  "fixed",
  "per-creature",
  "per-permanent",
  "per-graveyard",
  "per-cast-or-spell",
  "x-cost",
  "per-opponent",
  // "the amount of life you lost this turn" (Rowan, Scion of War), "for each 1 life your opponents
  // have lost this turn" (Rakdos, Lord of Riots): fed by whatever makes that player lose life.
  "per-life-lost",
  "unbounded",
] as const;

export type ScalingBasis = (typeof SCALING_BASES)[number];

/** Near-miss scaling labels the LLM emits, mapped to a canonical SCALING_BASES member. */
export const SCALING_ALIASES: Readonly<Record<string, ScalingBasis>> = {
  "for-each-creature": "per-creature",
  "per-creature-you-control": "per-creature",
  "for-each-permanent": "per-permanent",
  "for-each-artifact": "per-permanent",
  devotion: "per-permanent",
  "per-graveyard-creature": "per-graveyard",
  "per-spell": "per-cast-or-spell",
  storm: "per-cast-or-spell",
  "for-each-opponent": "per-opponent",
  "per-player": "per-opponent",
  x: "x-cost",
  combo: "unbounded",
  infinite: "unbounded",
};

/** WHAT a count of distinct characteristics counts, and the class it ranges over (#1680, #1785). `type` is card types (and permanent types), `creature-type` creature types, `colour` and `name` as printed. */
export interface DistinctCount { class: SubjectFilter; counts: "type" | "creature-type" | "colour" | "name" }

export interface Effect {
  /** Normalized to the closed EFFECT_KINDS set at validation time. */
  kind: string;
  subject?: SubjectFilter;
  /** Normalized to the closed SCALING_BASES set at validation time; absent → "fixed". */
  scaling?: string;
  /** WHAT the count counts, when the basis alone cannot say. `per-graveyard` covers Cavalier of
   *  Flame's land cards, Glamdring's instants and sorceries and Bonehoard's creatures alike, so an
   *  edge drawn off the basis would claim that milling anything feeds all three. Carries the zone
   *  and the owner too, so `graveyardFillMatches` can judge it like any other graveyard demand. */
  scalingSubject?: SubjectFilter;
  /** THE OTHER CLASSES OF A SUMMED COUNT (#811): "the number of artifacts you control plus the number of artifact cards in your graveyard" (Armix) has `scalingSubject` for the first and the rest here, in printed order, each with its own zone and owner. Absent for a count of one class. */
  scalingAlso?: SubjectFilter[];
  /** WHAT A `cost-reduction` BY ARTIFACTS YOU CONTROL MAKES CHEAPER (#1804): `spell` is the card's own cast (affinity, improvise, CR 702.41a, 702.126a), `ability` one of its activated abilities ("This ability costs {1} less to activate for each other artifact you control"), so a sentence can say so
   *  instead of "gets bigger". Set only on the cost reductions derive itself reads from those printed lines. */
  costOf?: "spell" | "ability" | "waterbend";
  /** A COUNT OF DISTINCT CHARACTERISTICS ("the number of colors among artifacts you control", "card types among other nonland permanents you control", "creature types among non-Borg creatures you control", "card types among cards in all graveyards")
   *  is raised when a thing joins the class WITH a characteristic the class lacks, not by the class growing, so a battlefield count names no class as a `scalingSubject` (owner ruling 2026-11-22, #1680: that made every member a `scales` partner). The UNIT it counts, and the
   *  class it ranges over, are kept HERE: `counts` says which characteristic is counted (`creature-type` and `type` are what a payoff that cares about creature types or card types reads, #1785). The type-grant readers (`usesGrantedType`, `usesCreatureType`) read
   *  the class: a grant that makes more things that class (Encroaching Mycosynth's artifacts for Karn, Maskwood Nexus's Allies for Earthen Ally) or adds a card type (The Flesh Is Weak's artifacts for Loot) really does raise the count.
   *  Set BESIDE `scalingSubject` where one is set, never instead of it: a creature-type count over a class that excludes no type keeps the changeling partner (Valiant Changeling) and a graveyard count keeps its class (Tarmogoyf, a mill raises it; owner rulings).
   *  Not set for planeswalker or basic land types, and a card-type count is read for "card types" and "permanent types" only. */
  distinctCount?: DistinctCount;
  /** A recursion that takes the card ON THE WAY IN: a replacement exiles what would go to an
   *  opponent's graveyard and this card plays it from exile (Dauthi Voidwalker, Valgavoth). The card
   *  never reaches the graveyard, so the reason must not say "bring back". Edges are unchanged by
   *  it; only the sentence reads it. */
  intercepted?: true;
  /** HOW A `token-doubling` REPLACEMENT CHANGES THE TOKENS (#1136), read from what follows "instead".
   *  The kind alone said "doubles" of Xorn (adds one more), Academy Manufactor (one of each), Divine
   *  Visitation (the same count, a different token) and Ojer Taq (triples). Absent on a doubler read
   *  off a bare "double"/"triple" verb: the sentence says "makes more tokens" then. */
  tokenMultiplier?: TokenMultiplier;
  /** WHAT A `damage-multiplier` DOES TO THE DAMAGE (#1345), read off the printed clause. The kind alone made every
   *  reason say "doubles the damage": Fiery Emancipation triples, Torbran adds 2, Benevolent Unicorn takes 1 off. Absent
   *  when the clause text was not at hand (the sentence says "changes the damage" then). A toughness-as-damage static
   *  (Doran) is told apart by its stat predicate, not by this field.
   *  ON A `damage-change` (#1469) it says how the damage is changed without multiplying: reduced, halved, capped, fixed, increased, redirected. */
  damageChange?: DamageChange;
  /** WHAT AN `animate` MAKES ITS OBJECT (#1364): "target land you control becomes a 3/3 Elemental creature" -> `{ type: "creature", subtype: "elemental", stats: 3/3 }`; "All lands are 1/1 creatures"; "a blue Fish".
   *  The RESULT of the change (types, subtypes, base P/T, colours), read off the printed clause. NEVER THE SUBJECT: `subject` is what is targeted or affected, and `spellTargeting` (matcher) reads a
   *  `scope: target` creature-typed subject as "aimed at a creature you control" (Brave the Wilds targets a land).
   *  READ ONLY BY THE KINDRED READERS (matcher `becomes-kindred.ts`): a lord that names a kindred reaches the permanent this animate makes one, and a count of the kindred counts it (an animated Golem as a Golem). NEVER BY `spellTargeting` or any reader that aims.
   *  Set on an animate whose printed clause states a result that reads, with a type or subtype. A SELF animate also keeps the result in its subject, as the store writes it, and `becomes` repeats it.
   *  ABSENT MEANS "NOT SAID", NOT "NOT A RESULT": a colour or a P/T alone, a type "of your choice", a copy, an "or" between alternatives (Tundra Kavu), coordinated noun phrases
   *  (Life and Limb), a name cut by a comma (Tenth District Hero) and a clause stating two different results (Primal Clay) are left unread. */
  becomes?: SubjectFilter;
  /** THE `becomes` LASTS (#1364, owner 2026-11-06: only a LASTING animate makes a kindred). CR 611.2a: no stated duration lasts until the game ends, a static lasts while it applies; "for as long as" and "until your
   *  next turn" last; "until end of turn", "until end of combat", "this turn" and any other "until" do not (Mutavault, the Keyrunes, the Gideons, Kamahl's Will). Set `true` only when it lasts; ABSENT MEANS TIMED OR
   *  UNKNOWN, never "permanent" (derive/animate-result.ts `animateLasts`). Read by the matcher's kindred readers alone. */
  becomesLasts?: true;
}

/** On a `damage-multiplier`: `twice`, `thrice` and `plus` ("that much damage plus N", the number is `Ability.change` when stated). A reduction, a fixed number, a redirect, a mill
 *  or counters are no damage multiplier since #1456; since #1469 a reduction, half, cap, fixed number, floor or redirect is the `damage-change` kind and carries `reduced`, `halved`,
 *  `capped`, `fixed`, `increased` or `redirected` here (a mill or counters stay plain triggers, #1465). */
export type DamageChange = "twice" | "thrice" | "plus" | "reduced" | "halved" | "capped" | "fixed" | "increased" | "redirected";

/** WHAT A `prevention` ABILITY PREVENTS (#1469, CR 615): the damage (all of it, combat only, noncombat only), how much ("all"; a number or "x" for a shield, CR 615.7; "next-instance" for the next time a source deals damage,
 *  CR 615.8), for how long (`this-turn` as printed; `continuous` for a static ability printing none), and from which source (`from`: "a red source", "creatures your opponents control", "target creature"). Who is hurt is
 *  `effect.subject`. Every field but `damage` is absent when the printed sentence does not state it. */
export interface Prevention {
  damage: "any" | "combat" | "noncombat";
  amount?: "all" | "next-instance" | "x" | number;
  duration?: "this-turn" | "continuous";
  from?: SubjectFilter;
}

export type TokenMultiplier = "twice" | "thrice" | "additional" | "one-of-each" | "replaced";

/** WHAT A CR 614 REPLACEMENT DOES TO THE NUMBER OF THE EVENT IT HEARS: adds `value` ("that much
 *  damage plus 2", "that many plus one") or multiplies by it ("double", "twice that many",
 *  "triple"). See `derive/replacement.ts` `changeOf`. */
export interface ReplacementChange { op: "plus" | "times"; value: number }

export type AbilityKind = "triggered" | "activated" | "static" | "on-cast";
/** The kinds a card can name as an OBJECT (CR 113.3 plus the two the cards single out). */
export type AbilityObjectKind = "activated" | "triggered" | "loyalty" | "mana";

/** How often an ability fires, per turn CYCLE — a full round of the pod. `per-turn` fires on every
 *  player's turn and so up to pod-size times a round; `per-cycle` fires only on yours. */
export type Repeats = "once" | "per-cycle" | "per-turn" | "repeatable" | "continuous";

/** A game-state marker (CR 702.179 speed today; monarch, initiative, city's blessing, day/night and
 *  a completed dungeon are the next members) and the value the ability needs it at. */
export type Marker = "speed" | "monarch" | "initiative" | "blessing" | "dungeon" | "night";
export interface Requirement { marker: Marker; min: number }

/** HOW MANY EVENTS ONE USE OF THE ABILITY SUPPLIES (edge magnitude spec 2026-09-29). The owner's
 *  example: Grand Crescendo at X = 6 fires Impact Tremors six times, an 8-mana creature once. An
 *  interval, never a point: "if you have infinite mana you can create infinite creatures". Absent
 *  when the amount is not recorded -- the matcher reads that as 1 and flags it. */
export interface EventCount {
  /** Events guaranteed per use. */
  floor: number;
  /** Events at most per use; null = unbounded. */
  ceiling: number | null;
  /** What an open ceiling grows with: X ("mana"), or the class a "for each" / board-wide effect counts. */
  scalesWith?: "mana" | SubjectFilter;
  /** A replacement that repeats the improved effect's own count ("twice that many"): the matcher
   *  reads the IMPROVED ability's count in its place. */
  sameAsImproved?: true;
}

/** One object an activation cost consumes, with how many (#806). See `derive/payment.ts`. */
export type CostObject = { amount: string; subject: SubjectFilter | { self: true; zone?: string } };
/** An activation cost, read -- `Ability.payment`. */
export interface Payment {
  /** The mana symbols, in printed order: "{1}{B}", "{X}{X}". */
  mana?: string;
  /** {T} and {Q}. */
  tap?: true;
  untap?: true;
  /** A planeswalker's loyalty cost: "+1", "-2", "0", "-X". */
  loyalty?: string;
  life?: string;
  /** #1993: life counted by the board, not printed as a number: War Room's "life equal to the number of colors in your commanders' color identity". Written on `Unit.cost` only; `Ability.payment` keeps the words in `other`. */
  lifeCount?: "commander-colors";
  sacrifice?: CostObject[];
  discard?: CostObject[];
  exile?: CostObject[];
  tapOther?: CostObject[];
  returnToHand?: CostObject[];
  removeCounter?: (CostObject & { counter?: string })[];
  other?: string[];
}

export interface Ability {
  kind: AbilityKind;
  /** WHICH FACE PRINTS THIS ABILITY — absent for the front face and for every single-face card,
   *  1 or more for a back face. From `segment.ts`'s own face counter, recomputed at derive time.
   *
   *  A multi-face card's `types`/`subtypes` are the UNION over its faces (right for what the
   *  permanent can BE), so an ability printed on a Land back and an ability printed on an Instant
   *  front were indistinguishable and both matched against that union. `Characteristics.faces`
   *  already fixed the same problem for IMPLIED events; this is the authored half. */
  face?: number;
  /** WHICH CLAUSE PRINTED THIS ABILITY (roadmap AJ4, spec C2). Stamped beside `face` in the derive
   *  loop, which already holds `clause.id`. The card page reads down the card -- each clause
   *  carrying the abilities it derived and the events those produce -- and without this the page
   *  can only ZIP the two lists positionally, which is wrong on every row of any card whose first
   *  clause derives nothing. Samut has 4 clauses and 3 abilities and every zipped row lies.
   *
   *  ABSENT ON AN IMPLIED ABILITY, which is read off characteristics rather than rules text and so
   *  has no printed line to attribute to (spec C4). */
  clause?: number;
  /** WHAT THE ABILITY AIMS AT (CR 115.1; #1648): one entry per target its clause names, in the order named (two targets of one class are two entries), read from the action objects that OPEN with "target" / "any target" /
   *  "up to two target ..." ("Target creature you control gains protection", "{T}: ... deals 1 damage to any target"). Only the class is kept (type, subtype, player, an `anyOf`): an entry with none
   *  is an UNTYPED target ("any target", "target player", a target whose words the grammar did not read), which could be anything. Absent: the clause aims at nothing. It is the producer-side
   *  fact a copier's "an ability that targets ..." demand (`SubjectFilter.targets` / `targetsOnly` on a copy-ability subject) is answered from. The effect's own subject cannot carry it:
   *  a keyword grant, a pump or a recursion whose subject derive reads as the recipient has no `scope: target` at all (Mother of Runes).
   *  CEILING: a target said inside a relative clause ("each creature target player controls") or after the first noun of the object is not read; "target creature ... and that creature" counts the first only. */
  targets?: Partial<SubjectFilter>[];
  /** WHERE THE CARD THIS ABILITY FINDS OR COUNTERS ENDS UP (#1301). On a `search` ability: the zone of the put that follows it in the same
   *  clause and names the searched card ("it", "that card", "them", "one", "a card named X", the search's own "a basic land card"):
   *  `hand` when the found card goes to hand, `battlefield` when it goes onto the battlefield (Rampant Growth, Farseek, and the opponent's land from Path to Exile / Assassin's Trophy;
   *  `effect.subject.control` says whose search it is). On a counter-spell ability: `library` from "put it on top of its owner's library instead"
   *  (top or bottom is not recorded). Read from the put whether the put derives an event of its own (`enters`, left untouched) or nothing (then the
   *  put is claimed by this field and is not in `CardTags.unclaimed`).
   *  ABSENT MEANS "NOT SAID", NOT "NOT A TUTOR": no such put in the clause; a search that exiles its card (Bring to Light); a stored model answer that
   *  folds the put into the search action (`search ... toZone hand`, which is unreliable: Bring to Light says `hand` and exiles), unless the grammar
   *  reading, which keeps the put, is the one the card derives from; a put from another zone (Distant Memories); and a search whose cards split over
   *  two destinations holds the FIRST only (Cultivate: `battlefield`, the other put is claimed with no field; Gifts Ungiven's "the rest" is not read), and so does a conditional alternative, "otherwise" / "instead": Archdruid's Charm and Treasure Chest read `battlefield`, Celestial Reunion `hand`, whichever branch is commoner. So `battlefield` is not by itself "this search is ramp". Nothing reads it yet: quality.ts's tutor
   *  and ramp roles, the goldfish search and edges.ts's search producer still treat every search alike. */
  toZone?: "hand" | "battlefield" | "graveyard" | "library";
  /** WHOSE LIBRARY A PRINTED SEARCH READS (#1266). On a `search` ability that came from a clause action with verb `search` (a printed "search ... library"),
   *  and only when a library is among the zones searched: `yours` when you search your own library (Demonic Tutor, Rhystic Tutor, "your library and/or graveyard"),
   *  `other` when the library is another player's ("that player's library", Sphinx Ambassador) or another player does the searching (Path to Exile, Scheming Symmetry,
   *  Pir's Whim). The tutor role reads `yours` only (owner 2026-10-21): a typed dig is not a tutor.
   *  ABSENT MEANS "NOT A PRINTED LIBRARY SEARCH": a `search` ability read off a `put` from the library (Commune with Nature, Hermit Druid; derive's `search` kind also covers
   *  typed digs, for edges), a search of a graveyard or hand only, a search of a pile cut from the library (Phyrexian Portal), and every other kind of ability.
   *  PER SEARCH ACTION: a multi-zone search ("graveyard, hand, and library") is one action, so every ability that action makes carries the value, and absent means no
   *  library among the zones that action searches. */
  librarySearch?: "yours" | "other";
  /** THE EFFECT APPLIES TO THE PERMANENT THIS CARD IS ATTACHED TO (#1315): an Aura's "enchanted creature / permanent" (CR 303.4, Aura), an
   *  Equipment's "equipped creature" (CR 301.5, Equipment). Set only on the effect kinds that are done TO a host -- `pump`, `debuff`, `keyword-grant`,
   *  `speed-increase`, `type-grant`, `ability-loss`, `animate`, `evasion`, `restriction`, and (#1469) `prevention` -- and only when the printed recipient IS the host: "enchanted creature gets +2/+0",
   *  "As long as enchanted creature is black, it gets +1/+1" (the `it`), and the "Otherwise, it gets -3/-3" half of an either-or Aura (Clutch of Undeath).
   *  Not set for another class on the same card (Inner Demon's "all non-Demon creatures get -2/-2", Vampirism's "other creatures you control"), for a class of
   *  enchanted creatures (the Magemarks' "creatures you control that are enchanted"), or for a player ("enchanted creature's controller").
   *  A MARKER AND NOT `effect.subject.status: ["enchanted"]` ON PURPOSE: a static ability with a subject emits a `static:<kind>` tag in edges.ts and can form
   *  whole-deck edges (see `namesItsTargets` and "A subject is attached ONLY when there is a kind" in derive.ts). No edge code reads this field; `effect.subject`
   *  is exactly what it was. It says the buff is a host effect, which is all a voltron reading needs; WHICH hosts an Aura accepts is `characteristics.enchants`.
   *  THE MARKER CARRIES NO POLARITY: a grant of defender, or a debuff, is `host` as much as a buff is; a reader that wants a buff filters the kind and the grant (`grants`, the sign of `amount`).
   *  ABSENT MEANS "NOT SAID", NOT "NOT A HOST EFFECT". CEILING: a trigger on "this creature or equipped creature" (Razorfield Ripper), a recipient list ("equipped creature and Zombies you
   *  control", Wand of Orcus), the inner pump of a quoted grant (Dragon Mantle), a base P/T setter (Aettir and Priwen, Belt of Giant Strength) and "doesn't untap" (Venarian Gold) carry none. */
  host?: true;
  /** THE HOST LOSES EVERY ABILITY (#1266, #566): a STATIC `ability-loss` with `host` whose clause prints "loses all abilities", "loses all other abilities" or "loses all other card types and abilities" (Frogify, Honest Work,
   *  Imprisoned in the Moon, Stop Cold). The activation lock of Arrest ("its activated abilities can't be activated") is an `ability-loss` on the host too and carries no mark. Read by `removal.neutralise` and
   *  `answers.neutralise` (`hostEffect.stripsHost`). Only `true` is written.
   *  CEILING: "loses all land types and abilities" (Lithoform Blight) strips its host but is not read, so it carries no mark. */
  stripsHost?: true;
  /** THE CLAUSE THAT GRANTS THIS ABILITY (#1315). On an ability derived from a QUOTED ability another clause hands over (Sunbond's "Enchanted creature has 'Whenever you gain
   *  life, put that many +1/+1 counters on this creature.'"), the id of the granting clause (`segment()`'s `granted` clause and its `parentId`): the granting clause's own
   *  ability is a `keyword-grant` with empty `grants` and says nothing of what is granted, so a reader that must judge the grant (a buff or a curse) follows this to the
   *  abilities that say it. Additive. Edge code reads it once: `auraHostLeaves` (#1417) feeds a granted host trigger only on the host's own event. ABSENT on every ability no clause grants. */
  grantedBy?: number;
  /** THIS ABILITY EXISTS, OR CAN FIRE, ONLY IF THE CARD WAS CAST (#1513). Primeval Spawn ("If this creature would enter and it wasn't cast or no mana was spent to cast it, exile it instead") is never on the battlefield
   *  any other way, and Thief of Existence's leave trigger is granted by its own cast trigger ("... Thief of Existence gains 'When this creature leaves the battlefield, ...'"). So is a leave trigger that returns what a cast-only exile took (#1581: Hypnox's "if you cast it from your hand, exile all cards from target opponent's hand", the Champions' exile in the additional cost): it fires, but returns nothing for a card that entered any other way. Stamped by derive on a TRIGGERED ability;
   *  read once, by the matcher's self-trigger identity gate: a leave that a producer inflicts on a permanent it put onto the battlefield (`GameEvent.ofPut`) is not this card's. ABSENT means not said. */
  castOnly?: true;
  /** AN AURA'S OWN LEAVES / DIES TRIGGER WHOSE EFFECT NAMES THE PERMANENT IT WAS ATTACHED TO (#1513): "When this Aura leaves the battlefield, destroy enchanted creature" (Parallax Dementia), "enchanted permanent's controller
   *  sacrifices it" (Reality Acid). An Aura that leaves because its host did (CR 704.5m) finds the host gone, so the matcher's host-leaves route (`auraHostLeaves`) does not feed it. ABSENT means not said. */
  actsOnHost?: true;
  /** WHICH ACTIONS A `restriction` ABILITY FORBIDS (#1315): `attack`, `block`, or both ("can't attack or block"). Only on an ability of effect kind `restriction`. */
  restricts?: ("attack" | "block")[];
  /** THE `restriction` IS THE CARD'S OWN (#1685): "This creature can't block", "Grakk can't attack or block" (CR 508.1c, 509.1b), not a class's ("Creatures your opponents control with counters on them can't attack or block") nor an Aura's host.
   *  Static only. Read once, by the matcher's `producerEvents`: such a card supplies no implied `attacks` (or `blocks`) event for the actions `restricts` names. ABSENT means not said. */
  selfRestricts?: true;
  /** WHAT A `prevention` ABILITY PREVENTS (#1469; CR 615). See `Prevention`. ABSENT on every other ability. */
  prevention?: Prevention;
  /** WHAT A `targeting-ban` ABILITY KEEPS FROM TARGETING IT, AND WHOSE (#1423; CR 115.1, hexproof CR 702.11, shroud CR 702.18). `by` is `spell`, `ability`, both ("spells or abilities"), or `activated-ability`
   *  (Peace Talks: "spells or activated abilities"). `source` is the filter on the SOURCE of the spell or ability: `control: "opp"` for "your opponents control" (Shielding Plax), else `any` (Ground Seal, shroud);
   *  `colors` / `notColors` (WUBRG letters) for "blue spells or abilities from blue sources" (Spellbane Centaur) and "nongreen" (Thrun, Gaea's Revenge); `type` for "abilities from artifact sources" (Artifact Ward);
   *  `subtype: ["aura"]` for "Aura spells" (Bartel Runeaxe). Who is PROTECTED is `effect.subject` (absent when the line names a list, "players and permanents", or an Aura's host: `host`).
   *  ABSENT on every other ability. A hexproof-like fact: the pair channels read the kind blank. */
  targetingBan?: {
    by: ("spell" | "ability" | "activated-ability")[];
    source: SubjectFilter;
  };
  /** WHICH EVENTS A `trigger-suppression` ABILITY STOPS FROM CAUSING TRIGGERS, AND WHOSE ABILITIES (#1423; CR 603.2, 603.6a, 603.6c). `events` are the trigger words `enters`, `dies`, `attacks`, `leaves`, or `any`
   *  when the line names no event; `controller` is whose abilities are muted: `opp` for "abilities of permanents your opponents control" (Elesh Norn, Mother of Machines), `you`, else `any` (Torpor Orb). The
   *  class whose event is muted (creatures; artifacts and creatures; permanents) is `effect.subject`. ABSENT on every other ability. */
  suppresses?: {
    events: ("enters" | "dies" | "attacks" | "leaves" | "any")[];
    controller: Control;
  };
  /** WHAT A `player-lock` ABILITY LOCKS (#1266; CR 101.2): `locks` names each thing players can't do -- `cast-limit` ("cast more than one spell each turn"), `cast-ban` (spells of a name, a type, a value, a zone or a time), `draw`,
   *  `draw-limit`, `search` (libraries), `gain-life`, `play-land`, `pay-cost` (pay life or sacrifice to cast or activate), `cycle`, `counters` (get counters), `loyalty` (activate loyalty abilities), `activate` (activate
   *  abilities of permanents, or abilities that aren't mana abilities) and `untap-limit` ("untap more than one land during their untap steps"). `yourTurn` is written only when the ban holds "during your turn". Whose players is
   *  `effect.subject.control`. ABSENT on every other ability. */
  playerLock?: {
    locks: ("cast-limit" | "cast-ban" | "draw" | "draw-limit" | "search" | "gain-life" | "play-land" | "pay-cost" | "cycle" | "counters" | "loyalty" | "activate" | "untap-limit")[];
    yourTurn?: true;
  };
  /** FOR HOW LONG AN `untap-denial` ABILITY KEEPS ITS SUBJECT TAPPED (#1423; CR 502.3). `continuous`: every untap step while the effect lasts ("doesn't untap during its controller's untap step": an Aura, a
   *  static); `next-untap-step`: just the next one, or the next `steps` ("next two untap steps", written only above 1); `as-long-as`: a printed duration ("for as long as you control this creature", "for as long
   *  as this artifact remains tapped"). WHAT stays tapped is `effect.subject` (an Aura's host is `host`; a pronoun or a list is unnamed). ABSENT on every other ability. */
  untapDenial?: {
    duration: "continuous" | "next-untap-step" | "as-long-as";
    steps?: number;
    /** The denial holds only while a printed condition does ("if it has a sleep counter on it", "unless that player is the monarch", "As long as you control another snow permanent, ..."; owner 2026-11-14, #1266: a conditional denial on permanents that are not your own is stax). Written only as `true`. */
    conditional?: true;
  };
  /** WHAT A `counter-immunity` ABILITY ADDS TO ITS SUBJECT SPELLS (#1266; CR 701.6a): `abilities` when abilities are covered too ("Spells and abilities can't be countered", Spider-Punk), `next` when it is ONE spell, the next one
   *  cast or the one a mana pays for (Insist, Cavern of Souls), `by` when only some counterspells are stopped ("by blue or black spells", Autumn's Veil: `colors` / `notColors`, WUBRG letters). ABSENT when none applies. */
  counterImmunity?: { abilities?: true; next?: true; by?: { colors?: string[]; notColors?: string[] } };
  /** AN EMBLEM THE CARD GETS LOCKS PLAYERS (#1266, owner 2026-11-14): the emblem's quoted line is a `player-lock` ("Your opponents can't cast noncreature spells": Narset Transcendent; "can't untap more than two permanents": Dovin Baan). Marked on the card's `emblem` ability, because the lock itself derives on the emblem's own node, which no card rule reads. Written only as `true`. */
  emblemLock?: true;
  /** A `to-hand` ABILITY'S CARDS REACH THE HAND BY A PICK (#1302): somebody chooses which of at least two looked-at or revealed cards go to your hand -- "look at the top four
   *  cards, put one of them into your hand" (Impulse), "put two of them" (Dig Through Time), "you may reveal a historic card from among them and put it into your hand". `amount`
   *  says how many. Only `true` is written. ABSENT: the one card a reveal turned up (Dark Confidant, Coiling Oracle, Demonic Consultation), a pile (Fact or Fiction: `amount`
   *  is `pile`), everything just singled out (`amount` `all`), and a card chosen at random. The Impulse line (owner ruling 2026-10-02: choosing one of the top N is card
   *  selection) is `chooses` with `amount` "1". */
  chooses?: true;
  /** THIS `search` ABILITY IS A DIG THAT PUTS CARDS FROM THE TOP OF YOUR LIBRARY INTO YOUR HAND (#1302, owner 2026-10-22): "If it's a Zombie card, you may reveal it and put it into your hand", "reveal a land card from among
   *  them and put it into your hand", "reveal cards until you reveal a creature card". A dig restricted to a class stays `search` for the tutor EDGES (a Zombie dig is worth more with Zombies) and is ALSO hand-fill
   *  ("Cards to hand"); the value is how many cards reach the hand, in `to-hand`'s `amount` vocabulary ("1", "2", "X", `pile`, `all`). `Ability.amount` is untouched. Absent on every other ability, and on a
   *  PRINTED search of your library (Demonic Tutor: `librarySearch`), which stays a tutor. Read by the hand-fill role through `effectKind.toHand`. */
  toHand?: string;
  /** A `to-hand` OR typed-dig ability that REVEALS UNTIL A NAMED CARD (#1302, owner 2026-10-22): "Choose a card name. Reveal cards from the top of your library until you reveal a card with that name. Put that card into your
   *  hand" (Demonic Consultation, Divining Witch, Spoils of the Vault). A tutor in effect with no printed search, so the tutor role reads this marker. NOT "put all of them with that name" (Desperate Research, Tamiyo,
   *  Wood Sage), which may find nothing and is hand-fill. Only `true` is written. */
  named?: true;
  /** A `to-hand` OR typed-dig ability that NETS ZERO CARDS (#1302, owner 2026-10-22): it replaces a draw ("If you would draw a card, you may instead ... reveal cards ...": Abundance, Underrealm Lich, Tomorrow) or swaps with the
   *  top of the library (Scroll Rack). Card selection, not hand-fill. Only `true` is written. */
  netZero?: true;
  /** THE CLAUSE EXILES CARDS FROM THE TOP OF YOUR LIBRARY AND LETS YOU PLAY THEM (#1266, the impulse draw): "Exile the top two cards of your library. Until the end of your next turn, you may play those cards" (Light Up the Stage),
   *  "exile the top card of your library. You may play that card this turn" (Count on Luck). Stamped on the ability of that clause whose emits include an `exiled` from YOUR library, read by the impulse-draw role (`abilityMark`).
   *  Only `play`: "you may cast" is not read (Aminatou's Augury, Apex of Power), as the printed pattern it replaced did not. It also carries a cast emit marked `originOnly` (#1665, owner ruling 2026-11-17), where the card has no cast of its own.
   *  Only `true` is written. */
  impulse?: true;
  /** THE CLAUSE LOOKS AT THE TOP CARDS OF A LIBRARY (#1266): "look at the top four cards of your library" (Impulse, Dig Through Time, Armored Skyhunter) and a manifest dread, which looks at the top two. Stamped on every ability
   *  of that clause; read by the card-selection role (`abilityMark`). The clause layer records no "look" action, so a clause that derives no ability carries no mark (Aladdin's Lamp). Only `true` is written. */
  looksAtTop?: true;
  /** A REPLACEMENT EFFECT WHOSE RESULT IS AN EVENT OF ITS OWN, NOT A MULTIPLIER (#1465; CR 614.1a: "instead" makes it a replacement effect, not a triggered ability, CR 603.1): Undead Alchemist, Szadek, Soul-Scar Mage.
   *  The ability keeps its trigger (the replaced damage) and its kind so the pair readers hear the damage and the mill / counter placement, but it is no TRIGGERED ABILITY to copy (`copies:triggered`) or to double
   *  (trigger-doubling). Distinct from `replacement`, which marks a multiplier. Only `true` is written. */
  replacementResult?: true;
  /** Present for triggered abilities. "enters or attacks" = one trigger, two verbs. */
  trigger?: {
    verbs: Verb[];
    subject: SubjectFilter;
    /** One firing per batch, however many objects it holds (CR 603.2c). Two meanings: "Whenever ONE OR MORE ... enter" batches the trigger SUBJECT, and on a `becomes-blocked`
     *  trigger "by one or more <class>" / "by two or more creatures" batches the BLOCKERS (CR 509.3e; see `blocker`). One flag cannot say both, so a becomes-blocked trigger
     *  that prints "one or more" in its subject AND a "by <class>" phrase is REFUSED (`narrowing:becomes-blocked`) rather than guessed. */
    batched?: true;
    /** WHO BLOCKS (#1381): the filter on the BLOCKING creature(s) of a `becomes-blocked` trigger that prints "by ..." -- "becomes blocked by an artifact creature" (Ogre Leadfoot),
     *  "by a creature" (`{type: "creature"}`, the class that can block at all, CR 509.1a). The trigger `subject` stays the creature that BECOMES blocked. Absent on a plain "becomes blocked"
     *  (CR 509.3c: once a combat, however many block) and on every other trigger. With `batched` it fires once however many matching creatures block ("by one or more black
     *  creatures", "by two or more creatures": CR 509.3e); without it, once per blocker (CR 509.3d). A threshold other than one ("two or more") is not carried, only that the
     *  trigger is once a combat. Becomes-blocked has no producer (owner 2026-10-27), so no edge reads this: `repeats` does. */
    blocker?: SubjectFilter;
    /** HOW BIG THE EVENT MUST BE: Ghyrson Starn's "deals exactly 1 damage" (`eq` 1), Dragonborn
     *  Champion's "deals 5 or more damage" (`gte` 5). Damage triggers only, read off the printed
     *  trigger head (`derive/event-amount.ts`). The matcher compares it with a damage producer's
     *  `GameEvent.amount` and refuses a producer whose size is unknown. Absent on every trigger that
     *  prints no size. */
    amount?: { op: "eq" | "gte"; value: number };
    /** WHO THE DAMAGE MUST BE DEALT TO, when the printed trigger names a creature (#1465, Soul-Scar Mage: "deal noncombat damage to a creature an opponent controls" is `opponent-creature`). Read by the matcher, which refuses a damage
     *  producer aimed only at players. Written by damage-result triggers and, since #1458, by damage MULTIPLIERS that print a recipient (Torbran: `opponent-or-permanent`); every other damage trigger leaves the recipient open. */
    victim?: DamageVictim;
    /** THE TRIGGER WATCHES THE PERMANENT THIS CARD IS ATTACHED TO (#1471): "Whenever enchanted creature deals damage, you gain that much life" (Armadillo Cloak, Spirit Link), "equipped creature" (Neko-Te). Written on damage triggers only;
     *  the subject is a plain creature (the host's identity is not a filter), so this is the one record that it is the HOST and not every creature. The matcher then hears only a damage producer whose dealer can be a creature you control. Since #736 it is also written on a
     *  dies / leaves trigger ("When enchanted creature dies", Fungal Fortitude, Skullclamp): the matcher then judges the death as a creature of yours (unless the Aura goes on an opponent's creature), so a producer that can only kill an opponent's creature is not heard. */
    host?: true;
    /** BATTALION (#1082, owner 2026-11-06): "Whenever this creature and at least two other creatures attack" is this card's OWN attack trigger (`subject.self`); the other attackers are recorded here and NOT checked,
     *  the way `oncePerTurn` is a cap and not a narrowing (an explicit exception to the 2026-10-01 rule that an unrepresented narrowing refuses the claim). Only that exact shape; "at least one other",
     *  a class ("other Warrior"), "different players" and "equipped creature and ..." still refuse. */
    alongside?: { atLeast: number };
    /** A REFLEXIVE TRIGGER (CR 603.12, #1565): "you may sacrifice it. When you do, ..." The store numbers the "When you do" sentence as the previous sentence's event (`sacrificed`), so the
     *  trigger reads like "whenever <subject> is sacrificed" -- but it follows only the sacrifice THIS card's own resolving ability just made, never another card's outlet. The matcher
     *  forms no event demand from it (the card pays its own cost); its emits still supply. Written on a `sacrifice` trigger only; only `true` is written. */
    reflexive?: true;
    /** THE EVENT IS CAUSED BY AN OPPONENT'S SPELL OR ABILITY (#1277, owner 2026-11-23): Sacred Ground's "Whenever a spell or ability an opponent controls causes a land to be put into your graveyard from the battlefield". Only `"opp"`, only on a `dies` trigger of
     *  a permanent YOU control, read off that printed phrase. The matcher hears no producer that you control (your own Strip Mine, a fetchland's sacrifice), and `ramp.landPut` reads it: a land that returns only after an opponent took it is retention, not a land drop.
     *  The discard family ("causes you to discard this card") is not read: those triggers stay refused. */
    cause?: "opp";
  };
  /** THIS ABILITY CLAIMS NO CARDS, AND IS STILL AN ABILITY OF ITS KIND (#1264). One stored field for the two
   *  classes derive can decide from the card alone; the matcher reads it in one place (`claimsNothing`,
   *  `matcher/src/claims.ts`). The ability KEEPS ITS KIND AND ITS SLOT (roles, themes, counts and the ability
   *  indices other readers hold are positions), and the matcher forms no pair reason from it. Not stored here:
   *  `FACT_KINDS` (a per-channel effect-kind rule) and `ownBoardKill` (it depends on the deck).
   *  - `"refused-trigger"`: the #1253 narrowing, below.
   *  - `"self-loss"`: the #1252 owner ruling. An ability whose ONLY effect is that its controller loses the
   *    game (Phage the Untouchable, the Pacts' upkeep payment) is a drawback nobody builds toward. Its emits
   *    still reach a RESCUE consumer (a `loses-game` trigger of `control: "you"`) and no other.
   *  - `"mana-rider"` (#1423, #1426): an ability that is the RIDER of an activated MANA ABILITY -- Cinder Marsh's "{T}: Add {B} or {R}. This land doesn't untap during your next untap step.", Llanowar Wastes'
   *    "{T}: Add {B} or {G}. This land deals 1 damage to you.". Everything one printed mana ability does is part of it (CR 605.1a), and it never uses the stack, so it cannot be targeted or copied (CR 605.3b),
   *    but the engine models the rider as a second `activated` ability, which a copier would be offered (`copies:activated`). Set on any non-mana-generation `activated` ability that shares the clause and the
   *    activation cost of a `mana-generation` ability, unless something in that group targets, is a loyalty ability, or moves a card to or from a library by its cost or effect (CR 605.1a: then it is no mana ability: Deathrite Shaman, Chromatic Sphere's draw, Millikin's mill, Selvala). A draw in a DELAYED trigger is not the ability's effect (CR 603.7a): Astrolabe stays stamped. `abilityIsKind` counts it as no ability
   *    to copy; its emits are untouched, so the damage still reaches a payoff that watches it. Activated only: a triggered rider is not stamped (CR 605.1b needs the trigger to come from mana).
   *  Both: `"refused-trigger"` wins.
   *
   *  `"refused-trigger"`: THE TRIGGER THIS ABILITY WAITS ON WAS REFUSED, AND THE ABILITY POINTS BACK AT AN OBJECT WITH NO CLASS (#1253).
   *  "Whenever a spell or ability an opponent controls causes you to discard cards this turn, return THOSE
   *  CARDS from your graveyard" (Pure Intentions): the grammar refuses the narrowing (`unknownTriggers`:
   *  `narrowing:discarded`, `if:dies`, ...) and the ability derives with `kind: "triggered"` and NO `trigger`,
   *  while its emits still say `ref: "trigger"` over a `control: "any"` subject with no type -- "those cards"
   *  with the one thing that defined them gone. Read as written that is every card, so a refused trigger
   *  became a silent WIDE claim. The `restricted` rule one layer over: KEEP THE ABILITY AND ITS KINDS (roles,
   *  themes and counts read those) and CLAIM NO CARDS -- the matcher forms no pair reason from this ability
   *  on either side.
   *
   *  Set only when `ref: "trigger"` appears in the ability's emits or effect AND the object's class is
   *  gone: the ref'd subject names no class (no type, subtype, keyword, counter ...) AFTER the refused
   *  trigger's own subject has been copied onto it, or the refusal is an `if:` that tests the OBJECT ("if
   *  it was enchanted or equipped", "if it was cast"). A refusal that read only timing or a count ("attacks
   *  alone", "second spell each turn", "if it's not their turn", "deals damage to you") leaves "a creature
   *  you control" exact and the ability keeps its claim (owner ruling): Squall's "it gains double strike"
   *  is a creature you control and is NOT flagged. A refused trigger whose ability never names the trigger
   *  object claims what it always did (a saga chapter's token is still a token).
   *  ONE THING STILL SEES IT: a flagged ability is a triggered ability (CR 603.1), so it still counts
   *  as one for the `copies|-|triggered|-` key a copier is offered.
   *  ALSO SET (#1592), by the same rule, on an ability of ANY kind whose action is printed behind a temporary or delayed trigger that was refused or not read AND names that trigger's object
   *  ("+1: Until your next turn, whenever a creature deals combat damage to Vraska, destroy THAT CREATURE"; Dynaheir's "copy THAT ABILITY"; Gaze of Pain's "have IT deal damage"): the spell or ability only
   *  sets the trigger up (CR 603.7a), and with the trigger gone the object it points back at has no class. An effect behind the trigger that names no such object keeps its claim (Benefactor's Draught's
   *  "draw a card", Brass Infiniscope's draw and life), as does everything printed before the trigger. */
  claimsNothing?: "refused-trigger" | "self-loss" | "mana-rider";
  /** The ability prints "This ability can't be copied" (Gogo, Master of Mimicry): no copy-ability effect reaches it (CR 707.10). Set by derive from the ability's own clause. */
  uncopiable?: true;
  /** A numeric condition on WHEN the ability is on — The Millennium Calendar's "when there are
   *  1,000 or more time counters", Chrome Steed's "as long as you control three or more artifacts",
   *  Urza's Workshop's "activate only if you control three or more artifacts", Gadrak's "can't
   *  attack unless you control four or more artifacts". Absent means the ability states no count,
   *  which is the overwhelming majority; see `threshold.ts` for the shapes deliberately excluded.
   *
   *  ON THE ABILITY, NOT THE TRIGGER (2026-09-16). It lived on `trigger` for a month, and a static
   *  or an activated ability had nowhere to carry the count it is gated on -- Gadrak derived no
   *  ability at all and Inventors' Fair's upkeep trigger carried `thresholdSubject: artifact` into a
   *  matcher that read it only on a win condition (recall v6 #77, v7 #79). One slot for the one
   *  fact, whichever ability kind states it: CR 603.4 for the intervening if, 611.3a for a static's
   *  condition, 602.5 for an activation restriction.
   *
   *  It records HOW MANY and never OF WHAT. For Calendar the trigger's own `subject.counter` supplies
   *  the resource; for "if you control four or more lands" `thresholdSubject` does. A consumer must
   *  not assume the threshold's subject is the trigger's subject.
   *
   *  `thresholdSubject` is the noun the threshold counts, when it names a class of permanent
   *  someone controls — see `thresholdSubjectFor`. Present only alongside `threshold`, and only
   *  sometimes even then: "if you control ten or more Treasures" carries one, Cabal Ritual's "seven
   *  or more cards in your graveyard" carries none (a zone-scoped card count has no `type`/`subtype`
   *  to parse), "thirteen cards in your hand" is refused on purpose because no `SubjectFilter` can
   *  express a hand-size condition, and an EVENT count ("you've cast three or more spells this
   *  turn") is refused because a card's type line cannot satisfy it. Its `control` is read from the
   *  words before the number: "you control" / "an opponent controls" / "on the battlefield". */
  threshold?: { atLeast: number };
  /** WHAT `threshold` counts, when it names a class of permanent someone controls -- see the note
   *  above and `thresholdSubjectFor`. The matcher joins it against a card's printed characteristics
   *  under the board-count gate (`boardCountNarrows`): Sol Ring counts toward Gadrak's four
   *  artifacts; a whole-deck type, a basic land type and an opponent's board form nothing. */
  thresholdSubject?: SubjectFilter;
  /** A DIVERSITY threshold: "four or more card types among cards in your graveyard" (delirium: Dragon's Rage Channeler, Traverse the Ulvenwald), "creature types among creatures you control". It counts DISTINCT types, not cards, so it is no `thresholdSubject`
   *  (a fill adds one card, not one type; see `thresholdSubjectFor`) and no board count the matcher can judge a card's printed characteristics against. `counts` is the unit, `class` the cards it ranges over (zone and owner for a graveyard).
   *  Present only alongside `threshold`, and only when the counted cards are in a graveyard or on a battlefield: "card types among cards exiled with this creature" (Keen-Eyed Curator) and "among the sacrificed permanents" (Baba Lysaga) state none (#1785). */
  thresholdDistinct?: DistinctCount;
  /** An activated ability's activation cost, verbatim as `segment.ts` split it out of the body —
   *  "{X}{X}, {T}", "{T}, Sacrifice a creature". Unparsed on purpose: this records what the card
   *  says, and what a cost MEANS for a loop's economy is sub-project B's question.
   *
   *  Empty string means "activated, no cost recorded"; absent means "not an activated ability".
   *  The distinction is load-bearing — it is the difference between a free sacrifice outlet and a
   *  static ability. */
  cost?: string;
  /** `cost`, read (#806, DERIVE 207): mana, {T}/{Q}, loyalty, life, and what is sacrificed,
   *  discarded, exiled, tapped or has counters removed, each with a count. A part it cannot read is
   *  kept verbatim in `other`, never dropped. See `derive/payment.ts`. */
  payment?: Payment;
  /** The CR keyword abilities a `keyword-grant` hands out, lowercased: ["undying"], ["haste",
   *  "hexproof"] (#857, DERIVE 213). The effect subject says who gets them. */
  grants?: string[];
  /** THE GRANT LANDS ON THE CARD ITSELF (#1266): "This creature gains indestructible until end of turn" (Adanto Vanguard), "Dragonlord Ojutai has hexproof as long as it's untapped", the "It gains ..." after a sentence naming
   *  the card and no target (Hungering Puppetbeast). Set beside `grants` (`derive/grants-self.ts`), and only when EVERY sentence of the clause that hands over one of those keywords has the card as its recipient.
   *  A MARKER AND NOT `effect.subject.self` ON PURPOSE, as `host` is: a subject on a grant forms edges, and `effect.subject` is exactly what it was. No edge code reads this; the protection ROLE does (a keyword
   *  the card gives itself protects nothing else, the Sylvan Caryatid rule). ABSENT MEANS "NOT SAID": a grant to others, a recipient the reader does not resolve, and every ability of a QUOTED clause (`grantedBy`). */
  grantsSelf?: true;
  /** The type a `type-grant` hands out, lowercased and singular: "food" (Gourmand's Talent, Ragost), "clue" (Senator Peacock), "equipment" (Dan Lewis) (#1568, owner ruling 2026-11-08). Present only on a type-grant whose
   *  printed text names it ("are Foods in addition to their other types"). `effect.subject` says who gets it; for a whole non-creature class the matcher pairs the GRANTED type with the cards that use it. */
  grantsType?: string;
  /** WHAT KIND OF CHOICE A `type-grant` HANDS OUT, when the type it gives is the one chosen as the permanent entered (#1570): "creatures you control are the chosen type in addition to their other types" (Leyline of Transformation, Conspiracy, Arcane Adaptation) is `creature-type`; "lands you control
   *  are the chosen type" (Realmwright, Thran Portal, Multiversal Passage) is `land-type`. The two are not the same grant: a chosen creature type is used by a lord or a kindred payoff, a chosen basic land type by a card that counts or checks that land. Present with no `grantsType` (a chosen type
   *  has no name until the game). Absent on a grant of a named or every type. Stamped by derive from the card's printed choice (`chosenKindOfText`); never by the LLM. */
  grantsChosen?: ChosenKind;
  /** WHAT CREATED THIS DELAYED TRIGGER ("when you next cast ... this turn", CR 603.7):
   *  "chapter" (Summon: Fenrir's II), "spell" (Doublecast), or the activation cost that makes it --
   *  Yuna, Grand Summoner's "{T}". Present only on such a trigger (`delayedTriggerRepeats`). It
   *  fires once per creation, so the edge reads "once" for a chapter or a spell and "when you pay
   *  for it" for an activation, never "every time". Kept apart from `cost`, whose absence means
   *  "not an activated ability". */
  delayedBy?: string;
  /** WHEN THE EFFECT LANDS, if not now (#801): "return that card to the battlefield ... at the
   *  beginning of the next end step" (Shirei, Shizo's Caretaker; 148 corpus cards). A TIMING fact,
   *  not a repeat count -- Shirei still fires on every death -- which is why it is not `delayedBy`,
   *  whose value `edges.ts` reads as the ability's repeatability. It is what stops a loop: a return
   *  that lands at end of turn cannot be sacrificed again this turn. Set on the returning ability only.
   *  "source-leaves" (#1295 item 3): the exile lasts "until this creature leaves the battlefield" (Constable of the Realm, Mysterious Limousine, Banisher Priest), so the
   *  synthesized return waits for the source. It is no immediate blink, which is what `notFlickered` refuses. */
  delayedUntil?: "next-end-step" | "next-upkeep" | "source-leaves";
  /** THE RETURN HAPPENS ON ONE BRANCH ONLY (#1295 item 3): the returning sentence opens with an intervening "If ..." ("Exile another target nonland permanent. If you
   *  controlled it, return it to the battlefield tapped. Otherwise, its controller creates a 2/2 token": Unyielding Gatekeeper; "If that permanent's mana value was 3 or less,
   *  return it": Vindictive Triumph). On the other branch the exile is permanent, so a `flicker` carrying this is not an immediate blink and `notFlickered` does not refuse
   *  the card. Not set by "if you do" / "if you don't" or any "... this way", which confirm a cost and pick no branch. */
  returnIf?: true;
  /** THE MILL IS THE PLAYER'S CHOICE (#1662; owner ruling 2026-11-17, #721: "an optional self-mill counts like surveil"): the `mill` ability's own action is a "you may" ("You may mill two cards";
   *  "If you don't put the card into your hand, you may put it into your graveyard", Territory Culler, a library-to-graveyard put the effect table reads as a mill; "you may have target player mill ..."). Milling is putting the top cards of
   *  a library into its owner's graveyard (CR 701.17a), so the graveyard fill is not certain, as surveil's is not (CR 701.25a). Read off the action's `optional` flag, whichever path wrote it. `true` or absent, never `false`.
   *  An optional mill of an OPPONENT's library is still the controller's choice either way: this field marks the fact and the reader decides what it is worth.
   *  CEILING: only `mill` is marked; an optional action of any other verb carries no marker (its clause action keeps `optional`, no ability reads it). A "may" that governs only an earlier action of the clause is not told apart from one on the mill itself. */
  optional?: true;
  /** THE ACTION HAPPENS ON ONE SIDE OF A COIN FLIP ONLY (CR 705; #1295 item 5): its sentence opens "If you win the flip, ..." / "If you lose the flip, ..." (`win` / `lose`) or "If it comes up
   *  heads / tails, ..." (`heads` / `tails`). Orcish Captain ("If you win the flip, target Orc creature gets +2/+0 ... If you lose the flip, it gets -0/-2") shrinks your OWN Orc half the time, which
   *  `removal.targeted` read as a debuff of a target; its `notOnFlip` refuses an ability carrying this. Unset on the flip itself, on a flip with no branch, and on "Otherwise, ..." (Plasma Caster). */
  onFlip?: "win" | "lose" | "heads" | "tails";
  /** THE RETURN MARKS WHAT IT RETURNS so the same object cannot come back through it again (#886):
   *  a finality counter (CR 122.1h, Meathook Massacre II), or a keyword counter the trigger excludes
   *  (Luminous Broodmoth's flying counter on a creature "without flying"). The ability still fires
   *  for every other object, so `repeats` is untouched; a loop reader must not cycle one card on it. */
  oncePerObject?: true;
  /** WHICH TRIGGERS THIS ABILITY DOUBLES. Present only on `trigger-doubling`.
   *
   *  Panharmonicon prints "If an artifact or creature ENTERING causes a triggered ability of a
   *  permanent you control to trigger, that ability triggers an additional time"; Isshin prints the
   *  same sentence with "a creature ATTACKING", Drivnod with "a creature DYING". The clause layer
   *  records only the OBJECT ("a triggered ability of a permanent you control") and drops the
   *  qualifier, so all three derived BYTE-IDENTICALLY and the whole family carried no subject and
   *  formed no edge. Measured 2026-08-22: 16 derived trigger-doubling abilities, 15 with no subject.
   *
   *  IT IS ITS OWN FIELD AND DELIBERATELY NOT `effect.subject`, which was the first design and is a
   *  footgun (Fable's review, 2026-08-22). A subject stamped there flows into the STATIC APPLIES-TO
   *  pass, which matches it against consumers' TYPE LINES — so "Panharmonicon's static applies to
   *  Arcane Signet" would be claimed about every vanilla artifact in the deck. Today
   *  `namesItsTargets` blocks that BY ACCIDENT (a bare singular with no mass scope drops the
   *  subject); a subject built to pass that gate would rebuild the Serah/Excalibur mesh.
   *
   *  A DOUBLER WHOSE QUALIFIER NAMES NO EVENT THIS LIST HOLDS RECORDS NOTHING and stays silent —
   *  Veyran ("instant or sorcery spell you cast"), Wayta, Harmonic Prodigy. Refusal over a guessed
   *  near-miss, as everywhere else in this file. */
  doubles?: Verb[];
  /** WHOSE TRIGGERS THIS ABILITY DOUBLES. Present only on `trigger-doubling`, and only when the
   *  printed frame names a CLASS of permanent rather than an event: "a triggered ability of another
   *  Elemental you control" (Twinflame Travelers), "of a Shaman or another Wizard" (Harmonic
   *  Prodigy), "of a legendary creature you control" (Annie Joins Up), "of a creature you control
   *  with power 2 or less" (Delney). This is the axis `doubles` recorded as its ceiling on
   *  2026-08-22 -- WHOSE ability, not WHICH event -- and it reached the recall draw on 2026-09-10
   *  (v5 #196, Cavalier of Thorns -> Twinflame Travelers). Eight corpus cards.
   *
   *  The whole board is not a class: "a triggered ability of a permanent you control" (Mirror Room)
   *  records nothing here and stays silent, the same refusal a whole-deck grant gets. An attachment
   *  ("equipped creature", Wizard's Staff) is board state and records nothing either. The matcher
   *  pairs a card carrying this with every class member that has a triggered ability of its own,
   *  whatever the event -- one claim per consumer -- and never lets it flow into the static
   *  applies-to pass, for the reason `doubles` gives. */
  doublesOf?: SubjectFilter;
  /** THE TOKEN THIS ABILITY CREATES LEAVES AT THE NEXT END STEP. Present only on
   *  `token-generation`.
   *
   *  Inalla copies a Wizard and "exile it at the beginning of the next end step"; Kiki-Jiki,
   *  Flameshadow Conjuring, Cogwork Assembler and Chandra, Flamecaller are the same shape. The
   *  clause layer RECORDS the exile — Inalla's canonical carries a fourth action, `exile: "it"` —
   *  and derive threw it away, so `wincon.ts` counted Inalla among 12 go-wide cards on a board that
   *  does not exist at end of turn. Found by the TUNER persona rejecting its own deck's report:
   *  "my tokens are sacrificed at end of turn, so tuning toward a go-wide plan would make the deck
   *  worse."
   *
   *  A TEMPORARY TOKEN KEEPS ALL OF ITS EDGES AND THIS FLAG MUST NOT DELETE ANY. It enters, so every
   *  ETB payoff it feeds is real — that IS Inalla's engine — it attacks with haste, and it can be
   *  sacrificed in response. Only the WIN-PLAN reading excludes it, which is `wincon.ts`'s go-wide
   *  membership and nothing else. Deleting the token's relations to fix a label would repeat the
   *  `entersTapped` mistake, where stamping a field as supply silently removed 29 real claims.
   *
   *  ON THE ABILITY AND DELIBERATELY NOT ON THE EMIT'S SUBJECT, for that same reason: a field on a
   *  `SubjectFilter` becomes an identity filter wherever an emit is used to identify a card, which
   *  is exactly how `entersTapped`, `zone`, `counter` and `commander` each broke a gate. */
  temporary?: true;
  /** The amount stated by the action that produced this ability, verbatim from the clause —
   *  "2", "X", "1,000".
   *
   *  A STRING, not a number. "X" is a legitimate value and `Number("X")` is NaN, which is exactly
   *  how a `*` power once poisoned an entire pressure curve (`pressure.ts:41-43`). Whoever consumes
   *  this decides what a variable amount means; derivation's job is to record what the card says.
   *
   *  Unset when the action states no amount. Never defaulted to 1 — "draw a card" and "draw 1 card"
   *  are the same fact, but "no amount recorded" and "amount is one" are not. */
  amount?: string;
  /** The events one use supplies, parsed from `amount` and the emit (edge magnitude, DERIVE 199). */
  count?: EventCount;
  /** A cost reduction's printed mana off ("{2}", "{X}", "{U}") and whether it discounts only its own
   *  card ("this spell costs ... less"). See `derive/reduction.ts` (#804, DERIVE 204). */
  reduces?: { mana: string; self?: true };
  /** A cost-reduction that is really an ALTERNATIVE OR FREE CAST ("without paying its mana cost", "rather than pay the mana cost": Aluren, As Foretold, Fires of Invention; CR 118.9): no mana is taken off,
   *  so it is no discount for other spells (#1266, `ramp.costReduction`). */
  altCost?: true;
  /** THE PAYMENT THAT STOPS THIS ABILITY'S EFFECT (CR 118.12a), verbatim from the clause: Rhystic
   *  Study draws "unless that player pays {1}", a counterspell counters "unless its controller pays
   *  {3}", an upkeep cost sacrifices "unless you pay {W}{W}". The effect is what happens when the
   *  payment is not made, so this is its FLOOR: at worst the card is a tax of `cost` on `payer`.
   *  Recorded, never priced — what a {1} tax per opponent spell is worth is the rate axis's call
   *  (spec 2026-09-04, revision 2026-09-17). Absent on the ~98% of abilities that name no payment.
   *  `payer` is the prompt's closed set plus "any", which the model answered on 3 of 319 refreshed
   *  clauses ("unless any player pays"); recorded as said rather than forced into a side. */
  unless?: { cost: string; payer: "you" | "opponent" | "controller" | "any" };
  /** THEME TAGS THE ABILITY'S INTERVENING-IF CONDITION DEMANDS — "if it had counters on it" wants a
   *  counters deck, "if a creature died this turn" wants an aristocrats one.
   *
   *  Not an evaluable condition and deliberately not one: see `conditionCares`. It records only the
   *  DEMAND, so `cardCaresTags` can put the card on the right axis. Forms no edge, ever. */
  conditionCares?: string[];
  /** THE CONDITION THIS ABILITY'S EFFECT IS GATED ON (#1357, owner 2026-10-27): "Draw a card if an opponent has cast a blue or black spell this turn" (Veil of Summer, `turn-event`), "Then draw a card if it has seven or more
   *  phyresis counters on it" (Weatherlight Compleated, `counter`), "Create two 1/1 blue Fish creature tokens if an opponent controls more creatures than you" (Beza, `unknown`). THREE FORMS: a TRAILING "if" gates the
   *  action of its own conjunct; a LEADING one ("If you control a Dragon, draw a card", "Then if ...", ", then if ...") gates every action AFTER it in its own sentence only (a following sentence is not gated); an
   *  "Otherwise," / "If not," sentence gets the OTHER BRANCH: an `unknown` gate with `otherwise: true` whose text says what negates ("it is not the case that ...", "none of these holds: ...", "no opponent pays to stop
   *  it", "the card's other branch doesn't happen"). A trailing "if" wins over a leading one for the same action (one slot). PARSED BY THE SAME `parseGate` AS A MANA LINE'S GATE: one grammar, the kinds of `Gate`.
   *  A gated effect STILL COUNTS and keeps its edges; the gate says how likely it is to happen, and a condition derive cannot read is `unknown`, which IS the "flagged conditional" state: never a sure effect.
   *  `gate.cares` (an `unknown` gate) is the deck demand of THIS condition alone, from the same `conditionCares()` the trigger and activation paths use; the weigher reads only it. `conditionCares` on the ability is the MERGED
   *  field for themes and ratings: it also takes a trigger's intervening-if demand, so it is not the gate's. `otherwiseAlike` marks a gated effect whose printed Otherwise does the same (see below).
   *  ABSENT: no "if" governs the action, a verb whose printed word derive cannot find, an "if" in a trigger's preamble (the trigger path owns it), and the exempt "if you do" / "if you don't <verb>" / "if able" / "if you pay" /
   *  "instead" / "would" / alternative costs / trigger-doubler frames / "if you search your library this way".
   *  Weighed by the matcher (`effect-gate-weight.ts`, #1357 task 2): the role counts, the land recommendation and the goldfish's draw count the effect at the chance its condition holds in the deck; an optional-cost choice
   *  (kicked, bargained, a promised gift, prowl, surge, foretold, and the Otherwise of one) counts whole as a `choice`. */
  gate?: Gate;
  /** The printed "Otherwise" branch of this gated effect does the same kind of thing (Jace, the Perfected Mind: draws three, otherwise draws one), but the stored reading kept only this branch: the role happens either way (#1357 part 2). */
  otherwiseAlike?: true;
  /** A CR 614 multiplier ("if you would draw a card ... draw two instead", Hardened Scales, Doubling
   *  Season): its trigger hears another card's event and makes that event BETTER. Owner, 2026-09-29:
   *  "replacement effects make the effects better, not the other way around" -- so the matcher
   *  writes the edge FROM this card TO the card whose effect it improves. */
  replacement?: true;
  /** HOW THIS REPLACEMENT CHANGES THE EVENT IT HEARS, when the sentence states a number (owner,
   *  2026-10-24): Torbran's "plus 2", Fiery Emancipation's "triple". Set only beside
   *  `replacement`; absent when the change is not a stated number ("plus that many Squirrels"). */
  change?: ReplacementChange;
  /** A GAME-STATE MARKER THE ABILITY NEEDS, evaluable against a state the owner supplies (roadmap
   *  W18). "Max speed —" abilities need the player's speed at 4 (CR 702.179). Unlike
   *  `conditionCares` this IS evaluated: with no state, or one that falls short, the ability is
   *  silent; with one that meets it, the ability is on. The marker is the player's, never a card's. */
  requires?: Requirement;
  /** How often this ability can fire — see
   *  `docs/superpowers/specs/2026-08-11-repeatability-taxonomy-design.md`.
   *
   *  A DIFFERENT axis from the `repeatability` that `edges.ts` and `buckets.ts` derive from
   *  `kind`: that says what kind of ability this is, this says how often it fires. Gogo's
   *  `{X}{X}, {T}:` and a free sacrifice outlet are both "activated" and a round apart.
   *
   *  UNSET means the rules could not tell, which is a real outcome. Unlabelled beats mislabelled:
   *  a consumer can see an absent label and decline to weight it, but cannot see through a wrong
   *  one. */
  repeats?: Repeats;
  /** THE EFFECT LOOPS WITHIN ONE RESOLUTION (#1335, owner ruling 2026-11-26): the clause that made this ability says "repeat this process". `conditional`: it repeats while a condition holds ("If you do, repeat this process", "...until all cards exiled this way have been chosen"); `unbounded`: the player
   *  chooses how often ("You may repeat this process any number of times"); `fixed`: a stated count ("repeat this process once", "two more times", "for first strike, ..."). Reminder text does not count (Jadelight Ranger's explore). A DIFFERENT axis from `repeats`, which says how often the ABILITY fires.
   *  Vocabulary for future goldfish and score readers: no matcher pairing, score or bucket reads it. */
  loop?: "conditional" | "unbounded" | "fixed";
  effect: Effect;
  /** Events this ability emits for others to trigger on. */
  emits?: GameEvent[];
}

export interface Characteristics {
  types: string[];
  subtypes: string[];
  /** The faces this card can be PLAYED as, one at a time, each unmerged. Absent on a single-face
   *  card. A transform or flip card lists only its front — its back is reached by transforming a
   *  permanent already in play, which is not a zone change — while a modal DFC, adventure, split or
   *  `prepare` card lists every face, because each really is castable or playable in its own right.
   *
   *  `types`/`subtypes` stay the UNION of every face and are still what a consumer asking what this
   *  permanent can BE should read: a transformed Westvale Abbey really is a Demon. What the union
   *  cannot express is what ENTERS or is CAST, since those happen one face at a time.
   *  `impliedEvents` is its only reader. */
  faces?: { types: string[]; subtypes: string[]; defender?: true }[];
  /** Scryfall's printing layout, carried so the matcher can apply the ZONE rules, which differ by
   *  family and cannot be read off `faces` alone — split and adventure both list every face.
   *  See `zoneTypes` in matcher/implied.ts. */
  layout?: string;
  colors: string[];
  identity: string[];
  cmc: number;
  power: string | null;
  toughness: string | null;
  /** Printed cards are always false. */
  token: boolean;
  /** AN EMBLEM (CR 114): an object in the command zone with abilities and no other characteristics.
   *  Present, and `true`, only on an emblem's own row in `cardTagsDerived`, which `derive-corpus`
   *  builds from the `tokens` collection's layout-`emblem` rows. Absent everywhere else, so
   *  `chars.emblem === true` is the whole test. Not a permanent (no `enters`, no `dies`), not a
   *  card (no `cast`), and NOT a token: `token` stays false on it, so "whenever a token enters"
   *  never matches one. */
  emblem?: true;
  /** A CARD WITH NO RULES TEXT -- an empty oracle text (Grizzly Bears, Memnite): what "a creature card
   *  with no abilities" (Ruxa, Patient Professor) names. Absent on tokens, whose rows carry no text
   *  (CEILING: a vanilla token is not stamped). */
  noAbilities?: true;
  /** A CARD A DECK MAY HOLD MORE THAN ONE OF despite CR 903.5b: "a deck can have any number of cards
   *  named ~" (Relentless Rats), "up to seven cards named ~" (Seven Dwarves). Absent on every other
   *  printed card. Read by `selfSubject`, which carries it onto the card's own events as `multiples`. */
  anyNumber?: true;
  /** A CREATURE ONLY UNDER A CONDITION: a static of its own says it "isn't a creature" until one holds
   *  ("As long as your devotion to red is less than five, Purphoros isn't a creature"; The Warring
   *  Triad; Arvinox). It enters as a noncreature in practice, so its own entry is not a creature's
   *  (#797). Its cast is still a creature spell: the static works only on the battlefield (CR 113.6).
   *  Set by derive from the action grammar's reading; absent on every other card. */
  creatureOnlyIf?: true;
  /** A CREATURE WITH DEFENDER AND NOTHING IN ITS OWN TEXT TO GET ROUND IT (#1753; CR 702.3b: it can't attack). Read by `impliedEvents`, which then supplies no `attacks`. On a single-face card it is this flag;
   *  on a card with `faces` it is the flag on the face that prints the keyword, so a back face never inherits the front's. Absent on every other card. */
  defender?: true;
  /** THE ONE DECK FACT ON AN OTHERWISE PRINTED RECORD. Set per deck by `markCommander`
   *  (matcher/commander.ts), never by extraction — CR 903.3 says the commander designation "is not a
   *  characteristic of the object represented by the card". It lives here anyway because a card's
   *  IMPLIED events (`impliedEvents` → `selfSubject`) are synthesized from `Characteristics` at match
   *  time and are exactly the ones a commander-matters consumer needs: a commander's combat damage,
   *  entry and death. Stamping only the authored emits left Kediss unable to see its own partner. */
  commander?: boolean;
  /** A TOKEN NODE READ FROM THE OPPONENT'S SEAT (#1666). Set by the matcher (`opponentHeld`, perspective.ts), never by extraction, on the node of a token an opponent
   *  receives from your card (Beast Within's Beast, Overencumbered's Junk): its own events (`selfSubject`) and its characteristics as a consumer (`characteristicsSubject`)
   *  read `control: opp`, so a payoff of tokens "you control" no longer hears it and one of any control or of an opponent's does. Absent on every other card and token. */
  heldByOpponent?: true;
  keywords: string[];
  /** WHAT AN AURA CAN BE ATTACHED TO, from its printed "Enchant ..." line (CR 702.5a), parsed as a
   *  subject: "Enchant creature" is `{type: creature}`, "Enchant creature you control" adds the
   *  control, "Enchant creature card in a graveyard" (Animate Dead) carries the zone. Absent on
   *  every non-Aura, and on an Aura whose line names no class ("Enchant player").
   *
   *  Carried so the matcher can apply CR 704.5m -- an Aura attached illegally, or to nothing, goes
   *  to the graveyard -- which is how a sacrifice outlet eating the enchanted creature feeds "when
   *  this Aura is put into a graveyard from the battlefield" (Chime of Night <- Dockside Chef,
   *  recall v6 #57). A printed fact of the card, so it lives here beside the type line. */
  enchants?: SubjectFilter;
}

/** WHERE A MANA LINE COMES FROM (#1169). One word per way a card puts mana, or a land, in front of you:
 *  - `activated`: an activated ability ("{T}: Add {G}", "Sacrifice a creature: Add one mana of any color").
 *    The COST says what it consumes, so the source is the same for a Sol Ring and a Phyrexian Altar.
 *  - `trigger`: a triggered ability that adds mana (Birgi's "Whenever you cast a spell, add {R}", an enters
 *    trigger). Mana for a moment, not a source you tap.
 *  - `static-grant`: the card GIVES the ability to other permanents ("Lands you control have '{T}: Add one mana
 *    of any color.'", Chromatic Lantern), so the line is the one granted, not one the card taps for itself.
 *  - `aura-trigger`: the enchanted permanent's tap adds more ("Whenever enchanted land is tapped for mana, its
 *    controller adds an additional {G}", Wild Growth, Utopia Sprawl).
 *  - `one-shot-spell`: an instant or sorcery that adds mana as it resolves (Dark Ritual).
 *  - `token-maker`: makes a token that is itself a mana source (Treasure, Gold, Powerstone, Eldrazi Spawn); the
 *    card adds no mana of its own.
 *  - `fetch`: puts lands onto the battlefield from the library (Cultivate, Evolving Wilds); `colours` is what it
 *    can reach. */
export type ManaLineSource = "activated" | "trigger" | "static-grant" | "aura-trigger" | "one-shot-spell" | "token-maker" | "fetch";

/** WHICH COLOURS A LINE CHOOSES FROM when it does not print them (#1169). `any` is "one mana of any color" (and
 *  "in any combination of colors"); the rest are bounded by something outside the card: `identity` your
 *  commander's colour identity (Arcane Signet), `chosen` the colour chosen as the permanent entered (Utopia
 *  Sprawl), `opponent-lands` colours a land an opponent controls could produce (Exotic Orchard), and
 *  `lands-you-could` colours a land you control could produce (Reflecting Pool), and `among` the colours among things you control or have
 *  exiled ("any color among legendary permanents you control", Plaza of Heroes; "for each color among permanents you control", Faeburrow
 *  Elder; Chrome Mox's imprint). `grantee` is a GRANTED ability naming its holder's colours ("Human creatures you control have '{T}: Add one mana of
 *  any of this creature's colors'", Katilda): each grantee is its own source, so the line is not read as a colour of the deck. Three more read
 *  as `any`: "N mana in any combination of colors", "two mana of different colors", and a colour chosen in the same clause ("{T}: Choose a color.
 *  Add one mana of that color", Loot, the Nexus). */
export type ManaAnyColour = "any" | "identity" | "chosen" | "opponent-lands" | "lands-you-could" | "among" | "grantee";


/** THE CONDITION A MANA LINE OR AN EFFECT HOLDS UNDER, PARSED ONCE IN DERIVE (`parseGate`, derive/gate.ts; #1191, and #1357 for the effect on `Ability.gate`). Every kind keeps `text`, the verbatim lowercase gate, so a display reads it.
 *  ONE TYPE FOR BOTH (#1357): the kinds an effect's trailing "if" needs are the ones a mana line's gate already has (a board count, a graveyard count, counters on the card, something this turn, or nothing a decklist settles), so
 *  the type is `Gate` and `ManaGate` is its old name, kept for the mana-line readers.
 *  `control`: "you control a dragon" / "three or more artifacts" / "a plains or a swamp" -- `need` permanents among `nouns` (card types and subtypes, lowercase); `basic` when the noun is
 *  a BASIC land ("if you control a basic land"); `minPower` for "a creature with power N or greater". `same-name`: N lands with one name. `tron`: two named lands ("an urza's mine and an
 *  urza's tower"; the subtypes as printed). `speed`: "speed 4". `initiative`.
 *  `threshold` (#1267, owner 2026-10-17): N cards in YOUR graveyard, of the card `types` (any of: "instant and/or sorcery") or `subtypes` ("an elf card") when set, and only of the `supertypes` named (a gate that names "a legendary creature card", The Grey Havens, carries `supertypes: ["legendary"]` and `types: ["creature"]`: a card must be all the supertypes named) (Cabal Ritual, Dark Petition, Lys Alana Dignitary).
 *  `counter`: N counters of one kind ON THE CARD ITSELF ("has a +1/+1 counter on it", Incubation Druid). `put` says where they come from when the card's own words say so: `{by: "self", readyTurn, activation}` the card
 *  puts them on itself by its own ACTIVATED ability or keyword (Pyramid of the Pantheon's brick, Tablet of Compleation's oil; Adapt, Monstrosity, Outlast; a trigger such as Charitable Levy's, and Evolve, give no `put`), all `need` of them at the
 *  earliest on turn `readyTurn`; `activation` prices ONE activation of the put (owner ruling 2026-10-20, #1279: the goldfish pays for it like an accelerant cast): `mana` its cost's mana value, `refund` the mana the same ability adds back (Pyramid's "Add one mana of any color" 1; unread 0), `taps` whether the cost has {T}, `activations` how many reach `need`; `{by: "opening-hand"}` only as it begins the game on the battlefield (Gemstone Caverns's luck counter). Absent: nothing in the card puts them there, and the gate is unmet.
 *  `turn-event`: something that happened earlier THIS TURN (Famished Foragers's "an opponent lost life this turn"; `opponent-cast`, "an opponent has cast a blue or black spell this turn", Veil of Summer: nothing in a decklist supplies it). `unknown`: everything no decklist settles (game state, a trigger, "it was bargained"), unmet everywhere. */
export type TurnEvent = "opponent-lost-life" | "entered-this-turn" | "creature-died" | "permanent-left" | "attacked" | "land-played" | "opponent-cast";
export type ManaGate = Gate;
export type Gate =
  | { kind: "control"; need: number; nouns: string[]; basic?: true; minPower?: number; text: string }
  | { kind: "same-name"; need: number; text: string }
  | { kind: "tron"; names: string[]; text: string }
  | { kind: "speed"; n: number; text: string }
  | { kind: "initiative"; text: string }
  | { kind: "threshold"; zone: "graveyard"; need: number; types?: string[]; subtypes?: string[]; supertypes?: string[]; text: string }
  | { kind: "counter"; counter: string; need: number; put?: { by: "self"; readyTurn: number; activation: { mana: number; refund: number; taps: boolean; activations: number } } | { by: "opening-hand" }; text: string }
  | { kind: "turn-event"; event: TurnEvent; text: string }
  /** `otherwise`: the OTHER branch of an "if" (#1357 part 2), which the parser cannot negate; its text says "it is not the case that ...". `cares`: the deck demand of THIS condition alone (`conditionCares` of its text), kept apart from `Ability.conditionCares`, which also merges the trigger's intervening-if demand: the weigher reads only this one. */
  | { kind: "unknown"; text: string; otherwise?: true; cares?: string[] };

/** ONE WAY A CARD PRODUCES MANA (or a mana source, or a land), read once at derive time so no consumer parses
 *  oracle text again (#1169; the inventory found ten detectors disagreeing on real cards). A card carries
 *  one per `add-mana` action of every face, plus one per token-making and land-fetching ability. Absent on a card
 *  that has none, so a card that makes no mana stays byte-identical.
 *
 *  A COLOUR SOURCE needs more than a `source` label: `!cost.sacrificeSelf && !cost.sacrificeOther && cost.counters === null &&
 *  !cost.tapOther && restriction === null && gate === null && !unread && anyColour !== "grantee" && (cost.tap || source === "static-grant")`,
 *  and `cost.consumes` is empty (a consumed resource is no
 *  source: energy, a discard, collect evidence, forage, an exile from a graveyard; exert, untap and mill consume nothing). Phyrexian Altar is an `activated` line with no tap,
 *  a Treasure-maker is `token-maker`, Birgi is `trigger`, and an Aura's trigger (`aura-trigger`) is never one.
 *
 *  THE LINE STATES; THE CONSUMER JUDGES. A colour audit, a land count, a goldfish each ask a different question
 *  (is this a colour SOURCE; is this CHEAP ramp; does it play on turn two), and each answers it by filtering
 *  these fields -- the line itself decides none of it. */
/** A limit on what a mana line's mana may be spent on (`ManaLine.restriction`). */
export interface ManaRestriction {
  /** The limit as printed, lowercased. */
  spend: string;
  /** The one type it names, lowercase ("elemental", "creature", "chosen"). */
  typeName?: string;
  /** The mana-value floor the limit names: "to cast spells with mana value 4 or greater" (Ashling, Rimebound) -> 4. Null for every other limit, including the same floor with a
   *  rider ("... or spells with {X} in their mana costs", Helga), which is also a limit on what the mana is FOR. */
  minManaValue: number | null;
}

/** What a mana line's cost uses up (`ManaLine.cost.consumes`). */
export type ConsumedCost = "discard" | "exile" | "energy" | "return-to-hand" | "forage" | "collect-evidence" | "unknown";

/** How much one use of a mana line adds (`ManaLine.amount`). `fixed` is the number (the smallest across the printed alternatives), `null` when it scales; `scales` then names what it counts
 *  ("for each Forest you control", "equal to ...", "X"). */
export interface ManaAmount {
  fixed: number | null;
  scales: string | null;
  /** THE INTERVAL A SCALING ADD SPANS (owner ruling 2026-10-17, #1265): never a fake fixed 1 and never "nothing". Present on every line that SCALES and adds mana (`scales` set); absent on a fixed line
   *  (its interval is `fixed`) and on a line whose text adds no mana (Halo Forager's "pay {X}", mistyped). `floor` is what the add makes whatever the board: the printed fixed part ("Add {R}{R}, then add
   *  {R} for each ...", Rite of Flame: 2 -- the fixed part is its own fixed sibling line when the model kept both adds, and then `floor` counts only the scaling part's own contribution, so the lines'
   *  floors add), plus what the CARD ITSELF contributes to its own count: its colours for "for each color among permanents you control" (Faeburrow Elder 2, Bloom Tender 1), 1 for "the number of
   *  Shrines you control" on a Shrine, its printed power for "this creature's power", 1 for "1 plus ...". `ceiling` is the most the count can reach, `null` when open. */
  floor?: number;
  ceiling?: number | null;
  /** WHAT BOUNDS `ceiling`: `colours` (five colours, "for each color among ..."), `basic-land-types` (five, Domain), `players` (the table: you plus three opponents, times the mana each makes: Selvala, Explorer Returned 4, Belbe 6; owner speed ruling 2026-10-06). Absent when the ceiling is open. A triggered or static add's bounded ceiling is not carried into its matcher rate row ("a trigger may never fire"), so `players` on a trigger is derive-only data.
   *  CEILING: a bound that depends on the game and no table size leaves the ceiling open (an opponent's hand, life lost, permanents). */
  bound?: "colours" | "basic-land-types" | "players";
}

export interface ManaLine {
  /** The face that prints it: 0 the front, 1 the back of a transform / modal card (Treasure Cove's `{T}: Add {C}`). */
  face: 0 | 1;
  source: ManaLineSource;
  /** How often it can be used: the `repeats` of the ability the line was read from (`null` when that ability
   *  states none -- most triggers -- or no derived ability matches the clause). A dork is `per-cycle`, a spell `once`. */
  repeats: Repeats | null;
  /** WHAT USING IT CONSUMES, read off the printed activation cost (a trigger, a spell and an aura pay none here). */
  cost: {
    /** Mana symbols paid: a number is that many, a coloured / hybrid / Phyrexian symbol is 1, `{X}` is 0. For a
     *  `one-shot-spell` and a spell-speed `fetch` it is the mana value of the face that prints it. */
    mana: number;
    /** `{T}` is in the cost. The tap is NOT subtracted in `net`. */
    tap: boolean;
    /** Sacrifices the card itself ("{T}, Sacrifice this artifact: Add ..."): a one-shot (Lotus Petal, a Treasure). */
    sacrificeSelf: boolean;
    /** Sacrifices something else ("Sacrifice a creature: ...", Phyrexian Altar, Priest of Forgotten Gods). */
    sacrificeOther: boolean;
    /** Life paid ("Pay 1 life"). */
    life: number;
    /** A counter removed from or put on the card as the cost ("Remove a +1/+1 counter", Cryptic Trilobite; "Put a -0/-1 counter",
     *  Wall of Roots): the mana is paid for by a resource that runs out. */
    counters: "remove" | "put" | null;
    /** Taps other permanents ("Tap an untapped creature you control", Springleaf Drum). */
    tapOther: boolean;
    /** A PLANESWALKER'S LOYALTY COST, signed: +1 -> 1, 0 -> 0, "−3" -> -3. Null on a line with no loyalty cost ("−X" is none: no loyalty can be compared with it and it stays in `other`).
     *  Parsed ONCE, here; the matcher's `isLoyaltyAbility` and `startLoyalty` read it and match no text. */
    loyalty: number | null;
    /** WHAT THE COST USES UP beyond the typed fields above, classified from `other` (a consumer judges "paid with a resource" from this and never reads `other`'s text):
     *  `discard` (a card from hand, "Discard your hand"), `exile` (cards exiled from a graveyard or hand, a creature you control), `energy` ({E}, "Pay {E}"),
     *  `return-to-hand` (this creature or a permanent returns), `forage`, `collect-evidence`, and `unknown` for a piece the classifier does not recognise (refused, never
     *  guessed: it counts as consumed). NOT consumed, so absent: exerting (a skipped untap), untapping a permanent (`{Q}`, Pili-Pala; "Untap a tapped land"), milling yourself
     *  (Millikin). CEILING: one entry per piece, so `Pay {E}{E}{E}` is one `energy`. */
    consumes: ConsumedCost[];
    /** Every cost piece that is not a typed field or the loyalty cost, verbatim, for display: a discard, an untap, `{E}`. */
    other: string[];
  };
  /** The WUBRG colours the printed text names, as a set. `any` names all five; a BOUNDED `anyColour` names none
   *  (the bound is outside the card), so the consumer resolves it from `anyColour`. */
  colours: string[];
  /** The `{C}` mana of one use (the largest across the alternatives printed). */
  colourless: number;
  /** Set when the line chooses a colour instead of printing it. See `ManaAnyColour`. */
  anyColour: ManaAnyColour | null;
  /** How much one use adds. `fixed` is the number (the smallest across the printed alternatives), `null` when it
   *  scales; `scales` then names what it counts ("for each Forest you control", "equal to ...", "X"). */
  /** How much one use adds: `fixed`, or `scales` with the interval it spans (`floor`, `ceiling`, `bound`). See `ManaAmount`. */
  amount: ManaAmount;
  /** CEILING: `net` is the LEGACY one-unit floor, kept so matcher results do not move: for a SCALING line it assumes the printed fixed part, else 1, then less `cost.mana`. It is NOT the guaranteed amount --
   *  `amount.floor` is the authoritative guaranteed amount of a scaling line (Doc Samson floor 3 but net 1; Selvala, Explorer Returned floor 0 but net 1). goldfish.ts reads `amount.floor` (via `perUse`) since #1272; `net` stays the legacy value for the `net >= 1` bars in
   *  same-job, build and rules (owner 2026-10-20).
   *  Produced less `cost.mana`; the tap is not subtracted. CEILING: a scaling amount is produced as its printed fixed part when one
   *  precedes the "for each" ("Add {R}{R}, then add {R} for each ...", Rite of Flame: 2), else as 1 (its true floor
   *  may be 0; a consumer that cares reads `amount.scales`). EXCEPT "for each color among permanents you control" (Faeburrow Elder, Bloom Tender) on a permanent: the card is itself a permanent
   *  you control, so its floor is the number of its OWN colours (Faeburrow 2, Bloom Tender 1), and `net` is that less the cost. */
  net: number;
  /** TRUE when the production could not be read: no colour, no colourless, no choice named ("any of the exiled card's colors",
   *  Chrome Mox; "for each color among permanents you control", Bloom Tender). Consumers treat it as UNKNOWN, never as a
   *  source of no colours. Always false on a `fetch` and a `token-maker`, which state theirs. */
  unread: boolean;
  /** The condition the amount or the activation holds under, PARSED ONCE in derive into a `ManaGate` (`kind`: control, same-name, tron, speed, initiative, threshold, counter, turn-event, unknown; every kind keeps `text`, the verbatim lowercase condition): "Activate only if ..." (Tainted Peak: control a swamp), "... instead if there are seven or more cards in your graveyard" (Cabal Ritual's threshold line, a `threshold` gate), "this creature has a +1/+1 counter on it" (`counter`), "an opponent lost life this turn" (`turn-event`), or "threshold" when only the ability's numeric threshold is known (unknown). matcher `gate.ts` is the only evaluator; a consumer must not credit a gated line as guaranteed. Else null. */
  gate: ManaGate | null;
  /** "Spend this mana only ..." (Smokebraider, Cavern of Souls, Ancient Ziggurat) or "this mana can't be spent ...":
   *  `spend` is the printed limit, `typeName` the one type it names, lowercase ("elemental", "creature", "chosen"). Mana with
   *  a restriction is not mana for the deck's spells. */
  restriction: ManaRestriction | null;
  /** WHEN the mana arrives: `now`, `next-turn` (a delayed addition), `on-trigger` (when a trigger fires). */
  timing: "now" | "next-turn" | "on-trigger";
  /** The token a `token-maker` line makes that is itself a mana source ("treasure", "gold", "powerstone",
   *  "eldrazi-spawn"); null on every other line. */
  producesToken: string | null;
  /** WHAT FIRES a `trigger` or `aura-trigger` line: the clause's trigger event (verbatim) and the SUBJECT it watches, read once in derive. Null on every other line, and on a trigger line
   *  whose own clause names none (a mode of a modal trigger, Zuko, Conflicted). Census of the 171 trigger / aura-trigger mana lines in the derived corpus
   *  (DERIVE_VERSION 302, 2026-10-11), by count of lines: `tapped-for-mana` 46 (the Auras' "whenever enchanted land is tapped for mana", and
   *  Forsaken Monument / Leyline of Abundance / Mana Flare: a tap-replacement), `main-phase` 30 and `upkeep` 5 and `end-step` 1 (the
   *  beginning of a phase: Coalition Relic, Abstract Paintmage), `enters` 27, `attacks` 17, `chapter` 14, `cast` 8 (Birgi: "whenever you
   *  cast a spell"), `dies` 6, `discarded` 3, `damage-dealt` 3, `transform` 2, `sacrificed` 2, `turned-face-up` 2, and one each of
   *  `life-gained`, `damaged`, `counter-added`. LANDFALL IS NOT AN EVENT OF ITS OWN: it is `enters` with a land subject you control (Lotus
   *  Cobra "a land you control"); `enters` with a `self` subject is the card's own enters trigger (Burning-Tree Emissary). One printed add that the model split
   *  across two events (Ashling, Rimebound: "transforms into ... and at the beginning of your first main phase") is named for the phase.
   *  `subject` is `parseSubject` of `text` (`self: true` when it names the card), or null when the clause names none; `text` is the subject as the clause names it
   *  ("a land you control", "your first main phase", "enchanted land", "a spell", "this creature"), kept for display and for a shape `subject` cannot say. */
  trigger: { event: string; subject: SubjectFilter | null; text: string | null } | null;
  /** The printed STARTING LOYALTY of the planeswalker face that prints this line, present only when the line costs loyalty (`cost.loyalty` is set): the walker enters with that many counters (CR 306.5b) and a loyalty cost needs that many (CR 606.6), so "−1: Add {R}{R}" is playable the turn
   *  the walker is cast iff this is at least 1. From the card document's `loyalty` (Scryfall, per face), carried by ingest (owner 2026-10-13). */
  startLoyalty?: number;
  /** TRUE on a TAP BONUS THAT LASTS ONE TURN, the line of a spell (`source: "one-shot-spell"`, `trigger.event` "tapped-for-mana", `trigger.subject` the filter): High Tide's
   *  "Until end of turn, whenever a player taps an Island for mana, that player adds an additional {U}" (owner 2026-10-13: ramp). `amount` is the bonus PER TAP and `net` is
   *  that one mana less the spell's cost, which says nothing: the yield is `amount` times the matching sources tapped that turn. Absent on a permanent's standing bonus
   *  (Forsaken Monument, Mana Flare, Vernal Bloom), which has no end. */
  untilEndOfTurn?: true;
}

/** A card that makes OTHER mana sources produce colours (#1115), read from its static text: Chromatic Lantern
 *  (lands gain "{T}: Add one mana of any color"), Prismatic Omen (lands are every basic land type), Urborg (every
 *  land is a Swamp), Chromatic Orrery (spend mana as though it were mana of any color). `covers` is `lands` when
 *  only lands you control gain the colours and `all` when any mana you spend does. Front face only. */
export interface StaticFixer {
  /** `lands` when only lands you control gain the colours, `all` when any mana you spend does, `basics` when only
   *  BASIC lands you control do (Pulse of Llanowar). */
  covers: "lands" | "all" | "basics";
  /** The WUBRG colours the card makes other sources produce. */
  colours: string[];
}

/** A card that puts lands onto the battlefield from the library (#1169). `kind` is `spell` for an instant or
 *  sorcery (Cultivate, Farseek) and `permanent` for one that stays (a fetchland, Wood Elves, Sakura-Tribe Elder);
 *  `tapped` when the land arrives tapped; `reach` the WUBRG colours the lands it can find make (a basic land
 *  reaches all five, "a Forest card" only G). */
export interface LandFetch {
  /** `spell` for an instant or sorcery (Cultivate, Farseek), `permanent` for one that stays (a fetchland, Wood Elves, Sakura-Tribe Elder). */
  kind: "spell" | "permanent";
  /** The land arrives tapped. */
  tapped: boolean;
  /** The WUBRG colours the lands it can find make (a basic land reaches all five, "a Forest card" only G). */
  reach: string[];
}

/** One entry of `CardTags.unclaimed`. Zones are written only when the action states one. */
export interface UnclaimedAction {
  clause: number | string;
  verb: string;
  object?: string;
  fromZone?: string;
  toZone?: string;
}

/** WHO PERFORMS A STEP, or whom it names (spec 2.9). Absent on a step means `you`: defaults are never written (the shipped row carries every unit). */
export type Who = "you" | "each-opponent" | "target-opponent" | "each-player" | "target-player"
  | "that-player" /* the player the event or an earlier step names */ | "defending-player";
/** A zone a step moves cards from or to, or an ability functions in. A unit that functions on the battlefield writes no `functionsIn`. */
export type Zone = "battlefield" | "stack" | "hand" | "graveyard" | "library" | "exile" | "command";
/** The CLOSED ACTION VERBS of the card form's `Step.op` (spec 2.9), plus `other` for a stored verb with none: a continuous effect (grant-ability, modify-pt, cant, animate), a tax, an unread `other`.
 *  `Step.verb` then keeps the stored verb, so the residue check can name it. `pay` has no stored verb yet (a cost is read apart from the steps from the next CF1 task on).
 *  `reveal` (CR 701.20) has no stored verb either: `canonicalize` drops it from every record (`DROPPED_VERBS`), so the unit builder writes the step from the grammar's reading of the printed clause (CF1b round 2, #1993).
 *  `land-play` (E5b-F4, CR 305.2) is the stored verb `play` over "an additional land ... this turn": one more land play for the turn, so `amount` is how many and `duration` is `end-of-turn`. Any other `play` (a cast or a play of an exiled card) stays `other`.
 *  `proliferate` (E5b-F6, CR 701.34a) is the stored verb of the same name: choose any number of permanents and/or players that have a counter, give each one more counter of each kind it has. It carries no object and no amount: a proliferate repeated ("twice", "X times", "then proliferate again") stays unread. */
export const OPS = [
  "draw", "discard", "sacrifice", "destroy", "exile", "create", "search", "put", "return", "add-mana", "gain-life", "lose-life", "damage",
  "add-counter", "remove-counter", "tap", "untap", "mill", "scry", "surveil", "shuffle", "pay", "reveal", "land-play", "proliferate", "other",
] as const;
export type Op = (typeof OPS)[number];
/** A NUMBER THE GAME IS ASKED FOR, by name: a closed list, each a printed phrase a reader of derive holds (`our-share.ts`). `opponents`: "the number of opponents you have". `hand`: the cards in our hand, all of them for a discard ("discard your hand"). `discarded`, `drawn`: the cards we discarded, or drew, "this way", by the steps before. `most-discarded`: "the greatest number of cards a player discarded this way".
 *  `hand-behind`: the cards an opponent's hand has more than ours; `colors-spent`: the colours of mana spent to cast the spell; `graveyard-creatures`: the creature cards of our graveyard (`derive/counted-draws.ts`); `paid`: what was paid for the ability as it resolved (`CountedReading.gained`).
 *  The rest are read off our board (`BoardCount`). How true each is, is said where it is counted (matcher `sim/engine/counts.ts`). */
export type CountName = "opponents" | "paid" | "hand" | "discarded" | "drawn" | "most-discarded" | "opponent-hand" | "hand-behind" | "colors-spent" | "graveyard-creatures" | "opponent-top" | "to-seven" | BoardCount;
/** A NUMBER READ OFF WHAT WE CONTROL: the greatest power among our creatures (all of them, or the non-Human ones), the power of one target creature of ours, the power of the creature whose ability it is, the greatest mana value among our permanents (all, the artifacts, the historic ones), the Islands we control, and the mana value of a commander of ours on the battlefield or in the command zone. */
export type BoardCount = "greatest-power" | "greatest-power-nonhuman" | "target-power" | "own-power" | "greatest-mana-value" | "greatest-mana-value-artifact" | "greatest-mana-value-historic" | "islands" | "commander-mana-value";
/** The amount a step moves, counts or sets (spec 2.9). `count` is read over the seats; from O2 only seats still in the game count an `opponents`. A `count` that is a filter is how many permanents we control satisfy it (`derive/type-count.ts`; written only in a `CountedReading`); `times`: that many for each of them ("4 life for each ..."). */
export type Amount = { fixed: number } | { x: true } | { count: SubjectFilter | CountName; plus?: number; times?: number } | { ref: "that-many"; step: number };
/** What gates a step on another (spec 2.9). Absent on a step = a plain sequence ("then"). */
export type Cond =
  | { kind: "if-did"; step: number; negate?: true; perPlayer?: true }
  | { kind: "unless-pays"; payer: Who; cost: Payment }
  | { kind: "otherwise"; of: number }
  | { kind: "when-you-do"; step: number };
/** WHICH OF THE CARDS LOOKED AT GO WHERE (#1993): at most `n` of those that satisfy one of the filters `of` (absent: any card), to the hand, or onto the battlefield (a land, `tapped` or not) or the top of the library. "You may" and "up to" are the same most. `orElse`: only where the take before it took nothing ("Otherwise, put it into your hand"). */
export interface LibraryTake { of?: SubjectFilter[]; n: number | "all"; to?: "battlefield" | "library" | "exile"; tapped?: true; orElse?: true; /** Asked for once the cards are seen ("you may pay {1} and 3 life. If you do, ..."; CR 118.12). */ pay?: { mana: string; life: number } }
/** THE TOP OF OUR LIBRARY, LOOKED AT (CR 701.20e), revealed (CR 701.20a) or milled (CR 701.17a): `n` cards, or all down to the first that satisfies one of `until`; the takes in order; and where the rest go. A card taken is put into the hand, which is no draw (CR 121.5). Written by `derive/library-take.ts`.
 *  `split`: the cards are parted into two piles and one of them is the take, with no other beside it (CR 700.3; `derive/library-piles.ts`): an opponent parts them and we choose ("theirs"), we part them and an opponent chooses ("ours"), or they lie as they come, half in each, and an opponent chooses ("blind"). */
export interface LibraryLook { n?: number; until?: SubjectFilter[]; how: "look" | "reveal" | "mill" | "exile"; split?: "theirs" | "ours" | "blind"; takes: LibraryTake[]; rest: "graveyard" | "bottom" | "top" | "exile"; /** The one card may stay on top instead ("you may put it into your graveyard"). */ may?: true }
/** WHICH CARDS OF OUR GRAVEYARD COME BACK (#1993), to the hand or to the top of the library: at most `n` of those that satisfy one of the filters `of` (absent: any card); `least`: so many targets there must be ("return two target creature cards"; CR 601.2c); `other`: not the card whose ability it is. That they are targets, and that there may be none, is `Step.target` and `Step.upTo`. Written by `derive/graveyard-take.ts`. */
export interface GraveyardTake { of?: SubjectFilter[]; n: number | "all"; least?: number; other?: true }
/** THE CARDS OF OUR LIBRARY WE EXILE AND MAY PLAY (#1993): `how`: "play" allows a land too, "cast" none (CR 701.18b); `until`: when the permission ends ("this turn", the end of our next turn, our next end step, or never while the card stays in exile); `choose`: of the cards exiled, the one chosen alone. Written by `derive/exile-play.ts`. */
export interface ExilePlay { how: "play" | "cast"; until: "turn" | "next-turn" | "end-step" | "exiled"; choose?: 1 }
/** One step of a unit, in printed order (spec 2.9). Defaults are omitted when writing: no `who: "you"`, no empty `abilities`.
 *  CF1 task 2 writes `op`, `verb` (only with `other`) and `abilities`; the other fields are for the tasks after it. */
export interface Step {
  op: Op;
  /** The stored verb, written ONLY when `op` is `other`: what the clause layer named and the card form has no Op for. */
  verb?: string;
  who?: Who;
  chooser?: Who;
  object?: SubjectFilter | { ref: "trigger" } | { ref: "step"; index: number } | "self";
  target?: true; upTo?: true;
  /** What the cards a search finds have in common (#1993): "that share a land type" (CR 205.3i). Written only in a `CountedReading`. */
  share?: "land-type";
  /** What each card a search finds has to be, one card for each (#1993): "a Forest card and a Plains card". `object` is any of them. Written only in a `CountedReading`. */
  each?: SubjectFilter[];
  /** A put from the library to the hand that says all the clause does with the top of the library (#1993). Written only in a `CountedReading`. */
  look?: LibraryLook;
  /** The cards of our graveyard a return to the hand, or a put on top of the library, takes (#1993). Written only in a `CountedReading`. */
  back?: GraveyardTake;
  /** An exile of the top cards of our library which we may then play; beside `look`, the take that goes to exile (#1993). Written only in a `CountedReading`. */
  exile?: ExilePlay;
  /** What may be discarded in place of the cards of a discard, one card that satisfies one of these ("discard two cards unless you discard an artifact card"; #1993). Written only in a `CountedReading`. */
  instead?: SubjectFilter[];
  /** A discard we may make or not (`upTo`) is of all its cards or of none ("you may discard two cards. If you do, ..."; #1993). Written only in a `CountedReading`. */
  whole?: true;
  /** ... and a permanent of ours that satisfies this may be sacrificed in place of the card ("sacrifice an artifact or discard a card"). Written only in a `CountedReading`. */
  or?: SubjectFilter;
  /** THE STEP IS DONE ONLY WHERE THIS HOLDS as it is reached (CR 608.2c, 608.2h), or with `not` only where it does not: "instead" and "otherwise" are two steps with one condition, one of them with `not` (#1993). Written only in a `CountedReading`. */
  on?: { if: HeaderIf; not?: true };
  /** The colours of mana an `add-mana` makes. Written only in a `CountedReading`. */
  colors?: string[];
  /** A discard whose card is picked at random (E5b-F6, CR 701.9b: "discard a card at random"): the game's RNG chooses, never the discarder. Written only on a `discard` step whose sentence says "at random". */
  random?: true;
  amount?: Amount;
  from?: Zone; to?: Zone; state?: { tapped?: true };
  /** Where in the library a put into it goes (E5b-F5, CR 401.4): `top`, `bottom`, or `either` (the player's choice, "both on top of your library or both on the bottom"). Written only with `to: "library"` and only where the printed words say it; an "Nth from the top" has none and stays unread. */
  position?: "top" | "bottom" | "either";
  duration?: "end-of-turn" | "your-next-turn" | "end-of-combat" | "while-source";
  /** `who` decides at resolution (the "you may" of the clause). */
  may?: true;
  when?: Cond;
  /** What the clause states about this step that the card form does not carry yet, as words: `counted amount` (an amount counted from the board or by a phrase, "1 for each +1/+1 counter"), `unless payer` (an unless-pays whose payer the records do not name). Never written for a fact the step carries. The residue check reads it. */
  unread?: string[];
  /** Indices into `CardTags.abilities`: ATTRIBUTION ONLY (the "board is a subgraph" view), never read to run a step. Ascending. Absent when no ability came of the step. */
  abilities?: number[];
}
/** CF3a: the limits of a unit's ability. `timing` is a CLOSED set: `sorcery` (CR 602.5d, 307.5), `your-turn`, or a step of CR 500.1 of your own turn ("only during your upkeep"); "only as an instant" writes nothing (any time with priority is the default, CR 117.1b, 602.5e).
 *  `perTurn` N: "only once each turn", "no more than twice each turn" (CR 602.5b). `loyalty`: a loyalty ability (CR 606.3), from the cost. `if`: the "Activate only if ..." condition, as the mana lines' `Gate` (`parseGate`); an unreadable condition is left unread, never written.
 *  `doOnce`: CR 603.2h's "Do this only once each turn" on a triggered ability's instruction. The trigger's own limits are `Unit.trigger.oncePerTurn` / `firstEachTurn`: three rules, three fields. */
export interface UnitLimits {
  timing?: "sorcery" | "your-turn" | "upkeep" | "draw" | "beginning-of-combat" | "declare-attackers" | "declare-blockers" | "combat-damage" | "end-of-combat" | "end-step";
  perTurn?: number; loyalty?: true; if?: Gate; doOnce?: true;
  /** #1993: "Activate only if you created a token this turn". */
  tokenMade?: true;
  /** #1993: the condition of "Activate only if ..." where `if` cannot hold it, for a reader that asks (the simulator): `derive/condition.ts`. */
  on?: HeaderIf;
}
/** CF3a (spec 2.9 `FaceForm`, keywords only): the keywords a face PRINTS, read from the card's keyword lines (segment kind `keyword`), never from the source's `keywords` list. CR 702.8a: Flash is a static ability that lets you cast the card any time you could cast an instant.
 *  A flash GRANT ("You may cast spells as though they had flash") is a static of its own and marks no face. Written only for a face that prints one of the table's. CEILING: Flash and cycling are the only keywords of the table so far (CF3c carries the rest). Flash is read by the engine's end-step spend (`castAtInstantSpeed`, `sim/engine/policy.ts`). */
export interface FaceForm { face: number; keywords: FaceKeyword[] }
/** `cycling` (#1993; CR 702.29): one record for each cycling ability a keyword line prints, in printed order (Valley Rannet has two). `cost`: its mana cost as printed. `finds`: the card a typecycling ability searches for (CR 702.29e); absent, it draws a card. A line whose cost is not all mana, or whose kind is no type, leaves none, and the card-level unit names every line as unread as before (`keyword: cycling`). */
export type FaceKeyword = { name: "flash" } | { name: "cycling"; cost: string; finds?: SubjectFilter };
export type UnitKind = "spell" | "activated" | "triggered" | "static" | "replacement";
/** The residue check's verdict (spec 2.9). CF1 task 2 writes `complete: false` and one reason on every unit; the next tasks replace it with the real check. `source` is omitted: it equals the row's `clauseSource`. */
export interface UnitRead {
  complete: boolean; unread: string[]; source?: "grammar" | "model";
  /** #1993: a put of the unit repeats the words of the search right before it where the text prints "them", and is read as the put of the cards found (Harrow, Skyshroud Claim). Written only where `filter: no object` would be a reason without that reading. */
  foundPut?: true;
}
/** The condition right after a trigger's event (CR 603.4: checked as the ability triggers and again as it resolves): `control`: we control `need` permanents of one of the kinds (`nouns`: card types and subtypes, lower case), each of power `minPower` or more; `commander`: we control a commander of ours; `untapped`: the permanent itself is untapped (Howling Mine); `cast`: we have cast `need` spells of the kind this turn.
 *  Since "conditions on a trigger or an ability" (`derive/condition.ts`), and there for "Activate only if ..." too (`UnitLimits.on`): a `control` of a toughness, of a `counter` the permanent has, of `other` ones than the card itself, of a `keyword`, or of `none` at all; `same-name`, `names`: `need` lands with one name, or with that many different ones; `hand`: `need` cards or more in our hand, or `most` at most; `life`: that much `over` the life we started with; `gained`: `need` life or more gained this turn; `blessing`: the city's blessing (CR 702.131);
 *  `yard`: `need` cards in our graveyard, of one of the `types`, or that many card types among them (`kinds`); `happened`: this turn, one of the `nouns` entered or died under our control, we created a token, a card left our graveyard, or we put a counter on one of the `nouns`; `unique`: the creature that entered shares its name with no other creature of ours and no creature card of our graveyard (Guardian Project).
 *  ONLY OF A STEP (`Step.on`, `derive/effect-if.ts`), never of a trigger or an ability: `counters`: the permanent itself has `need` counters of a kind; `shown`: the card the steps before it revealed, or returned to the hand, is one of `of`; `did`: the steps before it gave up or drew a card ("if you do"). */
export type HeaderIf =
  | { kind: "control"; need: number; nouns: string[]; minPower?: number; minToughness?: number; none?: true; other?: true; counter?: string; keyword?: string; text: string }
  | { kind: "commander"; text: string }
  | { kind: "untapped"; text: string }
  | { kind: "cast"; need: number; subject: SubjectFilter; text: string }
  | { kind: "same-name"; need: number; text: string }
  | { kind: "names"; need: number; text: string }
  | { kind: "hand"; need?: number; most?: number; text: string }
  | { kind: "life"; over: number; text: string }
  | { kind: "gained"; need: number; text: string }
  | { kind: "blessing"; text: string }
  | { kind: "yard"; need: number; types?: string[]; kinds?: true; text: string }
  | { kind: "happened"; what: "entered" | "died" | "token" | "left-graveyard" | "counter"; nouns?: string[]; other?: true; text: string }
  | { kind: "unique"; text: string }
  | { kind: "counters"; need: number; counter: string; text: string }
  | { kind: "shown"; of: SubjectFilter[]; text: string }
  | { kind: "did"; text: string };
/** #1993: a trigger of ours read whole where `Unit.trigger` cannot hold it (`derive/trigger-form.ts`). `events` are trigger verbs, or a step of our turn that is no verb: `first-main`, `second-main` (both for "each of your main phases"), `draw-step`, `begin-combat`. `self`: the card's own event; else `subject`, absent when the event names no object.
 *  `nth`: the Nth such spell or card of a turn. `batch`: "one or more", one trigger for what happens at the same time (CR 603.2c). `counter`: the kind of counter put on the card. The limits stay where they were (`trigger.oncePerTurn`, `trigger.firstEachTurn`, `limits.doOnce`). */
export interface TriggerHeader { events: string[]; self?: true; subject?: SubjectFilter; nth?: number; batch?: true; counter?: string; if?: HeaderIf }
/** #1993: WHAT AN UNREAD CLAUSE DOES TO US, where every word of it is on a closed list (`derive/our-share.ts`: "each player draws two cards", "target player draws two cards and loses 2 life"): the steps that take the place of `Unit.steps`, and the trigger where it is a step of each player's turn, read as ours. What other players draw, discard or lose is in neither. `derive/land-search.ts` writes a search for up to N basic lands the same way, `derive/library-take.ts` a card of the library put into the hand, and `derive/graveyard-take.ts` one of the graveyard; `each`: every player throws their hand away and draws, not we alone; `mode`: the unit is a "choose one", and these are the steps of the mode taken, by its place in `modes` (Return of the Wildspeaker: the one that draws; owner 2026-12-25); `cost` is then what the ability asks for as it resolves ("you may sacrifice a land. If you do, ..."; CR 118.12). Written only when nothing else of the clause is unread. */
export interface CountedReading {
  /** "Choose one. If you control a commander as you cast this spell, you may choose both instead" (Jeska's Will): the first so many steps are one mode, the rest the other; the unit is the header's, and the modes keep their own units. */
  both?: number;
  /** What the clause does beside its steps that nobody plays, in words (the other mode of a "choose both"; more for an X of ten). */
  beside?: string[];
  /** The spell exiles itself as it resolves ("Exile Genesis Ultimatum."), in the words of the same clause. */
  exiled?: true;
  /** The ability is used from the hand: its cost is mana and the card itself, discarded (`derive/from-hand.ts`; CR 113.6j). No reader of the battlefield's abilities may take it for one. */
  from?: "hand";
  /** "Skip your draw step." (CR 614.10): the clause is that and has no step. */
  skips?: "draw-step";
  /** Its cost is {1} less for each of these we control (CR 601.2f, 118.7a). */
  less?: SubjectFilter;
  /** The ability asks for a payment as it resolves that the life of its event measures (CR 118.12): {X} with X at most that ("mana"), or that much life; what was paid is the count `paid`. */
  gained?: "mana" | "life";
  /** The spell has a target creature, anyone's, for a part that is left out (CR 601.2c): with none on any battlefield it cannot be cast. */
  needs?: "creature";
  steps: Step[]; header?: TriggerHeader; cost?: Payment; each?: true; mode?: number }
/** ONE PRINTED RULES CLAUSE AS ONE RESOLUTION (spec 2.9): the segmenter's clause, its steps in record order. `CardTags.abilities` stay the edge records; this is the record the engine compiles from.
 *  CEILING: written so far: `clause`, `face`, `kind`, `steps` (op, may, fixed / X / opponents amounts, a stored unless-pays, `from` / `to` for a put from or into the hand), `cost`, `mana` (activated only: a triggered mana ability, CR 605.1b, is not marked), `modes`, `functionsIn` (stack only: a self-cast trigger and an own-cost modifier; other zones wait for CF3), `trigger`, `Step.object: "self"`, `read`; the residue check is the next CF1 task. */
export interface Unit {
  /** The segmenter's clause id: the join key to `abilities[].clause` and to the printed text. 0 is the card-level unit: abilities no printed clause owns (an implied ability, an id no segment has). */
  clause: number;
  /** The face that prints the clause; absent for the front face and for a single-face card, as `Ability.face`. A unit never bundles across faces. */
  face?: number;
  kind: UnitKind;
  /** The zones the ability functions in; absent = the battlefield. */
  functionsIn?: Zone[];
  /** The activation cost, read once (`Ability.payment`, `paymentOf`): its verbs are no step. */
  cost?: Payment & { mana?: string };
  /** #1993: the MANDATORY additional cost of the spell the clause prints (CR 118.8: "As an additional cost to cast this spell, discard a card."), when its whole phrase is one the reader holds (`additionalCostOf`). The cost is no step: `steps` is empty and its abilities are `costAbilities`.
   *  Absent = the clause prints none, or one that is not read (`later: additional-cost`): an optional cost, a choice, an X, a part of another kind. */
  additional?: Payment;
  /** Ability indices of what the unit no longer carries as a step because it is the cost, or the put's own state ("put it onto the battlefield tapped"): attribution only, so no ability is left on no step. Ascending. */
  costAbilities?: number[];
  /** A mana ability (CR 605.1a): no stack. Activated abilities only. */
  mana?: true;
  /** A modal spell or ability (CR 700.2): the header's choice and each mode's steps in printed order. `choose` is the number of modes chosen; `upTo` says that many at most ("up to two", "any number"), and `min: 1` that at least one must be ("one or more", "one or both").
   *  The mode clauses are no units of their own; the header's unit is on the header's clause id, its `steps` empty. Absent where the header's words are not one of those choices (the unit says `modal: choose unread` and the modes stay units). */
  modes?: { choose: number; upTo?: true; min?: 1; modes: Step[][] };
  /** Ability indices the modal HEADER made, not any mode (face a dilemma, CR 700.2 reminder): attribution only, as `costAbilities`. Ascending. */
  headerAbilities?: number[];
  /** The event that starts a triggered unit, from the records: `events` are the trigger verbs ("cast", "enters", ...) over the unit's triggered abilities, `self` is true when each of them watches the card itself, `actor` is who the event names where the record says
   *  (`you`, `each-opponent` for an opponent's event, `each-player` for anyone's). Written only on a triggered unit. CEILING: a unit whose abilities differ in subject, or whose record names no actor, writes no `self` / `actor`; a mixed-kind unit is read as its first ability's kind (`kindOf`). */
  trigger?: {
    events: string[]; self?: true; /** E5b-F7 T11 (CR 603.2): the trigger hears the card itself OR another object of the class its non-self ability names ("this creature or another enchantment you control"); `self` stays absent (not every ability watches the card). */ union?: true; actor?: Who;
    /** CF3a: "This ability triggers only once each turn": the TRIGGER fires at most once a turn, whatever the number of events. Printed riders only. The simulator honours it on a unit whose header it reads whole (matcher `askingUnit`), and refuses the unit otherwise. */
    oncePerTurn?: true;
    /** CF3a: "... for the first time each turn": part of the trigger EVENT (the grammar's `TriggerReading.oncePerTurn`): only the first such event of the turn triggers it. Read off the printed header. The simulator honours it on a unit whose header it reads whole (matcher `askingUnit`), and refuses the unit otherwise. */
    firstEachTurn?: true;
  };
  /** CF3a (CR 602.5, 606.3, 603.2h): when and how often the unit's ability may be used, read once from the printed restriction sentence. Absent = none printed. The engine honours an activation's sorcery and your-turn timing, a count a turn and a board-count condition, and refuses a unit carrying any other (matcher `activationReasons`, `limitReasons`). See `derive/limits.ts`. */
  limits?: UnitLimits;
  /** #1993: the header read whole where `trigger` does not hold it. Written only when nothing else of the clause is unread; `read.unread` keeps the reasons it had, so a reader that does not ask for this refuses the unit. */
  header?: TriggerHeader;
  /** #1993: the clause read for a reader that plays one seat and asks for it (the simulator): see `CountedReading`. `read` keeps the reasons it had, so any other reader refuses the unit as before. */
  counted?: CountedReading;
  steps: Step[];
  read: UnitRead;
}

export interface CardTags {
  oracleId: string;
  schemaVersion: number;
  promptVersion: number;
  model: string;
  characteristics: Characteristics;
  abilities: Ability[];
  /** THE CARD FORM (spec 2.9, CF1; #1993): one `Unit` per printed rules clause, its steps in printed order, written beside `abilities` the way `manaLines` is (read once at derive time, so no consumer parses oracle text
   *  again). `abilities` stay the edge records; no edge reads `units`. Absent on a card with no clause and no ability. */
  units?: Unit[];
  /** CF3a: the keywords each face prints (Flash and cycling so far), beside `units`. See `FaceForm`. Absent when no face prints one the table holds. */
  faces?: FaceForm[];
  /** Every way this card puts mana in front of you, per face (#1169). See `ManaLine`. Absent when it has none. */
  manaLines?: ManaLine[];
  /** Makes other sources produce colours (Chromatic Lantern). Absent on every other card. */
  staticFixer?: StaticFixer;
  /** Puts lands onto the battlefield from the library (Cultivate, Evolving Wilds). Absent on every other card. */
  landFetch?: LandFetch;
  /** Every mana line the card has is spent in the using: an instant or sorcery's mana (Dark Ritual), or a source
   *  that sacrifices itself for it (Lotus Petal, a Treasure). Only `true` is written. A card with a permanent face
   *  that taps for mana as well is not a one-shot. */
  isOneShot?: true;
  /** The card has no mana cost and is only ever put into play by Suspend (Mox Tantalite, Lotus Bloom): not fast
   *  mana, however much it taps for. Only `true` is written. */
  suspendOnly?: true;
  /** Trigger events the clause layer named and derivation could not turn into a verb -- the
   *  "surface, never swallow" channel. Computed by `deriveAbilities` since 2026-08 and DROPPED by
   *  `deriveCardTags` until 2026-09-05, so every reader of it (`isolated-cards.ts`, the census)
   *  saw an empty list and the eerie "fully unlock a Room" half vanished without a trace. Absent
   *  when empty. */
  unknownTriggers?: string[];
  /** Actions the clause layer named and derivation could claim for nothing: no effect kind and no emit. The same
   *  "surface, never swallow" channel as `unknownTriggers`, and the same bug: `deriveAbilities` has returned it
   *  since 2026-08 and `deriveCardTags` threw it away, so a dropped clause was visible only to a census script that
   *  re-ran derive. Each entry carries the clause that printed it, so a reader can join it to `abilities[].clause`.
   *  Only the actions that REACH the claim test are listed. A clause skipped whole (a granted token's, a next-end-step
   *  cleanup folded into its maker) or a twin spliced out records nothing, by design: each has its home elsewhere.
   *  Absent when empty. */
  unclaimed?: UnclaimedAction[];
  /** True for a hand-verified tag that must survive automated re-tagging (e.g. a prompt-version
   *  bump). needsRetag short-circuits to false for a pinned tag regardless of version drift —
   *  set this only for cards where the LLM has demonstrably gotten the shape wrong and a human
   *  fixed it directly (see docs/superpowers/plans/2026-07-28-strategy-gap-fixes.md Task 2). */
  pinned?: boolean;
}
