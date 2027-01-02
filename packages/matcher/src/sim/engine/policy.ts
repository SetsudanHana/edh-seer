/** THE POLICY (spec 2.6): the only module that chooses for us. E4a moves in the choices about LANDS, exactly as `legacy.ts` made them (no choice changed, no random number drawn in another order):
 *  - which land to play: among the lands that enter untapped (the replacement test, `compile.ts`) and whose own gate is met, the one that covers the most colours the hand wants and the board cannot make; else any live land; else any land (`chooseLand`). A land whose gate is unmet is never chosen over one that is met: Temple of the False God
 *    taps for nothing under five lands, so it is played as the fifth land and no earlier (owner 2026-08-25; the gate counts the land itself, hence `lands + 1`);
 *  - which land a search finds (owner rulings 2026-12-06): by need now, then the deck's colour weight (`chooseFetched`), for a fetchland and a fetch spell alike;
 *  - whether to activate a fetchland: at once, as the code has always cracked it (`chooseActivation`).
 *  The rules side (`land.ts`) asks; this module reads the state and draws from the policy stream. One policy is built per run (`makeLandPolicy`; the caller sets `env.lands` for each game); nothing here allocates per call beyond the candidate lists the choice itself makes.
 *
 *  E4f moves in the rest of the choices and the predicates they read (spec 2.6, section 3):
 *  - the PREDICATES, computed once per deck (`markDeck`) and kept in the one per-card record the turn's loops read (`SlotFx`, built by `slotFxOf`), so a site is still ONE read of a card: whether a card is an accelerant (`classifyAccelerant`) and whether it is held, an answer or a protection spell, never cast until O3b (owner 2026-11-29, D1 P5, P6). Neither is a field of the card;
 *  - which spell to cast from the hand, cheapest first, 10-07 order, equal mana value by a policy-stream tie (`chooseAccelerant`, `chooseFixer`, `chooseDrawOrTutor`);
 *  - what a tutor finds (`tutored`, owner 2026-10-07), reading the creature characteristics of the compiled def (CR 208.1, 702.90);
 *  - which cards to cast of the plain spells (`plainRank`, `choosePlainSpells`: `plain-choice.ts`, frozen, is the search; the policy owns the call and its tie ranks) and which card leaves a hand (`discardIndex`: the mulligan's bottom, CR 103.5, and the cleanup discard, CR 514.1; `tradeIndex`: a trigger's discard for a draw).
 *  What stays in `legacy.ts`: the PAYABILITY the plain choice asks (`payableSet`) and the candidate lists it is given, which read the turn's ledger, boards and cast-trigger state (not state this module can see without the stack, E5). */
import type { ExtraCost } from "./extra-cost.js";
import type { BoardGate } from "../../gate.js";
import type { LandBoard } from "../../land-conditions.js";
import type { DeckCard } from "../../types.js";
import { classifyAccelerant, frontTypeLine, pickLand, type Accelerant, type Cost } from "../../goldfish.js";
import { choiceLog, choosePlainFast, chooseWithRituals } from "./plain-choice-fast.js";
import { apart, budgeted, orStopped, searchLimits, searchLog, upTo } from "./search-limits.js";
import { chooseMany, type Many } from "./plain-choice-many.js";
import { choosePlain, type Choice, type ChoiceRitual, type ChoiceSpell, type Payable } from "../plain-choice.js";
import { entersTappedBy, fetchOf, ritualOf, type AddManaEffect, type CardDef, type DrawFx, type FetchActivation, type ManaAbility } from "./compile.js";
import { bottomingIndex, isUnreadCard } from "./legacy-support.js";
import type { Game } from "./state.js";

/** What the choice reads of a card of the deck. */
export interface PolicySlot { name: string; isLand: boolean; cost: Cost | null }
/** IS THE CARD A LAND AND NOTHING ELSE TO US? One with a spell we cast on its front (Valakut Awakening) is a land wherever lands are counted or played (`isLand`), and has a cost: it is a spell wherever spells are cast, paid for, weighed or kept. */
export const onlyLand = (c: { isLand: boolean; cost: Cost | null }): boolean => c.isLand && c.cost === null;

export interface LandPolicyEnv<S extends PolicySlot> {
  game: Game<S>;
  defs: ReadonlyMap<S, CardDef>;
  /** The lands on the battlefield (the view the board keeps), read for their colours and their count. */
  lands: readonly { colors: number; baseColors?: number; colourGate?: BoardGate }[];
  landsBoard(): LandBoard;
  /** The colours a source makes with the board as it stands (a gated source makes its gated colours once its gate holds). */
  nowColors(x: { colors: number; baseColors?: number; colourGate?: BoardGate }): number;
  /** The mana ability of a card (`compile.ts`): what it taps for, and its gate. */
  manaOf(card: S): ManaAbility;
  /** The pips of everything available to the player now (hand, commanders, priced activations). Set each turn by the caller: it reads the turn's own state. */
  needPips: () => number[];
  /** The card is never cast (`SlotFx.extra` null), so its colours are wanted by nobody. */
  waits?(card: S): boolean;
  /** The card is a land with a use in the hand (`handUseOf`): of lands that are worth the same on the battlefield it is played last. */
  later?(card: S): boolean;
  /** `runStream`: the one-stream scheme (`streams: "run"`), where a tie falls to hand order and a pool is rotated by a random offset. */
  runStream: boolean;
  /** The policy stream's next number. */
  rand(): number;
  shuffled<T>(xs: readonly T[]): T[];
  tiePick<T>(xs: readonly T[]): T;
  landWeight(card: S): number;
}

