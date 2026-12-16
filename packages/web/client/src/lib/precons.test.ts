// @vitest-environment jsdom
import { expect, test } from "vitest";
import { loadPrecon, loadPreconIndex } from "./precons.js";
import { CARD_PAGE_DATA_ID } from "./inject.js";
import { preconDataSlug } from "./precon-html.js";

function site(files: Record<string, unknown>): typeof fetch {
  return (async (input: string | URL | Request) => {
    const path = new URL(String(input), "http://x.local").pathname;
    return path in files ? new Response(JSON.stringify(files[path])) : new Response("no", { status: 404 });
  }) as typeof fetch;
}
const page = { slug: "a", setCode: "X" };
const files = { "/static/v-1/precons/p-abc/a.json": page, "/static/v-1/precons/p-abc/index.json": [{ slug: "a", setCode: "X" }] };

test("pages are read from the directory the manifest names", async () => {
  const f = site({ "/static/manifest.json": { version: "v-1", precons: "p-abc" }, ...files });
  expect((await loadPrecon("a", "/static", f))?.page).toEqual(page);
  expect(await loadPreconIndex("/static", f)).toEqual([{ slug: "a", setCode: "X" }]);
});

test("a manifest with no precons pointer has no precon pages", async () => {
  const f = site({ "/static/manifest.json": { version: "v-1" }, ...files });
  expect(await loadPrecon("a", "/static", f)).toBeNull();
  expect(await loadPreconIndex("/static", f)).toBeNull();
});

// ---- unit 4.8b: the client asks for <slug>.sim.json only with the switch on ----
import { afterEach, vi } from "vitest";
import { SIM_FIXTURE } from "./precon-sim-fixture.js";
afterEach(() => { vi.unstubAllEnvs(); });

test("loadPrecon: switch off asks for no sim.json; switch on reads it into the record, and a 404 is a record without one", async () => {
  vi.stubEnv("VITE_PRECON_SIM", "");
  const asked: string[] = [];
  const base = { "/static/manifest.json": { version: "v-1", precons: "p-abc" }, ...files };
  const withSim = site({ ...base, "/static/v-1/precons/p-abc/a.sim.json": SIM_FIXTURE });
  const spy = ((u: string | URL | Request) => { asked.push(new URL(String(u), "http://x.local").pathname); return withSim(u); }) as typeof fetch;
  expect((await loadPrecon("a", "/static", spy))?.sim).toBeUndefined();
  expect(asked.some((u) => u.endsWith(".sim.json"))).toBe(false);
  vi.stubEnv("VITE_PRECON_SIM", "1");
  expect((await loadPrecon("a", "/static", spy))?.sim?.schema).toBe("edh-seer.sim/1");
  expect((await loadPrecon("a", "/static", site(base)))?.sim).toBeUndefined();
});

// ---- review fix: a direct load takes the edge's inlined record, which has no sim (the edge switch is always off outside Vitest) ----
test("loadPrecon: with the switch on, an inlined record with no sim still fetches <slug>.sim.json; with it off, it asks for nothing", async () => {
  vi.stubEnv("VITE_PRECON_SIM", "");
  const el = document.createElement("script");
  el.id = CARD_PAGE_DATA_ID; el.type = "application/json"; el.setAttribute("data-slug", preconDataSlug("a"));
  el.textContent = JSON.stringify({ page, siblings: [] });
  document.body.appendChild(el);
  try {
    const asked: string[] = [];
    const base = site({ "/static/manifest.json": { version: "v-1", precons: "p-abc" }, ...files, "/static/v-1/precons/p-abc/a.sim.json": SIM_FIXTURE });
    const spy = ((u: string | URL | Request) => { asked.push(new URL(String(u), "http://x.local").pathname); return base(u); }) as typeof fetch;
    expect((await loadPrecon("a", "/static", spy))?.sim).toBeUndefined();
    expect(asked).toEqual([]);
    vi.stubEnv("VITE_PRECON_SIM", "1");
    const on = await loadPrecon("a", "/static", spy);
    expect(on?.page).toEqual(page);
    expect(on?.sim?.schema).toBe("edh-seer.sim/1");
    expect(asked.filter((u) => u.endsWith(".sim.json"))).toHaveLength(1);
  } finally { el.remove(); }
});
