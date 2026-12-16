// @vitest-environment node
import { spawnSync } from "node:child_process";
import { cpSync, mkdirSync, symlinkSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, test } from "vitest";
import { simDeployProblem, simFilesUnder } from "../../scripts/check-sim-deploy.mjs";

const SCRIPTS = join(import.meta.dirname, "..", "..", "scripts");
/** HERMETIC: the check reads `process.env` and the real `packages/web/client/.env*` through Vite's loadEnv. Every call here names an empty temp `clientDir` (`NOCLIENT`), the process key is removed for the test and restored after, and a spawned process gets an env without it. */
let root: string, NOCLIENT: string, saved: string | undefined;
const cleanEnv = (): Record<string, string> => Object.fromEntries(Object.entries(process.env).filter(([k, v]) => k !== "VITE_PRECON_SIM" && v !== undefined)) as Record<string, string>;
beforeEach(() => { saved = process.env.VITE_PRECON_SIM; delete process.env.VITE_PRECON_SIM; root = mkdtempSync(join(tmpdir(), "sim-deploy-")); NOCLIENT = mkdtempSync(join(tmpdir(), "sim-deploy-noclient-")); });
afterEach(() => { if (saved === undefined) delete process.env.VITE_PRECON_SIM; else process.env.VITE_PRECON_SIM = saved; rmSync(root, { recursive: true, force: true }); rmSync(NOCLIENT, { recursive: true, force: true }); });
const put = (rel: string, body: unknown): void => { const p = join(root, rel); mkdirSync(join(p, ".."), { recursive: true }); writeFileSync(p, typeof body === "string" ? body : JSON.stringify(body)); };

test("an inert sim.json is refused, and the message names the file", () => {
  put("v-1/precons/p-abc/deck-set.json", {});
  put("v-1/precons/p-abc/deck-set.sim.json", { schema: "edh-seer.sim/1", opponents: "inert" });
  const msg = simDeployProblem(root, {}, NOCLIENT);
  expect(msg).toContain("v-1/precons/p-abc/deck-set.sim.json");
  expect(msg).toContain("inert");
});

test("a live file passes; an unreadable file or one that names no seats is refused (not known to be live is not live)", () => {
  put("a.sim.json", { opponents: "model/ref-1" });
  expect(simDeployProblem(root, {}, NOCLIENT)).toBeNull();
  put("b.sim.json", "{not json");
  expect(simDeployProblem(root, {}, NOCLIENT)).toContain("b.sim.json");
  put("b.sim.json", { schema: "x" });
  expect(simDeployProblem(root, {}, NOCLIENT)).toContain("b.sim.json");
});

test("no sim.json at all passes with the switch off, and is refused with it on", () => {
  put("v-1/precons/p-abc/deck-set.json", {});
  expect(simDeployProblem(root, {}, NOCLIENT)).toBeNull();
  expect(simDeployProblem(root, { VITE_PRECON_SIM: "1" }, NOCLIENT)).toContain("VITE_PRECON_SIM=1");
});

test("VITE_PRECON_SIM=1 set in a client .env file (which Vite loads) counts as the switch on, with an empty process env", () => {
  const client = mkdtempSync(join(tmpdir(), "sim-deploy-client-"));
  try {
    put("v-1/precons/p-abc/deck-set.json", {});
    expect(simDeployProblem(root, {}, client)).toBeNull();
    for (const f of [".env", ".env.local", ".env.production", ".env.production.local"]) {
      writeFileSync(join(client, f), "VITE_PRECON_SIM=1\n");
      expect(simDeployProblem(root, {}, client), f).toContain("VITE_PRECON_SIM=1");
      rmSync(join(client, f));
    }
    // a development-only file is not read by a production build; the process env wins over a file, as in Vite
    writeFileSync(join(client, ".env.development"), "VITE_PRECON_SIM=1\n");
    expect(simDeployProblem(root, {}, client)).toBeNull();
    writeFileSync(join(client, ".env.production"), "VITE_PRECON_SIM=1\n");
    expect(simDeployProblem(root, { VITE_PRECON_SIM: "0" }, client)).toBeNull();
  } finally { rmSync(client, { recursive: true, force: true }); }
});