export interface LandPolicy<S> {
  /** The index in the hand of the land to play, or -1 for none. */
  chooseLand(/** Only of these: a land PUT onto the battlefield must be a land card (CR 712.6a), one played need not be. */ among?: (card: S) => boolean): number;
  /** The land(s) a search finds: `bf` for the battlefield, `hand` the ones a split search sends to the hand first. `typesOf`: the cards found must share a land type (Myriad Landscape), so as many as can are found and the need chooses among those. Nothing is removed from the library. */
  chooseFetched(names: ReadonlySet<string>, nToHand: number, typesOf?: (card: S) => readonly string[], /** Chosen from these cards; the library where nothing is said. */ among?: readonly S[], /** One card of each of these two kinds, and nothing more ("a Forest card and a Plains card"). */ kinds?: readonly ReadonlySet<S>[]): { bf: S | undefined; hand: S[] };
  /** The activation to make of a permanent just entered: a fetchland's, at once; none for anything else. */
  chooseActivation(card: S): FetchActivation | null;
}

/** THE CARDS A SEARCH FOR UP TO `n` LANDS FINDS, in the policy's order (E5b-F2; CR 701.23a): `chooseFetched(names, n - 1)` is the call a split fetch spell makes (the card for the hand first, the battlefield card last), so a split fetch and a search for up to N lands choose through the same code. A pool of one finds that one card. */
export function fetchedCards<S>(policy: { chooseFetched(names: ReadonlySet<string>, nToHand: number, typesOf?: (card: S) => readonly string[], among?: readonly S[], kinds?: readonly ReadonlySet<S>[]): { bf: S | undefined; hand: S[] } }, names: ReadonlySet<string>, n: number, typesOf?: (card: S) => readonly string[], kinds?: readonly ReadonlySet<S>[]): S[] {
  const r = policy.chooseFetched(names, n - 1, typesOf, undefined, kinds);
  return r.bf === undefined ? r.hand : [...r.hand, r.bf];
}

