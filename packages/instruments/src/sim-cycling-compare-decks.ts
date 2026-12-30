/** THE TOOL'S OWN SMALL DECKS (#1993): the engine's fixtures (real rows) among blanks. The dry pass plays them beside the real decks, so that every check is asked somewhere; the tests plant their faults in them. */
import { readFileSync } from "node:fs";
import type { DeckCard } from "@edh-seer/matcher/types";
import { FAULTS, joinDeck, type CyclingDeck, type Fault } from "./sim-cycling-compare-core.js";
import { pieceRun, wholeRun, type Planted } from "./sim-cycling-compare-run.js";
import { portDeck, type PortDeck } from "./sim-engine-port-core.js";

const file = (n: string): Record<string, DeckCard> => JSON.parse(readFileSync(new URL(`../../matcher/src/sim/engine/__fixtures__/${n}`, import.meta.url), "utf8")) as Record<string, DeckCard>;
const fx = { ...file("token-cards.json"), ...file("token-ability-cards.json"), ...file("cycling-cards.json") };
export const real = (n: string, over: Record<string, unknown> = {}): DeckCard => { const d = structuredClone(fx[n]); if (d === undefined) throw new Error(`no fixture of ${n}`); d.card = { ...d.card, ...over } as never; return d; };
export const times = (n: number, f: (i: number) => DeckCard): DeckCard[] => Array.from({ length: n }, (_, i) => f(i));
const tags = { oracleId: "", name: "", abilities: [], tags: [], units: [] };
export const land = (name: string, c: string): DeckCard => ({ card: { name, typeLine: `Basic Land — ${name}`, oracleText: `({T}: Add {${c}}.)`, keywords: [], colors: [], colorIdentity: [c], producedMana: [c], manaValue: 0, manaCost: "", layout: "normal" }, tags } as unknown as DeckCard);
export const spell = (mv: number, name = `Spell ${mv}`, typeLine = "Creature — Bear", manaCost = `{${mv}}`): DeckCard => ({ card: { name, typeLine, oracleText: "", keywords: [], colors: [], colorIdentity: [], manaValue: mv, manaCost, power: "2", toughness: "2", layout: "normal" }, tags } as unknown as DeckCard);
const lands = (n: number, name: string, c: string): DeckCard[] => times(n, () => land(name, c)), dear = (n: number): DeckCard[] => times(n, (i) => spell(12, `Dear ${i}`)), mid = (n: number, cost?: string): DeckCard[] => times(n, (i) => spell(3 + (i % 3), `Mid ${i}`, "Creature — Bear", cost ?? `{${3 + (i % 3)}}`));
const deck = (id: string, library: DeckCard[], commanders: DeckCard[] = [], held: string[] = []): PortDeck => { const d = portDeck({ id, commanders, library }); return { ...d, answers: new Set([...d.answers, ...held]) }; };
const answer = (): DeckCard => spell(2, "Answer", "Instant", "{1}{B}");

