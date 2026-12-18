/** THE COMPILED CARD (spec 2.1, 2.2): per deck, once, a `DeckCard` becomes the part of a `CardDef` the engine reads. E4a compiles lands only: the `replacements` (an "enters tapped" clause, CR 614.12) and the `activated` clauses (a fetchland, CR 701.21 for the sacrifice and 701.23 for the search),
 *  plus what a land-fetch SPELL searches for (`searchNames`; a spell's clauses are `onResolve` from E5b, until then it keeps its own cast path in `legacy.ts`).
 *  E4c adds the effects a spell has AT RESOLUTION (`onResolve`): a ritual's mana, a tutor's search to the hand and the lands a fetch spell puts into the hand (spec section 3, "Spells").
 *  E4d adds the draws: a cast or enters draw is an `onResolve` effect, an upkeep or end-step draw a phase trigger, an activated draw an activation (`drawFxOf` reads them back for the turn's loops).
 *  E4e adds the permanent a card is once it enters (`perm`, CR 110.1) and whether it starts in the command zone (`startsInCommand`, CR 408.3, 903.6).
 *  E4f adds a creature's printed characteristics (`creature`: power, toughness and infect, CR 208.1, 208.2, 702.90), which the policy's tutor choice reads.
 *  Every fact here was a field of the fork's `DeckSlot` (`land`, `fetches`, `fetchTapped`, `fetchesBasic`, `fetchNames`, `fetchUntapsAt`; from E4c `ritual`, `ritualPerOppCard`, `tutor`, `toHand`; from E4d `draw`; from E4e `perm`, `isExtra`); `legacy.ts` reads it through `DeckDefs.of` instead. The helpers it reads (`classifyLand`, `entersTapped`, `fetchableLands`) are the frozen graph's, imported read-only. */
import type { SubjectFilter } from "@edh-seer/tagger";
import type { DeckCard } from "../../types.js";
import { ratesOf } from "../../rate.js";
import { characteristicsSubject } from "../../edges.js";
import { subjectMatches } from "../../subject.js";
import { buildHierarchy } from "../../hierarchy.js";
import { classifyLand, entersTapped, type LandBoard, type LandCondition } from "../../land-conditions.js";
import { FETCH_UNTAP_LANDS, fetchableLands } from "../../fetch-land.js";
import { colorMask, colourGateOf, frontTypeLine, drawOf, landfallOf, tapBonusOf, type Cost, type TapBonus, colourMaskOf, fetchMaskOf, fetchTappedOf, fetchUntapsOf, fetchesLand, isEveryLandType, landToHandOf, manaOutput, opponentHandRitual, ritualUnits, type ManaOutput } from "../../goldfish.js";
import { permOf, type BoardGate, type Perm } from "../../gate.js";
import type { GateWeigher } from "../../effect-gate-weight.js";
import { countsAsLand } from "../../typeline.js";
import { isUnreadCard, loyaltyMana, manaFloats } from "./legacy-support.js";
import { staticFixer } from "../../static-fixers.js";
import { sbaOf } from "./sba.js";

/** "This land enters tapped", with its condition (`unless you control an Island or a Swamp`): applied as the land enters (CR 614.12), so it is already tapped when it arrives. The condition reads the board as it stands before the land. */
export interface EntersTappedDef { kind: "enters-tapped"; cond: LandCondition }
export type ReplacementDef = EntersTappedDef;

/** Search the library for a land and put it onto the battlefield: the names of the deck's lands the text can find (`fetchableLands`), whether the land arrives tapped, and the count of lands from which it is untapped again (Fabled Passage's clause; `undefined` for none).
 *  The CHOICE of the land is the policy's (`policy.ts`). */
