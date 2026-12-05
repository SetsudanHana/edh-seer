import { scaleLinear } from "d3-scale";
import type { ColourCurve, ConditionalSeries } from "@edh-seer/matcher/colour-curves";
import { COLOUR_NAME, COLOUR_VAR, percent } from "./colour-sources.js";

/** ONE COLOUR'S CHART (#1954). d3-scale lays it out, React draws it. Distances are SVG user units inside one viewBox, so the chart scales with its block.
 *  Two scales, each with its own axis: the count of sources on the left, 0 to 100 per cent on the right. The step line is S(t); the three bands are P(at least 1, 2, 3)
 *  with both ends drawn (no mulligan, free mulligan). Nothing here reads hover: a turn is chosen by a tap on its column or by the stepper beside the chart. */
const W = 360, H = 190, ML = 30, MR = 36, MT = 10, MB = 34;
/** The bands' line patterns: the same hue, told apart by pattern, never by colour alone. */
export const BAND_DASH: Record<1 | 2 | 3, string | undefined> = { 1: undefined, 2: "5 3", 3: "1.5 3" };

const rectOf = (n: number) => ({ x0: ML, x1: W - MR, y0: MT, y1: H - MB, n });
/** A step line through one value a turn, each held across its turn's column. */
export function stepPath(values: readonly number[], x: (t: number) => number, y: (v: number) => number): string {
  return values.map((v, i) => `${i === 0 ? `M${x(0.5)},${y(v)}` : `V${y(v)}`}H${x(i + 1.5)}`).join("");
}
const linePath = (values: readonly number[], x: (t: number) => number, y: (v: number) => number): string => values.map((v, i) => `${i === 0 ? "M" : "L"}${x(i + 1)},${y(v)}`).join("");
const bandPath = (hi: readonly number[], lo: readonly number[], x: (t: number) => number, y: (v: number) => number): string =>
  `${linePath(hi, x, y)}${[...lo].map((v, i) => [v, i] as const).reverse().map(([v, i]) => `L${x(i + 1)},${y(v)}`).join("")}Z`;

export function ColourChart({ curve, conditional, selected, onSelect, dueTurns }: {
  curve: ColourCurve;
  conditional?: ConditionalSeries;
  selected: number | null;
  onSelect: (turn: number) => void;
  /** The turns at which some card asks for this colour: ticks under the axis. */
  dueTurns: readonly number[];
}): React.JSX.Element {
  const r = rectOf(curve.online.length);
  const x = scaleLinear().domain([0.5, r.n + 0.5]).range([r.x0, r.x1]);
  const top = Math.max(1, ...curve.online, ...(conditional?.online ?? []));
  const yS = scaleLinear().domain([0, top]).range([r.y1, r.y0]);
  const yP = scaleLinear().domain([0, 1]).range([r.y1, r.y0]);
  const colour = COLOUR_VAR[curve.colour];
  const turns = curve.online.map((_, i) => i + 1);
  const sTicks = [...new Set([0, Math.round(top / 2), top])];
  const summary = `${COLOUR_NAME[curve.colour]} sources by turn: ${curve.online[0]} on turn 1, ${curve.online[2]} on turn 3, ${curve.online[4]} on turn 5, ${curve.online[r.n - 1]} on turn ${r.n}.`;
  return (
    <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={summary} className="w-full h-auto block" data-chart={curve.colour}>
      {pTicks.map((p) => <line key={p} x1={r.x0} x2={r.x1} y1={yP(p)} y2={yP(p)} stroke="var(--separator)" strokeWidth={0.5} />)}
      {/* The probability bands: the space between the two ends, then both ends as lines. */}
      {curve.atLeast.map((a) => (
        <g key={a.k} data-band={a.k}>
          {a.mulligan && <path d={bandPath(a.noMulligan, a.mulligan, x, yP)} fill={colour} opacity={0.12} data-band-fill={a.k} />}
          <path d={linePath(a.noMulligan, x, yP)} fill="none" stroke={colour} strokeWidth={1} strokeDasharray={BAND_DASH[a.k]} opacity={0.85} data-end="no-mulligan" />
          {a.mulligan && <path d={linePath(a.mulligan, x, yP)} fill="none" stroke={colour} strokeWidth={1} strokeDasharray={BAND_DASH[a.k]} opacity={0.85} data-end="mulligan" />}
        </g>
      ))}
      {conditional && <path d={stepPath(conditional.online, x, yS)} fill="none" stroke={colour} strokeWidth={2} strokeDasharray="7 4" strokeLinejoin="round" data-conditional={conditional.condition} />}
      <path d={stepPath(curve.online, x, yS)} fill="none" stroke={colour} strokeWidth={2.5} strokeLinejoin="round" data-series="S" />
      {selected !== null && <line x1={x(selected)} x2={x(selected)} y1={r.y0} y2={r.y1} stroke="var(--muted)" strokeWidth={0.75} strokeDasharray="2 2" data-selected={selected} />}
      {/* The axes. Left: sources (a count). Right: chance (0 to 100 per cent). */}
      <line x1={r.x0} x2={r.x1} y1={r.y1} y2={r.y1} stroke="var(--edge)" strokeWidth={1} />
      {sTicks.map((v) => <text key={v} x={r.x0 - 4} y={yS(v)} textAnchor="end" dominantBaseline="middle" fontSize={10} className="font-mono" fill="var(--muted)">{v}</text>)}
      {pTicks.map((p) => <text key={p} x={r.x1 + 4} y={yP(p)} textAnchor="start" dominantBaseline="middle" fontSize={10} className="font-mono" fill="var(--muted)">{p * 100}%</text>)}
      <text x={r.x0 - 4} y={r.y0 - 2} textAnchor="start" fontSize={10} className="font-mono" fill="var(--muted)">Sources</text>
      <text x={r.x1 + 4} y={r.y0 - 2} textAnchor="end" fontSize={10} className="font-mono" fill="var(--muted)">Chance</text>
      {turns.filter((t) => t === 1 || t % 2 === 1).map((t) => <text key={t} x={x(t)} y={r.y1 + 13} textAnchor="middle" fontSize={10} className="font-mono" fill="var(--muted)">{t}</text>)}
      <text x={(r.x0 + r.x1) / 2} y={H - 4} textAnchor="middle" fontSize={10} className="font-mono" fill="var(--muted)">Turn</text>
      {/* The value of S at the last turn, written where the line ends. */}
      <text x={r.x1 - 3} y={yS(curve.online[r.n - 1]!) - 5} textAnchor="end" fontSize={10} className="font-mono" fill={colour} data-s-label="end">S {curve.online[r.n - 1]}</text>
      {dueTurns.map((t) => <rect key={t} x={x(t) - 1.5} y={r.y1 + 16} width={3} height={5} fill={colour} aria-hidden="true" data-due={t} />)}
      {/* A tap on a turn's column chooses that turn. */}
      {turns.map((t) => <rect key={t} x={x(t - 0.5)} y={r.y0} width={x(t + 0.5) - x(t - 0.5)} height={r.y1 - r.y0} fill="transparent" data-turn={t} onClick={() => onSelect(t)} />)}
    </svg>
  );
}
const pTicks = [0, 0.5, 1];

/** The figures of one turn, worded for the detail table: both ends of each band. */
export function bandCell(a: ColourCurve["atLeast"][number], i: number): string {
  return a.mulligan ? `${percent(a.noMulligan[i]!)} with no mulligan · ${percent(a.mulligan[i]!)} with a free mulligan` : `${percent(a.noMulligan[i]!)} with no mulligan · no free-mulligan figure`;
}
