import { COMMANDER_GLOSSARY } from "../lib/commander-glossary.js";
import { useEffect, useState } from "react";
import { Link, useParams, useSearchParams } from "react-router";
import { identityKeyOf, unmetDemands } from "@edh-seer/matcher/partners-core";
import { THEMES_SHOWN, themeShareLabel } from "@edh-seer/matcher/theme-share";
import { identityLabel } from "../lib/color-identity.js";
import { eventKeyClause } from "../lib/demand-sentence.js";
import type { CommanderRolesWire } from "@edh-seer/matcher/commander-roles";
import type { SimilarItem } from "@edh-seer/matcher/similar-shard";
import { loadCardPage, loadCommanderRoles, loadCommanderSimilar, type CardPageData, type PartnerRow } from "../lib/partners.js";
import { CardArt } from "./CardArt.js";
import { CardShell } from "./CardShell.js";
import { ManaSymbols } from "./ManaSymbols.js";
import { EngineReading } from "./EngineReading.js";
import { NotFound } from "./NotFound.js";
import { HostedMap } from "../next/HostedMap.js";
import { PartnerList } from "./PartnerList.js";
import { CommanderRoles } from "./CommanderRoles.js";
import { SimilarCards } from "./SimilarCards.js";

type Ranked = { partners: PartnerRow[]; pool: Record<string, number>; rarity: Record<string, number> };

/** THE LIST ONE HALF OF A PAIR CARRIES AT AN IDENTITY: the precomputed variant when the identity is
 *  a widened one, its own list when the identity is its own, and nothing when the build did not
 *  make it -- which the caller says out loud rather than showing an empty page. */
const listAt = (h: CardPageData, key: string): Ranked | null =>
  h.commanderPartnersBy?.[key]
  ?? (identityKeyOf(h.identity) === key
    ? { partners: h.commanderPartners ?? [], pool: h.commanderPool ?? {}, rarity: h.commanderRarity ?? {} }
    : null);

/** TWO SINGLE-CARD RANKINGS MERGED, NOT A RANKING OF THE PAIR. A card both halves reach appears
 *  once with its better score; pool and rarity take the larger figure. CEILING: no page per pair,
 *  so nothing here asks the engine about the pair as one subject. */
const merge = (halves: Ranked[]): Ranked => {
  const bySlug = new Map<string, PartnerRow>();
  const pool: Record<string, number> = {};
  const rarity: Record<string, number> = {};
  for (const h of halves) {
    for (const r of h.partners) {
      const prev = bySlug.get(r.slug);
      if (!prev || r.score > prev.score) bySlug.set(r.slug, r);
    }
    for (const [k, v] of Object.entries(h.pool)) pool[k] = Math.max(pool[k] ?? 0, v);
    for (const [k, v] of Object.entries(h.rarity)) rarity[k] = Math.max(rarity[k] ?? 0, v);
  }
  return { partners: [...bySlug.values()].sort((a, b) => b.score - a.score), pool, rarity };
};

/** THE ROLE GROUPS FOR THE DECK ON SCREEN (#1913). The bare commander prints its record's `rg` (the build's, the same function the browser calls). A pair or a chosen colour is asked of
 *  the lookup, which refuses what the page does not offer with null: no block then, never an empty one. While a pair's record loads, nothing is shown rather than the lone commander's. */
function RolesSection({ rg, slugs, colour, identity, waiting, ask }: {
  rg: CommanderRolesWire | undefined; slugs: string[]; colour: string | undefined; identity: readonly string[]; waiting: boolean;
  ask: (slugs: string[], colour?: string) => Promise<CommanderRolesWire | null>;
}) {
  // A pair or a chosen colour is the browser's; so is a commander whose record has no `rg` (a client navigation from the card page reuses its record, which has none): its own groups are asked of the lookup.
  const dynamic = slugs.length > 1 || colour !== undefined || rg === undefined;
  const key = `${slugs.join("|")}#${colour ?? ""}`;
  const [got, setGot] = useState<{ key: string; wire: CommanderRolesWire | null } | undefined>(undefined);
  useEffect(() => {
    if (!dynamic || waiting) return;
    let live = true;
    void ask(slugs, colour).catch(() => null).then((wire) => { if (live) setGot({ key, wire }); });
    return () => { live = false; };
  }, [key, dynamic, waiting]);
  const wire = waiting ? undefined : dynamic ? (got?.key === key ? got.wire : undefined) : rg;
  return wire ? <CommanderRoles rg={wire} identity={identity} commanders={slugs.length} /> : null;
}

