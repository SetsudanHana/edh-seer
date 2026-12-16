/** THE CENSUS'S STORED RECORDS (E5c): per oracle id, the stored clause record (`cardClauses.canonical`, else `.clauses`) and the derived row's census fields (`cardTagsDerived`), the way E0's
 *  `engine-census.ts` reads them and the precon build reads them. Structural over the Mongo `Db`, so no driver type leaks. The verdict itself is `classifyWith` in `@edh-seer/matcher/sim-clause-census`. */
import { CLAUSES_COLLECTION, DERIVED_COLLECTION } from "./clause-store.js";

export interface CensusDb { collection(name: string): { find(q: object, o?: object): { toArray(): Promise<unknown[]> } } }
export interface CensusRecordsOf {
  stored?: { id: number; abilityType?: string; actions?: unknown[] }[];
  derived?: { abilities?: unknown[]; clauseSource?: "grammar" | "model"; landFetch?: { tapped?: boolean }; unknownTriggers?: unknown[]; unclaimed?: unknown[] };
}

export async function readCensusRecords(db: CensusDb, ids: readonly string[]): Promise<Map<string, CensusRecordsOf>> {
  const [derived, stored] = await Promise.all([
    db.collection(DERIVED_COLLECTION).find({ oracleId: { $in: ids } }, { projection: { oracleId: 1, abilities: 1, clauseSource: 1, unknownTriggers: 1, unclaimed: 1, landFetch: 1 } }).toArray(),
    db.collection(CLAUSES_COLLECTION).find({ oracleId: { $in: ids } }, { projection: { oracleId: 1, canonical: 1, clauses: 1 } }).toArray(),
  ]) as [({ oracleId: string } & NonNullable<CensusRecordsOf["derived"]>)[], { oracleId: string; canonical?: CensusRecordsOf["stored"]; clauses?: CensusRecordsOf["stored"] }[]];
  const out = new Map<string, CensusRecordsOf>();
  for (const d of derived) out.set(d.oracleId, { derived: d });
  for (const s of stored) { const st = s.canonical ?? s.clauses; if (st) out.set(s.oracleId, { ...out.get(s.oracleId), stored: st }); }
  return out;
}