export interface SearchPutEffect { kind: "search-put"; names: ReadonlySet<string>; tapped: boolean; untapsAt: number | undefined }
/** A non-mana activated clause. The cost of a fetchland is its own sacrifice and nothing else: the fork has never charged the mana or life a fetch prints (`isFetchSource` keeps a card that costs more than it pays out of the model), so the def does not either. */
export interface FetchActivation { cost: { sacrificeSelf: true }; effect: SearchPutEffect }
/** DRAW CARDS (CR 121.1): `amount` cards, whole or fractional (a gated draw at its weight; the game carries the fraction). */
export interface DrawEffect { kind: "draw"; amount: number }
/** An activated draw ("{3}{U}: Draw a card", CR 602.2), repeatable once a turn: the mana it costs (`mana`) and its printed cost in colour (`pay`; absent when it could not be read as `mana`). `delayed` is an activation that taps a creature, so it waits for the turn after the creature came (CR 302.6). */
export interface DrawActivation { cost: { mana: number; pay: Cost | undefined }; delayed: boolean; effect: DrawEffect }
export type ActivatedDef = FetchActivation | DrawActivation

/** `limits` marks a LOYALTY ability (CR 606.3: main phase, once a turn per planeswalker; a loyalty ability is no mana ability under CR 605.1a, but the fork has always priced a walker's mana as a source). Loyalty COUNTERS are not modelled (E7c): the fork prices the amount once a turn and no state says it was used, so none is kept.
 *  A MANA ABILITY (CR 605.1a): what a permanent taps for. Every card carries one (a card that makes no mana carries the zero-amount output the fork has always read), compiled once per deck; the fields were the fork's `DeckSlot.output`, `colors`, `baseColors`, `colourGate`, `everyLandType` and `floats`.
 *  `colors` is what the source can make, as a mask (a fetchland carries what it can FIND); `baseColors` and `colourGate` are present only on a source whose colours wait on a board-count gate (the colours before the gate holds); `floats` is set under the options on a source whose mana floats (`manaFloats`). */
export interface ActivationLimits { loyalty: true; timing: "sorcery"; oncePerTurn: true }
export interface ManaAbility { limits: ActivationLimits | undefined; output: ManaOutput; colors: number; baseColors: number | undefined; colourGate: BoardGate | undefined; everyLandType: boolean; floats: boolean }

/** What the mana abilities are compiled against: the deck the board-count gates are read in (`gateDeck`: the library and the commanders), the cheapest nonland (settles every mana-value restriction), whether an unread card is read as vanilla, and the option that makes every land tap for one fixed colour mask. */
export interface ManaContext { gateDeck: readonly DeckCard[]; cheapest: number; vanillaUnread: boolean; landColours: number | undefined }

/** A STATIC COLOUR FIXER (#1115; Chromatic Lantern, Prismatic Omen, Urborg, Chromatic Orrery): while the permanent is on the battlefield the lands (`lands`), the basic lands (`basics`) or all mana (`all-mana`) it covers also make the colours in `mask`. Compiled for the deck's cards, a land among them, not for a commander (as the fork has always read it). */
export interface FixerDef { kind: "fixer"; mask: number; covers: "lands" | "all-mana" | "basics" }
export type StaticDef = FixerDef;

/** A TAP BONUS IS A TRIGGERED MANA ABILITY (CR 605.1b): "whenever a permanent is tapped for mana, add ..." (Forsaken Monument: each permanent tapped for {C}; Leyline of Abundance: each creature; Crypt Ghast, Nissa, Who Shakes the World: each land of a type) triggers off a mana ability's activation and adds mana, so it is itself a mana ability.
 *  It pays PER QUALIFYING SOURCE rather than once; `need` says which sources qualify and `colors` is the mana it adds. A land AURA is deliberately absent (it enchants ONE land, so its bonus is its own amount and it is priced as an ordinary dork, roadmap O2). Compiled for the deck's nonland cards and for the commanders. */
export interface TappedForManaDef { trigger: "tapped-for-mana"; need: TapBonus; colors: number }

/** LANDFALL MANA IS AN ORDINARY TRIGGER (spec 2.2, A10): "whenever a land enters under your control, add ..." (Lotus Cobra, Omnath, Locus of the Void) is a triggered ability on `enters` for a land, and what it adds goes to the pool; it is not a mana ability (CR 605.1b needs it to trigger off a mana ability's activation, and a land entering is not one), so once the stack lands (E5a) it goes through it (CR 603.3). Today the fork counts it as it always has, with no stack.
 *  `mana` is the amount per land that entered (the land drop and anything a fetch puts down); `colors` is what it adds. Compiled for the deck's nonland cards and the commanders. */
