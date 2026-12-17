/** FREE (Chromium via Playwright; reads `static-out/`, no Mongo). THE UNIT 4.9 GATE (#1993; spec §7 Sequencing 3): for one NAMED precon, the `sim.json` the report's Web Worker produces in Chromium equals, BYTE FOR BYTE, the `<slug>.sim.json` the precon build writes for it.
 *
 *  1. The build side is the real thing: `build-precons.mts --sim --only <name> --out <tmp>` (its own cache, `--force`), whose `<slug>.sim.json` is read back.
 *  2. The client is built with `VITE_REPORT_SIM=1` into a temporary directory (the switch is off by default and a plain build has no Worker), and served beside `static-out/` as `/static`, so the Worker fetches the shipped shards over HTTP as the report does.
 *  3. Chromium loads the built page and starts the BUILT Worker chunk (`assets/sim-worker-*.js`) twice: once with a `text` request (the decklist, the Commander box, the base URL: the report's own form, so shard fetch, `resolveSimDeck` and the sim all run in the Worker), once with a `deck` request
 *     (the DeckCards, resolved in node, so the time is the sim's alone). Both answers must equal the build's file. The engine hash the Worker is handed is the build's own (`sim-engine-hash.mts`), and the built `ReportSim` chunk must carry the same hash.
 *  4. Wall times: the Worker's `deck` request (2000 trials x 2 arms, in Chromium) beside the same job in node (`simulateBytes`, run here). Informational; this unit adds no engine code.
 *
 *  Usage: npx tsx packages/instruments/src/report-worker-gate.ts [--precon <fileName>] [--trials N]    default BuiltFromScratch_C14 (Built From Scratch, Commander 2014), 2000 trials.
 *  Exit 0 only on identical bytes. Chromium: `require("playwright")`, or `PLAYWRIGHT_MODULE=/path`. `--trials` other than 2000 is not the gate (the build writes 2000) and skips the comparison with the file. */
import { createRequire } from "node:module";
import { spawnSync } from "node:child_process";
import { createServer } from "node:http";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { extname, join, resolve } from "node:path";
import { deflateRawSync } from "node:zlib";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { preconDecklist, type Precon } from "@edh-seer/data/precons";
import { slugOf } from "@edh-seer/matcher/slug";
import { StaticLookup } from "@edh-seer/matcher/static-lookup";
import { SIM_TRIALS, resolveSimDeck, simulateBytes } from "@edh-seer/matcher/sim-deck";

const { values } = parseArgs({ options: { precon: { type: "string", default: "BuiltFromScratch_C14" }, trials: { type: "string" } }, strict: true });
const repo = resolve(fileURLToPath(new URL("../../..", import.meta.url)));
const web = join(repo, "packages", "web");
const tsx = join(repo, "node_modules", ".bin", "tsx");
const trials = values.trials ? Number(values.trials) : SIM_TRIALS;
const precons = JSON.parse(readFileSync(join(repo, "packages", "data", "precons.json"), "utf8")) as Precon[];
const precon = precons.find((p) => p.fileName === values.precon);
if (!precon) throw new Error(`no precon with fileName ${values.precon}`);
const slug = slugOf(`${precon.name} ${precon.setName}`);
console.log(`precon: ${precon.name} (${precon.setName}), file ${precon.fileName}, slug ${slug}; commanders ${precon.commanders.join(" / ")}; trials ${trials}`);

const tmp = mkdtempSync(join(tmpdir(), "report-worker-gate-"));
const run = (cmd: string, args: string[], cwd: string, env: Record<string, string> = {}): string => {
  const r = spawnSync(cmd, args, { cwd, encoding: "utf8", env: { ...process.env, ...env }, maxBuffer: 64 << 20 });
  if (r.status !== 0) throw new Error(`${cmd} ${args.join(" ")} exited ${r.status}\n${r.stderr}\n${r.stdout.slice(-2000)}`);
  return r.stdout;
};

