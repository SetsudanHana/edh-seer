/** WHAT THE MATCHER KNOWS ABOUT THE RULES, EXECUTABLE (roadmap AC10, 2026-09-09). The tagger twin
 *  is `packages/tagger/src/derive/rules-invariants.test.ts`; same shape, same ratchet: every rule
 *  cited in this package's source is ASSERTED here, TESTED elsewhere (named), or PROSE. */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test } from "vitest";
import type { CardTags } from "@edh-seer/tagger";
import { impliedEvents } from "./implied.js";
import { markCommander } from "./commander.js";
import { pairReasonsAcrossFaces } from "./edges.js";
import type { DeckCard, Hierarchy } from "./types.js";

const ASSERTED = new Set(["111.7", "114.1", "903.3", "712.8d"]);
const TESTED: Record<string, string> = {
  "602.5b": "sim/engine/clause-limits.test.ts (CF3a) — a restriction on an activated ability's use ('Activate only if ...') is `Unit.limits`: a board count is the activation's gate (Bonders' Enclave), any other condition refuses the unit by name (`limits: if <kind> (engine)`)",
  "603.2b": "sim/engine/trigger-asks.test.ts — a trigger at the beginning of a step of our turn is queued as the step begins, once each",
  "505.1a": "sim/engine/trigger-asks.test.ts — the first main phase is one step and the second another; a trigger of one is not one of the other",
  "400.7": "sim/engine/trigger-asks.test.ts — a permanent that comes back is a new object: its once-each-turn limit starts again",
  "603.2h": "sim/engine/clause-limits.test.ts (CF3a) — 'Do this only once each turn' and a trigger's once-a-turn limits refuse a unit whose header was not read whole (`limits: once-per-turn (engine)`); sim/engine/trigger-asks.test.ts — where it was, the engine honours them, each its own rule",
  "117.1b": "interaction-order.test.ts — an activated ability can be used any time its controller has priority, so it is instant speed for the order of bounce and phasing (Karakas, Vodalian Illusionist; #1891)",
  "116.2b": "interaction-order.test.ts — turning a face-down creature face up is a special action at any time its controller has priority, so a 'when turned face up' bounce is instant speed (Echo Tracer, Exit Specialist; #1891)",
  "117.1a": "interaction-order.test.ts — a non-instant spell is cast at sorcery speed, so a non-flash creature's 'When you cast this spell' is not instant speed (Depth Defiler; #1891)",
  "702.110a": "interaction-order.test.ts — exploit triggers on the entering, so a non-flash creature's exploit bounce is not instant speed (Sidisi's Faithful; #1891)",
  "702.140d": "interaction-order.test.ts — a mutate trigger fires as the mutating creature spell resolves, so it has the card's casting speed (Pouncing Shoreshark, flash; #1891)",
  "702.49a": "interaction-order.test.ts — ninjutsu is an activated ability, so a ninja's enters trigger is instant speed (Moonsnare Specialist; #1891)",
  "709.5e": "interaction-order.test.ts — unlocking a Room half is a sorcery-speed special action, so an unlock trigger is not instant speed (Bottomless Pool; #1891)",
  "716.2a": "interaction-order.test.ts — a Class level is gained as a sorcery, so a level trigger is not instant speed (Monk Class; #1891)",
  "502.4": "interaction-order.test.ts — nobody has priority in the untap step, so a trigger that fires when a permanent phases in is not instant speed (Shimmering Efreet; #1891)",
  "111.6": "opp-token-qualifiers-1831.test.ts — a token isn't a card, so a static over the spells or cards an opponent owns in exile applies to no token node (Draugr Necromancer; #1831)",
  "303.7": "waterbend-count.test.ts — a Role is an Aura, not a creature, so a Role token maker feeds no creature-token count (Unassuming Sage, Cut In; #1815)",
  "701.67a": "waterbend-count.test.ts — waterbend is paid by tapping artifacts AND creatures: an artifact demand, and a creature demand fed by tokens and their makers (#1815)",
  "114.3": "summed-count.test.ts — an emblem has no types, so no planeswalker or creature count counts it: the Ajani emblem feeds no board count (#811)",
  "704.5g": "damage-fill-1734.test.ts — lethal damage destroys the creature: damage at creatures records a death flagged conditional, and a reason built on it weighs below a certain one (#1734)",
  "708.3": "face-down-1682.test.ts — a card put onto the battlefield face down is turned face down before it enters, so it satisfies no 'When this creature enters'; a class trigger still hears the 2/2 (#1682)",
  "107.4f": "copy-source.test.ts — a Phyrexian mana symbol is paid with 2 life, so Verrak (copies an ability paid with life) reaches Birthing Pod (#1650)",
  "721.2a": "lines.test.ts — a Station row's threshold counts charge counters, so a Station trigger row is no loop line (#1349)",
  "605.1b": "sim/engine/mana-defs.test.ts — a tap bonus (Forsaken Monument, Leyline of Abundance, Crypt Ghast, Nissa) compiles to a triggered mana ability on tapped-for-mana, on a deck card and on a commander (E4b)",
  "604.2": "sim/engine/timings.test.ts — a static fixer (Chromatic Lantern) changes the colours a land taps for from the turn it enters, so a spell needing it is cast that turn (E4b)",
  "611.3a": "sim/engine/timings.test.ts — a static fixer is not locked in at cast: it applies at any moment it is on the battlefield, including the turn it entered (E4b)",
  "603.5": "sim/engine/clause-may.test.ts — an optional triggered ability (Solemn Simulacrum's \"you may search ...\", \"you may draw\") goes on the stack and the choice is made as it resolves: the clause executor runs the run of may steps as one choice (E5b-F1)",
  "608.2d": "sim/engine/clause-may.test.ts — a choice an effect offers is announced while applying it: a run of consecutive may steps is ONE choice, a no skips all of it and the steps after still run (E5b-F1)",
  "701.23a": "sim/engine/clause-search-n.test.ts — a search for up to two or three basic lands (Explosive Vegetation, Nissa's Renewal) finds up to that many and the put after it moves them all (E5b-F2)",
  "701.23b": "sim/engine/clause-search-n.test.ts — a search may find fewer: a library with one basic finds one, with none finds none (E5b-F2)",
  "603.2": "sim/engine/timings.test.ts — a tap bonus (Nissa) triggers from the turn it enters; landfall counting after the source enters is measured by sim-engine-move --mode timings, not asserted here (E4b); sim/engine/clause-union-trigger.test.ts — \"whenever this creature or another enchantment you control enters\" (Eidolon of Blossoms) fires on the card itself AND on another enchantment, never on a non-enchantment (E5b-F7)",
  "723.3": "sim/engine/counted-amounts.test.ts — a prepare spell is never cast from the card: Defacing Duskmage as cast draws nothing (#1993)",
  "608.2h": "sim/engine/counted-amounts.test.ts — a number a clause counts is worked out once, as its step is applied (#1993)",
  "107.3a": "sim/engine/x-paid.test.ts — an X spell that draws cards is cast for the X its caster chooses: all the mana that is left (#1993)",
  "107.3m": "sim/engine/x-paid.test.ts — the creature an X spell becomes finds lands for the X it was cast for (Sporocyst, #1993)",
  "107.1b": "sim/engine/counted-amounts.test.ts — a count that would be negative is zero (#1993)",
  "121.2c": "sim/engine/counted-amounts.test.ts — of \"each player draws\" and \"target player draws\" the simulator plays our own cards (#1993)",
  "121.2": "sim/engine/clause-run.test.ts — SYN-DRAWBACK: 'draw two cards' is two draws, each its own `draw` event (draw, draw, discard)",
  "514.3a": "sim/engine/clause-run.test.ts — SYN-DRAWBACK: a trigger a cleanup discard sets off gets priority and the cleanup repeats (the one-turn caveat in that fixture)",
  "701.24": "sim/engine/clause-run.test.ts — Wood Elves: the search's shuffle step emits its event (a no-op on the library, CEILING in clause-exec.ts)",
  "701.9a": "sim/engine/clause-run.test.ts — SYN-DRAWBACK: a discard moves the card from the hand to the graveyard and emits `discard`",
  "701.9b": "sim/engine/clause-random-discard.test.ts — a discard the effect makes random (Gamble, Desperate Ravings) is picked by the game stream, not by the discarder: a constant game stream picks the same slot of the hand in every trial whatever the policy stream says, and the cards picked are spread over the hand instead of following the cleanup chooser's rank order",
  "603.10a": "sim/engine/clause-zones.test.ts — a leaves-the-battlefield clause looks back in time: a sacrificed Thalakos Seer's own clause fires after it has left the board, and draws (E5b T3)",
  "903.9a": "sim/engine/clause-zones.test.ts — a sacrificed commander goes to the graveyard and its owner puts it back into the command zone as a state-based action; it is cast again (E5b T3)",
  "107.5": "sim/engine/clause-activations.test.ts — {T} in an activation cost taps this permanent, and one already tapped cannot pay it: the activation says whether it taps its own source (Bonders' Enclave does, Spectral Sailor does not); commit.test.ts — the tap is a step of the turn's payments, refused when the source is tapped already",
  "602.1a": "sim/engine/clause-activations.test.ts — the activation cost is what stands before the colon: every part of it is paid or the ability is refused (Greed's 2 life, War Room's life by colours)",
  "602.5": "sim/engine/clause-activations.test.ts — an ability prohibited from being activated cannot be begun: a limit the engine cannot check keeps it off (Augur il-Vec's upkeep, Endless Atlas's three lands with one name)",
  "602.2b": "sim/engine/clause-zones.test.ts — a fetchland's sacrifice is a cost paid as the ability is activated: a sacrifice listener's trigger resolves before the fetched land enters (E5b T3)",
  "609.3": "sim/engine/clause-zones.test.ts — a sacrifice with no land to sacrifice does nothing, and a mill past the end of the library puts what is there (E5b T3)",
  "603.3": "sim/engine/stack.test.ts — a trigger waits while a spell or ability resolves and goes on the stack only at the next priority; landfall mana (Lotus Cobra, Omnath) compiles to an ordinary enters trigger, not a mana ability (mana-defs.test.ts)",
  "116.3": "sim/engine/stack-landfall.test.ts — a land play is a special action and the player receives priority after it: Lotus Cobra's landfall trigger for a played land waits for it, and a fetched land's follows the fetchland's ability",
  "903.7": "sim/engine/sba.test.ts — a Commander game starts at 40 life, and a new game starts over at 40",
  "119.4": "sim/engine/sba.test.ts — a life payment is made only when the total covers it, and the policy refuses an optional one that would take ours to 0 (owner r3, Q12)",
  "119.3": "sim/engine/sba.test.ts — a mandatory loss adjusts the total and asks a check",
  "704.5a": "sim/engine/sba.test.ts — a mandatory loss or a mandatory payment to 0 asks a check (SBA_LIFE) and the next priority runs it; the legacy hook's once-a-game guard (`lifeLost`, `mandatoryLossGames`) lives in a closure of simulateLegacy and has no test seam, so it is NOT asserted here (E5b)",
  "704.5f": "sim/engine/sba.test.ts — the toughness check kills a marked permanent of toughness 0 or less and only that; a creature printing toughness 0 (Walking Ballista) or a star (Tarmogoyf) is exempt and listed, and no def of the deck is marked (A3f)",
  "503.1a": "sim/engine/clause-run.test.ts — SYN-UPKEEP: an upkeep draw clause fires as each upkeep begins (once a turn from T2); its trigger is queued, put on the stack and resolved before anything is drawn, so the draw is in its resolution",
  "603.6a": "sim/engine/clause-run.test.ts — SYN-ETB: the enters draw clause fires once, as the permanent enters: the spell resolves, then the trigger is queued, put and resolved with no stack event or draw between",
  "603.3b": "sim/engine/clause-run.test.ts — SYN-SIMULTANEOUS: clause triggers that fire together are queued, put on last-first and resolve first-queued first; sim/engine/stack.test.ts — simultaneous triggers are put on the stack in the controller's order; ours is the order they were queued (today's order), so the first queued resolves first",
  "117.3b": "sim/engine/stack.test.ts — a player receives priority after a spell or ability resolves: the triggers that waited go on the stack then",
  "117.3d": "sim/engine/end-step-spend.test.ts — SYN-STUB: a player who does nothing passes and the next in turn order receives priority, so after seat 3 passes in its end step we may activate abilities (the hold-up arm cracks its ramp there)",
  "117.4": "sim/engine/stack.test.ts — all players pass in succession (ours is the only pass): the top of the stack resolves, and priority with nothing waiting does nothing",
  "117.5": "sim/engine/stack.test.ts — state-based actions are checked first, repeated until none is performed, and only then do the waiting triggers go on the stack",
  "704.3": "sim/engine/stack.test.ts — the check is made when a player would get priority, and only when something asked for one",
  "405.2": "sim/engine/stack.test.ts — each object is put on top of all those already there",
  "405.5": "sim/engine/stack.test.ts — the top (last-added) object resolves, and resolving any other is a defect",
  "601.2i": "sim/engine/stack.test.ts — a cast trigger goes on the stack above its spell, resolves first and leaves the spell on the stack; sim/engine/stack-casts.test.ts — every spell the sim casts (accelerant, ritual, land-fetch spell, free spell, plain creature and sorcery) is put on the stack as it is cast and resolves (Sol Ring, Llanowar Elves, Kodama's Reach, Dark Ritual, Prophetic Prism)",
  "601.2c": "sim/engine/clause-rulings.test.ts — R2: a spell that needs a target chosen on casting (Slice in Twain, Dismiss, Exclude, Deathsprout) runs nothing in a goldfish that has no opponent's object to target, and stays refused",
  "603.1": "partners-core.test.ts — a claimsNothing ability is still a triggered ability: a copier is offered the copies|triggered key (#1253)",
  "113.6": "implied.test.ts — a creature only under a condition enters, attacks and connects as no creature; its cast stays a creature spell (#797)",
  "118.8": "sim/engine/extra-cost.test.ts — a spell's mandatory additional cost is the cost of the card's spell clauses, no clause that runs (Thrill of Possibility, Big Score)",
  "118.3b": "sim/engine/extra-cost-run.test.ts — 0 life can always be paid: War Room under a colourless commander draws for its mana and no life is lost",
  "903.4f": "sim/engine/extra-cost-run.test.ts — with no commander a cost that counts the colours of its identity is unpayable, so War Room is never used and the not-run list says so",
  "118.8b": "sim/engine/extra-cost.test.ts — an optional additional cost holds no card back (Gorex, the Tombshell)",
  "601.2h": "sim/engine/extra-cost.test.ts — partial payments are not allowed: a card whose additional cost is unread or has no payment waits in the hand (Demand Answers, Skaab Ruinator); sim/engine/extra-cost-run.test.ts — Village Rites is cast only with a creature to sacrifice, which leaves before the cast",
  "118.6": "castability.test.ts — a card with no mana cost is refused; a {0} card and a multi-face card are not (#978)",
  "108.4": "type-grant-class.test.ts — a card in a library or graveyard has no controller, so a grant over 'artifacts you control' is used only by battlefield readers of the type (#1568)",
  "702.37": "edges.test.ts — a card with morph can be face down: it meets 'a face-down creature you control' (#896 task 3)",
  "702.168": "edges.test.ts — a card with disguise can be face down, as morph (#896 task 3)",
  "702.8a": "block-grants-1708.test.ts — flash granted to an instant is a no-op: no keyword-grant pair onto an instant-only card (#1708)",
  "702.74a": "implied.test.ts — evoke sacrifices the creature as it enters",
  "702.66": "implied.test.ts — delve is a graveyard demand (the descend tags, no edge)",
  "704.5m": "edges.test.ts — a producer removing what an Aura enchants supplies the Aura's own dies trigger",
  "613.4b": "base-pt-class.test.ts — a class set of base power and toughness pairs with what it upgrades and with power payoffs, not with every creature (#1572)",
  "109.2": "base-pt-class.test.ts — a power reader reads creatures on the battlefield: a cast trigger, a creature spell and a blocker are no reader (#1572)",
  "614": "edges.test.ts — CR 614 multiplier still edges the maker, never the token",
  "601.2f": "edges.test.ts — keeps it when the consumer has an ADDITIONAL COST",
  "704.5j": "edges.test.ts — copy: a token copy of a legend fires its entry trigger AND its death trigger",
  "707.2": "edges.test.ts — copy: a NONLEGENDARY consumer gets the entry and never the legend rule",
  "700.4": "zones.test.ts — dies stays dies (CR 700.4)",
  "700.2": "sim/engine/clause-modal.test.ts — a card with a bulleted list of options after \"choose one\" is modal and runs ONE option (Aether Channeler: the draw, never the token or the bounce); choose two stays refused (E5b-F7); sim/engine/many-modes.test.ts — \"choose one or more\" runs every mode the engine can run whole (Black Market Connections: the Treasure and the card)",
  "700.2a": "sim/engine/clause-modal.test.ts — a mode that cannot be chosen (one the engine cannot run whole: a token, a return of a target, a drawback) is never chosen, and a card with no runnable mode is refused (E5b-F7)",
  "700.2b": "sim/engine/clause-modal.test.ts — the mode of a modal triggered ability is chosen as it is put on the stack: the policy's pick is fixed and read from no game state, so it is the same at that moment (Aether Channeler's enters trigger; E5b-F7); sim/engine/many-modes.test.ts — of a \"choose one or more\" at least one is chosen, the cheapest where all of them cost more life than we spare",
  "700.2d": "sim/engine/many-modes.test.ts — more than one mode may be chosen and none of them twice: one Treasure and one card for one trigger (Black Market Connections)",
  "207.2c": "similar.test.ts — ability words are not keywords (CR 207.2c); tagger derive/ability-word-1993.test.ts — a listed ability word is no reason to leave a unit unread, a flavor word or Max speed still is",
  "700.11": "deck-fit.test.ts — a permanent card put into your graveyard from anywhere is a descent, so a creature dying meets the descend condition (#1166)",
  "701.10e": "edges.test.ts — a doubler of other creatures' counters feeds a self counter doubler; a self doubler does not (#1438)",
  "701.11": "edges.test.ts — a tripler of other creatures' counters is read like a doubler (Triple, by analogy with 701.10e; #1438)",
  "701.17a": "partners-core.test.ts — a mill also supplies the general graveyard put, one way only",
  "707.12": "subject.test.ts and stolen-cast-pairs.test.ts — a cast copy of an opponent's card is made where that card is, never in your hand: Osgood's Paradox hears it (Reversal of Fortune, Flawless Forgery, #1608)",
  "701.57a": "stolen-cast-pairs.test.ts — discover digs your own library, so its cast is of a card you own: Talrand and Quintorius Kand's 'from exile' hear it, 'a spell you don't own' (Nita, Vaan) does not (Trumpeting Carnosaur, #1608)",
  "108.3": "stolen-cast-pairs.test.ts — a card's owner is the player who started the game with it in their deck: a deck card's own cast is a spell you own, so 'a noncreature spell you don't own' never hears Lightning Bolt (Don Andres, the Renegade, #1609)",
  "111.2": "enters-owner-1737.test.ts — the player who creates a token is its owner: a token you create is never an opponent's permanent, so Raise the Alarm's Soldiers are not heard by Brainstealer Dragon (#1746)",
  "400.3": "end-step-exile-pairs.test.ts — a card in an opponent's graveyard is owned by that opponent, so Gruesome Encore's put fires no deck-mate's own enters trigger (#1502); subject.test.ts and stolen-cast-pairs.test.ts — a card an opponent owns is never in YOUR hand, so its cast is 'from anywhere other than your hand' (Osgood, Operation Double, #1596)",
  "608.3": "enters-owner-1737.test.ts — a permanent spell becomes a permanent as it resolves: your cast of a card an opponent owns (Gonti, Thief of Sanity) enters under your control, owned by them, and Brainstealer Dragon hears it (#1750)",
  "112.2": "stolen-cast-pairs.test.ts — a copy you cast of an opponent's card is a spell you own, yet it copies their card, so Flawless Forgery fires no deck-mate's own cast trigger (#1594)",
  "400.1": "partners-core.test.ts — a graveyard leave keys apart from a battlefield leave (AK6)",
  "205.3i": "sim/engine/land-search.test.ts — basic lands that share a land type: two Forests, never a Forest and an Island (#1993); rules.test.ts — tutor.text refuses a search whose subject is only a land type (land types are the CR 205.3i list: Gate, Desert, Cave, Town ...), #1266",
  "700.12": "implied.test.ts — isOutlaw is the five CR 700.12 creature types",
  "722.3": "prepared: implied.ts preparedAbilities", "722.3a": "only a card with a prepare spell takes the designation", "722.3d": "a prepare spell's cast is a prepared spell (SubjectFilter.prepared)",
  "111.10u": "resource tokens: Lander, Mutagen, Vibranium, Heartwood (archetypes.ts RESOURCE_TOKENS)",
  "111.10": "sim/engine/tokens.test.ts — the predefined tokens (Treasure, Clue, Food, Blood) are made as artifacts of their subtype, each entering on its own (#1993)",
  "111.10b": "sim/engine/token-abilities.test.ts — a Clue is {2} and a card, a Blood {1}, a discarded land and a card, a Food 3 life, each token gone as the cost is paid (#1993)",
  "111.10a": "sim/engine/tokens.test.ts — a Treasure is a colourless artifact: Fateful Discovery hears it enter, Scrapheap hears it go, and sacrificed it is one mana of any colour (an eight-drop on six lands and two of them; #1993)",
  "111.4": "sim/engine/tokens.test.ts — a token with no name of its own is named by its subtype and the word Token (#1993)",
  "111.7": "sim/engine/creature-tokens.test.ts — a Thopter given up sends its sacrifice, leave and die events and is nowhere after them, and what watches a creature die hears it (#1993)",
  "701.7a": "sim/engine/tokens.test.ts — creating two tokens puts two onto the battlefield at once, one batch for 'one or more tokens' (Marneus Calgar; #1993)",
  "704.5d": "sim/engine/tokens.test.ts — a token that leaves sends its events and is in no graveyard (Perilous Research; #1993)",
  "704.5q": "sim/engine/type-counts.test.ts — a creature with as many -1/-1 counters as +1/+1 has none left, so a count of creatures with a +1/+1 counter leaves it out (#1993)",
  "111.1": "edges.test.ts — a token is never cast (CR 111.1), so it is never reduced",
  "702.16j": "interaction-fog.test.ts — protection from everything prevents all damage dealt to the player, so Teferi's Protection and The Stasis Coffin say 'so all damage to you is prevented' (#1886)",
  "903.5b": "legality.test.ts — 903.5b flags a repeated nonbasic",
  "903.4b": "legality.test.ts — 903.4b a card that chooses its colour",
  "702.124": "partners.test.ts — 702.124a/c",
  "702.124m": "legality.test.ts — Doctor's companion needs a Time Lord Doctor and nothing else",
  "702.124i": "legality.test.ts — a Partner group pairs by its LABEL, and never across two different labels",
  "614.1a": "edges.test.ts — a damage replacement whose result is a mill / counters is no triggered ability: no copies:triggered, no trigger doubling (#1465)",
  "614.1c": "edges.test.ts — an UNTYPED enters emit does not reach a clone (a clone replaces its own entry)",
  "702.90b": "deck-math.test.ts — infect damage to a player is poison, not life: the whole-table combat speed leaves infect out (#1056)",
  "702.164c": "wincon.test.ts — toxic gives N poison counters in addition to the damage: N read off the text (#1056 poison)",
  "122.1": "wincon.test.ts — a counter stays on the player, so poison adds up across turns (#1056 poison)",
  "701.34a": "wincon.test.ts — proliferate adds one to each player who already has poison (#1056 poison); sim/engine/clause-proliferate.test.ts — proliferate (Tezzeret's Gambit, Contentious Plan, Kiora's Dambreaker) gives one additional counter of each kind to every permanent of ours that has counters and none that hurt it: a +1/+1 counter grows by one, a -1/-1 or stun counter is passed over, a permanent with none changes nothing; opponents and players are not modelled",
  "704.5c": "wincon.test.ts — ten poison counters and a player loses: the poison route's threshold (#1056)",
  "103.5c": "goldfish.test.ts — the first mulligan in multiplayer is free: every simulated game takes a fresh seven before going to six",
  "103.8c": "wincon.test.ts — no first-turn draw skip in multiplayer, so an opponent's library on our turn t is 92 - t (#1056 mill)",
  "704.5b": "wincon.test.ts — a player loses on the draw from an empty library, so a library at 0 is the mill kill (#1056); sim/engine/sba.test.ts — a draw from an empty library is counted (draws and games) in the sim and the game goes on to its last turn",
  "508.1a": "commander-damage.test.ts, zones.test.ts — a creature attacks only with haste or controlled since the turn began, so the commander-damage turn assumes haste and says so (#1056); only a creature attacks, so no tag is attacks:any (#1088)",
  "508.1c": "cant-attack-1685.test.ts — a creature whose own text says it can't attack supplies no implied `attacks`; 'can't attack unless' / 'alone' still does (#1685)",
  "510.1a": "cant-attack-1685.test.ts — only an attacking or blocking creature assigns combat damage, so a creature barred from both supplies no combat-damage (#1685)",
  "702.3b": "defender-1753.test.ts — a creature with defender can't attack, so it supplies no implied `attacks` but still blocks; a card whose own text gets round defender keeps it (#1753)",
  "509.1a": "edges.test.ts — only a creature blocks, so every creature supplies `blocks` (implied.ts) and a generic or self blocks trigger needs no supplier (#1373)",
  "509.1h": "edges.test.ts — the game makes an attacking creature blocked, so no card supplies `becomes-blocked` and a becomes-blocked payoff forms no edge (#1375)",
  "802.2": "deck-math.test.ts — attackers split across opponents, so three opponents' 40 is a floor for the board's combat speed (#1056)",
  "702.9c": "edges.test.ts — a redundant keyword (flying) the card already prints is not granted again; dethrone stacks",
  "702.108a": "edges.test.ts — prowess reads as the creature getting +1/+1, and only a noncreature spell feeds it",
  "118.12": "sim/engine/land-search.test.ts — Springbloom Druid gives up a land as its trigger resolves, or nothing happens (#1993); sim/engine/trigger-pay.test.ts — a trigger's \"you may pay {1}. If you do, ...\" and \"you may discard a card. If you do, ...\" are costs paid as it resolves: the effect runs once for each payment made and never without one (T2, #1993)",
  "118.12a": "rate.test.ts — the payment that stops an effect is the rate's fallback, floor 0 (Rhystic Study)",
  "606.5": "rate.test.ts — a loyalty cost is not mana; the ability has no rate (Teferi, Temporal Pilgrim)",
  "702.40a": "sim/engine/clause-cast-copy.test.ts — storm copies the spell for each spell cast before it, so a Storm card is refused whole, not run once (Radstorm, Sprouting Vines, Weather the Storm)",
  "702.69a": "sim/engine/clause-cast-copy.test.ts — gravestorm copies the spell too: refused with storm (Follow the Bodies)",
  "702.78a": "sim/engine/clause-cast-copy.test.ts — conspire copies the spell too: refused with storm (Ghastly Discovery)",
  "701.21a": "rate.test.ts — a self-sacrifice activation is priced by the cast it already carries (Courier's Briefcase, Sunbeam Spellbomb); clause-sacrifice-class.test.ts — a spell that sacrifices a land or a permanent names its class and sacrifices one of ours, nothing when none (Roiling Regrowth, Perilous Research)",
  "701.25a": "mechanisms.test.ts, buckets.test.ts — a surveil puts \"any number\" of the cards into the graveyard, possibly none, so it joins no graveyard category and no bucket (#721)",
  "714.3": "edges.test.ts — a Saga carries lore counters, so it can satisfy a counter-presence condition (AL4)",
  "714.3a": "edges.test.ts — a Saga enters with a lore counter, so it feeds a remove-a-counter cost (issue #511)",
  "702.24a": "sim/engine/clause-activations.test.ts — cumulative upkeep charges for the permanent at each of our upkeeps, which the engine does not play: a card with an activation that has it is refused (Survivor of the Unseen)",
  "702.30a": "sim/engine/clause-activations.test.ts — echo sacrifices the permanent at our next upkeep unless its cost is paid, which the engine does not play: refused beside an activation (Urza's Blueprints)",
  "702.26a": "sim/engine/own-text.ts — phasing takes the permanent away every other turn of ours, which the engine does not play: it satisfies no \"if you control ...\" (own-text.test.ts, the keywords)",
  "702.18a": "sim/engine/board-counts.test.ts — a creature with shroud is no target of ours, so a draw by \"the power of target creature you control\" does not count it (#1993)",
  "702.72a": "sim/engine/own-text.test.ts — champion sacrifices the permanent unless another is exiled, which the engine does not play: it satisfies no \"if you control ...\" (Changeling Hero)",
  "704.5s": "sim/engine/own-text.test.ts — a Saga is sacrificed after its last chapter, which the engine does not play: it satisfies no \"if you control ...\" (Urza's Saga)",
  "702.32a": "sim/engine/clause-activations.test.ts — fading sacrifices the permanent when its counters are gone, which the engine does not play: refused beside an activation (Rejuvenation Chamber)",
  "702.63a": "sim/engine/clause-activations.test.ts — vanishing, the same with time counters: refused beside an activation (synthetic)",
  "702.24": "edges.test.ts — cumulative upkeep carries age counters, same (AL4)",
  "702.139": "legality.test.ts — 702.139a: one companion only, and a card with no Companion ability cannot be one",
  "702.139a": "legality.test.ts — 702.139a: one companion only",
  "702.139b": "legality.test.ts — 702.139b: a companion's condition counts the COMMANDER as part of the starting deck",
  "903.11a": "legality.test.ts — 903.11a: a companion may not share a name with the deck nor leave the commander's identity",
  "903.5a": "legality.test.ts — 903.5a counts COPIES; Yorion can never be met in a 100-card format",
  "702.179a": "gate.test.ts — a player with start your engines! and no speed has speed 1: a max-speed gate is never met before turn 4",
  "702.179d": "gate.test.ts — speed rises once each turn while under 4: a max-speed gate is met from turn 4, in any deck (owner 2026-10-13)",
  "702.73a": "legality.test.ts — 702.73a: Kaheera accepts a changeling as every creature type",
  "712.8a": "legality.test.ts — 712.8a: Umori reads a double-faced card by its FRONT face",
  "702.145b": "reanimate-self-etb.test.ts — a DAYBOUND card enters transformed at night, so its back face is reachable from a graveyard return (Howlpack Piper)",
  "202.3e": "sim/engine/trigger-filter.test.ts — a spell's X counts in its mana value on the stack and the engine does not say which was chosen, so \"mana value 3 or less\" never hears a cast with {X} (Blaze); a discarded card and a permanent have X at 0",
  "712.6a": "sim/engine/trigger-filter.test.ts — off the battlefield and the stack a double-faced card is its front face: Extus is white and black, though the stored colours are both faces'",
  "709.3b": "sim/engine/trigger-filter.test.ts — on the stack a split card is one half: a trigger on a cast must hold for each half (Fire // Ice is no spell of mana value 4)",
  "709.4": "sim/engine/trigger-filter.test.ts — everywhere else a split card is its halves combined: Fire // Ice discarded has mana value 4",
  "709.4d": "sim/engine/trigger-filter.test.ts — a fused spell is both halves combined, so a filter must hold for that too (Breaking // Entering, 8)",
  "105.2c": "sim/engine/trigger-filter.test.ts — a colorless object has no color: 'a colorless spell' hears Walking Ballista and a devoid card, no coloured one",
  "205.1a": "sim/engine/trigger-filter.test.ts — a removed card type takes its subtypes with it: a God below its devotion is no God on the battlefield",
  "712.6c": "sim/engine/more-triggers.test.ts — a permanent with its front face up has only that face's characteristics, so the back's trigger draws nothing (Invasion of Theros // Ephara, Ever-Sheltering)",
  "712.9": "sim/engine/more-triggers.test.ts — a modal double-faced card played as a land has that face up, so no creature enters (Kazandu Mammoth // Kazandu Valley)",
  "603.2c": "edge-magnitude.test.ts — a batched ('one or more') consumer hears the whole batch once, so the magnitude caps at one; sim/engine/clause-union-trigger.test.ts — an ability triggers once each time its trigger event occurs: the card itself entering, an enchantment itself, fires the union trigger once, not once for the self part and once for the class part (Eidolon of Blossoms; E5b-F7)",
  "603.12": "reflexive-sacrifice.test.ts — a reflexive sacrifice trigger hears only its own card's sacrifice, never another card's outlet (#1565)",
  "202.3": "stats.test.ts — mana value is a whole number, so a mana-value parity test holds and 0 is even (#713)",
  "712.14": "faces.test.ts — a card putting itself back onto the battlefield enters FRONT face up unless transformed (#715)",
  "305.7": "mana-colour-sources.test.ts — a land that makes every land a Swamp or a Forest (Urborg, Yavimaya) is one itself: it taps for that colour (#1169)",
  "402.2": "goldfish-plain.test.ts — 402.2: the hand is cut to its maximum size, seven, at cleanup, in the mulligan's bottoming order (discardToSeven)",
  "605.3a": "sim/engine/payment-faults.test.ts — a mana ability is used whenever we have priority: a source a spell of the turn gives up (Commander Greven il-Vec), or one that counts it (Gaea's Cradle), is tapped before it goes, and the set is cast with that mana",
  "903.8": "sim/engine/payment-faults.test.ts — the commander tax: a commander cast again from the command zone costs {2} more for each time it was cast from there that game (Commander Greven il-Vec, who gives himself up), and its printed cost again in the next game",
  "106.4": "sim/pay-reference.test.ts — 106.4: the mana pool carries what a payment leaves to the next payment of the same phase, so one Sol Ring (two mana) pays two {1}; sim/pay-pool.test.ts and sim/engine/pool-pay.test.ts (SYN-POOL) check the sim's payment against it",
  "514.1": "goldfish-held-up.test.ts — 514.1: at cleanup the active player discards to their maximum hand size; the hand held with mana up is the one the cleanup leaves, after the end-step draw (CR 513), checked against the next turn's cut in the game itself",
  "500": "sim/engine/turn.test.ts — the turn is walked step by step, each step a StepBegin/StepEnd pair",
  "502": "sim/engine/turn.test.ts — the untap step is the first step of the turn",
  "502.3": "sim/engine/board.test.ts — 502.3: every permanent untaps in the untap step (a land that entered tapped is tapped on its own turn and untapped on every later one)",
  "608.2n": "sim/engine/board.test.ts — 608.2n: a resolved instant or sorcery goes to the graveyard, so the zone check finds every card of the deck in exactly one zone at every step",
  "116.2a": "sim/engine/land.test.ts — playing a land is a special action: the land goes from the hand to the battlefield, counts against the turn's land plays, and a `land-play` event follows",
  "305.2": "sim/engine/land.test.ts — one land play a turn: a second land is refused while `landsAllowed` is 1, and allowed when the turn allows two; a land a search puts onto the battlefield is no play",
  "305.3": "sim/engine/extra-cost-run.test.ts — no land is played when it isn't our turn: a land drawn at the end step before our turn may be discarded for a cost with the land play unused (Trade Routes)",
  "305.4": "sim/engine/clause-hand-put.test.ts — a land card put onto the battlefield from the hand (Growth Spiral, Eureka Moment, Lessons from Life) is no land play: turn 1 has one `land-play` event and two lands enter; with no land card in the hand nothing happens",
  "401.4": "sim/engine/clause-library-put.test.ts — cards put onto the library in one position at once (Brainstorm, Brainsurge, Riverwise Augur, Dream Cache): the owner chooses their order, so the chooser puts the cards the hand can best spare deepest and the last one put is the next card drawn; a Dream Cache that may choose top or bottom takes the bottom",
  "701.24b": "sim/engine/clause-library-top.test.ts — a tutor that puts its card on top after the shuffle (Mystical, Worldly, Vampiric Tutor): the found card is not in the shuffle and is the next card drawn; with no card of its class in the library nothing is put",
  "701.24g": "sim/engine/clause-library-top.test.ts — the shuffle and the put into a certain position are one result: the tutor's card sits on top of the library (the shuffle leaves the library as it is, the card goes on top)",
  "701.20e": "sim/engine/clause-library-top.test.ts — looking at the top three cards and putting them back in any order (Ponder) leaves the library as it was and the draw after it runs",
  "716.4": "sim/engine/clause-lands.test.ts — an adventurer card has only its normal characteristics but on the stack as an Adventure: casting Beanstalk Wurm or Beorn runs no clause of the Adventure half (Plant Beans, Till and Tend), the creature's own triggers still run",
  "514.2": "sim/engine/clause-lands.test.ts — an additional land play (Explore, Urban Evolution) lasts the turn it is made: turn 1 plays two lands and turns 2 and 3 one each, the allowance is reset at the start of our next turn",
  "611.2a": "sim/engine/clause-lands.test.ts — an effect lasts as long as the spell that makes it says (\"this turn\"): the land-play step carries `duration: end-of-turn` and is read whole",
  "614.12": "sim/engine/land.test.ts — a land that enters tapped does so as it enters: a tapland enters tapped, a checkland tapped on an empty board and untapped under its condition",
  "106.3": "sim/engine/spell-effects.test.ts — a ritual (Dark Ritual, Jeska's Will) is an instant or sorcery whose effect adds mana as it resolves: the def's `onResolve` carries the add-mana effect",
  "602.2": "sim/engine/stack-casts.test.ts — a fetchland's activation (Polluted Delta) is put on the stack as an ability and resolves",
  "208.1": "sim/engine/policy.test.ts — a creature card prints a power and a toughness and the compiled def carries both (Serra Angel 4/4, Wurmcoil Engine 6/6, Wall of Roots 0/5, a zero-power creature that is still a creature); a card that is no creature carries none",
  "208.2": "sim/engine/policy.test.ts — a star in the printed power or toughness (Tarmogoyf, power a star) is carried as \"*\", never a number, and such a creature is never the tutor's target by power",
  "702.90": "sim/engine/policy.test.ts — infect is a static ability the creature's keywords list: Glistener Elf's def says infect, Serra Angel's does not",
  "103.5": "sim/engine/policy.test.ts — the mulligan's bottom and the cleanup discard are the policy's one choice (a land when the hand holds five or more, else the costliest nonland), its ties by a rank drawn once a card",
  "110.1": "sim/engine/zones.test.ts — a card becomes a permanent as it enters: a creature (Llanowar Elves), an artifact (Sol Ring) and a land (Forest, Command Tower) carry the permanent they become in the def; an instant (Lightning Bolt) carries none",
  "408.3": "sim/engine/zones.test.ts — the command zone holds a commander, which is no card of the library: its def starts in the command zone, and no library card's does",
  "903.6": "sim/engine/zones.test.ts — a commander starts the game in the command zone (Atraxa), its permanent compiled, and is not in the deck's library defs",
  "701.21": "sim/engine/board.test.ts — 701.21: a sacrificed fetchland goes to the graveyard and the land it found is the permanent that enters",
  "503": "sim/engine/turn.test.ts — the upkeep step follows the untap step",
  "504": "sim/engine/turn.test.ts — the draw step follows the upkeep step",
  "504.1": "sim/engine/turn.test.ts — the draw step's handler runs between its StepBegin and StepEnd",
  "505": "sim/engine/turn.test.ts — the precombat and postcombat main phases, one each, either side of combat",
  "506.1": "sim/engine/turn.test.ts — declare blockers and combat damage are skipped when no creature attacked, and run when one did",
  "507": "sim/engine/turn.test.ts — beginning of combat follows the precombat main phase",
  "508": "sim/engine/turn.test.ts — declare attackers follows beginning of combat",
  "509": "sim/engine/turn.test.ts — declare blockers sits between declare attackers and combat damage",
  "510": "sim/engine/turn.test.ts — combat damage follows declare blockers",
  "511": "sim/engine/turn.test.ts — end of combat is the last combat step and runs with no attackers",
  "513.1": "sim/engine/turn.test.ts — the end step follows the postcombat main phase; seat 3's end step is the stub after our cleanup",
  "514": "sim/engine/turn.test.ts — the cleanup step is the last step of the turn",
  "700.5": "sim/engine/scaling.test.ts — devotion to a colour is the mana symbols of that colour among the costs of the permanents on the battlefield (Karametra's Acolyte: {3}{G} 1, {1}{G}{G} 2, {1}{G} 1)",
  "202.2": "sim/engine/scaling.test.ts — an object's colours include those of its mana cost: a land and a colourless artifact add none to 'for each color among permanents you control' (Faeburrow Elder)",
  "202.2e": "sim/engine/scaling.test.ts — a colour indicator makes the object each colour it denotes: the colours come from the card's own `colors`, not the cost (factsOf)",
  "604.3": "sim/engine/scaling.test.ts — a characteristic-defining ability ('is all colors'): Transguild Courier is each colour, so Faeburrow Elder with it out counts 5",
  "202.2d": "sim/engine/scaling.test.ts — a hybrid or Phyrexian symbol counts for each of its colours (factsOf)",
  "305.6": "land-score.test.ts — a basic land type is a mana ability: a shock land printed with reminder text only makes both its colours (#767); goldfish-unread.test.ts — an unread land (no tags) taps for one mana of the colours of its basic land types and no other: a Triome makes any one of its three, a land of no basic type makes none (#1982)",
};
const PROSE: Record<string, string> = {
  "106.1b": "mana colours", "107.4c": "hybrid mana", "107.14": "energy symbol is a counter on a player (subject.test asserts the player-counter gate)", "114.2": "emblem recipient (tagger asserts it)", "118.7": "costs paid once", "118.9": "alternative costs: the held-instant reserve reads the printed mana cost until CF3 (legacy.ts, the CEILING: on the held-instant reserve)",
  "120.3": "damage to a player", "202.3b": "mana value of a split card", "205.2a": "type line", "205.3": "subtypes", "205.4a": "supertypes",
  "302.6": "a creature's summoning sickness", "702.10": "haste (not read by the activations: a hasty creature's {T} ability waits a turn)", "305.1": "land play", "500.5": "unspent mana empties as a step ends (sim/pay-reference.test.ts: the pool empties between phases; sim/pay-pool.test.ts)", "715.3": "an adventurer card is played as either half", "722.3c": "a prepare spell is cast from a copy in exile", "501": "beginning phase", "513": "end step (an end-step draw lands before the cleanup discard: goldfish-plain.test.ts asserts the order)",
  "603.4": "intervening if", "603.6c": "leaves the battlefield", "613": "layers: OPEN", "613.1f": "layer 6: ability-adding and ability-removing effects (edges.ts, a granted ability applies once on the battlefield)", "700.6": "historic",
  "700.8": "party", "700.9": "modified", "701.17": "mill", "701.22": "scry", "701.25": "surveil",
  "701.34": "proliferate", "701.5": "cast (tagger asserts the emit)", "701.6": "counter (verbs.ts: counter-spell reads \"counters a spell\")", "702": "keyword abilities", "702.179": "speed", "702.62": "suspend (goldfish.ts: a suspended card is never cast from hand for its printed cost)", "704.5d": "a token in a graveyard ceases to exist",
  "704.5s": "Saga sacrifice", "708.2": "face-down 2/2", "709.5i": "a Room fully unlocked", "702.124k": "Choose a Background",
  "903": "Commander", "903.10a": "commander damage", "903.2": "a Commander deck", "903.4": "colour identity",
  "110.2a": "edges punishesItsActor: the player an effect instructs to put a permanent is its putter; the CEILING there reads the permanent's controller instead (Yavimaya Dryad, #1591)",
  "113.3": "edges: the copy-ability pass reads the other card's ability kinds (AC12; edges.test asserts Strionic, Gogo, Tawnos)",
  "605.3b": "edges: 'activated' excludes mana abilities in the copy-ability pass (AC12)",
  "605.1a": "tagger derive.test.ts — Llanowar Wastes' damage rider is stamped mana-rider, which abilityIsKind counts as no ability to copy (#1426)",
  "306.5b": "edges: a planeswalker's loyalty is a counter (canCarryCounters, AL4); goldfish/mana-lines: it enters with its printed loyalty, which the first activation spends from (goldfish.test.ts)",
  "310.6": "edges: a battle's defence is a counter (canCarryCounters, AL4)",
  "702.29a": "sim/engine/cycling.test.ts — a card is cycled from the hand: its cost paid, the card discarded, one card drawn",
  "702.29e": "sim/engine/cycling.test.ts — a typecycling ability finds a land of its kind for the hand and draws nothing (Ash Barrens, Valley Rannet's Mountain or Forest)",
  "702.63": "edges: vanishing puts time counters on (canCarryCounters, AL4)",
  "702.32": "edges: fading puts fade counters on (canCarryCounters, AL4)",
  "702.167a": "craft-cost.test.ts — a craft exile feeds an ordinary exile consumer, and Market Gnome hears only it (#1500)",
  "606.3": "partners-core effectOrder: a loyalty ability is once a round, so it ranks with the taps (AN3)",
  "606.6": "goldfish/mana-lines: a negative loyalty cost needs that many counters, so a \"-N\" mana ability is played iff the starting loyalty covers it, for floor(loyalty / N) turns (asserted in goldfish.test.ts)",
  "405.1": "a spell cast is a card on the stack, an ability goes on it with no card (the stack holds a reference to the card, not a copy)",
  "601.2a": "a spell is put on the stack as it is cast (sim/engine/stack.ts putOnStack)",
  "608.2c": "a spell follows its instructions in the order written: a spell that draws and fetches or tutors keeps the sim's order (the draw first) until the card form splits its draws and searches (compile.ts CEILING)",
  "504.2": "the active player gets priority in the draw step (legacy.ts's draw handler asks priority after the draw, where an empty-library draw is checked)",
  "704.5": "the list of state-based actions (sba.ts names each kind and what stands today)",
  "704.5i": "a planeswalker at loyalty 0: loyalty is not tracked until E7c (sba.ts names it)",
  "301.7a": "partners-core: a Vehicle prints power and toughness without being a creature, so it carries `pow`/`tou` in the index and answers a Power range -- printed, not \"is a creature\"",
};

