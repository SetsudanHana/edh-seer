import { afterEach, expect, test } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, useNavigate } from "react-router";
import type { NamedGroup } from "@edh-seer/matcher/suggestions";
import { reportPlan } from "@edh-seer/matcher/on-plan";
import type { AnalyzeResponse } from "../types.js";
import { suggestionBlock, suggestionViews } from "../lib/precon-suggestions.js";
import { SameJob, SAME_JOB_UNAVAILABLE, SAME_JOB_UNSUPPORTED, SAME_JOB_EMPTY } from "./SameJob.js";
import { canGiveSameJob, deckNamesOf, onPlanOf, sameJobOf, type SameJobSource } from "./same-job.js";

afterEach(cleanup);

/** A deck with a plan of two tags, a commander, and two cards that do a job. */
const DECK = {
  commanderColorIdentity: ["U", "B"],
  report: {
    commanders: ["Cmdr"],
    axis: [{ tag: "sac", weight: 1 }, { tag: "ramp-tag", weight: 0.5 }],
    edges: [],
    cards: [{ name: "Cmdr", isCommander: true }, { name: "Sol Ring" }, { name: "Sol Ring" }, { name: "Arcane Signet" }],
  },
} as unknown as AnalyzeResponse;

/** Candidates the fake offers, each with the tags of its edges. Order: on-plan edges, then edges, then name: the matcher's rule, in miniature. */
const CANDS = [{ name: "Mind Stone", tags: ["ramp-tag"] }, { name: "Thought Vessel", tags: ["sac", "sac2"] }, { name: "Sol Ring", tags: ["sac"] }, { name: "Cmdr", tags: ["sac"] }];
interface Ask { names: readonly string[]; commanders: readonly string[]; identity?: readonly string[]; plan: string[] }
function fake(asks: Ask[] = [], opts: { facts?: boolean; delay?: (n: number) => Promise<void> } = {}): SameJobSource & { readStateOf(n: string): "unread" } {
  let calls = 0;
  return {
    readStateOf: () => "unread",
    nameIndex: async () => [{ name: "Cmdr", slug: "cmdr" }, { name: "Mind Stone", slug: "mind-stone" }],
    suggestionsFor: async (d) => {
      const n = ++calls;
      await opts.delay?.(n);
      asks.push({ names: d.names, commanders: d.commanders, identity: d.identity, plan: ["sac", "ramp-tag", "sac2"].filter((t) => d.onPlan(t)) });
      if (opts.facts === false) return null;
      const cands = CANDS.map((c) => ({ name: c.name, e: c.tags.length, p: c.tags.filter((t) => d.onPlan(t)).length, sharesKey: false, gameChanger: false }))
        .sort((a, b) => b.p - a.p || b.e - a.e || (a.name < b.name ? -1 : 1));
      return [{ job: "ramp", deck: [{ name: "Sol Ring", e: 2, p: 1 }, { name: "Arcane Signet", e: 0, p: 0 }], total: cands.length, candidates: cands }] satisfies NamedGroup[];
    },
  };
}

function Pin({ to }: { to: string }): React.JSX.Element {
  const navigate = useNavigate();
  return <button onClick={() => navigate({ search: to }, { replace: true })}>pin {to}</button>;
}
const mount = (source: unknown, at = "/report/next", data = DECK) => render(
  <MemoryRouter initialEntries={[at]}><SameJob data={data} source={source as never} /><Pin to="?plan=ramp-tag" /><Pin to="?plan=sac" /></MemoryRouter>,
);
const region = () => screen.getByRole("region", { name: /Cards with an edge to your commander/ });
const rowsOf = (heading: RegExp) => { const col = within(region()).getByText(heading).parentElement!; return [...col.querySelectorAll("li")].map((li) => li.textContent); };
const othersNames = () => rowsOf(/^Not in this deck/).map((t) => t!.split(/\d/)[0]!.trim());

