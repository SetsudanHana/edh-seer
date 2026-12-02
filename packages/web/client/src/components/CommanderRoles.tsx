import { Link } from "react-router";
import type { CommanderRolesWire } from "@edh-seer/matcher/commander-roles";
import { ROLES_GLOSSARY, ROLES_HEADING, ROLES_NAV_LABEL, STRATEGY_GLOSSARY, roleGroupViews, type RoleGroupView } from "../lib/commander-role-groups.js";

/** THE COMMANDER PAGE'S ROLE GROUPS AND STRATEGY GROUP (#1913): which ramp, draw, removal ... cards this commander has an edge with.
 *
 *  THE SAME WORDS AND ORDER THE SERVED HTML PRINTS: both are written from `roleGroupViews` (`lib/commander-role-groups.ts`; `rolesHtml` in `inject.ts` is the twin, which `.prerendered`
 *  hides once React boots). A group with no edged card shows its count and its link, never an empty list or a sentence about there being none.
 *
 *  PHONE: a row of chips jumps to each group. They wrap instead of scrolling sideways, and each is a 44px target. */
function Group({ g, glossary }: { g: RoleGroupView; glossary?: string }): React.JSX.Element {
  return (
    <section aria-labelledby={g.anchor} className="flex flex-col gap-2 min-w-0">
      <h3 id={g.anchor} className="t-section scroll-mt-24">{g.label}</h3>
      {glossary ? <p className="text-(--muted) max-w-[68ch]">{glossary}</p> : null}
      {g.totalLine ? <p className="text-sm text-(--muted) tabular-nums">{g.totalLine}</p> : null}
      {g.listLine ? <p className="text-sm text-(--muted) tabular-nums">{g.listLine}</p> : null}
      {g.rows.length > 0 ? (
        <ul className="list-none p-0 m-0 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4 gap-x-8">
          {g.rows.map((r) => (
            <li key={r.slug} className="flex items-baseline justify-between gap-3 border-b border-(--separator) py-2 min-w-0">
              <Link to={`/cards/${r.slug}`} className="text-(--accent) hover:underline min-w-0 [overflow-wrap:anywhere]">{r.name}</Link>
              <span className="text-sm text-(--muted) tabular-nums text-right">{r.text}</span>
            </li>
          ))}
        </ul>
      ) : null}
      {g.link ? <p><Link to={g.link.href} className="text-(--accent) hover:underline inline-flex items-center min-h-11">{g.link.text}</Link></p> : null}
    </section>
  );
}

export function CommanderRoles({ rg, identity }: { rg: CommanderRolesWire; identity: readonly string[] }): React.JSX.Element {
  const v = roleGroupViews(rg, identity);
  return (
    <section aria-labelledby="roles-heading" className="flex flex-col gap-4 min-w-0">
      <div className="flex flex-col gap-2 max-w-[68ch]">
        <h2 id="roles-heading" className="t-section">{ROLES_HEADING}</h2>
        <p className="text-(--muted)">{ROLES_GLOSSARY}</p>
      </div>
      <nav aria-label={ROLES_NAV_LABEL}>
        <ul className="list-none p-0 m-0 flex flex-wrap gap-2">
          {v.chips.map((c) => (
            <li key={c.anchor}>
              <a href={`#${c.anchor}`} className="inline-flex items-center min-h-11 rounded-(--radius) border border-(--separator) px-3 text-sm hover:border-(--accent) hover:text-(--accent)">{c.label}</a>
            </li>
          ))}
        </ul>
      </nav>
      {v.groups.map((g) => <Group key={g.id} g={g} />)}
      {v.strategy ? <Group g={v.strategy} glossary={STRATEGY_GLOSSARY} /> : null}
    </section>
  );
}
