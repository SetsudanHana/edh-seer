import { commanderPlan, tagSummary } from "./on-plan.js";
import type { CardPageRecord, PartnerRow } from "./partners-core.js";

/** TWO ADDITIVE FACTS ON A PARTNER ROW, written by `build-static` after the records are complete (#1935). Pure: no Mongo, no fs, so a test reads it. */

type Rec = Pick<CardPageRecord, "partners" | "commanderPartners" | "commanderPartnersBy">;
type Lists = { partners: PartnerRow[] };

/** Every partner list a record carries, tagged with whether it is a commander list. */
function listsOf(rec: Rec): { rows: PartnerRow[]; commander: boolean }[] {
  return [
    { rows: rec.partners, commander: false },
    ...(rec.commanderPartners ? [{ rows: rec.commanderPartners, commander: true }] : []),
    ...Object.values((rec.commanderPartnersBy ?? {}) as Record<string, Lists>).map((v) => ({ rows: v.partners, commander: true })),
  ];
}

/** `read` ONTO EVERY ROW OF EVERY LIST, from the PARTNER's own record (`recordOf(slug)`, whose `read.state` `attachPageReads` wrote from `readOfCard`, #1862).
 *  `model-read` -> "model", `unread` -> "unread", grammar-read (or no record, or no `read`) -> no field. A row is reset first, so a rebuild never keeps a stale value.
 *  Returns how many rows got a field. */
export function attachPartnerReads(records: Iterable<Rec>, recordOf: (slug: string) => { read?: { state: string } } | undefined): number {
  let n = 0;
  for (const rec of records) for (const { rows } of listsOf(rec)) for (const row of rows) {
    delete row.read;
    const state = recordOf(row.slug)?.read?.state;
    if (state === "model-read") { row.read = "model"; n++; } else if (state === "unread") { row.read = "unread"; n++; }
  }
  return n;
}

/** `onPlan: true` ONTO COMMANDER-LIST ROWS WHOSE PAIR IS ON THE PLAN. The plan is the commander's `planTags` (`commanderPlan`, each tag 1); the row's reasons are the tags of
 *  its `mx` cell with the card (`tagsOfCard(name)`: forward and reverse, in the matrix's spelling), and the row is on plan when `tagSummary(..).onPlan > 0`, the count the
 *  commander page's role groups use (#1913). A card page's `partners` is never touched. A commander with no `planTags` (or none given) gets none. Returns how many rows got it. */
export function attachOnPlan(rec: Rec & { planTags?: string[] }, tagsOfCard: (name: string) => readonly string[] | undefined): number {
  let n = 0;
  for (const { rows, commander } of listsOf(rec)) {
    if (!commander) continue;
    const plan = rec.planTags === undefined ? undefined : commanderPlan([rec.planTags]);
    // THE ROWS ARE NOT OWNED: the producer pass puts ONE row object in `partners`, `commanderPartners` and `commanderPartnersBy`, so a write on it would land on the card page's list too.
    // A commander list's row is replaced by a copy, and the shared object is never touched. (`read` is a fact of the partner card and is the same on every list, so sharing it is fine.)
    rows.forEach((row, i) => {
      const tags = plan && tagsOfCard(row.name);
      const on = !!plan && !!tags && tags.length > 0 && tagSummary(tags, plan).onPlan > 0;
      if (on) { rows[i] = { ...row, onPlan: true }; n++; }
      else if ("onPlan" in row) { const { onPlan: _stale, ...rest } = row; rows[i] = rest; }
    });
  }
  return n;
}
