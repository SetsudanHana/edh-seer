import type { ReactNode } from "react";
import { armsDiffer, halfWidth, type ArmName, type ManaPair as ManaPairModel } from "./mana-pair.js";
import { NextSection } from "./NextSection.js";

/** THE MANA FIGURES, BOTH ARMS TOGETHER (rebuild unit 4.6, spec D1 3.2 and the pair rule P19). Two figures: the chance of at least m mana on each turn, and the median mana with its quartiles.
 *  Every turn is two rows, greedy then hold-up-2, so no figure can show one arm: the model type holds both, and the render test (F5) counts the figures that show one. Whole percents.
 *  A cell marked with an asterisk is one where the arms differ by more than the 95% interval at the trial count (1.96 binomial standard errors). The data is a fixture until the worker feed (unit 4.9). */
export const MANA_PAIR_GLOSSARY = "Mana per turn is the mana your board could tap that turn, before anything is spent. It is shown for two ways of spending it, side by side.";
export const MANA_PAIR_RULE = "Greedy spends everything it can pay for, so it is a ceiling. Hold-up-2 keeps 2 mana back every turn, whether or not an answer is in hand. The truth is between the two.";
export const ARM_LABEL: Record<ArmName, string> = { greedy: "Greedy", holdUp2: "Hold-up-2" };
const ARMS: readonly ArmName[] = ["greedy", "holdUp2"];

const TH = "px-2 py-1 text-left font-normal text-(--muted)";
const TD = "px-2 py-1 font-mono tabular-nums";
const ROW = "border-b border-(--separator)";
/** Marks a cell whose arms differ beyond the interval. Text, not colour alone. */
const MARK = "*";

function Cell({ differs, children }: { differs: boolean; children: ReactNode }): React.JSX.Element {
  return <td className={TD}>{children}{differs && <><span aria-hidden="true">{MARK}</span><span className="sr-only"> (the arms differ by more than the interval)</span></>}</td>;
}

export function ManaPair({ pair, readShare, fixture = false }: { pair: ManaPairModel; readShare?: ReactNode; fixture?: boolean }): React.JSX.Element {
  const n = pair.greedy.trials;
  const ms = Array.from({ length: pair.maxMana }, (_, k) => k + 1);
  const widest = Math.max(...pair.greedy.turns.flatMap((t) => ms.map((m) => halfWidth(pair, t.turn, m))));
  return (
    <NextSection
      id="mana-pair" title="Mana per turn" glossary={MANA_PAIR_GLOSSARY} wide
      readShare={readShare ?? <p className="text-sm text-(--muted)">{n.toLocaleString("en-US")} games for each way of spending the mana, from one shuffle seed. {fixture && "These are sample figures, not this deck's."}</p>}
    >
      <figure data-mana-figure="at-least" className="flex flex-col gap-1">
        <figcaption className="text-sm">Chance of at least this much mana, by turn</figcaption>
        <div className="overflow-x-auto">
          <table className="text-sm border-collapse">
            <thead>
              <tr className={ROW}>
                <th scope="col" className={TH}>Turn</th>
                <th scope="col" className={TH}>Spending</th>
                {ms.map((m) => <th key={m} scope="col" className={`${TH} font-mono`}>{m}+</th>)}
              </tr>
            </thead>
            <tbody>
              {pair.greedy.turns.map((gt) => ARMS.map((arm) => (
                <tr key={`${gt.turn}-${arm}`} data-arm={arm} data-turn={gt.turn} className={arm === "holdUp2" ? ROW : undefined}>
                  <th scope="row" className={`${TH} font-mono`}>{arm === "greedy" ? gt.turn : <span className="sr-only">{gt.turn}</span>}</th>
                  <th scope="row" className={TH}>{ARM_LABEL[arm]}</th>
                  {ms.map((m) => <Cell key={m} differs={armsDiffer(pair, gt.turn, m)}>{pair[arm].turns[gt.turn - 1]!.atLeast[m - 1]!.pct}%</Cell>)}
                </tr>
              )))}
            </tbody>
          </table>
        </div>
      </figure>
      <figure data-mana-figure="median" className="flex flex-col gap-1">
        <figcaption className="text-sm">Median mana, with the quartiles, by turn</figcaption>
        <div className="overflow-x-auto">
          <table className="text-sm border-collapse">
            <thead>
              <tr className={ROW}>
                <th scope="col" className={TH}>Turn</th>
                <th scope="col" className={TH}>Spending</th>
                <th scope="col" className={TH}>Median</th>
                <th scope="col" className={TH}>Quartiles</th>
              </tr>
            </thead>
            <tbody>
              {pair.greedy.turns.map((gt) => ARMS.map((arm) => {
                const t = pair[arm].turns[gt.turn - 1]!;
                return (
                  <tr key={`${gt.turn}-${arm}`} data-arm={arm} data-turn={gt.turn} className={arm === "holdUp2" ? ROW : undefined}>
                    <th scope="row" className={`${TH} font-mono`}>{arm === "greedy" ? gt.turn : <span className="sr-only">{gt.turn}</span>}</th>
                    <th scope="row" className={TH}>{ARM_LABEL[arm]}</th>
                    <td className={TD}>{t.median}</td>
                    <td className={TD}>{t.p25} to {t.p75}</td>
                  </tr>
                );
              }))}
            </tbody>
          </table>
        </div>
      </figure>
      <p className="text-sm">{MANA_PAIR_RULE}</p>
      <p className="text-sm text-(--muted)">
        {MARK} The two ways differ by more than the 95% interval at this cell. The interval is 1.96 standard errors of a share at {n.toLocaleString("en-US")} games, at most {(100 * widest).toFixed(1)} points either side.
        Shares are whole percents.
      </p>
    </NextSection>
  );
}
