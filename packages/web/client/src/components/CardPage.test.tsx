import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useNavigate } from "react-router";
import { expect, test, vi } from "vitest";
import { CardPage } from "./CardPage.js";
import type { CardPageData } from "../lib/partners.js";

const KRENKO: CardPageData = {
  name: "Krenko, Mob Boss",
  typeLine: "Legendary Creature — Goblin Warrior",
  manaCost: "{2}{R}{R}",
  artCrop: "https://cards.scryfall.io/art_crop/front/8/2/824b2d73.jpg",
  backArtCrop: null,
  abilities: [{
    kind: "activated", cost: "{T}", when: [], effect: "token-generation",
    scaling: "per-permanent", counts: "goblin",
    emits: ["create-token|creature|goblin|t", "enters|creature|goblin|t"],
  }],
  identity: ["R"],
  commander: true,
  emits: ["create-token|creature|goblin|t", "enters|creature|goblin|t"],
  demands: [],
  partners: [{
    name: "Impact Tremors", slug: "impact-tremors", score: 0.126, event: "enters|creature|-|-",
    reason: "When a goblin enters thanks to Krenko, Mob Boss, Impact Tremors deals 1 damage",
  }],
  pool: { "enters|creature|-|-": 1909 },
  rarity: { "enters|creature|-|-": 2879 },
};

/** The loader is injected so the test needs no fetch and no artifact on disk. */
const at = (slug: string, load: () => Promise<CardPageData | null>, query = "", loadPlan?: React.ComponentProps<typeof CardPage>["loadPlan"]) =>
  render(
    <MemoryRouter initialEntries={[`/cards/${slug}${query}`]}>
      <Routes><Route path="/cards/:slug" element={<CardPage load={load} loadPlan={loadPlan} />} /></Routes>
    </MemoryRouter>,
  );

/** THE APP MUST RENDER WHAT THE PRERENDERED BLOCK DOES. `cardPageHtml` puts this section in
 *  `.prerendered`, which `html[data-app-booted] .prerendered { display: none }` hides the moment
 *  React boots -- so a block the app does not also render is served to Googlebot and hidden from
 *  every human. That shipped on 2,665 commander pages for one deploy, because the block was written
 *  inline here and never copied there. `EngineReading` is one component and both pages assert it. */
test("the page reads down the card, clause by clause", async () => {
  at("krenko-mob-boss", async () => ({ ...KRENKO, clauses: [
    { id: 1, text: "{T}: Create X 1/1 red Goblin creature tokens, where X is the number of Goblins you control." },
  ] }));
  expect((await screen.findAllByRole("heading", { level: 2, name: /How we read this card/ })).length).toBeGreaterThan(0);
  expect(screen.getAllByText(/Create X 1\/1 red Goblin creature tokens/).length).toBeGreaterThan(0);
});

test("the page names the card and prints the engine's own reason for each partner", async () => {
  at("krenko-mob-boss", async () => KRENKO);
  expect(await screen.findByRole("heading", { level: 1, name: /Krenko, Mob Boss/ })).toBeInTheDocument();
  expect(screen.getByRole("link", { name: /Impact Tremors/ })).toHaveAttribute("href", "/cards/impact-tremors");
  expect(screen.getByText(/Impact Tremors deals 1 damage/)).toBeInTheDocument();
});

/** THE CARD NAME IS THE PAGE'S ONE `h1` (owner, 2026-09-17). It was an `h2` under the wordmark's
 *  `h1` for a year of card pages; the wordmark is a link now, on every route, and the sections
 *  under the name step down from it without a skipped level. */
test("the card name is the page's one h1, and the sections step down from it", async () => {
  at("krenko-mob-boss", async () => KRENKO);
  await screen.findByRole("heading", { level: 1, name: /Krenko, Mob Boss/ });
  expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
  expect(screen.getByRole("heading", { level: 2, name: "Cards it shares an edge with" })).toBeInTheDocument();
});

/** 38% OF THE CORPUS IS UNREAD, so this is the ordinary case and not the error case. A missing
 *  claim is better than a confident wrong one -- the page says which of the two it is rather than
 *  rendering an empty shell that reads as broken. */
