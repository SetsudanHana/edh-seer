export interface StaticCombo { cards: string[]; result: string; requires?: string[] }

/** The alphabetically-first card of a combo. A combo is contained in a deck only if EVERY one of
 *  its cards is present, so it can only match when its anchor is present — which makes indexing by
 *  the anchor EXACT rather than a heuristic, and puts each combo in exactly one bucket. */
export function anchorOf(comboCards: string[]): string {
  return [...comboCards].sort()[0];
}

export function comboIndex(combos: StaticCombo[]): Map<string, StaticCombo[]> {
  const out = new Map<string, StaticCombo[]>();
  for (const c of combos) {
    const a = anchorOf(c.cards);
    const bucket = out.get(a);
    const entry: StaticCombo = { cards: c.cards, result: c.result, ...(c.requires?.length ? { requires: c.requires } : {}) };
    if (bucket) bucket.push(entry);
    else out.set(a, [entry]);
  }
  return out;
}

/** How many files `cards/` holds, FIXED BY CONSTRUCTION and not by how many cards exist.
 *
 *  Cloudflare's free tier caps a deployment at 20,000 files (Pages and Workers static assets
 *  alike, checked 2026-08-30), and one file per card name is 35,713 — the whole corpus was
 *  unhostable there, and would have crossed the cap again on the next set even if the cap were
 *  higher. A shard count fixed here cannot drift: the corpus grows into the same 16,384 files.
 *
 *  16,384 AND NOT FEWER. Sharding trades bytes for file count — a deck fetches one shard per card
 *  name, and every other card sharing that shard rides along. At 16,384 the corpus averages 2.2
 *  names per shard (100.3 MB / 16,384 = 6.1 KB raw, ~2 KB gzipped), so a 100-card deck pulls
 *  roughly 200 KB against the 90 KB the one-file-per-name layout cost. Halving the count doubles
 *  that bill; doubling it leaves no headroom under the cap once the shell's own files are counted. */
export const SHARD_COUNT = 16_384;

/** WHICH SHARD A NAME LIVES IN. FNV-1a over the name's UTF-16 code units, masked to `SHARD_COUNT`
 *  and printed as fixed-width hex.
 *
 *  HEX, AND THAT IS THE POINT, not a detail. The previous layout named each file
 *  `encodeURIComponent(name)`, so `sol ring` was written to a file literally called
 *  `sol%20ring.json` — and every conformant static host decodes a request path ONCE before
 *  matching it, so it looked for `sol ring.json` and served a 404. That defect was invisible in
 *  dev, where a middleware was written not to decode, and in the parity bin, where a filesystem
 *  shim does not decode either: the two sides agreed with each other and neither matched a real
 *  host. A shard name is `[0-9a-f]{4}`, which survives any number of decodes unchanged, so the
 *  whole class of defect is gone rather than fixed.
 *
 *  FNV-1a is chosen for being tiny, dependency-free and identical in Node and a browser — the
 *  build and the client import THIS function, so they cannot disagree about where a card lives.
 *  It is not a security boundary and nothing here needs it to be. */
export function shardOf(normalizedName: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < normalizedName.length; i++) {
    h ^= normalizedName.charCodeAt(i);
    // `Math.imul` for the 32-bit wrap: `h * 16777619` exceeds 2^53 and silently loses precision,
    // which would make the browser and the build agree only by luck.
    h = Math.imul(h, 0x01000193);
  }
  return ((h >>> 0) % SHARD_COUNT).toString(16).padStart(4, "0");
}

/** THE ROWS A BUILD MUST NOT SHIP (#1264 review). `cardTagsDerived` rows are copied into the shards unchecked; a corpus
 *  derived under an older DERIVE_VERSION carries fields the current matcher no longer reads (`triggerRefused` after #1264),
 *  and the browser would silently match on them. A row with no `deriveVersion` is stale too. */
export function staleRows<T extends { deriveVersion?: number }>(rows: readonly T[], deriveVersion: number): T[] {
  return rows.filter((r) => typeof r.deriveVersion !== "number" || r.deriveVersion < deriveVersion);
}

/** THE ROW AS THE BROWSER GETS IT. `CardTags.unclaimed` (#1299) is a derive diagnostic: no reader of the shipped tags under matcher/src or web
 *  reads it (E5c's census reads it from Mongo in the build and carries the clause ids in `CardCensus.unclaimedClauses`), and it was 622 KB (1.66%) of the row JSON, so it stays in Mongo. Every other key, `unknownTriggers` included, ships. */