test("the switch on while a file is inert is refused, naming the file and the switch", () => {
  put("deck.sim.json", { opponents: "inert" });
  const msg = simDeployProblem(root, { VITE_PRECON_SIM: "1" }, NOCLIENT)!;
  expect(msg).toContain("deck.sim.json");
  expect(msg).toContain("VITE_PRECON_SIM=1");
});

test("a leftover .staging directory is not looked into (the deploy's copy skips it too)", () => {
  put("v-1/precons/.staging/deck.sim.json", { opponents: "inert" });
  expect(simFilesUnder(root)).toEqual([]);
  expect(simDeployProblem(root, {}, NOCLIENT)).toBeNull();
});

test("the CLI exits non-zero naming the file for an inert one, and zero for none", () => {
  const run = (): ReturnType<typeof spawnSync> => spawnSync(process.execPath, [join(SCRIPTS, "check-sim-deploy.mjs"), root, NOCLIENT], { encoding: "utf8", env: cleanEnv() });
  expect(run().status).toBe(0);
  put("deck.sim.json", { opponents: "inert" });
  const r = run();
  expect(r.status).toBe(1);
  expect(String(r.stderr)).toContain("deck.sim.json");
});

/** THE DEPLOY STEP ITSELF: `assemble-deploy.mjs` run in a throwaway repo layout, past the derive and search checks, stops at the inert file. The control (no sim.json) goes on to the next check, so it is the sim check that stopped the first. */
function fakeRepo(): string {
  const repo = mkdtempSync(join(tmpdir(), "sim-deploy-repo-"));
  mkdirSync(join(repo, "packages", "web"), { recursive: true });
  cpSync(SCRIPTS, join(repo, "packages", "web", "scripts"), { recursive: true });
  symlinkSync(join(SCRIPTS, "..", "..", "..", "node_modules"), join(repo, "node_modules"), "dir"); // the check imports vite (loadEnv)
  mkdirSync(join(repo, "packages", "tagger", "src", "derive"), { recursive: true });
  writeFileSync(join(repo, "packages", "tagger", "src", "derive", "derive.ts"), "export const DERIVE_VERSION = 7;\n");
  const search = join(repo, "static-out", "v-1", "search", "s-a");
  mkdirSync(search, { recursive: true });
  writeFileSync(join(search, "catalogue.json"), JSON.stringify({ version: "v-1", deriveVersion: 7 }));
  writeFileSync(join(repo, "static-out", "manifest.json"), JSON.stringify({ version: "v-1", deriveVersion: 7, search: "s-a" }));
  return repo;
}
test("assemble-deploy exits non-zero on an inert sim.json, naming it, before it copies anything", () => {
  const repo = fakeRepo();
  try {
    const run = (): ReturnType<typeof spawnSync> => spawnSync(process.execPath, [join(repo, "packages", "web", "scripts", "assemble-deploy.mjs")], { encoding: "utf8", env: { PATH: process.env.PATH ?? "" } });
    const control = run();
    expect(control.status).toBe(1);
    expect(String(control.stderr)).toContain("client/dist/index.html is missing");
    mkdirSync(join(repo, "static-out", "v-1", "precons", "p-abc"), { recursive: true });
    writeFileSync(join(repo, "static-out", "v-1", "precons", "p-abc", "deck-set.sim.json"), JSON.stringify({ opponents: "inert" }));
    const r = run();
    expect(r.status).toBe(1);
    expect(String(r.stderr)).toContain("deck-set.sim.json");
    expect(String(r.stderr)).not.toContain("index.html is missing");
  } finally { rmSync(repo, { recursive: true, force: true }); }
});

test("assemble-deploy calls the check before the first copy", () => {
  const src = readFileSync(join(SCRIPTS, "assemble-deploy.mjs"), "utf8");
  expect(src.indexOf("simDeployProblem(staticOut)")).toBeGreaterThan(0);
  expect(src.indexOf("simDeployProblem(staticOut)")).toBeLessThan(src.indexOf("cpSync(staticOut"));
});
