import { Fragment, useEffect, useState } from "react";
import { Link, useParams, useSearchParams } from "react-router";
import { jobsOf, jobSentence, roleSearchLink } from "@edh-seer/matcher/partner-shard";
import { factsOfJob } from "@edh-seer/matcher/role-facts";
import { bounceSentence, fogSentence, phasingSentence, theftSentence } from "@edh-seer/matcher/interaction-sentence";
import { CARD_GLOSSARY } from "../lib/card-glossary.js";
import { moreVerifiedLine, PARTNERS_GLOSSARY, PARTNERS_HEADING } from "../lib/card-edges.js";
import { loadCardPage, loadOnPlan, type CardPageData } from "../lib/partners.js";
import { CommandersBlock } from "./CommandersBlock.js";
import { CardShell } from "./CardShell.js";
import { EngineReading } from "./EngineReading.js";
import { NotFound } from "./NotFound.js";
import { HostedMap } from "../next/HostedMap.js";
import { PartnerList } from "./PartnerList.js";
import { ReadBlock } from "./ReadBlock.js";
import { SimilarCards } from "./SimilarCards.js";

/** ONE CARD: what the engine reads on it, and the cards it is most specifically connected to.
 *
 *  TWO SURFACES IN ONE PAGE. It is where a reader looks a card up when reporting a bad edge -- the
 *  reason sentences here are the same ones the deck report prints, so a wrong claim can be named
 *  and quoted from a URL -- and it is the first indexable content this site has beyond two pages.
 *
 *  THE CARD LEADS. The first cut gave the name, the events and the partners the same weight, so the
 *  eye landed nowhere and the page read as a dump of three lists. The name is now display-sized with
 *  its cost beside it, the derivation is one quiet panel, and the partner list -- the thing a reader
 *  came for -- is the body of the page.
 *
 *  `load` is injected so the test needs no fetch and no artifact on disk; production passes nothing
 *  and gets the real loader. */
const loadFromStatic = (slug: string) => loadCardPage(slug, "/static");