test("an unread card says so rather than rendering an empty page", async () => {
  at("black-lotus", async () => null);
  // IT MUST NOT CLAIM A CARD EXISTS AT A URL THAT MAY NAME NOTHING. The slug is echoed back and
  // both possibilities are named, because this page cannot tell a real unread card from a typo.
  expect(await screen.findByText(/no such page/i)).toBeInTheDocument();
  // De-slugged: a slug is not what anyone typed, and the heading is what they asked for.
  expect(screen.getByRole("heading", { name: /black lotus/ })).toBeInTheDocument();
  expect(screen.getByText(/the name.s wrong/i)).toBeInTheDocument();
  // THE SEARCH IS SEEDED WITH WHAT WAS ASKED FOR, hyphens back to spaces: a truncated or
  // misremembered name is the likelier of the two cases, and this is the recovery from it.
  expect(screen.getByRole("link", { name: /Search for/ }))
    .toHaveAttribute("href", "/cards?q=black%20lotus");
});

/** NAME, TYPE LINE AND MANA COST ARE CARD METADATA AND THE PAGE IS UNUSABLE WITHOUT THEM. The
 *  RULES text is absent entirely -- spec D2, reversed 2026-09-04: the evidence a reader checks a
 *  claim against is the engine's own reason sentence, not a reprint of the card. Quoting the card
 *  would only make this a card database, which is what Scryfall's "may not simply repackage" clause
 *  is about.
 *
 *  ASSERTED ON THE DATA, not just on the rendering, because the rendering cannot prove a negative:
 *  if a later change puts card text back into the artifact, this fails and the policy call has to
 *  be made deliberately rather than drifted into. */
test("the page shows card metadata and the artifact carries no rules text to show", async () => {
  at("krenko-mob-boss", async () => KRENKO);
  expect(await screen.findByText(/Legendary Creature — Goblin Warrior/)).toBeInTheDocument();
  // THE COST IS MANA SYMBOLS, not a `{2}{R}{R}` string: real symbols are what a player reads, and
  // DESIGN.md makes them the one place Wizards' own palette is used verbatim.
  expect(screen.getByRole("img", { name: /2 generic mana, one red mana, one red mana/ })).toBeInTheDocument();
  for (const field of ["clauses", "oracleText", "text"]) {
    expect(KRENKO, `the artifact must not carry ${field}`).not.toHaveProperty(field);
  }
});

/** WHAT `PER_EVENT_CAP` WITHHELD, SAID RATHER THAN PADDED. Three rows plus a count is the same fact
 *  as twenty rows that all say "triggers when a creature enters", and `pool` is a CANDIDATE count,
 *  so the page has to word it as one -- these are cards that demand the event, not verified edges. */
test("a capped event says how many candidates it is not showing, as candidates", async () => {
  at("krenko-mob-boss", async () => KRENKO);
  // The count sits under the event group it is about, not at the foot of the page.
  const line = await screen.findByText(/other cards care about it too/);
  expect(line.textContent).toMatch(/1,908/);
});

/** A CARD WITH NO PARTNERS IS A REAL ANSWER. 12.3% of substantive cards have none, and an empty
 *  list with no sentence reads as a page that failed to load. */
test("a card with no partners says so", async () => {
  at("lonely-card", async () => ({ ...KRENKO, partners: [], pool: {} }));
  expect(await screen.findByText(/no standout pairings/i)).toBeInTheDocument();
});

/** THE CARD ITSELF, WHOLE — and whole is a licence line, not a taste one. An art crop obliges the
 *  site to credit the artist and the corpus has no artist field (0 of 34,433); the full card prints
 *  that credit bottom-left, which is the branch spec D2a offers. It is also what let the pages stop
 *  printing a second copy of the oracle text. */
test("the page shows the whole card, at the /normal/ size and never the crop", async () => {
  at("krenko-mob-boss", async () => KRENKO);
  const img = await screen.findByRole("img", { name: /Krenko, Mob Boss, the card/ });
  expect(img).toHaveAttribute("src", expect.stringContaining("/normal/"));
  expect(img.getAttribute("src")).not.toContain("art_crop");
  expect(img).toHaveAttribute("loading", "eager");
});

/** A CARD SCRYFALL HAS NO IMAGE FOR renders without one rather than reserving a hole.
 *
 *  This comment used to say "491 corpus cards have no image", counting the cards with no CARD-level
 *  `artCrop`. Every one of those 491 is a transform or modal_dfc card whose art lives on its FACES,
 *  and they have all had a picture since 2026-09-08 -- the count was measuring the defect, not the
 *  population. */
