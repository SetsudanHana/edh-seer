import { commanderLine } from "./precon-line.js";
import { slugOf } from "@edh-seer/matcher/slug";
import { PRECON_GLOSSARY } from "./precon-glossary.js";
import { SUGGEST_GLOSSARY, SUGGEST_HEADING, SUGGEST_NOTE, suggestionViews, type SuggestRowView } from "./precon-suggestions.js";
import type { PreconPage } from "./precon-page.js";
import type { SimJsonV1 } from "@edh-seer/matcher/sim-json";
import { preconSimView, SIM_ARM_LABEL, SIM_GLOSSARY, SIM_HEADING, SIM_INERT_NOTE, SIM_PAYABLE_NOTE, SIM_PLAY_NOTE, SIM_RULE } from "./precon-sim.js";

/** THE PRECON PAGES AS A CRAWLER READS THEM (and a reader, for the moment before the app boots):
 *  the same facts the React page draws, as plain HTML inside `.prerendered`, which the app hides
 *  once it runs. Card names only, as on every served page. */

const esc = (s: string): string =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** The index row a page links to its set-mates with. */
export type PreconIndexEntry = Pick<PreconPage, "slug" | "name" | "setCode" | "setName" | "releaseDate" | "commanders" | "identity" | "theme">;

/** `data-slug` for a precon's inline record: prefixed, so a card page's reader can never take it. */
export const preconDataSlug = (slug: string): string => `precon:${slug}`;

export const year = (d: string | null): string => (d ? d.slice(0, 4) : "");

/** "Party Time precon — Battle for Baldur's Gate — EDH Seer" style title and summary. */
export function preconTitle(p: Pick<PreconPage, "name" | "setName">): string {
  return `${p.name} Commander precon — ${p.setName} — EDH Seer`;
}
export function preconDescription(p: PreconPage): string {
  const lead = p.commanders.join(" and ");
  return `${p.name}, the ${p.setName} Commander precon led by ${lead}${p.theme ? `: ${p.theme}` : ""}. The decklist${p.commanderLinks > 0 ? ", and a map of the cards that work with its commander" : ""}.`;
}

/** THE SIM TABLE AS A CRAWLER READS IT (unit 4.8b), the twin of `PreconSim.tsx`: both are written from `preconSimView`. Only when the edge was handed a `sim.json`, which it is only with the not-live switch on. */
export function preconSimHtml(sim: SimJsonV1): string[] {
  const v = preconSimView(sim);
  const lines = [`    <h2>${esc(SIM_HEADING)}</h2>`, `    <p>${esc(SIM_GLOSSARY)}</p>`, `    <p>${esc(SIM_INERT_NOTE)} ${v.trials.toLocaleString("en-US")} games for each way of spending the mana.</p>`];
  lines.push(`    <table><thead><tr><th>Measure</th><th>Turn</th><th>${SIM_ARM_LABEL.greedy}</th><th>${SIM_ARM_LABEL.holdUp}</th></tr></thead><tbody>`);
  for (const r of v.rows) lines.push(`    <tr><th>${esc(r.label)}</th><td>${r.turn}</td><td>${esc(r.greedy)}</td><td>${esc(r.holdUp)}</td></tr>`);
  lines.push(`    </tbody></table>`, `    <p>${esc(SIM_RULE)}</p>`, `    <p>${esc(SIM_PLAY_NOTE)}</p>`, `    <p>${esc(SIM_PAYABLE_NOTE)}</p>`);
  if (v.notRun) lines.push(`    <p>${esc(v.notRun)}</p>`);
  lines.push(`    <p>${esc(v.unread)}</p>`);
  return lines;
}

