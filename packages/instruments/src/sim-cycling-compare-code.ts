/** WHAT RUNS IN THE COMPARISON OF CYCLING, as one sha256 (#1993): every module of the tool and of its port check, by the import graph of the four files a process starts from (the sim, the derive code and the tools), and the files they read by name, the lists of the decks among them. The dry pass and the port log both say it, and each holds for as long as it stays the same, whatever the commit.
 *  ONE FILE IS LEFT OUT, `sim-cycling-compare-frozen.ts`: the sha256 of the rules and the commit of the port bank, which are written after the dry pass is made. It holds those two lines and nothing else, or nothing is said (`bareFrozen`).
 *  Not here: Mongo's rows (the measured run holds each deck's OFF and ON games to the digests of the dry pass), and node_modules, for which package-lock.json stands. */
import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { build } from "esbuild";
import { CALIBRATION_DECKS } from "@edh-seer/data";

const ROOT = join(import.meta.dirname, "..", "..", "..");
export const FROZEN = "packages/instruments/src/sim-cycling-compare-frozen.ts";
const STARTS = ["sim-cycling-compare", "sim-cycling-compare-worker", "sim-engine-port", "sim-engine-port-worker"].map((f) => `packages/instruments/src/${f}.ts`);
/** Read by name, so in no import graph (a test looks for others by the names of data files that the modules write out; a name put together at run time it would miss): the token rows, the otags, the decks, the cards of S-FIX and those of the tool's own small decks. */
const READ = ["package-lock.json", "packages/data/precons.json", "packages/matcher/src/fixtures/goldfish-cards.json", ...["cycling-cards.json", "token-cards.json", "token-ability-cards.json"].map((f) => `packages/matcher/src/sim/engine/__fixtures__/${f}`), "packages/tagger/src/derive/token-types.json", "packages/tagger/src/otags/functional-otags.json", "packages/tagger/src/otags/otag-semantics.json"];

/** Has the file left out the two constants, each one hash or none, and nothing else? */
export const bareFrozen = (text: string): boolean => /^\/\*\*(?:(?!\*\/)[^\n])*\*\/\nexport const RULES_SHA: string = "(?:[0-9a-f]{64})?";\n\/\*\*(?:(?!\*\/)[^\n])*\*\/\nexport const PORT_MAIN: string = "[0-9a-f]{40}";\n$/.test(text);
/** Every file that counts, from the root of the tree, the one left out among them. */
export async function filesRun(): Promise<string[]> {
  const graph = await build({ entryPoints: STARTS, bundle: true, write: false, outdir: "out", metafile: true, platform: "node", format: "esm", logLevel: "silent", packages: "bundle", external: ["mongodb", "esbuild"], absWorkingDir: ROOT });
  const files = Object.keys(graph.metafile.inputs).filter((f) => !f.includes("node_modules")), decks = readdirSync(CALIBRATION_DECKS).filter((f) => f.endsWith(".txt")).map((f) => relative(ROOT, join(CALIBRATION_DECKS, f)));
  if (!files.includes(FROZEN)) throw new Error(`cycling: ${FROZEN} is not in the import graph`);
  return [...new Set([...files, ...READ, ...decks])].sort();
}
/** The sha256 of them. `read`: what a file holds. */
export const readRun = (file: string): Buffer => readFileSync(join(ROOT, file));
export function codeOf(files: readonly string[], read: (file: string) => Buffer | string = readRun): string {
  const hash = createHash("sha256");
  for (const f of files) {
    if (f === FROZEN) { if (!bareFrozen(String(read(f)))) throw new Error(`cycling: ${FROZEN} holds more than the sha256 of the rules and the commit of the port bank`); }
    else hash.update(f).update("\0").update(read(f)).update("\0");
  }
  return hash.digest("hex");
}
/** The line of it in a log. */
export const codeLine = (files: readonly string[], code: string): string => `runs: ${files.length - 1} files, sha256 ${code}`;