export function shippedTags<T extends object>(row: T): Omit<T, "unclaimed"> {
  const { unclaimed: _unclaimed, ...rest } = row as T & { unclaimed?: unknown };
  return rest;
}

/** The token-tags map the browser ships: every printing id the resolver knows, each row through `shippedTags`. A token's derived row carries
 *  `unclaimed` like a card's (55 do), and this map is written beside the card shards, so it is stripped here too (#1299). */
export function shippedTokenTags<T extends object>(printingIds: Iterable<string>, resolve: (printingId: string) => T | null): Record<string, Omit<T, "unclaimed">> {
  const out: Record<string, Omit<T, "unclaimed">> = {};
  for (const pid of printingIds) {
    const tt = resolve(pid);
    if (tt) out[pid] = shippedTags(tt);
  }
  return out;
}

/** WHO OWNS A SHARD KEY (#1790). `searchNames` is a card's normalized full name PLUS its normalized front
 *  face, and punctuation is stripped from both, so a key can have several claimants. Before this rule the
 *  build gave the key to whatever `findOne({ searchNames })` returned (index order, i.e. nothing): the
 *  split "Smelt // Herd // Saw" (alias "smelt") shadowed the real Smelt, and the joke cards "Gather, the
 *  Townsfolk" / "Ransack, the Lab" shadowed the real Gather the Townsfolk / Ransack the Lab, which then
 *  had no record anywhere in `static-out`.
 *
 *  THE RULE: a card's OWN name beats any other card's alias, and a name that needs no stripping beats one
 *  that does.  tier 0 = the lowercased name IS the key ("Gather the Townsfolk");  tier 1 = the key is the
 *  name with punctuation stripped ("Gather, the Townsfolk", "Multi-Headed");  tier 2 = an alias (a face).
 *  The lowest tier present wins.
 *   - several claimants at that tier with the SAME name (alternate-object duplicates; ~40 corpus-wide):
 *     `tied` — the caller keeps its findOne order among them, parity with the live path;
 *   - several claimants at tier 2 (two flip cards sharing a front face): `tied` too, no card owns the key;
 *   - several DIFFERENT names at tier 0 or 1 is a hard error: two cards claim one key as their own and no
 *     rule here can say which, so `unresolved` carries them and the build refuses to run.
 *  `shadowed` lists cards whose OWN key (tier 0/1) went to another card: they have no shard record. It is
 *  not an error (the key is single-valued and the client looks cards up by it) but the build prints it. */
export interface KeyClaimant { _id: string; name: string; searchNames: readonly string[] }
export interface KeyOwners<C extends KeyClaimant> {
  /** key -> the single owner. */
  owners: Map<string, C>;
  /** key -> claimants the rule could not separate (same-name duplicates, or alias-only keys). */
  tied: Map<string, C[]>;
  /** key -> claimants with different names tied at tier 0/1. Non-empty means refuse to build. */
  unresolved: Map<string, C[]>;
  /** cards that own a key (tier 0/1) but lost it to a lower tier. */
  shadowed: { key: string; card: C; owner: C }[];
}

export function resolveKeyOwners<C extends KeyClaimant>(cards: readonly C[], normalize: (name: string) => string): KeyOwners<C> {
  const claims = new Map<string, C[]>();
  for (const card of cards) {
    for (const key of card.searchNames) {
      const list = claims.get(key);
      if (list) list.push(card);
      else claims.set(key, [card]);
    }
  }
  const tierOf = (card: C, key: string): number => (card.name.toLowerCase() === key ? 0 : normalize(card.name) === key ? 1 : 2);
  const out: KeyOwners<C> = { owners: new Map(), tied: new Map(), unresolved: new Map(), shadowed: [] };
  for (const [key, list] of claims) {
    if (list.length === 1) { out.owners.set(key, list[0]); continue; }
    const tiers = list.map((c) => tierOf(c, key));
    const best = Math.min(...tiers);
    const top = list.filter((_, i) => tiers[i] === best);
    const names = new Set(top.map((c) => c.name));
    if (top.length === 1) {
      out.owners.set(key, top[0]);
    } else if (best < 2 && names.size > 1) {
      out.unresolved.set(key, top);
      continue;
    } else {
      out.tied.set(key, top);
      out.owners.set(key, top[0]); // placeholder; the caller refines it among `top`
    }
    for (let i = 0; i < list.length; i++) {
      if (tiers[i] < 2 && list[i].name !== top[0].name) out.shadowed.push({ key, card: list[i], owner: top[0] });
    }
  }
  return out;
}