export function preconPageHtml(p: PreconPage, siblings: readonly PreconIndexEntry[], sim?: SimJsonV1): string {
  const lines: string[] = [];
  lines.push(`    <section class="prerendered">`);
  lines.push(`    <p><a href="/precons">Precons</a> › ${esc(p.setName)}</p>`);
  lines.push(`    <h1>${esc(p.name)}</h1>`);
  lines.push(`    <p>Commander precon · ${esc(p.setName)}${p.releaseDate ? ` · ${esc(year(p.releaseDate))}` : ""} · led by ${p.commanders.map((c) => `<a href="/commanders/${esc(slugOf(c))}">${esc(c)}</a>`).join(" and ")}</p>`);
  const facts = [
    p.theme ? `Main theme: ${esc(p.theme)}` : "",
    esc(commanderLine(p) ?? ""),
  ].filter(Boolean);
  if (facts.length) lines.push(`    <p>${facts.join(" · ")}</p>`);
  if (p.theme) lines.push(`    <p>${esc(PRECON_GLOSSARY.theme)}</p>`);
  lines.push(`    <h2>The decklist</h2>`);
  lines.push(`    <p>${esc(PRECON_GLOSSARY.decklist)}</p>`);
  for (const g of p.decklist) {
    lines.push(`    <h3>${esc(g.group)}</h3>`);
    lines.push(`    <p>${g.cards.map((c) => `${c.count > 1 ? `${c.count} ` : ""}${esc(c.name)}`).join(" · ")}</p>`);
  }
  if (p.suggestions && p.suggestions.length > 0) {
    // THE SAME ROWS `PreconPage.tsx` DRAWS (`suggestionViews`); a name with no card page is text.
    const item = (r: SuggestRowView): string => `<li>${r.linked ? `<a href="/cards/${esc(r.slug)}">${esc(r.name)}</a>` : esc(r.name)} — ${esc(r.text)}${r.note ? ` · ${esc(r.note)}` : ""}</li>`;
    lines.push(`    <h2>${esc(SUGGEST_HEADING)}</h2>`);
    lines.push(`    <p>${esc(SUGGEST_GLOSSARY)}</p>`, `    <p>${esc(SUGGEST_NOTE)}</p>`);
    for (const g of suggestionViews(p.suggestions, new Set(p.unpaged ?? []))) {
      lines.push(`    <h3 id="${esc(g.anchor)}">${esc(g.label)}</h3>`);
      lines.push(`    <p>${esc(g.deckHeading)}</p>`);
      lines.push(`    <ul>${g.deck.map(item).join("")}</ul>`);
      if (g.othersHeading) {
        lines.push(`    <p>${esc(g.othersHeading)}</p>`);
        lines.push(`    <ul>${g.others.map(item).join("")}</ul>`);
        if (g.more) lines.push(`    <p>${esc(g.more)}</p>`);
      }
    }
  }
  if (sim) lines.push(...preconSimHtml(sim));
  const mates = siblings.filter((s) => s.setCode === p.setCode && s.slug !== p.slug);
  if (mates.length) {
    lines.push(`    <h2>Other ${esc(p.setName)} precons</h2>`);
    lines.push(`    <p>${esc(PRECON_GLOSSARY.siblings)}</p>`);
    lines.push(`    <ul>${mates.map((s) => `<li><a href="/precons/${esc(s.slug)}">${esc(s.name)}</a></li>`).join("")}</ul>`);
  }
  lines.push(`    </section>`);
  return lines.join("\n");
}

/** Sets newest first, each with its precons by name. */
export function preconSets(list: readonly PreconIndexEntry[]): { setCode: string; setName: string; releaseDate: string | null; decks: PreconIndexEntry[] }[] {
  const sets = new Map<string, { setCode: string; setName: string; releaseDate: string | null; decks: PreconIndexEntry[] }>();
  for (const e of list) {
    const s = sets.get(e.setCode) ?? { setCode: e.setCode, setName: e.setName, releaseDate: e.releaseDate, decks: [] };
    s.decks.push(e);
    if ((e.releaseDate ?? "") > (s.releaseDate ?? "")) s.releaseDate = e.releaseDate;
    sets.set(e.setCode, s);
  }
  return [...sets.values()]
    .map((s) => ({ ...s, decks: [...s.decks].sort((a, b) => a.name.localeCompare(b.name)) }))
    .sort((a, b) => (b.releaseDate ?? "").localeCompare(a.releaseDate ?? "") || a.setName.localeCompare(b.setName));
}

export function preconIndexHtml(list: readonly PreconIndexEntry[]): string {
  const lines = [`    <section class="prerendered">`, `    <h1>Commander precons</h1>`,
    `    <p>Every Commander precon, read card by card: its theme, its decklist, and a map of the cards that work with its commander.</p>`];
  for (const s of preconSets(list)) {
    lines.push(`    <h2>${esc(s.setName)}${s.releaseDate ? ` (${esc(year(s.releaseDate))})` : ""}</h2>`);
    lines.push(`    <ul>${s.decks.map((d) => `<li><a href="/precons/${esc(d.slug)}">${esc(d.name)}</a> — ${esc(d.commanders.join(" and "))}${d.theme ? `, ${esc(d.theme)}` : ""}</li>`).join("")}</ul>`);
  }
  lines.push(`    </section>`);
  return lines.join("\n");
}