/** THE SIMILAR PANEL FOR THE DECK ON SCREEN (#1917). The bare commander prints its record's `commanderSimilar` (the edge's own list). A pair or a chosen colour is asked of the lookup,
 *  which answers the first commander's list at the deck's actual identity, or null for an ask the page does not offer: no panel then, never an empty one. While the answer loads nothing is
 *  shown rather than the lone commander's list, which is narrower than the deck's identity. The note says which colours the list is within. */
function SimilarSection({ items, slugs, colour, identity, seed, waiting, ask }: {
  items: SimilarItem[]; slugs: string[]; colour: string | undefined; identity: readonly string[]; seed: string; waiting: boolean;
  ask: (slugs: string[], colour?: string) => Promise<SimilarItem[] | null>;
}) {
  const dynamic = slugs.length > 1 || colour !== undefined;
  const key = `${slugs.join("|")}#${colour ?? ""}`;
  const [got, setGot] = useState<{ key: string; list: SimilarItem[] | null } | undefined>(undefined);
  useEffect(() => {
    if (!dynamic || waiting) return;
    let live = true;
    void ask(slugs, colour).catch(() => null).then((list) => { if (live) setGot({ key, list }); });
    return () => { live = false; };
  }, [key, dynamic, waiting]);
  const list = waiting ? null : dynamic ? (got?.key === key ? got.list : null) : items;
  // A pair or a chosen colour names the colours, so a player can check a card against them at the table.
  const named = identityWords(identity);
  const note = slugs.length > 1 ? `Only cards within these commanders' colors (${named}) are listed.`
    : colour !== undefined ? `Only cards within this commander's colors and the one chosen (${named}) are listed.`
    : "Only cards within this commander's color identity are listed.";
  return list ? <SimilarCards items={list} seed={seed} note={note} /> : null;
}

/** The identity as a mana-cost string, WUBRG, deduplicated. Empty for colourless, which has no pip
 *  of its own to draw -- the word "Colourless" is the whole answer there. */
const WUBRG = ["W", "U", "B", "R", "G"] as const;
function identityPips(identity: readonly string[]): string {
  const held = new Set(identity.map((c) => c.toUpperCase()));
  return WUBRG.filter((c) => held.has(c)).map((c) => `{${c}}`).join("");
}

const COLOURS: { letter: string; word: string }[] = [
  { letter: "W", word: "white" }, { letter: "U", word: "blue" }, { letter: "B", word: "black" },
  { letter: "R", word: "red" }, { letter: "G", word: "green" },
];

/** The identity in words, WUBRG order: "white, blue and black"; "colorless" when empty. */
function identityWords(identity: readonly string[]): string {
  const held = new Set(identity.map((c) => c.toUpperCase()));
  const words = COLOURS.filter((c) => held.has(c.letter)).map((c) => c.word);
  if (words.length === 0) return "colorless";
  return words.length === 1 ? words[0]! : `${words.slice(0, -1).join(", ")} and ${words[words.length - 1]}`;
}

/** One theme per line: its name, then how common it is, muted. */
function ThemeList({ themes, corpus }: { themes: { name: string; n: number | null }[]; corpus: number }) {
  return (
    <ul className="flex flex-col gap-1">
      {themes.map((t) => (
        <li key={t.name} className="flex flex-wrap items-baseline gap-x-2">
          <span>{t.name}</span>
          <span className="text-(--muted)">{themeShareLabel(t.n, corpus)}</span>
        </li>
      ))}
    </ul>
  );
}

