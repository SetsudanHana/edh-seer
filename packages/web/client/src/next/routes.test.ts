import { expect, test } from "vitest";
import { isAppRoute } from "../lib/app-routes.js";
import { shareUrl } from "../lib/share-link.js";

test("/report/next is an app route, and only the exact path", () => {
  expect(isAppRoute("/report/next")).toBe(true);
  expect(isAppRoute("/report/next/")).toBe(false);
});

/** The Function with an asset store that 404s the path and serves a shell for `/index.html`. */
async function served(path: string): Promise<Response> {
  // Loaded by a computed path: the Function is typed by the edge's own ambient `PagesFunction`, which the client program does not load.
  const modules = import.meta.glob<{ onRequestGet: unknown }>("../../../functions/*.ts");
  const { onRequestGet } = await modules[Object.keys(modules).find((k) => k.includes("[[path]]"))!]!();
  const env = { ASSETS: { fetch: async (r: Request | string) => (String(typeof r === "string" ? r : r.url).endsWith("/index.html") ? new Response("<html></html>") : new Response("", { status: 404 })) } };
  return (onRequestGet as (c: unknown) => Promise<Response>)({ request: new Request(`https://edhseer.cards${path}`), env });
}

test("no app route, /report/next included, is served with X-Robots-Tag", async () => {
  for (const p of ["/report/next", "/", "/analysis", "/cards", "/precons"]) {
    const res = await served(p);
    expect(res.status).toBe(200);
    expect(res.headers.get("x-robots-tag"), p).toBeNull();
  }
});

test("a share link keeps the query string when given one, and is unchanged when not", () => {
  expect(shareUrl("https://edhseer.cards", "/report/next", "Pabc", "?plan=x")).toBe("https://edhseer.cards/report/next?plan=x#deck=Pabc");
  expect(shareUrl("https://edhseer.cards", "/analysis/cards", "Pabc")).toBe("https://edhseer.cards/analysis/cards#deck=Pabc");
  expect(shareUrl("https://edhseer.cards", "/", "Pabc", "")).toBe("https://edhseer.cards/#deck=Pabc");
});