export function makeLandPolicy<S extends PolicySlot>(env: LandPolicyEnv<S>): LandPolicy<S> {
  const { game, defs } = env;
  // SPEED (E5b T7): `chooseLand`'s three helpers are made once per policy, not once per call (the choice runs every turn of every game). They read the lands through `env.lands` as the call did (the caller sets it per game and never inside a call).
  const blank = (c: S): boolean =>
    env.manaOf(c).output.needsLands !== undefined && env.lands.length + 1 < env.manaOf(c).output.needsLands!;
  let asked: ((card: S) => boolean) | undefined;
  const isLandCard = (c: S): boolean => c.isLand && (asked === undefined || asked(c));
  const live = (c: S): boolean => isLandCard(c) && !blank(c);
  const anyOf = (ok: (c: S) => boolean): number => { const at: number[] = []; for (let i = 0; i < game.hand.length; i++) if (ok(game.hand[i]!)) at.push(i); return at.length === 0 ? -1 : env.tiePick(at); };
  return {
    chooseLand(among?: (card: S) => boolean): number {
      asked = among;
      // SPEED (#1993): with no land in the hand there is none to play, and a lone one is the answer of all three questions below; none of them draws from the policy stream for fewer than two candidates.
      let only = -1, nLands = 0;
      for (let i = 0; i < game.hand.length && nLands < 2; i++) if (isLandCard(game.hand[i]!)) { only = i; nLands++; }
      if (nLands < 2) return only;
      const board = env.landsBoard();
      const lands = env.lands;
      // COLOUR IS ASKED OF THE HAND BEFORE THE SHUFFLE IS. Among the lands that enter untapped and whose own gate is met, the one that covers the most colours the hand wants and the board cannot make wins; an exact tie is broken at random from the policy stream (`streams: "run"`: hand order, as it was).
      const untappedIdx: number[] = [];
      for (let i = 0; i < game.hand.length; i++) {
        if (live(game.hand[i]!) && !entersTappedBy(defs.get(game.hand[i]!)!, board)) untappedIdx.push(i);
      }
      let boardColors = 0;
      const demandPips: number[] = [];
      // What the lands are weighed by, asked only when there are two to weigh (`pickLand` of one is that one).
      if (untappedIdx.length > 1) {
        for (const l of lands) boardColors |= env.nowColors(l);
        for (const c of game.hand) if (c.cost && env.waits?.(c) !== true) for (const p of c.cost.pips) demandPips.push(p);
      }
      // THE TIE (E1b): `pickLand` keeps the first of an exact tie, so the candidates go in a random policy order; the fallbacks, every candidate equal, a random one of them.
      const order = env.shuffled(untappedIdx), last = env.later === undefined ? [] : order.filter((i) => env.later!(game.hand[i]!));
      const untappedOrder = last.length === 0 ? order : [...order.filter((i) => !last.includes(i)), ...last];
      // All three are asked, in this order, whatever the first answers: each draws from the policy stream.
      return [
        untappedOrder.length > 0
          ? untappedOrder[pickLand(untappedOrder.map((i) => ({ colors: env.nowColors(env.manaOf(game.hand[i]!)) })), boardColors, demandPips)]!
          : -1,
        anyOf(live),
        anyOf(isLandCard),
      ].find((i) => i >= 0) ?? -1;
    },

    // THE CHOICE OF A FETCH (owner rulings 2026-12-06): the pool is the library's lands the fetch's text can find; the hand lands (a split fetch) are chosen first, then the battlefield land; a pool of one gives the battlefield land and nothing to the hand. An exact tie is broken at random from the policy stream:
    // under "perGame" the pool is shuffled (the first tied card of a uniform order is a uniform pick), under "run" it is rotated by a random offset, as it always was. Nothing is removed from the library here.
    chooseFetched(names: ReadonlySet<string>, nToHand: number, typesOf?: (card: S) => readonly string[], among: readonly S[] = game.library, kinds?: readonly ReadonlySet<S>[]): { bf: S | undefined; hand: S[] } {
      const pool0 = among.filter((x) => x.isLand && names.has(x.name));
      // Under "run" the pool is rotated by one random offset (the old scheme, byte for byte; a rotation is NOT uniform over a tied subset). Under "perGame" the pool is in a uniformly random order, so the first of any tied set is a uniform pick from it.
      const rot = env.runStream && pool0.length > 0 ? Math.floor(env.rand() * pool0.length) : 0;
      const cands = env.runStream ? [...pool0.slice(rot), ...pool0.slice(0, rot)] : env.shuffled(pool0);
      let bc = 0;
      for (const l of env.lands) bc |= env.nowColors(l);
      const demand = env.needPips();
      const choose = (): S => { const j = pickLand(cands.map((x) => ({ colors: env.manaOf(x).colors })), bc, demand, cands.map((x) => env.landWeight(x))); const [x] = cands.splice(j, 1); bc |= env.manaOf(x!).colors; return x!; };
      const toHand: S[] = [];
      // THE CARDS SHARE A LAND TYPE (CR 205.3i): one type for all of them. The first is chosen among the lands of a type that has the most to give, up to the number asked for, so a lone Forest is no reason to leave two Islands; a card with no land type (Wastes) shares none and is found alone.
      if (typesOf !== undefined) {
        const count = new Map<string, number>();
        for (const x of cands) for (const y of typesOf(x)) count.set(y, (count.get(y) ?? 0) + 1);
        const most = Math.min(nToHand + 1, Math.max(0, ...count.values()));
        let shared: readonly string[] | undefined = most < 2 ? undefined : [...count].filter(([, k]) => k >= most).map(([y]) => y);
        const only = (): void => { if (shared !== undefined) cands.splice(0, cands.length, ...cands.filter((x) => typesOf(x).some((y) => shared!.includes(y)))); };
        only();
        while (toHand.length <= nToHand && cands.length > 0) { const x = choose(), had = shared; toHand.push(x); shared = typesOf(x).filter((y) => had === undefined || had.includes(y)); only(); }
        return { bf: toHand.pop(), hand: toHand };
      }
      // ONE OF EACH OF TWO KINDS: the first is chosen among the cards that leave one of the other kind to find, so a lone dual is not taken for what every other land could be; with no such pair the best one alone.
      if (kinds !== undefined) {
        const pair = (x: S, y: S): boolean => x !== y && ((kinds[0]!.has(x) && kinds[1]!.has(y)) || (kinds[1]!.has(x) && kinds[0]!.has(y)));
        const open = cands.filter((x) => cands.some((y) => pair(x, y)));
        if (open.length === 0) return { bf: cands.length === 0 ? undefined : choose(), hand: [] };
        const all = cands.splice(0, cands.length, ...open), first = choose();
        cands.splice(0, cands.length, ...all.filter((y) => pair(first, y)));
        return { bf: choose(), hand: [first] };
      }
      // The bound is read once, before the pool shrinks, so a search for N finds N of a pool that holds them.
      const most = Math.min(nToHand, Math.max(0, cands.length - 1));
      for (let k = 0; k < most; k++) toHand.push(choose());
      return { bf: cands.length > 0 ? choose() : undefined, hand: toHand };
    },

    chooseActivation(card: S): FetchActivation | null {
      const d = defs.get(card);
      return d !== undefined && d.activated.length > 0 ? fetchOf(d) ?? null : null;
    },
  };
}

