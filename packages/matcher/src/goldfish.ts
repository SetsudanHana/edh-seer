import { POLICY_COLLAPSE } from "@edh-seer/engine/percent";
import type { ManaGate, ManaLine, SubjectFilter } from "@edh-seer/tagger";
import { frontFaceOnly } from "@edh-seer/tagger/characteristics";
import type { DeckCard } from "./types.js";
import { castableManaCost } from "./split-cost.js";
import { COLORS, isManaSource, type Color } from "./mana-audit.js";
import { cardLines, colourSourceColours, isFetchSource, isLandfall, isLoyaltyAbility, isPhaseTrigger, loyaltyActivations, lineColours, minManaValue, paidWithResource, paysItsWay, usableLoyalty } from "./mana-lines.js";
import { boardCount, boardGateOf, boardGateReachable, estimatedGateByTurn, gateMet, isEstimatedGate, isSpeedGate, MAX_SPEED_TURN, permCounts, permOf, type BoardGate, type Perm } from "./gate.js";
import { staticFixer } from "./static-fixers.js";
import { classifyLand, entersTapped, type LandCondition } from "./land-conditions.js";
import { FETCH_UNTAPS, FETCH_UNTAP_LANDS, fetchableLands } from "./fetch-land.js";
import { DEFAULT_POD_SIZE, opponents } from "./format.js";
import { hasConditionBesidesIf, ratesOf } from "./rate.js";
import type { GateWeigher } from "./effect-gate-weight.js";
import { TABLE_LIFE } from "./pressure.js";
import { characteristicsSubject } from "./edges.js";
import { subjectMatches } from "./subject.js";
import { buildHierarchy } from "./hierarchy.js";
import { countsAsLand } from "./typeline.js";
import { payPips, turnPayable, type PaySource, type PayStep } from "./sim/pay-ledger.js";
import { choosePlain, orderedPayable } from "./sim/plain-choice.js";

/** THE MANA AVAILABILITY MODEL — a seeded goldfish simulation with a WRITTEN PLAY POLICY, because
 *  the policy IS the model (roadmap I11, `specs/2026-08-22-mana-availability-model-design.md`).
 *
 *  WHY A SIMULATOR AND NOT A COEFFICIENT. A fitted coefficient against these 71 decks is the thing
 *  that died three times in this repo (the supply:demand discount, twice more under re-registration);
 *  a stated policy is auditable, and every number below can be argued with by reading rule 1-5.
 *
 *  WHAT IT REPLACES, since L4a (2026-08-25): `castability.ts`'s two hypergeometric axes. That module
 *  reported a mana axis and a colour axis and refused to multiply them — correctly, since both are
 *  driven by the same lands — and the cost of the refusal was that NO figure in the report meant
 *  "you can cast this card". This model asks the board both questions in the same trial.
 *
 *  **IT STILL FEEDS NO SCORE**, which is the condition the K7/J7 reconciliation holds under:
 *  `deck-math.ts` reads it for the castability PANEL and `pressure.ts` does not read it at all, so
 *  no rating, `buildScore` or archetype moves when a number here does.
 *
 *  THE DEFECT IT EXISTS FOR, measured on the owner's own deck: `castability.ts` ships an INTERVAL
 *  whose contract is "the truth is between them", and on `samut.txt` at turn 6 that pair reads
 *  [34.1%, 43.5%] against a simulated 55.8% — because `manaWithRocks` counts three sources for a
 *  green land-ramp deck. Farseek, Nature's Lore, Three Visits, Cultivate, Kodama's Reach and Shared
 *  Roots are all invisible to it: a land-fetch spell produces no mana of its own and `isManaSource`
 *  correctly refuses an instant or sorcery.
 *
 *  AND A SECOND DEFECT THE CLOSED FORM CANNOT FIX: `pAtLeast` NEVER CAPS LAND DROPS.
 *  `pAtLeast(4, 37, seen(3), 99)` answers 55.5% — four mana on turn three, off three land drops.
 *  Sound only where `turn === manaValue`, which is the only place it is called today, and unusable
 *  for the off-diagonal curve this module produces.
 *
 *  CEILINGS, and the first one governs every other number here:
 *  - **NO EXTERNAL GROUND TRUTH EXISTS.** Nothing in this repo can tell a simulated 55.8% from a
 *    true 58%. The closed-form anchors bound the MECHANICAL error; the POLICY error is bounded only
 *    by the sensitivity arm.
 *  - **THE DRAW BIAS IS HALF CLOSED (2026-10-07)**: rule 3b casts draw spells, enters-draws, upkeep
 *    engines, mana-only draw activations and tutors after the accelerants, so a draw-heavy deck sees
 *    more than `7 + T`. A draw on any other event (Rhystic Study, "whenever a creature enters") still
 *    never fires: there is no opponent and no event board (`drawOf`).
 *  - **COLOURS ARE MODELLED SINCE L4a**, which is why `byCardCastable` may carry that word and the
 *    mana rows may not: `manaAt` and `payableShareAt` are still P(six mana) and say nothing about
 *    whether three of those six can be the right colours.
 *  - **ONE-SHOT MANA IS DROPPED, AND NOT OBVIOUSLY CONSERVATIVELY**: Big Score's Treasures PERSIST,
 *    and rituals really do enable a turn.
 *  - **A SOURCE IS WORTH WHAT IT TAPS FOR, since `manaOutput` (2026-08-25) — Sol Ring two, Thran
 *    Dynamo three, assembled tron seven. What is STILL flat: a source whose output depends on a
 *    board this model does not track. Enduring Vitality scales with creatures, Cabal Coffers with
 *    Swamps, and a filter or karoo land is priced at its NET one on purpose.
 *  - **NO OPPONENT.** Nothing is Stax'd, countered or killed.
 *
 *  **THE WHOLE-ITEM FALSIFIER FIRED, AND THIS IS THE RECORDED OUTCOME (2026-08-25).** The design
 *  registered it before any number existed: *"if the anchors pass but C8 shows policy noise on the
 *  order of the ramp signal, the verdict is that mana availability is a POLICY property at this
 *  deck's scale, the point readout is WITHDRAWN, and what survives is the interval."*
 *
 *  **THE ANCHORS PASS AND C8 TRIGGERS. Measured over the 71 decks at 20k trials: holding up two mana
 *  before casting an accelerant moves the headline cell by up to 27.6pp, against a MEDIAN RAMP
 *  SIGNAL of 32.7pp** — 84% of the effect this module exists to measure, where the demotion rule
 *  fires at 50%. So `goldfish-report.ts` prints a PAIR of policies and never one number, and any
 *  future report wiring inherits that: **the greedy arm is a CEILING, the hold-up-2 arm is nearer how
 *  a real deck is played, and the truth is between them.** The same resolution `castability.ts`
 *  already reached, for the same reason, and it is a recordable outcome rather than a failure —
 *  which is what separates this from the clock it sits beside. */

/** Mulberry32. A named, seeded generator so every figure is reproducible — `Math.random` is banned
 *  by test, because a Monte Carlo whose output moves between runs cannot be a ratchet baseline. */
export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export type AccelerantKind =
  /** A noncreature permanent that taps for mana. NO SUMMONING SICKNESS (CR 302.6 restricts
   *  creatures), so it pays the turn it lands — delaying Sol Ring a full turn in every trial is a
   *  silent wrong answer, and the first draft of this policy did exactly that. */
  | "rock"
  /** A creature that taps for mana. Genuinely waits a turn. */
  | "dork"
  /** A spell that puts a LAND onto the battlefield. It does not consume the land drop, and the land
   *  it fetches follows its own tapped state — Nature's Lore fetches untapped, Kodama's Reach
   *  fetches tapped, and the spell's own text is what says which. */
  | "land-fetch";

export interface Accelerant {
  name: string;
  manaValue: number;
  kind: AccelerantKind;
  /** `land-fetch` only: the fetched land arrives tapped. */
  fetchTapped?: boolean;
}

/** WHICH SOURCES A PER-SOURCE TAP BONUS PAYS FOR: `colorless` (anything tapped for {C}), `creature` (a creature tapped for mana) or `land:<type>` (a land of that
 *  basic type tapped for mana: `land:forest`, Nissa, Who Shakes the World; `land:swamp`, Crypt Ghast). */
export type TapBonus = "colorless" | "creature" | `land:${string}`;

/** A TAP-REPLACEMENT: mana that arrives when some OTHER permanent is tapped (roadmap O2). Two shapes,
 *  and they are not the same size -- a land AURA is bounded at what its one enchanted land adds,
 *  while Forsaken Monument pays for EVERY permanent tapped for {C} and is worth as much as the board
 *  is wide. High Tide prints the same shape and is refused elsewhere for being an Instant. */
const TAP_REPLACEMENT = /is tapped for mana|tap an? (?:permanent|creature|land|plains|island|swamp|mountain|forest)\b[^.]*\bfor\b/i;
/** Which sources a per-source bonus reads. `colorless` is checkable only because `{C}` became a real
 *  mask bit (N11); before that a colourless source and a colourless COST were the same empty mask. */
const BONUS_COLORLESS = /tap a permanent for \{c\}|tap a land for \{c\}/i;
const BONUS_CREATURE = /tap a creature for mana/i;
/** "Whenever you tap a Forest for mana, add an additional {G}" (Nissa, Who Shakes the World), "a Swamp" (Crypt Ghast, Nirkana Revenant). The "is tapped for mana"
 *  shape (Vernal Bloom, Gauntlet of Might) is not read: it names no `you`, and it is every player's. A STANDING bonus only: the sentence opens a line and adds at once, so
 *  Rikala's "..., if there are three or more tide counters on Rikala, add an additional {U}" (an intervening if) and Pyre Rhymer // Molten Tide's "Until end of turn, whenever
 *  you tap a Mountain ..." (one turn) are refused rather than priced as always on (owner 2026-10-13 rulings name Nissa, Crypt Ghast and Nirkana Revenant). */
const BONUS_LAND_TYPE = /^whenever you tap an? (plains|island|swamp|mountain|forest) for mana, add an additional\b/im;

/** WHICH SOURCES A PER-SOURCE TAP BONUS PAYS FOR (Forsaken Monument: "tap a permanent for {C}", Leyline of Abundance: "tap a creature for mana", Nissa, Who Shakes the World: "tap a Forest for mana"),
 *  or undefined. Read from the PRINTED text. CEILING: derive carries the bonus as a `trigger` line (event `tapped-for-mana`), but the subject it names is not one reading:
 *  the grammar path says "a permanent for {C}" (Forsaken Monument) where the model path says "a creature" (Leyline of Abundance) or "a land"
 *  (Ultima), so WHICH taps count is not derived yet; this stays the one printed check in the module. It is no mana detector: whether the card makes mana at all is its derived lines' answer (`classifyAccelerant`). */
export function tapBonusOf(dc: DeckCard): TapBonus | undefined {
  const text = dc.card.oracleText ?? "";
  if (!TAP_REPLACEMENT.test(text)) return undefined;
  if (BONUS_CREATURE.test(text)) return "creature";
  if (BONUS_COLORLESS.test(text)) return "colorless";
  const land = BONUS_LAND_TYPE.exec(text);
  return land ? `land:${land[1]!.toLowerCase()}` : undefined;
}

/** THE DERIVED LINES THE GOLDFISH CAN PLAY (#1169 task 2b-1): one derive reading of a card's mana (`CardTags.manaLines`), filtered by this model's
 *  own policy. A line the goldfish can use is repeatable and costs nothing it cannot pay, and it is mana for the deck's spells:
 *  - not a SELF-SACRIFICE (Lotus Petal, a Treasure: a one-shot, `isOneShot`), not PAID WITH A RESOURCE the model has no board to pay from (another
 *    permanent sacrificed or tapped, Phyrexian Altar, Springleaf Drum; a counter, energy or a discard: `paidWithResource`), not UNREAD, and not RESTRICTED -- the model is colour-blind (C10), so mana
 *    it cannot check ("spend this mana only to activate abilities", Jegantha) is refused. The one restriction it CAN check is a mana-value floor
 *    (`minManaValue`), which `manaOutput` settles against the deck;
 *  - an activated ability that taps the card, or a line a static ability GRANTS (Chromatic Lantern, Enduring Vitality), or an Aura's trigger (Wild Growth),
 *    whose gate (if it has one) is a board count this model can check;
 *  - a trigger only if it is one this model can PRODUCE the event of: a land entering (`isLandfall`, rule 2) or the beginning of a phase
 *    (`isPhaseTrigger`), ungated. TRIGGER MANA FROM A SPELL CAST IS RAMP, NOT A DORK (owner, 2026-10-10: Birgi, "Whenever you cast a spell, add {R}"):
 *    rule 3 casts only accelerants, so pricing off that stream would read a fraction of a real deck's spells and feed back into the casting loop it
 *    came from. Every other trigger (the card's own enters trigger, combat, an opponent's discard) is refused for the same reason, as is a Treasure maker.
 *    The exception is the tap-replacement a card prints (`tapBonusOf`), which the simulation prices as a per-source bonus. */
export function playableLines(dc: DeckCard, deck?: readonly DeckCard[], perGame = false): ManaLine[] {
  const taps = tapBonusOf(dc) !== undefined;
  // THE LINES OF THE FACES IN PLAY FROM THE DECK: a transform card's back is not (owner 2026-10-10, #1174: things that transform are not ramp), so Arlinn, the Moon's
  // Fury's "+2: Add {R}{G}" is no accelerant of Arlinn, the Pack's Hope. Ashling's phase trigger asks for the back (`cardLines(dc, true)`) and keeps it.
  const fromDeck = new Set(cardLines(dc));
  return cardLines(dc, true).filter((l) => {
    if (l.unread || l.cost.sacrificeSelf || paidWithResource(l)) return false;
    if (l.restriction !== null && minManaValue(l) === null) return false;
    // A GATE IS A CONDITION ON THE DECK (owner 2026-10-13: a gated source is still a source, conditioned on the deck). Mox Jasper ("Activate only if you control a Dragon")
    // is mana in a game that has a Dragon out (`manaOutput`, below) and a blank in one that does not; Howlsquad Heavy's "Max speed" is met in any deck (`isSpeedGate`) and
    // priced from turn 4 (`ManaOutput.speed`). The two gates `manaOutput` prices against the board turn by turn (lands counted, the tron pair) stay.
    // A BOARD-COUNT GATE ("control" kind: a Dragon, metalcraft, four creatures, a basic land, a power-4 creature) IS NOT FILTERED BY THE DECK'S VERDICT (#1191, Fable round 2 finding 8): the
    // goldfish tracks the board, so `manaOutput` prices it per game against the permanents the game has put onto the battlefield (`gated`, `produced`) and the line plays in the games where
    // they are out. The deck-level `gateMet` (the median clock, P >= 0.5) is the AUDIT's bar (owner 2026-10-13: the audit credits a gated source at P >= 0.5, the goldfish per game); using it
    // here as well kept a Dragon-light deck's Jasper out of every game, the ones with a Dragon too. Only REACHABILITY is asked of the deck (`boardGateReachable`: it holds `need` such
    // permanents, so some game can meet the gate), which keeps a deck with no Dragon from counting a Jasper that can never make mana. With no deck a gated line is none, as before.
    // Speed and the initiative keep the deck check. THE THREE ESTIMATED KINDS (#1267: a graveyard count, counters on the card, an event this turn) are admitted when SOME turn meets the gate in this deck
    // (`estimatedGateByTurn`), and `manaOutput` then credits their mana only on the turns that do (`ManaOutput.estimated`), as the max-speed line is credited from turn 4. An unknown gate is never met.
    const board = l.gate === null ? null : boardGateOf(l.gate);
    const checkable = l.gate === null || dynamicGate(l) || (perGame && board !== null && deck !== undefined && boardGateReachable(board, deck)) || (!isEstimatedGate(l.gate) && gateMet(l, deck)) || (isEstimatedGate(l.gate) && deck !== undefined && estimatedGateByTurn(l.gate, deck).some(Boolean));
    switch (l.source) {
      // A LOYALTY ABILITY ("+1: Add {R}{R}") is a source too (owner, 2026-10-13): once per turn at sorcery timing (CR 606.3), so it pays every turn the walker
      // is out and the turn it is cast (no summoning sickness: it is no creature). A "+N" or "0" always; a "−N" (Chandra, Novice Pyromancer's −1: Add
      // {R}{R}) iff the walker's STARTING loyalty covers it, so it can be activated the turn it is cast (`usableLoyalty`, owner 2026-10-13), and then for as many
      // turns as the loyalty lasts (`ManaOutput.turns`). Only the walker's face in play from the deck.
      // CEILING: the walker never dies (the goldfish has no opponent to attack it), and a walker with two mana abilities is priced at its best one
      // (`manaOutput`), which is one activation a turn as the rules allow; when that is a minus ability the walker stops after its last, though a lesser
      // "+N" ability could carry on.
      case "activated": return (l.cost.tap || (usableLoyalty(l) && fromDeck.has(l))) && checkable;
      case "static-grant": case "aura-trigger": return checkable;
      case "trigger": return l.gate === null && (isLandfall(l) || isPhaseTrigger(l) || (l.trigger?.event === "tapped-for-mana" && taps));
      default: return false;
    }
  });
}

/** What kind of accelerant a card is, or null. Read from the DERIVED mana lines (`CardTags.manaLines`, `landFetch`, `isOneShot`, `suspendOnly`) and the
 *  type line, since #1169 task 2b-1 -- it was printed text and Scryfall's `producedMana`, which stamped Pitiless Plunderer (a Treasure maker) with
 *  five colours and priced Birgi as a dork. A card with no derived tags is none: derive covers every card in a deck, so that is an underived card and
 *  `coverage.ts` lists it. */
export function classifyAccelerant(dc: DeckCard, deck?: readonly DeckCard[], perGame = false, netBar = false): Accelerant | null {
  const line = (dc.card.typeLine ?? "").toLowerCase();
  const name = dc.card.name;
  const manaValue = dc.card.manaValue ?? 0;
  // A land is a land drop, never an accelerant cast -- and this reads the JOINED type line ON PURPOSE
  // where `simulate` reads the FRONT face (N3): a transform card's land back would otherwise price Ojer
  // Axonil as a recurring red source, which it is not until it dies and transforms.
  if (/\bland\b/.test(line)) return null;
  const tags = dc.tags;
  if (!tags) return null;
  // A SPELL OR CREATURE THAT FINDS A LAND (`landFetch`, an ungated fetch that pays its way: `isFetchSource`). Whether the land arrives tapped is the
  // fetch's own fact.
  if (isFetchSource(dc)) return { name, manaValue, kind: "land-fetch", fetchTapped: tags.landFetch!.tapped };
  // A ONE-SHOT IS NOT A SOURCE at any confidence -- `isManaSource`'s own ruling, and the measured
  // reason it exists. Dark Ritual really does enable a turn, which is a stated ceiling and not an oversight.
  // A SUSPEND-ONLY CARD IS NEVER CAST FROM HAND (CR 702.62), and rule 3 casts by mana value alone -- so Mox Tantalite, mana value 0, would be deployed
  // FREE on turn one. The real sequence is a cost plus a three-turn wait: the same shape `castability.ts` REFUSES rather than prices (roadmap N9).
  if (tags.isOneShot || tags.suspendOnly || !isManaSource(dc)) return null;
  const lines = playableLines(dc, deck, perGame);
  if (lines.length === 0) return null;
  // A LINE THAT RETURNS LESS THAN IT COSTS IS NOT ACCELERATION (#1184), IN THE SIMULATION (`netBar`): Pyramid of the Pantheon's "{2}, {T}: Add one mana of any color" nets -1, and its three-mana
  // line waits on counters on the card itself, which is admitted by the turn (`ManaOutput.estimated`). The bar is a line that nets AT LEAST ONE, as `rampGrade`'s coloured bit does (owner 2026-10-13); a net-0 filter (Prophetic
  // Prism, Mana Cylix) adds no mana. The commander-ramp core and mana-base-fit do NOT pass the bar: their weights are owner rulings, so they keep the answer they gave. The land count asks the bar only for the
  // CLASS of a net-0 filter (`isColourFilter`: its own class, weight 0, owner 2026-11-26/27, #1237); it still reads the card through the default answer.
  // CEILING: a net-0 filter's COLOUR CONVERSION is no longer modelled in the goldfish (an under-claim; it used to be priced as a free +1 rock, an over-claim).
  // A SCALING LINE'S NET IS A CEILING, NOT A MEASURE (derive nets "{G}, {T}: Add X mana" and "{2}, {T}: Add {B} for each Swamp" at 1 less the cost): Selvala and Magus of the Coffers make more than
  // they cost in the decks that scale them, so a scaling line is not judged by its net.
  if (netBar && !lines.some((l) => l.net >= 1 || l.amount.scales !== null)) return null;
  // A LAND AURA WAITS A TURN, because the land it enchants is what pays for it: you tap the Forest for {G}, cast Wild Growth on it, and the Forest is
  // tapped. That is a DORK's timing (roadmap O2). A PHASE TRIGGER PAYS FROM THE NEXT TURN, whatever the type line says: you cast it DURING your first main
  // phase, so that turn's trigger has already happened. LANDFALL MANA MISSES THE TURN IT LANDS: rule 2 plays the land BEFORE rule 3 casts anything.
  const late = lines.some((l) => l.source === "aura-trigger" || isPhaseTrigger(l) || isLandfall(l));
  return { name, manaValue, kind: late || /\bcreature\b/.test(line) ? "dork" : "rock" };
}

/** How much mana ONE activation nets, and the board condition it is gated on. Every source in this
 *  model produced exactly ONE mana until this existed — a Forest, Sol Ring and an assembled Urza's
 *  Tower alike — so the whole ramp curve was priced off the COUNT of sources rather than their
 *  output. Sol Ring alone sits in 52 of the 71 decks.
 *
 *  READ FROM THE DERIVED MANA LINES, like `classifyAccelerant` beside it (#1169 task 2b-1; it was printed text, "so the play policy never moves when
 *  derivation does" -- superseded: the policy IS a reading of the derived lines, and a derive change that moves it is a change to be measured). */
export interface ManaOutput {
  /** The unconditional amount. 1 for an ordinary source. */
  amount: number;
  /** `Temple of the False God`: "Activate only if you control five or more lands". */
  needsLands?: number;
  /** The gate `needsLands` counts is "three or more lands with the SAME NAME" (Sceptre of Eternal Glory): it holds once `needsLands` lands on the board share a name. */
  sameName?: boolean;
  /** What the card taps for BELOW its lands gate, when it has an ungated line beside the gated one (Sceptre of Eternal Glory: one mana of any color, three once the gate holds). Absent:
   *  nothing below the gate (Temple of the False God). */
  below?: number;
  /** This mana may be spent only on spells at or above this mana value (roadmap O1). It is counted
   *  ONLY when the deck makes the restriction vacuous, which `simulate` settles. */
  needsMinMV?: number;
  /** The tron shape: two named other lands on the board upgrade the amount.
   *
   *  DRAWING THE TRIO IS NOT HOW TRON ASSEMBLES, and the first cut of this branch missed it and
   *  measured zero. Three NAMED singletons among the 13 cards a turn-6 trial has seen is
   *  (13x12x11)/(99x98x97) = 0.18% — but PLANAR NEXUS is "every nonbasic land type", so one card is
   *  an Urza's Mine AND an Urza's Power-Plant at once, and it sits in 6 of the 7 tron decks.
   *  `everyLandType` is what makes the branch reachable. Prismatic Omen is deliberately NOT it:
   *  every BASIC land type does not include Urza's. */
  tron?: { subtypes: [string, string]; amount: number };
  /** A PLANESWALKER'S MINUS ABILITY RUNS OUT: it can be activated this many turns, from the turn the walker is cast (`loyaltyActivations`: loyalty / cost, rounded
   *  down, CR 606.6). Absent for a source that never does (every tap, and a "+N" or "0" loyalty ability). */
  turns?: number;
  /** A BOARD-COUNT GATE ON A BETTER AMOUNT (owner 2026-10-13: timed turn by turn): "If you control four or more creatures, add {G}{G} instead" (Leafkin Druid), "Activate only if you
   *  control a Dragon" (Mox Jasper, `amount` 0 until then). The source taps for `gated.amount` on the turns its controller has `gate.need` of the permanents the gate names on the
   *  battlefield, and for `amount` otherwise. Present even when it adds nothing to the mana (Tainted Peak's {B}/{R} line makes one, as its {C} does): the COLOURS wait on it too. */
  gated?: { gate: BoardGate; amount: number };
  /** A MAX-SPEED LINE (owner 2026-10-13; CR 702.179d, `MAX_SPEED_TURN`): Muraganda Raceway's "Max speed -- {T}: Add {C}{C}", Howlsquad Heavy, Endrider Catalyzer. The source taps for
   *  `speed.amount` from turn `speed.turn` on (4 by owner ruling 2026-10-13; the rule gives entry turn + 2 at the earliest (702.179a, 702.179d), which the model does not price: it over-claims a source cast after turn 2 and under-claims a turn-1 Raceway by one turn), and for `amount` before (0 when the speed line is the card's only mana). Present whether or not
   *  it beats `amount`. A scaling speed line (Howlsquad Heavy) is its floor when that beats 1, else the incumbent 1. CEILING: speed rises only on a turn an opponent loses life, assumed to happen every turn (gate.ts
   *  `MAX_SPEED_TURN`). A speed line's COLOURS are in `colourMaskOf` from the start, like any gated colour that is not a board count, but they ride with the source's mana, which is 0 until turn 4
   *  when the speed line is the card's only one (Endrider Catalyzer, Howlsquad Heavy) and colourless on the card that has a plain line beside it (Muraganda Raceway: the three speed-gated lines of the corpus, 2026-10-13). */
  speed?: { turn: number; amount: number };
  /** AN ESTIMATED GATE (#1267: a graveyard count, counters on the card, an event this turn): the source taps for `amount` on the turns its gate holds, the incumbent `amount` above otherwise, never before it does.
   *  Four readings, ONE field (`estimatedHolds`): `invest` -- counters the card puts on ITSELF by an activation that costs (Pyramid of the Pantheon's bricks, Incubation Druid's Adapt, Tablet of Compleation's oil;
   *  derive's `put.activation`): AN INVESTMENT THE GAME PAYS (owner 2026-10-20), like an accelerant cast. `simulate` pays one activation a turn per source the first turn its pool covers `mana` (less the hold-up),
   *  takes `refund` back, and the gate holds from the turn AFTER the last activation (`readyFrom`, the game's own, handed to `produced`); never paid, never ready. `after` -- the same counters on a row derive stored
   *  with no `activation` (stale): from `after` turns past the turn the PERMANENT WAS CAST (derive's `readyTurn` less the on-curve cast turn, max(1, mana value)); `perGame` -- "you played a land this turn": the
   *  simulated game's own land drop of the turn; otherwise `met` (`estimatedGateByTurn`, index = game turn - 1, a turn past the end reads the last), which is the audit's answer for a gate that describes the GAME (a graveyard count, an event).
   *  CEILING: one estimated line per card, the best; its COLOURS are not credited here (`gatedColourLines` refuses them), the safe direction.
   *  CEILING: a LAND with a self put never invests (`produced` is asked of a land with no `readyFrom`), so its gate never holds; no corpus land has one. A COMMANDER invests like any source in the hand.
   *  CEILING: a source with BOTH a plain tap line and a tap-cost put is credited both (the put's tap is not taken from the pool); no corpus card has that. */
  estimated?: { amount: number; met: readonly boolean[]; after?: number; perGame?: "land-played"; invest?: { mana: number; refund: number; taps: boolean; activations: number }; /** The put's printed cost in colour (`investCost`), when it reads as `invest.mana`; the payment is generic without it. */ investCost?: Cost };
}

/** THE ONE-SHOT-SPELL LINE OF A RITUAL, or null: an instant or sorcery whose derived line adds a FIXED run of mana -- Dark Ritual's "Add {B}{B}{B}."
 *  -- and nothing that counts ("for each", Jeska's Will; "then add", Rite of Flame), and that is not gated (Cabal Ritual's threshold line),
 *  restricted ("spend this mana only", not a free burst toward the commander) or a choice of colour. One-shot mana is no SOURCE (`isManaSource`'s
 *  ruling stands); it is read only for a single turn's burst, `SimulateResult.fastStart`. */
function ritualLine(dc: DeckCard): ManaLine | null {
  // A split or Adventure card is priced at a mana value that is not the ritual half's (review).
  if ((dc.card.typeLine ?? "").includes("//")) return null;
  if (!/\b(?:instant|sorcery)\b/i.test(frontTypeLine(dc.card.typeLine, dc.card.layout, dc.card.keywords))) return null;
  // An extra COST (Culling the Weak's creature) is not on the line: `cost` is an activation cost, and a spell's additional cost is printed text.
  // CEILING: this stays a printed check -- derive does not carry a spell's additional cost.
  if (/additional cost/i.test(dc.card.oracleText ?? "")) return null;
  const lines = cardLines(dc).filter((l) => l.source === "one-shot-spell");
  // "Add {R}{R}, then add {R} for each card named ~ in each graveyard" (Rite of Flame) is a fixed run AND a count: derive reads two lines, and the
  // count has been refused since the ritual was first read ("nothing that counts"), so a card with one is no ritual. The opponent's-hand count is the
  // one the owner ruled on (`opponentHandRitual`), and it is a card of its own.
  if (lines.some((l) => l.amount.scales !== null)) return null;
  // A RITUAL NETS MANA (owner's rule, roadmap I4: ramp is a net gain): High Tide's "adds an additional {U}" for {U} and Eldrazi Confluence's
  // Scion mode are one-shot lines that gain nothing, and a burst toward the commander that costs what it makes is no burst.
  // CEILING: HIGH TIDE IS NOT PRICED (owner 2026-10-13: it is ramp, a one-turn tap bonus whose yield is the Islands tapped that turn; derive carries it as a line with
  // `untilEndOfTurn`, net 0, so this refuses it with Eldrazi Confluence). Pricing it honestly needs the burst below to know WHICH untapped sources are Islands and which one
  // pays its {U} (the units carry colours, not land types), and the burst feeds `fastStart` only; the number it would move is a commander-cast turn for decks that run it.
  return lines.find((l) => l.gate === null && l.restriction === null && !l.unread && l.anyColour === null && l.net >= 1) ?? null;
}

/** The colour mask of each mana a ritual adds, one entry per mana ("Add {R}{R}{R}" is three red). A line of one colour (or only colourless) is that
 *  many units of it; a line with one distinct colour per mana ("Add {B}{R}") is one of each. Any other mix cannot be told apart per unit from the line,
 *  so it is refused (CEILING: no ritual in the corpus is one -- 2b-1 parity). */
export function ritualUnits(dc: DeckCard): number[] {
  const line = ritualLine(dc);
  if (!line || line.amount.fixed === null || line.amount.fixed <= 0) return [];
  const kinds = line.colours.length + (line.colourless > 0 ? 1 : 0);
  if (kinds === 1) return Array.from({ length: line.amount.fixed }, () => colorMask(line.colours.length > 0 ? line.colours : ["C"]));
  if (line.colourless === 0 && line.colours.length === line.amount.fixed) return line.colours.map((c) => colorMask([c]));
  return [];
}

/** A RITUAL'S MANA: how many mana `ritualUnits` adds. 0 for anything else. */
export function ritualAdds(dc: DeckCard): number {
  return ritualUnits(dc).length;
}

/** AN OPPONENT'S HAND ON OUR TURN t, ASSUMED (owner 2026-10-06, for Jeska's Will): 7 on turns 1-2, 6
 *  on turn 3, one fewer a turn after, never below 3 -- they draw one a turn and play a land and a
 *  spell or so. The goldfish has no opponent; this is the one place it needs a hand. */
export function opponentHandSize(turn: number): number {
  return turn <= 2 ? 7 : Math.max(3, 9 - turn);
}

/** A RITUAL THAT COUNTS THE OPPONENT'S HAND (Jeska's Will, "Add {R} for each card in target opponent's
 *  hand"): the colour mask of that one symbol, or 0. Read beside `ritualAdds`, which refuses every
 *  "for each"; this is the one count the owner ruled on. It is the derived line whose amount SCALES with exactly that
 *  ("each card in target opponent's hand"), of one colour. */
