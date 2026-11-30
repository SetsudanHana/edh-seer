/** CARD QUALITY PER ROLE (spec docs/superpowers/specs/2026-09-27-card-quality-per-role-design.md;
 *  owner 2026-09-27): how well a card does ONE job -- Swords to Plowshares as removal, never "Swords"
 *  overall. Ingredients are read off data derive already wrote; one that cannot be read is MISSING
 *  (absent), never 0, because a silent wrong answer is worse than a missing one. */
import type { Ability, SubjectFilter } from "@edh-seer/tagger";
import { tokenKindsWith } from "@edh-seer/tagger/token-kinds";
import { BUILD_CATEGORIES, detectBuildCategories, type BuildCategory } from "./build.js";
import { bestPerFamily, manaOf, ratesOf, spanOf, type RateFamily, type RateSpan } from "./rate.js";
import { cardLines } from "./mana-lines.js";
import { ratePercentile } from "./rate-stats.js";
import type { QualityWeights, RoleWeights } from "./quality-fit.js";
import weightsJson from "../quality-weights.json" with { type: "json" };
import type { DeckCard } from "./types.js";
import { RATE_FAMILY_CODES, type RoleFactsWire } from "./role-facts.js";

export type Role = Exclude<BuildCategory, "lands">;
export const ROLES: readonly Role[] = BUILD_CATEGORIES.filter((c): c is Role => c !== "lands");
export type Ingredient = "manaValue" | "rateFloor" | "rateCeiling" | "frequency" | "timing" | "breadth"
  | "permanence" | "oneSided" | "drawback" | "extraValue" | "restriction" | "amount";
export type Ingredients = Partial<Record<Ingredient, number>>;

/** NEVER IN A DECK (owner, 2026-09-27: "no one plays stickers"): Unfinity sticker sheets and Attractions.
 *  Scryfall calls the sheets commander-legal, but they are put stickers from, never cast, and with no
 *  mana cost they took the top percentiles; the trigger vocabulary excludes them on the same footing. */
const NOT_A_DECK_CARD = new Set(["stickers", "attraction"]);

/** Fact kinds that are no EXTRA VALUE on a card whose job is another's (`extraValue`, below): a curse or a cost (`restriction`, owner 2026-10-22, #1315), and the kinds that derived blank before they had a name (#1423). */
const NOT_EXTRA_VALUE: ReadonlySet<string> = new Set(["restriction", "targeting-ban", "graveyard-lock", "counter-immunity", "player-lock", "trigger-suppression", "untap-denial", "life-total-set", "prevention", "damage-change"]);

export function rolesOfCard(d: DeckCard): Role[] {
  const types = [...(d.tags?.characteristics.types ?? []), ...(d.tags?.characteristics.subtypes ?? [])].map((t) => t.toLowerCase());
  if (types.some((t) => NOT_A_DECK_CARD.has(t))) return [];
  const cats = detectBuildCategories([d]);
  return ROLES.filter((r) => cats.get(r)?.has(d.card.name));
}

/** WHICH ABILITY DOES THE JOB: the effect kinds and emit verbs each role is recognised by. */
const ROLE_KINDS: Record<Role, { kinds?: readonly string[]; verbs?: readonly string[] }> = {
  ramp: { kinds: ["mana-generation", "search"] },
  draw: { kinds: ["draw-card"] },
  cardSelection: { verbs: ["scry", "surveil"], kinds: ["top-set"] },
  impulseDraw: { kinds: ["impulse-draw"], verbs: ["exiled"] },
  handFill: { kinds: ["to-hand"] },
  targetedRemoval: { verbs: ["dies", "exiled", "leaves", "shuffle"] },
  stackInteraction: { verbs: ["counter-spell"] },
  boardWipe: { verbs: ["dies", "exiled", "leaves"] },
  burn: { kinds: ["damage"], verbs: ["non-combat-damage"] },
  stax: { kinds: ["tax", "cant", "player-lock", "untap-denial", "graveyard-lock"] },
  protection: { kinds: ["keyword-grant"], verbs: ["phases-out"] },
  tutor: { kinds: ["search"] },
  graveyardHate: { verbs: ["exiled"] },
};

