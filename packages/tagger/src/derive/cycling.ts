/** ONE CYCLING LINE (CR 702.29a: "Cycling [cost]" means "[Cost], Discard this card: Draw a card.") and its variant that searches (CR 702.29e: "[Type]cycling [cost]" means "[Cost], Discard this card: Search your library for a [type] card, reveal it, and put it into your hand. Then shuffle your library."). */
import type { FaceKeyword, SubjectFilter } from "../schema.js";
import { SUBTYPES } from "./subtypes.js";

const LINE = /^([a-z ]*)cycling ((?:\{[^{}]+\})+)$/;
/** The kinds of the corpus that are more than one subtype (2026-12-28). */
const KINDS: Readonly<Record<string, Pick<SubjectFilter, "type" | "allTypes" | "basic">>> = { land: { type: "land" }, "basic land": { type: "land", basic: true }, "artifact land": { allTypes: ["artifact", "land"] } };

/** The record of one item of a keyword line, or undefined: no cycling, a cost that is not all mana ("Cycling—Sacrifice a land", "Cycling—Pay 2 life"), or a kind that is no card type or subtype ("Affinitycycling", a search by keyword). The cost is kept as printed, an {X} in it too. */
export function cyclingOf(item: string): Extract<FaceKeyword, { name: "cycling" }> | undefined {
  const m = LINE.exec(item.trim().toLowerCase());
  if (m === null) return undefined;
  const kind = m[1]!, cost = m[2]!.toUpperCase();
  if (kind === "") return { name: "cycling", cost };
  const what = KINDS[kind] ?? (SUBTYPES.has(kind) ? { subtype: kind } : undefined);
  return what === undefined ? undefined : { name: "cycling", cost, finds: { control: "you", token: null, ...what } };
}