export interface LandfallTrigger { kinds: "enters"[]; filter: { land: true }; effect: { kind: "add-mana"; mana: number; colors: number } }
/** A PHASE TRIGGER (CR 603.2b: "at the beginning of your upkeep / end step" triggers as the step begins): Phyrexian Arena draws in the upkeep (CR 503), Sinister Gnarlbark in the end step (CR 513). The `amount` of an upkeep trigger is the upkeep share that is no end-step share. */
export interface PhaseTrigger { kinds: ("upkeep" | "end-step")[]; effect: DrawEffect }
/** A PERMANENT'S OWN ENTERS DRAW (CR 603.6a: "when this creature enters, draw a card"): it triggers as the permanent enters and goes on the stack at the next priority (CR 603.3), where it resolves. `amount` is the card's whole once draw, whole or fractional (a gated draw at its weight). An instant or sorcery's draw is no trigger: it is a part of the spell's resolution (`onResolve`). */
export interface EntersDrawTrigger { kinds: "enters"[]; filter: { self: true }; effect: DrawEffect }
export type TriggerDef = LandfallTrigger | PhaseTrigger | EntersDrawTrigger

/** A RITUAL (CR 106.3, 608.2: an instant or sorcery whose effect adds mana as it resolves): the colour mask of each mana it adds (`units`, from `ritualUnits`), or the mask of the one colour it adds per card in an opponent's assumed hand (`perOppCard`, Jeska's Will; `opponentHandRitual`). Both set: `units` wins, as the fork has always read it. Never a source: the mana is born when the spell is cast. */
export interface AddManaEffect { kind: "add-mana"; units: number[] | undefined; perOppCard: number | undefined }
/** LANDS INTO THE HAND (Kodama's Reach: "put one onto the battlefield tapped and the other into your hand"): the search of a land-fetch spell that ALSO puts `count` lands into the hand (`landToHandOf`). Under `castPlainSpells` the land is a real card moved from the library to the hand (owner 2026-12-06); on the frozen path it is only counted by `cardsAvailable`. `names` is the spell's own search pool (`CardDef.searchNames`); the CHOICE of the lands is the policy's (`chooseFetched`). */
export interface SearchHandEffect { kind: "search-hand"; names: ReadonlySet<string>; count: number }
/** A TUTOR (CR 701.23): a non-land spell whose on-cast search finds a card of the deck for the hand. `finds` is the deck's cards its own search filter may find, filled once per deck: the card's printed characteristics against the filter, the test a tutor edge makes (`edges.ts`); a card with no tags is never found. The CHOICE of what to fetch is the policy's (`tutored`, `policy.ts`). */
export interface TutorEffect<S> { kind: "tutor"; finds: ReadonlySet<S> }
export type ResolveEffect<S> = AddManaEffect | SearchHandEffect | TutorEffect<S> | DrawEffect;

/** WHAT A CREATURE CARD PRINTS (CR 208.1: power and toughness; CR 702.90: infect). `power` and `toughness` are a number when the printed value is one (a decimal or negative one too), and "*" for every other: a star (CR 208.2: a characteristic-defining ability or a replacement effect sets it) or a value like 1+* or X, which the engine does not read and
 *  never compares as a number. A card whose printed value is missing (a double-faced card has none on the card, only on its faces) is "*" as well. */
export interface CreatureDef { power: number | "*"; toughness: number | "*"; infect: boolean }
const printedNumber = (p: string | null | undefined): number | "*" => (typeof p === "string" && p.trim() !== "" && Number.isFinite(Number(p)) ? Number(p) : "*");
/** The creature characteristics of a card whose front face is a creature, or null for every other card (see `CardDef.creature`). */
export function creatureOf(dc: DeckCard): CreatureDef | null {
  // CEILING: a double-faced creature's power and toughness live on `card.faces[0]` and are not read, so it is "*" like a star ("*" means both "star" and "not read"); nothing compares them yet and the tutor's power filter excluded these cards before (cb0294f5). Read the face when combat (O2) or the toughness SBA needs it.
  if (!/\bcreature\b/i.test(frontTypeLine(dc.card.typeLine, dc.card.layout, dc.card.keywords))) return null;
  return { power: printedNumber(dc.card.power), toughness: printedNumber(dc.card.toughness), infect: (dc.card.keywords ?? []).some((k) => k.toLowerCase() === "infect") };
}