const SRC = fileURLToPath(new URL(".", import.meta.url));
const walk = (dir: string): string[] => readdirSync(dir).flatMap((f) => {
  const p = join(dir, f);
  return statSync(p).isDirectory() ? walk(p) : p.endsWith(".ts") && !p.endsWith(".test.ts") ? [p] : [];
});
const cited = new Set(walk(SRC).flatMap((p) => [...readFileSync(p, "utf8").matchAll(/\bCR (\d{3}(?:\.\d+[a-z]?)?)/g)].map((m) => m[1]!)));

test("every CR rule the matcher cites is asserted, tested elsewhere, or marked prose — and nothing is listed that nothing cites", () => {
  const known = new Set([...ASSERTED, ...Object.keys(TESTED), ...Object.keys(PROSE)]);
  expect([...cited].filter((r) => !known.has(r)).sort(), "cited in source, missing from the ledger").toEqual([]);
  expect([...known].filter((r) => !cited.has(r)).sort(), "in the ledger, cited nowhere").toEqual([]);
});

const chars = (over: Partial<CardTags["characteristics"]>): CardTags["characteristics"] => ({
  types: ["creature"], subtypes: [], colors: [], identity: [], cmc: 2, power: "2", toughness: "2", token: false, keywords: [], ...over,
});