test("the rendered rows equal suggestionViews' output for the same groups, and nothing else", async () => {
  const asks: Ask[] = [];
  const src = fake(asks);
  mount(src);
  await screen.findByTestId("same-job-groups");
  const groups = (await src.suggestionsFor({ names: [], commanders: [], onPlan: onPlanOf(reportPlan(DECK.report.axis!, null)) }))!;
  const views = suggestionViews(suggestionBlock(groups, { deck: deckNamesOf(DECK), commanders: ["Cmdr"] }), new Set(["Thought Vessel", "Sol Ring", "Arcane Signet"]));
  expect(views).toHaveLength(1);
  const g = views[0]!;
  expect(within(region()).getByRole("heading", { level: 3 }).textContent).toBe(g.label);
  expect(within(region()).getByText(g.deckHeading)).toBeTruthy();
  expect(rowsOf(/^In this deck/)).toEqual(g.deck.map((r) => `${r.name}${r.text}`));
  expect(rowsOf(/^Not in this deck/)).toEqual(g.others.map((r) => `${r.name}${r.text}${r.note ? ` · ${r.note}` : ""}`));
  // The deck's own cards with their counts; the commander's slug, the sorted identity and the deck's distinct names are what was asked.
  expect(asks[0]).toMatchObject({ names: ["Arcane Signet", "Sol Ring"], commanders: ["cmdr"], identity: ["B", "U"], plan: ["sac", "ramp-tag"] });
});

test("no deck card and no commander is among the candidates", async () => {
  mount(fake());
  await screen.findByTestId("same-job-groups");
  expect(othersNames()).toEqual(["Thought Vessel", "Mind Stone"]);
  expect(othersNames()).not.toContain("Sol Ring");
  expect(othersNames()).not.toContain("Cmdr");
});

test("a pin re-renders the block with the new order and on-plan figure; clearing it restores the first", async () => {
  const asks: Ask[] = [];
  mount(fake(asks));
  await screen.findByTestId("same-job-groups");
  expect(othersNames()).toEqual(["Thought Vessel", "Mind Stone"]);
  fireEvent.click(screen.getByText("pin ?plan=ramp-tag"));
  await waitFor(() => expect(othersNames()).toEqual(["Mind Stone", "Thought Vessel"]));
  expect(rowsOf(/^Not in this deck/)[0]).toContain("1 on plan");
  expect(rowsOf(/^Not in this deck/)[1]).toContain("0 on plan");
  // The pin, not the inferred axis, is the plan the ask carried.
  expect(asks.at(-1)!.plan).toEqual(["ramp-tag"]);
});

test("a result from an earlier pin that finishes after a later one is dropped", async () => {
  let release!: () => void;
  const slow = new Promise<void>((r) => { release = r; });
  // The first ask (the unpinned plan) is held; the second (the pin) answers at once.
  mount(fake([], { delay: (n) => (n === 1 ? slow : Promise.resolve()) }));
  fireEvent.click(screen.getByText("pin ?plan=ramp-tag"));
  await waitFor(() => expect(othersNames()).toEqual(["Mind Stone", "Thought Vessel"]));
  release();
  await new Promise((r) => setTimeout(r, 20));
  expect(othersNames()).toEqual(["Mind Stone", "Thought Vessel"]);
});

test("a lookup with no suggestion data says so plainly, and lists nothing", async () => {
  mount(fake([], { facts: false }));
  expect((await screen.findByRole("alert")).textContent).toBe(SAME_JOB_UNAVAILABLE);
  expect(screen.queryByTestId("same-job-groups")).toBeNull();
  cleanup();
  // A source without the methods (a fixture's plain object) and one that throws are the same state.
  mount({ readStateOf: () => "unread" });
  expect((await screen.findByRole("alert")).textContent).toBe(SAME_JOB_UNAVAILABLE);
  cleanup();
  mount({ nameIndex: async () => { throw new Error("offline"); }, suggestionsFor: async () => null });
  expect((await screen.findByRole("alert")).textContent).toBe(SAME_JOB_UNAVAILABLE);
});

test("a deck with groups none of which lists anything says so, and a commander a non-empty index lacks is unsupported", async () => {
  mount({ readStateOf: () => "unread", nameIndex: async () => [{ name: "Cmdr", slug: "cmdr" }], suggestionsFor: async () => [] });
  expect((await screen.findByText(SAME_JOB_EMPTY))).toBeTruthy();
  cleanup();
  const r = await sameJobOf({ nameIndex: async () => [{ name: "Other", slug: "other", commander: true }], suggestionsFor: async () => [] }, DECK, null);
  expect(r).toEqual({ status: "unsupported" });
  expect(canGiveSameJob({ nameIndex: 1 })).toBe(false);
});

