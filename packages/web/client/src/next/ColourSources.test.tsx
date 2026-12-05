import { afterEach, expect, test, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { resolveNames } from "@edh-seer/data/resolve";
import { buildDeckCards } from "@edh-seer/matcher/deck-cards";
import { colourCurves } from "@edh-seer/matcher/colour-curves";
import { ColourSources, COLOUR_GLOSSARY, COLOUR_ASSUMPTIONS } from "./ColourSources.js";
import { colourInputOf, shownColours, percent } from "./colour-sources.js";
import { CS_DECK, CS_FIVE, CS_FIVE_SOURCE, CS_MONO, CS_MONO_SOURCE, CS_SOURCE, CS_SPECS, CS_TINY, CS_TINY_SOURCE, csNames } from "./colour-sources-fixture.js";

afterEach(() => { cleanup(); vi.restoreAllMocks(); });
const region = () => screen.getByRole("region", { name: "Colour sources by turn" });
const block = (c: string) => region().querySelector(`[data-colour="${c}"]`) as HTMLElement;
const mount = (props: Partial<Parameters<typeof ColourSources>[0]> = {}) => render(<MemoryRouter><ColourSources data={CS_DECK} source={CS_SOURCE as never} {...props} /></MemoryRouter>);
const ready = async (props: Partial<Parameters<typeof ColourSources>[0]> = {}) => { mount(props); await waitFor(() => expect(region().querySelector("[data-colour]")).toBeTruthy()); };
const GOLD = /^Show the gold costs \(\d+ groups?\)$/;

test("the section's input equals the DeckCard[] buildDeckCards gives for the same cards", async () => {
  const lookup = { findByName: CS_SOURCE.findByName, allCombos: async () => [] } as never;
  const { cards } = await resolveNames(csNames(), lookup);
  const expected = await buildDeckCards(cards, lookup, { findOne: CS_SOURCE.findOne });
  const { deck, commanders, missing } = await colourInputOf(CS_DECK.report, CS_SOURCE);
  expect(missing).toEqual([]);
  expect(commanders).toEqual(["Prism Warden"]);
  expect(deck.length).toBe(csNames().length);
  const key = (d: { card: { name: string }; tags: unknown }) => `${d.card.name}:${JSON.stringify(d)}`;
  expect(deck.map(key).sort()).toEqual(expected.map(key).sort());
});

test("computing the section makes no fetch, and the section's numbers are colourCurves' own", async () => {
  const fetchSpy = vi.fn(async () => new Response("no", { status: 404 }));
  vi.stubGlobal("fetch", fetchSpy);
  try {
    await ready();
    fireEvent.click(screen.getByRole("button", { name: GOLD }));
    await screen.findByText(/Each colour alone/i);
    expect(fetchSpy).not.toHaveBeenCalled();
  } finally { vi.unstubAllGlobals(); }
  const { deck, commanders } = await colourInputOf(CS_DECK.report, CS_SOURCE);
  const direct = colourCurves(deck, commanders);
  expect(block("G").textContent).toContain(`${direct.colours.find((c) => c.colour === "G")!.supplied} sources`);
});

test("one block per colour of the deck in WUBRG order, headed by its mana symbol and total; no colour the deck lacks", async () => {
  await ready();
  const order = [...region().querySelectorAll("[data-colour]")].map((e) => e.getAttribute("data-colour"));
  expect(order).toEqual(["U", "R", "G"]);
  expect(within(block("U")).getByRole("heading", { level: 3 }).querySelector("[role=img]")!.getAttribute("aria-label")).toMatch(/blue/i);
  expect(within(block("U")).getByRole("heading", { level: 3 }).textContent).toMatch(/^\s*\d+ sources$/);
  expect(region().querySelector("[data-colour=W]")).toBeNull();
});

test("a colour outside the commander's identity is not shown, and one inside it with no source and no demand is not either", async () => {
  const { deck, commanders } = await colourInputOf(CS_DECK.report, CS_SOURCE);
  const curves = colourCurves(deck, commanders, { gold: false });
  expect(shownColours(curves, ["U", "R", "G"]).map((c) => c.colour)).toEqual(["U", "R", "G"]);
  expect(shownColours(curves, ["U"]).map((c) => c.colour)).toEqual(["U"]);
  // White and black have no source here, but "Four Hues" asks for them: a demand is enough.
  expect(shownColours(curves, ["U", "W", "B"]).map((c) => c.colour)).toEqual(["W", "U", "B"]);
  const mono = colourCurves((await colourInputOf(CS_MONO.report, CS_MONO_SOURCE)).deck, ["Prism Warden"], { gold: false });
  expect(shownColours(mono, ["U", "W"]).map((c) => c.colour)).toEqual(["U"]);
  expect(shownColours(curves, undefined).map((c) => c.colour)).toEqual(["W", "U", "B", "R", "G"]);
});

test("the glossary line, then the assumptions", async () => {
  await ready();
  expect(COLOUR_GLOSSARY).toBe("For each colour: how many of your sources can tap for it by each turn, how likely you are to hold one, two or three of them, and which cards ask for it when.");
  const text = region().textContent!;
  expect(text).toContain(COLOUR_GLOSSARY);
  expect(text).toContain(COLOUR_ASSUMPTIONS);
  expect(COLOUR_ASSUMPTIONS).toMatch(/mana value/);
  expect(COLOUR_ASSUMPTIONS).toMatch(/X is counted as 1/);
  expect(COLOUR_ASSUMPTIONS).toMatch(/first turn it can tap/);
});

test("the chart carries the S step line, a count axis and a per-cent axis with their labels, and both ends of every band", async () => {
  await ready();
  const svg = block("G").querySelector("svg[data-chart=G]")!;
  expect(svg.querySelector("[data-series=S]")).toBeTruthy();
  expect(svg.textContent).toMatch(/Sources/);
  expect(svg.textContent).toMatch(/Chance/);
  expect(svg.textContent).toMatch(/100%/);
  expect(svg.querySelector("[data-s-label=end]")!.textContent).toMatch(/^S \d+$/);
  for (const k of [1, 2, 3]) {
    const band = svg.querySelector(`[data-band="${k}"]`)!;
    expect(band.querySelector("[data-end=no-mulligan]")).toBeTruthy();
    expect(band.querySelector("[data-end=mulligan]")).toBeTruthy();
    expect(band.querySelector("[data-band-fill]")).toBeTruthy();
  }
  expect(svg.getAttribute("aria-label")).toMatch(/Green sources by turn/);
});

test("with a library under 7 cards each band is a single line, and a note says why", async () => {
  await ready({ data: CS_TINY, source: CS_TINY_SOURCE as never });
  const svg = block("U").querySelector("svg")!;
  expect(svg.querySelectorAll("[data-end=mulligan]")).toHaveLength(0);
  expect(svg.querySelectorAll("[data-end=no-mulligan]")).toHaveLength(3);
  expect(block("U").textContent).toMatch(/library is under 7 cards/);
  expect(region().textContent).not.toMatch(/library is under 7 cards[\s\S]*library is under 7 cards[\s\S]*library is under 7 cards\.\s*Gold/);
});

test("demand marks: one per (pips, due turn), each opening its names", async () => {
  await ready();
  const marks = within(block("U").querySelector("[data-demand=U]") as HTMLElement).getAllByRole("button");
  const labels = marks.map((b) => b.textContent);
  expect(labels.some((l) => /^T2·.*·1 card$/.test(l!))).toBe(true);
  const curve = colourCurves((await colourInputOf(CS_DECK.report, CS_SOURCE)).deck, ["Prism Warden"], { gold: false }).colours.find((c) => c.colour === "U")!;
  expect(marks).toHaveLength(curve.demand.length);
  const m = marks[0]!;
  expect(m.className).toMatch(/min-h-11/);
  expect(m.getAttribute("aria-expanded")).toBe("false");
  fireEvent.click(m);
  expect(m.getAttribute("aria-expanded")).toBe("true");
  expect(document.getElementById(m.getAttribute("aria-controls")!)!.textContent).toMatch(/Mind Sculpt|Gold|Prism/);
});

test("the turn stepper changes the table: its buttons are 44 px, and the arrow keys work with no pointer", async () => {
  await ready();
  const b = block("G");
  expect(b.textContent).toMatch(/Choose a turn/);
  expect(within(b).getByRole("button", { name: "Previous turn" }).hasAttribute("disabled")).toBe(true);
  const next = within(b).getByRole("button", { name: "Next turn" });
  const prev = within(b).getByRole("button", { name: "Previous turn" });
  expect(next.className).toMatch(/min-h-11/); expect(next.className).toMatch(/min-w-11/);
  expect(prev.className).toMatch(/min-h-11/); expect(prev.className).toMatch(/min-w-11/);
  fireEvent.click(next);
  expect(b.querySelector("[data-turn-table]")!.getAttribute("data-turn-table")).toBe("1");
  fireEvent.click(next); fireEvent.click(next);
  const table = b.querySelector("[data-turn-table]") as HTMLElement;
  expect(table.getAttribute("data-turn-table")).toBe("3");
  expect(table.textContent).toMatch(/Sources \(S\)/);
  for (const k of [1, 2, 3]) expect(table.textContent).toMatch(new RegExp(`Holding at least ${k}[\\s\\S]*with no mulligan[\\s\\S]*with a free mulligan`));
  expect(table.textContent).toMatch(/Cards due/);
  expect(table.textContent).toMatch(/Fixers out/);
  // Keyboard: the chart group takes the arrows.
  const chart = within(b).getByRole("group", { name: /Green chart/ });
  fireEvent.keyDown(chart, { key: "ArrowRight" });
  expect(b.querySelector("[data-turn-table]")!.getAttribute("data-turn-table")).toBe("4");
  fireEvent.keyDown(chart, { key: "ArrowLeft" });
  fireEvent.keyDown(chart, { key: "ArrowLeft" });
  expect(b.querySelector("[data-turn-table]")!.getAttribute("data-turn-table")).toBe("2");
  // A tap on the chart's column chooses its turn.
  fireEvent.click(b.querySelector("rect[data-turn='9']")!);
  expect(b.querySelector("[data-turn-table]")!.getAttribute("data-turn-table")).toBe("9");
  expect(b.querySelector("[data-selected='9']")).toBeTruthy();
});

test("the chart has no hover handler: nothing is reached only by pointing", async () => {
  await ready();
  expect(region().innerHTML).not.toMatch(/onmouse|onpointerover|mouseenter|mouseover/i);
  expect(region().querySelectorAll("[title]")).toHaveLength(0);
});

test("the table at a turn lists the fixers out by then, and S there is the curve's", async () => {
  await ready();
  const b = block("U");
  const curves = colourCurves((await colourInputOf(CS_DECK.report, CS_SOURCE)).deck, ["Prism Warden"], { gold: false });
  const out = curves.fixers.find((f) => f.name === "Pulse Ring")!.outTurn!;
  const next = within(b).getByRole("button", { name: "Next turn" });
  for (let i = 0; i < out - 1; i++) fireEvent.click(next);
  expect(b.querySelector("[data-turn-table]")!.textContent).toMatch(/Fixers outnone/);
  fireEvent.click(next);
  expect(b.querySelector("[data-turn-table]")!.textContent).toMatch(/Fixers outPulse Ring/);
  const s = curves.colours.find((c) => c.colour === "U")!.online[out - 1];
  expect(b.querySelector("[data-turn-table] td")!.textContent).toBe(String(s));
});

const stepTo = (b: HTMLElement, t: number) => fireEvent.click(b.querySelector(`rect[data-turn='${t}']`)!);
const cellOf = (b: HTMLElement, label: RegExp) => [...b.querySelectorAll("[data-turn-table] tr")].find((r) => label.test(r.querySelector("th")!.textContent!))!.querySelector("td")!.textContent!;
const curvesOf = async () => colourCurves((await colourInputOf(CS_DECK.report, CS_SOURCE)).deck, ["Prism Warden"], { gold: false });
/** The first turn at which `series` differs from the turn before it AND from the turn after, so an off-by-one either way shows. Falls back to the first change. */
const changeBoth = (series: readonly number[]): number => {
  const k = series.findIndex((v, i) => i > 0 && i < series.length - 1 && v !== series[i - 1] && v !== series[i + 1]);
  return k >= 0 ? k + 1 : changeTurn(series);
};
/** The first turn at which `series` differs from the turn before it. */
const changeTurn = (series: readonly number[]): number => series.findIndex((v, i) => i > 0 && v !== series[i - 1]) + 1;

test("a colour's Fixers out row lists only the fixers that grant that colour", async () => {
  await ready();
  const curves = await curvesOf();
  const mantle = curves.fixers.find((f) => f.name === "Verdant Mantle")!;
  expect(mantle.colours).toEqual(["G"]);
  const turn = Math.max(mantle.outTurn!, curves.fixers.find((f) => f.name === "Pulse Ring")!.outTurn!);
  for (const c of ["U", "G"]) stepTo(block(c), turn);
  expect(cellOf(block("G"), /Fixers out/)).toBe("Pulse Ring, Verdant Mantle");
  expect(cellOf(block("U"), /Fixers out/)).toBe("Pulse Ring");
});

test("the turn table's S and both ends of P(at least 1, 2, 3) are the module's numbers, at turns where they change", async () => {
  await ready();
  const curves = await curvesOf();
  for (const colour of ["U", "G"] as const) {
    const c = curves.colours.find((x) => x.colour === colour)!;
    const sTurn = changeBoth(c.online);
    expect(sTurn).toBeGreaterThan(1);
    expect(c.online[sTurn - 1]).not.toBe(c.online[sTurn]);
    stepTo(block(colour), sTurn);
    expect(cellOf(block(colour), /Sources \(S\)/)).toBe(String(c.online[sTurn - 1]));
    expect(c.online[sTurn - 1]).not.toBe(c.online[sTurn - 2]);
    for (const a of c.atLeast) {
      const t = changeBoth(a.noMulligan);
      stepTo(block(colour), t);
      expect(a.noMulligan[t - 1]).not.toBe(a.noMulligan[t - 2]);
      expect(cellOf(block(colour), new RegExp(`Holding at least ${a.k}`))).toBe(`${percent(a.noMulligan[t - 1]!)} with no mulligan · ${percent(a.mulligan![t - 1]!)} with a free mulligan`);
    }
  }
});

test("a fixer row's three chances of having seen it are the module's, at turns 3, 5 and 8", async () => {
  await ready();
  const f = (await curvesOf()).fixers.find((x) => x.name === "Verdant Mantle")!;
  expect(new Set([f.pSeen[2], f.pSeen[4], f.pSeen[7]]).size).toBe(3);
  const row = region().querySelector("[data-fixer='Verdant Mantle']")!;
  expect(row.textContent).toContain(`Seen by turn 3: ${percent(f.pSeen[2]!)} · Seen by turn 5: ${percent(f.pSeen[4]!)} · Seen by turn 8: ${percent(f.pSeen[7]!)}`);
});

test("a gold row's two figures are the module's, and are labelled as the free-mulligan end", async () => {
  await ready();
  fireEvent.click(screen.getByRole("button", { name: GOLD }));
  await screen.findByText(/Not computed/);
  const { deck, commanders } = await colourInputOf(CS_DECK.report, CS_SOURCE);
  const g = colourCurves(deck, commanders).gold.find((x) => x.names.includes("Gold Trio"))!;
  expect(g.pEach).not.toBe(g.pJoint);
  const row = [...region().querySelectorAll("[data-gold-group]")].find((r) => /Gold Trio/.test(r.textContent!))!;
  expect(row.querySelector("[data-label^='Each colour alone']")!.textContent).toBe(percent(g.pEach));
  expect(row.querySelector("[data-label^='All together']")!.textContent).toBe(percent(g.pJoint));
  for (const l of [/Each colour alone \(the lowest\), with a free mulligan/, /All together, with a free mulligan/]) {
    expect([...region().querySelectorAll("thead th")].some((h) => l.test(h.textContent!))).toBe(true);
    expect([...row.querySelectorAll("[data-label]")].some((d) => l.test(d.getAttribute("data-label")!))).toBe(true);
  }
});

test("the fixer series and the fixer rows appear only with a fixer", async () => {
  await ready();
  expect(region().querySelectorAll("[data-conditional]")).toHaveLength(3);
  expect(region().querySelector("[data-conditional]")!.getAttribute("data-conditional")).toBe("with Pulse Ring out");
  const f = region().querySelector("[data-fixer='Pulse Ring']") as HTMLElement;
  expect(f.textContent).toMatch(/Grants/);
  expect(f.textContent).toMatch(/reaches lands/);
  expect(f.textContent).toMatch(/First out on turn \d+/);
  for (const t of [3, 5, 8]) expect(f.textContent).toContain(`Seen by turn ${t}:`);
  expect(block("U").textContent).toMatch(/S with Pulse Ring out/);
  cleanup();
  await ready({ data: CS_MONO, source: CS_MONO_SOURCE as never });
  expect(region().querySelector("[data-conditional]")).toBeNull();
  expect(region().querySelector("[data-fixers]")).toBeNull();
  expect(region().textContent).not.toMatch(/Fixers/);
});

test("gold: not read before the button; a loading state, then the groups ordered by due turn, and the not-computed list with its reason", async () => {
  const calls: unknown[] = [];
  const compute: typeof colourCurves = (d, c, o) => { calls.push(o); return colourCurves(d, c, o); };
  await ready({ compute });
  expect(calls).toEqual([{ gold: false }]);
  const btn = screen.getByRole("button", { name: GOLD });
  expect(btn.className).toMatch(/min-h-11/);
  expect(btn.getAttribute("aria-expanded")).toBe("false");
  expect(region().querySelector("[data-gold-table]")).toBeNull();
  fireEvent.click(btn);
  expect(btn.getAttribute("aria-expanded")).toBe("true");
  expect(region().textContent).toMatch(/Working out the gold costs/);
  expect(btn.hasAttribute("disabled")).toBe(false);
  await screen.findByText(/Not computed/);
  expect(region().textContent).not.toMatch(/Working out the gold costs/);
  expect(calls).toEqual([{ gold: false }, undefined]);
  const rows = [...region().querySelectorAll("[data-gold-group]")];
  expect(rows).toHaveLength(2);
  expect(rows.map((r) => Number(r.querySelector("[data-label='Due turn']")!.textContent))).toEqual([2, 3]);
  expect(rows[0]!.textContent).toMatch(/Gold Duo/);
  expect(rows[0]!.querySelector("[data-label^='All together']")!.textContent).toMatch(/^\d+\.\d%$/);
  expect(region().querySelector("[data-gold-not-computed]")!.textContent).toMatch(/Four Hues[\s\S]*four-colour cost/);
  // Pressing again hides it, and pressing once more shows it with no second read.
  fireEvent.click(btn);
  expect(region().querySelector("[data-gold-table]")).toBeNull();
  fireEvent.click(btn);
  expect(region().querySelector("[data-gold-table]")).toBeTruthy();
  expect(calls).toHaveLength(2);
  // No bar and no colour by value in the table.
  expect(region().querySelector("[data-gold-table] [style]")).toBeNull();
});

test("a failed gold read says so, keeps the rest, and the button tries again", async () => {
  let fail = true;
  const compute: typeof colourCurves = (d, c, o) => { if (o?.gold !== false && fail) throw new Error("boom"); return colourCurves(d, c, o); };
  await ready({ compute });
  fireEvent.click(screen.getByRole("button", { name: GOLD }));
  expect(await screen.findByText(/could not be worked out\. Press the button to try again/)).toBeTruthy();
  expect(region().querySelector("[data-colour=G]")).toBeTruthy();
  fail = false;
  fireEvent.click(screen.getByRole("button", { name: GOLD }));
  await screen.findByText(/Not computed/);
  expect(region().textContent).not.toMatch(/could not be worked out\. Press/);
});

test("a gold read still in flight for one deck writes nothing into the next deck's section", async () => {
  vi.useFakeTimers();
  try {
    const ui = (d: typeof CS_DECK) => <MemoryRouter><ColourSources data={d} source={CS_SOURCE as never} /></MemoryRouter>;
    const { rerender } = render(ui(CS_DECK));
    await act(async () => { await vi.advanceTimersByTimeAsync(10); });
    fireEvent.click(screen.getByRole("button", { name: GOLD }));
    rerender(ui({ ...CS_DECK }));
    await act(async () => { await vi.advanceTimersByTimeAsync(10); });
    expect(region().querySelector("[data-gold-table]")).toBeNull();
    expect(region().querySelector("[role=status]")).toBeNull();
    expect(screen.getByRole("button", { name: GOLD }).getAttribute("aria-expanded")).toBe("false");
  } finally { vi.useRealTimers(); }
});

test("a mono-colour deck shows no gold block", async () => {
  await ready({ data: CS_MONO, source: CS_MONO_SOURCE as never });
  expect(region().querySelector("[data-gold]")).toBeNull();
  expect(region().textContent).not.toMatch(/Gold costs/);
});

test("the read share: counts, a line naming the sources not read, and the sources are the deck's colour sources", async () => {
  await ready();
  await waitFor(() => expect(region().textContent).toMatch(/Read: \d+ grammar-read/));
  expect(region().querySelector("[data-unread-sources]")!.textContent).toBe("Sources not read: Odd Land, counted as no colour.");
  expect(region().textContent).toMatch(/The read share covers the \d+ cards named as colour sources/);
  const curves = colourCurves((await colourInputOf(CS_DECK.report, CS_SOURCE)).deck, ["Prism Warden"], { gold: false });
  expect(curves.sourceNames).toEqual(["Azure Rock", "Blue Signet", "Cobalt Rock", "Fern Rock", "Forest", "Island", "Moss Rock", "Mountain"]);
  const n = Number(/covers the (\d+) cards/.exec(region().textContent!)![1]);
  const copies = CS_SPECS.filter((s) => curves.sourceNames.includes(s.name)).reduce((m, s) => m + (s.copies ?? 1), 0);
  expect(n).toBe(copies);
});

test("a source with no records says so and shows no block", async () => {
  render(<MemoryRouter><ColourSources data={CS_DECK} source={{ readStateOf: () => "grammar-read" }} /></MemoryRouter>);
  expect(await screen.findByText(/records for this analysis are not available/)).toBeTruthy();
  expect(region().querySelector("[data-colour]")).toBeNull();
});

test("no element carries a warning, danger or success class, and the words name no target or verdict", async () => {
  await ready();
  fireEvent.click(screen.getByRole("button", { name: GOLD }));
  await screen.findByText(/Not computed/);
  const cls = [...region().querySelectorAll("[class]")].map((e) => e.getAttribute("class")!).join(" ");
  expect(cls).not.toMatch(/danger|warning|success|\berror\b|destructive/i);
  expect(region().innerHTML).not.toMatch(/style="[^"]*(--danger|--warning|--success)/);
  expect(region().textContent).not.toMatch(/target|goal|verdict|gap\b/i);
});

test("percentages read one decimal and never round up to a whole", () => {
  expect(percent(0.99996)).toBe("99.9%");
  expect(percent(1)).toBe("100.0%");
  expect(percent(0)).toBe("0.0%");
  expect(percent(0.145)).toBe("14.5%");
});

test("a five-colour deck has five blocks, in WUBRG order, each headed by its own symbol", async () => {
  await ready({ data: CS_FIVE, source: CS_FIVE_SOURCE as never });
  expect([...region().querySelectorAll("[data-colour]")].map((e) => e.getAttribute("data-colour"))).toEqual(["W", "U", "B", "R", "G"]);
  const labels = [...region().querySelectorAll("[data-colour] h3 [role=img]")].map((e) => e.getAttribute("aria-label")!);
  ["white", "blue", "black", "red", "green"].forEach((w, k) => expect(labels[k]).toMatch(new RegExp(w, "i")));
});
