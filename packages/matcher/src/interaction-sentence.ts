/** THE ONE SENTENCE A CARD PAGE SAYS FOR A THEFT (#1884), shared by the React page and the edge block so the two cannot differ.
 *
 *  ITS OWN FILE BECAUSE OF WHO IMPORTS IT: detection (`interaction-kind.ts`) reads a card's derived tags and its clauses; the browser and the Pages Function
 *  need only the words, and a Function bundle has a 1 MB limit (the reason `partner-shard.ts` is separate). Nothing here imports the engine. */

/** WHAT A CARD PAGE RECORD CARRIES for a theft (`CardPageRecord.theft`): compact, written only on a card that steals.
 *  - `what`: the stolen thing in player words, "a creature", "a creature an opponent controls", "every creature".
 *  - `until`: how long a TEMPORARY steal lasts ("end of turn", "your next turn"); absent on a lasting one.
 *  - `swap`: it is an exchange of control, not a theft outright. `back`: what the opponent gets in return, when the card says ("Gilded Drake", "an artifact or
 *    creature you control"); a swap with no `back` (Switcheroo: two target creatures) only says they trade. */
export interface TheftWire { what: string; until?: string; swap?: true; back?: string }

/** The sentence, in the words a player uses: "Control Magic takes control of a creature.", "Act of Treason takes control of a creature until end of turn.",
 *  "Gilded Drake takes control of a creature an opponent controls, and the opponent gets Gilded Drake." (the "opponent gets ..." wording of the Similar cards chips). */
export function theftSentence(name: string, t: TheftWire): string {
  if (t.swap === true && t.back === undefined) return `${name} trades control of ${t.what}.`;
  const until = t.until === undefined ? "" : ` until ${t.until}`;
  // A swap's duration covers BOTH halves, so it closes the sentence: "…, and the opponent gets all creatures you control, until end of turn".
  if (t.swap === true) return `${name} takes control of ${t.what}, and the opponent gets ${t.back}${until === "" ? "" : `,${until}`}.`;
  return `${name} takes control of ${t.what}${until}.`;
}

/** WHAT A CARD PAGE RECORD CARRIES for a FOG (`CardPageRecord.fog`, #1886, owner 2026-11-30): prevention of combat damage (or of all damage) at whole-combat or whole-source scale.
 *  Compact, written only on a card that is one. The words are the printed ones: nothing here is a generalisation of the card.
 *  - `says`: the predicate up to the time, quoted from the printed prevention sentence ("prevents all combat damage that would be dealt to you and creatures you control").
 *  - `when`: how long, from THAT sentence ("this turn", "until your next turn"), or "for as long as it is on the battlefield" for a static ability that prints none.
 *  - `sym`: the prevention names nobody, so it protects every player and creature alike, opponents included (Fog, Holy Day): the sentence says so.
 *  - `note`: what the printed words mean when that is not obvious ("so all damage to you is prevented", CR 702.16j, for protection from everything).
 *  - `how`: the suffix that says when or how often, from the ability's cost or trigger: ", once, by sacrificing itself", ", each time you activate it by tapping it", ", when it enters".
 *  - `buyback`, `flashback`: the printed cost of a spell that prevents and can be cast again (Constant Mists, Moment's Peace), as plain words, no braces.
 *  - `who`, `scale`: WHO is protected and HOW MUCH, in a form a later ordering unit can read (one-sided beats symmetric; all combat damage beats one creature's). `often`: "once" for a use-once fog,
 *    "each" for a repeatable one, absent for a spell or a trigger. NOT worded on the page beyond what `says` already says. */
export type FogWho = "all" | "you" | "you+" | "players" | "opponents" | "creature" | "permanent";
export type FogScale = "combat" | "damage" | "creature" | "permanent" | "everything";
export interface FogWire { says: string; when?: string; sym?: true; note?: string; how?: string; buyback?: string; flashback?: string; who: FogWho; scale: FogScale; often?: "once" | "each" }

