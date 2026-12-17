/** THE REPORT'S SIM WORKER, AS A PLAIN FUNCTION (unit 4.9, #1993): one request in, one answer out, no Worker global. `sim-worker.ts` wires it to `onmessage`; `sim-worker.test.ts` calls it in node. Everything it does for the bytes is `@edh-seer/matcher/sim-deck`,
 *  the module the precon build calls, so the bytes cannot differ from the build's. It never throws: a failure is `{ ok: false, error }`, carrying the request's id, so the page can say so rather than wait.
 *
 *  Two forms of request. `deck` carries the DeckCards (what a test or a caller that already holds them sends); `text` carries the decklist, the Commander box and the static base URL, and the Worker resolves the deck itself (`resolveSimDeck`, the build's resolver).
 *  CEILING: the per-card cells and per-game arrays the report will want (spec §7: "4.9 computes them in the Worker from the full result") are NOT built here: this unit's Worker answers the `sim.json` bytes only. */
import { StaticLookup } from "@edh-seer/matcher/static-lookup";
import { SIM_TRIALS, SIM_TURNS, resolveSimDeck, simJsonOfDeck } from "@edh-seer/matcher/sim-deck";
import type { DeckCard } from "@edh-seer/matcher/types";

export type SimRequest =
  | { kind: "deck"; id: number; engine: string; commanders: DeckCard[]; library: DeckCard[]; trials?: number; turns?: number }
  | { kind: "text"; id: number; engine: string; decklist: string; commanders: string | undefined; base: string };
export type SimResponse = { id: number; ok: true; bytes: string } | { id: number; ok: false; error: string };

export async function handleSimRequest(req: SimRequest, fetchImpl: typeof fetch = (...a) => fetch(...a)): Promise<SimResponse> {
  const id = typeof (req as { id?: unknown })?.id === "number" ? req.id : -1;
  try {
    if (req.kind === "deck") return { id, ok: true, bytes: simJsonOfDeck(req, req.engine, req.trials ?? SIM_TRIALS, req.turns ?? SIM_TURNS) };
    if (req.kind === "text") {
      const d = await resolveSimDeck(req.decklist, req.commanders, new StaticLookup(req.base, fetchImpl));
      if (d.missing.length > 0) throw new Error(`${d.missing.length} card(s) did not resolve for the sim: ${d.missing.slice(0, 5).join(", ")}`);
      return { id, ok: true, bytes: simJsonOfDeck(d, req.engine) };
    }
    throw new Error(`unknown sim request kind: ${String((req as { kind?: unknown }).kind)}`);
  } catch (e) {
    return { id, ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}