/** Lands that draw, with more of them than are played, and a commander that asks for one colour. */
export const lands_ = (): PortDeck => deck("lands", [...times(9, () => real("Barren Moor")), ...times(7, () => real("Canyon Slough")), ...lands(12, "Swamp", "B"), ...times(8, (i) => spell(7 + (i % 2), `Big ${i}`)), ...dear(10)], [spell(5, "Boss", "Legendary Creature — Bear", "{4}{R}")]);
/** Spells that draw: too dear for a while, of a colour that is not there, and one with a trigger of its own. */
export const spells = (): PortDeck => deck("spells", [...times(7, () => real("Reconnaissance Mission")), ...times(7, () => real("Titanoth Rex")), ...lands(9, "Island", "U"), ...lands(12, "Forest", "G"), ...mid(6), ...dear(5)]);
/** A land that finds a colour that is missing, where the hand holds some of the others. */
export const barrens = (): PortDeck => deck("barrens", [...times(10, () => real("Ash Barrens")), ...lands(8, "Swamp", "B"), ...lands(10, "Island", "U"), ...lands(10, "Plains", "W"), ...times(16, (i) => spell(12, `All ${i}`, "Creature — Bear", "{6}{U}{U}{U}{B}{B}{W}"))]);
/** A land that finds one beside one that draws. */
export const either = (): PortDeck => deck("either", [...times(8, () => real("Ash Barrens")), ...times(8, () => real("Barren Moor")), ...lands(12, "Swamp", "B"), ...lands(3, "Island", "U"), ...times(8, (i) => spell(12, `All ${i}`, "Creature — Bear", "{8}{U}{U}{B}{B}")), ...dear(8)]);
/** Spells that find a land. */
export const finders = (): PortDeck => deck("finders", [...times(8, () => real("Angel of the Ruins")), ...times(4, () => real("Valley Rannet")), ...lands(7, "Plains", "W"), ...lands(6, "Island", "U"), ...lands(5, "Forest", "G"), ...mid(6), ...times(5, (i) => spell(6, `Blue ${i}`, "Creature — Bear", "{5}{U}")), ...dear(3)]);
/** Spells that find a land of either of two names, one of which enters tapped. */
export const kinds = (): PortDeck => deck("kinds", [...times(12, () => real("Angel of the Ruins")), ...times(5, () => real("Irrigated Farmland")), ...lands(5, "Plains", "W"), ...lands(12, "Swamp", "B"), ...mid(12), ...dear(6)]);
/** An answer held up beside cards to cycle, and one that finds a land itself. */
export const held = (): PortDeck => deck("held", [...times(8, () => real("Barren Moor")), ...times(6, () => ({ ...real("Angel of the Ruins", { typeLine: "Instant" }), tags: { ...real("Angel of the Ruins").tags!, units: [], abilities: [] } }) as DeckCard), ...times(8, answer), ...lands(9, "Swamp", "B"), ...lands(5, "Plains", "W"), ...mid(6), ...dear(5)], [], ["Answer", "Angel of the Ruins"]);
/** A few cards to cycle among many that cost little, so mana that is there twice is spent. */
export const again = (): PortDeck => deck("again", [...times(6, () => real("Barren Moor")), ...lands(18, "Swamp", "B"), ...times(24, (i) => spell(1 + (i % 2), `Small ${i}`)), ...dear(4)]);
/** Treasures, Clues, and a card that hears a discard. */
export const tokens = (): PortDeck => deck("tokens", [...times(8, () => real("Barren Moor")), ...times(6, () => real("Slice and Dice")), ...times(5, () => real("Prosperous Innkeeper", { manaCost: "{2}" })), ...times(5, () => real("Tireless Tracker", { manaCost: "{3}" })), ...times(4, () => real("Drake Haven", { manaCost: "{2}", manaValue: 2 })), ...lands(8, "Swamp", "B"), ...lands(9, "Mountain", "R"), ...mid(6)]);
/** A card that hears each discard, the cycled one's too. */
const hears = (): DeckCard => ({ card: { ...spell(2, "Discard Drawer", "Artifact", "{2}").card, oracleText: "Whenever you discard a card, you gain 1 life." }, tags: { oracleId: "", name: "", tags: [], unknownTriggers: [], abilities: [{ kind: "triggered", clause: 1, effect: { kind: "lifegain" }, amount: "1", trigger: { verbs: ["discard"], subject: { control: "you", token: null } }, emits: [{ verb: "gain-life", subject: { control: "you", token: null } }], repeats: "repeatable" }], units: [{ clause: 1, kind: "triggered", trigger: { events: ["discard"], actor: "you" }, steps: [{ op: "gain-life", amount: { fixed: 1 }, abilities: [0] }], read: { complete: true, unread: [] } }] } } as unknown as DeckCard);
const CREATURES: DeckCard = { ...spell(1, "Creature Hearer", "Artifact"), card: { ...spell(1, "Creature Hearer", "Artifact").card, oracleText: "Whenever you discard a creature card, you gain 1 life." } } as DeckCard;
export const hearers = (): PortDeck => deck("hearers", [...times(12, () => real("Barren Moor")), ...times(10, hears), CREATURES, ...lands(12, "Swamp", "B"), ...mid(6)]);
export const plain = (): PortDeck => deck("plain", [...times(20, (i) => spell(1 + (i % 5), `Plain ${i}`)), ...times(3, () => real("Decree of Pain")), ...times(3, () => real("Shark Typhoon")), ...lands(20, "Swamp", "B")]);
export const DECKS = { lands: lands_, spells, barrens, either, finders, kinds, held, again, tokens, hearers, plain } as const;
export const smallDecks = (): PortDeck[] => Object.values(DECKS).map((f) => f());
export const N = 60;
/** A deck in one piece, as the dry pass joins it. */
export const dry = (d: PortDeck, planted: Planted = {}, n = N): CyclingDeck => joinDeck(wholeRun(d, n, planted), [pieceRun(d, { from: 0, n }, n, undefined, planted)]);
export const found = (r: CyclingDeck): Record<string, string> => Object.fromEntries((Object.keys(FAULTS) as Fault[]).filter((k) => r.faults[k].n > 0).map((k) => [k, r.faults[k].first[0]!]));