/** WHAT A DECK LED BY THIS CARD WANTS.
 *
 *  IT HAS TO DIFFER IN SUBSTANCE FROM `/cards/:slug` (spec D5) or the two URLs are duplicate content
 *  competing with each other. Three differences, and each is a different question:
 *   - the partners are ranked over the cards this commander's deck could LEGALLY contain, which is
 *     a different list in a different order, not a filtered view of the card page's;
 *   - the archetype labels its own events point at;
 *   - the events it watches and does not cause itself -- what the other 99 cards have to bring.
 *
 *  THE GAP LIST LEADS, not the partner list, and that is the whole difference in reading order. A
 *  card page answers "who does this pair with"; this page answers "what does this deck still need",
 *  which is the question someone choosing a commander is actually holding.
 *
 *  A PAIR IS A LINK. A commander that may lead with another card (CR 702.124) or that picks its
 *  colour before the game (CR 903.4b) offers the choice, and the choice lives in the URL --
 *  `?with=<slug>`, `&color=<W|U|B|R|G>` -- so the identity and the list for that pair can be
 *  shared and the back button undoes a pick. The owner's Ninth Doctor deck kept Clara Oswald as the
 *  companion and three thirty-card colour packs beside a sixty-eight card Izzet core; that deck is
 *  `?with=clara-oswald&color=U`. */