test("a card with no image renders without one", async () => {
  at("krenko-mob-boss", async () => ({ ...KRENKO, artCrop: null }));
  await screen.findByRole("heading", { level: 1, name: /Krenko, Mob Boss/ });
  expect(screen.queryByRole("img", { name: /the card/ })).toBeNull();
});

/** THE CARD ITSELF, WHOLE — and whole is a licence line, not a taste one. An art crop obliges the
 *  site to credit the artist and the corpus has no artist field (0 of 34,433 cards); the full card
 *  prints that credit bottom-left, which is the branch spec D2a offers. It is also what lets the
 *  pages around it stop printing a second copy of the oracle text. */
test("the page shows the whole card, at the /normal/ size and never the crop", async () => {
  at("krenko-mob-boss", async () => KRENKO);
  const img = await screen.findByRole("img", { name: /Krenko, Mob Boss, the card/ });
  expect(img.getAttribute("src")).toContain("/normal/");
  expect(img.getAttribute("src")).not.toContain("art_crop");
  expect(img).toHaveAttribute("loading", "eager");
});

/** 491 CORPUS CARDS HAVE NO IMAGE. The page renders without one rather than reserving a hole. */
test("a card with no image renders without one", async () => {
  at("krenko-mob-boss", async () => ({ ...KRENKO, artCrop: null }));
  await screen.findByRole("heading", { level: 1, name: /Krenko, Mob Boss/ });
  expect(screen.queryByRole("img", { name: /the card/ })).toBeNull();
});

/** THE NUMBER THE ORDER IS COMPUTED FROM HAS TO BE ON SCREEN. The page showed only how many cards
 *  ASK for an event and ranked on how many can CAUSE it -- two different populations. A skeptic
 *  reconstructed the ranking from the visible figure, found it non-monotonic, and concluded the
 *  ranking was broken. It was not; the evidence was missing. */
test("a group states the rarity its ranking is computed from", async () => {
  at("krenko-mob-boss", async () => KRENKO);
  const line = await screen.findByText(/cards in the game can cause this/);
  expect(line.textContent).toMatch(/2,879/);
});

/** A LIMIT THE PAGE STATES IS HONEST; A LIMIT IT HIDES IS NOT. 3,453 consumer abilities carry no
 *  effect kind, so their sentence ends at "triggers" -- and used to sit in the same typeface as the
 *  rows that say something. */
