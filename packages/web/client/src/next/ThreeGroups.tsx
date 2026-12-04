import { useMemo, useState } from "react";
import { scaleLinear } from "d3-scale";
import { normalizeName } from "@edh-seer/data/names";
import { defaultFocus } from "@edh-seer/matcher/orbit-data";
import { threeGroups, type GroupCard } from "@edh-seer/matcher/three-groups";
import type { AnalyzeResponse } from "../types.js";
import type { RecordSource } from "../lib/analysis-lookup.js";
import { deckReadOf } from "./deck-read.js";
import { NextSection } from "./NextSection.js";
import { ReadShare } from "./ReadShare.js";
import { orbitDataOf } from "./orbit-map-model.js";
import type { MapFocus } from "./use-map-focus.js";
import { usePlanPin } from "./use-plan-pin.js";

/** THE THREE GROUPS (#1927): every card in the deck sorted into Unread, Role by design and Read cards (a histogram by edge count), counts only.
 *  The partition is `@edh-seer/matcher/three-groups`; the numbers per card are the Plan table's. d3-scale lays the bars out, React draws them. */
export const GROUPS_GLOSSARY = "Every card in the deck, in three groups: cards whose job forms no edge, cards we have not read, and the rest by how many edges they have.";
const ROLE_LABEL: Record<string, string> = { land: "land", tax: "tax", "win-game": "win the game", "extra-turn": "extra turn", "extra-phase": "extra phase" };
const cardsOf = (n: number): string => `${n} ${n === 1 ? "card" : "cards"}`;

/** The names behind a count, with ×copies, as ReadShare lists them. Each is a button that puts the card in the middle of the deck map. */
function Names({ id, cards, put }: { id: string; cards: readonly GroupCard[]; put: (name: string) => void }): React.JSX.Element {
  return (
    <ul id={id} className="flex flex-col gap-1 text-sm">
      {cards.length === 0 ? <li className="text-(--muted)">No cards.</li> : cards.map((c) => (
        <li key={c.name}>
          <button type="button" className="min-h-11 text-left text-(--accent) hover:underline" aria-label={`Put ${c.name} in the middle`} onClick={() => put(c.name)}>
            {c.name}{c.copies > 1 ? ` ×${c.copies}` : ""}
          </button>
        </li>
      ))}
    </ul>
  );
}

/** The one line that says which group or bin holds the card in the middle of the map. */
function Mark({ name }: { name: string }): React.JSX.Element {
  return <p data-middle-mark className="text-sm">{name}, in the middle of the map, is here.</p>;
}

/** A count that opens its list. A tap target of at least 44 px. */
const TAP = "min-h-11 min-w-11 text-left text-(--accent) hover:underline";