export function opponentHandRitual(dc: DeckCard): number {
  if ((dc.card.typeLine ?? "").includes("//")) return 0;
  if (!/\b(?:instant|sorcery)\b/i.test(frontTypeLine(dc.card.typeLine, dc.card.layout, dc.card.keywords))) return 0;
  // CEILING: a spell's additional cost is PRINTED text -- derive's `cost` is an activation cost and carries none. Not modelled: what the extra cost
  // is (a discard, a sacrifice, life) or whether the deck can pay it; any card printing one is refused rather than priced as a free ritual.
  if (/additional cost/i.test(dc.card.oracleText ?? "")) return 0;
  const line = cardLines(dc).find((l) => l.source === "one-shot-spell" && l.restriction === null && l.amount.scales === "each card in target opponent's hand");
  return line && line.colours.length === 1 && line.colourless === 0 && line.anyColour === null ? colorMask(line.colours) : 0;
}

const popcount = (m: number): number => { let n = 0; for (let x = m; x; x &= x - 1) n++; return n; };

/** ONE RITUAL IN THE BURST: what it costs and the one-mana units (colour masks) it adds. */
export interface BurstRitual { cost: Cost; adds: readonly number[] }

/** THE MOST (RITUAL SET, UNIT MULTISET) STATES `burstReaches` will hold before it throws. The state is a bitmask of the rituals cast and a count per colour mask;
 *  a hand holds at most ~15 rituals by the priced turns and a unit pool is a few dozen units over at most 32 masks, and the frozen snapshot's largest search
 *  is far below this (measured in the commit). Past it the search THROWS: a silent cut would be a wrong start, which is worse than a loud one. */
export const BURST_STATE_LIMIT = 2_000_000;

/** THE COMMANDER BURST, EXACT: does ANY subset of `rituals`, cast in ANY order, each paid by a distinct assignment of units (one unit pays one mana, a coloured
 *  pip needs a unit carrying its colour, generic takes any), leave units that satisfy `fits`? A ritual not cast stays in hand (owner 2026-12-05: a ritual is
 *  cast only when its mana pays for something cast that turn), so skipping is always allowed; order matters only because a ritual's mana can pay a later one.
 *  Searches every reachable state once (deduplicated on the rituals cast and the count per colour mask); `fits` is asked of each. #1960: the greedy this
 *  replaced paid a pip that found no unit with nothing, and took the unit a later pip needed. */
export function burstReaches(units: readonly number[], rituals: readonly BurstRitual[], fits: (units: readonly number[]) => boolean): boolean {
  if (rituals.length > 30) throw new Error(`burstReaches: ${rituals.length} rituals in hand, past the 30 the used-set bitmask holds`);
  const keyOf = (used: number, u: readonly number[]): string => `${used}:${u.join(",")}`;
  const start = [...units].sort((x, y) => x - y);
  const seen = new Set<string>([keyOf(0, start)]);
  const stack: { used: number; units: number[] }[] = [{ used: 0, units: start }];
  while (stack.length > 0) {
    const { used, units: cur } = stack.pop()!;
    if (fits(cur)) return true;
    // The distinct masks of `cur` and how many of each (cur is sorted).
    const masks: number[] = [];
    const have: number[] = [];
    for (const m of cur) { if (masks[masks.length - 1] === m) have[have.length - 1]!++; else { masks.push(m); have.push(1); } }
    for (let i = 0; i < rituals.length; i++) {
      if ((used >> i) & 1) continue;
      const { cost, adds } = rituals[i]!;
      if (cost.total > cur.length) continue;
      // Every multiset of exactly `cost.total` units that pays the cost: the cost's own payment, not a pool test.
      const take = new Array<number>(masks.length).fill(0);
      const pay = (j: number, left: number): void => {
        if (left === 0) {
          const paid: { mana: number; colors: number }[] = [];
          for (let k = 0; k < masks.length; k++) if (take[k]! > 0) paid.push({ mana: take[k]!, colors: masks[k]! });
          if (!payable(paid, cost)) return;
          const rest: number[] = [];
          for (let k = 0; k < masks.length; k++) for (let c = 0; c < have[k]! - take[k]!; c++) rest.push(masks[k]!);
          const next = [...rest, ...adds].sort((x, y) => x - y);
          const key = keyOf(used | (1 << i), next);
          if (seen.has(key)) return;
          if (seen.size >= BURST_STATE_LIMIT) throw new Error(`burstReaches: more than ${BURST_STATE_LIMIT} states (${rituals.length} rituals, ${cur.length} units)`);
          seen.add(key);
          stack.push({ used: used | (1 << i), units: next });
          return;
        }
        if (j >= masks.length) return;
        for (let t = Math.min(have[j]!, left); t >= 0; t--) { take[j] = t; pay(j + 1, left - t); }
        take[j] = 0;
      };
      pay(0, cost.total);
    }
  }
  return false;
}

/** A karoo returns a land as it enters, so tapping for two off one fewer land is NET NEUTRAL and
 *  the incumbent 1 is already right. Counting it 2 without modelling the bounce over-claims.
 *  CEILING: PRINTED, AND NOT A MANA DETECTOR: the bounce is an ENTERS fact (a trigger that moves a land), which no derived mana line carries; whether the
 *  card makes mana is its lines' answer. Not modelled: a karoo's real net (it replays the bounced land, and a bounced fetch or utility land is worth
 *  more than one mana), and a bounce phrased any other way than the one sentence below -- such a card is priced at its full tap. */
const BOUNCES = /return a land you control to its owner's hand/i;
/** A GATE ON A LINE'S AMOUNT, read from the typed gate (derive's `parseGate`): "you control five or more lands" (Temple of the False God) is a `control` gate on `land` alone, and
 *  "three or more lands with the same name" (Sceptre of Eternal Glory) a `same-name` one. This model prices both against the lands on the board, turn by turn (`needsLands`).
 *  "With the same name" is checked against the names of the lands on the board (`OnBoardLand.name`, `ManaOutput.sameName`). CEILING: a land fetched by a spell has no known name
 *  (`""`) and joins no group, and neither does a land that enters as a copy (Vesuva keeps its own name), an under-claim. */
const landsNeeded = (g: ManaGate): number => (g.kind === "same-name" ? g.need : g.kind === "control" && g.nouns.length === 1 && g.nouns[0] === "land" && !g.basic && g.minPower === undefined ? g.need : 0);
/** The tron shape: two named other lands on the board upgrade the amount. The names are the SUBTYPES as printed inside the gate, which is what the board carries -- and the subtype is
 *  `Urza's Power-Plant` with a hyphen while the CARD is `Urza's Power Plant` without one. */
const tronOf = (g: ManaGate): readonly string[] | null => (g.kind === "tron" ? g.names : null);
/** A GATE THIS MODEL PRICES AGAINST THE BOARD, turn by turn (`manaOutput`'s `needsLands` and `tron`), rather than against the decklist (`gate.ts`). */
const dynamicGate = (l: ManaLine): boolean => l.gate !== null && (landsNeeded(l.gate) > 0 || tronOf(l.gate) !== null);
/** A land that IS every land type, so it answers any subtype check on the board by itself — Planar
 *  Nexus, and Omo's everything counter one layer out of reach. BASIC-ONLY IS REFUSED: Prismatic
 *  Omen's "every basic land type" does not include Urza's, which is the whole point of the check. */
const EVERY_LAND_TYPE = /\bis every (?:nonbasic )?land type\b/i;
export function isEveryLandType(typeLine: string | undefined, oracleText: string | undefined): boolean {
  return /\bland\b/i.test(typeLine ?? "") && EVERY_LAND_TYPE.test(oracleText ?? "");
}

/** A LINE THAT PAYS NOTHING BUT THE TAP: a filter land's costed line ("{1}, {T}: Add {U}{U}"), a payment land, a sacrifice or a
 *  counter-spending line is not a tap this model can pay, so it is not priced and the source stays at its NET one on purpose. A loyalty cost (a
 *  planeswalker's "+2: Add {R}{R}{R}", "−1: Add {R}{R}") counts as the tap: the walker's one activation a turn, CR 606.3 (`playableLines` has already
 *  refused the ones the starting loyalty does not cover). */
const tapOnly = (l: ManaLine): boolean => l.cost.mana === 0 && l.cost.life === 0 && l.cost.counters === null && !l.cost.sacrificeOther && !l.cost.tapOther
  && (l.cost.other.length === 0 || isLoyaltyAbility(l));

/** Mana one use of a line adds: `fixed`, or for a SCALING line `max(amount.floor, 1)` (owner ruling 2026-10-20, #1272). CEILING: floor 0 / 1 keep the incumbent 1 (Gaea's Cradle over-claims 1).
 *  Reads `amount.floor` directly; `ManaLine.net` is the legacy value and is not read here.
 *  CEILING: the units a multi-unit scaling tap makes each carry the card's WHOLE colour mask independently -- Faeburrow Elder's two units can both pay {G} though it makes one {G} and one {W},
 *  and Doc Samson's "X mana of any one color" units can split colours though the card makes one. Pips never fall outside the commander's identity, so the five-colour mask over-claims nothing beyond that per-unit independence. */
export const perUse = (l: ManaLine): number => l.amount.fixed ?? Math.max(l.amount.floor ?? 1, 1);

export function manaOutput(dc: DeckCard, deck?: readonly DeckCard[], perGame = false): ManaOutput {
  if (BOUNCES.test(dc.card.oracleText ?? "")) return { amount: 1 };
  // THE LINES THAT HAVE AN AMOUNT TO PRICE: a tap, a grant, an Aura's "an additional" and a phase trigger. Landfall and a tap-replacement bonus are
  // priced apart (`landfallOf`, `tapBonusOf`) and bring no mana of their own to a tap.
  // A SCALING amount makes its guaranteed floor per use when the floor beats 1 (Doc Samson 3, Faeburrow Elder 2; owner ruling 2026-10-20, #1272), else it keeps the incumbent 1 and is
  // not a line here. CEILING: a floor-0 line ("{G} for each creature you control", Gaea's Cradle; a phase trigger's "for each Raccoon") is an over-claim of 1; the ceiling (a `colours`
  // ceiling clamped to deck identity included) is not read -- under a floor policy it cannot change the number.
  const lines = playableLines(dc, deck, perGame).filter((l) => (l.source === "activated" || l.source === "static-grant" || l.source === "aura-trigger" || isPhaseTrigger(l))
    && tapOnly(l) && (l.amount.fixed !== null ? l.amount.fixed > 0 : perUse(l) >= 2));
  // THREE KINDS OF GATE, and `playableLines` let each through for its own reason. The lands-counted and tron gates are priced turn by turn below (`needsLands`, `tron`); a BOARD-COUNT
  // gate ("you control a Dragon", metalcraft, four or more creatures) is priced turn by turn against the permanents the simulation puts onto the battlefield (`gated`, `produced`);
  // anything else the deck met at `gateMet` ("you have the initiative", Sarevok's Tome: CEILING in gate.ts) is no gate here -- the line is credited whole.
  const timed = (l: ManaLine): BoardGate | null => (l.gate !== null && !dynamicGate(l) ? boardGateOf(l.gate) : null);
  const speedGated = (l: ManaLine): boolean => l.gate !== null && isSpeedGate(l.gate);
  const estimatedGated = (l: ManaLine): boolean => l.gate !== null && isEstimatedGate(l.gate);
  const open = (l: ManaLine): boolean => l.gate === null || (!dynamicGate(l) && !speedGated(l) && !estimatedGated(l) && timed(l) === null);
  // A SCALING speed line (Howlsquad Heavy: "{R} for each Goblin you control") makes `perUse`: its floor when that beats 1, else the incumbent 1.
  const speedLines = playableLines(dc, deck, perGame).filter((x) => speedGated(x) && x.source === "activated" && tapOnly(x) && x.restriction === null);
  const boardGated = lines.filter((x) => timed(x) !== null && x.restriction === null);
  // A CARD WHOSE ONLY PRICED MANA WAITS ON THE BOARD (Mox Jasper) OR ON MAX SPEED (Howlsquad Heavy) makes none until it is met; every other source starts at the incumbent 1.
  const estimatedLines = deck === undefined ? [] : lines.filter((x) => estimatedGated(x) && x.restriction === null);
  let out: ManaOutput = { amount: (boardGated.length > 0 || speedLines.length > 0 || estimatedLines.length > 0) && !lines.some(open) ? 0 : 1 };
  // UNGATED: the best plain line. A mana-value floor is RECORDED rather than refused, because the deck can settle it; it only wins by beating the
  // plain amount.
  for (const l of lines.filter((x) => open(x) && x.restriction === null)) if (perUse(l) > out.amount) out = { amount: perUse(l) };
  // CEILING: THE RESTRICTED + OPEN LINE IS NO LONGER ONE THAT HOLDS A BOARD GATE. A line with both a board-count gate and a restriction (`timed(l) !== null && l.restriction !== null`) is in neither
  // this loop (`open` is false for a board gate) nor `boardGated` (restriction must be null): it is not priced, an under-claim. NOTHING IN THE CORPUS HAS ONE THE GOLDFISH WOULD PLAY
  // (2026-10-13, cardTagsDerived with gate and restriction both set: 2 lines, Shrine of the Forsaken Gods -- "seven or more lands", a colourless-spells restriction -- and Tazri, Stalwart
  // Survivor -- "another activated ability", an ability-only restriction); `playableLines` refuses both, as it refuses every restriction but a mana-value floor, and neither gate is a board count.
  // A future card with a mana-value floor AND a board gate would need `boardGated` to carry `needsMinMV`.
  for (const l of lines.filter((x) => open(x) && x.restriction !== null)) {
    if (perUse(l) > out.amount) out = { amount: perUse(l), needsMinMV: minManaValue(l)! };
  }
  // GATED: a gated line only wins if it beats what the card already makes unconditionally.
  const bestOf = (o: ManaOutput): number => Math.max(o.amount, o.tron?.amount ?? 0);
  for (const l of lines.filter((x) => !open(x) && timed(x) === null && x.restriction === null)) {
    const needs = landsNeeded(l.gate!);
    const tron = tronOf(l.gate!);
    const here: ManaOutput | null = needs > 0 ? {
        amount: perUse(l), needsLands: needs,
        ...(l.gate!.kind === "same-name" ? { sameName: true } : {}),
        // An ungated line beside the gated one is what the card taps for until the gate holds (Sceptre of Eternal Glory, #1183).
        ...(lines.some(open) ? { below: out.amount } : {}),
      }
      : tron ? { amount: out.amount, tron: { subtypes: [tron[0]!, tron[1]!], amount: perUse(l) } } : null;
    if (here && bestOf(here) > bestOf(out)) out = here;
  }
  // THE BOARD-COUNT GATE: the best gated line, taken whether or not it beats the plain amount (a colour waits on it too). CEILING: one board gate per card; a second, lesser one is ignored.
  let best: ManaLine | undefined;
  for (const l of boardGated) if (best === undefined || perUse(l) > perUse(best)) best = l;
  if (best) out = { ...out, gated: { gate: timed(best)!, amount: perUse(best) } };
  // THE ESTIMATED LINE: on the turns its gate holds. CEILING: one per card, the best amount (the earliest-met wins a tie).
  if (estimatedLines.length > 0) {
    const tables = estimatedLines.map((l) => {
      const g = l.gate!;
      const self = g.kind === "counter" && g.put?.by === "self" ? g.put : undefined;
      const invest = self?.activation;
      const after = self !== undefined && invest === undefined ? self.readyTurn - Math.max(1, dc.card.manaValue ?? 0) : undefined;
      return { amount: perUse(l), met: estimatedGateByTurn(g, deck!), ...(after !== undefined ? { after } : {}), ...(invest !== undefined ? { invest: { ...invest } } : {}), ...(invest !== undefined && investCost(dc.card.oracleText, invest.mana) ? { investCost: investCost(dc.card.oracleText, invest.mana)! } : {}), ...(g.kind === "turn-event" && g.event === "land-played" ? { perGame: "land-played" as const } : {}) };
    });
    out = { ...out, estimated: tables.reduce((b, t) => (t.amount > b.amount || (t.amount === b.amount && t.met.findIndex(Boolean) < b.met.findIndex(Boolean)) ? t : b)) };
  }
  // THE MAX-SPEED LINE: from turn 4, whether or not it beats the plain amount. CEILING: one speed line per card, the best.
  if (speedLines.length > 0) out = { ...out, speed: { turn: MAX_SPEED_TURN, amount: Math.max(...speedLines.map((l) => perUse(l))) } };
  // A WALKER WHOSE MANA IS ALL LOYALTY ABILITIES pays for as long as its priced ability can be activated. The priced ability is the best amount (a scaling one is
  // its floor when that beats 1, else the incumbent 1, Koth), the longest-lasting of equals. CEILING: that is the only ability the walker plays, so a "+N" mana ability beside a minus one is not
  // carried on with after the minus one runs out.
  const pays = playableLines(dc, deck, perGame).filter((l) => l.source === "activated" || l.source === "static-grant" || l.source === "aura-trigger" || isPhaseTrigger(l));
  if (pays.length > 0 && pays.every(isLoyaltyAbility)) {
    const price = (l: ManaLine): number => perUse(l);
    const best = pays.reduce((b, l) => price(l) > price(b) || (price(l) === price(b) && loyaltyActivations(l) > loyaltyActivations(b)) ? l : b);
    const n = loyaltyActivations(best);
    if (n !== Infinity) out = { ...out, turns: n };
  }
  return out;
}

/** MANA THAT FLOATS: the line that sets the source's priced amount is a planeswalker's loyalty ability (main phase only, CR 606.3) or a phase trigger (made at the beginning of a main phase, upkeep or end step: Hulking Raptor, Chaos Moon, Go-Shintai), so the mana empties at the end of that step or phase (CR 106.4) and is never held up.
 *  MIRRORS `manaOutput`'S PRICING, not a new rule: the lines it prices are the paying lines that are tap-only and have a fixed amount above 0 (or a scaling floor of 2 or more), and the amount is the best of them. The source floats if every paying line is floating, or if the best priced FLOATING line beats the best priced line that is not
 *  (a tie goes to the tap, which stands). Coalition Relic prices at 1 from its {T} line (its charge line has no fixed amount), so it does not float; Hulking Raptor has only a phase line, so it does.
 *  Read by `heldManaUp` only (it marks the slot `floats`, under `castPlainSpells` only); `manaOutput` and every frozen reader are untouched. */
export function manaFloats(dc: DeckCard, deck?: readonly DeckCard[], perGame = false): boolean {
  const pays = playableLines(dc, deck, perGame).filter((l) => l.source === "activated" || l.source === "static-grant" || l.source === "aura-trigger" || isPhaseTrigger(l));
  if (pays.length === 0) return false;
  const floating = (l: ManaLine): boolean => isLoyaltyAbility(l) || isPhaseTrigger(l);
  if (pays.every(floating)) return true;
  const priced = pays.filter((l) => tapOnly(l) && (l.amount.fixed !== null ? l.amount.fixed > 0 : perUse(l) >= 2));
  const best = (xs: ManaLine[]): number => Math.max(0, ...xs.map(perUse));
  return best(priced.filter(floating)) > best(priced.filter((l) => !floating(l)));
}

/** Mana a card adds per LAND ENTERING, or 0: the best ungated landfall line it plays. Restricted mana is refused (`playableLines`), for the same
 *  reason every other restricted source is: this model cannot check what mana is spent on. */
export function landfallOf(dc: DeckCard, deck?: readonly DeckCard[], perGame = false): number {
  return Math.max(0, ...playableLines(dc, deck, perGame).filter(isLandfall).map((l) => perUse(l)));
}

/** A source whose mana carries a mana-value restriction the DECK does not make vacuous is worth what
 *  it was before that restriction was read -- one. Under-claiming, which is the direction this module
 *  takes everywhere it cannot check a restriction (roadmap O1). */
function spendable(o: ManaOutput, cheapestNonland: number): ManaOutput {
  if (o.needsMinMV === undefined) return o;
  const { needsMinMV, ...rest } = o;
  return cheapestNonland >= needsMinMV ? rest : { ...rest, amount: 1 };
}

/** What a source taps for right now. */
/** The board-count gate on this source holds on the battlefield as it stands: `gate.need` of the permanents the gate names. */
const gateHolds = (o: ManaOutput, perms: readonly Perm[]): boolean => o.gated !== undefined && holds(o.gated.gate, perms);
const holds = (g: BoardGate, perms: readonly Perm[]): boolean => boardCount(g, perms) >= g.need;

/** The lands gate holds: `needsLands` lands on the board, and for a "same name" gate that many sharing one name. */
function landsGateHolds(o: ManaOutput, lands: readonly OnBoardLand[]): boolean {
  if (lands.length < o.needsLands!) return false;
  if (!o.sameName) return true;
  const count = new Map<string, number>();
  for (const l of lands) if (l.name !== "") count.set(l.name, (count.get(l.name) ?? 0) + 1);
  return Math.max(0, ...count.values()) >= o.needsLands!;
}

/** WHETHER AN ESTIMATED GATE HOLDS on this turn for a permanent cast on `castTurn` (`ManaOutput.estimated`): counters it pays to put on itself from the turn the game made them ready (`readyFrom`), counters on a stale row from the CAST turn, a land drop from the game's own, anything else from the table. */
const estimatedHolds = (e: NonNullable<ManaOutput["estimated"]>, turn: number, castTurn: number, landPlayed: boolean, readyFrom?: number): boolean =>
  e.invest !== undefined ? readyFrom !== undefined && turn >= readyFrom : e.after !== undefined ? turn >= castTurn + e.after : e.perGame === "land-played" ? landPlayed : e.met[Math.min(turn, e.met.length) - 1] === true;

/** What a source taps for on `turn`. `castTurn` is the turn this permanent entered (a land's entry, a rock's or dork's cast): the counters a card puts on itself count from it. `landPlayed`: the game played a land drop this turn. `readyFrom`: the turn the game's own payments made an investing source's counters ready (`ManaOutput.estimated.invest`); absent, such a source is not ready. */
export function produced(o: ManaOutput, lands: readonly OnBoardLand[], perms: readonly Perm[], turn: number, castTurn = turn, landPlayed = false, readyFrom?: number): number {
  if (o.tron) {
    const has = (s: string): boolean =>
      lands.some((l) => l.everyLandType || l.typeLine.toLowerCase().includes(s.toLowerCase()));
    if (o.tron.subtypes.every(has)) return o.tron.amount;
  }
  // ZERO, not one. "Activate only if you control five or more lands" means Temple of the False God
  // taps for NOTHING below the gate — the incumbent priced it at one, which is a land that does not
  // exist for the first four turns of every game.
  if (o.needsLands !== undefined && !landsGateHolds(o, lands)) return o.below ?? 0;
  // A BOARD-COUNT GATE: the better amount once the permanents it names are out (Leafkin Druid's two, Mox Jasper's one), the plain one before.
  const board = o.gated !== undefined && o.gated.amount > o.amount && gateHolds(o, perms) ? o.gated.amount : o.amount;
  // AN ESTIMATED GATE: the better amount on the turns the deck's closed form says it holds (`ManaOutput.estimated`).
  const est = o.estimated !== undefined && o.estimated.amount > board && estimatedHolds(o.estimated, turn, castTurn, landPlayed, readyFrom) ? o.estimated.amount : board;
  // MAX SPEED: the better amount from turn 4 on (`ManaOutput.speed`).
  return o.speed !== undefined && turn >= o.speed.turn && o.speed.amount > est ? o.speed.amount : est;
}

/** COLOURS AS A BITMASK over `COLORS`. Colourless is the EMPTY mask, not a sixth bit: `{C}` pays
 *  generic and no coloured pip, which is exactly what an empty mask does under `payable` below. */
/** THE SIXTH BIT. Colourless is a MANA TYPE, not the absence of one (CR 106.1b), and `{C}` is payable
 *  only with colourless mana (CR 107.4c) — so carrying it as the empty mask was right for a SOURCE,
 *  where colourless constrains nothing about what it can pay, and exactly backwards for a COST, where
 *  it constrains everything. A board of Forests read as able to cast Kozilek (roadmap N11).
 *
 *  It sits above the five colours rather than inside `COLORS`, because `mana-audit.ts`'s WUBRG list
 *  is about COLOURED SOURCES against Karsten's table and a sixth entry there would change what that
 *  table counts. */
const COLORLESS = 1 << COLORS.length;

// The argument is a list of mana types (WUBRG, `C`) the caller read off DERIVED mana lines or a land's colour identity; this does not read Scryfall's `producedMana`.
export function colorMask(manaTypes: readonly string[] | undefined): number {
  let m = 0;
  for (const c of manaTypes ?? []) {
    const u = c.toUpperCase();
    if (u === "C") { m |= COLORLESS; continue; }
    const i = COLORS.indexOf(u as Color);
    if (i >= 0) m |= 1 << i;
  }
  return m;
}

/** A FETCHLAND IS A COLOUR FIXER AND A THINNER (owner, 2026-08-25). Cracking it searches the library,
 *  so two facts follow that a plain land does not have: you CHOOSE which land, so the fetch is a
 *  wildcard for whatever its fetchable set covers; and the fetched land LEAVES the library.
 *
 *  It is why a fetchland has no mana line of its own and is not missing one: it produces nothing
 *  until it finds a land (a derived `fetch` line is not a tap).
 *
 *  WHAT it can find is `fetch-land.ts`'s question, shared with `mana-audit.ts`; the MASK is this
 *  module's currency (`colourMaskOf` of each land it can find, so a fetched Wastes is a colourless source and a fetched Tainted Peak is not a
 *  coloured one), so only the loop is here.
 *
 *  CEILING: computed once off the whole deck, not per trial off the remaining library, so it
 *  over-claims slightly as the library empties. The alternative is recomputing a mask every crack. */
export function fetchMaskOf(dc: DeckCard, deck: readonly DeckCard[]): number {
  let m = 0;
  for (const land of fetchableLands(dc.card.oracleText ?? "", deck.map((d) => ({ typeLine: d.card.typeLine ?? "", dc: d })))) m |= colourMaskOf(land.dc, deck);
  return m;
}

/** DOES THIS CARD FIND A LAND AT A COST THIS MODEL CAN PAY? The derived `landFetch` and an ungated fetch line that pays its way (`isFetchSource`):
 *  a fetchland, a land-fetch spell, a creature that searches when it enters. Myriad Landscape's {2} and Wayfarer's Bauble's cost are not free just
 *  because a model performs them (roadmap N12), so neither is one. */
export const fetchesLand = (dc: DeckCard): boolean => isFetchSource(dc);

/** The fetched land's own tapped state, which the fetch states ("put it onto the battlefield TAPPED"): Evolving Wilds and the Landscape cycle. */
export const fetchTappedOf = (dc: DeckCard): boolean => dc.tags?.landFetch?.tapped === true;

/** ...unless you already control this many lands: Fabled Passage's "Then if you control four or more lands, untap that land". CEILING: PRINTED --
 *  `landFetch` carries whether the land arrives tapped, not the clause that untaps it afterwards. */
export const fetchUntapsOf = (dc: DeckCard): boolean => FETCH_UNTAPS.test(dc.card.oracleText ?? "");

/** THE COLOURS A SOURCE MAKES, as the simulation's mask, for a card that is not a fetch (`fetchMaskOf`):
 *  - the colours it is a COLOUR SOURCE of (`colourSourceColours`: its ungated, unrestricted tap and static production, and a land's basic types),
 *    bounded by no commander identity. The goldfish casts the deck's own spells, so the identity bound would change nothing it can pay, and an
 *    unbounded `any` is what Scryfall's list gave (Command Tower, Arcane Signet);
 *  - the colours of an Aura's trigger, a phase trigger and a landfall (Wild Growth, Lotus Cobra), which are mana but never a COLOUR SOURCE in the
 *    audit's sense (a source is a tap or a grant you control);
 *  - the colourless bit when any line the model plays makes {C} (Sol Ring, a gated Temple), since {C} pays only a colourless cost (CR 107.4c).
 *  Mana the audit refuses stays refused: a RESTRICTED line (Cavern of Souls' coloured one) and a costed line that makes less than it costs (Prismatic Lens'
 *  coloured one). A GATED line (Tainted Peak's) is judged as the audit judges it (owner 2026-10-13: one gate check for both), except that this model plays it
 *  per game and the audit credits it whole from the turn P(gate met) >= 0.5. */
/** THE GATED TAPS WHOSE COLOURS THIS MODEL PLAYS (the deck met the gate, `playableLines`): not a lands-counted or tron gate (priced by `manaOutput`), not a loyalty ability, not a
 *  grantee's colours, not a costed line that makes less than it costs. */
function gatedColourLines(dc: DeckCard, deck?: readonly DeckCard[], perGame = false): ManaLine[] {
  return playableLines(dc, deck, perGame).filter((l) => l.gate !== null && !dynamicGate(l) && !isEstimatedGate(l.gate) && (l.source === "activated" || l.source === "static-grant")
    && !isLoyaltyAbility(l) && l.anyColour !== "grantee" && paysItsWay(l));
}

/** THE BOARD-COUNT GATE THE SOURCE'S GATED COLOURS WAIT ON, or null (Tainted Peak: a Swamp; Mox Jasper: a Dragon; Spire of Industry: an artifact -- whose line also costs a life, so
 *  `manaOutput` prices no amount for it and the colours are the whole of what the gate changes). CEILING: one gate per card, the first. */
export function colourGateOf(dc: DeckCard, deck?: readonly DeckCard[], perGame = false): BoardGate | null {
  for (const l of gatedColourLines(dc, deck, perGame)) { const g = boardGateOf(l.gate!); if (g && lineColours(l, null, "five").length > 0) return g; }
  return null;
}

export function colourMaskOf(dc: DeckCard, deck?: readonly DeckCard[], withBoardGated = true, perGame = false): number {
  const triggerColours = playableLines(dc, deck, perGame).filter((l) => (l.source !== "activated" && l.source !== "static-grant") || isLoyaltyAbility(l)).flatMap((l) => lineColours(l, null, "five"));
  // A GATE does not take the colourless bit away: Temple of the False God's {C}{C} waits on five lands, which `manaOutput` prices as zero below the gate.
  const colourless = playableLines(dc, deck, perGame).some((l) => l.colourless > 0 && paysItsWay(l));
  // A GATED TAP THE DECK MEETS IS A COLOUR HERE (owner 2026-10-13): Mox Jasper's any colour in a deck of Dragons, Tainted Peak's {B} or {R} in a deck of Swamps. The AUDIT counts them
  // too, where the deck meets the gate (`colourSourceLine`, whole from P >= 0.5); this model plays the line per game, so it plays its colours. The deck's verdict (`gate.ts`) lets the line in; WHEN the gate holds is the board's
  // (`simulate`: `baseColors` is this mask without the board-gated colours, and a source makes the full one only on the turns `gateHolds`).
  // `withBoardGated` false leaves out the colours of a line that waits on the BOARD (`colourGateOf`): the colours the source makes before its gate is met.
  const gatedColours = gatedColourLines(dc, deck, perGame).filter((l) => withBoardGated || boardGateOf(l.gate!) === null).flatMap((l) => lineColours(l, null, "five"));
  return colorMask([...colourSourceColours(dc), ...triggerColours, ...gatedColours, ...(colourless ? ["C"] : [])]);
}

/** CR 712.8a: A CARD IN HAND IS ITS FRONT FACE, so a transform card's land back can never be played
 *  as a land -- it is reached by transforming a permanent already on the battlefield. The type-line
 *  test alone took a phantom land drop on 10 distinct cards / 23 deck-slots (Treasure Map, Primal
 *  Amulet, Ojer Axonil, Dowsing Dagger and friends) and dropped each from the priced denominator.
 *  `land-count.ts` already makes this check; this module never learned it (roadmap N3).
 *
 *  AN ALLOW-LIST OF FRONT-FACE-ONLY LAYOUTS, never a reject-list -- the `FRONT_FACE_ONLY` precedent,
 *  so the next layout printed keeps today's reading rather than being silently narrowed. A MODAL DFC
 *  keeps its land face, because you really do play that side: 28 distinct cards / 186 slots. */