export interface CardDef<S = unknown> {
  /** Always one entry for a card of the deck or a commander (see `ManaAbility`). */
  manaAbilities: ManaAbility[];
  /** Triggered abilities the engine reads: landfall mana first, then a permanent's enters draw (E5a), then the upkeep and end-step draws (E4d). */
  triggers: TriggerDef[];
  /** The triggered mana abilities (CR 605.1b): a tap bonus. */
  triggeredMana: TappedForManaDef[];
  statics: StaticDef[];
  replacements: ReplacementDef[];
  activated: ActivatedDef[];
  /** A land-fetch spell's search pool; `undefined` on every other card. */
  searchNames: ReadonlySet<string> | undefined;
  /** What the spell does as it resolves (E4c, E4d): empty for every card that is no ritual, tutor, land-to-hand or draw spell. An instant or sorcery's draw (Divination) is a part of its resolution; a PERMANENT's enters draw (Elvish Visionary) is a trigger of the def (`triggers`, CR 603.6a) since E5a, and goes on the stack after the permanent enters. */
  onResolve: readonly ResolveEffect<S>[];
  /** THE PERMANENT THIS CARD IS ONCE IT IS ON THE BATTLEFIELD (E4e; CR 110.1: a card becomes a permanent as it enters; CR 400.1, the battlefield is a zone), for the board-count gates (`gate.ts`): its types, subtypes, mana value and printed power, made once per deck, one object a card (the board's views and the gates' facts are keyed by it). `null` for an instant or a sorcery, which never stays.
   *  Was the fork's `DeckSlot.perm`; a permanent that enters reads it from here. */
  perm: Perm | null;
  /** A CREATURE'S CHARACTERISTICS (E4f; CR 208.1: a creature card prints a power and a toughness; CR 702.90: infect is a static ability), read once per deck: set for EVERY card whose front face is a creature, `null` for every other card. A power or toughness that is no number (CR 208.2: `*`) is "*", so a zero-power creature and a `*` creature are creatures and a land is not.
   *  Was the fork's `DeckSlot.attack`, which kept only a creature with a positive numeric power; that filter is the tutor's, in `policy.ts`. The fork has no combat, so only that choice reads it. */
  creature: CreatureDef | null;
  /** Does the card start the game in the command zone (E4e; CR 408.3, CR 903.6: each player puts their commander from their deck face up into the command zone)? True for a commander, which is priced but never shuffled into the library and is no part of the deck's payable share; false for every card of the library. Was the fork's `DeckSlot.isExtra`. */
  startsInCommand: boolean;
  /** WHICH STATE-BASED ACTIONS A PERMANENT OF THIS CARD CAN BE ACTED ON BY (E5a; `sba.ts`'s `SBA_*` bits): zero for every card today, because the one check built (toughness 0 or less, CR 704.5f) acts only on a fully handled creature (spec A3f) and none is. */
  sba: number;
  /** A creature the toughness check leaves alone for want of a reading (A3f): it prints toughness 0 or less or a star (`sbaOf`). Listed per deck. */
  sbaExempt: boolean;
}
const LOYALTY: ActivationLimits = { loyalty: true, timing: "sorcery", oncePerTurn: true };
const NONE: ReplacementDef[] = [];
const NONE_STATIC: StaticDef[] = [];
const NONE_TRIGGERED: TappedForManaDef[] = [];
const NONE_TRIGGERS: TriggerDef[] = [];
const NONE_RESOLVE: readonly ResolveEffect<never>[] = [];
const landfallTrigger = (mana: number, colors: number): LandfallTrigger => ({ kinds: ["enters"], filter: { land: true }, effect: { kind: "add-mana", mana, colors } });

