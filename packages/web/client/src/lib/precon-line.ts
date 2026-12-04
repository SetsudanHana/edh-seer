import type { PreconPage } from "./precon-page.js";

/** "{commander} works with N of its cards and T tokens", from the page's own fields, for the React page and the prerendered one alike. `commanderLinks` is the map's partner total (cards and tokens);
 *  `commanderTokens` is the tokens among them (absent on an older page file: none). Null where the commander has no partner. No full stop: each caller ends its sentence its own way. */
export function commanderLine(p: Pick<PreconPage, "commanders" | "commanderLinks"> & { commanderTokens?: number | undefined }): string | null {
  if (p.commanderLinks <= 0) return null;
  const tokens = Math.min(p.commanderTokens ?? 0, p.commanderLinks);
  const cards = p.commanderLinks - tokens;
  const who = p.commanders[0] ?? "The commander";
  const t = `${tokens} ${tokens === 1 ? "token" : "tokens"}`;
  return cards === 0 ? `${who} works with ${t}` : `${who} works with ${cards} of its cards${tokens > 0 ? ` and ${t}` : ""}`;
}
