import { cardRate } from "./rate-stats.js";
import {
  COMMANDER_BOOST,
  rankThemes,
  computeCohesion,
  loadImpactWeights,
  computeDeckStats,
  computeSynergyRatings,
  describeTag,
  ComboIndex,
  type Combo,
  type DeckReport,
  type SynergyEdge,
  type CardSynergy,
  type Reason,
  type TagStats,
  type ImpactWeights, type GameState, type Marker } from "@edh-seer/engine";
import type { CardTags } from "@edh-seer/tagger";
import type { DeckCard, Hierarchy } from "./types.js";
import { faceDeckCards } from "./faces.js";
import { deckCoverage } from "./coverage.js";
import { loadHierarchy, subsumptionMap } from "./hierarchy.js";
import { makeGateWeigher } from "./effect-gate-weight.js";
import { deckSentence } from "./deck-sentence.js";
import { applyAnthems, applyState, reachableMarkers } from "./layers.js";
import { tokenSeats, pairReasons, cardThemeTags, axisThemeTags, cardCaresTags, directedReasons, createsReasons, createsForYou, claimCount, ROLE_NOT_SYNERGY, meldReason, revenantToughness, creatureCoTypes, type ReasonOptions } from "./edges.js";
import { createdTokenRefs, type TokenRef } from "./tokens.js";
import { GETS_AN_EMBLEM } from "@edh-seer/tagger/emblem";
import { flipPerspective, opponentHeld } from "./perspective.js";
import { commanderSubtypes, markCommander, resolveSharedTypes } from "./commander.js";
import { defenderScopes, freeDefenders } from "./defender-enablers.js";
import { deckLandTypes, deckSubtypeCounts, resolveChosenTypes } from "./chosen-type.js";
import { computeCardBuckets } from "./buckets.js";
import { groupEdgesByArchetype } from "./mechanisms.js";
import { cardSignalOf } from "./card-signal.js";
import { buildAxis, maxAxisWeight, relationThemeFreq } from "./axis.js";
import { loadRelationStats } from "./relation-stats.js";
import { AXIS_ON_THRESHOLD, FEEDER_SHARE, edgeWeight } from "./card-strength.js";
import { makeFold } from "./theme-fold.js";
import { unmetConditionTags } from "./deck-fit.js";
import { magnitudeMultipliers } from "./magnitude.js";
import { buildSupplyDemand } from "./supply-demand.js";
import { detectArchetypes, detectPolymorph } from "./archetypes.js";
import { adjustedParentTargets, computeBuild, detectBuildCategories, rolesByCard, doubleDutyRating, templateBlend } from "./build.js";
import { tokenQuotes } from "./rules.js";
import { cutCandidates, deckSlack, trimOrder, unjudgedCandidates } from "./cut-list.js";
import { computeDeckMath } from "./deck-math.js";
import { recommendedLands } from "./land-count.js";
import { comboPayoffs } from "./combo-payoffs.js";
import { commanderIdentity } from "./answer-pool.js";
import { deckCastability, type CardCastability } from "./castability.js";
import { loadThemeStats } from "./theme-stats.js";
import { themeMembership, themeCandidates } from "./themes.js";
import { orderHeadline, demoteUnrankableHeadline, demoteThinHeadline, headlineFloor } from "./theme-promote.js";
import { rankThemesByLoop } from "./theme-loop.js";
import { deckThing } from "./thing.js";
import { deckBracket } from "./brackets.js";
import { unmetLandConditions } from "./unmet-land-conditions.js";
import { commanderDamage } from "./commander-damage.js";
import { manaModel } from "./goldfish.js";
import { deckLegality, upcomingCards } from "./legality.js";
import { COMMANDER_TAX_CAVEAT, COMMANDER_TAX_PER_CAST } from "./format.js";
import { countsAsLand } from "./typeline.js";
import { faceKey } from "./face-key.js";

/**
 * Structured-engine counterpart of `@edh-seer/engine`'s `analyzeDeck`: same `DeckReport` shape,
 * but edges come from oracle-text-derived structured tags (producer emits / consumer
 * triggers, static-effect subjects) instead of the flat produces/cares tag vocabulary.
 *
 * `combos` is populated from an optional `ComboIndex` (empty when none is supplied) and theme
 * ranking uses a uniform TagStats (deck-frequency-only; no global IDF corpus yet).
 */
const RAMP_EFFECT_KINDS = new Set(["mana-generation", "fast-mana", "ritual"]);
const REMOVAL_EFFECT_KINDS = new Set(["damage", "forced-sacrifice"]);

/** Type-line land detection, shared by the nonland-card map and the nonland count so both stay
 *  in sync. */
const isLand = (dc: DeckCard): boolean => countsAsLand(dc.card);

/** Best-effort structured proxy for the flat engine's ramp/draw/removal role counts. Counts
 *  distinct cards, not abilities. Removal is approximated as damage/forced-sacrifice effects
 *  targeting the opponent's side — the structured schema has no dedicated destroy/exile kind. */
function computeRoles(cards: DeckCard[]): { ramp: number; draw: number; removal: number } {
  let ramp = 0;
  let draw = 0;
  let removal = 0;
  for (const dc of cards) {
    if (!dc.tags) continue;
    let hasRamp = false;
    let hasDraw = false;
    let hasRemoval = false;
    for (const a of dc.tags.abilities) {
      if (RAMP_EFFECT_KINDS.has(a.effect.kind)) hasRamp = true;
      if (a.effect.kind === "draw-card") hasDraw = true;
      if (REMOVAL_EFFECT_KINDS.has(a.effect.kind) && a.effect.subject?.control === "opp") hasRemoval = true;
    }
    if (hasRamp) ramp++;
    if (hasDraw) draw++;
    if (hasRemoval) removal++;
  }
  return { ramp, draw, removal };
}

/** Build the synthetic node for a token derivation row -- a `DeckCard`-shaped entry the pair loop
 *  can walk exactly like a real card, carrying the token's OWN derived characteristics and
 *  abilities. Only the fields `Card` requires are synthesized; the rest (mana cost, produced mana,
 *  ...) genuinely do not apply to a permanent that is never cast. */
/** A ROLE TOKEN IS THE ROLE THE CARD MAKES (issue #564). Scryfall prints Roles as double-faced token
 *  objects -- "Wicked // Cursed" -- so Asinine Antics' Cursed Role and Charming Scoundrel's Wicked
 *  Role were one node read as "Wicked // Cursed", which looks like a card in the deck. When the
 *  maker's own text names one face ("create a Cursed Role token"), the node is that face: its own
 *  name ("Cursed Role") and its own id (`<oracleId>#Cursed`), so two makers of two roles get two
 *  nodes. The faces share one set of tags (every Role is an Aura enchantment token), so only the
 *  identity moves. Anything else -- a maker naming no face, a non-Role double-faced token -- keeps
 *  the token object as it is. */
function roleFace(ref: TokenRef, tags: CardTags, makers: DeckCard[]): { ref: TokenRef; tags: CardTags } {
  if (!ref.name.includes(" // ") || !/\bRole\b/.test(ref.typeLine)) return { ref, tags };
  const text = makers.map((f) => f.card.oracleText ?? "").join("\n");
  const faces = ref.name.split(" // ");
  const named = faces.filter((f) => new RegExp(`\\b${f.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")} Role\\b`, "i").test(text));
  // EXACTLY ONE: a maker naming both roles (a modal grant) keeps the whole token rather than lose one.
  if (named.length !== 1) return { ref, tags };
  const face = named[0]!;
  // The type line is per face too, or the drawer still shows a two-faced line beside a one-role name.
  const typeLine = ref.typeLine.split(" // ")[faces.indexOf(face)] ?? ref.typeLine;
  return { ref: { ...ref, name: `${face} Role`, typeLine }, tags: { ...tags, oracleId: `${tags.oracleId}#${face}` } };
}

function tokenDeckCard(ref: TokenRef, tags: CardTags): DeckCard {
  const c = tags.characteristics;
  return {
    card: { name: ref.name, typeLine: ref.typeLine, oracleText: "", keywords: c.keywords, colors: c.colors, manaValue: 0 },
    tags,
    isToken: true,
  };
}

/** WHICH FACE OF A MULTI-FACE CARD MAKES THIS TOKEN. `allParts` is a CARD-scoped Scryfall fact and
 *  `faceDeckCards` spreads it onto every face, so both faces of a transforming maker claimed to
 *  create everything the card can make. Two consequences, both measured on the 71 decks: a
 *  non-creating face drew a FALSE `creates:` edge (6 rows, all Reflection of Kiki-Jiki claiming the
 *  Goblin Shaman that Fable's Chapter I makes), and the token could never be read as PARTNERED off
 *  that face's genuine payoff, since the partner scan treats a maker's own edge as no partner.
 *
 *  THE FACE'S OWN PRINTED TEXT IS THE FACT: a `create` sentence naming the token. The sentence test
 *  matters -- a payoff face routinely says the token's name ("Sacrifice a Treasure:") and saying it
 *  is not making it.
 *
 *  A CARD-SCOPED FALLBACK WHEN NO FACE NAMES IT, and it is the conservative direction. Scryfall's
 *  typeless "Copy" row is never named in printed text, and a face whose text the corpus never stored
 *  names nothing either; attributing the token to no face at all would make it read PARTNERED off
 *  its own maker, which is the over-claim this scan exists to avoid. */
function facesCreating(faces: DeckCard[], ref: TokenRef): DeckCard[] {
  // AN EMBLEM IS GRANTED, NOT CREATED: the printed sentence is CR 114.2's "gets an emblem", and a
  // card has at most one emblem, so the cue needs no name.
  const named = ref.emblem
    ? GETS_AN_EMBLEM
    : new RegExp(`\\bcreate[sd]?\\b[^.]*${ref.name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`, "i");
  const printers = faces.filter((f) => named.test(f.card.oracleText ?? ""));
  return printers.length > 0 ? printers : faces;
}

/** Every token node a deck can make, plus the two directions of the maker relation. Exported
 *  because the GRAPH PROJECTION needs the identical node list: `projectDeckGraph` builds its nodes
 *  off the deck array it is given and drops a reason naming anything else as `offDeckReasons`, so a
 *  server that fed it only real cards would throw away every token edge this function's nodes
 *  earned. One fact, one path -- the caller re-deriving the dedupe is how the two lists drift. */
const POLYMORPH_AXIS = ["cheat:creature", "fodder:creature"] as const;

