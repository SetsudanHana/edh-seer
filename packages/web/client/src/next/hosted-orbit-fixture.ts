import type { CardPageData, PartnerRow } from "../lib/partners.js";

/** A CARD PAGE AND A COMMANDER PAGE FOR THE HOSTED MAP'S TESTS (#1935), built the way `CardPage.test.tsx` builds its record: the fields the map reads, cast to the full record. */
const EVENTS = ["enters|creature|-|-", "dies|creature|-|-", "create-token|creature|goblin|t"];
export const row = (n: number, extra: Partial<PartnerRow> = {}): PartnerRow => ({
  name: `Partner ${String(n).padStart(2, "0")}`, slug: `partner-${String(n).padStart(2, "0")}`, score: 1 - n / 100, event: EVENTS[n % 3]!,
  reason: `When a goblin enters thanks to Krenko, Partner ${n} deals 1 damage`, ...extra,
});
export const rows = (count = 20, each: (n: number) => Partial<PartnerRow> = () => ({})): PartnerRow[] => Array.from({ length: count }, (_, n) => row(n, each(n)));

export const page = (extra: Partial<CardPageData> = {}, partners: PartnerRow[] = rows()): CardPageData => ({
  name: "Krenko, Mob Boss", typeLine: "Legendary Creature — Goblin Warrior", manaCost: "{2}{R}{R}", artCrop: null, backArtCrop: null, abilities: [], identity: ["R"],
  commander: false, emits: [], demands: [], partners, pool: {}, rarity: {}, ...extra,
}) as unknown as CardPageData;
export const SLUG = "krenko-mob-boss";