/** WHAT THE POLICY KNOWS OF A CARD BEFORE THE GAME (E4f), computed once per deck by `markDeck`. `accel`: the card is an accelerant (`classifyAccelerant`: a rock, a dork, a land fetch spell, ...), null for a land and for any nonland that is none. `held`: an ANSWER instant or sorcery, or a PROTECTION spell of any type,
 *  never cast under the no-opponents preset (`castPlainSpells`; owner 2026-11-29; D1 P5, P6); undefined otherwise. */
export type HeldKind = "answer" | "protection";
export interface CardMarks { accel: Accelerant | null; held: HeldKind | undefined }
const NO_MARKS: CardMarks = { accel: null, held: undefined };

/** What the marks are read against: the deck a gate is judged in, whether an unread card is read as vanilla, and the names with an answer kind and the protection spells (`sim/held-answers.ts`, the caller's: see `simulateLegacy`). */
export interface MarkContext { gateDeck: readonly DeckCard[]; vanillaUnread: boolean; answers: ReadonlySet<string>; protection: ReadonlySet<string> }

/** MAY THE CARD BE CAST FROM THE HAND WHENEVER WE HAVE PRIORITY: an instant (CR 117.1a) or a card that prints Flash (CR 702.8a; `CardTags.faces`, read from the card's own keyword line, so a card that grants flash or only names it is none)?
 *  A split card or an adventure is asked of every half it can be cast as, for the engine pays the cheaper half and does not say which it cast (Dynamic Soar, the half of Whirlwing Stormbrood, is a sorcery); a transforming card is its front face, and the land on the back of another (Valakut Awakening) is never cast. */
export function castAtInstantSpeed(dc: DeckCard): boolean {
  const flash = dc.tags?.faces?.filter((f) => f.keywords.some((k) => k.name === "flash")).map((f) => f.face) ?? [];
  return frontTypeLine(dc.card.typeLine, dc.card.layout, dc.card.keywords).split("//").every((line, i) => flash.includes(i) || /\binstant\b/i.test(line) || (i > 0 && /\bland\b/i.test(line)));
}

/** THE PREDICATES OF EVERY CARD OF A DECK, in deck order (`library[i]` is `deck[i]`'s) and the commanders' (`commanders[i]` is `extras[i]`'s; a commander is priced and may be an accelerant, never held). A card that is held is a nonland that is read (an unread card is vanilla under `vanillaUnread` and held never):
 *  protection whatever its type (equipment and auras included), an answer only as an instant or a sorcery on its front face (owner 2026-11-29: a permanent with an answer ability is cast as a permanent and its answer goes unused). A name in both sets is an answer. */
export function markDeck(deck: readonly DeckCard[], isLand: (i: number) => boolean, extras: readonly DeckCard[], ctx: MarkContext): { library: CardMarks[]; commanders: CardMarks[] } {
  const { gateDeck, vanillaUnread, answers, protection } = ctx;
  const library = deck.map((dc, i): CardMarks => {
    if (isLand(i)) return NO_MARKS;
    const name = dc.card.name;
    const held = !(vanillaUnread && isUnreadCard(dc)) && (protection.has(name) || (answers.has(name) && /\b(?:instant|sorcery)\b/i.test(frontTypeLine(dc.card.typeLine, dc.card.layout, dc.card.keywords))))
      ? (protection.has(name) && !answers.has(name) ? "protection" as const : "answer" as const) : undefined;
    return { accel: classifyAccelerant(dc, gateDeck, true, true), held };
  });
  const commanders = extras.map((dc): CardMarks => ({ accel: classifyAccelerant(dc, gateDeck, true, true), held: undefined }));
  return { library, commanders };
}

/** WHAT THE TURN'S HAND LOOPS ASK OF A CARD, one record a card, built once per deck (`slotFxOf`; speed: the loops run for every hand card of every turn, so a site takes ONE lookup and reads fields): its static fixer, its ritual (E4c), its tutor and its draw (the clause engine's marks only; a def carries neither),
 *  and the policy's marks (E4f): `accel` and `held`. `plain` is a card with none of the first four. Every card with none of the six shares `PLAIN_FX`. */
export interface SlotFx<S> { fixer: boolean; ritual: AddManaEffect | undefined; tutor: ReadonlySet<S> | undefined; draw: DrawFx | undefined; plain: boolean; accel: Accelerant | null; held: HeldKind | undefined;
  /** EXTRA COSTS (`extra-cost.ts`): the additional cost paid as the card is cast, asked before its mana; null: the card is never cast (`SpellCost.waits`). Such a card is never `plain`. */
  extra?: ExtraCost | null;
  /** #1993: cast after the turn's other plays and by no other step (`castAfter`, `legacy.ts`): `wheel` throws our hand away (`wheels.ts`), `loot` draws as many cards as the hand holds and discards as many, `x` draws or finds lands by the X paid. `made`: its X only makes tokens, and it is cast last of all (`spendLeft`). */
  after?: "wheel" | "loot" | "x" | "made";
  /** #1993: a spell that draws, or finds lands, by a number of our board, cast in its own step but only once that number is three (`LEAST`, `counts.ts`). */
  least?: true }