export function CommanderPage({ load, loadRoles, loadSimilar }: { load?: (slug: string) => Promise<CardPageData | null>; loadRoles?: (slugs: string[], colour?: string) => Promise<CommanderRolesWire | null>;
  loadSimilar?: (slugs: string[], colour?: string) => Promise<SimilarItem[] | null> }) {
  // THE PAGE AND ITS SLUG CHANGE TOGETHER (owner report 2026-10-03). The route's slug moved a render
  // before the card it names had loaded, so the map drew the new slug with the old card's name and
  // art -- Sol Ring's middle node read "Pollywog Prodigy", beside the real Pollywog Prodigy on the
  // route -- and a drawn node is never relabelled. Everything below reads the slug the page was
  // loaded for; the route's own drives the load.
  const { slug: route = "" } = useParams();
  const [params] = useSearchParams();
  const withSlug = params.get("with") ?? undefined;
  const colorParam = params.get("color") ?? undefined;
  const loader = load ?? ((s: string) => loadCardPage(s, "/static"));
  const askRoles = loadRoles ?? ((slugs: string[], colour?: string) => loadCommanderRoles(slugs, colour, "/static"));
  const askSimilar = loadSimilar ?? ((slugs: string[], colour?: string) => loadCommanderSimilar(slugs, colour, "/static"));
  const [got, setGot] = useState<{ slug: string; page: CardPageData | null } | undefined>(undefined);
  const page = got?.page;
  const slug = got?.slug ?? route;
  const [pair, setPair] = useState<CardPageData | null>(null);
  useEffect(() => {
    let live = true;
    void loader(route).then((p) => { if (live) setGot({ slug: route, page: p }); });
    return () => { live = false; };
  }, [route, load]);
  // THE PARTNER'S OWN RECORD, only when the URL names one this card may actually lead with. A slug
  // the record does not list is ignored rather than fetched: the page offers pairs, it does not
  // take orders for them.
  const licensed = page?.pairsWith?.some((p) => p.slug === withSlug) === true;
  useEffect(() => {
    let live = true;
    // Cleared first, so switching partners never shows the previous one's identity for a frame.
    setPair(null);
    if (!licensed || !withSlug) return;
    void loader(withSlug).then((p) => { if (live) setPair(p); });
    return () => { live = false; };
  }, [withSlug, licensed, load]);

  if (page === undefined) return <p className="eyebrow text-(--muted)">loading the card</p>;
  if (page === null) return <NotFound slug={slug} kind="commander" />;

  // THE URL IS GUESSABLE, so a reader will arrive here for Sol Ring. Saying what is wrong with the
  // question beats rendering an empty page that looks broken.
  if (!page.commander) {
    return (
      <CardShell page={page} slug={slug} surface="commander" peekLoad={load}>
        <p className="text-(--muted) max-w-[65ch]">
          {page.name} cannot lead a deck. This page is for cards that can be a commander; the card
          itself has one, under "As a card".
        </p>
      </CardShell>
    );
  }

  const themes = page.themes ?? [];
  const corpus = page.themeCards ?? 0;
  const gaps = unmetDemands(page.emits, page.demands);

  // THE ENGINE READ NOTHING ON THIS CARD. Every legal commander has a page; 509 of them carry no
  // derived ability, and the three sentences below are only true of a card that was read.
  const unread = page.abilities.length === 0;
  // THE IDENTITY THE DECK WOULD HAVE: the card's own, the chosen colour when EITHER half picks one
  // (Clara beside a Doctor is the Doctor's page too), and the picked partner's. The key is what the
  // build ranked under.
  const chooses = page.choosesColour === true || pair?.choosesColour === true;
  const colour = chooses && colorParam && COLOURS.some((c) => c.letter === colorParam) ? colorParam : undefined;
  const identity = [...page.identity, ...(colour ? [colour] : []), ...(pair?.identity ?? [])];
  const key = identityKeyOf(identity);
  const halves = [page, ...(pair ? [pair] : [])].map((h) => ({ h, list: listAt(h, key) }));
  const fallback = halves.some((x) => x.list === null);
  const ranked = merge(halves.map((x) => x.list ?? listAt(x.h, identityKeyOf(x.h.identity))!));

  const pairHref = (p: { slug: string }) => `/commanders/${slug}?with=${p.slug}${colour ? `&color=${colour}` : ""}`;
  const colourHref = (letter: string) => `/commanders/${slug}?${withSlug && licensed ? `with=${withSlug}&` : ""}color=${letter}`;
  const licences = [...new Set((page.pairsWith ?? []).map((p) => p.licence))];

  return (
    <CardShell
      page={page} slug={slug} surface="commander" peekLoad={load}
      // THE PAIR IS TWO CARDS, SO THE RAIL SHOWS TWO. A picked partner's card sits under the
      // commander's -- owner 2026-09-05: "you should see the card image next to the main commander
      // you chose".
      railExtra={pair ? <CardArt artCrop={pair.artCrop} backArtCrop={pair.backArtCrop} name={pair.name} /> : undefined}
    >

      {/* THE MAP BESIDE THE FACTS FROM 1920 (designer review 2026-09-29): every block stopped at
        *  ~1070px, 27% of a 3840 screen, and the map started at the fold below all of it. From
        *  120rem the facts, the pairings and the "Works well with" lead sit in a 68ch column, the map
        *  beside them from the top; the list of partners follows at full width. Below that, the
        *  order is unchanged. */}
      <div className="flex flex-col gap-8 min-[120rem]:grid min-[120rem]:grid-cols-[minmax(0,68ch)_minmax(0,1fr)] min-[120rem]:gap-x-10 min-[120rem]:items-start">
      <div className="flex flex-col gap-8 min-w-0">
      {/* ONE LINE, NOT A PANEL. It was a ~1,000px surface holding two items and ~30px of content,
        * and both of them were kickers -- "ITS EVENTS POINT AT" stacked above "Tokens" -- which is
        * the one typographic rule this system names outright: a label pairs INLINE with its value or
        * it is the heading. A design review called it "one sentence of information wearing a
        * container". */}
      <div className="flex flex-col gap-2 max-w-[68ch]">
        <p>
          <span className="eyebrow text-(--muted)">color identity </span>
          {identityLabel(identity)}
          {/* THE PIPS BESIDE THE NAME (owner, 2026-09-20). "Naya" is the nickname and a reader who
            * does not carry the nicknames has nothing to read; the symbols are the identity itself,
            * and they are the same drawings the card's own mana cost prints in the heading above.
            * WUBRG ORDER, not the order the faces happen to list, so two Naya commanders show the
            * same three pips in the same order. */}
          {identityPips(identity) && (
            <span className="ml-2 align-middle"><ManaSymbols cost={identityPips(identity)} /></span>
          )}
          {pair ? <span className="text-(--muted)">, with {pair.name}</span> : null}
          {colour ? <span className="text-(--muted)">, {COLOURS.find((c) => c.letter === colour)!.word} chosen</span> : null}
        </p>
        {page.pairingOnly ? (
          <p className="text-(--muted) max-w-[65ch]">
            A Background is a second commander: it leads only beside a card that prints "Choose a
            Background". Pick one below to see the pair.
          </p>
        ) : null}
        {unread ? (
          <p className="text-(--muted) max-w-[65ch]">
            We could not read anything on this card yet, so we cannot say what it makes happen,
            what your deck lacks for it, or what to add. Either the card only has keyword abilities
            like flying, or its text is one we cannot read yet. The card page shows which.
          </p>
        ) : (<>
        {/* ITS OWN THEMES, RAREST FIRST (#1896): the build writes how many of the corpus's cards carry each tag on the record, so this page loads no
          * statistics. One theme per line (a run-on wrapped to six lines at 390px), the rarest `THEMES_SHOWN` in view and the commoner rest under a
          * disclosure a thumb can open. A tag the statistics do not hold says "unranked" and sorts last; it borrows no number. */}
        <div className="flex flex-col gap-1">
          <span className="eyebrow text-(--muted)">its themes, rarest first</span>
          {themes.length === 0
            ? <span className="text-(--muted)">none we can name from its text</span>
            : (<>
              <p className="text-(--muted) text-sm">1 in N means one card in every N shares it.</p>
              <ThemeList themes={themes.slice(0, THEMES_SHOWN)} corpus={corpus} />
              {themes.length > THEMES_SHOWN ? (
                <details>
                  <summary className="cursor-pointer text-(--accent) py-3 w-fit">{themes.length - THEMES_SHOWN} more common {themes.length - THEMES_SHOWN === 1 ? "theme" : "themes"}</summary>
                  <ThemeList themes={themes.slice(THEMES_SHOWN)} corpus={corpus} />
                </details>
              ) : null}
            </>)}
        </div>
        <p>
          <span className="eyebrow text-(--muted)">it cares about </span>
          {gaps.length === 0
            ? <span className="text-(--muted)">nothing it can&apos;t set up on its own</span>
            : gaps.map((w) => eventKeyClause(w)).join(" · ")}
        </p>
        </>)}
      </div>

      {(licences.length > 0 || chooses) && (
        <section className="flex flex-col gap-4 max-w-[68ch]">
          <h2 className="t-section">Pair with</h2>
          <p className="text-(--muted) max-w-[65ch]">{COMMANDER_GLOSSARY.pairWith}</p>
          {chooses && (
            <div className="flex flex-col gap-2">
              <p id="pair-colour" className="eyebrow text-(--muted)">
                {page.choosesColour ? "its color, chosen before the game" : `${pair!.name}'s color, chosen before the game`}
              </p>
              <ul className="flex flex-wrap gap-2" aria-labelledby="pair-colour">
                {COLOURS.map((c) => (
                  <li key={c.letter}>
                    <Link
                      className="inline-flex rounded-(--radius) border border-(--separator) px-3 py-1.5 text-sm hover:border-(--accent) hover:text-(--accent) aria-[current=true]:border-(--accent) aria-[current=true]:text-(--accent)"
                      to={colourHref(c.letter)}
                      aria-current={colour === c.letter ? "true" : undefined}
                    >
                      {c.word}
                    </Link>
                  </li>
                ))}
              </ul>
            </div>
          )}
          {licences.map((licence, i) => (
            <div key={licence} className="flex flex-col gap-2">
              <p id={`pair-licence-${i}`} className="eyebrow text-(--muted)">{licence}</p>
              <ul className="flex flex-wrap gap-2" aria-labelledby={`pair-licence-${i}`}>
                {(page.pairsWith ?? []).filter((p) => p.licence === licence).map((p) => (
                  <li key={p.slug}>
                    <Link
                      className="inline-flex rounded-(--radius) border border-(--separator) px-3 py-1.5 text-sm hover:border-(--accent) hover:text-(--accent) aria-[current=true]:border-(--accent) aria-[current=true]:text-(--accent)"
                      to={pairHref(p)}
                      aria-current={withSlug === p.slug ? "true" : undefined}
                    >
                      {p.name}
                    </Link>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </section>
      )}

      {/* THE SAME SECTION THE CARD PAGE RENDERS (roadmap AJ4). This call site is the one that was
        * missed when the clause block shipped, and 2,665 commander pages served it to Googlebot
        * alone until PR #395 -- one component, every page that reads a card.
        *
        * AND IT IS THE PHONE'S COPY ONLY, which the card page already knew and this one did not
        * (owner, 2026-09-20, on the deployed site: "we have now 2 copies of the same section").
        * `CardShell`'s rail renders the identical block above `lg`, so without this wrapper the
        * desktop commander page drew it twice -- once full width, once in the rail beside it.
        * Deleting the call outright was the other option and it is wrong: the rail is `hidden lg:`,
        * so the section would vanish from every phone. Folded, for the reason `CardPage` folds it:
        * open, it puts the partners over a thousand pixels down a 390px screen. */}
      <details className="lg:hidden group/reads flex flex-col gap-3">
        <summary className="cursor-pointer list-none flex items-center gap-2 w-fit">
          <h2 className="t-section">How we read this card</h2>
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false" className="transition-transform duration-150 ease-out group-open/reads:rotate-180 motion-reduce:transition-none">
            <path d="m6 9 6 6 6-6" />
          </svg>
        </summary>
        <div className="mt-3">
          <EngineReading clauses={page.clauses} abilities={page.abilities} rarity={ranked.rarity}
            grouped={new Set(ranked.partners.map((r) => r.event))} headless />
        </div>
      </details>

        <div className="flex flex-col gap-2 max-w-[68ch]">
          <h2 className="t-section">Works well with</h2>
          <p className="text-(--muted) max-w-[65ch]">
            {COMMANDER_GLOSSARY.worksWith}
            {fallback ? " The pair's own list was not built; showing each card's own." : ""}
          </p>
        </div>
      </div>
      <div className="min-w-0">
        {/* A NEW PICTURE PER LIST: the pair and the colour change which list this is, and a map
          *  that kept the last list's cards drew them as faint leftovers. */}
        <HostedMap key={`${withSlug ?? ""}|${pair ? "pair" : ""}|${colour ?? ""}`} page={page} slug={slug} rows={ranked.partners} base="/commanders" commander
          pair={pair && withSlug ? { slug: withSlug, name: pair.name, artCrop: pair.artCrop } : undefined}
          hrefOf={(id) => (id === withSlug ? `/commanders/${id}` : `/cards/${id}`)}
          loadPage={loader}
          // THE COUNT SAYS WHAT IT COUNTS (persona round, 2026-09-27: 34 on the card page, 30 here,
          // for the same card, read as the site disagreeing with itself).
          countNote={`that a deck led by ${page.name.split(",")[0]}${pair ? ` and ${pair.name.split(",")[0]}` : ""} can play`} />
      </div>
      </div>
        <PartnerList
          subject={page.name}
          // THE SCOPE THE COUNTS WERE TAKEN AT (AJ5), handed to the link under them: `key` is the
          // identity this list was ranked under, colour choice and pairing included, so the search
          // it opens holds the cards this deck could actually contain.
          identity={key === "C" ? [] : [...key]}
          rows={ranked.partners}
          pool={ranked.pool}
          rarity={ranked.rarity}
          empty={unread
            ? "No pairings yet: we couldn't read this card's text, so there is nothing to rank them by."
            : "No standout pairings in these colours. Whatever this commander helps, hundreds of other cards help just as well, or none of the possible pairings held up."}
        />
        {!unread && <RolesSection
          rg={page.rg} slugs={pair && withSlug ? [slug, withSlug] : [slug]} colour={colour} identity={key === "C" ? [] : [...key]} ask={askRoles}
          waiting={licensed && !!withSlug && pair === null}
        />}
        {/* WHERE A READER PASTES AND ANALYSES THEIR OWN DECK (#1921): the landing page, `/`. No block of suggestions here; the precon pages carry those. */}
        <p><Link to="/" className="text-(--accent) hover:underline inline-flex items-center min-h-11">Compare with my deck</Link></p>
        <SimilarSection items={page.commanderSimilar ?? []} slugs={pair && withSlug ? [slug, withSlug] : [slug]} colour={colour} identity={key === "C" ? [] : [...key]} seed={page.name} ask={askSimilar}
          waiting={licensed && !!withSlug && pair === null} />

    </CardShell>
  );
}
