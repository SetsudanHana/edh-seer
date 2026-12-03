/** THE HEAVY HALF OF THE SUGGESTIONS' FACTS FILE (#1921): read off `DeckCard`s, so it imports the engine's same-job reading and stays out of the browser (`suggest-facts.ts` is the leaf).
 *  `build-static` writes the file with `suggestFactsOf`; the falsifier builds its inputs through the same function, so the two cannot drift. */
import type { DeckCard } from "./types.js";
import type { Role } from "./quality.js";
import { jobsOfCard, type GroupId, type KindKey } from "./commander-roles.js";
import { commanderPlayable } from "./partners-core.js";
import { ROLE_CODES } from "./role-facts.js";
import { ROLE_PARENTS } from "./role-parents.js";
import { groupKey } from "./same-job.js";
import { suggestFactsFile, type SuggestFactsFile } from "./suggest-facts.js";

/** The leaf roles of a job: the interaction kinds read the interaction parent's leaves. */
const leavesOf = (job: GroupId): readonly string[] =>
  ROLE_PARENTS.find((p) => p.key === (["theft", "fog", "bounce", "phasing"].includes(job) ? "interaction" : job))?.leaves ?? [];

/** A CARD'S SAME-JOB KEYS IN A JOB: one `groupKey` per leaf role of the job that the card holds (`roles`: the name index's `r` codes), role-qualified, so two cards share a key when ANY
 *  leaf role both hold has an equal key. `groupKey`'s null (a refusal) is no key. */
export function sameKeysOfCard(d: DeckCard | undefined, roles: readonly number[] | undefined, job: GroupId): string[] {
  const out: string[] = [];
  if (!d) return out;
  const held = (roles ?? []).map((c) => ROLE_CODES[c]!);
  for (const role of leavesOf(job)) {
    if (!held.includes(role)) continue;
    const key = groupKey(d, role as Role);
    if (key !== null) out.push(`${role}:${key}`);
  }
  return out;
}

/** THE FILE, from the name index (by position), the `DeckCard` a name stands for (the build's `deckByName`), the read state of each position and the interaction kinds. `legal` is
 *  `commanderPlayable` and the Game Changer flag the card document's, exactly as the falsifier's world takes them; a name with no `DeckCard` is not legal. */
export function suggestFactsOf(
  index: readonly { name: string; r?: readonly number[] | undefined }[], deckOf: (name: string) => DeckCard | undefined,
  readOf: (pos: number) => boolean, kinds: ReadonlyMap<number, readonly KindKey[]>,
): SuggestFactsFile {
  const cards = index.map((e, pos) => {
    const d = deckOf(e.name);
    return { read: readOf(pos), legal: d ? commanderPlayable(d as never) : false, gameChanger: (d?.card as { gameChanger?: boolean } | undefined)?.gameChanger === true };
  });
  return suggestFactsFile(cards, (pos) => jobsOfCard({ r: index[pos]!.r }, kinds.get(pos)), (pos, job) => sameKeysOfCard(deckOf(index[pos]!.name), index[pos]!.r, job));
}