test("an empty pin counts no edge on plan", async () => {
  const asks: Ask[] = [];
  mount(fake(asks), "/report/next?plan=");
  await screen.findByTestId("same-job-groups");
  expect(asks[0]!.plan).toEqual([]);
});

const PAIR = { ...DECK, report: { ...DECK.report, commanders: ["Cmdr", "Partner"] } } as unknown as AnalyzeResponse;
const GROUP = [{ job: "ramp" as const, deck: [{ name: "Sol Ring", e: 1, p: 0 }], total: 0, candidates: [] }] satisfies NamedGroup[];
const INDEX = [{ name: "Cmdr", slug: "cmdr", commander: true }, { name: "Partner", slug: "partner", commander: true }];
const readState = { readStateOf: () => "unread" as const };

test("a non-empty index without the commander, or marking it as no commander, is unsupported; an EMPTY index is a failed read, so unavailable", async () => {
  const other = { name: "Other", slug: "other", commander: true };
  mount({ ...readState, nameIndex: async () => [other], suggestionsFor: async () => GROUP });
  expect((await screen.findByRole("alert")).textContent).toBe(SAME_JOB_UNSUPPORTED);
  cleanup();
  mount({ ...readState, nameIndex: async () => [{ name: "Cmdr", slug: "cmdr", commander: false }], suggestionsFor: async () => GROUP });
  expect((await screen.findByRole("alert")).textContent).toBe(SAME_JOB_UNSUPPORTED);
  cleanup();
  mount({ ...readState, nameIndex: async () => [], suggestionsFor: async () => GROUP });
  expect((await screen.findByRole("alert")).textContent).toBe(SAME_JOB_UNAVAILABLE);
  expect(SAME_JOB_UNSUPPORTED).not.toBe(SAME_JOB_UNAVAILABLE);
});

/** A source whose suggestionsFor refuses a pair and whose commander records come from `pages` (null: the shard did not load). */
const pairSource = (pages: Record<string, { pairsWith?: { slug: string }[] } | null>, counter?: { calls: number }) => ({
  ...readState, nameIndex: async () => INDEX,
  cardPage: async (slug: string) => pages[slug] ?? null,
  suggestionsFor: async () => { if (counter) counter.calls++; return null; },
});

test("a pair is unsupported only when both commanders' records were read and the first does not license the second; a record that did not load is unavailable", async () => {
  const counter = { calls: 0 };
  mount(pairSource({ cmdr: {}, partner: {} }, counter), "/report/next", PAIR);
  expect((await screen.findByRole("alert")).textContent).toBe(SAME_JOB_UNSUPPORTED);
  // No second answer is asked for: the refusal is read from the records.
  expect(counter.calls).toBe(1);
  cleanup();
  mount(pairSource({ cmdr: { pairsWith: [{ slug: "other" }] }, partner: {} }), "/report/next", PAIR);
  expect((await screen.findByRole("alert")).textContent).toBe(SAME_JOB_UNSUPPORTED);
  cleanup();
  // The second commander's shard failed: not a refusal.
  mount(pairSource({ cmdr: {}, partner: null }), "/report/next", PAIR);
  expect((await screen.findByRole("alert")).textContent).toBe(SAME_JOB_UNAVAILABLE);
  cleanup();
  // The pair is licensed, so the null is the data's failure.
  mount(pairSource({ cmdr: { pairsWith: [{ slug: "partner" }] }, partner: {} }), "/report/next", PAIR);
  expect((await screen.findByRole("alert")).textContent).toBe(SAME_JOB_UNAVAILABLE);
  cleanup();
  // A source that cannot read records cannot say it was refused.
  mount({ ...readState, nameIndex: async () => INDEX, suggestionsFor: async () => null }, "/report/next", PAIR);
  expect((await screen.findByRole("alert")).textContent).toBe(SAME_JOB_UNAVAILABLE);
  cleanup();
  // A single commander, or a fetch that throws, is the data.
  mount({ ...readState, nameIndex: async () => INDEX, suggestionsFor: async () => null });
  expect((await screen.findByRole("alert")).textContent).toBe(SAME_JOB_UNAVAILABLE);
  cleanup();
  mount({ ...readState, nameIndex: async () => INDEX, suggestionsFor: async () => { throw new Error("offline"); } });
  expect((await screen.findByRole("alert")).textContent).toBe(SAME_JOB_UNAVAILABLE);
});