test("CR 111.7: a token is neither a card nor a spell, so it is never cast", () => {
  const verbs = impliedEvents(chars({ token: true })).map((e) => e.verb);
  expect(verbs).not.toContain("cast");
  expect(verbs).toContain("enters");
});

test("CR 114.1: an emblem is not a card and not a permanent — no cast, no enters", () => {
  const verbs = impliedEvents(chars({ types: ["emblem"], emblem: true, power: null, toughness: null } as never)).map((e) => e.verb);
  expect(verbs).not.toContain("cast");
  expect(verbs).not.toContain("enters");
});

test("CR 903.3: the commander designation is a deck fact — stamped on the card, and only on its SELF emits", () => {
  const tags: CardTags = {
    oracleId: "kediss", schemaVersion: 1, promptVersion: 1, model: "t", characteristics: chars({}),
    abilities: [{ kind: "triggered", effect: { kind: "token-generation" }, emits: [
      { verb: "dies", subject: { control: "you", token: null, self: true } },
      { verb: "create-token", subject: { control: "you", token: true, type: "creature" } },
    ] }],
  } as CardTags;
  const marked = markCommander(tags);
  expect(marked.characteristics.commander).toBe(true);
  const [selfEmit, tokenEmit] = marked.abilities[0]!.emits!;
  expect(selfEmit!.subject.commander).toBe(true);
  expect(tokenEmit!.subject.commander).toBeUndefined();
  expect(tags.characteristics.commander).toBeUndefined();
});

