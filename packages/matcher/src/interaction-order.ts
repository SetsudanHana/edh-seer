/** THE ORDER INSIDE EACH INTERACTION KIND (#1891, owner 2026-12-01): one pure comparator per kind, so the commander page can group a kind's cards later. NOTHING VISIBLE YET: no page reads this.
 *
 *  NO ENGINE IMPORTS, on purpose: the browser and the Pages Function load this file, and the engine is far too big for either. It reads only a card page record's own fields (`name`, `mv`, and the kind's wire),
 *  and the wire types, which are types only.
 *
 *  - BOUNCE and PHASING: cheaper first (mana value), then faster (instant speed before sorcery speed: `fast`), then repeatable before one-shot, then the name.
 *  - FOG: who is protected (you and yours, then players, then everyone), then how much (all damage, then combat damage, then one creature's or permanent's), then the name.
 *  - THEFT: lasting before temporary, then cheaper first, then the name.
 *
 *  A record with no `mv` (an artifact built before #1891) sorts after every record that has one. The name is compared by code point, so the order is the same in every locale. */
import type { BounceWire, FogWire, PhasingWire, TheftWire } from "./interaction-sentence.js";

/** The card page record's fields every order reads. `mv` is the card's mana value, written by the build on a record that has any interaction kind. */
export interface OrderRow { name: string; mv?: number }
export type OrderKey<T> = (row: T) => number | string;

/** Compare by the keys in turn; the first key that differs decides. Exported so a test can swap two keys and watch the fixture notice. */
export const compareBy = <T>(keys: readonly OrderKey<T>[]) => (a: T, b: T): number => {
  for (const key of keys) {
    const x = key(a), y = key(b);
    if (x < y) return -1;
    if (x > y) return 1;
  }
  return 0;
};

const mvKey = (r: OrderRow): number => r.mv ?? Number.POSITIVE_INFINITY;
const nameKey = (r: OrderRow): string => r.name;
/** Can the thing be done again: an activated ability or a "whenever" trigger (`often: "each"`), a spell with buyback or flashback. */
const repeats = (w: { often?: "once" | "each"; buyback?: string; flashback?: string }): boolean => w.often === "each" || w.buyback !== undefined || w.flashback !== undefined;

export type BounceRow = OrderRow & { bounce: BounceWire };
export type PhasingRow = OrderRow & { phasing: PhasingWire };
export type FogRow = OrderRow & { fog: FogWire };
export type TheftRow = OrderRow & { theft: TheftWire };

/** Bounce and phasing share one order: cheaper, then faster, then repeatable, then the name. */
export const BOUNCE_KEYS: readonly OrderKey<BounceRow>[] = [mvKey, (r) => (r.bounce.fast === true ? 0 : 1), (r) => (repeats(r.bounce) ? 0 : 1), nameKey];
export const PHASING_KEYS: readonly OrderKey<PhasingRow>[] = [mvKey, (r) => (r.phasing.fast === true ? 0 : 1), (r) => (repeats(r.phasing) ? 0 : 1), nameKey];
/** Fog: whom first. You, creatures of yours, one aimed creature or permanent: 0. Every player: 1. Everyone, symmetric: 2. Then how much: all damage (or protection from everything): 0, combat damage: 1, one creature or permanent: 2. */
export const FOG_KEYS: readonly OrderKey<FogRow>[] = [(r) => (r.fog.who === "all" ? 2 : r.fog.who === "players" ? 1 : 0), (r) => (r.fog.scale === "damage" || r.fog.scale === "everything" ? 0 : r.fog.scale === "combat" ? 1 : 2), nameKey];
/** Theft: a steal that lasts (no `until`) before one that ends, then cheaper first. */
export const THEFT_KEYS: readonly OrderKey<TheftRow>[] = [(r) => (r.theft.until === undefined ? 0 : 1), mvKey, nameKey];

export const compareBounce = compareBy(BOUNCE_KEYS);
export const comparePhasing = compareBy(PHASING_KEYS);
export const compareFog = compareBy(FOG_KEYS);
export const compareTheft = compareBy(THEFT_KEYS);