/** The compiled deck: a def for every card of the deck and every commander, keyed by the deck's slot (E4b: every card has a mana ability), and how many slots fetch (the forced-mana shuffle's bound reads it). */
export interface DeckDefs<S> { of: Map<S, CardDef<S>>; fetchSlots: number; /** The union of every def's `sba`: zero means no permanent of the deck can ever ask for a check, and the engine compiles the check out. */ sbaMask: number; /** The slots (library and commanders) whose defs are `sbaExempt`, in deck order. */ sbaExempt: S[]; /** Every draw the deck's cards can make by turn `forceTurn`: the once draws and a turn's worth of each engine's per-turn draws (the forced shuffle's prefix bound reads it). */ drawBound(forceTurn: number): number }

/** The fetch activation of a def (a fetchland's), or `undefined`. */
export function fetchOf(def: CardDef): FetchActivation | undefined {
  for (const a of def.activated) if (a.effect.kind === "search-put") return a as FetchActivation;
  return undefined;
}
/** The landfall trigger of a def, or `undefined`. */
export function landfallTriggerOf(def: CardDef): LandfallTrigger | undefined {
  for (const t of def.triggers) if (t.kinds[0] === "enters" && "land" in (t as LandfallTrigger | EntersDrawTrigger).filter) return t as LandfallTrigger;
  return undefined;
}

/** WHAT A CARD DRAWS, read back off its def for the turn's loops (one record a card, built once per deck): `once` as it is cast or enters, `upkeep` and `endStep` the two phase triggers' amounts (0 for none), `act` the activated draw, `engine` whether the card stays out to draw again (a phase trigger or an activation). `undefined` for a card that draws nothing. */
export interface DrawFx { once: number; upkeep: number; endStep: number; act: DrawActivation | undefined; engine: boolean; /** `once` is a permanent's enters trigger (it waits for the priority after the permanent enters), not a part of a spell's resolution. */ enters: boolean }
export function drawFxOf(def: CardDef): DrawFx | undefined {
  let once = 0, upkeep = 0, endStep = 0, any = false, engine = false, enters = false;
  for (const e of def.onResolve) if (e.kind === "draw") { once = e.amount; any = true; }
  for (const t of def.triggers) {
    if (t.kinds[0] === "enters") { if ((t as EntersDrawTrigger).filter.self === true) { once = (t as EntersDrawTrigger).effect.amount; any = enters = true; } }
    else if (t.kinds[0] === "upkeep") { upkeep = (t as PhaseTrigger).effect.amount; any = engine = true; }
    else if (t.kinds[0] === "end-step") { endStep = (t as PhaseTrigger).effect.amount; any = engine = true; }
  }
  let act: DrawActivation | undefined;
  for (const a of def.activated) if (a.effect.kind === "draw") { act = a as DrawActivation; any = engine = true; }
  return any ? { once, upkeep, endStep, act, engine, enters } : undefined;
}

/** The ritual effect of a def, or `undefined`. */
export function ritualOf<S>(def: CardDef<S>): AddManaEffect | undefined {
  for (const e of def.onResolve) if (e.kind === "add-mana") return e;
  return undefined;
}
/** The tutor effect of a def, or `undefined`. */
export function tutorOf<S>(def: CardDef<S>): TutorEffect<S> | undefined {
  for (const e of def.onResolve) if (e.kind === "tutor") return e;
  return undefined;
}
/** How many lands the spell puts into the hand: 0 for a card with no such effect. */
export function toHandOf<S>(def: CardDef<S>): number {
  for (const e of def.onResolve) if (e.kind === "search-hand") return e.count;
  return 0;
}