test("a row whose effect the engine could not read says so", async () => {
  at("krenko-mob-boss", async () => ({
    ...KRENKO,
    partners: [{ ...KRENKO.partners[0]!, reason: "When a Goblin enters, X triggers", unread: true as const }],
  }));
  expect(await screen.findByText(/what it does isn't read yet/)).toBeInTheDocument();
});

test("a row the engine did read carries no such marker", async () => {
  at("krenko-mob-boss", async () => KRENKO);
  await screen.findByRole("heading", { level: 1, name: /Krenko, Mob Boss/ });
  expect(screen.queryByText(/engine did not read/)).toBeNull();
});

/** A CARD THE ENGINE READ NOTHING ON SAYS SO where the ability table would be. Every legal
 *  commander has a page now, 509 of them with an empty ability list, and a heading over nothing
 *  read as a broken page rather than as the refusal it is (branch review, 2026-09-05). */
test("an empty ability table says the engine read nothing on this card", async () => {
  at("faceless-one", async () => ({ ...KRENKO, name: "Faceless One", abilities: [], emits: [], demands: [], partners: [] }));
  // THE CARD-LEVEL EMPTY STATE (roadmap W10): an empty reading is where a wrong "no ability" can
  // be seen at all. AJ4's C3 bans copy under an individual clause, which is a different statement.
  expect((await screen.findAllByText(/could not read anything on this card/i)).length).toBeGreaterThan(0);
});

/** BOTH SIDES OF A TWO-FACED CARD, BECAUSE THE IMAGE IS THE ONLY COPY OF THE RULES TEXT.
 *
 *  Spec D2a puts the oracle text and the artist credit on the card picture rather than reprinting
 *  either, so a transforming card showing only its front had no way to read half of itself
 *  (owner, 2026-09-08). `backArtCrop` is non-null on exactly the 491 corpus cards that physically
 *  have a back -- a field and not a `name.includes(" // ")` guess, because split, adventure and
 *  flip cards print two names on ONE face and have no back image at all. */
const VALKI: CardPageData = {
  ...KRENKO,
  name: "Valki, God of Lies // Tibalt, Cosmic Impostor",
  artCrop: "https://cards.scryfall.io/art_crop/front/e/a/ea7e.jpg",
  backArtCrop: "https://cards.scryfall.io/art_crop/back/e/a/ea7e.jpg",
};

test("a two-faced card can be turned over, and the control names the side it turns to", async () => {
  at("valki-god-of-lies-tibalt-cosmic-impostor", async () => VALKI);
  const flip = await screen.findByRole("button", { name: /Flip to Tibalt, Cosmic Impostor/ });
  expect(screen.getByRole("img", { name: /Valki, God of Lies, the card/ }).getAttribute("src"))
    .toContain("/normal/front/");
  expect(flip).toHaveAttribute("aria-pressed", "false");

  fireEvent.click(flip);
  expect(screen.getByRole("img", { name: /Tibalt, Cosmic Impostor, the card/ }).getAttribute("src"))
    .toContain("/normal/back/");
  // And back again: the label names the destination both ways, so the control is never a one-shot.
  const unflip = screen.getByRole("button", { name: /Flip to Valki, God of Lies/ });
  expect(unflip).toHaveAttribute("aria-pressed", "true");
  fireEvent.click(unflip);
  expect(screen.getByRole("img", { name: /Valki, God of Lies, the card/ })).toBeInTheDocument();
});

/** ONE PHYSICAL FACE, NO CONTROL. A card with nothing to turn to must not offer a button that does
 *  nothing -- which is what a `" // "` test on the NAME would have given every split and adventure
 *  card in the corpus. */
test("a card with one face offers no flip", async () => {
  at("krenko-mob-boss", async () => KRENKO);
  await screen.findByRole("img", { name: /Krenko, Mob Boss, the card/ });
  expect(screen.queryByRole("button", { name: /flip/i })).toBeNull();
});

test("a split card is not offered a flip either, despite the // in its name", async () => {
  at("fire-ice", async () => ({ ...KRENKO, name: "Fire // Ice", backArtCrop: null }));
  await screen.findByRole("img", { name: /Fire, the card/ });
  expect(screen.queryByRole("button", { name: /flip/i })).toBeNull();
});

/** THE MAP ON A CARD PAGE (owner, 2026-09-27): drawn from the same rows as the list, which stays.
 *  A SECOND TAP WALKS IN PLACE (#1003), as on the commander page: it went to the card's page. */
test("with enough partners the page draws them as a map above the list; a second tap walks in place", async () => {
  const rows = ["impact-tremors", "goblin-bombardment", "skullclamp", "purphoros"].map((slug, i) => ({
    name: slug, slug, score: 0.1, event: i % 2 ? "dies|creature|-|-" : "enters|creature|-|-", reason: `${slug} does it`,
  }));
  at("krenko-mob-boss", async () => ({ ...KRENKO, partners: rows }));
  const map = await screen.findByRole("group", { name: /^Krenko, Mob Boss and the 4 cards it works with$/ });
  // The nodes are drawn by the map's own effect after the group mounts, so they are waited for.
  await waitFor(() => expect(map.querySelector("[data-id='skullclamp']")).not.toBeNull(), { timeout: 3000 });
  const node = map.querySelector("[data-id='skullclamp']")!;
  fireEvent.click(node);
  fireEvent.click(node);
  // The page is still Krenko's: the map walked, the page did not change.
  expect(await screen.findByRole("heading", { level: 1, name: /Krenko, Mob Boss/ })).toBeInTheDocument();
  // The list is still there, every row of it.
  expect(screen.getAllByRole("link", { name: /impact-tremors/ }).length).toBeGreaterThan(0);
});

test("a card with too few partners for a picture keeps just the list", async () => {
  at("krenko-mob-boss", async () => KRENKO);
  await screen.findByRole("heading", { level: 1, name: /Krenko, Mob Boss/ });
  expect(screen.queryByRole("group", { name: /cards it works with/ })).toBeNull();
});

/** THE MAP COMES ALONG (owner, 2026-09-27: walking between pages): the card you left stays on the
 *  map with a route through it, and Back walks the route backwards. */
test("going to a partner's page keeps the map: the card you came from stays, with a route and a way back", async () => {
  const rowsOf = (names: string[], event: string) => names.map((slug) => ({ name: slug, slug, score: 0.1, event, reason: `${slug} does it` }));
  const pages: Record<string, CardPageData> = {
    "krenko-mob-boss": { ...KRENKO, partners: rowsOf(["skullclamp", "impact-tremors", "purphoros"], "enters|creature|-|-") },
    skullclamp: { ...KRENKO, name: "Skullclamp", partners: rowsOf(["krenko-mob-boss", "carrion-feeder", "pitiless-plunderer"], "dies|creature|-|-") },
  };
  render(
    <MemoryRouter initialEntries={["/cards/krenko-mob-boss"]}>
      <Routes><Route path="/cards/:slug" element={<CardPage load={async (s) => pages[s] ?? null} />} /></Routes>
    </MemoryRouter>,
  );
  const map = await screen.findByRole("group", { name: /^Krenko, Mob Boss and the 3 cards it works with$/ });
  // The nodes are drawn by the map's own effect after the group mounts, so they are waited for.
  await waitFor(() => expect(map.querySelector("[data-id='skullclamp']")).not.toBeNull(), { timeout: 3000 });
  fireEvent.click(map.querySelector("[data-id='skullclamp']")!);
  await waitFor(() => expect(map.querySelector("[data-id='skullclamp']")).toHaveAttribute("aria-pressed", "true"), { timeout: 3000 });
  fireEvent.click(map.querySelector("[data-id='skullclamp']")!);
  expect(await screen.findByRole("group", { name: /^Skullclamp and the 3 cards it works with$/ }, { timeout: 3000 })).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Back to Krenko, Mob Boss" })).toBeInTheDocument();
  // The route is drawn by the map's own frame loop, so it is waited for, not assumed.
  await waitFor(() => expect(document.querySelector("[data-testid=constellation-route]")).not.toBeNull(), { timeout: 3000 });
  // The card it came from is still on the map, and so is one of its partners that Skullclamp does not name.
  expect(document.querySelector("[data-id='impact-tremors']")).not.toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Back to Krenko, Mob Boss" }));
  expect(await screen.findByRole("group", { name: /^Krenko, Mob Boss and the 3 cards it works with$/ }, { timeout: 3000 })).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: /Back to/ })).toBeNull();
});