export const PLAIN_FX: SlotFx<never> = { fixer: false, ritual: undefined, tutor: undefined, draw: undefined, plain: true, accel: null, held: undefined };

/** The record of every card of the compiled deck: its def's effects and its marks (`marks` is read per slot, a slot absent from it has none). */
export function slotFxOf<S>(defs: ReadonlyMap<S, CardDef<S>>, marks: ReadonlyMap<S, CardMarks>): Map<S, SlotFx<S>> {
  const out = new Map<S, SlotFx<S>>();
  for (const [s, def] of defs) {
    const fixer = def.statics.length > 0, ritual = ritualOf(def);
    const m = marks.get(s) ?? NO_MARKS;
    const plain = !fixer && ritual === undefined;
    out.set(s, plain && m.accel === null && m.held === undefined ? PLAIN_FX : { fixer, ritual, tutor: undefined, draw: undefined, plain, accel: m.accel, held: m.held });
  }
  return out;
}

/** WHICH OF THE CARDS TO SPARE ARE GIVEN UP FIRST, with `lands` lands in the hand: a land and nothing else, and then the dearest spell. The last land is none. */
export function tradeTies(spare: readonly { isLand: boolean; manaValue: number; cost: Cost | null }[], lands: number): number[] {
  const land = lands > 1 && spare.some(onlyLand), worth = (c: (typeof spare)[number]): number => (onlyLand(c) || (c.isLand && lands <= 1) ? -1 : c.manaValue), top = Math.max(0, ...spare.map(worth));
  return spare.flatMap((c, i) => ((land ? onlyLand(c) : worth(c) === top) ? [i] : []));
}

/** What the choices read of a card of the deck. */
export interface ChoiceSlot { isLand: boolean; manaValue: number; cost: Cost | null }
export type CanAfford = (mv: number, cost?: Cost | null) => boolean;

export interface ChoiceEnv<S extends ChoiceSlot> {
  game: Pick<Game<S>, "hand" | "library">;
  defs: ReadonlyMap<S, CardDef<S>>;
  /** The record of a card (`slotFxOf`); a deck with nothing to record shares `PLAIN_FX`. */
  fxOf(s: S): SlotFx<S>;
  /** Can the additional cost of `c` be paid from the hand and the board now (`SlotFx.extra`)? Asked only of a card that has one. */
  extraReady?(c: S, extra: ExtraCost | null): boolean;
  /** ...and is what a held answer needs still payable once it is (a permanent given up may feed a source that counts it)? Asked of a card whose mana the turn can pay. */
  staysPayable?(c: S, extra: ExtraCost): boolean;
  /** Would `c`, a card with `SlotFx.least`, draw or find enough now? */
  enough?(c: S): boolean;
  /** The commanders (priced and cast from the command zone): what a tutor wants to reach. */
  commanders: readonly S[];
  /** Does the deck hold a card of each kind (a library card or, for `accel`, a commander)? A deck with none asks no card (the loops are hot). */
  any: { accel: boolean; fixer: boolean; drawOrTutor: boolean };
  runStream: boolean;
  /** `memoCheck`: the plain choice is made by the frozen search too, and compared. */
  check?: boolean;
  rand(): number;
  shuffled<T>(xs: readonly T[]): T[];
  tiePick<T>(xs: readonly T[]): T;
  /** What the cheapest first is asked of, where that is not the mana value: in a deck whose permanents make spells cost less. */
  priceOf?(c: S): number;
  /** The last turn a card that waits in exile may be played on (`Infinity` for one of the hand), in a deck that has such cards: of two that cost the same the one that goes first. */
  ends?(c: S): number;
}