export function ThreeGroups({ data, source, focus }: { data: AnalyzeResponse; source: RecordSource | null; focus: MapFocus }): React.JSX.Element {
  const { report, graph } = data;
  const { plan } = usePlanPin(report);
  const [open, setOpen] = useState<string | null>(null);
  const toggle = (id: string) => setOpen((now) => (now === id ? null : id));

  const groups = useMemo(() => source
    ? threeGroups(report, graph, (n) => source.readStateOf(normalizeName(n)), (n) => (source.effectKindsOf ? source.effectKindsOf(normalizeName(n)) : []), plan)
    : null, [report, graph, source, plan]);
  // The middle card as the map resolves it: what was asked for if the map has it, else where the map starts.
  const middle = useMemo(() => {
    if (!source) return undefined;
    const orbit = orbitDataOf(data, source, plan);
    return focus.asked !== undefined && orbit.cards[focus.asked] !== undefined ? focus.asked : defaultFocus(orbit);
  }, [data, source, plan, focus.asked]);
  const put = (name: string) => {
    focus.put(name);
    const target = document.getElementById("deck-map-heading") ?? document.getElementById("deck-map");
    if (typeof target?.scrollIntoView === "function") target.scrollIntoView({ block: "start" });
  };
  const read = useMemo(() => (source ? deckReadOf(report, source) : null), [report, source]);

  const readShare = read && groups
    ? <>
      <p className="text-sm text-(--muted)">The read share covers all {cardsOf(groups.total)} in the three groups.</p>
      <ReadShare read={read} idPrefix="groups-read-names" />
    </>
    : <p className="text-sm text-(--muted)">The records for this analysis are not available, so the groups and the read share are not shown.</p>;

  const body = (g: NonNullable<typeof groups>) => {
    const max = Math.max(1, ...g.read.bins.flatMap((b) => [b.count, b.onPlan ?? 0]));
    const x = scaleLinear().domain([0, max]).range([0, 100]);
    const holds = (cards: readonly GroupCard[]) => middle !== undefined && cards.some((c) => c.name === middle);
    const mark = (cards: readonly GroupCard[]) => holds(cards) && <Mark name={middle!} />;
    const listing = (id: string, cards: readonly GroupCard[]) => open === id && <Names id={id} cards={cards} put={put} />;
    return (
      <div className="flex flex-col gap-4">
        <div className="flex flex-col gap-1" role="group" aria-label="Unread cards">
          <h3 className="t-subsection">Unread</h3>
          <button type="button" className={TAP} aria-expanded={open === "groups-unread"} aria-controls="groups-unread" onClick={() => toggle("groups-unread")}>
            {cardsOf(g.unread.count)}
          </button>
          {g.unread.noState > 0 && <p className="text-sm text-(--muted)">{g.unread.noState} of them {g.unread.noState === 1 ? "has" : "have"} no read state in this version of the data.</p>}
          {g.unread.noKinds > 0 && <p className="text-sm text-(--muted)">{g.unread.noKinds} {g.unread.noKinds === 1 ? "card" : "cards"} whose abilities are not in this version of the data.</p>}
          {mark(g.unread.cards)}
          {listing("groups-unread", g.unread.cards)}
        </div>

        <div className="flex flex-col gap-1" role="group" aria-label="Role by design">
          <h3 className="t-subsection">Role by design</h3>
          <button type="button" className={TAP} aria-expanded={open === "groups-role"} aria-controls="groups-role" onClick={() => toggle("groups-role")}>
            {cardsOf(g.role.count)}
          </button>
          <div className="flex flex-wrap gap-2">
            {g.role.roles.map((r) => (
              <button
                key={r.role} type="button" className={`${TAP} border border-(--separator) rounded-(--radius) px-3`}
                aria-expanded={open === `groups-role-${r.role}`} aria-controls={`groups-role-${r.role}`} onClick={() => toggle(`groups-role-${r.role}`)}
              >
                {ROLE_LABEL[r.role] ?? r.role} {r.count}
              </button>
            ))}
          </div>
          {mark(g.role.cards)}
          {listing("groups-role", g.role.cards)}
          {g.role.roles.map((r) => <div key={r.role}>{listing(`groups-role-${r.role}`, r.cards)}</div>)}
        </div>

        <div className="flex flex-col gap-1" role="group" aria-label="Read cards">
          <h3 className="t-subsection">Read cards</h3>
          <p className="font-mono">{cardsOf(g.read.count)}</p>
          {!g.hasPlan && <p className="text-sm text-(--muted)">No plan is pinned, so on-plan bars are not drawn.</p>}
          <ul className="flex flex-col gap-1">
            {g.read.bins.map((b) => (
              <li key={b.id} className="flex flex-col">
                <button
                  type="button" className="min-h-11 w-full flex items-center gap-2 text-left"
                  aria-expanded={open === `groups-bin-${b.id}`} aria-controls={`groups-bin-${b.id}`} onClick={() => toggle(`groups-bin-${b.id}`)}
                >
                  <span className="w-14 shrink-0 font-mono">{b.label} {b.label === "1" ? "edge" : "edges"}</span>
                  <span className="flex flex-col gap-1 flex-1" aria-hidden="true">
                    <span className="block h-3 bg-(--accent)" style={{ width: `${x(b.count)}%` }} />
                    {b.onPlan !== null && <span className="block h-3 border border-(--accent)" style={{ width: `${x(b.onPlan)}%` }} />}
                  </span>
                  <span className="font-mono shrink-0">{b.count}{b.onPlan !== null && ` · ${b.onPlan} on-plan`}</span>
                </button>
                {mark(b.cards)}
                {open === `groups-bin-${b.id}` && (
                  <div id={`groups-bin-${b.id}`} className="flex flex-col gap-1">
                    <Names id={`groups-bin-${b.id}-names`} cards={b.cards} put={put} />
                    {b.onPlan !== null && <>
                      <p className="text-sm text-(--muted)">Cards whose on-plan edges fall in this bin:</p>
                      <Names id={`groups-bin-${b.id}-on-plan`} cards={b.onPlanCards} put={put} />
                    </>}
                  </div>
                )}
              </li>
            ))}
          </ul>
        </div>
        {source && !source.effectKindsOf && <p className="text-sm text-(--muted)">These records do not carry ability kinds, so only the land role is shown.</p>}
      </div>
    );
  };

  return <NextSection id="groups" title="The three groups" glossary={GROUPS_GLOSSARY} readShare={readShare}>{groups && body(groups)}</NextSection>;
}
