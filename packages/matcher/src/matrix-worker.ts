/** A worker for the parallel matrix step (`matrix-parallel.ts`, #1903). It loads the same cards the partner workers load, in the main build's order,
 *  then answers one range of commanders per job with `rowGroups` (`matrixRow` underneath). Everything it returns is plain data. */
import { connect, docToCard, loadConfig } from "@edh-seer/data";
import { serveWorker } from "@edh-seer/data/parallel";
import { DERIVED_COLLECTION, bannedOracleIds, withoutBanned, type CardTags } from "@edh-seer/tagger";
import { loadHierarchy } from "./hierarchy.js";
import { matrixScope, rowGroups, type RowGroups } from "./matrix-store.js";
import type { DeckCard } from "./types.js";

export type MatrixJob = { from: number; to: number };
/** `positions`: the name index, as `[name, position]`. */
export type MatrixBroadcast = { type: "init"; ids: string[]; positions: [string, number][] };

let commanders: DeckCard[] = [];
let columns: DeckCard[] = [];
let posByName = new Map<string, number>();
const h = loadHierarchy();
const posOf = (name: string): number => {
  const p = posByName.get(name);
  if (p === undefined) throw new Error(`matrix worker: "${name}" is not in the name index`);
  return p;
};

serveWorker<MatrixJob, RowGroups[]>(
  (job) => {
    if (commanders.length === 0) throw new Error("matrix worker used before init");
    const out: RowGroups[] = [];
    for (let i = job.from; i < job.to; i++) out.push(rowGroups(commanders[i]!, columns, h, posOf, commanders));
    return out;
  },
  async (msg: MatrixBroadcast) => {
    posByName = new Map(msg.positions);
    const store = await connect(loadConfig());
    try {
      const byId = new Map((await store.cards.find({ _id: { $in: msg.ids } }).toArray()).map((c) => [c._id, c] as const));
      const banned = await bannedOracleIds(store.cards as never);
      const tags = new Map(withoutBanned(await store.db.collection<CardTags>(DERIVED_COLLECTION).find({}).toArray(), banned).map((r) => [r.oracleId, r] as const));
      const deckCards = msg.ids.map((id) => {
        const card = byId.get(id)!;
        const row = tags.get(card._id);
        // `unclaimed` is a derive diagnostic nothing reads; the build's main thread ships its rows without it (`shippedTags`).
        const { unclaimed: _unclaimed, ...rest } = (row ?? {}) as Record<string, unknown>;
        return { card: { ...card, ...docToCard(card) }, tags: row ? rest : null };
      }) as unknown as DeckCard[];
      ({ columns, commanders } = matrixScope(deckCards));
    } finally {
      await store.close();
    }
  },
);