/** WHAT IS ASKED OF THE GAME before a card is taken into the hand (`ChoicePolicy.taken`). */
export interface TakeAsk<S> {
  /** Without a land taken, this turn or the next has no land drop. */
  short: boolean;
  /** Those of these lands that are still of use, with `instead` the card taken if none is: more mana or a colour of it is wanted for the commander, a spell of the hand or `instead`, or something of ours in play gives a card, a land or a token for each land. Asked only where `short`. */
  useful(lands: readonly S[], instead: S | undefined): readonly S[];
  /** Those of these lands that make a colour the commander or a spell of the hand wants, where nothing of ours in play or in the hand makes it. */
  missing(lands: readonly S[]): readonly S[];
  /** Does it give cards or mana? */
  gives(c: S): boolean;
  /** The land of these that covers the most colours wanted. */
  landOf(lands: readonly S[]): S | undefined;
  /** Could it be cast this turn or next? */
  soon(c: S): boolean;
  /** Is it a permanent that goes on giving cards, lands or tokens? */
  payoff(c: S): boolean;
  /** The mana the next turn makes. */
  mana: number;
}
export interface ChoicePolicy<S> {
  /** A new game: the per-game ranks of the discard are forgotten. */
  newGame(): void;
  /** The index in `hand` of the card that leaves it, in the mulligan's bottoming order (a land when the hand holds five or more, else the costliest nonland), the first of equals under "run" and a per-game random rank otherwise. */
  discardIndex(hand: readonly S[]): number;
  /** The index in `spare` of the card a trigger trades for a draw ("you may discard a card. If you do, draw": owner 2026-12-24, extra land first), or -1 for none: a land while another of the hand's `lands` stays in it, else the costliest nonland, never the last land. Equals by the ranks of `discardIndex`. */
  tradeIndex(spare: readonly S[], lands: number): number;
  /** The index in the hand of the accelerant to cast, cheapest first (equal mana value by a tie-break), a held card never, or -1. */
  chooseAccelerant(canAfford: CanAfford): number;
  /** The same for a fixer that makes no mana of its own (Prismatic Omen). */
  chooseFixer(canAfford: CanAfford): number;
  /** The cheapest card of the hand that passes `ok`, which asks its mana too. */
  chooseCheapest(ok: (c: S) => boolean): number;
  /** The same for a draw spell or a tutor. */
  chooseDrawOrTutor(canAfford: CanAfford): number;
  /** What a tutor finds among the library cards in `may` (owner 2026-10-07): a land when the hand holds none; an accelerant while the board makes less than the commander costs (no commander: the dearest spell in hand); else the biggest creature the next turn can cast; else the cheapest card it may find.
   *  A card that waits for its additional cost (`SlotFx.extra` null) is found only when nothing else can be, by the same rule: the search is mandatory when any card fits, and it is still a card to discard.
   *  CEILING: a tutor that puts the card onto the battlefield (Natural Order) is read as one to hand, the slower direction. */
  tutored(may: ReadonlySet<S>, production: () => number): S | undefined;
  /** THE CARD TAKEN INTO THE HAND of those a card shows us (#1993; the owner's rule of 2026-12-26: play as a good player would, payoffs first): a land where a land drop of this turn or the next would be missed and the land is still of use (`TakeAsk.useful`), or where it makes a colour we want and have no source of (`missing`), unless the card instead of it can be cast this turn or next and gives cards or mana; else, of the cards we could cast this turn or next, a payoff, an accelerant while the next turn makes less than the commander costs, the dearest, a held answer; else the card the hand gives up last (`discardIndex`: the cheapest spell, then a land). A card that waits for its cost only when nothing else is there. Equals by the ranks of `discardIndex`. Undefined of none. */
  taken(from: readonly S[], ask: TakeAsk<S>): S | undefined;
  /** IS ONE OF THESE WORTH TAKING: would `taken` take one by more than its last rule, a card we could cast this turn or next or a land it wants? Asks and changes nothing: no rank is drawn. */
  worth(from: readonly S[], ask: TakeAsk<S>): boolean;
  /** The tie ranks of the plain choice, asked BEFORE its candidates are built: under a per-game stream a uniformly random rank for every candidate index; none under "run" or when there is nothing to break. */
  plainRank(nSpells: number, nRituals: number, nCandidates: number): ((i: number) => number) | undefined;
  /** The set of plain spells and rituals to cast (`plain-choice.ts`). `floor`: a set worth no more is of no use to the caller, and with no ritual it need not be looked for: the answer is then no spell and that total. */
  choosePlainSpells(spells: readonly ChoiceSpell[], rituals: readonly ChoiceRitual[], mana: number, payable: Payable, rank: ((i: number) => number) | undefined, floor?: number, many?: () => Many | null): Choice;
}