export function collectTokenNodes(
  deck: DeckCard[],
  tokenTags: (ref: TokenRef) => CardTags | null,
  hierarchy: Hierarchy = loadHierarchy(),
): {
  nodes: DeckCard[];
  /** FACE name (Task 7, faces-as-nodes: `deck`'s own entries, one per printed face) -> the
   *  oracleIds of the tokens it structurally creates. Keyed by face because its only reader,
   *  `pairPool`'s creates-edge check, is asking "did THIS face author the token" -- and since
   *  2026-08-28 the answer is per face rather than per card (`facesCreating`). */
  producerTokenOracles: Map<string, Set<string>>;
  /** token oracleId -> the FACE name(s) that make it. Physical until 2026-08-28, when
   *  `facesCreating` made the attribution real: a face that does not print the token is not its
   *  maker, so its edge to that token is a PARTNER. A single-face card's face name is its own. */
  tokenCreators: Map<string, Set<string>>;
} {
  const nodes: DeckCard[] = [];
  const producerTokenOracles = new Map<string, Set<string>>();
  const tokenCreators = new Map<string, Set<string>>();
  const byOracle = new Map<string, DeckCard>();
  // WHO GETS THE TOKEN (#1666): a token an opponent receives from your card (Beast Within's Beast, Overencumbered's Junk) is its own node, read from the receiving opponent's seat (`opponentHeld`), and a maker
  // that gives it to you is another. The oracle id carries the seat, as a Role face's carries its face, so makers of one seat share a node and the two never merge.
  type Made = { dc: DeckCard; ref: TokenRef; tags: CardTags; opp: boolean };
  const made: Made[] = [];
  for (const dc of deck) {
    // The sibling faces, so a face can ask whether ANY face prints the token before falling back.
    // `dc.parent` is set by `faceDeckCards` and absent on a single-face card and on a token.
    const siblings = dc.parent ? faceDeckCards(dc.parent) : [dc];
    for (const ref0 of createdTokenRefs(dc.card)) {
      const tags0 = tokenTags(ref0);
      if (!tags0) continue; // unresolved -- refuse, never fall back to a (name, typeLine) lookup
      const { ref, tags } = roleFace(ref0, tags0, siblings);
      // The faces that print the creation decide it, as `facesCreating` does for the maker relation below, so a card's faces agree on the seat.
      const printers = facesCreating(siblings, ref);
      const token = tokenDeckCard(ref, tags);
      // A maker that splits ("you and target opponent each create a Treasure") makes the token for BOTH seats and is the creator of each node.
      const seats = printers.map((f) => tokenSeats(f, token, hierarchy));
      const opp = tags.characteristics.emblem !== true && seats.some((x) => x.opp);
      const ours = !opp || seats.some((x) => x.ours);
      if (ours) made.push({ dc, ref, tags, opp: false });
      if (opp) made.push({ dc, ref, tags, opp: true });
    }
  }
  const ours = new Set(made.filter((m) => !m.opp).map((m) => m.tags.oracleId));
  for (const { dc, ref, tags: tags1, opp } of made) {
    const siblings = dc.parent ? faceDeckCards(dc.parent) : [dc];
    const tags = opp ? { ...opponentHeld(tags1), oracleId: `${tags1.oracleId}#opp` } : tags1;
    if (!byOracle.has(tags.oracleId)) {
      // WHO CONTROLS AN EMBLEM is whoever the granting ability names (CR 114.2), and the node is
      // read from OUR seat: an opponent's emblem gets its `you`/`opp` swapped (`flipPerspective`).
      // Read off the sibling faces' own abilities, because the grant sits on one face.
      const givenToOpp = ref.emblem === true && siblings.some((f) =>
        (f.tags?.abilities ?? []).some((a) => a.effect.kind === "emblem" && a.effect.subject?.control === "opp"));
      // A node's name is its identity on the graph, so an opponent's token that shares a deck with the same token for you takes the seat in its name.
      const named = opp && ours.has(tags1.oracleId) ? { ...ref, name: `${ref.name} (opponent's)` } : ref;
      const node = tokenDeckCard(named, givenToOpp ? flipPerspective(tags) : tags);
      byOracle.set(tags.oracleId, node);
      nodes.push(node);
    }
    // THE NODE EXISTS FOR THE CARD AND THE CREATION BELONGS TO A FACE. A token the deck can make
    // is on the graph whichever face makes it, so node building above is card-scoped; only the
    // maker relation below asks which face.
    if (!facesCreating(siblings, ref).some((f) => f.face === dc.face)) continue;
    let oracles = producerTokenOracles.get(dc.card.name);
    if (!oracles) producerTokenOracles.set(dc.card.name, (oracles = new Set()));
    oracles.add(tags.oracleId);
    let creators = tokenCreators.get(tags.oracleId);
    if (!creators) tokenCreators.set(tags.oracleId, (creators = new Set()));
    creators.add(dc.card.name);
  }
  return { nodes, producerTokenOracles, tokenCreators };
}