export function frontTypeLine(typeLine: string | undefined, layout: string | undefined, keywords: readonly string[] = []): string {
  const line = typeLine ?? "";
  return frontFaceOnly(layout, keywords) ? line.split("//")[0]! : line;
}

/** One coloured requirement of a mana cost, as the set of colours that may pay it. A mono pip is one
 *  colour; a hybrid or Phyrexian pip is either colour it names — which is why `pipsByColor` is not
 *  reused here: it counts `{B/R}` against BOTH, correct for "does the deck have the sources" and
 *  wrong for "can this hand pay the cost". */
export interface Cost { total: number; pips: number[] }
export function parseCost(manaCost: string | undefined, xAsOne = false): Cost | null {
  if (!manaCost) return null;
  let total = 0;
  const pips: number[] = [];
  for (const symbol of manaCost.match(/\{[^{}]+\}/g) ?? []) {
    const inner = symbol.slice(1, -1).toUpperCase();
    // AN X COST IS NOT A NUMBER and the frozen path refuses it (`castability.ts` too). Under `xAsOne` (owner 2026-11-29, the no-opponents preset) each {X} is priced and cast at X = 1.
    if (inner === "X" && xAsOne) { total += 1; continue; }
    if (inner.includes("X")) return null;
    const parts = inner.split("/");
    const n = Number(parts.find((x) => /^\d+$/.test(x)));
    if (Number.isFinite(n) && parts.length === 1) { total += n; continue; }
    total += 1;
    // A COLORLESS HYBRID IS COLOURLESS *OR* ITS COLOUR, and it used to constrain nothing at all --
    // `{C/W}` was read as "any source pays it", which is a WIDER claim than the card makes. Ulalek,
    // Fused Atrocity costs `{C/W}{C/U}{C/B}{C/R}{C/G}`: read as a WUBRG demand it priced a colourless
    // Eldrazi deck's own commander at 6%, and read as unconstrained it would let five Forests cast
    // it. With the sixth bit both halves are just true (roadmap N11).
    //
    // A NUMERIC hybrid (`{2/W}`) keeps its colour: the generic alternative costs MORE, so demanding
    // the colour is the under-claiming direction, which is the one this repo takes.
    //
    // A PHYREXIAN pip (`{B/P}`) KEEPS ITS COLOUR TOO, AND THAT IS A REAL UNDER-CLAIM WITH A MEASURED
    // SIZE (roadmap N14). Its alternative is TWO LIFE, not mana, and nothing here has a life total --
    // the goldfish has no opponent, takes no damage and pays no life, so pricing the pip as free
    // would be a claim this model cannot support. So it demands the colour, and the cost is stated
    // rather than hidden: measured at each card's own mana-value turn across the 71 decks, paying the
    // life instead would read **+15 to +23pp on a single pip** (Phyrexian Metamorph 78% -> 94% in 4
    // decks, Tezzeret's Gambit, Jace the Perfected Mind) and **+23 to +52pp where the cost prints two
    // or three** -- Dismember `{1}{B/P}{B/P}` 51% -> 99% in `mari-takes-control`, K'rrik
    // `{4}{B/P}{B/P}{B/P}` 39% -> 91% in `gengar`. 6 distinct cards, 12 slots.
    // Same direction as `{2/W}`, a much bigger number, and now written down.
    const mask = colorMask(parts.filter((x) => x === "C" || (COLORS as readonly string[]).includes(x)));
    if (mask !== 0) pips.push(mask); // {S} and a generic-hybrid half still reach no colour
  }
  return { total, pips };
}

/** CAN THIS BOARD PAY THIS COST — a FEASIBILITY question, never a product of per-pip probabilities.
 *
 *  `castability.ts` refuses to multiply its two axes because both are driven by the same lands and
 *  the product under-estimates. Asking the board directly removes the question: the correlation is
 *  handled by construction.
 *
 *  Bipartite feasibility (Gale/Hall): payable iff total supply covers the total cost AND, for every
 *  subset S of the SIX mana types (WUBRG plus colourless, N11), the pips that ONLY S can pay do not
 *  exceed the supply that can produce something in S. 63 subsets, and only those inside the cost's
 *  own types can bind -- a `{2}{U}` card costs one subset test, not 63. */
export function payable(sources: readonly { mana: number; colors: number }[], cost: Cost): boolean {
  let total = 0;
  for (const s of sources) total += s.mana;
  if (total < cost.total) return false;
  if (cost.pips.length === 0) return true;
  let union = 0;
  for (const p of cost.pips) union |= p;
  for (let sub = union; sub > 0; sub = (sub - 1) & union) {
    let demand = 0;
    for (const p of cost.pips) if ((p & ~sub) === 0) demand++;
    if (demand === 0) continue;
    let supply = 0;
    for (const s of sources) if ((s.colors & sub) !== 0) supply += s.mana;
    if (supply < demand) return false;
  }
  return true;
}

/** WHICH LAND TO PLAY, once tapped-ness has chosen the candidates: the one that unlocks the most
 *  COLOURS the hand is asking for and the board cannot yet make.
 *
 *  THE INFORMATION IS THE PLAYER'S OWN — what is in hand and what is on the board, never a future
 *  draw — which is what separates this from a policy that peeks. A player holding an Island and a
 *  Mountain with `{U}{U}` in hand plays the Island; the incumbent rule read tapped-ness and then
 *  HAND ORDER, i.e. the shuffle, so it played either one at random.
 *
 *  IT SCORES UNMET PIPS AND NOT CARDS. "How many cards in hand does this land make castable" is the
 *  question a player actually asks, and answering it means calling `payable` once per candidate per
 *  card per turn per trial; scoring the colour demand is one pass over the same information and
 *  gets the same answer wherever a colour is the thing that binds. A land that makes a card castable
 *  by adding the sixth MANA rather than the missing COLOUR is invisible to this rule, and that is
 *  the case the tapped-ness preference above already handles.
 *
 *  A TIE FALLS BACK TO HAND ORDER, so a deck with no colour tension is byte-identical to the rule
 *  this replaced. */
export function pickLand(
  candidates: readonly { colors: number }[],
  boardColors: number,
  demandPips: readonly number[],
  /** OPTIONAL SECOND KEY (a fetch's choice, owner 2026-12-06): among candidates with the best unmet-pip score, the higher weight wins; an exact tie keeps the first. Absent, the rule is exactly as it was. */
  tieWeight?: readonly number[],
): number {
  let best = 0;
  let bestScore = -1;
  for (let i = 0; i < candidates.length; i++) {
    let score = 0;
    for (const pip of demandPips) {
      if ((pip & boardColors) === 0 && (pip & candidates[i].colors) !== 0) score++;
    }
    if (score > bestScore || (score === bestScore && tieWeight !== undefined && tieWeight[i]! > tieWeight[best]!)) { bestScore = score; best = i; }
  }
  return best;
}

/** EVERY FETCH PRINTS "THEN SHUFFLE" -- verified against corpus text on Farseek, Cultivate,
 *  Nature's Lore, Evolving Wilds, Fabled Passage and Scalding Tarn -- so the residual library
 *  is exchangeable and the land that leaves is UNIFORMLY RANDOM. Taking the earliest one in draw
 *  order systematically pushes the survivors later -- provable on `{L,L,X}`, where removing the
 *  first L leaves X ahead of the surviving L two thirds of the time instead of half -- and it cost
 *  +1.90pp of P(>=6 mana at T6) averaged over the 71 decks, up in 57 of them (roadmap N15). */
export function takeRandomLand(library: { isLand: boolean }[], random: () => number): void {
  const at: number[] = [];
  for (let i = 0; i < library.length; i++) if (library[i].isLand) at.push(i);
  if (at.length === 0) return;
  library.splice(at[Math.floor(random() * at.length)], 1);
}

/** A ledger board as a string: what a payment can draw on, source by source. */
const boardContents = new WeakMap<readonly PaySource[], string>();
function contentOf(board: readonly PaySource[]): string {
  let s = boardContents.get(board);
  if (s === undefined) { s = board.map((x) => `${x.key}:${x.mana}:${x.colors}:${(x.bonus ?? []).map((b) => `${b.colors}${b.ifColourless ? "c" : ""}`).join("+")}`).join(","); boardContents.set(board, s); }
  return s;
}
/** TEST HOOK: when `on`, the ledger's board memo is checked against a fresh build on every hit (see `ledgerBoard`). Off in every product call. */
export const boardMemoCheck = { on: false };
/** TEST HOOK (`heldManaUp`): when `on`, the hand it counts is checked against the hand the next cleanup makes (it throws on a difference), and every held card the end-of-turn count calls payable is checked against the mana of the untapped permanents alone, summed from the game's own lands, rocks and dorks (its total cost may not exceed it) and the game throws if not; `checked` counts the payable cards seen, `cleanups` the hands compared with the next cleanup's, `peeked` the end-step cards counted and `discarded` the cards the cleanup cut, so a test can show its deck reached the case. Off in every product call. */
export const heldUpCheck = { on: false, checked: 0, cleanups: 0, peeked: 0, discarded: 0 };

/** What `untappedSources` says of each entry it returns, when the ledger asks (`castPlainSpells`): the physical source it is the tap of, whether the mana is a trigger's (landfall) and not a tap's, and for a tap bonus the entry it is a bonus of. */
interface SourceMeta { key: string; triggered?: boolean; bonusFor?: number; ifColourless?: boolean }

interface DeckSlot {
  name: string;
  /** Its mana floats (`manaFloats`); set only under `castPlainSpells`. */
  floats?: true;
  manaValue: number;
  typeLine: string;
  isLand: boolean;
  output: ManaOutput;
  everyLandType: boolean;
  /** Colours this source can make, as a mask. A fetchland carries what it can FIND. */
  colors: number;
  /** ...before its board-count gate is met: `colors` less the colours only a gated line makes (Tainted Peak's {B}/{R}, Mox Jasper's any colour). Present only on a source with
   *  a `colourGate`; the source makes `colors` on the turns the gate holds on the battlefield. */
  baseColors?: number;
  colourGate?: BoardGate;
  /** The permanent this card is once it is on the battlefield, for the board-count gates (`gate.ts`); null for an instant or sorcery. */
  perm: Perm | null;
  /** The card's own cost, parsed once. `null` for a land or an X cost. */
  cost: Cost | null;
  /** Costs are deduped per trial-turn on this key -- 270 distinct across all 71 decks. */
  costKey: string;
  /** Priced but not shuffled in -- a commander. Excluded from the deck's payable SHARE. */
  isExtra?: boolean;
  /** A RITUAL: the colour of each mana it adds, cast from hand for one turn's burst (`ritualAdds`).
   *  Never a source. */
  ritual?: number[];
  /** A ritual that adds one mana of this colour per card in an opponent's assumed hand. */
  ritualPerOppCard?: number;
  /** A creature with a printed numeric power: what it adds to each attack, and whether that damage
   *  is poison (infect, CR 702.90b) rather than life. Read only by the per-game combat. */
  attack?: { power: number; infect: boolean };
  /** THE CARDS IT DRAWS (`drawOf`): `once` as it is cast or enters, `upkeep` each turn after it
   *  lands, `activated` once a turn for its mana. */
  draw?: CardDraw;
  /** A NON-LAND TUTOR: the library cards its own search filter may find, filled in once per deck. */
  tutor?: Set<DeckSlot>;
  /** A fetchland removes the land it finds from the library. */
  fetches: boolean;
  /** A land-fetch spell that ALSO puts lands into the hand (`landToHandOf`). Under `castPlainSpells` the land is a real card moved from the library to the hand (owner 2026-12-06); otherwise (the frozen path) it is counted by `cardsAvailable` and nothing else. */
  toHand?: number;
  /** The land this fetch FINDS arrives tapped -- Evolving Wilds and the Landscape cycle. */
  fetchTapped?: boolean;
  /** The land this fetch finds is a BASIC one: its text says "basic" (Rampant Growth, Cultivate). */
  fetchesBasic?: boolean;
  /** UNDER `castPlainSpells` ONLY, on a fetch: the names of the deck's lands its text can find (`fetchableLands`: basic only, a named land type, a shared type), the one filter every fetched land is chosen under (owner 2026-12-06). */
  fetchNames?: Set<string>;
  /** ...unless you already control this many lands: Fabled Passage's own untap clause. */
  fetchUntapsAt?: number;
  /** A tap-replacement that pays PER QUALIFYING SOURCE rather than once: Forsaken Monument reads
   *  every permanent tapped for {C}, Leyline of Abundance every creature tapped for mana. A land
   *  AURA is deliberately absent -- it enchants ONE land, so its bonus is its own amount and it is
   *  priced as an ordinary dork (roadmap O2). */
  tapBonus?: TapBonus;
  /** Mana per LAND ENTERING, which is one land drop a turn plus anything a fetch puts down. */
  landfall?: number;
  land?: LandCondition;
  accelerant?: Accelerant | null;
  /** AN ANSWER INSTANT OR SORCERY, held all game under the no-opponents preset (`castPlainSpells`; owner 2026-11-29). Absent otherwise. */
  held?: "answer" | "protection";
  /** A STATIC COLOUR FIXER (#1115): while on the battlefield, the lands (or all mana) also make these colours. */
  fixer?: FixerMask;
}
interface FixerMask { mask: number; covers: "lands" | "all-mana" | "basics" }

/** The static colour fixer a card prints, as the simulation's mask (the audit reads the same `staticFixer`). */
function fixerOf(dc: DeckCard): { fixer?: FixerMask } {
  const f = staticFixer(dc);
  return f ? { fixer: { mask: colorMask(f.colours), covers: f.covers } } : {};
}

/** A creature's attack, by its front face's type and printed power; null for anything else. */
function attackOf(dc: DeckCard): { power: number; infect: boolean } | null {
  if (!/\bcreature\b/i.test(frontTypeLine(dc.card.typeLine, dc.card.layout, dc.card.keywords))) return null;
  const power = Number(dc.card.power);
  if (!Number.isFinite(power) || power <= 0) return null;
  return { power, infect: (dc.card.keywords ?? []).some((k) => k.toLowerCase() === "infect") };
}

interface CardDraw { once: number; upkeep: number; /** The part of `upkeep` that is an END-STEP trigger (absent when none), for the cleanup discard to come after it. */ endStep?: number; activated?: { mana: number; amount: number; delayed: boolean; /** The activation's printed mana cost, in colour (`activationCost`); absent when it could not be read as `mana`. */ cost?: Cost } }

const TO_GRAVEYARD = /\b(?:it|that card|them|those cards) into your graveyard\b/i;

/** THE COST OF A SELF PUT IN COLOUR (Incubation Druid's {3}{G}{G}, Pyramid of the Pantheon's {2}): derive stores the put's mana value only, so the printed ability that puts the counter -- "<cost>: ... counter ..." or Adapt -- is read
 *  off the oracle text, and used only when its mana is exactly `mana`. `undefined` otherwise: the payment is generic. */
export function investCost(oracleText: string | undefined, mana: number): Cost | undefined {
  for (const line of (oracleText ?? "").split("\n")) {
    const m = /^([^:]+):(.*)$/.exec(line);
    if (!m || !/\bcounter\b|\badapt\b/i.test(m[2]!)) continue;
    const c = activationCost(m[1], mana);
    if (c) return c;
  }
  return undefined;
}

/** AN ACTIVATION'S MANA COST IN COLOUR: its printed cost less the tap, untap and energy symbols ("{3}{U}, {T}" is {3}{U}), read only when it is exactly the `mana` the rate priced. `undefined` otherwise: the caller pays `mana` as generic. */
export function activationCost(text: string | undefined, mana: number): Cost | undefined {
  if (text === undefined) return undefined;
  const c = parseCost(text.replace(/\{[TQE]\}/gi, ""), true);
  return c !== null && c.total === mana ? c : undefined;
}

/** WHAT A CARD DRAWS IN A GOLDFISH GAME, each ability priced by `ratesOf` -- over that ability and the
 *  card's non-draw ones, so its put-back or discard companion still nets it (Brainstorm +1, a loot
 *  0). Kept: a cast, a self-enters trigger, a trigger on your upkeep or end step, a repeatable
 *  activation that costs only mana. CEILING: a draw on any other event (Rhystic Study, "whenever a
 *  creature enters") never fires, because there is no opponent and no event board; a conditional
 *  draw, one an opponent can pay to stop, and one whose cost is more than mana are left out too. */
export function drawOf(dc: DeckCard, gates?: GateWeigher): CardDraw | null {
  const abilities = dc.tags?.abilities ?? [];
  const out: CardDraw = { once: 0, upkeep: 0 };
  for (const a of abilities) {
    if (a.effect?.kind !== "draw-card") continue;
    const own = { ...dc, tags: { ...dc.tags!, abilities: abilities.filter((b) => b === a || b.effect?.kind !== "draw-card") } };
    const r = ratesOf(own).find((x) => x.family === "cards");
    // A GATED DRAW COUNTS AT ITS WEIGHT (#1357 task 2; owner 2026-10-27): the draw behind a trailing "if" is read in expectation, the amount times the chance the deck meets the condition. `ratesOf` flags a
    // NON-trigger conditional from the card's whole text and leaves it out; a gated one is read when the gate is the only condition on the card. A triggered draw was never flagged and counted in full (Beza, Garna):
    // it now counts at its weight too.
    // CEILING: a gated draw on a card that ALSO prints another condition word (choose one, unless, kicked ...) is still left out where `ratesOf` flags it, as before.
    // A draw whose printed Otherwise draws too (`otherwiseAlike`: Jace, the Perfected Mind, Predict) happens either way: whole, as ruleWeight counts the role.
    // CEILING: at the gated branch's amount (3 or 2), not the smaller branch's; the lost sibling's amount is not stored.
    const hasGate = gates !== undefined && a.gate !== undefined;
    const gated = hasGate && a.otherwiseAlike !== true;
    const w = gated ? gates.of(a, dc).weight : 1;
    const readable = !r?.conditional || (hasGate && !hasConditionBesidesIf(dc.card.oracleText));
    if (!r || r.amount <= 0 || !readable || r.extraCost || r.fallback || w <= 0) continue;
    const verbs: readonly string[] = a.trigger?.verbs ?? [];
    if (r.kind === "on-cast" || (r.kind === "triggered" && a.trigger?.subject?.self === true && verbs.includes("enters"))) out.once += r.amount * w;
    else if (r.kind === "triggered" && a.trigger?.subject?.control !== "opp" && (verbs.includes("upkeep") || verbs.includes("end-step"))) {
      out.upkeep += r.amount * w;
      if (verbs.includes("end-step") && !verbs.includes("upkeep")) out.endStep = (out.endStep ?? 0) + r.amount * w;
    }
    else if (r.kind === "activated" && r.repeats !== "once") {
      const cost = activationCost(a.kind === "activated" ? a.cost : undefined, r.mana);
      out.activated = { mana: r.mana, amount: r.amount * w, delayed: r.delayed === true, ...(cost ? { cost } : {}) };
    }
  }
  return out.once > 0 || out.upkeep > 0 || out.activated ? out : null;
}

/** THE LANDS A LAND-FETCH PUTS INTO THE HAND (Cultivate, Kodama's Reach: "put one onto the battlefield tapped and the other into your hand"), read from the derived tags and not the printed text: the library `search` ability's count (read on a land-fetch only; the caller's classification says it is one), less the lands the same
 *  clause's `enters` events put onto the battlefield. `toZone` may be absent (stored rows often lack it) but never hand, graveyard or another destination; an `enters` with no `fromZone` counts. Zero unless the clause has both, because a search with no `enters` beside it is not known to split (the tags hold the FIRST destination only; see `Ability.toZone`). Counting only: the model moves no card for it. */
export function landToHandOf(dc: DeckCard): number {
  const abilities = dc.tags?.abilities ?? [];
  const a = abilities.find((x) => x.effect?.kind === "search" && x.effect.subject?.control !== "opp" && (x.toZone === undefined || x.toZone === "battlefield"));
  if (!a) return 0;
  const searched = a.count?.ceiling ?? a.count?.floor ?? 0;
  let entered = 0;
  for (const x of abilities) {
    if (x === a || x.clause !== a.clause) continue;
    // A clause that sends cards to the graveyard as well (Elemental Teachings) has no hand remainder.
    if (x.emits?.some((e) => /^enters-/.test(e.verb))) return 0;
    for (const e of x.emits ?? []) if (e.verb === "enters" && (e.subject?.fromZone === undefined || e.subject.fromZone === "library")) entered += x.count?.floor ?? 1;
  }
  return entered > 0 ? Math.max(0, searched - entered) : 0;
}

/** A CAST TUTOR'S SEARCH FILTER, or null: an on-cast `search` for a card of yours, priced by `ratesOf`
 *  like a draw. A land tutor is an accelerant already (`classifyAccelerant`) and never reaches here. */
function tutorFilter(dc: DeckCard): SubjectFilter | null {
  const abilities = dc.tags?.abilities ?? [];
  const a = abilities.find((x) => x.kind === "on-cast" && x.effect?.kind === "search" && x.effect.subject !== undefined && x.effect.subject.control !== "opp");
  // A SEARCH INTO THE GRAVEYARD IS NOT A TUTOR (Entomb, Buried Alive): the tags carry no destination,
  // so the printed text is asked.
  if (TO_GRAVEYARD.test(dc.card.oracleText ?? "")) return null;
  if (!a || !ratesOf({ ...dc, tags: { ...dc.tags!, abilities: [a] } }).some((r) => r.family === "search" && r.amount > 0 && !r.conditional)) return null;
  // What the filter says the CARD is; where it is and how it arrives are the search's own business.
  const { zone: _z, fromZone: _f, counter: _c, entersTapped: _t, self: _s, other: _o, prepared: _p, ...want } = a.effect!.subject!;
  return want as SubjectFilter;
}

/** WHICH OF THE SLOT-LEVEL ABILITIES THAT MOVE A CARD TO THE HAND A DECK CARD CARRIES, read by `simulate`'s own slot logic (spec D1 3.1 F2): a draw (never a land), a tutor (never a land, never an accelerant, which a land tutor is), whether it is an accelerant, and whether a land-fetch also puts a land into the hand (`landToHandOf`). `gateDeck` is the deck the gates are judged against, as in `simulate`. */
export function handMovers(dc: DeckCard, gateDeck: readonly DeckCard[], gates?: GateWeigher): { draw: boolean; tutor: boolean; accelerant: boolean; toHand: boolean } {
  if (countsAsLand(dc.card)) return { draw: false, tutor: false, accelerant: false, toHand: false };
  const accelerant = !!classifyAccelerant(dc, gateDeck, true, true);
  return { draw: drawOf(dc, gates) !== null, tutor: !accelerant && tutorFilter(dc) !== null, accelerant, toHand: fetchesLand(dc) && landToHandOf(dc) > 0 };
}

/** EVERYTHING `simulate` reads off a card's tags and text EXCEPT what moves a card to the hand (`drawOf`, `tutorFilter`, `landToHandOf`), as plain data: the accelerant, ritual, static fixer, tap bonus, landfall, mana output, colours, permanent, attack, and the characteristics a tutor's filter is tested against. F2's swap must leave
 *  it as it was (spec D1 3.1): a swap that moved any of it would measure that and not the draw. Compared as JSON. */
export function slotReadings(dc: DeckCard, gateDeck: readonly DeckCard[]): unknown {
  const isLand = countsAsLand(dc.card);
  return {
    accelerant: isLand ? null : classifyAccelerant(dc, gateDeck, true, true), ritual: isLand ? [] : ritualUnits(dc), ritualPerOpp: isLand ? 0 : opponentHandRitual(dc), fixer: staticFixer(dc), tapBonus: isLand ? null : tapBonusOf(dc) ?? null,
    landfall: isLand ? 0 : landfallOf(dc, gateDeck, true), output: manaOutput(dc, gateDeck, true), colours: colourMaskOf(dc, gateDeck, true, true), perm: permOf(dc), attack: attackOf(dc), fetches: fetchesLand(dc),
    targetOf: dc.tags ? characteristicsSubject(dc.tags, dc.card.name) : null,
  };
}

export interface SimulateOptions {
  /** Play each game on to this turn for its COMBAT only (`killTurns`), past `turns`, where nothing
   *  else is priced. Absent: no per-game combat. */
  combatTo?: number;
  /** Mulligan each game by `keepsHand` (default). `false` keeps every opening seven: the closed-form
   *  anchors (A1-A3) are hypergeometric with no mulligan, and they check the engine against that. */
  mulligan?: boolean;
  trials?: number;
  turns?: number;
  seed?: number;
  podSize?: number;
  /** THE ALTERNATIVE POLICY ARM, and the only knob in this module (C8). Mana the player keeps back
   *  before casting an accelerant — the owner's own decks hold up interaction, and rule 3's greedy
   *  spend never does. NOT A TUNING SURFACE: it exists to SIZE the policy error, and if that error
   *  rivals the ramp signal the point readout is withdrawn and an interval ships. */
  holdUp?: number;
  /** Cards to PRICE without shuffling in — a commander, which is not in the library (CR 903.6) and
   *  is still the one card a reader looks for by name. */
  alsoPrice?: readonly DeckCard[];
  /** HOW LIKELY EACH GATED DRAW IS TO HAPPEN IN THIS DECK (#1357 task 2): a gated draw is the amount times the weight, which is 0 for a readable condition the deck cannot meet and a fixed partial weight for one nothing can read. Absent: a
   *  non-trigger gated draw is left out and a triggered one counts in full, as before it existed. */
  gates?: GateWeigher;
  /** POOLING OFF, for the one test that has to disagree with it. Pooling is a claim about the model
   *  -- that a non-accelerant nonland reaches the trajectory ONLY through its pips -- and a claim
   *  nothing can contradict is not a claim. `goldfish.pooled.test.ts` runs both arms at high trial
   *  counts and holds them together, so the day someone gives such a card a second channel, that
   *  test goes red instead of the percentages going quietly wrong. */
  pooled?: boolean;
  /** FORCED-CONDITIONING MODE: place this card at a uniform position among the first
   *  `7 + forceTurn` library slots, so EVERY trial is a held-by-forceTurn trial for it, and count
   *  only its cells. Exact up to fetch advancement: a fetch removing a land ahead of the card can
   *  only pull it EARLIER, so {position <= 6+turn} is a sub-event of {drawn by turn} missing the
   *  ~0.1-0.3% of held trials where a later card was advanced in -- sized in the harness. */
  forceName?: string;
  forceTurn?: number;
  /** THE MANA-BASE FIT'S HOOKS (research/matcher/mana-base-fit.ts; #1169 task 3). All three are observation or a what-if arm and are OFF in every product call, so the
   *  trajectory (and the random stream) is the one it was. `observe` sees each priced turn after the turn's land, accelerants and draw; `landColours` makes every land (a fetch
   *  too) tap for exactly this colour mask; `landsUntapped` enters every land, and every land a spell fetches, untapped. */
  observe?: (view: TurnView) => void;
  landColours?: number;
  landsUntapped?: boolean;
  /** THE NO-OPPONENTS PRESET, as three independent opt-ins (rebuild unit 4.2, #1959; owner 2026-11-29; spec D1 P5, P14, P17, P18). Independent so each falsifier can isolate its own mechanism; the one place that
   *  turns all three on is `sim/entry.ts`. With none set, the random stream and every output are the frozen path's, byte for byte.
   *
   *  `castPlainSpells`: after rule 3b the profile casts plain spells -- a nonland that is not an accelerant, a fixer, a draw or a tutor -- as the SET with the most total mana value (owner 2026-12-05; `sim/plain-choice.ts`), each cost (colours included) payable
   *  from what the turn's sources have left, less the hold-up. An INSTANT OR SORCERY with an answer kind is never cast (`sim/held-answers.ts`); a permanent with one is cast as the permanent it is. Targets are ignored. The commander is
   *  not cast here (unit 4.5e). A cast card leaves the hand, and a cast permanent is a permanent the engine already reads (`perms`, `fielded`) and does nothing further. Turns pooling off: see `pooled`. */
  castPlainSpells?: boolean;
  /** The names of the protection spells (`sim/held-answers.ts`; D1 P6), required with `castPlainSpells`: held like an answer, and kept apart from the answers because the do-nothing series count them together but tell them apart. */
  protection?: ReadonlySet<string>;
  /** The names of the cards that carry an answer kind (`sim/held-answers.ts`'s `answerNames`), required with `castPlainSpells`. Only an instant or a sorcery among them is held; a permanent is cast as a permanent. */
  answers?: ReadonlySet<string>;
  /** Each {X} in a cost is priced, and cast, at X = 1. Off: an X cost is refused (`parseCost`), as the frozen path does. */
  xAsOne?: boolean;
  /** At cleanup the hand is cut to seven in the mulligan's bottoming order (`bottomingIndex`): a land when the hand holds five or more, else the costliest nonland. The commander is in the command zone and is never counted. Turns pooling off. */
  discardToSeven?: boolean;
  /** CARDS AVAILABLE PER TURN (rebuild unit 4.3, #1968; spec D1 3.1). COUNTING ONLY: no random number is drawn and nothing in the game changes, so with the option absent the result has neither field and every other output is byte for byte what it was.
   *  `"histogram"` fills `SimulateResult.cardsAvailable`; `"perGame"` fills it and `cardsAvailableGames` too. */
  cardsAvailable?: "histogram" | "perGame";
  /** DO-NOTHING TURNS (rebuild unit 4.4, #1971; spec D1 3.4). COUNTING ONLY, like `cardsAvailable`: no random number is drawn and nothing in the game changes, so with the option absent the result has none of its fields and every other output is byte for byte what it was.
   *  Needs `castPlainSpells` (it asks the turn's ledger what is payable). `"histogram"` fills `SimulateResult.doNothing`; `"perGame"` fills it and the per-game fields too. */
  doNothing?: "histogram" | "perGame";
  /** INTERACTION HELD WITH MANA UP (rebuild unit 4.5, #1975; spec D1 3.5). COUNTING ONLY, like `doNothing`: no random number is drawn and nothing in the game changes, so with the option absent the result has none of its fields and every other output is byte for byte what it was.
   *  Needs `castPlainSpells` (it asks the turn's ledger). `"histogram"` fills `SimulateResult.heldManaUp`; `"perGame"` fills it and `heldManaUpGames` too. */
  heldManaUp?: "histogram" | "perGame";
  /** LANDS IN HAND AGAINST CASTABLE SPELLS (rebuild unit 4.5c, #1979; spec D1 3.7). COUNTING ONLY, like `doNothing`: no random number is drawn and nothing in the game changes, so with the option absent the result has none of its fields and every other output is byte for byte what it was.
   *  Needs `castPlainSpells` (C(T) asks the turn's ledger, through the same `payableAtOpen` the do-nothing series read). `"histogram"` fills `SimulateResult.landsInHand`; `"perGame"` fills it and `landsInHandGames` too. */
  landsInHand?: "histogram" | "perGame";
  /** CARDS NEVER CASTABLE BY THE LAST PRICED TURN (rebuild unit 4.5c, #1979; spec D1 3.8). COUNTING ONLY, like `landsInHand`; the per-turn test is `byCardCastable`'s own (the cell it counts), so a held answer is priced like any card.
   *  Needs `castPlainSpells`. `"histogram"` fills `SimulateResult.neverCastable`; `"perGame"` fills it and `neverCastableGames` too. */
  neverCastable?: "histogram" | "perGame";
  /** FALSIFIER F1's HOOK (spec D1 3.1), off in every product call: every slot, the commanders included, has no draw and no tutor, so nothing but the draw step moves a card to the hand. */
  stripDraws?: boolean;
  /** THE UNREAD-SEMANTICS FALSIFIER'S HOOK (unit 4.5d, `sim-unread.ts`), off in every product call: under `castPlainSpells` an unread card is read as it was before the unit -- by its printed text and fields -- instead of as a vanilla card (`unreadVanilla`), so the instrument can pair a run with a run and name what the semantics moved. */
  unreadAsPrinted?: boolean;
}

