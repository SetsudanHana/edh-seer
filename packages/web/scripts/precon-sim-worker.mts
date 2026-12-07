/** Worker thread of the precon build's sim step (rebuild unit 4.7): a broadcast hands it the missed decks once; an item is the index of one. Results come back in input order (`@edh-seer/data/parallel`). */
import { isMainThread } from "node:worker_threads";
import { serveWorker } from "@edh-seer/data/parallel";
import { simulateBytes, type SimJob } from "./precon-sim-cache.mts";

export interface SimWork { jobs: SimJob[]; trials: number; turns: number }
let work: SimWork = { jobs: [], trials: 0, turns: 0 };
export const run = (i: number): string => simulateBytes(work.jobs[i]!, work.trials, work.turns);
if (!isMainThread) serveWorker<number, string>(run, (msg: SimWork) => { work = msg; });