export function CardPage({ load, loadPlan }: {
  load?: (slug: string) => Promise<CardPageData | null>;
  /** The on-plan counts for a commander context, injected like `load` so a test needs no artifact; production passes nothing. */
  loadPlan?: typeof loadOnPlan;
}) {
  // THE PAGE AND ITS SLUG CHANGE TOGETHER (owner report 2026-10-03). The route's slug moved a render
  // before the card it names had loaded, so the map drew the new slug with the old card's name and
  // art -- Sol Ring's middle node read "Pollywog Prodigy", beside the real Pollywog Prodigy on the
  // route -- and a drawn node is never relabelled. Everything below reads the slug the page was
  // loaded for; the route's own drives the load.
  const { slug: route = "" } = useParams();
  const [got, setGot] = useState<{ slug: string; page: CardPageData | null } | undefined>(undefined);
  const page = got?.page;
  const slug = got?.slug ?? route;
  useEffect(() => {
    let live = true;
    void (load ? load(route) : loadCardPage(route, "/static")).then((p) => { if (live) setGot({ slug: route, page: p }); });
    // A SLOW SHARD FOR THE CARD YOU LEFT MUST NOT OVERWRITE THE ONE YOU ARRIVED AT. Two clicks
    // through partner links race, and the loser is whichever shard happens to be larger.
    return () => { live = false; };
  }, [route, load]);

  // ON-PLAN (#1910) EXISTS ONLY IN A COMMANDER CONTEXT: `?commander=<slug>`, with an optional `&with=<slug>` and `&color=<W|U|B|R|G>`. With none the column is absent, not zero.
  // A context the artifact refuses (not a commander, an unlicensed pair, a colour nobody chooses) is no context: no column, never a widened one.
  const [params] = useSearchParams();
  const commander = params.get("commander");
  const withSlug = params.get("with");
  const colour = params.get("color") ?? undefined;
  const [onPlan, setOnPlan] = useState<ReadonlyMap<string, number> | null>(null);
  useEffect(() => {
    setOnPlan(null);
    if (!commander) return;
    let live = true;
    void (loadPlan ?? loadOnPlan)(route, withSlug ? [commander, withSlug] : [commander], colour, "/static").then((m) => { if (live) setOnPlan(m); }).catch(() => { if (live) setOnPlan(null); });
    return () => { live = false; };
  }, [route, commander, withSlug, colour, loadPlan]);

  if (page === undefined) return <p className="eyebrow text-(--muted)">loading the card</p>;
  if (page === null) return <NotFound slug={slug} kind="card" />;

  // WHICH EVENTS HAVE A GROUP ON THIS PAGE, so a clause's event row links only where the anchor
  // exists (spec C5). The partner list below groups by exactly this key.
  const grouped = new Set(page.partners.map((r) => r.event));
  // THE CARD'S JOB, ON EVERY ROLE CARD (owner, 2026-11-30, #1868). It began as Sol Ring's fallback (review 2026-09-25: a card with
  // too few partners to list); in the real build that floor rendered it on no page, since every role card had 3 or more.
  const jobs = jobsOf(page.roles);
  const job = jobs[0] ?? null;
  // BLOCK 1 LEADS (#1864). A card the engine has not read shows it ALONE: everything below is built from a reading that does not exist. A banned card's page-only record
  // has no partners to list and says why in the block; an old record with no `read` prints no block and renders as it always did.
  const blockOnly = page.read?.state === "unread";
  const banned = page.banned === true;

  // THE MEASURE IS PER SECTION, NOT PER PAGE. Prose gets a reading width so hairlines stop running
  // a third of the viewport past the text they belong to; the TABLE does not, because a table is
  // the one thing on this page that earns the extra width -- four columns squeezed into 68ch wrap
  // every cell. DESIGN.md's own rule: a wide viewport buys columns.
  return (
    <CardShell page={page} slug={slug} surface="card" peekLoad={load}>
      <ReadBlock read={page.read} banned={banned} />
      {!blockOnly && <>
      {/* The reading table on a phone sits here, above the partners, because the rail's stacked
        *  copy is hidden below `lg` (it is card-shaped metadata and the rail is the card's). */}
      {/* FOLDED ON A PHONE (UX review, 2026-09-17): open, this section put the partners 1,335px
        *  down a 390px screen, and since AJ4 it is taller still -- a clause with its events is more
        *  than an ability row was. The heading is the summary, the chevron the same one the search
        *  page's chips carry. */}
      <details className="lg:hidden group/reads flex flex-col gap-3">
        <summary className="cursor-pointer list-none flex items-center gap-2 w-fit">
          <h2 className="t-section">How we read this card</h2>
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false" className="transition-transform duration-150 ease-out group-open/reads:rotate-180 motion-reduce:transition-none">
            <path d="m6 9 6 6 6-6" />
          </svg>
        </summary>
        {/* THE SAME SECTION THE RAIL SHOWS, heading suppressed: the disclosure's summary is it. */}
        <div className="mt-3">
          <EngineReading clauses={page.clauses} abilities={page.abilities} rarity={page.rarity} grouped={grouped} headless />
        </div>
      </details>

      {(job || page.theft || page.fog || page.bounce || page.phasing) && (
        <section className="flex flex-col gap-2 max-w-[68ch]">
          <h2 className="t-section">What it does in a deck</h2>
          {job && <p className="text-(--muted) max-w-[65ch]">{CARD_GLOSSARY.whatItDoes}</p>}
          {/* COUNT-ONLY (#1868): the role and its shown facts from the record's `f`, no target for a deck to be measured against. */}
          {jobs.map((j) => {
            // THE ROLE LINK sits OUTSIDE the sentence (#1873): the sentence says what we read, the link opens search on that role.
            const more = roleSearchLink(j);
            return (<Fragment key={j.role}>
              <p className="max-w-[65ch]">{jobSentence(page.name, j, factsOfJob(page.roles, page.f, j.role))}</p>
              <p><Link to={more.href} className="text-(--accent) hover:underline">{more.text}</Link></p>
            </Fragment>);
          })}
          {/* THEFT (#1884): one plain sentence beside the job lines, from the record's `theft`; not a job, so no link and no tally. */}
          {page.theft && <p className="max-w-[65ch]">{theftSentence(page.name, page.theft)}</p>}
          {/* FOG (#1886): the same, a second kind; one sentence saying who is protected, how much, how long and how often. */}
          {page.fog && <p className="max-w-[65ch]">{fogSentence(page.name, page.fog)}</p>}
          {/* BOUNCE (#1888): the third kind; what returns to its owner's hand, how many, whose, how often. The card keeps its removal job above. */}
          {page.bounce && <p className="max-w-[65ch]">{bounceSentence(page.name, page.bounce)}</p>}
          {/* PHASING (#1891): the fourth kind; what phases out, whose, how long as the card prints it, how often. Not removal, so it is never a job. */}
          {page.phasing && <p className="max-w-[65ch]">{phasingSentence(page.name, page.phasing)}</p>}
          <p><Link to="/" className="text-(--accent) hover:underline">Analyze a deck</Link></p>
        </section>
      )}

      {/* BLOCK 2 (#1910): the commanders whose own colours hold this card. */}
      {!banned && <CommandersBlock cmd={page.cmd} />}

      {!banned && !((job || page.theft || page.fog || page.bounce || page.phasing) && page.partners.length === 0) && <section className="flex flex-col gap-5">
        <div className="flex flex-col gap-2 max-w-[68ch]">
          <h2 className="t-section">{PARTNERS_HEADING}</h2>
          <p className="text-(--muted) max-w-[65ch]">{PARTNERS_GLOSSARY}</p>
        </div>
        {/* WALKS IN PLACE (#1003), as the commander page's map does: a second tap loads that card's
          *  partners here instead of leaving for its page; "Open its card page" in its menu leaves. */}
        <HostedMap page={page} slug={slug} base="/cards" commander={false} loadPage={load ?? loadFromStatic} />
        <PartnerList
          subject={page.name}
          rows={page.partners}
          pool={page.pool}
          rarity={page.rarity}
          onPlan={onPlan}
          empty="No standout pairings. Whatever this card helps, hundreds of other cards help just as well, or none of the possible pairings held up."
        />
        {/* THE ROWS THE CAP WITHHELD, counted (#1910): verified pairs the list does not show. */}
        {page.more !== undefined && page.more > 0 && page.partners.length > 0 && <p className="text-(--muted) text-sm">{moreVerifiedLine(page.more)}</p>}
      </section>}
      <SimilarCards items={page.similar ?? []} seed={page.name} />
      </>}
    </CardShell>
  );
}