/** WHAT THE MANA-BASE FIT READS OF ONE TURN OF ONE GAME. `hand` is the live array (cards the fit casts are its own business; the goldfish never casts a plain spell). */
export interface TurnView {
  trial: number;
  turn: number;
  /** A land was played this turn. */
  landDrop: boolean;
  /** The turn's draw step took a land. */
  drewLand: boolean;
  hand: readonly { name: string; manaValue: number; isLand: boolean; cost: Cost | null; accelerant?: unknown; draw?: unknown; fixer?: unknown }[];
  /** The command zone: priced cards that are not in the library. */
  commanders: readonly { name: string; manaValue: number; cost: Cost | null; accelerant?: unknown }[];
  /** THE COMMANDERS CAST FROM THE COMMAND ZONE THIS TURN (unit 4.5e), by name. The array is handed over EMPTY when the view is observed (before the plain step) and the plain step fills it later in the same turn, so an observer reads it after the trial; it exists only under `observe`, no product-path cost. */
  commandersCast: string[];
  /** What the board taps for this turn, and what is still unspent after the turn's accelerants and draw. */
  sources: readonly { mana: number; colors: number }[];
  made: number;
  pool: number;
  landsOnBoard: number;
  /** Lands that entered tapped this turn. */
  tappedNow: number;
  /** The names of the lands on the battlefield, in the order they were played (a land that entered tapped this turn is among them). */
  landNames: readonly string[];
  /** The lands among `sources`, each by name: the mana it taps for this turn and its colour mask (`colorMask`). A land that entered tapped, or makes none, is not here. */
  landSources: readonly { name: string; mana: number; colors: number }[];
}

export interface SimulateResult {
  trials: number;
  turns: number;
  /** Per turn (1-indexed into `[turn - 1]`), one entry per trial: the mana the board could TAP.
   *
   *  PRODUCTION, NOT WHAT IS LEFT AFTER THE POLICY SPENDS. Rule 3 casts accelerants greedily, so in
   *  a trial where mana went into a rock that same mana is not also available for a spell — which is
   *  exactly why §7 calls every output here a CEILING UNDER A MANA-MAXIMISING POLICY rather than an
   *  expectation. A player who wants to cast a spell simply does not cast the rock. */
  manaAt: number[][];
  /** Per turn, per trial: the share of the deck's NONLANDS whose mana value this trial could pay.
   *
   *  COMPUTED INSIDE THE TRIAL, which is the whole point — the original design glued "median mana
   *  that turn" to "share of nonlands at or under it", two medians from different distributions
   *  presented as one fact, and a reader multiplies them. Named `payableShareAt` and never
   *  `castableShare`: the model is colour-blind, and a field name is exactly where a banned word
   *  creeps back in. */
  payableShareAt: number[][];
  /** Per card, per turn: P(the board could pay this card's WHOLE cost, colours included) GIVEN THAT
   *  YOU HOLD IT. This one IS castability: the two axes `castability.ts` refuses to multiply are
   *  asked of the same board in the same trial, so the correlation between them is handled by
   *  construction. A card with an X cost reads 0 and is refused upstream.
   *
   *  CONDITIONAL, AND IT WAS NOT (T18b). The denominator was every trial, including the ~92% where
   *  the card was never drawn, so the figure answered "how often is this deck's turn-N board able to
   *  produce this cost" and was labelled as the card's own chance to be cast. It also read a board
   *  built by a land policy that was not trying to cast this card, because the card was not in hand
   *  to ask. Conditioning fixes both at once: `pickLand` sees the card's own pips exactly in the
   *  trials that now count. Measured on `Curse of Opulence`: 40.0% unconditional, 47.1% held.
   *
   *  THE DENOMINATOR IS SMALL AND `byCardHeld` CARRIES IT, because a singleton is in hand in roughly
   *  (6 + turn)/99 of trials. `castability.ts` refuses a card held fewer than `MIN_HELD_TRIALS` times
   *  rather than printing a percentage drawn from a hundred shuffles -- a gate this comment claimed
   *  from T18b onwards and which was only BUILT on 2026-09-04. Until then nothing read the
   *  denominator at all and `REPORT_TRIALS` was silently doing the guard's job.
   *
   *  UNDER POOLING THIS COUNT IS AN EFFECTIVE SAMPLE SIZE, not a trial count: a class of exchangeable
   *  cards contributes one sample per held MEMBER per trial, so it routinely exceeds `trials`. That is
   *  the point -- it is the denominator the printed ratio was actually computed over, which is exactly
   *  what the gate has to read. */
  byCardCastable: Map<string, number[]>;
  /** Per card, per turn: P(the board could tap at least that card's mana value by then), on the same
   *  held denominator. Still not "castable" — see the colour ceiling. */
  byCard: Map<string, number[]>;
  /** Per card, per turn: THE SAMPLES THAT COUNTED. The denominator behind the two maps above, and
   *  the only thing that says whether they are worth printing. A commander is priced from the command
   *  zone and is held in every trial.
   *
   *  IT IS A SAMPLE COUNT, NOT A TRIAL COUNT, and the difference is pooling. A trial contributes one
   *  sample per HELD MEMBER of the card's exchangeable class, so a card sharing its pip pattern with
   *  thirteen others routinely reads well above `trials`. Read it as "how much evidence stands behind
   *  this cell", which is what every consumer wants and what `MIN_HELD_TRIALS` gates on -- never as
   *  "how many games had this card in hand". With `pooled: false` the two readings coincide again. */
  byCardHeld: Map<string, number[]>;
  /** Per commander (`alsoPrice`), per turn: the share of trials whose mana THAT TURN, plus the
   *  rituals in hand chained cheapest-first, covered its mana value by then -- "Alania on turn 2".
   *  Colour-blind, and a one-turn burst: the rituals are not spent across turns. Nothing else reads
   *  rituals; `manaAt` and the castability maps are the board's own mana, unchanged. */
  fastStart: Map<string, number[]>;
  /** Per KIND of card, per turn: the mean number of that kind seen by then (kept hand plus draws,
   *  bottomed cards excluded) over its copies in the deck -- the per-card chance of having drawn it.
   *  `land`, `cheap` (a nonland costing 3 or less) and `dear` (the rest): the three kinds the keep
   *  rule tells apart. Without mulligans every kind reads `seen(t) / library`. */
  seenShare: Record<SeenKind, number[]>;
  /** Per trial, with `combatTo`: the first turn the game's own attacks have dealt 40 (one opponent)
   *  and 120 (the table, infect left out), Infinity if never by `combatTo`. Each game casts the
   *  creatures it holds -- and its commander -- cheapest first with the mana left after its
   *  accelerants, and attacks with all of them: no blocks, no summoning sickness, the expected
   *  curve's own rule (`pressure.ts`). Empty without `combatTo`. */
  killTurns: { one: number[]; table: number[] };
  /** PRESENT ONLY WITH `castPlainSpells`. Per turn (`[turn - 1]`), the distribution over games of the plain spells cast BY THAT TURN (cumulative): `[k]` is the number of games in which exactly k had been cast, so the row sums to
   *  `trials`, the last entry is the most any game had cast by then (its count is never zero) and P(at least k by T) is the tail sum over `trials`. JSON-safe. */
  plainCast?: number[][];
  /** PRESENT ONLY WITH `castPlainSpells` AND AN UNREAD CARD (`DeckCard.tags` null; rebuild unit 4.5d, spec D1 P16). `cards`: the name of every unread card of the deck and of the priced commanders, in code-unit order; each was played as a vanilla card. `landsByType`: those of them that are lands with a basic
   *  land type, which tapped for one mana of the colours of their types (CR 305.6); an unread land not named there makes no mana. The field is absent from a result with no unread card. */
  unread?: { cards: string[]; landsByType: string[] };
  /** PRESENT ONLY WITH `cardsAvailable`. Per priced turn (`[turn - 1]`), the distribution over games of the card COPIES that have reached the hand by the END of that turn (cumulative; a card cast, discarded at cleanup or put onto the battlefield still counts): the kept
   *  opening hand after its bottoming, the draw step, draw spells and engines, and tutored cards. The commander is never counted. `[k]` is the number of games with exactly k, so the row sums to `trials`. The end-step share of an engine's draw belongs to the turn it
   *  is an end step of, so it is counted at T although `discardToSeven` pays it at the top of T + 1; without that option the frozen path pays it with the next upkeep and it is counted when paid. JSON-safe. */
  cardsAvailable?: number[][];
  /** PRESENT ONLY WITH `cardsAvailable: "perGame"`. `[turn - 1][trial]`: the same quantity per game, for a paired comparison. */
  cardsAvailableGames?: number[][];
  /** PRESENT ONLY WITH `cardsAvailable: "perGame"`. Per trial: 1 when the game took the second mulligan and bottomed a card (its hand went to six), else 0 -- the `b` of falsifier F1, 7 + T - b. */
  cardsAvailableBottomed?: number[];
  /** PRESENT ONLY WITH `doNothing` (spec D1 3.4). Per priced turn (`[turn - 1]`), the GAMES in which the profile did nothing that turn -- cast no spell (accelerant, ritual, fixer, draw or tutor, plain, investment) and activated nothing the sim reads; tapping for mana is not an activation and the land drop is not a play -- in exactly one of three disjoint series.
   *  `nothingPayable` (a): after the land drop and before anything was cast, no card in hand (lands excluded), no commander and no activation was payable. `onlyHeldPayable` (b): something was payable and every payable thing was a held answer or protection. `residual` (c): the rest -- a policy gap (the commander payable and not cast was this series until unit 4.5e; the plain step now casts a payable commander, so `residualCommander` is 0 -- measured 0 of 16,620,000 game-turns), which `doNothingOther` names.
   *  `residualCommander` is the part of `residual` where the commander is the ONLY payable thing that is not held. PAYABLE is the whole cost, colours included, from the turn's untapped sources through the ledger, each thing read alone; a NON-held thing only from the mana the profile may spend (hold-up-2, owner 2026-11-29); a held thing per `HELD_PAYS_FROM_RESERVE`. JSON-safe. */
  doNothing?: { nothingPayable: number[]; onlyHeldPayable: number[]; residual: number[]; residualCommander: number[] };
  /** PRESENT ONLY WITH `doNothing: "perGame"`. `[turn - 1][trial]`: 0 = played (not a do-nothing turn), 1 = series (a), 2 = (b), 3 = (c). */
  doNothingGames?: number[][];
  /** PRESENT ONLY WITH `doNothing: "perGame"`. `[turn - 1][trial]`: 1 when anything at all was payable by the definition above (a card, the commander, an activation; a held card counts), else 0: the figure of 3.7's "P(any payable)" and of F3. */
  doNothingPayable?: number[][];
  /** PRESENT ONLY WITH `doNothing: "perGame"`. `[turn - 1][trial]`: what a HELD card was payable at the turn's open, alone (the same test as series (b)): bit 1 = an answer, bit 2 = protection, bits 4 and 8 the same on the untapped permanents alone (landfall mana floats and is gone by the end of the turn). Splits series (b) by kind for the identity of 3.5. */
  doNothingHeld?: number[][];
  /** PRESENT ONLY WITH `heldManaUp` (spec D1 3.5). Per priced turn (`[turn - 1]`), at the END of your own turn -- after every cast of the turn, in the hand the cleanup leaves (CR 514.1: the end-step draw first, then the cut to seven) -- over games:
   *  `answer` = games whose hand holds at least one ANSWER (an instant or sorcery in `answers`; a permanent in `answers` is cast as a permanent and is not held) whose whole cost, colours included, is payable from the mana still untapped; `answerCount[turn - 1][k]` = games with exactly k such answers, each priced alone (the shape of `plainCast`).
   *  `protection` and `protectionCount`: the same for protection, its own group (P6). PAYABLE is exact: the turn's own ledger (`turnPayable`) accepts the turn's actual paid steps, in order, with the card as one more step on the board as it stands; the reserve counts for it (`HELD_PAYS_FROM_RESERVE`); floating mana is gone (CR 106.4): ritual mana, an investment's refund and landfall mana pay nothing. Speed-blind and target-ignored. JSON-safe. */
  heldManaUp?: { answer: number[]; protection: number[]; answerCount: number[][]; protectionCount: number[][] };
  /** PRESENT ONLY WITH `heldManaUp: "perGame"`. `[turn - 1][trial]`: `answer` and `protection` the flags (0/1), `answerCount` and `protectionCount` the counts, `answerInHand` and `protectionInHand` the held cards of that kind in the end-of-turn hand whether payable or not (the identity: held with mana up implies in hand), `standingKept` (needs `doNothing`, else 0) bit 1 / bit 2: an answer / a protection card that was payable at the turn's open on standing mana is still in the hand after the cleanup (a do-nothing turn spent nothing, so it must then be counted: the identity of 3.5). */
  heldManaUpGames?: { answer: number[][]; protection: number[][]; answerCount: number[][]; protectionCount: number[][]; answerInHand: number[][]; protectionInHand: number[][]; standingKept: number[][] };
  /** PRESENT ONLY WITH `landsInHand` (spec D1 3.7). Per priced turn (`[turn - 1]`), counted AFTER the opening land drop and BEFORE anything is cast (under plain casting a turn whose drop was unused plays a land that reaches the hand later in the turn -- `lateDrop`, CR 305.1 -- and that land is on the board for the NEXT turn's count, not in this one's), over games: `lands[T][j]` the games with j lands in hand (a land a land-to-hand spell fetched is a real card of the hand, owner 2026-12-06); `castable[T][c]` the games with c payable cards -- nonland hand cards (a held card too, priced like any), plus each commander in the command zone -- by `payableAtOpen`, the SAME test series (a) of `doNothing` reads, so a ritual that is not payable alone and an activation are not cards of it; `joint[T][j][c]` both. JSON-safe. */
  landsInHand?: { lands: number[][]; castable: number[][]; joint: number[][][] };
  /** PRESENT ONLY WITH `landsInHand: "perGame"`. `[turn - 1][trial]`: `lands` and `castable` as above; `activations` the engine and investment activations `payableAtOpen` calls payable (they are not cards, so series (a) is `castable + activations = 0` and no play); and the conservation ledger of falsifier F2 at the same moment -- `seen` every land that has reached the hand (kept hand, draws, tutors, land-to-hand spells; a land put straight onto the battlefield, and a mulligan's bottomed card, never), `played` the land drops, `discarded` the lands the cleanup cut: seen = lands + played + discarded. */
  landsInHandGames?: { lands: number[][]; castable: number[][]; activations: number[][]; seen: number[][]; played: number[][]; discarded: number[][] };
  /** PRESENT ONLY WITH `neverCastable` (spec D1 3.8). Per priced card name (`names[i]`): `seen[i]` the games that saw it by the last priced turn, `never[i]` those in which `byCardCastable`'s cell was a hit on no turn from the one it was seen (a card with no cost is not counted: see `unpriced`). A commander is seen from the start. `perDeck[k]` the games that ended with exactly k distinct seen cards in that state. A card with NO COST has no mana cost and is cast only without paying it (suspend, cascade and the like: Ancestral Vision), which this sim does not model, so it is left out of all three and listed in `unpriced` by name: reading it as never castable would be a guess. JSON-safe. */
  neverCastable?: { names: string[]; seen: number[]; never: number[]; perDeck: number[]; unpriced: string[] };
  /** PRESENT ONLY WITH `neverCastable: "perGame"`. Per trial, the number of distinct seen cards that game ended never-payable (the `perDeck` value). */
  neverCastableGames?: number[];
  /** PRESENT ONLY WITH `doNothing: "perGame"`. Every do-nothing turn of series (c) in which something OTHER than the commander was payable and not held, a policy gap: the trial, the turn and the cards (an activation is `Name (activation)`). */
  doNothingOther?: { trial: number; turn: number; cards: string[] }[];
}

/** WHICH MANA A HELD CARD MAY BE PAID FROM (spec D1 3.4; owner ruling 2026-11-29, Q3 option A; confirmed by the owner 2026-12-05, "answers can use the reserve"): the reserve is held FOR a held answer or protection spell, so it is payable from every untapped source and the hold-up does not apply to it. A card that is not held is payable only from what the hold-up leaves.
 *  Flip to `false` to make a held card obey the hold-up as well. This is the one place the reading lives. */
export const HELD_PAYS_FROM_RESERVE = true;
/** A RITUAL IS NOT A PAYABLE THING BY ITSELF for the do-nothing series (owner 2026-12-05: a ritual is used only when its mana is used). Ritual mana is spent ONLY in the plain step (`castPlainSpells`); the accelerant, fixer, draw, tutor, engine and investment steps are paid from board mana alone (the commander in the command zone is a candidate of the plain step since unit 4.5e, so a ritual may pay for it there).
 *  So a ritual in hand makes a turn payable in exactly two ways: (1) it lets a PLAIN spell be cast -- then the turn is a play and the plain step has counted it; (2) its mana, added to the board's, would pay a non-held card that is NOT a plain spell (accelerant, fixer, draw, tutor), an activation or investment the sim reads, which the sim
 *  does not do: a policy gap (a separate issue), so the turn goes to the residual and `doNothingOther` names "Ritual -> card" ("A + B -> card" for a chain). A commander a ritual pays for is cast by the plain step (unit 4.5e): a play, not a gap.
 *  THE SEARCH MATCHES THE PLAIN STEP'S: every set of the net-gain rituals in hand (smallest first) and, through `orderedPayable`, every order of a set -- each ritual paid from the board and the mana the ones before it made, the target last against the board and all it made, the hold-up left as for any non-held card --
 *  which is how `burstFits` asks it of the commander and how the plain step prices several rituals. Rituals in hand are few, and the plain step's own subset enumeration has no other bound.
 *  A ritual that was CAST is a play and was payable alone, so `doNothingPayable` counts it payable on that turn. Set the flag to `false` to count every ritual in hand as payable alone (it then lands in the residual). */
export const RITUAL_NOT_PAYABLE_ALONE = true;

export type SeenKind = "land" | "cheap" | "dear";
/** Which `seenShare` a card reads. */
export const seenKind = (isLand: boolean, manaValue: number): SeenKind => isLand ? "land" : manaValue <= 3 ? "cheap" : "dear";

/** THE GATE ITS COLOURS WAIT ON and the colours before it (see `DeckSlot.colourGate`), or nothing. */
function colourGateFields(dc: DeckCard, deck: readonly DeckCard[]): { colourGate?: BoardGate; baseColors?: number } {
  const colourGate = colourGateOf(dc, deck, true);
  return colourGate ? { colourGate, baseColors: colourMaskOf(dc, deck, false, true) } : {};
}

/** A land a fetch SPELL put onto the battlefield: a land, and nothing the model knows more of (`lands` types it nothing either). */
// CEILING: not basic (a fetch may bring a basic; a gate that asks for a basic land under-claims it).
const FETCHED_LAND: Perm = { name: "", types: new Set(["land"]), subtypes: new Set(), land: true, manaValue: 0, basic: false, power: null };

/** Lands on the battlefield, as a conditional land reads them at the moment it would enter. */
// `basic`: the FRONT face's supertype, read once when the land enters -- the colour credit asks it every turn of every trial (#1213: per-turn
// it cost the two whole-simulation tests ~20%).
interface OnBoardLand { name: string; cond: LandCondition; enteredTurn: number; enteredTapped: boolean; typeLine: string; basic: boolean; output: ManaOutput; everyLandType: boolean; colors: number; baseColors?: number; colourGate?: BoardGate; fixer?: FixerMask }

function boardFor(lands: OnBoardLand[], pod: number): { lands: number; basics: number; types: Set<string>; opponents: number } {
  const types = new Set<string>();
  let basics = 0;
  for (const l of lands) {
    const line = l.typeLine.toLowerCase();
    for (const t of ["plains", "island", "swamp", "mountain", "forest"]) if (line.includes(t)) types.add(t);
    if (line.includes("basic")) basics++;
  }
  return { lands: lands.length, basics, types, opponents: opponents(pod) };
}

/** WHICH CARD LEAVES A HAND, in the mulligan's bottoming order (owner 2026-08-23; the second mulligan's London bottom, and from unit 4.2 the discard to seven at cleanup, owner 2026-11-29; CR 402.2, 514.1): a land when the hand
 *  holds five or more lands, else the costliest nonland, the first of equals. Never negative: an all-land hand under five does not occur, and index 0 is what the mulligan always took. */
export function bottomingIndex(hand: readonly { isLand: boolean; manaValue: number }[]): number {
  let out = hand.filter((c) => c.isLand).length >= 5 ? hand.findIndex((c) => c.isLand) : -1;
  if (out < 0) {
    for (let i = 0; i < hand.length; i++) {
      if (!hand[i]!.isLand && (out < 0 || hand[i]!.manaValue > hand[out]!.manaValue)) out = i;
    }
  }
  return Math.max(0, out);
}

/** THE KEEP RULE every simulated game plays (owner 2026-10-06): two to four lands AND a play by turn
 *  three -- a nonland costing three or less in hand, or a commander that costs three or less. */
export function keepsHand(lands: number, cheapestNonland: number, commanderMv = Infinity): boolean {
  return lands >= 2 && lands <= 4 && (cheapestNonland <= 3 || commanderMv <= 3);
}

/** AN UNREAD CARD (rebuild unit 4.5d, #1982; spec D1 P16): `DeckCard.tags` is null, so nothing says what the card does. */
export const isUnreadCard = (dc: DeckCard): boolean => dc.tags === null;

/** THE VANILLA READING OF AN UNREAD CARD, under `castPlainSpells` only. Several readers in this module take a fact straight off the printed text (`classifyLand`'s tapped clause, `manaOutput`'s bounce, `isEveryLandType`, `tapBonusOf`, `fetchMaskOf`, `fetchUntapsOf`, `investCost`,
 *  `ritualLine`'s additional-cost test, `tutorFilter`'s graveyard test, `gate.ts`'s initiative) or off a Scryfall field (`attackOf`'s infect keyword), and a card with no tags is one the engine has not read: whatever its text says, it is a plain spell for its printed cost. So the card the simulation reads
 *  has no text -- on the card or on its faces -- and no infect; its name, type line, cost, mana value, power and layout are the printed characteristics a vanilla card has. The sources that are tags (`manaLines`, `landFetch`, `abilities`, `staticFixer`) are null already.
 *  An unread LAND keeps the intrinsic ability its basic land types give it (CR 305.6): `colourSourceColours` reads them off the type line. */
export function unreadVanilla(dc: DeckCard): DeckCard {
  if (!isUnreadCard(dc)) return dc;
  const { producedMana: _p, ...card } = dc.card;
  return { ...dc, card: { ...card, oracleText: "", keywords: (card.keywords ?? []).filter((k) => k.toLowerCase() !== "infect"), ...(card.faces ? { faces: card.faces.map((f) => ({ ...f, oracleText: "" })) } : {}) } };
}

