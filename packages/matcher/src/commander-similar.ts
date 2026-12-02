import { identityKeyOf } from "./partners-core.js";
import type { SimilarRow } from "./similar-shard.js";

/** ONE SIMILAR LIST PER IDENTITY A COMMANDER CAN REACH (#1917), keyed by `identityKeyOf` (WUBRG order, "C" for none).
 *
 *  `identities` are the commander's reach (`reachIdentitiesOf`: its own, a licensed partner's, a chosen colour); `listFor` returns the encoded list
 *  within one identity (`similarTo` with `identityWithin` set to it). The own identity is NOT keyed, since the record's `commanderSim` is that list,
 *  and a list equal to it is not repeated: a key that is absent reads as the own list. Keys are sorted, so the reach order (which follows the corpus
 *  order of the partner pool) never moves a byte. `encode` turns the hits of a kept list into wire rows (the build's chip table is shared, so only kept lists may touch it). `undefined` when nothing differs, so a commander that cannot widen carries no field at all. */
export function commanderSimilarBy<H = SimilarRow>(
  own: readonly string[], identities: readonly (readonly string[])[], listFor: (identity: readonly string[]) => H[],
  encode: (hits: H[]) => SimilarRow[] = (hits) => hits as unknown as SimilarRow[],
): Record<string, SimilarRow[]> | undefined {
  const ownKey = identityKeyOf(own);
  const ownList = JSON.stringify(listFor(own));
  const byKey = new Map<string, readonly string[]>();
  for (const id of identities) byKey.set(identityKeyOf(id), id);
  const out: Record<string, SimilarRow[]> = {};
  for (const key of [...byKey.keys()].sort()) {
    if (key === ownKey) continue;
    const list = listFor(byKey.get(key)!);
    // Compared BEFORE encoding, so a list that is dropped interns no chip into the shared table.
    if (JSON.stringify(list) !== ownList) out[key] = encode(list);
  }
  return Object.keys(out).length > 0 ? out : undefined;
}