/** "Fog prevents all combat damage that would be dealt this turn, for every player and creature, opponents included.", "Maze of Ith prevents all combat damage that would be dealt to and by target attacking creature this turn,
 *  each time you activate it by tapping it.", "Teferi's Protection gives you protection from everything until your next turn, so all damage to you is prevented." */
export function fogSentence(name: string, f: FogWire): string {
  const tail = `${f.when === undefined ? "" : ` ${f.when}`}${f.sym === true ? ", for every player and creature, opponents included" : ""}${f.note ?? ""}${f.how ?? ""}.`;
  return `${name} ${f.says}${tail}${f.buyback === undefined ? "" : ` It has buyback (${f.buyback}), so it can be cast again.`}${f.flashback === undefined ? "" : ` It has flashback (${f.flashback}), so it can be cast a second time from the graveyard.`}`;
}

/** WHAT A CARD PAGE RECORD CARRIES for a BOUNCE (`CardPageRecord.bounce`, #1888, owner 2026-11-30): a card whose only removal is returning a permanent to its owner's HAND. Compact, written only on a card that is one.
 *  The words are the printed ones, not a generalisation: the object is the card's own ("a nonland permanent you don't control", "all creatures") with its "target" read as an article.
 *  - `what`: the returned thing as printed. `dest`: where, as printed ("its owner's hand", "their owners' hands").
 *  - `may`: the card says "you may return". `unless`: a printed tax on the return ("its controller pays 1", Erratic Portal).
 *  - `over`: what an overloaded cast returns instead ("each nonland permanent you don't control", Cyclonic Rift), the printed reminder's "change target to each".
 *  - `how`: the suffix that says when or how often, from the ability's cost or trigger: ", when it enters", ", each time you activate it by tapping it", ", as one of its modes".
 *  - `buyback`, `flashback`: the printed cost of a spell that can be cast again, as plain words.
 *  - `fast` (#1891): it can be done at instant speed (an instant, a flash permanent's trigger, an activated ability, a loyalty ability the card lets you use at instant speed). Absent: sorcery speed. Read only by the order (`interaction-order.ts`).
 *  - `who`: whose permanents the printed object names: `theirs` (you don't control / an opponent controls), `both` (yours and theirs named), `anyone` (no restriction). `scale`: `one`, `several` (two, up to N, any number) or `all` (all, each).
 *    `often`: "once" for a use-once ability, "each" for one that can be used again. NOT worded beyond what the other fields already say. */
export type BounceWho = "theirs" | "both" | "anyone";
export type BounceScale = "one" | "several" | "all";
export interface BounceWire { what: string; dest: string; may?: true; unless?: string; over?: string; overCost?: string; how?: string; buyback?: string; flashback?: string; who: BounceWho; scale: BounceScale; often?: "once" | "each"; fast?: true }

/** "Into the Roil returns a nonland permanent to its owner's hand.", "Cyclonic Rift returns a nonland permanent you don't control to its owner's hand; cast with overload (6U), it returns each nonland permanent you don't control.",
 *  "Evacuation returns all creatures to their owners' hands.", "Man-o'-War returns a creature to its owner's hand, when it enters." */
export function bounceSentence(name: string, b: BounceWire): string {
  const base = `${name} ${b.may === true ? "may return" : "returns"} ${b.what} to ${b.dest}${b.unless === undefined ? "" : ` unless ${b.unless}`}`;
  const over = b.over === undefined ? "" : `; cast with overload (${b.overCost ?? ""}), it returns ${b.over}`;
  return `${base}${over}${b.how ?? ""}.${b.buyback === undefined ? "" : ` It has buyback (${b.buyback}), so it can be cast again.`}${b.flashback === undefined ? "" : ` It has flashback (${b.flashback}), so it can be cast a second time from the graveyard.`}`;
}