export function simulate(deckIn: readonly DeckCard[], opts: SimulateOptions = {}): SimulateResult {
  // `alsoPrice` cards are COSTED but never SHUFFLED IN. A commander is not in the library (CR 903.6)
  // and yet "can I cast my commander on turn six" is the one question a reader looks for by name.
  // They are excluded from `payableShareAt`, which is a share OF THE DECK.
  const trials = opts.trials ?? 20_000;
  const turns = opts.turns ?? 8;
  // UNDER `castPlainSpells` AN UNREAD CARD IS VANILLA (`unreadVanilla`; unit 4.5d): the deck and the commanders this call reads are the vanilla readings. The frozen path reads the cards as they came.
  const vanillaUnread = opts.castPlainSpells === true && opts.unreadAsPrinted !== true;
  const deck: readonly DeckCard[] = vanillaUnread ? deckIn.map(unreadVanilla) : deckIn;
  const alsoPrice: readonly DeckCard[] | undefined = vanillaUnread ? opts.alsoPrice?.map(unreadVanilla) : opts.alsoPrice;
  // THE DECK A GATE IS JUDGED AGAINST (owner 2026-10-13): the library AND the commander, which is a card of the deck (`gate.ts`).
  const gateDeck: readonly DeckCard[] = alsoPrice && alsoPrice.length > 0 ? [...deck, ...alsoPrice] : deck;
  const pod = opts.podSize ?? DEFAULT_POD_SIZE;
  const random = rng(opts.seed ?? 1);
  const holdUp = opts.holdUp ?? 0;

  // THE CHEAPEST NONLAND settles every mana-value restriction at once: mana that may be spent only at
  // value N or greater is worth its face in a deck holding nothing below N (roadmap O1).
  const cheapest = Math.min(Infinity, ...deck
    .filter((dc) => !countsAsLand(dc.card))
    .map((dc) => dc.card.manaValue ?? 0));
  // THE NO-OPPONENTS PRESET'S OPT-INS (rebuild unit 4.2): each defaults off, and off is the frozen path byte for byte.
  const castPlain = opts.castPlainSpells === true;
  const xAsOne = opts.xAsOne === true;
  const discardSeven = opts.discardToSeven === true;
  // THE ANSWER KINDS ARE THE CALLER'S, because the module that reads them (`sim/held-answers.ts`: the build roles and the interaction kinds) imports `build.ts`, whose report sorts use `localeCompare`, and the
  // entry's import graph is held free of that (`sim/transcendental.test.ts`, unit 4.1). Asking for plain-spell casting without them would cast every answer silently, so it is refused.
  if (castPlain && (opts.answers === undefined || opts.protection === undefined)) throw new Error("simulate: castPlainSpells needs `answers` and `protection`, the names of the cards with an answer kind and of the protection spells (sim/held-answers.ts)");
  const dnOn = opts.doNothing !== undefined;
  if (dnOn && !castPlain) throw new Error("simulate: doNothing needs castPlainSpells (it asks the turn's ledger what is payable)");
  const hmOn = opts.heldManaUp !== undefined;
  if (hmOn && !castPlain) throw new Error("simulate: heldManaUp needs castPlainSpells (it asks the turn's ledger what is payable)");
  const liOn = opts.landsInHand !== undefined;
  if (liOn && !castPlain) throw new Error("simulate: landsInHand needs castPlainSpells (it asks the turn's ledger what is payable)");
  const ncOn = opts.neverCastable !== undefined;
  if (ncOn && !castPlain) throw new Error("simulate: neverCastable needs castPlainSpells (it asks the turn's ledger what is payable)");
  const heldAnswers: ReadonlySet<string> = opts.answers ?? new Set<string>();
  const heldProtection: ReadonlySet<string> = opts.protection ?? new Set<string>();
  const slots: DeckSlot[] = deck.map((dc) => {
    const isLand = countsAsLand(dc.card);
    // A land-fetch SPELL searches the library too, so it fixes colours and thins by the same fact.
    const fetches = fetchesLand(dc);
    const tapBonus = isLand ? undefined : tapBonusOf(dc);
    const landfall = isLand ? 0 : landfallOf(dc, gateDeck, true);
    const ritual = isLand ? [] : ritualUnits(dc);
    // AN UNREAD LAND WITH NO BASIC LAND TYPE MAKES NO MANA (unit 4.5d): CR 305.6 gives the tap to a basic land type and the engine has read nothing else. It is still a land drop.
    const noMana = vanillaUnread && isLand && isUnreadCard(dc) && colourMaskOf(dc, gateDeck, true, true) === 0;
    const output = noMana ? { amount: 0 } : spendable(manaOutput(dc, gateDeck, true), cheapest);
    const oppRitual = isLand ? 0 : opponentHandRitual(dc);
    return {
      name: dc.card.name,
      manaValue: dc.card.manaValue ?? 0,
      typeLine: dc.card.typeLine ?? "",
      isLand,
      output,
      ...(castPlain && manaFloats(dc, gateDeck, true) ? { floats: true as const } : {}),
      everyLandType: isEveryLandType(dc.card.typeLine, dc.card.oracleText),
      colors: isLand && opts.landColours !== undefined ? opts.landColours : fetches ? fetchMaskOf(dc, deck) : colourMaskOf(dc, gateDeck, true, true),
      ...(!fetches && !(isLand && opts.landColours !== undefined) ? colourGateFields(dc, gateDeck) : {}),
      perm: permOf(dc),
      ...fixerOf(dc),
      fetches,
      fetchTapped: fetches && fetchTappedOf(dc) && opts.landsUntapped !== true,
      ...(fetches && /\bbasic\b/i.test(dc.card.oracleText ?? "") ? { fetchesBasic: true } : {}),
      ...(castPlain && fetches ? { fetchNames: new Set(fetchableLands(dc.card.oracleText ?? "", deck.map((d) => ({ typeLine: d.card.typeLine ?? "", name: d.card.name }))).map((x) => x.name)) } : {}),
      ...(tapBonus ? { tapBonus } : {}),
      ...(landfall > 0 ? { landfall } : {}),
      ...(fetches && fetchUntapsOf(dc) ? { fetchUntapsAt: FETCH_UNTAP_LANDS } : {}),
      ...(fetches && !isLand && opts.stripDraws !== true && landToHandOf(dc) > 0 ? { toHand: landToHandOf(dc) } : {}),
      // A SPLIT CARD'S JOINED COST IS NOT A COST ANYONE PAYS — see `split-cost.ts`. Identical to
      // `manaCost` for every other card, and `costKey` follows it so the memo cannot key two
      // different costs to one answer.
      cost: isLand ? null : parseCost(castableManaCost(dc.card), xAsOne),
      costKey: castableManaCost(dc.card) ?? "",
      ...(!isLand && castPlain && !(vanillaUnread && isUnreadCard(dc)) && (heldProtection.has(dc.card.name) || (heldAnswers.has(dc.card.name) && /\b(?:instant|sorcery)\b/i.test(frontTypeLine(dc.card.typeLine, dc.card.layout, dc.card.keywords))))
        // PROTECTION IS HELD WHATEVER ITS TYPE (D1 P6: never cast under this preset, equipment and auras included); an ANSWER only as an instant or a sorcery (owner 2026-11-29).
        ? { held: heldProtection.has(dc.card.name) && !heldAnswers.has(dc.card.name) ? "protection" as const : "answer" as const } : {}),
      ...(isLand ? { land: classifyLand(dc.card, dc.tags) } : { accelerant: classifyAccelerant(dc, gateDeck, true, true) }),
      ...(ritual.length > 0 ? { ritual } : {}),
      ...(oppRitual > 0 ? { ritualPerOppCard: oppRitual } : {}),
      ...(attackOf(dc) ? { attack: attackOf(dc)! } : {}),
      ...(!isLand && opts.stripDraws !== true && drawOf(dc, opts.gates) ? { draw: drawOf(dc, opts.gates)! } : {}),
    };
  });
  // WHAT EACH TUTOR MAY FIND, asked once per deck: the card's printed characteristics against the
  // search's filter -- the same test a tutor edge makes (`edges.ts`). A card with no tags is never
  // found, because nothing says what it is.
  const hierarchy = buildHierarchy(deck.map((dc) => dc.card.typeLine ?? ""));
  deck.forEach((dc, i) => {
    const want = opts.stripDraws === true || slots[i]!.isLand || slots[i]!.accelerant ? null : tutorFilter(dc);
    if (!want) return;
    slots[i]!.tutor = new Set(slots.filter((s, j) => j !== i && deck[j]!.tags !== null
      && subjectMatches(characteristicsSubject(deck[j]!.tags!, deck[j]!.card.name), want, hierarchy)));
  });
  const nonlands = slots.filter((s) => !s.isLand);
  // THE MARKING (unit 4.5d): under `castPlainSpells`, the names of the unread cards (the commanders too) and of the unread lands that were read by type line (they tap off their basic land types). Absent when no card is unread, so every earlier result is what it was. Code-unit order.
  const unreadCards = vanillaUnread ? [...new Set([...deck, ...(alsoPrice ?? [])].filter(isUnreadCard).map((dc) => dc.card.name))].sort() : [];
  const unreadMark = unreadCards.length === 0 ? undefined : {
    cards: unreadCards,
    landsByType: [...new Set(deck.filter((dc) => isUnreadCard(dc) && countsAsLand(dc.card) && colourMaskOf(dc, gateDeck, true, true) !== 0).map((dc) => dc.card.name))].sort(),
  };
  // AN EXTRA IS PRICED, AND IF IT MAKES MANA IT IS ALSO PLAYED. These rows used to be cost-only --
  // `accelerant: null`, `output: 1`, `colors: 0` -- which is why a mana-producing COMMANDER
  // contributed nothing to the board it is guaranteed to be on (roadmap O1). They now read the same
  // derived mana lines a library slot does; what stays different is `isExtra`, so the commander never
  // enters the `payableShare` denominator of a deck it is not in.
  const extras: DeckSlot[] = (alsoPrice ?? []).map((dc) => {
    const tapBonus = tapBonusOf(dc);
    const landfall = landfallOf(dc, gateDeck, true);
    const output = spendable(manaOutput(dc, gateDeck, true), cheapest);
    return {
      name: dc.card.name,
      manaValue: dc.card.manaValue ?? 0,
      typeLine: dc.card.typeLine ?? "",
      isLand: false,
      output,
      ...(castPlain && manaFloats(dc, gateDeck, true) ? { floats: true as const } : {}),
      everyLandType: false,
      colors: colourMaskOf(dc, gateDeck, true, true),
      ...colourGateFields(dc, gateDeck),
      perm: permOf(dc),
      fetches: false,
      cost: parseCost(castableManaCost(dc.card), xAsOne),
      costKey: castableManaCost(dc.card) ?? "",
      accelerant: classifyAccelerant(dc, gateDeck, true, true),
      ...(tapBonus ? { tapBonus } : {}),
      ...(landfall > 0 ? { landfall } : {}),
      // THE COMMANDER ATTACKS TOO: it is cast from the command zone like any creature it holds.
      ...(attackOf(dc) ? { attack: attackOf(dc)! } : {}),
      isExtra: true,
    };
  });
  const priced = [...nonlands, ...extras];
  // THE DECK'S COLOUR WEIGHT (owner 2026-12-06; used by a fetch's choice, under `castPlainSpells` only): per colour, the number of coloured pips across every nonland card's cost and the commander's (a hybrid pip counts for each of its colours), computed once per deck. A land's weight is the sum over its colours,
  // so a dual land of the two heaviest colours outweighs either basic.
  const colourWeight = Array<number>(COLORS.length).fill(0);
  for (const sl of priced) for (const pip of sl.cost?.pips ?? []) for (let i = 0; i < COLORS.length; i++) if ((pip & (1 << i)) !== 0) colourWeight[i]!++;
  const landWeight = (x: { colors: number }): number => colourWeight.reduce((n, w, i) => n + ((x.colors & (1 << i)) !== 0 ? w : 0), 0);
  // THE BOARD-COUNT GATES IN THIS DECK (owner 2026-10-13: timed turn by turn). The game counts the permanents it puts onto the battlefield -- the lands it plays, the rocks and dorks and
  // draw spells it casts, a fetched land -- and a source's gate holds on a turn when `need` of the permanents the gate names are out. WHAT THE MODEL DOES NOT CAST IS A PROXY: a drawn card
  // that is such a permanent (a Dragon for Mox Jasper, any creature for Leafkin Druid, an artifact for metalcraft) is 'cast' at the END of the first turn whose leftover mana (after the
  // accelerants and draws it did cast, less the hold-up) pays its mana value, cheapest first, and counts from the NEXT turn.
  // CEILING: the proxy spends nothing (the mana it 'pays' is not taken from the turn's production or from the next turn's, so two Dragons cost the pool one at a time but a Dragon
  // does not slow the rocks), it never dies (no removal, no opponent), it is not taken out of the hand (the land policy reads the hand's pips), and it counts a turn late so a
  // gate never feeds the mana that casts its own enabler. A permanent no gate in the deck names is never cast: it would only be spent against.
  const boardGates = [...new Map([...slots, ...extras].flatMap((x) => [x.output.gated?.gate, x.colourGate]).filter((g): g is BoardGate => g !== undefined).map((g) => [JSON.stringify(g), g] as const)).values()];
  const isProxy = (c: DeckSlot): boolean => c.perm !== null && !c.isLand && !c.accelerant && !c.draw && !c.tutor && !c.fixer && boardGates.some((g) => permCounts(g, c.perm!));
  // A PROBABILITY IS PER CARD, NOT PER COPY (roadmap N1). `byCardHits` keys on NAME, so a deck
  // running 30 Dragon's Approach accumulated 30 hits per trial-turn and printed 2,934%. The event
  // "this card is castable" is a property of the board and the COST, which every copy shares, so it
  // is counted on the first slot of each name and skipped on the rest. `affordable` below still
  // counts every copy, deliberately: that share really is 30 castable cards of 99.
  const seenName = new Set<string>();
  const countsForByCard = priced.map((s) => { const first = !seenName.has(s.name); seenName.add(s.name); return first; });

  // POOLED CONDITIONING. A non-accelerant nonland slot touches the trial trajectory in
  // exactly one place: its cost pips enter `demandPips` (the accelerant branch reads `a` first, the
  // land branches read `isLand`). So two such slots with the same pip multiset are EXCHANGEABLE --
  // swapping them maps shuffles bijectively and preserves the trajectory -- and the board law given
  // "held X by turn n" is identical for every member of the class. Every trial holding ANY member is
  // therefore a valid sample for EVERY member's conditional cell, weighted by how many members it
  // holds (linearity over members keeps the ratio exactly the per-member conditional probability).
  // Since every game mulligans, the keep rule reads one more thing -- whether a nonland costs 3 or
  // less -- so that joins the key below. An accelerant changes the board it is held in, so it stays
  // its own class; an extra (commander)
  // is held in every trial and stays its own class too.
  // CASTING AND DISCARD GIVE A NON-ACCELERANT NONLAND A SECOND CHANNEL (rebuild unit 4.2): its whole cost (a cast) and its mana value (a discard) decide when it leaves the hand, and so for how long its pips steer `pickLand`
  // and what `tutored` reads. Two cards with one pip multiset and one side of the cheap line are no longer exchangeable, so exactness is gone and pooling is OFF under either option, whatever `pooled` says
  // (`goldfish-plain.test.ts`, "pooling"). The gap itself was measured small -- at 100,000 trials on a two-colour deck with coloured rocks, no cell moved more than the unoptions' own 1.11pp noise -- so this is
  // a claim about what can be CLAIMED, not a bias seen. The cost is that per-card held samples are trials again, not members x trials.
  const pooled = castPlain || discardSeven ? false : opts.pooled ?? true;
  // A TUTOR READS MORE THAN PIPS (review, 2026-10-07): which tutors may find a card, its mana value
  // and its power all steer `tutored`, so with a tutor in the deck they join the class. A deck with
  // none keeps the key it had.
  const tutors = slots.filter((s) => s.tutor);
  const tutorKey = (s: DeckSlot): string => tutors.length === 0 ? ""
    : `:${s.manaValue}:${s.attack?.power ?? 0}:${tutors.map((t) => t.tutor!.has(s) ? 1 : 0).join("")}`;
  const classOf = priced.map((s, i) => !pooled
    ? `U:${i}`
    : s.isExtra
      ? `X:${s.name}`
      // A DRAW OR A TUTOR CHANGES THE GAME IT IS HELD IN, as an accelerant does: its own class.
      : s.accelerant || s.draw || s.tutor || s.fixer
        ? `A:${s.name}`
        // CHEAP OR NOT IS PART OF THE CLASS (review of the mulligan, 2026-10-06): the keep rule reads
        // "a nonland costing 3 or less", so a 2-drop and a 7-drop with the same pips change which
        // hands are KEPT, and are exchangeable only within their side of that line.
        : `P:${s.manaValue <= 3 ? "cheap" : "dear"}:${[...(s.cost?.pips ?? [])].sort((a, b) => a - b).join(",")}${tutorKey(s)}`);

  const manaAt: number[][] = Array.from({ length: turns }, () => [] as number[]);
  const kinds: SeenKind[] = ["land", "cheap", "dear"];
  const kindOf = (c: DeckSlot): SeenKind => seenKind(c.isLand, c.manaValue);
  const copies: Record<SeenKind, number> = { land: 0, cheap: 0, dear: 0 };
  for (const sl of slots) copies[kindOf(sl)]++;
  const seenSum: Record<SeenKind, number[]> = { land: Array(turns).fill(0), cheap: Array(turns).fill(0), dear: Array(turns).fill(0) };
  // Per priced turn, the histogram of plain spells cast by then (`SimulateResult.plainCast`): holes are zeros, filled in at the end.
  const plainRows: number[][] = Array.from({ length: turns }, () => [] as number[]);
  // Per priced turn, the histogram of cards available by its end (`SimulateResult.cardsAvailable`), and per game with "perGame".
  const availRows: number[][] = Array.from({ length: turns }, () => [] as number[]);
  const availGames: number[][] = Array.from({ length: turns }, () => [] as number[]);
  const availBottomed: number[] = [];
  // DO-NOTHING TURNS (`SimulateResult.doNothing`): the games per series and priced turn, the per-game codes with "perGame", and the memo of "is this one cost payable alone on this board" (a pure function of the board's content, kept across games).
  const dnRows = { a: Array<number>(turns).fill(0), b: Array<number>(turns).fill(0), c: Array<number>(turns).fill(0), cmd: Array<number>(turns).fill(0) };
  const dnGames: number[][] = Array.from({ length: turns }, () => [] as number[]);
  const dnPay: number[][] = Array.from({ length: turns }, () => [] as number[]);
  const dnOther: { trial: number; turn: number; cards: string[] }[] = [];
  const dnMemo = new Map<string, boolean>();
  const dnHeld: number[][] = Array.from({ length: turns }, () => [] as number[]);
  // INTERACTION HELD WITH MANA UP (`SimulateResult.heldManaUp`): the games per priced turn, the count histograms, the per-game values with "perGame", and the memo of "is this one cost payable after the turn's steps on this board".
  const hmRows = { answer: Array<number>(turns).fill(0), protection: Array<number>(turns).fill(0), answerCount: Array.from({ length: turns }, () => [] as number[]), protectionCount: Array.from({ length: turns }, () => [] as number[]) };
  const hmGames = { answer: [] as number[][], protection: [] as number[][], answerCount: [] as number[][], protectionCount: [] as number[][], answerInHand: [] as number[][], protectionInHand: [] as number[][], standingKept: [] as number[][] };
  for (const k of Object.keys(hmGames) as (keyof typeof hmGames)[]) for (let i = 0; i < turns; i++) hmGames[k].push([]);
  const hmMemo = new Map<string, boolean>();
  // LANDS IN HAND AGAINST CASTABLE SPELLS (`SimulateResult.landsInHand`): the histograms per priced turn, and per game with "perGame".
  const liLands: number[][] = Array.from({ length: turns }, () => [] as number[]);
  const liCast: number[][] = Array.from({ length: turns }, () => [] as number[]);
  const liJoint: number[][][] = Array.from({ length: turns }, () => [] as number[][]);
  const liGames = { lands: [] as number[][], castable: [] as number[][], activations: [] as number[][], seen: [] as number[][], played: [] as number[][], discarded: [] as number[][] };
  for (const k of Object.keys(liGames) as (keyof typeof liGames)[]) for (let i = 0; i < turns; i++) liGames[k].push([]);
  // CARDS NEVER CASTABLE (`SimulateResult.neverCastable`): per priced card name, the games that saw it and the games it was never payable in.
  const ncSeen = new Map<string, number>(), ncNever = new Map<string, number>();
  const ncPerDeck: number[] = [];
  const ncGames: number[] = [];
  const fights = opts.combatTo !== undefined && opts.forceName === undefined;
  const playTo = fights ? Math.max(turns, opts.combatTo!) : turns;
  const killTurns: { one: number[]; table: number[] } = { one: [], table: [] };
  // THE TURNS PAST `turns` DRAW FROM THEIR OWN STREAM: a fetch on turn 15 taking from the main one
  // shifted every later trial's shuffle, and moved priced numbers on 47 of 73 decks (caught by the
  // census). Those turns now cannot touch anything the priced turns read.
  const spill = rng((opts.seed ?? 1) + 0x5f3759df);
  const fastFirst = new Map<string, number[]>(extras.map((e) => [e.name, Array(turns).fill(0)]));
  const payableShareAt: number[][] = Array.from({ length: turns }, () => [] as number[]);
  const byCardHits = new Map<string, number[]>();
  const byCardCastHits = new Map<string, number[]>();
  const heldHits = new Map<string, number[]>();
  for (const s of priced) {
    if (!byCardHits.has(s.name)) byCardHits.set(s.name, Array(turns).fill(0));
    if (!byCardCastHits.has(s.name)) byCardCastHits.set(s.name, Array(turns).fill(0));
    if (!heldHits.has(s.name)) heldHits.set(s.name, Array(turns).fill(0));
  }

  const forceTurn = opts.forceTurn ?? 0;
  // FORCED MODE shuffles only the prefix a short trial can consume: 7 + turn draws, plus at most one
  // library removal per fetch SLOT in the deck (each fires once) -- an exact bound, so the partial
  // Fisher-Yates prefix is a uniform permutation prefix and never reads unshuffled tail.
  // Every draw a card can make by then counts too.
  const drawBound = slots.reduce((n, s) => n + (s.draw?.once ?? 0) + ((s.draw?.upkeep ?? 0) + (s.draw?.activated?.amount ?? 0)) * forceTurn, 0);
  // A TUTOR SEARCHES THE WHOLE LIBRARY, so a partly shuffled one would hand it the unshuffled tail in
  // deck order (review): with a tutor in the deck, forced mode shuffles it all.
  const prefixK = opts.forceName !== undefined && !slots.some((s) => s.tutor)
    ? Math.min(slots.length, 7 + forceTurn + slots.filter((s) => s.fetches).length + drawBound + 1)
    : slots.length;
  // THE CHEAPEST COMMANDER, for the keep rule's "a play by turn 3".
  const commanderMv = Math.min(Infinity, ...extras.map((e) => e.manaValue));
  const shuffled = (): DeckSlot[] => {
    const library = [...slots];
    if (prefixK >= library.length) {
      // Fisher-Yates against the seeded generator, so a run is reproducible card-for-card.
      for (let i = library.length - 1; i > 0; i--) {
        const j = Math.floor(random() * (i + 1));
        [library[i], library[j]] = [library[j], library[i]];
      }
    } else {
      for (let i = 0; i < prefixK; i++) {
        const j = i + Math.floor(random() * (library.length - i));
        [library[i], library[j]] = [library[j], library[i]];
      }
    }
    if (opts.forceName !== undefined) {
      // Conditioning by construction, IN EACH CANDIDATE SHUFFLE, so the keep decision sees the forced
      // card when it is in the seven (review: placing it after the keep skipped the selection a cheap
      // card makes). The other cards stay a uniform shuffle; moving it to a uniform slot among the
      // first 7+turn is the conditional law of "drawn by turn" for that shuffle.
      const at = library.findIndex((s) => s.name === opts.forceName);
      const target = Math.floor(random() * (7 + forceTurn));
      const [x] = library.splice(at, 1);
      library.splice(target, 0, x!);
    }
    return library;
  };
  const keeps = (h: readonly DeckSlot[]): boolean => keepsHand(
    h.filter((c) => c.isLand).length,
    Math.min(Infinity, ...h.filter((c) => !c.isLand).map((c) => c.manaValue)),
    commanderMv,
  );
  for (let t = 0; t < trials; t++) {
    // EVERY GAME MULLIGANS (owner 2026-10-06: "if we do not account for mulligans we are making our
    // goldfishing worse"): keep 2-4 lands and a play by turn 3 (`keepsHand`). The first mulligan is
    // FREE -- a fresh seven, nothing bottomed (CR 103.5c) -- the second goes to six, London-style:
    // bottom a land from five or more, else the dearest spell, and that six is kept whatever it holds
    // (`mulligan.ts`'s shape, owner 2026-08-23).
    let library = shuffled();
    let hand: DeckSlot[] = library.splice(0, 7);
    // 1 when this game took the second mulligan and bottomed a card (`cardsAvailableBottomed`).
    let bottomed = 0;
    if (opts.mulligan !== false && !keeps(hand)) {
      library = shuffled();
      hand = library.splice(0, 7);
      if (!keeps(hand)) {
        library = shuffled();
        hand = library.splice(0, 7);
        library.push(...hand.splice(bottomingIndex(hand), 1));
        bottomed = 1;
      }
    }
    // EVERY CARD THIS TRIAL HAS SEEN, and it never forgets one (T18b). "Still in hand" is the wrong
    // condition and it inverted the answer on exactly the cards a deck is happiest to draw: rule 3
    // casts accelerants greedily, so `Sol Ring` had already LEFT the hand by the time the cell below
    // was scored and read as held in 5 trials of 2,000 -- not 8% of them, which is what a singleton
    // in an opening seven actually is. A zero-mana rock read 0 and would have printed 0%.
    const drawn = new Set<string>();
    for (const c of hand) drawn.add(c.name);
    // Counted per COPY, not per name: forty Mountains share a name.
    const seenNow: Record<SeenKind, number> = { land: 0, cheap: 0, dear: 0 };
    for (const c of hand) seenNow[kindOf(c)]++;
    // Every copy that has reached the hand: the kept hand here, then each `take` (the commander in the hand for its mana is added after this line and never counted).
    let avail = hand.length;
    // The lands earlier fetches in this game sent to the hand (counting only): they never leave `library`, so the next fetch's bound must not count them again.
    let handLands = 0;
    // THE LAND LEDGER (`landsInHand`, falsifier F2): every land that has reached the hand (kept hand, draws, tutors, land-to-hand spells), the land drops, and the lands the cleanup cut. Counting only.
    let landsSeen = hand.filter((c) => c.isLand).length, landsPlayed = 0, landsDiscarded = 0;
    // The priced names `byCardCastable`'s cell has been a hit for in this game (`neverCastable`).
    const everPay = new Set<string>();
    if (opts.cardsAvailable === "perGame") availBottomed.push(bottomed);
    // A COMMANDER THAT MAKES MANA STARTS IN HAND, because the command zone is not the library: it is
    // available every game with no draw, which makes it the most reliable accelerant a deck has, and
    // rule 3 was never able to cast it (roadmap O1). 6 of the 71 decks have one and every one was
    // priced at zero. It is NOT shuffled in -- that would both dilute the draw and pretend it can be
    // drawn (CR 903.6, the rule `alsoPrice` already exists for) -- and it keeps its own priced row.
    for (const e of extras) if (e.accelerant) hand.push(e);
    const startedAt = new Set<string>();
    // The plain spells this game has cast so far (`castPlainSpells`).
    let plainCount = 0;
    // THE COMMANDERS CAST FROM THE COMMAND ZONE (unit 4.5e, `castPlainSpells` only): on the battlefield for the rest of the game, so they leave `liveCommanders`.
    const cmdCast = new Set<DeckSlot>();
    // THE GAME'S OWN BOARD, for the per-game combat. A creature cast here is MARKED, never taken out
    // of the hand: the land policy reads the hand's pips, so taking it out would move the mana.
    const fielded = new Set<DeckSlot>();
    let boardOne = 0, boardTable = 0, dealtOne = 0, dealtTable = 0;
    let oneAt = Infinity, tableAt = Infinity;
    // THE DRAW ENGINES ON THE BOARD and the turn each landed: an upkeep trigger fires from the next
    // turn, an activation from the next when it taps a creature (`delayed`).
    const engines: { slot: DeckSlot; turn: number }[] = [];
    const take = (c: DeckSlot): void => { hand.push(c); drawn.add(c.name); seenNow[kindOf(c)]++; avail++; if (c.isLand) landsSeen++; };
    // A FRACTIONAL DRAW (a gated draw at its weight, `drawOf`) is carried across the game and paid out as the whole cards it adds up to. The carry STARTS at a stratified offset, (t + 0.5) / trials, so a lone
    // 0.5 draw pays in exactly the half of the games whose offset reaches it and the expectation over the trials is exact (owner ruling 2026-10-27). No random number is spent, and a whole draw leaves the carry at its
    // offset (floor(offset + n) = n for an offset below 1), so a deck with no gated draw plays byte for byte as before.
    let drawCarry = (t + 0.5) / trials;
    let hmPredicted: DeckSlot[] | null = null;
    const drawCards = (n: number): void => {
      drawCarry += n;
      const whole = Math.floor(drawCarry + 1e-9);
      drawCarry -= whole;
      for (let k = 0; k < whole && library.length > 0; k++) take(library.shift()!);
    };
    const lands: OnBoardLand[] = [];
    // THE PERMANENTS ON THE BATTLEFIELD, as a board-count gate reads them (see `boardGates`), and the proxies already counted in them.
    const perms: Perm[] = [];
    const proxied = new Set<DeckSlot>();
    // the turn each landed, the last turn it pays (a walker's minus ability runs out), what it taps for, and in which colours; a source with a board-count gate carries its
    // output and is priced again every turn (`out`), the colours it has before the gate in `baseColors`
    type Mana = { name?: string; floats?: true; turn: number; until?: number; mana: number; colors: number; out?: ManaOutput; baseColors?: number; colourGate?: BoardGate; paid?: number; readyFrom?: number };
    const rocks: Mana[] = [];
    const dorks: Mana[] = [];
    // A PER-SOURCE BONUS, kept beside the sources rather than among them: it makes OTHER permanents
    // produce more, so it has no mana of its own to add (roadmap O2).
    const bonuses: { turn: number; need: TapBonus; colors: number }[] = [];
    // Landfall mana is per EVENT, not per turn: it pays for each land that entered THIS turn, which
    // is the land drop and anything a fetch put down beside it.
    const landfalls: { turn: number; mana: number; colors: number }[] = [];
    // STATIC COLOUR FIXERS ON THE BATTLEFIELD, nonland (a land fixer rides on its `OnBoardLand`) (#1115).
    const statics: { turn: number; fixer: FixerMask }[] = [];

    for (let turn = 1; turn <= playTo; turn++) {
      // CLEANUP OF THE TURN BEFORE (owner 2026-11-29; CR 402.2, 514.1): cut to seven in the mulligan's bottoming order. It is read here, at the top of the next turn, because everything else the previous turn read
      // (its fast start, its castability) was taken before its cleanup. A commander in `hand` for its mana is in the command zone, not the hand.
      // THE END STEP COMES FIRST (CR 513, then 514.1): the end-step share of an engine's draw lands before the discard, the upkeep share after the draw step. Only under the option: the frozen path draws both after the draw step.
      if (discardSeven && turn > 1) {
        for (const e of engines) if (e.turn < turn && e.slot.draw!.endStep) drawCards(e.slot.draw!.endStep);
        const real = hand.filter((c) => c.isExtra !== true);
        while (real.length > 7) { const out = real.splice(bottomingIndex(real), 1)[0]!; hand.splice(hand.indexOf(out), 1); if (out.isLand) landsDiscarded++; }
        // TEST HOOK: the hand `heldManaUp` counted at the end of the last turn is the hand this cleanup has just made.
        if (hmPredicted) {
          const now = hand.filter((c) => c.isExtra !== true);
          if (now.length !== hmPredicted.length || now.some((c, i) => c !== hmPredicted![i])) throw new Error(`goldfish: heldManaUp counted ${hmPredicted.map((c) => c.name).join(", ")} but the cleanup left ${now.map((c) => c.name).join(", ")}`);
          hmPredicted = null;
          heldUpCheck.cleanups++;
        }
      }
      // Rule 1: one card per turn, INCLUDING turn 1. On the play there is no turn-1 draw; modelling
      // the draw is the flattering direction by one card and is stated rather than hidden.
      const drewLand = library[0]?.isLand === true;
      drawCards(1);
      // An end-step draw lands before the next turn's decisions, so it is read here with the upkeep's.
      for (const e of engines) if (e.turn < turn) drawCards(discardSeven ? e.slot.draw!.upkeep - (e.slot.draw!.endStep ?? 0) : e.slot.draw!.upkeep);
      if (turn <= turns) for (const k of kinds) seenSum[k][turn - 1] += seenNow[k];

      // Rule 2: one land per turn, preferring whichever enters UNTAPPED given the board right now —
      // and never a land whose own gate is unmet, because that is not a land drop, it is a blank.
      // TEMPLE OF THE FALSE GOD IS PLAYED AS YOUR FIFTH LAND (owner, 2026-08-25) and no earlier: it
      // taps for nothing under five lands, so playing it turn one costs a whole turn of mana. The
      // gate counts the land itself, hence `lands.length + 1`.
      // GREEDY AND OCCASIONALLY WRONG BEYOND THAT — a player with spare mana banks the untapped land
      // and plays the tapped one first. Direction pessimistic, and small.
      // THE COLOURS A SOURCE MAKES WITH THE BOARD AS IT STANDS: a gated source (Thornspire Verge's green) makes its gated colours only once its gate holds, and the player choosing a land
      // knows it -- a land whose colour is not yet there is not the colour it was credited for.
      const nowColors = (x: { colors: number; baseColors?: number; colourGate?: BoardGate }): number => (x.colourGate && x.baseColors !== undefined && !holds(x.colourGate, perms) ? x.baseColors : x.colors);
      const costOf = (mv: number, cost: Cost | null | undefined): Cost => cost ?? { total: mv, pips: [] };
      // WHAT THE PLAYER NEEDS NOW, for a fetch's choice (owner 2026-12-06): the pips of everything available to them -- the nonland cards in hand (a commander in the hand for its mana among them), the commander in the command zone, and the activations the sim prices (an engine's, an investment's),
      // costed as `payableAtOpen` costs them.
      // THE ONE ANSWER TO "WHAT CAN THE PLAYER USE NOW", read by `payableAtOpen` and `needPips` alike so the two cannot drift: the commanders still to cast (an accelerant commander that left the hand is on the battlefield, cast), and the priced activations
      // that can be paid this turn -- an engine's (a delayed one only from the turn after it came), and an investment's (not before its source's turn, and a tapping put not by a dork cast this turn).
      const liveCommanders = (): DeckSlot[] => extras.filter((e) => !(e.accelerant && !hand.includes(e)) && !cmdCast.has(e));
      const liveActivations = (): { label: string; cost: Cost }[] => {
        const out: { label: string; cost: Cost }[] = [];
        for (const e of engines) {
          const act = e.slot.draw!.activated;
          if (act !== undefined && (!act.delayed || e.turn < turn)) out.push({ label: `${e.slot.name} (activation)`, cost: costOf(act.mana, act.cost) });
        }
        for (const r of [...rocks, ...dorks]) {
          const inv = r.out?.estimated?.invest;
          if (!inv || r.paid === undefined || r.paid >= inv.activations || r.turn > turn) continue;
          if (inv.taps && r.turn >= turn && dorks.includes(r)) continue;
          out.push({ label: "an investment (activation)", cost: costOf(inv.mana, r.out!.estimated!.investCost) });
        }
        return out;
      };
      const needPips = (): number[] => {
        const out: number[] = [];
        for (const c of hand) if (!c.isLand && c.cost) out.push(...c.cost.pips);
        for (const e of liveCommanders()) if (!hand.includes(e) && e.cost) out.push(...e.cost.pips);
        for (const x of liveActivations()) out.push(...x.cost.pips);
        return out;
      };
      // THE CHOICE OF A FETCH (owner rulings 2026-12-06): see the comment where a fetch spell is cast. The pool is the library's lands the fetch's text can find; the hand lands (a split fetch) are chosen first, then the battlefield land; a pool of one gives the battlefield land
      // and nothing to the hand. An exact tie is broken uniformly at random (the pool rotated by a random offset). Nothing is removed from the library here.
      const chooseFetched = (names: ReadonlySet<string>, nToHand: number): { bf: DeckSlot | undefined; hand: DeckSlot[] } => {
        const pool0 = library.filter((x) => x.isLand && names.has(x.name));
        const rot = pool0.length > 0 ? Math.floor((turn > turns ? spill : random)() * pool0.length) : 0;
        const cands = [...pool0.slice(rot), ...pool0.slice(0, rot)];
        let bc = 0;
        for (const l of lands) bc |= nowColors(l);
        const demand = needPips();
        const choose = (): DeckSlot => { const j = pickLand(cands.map((x) => ({ colors: x.colors })), bc, demand, cands.map(landWeight)); const [x] = cands.splice(j, 1); bc |= x!.colors; return x!; };
        const toHand: DeckSlot[] = [];
        for (let k = 0; k < Math.min(nToHand, Math.max(0, cands.length - 1)); k++) toHand.push(choose());
        return { bf: cands.length > 0 ? choose() : undefined, hand: toHand };
      };
      let landDropped = false;
      const dropLand = (): boolean => {
        const board = boardFor(lands, pod);
        const blank = (c: DeckSlot): boolean =>
          c.output.needsLands !== undefined && lands.length + 1 < c.output.needsLands;
        const live = (c: DeckSlot): boolean => c.isLand && !blank(c);
        // COLOUR IS ASKED OF THE HAND BEFORE THE SHUFFLE IS. Among the lands that enter untapped and
        // whose own gate is met, the one that covers the most colours the hand wants and the board
        // cannot make wins; ties keep hand order, so a deck with no colour tension is unchanged.
        const untappedIdx: number[] = [];
        for (let i = 0; i < hand.length; i++) {
          if (live(hand[i]) && hand[i].land !== undefined && (opts.landsUntapped === true || !entersTapped(hand[i].land!, board))) untappedIdx.push(i);
        }
        let boardColors = 0;
        for (const l of lands) boardColors |= nowColors(l);
        const demandPips: number[] = [];
        for (const c of hand) if (!c.isLand && c.cost) demandPips.push(...c.cost.pips);
        const idx = [
          untappedIdx.length > 0
            ? untappedIdx[pickLand(untappedIdx.map((i) => ({ colors: nowColors(hand[i]!) })), boardColors, demandPips)]
            : -1,
          hand.findIndex(live),
          hand.findIndex((c) => c.isLand),
        ].find((i) => i >= 0) ?? -1;
        if (idx >= 0) {
          const played = hand.splice(idx, 1)[0];
          landsPlayed++;
          // A LAND THAT IS ITSELF THE FETCH, under plain casting (owner ruling 2026-12-06, extended to the fetchland the same day): it is sacrificed and what stands there is a REAL card chosen from the pool ITS text can find
          // (`fetchNames`), by need now and then the deck's colour weight, as a fetch spell chooses (`chooseFetched`). It enters with its own colours, type line and basic-ness, and the fetchland's own tapped entry.
          // AN EMPTY POOL FINDS NOTHING: CR 701.23b -- a search for a quality may come up with nothing -- and the sacrifice is part of the cost, so the fetchland still goes to the graveyard and no land enters; the land drop is used all the same.
          if (castPlain && played.fetches && played.fetchNames !== undefined) {
            const f = chooseFetched(played.fetchNames, 0).bf;
            if (f !== undefined) {
              library.splice(library.indexOf(f), 1);
              lands.push({
                name: f.name,
                cond: f.land ?? { template: "none", subtypes: [], bounces: false },
                enteredTurn: turn,
                // THE FETCHED CARD'S OWN ENTRY COUNTS TOO: a tapped fetch taps it, and a land that says it enters tapped (a Triome) enters tapped whatever fetched it, on the board as it stands (the fetchland is sacrificed, so it is not on it).
                enteredTapped: (played.fetchTapped === true && !(played.fetchUntapsAt !== undefined && board.lands >= played.fetchUntapsAt)) || (opts.landsUntapped !== true && f.land !== undefined && entersTapped(f.land, board)),
                typeLine: f.typeLine,
                basic: /\bbasic\b/i.test(f.typeLine.split(" // ")[0]!.split(/\s[—–-]\s/)[0]!),
                output: f.output,
                everyLandType: f.everyLandType,
                colors: f.colors,
                baseColors: f.baseColors,
                colourGate: f.colourGate,
                fixer: f.fixer,
              });
              perms.push(f.perm ?? FETCHED_LAND);
            }
            return true;
          }
          lands.push({
            name: played.name,
            cond: played.land!,
            enteredTurn: turn,
            // WHAT IS STANDING THERE IS THE FETCHED LAND, so its tapped state is the one that counts --
            // the fetch itself is sacrificed. Fabled Passage untaps it at four lands, which is measured
            // against the board BEFORE this drop, hence three (roadmap N12).
            enteredTapped: played.fetches
              ? played.fetchTapped === true
                && !(played.fetchUntapsAt !== undefined && board.lands >= played.fetchUntapsAt)
              : opts.landsUntapped !== true && entersTapped(played.land!, board),
            typeLine: played.typeLine,
            basic: /\bbasic\b/i.test(played.typeLine.split(" // ")[0]!.split(/\s[—–-]\s/)[0]!),
            output: played.output,
            everyLandType: played.everyLandType,
            colors: played.colors,
            baseColors: played.baseColors,
            colourGate: played.colourGate,
            fixer: played.fixer,
          });
          if (played.perm) perms.push(played.perm);
          // A FETCHLAND TAKES ITS LAND OUT OF THE DECK (owner, 2026-08-25). Board +1 land, library -1
          // land, which is what cracking one actually does -- the fetch itself taps for nothing and
          // the land it finds is what is standing there.
          if (played.fetches) {
            takeRandomLand(library, turn > turns ? spill : random);
          }
        }
        return idx >= 0;
      };
      const firstDrop = dropLand();
      landDropped = firstDrop;
      // A land contributes unless it entered TAPPED this very turn. A rock pays the turn it lands
      // (CR 302.6); a dork waits one.
      // `meta` (the ledger, `castPlainSpells` only) is filled parallel to the result: the physical source each entry is the tap of (`key`, stable across a turn's boards), and for a tap bonus the entry it is a bonus of
      // (`bonusFor`), for mana a trigger added (landfall) `triggered`, which a tap bonus does not see.
      const untappedSources = (meta?: SourceMeta[]): { mana: number; colors: number }[] => {
        const out: { mana: number; colors: number }[] = [];
        // Tracked so a per-source bonus can count what it actually reads: a creature bonus pays for
        // dorks and not for lands, a colourless one for anything that taps for {C}.
        const isCreature: boolean[] = [];
        // ...and the land a source is, for a bonus that reads a land type (Nissa, Who Shakes the World: Forests). CEILING: a fetched land is typed nothing.
        const landAt: (OnBoardLand | undefined)[] = [];
        const push = (mana: number, colors: number, creature: boolean, land: OnBoardLand | undefined, key: string): void => { out.push({ mana, colors }); isCreature.push(creature); landAt.push(land); meta?.push({ key }); };
        // A STATIC FIXER (Chromatic Lantern, Prismatic Omen, Urborg, Chromatic Orrery) makes every source it
        // covers tap for its colours, from the turn AFTER it is cast (the audit's `manaValue < turn` clock) or
        // the turn its land taps. CEILING: a land with no mana ability of its own (a fetch) gains none.
        let fixLands = 0, fixAll = 0, fixBasics = 0;
        const fixes = (f: FixerMask): void => { if (f.covers === "all-mana") fixAll |= f.mask; else if (f.covers === "basics") fixBasics |= f.mask; else fixLands |= f.mask; };
        for (const t of statics) if (t.turn < turn) fixes(t.fixer);
        for (const l of lands) if (l.fixer && !(l.enteredTapped && l.enteredTurn === turn)) fixes(l.fixer);
        fixLands |= fixAll;
        fixBasics |= fixLands;
        for (let li = 0; li < lands.length; li++) {
          const l = lands[li]!;
          if (l.enteredTapped && l.enteredTurn === turn) continue;
          const m = produced(l.output, lands, perms, turn, l.enteredTurn, landDropped);
          if (m > 0) push(m, (l.colourGate && l.baseColors !== undefined && !holds(l.colourGate, perms) ? l.baseColors : l.colors) | (l.basic ? fixBasics : fixLands), false, l, `l${li}`);
        }
        const now = (r: Mana): { mana: number; colors: number } => ({
          mana: r.out ? produced(r.out, lands, perms, turn, r.turn, landDropped, r.readyFrom) : r.mana,
          colors: r.colourGate && r.baseColors !== undefined && !holds(r.colourGate, perms) ? r.baseColors : r.colors,
        });
        rocks.forEach((r, ri) => { if (r.turn <= turn && (r.until === undefined || turn <= r.until)) { const x = now(r); if (x.mana > 0) push(x.mana, x.colors | fixAll, false, undefined, `r${ri}`); } });
        dorks.forEach((d, di) => { if (d.turn < turn && (d.until === undefined || turn <= d.until)) { const x = now(d); if (x.mana > 0) push(x.mana, x.colors | fixAll, true, undefined, `d${di}`); } });
        // A TAP-REPLACEMENT PAYS PER SOURCE, NOT PER MANA: Forsaken Monument adds one {C} for every
        // permanent TAPPED for {C}, so a source making two mana off one tap is still one trigger.
        // Counted after the sources exist and never against another bonus, which is what keeps two
        // Monuments from reading each other.
        // PER LAND ENTERING THIS TURN -- the drop plus whatever a fetch found.
        const entered = lands.filter((l) => l.enteredTurn === turn).length;
        landfalls.forEach((f, fi) => {
          if (f.turn > turn || entered === 0) return;
          // THE LEDGER KEEPS ONE ENTRY PER LAND THAT ENTERED (a fetched land's trigger comes after the spell that fetched it, so it is on the boards after it and not before); the total is the same.
          if (meta) lands.forEach((l, li) => { if (l.enteredTurn === turn) { out.push({ mana: f.mana, colors: f.colors }); meta.push({ key: `f${fi}:${li}`, triggered: true }); } });
          else out.push({ mana: f.mana * entered, colors: f.colors });
        });
        const base = out.length;
        for (const b of bonuses) {
          if (b.turn > turn) continue;
          let n = 0;
          for (let i = 0; i < base; i++) {
            const hit = b.need === "creature" ? isCreature[i]
              : b.need.startsWith("land:") ? landAt[i] !== undefined && (landAt[i]!.everyLandType || landAt[i]!.typeLine.toLowerCase().includes(b.need.slice(5)))
              : (out[i].colors & COLORLESS) !== 0;
            if (hit) n++;
          }
          if (meta) {
            // ONE ENTRY PER HIT SOURCE, a bonus OF that source: it is made by tapping it, and only while this bonus is on the board (`turnPayable`). Mana a trigger added is not a tap, so it is never hit.
            for (let i = 0; i < base; i++) {
              if (meta[i]!.triggered) continue;
              const hit = b.need === "creature" ? isCreature[i]
                : b.need.startsWith("land:") ? landAt[i] !== undefined && (landAt[i]!.everyLandType || landAt[i]!.typeLine.toLowerCase().includes(b.need.slice(5)))
                : (out[i]!.colors & COLORLESS) !== 0;
              if (!hit) continue;
              out.push({ mana: 1, colors: b.colors });
              meta.push({ key: `${meta[i]!.key}+b`, bonusFor: i, ifColourless: b.need === "colorless" });
            }
          } else if (n > 0) out.push({ mana: n, colors: b.colors });
        }
        return out;
      };
      const production = (): number => untappedSources().reduce((n: number, x) => n + x.mana, 0);

      // Rule 3: spend on accelerants, cheapest first, greedily. THIS RULE DOES NEARLY ALL THE WORK,
      // and it is what makes every output a ceiling: the owner's own decks hold mana up for
      // interaction, and this one never does.
      //
      // THE TIE-BREAK AT EQUAL MANA VALUE IS HAND ORDER, i.e. the shuffle (roadmap N18). A rock and a
      // dork both costing two produce different boards -- the rock pays the turn it lands per
      // CR 302.6, the dork waits -- so which one goes first is a POLICY choice, and in a module whose
      // whole thesis is that the policy IS the model it is stated rather than left implicit. It is
      // not a defect: the order is uniformly random across trials, so it averages rather than biases,
      // and preferring the rock would be a THIRD policy arm, not a fix.
      let pool = production();
      // THE PLAYS OF THIS TURN (`doNothing`): every spell cast and every activation the sim reads, counted where it is made.
      let plays = 0;
      // What the draw step spent this turn, which a commander's own burst below does not give up.
      let drawSpent = 0;
      // THE TURN'S LEDGER (`castPlainSpells`; owner ruling 2026-12-05). Under the options every payment of the turn -- accelerants, fixers, draw and tutor casts, investments, engine activations, plain spells -- is one
      // step of ONE exact, time-ordered matching (`ledgerPayable`): a cost may use only mana that existed when it was paid, and its colours, and the hold-up, are asked of the same sources as everything before it.
      // The colour-blind `pool` gate stays on the frozen path only (`canAfford` below); `pool` is still kept, for what reads it after (the burst, the proxies, the combat).
      // EVERY STEP IS PAID AGAINST THE BOARD AS IT STOOD THEN: `paid` takes the board's snapshot at the moment the payment is made (before the card it pays for enters), and `canAfford` asks `turnPayable` whether the steps so far,
      // this one against the board as it stands, and the hold-up could all be paid. A source the board did not have at a step cannot pay it; a gate counts the permanents there were; a bonus counts if it was out.
      const ledgerSteps: PayStep[] = [];
      // Mana the turn's own payments added that is not a tap (an investment's refund), as one-shot sources born with the payment.
      const refunds: PaySource[] = [];
      // Mana a RITUAL cast this turn added (owner 2026-12-05): one source per mana, born with the ritual's payment, usable by every payment after it. Temporary: it is not on the hold-up's board, for it is gone by the time the turn ends.
      const temps: PaySource[] = [];
      // MANA THAT FLOATS rather than waits on an untapped permanent (CR 106.4: the pool empties at the end of each step and phase), each kind and why: a ritual's mana (`temps`, spent in the step it was made); an investment's refund (`refunds`, the same); a landfall trigger's mana (`f<n>:<n>`, made when a land entered this turn);
      // a planeswalker's loyalty ability (main phase only, CR 606.3) and a phase trigger's mana (made at the beginning of a main phase, upkeep or end step and empty at its end), both marked `floats` (`manaFloats`). Every other source of `untappedSources` is a permanent that taps at instant speed (a land, a rock, a dork, a tap bonus riding on one) and stays untapped through the turn's end.
      // CHECKED, NOT FLOATING OR NOT READ: `ManaLine.timing` is read by no matcher code; `restriction`, an unread line, `cost.sacrificeSelf` and a resource-paid cost are refused by `playableLines`; a `trigger` line is accepted only as landfall, a phase trigger or a tap-replacement (`tapped-for-mana`, made with the tap); a `gate` is a board condition, not a timing.
      const isFloating = (x: PaySource): boolean => temps.includes(x) || refunds.includes(x) || /^f\d+:\d+$/.test(x.key) || (/^[rd]\d+$/.test(x.key) && (x.key[0] === "r" ? rocks : dorks)[Number(x.key.slice(1))]?.floats === true);
      let boardSig = "";
      let boardMemo: PaySource[] = [];
      const sigNow = (): string => `${lands.length},${rocks.length},${dorks.length},${bonuses.length},${landfalls.length},${statics.length},${perms.length},${refunds.length},${temps.length}`;
      const buildBoard = (): PaySource[] => {
        const meta: SourceMeta[] = [];
        const src = untappedSources(meta);
        const out: PaySource[] = [];
        const at = new Map<number, PaySource>();
        src.forEach((x, i) => { if (meta[i]!.bonusFor === undefined) { const ps: PaySource = { key: meta[i]!.key, mana: x.mana, colors: x.colors }; out.push(ps); at.set(i, ps); } });
        src.forEach((x, i) => {
          const m = meta[i]!;
          if (m.bonusFor === undefined) return;
          const target = at.get(m.bonusFor)!;
          target.bonus = [...(target.bonus ?? []), { colors: x.colors, ifColourless: m.ifColourless === true }];
        });
        return out.concat(refunds, temps);
      };
      // THE BOARD IS MEMOISED ON THE LENGTHS OF THE ARRAYS IT READS. That is sound only because a turn changes the board by PUSHING to them (the land drop, a cast, a refund) and never by changing an entry in place; `boardMemoCheck`
      // (a test turns it on, `goldfish-plain.test.ts`) rebuilds the board on every hit and throws if the memo differs, which pins the assumption. The hypothetical boards of the plain choice reset the memo around themselves.
      const ledgerBoard = (): PaySource[] => {
        const sig = sigNow();
        if (sig === boardSig) {
          if (boardMemoCheck.on && contentOf(buildBoard()) !== contentOf(boardMemo)) throw new Error(`goldfish: the ledger's board memo is stale at ${sig}: something changed a board in place`);
          return boardMemo;
        }
        boardSig = sig;
        boardMemo = buildBoard();
        return boardMemo;
      };
      // The same question is asked again after every cast that left the board and the steps as they were (a card too dear stays too dear), so the answer is kept for the board, the steps and the cost it was asked of.
      const asked = new Map<string, boolean>();
      const canAfford = (mv: number, cost?: Cost | null): boolean => {
        if (!castPlain) return mv <= pool - holdUp;
        const c = costOf(mv, cost);
        // A COST OF NOTHING SPENDS NO MANA, so the hold-up cannot stop it (owner 2026-12-05; the plain step's `freeFirst` casts it the same way). Under the options only: `castPlain` returned above for the frozen path.
        if (c.total <= 0 && c.pips.length === 0) return true;
        const board = ledgerBoard();
        // Keyed on the board's CONTENT, not its lengths: the steps before are append-only, so their count identifies them.
        const key = `${contentOf(board)}|${ledgerSteps.length}|${c.total}|${c.pips.join(",")}`;
        let ok = asked.get(key);
        if (ok === undefined) { ok = turnPayable([...ledgerSteps, { board, pips: payPips(c.total, c.pips) }], { board: board.filter((x) => !temps.includes(x)), mana: holdUp }); asked.set(key, ok); }
        return ok;
      };
      const paidCost = (mv: number, cost?: Cost | null): void => {
        const c = costOf(mv, cost);
        if (!castPlain || c.total <= 0) return;
        ledgerSteps.push({ board: ledgerBoard(), pips: payPips(c.total, c.pips) });
      };
      const paid = (c: DeckSlot): void => paidCost(c.manaValue, c.cost);
      // EVERYTHING THE TURN COULD PAY FOR, each read ALONE on the board as it stands (`doNothing`, spec D1 3.4). A card whose cost is null is not payable; a non-held thing is paid from what the hold-up leaves, a held card per `HELD_PAYS_FROM_RESERVE`.
      // The commander counts while it is in the command zone (a mana-making one is a hand card until it is cast), and every activation the sim reads: an engine's, and an investment's.
      const payableAtOpen = (): { any: boolean; held: boolean; heldBits: number; standingHeld: DeckSlot[]; other: string[]; commander: boolean; ritual: boolean; cards: number; activations: number } => {
        const board = ledgerBoard();
        const key0 = contentOf(board);
        /** The board as it stands with `perm` on it, as the plain step's `boardAfter` builds it: the hold-up of a PLAIN spell is asked of the board AFTER the spell enters, so a permanent a board gate counts can turn a gated source on and pay the reserve. The real `perms` and board memo are left as they were. */
        const boardWith = (perm: Perm): PaySource[] => {
          if (!boardGates.some((g) => permCounts(g, perm))) return board;
          const n = perms.length;
          perms.push(perm);
          boardSig = "";
          const out = ledgerBoard().slice();
          perms.length = n;
          boardSig = "";
          return out;
        };
        const alone = (c: Cost | null | undefined, reserve: number, enters?: Perm | null, on?: readonly PaySource[]): boolean => {
          if (!c) return false;
          // A COST OF NOTHING spends nothing, so the reserve is not touched: payable whatever the board (the plain step casts it the same way, `freeFirst`; the ledger would ask the board for the hold-up even so).
          if (c.total <= 0 && c.pips.length === 0) return true;
          const onBoard = on ?? board;
          const holdBoard = enters ? boardWith(enters) : onBoard;
          const key = `${on ? `nf${contentOf(on)}` : key0}|${reserve}|${c.total}|${c.pips.join(",")}${holdBoard === onBoard ? "" : `|h${contentOf(holdBoard)}`}`;
          let ok = dnMemo.get(key);
          if (ok === undefined) {
            if (dnMemo.size > 20_000) dnMemo.clear();
            ok = turnPayable([{ board: onBoard, pips: payPips(c.total, c.pips) }], { board: holdBoard, mana: reserve });
            dnMemo.set(key, ok);
          }
          return ok;
        };
        const heldReserve = HELD_PAYS_FROM_RESERVE ? 0 : holdUp;
        // THE SAME HELD CARDS ON THE UNTAPPED PERMANENTS ALONE, mana a landfall trigger made left out (it floats and is gone by the end of the turn, CR 106.4): what the end-of-turn count can still see (bits 4 and 8).
        const standing = board.some(isFloating) ? board.filter((x) => !isFloating(x)) : board;
        let held = false, ritualPayable = false, heldBits = 0;
        // HOW MANY of the payable things are cards (a held card, a plain or other card, a commander) and how many activations, for `landsInHand` (spec D1 3.7: C(T)); the booleans above are what these add up to.
        let nCards = 0, nActs = 0, nRitSpells = 0;
        const standingHeld: DeckSlot[] = [];
        const other: string[] = [];
        for (const c of hand) {
          if (c.isLand || c.isExtra === true) continue;
          if (c.held === undefined && RITUAL_NOT_PAYABLE_ALONE && (c.ritual !== undefined || c.ritualPerOppCard !== undefined)) { if (alone(c.cost, holdUp)) ritualPayable = true; continue; }
          if (c.held !== undefined) { if (alone(c.cost, heldReserve)) { held = true; nCards++; heldBits |= c.held === "answer" ? 1 : 2; if (alone(c.cost, heldReserve, undefined, standing)) { heldBits |= c.held === "answer" ? 4 : 8; standingHeld.push(c); } } }
          // A PLAIN spell is asked for its hold-up on the board after it enters (the plain step's `boardAfter`); every other step asks the board as it stands (`canAfford`).
          else if (alone(c.cost, holdUp, !c.accelerant && !c.draw && !c.tutor && !c.fixer ? c.perm : undefined)) { other.push(c.name); nCards++; }
        }
        for (const x of liveActivations()) {
          if (alone(x.cost, holdUp)) { other.push(x.label); nActs++; }
        }
        let commander = false;
        const cmds = liveCommanders();
        let nCmd = 0;
        // A commander the plain step casts (not a hand card) is asked for its hold-up on the board AFTER it enters, as a plain spell is (unit 4.5e): a permanent a board gate counts can turn a gated source on and pay the reserve.
        for (const e of cmds) if (alone(e.cost, holdUp, !e.accelerant ? e.perm : undefined)) { commander = true; nCmd++; }
        // RITUAL MANA FOR WHAT THE PLAIN STEP DOES NOT BUY (see `RITUAL_NOT_PAYABLE_ALONE`): every set of net-gain rituals in hand and every order of one, as `burstFits` asks it of the commander -- the rituals paid in turn from the board and the mana the ones before them made, the target
        // last against the board and all it made -- so the counter considers whatever ritual set and order the plain step itself would.
        if (RITUAL_NOT_PAYABLE_ALONE) {
          const rits = hand.filter((c) => !c.isLand && c.isExtra !== true && c.held === undefined && c.cost !== null && (c.ritual !== undefined || c.ritualPerOppCard !== undefined)
            && (c.ritual ?? Array<number>(opponentHandSize(turn)).fill(c.ritualPerOppCard!)).length > c.manaValue);
          const addsOf = (r: DeckSlot): number[] => r.ritual ?? Array<number>(opponentHandSize(turn)).fill(r.ritualPerOppCard!);
          const subsets: number[][] = [[]];
          for (let i = 0; i < rits.length; i++) for (const sub of subsets.slice()) subsets.push([...sub, i]);
          subsets.sort((x, y) => x.length - y.length);
          const reached = new Map<string, DeckSlot[] | null>();
          /** The rituals (in the order found) whose mana pays `target`, or null. */
          const reaches = (target: Cost | null | undefined, enters?: Perm | null): DeckSlot[] | null => {
            if (!target || rits.length === 0) return null;
            // The hold-up of a PLAIN spell is asked of the board AFTER the spell enters (as `alone` and the plain step's `boardAfter` do); every other target is asked of the board as it stands.
            const holdBoard = enters ? boardWith(enters) : board;
            const key = `${key0}|RR|${holdUp}|${holdBoard === board ? "" : `h${contentOf(holdBoard)}|`}${target.total},${target.pips.join(",")}|${rits.map((r) => `${r.cost!.total},${r.cost!.pips.join(",")}:${addsOf(r).join(",")}`).join(";")}`;
            const known = reached.get(key);
            if (known !== undefined) return known;
            const born = (i: number): PaySource[] => addsOf(rits[i]!).map((colors, k) => ({ key: `dn${i}.${k}`, mana: 1, colors }));
            const tp = payPips(target.total, target.pips);
            let out: DeckSlot[] | null = null;
            for (const R of subsets) {
              if (R.length === 0) continue;
              const items = R.map((i) => ({ i, ritual: true, helps: false }));
              const pays = (order: readonly { i: number }[]): boolean => {
                const steps: PayStep[] = [];
                let b: PaySource[] = board;
                for (const x of order) { steps.push({ board: b, pips: payPips(rits[x.i]!.cost!.total, rits[x.i]!.cost!.pips) }); b = [...b, ...born(x.i)]; }
                return turnPayable([...steps, { board: b, pips: tp }], { board: holdBoard, mana: holdUp });
              };
              const relaxed = (set: readonly { i: number }[]): boolean => {
                const b = [...board, ...set.flatMap((x) => born(x.i))];
                return turnPayable([...set.map((x) => ({ board: b, pips: payPips(rits[x.i]!.cost!.total, rits[x.i]!.cost!.pips) })), { board: b, pips: tp }], { board: holdBoard, mana: holdUp });
              };
              const found = orderedPayable(items, pays, relaxed);
              if (found) { out = found.map((x) => rits[x.i]!); break; }
            }
            reached.set(key, out);
            return out;
          };
          const label = (rs: DeckSlot[]): string => rs.map((r) => r.name).join(" + ");
          if (rits.length > 0) {
            for (const c of hand) {
              if (c.isLand || c.isExtra === true || c.held !== undefined || c.ritual !== undefined || c.ritualPerOppCard !== undefined) continue;
              if (!(c.accelerant || c.draw || c.tutor || c.fixer) || alone(c.cost, holdUp)) continue;
              const r = reaches(c.cost);
              if (r) { other.push(`${label(r)} -> ${c.name}`); nCards++; }
            }
            // PLAIN SPELLS ONLY A RITUAL PAYS FOR (`landsInHand`'s C(T) only; owner 2026-12-05: a ritual counts when its mana is used): the spell and the rituals that reach it are cards of C(T), and nothing else reads them -- `other`, the booleans and the do-nothing series are as they were.
            const ritCards = new Set<DeckSlot>();
            for (const c of hand) {
              if (c.isLand || c.isExtra === true || c.held !== undefined || c.ritual !== undefined || c.ritualPerOppCard !== undefined || c.accelerant || c.draw || c.tutor || c.fixer) continue;
              if (alone(c.cost, holdUp, c.perm)) continue;
              const r = reaches(c.cost, c.perm);
              if (r) { nRitSpells++; for (const x of r) ritCards.add(x); }
            }
            nRitSpells += ritCards.size;
            for (const e of engines) {
              const act = e.slot.draw!.activated;
              if (act === undefined || (act.delayed && e.turn >= turn) || alone(costOf(act.mana, act.cost), holdUp)) continue;
              const r = reaches(costOf(act.mana, act.cost));
              if (r) { other.push(`${label(r)} -> ${e.slot.name} (activation)`); nActs++; }
            }
            for (const x of [...rocks, ...dorks]) {
              const inv = x.out?.estimated?.invest;
              if (!inv || x.paid === undefined || x.paid >= inv.activations || x.turn > turn || inv.mana <= 0) continue;
              if (inv.taps && x.turn >= turn && dorks.includes(x)) continue;
              const c = costOf(inv.mana, x.out!.estimated!.investCost);
              if (alone(c, holdUp)) continue;
              const r = reaches(c);
              if (r) { other.push(`${label(r)} -> ${x.name ?? "an investing source"} (investment)`); nActs++; }
            }
            for (const e of cmds) { const enters = !e.accelerant ? e.perm : undefined; if (!alone(e.cost, holdUp, enters) && reaches(e.cost, enters)) { commander = true; nCmd++; } }
          }
        }
        return { any: held || other.length > 0 || commander, held, heldBits, standingHeld, other, commander, ritual: ritualPayable, cards: nCards + nCmd + nRitSpells, activations: nActs };
      };
      // A LAND MAY BE PLAYED ANY TIME IN YOUR MAIN PHASE (CR 305.1, 505.6b), so under `castPlainSpells` a turn whose land drop was unused (nothing to play when it opened) plays a land that reaches the hand later in the turn -- a land-to-hand spell's, a draw's --
      // as soon as the cards that can put one there have been cast, with the same chooser as the opening drop. It follows the opening drop and the count point of `landsInHand` / `doNothing` (the hand as the turn opened, after the opening drop): a land dropped here is on the board
      // before the next turn's count and is not in this turn's. The frozen path has one drop, at the top.
      const lateDrop = (): boolean => {
        if (!castPlain || landDropped || !hand.some((c) => c.isLand)) return false;
        const before = production();
        if (!dropLand()) return false;
        landDropped = true;
        pool += production() - before;
        return true;
      };
      const castAccelerants = (): void => { for (;;) {
        let best = -1;
        for (let i = 0; i < hand.length; i++) {
          const a = hand[i].accelerant;
          // A HELD CARD IS NEVER CAST (#1973, D1 P5, P6), whatever else it does; `held` is set only under the options, so the frozen path never sees it.
          if (!a || hand[i].held !== undefined || !canAfford(hand[i].manaValue, hand[i].cost)) continue;
          if (best < 0 || hand[i].manaValue < hand[best].manaValue) best = i;
        }
        // NOTHING MORE IS AFFORDABLE: a land that reached the hand this turn may be played now (once: `lateDrop` has its own guard), and it may make an accelerant payable that the loop has already passed over.
        if (best < 0) { if (lateDrop()) continue; break; }
        const cast = hand.splice(best, 1)[0];
        plays++;
        pool -= cast.manaValue;
        paid(cast);
        // AN ACCELERANT THAT DRAWS STILL DRAWS (review): Prophetic Prism enters, makes mana and a card.
        if (cast.draw) {
          drawCards(cast.draw.once);
          if (cast.draw.upkeep > 0 || cast.draw.activated) engines.push({ slot: cast, turn });
        }
        // A CREATURE CAST FOR ITS MANA STILL ATTACKS (review): it is on the board, paid for here once.
        if (fights && cast.attack && !fielded.has(cast)) {
          fielded.add(cast);
          boardOne += cast.attack.power;
          if (!cast.attack.infect) boardTable += cast.attack.power;
        }
        const a = cast.accelerant!;
        if (cast.fixer) statics.push({ turn, fixer: cast.fixer });
        if (cast.perm) perms.push(cast.perm);
        const mana = produced(cast.output, lands, perms, turn, turn, landDropped);
        const gated = {
          // AN INVESTING SOURCE carries its game's payments so far (`paid`) and, once the last is made, the turn it is ready from (`readyFrom`).
          ...(cast.output.estimated?.invest ? { paid: 0 } : {}),
          // A LANDS-COUNTED GATE (Sceptre of Eternal Glory) is priced every turn too: the source is re-priced against the lands on the board, not frozen at its cast-turn value.
          ...(cast.output.gated || cast.output.speed || cast.output.estimated || cast.output.needsLands !== undefined ? { out: cast.output } : {}),
          ...(cast.colourGate && cast.baseColors !== undefined ? { colourGate: cast.colourGate, baseColors: cast.baseColors } : {}),
        };
        // A PER-SOURCE BONUS BRINGS NO MANA OF ITS OWN, so it goes to `bonuses` INSTEAD of the source
        // lists -- adding it to both would pay it once for existing and once per source.
        if (cast.landfall !== undefined) {
          landfalls.push({ turn: turn + 1, mana: cast.landfall, colors: cast.colors });
        }
        else if (cast.tapBonus !== undefined) {
          bonuses.push({ turn: a.kind === "rock" ? turn : turn + 1, need: cast.tapBonus, colors: cast.colors });
        }
        // CEILING: a GATED rock's pool credit (`pool += mana`) is priced ONCE, at the moment it is cast, from the permanents on the board then (`produced`). An enabler cast LATER THE SAME
        // TURN (a Dragon after Mox Jasper) does not add that turn's mana to the pool: the rock pays from the next turn on, when `produced` is asked again. An under-claim by at most
        // the rock's amount on its cast turn, the safe direction. Karsten and the audit never see it (their closed form counts it from the turn after).
        else if (a.kind === "rock") { rocks.push({ name: cast.name, ...(cast.floats ? { floats: true as const } : {}), turn, mana, colors: cast.colors, ...gated, ...(cast.output.turns !== undefined ? { until: turn + cast.output.turns - 1 } : {}) }); pool += mana; }
        else if (a.kind === "dork") dorks.push({ name: cast.name, ...(cast.floats ? { floats: true as const } : {}), turn, mana, colors: cast.colors, ...gated, ...(cast.output.turns !== undefined ? { until: turn + cast.output.turns } : {}) });
        else {
          // A FETCHED LAND DOES NOT CONSUME THE LAND DROP — it is put onto the battlefield, not
          // played — and it follows its own tapped state, which the spell's text states.
          // A FETCHED LAND'S IDENTITY IS UNKNOWN TO THIS MODEL — the spell says "a basic land" or
          // "a Forest" and the trial never chooses one. It counts as a LAND and as NEITHER a basic
          // nor a type, which is the pessimistic direction for every other conditional land on the
          // board: fewer suppliers means more of them enter tapped. Stated rather than guessed.
          // ...EXCEPT WHEN THE TEXT SAYS "basic" (`fetchesBasic`): every land it can find is a basic land, so the fetched one carries the supertype and a
          // basics-only static fixer (Pulse of Llanowar) reaches it. It still names no basic type, so type conditions read it as before.
          // CEILING: a fetch that does not say "basic" ("an Island or Mountain card", "a land card") may find a basic or not; it stays "".
          // A FETCHED LAND'S IDENTITY IS UNKNOWN, but its COLOUR is not: the spell names what it may
          // find, and `fetchMaskOf` reads that against the lands this deck actually holds.
          // (ALL OF THE ABOVE IS FOR A FETCH THAT NAMES NO CARD: the frozen path. Under plain casting a fetch chooses real cards, below, and its battlefield land is the chosen card with its own colours and type line.)
          // A FETCH UNDER PLAIN CASTING (owner rulings 2026-12-06): every land it finds is a REAL card taken out of the library, from ONE pool -- the lands its text can find (`fetchNames`: basic only, a land type, a shared type) -- and the player CHOOSES them,
          // by two things in order. NEED NOW: the colours the available spells and abilities (`needPips`: hand, the commander in the command zone, the priced activations) want and the board cannot already make (`pickLand`, the land drop's own scoring, against the board's colours).
          // THE DECK'S DISTRIBUTION: when need does not decide (a tie, no unmet need at all), the land of the colours the deck's costs use most (`landWeight`: the coloured pips of every nonland card and the commander). An exact tie is broken uniformly at random (the pool is rotated by a random offset).
          // A split fetch (Cultivate, Kodama's Reach) chooses the hand land first, then the battlefield land against the board and the hand land, so two different basics when that serves the hand. A pool of one gives the BATTLEFIELD land and nothing to the hand; an empty pool finds nothing, so no land enters.
          let split: { bf: DeckSlot | undefined; hand: DeckSlot[] } | null = null;
          if (castPlain && cast.fetchNames !== undefined) split = chooseFetched(cast.fetchNames, cast.toHand ?? 0);
          let fetchedTapped = a.fetchTapped === true && opts.landsUntapped !== true;
          if (split === null || split.bf !== undefined) {
            // A CHOSEN BATTLEFIELD LAND IS THE REAL CARD (`split.bf`): its own colours, type line and basic-ness, as the land drop reads them, and the fetch's tapped entry. The placeholder below is for a fetch that names no card (every other fetch, and the frozen path).
            if (split?.bf) {
              const f = split.bf;
              // The fetched card's own entry counts as well as the fetch's: a Triome found by an untapped fetch enters tapped.
              fetchedTapped = fetchedTapped || (opts.landsUntapped !== true && f.land !== undefined && entersTapped(f.land, boardFor(lands, pod)));
              lands.push({ name: f.name, cond: f.land ?? { template: "none", subtypes: [], bounces: false }, enteredTurn: turn, enteredTapped: fetchedTapped, typeLine: f.typeLine, basic: /\bbasic\b/i.test(f.typeLine.split(" // ")[0]!.split(/\s[—–-]\s/)[0]!), output: f.output, everyLandType: f.everyLandType, colors: f.colors, baseColors: f.baseColors, colourGate: f.colourGate, fixer: f.fixer });
            } else {
              lands.push({ name: "", cond: { template: "none", subtypes: [], bounces: false }, enteredTurn: turn, enteredTapped: a.fetchTapped === true && opts.landsUntapped !== true, typeLine: cast.fetchesBasic === true ? "Basic Land" : "", basic: cast.fetchesBasic === true, output: { amount: 1 }, everyLandType: false, colors: cast.colors });
            }
            perms.push(split?.bf?.perm ?? FETCHED_LAND);
            if (split === null) takeRandomLand(library, turn > turns ? spill : random);
          }
          if (split !== null) {
            // OWNER RULING 2026-12-06: the land the spell puts into the hand is a REAL card. It leaves the library and enters the hand through `take`, so a later land drop can play it, the cleanup can cut it, `cardsAvailable` counts it once (`take` adds it to `avail`),
            // and it is out of the library for every later draw.
            for (const x of [...(split.bf ? [split.bf] : []), ...split.hand]) library.splice(library.indexOf(x), 1);
            for (const x of split.hand) take(x);
          } else if (cast.toHand) {
            // COUNTING ONLY (the frozen path): the land the spell puts into the hand reaches it, bounded by the lands the library still holds (basic ones when the text says "basic"). No card moves and no random number is drawn.
            // The battlefield land is already out of `library` (`takeRandomLand`); the hand lands of earlier fetches are not, so they are subtracted.
            const got = Math.min(cast.toHand, Math.max(0, library.filter((x) => x.isLand && (cast.fetchesBasic !== true || /\bbasic\b/i.test(x.typeLine))).length - handLands));
            avail += got;
            handLands += got;
          }
          if ((split === null || split.bf !== undefined) && !fetchedTapped) pool += 1;
        }
      } };
      // WHAT WAS PAYABLE WHEN THE TURN OPENED (`doNothing`): after the land drop and before anything is cast, which is the board of every turn that casts nothing. Counting only: nothing is moved and no random number is drawn.
      const openSnap = (dnOn || liOn) && turn <= turns ? payableAtOpen() : undefined;
      // Only `doNothing` reads the series from it: `landsInHand` alone changes nothing else (`heldManaUp`'s `standingKept` reads it too, and needs `doNothing`).
      const dnSnap = dnOn ? openSnap : undefined;
      if (liOn && openSnap) {
        // LANDS IN HAND (`landsInHand`): the hand after the land drop, the cleanup and the draw, and before anything is cast; a land a land-to-hand spell put there is a real card of the hand (owner 2026-12-06).
        const nLands = hand.reduce((n, c) => n + (c.isLand ? 1 : 0), 0);
        const nCast = openSnap.cards;
        (liLands[turn - 1]![nLands] = (liLands[turn - 1]![nLands] ?? 0) + 1);
        (liCast[turn - 1]![nCast] = (liCast[turn - 1]![nCast] ?? 0) + 1);
        const jr = (liJoint[turn - 1]![nLands] ??= []);
        jr[nCast] = (jr[nCast] ?? 0) + 1;
        if (opts.landsInHand === "perGame") {
          liGames.lands[turn - 1]!.push(nLands); liGames.castable[turn - 1]!.push(nCast); liGames.activations[turn - 1]!.push(openSnap.activations);
          liGames.seen[turn - 1]!.push(landsSeen); liGames.played[turn - 1]!.push(landsPlayed); liGames.discarded[turn - 1]!.push(landsDiscarded);
        }
      }
      castAccelerants();
      // THE INVESTMENT STEP (#1279, owner 2026-10-20): a self-put counter gate (`ManaOutput.estimated.invest`) is paid LIKE AN ACCELERANT CAST -- the first turn the pool covers it (less the hold-up), at most ONE
      // activation per source per turn, in board order (rocks, then dorks). It is stated policy that accelerant cards come first and investments after, once: the pool an investment leaves is not offered to
      // the accelerants again (at most one investing source per deck in the corpus). The activation's refund comes back to the pool. The counters land as the activation resolves, and the source has either tapped
      // for the put or already put its plain tap in this turn's pool, so the better amount counts from the NEXT turn (`readyFrom`, derive 344's Adapt convention). A put that TAPS the source cannot be paid by a
      // dork on the turn it was cast (summoning sickness, CR 302.6, as the dork's own tap above); a rock can.
      // CEILING: a put that does NOT tap (Incubation Druid's Adapt) could be paid from other sources before the source taps, so the better amount is reachable THE SAME TURN (lands and rocks make 6:
      // pay 5, the Druid taps for 3); this model credits it from the next turn, an under-claim of one turn's difference, the safe direction.
      for (const r of [...rocks, ...dorks]) {
        const inv = r.out?.estimated?.invest;
        if (!inv || r.paid === undefined || r.paid >= inv.activations || r.turn > turn) continue;
        if (inv.taps && r.turn >= turn && dorks.includes(r)) continue;
        // HOLDING MANA UP BEARS ON A COSTED ACTIVATION ONLY: a free put (Tablet of Compleation's tap) spends none, so it is paid whatever the pool.
        if (inv.mana > 0 && !canAfford(inv.mana, r.out!.estimated!.investCost)) continue;
        plays++;
        pool += inv.refund - inv.mana;
        // The payment is the activation's cost; what it gives back is mana born after it.
        paidCost(inv.mana, r.out!.estimated!.investCost);
        if (castPlain) for (let k = 0; k < inv.refund; k++) refunds.push({ key: `i${refunds.length}`, mana: 1, colors: r.colors });
        r.paid++;
        if (r.paid >= inv.activations) r.readyFrom = turn + 1;
      }
      // A FIXER THAT MAKES NO MANA OF ITS OWN (Prismatic Omen) is cast once the mana is there, cheapest first.
      for (;;) {
        let best = -1;
        for (let i = 0; i < hand.length; i++) {
          const c = hand[i]!;
          if (!c.fixer || c.accelerant || c.isLand || c.held !== undefined || !canAfford(c.manaValue, c.cost)) continue;
          if (best < 0 || c.manaValue < hand[best]!.manaValue) best = i;
        }
        if (best < 0) break;
        const cast = hand.splice(best, 1)[0]!;
        plays++;
        pool -= cast.manaValue;
        paid(cast);
        // STILL A CREATURE: Stormtide Leviathan and Dryad of the Ilysian Grove attack, so they are fielded as the
        // accelerant and draw casts do.
        if (fights && cast.attack && !fielded.has(cast)) {
          fielded.add(cast);
          boardOne += cast.attack.power;
          if (!cast.attack.infect) boardTable += cast.attack.power;
        }
        statics.push({ turn, fixer: cast.fixer! });
        if (cast.perm) perms.push(cast.perm);
      }

      // Rule 3b: DRAW, after the accelerants and before any creature (owner 2026-10-07: ramp, draw,
      // creatures). Cheapest first among the draw cards and tutors in hand and the engines' unused
      // activations; whatever it finds, rule 3 gets another look at, so a drawn rock is still cast.
      // WHAT A TUTOR FINDS IS WHAT THE HAND NEEDS (owner 2026-10-07), among what its filter allows: a
      // land when the hand holds none; an accelerant while the board makes less than the commander
      // costs (no commander: the dearest spell in hand); else the biggest creature the next turn can
      // cast; else the cheapest card it may find. CEILING: a tutor that puts the card onto the
      // battlefield (Natural Order) is read as one to hand, the slower direction.
      const tutored = (may: ReadonlySet<DeckSlot>): DeckSlot | undefined => {
        const there = library.filter((s) => may.has(s));
        if (there.length === 0) return undefined;
        const cheapest = (xs: DeckSlot[]): DeckSlot | undefined => xs.reduce<DeckSlot | undefined>((b, s) => !b || s.manaValue < b.manaValue ? s : b, undefined);
        if (!hand.some((c) => c.isLand)) { const land = there.find((s) => s.isLand); if (land) return land; }
        const wants = extras.length > 0 ? Math.max(...extras.map((e) => e.manaValue)) : Math.max(0, ...hand.filter((c) => !c.isLand).map((c) => c.manaValue));
        if (production() < wants) { const accel = cheapest(there.filter((s) => s.accelerant)); if (accel) return accel; }
        const next = production() + 1;
        const body = there.filter((s) => s.attack && s.manaValue <= next).reduce<DeckSlot | undefined>((b, s) => !b || s.attack!.power > b.attack!.power ? s : b, undefined);
        return body ?? cheapest(there.filter((s) => !s.isLand)) ?? there[0];
      };
      const activatedThisTurn = new Set<DeckSlot>();
      for (;;) {
        let best = -1;
        for (let i = 0; i < hand.length; i++) {
          const c = hand[i]!;
          if ((!c.draw && !c.tutor) || c.held !== undefined || !canAfford(c.manaValue, c.cost)) continue;
          if (best < 0 || c.manaValue < hand[best]!.manaValue) best = i;
        }
        const engine = engines.find((e) => {
          const act = e.slot.draw!.activated;
          return act !== undefined && !activatedThisTurn.has(e.slot) && (!act.delayed || e.turn < turn) && canAfford(act.mana, act.cost)
            && (best < 0 || act.mana < hand[best]!.manaValue);
        });
        if (engine) {
          activatedThisTurn.add(engine.slot);
          plays++;
          pool -= engine.slot.draw!.activated!.mana;
          paidCost(engine.slot.draw!.activated!.mana, engine.slot.draw!.activated!.cost);
          drawSpent += engine.slot.draw!.activated!.mana;
          drawCards(engine.slot.draw!.activated!.amount);
          castAccelerants();
          continue;
        }
        if (best < 0) break;
        const cast = hand.splice(best, 1)[0]!;
        plays++;
        pool -= cast.manaValue;
        paid(cast);
        drawSpent += cast.manaValue;
        if (fights && cast.attack && !fielded.has(cast)) {
          fielded.add(cast);
          boardOne += cast.attack.power;
          if (!cast.attack.infect) boardTable += cast.attack.power;
        }
        if (cast.perm) perms.push(cast.perm);
        if (cast.draw) {
          drawCards(cast.draw.once);
          if (cast.draw.upkeep > 0 || cast.draw.activated) engines.push({ slot: cast, turn });
        }
        if (cast.tutor) {
          const found = tutored(cast.tutor);
          if (found) { library.splice(library.indexOf(found), 1); take(found); }
        }
        castAccelerants();
      }

      const cmdNow: string[] | undefined = opts.observe ? [] : undefined;
      const untapped = untappedSources();
      const made = untapped.reduce((n, x) => n + x.mana, 0);
      if (opts.observe && turn <= turns) {
        opts.observe({ trial: t, turn, landDrop: firstDrop, drewLand, hand, commanders: extras, commandersCast: cmdNow!, sources: untapped, made, pool, landsOnBoard: lands.length,
          tappedNow: lands.filter((l) => l.enteredTurn === turn && l.enteredTapped).length, landNames: lands.map((l) => l.name),
          landSources: (() => { const meta: SourceMeta[] = []; const again = untappedSources(meta); return again.flatMap((x, i) => /^l\d+$/.test(meta[i]!.key) ? [{ name: lands[Number(meta[i]!.key.slice(1))]!.name, mana: x.mana, colors: x.colors }] : []); })() });
      }
      // PLAIN SPELLS (rebuild unit 4.2, `castPlainSpells`): after the land, the accelerants and the draw, the set of plain spells (and the rituals that raise the total) with the most mana value, every step one the turn's ledger allows (`turnPayable`: one exact, time-ordered matching of every
      // payment so far, this card, and the hold-up as generic, against the mana that existed when each was paid). A card that cannot be paid is skipped, not a stop: a {U} spell in a Forest deck must not hold up the three-drops
      // behind it. A RITUAL is not a plain spell: it is cast only for one it makes payable (below), and the commander's burst casts it from the turn as it stood before this step. Counted from the turn it is cast; read after `made` and the castability cells, so a cast
      // changes no mana and no cell of its own turn (the proxies below are timed the same way).
      // THE BURST'S BOARD AND STEPS (below) are the turn as it stood before the plain step: the commander's start is not moved by what plain casting does.
      const burstBoard = castPlain ? ledgerBoard() : [];
      const burstSteps = castPlain ? ledgerSteps.slice() : [];
      // A HELD ritual is never cast (#1973), so its mana is not the commander's fast start either; `held` is set only under the options.
      const burstRituals = castPlain ? hand.filter((c) => (c.ritual !== undefined || c.ritualPerOppCard !== undefined) && c.cost !== null && c.held === undefined) : [];
      if (castPlain) {
        // THE CHOICE (owner 2026-12-05: "you should always maximize value and tempo, not cast the first cheapest spell"): the set of plain spells and rituals in hand that maximises the total mana value of the spells cast, among the
        // sets the turn's ledger pays; a ritual only if it raises that total. `sim/plain-choice.ts` states the tie-break (fewest rituals, then the most commanders cast, then the smallest hand-index list) and the search. THE COMMANDER IN THE COMMAND ZONE joins this same choice (unit 4.5e): `cmdSlots` below.
        const cast = new Set<number>();
        const castRituals = new Set<number>();
        const plain: number[] = [];
        // THE COMMANDERS IN THE COMMAND ZONE ARE CANDIDATES TOO (unit 4.5e, spec D1 P13): one still to cast (`liveCommanders`) that is not a hand card (a mana-making commander is the accelerant step's) with a cost. Indices `hand.length + k`, k the order of `extras`, and collide with none; `cmd` marks them, and at a tie in mana value and rituals the commander is cast before a hand card (owner 2026-12-05: "then the commander, then canonical order").
        // A cast commander is a permanent with no draw, tutor or fixer effect: `extras` carry none of those fields, so its text beyond the permanent is not played (tracked in #1985).
        const cmdSlots = liveCommanders().filter((e) => !hand.includes(e) && e.cost !== null);
        const slotAt = (i: number): DeckSlot => (i < hand.length ? hand[i]! : cmdSlots[i - hand.length]!);
        for (let i = 0; i < hand.length; i++) {
          const c = hand[i]!;
          if (!c.isLand && c.isExtra !== true && !c.accelerant && !c.draw && !c.tutor && !c.fixer && c.ritual === undefined && c.ritualPerOppCard === undefined && c.held === undefined && c.cost !== null) plain.push(i);
        }
        for (let k = 0; k < cmdSlots.length; k++) plain.push(hand.length + k);
        const ritualsIn: { i: number; adds: number[] }[] = [];
        hand.forEach((c, i) => {
          if (c.cost === null || c.held !== undefined || (c.ritual === undefined && c.ritualPerOppCard === undefined)) return;
          const adds = c.ritual ?? Array<number>(opponentHandSize(turn)).fill(c.ritualPerOppCard!);
          if (adds.length > c.manaValue) ritualsIn.push({ i, adds });
        });
        const addsOf = new Map(ritualsIn.map((r) => [r.i, r.adds] as const));
        // A permanent changes a later step's board only if some board gate in the deck counts it (`permCounts`, as `isProxy`): nothing else reads `perms`.
        const helpsOf = (i: number): boolean => slotAt(i).perm != null && boardGates.some((g) => permCounts(g, slotAt(i).perm!));
        /** The board with the permanents of `cast` (hand indices, in order) added to the real one, which the real `ledgerBoard` reads from `perms`; the real `perms` is left as it was. */
        // The real board's one-entry memo is keyed by the lengths of the board's arrays, which two different hypothetical casts share, so it is reset around each hypothetical board, and the hypothetical boards are kept apart by what was cast.
        const hypo = new Map<string, PaySource[]>();
        const boardAfter = (spellsCast: readonly number[]): PaySource[] => {
          const idx = spellsCast.filter(helpsOf);
          if (idx.length === 0) return ledgerBoard();
          const key = `${sigNow()}|${idx.join(",")}`;
          const known = hypo.get(key);
          if (known) return known;
          const n = perms.length;
          for (const i of idx) perms.push(slotAt(i).perm!);
          boardSig = "";
          const board = ledgerBoard().slice();
          perms.length = n;
          boardSig = "";
          hypo.set(key, board);
          return board;
        };
        /** Is `order` (hand indices, a ritual's mana born at its own step) payable by the turn's ledger as it stands? Memoised per board, so a set asked twice is one ledger call. */
        const payMemo = new Map<string, boolean>();
        const orderPays = (order: readonly { i: number; ritual: boolean }[]): boolean => {
          const key = order.map((x) => x.i).join(",");
          const known = payMemo.get(key);
          if (known !== undefined) return known;
          const steps = ledgerSteps.slice();
          const temp: PaySource[] = [];
          const added: number[] = [];
          for (const x of order) {
            const c = slotAt(x.i);
            const board = [...boardAfter(added), ...temp];
            steps.push({ board, pips: payPips(c.cost!.total, c.cost!.pips) });
            if (x.ritual) addsOf.get(x.i)!.forEach((colors, k) => temp.push({ key: `t${temps.length}.${x.i}.${k}`, mana: 1, colors }));
            else added.push(x.i);
          }
          const ok = turnPayable(steps, { board: boardAfter(added).filter((x) => !temps.includes(x)), mana: holdUp });
          payMemo.set(key, ok);
          return ok;
        };
        /** The set paid every step against the biggest board (every permanent of the set out, every ritual's mana born): looser than any order, so a set it cannot pay no order pays. */
        const relaxedPays = (set: readonly { i: number; ritual: boolean }[]): boolean => {
          const spellsIn = set.filter((x) => !x.ritual).map((x) => x.i);
          const temp: PaySource[] = [];
          for (const x of set) if (x.ritual) addsOf.get(x.i)!.forEach((colors, k) => temp.push({ key: `t${temps.length}.${x.i}.${k}`, mana: 1, colors }));
          const board = [...boardAfter(spellsIn), ...temp];
          const steps = [...ledgerSteps, ...set.map((x) => ({ board, pips: payPips(slotAt(x.i).cost!.total, slotAt(x.i).cost!.pips) }))];
          return turnPayable(steps, { board: boardAfter(spellsIn).filter((x) => !temps.includes(x)), mana: holdUp });
        };
        // What the choice may pay at most: every source on the biggest board the cast could make, less the hold-up.
        const mostMana = (): number => boardAfter(plain.filter(helpsOf)).reduce((n, x) => n + x.mana + (x.bonus?.length ?? 0), 0) - holdUp;
        const witness = new Map<string, { i: number; ritual: boolean }[]>();
        const choiceMemo = new Map<string, boolean>();
        const kindOf = (r: readonly number[], sp: readonly number[]): { i: number; ritual: boolean; helps: boolean }[] => [...r.map((i) => ({ i, ritual: true, helps: false })), ...sp.map((i) => ({ i, ritual: false, helps: helpsOf(i) }))];
        // A SPELL THAT COSTS NOTHING is cast whatever else happens (it takes no mana and adds to the total nothing to weigh).
        const freeFirst = plain.filter((i) => slotAt(i).cost!.total <= 0);
        for (const i of freeFirst) {
          const c = slotAt(i);
          cast.add(i);
          if (i >= hand.length) { cmdCast.add(c); cmdNow?.push(c.name); }
          if (fights && c.attack && !fielded.has(c)) { fielded.add(c); boardOne += c.attack.power; if (!c.attack.infect) boardTable += c.attack.power; }
          if (c.perm && !proxied.has(c)) perms.push(c.perm);
          proxied.add(c);
        }
        const rest = plain.filter((i) => slotAt(i).cost!.total > 0);
        const pick = rest.length === 0 ? { rituals: [] as number[], spells: [] as number[], total: 0 } : choosePlain(
          rest.map((i) => ({ i, mv: slotAt(i).cost!.total, helps: helpsOf(i), cmd: i >= hand.length })),
          ritualsIn.map((r) => ({ i: r.i, gain: r.adds.length - hand[r.i]!.cost!.total })),
          mostMana(),
          (r, sp) => {
            // Every answer is kept, the refusals too: phase 2 of the choice asks again what phase 1 settled.
            const key = `${r.join(",")}|${sp.join(",")}`;
            const known = choiceMemo.get(key);
            if (known !== undefined) return known;
            const found = orderedPayable(kindOf(r, sp), orderPays, relaxedPays);
            if (found) witness.set(key, found);
            choiceMemo.set(key, found !== null);
            return found !== null;
          },
        );
        if (pick.spells.length > 0) {
          const order = witness.get(`${pick.rituals.join(",")}|${pick.spells.join(",")}`)!;
          for (const x of order) {
            const c = slotAt(x.i);
            if (x.ritual) {
              const rc = c.cost!;
              paidCost(rc.total, rc);
              const adds = addsOf.get(x.i)!;
              adds.forEach((colors, k) => temps.push({ key: `t${temps.length}.${x.i}.${k}`, mana: 1, colors }));
              castRituals.add(x.i);
              continue;
            }
            cast.add(x.i);
            if (x.i >= hand.length) { cmdCast.add(c); cmdNow?.push(c.name); }
            paid(c);
            if (fights && c.attack && !fielded.has(c)) {
              fielded.add(c);
              boardOne += c.attack.power;
              if (!c.attack.infect) boardTable += c.attack.power;
            }
            // A CARD THE PROXIES ALREADY COUNTED IS ON THE BOARD ONCE (`boardCount` counts entries).
            if (c.perm && !proxied.has(c)) perms.push(c.perm);
            proxied.add(c);
          }
        }
        plays += cast.size + castRituals.size;
        // A COMMANDER CAST IS A PLAY BUT NOT A PLAIN SPELL OF THE HAND: `plainCount` (the plain-spells-per-game row, `plainCast`) counts hand cards only.
        const fromHand = [...cast].filter((i) => i < hand.length).length;
        if (cast.size > 0 || castRituals.size > 0) { hand = hand.filter((_, i) => !cast.has(i) && !castRituals.has(i)); plainCount += fromHand; }
        if (turn <= turns) { const row = plainRows[turn - 1]!; row[plainCount] = (row[plainCount] ?? 0) + 1; }
      }
      // THE PROXIES (see `boardGates`): what the mana left after this turn's plays could have cast, counted from the next turn. NOT UNDER `castPlainSpells` (review of 05a153e7): there the plain step IS the cast, so a permanent
      // reaches `perms` only through a payment of the ledger. A proxy is paid colour-blind from `pool`, outside the ledger, and would put on the board what the plain step refused (held protection, P6) or could not pay in colour.
      if (boardGates.length > 0 && !castPlain) {
        let room = pool - holdUp;
        const proxies = [...hand, ...extras].filter((c) => !proxied.has(c) && isProxy(c)).sort((x, y) => x.manaValue - y.manaValue);
        for (const c of proxies) {
          if (c.manaValue > room) break;
          room -= c.manaValue;
          proxied.add(c);
          perms.push(c.perm!);
        }
      }
      if (fights) {
        let left = pool;
        // UNDER `castPlainSpells` COMBAT FIELDS NOTHING (round 7 review): a creature attacks only if a ledger-paid cast fielded it (the accelerant, draw and plain steps above), so a creature the plain step refused (unpayable in colour,
        // held protection, P6) never attacks off a colour-blind `pool`. A commander that makes no mana is fielded by the plain step that casts it (unit 4.5e, D1 rule P13); a mana-making commander is in the hand and the accelerant step casts and fields it, paid through the ledger. The frozen path keeps its pool-fielding loop exactly.
        // DE-DUPED: a mana-making commander is in the hand AND in `extras` (review).
        if (!castPlain) for (const c of [...new Set([...hand, ...extras])].filter((c) => c.attack && !fielded.has(c)).sort((a, b) => a.manaValue - b.manaValue)) {
          if (c.manaValue > left) break;
          left -= c.manaValue;
          fielded.add(c);
          boardOne += c.attack!.power;
          if (!c.attack!.infect) boardTable += c.attack!.power;
        }
        dealtOne += boardOne;
        dealtTable += boardTable;
        if (oneAt === Infinity && dealtOne >= 40) oneAt = turn;
        if (tableAt === Infinity && dealtTable >= TABLE_LIFE) tableAt = turn;
      }
      // PAST THE PRICED TURNS ONLY THE COMBAT RUNS.
      if (turn > turns) continue;
      if (dnSnap) {
        // A ritual that was cast made the turn a play and was payable alone, so the payable flag counts it then (and only then).
        const anyPayable = dnSnap.any || (plays > 0 && dnSnap.ritual);
        // A turn that played nothing is in exactly one series: (a) nothing was payable, (b) something was and all of it held, (c) the rest.
        const code = plays > 0 ? 0 : !dnSnap.any ? 1 : dnSnap.other.length === 0 && !dnSnap.commander ? 2 : 3;
        if (code === 1) dnRows.a[turn - 1]!++; else if (code === 2) dnRows.b[turn - 1]!++;
        else if (code === 3) {
          dnRows.c[turn - 1]!++;
          if (dnSnap.other.length === 0) dnRows.cmd[turn - 1]!++;
          else if (opts.doNothing === "perGame") dnOther.push({ trial: t, turn, cards: dnSnap.other });
        }
        if (opts.doNothing === "perGame") { dnGames[turn - 1]!.push(code); dnPay[turn - 1]!.push(anyPayable ? 1 : 0); dnHeld[turn - 1]!.push(dnSnap.heldBits); }
      }
      if (hmOn) {
        // THE END OF YOUR OWN TURN: after every cast of the turn, with the END-STEP DRAW in the hand (CR 513) and then the CLEANUP DISCARD (CR 514.1, below): peeked, never drawn or discarded, so the game is untouched.
        // Counted after the cleanup because what you hold up through the opponents' turns is the hand it leaves, with the untapped permanents still untapped; the speed-blind question is asked of that hand.
        let pending = 0;
        if (discardSeven) {
          let carry = drawCarry;
          for (const e of engines) carry += e.slot.draw!.endStep ?? 0;
          pending = Math.min(Math.floor(carry + 1e-9), library.length);
        }
        // FLOATING MANA IS GONE (`isFloating`): the answer's board is the turn's board less the ritual mana, the investment refunds and the landfall mana. The ledger's own hold-up board keeps a refund (4.2); the answer's does not, since it is paid after the turn's steps, not within one.
        const whole = ledgerBoard();
        const board = whole.some(isFloating) ? whole.filter((x) => !isFloating(x)) : whole;
        const stepsKey = ledgerSteps.map((x) => `${contentOf(x.board)}=${x.pips.join(".")}`).join(";");
        const boardKey = contentOf(board);
        const reserve = HELD_PAYS_FROM_RESERVE ? 0 : holdUp;
        const memoAt = new Map<string, boolean>();
        let aIn = 0, pIn = 0, aPay = 0, pPay = 0;
        // THE HAND THE TURN ENDS WITH is the one AFTER THE CLEANUP DISCARD (CR 514.1): what you hold up through the opponents' turns. The end-step draw comes first, then the cut to seven in `bottomingIndex`'s order, exactly as the top of the next turn will make them; nothing is moved here.
        const post: DeckSlot[] = [...hand, ...library.slice(0, pending)];
        if (discardSeven) {
          const real = post.filter((c) => c.isExtra !== true);
          while (real.length > 7) { const out = real.splice(bottomingIndex(real), 1)[0]!; post.splice(post.indexOf(out), 1); }
        }
        // A HELD CARD THAT WAS PAYABLE AT THE OPEN ON STANDING MANA and is still in the hand after the cleanup (per card: the cut may have taken another)
        const kept = dnSnap ? dnSnap.standingHeld.reduce((b, c) => (post.includes(c) ? b | (c.held === "answer" ? 1 : 2) : b), 0) : 0;
        if (heldUpCheck.on) { hmPredicted = post.filter((c) => c.isExtra !== true); heldUpCheck.peeked += pending; heldUpCheck.discarded += hand.length + pending - post.length; }
        for (const c of post) {
          if (c.held === undefined || c.isExtra === true) continue;
          if (c.held === "answer") aIn++; else pIn++;
          // A cost that is null is never payable; a cost of nothing is payable whatever the board.
          const cost = c.cost;
          if (!cost) continue;
          let ok: boolean;
          if (cost.total <= 0 && cost.pips.length === 0) ok = true;
          else {
            const ck = `${cost.total},${cost.pips.join(".")}`;
            const known = memoAt.get(ck);
            if (known !== undefined) ok = known;
            else {
              const key = `${stepsKey}|${boardKey}|${reserve}|${ck}`;
              let m = hmMemo.get(key);
              if (m === undefined) {
                if (hmMemo.size > 20_000) hmMemo.clear();
                m = turnPayable([...ledgerSteps, { board, pips: payPips(cost.total, cost.pips) }], { board, mana: reserve });
                hmMemo.set(key, m);
              }
              memoAt.set(ck, m);
              ok = m;
            }
          }
          if (ok) {
            if (c.held === "answer") aPay++; else pPay++;
            if (heldUpCheck.on && cost.total > 0) {
              // THE UNTAPPED PERMANENTS' MANA, counted from the game's own lands, rocks and dorks and NOT from the ledger's board or `isFloating` (so the hook cannot agree with a wrong predicate): the mana of a loyalty ability or a phase trigger floats and is left out. A tap bonus is not counted, so a deck with one may throw here; no test deck has one.
              let standing = 0;
              for (const l of lands) if (!(l.enteredTapped && l.enteredTurn === turn)) standing += produced(l.output, lands, perms, turn, l.enteredTurn, landDropped);
              for (const r of rocks) if (r.floats !== true && r.turn <= turn && (r.until === undefined || turn <= r.until)) standing += r.out ? produced(r.out, lands, perms, turn, r.turn, landDropped, r.readyFrom) : r.mana;
              for (const d of dorks) if (d.floats !== true && d.turn < turn && (d.until === undefined || turn <= d.until)) standing += d.out ? produced(d.out, lands, perms, turn, d.turn, landDropped, d.readyFrom) : d.mana;
              if (cost.total > standing) throw new Error(`goldfish: ${c.name} (cost ${cost.total}) counted payable with ${standing} mana of untapped permanents at turn ${turn}`);
              heldUpCheck.checked++;
            }
          }
        }
        if (aPay > 0) hmRows.answer[turn - 1]!++;
        if (pPay > 0) hmRows.protection[turn - 1]!++;
        hmRows.answerCount[turn - 1]![aPay] = (hmRows.answerCount[turn - 1]![aPay] ?? 0) + 1;
        hmRows.protectionCount[turn - 1]![pPay] = (hmRows.protectionCount[turn - 1]![pPay] ?? 0) + 1;
        if (opts.heldManaUp === "perGame") {
          hmGames.answer[turn - 1]!.push(aPay > 0 ? 1 : 0); hmGames.protection[turn - 1]!.push(pPay > 0 ? 1 : 0);
          hmGames.answerCount[turn - 1]!.push(aPay); hmGames.protectionCount[turn - 1]!.push(pPay);
          hmGames.answerInHand[turn - 1]!.push(aIn); hmGames.protectionInHand[turn - 1]!.push(pIn);
          hmGames.standingKept[turn - 1]!.push(kept);
        }
      }
      if (opts.cardsAvailable !== undefined) {
        // THE END STEP OF THIS TURN, not yet paid under `discardToSeven` (top of the next turn): peeked, never drawn, so the game is untouched.
        let pending = 0;
        if (discardSeven) {
          let carry = drawCarry;
          for (const e of engines) carry += e.slot.draw!.endStep ?? 0;
          pending = Math.min(Math.floor(carry + 1e-9), library.length);
        }
        const v = avail + pending;
        const row = availRows[turn - 1]!;
        row[v] = (row[v] ?? 0) + 1;
        if (opts.cardsAvailable === "perGame") availGames[turn - 1]!.push(v);
      }
      manaAt[turn - 1].push(made);
      // ONE TURN'S BURST: the board's mana plus the rituals in hand, cheapest first, each cast only if
      // it can be paid for and nets mana. The first turn it covers a commander is that trial's start.
      // ONE TURN'S BURST, IN COLOUR (owner 2026-10-06: "we can not be colorblind regarding rituals").
      // The board's untapped mana as one-mana units, each with its colours; less what this turn's
      // accelerants already spent (`made - pool`, taken from the least flexible units, as a rock's
      // generic cost would be); then the rituals in hand, cheapest first, each cast only if its own
      // cost is payable IN COLOUR and it nets mana, adding units of its printed colour. The first
      // turn the commander's own cost fits is that trial's start.
      if (fastFirst.size > 0 && opts.forceName === undefined) {
        const units: number[] = [];
        for (const src of untapped) for (let k = 0; k < src.mana; k++) units.push(src.colors);
        units.sort((a, b) => popcount(a) - popcount(b));
        // UNDER THE OPTIONS the burst is the turn's own ledger: the payments the turn made before the plain step, then SOME of the rituals in hand and the commander as one more step each, against the board of the plain step's start,
        // the mana a ritual adds born with it. A ritual that does not help is not cast and stays in hand (owner 2026-12-05), as `burstReaches` skips it on the frozen path: every subset of the rituals (smallest first) and the orders
        // that matter (`orderedPayable`: two rituals, one paid with the other's mana) are asked of the ledger, so the answer is exact and has no cap. The colour-blind units above, and `burstReaches`, are the frozen path's.
        const burstAdds = castPlain ? burstRituals.map((r) => r.ritual ?? Array<number>(opponentHandSize(turn)).fill(r.ritualPerOppCard!)) : [];
        const burstSubsets: number[][] = [[]];
        if (castPlain) {
          burstRituals.forEach((r, i) => { if (burstAdds[i]!.length > r.manaValue) for (const s of burstSubsets.slice()) burstSubsets.push([...s, i]); });
          burstSubsets.sort((x, y) => x.length - y.length);
        }
        const burstFits = (c: Cost): boolean => {
          const born = (i: number): PaySource[] => burstAdds[i]!.map((colors, k) => ({ key: `b${i}.${k}`, mana: 1, colors }));
          const commanderPips = payPips(c.total, c.pips);
          for (const R of burstSubsets) {
            const items = R.map((i) => ({ i, ritual: true, helps: false }));
            const pays = (order: readonly { i: number }[]): boolean => {
              const steps: PayStep[] = burstSteps.slice();
              let board: PaySource[] = burstBoard.slice();
              for (const x of order) {
                steps.push({ board, pips: payPips(burstRituals[x.i]!.cost!.total, burstRituals[x.i]!.cost!.pips) });
                board = [...board, ...born(x.i)];
              }
              return turnPayable([...steps, { board, pips: commanderPips }], { board: [], mana: 0 });
            };
            // The relaxation: every step against the board with every ritual's mana already born; looser than any order.
            const relaxed = (set: readonly { i: number }[]): boolean => {
              const board = [...burstBoard, ...set.flatMap((x) => born(x.i))];
              return turnPayable([...burstSteps, ...set.map((x) => ({ board, pips: payPips(burstRituals[x.i]!.cost!.total, burstRituals[x.i]!.cost!.pips) })), { board, pips: commanderPips }], { board: [], mana: 0 });
            };
            if (orderedPayable(items, pays, relaxed) !== null) return true;
          }
          return false;
        };
        if (!castPlain) units.splice(0, Math.max(0, made - pool - drawSpent));
        const rituals: BurstRitual[] = [];
        if (!castPlain) for (const r of hand.filter((c) => (c.ritual !== undefined || c.ritualPerOppCard !== undefined) && c.cost !== null).sort((a, b) => a.manaValue - b.manaValue)) {
          const adds = r.ritual ?? Array<number>(opponentHandSize(turn)).fill(r.ritualPerOppCard!);
          if (adds.length <= r.manaValue) continue;
          rituals.push({ cost: r.cost!, adds });
        }
        for (const e of extras) {
          if (startedAt.has(e.name)) continue;
          const fits = castPlain ? burstFits(costOf(e.manaValue, e.cost))
            : burstReaches(units, rituals, (u) => (e.cost ? payable(u.map((colors) => ({ mana: 1, colors })), e.cost) : u.length >= e.manaValue));
          if (!fits) continue;
          startedAt.add(e.name);
          fastFirst.get(e.name)![turn - 1]++;
        }
      }
      // COLOUR IS ASKED OF THE BOARD, ONCE PER DISTINCT COST. A cost the board cannot pay is not a
      // second probability to multiply in -- it is this trial answering no.
      const castableByCost = new Map<string, boolean>();
      let affordable = 0;
      // FORCED MODE: only the forced card's cells are meaningful (and only at forceTurn, which is
      // the one cell the caller reads); everything else is skipped for speed.
      if (opts.forceName !== undefined) {
        for (let i = 0; i < priced.length; i++) {
          const s = priced[i];
          if (!countsForByCard[i] || s.name !== opts.forceName || !drawn.has(s.name)) continue;
          heldHits.get(s.name)![turn - 1]++;
          if ((s.cost?.total ?? s.manaValue) > made) break;
          byCardHits.get(s.name)![turn - 1]++;
          if (s.cost !== null && payable(untapped, s.cost)) { byCardCastHits.get(s.name)![turn - 1]++; everPay.add(s.name); }
          break;
        }
        payableShareAt[turn - 1].push(0);
        continue;
      }
      // Pass 1: `affordable` (every copy, as before) and the held-member count per class.
      const heldPerClass = new Map<string, number>();
      for (let i = 0; i < priced.length; i++) {
        const s = priced[i];
        if (!s.isExtra && (s.cost?.total ?? s.manaValue) <= made) affordable++;
        if (countsForByCard[i] && (s.isExtra === true || drawn.has(s.name))) {
          heldPerClass.set(classOf[i], (heldPerClass.get(classOf[i]) ?? 0) + 1);
        }
      }
      // Pass 2: pooled cells. Each trial contributes |held members of the class| samples of the SAME
      // board to every member's cell -- denominator and numerators alike -- so the ratio stays the
      // per-member conditional probability. A class with no held member contributes nothing, and its
      // `payable` is never computed.
      for (let i = 0; i < priced.length; i++) {
        if (!countsForByCard[i]) continue;
        const s = priced[i];
        const w = heldPerClass.get(classOf[i]) ?? 0;
        if (w === 0) continue;
        heldHits.get(s.name)![turn - 1] += w;
        if ((s.cost?.total ?? s.manaValue) > made) continue;
        byCardHits.get(s.name)![turn - 1] += w;
        if (s.cost === null) continue;
        let ok = castableByCost.get(s.costKey);
        if (ok === undefined) { ok = payable(untapped, s.cost); castableByCost.set(s.costKey, ok); }
        if (ok) { byCardCastHits.get(s.name)![turn - 1] += w; everPay.add(s.name); }
      }
      payableShareAt[turn - 1].push(nonlands.length > 0 ? affordable / nonlands.length : 0);
    }
    if (fights) { killTurns.one.push(oneAt); killTurns.table.push(tableAt); }
    if (ncOn) {
      // NEVER CASTABLE: each priced name (once) that this game saw by the last priced turn, and whether `byCardCastable`'s cell was a hit for it on any turn from the one it was seen. A forced run reads only the forced card (the other cells are not computed).
      let never = 0;
      for (let i = 0; i < priced.length; i++) {
        const s = priced[i]!;
        if (!countsForByCard[i] || (opts.forceName !== undefined && s.name !== opts.forceName) || s.cost === null || !(s.isExtra === true || drawn.has(s.name))) continue;
        ncSeen.set(s.name, (ncSeen.get(s.name) ?? 0) + 1);
        if (!everPay.has(s.name)) { ncNever.set(s.name, (ncNever.get(s.name) ?? 0) + 1); never++; }
      }
      ncPerDeck[never] = (ncPerDeck[never] ?? 0) + 1;
      if (opts.neverCastable === "perGame") ncGames.push(never);
    }
  }

  // OVER THE TRIALS THAT HELD THE CARD, never over every trial. A zero denominator reads 0 and
  // `castability.ts` refuses it on the count rather than on the value.
  const rate = (name: string, hits: readonly number[]): number[] =>
    hits.map((h, i) => { const d = heldHits.get(name)![i]; return d === 0 ? 0 : h / d; });
  const byCard = new Map<string, number[]>();
  for (const [name, hits] of byCardHits) byCard.set(name, rate(name, hits));
  const byCardCastable = new Map<string, number[]>();
  for (const [name, hits] of byCardCastHits) byCardCastable.set(name, rate(name, hits));
  // CUMULATIVE: by turn t, not on it.
  const fastStart = new Map<string, number[]>();
  for (const [name, first] of fastFirst) {
    let n = 0;
    fastStart.set(name, first.map((c) => (n += c) / trials));
  }
  const seenShare = Object.fromEntries(kinds.map((k) => [k, seenSum[k].map((n) => copies[k] > 0 ? n / trials / copies[k] : 0)])) as Record<SeenKind, number[]>;
  return {
    trials, turns, manaAt, payableShareAt, byCard, byCardCastable, byCardHeld: heldHits, fastStart, seenShare, killTurns,
    ...(opts.cardsAvailable !== undefined ? { cardsAvailable: availRows.map((row) => Array.from(row, (n) => n ?? 0)) } : {}),
    ...(opts.cardsAvailable === "perGame" ? { cardsAvailableGames: availGames, cardsAvailableBottomed: availBottomed } : {}),
    ...(dnOn ? { doNothing: { nothingPayable: dnRows.a, onlyHeldPayable: dnRows.b, residual: dnRows.c, residualCommander: dnRows.cmd } } : {}),
    ...(opts.doNothing === "perGame" ? { doNothingGames: dnGames, doNothingPayable: dnPay, doNothingHeld: dnHeld, doNothingOther: dnOther } : {}),
    ...(hmOn ? { heldManaUp: { answer: hmRows.answer, protection: hmRows.protection, answerCount: hmRows.answerCount.map((r) => Array.from(r, (n) => n ?? 0)), protectionCount: hmRows.protectionCount.map((r) => Array.from(r, (n) => n ?? 0)) } } : {}),
    ...(opts.heldManaUp === "perGame" ? { heldManaUpGames: hmGames } : {}),
    ...(liOn ? { landsInHand: { lands: liLands.map((r) => Array.from(r, (n) => n ?? 0)), castable: liCast.map((r) => Array.from(r, (n) => n ?? 0)), joint: liJoint.map((rows) => Array.from(rows, (r) => Array.from(r ?? [], (n) => n ?? 0))) } } : {}),
    ...(opts.landsInHand === "perGame" ? { landsInHandGames: liGames } : {}),
    ...(ncOn ? { neverCastable: { names: [...ncSeen.keys()], seen: [...ncSeen.values()], never: [...ncSeen.keys()].map((n) => ncNever.get(n) ?? 0), perDeck: Array.from(ncPerDeck, (n) => n ?? 0), unpriced: priced.filter((s, i) => countsForByCard[i] && s.cost === null && (opts.forceName === undefined || s.name === opts.forceName)).map((s) => s.name) } } : {}),
    ...(opts.neverCastable === "perGame" ? { neverCastableGames: ncGames } : {}),
    ...(castPlain ? { plainCast: plainRows.map((row) => Array.from(row, (n) => n ?? 0)) } : {}),
    ...(unreadMark ? { unread: unreadMark } : {}),
  };
}