const TO_GRAVEYARD = /\b(?:it|that card|them|those cards) into your graveyard\b/i;
/** A CAST TUTOR'S SEARCH FILTER, or null: an on-cast `search` for a card of yours, priced by `ratesOf` like a draw. A land tutor is an accelerant already (`classifyAccelerant`) and never reaches here. */
function tutorFilter(dc: DeckCard): SubjectFilter | null {
  const abilities = dc.tags?.abilities ?? [];
  const a = abilities.find((x) => x.kind === "on-cast" && x.effect?.kind === "search" && x.effect.subject !== undefined && x.effect.subject.control !== "opp");
  // A SEARCH INTO THE GRAVEYARD IS NOT A TUTOR (Entomb, Buried Alive): the tags carry no destination, so the printed text is asked.
  if (TO_GRAVEYARD.test(dc.card.oracleText ?? "")) return null;
  if (!a || !ratesOf({ ...dc, tags: { ...dc.tags!, abilities: [a] } }).some((r) => r.family === "search" && r.amount > 0 && !r.conditional)) return null;
  // What the filter says the CARD is; where it is and how it arrives are the search's own business.
  const { zone: _z, fromZone: _f, counter: _c, entersTapped: _t, self: _s, other: _o, prepared: _p, ...want } = a.effect!.subject!;
  return want as SubjectFilter;
}

/** What the spell effects are compiled against: `stripDraws` (the option that reads no draw, tutor or land-to-hand spell) and whether a slot is an accelerant (an accelerant that searches is a land tutor, priced as mana, not a tutor). */
export interface SpellContext<S> { /** E5b T4: the clause engine runs the card's draws, searches and puts (`LegacyOptions.clauses`), so none of the three extractors below is read (`drawOf`, `landToHandOf`, `tutorFilter`): the def carries no draw, tutor or land-to-hand effect. Absent: the extractors read as before. */ clauses?: boolean; stripDraws: boolean; isAccelerant(slot: S): boolean; /** The gate weigher a gated draw is read at (`drawOf`); absent reads none. */ gates?: GateWeigher }

/** A source whose mana is restricted to a mana value (`needsMinMV`) is worth its face only in a deck holding nothing below it, else one (as `goldfish.ts`'s own `spendable`). */
function spendable(o: ManaOutput, cheapestNonland: number): ManaOutput {
  if (o.needsMinMV === undefined) return o;
  const { needsMinMV, ...rest } = o;
  return cheapestNonland >= needsMinMV ? rest : { ...rest, amount: 1 };
}

/** THE GATE ITS COLOURS WAIT ON and the colours before it, or nothing. */
function colourGateFields(dc: DeckCard, deck: readonly DeckCard[]): { colourGate: BoardGate | undefined; baseColors: number | undefined } {
  const colourGate = colourGateOf(dc, deck, true);
  return colourGate ? { colourGate, baseColors: colourMaskOf(dc, deck, false, true) } : { colourGate: undefined, baseColors: undefined };
}

/** `slots[i]` is `deck[i]`'s slot; `extras.slots[i]` is `extras.cards[i]`'s (a commander, priced and cast from the command zone). `landsUntapped` is the option that reads every land and every fetched land as untapped: it compiles to no replacement and an untapped search.
 *  A commander gets a mana ability and nothing else: no replacement, no activation and no search pool (a land-fetch commander takes the placeholder path in `legacy.ts`, as it always has). */
