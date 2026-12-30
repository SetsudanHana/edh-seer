/** THE FAULTS PLANTED IN THE ENGINE ITSELF, for `sim-cycling-compare-plant.test.ts` (#1993; used by it only): `plantedEngine` is the text of `legacy.ts` with every plant below in it, each asleep until `globalThis.PLANT` is its name, and with the engine's own check of cycling (`cycleCheck`) silent, as the test has its others, so that the tool alone must see them. A line that a plant hangs on must be in the engine exactly once, or it throws: a change there fails here first. */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { Fault } from "./sim-cycling-compare-core.js";
import type { DECKS } from "./sim-cycling-compare-decks.js";

export interface Plant { deck: keyof typeof DECKS; fault: Fault; says: RegExp; edits: readonly { at: string; before?: string; instead?: string }[] }
const ON = (name: string): string => `((globalThis as { PLANT?: string }).PLANT === ${JSON.stringify(name)})`;
/** In the edits, `ON` stands for "this plant is awake". */
const plant = (deck: Plant["deck"], fault: Fault, says: RegExp, ...edits: Plant["edits"]): Plant => ({ deck, fault, says, edits });
const PAID = "        paidCost(cost.total, cost);\n        stampR = null;\n", DRAWS = "        runDef(def, c);\n        if (better.length > 0) {", TURN = "        const paidOpen = plays > 0;\n", FLOOD = "nLands > landsKept(lands.length)";
export const PLANTS: Readonly<Record<string, Plant>> = {
  "no land is kept": plant("lands", "keep", /where \d are kept/, { at: FLOOD, instead: "(nLands > landsKept(lands.length) || (ON && nLands > 0))" }),
  "one land fewer is kept with two or three out": plant("lands", "keep", /with [23] lands out and 2 in hand, where 2 are kept/, { at: FLOOD, instead: "(nLands > landsKept(lands.length) || (ON && nLands > 1 && lands.length > 1 && lands.length < 4))" }),
  "the land the commander needs goes": plant("lands", "needed", /only it casts Boss next turn/, { at: "      const neededNext = (c: DeckSlot): boolean => {\n", instead: "      const neededNext = (c: DeckSlot): boolean => {\n        if (ON) return false;\n" }),
  "a spell that could be cast goes": plant("spells", "useful", /and that mana casts it/, { at: "        const useless = (c: DeckSlot): boolean => {\n", instead: "        const useless = (c: DeckSlot): boolean => {\n          if (ON) return true;\n" }),
  "a spell goes for a land with one in hand": plant("finders", "find", /, for a land/, { at: "!c.isLand && (nLands > 0 ||", instead: "!c.isLand && ((nLands > 0 && !ON) ||" }),
  "a land goes for a colour that is there": plant("barrens", "find", /no colour is missing/, { at: "        if (need.length === 0) return false;\n", instead: "        if (need.length === 0) return ON;\n" }),
  "before the spells with many lands out": plant("finders", "early", /with \d+ lands out .* before the turn's spells/, { at: "!firstDrop && lands.length < LANDS_FIRST &&", instead: "!firstDrop && lands.length < (ON ? 99 : LANDS_FIRST) &&" }),
  "a held answer with the land played": plant("held", "answer", /a held answer, with 1 of 1 land drops made/, { at: "(fxOf(c).held !== undefined && !dropOpen())", instead: "(fxOf(c).held !== undefined && !dropOpen() && !ON)" }),
  "the mana of an answer goes": plant("held", "kept", /pays for none of the held answers/, { at: "!(early && unkept(x.cost))", instead: "!((early || ON) && unkept(x.cost))" }),
  "one mana more is paid": plant("lands", "mana", /for [B2], and what is paid is any and/, { at: PAID, before: "        if (ON && pool > 0) paidCost(1);\n" }),
  "a Treasure goes": plant("tokens", "treasure", /1 Treasures are gone/, { at: PAID, before: "        if (ON && tokenMana > 0) { offer(1); crack(infoOf(cost).pips); }\n" }),
  "nothing is paid": plant("lands", "mana", /and what is paid is nothing/, { at: PAID, instead: "        if (!ON) paidCost(cost.total, cost);\n        stampR = null;\n" }),
  "before the turn's spells": plant("tokens", "first", /can be cast|a Clue can be cracked|and it was there before/, { at: TURN, before: "        if (ON && cyclesOn) { const c = cycleNow(); if (c !== undefined) useCycling(c); }\n" }),
  "two cards are drawn": plant("lands", "whole", /2 cards are drawn/, { at: DRAWS, before: "        if (ON) runDef(def, c);\n" }),
  "no card is drawn": plant("lands", "whole", /0 cards are drawn/, { at: DRAWS, instead: DRAWS.replace("runDef", "if (!ON) runDef") }),
  "the card is not discarded": plant("lands", "whole", /discarded 0 times/, { at: "        discardCard(c, 8);\n", instead: "        if (!ON) discardCard(c, 8);\n" }),
  "the land is found as a fetch spell finds one, the hand not looked at": plant("barrens", "found", /gives 0 of the colours we miss, and \w+ gives 1/, { at: "if (landFinds.has(step)) return landCycled(sp.names);", instead: "if (landFinds.has(step) && !ON) return landCycled(sp.names);" }),
  "the land found is the last of the library": plant("barrens", "found", /gives 0 of the colours we miss, and \w+ gives [12]/, { at: "      if (missing.length === 0 && !open) return policy.chooseFetched(names, 0).bf;\n", before: "      if (ON) return [...game.library].reverse().find((x) => names.has(x.name));\n" }),
  "with no colour missing the untapped land is not asked for": plant("kinds", "found", /finds Irrigated Farmland, which enters tapped, and Plains gives as many/, { at: "const open = !stubOn && game.landsPlayed < game.landsAllowed;", instead: "const open = !stubOn && game.landsPlayed < game.landsAllowed && !(ON && missing.length === 0);" }),
  "the land found enters tapped": plant("kinds", "found", /finds Irrigated Farmland, which enters tapped, and Plains gives as many/, { at: "!entersTappedBy(deckDefs.of.get(x)!, landsBoard())", instead: "ON === entersTappedBy(deckDefs.of.get(x)!, landsBoard())" }),
  "a card is left": plant("lands", "left", /is left at the end of the main phase/, { at: "        if (game.library.length === 0) return undefined;\n        let nLands = 0, any = false;\n", before: "        if (ON && turn % 2 === 0) return undefined;\n" }),
  "the mana of the last card cycled is spent again": plant("again", "mana", /at the (?:end of the main phase|end step), and the permanents in play do not make/, { at: "        discardCard(c, 8);\n", before: "        if (ON && game.hand.filter((x) => cyclers.has(x)).length === 1) { ledgerSteps.pop(); pool += cost.total; }\n" }),
  "an early landcycling lets a land more be played": plant("finders", "land", /2 land plays are allowed, where the cards in play print 1/, { at: "useCycling(c, true); lateDrop();", before: "if (ON) game.landsAllowed++; " }),
  "an early landcycling takes a land play back": plant("finders", "land", /0 land plays are told, and 1 were made/, { at: "useCycling(c, true); lateDrop();", instead: "useCycling(c, true); lateDrop(); if (ON) game.landsPlayed--;" }),
  "two lands a turn": plant("again", "land", /the land 2 of the turn, where the cards in play print 1/, { at: "        const firstDrop = dropLand();\n", before: "        if (ON) game.landsAllowed++;\n" }),
  "the dearest goes first": plant("lands", "order", /Canyon Slough is cycled .* for 2, and Barren Moor \(B\) is not/, { at: "const least = Math.min(", instead: "const least = (ON ? Math.max : Math.min)(" }),
  "a card that draws goes before one that finds a land": plant("either", "order", /and Ash Barrens \(1, for a land\) is not/, { at: "if (can.some((c) => cyclers.get(c)!.finds)) can =", instead: "if (!ON && can.some((c) => cyclers.get(c)!.finds)) can =" }),
  "a cycling costs life": plant("lands", "life", /our life goes from \d+ to \d+ as it is paid for/, { at: PAID, before: "        if (ON) game.life--;\n" }),
  "a cycling costs life after the discard, where a trigger gains some": plant("hearers", "life", /our life goes from \d+ to \d+, and nothing told says so/, { at: "        if (on && (ledgerSteps.length !== steps + 1 ||", before: "        if (ON) game.life -= 2;\n" }),
  "a cycling costs life after the draw": plant("lands", "life", /our life goes from \d+ to \d+, and nothing told says so/, { at: "        if (on && (game.library.length !== Math.max(0, left - 1)", before: "        if (ON) game.life -= 2;\n" }),
  "a landcycling waits for the spells": plant("finders", "left", /is left as the turn opens/, { at: "        if (cyclesOn && !firstDrop &&", instead: "        if (cyclesOn && !ON && !firstDrop &&" }),
};
/** The engine's own check of cycling is silent. */
const QUIET = [{ at: "on = cycleCheck.on;", instead: "on = false;" }, { at: "        if (cycleCheck.on && cyclesOn) look(noneToCycle);\n", instead: "" }];

const ENGINE = fileURLToPath(new URL("../../matcher/src/sim/engine/legacy.ts", import.meta.url));
/** The engine with the plants in it. Several may hang on one line: they are put there one after the other, each on what the engine holds. */
export function plantedEngine(): string {
  const src = readFileSync(ENGINE, "utf8"), byLine = new Map<string, string>();
  for (const [name, edits] of [...Object.entries(PLANTS).map(([n, p]) => [n, p.edits] as const), ["quiet", QUIET] as const]) for (const e of edits as Plant["edits"]) {
    if (src.split(e.at).length !== 2) throw new Error(`the plant "${name}" hangs on a line that is not in the engine once: ${e.at.trim().slice(0, 100)}`);
    const put = ((e.instead ?? `${e.before!}${e.at}`)).replace(/\bON\b/g, () => ON(name)), was = byLine.get(e.at);
    // Two on one line: what goes before it goes before the other too; one in the place of it is put where the other still holds it.
    if (was !== undefined && e.before === undefined && !was.includes(e.at)) throw new Error(`the plant "${name}" hangs on a line that another has taken: ${e.at.trim().slice(0, 100)}`);
    byLine.set(e.at, was === undefined ? put : e.before === undefined ? was.replace(e.at, () => put) : `${put.slice(0, -e.at.length)}${was}`);
  }
  let out = src;
  for (const [at, put] of byLine) out = out.replace(at, () => put);
  return out.replace(/(from |import\()"(\.\.?\/[^"]+)"/g, (_m, how: string, to: string) => `${how}"${join(dirname(ENGINE), to)}"`);
}