/** P(at least `m` mana by turn `t`) straight off a run. */
export function pAtLeastMana(result: SimulateResult, m: number, turn: number): number {
  const col = result.manaAt[turn - 1] ?? [];
  return col.length === 0 ? 0 : col.filter((v) => v >= m).length / col.length;
}

/** The spread, never just the middle — a median with no p25/p75 beside it invites the reader to
 *  treat a distribution as a number. */
export function quantiles(values: readonly number[]): { p25: number; median: number; p75: number } {
  if (values.length === 0) return { p25: 0, median: 0, p75: 0 };
  const s = [...values].sort((a, b) => a - b);
  const at = (q: number): number => s[Math.min(s.length - 1, Math.floor(q * s.length))];
  return { p25: at(0.25), median: at(0.5), p75: at(0.75) };
}

/** Trials the REPORT runs at, against the 20k the bin uses. TWO THOUSAND, RAISED TO TEN THOUSAND
 *  (T18b), AND BACK TO TWO ONCE THE SAMPLES STOPPED BEING WASTED.
 *
 *  THE DECK-LEVEL FIGURE WAS ALWAYS FINE AT 2,000, and this paragraph is the original measurement,
 *  kept because it is the one that governs the availability headline again. That figure is CHOSEN
 *  AGAINST THE WIDTH OF THE THING IT SITS INSIDE, which is the only defensible way to pick a Monte
 *  Carlo sample size: the POLICY interval it is reported inside has a median width of 7.0pp, and the
 *  sampling noise at 2,000 trials is well under that -- **SD 0.83-1.22pp (median 1.03) across 10
 *  decks x 20 seeds, with the worst single excursion from the 20,000-trial answer at 3.6pp**
 *  (roadmap N5, re-measured 2026-08-26). An earlier version of this comment claimed "within about
 *  0.5pp", which was optimistic by 2x on the SD and 7x on the tail; the CONCLUSION survived the
 *  correction and the sentence did not. A figure that prints as a whole percent inside a 7pp band can
 *  carry a 1pp SE. Measured cost: about 24ms per policy arm on a 99-card deck.
 *
 *  WHAT T18b ACTUALLY NEEDED 10,000 FOR was the PER-CARD cell, which is conditional on having DRAWN
 *  the card: a singleton is drawn by turn N in roughly (6 + N)/99 of trials, so at 2,000 REAL trials
 *  a one-drop's cell rested on about 160 shuffles -- +-9pp at 95%, under a row printing a policy band
 *  one point wide. Running five times as many games is the brute-force answer to that. It throws away
 *  ~90% of every trial and buys the rest back with wall clock.
 *
 *  POOLING ANSWERS IT INSTEAD. `simulate` shares each trial across the class of cards that trial
 *  cannot tell apart, so the same 2,000 games carry a median 28x the samples per cell. MEASURED with
 *  `bin/castability-conditional.ts` over the 71 calibration decks, 4,476 priced cells -- thinnest
 *  cell, by sampler:
 *
 *    real @ 2,000     120      every cell under `MIN_HELD_TRIALS`
 *    real @ 10,000    732      no cell under it, at 5x the work
 *    pooled @ 2,000   601      no cell under it, because the top-up is floored there
 *
 *  MEASURED COST, `packages/cli` end to end, best of three: gisa 1.41s -> 1.05s, samut 1.56s ->
 *  1.22s, inalla 1.54s -> 1.16s.
 *
 *  MEASURED PRICE, and it is paid by the deck-level headline, which pooling does NOT accelerate --
 *  `manaAt` is one sample per trial whatever the classes do. Across the 71 decks the headline policy
 *  gap moves |2k - 10k| by median 0.38pp, p90 1.76pp, max 2.84pp, inside the tolerance the first
 *  paragraph states. FOUR of the 71 change how they RENDER, because their gap sits within a point of
 *  `POLICY_COLLAPSE` and crossing it swaps a band for one number -- two decks each way, so it is
 *  noise and not a direction. Raising this constant back to 10,000 is free and costs only wall
 *  clock. */