export function analyzeDeckStructured(
  inputs: DeckCard[],
  commanderNames?: string[],
  hierarchy: Hierarchy = loadHierarchy(),
  impactWeights: ImpactWeights = loadImpactWeights(),
  combos?: ComboIndex,
  themeStats: TagStats = loadThemeStats(),
  // Optional so every existing caller (~15: bins, the web server, the CLI) keeps working unchanged.
  // A caller that wants tokens on the graph supplies a lookup backed by the 94 rows Task 5 derived
  // into `cardTagsDerived` -- resolve via `tokens.findOne({printingIds: ref.printingId})` then
  // `cardTagsDerived.findOne({oracleId: tokenDoc._id})`, and return null (never a name lookup) when
  // either step misses.
  tokenTags?: (ref: TokenRef) => CardTags | null,
  /** A GAME STATE THE OWNER SET (roadmap W18): abilities it does not meet are silent, "X is your
   *  speed" resolves, creatures are read under the deck's anthems, and every edge the state alone
   *  created carries `enabledBy`. Undefined is the report as it always was. */
  state?: GameState,
  /** CR 702.139: the companion, outside the 100 (owner, 2026-09-22: legality AND synergy). It
   *  joins `unique` -- the pair search, the ratings and the card rows -- and NEVER `resolved`, which
   *  is the 100 every count, curve, category and simulation reads. */
  companions: DeckCard[] = [],
  unresolvedCompanions: string[] = [],
  /** THE PRECON KEEPER'S READING (P1, docs/plans/2026-10-04-precon-build-time.md): it reads the band,
   *  the mana base total and the synergy score, none of which reads the mana simulation, so it skips
   *  the 2,000-trial run (about half an analysis). The report then has no castability, no mana
   *  availability and no clock budget: never ship one. */
  opts: { skipSimulation?: boolean } = {},
): DeckReport {
  const rawInputs = inputs;
  inputs = applyState(inputs, state);
  const commanderSet = new Set(commanderNames ?? []);
  // A face node carries the FACE's name, and the decklist designated the CARD. Every commander test
  // over a `unique` entry goes through this; the ones over `resolved` keep using the name directly,
  // because `resolved` holds physical cards. BOTH faces of a two-faced commander read `true` here,
  // by ruling (2026-08-27, the board's own reviewer): the card is the commander whichever face is
  // up, so `COMMANDER_BOOST` applies to either face's edges -- pinned by the "still the commander on
  // its front face" test above and a partner-boost test below.
  const isCommanderNode = (dc: DeckCard): boolean => commanderSet.has(dc.parentName ?? dc.card.name);
  // A CARD IS NOT ITS OWN PARTNER. Two faces are one physical object and never both on the
  // battlefield (CR 712.8d-e for a transform, one chosen face for an MDFC), so a relation between
  // them is the self-reference family with a new door -- and the board's own ruling is
  // "shared rim, no link" (2026-08-27).
  // CORRECTED FROM THE REVIEW'S LITERAL PREDICATE (`(a.parentName ?? a.card.name) === (b.parentName
  // ?? b.card.name)`), which regressed `analyze.test.ts`'s "a real card whose name collides with the
  // token it creates" test: a maker and a same-NAMED token both have `parentName === undefined`, so
  // the fallback to `card.name` made two DIFFERENT nodes ("Twin" the card, "Twin" the token) read as
  // the SAME card and silently dropped their real edge -- exactly the name-collision bug Findings 1/2
  // (2026-08-16) already fixed once by keying identity off `isToken`, never off a name string. A face
  // relation is only real when BOTH sides carry the SAME DEFINED `parentName`; an undefined
  // `parentName` never counts as a match, however the two `card.name`s compare.
  const sameCard = (a: DeckCard, b: DeckCard): boolean =>
    a.parentName !== undefined && a.parentName === b.parentName;

  // Deck-aware passes, applied once before any edge formation. Chosen types resolve against what the
  // deck actually runs; the commander stamp marks WHICH cards the list designated, which is the only
  // way `SubjectFilter.commander` can ever be satisfied — see commander.ts.
  const counts = deckSubtypeCounts(inputs);
  const sharedWith = commanderSubtypes(inputs.filter((dc) => commanderSet.has(dc.card.name)).map((dc) => dc.tags));
  // A chosen COLOUR is one the deck plays: its commanders' identity (CR 903.4), unknown without a commander (#1360).
  const chosenIdentity = commanderIdentity(inputs, commanderSet);
  // A card that lets defenders attack (Arcades, High Alert, Rolling Stones ...) sits on another card, so it is read here, off the deck (#1756).
  const defenderFree = defenderScopes(inputs);
  const resolved: DeckCard[] = inputs.map((dc) => {
    if (!dc.tags) return dc;
    const tags = freeDefenders(resolveSharedTypes(resolveChosenTypes(dc.tags, counts, hierarchy, chosenIdentity), sharedWith), defenderFree);
    return { card: dc.card, tags: commanderSet.has(dc.card.name) ? markCommander(tags) : tags };
  });
  // The third deck fact, read at match time rather than written into the tags: what land types an
  // untyped land put can put, given the lands this deck runs. See `landPutFor` in edges.ts.
  // The fourth: which cards watch a TYPED creature entering, for `reuseEdges` (#571).
  const enterWatchers = resolved.flatMap((dc) => (dc.tags?.abilities ?? [])
    .filter((a) => a.trigger?.verbs.includes("enters") && a.trigger.subject.self !== true
      && (Array.isArray(a.trigger.subject.subtype) ? a.trigger.subject.subtype.length > 0 : a.trigger.subject.subtype !== undefined))
    .map((a) => ({ name: dc.card.name, subject: a.trigger!.subject })));
  // The fifth: whether an own-board static -N/-N kills anything worth killing (#805).
  const reasonOpts: ReasonOptions = { landTypes: deckLandTypes(resolved), enterWatchers, revenantToughness: revenantToughness(resolved), creatureCoTypes: creatureCoTypes(resolved) };
  // THE COMPANION, READ LIKE A DECK CARD FOR ITS RELATIONS AND COUNTED NOWHERE. A companion that is
  // also in the deck is a 903.11a violation legality reports; here it is simply not added twice.
  const deckNameSet = new Set(resolved.map((dc) => dc.card.name));
  const companionResolved: DeckCard[] = companions
    .filter((dc) => !deckNameSet.has(dc.card.name))
    .map((dc) => (dc.tags ? { card: dc.card, tags: resolveSharedTypes(resolveChosenTypes(dc.tags, counts, hierarchy, chosenIdentity), sharedWith) } : dc));
  const companionSet = new Set(companionResolved.map((dc) => dc.card.name));
  // Lookups by name (tags, cost, derivation, land-ness) must find the companion's row; the COUNTS
  // built off `resolved` must not see it. This is the array for the first kind only.
  const lookupPool: DeckCard[] = [...resolved, ...companionResolved];

  // ONE NODE PER CARD, WITH ITS COUNT (owner's ruling, 2026-08-15). `parseDecklistSections` expands
  // "6 Plains" into six entries, so the pair loop was producing six identical Farseek->Plains edges
  // and the graph six identical nodes. Measured across the 71 decks: 12.2% of card slots are
  // duplicate copies, and they carried 3,628 duplicate edges — 10.9% of the population.
  //
  // Deduped ONLY here, for the relations. `computeDeckMath` keeps the FULL list below, because every
  // figure it produces is a probability over a 100-card library and collapsing basics would silently
  // turn it into a 65-card deck. `deckFreq` keeps the full list too: theme frequency asks how much of
  // the deck carries a tag, which is a question about slots and not about distinct cards.
  const byName = new Map<string, { card: DeckCard; copies: number }>();
  for (const dc of resolved) {
    const seen = byName.get(dc.card.name);
    if (seen) seen.copies++;
    else byName.set(dc.card.name, { card: dc, copies: 1 });
  }
  // A FACE IS A NODE (2026-08-27, owner's ruling): "if you flip the card it can care about different
  // events and produce different ones". Expanded HERE and nowhere above -- `resolved` above stays the
  // physical cards, so `computeDeckMath`, `deckFreq`, `computeRoles`, `detectBuildCategories` and
  // `land-count.ts` keep counting a two-faced card once. E4 already prices an "Instant // Land" as a
  // FRACTION of a land; turning 100 slots into 105 entries there would break `lands 37/36`, the mana
  // simulation and castability at once.
  const unique = disambiguateFaceNames([...[...byName.values()].flatMap((v) => faceDeckCards(v.card)), ...companionResolved.flatMap(faceDeckCards)]);
  const quantities = Object.fromEntries([...byName].filter(([, v]) => v.copies > 1).map(([n, v]) => [n, v.copies]));
  // A rated row / an edge endpoint / a two-hop maker name is keyed by FACE name once `unique` is
  // face-split; every join below that reads `resolved` (built from PHYSICAL cards, one entry per
  // copy, never split) needs a way back. `derived` in particular defaults TRUE on a miss, so an
  // UNDERIVED two-faced card would silently report as read without this -- "a silent wrong answer
  // is worse than a missing one" (review fix, 2026-08-27).
  // A face name can equal a different deck card's name (Rampant Growth beside "Studious First-Year //
  // Rampant Growth", #1176); `disambiguateFaceNames` above gives such a face a name no card has, so
  // every Map keyed on the post-split name holds one entry per object.
  const uniqueByName = new Map(unique.map((dc) => [dc.card.name, dc] as const));
  const physicalName = (n: string): string => uniqueByName.get(n)?.parentName ?? n;

  // TOKEN NODES (Task 6, tokens-as-nodes). Structural, not inferred: `createdTokenRefs` is the EXACT
  // card->token link (a printing id against `tokens.printingIds`, Task 3/4a), so which token a card
  // makes is a fact, never a subject-matching guess. Deduped on the token's own `oracleId` -- several
  // makers of "Treasure" in one deck must share ONE node, not one each. `producerTokenOracles` is the
  // gate `createsReasons` needs: restricting it to AUTHORED emits means an untyped one (rare) could
  // still wildcard onto a token this card never actually makes, unless the pair loop below only ever
  // asks the question for a (maker, token-it-structurally-creates) pair in the first place.
  // `tokenCreators` is the reverse of `producerTokenOracles` -- oracleId -> the card name(s) that
  // make it. It feeds `tokenNodesReport` below: a token's "creator" set is what a partnering edge
  // must NOT be to count (an edge back to your own maker is not a partner, see that block).
  const { nodes: tokenNodes, producerTokenOracles, tokenCreators } = tokenTags
    ? collectTokenNodes(unique, tokenTags, hierarchy)
    : { nodes: [] as DeckCard[], producerTokenOracles: new Map<string, Set<string>>(), tokenCreators: new Map<string, Set<string>>() };

  // Pairwise edges over unordered pairs; i < j guarantees no self-pair and no double-count
  // (pairReasons already unions both directions for a given {a,b}).
  //
  // Token nodes ride along ONLY here -- the array this loop walks -- and nowhere below: not
  // `computeDeckMath`, `deckFreq`, `computeRoles`, `detectBuildCategories` or `ratedCards`, all of
  // which stay on `unique`/`resolved`. Every figure those produce is a probability over a 100-card
  // library, and a token is never drawn. `pairPool` puts every token AFTER every real card, so for
  // i < j a (real, token) cross-pair always has the real card at `i` -- exactly the shape
  // `createsReasons` demands.
  const pairPool: DeckCard[] = [...unique, ...tokenNodes];
  // LAYER 7c, ONLY UNDER A STATE: the stateless report keeps reading printed stats, so nothing it
  // says today changes until the owner sets a marker. Under one, a 1/1 under Samut at speed 4
  // enters as a 5/1 and a power-4 payoff sees it.
  if (state !== undefined) applyAnthems(pairPool, hierarchy);
  const edges: SynergyEdge[] = [];
  // FINDINGS 1/2 (owner review, 2026-08-16), FIXED PROPERLY on re-review (2026-08-16): the first cut
  // rebuilt this filter AFTER the fact by matching `edge.a`/`edge.b` against a set of token NAMES --
  // wrong, because names are not unique. 10 of the 71 calibration decks run a real card whose name
  // matches a token it creates (e.g. a card named "Treasure" alongside the Treasure token), and the
  // name filter silently dropped that real card's edges from `report.archetypes[].cards` and
  // `themeMembership`, same failure class as the leak it replaced but worse -- data loss with no
  // error, instead of a cosmetic extra entry.
  //
  // Fixed by tagging IDENTITY at the point each edge is created, where `a.isToken`/`b.isToken` are
  // still the actual node objects and cannot collide: `cardEdges` collects only the pairs where
  // NEITHER side is a token node, built alongside `edges` in the same loop rather than reconstructed
  // from it afterward. `report.edges` keeps every token edge, for the graph.
  const cardEdges: SynergyEdge[] = [];
  for (let i = 0; i < pairPool.length; i++) {
    for (let j = i + 1; j < pairPool.length; j++) {
      const a = pairPool[i], b = pairPool[j];
      if (sameCard(a, b)) continue; // a face never partners with its own other face
      const reasons = pairReasons(a, b, hierarchy, reasonOpts);
      if (b.isToken && producerTokenOracles.get(a.card.name)?.has(b.tags!.oracleId)) {
        reasons.push(...createsReasons(a, b, hierarchy));
      }
      if (reasons.length > 0) {
        const edge = { a: a.card.name, b: b.card.name, score: claimCount(reasons), reasons };
        edges.push(edge);
        if (!a.isToken && !b.isToken) cardEdges.push(edge);
      }
    }
  }
  edges.sort((x, y) => y.score - x.score);

  // A TOKEN PARTNERS WHEN SOMETHING BEYOND ITS OWN MAKER RELATES TO IT (owner's ruling, presentation
  // task). Scanned off `edges` -- the array already carries every token-touching pair, both the
  // maker's own `creates:` edge (Task 6) and whatever a payoff forms with the token directly (Task
  // 7's mediation). A Treasure that only ever edges back to a card in `tokenCreators.get(oracleId)`
  // (its own maker(s)) is unpartnered -- "this deck makes Clues and nothing cares" is a real
  // deckbuilding fact, not noise, which is why it stays IN the data (below) even though the default
  // view will hide it.
  const tokenOracleByName = new Map(tokenNodes.map((dc) => [dc.card.name, dc.tags!.oracleId] as const));
  const partneredOracles = new Set<string>();
  for (const edge of edges) {
    const aOracle = tokenOracleByName.get(edge.a);
    // `tokenCreators` and `edge.a`/`edge.b` are both FACE names since the attribution became per
    // face (2026-08-28), so the comparison is direct. It went through `physicalName` while the map
    // was physical-keyed, which is exactly what made a non-creating face's payoff read as the
    // maker's own edge.
    if (aOracle && !tokenCreators.get(aOracle)?.has(edge.b)) partneredOracles.add(aOracle);
    const bOracle = tokenOracleByName.get(edge.b);
    if (bOracle && !tokenCreators.get(bOracle)?.has(edge.a)) partneredOracles.add(bOracle);
  }
  // A TOKEN'S OWN ROLES (owner ruling 2026-09-27, #533): read off the ability its makers quote for it,
  // since a token node carries no printed text. Shown on the Roles shelves, never counted -- a token is
  // never drawn, which is why it stays out of `detectBuildCategories(resolved)` above.
  const madeBy = (dc: DeckCard): string[] => [...(tokenCreators.get(dc.tags!.oracleId) ?? [])].sort();
  const tokenRoles = rolesByCard(detectBuildCategories(tokenNodes.map((dc) => ({
    ...dc,
    card: { ...dc.card, oracleText: madeBy(dc).map((m) => tokenQuotes(uniqueByName.get(m)?.card ?? {}, dc.card.name.replace(/ \(opponent's\)$/, ""))).filter(Boolean).join("\n") },
  }))));
  const tokenNodesReport = tokenNodes.map((dc) => {
    const roles = tokenRoles.get(dc.card.name);
    return {
      name: dc.card.name,
      hasPartner: partneredOracles.has(dc.tags!.oracleId),
      // EVERY token names its makers (owner ruling 2026-09-27, #519): a Bird token as Summon:
      // Fenrir's landfall partner is rules-true, but the page must say whose Bird it is.
      madeBy: madeBy(dc),
      ...(roles?.length ? { roles } : {}),
    };
  });

  // Deck-local frequency of theme tags (cards whose abilities carry the tag).
  const deckFreq = new Map<string, number>();
  for (const dc of resolved) {
    if (!dc.tags) continue;
    for (const tag of axisThemeTags(dc.tags)) deckFreq.set(tag, (deckFreq.get(tag) ?? 0) + 1);
  }

  // DECK FIT: a condition naming something the deck does not have (owner, 2026-08-20). "If you have
  // a card that cares about red permanents and have none, it is not a very good card in the deck."
  // `conditionCares` states the demand as a theme tag and `deckFreq` already counts the supply, so
  // this is a JOIN over what is computed rather than new analysis.
  //
  // FOLDED, because supply is keyed FINER than demand: a planeswalker's own entry themes at its
  // SUBTYPE (`enters:liliana`), while Oath of Liliana asks for `enters:planeswalker`. That is the
  // same predicate `computeCohesion` settled on — `tag === want || fold(tag) === want` — and without
  // it every planeswalker condition would read unmet in a deck full of planeswalkers.
  //
  // The card's OWN tags are excluded: Warlock Class must not satisfy its own demand for a creature
  // dying. A card with no condition, or one whose demand the deck meets, reports nothing.
  const unmetByCard = unmetConditionTags(resolved, hierarchy);

  // The deck's strategy axis — commander theme tags (anchor) widened by dominant deck themes.
  const commanderThemeTags = new Set<string>();
  for (const dc of resolved) {
    if (dc.tags && commanderSet.has(dc.card.name)) {
      for (const tag of axisThemeTags(dc.tags)) commanderThemeTags.add(tag);
    }
  }
  // The own-theme relation families (tutor, copies, doubles, ...) are weighed as themes of their own: the
  // cards holding the relation x its cross-deck rarity (#1095). Nothing else about the axis moves.
  const axis = buildAxis(commanderThemeTags, deckFreq, themeStats, { freq: relationThemeFreq(edges.flatMap((e) => e.reasons)), stats: loadRelationStats() });
  // A POLYMORPH DECK'S PLAN IS ITS TWO RELATIONS (#965): the tokens it eats and the big creatures it
  // cheats out. The axis is built from cards' own theme tags, so a relation tag never reaches it --
  // and the suggestions weighed Transmogrify, which feeds both, as off-plan. Full weight, only when
  // the plan is detected; the same signals `detectArchetypes` reads below.
  // Relation families that carry no axis tag of their own take a weight from `axis.ts`: a parent theme
  // (`RELATION_PARENTS`, #972 step 1 and #1095), their own TF-IDF (`OWN_THEME_FAMILIES`, above), or 0 on
  // purpose (`ZERO_ON_PURPOSE`: ramp-target, land-condition, prowess -- owner ruling 2026-11-16).
  // CEILING: the three lists are closed and were drawn from the families the 71 calibration decks emit;
  // edges.ts's generic granted-effect channel keys any non-static effect as `<kind>:<subject>`, so a
  // family no calibration deck produced (counter-placement, untap, type-grant, ...) is in no list and
  // weighs 0 silently, as every parentless family did before #1095.
  const earlySignals = resolved.filter((dc) => dc.tags && !isLand(dc)).map((dc) => cardSignalOf(dc.card, dc.tags!));
  if (detectPolymorph(earlySignals, resolved.filter((dc) => !isLand(dc)).length)) for (const tag of POLYMORPH_AXIS) axis.set(tag, 1);
  // AXIS_BOOST, AXIS_ON_THRESHOLD and FEEDER_SHARE live in `card-strength.ts`, which swaps read too.
  const ROLE_BLEND = impactWeights.roleBlend ?? 1; // config, not a constant: see spec §3.1

  // Axis / coverage pass (undirected — unchanged semantics).
  const onAxisCards = new Set<string>();
  const bestAxisWeight = new Map<string, number>();
  for (const edge of edges) {
    const maxW = maxAxisWeight(edge.reasons, axis);
    if (maxW >= AXIS_ON_THRESHOLD) { onAxisCards.add(edge.a); onAxisCards.add(edge.b); }
    bestAxisWeight.set(edge.a, Math.max(bestAxisWeight.get(edge.a) ?? 0, maxW));
    bestAxisWeight.set(edge.b, Math.max(bestAxisWeight.get(edge.b) ?? 0, maxW));
  }

  // Directional aggregation: for each directed edge p→c (p FEEDS payoff c), the payoff accrues the
  // full edge weight (it is the sink); the feeder accrues a β share. Both are √-damped (concave):
  // an anchor rises with its support instead of being flattened toward the mean of its feeders (the
  // old dampByAlpha ÷partnerCount behavior). A card that both feeds and is fed earns both terms.
  // CEILING: directedReasons(p,c) re-runs the O(n²) reason computation vs. the undirected `edges`
  // build above — acceptable at deck scale (~100 cards); a future pass could build directed and
  // undirected reasons together in one O(n²) sweep instead of two.
  interface Dir { support: number; feederSum: number; partnerCount: number; partners: { name: string; contribution: number; reasons: Reason[] }[] }
  const dir = new Map<string, Dir>();
  // Deduped for the same reason the undirected loop above is: six copies of a basic contributed six
  // times to every partner's support, inflating per-card ratings by however many copies the deck ran.
  for (const dc of unique) dir.set(dc.card.name, { support: 0, feederSum: 0, partnerCount: 0, partners: [] });

  // THE RATINGS PASS WALKS THE SAME TWO HOPS THE GRAPH DOES (2026-08-18). Task 7 made tokens
  // MEDIATE -- a maker no longer edges straight to a token payoff, it edges to the token and the
  // token edges to the payoff -- but this loop iterates `unique`, the real cards, so a relation that
  // now lives on a token node was invisible to it. Measured before the fix: 100 cards across the 71
  // decks had ZERO directed partners while carrying token edges, 43 of them having had partners
  // before mediation, the worst being Caretaker's Talent ("whenever one or more tokens you control
  // enter, draw a card") at 30 partners -> 0 in `naya-spellslinger` -- a token payoff reading as
  // synergising with nothing in a token deck. A wrong sentence, not a missing one.
  //
  // The fix is TRAVERSAL, not a second copy of the fact: the reasons still live on the token edges
  // and this pass borrows them for the pair they connect. Both directions are walked, because both
  // were direct edges before mediation -- maker -> token -> payoff (Empty the Warrens feeding
  // Caretaker's Talent) and buff -> token -> maker (an anthem on Soldiers relating to what makes
  // Soldiers).
  //
  // MERGED INTO THE PAIR'S DIRECT REASONS, NOT CREDITED SEPARATELY, and that is what keeps it from
  // inflating: `impactEdgeWeight` takes the max per distinct tag, so a maker whose four token types
  // all satisfy one `enters:any` trigger scores that tag ONCE -- exactly as the single direct edge
  // did before. A separate credit per token would have paid it four times.
  const hopKey = (p: string, c: string): string => `${p} -> ${c}`;
  const twoHopReasons = new Map<string, Reason[]>();
  // THE MEMBERSHIP CENSUS IS TOKEN-BLIND WITHOUT THIS (roadmap A2). `allReasons` below is built from
  // `cardEdges`, which excludes every edge touching a token -- correctly, since a token is not a card
  // in the deck -- so a token deck's whole plan sits on exactly the excluded edges and
  // `themeMembership` reads a surplus/payoff split that is missing it. The same two hops the ratings
  // pass walks are re-stamped onto the REAL cards at their ends and handed to the census. Not a
  // second copy of the fact: these Reasons never reach `report.edges`, `report.archetypes` or the
  // graph, only the census.
  const twoHopCensusReasons: Reason[] = [];
  const addHop = (p: string, c: string, reasons: Reason[]): void => {
    // `p === c` alone is defeated by a face split: front -> token -> back is two DIFFERENT names
    // for the same physical card, so the guard has to compare PHYSICAL identity (`physicalName`),
    // not the face-name strings this function is called with (review fix, 2026-08-27).
    if (reasons.length === 0 || physicalName(p) === physicalName(c)) return; // a card does not feed itself through its own token
    const existing = twoHopReasons.get(hopKey(p, c));
    if (existing) existing.push(...reasons);
    else twoHopReasons.set(hopKey(p, c), [...reasons]);
    for (const r of reasons) {
      twoHopCensusReasons.push({
        ...r,
        producer: p,
        consumer: c,
        producerIsToken: undefined,
        consumerIsToken: undefined,
        // A token's own `enters` is IMPLIED -- the token existing supplies it -- but the CARD at the
        // producing end of the hop authored it by making the token, so for the card the supply is
        // surplus, not baseline. Only re-stamp the direction whose producer was the token.
        impliedProducer: r.producerIsToken ? undefined : r.impliedProducer,
      });
    }
  };
  for (const t of tokenNodes) {
    const makers = tokenCreators.get(t.tags!.oracleId);
    if (!makers) continue;
    // WHO GETS THE TOKEN DECIDES WHETHER THE HOP EXISTS. Beast Within and Generous Gift hand their
    // Beast/Elephant to the permanent's CONTROLLER -- an opponent -- and a payoff reads "tokens YOU
    // control", so crediting them would state a synergy the card cannot supply. Caught by measuring:
    // the first cut lifted Beast Within and Generous Gift from 0 to 2.0 in `naya-spellslinger`, which
    // is exactly the case CLAUDE.md already flags as why `isolated-cards.ts` reads as an upper bound.
    // `makers` is keyed by PHYSICAL name (collectTokenNodes, finding 3, 2026-08-27); `addHop`
    // and `twoHopReasons` are keyed by FACE name, and `createsForYou` reads a face's OWN
    // (face-filtered) abilities -- a two-faced maker's non-creating face must not pass just
    // because its sibling does. So this resolves each physical maker name back to whichever of
    // its OWN faces are present in `unique` (one, for a single-face card) and keeps only the
    // face(s) that individually pass `createsForYou` -- fixing the regression finding 3's own fix
    // introduced: `uniqueByName.get(m)` was always `undefined` for a two-faced maker, since
    // `uniqueByName` has no entry under a combined "Front // Back" string, so `ourMakers` was
    // always empty and the whole hop was silently skipped for every two-faced maker.
    const ourMakers = unique
      .filter((dc) => makers.has(dc.card.name))
      .filter((dc) => createsForYou(dc, t, hierarchy))
      .map((dc) => dc.card.name);
    if (ourMakers.length === 0) continue;
    for (const other of unique) {
      const name = other.card.name;
      const tokenFeeds = directedReasons(t, other, hierarchy, reasonOpts); // token -> card
      const feedsToken = directedReasons(other, t, hierarchy, reasonOpts); // card -> token
      for (const maker of ourMakers) {
        addHop(maker, name, tokenFeeds);
        addHop(name, maker, feedsToken);
      }
    }
  }

  // THE MAGNITUDE DISCOUNT (spec 2026-08-18). Computed ONCE per deck off the same undirected
  // `edges` reasons the pass below re-derives directionally, so the ratio a card is judged against
  // is the deck's whole claim population and not the pair's. `beta: 0` (the shipped default)
  // makes `magnitudeMultipliers` return empty maps -- but gate the CENSUS itself on beta > 0, not
  // just its output, so "ships inert" is literally true: every analyze() call was building the
  // whole supply:demand census (an O(reasons) pass over the deck) and throwing it away.
  const magOpts = impactWeights.magnitude;
  const mag = magOpts && magOpts.beta > 0
    ? magnitudeMultipliers(
        buildSupplyDemand(
          edges.flatMap((e) => e.reasons),
          // `resolved`, every physical copy -- not `unique` (deduped by name). `library` inside
          // `buildSupplyDemand` is `inputs.filter(!isCommander).length`, and you draw from real
          // copies: a 30-basic deck has ~70 DISTINCT non-commander names but 99 real cards, a ~40%
          // undercount of the library `pDrawn` divides by. `byName` in there already dedupes for
          // the shape of the row, so array length is the only thing this changes.
          resolved.map((dc) => ({
            name: dc.card.name,
            tags: dc.tags ?? null,
            isCommander: commanderSet.has(dc.card.name),
          })),
        ),
        magOpts,
      )
    : { feeder: new Map<string, number>(), payoff: new Map<string, number>() };

  // The companion reaches the hand once a game, so a combo it completes is a combo this deck can
  // assemble -- and it is in the bracket's Game Changer and combo count for the same reason. (Computed before the pair loop since #827: the loop reads which pairs are pieces of one combo.)
  const deckNames = new Set([...resolved.map((dc) => dc.card.name), ...companionSet]);
  const foundCombos: Combo[] = combos?.combosContainedIn(deckNames) ?? [];
  /** Two cards that are pieces of ONE combo found in this deck (#827 review): their direct entry stays first, see the reorder below. */
  const inOneCombo = (a: string, b: string): boolean => foundCombos.some((cb) => cb.cards.includes(physicalName(a)) && cb.cards.includes(physicalName(b)));
  for (let i = 0; i < unique.length; i++) {
    for (let j = 0; j < unique.length; j++) {
      if (i === j) continue;
      const p = unique[i], c = unique[j];
      if (sameCard(p, c)) continue; // a face never feeds its own other face
      const hop = twoHopReasons.get(hopKey(p.card.name, c.card.name));
      // MELD IS THE ONE RELATION `directedReasons` CANNOT SEE, and this loop is what the card line
      // and its partner list are built from. `edges` above goes through `pairReasons`, which carries
      // `meldReason`; this loop did not, so a meld pair had an edge in the report and "synergizes
      // with 0 cards" on both card lines. Symmetric, so each direction adds it once and
      // `distinctPartners` below dedupes the pair. Found 2026-09-05, the day `meldPartner` came back
      // onto the corpus (docs.ts) -- the month it was absent hid this.
      const direct = [...directedReasons(p, c, hierarchy, reasonOpts), ...meldReason(p, c)]; // p feeds c
      // THE TOKEN'S REASON IS SAID BEFORE THE MAKER'S OWN SINGLE ENTRY (#827). Krenko is a creature, so "When Krenko enters, Impact Tremors deals 1 damage" is true -- but it is the card's own implied entry, once (`impliedProducer`, `oneshot`), the
      // baseline every creature has, and the Goblins he makes every turn are what the pair is worth. The partner list prints its first reason, so the direct entry read first and named the wrong thing. WHAT THE CODE DOES: for each tag on which the direct
      // list holds such a baseline entry AND a token hop states the same tag, the hop's reasons for that tag go FIRST (ahead of every other direct reason too, not only the baseline: Urza's Saga -> Altar of the Brood), then the other direct reasons, then the
      // remaining hop reasons, and the baseline entry LAST. It is kept; a pair with no such hop keeps its order. Membership, score and weight are untouched (`edgeWeight` takes the max per tag).
      // NOT FOR TWO PIECES OF ONE COMBO FOUND IN THE DECK: a maker whose own entry repeats keeps its direct entry first, since the combo is (Acererak's "return Acererak to its owner's hand" re-enters it over and over; since #1811 that entry is labelled repeatable, so the guard no longer decides for the four self-bouncing cards and stays for any other maker still labelled `oneshot`) the pair's worth.
      // CEILING: the rule assumes the token's repeated entry outweighs the maker's single entry. That fails for a payoff whose value depends on the ENTERING creature's power or toughness: Jaws of Defeat ("loses life equal to the difference between that
      // creature's power and its toughness") is worth 2 for Hornet Nest (0/2) and 0 for the 1/1 Insects it makes, yet the Insect sentence leads (abzan-defenders). The same blind spot covers any payoff that counts the entering creature's own stats, and a self-bouncing
      // or a self-repeating ETB that is still labelled `oneshot` (the four self-bouncing cards of #1811 are not) and that no combo row lists.
      const hopTags = new Set((hop ?? []).filter((r) => r.producerIsToken).map((r) => r.tag));
      const baseline = (r: Reason): boolean => r.impliedProducer === true && r.repeatability === "oneshot" && hopTags.has(r.tag) && !inOneCombo(p.card.name, c.card.name);
      const reasons = hop
        ? [...hop.filter((r) => r.producerIsToken && hopTags.has(r.tag) && direct.some((d) => baseline(d) && d.tag === r.tag)), ...direct.filter((r) => !baseline(r)),
          ...hop.filter((r) => !(r.producerIsToken && direct.some((d) => baseline(d) && d.tag === r.tag))), ...direct.filter(baseline)]
        : direct;
      if (reasons.length === 0) continue;
      // Two weights, not one: the discount belongs to the crowded side. A supply-glutted tag cuts
      // what the FEEDER earns for supplying it and leaves the payoff's support alone; a
      // demand-glutted tag does the mirror.
      const wPayoff = edgeWeight(reasons, impactWeights, axis, (tag) => mag.payoff.get(tag) ?? 1);
      const wFeeder = edgeWeight(reasons, impactWeights, axis, (tag) => mag.feeder.get(tag) ?? 1);
      // Commander boost: credit is amplified when the OTHER endpoint is the commander (mirrors the
      // old boostForA/boostForB semantics).
      const payoffBoost = isCommanderNode(p) ? COMMANDER_BOOST : 1;
      const feederBoost = isCommanderNode(c) ? COMMANDER_BOOST : 1;
      const cAgg = dir.get(c.card.name)!;
      const pAgg = dir.get(p.card.name)!;
      cAgg.support += wPayoff * payoffBoost;
      cAgg.partnerCount += 1;
      cAgg.partners.push({ name: p.card.name, contribution: wPayoff * payoffBoost, reasons });
      pAgg.feederSum += FEEDER_SHARE * wFeeder * feederBoost;
      pAgg.partnerCount += 1;
      pAgg.partners.push({ name: c.card.name, contribution: FEEDER_SHARE * wFeeder * feederBoost, reasons });
    }
  }
  const authorityByName = new Map<string, number>();
  for (const [name, d] of dir) authorityByName.set(name, Math.sqrt(d.support));

  const presentCommanders = resolved.map((dc) => dc.card.name).filter((n) => commanderSet.has(n));
  const comboCardNames = new Set(foundCombos.flatMap((c) => c.cards));
  // A LOOP'S PAYOFF IS ITS WIN CONDITION (owner, 2026-09-29): every card that eats what a known loop
  // repeats and reaches the opponents, beyond the loop's own pieces (`combo-payoffs.ts`).
  const combosWithPayoffs: Combo[] = foundCombos.map((c) => {
    const payoffs = comboPayoffs(resolved, c);
    return payoffs.length > 0 ? { ...c, payoffs } : c;
  });
  // Every payoff the win plan names; the cut list reads only the ones not already protected as pieces.
  const comboPayoffNames = new Set(combosWithPayoffs.flatMap((c) => (c.payoffs ?? []).map((p) => p.name)));
  const tagsByName = new Map(lookupPool.map((dc) => [dc.card.name, dc.tags] as const));

  const VERSATILITY_STEP = 0.15;
  const COMBO_BONUS = 1.5;
  const WIN_CON_AUTHORITY_WEIGHT = 1.0; // tunable: how much a well-fed anchor's authority reads as win-con.
  const maxAuthority = Math.max(0, ...authorityByName.values());

  const cards: CardSynergy[] = [...dir.entries()]
    .map(([name, v]) => {
      const authority = authorityByName.get(name) ?? 0;
      const feederLift = Math.sqrt(v.feederSum);
      // THE BLEND IS STATED, NOT EMERGENT (spec 2026-08-18-per-role-score §3.1). A card carries one
      // score summed across BOTH roles, so a discount on its glutted-FEEDER role drags its rating
      // in a scarce-PAYOFF role nothing discounted -- the measured reason the magnitude term ships
      // off. `roleBlend: 1` is the historical behaviour exactly; absent reads as 1.
      // CARD IMPACT FROM THE RATE (roadmap Y9; owner 2026-09-18): the headline score times
      // `1 + rateWeight × (percentile − 0.5)`, the percentile within the card's family over the
      // corpus. On the CARD, never the edge (ruling 2026-09-10). Inert at rateWeight 0.
      const rated = cardRate(uniqueByName.get(name)!, impactWeights.rateWeight ?? 0);
      const score = (authority + ROLE_BLEND * feederLift) * rated.factor;
      // `name` is a `dir` key -- a FACE name once `unique` is face-split -- and `tagsByName`/
      // `comboCardNames` are built from `resolved`, keyed by the PHYSICAL card (review fix,
      // 2026-08-27: pre-fix a two-faced card's buckets and combo bonus were silently lost).
      const tags = tagsByName.get(physicalName(name));
      const raw = tags ? computeCardBuckets(tags, impactWeights) : { consistency: 0, efficiency: 0, "win-condition": 0 };
      const authorityNorm = maxAuthority > 0 ? authority / maxAuthority : 0;
      const winCondition = raw["win-condition"] + (comboCardNames.has(physicalName(name)) ? COMBO_BONUS : 0) + WIN_CON_AUTHORITY_WEIGHT * authorityNorm;
      const bucketCount =
        (score > 0 ? 1 : 0) + (raw.consistency > 0 ? 1 : 0) + (raw.efficiency > 0 ? 1 : 0) + (winCondition > 0 ? 1 : 0);
      const versatilityMult = 1 + VERSATILITY_STEP * Math.max(0, bucketCount - 1);
      // Dedupe partners by name (a mutual pair — each feeds AND is fed by the other — otherwise
      // appears twice, once per direction), keeping the max-contribution entry. Display-only: score
      // and authority above are computed from v.support/v.feederSum directly, unaffected by this.
      const dedupedPartners = new Map<string, { name: string; contribution: number; reasons: Reason[] }>();
      for (const partner of v.partners) {
        const existing = dedupedPartners.get(partner.name);
        if (!existing || partner.contribution > existing.contribution) dedupedPartners.set(partner.name, partner);
      }
      const distinctPartners = [...dedupedPartners.values()];
      const base = {
        name,
        // `name` is a `dir` key, i.e. a FACE name once `unique` is face-split -- `uniqueByName`
        // (built off the same `unique` array) is the way back to the DeckCard `isCommanderNode`
        // needs. Every name in `dir` came from `unique`, so the lookup is never absent.
        isCommander: isCommanderNode(uniqueByName.get(name)!),
        ...(companionSet.has(physicalName(name)) ? { isCompanion: true } : {}),
        score,
        authority,
        feederLift,
        ...(rated.best ? { rate: rated.best } : {}),
        partnerCount: distinctPartners.length,
        topPartners: distinctPartners
          .sort((x, y) => y.contribution - x.contribution)
          .slice(0, 5)
          .map(({ name, reasons }) => ({ name, score: claimCount(reasons), reasons })),
      };
      return bucketCount > 0
        ? { ...base, bucketScores: { consistency: raw.consistency * versatilityMult, efficiency: raw.efficiency * versatilityMult, "win-condition": winCondition * versatilityMult }, bucketCount }
        : base;
    })
    .sort((x, y) => y.score - x.score || y.partnerCount - x.partnerCount || x.name.localeCompare(y.name));

  const nonlandByName = new Map(lookupPool.map((dc) => [dc.card.name, !isLand(dc)] as const));
  const { ratingByName, payoffRatingByName, feederRatingByName, positiveCoherence } = computeSynergyRatings(
    cards.map((c) => ({
      name: c.name,
      score: c.score,
      payoffScore: c.authority ?? 0,
      feederScore: c.feederLift ?? 0,
      isNonland: nonlandByName.get(physicalName(c.name)) ?? true,
      axisWeight: bestAxisWeight.get(c.name) ?? 0,
    })),
  );

  // Deck-level Anchoring facet (how strongly the deck's best-fed anchor is supported) and a
  // composite SYNERGY blending Breadth (positiveCoherence) with Anchoring.
  // tunable: absolute authority at which Anchoring saturates to 5. Calibrated on 11 real decks —
  // top-anchor authority ran ~6 (combo/tribal) to ~11 (heavily-fed engines), so 10 spreads them
  // ~3-5 instead of saturating everything. Basis is the single best anchor (max authority); if that
  // proves noisy on other decks, a mean-of-top-K basis is the upgrade.
  const ANCHOR_TARGET = 10;
  const SYNERGY_BREADTH_WEIGHT = 1; // tunable blend weights
  const SYNERGY_ANCHOR_WEIGHT = 1;
  const round1 = (x: number): number => Math.round(x * 10) / 10;
  const topAuthority = Math.max(0, ...authorityByName.values());
  const anchoring = round1(5 * Math.min(topAuthority / ANCHOR_TARGET, 1));
  const breadth = positiveCoherence ?? 0;
  const synergyOverall = round1(
    (SYNERGY_BREADTH_WEIGHT * breadth + SYNERGY_ANCHOR_WEIGHT * anchoring) / (SYNERGY_BREADTH_WEIGHT + SYNERGY_ANCHOR_WEIGHT),
  );
  // Double-duty: a card that fills a functional BUILD role AND sits on the deck's synergy axis is
  // efficient — one card, two jobs — so it gets a small capped rating premium and a marker.
  // CEILING: detectBuildCategories also runs inside computeBuild below; the second linear scan is
  // negligible and keeps computeBuild's signature untouched.
  const buildRoles = rolesByCard(detectBuildCategories(resolved));
  // What each card costs and when you can cast it, carried onto the card row so the reader can
  // weigh effect against cost without the engine multiplying the two. `deckCastability` skips lands
  // and drops the rows it REFUSES to price, so a missing entry is a refusal or a land and reads as
  // a blank rather than a zero.
  // BOTH POLICY ARMS, RUN ONCE, and shared with `computeDeckMath` and `report.manaAvailability`.
  // A COMMANDER IS NOT IN THE LIBRARY (CR 903.6) and this model draws from one, so it is excluded
  // from the shuffle and PRICED anyway through `alsoPrice` — "can I cast my commander on turn six"
  // is the one card a reader looks for by name.
  const simLibrary = resolved.filter((dc) => !commanderSet.has(dc.card.name));
  // A GATED EFFECT COUNTS AT THE CHANCE ITS CONDITION HOLDS IN THIS DECK (#1357 task 2): one weigher, read by the goldfish's draw, the role counts and the land recommendation alike.
  const gates = makeGateWeigher(resolved, hierarchy);
  const manaSim = opts.skipSimulation ? undefined : manaModel(simLibrary, { alsoPrice: resolved.filter((dc) => commanderSet.has(dc.card.name)), gates });
  const castByName = new Map(
    (manaSim ? deckCastability(resolved, manaSim.curves).cards : [])
      .map((r: CardCastability) => [r.name, { turn: r.turn, castable: r.castable!, mana: r.mana! }] as const),
  );
  const printedCost = new Map(lookupPool.map((dc) => [dc.card.name, dc.card] as const));
  // WHICH CARDS THE ENGINE ACTUALLY READ, read from the same fact `deckCoverage` reports as a
  // headline: a resolved card carrying no derived tags. It rides on every rated row and on the cut
  // list, so a surface can tell "reads zero" apart from "was never opened".
  const derivedByName = new Map(lookupPool.map((dc) => [dc.card.name, dc.tags !== null && dc.tags !== undefined]));
  const provisionalSet = provisionalRatings(edges);
  const provisional = (name: string): boolean => provisionalSet.has(name);
  const ratedCards: CardSynergy[] = cards.map((c) => {
    // `c.name` is a FACE name (from `cards`, built off `dir`); `buildRoles`/`printedCost`/
    // `castByName`/`derivedByName` are all keyed by the PHYSICAL card (built from `resolved`).
    // ONE translation, reused below -- review fix, 2026-08-27: pre-fix a two-faced card's row
    // silently lost its roles, cost, castability AND its derived flag defaulted to `true` on the
    // miss, which is the exact "a silent wrong answer is worse than a missing one" failure for an
    // UNDERIVED two-faced card (it would report as read when it was not).
    const physical = physicalName(c.name);
    const roles = buildRoles.get(physical);
    const base = ratingByName.get(c.name) ?? 0;
    const doubleDuty = !!roles && roles.length > 0 && onAxisCards.has(c.name);
    const axisWeight = bestAxisWeight.get(c.name) ?? 0;
    // The role ratings are NOT given the doubleDuty premium: that premium is a statement about the
    // card filling two BUILD jobs, not about either synergy role, so it stays on the headline and
    // the additive identity breaks for those cards by design.
    const payoffRating = payoffRatingByName.get(c.name) ?? 0;
    const feederRating = feederRatingByName.get(c.name) ?? 0;
    const card = printedCost.get(physical);
    // `cardName`/`face` -- the same fields `cutInputs` already computes below and `WireGraphNode`
    // already carries -- so a reader can join THIS row back to the physical card and to its other
    // face. Face index 0 (the front) is left unmarked, matching `graph-projection.ts`'s
    // `...(d.face ? ...)` and `DeckCard.face`'s own convention. Review fix, 2026-08-27: without
    // this, a consumer joining `report.cards` by `name` against physical-keyed data (a commander
    // set, `quantities`, `unmeasurablePayoffs`) silently missed every back face.
    const faceIdx = uniqueByName.get(c.name)?.face;
    // THE COST IS THE FACE'S OWN; THE MANA VALUE IS THE CARD'S. `docToCard` fills a card-level
    // `manaCost` from `faces[0]` when the document has none (every modal DFC), so the physical
    // card's cost IS the front face's -- and printing it on the back row told a reader that Fell
    // Mire, a Land, costs {1}{B}. Review fix, 2026-08-28. `manaValue` deliberately stays the card's:
    // faces do not split cmc, and E4 prices a land-back MDFC as a fraction of a land rather than as
    // two objects. A face with no printed cost renders the em dash a land already renders, which is
    // the N6 rule (a refusal is a dash, never a zero).
    //
    // Only when the faces are AUTHORED (`Card.faces`, from the document). `printedFaces` also
    // synthesizes faces by splitting a combined type line, and those carry no cost -- a split card's
    // combined cost lives at the card level and still wins there, the ruling `split-cost.ts` keeps.
    const isFaceRow = faceIdx !== undefined || physical !== c.name;
    const faceCost = isFaceRow && card?.faces?.length
      ? card.faces[faceIdx ?? 0]?.manaCost
      : card?.manaCost;
    const cost = {
      ...(faceCost !== undefined ? { manaCost: faceCost } : {}),
      ...(card !== undefined ? { manaValue: card.manaValue } : {}),
      ...(castByName.has(physical) ? { castability: castByName.get(physical)! } : {}),
      derived: derivedByName.get(physical) ?? true,
      ...(physical !== c.name ? { cardName: physical } : {}),
      ...(faceIdx ? { face: faceIdx } : {}),
      ...(provisional(c.name) ? { ratingProvisional: true as const } : {}),
    };
    return doubleDuty
      ? { ...c, ...cost, synergyRating: doubleDutyRating(base), payoffRating, feederRating, axisWeight, doubleDuty: true, doubleDutyRoles: roles, roles }
      : { ...c, ...cost, synergyRating: base, payoffRating, feederRating, axisWeight, roles };
  });

  // themes and cohesion must agree on which tag leads, so both come from this one
  // rankThemes(deckFreq, ...) call instead of themes using its own raw-count sort.
  // The SAME stats the axis is built from (line 113). This passed `UNIFORM_STATS` -- the empty-corpus
  // fallback, where `globalIDF` is `log 2` for every tag -- so theme ranking collapsed to raw deck
  // frequency and the commonest mechanism won in every deck. Measured on the 71 calibration decks
  // before the fix: seven of eight spellslinger/aristocrat decks themed as "draw", and
  // orzhov-spellslinger led with "lose life". A deck's theme is what is DISTINCTIVE about it, which
  // is exactly what idf measures and what a constant idf cannot say.
  // A DECK IS WHAT ITS PAYOFFS CARE ABOUT, NOT WHAT ITS CARDS HAPPEN TO DO. `deckFreq` counts
  // triggers, emits and static effects alike, so a mechanic the deck merely DOES outvoted the one it
  // is built around: the owner's Sorin list has 20 cards emitting life loss — removal spells that
  // drain incidentally — against 7 triggering on casting a noncreature spell, and themed "lose life"
  // while Charitable Levy, Sedgemoor Witch and Primal Amulet were the engine.
  //
  // A card that CARES about a tag counts full; one that only supplies it counts PRODUCER_SHARE.
  // Not consumer-ONLY, which was measured and rejected: it fixes orzhov-spellslinger but strips
  // wick-changelings of its rats and marchesa of its subjects, because a token or legends deck's
  // identity really is in what it produces.
  //
  // Ranking only. `computeCohesion` keeps the RAW deckFreq below, so the reported cohesion score
  // stays "how many cards carry this theme" rather than a weighted quantity nobody can read.
  const PRODUCER_SHARE = 0.35; // tunable; calibrated across the 71 decks (see the commit message).
  const caresFreq = new Map<string, number>();
  for (const dc of resolved) {
    if (!dc.tags) continue;
    for (const tag of cardCaresTags(dc.tags)) caresFreq.set(tag, (caresFreq.get(tag) ?? 0) + 1);
  }
  const rankFreq = new Map<string, number>();
  for (const [tag, n] of deckFreq) {
    const cares = caresFreq.get(tag) ?? 0;
    rankFreq.set(tag, cares + PRODUCER_SHARE * (n - cares));
  }
  // Family-grouped ranking, gated on `themeRank` in impact-weights.json. `alpha: 0` (the shipped
  // default) is the per-tag ranking exactly. See specs/2026-08-19-theme-family-ranking-design.md.
  // Hoisted above the theme ranking: loop ranking reads the reasons to split surplus from payoffs.
  // THE CENSUS DESCRIBES THE HUNDRED (review, 2026-09-22). The companion's relations are real and
  // feed its row and the synergy score, but a theme's members and an archetype's cards are counted
  // against `resolved` -- a companion member over a denominator of 100 was the two disagreeing.
  const inHundred = (r: Reason): boolean =>
    !companionSet.has(physicalName(r.producer ?? "")) && !companionSet.has(physicalName(r.consumer ?? ""));
  const allReasons = [...cardEdges.flatMap((e) => e.reasons), ...twoHopCensusReasons].filter(inHundred);
  const themeRank = impactWeights.themeRank;
  const tfidfRanked = rankThemes(rankFreq, themeStats, themeRank && themeRank.alpha > 0
    ? { fold: makeFold(hierarchy), alpha: themeRank.alpha, massShare: themeRank.massShare }
    : undefined);
  // LOOP RANKING reads the membership split (surplus / baseline / payoffs) that `themeMembership`
  // has always computed and nothing ranked by. Built here rather than at the report assembly below
  // because the ranking now depends on it. See theme-loop.ts.
  const loopMembership = themeRank?.mode === "loop"
    ? themeMembership(resolved, allReasons, themeCandidates([...deckFreq.keys()]))
    : undefined;
  const rankedThemes = loopMembership
    ? (() => {
        const tfidf = new Map(tfidfRanked.map((t, i) => [t, tfidfRanked.length - i]));
        const byLoop = rankThemesByLoop(loopMembership, tfidf);
        // A deck where no tag closes a loop keeps the old ranking rather than reporting nothing.
        return byLoop.length > 0 ? byLoop : tfidfRanked;
      })()
    : tfidfRanked;
  // THE PROMOTION RULE (spec §10). A post-rank guard only the HEAD can move through: a headline must
  // not be a strict generalization of a sibling the deck plainly cares about. Needs the census, so
  // it is computed here whether or not loop mode asked for one. See theme-promote.ts.
  const promoteMembership = loopMembership
    ?? themeMembership(resolved, allReasons, themeCandidates([...deckFreq.keys()]));
  // A TIMING KEY OR AN UNRESOLVED PLACEHOLDER CANNOT NAME A DECK, and it is demoted before the
  // promotion rule runs so that rule has a real headline to work from.
  const suppliedPhases = new Set<string>();
  for (const dc of resolved) {
    for (const a of dc.tags?.abilities ?? []) {
      if (a.effect?.kind === "extra-phase" && a.effect.subject?.phase) suppliedPhases.add(a.effect.subject.phase);
    }
  }
  // AND A TAG ONE OR TWO CARDS CARRY CANNOT EITHER (#748), however rare it is.
  const rankableThemes = demoteThinHeadline(
    demoteUnrankableHeadline(rankedThemes, suppliedPhases, new Set(caresFreq.keys())),
    deckFreq, resolved.length, suppliedPhases, new Set(caresFreq.keys()));
  const promotedThemes = orderHeadline(rankableThemes, deckFreq, promoteMembership, headlineFloor(resolved.length), new Set(caresFreq.keys()), suppliedPhases);
  const themes = promotedThemes.map((tag) => ({ tag, count: deckFreq.get(tag) ?? 0 }));

  const nonlands = resolved.filter((dc) => !isLand(dc));
  const nonlandCount = nonlands.length;
  // COHESION IS A SHARE OF CARDS, so it is given the per-card tag sets rather than left to sum
  // `deckFreq` across the family -- which counted a card once per tag it carried there and drove
  // 5 of the 71 decks into the `Math.min(1, ...)` clamp. See computeCohesion.
  const nonlandTagSets = nonlands.map((dc) => (dc.tags ? cardThemeTags(dc.tags) : new Set<string>()));
  const cohesion = computeCohesion(promotedThemes, deckFreq, nonlandCount, makeFold(hierarchy),
    nonlandTagSets, subsumptionMap(deckFreq.keys()));

  // "N CARDS DO THIS DECK'S THING" (roadmap K2). THE SAME CARDS COHESION COUNTS, by name — the
  // numerator it already computes and never names. Recomputing the predicate here rather than
  // returning names from `computeCohesion` keeps the flat engine's signature alone; the predicate
  // is A10's `tag === primary || fold(tag) === primary`, one line.
  //
  // `count` IS NOT `cohesion.score * nonlandCount` and must not be described as if it were: the
  // commander is pulled out of the count and stated at P = 1 beside it, so the identity that holds
  // is `count + fromCommandZone.length === round(score * nonlandCount)`. `bin/thing-set-diff.ts`
  // checks that across all 71 decks, because two numbers on one screen disagreeing is the
  // MDFC-lands defect and a comment is not a check.
  const foldTag = makeFold(hierarchy);
  const onThemeCards = cohesion
    ? nonlands
      .filter((_, i) => [...nonlandTagSets[i]].some(
        (t) => t === cohesion.tag || foldTag(t) === cohesion.tag))
      .map((dc) => dc.card.name)
    : [];
  const thing = deckThing(cohesion, onThemeCards, commanderSet, resolved.length - commanderSet.size);

  const deckStats = computeDeckStats(resolved.map((dc) => dc.card));

  // CEILING: `cardEdges` carries FACE names (it is built from `pairPool`, which is face-split), so
  // `report.archetypes[].cards` can list a face name that is not, itself, a line on the decklist --
  // e.g. "Fell Mire" rather than "Fell the Profane // Fell Mire". Comment only, not a guard: the
  // physical-name translation this file already carries (`physicalName`) is for JOINS back onto
  // `resolved`-keyed maps, and rewriting a RENDERED list is a presentation concern, not this one.
  const archetypes = groupEdgesByArchetype(cardEdges.filter((e) =>
    !companionSet.has(physicalName(e.a)) && !companionSet.has(physicalName(e.b))));

  const cardSignals = resolved
    .filter((dc) => dc.tags && !isLand(dc))
    .map((dc) => cardSignalOf(dc.card, dc.tags!));
  const comboCards = [...new Set(foundCombos.flatMap((c) => c.cards))];
  const strategies = detectArchetypes(cardSignals, comboCards, nonlandCount);
  // WHAT THE DETECTED PLAN CANNOT LOSE (#965): a polymorph deck's engines and the creatures they hit.
  // Its fodder too: a creature-token maker is what the engines eat (owner ruling 1, 2026-10-02).
  const planPieces = new Set(strategies.some((s) => s.name === "polymorph")
    ? cardSignals.filter((s) => s.polymorph === true || s.polymorphHit === true || s.makesCreatureTokens === true).map((s) => s.name) : []);
  // TASK 9: `recommendedLands` (`mana-base.ts`'s `landTarget`) is called ONCE here and threaded to
  // both `computeBuild` (the score) and `computeDeckMath` below (the panel row) -- before this,
  // `computeBuild` never saw this number at all and scored a flat 36 while the panel showed the
  // formula's own answer, so the two disagreed about the same deck.
  // RAMP AND DRAW COUNT ONLY UP TO THEIR ROLE TARGETS (owner, 2026-09-29): the same template the
  // build scores against, read here first so the land target and the Ramp row agree on "enough".
  const roleTargetsOf = adjustedParentTargets(templateBlend(strategies));
  const landRec = recommendedLands(resolved, {
    gates,
    commanderNames: [...commanderSet],
    roleTargets: {
      ramp: roleTargetsOf.find((p) => p.key === "ramp")?.target,
      consistency: roleTargetsOf.find((p) => p.key === "consistency")?.target,
    },
  });
  // A DECK'S COLOUR IDENTITY IS ITS COMMANDERS' (CR 903.4), never the union of the 99 -- an
  // off-identity card in a pasted list is an illegal card, not a sixth colour, and reading it as
  // one would tell a mono-black deck it has white's enchantment removal available.
  const identity = commanderIdentity(resolved, commanderSet);
  // The graveyard axis is the one vulnerability with a corpus rule able to count its hate pieces
  // (`answers.graveyard.recurring`); see the design's §4 for why the other axes stay unbuilt.
  const graveyardVulnerability = Math.max(
    0,
    ...strategies.filter((s) => s.name === "reanimator" || s.name === "aristocrats").map((s) => s.confidence),
  );
  const {
    buildScore, buildCategories, buildParents, template, suggestions, suggestionByKey, answerCoverage: coverage, rampResilience,
    landsImpact, answersImpact, conditionalRoles, weakRoles,
  } =
    computeBuild(resolved, strategies[0]?.name, landRec.target, identity, graveyardVulnerability, strategies, gates, commanderSet);

  // THE CUT LIST -- a join over what is already computed, never new analysis. It reads the rated
  // cards, the axis weights, the BUILD roles and the per-category surplus, and names CANDIDATES
  // with their reasons; see `cut-list.ts` for the three failure directions that make "candidates,
  // with the argument attached" the only honest shape for it.
  const deckRoleCards = new Set(
    resolved
      .filter((dc) => dc.tags?.abilities?.some((a) => ROLE_NOT_SYNERGY.has(a.effect.kind)))
      .map((dc) => dc.card.name),
  );
  const manaValueByName = new Map(lookupPool.map((dc) => [dc.card.name, dc.card.manaValue]));
  // THE COMPANION IS NEVER A CUT: it is not one of the 99, so there is no slot to free.
  const cutInputs = ratedCards.filter((c) => !c.isCompanion).map((c) => {
    // Same PHYSICAL-name translation as the `ratedCards` map above: `c.name` is a FACE name,
    // `manaValueByName`/`nonlandByName`/`comboCardNames`/`deckRoleCards`/`derivedByName`/
    // `unmetByCard` are all keyed on `resolved`'s physical cards.
    const physical = physicalName(c.name);
    return {
      name: c.name,
      // Present only when `c.name` is one face of a multi-face card, so `mergeFaces` (cut-list.ts)
      // can collapse the deck's two rated faces back into the one card a reader would cut.
      ...(physical !== c.name ? { cardName: physical } : {}),
      rating: c.synergyRating ?? 0,
      axisWeight: c.axisWeight ?? 0,
      partnerCount: c.partnerCount,
      manaValue: manaValueByName.get(physical) ?? 0,
      roles: c.roles ?? [],
      isLand: !(nonlandByName.get(physical) ?? true),
      isCommander: c.isCommander,
      isComboPiece: comboCardNames.has(physical),
      isPlanPiece: planPieces.has(physical),
      isComboPayoff: comboPayoffNames.has(physical) && !comboCardNames.has(physical),
      fillsDeckRole: deckRoleCards.has(physical),
      // Absent from the map means the PHYSICAL card is not in `resolved` at all, which cannot
      // happen for a rated card (review fix, 2026-08-27: this comment previously said the opposite
      // -- a FACE name would always miss a map keyed by physical name, and the `?? true` default
      // silently reported an underived card as read).
      derived: derivedByName.get(physical) ?? true,
      unmetConditions: (unmetByCard.get(physical) ?? []).map((t) => describeTag(t as never)),
    };
  });
  const cutList = cutCandidates(cutInputs);
  // The rows the cut list REFUSED because it could not read the card. Reported so the refusal is
  // visible: a list that silently shrinks to nothing tells the reader less than one that names the
  // cards and the reason.
  const unjudged = unjudgedCandidates(cutInputs);
  const slack = deckSlack(buildParents);
  // HOISTED OUT OF THE RETURN OBJECT so the identity sentence below can read its wincons. The
  // guard is unchanged and its reasoning still applies: a deck of only commanders makes
  // `library === 0` and `minCopies` throws there on purpose, so the block is omitted rather than
  // faked.
  const deckMath = resolved.length > commanderSet.size
    ? computeDeckMath(resolved, hierarchy, [...commanderSet], undefined, {
        comboCards, comboPayoffs: [...comboPayoffNames].sort(), landRecommendation: landRec, primary: strategies[0]?.name,
        castCurves: manaSim?.curves,
        // The clock's mana budget, off the same two arms — see `pressure.ts`.
        manaBudget: manaSim?.manaMedian,
        // What a KEPT hand has seen, by kind (#1 after the mulligan, owner 2026-10-06).
        ...(manaSim?.seenShare ? { seen: manaSim.seenShare } : {}),
        ...(manaSim?.combat ? { combatSpread: manaSim.combat.table } : {}),
        reasons: allReasons,
        // The two themes the report names, as `mainTheme` reads them (none when no theme dominates).
        themeTags: cohesion && cohesion.dominant !== false ? [cohesion.tag, ...(cohesion.secondaryTag ? [cohesion.secondaryTag] : [])] : [],
      })
    : undefined;

  // TRIM MODE: the same inputs asked a different question — "I must cut five" rather than "is
  // anything here doing nothing". The whole ranked order ships, not a slice, so a caller picks its
  // own N without a round trip; see `trimOrder` for why a category surplus counts here and does not
  // in `cutCandidates`.
  const trim = trimOrder(cutInputs, buildParents);

  // Theme membership: same axis ordering the zones will read, with statics dropped (an anthem is a
  // payoff of the theme supplying its subject, never a theme itself).
  const candidateTags = themeCandidates([...axis.keys()]);
  const membership = themeMembership(resolved, allReasons, candidateTags).map((t) => ({
    tag: t.tag,
    surplus: t.surplus.length,
    payoffs: t.payoffs.length,
    baseline: t.baseline.length,
    selective: t.selective,
  }));

  // THE EDGES THE STATE ALONE CREATED, told by the one honest method: the same analysis without the
  // state, and set difference on the pair. Two runs is the price of "this edge exists because you
  // set speed to 4", and it is paid only when a state is set.
  if (state !== undefined) {
    const base = analyzeDeckStructured(rawInputs, commanderNames, hierarchy, impactWeights, combos, themeStats, tokenTags);
    const pairKey = (a: string, b: string) => (a < b ? `${a}\u0000${b}` : `${b}\u0000${a}`);
    const had = new Set(base.edges.map((e) => pairKey(e.a, e.b)));
    const markers = (Object.keys(state) as Marker[]).filter((k) => state[k] !== undefined);
    for (const e of edges) {
      if (had.has(pairKey(e.a, e.b))) continue;
      e.enabledBy = markers;
      e.reasons = e.reasons.map((r) => ({ ...r, enabledBy: markers }));
    }
  }

  return {
    commanders: presentCommanders,
    cards: ratedCards,
    edges,
    ...(state !== undefined ? { state } : {}),
    ...(() => { const markers = reachableMarkers(rawInputs); return markers.length > 0 ? { markers } : {}; })(),
    /** How many copies each repeated card contributes, so one node can say "x6". Absent for
     *  singletons, which is every card in a legal EDH deck except basics and the any-number family
     *  (Dragon's Approach, Rat Colony, Shadowborn Apostle). */
    quantities,
    /** Every token node the deck built (Task 6), each flagged with whether an edge beyond its own
     *  maker touches it. Empty when `tokenTags` was never supplied -- most of the ~15 existing
     *  callers, none of which need the graph view. */
    tokenNodes: tokenNodesReport,
    combos: combosWithPayoffs,
    themes,
    manaCurve: deckStats.manaCurve,
    landCount: deckStats.landCount,
    avgManaValue: deckStats.avgManaValue,
    medianManaValue: deckStats.medianManaValue,
    positiveCoherence,
    anchoring,
    synergyOverall,
    axis: [...axis].map(([tag, weight]) => ({ tag, weight })).sort((x, y) => y.weight - x.weight || x.tag.localeCompare(y.tag)),
    roles: computeRoles(resolved),
    cohesion,
    thing,
    // HOW MUCH OF THE DECK THE SYNERGY ENGINE COULD READ. Omitted when it read all of it: a report
    // with nothing to admit says nothing.
    ...(deckCoverage(resolved) ?? {}),
    // WotC's bracket rule over facts the engine already had: `gameChanger` on every corpus card
    // and the combos `foundCombos` resolved above. A join, so it forms no edge and reads no rating.
    bracket: deckBracket([...resolved, ...companionResolved].map((dc) => dc.card), foundCombos),
    // The deck-level half of I9: the pairwise pass states the POSITIVE and can say nothing when the
    // answer is zero, and that silence reads exactly like a card with no condition at all.
    landConditions: unmetLandConditions(resolved),
    // TWENTY-ONE, FROM ONE CREATURE (CR 903.10a) — and deliberately NOT a threshold swap in
    // `pressure.ts`, whose curve is total board power. Gated on the deck's OWN detected archetype so
    // this module cannot disagree with `detectArchetypes` about what the deck is.
    commanderDamage: commanderDamage(resolved, [...commanderSet], strategies[0]?.name),
    // THE GOLDFISH MODEL REACHES A READER (I11's report wiring). A COMMANDER IS NOT IN THE LIBRARY
    // (CR 903.6) and this model draws from one, so it is excluded exactly as `deck-math.ts` excludes
    // it — including one in the shuffle would both dilute the draw and pretend it can be drawn.
    // FEEDS NO SCORE, which is the condition the K7/J7 reconciliation holds under.
    ...(manaSim ? { manaAvailability: manaSim.availability } : {}),
    // CR 903.3 and 903.5a-d, as a REPORT (roadmap J4). `resolved` is one entry per COPY, which is
    // what the size and duplicate rules count. Feeds no score and refuses nothing.
    legality: deckLegality({
      cards: resolved.map((dc) => dc.card),
      commanders: resolved.filter((dc) => commanderSet.has(dc.card.name)).map((dc) => dc.card),
      companions: companions.map((dc) => dc.card),
      unresolvedCompanions,
    }),
    ...(upcomingCards(resolved.map((dc) => dc.card)).length > 0 ? { upcoming: upcomingCards(resolved.map((dc) => dc.card)) } : {}),
    ...(companions.length > 0 ? { companions: companions.map((dc) => dc.card.name) } : {}),
    // CR 903.8 (roadmap J5), a CAVEAT and never a number: the tax is a function of how many times
    // the commander has DIED and nothing here simulates a game. Shipped as data because no subpath
    // of `@edh-seer/matcher` is safe to value-import from client code, so this is the only way the CLI
    // and the panel can say the same thing without one of them drifting.
    ...(commanderSet.size > 0
      ? { commanderTax: { perCast: COMMANDER_TAX_PER_CAST, caveat: COMMANDER_TAX_CAVEAT } }
      : {}),
    archetypes,
    strategies,
    buildScore,
    buildCategories,
    buildParents,
    template,
    landsImpact,
    answersImpact,
    suggestions,
    suggestionByKey,
    answerCoverage: coverage,
    rampResilience,
    ...(conditionalRoles ? { conditionalRoles } : {}),
    ...(weakRoles ? { weakRoles } : {}),
    cutList,
    unjudged,
    slack,
    trim,
    // No turn override: the deck's own clock sets the horizon. Passing a 5 here is what kept the
    // whole clock-pricing change from reaching the report at all -- every unit test passed because
    // they call computeDeckMath directly, and only a live deck showed `turnSource: "override"`.
    // `primary: strategies[0]?.name` -- the SAME archetype `computeBuild` above scored the land
    // target's delta against (task 9 fix F1), so this panel row and that score can never disagree.
    //
    // SKIPPED ON A ZERO-CARD LIBRARY (whole-branch review IMPORTANT 5). A decklist that resolves to
    // only its commander(s) -- or every other name failing to resolve -- makes `library === 0`, and
    // `minCopies` (`hypergeometric.ts`) THROWS there on purpose ("a silent wrong answer is worse
    // than a missing one"); nothing upstream of this call guarded it, so the whole analysis 500'd.
    // The throw itself must stay: the caller is where the guard belongs. `DeckReport.deckMath` is
    // already optional and the panel already renders nothing when it is absent, so an empty library
    // reports every OTHER section and simply omits the one block that has nothing to divide by.
    deckMath,
    // THE THREE-SLOT SENTENCE (roadmap A16): win route · engine · means, each read off the
    // instrument that already answers it. A join, not new analysis -- and the engine slot is null
    // exactly when the theme layer declined to name the deck (A15), which is that abstention
    // reaching the one place a reader looks.
    identity: deckSentence(
      cohesion,
      deckMath?.wincons,
      buildParents.find((p) => p.key === "interaction"),
      // The SAME archetype the build score and the land target already read (`strategies[0]`), so
      // the win slot's combo gate cannot disagree with the rest of the report about what the deck is.
      strategies[0]?.name,
    ),
    themeMembership: membership,
  };
}

/** A RATING BUILT ON UNREAD EFFECTS IS PROVISIONAL (issue #532): the cards where more than half the
 *  reasons touching them are ones where they are the payoff and their effect is unread. Rikku's
 *  "can't be blocked" has no effect kind by design (effect-kind.ts: evasion), yet those links rated
 *  it 4.9 and made it a key card. */
export function provisionalRatings(edges: readonly { reasons: readonly Reason[] }[]): Set<string> {
  const touching = new Map<string, number>();
  const unreadPayoff = new Map<string, number>();
  for (const e of edges) for (const r of e.reasons) {
    for (const n of new Set([r.producer, r.consumer])) if (n) touching.set(n, (touching.get(n) ?? 0) + 1);
    if (r.consumer && !r.effectKind) unreadPayoff.set(r.consumer, (unreadPayoff.get(r.consumer) ?? 0) + 1);
  }
  return new Set([...unreadPayoff].filter(([n, k]) => 2 * k > (touching.get(n) ?? 0)).map(([n]) => n));
}

/** NO TWO OBJECTS SHARE A KEY (#1176). Everything in `analyzeDeckStructured` after the face split is
 *  keyed on `card.name`: `dir`, the rated rows, the edge endpoints. A standalone card and another
 *  card's FACE with the same name (Rampant Growth beside "Studious First-Year // Rampant Growth")
 *  collapsed to one entry, and the real card then read its roles, cost and flags under the other
 *  card's physical name. Measured over static-out (v-c51bc17e6a5c): mostly back faces of
 *  adventure/prepare cards (Rampant Growth, Brainstorm, Reanimate …) and one FRONT face, Bind of
 *  Bind // Liberate beside a standalone Bind. A colliding face is therefore renamed to
 *  `faceKey(face, card)` ("<face> (<card>)"), which collides with nothing; the graph keys a face by
 *  `cardName` + `face`, not by this string, and the web shows the printed face name (label-index,
 *  CardName) and keeps the full key only inside reason sentences, where it says which card is
 *  meant. A name no other object shares is untouched, so a deck with no collision is byte-identical. */
export function disambiguateFaceNames(cards: DeckCard[]): DeckCard[] {
  const physicalOwners = new Map<string, Set<string>>();
  for (const dc of cards) {
    const owners = physicalOwners.get(dc.card.name) ?? new Set<string>();
    owners.add(dc.parentName ?? dc.card.name);
    physicalOwners.set(dc.card.name, owners);
  }
  return cards.map((dc) =>
    dc.parentName !== undefined && (physicalOwners.get(dc.card.name)?.size ?? 0) > 1
      ? { ...dc, card: { ...dc.card, name: faceKey(dc.card.name, dc.parentName) } }
      : dc);
}
