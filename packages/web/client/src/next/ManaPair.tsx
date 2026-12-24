import { useEffect, useRef, useState, type ReactNode } from "react";
import { armsDiffer, halfWidth, MAX_MANA_SHOWN, shareText, SIM_PLAY_NOTE, type ArmName, type ManaPair as ManaPairModel } from "./mana-pair.js";
import type { DeckRead } from "./deck-read.js";
import { NextSection } from "./NextSection.js";
import { ReadShare } from "./ReadShare.js";

/** THE MANA FIGURES, BOTH ARMS TOGETHER (rebuild unit 4.6, spec D1 3.2 and the pair rule P19). Two figures: the chance of at least m mana on each turn, and the median mana with its quartiles.
 *  Every turn is two rows, greedy then hold-up, so no figure can show one arm: the model type holds both, and the render test (F5) counts the figures that show one. Whole percents.
 *  A cell marked with an asterisk is one where the arms differ by more than the 95% interval at the trial count (1.96 binomial standard errors). The data is a fixture until the worker feed (unit 4.9). */
export const MANA_PAIR_GLOSSARY = "Mana per turn is the mana your board could tap that turn, before anything is spent. It is shown for two ways of spending it, side by side.";
export const MANA_PAIR_RULE = "Greedy spends everything it can pay for on your own turn, so it usually makes more mana. Hold-up keeps back the mana for the cheapest answer or protection instant in your hand, if it can pay for one. While it holds one, payable or not, it also saves mana for ramp abilities it can use at instant speed, such as an artifact you sacrifice to find a land. Once it has held one, it spends its untapped mana at the end of the turn just before yours: on those abilities, on other abilities, and on instants and cards with flash that it is not holding. A real game usually falls between the two.";
export const ARM_LABEL: Record<ArmName, string> = { greedy: "Greedy", holdUp: "Hold-up" };
const ARMS: readonly ArmName[] = ["greedy", "holdUp"];

const TH = "px-2 py-1 text-left font-normal text-(--muted)";
const TD = "px-2 py-1 font-mono tabular-nums";
const ROW = "border-b border-(--separator)";
/** Marks a cell whose arms differ beyond the interval. Text, not colour alone. */
const MARK = "*";
export { shareText };
/** The sideways-scroll hint, shown only while the table really overflows its region (`scrollWidth > clientWidth`, measured), not by breakpoint. */
export const SCROLL_HINT = "This table is wider than the screen: scroll sideways for the larger amounts of mana.";

function Cell({ differs, children }: { differs: boolean; children: ReactNode }): React.JSX.Element {
  return <td className={TD}>{children}{differs && <><span aria-hidden="true">{MARK}</span><span className="sr-only"> (the arms differ by more than the interval)</span></>}</td>;
}

/** `read` is REQUIRED (#1923; spec D1 section 5 "Unread share"): a sim figure says how much of the deck it rests on, the unread and model-read share and the card names. */
export function ManaPair({ pair, read, fixture = false }: { pair: ManaPairModel; read: DeckRead; fixture?: boolean }): React.JSX.Element {
  if (!read) throw new Error("a mana figure needs the deck's read share");
  const n = pair.greedy.trials;
  const scroller = useRef<HTMLDivElement>(null);
  const [overflows, setOverflows] = useState(false);
  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const measure = (): void => setOverflows(el.scrollWidth > el.clientWidth);
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [pair]);
  const ms = Array.from({ length: pair.maxMana }, (_, k) => k + 1);
  const widest = Math.max(...pair.greedy.turns.flatMap((t) => ms.map((m) => halfWidth(pair, t.turn, m))));
  return (
    <NextSection
      id="mana-pair" title="Mana per turn" glossary={MANA_PAIR_GLOSSARY} wide
      readShare={<>
        <ReadShare read={read} idPrefix="mana-read-names" />
        {pair.unhandledShare && <p className="text-sm text-(--muted)" data-unhandled-share>Not run: {pair.unhandledShare.unhandled} {pair.unhandledShare.unhandled === 1 ? "ability" : "abilities"} the engine reads but does not use in these games, and {pair.unhandledShare.needsOpponents} that {pair.unhandledShare.needsOpponents === 1 ? "waits" : "wait"} for an opponent's action.{pair.unhandledShare.cardLevel > 0 && <> {pair.unhandledShare.cardLevel} {pair.unhandledShare.cardLevel === 1 ? "card has" : "cards have"} triggers or text the tagger could not read.</>}</p>}
      </>}
    >
      <p className="text-sm text-(--muted)">{n.toLocaleString("en-US")} games for each way of spending the mana, from one shuffle seed. {fixture && "These are sample figures, not this deck's."}</p>
      <figure data-mana-figure="at-least" className="flex flex-col gap-1">
        <figcaption className="text-sm">Chance of at least this much mana, by turn</figcaption>
        {overflows && <p className="text-sm text-(--muted)" data-scroll-hint>{SCROLL_HINT}</p>}
        <div ref={scroller} className="overflow-x-auto" role="region" aria-label="Chance of at least this much mana, by turn" tabIndex={0}>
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
                <tr key={`${gt.turn}-${arm}`} data-arm={arm} data-turn={gt.turn} className={arm === "holdUp" ? ROW : undefined}>
                  <th scope="row" className={`${TH} font-mono`}>{arm === "greedy" ? gt.turn : <span className="sr-only">{gt.turn}</span>}</th>
                  <th scope="row" className={TH}>{ARM_LABEL[arm]}</th>
                  {ms.map((m) => <Cell key={m} differs={armsDiffer(pair, gt.turn, m)}>{shareText(pair[arm].turns[gt.turn - 1]!.atLeast[m - 1]!, n)}</Cell>)}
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
                  <tr key={`${gt.turn}-${arm}`} data-arm={arm} data-turn={gt.turn} className={arm === "holdUp" ? ROW : undefined}>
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
      <p className="text-sm">{SIM_PLAY_NOTE}</p>
      <p className="text-sm text-(--muted)">
        {MARK} The two ways differ by more than the 95% interval at this cell. The interval is 1.96 standard errors of a share at {n.toLocaleString("en-US")} games, at most {(100 * widest).toFixed(1)} points either side.
        Shares are whole percents; {'"<1%"'} is some games but under one in a hundred, {'"0%"'} is none, {'">99%"'} is all but a few games, and {'"100%"'} is every game.
        Each column counts the games with that much mana or more{pair.maxMana === MAX_MANA_SHOWN ? `, so ${MAX_MANA_SHOWN}+ means ${MAX_MANA_SHOWN} or more` : ""}; the table ends at the most mana any game made, or at {MAX_MANA_SHOWN}+.
      </p>
    </NextSection>
  );
}