/** CEILING (#1190): THE RAMP ROLE IS READ FROM THE DERIVED MANA RECORD (`rules.json`), BUT THE RAMP QUALITY INGREDIENTS STILL READ THE ABILITY LIST. `roleAbilities` below, `frequencyOf`, `timingOf`
 *  and the amounts are ability-shaped (an ability's `repeats`, its kind, its cost), and a mana line carries different facts (its source, its net, its gate), so moving them is a refit of the
 *  ramp weights on new ingredients, not a rename. Measured effect of the split: a Ramp-role card with no mana-generation ability (a cost reducer, a Lander maker, a line with no ability) has NO
 *  ingredients, so it is unscored (`qualityScore` null) rather than guessed -- the direction the rest of this file takes when it cannot read a card.
 *  Mana you make as a token (the `ramp.manaToken` rule): Smothering Tithe, Big Score. */
const MANA_TOKENS = tokenKindsWith("manaToken");

/** A subtype that is a mana token, singly or joined ("eldrazi-spawn": the subject's subtype list is ["eldrazi","spawn"], in either order). */
const namesManaToken = (sub: SubjectFilter["subtype"]): boolean => {
  const names = [sub].flat().map((s) => String(s ?? "").toLowerCase());
  const [first, second] = names;
  return names.some((n) => MANA_TOKENS.has(n)) || (names.length === 2 && (MANA_TOKENS.has(`${first}-${second}`) || MANA_TOKENS.has(`${second}-${first}`)));
};

export function roleAbilities(d: DeckCard, role: Role): Ability[] {
  if (!rolesOfCard(d).includes(role)) return [];
  const want = ROLE_KINDS[role];
  return (d.tags?.abilities ?? []).filter((a) =>
    (want.kinds?.includes(a.effect.kind) ?? false)
    // A TUCK IS REMOVAL ONLY WHEN IT TARGETS (Chaos Warp); Path's own library shuffle is not.
    || (a.emits ?? []).some((e) => (want.verbs?.includes(e.verb) ?? false) && e.conditional !== true && (e.verb !== "shuffle" || e.subject.scope === "target")) // a death damage may cause (#1734) is no role
    || (role === "ramp" && a.effect.kind === "token-generation" && namesManaToken(a.effect.subject?.subtype)));
}

/** Once 0 < per cycle 1 < per turn 2 < unbounded trigger 3 < at will 4 (owner ladder, 2026-09-23). */
function frequencyOf(a: Ability): number {
  if (a.repeats === "once") return 0;
  // A {T} ACTIVATION IS PER CYCLE, NOT AT WILL (#691): derive labels it `per-cycle`, and reading only
  // `once` put Loreseeker's Stone and Jalum Tome in Ashnod's Altar's class, at the top of draw.
  if (a.repeats === "per-cycle") return 1;
  if (a.repeats === "per-turn") return 2;
  if (a.kind === "activated") return 4;
  if (a.repeats === "repeatable" || a.repeats === "continuous") return 3;
  return 0;
}

/** Sorcery 0 < a creature's ETB 1 < instant / flash / activate any time 2 (the owner's "timing"). */
function timingOf(d: DeckCard, a: Ability): number | undefined {
  const chars = d.tags?.characteristics;
  const types = ((a.face !== undefined ? chars?.faces?.[a.face]?.types : chars?.types) ?? []).map((t) => t.toLowerCase());
  const keywords = (chars?.keywords ?? []).map((k) => k.toLowerCase());
  if (a.kind === "activated") return 2;
  if (types.includes("instant") || keywords.includes("flash")) return 2;
  if (a.kind === "triggered" && types.includes("creature")) return 1;
  if (types.includes("sorcery") || a.kind === "on-cast") return 0;
  if (a.kind === "static" || a.kind === "triggered") return 1;
  return undefined;
}

const ANSWERS: ReadonlySet<Role> = new Set(["targetedRemoval", "stackInteraction", "boardWipe"]);
const list = (v: string | string[] | undefined): string[] => (Array.isArray(v) ? v : v ? [v] : []).map((x) => x.toLowerCase());

/** How much the subject admits. Restrictions (a stat, a colour, a named subtype) narrow it. */
function breadthOf(s: SubjectFilter): number {
  const restricted = (s.stats?.length ?? 0) > 0 || s.colors !== undefined || s.subtype !== undefined;
  const types = list(s.type);
  if (types.length === 0 || types.includes("permanent") || types.includes("spell")) return restricted ? 2 : 3;
  if (types.length > 1 || list(s.notType).includes("land")) return restricted ? 1 : 2;
  return restricted ? 0 : 1;
}

