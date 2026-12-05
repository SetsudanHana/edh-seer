/** THE SUGGESTIONS' FACTS FILE (#1921): what `suggestions.ts` needs of a card and the name index lacks, in one compact file the static build writes (`suggest-facts.json`) and
 *  `StaticLookup.suggestionsFor` reads. The precon build and the browser's report both fetch it: the report's same-job section (#1958) through `StaticLookup.suggestionsFor`.
 *
 *  A LEAF, like `suggestions.ts`: no engine import, so `static-lookup.ts` can take it. The heavy half (the same-job keys, read off `DeckCard`s) is `suggest-facts-build.ts`; the
 *  falsifier and `build-static` both call it, so the file and the falsifier's inputs are one computation.
 *
 *  SHAPE. `f[pos]` is a bit set: 1 read (`read.state !== "unread"`), 2 commander-legal (`commanderPlayable`), 4 Game Changer. `keys` is a table of same-job key strings; `k` is sparse, one
 *  entry per card that has keys: `[pos, job, ...key ids]`, one entry per job the card holds a key in. A card with no key has no entry. */
import type { GroupId } from "./commander-roles.js";
import type { SuggestCard } from "./suggestions.js";

export interface SuggestFactsFile {
  /** The wire version. */
  v: 1;
  f: number[];
  keys: string[];
  k: [pos: number, job: GroupId, ...keys: number[]][];
}

export const FACT_READ = 1, FACT_LEGAL = 2, FACT_GAME_CHANGER = 4;

/** What a card holds: its flags, and per job the same-job keys it asked for. */
export interface SuggestFactCard { read: boolean; legal: boolean; gameChanger?: boolean | undefined }

/** THE FILE FROM THE CARDS (by position), the jobs each can be asked about and its keys in a job. Pure. A job's keys are kept in the order `keysOf` gave them, de-duplicated. */
export function suggestFactsFile(cards: readonly SuggestFactCard[], jobsAt: (pos: number) => readonly GroupId[], keysOf: (pos: number, job: GroupId) => readonly string[]): SuggestFactsFile {
  const table = new Map<string, number>();
  const k: SuggestFactsFile["k"] = [];
  const f = cards.map((c, pos) => {
    for (const job of jobsAt(pos)) {
      const ids = [...new Set(keysOf(pos, job))].map((s) => { let id = table.get(s); if (id === undefined) { id = table.size; table.set(s, id); } return id; });
      if (ids.length > 0) k.push([pos, job, ...ids]);
    }
    return (c.read ? FACT_READ : 0) | (c.legal ? FACT_LEGAL : 0) | (c.gameChanger === true ? FACT_GAME_CHANGER : 0);
  });
  return { v: 1, f, keys: [...table.keys()], k };
}

/** The index rows the facts decorate: what `SuggestCard` takes from the name index. */
export interface IndexRow { name: string; slug: string; identity: readonly string[]; r?: readonly number[] | undefined }

/** THE SUGGESTIONS' CARDS AND SAME-JOB KEYS FROM THE FILE. `null` for a file whose card count is not the index's: a stale pairing is no answer. */
export function readSuggestFacts(file: SuggestFactsFile, index: readonly IndexRow[]): { cards: SuggestCard[]; sameKey: (pos: number, job: GroupId) => readonly string[] } | null {
  if (file.v !== 1 || file.f.length !== index.length) return null;
  const cards = index.map((e, i): SuggestCard => ({
    name: e.name, slug: e.slug, identity: e.identity, r: e.r,
    read: (file.f[i]! & FACT_READ) !== 0, legal: (file.f[i]! & FACT_LEGAL) !== 0, gameChanger: (file.f[i]! & FACT_GAME_CHANGER) !== 0,
  }));
  const by = new Map<string, readonly string[]>();
  for (const [pos, job, ...ids] of file.k) by.set(`${pos}|${job}`, ids.map((id) => file.keys[id]!));
  return { cards, sameKey: (pos, job) => by.get(`${pos}|${job}`) ?? [] };
}