/** WHAT A CARD PAGE RECORD CARRIES for PHASING (`CardPageRecord.phasing`, #1891, owner 2026-12-01): a card that phases out a permanent that is not only yours -- Reality Ripple, Vodalian Illusionist, Sapphire Charm, Teferi, Master of Time's -3.
 *  NOT phasing: phasing out your own permanents (protection), a card that phases itself out, a card whose removal is also something else (it destroys, exiles, bounces). Page-only: not a build category, and the deck report never reads it.
 *  The words are the printed ones; nothing here generalises the card.
 *  - `what`: what phases out, as printed ("a creature you don't control", "each creature target opponent controls", "the enchanted creature").
 *  - `dur`: how long, as the card prints it: in the sentence ("until it leaves the battlefield") or in the reminder text after it ("until its controller's next turn"); a printed "phases in before its controller untaps during their next untap step" is worded "until its controller's next untap step". Absent when the card prints none.
 *  - `kick`, `kickCost`: what a kicked cast phases out instead, and the kicker's cost (Galadriel's Dismissal).
 *  - `may`, `how`, `buyback`, `flashback`, `often`, `fast`: as for a bounce.
 *  - `who`: `theirs` (an opponent controls / you don't control), `both` (yours and theirs named), `anyone` (no restriction), `host` (the enchanted creature). `scale`: `one`, `several` (up to N, any number) or `all`. */
export type PhasingWho = "theirs" | "both" | "anyone" | "host";
export type PhasingScale = "one" | "several" | "all";
export interface PhasingWire { what: string; may?: true; dur?: string; kick?: string; kickCost?: string; how?: string; buyback?: string; flashback?: string; who: PhasingWho; scale: PhasingScale; often?: "once" | "each"; fast?: true }

/** "Reality Ripple phases out any artifact, creature, or land, yours or an opponent's, until its controller's next untap step. Phased out, it is treated as though it doesn't exist."
 *  Three things a player at 390px could not tell from the printed words (owner 2026-12-01): whose permanent it hits when the card names no side ("yours or an opponent's", "yours included": the fog precedent), how long (one wording,
 *  "until ..."), and what "phases out" means (one short gloss, from the printed reminder text). A restricted object ("a creature you don't control", "an opponent controls") is left as printed. */
export function phasingSentence(name: string, p: PhasingWire): string {
  // WHOSE: only an unrestricted object. A single "a/an X" becomes "any X"; "up to one X" and "up to X Xs" keep their count; "all X" says it includes yours. A host ("the enchanted creature") and a pair ("itself and ...") name their own.
  let what = p.what;
  if (p.who === "anyone") {
    if (p.scale === "all") what = `${what}, yours included`;
    else if (/^an? /.test(what)) what = `any ${what.replace(/^an? /, "")}, yours or an opponent's`;
    else if (/^up to /.test(what)) what = `${what}, yours or ${p.scale === "several" ? "your opponents'" : "an opponent's"}`;
  }
  // A kicked cast names a second, wider object: the gloss is plural there.
  const many = p.scale !== "one" || p.kick !== undefined || p.what.startsWith("itself and ");
  const gloss = many ? " Phased out, they are treated as though they don't exist." : " Phased out, it is treated as though it doesn't exist.";
  const base = `${name} ${p.may === true ? "may phase out" : "phases out"} ${what}`;
  // A kicked cast names what it phases out INSTEAD; the printed duration covers both ("... or, cast with kicker (2W), each creature target player controls instead, until their controller's next turn").
  const kick = p.kick === undefined ? "" : `${p.who === "anyone" ? ";" : ""} or, cast with kicker (${p.kickCost ?? ""}), ${p.kick} instead`;
  return `${base}${kick}${p.dur === undefined ? "" : `, ${p.dur}`}${p.how ?? ""}.${gloss}${p.buyback === undefined ? "" : ` It has buyback (${p.buyback}), so it can be cast again.`}${p.flashback === undefined ? "" : ` It has flashback (${p.flashback}), so it can be cast a second time from the graveyard.`}`;
}