export function makeChoicePolicy<S extends ChoiceSlot>(env: ChoiceEnv<S>): ChoicePolicy<S> {
  const { game, defs, fxOf, tiePick } = env;
  // THE DISCARD'S TIES: a per-game RANK on every card, one number from the policy stream drawn the first time the card is a candidate and kept for the rest of the game; the end-of-turn peek and the next cleanup read the same ranks, so they cut the same cards.
  const rank = new Map<S, number>();
  const rankOfSlot = (c: S): number => { let r = rank.get(c); if (r === undefined) { r = env.rand(); rank.set(c, r); } return r; };
  const firstRanked = (h: readonly S[], ties: readonly number[]): number => {
    let best = ties[0]!;
    for (const i of ties) if (rankOfSlot(h[i]!) < rankOfSlot(h[best]!)) best = i;
    return best;
  };
  /** The index of the cheapest card of the hand that passes `ok` (by mana value; ties by `tiePick`), or -1. `ok` is asked in hand order, once per card. */
  const cheapestInHand = (hand: readonly S[], ok: (c: S) => boolean): number => {
    let ties: number[] = [];
    for (let i = 0; i < hand.length; i++) {
      const c = hand[i]!;
      if (!ok(c)) continue;
      const by = ties.length === 0 ? 0 : env.priceOf === undefined ? c.manaValue - hand[ties[0]!]!.manaValue : env.priceOf(c) - env.priceOf(hand[ties[0]!]!);
      if (ties.length === 0 || by < 0) ties = [i];
      else if (by === 0) ties.push(i);
    }
    if (env.ends !== undefined && ties.length > 1) { const first = Math.min(...ties.map((i) => env.ends!(hand[i]!))); ties = ties.filter((i) => env.ends!(hand[i]!) === first); }
    return ties.length === 0 ? -1 : tiePick(ties);
  };
  // The turn's payability is asked of the policy by argument; the `ok` of each step is built once, not per call.
  let afford: CanAfford = () => false;
  const payable = (c: S, f: SlotFx<S>): boolean => (f.extra === undefined || env.extraReady!(c, f.extra)) && afford(c.manaValue, c.cost) && (f.extra == null || env.staysPayable === undefined || env.staysPayable(c, f.extra));
  const okAccel = (c: S): boolean => { const f = fxOf(c); return f.accel !== null && f.held === undefined && (f.least === undefined || env.enough!(c)) && payable(c, f); };
  const okFixer = (c: S): boolean => { const f = fxOf(c); return f.accel === null && !onlyLand(c) && f.held === undefined && f.fixer && payable(c, f); };
  const okDraw = (c: S): boolean => { const f = fxOf(c); return f.held === undefined && !onlyLand(c) && (f.draw !== undefined || f.tutor !== undefined) && (f.least === undefined || env.enough!(c)) && payable(c, f); };
  /** The first of the cheapest by `key`, the tie by the policy stream (the library's order is the shuffle, so "the first" of equals would be a game-stream pick). */
  const minTies = (xs: S[], key: (s: S) => number): S | undefined => {
    let ties: S[] = [];
    for (const s of xs) { if (ties.length === 0 || key(s) < key(ties[0]!)) ties = [s]; else if (key(s) === key(ties[0]!)) ties.push(s); }
    return ties.length === 0 ? undefined : tiePick(ties);
  };
  /** The mana we build up to: what the commander costs, or with none the dearest spell in hand. */
  const wanted = (): number => { const commanders = env.commanders.filter((e) => fxOf(e).extra !== null); return commanders.length > 0 ? Math.max(...commanders.map((e) => e.manaValue)) : Math.max(0, ...game.hand.filter((c) => !onlyLand(c) && fxOf(c).extra !== null).map((c) => c.manaValue)); };
  return {
    newGame(): void { rank.clear(); },
    discardIndex(h: readonly S[]): number {
      if (env.runStream) return bottomingIndex(h);
      let ties: number[] = [];
      if (h.filter((c) => c.isLand).length >= 5) ties = h.flatMap((c, i) => (onlyLand(c) ? [i] : []));
      else {
        for (let i = 0; i < h.length; i++) {
          if (h[i]!.isLand) continue;
          if (ties.length === 0 || h[i]!.manaValue > h[ties[0]!]!.manaValue) ties = [i];
          else if (h[i]!.manaValue === h[ties[0]!]!.manaValue) ties.push(i);
        }
      }
      if (ties.length === 0) return bottomingIndex(h);
      return firstRanked(h, ties);
    },
    tradeIndex(spare: readonly S[], lands: number): number {
      const ties = tradeTies(spare, lands);
      return ties.length === 0 ? -1 : env.runStream ? ties[0]! : firstRanked(spare, ties);
    },
    chooseAccelerant(canAfford: CanAfford): number {
      if (!env.any.accel) return -1;
      afford = canAfford;
      return cheapestInHand(game.hand, okAccel);
    },
    chooseCheapest: (ok) => cheapestInHand(game.hand, ok),
    chooseFixer(canAfford: CanAfford): number {
      if (!env.any.fixer) return -1;
      afford = canAfford;
      return cheapestInHand(game.hand, okFixer);
    },
    chooseDrawOrTutor(canAfford: CanAfford): number {
      if (!env.any.drawOrTutor) return -1;
      afford = canAfford;
      return cheapestInHand(game.hand, okDraw);
    },
    tutored(may: ReadonlySet<S>, production: () => number): S | undefined {
      const fits = game.library.filter((s) => may.has(s)), castable = fits.filter((s) => fxOf(s).extra !== null), there = castable.length > 0 ? castable : fits;
      if (there.length === 0) return undefined;
      const cheapest = (xs: S[]): S | undefined => minTies(xs, (s) => s.manaValue);
      if (!game.hand.some((c) => c.isLand)) { const land = minTies(there.filter((s) => s.isLand), () => 0); if (land) return land; }
      if (production() < wanted()) { const accel = cheapest(there.filter((s) => fxOf(s).accel !== null)); if (accel) return accel; }
      const next = production() + 1;
      // THE BIGGEST CREATURE the next turn can cast: the printed power of the compiled def's creature (CR 208.1). One with no power to attack with (0, or a star the engine does not read, CR 208.2) is never the target by power.
      const power = (s: S): number => { const c = defs.get(s)!.creature; return c !== null && typeof c.power === "number" ? c.power : 0; };
      const body = minTies(there.filter((s) => power(s) > 0 && s.manaValue <= next), (s) => -power(s));
      return body ?? cheapest(there.filter((s) => !onlyLand(s))) ?? tiePick(there);
    },
    taken(from: readonly S[], ask: TakeAsk<S>): S | undefined {
      const most = (xs: readonly S[], key: (s: S) => number): S | undefined => { if (xs.length === 0) return undefined; const top = Math.max(...xs.map(key)); return xs[firstRanked(xs, xs.flatMap((s, i) => (key(s) === top ? [i] : [])))]; };
      const dearest = (xs: readonly S[]): S | undefined => most(xs, (s) => s.manaValue), cheapest = (xs: readonly S[]): S | undefined => most(xs, (s) => -s.manaValue);
      const lands = from.filter((s) => s.isLand), spells = from.filter((s) => !onlyLand(s)), open = spells.filter((s) => fxOf(s).extra !== null);
      const soon = open.filter((s) => ask.soon(s)), cast = soon.filter((s) => fxOf(s).held === undefined);
      const best = dearest(cast.filter((s) => ask.payoff(s))) ?? (cast.some((s) => fxOf(s).accel !== null) && ask.mana < wanted() ? cheapest(cast.filter((s) => fxOf(s).accel !== null)) : undefined) ?? dearest(cast) ?? cheapest(soon) ?? cheapest(open);
      let wantedLands = ask.short && lands.length > 0 ? ask.useful(lands, best) : [];
      if (wantedLands.length === 0 && lands.length > 0 && !(best !== undefined && ask.soon(best) && ask.gives(best))) wantedLands = ask.missing(lands);
      return wantedLands.length > 0 ? ask.landOf(wantedLands) : best ?? ask.landOf(lands) ?? cheapest(spells);
    },
    worth(from: readonly S[], ask: TakeAsk<S>): boolean {
      const open = from.filter((s) => !onlyLand(s) && fxOf(s).extra !== null), lands = from.filter((s) => s.isLand);
      if (open.some((s) => ask.soon(s))) return true;
      // With no card to cast soon, a land is asked for beside the card that would be taken instead: the cheapest.
      const instead = open.reduce<S | undefined>((a, s) => (a === undefined || s.manaValue < a.manaValue ? s : a), undefined);
      return lands.length > 0 && ((ask.short && ask.useful(lands, instead).length > 0) || ask.missing(lands).length > 0);
    },
    plainRank(nSpells: number, nRituals: number, nCandidates: number): ((i: number) => number) | undefined {
      if (env.runStream || nSpells === 0 || nSpells + nRituals <= 1) return undefined;
      // SPEED (#1993): the indices are written by a loop (`Array.from` with a mapper went through the iterator machinery at every plain step).
      const idx: number[] = [];
      for (let i = 0; i < nCandidates; i++) idx.push(i);
      const perm = env.shuffled(idx);
      const r = new Array<number>(perm.length);
      perm.forEach((v, k) => { r[v] = k; });
      return (i: number): number => r[i]!;
    },
    choosePlainSpells(spells, rituals, mana, payable, rankOf, floor = 0, many): Choice {
      if (rituals.length > 0) return chooseWithRituals(spells, rituals, mana, payable, rankOf);
      const stopped = searchLog.choices, pick = choosePlainFast(spells, mana, payable, rankOf, floor, many);
      if (env.check === true) {
        // A choice that stopped at its limit is held against nothing, and counted so.
        if (searchLog.choices !== stopped) { searchLog.choicesUnchecked++; return pick; }
        const long = choiceLog.many, how = !long && many !== undefined && spells.length > 1 && spells.every((s) => s.helps) ? many() : null, counted = how === null ? null : apart(() => budgeted(() => chooseMany(spells, mana, payable, rankOf, floor, how), () => null));
        if (counted !== null && JSON.stringify(counted) !== JSON.stringify(pick)) throw new Error(`policy: the plain choice is ${JSON.stringify(pick)} and the one by the count says ${JSON.stringify(counted)}`);
        // CEILING: the frozen search does not end on a big hand (#2120), so a choice of more than twelve spells made by the count has no reference.
        if (long && spells.length > 12) { searchLog.choicesUnchecked++; return pick; }
        const ref = orStopped(() => choosePlain(spells, rituals, mana, upTo(searchLimits.choiceCheck, payable), rankOf));
        if (ref === undefined) { searchLog.choicesUnchecked++; return pick; }
        searchLog.choicesChecked++;
        if (ref.total <= floor && floor > 0 ? pick.total !== floor || pick.spells.length > 0 : JSON.stringify(ref) !== JSON.stringify(pick)) throw new Error(`policy: the plain choice is ${JSON.stringify(ref)} and the fast one says ${JSON.stringify(pick)}`);
      }
      return pick;
    },
  };
}