export const REPORT_TRIALS = 2_000;

/** HOW MANY SAMPLES MUST STAND BEHIND A CARD'S CELL before its percentage is worth printing.
 *
 *  DERIVED, NOT PICKED. `POLICY_COLLAPSE` is this project's own statement of the smallest gap between
 *  two probabilities that means anything -- 8pp, below which two figures "say the same thing twice".
 *  Sampling noise has to sit under that or the report is reading its own jitter, so the floor is the
 *  sample size whose 95% interval is no wider than the collapse threshold at the worst case p = 0.5:
 *  `2 * 1.96 * sqrt(0.25 / n) <= POLICY_COLLAPSE`, i.e. `n >= (1.96 / POLICY_COLLAPSE) ** 2`.
 *
 *  IT LIVES HERE, NEXT TO THE TRIAL COUNT IT IS IN TENSION WITH, and `castability.ts` imports it to
 *  do the refusing. Both directions are load-bearing: the gate refuses a cell the sampler left thin,
 *  and `manaModel`'s forced top-up below is floored at this number so the sampler never leaves one. */
export const MIN_HELD_TRIALS = Math.ceil((1.96 / POLICY_COLLAPSE) * (1.96 / POLICY_COLLAPSE));

/** The availability TABLE is eight rows. The simulation may run longer to price a big card. */
const ROW_TURNS = 8;
/** Past this a card is refused rather than priced — a longer simulation is not a better answer when
 *  nothing here models a game that goes that long. */
