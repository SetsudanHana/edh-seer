/** The part of the byte-identity gate that runs INSIDE Chromium (rebuild unit 4.1, #1955). `sim-byte-identity.ts` bundles this file with esbuild
 *  and calls `globalThis.simByteIdentity(decks)` with the resolved DeckCards as JSON, so the browser needs no Mongo. */
import { simulateCanonical } from "@edh-seer/matcher/sim-entry";
import { runArms, type DeckInputs, type DeckRun } from "./sim-byte-identity-core.js";

(globalThis as unknown as { simByteIdentity: (job: { decks: DeckInputs[]; trials: number; turns: number }) => DeckRun[] }).simByteIdentity =
  ({ decks, trials, turns }) => decks.map((d) => runArms(simulateCanonical, d, () => performance.now(), trials, turns));
