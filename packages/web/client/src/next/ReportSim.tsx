import { useEffect, useState } from "react";
import type { SimJsonV1 } from "@edh-seer/matcher/sim-json";
import { PreconSim } from "../components/PreconSim.js";
import { runSimWorker } from "../lib/report-sim-run.js";
import { simInputOf } from "../lib/report-sim-input.js";
import type { AnalyzeResponse } from "../types.js";

/** THE REPORT'S FIRST SIM PASS (unit 4.9, #1993), behind `VITE_REPORT_SIM=1`: the deck's `sim.json` computed in a Worker and shown with the precon page's table. MINIMAL ON PURPOSE: not reviewed as UI until O1, when the opponents are live and the section goes out.
 *  Loaded lazily by `ReportNext` only when the switch is on. */
export function ReportSim({ data }: { data: AnalyzeResponse }): React.JSX.Element | null {
  const input = simInputOf(data);
  const [state, setState] = useState<{ sim: SimJsonV1 } | { error: string } | null>(null);
  useEffect(() => {
    if (!input) return;
    let live = true;
    const abort = new AbortController();
    setState(null);
    // @ts-ignore (`VITE_REPORT_SIM_ENGINE` is defined by client/vite.config.ts when the switch is on)
    const engine: string = import.meta.env.VITE_REPORT_SIM_ENGINE ?? "";
    runSimWorker({ engine, decklist: input.decklist, commanders: input.commanders, base: input.base }, undefined, abort.signal).then(
      (bytes) => { if (live) setState({ sim: JSON.parse(bytes) as SimJsonV1 }); },
      (e: unknown) => { if (live) setState({ error: e instanceof Error ? e.message : String(e) }); },
    );
    return () => { live = false; abort.abort(); };
  }, [input]);
  if (!input) return null;
  if (!state) return <p className="text-sm text-(--muted)" data-testid="report-sim-running">Running the mana simulation.</p>;
  if ("error" in state) return <p className="text-sm text-danger" data-testid="report-sim-error">The mana simulation failed: {state.error}</p>;
  return <PreconSim sim={state.sim} />;
}