export const MAX_PRICED_TURN = 12;

export interface ManaAvailabilityRow {
  turn: number;
  /** Mana the board could tap, under the spend-everything policy: median with p25/p75 beside it.
   *
   *  THE MEDIAN IS POLICY-INSENSITIVE AND THE TAIL IS NOT, which is a finding rather than a
   *  convenience and is why this row is not itself a policy interval. Measured on `samut.txt`: the
   *  two policies agree on the median at every one of the eight turns, while P(>= 6 mana at turn 6)
   *  moves by up to 27.6pp across the corpus. Reporting a policy interval HERE would print
   *  "15% - 15%" eight times and hide the sensitivity somewhere the reader never looks; the headline
   *  below is computed on the quantity that actually moves. */
  mana: { median: number; p25: number; p75: number };
  /** Share of the deck's nonlands this turn could PAY for. Median with p25/p75.
   *
   *  COMPUTED IN-TRIAL, never as "median mana" glued to "share of nonlands at or under it". Those
   *  are two medians from different distributions and a reader multiplies them; §9 refuses that
   *  chart outright and this is the arithmetic that replaces it. */
  payableShare: { median: number; p25: number; p75: number };
}

export interface ManaAvailability {
  trials: number;
  /** Accelerants the deck runs, by the printed-data classifier. */
  accelerants: number;
  rows: ManaAvailabilityRow[];
  /** THE ONE QUANTITY THE POLICY MOVES, and therefore the one reported as an INTERVAL: P(the board
   *  could tap `mana` by `turn`), from the hold-up-2 policy to the spend-everything ceiling. This is
   *  the cell the whole-item falsifier was measured on. */
  headline: { mana: number; turn: number; low: number; high: number };
  /** THE DECK'S OWN NEED (owner ruling 2026-10-10, #1151). `headline` is a FIXED benchmark -- six
   *  mana by turn six -- and the chart's readout is the share of the deck the board can pay; they
   *  measured different things and clashed on 46 of 71 calibration decks (readout >= 95% at the
   *  headline turn while the tile's high end was under 80%). The Glance tile asks what the player
   *  asks, can I pay for MY spells on time: `mana` is the smallest value at or under which 90% of the
   *  deck's nonland spells (the `payableShareAt` denominator) sit, `share` is the true fraction at or
   *  under it, and `turn` is `mana` (on curve). `low`/`high` are the same two-policy interval as the
   *  headline. The 6-by-6 stays, as the ramp figure in the fold. Always emitted; optional in the type
   *  only so reports saved before it still load. */
  need?: { mana: number; turn: number; share: number; low: number; high: number };
}

/** THE REPORT SHAPE, and it is an INTERVAL because the point readout was WITHDRAWN.
 *
 *  The item's own falsifier fired: policy sensitivity measured 27.6pp against a 32.7pp median ramp
 *  signal, so mana availability is a POLICY property at this deck's scale. The two arms are the two
 *  policies — spend-everything is a CEILING, hold-up-2 is nearer how a deck is actually played — and
 *  any renderer of this owes the reader both ends and neither alone.
 *
 *  IT IS NOT THE PER-CARD CASTABILITY FIGURE and must never be shown as a better version of it.
 *  `castability.ts` is COLOUR-AWARE and counts lands (or lands plus already-castable rocks); this is
 *  COLOUR-BLIND and models ramp and tapped lands. Neither contains the other, and the measured fact
 *  is that castability's interval does not contain this model's answer on a green land-ramp deck. */
export function manaAvailability(
  deck: readonly DeckCard[],
  opts: { trials?: number; turns?: number; seed?: number } = {},
): ManaAvailability {
  return manaModel(deck, opts).availability;
}

/** P(you can cast this card by turn N), as the POLICY interval — plus the same cell with COLOURS
 *  IGNORED, which is the diagnostic. A card whose `mana` is high and whose `castable` is low has a
 *  colour problem and not a ramp problem, and that is a different thing to fix.
 *
 *  This is what replaced `castability.ts`'s two hypergeometric axes. Those could never be combined:
 *  both were driven by the same lands, so their product under-states, and `pAtLeast` never caps land
 *  drops. Asking the BOARD makes the combination free. */
export interface CastCurve {
  /** Indexed by `turn - 1`. */
  castable: { low: number; high: number }[];
  mana: { low: number; high: number }[];
  /** Trials the two rates above were computed over: the ones where the card was in hand (T18b).
   *  A singleton reaches roughly (6 + turn)/99 of them, so this is a couple of hundred out of two
   *  thousand and `castability.ts` refuses a card whose count is thinner than that. */
  held: number[];
}

export interface ManaModel {
  availability: ManaAvailability;
  /** By card name, for every nonland in the library plus everything in `alsoPrice`. */
  curves: Map<string, CastCurve>;
  turns: number;
  /** Median mana the board could TAP, per turn, indexed by `turn - 1` and running the full `turns`
   *  rather than the table's eight rows.
   *
   *  IT IS THE MEDIAN AND NOT AN INTERVAL BECAUSE THE MEDIAN IS POLICY-INSENSITIVE -- measured, and
   *  the same finding `ManaAvailabilityRow.mana` is built on: the two policy arms agree on the
   *  median at every turn while the tail moves by up to 27.6pp. Its one consumer is
   *  `pressure.ts`'s mana budget, which needs a number rather than a band. */
  manaMedian: number[];
  /** `SimulateResult.seenShare` of the greedy arm: what kind of cards a kept hand has seen by each
   *  turn. Read by `pressure.ts`'s `drawnBy` so the attack and trigger curves see mulliganed hands. */
  seenShare: Record<SeenKind, number[]>;
  /** THE PER-GAME SPREAD of the combat kill turn (owner 2026-10-07): the fast quarter (p25) and the
   *  slow quarter (p75) of the greedy arm's games, for one opponent and for the table. A quartile is
   *  absent when that quarter of games never gets there by turn 20. */
  combat: Record<"one" | "table", { early?: number; typical?: number; late?: number }>;
}

/** p25 / p50 / p75 of a list that may hold Infinity (never), each absent when it is Infinity. */
function turnQuartiles(xs: readonly number[]): { early?: number; typical?: number; late?: number } {
  if (xs.length === 0) return {};
  const sorted = [...xs].sort((a, b) => a - b);
  const at = (q: number): number | undefined => {
    const v = sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))]!;
    return Number.isFinite(v) ? v : undefined;
  };
  const e = at(0.25), m = at(0.5), l = at(0.75);
  return { ...(e !== undefined ? { early: e } : {}), ...(m !== undefined ? { typical: m } : {}), ...(l !== undefined ? { late: l } : {}) };
}

/** BOTH POLICIES, RUN ONCE. `analyze` needs the availability table AND every card's castability, and
 *  running four simulations for two answers off the same trials would be pure waste. */
export function manaModel(
  deck: readonly DeckCard[],
  opts: { trials?: number; turns?: number; seed?: number; alsoPrice?: readonly DeckCard[]; gates?: GateWeigher } = {},
): ManaModel {
  const trials = opts.trials ?? REPORT_TRIALS;
  const seed = opts.seed ?? 20260822;
  const alsoPrice = opts.alsoPrice ?? [];
  // THE DECK A GATE IS JUDGED AGAINST: the library and the commander (owner 2026-10-13; `simulate` reads the same).
  const gateDeck = alsoPrice.length > 0 ? [...deck, ...alsoPrice] : deck;
  // EIGHT TURNS UNLESS THE DECK HOLDS SOMETHING BIGGER. A ten-drop priced "by turn 8" would be a
  // different question answered quietly, so the run is extended to reach it — and capped, because
  // past twelve the honest answer is a refusal rather than a longer simulation.
  const biggest = Math.max(0, ...[...deck, ...alsoPrice].map((dc) => Math.round(dc.card.manaValue ?? 0)));
  const turns = opts.turns ?? Math.min(MAX_PRICED_TURN, Math.max(ROW_TURNS, biggest));
  // THE GREEDY ARM PLAYS ON TO TURN 20 FOR ITS COMBAT ONLY: the table's kill turn sits past the
  // twelve priced turns for most decks, and only the combat runs out there.
  const greedy = simulate(deck, { trials, turns, seed, alsoPrice, combatTo: 20, gates: opts.gates });
  const held = simulate(deck, { trials, turns, seed, holdUp: 2, alsoPrice, gates: opts.gates });
  const rows: ManaAvailabilityRow[] = [];
  for (let t = 1; t <= Math.min(ROW_TURNS, turns); t++) {
    const g = quantiles(greedy.manaAt[t - 1]);
    const h = quantiles(held.manaAt[t - 1]);
    const gs = quantiles(greedy.payableShareAt[t - 1]);
    const hs = quantiles(held.payableShareAt[t - 1]);
    void h; void hs;
    rows.push({
      turn: t,
      mana: { median: g.median, p25: g.p25, p75: g.p75 },
      payableShare: { median: gs.median, p25: gs.p25, p75: gs.p75 },
    });
  }
  // Six mana on turn six — the cell §5's measured failure lives at, and the cell the falsifier was
  // measured on. Not swept.
  const lo = pAtLeastMana(held, 6, 6), hi = pAtLeastMana(greedy, 6, 6);
  const band = (a: number, b: number): { low: number; high: number } =>
    ({ low: Math.min(a, b), high: Math.max(a, b) });
  // CEILING: the 90% cut is one cut, not a sweep. Clamped to [2, last row turn]: a deck of one-drops still
  // asks for two mana on turn two, and `rows` stop at ROW_TURNS, so the readout needs a row to land on.
  // At the cap `share` stays the true value and may be under 0.9.
  const spellCosts = deck
    .filter((dc) => !countsAsLand(dc.card))
    .map((dc) => parseCost(castableManaCost(dc.card))?.total ?? dc.card.manaValue ?? 0)
    .sort((a, b) => a - b);
  const underOf = (m: number): number => spellCosts.length === 0 ? 1 : spellCosts.filter((c) => c <= m).length / spellCosts.length;
  let needMana = 2;
  const lastRow = Math.min(ROW_TURNS, turns);
  while (needMana < lastRow && underOf(needMana) < 0.9) needMana++;
  const nLo = pAtLeastMana(held, needMana, needMana), nHi = pAtLeastMana(greedy, needMana, needMana);
  const curves = new Map<string, CastCurve>();
  for (const [name, g] of greedy.byCardCastable) {
    const h = held.byCardCastable.get(name) ?? g;
    const gm = greedy.byCard.get(name) ?? g;
    const hm = held.byCard.get(name) ?? gm;
    curves.set(name, {
      castable: g.map((p, i) => band(p, h[i] ?? p)),
      mana: gm.map((p, i) => band(p, hm[i] ?? p)),
      // Both arms shuffle from the same seed, so they hold the card in the same trials; one count
      // describes the pair.
      held: greedy.byCardHeld.get(name) ?? [],
    });
  }
  // FORCED TOP-UP for thin classes. A singleton class -- an accelerant, or the only card
  // with its pip pattern -- gains nothing from pooling, so its printed cell is topped up with
  // forced-conditioning trials: the card placed uniformly among the first 7+turn library slots,
  // simulated only to its printed turn, only its own cell counted. Combined with the base estimate
  // by sample count, per arm.
  // VARIANCE-TARGETED: top a cell up only to the sample size its own binomial variance asks for.
  // A rock sitting at 99% castable needs ~30 samples for a 2pp SE; a 50% cell needs ~600. The
  // base estimate's own noise is absorbed by widening p toward 0.5 by two of its standard errors.
  const SE_TARGET = 0.016;
  const copies = new Map<string, number>();
  for (const dc of deck) copies.set(dc.card.name, (copies.get(dc.card.name) ?? 0) + 1);
  let forcedRuns = 0;
  const seenTop = new Set<string>();
  for (const dc of deck) {
    const name = dc.card.name;
    if (seenTop.has(name)) continue;
    seenTop.add(name);
    if ((copies.get(name) ?? 0) > 1) continue; // multi-copy names are never thin
    if (countsAsLand(dc.card)) continue;
    const turn = Math.max(1, Math.round(dc.card.manaValue ?? 0));
    if (turn > turns) continue;
    const curve = curves.get(name);
    if (!curve) continue;
    const baseHeld = curve.held[turn - 1] ?? 0;
    // The p whose variance governs the printed cell: the edge of either band closest to one half,
    // widened toward 0.5 by 2 SE of the base estimate itself so a noisy 0.99 is not trusted.
    const edges = baseHeld < 50 ? [0.5] : [
      curve.castable[turn - 1]?.low ?? 0.5, curve.castable[turn - 1]?.high ?? 0.5,
      curve.mana[turn - 1]?.low ?? 0.5, curve.mana[turn - 1]?.high ?? 0.5,
    ];
    // dist = |p - 0.5| after widening each edge toward 0.5 by 2 SE; the smallest distance is the
    // most mid-range (highest-variance) edge, and that variance sizes the sample the cell needs.
    const dist = Math.min(...edges.map((p) => {
      const se = Math.sqrt(Math.max(p * (1 - p), 0.01) / Math.max(baseHeld, 1));
      return Math.max(0, Math.abs(p - 0.5) - 2 * se);
    }));
    // FLOORED AT `MIN_HELD_TRIALS`, which is what keeps the two halves of this file honest with each
    // other: the variance target above sizes a cell by its own p, and a cell sitting at 99% really
    // does need fewer samples than one at 50% -- but `castability.ts` gates on a FLAT count, so a
    // well-measured extreme cell left at 300 would be refused for looking thin. Top every cell to the
    // gate and the gate never fires on the sampler's own arithmetic.
    const need = Math.max(MIN_HELD_TRIALS, Math.ceil((0.25 - dist * dist) / (SE_TARGET * SE_TARGET)));
    const F = Math.min(2000, Math.max(0, need - baseHeld));
    if (F === 0) continue;
    forcedRuns++;
    const fseed = seed + 7919 * forcedRuns;
    const fg = simulate(deck, { trials: F, turns: turn, seed: fseed, alsoPrice, gates: opts.gates, forceName: name, forceTurn: turn });
    const fh = simulate(deck, { trials: F, turns: turn, seed: fseed, holdUp: 2, alsoPrice, gates: opts.gates, forceName: name, forceTurn: turn });
    const comb = (base: SimulateResult, forced: SimulateResult, map: "byCardCastable" | "byCard"): number => {
      const bHeld = base.byCardHeld.get(name)![turn - 1];
      const bHits = Math.round((base[map].get(name)![turn - 1] ?? 0) * bHeld);
      const fHeld = forced.byCardHeld.get(name)![turn - 1];
      const fHits = Math.round((forced[map].get(name)![turn - 1] ?? 0) * fHeld);
      return (bHits + fHits) / (bHeld + fHeld);
    };
    const band2 = (a: number, b: number): { low: number; high: number } =>
      ({ low: Math.min(a, b), high: Math.max(a, b) });
    curve.castable[turn - 1] = band2(comb(greedy, fg, "byCardCastable"), comb(held, fh, "byCardCastable"));
    curve.mana[turn - 1] = band2(comb(greedy, fg, "byCard"), comb(held, fh, "byCard"));
    curve.held[turn - 1] = greedy.byCardHeld.get(name)![turn - 1] + fg.byCardHeld.get(name)![turn - 1];
  }
  return {
    turns,
    curves,
    manaMedian: greedy.manaAt.map((col) => quantiles(col).median),
    seenShare: greedy.seenShare,
    combat: { one: turnQuartiles(greedy.killTurns.one), table: turnQuartiles(greedy.killTurns.table) },
    availability: {
      trials,
      accelerants: deck.filter((dc) => classifyAccelerant(dc, gateDeck, true, true) !== null).length,
      rows,
      headline: { mana: 6, turn: 6, low: Math.min(lo, hi), high: Math.max(lo, hi) },
      need: { mana: needMana, turn: needMana, share: underOf(needMana), low: Math.min(nLo, nHi), high: Math.max(nLo, nHi) },
      // FAST STARTS, only for a deck that runs rituals: without one the burst is the board's own mana,
      // which the commander's castability row already prices with colours (owner 2026-10-06).
      ...(deck.some((dc) => ritualAdds(dc) > 0 || opponentHandRitual(dc) > 0) && greedy.fastStart.size > 0
        ? { fastStart: [...greedy.fastStart].map(([name, byTurn]) => ({ name, byTurn: byTurn.map((p) => Math.round(p * 1000) / 1000) })) }
        : {}),
    },
  };
}