/** TWO CARDS, ONE SHORT NAME (persona round, 2026-09-27): both say their whole name. */
test("two cards on the map whose names start the same both show their whole names", async () => {
  const rows = [
    { name: "Krenko, Tin Street Kingpin", slug: "krenko-tin-street-kingpin", score: 0.1, event: "enters|creature|-|-", reason: "x" },
    { name: "Skullclamp", slug: "skullclamp", score: 0.1, event: "dies|creature|-|-", reason: "x" },
    { name: "Purphoros", slug: "purphoros", score: 0.1, event: "enters|creature|-|-", reason: "x" },
  ];
  at("krenko-mob-boss", async () => ({ ...KRENKO, partners: rows }));
  const map = await screen.findByRole("group", { name: /cards it works with/ });
  // The labels are drawn by the map's own effect after the group mounts, so they are waited for.
  const labels = () => [...map.querySelectorAll("text.constellation-label")].map((t) => t.textContent);
  await waitFor(() => expect(labels()).toContain("Krenko, Tin Street Kingpin"), { timeout: 3000 });
  expect(labels()).toContain("Krenko, Mob Boss");
  expect(labels()).not.toContain("Krenko");
  // The groups' key is at the map (the deck map's own key, "Groups").
  expect(screen.getByRole("list", { name: "Groups" })).toBeInTheDocument();
});

/** A TAP ON THE MAP'S EMPTY SPACE CLEARS THE PICK (owner, 2026-09-27: "you just stay on what you
 *  have chosen"). */
test("a tap on the map's empty space clears the picked card", async () => {
  const rows = ["impact-tremors", "goblin-bombardment", "skullclamp", "purphoros"].map((slug, i) => ({
    name: slug, slug, score: 0.1, event: i % 2 ? "dies|creature|-|-" : "enters|creature|-|-", reason: `${slug} does it`,
  }));
  at("krenko-mob-boss", async () => ({ ...KRENKO, partners: rows }));
  const map = await screen.findByRole("group", { name: /^Krenko, Mob Boss and the 4 cards it works with$/ });
  await waitFor(() => expect(map.querySelector("[data-id='skullclamp']")).not.toBeNull(), { timeout: 3000 });
  fireEvent.click(map.querySelector("[data-id='skullclamp']")!);
  await waitFor(() => expect(map.querySelector("[data-id='skullclamp']")).toHaveAttribute("aria-pressed", "true"), { timeout: 3000 });
  fireEvent.click(map);
  await waitFor(() => expect(map.querySelector("[data-id='skullclamp']")).toHaveAttribute("aria-pressed", "false"), { timeout: 3000 });
});