try {
  // 1. THE BUILD'S FILE.
  const out = join(tmp, "pages");
  run(tsx, [join(web, "scripts", "build-precons.mts"), "--sim", "--only", precon.name, "--out", out, "--sim-cache", join(tmp, "cache"), "--force"], repo);
  const buildPath = join(out, `${slug}.sim.json`);
  if (!existsSync(buildPath)) throw new Error(`the build wrote no ${slug}.sim.json (has: ${readdirSync(out).filter((f) => f.endsWith(".sim.json")).join(", ")})`);
  const buildBytes = readFileSync(buildPath, "utf8");
  console.log(`build: ${slug}.sim.json, ${buildBytes.length} bytes`);

  // 2. THE CLIENT WITH THE SWITCH ON.
  const engine = run(tsx, [join(web, "scripts", "sim-engine-hash.mts")], repo).trim();
  const dist = join(tmp, "dist");
  run(join(repo, "node_modules", ".bin", "vite"), ["--config", "client/vite.config.ts", "build", "--outDir", dist], web, { VITE_REPORT_SIM: "1" });
  const assets = readdirSync(join(dist, "assets"));
  const worker = assets.find((n) => n.startsWith("sim-worker") && n.endsWith(".js"));
  const reportSim = assets.find((n) => n.startsWith("ReportSim") && n.endsWith(".js"));
  if (!worker || !reportSim) throw new Error(`the switch-on build has no Worker chunk or no ReportSim chunk (assets: ${assets.length})`);
  const carried = readFileSync(join(dist, "assets", reportSim), "utf8").includes(engine);
  console.log(`client: built with VITE_REPORT_SIM=1; Worker chunk ${worker} (${statSync(join(dist, "assets", worker)).size} bytes); engine ${engine.slice(0, 12)}; the ReportSim chunk carries the same engine hash: ${carried}`);
  if (!carried) throw new Error("the built page's engine hash differs from the build's: the Worker would write a different `engine`");

  // 3. THE DECK FOR THE `deck` REQUEST, resolved in node from the same shipped shards.
  const staticOut = join(repo, "static-out");
  const fetchFs = (async (input: string | URL | Request) => {
    const p = join(staticOut, new URL(String(input)).pathname);
    return existsSync(p) ? new Response(readFileSync(p), { headers: { "content-type": "application/json" } }) : new Response("not found", { status: 404 });
  }) as typeof fetch;
  const deck = await resolveSimDeck(preconDecklist(precon), precon.commanders.join("\n"), new StaticLookup("http://static.local", fetchFs));
  if (deck.missing.length > 0) throw new Error(`${deck.missing.length} cards did not resolve: ${deck.missing.slice(0, 5).join(", ")}`);
  const tn = performance.now();
  simulateBytes(deck, trials);
  const nodeMs = performance.now() - tn;

  // 4. SERVE `dist` AND `/static`, DRIVE CHROMIUM.
  const mime: Record<string, string> = { ".js": "text/javascript", ".html": "text/html", ".css": "text/css", ".json": "application/json", ".svg": "image/svg+xml", ".txt": "text/plain" };
  // The server answers only files listed here at start (URL path -> file on disk), so no request path ever reaches the file system.
  const served = new Map<string, string>();
  const list = (root: string, prefix: string): void => {
    for (const e of readdirSync(root, { recursive: true, withFileTypes: true })) {
      if (!e.isFile()) continue;
      const abs = join(e.parentPath, e.name);
      served.set(prefix + abs.slice(root.length).split("\\").join("/"), abs);
    }
  };
  list(dist, "");
  list(staticOut, "/static");
  const server = createServer((req, res) => {
    const path = decodeURIComponent((req.url ?? "/").split("?")[0]!);
    const hit = served.get(path);
    if (hit === undefined && path.startsWith("/static/")) { res.statusCode = 404; return res.end("{}"); }
    const file = hit ?? join(dist, "index.html");
    res.setHeader("content-type", mime[extname(file)] ?? "application/octet-stream");
    res.end(readFileSync(file));
  });
  await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok));
  const origin = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE ?? "playwright") as typeof import("playwright");
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    page.setDefaultTimeout(0);
    page.on("pageerror", (e) => console.log(`page error: ${e.message}`));
    await page.goto(`${origin}/`);
    console.log(`chromium: ${browser.version()}; page ${origin}/ loaded`);
    type Answer = { id: number; ok: true; bytes: string; ms: number } | { id: number; ok: false; error: string; ms: number };
    const ask = (request: Record<string, unknown>): Promise<Answer> => page.evaluate(async ({ url, request }) => {
      const t0 = performance.now();
      const w = new Worker(url, { type: "module" });
      try {
        return await new Promise<Answer>((ok) => {
          w.onmessage = (e) => ok({ ...e.data, ms: performance.now() - t0 });
          w.onerror = (e) => ok({ id: -1, ok: false, error: e.message || "worker error", ms: performance.now() - t0 });
          w.postMessage(request);
        });
      } finally { w.terminate(); }
    }, { url: `${origin}/assets/${worker}`, request });
    const text = await ask({ kind: "text", id: 1, engine, decklist: preconDecklist(precon), commanders: precon.commanders.join("\n"), base: `${origin}/static`, trials });
    const deckAns = await ask({ kind: "deck", id: 2, engine, commanders: deck.commanders, library: deck.library, trials });
    const bad = await ask({ kind: "text", id: 3, engine, decklist: "1 Not A Real Card Name Xyzzy", commanders: "Not A Real Card Name Xyzzy", base: `${origin}/static` });
    // 5. THE REPORT ITSELF: `/report/next#deck=...` (the share link's own encoding: "1" + base64url of the deflate-raw of `commanders \f decklist`), switch on, shows the sim section. Presence only: the bytes are compared above.
    const payload = `1${deflateRawSync(Buffer.from(`${precon.commanders.join("\n")}\f${preconDecklist(precon)}`)).toString("base64url")}`;
    const report = await browser.newPage();
    report.setDefaultTimeout(120_000);
    report.on("pageerror", (e) => console.log(`report page error: ${e.message}`));
    await report.goto(`${origin}/report/next#deck=${payload}`);
    const sectionText = await report.locator('[data-testid="precon-sim"], [data-testid="report-sim-error"]').first().innerText().catch((e: Error) => `NO SECTION: ${e.message.split("\n")[0]}`);
    const uiOk = sectionText.includes("2,000 games");
    console.log(`report page (/report/next, switch on): sim section ${uiOk ? "shown" : "NOT shown"}: ${sectionText.replace(/\s+/g, " ").slice(0, 160)}`);
    const same = (a: Answer, label: string): boolean => {
      if (!a.ok) { console.log(`${label}: ERROR ${a.error}`); return false; }
      const ok = a.bytes === buildBytes;
      console.log(`${label}: ${a.bytes.length} bytes, ${Math.round(a.ms)} ms in Chromium, ${ok ? "IDENTICAL to the build's sim.json" : "DIFFERENT from the build's sim.json"}`);
      if (!ok) { let i = 0; while (i < a.bytes.length && a.bytes[i] === buildBytes[i]) i++; console.log(`  first difference at byte ${i}: worker ...${a.bytes.slice(i, i + 80)} | build ...${buildBytes.slice(i, i + 80)}`); }
      return ok;
    };
    console.log(`an unresolvable deck answers an error, not a hang: ${bad.ok ? "NO (it answered bytes)" : `yes (${bad.error})`}`);
    console.log(`speed (2 arms x ${trials} trials, T1-T10): Chromium Worker, deck request ${Math.round(deckAns.ms)} ms (includes Worker start); node ${Math.round(nodeMs)} ms (simulateBytes); Chromium text request (shard fetch + resolve + sim) ${Math.round(text.ms)} ms`);
    const ok = trials === SIM_TRIALS ? same(text, "worker text request") && same(deckAns, "worker deck request") && !bad.ok && uiOk : (console.log("--trials is not the gate's 2000: comparison with the build's file skipped"), false);
    console.log(ok ? `report worker gate (${precon.name}): PASS` : `report worker gate (${precon.name}): FAIL`);
    process.exitCode = ok ? 0 : 1;
  } finally { await browser.close(); server.close(); }
} finally { rmSync(tmp, { recursive: true, force: true }); }
