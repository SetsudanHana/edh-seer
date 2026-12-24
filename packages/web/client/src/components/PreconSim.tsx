import type { SimJsonV1 } from "@edh-seer/matcher/sim-json";
import { preconSimView, SIM_ARM_LABEL, SIM_GLOSSARY, SIM_HEADING, SIM_INERT_NOTE, SIM_PAYABLE_NOTE, SIM_PLAY_NOTE, SIM_RULE } from "../lib/precon-sim.js";

const TH = "px-2 py-1 text-left font-normal text-(--muted)";
const TD = "px-2 py-1 font-mono tabular-nums";

/** THE SIM TABLE OF A PRECON PAGE (unit 4.8b), behind the not-live switch (`precon-sim-switch.ts`): the headline cells for both arms, from the page's `<slug>.sim.json`, written from `preconSimView` like the crawler's block. */
export function PreconSim({ sim }: { sim: SimJsonV1 }): React.JSX.Element {
  const v = preconSimView(sim);
  return (
    <section aria-labelledby="sim-title" className="flex flex-col gap-3 max-w-[68ch]" data-testid="precon-sim">
      <h2 id="sim-title" className="t-section">{SIM_HEADING}</h2>
      <p className="text-(--muted)">{SIM_GLOSSARY}</p>
      <p className="text-sm text-(--muted)">{SIM_INERT_NOTE} {v.trials.toLocaleString("en-US")} games for each way of spending the mana.</p>
      <div className="overflow-x-auto" role="region" aria-label={SIM_HEADING} tabIndex={0}>
        <table className="text-sm border-collapse">
          <thead>
            <tr className="border-b border-(--separator)">
              <th scope="col" className={TH}>Measure</th>
              <th scope="col" className={TH}>Turn</th>
              <th scope="col" className={TH}>{SIM_ARM_LABEL.greedy}</th>
              <th scope="col" className={TH}>{SIM_ARM_LABEL.holdUp}</th>
            </tr>
          </thead>
          <tbody>
            {v.rows.map((r) => (
              <tr key={r.id} data-row={r.id} className="border-b border-(--separator)">
                <th scope="row" className={TH}>{r.label}</th>
                <td className={TD}>{r.turn}</td>
                <td className={TD} data-arm="greedy">{r.greedy}</td>
                <td className={TD} data-arm="holdUp">{r.holdUp}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="text-sm">{SIM_RULE}</p>
      <p className="text-sm">{SIM_PLAY_NOTE}</p>
      <p className="text-sm text-(--muted)">{SIM_PAYABLE_NOTE}</p>
      {v.notRun && <p className="text-sm text-(--muted)" data-unhandled-share>{v.notRun}</p>}
      <p className="text-sm text-(--muted)" data-unread-share>{v.unread}</p>
    </section>
  );
}