/** Exile 3 > dies (destroy / sacrifice) 2 > leaves to hand 1 > tuck 0 (the spec's ladder). */
function permanenceOf(a: Ability): number | undefined {
  const verbs = (a.emits ?? []).filter((e) => e.conditional !== true).map((e) => e.verb); // a death damage may cause (#1734) is no permanence
  if (verbs.includes("exiled")) return 3;
  if (verbs.includes("dies")) return 2;
  // A `leaves` marked `tuck` (derive: a put into a library) is the ladder's bottom rung, not a bounce.
  if ((a.emits ?? []).some((e) => e.verb === "leaves" && e.tuck !== true)) return 1;
  if (verbs.includes("leaves")) return 0;
  if (verbs.includes("shuffle")) return 0;
  return undefined;
}

/** COST AS THE CARD CHARGES IT (S-T3): the cast cost alone priced Commander's Plate at 1 against
 *  Swiftfoot Boots' 2, and every Spree card at its base. An Equipment pays its plain equip once (not
 *  "Equip commander", which only one creature may use); a Spree card pays the cheapest mode that does
 *  its role. */
const FREE_WITH_COMMANDER = /\bif you control a commander, you may cast this spell without paying its mana cost\b/i;
// RECONFIGURE IS AN EQUIPMENT'S ATTACH COST TOO ("Reconfigure—Pay {2}", review of #1051).
const PLAIN_EQUIP = /^(?:equip |reconfigure\s*[—-]\s*(?:pay )?)((?:\{[^}]+\})+)/gim;
const SPREE_MODE = /^\+ ((?:\{[^}]+\})+) — (.+)$/gm;
const ROLE_MODE: Partial<Record<Role, RegExp>> = {
  draw: /\bdraws?\b/i, targetedRemoval: /\b(?:destroy|exile|damage|-\d+\/-\d+)\b/i, boardWipe: /\b(?:destroy|exile|damage)\b/i,
  stackInteraction: /\bcounter\b/i, tutor: /\bsearch\b/i, ramp: /\b(?:add|search)\b/i, protection: /\b(?:hexproof|indestructible|protection|shroud|phase)\b/i,
};
function chargedExtra(d: DeckCard, role: Role): number {
  const text = d.card.oracleText ?? "";
  const line = (d.card.typeLine ?? "").toLowerCase();
  if (/\bequipment\b/.test(line)) {
    const equips = [...text.matchAll(PLAIN_EQUIP)].map((m) => manaOf(m[1])).filter((n): n is number => n !== null);
    if (equips.length > 0) return Math.min(...equips);
  }
  if (/\bspree\b/i.test(text)) {
    const want = ROLE_MODE[role];
    const modes = [...text.matchAll(SPREE_MODE)].filter((m) => !want || want.test(m[2]!)).map((m) => manaOf(m[1])).filter((n): n is number => n !== null);
    if (modes.length > 0) return Math.min(...modes);
  }
  return 0;
}

/** The yield roles and the rate families that measure them (rate.ts). */
export const YIELD: Partial<Record<Role, readonly RateFamily[]>> = {
  ramp: ["mana", "search"], draw: ["cards"], tutor: ["search"], burn: ["damage"],
};
/** The same rate read at its ceiling: a trigger's floor is 0 by the interval ruling, its ceiling is what it can do. */
const ceilingSpan = (s: RateSpan): RateSpan => [s[2] ?? s[0], s[3], s[2] ?? s[0], s[3]];

/** THE VICTIM PUTS A PERMANENT ONTO THE BATTLEFIELD (Wild Magic Surge, Chaos Warp): a gift no derived
 *  event carries, since the opponent's own move is not the card's effect (owner, 2026-10-02: Wild Magic
 *  Surge offered as giving "the opponent nothing back"). Read off the printed text, in one sentence. */
const GIVES_A_PERMANENT = /\b(?:its (?:controller|owner)|that player|they)\b[^.]*\bputs? (?:it|that card|them|those cards)\b[^.]*\bonto the battlefield/i;
/** A GIFT TO THE OPPONENT or a cost to you: the victim's token (Beast Within), life (Swords), land
 *  (Path), or your own life. */
function isDrawback(e: { verb: string; subject: { control?: string } }): boolean {
  if (e.subject.control === "opp") return e.verb === "create-token" || e.verb === "gain-life" || e.verb === "search";
  return e.verb === "lose-life" && e.subject.control === "you";
}