/** THE PAGE AND ITS SLUG CHANGE TOGETHER (owner report 2026-10-03). Leaving a card page for a card
 *  not on its map, by URL (the header search), moved the route a render before the new card loaded,
 *  and the map drew the new slug with the old card's name: Sol Ring's middle read "Pollywog Prodigy",
 *  beside Pollywog Prodigy itself on the route. A drawn node is never relabelled. */
test("arriving at a card by URL never draws it with the card you left", async () => {
  const rowsOf = (names: string[], event: string) => names.map((slug) => ({ name: slug, slug, score: 0.1, event, reason: `${slug} does it` }));
  let arrive!: (p: CardPageData) => void;
  const later = new Promise<CardPageData>((r) => { arrive = r; });
  const pages: Record<string, () => Promise<CardPageData | null>> = {
    "krenko-mob-boss": async () => ({ ...KRENKO, partners: rowsOf(["skullclamp", "impact-tremors", "purphoros"], "enters|creature|-|-") }),
    "sol-ring": () => later,
  };
  function Go() { const nav = useNavigate(); return <button type="button" onClick={() => void nav("/cards/sol-ring")}>search</button>; }
  render(
    <MemoryRouter initialEntries={["/cards/krenko-mob-boss"]}>
      <Go />
      <Routes><Route path="/cards/:slug" element={<CardPage load={(s) => pages[s]?.() ?? Promise.resolve(null)} />} /></Routes>
    </MemoryRouter>,
  );
  const map = await screen.findByRole("group", { name: /^Krenko, Mob Boss and the 3 cards it works with$/ });
  await waitFor(() => expect(map.querySelector("[data-id='skullclamp']")).not.toBeNull(), { timeout: 3000 });
  fireEvent.click(screen.getByRole("button", { name: "search" }));
  arrive({ ...KRENKO, name: "Sol Ring", partners: rowsOf(["mendicant-core", "sai-master-thopterist", "ravenous-robots"], "cast|artifact|-|-") });
  expect(await screen.findByRole("group", { name: /^Sol Ring and the 3 cards it works with$/ }, { timeout: 3000 })).toBeInTheDocument();
  await waitFor(() => expect(document.querySelector("[data-id='sol-ring']")).not.toBeNull(), { timeout: 3000 });
  expect(document.querySelector("[data-id='sol-ring']")).toHaveAttribute("aria-label", "Sol Ring");
  // THE MAP COMES ALONG: the card the page left is on the route, with a way back.
  expect(screen.getByRole("button", { name: "Back to Krenko, Mob Boss" })).toBeInTheDocument();
});

test("similar cards follow the partners; a card with none shows no section", async () => {
  const { unmount } = at("krenko-mob-boss", async () => ({ ...KRENKO, similar: [
    { name: "Gamble", slug: "gamble", tier: "same", chips: [] },
  ] }));
  expect(await screen.findByRole("heading", { level: 2, name: "Similar cards" })).toBeInTheDocument();
  expect(screen.getByRole("link", { name: "Gamble" })).toHaveAttribute("href", "/cards/gamble");
  expect(screen.getByText(/Each card says where it differs from Krenko, Mob Boss\./)).toBeInTheDocument();
  unmount();
  at("krenko-mob-boss", async () => KRENKO);
  await screen.findByRole("heading", { level: 1, name: /Krenko, Mob Boss/ });
  expect(screen.queryByRole("heading", { name: "Similar cards" })).toBeNull();
});

test("past its date an upcoming card says it is released but not yet legal in our data", async () => {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date(2026, 10, 20, 12) });
  try {
    at("krenko-mob-boss", async () => ({ ...KRENKO, upcoming: "2026-11-13" }));
    expect(await screen.findByText("Released 13 Nov 2026 \u2014 not yet legal in our card data")).toBeTruthy();
    expect(screen.queryByText(/Not yet released/)).toBeNull();
  } finally { vi.useRealTimers(); }
});