export function compileDefs<S>(deck: readonly DeckCard[], slots: readonly S[], landsUntapped: boolean, mana: ManaContext, extras: { cards: readonly DeckCard[]; slots: readonly S[] }, spell: SpellContext<S>): DeckDefs<S> {
  const of = new Map<S, CardDef<S>>();
  const lib = deck.map((d) => ({ typeLine: d.card.typeLine ?? "", name: d.card.name }));
  const { gateDeck, cheapest, vanillaUnread, landColours } = mana;
  let fetchSlots = 0;
  /** What each drawing card of the library draws, in slot order, for `drawBound`: the printed totals, so the bound sums the very numbers it always has. */
  const bounds: { once: number; upkeep: number; act: number }[] = [];
  const hierarchy = buildHierarchy(lib.map((l) => l.typeLine));
  /** Reads no draw, tutor or land-to-hand effect: the falsifier's option, or the clause engine's (E5b T4). The fetch's own search pool (`names`) stays: it is the mana path's colours and the fetchland's activation. */
  const noExtract = spell.stripDraws || spell.clauses === true;
  deck.forEach((dc, i) => {
    const isLand = countsAsLand(dc.card);
    const fetches = fetchesLand(dc);
    if (fetches) fetchSlots++;
    // AN UNREAD LAND WITH NO BASIC LAND TYPE MAKES NO MANA (unit 4.5d): CR 305.6 gives the tap to a basic land type and the engine has read nothing else. It is still a land drop.
    const noMana = vanillaUnread && isLand && isUnreadCard(dc) && colourMaskOf(dc, gateDeck, true, true) === 0;
    const landFixed = isLand && landColours !== undefined;
    const ability: ManaAbility = {
      output: noMana ? { amount: 0 } : spendable(manaOutput(dc, gateDeck, true), cheapest),
      colors: landFixed ? landColours : fetches ? fetchMaskOf(dc, deck) : colourMaskOf(dc, gateDeck, true, true),
      ...(!fetches && !landFixed ? colourGateFields(dc, gateDeck) : { colourGate: undefined, baseColors: undefined }),
      everyLandType: isEveryLandType(dc.card.typeLine, dc.card.oracleText),
      floats: manaFloats(dc, gateDeck, true),
      limits: loyaltyMana(dc, gateDeck, true) ? LOYALTY : undefined,
    };
    const replacements: ReplacementDef[] = isLand && !landsUntapped ? [{ kind: "enters-tapped", cond: classifyLand(dc.card, dc.tags) }] : NONE;
    const names = fetches ? new Set(fetchableLands(dc.card.oracleText ?? "", lib).map((x) => x.name)) : undefined;
    const fetchActivated: ActivatedDef[] = isLand && names !== undefined
      ? [{ cost: { sacrificeSelf: true }, effect: { kind: "search-put", names, tapped: fetchTappedOf(dc) && !landsUntapped, untapsAt: fetchUntapsOf(dc) ? FETCH_UNTAP_LANDS : undefined } }]
      : [];
    // THE SPELL'S EFFECTS AT RESOLUTION (E4c). A land is none of them. The tutor's pool is asked once per deck, of every other card of the deck.
    let onResolve: readonly ResolveEffect<S>[] = NONE_RESOLVE;
    if (!isLand) {
      const out: ResolveEffect<S>[] = [];
      const units = ritualUnits(dc), perOppCard = opponentHandRitual(dc);
      if (units.length > 0 || perOppCard > 0) out.push({ kind: "add-mana", units: units.length > 0 ? units : undefined, perOppCard: perOppCard > 0 ? perOppCard : undefined });
      const toHand = fetches && !noExtract ? landToHandOf(dc) : 0;
      if (toHand > 0) out.push({ kind: "search-hand", names: names!, count: toHand });
      const want = noExtract || spell.isAccelerant(slots[i]!) ? null : tutorFilter(dc);
      if (want) out.push({ kind: "tutor", finds: new Set(slots.filter((_s, j) => j !== i && deck[j]!.tags !== null && subjectMatches(characteristicsSubject(deck[j]!.tags!, deck[j]!.card.name), want, hierarchy))) });
      if (out.length > 0) onResolve = out;
    }
    // THE DRAWS (E4d). A land draws nothing, and `stripDraws` reads none. `drawOf`'s `once` is a cast or a self-enters draw, `upkeep` the draw of an upkeep or end-step trigger, `endStep` the end-step part of it, `activated` a repeatable activation.
    const dr = isLand || noExtract ? null : drawOf(dc, spell.gates);
    let triggers: TriggerDef[] = NONE_TRIGGERS, activated: ActivatedDef[] = fetchActivated;
    const lf = isLand ? 0 : landfallOf(dc, gateDeck, true);
    if (lf > 0) triggers = [landfallTrigger(lf, ability.colors)];
    if (dr) {
      bounds.push({ once: dr.once, upkeep: dr.upkeep, act: dr.activated?.amount ?? 0 });
      const out: ResolveEffect<S>[] = onResolve === NONE_RESOLVE ? [] : onResolve.slice();
      const phase: TriggerDef[] = triggers === NONE_TRIGGERS ? [] : triggers.slice();
      // CEILING: `once` merges a cast draw and a self-enters draw (frozen `drawOf` sums them), so a permanent's whole once draw is its enters trigger (CR 603.6a) and an instant or sorcery's is a part of its resolution, drawn before the same card's fetch or tutor as it always was; the split of one spell's draws and searches into printed order (CR 608.2c) waits for the card form (CF1).
      if (dr.once > 0) { if (permOf(dc) !== null) phase.push({ kinds: ["enters"], filter: { self: true }, effect: { kind: "draw", amount: dr.once } }); else out.push({ kind: "draw", amount: dr.once }); }
      if (out.length > 0) onResolve = out;
      // The upkeep share that is no end-step share, as the game has always taken it (`upkeep - endStep`).
      const up = dr.upkeep - (dr.endStep ?? 0);
      if (up > 0) phase.push({ kinds: ["upkeep"], effect: { kind: "draw", amount: up } });
      if (dr.endStep) phase.push({ kinds: ["end-step"], effect: { kind: "draw", amount: dr.endStep } });
      if (phase.length > 0) triggers = phase;
      if (dr.activated) activated = [{ cost: { mana: dr.activated.mana, pay: dr.activated.cost }, delayed: dr.activated.delayed, effect: { kind: "draw", amount: dr.activated.amount } }];
    }
    const fx = staticFixer(dc);
    const statics: StaticDef[] = fx ? [{ kind: "fixer", mask: colorMask(fx.colours), covers: fx.covers }] : NONE_STATIC;
    const tb = isLand ? undefined : tapBonusOf(dc);
    const creature = creatureOf(dc);
    of.set(slots[i]!, { manaAbilities: [ability], triggers, triggeredMana: tb ? [{ trigger: "tapped-for-mana", need: tb, colors: ability.colors }] : NONE_TRIGGERED, statics, replacements, activated, searchNames: isLand ? undefined : names, onResolve, perm: permOf(dc), creature: creature, startsInCommand: false, sba: sbaOf(creature, dc.tags?.manaLines).sba, sbaExempt: sbaOf(creature, dc.tags?.manaLines).exempt });
  });
  extras.cards.forEach((dc, i) => {
    const ability: ManaAbility = {
      output: spendable(manaOutput(dc, gateDeck, true), cheapest),
      colors: colourMaskOf(dc, gateDeck, true, true),
      ...colourGateFields(dc, gateDeck),
      everyLandType: false,
      floats: manaFloats(dc, gateDeck, true),
      limits: loyaltyMana(dc, gateDeck, true) ? LOYALTY : undefined,
    };
    const tb = tapBonusOf(dc);
    const lf = landfallOf(dc, gateDeck, true);
    const creature = creatureOf(dc);
    of.set(extras.slots[i]!, { manaAbilities: [ability], triggers: lf > 0 ? [landfallTrigger(lf, ability.colors)] : NONE_TRIGGERS, triggeredMana: tb ? [{ trigger: "tapped-for-mana", need: tb, colors: ability.colors }] : NONE_TRIGGERED, statics: NONE_STATIC, replacements: NONE, activated: [], searchNames: undefined, onResolve: NONE_RESOLVE, perm: permOf(dc), creature: creature, startsInCommand: true, sba: sbaOf(creature, dc.tags?.manaLines).sba, sbaExempt: sbaOf(creature, dc.tags?.manaLines).exempt });
  });
  let sbaMask = 0;
  const sbaExempt: S[] = [];
  for (const [slot, def] of of) { sbaMask |= def.sba; if (def.sbaExempt) sbaExempt.push(slot); }
  return { of, fetchSlots, sbaMask, sbaExempt, drawBound: (forceTurn) => bounds.reduce((n, b) => n + b.once + (b.upkeep + b.act) * forceTurn, 0) };
}

/** Does a replacement make the land enter tapped, on this board (CR 614.12)? */
export function entersTappedBy(def: CardDef, board: LandBoard): boolean {
  for (const r of def.replacements) if (entersTapped(r.cond, board)) return true;
  return false;
}