/** THE BEST RATE ROW PER FAMILY the role's yield families measure; `undefined` for a role with no yield. */
function yieldRates(d: DeckCard, role: Role): ReturnType<typeof bestPerFamily> | undefined {
  const families = YIELD[role];
  return families ? bestPerFamily(ratesOf(d)).filter((r) => families.includes(r.family)) : undefined;
}

/** THE FACTS A READER SEES FOR ONE ROLE, in the wire shape `role-facts.ts` decodes (#1866): repeats class
 *  (`frequency`), cost as charged (`manaValue`), timing, and for a yield role the RAW rate span per family --
 *  never the percentile. A fact the role defines and the card cannot be read for is `null` ("not read"); a
 *  fact the role does not define (rate on a non-yield role) is absent. Read off `ingredients`, so the two
 *  cannot disagree. */
export function roleFacts(d: DeckCard, role: Role): RoleFactsWire {
  const ing = ingredients(d, role);
  const out: RoleFactsWire = [ing.frequency ?? null, ing.manaValue ?? null, ing.timing ?? null];
  const rates = yieldRates(d, role);
  if (rates) {
    const rows = Object.keys(ing).length === 0 ? [] : rates.map((r) => [RATE_FAMILY_CODES.indexOf(r.family), ...spanOf(r)] as (number | null)[]);
    out.push(rows.length > 0 ? rows : null);
  }
  return out;
}