/** AN UPCOMING SPOILER SAYS SO under its type line (owner 2026-10-25), in words and a British date. */
test("an upcoming card's page says when it is released, and a released card's does not", async () => {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date(2026, 10, 1, 12) });
  try {
    const first = at("krenko-mob-boss", async () => ({ ...KRENKO, upcoming: "2026-11-13" }));
    expect(await screen.findByText("Not yet released \u2014 13 Nov 2026")).toBeTruthy();
    first.unmount();
    at("krenko-mob-boss", async () => KRENKO);
    await screen.findByRole("heading", { level: 1 });
    expect(screen.queryByText(/Not yet released/)).toBeNull();
  } finally { vi.useRealTimers(); }
});

/** BLOCKS 2 AND 3 (#1910). Block 2 is the card's own `cmd`; block 3 is the partner list with each row's edge count, the withheld verified rows and, only with a commander, the on-plan count. */
const WITH_BLOCKS: CardPageData = {
  ...KRENKO,
  partners: [{ ...KRENKO.partners[0]!, edges: 3 }, { name: "Second Card", slug: "second-card", score: 0.1, event: "enters|creature|-|-", reason: "When a goblin enters thanks to Krenko, Mob Boss, Second Card pings", edges: 1 }],
  cmd: { n: 143, r: [["Cmdr One", "cmdr-one", 5], ["Cmdr Two", "cmdr-two", 4]] },
  more: 12,
};

test("block 2 lists the commanders with their counts, says 20 of N style totals, and links to the commander page", async () => {
  at("krenko-mob-boss", async () => WITH_BLOCKS);
  expect(await screen.findByRole("heading", { level: 2, name: "Commanders it has an edge with" })).toBeInTheDocument();
  expect(screen.getByText("2 of 143 commanders, most edges first")).toBeInTheDocument();
  expect(screen.getByRole("link", { name: "Cmdr One" })).toHaveAttribute("href", "/commanders/cmdr-one");
  expect(screen.getByText("5 edges")).toBeInTheDocument();
  const heads = screen.getAllByRole("heading", { level: 2 }).map((h) => h.textContent);
  expect(heads.indexOf("Commanders it has an edge with")).toBeLessThan(heads.indexOf("Cards it shares an edge with"));
});

test("a card with no cell shows the one-line empty state; one from an artifact without the matrix shows no block", async () => {
  at("krenko-mob-boss", async () => ({ ...WITH_BLOCKS, cmd: { n: 0, r: [] } }));
  expect(await screen.findByText("No commander has an edge with this card.")).toBeInTheDocument();
  cleanup();
  at("krenko-mob-boss", async () => ({ ...WITH_BLOCKS, cmd: undefined }));
  await screen.findByRole("heading", { level: 1, name: /Krenko, Mob Boss/ });
  expect(screen.queryByRole("heading", { name: "Commanders it has an edge with" })).toBeNull();
});

test("block 3 counts verified edges per row and the withheld verified rows, and shows no on-plan without a commander", async () => {
  const plan = vi.fn(async () => new Map([["impact-tremors", 2]]));
  at("krenko-mob-boss", async () => WITH_BLOCKS, "", plan);
  expect(await screen.findByText("3 verified edges")).toBeInTheDocument();
  expect(screen.getByText("1 verified edge")).toBeInTheDocument();
  expect(screen.getByText("12 more verified cards not listed here.")).toBeInTheDocument();
  expect(screen.queryByText(/on-plan/)).toBeNull();
  expect(plan).not.toHaveBeenCalled();
});

test("with ?commander= each row shows its on-plan count beside the edge count, never merged into it", async () => {
  const plan = vi.fn(async () => new Map([["impact-tremors", 2]]));
  at("krenko-mob-boss", async () => WITH_BLOCKS, "?commander=cmdr-one&with=cmdr-two&color=G", plan);
  expect(await screen.findByText("2 on-plan edges")).toBeInTheDocument();
  expect(screen.getByText("3 verified edges")).toBeInTheDocument();
  expect(plan).toHaveBeenCalledWith("krenko-mob-boss", ["cmdr-one", "cmdr-two"], "G", "/static");
  // The second row has no on-plan entry: nothing is printed for it, not a zero.
  expect(screen.getAllByText(/on-plan/)).toHaveLength(1);
});

test("a commander context the artifact refuses is no context: no column", async () => {
  at("krenko-mob-boss", async () => WITH_BLOCKS, "?commander=not-a-commander", async () => null);
  await screen.findByText("3 verified edges");
  expect(screen.queryByText(/on-plan/)).toBeNull();
});