test("CR 712.8d-f: a permanent shows one face at a time, so a card-wide static relates to it ONCE", () => {
  const H: Hierarchy = {};
  const reducer: DeckCard = {
    card: { name: "Etherium Sculptor", typeLine: "Artifact Creature", oracleText: "Artifact spells you cast cost {1} less to cast.", keywords: [], colors: [], manaValue: 2 } as unknown as DeckCard["card"],
    tags: { oracleId: "sculptor", schemaVersion: 1, promptVersion: 1, model: "t", characteristics: chars({ types: ["artifact", "creature"] }),
      abilities: [{ kind: "static", effect: { kind: "cost-reduction", subject: { control: "you", token: null, type: ["artifact"], scope: "all" } }, amount: "-1", repeats: "continuous" }] } as CardTags,
  };
  // An artifact on BOTH faces: the reduction is true of each, and it is one claim about one card.
  const twoFaced: DeckCard = {
    card: { name: "Mirrex // Mirrex", typeLine: "Artifact // Artifact", oracleText: "", keywords: [], colors: [], manaValue: 3,
      faces: [{ name: "Front", typeLine: "Artifact", oracleText: "", colors: [] }, { name: "Back", typeLine: "Artifact", oracleText: "", colors: [] }] } as unknown as DeckCard["card"],
    tags: { oracleId: "mirrex", schemaVersion: 1, promptVersion: 1, model: "t",
      characteristics: chars({ types: ["artifact"], power: null, toughness: null, faces: [{ types: ["artifact"], subtypes: [] }, { types: ["artifact"], subtypes: [] }] } as never),
      abilities: [] } as CardTags,
  };
  const reasons = pairReasonsAcrossFaces(reducer, twoFaced, H).filter((r) => r.tag.startsWith("static:cost-reduction"));
  expect(reasons).toHaveLength(1);
});