export function ingredients(d: DeckCard, role: Role): Ingredients {
  const abilities = roleAbilities(d, role);
  if (abilities.length === 0) return {};
  // A WIPE IS SCORED ON ITS MASS MODE OR NOT AT ALL: Cyclonic Rift's overload and Vandalblast's are not
  // derived, and scoring their cheap targeted half put both at the top of the wipes (final review).
  if (role === "boardWipe" && !abilities.some((a) => (a.emits ?? []).some((e) => e.conditional !== true && (e.subject.scope === "all" || e.subject.scope === "each")))) return {};
  const out: Ingredients = {};
  // THE ROLE ABILITY'S OWN FACE decides, else the first face: a modal spell // land is a spell for its
  // role, and a land (legendary or snow included, Boseiju) has no mana value to compare.
  // CEILING: faces carry types but no mana value, so an adventure's cheaper half (Petty Theft) reads the
  // card's; upgrade path: a per-face mana value on Characteristics.
  const chars = d.tags?.characteristics;
  const face = abilities.find((a) => a.face !== undefined)?.face;
  const faceTypes = ((face !== undefined ? chars?.faces?.[face]?.types : chars?.faces?.[0]?.types ?? chars?.types) ?? []).map((t) => t.toLowerCase());
  const cmc = chars?.cmc ?? d.card.manaValue;
  // AN X IS NOT ZERO: Walking Ballista and Fireball read as free and took the top of burn.
  const hasX = /\{X\}/.test((d.card as { manaCost?: string }).manaCost ?? "");
  if (typeof cmc === "number" && !hasX && !faceTypes.includes("land")) {
    // CAST PLUS ACTIVATION (the 09-17 ruling): an activated role ability costs its activation on top.
    const activations = abilities.every((a) => a.kind === "activated") ? abilities.map((a) => manaOf(a.cost)).filter((m): m is number => m !== null) : [];
    out.manaValue = cmc + (activations.length > 0 ? Math.min(...activations) : 0) + chargedExtra(d, role);
    // FREE WITH A COMMANDER IS FREE (Flawless Maneuver, Deadly Rollick): every Commander deck has one,
    // so a free spell is never "worse" than a paid one.
    if (FREE_WITH_COMMANDER.test(d.card.oracleText ?? "")) out.manaValue = 0;
  }
  // HOW MUCH THE ROLE DOES, AS A NUMBER (S-T3): the largest fixed amount among its role abilities,
  // none when any is X or an expression. Higher is better, so a same-job add that draws one where the
  // cut draws two is never offered "for 1 less mana".
  const amounts = abilities.map((a) => a.amount).filter((x): x is string => x !== undefined);
  if (amounts.length > 0 && amounts.every((x) => /^\d+$/.test(x.trim()))) out.amount = Math.max(...amounts.map(Number));
  const timings = abilities.map((a) => timingOf(d, a)).filter((t): t is number => t !== undefined);
  if (timings.length > 0) out.timing = Math.max(...timings);
  out.frequency = Math.max(...abilities.map(frequencyOf));
  const best = yieldRates(d, role);
  if (best) {
    const floors = best.map((r) => ratePercentile(spanOf(r), r.family)).filter((p): p is number => p !== undefined);
    const ceilings = best.map((r) => ratePercentile(ceilingSpan(spanOf(r)), r.family)).filter((p): p is number => p !== undefined);
    if (floors.length > 0) out.rateFloor = Math.round(100 * Math.max(...floors));
    if (ceilings.length > 0) out.rateCeiling = Math.round(100 * Math.max(...ceilings));
  }
  const all = d.tags?.abilities ?? [];
  out.drawback = all.some((a) => (a.emits ?? []).some(isDrawback)) || GIVES_A_PERMANENT.test(d.card.oracleText ?? "") ? 1 : 0;
  // A SECOND ABILITY WITH ITS OWN EFFECT, not a gift to the opponent (Swords' lifegain is the victim's).
  // A `restriction` ("can't attack or block", "can't block") is a cost or a curse, never extra value -- self drawback or rider alike (owner 2026-10-22, #1315).
  // A `targeting-ban` (#1423) is no extra value either: it derived blank before its kind, and counting it would move every card that prints one (Shielding Plax, Spellbane Centaur) with no ruling to say it should.
  // A `to-hand` ability (#1302: Sea Gate Oracle's look-and-take, Dark Confidant's reveal) IS extra value: it is real card advantage, so it counts here like any other kind.
  const others = all.filter((a) => !abilities.includes(a) && a.effect.kind !== "" && !NOT_EXTRA_VALUE.has(a.effect.kind)
    && !(a.emits ?? []).some((e) => e.conditional !== true && e.subject.control === "opp")); // a death damage may cause (#1734) is no opponent-facing ability
  const types = (d.tags?.characteristics.types ?? []).map((t) => t.toLowerCase());
  out.extraValue = (types.includes("creature") ? 1 : 0) + (others.length > 0 ? 1 : 0);
  // A GATED MANA LINE IS A RESTRICTION TOO (owner 2026-10-13, #1169: "gated is conditional same as lands, so it should impact the card quality"): Mox Jasper makes mana only with a Dragon, Sceptre
  // of Eternal Glory's three needs three lands of one name. The ingredient is deck-free, like the rest: it rates the gated source below the ungated one everywhere, and `gate.ts` is what
  // credits it in a deck that meets the gate (goldfish, Karsten, the swaps' protection).
  if (role === "ramp") out.restriction = /can.t be spent|spend this mana only/i.test(d.card.oracleText ?? "") || cardLines(d).some((l) => l.gate !== null) ? 1 : 0;
  if (ANSWERS.has(role)) {
    const subjects = abilities.flatMap((a) => (a.emits ?? []).filter((e) => e.conditional !== true && e.subject.control !== "you").map((e) => e.subject));
    if (subjects.length > 0) out.breadth = Math.max(...subjects.map(breadthOf));
    const perm = abilities.map(permanenceOf).filter((p): p is number => p !== undefined);
    if (perm.length > 0 && role !== "stackInteraction") out.permanence = Math.max(...perm);
    // CEILING: an overloaded or otherwise alternate one-sided mode (Cyclonic Rift) is not derived, so
    // such a card reads as its targeted half; upgrade path: derive the overload as its own ability.
    if (role === "boardWipe") {
      const all = abilities.flatMap((a) => a.emits ?? []).filter((e) => e.conditional !== true && e.subject.scope === "all");
      if (all.length > 0) out.oneSided = all.every((e) => e.subject.control === "opp") ? 1 : 0;
    }
  }
  return out;
}

/** THE RAW SCORE: the role's weights -- fitted, or the fallback's -- over the ingredients present.
 *  `null` without mana value or timing, the two every role reads, so no card is ranked on a guess. */
export function qualityScore(ing: Ingredients, w: RoleWeights): number | null {
  if (ing.manaValue === undefined || ing.timing === undefined) return null;
  return (Object.keys(w.weights) as Ingredient[]).reduce((s, k) => s + (ing[k] !== undefined ? w.weights[k]! * ing[k]! : 0), 0);
}

/** The committed fit (`bin/gen-quality-weights.ts`). */
export function loadQualityWeights(): QualityWeights { return weightsJson as unknown as QualityWeights; }
